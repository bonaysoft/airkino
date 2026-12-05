# ADR 0021: Airkino keeps what members hold; AirMeta composes public metadata

- Status: accepted
- Date: 2026-12-05

## Context

[ADR 0020](0020-views-read-what-the-instance-keeps.md) had Airkino keep in D1 whatever it read from AirMeta. For films that meant scraping: TMDB serves a title complete in one read, so Airkino stores it when a member adds it and refreshes it in the background. Music and books have no such upstream. An album, an artist or a book is stitched from several sources (MusicBrainz, Deezer, the Cover Art Archive, fanart.tv and Wikipedia; Open Library, Douban and Google Books), and Airkino did the stitching itself, one item at a time. To stop paying for it on every view, each instance then kept its own copy of the stitched result: chart snapshots, artist profiles, artwork for items nobody holds, book identity matches. Every instance stitched and stored the same public data. AirMeta exists so that this is done once: when any instance has read something, every later instance gets it from AirMeta's cache without going upstream.

## Decision

The owner decided on 2026-12-05:

1. **Airkino keeps a copy only of what members hold.** A title, album, book or novel in a member's library is scraped when it is added and refreshed in bounded background work under ADR 0020's rules (kept failures with a retry time, one D1 lease, a cap per run, a stop under the AirMeta cooldown). Card summaries, a held series' episode schedule, a held album's cover and a saved book's card are this kind of copy.
2. **Public metadata comes from AirMeta, composed.** Charts, an artist's discography, an artist's profile, covers of items nobody holds and id matching between sources are each served by one AirMeta endpoint that returns complete data for the view. The endpoint reads its upstreams a fixed number of times, never once per item, and shares its cache across every instance. Airkino calls it when the view needs it and keeps no copy.
3. **A missing endpoint is added to AirMeta.** When a view needs public data AirMeta does not compose yet, the work is an AirMeta endpoint, not a table or a per-item loop in Airkino.

ADR 0020's other decisions stand: a page renders from one to three API calls, a list never requests details per item, and a busy AirMeta stops everyone. This decision replaces its point 2 for data that no member holds.

## Consequences

- An Airkino view of public data costs one Worker subrequest to AirMeta. A cached answer costs AirMeta no upstream budget, and a cold one costs a fixed number of reads, paid once for all instances.
- The copies Airkino keeps of public data go once AirMeta serves it: `music_chart_snapshots` (charts are composed since AirMeta #40), artwork kept for items outside a library, and `music_artist_profiles` (once AirMeta composes artist profiles). The artist page moves to AirMeta's artist albums endpoint (AirMeta #43). Matching held books to Open Library works and Douban authors waits for an AirMeta endpoint and is not stored in Airkino meanwhile.
- AirMeta carries more of the product: each composed endpoint needs its own bounds, cache lifetime and behaviour when one upstream fails, recorded in AirMeta's ADRs.
