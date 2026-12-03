-- A downloader's node keys move to their own table (ADR 0014): copy the one key each
-- downloader holds. The next migration drops the columns it was kept in.
INSERT INTO `downloader_nodes`
  (`id`, `downloader_id`, `public_key_json`, `key_thumbprint`, `name`, `agent_version`, `platform`,
   `joined_at`, `last_seen_at`, `created_at`, `updated_at`, `deleted_at`)
SELECT
  lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' ||
    substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))),
  `id`,
  `node_public_key_json`,
  `node_key_thumbprint`,
  `node_name`,
  `node_agent_version`,
  `node_platform`,
  CAST((julianday(`node_joined_at`) - 2440587.5) * 86400000 AS INTEGER),
  CASE WHEN `node_last_seen_at` IS NULL THEN NULL
    ELSE CAST((julianday(`node_last_seen_at`) - 2440587.5) * 86400000 AS INTEGER) END,
  CAST((julianday(`node_joined_at`) - 2440587.5) * 86400000 AS INTEGER),
  CAST((julianday(`node_joined_at`) - 2440587.5) * 86400000 AS INTEGER),
  NULL
FROM `downloaders`
WHERE `node_key_thumbprint` IS NOT NULL
  AND `node_public_key_json` IS NOT NULL
  AND `node_joined_at` IS NOT NULL;
