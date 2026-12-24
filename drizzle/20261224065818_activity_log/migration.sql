CREATE TABLE `activity_log` (
	`id` bigint AUTO_INCREMENT PRIMARY KEY,
	`created_at` datetime(3) NOT NULL DEFAULT (CURRENT_TIMESTAMP(3)),
	`user_id` varchar(255),
	`user_name` varchar(255),
	`user_role` varchar(32),
	`action` varchar(64) NOT NULL,
	`area` varchar(32) NOT NULL,
	`entity_id` varchar(64),
	`summary` varchar(500) NOT NULL,
	`changes` json,
	`ip` varchar(64)
);
--> statement-breakpoint
ALTER TABLE `user` ADD `is_super_admin` boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX `activity_log_created_at_idx` ON `activity_log` (`created_at`);--> statement-breakpoint
CREATE INDEX `activity_log_user_idx` ON `activity_log` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `activity_log_area_idx` ON `activity_log` (`area`,`created_at`);--> statement-breakpoint
CREATE INDEX `activity_log_entity_idx` ON `activity_log` (`area`,`entity_id`);