# Redesign: information architecture

Status: **confirmed, revision 2** (2026-12-01). Revision 2 follows the corrected positioning in [PRODUCT.md](../../PRODUCT.md): Airkino is a private media library in the cloud that serves Jellyfin-compatible players, not a cinema and not a player client. The visual system is in [DESIGN.md](../../DESIGN.md).

## Why the structure has to change

The current UI grew feature by feature. Measured against the product, it fails in four ways:

1. **There is no "what is in my library".** Discover pages browse the TMDB, MusicBrainz and Open Library catalogues, and the "Library" page lists saved and watched marks, but nothing lists what is actually in the cloud drive.
2. **You cannot play from a title.** Title pages have no Play action and show nothing about the library. The web player opens only from `/downloads`, and only for the user's own downloads.
3. **Machinery is first-class.** Downloads sit in the member sidebar, and release search is the headline button on every title page.
4. **Admin setup has no path.** A new instance needs a storage, a download node or hosted download, an indexer and metadata sources, across four pages with no order and no overall health view.

## Current sidebar

| Group | Items | What is inside |
|---|---|---|
| Discover | Home, Movies, Series, Animations, Music, Books | Catalogue charts, browsing and search |
| Mine | Library | Films and series (saved / watched), books, and music (playlists, albums, favourite songs, subscriptions, from Netease/Douban imports) |
| | Calendar | Release and air dates of library titles |
| | Requests | My requests; admins approve here |
| | Downloads | My download tasks: play, retry, remove |
| System (admin) | Media sources, Indexers, Downloaders, Storages | Configuration |

Settings (profile, Jellyfin app passwords, Stremio link, connectors) open from the user panel.

## New sidebar

Organized by media kind. Every kind page has the same three tabs.

| Group | Item | Content |
|---|---|---|
| (no label) | **Home** | Continue watching (from the Jellyfin play state), recently added, new episodes of followed series, my requests in progress, recommendations. Across all kinds. |
| | **Films & Series** | **Library** (what is in the drive; films / series / anime filter) · **Discover** (TMDB catalogue, charts, filters) · **Saved** (my marks: want to watch and watched, the existing library state where watched implies saved). One Save control on the title page sets none / want / watched. |
| | **Music** | **Library** · **Discover** · **Saved** (playlists, albums, favourite songs, subscriptions) |
| | **Books** | **Library** · **Discover** · **Saved**. A book is one work with up to two formats, e-book (EPUB/PDF, read in the browser or downloaded) and audiobook (M4B/MP3 with chapters, listened to in the persistent mini player with speed and sleep timer); the book page switches between them and each keeps its own progress |
| Mine | **Playlists** | My playlists across kinds (Jellyfin playlists), with a playlist page: play all, shuffle, reorder |
| | **Calendar** | Release and air dates of saved and followed titles |
| | **My requests** | Every request I made, across kinds, in a poster view or a list view; tabs: on the way, recently added, following, not approved (with the reason). Each shows one status line, plus a progress bar only while downloading |
| Admin (admin only) | **Overview** | Health of storages, download nodes, hosted download and license, indexers and metadata sources. A fresh instance shows a setup checklist in dependency order: storage → download node or hosted download → indexer → metadata sources. |
| | **Request approvals** | Requests awaiting approval, and requests automatic fulfilment could not satisfy (with manual release search as the override). |
| | **Storages** | Storages and their health, and **storage scans**: importing files that were already in a storage. A scan's result lists the files the system could not identify, and each can be matched by hand there (search a title, pick the season and episode when it is a series). This is the only place manual matching exists (D9). |
| | **Downloads** | Tabs: Nodes (hosted download and license, own nodes, join codes) and Tasks (every download with its torrent details, speed, peers and destination). |
| | **Indexing** (索引) | Tabs: Indexers (health) and Rules (fulfilment rules per media kind). |
| | **Metadata** | Tabs: Sources (per provider, official or custom; optional OMDb, fanart.tv, Bangumi), Subtitles (coverage, wanted languages, subtitle sources, timing sync, optional machine translation) and Preferences (language, artwork, refresh). |
| | **Notifications** | Channels (Telegram, Bark, WeCom, email, ntfy, Discord, webhook) and an event × channel matrix; member-facing events go to each member's own channel. |
| | **Users** | Members added by the admin (Pro: invite links), their role and approval policy (G8, G13). |

