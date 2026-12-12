# ADR 0021: Airtrove keeps what members hold; public metadata is read composed

- Status: accepted
- Date: 2026-12-05

## Context

Airtrove kept in D1 whatever it read about a work. Films have an upstream that serves a title complete in one read. Music and books do not: an album, an artist or a book is stitched from several sources, and Airtrove did the stitching itself, one item at a time, and kept the result per instance, including chart snapshots, artist profiles and artwork for items nobody holds. Every instance repeated the same work and stored the same copies.

## Decision

1. **Airtrove keeps a copy only of what members hold.** A work in the library or on a member's list is read when it is added and refreshed in the bounded background work of [ADR 0020](0020-views-read-what-the-instance-keeps.md).
2. **AirMeta owns provider integration and composition for books and music. Airtrove reads its domain APIs and preserves source identifiers already stored in libraries and lists.** Charts, an artist's discography and profile, covers of items nobody holds and the matching of ids come from one AirMeta endpoint per need, never one read per item; public data AirMeta does not compose yet calls for a new AirMeta endpoint, not a table or a per-item loop here. [rule: app/public-metadata-is-read-composed]

## Consequences

- An Airtrove view of public data costs one Worker subrequest.
- AirMeta can share upstream results across instances. Changing a composed response requires coordination across the service boundary.
