# ADR 0020: Pages compose on the server, and AirMeta is read in bounded batches

- Status: accepted
- Date: 2026-12-05

## Context

Every page spends a self-hosted owner's Workers and D1 allowance, and every read of AirMeta spends a shared service's capacity. On 2026-12-04 a single member testing the app was refused by AirMeta again and again. The production logs traced it to how Airkino read it:

- The calendar asked AirMeta for 303 films 2,439 times in an hour, because a failed read was never kept and every view retried it.
- Card grids fetched full title details per card, three to seven reads each, and one settled search fired seven Worker requests and about a hundred cover reads.
- Music pages resolved every cover and photo on every view.
- A refusal from AirMeta was retried by the SPA and by background jobs, which deepened it.

## Decision

1. **A page renders from one to three API calls composed on the server.** A list never requests details per item; a page whose parts arrive at different speeds splits by latency, never by item. [rule: airkino/pages-compose-on-the-server]
2. **A view reads AirMeta synchronously only for what the instance has never read**, in one capped batch; anything beyond the cap, and anything stale, goes to background work. [rule: airkino/views-read-airmeta-in-one-batch]
3. **Background refreshes are bounded.** A failure is kept with a retry time, one refresher runs at a time under a D1 lease, and each run has a cap. [rule: airkino/refreshers-are-bounded]
4. **A 429 from AirMeta stops everyone.** It becomes `503 metadata-busy` with `Retry-After` and an instance-wide cooldown that background work yields to, and neither the server nor the SPA retries it. [rule: airkino/airmeta-busy-stops-everyone]
5. **Caching AirMeta's answers is AirMeta's.** Requests to it carry no `cf.cacheTtl`, which does nothing on a Worker-to-Worker fetch. [rule: airkino/no-cf-cache-ttl]

## Consequences

- Warm pages cost no AirMeta reads; cold ones cost one bounded batch that fills in over later runs.
- A kept answer can be wrong until it is refreshed.
