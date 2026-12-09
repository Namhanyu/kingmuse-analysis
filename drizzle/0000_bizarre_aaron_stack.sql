CREATE TABLE `characters` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`gender` text NOT NULL,
	`age_range` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`voice` text DEFAULT '' NOT NULL,
	`sheet_images` text DEFAULT '[]' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `commission_daily` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`date` text NOT NULL,
	`sub_id` text NOT NULL,
	`clicks` integer DEFAULT 0 NOT NULL,
	`orders` integer DEFAULT 0 NOT NULL,
	`commission` integer DEFAULT 0 NOT NULL,
	`gmv` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `commission_date_sub_idx` ON `commission_daily` (`date`,`sub_id`);--> statement-breakpoint
CREATE TABLE `event_log` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`scope` text NOT NULL,
	`level` text DEFAULT 'info' NOT NULL,
	`message` text NOT NULL,
	`data` text
);
--> statement-breakpoint
CREATE INDEX `event_log_at_idx` ON `event_log` (`created_at`);--> statement-breakpoint
CREATE TABLE `jobs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`type` text NOT NULL,
	`payload` text NOT NULL,
	`dedupe_key` text,
	`status` text DEFAULT 'queued' NOT NULL,
	`priority` integer DEFAULT 0 NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`max_attempts` integer DEFAULT 3 NOT NULL,
	`run_after` integer NOT NULL,
	`locked_at` integer,
	`locked_by` text,
	`result` text,
	`error` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`finished_at` integer
);
--> statement-breakpoint
CREATE INDEX `jobs_claim_idx` ON `jobs` (`status`,`run_after`,`priority`);--> statement-breakpoint
CREATE UNIQUE INDEX `jobs_dedupe_idx` ON `jobs` (`dedupe_key`) WHERE dedupe_key is not null and status in ('queued', 'running');--> statement-breakpoint
CREATE TABLE `muse_accounts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`label` text NOT NULL,
	`transport` text NOT NULL,
	`credential_enc` text,
	`identity_hash` text,
	`exhausted_until` integer,
	`status` text DEFAULT 'healthy' NOT NULL,
	`max_jobs` integer DEFAULT 2 NOT NULL,
	`last_error` text,
	`last_used_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `muse_accounts_identity_hash_unique` ON `muse_accounts` (`identity_hash`);--> statement-breakpoint
CREATE TABLE `outfits` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`character_id` integer NOT NULL,
	`name` text NOT NULL,
	`image` text,
	`shopee_link` text,
	`notes` text DEFAULT '' NOT NULL,
	`is_active` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`character_id`) REFERENCES `characters`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `pages` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`fb_page_id` text NOT NULL,
	`name` text NOT NULL,
	`token_enc` text,
	`hashtags` text DEFAULT '[]' NOT NULL,
	`daily_cap` integer DEFAULT 3 NOT NULL,
	`min_gap_minutes` integer DEFAULT 120 NOT NULL,
	`slots` text DEFAULT '["09:00","12:00","16:00","19:30","22:00"]' NOT NULL,
	`warmup_started_at` integer,
	`paused` integer DEFAULT false NOT NULL,
	`paused_reason` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `pages_fb_page_id_unique` ON `pages` (`fb_page_id`);--> statement-breakpoint
CREATE TABLE `posts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`video_id` integer NOT NULL,
	`page_id` integer NOT NULL,
	`scheduled_at` integer NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`caption` text DEFAULT '' NOT NULL,
	`reel_id` text,
	`permalink` text,
	`affiliate_url` text,
	`sub_id` text,
	`comment_text` text DEFAULT '' NOT NULL,
	`comment_image_url` text,
	`comment_id` text,
	`error` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`video_id`) REFERENCES `videos`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`page_id`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `posts_page_time_idx` ON `posts` (`page_id`,`scheduled_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `posts_video_active_idx` ON `posts` (`video_id`) WHERE status <> 'cancelled';--> statement-breakpoint
CREATE TABLE `products` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`shopee_url` text,
	`shop_id` text,
	`item_id` text,
	`name` text NOT NULL,
	`price_min` integer,
	`price_max` integer,
	`commission_rate` real,
	`images` text DEFAULT '[]' NOT NULL,
	`facts` text DEFAULT '' NOT NULL,
	`affiliate_url` text,
	`comment_image_url` text,
	`archived` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `reference_videos` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`source_type` text NOT NULL,
	`source_label` text NOT NULL,
	`structure_card` text,
	`shingles` text DEFAULT '[]' NOT NULL,
	`duration_sec` real,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `scenes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`video_id` integer NOT NULL,
	`idx` integer NOT NULL,
	`duration_sec` real NOT NULL,
	`spoken_line` text DEFAULT '' NOT NULL,
	`visual_prompt` text DEFAULT '' NOT NULL,
	`action_prompt` text DEFAULT '' NOT NULL,
	`keyframe_path` text,
	`clip_path` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`keyframe_task` text,
	`clip_task` text,
	`script_flags` text DEFAULT '[]' NOT NULL,
	`qc_flags` text DEFAULT '[]' NOT NULL,
	`flags_accepted` integer DEFAULT false NOT NULL,
	`transcript` text,
	`attempts` integer DEFAULT 0 NOT NULL,
	`error` text,
	FOREIGN KEY (`video_id`) REFERENCES `videos`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `scenes_video_idx` ON `scenes` (`video_id`,`idx`);--> statement-breakpoint
CREATE TABLE `videos` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`product_id` integer NOT NULL,
	`character_id` integer,
	`outfit_id` integer,
	`reference_id` integer,
	`angle` text DEFAULT '' NOT NULL,
	`provider` text DEFAULT 'manual' NOT NULL,
	`script_source` text DEFAULT 'manual' NOT NULL,
	`review_keyframes` integer DEFAULT false NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`caption` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`error` text,
	`final_path` text,
	`duration_sec` real,
	`phash` text,
	`ai_label` integer DEFAULT true NOT NULL,
	`approved_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`character_id`) REFERENCES `characters`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`outfit_id`) REFERENCES `outfits`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`reference_id`) REFERENCES `reference_videos`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `videos_status_idx` ON `videos` (`status`);