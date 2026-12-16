-- Migration: Konfigurasi dokumen persyaratan pendaftaran SPMB (per tenant/sekolah)
-- JSON array: [{"key":"foto","label":"Foto Siswa","required":true}, ...]
-- Default bila kosong: foto/kk/ijazah wajib; akta/rapor opsional (perilaku lama).
-- Idempotent: aman dijalankan ulang.

SET @col_exists := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'spmb_settings' AND COLUMN_NAME = 'dokumen_persyaratan');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE `spmb_settings` ADD COLUMN `dokumen_persyaratan` TEXT DEFAULT NULL AFTER `no_wa`', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
