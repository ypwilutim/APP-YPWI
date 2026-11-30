# YPWI Lutim - Sistem Informasi Kehadiran & Evaluasi Guru

**Versi:** 1.0.0  
**Tech Stack:** Node.js + Express + MySQL | HTML/CSS/JS Frontend  
**Organisasi:** Yayasan Pendidikan Wahidiyah Islam (YPWI) Lutim

---

## DAFTAR ISI

1. [Gambaran Umum](#gambaran-umum)
2. [Fitur Utama](#fitur-utama)
3. [Arsitektur & Struktur Proyek](#arsitektur--struktur-proyek)
4. [Role & Hak Akses Pengguna](#role--hak-akses-pengguna)
5. [Database Schema](#database-schema)
6. [Instalasi & Konfigurasi](#instalasi--konfigurasi)
7. [Menjalankan Aplikasi](#menjalankan-aplikasi)
8. [API Endpoints](#api-endpoints)
9. [Fitur Detail per Modul](#fitur-detail-per-modul)
10. [WhatsApp Integration](#whatsapp-integration)
11. [Google Drive Integration](#google-drive-integration)
12. [Deployment](#deployment)
13. [Troubleshooting](#troubleshooting)

---

## GAMBARAN UMUM

YPWI Lutim adalah sistem informasi terintegrasi untuk mengelola kehadiran guru, evaluasi kinerja, penggajian, SPMB (Seleksi Penerimaan Mahasiswa Baru), Surat Keputusan (SK) Guru, Pundi Sedekah, SDM (Sumber Daya Manusia), dan pembayaran SPP siswa di lingkungan Yayasan Pendidikan Wahidiyah Islam Lutim.

Sistem ini mendukung **multi-tenant** (multi-sekolah/unit) dengan arsitektur berbasis assignment guru ke unit kerja, sehingga satu guru bisa memiliki tugas di beberapa sekolah sekaligus dengan jabatan yang berbeda.

### Modul Utama:
1. **Absensi Guru** - GPS-based attendance dengan validasi radius sekolah
2. **Evaluasi Kinerja** - Auto-evaluasi dari kehadiran + evaluasi manual
3. **Penggajian (Payroll)** - Slip gaji komponen lengkap + BSI export
4. **SPMB** - Pendaftaran panitia & siswa baru multi-gelombang
5. **SK Guru** - Generate Surat Keputusan (PDF/DOCX) dengan nomor otomatis
6. **Pundi Sedekah** - Manajemen donatur & WhatsApp broadcast
7. **SDM Dashboard** - Dashboard Direktur SDM dengan KPI & attendance analytics
8. **Pembayaran SPP** - Invoice internal + Midtrans/Xendit/Doku gateway
9. **WhatsApp Integration** - Baileys (WhatsApp Web) + Meta Business API

---

## FITUR UTAMA

### 🔐 Autentikasi & Otorisasi
- JWT-based authentication (30 hari expiry)
- Role-based access: `guru`, `admin`, `ketua_yayasaan`, `kepala_sekolah`, `pimpinan_pondok`, `bendahara`, `sdm_pusat`, `sdm_sekolah`, `spmb_panitia`, `parent`
- Assignment-based tenant access (guru bisa akses data sekolah sesuai assignment)
- Forgot password via email OTP
- Profile completion flow untuk user baru

### 📍 Absensi Berbasis Lokasi (GPS)
- Validasi radius sekolah (default 200m, configurable per tenant)
- Support **Dinas Luar** (absen di unit lain yang terdekat)
- Multiple attendance rules per tenant (jam masuk/pulang, hari kerja)
- Central rules support (aturan global berdasarkan `tipe_unit`: sekolah/pondok/madrasah)
- Selfie upload opsional
- Offline attendance support (localStorage sync)
- WhatsApp & Email notifikasi real-time

### 👥 Manajemen Guru & Tenant
- CRUD guru lengkap (data pribadi, kepegawaian, gaji, dokumen)
- Teacher assignments ke multiple tenant dengan jabatan berbeda
- Validasi jabatan SDM: `YPWILUTIM` = SDM Pusat, sekolah lain = SDM Sekolah
- Import/Export guru via Excel
- Foto profil, KTP, KK, Ijazah upload + Google Drive backup
- Scan ID generation untuk QR attendance

### 📊 Evaluasi Kinerja
- Auto-evaluasi dari attendance rate (bulanan)
- Skoring: ≥95%=5.0, 90-94%=4.5, 85-89%=4.0, 80-84%=3.5, 75-79%=3.0, 70-74%=2.5, 65-69%=2.0, <65%=1.0
- Evaluasi manual multi-kategori (kehadiran, disiplin, profesionalisme, komunikasi, kepemimpinan)
- Ringkasan per unit & yayasan-wide

### 💰 Penggajian (Payroll)
**Komponen Gaji:**
- Gaji Pokok + Tunj. Kinerja + Tunj. Umum + Tunj. Istri + Tunj. Anak
- Tunj. Kepala Sekolah + Tunj. Wali Kelas + Honor Bendahara + Tunj. Kehadiran
- Potongan (manual + otomatis dari absensi)

**Fitur:**
- Override gaji per-unit (teacher_assignments)
- Deduction settings global (terlambat, izin, sakit, tanpa keterangan, tidak hadir)
- Generate slip gaji bulanan (simpan ke tabel `payroll`)
- History payroll dengan filter periode
- Import gaji dari Excel
- Email slip gaji individual/bulk
- **BSI Export** (format CUZ untuk transfer massal)

### 📝 SPMB (Seleksi Penerimaan Mahasiswa Baru)
- Public landing page konfigurasi per sekolah (program, gelombang, FAQ, statistik)
- Pendaftaran panitia (dengan approval admin → akun login panitia)
- Pendaftaran siswa (upload foto, KK, akta, ijazah, rapor)
- Verifikasi & enrollment otomatis ke tabel `students`
- Upload logo & flyer ke Google Drive
- WhatsApp notifikasi untuk panitia & calon siswa

### 📄 Surat Keputusan (SK) Guru
- Generate SK: Baru, Kembali, Honor, Kontrak, Tetap, Pimpinan, Jabatan
- Nomor surat otomatis: `QR.{nomor}/{tenant_code}/YPWI-LT/{bulan_romawi}/{tahun_hijriah}`
- Sequence global per tahun Hijriah (anti-duplikat)
- Template HTML + DOCX (docxtemplater)
- PDF generation via PDFKit (no Chrome dependency)
- Google Drive archive otomatis (folder per sekolah/tahun)
- Manual verified flag untuk guru belum memenuhi syarat masa kerja
- Preview sebelum generate
- Bulk generate dengan progress tracking (persistent di DB)

### 🤲 Pundi Sedekah
- Manajemen Donatur Aktif & Calon Donatur (Prospek)
- Import calon donatur via CSV/Excel
- WhatsApp Broadcast via **Meta WhatsApp Business API** (template `pundi_ceria` approved)
- Template params: `nama_siswa`, `nama_sekolah_atau_yayasan`, `link_konfirmasi`
- Halaman konfirmasi donatur publik (`konfirmasi-pundi.html`)
- Riwayat pengiriman WhatsApp dengan status terkirim/gagal
- Bulk send ke calon donatur terpilih/semua

### 📈 SDM Dashboard (Direktur SDM)
- **Stats Overview**: total guru, aktif, hadir hari ini, terlambat, izin, KPI summary
- **Attendance Chart**: weekly (7 hari) & monthly (12 bulan) - tepat waktu vs terlambat
- **KPI Summary**: by jabatan, by sekolah, by indikator (dengan completion rate & avg score)
- **Teacher List**: filter tenant, jabatan, status kepegawaian, search, pagination
- **Attendance Logs**: filter tanggal, status, jenis, guru, tenant
- **Manual Attendance**: input absensi manual per bulan (support leave requests)
- **SDM Access Management**: SDM Pusat (YPWILUTIM) assign/revoke SDM Sekolah

### 💳 Pembayaran SPP (Payments)
- Internal invoice management (create, approve, reject, cancel)
- Batch generate monthly invoices
- Payment gateway integration: **Midtrans (Snap)**, **Xendit (VA)**, **Doku**
- Public invoice status check (no auth)
- Payment reminder WhatsApp ke wali murid
- Summary by school & overall
- Payment settings per tenant (monthly amount, due day)
- Gateway configuration per tenant

### 👨‍👩‍👧‍👦 Parent Portal
- Login via nomor WhatsApp (OTP-less)
- View multiple anak (siswa)
- Tagihan SPP per anak
- Riwayat pembayaran

### 📱 WhatsApp Integration
- **Baileys (WhatsApp Web)**: Primary sender, QR code pairing, multi-device support
- **Meta WhatsApp Business API**: Template-based untuk Pundi Sedekah & notifikasi resmi
- Auto-reconnect & session persistence (`src/waha-auth/`)
- Format nomor Indonesia (08xx → 628xx)
- Islamic greeting format (Ustadz/Ustadzah)

---

## ARSITEKTUR & STRUKTUR PROYEK

```
APP-YPWI/
├── server.js                    # Main backend entry point (~3950 lines)
├── db.js                        # MySQL connection pool (mysql2/promise)
├── package.json
├── .env                         # Environment variables (tidak di-commit)
├── STRUCTURE_AND_ARCHITECTURE.md # Dokumentasi arsitektur detail
├── migrations/                  # SQL migration files (auto-run on startup)
├── public/                      # Static frontend files
│   ├── login.html
│   ├── dashboard.html           # Guru dashboard (1289 lines)
│   ├── master-dashboard.html    # Ketua Yayasan (8 tabs)
│   ├── school-admin.html        # Admin sekolah
│   ├── admin-dashboard.html     # Admin dashboard
│   ├── evaluation-dashboard.html
│   ├── sdm-dashboard.html       # Direktur SDM
│   ├── bendahara-dashboard.html # Bendahara YPWILUTIM
│   ├── bendahara-sekolah.html   # Bendahara sekolah
│   ├── complete-profile.html    # Profile completion
│   ├── konfirmasi-pundi.html    # Konfirmasi donatur publik
│   ├── spmb-landing.html        # SPMB public landing
│   ├── parent-portal.html       # Parent portal (anakku subdomain)
│   ├── landing.html             # Payment landing (payment subdomain)
│   ├── css/, js/, assets/
├── src/
│   ├── routes/                  # Modular route files
│   │   ├── absensi.js           # Attendance routes
│   │   ├── admin.js             # Admin: tenants, teachers, rules, locations, scanner
│   │   ├── auth.js              # Login, profile, forgot password, parent login
│   │   ├── bsi-import.js        # BSI statement import
│   │   ├── chat.js              # Chat internal
│   │   ├── doku.js              # Doku payment gateway
│   │   ├── employment-rules.js  # Aturan kepegawaian
│   │   ├── idcard.js            # ID card generator
│   │   ├── kafalah.js           # Kafalah (tunjangan jabatan)
│   │   ├── midtrans.js          # Midtrans Snap integration
│   │   ├── notifications.js     # Notification scheduler
│   │   ├── paktaIntegritas.js   # Pakta integritas
│   │   ├── parent.js            # Parent portal routes
│   │   ├── payroll.js           # Payroll & BSI export
│   │   ├── paymentSettings.js   # Payment admin settings
│   │   ├── payments.js          # Internal invoices & gateways
│   │   ├── pundi-sedekah.js     # Pundi Sedekah + WA broadcast
│   │   ├── scanner.js           # QR scanner device management
│   │   ├── sdm.js               # SDM KPI & indicators
│   │   ├── sdm-dashboard.js     # SDM Dashboard analytics
│   │   ├── sdm-kpi.js           # SDM KPI management
│   │   ├── sk-guru.js           # Surat Keputusan Guru
│   │   ├── spmb.js              # SPMB routes
│   │   ├── spp-summary.js       # SPP summary reports
│   │   ├── tahun-ajaran.js      # Tahun ajaran management
│   │   ├── treasurer.js         # Bendahara routes
│   │   ├── waha.js              # WhatsApp (Baileys) management
│   │   ├── wali-kelas.js        # Wali kelas routes
│   │   ├── whatsapp.js          # WhatsApp CS routes
│   │   ├── whatsapp-inbound.js  # Inbound WhatsApp handling
│   │   ├── whatsapp-webhook.js  # Meta WA webhook
│   │   └── xendit.js            # Xendit VA integration
│   ├── middleware/
│   │   ├── auth.js              # JWT verify, role/tenant access helpers
│   │   └── logger.js            # Request/response logging to file
│   └── utils/
│       ├── billing.js           # Billing & invoice helpers
│       ├── dateUtils.js         # Date helpers (isDayMatch)
│       ├── geminiOcr.js         # KTP OCR via Gemini API
│       ├── generateSkPdf.js     # PDFKit SK generation
│       ├── googleDrive.js       # Google Drive API (backup files)
│       ├── skPdfTemplate.js     # SK HTML template builder
│       ├── whatsappBaileys.js   # Baileys WhatsApp client
│       └── whatsappTemplate.js  # Meta WA template helpers
├── SKTEMPLATE/                  # SK templates (HTML + DOCX)
├── template/                    # Import templates (BSI, VA, KTP)
├── logs/                        # Application logs (app.log)
├── selfie/                      # Selfie uploads
├── public/uploads/              # Teacher photos, documents
└── migrations/                  # SQL migration files
```

---

## ROLE & HAK AKSES PENGUNA

| Role | Login Redirect | Dashboard Akses | Fitur Khusus |
|------|----------------|-----------------|--------------|
| **guru** | `dashboard.html` | Personal attendance, history | Absensi GPS, lihat evaluasi sendiri, request izin |
| **admin** | `school-admin.html` | Kelola sekolah assignment | CRUD guru, aturan absensi, lokasi, scanner, SPMB admin |
| **ketua_yayasaan** | `dashboard.html` + `master-dashboard.html` | Master dashboard (8 tabs) | Lihat semua sekolah, evaluasi yayasan, assign kepala sekolah |
| **kepala_sekolah** | `dashboard.html` + `evaluation-dashboard.html` | Evaluasi guru unitnya | Auto/manual evaluasi, lihat attendance unit |
| **pimpinan_pondok** | `dashboard.html` + `evaluation-dashboard.html` | Evaluasi guru unitnya | Sama dengan kepala sekolah |
| **bendahara** (YPWILUTIM) | `bendahara-dashboard.html` | Full bendahara dashboard | Payroll, invoice, payment gateway, BSI export |
| **bendahara** (sekolah) | `bendahara-sekolah.html` | Limited bendahara dashboard | Invoice & payment sekolah sendiri |
| **sdm_pusat** (YPWILUTIM) | `sdm-dashboard.html` | SDM Dashboard all schools | KPI all, attendance all, assign SDM Sekolah |
| **sdm_sekolah** | `sdm-dashboard.html` | SDM Dashboard unit sendiri | KPI unit, attendance unit, manual attendance |
| **spmb_panitia** | SPMB panel | SPMB registrations | Verifikasi pendaftar, accept/reject |
| **parent** | `anakku-portal.html` | Parent portal | Tagihan anak, riwayat bayar |

### Assignment Jabatan (teacher_assignments.jabatan_di_unit):
- `guru` / `guru mapel` / `wali kelas` / `wakasek` → akses guru biasa
- `tu` / `tatausaha` / `operator` / `ta` / `admin` / `bendahara` → akses admin sekolah
- `kepala_sekolah` / `pimpinan_pondok` / `ketua` → akses evaluasi
- `sdm` (di YPWILUTIM) → **SDM Pusat** (akses semua sekolah)
- `sdm` (di sekolah lain) → **SDM Sekolah** (hanya unitnya)
- `spmb_panitia` → akses panel SPMB

---

## DATABASE SCHEMA

### Core Tables:

```sql
-- Users & Authentication
users (
  id, username, password, role, tenant_id, guru_id, 
  is_profile_complete, is_default_password, created_at
)

-- Teacher Master Data
teachers (
  id, nama, nik, nip, tempat_lahir, tanggal_lahir, jenis_kelamin,
  alamat, no_wa, email, status_kepegawaian, tmt, status_aktif,
  link_foto, link_ktp, link_kk, link_ijazah, scan_id,
  -- Payroll fields
  gaji_pokok, tunj_kinerja, tunj_umum, tunj_istri, tunj_anak,
  tunj_kepala_sekolah, tunj_wali_kelas, honor_bendahara, tunj_kehadiran, potongan,
  -- Bank
  BANK, nomor_rekening,
  -- Google Drive metadata
  drive_profile_folder_id, drive_foto_file_id, drive_foto_web_view_link,
  drive_ktp_file_id, drive_ktp_web_view_link, drive_kk_file_id, drive_kk_web_view_link,
  drive_ijazah_file_id, drive_ijazah_web_view_link,
  pendidikan_terakhir, pendidikan_kode, tahun_masuk, ransportasi, subsidi, privat, biaya_lain, biaya_lain_nama
)

-- Assignments (Many-to-Many Teacher-Tenant)
teacher_assignments (
  id, teacher_id, tenant_id, jabatan_di_unit, 
  is_paid, gaji_pokok, tunj_kinerja, tunj_umum, tunj_istri, tunj_anak,
  tunj_kepala_sekolah, tunj_wali_kelas, honor_bendahara, tunj_kehadiran, potongan,
  tahun_ajaran_id, created_at
)

-- Attendance
attendance_logs (
  id, teacher_id, tenant_id, jenis (masuk/pulang),
  status (tepat_waktu/terlambat/izin/sakit/dinas_luar/cuti/alpha),
  waktu_scan, waktu_absen, metode, dinas_luar, kegiatan_dinas,
  selfie_url, latitude, longitude, rule_id, created_at
)

-- Tenants (Schools/Units)
tenants (
  tenant_id, nama_sekolah, alamat, latitude, longitude, location_radius,
  location_name, absensi_method, use_central_rules, tipe_unit,
  bank_account_number, bank_account_name
)

-- Sub-locations per tenant
tenant_locations (
  id, tenant_id, location_name, latitude, longitude, location_radius, is_active, use_central_rules
)

-- Attendance Rules
attendance_rules (
  id, tenant_id (NULL=central), tipe_unit, tipe (Datang/Pulang),
  jam_mulai, jam_selesai, keterangan, status_log, hari
)

-- Evaluations
evaluations (
  id, teacher_id, evaluator_id, tenant_id, score, category,
  notes, evaluation_date
)

teacher_attendance_stats (
  id, teacher_id, tenant_id, month, total_days, present_days,
  late_days, alpha_days, attendance_rate
)

-- Payroll
payroll (
  id, teacher_id, tenant_id, periode, gaji_pokok, tunj_kinerja, tunj_umum,
  tunj_istri, tunj_anak, tunj_kepala_sekolah, tunj_wali_kelas, honor_bendahara,
  tunj_kehadiran, potongan, total_gaji, hadir, terlambat, izin, sakit,
  tanpa_keterangan, tidak_hadir, dinas_luar, cuti, created_by, created_at
)

payroll_settings (id, potongan_terlambat, potongan_izin, potongan_sakit, potongan_tanpa_keterangan, potongan_tidak_hadir, tunj_kehadiran)

payment_admin_settings (subject_type, subject_id, tenant_id, biaya_admin_va)

-- SK Guru
sk_guru (
  id, teacher_id, tenant_id, tahun_ajaran_id, no_surat, tentang, ttl, tmt, pt, niy,
  unit, bh, bm, jabatan, status, tentag_type, tgl_mulai, tgl_selesai, periode,
  manual_verified, drive_file_id, drive_file_name, drive_folder_id, drive_web_view_link, drive_uploaded_at,
  created_at
)

sk_global_sequence (hijri_year, last_number)

sk_bulk_progress (job_id, total, processed, percentage, current, status, started_at, completed_at, generated, skipped, errors)

-- SPMB
spmb_settings (tenant_id, is_open, judul_flyer, keterangan_flyer, no_wa, primary_color, accent_color, school_name, school_tagline, logo_url, flyer_url)

spmb_programs (id, tenant_id, program_name, description, quota, is_active)

spmb_waves (id, tenant_id, wave_number, wave_name, registration_start, registration_end, max_participants, is_active)

spmb_registrations (panitia registration dengan file upload)

spmb_committees (approved panitia linked to teacher)

spmb_student_applications (student registration dengan file upload)

spmb_faqs, spmb_stats

-- Pundi Sedekah
donatur_pundi_ceria (id, nama_donatur, no_wa, nama_siswa, kelas, sekolah_yayasan, status)

calon_donatur_pundi_ceria (id, nama_calon_donatur, no_wa, nama_siswa, kelas, sekolah_yayasan, keterangan, status)

wa_pundi_history (id, tujuan, nama_penerima, nomor, pesan, template, status, message_id, error_message)

-- Payments
payment_invoices (id, tenant_id, student_id, invoice_number, amount, description, periode, status, due_date, notes, metadata, paid_at, paid_amount, payment_method, payment_channel, approved_by, approved_at, payment_proof_url)

payment_status_history (id, invoice_id, old_status, new_status, changed_by, changed_by_type, notes)

payment_settings (tenant_id, monthly_amount, due_day)

payment_gateways (tenant_id, gateway, api_key, api_secret, client_key, is_active, config)

payment_transactions (id, tenant_id, student_id, gateway, external_id, amount, status, payment_method, description, metadata, paid_at)

parents (id, nama_orang_tua, nik, no_wa, email, alamat, pekerjaan, penghasilan, jumlah_tanggungan)

students (id, tenant_id, nisn, nis, nama_siswa, jenis_kelamin, tempat_lahir, tanggal_lahir, agama, kewarganegaraan, alamat, golongan_darah, tingkatan, nama_kelas, jenis_kelas, status, parent_id, nama_orang_tua, no_wa_ortu, email_ortu, pekerjaan_ayah, pekerjaan_ibu, penghasilan_orang_tua, jumlah_tanggungan, biaya_masuk, iuran_bulanan, biaya_lain, ransportasi, subsidi, privat, biaya_lain_nama, tanggal_masuk, tahun_masuk, biaya_admin_va)

-- Leave Requests
leave_requests (id, teacher_id, jenis, keterangan, tanggal_mulai, tanggal_selesai, status, tenant_id, created_at)

-- Scanner Devices
scanner_devices (id, device_id, tenant_id, school_name, device_name, registration_token, status, last_seen, created_at)

qr_attendance_logs (id, device_id, teacher_id, scan_time, status)

-- KPI (SDM)
kpi_indicators (id, nama, kategori, bobot, target_default, urutan, aktif)

kpi_periods (id, nama, tanggal_mulai, tanggal_selesai, status)

kpi_scores (id, period_id, teacher_id, tenant_id, indicator_id, nilai_aktual, target, pencapaian, skor)

kpi_templates (id, nama, jabatan_kategori, is_default)

-- Notifications
notification_templates (id, name, channel, subject, template, is_active)

notification_logs (id, template_id, recipient_type, recipient_id, tenant_id, subject, message, status, error_message, sent_at)

-- Profile Access Requests
profile_access_requests (id, session_id, requester_name, requester_email, reason, status, approved_by, approved_at, notes, selfie_url, ktp_url, ktp_nik, ktp_nama, ktp_alamat, verification_status, matched_teacher_id, matched_user_id, verification_token)

-- Email Logs
email_logs (id, from_email, to_email, cc, bcc, subject, category, related_id, status, message_id, error_message, body_text, body_html, has_attachments, is_read, sent_at, created_at)
```

---

## INSTALASI & KONFIGURASI

### Prasyarat
- Node.js 18+ 
- MySQL 8.0+ / MariaDB 10.5+
- npm / yarn

### 1. Clone & Install Dependencies
```bash
git clone <repository-url>
cd APP-YPWI
npm install
```

### 2. Konfigurasi Environment (.env)
Buat file `.env` di root project:

```env
# Database
DB_HOST=localhost
DB_PORT=3306
DB_USER=root
DB_PASSWORD=your_password
DB_NAME=ypwi_absensi

# JWT
JWT_SECRET=your-super-secret-key-min-32-chars

# Server
PORT=3000

# Email (Nodemailer)
EMAIL_ENABLED=true
EMAIL_HOST=smtp.yourprovider.com
EMAIL_PORT=465
EMAIL_USER=noreply@yourdomain.com
EMAIL_PASS=your_email_password

# WhatsApp (Baileys)
WHATSAPP_ENABLED=true

# WhatsApp Meta Business API (untuk Pundi Sedekah & template)
META_WHATSAPP_TOKEN=your_meta_access_token
META_WHATSAPP_PHONE_ID=your_phone_number_id
META_WHATSAPP_APP_ID=your_app_id
META_WHATSAPP_APP_SECRET=your_app_secret

# Google Drive (backup dokumen guru)
GOOGLE_DRIVE_ENABLED=true
GOOGLE_DRIVE_CLIENT_ID=your_client_id
GOOGLE_DRIVE_CLIENT_SECRET=your_client_secret
GOOGLE_DRIVE_REFRESH_TOKEN=your_refresh_token
GOOGLE_DRIVE_ROOT_FOLDER_ID=your_root_folder_id

# Payment Gateways
MIDTRANS_SERVER_KEY=your_midtrans_server_key
MIDTRANS_CLIENT_KEY=your_midtrans_client_key
MIDTRANS_IS_PRODUCTION=false

XENDIT_API_KEY=your_xendit_api_key
XENDIT_CALLBACK_TOKEN=your_callback_token

DOKU_CLIENT_ID=your_doku_client_id
DOKU_SHARED_KEY=your_doku_shared_key

# Pundi Sedekah
PUNDI_APP_URL=https://app.ypwilutim.com

# Remove.bg (untuk ID card background removal)
REMOVE_BG_API_KEY=your_remove_bg_key

# Gemini OCR (untuk KTP scanning)
GEMINI_API_KEY=your_gemini_api_key

# Web Push (notifikasi browser)
VAPID_PUBLIC_KEY=your_vapid_public_key
VAPID_PRIVATE_KEY=your_vapid_private_key
VAPID_SUBJECT=mailto:admin@ypwilutim.com
```

### 3. Database Setup
```bash
# Buat database
mysql -u root -p -e "CREATE DATABASE ypwi_absensi CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"

# Jalankan migrasi (otomatis saat server start)
# Atau manual: mysql -u root -p ypwi_absensi < struktur_db_local.sql
```

### 4. Build Frontend Assets (TailwindCSS)
```bash
npm run build:css
```

### 5. Setup Upload Directories
```bash
mkdir -p public/uploads public/uploads/access-requests public/uploads/registrations public/uploads/spmb selfie logs
```

---

## MENJALANKAN APLIKASI

### Development
```bash
npm run dev
# atau
nodemon server.js
```

### Production
```bash
npm start
# atau dengan PM2
pm2 start server.js --name ypwi-lutim
```

### Docker (via docker-compose.waha.yml untuk WAHA)
```bash
docker-compose -f docker-compose.waha.yml up -d
```

---

## API ENDPOINTS

### Auth
```
POST   /api/auth/login                    # Login guru/admin
POST   /api/auth/logout                   # Logout
PUT    /api/profile                       # Update profile completion
PUT    /api/profile-complete/:teacherId   # Public profile completion
POST   /api/forgot-password/send-otp      # Kirim OTP email
POST   /api/forgot-password/reset         # Reset password via OTP
PUT    /api/auth/update-email             # Update email
POST   /api/parent/login                  # Parent login via WA
POST   /api/change-password               # Ganti password (auth)
```

### Attendance (Guru)
```
POST   /api/attendance                    # Absen masuk/pulang (dengan selfie)
GET    /api/attendance-history            # Riwayat absensi guru
GET    /api/attendance-rules              # Aturan absensi (tenant + central)
GET    /api/dashboard                     # Dashboard summary guru
GET    /api/teacher/info                  # Info guru + assignments
GET    /api/teacher-assignments           # Assignment guru
GET    /api/leave-requests                # Riwayat izin guru
POST   /api/leave-request                 # Ajukan izin
GET    /api/units/nearby                  # Cari unit terdekat (GPS)
GET    /api/units/all                     # Semua unit (tenant + sub-locations)
```

### Attendance (Admin)
```
GET    /api/admin/attendance-logs         # Log absensi (filter tanggal/status/tenant)
GET    /api/admin/attendance-monthly      # Rekap bulanan per guru
GET    /api/admin/attendance-export-pdf   # Export PDF rekap absensi
GET    /api/summary/all-units             # Summary hadir semua unit (ketua/admin)
GET    /api/summary/unit-teachers         # Guru per status di unit
POST   /api/admin/manual-attendance       # Input absensi manual (SDM)
GET    /api/sdm-dashboard/manual-attendance-monthly  # Grid absensi manual bulanan
```

### Teacher Management (Admin)
```
GET    /api/admin/teachers                # List guru (paginated, search, filter)
POST   /api/admin/teachers                # Tambah guru + assignment
GET    /api/admin/teachers/:id            # Detail guru
PUT    /api/admin/teachers/:id            # Update guru + assignment
DELETE /api/admin/teachers/:id            # Soft delete (nonaktifkan)
GET    /api/admin/tenant-teachers/:tenantId  # Guru per tenant dengan completion status
POST   /api/upload-profile-photo          # Upload foto profil (guru sendiri)
POST   /api/admin/teachers/:id/assignments  # Assign guru ke unit
DELETE /api/admin/teachers/:id/assignments  # Hapus assignment
GET    /api/teachers/assignments/bulk     # Bulk assignments
```

### Tenant & Rules (Admin)
```
GET    /api/admin/tenants                 # List tenants
POST   /api/admin/tenants                 # Buat tenant baru
GET    /api/admin/tenants/:tenantId       # Detail tenant
PUT    /api/admin/tenants/:tenantId       # Update tenant (koordinat, radius, tipe_unit)
GET    /api/admin/rules                   # Aturan absensi (tenant/central)
POST   /api/admin/rules                   # Buat aturan
PUT    /api/admin/rules/:id               # Update aturan
DELETE /api/admin/rules/:id               # Hapus aturan
GET    /api/admin/tenant-locations        # Sub-locations
POST   /api/admin/tenant-locations        # Buat sub-location
PUT    /api/admin/tenant-locations/:id    # Update sub-location
DELETE /api/admin/tenant-locations/:id    # Hapus sub-location
```

### Evaluations
```
GET    /api/evaluations/my-evaluations    # Evaluasi guru sendiri
GET    /api/evaluations/summary           # Summary per unit
GET    /api/evaluations/all               # Semua evaluasi (admin)
GET    /api/evaluations/yayasan-summary   # Summary yayasan-wide
POST   /api/evaluations                   # Buat evaluasi manual
POST   /api/evaluations/auto-calculate    # Auto evaluasi dari attendance
```

### Payroll
```
GET    /api/admin/payroll/settings        # Data payroll per bulan (dengan attendance)
GET    /api/admin/payroll/deduction-settings  # Pengaturan potongan global
PUT    /api/admin/payroll/deduction-settings  # Update potongan global
PUT    /api/admin/teachers/:id/salary     # Update komponen gaji guru
PUT    /api/admin/teachers/:id/salary-field # Update single field gaji
POST   /api/admin/payroll/generate        # Generate & simpan slip gaji bulanan
GET    /api/admin/payroll/history         # History payroll
POST   /api/admin/payroll/import          # Import gaji dari Excel
GET    /api/admin/payroll/bsi-export      # Export BSI format CUZ
POST   /api/admin/payroll/send-slip-email # Kirim slip email individual
POST   /api/admin/payroll/send-bulk       # Kirim slip email bulk
POST   /api/admin/payroll/send-selected-emails # Kirim slip email terpilih
GET    /api/admin/tenants                 # Tenants untuk payroll dropdown
```

### SPMB
```
GET    /api/spmb/landing/:tenantId        # Public landing page data
GET    /api/admin/spmb/summary            # Summary panitia & pendaftar
GET    /api/admin/spmb/committees/active  # Panitia aktif
GET    /api/admin/spmb/public-info        # Config publik
GET    /api/admin/spmb/config/:tenantId   # Config admin
PUT    /api/admin/spmb/config/:tenantId   # Update config
GET    /api/admin/spmb/landing/:tenantId  # Landing admin (programs, waves, FAQs, stats)
PUT    /api/admin/spmb/landing/:tenantId  # Update landing
POST   /api/spmb/register                 # Daftar panitia (upload file)
POST   /api/spmb/auth/login               # Login panitia
GET    /api/spmb/me                       # Profil panitia
GET    /api/spmb/committees/active        # Panitia saya
GET    /api/admin/spmb/registrations      # List pendaftar panitia
POST   /api/admin/spmb/registrations/:id/approve  # Approve panitia
POST   /api/admin/spmb/registrations/:id/reject   # Reject panitia
POST   /api/spmb/student/apply            # Daftar siswa (public)
GET    /api/spmb/student/status/:id       # Cek status pendaftaran
GET    /api/admin/spmb/students           # List pendaftar siswa
GET    /api/admin/spmb/students/:id       # Detail siswa
POST   /api/admin/spmb/students/:id/verify  # Verifikasi siswa
POST   /api/admin/spmb/students/:id/accept  # Terima & enroll ke students
POST   /api/admin/spmb/students/:id/reject  # Tolak siswa
POST   /api/admin/spmb/upload-logo/:tenantId  # Upload logo (Drive)
POST   /api/admin/spmb/upload-flyer/:tenantId # Upload flyer (Drive)
GET    /api/spmb/panitia-status           # Cek status panitia user
```

### SK Guru
```
GET    /api/sk-guru/teachers/:id/data     # Data guru untuk generate SK
POST   /api/sk-guru/generate              # Generate SK (PDF/DOCX)
POST   /api/sk-guru/preview               # Preview SK data
GET    /api/sk-guru/list                  # List SK (paginated, search, filter)
GET    /api/sk-guru/last-number           # Nomor SK terakhir
GET    /api/sk-guru/file/:skId            # Download SK (pdf/docx)
DELETE /api/sk-guru/:id                   # Hapus SK (reset sequence)
```

### Pundi Sedekah
```
GET    /api/pundi-sedekah/                # List donatur aktif
GET    /api/pundi-sedekah/calon-donatur   # List calon donatur
POST   /api/pundi-sedekah/calon-donatur   # Tambah calon donatur
PUT    /api/pundi-sedekah/calon-donatur/:id # Update calon donatur
DELETE /api/pundi-sedekah/calon-donatur/:id # Hapus calon donatur
GET    /api/pundi-sedekah/whatsapp-templates  # List template Meta WA
GET    /api/pundi-sedekah/whatsapp-status     # Status koneksi Meta WA
POST   /api/pundi-sedekah/whatsapp-send       # Kirim WA (template/bebas)
POST   /api/pundi-sedekah/whatsapp-send-bulk  # Bulk WA ke calon donatur
GET    /api/pundi-sedekah/whatsapp-history    # Riwayat pengiriman WA
DELETE /api/pundi-sedekah/whatsapp-history    # Hapus riwayat
POST   /api/pundi-sedekah/calon-donatur/csv-import  # Import calon donatur CSV
POST   /api/pundi-sedekah/broadcast       # Broadcast ke donatur aktif
POST   /api/pundi-sedekah/csv-import      # Import donatur CSV (file path)
GET    /api/pundi-sedekah/registrasi      # Cek status donatur (GET)
POST   /api/pundi-sedekah/registrasi      # Registrasi donatur baru (POST)
GET    /api/pundi-sedekah/donatur/:id     # Detail donatur
POST   /api/pundi-sedekah/                # Tambah donatur manual
```

### SDM Dashboard
```
GET    /api/sdm-dashboard/stats           # Stats overview
GET    /api/sdm-dashboard/attendance-chart # Chart kehadiran (weekly/monthly)
GET    /api/sdm-dashboard/kpi-summary     # KPI summary (by jabatan/sekolah/indikator)
GET    /api/sdm-dashboard/teacher-list    # List guru (filter, pagination)
GET    /api/sdm-dashboard/tenants         # Tenants accessible
GET    /api/sdm-dashboard/jabatan-list    # List jabatan
GET    /api/sdm-dashboard/attendance-logs # Log kehadiran (filter)
GET    /api/sdm-dashboard/access/candidates # Guru kandidat SDM access
GET    /api/sdm-dashboard/access/list     # List assignment SDM
POST   /api/sdm-dashboard/access          # Berikan akses SDM
DELETE /api/sdm-dashboard/access/:assignmentId # Cabut akses SDM
POST   /api/sdm-dashboard/teachers        # Tambah guru (SDM)
PUT    /api/sdm-dashboard/teachers/:id    # Update guru (SDM)
DELETE /api/sdm-dashboard/teachers/:id    # Nonaktifkan guru (SDM)
GET    /api/sdm-dashboard/manual-attendance-monthly # Grid absensi manual
POST   /api/sdm-dashboard/manual-attendance       # Input absensi manual
```

### Payments (SPP)
```
POST   /api/payments/create-invoice           # Buat invoice internal
POST   /api/payments/public/create-invoices-batch # Batch generate (testing)
GET    /api/payments/invoices                 # List invoices (paginated)
GET    /api/payments/invoices/:id             # Detail invoice
POST   /api/payments/invoices/:id/approve     # Approve pembayaran
POST   /api/payments/invoices/:id/reject      # Reject pembayaran
POST   /api/payments/invoices/:id/cancel      # Cancel invoice (testing)
DELETE /api/payments/invoices/:id             # Hapus invoice (testing)
POST   /api/payments/invoices/:id/upload-proof # Upload bukti bayar
GET    /api/payments/summary                  # Summary pembayaran per tenant
GET    /api/payments/summary-by-school        # Summary per sekolah
POST   /api/payments/send-reminder            # Kirim reminder WA
POST   /api/payments/generate-monthly         # Generate invoice bulanan otomatis
GET    /api/payments/public/invoice-status    # Cek status invoice publik
GET    /api/payments/settings                 # Payment settings tenant
POST   /api/payments/settings                 # Update payment settings
GET    /api/payments/gateways                 # List gateway per tenant
POST   /api/payments/gateways/toggle          # Enable/disable gateway
GET    /api/payments/gateway-transactions     # Transaksi gateway
POST   /api/payments/create-gateway-invoice   # Buat invoice via gateway (Midtrans/Xendit)
```

### KPI (SDM)
```
GET    /api/kpi/indicators              # List indikator KPI
POST   /api/kpi/indicators              # Tambah indikator
PUT    /api/kpi/indicators/:id          # Update indikator
DELETE /api/kpi/indicators/:id          # Hapus indikator
GET    /api/kpi/periods                 # List periode KPI
POST   /api/kpi/periods                 # Tambah periode
PUT    /api/kpi/periods/:id             # Update periode
DELETE /api/kpi/periods/:id             # Hapus periode
GET    /api/kpi/scores                  # Nilai KPI (filter)
POST   /api/kpi/scores                  # Simpan nilai KPI (bulk)
GET    /api/kpi/templates               # Template KPI per jabatan
POST   /api/kpi/templates               # Buat template
PUT    /api/kpi/templates/:id           # Update template
DELETE /api/kpi/templates/:id           # Hapus template
```

### WhatsApp (Baileys)
```
GET    /api/waha/status                 # Status koneksi WA
GET    /api/waha/qr                   # Get QR code (base64)
POST   /api/waha/pair                 # Pairing code (nomor HP)
POST   /api/waha/logout               # Logout WA
POST   /api/waha/send                 # Kirim pesan WA
GET    /api/waha/chats                # List chats
GET    /api/waha/contacts             # List contacts
```

### Scanner (QR Attendance)
```
GET    /api/admin/scanner-devices           # List scanner devices
POST   /api/admin/scanner-devices           # Buat device baru
GET    /api/scanner/verify                  # Verify registration token
POST   /api/scanner/attendance              # Absen via scanner
GET    /api/scanner/devices/:deviceId       # Detail device
PUT    /api/scanner/devices/:deviceId       # Update device
DELETE /api/scanner/devices/:deviceId       # Hapus device
```

### ID Card
```
POST   /api/idcard/render               # Render template dengan data
POST   /api/remove-bg                   # Hapus background foto (remove.bg)
POST   /api/idcard/templates            # Simpan template ID card
GET    /api/idcard/templates            # List templates
GET    /api/idcard/templates/:id        # Get template by ID
GET    /api/qrcode/:text                # Generate QR code
```

### Public & Utilities
```
GET    /api/tenants                     # List tenants (public dropdown)
GET    /api/tenants/:id                 # Detail tenant
GET    /api/test                        # Health check
GET    /api/admin/whatsapp-number       # Nomor WA admin untuk QR share
POST   /api/admin/teachers/import       # Import guru Excel
POST   /api/admin/teachers/import-template # Download template import
```

---

## FITUR DETAIL PER MODUL

### 1. Absensi Guru (GPS-based)
**Flow:**
1. Guru buka `dashboard.html` → request location permission
2. Sistem deteksi unit terdekat via `/api/units/nearby`
3. Guru klik "Absen Masuk" / "Absen Pulang"
4. Frontend validasi:
   - Radius check (Haversine formula)
   - Duplicate check (localStorage + server)
   - Rule time check (jam masuk/pulang per aturan)
5. Kirim ke `/api/attendance` dengan: `jenis`, `waktu_scan`, `latitude`, `longitude`, `selfie` (opsional)
6. Server simpan ke `attendance_logs` + deteksi tenant otomatis dari GPS
7. Notifikasi WA & Email real-time

**Aturan Absensi (attendance_rules):**
- Tenant-specific: `tenant_id` = ID sekolah
- Central rules: `tenant_id` = NULL, `tipe_unit` = sekolah/pondok/madrasah
- `tipe`: `Datang` / `Pulang`
- `status_log`: `tepat_waktu` / `terlambat` / `pulang_cepat` / `lembur`
- `hari`: `senin-kamis`, `senin,rabu,jumat`, atau kosong (setiap hari)

**Dinas Luar:**
- Guru absen di unit lain yang dalam radius
- Flag `dinas_luar = 1` di attendance_logs
- Tetap dihitung hadir di unit asal

### 2. Evaluasi Kinerja
**Auto-calculate Algorithm:**
```javascript
rate = (present_days / total_days) * 100
95%+    → 5.0
90-94%  → 4.5
85-89%  → 4.0
80-84%  → 3.5
75-79%  → 3.0
70-74%  → 2.5
65-69%  → 2.0
<65%    → 1.0
```
- Dijalankan manual via tombol "Jalankan Auto-Evaluasi" di master dashboard
- Menghitung dari `attendance_logs` bulan berjalan
- Hanya guru dengan `total_days > 0` yang dinilai
- Hasil disimpan ke `evaluations` category `kehadiran`

**Manual Evaluation:**
- Kategori: kehadiran, disiplin, profesionalisme, komunikasi, kepemimpinan
- Evaluator: kepala_sekolah / pimpinan_pondok / ketua_yayasaan
- Score 1.0 - 5.0 (increment 0.5)

### 3. Penggajian (Payroll)
**Komponen Gaji per Guru:**
| Field | Sumber Prioritas |
|-------|-----------------|
| gaji_pokok | teacher_assignments (override) → teachers (default) |
| tunj_kinerja | teacher_assignments → teachers |
| tunj_umum | teacher_assignments → teachers |
| tunj_istri | teacher_assignments → teachers |
| tunj_anak | teacher_assignments → teachers |
| tunj_kepala_sekolah | teacher_assignments → teachers |
| tunj_wali_kelas | teacher_assignments → teachers |
| honor_bendahara | teacher_assignments → teachers |
| tunj_kehadiran | payroll_settings (global) |
| potongan | Manual (teacher/assignment) + Otomatis dari absensi |

**Potongan Otomatis (per hari):**
- Terlambat: `potongan_terlambat` × jumlah hari terlambat
- Izin: `potongan_izin` × jumlah hari izin
- Sakit: `potongan_sakit` × jumlah hari sakit
- Tanpa keterangan: `potongan_tanpa_keterangan` × hari tanpa keterangan
- Tidak hadir: `potongan_tidak_hadir` × hari tidak hadir

**Hari Kerja:** Dihitung dari `attendance_rules` per tenant (hari dengan status `tepat_waktu`)

**BSI Export:** Format CUZ untuk transfer massal ke rekening BSI guru

### 4. SPMB (Seleksi Penerimaan Mahasiswa Baru)
**Public Landing Page (`/spmb/landing/:tenantId`):**
- Konfigurasi sekolah: nama, tagline, warna, logo, flyer
- Program studi dengan kuota
- Gelombang pendaftaran (tanggal buka/tutup, max peserta)
- FAQ & Statistik

**Panitia Registration:**
1. Public register `/spmb/register` (upload foto, KTP, KK, ijazah)
2. Admin approve `/admin/spmb/registrations/:id/approve`
3. Otomatis buat akun `users` role `spmb_panitia` + `spmb_committees`
4. Panitia login `/spmb/auth/login`

**Student Registration:**
1. Public apply `/spmb/student/apply` (upload foto, KK, akta, ijazah, rapor)
2. Admin verifikasi `/admin/spmb/students/:id/verify`
3. Admin terima `/admin/spmb/students/:id/accept` → auto enroll ke `students`

### 5. SK Guru (Surat Keputusan)
**Jenis SK (tentang_type):**
- `baru` / `guru` → PENGANGKATAN GURU
- `kembali` → PENGANGKATAN KEMBALI GURU
- `honorer_guru` / `honorer_pegawai` → PENGANGKATAN GURU/PEGAWAI HONOR
- `kontrak_guru` / `kontrak_pegawai` → PENGANGKATAN GURU/PEGAWAI KONTRAK
- `tetap_guru` / `tetap_pegawai` → PENGANGKATAN GURU/PEGAWAI TETAP
- `pimpinan` → PENGANGKATAN PIMPINAN
- `jabatan` → PENGANGKATAN JABATAN

**Nomor Surat Format:**
```
QR.{nomor_urut_3_digit}/{tenant_code}/YPWI-LT/{bulan_romawi}/{tahun_hijriah}
Contoh: QR.001/YPWILUTIM/YPWI-LT/VII/1446
```

**Sequence Management:**
- Global per tahun Hijriah (tabel `sk_global_sequence`)
- Anti-duplikat: max dari `sk_guru.no_surat` vs `sk_global_sequence`
- Bulk generate dengan progress tracking persistent di `sk_bulk_progress`

**Template:**
- HTML: `SKTEMPLATE/test.html` (placeholder `<<FIELD>>`)
- DOCX: `SKTEMPLATE.docx` (docxtemplater)
- PDF: PDFKit via `generateSkPdf.js` (no Chrome)

**Google Drive Archive:**
- Folder: `/SPMB/{sekolah}/{guru}/{tahun}/`
- Metadata disimpan di `sk_guru`: `drive_file_id`, `drive_web_view_link`, dll

### 6. Pundi Sedekah
**Donatur vs Calon Donatur:**
- `donatur_pundi_ceria`: Donatur aktif (sudah berikan)
- `calon_donatur_pundi_ceria`: Prospek (belum berikan, target broadcast)

**WhatsApp Broadcast (Meta Business API):**
- Template `pundi_ceria` (approved di Meta)
- Parameter named: `nama_siswa`, `nama_sekolah_atau_yayasan`, `nama_siswa_copy`, `link_konfirmasi`
- Link konfirmasi: `https://app.ypwilutim.com/konfirmasi-pundi.html?donaturId={id}` atau `?no_wa={nomor}`
- Bulk send dengan rate limiting & error handling
- Riwayat lengkap di `wa_pundi_history`

**Halaman Konfirmasi (`konfirmasi-pundi.html`):**
- GET `/pundi-sedekah/registrasi?no_wa=...` → cek status
- POST `/pundi-sedekah/registrasi` → daftar donatur baru
- Auto-activate jika sudah terdaftar sebagai calon

### 7. SDM Dashboard
**Akses Berbasis Assignment:**
- SDM Pusat (YPWILUTIM): akses semua sekolah
- SDM Sekolah: hanya unit assignment
- Kepala Sekolah/Pimpinan: hanya unit assignment
- Bendahara: hanya unit assignment (untuk KAFALAH)

**Fitur Analytics:**
- Attendance chart (Chart.js compatible data)
- KPI summary per jabatan/sekolah/indikator
- Teacher list dengan filter & pagination
- Manual attendance grid bulanan (mirip Excel)
- SDM access management (hanya SDM Pusat)

### 8. Pembayaran SPP
**Invoice Internal:**
- Auto-generate bulanan via cron/manual
- Status: `pending` → `paid` / `expired` / `cancelled`
- Approve oleh bendahara → update `students.iuran_bulanan`

**Payment Gateway:**
- **Midtrans Snap**: Redirect ke halaman pembayaran Midtrans
- **Xendit VA**: Virtual Account BSI/BCA/Mandiri dll
- **Doku**: Redirect ke Doku payment page
- Gateway aktif per tenant (konfigurasi di `payment_gateways`)

**Public Invoice Check:**
- `/payments/public/invoice-status?invoice_number=INV-...`
- No auth required, untuk wali murid cek tagihan

### 9. KPI (Key Performance Indicators)
**Struktur:**
- `kpi_indicators`: Master indikator (nama, kategori, bobot, target_default)
- `kpi_periods`: Periode penilaian (bulanan/semester/tahunan)
- `kpi_scores`: Nilai aktual per guru per indikator per periode
- `kpi_templates`: Template indikator per jabatan kategori

**Kategori:** `kehadiran`, `disiplin`, `profesionalisme`, `komunikasi`, `kepemimpinan`, `akademik`, `administrasi`

**Perhitungan:**
- `pencapaian = (nilai_aktual / target) * 100`
- `skor = pencapaian * bobot / 100`
- Total skor = sum skor all indicators

---

## WHATSAPP INTEGRATION

### 1. Baileys (WhatsApp Web) - Primary Sender
**File:** `src/utils/whatsappBaileys.js`

**Fitur:**
- Multi-device support (WhatsApp Web protocol)
- QR code pairing di `/api/waha/qr`
- Pairing code via nomor HP di `/api/waha/pair`
- Session persistence di `src/waha-auth/` (pre-keys, app-state-sync, lid-mapping)
- Auto-reconnect on disconnect
- Status tracking: `connected`, `disconnected`, `connecting`

**Environment:**
```env
WHATSAPP_ENABLED=true  # Set false untuk disable
```

**Penggunaan di Kode:**
```javascript
global.sendWhatsAppMessage(nomor, pesan)
// atau
const baileys = require('./src/utils/whatsappBaileys');
baileys.sendWhatsAppBaileys(nomor, pesan);
```

**Format Pesan Islamic:**
```javascript
formatIslamicMessage(nama, jenis_kelamin, pesan)
// Output: "Assalamu'alaikum Ustadz/Ustadzah {nama}\n\n{pesan}\n\nBarakallahu fiikum,\n*YPWI Lutim*"
```

### 2. Meta WhatsApp Business API - Template Based
**File:** `src/utils/whatsappTemplate.js`

**Digunakan untuk:**
- Pundi Sedekah broadcast (template `pundi_ceria`)
- Notifikasi resmi yang butuh template approved

**Fungsi Utama:**
```javascript
fetchMetaTemplates()           // Ambil daftar template dari Meta
sendBillTemplate(wa, params, templateName)  // Kirim template
sendBillTemplateWithRetry(wa, params, templateName)  // Dengan retry
sendFreeMessage(wa, text)      // Pesan bebas (hanya jika user reply 24h)
checkParamNamesLimit(templateName, paramNames)  // Validasi param length ≤ 20 char
```

**Template `pundi_ceria` Parameters:**
| Parameter | Deskripsi |
|-----------|-----------|
| `nama_siswa` | Nama siswa anak donatur |
| `nama_sekolah_atau_yayasan` | Nama sekolah/yayasan |
| `nama_siswa_copy` | Duplikat nama siswa |
| `link_konfirmasi` | Link konfirmasi donatur |

---

## GOOGLE DRIVE INTEGRATION

**File:** `src/utils/googleDrive.js`

**Fitur:**
- Service Account authentication
- Folder hierarchy creation: `{root}/{sekolah}/{guru}/{tahun}/` atau `{root}/SPMB/{tenant}/{Logo|Flyer}/`
- Upload file (buffer) dengan metadata
- Return: `fileId`, `webViewLink`, `folderId`

**Environment:**
```env
GOOGLE_DRIVE_ENABLED=true
GOOGLE_DRIVE_CLIENT_ID=...
GOOGLE_DRIVE_CLIENT_SECRET=...
GOOGLE_DRIVE_REFRESH_TOKEN=...
GOOGLE_DRIVE_ROOT_FOLDER_ID=...
```

**Penggunaan:**
```javascript
const { isDriveEnabled, createDriveClient, ensureFolderPath, uploadBuffer, archiveProfileFileToDrive } = require('./src/utils/googleDrive');

if (isDriveEnabled()) {
  const drive = createDriveClient();
  const folderId = await ensureFolderPath(drive, rootFolderId, ['Sekolah', 'Guru', '2025']);
  const result = await uploadBuffer({ buffer, name: 'foto.jpg', mimeType: 'image/jpeg', parentId: folderId });
  // result: { id, name, webViewLink, webContentLink, ok }
}
```

**Tabel dengan Drive Metadata:**
- `teachers`: `drive_profile_folder_id`, `drive_foto_file_id`, `drive_foto_web_view_link`, `drive_ktp_*`, `drive_kk_*`, `drive_ijazah_*`
- `sk_guru`: `drive_file_id`, `drive_file_name`, `drive_folder_id`, `drive_web_view_link`, `drive_uploaded_at`

---

## DEPLOYMENT

### Server Requirements
- Ubuntu 20.04+ / CentOS 8+ / Debian 11+
- Node.js 18+ (LTS recommended)
- MySQL 8.0+ / MariaDB 10.5+
- Nginx (reverse proxy)
- PM2 (process manager)
- SSL Certificate (Let's Encrypt)

### PM2 Ecosystem Config
```javascript
// ecosystem.config.js
module.exports = {
  apps: [{
    name: 'ypwi-lutim',
    script: 'server.js',
    instances: 1,
    autorestart: true,
    watch: false,
    max_memory_restart: '1G',
    env: {
      NODE_ENV: 'production',
      PORT: 3000
    },
    error_file: 'logs/pm2-error.log',
    out_file: 'logs/pm2-out.log',
    log_file: 'logs/pm2-combined.log',
    time: true
  }]
};
```

### Nginx Reverse Proxy
```nginx
server {
    listen 80;
    server_name app.ypwilutim.com;
    return 301 https://$server_name$request_uri;
}

server {
    listen 443 ssl http2;
    server_name app.ypwilutim.com;

    ssl_certificate /etc/letsencrypt/live/app.ypwilutim.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/app.ypwilutim.com/privkey.pem;

    # Subdomain routing
    location / {
        proxy_pass http://localhost:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_cache_bypass $http_upgrade;
        proxy_read_timeout 300s;
        proxy_send_timeout 300s;
    }

    # Static files
    location /uploads/ {
        alias /path/to/APP-YPWI/public/uploads/;
        expires 30d;
        add_header Cache-Control "public, immutable";
    }

    location /assets/ {
        alias /path/to/APP-YPWI/public/assets/;
        expires 30d;
    }
}
```

### Subdomain Setup (DNS)
| Subdomain | Route | Deskripsi |
|-----------|-------|-----------|
| `app.ypwilutim.com` | `/` → redirect `/login.html` | Main admin/guru portal |
| `payment.ypwilutim.com` | `/` → redirect `/landing.html` | Payment landing page |
| `anakku.ypwilutim.com` | `/` → serve `anakku-portal.html` | Parent portal |

### Database Migration (Auto-run on Startup)
Server menjalankan migrasi otomatis dari folder `migrations/`:
- Tracking via tabel `migrations_history`
- File SQL diurutkan alphabetical
- Multi-statement support via `db.runMultiple()`

### Backup Strategy
```bash
# Database backup (cron daily)
mysqldump -u root -p ypwi_absensi > /backups/ypwi_$(date +%F).sql

# Upload folder backup
tar -czf /backups/uploads_$(date +%F).tar.gz public/uploads/ selfie/

# Google Drive sudah backup otomatis dokumen guru & SK
```

---

## TROUBLESHOOTING

### 1. Database Connection Failed
```bash
# Cek koneksi
mysql -h $DB_HOST -u $DB_USER -p$DB_PASSWORD $DB_NAME

# Cek .env
cat .env | grep DB_
```

### 2. WhatsApp Baileys Tidak Konek
```bash
# Hapus session lama
rm -rf src/waha-auth/*

# Restart server
pm2 restart ypwi-lutim

# Scan QR baru di /api/waha/qr
```

### 3. Meta WA Template Error
- Cek `/api/pundi-sedekah/whatsapp-status`
- Pastikan template `pundi_ceria` status **APPROVED** di Meta Business Manager
- Parameter named harus ≤ 20 karakter (cek `checkParamNamesLimit`)

### 4. Google Drive Upload Gagal
- Cek `GOOGLE_DRIVE_REFRESH_TOKEN` masih valid
- Pastikan `GOOGLE_DRIVE_ROOT_FOLDER_ID` benar & service account punya akses
- Cek log: `console.error('[GOOGLE DRIVE] archive error:', error.message)`

### 5. Attendance Rules Tidak Muncul
- Cek `tenants.use_central_rules` = 1 untuk pakai central rules
- Pastikan `tenants.tipe_unit` match dengan `attendance_rules.tipe_unit`
- Aturan tenant-specific: `attendance_rules.tenant_id` = tenant_id

### 6. Payroll BSI Export Kosong
- Pastikan guru punya `BANK` mengandung 'BSI' dan `nomor_rekening` terisi
- Cek `teacher_assignments.is_paid = 1` untuk guru yang digaji

### 7. File Upload Error (413/400)
- Cek `multer` limits di route terkait (default 5MB)
- Pastikan folder upload exists: `public/uploads/`, `selfie/`, `public/uploads/access-requests/`

### 8. JWT Token Expired/Invalid
- Cek `JWT_SECRET` di .env sama di semua server
- Token expiry: 30 hari (`expiresIn: '30d'`)
- Clear localStorage di browser: `localStorage.clear()`

### 9. CORS/HTTPS Redirect Issues
Server sudah disable CSP & HSTS untuk development IP access:
```javascript
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginOpenerPolicy: false,
  crossOriginEmbedderPolicy: false
}));
```
Production: enable CSP dengan domain whitelist.

### 10. Migration Error on Startup
- Cek `migrations/` folder ada file `.sql`
- Cek tabel `migrations_history` untuk file yang sudah jalan
- Manual run: `mysql -u root -p ypwi_absensi < migrations/filename.sql`

---

## LICENSE

Proprietary - YPWI Lutim Internal Use Only

---

## KONTAK & SUPPORT

**Tim Pengembang:** YPWI Lutim IT Team  
**Email:** it@ypwilutim.com  
**Dokumentasi Teknis:** `STRUCTURE_AND_ARCHITECTURE.md`  
**WhatsApp Integration Guide:** `docs/Waha-WhatsApp-Integration.md`

---

*Last Updated: November 2026*  
*Version: 1.0.0*