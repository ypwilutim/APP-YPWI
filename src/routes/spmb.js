const express = require('express');
const db = require('../../db');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { 
  authenticateToken,
  authenticateOperator, 
  authenticateSpmbAdmin,
  authenticateSpmbBendaharaSekolah,
  authenticateSpmbBendaharaPusat,
  authenticateSpmbPanitia,
  requireSpmbDivision,
  getSpmbAdminTenants,
  getSpmbBendaharaSekolahTenant,
  spmbBendaharaPusatCanAccess,
  SECRET_KEY
} = require('../middleware/auth');
const { createDriveClient, ensureFolderPath, uploadBuffer } = require('../utils/googleDrive');
const {
  resolveStorageTarget,
  isGarageDoc,
  buildObjectKey,
  uploadToGarage,
  deleteFromGarage,
  getGaragePresignedUrl,
  buildStorageMeta,
} = require('../utils/storage');

const router = express.Router();

function getTenant(req) {
  return req.query.tenant_id || req.params.tenantId || req.user?.tenant_id || null;
}

async function getSettings(tenantId) {
  const result = await db.query('SELECT * FROM spmb_settings WHERE tenant_id = ? LIMIT 1', [tenantId]);
  if (!Array.isArray(result)) {
    return null;
  }
  return result.length > 0 ? result[0] : null;
}

function buildRekeningSekolah(tenantRow) {
  if (!tenantRow) return '';
  const num = tenantRow.bank_account_number || tenantRow.nomor_rekening || '';
  const name = tenantRow.bank_account_name || '';
  if (!num) return '';
  return name ? `${num} a.n. ${name}` : String(num);
}

function parseRincianV2(text) {
  try {
    const j = JSON.parse(text || '');
    return (j && Array.isArray(j.items)) ? j.items : null;
  } catch (e) {
    return null;
  }
}

function rincianItemTotal(it) {
  if (Array.isArray(it.children) && it.children.length) {
    return it.children.reduce((s, c) => s + (Number(c.nominal) || 0), 0);
  }
  return Number(it.nominal) || 0;
}

function rincianVariantTotals(text) {
  const items = parseRincianV2(text);
  if (!items) return null;
  if (!items.some(i => i.varian === 'ikhwan' || i.varian === 'akhwat')) return null;
  let semua = 0, ikhwan = 0, akhwat = 0;
  items.forEach(it => {
    const tv = rincianItemTotal(it);
    if (it.varian === 'ikhwan') ikhwan += tv;
    else if (it.varian === 'akhwat') akhwat += tv;
    else semua += tv;
  });
  return { ikhwan: semua + ikhwan, akhwat: semua + akhwat };
}

function rincianTotalForGender(text, gender) {
  const items = parseRincianV2(text);
  if (!items) return null;
  const want = gender === 'L' ? 'ikhwan' : (gender === 'P' ? 'akhwat' : null);
  if (!want) return null;
  return items.reduce((s, it) => {
    const v = it.varian || 'semua';
    return (v === 'semua' || v === want) ? s + rincianItemTotal(it) : s;
  }, 0);
}

// Notifikasi WA ke orang tua pada setiap perubahan status pendaftaran (best-effort, tidak menggagalkan request).
async function notifyParentWa(app, statusText) {
  try {
    if (!app || !app.no_wa_ortu) return;
    const { sendFreeMessage } = require('../utils/whatsappTemplate');
    const sapaan = app.nama_orang_tua ? `Assalamu'alaikum Ayah/Bunda ${app.nama_orang_tua},` : "Assalamu'alaikum Ayah/Bunda,";
    const msg = `${sapaan}\n\nInformasi pendaftaran ${app.nama || 'anak Anda'} di ${app.nama_sekolah || 'sekolah kami'}: ${statusText}.\n\nSilakan pantau status dan jadwal kegiatannya di Portal Orang Tua YPWI (masuk cukup dengan nomor WA ini).\nTerima kasih.`;
    await sendFreeMessage(app.no_wa_ortu, msg);
  } catch (e) {
    console.error('[SPMB notify parent WA]', e.message);
  }
}

