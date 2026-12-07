# ADR 0016: Music is got by request, and music connectors are only sources

- Status: accepted; which account fetches audio (decision 3) was replaced by the instance music sources of [ADR 0017](0017-music-sources-are-instance-wide.md), and following an artist (decision 2) by the subscriptions of [ADR 0022](0022-requests-are-per-item-and-follows-are-subscriptions.md)
- Date: 2026-12-04

## Context

Films and series are got in one way: a member requests a TMDB title, the request is fulfilled from the indexers, and the download is filed in the library. A followed season keeps getting its episodes as they air.

Music grew two ways that did not meet:

- An album could be requested, but only as a whole, and only from torrents. A song or an artist could not be requested.
- A music connector such as Netease downloaded the songs of a synced playlist itself, by its own track ids, through a dispatch queue that bypassed requests. Those songs were matched to MusicBrainz only to decide whether they could be downloaded.

The owner decided on 2026-12-04 that MusicBrainz is the only music catalogue, as TMDB is for video, and that a music connector plays two roles only: it imports a member's playlists, as Douban imports a watchlist, and it is a source of audio, as an indexer is a source of torrents.

## Decision

1. **Every music want is a request for a MusicBrainz item.** A member requests an album (`musicbrainz:release-group:*`), a song (`musicbrainz:recording:*`) or an artist (`musicbrainz:artist:*`). They share the request flow of films: approval, quotas, never-get, fulfilment state and notifications. Their quota kind is `music`. [rule: airkino/music-is-requested-by-mbid]

The second decision, following an artist as a request for the artist, was replaced by the subscriptions of [ADR 0022](0022-requests-are-per-item-and-follows-are-subscriptions.md).

3. **A request is filled by sources in order.** [rule: airkino/music-requests-fill-from-sources]
   - An album is first searched on the indexers, as before. When no acceptable release is found, its missing songs are fetched one by one from the music connectors.
   - A song is fetched from the music connectors.
   - A connector source finds the song by searching for it by title and artist, and takes the result with the same title, an artist in common, a length within five seconds and the same version marks (the rules of the playlist match, `server/domain/music-match.ts`).
   - The source used is one of the instance's music sources ([ADR 0017](0017-music-sources-are-instance-wide.md)), never a member's connector.
4. **What is downloaded is filed on MusicBrainz.** A song from a connector is filed under its MusicBrainz album, placed on its MusicBrainz track. A song request is completed by its download; an album request fetched song by song is completed once the library holds every track of the album. [rule: airkino/music-is-filed-on-musicbrainz]
5. **A synced playlist only imports.** Its songs are matched to MusicBrainz as before. Turning on automatic requests for a playlist requests each matched song as the member, under the member's approval and quota; a song that is matched later is requested the next time the playlist is checked. A song that is not matched is never requested, and is shown as not on MusicBrainz. [rule: airkino/subscriptions-request-as-the-member]
6. **The connector's own download path is removed.** A song is no longer downloaded by its connector id from a playlist. The music lane of the dispatch queue, the per-song download from a playlist and the playlist's downloader choice go. [rule: airkino/audio-comes-from-music-sources]
7. **Search finds artists and songs as well as albums**, so each can be requested from the search results, the artist page and the album page. [rule: airkino/music-is-requested-by-mbid]

## Consequences

- A song that MusicBrainz does not know cannot be got, from a playlist or anywhere else. Chinese-language coverage on MusicBrainz therefore bounds what can be got (issue #160) until a fix for names and missing entries is decided.
- Music connector sessions gain a song search. Netease uses its web search.
- A member without a connected music connector can still get songs when another member of the instance has one connected.
- A download to the member's own device (Download on a playlist song) stays as it was: it plays a connector song and does not file anything.
