-- Only the Airkino downloader (kind airkino_agent) remains. Remove every other downloader
-- together with its download history; dependent rows follow through their foreign keys
-- (download_uploads and music_download_keys cascade, requests and media_subscriptions set null).
DELETE FROM `downloads`
WHERE `downloader_id` IN (SELECT `id` FROM `downloaders` WHERE `kind` <> 'airkino_agent');
--> statement-breakpoint
DELETE FROM `download_dispatch_records`
WHERE `downloader_id` IN (SELECT `id` FROM `downloaders` WHERE `kind` <> 'airkino_agent');
--> statement-breakpoint
DELETE FROM `downloaders` WHERE `kind` <> 'airkino_agent';
