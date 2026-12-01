-- Built-in Knaben is now opt-in: new instances create it disabled. An instance that
-- already has users was already searching through Knaben (the row was created lazily,
-- enabled), so keep it enabled there. An existing row keeps whatever the administrator set.
INSERT OR IGNORE INTO `indexers` (`id`, `description`, `kind`, `endpoint`, `credentials_json`, `options_json`, `enabled`, `health_status`, `created_at`, `updated_at`)
SELECT 'builtin-knaben', 'Built-in Knaben public torrent search', 'knaben', 'https://api.knaben.org/v1', '{}', '{}', 1, 'unknown',
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE EXISTS (SELECT 1 FROM `users`);
