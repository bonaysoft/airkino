# ADR 0017: Music service accounts are the instance's, and members link public profiles

- Status: accepted
- Date: 2026-12-04

## Context

A requested song was fetched with a member's own NetEase sign-in: the requester's first, then any other member's. Every member who wanted music had to sign in a paid account, a member's account served other members' requests without their say, and whether a song could be fetched was checked and stored per member. The sign-in itself took a QR scan or an SMS code, kept a sealed session on the instance, and lapsed every few weeks, though after that change it only read the member's playlists.

## Decision

1. **A music service account is signed in once, by the administrator, as an instance-wide music source**, the way indexers are the instance's sources of torrents. Every path that fetches audio uses the sources, never a member's account. [rule: airkino/audio-comes-from-music-sources]
2. **A member never signs in to a music service.** They link their public profile, which keeps no credentials, and its public playlists sync. [rule: airkino/members-never-sign-in-to-music]

## Consequences

- One account serves every member; a service's terms on sharing an account are the administrator's call.
- Private playlists cannot be read, so a member makes a playlist public to sync it.
