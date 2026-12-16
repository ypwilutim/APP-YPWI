# SPMB Public Landing Page & Virtual Account Redesign Plan

## Overview
Redesign SPMB public landing page flow with admin-controlled registration periods, mandatory form fee payment before registration, BSI Virtual Account generation, parent dashboard, and bendahara VA export functionality.

---

## Requirements Summary

### 1. Admin-Managed Public Landing Page (`spmb-landing-manager.html`)
- Admin inputs:
  - Registration period (start date - end date), can add multiple waves
  - Academic year (TA) for registration
  - Featured programs (program unggulan)
  - Other info (FAQs, stats, etc.)
- **Single Active Wave Control**: Only ONE wave can be open at a time
  - Admin has "Open" / "Close" buttons per wave
  - If Wave 1 for TA 2027/2028 is open → other waves automatically closed
  - When opening a wave, others auto-close

### 2. Registration Flow Changes (`spmb-public.html` → `spmb-student-apply.html`)
**Current Flow**: Student fills form → submits → verifikator verifies → bendahara confirms payment
**New Flow**:
1. **Public Page** (`spmb-public.html`):
   - Shows active wave info (if any)
   - Shows school bank account info (from `tenants.bank_account_number`, `bank_account_name`)
   - Button "Bayar Formulir & Daftar" → redirects to payment instruction page
2. **Payment Instruction Page** (NEW):
   - Shows school bank account details
   - Instructions: "Transfer biaya formulir ke rekening di atas"
   - Input: "Nomor Referensi Transfer" (manual input by parent)
   - Button "Sudah Transfer, Lanjut Daftar" → validates ref number → redirects to registration form
3. **Registration Form** (`spmb-student-apply.html`):
   - Only accessible after valid payment reference
   - 3-step wizard (Data Diri → Orang Tua/Sekolah → Dokumen)
   - On submit: Creates `spmb_student_applications` with `payment_status='paid'` (or `verified`)

### 3. Virtual Account (BSI Format) Generation
- After successful registration → **Bendahara** generates BSI Virtual Account for student
- VA Format: `2231{student_id}{check_digit}` (BSI format)
- VA Name = Student Name
- Generated on `bendahara-dashboard.html` (new VA Management tab)
- Stored in `students.va_number`, `students.va_name`

### 4. Parent Dashboard (NEW - `spmb-parent-dashboard.html`)
- Parents login with email/phone
- Dashboard shows:
  - Child's registration status
  - Virtual Account number & name
  - Payment status/history
  - Upcoming payment schedules
  - Documents (download accepted letter, etc.)

### 5. Bendahara Dashboard Updates (`bendahara-dashboard.html`)
- **New Tab: "Virtual Account Management"**
  - List students with VA status (generated/pending)
  - Generate VA per student (BSI format)
  - Bulk generate VA for all accepted students
  - **Export VA to BSI TXT Format**:
    - Format: `VA_NUMBER|VA_NAME|AMOUNT|DUE_DATE|DESCRIPTION`
    - One line per student
    - Download as `.txt` file

---

## Database Changes

### 1. New Tables

#### `spmb_registration_waves` (extends `spmb_waves`)
Add fields for single-active-wave control and academic year:
```sql
ALTER TABLE spmb_waves ADD COLUMN academic_year VARCHAR(20) DEFAULT NULL COMMENT 'Format: 2027/2028';
ALTER TABLE spmb_waves ADD COLUMN is_active_registration BOOLEAN DEFAULT FALSE COMMENT 'Only one can be true per tenant';
ALTER TABLE spmb_waves ADD COLUMN form_fee DECIMAL(14,2) DEFAULT 0 COMMENT 'Biaya formulir pendaftaran';
ALTER TABLE spmb_waves ADD COLUMN payment_instructions TEXT COMMENT 'Instruksi pembayaran formulir';
ALTER TABLE spmb_waves ADD COLUMN bank_account_number VARCHAR(50) COMMENT 'Override bank account for this wave';
ALTER TABLE spmb_waves ADD COLUMN bank_account_name VARCHAR(100) COMMENT 'Override bank account name for this wave';

-- Add unique constraint to ensure only one active registration wave per tenant
CREATE UNIQUE INDEX idx_one_active_wave_per_tenant 
ON spmb_waves (tenant_id, is_active_registration) 
WHERE is_active_registration = TRUE;
```

