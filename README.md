<div align="center">

# Airkino

**Your private cinema in the cloud — no NAS, just a large cloud drive. Discover movies, series and anime, and watch them from your own storage, even while they download.**

[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL--3.0-blue.svg)](#license)
![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-149ECA?logo=react&logoColor=white)
![Hono](https://img.shields.io/badge/Hono-API-E36002?logo=hono&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)

![Discover](docs/screenshots/discover.jpg)

</div>

## What is Airkino?

Airkino (*air* + *kino*, a cinema in the cloud) is a self-hosted private cinema for you and your circle. Where the traditional stack assumes a NAS or an always-on server with local disks, Airkino only needs a large cloud drive: it unifies **discovery**, **release search**, and **acquisition**, and plays straight from your storage. Browse titles from TMDB (movies, series, anime), Open Library (books), and ListenBrainz (music), search torrents with the built-in Knaben indexer once an administrator enables it (or your own Prowlarr instance), and dispatch downloads either to a pure-outbound **Airkino Agent** (`downloader/`) that uploads directly to your storage, or to a traditional download client.

The control plane runs on Cloudflare's edge: a [Hono](https://hono.dev) API on [Workers](https://workers.cloudflare.com) serves the React SPA, stores state in [D1](https://developers.cloudflare.com/d1/), and coordinates live download agents through a [Durable Object](https://developers.cloudflare.com/durable-objects/) (`DownloaderHub`). Archived media plays straight from your storage; only a file still downloading passes through the Worker, from verified pieces buffered in [R2](https://developers.cloudflare.com/r2/) while someone watches it ([ADR 0004](docs/adr/0004-airkino-downloader-streaming-and-opt-in-indexers.md)).

- **Opt-in torrent search**: no indexer is enabled on a new instance; an administrator can turn on the built-in Knaben adapter (with a custom base URL) and degrade gracefully on upstream failures, or add Prowlarr for private or custom trackers.
- **Pure-outbound self-hosted download node**: [`downloader/`](downloader/README.md) runs a Go worker with built-in BitTorrent (anacrolix/torrent) and HTTP engines over outbound WebSocket with zero inbound ports and streams parts directly to **S3 / MinIO / R2**, **ZPan**, **Google Drive**, or **OneDrive** using short-lived presigned grants. Airkino lays the archive out as an Emby/Plex/Jellyfin library ([ADR 0005](docs/adr/0005-airkino-decides-storage-layout.md)).
- **Play while downloading**: a running torrent download plays in the browser and can be seeked anywhere; the agent fetches the pieces the player waits for first. Once archived, playback redirects to a short-lived link from the storage.
- **Built-in Stremio addon**: each user installs their own addon link from Settings. A film or episode in the media index plays straight from the storage; one that is not is searched on the enabled indexers and streamed while it downloads, then archived and indexed like any download. A user can have two such streams downloading at once (`STREMIO_LIVE_STREAM_LIMIT` changes it), and resetting the link revokes the old one.
- **Private and admin-managed**: identity comes exclusively from your external OIDC provider (no local passwords or self-registration), storage and connector credentials are encrypted at rest and never sent to download nodes, and standards-compliant DPoP tokens support least-privilege Agent access.

## Screenshots

| Title detail | My Library | Downloads |
| :---: | :---: | :---: |
| [![Title detail](docs/screenshots/media-detail.jpg)](docs/screenshots/media-detail.jpg) | [![My Library](docs/screenshots/library.jpg)](docs/screenshots/library.jpg) | [![Downloads](docs/screenshots/downloads.jpg)](docs/screenshots/downloads.jpg) |

## Self-hosting quick start

### Prerequisites

- **Node.js ≥ 24** and **pnpm 10**
- An external **OIDC provider** (Authorization Code + PKCE S256)
- A **TMDB API key** for the custom mode, unless the Airkino cloud at `AIRKINO_CLOUD_METADATA_URL` serves TMDB
- **Docker** to run the self-hosted [`downloader/`](downloader/README.md) agent, the Airkino downloader

### 1. Run Airkino locally

```bash
git clone https://github.com/bonaysoft/airkino.git
cd airkino
pnpm install
```

Copy `.dev.vars.example` to `.dev.vars` and configure your OIDC client, administrator subject, and encryption secrets:

```dotenv
PUBLIC_APP_ORIGIN=http://localhost:7171
OIDC_ISSUER=https://identity.example/tenant
OIDC_CLIENT_ID=airkino-local
OIDC_ADMIN_SUBJECTS=your-subject
CONNECTOR_CREDENTIALS_SECRET=replace-with-a-different-32-character-secret
DOWNLOAD_RESOURCE_REF_SECRET=replace-with-another-independent-32-character-secret
```

Apply local D1 migrations and start the dev server:

```bash
pnpm db:migrate:local
pnpm dev          # → http://localhost:7171
```

Airkino serves its public Scalar API reference at [http://localhost:7171/api/docs](http://localhost:7171/api/docs), backed by `/api/openapi.json`.

### 2. Configure sources, storage, and downloader

Sign in through your external OIDC provider (initial administrator access is granted solely by `OIDC_ADMIN_SUBJECTS`). Then open the Admin pages:

1. **Media sources**: for TMDB and MusicBrainz, keep the official mode for providers the Airkino cloud at `AIRKINO_CLOUD_METADATA_URL` lists, or choose your own configuration (your TMDB API key; MusicBrainz needs none). See [ADR 0006](docs/adr/0006-metadata-sources-through-the-airkino-cloud.md).
2. **Indexers**: no indexer is enabled by default. Enable the built-in **Knaben** (its base URL is editable) or add Prowlarr in System > Indexers.
3. **Storages**: add an **S3-compatible** (MinIO / R2 / AWS S3), **ZPan**, **Google Drive**, or **OneDrive** target and verify its health check.
4. **Downloaders**: add a downloader; saving it shows its join token, which works once within 24 hours. Start a download node with it on your NAS or server (no inbound ports required):

```bash
docker run -d \
  --name airkino-downloader \
  --restart unless-stopped \
  -e AIRKINO_JOIN='https://<your-airkino-host>#<join-code>' \
  -v airkino-downloader-data:/data \
  ghcr.io/bonaysoft/airkino-agent:latest
```

All container options and a Compose file are documented in [downloader/README.md](downloader/README.md).

### 3. Verify the full self-hosted stack locally

With Docker running, you can exercise the complete container pipeline (local Knaben test source → Airkino `DownloaderHub` DO → real `downloader/` container → direct multipart upload to MinIO → completion and SHA-256 verification):

```bash
node scripts/e2e-self-hosted-stack.mjs
```

### 4. Deploy to Cloudflare

```bash
wrangler secret put CONNECTOR_CREDENTIALS_SECRET
wrangler secret put DOWNLOAD_RESOURCE_REF_SECRET
wrangler secret put OIDC_CLIENT_SECRET          # only for a confidential OIDC client
pnpm db:migrate:remote
pnpm deploy
```

OIDC client setup, environment rules, and upgrade procedures are documented in [external OIDC deployment](docs/oidc-deployment.md) and [OIDC migration](docs/oidc-migration.md).

## Tech overview

| Layer | Stack |
| --- | --- |
| Frontend | React 19, React Router 7, TanStack Query, Tailwind CSS 4, i18n (中文 / English) |
| Backend | Hono API on Cloudflare Workers + Durable Objects (`DownloaderHub`), serving the SPA as static assets |
| Identity | External OIDC (Authorization Code + PKCE S256), opaque local sessions, RFC 9728 + DPoP Resource Server |
| Data | Cloudflare D1 (SQLite) via Drizzle ORM |
| Discovery & Search | TMDB (`managed` / `custom`), Open Library, ListenBrainz · Douban and Netease Cloud Music connectors · Built-in Knaben & Prowlarr indexers |
| Download & Storage | Pure-outbound `downloader/` (`airkino_agent`, Go, built-in BitTorrent + HTTP engines) · S3 / ZPan / Google Drive / OneDrive direct uploads |
| Tooling | TypeScript, Biome, Vitest, Playwright, Go, Docker, Wrangler, pnpm |

Architecture decisions and cross-repository contracts live in `docs/adr/`:

- [ADR 0001: External OIDC identity and a versioned resource API](docs/adr/0001-external-oidc-and-resource-api.md)
- [ADR 0002: Self-hosted direct-upload architecture and airkino-cloud integration contract](docs/adr/0002-self-hosted-architecture-and-zme-cloud-contract.md)

OAuth clients discover Resource Server metadata at `/.well-known/oauth-protected-resource/api` and operations at `/api/openapi.json`; see the [Resource Server guide](docs/resource-server.md).

## Contributing

The development workflow, layered architecture boundaries, gates, testing tiers, and database/codegen conventions are documented in **[CONTRIBUTING.md](CONTRIBUTING.md)**. The design system reference is in [DESIGN.md](DESIGN.md).

## Disclaimer

Airkino is intended for **self-hosted, personal or household use only**. It does not store downloaded media, and you are solely responsible for how you use it and for complying with the laws and service terms in your jurisdiction.

**Running this project for commercial purposes is entirely at your own risk; you assume all resulting legal liability.** The software is provided "as is", without warranty of any kind, as set out in the license below.

## License

[AGPL-3.0-only](https://www.gnu.org/licenses/agpl-3.0.en.html).
