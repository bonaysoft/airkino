-- Airkino no longer offers web novels (ADR 0023). Delete what members and the instance kept of
-- them from the tables that other kinds share. The table only novels used (novel_watches) and the
-- retired novel provider ids are dropped by the generated migration that follows.
DELETE FROM `subscriptions` WHERE `subject_type` = 'novel' OR `subject_key` LIKE '%:novel:%';
--> statement-breakpoint
DELETE FROM `notification_deliveries` WHERE `event` IN ('new-chapter', 'novel-finished');
--> statement-breakpoint
DELETE FROM `notification_routes` WHERE `event` IN ('new-chapter', 'novel-finished');
--> statement-breakpoint
UPDATE `notification_channels`
SET `events` = (
  SELECT json_group_array(`value`) FROM json_each(`notification_channels`.`events`)
  WHERE `value` NOT IN ('new-chapter', 'novel-finished')
)
WHERE `events` IS NOT NULL
  AND EXISTS (SELECT 1 FROM json_each(`notification_channels`.`events`) WHERE `value` IN ('new-chapter', 'novel-finished'));
--> statement-breakpoint
DELETE FROM `library` WHERE `kind` = 'novel' OR `media_key` LIKE '%:novel:%';
--> statement-breakpoint
DELETE FROM `reading_cards` WHERE `media_key` LIKE '%:novel:%';
--> statement-breakpoint
DELETE FROM `title_summaries` WHERE `media_key` LIKE '%:novel:%';
--> statement-breakpoint
DELETE FROM `import_items` WHERE `media_key` LIKE '%:novel:%';
--> statement-breakpoint
DELETE FROM `never_get` WHERE `media_key` LIKE '%:novel:%';
--> statement-breakpoint
DELETE FROM `member_never_get` WHERE `media_key` LIKE '%:novel:%';
--> statement-breakpoint
DELETE FROM `background_tasks` WHERE `id` = 'check-followed-novels';
--> statement-breakpoint
DELETE FROM `metadata_addons` WHERE `id` IN ('qidian', 'jjwxc', 'daosearch');
