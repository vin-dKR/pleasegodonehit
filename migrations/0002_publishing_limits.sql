CREATE TABLE `provider_activity` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`scope` text NOT NULL,
	`actor` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `rolling_cap` ON `provider_activity` (`scope`,`created_at`,`actor`);--> statement-breakpoint
DROP INDEX `clip_policy`;--> statement-breakpoint
ALTER TABLE `jobs` ADD `released` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `jobs` ADD `caption_key` text;--> statement-breakpoint
UPDATE jobs SET released=1 WHERE status='cancelled' AND checkpoint IS NULL AND recovery=0;--> statement-breakpoint
CREATE UNIQUE INDEX `active_clip` ON `jobs` (`workspace_id`,`provider`,`fingerprint`,`dedup`) WHERE released=0;--> statement-breakpoint
CREATE UNIQUE INDEX `x_caption` ON `jobs` (`workspace_id`,`caption_key`) WHERE released=0 AND caption_key IS NOT NULL;--> statement-breakpoint
CREATE INDEX `upload_cleanup` ON `drafts` (`updated_at`) WHERE status IN ('uploading','aborted');