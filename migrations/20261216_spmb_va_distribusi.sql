-- Migration: Distribusi VA SPMB ke orang tua
-- VA pendaftar terbit saat registrasi tetapi TIDAK dibagikan ke orang tua sampai
-- bendahara mengekspornya ke BSI lalu membagikannya (va_distributed_at terisi).
-- Sebelum itu VA disembunyikan dari semua API orang tua/publik.
-- Idempotent: aman dijalankan ulang.

SET @col_exists := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'spmb_student_applications' AND COLUMN_NAME = 'va_distributed_at');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE `spmb_student_applications` ADD COLUMN `va_distributed_at` DATETIME DEFAULT NULL AFTER `va_number`', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
