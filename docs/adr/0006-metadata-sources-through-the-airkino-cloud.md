# ADR 0006: Metadata providers read through the Airkino cloud or directly

- Status: accepted
- Date: 2026-12-01
- Supersedes: Contract 1 (TMDB managed proxy) of [ADR 0002](0002-self-hosted-architecture-and-zme-cloud-contract.md)

## Context

ADR 0002 gave TMDB alone a managed mode, configured by a full mirror base URL (`AIRKINO_CLOUD_TMDB_BASE_URL`). MusicBrainz and Cover Art Archive were read directly and could not use the cloud. The Airkino cloud now mirrors several providers from one origin: each at `/v1/{provider}` with the provider's own API shape, and `GET /v1/providers` lists the ones it serves. Airkino needs one rule for every provider, without cloud-specific code in its adapters.

## Decision

- `AIRKINO_CLOUD_METADATA_URL` holds the cloud origin only. Airkino reads a provider's mirror at `{origin}/v1/{provider}`.
- Each media source kind (`tmdb`, `musicbrainz`) runs in one of two modes. The official (`managed`) mode reads the cloud mirror and sends no credentials. The custom mode reads the provider's own API with the provider's own authentication: a TMDB key as a Bearer token, nothing for MusicBrainz. The `musicbrainz` source also governs Cover Art Archive, because covers are keyed by MusicBrainz ids and come with the same albums.
- A use case resolves a `SourceTarget` (`baseUrl`, optional `auth`, `language`) per provider; adapters read whatever target they are given and contain no mode branches.
- The admin page offers the official mode only for a source whose providers all appear in `GET /v1/providers` (read once per isolate for ten minutes, one minute after a failure). Without a configured source, TMDB, which has no keyless custom mode, runs official whenever a cloud is configured; MusicBrainz runs official only while the cloud lists it, so an unreachable cloud leaves it reading MusicBrainz directly.
- The default metadata language is `en-US`, the cloud's default.
- `AIRKINO_CLOUD_TMDB_BASE_URL` and `ZME_CLOUD_TMDB_BASE_URL` are still read for one release, as a TMDB-only mirror at that base URL, only while `AIRKINO_CLOUD_METADATA_URL` is unset, and each logs a deprecation warning once per isolate.
- Image URLs (TMDB posters, Cover Art Archive files) stay on the providers' public hosts; only API reads go through the target. ListenBrainz charts are read directly, because the cloud does not mirror ListenBrainz.

## Consequences

- A new provider the cloud mirrors needs a media source kind and a direct base URL in Airkino, not a new configuration variable.
- The cloud must keep each mirror path-compatible with the provider's API, since Airkino's adapters cannot tell the two apart.
- `media_sources.kind` accepts `musicbrainz`; the migration rebuilds the table with the kind and health-status checks.
