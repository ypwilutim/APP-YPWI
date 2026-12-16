# SPMB-BSI Integration: Semi-Automatic Export/Import Plan

## Overview
Connect YPWI SPMB application with BSI (Bank Syariah Indonesia) Virtual Account system via semi-automatic export/import flow. Export VA registration data to BSI format (TXT), import payment notifications from BSI to update VA status.

---

## Current State Analysis

### Existing BSI VA Implementation
- VA Format: `{prefix}{student_id_padded}{luhn_check}` (e.g., `2231000001234`)
- Prefix: `tenants.bsi_va_prefix` (default `2231`)
- Export format: `VA_NUMBER|VA_NAME|AMOUNT|DUE_DATE|DESCRIPTION` (pipe-delimited TXT)
- VA stored in: `students.va_number`, `students.va_name`, `spmb_va_records`

### Missing: Import Flow from BSI
- No webhook/endpoint to receive payment notifications from BSI
- No automated reconciliation of VA payments
- Manual verification still required in `bendahara-dashboard.html`

---

## Semi-Automatic Flow Design

### Export Flow (YPWI → BSI)
```
┌─────────────┐     ┌──────────────┐     ┌──────────────┐     ┌─────────────┐
│ Bendahara   │────►│ Generate VA  │────►│ Export TXT   │────►│ Upload to   │
│ Dashboard   │     │ (BSI Format) │     │ (BSI Format) │     │ BSI Portal  │
└─────────────┘     └──────────────┘     └──────────────┘     └─────────────┘
       │                                    │
       │         Semi-automatic             │
       │         (manual file upload)       │
       ▼                                    ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                        BSI Bank Processing                              │
│  • Receives VA registration file                                        │
│  • Creates VA in BSI system                                             │
│  • VA becomes payable by parents                                        │
└─────────────────────────────────────────────────────────────────────────┘
```

### Import Flow (BSI → YPWI)
```
┌─────────────┐     ┌──────────────┐     ┌──────────────┐     ┌─────────────┐
│ BSI Bank    │────►│ Payment      │────►│ YPWI Import  │────►│ Update VA   │
│ Notification│     │ File/WEBHOOK │     │ Parser       │     │ Status      │
└─────────────┘     └──────────────┘     └──────────────┘     └─────────────┘
       │                                    │
       │   Semi-automatic                   │
       │   (file upload or webhook)         │
       ▼                                    ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                      YPWI Reconciliation                                │
│  • Match VA_NUMBER to spmb_va_records / students.va_number             │
│  • Update payment_status: 'paid'                                       │
│  • Record paid_at timestamp                                            │
│  • Trigger parent notification (WhatsApp/Email)                        │
│  • Create parent account if not exists                                 │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## Implementation Plan

### Phase 1: Export Flow Enhancement (Week 1)

#### 1.1 Enhance VA Export Format for BSI Compliance
```javascript
// Current: VA_NUMBER|VA_NAME|AMOUNT|DUE_DATE|DESCRIPTION
// BSI Standard: Add more fields per BSI VA Registration spec

// BSI VA Registration File Format (per BSI spec):
// VA_NUMBER|VA_NAME|AMOUNT|DUE_DATE|DESCRIPTION|CUSTOMER_EMAIL|CUSTOMER_PHONE|BRANCH_CODE|CURRENCY|EXPIRY_DATE|PAYMENT_TYPE|FEE_BEARER|MERCHANT_ID|TERMINAL_ID|REFFERENCE_ID|REMARK

