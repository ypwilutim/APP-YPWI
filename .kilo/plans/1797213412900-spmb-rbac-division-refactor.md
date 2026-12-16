# SPMB Role-Based Access Control & Division Refactor Plan

## Overview
Refactor modul SPMB untuk implementasi **pembagian divisi panitia** (`ketua`, `media`, `bendahara`, `verifikator`) dengan **multi-divisi per panitia**, serta pemisahan halaman kerja per divisi. Admin sekolah mendaftarkan panitia langsung via school-admin (tanpa alur approve registrasi pribadi).

---

## 1. Database Changes

### 1.1 New Table: `spmb_committee_divisions` (Pivot untuk Multi-Divisi)
```sql
CREATE TABLE IF NOT EXISTS spmb_committee_divisions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  committee_id INT NOT NULL,
  division ENUM('ketua', 'media', 'bendahara', 'verifikator') NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uk_committee_division (committee_id, division),
  FOREIGN KEY (committee_id) REFERENCES spmb_committees(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
```

### 1.2 Update `spmb_committees` (Opsional - tambah kolom `divisions` JSON untuk cache cepat)
```sql
ALTER TABLE spmb_committees ADD COLUMN divisions JSON DEFAULT NULL COMMENT 'Array divisi: [\"ketua\",\"media\"]';
```
*Atau biarkan tanpa kolom ini, query via pivot table saja.*

### 1.3 Update `spmb_student_applications` - Tambah Status Pembayaran
```sql
ALTER TABLE spmb_student_applications MODIFY COLUMN payment_status 
ENUM('unpaid', 'partial', 'verified', 'paid') DEFAULT 'unpaid';
```

### 1.4 Hapus/Nonaktifkan Alur Registrasi Panitia Pribadi
- Endpoint `POST /api/spmb/register` → **deprecate** (atau biarkan tapi tidak dipakai)
- Halaman `spmb-register.html` → redirect ke info "Hubungi admin sekolah"
- Endpoint `POST /api/spmb/auth/login` → tetap dipakai (login dengan akun yang dibuat admin)

### 1.5 Admin Buat Panitia via School-Admin
- Endpoint baru: `POST /api/admin/spmb/committees` - admin sekolah create committee + assign divisions
- Endpoint: `PUT /api/admin/spmb/committees/:id/divisions` - update divisi panitia
- Endpoint: `DELETE /api/admin/spmb/committees/:id` - hapus panitia

---

## 2. Backend Changes (`src/routes/spmb.js` & Middleware)

### 2.1 New Middleware: `src/middleware/spmbAuth.js` (atau tambah di `auth.js`)

```javascript
// Middleware cek divisi panitia dari token/DB
const requireSpmbDivision = (allowedDivisions = []) => async (req, res, next) => {
  // req.user sudah diset oleh authenticateSpmbPanitia (JWT)
  // Ambil divisi dari spmb_committee_divisions untuk committee_id di token
  // Set req.spmbDivisions = ['ketua', 'media', ...]
  // Cek apakah ada intersection dengan allowedDivisions
  // Jika allowedDivisions kosong = cek auth panitia saja
};
```

### 2.2 Update `authenticateSpmbPanitia` (di `spmb.js` atau `auth.js`)
- Setelah verify JWT, query `spmb_committee_divisions` untuk committee_id
- Attach `req.user.divisions = ['ketua', 'verifikator', ...]`
- Attach `req.user.committee_id`

### 2.3 Update `/spmb/me` Response
```json
{
  "success": true,
  "data": {
    "id": 1,
    "nama": "Budi",
    "email": "budi@sekolah.id",
    "tenant_id": "SMP001",
    "tenant_name": "SMP Insan Rabbani",
    "divisions": ["ketua", "verifikator"],
    "committee_id": 5
  }
}
```

### 2.4 Endpoint Authorization Mapping

