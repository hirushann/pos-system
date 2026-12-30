ALTER TABLE `customer_payments` ADD `sale_id` bigint;--> statement-breakpoint
CREATE INDEX `customer_payments_sale_idx` ON `customer_payments` (`sale_id`);--> statement-breakpoint
ALTER TABLE `customer_payments` ADD CONSTRAINT `customer_payments_sale_id_sales_id_fkey` FOREIGN KEY (`sale_id`) REFERENCES `sales`(`id`) ON DELETE SET NULL;