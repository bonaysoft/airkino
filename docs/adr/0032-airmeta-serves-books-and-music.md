# ADR 0032: AirMeta serves books and music

- Status: accepted
- Date: 2026-12-09

## Context

Allowing direct connections has made the source setting apply to only a few
routes. Those routes duplicated upstream parsing and did not share the cache for
AirMeta's composed answers.

## Decision

Airtrove reads music and book metadata through AirMeta's domain APIs. The artist
profile supplies the canonical identifier and primes the shared upstream cache.
Airtrove then reads the discography, similar artists, and popular tracks in
parallel. Language affects the profile only.

AirMeta supplies trusted names for works and their creators. Airfin core parses
scan paths, identifies chapter folders, compares names across scripts and ranks
candidates. Airtrove passes the names to core, keeps display credits separate
from matching evidence and decides which files to add to the library.

## Consequences

Media keys retain their source identifiers because libraries and lists already
store them. Old source settings stay outside the active source repository.
AirMeta publishes the new endpoints before Airtrove starts using them.
