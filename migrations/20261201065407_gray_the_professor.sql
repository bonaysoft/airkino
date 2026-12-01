CREATE TABLE `stremio_tokens` (
	`user_id` text PRIMARY KEY NOT NULL,
	`token_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `stremio_tokens_token_hash_unique` ON `stremio_tokens` (`token_hash`);