# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

A self-hoster runs their own Airkino instance and shares it with a small circle of family and friends.

- **Members** browse and discover titles, request what they want, search releases, follow download progress and watch, including while a file is still downloading.
- **The administrator** (the self-hoster, granted by `OIDC_ADMIN_SUBJECTS`) also sets up media sources, indexers, storages and download nodes.

Everyone signs in through the instance's external OIDC provider. There are no local passwords and no self-registration.

## Product Purpose

Airkino is a private cinema in the cloud. The name says it: *air* (in the cloud, no hardware at home) + *kino* (cinema). Users pick something to watch and it plays, from their own cloud drive, for them and their circle. Discovery covers TMDB for movies, series and anime. Books (Open Library) and music (ListenBrainz) are secondary. Release search, download and storage are the machinery behind the screen, not the experience itself.

Success means a member goes from "I want to watch this" to watching it, often before the download has finished, without leaving Airkino.

## Positioning

Airkino makes two claims that neighbouring tools cannot.

**No NAS needed: a large cloud drive is enough.** The traditional stack (the *arr suite, a download client, Plex/Jellyfin) assumes a home NAS or an always-on server with local disks. In Airkino, downloads go straight into cloud storage: S3/R2/MinIO, ZPan, Google Drive or OneDrive. Films and episodes play from that storage directly, and it is laid out so that Emby/Plex/Jellyfin can also read it. The download node is pure-outbound, needs no inbound ports, and can be the hosted download service, so the user does not need to run any hardware of their own.

**The whole chain runs in one place:** discover → search releases → download → deliver to storage → play. This includes play-while-downloading and a built-in per-user Stremio addon. Overseerr/Jellyseerr, Sonarr/Radarr and Stremio each cover only part of that chain.

## Operating Context

- Mainly used in a desktop browser for browsing, configuration and admin work. On a phone it must stay comfortable for quick searches, requests and checking download progress.
- The UI is bilingual: zh-CN and en-US (`src/i18n.ts`).
- The control plane runs on Cloudflare Workers + D1.
- The download node is the hosted download service, or the user runs one anywhere with zero inbound ports. A NAS is optional, never a requirement.
- The films live in the user's cloud drive or object storage.
- Related tools in the user's world: Emby/Plex/Jellyfin (they read the archived library), Stremio (it plays through the addon) and Prowlarr (an optional indexer).

## Capabilities and Constraints

- Torrent search is opt-in: no indexer is enabled on a new instance. The administrator enables the built-in Knaben adapter or adds Prowlarr. Upstream failures degrade gracefully.
- Storage and connector credentials are encrypted at rest and never sent to download nodes.
- Playback:
  - Archived media plays from a short-lived storage link.
  - A file still downloading is streamed through the Worker from verified pieces buffered in R2.
- Each user can have a limited number of Stremio live streams downloading at once (default 2). Resetting the addon link revokes the old one.
- Hosted download is a Charter service. Instance licensing is synced from Charter (ADR 0007, 0008).
- The project is open source under AGPL-3.0.

## Brand Commitments

- The name is **Airkino**.
- The name is a commitment: **air** + **kino** means a cinema in the cloud.
- The product voice: a private cinema for one household's circle. It is not a media-management tool, a public catalogue or a storefront. Watching is the point. Downloading and storage are plumbing, and admin surfaces may stay matter-of-fact.

## Evidence on Hand

- Real product screenshots: `docs/screenshots/` (discover, media-detail, library, downloads).
- Architecture decisions: `docs/adr/0001`–`0008`.
- None of the following exist, and future work must not invent them: testimonials, user counts, benchmarks, press, or pricing.

## Product Principles

1. **One continuous path from wanting to watching.** Each step hands off to the next without sending the user to another tool.
2. **Private by default.** Identity comes from the user's own OIDC provider. Secrets stay on the control plane. Indexers are off until an admin opts in.
3. **The cinema runs on a cloud drive, not a NAS.** Never assume the user has local disks or home hardware. Airkino keeps a clean, media-server-friendly layout in their storage, and the files stay the user's own.
4. **Watching is the experience; acquisition is plumbing.** Member-facing surfaces lead with the films and with playing them. Download state shows up only where it affects watching.
5. **Members first, admin second.** Discovery, requests and watching are the everyday surfaces. Configuration is for one person, used rarely, and must stay out of members' way.
6. **Degrade gracefully.** When upstream sources fail, the app says so plainly and the rest keeps working.

## Accessibility & Inclusion

The UI must work fully in both supported languages (zh-CN, en-US). No further product-specific standard has been established.
