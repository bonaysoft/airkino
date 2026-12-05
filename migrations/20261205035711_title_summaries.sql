CREATE TABLE `title_summaries` (
	`media_key` text NOT NULL,
	`language` text NOT NULL,
	`is_artwork_localized` integer NOT NULL,
	`summary` text,
	`read_at` integer NOT NULL,
	`retry_at` integer NOT NULL,
	PRIMARY KEY(`language`, `is_artwork_localized`, `media_key`)
);
