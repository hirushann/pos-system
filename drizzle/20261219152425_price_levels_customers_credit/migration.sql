CREATE TABLE `customer_payments` (
	`id` bigint AUTO_INCREMENT PRIMARY KEY,
	`customer_id` bigint NOT NULL,
	`amount` decimal(12,2) NOT NULL,
	`method` varchar(16) NOT NULL,
	`reference` varchar(255),
	`note` text,
	`received_by` varchar(255) NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT (CURRENT_TIMESTAMP(3)),
	CONSTRAINT `customer_payments_amount_check` CHECK(`customer_payments`.`amount` > 0),
	CONSTRAINT `customer_payments_method_check` CHECK(`customer_payments`.`method` IN ('cash', 'card', 'cheque', 'bank_transfer'))
);
--> statement-breakpoint
CREATE TABLE `customers` (
	`id` bigint AUTO_INCREMENT PRIMARY KEY,
	`name` varchar(255) NOT NULL,
	`phone` varchar(30),
	`price_level` varchar(16) NOT NULL DEFAULT 'retail',
	`credit_limit` decimal(12,2),
	`address` varchar(255),
	`notes` text,
	`is_active` boolean NOT NULL DEFAULT true,
	`created_at` datetime(3) NOT NULL DEFAULT (CURRENT_TIMESTAMP(3)),
	`updated_at` datetime(3) NOT NULL DEFAULT (CURRENT_TIMESTAMP(3)),
	CONSTRAINT `customers_price_level_check` CHECK(`customers`.`price_level` IN ('retail', 'garage', 'wholesale')),
	CONSTRAINT `customers_credit_limit_check` CHECK(`customers`.`credit_limit` IS NULL OR `customers`.`credit_limit` >= 0)
);
--> statement-breakpoint
ALTER TABLE `cash_ups` ADD `cash_received` decimal(12,2) DEFAULT (0.00) NOT NULL;--> statement-breakpoint
ALTER TABLE `products` ADD `garage_price` decimal(10,2);--> statement-breakpoint
ALTER TABLE `products` ADD `wholesale_price` decimal(10,2);--> statement-breakpoint
ALTER TABLE `sales` ADD `customer_id` bigint;--> statement-breakpoint
ALTER TABLE `sales` ADD `price_level` varchar(16) DEFAULT 'retail' NOT NULL;--> statement-breakpoint
ALTER TABLE `settings` ADD `garage_discount_pct` decimal(5,2) DEFAULT (0.00) NOT NULL;--> statement-breakpoint
ALTER TABLE `settings` ADD `wholesale_discount_pct` decimal(5,2) DEFAULT (0.00) NOT NULL;--> statement-breakpoint
CREATE INDEX `customer_payments_customer_idx` ON `customer_payments` (`customer_id`);--> statement-breakpoint
CREATE INDEX `customer_payments_created_at_idx` ON `customer_payments` (`created_at`);--> statement-breakpoint
CREATE INDEX `customers_name_idx` ON `customers` (`name`);--> statement-breakpoint
CREATE INDEX `customers_phone_idx` ON `customers` (`phone`);--> statement-breakpoint
CREATE INDEX `sales_customer_id_idx` ON `sales` (`customer_id`);--> statement-breakpoint
ALTER TABLE `customer_payments` ADD CONSTRAINT `customer_payments_customer_id_customers_id_fkey` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`);--> statement-breakpoint
ALTER TABLE `customer_payments` ADD CONSTRAINT `customer_payments_received_by_user_id_fkey` FOREIGN KEY (`received_by`) REFERENCES `user`(`id`);--> statement-breakpoint
ALTER TABLE `sales` ADD CONSTRAINT `sales_customer_id_customers_id_fkey` FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`);--> statement-breakpoint
ALTER TABLE `products` ADD CONSTRAINT `products_level_prices_check` CHECK ((`products`.`garage_price` IS NULL OR `products`.`garage_price` >= 0) AND (`products`.`wholesale_price` IS NULL OR `products`.`wholesale_price` >= 0));--> statement-breakpoint
ALTER TABLE `sales` ADD CONSTRAINT `sales_price_level_check` CHECK (`sales`.`price_level` IN ('retail', 'garage', 'wholesale'));--> statement-breakpoint
ALTER TABLE `sales` ADD CONSTRAINT `sales_credit_customer_check` CHECK (`sales`.`payment_method` <> 'credit' OR `sales`.`customer_id` IS NOT NULL);--> statement-breakpoint
ALTER TABLE `settings` ADD CONSTRAINT `settings_level_discount_pct_check` CHECK (`settings`.`garage_discount_pct` BETWEEN 0 AND 100 AND `settings`.`wholesale_discount_pct` BETWEEN 0 AND 100);--> statement-breakpoint
ALTER TABLE `sales` DROP CHECK `sales_payment_method_check`;--> statement-breakpoint
ALTER TABLE `sales` ADD CONSTRAINT `sales_payment_method_check` CHECK (`sales`.`payment_method` IN ('cash', 'card', 'cheque', 'credit'));--> statement-breakpoint
ALTER TABLE `sale_returns` DROP CHECK `sale_returns_refund_method_check`;--> statement-breakpoint
ALTER TABLE `sale_returns` ADD CONSTRAINT `sale_returns_refund_method_check` CHECK (`sale_returns`.`refund_method` IN ('cash', 'card', 'credit'));
