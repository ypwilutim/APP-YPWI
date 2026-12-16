-- Migration: Add WhatsApp group invite link to SPMB settings
-- This link will be displayed on the registration success page

SET @col_exists := (SELECT COUNT(*) FROM information_schema.COLUMNS 
    WHERE TABLE_SCHEMA = DATABASE() 
    AND TABLE_NAME = 'spmb_settings' 
    AND COLUMN_NAME = 'whatsapp_group_link');

SET @sql := IF(@col_exists = 0, 
    'ALTER TABLE `spmb_settings` ADD COLUMN `whatsapp_group_link` TEXT DEFAULT NULL AFTER `flyer_file_id`', 
    'SELECT "Column whatsapp_group_link already exists" as message');

PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Verify
SELECT COLUMN_NAME, DATA_TYPE, IS_NULLABLE, COLUMN_DEFAULT 
FROM information_schema.COLUMNS 
WHERE TABLE_SCHEMA = DATABASE() 
AND TABLE_NAME = 'spmb_settings' 
AND COLUMN_NAME = 'whatsapp_group_link';
