CREATE TABLE `subscriptions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`subject_type` text NOT NULL,
	`subject_key` text NOT NULL,
	`mode` text NOT NULL,
	`scope` text,
	`book_formats` text,
	`known_json` text,
	`new_count` integer DEFAULT 0 NOT NULL,
	`display_json` text NOT NULL,
	`next_check_at` integer,
	`checked_at` integer,
	`created_at` integer NOT NULL,
	`ended_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "subscriptions_mode_check" CHECK("subscriptions"."mode" IN ('notify', 'auto'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `subscriptions_user_subject_idx` ON `subscriptions` (`user_id`,`subject_type`,`subject_key`);--> statement-breakpoint
CREATE INDEX `subscriptions_subject_live_idx` ON `subscriptions` (`subject_key`) WHERE "subscriptions"."ended_at" IS NULL;--> statement-breakpoint
CREATE INDEX `subscriptions_next_check_idx` ON `subscriptions` (`next_check_at`) WHERE "subscriptions"."next_check_at" IS NOT NULL AND "subscriptions"."ended_at" IS NULL;--> statement-breakpoint
-- ADR 0022: following becomes a subscription. An open artist or author follow request becomes an
-- automatic follow with its scope, formats and known works; the check that next reads it adopts
-- the album and book requests it made.
INSERT INTO `subscriptions` (`id`, `user_id`, `subject_type`, `subject_key`, `mode`, `scope`, `book_formats`, `known_json`, `new_count`, `display_json`, `next_check_at`, `checked_at`, `created_at`, `ended_at`)
SELECT lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))), r.`requested_by_user_id`,
  CASE WHEN r.`media_key` LIKE 'musicbrainz:artist:%' THEN 'artist' ELSE 'author' END,
  r.`media_key`, 'auto', COALESCE(r.`follow_scope`, 'new'),
  CASE WHEN r.`media_key` LIKE 'musicbrainz:artist:%' THEN NULL ELSE COALESCE(r.`follow_format`, 'ebook') END,
  r.`follow_known_json`, 0,
  json_object('title', COALESCE(json_extract(r.`display_json`, '$.title'), r.`media_key`), 'subtitle', NULL, 'imageUrl', json_extract(r.`display_json`, '$.imageUrl')),
  COALESCE(r.`next_search_at`, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)), NULL, r.`created_at`, NULL
FROM `requests` r
WHERE r.`follow_scope` IS NOT NULL AND r.`status` IN ('pending', 'approved') AND r.`deleted_at` IS NULL
ON CONFLICT DO NOTHING;--> statement-breakpoint
-- A followed season becomes an automatic follow of its series, which knows the seasons up to the
-- newest one the member followed and requests each later one as it airs.
INSERT INTO `subscriptions` (`id`, `user_id`, `subject_type`, `subject_key`, `mode`, `scope`, `book_formats`, `known_json`, `new_count`, `display_json`, `next_check_at`, `checked_at`, `created_at`, `ended_at`)
SELECT lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))), f.`user_id`, 'series', f.`media_key`, 'auto', NULL, NULL, json_array(f.`season`), 0,
  json_object('title', COALESCE(json_extract(f.`display_json`, '$.title'), f.`media_key`), 'subtitle', NULL, 'imageUrl', json_extract(f.`display_json`, '$.imageUrl')),
  CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER), NULL, f.`created_at`, NULL
FROM (
  SELECT `requested_by_user_id` AS `user_id`, `media_key`, MAX(`season_number`) AS `season`, MIN(`display_json`) AS `display_json`, MIN(`created_at`) AS `created_at`
  FROM `requests`
  WHERE `follow` = 1 AND `season_number` IS NOT NULL AND `status` <> 'rejected' AND `deleted_at` IS NULL
  GROUP BY `requested_by_user_id`, `media_key`
) f
WHERE true
ON CONFLICT DO NOTHING;--> statement-breakpoint
-- A followed novel becomes a notify follow, keeping its new chapters and when it ended.
INSERT INTO `subscriptions` (`id`, `user_id`, `subject_type`, `subject_key`, `mode`, `scope`, `book_formats`, `known_json`, `new_count`, `display_json`, `next_check_at`, `checked_at`, `created_at`, `ended_at`)
SELECT `id`, `user_id`, 'novel', `media_key`, 'notify', NULL, NULL, NULL, `new_chapters`,
  json_object('title', `title`, 'subtitle', `author`, 'imageUrl', `cover_url`), NULL, NULL, `created_at`, `ended_at`
FROM `novel_follows`
WHERE true
ON CONFLICT DO NOTHING;--> statement-breakpoint
-- The artist and author follow requests are withdrawn: an artist or author is no longer a request.
UPDATE `requests` SET `deleted_at` = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER), `updated_at` = CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
WHERE `follow_scope` IS NOT NULL AND `deleted_at` IS NULL;--> statement-breakpoint
-- A member's own channel stores the events they ticked: turn new-works on for each, as it is for
-- channels bound from now on.
UPDATE `notification_channels`
SET `events` = json_insert(`events`, '$[#]', 'new-works')
WHERE `user_id` IS NOT NULL AND `events` IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM json_each(`notification_channels`.`events`) WHERE `value` = 'new-works');--> statement-breakpoint
DROP TABLE `novel_follows`;--> statement-breakpoint
DROP INDEX `requests_requester_follow_open_idx`;--> statement-breakpoint
DROP INDEX `requests_item_open_idx`;--> statement-breakpoint
ALTER TABLE `requests` ADD `subscription_id` text REFERENCES subscriptions(id) ON DELETE set null;--> statement-breakpoint
CREATE INDEX `requests_subscription_idx` ON `requests` (`subscription_id`) WHERE "requests"."subscription_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `requests_item_open_idx` ON `requests` (`media_key`) WHERE "requests"."season_number" IS NULL AND "requests"."book_format" IS NULL AND "requests"."status" IN ('pending', 'approved') AND "requests"."deleted_at" IS NULL;--> statement-breakpoint
ALTER TABLE `requests` DROP COLUMN `follow`;--> statement-breakpoint
ALTER TABLE `requests` DROP COLUMN `follow_scope`;--> statement-breakpoint
ALTER TABLE `requests` DROP COLUMN `follow_format`;--> statement-breakpoint
ALTER TABLE `requests` DROP COLUMN `follow_known_json`;