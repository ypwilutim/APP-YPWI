-- Migration: Kolom tahun_ajaran pada spmb_waves
-- Mendukung banyak paket gelombang lintas tahun ajaran (persiapan TA berikutnya)
-- tanpa menghapus data; visibilitas publik diatur kolom is_active yang sudah ada.
-- Idempotent: aman dijalankan ulang.

SET @col_exists := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'spmb_waves' AND COLUMN_NAME = 'tahun_ajaran');
SET @sql := IF(@col_exists = 0,
  'ALTER TABLE `spmb_waves` ADD COLUMN `tahun_ajaran` VARCHAR(20) DEFAULT NULL COMMENT ''cth: 2027/2028'' AFTER `wave_name`',
  'SELECT 1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
