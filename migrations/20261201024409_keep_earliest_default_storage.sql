-- Storages become instance-wide, and the next migration allows one live default.
-- Of the former per-user defaults, keep only the earliest one.
UPDATE `storages`
SET `is_default` = 0, `updated_at` = `updated_at` + 1
WHERE `is_default` = 1
  AND `deleted_at` IS NULL
  AND `id` <> (
    SELECT `id` FROM `storages`
    WHERE `is_default` = 1 AND `deleted_at` IS NULL
    ORDER BY `created_at` ASC, `id` ASC
    LIMIT 1
  );
