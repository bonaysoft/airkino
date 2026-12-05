UPDATE media_sources
SET options_json = json_remove(
  CASE json_extract(options_json, '$.mode')
    WHEN 'managed' THEN json_set(options_json, '$.connection', 'proxy')
    WHEN 'custom' THEN json_set(options_json, '$.connection', 'direct')
    ELSE options_json
  END,
  '$.mode'
)
WHERE json_valid(options_json) AND json_type(options_json, '$.mode') IS NOT NULL;
