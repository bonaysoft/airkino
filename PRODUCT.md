# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

A self-hoster runs their own Airtrove instance and shares it with a small circle of family and friends.

- **Members** discover films, series, anime, music and books, ask for what they want, and watch or listen to it, on the web or in any player that speaks the Jellyfin protocol.
- **The administrator** (the self-hoster, the first account created on the instance) also connects storages, download nodes, indexers and metadata sources, and approves requests.

Accounts are Airtrove's own (Better Auth): email and password, with passkeys. There is no self-registration: the administrator adds each member, and Pro can also send an invitation by email.

## Product Purpose

Airtrove is **a private media library in the cloud that needs no NAS: a large cloud drive is enough.** It does three things end to end:

1. **Gets media.** A member asks for a title; the request is fulfilled automatically: a release is picked, downloaded by a pure-outbound download node, and written straight into the cloud drive.
2. **Organizes it, invisibly.** Everything enters the library already organized: identified by the title it was requested as, laid out in a media-server-friendly structure. Several versions of a title (4K, 1080p, ...) are kept and presented as versions; identical copies in different storages are one version with several locations, chosen by the system. Organizing is the core logic of the system, not a feature the user operates.
3. **Serves it to players.** The library is published through the Jellyfin protocol (the built-in `airfin-core` server), so Infuse, Jellyfin clients, Swiftfin, TV boxes and any other Jellyfin-compatible player can browse and play it. A per-user Stremio addon does the same for Stremio.

Airtrove **is not a player client** and never will be. The web app is where people discover, get, browse and manage their library, and it plays what a browser can play, with a complete playback experience. Anything a browser cannot play is handed to an external player (such as IINA) or offered as a playable address. There is no half-capable web player for it.

Success means a member goes from "I want this" to playing it, in the browser or in their own player, without ever thinking about files.

## Positioning

- **No NAS.** The traditional stack (the *arr suite, a download client, Plex/Jellyfin/Emby) assumes a home NAS or an always-on server with local disks. Airtrove's library lives in S3/R2/MinIO, ZPan, Google Drive or OneDrive. The download node is pure-outbound, needs no inbound ports, and can be the hosted download service, so the user runs no hardware of their own.
- **One system instead of a stack.** Overseerr/Jellyseerr (requests), Sonarr/Radarr/Lidarr (acquisition and organization) and Jellyfin/Plex (serving) are one product here, so nothing has to be wired together and nothing has to be tidied up by hand.
- **Every Jellyfin player is an Airtrove player.** Airtrove does not compete with players; it is the server behind them.

## Operating Context

- Members use the web app on a desktop browser and on phones: discovering, requesting, checking progress, playing in the browser. Long-form viewing often happens in a dedicated player (Infuse, a Jellyfin client on the TV, IINA on a Mac).
- The UI is bilingual: zh-CN and en-US (`src/i18n.ts`).
- The control plane runs on Cloudflare Workers + D1. The download node is the hosted download service, or the user runs one anywhere with zero inbound ports. A NAS is optional, never a requirement.
- Related tools in the user's world: Jellyfin-compatible players, Stremio, Prowlarr (an optional indexer), Douban and Netease (imports).

## Capabilities and Constraints

- **Media kinds:** films, series and anime (TMDB), music (MusicBrainz/ListenBrainz), books (Open Library). All three are first-class.
- **Acquisition:** a request is the single way to get something not yet in the library. Approval is a per-user policy, and an approved request is fulfilled automatically. Manual release search is the administrator's override.
- **Torrent search is opt-in.** A new instance starts with an empty indexer list. The administrator adds an indexer. Upstream failures degrade gracefully.
- **Playback:**
  - Archived media plays from a short-lived storage link.
  - A file still downloading is streamed through the Worker from verified pieces buffered in R2 (play while downloading).
  - Playback progress is shared across clients through the Jellyfin server's own store.
- Storage and connector credentials are encrypted at rest and never sent to download nodes.
- Hosted download is a cloud service that follows the cloud account the instance is connected to, and instance licensing is synced from the cloud ([ADR 0011](docs/adr/0011-the-instance-talks-to-the-cloud-with-its-own-key.md)).
- The project is open source under AGPL-3.0.

## Brand Commitments

- The name is **Airtrove**. *Air* is the cloud. *Kino* is where the name comes from: film was the first thing the product did. The product is a media library, not a cinema, and its copy does not use cinema metaphors.
- The voice is plain and calm: the library is "yours", things are "in your library" or "arriving", and the system's machinery (torrents, indexers, file layout) stays out of member-facing words.

## Evidence on Hand

- Product screenshots of the pre-redesign UI: `docs/screenshots/`.
- Architecture decisions: `docs/adr/`.
- The approved redesign prototype: `docs/redesign/prototypes/title.html`.
- None of the following exist, and future work must not invent them: testimonials, user counts, benchmarks, press, or pricing.

## Product Principles

1. **From wanting to playing, without files.** Each step hands off to the next; the user never handles a file, a folder or a torrent.
2. **The system organizes; the user never does.** Anything that would need tidying is the system's job at ingest time. No screen exists to fix the library by hand.
3. **Serve every player, be none of them.** The Jellyfin protocol and the Stremio addon are first-class outputs. The web plays what a browser can, completely, and hands everything else to a real player.
4. **A cloud drive is the library, not a NAS.** Never assume local disks or home hardware.
5. **Private by default.** Accounts live on the user's own instance; nobody joins without the administrator. Secrets stay on the control plane. Indexers are off until an admin opts in.
6. **Members first, admin second.** Discovering, requesting and playing are the everyday surfaces. Configuration is for one person, used rarely, and stays out of members' way.

## Accessibility & Inclusion

The UI must work fully in both supported languages (zh-CN, en-US). No further product-specific standard has been established.
