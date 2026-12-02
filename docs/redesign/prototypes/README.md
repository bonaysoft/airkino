# Redesign prototypes

Static HTML prototypes of the redesign, in the system described in [DESIGN.md](../../../DESIGN.md). They use real TMDB artwork (loaded from `image.tmdb.org`) and fixed sample data in `data.js`. Open any page directly in a browser. Desktop web only.

| Page | What it shows |
|---|---|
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
| `books.html` | Books → Library: covers with reading progress in the caption; all / reading / finished |
| `book.html` | A book: continue reading in the browser, with a menu to download EPUB or PDF or copy the address; the author's other works |
| `player.html` | The web player. The panel at the top right switches between playing, tracks and subtitles, next episode, and play while downloading |

The panels are prototype controls, not part of the design.
