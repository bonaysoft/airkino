# ADR 0006: Metadata providers read through AirMeta or directly

- Status: accepted
- Date: 2026-12-01
- Supersedes: Contract 1 (TMDB connections) of [ADR 0002](0002-self-hosted-architecture-and-zme-cloud-contract.md)

## Context

ADR 0002 gave TMDB alone a proxy connection, configured by a full mirror base URL (`AIRKINO_CLOUD_TMDB_BASE_URL`). MusicBrainz and Cover Art Archive were read directly and could not use a mirror. AirMeta, a public metadata mirror run separately from Airkino, now mirrors several providers from one origin: each at `/v1/{provider}` with the provider's own API shape, and its provider listing names the ones it serves. Airkino needs one rule for every provider, without mirror-specific code in its adapters.

## Decision

- AirMeta's origin, `https://airmeta.tftt.cc`, is fixed in the code, so a deployment configures nothing to use it; only tests stand it in, through `AIRMETA_ORIGIN`. Airkino reads a provider's mirror at `{origin}/v1/{provider}`. [rule: airkino/airmeta-origin-is-built-in]
- Each media source kind (`tmdb`, `musicbrainz`) has a connection setting. The `proxy` connection reads the AirMeta mirror. The `direct` connection reads the provider's own API with the provider's own authentication: a TMDB key as a Bearer token, nothing for MusicBrainz. The `musicbrainz` source also governs Cover Art Archive, because covers are keyed by MusicBrainz ids and come with the same albums. [rule: airkino/providers-read-a-source-target]
- Airkino sends its installation ID and a proof signed with its Keel-registered key to the built-in AirMeta API. Cloudflare Workers can share an egress IP, so the ID lets AirMeta meter each installation separately. The proof lets AirMeta apply the higher quota to an account-bound installation. When signing is unavailable, Airkino can use its current license certificate. The transport strips these headers before following redirects outside that API. [rule: airkino/airmeta-requests-identify-the-instance]
- A use case resolves a `SourceTarget` (`baseUrl`, optional `auth`, `language`) per provider; adapters read whatever target they are given and contain no mode branches. [rule: airkino/providers-read-a-source-target]
- The admin page offers the proxy connection only for a source whose providers all appear in AirMeta's provider listing (read once per isolate for ten minutes, one minute after a failure). Without a configured source, TMDB, which has no keyless direct connection, uses the proxy; MusicBrainz uses the proxy only while AirMeta lists it, so an unreachable AirMeta leaves it reading MusicBrainz directly. [rule: airkino/metadata-source-before-use]
- The default metadata language is `en-US`, AirMeta's default. [rule: airkino/providers-read-a-source-target]
- Image URLs (TMDB posters, Cover Art Archive files) stay on the providers' public hosts; only API reads go through the target. [rule: airkino/providers-read-a-source-target]
- The keyed add-ons (OMDb, fanart.tv, MDBList) read AirMeta without a key while it lists them, and are on by default until the administrator turns one off; the administrator's own key makes an add-on read the provider itself. A keyed add-on AirMeta does not list needs that key to be turned on. ListenBrainz charts read AirMeta while it lists ListenBrainz, and ListenBrainz itself otherwise. AirMeta lists only the providers it holds credentials for, so the listing is what decides. [rule: airkino/metadata-source-before-use]

## Consequences

- A new provider AirMeta mirrors needs a media source kind and a direct base URL in Airkino, not a new configuration variable.
- AirMeta must keep each mirror path-compatible with the provider's API, since Airkino's adapters cannot tell the two apart.
- `media_sources.kind` accepts `musicbrainz`; the migration rebuilds the table with the kind and health-status checks.
