DROP INDEX `requests_requester_item_open_idx`;--> statement-breakpoint
DROP INDEX `requests_requester_book_format_open_idx`;--> statement-breakpoint
DROP INDEX `requests_requester_season_open_idx`;--> statement-breakpoint
-- ADR 0022: a work has one open request. Of the open requests that duplicate a work, all but the
-- earliest are withdrawn, and each withdrawn requester has the work marked on their own list first.
-- A film, series or book is marked wanted.
WITH dup AS (
  SELECT r.id, r.requested_by_user_id, r.media_key, r.display_json
  FROM requests r
  WHERE r.status IN ('pending', 'approved') AND r.deleted_at IS NULL AND r.follow_scope IS NULL
    AND EXISTS (
      SELECT 1 FROM requests e
      WHERE e.media_key = r.media_key AND e.season_number IS r.season_number AND e.book_format IS r.book_format
        AND e.follow_scope IS NULL AND e.status IN ('pending', 'approved') AND e.deleted_at IS NULL
        AND (e.created_at < r.created_at OR (e.created_at = r.created_at AND e.id < r.id))
    )
)
INSERT INTO library (id, user_id, media_key, kind, tmdb_id, saved_at, watched_at, created_at, updated_at)
SELECT
  lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))),
  user_id,
  media_key,
  CASE WHEN media_key LIKE 'tmdb:movie:%' THEN 'movie' WHEN media_key LIKE 'tmdb:tv:%' THEN 'tv' ELSE 'book' END,
  CASE
    WHEN media_key LIKE 'tmdb:movie:%' THEN CAST(substr(media_key, 12) AS INTEGER)
    WHEN media_key LIKE 'tmdb:tv:%' THEN CAST(substr(media_key, 9) AS INTEGER)
  END,
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM (SELECT DISTINCT requested_by_user_id AS user_id, media_key FROM dup WHERE media_key NOT LIKE 'musicbrainz:%')
WHERE true
ON CONFLICT (user_id, media_key) DO UPDATE SET
  saved_at = COALESCE(library.saved_at, excluded.saved_at),
  updated_at = CASE WHEN library.saved_at IS NULL THEN excluded.updated_at ELSE library.updated_at END;--> statement-breakpoint
-- An album is liked: saved to the member's albums.
WITH dup AS (
  SELECT r.id, r.requested_by_user_id, r.media_key, r.display_json
  FROM requests r
  WHERE r.status IN ('pending', 'approved') AND r.deleted_at IS NULL AND r.follow_scope IS NULL
    AND EXISTS (
      SELECT 1 FROM requests e
      WHERE e.media_key = r.media_key AND e.season_number IS r.season_number AND e.book_format IS r.book_format
        AND e.follow_scope IS NULL AND e.status IN ('pending', 'approved') AND e.deleted_at IS NULL
        AND (e.created_at < r.created_at OR (e.created_at = r.created_at AND e.id < r.id))
    )
)
INSERT INTO music_collections (cover_retry_at, id, user_id, connector_id, kind, provider, external_id, title, description, cover_url, owner_name, track_count, library_added_at, remote_updated_at, last_synced_at, created_at, updated_at)
SELECT 0, lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))), user_id, NULL, 'album', 'musicbrainz', media_key,
  COALESCE(json_extract(display_json, '$.title'), media_key), NULL, json_extract(display_json, '$.imageUrl'), NULL, 0,
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM (
  SELECT requested_by_user_id AS user_id, media_key, MIN(display_json) AS display_json FROM dup
  WHERE media_key LIKE 'musicbrainz:release-group:%' OR media_key LIKE 'musicbrainz:release:%'
  GROUP BY requested_by_user_id, media_key
)
WHERE true
ON CONFLICT (user_id, provider, external_id) DO UPDATE SET
  library_added_at = COALESCE(music_collections.library_added_at, excluded.library_added_at);--> statement-breakpoint
