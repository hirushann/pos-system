ALTER TABLE `sales` ADD `client_sale_id` varchar(36);--> statement-breakpoint
CREATE UNIQUE INDEX `client_sale_id_unique` ON `sales` (`client_sale_id`);