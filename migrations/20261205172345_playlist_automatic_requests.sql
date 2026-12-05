ALTER TABLE `music_collections` ADD `automatic_requests` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `music_collections` ADD `requests_checked_at` text;--> statement-breakpoint
-- A playlist's automatic requests become its own setting (ADR 0022): each playlist with an enabled
-- media_subscriptions row keeps them on, with when they last checked its songs.
UPDATE `music_collections` SET `automatic_requests` = 1, `requests_checked_at` = (
  SELECT s.`last_evaluated_at` FROM `media_subscriptions` s
  WHERE s.`subject_type` = 'music_collection' AND s.`subject_key` = `music_collections`.`id`
    AND s.`user_id` = `music_collections`.`user_id` AND s.`enabled` = 1
)
WHERE EXISTS (
  SELECT 1 FROM `media_subscriptions` s
  WHERE s.`subject_type` = 'music_collection' AND s.`subject_key` = `music_collections`.`id`
    AND s.`user_id` = `music_collections`.`user_id` AND s.`enabled` = 1
);--> statement-breakpoint
DROP TABLE `media_subscriptions`;
