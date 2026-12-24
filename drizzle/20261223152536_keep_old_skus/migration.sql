-- A product's internal barcode is its SKU. Besides generated '20' + 8 digit codes it may now
-- be a code kept from the shop's old system (imported), so labels already printed still scan.
ALTER TABLE `product_barcodes` DROP CHECK `product_barcodes_code_check`;--> statement-breakpoint
ALTER TABLE `product_barcodes` ADD CONSTRAINT `product_barcodes_code_check` CHECK (`product_barcodes`.`kind` <> 'internal' OR `product_barcodes`.`code` REGEXP '^[ -~]{1,64}$');