#### New Table: `spmb_payment_references` (Track form fee payments)
```sql
CREATE TABLE IF NOT EXISTS spmb_payment_references (
  id INT AUTO_INCREMENT PRIMARY KEY,
  tenant_id VARCHAR(50) NOT NULL,
  wave_id INT NOT NULL,
  reference_code VARCHAR(50) NOT NULL UNIQUE COMMENT 'Kode referensi transfer dari orang tua',
  student_name VARCHAR(255) NOT NULL,
  student_nik VARCHAR(20),
  amount DECIMAL(14,2) NOT NULL,
  status ENUM('pending','verified','rejected','used') DEFAULT 'pending',
  verified_by INT,
  verified_at TIMESTAMP NULL,
  used_for_application_id INT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  verified_at TIMESTAMP NULL,
  INDEX idx_tenant (tenant_id),
  INDEX idx_wave (wave_id),
  INDEX idx_reference (reference_code),
  INDEX idx_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
```

#### Extend `spmb_student_applications` for VA and Parent Account
```sql
ALTER TABLE spmb_student_applications 
ADD COLUMN payment_reference_id INT DEFAULT NULL COMMENT 'Link to spmb_payment_references',
ADD COLUMN va_number VARCHAR(50) NULL COMMENT 'BSI Virtual Account number',
ADD COLUMN va_name VARCHAR(255) DEFAULT NULL COMMENT 'VA Name (student name)',
ADD COLUMN parent_email VARCHAR(255) NULL COMMENT 'Parent email for dashboard',
ADD COLUMN parent_phone VARCHAR(20) NULL COMMENT 'Parent phone for dashboard',
ADD COLUMN va_generated_at TIMESTAMP NULL,
ADD COLUMN va_generated_by INT NULL;
```

#### Parent Account Table (NEW)
```sql
CREATE TABLE IF NOT EXISTS spmb_parent_accounts (
  id INT AUTO_INCREMENT PRIMARY KEY,
  tenant_id VARCHAR(50) NOT NULL,
  application_id INT NOT NULL,
  email VARCHAR(255) NOT NULL,
  phone VARCHAR(20) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  student_name VARCHAR(255) NOT NULL,
  student_id INT NULL COMMENT 'Link to students table after enrolled',
  va_number VARCHAR(50) NULL,
  va_name VARCHAR(255) NULL,
  is_active BOOLEAN DEFAULT TRUE,
  last_login TIMESTAMP NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uk_application (application_id),
  INDEX idx_tenant (tenant_id),
  INDEX idx_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
```

#### Virtual Account Records (BSI VA)
```sql
CREATE TABLE IF NOT EXISTS spmb_va_records (
  id INT AUTO_INCREMENT PRIMARY KEY,
  tenant_id VARCHAR(50) NOT NULL,
  student_id INT NOT NULL COMMENT 'Link to students table after enrolled',
  application_id INT NOT NULL,
  va_number VARCHAR(50) NOT NULL,
  va_name VARCHAR(255) NOT NULL,
  amount DECIMAL(15,2) DEFAULT NULL,
  due_date DATE,
  status ENUM('active','paid','expired') DEFAULT 'active',
  exported_at TIMESTAMP NULL,
  exported_by INT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  paid_at TIMESTAMP NULL,
  UNIQUE KEY uk_va_number (va_number),
  INDEX idx_tenant (tenant_id),
  INDEX idx_student (student_id),
  INDEX idx_application (application_id),
  INDEX idx_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
```

