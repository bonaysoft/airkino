-- A member's own channel stores the events they ticked. new-chapter and novel-finished arrived
-- after those lists were saved, so turn them on for every existing member channel, as they are
-- for channels bound from now on. A member who does not want them unticks them in Settings.
UPDATE `notification_channels`
SET `events` = json_insert(`events`, '$[#]', 'new-chapter')
WHERE `user_id` IS NOT NULL AND `events` IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM json_each(`notification_channels`.`events`) WHERE `value` = 'new-chapter');
--> statement-breakpoint
UPDATE `notification_channels`
SET `events` = json_insert(`events`, '$[#]', 'novel-finished')
WHERE `user_id` IS NOT NULL AND `events` IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM json_each(`notification_channels`.`events`) WHERE `value` = 'novel-finished');