// Our current fields mapping:
const exportBSIFormat = (va) => [
  va.va_number,                    // VA_NUMBER
  va.va_name,                      // VA_NAME
  va.amount.toFixed(2),            // AMOUNT
  va.due_date,                     // DUE_DATE (YYYYMMDD)
  va.description || '',            // DESCRIPTION
  va.parent_email || '',           // CUSTOMER_EMAIL
  va.parent_phone || '',           // CUSTOMER_PHONE
  va.branch_code || '00000',       // BRANCH_CODE (default)
  'IDR',                           // CURRENCY
  va.expiry_date || va.due_date,   // EXPIRY_DATE
  '01',                            // PAYMENT_TYPE (01=VA)
  '1',                             // FEE_BEARER (1=Customer)
  va.tenant_id,                    // MERCHANT_ID (tenant_id)
  '000',                           // TERMINAL_ID
  va.va_number,                    // REFERENCE_ID (use VA_NUMBER)
  ''                               // REMARK
].join('|');
```

#### 1.2 Export API Enhancement
```javascript
// GET /api/admin/spmb/va/export-bsi
// Query: tenant_id, wave_id, status_filter
// Returns: text/plain with BSI-compliant format
// Filename: va_registration_{tenant_id}_{YYYYMMDD}.txt

// Response headers:
Content-Type: text/plain; charset=utf-8
Content-Disposition: attachment; filename="va_registration_SMP001_20241215.txt"
```

#### 1.3 Add Export Metadata Tracking
```sql
-- Add to spmb_va_records
ALTER TABLE spmb_va_records 
ADD COLUMN exported_at TIMESTAMP NULL,
ADD COLUMN exported_by INT NULL,
ADD COLUMN export_batch_id VARCHAR(50) NULL,
ADD COLUMN bsi_file_name VARCHAR(255) NULL;
```

#### 1.4 Bendahara Dashboard Export UI
- Add "Export BSI Format" button (separate from current export)
- Show export history with download links
- Show export status: pending/sent/acknowledged by BSI

---

### Phase 2: Import Flow (Week 2)

#### 2.1 BSI Payment Notification Format
```
BSI Payment Notification Format (assumed standard):
VA_NUMBER|PAYMENT_DATE|PAYMENT_TIME|AMOUNT|TRANSACTION_ID|CHANNEL|STATUS|REFFERENCE_ID|CUSTOMER_NAME|REMARK

Example:
2231000001234|20241215|143025|500000.00|TRX20241215001|ATM|SUCCESS|TRX20241215001|AHMAD RIZKI|PEMBAYARAN SPMB
```

#### 2.2 Import Parser & Reconciliation Service
```javascript
// POST /api/admin/spmb/va/import-payment
// Content-Type: multipart/form-data (file upload) OR application/json (webhook)
// Body: { file: <BSI payment notification file> } OR JSON payload

// Process:
// 1. Parse file (TXT/CSV) or parse JSON webhook
// 2. For each record:
//    a. Validate VA_NUMBER exists in spmb_va_records / students.va_number
//    b. Check amount matches expected
//    c. Check status = 'SUCCESS' / 'PAID'
//    d. Update spmb_va_records: status='paid', paid_at=now()
//    e. Update students: payment_status='paid', paid_at=now()
//    f. Update spmb_student_applications: payment_status='paid'
//    g. Create parent account if not exists
//    f. Trigger parent notification (WhatsApp/Email)
// 3. Return summary: { success: X, failed: Y, errors: [...] }

// POST /api/admin/spmb/va/import-payment-webhook
// For real-time BSI webhook (if BSI supports)
// Same processing logic, returns 200 OK immediately
```

#### 2.3 Import Parser Features
- Support multiple formats: TXT (pipe-delimited), CSV, JSON
- Configurable column mapping via admin UI
- Duplicate detection (by TRANSACTION_ID)
- Amount tolerance check (±1 rupiah)
- Date format auto-detection (YYYYMMDD, DD/MM/YYYY, etc.)

---

### Phase 3: Reconciliation & Automation (Week 3)

#### 3.1 Reconciliation Dashboard
- **Page**: `bendahara-dashboard.html` → Tab "Reconciliation"
- Show: 
  - Pending VA (exported but not paid)
  - Paid VA (imported from BSI)
  - Mismatches (amount mismatch, duplicate payment, unknown VA)
  - Failed imports

#### 3.2 Semi-Automatic Scheduler
```javascript
// scheduler.js additions:

// Daily at 06:00 - Check for new BSI payment files in SFTP/email
// cron: '0 6 * * *' → checkBSIPaymentFiles()