#### Update `tenants` table for BSI VA config
```sql
ALTER TABLE tenants 
ADD COLUMN bsi_va_prefix VARCHAR(10) DEFAULT '2231' COMMENT 'BSI VA Prefix',
ADD COLUMN va_bank_code VARCHAR(10) DEFAULT 'BSI' COMMENT 'Bank code for VA format',
ADD COLUMN va_fee_flat DECIMAL(10,2) DEFAULT 0 COMMENT 'Biaya admin VA flat',
ADD COLUMN va_fee_percent DECIMAL(5,2) DEFAULT 0 COMMENT 'Biaya admin VA persen';
```

---

## Backend Changes (`src/routes/spmb.js`)

### New API Endpoints

#### 1. Public Landing Page Data (with active wave logic)
```javascript
// GET /api/spmb/landing/:tenantId
// Returns: active wave info, school info, programs, bank account for payment
// Logic: Only returns wave where is_active_registration = true
```

#### 2. Payment Reference Management (Admin)
```javascript
// POST /api/admin/spmb/payment-refs - Create payment reference (admin verifies transfer)
{ tenant_id, wave_id, reference_code, student_name, student_nik, amount }

// PUT /api/admin/spmb/payment-refs/:id/verify - Admin verifies payment
// Body: { status: 'verified'|'rejected', notes }

// GET /api/admin/spmb/payment-refs - List payment refs (filter: status, wave)
```

#### 3. Public Payment Reference Validation (Student)
```javascript
// POST /api/spmb/payment-refs/validate
// Body: { tenant_id, reference_code }
// Returns: { valid: true, wave_id, amount, student_name }
// Used before showing registration form
```

#### 4. Student Application with Payment Ref
```javascript
// POST /api/spmb/student/apply (modified)
// Body includes: payment_reference_id
// Validates: payment_ref.status === 'verified' AND payment_ref.used_for_application_id IS NULL
// On success: marks payment_ref.used_for_application_id = new_application_id
```

#### 4. Virtual Account Management (Bendahara)
```javascript
// GET /api/admin/spmb/va/students - List students needing VA
// Query: tenant_id, status (generated/pending), wave_id

// POST /api/admin/spmb/va/generate - Generate VA for student
// Body: { tenant_id, application_id, student_name, amount, due_date }
// Returns: { va_number, va_name }

// POST /api/admin/spmb/va/bulk-generate - Bulk generate for all accepted students
// Body: { tenant_id, wave_id }

// GET /api/admin/spmb/va/export - Export VA to BSI TXT format
// Query: tenant_id, wave_id
// Returns: text/plain with BSI format lines
```

#### 5. Parent Account & Dashboard API
```javascript
// POST /api/spmb/parent/register - Parent creates account
// Body: { email, phone, password, application_id }

// POST /api/spmb/parent/login - Parent login
// Returns JWT token

// GET /api/spmb/parent/dashboard - Parent dashboard data
// Returns: student info, VA info, payment history, documents

// GET /api/spmb/parent/va - Get VA details for parent
```

#### 6. VA Export (Bendahara Pusat)
```javascript
// GET /api/admin/spmb/va/export-txt
// Query: tenant_id, wave_id, status_filter
// Returns: text/plain with BSI format
// Format per line: VA_NUMBER|VA_NAME|AMOUNT|DUE_DATE|DESCRIPTION
```

---

## Frontend Changes

### 1. `spmb-landing-manager.html` (Admin)
**Changes to Waves Tab:**
- Add "Tahun Ajaran" field per wave (e.g., "2027/2028")
- Add "Biaya Formulir" field per wave
- Add "Instruksi Pembayaran" textarea
- Add "Rekening Sekolah" fields (override tenant default)
- **NEW**: Toggle switch "Buka Pendaftaran" per wave
  - Only ONE can be ON at a time (radio-like behavior)
  - JS enforces: turning ON one → turns OFF others
  - API: PUT `/admin/spmb/waves/:id/toggle-open` 

