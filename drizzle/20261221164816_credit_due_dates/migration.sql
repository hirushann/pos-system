ALTER TABLE `customers` ADD `credit_days` int DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE `sales` ADD `due_date` date;--> statement-breakpoint
-- Credit bills made before due dates existed: due 30 days after the bill (Sri Lanka date)
UPDATE `sales`
SET `due_date` = DATE_ADD(DATE(CONVERT_TZ(`created_at`, '+00:00', '+05:30')), INTERVAL 30 DAY)
WHERE `payment_method` = 'credit';--> statement-breakpoint
CREATE INDEX `sales_due_date_idx` ON `sales` (`due_date`);--> statement-breakpoint
ALTER TABLE `customers` ADD CONSTRAINT `customers_credit_days_check` CHECK (`customers`.`credit_days` BETWEEN 0 AND 365);--> statement-breakpoint
ALTER TABLE `sales` ADD CONSTRAINT `sales_due_date_check` CHECK (`sales`.`payment_method` = 'credit' OR `sales`.`due_date` IS NULL);