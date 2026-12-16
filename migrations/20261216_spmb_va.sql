-- Migration: Satu Virtual Account (VA) per siswa untuk seluruh pembayaran (SPMB + SPP)
-- - Pendaftar baru mendapat VA saat registrasi terkirim (prefix BSI + suffix aplikasi),
--   disimpan di spmb_student_applications.va_number.
-- - Saat promosi naik kelas, VA yang sama menjadi students.va_number (tanpa VA ganda).
-- - Siswa existing yang naik jenjang dengan tarik-data memakai VA lamanya (tidak dibuatkan baru).
-- Idempotent: aman dijalankan ulang.

SET @col_exists := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'spmb_student_applications' AND COLUMN_NAME = 'va_number');
SET @sql := IF(@col_exists = 0, 'ALTER TABLE `spmb_student_applications` ADD COLUMN `va_number` VARCHAR(32) DEFAULT NULL AFTER `source_student_id`', 'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
