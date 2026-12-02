# Redesign phase 0: information architecture

Status: **confirmed** (decisions D1–D5 recorded below).

This is the first step of the whole-site redesign. It fixes what the product is made of and how people move through it, before any visual work. The visual direction comes in phase 1, after this structure is confirmed. Product truth lives in [PRODUCT.md](../../PRODUCT.md).

## Why the structure has to change

The current UI grew feature by feature around a "private media desk": browse catalogues, then manage downloads. The positioning is now **a private cinema in the cloud**, where watching is the experience and acquisition is plumbing.

The inventory shows the structure contradicts that in four ways:

1. **You cannot watch from a title.** Title and season pages have no Play action and do not show whether the title is already in the drive. The web player opens only from `/downloads` (`download-player-dialog.tsx`), and only for the user's own downloads (`usecases/download-streams.ts` `ownedDownload`). Archived titles play only through Jellyfin or Stremio.
2. **Plumbing is first-class navigation.** Downloads sits beside Library in the member sidebar, and release search is a primary button on every title page.
3. **The home page is a catalogue, not a cinema.** `/` shows TMDB trending charts only. Nothing on it is about the user: no "ready to watch", no "continue", no request status.
4. **Admin setup has no path.** A new instance needs a storage, a download node or hosted download, an indexer and metadata sources. Four separate admin pages exist, with no setup order or overall health view.

## Current map

| Group | Pages |
|---|---|
| Discover | Home (charts), Movies, Series, Animations, Music, Books, plus title, season, person and release-search pages |
| Mine | Library (media, books, music playlists and albums), Calendar, Requests, Downloads |
| System (admin) | Media sources, Indexers, Downloaders (+ license and hosted), Storages (+ scans) |
| Elsewhere | Settings (from the user panel): profile, Jellyfin app passwords, Stremio link, Douban/Netease connectors. ⌘K search palette. Release-search task tray. |

## Proposed map

Two areas in one shell and one sidebar: **the Cinema** for everyone, and **the Projection Room**, an admin-only group at the bottom of the same sidebar (D4).

### The Cinema (members and admin)

