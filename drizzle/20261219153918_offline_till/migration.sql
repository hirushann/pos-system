CREATE TABLE `offline_sale_flags` (
	`id` bigint AUTO_INCREMENT PRIMARY KEY,
	`sale_id` bigint NOT NULL,
	`kind` varchar(32) NOT NULL,
	`detail` text NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT (CURRENT_TIMESTAMP(3)),
	`resolved_at` datetime(3),
	`resolved_by` varchar(255),
	CONSTRAINT `offline_sale_flags_kind_check` CHECK(`offline_sale_flags`.`kind` IN ('stock_negative', 'over_credit_limit', 'price_differs', 'product_inactive', 'discount_over_limit', 'printed_number_differs'))
);
--> statement-breakpoint
CREATE TABLE `tills` (
	`id` bigint AUTO_INCREMENT PRIMARY KEY,
	`code` varchar(16) NOT NULL,
	`name` varchar(100) NOT NULL,
	`last_offline_seq` int NOT NULL DEFAULT 0,
	`last_seen_at` datetime(3),
	`created_by` varchar(255),
	`created_at` datetime(3) NOT NULL DEFAULT (CURRENT_TIMESTAMP(3)),
	CONSTRAINT `code_unique` UNIQUE INDEX(`code`)
);
--> statement-breakpoint
ALTER TABLE `products` DROP CHECK `products_stock_qty_check`;--> statement-breakpoint
ALTER TABLE `stock_movements` DROP CHECK `stock_movements_qty_after_check`;--> statement-breakpoint
ALTER TABLE `sales` ADD `offline` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `sales` ADD `till_id` bigint;--> statement-breakpoint
ALTER TABLE `sales` ADD `synced_at` datetime(3);--> statement-breakpoint
ALTER TABLE `sales` ADD `synced_by` varchar(255);--> statement-breakpoint
CREATE INDEX `offline_sale_flags_sale_idx` ON `offline_sale_flags` (`sale_id`);--> statement-breakpoint
CREATE INDEX `offline_sale_flags_resolved_idx` ON `offline_sale_flags` (`resolved_at`);--> statement-breakpoint
CREATE INDEX `sales_till_id_idx` ON `sales` (`till_id`);--> statement-breakpoint
ALTER TABLE `offline_sale_flags` ADD CONSTRAINT `offline_sale_flags_sale_id_sales_id_fkey` FOREIGN KEY (`sale_id`) REFERENCES `sales`(`id`) ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE `offline_sale_flags` ADD CONSTRAINT `offline_sale_flags_resolved_by_user_id_fkey` FOREIGN KEY (`resolved_by`) REFERENCES `user`(`id`);--> statement-breakpoint
ALTER TABLE `sales` ADD CONSTRAINT `sales_till_id_tills_id_fkey` FOREIGN KEY (`till_id`) REFERENCES `tills`(`id`);--> statement-breakpoint
ALTER TABLE `sales` ADD CONSTRAINT `sales_synced_by_user_id_fkey` FOREIGN KEY (`synced_by`) REFERENCES `user`(`id`);--> statement-breakpoint
ALTER TABLE `tills` ADD CONSTRAINT `tills_created_by_user_id_fkey` FOREIGN KEY (`created_by`) REFERENCES `user`(`id`);