CREATE TABLE `calendar_schedule_snapshots` (
	`key` text PRIMARY KEY NOT NULL,
	`schedule` text,
	`updated_at` integer NOT NULL,
	`retry_at` integer DEFAULT 0 NOT NULL,
	`failure_count` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
DROP TABLE `calendar_schedules`;