-- A song is liked: added to the member's favourite songs, which are made when they have none.
WITH dup AS (
  SELECT r.id, r.requested_by_user_id, r.media_key, r.display_json
  FROM requests r
  WHERE r.status IN ('pending', 'approved') AND r.deleted_at IS NULL AND r.follow_scope IS NULL
    AND EXISTS (
      SELECT 1 FROM requests e
      WHERE e.media_key = r.media_key AND e.season_number IS r.season_number AND e.book_format IS r.book_format
        AND e.follow_scope IS NULL AND e.status IN ('pending', 'approved') AND e.deleted_at IS NULL
        AND (e.created_at < r.created_at OR (e.created_at = r.created_at AND e.id < r.id))
    )
)
INSERT INTO music_collections (cover_retry_at, id, user_id, connector_id, kind, provider, external_id, title, description, cover_url, owner_name, track_count, library_added_at, remote_updated_at, last_synced_at, created_at, updated_at)
SELECT 0, lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))), user_id, NULL, 'favorites', 'airkino', 'favorite-songs', 'Favorite Songs', NULL, NULL, NULL, 0,
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM (SELECT DISTINCT requested_by_user_id AS user_id FROM dup WHERE media_key LIKE 'musicbrainz:recording:%')
WHERE true
ON CONFLICT DO NOTHING;--> statement-breakpoint
WITH dup AS (
  SELECT r.id, r.requested_by_user_id, r.media_key, r.display_json
  FROM requests r
  WHERE r.status IN ('pending', 'approved') AND r.deleted_at IS NULL AND r.follow_scope IS NULL
    AND EXISTS (
      SELECT 1 FROM requests e
      WHERE e.media_key = r.media_key AND e.season_number IS r.season_number AND e.book_format IS r.book_format
        AND e.follow_scope IS NULL AND e.status IN ('pending', 'approved') AND e.deleted_at IS NULL
        AND (e.created_at < r.created_at OR (e.created_at = r.created_at AND e.id < r.id))
    )
)
INSERT INTO music_tracks (id, provider, external_id, media_key, title, artists_json, cover_url, duration_ms, isrcs_json, created_at, updated_at)
SELECT lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))), 'musicbrainz', substr(media_key, 23), media_key,
  CASE WHEN instr(title, ' · ') > 0 THEN substr(title, 1, instr(title, ' · ') - 1) ELSE title END,
  CASE WHEN instr(title, ' · ') > 0 THEN json_array(substr(title, instr(title, ' · ') + 3)) ELSE '[]' END,
  NULL, NULL, '[]', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM (
  SELECT media_key, COALESCE(json_extract(MIN(display_json), '$.title'), media_key) AS title FROM dup
  WHERE media_key LIKE 'musicbrainz:recording:%'
  GROUP BY media_key
)
WHERE true
ON CONFLICT DO NOTHING;--> statement-breakpoint
WITH dup AS (
  SELECT r.id, r.requested_by_user_id, r.media_key, r.display_json
  FROM requests r
  WHERE r.status IN ('pending', 'approved') AND r.deleted_at IS NULL AND r.follow_scope IS NULL
    AND EXISTS (
      SELECT 1 FROM requests e
      WHERE e.media_key = r.media_key AND e.season_number IS r.season_number AND e.book_format IS r.book_format
        AND e.follow_scope IS NULL AND e.status IN ('pending', 'approved') AND e.deleted_at IS NULL
        AND (e.created_at < r.created_at OR (e.created_at = r.created_at AND e.id < r.id))
    )
)
INSERT INTO music_collection_tracks (collection_id, track_id, release_track_id, position, added_at)
SELECT c.id, t.id, NULL,
  COALESCE((SELECT MAX(x.position) FROM music_collection_tracks x WHERE x.collection_id = c.id), -1)
    + ROW_NUMBER() OVER (PARTITION BY c.id ORDER BY s.media_key),
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM (SELECT DISTINCT requested_by_user_id AS user_id, media_key FROM dup WHERE media_key LIKE 'musicbrainz:recording:%') s
JOIN music_collections c ON c.user_id = s.user_id AND c.provider = 'airkino' AND c.external_id = 'favorite-songs'
JOIN music_tracks t ON t.media_key = s.media_key
WHERE NOT EXISTS (SELECT 1 FROM music_collection_tracks y WHERE y.collection_id = c.id AND y.track_id = t.id);--> statement-breakpoint
WITH dup AS (
  SELECT r.id, r.requested_by_user_id, r.media_key, r.display_json
  FROM requests r
  WHERE r.status IN ('pending', 'approved') AND r.deleted_at IS NULL AND r.follow_scope IS NULL
    AND EXISTS (
      SELECT 1 FROM requests e
      WHERE e.media_key = r.media_key AND e.season_number IS r.season_number AND e.book_format IS r.book_format
        AND e.follow_scope IS NULL AND e.status IN ('pending', 'approved') AND e.deleted_at IS NULL
        AND (e.created_at < r.created_at OR (e.created_at = r.created_at AND e.id < r.id))
    )
)
UPDATE music_collections
SET track_count = (SELECT COUNT(*) FROM music_collection_tracks x WHERE x.collection_id = music_collections.id),
  last_synced_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
  updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE provider = 'airkino' AND external_id = 'favorite-songs'
  AND user_id IN (SELECT requested_by_user_id FROM dup WHERE media_key LIKE 'musicbrainz:recording:%');--> statement-breakpoint
