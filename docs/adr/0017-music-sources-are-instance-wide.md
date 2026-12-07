# ADR 0017: Music sources are instance-wide accounts the administrator signs in

- Status: accepted
- Date: 2026-12-04

## Context

ADR 0016 fetched a requested song with a member's own NetEase sign-in: the requester's first, then any other member's. Every member who wanted music had to sign in a paid account, a member's account served other members' requests without their say, and whether a song could be fetched was checked and stored once per member.

## Decision

The owner decided on 2026-12-04 that a music service account is signed in once, by the administrator, as an instance-wide music source, the way indexers are the instance's sources of torrents. A paid membership downloads songs legally; Airkino uses no cracked clients or third-party resolvers.

1. **A music source is one row of `music_sources`**: the service, its account, its sealed sign-in, a status (`connected`, `reauth_required`, `error`), an on/off switch and a priority. There is one live source per service. Signing the service in again replaces the account of its source, which is how a source whose sign-in expired is repaired. [rule: airkino/audio-comes-from-music-sources]
2. **Only administrators see and change sources**, on Admin › Indexers › Music sources, through `/api/music-sources` and `/api/music-source-sign-ins`. A sign-in reuses the members' sign-in state machine and its `connector_login_attempts` rows, told apart by their `purpose`. [rule: airkino/audio-comes-from-music-sources]
3. **Every path that fetches audio goes through the sources.** A request searches the sources that are on, in their order, and downloads from the first that serves the song in full. A member's Download of a playlist song goes through the source of the song's service, and without one the member is told the administrator has not set it up. A member's own sign-in never fetches audio. [rule: airkino/audio-comes-from-music-sources]
4. **Whether a song can be fetched is checked once for the instance**, per source and song, with the source's account, and every member sees the same answer. A source the service signs out is marked `reauth_required` and skipped until the administrator signs it in again. [rule: airkino/audio-comes-from-music-sources]

## Consequences

- Members' NetEase sign-ins remain only to sync their playlists, until playlists are read from public profiles.
- The migration drops the per-member availability cache and the download keys that had not expired, since both named members' sign-ins.
- The page tells the administrator that one account serves every member and that a service's terms limit sharing an account; complying with them is the administrator's call.
