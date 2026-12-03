CREATE TABLE `cash_ups` (
	`id` bigint AUTO_INCREMENT PRIMARY KEY,
	`business_date` date NOT NULL,
	`opening_float` decimal(12,2) NOT NULL,
	`cash_sales` decimal(12,2) NOT NULL,
	`cash_refunds` decimal(12,2) NOT NULL,
	`expected_cash` decimal(12,2) NOT NULL,
	`counted_cash` decimal(12,2) NOT NULL,
	`difference` decimal(12,2) NOT NULL,
	`cash_sales_count` int NOT NULL DEFAULT 0,
	`notes` text,
	`closed_by` varchar(255) NOT NULL,
	`closed_at` datetime(3) NOT NULL DEFAULT (CURRENT_TIMESTAMP(3)),
	CONSTRAINT `business_date_unique` UNIQUE INDEX(`business_date`),
	CONSTRAINT `cash_ups_opening_float_check` CHECK(`cash_ups`.`opening_float` >= 0),
	CONSTRAINT `cash_ups_counted_cash_check` CHECK(`cash_ups`.`counted_cash` >= 0)
);
--> statement-breakpoint
CREATE TABLE `sale_return_items` (
	`id` bigint AUTO_INCREMENT PRIMARY KEY,
	`return_id` bigint NOT NULL,
	`sale_item_id` bigint NOT NULL,
	`product_id` bigint NOT NULL,
	`quantity` int NOT NULL,
	`refund_amount` decimal(12,2) NOT NULL,
	`unit_cost` decimal(12,2) NOT NULL DEFAULT (0),
	`restocked` boolean NOT NULL DEFAULT true,
	CONSTRAINT `sale_return_items_quantity_check` CHECK(`sale_return_items`.`quantity` > 0)
);
--> statement-breakpoint
CREATE TABLE `sale_returns` (
	`id` bigint AUTO_INCREMENT PRIMARY KEY,
	`sale_id` bigint NOT NULL,
	`refund_method` varchar(16) NOT NULL,
	`refund_amount` decimal(12,2) NOT NULL,
	`reason` text NOT NULL,
	`created_by` varchar(255) NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT (CURRENT_TIMESTAMP(3)),
	CONSTRAINT `sale_returns_refund_method_check` CHECK(`sale_returns`.`refund_method` IN ('cash', 'card')),
	CONSTRAINT `sale_returns_refund_amount_check` CHECK(`sale_returns`.`refund_amount` >= 0)
);
--> statement-breakpoint
CREATE INDEX `sale_return_items_return_id_idx` ON `sale_return_items` (`return_id`);--> statement-breakpoint
CREATE INDEX `sale_return_items_sale_item_id_idx` ON `sale_return_items` (`sale_item_id`);--> statement-breakpoint
CREATE INDEX `sale_returns_sale_id_idx` ON `sale_returns` (`sale_id`);--> statement-breakpoint
CREATE INDEX `sale_returns_created_at_idx` ON `sale_returns` (`created_at`);--> statement-breakpoint
ALTER TABLE `cash_ups` ADD CONSTRAINT `cash_ups_closed_by_user_id_fkey` FOREIGN KEY (`closed_by`) REFERENCES `user`(`id`);--> statement-breakpoint
ALTER TABLE `sale_return_items` ADD CONSTRAINT `sale_return_items_return_id_sale_returns_id_fkey` FOREIGN KEY (`return_id`) REFERENCES `sale_returns`(`id`) ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE `sale_return_items` ADD CONSTRAINT `sale_return_items_sale_item_id_sale_items_id_fkey` FOREIGN KEY (`sale_item_id`) REFERENCES `sale_items`(`id`);--> statement-breakpoint
ALTER TABLE `sale_return_items` ADD CONSTRAINT `sale_return_items_product_id_products_id_fkey` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`);--> statement-breakpoint
ALTER TABLE `sale_returns` ADD CONSTRAINT `sale_returns_sale_id_sales_id_fkey` FOREIGN KEY (`sale_id`) REFERENCES `sales`(`id`);--> statement-breakpoint
ALTER TABLE `sale_returns` ADD CONSTRAINT `sale_returns_created_by_user_id_fkey` FOREIGN KEY (`created_by`) REFERENCES `user`(`id`);