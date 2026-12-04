# Music platforms

Each music platform, such as NetEase Cloud Music, owns one directory containing its authentication, API client, mapping, availability, and resource-resolution code. Use cases depend only on `MusicPlatform` from `server/usecases/ports.ts`.

A platform declares its capabilities. `profiles` means it finds public profiles and reads their public playlists without an account. `download` means it downloads songs with a signed-in account; that account is the administrator's music source for the platform ([ADR 0017](../../../docs/adr/0017-music-sources-are-instance-wide.md)), never a member's. `open(null)` gives an anonymous session for public data, and `open(credentials)` gives one that uses an account.

Signing in an account is a provider-neutral state machine. A platform implements `accountAuth.start` and `accountAuth.continue`, returns an opaque state plus a public challenge, and never adds HTTP routes or shared provider-specific input types. Airkino encrypts opaque state between transitions and saves connected credentials without interpreting either value.

To add a platform:

1. Add a new directory that exports one `MusicPlatform`. Its `id` is the connector kind Airkino stores for it.
2. Register it in `registry.ts`.
3. Add its isolated UI module under `src/features/music-connectors/` and register it in the frontend registry. A platform that downloads also registers its sign-in in `src/features/music-sources/`.

Do not add platform routes under `server/http/` or platform functions under `src/lib/api/`. Every platform signs in through `/api/connector-login-attempts` (a member) or `/api/music-source-sign-ins` (the administrator) and their generic continuation endpoints.

Platform directories must not import each other or the registry. Architecture lint enforces that boundary.
