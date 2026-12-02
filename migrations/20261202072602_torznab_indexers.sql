PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_indexers` (
	`id` text PRIMARY KEY NOT NULL,
	`description` text,
	`kind` text NOT NULL,
	`endpoint` text NOT NULL,
	`credentials_json` text DEFAULT '{}' NOT NULL,
	`options_json` text DEFAULT '{}' NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`health_status` text DEFAULT 'unknown' NOT NULL,
	`health_message` text,
	`health_checked_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "indexers_kind_check" CHECK("__new_indexers"."kind" IN ('prowlarr', 'knaben', 'jackett', 'torznab'))
);
--> statement-breakpoint
INSERT INTO `__new_indexers`("id", "description", "kind", "endpoint", "credentials_json", "options_json", "enabled", "health_status", "health_message", "health_checked_at", "created_at", "updated_at") SELECT "id", "description", "kind", "endpoint", "credentials_json", "options_json", "enabled", "health_status", "health_message", "health_checked_at", "created_at", "updated_at" FROM `indexers`;--> statement-breakpoint
DROP TABLE `indexers`;--> statement-breakpoint
ALTER TABLE `__new_indexers` RENAME TO `indexers`;--> statement-breakpoint
PRAGMA foreign_keys=ON;