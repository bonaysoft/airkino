# ADR 0020: Views read what the instance keeps; AirMeta is read once, in bounded background work

- Status: accepted; decision 2 narrowed by [ADR 0021](0021-airmeta-composes-public-metadata.md) to what members hold: chart snapshots, artist profiles and artwork of items nobody holds come composed from AirMeta and are not kept
- Date: 2026-12-05

## Context

Two quotas pay for every page Airkino renders. A self-hosted instance pays for its own Worker invocations and D1 work, and AirMeta's upstream budget (60 cache misses a minute per caller IP, and every Worker subrequest reaches AirMeta from one Cloudflare address) is paid by the AirMeta operator. On 2026-12-04 a single member testing the app hit AirMeta's rate limit repeatedly. The production logs traced it to how Airkino called AirMeta, not to the limit:

- The calendar asked AirMeta for 303 films 2,439 times in an hour, because a failed read was never kept and every view retried it; flipping through months fired ten batches in sixteen seconds, because each view started its own refresh, once per language.
- Card grids (Saved, Home, Downloads) fetched full title details per card, three to seven AirMeta reads each.
- One title page made three to fourteen reads before it could render; the person page read the same credits twice.
- One settled search fired seven Worker requests and about a hundred cover reads.
- Music Library, artist pages and Discover resolved every cover and photo on every view, about a thousand reads for a medium library and two hundred for one Discover view.
- A 429 from AirMeta was retried by the SPA and by background jobs, which deepened the throttle.

## Decision

The owner decided on 2026-12-05 that a page must render fast and must spend neither quota on work it has already done.

1. **A page renders from one to three API calls.** The server, not the browser, composes what a page needs. A list never requests details per item. A page whose parts arrive at different speeds splits by latency (title core first, extras after; search groups streamed as NDJSON in one request), never by item. [rule: airkino/pages-compose-on-the-server]
2. **What members hold is kept in D1, and views read it.** What Airkino reads from AirMeta about a held item is stored once, independent of the viewer's language where the data allows, and a view does not call AirMeta for what is kept. This replaces the "keeps no copy" rule of [ADR 0019](0019-music-is-addressed-by-musicbrainz-id.md) point 4 for held items: AirMeta's cache costs AirMeta no budget, but every Airkino request to it still costs a Worker subrequest and its latency, and a miss after AirMeta's TTL costs the upstream budget again. [ADR 0021](0021-airmeta-composes-public-metadata.md) narrowed it to held items; public data is not kept. [rule: airkino/keep-only-what-members-hold]
3. **A view calls AirMeta synchronously only for what the instance has never read**, in one batch (chunks of 50), capped per request; anything beyond the cap, and anything stale, goes to background work. [rule: airkino/airmeta-reads-are-bounded]
4. **Background work is incremental and bounded.** A failure is kept with a retry time (backing off up to a day), so nothing is re-read before then. One D1 lease lets one refresher run at a time. Each run has a fixed cap. A refresher only refreshes what members still read. [rule: airkino/airmeta-reads-are-bounded]
5. **A busy AirMeta stops everyone.** A 429 from the AirMeta origin (not from other upstreams) becomes `503 metadata-busy` with `Retry-After`, capped at fifteen minutes, and sets an instance-wide cooldown in `site_settings`. Background jobs and queues yield until it ends. The SPA retries no request the server answered. [rule: airkino/airmeta-busy-stops-everyone]
6. **Reference data** (genre lists, the provider listing) is memoised per isolate, and in-flight reads are shared within a request. Requests to AirMeta carry no `cf.cacheTtl`, which does nothing on a Worker-to-Worker fetch. [rule: airkino/no-cf-cache-ttl] [rule: airkino/airmeta-reads-are-bounded]

## Consequences

- Warm pages cost no AirMeta reads; cold ones cost one bounded batch. The first calendar view after the migration in #260 shows what the first batch returns and fills in over later runs.
- A kept answer can be wrong until it is refreshed: a wrong Deezer match stays up to 30 days and a Douban match until corrected (#252).
- Each store adds a table and a refresher to maintain, and the D1 migrations that come with them must be applied after each deploy.
- Known gaps are tracked as issues: extras re-reading details on a cold isolate (#262), music artwork backfill not recording busy (#263), the request picker's artwork cost (#255).
