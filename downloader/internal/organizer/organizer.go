package organizer

import (
	"fmt"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"unicode"

	"github.com/bonaysoft/airkino/downloader/internal/engine"
	"github.com/bonaysoft/airkino/downloader/internal/protocol"
)

// OrganizedFile represents a filtered media file mapped to its Emby/Plex target path.
type OrganizedFile struct {
	SourcePath   string
	RelativePath string
	FileName     string
	SizeBytes    int64
	ContentType  string
	IsSubtitle   bool
	// FileIndex is the file's position in its torrent; nil when unknown.
	FileIndex *int
}

var (
	videoExts = map[string]string{
		".mkv":  "video/x-matroska",
		".mp4":  "video/mp4",
		".m4v":  "video/x-m4v",
		".avi":  "video/x-msvideo",
		".mov":  "video/quicktime",
		".ts":   "video/mp2t",
		".m2ts": "video/mp2t",
		".wmv":  "video/x-ms-wmv",
		".flv":  "video/x-flv",
		".webm": "video/webm",
		".iso":  "application/x-iso9660-image",
	}
	audioExts = map[string]string{
		".flac": "audio/flac",
		".mp3":  "audio/mpeg",
		".m4a":  "audio/mp4",
		".wav":  "audio/wav",
		".aac":  "audio/aac",
		".ogg":  "audio/ogg",
		".opus": "audio/opus",
		".alac": "audio/mp4",
		".ape":  "audio/x-ape",
		".wv":   "audio/x-wavpack",
		".dsf":  "audio/x-dsf",
	}
	subtitleExts = map[string]string{
		".srt": "application/x-subrip",
		".ass": "text/x-ssa",
		".ssa": "text/x-ssa",
		".vtt": "text/vtt",
		".sub": "text/plain",
		".idx": "text/plain",
		".sup": "application/octet-stream",
	}
	junkDirNames = map[string]bool{
		"sample":      true,
		"samples":     true,
		"trailer":     true,
		"trailers":    true,
		"extras":      true,
		"featurettes": true,
		"screens":     true,
		"screenshots": true,
		"proof":       true,
		"bonus":       true,
		"__macosx":    true,
	}
	sampleTokenRe = regexp.MustCompile(`(?i)(?:^|[\W_])(sample|trailer|rarbg|etrg|proof)(?:[\W_]|$)`)
	sxeRe         = regexp.MustCompile(`(?i)\bS(\d{1,2})[\s._-]*E(\d{1,3})\b`)
	altEpisodeRe  = regexp.MustCompile(`(?i)\b(\d{1,2})x(\d{1,3})\b`)
	invalidChars  = regexp.MustCompile(`[<>:"/\\|?*]`)
	multiSpaceRe  = regexp.MustCompile(`\s+`)
)

// Organize filters out non-media junk files and generates Emby/Plex standard relative paths.
func Organize(files []engine.DownloadedFile, meta *protocol.MediaMeta, targetFolder string) []OrganizedFile {
	var primary []engine.DownloadedFile
	var subtitles []engine.DownloadedFile
	var maxVideoSize int64

	for _, f := range files {
		if f.Path == "" {
			continue
		}
		if hasJunkPathSegment(f.Path) {
			continue
		}
		ext := strings.ToLower(filepath.Ext(f.Path))
		base := filepath.Base(f.Path)

		if _, ok := videoExts[ext]; ok {
			if isSampleFilename(base) {
				continue
			}
			if f.SizeBytes > maxVideoSize {
				maxVideoSize = f.SizeBytes
			}
			primary = append(primary, f)
			continue
		}
		if _, ok := audioExts[ext]; ok {
			if isSampleFilename(base) {
				continue
			}
			primary = append(primary, f)
			continue
		}
		if _, ok := subtitleExts[ext]; ok {
			if isSampleFilename(base) {
				continue
			}
			subtitles = append(subtitles, f)
		}
	}

	// Keep larger primary media files first so single-file upload paths pick the main feature first.
	sort.SliceStable(primary, func(i, j int) bool {
		if meta != nil && strings.EqualFold(meta.Type, "tv") {
			si, ei, oki := parseSeasonEpisode(filepath.Base(primary[i].Path))
			sj, ej, okj := parseSeasonEpisode(filepath.Base(primary[j].Path))
			if oki && okj && (si != sj || ei != ej) {
				if si != sj {
					return si < sj
				}
				return ei < ej
			}
		}
		return primary[i].SizeBytes > primary[j].SizeBytes
	})

	var result []OrganizedFile
	for _, f := range primary {
		ext := strings.ToLower(filepath.Ext(f.Path))
		rel := buildRelativePath(f.Path, ext, meta, targetFolder)
		result = append(result, OrganizedFile{
			SourcePath:   f.Path,
			RelativePath: rel,
			FileName:     path.Base(rel),
			SizeBytes:    f.SizeBytes,
			ContentType:  contentTypeForExt(ext),
			IsSubtitle:   false,
			FileIndex:    f.FileIndex,
		})
	}
	for _, f := range subtitles {
		ext := strings.ToLower(filepath.Ext(f.Path))
		rel := buildRelativePath(f.Path, ext, meta, targetFolder)
		result = append(result, OrganizedFile{
			SourcePath:   f.Path,
			RelativePath: rel,
			FileName:     path.Base(rel),
			SizeBytes:    f.SizeBytes,
			ContentType:  contentTypeForExt(ext),
			IsSubtitle:   true,
			FileIndex:    f.FileIndex,
		})
	}

	return uniquePaths(result)
}