// Daily at 07:00 - Auto-reconcile if file exists
// cron: '0 7 * * *' → autoReconcileBSIPayments()

// Manual trigger: POST /api/admin/spmb/va/reconcile
```

#### 3.3 Status Sync
- VA Status flow: `active` → `paid` → `expired`
- Student payment_status: `unpaid` → `partial` → `verified` → `paid`
- Auto-create `spmb_transactions` on payment import

---

## Database Schema Additions

### 1. BSI Export Tracking
```sql
CREATE TABLE IF NOT EXISTS spmb_bsi_exports (
  id INT AUTO_INCREMENT PRIMARY KEY,
  tenant_id VARCHAR(50) NOT NULL,
  wave_id INT,
  file_name VARCHAR(255) NOT NULL,
  record_count INT DEFAULT 0,
  status ENUM('pending','sent','acknowledged','failed') DEFAULT 'pending',
  sent_at TIMESTAMP NULL,
  acknowledged_at TIMESTAMP NULL,
  bsi_reference VARCHAR(100),
  created_by INT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_tenant (tenant_id),
  INDEX idx_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
```

### 2. BSI Import Logs
```sql
CREATE TABLE IF NOT EXISTS spmb_bsi_imports (
  id INT AUTO_INCREMENT PRIMARY KEY,
  tenant_id VARCHAR(50) NOT NULL,
  file_name VARCHAR(255) NOT NULL,
  total_records INT DEFAULT 0,
  success_count INT DEFAULT 0,
  failed_count INT DEFAULT 0,
  error_details JSON,
  imported_by INT,
  imported_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_tenant (tenant_id),
  INDEX idx_imported_at (imported_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS spmb_bsi_import_details (
  id INT AUTO_INCREMENT PRIMARY KEY,
  import_id INT NOT NULL,
  va_number VARCHAR(50) NOT NULL,
  transaction_id VARCHAR(100),
  amount DECIMAL(15,2),
  status ENUM('success','failed','duplicate','mismatch') DEFAULT 'failed',
  error_message TEXT,
  processed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (import_id) REFERENCES spmb_bsi_imports(id) ON DELETE CASCADE,
  INDEX idx_import (import_id),
  INDEX idx_va (va_number)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
```

---

## File Format Specifications

### Export: BSI VA Registration File
```
Filename: VA_REG_{MERCHANT_ID}_{YYYYMMDD}.txt
Encoding: UTF-8
Delimiter: | (pipe)
Line ending: LF

Header (optional):
H|{MERCHANT_ID}|{YYYYMMDD}|{TOTAL_RECORDS}|{TOTAL_AMOUNT}

Data lines (per VA):
{VA_NUMBER}|{VA_NAME}|{AMOUNT}|{DUE_DATE}|{DESCRIPTION}|{CUSTOMER_EMAIL}|{CUSTOMER_PHONE}|{BRANCH_CODE}|{CURRENCY}|{EXPIRY_DATE}|{PAYMENT_TYPE}|{FEE_BEARER}|{MERCHANT_ID}|{TERMINAL_ID}|{REFERENCE_ID}|{REMARK}

Trailer (optional):
T|{TOTAL_RECORDS}|{TOTAL_AMOUNT}
```

### Import: BSI Payment Notification
```
Assumed format (confirm with BSI):
VA_NUMBER|PAYMENT_DATE|PAYMENT_TIME|AMOUNT|TRANSACTION_ID|CHANNEL|STATUS|REFERENCE_ID|CUSTOMER_NAME|REMARK

Or JSON webhook:
{
  "va_number": "2231000001234",
  "payment_date": "20241215",
  "payment_time": "143025",
  "amount": 500000.00,
  "transaction_id": "TRX20241215001",
  "channel": "ATM",
  "status": "SUCCESS",
  "reference_id": "TRX20241215001",
  "customer_name": "AHMAD RIZKI",
  "remark": "PEMBAYARAN SPMB"
}
```

---

## API Endpoints Summary

| Endpoint | Method | Auth | Description |
|----------|--------|------|-------------|
| `/api/admin/spmb/va/export-bsi` | GET | Bendahara | Export VA in BSI format |
| `/api/admin/spmb/va/import-payment` | POST | Bendahara | Upload BSI payment file |
| `/api/admin/spmb/va/import-payment-webhook` | POST | System | BSI webhook endpoint |
| `/api/admin/spmb/va/reconcile` | POST | Bendahara | Manual reconciliation trigger |
| `/api/admin/spmb/va/export-history` | GET | Bendahara | Export history |
| `/api/admin/spmb/va/import-history` | GET | Bendahara | Import history |

---

## Frontend Changes

### bendahara-dashboard.html - New "BSI Integration" Tab
```html
<!-- Tab: BSI Integration -->
<div class="tab-content" id="bsiIntegrationTab">
  <!-- Export Section -->
  <div class="card">
    <h3>Export VA ke BSI</h3>
    <div class="form-group">
      <label>Filter Gelombang</label>
      <select id="bsiExportWaveFilter">...</select>
    </div>
    <button onclick="exportBSIVA()">Export Format BSI (TXT)</button>
    
    <div class="mt-4">
      <h5>Riwayat Export</h5>
      <table>... export history table ...</table>
    </div>
  </div>

  <!-- Import Section -->
  <div class="card mt-4">
    <h3>Import Pembayaran dari BSI</h3>
    <div class="form-group">
      <label>File Notifikasi BSI (TXT/CSV)</label>
      <input type="file" id="bsiImportFile" accept=".txt,.csv">
    </div>
    <div class="form-group">
      <label>Format</label>
      <select id="bsiImportFormat">
        <option value="auto">Auto Detect</option>
        <option value="bsi_standard">BSI Standard</option>
        <option value="csv">CSV</option>
      </select>
    </div>
    <button onclick="importBSIPayment()">Import & Rekonsiliasi</button>
    
    <div class="mt-4">
      <h5>Riwayat Import</h5>
      <table>... import history table ...</table>
    </div>
  </div>

  <!-- Reconciliation Section -->
  <div class="card mt-4">
    <h3>Rekonsiliasi VA</h3>
    <div class="row">
      <div class="col-md-3"><div class="stat-card">VA Aktif: <span id="vaActive">0</span></div></div>
      <div class="col-md-3"><div class="stat-card">Sudah Bayar: <span id="vaPaid">0</span></div></div>
      <div class="col-md-3"><div class="stat-card">Belum Bayar: <span id="vaUnpaid">0</span></div></div>
      <div class="col-md-3"><div class="stat-card">Mismatch: <span id="vaMismatch">0</span></div></div>
    </div>
    <button onclick="reconcileVA()">Jalankan Rekonsiliasi</button>
  </div>
</div>
```

---

## Integration Points with Existing Code

### 1. Update `spmb-va.js` (new route file)
```javascript
// src/routes/spmb-va.js
const router = require('express').Router();
const { authenticateToken, authenticateSpmbAdmin, requireSpmbDivision } = require('../middleware/auth');
const { generateBSIVA, exportBSIVA, importBSIPayment, reconcileVA } = require('../controllers/spmbVAController');

router.get('/export-bsi', authenticateSpmbAdmin, requireSpmbDivision(['bendahara', 'ketua']), exportBSIVA);
router.post('/import-payment', authenticateSpmbAdmin, requireSpmbDivision(['bendahara']), upload.single('file'), importBSIPayment);
router.post('/import-payment-webhook', importBSIPaymentWebhook); // No auth for webhook
router.post('/reconcile', authenticateSpmbAdmin, requireSpmbDivision(['bendahara', 'ketua']), reconcileVA);
router.get('/export-history', authenticateSpmbAdmin, requireSpmbDivision(['bendahara', 'ketua']), getExportHistory);
router.get('/import-history', authenticateSpmbAdmin, requireSpmbDivision(['bendahara', 'ketua']), getImportHistory);

module.exports = router;
```

### 2. Update `server.js` to register new routes
```javascript
const spmbVA = require('./src/routes/spmb-va');
app.use('/api/admin/spmb/va', spmbVA);
```

### 3. Update `scheduler.js` for auto-reconciliation
```javascript
// In scheduler.js
async function autoReconcileBSIPayments() {
  // Check for new files in configured directory/SFTP
  // Process and reconcile
}

// Schedule: daily at 07:00
cron.schedule('0 7 * * *', autoReconcileBSIPayments);
```

---

## Testing Checklist

### Export Testing
- [ ] Generate VA for single student → Verify BSI format
- [ ] Bulk generate for wave → Verify all records exported
- [ ] Export TXT → Validate format with BSI spec
- [ ] Export history recorded → Viewable in dashboard

### Import Testing
- [ ] Upload valid BSI payment file → All records processed
- [ ] Upload file with duplicate VA → Duplicates skipped
- [ ] Upload with amount mismatch → Flagged as mismatch
- [ ] Upload with unknown VA → Flagged as unknown
- [ ] Webhook receives JSON → Processes correctly
- [ ] Duplicate transaction_id → Skipped

### Reconciliation Testing
- [ ] VA status: active → paid after import
- [ ] Student payment_status updated
- [ ] Parent notification sent
- [ ] Parent account auto-created
- [ ] Reconciliation report shows correct counts

### Reconciliation Scenarios
- [ ] Full match: VA exists, amount matches, status SUCCESS
- [ ] Amount mismatch: VA exists, amount differs → Flag mismatch
- [ ] Duplicate payment: Same transaction_id → Skip duplicate
- [ ] Unknown VA: VA not in system → Flag unknown
- [ ] Failed payment: Status FAILED → Keep unpaid

---

## Rollout Strategy

1. **Dev/Staging**: Deploy, test with BSI sandbox
2. **Parallel Run**: Export to BSI test env, verify format accepted
3. **Pilot**: 1 school, 1 wave, manual file exchange
4. **Parallel Run**: Run old + new flow 1 week
5. **Cutover**: Full BSI integration live
5. **Monitor**: Watch for format mismatches, failed imports

---

## Open Questions for BSI Team

1. **Exact BSI VA Registration File Format**: Confirm column order, mandatory/optional fields, header/trailer requirements
2. **BSI Payment Notification Format**: Confirm exact format (pipe/CSV/JSON), field names, encoding
3. **Webhook vs File Exchange**: Does BSI support webhook callbacks, or only file exchange (SFTP/email)?
4. **BSI Sandbox**: Is there a sandbox/UAT environment for testing?
5. **Cut-off Times**: What are BSI processing cut-off times for VA registration and payment notifications?
6. **VA Expiry**: Default expiry period? Auto-extend?
7. **Fee Structure**: Who bears VA admin fee (merchant/customer)? Flat or percentage?
8. **Reconciliation File**: Does BSI provide daily reconciliation file? Format?

---

## Rollout Dependencies

| Task | Depends On | Status |
|------|------------|--------|
| DB Migrations | - | ⬜ Pending |
| Export API | DB | ⬜ Pending |
| Export UI | Export API | ⬜ Pending |
| Import Parser | DB | ⬜ Pending |
| Import UI | Import Parser | ⬜ Pending |
| Reconciliation Dashboard | Import API | ⬜ Pending |
| Scheduler Integration | Import API | ⬜ Pending |
| BSI Format Confirmation | BSI Team | ⬜ Pending |
| BSI Sandbox Access | BSI Team | ⬜ Pending |
| UAT with Real Data | All above | ⬜ Pending |

---

## Rollback Plan
1. Disable import/export endpoints via feature flag
2. Revert DB migrations (drop new tables, remove columns)
3. Revert frontend changes
4. Monitor for 24h for any residual issues

---

## Monitoring & Alerting

- Alert on: Import failure rate > 5%
- Alert on: Export file not acknowledged by BSI within 24h
- Alert on: VA mismatch rate > 2%
- Daily summary email to bendahara: exported, imported, pending, mismatches