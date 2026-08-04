CREATE TABLE `accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`platform` text NOT NULL,
	`handle` text NOT NULL,
	`followers` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'connected' NOT NULL,
	`group_name` text DEFAULT 'main' NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `distributions` (
	`id` text PRIMARY KEY NOT NULL,
	`video_id` text NOT NULL,
	`platform` text NOT NULL,
	`account_count` integer DEFAULT 0 NOT NULL,
	`timing` text DEFAULT 'peak' NOT NULL,
	`scheduled_for` integer,
	`status` text DEFAULT 'queued' NOT NULL,
	`views` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `settings` (
	`id` text PRIMARY KEY NOT NULL,
	`theme` text DEFAULT 'dark' NOT NULL,
	`plan` text DEFAULT 'starter' NOT NULL,
	`blasts_used` integer DEFAULT 0 NOT NULL,
	`blasts_limit` integer DEFAULT 10 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `videos` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`duration_seconds` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`views` integer DEFAULT 0 NOT NULL,
	`posted_count` integer DEFAULT 0 NOT NULL,
	`tint` text DEFAULT '#7A7A88' NOT NULL,
	`created_at` integer NOT NULL
);
