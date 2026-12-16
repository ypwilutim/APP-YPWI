-- Migration: Dokumen kustom pendaftaran (JSON {key:{label,path}}) di luar 5 slot tetap.
-- Idempotent: aman dijalankan ulang.

SET @col_exists := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'spmb_student_applications' AND COLUMN_NAME = 'dokumen_lainnya');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE `spmb_student_applications` ADD COLUMN `dokumen_lainnya` TEXT DEFAULT NULL AFTER `source_student_id`', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