| Endpoint | Method | Required Division | Middleware |
|----------|--------|-------------------|------------|
| `/admin/spmb/committees` | GET/POST | (Admin Sekolah) | `authenticateSpmbAdmin` |
| `/admin/spmb/committees/:id/divisions` | PUT | (Admin Sekolah) | `authenticateSpmbAdmin` |
| `/admin/spmb/landing/*` | GET/PUT | `media` | `requireSpmbDivision(['media'])` |
| `/admin/spmb/programs` | GET/POST/PUT/DELETE | `media` | `requireSpmbDivision(['media'])` |
| `/admin/spmb/waves` | GET/POST/PUT/DELETE | `media` | `requireSpmbDivision(['media'])` |
| `/admin/spmb/faqs` | GET/POST/PUT/DELETE | `media` | `requireSpmbDivision(['media'])` |
| `/admin/spmb/stats` | GET/POST/PUT/DELETE | `media` | `requireSpmbDivision(['media'])` |
| `/admin/spmb/upload-logo` | POST | `media` | `requireSpmbDivision(['media'])` |
| `/admin/spmb/upload-flyer` | POST | `media` | `requireSpmbDivision(['media'])` |
| `/admin/spmb/students` | GET | `verifikator`, `ketua` | `requireSpmbDivision(['verifikator', 'ketua'])` |
| `/admin/spmb/students/:id` | GET | `verifikator`, `ketua` | `requireSpmbDivision(['verifikator', 'ketua'])` |
| `/admin/spmb/students/:id/verify` | POST | `verifikator` | `requireSpmbDivision(['verifikator'])` |
| `/admin/spmb/students/:id/accept` | POST | `verifikator` | `requireSpmbDivision(['verifikator'])` |
| `/admin/spmb/students/:id/reject` | POST | `verifikator` | `requireSpmbDivision(['verifikator'])` |
| `/admin/spmb/students/:id/payment` | GET/PUT | `bendahara` | `requireSpmbDivision(['bendahara'])` |
| `/admin/spmb/finance/*` | GET/POST | `bendahara` | `requireSpmbDivision(['bendahara'])` |
| `/admin/spmb/summary` | GET | `ketua`, `admin` | `requireSpmbDivision(['ketua'])` + `authenticateSpmbAdmin` |

**Catatan**: Admin sekolah (`authenticateSpmbAdmin`) tetap punya akses penuh ke semua endpoint di tenant mereka. Divisi hanya untuk panitia SPMB.

### 2.5 New Endpoints untuk Finance (Bendahara)

```javascript
// GET /api/admin/spmb/finance/applications - Daftar siswa dengan info pembayaran
// Query: tenant_id, status, wave_id, payment_status
// Response: list siswa + payment_amount, payment_status, wave.registration_fee

// GET /api/admin/spmb/finance/summary - Rekap keuangan SPMB per tenant
// Response: { total_tagihan, total_dibayar, total_partial, per_wave, per_program }

// PUT /api/admin/spmb/finance/applications/:id/payment - Update status pembayaran
// Body: { payment_status: 'partial'|'verified'|'paid', payment_amount, notes }

// POST /api/admin/spmb/finance/transactions - Catat transaksi SPMB (link ke spmb_transactions)
// Body: { tenant_id, application_id, transaction_type, category, amount, description, transaction_date }
```

### 2.6 Central Monitoring (Yayasan) - Tetap pakai `authenticateSpmbAdmin`
- Endpoint `/admin/spmb/summary-all`, `/admin/spmb/students-stats-all`, dll tetap seperti sekarang
- Tambah field `divisions` di response committees jika perlu

---

## 3. Frontend Changes (`public/SPMB/`)

### 3.1 `spmb-dashboard.html` - Portal Navigasi Berbasis Divisi
- Baca `user.divisions` dari `/spmb/me` atau localStorage
- Render menu cards hanya untuk divisi yang dimiliki:
  - `media` → card "Kelola Landing Page" → link ke `spmb-landing-manager.html`
  - `verifikator` → card "Kelola Pendaftar Siswa" → link ke `spmb-applicants.html`
  - `bendahara` → card "Keuangan SPMB" → link ke `spmb-finance.html` (BARU)
  - `ketua` → card "Monitoring SPMB" → link ke `spmb-monitoring.html` (BARU, read-only)
- Jika user punya multi-divisi, tampilkan semua card yang relevan
- Tampilkan badge divisi di profil (misal: "Ketua, Verifikator")

### 3.2 `spmb-landing-manager.html` - Hanya untuk Divisi `media`
- Tambah cek divisi di load: jika user tidak punya divisi `media` DAN bukan admin sekolah → redirect ke dashboard dengan toast "Akses ditolak"
- Sembunyikan tab/action yang tidak relevan (sudah default admin-only untuk programs/waves/faqs/stats)

