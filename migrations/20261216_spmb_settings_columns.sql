-- Migration: Kolom spmb_settings untuk branding SPMB (logo/flyer/dokumen)
-- Hosting dengan tabel lama tidak memiliki kolom-kolom ini sehingga INSERT settings gagal
-- ("Unknown column 'logo_url'"). Di server.js sudah dicakup ensureColumn saat startup;
-- file ini untuk penerapan manual bila diperlukan. Idempotent.

SET @col_exists := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'spmb_settings' AND COLUMN_NAME = 'logo_url');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE `spmb_settings` ADD COLUMN `logo_url` TEXT DEFAULT NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'spmb_settings' AND COLUMN_NAME = 'flyer_url');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE `spmb_settings` ADD COLUMN `flyer_url` TEXT DEFAULT NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'spmb_settings' AND COLUMN_NAME = 'logo_file_id');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE `spmb_settings` ADD COLUMN `logo_file_id` VARCHAR(255) DEFAULT NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'spmb_settings' AND COLUMN_NAME = 'flyer_file_id');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE `spmb_settings` ADD COLUMN `flyer_file_id` VARCHAR(255) DEFAULT NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'spmb_settings' AND COLUMN_NAME = 'school_name');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE `spmb_settings` ADD COLUMN `school_name` VARCHAR(255) DEFAULT NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'spmb_settings' AND COLUMN_NAME = 'school_tagline');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE `spmb_settings` ADD COLUMN `school_tagline` VARCHAR(255) DEFAULT NULL', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'spmb_settings' AND COLUMN_NAME = 'primary_color');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE `spmb_settings` ADD COLUMN `primary_color` VARCHAR(7) DEFAULT ''#066e3a''', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'spmb_settings' AND COLUMN_NAME = 'accent_color');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE `spmb_settings` ADD COLUMN `accent_color` VARCHAR(7) DEFAULT ''#f59e0b''', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
