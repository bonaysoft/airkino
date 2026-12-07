# ADR 0019: Songs, albums and artists are addressed by their MusicBrainz id

- Status: accepted
- Date: 2026-12-04

## Context

Films and series each have one stable id (TMDB) and one address. Music had none: album and artist pages were keyed by an encoded media key, songs had no page, and chart entries, which carry Deezer, Apple Music or Spotify ids, opened through a route that searched MusicBrainz by name when a member clicked. That was slow and sometimes opened the wrong item.

## Decision

1. **Each album, song and artist has one address, keyed by its MusicBrainz id.** Music MusicBrainz does not know yet opens by its source id and replace-navigates to the MusicBrainz address once its id is known. [rule: airkino/music-addressed-by-mbid]
2. **Ids are matched across music sources ahead of time, outside Airkino.** A chart reads the ids of all its entries from AirMeta in one batch, and Airkino matches no names itself. [rule: airkino/chart-ids-read-in-one-batch]
3. **Airkino does not call the Spotify Web API**, whose terms forbid storing its content and combining it with other services. [rule: airkino/no-spotify-web-api]

## Consequences

- A chart entry not matched yet opens its source-id page until it is.
- Songs MusicBrainz lacks show no cover rather than a guessed one.
