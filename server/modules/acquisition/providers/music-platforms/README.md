# Music platforms

Each music platform, such as NetEase Cloud Music, owns one directory containing its authentication, API client, mapping, availability, and resource-resolution code. Use cases depend only on `MusicPlatform` from the acquisition module's `ports.ts`.

A platform declares its capabilities. `profiles` means it finds public profiles and reads their public playlists without an account; a member links their profile there and never signs in ([ADR 0017](../../../../../docs/adr/0017-music-accounts-are-the-instances.md)). `download` means it downloads songs with a signed-in account; that account is the administrator's music source for the platform ([ADR 0017](../../../../../docs/adr/0017-music-accounts-are-the-instances.md)), never a member's. `open(null)` gives an anonymous session for public data, and `open(credentials)` gives one that uses an account.

Only an administrator signs an account in, as the music source. Signing in is a provider-neutral state machine. A platform implements `accountAuth.start` and `accountAuth.continue`, returns an opaque state plus a public challenge, and never adds HTTP routes or shared provider-specific input types. Airtrove encrypts opaque state between transitions and saves connected credentials without interpreting either value.

To add a platform:

1. Add a new directory that exports one `MusicPlatform`. Its `id` is the connector kind Airtrove stores for it.
2. Register it in `registry.ts`.
3. Add its isolated UI module under `src/features/music-platforms/` and register it in the frontend registry. A platform that downloads also registers its sign-in in `src/features/music-sources/`.

Do not add platform routes under a module's `http/` or platform functions under `src/lib/api/`. A member links a profile through `/api/music-profiles` and `POST /api/connectors`; only the administrator signs in, through `/api/music-source-sign-ins` and its generic continuation endpoints.

Platform directories must not import each other or the registry. Architecture lint enforces that boundary.