async function upsertSettings(tenantId, data) {
  const existing = await getSettings(tenantId);
  if (!existing) {
    await db.query(
      `INSERT INTO spmb_settings (tenant_id, is_open, judul_flyer, keterangan_flyer, no_wa, rekening_sekolah, dokumen_persyaratan, primary_color, accent_color, school_name, school_tagline, logo_url, flyer_url, logo_file_id, flyer_file_id, whatsapp_group_link)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [tenantId, data.is_open ?? 0, data.judul_flyer || null, data.keterangan_flyer || null, data.no_wa || null, data.dokumen_persyaratan || null, data.primary_color || '#066e3a', data.accent_color || '#f59e0b', data.school_name || null, data.school_tagline || null, data.logo_url || null, data.flyer_url || null, null, null, data.whatsapp_group_link || null]
    );
  } else {
    await db.query(
      `UPDATE spmb_settings SET is_open = ?, judul_flyer = ?, keterangan_flyer = ?, no_wa = ?, dokumen_persyaratan = ?, primary_color = ?, accent_color = ?, school_name = ?, school_tagline = ?, logo_url = ?, flyer_url = ?, whatsapp_group_link = ?, updated_at = NOW() WHERE tenant_id = ?`,
      [data.is_open ?? existing.is_open, data.judul_flyer ?? existing.judul_flyer, data.keterangan_flyer ?? existing.keterangan_flyer, data.no_wa ?? existing.no_wa, data.dokumen_persyaratan ?? existing.dokumen_persyaratan, data.primary_color || existing.primary_color, data.accent_color || existing.accent_color, data.school_name || existing.school_name, data.school_tagline || existing.school_tagline, data.logo_url || existing.logo_url, data.flyer_url || existing.flyer_url, data.whatsapp_group_link ?? existing.whatsapp_group_link, tenantId]
    );
  }
  return getSettings(tenantId);
}

const spmbStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadDir = path.join(__dirname, '../../public/uploads/spmb');
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, 'spmb-' + uniqueSuffix + path.extname(file.originalname));
  }
});

const spmbUpload = multer({
  storage: spmbStorage,
  limits: {
    fileSize: 5 * 1024 * 1024,
    files: 12
  },
  fileFilter: (req, file, cb) => {
    if (!file.mimetype.startsWith('image/') && file.mimetype !== 'application/pdf') {
      return cb(new Error('Hanya file gambar (JPG, PNG, GIF) atau PDF yang diperbolehkan'));
    }
    const allowedExtensions = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.pdf', '.doc', '.docx', '.txt', '.rtf'];
    const fileExtension = path.extname(file.originalname).toLowerCase();
    if (!allowedExtensions.includes(fileExtension)) {
      return cb(new Error('Format file tidak didukung. Gunakan: JPG, PNG, GIF, PDF, DOC, DOCX, TXT, atau RTF'));
    }
    cb(null, true);
  }
});

// Server upload configuration
const SERVER_UPLOAD_ENABLED = false;  // false = hanya lokal, semua file simpan di lokal
const SERVER_BASE_PATH = 'http://physicall-server/SPMB/uploads/';
const LOCAL_EXCEPTIONS = ['foto', 'bukti_pembayaran'];  // Field names that stay local (profile photo, transfer proof) - not used when SERVER_UPLOAD_ENABLED is false

const spmbRegistrationUpload = spmbUpload.fields([
  { name: 'foto', maxCount: 1 },
  { name: 'ktp', maxCount: 1 },
  { name: 'kk', maxCount: 1 },
  { name: 'ijazah', maxCount: 1 }
]);

router.get('/spmb/landing/:tenantId', async (req, res) => {
  try {
    const { tenantId } = req.params;
    const schoolResult = await db.query('SELECT nama_sekolah, nomor_rekening, bank_account_number, bank_account_name FROM tenants WHERE tenant_id = ?', [tenantId]);
    const school = Array.isArray(schoolResult) && schoolResult.length > 0 ? schoolResult : [];
    const settings = await getSettings(tenantId);

    const taResult = await db.query('SELECT tahun_ajaran FROM spmb_tahun_ajaran WHERE tenant_id = ? AND is_active = 1 ORDER BY id ASC LIMIT 1', [tenantId]);
    const activeTahunAjaran = (Array.isArray(taResult) && taResult.length > 0) ? taResult[0].tahun_ajaran : null;

    const programsResult = await db.query('SELECT id, wave_id, program_name as name, program_name, description, quota, is_active, tanggal_buka, tanggal_tutup FROM spmb_programs WHERE tenant_id = ? AND is_active = 1 ORDER BY id ASC', [tenantId]);
    let programs = Array.isArray(programsResult) ? programsResult : [];
    // Detail rincian_biaya SENGAJA tidak dipilih di endpoint publik (privat).
    const wavesResult = await db.query('SELECT id, wave_number, wave_name as name, wave_name, tahun_ajaran, tahun_ajaran_id, registration_start as start_date, registration_end as end_date, registration_start, registration_end, max_participants, biaya_pendaftaran, persyaratan, jadwal_kegiatan, contact_person, is_active, CASE WHEN registration_start <= CURDATE() AND registration_end >= CURDATE() THEN "open" WHEN registration_start > CURDATE() THEN "upcoming" ELSE "closed" END as status FROM spmb_waves WHERE tenant_id = ? AND is_active = 1 ORDER BY tahun_ajaran ASC, wave_number ASC, id ASC', [tenantId]);
    let waves = Array.isArray(wavesResult) ? wavesResult : [];
    // Hanya gelombang tahun ajaran aktif yang tampil (gelombang lama tanpa TA tetap tampil).
    if (activeTahunAjaran) {
      waves = waves.filter(w => !w.tahun_ajaran || w.tahun_ajaran === activeTahunAjaran);
    }
    // Rincian biaya masuk tetap PRIVAT penuh: tidak ada bagian rincian (termasuk totalnya) di API publik.
    // Yang menjadi tagihan pembayaran pendaftaran hanyalah biaya_pendaftaran gelombang.
    // Program unggulan: global (wave_id NULL) atau milik gelombang yang tampil.
    const visibleWaveIds = new Set(waves.map(w => String(w.id)));
    programs = programs.filter(p => p.wave_id === null || p.wave_id === undefined || visibleWaveIds.has(String(p.wave_id)));

    const faqsResult = await db.query('SELECT question, answer FROM spmb_faqs WHERE tenant_id = ? ORDER BY sort_order ASC LIMIT 20', [tenantId]);
    const faqs = Array.isArray(faqsResult) ? faqsResult : [];

    const statsResult = await db.query('SELECT label, value FROM spmb_stats WHERE tenant_id = ? ORDER BY sort_order ASC', [tenantId]);
    const stats = Array.isArray(statsResult) ? statsResult : [];

    const isOpen = settings ? !!settings.is_open : false;
    res.json({
      success: true,
      data: {
        school: {
          name: settings?.school_name || (school && school.length > 0 ? school[0].nama_sekolah : tenantId),
          tagline: settings?.school_tagline || 'Portal Resmi Pendaftaran',
          alamat: '',
          telepon: settings?.no_wa || '',
          dokumen_persyaratan: settings?.dokumen_persyaratan || '',
          rekening_sekolah: buildRekeningSekolah(school && school.length > 0 ? school[0] : null),
          email: '',
          website: '',
          logo_url: settings?.logo_url || '',
          flyer_url: settings?.flyer_url || '',
          primary_color: settings?.primary_color || '#066e3a',
          accent_color: settings?.accent_color || '#f59e0b'
        },
        config: {
          is_open: isOpen,
          no_wa: settings?.no_wa || ''
        },
        active_tahun_ajaran: activeTahunAjaran,
        programs: programs || [],
        waves: waves || [],
        faqs: faqs || [],
        stats: stats || []
      }
    });
  } catch (error) {
    console.error('SPMB landing error:', error.message);
    res.status(500).json({ success: false, message: 'Error fetching SPMB data: ' + error.message });
  }
});

router.get('/admin/spmb/summary', authenticateSpmbAdmin, requireSpmbDivision(['ketua']), async (req, res) => {
  try {
    const tenantId = getTenant(req);
    if (!tenantId) return res.status(400).json({ success: false, message: 'tenant_id wajib diisi' });
    
    // Check tenant access
    const allowedTenants = getSpmbAdminTenants(req);
    if (allowedTenants !== null && !allowedTenants.includes(tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
    }

    const summaryResult = await db.query(
      `SELECT 
        (SELECT COUNT(*) FROM spmb_committees WHERE tenant_id = ?) as total_panitia,
        (SELECT COUNT(*) FROM spmb_committees WHERE tenant_id = ? AND is_active = 1) as aktif,
        (SELECT COUNT(*) FROM spmb_registrations WHERE tenant_id = ?) as total_pendaftar`,
      [tenantId, tenantId, tenantId]
    );

    const summaryData = Array.isArray(summaryResult) && summaryResult.length > 0 ? summaryResult[0] : { total_panitia: 0, aktif: 0, total_pendaftar: 0 };
    res.json({ success: true, data: [summaryData] });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

router.get('/admin/spmb/committees/active', authenticateSpmbAdmin, async (req, res) => {
  try {
    const tenantId = getTenant(req);
    const teacherId = req.query.teacher_id;
    if (!tenantId) return res.status(400).json({ success: false, message: 'tenant_id wajib diisi' });
    
    const allowedTenants = getSpmbAdminTenants(req);
    if (allowedTenants !== null && !allowedTenants.includes(tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
    }

    let query = 'SELECT sc.*, t.nama as nama_guru FROM spmb_committees sc LEFT JOIN teachers t ON sc.teacher_id = t.id WHERE sc.tenant_id = ? AND sc.is_active = 1';
    const params = [tenantId];
    if (teacherId) {
      query += ' AND sc.teacher_id = ?';
      params.push(teacherId);
    }
    query += ' ORDER BY sc.created_at DESC LIMIT 100';

    const committeesResult = await db.query(query, params);
    res.json({ success: true, data: committeesResult });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

router.get('/admin/spmb/public-info', authenticateSpmbAdmin, async (req, res) => {
  try {
    const tenantId = getTenant(req);
    if (!tenantId) return res.status(400).json({ success: false, message: 'tenant_id wajib diisi' });
    
    const allowedTenants = getSpmbAdminTenants(req);
    if (allowedTenants !== null && !allowedTenants.includes(tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
    }

    const settings = await getSettings(tenantId);
    res.json({ success: true, data: settings || {} });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

router.get('/admin/spmb/config/:tenantId', authenticateToken, requireSpmbDivision(['media']), async (req, res) => {
  try {
    const { tenantId } = req.params;
    
    const allowedTenants = getSpmbAdminTenants(req);
    if (allowedTenants !== null && !allowedTenants.includes(tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
    }

    const settings = await getSettings(tenantId);
    res.json({ success: true, data: settings || {} });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

router.put('/admin/spmb/config/:tenantId', authenticateToken, requireSpmbDivision(['media']), async (req, res) => {
  try {
    const { tenantId } = req.params;
    
    const allowedTenants = getSpmbAdminTenants(req);
    if (allowedTenants !== null && !allowedTenants.includes(tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
    }

    const body = req.body || {};
    const result = await upsertSettings(tenantId, body);
    res.json({ success: true, message: 'Pengaturan SPMB tersimpan', data: result });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

router.get('/admin/spmb/landing/:tenantId', authenticateSpmbAdmin, requireSpmbDivision(['media']), async (req, res) => {
  try {
    const { tenantId } = req.params;
    
    const allowedTenants = getSpmbAdminTenants(req);
    if (allowedTenants !== null && !allowedTenants.includes(tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
    }

    const programsResult = await db.query('SELECT * FROM spmb_programs WHERE tenant_id = ? ORDER BY id ASC', [tenantId]);
    const programs = Array.isArray(programsResult) ? programsResult : [];

    const wavesResult = await db.query('SELECT * FROM spmb_waves WHERE tenant_id = ? ORDER BY wave_number ASC', [tenantId]);
    const waves = Array.isArray(wavesResult) ? wavesResult : [];

    const faqsResult = await db.query('SELECT * FROM spmb_faqs WHERE tenant_id = ? ORDER BY sort_order ASC, id ASC', [tenantId]);
    const faqs = Array.isArray(faqsResult) ? faqsResult : [];

    const statsResult = await db.query('SELECT * FROM spmb_stats WHERE tenant_id = ? ORDER BY sort_order ASC, id ASC', [tenantId]);
    const stats = Array.isArray(statsResult) ? statsResult : [];

    const academicYearsResult = await db.query('SELECT * FROM spmb_tahun_ajaran WHERE tenant_id = ? ORDER BY tahun_ajaran ASC, id ASC', [tenantId]);
    const academicYears = Array.isArray(academicYearsResult) ? academicYearsResult : [];

    const settings = await getSettings(tenantId);

    const tenantRows = await db.query('SELECT nomor_rekening, bank_account_number, bank_account_name FROM tenants WHERE tenant_id = ? LIMIT 1', [tenantId]);
    const tenantRow = (Array.isArray(tenantRows) && tenantRows.length > 0) ? tenantRows[0] : null;

    res.json({
      success: true,
      data: {
        school: {
          name: settings?.school_name || '',
          tagline: settings?.school_tagline || '',
          primary_color: settings?.primary_color || '#066e3a',
          accent_color: settings?.accent_color || '#f59e0b',
          logo_url: settings?.logo_url || '',
          flyer_url: settings?.flyer_url || '',
          rekening_sekolah: buildRekeningSekolah(tenantRow)
        },
        academicYears: academicYears || [],
        programs: programs || [],
        waves: waves || [],
        faqs: faqs || [],
        stats: stats || []
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

router.put('/admin/spmb/landing/:tenantId', authenticateSpmbAdmin, requireSpmbDivision(['media']), async (req, res) => {
  try {
    const { tenantId } = req.params;
    
    const allowedTenants = getSpmbAdminTenants(req);
    if (allowedTenants !== null && !allowedTenants.includes(tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
    }

    const data = req.body || {};
    const school = data.school || {};

    await upsertSettings(tenantId, {
      is_open: data.is_open,
      judul_flyer: data.judul_flyer,
      keterangan_flyer: data.keterangan_flyer,
      no_wa: data.no_wa,
      dokumen_persyaratan: school.dokumen_persyaratan || null,
      school_name: school.name || data.school_name,
      school_tagline: school.tagline || data.school_tagline,
      primary_color: school.primary_color || data.primary_color,
      accent_color: school.accent_color || data.accent_color,
      logo_url: school.logo_url || null,
      flyer_url: school.flyer_url || null,
      whatsapp_group_link: school.whatsapp_group_link || null
    });

    const toActiveFlag = (v, dflt) => (v === undefined || v === null) ? dflt : (v ? 1 : 0);
    const toNullableNumber = (v) => {
      if (v === undefined || v === null || v === '') return null;
      const n = Number(v);
      return Number.isNaN(n) ? null : n;
    };

    // --- Tahun Ajaran: upsert ber-ID, hanya SATU yang aktif (pertama yang aktif dipertahankan) ---
    const taIdMap = {}; // id terkirim (asli/tmp) -> id DB nyata
    if (Array.isArray(data.academicYears)) {
      const existingTa = await db.query('SELECT id FROM spmb_tahun_ajaran WHERE tenant_id = ?', [tenantId]);
      const existingTaIds = new Set((Array.isArray(existingTa) ? existingTa : []).map(r => r.id));
      const submittedTaIds = new Set();
      let activeSeen = false;
      for (const ay of data.academicYears) {
        const taName = String(ay.tahun_ajaran || ay.name || '').trim();
        if (!taName) continue;
        let ayActive = toActiveFlag(ay.is_active, 0);
        if (ayActive && activeSeen) ayActive = 0;
        if (ayActive) activeSeen = true;
        const numId = parseInt(ay.id, 10);
        if (!Number.isNaN(numId) && existingTaIds.has(numId)) {
          await db.query('UPDATE spmb_tahun_ajaran SET tahun_ajaran = ?, is_active = ? WHERE id = ? AND tenant_id = ?', [taName, ayActive, numId, tenantId]);
          taIdMap[String(ay.id)] = numId;
          submittedTaIds.add(numId);
        } else {
          const r = await db.query('INSERT INTO spmb_tahun_ajaran (tenant_id, tahun_ajaran, is_active) VALUES (?, ?, ?)', [tenantId, taName, ayActive]);
          if (ay.id !== undefined && ay.id !== null) taIdMap[String(ay.id)] = r.insertId;
        }
      }
      for (const oldId of existingTaIds) {
        if (!submittedTaIds.has(oldId)) await db.query('DELETE FROM spmb_tahun_ajaran WHERE id = ? AND tenant_id = ?', [oldId, tenantId]);
      }
    }

    // --- Gelombang: upsert ber-ID agar program.wave_id tetap valid antar-simpan ---
    const waveIdMap = {}; // id terkirim (asli/tmp) -> id DB nyata
    let existingWaveIds = new Set();
    if (Array.isArray(data.waves)) {
      const existingWaves = await db.query('SELECT id FROM spmb_waves WHERE tenant_id = ?', [tenantId]);
      existingWaveIds = new Set((Array.isArray(existingWaves) ? existingWaves : []).map(r => r.id));
      const submittedWaveIds = new Set();
      for (const wave of data.waves) {
        const waveActive = toActiveFlag(wave.is_active, 1);
        const waveNumber = parseInt(wave.wave_number, 10);
        let taIdReal = null;
        if (wave.tahun_ajaran_id !== undefined && wave.tahun_ajaran_id !== null && wave.tahun_ajaran_id !== '') {
          taIdReal = taIdMap[String(wave.tahun_ajaran_id)] ?? (parseInt(wave.tahun_ajaran_id, 10) || null);
        }
        const fields = [
          Number.isNaN(waveNumber) ? null : waveNumber,
          wave.name || wave.wave_name || '',
          wave.tahun_ajaran ? String(wave.tahun_ajaran).trim() : null,
          taIdReal,
          wave.registration_start || wave.start_date || null,
          wave.registration_end || wave.end_date || null,
          wave.max_participants || 0,
          toNullableNumber(wave.biaya_pendaftaran),
          wave.rincian_biaya ? String(wave.rincian_biaya) : null,
          wave.persyaratan ? String(wave.persyaratan) : null,
          wave.jadwal_kegiatan ? String(wave.jadwal_kegiatan) : null,
          wave.contact_person ? String(wave.contact_person) : null,
          waveActive
        ];
        // Pastikan selalu 13 elemen
        if (fields.length !== 13) {
          console.error('[SPMB] fields length mismatch:', fields.length, fields);
          while (fields.length < 13) fields.push(null);
          if (fields.length > 13) fields.length = 13;
        }
        const numId = parseInt(wave.id, 10);
        if (!Number.isNaN(numId) && existingWaveIds.has(numId)) {
          await db.query('UPDATE spmb_waves SET wave_number = ?, wave_name = ?, tahun_ajaran = ?, tahun_ajaran_id = ?, registration_start = ?, registration_end = ?, max_participants = ?, biaya_pendaftaran = ?, rincian_biaya = ?, persyaratan = ?, jadwal_kegiatan = ?, contact_person = ?, is_active = ? WHERE id = ? AND tenant_id = ?', [...fields, numId, tenantId]);
          waveIdMap[String(wave.id)] = numId;
          submittedWaveIds.add(numId);
        } else {
          const r = await db.query('INSERT INTO spmb_waves (tenant_id, wave_number, wave_name, tahun_ajaran, tahun_ajaran_id, registration_start, registration_end, max_participants, biaya_pendaftaran, rincian_biaya, persyaratan, jadwal_kegiatan, contact_person, is_active, registration_fee) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [tenantId, ...fields, 0]);
          if (wave.id !== undefined && wave.id !== null) waveIdMap[String(wave.id)] = r.insertId;
        }
      }
      for (const oldId of existingWaveIds) {
        if (!submittedWaveIds.has(oldId)) await db.query('DELETE FROM spmb_waves WHERE id = ? AND tenant_id = ?', [oldId, tenantId]);
      }
    }

    // --- Program Unggulan: upsert ber-ID, wave_id dipetakan ke id gelombang nyata ---
    if (Array.isArray(data.programs)) {
      const existingProgs = await db.query('SELECT id FROM spmb_programs WHERE tenant_id = ?', [tenantId]);
      const existingProgIds = new Set((Array.isArray(existingProgs) ? existingProgs : []).map(r => r.id));
      const submittedProgIds = new Set();
      for (const prog of data.programs) {
        const progActive = toActiveFlag(prog.is_active, 1);
        let waveIdReal = null;
        if (prog.wave_id !== undefined && prog.wave_id !== null && prog.wave_id !== '') {
          waveIdReal = waveIdMap[String(prog.wave_id)] ?? null;
          if (waveIdReal === null && !Array.isArray(data.waves)) {
            const asInt = parseInt(prog.wave_id, 10);
            if (!Number.isNaN(asInt)) waveIdReal = asInt;
          }
        }
        const numId = parseInt(prog.id, 10);
        if (!Number.isNaN(numId) && existingProgIds.has(numId)) {
          await db.query('UPDATE spmb_programs SET wave_id = ?, program_name = ?, description = ?, quota = ?, is_active = ? WHERE id = ? AND tenant_id = ?', [waveIdReal, prog.name || prog.program_name || '', prog.description || '', prog.quota || 0, progActive, numId, tenantId]);
          submittedProgIds.add(numId);
        } else {
          await db.query('INSERT INTO spmb_programs (tenant_id, wave_id, program_name, description, quota, is_active) VALUES (?, ?, ?, ?, ?, ?)', [tenantId, waveIdReal, prog.name || prog.program_name || '', prog.description || '', prog.quota || 0, progActive]);
        }
      }
      for (const oldId of existingProgIds) {
        if (!submittedProgIds.has(oldId)) await db.query('DELETE FROM spmb_programs WHERE id = ? AND tenant_id = ?', [oldId, tenantId]);
      }
    }

    if (Array.isArray(data.faqs)) {
      await db.query('DELETE FROM spmb_faqs WHERE tenant_id = ?', [tenantId]);
      for (const faq of data.faqs) {
        await db.query('INSERT INTO spmb_faqs (tenant_id, question, answer, sort_order) VALUES (?, ?, ?, ?)', [tenantId, faq.question || '', faq.answer || '', faq.sort_order || 0]);
      }
    }

    if (Array.isArray(data.stats)) {
      await db.query('DELETE FROM spmb_stats WHERE tenant_id = ?', [tenantId]);
      for (const stat of data.stats) {
        await db.query('INSERT INTO spmb_stats (tenant_id, label, value, sort_order) VALUES (?, ?, ?, ?)', [tenantId, stat.label || '', stat.value || 0, stat.sort_order || 0]);
      }
    }

    const updated = await db.query('SELECT * FROM spmb_settings WHERE tenant_id = ? LIMIT 1', [tenantId]);
    res.json({ success: true, message: 'Halaman publik SPMB disimpan', data: Array.isArray(updated) && updated.length > 0 ? updated[0] : {} });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ==================== CENTRAL MONITORING ENDPOINTS (YAYASAN LEVEL) ====================

// GET /api/admin/spmb/summary-all - Summary for all schools (Central Admin)
router.get('/admin/spmb/summary-all', authenticateSpmbAdmin, async (req, res) => {
  try {
    // Admin sekolah can only see their allowed tenants
    const allowedTenants = getSpmbAdminTenants(req);
    
    let tenantFilter = '';
    let params = [];
    if (allowedTenants !== null && allowedTenants.length > 0) {
      tenantFilter = ' AND t.tenant_id IN (' + allowedTenants.map(() => '?').join(',') + ')';
      params = [...allowedTenants];
    }

    const summaryResult = await db.query(
      `SELECT 
        t.tenant_id,
        t.nama_sekolah,
        COALESCE(s.is_open, 0) as is_open,
        (SELECT COUNT(*) FROM spmb_committees WHERE tenant_id = t.tenant_id AND is_active = 1) as aktif,
        (SELECT COUNT(*) FROM spmb_registrations WHERE tenant_id = t.tenant_id) as total_pendaftar,
        (SELECT COUNT(*) FROM spmb_student_applications WHERE tenant_id = t.tenant_id) as total_siswa
      FROM tenants t
      LEFT JOIN spmb_settings s ON t.tenant_id = s.tenant_id
      WHERE 1=1` + tenantFilter + `
      ORDER BY t.nama_sekolah ASC`,
      params
    );

    res.json({ success: true, data: summaryResult || [] });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/admin/spmb/students-stats-all - Student stats per school (Central Admin)
router.get('/admin/spmb/students-stats-all', authenticateSpmbAdmin, async (req, res) => {
  try {
    const allowedTenants = getSpmbAdminTenants(req);
    
    let tenantFilter = '';
    let params = [];
    if (allowedTenants !== null && allowedTenants.length > 0) {
      tenantFilter = ' AND sa.tenant_id IN (' + allowedTenants.map(() => '?').join(',') + ')';
      params = [...allowedTenants];
    }

    const statsResult = await db.query(
      `SELECT 
        sa.tenant_id,
        t.nama_sekolah,
        SUM(CASE WHEN sa.status = 'pending' THEN 1 ELSE 0 END) as pending,
        SUM(CASE WHEN sa.status = 'verified' THEN 1 ELSE 0 END) as verified,
        SUM(CASE WHEN sa.status = 'accepted' THEN 1 ELSE 0 END) as accepted,
        SUM(CASE WHEN sa.status = 'enrolled' THEN 1 ELSE 0 END) as enrolled,
        SUM(CASE WHEN sa.status = 'rejected' THEN 1 ELSE 0 END) as rejected
      FROM spmb_student_applications sa
      JOIN tenants t ON sa.tenant_id = t.tenant_id
      WHERE 1=1` + tenantFilter + `
      GROUP BY sa.tenant_id, t.nama_sekolah
      ORDER BY t.nama_sekolah ASC`,
      params
    );

    res.json({ success: true, data: statsResult || [] });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/admin/spmb/landing-status-all - Landing page status for all schools (Central Admin, view only)
router.get('/admin/spmb/landing-status-all', authenticateSpmbAdmin, async (req, res) => {
  try {
    const allowedTenants = getSpmbAdminTenants(req);
    
    let tenantFilter = '';
    let params = [];
    if (allowedTenants !== null && allowedTenants.length > 0) {
      tenantFilter = ' AND t.tenant_id IN (' + allowedTenants.map(() => '?').join(',') + ')';
      params = [...allowedTenants];
    }

    const statusResult = await db.query(
      `SELECT 
        t.tenant_id,
        t.nama_sekolah,
        s.is_open,
        s.logo_url,
        s.flyer_url,
        (SELECT COUNT(*) FROM spmb_programs WHERE tenant_id = t.tenant_id AND is_active = 1) as programs_count,
        (SELECT COUNT(*) FROM spmb_waves WHERE tenant_id = t.tenant_id AND is_active = 1) as waves_count,
        (SELECT COUNT(*) FROM spmb_faqs WHERE tenant_id = t.tenant_id) as faqs_count,
        (SELECT COUNT(*) FROM spmb_stats WHERE tenant_id = t.tenant_id) as stats_count
      FROM tenants t
      LEFT JOIN spmb_settings s ON t.tenant_id = s.tenant_id
      WHERE 1=1` + tenantFilter + `
      ORDER BY t.nama_sekolah ASC`,
      params
    );

    res.json({ success: true, data: statusResult || [] });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/admin/spmb/students-all - All student applications across schools (Central Admin)
router.get('/admin/spmb/students-all', authenticateSpmbAdmin, async (req, res) => {
  try {
    const allowedTenants = getSpmbAdminTenants(req);
    const status = req.query.status;
    const tenantId = req.query.tenant_id;
    
    // If specific tenant requested, check access
    if (tenantId && allowedTenants !== null && !allowedTenants.includes(tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
    }

    let tenantFilter = '';
    let params = [];
    if (tenantId) {
      tenantFilter = ' AND sa.tenant_id = ?';
      params.push(tenantId);
    } else if (allowedTenants !== null && allowedTenants.length > 0) {
      tenantFilter = ' AND sa.tenant_id IN (' + allowedTenants.map(() => '?').join(',') + ')';
      params = [...allowedTenants];
    }
    
    if (status) {
      tenantFilter += ' AND sa.status = ?';
      params.push(status);
    }

    const rows = await db.query(
      `SELECT sa.*, p.program_name, w.wave_name, t.nama_sekolah
      FROM spmb_student_applications sa
      LEFT JOIN spmb_programs p ON sa.program_id = p.id
      LEFT JOIN spmb_waves w ON sa.wave_id = w.id
      JOIN tenants t ON sa.tenant_id = t.tenant_id
      WHERE 1=1` + tenantFilter + `
      ORDER BY sa.created_at DESC
      LIMIT 500`,
      params
    );

    res.json({ success: true, data: rows || [] });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/admin/spmb/registrations-all - All committee registrations across schools (Central Admin)
router.get('/admin/spmb/registrations-all', authenticateSpmbAdmin, async (req, res) => {
  try {
    const allowedTenants = getSpmbAdminTenants(req);
    const status = req.query.status;
    const tenantId = req.query.tenant_id;
    
    if (tenantId && allowedTenants !== null && !allowedTenants.includes(tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
    }

    let tenantFilter = '';
    let params = [];
    if (tenantId) {
      tenantFilter = ' AND r.tenant_id = ?';
      params.push(tenantId);
    } else if (allowedTenants !== null && allowedTenants.length > 0) {
      tenantFilter = ' AND r.tenant_id IN (' + allowedTenants.map(() => '?').join(',') + ')';
      params = [...allowedTenants];
    }
    
    if (status) {
      tenantFilter += ' AND r.status = ?';
      params.push(status);
    }

    const rows = await db.query(
      `SELECT r.*, t.nama_sekolah
      FROM spmb_registrations r
      JOIN tenants t ON r.tenant_id = t.tenant_id
      WHERE 1=1` + tenantFilter + `
      ORDER BY r.created_at DESC
      LIMIT 500`,
      params
    );

    res.json({ success: true, data: rows || [] });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

router.post('/spmb/register', spmbRegistrationUpload, async (req, res) => {
  try {
    const body = req.body || {};
    const files = req.files || {};

    const required = ['nama', 'nik', 'email', 'no_wa', 'tempat_lahir', 'tanggal_lahir', 'jenis_kelamin', 'alamat', 'pendidikan_terakhir', 'jurusan', 'nama_sekolah_pendidikan', 'tahun_angkatan', 'tenant_id', 'jabatan_di_unit'];
    const missing = required.filter(f => !body[f] && body[f] !== 0);
    if (missing.length) return res.status(400).json({ success: false, message: 'Field wajib: ' + missing.join(', ') });

    const requiredFiles = ['foto', 'ktp', 'kk', 'ijazah'];
    const missingFiles = requiredFiles.filter(f => !files[f] || !files[f][0]);
    if (missingFiles.length) return res.status(400).json({ success: false, message: 'File wajib diupload: ' + missingFiles.join(', ') });

    // Determinasi path penyimpanan (server vs lokal)
    const determinePath = (fileField, fieldName) => {
      if (!files[fileField] || !files[fileField][0]) return null;
      const localPath = files[fileField][0].path.replace(/\\/g, '/');
      
      // Keep profile photo and transfer proof local, upload others to server
      if (SERVER_UPLOAD_ENABLED && !LOCAL_EXCEPTIONS.includes(fieldName)) {
        return SERVER_BASE_PATH + 'spmb-' + Date.now() + path.extname(files[fileField][0].originalname);
      }
      return localPath;
    };

    const fotoPath = determinePath('foto', 'foto');
    const ktpPath = determinePath('ktp', 'ktp');
    const kkPath = determinePath('kk', 'kk');
    const ijazahPath = determinePath('ijazah', 'ijazah');

    const passwordHash = body.password ? bcrypt.hashSync(body.password, 10) : null;

    await db.query(
      `INSERT INTO spmb_registrations (tenant_id, nama, nik, email, no_wa, tempat_lahir, tanggal_lahir, jenis_kelamin, alamat, pendidikan_terakhir, jurusan, nama_sekolah_pendidikan, tahun_angkatan, jabatan_di_unit, status, password_hash, foto_path, ktp_path, kk_path, ijazah_path)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)`,
      [body.tenant_id, body.nama, body.nik, body.email, body.no_wa, body.tempat_lahir, body.tanggal_lahir, body.jenis_kelamin, body.alamat, body.pendidikan_terakhir, body.jurusan, body.nama_sekolah_pendidikan, body.tahun_angkatan, body.jabatan_di_unit, passwordHash, fotoPath, ktpPath, kkPath, ijazahPath]
    );

    res.json({ success: true, message: 'Pendaftaran panitia berhasil dikirim' });
  } catch (error) {
    console.error('SPMB register error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

router.post('/spmb/auth/login', async (req, res) => {
  try {
    const { email, password, tenant_id } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ success: false, message: 'Email dan password wajib diisi' });
    }

    let query = 'SELECT * FROM spmb_registrations WHERE email = ? AND status = "approved"';
    const params = [email];
    if (tenant_id) {
      query += ' AND tenant_id = ?';
      params.push(tenant_id);
    }
    query += ' LIMIT 1';

    const [rows] = await db.query(query, params);
    const user = Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
    if (!user || !user.password_hash || !bcrypt.compareSync(password, user.password_hash)) {
      return res.status(401).json({ success: false, message: 'Email atau password salah' });
    }

    const committeeResult = await db.query('SELECT id, teacher_id FROM spmb_committees WHERE nama = ? AND tenant_id = ? AND is_active = 1 LIMIT 1', [user.nama, user.tenant_id]);
    const committee = Array.isArray(committeeResult) && committeeResult.length > 0 ? committeeResult[0] : null;

    const token = jwt.sign(
      { id: user.id, email: user.email, nama: user.nama, role: 'spmb_panitia', tenant_id: user.tenant_id, teacher_id: committee?.teacher_id || null, committee_id: committee?.id || null },
      SECRET_KEY,
      { expiresIn: '7d' }
    );

    const tenantResult = await db.query('SELECT nama_sekolah FROM tenants WHERE tenant_id = ?', [user.tenant_id]);
    const tenantName = Array.isArray(tenantResult) && tenantResult.length > 0 ? tenantResult[0].nama_sekolah : null;

    res.json({
      success: true,
      token,
      user: { id: user.id, nama: user.nama, email: user.email, role: 'spmb_panitia', tenant_id: user.tenant_id, tenant_name: tenantName, jabatan_di_unit: user.jabatan_di_unit, teacher_id: committee?.teacher_id || null, committee_id: committee?.id || null }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Custom middleware that accepts both main JWT and SPMB panitia JWT
const authenticateSpmbMe = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) {
    return res.status(401).json({ success: false, message: 'Akses ditolak. Token tidak ditemukan.' });
  }
  jwt.verify(token, SECRET_KEY, async (err, user) => {
    if (err) {
      return res.status(403).json({ success: false, message: 'Akses ditolak. Token tidak valid.' });
    }
    
    // Handle SPMB panitia token
    if (user.role === 'spmb_panitia') {
      req.user = user;
      return next();
    }
    
    // Handle main token (admin/guru)
    if (user.guru_id || user.teacher_id) {
      req.user = user;
      return next();
    }
    
    return res.status(403).json({ success: false, message: 'Token tidak valid untuk endpoint ini.' });
  });
};

router.get('/spmb/me', authenticateSpmbMe, async (req, res) => {
  try {
    // SPMB panitia token has committee_id directly
    if (req.user.role === 'spmb_panitia') {
      const committeeId = req.user.committee_id;
      if (!committeeId) {
        return res.status(404).json({ success: false, message: 'Committee ID tidak ditemukan di token' });
      }
      
      // Get committee info
      const meResult = await db.query(
        `SELECT sc.id, sc.nama, sc.tenant_id, sc.teacher_id, sc.spmb_role, t.nama_sekolah
         FROM spmb_committees sc
         JOIN tenants t ON t.tenant_id = sc.tenant_id
         WHERE sc.id = ? AND sc.is_active = 1
         LIMIT 1`,
        [committeeId]
      );
      
      const panitia = Array.isArray(meResult) && meResult.length > 0 ? meResult[0] : null;
      if (!panitia) {
        return res.status(404).json({ success: false, message: 'Panitia tidak ditemukan' });
      }
      
      // Get divisions
      const divResult = await db.query(
        'SELECT division FROM spmb_committee_divisions WHERE committee_id = ?',
        [panitia.id]
      );
      const divisions = (divResult || []).map(r => r.division);
      
      // Get email and no_wa from teachers table (via teacher_id)
      const teacherResult = await db.query('SELECT email, no_wa FROM teachers WHERE id = ? LIMIT 1', [panitia.teacher_id]);
      const teacherInfo = Array.isArray(teacherResult) && teacherResult.length > 0 ? teacherResult[0] : {};
      
      return res.json({ 
        success: true, 
        data: { 
          id: panitia.id,
          nama: panitia.nama,
          email: teacherInfo.email,
          no_wa: teacherInfo.no_wa,
          jabatan_di_unit: panitia.spmb_role || '',
          tenant_id: panitia.tenant_id,
          tenant_name: panitia.nama_sekolah,
          teacher_id: panitia.teacher_id,
          divisions: divisions,
          committee_id: panitia.id,
          role: 'spmb_panitia',
          memberships: [{ committee_id: panitia.id, tenant_id: panitia.tenant_id, tenant_name: panitia.nama_sekolah, spmb_role: panitia.spmb_role || '', divisions }]
        } 
      });
    }
    
    // Main token - use guru_id/teacher_id
    const teacherId = req.user.guru_id || req.user.teacher_id;
    if (!teacherId) {
      return res.status(403).json({ success: false, message: 'User tidak memiliki guru_id' });
    }
    
    // Semua keanggotaan panitia aktif guru ini (bisa lintas tenant/divisi); ?tenant_id memilih konteksnya.
    const allResult = await db.query(
      `SELECT sc.id, sc.nama, sc.tenant_id, sc.teacher_id, sc.spmb_role, t.nama_sekolah
       FROM spmb_committees sc
       JOIN tenants t ON t.tenant_id = sc.tenant_id
       WHERE sc.teacher_id = ? AND sc.is_active = 1
       ORDER BY sc.id ASC`,
      [teacherId]
    );
    const allMemberships = Array.isArray(allResult) ? allResult : [];
    if (!allMemberships.length) {
      return res.status(404).json({ success: false, message: 'Panitia tidak ditemukan' });
    }

    const memberships = [];
    for (const m of allMemberships) {
      const divRows = await db.query('SELECT division FROM spmb_committee_divisions WHERE committee_id = ?', [m.id]);
      memberships.push({
        committee_id: m.id,
        tenant_id: m.tenant_id,
        tenant_name: m.nama_sekolah,
        spmb_role: m.spmb_role || '',
        divisions: (divRows || []).map(r => r.division)
      });
    }

    const requestedTenant = req.query.tenant_id || null;
    let panitia = memberships.length ? allMemberships[0] : null;
    if (requestedTenant) {
      const foundIdx = memberships.findIndex(mb => String(mb.tenant_id) === String(requestedTenant));
      if (foundIdx < 0) {
        return res.status(404).json({ success: false, message: 'Panitia tidak ditemukan untuk tenant ini', memberships });
      }
      panitia = allMemberships[foundIdx];
    }
    const divisions = memberships.find(mb => mb.committee_id === panitia.id)?.divisions || [];
    
    // Get email and no_wa from teachers table (via teacher_id)
    const teacherResult = await db.query('SELECT email, no_wa FROM teachers WHERE id = ? LIMIT 1', [teacherId]);
    const teacherInfo = Array.isArray(teacherResult) && teacherResult.length > 0 ? teacherResult[0] : {};
    
    res.json({ 
      success: true, 
      data: { 
        id: panitia.id,
        nama: panitia.nama,
        email: teacherInfo.email,
        no_wa: teacherInfo.no_wa,
        jabatan_di_unit: panitia.spmb_role || '',
        tenant_id: panitia.tenant_id,
        tenant_name: panitia.nama_sekolah,
        teacher_id: panitia.teacher_id,
        divisions: divisions,
        committee_id: panitia.id,
        memberships
      } 
    });
  } catch (error) {
    console.error('[SPMB_ME_ERROR]', error);
    res.status(401).json({ success: false, message: 'Token tidak valid' });
  }
});

// GET /api/spmb/panitia-status - Check if current user (main token) is SPMB panitia
router.get('/spmb/panitia-status', authenticateToken, async (req, res) => {
  try {
    // req.user comes from main authenticateToken middleware
    if (!req.user) {
      return res.json({ success: false, is_panitia: false });
    }
    
    // Check if user has teacher_id
    const teacherId = req.user.guru_id || req.user.teacher_id;
    if (!teacherId) {
      return res.json({ success: false, is_panitia: false });
    }
    
    // Semua keanggotaan aktif guru ini; ?tenant_id memilih konteks (default pertama).
    const panitiaResult = await db.query(
      `SELECT sc.id, sc.tenant_id, sc.nama, sc.spmb_role, t.nama_sekolah
       FROM spmb_committees sc
       JOIN tenants t ON t.tenant_id = sc.tenant_id
       WHERE sc.teacher_id = ? AND sc.is_active = 1
       ORDER BY sc.id ASC`,
      [teacherId]
    );
    const allPanitia = Array.isArray(panitiaResult) ? panitiaResult : [];
    if (!allPanitia.length) {
      return res.json({ success: true, is_panitia: false, memberships: [] });
    }

    const memberships = [];
    for (const m of allPanitia) {
      const divRows = await db.query('SELECT division FROM spmb_committee_divisions WHERE committee_id = ?', [m.id]);
      memberships.push({
        committee_id: m.id, tenant_id: m.tenant_id, tenant_name: m.nama_sekolah,
        spmb_role: m.spmb_role || '', divisions: (divRows || []).map(r => r.division)
      });
    }

    const requestedTenant = req.query.tenant_id || null;
    let panitia = allPanitia[0];
    if (requestedTenant) {
      const foundIdx = memberships.findIndex(mb => String(mb.tenant_id) === String(requestedTenant));
      if (foundIdx < 0) {
        return res.json({ success: true, is_panitia: false, memberships });
      }
      panitia = allPanitia[foundIdx];
    }
    const divisions = memberships.find(mb => mb.committee_id === panitia.id)?.divisions || [];
    
    res.json({ 
      success: true, 
      is_panitia: true, 
      tenant_id: panitia.tenant_id,
      tenant_name: panitia.nama_sekolah,
      committee_id: panitia.id,
      nama: panitia.nama,
      divisions: divisions,
      memberships
    });
  } catch (error) {
    console.error('[SPMB PANITIA STATUS]', error);
    res.json({ success: false, is_panitia: false });
  }
});

router.get('/spmb/committees/active', authenticateToken, async (req, res) => {
  try {
    // Use main token - get tenant_id from query or from user's assignments
    const tenantId = req.query.tenant_id || (req.user.assignments?.[0]?.tenant_id);
    const teacherId = req.user.guru_id || req.user.teacher_id;

    if (!tenantId) {
      return res.status(400).json({ success: false, message: 'tenant_id tidak ditemukan. Kirim sebagai query param.' });
    }
    if (!teacherId) {
      return res.status(400).json({ success: false, message: 'teacher_id tidak ditemukan di token.' });
    }

    const query = 'SELECT sc.*, t.nama as nama_guru FROM spmb_committees sc LEFT JOIN teachers t ON sc.teacher_id = t.id WHERE sc.tenant_id = ? AND sc.teacher_id = ? AND sc.is_active = 1 ORDER BY sc.created_at DESC LIMIT 100';
    const params = [tenantId, teacherId];

    const committeesResult = await db.query(query, params);
    res.json({ success: true, data: committeesResult });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

router.get('/admin/spmb/registrations', authenticateSpmbAdmin, async (req, res) => {
  try {
    const tenantId = getTenant(req);
    if (!tenantId) return res.status(400).json({ success: false, message: 'tenant_id wajib diisi' });
    
    const allowedTenants = getSpmbAdminTenants(req);
    if (allowedTenants !== null && !allowedTenants.includes(tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
    }
    
    const registrationsResult = await db.query('SELECT * FROM spmb_registrations WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 200', [tenantId]);
    res.json({ success: true, data: registrationsResult });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

router.post('/admin/spmb/registrations/:id/approve', authenticateSpmbAdmin, async (req, res) => {
  try {
    const regResult = await db.query('SELECT * FROM spmb_registrations WHERE id = ? LIMIT 1', [req.params.id]);
    const reg = Array.isArray(regResult) && regResult.length > 0 ? regResult[0] : null;
    if (!reg) return res.status(404).json({ success: false, message: 'Pendaftaran tidak ditemukan' });
    
    const allowedTenants = getSpmbAdminTenants(req);
    if (allowedTenants !== null && !allowedTenants.includes(reg.tenant_id)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
    }

    await db.query("UPDATE spmb_registrations SET status = 'approved' WHERE id = ?", [req.params.id]);

    const userResult = await db.query(
      'INSERT INTO users (username, email, password, role, guru_id, tenant_id, is_profile_complete, is_default_password) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [reg.email, reg.email, reg.password_hash || bcrypt.hashSync('changeme123', 10), 'spmb_panitia', null, reg.tenant_id, 1, reg.password_hash ? 0 : 1]
    );
    const userId = userResult.insertId;

    // Find or create teacher record for committee member
    // teacher_id in spmb_committees must reference teachers.id (not users.id)
    let teacherId = null;
    const teacherCheck = await db.query('SELECT id FROM teachers WHERE email = ? LIMIT 1', [reg.email]);
    if (teacherCheck.length > 0) {
      teacherId = teacherCheck[0].id;
    } else if (reg.nik) {
      // Also check by NIK
      const teacherByNik = await db.query('SELECT id FROM teachers WHERE nik = ? LIMIT 1', [reg.nik]);
      if (teacherByNik.length > 0) {
        teacherId = teacherByNik[0].id;
      }
    }
    
    if (!teacherId) {
      // Create minimal teacher record for external committee registration
      const teacherResult = await db.query(
        'INSERT INTO teachers (nama, email, nik, no_wa, status_aktif, created_at) VALUES (?, ?, ?, ?, 1, NOW())',
        [reg.nama, reg.email, reg.nik || null, reg.no_wa || null]
      );
      teacherId = teacherResult.insertId;
    }

    await db.query('INSERT INTO spmb_committees (tenant_id, teacher_id, nama, spmb_role, is_active) VALUES (?, ?, ?, ?, 1)', 
      [reg.tenant_id, teacherId, reg.nama, reg.jabatan_di_unit]);

    await db.query('UPDATE spmb_registrations SET user_id = ? WHERE id = ?', [userId, req.params.id]);

    res.json({ success: true, message: 'Pendaftaran disetujui dan akun panitia dibuat' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

router.post('/admin/spmb/registrations/:id/reject', authenticateSpmbAdmin, async (req, res) => {
  try {
    const regResult = await db.query('SELECT * FROM spmb_registrations WHERE id = ? LIMIT 1', [req.params.id]);
    const reg = Array.isArray(regResult) && regResult.length > 0 ? regResult[0] : null;
    if (!reg) return res.status(404).json({ success: false, message: 'Pendaftaran tidak ditemukan' });
    
    const allowedTenants = getSpmbAdminTenants(req);
    if (allowedTenants !== null && !allowedTenants.includes(reg.tenant_id)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
    }
    
    await db.query("UPDATE spmb_registrations SET status = 'rejected' WHERE id = ?", [req.params.id]);
    res.json({ success: true, message: 'Pendaftaran ditolak' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

const spmbStudentUpload = spmbUpload.any();

// POST /api/spmb/student/apply - public student application
router.post('/spmb/student/apply', spmbStudentUpload, async (req, res) => {
  try {
    const body = req.body || {};
    const files = {};
    if (Array.isArray(req.files)) {
      for (const f of req.files) {
        if (!files[f.fieldname]) files[f.fieldname] = [];
        files[f.fieldname].push(f);
      }
    } else if (req.files && typeof req.files === 'object') {
      Object.assign(files, req.files);
    }
    const tenantId = body.tenant_id;
    if (!tenantId) return res.status(400).json({ success: false, message: 'tenant_id wajib diisi' });
    if (!body.nama) return res.status(400).json({ success: false, message: 'Nama wajib diisi' });
    // Dokumen wajib mengikuti konfigurasi admin (default: foto saja).
    const defaultDocConfig = [
      { key: 'foto', label: 'Foto Siswa', required: true }
    ];
    let docConfig = defaultDocConfig;
    try {
      const settingsForDocs = await getSettings(tenantId);
      if (settingsForDocs?.dokumen_persyaratan) {
        const parsedDocs = JSON.parse(settingsForDocs.dokumen_persyaratan);
        if (Array.isArray(parsedDocs) && parsedDocs.length) docConfig = parsedDocs;
      }
    } catch (e) { /* pakai default */ }
    for (const doc of docConfig) {
      if (doc.required && !(files[doc.key] && files[doc.key][0])) {
        return res.status(400).json({ success: false, message: `File ${doc.label || doc.key} wajib diupload` });
      }
    }
    if (!files.bukti_pembayaran || !files.bukti_pembayaran[0]) return res.status(400).json({ success: false, message: 'Bukti pembayaran pendaftaran wajib diunggah' });

    // Dokumen kustom dari konfigurasi admin (di luar 5 slot tetap) -> disimpan sebagai JSON {key:{label,path}}.
    const FIXED_DOC_KEYS = ['foto', 'kk', 'akta', 'ijazah', 'rapor', 'bukti_pembayaran'];
    const dokumenLainnya = {};
    docConfig.forEach(doc => {
      if (FIXED_DOC_KEYS.includes(doc.key)) return;
      const f = files[doc.key] && files[doc.key][0];
      if (f) dokumenLainnya[doc.key] = { label: doc.label || doc.key, path: f.path.replace(/\\/g, '/') };
    });
    const dokumenLainnyaJson = Object.keys(dokumenLainnya).length ? JSON.stringify(dokumenLainnya) : null;

    // Check if registration is open (config.is_open OR active wave)
    const settings = await getSettings(tenantId);
    const isOpenByConfig = settings ? !!settings.is_open : false;
    const wavesResult = await db.query('SELECT id, biaya_pendaftaran, tahun_ajaran FROM spmb_waves WHERE tenant_id = ? AND is_active = 1 AND registration_start <= CURDATE() AND registration_end >= CURDATE() ORDER BY tahun_ajaran ASC, wave_number ASC, id ASC', [tenantId]);
    let openWaves = Array.isArray(wavesResult) ? wavesResult : [];
    // Gelombang otomatis: hanya dari tahun ajaran aktif (bila ada TA aktif).
    const taRows = await db.query('SELECT tahun_ajaran FROM spmb_tahun_ajaran WHERE tenant_id = ? AND is_active = 1 ORDER BY id ASC LIMIT 1', [tenantId]);
    const activeTA = (Array.isArray(taRows) && taRows.length > 0) ? taRows[0].tahun_ajaran : null;
    if (activeTA) openWaves = openWaves.filter(w => !w.tahun_ajaran || w.tahun_ajaran === activeTA);
    const isOpenByWave = openWaves.length > 0;
    const clientWaveId = body.wave_id ? String(body.wave_id) : '';
    const assignedWave = openWaves.find(w => String(w.id) === clientWaveId) || openWaves[0] || null;
    const effectiveWaveId = assignedWave ? assignedWave.id : (body.wave_id || null);
    
    if (!isOpenByConfig && !isOpenByWave) {
      return res.status(403).json({ success: false, message: 'Pendaftaran saat ini ditutup. Silakan hubungi sekolah.' });
    }

    // Snapshot nominal biaya pendaftaran dari gelombang otomatis (tidak mempercayai nominal dari klien).
    let biayaPendaftaran = assignedWave ? assignedWave.biaya_pendaftaran : null;
    if (biayaPendaftaran === null && body.wave_id && !assignedWave) {
      const waveRows = await db.query('SELECT biaya_pendaftaran FROM spmb_waves WHERE id = ? AND tenant_id = ? LIMIT 1', [body.wave_id, tenantId]);
      if (Array.isArray(waveRows) && waveRows.length > 0) biayaPendaftaran = waveRows[0].biaya_pendaftaran;
    }

    // duplicate nisn check
    if (body.nisn) {
      const dup = await db.query('SELECT id FROM spmb_student_applications WHERE tenant_id = ? AND nisn = ? LIMIT 1', [tenantId, body.nisn]);
      if (Array.isArray(dup) && dup.length > 0) {
        return res.status(409).json({ success: false, message: 'NISN sudah terdaftar' });
      }
    }

    const applicationYear = body.tahun_ajaran || new Date().getFullYear();
    const dokumenStorage = {};

    // Simpan dulu dengan path kosong (diupdate setelah insertId); dokumen_storage default NULL
    const result = await db.query(
      `INSERT INTO spmb_student_applications (tenant_id, program_id, wave_id, nama, nik, nisn, tempat_lahir, tanggal_lahir, jenis_kelamin, alamat, nama_orang_tua, no_wa_ortu, email_ortu, pendidikan_terakhir, nama_sekolah_asal, tahun_lulus, payment_amount, biaya_pendaftaran, source_student_id, dokumen_lainnya)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [tenantId, body.program_id || null, effectiveWaveId, body.nama, body.nik || null, body.nisn || null, body.tempat_lahir || null, body.tanggal_lahir || null, body.jenis_kelamin || null, body.alamat || null, body.nama_orang_tua || null, body.no_wa_ortu || null, body.email_ortu || null, body.pendidikan_terakhir || null, body.nama_sekolah_asal || null, body.tahun_lulus || null, body.payment_amount || 0, biayaPendaftaran, (body.source_student_id ? parseInt(body.source_student_id, 10) || null : null), dokumenLainnyaJson]
    );
    const applicationId = result.insertId;

    // Proses setiap berkas: cloud (foto/bukti) tetap lokal, garage (kk/akta/ijazah/rapor/ktp + custom) ke S3
    const fixedDocKeys = ['foto', 'ktp', 'kk', 'akta', 'ijazah', 'rapor', 'bukti_pembayaran'];
    const pathColumnMap = {
      foto: 'foto_path',
      ktp: 'ktp_path',
      kk: 'kk_path',
      akta: 'akta_path',
      ijazah: 'ijazah_path',
      rapor: 'rapor_path',
      bukti_pembayaran: 'bukti_pembayaran_path',
    };

    const updates = [];
    const updateParams = [];

    for (const fieldName of fixedDocKeys) {
      const f = files[fieldName] && files[fieldName][0];
      if (!f) continue;
      const target = resolveStorageTarget(fieldName);
      const localPath = f.path.replace(/\\/g, '/');
      if (target.provider === 'garage') {
        try {
          const buffer = fs.readFileSync(localPath);
          const objectKey = buildObjectKey(applicationYear, applicationId, fieldName, f.originalname);
          const uploaded = await uploadToGarage({
            buffer,
            objectKey,
            mimeType: f.mimetype,
          });
          // Hapus berkas temp lokal setelah sukses ke Garage
          try { fs.unlinkSync(localPath); } catch (_) {}
          updates.push(`${pathColumnMap[fieldName]} = ?`);
          updateParams.push(uploaded.object_key);
          dokumenStorage[fieldName] = buildStorageMeta({
            provider: 'garage',
            bucket: uploaded.bucket,
            object_key: uploaded.object_key,
            url: null,
            mime_type: f.mimetype,
            size: f.size,
          });
        } catch (err) {
          console.error(`[SPMB] Garage upload gagal untuk ${fieldName}:`, {
            code: err.code,
            name: err.name,
            message: err.message,
            httpStatusCode: err.$metadata && err.$metadata.httpStatusCode,
            requestId: err.$metadata && err.$metadata.requestId,
            causeCode: err.cause && err.cause.code,
            causeErrno: err.cause && err.cause.errno,
            stack: err.stack,
          });
          throw new Error(`Upload dokumen ${fieldName} ke penyimpanan Garage gagal: ${err.message}`);
        }
      } else {
        // cloud / lokal: simpan path lokal seperti sebelumnya
        updates.push(`${pathColumnMap[fieldName]} = ?`);
        updateParams.push(localPath);
        dokumenStorage[fieldName] = buildStorageMeta({
          provider: 'cloud',
          bucket: null,
          object_key: null,
          url: localPath,
          mime_type: f.mimetype,
          size: f.size,
        });
      }
    }

    // Dokumen custom (bukan fixed slot) -> selalu Garage
    const customDocKeys = Object.keys(dokumenLainnya || {});
    for (const key of customDocKeys) {
      if (fixedDocKeys.includes(key)) continue;
      const f = files[key] && files[key][0];
      if (!f) continue;
      const target = resolveStorageTarget(key);
      const localPath = f.path.replace(/\\/g, '/');
      if (target.provider === 'garage') {
        try {
          const buffer = fs.readFileSync(localPath);
          const objectKey = buildObjectKey(applicationYear, applicationId, key, f.originalname);
          const uploaded = await uploadToGarage({
            buffer,
            objectKey,
            mimeType: f.mimetype,
          });
          try { fs.unlinkSync(localPath); } catch (_) {}
          dokumenStorage[key] = buildStorageMeta({
            provider: 'garage',
            bucket: uploaded.bucket,
            object_key: uploaded.object_key,
            url: null,
            mime_type: f.mimetype,
            size: f.size,
          });
        } catch (err) {
          console.error(`[SPMB] Garage upload gagal untuk custom ${key}:`, {
            code: err.code,
            name: err.name,
            message: err.message,
            httpStatusCode: err.$metadata && err.$metadata.httpStatusCode,
            requestId: err.$metadata && err.$metadata.requestId,
            causeCode: err.cause && err.cause.code,
            causeErrno: err.cause && err.cause.errno,
            stack: err.stack,
          });
          throw new Error(`Upload dokumen ${key} ke penyimpanan Garage gagal: ${err.message}`);
        }
      } else {
        dokumenLainnya[key] = dokumenLainnya[key] || {};
        dokumenLainnya[key].path = localPath;
        dokumenStorage[key] = buildStorageMeta({
          provider: 'cloud',
          bucket: null,
          object_key: null,
          url: localPath,
          mime_type: f.mimetype,
          size: f.size,
        });
      }
    }

    if (updates.length > 0) {
      updateParams.push(applicationId);
      await db.query(`UPDATE spmb_student_applications SET ${updates.join(', ')} WHERE id = ?`, updateParams);
    }

    // Persist dokumen_lainnya (custom docs) dengan path terbaru
    const dokumenLainnyaJsonFinal = Object.keys(dokumenLainnya || {}).length ? JSON.stringify(dokumenLainnya) : null;
    if (dokumenLainnyaJsonFinal) {
      await db.query('UPDATE spmb_student_applications SET dokumen_lainnya = ? WHERE id = ?', [dokumenLainnyaJsonFinal, applicationId]);
    }

    const dokumenStorageJson = Object.keys(dokumenStorage).length ? JSON.stringify(dokumenStorage) : null;
    if (dokumenStorageJson) {
      await db.query('UPDATE spmb_student_applications SET dokumen_storage = ? WHERE id = ?', [dokumenStorageJson, applicationId]);
    }
    // Akun portal orang tua dibuat otomatis dari pendaftaran ini (login cukup pakai No WA).
    try {
      const parentWaDigits = String(body.no_wa_ortu || body.no_wa || '').replace(/\D/g, '');
      const parentName = String(body.nama_orang_tua || '').trim();
      if (parentWaDigits.length >= 9 && parentName) {
        const pVariants = new Set([parentWaDigits]);
        if (parentWaDigits.startsWith('62')) { pVariants.add(parentWaDigits.slice(2)); pVariants.add('0' + parentWaDigits.slice(2)); }
        else if (parentWaDigits.startsWith('0')) { pVariants.add(parentWaDigits.slice(1)); pVariants.add('62' + parentWaDigits.slice(1)); }
        else { pVariants.add('0' + parentWaDigits); pVariants.add('62' + parentWaDigits); }
        const pPlaceholders = [...pVariants].map(() => '?').join(',');
        const existingParents = await db.query(
          `SELECT id, email FROM parents WHERE REPLACE(REPLACE(REPLACE(REPLACE(no_wa, "+", ""), " ", ""), "-", ""), ".", "") IN (${pPlaceholders}) LIMIT 1`,
          [...pVariants]
        );
        if (!existingParents || !existingParents.length) {
          await db.query('INSERT INTO parents (nama_orang_tua, no_wa, email) VALUES (?, ?, ?)', [parentName, parentWaDigits, body.email_ortu || null]);
        } else if (!existingParents[0].email && body.email_ortu) {
          await db.query('UPDATE parents SET email = ? WHERE id = ?', [body.email_ortu, existingParents[0].id]);
        }
      }
    } catch (parentErr) {
      console.error('Auto-create parent account failed:', parentErr.message);
    }

    // Satu VA untuk semua pembayaran anak ini (pendaftaran -> biaya masuk -> SPP):
    // siswa bersumber memakai VA lamanya; pendaftar baru diterbitkan VA unik dari prefix BSI.
    let vaNumber = null;
    try {
      const srcId = body.source_student_id ? parseInt(body.source_student_id, 10) : null;
      if (srcId) {
        const srcRows = await db.query('SELECT va_number FROM students WHERE id = ? LIMIT 1', [srcId]);
        if (Array.isArray(srcRows) && srcRows.length > 0 && srcRows[0].va_number) vaNumber = String(srcRows[0].va_number).replace(/\D/g, '');
      }
      if (!vaNumber) {
        const prefix = process.env.BSI_VA_PREFIX || '832231';
        const base = 7000000000 + Number(result.insertId);
        for (let attempt = 0; attempt < 50; attempt++) {
          const candidate = prefix + String(base + attempt).padStart(10, '0');
          const clash = await db.query(
            'SELECT va_number FROM students WHERE va_number = ? UNION ALL SELECT va_number FROM spmb_student_applications WHERE va_number = ? LIMIT 1',
            [candidate, candidate]
          );
          if (!Array.isArray(clash) || clash.length === 0) { vaNumber = candidate; break; }
        }
      }
      if (vaNumber) {
        await db.query('UPDATE spmb_student_applications SET va_number = ? WHERE id = ?', [vaNumber, result.insertId]);
      }
    } catch (vaErr) {
      console.error('Generate applicant VA failed:', vaErr.message);
    }

    res.json({ success: true, message: 'Pendaftaran siswa berhasil dikirim', data: { id: result.insertId, va_number: vaNumber } });
  } catch (error) {
    // Handle Multer errors (file size limit, wrong file type) → 400 Bad Request
    if (error instanceof multer.MulterError) {
      return res.status(400).json({ success: false, message: error.message });
    }
    // Log detail error lengkap untuk debugging di production/hosting
    console.error('SPMB student apply error:', {
      message: error.message,
      code: error.code,
      errno: error.errno,
      sqlMessage: error.sqlMessage,
      sqlState: error.sqlState,
      stack: error.stack
    });
    res.status(500).json({ success: false, message: 'Terjadi kesalahan internal: ' + error.message });
  }
});

