-- Subscriptions are rebuilt over the catalog (ADR 0024): follows, list links and synced playlists
-- from before are dropped, as the requests were (the project is in development). Their requests
-- stay, no longer made by a subscription.
UPDATE `requests` SET `subscription_id` = NULL WHERE `subscription_id` IS NOT NULL;--> statement-breakpoint
DELETE FROM `subscriptions`;
