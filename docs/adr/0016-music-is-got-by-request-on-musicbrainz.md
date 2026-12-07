# ADR 0016: Music is got by request, on MusicBrainz

- Status: accepted
- Date: 2026-12-04

## Context

Films and series are got in one way: a member requests a TMDB title, the request is fulfilled from the indexers, and the download is filed in the library. Music grew two ways that did not meet. An album could be requested, but only as a whole and only from torrents. A music connector such as NetEase downloaded the songs of a synced playlist itself, by its own track ids, through a queue that bypassed requests.

## Decision

1. **MusicBrainz is the only music catalogue.** Every music want is a request for a MusicBrainz album, song or artist, through the request flow films use. [rule: airkino/music-is-requested-by-mbid]
2. **A music connector is only an importer and a source of audio.** It imports a member's playlists, and it supplies audio to fill a request; it downloads nothing by its own ids. [rule: airkino/audio-comes-from-music-sources]
3. **What is downloaded is filed on MusicBrainz**: a song under its MusicBrainz album, on its MusicBrainz track. [rule: airkino/music-is-filed-on-musicbrainz]

## Consequences

- A song MusicBrainz does not know cannot be got, from a playlist or anywhere else, so MusicBrainz's coverage bounds what can be got.
- Music connector sessions gain a song search.
