# Airkino — agent guide

Media discovery SPA that saves remote resources into downloaders. Hono API on
Cloudflare Workers (serving the React SPA as static assets) + D1.

## Architecture (clean architecture; the `hono-cf-clean-arch` skill is the full spec)

The server is layered; dependencies point inward and are enforced by
`.dependency-cruiser.cjs` (`pnpm lint:arch`). It is being cut into modules
([ADR 0024](docs/adr/0024-one-catalog-and-modules.md)); the layers below hold what has not
moved yet:

- `server/domain/` — pure business rules, zero outward imports.
- `server/usecases/` — application operations over `ports.ts`; takes `deps` first.
- `server/adapters/` — port implementations: `repos/` (with a module's `repos/`, the only
  place drizzle/the schema are touched), `providers/` + `gateways/` (with a module's, the only place `fetch` is called).
- `server/http/` — Hono routes (split by resource), zod validation, error mapping.
- `server/modules/<module>/` — one module of ADR 0024, with its own `domain/`, `usecases/`,
  `ports.ts`, `repos/`, `gateways/`, `providers/` and `http/`. Everything outside it, another module included, imports
  only its `index.ts` (`composition.ts` also imports its `wiring.ts`, which builds it over D1
  and is kept out of `index.ts` so that a use case importing a module does not load drizzle), and a module imports only the modules before it in `MODULES`
  (`.dependency-cruiser.cjs`). `platform` holds the site's settings and `identity` accounts,
  members, app passwords and each member's settings. `metadata` holds the outside sources of
  Admin › Metadata (`metadata_sources`), AirMeta and the providers read through them,
  `storage` the storages, their ZPan authorization and opening a stored or archived file,
  `acquisition` the indexers, music sources, downloaders and their nodes, downloads and their
  uploads, `library` the one catalog, the files filed in it, the storage scans that find them,
  each member's marks, play state, lists of songs, playlists, subtitles and book places and
  annotations, and the built-in Jellyfin server's sign-in and storages, `requests` the
  requests, each read with the item it asks for, `subscriptions` a member's subscriptions to
  followed artists, authors and series, outside lists, synced playlists and connected accounts,
  the works each has handled, and the connectors, and `notifications` the channels, the event
  matrix and the deliveries. A module that needs a later one declares a port that
  `composition.ts` fills from it, as acquisition's `downloadRequests` and `downloadEvents` are
  filled from the requests (`usecases/fulfilment-ports.ts`) and the library's `itemKeepers` and
  `unfiledUploads` from the subscriptions and acquisition. A page that shows a module's data
  beside a later one's, such as a list of songs with the playlist it syncs and each song's
  request, merges them above both, in `usecases/composed-pages.ts` until discovery is a module.
  The use cases and routes of requests and subscriptions stay in `usecases/` and `http/` until
  editions is a module; one loop,
  `usecases/subscription-check.ts`, checks every subscription over the sources of
  `usecases/subscription-sources.ts`.
- `server/kernel/` — errors, HTTP helpers and health-check streaks every module and layer stands on.
- `server/composition.ts` — `createDeps(env)`, the only place adapters and modules are constructed.
- `server/worker.ts` — the Workers entry (fetch + scheduled).
- `shared/` — the API contract (DTOs + pure helpers), imported by both halves.
- `src/` — the React SPA; not governed by the server layers (see the skill's
  lightweight frontend rules). `src/lib/api/` mirrors `server/http/`.

Path aliases: `@/` → `src/`, `@server/` → `server/`, `@shared/` → `shared/`. The two
halves meet only through `@shared`; both cross-import directions are forbidden by
dependency-cruiser. Use `@server/` for cross-directory server imports, `./` for
same-directory siblings.

## API cost

Every request spends two quotas: a self-hosted owner's Workers and D1 usage, and
AirMeta's upstream budget, which the AirMeta operator pays. So a page renders from one
to three API calls composed on the server, and a list never requests details per item.
Airkino keeps a copy in D1 only of what members hold in their library, scraped when added;
its background refreshers keep failures with a retry time, run one at a time under a D1
lease, are capped per run, and stop while `metadataCooldownUntil` holds. Public metadata
(charts, discographies, artist profiles, covers of items nobody holds, id matching) comes
from one composed AirMeta endpoint per need, which reads its upstreams a fixed number of
times and shares its cache across instances; Airkino keeps no copy of it, and public data
AirMeta does not compose yet calls for a new AirMeta endpoint, not a table here. A 429
from AirMeta becomes `MetadataBusyError` (503 `metadata-busy`), never a retry. The reasons
are in [ADR 0020](docs/adr/0020-views-read-what-the-instance-keeps.md) and
[ADR 0021](docs/adr/0021-airmeta-composes-public-metadata.md).

## Outside sources

Airkino reads no outside metadata service (metadata, artwork, charts, schedules) that
is not listed on Admin › Metadata › Sources, because the administrator must see every
outside service their instance uses. A proxy connection reads an upstream through AirMeta without an instance key.
A direct connection reads the upstream itself, using the instance key when required.
Both connections use the same provider logic. AirMeta always serves composed data
and has its own direct row. List upstreams used only by composed endpoints there.
A source that requires an instance key has a switch and a key setting.
TMDB and fanart.tv stay on while a connection is available.
Sources that need no credentials stay on while available unless they change what titles show.
Bangumi starts off. Douban Book starts on when available. Both have switches.
Image URLs in metadata answers, such as TMDB images,
Cover Art Archive artwork and Open Library covers, need no separate declaration. Declare
services Airkino’s server fetches itself, such as the Douban cover proxy.
Before code reads a new one:

1. Add its provider id to `MetadataProviderId` and map it in `METADATA_PROVIDER_SOURCES`
   (`server/modules/metadata/usecases/addon-state.ts`) to the row that controls it: a primary
   source, or an add-on in `METADATA_ADDON_IDS` with its access (`key`, `optional-key`, `public`, `airmeta`).
2. Give the add-on a row in `ADDON_ROWS` (`src/routes/media-sources.tsx`), its copy in
   `src/i18n.ts`, and a sample in `readMetadataSample`.
3. Read it only through `addonSources` / `enabledAddons`, which honour the switch and
   AirMeta's listing.

`addon-state.test.ts` fails when a use case reads AirMeta's providers directly,
and `metadata-cloud.test.ts` when a provider has no row (spec
`admin/metadata-source-before-use`).

## Gates (all must pass; CI runs them)

- `pnpm lint` — Biome.
- `pnpm lint:arch` — dependency-cruiser architecture boundaries.
- `pnpm typecheck` — tsc (server + web).
- `pnpm test` — vitest `unit` (node) + `api` (workerd + real D1) projects.
- `pnpm build` — vite/Workers build.

`pnpm cf-typegen` regenerates the (gitignored) env types from wrangler.toml +
`.dev.vars.example`; it also runs on install.

## Notes

- Env type is `Cloudflare.Env` (generated); edit bindings in `wrangler.toml`, not by hand.
- Migrations are generated, never hand-written: edit `server/db/schema.ts`, then
  `pnpm db:generate` (drizzle-kit) emits the diff into `migrations/`. The first file is
  the baseline of ADR 0024, generated from an empty database. CI fails if `schema.ts`
  changed without generating.
- A setting is a key in `shared/settings.ts`, which gives its type: the site's in
  `site_settings`, read through `deps.siteSettings`, and a member's in `user_settings`, read
  through `deps.userSettings`. A new setting adds a key and regenerates the migration (the
  key is in a `CHECK`), never a table. A key listed in `SECRET_SITE_SETTING_KEYS` is stored
  encrypted.
- Local verification account: see AGENTS.md.
