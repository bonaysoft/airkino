# ADR 0021: Airkino keeps what members hold; public metadata is read composed

- Status: accepted
- Date: 2026-12-05

## Context

Airkino kept in D1 whatever it read about a work. Films have an upstream that serves a title complete in one read. Music and books do not: an album, an artist or a book is stitched from several sources, and Airkino did the stitching itself, one item at a time, and kept the result per instance, including chart snapshots, artist profiles and artwork for items nobody holds. Every instance repeated the same work and stored the same copies.

## Decision

1. **Airkino keeps a copy only of what members hold.** A work in the library or on a member's list is read when it is added and refreshed in the bounded background work of [ADR 0020](0020-views-read-what-the-instance-keeps.md). [rule: airkino/keep-only-what-members-hold]
2. **Public metadata is read composed, one AirMeta call per need, and not kept.** Charts, an artist's discography and profile, covers of items nobody holds and the matching of ids come from one AirMeta endpoint per need, never one read per item; public data AirMeta does not compose yet calls for a new AirMeta endpoint, not a table or a per-item loop here. [rule: airkino/public-metadata-is-read-composed]

## Consequences

- An Airkino view of public data costs one Worker subrequest.
- Admin › Metadata › Sources shows one AirMeta row for composed data, beside a row for each upstream Airkino queries itself.
