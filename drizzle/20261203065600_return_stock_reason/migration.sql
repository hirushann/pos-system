ALTER TABLE `stock_movements` DROP CHECK `stock_movements_reason_check`;--> statement-breakpoint
ALTER TABLE `stock_movements` ADD CONSTRAINT `stock_movements_reason_check` CHECK (`stock_movements`.`reason` IN ('opening', 'sale', 'void', 'return', 'received', 'adjustment', 'supplier_return'));
