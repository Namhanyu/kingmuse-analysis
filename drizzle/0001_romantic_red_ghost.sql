ALTER TABLE `reference_videos` ADD `status` text DEFAULT 'ready' NOT NULL;--> statement-breakpoint
ALTER TABLE `reference_videos` ADD `error` text;--> statement-breakpoint
ALTER TABLE `reference_videos` ADD `note` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `reference_videos` ADD `source_path` text;--> statement-breakpoint
ALTER TABLE `reference_videos` ADD `source_url` text;