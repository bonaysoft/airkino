<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/airtrove-wordmark-on-dark.svg">
  <img alt="Airtrove" src="docs/brand/airtrove-wordmark-on-light.svg" height="64">
</picture>

**A private media library in the cloud. No NAS: a large cloud drive is enough.**

Ask for a film, series, album or book. Airtrove fetches it into your own cloud drive, files it, and serves it to the browser, every Jellyfin-compatible player, and Stremio.

[![CI](https://github.com/bonaysoft/airtrove/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/bonaysoft/airtrove/actions/workflows/ci.yml)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
[![Downloader image](https://img.shields.io/badge/ghcr.io-airtrove--agent-2496ED?logo=docker&logoColor=white)](https://github.com/bonaysoft/airtrove/pkgs/container/airtrove-agent)
[![Runs on Cloudflare Workers](https://img.shields.io/badge/runs%20on-Cloudflare%20Workers-F38020?logo=cloudflare&logoColor=white)](https://workers.cloudflare.com)

[Features](#features) · [How it works](#how-it-works) · [Self-hosting](#self-hosting) · [Contributing](#contributing)

![Discover](docs/screenshots/discover.jpg)

</div>

## Why Airtrove

Airtrove is for a self-hoster who shares a library with a small circle of family and friends. The usual stack for that, a request app, the *arr apps, a download client, and Plex or Jellyfin, assumes a NAS or an always-on server with local disks, and leaves you to wire the pieces together. Airtrove is one product instead, and it keeps the library in cloud storage.

| You would usually run | Airtrove gives you |
| --- | --- |
| Overseerr or Jellyseerr for requests | Requests with per-member approval policies and quotas |
| Sonarr, Radarr and Lidarr to find, fetch and rename | Automatic fulfilment that picks a release by your rules and files it in a media-server layout |
| qBittorrent or Transmission on a home server | A pure-outbound download node, run anywhere with no inbound ports, or the hosted download service |
| Disks in a NAS | S3, R2, MinIO, ZPan, Google Drive or OneDrive |
| Jellyfin, Plex or Emby to serve players | A built-in Jellyfin-compatible server, a Stremio addon, and a web player |

## Features

**Discover and request.** Films, series and anime come from TMDB, music from MusicBrainz and ListenBrainz, and books from Open Library, with charts, genres, people and artist pages. A member requests what they want; a request the member's policy approves is fulfilled without anyone touching it. Following an artist, author or series tells you of new works, or requests them.

**Get it into your drive.** The download node has built-in BitTorrent and HTTP engines, connects out over a WebSocket, and uploads each file straight into your storage with short-lived grants, so it never holds storage credentials. Torrent search is opt-in: a new instance has no indexer, and the administrator adds Knaben, YTS, TorrentsCSV, SubsPlease, Prowlarr or any Torznab feed. Albums that no indexer has can be fetched song by song from a music service the administrator signs in.

**An organized library.** Everything arrives identified by the title it was requested as and laid out for media servers. Several versions of a title (4K, 1080p) are kept as versions, and identical copies in different storages are one version with several locations. Films get Simplified Chinese subtitles fetched and fitted to their version, and metadata is refreshed in the background.

**Play anywhere.** Infuse, Swiftfin, Jellyfin clients and other Jellyfin-compatible players sign in to the built-in server with an app password and see films, series, music and books. Each member installs their own Stremio addon. In the browser, video and music play and EPUB and PDF books open in place, and a torrent still downloading plays and seeks while the node fetches the pieces you are watching first.

**Private by default.** There is no self-registration: the first visitor creates the administrator, who adds everyone else. Members sign in with an email and password or a passkey. Storage and connector credentials are encrypted at rest. The interface is in English and Simplified Chinese.

| Title | Library | Downloads |
| :---: | :---: | :---: |
| [![Title page](docs/screenshots/media-detail.jpg)](docs/screenshots/media-detail.jpg) | [![Library](docs/screenshots/library.jpg)](docs/screenshots/library.jpg) | [![Downloads](docs/screenshots/downloads.jpg)](docs/screenshots/downloads.jpg) |

## How it works

```mermaid
flowchart LR
  subgraph CF["Your Cloudflare account"]
    W["Airtrove Worker<br/>API · web app · Jellyfin server · Stremio addon"]
    D1[("D1")]
    R2[("R2 stream buffer")]
    W --- D1
    W --- R2
  end
  P["Browser · Jellyfin players · Stremio"] --> W
  N["Download node<br/>(Docker, anywhere)"] -- "outbound WebSocket" --> W
  N -- "direct upload" --> S[("Your cloud drive<br/>S3 · ZPan · Google Drive · OneDrive")]
  P -- "short-lived link" --> S
  W -- "metadata" --> M["AirMeta or TMDB, MusicBrainz, Open Library…"]
```

The control plane is a [Hono](https://hono.dev) app on [Cloudflare Workers](https://workers.cloudflare.com) that serves the React web app, keeps its state in [D1](https://developers.cloudflare.com/d1/), and talks to download nodes through a Durable Object. Archived media plays from a short-lived link to your storage, so its bytes never pass through the Worker. Only a file still downloading is streamed through the Worker, from verified pieces buffered in [R2](https://developers.cloudflare.com/r2/) ([ADR 0004](docs/adr/0004-one-downloader-and-an-r2-stream-buffer.md)).

Public metadata comes through [AirMeta](https://airmeta.tftt.cc), which needs no API key, or straight from each provider with your own key. Every outside service an instance reads is listed, and can be switched, on Admin › Metadata ([ADR 0006](docs/adr/0006-metadata-sources-through-airmeta.md)).

## Self-hosting

You need a Cloudflare account, a cloud drive Airtrove can write to, and somewhere to run a Docker container for the download node, unless you use hosted download. Building needs Node.js 24 and pnpm 10.

### 1. Deploy the Worker

```bash
git clone https://github.com/bonaysoft/airtrove.git
cd airtrove
pnpm install

npx wrangler d1 create airtrove
npx wrangler r2 bucket create airtrove-stream-buffer
npx wrangler queues create media-download-dispatch
```

In `wrangler.toml`, set `database_id` to the id `d1 create` printed, and set `PUBLIC_APP_ORIGIN` to your instance's address or delete it, in which case the origin is the first request's and can be changed later in Admin › Instance. Give the bucket a lifecycle rule that deletes objects after one day, then deploy:

```bash
pnpm run deploy   # builds, applies D1 migrations, deploys the Worker
```

No secret is required: the instance secret is generated on first use and kept in D1. To keep it out of D1, set one before the first deploy with `npx wrangler secret put INSTANCE_SECRET` (at least 32 random characters).

### 2. Set up the instance

Open the instance. The first visit creates the administrator account. Then, in Admin:

1. **Metadata**: use the AirMeta proxy, or connect a provider directly with your own key.
2. **Storages**: add an S3-compatible bucket, a ZPan workspace, a Google Drive or a OneDrive, and check that its health check passes.
3. **Indexing**: add an indexer. None is enabled by default.
4. **Downloads**: add a download node, or connect the instance to the cloud to use hosted download.
5. **Users**: add family and friends.

Password-reset and notification mail goes out through [Cloudflare Email Service](https://developers.cloudflare.com/email-service/): onboard your sending domain, then set the sender address in Admin › Instance. [Accounts](docs/accounts.md) covers account settings and upgrading an instance from external OIDC.

### 3. Start a download node

Adding a node shows a join token that works once within 24 hours. Run the node on any machine with outbound internet access:

```bash
docker run -d \
  --name downloader \
  --restart unless-stopped \
  -e JOIN_TOKENS='https://<your-instance-host>#<join-code>' \
  -v downloader-data:/data \
  ghcr.io/bonaysoft/airtrove-agent:latest
```

Every option, seeding, and a Compose file are in [downloader/README.md](downloader/README.md).

### Editions

The Community edition is free and limits scale: one storage, one own download node, five members, one indexer and one notification channel. Pro, a license bought in the cloud and synced to the instance, lifts those limits and adds request quotas, automatic upgrades and machine-translated subtitles.

## API

Every instance serves its OpenAPI document at `/api/openapi.json` and a Scalar reference at `/api/docs`. The API accepts a signed-in account session ([ADR 0009](docs/adr/0009-own-accounts-on-better-auth.md)).

## Contributing

Issues and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) covers local development, the architecture's boundaries, the gates every change passes, and the tests. What the product does is specified in [`spec/`](spec/README.md), the architecture decisions are in [`docs/adr/`](docs/adr/), and the visual system is in [DESIGN.md](DESIGN.md).

To report a security issue, follow [SECURITY.md](SECURITY.md) instead of opening an issue.

## Disclaimer

Airtrove ships with no content and no torrent site enabled, and it does not host or proxy media for others. It is meant for personal and household use. You are responsible for what you download and for following the laws and service terms where you live. Running it commercially is at your own risk and liability.

## License

[AGPL-3.0-only](LICENSE). If you run a modified Airtrove for others over a network, you must offer them its source.
