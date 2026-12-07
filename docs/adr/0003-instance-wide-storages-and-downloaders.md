# ADR 0003: Storages and downloaders are instance-wide and administrator-managed

- Status: accepted; the external downloader kinds it covers were removed by [ADR 0004](0004-airkino-downloader-streaming-and-opt-in-indexers.md), and issuing agent tokens was replaced by join codes in [ADR 0007](0007-download-nodes-join-instances-and-cloud-licensing.md)
- Date: 2026-12-01
- Supersedes: the per-user ownership of storages and downloaders introduced with ADR 0002

## Context

Storages and downloaders were owned by each user: every row carried a `user_id`, each user had their own default storage, and a regular user had to configure both before any download could run. The product owner decided that storages and downloaders are the administrator's responsibility, so regular users only ask for media and download it with what the administrator provides.

## Decision

- `storages` and `downloaders` have no owner. Creating, changing, deleting and probing them, and issuing join codes, require the administrator role. [rule: airkino/storages-and-downloaders-are-instance-wide]
- The instance has exactly one default storage. A download without an explicit storage goes to it. [rule: airkino/storages-and-downloaders-are-instance-wide]
- Any signed-in user can read a minimal view of enabled storages and downloaders (id, name or description, kind, state) so they can submit downloads. Endpoints, credentials and configuration are returned to administrators only. [rule: airkino/storages-and-downloaders-are-instance-wide]
- `DownloaderHub` applies agent events to the downloads of every user that run on that downloader. [rule: airkino/storages-and-downloaders-are-instance-wide]
- Regular users who want media an administrator has not downloaded use Requests; an administrator fulfils an approved request with a download linked to it. [rule: airkino/requests-are-the-librarys]

## Migration

The upgrade keeps every existing storage and downloader and every row that references them, and keeps only the earliest default storage. D1 cannot turn off foreign keys, so drizzle-kit's generated drop-and-rename table swap would cascade-delete or null out child rows; the generated migration was adjusted to back up those child rows, rebuild the table under its final name, refill it, and restore the children. Future table swaps on referenced tables need the same care.

## Consequences

- Storages and downloaders that used to belong to different users now appear side by side to the administrator, with no record of their former owner.
- Production D1 migrations are not applied by the Workers deployment; they are applied with `pnpm db:migrate:remote` after a change that adds one is merged.
