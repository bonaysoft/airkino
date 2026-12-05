UPDATE media_sources
SET options_json = json_set(
  options_json,
  '$.connection',
  CASE json_extract(options_json, '$.mode') WHEN 'managed' THEN 'proxy' ELSE 'direct' END
)
WHERE json_extract(options_json, '$.connection') IS NULL
  AND json_extract(options_json, '$.mode') IN ('managed', 'custom');
