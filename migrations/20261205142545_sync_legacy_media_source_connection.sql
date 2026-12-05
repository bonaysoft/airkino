CREATE TRIGGER media_sources_sync_legacy_connection
AFTER UPDATE OF options_json ON media_sources
WHEN json_extract(NEW.options_json, '$.mode') IS NOT json_extract(OLD.options_json, '$.mode')
  AND json_extract(NEW.options_json, '$.mode') IN ('managed', 'custom')
BEGIN
  UPDATE media_sources
  SET options_json = json_set(
    NEW.options_json,
    '$.connection',
    CASE json_extract(NEW.options_json, '$.mode') WHEN 'managed' THEN 'proxy' ELSE 'direct' END
  )
  WHERE id = NEW.id;
END;
--> statement-breakpoint
-- Reconcile any edits made by the old Worker during the preceding migrations.
UPDATE media_sources
SET options_json = json_set(
  options_json,
  '$.connection',
  CASE json_extract(options_json, '$.mode') WHEN 'managed' THEN 'proxy' ELSE 'direct' END
)
WHERE json_extract(options_json, '$.mode') IN ('managed', 'custom');
