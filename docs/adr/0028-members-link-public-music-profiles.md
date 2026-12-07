# ADR 0028: Members link a public music profile instead of signing in

- Status: accepted
- Date: 2026-12-04

## Context

After ADR 0017 a member's NetEase sign-in fetched no audio; it was kept only to read the member's playlists. Signing in took a QR scan or an SMS code, kept the member's session sealed on the instance, and lapsed every few weeks, after which the member had to sign in again.

## Decision

The owner decided on 2026-12-04 that a member never signs in to a music service. Like Douban, the member links their public profile on a service that has profiles (the `profiles` capability), and its public playlists sync.

1. **A member finds their profile** by a profile link, a numeric id or a nickname, and picks themselves from the results (name and picture). Linking it creates or replaces their connector of that kind: the profile id, its name and picture, and no credentials. Linking another profile starts the choice of playlists over. [rule: airkino/members-link-public-profiles]
2. **A sync reads the profile with the service's music source account** when one is on, for fewer rate limits, and anonymously otherwise. It never marks a profile connector `reauth_required`; a profile that no longer exists is an error on the row. [rule: airkino/members-link-public-profiles]

Private playlists cannot be read by anyone, so the member is told to make a playlist public to sync it.

4. **Only an administrator signs in**, as the music source. The member sign-in endpoints (`/api/connector-login-attempts`) and the member QR and SMS dialogs are gone. [rule: airkino/audio-comes-from-music-sources] [rule: airkino/members-link-public-profiles]

## Consequences

- The migration keeps every NetEase connector, its id, its profile id (already the NetEase user id), its playlists, selections and subscriptions, forgets its sign-in and marks it `connected`. Members' sign-in attempts are dropped.
- `connector_login_attempts` now holds only music source sign-ins, still told apart by `purpose`.
