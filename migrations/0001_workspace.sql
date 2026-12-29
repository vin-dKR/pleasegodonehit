CREATE TABLE `batches` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`request_key` text NOT NULL,
	`digest` text NOT NULL,
	`draft_id` text NOT NULL,
	`revision` integer NOT NULL,
	`snapshot` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`draft_id`) REFERENCES `drafts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idempotency` ON `batches` (`workspace_id`,`request_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `confirmed_revision` ON `batches` (`draft_id`,`revision`);--> statement-breakpoint
CREATE TABLE `destinations` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`provider` text NOT NULL,
	`external_id` text NOT NULL,
	`grant_id` text,
	`handle` text NOT NULL,
	`avatar` text,
	`details` text,
	`group_name` text DEFAULT '' NOT NULL,
	`status` text NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`grant_id`) REFERENCES `grants`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `destination_identity` ON `destinations` (`workspace_id`,`provider`,`external_id`);--> statement-breakpoint
CREATE INDEX `grant_destinations` ON `destinations` (`grant_id`);--> statement-breakpoint
CREATE TABLE `drafts` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`object_key` text NOT NULL,
	`upload_id` text,
	`name` text NOT NULL,
	`bytes` integer NOT NULL,
	`status` text NOT NULL,
	`media` text,
	`fingerprint` text,
	`revision` integer DEFAULT 1 NOT NULL,
	`content` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `drafts_object_key_unique` ON `drafts` (`object_key`);--> statement-breakpoint
CREATE INDEX `library` ON `drafts` (`workspace_id`,`created_at`,`id`);--> statement-breakpoint
CREATE TABLE `grants` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`provider` text NOT NULL,
	`secret` text NOT NULL,
	`refreshing` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`batch_id` text NOT NULL,
	`destination` text NOT NULL,
	`provider` text NOT NULL,
	`fingerprint` text NOT NULL,
	`dedup` text NOT NULL,
	`status` text NOT NULL,
	`scheduled_at` integer NOT NULL,
	`deadline` integer,
	`defer` integer NOT NULL,
	`due` integer NOT NULL,
	`sent` integer DEFAULT 0 NOT NULL,
	`lease` text,
	`lease_until` integer DEFAULT 0 NOT NULL,
	`checkpoint` text,
	`recovery` integer DEFAULT 0 NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`steps` integer DEFAULT 0 NOT NULL,
	`message` text,
	`provider_id` text,
	`url` text,
	`retryable` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`batch_id`) REFERENCES `batches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`destination`) REFERENCES `destinations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `batch_destination` ON `jobs` (`batch_id`,`destination`);--> statement-breakpoint
CREATE UNIQUE INDEX `clip_policy` ON `jobs` (`workspace_id`,`provider`,`fingerprint`,`dedup`) WHERE status != 'cancelled';--> statement-breakpoint
CREATE INDEX `outbox` ON `jobs` (`status`,`due`,`sent`);--> statement-breakpoint
CREATE INDEX `account_order` ON `jobs` (`destination`,`scheduled_at`,`status`);--> statement-breakpoint
CREATE INDEX `workspace_jobs` ON `jobs` (`workspace_id`,`created_at`,`id`);--> statement-breakpoint
CREATE TABLE `upload_quota` (
	`id` text PRIMARY KEY NOT NULL,
	`used` integer NOT NULL,
	`reset` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`sealed` text NOT NULL,
	`expires` integer NOT NULL,
	`refreshing` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `oauth_states` (
	`id` text PRIMARY KEY NOT NULL,
	`session` text NOT NULL,
	`provider` text NOT NULL,
	`verifier` text NOT NULL,
	`draft` text,
	`expires` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `workspaces` (
	`id` text PRIMARY KEY NOT NULL,
	`workos_id` text NOT NULL,
	`theme` text DEFAULT 'dark' NOT NULL,
	`created_at` integer NOT NULL,
	`deleting` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `workspaces_workos_id_unique` ON `workspaces` (`workos_id`);