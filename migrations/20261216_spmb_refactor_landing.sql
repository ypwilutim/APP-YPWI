-- Migration: Refactor landing SPMB bertingkat (Tahun Ajaran -> Gelombang -> Detail)
-- 1. Tabel baru spmb_tahun_ajaran (hanya 1 aktif per tenant, ditegakkan di aplikasi)
-- 2. Kolom detail per gelombang: biaya_pendaftaran, rincian_biaya (PRIVAT, tidak tampil di publik),
--    persyaratan, jadwal_kegiatan, contact_person, tahun_ajaran_id
-- 3. spmb_programs.wave_id: program unggulan terikat gelombang (NULL = global/lama)
-- Idempotent: aman dijalankan ulang.

CREATE TABLE IF NOT EXISTS `spmb_tahun_ajaran` (
  `id` INT AUTO_INCREMENT PRIMARY KEY,
  `tenant_id` VARCHAR(50) NOT NULL,
  `tahun_ajaran` VARCHAR(20) NOT NULL,
  `is_active` TINYINT(1) DEFAULT 0,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY `idx_spmb_ta_tenant` (`tenant_id`),
  KEY `idx_spmb_ta_tenant_active` (`tenant_id`, `is_active`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'spmb_waves' AND COLUMN_NAME = 'tahun_ajaran_id');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE `spmb_waves` ADD COLUMN `tahun_ajaran_id` INT DEFAULT NULL AFTER `tahun_ajaran`', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'spmb_waves' AND COLUMN_NAME = 'biaya_pendaftaran');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE `spmb_waves` ADD COLUMN `biaya_pendaftaran` DECIMAL(14,2) DEFAULT NULL AFTER `max_participants`', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'spmb_waves' AND COLUMN_NAME = 'rincian_biaya');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE `spmb_waves` ADD COLUMN `rincian_biaya` TEXT DEFAULT NULL AFTER `biaya_pendaftaran`', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'spmb_waves' AND COLUMN_NAME = 'persyaratan');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE `spmb_waves` ADD COLUMN `persyaratan` TEXT DEFAULT NULL AFTER `rincian_biaya`', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'spmb_waves' AND COLUMN_NAME = 'jadwal_kegiatan');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE `spmb_waves` ADD COLUMN `jadwal_kegiatan` TEXT DEFAULT NULL AFTER `persyaratan`', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'spmb_waves' AND COLUMN_NAME = 'contact_person');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE `spmb_waves` ADD COLUMN `contact_person` VARCHAR(255) DEFAULT NULL AFTER `jadwal_kegiatan`', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'spmb_programs' AND COLUMN_NAME = 'wave_id');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE `spmb_programs` ADD COLUMN `wave_id` INT DEFAULT NULL AFTER `tenant_id`', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
