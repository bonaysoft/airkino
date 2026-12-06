ALTER TABLE `downloads` ADD `for_user_id` text;--> statement-breakpoint
-- Added by hand (ADR 0003's precedent): downloads started before this migration take the member
-- they fetch for from their request, as acquisition read it until now (ADR 0025).
UPDATE `downloads` SET `for_user_id` = (SELECT `requested_by_user_id` FROM `requests` WHERE `requests`.`id` = `downloads`.`request_id` AND `requests`.`deleted_at` IS NULL) WHERE `request_id` IS NOT NULL;
