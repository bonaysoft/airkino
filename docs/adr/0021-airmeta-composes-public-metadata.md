# ADR 0021: Airkino keeps what members hold; AirMeta composes public metadata

- Status: accepted
- Date: 2026-12-05

## Context

[ADR 0020](0020-views-read-what-the-instance-keeps.md) had Airkino keep in D1 whatever it read from AirMeta. For films that meant scraping: TMDB serves a title complete in one read, so Airkino stores it when a member adds it and refreshes it in the background. Music and books have no such upstream. An album, an artist or a book is stitched from several sources (MusicBrainz, Deezer, the Cover Art Archive, fanart.tv and Wikipedia; Open Library, Douban and Google Books), and Airkino did the stitching itself, one item at a time, then kept the result per instance: chart snapshots, artist profiles, artwork for items nobody holds. AirMeta exists so that this is done once: when any instance has read something, every later instance gets it from AirMeta's cache without going upstream.

## Decision

The owner decided on 2026-12-05:

1. **Airkino keeps a copy only of what members hold.** A title, album, book or novel in a member's library is scraped when it is added and refreshed in bounded background work under ADR 0020's rules (kept failures with a retry time, one D1 lease, a cap per run, a stop under the AirMeta cooldown). Card summaries, a held series' episode schedule, a held album's cover, a saved book's card and a held book's Open Library work and Douban author credits are this kind of copy.
2. **Public metadata comes from AirMeta, composed.** Charts, an artist's discography and profile, covers of items nobody holds, and the matching of ids between sources are each served by one AirMeta endpoint that returns complete data for the view. The endpoint reads its upstreams a fixed number of times, never once per item, and shares its cache across every instance. Airkino calls it when the view needs it and keeps no copy; what it keeps of a held item is the answer, never a cache of AirMeta's.
3. **A missing endpoint is added to AirMeta.** When a view needs public data AirMeta does not compose yet, the work is an AirMeta endpoint, not a table or a per-item loop in Airkino.

ADR 0020's other decisions stand: a page renders from one to three API calls, a list never requests details per item, and a busy AirMeta stops everyone.

## Consequences

- An Airkino view of public data costs one Worker subrequest to AirMeta; the upstream budget for it is paid once for all instances.
- Charts are composed by AirMeta (AirMeta #40) and an artist's albums with covers by AirMeta #43; the artist page moves to the latter. Airkino reads charts directly from AirMeta and drops `music_chart_snapshots`. Only held items keep `music_artworks` rows.
- `music_artist_profiles` stays until AirMeta composes artist profiles, whose fanart.tv background needs a design for keys, since fanart.tv takes the instance's own key.
- AirMeta composes [book lists](https://github.com/bonaysoft/airmeta/blob/main/docs/adr/0014-composed-book-lists.md) and [work and author records](https://github.com/bonaysoft/airmeta/blob/main/docs/adr/0016-composed-book-records.md). Airkino removes `book_identities` and keeps card data for books members hold.
- AirMeta carries more of the product: each composed endpoint needs its own bounds, cache lifetime and behaviour when one upstream fails, recorded in AirMeta's ADRs.