**New Tab: "Pengaturan Pendaftaran"**
- Configure: "Instruksi Pembayaran Umum" (shown on public page)
- Preview how it looks on public page

### 2. `spmb-public.html` (Public Landing Page)
**New Structure:**
```
Header: School name, logo, tagline
Hero: School tagline, "Pendaftaran TA 2027/2028" badge
Active Wave Card: 
  - Wave name (e.g., "Gelombang 1")
  - Period: "1 Jan - 31 Jan 2027"
  - Form Fee: "Rp 500.000"
  - Bank Account: "Bank BSI - 1234567890 a.n. SDIT Insan Rabbani"
  - [Button] "Bayar Formulir & Daftar" → /spmb-payment-instruction.html?tenant=XXX&wave=1
  
Other Waves (closed):
  - "Gelombang 2 - Akan Datang" (disabled)
  - "Gelombang 3 - Ditutup" (disabled)

Info Sections: Programs, FAQ, Stats
Footer: School contact, WhatsApp
```

### 3. NEW: `spmb-payment-instruction.html` (NEW PAGE)
```
Page: Instruksi Pembayaran Formulir
- School name, logo
- Active Wave info
- Payment Amount: Rp 500.000
- Bank Details:
  Bank: BSI
  No. Rek: 1234567890
  Atas Nama: SDIT Insan Rabbani
- Instruksi:
  1. Transfer ke rekening di atas
  2. Catat nomor referensi transfer (contoh: SPMB2027001)
  3. Masukkan nomor referensi di bawah untuk lanjut daftar
- Form: 
  Input: "Nomor Referensi Transfer" [______________]
  Button: "Sudah Transfer, Lanjut Daftar" → POST /api/spmb/payment-refs/validate
    → Success: redirect to spmb-student-apply.html?tenant=XXX&wave=1&ref=SPMB2027001
    → Error: "Nomor referensi tidak valid / sudah digunakan"
```

### 4. `spmb-student-apply.html` (Modified)
- Accept URL params: `?tenant=XXX&wave=1&ref=SPMB2027001`
- Prefill tenant_id, wave_id, payment_reference_id
- Step 3 (Dokumen): Add "Bukti Transfer" upload field
- On submit: Include `payment_reference_id` in payload
- Backend validates: payment_ref.status === 'verified' AND not used

### 5. NEW: `spmb-parent-dashboard.html` (NEW PAGE)
**Parent Dashboard Features:**
- Login: email/phone + password (created after registration)
- Dashboard tabs:
  1. **Status Pendaftaran**: Current status, wave, program
  2. **Virtual Account**: VA Number, VA Name, Amount, Due Date, Status
  3. **Pembayaran**: History, upcoming payments
  4. **Dokumen**: Download surat diterima, kartu ujian, dll
- Logout, profile settings

### 6. `bendahara-dashboard.html` - New VA Management Tab
**New Tab: "Virtual Account"**
- Filter: Tenant, Wave, Status (generated/pending)
- Table: Student Name | NISN | Program | Wave | VA Number | VA Name | Status | Actions
- Actions:
  - [Generate VA] - Generate single VA
  - [Bulk Generate] - Generate for all accepted students in wave
- Export Button: "Export VA BSI (TXT)"
  - Downloads `.txt` file
  - Format per line: `VA_NUMBER|VA_NAME|AMOUNT|DUE_DATE|DESCRIPTION`
  - Example: `223100000123|Ahmad Rizki|500000|2027-07-15|SPMB TA 2027/2028`

---

## Implementation Tasks

### Phase 1: Database & Backend (Week 1)
1. [ ] Create migration scripts for new tables/columns
2. [ ] Add API endpoints for payment reference management
3. [ ] Add API endpoints for VA generation/export
4. [ ] Add parent account API endpoints
5. [ ] Update `/api/spmb/landing/:tenantId` to return active wave only
6. [ ] Update `/api/spmb/student/apply` to require `payment_reference_id`

