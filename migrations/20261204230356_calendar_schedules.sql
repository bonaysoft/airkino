CREATE TABLE `calendar_schedules` (
	`key` text PRIMARY KEY NOT NULL,
	`schedule` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `calendar_schedules_updated_at_idx` ON `calendar_schedules` (`updated_at`);