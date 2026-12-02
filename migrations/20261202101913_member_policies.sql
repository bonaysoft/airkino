ALTER TABLE `request_policies` ADD `weekly_movies` integer;--> statement-breakpoint
ALTER TABLE `request_policies` ADD `weekly_seasons` integer;--> statement-breakpoint
ALTER TABLE `request_policies` ADD `weekly_albums` integer;--> statement-breakpoint
ALTER TABLE `request_policies` ADD `weekly_books` integer;--> statement-breakpoint
ALTER TABLE `users` ADD `removed_at` integer;