### 3.3 `spmb-applicants.html` - Hanya untuk Divisi `verifikator` & `ketua`
- Tambah cek divisi di load
- **Verifikator**: lihat tombol "Verifikasi", "Terima" (input iuran), "Tolak"
- **Ketua (read-only)**: lihat daftar, filter, export; **TIDAK** ada tombol aksi verifikasi/terima/tolak
- Admin sekolah tetap full access

### 3.4 `spmb-finance.html` (BARU) - Halaman Khusus Bendahara SPMB
**Fitur:**
- Filter: tenant_id, status, wave_id, payment_status (unpaid/partial/verified/paid)
- Tabel: Nama, NISN, Program, Gelombang, Tagihan (payment_amount/registration_fee), Status Bayar, Aksi
- Aksi per row:
  - `unpaid` → "Konfirmasi Bayar" (modal input jumlah + bukti)
  - `partial` → "Tambah Bayar" / "Verifikasi"
  - `verified` → "Finalisasi (Paid)"
  - `paid` → "Lihat Bukti" / "Cetak Kwitansi"
- Ringkasan atas tabel: Total Tagihan, Total Dibayar, Total Partial, Sisa
- Export Excel/PDF
- Integrasi `spmb_transactions` untuk audit trail

### 3.5 `spmb-monitoring.html` (BARU) - Dashboard Ketua (Read-Only)
- Statistik agregat per divisi:
  - Total pendaftar per status
  - Progress verifikasi (pending → verified)
  - Progress keuangan (unpaid → partial → verified → paid)
  - Progress penerimaan (accepted → enrolled)
- Grafik/tren pendaftaran per hari/minggu
- Export laporan

### 3.6 `spmb-login.html` & `spmb-auth.js` (Shared)
- Login tetap sama (JWT)
- Setelah login, fetch `/spmb/me` untuk dapatkan `divisions`
- Simpan `divisions` ke localStorage
- Redirect ke `spmb-dashboard.html`

### 3.7 Hapus/Nonaktifkan `spmb-register.html`
- Ganti konten jadi halaman info: "Pendaftaran panitia dilakukan oleh admin sekolah. Silakan hubungi operator/TU sekolah Anda."
- Atau redirect ke `spmb-login.html` dengan parameter `?info=register_disabled`

---

## 4. School-Admin Integration (Untuk Membuat Panitia)

> **Asumsi**: Sudah ada halaman `school-admin.html` dengan tab SPMB. Perlu tambah UI di sana.

### 4.1 UI di School-Admin (Tab SPMB → Kelola Panitia)
- Tabel daftar panitia existing (dari `spmb_committees`)
- Tombol "Tambah Panitia" → Modal:
  - Cari guru (dropdown dari `teachers` table filter by tenant)
  - Input nama (auto-fill dari guru)
  - **Multi-select Divisi**: ☑ Ketua ☑ Media ☑ Bendahara ☑ Verifikator
  - Tombol Simpan → POST `/api/admin/spmb/committees`
- Aksi per row: Edit Divisi, Hapus, Toggle Aktif

### 4.2 Endpoint School-Admin (Admin Sekolah)
```javascript
// POST /api/admin/spmb/committees
// Body: { tenant_id, teacher_id, nama, spmb_role, divisions: ['ketua', 'verifikator'], is_active: 1 }
// - Insert ke spmb_committees
// - Insert ke spmb_committee_divisions (loop divisions)

// PUT /api/admin/spmb/committees/:id/divisions
// Body: { divisions: ['media', 'bendahara'] }
// - Delete existing divisions, insert new

// DELETE /api/admin/spmb/committees/:id
// - Soft delete (is_active = 0) atau hard delete
```

---

## 5. Migration & Compatibility

### 5.1 Migration Script (Jalankan saat deploy)
```sql
-- 1. Create pivot table
CREATE TABLE IF NOT EXISTS spmb_committee_divisions (...);

-- 2. Migrate existing spmb_committees.spmb_role ke divisions
-- Mapping: 'ketua'/'pimpinan' → 'ketua', 'media' → 'media', 'bendahara'/'bendahara spmb' → 'bendahara', 'verifikator'/'verifier' → 'verifikator'
INSERT INTO spmb_committee_divisions (committee_id, division)
SELECT id, CASE 
  WHEN LOWER(spmb_role) IN ('ketua','pimpinan','kepala') THEN 'ketua'
  WHEN LOWER(spmb_role) LIKE '%media%' THEN 'media'
  WHEN LOWER(spmb_role) LIKE '%bendahara%' THEN 'bendahara'
  WHEN LOWER(spmb_role) LIKE '%verifikator%' OR LOWER(spmb_role) LIKE '%verifier%' THEN 'verifikator'
  ELSE 'verifikator' -- default fallback
END
FROM spmb_committees WHERE is_active = 1 AND spmb_role IS NOT NULL;

-- 3. Update payment_status enum
ALTER TABLE spmb_student_applications MODIFY COLUMN payment_status 
ENUM('unpaid', 'partial', 'verified', 'paid') DEFAULT 'unpaid';
```

