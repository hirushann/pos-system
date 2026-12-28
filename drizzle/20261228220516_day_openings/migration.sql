CREATE TABLE `day_openings` (
	`id` bigint AUTO_INCREMENT PRIMARY KEY,
	`business_date` date NOT NULL,
	`opening_float` decimal(12,2) NOT NULL,
	`opened_by` varchar(255) NOT NULL,
	`opened_at` datetime(3) NOT NULL DEFAULT (CURRENT_TIMESTAMP(3)),
	CONSTRAINT `business_date_unique` UNIQUE INDEX(`business_date`),
	CONSTRAINT `day_openings_opened_by_user_id_fkey` FOREIGN KEY (`opened_by`) REFERENCES `user`(`id`),
	CONSTRAINT `day_openings_opening_float_check` CHECK(`day_openings`.`opening_float` >= 0)
);
