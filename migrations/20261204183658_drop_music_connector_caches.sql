-- Music is fetched with the administrator's music sources from now on, not members' sign-ins.
-- Song availability was a six-hour cache per member's sign-in; it is checked again per source.
DELETE FROM `music_track_availability`;--> statement-breakpoint
-- A download key that has not expired fetched through a member's sign-in; it stops working.
DELETE FROM `music_download_keys` WHERE `revoked_at` IS NULL AND `expires_at` > strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
