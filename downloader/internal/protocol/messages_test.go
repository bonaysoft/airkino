package protocol

import (
	"encoding/json"
	"testing"
)

func TestResolveSessionURL(t *testing.T) {
	cases := []struct {
		name         string
		upstream     string
		downloaderID string
		want         string
		wantErr      bool
	}{
		{
			name:     "full wss session url",
			upstream: "wss://airkino.example.com/api/downloaders/dl-123/session",
			want:     "wss://airkino.example.com/api/downloaders/dl-123/session",
		},
		{
			name:     "full https session url converts to wss",
			upstream: "https://airkino.example.com/api/downloaders/dl-123/session/",
			want:     "wss://airkino.example.com/api/downloaders/dl-123/session",
		},
		{
			name:         "base https url with downloader id",
			upstream:     "https://airkino.example.com",
			downloaderID: "dl-123",
			want:         "wss://airkino.example.com/api/downloaders/dl-123/session",
		},
		{
			name:         "base http url with downloader id converts to ws",
			upstream:     "http://127.0.0.1:5173/",
			downloaderID: "dl-123",
			want:         "ws://127.0.0.1:5173/api/downloaders/dl-123/session",
		},
		{
			name:     "base url without downloader id fails",
			upstream: "https://airkino.example.com",
			wantErr:  true,
		},
		{
			name:    "empty upstream fails",
			wantErr: true,
		},
		{
			name:     "invalid scheme fails",
			upstream: "ftp://airkino.example.com/api/downloaders/dl-123/session",
			wantErr:  true,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := ResolveSessionURL(tc.upstream, tc.downloaderID)
			if tc.wantErr {
				if err == nil {
					t.Fatalf("expected error, got %q", got)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if got != tc.want {
				t.Fatalf("got %q, want %q", got, tc.want)
			}
		})
	}
}

func TestResolveUploadBaseURL(t *testing.T) {
	got, err := ResolveUploadBaseURL(TaskAssign{
		DownloadID:    "dl-1",
		UploadBaseURL: "https://airkino.test/api/downloads/dl-1/uploads/",
	}, "wss://ignored.test/api/downloaders/a/session")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if got != "https://airkino.test/api/downloads/dl-1/uploads" {
		t.Fatalf("got %q", got)
	}

	derived, err := ResolveUploadBaseURL(TaskAssign{
		DownloadID: "dl-2",
	}, "wss://airkino.test/api/downloaders/a/session")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if derived != "https://airkino.test/api/downloads/dl-2/uploads" {
		t.Fatalf("got %q", derived)
	}
}

func TestUploadSessionInstantUploadDetection(t *testing.T) {
	if !(UploadSession{Status: UploadStatusCompleted}).IsInstantUpload() {
		t.Fatal("expected completed session to count as instant upload")
	}
	if !(UploadSession{InstantUpload: true}).IsInstantUpload() {
		t.Fatal("expected instantUpload=true to count as instant upload")
	}
	if !(UploadSession{Skipped: true}).IsInstantUpload() {
		t.Fatal("expected skipped=true to count as instant upload")
	}
	if (UploadSession{Status: UploadStatusOpen}).IsInstantUpload() {
		t.Fatal("expected open session not to count as instant upload")
	}
}

func TestTaskAssignStrictJSONRoundTrip(t *testing.T) {
	raw := []byte(`{
		"type":"task.assign",
		"downloadId":"11111111-1111-7111-8111-111111111111",
		"storageId":"22222222-2222-7222-8222-222222222222",
		"uploadToken":"airkino_upl_abc",
		"uploadBaseUrl":"https://airkino.test/api/downloads/11111111-1111-7111-8111-111111111111/uploads",
		"resource":{
			"sourceType":"magnet",
			"uri":"magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567",
			"title":"Fight Club (1999)",
			"targetFolder":"Movies"
		},
		"mediaMeta":{"type":"movie","title":"Fight Club","year":1999},
		"issuedAt":1700000000000
	}`)
	msgType, err := DecodeEnvelope(raw)
	if err != nil || msgType != TypeTaskAssign {
		t.Fatalf("DecodeEnvelope = (%q, %v)", msgType, err)
	}
	var assign TaskAssign
	if err := json.Unmarshal(raw, &assign); err != nil {
		t.Fatalf("unmarshal TaskAssign: %v", err)
	}
	meta := assign.EffectiveMediaMeta()
	if meta == nil || meta.Title != "Fight Club" || meta.Year != 1999 {
		t.Fatalf("unexpected mediaMeta: %+v", meta)
	}
}
