-- Migration: Bukti pembayaran pendaftaran di aplikasi siswa SPMB
-- Alur baru: calon siswa wajib membayar biaya pendaftaran & mengunggah bukti
-- sebelum dapat melanjutkan pengisian formulir. Bendahara memverifikasi bukti
-- lewat halaman Keuangan (payment_status tetap diatur verifikasi bendahara).
-- Idempotent: aman dijalankan ulang.

SET @col_exists := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'spmb_student_applications' AND COLUMN_NAME = 'bukti_pembayaran_path');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE `spmb_student_applications` ADD COLUMN `bukti_pembayaran_path` VARCHAR(500) DEFAULT NULL AFTER `rapor_path`', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'spmb_student_applications' AND COLUMN_NAME = 'biaya_pendaftaran');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE `spmb_student_applications` ADD COLUMN `biaya_pendaftaran` DECIMAL(14,2) DEFAULT NULL AFTER `bukti_pembayaran_path`', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