-- Then the duplicates are withdrawn, as their requesters would withdraw them.
WITH dup AS (
  SELECT r.id, r.requested_by_user_id, r.media_key, r.display_json
  FROM requests r
  WHERE r.status IN ('pending', 'approved') AND r.deleted_at IS NULL AND r.follow_scope IS NULL
    AND EXISTS (
      SELECT 1 FROM requests e
      WHERE e.media_key = r.media_key AND e.season_number IS r.season_number AND e.book_format IS r.book_format
        AND e.follow_scope IS NULL AND e.status IN ('pending', 'approved') AND e.deleted_at IS NULL
        AND (e.created_at < r.created_at OR (e.created_at = r.created_at AND e.id < r.id))
    )
)
UPDATE requests SET deleted_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER), updated_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
WHERE id IN (SELECT id FROM dup);--> statement-breakpoint
-- A season request now stays open until the season has ended and every episode is held. A followed
-- season that a first download completed is opened again, the earliest one when several members
-- followed it, unless the season has an open request; its next search completes it once it has ended.
UPDATE requests SET status = 'approved', next_search_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER), updated_at = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
WHERE season_number IS NOT NULL AND follow = 1 AND status = 'completed' AND deleted_at IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM requests o
    WHERE o.media_key = requests.media_key AND o.season_number = requests.season_number
      AND o.status IN ('pending', 'approved') AND o.deleted_at IS NULL
  )
  AND NOT EXISTS (
    SELECT 1 FROM requests e
    WHERE e.media_key = requests.media_key AND e.season_number = requests.season_number
      AND e.follow = 1 AND e.status = 'completed' AND e.deleted_at IS NULL
      AND (e.created_at < requests.created_at OR (e.created_at = requests.created_at AND e.id < requests.id))
  );--> statement-breakpoint
CREATE UNIQUE INDEX `requests_item_open_idx` ON `requests` (`media_key`) WHERE "requests"."season_number" IS NULL AND "requests"."book_format" IS NULL AND "requests"."follow_scope" IS NULL AND "requests"."status" IN ('pending', 'approved') AND "requests"."deleted_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `requests_book_format_open_idx` ON `requests` (`media_key`,`book_format`) WHERE "requests"."book_format" IS NOT NULL AND "requests"."status" IN ('pending', 'approved') AND "requests"."deleted_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `requests_season_open_idx` ON `requests` (`media_key`,`season_number`) WHERE "requests"."season_number" IS NOT NULL AND "requests"."status" IN ('pending', 'approved') AND "requests"."deleted_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `requests_requester_follow_open_idx` ON `requests` (`requested_by_user_id`,`media_key`) WHERE "requests"."follow_scope" IS NOT NULL AND "requests"."status" IN ('pending', 'approved') AND "requests"."deleted_at" IS NULL;