// uniquePaths gives files that would land on the same path, such as the two
// parts of a film, distinct names: the second becomes "<name> - pt2", and so on.
func uniquePaths(files []OrganizedFile) []OrganizedFile {
	seen := map[string]int{}
	for i, f := range files {
		key := strings.ToLower(f.RelativePath)
		seen[key]++
		if seen[key] == 1 {
			continue
		}
		ext := path.Ext(f.RelativePath)
		for n := seen[key]; ; n++ {
			candidate := fmt.Sprintf("%s - pt%d%s", strings.TrimSuffix(f.RelativePath, ext), n, ext)
			if seen[strings.ToLower(candidate)] == 0 {
				seen[strings.ToLower(candidate)] = 1
				files[i].RelativePath = candidate
				files[i].FileName = path.Base(candidate)
				break
			}
		}
	}
	return files
}

func buildRelativePath(sourcePath, ext string, meta *protocol.MediaMeta, targetFolder string) string {
	rawBase := filepath.Base(sourcePath)
	rawStem := strings.TrimSuffix(rawBase, filepath.Ext(rawBase))
	cleanStem := sanitizeSegment(rawStem)
	if cleanStem == "" {
		cleanStem = "download"
	}
	origBase := cleanStem + ext

	if meta != nil && strings.TrimSpace(meta.Title) != "" {
		title := sanitizeSegment(meta.Title)
		switch strings.ToLower(strings.TrimSpace(meta.Type)) {
		case "movie":
			folder := titleWithYear(title, meta.Year)
			fileName := folder + ext
			return path.Join("Movies", folder, fileName)

		case "tv":
			showDir := titleWithYear(title, meta.Year)
			// A file that names its own episode, as each one of a season pack
			// does, keeps it; the requested season and episode fill in for a
			// file that names none.
			season, episode := meta.Season, meta.Episode
			if parsedS, parsedE, ok := parseSeasonEpisode(filepath.Base(sourcePath)); ok {
				season, episode = parsedS, parsedE
			}
			if season <= 0 {
				season = 1
			}
			seasonDir := fmt.Sprintf("Season %02d", season)
			var fileName string
			if episode > 0 {
				epPart := fmt.Sprintf("S%02dE%02d", season, episode)
				if epTitle := sanitizeSegment(meta.EpisodeTitle); epTitle != "" {
					fileName = fmt.Sprintf("%s - %s - %s%s", showDir, epPart, epTitle, ext)
				} else {
					fileName = fmt.Sprintf("%s - %s%s", showDir, epPart, ext)
				}
			} else {
				fileName = origBase
			}
			return path.Join("TV", showDir, seasonDir, fileName)

		case "music":
			artist := sanitizeSegment(meta.Artist)
			if artist == "" {
				artist = "Unknown Artist"
			}
			album := sanitizeSegment(meta.Album)
			if album == "" {
				album = title
			}
			return path.Join("Music", artist, album, origBase)
		}
	}

	folder := cleanFolderPath(targetFolder)
	if folder != "" {
		return path.Join(folder, origBase)
	}
	return origBase
}

func titleWithYear(title string, year int) string {
	if year > 1800 && year < 3000 {
		return fmt.Sprintf("%s (%d)", title, year)
	}
	return title
}

func parseSeasonEpisode(name string) (season, episode int, ok bool) {
	if m := sxeRe.FindStringSubmatch(name); len(m) == 3 {
		s, err1 := strconv.Atoi(m[1])
		e, err2 := strconv.Atoi(m[2])
		if err1 == nil && err2 == nil {
			return s, e, true
		}
	}
	if m := altEpisodeRe.FindStringSubmatch(name); len(m) == 3 {
		s, err1 := strconv.Atoi(m[1])
		e, err2 := strconv.Atoi(m[2])
		if err1 == nil && err2 == nil {
			return s, e, true
		}
	}
	return 0, 0, false
}

func hasJunkPathSegment(p string) bool {
	base := strings.ToLower(strings.TrimSpace(filepath.Base(p)))
	if strings.HasPrefix(base, ".") {
		return true
	}
	normalized := strings.ReplaceAll(p, "\\", "/")
	for _, seg := range strings.Split(normalized, "/") {
		lower := strings.ToLower(strings.TrimSpace(seg))
		if lower == "" {
			continue
		}
		if junkDirNames[lower] {
			return true
		}
	}
	return false
}

func isSampleFilename(base string) bool {
	stem := strings.TrimSuffix(base, filepath.Ext(base))
	return sampleTokenRe.MatchString(stem)
}

func sanitizeSegment(s string) string {
	s = strings.TrimSpace(s)
	s = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return -1
		}
		return r
	}, s)
	s = invalidChars.ReplaceAllString(s, " ")
	s = multiSpaceRe.ReplaceAllString(s, " ")
	s = strings.Trim(s, " .")
	if s == "." || s == ".." {
		return ""
	}
	return s
}

func cleanFolderPath(folder string) string {
	raw := strings.ReplaceAll(strings.TrimSpace(folder), "\\", "/")
	var parts []string
	for _, seg := range strings.Split(raw, "/") {
		cleaned := sanitizeSegment(seg)
		if cleaned != "" {
			parts = append(parts, cleaned)
		}
	}
	return path.Join(parts...)
}

func contentTypeForExt(ext string) string {
	if ct, ok := videoExts[ext]; ok {
		return ct
	}
	if ct, ok := audioExts[ext]; ok {
		return ct
	}
	if ct, ok := subtitleExts[ext]; ok {
		return ct
	}
	return "application/octet-stream"
}