### Phase 2: Admin Landing Manager (Week 2)
1. Update `spmb-landing-manager.html` Waves tab:
   - Add academic_year, form_fee, payment_instructions, bank override fields
   - Add "Buka/Tutup Pendaftaran" toggle (radio behavior)
2. Add API: `PUT /admin/spmb/waves/:id/toggle-open` (enforces single active)
3. Update preview panel to show payment info

### Phase 3: Public Pages (Week 2)
1. Update `spmb-public.html`:
   - Show active wave card with payment info
   - Link to payment instruction page
2. Create `spmb-payment-instruction.html` (new page)
   - Show bank account info
   - Validate payment reference via API
3. Update `spmb-student-apply.html`:
   - Accept `ref` parameter
   - Prefill payment_reference_id
   - Add "Bukti Transfer" upload in Step 3

### Phase 4: Virtual Account & Parent Dashboard (Week 3)
1. Create `spmb-parent-dashboard.html` (new)
2. Add parent auth endpoints (register, login, dashboard)
3. Update bendahara-dashboard.html:
   - Add "Virtual Account" tab
   - Generate VA (BSI format: `2231{student_id}{check}`)
   - Bulk generate for wave
   - Export to BSI TXT format

### Phase 5: Bendahara Dashboard VA Export (Week 3)
1. Add VA Management tab to bendahara-dashboard.html
2. Implement BSI VA format generation:
   - Prefix: `2231` (from tenant config)
   - Student ID padded
   - Check digit (Luhn mod 10)
3. Export to TXT format:
   ```
   VA_NUMBER|VA_NAME|AMOUNT|DUE_DATE|DESCRIPTION
   223100000123|Ahmad Rizki|500000|2027-07-15|SPMB TA 2027/2028
   ```

---

## API Specifications

### BSI VA Format
```
Format: {prefix}{student_id_padded}{check_digit}
Prefix: tenant.bsi_va_prefix (default '2231')
Student ID: padded to 8 digits
Check digit: Luhn mod 10
Example: 2231000001234
```

### BSI TXT Export Format
```
Format per line: VA_NUMBER|VA_NAME|AMOUNT|DUE_DATE|DESCRIPTION
Delimiter: | (pipe)
Encoding: UTF-8
Line ending: LF
Filename: va_export_{tenant_id}_{timestamp}.txt
```

---

## Migration Checklist

### Database
- [ ] Run migration for new tables/columns
- [ ] Add unique index for single active wave per tenant
- [ ] Update existing spmb_waves with academic_year = current TA
- [ ] Backfill bank_account_number/name from tenants to waves

### Backend
- [ ] Migration scripts executed
- [ ] New API endpoints tested
- [ ] Payment reference flow tested
- [ ] VA generation tested (BSI format)
- [ ] VA export TXT format validated

### Frontend
- [ ] spmb-landing-manager.html updated
- [ ] spmb-public.html updated
- [ ] spmb-payment-instruction.html created
- [ ] spmb-student-apply.html updated
- [ ] spmb-parent-dashboard.html created
- [ ] bendahara-dashboard.html VA tab added
- [ ] spmb-landing-manager.html wave toggle tested

---

## Testing Checklist

### Admin Flow
- [ ] Admin creates wave with dates, TA, form fee
- [ ] Admin opens Wave 1 → Wave 2,3 auto-close
- [ ] Admin closes Wave 1 → can open Wave 2
- [ ] Landing page shows only active wave
- [ ] Bank account shown on landing page

### Student Flow
- [ ] Student sees active wave + bank account
- [ ] Student clicks "Bayar & Daftar" → payment instruction page
- [ ] Enters valid ref code → redirected to registration form
- [ ] Invalid/used ref code → error message
- [ ] Completes 3-step form with bukti transfer
- [ ] Submission successful → application created with payment_ref_id

