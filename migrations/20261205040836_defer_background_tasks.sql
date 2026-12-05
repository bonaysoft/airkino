PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_background_tasks` (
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
	CONSTRAINT "background_task_status" CHECK("__new_background_tasks"."status" in ('queued', 'running', 'succeeded', 'failed', 'deferred')),
	CONSTRAINT "background_task_trigger" CHECK("__new_background_tasks"."trigger" in ('scheduled', 'manual')),
	CONSTRAINT "background_task_failure" CHECK("__new_background_tasks"."failure" in ('execution', 'dispatch', 'interrupted'))
);
--> statement-breakpoint
INSERT INTO `__new_background_tasks`("id", "run_id", "status", "trigger", "failure", "queued_at", "started_at", "finished_at", "created_at", "updated_at", "deleted_at") SELECT "id", "run_id", "status", "trigger", "failure", "queued_at", "started_at", "finished_at", "created_at", "updated_at", "deleted_at" FROM `background_tasks`;--> statement-breakpoint
DROP TABLE `background_tasks`;--> statement-breakpoint
ALTER TABLE `__new_background_tasks` RENAME TO `background_tasks`;--> statement-breakpoint
PRAGMA foreign_keys=ON;