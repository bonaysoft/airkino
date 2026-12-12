CREATE TABLE `storage_scan_snapshot_entries` (
	`snapshot_id` text NOT NULL,
	`remote_id` text NOT NULL,
	`path` text NOT NULL,
	`file_json` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	PRIMARY KEY(`snapshot_id`, `remote_id`),
	FOREIGN KEY (`snapshot_id`) REFERENCES `storage_scan_snapshots`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `storage_scan_snapshot_entries_path_live_idx` ON `storage_scan_snapshot_entries` (`snapshot_id`,`path`) WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE TABLE `storage_scan_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`scan_id` text,
	`storage_id` text NOT NULL,
	`scope` text,
	`checkpoint` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`scan_id`) REFERENCES `jobs`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`storage_id`) REFERENCES `storages`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "storage_scan_snapshots_scope_check" CHECK(("storage_scan_snapshots"."scope" IS NULL) = ("storage_scan_snapshots"."checkpoint" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `storage_scan_snapshots_scan_live_idx` ON `storage_scan_snapshots` (`scan_id`) WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `storage_scan_snapshots_committed_live_idx` ON `storage_scan_snapshots` (`storage_id`) WHERE checkpoint IS NOT NULL AND deleted_at IS NULL;