### Bendahara Flow
- [ ] Sees list of accepted students without VA
- [ ] Generates VA for single student
- [ ] Bulk generates VA for wave
- [ ] Exports VA to TXT (BSI format)
- [ ] File format validated

### Parent Flow
- [ ] Parent registers with email/phone
- [ ] Parent logs in → sees child's VA
- [ ] Parent sees payment status/history

---

## Rollout Strategy

1. **Dev/Staging**: Deploy migrations, test all flows
2. **Admin Training**: Train admin on wave management
3. **Parallel Run**: Old and new flow parallel for 1 week
4. **Cutover**: Switch public page to new flow
5. **Monitor**: Watch for payment ref issues, VA generation errors

---

## Open Questions / Decisions Needed

1. **Payment Reference Format**: 
   - Format: `SPMB{TA}{WAVE}{SEQUENTIAL}` (e.g., SPMB271001)?
   - Or random alphanumeric?
   - Auto-generated by admin when verifying?

2. **BSI VA Prefix**: 
   - Default `2231` for all, or per-tenant config?
   - Stored in `tenants.bsi_va_prefix`

3. **Parent Account Creation**:
   - Auto-create after registration accepted?
   - Or parent self-registers with application_id?

3. **VA Due Date**:
   - Based on wave end date?
   - Or fixed (e.g., 30 days after generation)?

4. **VA Export Schedule**:
   - Manual only?
   - Or scheduled (daily/weekly)?

5. **Payment Gateway Integration**:
   - Later phase: integrate Xendit/Midtrans for auto-verify?
   - For now: manual verification by admin

---

## Files to Create/Modify

### New Files
1. `migrations/2026_spmb_public_va_redesign.sql` - DB migrations
2. `public/SPMB/spmb-payment-instruction.html` - New payment instruction page
3. `public/SPMB/spmb-parent-dashboard.html` - New parent dashboard
4. `public/SPMB/spmb-parent-login.html` - Parent login page
5. `src/routes/spmb-public.js` - New route file for public APIs (payment ref, parent auth)
6. `src/routes/spmb-va.js` - New route file for VA management

### Modified Files
1. `public/SPMB/spmb-landing-manager.html` - Wave management with single-active toggle
2. `public/SPMB/spmb-public.html` - Show active wave + payment info
3. `public/SPMB/spmb-student-apply.html` - Accept ref param, add bukti transfer upload
4. `public/SPMB/spmb-student-apply.html` - Updated validation
5. `public/SPMB/bendahara-dashboard.html` - Add VA Management tab
6. `src/routes/spmb.js` - New endpoints for payment ref, VA, parent
2. `src/routes/spmb.js` - Update landing endpoint for active wave only
3. `migrations/2026_spmb_student_applications.sql` - Add VA fields
4. `server.js` - Run new migrations

---

## Validation Plan

### Manual Testing Scenarios
1. Admin opens Wave 1 → Verifies Wave 2,3 closed
2. Admin closes Wave 1 → Opens Wave 2 → Verifies Wave 1 closed
3. Student visits landing → Sees only Wave 1 + bank account
4. Student enters valid ref → Redirected to form with ref prefilled
5. Student enters invalid ref → Error shown
5. Student submits form with bukti → Application created with payment_ref_id
6. Admin verifies payment_ref → status = verified
7. Student submits form → success
8. Bendahara generates VA → VA created in BSI format
9. Bendahara exports VA → TXT file with correct format
9. Parent logs in → sees VA info

---

## Dependencies
- Existing: `spmb_student_applications`, `spmb_waves`, `spmb_settings`, `tenants`
- New: `spmb_payment_references`, `spmb_parent_accounts`, `spmb_va_records`
- External: BSI VA format spec, Luhn algorithm for check digit

---

## Out of Scope (Future)
- Payment gateway auto-verification (Midtrans/Xendit)
- WhatsApp notification on VA generated
- VA payment notification webhook
- Multi-language support
- Mobile app for parents