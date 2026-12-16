-- Revert: kolom rekening_sekolah di spmb_settings (sumber rekening yang benar adalah tabel tenants:
-- bank_account_number / bank_account_name, fallback nomor_rekening). Kolom ini baru ditambahkan
-- dan seluruh nilainya NULL, aman untuk di-drop. Idempotent.

SET @col_exists := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'spmb_settings' AND COLUMN_NAME = 'rekening_sekolah');
SET @sql := IF(@col_exists > 0, 'ALTER TABLE `spmb_settings` DROP COLUMN `rekening_sekolah`', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