| Area | Replaces | What it is |
|---|---|---|
| **Home** | Home (charts) | Personal first. "Continue watching" (G4), "Ready to watch" (newly arrived in the drive), the status of my requests, then trending and popular rails. |
| **Browse** | Movies, Series, Animations | One browse surface with a kind switch (Films / Series / Anime) and the existing filters. |
| **Title** | Title detail, season detail | Availability-led. The primary action follows the title's state: **Play** (in the drive), **Play while downloading** (in progress), **Requested** (waiting), or **Get it** (not available). Get it creates a request. An auto-approved request is fulfilled automatically: the system picks a release and starts the download (D1, G12–G14). Episodes on season pages carry the same states. Manual release search stays as an advanced option, not the headline action. |
| **Watch** | Download player dialog | A full-screen player route for a film or episode, from storage or the live stream. It opens from Title, Home and Activity, not from the Downloads page only. |
| **My List** | Library, Calendar | Saved and watched titles. "Upcoming" (the calendar's month, week and list views) becomes a view inside My List, since it only shows library titles. |
| **Activity** | Downloads, release-search task tray | A top-bar indicator that appears when something is in flight: downloads with progress, background release searches, recent failures. It opens a panel with a link to the full activity page (today's `/downloads`, with retry, cancel and remove). It leaves the main navigation. |
| **Requests (mine)** | Requests (member view) | Every Get it is a request, so request state is title state: awaiting approval, searching, waiting for release, downloading, available, rejected. It shows on the title, in a Home section, and in a "My requests" list under My List. |
| **Music, Books** | Music, Books | First-class, at the same level as films and series in the navigation (D2). |
| **Search** | ⌘K palette | Unchanged in role: the fastest way to any title. |
| **Settings** | Settings | Personal. Profile and language. **Watch on other devices**: the Jellyfin app passwords and Stremio link, framed as "your cinema on the TV and phone". **Import**: the Douban and Netease connectors. |

### The Projection Room (admin)

| Area | Replaces | What it is |
|---|---|---|
| **Overview** | (new) | One health view of storages, download nodes, hosted download and license, indexers and metadata sources. On a fresh instance it is a **setup checklist** in dependency order: storage → download node or hosted download → indexer → metadata sources. |
| **Requests** | Requests (admin view) | The queue for what needs a person: requests awaiting approval, and requests automatic fulfilment could not satisfy. Manual release search is the override for those. |
| **Storages** | Storages | Storages, scans, and the **media index** browser (G9). |
| **Download nodes** | Downloaders | Nodes, join codes, hosted download and license. |
| **Indexers** | Indexers | Unchanged. |
| **Metadata sources** | Media sources | Unchanged. |
| **Users** | (new) | Who has signed in, and their roles (G8). |

## Key flows

1. **"I want to watch this" (member).** Search or browse → Title → Play when it is in the drive. Otherwise Get it → a request is created → if the member is auto-approved, the system picks a release and downloads, else it waits for the admin → the title shows "Downloading x% · Play now" → Play. A title not yet released, or with no acceptable release, shows "Waiting for release" and is retried automatically.
2. **Play while downloading.** Title → Get it → download starts → Activity shows progress → "Play now" on the Title and in Activity opens Watch on the live stream. Watching stores progress, and Home offers Continue watching (G4).
3. **Watch on the TV.** Settings → Watch on other devices → copy the Stremio link or create a Jellyfin app password.
4. **First run (admin).** Sign in → Projection Room Overview shows the checklist → each step links to its page and returns once the item is healthy.
5. **Request handling (admin).** Projection Room → Requests → approve (automatic fulfilment takes over) or, for a failed fulfilment, pick a release manually → the requester sees the title become playable (needs G1/G2).

## Gaps between this structure and the backend

| ID | Gap | Evidence | Size | Recommendation |
|---|---|---|---|---|
| G1 | **Members cannot see availability or play from the media index.** An endpoint is needed that answers "is this title or episode in the drive" by TMDB id, plus a playback endpoint for indexed files that does not require owning the download. | `GET /api/media-files` is admin-only, with no client. Playback goes through `ownedDownload`. | M–L | **Include.** The positioning depends on it. Build it as its own vertical slice before the Title page. |
| G2 | A request fulfilled by the admin is not playable by the requester (the download belongs to the admin). | `ownedDownload`; requests.tsx has no play action | — | Solved by G1, because playback goes through the index rather than download ownership. A still-downloading fulfilled request needs request-scoped live access (part of G1). |
| G3 | Season pages have no per-episode state or play. | media-season-detail.tsx is view-only | S (on top of G1) | Include with G1. |
| G4 | No "continue watching" or progress in the web UI. | No progress store. Jellyfin progress may live in airfin-core (not checked). | L | **Include** (D3). Check airfin-core's Jellyfin progress first: one store shared with Jellyfin beats a second one. |
| G5 | Cancelling a running download has no UI (the server supports it). | `PUT /api/downloads/:id/cancellation` | S | Include with Activity. |
| G6 | Suspend and resume always answer 409 "unsupported". | usecases/downloads.ts:338-348 | — | Leave out of the design. |
| G7 | Music download buttons are hard-disabled, and the `downloadComingSoon` i18n key is missing. | resource-pages.tsx:652-661, 704 | S to hide; M–L to build | **Include** (D5): album and track Get it through the same request mechanism. |
| G8 | No user list or role management. | Roles come only from `OIDC_ADMIN_SUBJECTS` | M | **Include** (D3). Whether roles become editable in Airkino or stay with the OIDC provider is decided when the slice is shaped. |
| G9 | The media index has a backend but no admin UI. | `GET /api/media-files` | S | Include in Storages. |
| G10 | Hosted download exists but is not live (`CHARTER_URL` is unset in production). | wrangler.toml:11 | — | Design it in the Overview and Download nodes, rendered only when the license says it is available. |
| G12 | Approved requests are fulfilled by hand: the admin picks a release (`usecases/requests.ts` fulfil path). Automatic fulfilment needs release selection by quality preferences. | The Stremio addon already searches the enabled indexers and picks a stream for titles not in the index (`server/http/stremio.ts`). | M | **Include** (D1). Reuse the Stremio selection rules rather than writing a second set. |
| G13 | No approval policy: every request waits for an admin. Needs per-user auto-approve (and optionally a request limit). | `usecases/requests.ts`: pending → approved/rejected only | S–M | **Include** (D1). Lives with users and roles (G8). |
| G14 | No monitoring: a request with no release yet, or a series that keeps airing, is not followed up. Needs retry for waiting requests and an option to follow a series' new episodes. | Requests are one season at a time; nothing re-searches | M | **Include** (D1). Runs on the existing cron. |
| G11 | The README still mentions "a traditional download client", which was removed in #52. | README.md | XS | Fixed alongside this proposal. |

## Decisions

- **D1. Get it is a request, and requests fulfil themselves.** This follows the Overseerr/Jellyseerr + Radarr/Sonarr model collapsed into one product. A request is the single way to get a title that is not in the drive. Approval is a per-user policy (G13): an auto-approved member's request goes straight to automatic fulfilment (G12), which picks a release by quality preferences and downloads. A title with no acceptable release yet waits and is retried, and a requested series can follow new episodes (G14). Manual release search stays as the admin's override.
- **D2. Music and Books are first-class**, at the same navigation level as films and series.
- **D3. Every gap is in scope.** G1–G5, G7, G8, G9 and G12–G14 are built in this redesign. G6 is dropped, and G10 renders only when hosted download is available.
- **D4. The Projection Room is an admin group in the same sidebar**, not a separate mode.
- **D5. Music gets the same acquisition model** (the Lidarr pattern): Get it on an album or track creates a request, fulfilled automatically like a film. It is built after the screen slices and is not part of the pilot.

## Delivery plan once confirmed

Visual work and backend slices run as two tracks. Each backend slice is its own PR, merged before the page that uses it: schema → migration → use case → route → shared DTO → API client, with tests.

| Step | Visual track | Backend track |
|---|---|---|
| 1 | Phase 1: three first-viewport sketches of Title, the cinema's key screen. The chosen one becomes the new DESIGN.md, tokens and base components. | Slice A: availability and playback from the media index (G1, G2, G3). |
| 2 | Phase 2 pilot: Title + Watch, and the Projection Room Overview. | Slice B: self-fulfilling requests (G12–G14). Slice C: watch progress (G4). |
| 3 | Phase 3 batch 1: Home and Browse. | Slice D: users, roles and approval policy (G8, G13). |
| 4 | Batch 2: My List (+ Upcoming) and Requests. Batch 3: Activity and Downloads (G5). | |
| 5 | Batch 4: Projection Room pages (Storages + media index G9, Users G8). Batch 5: Music, Books and Settings. | Slice E: music requests and automatic fulfilment (G7, D5). |
