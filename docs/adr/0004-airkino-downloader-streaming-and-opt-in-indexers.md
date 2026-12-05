# ADR 0004: One Airkino downloader, R2 stream buffering, and opt-in indexers

- Status: accepted; the agent token of decision 1 was replaced by node keys and join codes in [ADR 0007](0007-download-nodes-join-instances-and-cloud-licensing.md)
- Date: 2026-12-01
- Supersedes: in ADR 0002, "Media bytes never traverse Cloudflare Workers" and the always-on, undeletable built-in Knaben indexer; in ADR 0003, the external downloader kinds

## Context

ZME became Airkino. The product's main path is now: discover a title, find a release, download it, stream it while it downloads, archive the finished file to the operator's own storage, index it, and play it from Jellyfin clients (built-in `/jellyfin`) and Stremio (built-in addon). External downloaders such as qBittorrent, Transmission, aria2 and ZPan's offline download leave files on a machine Airkino cannot see. They cannot archive, index, or stream, so they do not fit that path.

Streaming while downloading needs a player's HTTP `Range` requests to be answered before the whole file exists. That needs a buffer the Worker can read with low latency and no egress cost. The pieces the player waits for also have to be fetched first.

The tool must not steer users to any third-party torrent site by default.

## Decision

1. **One downloader kind, `airkino_agent`.** The agent always dials out over WebSocket to `DownloaderHub` with a token issued when an administrator creates the downloader. A downloader we host in the future is the same kind, run by us. The external kinds and their stored downloaders and downloads were removed by migration.
2. **The agent's engine is `anacrolix/torrent` for BitTorrent plus a resumable HTTP engine.** `aria2c` is gone. The engine can raise piece priority for a file byte range, which streaming uses. Seeding is the agent operator's choice (`AIRKINO_SEED_RATIO`, `AIRKINO_SEED_TIME`) and is off by default.
3. **Streaming goes through the Worker, from a fixed R2 buffer.** The Worker binds one R2 bucket (`STREAM_BUFFER`). The agent writes verified pieces there, `DownloaderHub` relays which pieces a waiting player needs, and the Worker answers `Range` requests from R2. A task's pieces are deleted as soon as it is archived, canceled or fails. A one-day lifecycle rule catches orphans. Once a file is archived, playback is a 302 to a short-lived direct link from the target storage, so long-term playback still does not pass through the Worker. The exception is Google Drive, which has no credential-free signed link: its files are proxied by the Worker with the storage's credentials, passing `Range` through, and the access token never leaves the Worker. The same rule applies to Jellyfin playback.
4. **Archived media is indexed instance-wide** (`media_files`) with TMDB ID, IMDb ID, season, episode, storage and object key, so Jellyfin and Stremio can serve it without scanning or scraping.
5. **Indexers are opt-in.** An administrator adds an indexer under Admin › Indexing. Knaben has a preset address in the form. Upgrades keep enabled and customized Knaben configurations as ordinary indexers and remove the unused, automatically added placeholder.

## Consequences

- Only bytes of files still downloading cross the Worker, and only while someone is watching them. Archived playback stays direct-to-storage, except for Google Drive, whose playback is proxied.
- Operators who relied on qBittorrent, Transmission, aria2 or ZPan as downloaders must run the Airkino agent instead. The historical downloads made through them were deleted. The production data from before that migration is kept as a backup outside the repository.
- Release search becomes available once an administrator adds and enables an indexer.