// GET /api/spmb/student/status/:id - check application status
router.get('/spmb/student/status/:id', async (req, res) => {
  try {
    const rows = await db.query(
      `SELECT sa.id, sa.nama, sa.no_wa_ortu, sa.va_number, sa.va_distributed_at, sa.status, sa.payment_status, sa.payment_amount, sa.biaya_pendaftaran, sa.created_at, sa.tenant_id, p.program_name, w.wave_name, w.tahun_ajaran
       FROM spmb_student_applications sa
       LEFT JOIN spmb_programs p ON sa.program_id = p.id
       LEFT JOIN spmb_waves w ON sa.wave_id = w.id
       WHERE sa.id = ? LIMIT 1`,
      [req.params.id]
    );
    const app = Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
    if (!app) return res.status(404).json({ success: false, message: 'Pendaftaran tidak ditemukan' });
    const phone = req.query.phone;
    if (phone) {
      const canonical = (v) => {
        const d = String(v || '').replace(/\D/g, '');
        if (d.startsWith('62')) return '0' + d.slice(2);
        if (d.startsWith('0')) return d;
        return d ? '0' + d : d;
      };
      if (canonical(phone) !== canonical(app.no_wa_ortu)) {
        return res.status(403).json({ success: false, message: 'Nomor WA tidak cocok' });
      }
    }
    delete app.no_wa_ortu;
    // VA belum dibagikan bendahara ke orang tua -> sembunyikan dari respons publik/setelah-selesai.
    if (!app.va_distributed_at) app.va_number = null;
    delete app.va_distributed_at;
    res.json({ success: true, data: app });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Ambil metadata dokumen aplikasi (untuk preview daftar berkas)
router.get('/spmb/documents/:applicationId/meta', authenticateToken, async (req, res) => {
  try {
    const tenantId = req.query.tenant_id || (req.user?.tenant_id);
    const rows = await db.query(
      'SELECT id, tenant_id, nama, no_wa_ortu, dokumen_storage FROM spmb_student_applications WHERE id = ? LIMIT 1',
      [req.params.applicationId]
    );
    const app = Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
    if (!app) return res.status(404).json({ success: false, message: 'Pendaftaran tidak ditemukan' });
    if (tenantId && app.tenant_id !== tenantId) {
      return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
    }
    let dokumenStorage = {};
    const rawStorage = app.dokumen_storage;
    if (rawStorage !== null && rawStorage !== undefined) {
      if (typeof rawStorage === 'object') {
        dokumenStorage = rawStorage;
      } else {
        try { dokumenStorage = JSON.parse(String(rawStorage) || '{}'); } catch (_) { dokumenStorage = {}; }
      }
    }

    // Fallback untuk record lama tanpa dokumen_storage: bangun dari kolom *._path
    const PATH_COLS = {
      foto_path: 'foto', kk_path: 'kk', akta_path: 'akta',
      ijazah_path: 'ijazah', rapor_path: 'rapor',
      bukti_pembayaran_path: 'bukti_pembayaran',
    };
    const GARAGE_DOC_TYPES_BACKEND = ['kk', 'akta', 'ijazah', 'rapor', 'ktp'];
    if (Object.keys(dokumenStorage).length === 0) {
      for (const [col, docType] of Object.entries(PATH_COLS)) {
        const val = app[col];
        if (val) {
          const provider = GARAGE_DOC_TYPES_BACKEND.includes(docType) ? 'garage' : 'cloud';
          dokumenStorage[docType] = {
            storage_provider: provider,
            bucket: provider === 'garage' ? (process.env.S3_BUCKET || 'spmb-ypwi') : null,
            object_key: provider === 'garage' ? val : null,
            url: provider === 'cloud' ? val : null,
            mime_type: null,
            size: null,
            uploaded_at: null,
          };
        }
      }
    }

    const list = Object.entries(dokumenStorage).map(([docType, meta]) => ({
      doc_type: docType,
      storage_provider: meta?.storage_provider || 'cloud',
      bucket: meta?.bucket || null,
      object_key: meta?.object_key || null,
      url: meta?.url || null,
      mime_type: meta?.mime_type || null,
      size: meta?.size || null,
      uploaded_at: meta?.uploaded_at || null,
    }));
    res.json({ success: true, data: { application_id: app.id, dokumen: list } });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Preview/unduh satu dokumen: cek hak akses ketat, lalu presigned URL (Garage) atau path lokal (cloud)
// Akses diizinkan jika (a) pemilik via phone cocok no_wa_ortu, atau (b) terautentikasi JWT dengan tenant yang cocok / admin.
router.get('/spmb/documents/:applicationId/:docType', async (req, res) => {
  try {
    const { applicationId, docType } = req.params;
    const phone = req.query.phone;

    // Verifikasi token JWT jika tersedia (opsional; tidak memblokir orang tua via phone)
    let authUser = null;
    const authHeader = req.headers['authorization'];
    if (authHeader && authHeader.startsWith('Bearer ')) {
      try {
        authUser = jwt.verify(authHeader.split(' ')[1], SECRET_KEY);
      } catch (_) {
        authUser = null;
      }
    }

    const rows = await db.query(
      'SELECT id, tenant_id, nama, no_wa_ortu, dokumen_storage FROM spmb_student_applications WHERE id = ? LIMIT 1',
      [applicationId]
    );
    const app = Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
    if (!app) return res.status(404).json({ success: false, message: 'Pendaftaran tidak ditemukan' });

    // Hak akses: pemilik via no_wa_ortu (phone) ATAU terautentikasi dengan tenant yang cocok / admin
    let isOwner = false;
    if (phone) {
      const canonical = (v) => {
        const d = String(v || '').replace(/\D/g, '');
        if (d.startsWith('62')) return '0' + d.slice(2);
        if (d.startsWith('0')) return d;
        return d ? '0' + d : d;
      };
      isOwner = canonical(phone) === canonical(app.no_wa_ortu);
    }

    let isTenantAccess = false;
    if (authUser) {
      const userTenant = authUser.tenant_id || (authUser.assignments && authUser.assignments[0] && authUser.assignments[0].tenant_id);
      if (userTenant === app.tenant_id) isTenantAccess = true;
      if (authUser.role === 'admin') isTenantAccess = true;
    }
    if (!isOwner && !isTenantAccess) {
      return res.status(403).json({ success: false, message: 'Akses ditolak ke dokumen ini' });
    }

    let dokumenStorage = {};
    const rawStorage2 = app.dokumen_storage;
    if (rawStorage2 !== null && rawStorage2 !== undefined) {
      if (typeof rawStorage2 === 'object') {
        dokumenStorage = rawStorage2;
      } else {
        try { dokumenStorage = JSON.parse(String(rawStorage2) || '{}'); } catch (_) { dokumenStorage = {}; }
      }
    }
    const meta = dokumenStorage[docType];
    if (!meta) return res.status(404).json({ success: false, message: 'Dokumen tidak ditemukan' });

    const provider = meta.storage_provider || 'cloud';
    if (provider === 'garage') {
      if (!meta.object_key) {
        return res.status(500).json({ success: false, message: 'Object key dokumen Garage kosong' });
      }
      try {
        const presignedUrl = await getGaragePresignedUrl(meta.object_key, 300);
        return res.json({
          success: true,
          data: {
            doc_type: docType,
            storage_provider: 'garage',
            bucket: meta.bucket,
            object_key: meta.object_key,
            url: presignedUrl,
            expires_in: 300,
            mime_type: meta.mime_type,
            size: meta.size,
          },
        });
      } catch (err) {
        console.error('[SPMB] Presigned URL gagal:', err.message);
        return res.status(500).json({ success: false, message: 'Gagal menghasilkan URL unduhan dokumen Garage' });
      }
    }

    // cloud / lokal
    return res.json({
      success: true,
      data: {
        doc_type: docType,
        storage_provider: 'cloud',
        bucket: null,
        object_key: null,
        url: meta.url || null,
        mime_type: meta.mime_type,
        size: meta.size,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Hapus satu dokumen aplikasi mengikuti storage_provider yang tersimpan di DB
router.delete('/spmb/documents/:applicationId/:docType', authenticateToken, async (req, res) => {
  try {
    const { applicationId, docType } = req.params;
    const tenantId = req.query.tenant_id || (req.user?.tenant_id);
    if (!tenantId) return res.status(400).json({ success: false, message: 'tenant_id wajib diisi' });

    const rows = await db.query(
      'SELECT id, tenant_id, dokumen_storage FROM spmb_student_applications WHERE id = ? LIMIT 1',
      [applicationId]
    );
    const app = Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
    if (!app) return res.status(404).json({ success: false, message: 'Pendaftaran tidak ditemukan' });
    if (app.tenant_id !== tenantId) {
      return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
    }

    let dokumenStorage = {};
    try { dokumenStorage = JSON.parse(app.dokumen_storage || '{}'); } catch (_) { dokumenStorage = {}; }
    const meta = dokumenStorage[docType];
    if (!meta) return res.status(404).json({ success: false, message: 'Dokumen tidak ditemukan' });

    const provider = meta.storage_provider || 'cloud';
    if (provider === 'garage' && meta.object_key) {
      try {
        await deleteFromGarage(meta.object_key);
      } catch (err) {
        console.error('[SPMB] Hapus dokumen Garage gagal:', err.message);
        return res.status(500).json({ success: false, message: 'Gagal menghapus dokumen di Garage: ' + err.message });
      }
    } else if (provider === 'cloud' && meta.url) {
      try {
        const fs = require('fs');
        const localPath = meta.url;
        if (fs.existsSync(localPath)) fs.unlinkSync(localPath);
      } catch (err) {
        console.error('[SPMB] Hapus dokumen lokal gagal:', err.message);
        return res.status(500).json({ success: false, message: 'Gagal menghapus dokumen lokal: ' + err.message });
      }
    }

    delete dokumenStorage[docType];
    // Hapus juga kolom path terstruktur bila ada
    const pathColumnMap = {
      foto: 'foto_path', ktp: 'ktp_path', kk: 'kk_path', akta: 'akta_path',
      ijazah: 'ijazah_path', rapor: 'rapor_path', bukti_pembayaran: 'bukti_pembayaran_path',
    };
    if (pathColumnMap[docType]) {
      await db.query(`UPDATE spmb_student_applications SET ${pathColumnMap[docType]} = NULL WHERE id = ?`, [applicationId]);
    }
    const dokumenStorageJson = Object.keys(dokumenStorage).length ? JSON.stringify(dokumenStorage) : null;
    await db.query('UPDATE spmb_student_applications SET dokumen_storage = ? WHERE id = ?', [dokumenStorageJson, applicationId]);

    res.json({ success: true, message: `Dokumen ${docType} dihapus`, data: { doc_type: docType, storage_provider: provider } });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/spmb/student/check-nik?nik=... - Cek kecocokan NIK untuk auto-fill lintas jenjang
router.get('/spmb/student/check-nik', async (req, res) => {
  try {
    const nik = String(req.query.nik || '').replace(/\D/g, '');
    if (!/^\d{16}$/.test(nik)) {
      return res.status(400).json({ success: false, message: 'NIK harus 16 digit angka' });
    }

    // 1) Data siswa aktif/alumni lintas unit (kolom students.nik diisi dari pendaftaran SPMB sebelumnya)
    const stuRows = await db.query(
      `SELECT s.id AS source_student_id, s.nama_siswa, s.nis, s.nisn, s.jenis_kelamin, s.status, s.tahun_masuk,
              t.nama_sekolah, t.tenant_id AS source_tenant_id, c.nama_kelas, c.tingkatan,
              p.nama_orang_tua, p.no_wa, p.email
       FROM students s
       LEFT JOIN tenants t ON t.tenant_id = s.tenant_id
       LEFT JOIN classes c ON c.id = s.class_id
       LEFT JOIN parents p ON p.id = s.parent_id
       WHERE s.nik = ?
       ORDER BY (s.status = 'aktif') DESC, s.id DESC
       LIMIT 1`,
      [nik]
    );
    if (Array.isArray(stuRows) && stuRows.length > 0) {
      const s = stuRows[0];
      return res.json({
        success: true,
        found: true,
        source: 'students',
        student: {
          source_student_id: s.source_student_id,
          nama: s.nama_siswa,
          nis: s.nis,
          nisn: s.nisn,
          jenis_kelamin: s.jenis_kelamin,
          status: s.status,
          tahun_masuk: s.tahun_masuk,
          nama_sekolah: s.nama_sekolah,
          nama_kelas: s.nama_kelas,
          tingkatan: s.tingkatan,
          nama_orang_tua: s.nama_orang_tua,
          no_wa_ortu: s.no_wa,
          email_ortu: s.email
        }
      });
    }

    // 2) Pendaftaran SPMB sebelumnya dengan NIK yang sama (termasuk yang sudah enrolled & tertaut student)
    const appRows = await db.query(
      `SELECT sa.id AS application_id, sa.nama, sa.nisn, sa.jenis_kelamin, sa.tempat_lahir, sa.tanggal_lahir, sa.alamat,
              sa.nama_orang_tua, sa.no_wa_ortu, sa.email_ortu, sa.pendidikan_terakhir, sa.nama_sekolah_asal, sa.tahun_lulus,
              sa.status, sa.student_id, t.nama_sekolah
       FROM spmb_student_applications sa
       LEFT JOIN tenants t ON t.tenant_id = sa.tenant_id
       WHERE sa.nik = ?
       ORDER BY sa.created_at DESC
       LIMIT 1`,
      [nik]
    );
    if (Array.isArray(appRows) && appRows.length > 0) {
      const a = appRows[0];
      return res.json({
        success: true,
        found: true,
        source: 'applications',
        student: {
          source_student_id: a.student_id || null,
          nama: a.nama,
          nis: null,
          nisn: a.nisn,
          jenis_kelamin: a.jenis_kelamin,
          tempat_lahir: a.tempat_lahir,
          tanggal_lahir: a.tanggal_lahir,
          alamat: a.alamat,
          status: a.status,
          nama_sekolah: a.nama_sekolah,
          nama_kelas: null,
          tingkatan: null,
          nama_orang_tua: a.nama_orang_tua,
          no_wa_ortu: a.no_wa_ortu,
          email_ortu: a.email_ortu,
          pendidikan_terakhir: a.pendidikan_terakhir,
          nama_sekolah_asal: a.nama_sekolah_asal,
          tahun_lulus: a.tahun_lulus
        }
      });
    }

    return res.json({ success: true, found: false, source: null, student: null });
  } catch (error) {
    console.error('SPMB check-nik error:', error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/spmb/student/by-parent?tenant_id=XXX&phone=08... - Portal Orang Tua: SEMUA anak dari satu No WA
// (tenant_id opsional: tanpa tenant_id hasilnya mencakup semua sekolah; respons: {applications, students})
router.get('/spmb/student/by-parent', async (req, res) => {
  try {
    const tenantId = req.query.tenant_id || null;
    const phoneRaw = String(req.query.phone || '').replace(/\D/g, '');
    if (phoneRaw.length < 9) return res.status(400).json({ success: false, message: 'Nomor WA tidak valid' });

    const variants = new Set([phoneRaw]);
    if (phoneRaw.startsWith('62')) {
      variants.add(phoneRaw.slice(2));
      variants.add('0' + phoneRaw.slice(2));
    } else if (phoneRaw.startsWith('0')) {
      variants.add(phoneRaw.slice(1));
      variants.add('62' + phoneRaw.slice(1));
    } else {
      variants.add('0' + phoneRaw);
      variants.add('62' + phoneRaw);
    }
    const variantList = [...variants];
    const placeholders = variantList.map(() => '?').join(',');
    const normWa = (expr) => `REPLACE(REPLACE(REPLACE(${expr}, ' ', ''), '-', ''), '.', '')`;

    const tenantCondApps = tenantId ? 'AND sa.tenant_id = ?' : '';
    const appParams = tenantId ? [...variantList, tenantId] : [...variantList]; // urutan placeholder SQL: WA dulu, tenant terakhir
    const applications = await db.query(
      `SELECT sa.id, sa.nama, sa.foto_path, sa.va_number, sa.jenis_kelamin, sa.student_id, sa.status, sa.payment_status, sa.payment_amount, sa.biaya_pendaftaran, sa.created_at, sa.tenant_id, p.program_name, w.wave_name, w.tahun_ajaran, w.jadwal_kegiatan, w.rincian_biaya, sa.va_distributed_at, sa.jadwal_kehadiran, t.nama_sekolah
       FROM spmb_student_applications sa
       LEFT JOIN spmb_programs p ON sa.program_id = p.id
       LEFT JOIN spmb_waves w ON sa.wave_id = w.id
       LEFT JOIN tenants t ON t.tenant_id = sa.tenant_id
       WHERE ${normWa('sa.no_wa_ortu')} IN (${placeholders}) ${tenantCondApps}
       ORDER BY sa.created_at DESC`,
      appParams
    );

    const tenantCondStudents = tenantId ? 'AND s.tenant_id = ?' : '';
    const studentParams = tenantId ? [...variantList, tenantId] : [...variantList];
    const students = await db.query(
      `SELECT s.id, s.nama_siswa, s.nis, s.status, s.tahun_masuk, s.tenant_id, t.nama_sekolah, c.nama_kelas
       FROM students s
       JOIN parents p ON p.id = s.parent_id
       JOIN tenants t ON t.tenant_id = s.tenant_id
       LEFT JOIN classes c ON c.id = s.class_id
       WHERE ${normWa('p.no_wa')} IN (${placeholders}) AND (s.status = 'aktif' OR s.status = 'alumni' OR s.status = '' OR s.status IS NULL) ${tenantCondStudents}
       ORDER BY t.nama_sekolah ASC, s.nama_siswa ASC`,
      studentParams
    );

    // VA & rincian biaya masuk hanya tampil ke orang tua SETELAH dibagikan bendahara.
    (Array.isArray(applications) ? applications : []).forEach(a => {
      if (!a.va_distributed_at) {
        a.va_number = null;
        a.biaya_masuk = null;
      } else {
        let parsedItems = parseRincianV2(a.rincian_biaya);
        if (!parsedItems) {
          parsedItems = String(a.rincian_biaya || '').split('\n').map(l => l.trim()).filter(Boolean).map(line => {
            const idx = line.lastIndexOf('|');
            const nominalRaw = idx > 0 ? line.slice(idx + 1).replace(/[^0-9]/g, '') : '';
            return { keterangan: idx > 0 ? line.slice(0, idx).trim() : line, nominal: nominalRaw ? Number(nominalRaw) : 0, varian: 'semua', children: [] };
          });
        }
        const items = parsedItems.filter(it => {
          const v = it.varian || 'semua';
          return v === 'semua' || (a.jenis_kelamin === 'L' && v === 'ikhwan') || (a.jenis_kelamin === 'P' && v === 'akhwat');
        });
        a.biaya_masuk = items.length ? { total: items.reduce((s, it) => s + rincianItemTotal(it), 0), items } : null;
      }
      delete a.rincian_biaya;
      delete a.va_distributed_at;
    });

    res.json({
      success: true,
      data: {
        applications: Array.isArray(applications) ? applications : [],
        students: Array.isArray(students) ? students : []
      }
    });
  } catch (error) {
    console.error('SPMB by-parent error:', error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

// Admin: list student applications
router.get('/admin/spmb/students', authenticateSpmbAdmin, requireSpmbDivision(['verifikator', 'ketua']), async (req, res) => {
  try {
    const tenantId = getTenant(req);
    if (!tenantId) return res.status(400).json({ success: false, message: 'tenant_id wajib diisi' });
    
    const allowedTenants = getSpmbAdminTenants(req);
    if (allowedTenants !== null && !allowedTenants.includes(tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
    }
    
    let query = 'SELECT sa.*, p.program_name, w.wave_name, w.tahun_ajaran, w.jadwal_kegiatan FROM spmb_student_applications sa LEFT JOIN spmb_programs p ON sa.program_id = p.id LEFT JOIN spmb_waves w ON sa.wave_id = w.id WHERE sa.tenant_id = ?';
    const params = [tenantId];
    if (req.query.status) { query += ' AND sa.status = ?'; params.push(req.query.status); }
    if (req.query.wave_id) { query += ' AND sa.wave_id = ?'; params.push(req.query.wave_id); }
    query += ' ORDER BY sa.created_at DESC LIMIT 500';
    const rows = await db.query(query, params);
    res.json({ success: true, data: rows });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Admin: detail
router.get('/admin/spmb/students/:id', authenticateSpmbAdmin, requireSpmbDivision(['verifikator', 'ketua']), async (req, res) => {
  try {
    const rows = await db.query('SELECT sa.*, p.program_name, w.wave_name, w.tahun_ajaran, w.jadwal_kegiatan FROM spmb_student_applications sa LEFT JOIN spmb_programs p ON sa.program_id = p.id LEFT JOIN spmb_waves w ON sa.wave_id = w.id WHERE sa.id = ? LIMIT 1', [req.params.id]);
    const app = Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
    if (!app) return res.status(404).json({ success: false, message: 'Pendaftaran tidak ditemukan' });
    
    const allowedTenants = getSpmbAdminTenants(req);
    if (allowedTenants !== null && !allowedTenants.includes(app.tenant_id)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak' });
    }
    
    res.json({ success: true, data: app });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Admin: verify
router.post('/admin/spmb/students/:id/verify', authenticateSpmbAdmin, requireSpmbDivision(['verifikator']), async (req, res) => {
  try {
    const rows = await db.query('SELECT sa.tenant_id, sa.nama, sa.no_wa_ortu, sa.nama_orang_tua, t.nama_sekolah FROM spmb_student_applications sa LEFT JOIN tenants t ON t.tenant_id = sa.tenant_id WHERE sa.id = ? LIMIT 1', [req.params.id]);
    const app = Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
    if (!app) return res.status(404).json({ success: false, message: 'Pendaftaran tidak ditemukan' });
    
    const allowedTenants = getSpmbAdminTenants(req);
    if (allowedTenants !== null && !allowedTenants.includes(app.tenant_id)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
    }
    
    await db.query("UPDATE spmb_student_applications SET status = 'verified', reviewed_by = ?, reviewed_at = NOW() WHERE id = ? AND status = 'pending'", [req.user?.id || null, req.params.id]);
    notifyParentWa(app, 'pendaftarannya telah diverifikasi panitia dan menunggu penyelesaian pembayaran biaya pendaftaran');
    res.json({ success: true, message: 'Pendaftaran diverifikasi' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Admin: accept + auto enroll
router.post('/admin/spmb/students/:id/accept', authenticateSpmbAdmin, requireSpmbDivision(['verifikator']), async (req, res) => {
  try {
    const rows = await db.query('SELECT sa.*, t.nama_sekolah FROM spmb_student_applications sa LEFT JOIN tenants t ON t.tenant_id = sa.tenant_id WHERE sa.id = ? LIMIT 1', [req.params.id]);
    const app = Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
    if (!app) return res.status(404).json({ success: false, message: 'Pendaftaran tidak ditemukan' });
    if (app.status !== 'verified' && app.status !== 'pending') {
      return res.status(400).json({ success: false, message: 'Status tidak valid untuk diterima' });
    }
    // Biaya pendaftaran WAJIB lunas (terverifikasi bendahara) sebelum dapat diterima.
    if (app.payment_status !== 'paid') {
      return res.status(400).json({ success: false, message: 'Pendaftaran hanya bisa diterima jika pembayaran sudah Lunas (paid)' });
    }
    
    const allowedTenants = getSpmbAdminTenants(req);
    if (allowedTenants !== null && !allowedTenants.includes(app.tenant_id)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak' });
    }

    // DITERIMA != siswa aktif: status menjadi 'accepted' saja.
    // Konversi menjadi Siswa Aktif terjadi pada proses Naik Kelas tahun ajaran baru (transisi),
    // yang menetapkan rombel tujuan & menautkan orang tua — lihat POST /admin/tahun-ajaran/:id/transition.
    await db.query(
      "UPDATE spmb_student_applications SET status = 'accepted', reviewed_by = ?, reviewed_at = NOW() WHERE id = ?",
      [req.user?.id || null, req.params.id]
    );

    notifyParentWa(app, 'pendaftarannya DITERIMA. Selanjutnya anak Anda akan mengikuti jadwal kegiatan penerimaan, lalu resmi menjadi siswa aktif pada proses naik kelas tahun ajaran baru — pantau statusnya di Portal Orang Tua');
    res.json({ success: true, message: 'Pendaftaran diterima (menunggu proses naik kelas menjadi siswa aktif)' });
  } catch (error) {
    console.error('SPMB accept error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// Admin: reject
router.post('/admin/spmb/students/:id/reject', authenticateSpmbAdmin, requireSpmbDivision(['verifikator']), async (req, res) => {
  try {
    const rows = await db.query('SELECT sa.tenant_id, sa.nama, sa.no_wa_ortu, sa.nama_orang_tua, t.nama_sekolah FROM spmb_student_applications sa LEFT JOIN tenants t ON t.tenant_id = sa.tenant_id WHERE sa.id = ? LIMIT 1', [req.params.id]);
    const app = Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
    if (!app) return res.status(404).json({ success: false, message: 'Pendaftaran tidak ditemukan' });
    
    const allowedTenants = getSpmbAdminTenants(req);
    if (allowedTenants !== null && !allowedTenants.includes(app.tenant_id)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
    }
    
    const notes = (req.body && req.body.notes) || null;
    await db.query("UPDATE spmb_student_applications SET status = 'rejected', notes = ?, reviewed_by = ?, reviewed_at = NOW() WHERE id = ?", [notes, req.user?.id || null, req.params.id]);
    notifyParentWa(app, 'pendaftarannya belum dapat diterima saat ini' + (notes ? ` (catatan panitia: ${notes})` : '') + '. Silakan hubungi panitia sekolah untuk informasi lebih lanjut');
    res.json({ success: true, message: 'Pendaftaran ditolak' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});


// POST /api/admin/spmb/students/:id/schedule-attendance - tandai kehadiran peserta pada satu kegiatan jadwal
router.post('/admin/spmb/students/:id/schedule-attendance', authenticateSpmbAdmin, requireSpmbDivision(['verifikator', 'ketua']), async (req, res) => {
  try {
    const date = String(req.body?.date || '').trim();
    const kegiatan = String(req.body?.kegiatan || '').trim();
    if (!kegiatan) {
      return res.status(400).json({ success: false, message: 'Kegiatan jadwal wajib diisi' });
    }
    const attended = req.body?.attended === true;

    const rows = await db.query('SELECT tenant_id, jadwal_kehadiran FROM spmb_student_applications WHERE id = ? LIMIT 1', [req.params.id]);
    const app = Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
    if (!app) return res.status(404).json({ success: false, message: 'Pendaftaran tidak ditemukan' });

    const allowedTenants = getSpmbAdminTenants(req);
    if (allowedTenants !== null && !allowedTenants.includes(app.tenant_id)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
    }

    let attendance = {};
    try {
      const parsed = JSON.parse(app.jadwal_kehadiran || '');
      if (parsed && typeof parsed === 'object') attendance = parsed;
    } catch (e) { attendance = {}; }

    const key = `${date}|${kegiatan}`;
    if (attended) {
      attendance[key] = {
        at: new Date().toISOString(),
        by: req.user?.id || req.user?.guru_id || null,
        by_name: req.user?.nama || req.user?.username || null
      };
    } else {
      delete attendance[key];
    }

    await db.query('UPDATE spmb_student_applications SET jadwal_kehadiran = ? WHERE id = ?', [JSON.stringify(attendance), req.params.id]);
    res.json({ success: true, message: attended ? 'Kehadiran tercatat' : 'Kehadiran dibatalkan', data: { key, attended, jadwal_kehadiran: attendance } });
  } catch (error) {
    console.error('SPMB schedule attendance error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// Upload logo (local + optional Drive)
router.post('/admin/spmb/upload-logo/:tenantId', authenticateSpmbAdmin, requireSpmbDivision(['media']), spmbUpload.single('file'), async (req, res) => {
  try {
    const { tenantId } = req.params;
    
    const allowedTenants = getSpmbAdminTenants(req);
    if (allowedTenants !== null && !allowedTenants.includes(tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
    }
    
    if (!req.file) return res.status(400).json({ success: false, message: 'File tidak ditemukan' });
    const localUrl = '/uploads/spmb/' + req.file.filename;

    let finalUrl = localUrl;
    const drive = createDriveClient();
    if (drive) {
      try {
        const rootFolderId = process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID;
        if (rootFolderId) {
          const folderId = await ensureFolderPath(drive, rootFolderId, ['SPMB', tenantId, 'Logo']);
          const fs = require('fs');
          const buffer = fs.readFileSync(req.file.path);
          const upload = await uploadBuffer({ buffer, name: req.file.originalname, mimeType: req.file.mimetype, parentId: folderId });
          if (upload && upload.ok && upload.webViewLink) finalUrl = upload.webViewLink;
        }
      } catch (e) { console.error('Drive logo upload error:', e.message); }
    }

    await db.query('UPDATE spmb_settings SET logo_url = ?, updated_at = NOW() WHERE tenant_id = ?', [finalUrl, tenantId]);
    // if no row, insert
    const existing = await db.query('SELECT id FROM spmb_settings WHERE tenant_id = ? LIMIT 1', [tenantId]);
    if (!existing || existing.length === 0) {
      await db.query('INSERT INTO spmb_settings (tenant_id, logo_url) VALUES (?, ?)', [tenantId, finalUrl]);
    }

    res.json({ success: true, url: finalUrl });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Upload flyer (local + optional Drive)
router.post('/admin/spmb/upload-flyer/:tenantId', authenticateSpmbAdmin, requireSpmbDivision(['media']), spmbUpload.single('file'), async (req, res) => {
  try {
    const { tenantId } = req.params;
    
    const allowedTenants = getSpmbAdminTenants(req);
    if (allowedTenants !== null && !allowedTenants.includes(tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
    }
    
    if (!req.file) return res.status(400).json({ success: false, message: 'File tidak ditemukan' });
    const localUrl = '/uploads/spmb/' + req.file.filename;

    let finalUrl = localUrl;
    const drive = createDriveClient();
    if (drive) {
      try {
        const rootFolderId = process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID;
        if (rootFolderId) {
          const folderId = await ensureFolderPath(drive, rootFolderId, ['SPMB', tenantId, 'Flyer']);
          const fs = require('fs');
          const buffer = fs.readFileSync(req.file.path);
          const upload = await uploadBuffer({ buffer, name: req.file.originalname, mimeType: req.file.mimetype, parentId: folderId });
          if (upload && upload.ok && upload.webViewLink) finalUrl = upload.webViewLink;
        }
      } catch (e) { console.error('Drive flyer upload error:', e.message); }
    }

    await db.query('UPDATE spmb_settings SET flyer_url = ?, updated_at = NOW() WHERE tenant_id = ?', [finalUrl, tenantId]);
    const existing = await db.query('SELECT id FROM spmb_settings WHERE tenant_id = ? LIMIT 1', [tenantId]);
    if (!existing || existing.length === 0) {
      await db.query('INSERT INTO spmb_settings (tenant_id, flyer_url) VALUES (?, ?)', [tenantId, finalUrl]);
    }

    res.json({ success: true, url: finalUrl });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ==================== COMMITTEE MANAGEMENT (Admin Sekolah) ====================

// GET /api/admin/spmb/committees - List all committees for a tenant
router.get('/admin/spmb/committees', authenticateSpmbAdmin, async (req, res) => {
  try {
    const tenantId = getTenant(req);
    if (!tenantId) return res.status(400).json({ success: false, message: 'tenant_id wajib diisi' });
    
    const allowedTenants = getSpmbAdminTenants(req);
    if (allowedTenants !== null && !allowedTenants.includes(tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
    }
    
    const committeesResult = await db.query(
      `SELECT sc.*, 
        GROUP_CONCAT(scd.division) as divisions,
        t.nama as nama_guru
       FROM spmb_committees sc
       LEFT JOIN spmb_committee_divisions scd ON sc.id = scd.committee_id
       LEFT JOIN teachers t ON sc.teacher_id = t.id
       WHERE sc.tenant_id = ?
       GROUP BY sc.id
       ORDER BY sc.created_at DESC`,
      [tenantId]
    );
    
    const committees = (committeesResult || []).map(c => ({
      ...c,
      divisions: c.divisions ? c.divisions.split(',') : []
    }));
    
    res.json({ success: true, data: committees });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/admin/spmb/committees - Create new committee (admin assigns divisions)
router.post('/admin/spmb/committees', authenticateSpmbAdmin, async (req, res) => {
  try {
    const { tenant_id, teacher_id, nama, spmb_role, divisions, is_active } = req.body;
    
    // teacher_id WAJIB
    if (!tenant_id || !teacher_id || !divisions || !Array.isArray(divisions) || divisions.length === 0) {
      return res.status(400).json({ success: false, message: 'tenant_id, teacher_id, dan divisions (array) wajib diisi' });
    }
    
    const allowedTenants = getSpmbAdminTenants(req);
    if (allowedTenants !== null && !allowedTenants.includes(tenant_id)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
    }
    
    // Validate teacher_id belongs to the same tenant
    const teacherCheck = await db.query(
      `SELECT ta.teacher_id, t.nama as guru_nama FROM teacher_assignments ta
       JOIN teachers t ON t.id = ta.teacher_id
       WHERE ta.teacher_id = ? AND ta.tenant_id = ? LIMIT 1`,
      [teacher_id, tenant_id]
    );
    if (!teacherCheck || teacherCheck.length === 0) {
      return res.status(400).json({ success: false, message: 'Guru tidak ditemukan di tenant ini' });
    }
    
    // Auto-fill nama from guru if not provided
    const finalNama = nama || teacherCheck[0].guru_nama;
    
    // Check if teacher already has active committee in this tenant
    const existingCommittee = await db.query(
      'SELECT id FROM spmb_committees WHERE teacher_id = ? AND tenant_id = ? AND is_active = 1 LIMIT 1',
      [teacher_id, tenant_id]
    );
    if (existingCommittee && existingCommittee.length > 0) {
      return res.status(400).json({ success: false, message: 'Guru sudah menjadi panitia aktif di tenant ini' });
    }
    
    // Validate divisions
    const validDivisions = ['ketua', 'media', 'bendahara', 'verifikator'];
    const invalidDivisions = divisions.filter(d => !validDivisions.includes(d));
    if (invalidDivisions.length > 0) {
      return res.status(400).json({ success: false, message: 'Divisi tidak valid: ' + invalidDivisions.join(', ') });
    }
    
    const result = await db.query(
      'INSERT INTO spmb_committees (tenant_id, teacher_id, nama, spmb_role, is_active) VALUES (?, ?, ?, ?, ?)',
      [tenant_id, teacher_id, finalNama, (typeof spmb_role === 'string' && spmb_role.trim()) ? spmb_role.trim() : 'Panitia', is_active ?? 1]
    );
    
    const committeeId = result.insertId;
    
    // Insert divisions
    for (const div of divisions) {
      await db.query(
        'INSERT INTO spmb_committee_divisions (committee_id, division) VALUES (?, ?)',
        [committeeId, div]
      );
    }
    
    res.json({ success: true, message: 'Panitia berhasil ditambahkan', data: { id: committeeId, divisions } });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// PUT /api/admin/spmb/committees/:id/divisions - Update committee divisions
router.put('/admin/spmb/committees/:id/divisions', authenticateSpmbAdmin, async (req, res) => {
  try {
    const { divisions } = req.body;
    if (!divisions || !Array.isArray(divisions) || divisions.length === 0) {
      return res.status(400).json({ success: false, message: 'divisions (array) wajib diisi' });
    }
    
    // Check committee exists and get tenant
    const committeeResult = await db.query('SELECT tenant_id FROM spmb_committees WHERE id = ? LIMIT 1', [req.params.id]);
    const committee = Array.isArray(committeeResult) && committeeResult.length > 0 ? committeeResult[0] : null;
    if (!committee) return res.status(404).json({ success: false, message: 'Panitia tidak ditemukan' });
    
    const allowedTenants = getSpmbAdminTenants(req);
    if (allowedTenants !== null && !allowedTenants.includes(committee.tenant_id)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
    }
    
    // Validate divisions
    const validDivisions = ['ketua', 'media', 'bendahara', 'verifikator'];
    const invalidDivisions = divisions.filter(d => !validDivisions.includes(d));
    if (invalidDivisions.length > 0) {
      return res.status(400).json({ success: false, message: 'Divisi tidak valid: ' + invalidDivisions.join(', ') });
    }
    
    // Delete existing divisions
    await db.query('DELETE FROM spmb_committee_divisions WHERE committee_id = ?', [req.params.id]);
    
    // Insert new divisions
    for (const div of divisions) {
      await db.query(
        'INSERT INTO spmb_committee_divisions (committee_id, division) VALUES (?, ?)',
        [req.params.id, div]
      );
    }
    
    res.json({ success: true, message: 'Divisi panitia diperbarui', data: { divisions } });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// PUT /api/admin/spmb/committees/:id - Update committee (nama, spmb_role, is_active, teacher_id)
router.put('/admin/spmb/committees/:id', authenticateSpmbAdmin, async (req, res) => {
  try {
    const { nama, spmb_role, is_active, teacher_id } = req.body;
    
    // Check committee exists and get tenant
    const committeeResult = await db.query('SELECT tenant_id, teacher_id as current_teacher_id FROM spmb_committees WHERE id = ? LIMIT 1', [req.params.id]);
    const committee = Array.isArray(committeeResult) && committeeResult.length > 0 ? committeeResult[0] : null;
    if (!committee) return res.status(404).json({ success: false, message: 'Panitia tidak ditemukan' });
    
    const allowedTenants = getSpmbAdminTenants(req);
    if (allowedTenants !== null && !allowedTenants.includes(committee.tenant_id)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
    }
    
    const updates = [];
    const params = [];
    
    // Handle teacher_id change
    let finalNama = nama;
    // Treat empty string as "no change" (same as undefined)
    const effectiveTeacherId = (teacher_id === '' || teacher_id === null) ? undefined : teacher_id;
    if (effectiveTeacherId !== undefined && effectiveTeacherId !== committee.current_teacher_id) {
      // Validate new teacher_id
      const teacherCheck = await db.query(
        `SELECT ta.teacher_id, t.nama as guru_nama FROM teacher_assignments ta
         JOIN teachers t ON t.id = ta.teacher_id
         WHERE ta.teacher_id = ? AND ta.tenant_id = ? LIMIT 1`,
        [effectiveTeacherId, committee.tenant_id]
      );
      if (!teacherCheck || teacherCheck.length === 0) {
        return res.status(400).json({ success: false, message: 'Guru tidak ditemukan di tenant ini' });
      }
      
      // Check if new teacher already has active committee
      const existingCommittee = await db.query(
        'SELECT id FROM spmb_committees WHERE teacher_id = ? AND tenant_id = ? AND is_active = 1 AND id != ? LIMIT 1',
        [effectiveTeacherId, committee.tenant_id, req.params.id]
      );
      if (existingCommittee && existingCommittee.length > 0) {
        return res.status(400).json({ success: false, message: 'Guru sudah menjadi panitia aktif di tenant ini' });
      }
      
      updates.push('teacher_id = ?');
      params.push(effectiveTeacherId);
      
      // Auto-fill nama from guru if nama not explicitly provided
      if (nama === undefined || nama === '') {
        finalNama = teacherCheck[0].guru_nama;
      }
    }
    
    if (finalNama !== undefined && finalNama !== '') { updates.push('nama = ?'); params.push(finalNama); }
    if (spmb_role !== undefined) { updates.push('spmb_role = ?'); params.push(spmb_role); }
    if (is_active !== undefined) { updates.push('is_active = ?'); params.push(is_active); }
    
    if (updates.length > 0) {
      params.push(req.params.id);
      await db.query(`UPDATE spmb_committees SET ${updates.join(', ')} WHERE id = ?`, params);
    }
    
    res.json({ success: true, message: 'Panitia diperbarui' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// DELETE /api/admin/spmb/committees/:id - Delete committee (soft delete)
router.delete('/admin/spmb/committees/:id', authenticateSpmbAdmin, async (req, res) => {
  try {
    // Check committee exists and get tenant
    const committeeResult = await db.query('SELECT tenant_id FROM spmb_committees WHERE id = ? LIMIT 1', [req.params.id]);
    const committee = Array.isArray(committeeResult) && committeeResult.length > 0 ? committeeResult[0] : null;
    if (!committee) return res.status(404).json({ success: false, message: 'Panitia tidak ditemukan' });
    
    const allowedTenants = getSpmbAdminTenants(req);
    if (allowedTenants !== null && !allowedTenants.includes(committee.tenant_id)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
    }
    
    await db.query('UPDATE spmb_committees SET is_active = 0 WHERE id = ?', [req.params.id]);
    
    res.json({ success: true, message: 'Panitia dinonaktifkan' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ==================== FINANCE ENDPOINTS (Bendahara Division) ====================

// GET /api/admin/spmb/finance/applications - List student applications with payment info
router.get('/admin/spmb/finance/applications', authenticateSpmbAdmin, requireSpmbDivision(['bendahara', 'ketua']), async (req, res) => {
  try {
    const tenantId = getTenant(req);
    if (!tenantId) return res.status(400).json({ success: false, message: 'tenant_id wajib diisi' });
    
    const allowedTenants = getSpmbAdminTenants(req);
    if (allowedTenants !== null && !allowedTenants.includes(tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
    }
    
    let query = `
      SELECT sa.*, p.program_name, w.wave_name, w.registration_fee
      FROM spmb_student_applications sa
      LEFT JOIN spmb_programs p ON sa.program_id = p.id
      LEFT JOIN spmb_waves w ON sa.wave_id = w.id
      WHERE sa.tenant_id = ?
    `;
    const params = [tenantId];
    
    if (req.query.status) { query += ' AND sa.status = ?'; params.push(req.query.status); }
    if (req.query.wave_id) { query += ' AND sa.wave_id = ?'; params.push(req.query.wave_id); }
    if (req.query.payment_status) { query += ' AND sa.payment_status = ?'; params.push(req.query.payment_status); }
    
    query += ' ORDER BY sa.created_at DESC LIMIT 500';
    
    const rows = await db.query(query, params);
    res.json({ success: true, data: rows || [] });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/admin/spmb/finance/summary - Financial summary for SPMB
router.get('/admin/spmb/finance/summary', authenticateSpmbAdmin, requireSpmbDivision(['bendahara', 'ketua']), async (req, res) => {
  try {
    const tenantId = getTenant(req);
    if (!tenantId) return res.status(400).json({ success: false, message: 'tenant_id wajib diisi' });
    
    const allowedTenants = getSpmbAdminTenants(req);
    if (allowedTenants !== null && !allowedTenants.includes(tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
    }
    
    // Total tagihan & masuk (based on wave registration_fee or payment_amount)
    // Include all statuses except rejected for tagihan calculation
    const tagihanResult = await db.query(`
      SELECT 
        COALESCE(SUM(CASE 
          WHEN sa.payment_amount > 0 THEN sa.payment_amount
          ELSE COALESCE(sa.biaya_pendaftaran, w.registration_fee, 0)
        END), 0) as total_tagihan,
        COALESCE(SUM(CASE WHEN sa.payment_status = 'paid' THEN 
          CASE 
            WHEN sa.payment_amount > 0 THEN sa.payment_amount
            ELSE COALESCE(sa.biaya_pendaftaran, w.registration_fee, 0)
          END
        ELSE 0 END), 0) as total_lunas,
        COALESCE(SUM(CASE WHEN sa.payment_status = 'partial' THEN 
          CASE 
            WHEN sa.payment_amount > 0 THEN sa.payment_amount
            ELSE COALESCE(sa.biaya_pendaftaran, w.registration_fee, 0)
          END
        ELSE 0 END), 0) as total_cicilan,
        COALESCE(SUM(CASE WHEN sa.payment_status = 'verified' THEN 
          CASE 
            WHEN sa.payment_amount > 0 THEN sa.payment_amount
            ELSE COALESCE(sa.biaya_pendaftaran, w.registration_fee, 0)
          END
        ELSE 0 END), 0) as total_verifikasi,
        COALESCE(SUM(CASE WHEN sa.payment_status = 'unpaid' THEN 
          CASE 
            WHEN sa.payment_amount > 0 THEN sa.payment_amount
            ELSE COALESCE(sa.biaya_pendaftaran, w.registration_fee, 0)
          END
        ELSE 0 END), 0) as total_belum_bayar,
        COUNT(sa.id) as total_pendaftar
      FROM spmb_student_applications sa
      LEFT JOIN spmb_waves w ON sa.wave_id = w.id
      WHERE sa.tenant_id = ? AND sa.status IN ('pending', 'verified', 'accepted', 'enrolled')
    `, [tenantId]);
    
    // Per wave breakdown
    const perWaveResult = await db.query(`
      SELECT 
        w.id as wave_id,
        w.wave_name,
        w.registration_fee,
        COUNT(sa.id) as total_pendaftar,
        COALESCE(SUM(CASE WHEN sa.payment_status = 'paid' THEN 
          CASE WHEN sa.payment_amount > 0 THEN sa.payment_amount ELSE COALESCE(sa.biaya_pendaftaran, w.registration_fee, 0) END
        ELSE 0 END), 0) as total_lunas,
        COALESCE(SUM(CASE WHEN sa.payment_status = 'partial' THEN 
          CASE WHEN sa.payment_amount > 0 THEN sa.payment_amount ELSE COALESCE(sa.biaya_pendaftaran, w.registration_fee, 0) END
        ELSE 0 END), 0) as total_cicilan,
        COALESCE(SUM(CASE WHEN sa.payment_status = 'verified' THEN 
          CASE WHEN sa.payment_amount > 0 THEN sa.payment_amount ELSE COALESCE(sa.biaya_pendaftaran, w.registration_fee, 0) END
        ELSE 0 END), 0) as total_verifikasi,
        COALESCE(SUM(CASE WHEN sa.payment_status = 'unpaid' THEN 
          CASE WHEN sa.payment_amount > 0 THEN sa.payment_amount ELSE COALESCE(sa.biaya_pendaftaran, w.registration_fee, 0) END
        ELSE 0 END), 0) as total_belum_bayar
      FROM spmb_waves w
      LEFT JOIN spmb_student_applications sa ON sa.wave_id = w.id AND sa.tenant_id = ? AND sa.status IN ('pending', 'verified', 'accepted', 'enrolled')
      WHERE w.tenant_id = ? AND w.is_active = 1
      GROUP BY w.id, w.wave_name, w.registration_fee
      ORDER BY w.wave_number
    `, [tenantId, tenantId]);
    
    // Per program breakdown
    const perProgramResult = await db.query(`
      SELECT 
        p.id as program_id,
        p.program_name,
        COUNT(sa.id) as total_pendaftar,
        COALESCE(SUM(CASE WHEN sa.payment_status = 'paid' THEN 
          CASE WHEN sa.payment_amount > 0 THEN sa.payment_amount ELSE COALESCE(sa.biaya_pendaftaran, w.registration_fee, 0) END
        ELSE 0 END), 0) as total_lunas,
        COALESCE(SUM(CASE WHEN sa.payment_status = 'partial' THEN 
          CASE WHEN sa.payment_amount > 0 THEN sa.payment_amount ELSE COALESCE(sa.biaya_pendaftaran, w.registration_fee, 0) END
        ELSE 0 END), 0) as total_cicilan,
        COALESCE(SUM(CASE WHEN sa.payment_status = 'verified' THEN 
          CASE WHEN sa.payment_amount > 0 THEN sa.payment_amount ELSE COALESCE(sa.biaya_pendaftaran, w.registration_fee, 0) END
        ELSE 0 END), 0) as total_verifikasi
      FROM spmb_programs p
      LEFT JOIN spmb_student_applications sa ON sa.program_id = p.id AND sa.tenant_id = ? AND sa.status IN ('pending', 'verified', 'accepted', 'enrolled')
      LEFT JOIN spmb_waves w ON sa.wave_id = w.id
      WHERE p.tenant_id = ? AND p.is_active = 1
      GROUP BY p.id, p.program_name
      ORDER BY p.id
    `, [tenantId, tenantId]);
    
    // Transaction history (recent payments)
    const transactionResult = await db.query(`
      SELECT 
        t.id, t.transaction_type, t.category, t.amount, t.description, 
        t.transaction_date, t.created_at, t.application_id,
        sa.nama as pendaftar_nama, w.wave_name
      FROM spmb_transactions t
      LEFT JOIN spmb_student_applications sa ON t.application_id = sa.id
      LEFT JOIN spmb_waves w ON sa.wave_id = w.id
      WHERE t.tenant_id = ? AND t.transaction_type = 'income' AND t.category = 'pendaftaran'
      ORDER BY t.created_at DESC
      LIMIT 50
    `, [tenantId]);
    
    const tagihan = tagihanResult[0] || { total_tagihan: 0, total_lunas: 0, total_cicilan: 0, total_verifikasi: 0, total_belum_bayar: 0, total_pendaftar: 0 };
    
    // Total masuk = lunas + cicilan + verifikasi (semua yang sudah masuk kas)
    const total_masuk = Number(tagihan.total_lunas) + Number(tagihan.total_cicilan) + Number(tagihan.total_verifikasi);
    
    // Pastikan total_masuk dialokasikan ke tagihan
    tagihan.total_masuk = total_masuk;
    
    const summary = {
      total_tagihan: tagihan.total_tagihan,
      total_masuk: total_masuk,
      total_lunas: tagihan.total_lunas,
      total_cicilan: tagihan.total_cicilan,
      total_verifikasi: tagihan.total_verifikasi,
      total_belum_bayar: tagihan.total_belum_bayar,
      total_pendaftar: tagihan.total_pendaftar,
      sisa_tagihan: (tagihan.total_tagihan || 0) - total_masuk,
      per_wave: perWaveResult || [],
      per_program: perProgramResult || [],
      transactions: transactionResult || []
    };
    
    res.json({ success: true, data: summary });
  } catch (error) {
    console.error('SPMB finance summary error:', {
      message: error.message,
      code: error.code,
      errno: error.errno,
      sqlMessage: error.sqlMessage,
      sqlState: error.sqlState,
      stack: error.stack
    });
    res.status(500).json({ success: false, message: 'Terjadi kesalahan internal: ' + error.message });
  }
});

// GET /api/admin/spmb/finance/applications/:id/receipt - Get receipt data for printing
router.get('/admin/spmb/finance/applications/:id/receipt', authenticateSpmbAdmin, requireSpmbDivision(['bendahara', 'ketua']), async (req, res) => {
  try {
    const tenantId = req.query.tenant_id || req.body?.tenant_id;
    if (!tenantId) {
      return res.status(400).json({ success: false, message: 'tenant_id wajib diisi (query param atau body)' });
    }
    
    const appResult = await db.query(`
      SELECT 
        sa.id, sa.nama, sa.nik, sa.nisn, sa.tempat_lahir, sa.tanggal_lahir, sa.jenis_kelamin,
        sa.alamat, sa.nama_orang_tua, sa.no_wa_ortu, sa.email_ortu,
        sa.program_id, sa.wave_id, sa.payment_amount, sa.payment_status,
        sa.biaya_pendaftaran, sa.foto_path, sa.bukti_pembayaran_path,
        sa.created_at, sa.updated_at,
        p.program_name, w.wave_name, w.registration_fee, w.wave_number,
        t.nama_sekolah, t.nomor_rekening, t.bank_account_number, t.bank_account_name,
        ts.amount as trans_amount, ts.transaction_date, ts.description as trans_description,
        ts.created_at as trans_created_at
      FROM spmb_student_applications sa
      LEFT JOIN spmb_programs p ON sa.program_id = p.id
      LEFT JOIN spmb_waves w ON sa.wave_id = w.id
      LEFT JOIN tenants t ON sa.tenant_id = t.tenant_id
      LEFT JOIN spmb_transactions ts ON ts.application_id = sa.id AND ts.transaction_type = 'income' AND ts.category = 'pendaftaran'
      WHERE sa.id = ? AND sa.tenant_id = ?
      ORDER BY ts.created_at DESC
      LIMIT 1
    `, [req.params.id, tenantId]);
    
    const app = Array.isArray(appResult) && appResult.length > 0 ? appResult[0] : null;
    if (!app) return res.status(404).json({ success: false, message: 'Pendaftaran tidak ditemukan atau bukan milik tenant ini' });
    
    const allowedTenants = getSpmbAdminTenants(req);
    if (allowedTenants !== null && !allowedTenants.includes(tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
    }
    
    // Get school settings for receipt header (without rekening_sekolah which doesn't exist)
    const settingsResult = await db.query('SELECT school_name, school_tagline, logo_url, no_wa FROM spmb_settings WHERE tenant_id = ? LIMIT 1', [tenantId]);
    const settings = Array.isArray(settingsResult) && settingsResult.length > 0 ? settingsResult[0] : null;
    
    // Get latest transaction for this application
    const transResult = await db.query(`
      SELECT * FROM spmb_transactions 
      WHERE application_id = ? AND transaction_type = 'income' AND category = 'pendaftaran'
      ORDER BY created_at DESC LIMIT 1
    `, [req.params.id]);
    const transaction = Array.isArray(transResult) && transResult.length > 0 ? transResult[0] : null;
    
    // Build receipt data
    const receipt = {
      // Receipt metadata
      receipt_number: `KWT-${String(app.id).padStart(6, '0')}-${new Date().getFullYear()}`,
      receipt_date: new Date().toISOString().split('T')[0],
      receipt_time: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
      
      // School info
      school: {
        name: settings?.school_name || app.nama_sekolah || tenantId,
        tagline: settings?.school_tagline || 'Sistem Penerimaan Murid Baru',
        logo: settings?.logo_url || '',
        phone: settings?.no_wa || '',
        rekening: app.nomor_rekening || app.bank_account_number || ''
      },
      
      // Student info
      student: {
        id: app.id,
        nama: app.nama,
        nik: app.nik || '-',
        nisn: app.nisn || '-',
        tempat_lahir: app.tempat_lahir || '-',
        tanggal_lahir: app.tanggal_lahir ? new Date(app.tanggal_lahir).toLocaleDateString('id-ID') : '-',
        jenis_kelamin: app.jenis_kelamin === 'L' ? 'Laki-laki' : (app.jenis_kelamin === 'P' ? 'Perempuan' : '-'),
        alamat: app.alamat || '-',
        nama_orang_tua: app.nama_orang_tua || '-',
        no_wa_ortu: app.no_wa_ortu || '-',
        email_ortu: app.email_ortu || '-',
        program: app.program_name || '-',
        wave: app.wave_name || (app.wave_number ? `Gelombang ${app.wave_number}` : '-'),
        biaya_pendaftaran: app.biaya_pendaftaran || app.registration_fee || 0
      },
      
      // Payment info
      payment: {
        status: app.payment_status,
        status_label: {
          unpaid: 'Belum Bayar',
          partial: 'Cicilan (Partial)',
          verified: 'Verified (Bukti OK)',
          paid: 'Lunas (Paid)'
        }[app.payment_status] || app.payment_status,
        biaya_pendaftaran: app.biaya_pendaftaran || app.registration_fee || 0,
        payment_amount: app.payment_amount || 0,
        transaction: transaction ? {
          amount: transaction.amount,
          date: transaction.transaction_date,
          description: transaction.description,
          created_at: transaction.created_at
        } : null
      },
      
      // Receipt footer
      footer: {
        printed_by: 'Bendahara SPMB',
        printed_at: new Date().toISOString(),
        note: 'Kwitansi ini sah sebagai bukti pembayaran biaya pendaftaran SPMB. Simpan bukti ini untuk keperluan administrasi.'
      }
    };
    
    res.json({ success: true, data: receipt });
  } catch (error) {
    console.error('SPMB receipt error:', {
      message: error.message,
      code: error.code,
      errno: error.errno,
      sqlMessage: error.sqlMessage,
      sqlState: error.sqlState,
      stack: error.stack
    });
    res.status(500).json({ success: false, message: 'Terjadi kesalahan internal: ' + error.message });
  }
});

// PUT /api/admin/spmb/finance/applications/:id/payment - Update payment status
router.put('/admin/spmb/finance/applications/:id/payment', authenticateSpmbAdmin, requireSpmbDivision(['bendahara']), async (req, res) => {
  try {
    const { payment_status, payment_amount, notes } = req.body;
    
    if (!payment_status || !['unpaid', 'partial', 'verified', 'paid'].includes(payment_status)) {
      return res.status(400).json({ success: false, message: 'payment_status tidak valid (unpaid, partial, verified, paid)' });
    }
    
    // Get tenant_id from query param or body (required for security)
    const tenantId = req.query.tenant_id || req.body?.tenant_id;
    if (!tenantId) {
      return res.status(400).json({ success: false, message: 'tenant_id wajib diisi (query param atau body)' });
    }
    
    // Check application exists and belongs to this tenant
    const appResult = await db.query('SELECT sa.tenant_id, sa.payment_amount, sa.nama, sa.no_wa_ortu, sa.nama_orang_tua, t.nama_sekolah FROM spmb_student_applications sa LEFT JOIN tenants t ON t.tenant_id = sa.tenant_id WHERE sa.id = ? AND sa.tenant_id = ? LIMIT 1', [req.params.id, tenantId]);
    const app = Array.isArray(appResult) && appResult.length > 0 ? appResult[0] : null;
    if (!app) return res.status(404).json({ success: false, message: 'Pendaftaran tidak ditemukan atau bukan milik tenant ini' });
    
    const allowedTenants = getSpmbAdminTenants(req);
    if (allowedTenants !== null && !allowedTenants.includes(tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
    }
    
    const updates = ['payment_status = ?'];
    const params = [payment_status];
    
    if (payment_amount !== undefined) {
      updates.push('payment_amount = ?');
      params.push(payment_amount);
    }
    
    if (notes !== undefined) {
      updates.push('notes = ?');
      params.push(notes);
    }
    
    params.push(req.params.id, tenantId);
    await db.query(`UPDATE spmb_student_applications SET ${updates.join(', ')} WHERE id = ? AND tenant_id = ?`, params);
    
    // If paid, also create transaction record
    if (payment_status === 'paid' && payment_amount) {
      await db.query(
        'INSERT INTO spmb_transactions (tenant_id, transaction_type, category, amount, description, transaction_date, created_by, application_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [tenantId, 'income', 'pendaftaran', payment_amount, notes || 'Pembayaran pendaftaran SPMB', new Date().toISOString().split('T')[0], req.user.guru_id || null, req.params.id]
      );
    }
    
    if (payment_status === 'paid') notifyParentWa(app, 'pembayaran biaya pendaftaran telah LUNAS terverifikasi bendahara. Pendaftaran Anda dapat diteruskan ke tahap penerimaan');
    else if (payment_status === 'verified') notifyParentWa(app, 'bukti pembayaran biaya pendaftaran telah terverifikasi bendahara');
        res.json({ success: true, message: 'Status pembayaran diperbarui' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/admin/spmb/finance/transactions - Create SPMB transaction
router.post('/admin/spmb/finance/transactions', authenticateSpmbAdmin, requireSpmbDivision(['bendahara']), async (req, res) => {
  try {
    const { tenant_id, transaction_type, category, amount, description, transaction_date, application_id } = req.body;
    if (!tenant_id || !transaction_type || !category || !amount || !transaction_date) {
      return res.status(400).json({ success: false, message: 'tenant_id, transaction_type, category, amount, transaction_date required' });
    }
    
    const allowedTenants = getSpmbAdminTenants(req);
    if (allowedTenants !== null && !allowedTenants.includes(tenant_id)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
    }
    
    // If application_id provided, verify it belongs to the same tenant
    if (application_id) {
      const appCheck = await db.query('SELECT id FROM spmb_student_applications WHERE id = ? AND tenant_id = ? LIMIT 1', [application_id, tenant_id]);
      if (!appCheck || appCheck.length === 0) {
        return res.status(400).json({ success: false, message: 'Application ID tidak ditemukan di tenant ini' });
      }
    }
    
    const createdBy = req.user.guru_id || null;
    await db.query(
      'INSERT INTO spmb_transactions (tenant_id, transaction_type, category, amount, description, transaction_date, created_by, application_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [tenant_id, transaction_type, category, amount, description || null, transaction_date, createdBy, application_id || null]
    );
    
    res.json({ success: true, message: 'Transaksi SPMB berhasil disimpan' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ==================== MONITORING ENDPOINTS (Ketua Division - Read Only) ====================

// GET /api/admin/spmb/monitoring/summary - Cross-division monitoring for Ketua
router.get('/admin/spmb/monitoring/summary', authenticateSpmbAdmin, requireSpmbDivision(['ketua']), async (req, res) => {
  try {
    const tenantId = getTenant(req);
    if (!tenantId) return res.status(400).json({ success: false, message: 'tenant_id wajib diisi' });
    
    const allowedTenants = getSpmbAdminTenants(req);
    if (allowedTenants !== null && !allowedTenants.includes(tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
    }
    
    // Pendaftar stats
    const pendaftarResult = await db.query(`
      SELECT 
        status,
        COUNT(*) as count
      FROM spmb_student_applications
      WHERE tenant_id = ?
      GROUP BY status
    `, [tenantId]);
    
    // Payment stats
    const paymentResult = await db.query(`
      SELECT 
        payment_status,
        COUNT(*) as count
      FROM spmb_student_applications
      WHERE tenant_id = ? AND status IN ('verified', 'accepted', 'enrolled')
      GROUP BY payment_status
    `, [tenantId]);
    
    // Committee stats
    const committeeResult = await db.query(`
      SELECT 
        scd.division,
        COUNT(DISTINCT sc.id) as count
      FROM spmb_committees sc
      LEFT JOIN spmb_committee_divisions scd ON sc.id = scd.committee_id
      WHERE sc.tenant_id = ? AND sc.is_active = 1
      GROUP BY scd.division
    `, [tenantId]);
    
    // Daily registration trend (last 30 days)
    const trendResult = await db.query(`
      SELECT 
        DATE(created_at) as date,
        COUNT(*) as count
      FROM spmb_student_applications
      WHERE tenant_id = ? AND created_at >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)
      GROUP BY DATE(created_at)
      ORDER BY date
    `, [tenantId]);
    
    res.json({ 
      success: true, 
      data: {
        pendaftar_by_status: pendaftarResult || [],
        payment_by_status: paymentResult || [],
        committee_by_division: committeeResult || [],
        registration_trend: trendResult || []
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/admin/spmb/monitoring/export - Export monitoring data
router.get('/admin/spmb/monitoring/export', authenticateSpmbAdmin, requireSpmbDivision(['ketua']), async (req, res) => {
  try {
    const tenantId = getTenant(req);
    if (!tenantId) return res.status(400).json({ success: false, message: 'tenant_id wajib diisi' });
    
    const allowedTenants = getSpmbAdminTenants(req);
    if (allowedTenants !== null && !allowedTenants.includes(tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
    }
    
    const format = req.query.format || 'json';
    
    const rows = await db.query(`
      SELECT sa.*, p.program_name, w.wave_name, w.registration_fee
      FROM spmb_student_applications sa
      LEFT JOIN spmb_programs p ON sa.program_id = p.id
      LEFT JOIN spmb_waves w ON sa.wave_id = w.id
      WHERE sa.tenant_id = ?
      ORDER BY sa.created_at DESC
    `, [tenantId]);
    
    if (format === 'csv') {
      const headers = ['ID', 'Nama', 'NISN', 'Program', 'Gelombang', 'Status', 'Status Bayar', 'Tagihan', 'Tanggal Daftar'];
      const csvRows = rows.map(r => [
        r.id,
        r.nama,
        r.nisn || '',
        r.program_name || '',
        r.wave_name || '',
        r.status,
        r.payment_status,
        r.payment_amount || r.registration_fee || 0,
        r.created_at
      ]);
      const csv = [headers.join(','), ...csvRows.map(r => r.join(','))].join('\n');
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="spmb-monitoring-${tenantId}-${new Date().toISOString().split('T')[0]}.csv"`);
      return res.send(csv);
    }
    
    res.json({ success: true, data: rows });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/admin/spmb/finance/transactions/export - Export finance transactions
router.get('/admin/spmb/finance/transactions/export', authenticateSpmbAdmin, requireSpmbDivision(['bendahara', 'ketua']), async (req, res) => {
  try {
    const tenantId = getTenant(req);
    if (!tenantId) return res.status(400).json({ success: false, message: 'tenant_id wajib diisi' });
    
    const allowedTenants = getSpmbAdminTenants(req);
    if (allowedTenants !== null && !allowedTenants.includes(tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
    }
    
    const format = req.query.format || 'json';
    
    const rows = await db.query(`
      SELECT 
        t.id, t.transaction_type, t.category, t.amount, t.description, 
        t.transaction_date, t.created_at, t.application_id,
        sa.nama as pendaftar_nama, w.wave_name
      FROM spmb_transactions t
      LEFT JOIN spmb_student_applications sa ON t.application_id = sa.id
      LEFT JOIN spmb_waves w ON sa.wave_id = w.id
      WHERE t.tenant_id = ? AND t.transaction_type = 'income' AND t.category = 'pendaftaran'
      ORDER BY t.created_at DESC
    `, [tenantId]);
    
    if (format === 'csv') {
      const headers = ['ID', 'Tanggal Transaksi', 'Pendaftar', 'Gelombang', 'Jumlah', 'Kategori', 'Deskripsi', 'Dibuat Pada'];
      const csvRows = rows.map(r => [
        r.id,
        r.transaction_date,
        r.pendaftar_nama || '',
        r.wave_name || '',
        r.amount,
        r.category || 'pendaftaran',
        r.description || '',
        r.created_at
      ]);
      const csv = [headers.join(','), ...csvRows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(','))].join('\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="spmb-transactions-${tenantId}-${new Date().toISOString().split('T')[0]}.csv"`);
      return res.send('\uFEFF' + csv); // BOM for Excel UTF-8 support
    }
    
    res.json({ success: true, data: rows });
  } catch (error) {
    console.error('SPMB finance transactions export error:', {
      message: error.message,
      code: error.code,
      errno: error.errno,
      sqlMessage: error.sqlMessage,
      sqlState: error.sqlState,
      stack: error.stack
    });
    res.status(500).json({ success: false, message: 'Terjadi kesalahan internal: ' + error.message });
  }
});

module.exports = router;
