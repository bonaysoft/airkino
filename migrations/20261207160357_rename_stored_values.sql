UPDATE `downloaders` SET `kind` = 'agent' WHERE `kind` = 'airkino_agent';--> statement-breakpoint
UPDATE `downloaders` SET `kind` = 'hosted' WHERE `kind` = 'airkino_cloud';--> statement-breakpoint
UPDATE `downloads` SET `spec_json` = replace(`spec_json`, '"airkino:', '"media:') WHERE `spec_json` LIKE '%"airkino:%';--> statement-breakpoint
UPDATE `jobs` SET `payload` = replace(`payload`, '"airkino:', '"media:') WHERE `payload` LIKE '%"airkino:%';--> statement-breakpoint
UPDATE `jf_libraries` SET `storage_id` = 'library' WHERE `storage_id` = 'airkino';--> statement-breakpoint
UPDATE `jf_media_subtitles` SET `storage_id` = 'fetched-subtitles' WHERE `storage_id` = 'airkino-subtitles';
