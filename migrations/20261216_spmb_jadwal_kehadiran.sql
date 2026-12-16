-- Migration: Kehadiran peserta pada Jadwal Kegiatan SPMB per pendaftar
-- JSON map: {"YYYY-MM-DD|Nama Kegiatan": "2026-12-16T10:00:00.000Z", ...}
-- Diisi admin/verifikator dari Daftar Pendaftar; terbaca orang tua di portal.
-- Idempotent: aman dijalankan ulang.

SET @col_exists := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'spmb_student_applications' AND COLUMN_NAME = 'jadwal_kehadiran');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE `spmb_student_applications` ADD COLUMN `jadwal_kehadiran` TEXT DEFAULT NULL AFTER `va_distributed_at`', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
