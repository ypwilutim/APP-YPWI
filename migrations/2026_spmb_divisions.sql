-- Migration: SPMB Committee Divisions & Payment Status Update
-- Creates pivot table for multi-divisi support and updates payment_status enum

-- 1. Create pivot table for committee divisions (multi-divisi support)
CREATE TABLE IF NOT EXISTS spmb_committee_divisions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  committee_id INT NOT NULL,
  division ENUM('ketua', 'media', 'bendahara', 'verifikator') NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uk_committee_division (committee_id, division),
  FOREIGN KEY (committee_id) REFERENCES spmb_committees(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Migrate existing spmb_committees.spmb_role to divisions
-- Mapping: 'ketua'/'pimpinan'/'kepala' → 'ketua', 'media' → 'media', 'bendahara'/'bendahara spmb' → 'bendahara', 'verifikator'/'verifier' → 'verifikator'
INSERT IGNORE INTO spmb_committee_divisions (committee_id, division)
SELECT id, 
  CASE 
    WHEN LOWER(spmb_role) IN ('ketua','pimpinan','kepala','kepalasekolah','pimpinan pondok') THEN 'ketua'
    WHEN LOWER(spmb_role) LIKE '%media%' THEN 'media'
    WHEN LOWER(spmb_role) IN ('bendahara','bendahara spmb','bendahara spmb pusat','bendahara spmb sekolah') THEN 'bendahara'
    WHEN LOWER(spmb_role) LIKE '%verifikator%' OR LOWER(spmb_role) LIKE '%verifier%' THEN 'verifikator'
    ELSE 'verifikator'
  END
FROM spmb_committees 
WHERE is_active = 1 AND spmb_role IS NOT NULL AND spmb_role != '';

-- 3. Update payment_status enum to add 'partial' and 'verified' statuses
ALTER TABLE spmb_student_applications 
MODIFY COLUMN payment_status ENUM('unpaid', 'partial', 'verified', 'paid') DEFAULT 'unpaid';