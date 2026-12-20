CREATE TABLE `offline_rejected_bills` (
	`id` bigint AUTO_INCREMENT PRIMARY KEY,
	`client_sale_id` varchar(64) NOT NULL,
	`receipt_number` varchar(32),
	`till_code` varchar(16),
	`billed_at` datetime(3),
	`total` varchar(32),
	`payment_method` varchar(16),
	`customer_name` varchar(255),
	`cashier_name` varchar(255),
	`error` text NOT NULL,
	`payload` json NOT NULL,
	`sent_by` varchar(255),
	`created_at` datetime(3) NOT NULL DEFAULT (CURRENT_TIMESTAMP(3)),
	`resolved_at` datetime(3),
	`resolved_by` varchar(255),
	CONSTRAINT `client_sale_id_unique` UNIQUE INDEX(`client_sale_id`),
	CONSTRAINT `offline_rejected_bills_sent_by_user_id_fkey` FOREIGN KEY (`sent_by`) REFERENCES `user`(`id`),
	CONSTRAINT `offline_rejected_bills_resolved_by_user_id_fkey` FOREIGN KEY (`resolved_by`) REFERENCES `user`(`id`)
);
--> statement-breakpoint
CREATE INDEX `offline_rejected_bills_resolved_idx` ON `offline_rejected_bills` (`resolved_at`);
--> statement-breakpoint
ALTER TABLE `offline_sale_flags` DROP CHECK `offline_sale_flags_kind_check`;--> statement-breakpoint
ALTER TABLE `offline_sale_flags` ADD CONSTRAINT `offline_sale_flags_kind_check` CHECK (`offline_sale_flags`.`kind` IN ('stock_negative', 'over_credit_limit', 'price_differs', 'product_inactive', 'discount_over_limit', 'printed_number_differs', 'cashier_changed', 'price_level', 'bill_time'));
