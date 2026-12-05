CREATE TABLE `calendar_schedules` (
	`key` text PRIMARY KEY NOT NULL,
	`schedule` text,
	`updated_at` integer NOT NULL,
	`retry_at` integer DEFAULT 0 NOT NULL,
	`failure_count` integer DEFAULT 0 NOT NULL
);