Not in the sidebar:

- **Search**: the ⌘K palette in the top bar.
- **Activity**: a top-bar indicator that appears while something is in flight. It opens a panel (downloads with progress and Play now, queued items, items that need attention) that links to **My requests**. There is no separate activity page: a member's downloads are always the fulfilment of their requests, so My requests is where they are followed, including cancel, retry and withdraw (G5).
- **Settings**: the avatar menu. It holds profile and language, **Players** (the Jellyfin server address and app passwords, the Stremio addon link, how to connect Infuse or a TV), and **Imports** (Douban, Netease).

**Collections and playlists** (both are Jellyfin concepts kept by airfin-core):

- **Collections** are shared and system-made: TMDB series (Dune, The Lord of the Rings), smart collections (Top rated, Recently added), and admin-made ones. They appear as a **Collections** view in Films & Series → Library, as a series row on a title page ("Dune series · 3"), on a collection page that lists the parts in order and offers "get the missing ones", and as Home rows (smart collections).
- **Playlists** are personal, ordered lists shared with every Jellyfin client, and can mix films, episodes and music. They are a different thing from Saved (a mark on one title), so they get their own sidebar entry, **Mine → Playlists**, filtered by All / Films & Series / Music, plus "Add to playlist" in a title's More menu.

There is **no library-organizing page**. Organizing is the system's job at ingest (PRODUCT.md principle 2). The single exception is files imported by a storage scan that the system could not identify; they are matched by hand inside that scan's result (D9).

## Title page and playback

The primary action follows the title's state:

