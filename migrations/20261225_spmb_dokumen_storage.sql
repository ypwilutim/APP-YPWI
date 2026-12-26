-- Migration: Add dokumen_storage (JSON) column to spmb_student_applications
-- Stores explicit storage metadata per document type:
-- { <doc_type>: { storage_provider: 'cloud'|'garage', bucket, object_key, url, mime_type, size, uploaded_at } }
-- Idempotent: safe to run multiple times

SET @col_exists := (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'spmb_student_applications'
    AND COLUMN_NAME = 'dokumen_storage');
SET @sql := IF(@col_exists = 0,
    'ALTER TABLE `spmb_student_applications` ADD COLUMN `dokumen_storage` JSON DEFAULT NULL AFTER `dokumen_lainnya`',
    'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Verify column exists
SELECT
    COLUMN_NAME,
    COLUMN_TYPE,
    IS_NULLABLE,
    COLUMN_DEFAULT
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'spmb_student_applications'
    AND COLUMN_NAME = 'dokumen_storage'
ORDER BY ORDINAL_POSITION;
