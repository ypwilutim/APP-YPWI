-- Migration: Add missing columns to spmb_student_applications table
-- Adds 7 columns for payment proof, registration fee, source student reference,
-- custom documents, VA number, VA distribution timestamp, and attendance schedule
-- Idempotent: safe to run multiple times

-- 1. bukti_pembayaran_path - Path to payment proof upload
SET @col_exists := (SELECT COUNT(*) FROM information_schema.COLUMNS 
    WHERE TABLE_SCHEMA = DATABASE() 
    AND TABLE_NAME = 'spmb_student_applications' 
    AND COLUMN_NAME = 'bukti_pembayaran_path');
SET @sql := IF(@col_exists = 0, 
    'ALTER TABLE `spmb_student_applications` ADD COLUMN `bukti_pembayaran_path` VARCHAR(500) DEFAULT NULL AFTER `rapor_path`', 
    'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 2. biaya_pendaftaran - Registration fee amount
SET @col_exists := (SELECT COUNT(*) FROM information_schema.COLUMNS 
    WHERE TABLE_SCHEMA = DATABASE() 
    AND TABLE_NAME = 'spmb_student_applications' 
    AND COLUMN_NAME = 'biaya_pendaftaran');
SET @sql := IF(@col_exists = 0, 
    'ALTER TABLE `spmb_student_applications` ADD COLUMN `biaya_pendaftaran` DECIMAL(14,2) DEFAULT NULL AFTER `bukti_pembayaran_path`', 
    'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 3. source_student_id - Reference to existing student (NIK match)
SET @col_exists := (SELECT COUNT(*) FROM information_schema.COLUMNS 
    WHERE TABLE_SCHEMA = DATABASE() 
    AND TABLE_NAME = 'spmb_student_applications' 
    AND COLUMN_NAME = 'source_student_id');
SET @sql := IF(@col_exists = 0, 
    'ALTER TABLE `spmb_student_applications` ADD COLUMN `source_student_id` INT DEFAULT NULL AFTER `student_id`', 
    'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 4. dokumen_lainnya - Custom documents JSON {key:{label,path}}
SET @col_exists := (SELECT COUNT(*) FROM information_schema.COLUMNS 
    WHERE TABLE_SCHEMA = DATABASE() 
    AND TABLE_NAME = 'spmb_student_applications' 
    AND COLUMN_NAME = 'dokumen_lainnya');
SET @sql := IF(@col_exists = 0, 
    'ALTER TABLE `spmb_student_applications` ADD COLUMN `dokumen_lainnya` TEXT DEFAULT NULL AFTER `source_student_id`', 
    'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 5. va_number - Virtual Account number (prefix BSI + suffix aplikasi)
SET @col_exists := (SELECT COUNT(*) FROM information_schema.COLUMNS 
    WHERE TABLE_SCHEMA = DATABASE() 
    AND TABLE_NAME = 'spmb_student_applications' 
    AND COLUMN_NAME = 'va_number');
SET @sql := IF(@col_exists = 0, 
    'ALTER TABLE `spmb_student_applications` ADD COLUMN `va_number` VARCHAR(32) DEFAULT NULL AFTER `source_student_id`', 
    'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 6. va_distributed_at - Timestamp when VA was distributed to parent
SET @col_exists := (SELECT COUNT(*) FROM information_schema.COLUMNS 
    WHERE TABLE_SCHEMA = DATABASE() 
    AND TABLE_NAME = 'spmb_student_applications' 
    AND COLUMN_NAME = 'va_distributed_at');
SET @sql := IF(@col_exists = 0, 
    'ALTER TABLE `spmb_student_applications` ADD COLUMN `va_distributed_at` DATETIME DEFAULT NULL AFTER `va_number`', 
    'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 7. jadwal_kehadiran - Attendance schedule JSON map {"YYYY-MM-DD|Event": "timestamp", ...}
SET @col_exists := (SELECT COUNT(*) FROM information_schema.COLUMNS 
    WHERE TABLE_SCHEMA = DATABASE() 
    AND TABLE_NAME = 'spmb_student_applications' 
    AND COLUMN_NAME = 'jadwal_kehadiran');
SET @sql := IF(@col_exists = 0, 
    'ALTER TABLE `spmb_student_applications` ADD COLUMN `jadwal_kehadiran` TEXT DEFAULT NULL AFTER `va_distributed_at`', 
    'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Verify all columns exist
SELECT 
    COLUMN_NAME,
    COLUMN_TYPE,
    IS_NULLABLE,
    COLUMN_DEFAULT
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'spmb_student_applications'
    AND COLUMN_NAME IN (
        'bukti_pembayaran_path',
        'biaya_pendaftaran',
        'source_student_id',
        'dokumen_lainnya',
        'va_number',
        'va_distributed_at',
        'jadwal_kehadiran'
    )
ORDER BY ORDINAL_POSITION;