CREATE TABLE `music_chart_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`chart_id` text NOT NULL,
	`scope` text NOT NULL,
	`total_results` integer NOT NULL,
	`entries_json` text NOT NULL,
	`refreshed_at` integer,
	`last_read_at` integer,
	`next_refresh_at` integer NOT NULL,
	`last_error_at` integer,
	`consecutive_failures` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	CONSTRAINT "music_chart_snapshots_chart_id_check" CHECK("music_chart_snapshots"."chart_id" IN ('albums-top', 'songs-top', 'artists-top', 'albums-new', 'albums-country', 'songs-country', 'songs-spotify'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `music_chart_snapshots_chart_scope_live_idx` ON `music_chart_snapshots` (`chart_id`,`scope`) WHERE "music_chart_snapshots"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `music_chart_snapshots_due_live_idx` ON `music_chart_snapshots` (`next_refresh_at`) WHERE "music_chart_snapshots"."deleted_at" IS NULL;