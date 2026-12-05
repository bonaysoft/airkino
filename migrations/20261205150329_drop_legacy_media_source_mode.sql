DROP TRIGGER IF EXISTS media_sources_sync_legacy_connection;
--> statement-breakpoint
UPDATE media_sources
SET options_json = json_remove(options_json, '$.mode')
WHERE json_type(options_json, '$.mode') IS NOT NULL;
