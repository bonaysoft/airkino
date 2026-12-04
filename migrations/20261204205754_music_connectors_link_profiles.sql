-- Members link their public NetEase profile instead of signing in. A NetEase connector already
-- names the profile (external_account_id is the NetEase user id), so it stays, with its playlists,
-- selections and subscriptions; the sign-in it kept is forgotten, and one that had lapsed works again.
UPDATE `connectors` SET `credentials_encrypted` = NULL, `status` = 'connected' WHERE `kind` = 'netease';--> statement-breakpoint
-- Members no longer sign in to a music service; only an administrator's music source does.
DELETE FROM `connector_login_attempts` WHERE `purpose` = 'connector';
