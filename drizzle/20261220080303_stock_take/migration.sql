CREATE TABLE `stock_take_items` (
	`id` bigint AUTO_INCREMENT PRIMARY KEY,
	`stock_take_id` bigint NOT NULL,
	`product_id` bigint NOT NULL,
	`counted_qty` int NOT NULL,
	`expected_qty` int,
	`unit_cost` decimal(12,2),
	`updated_at` datetime(3) NOT NULL DEFAULT (CURRENT_TIMESTAMP(3)),
	CONSTRAINT `stock_take_items_take_product_unique` UNIQUE INDEX(`stock_take_id`,`product_id`),
	CONSTRAINT `stock_take_items_counted_check` CHECK(`stock_take_items`.`counted_qty` >= 0)
);
--> statement-breakpoint
CREATE TABLE `stock_takes` (
	`id` bigint AUTO_INCREMENT PRIMARY KEY,
	`status` varchar(16) NOT NULL DEFAULT 'open',
	`note` varchar(255),
	`created_by` varchar(255) NOT NULL,
	`completed_by` varchar(255),
	`created_at` datetime(3) NOT NULL DEFAULT (CURRENT_TIMESTAMP(3)),
	`completed_at` datetime(3),
	CONSTRAINT `stock_takes_status_check` CHECK(`stock_takes`.`status` IN ('open', 'completed', 'cancelled'))
);
--> statement-breakpoint
CREATE INDEX `stock_takes_status_idx` ON `stock_takes` (`status`);--> statement-breakpoint
ALTER TABLE `stock_take_items` ADD CONSTRAINT `stock_take_items_stock_take_id_stock_takes_id_fkey` FOREIGN KEY (`stock_take_id`) REFERENCES `stock_takes`(`id`) ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE `stock_take_items` ADD CONSTRAINT `stock_take_items_product_id_products_id_fkey` FOREIGN KEY (`product_id`) REFERENCES `products`(`id`);--> statement-breakpoint
ALTER TABLE `stock_takes` ADD CONSTRAINT `stock_takes_created_by_user_id_fkey` FOREIGN KEY (`created_by`) REFERENCES `user`(`id`);--> statement-breakpoint
ALTER TABLE `stock_takes` ADD CONSTRAINT `stock_takes_completed_by_user_id_fkey` FOREIGN KEY (`completed_by`) REFERENCES `user`(`id`);--> statement-breakpoint
ALTER TABLE `stock_movements` DROP CHECK `stock_movements_reason_check`;--> statement-breakpoint
ALTER TABLE `stock_movements` ADD CONSTRAINT `stock_movements_reason_check` CHECK (`stock_movements`.`reason` IN ('opening', 'sale', 'void', 'return', 'received', 'adjustment', 'supplier_return', 'stocktake'));
