-- Bills print on the 80 mm thermal roll. Shops still on the old default (9.5 x 5.5 in dot-matrix
-- form) are moved to it; the owner can pick another paper size again in Settings > Invoice template.
UPDATE `settings`
SET `invoice_template` = JSON_SET(`invoice_template`, '$.paperSize', 'thermal80')
WHERE JSON_VALID(`invoice_template`)
  AND JSON_UNQUOTE(JSON_EXTRACT(`invoice_template`, '$.paperSize')) = 'fanfold';
