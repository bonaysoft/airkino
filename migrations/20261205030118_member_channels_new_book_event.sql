-- A member's own channel stores the events they ticked. new-book arrived after those lists were
-- saved, so turn it on for every existing member channel, as it is for channels bound from now on.
-- A member who does not want it unticks it in Settings.
UPDATE `notification_channels`
SET `events` = json_insert(`events`, '$[#]', 'new-book')
WHERE `user_id` IS NOT NULL AND `events` IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM json_each(`notification_channels`.`events`) WHERE `value` = 'new-book');
