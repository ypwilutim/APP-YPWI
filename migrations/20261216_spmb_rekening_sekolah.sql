-- Migration: Nomor rekening sekolah untuk pembayaran pendaftaran SPMB
-- Ditampilkan (dan dapat disalin) pada langkah Pembayaran formulir pendaftaran.
-- Idempotent: aman dijalankan ulang.

SET @col_exists := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'spmb_settings' AND COLUMN_NAME = 'rekening_sekolah');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE `spmb_settings` ADD COLUMN `rekening_sekolah` VARCHAR(255) DEFAULT NULL AFTER `no_wa`', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
