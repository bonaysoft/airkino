CREATE TABLE `background_tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`status` text NOT NULL,
	`trigger` text NOT NULL,
	`failure` text,
	`queued_at` integer NOT NULL,
	`started_at` integer,
	`finished_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	CONSTRAINT "background_task_status" CHECK("background_tasks"."status" in ('queued', 'running', 'succeeded', 'failed')),
	CONSTRAINT "background_task_trigger" CHECK("background_tasks"."trigger" in ('scheduled', 'manual')),
	CONSTRAINT "background_task_failure" CHECK("background_tasks"."failure" in ('execution', 'dispatch', 'interrupted'))
);