### 5.2 Backward Compatibility
- `spmb_committees.spmb_role` **dibiarkan** (untuk display/legacy)
- Panitia lama tanpa divisi → default `['verifikator']` saat login (fallback di middleware)
- JWT lama tanpa `divisions` → middleware query ke DB real-time

---

## 6. Files to Create / Modify

### New Files
1. `migrations/2026_spmb_divisions.sql` - Migration script
2. `src/middleware/spmbAuth.js` - Middleware division auth (atau tambah di `auth.js`)
3. `public/SPMB/spmb-finance.html` - Halaman bendahara SPMB
4. `public/SPMB/spmb-monitoring.html` - Halaman ketua monitoring
5. `public/SPMB/css/spmb-finance.css` - Style khusus finance (opsional, pakai theme existing)
6. `public/SPMB/js/spmb-finance.js` - Logic finance page (opsional, inline di HTML)

### Modified Files
1. `src/routes/spmb.js` - Update endpoints, tambah middleware division, tambah finance endpoints
2. `src/middleware/auth.js` - Tambah `requireSpmbDivision`, update `authenticateSpmbPanitia`
3. `public/SPMB/spmb-dashboard.html` - Render menu berdasarkan divisi
4. `public/SPMB/spmb-landing-manager.html` - Cek divisi media
5. `public/SPMB/spmb-applicants.html` - Cek divisi verifikator/ketua, hide actions untuk ketua
6. `public/SPMB/spmb-login.html` - Fetch divisions after login
7. `public/SPMB/spmb-register.html` - Disable/ganti jadi info page
8. `server.js` - Jalankan migration `spmb_committee_divisions` table

---

## 7. Testing Checklist

### Per Role/Divisi

| Scenario | Media | Verifikator | Bendahara | Ketua | Admin Sekolah |
|----------|-------|-------------|-----------|-------|---------------|
| Login → Dashboard | ✓ menu landing | ✓ menu applicants | ✓ menu finance | ✓ menu monitoring | ✓ all |
| Akses Landing Manager | ✓ full | ✗ redirect | ✗ redirect | ✓ read-only | ✓ full |
| Akses Applicants | ✗ redirect | ✓ verify/accept/reject | ✗ redirect | ✓ read-only | ✓ full |
| Akses Finance | ✗ redirect | ✗ redirect | ✓ full | ✓ read-only | ✓ full |
| Akses Monitoring | ✗ redirect | ✗ redirect | ✗ redirect | ✓ read-only | ✓ full |
| Multi-divisi user | ✓ semua menu yg dimiliki | | | | |

### Edge Cases
- [ ] Panitia tanpa divisi (legacy) → default verifikator
- [ ] Panitia multi-divisi (ketua + verifikator) → dua menu muncul
- [ ] Admin sekolah create panitia dengan divisi kosong → error validasi
- [ ] Bendahara update payment_status: unpaid → partial → verified → paid
- [ ] Verifikator accept siswa → auto-create student + iuran bulanan
- [ ] Transaksi SPMB tercatat di `spmb_transactions` dengan `application_id`
- [ ] Tenant isolation: panitia tenant A tidak bisa akses data tenant B
- [ ] JWT expired → redirect login
- [ ] Central admin (YPWILUTIM) bisa lihat semua tenant

---

## 8. Rollout Steps

1. **Migration DB** (dev/staging dulu)
2. **Backend**: Tambah middleware, update routes, tambah finance endpoints
3. **Frontend**: Update dashboard, buat finance & monitoring pages, update existing pages
4. **School-Admin**: Tambah UI kelola panitia + divisi
5. **Test** semua role di staging
6. **Deploy** production dengan migration

---

## 9. Out of Scope (Future)
- Notifikasi WA/Email otomatis saat status berubah
- Integrasi payment gateway (Midtrans) untuk auto-verify pembayaran
- Export PDF kwitansi otomatis
- Mobile app untuk panitia
- Audit log detail per aksi user