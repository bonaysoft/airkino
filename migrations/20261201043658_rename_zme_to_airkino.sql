-- Rename stored values from the former ZME brand to Airkino.
UPDATE `downloaders` SET `kind` = 'airkino_agent' WHERE `kind` = 'zme_agent';
--> statement-breakpoint
UPDATE `downloaders` SET `kind` = 'airkino_cloud' WHERE `kind` = 'zme_cloud';
--> statement-breakpoint
UPDATE `downloads`
SET `spec_json` = json_set(`spec_json`, '$.category', 'airkino:' || substr(json_extract(`spec_json`, '$.category'), 5))
WHERE json_valid(`spec_json`) AND json_extract(`spec_json`, '$.category') LIKE 'zme:%';
--> statement-breakpoint
UPDATE `music_collections` SET `provider` = 'airkino' WHERE `provider` = 'zme';
