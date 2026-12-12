CREATE TABLE `media_file_revisions` (
	`file_id` text PRIMARY KEY NOT NULL,
	`revision` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`file_id`) REFERENCES `jf_media_files`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TRIGGER media_file_revisions_invalidate
AFTER UPDATE OF item_id, storage_id, remote_id, remote_path, file_name, size, container, media_info, deleted_at ON jf_media_files
BEGIN
  UPDATE media_file_revisions
  SET revision = NULL, updated_at = coalesce(NEW.deleted_at, NEW.updated_at), deleted_at = NEW.deleted_at
  WHERE file_id = OLD.id;
END;
