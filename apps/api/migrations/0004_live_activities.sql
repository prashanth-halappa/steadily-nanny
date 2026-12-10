CREATE TABLE `live_activity_shift_states` (
	`shift_id` text NOT NULL,
	`apns_env` text NOT NULL,
	`audience` text NOT NULL,
	`channel_id` text,
	`last_phase` text NOT NULL,
	`last_props` text NOT NULL,
	`last_sent_at` text NOT NULL,
	`ended_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	PRIMARY KEY(`shift_id`, `apns_env`, `audience`)
);
--> statement-breakpoint
CREATE INDEX `live_activity_shift_states_ended_idx` ON `live_activity_shift_states` (`ended_at`);--> statement-breakpoint
CREATE TABLE `live_activity_start_tokens` (
	`user_id` text NOT NULL,
	`device_id` text NOT NULL,
	`token` text NOT NULL,
	`apns_env` text NOT NULL,
	`ios_version` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	PRIMARY KEY(`user_id`, `device_id`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `live_activity_start_tokens_token_idx` ON `live_activity_start_tokens` (`token`);--> statement-breakpoint
CREATE TABLE `live_activity_starts` (
	`shift_id` text NOT NULL,
	`user_id` text NOT NULL,
	`device_id` text NOT NULL,
	`audience` text NOT NULL,
	`apns_env` text NOT NULL,
	`started_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	PRIMARY KEY(`shift_id`, `user_id`, `device_id`)
);
--> statement-breakpoint
CREATE TABLE `live_activity_update_tokens` (
	`shift_id` text NOT NULL,
	`device_id` text NOT NULL,
	`user_id` text NOT NULL,
	`token` text NOT NULL,
	`apns_env` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	PRIMARY KEY(`shift_id`, `device_id`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
