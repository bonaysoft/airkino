# ADR 0019: Songs, albums and artists are addressed by their MusicBrainz id

- Status: accepted; the "keeps no copy" rule of decision 4 superseded for held items by [ADR 0020](0020-views-read-what-the-instance-keeps.md) (Airkino keeps the artwork of what members hold) and kept for public music data by [ADR 0021](0021-airmeta-composes-public-metadata.md)
- Date: 2026-12-04

## Context

Films and series each have one stable id (TMDB) and one address. Music had none. Album pages lived at `/music/musicbrainz%3Arelease-group%3A<mbid>` and artists at `/music/artists/musicbrainz%3Aartist%3A<mbid>`. Songs had no page. Chart entries carry Deezer, Apple Music or Spotify ids and opened through `/music/open?type=…&title=…&artist=…`, which searched MusicBrainz by name when a member clicked. That was slow and sometimes opened the wrong item. kworb songs got their covers by guessing through a loose Deezer search, which often showed an older single, a compilation or another song.

## Decision

The owner decided on 2026-12-04 that each song, album and artist has one address, keyed by its MusicBrainz id (MBID). When matching is needed, it is done in AirMeta and done ahead of time, not in Airkino when a member clicks.

1. **Addresses.** An album lives at `/music/albums/<release-group mbid>`, a song at `/music/songs/<recording mbid>` and an artist at `/music/artists/<artist mbid>`; the release search for an album is at `/music/albums/<mbid>/releases`. Older addresses replace-navigate to these. [rule: airkino/music-addressed-by-mbid]
2. **Music MusicBrainz does not know yet** opens by its source id: `/music/{songs|albums|artists}/{deezer|spotify|applemusic}-<id>`. The server asks AirMeta's id crosswalk. A match replace-navigates to the MBID address. Otherwise the page shows the title and artist AirMeta knows, with a link to the item on its source. [rule: airkino/music-addressed-by-mbid]
3. **Charts link straight to pages.** Each chart page reads AirMeta's id map for all of its entries in one batch, passing title and artist as hints. Every card links to its MBID address, or to its source-id address when unmatched. `/music/open` is gone. [rule: airkino/no-click-time-music-matching] [rule: airkino/airmeta-owns-the-id-crosswalk]
4. **AirMeta owns the crosswalk** (AirMeta ADR 0006). It matches by Deezer ISRC/UPC and MusicBrainz url-rels first, then ListenBrainz's keyless labs lookup, then a strict MusicBrainz search. It stores each answer: a match is rechecked after 30 days, a miss is retried after a day. Warmed charts are matched in the background. Airkino does no name matching of its own. Its "keeps no copy" rule now holds for public music data only ([ADR 0021](0021-airmeta-composes-public-metadata.md)). [rule: airkino/airmeta-owns-the-id-crosswalk]
5. **kworb song covers** come from, in order: the Cover Art Archive cover of the album MusicBrainz files the song under; the very song on the country's Apple Music chart (same title and artist, or the only song of that title when Apple writes the artist in another script); and Deezer's exact artist and title match. With none of these, the song shows no cover rather than a guess. [rule: airkino/chart-covers-are-exact]
6. **No Spotify Web API.** Its terms forbid storing Spotify content, passing it to third parties and combining it with other services. Spotify ids are matched only through MusicBrainz links, ListenBrainz and hinted search. [rule: airkino/no-spotify-web-api]

## Consequences

- A chart entry AirMeta has not yet matched opens its source-id page until the background matcher reaches it. How fast the matcher drains is tracked in bonaysoft/airmeta#29.
- Mandarin and Korean songs that MusicBrainz lacks show fewer covers than under the loose search, but no wrong ones.
- Warm Library pages take one AirMeta round trip (about 0.15–0.2 s) instead of a D1 read. Cold pages are faster, since AirMeta has the answers already.
