-- Migration: Pencocokan NIK lintas jenjang untuk SPMB
-- 1. students.nik: NIK siswa untuk pencocokan saat registrasi jenjang berikutnya
--    (diisi dari aplikasi saat siswa dibuat melalui promosi naik kelas SPMB, ke depan).
-- 2. spmb_student_applications.source_student_id: referensi siswa asal bila pendaftar
--    menarik data dari NIK yang cocok (tanpa menimpa diam-diam).
-- Idempotent: aman dijalankan ulang.

SET @col_exists := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'students' AND COLUMN_NAME = 'nik');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE `students` ADD COLUMN `nik` VARCHAR(20) DEFAULT NULL AFTER `nisn`', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col_exists := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'spmb_student_applications' AND COLUMN_NAME = 'source_student_id');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE `spmb_student_applications` ADD COLUMN `source_student_id` INT DEFAULT NULL AFTER `student_id`', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
