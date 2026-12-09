CREATE TABLE `user_invitations` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`expires_at` integer NOT NULL,
	`accepted_at` integer,
	`revoked_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_invitations_token_idx` ON `user_invitations` (`token_hash`) WHERE "user_invitations"."deleted_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `user_invitations_live_user_idx` ON `user_invitations` (`user_id`) WHERE "user_invitations"."deleted_at" IS NULL AND "user_invitations"."accepted_at" IS NULL AND "user_invitations"."revoked_at" IS NULL;