# ADR 0024: One catalog of items, and a server cut into modules

- Status: accepted; replaces the storage parts of [ADR 0020](0020-views-read-what-the-instance-keeps.md) (which tables hold the kept copy) and decision 6 of [ADR 0022](0022-requests-are-per-item-and-follows-are-subscriptions.md); its decision 10, its module table and the assembly sentence of decision 9 are replaced by [ADR 0025](0025-modules-call-down-and-publish-up.md)
- Date: 2026-12-05
- Issue: [#292](https://github.com/bonaysoft/airkino/issues/292)

## Context

The schema has 71 tables of its own beside the 13 `jf_` tables of `@tftt/airfin-core`, and the server is flat by layer: 89 use-case files in one directory, a 3,516-line `ports.ts` and one `Deps` type with about 97 members. Four causes account for most of both.

- **No table says what a work is.** 29 `*_key` text columns point at works without a foreign key, and the card shown for a work is stored in six places (`title_summaries`, `reading_cards`, `requests.display_json`, `subscriptions.display_json`, `music_tracks`, `music_library_albums`).
- **Films, music and books each have their own model.** The library is `media_files` copied into `jf_media_items`, `music_library_albums` with `music_library_files`, and `book_library_books` with `book_library_files`. Their file columns are identical, and indexing, backfill and the unindexed-file query are each written three times. A member's saved works, watched state and playlists are split the same way, which is why `syncWatchedFromPlayback` exists.
- **One mechanism is built once per feature.** Job, lease and retry state sits in more than ten tables, settings in nine, and the loop "read a source, compare with what is known, then save, notify or request" is written in `subscription-check`, `imports` and `playlist-requests`.
- **Nothing groups code by what it is for**, so every use case can reach every repository.

The owner decided on 2026-12-05 that the catalog belongs in airfin-core, which may change as much as this needs, that Saved and Watched are Jellyfin's Favorite and Played, and that the instance has no data to keep: a table is migrated where that is easy and rebuilt where it is not.

## Decision

1. **An item is one work the instance has a reason to know**: one it holds, or one a member saved, requested, follows or put in a list. Items are the rows of `jf_media_items`, for every kind: Movie, Series, Season, Episode, MusicArtist, MusicAlbum, Audio, Person, Book and AudioBook. An item with no file is virtual, as a missing episode is in the Jellyfin protocol, and Jellyfin clients are not shown it. A season and an audiobook are items of their own, so each can be requested and each keeps its own progress.
2. **An item carries its own card and its outside ids.** The card (title, year, artwork, creators, air date) is stored once on the item and kept fresh by one refresher. An item's ids at TMDB, MusicBrainz, Open Library and the music platforms are rows of one child table, which is how a media key resolves to an item. Public metadata that no item needs still comes from AirMeta and is not stored ([ADR 0021](0021-airmeta-composes-public-metadata.md)).
3. **The library is the items that have files.** A file is a row of `jf_media_files`, written by one indexing path whether it came from a download or a storage scan. Whether the library holds an item is one rule for every kind: it has a file, or each of its children does.
4. **A member's state on an item is one row of `jf_user_playback`**: saved is Favorite, watched or read is Played, and the position is ticks or, for an ebook, a text location. Saved works therefore appear as favourites in Jellyfin clients, and a favourite set there appears on Saved.
5. **A playlist is a `jf_custom_lists` list for every kind**, and its entries may be virtual items.
6. **Everything else refers to an item by `item_id`.** A request targets one item, so one unique index enforces one open request per work, and a download records the request it serves in `downloads.request_id`.
7. **A subscription is a member's standing instruction over a source of works**: an artist, an author, a series, an outside list, a synced playlist or a connected account's list. It marks, tells or requests, and `subscription_items` records each work it has handled. One check serves all of them.
8. **Each mechanism has one table.** `site_settings` holds the site's settings and `user_settings` a member's. `jobs` holds every queued or leased run with its retry state, and `leases` every short claim on a key.
9. **A media kind is one strategy, with one face in each module that needs it.** Video, music and book each implement three interfaces: library's `LibraryKind` names the item a key is, places a file, and reads an item's card and children; acquisition's `AcquisitionKind` lays out a download and plans a search; requests' `RequestKind` names the item a request asks for, describes it, fetches it and follows it up. One interface would serve all three modules, and the library, which comes first, would then import the other two. A face may use the faces of the modules before it, `composition.ts` assembles each kind's three faces, and use cases ask the kind and do not branch on it.
10. **The server is cut into modules.** Each owns its tables and keeps the four layers inside it, exposes one interface, and is imported only through that. A module imports only the modules above it in the table below, which dependency-cruiser enforces, and `ports.ts`, `shared/types.ts` and `openapi.ts` are split along the same lines. Notifications sits right after identity because downloads, requests, storage scans and subscription checks all send them, and it needs only the settings and the members; its callers pass in what a message reports, such as a storage's usage. The edition and the license belong to platform because every module checks them; what a limit counts and the hosted downloader a license sync provisions belong to later modules, so the caller passes them to platform.

| Module | Is for | Own tables |
| --- | --- | --- |
| platform | settings, jobs, leases, secrets, the queue, the edition and the license synced from the cloud | `site_settings`, `jobs`, `leases` |
| identity | accounts, members, client credentials, member settings | the five Better Auth tables, `sign_in_lockouts`, `app_passwords`, `app_password_sessions`, `user_settings` |
| notifications | channels and deliveries | `notification_channels`, `notification_deliveries` |
| metadata | the AirMeta gateway and the outside sources an administrator sees | `metadata_sources` |
| storage | storage backends and opening a stored file | `storages` |
| library | items, files, member state, lists, scans, subtitles, annotations; the only module that touches `jf_` tables | `unidentified_files`, `fetched_subtitles`, `subtitle_searches`, `book_annotations`, `song_matches` |
| acquisition | indexers, music sources, downloaders and nodes, downloads, uploads | `indexers`, `indexer_checks`, `music_sources`, `music_source_availability`, `release_searches`, `downloaders`, `downloader_nodes`, `downloader_join_codes`, `downloads`, `download_uploads`, `hosted_download_usage` |
| requests | requests and their fulfilment | `requests` |
| subscriptions | follows, lists, playlists' sync, connected accounts | `subscriptions`, `subscription_items`, `connectors`, `connector_login_attempts` |
| discovery | home, charts, search, calendar and work pages, composed from the others | none |

## Consequences

Airkino keeps 37 tables of its own. One of them, `song_matches`, is new: it holds what MusicBrainz says a music service's song is, or that it did not know the song when last asked. The songs it did not know are looked up again by when they were checked, and a value a query filters on is a column, not part of an item's card. The other 35 tables go as follows.

| Table today | Becomes |
| --- | --- |
| `media_files`, `music_library_albums`, `music_library_files`, `book_library_books`, `book_library_files` | `jf_media_items` and `jf_media_files` |
| `library`, `book_progress` | `jf_user_playback` |
| `music_collections`, `music_collection_tracks` | `jf_custom_lists` and its entries; a synced playlist's settings are its subscription |
| `music_tracks`, `music_releases`, `music_release_tracks`, `title_summaries`, `reading_cards`, `series_airing_status` | the card on the item |
| `calendar_schedule_snapshots` | the air dates of episode items, virtual until held |
| `import_lists`, `import_items` | `subscriptions`, `subscription_items` |
| `import_ref_cache` | AirMeta's `/v1/ids`, extended to Douban films and Letterboxd |
| `background_tasks`, `connector_sync_jobs`, `storage_scans` | `jobs` |
| `dispatch_lanes`, `dpop_replays` | `leases` |
| `instance_settings`, `fulfilment_rules`, `metadata_preferences`, `subtitle_preferences`, `notification_routes`, `instance_registrations` | `site_settings` |
| `request_policies`, `member_metadata_preferences`, `player_preferences` | `user_settings` |
| `media_sources`, `metadata_addons`, `subtitle_sources` | `metadata_sources` |
| `indexer_preferences` | columns of `indexers` |
| `notification_health` | a failure count on the node, storage or indexer it is about |
| `stremio_tokens` | `app_passwords`, by kind |
| `torrent_snapshots`, `torrent_query_snapshots` | `release_searches` |
| `music_download_keys` | a signed address that expires, valid while its download is live |
| `storage_scan_files`, `music_track_availability` | renamed `unidentified_files`, `music_source_availability` |

- airfin-core takes a major version: the new item types, virtual items left out of every client listing, the outside-id child table, the text location and favourite time on `jf_user_playback`, deletes that reach items and files, and live TV made optional so its three tables are not created here.
- Music and books appear in Jellyfin clients.
- Every table Airkino keeps follows the handbook's database conventions as it is touched: UUIDv7 ids, instants in epoch milliseconds, soft delete, enums under a `CHECK`, secrets encrypted.
- The migrations are replaced by one baseline generated from the final schema, and the deployed D1 is rebuilt from it.
