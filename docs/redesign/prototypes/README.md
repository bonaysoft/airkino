# Redesign prototypes

Static HTML prototypes of the redesign, in the system described in [DESIGN.md](../../../DESIGN.md). They use real TMDB artwork (loaded from `image.tmdb.org`) and fixed sample data in `data.js`. Open any page directly in a browser. Desktop web only.

| Page | What it shows |
|---|---|
| `login.html` | Sign-in and first run (Better Auth). The panel at the bottom left switches states: sign in, wrong password, too many attempts, forgot password, email sent, email not configured, set a new password, first sign-in password change, create the first administrator (and its validation errors). Creating the administrator continues to the setup checklist |
| `home.html` | Home: continue watching, my requests, recently added, trending |
| `library.html` | Films & Series → Library tab, with the kind filter |
| `discover.html` | Films & Series → Discover: catalogue rails with library state on every poster and a hover action (Play / Get it); `?grid=1` shows a filtered grid |
| `saved.html` | Films & Series → Saved: want to watch / watched, with library state |
| `person.html` | A person: biography, works as director or actor, "only what is in my library" |
| Search | ⌘K or the search pill on any page opens the palette; `?search=沙丘` opens it with results across films, people, music and books |
| `title.html` | A title page. The panel at the bottom right switches the title's state, including "needs an external player" with the player menu |
| `series.html` | A series: continue, follow new episodes, seasons with per-episode state (`?s=2` shows downloading and queued episodes) |
| `get.html` | Getting a series: choose seasons, follow new episodes for airing series, auto-approved or needs approval |
| `collection.html` | A collection (Jellyfin BoxSet): the Dune series in order, with what is in the library and "get the missing ones" |
| `playlists.html` | Mine → Playlists: every playlist, filtered by Films & Series / Music |
| `playlist.html` | A personal playlist (Jellyfin playlist): play all, shuffle, reorder, remove |
| Collections and playlists elsewhere | `library.html?kind=col` (smart and TMDB collections), `playlists.html` (Mine → Playlists), `title.html?id=693134` (Dune 2 with its series row), Home "高分精选" (a smart collection) |
| `requests.html` | Mine → My requests: tabs on the way / recently added / following / not approved, shown as posters (default) or a list. A download shows its progress; nothing else is staged. The top-bar activity panel links here |
| `calendar.html` | Mine → Calendar: a month of releases and air dates for saved and followed titles (sample dates) |
| `settings.html` | Settings (the avatar at the bottom of the sidebar): players (server address, app passwords, Stremio, default web player), imports, account |
| `music.html` | Music → Library: square album covers with the like mark; albums / artists / songs. A persistent mini player sits at the bottom of music pages while something plays |
| `album.html` | An album: cover-tinted header, play / shuffle / like, the track list with the playing track marked and per-track likes |
| `books.html` | Books → Library: covers, with format (e-book, audiobook, or both) and reading or listening progress in the caption; all / e-books / audiobooks |
| `book.html` | A book with both formats: an E-book / Audiobook switch. E-book: continue reading in the browser, download EPUB or PDF. Audiobook (`?f=audio`): narrator and length, continue listening in a mini player with speed, sleep timer and chapters, the chapter list, download M4B |
| `admin-overview.html` | Admin → Overview: system health and what needs attention; `?fresh=1` shows the setup checklist of a new instance |
| `admin-requests.html` | Admin → Request approvals: approve or reject; `?tab=failed&rel=1` shows failed fulfilments and the manual release picker |
| `admin-storages.html` | Admin → Storages: storages, scan history; `?match=1` opens the match workspace for a scan's unidentified files (file list, system guesses with posters, match and move on) |
| `admin-nodes.html` | Admin → Downloads, tabs **Nodes** (hosted download, own nodes, add a node) and **Tasks** (`?tab=tasks`: every download with release name, progress, speed, peers, node; a detail panel with info hash, pieces, files, destination) |
| `admin-indexers.html` | Admin → Indexers, tabs **Indexers** (health history) and **Rules** (`?tab=rules`: fulfilment rules per kind, written as sentences, with a live preview) |
| `admin-sources.html` | Admin → Metadata, tabs **Sources** (every metadata and subtitle source in one list: how it is read, via AirMeta, own key or direct, its live sample and state; `?dlg=way`, `?dlg=key` and `?dlg=subs` open the settings dialogs), **Subtitles** (`?tab=subs`: coverage, rules, timing, machine translation) and **Preferences** (`?tab=pref`: language, localized artwork, refresh frequency) |
| `admin-users.html` | Admin → Users: role, approval policy and quota per user |
| `player.html` | The web player. The panel at the top right switches between playing, tracks and subtitles, next episode, and play while downloading |

The panels are prototype controls, not part of the design.