| State | Primary action | Notes |
|---|---|---|
| In library, browser can play it | **Play** → the web player | Version chips: source, quality, size, audio, subtitles |
| In library, browser cannot play it | **Play in IINA** (or the user's chosen external player) | "Other players" lists more players plus "Copy playable address". No web player page opens. |
| Partly watched | **Resume · N left** | Progress comes from the Jellyfin play state, shared with every client |
| Downloading | **Play now** + progress | Play while downloading, when the format allows it |
| Requested / waiting for release | Quiet button stating where it is | |
| Not in library | **Get it** | Creates a request (D1) |

**Several files for one title.** A title can have several files: different versions (4K HDR REMUX, 1080p WEB-DL, ...) and identical copies of one version in different storages.

- Files with the same content are one **version** with several **locations**. The system plays from whichever location is available; the user never picks a storage.
- Different versions are listed in the version chip ("1080p · WEB-DL · 6.1 GB · 3 versions"), which opens a version picker: quality and source, container and codecs, size, locations, and whether the browser can play it.
- The default version for Play is the highest quality the browser can play. Picking a version the browser cannot play turns the primary action into Play in IINA. Jellyfin clients see the same versions as media sources and switch in their own player.
- Series episodes follow the same rules, per episode.

**The play menu is a player switch.** The caret beside the primary action lists the players (in the browser, IINA, VLC, Infuse); the checked one is the default and is what the primary action shows and does. The choice is remembered per user. When the selected version cannot play in the browser, the browser entry is disabled ("not supported by this version") and the default falls back to the first external player (the disabled browser entry in the menu says why). Below the players: Copy playable address, and **Watch on other devices** as the last item of the play menu (beside Play). It explains how to open the library in Infuse, a Jellyfin client or Stremio, and links to Settings → Players.

**The web player is complete, not minimal.** When the browser can play a file, it gets a full-screen player: scrubbing with preview, audio and subtitle tracks (including external subtitles), resume, next episode and skip intro for series, keyboard shortcuts, and play while downloading. When it cannot, there is no web player at all.

## Key flows

1. **"I want this" (member).** Search or browse → title → Play when it is in the library. Otherwise Get it → a request is created. If the member is auto-approved, the system picks a release and downloads; otherwise the request waits for the admin. The title then shows "Downloading x% · Play now" → Play. A title with no acceptable release shows "Waiting for release" and is retried automatically.
2. **Play in a real player.** Title → Play in IINA, or open the library in Infuse or a Jellyfin client through Settings → Players. Progress made there shows up as Resume on the web.
3. **First run (admin).** Sign in → Admin Overview shows the checklist → each step links to its page and returns once the item is healthy.
4. **Request handling (admin).** Request approvals → approve, after which automatic fulfilment takes over. For a failed fulfilment, pick a release manually. The requester sees the title become playable.

## Gaps between this structure and the backend

| ID | Gap | Evidence | Size | Status |
|---|---|---|---|---|
| G1–G3 | Members cannot see availability or play from the media index, per title, season and episode. | | M–L | **Done in slice A** (`cff0051`). Note: G2 also needed playback rules for in-progress downloads (`viewableDownload`), not only the index. |
| G4 | No continue watching or progress in the web UI. | airfin-core already stores per-user play state in `jf_user_playback` (`position_ticks`, `is_played`, `play_count`, `last_played_at`). | M | Read it, and write it from the web player, instead of building a second store. Mapping between Airkino users and Jellyfin users is to be verified. |
| G5 | Cancelling a running download has no UI. | `PUT /api/downloads/:id/cancellation` exists | S | Include with Activity. |
| G6 | Suspend and resume always answer 409. | usecases/downloads.ts:338-348 | — | Dropped. |
| G7 | Music download is disabled, and its i18n key is missing. | resource-pages.tsx:652-661, 704 | M–L | Built through requests (D5). |
| G8 | No user list or role management. | Roles come only from `OIDC_ADMIN_SUBJECTS` | M | Include, on Better Auth (D11): its admin plugin provides user creation, roles and bans. |
| G24 | **Identity moves from external OIDC to Better Auth** (D11): email and password, passkeys, sessions on D1; admin-created members; email invitations (Pro) need an email sender. The resource API's DPoP Agent tokens and the Jellyfin and Stremio credentials must keep working on the new identity. | ADR 0001; `server/http/identity.ts` | L | Include. Needs a new ADR superseding 0001, and a migration for existing instances. |
| G10 | Hosted download exists but was not live (no cloud configured); the cloud is built in since ADR 0012. | ADR 0012 | — | Rendered only when the license says it is available. |
| G12 | Approved requests are fulfilled by hand. | `usecases/requests.ts` | M | Include. Reuse the Stremio addon's release selection rules. |
| G13 | No approval policy. | pending → approved/rejected only | S–M | Include, with G8. |
| G14 | No monitoring for waiting requests or airing series. | | M | Include, on the existing cron. |
| G15 | **Members cannot list the library.** Slice A answers per title; nothing lists what is in the drive. The media index covers video only. Whether music and books are indexed at all is unverified. | `GET /api/media-files` is admin-only; `media_files` keys on TMDB ids | M (video); unknown for music and books | **Done in R3 for video**: `GET /api/library/titles`, read from the media index with the built-in catalog's details. Music and book libraries depend on indexing them first. |
| G16 | **The web cannot tell whether the browser can play a file.** Airkino's index stores resolution and source only. airfin-core's `jf_media_files` has `container`, `codec` and `media_info_json`, and `jf_media_subtitles` has external subtitles. Whether these are filled for Airkino's files is unverified. | shared/types.ts `MediaFileQuality`; airfin-core schema | S–M | **Done in R3**: container and codecs are read from file names (the index does not probe files, and airfin-core leaves `media_info_json` empty); the web decides with `canPlayType`. |
| G17 | **External player handoff.** No player URL schemes are wired. | | S | IINA is wired in R3 (`iina://open?url=`, verified against IINA's `AppDelegate.swift`) with short-lived play addresses; the player switch and other players are R4. |
| G18 | **A complete web player.** Today's player is a plain `<video>` in a dialog. | download-player-dialog.tsx | L | Full-screen player route with tracks, external subtitles, resume (G4), next episode and keyboard control. |
| G19 | **Storage scans do not keep unidentified files.** A scan hands each file to the Jellyfin catalog (`mediaServerCatalog.addScannedFile`), counts outcomes and keeps only the last error. Files that fail, or are neither added nor updated, are not recorded individually, so nothing can be matched later. | usecases/storage-scans.ts `processStorageScan` | M | Record unidentified files per scan, list them on the scan result, and accept a manual match (TMDB title, season, episode) that adds the file to the catalog and the media index. |
| G20 | **Watched has two sources.** The library state (`savedAt` / `watchedAt`, server/domain/library-state.ts) and the Jellyfin play state (`jf_user_playback.is_played`) are separate, so finishing a title in Infuse does not mark it watched in Airkino. | library-state.ts; airfin-core schema | S–M | Finishing playback in any client sets watched in the library state; marking watched on the web sets the play state too. |
| G21 | **Versions and locations are not modelled.** Slice A returns a flat `files` list per title (sorted by quality) without codecs, storage names or grouping, so identical copies in two storages show as two files. | shared/types.ts `PlayableFile` | M | **Done in R3**: same size and same name (or the same torrent file) is one version; locations are enabled storages, healthiest first. |
| G11 | README claimed "a traditional download client". | | XS | Fixed. |

## Decisions

- **D1. Get it is a request, and requests fulfil themselves.** This is Overseerr/Jellyseerr plus Radarr/Sonarr/Lidarr, collapsed into one product. Approval is a per-user policy (G13). An auto-approved request goes straight to automatic fulfilment (G12). A title with no acceptable release yet waits and is retried, and a requested series can follow new episodes (G14). Manual release search is the admin's override.
- **D2. Music and Books are first-class**, at the same level as films and series.
- **D3. Every gap is in scope**, except G6 (dropped) and G10 (rendered only when available).
- **D4. Admin is a group in the same sidebar**, named plainly ("Admin" / 管理), not a separate mode and not a metaphor.
- **D5. Music uses the same acquisition model** (the Lidarr pattern).
- **D6. Organized by media kind.** Films & Series, Music and Books each have Library · Discover · Saved.
- **D7. No organizing UI.** The library only ever contains organized media. Unidentifiable imports are skipped and counted.
- **D8. Airkino is not a player client.** The web player is complete for what a browser can play. Everything else goes to an external player or a playable address.
- **D11. Identity is Airkino's own, on Better Auth**, replacing the external OIDC provider (ADR 0001): email and password plus passkeys, no self-registration, members added by the admin (Pro: email invitations).
- **D10. Subtitles are fetched automatically**, Chinese first, configured under Metadata → Subtitles.
- **D9. Manual matching lives in the storage scan result**, for imported files the system could not identify. It is a step of the import, not a library feature.

## Delivery

Delivered as docket tasks R1-R19 in project `bonaysoft/airkino` (approved 2026-12-02). Each task is one PR.

Conventions for every task:

- The prototypes in `docs/redesign/prototypes/` are the 1:1 spec: copy, states and layout. Their prototype control panels are not part of the design. A page or state the prototypes do not cover is designed in the same system, per `DESIGN.md` and `UX.md`.
- Behavior is written as scenarios in `spec/` first, each covered by a test.
- Desktop web only. Every string has zh-CN and en-US.
- Gaps (G numbers) are built inside the task that needs them.

Answers recorded at approval: books open in the web reader by default and can be downloaded (R17); Pro includes one year of hosted download with 300 GB a month, adjusted after launch from measured usage (R19).

## Adopted from HolyArrs (2026-12-02)

HolyArrs (`HolyArrs/HolyArrs`) puts the whole *arr stack in one app and has about 30 settings pages. Most of them configure paths, naming, download clients and backups, which Airkino decides itself. Adopted, in the redesign:

| Area | Adopted | Where |
|---|---|---|
| Imports | Trakt (watchlist, lists, watch history → watched); public list links from Letterboxd, IMDb, TMDB and MDBList; per-source policy (save only, or also request); a never-get list | Settings → Imports; Indexers → Rules |
| Notifications | Admin channels plus an event matrix; members bind their own channel for ready / declined / new episodes / failed | Admin → Notifications; Settings → Notifications |
| Release rules | Audio language and Chinese subtitles, excluded words (CAM, TS), upgrade until a ceiling, never-get list, per-indexer priority and media kinds, Jackett/Torznab | Indexers |
| Metadata | Optional OMDb (IMDb, Rotten Tomatoes, Metacritic scores), fanart.tv (logos, art), Bangumi (anime; not in HolyArrs, added for Chinese users) | Metadata → Sources |
| Requests | Per-kind weekly quotas, auto-approve per member (already planned, G13) | Users |

Not adopted: backups UI, URL base and proxy, naming patterns and library folders (system-owned), download-client integrations (Airkino has its own nodes), media-server refresh (Airkino is the server), 2FA and local-network sign-in, VPN, plugins and remote access.

Subtitles: adopted (D10). Airkino fetches subtitles automatically on import and retries: Simplified Chinese first (then Traditional, plus English, bilingual preferred), from assrt.net, OpenSubtitles and zimuku; timings are synced to the version; machine translation from English is optional and marked. Configured under Metadata → Subtitles. This is a new backend gap (G23).

## Editions (confirmed limits, 2026-12-02)

Two editions. Community is free with scale limits; Pro is a one-time purchase (a perpetual licence, synced from the cloud) and lifts every limit without redeploying. The core loop (request, automatic fulfilment, play while downloading, web player, Jellyfin and Stremio, Douban, Netease and Trakt imports, subtitles) is never limited.

| | Community | Pro |
|---|---|---|
| Storages | 1 | unlimited |
| Own download nodes (hosted download is a separate subscription) | 1 | unlimited |
| Members, including the admin | 5, added by the admin | unlimited, plus email invite links |
| Indexers besides the built-in Knaben | 1 | unlimited |
| Notification channels | 1 | unlimited |
| Synced list links | 1 | unlimited |
| Approval | auto-approve switch per member | plus per-member, per-kind weekly quotas |
| Upgrade to a better version automatically | — | yes |
| Keep several versions of one title | — | yes |
| Machine-translated subtitles | — | yes |

Behaviour at a limit: existing items keep working. Pages carry no PRO marks or upgrade banners; buttons look normal, and only when an action would exceed a limit does a dialog explain that it needs Pro. Membership is never open. One "Add member" dialog takes an email; "add directly" is available in both editions, "send an invite link by email" only in Pro (choosing it in Community explains that it needs Pro). Members never see upgrade prompts; only admin pages do.

Admin → Licence shows, first, the cloud account the instance is connected to, or a button to connect one ([ADR 0011](../adr/0011-instances-belong-to-cloud-accounts.md)); then, on Community, usage against each limit next to what Pro unlocks (bought in the cloud for this instance, with no licence code) and the features both editions share; on Pro, the licence details and usage. Pro is priced at US$99, one-time.

## Hosted download (decided, 2026-12-02; revised by ADR 0011)

- Hosted download is a separate service, available to both editions. It is what makes "no NAS" true for people who do not run a node.
- It follows the **cloud account**, not the licence: the administrator connects the instance to a cloud account, which holds a free monthly allowance; a hosted-download plan bought in the cloud, or Pro, adds to it. The account's instances share one allowance. Figures are the cloud configuration, set from measured usage.
- When the allowance runs out, new tasks go to the user's own node until it resets or more is bought.
- Cost is driven by traffic (every GB is downloaded and then uploaded to the user's storage, so it counts twice) and by a few heavy users. The cloud counts it per account from its nodes; the instance meters its own share to show it.
- Risk to manage before launch: copyright complaints against the hosting provider's IPs. Choose complaint-tolerant hosting or seedbox providers, keep seeding minimal, state responsibility in the terms, and run several nodes with failover.

## Sign-in and first run (2026-12-02)

- A fresh instance opens on **Create administrator account** (name, email, password). That account is the administrator; it then lands on Admin → Overview with the setup checklist.
- **Sign in**: email and password, or a passkey. No sign-up link; the footer tells people to ask the library's administrator.
- Wrong credentials never say which field was wrong. Repeated failures lock sign-in for 5 minutes.
- **Forgot password** sends a reset link valid for 30 minutes, and never confirms whether an account exists. Without an email sender configured, it tells the person to ask the administrator.
- A member created with an initial password must set their own on first sign-in.
- The sign-in screen is a full-bleed backdrop of a public TMDB trending title (never this library's own content), crossfading every 8 seconds with a slow zoom, its logo bottom-left under "正在流行"; the form sits centred on a dark glass card. Motion stops under reduced motion.
