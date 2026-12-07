# ADR 0016: MusicBrainz is the identity of music

- Status: accepted
- Date: 2026-12-04

## Context

Films and series have one stable id, TMDB's, through which they are requested, filed and addressed. Music had none. An album could be requested only as a whole and only from torrents, while a music connector such as NetEase downloaded the songs of a synced playlist itself, by its own track ids, through a queue that bypassed requests. Album and artist pages were keyed by an encoded media key, songs had no page, and chart entries, which carry Deezer, Apple Music or Spotify ids, opened through a route that searched MusicBrainz by name when a member clicked, which was slow and sometimes opened the wrong item.

## Decision

1. **MusicBrainz is the only music catalogue.** A music want is a request for a MusicBrainz album or song, through the request flow films use; what is downloaded is filed under its MusicBrainz album and track; and each album, song and artist has one address, keyed by its MusicBrainz id. [rule: airkino/music-addresses-are-mbids]
2. **A music connector only imports.** It brings in a member's playlists and downloads nothing; a song from a playlist is got by a request, like any other. [rule: airkino/connectors-only-import]
3. **Chart and source ids are matched to MusicBrainz outside Airkino.** AirMeta answers which MusicBrainz item a Deezer, Apple Music or Spotify id is, and the views and music pages compare no names to find one. [rule: airkino/music-ids-matched-by-airmeta]
4. **Airkino does not call the Spotify Web API**, whose terms forbid storing its content and combining it with other services. [rule: airkino/no-spotify-web-api]

## Consequences

- A song MusicBrainz does not know cannot be got, from a playlist or anywhere else, so MusicBrainz's coverage bounds what can be got.
- Music MusicBrainz does not know yet opens by its source id and moves to its MusicBrainz address once AirMeta matches it.
- Songs MusicBrainz lacks show no cover rather than a guessed one.
