const express = require('express');
const db = require('../../db');
const nodemailer = require('nodemailer');
const axios = require('axios');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { 
  authenticateToken, 
  authenticateOperator, 
  authenticateBendahara, 
  verifyTenantAccess, 
  getAllowedTenants,
  authenticateSpmbBendaharaSekolah,
  authenticateSpmbBendaharaPusat,
  getSpmbBendaharaSekolahTenant,
  spmbBendaharaPusatCanAccess
} = require('../middleware/auth');
const { sendBillTemplate } = require('../utils/whatsappTemplate');
const { extractReceiptFromImage, extractReceiptItems } = require('../utils/geminiOcr');
const billing = require('../utils/billing');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }
});

const router = express.Router();

const XENDIT_API_BASE = 'https://api.xendit.co';

function getXenditAuth(apiKey) {
  return Buffer.from(apiKey + ':').toString('base64');
}

async function getTenantXenditConfig(tenantId) {
  try {
    const [tenant] = await db.query(
      'SELECT xendit_api_key, xendit_public_key, xendit_webhook_token, xendit_enabled FROM tenants WHERE tenant_id = ?',
      [tenantId]
    );
    if (tenant && tenant.xendit_api_key) {
      return tenant;
    }
    return {
      xendit_api_key: process.env.XENDIT_API_KEY || null,
      xendit_public_key: process.env.XENDIT_PUBLIC_KEY || null,
      xendit_webhook_token: process.env.XENDIT_WEBHOOK_TOKEN || null,
      xendit_enabled: process.env.XENDIT_ENABLED === 'true' ? 1 : 0
    };
  } catch (error) {
    console.error('Get xendit config error:', error);
    return {
      xendit_api_key: process.env.XENDIT_API_KEY || null,
      xendit_public_key: process.env.XENDIT_PUBLIC_KEY || null,
      xendit_webhook_token: process.env.XENDIT_WEBHOOK_TOKEN || null,
      xendit_enabled: process.env.XENDIT_ENABLED === 'true' ? 1 : 0
    };
  }
}

// Public endpoints for development/testing (no auth required)
// GET /api/treasurer/public/spp-summary - Ringkasan pembayaran SPP (dari billing_payment + incoming_payments)
router.get('/treasurer/public/spp-summary', async (req, res) => {
  try {
    let tenantId = req.query.tenant_id;

    // Query pendapatan dari incoming_payments per tenant
    let incomeQuery = `
      SELECT 
        s.tenant_id,
        COALESCE(SUM(CASE WHEN ip.status = 'Success' THEN ip.total_amount ELSE 0 END), 0) as total_pemasukan
      FROM incoming_payments ip
      LEFT JOIN students s ON ip.matched_student_id = s.id
    `;
    let incomeParams = [];

    if (tenantId) {
      incomeQuery += ' WHERE s.tenant_id = ?';
      incomeParams.push(tenantId);
    }

    incomeQuery += ' GROUP BY s.tenant_id';

    // Query tunggakan dari saldo_siswa
    let query = `
      SELECT 
        tn.tenant_id,
        tn.nama_sekolah,
        COUNT(s.id) as total_siswa,
        COALESCE(SUM(CASE WHEN ss.saldo < 0 THEN -ss.saldo ELSE 0 END), 0) as total_tunggakan,
        COALESCE(SUM(CASE WHEN ss.saldo > 0 THEN ss.saldo ELSE 0 END), 0) as total_kelebihan,
        COUNT(CASE WHEN ss.saldo < 0 THEN 1 END) as jumlah_tunggakan,
        COUNT(CASE WHEN ss.saldo > 0 THEN 1 END) as jumlah_kelebihan
      FROM tenants tn
      LEFT JOIN students s ON tn.tenant_id = s.tenant_id
      LEFT JOIN saldo_siswa ss ON ss.student_id = s.id
      WHERE 1=1
    `;
    let params = [];

    if (tenantId) {
      query += ' AND tn.tenant_id = ?';
      params.push(tenantId);
    }

    query += ' GROUP BY tn.tenant_id, tn.nama_sekolah ORDER BY tn.nama_sekolah ASC';
    const summary = await db.query(query, params);
    const incomeData = await db.query(incomeQuery, incomeParams);

    // Map pemasukan ke tiap tenant
    const pemasukanMap = {};
    if (incomeData && incomeData.length > 0) {
      incomeData.forEach(row => {
        const tid = tenantId || row.tenant_id;
        pemasukanMap[tid] = parseFloat(row.total_pemasukan) || 0;
      });
    }

    res.json({
      success: true,
      data: summary.map(s => ({
        tenant_id: s.tenant_id,
        nama_sekolah: s.nama_sekolah,
        total_siswa: s.total_siswa || 0,
        sudah_bayar: s.total_siswa - (s.jumlah_tunggakan || 0),
        belum_bayar: s.jumlah_tunggakan || 0,
        total_pemasukan: pemasukanMap[s.tenant_id] || 0,
        total_tunggakan: s.total_tunggakan || 0
      }))
    });
  } catch (error) {
    console.error('Public SPP summary error:', error);
    res.status(500).json({ success: false, message: 'Error fetching SPP summary' });
  }
});

// Public salary summary endpoint
router.get('/treasurer/public/salary-summary', async (req, res) => {
  try {
    let tenantId = req.query.tenant_id;
    const month = req.query.month || new Date().toISOString().slice(0, 7);

    let query = `
      SELECT 
        t.id as teacher_id,
        t.nama,
        t.nip,
        ta.jabatan_di_unit,
        tn.nama_sekolah,
        tt.Gaji_Pokok,
        tt.Tunj_Kinerja,
        tt.Tunj_Umum,
        tt.Tunj_Istri,
        tt.Tunj_Anak,
        tt.Tunj_Kepala_Sekolah,
        tt.Tunj_Wali_Kelas,
        tt.Honor_Bendahara
      FROM teachers t
      JOIN teacher_assignments ta ON t.id = ta.teacher_id
      JOIN tenants tn ON ta.tenant_id = tn.tenant_id
      LEFT JOIN temp_teachers tt ON t.nama = tt.Nama
      WHERE t.status_aktif = 1
    `;
    let params = [];

    if (tenantId) {
      query += ' AND ta.tenant_id = ?';
      params.push(tenantId);
    }

    query += ' ORDER BY t.nama ASC';
    const teachers = await db.query(query, params);

    let totalGajiPokok = 0, totalTunjangan = 0, totalHonor = 0;
    const results = teachers.map(t => {
      const gaji = parseFloat(t.Gaji_Pokok) || 0;
      const tunjangan = (
        (parseFloat(t.Tunj_Kinerja) || 0) +
        (parseFloat(t.Tunj_Umum) || 0) +
        (parseFloat(t.Tunj_Istri) || 0) +
        (parseFloat(t.Tunj_Anak) || 0) +
        (parseFloat(t.Tunj_Kepala_Sekolah) || 0) +
        (parseFloat(t.Tunj_Wali_Kelas) || 0)
      );
      const honor = parseFloat(t.Honor_Bendahara) || 0;
      const total = gaji + tunjangan;

      totalGajiPokok += gaji;
      totalTunjangan += tunjangan;
      totalHonor += honor;

      return {
        teacher_id: t.teacher_id,
        nama: t.nama,
        nip: t.nip,
        jabatan: t.jabatan_di_unit,
        sekolah: t.nama_sekolah,
        gaji_pokok: gaji,
        tunjangan: tunjangan,
        honor_bendahara: honor,
        total_gaji: total
      };
    });

    res.json({
      success: true,
      month,
      data: results,
      summary: {
        total_guru: results.length,
        total_gaji_pokok: totalGajiPokok,
        total_tunjangan: totalTunjangan,
        total_honor: totalHonor,
        grand_total: totalGajiPokok + totalTunjangan + totalHonor
      }
    });
  } catch (error) {
    console.error('Public salary summary error:', error);
    res.status(500).json({ success: false, message: 'Error fetching salary summary' });
  }
});

// Public payment defaulters endpoint
router.get('/treasurer/public/payment-defaulters', async (req, res) => {
  try {
    let tenantId = req.query.tenant_id;

    let query = `
      SELECT s.id, s.nama_siswa, s.nisn, s.iuran_bulanan, tn.nama_sekolah, p.no_wa,
        COALESCE(ss.saldo, 0) as arrears_billing
      FROM students s
      JOIN tenants tn ON s.tenant_id = tn.tenant_id
      LEFT JOIN parents p ON s.parent_id = p.id
      LEFT JOIN saldo_siswa ss ON ss.student_id = s.id
      WHERE s.iuran_bulanan IS NOT NULL`;
    let params = [];

    if (tenantId) {
      query += ' AND s.tenant_id = ?';
      params.push(tenantId);
    }

    query += ' AND COALESCE(ss.saldo, 0) < 0 ORDER BY tn.nama_sekolah ASC, s.nama_siswa ASC';
    const defaulters = await db.query(query, params);

const data = defaulters.map(s => ({
      ...s,
      total_arrears: Math.abs(parseFloat(s.arrears_billing || 0)),
      arrears_months: s.total_arrears > 0 ? Math.ceil(s.total_arrears / parseFloat(s.iuran_bulanan || 1)) : 0
    }));

    res.json({
      success: true,
      data: data
    });
  } catch (error) {
    console.error('Public payment defaulters error:', error);
    res.status(500).json({ success: false, message: 'Error fetching payment defaulters' });
  }
});

// POST /api/treasurer/public/send-spp-reminder - Kirim pengingat SPP via Meta WhatsApp template
router.post('/treasurer/public/send-spp-reminder', async (req, res) => {
  try {
    let { no_wa, nama_siswa, jumlah_tagihan, bulan, tanggal_jatuh_tempo, tenant_id, student_id, template_type } = req.body;

    let resolvedTemplate = template_type;
    if (template_type === 'bsi_auto' && student_id) {
      const [saldo] = await db.query(
        'SELECT saldo FROM saldo_siswa WHERE student_id = ? LIMIT 1',
        [student_id]
      );
      const saldoVal = parseFloat(saldo?.saldo || 0);
      if (saldoVal >= 0) {
        return res.json({ success: false, message: 'Siswa tidak memiliki tunggakan', skipped: true });
      }
      resolvedTemplate = 'tagihan_spp_bsi';
    } else if (template_type === 'bsi_auto') {
      resolvedTemplate = 'tagihan_spp_bsi';
    }
    const templateName = resolvedTemplate === 'tagihan_spp_bsi' ? 'tagihan_spp_bsi' : (resolvedTemplate === 'tagihan_spp' ? 'tagihan_spp' : 'invoice_spp');

    // Auto-resolve student info if student_id provided but no_wa/nama_siswa missing
    if (student_id && (!no_wa || !nama_siswa)) {
      const [stu] = await db.query(
        `SELECT p.no_wa, s.nama_siswa, s.va_number, s.class_id, s.parent_id, c.nama_kelas, c.tingkatan, tn.nama_sekolah
         FROM students s
         LEFT JOIN parents p ON s.parent_id = p.id
         LEFT JOIN classes c ON s.class_id = c.id
         LEFT JOIN tenants tn ON s.tenant_id = tn.tenant_id
         WHERE s.id = ? LIMIT 1`,
        [student_id]
      );
      if (stu) {
        no_wa = no_wa || stu.no_wa;
        nama_siswa = nama_siswa || stu.nama_siswa;
      }
    }

    // Check if reminder already sent this month (prevent duplicate)
    if (student_id && bulan) {
      const [existing] = await db.query(
        `SELECT id FROM whatsapp_messages 
         WHERE direction = 'outgoing' 
         AND student_id = ? 
         AND DATE_FORMAT(created_at, '%Y-%m') = ?
         AND message_type IN ('template', 'text') 
         AND (message LIKE '%tagihan%' OR message LIKE '%pengingat%' OR message LIKE '%SPP%')
         LIMIT 1`,
        [student_id, bulan]
      );
      if (existing?.length) {
        return res.json({ 
          success: false, 
          message: `Pengingat SPP bulan ${bulan} sudah dikirim ke siswa ini. Reset history jika ingin kirim ulang.`, 
          skipped: true,
          already_sent: true
        });
      }
    }

    if (!no_wa) {
      return res.status(400).json({ success: false, message: 'Nomor WA tidak tersedia' });
    }
    if (!nama_siswa) {
      return res.status(400).json({ success: false, message: 'Nama siswa tidak tersedia' });
    }

    const now = new Date();
    const bulanPengiriman = bulan || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const jatuhTempo = tanggal_jatuh_tempo || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-10`;

    let params = {
      nama_siswa,
      bulan: bulanPengiriman,
      jumlah_tagihan: jumlah_tagihan ? `${Number(jumlah_tagihan).toLocaleString('id-ID')}` : '-',
      tanggal_jatuh_tempo: jatuhTempo
    };

    if (templateName === 'invoice_spp') {
      let invoiceUrl = null;
      if (student_id) {
        const [inv] = await db.query(
          'SELECT external_id FROM xendit_invoices WHERE student_id = ? AND status = "PENDING" ORDER BY created_id DESC LIMIT 1',
          [student_id]
        );
        if (inv?.external_id) {
          invoiceUrl = `xendit-payment.html?external_id=${inv.external_id}`;
        }
      }
      params.invoice_url = invoiceUrl || `xendit-payment.html?student_id=${student_id || ''}`;
      params.nama_pembayaran = 'SPP';
    } else if (templateName === 'tagihan_spp_bsi') {
      let tenantIdForBendahara = tenant_id;
      let vaRaw = '';
      let vaNumber = '-';
      let vaName = '-';
      let kelas = '-';
      let infoSekolah = '-';
      let namaSekolah = '-';
      if (student_id) {
        const stuResult = await db.query(
          `SELECT s.va_number, s.nama_siswa, s.class_id, s.tenant_id, p.no_wa, c.nama_kelas, c.tingkatan, tn.nama_sekolah
           FROM students s
           LEFT JOIN parents p ON s.parent_id = p.id
           LEFT JOIN classes c ON s.class_id = c.id
           LEFT JOIN tenants tn ON s.tenant_id = tn.tenant_id
           WHERE s.id = ? LIMIT 1`,
          [student_id]
        );
        const stu = Array.isArray(stuResult) ? stuResult[0] : stuResult;
        if (stu) {
          vaRaw = (stu.va_number || '').replace(/[^0-9]/g, '');
          vaNumber = vaRaw ? `BSI ${vaRaw}` : '-';
          vaName = (stu.nama_siswa || '').replace(/,/g, ' ');
          kelas = stu.nama_kelas || (stu.tingkatan ? `Kelas ${stu.tingkatan}` : '-');
          namaSekolah = stu.nama_sekolah || '-';
          infoSekolah = namaSekolah;
          // Use student's tenant_id if not provided
          if (!tenantIdForBendahara && stu.tenant_id) {
            tenantIdForBendahara = stu.tenant_id;
          }
        }
        // Get treasurer phone from teacher assignment
        if (tenantIdForBendahara) {
          const bendaharaResult = await db.query(
            `SELECT t.no_wa FROM teacher_assignments ta
             JOIN teachers t ON ta.teacher_id = t.id
             WHERE ta.tenant_id = ? AND ta.jabatan_di_unit = 'bendahara'
             LIMIT 1`,
            [tenantIdForBendahara ?? null]
          );
          const bendahara = Array.isArray(bendaharaResult) ? bendaharaResult[0] : bendaharaResult;
          if (bendahara && bendahara.no_wa) {
            // Add + prefix for WhatsApp click-to-chat link
            const waBendahara = `+${bendahara.no_wa.replace(/[^0-9]/g, '')}`;
            infoSekolah = `${namaSekolah} - ${waBendahara}`;
          }
        }
      }
      params.nomor_rekening = vaNumber;
      params.nama_penerima = vaName;
      params.kelas = kelas;
      params.nama_siswa_2 = nama_siswa;
      params.info_sekolah = infoSekolah;
      params.nama_sekolah = namaSekolah;
      params.va_raw = vaRaw;

      // Validasi: jika tidak ada VA, tidak bisa kirim template BSI
      if (!vaRaw) {
        return res.status(400).json({ success: false, message: 'Siswa belum memiliki VA BSI. Generate VA terlebih dahulu.' });
      }
    } else {
      let vaNumber = '-';
      let vaName = '-';
      if (student_id) {
        const [stu] = await db.query('SELECT s.va_number, s.nama_siswa FROM students s WHERE s.id = ? LIMIT 1', [student_id]);
        if (stu) {
          vaNumber = (stu.va_number || '').replace(/[^0-9]/g, '');
          vaNumber = vaNumber ? `BSI ${vaNumber}` : '-';
          vaName = (stu.nama_siswa || '').replace(/,/g, ' ');
        }
      }
      params.nomor_rekening = vaNumber;
      params.nama_penerima = vaName;
    }

    const result = await sendBillTemplate(no_wa, params, templateName);

    res.json({
      success: true,
      message: 'Pengingat SPP berhasil dikirim via WhatsApp',
      messageId: result.messageId
    });
  } catch (error) {
    console.error('Send SPP reminder error:', error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/treasurer/public/send-all-spp-reminders - Kirim pengingat ke semua siswa belum bayar
router.post('/treasurer/public/send-all-spp-reminders', async (req, res) => {
  try {
    const { tenant_id, template_type } = req.body;
    const resolvedTemplate = template_type === 'bsi_auto' ? 'tagihan_spp_bsi' : template_type;
    const templateName = resolvedTemplate === 'tagihan_spp_bsi' ? 'tagihan_spp_bsi' : (resolvedTemplate === 'tagihan_spp' ? 'tagihan_spp' : 'invoice_spp');
    let tenantId = tenant_id || null;

    let defaulterQuery = `
      SELECT s.id, s.nama_siswa, s.nisn, p.no_wa, s.va_number, s.class_id, c.nama_kelas, c.tingkatan, p.nama_orang_tua, tn.nama_sekolah, tn.tenant_id,
        COALESCE(ss.saldo, 0) as total_arrears
      FROM students s
      JOIN tenants tn ON s.tenant_id = tn.tenant_id
      LEFT JOIN parents p ON s.parent_id = p.id
      LEFT JOIN classes c ON s.class_id = c.id
      LEFT JOIN saldo_siswa ss ON ss.student_id = s.id
      WHERE s.status = 'active'
        AND s.va_number IS NOT NULL AND s.va_number != ''
    `;
    const params = [];
    if (tenantId) {
      defaulterQuery += ' AND s.tenant_id = ?';
      params.push(tenantId);
    }
    defaulterQuery += ' AND COALESCE(ss.saldo, 0) < 0';

    const [defaulters] = await db.query(defaulterQuery, params);

    if (!defaulters || defaulters.length === 0) {
      return res.json({ success: true, message: 'Tidak ada siswa yang belum bayar', sent: 0, failed: 0 });
    }

    const now = new Date();
    const bulanPengiriman = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const jatuhTempo = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-10`;

    // Get treasurer phone from teacher assignment
    let teleponBendahara = '';
    if (tenantId) {
      const [bendahara] = await db.query(
        `SELECT t.no_wa FROM teacher_assignments ta
         JOIN teachers t ON ta.teacher_id = t.id
         WHERE ta.tenant_id = ? AND ta.jabatan_di_unit = 'bendahara'
         LIMIT 1`,
        [tenantId]
      );
      if (bendahara && bendahara.no_wa) {
        teleponBendahara = bendahara.no_wa;
      }
    }

    let sent = 0, failed = 0;
    const results = [];

    for (const student of defaulters) {
      if (!student.no_wa) { failed++; continue; }

      const number = student.no_wa.replace(/[^0-9]/g, '');

      const templateParams = {
        nama_siswa: student.nama_siswa,
        bulan: bulanPengiriman,
        jumlah_tagihan: student.total_arrears ? `${Number(student.total_arrears).toLocaleString('id-ID')}` : '-',
        tanggal_jatuh_tempo: jatuhTempo
      };

      if (templateName === 'invoice_spp') {
        let invoiceUrl = null;
        const [inv] = await db.query(
          'SELECT external_id FROM xendit_invoices WHERE student_id = ? AND status = "PENDING" ORDER BY created_at DESC LIMIT 1',
          [student.id]
        );
        if (inv?.external_id) {
          invoiceUrl = `xendit-payment.html?external_id=${inv.external_id}`;
        } else {
          invoiceUrl = `xendit-payment.html?student_id=${student.id}`;
        }
        templateParams.invoice_url = invoiceUrl;
        templateParams.nama_pembayaran = 'SPP';
      } else if (templateName === 'tagihan_spp_bsi') {
        const vaRaw = (student.va_number || '').replace(/[^0-9]/g, '');
        const kelas = student.nama_kelas || (student.tingkatan ? `Kelas ${student.tingkatan}` : '-');
        const namaSekolah = student.nama_sekolah || '-';
        let infoSekolah = namaSekolah;
        if (teleponBendahara) {
          // Add + prefix for WhatsApp click-to-chat link
          const waBendahara = `+${teleponBendahara.replace(/[^0-9]/g, '')}`;
          infoSekolah = `${namaSekolah} - ${waBendahara}`;
        }
        templateParams.nomor_rekening = vaRaw ? `BSI ${vaRaw}` : '-';
        templateParams.nama_penerima = (student.nama_siswa || '').replace(/,/g, ' ');
        templateParams.kelas = kelas;
        templateParams.nama_siswa_2 = student.nama_siswa;
        templateParams.info_sekolah = infoSekolah;
        templateParams.nama_sekolah = namaSekolah;
        templateParams.va_raw = vaRaw;
      } else {
        const vaRaw = (student.va_number || '').replace(/[^0-9]/g, '');
        templateParams.nomor_rekening = vaRaw ? `BSI ${vaRaw}` : '-';
        templateParams.nama_penerima = (student.nama_siswa || '').replace(/,/g, ' ');
      }

      try {
        const result = await sendBillTemplate(number, templateParams, templateName);
        sent++;
        results.push({ id: student.id, success: true });
      } catch (e) {
        failed++;
        results.push({ id: student.id, success: false, error: e.message });
      }
    }

    res.json({ 
      success: true, 
      message: `Terkirim: ${sent} | Gagal: ${failed}`, 
      sent, 
      failed, 
      data: defaulters.map(s => ({ id: s.id, nama_siswa: s.nama_siswa, nisn: s.nisn, no_wa: s.no_wa, nama_sekolah: s.nama_sekolah, total_arrears: s.total_arrears }))
    });
  } catch (error) {
    console.error('Send all SPP reminders error:', error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/treasurer/public/send-selected-spp-reminders - Kirim pengingat ke siswa yang dipilih
router.post('/treasurer/public/send-selected-spp-reminders', async (req, res) => {
  try {
    const { student_ids, template_type, bulan, tanggal_jatuh_tempo } = req.body;
    if (!student_ids || !Array.isArray(student_ids) || student_ids.length === 0) {
      return res.status(400).json({ success: false, message: 'student_ids wajib diisi' });
    }

    const resolvedTemplate = template_type === 'bsi_auto' ? 'tagihan_spp_bsi' : template_type;
    const templateName = resolvedTemplate === 'tagihan_spp_bsi' ? 'tagihan_spp_bsi' : (resolvedTemplate === 'tagihan_spp' ? 'tagihan_spp' : 'invoice_spp');

    const placeholders = student_ids.map(() => '?').join(',');
     const [defaulters] = await db.query(
      `SELECT s.id, s.nama_siswa, s.nisn, p.no_wa, s.va_number, s.parent_id, s.tenant_id, c.nama_kelas, c.tingkatan, tn.nama_sekolah, COALESCE(ss.saldo, 0) as total_arrears FROM students s JOIN tenants tn ON s.tenant_id = tn.tenant_id LEFT JOIN classes c ON s.class_id = c.id LEFT JOIN parents p ON s.parent_id = p.id LEFT JOIN saldo_siswa ss ON ss.student_id = s.id WHERE s.id IN (${placeholders})`,
      student_ids
    );

    if (!defaulters || defaulters.length === 0) {
      return res.json({ success: true, message: 'Tidak ada siswa ditemukan', sent: 0, failed: 0 });
    }

    const now = new Date();
    const bulanPengiriman = bulan || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const jatuhTempo = tanggal_jatuh_tempo || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-10`;

    // Get treasurer phone from teacher assignment (use first student's tenant)
    let teleponBendahara = '';
    const firstTenantId = defaulters[0].tenant_id;
    const [bendahara] = await db.query(
      `SELECT t.no_wa FROM teacher_assignments ta JOIN teachers t ON ta.teacher_id = t.id WHERE ta.tenant_id = ? AND ta.jabatan_di_unit = 'bendahara' LIMIT 1`,
      [firstTenantId]
    );
    if (bendahara && bendahara.no_wa) {
      teleponBendahara = bendahara.no_wa;
    }

    let sent = 0, failed = 0;

    for (const student of defaulters) {
      if (!student.no_wa) { failed++; continue; }

      const number = student.no_wa.replace(/[^0-9]/g, '');
      const templateParams = {
        nama_siswa: student.nama_siswa,
        bulan: bulanPengiriman,
        jumlah_tagihan: student.total_arrears ? `${Number(student.total_arrears).toLocaleString('id-ID')}` : '-',
        tanggal_jatuh_tempo: jatuhTempo
      };

      if (templateName === 'invoice_spp') {
        let invoiceUrl = null;
        const [inv] = await db.query(
          'SELECT external_id FROM xendit_invoices WHERE student_id = ? AND status = "PENDING" ORDER BY created_at DESC LIMIT 1',
          [student.id]
        );
        if (inv?.external_id) {
          invoiceUrl = `xendit-payment.html?external_id=${inv.external_id}`;
        } else {
          invoiceUrl = `xendit-payment.html?student_id=${student.id}`;
        }
        templateParams.invoice_url = invoiceUrl;
        templateParams.nama_pembayaran = 'SPP';
      } else if (templateName === 'tagihan_spp_bsi') {
        const vaRaw = (student.va_number || '').replace(/[^0-9]/g, '');
        const kelas = student.nama_kelas || (student.tingkatan ? `Kelas ${student.tingkatan}` : '-');
        const namaSekolah = student.nama_sekolah || '-';
        let infoSekolah = namaSekolah;
        if (teleponBendahara) {
          const waBendahara = `+${teleponBendahara.replace(/[^0-9]/g, '')}`;
          infoSekolah = `${namaSekolah} - ${waBendahara}`;
        }
        templateParams.nomor_rekening = vaRaw ? `BSI ${vaRaw}` : '-';
        templateParams.nama_penerima = (student.nama_siswa || '').replace(/,/g, ' ');
        templateParams.kelas = kelas;
        templateParams.nama_siswa_2 = student.nama_siswa;
        templateParams.info_sekolah = infoSekolah;
        templateParams.nama_sekolah = namaSekolah;
        templateParams.va_raw = vaRaw;
      } else {
        const vaRaw = (student.va_number || '').replace(/[^0-9]/g, '');
        templateParams.nomor_rekening = vaRaw ? `BSI ${vaRaw}` : '-';
        templateParams.nama_penerima = (student.nama_siswa || '').replace(/,/g, ' ');
      }

      try {
        const result = await sendBillTemplate(number, templateParams, templateName);
        sent++;
      } catch (e) {
        failed++;
      }
    }

    res.json({
      success: true,
      message: `Terkirim: ${sent} | Gagal: ${failed} dari ${defaulters.length} siswa`,
      sent,
      failed,
      total: defaulters.length
    });
  } catch (error) {
    console.error('Send selected SPP reminders error:', error.message);
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/treasurer/public/create-concession-invoice - Create concession invoice (additional installment)
router.post('/treasurer/public/create-concession-invoice', async (req, res) => {
  try {
    const { student_id, amount } = req.body;

    if (!student_id) {
      return res.status(400).json({ success: false, message: 'student_id wajib diisi' });
    }

    const [student] = await db.query(
      'SELECT s.*, tn.nama_sekolah, tn.tenant_id FROM students s JOIN tenants tn ON s.tenant_id = tn.tenant_id WHERE s.id = ?',
      [student_id]
    );
    if (!student) {
      return res.status(404).json({ success: false, message: 'Siswa tidak ditemukan' });
    }

    const tenantId = student.tenant_id;
    const config = await getTenantXenditConfig(tenantId);
    if (!config || !config.xendit_api_key || config.xendit_enabled !== 1) {
      return res.status(400).json({ success: false, message: 'Xendit belum dikonfigurasi untuk tenant ini' });
    }

    let finalAmount;
    if (amount !== undefined && amount !== null && amount !== '' && !isNaN(parseFloat(amount))) {
      finalAmount = parseFloat(amount);
    } else {
      const [arrears] = await db.query(
        "SELECT COALESCE(SUM(amount),0) as total FROM xendit_invoices WHERE student_id = ? AND tenant_id = ? AND status NOT IN ('PAID','EXPIRED')",
        [student_id, tenantId]
      );
      const [paymentArrears] = await db.query(
        "SELECT COALESCE(SUM(amount),0) as total FROM payment_invoices WHERE student_id = ? AND tenant_id = ? AND status NOT IN ('paid','cancelled')",
        [student_id, tenantId]
      );
      finalAmount = (parseFloat(arrears && arrears.total) || 0) + (parseFloat(paymentArrears && paymentArrears.total) || 0);
    }

    if (finalAmount <= 0) {
      return res.status(400).json({ success: false, message: 'Amount tidak valid' });
    }

    const externalId = `CONCESSION-${tenantId}-${student_id}-${Date.now()}`;
    const callbackUrl = `${process.env.BASE_URL || 'http://localhost:3000'}/api/xendit/webhook`;
    const successRedirect = `${process.env.BASE_URL || 'http://localhost:3000'}/xendit-payment.html?external_id=${externalId}`;
    const failureRedirect = `${process.env.BASE_URL || 'http://localhost:3000'}/xendit-payment.html?external_id=${externalId}`;

    const invoicePayload = {
      external_id: externalId,
      amount: finalAmount,
      description: `Cicilan tambahan ${student.nama_siswa} - ${student.nama_sekolah}`,
      invoice_duration: 31536000,
      currency: 'IDR',
      success_redirect_url: successRedirect,
      failure_redirect_url: failureRedirect
    };

    const response = await axios.post(
      `${XENDIT_API_BASE}/v2/invoices`,
      invoicePayload,
      {
        headers: {
          'Authorization': `Basic ${getXenditAuth(config.xendit_api_key)}`,
          'Content-Type': 'application/json'
        }
      }
    );

    const xenditInvoice = response.data;

    console.log(`[CONCESSION] Invoice created: ${xenditInvoice.id} for student ${student_id}, tenant ${tenantId}`);

    await db.query(
      `INSERT INTO xendit_invoices (tenant_id, student_id, xendit_invoice_id, external_id, amount, description, status, payment_method, callback_url, invoice_url, expiry_date, installment_type)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenantId,
        student_id,
        xenditInvoice.id,
        externalId,
        finalAmount,
        invoicePayload.description,
        xenditInvoice.status,
        'MULTIPLE',
        callbackUrl,
        xenditInvoice.invoice_url,
        xenditInvoice.expiry_date,
        'concession'
      ]
    );

    res.json({
      success: true,
      message: 'Invoice konsesi Xendit berhasil dibuat',
      data: {
        invoice_id: xenditInvoice.id,
        external_id: externalId,
        invoice_url: xenditInvoice.invoice_url,
        payment_page_url: `${process.env.BASE_URL || 'http://localhost:3000'}/xendit-payment.html?external_id=${encodeURIComponent(externalId)}`,
        amount: finalAmount,
        status: xenditInvoice.status,
        expiry_date: xenditInvoice.expiry_date,
        payment_methods: xenditInvoice.available_payment_methods,
        installment_type: 'concession'
      }
    });
  } catch (error) {
    console.error('Create concession invoice error:', error.response?.data || error.message);
    res.status(500).json({ success: false, message: error.response?.data?.message || 'Error creating concession invoice' });
  }
});

// POST /api/treasurer/public/create-invoice - Create Xendit invoice (public endpoint)
router.post('/treasurer/public/create-invoice', async (req, res) => {
  try {
    const { student_id, amount, tenant_id } = req.body;

    if (!student_id || !tenant_id) {
      return res.status(400).json({ success: false, message: 'student_id dan tenant_id wajib diisi' });
    }

    const [student] = await db.query(
      'SELECT s.*, tn.nama_sekolah FROM students s JOIN tenants tn ON s.tenant_id = tn.tenant_id WHERE s.id = ? AND s.tenant_id = ?',
      [student_id, tenant_id]
    );
    if (!student) {
      return res.status(404).json({ success: false, message: 'Siswa tidak ditemukan' });
    }

    const config = await getTenantXenditConfig(tenant_id);
    if (!config || !config.xendit_api_key || config.xendit_enabled !== 1) {
      return res.status(400).json({ success: false, message: 'Xendit belum dikonfigurasi untuk tenant ini' });
    }

    const [existing] = await db.query(
      'SELECT id, xendit_invoice_id FROM xendit_invoices WHERE student_id = ? AND tenant_id = ? AND status = "PENDING" ORDER BY created_at DESC LIMIT 1',
      [student_id, tenant_id]
    );
    if (existing) {
      try {
        await axios.post(
          `${XENDIT_API_BASE}/v2/invoices/${existing.xendit_invoice_id}/expire`,
          {},
          { headers: { 'Authorization': `Basic ${getXenditAuth(config.xendit_api_key)}` } }
        );
        await db.query('UPDATE xendit_invoices SET status = "EXPIRED" WHERE id = ?', [existing.id]);
        console.log(`[PUBLIC-CREATE-INVOICE] Expired old invoice: ${existing.xendit_invoice_id}`);
      } catch (e) { console.warn('Failed to expire old invoice:', e.message); }
    }

    const finalAmount = amount !== undefined && amount !== null && !isNaN(parseFloat(amount))
      ? parseFloat(amount)
      : parseFloat(student.iuran_bulanan) || 0;

    if (finalAmount <= 0) {
      return res.status(400).json({ success: false, message: 'Amount tidak valid' });
    }

    const periode = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;

    const externalId = `SPP-${tenant_id}-${student_id}-${periode}-${Date.now()}`;
    const callbackUrl = `${process.env.BASE_URL || 'http://localhost:3000'}/api/xendit/webhook`;
    const successRedirect = `${process.env.BASE_URL || 'http://localhost:3000'}/xendit-payment.html?external_id=${externalId}`;
    const failureRedirect = `${process.env.BASE_URL || 'http://localhost:3000'}/xendit-payment.html?external_id=${externalId}`;

    const invoicePayload = {
      external_id: externalId,
      amount: finalAmount,
      description: `SPP ${student.nama_siswa} - ${student.nama_sekolah}`,
      invoice_duration: 31536000,
      currency: 'IDR',
      success_redirect_url: successRedirect,
      failure_redirect_url: failureRedirect
    };

    const response = await axios.post(
      `${XENDIT_API_BASE}/v2/invoices`,
      invoicePayload,
      {
        headers: {
          'Authorization': `Basic ${getXenditAuth(config.xendit_api_key)}`,
          'Content-Type': 'application/json'
        }
      }
    );

    const xenditInvoice = response.data;

    console.log(`[PUBLIC-CREATE-INVOICE] Invoice created: ${xenditInvoice.id} for student ${student_id}, tenant ${tenant_id}`);

    await db.query(
      `INSERT INTO xendit_invoices (tenant_id, student_id, xendit_invoice_id, external_id, amount, description, status, payment_method, callback_url, invoice_url, expiry_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tenant_id,
        student_id,
        xenditInvoice.id,
        externalId,
        finalAmount,
        invoicePayload.description,
        xenditInvoice.status,
        'MULTIPLE',
        callbackUrl,
        xenditInvoice.invoice_url,
        xenditInvoice.expiry_date
      ]
    );

    res.json({
      success: true,
      message: 'Invoice Xendit berhasil dibuat',
      data: {
        invoice_id: xenditInvoice.id,
        external_id: externalId,
        invoice_url: xenditInvoice.invoice_url,
        payment_page_url: `${process.env.BASE_URL || 'http://localhost:3000'}/xendit-payment.html?external_id=${encodeURIComponent(externalId)}`,
        amount: finalAmount,
        status: xenditInvoice.status,
        expiry_date: xenditInvoice.expiry_date,
        payment_methods: xenditInvoice.available_payment_methods
      }
    });
  } catch (error) {
    console.error('Create invoice error:', error.response?.data || error.message);
    res.status(500).json({ success: false, message: error.response?.data?.message || 'Error creating invoice' });
  }
});

// Public endpoint to check BSI payment by virtual account
router.get('/treasurer/public/check-bsi-payment', async (req, res) => {
  try {
    const { va_number } = req.query;
    if (!va_number) {
      return res.json({ success: true, data: null });
    }

    const bsiPrefix = process.env.BSI_VA_PREFIX || '832231';
    const vaWithoutPrefix = va_number.replace(bsiPrefix, '');

    const query = `
      SELECT s.id, s.nama_siswa, s.nisn, s.iuran_bulanan, s.tenant_id, tn.nama_sekolah, s.va_number, s.nis,
             c.nama_kelas, c.tingkatan, COALESCE(ss.saldo, 0) as arrears_billing
      FROM students s
      JOIN tenants tn ON s.tenant_id = tn.tenant_id
      LEFT JOIN classes c ON s.class_id = c.id
      LEFT JOIN saldo_siswa ss ON ss.student_id = s.id
      WHERE s.va_number = ? OR s.nis = ?
    `;
    const [student] = await db.query(query, [va_number, vaWithoutPrefix]);

    if (student) {
      const now = new Date();
      const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      const bills = await db.query(
        `SELECT bulan, spp_bulanan, ransportasi, subsidi, keterangan_spp, transaksi, status, metode_pembayaran, tanggal_bayar
         FROM billing_payment
         WHERE student_id = ? AND status = 'belum' AND keterangan_spp > 0
         ORDER BY bulan ASC`,
        [student.id]
      );
      const tunggunganFromBills = (bills || []).reduce((a, b) => a + (parseFloat(b.keterangan_spp) || 0), 0);
      const arrearsDb = parseFloat(student.arrears_billing) || 0;
      const tunggungan = tunggunganFromBills > 0 ? tunggunganFromBills : (arrearsDb < 0 ? Math.abs(arrearsDb) : 0);
      // Cek apakah bulan berjalan sudah tercantum (lunas/belum) di billing_payment
      const [currentRow] = await db.query(
        `SELECT status, keterangan_spp FROM billing_payment WHERE student_id = ? AND bulan = ? LIMIT 1`,
        [student.id, currentMonth]
      );
      let addCurrent = 0;
      if (tunggunganFromBills > 0) {
        // Billing detail ada: jika tidak ada row bulan berjalan, asumsikan SPP bulan ini masih terutang.
        addCurrent = currentRow ? 0 : (parseFloat(student.iuran_bulanan) || 0);
      }
      // bila pakai fallback saldo (tidak ada row belum sama sekali), saldo sudah termasuk bulan berjalan -> tidak tambah iuran lagi.
      student.tagihan = bills || [];
      student.tunggungan = tunggungan;
      student.bulan_berjalan = currentMonth;
      student.total_tagihan = tunggungan + addCurrent;
    }

    res.json({
      success: true,
      data: student || null
    });
  } catch (error) {
    console.error('Check BSI payment error:', error);
    res.status(500).json({ success: false, message: 'Error checking BSI payment' });
  }
});

// Public endpoint to list students (for testing / invoice creation)
router.get('/treasurer/public/students', async (req, res) => {
  try {
    let tenantId = req.query.tenant_id;
    let query = `
      SELECT s.id, s.nama_siswa, s.nisn, s.tenant_id, tn.nama_sekolah, p.no_wa as parent_wa, p.nama_orang_tua, s.iuran_bulanan, s.va_number, s.va_name, s.status
      FROM students s
      JOIN tenants tn ON s.tenant_id = tn.tenant_id
      LEFT JOIN parents p ON s.parent_id = p.id
      WHERE 1=1
    `;
    let params = [];
    if (tenantId) {
      query += ' AND s.tenant_id = ?';
      params.push(tenantId);
    }
    query += " AND (s.status = 'active' OR s.status = 'aktif' OR s.status IS NULL) ORDER BY s.nama_siswa ASC";
    const students = await db.query(query, params);
    res.json({ success: true, data: students });
  } catch (error) {
    console.error('Public students error:', error);
    res.status(500).json({ success: false, message: 'Error fetching students' });
  }
});

// Public endpoint to update student payment
router.post('/treasurer/public/update-payment', async (req, res) => {
  try {
    const { student_id, amount, payment_date, va_number } = req.body;

    if (!student_id || !amount) {
      return res.status(400).json({ success: false, message: 'student_id dan amount required' });
    }

    const query = `
      UPDATE students 
      SET iuran_bulanan = ?
      WHERE id = ?
    `;
    await db.query(query, [amount, student_id]);

    res.json({
      success: true,
      message: 'Pembayaran berhasil diupdate',
      data: { student_id, amount, payment_date }
    });
  } catch (error) {
    console.error('Update payment error:', error);
    res.status(500).json({ success: false, message: 'Error updating payment' });
  }
});

// Public endpoint for CSV payment upload (BSI format)
router.post('/treasurer/public/upload-payments', async (req, res) => {
  try {
    const payments = req.body.payments || [];
    let updated = 0, not_found = 0;

    for (const payment of payments) {
      const { va_number, amount, payment_date, description } = payment;

      if (!va_number || !amount) continue;

      const query = `
        UPDATE students 
        SET iuran_bulanan = ?
        WHERE va_number = ? OR nisn = ?
      `;
      const result = await db.query(query, [amount, va_number, va_number]);

      if (result.affectedRows > 0) {
        updated++;
      } else {
        not_found++;
      }
    }

    res.json({
      success: true,
      message: `Berhasil update ${updated} pembayaran, ${not_found} tidak ditemukan`,
      updated,
      not_found
    });
  } catch (error) {
    console.error('Upload payments error:', error);
    res.status(500).json({ success: false, message: 'Error uploading payments' });
  }
});

// Public endpoint to export VA for Cuz BSI
router.get('/treasurer/public/export-va', async (req, res) => {
  try {
    let tenantId = req.query.tenant_id;
    const parentAccount = req.query.parent_account || '1029129123';
    const bsiPrefix = process.env.BSI_VA_PREFIX || '832231';

    const expiry = new Date();
    expiry.setFullYear(expiry.getFullYear() + 1);
    const expiryStr = expiry.toLocaleDateString('id-ID').replace(/\//g, '/');

    let query = `
      SELECT s.id, s.nama_siswa, s.nisn, s.iuran_bulanan, s.nis, tn.nama_sekolah, tn.nomor_rekening, p.no_wa
      FROM students s
      JOIN tenants tn ON s.tenant_id = tn.tenant_id
      LEFT JOIN parents p ON s.parent_id = p.id
      WHERE 1=1
    `;
    let params = [];

    if (tenantId) {
      query += ' AND s.tenant_id = ?';
      params.push(tenantId);
    }

    query += ' ORDER BY tn.nama_sekolah ASC, s.nama_siswa ASC';
    const students = await db.query(query, params);

    // Update va_number to students table (with BSI prefix), but export CSV uses NIS only
    for (const s of students) {
      const vaNumber = bsiPrefix + s.nis;
      const vaName = `A/N ${s.nama_siswa}`;
      await db.query(
        'UPDATE students SET va_number = ?, va_name = ? WHERE id = ?',
        [vaNumber, vaName, s.id]
      );
    }

    let csv = `Type;Parent Account;Virtual Account Number (Prefix VA + Number);Virtual Account Name;Virtual Account Scheme;Limit Debit;Limit Credit;Limit Transaction;Physical Card;Auto Renewal Limit;;Expire Date;KYC;;;;;Additional Info\n`;
    csv += `;;;;;;;;Every;Date / Day;15/06/2024;Name;Mobile Phone;ID Type;ID Number;Address;Label1\n`;

    students.forEach(s => {
      const limit = parseFloat(s.iuran_bulanan) || 150000;
      const wa = s.no_wa || '';
      csv += `Debit;${parentAccount};${s.nis};A/N ${s.nama_siswa};Close Limit;${limit};;;;No;;;${expiryStr};${s.nama_siswa};${wa};KTP;;;;;;;;\n`;
    });

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename=va_export_bsi.csv');
    res.send(csv);
  } catch (error) {
    console.error('Export VA error:', error);
    res.status(500).json({ success: false, message: 'Error exporting VA data' });
  }
});

// Public endpoint to check BSI payment by virtual account

// Public financial report endpoint - from Xendit invoices
router.get('/treasurer/public/financial-report', async (req, res) => {
  try {
    let tenantId = req.query.tenant_id;
    const month = req.query.month || new Date().toISOString().slice(0, 7);

    let incomeQuery = `
      SELECT SUM(xi.amount) as total_income
      FROM xendit_invoices xi
      WHERE xi.status = 'paid' AND DATE_FORMAT(xi.created_at, '%Y-%m') = ?
    `;
    let incomeParams = [month];

    if (tenantId) {
      incomeQuery += ' AND xi.tenant_id = ?';
      incomeParams.push(tenantId);
    }

    const incomeResult = await db.query(incomeQuery, incomeParams);

    let expenseQuery = `
      SELECT 
        SUM(CAST(tt.Gaji_Pokok AS DECIMAL(10,2)) +
            CAST(tt.Tunj_Kinerja AS DECIMAL(10,2)) +
            CAST(tt.Tunj_Umum AS DECIMAL(10,2)) +
            CAST(tt.Tunj_Istri AS DECIMAL(10,2)) +
            CAST(tt.Tunj_Anak AS DECIMAL(10,2)) +
            CAST(tt.Tunj_Kepala_Sekolah AS DECIMAL(10,2)) +
            CAST(tt.Tunj_Wali_Kelas AS DECIMAL(10,2))) as total_expense
      FROM teachers t
      JOIN teacher_assignments ta ON t.id = ta.teacher_id
      LEFT JOIN temp_teachers tt ON t.nama = tt.Nama
      WHERE t.status_aktif = 1
    `;
    let expenseParams = [];

    if (tenantId) {
      expenseQuery += ' AND ta.tenant_id = ?';
      expenseParams.push(tenantId);
    }

    const expenseResult = await db.query(expenseQuery, expenseParams);

    const totalIncome = parseFloat(incomeResult[0]?.total_income) || 0;
    const totalExpense = parseFloat(expenseResult[0]?.total_expense) || 0;

    res.json({
      success: true,
      month,
      report: {
        total_pemasukan: totalIncome,
        total_pengeluaran: totalExpense,
        saldo: totalIncome - totalExpense,
        breakdown: {
          spp_masuk: totalIncome,
          gaji_guru: totalExpense,
          honor_bendahara: 0
        }
      }
    });
  } catch (error) {
    console.error('Public financial report error:', error);
    res.status(500).json({ success: false, message: 'Error fetching financial report' });
  }
});

// Protected endpoints (require authentication)
// GET /api/treasurer/salary-summary - Ringkasan gaji guru
router.get('/treasurer/salary-summary', authenticateOperator, async (req, res) => {
  try {
    let tenantId = req.query.tenant_id;

    if (req.user.role !== 'admin' && !tenantId) {
      const treasurerAssignments = (req.user.assignments || []).filter(a => {
        const roles = ['bendahara', 'tu', 'tatausaha', 'operator', 'ta', 'tata_usaha', 'admin'];
        return roles.includes((a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, ''));
      });
      if (treasurerAssignments.length === 1) {
        tenantId = treasurerAssignments[0].tenant_id;
      }
    }

    if (tenantId && !verifyTenantAccess(req, tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak' });
    }

    const month = req.query.month || new Date().toISOString().slice(0, 7);

    let query = `
      SELECT 
        t.id as teacher_id,
        t.nama,
        t.nip,
        ta.jabatan_di_unit,
        tn.nama_sekolah,
        tt.Gaji_Pokok,
        tt.Tunj_Kinerja,
        tt.Tunj_Umum,
        tt.Tunj_Istri,
        tt.Tunj_Anak,
        tt.Tunj_Kepala_Sekolah,
        tt.Tunj_Wali_Kelas,
        tt.Honor_Bendahara
      FROM teachers t
      JOIN teacher_assignments ta ON t.id = ta.teacher_id
      JOIN tenants tn ON ta.tenant_id = tn.tenant_id
      LEFT JOIN temp_teachers tt ON t.nama = tt.Nama
      WHERE t.status_aktif = 1
    `;
    let params = [];

    if (tenantId) {
      query += ' AND ta.tenant_id = ?';
      params.push(tenantId);
    }

    query += ' ORDER BY t.nama ASC';
    const teachers = await db.query(query, params);

    let totalGajiPokok = 0, totalTunjangan = 0, totalHonor = 0;
    const results = teachers.map(t => {
      const gaji = parseFloat(t.Gaji_Pokok) || 0;
      const tunjangan = (
        (parseFloat(t.Tunj_Kinerja) || 0) +
        (parseFloat(t.Tunj_Umum) || 0) +
        (parseFloat(t.Tunj_Istri) || 0) +
        (parseFloat(t.Tunj_Anak) || 0) +
        (parseFloat(t.Tunj_Kepala_Sekolah) || 0) +
        (parseFloat(t.Tunj_Wali_Kelas) || 0)
      );
      const honor = parseFloat(t.Honor_Bendahara) || 0;
      const total = gaji + tunjangan;

      totalGajiPokok += gaji;
      totalTunjangan += tunjangan;
      totalHonor += honor;

      return {
        teacher_id: t.teacher_id,
        nama: t.nama,
        nip: t.nip,
        jabatan: t.jabatan_di_unit,
        sekolah: t.nama_sekolah,
        gaji_pokok: gaji,
        tunjangan: tunjangan,
        honor_bendahara: honor,
        total_gaji: total
      };
    });

    res.json({
      success: true,
      month,
      data: results,
      summary: {
        total_guru: results.length,
        total_gaji_pokok: totalGajiPokok,
        total_tunjangan: totalTunjangan,
        total_honor: totalHonor,
        grand_total: totalGajiPokok + totalTunjangan + totalHonor
      }
    });
  } catch (error) {
    console.error('Treasurer salary summary error:', error);
    res.status(500).json({ success: false, message: 'Error fetching salary summary' });
  }
});

// GET /api/treasurer/spp-summary - Ringkasan pembayaran SPP
router.get('/treasurer/spp-summary', authenticateOperator, async (req, res) => {
  try {
    let tenantId = req.query.tenant_id;

    // User YPWILUTIM (bendahara/ketua) boleh lihat semua tenant
    if (req.user.role === 'guru') {
      const hasYPWILUTIM = req.user.assignments?.some(a => a.tenant_id === 'YPWILUTIM');
      if (hasYPWILUTIM) tenantId = null; // Show all tenants
    }

    if (tenantId && !verifyTenantAccess(req, tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak' });
    }

    let query = `
      SELECT 
        tn.tenant_id,
        tn.nama_sekolah,
        COUNT(s.id) as total_siswa,
        COALESCE(SUM(CASE WHEN pi.status = 'paid' THEN pi.amount ELSE 0 END), 0) as total_pemasukan,
        COUNT(CASE WHEN pi.status = 'paid' THEN 1 END) as sudah_bayar,
        COUNT(CASE WHEN pi.status != 'paid' OR pi.status IS NULL THEN 1 END) as belum_bayar
      FROM tenants tn
      LEFT JOIN students s ON tn.tenant_id = s.tenant_id
      LEFT JOIN payment_invoices pi ON s.id = pi.student_id
      WHERE 1=1
    `;
    let params = [];

    if (tenantId) {
      query += ' AND tn.tenant_id = ?';
      params.push(tenantId);
    }

    query += ' GROUP BY tn.tenant_id, tn.nama_sekolah ORDER BY tn.nama_sekolah ASC';
    const summary = await db.query(query, params);

    res.json({
      success: true,
      data: summary.map(s => ({
        tenant_id: s.tenant_id,
        nama_sekolah: s.nama_sekolah,
        total_siswa: s.total_siswa || 0,
        total_pemasukan: s.total_pemasukan || 0,
        sudah_bayar: s.sudah_bayar || 0,
        belum_bayar: s.belum_bayar || 0
      }))
    });
  } catch (error) {
    console.error('Treasurer SPP summary error:', error);
    res.status(500).json({ success: false, message: 'Error fetching SPP summary' });
  }
});

// GET /api/treasurer/financial-report - Laporan keuangan
router.get('/treasurer/financial-report', authenticateOperator, async (req, res) => {
  try {
    let tenantId = req.query.tenant_id;
    const month = req.query.month || new Date().toISOString().slice(0, 7);

    if (req.user.role !== 'admin' && !tenantId) {
      const treasurerAssignments = (req.user.assignments || []).filter(a => {
        const roles = ['bendahara', 'tu', 'tatausaha', 'operator', 'ta', 'tata_usaha', 'admin'];
        return roles.includes((a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, ''));
      });
      if (treasurerAssignments.length === 1) {
        tenantId = treasurerAssignments[0].tenant_id;
      }
    }

    if (tenantId && !verifyTenantAccess(req, tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak' });
    }

    let incomeQuery = `
      SELECT SUM(xi.amount) as total_income
      FROM xendit_invoices xi
      WHERE xi.status = 'paid' AND DATE_FORMAT(xi.created_at, '%Y-%m') = ?
    `;
    let incomeParams = [month];

    if (tenantId) {
      incomeQuery += ' AND xi.tenant_id = ?';
      incomeParams.push(tenantId);
    }

    const incomeResult = await db.query(incomeQuery, incomeParams);

    let expenseQuery = `
      SELECT 
        SUM(CAST(tt.Gaji_Pokok AS DECIMAL(10,2)) +
            CAST(tt.Tunj_Kinerja AS DECIMAL(10,2)) +
            CAST(tt.Tunj_Umum AS DECIMAL(10,2)) +
            CAST(tt.Tunj_Istri AS DECIMAL(10,2)) +
            CAST(tt.Tunj_Anak AS DECIMAL(10,2)) +
            CAST(tt.Tunj_Kepala_Sekolah AS DECIMAL(10,2)) +
            CAST(tt.Tunj_Wali_Kelas AS DECIMAL(10,2))) as total_expense
      FROM teachers t
      JOIN teacher_assignments ta ON t.id = ta.teacher_id
      LEFT JOIN temp_teachers tt ON t.nama = tt.Nama
      WHERE t.status_aktif = 1
    `;
    let expenseParams = [];

    if (tenantId) {
      expenseQuery += ' AND ta.tenant_id = ?';
      expenseParams.push(tenantId);
    }

    const expenseResult = await db.query(expenseQuery, expenseParams);

    const totalIncome = parseFloat(incomeResult[0]?.total_income) || 0;
    const totalExpense = parseFloat(expenseResult[0]?.total_expense) || 0;

    res.json({
      success: true,
      month,
      report: {
        total_pemasukan: totalIncome,
        total_pengeluaran: totalExpense,
        saldo: totalIncome - totalExpense,
        breakdown: {
          spp_masuk: totalIncome,
          gaji_guru: totalExpense,
          honor_bendahara: 0
        }
      }
    });
  } catch (error) {
    console.error('Treasurer financial report error:', error);
    res.status(500).json({ success: false, message: 'Error fetching financial report' });
  }
});

// GET /api/treasurer/teachers-with-evaluation - Guru dengan nilai evaluasi untuk tunjangan
router.get('/treasurer/teachers-with-evaluation', authenticateOperator, async (req, res) => {
  try {
    let tenantId = req.query.tenant_id;
    const month = req.query.month || new Date().toISOString().slice(0, 7);

    if (req.user.role !== 'admin' && !tenantId) {
      const treasurerAssignments = (req.user.assignments || []).filter(a => {
        const roles = ['bendahara', 'tu', 'tatausaha', 'operator', 'ta', 'tata_usaha', 'admin'];
        return roles.includes((a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, ''));
      });
      if (treasurerAssignments.length === 1) {
        tenantId = treasurerAssignments[0].tenant_id;
      }
    }

    if (tenantId && !verifyTenantAccess(req, tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak' });
    }

    let query = `
      SELECT 
        t.id,
        t.nama,
        t.nip,
        ta.jabatan_di_unit,
        tn.nama_sekolah,
        tt.Gaji_Pokok,
        tt.Tunj_Kinerja,
        e.score,
        e.category,
        e.evaluation_date
      FROM teachers t
      JOIN teacher_assignments ta ON t.id = ta.teacher_id
      JOIN tenants tn ON ta.tenant_id = tn.tenant_id
      LEFT JOIN temp_teachers tt ON t.nama = tt.Nama
      LEFT JOIN evaluations e ON t.id = e.teacher_id 
        AND e.category IN ('kehadiran', 'disiplin', 'profesionalisme', 'komunikasi', 'kepemimpinan')
      WHERE t.status_aktif = 1
    `;
    let params = [];

    if (tenantId) {
      query += ' AND ta.tenant_id = ?';
      params.push(tenantId);
    }

    query += ' ORDER BY t.nama ASC';
    const teachers = await db.query(query, params);

    res.json({
      success: true,
      month,
      data: teachers.map(t => {
        const baseTunjangan = (
          (parseFloat(t.Tunj_Kinerja) || 0) *
          (t.score ? (t.score / 5) : 1)
        );
        return {
          teacher_id: t.id,
          nama: t.nama,
          nip: t.nip,
          jabatan: t.jabatan_di_unit,
          sekolah: t.nama_sekolah,
          gaji_pokok: parseFloat(t.Gaji_Pokok) || 0,
          tunjangan_kinerja_base: parseFloat(t.Tunj_Kinerja) || 0,
          tunjangan_kinerja_aktual: Math.round(baseTunjangan),
          score: t.score || null,
          evaluation_category: t.category || null
        };
      })
    });
  } catch (error) {
    console.error('Treasurer teachers with evaluation error:', error);
    res.status(500).json({ success: false, message: 'Error fetching teachers data' });
  }
});

// GET /api/treasurer/payment-defaulters - Siswa yang belum bayar SPP
router.get('/treasurer/payment-defaulters', authenticateOperator, async (req, res) => {
  try {
    let tenantId = req.query.tenant_id;

    // User YPWILUTIM boleh lihat semua tenant
    if (req.user.role === 'guru') {
      const hasYPWILUTIM = req.user.assignments?.some(a => a.tenant_id === 'YPWILUTIM');
      if (hasYPWILUTIM) tenantId = null;
    }

    if (tenantId && !verifyTenantAccess(req, tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak' });
    }

    let query = `
      SELECT s.id, s.nama_siswa, s.nisn, s.iuran_bulanan, tn.nama_sekolah, p.no_wa
      FROM students s
      JOIN tenants tn ON s.tenant_id = tn.tenant_id
      LEFT JOIN parents p ON s.parent_id = p.id
      WHERE s.iuran_bulanan = 0 OR s.iuran_bulanan IS NULL
    `;
    let params = [];

    if (tenantId) {
      query += ' AND s.tenant_id = ?';
      params.push(tenantId);
    }

    query += ' ORDER BY tn.nama_sekolah ASC, s.nama_siswa ASC';
    const defaulters = await db.query(query, params);

    res.json({
      success: true,
      data: defaulters
    });
  } catch (error) {
    console.error('Treasurer payment defaulters error:', error);
    res.status(500).json({ success: false, message: 'Error fetching payment defaulters' });
  }
});

// PDF Slip Gaji
router.get('/treasurer/public/salary-slip-pdf/:teacherId', async (req, res) => {
  try {
    const teacherId = req.params.teacherId;
    const month = req.query.month || new Date().toISOString().slice(0, 7);

    const query = `
      SELECT t.id, t.nama, t.nip, ta.jabatan_di_unit, tn.nama_sekolah, tn.tenant_id,
        tt.Gaji_Pokok, tt.Tunj_Kinerja, tt.Tunj_Umum, tt.Tunj_Istri, tt.Tunj_Anak,
        tt.Tunj_Kepala_Sekolah, tt.Tunj_Wali_Kelas, tt.Honor_Bendahara
      FROM teachers t
      JOIN teacher_assignments ta ON t.id = ta.teacher_id
      JOIN tenants tn ON ta.tenant_id = tn.tenant_id
      LEFT JOIN temp_teachers tt ON t.nama = tt.Nama
      WHERE t.id = ?
    `;
    const [teacher] = await db.query(query, [teacherId]);

    if (!teacher) {
      return res.status(404).json({ success: false, message: 'Guru tidak ditemukan' });
    }

    const gaji = parseFloat(teacher.Gaji_Pokok) || 0;
    const tunjangan = (
      (parseFloat(teacher.Tunj_Kinerja) || 0) +
      (parseFloat(teacher.Tunj_Umum) || 0) +
      (parseFloat(teacher.Tunj_Istri) || 0) +
      (parseFloat(teacher.Tunj_Anak) || 0) +
      (parseFloat(teacher.Tunj_Kepala_Sekolah) || 0) +
      (parseFloat(teacher.Tunj_Wali_Kelas) || 0)
    );
    const honor = parseFloat(teacher.Honor_Bendahara) || 0;
    const total = gaji + tunjangan;

    const PDFDocument = require('pdfkit');
    const doc = new PDFDocument();

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename=slip_gaji_${teacher.nama}_${month}.pdf`);

    doc.pipe(res);

    doc.fontSize(20).text('Slip Gaji Guru', { align: 'center' });
    doc.moveDown();

    doc.fontSize(12).text(`Nama: ${teacher.nama}`);
    doc.text(`NIP: ${teacher.nip || '-'}`);
    doc.text(`Jabatan: ${teacher.jabatan_di_unit}`);
    doc.text(`Sekolah: ${teacher.nama_sekolah}`);
    doc.moveDown();

    doc.text('Rincian Gaji:', { underline: true });
    doc.text(`Gaji Pokok: Rp ${(gaji || 0).toLocaleString('id-ID')}`);
    doc.text(`Tunjangan: Rp ${(tunjangan || 0).toLocaleString('id-ID')}`);
    doc.text(`Honor Bendahara: Rp ${(honor || 0).toLocaleString('id-ID')}`);
    doc.moveDown();

    doc.fontSize(14).text(`Total Gaji: Rp ${(total || 0).toLocaleString('id-ID')}`, { align: 'right' });
    doc.moveDown(2);
    doc.text(`Bulan: ${month}`, { align: 'right' });
    doc.text(`Tanggal: ${new Date().toLocaleDateString('id-ID')}`, { align: 'right' });

    doc.end();
  } catch (error) {
    console.error('PDF slip error:', error);
    res.status(500).json({ success: false, message: 'Error generating PDF' });
  }
});

// Send salary slip email
router.post('/treasurer/public/send-salary-slip-email', async (req, res) => {
  try {
    const { teacherId, month } = req.body;

    if (!teacherId) {
      return res.status(400).json({ success: false, message: 'teacherId required' });
    }

    const nodemailer = require('nodemailer');

    const query = `
      SELECT t.id, t.nama, t.nip, t.email, ta.jabatan_di_unit, tn.nama_sekolah,
        tt.Gaji_Pokok, tt.Tunj_Kinerja, tt.Tunj_Umum, tt.Tunj_Istri, tt.Tunj_Anak,
        tt.Tunj_Kepala_Sekolah, tt.Tunj_Wali_Kelas, tt.Honor_Bendahara
      FROM teachers t
      JOIN teacher_assignments ta ON t.id = ta.teacher_id
      JOIN tenants tn ON ta.tenant_id = tn.tenant_id
      LEFT JOIN temp_teachers tt ON t.nama = tt.Nama
      WHERE t.id = ?
    `;
    const [teacher] = await db.query(query, [teacherId]);

    if (!teacher) {
      return res.status(404).json({ success: false, message: 'Guru tidak ditemukan' });
    }

    const gaji = parseFloat(teacher.Gaji_Pokok) || 0;
    const tunjangan = (
      (parseFloat(teacher.Tunj_Kinerja) || 0) +
      (parseFloat(teacher.Tunj_Umum) || 0) +
      (parseFloat(teacher.Tunj_Istri) || 0) +
      (parseFloat(teacher.Tunj_Anak) || 0) +
      (parseFloat(teacher.Tunj_Kepala_Sekolah) || 0) +
      (parseFloat(teacher.Tunj_Wali_Kelas) || 0)
    );
    const honor = parseFloat(teacher.Honor_Bendahara) || 0;
    const total = gaji + tunjangan;

    console.log('Processing salary slip for:', teacher.nama, 'Email:', teacher.email);

    const htmlBody = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <div style="text-align: center; margin-bottom: 20px;">
          <img src="https://app.ypwilutim.com/assets/images/header-yayasan.png" width="500" style="max-width: 100%;">
        </div>
        <h2 style="color: #059669; text-align: center;">Slip Gaji Guru</h2>
        <p>Assalamu'alaikum Bapak/Ibu ${teacher.nama},</p>
        <p>Berikut slip gaji untuk bulan ${month || new Date().toISOString().slice(0, 7)}:</p>
        <table style="width: 100%; border-collapse: collapse; margin: 20px 0; border: 2px solid #059669;">
          <tr style="background: #f3f4f6;">
            <td style="padding: 10px; border: 1px solid #ddd;">Keterangan</td>
            <td style="padding: 10px; border: 1px solid #ddd; text-align: right;">Jumlah</td>
          </tr>
          <tr>
            <td style="padding: 10px; border: 1px solid #ddd;">Gaji Pokok</td>
            <td style="padding: 10px; border: 1px solid #ddd; text-align: right;">Rp ${(gaji || 0).toLocaleString('id-ID')}</td>
          </tr>
          <tr>
            <td style="padding: 10px; border: 1px solid #ddd;">Tunjangan</td>
            <td style="padding: 10px; border: 1px solid #ddd; text-align: right;">Rp ${(tunjangan || 0).toLocaleString('id-ID')}</td>
          </tr>
          ${honor > 0 ? `<tr><td style="padding: 10px; border: 1px solid #ddd;">Honor Bendahara</td><td style="padding: 10px; border: 1px solid #ddd; text-align: right;">Rp ${honor.toLocaleString('id-ID')}</td></tr>` : ''}
          <tr style="background: #dcfce7;">
            <td style="padding: 10px; border: 1px solid #ddd; font-weight: bold;">Total Gaji</td>
            <td style="padding: 10px; border: 1px solid #ddd; text-align: right; font-weight: bold; color: #059669;">Rp ${(total || 0).toLocaleString('id-ID')}</td>
          </tr>
        </table>
        <hr style="border: 1px solid #ddd; margin: 20px 0;">
        <p style="font-size: 12px; color: #666;">Hormat kami,<br><strong>Yayasan Pendidikan Wahdah Islamiyah Luwu Timur</strong></p>
      </div>
    `;

    const PDFDocument = require('pdfkit');
    const doc = new PDFDocument({ margin: 50 });
    const pdfChunks = [];

    doc.on('data', chunk => pdfChunks.push(chunk));
    doc.on('end', () => { });

    // Header image
    const fs = require('fs');
    const path = require('path');
    try {
      const headerPath = path.join(__dirname, '../../template/header-yayasan.png');
      if (fs.existsSync(headerPath)) {
        doc.image(headerPath, 50, 30, { width: 500 });
        doc.moveDown(4);
      }
    } catch (e) { }

    doc.fontSize(16).fillColor('#059669').text('SLIP GAJI GURU', { align: 'center' });
    doc.moveDown();
    doc.fontSize(12).text(`Nama: ${teacher.nama}`);
    doc.text(`NIP: ${teacher.nip || '-'}`);
    doc.text(`Jabatan: ${teacher.jabatan_di_unit}`);
    doc.text(`Sekolah: ${teacher.nama_sekolah}`);
    doc.moveDown();
    doc.text('Rincian Gaji:');
    doc.text(`Gaji Pokok: Rp ${(gaji || 0).toLocaleString('id-ID')}`);
    doc.text(`Tunjangan: Rp ${(tunjangan || 0).toLocaleString('id-ID')}`);
    if (honor > 0) doc.text(`Honor: Rp ${honor.toLocaleString('id-ID')}`);
    doc.moveDown();
    doc.fontSize(14).text(`Total: Rp ${(total || 0).toLocaleString('id-ID')}`, { align: 'right' });

    doc.end();

    await new Promise(resolve => doc.on('end', resolve));

    const pdfBuffer = Buffer.concat(pdfChunks);
    console.log('PDF size:', pdfBuffer.length);

    const transporter = nodemailer.createTransport({
      host: process.env.EMAIL_HOST || 'mail.ypwilutim.com',
      port: parseInt(process.env.EMAIL_PORT) || 465,
      secure: true,
      auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS }
    });

    try {
      const info = await transporter.sendMail({
        from: process.env.EMAIL_USER,
        to: teacher.email,
        subject: `Slip Gaji ${month || new Date().toISOString().slice(0, 7)}`,
        html: htmlBody,
        attachments: [{
          filename: `slip_gaji_${teacher.nama.replace(/\s+/g, '_')}.pdf`,
          content: pdfBuffer
        }]
      });
      console.log('Email terkirim, messageId:', info.messageId);
      res.json({ success: true, message: 'Email terkirim ke ' + teacher.email });
    } catch (emailError) {
      console.error('Email send error:', emailError);
      return res.status(500).json({ success: false, message: 'Gagal kirim email: ' + emailError.message });
    }
  } catch (error) {
    console.error('Email slip error:', error);
    res.status(500).json({ success: false, message: 'Error sending email' });
  }
});

// Test email endpoint
router.get('/treasurer/public/test-email', async (req, res) => {
  try {
    const transporter = nodemailer.createTransport({
      host: process.env.EMAIL_HOST || 'mail.ypwilutim.com',
      port: parseInt(process.env.EMAIL_PORT) || 465,
      secure: true,
      auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS }
    });

    const testResult = await transporter.sendMail({
      from: process.env.EMAIL_USER,
      to: 'test@example.com',
      subject: 'Test Email',
      text: 'Test SMTP connection'
    });

    res.json({ success: true, messageId: testResult.messageId });
  } catch (error) {
    console.error('Test email error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

router.post('/treasurer/gateway/settings', authenticateOperator, async (req, res) => {
  try {
    const { tenant_id, gateway, enabled, api_key, client_key, config } = req.body
    if (!tenant_id || !gateway) return res.status(400).json({ success: false, message: 'tenant_id dan gateway required' })
    if (!verifyTenantAccess(req, tenant_id)) return res.status(403).json({ success: false, message: 'Akses ditolak' })
    const gwConfig = { ...(config || {}), va_prefix: gateway === 'bsi_manual' ? (config?.va_prefix || '2231') : undefined }
    const [existing] = await db.query('SELECT id FROM payment_gateways WHERE tenant_id = ? AND gateway = ?', [tenant_id, gateway])
    if (existing) {
      await db.query('UPDATE payment_gateways SET is_active = ?, api_key = ?, client_key = ?, config = ? WHERE tenant_id = ? AND gateway = ?', [enabled ? 1 : 0, api_key || null, client_key || null, JSON.stringify(gwConfig), tenant_id, gateway])
    } else {
      await db.query('INSERT INTO payment_gateways (tenant_id, gateway, is_active, api_key, client_key, config) VALUES (?, ?, ?, ?, ?, ?)', [tenant_id, gateway, enabled ? 1 : 0, api_key || null, client_key || null, JSON.stringify(gwConfig)])
    }
    res.json({ success: true, message: `Gateway ${gateway} ${enabled ? 'diaktifkan' : 'dinonaktifkan'}` })
  } catch (error) {
    console.error('Update gateway settings error:', error)
    res.status(500).json({ success: false, message: 'Error updating gateway settings' })
  }
})

router.get('/treasurer/gateway/settings', authenticateOperator, async (req, res) => {
  try {
    const tenant_id = req.query.tenant_id
    if (!tenant_id) return res.status(400).json({ success: false, message: 'tenant_id required' })
    if (!verifyTenantAccess(req, tenant_id)) return res.status(403).json({ success: false, message: 'Akses ditolak' })
    let gateways = await db.query('SELECT gateway, is_active, api_key, client_key, config FROM payment_gateways WHERE tenant_id = ? ORDER BY gateway ASC', [tenant_id])
    if (!gateways || gateways.length === 0) {
      const defaultGateways = ['midtrans', 'xendit', 'bsi_manual', 'doku']
      for (const gw of defaultGateways) {
        await db.query('INSERT IGNORE INTO payment_gateways (tenant_id, gateway, is_active) VALUES (?, ?, 0)', [tenant_id, gw])
      }
      gateways = await db.query('SELECT gateway, is_active, api_key, client_key, config FROM payment_gateways WHERE tenant_id = ? ORDER BY gateway ASC', [tenant_id])
    }
    res.json({ success: true, data: gateways })
  } catch (error) {
    console.error('Get gateway settings error:', error)
    res.status(500).json({ success: false, message: 'Error fetching gateway settings' })
  }
})

router.get('/treasurer/bsi/template', authenticateOperator, async (req, res) => {
  try {
    const fs = require('fs')
    const path = require('path')
    const templatePath = path.join(__dirname, '../../template/BSI/BULK_VA_Transaction_Template.csv')
    if (fs.existsSync(templatePath)) {
      const csv = fs.readFileSync(templatePath, 'utf8')
      res.setHeader('Content-Type', 'text/csv')
      res.setHeader('Content-Disposition', 'attachment; filename=BULK_VA_Template.csv')
      res.send(csv)
    } else {
      res.status(404).json({ success: false, message: 'Template tidak ditemukan' })
    }
  } catch (error) {
    console.error('Get BSI template error:', error)
    res.status(500).json({ success: false, message: 'Error getting template' })
  }
})

router.get('/treasurer/bsi/export', authenticateOperator, async (req, res) => {
  try {
    const tenantId = req.query.tenant_id
    let vaPrefix = '2231'
    const [gw] = await db.query('SELECT config FROM payment_gateways WHERE tenant_id = ? AND gateway = ? AND is_active = 1', [tenantId || 'YPWILUTIM', 'bsi_manual'])
    if (gw && gw.config) {
      try { const cfg = JSON.parse(gw.config); vaPrefix = cfg.va_prefix || '2231' } catch (e) { }
    }
    let query = 'SELECT pt.*, s.nama_siswa, s.nisn FROM payment_transactions pt LEFT JOIN students s ON pt.student_id = s.id WHERE gateway = ?'
    const params = ['bsi_manual']
    if (tenantId) { query += ' AND pt.tenant_id = ?'; params.push(tenantId) }
    query += ' ORDER BY pt.created_at DESC LIMIT 500'
    const [transactions] = await db.query(query, params)
    const header = 'Type,Parent Account,Virtual Account Number,Virtual Account Name,Amount,Remark,Transaction Date'
    const rows = (transactions || []).map(t => [
      'Debit', '', (vaPrefix + (t.external_id || '')), t.nama_siswa || '', t.amount, t.description || '', t.paid_at || ''
    ].map(v => `"${v || ''}"`).join(','))
    res.setHeader('Content-Type', 'text/csv')
    res.send([header, ...rows].join('\n'))
  } catch (error) {
    console.error('Export BSI error:', error)
    res.status(500).json({ success: false, message: 'Error exporting BSI data' })
  }
})

router.get('/treasurer/public/tenants', async (req, res) => {
  try {
    const tenants = await db.query('SELECT tenant_id, nama_sekolah FROM tenants ORDER BY nama_sekolah');
    res.json({ success: true, data: tenants });
  } catch (error) {
    console.error('Get tenants error:', error)
    res.status(500).json({ success: false, message: 'Gagal ambil data sekolah' });
  }
})

// GET /api/treasurer/bendahara/profile - Profil bendahara (akses terbatas)
// Hanya role admin ATAU guru dengan assignment YPWILUTIM jabatan bendahara/admin
router.get('/treasurer/bendahara/profile', authenticateBendahara, async (req, res) => {
  try {
    const user = req.user;
    res.json({
      success: true,
      data: {
        role: user.role,
        guru_id: user.guru_id || null,
        name: user.name || (user.assignments && user.assignments[0] && user.assignments[0].nama_sekolah) || 'Bendahara',
        assignments: user.assignments || []
      }
    });
  } catch (error) {
    console.error('Bendahara profile error:', error);
    res.status(500).json({ success: false, message: 'Gagal memuat profil bendahara' });
  }
});

// GET /api/treasurer/bendahara/search-students - Cari siswa langsung dari tabel students (tanpa billing)
router.get('/treasurer/bendahara/search-students', authenticateBendahara, async (req, res) => {
  try {
    const search = req.query.q || '';
    const studentStatusFilter = req.query.student_status || '';
    if (!search || search.length < 2) {
      return res.json({ success: false, message: 'Kata kunci minimal 2 karakter' });
    }
    
    let statusCondition = "(s.status = 'active' OR s.status = 'aktif' OR s.status IS NULL)";
    if (studentStatusFilter === 'aktif') { statusCondition = "s.status = 'aktif'"; }
    else if (studentStatusFilter === 'alumni') { statusCondition = "s.status = 'alumni'"; }
    
    const [students] = await db.query(`
      SELECT s.id, s.nama_siswa, s.nisn, s.tenant_id, s.iuran_bulanan, s.nama_kelas, s.tingkatan, tn.nama_sekolah, s.va_number
      FROM students s
      JOIN tenants tn ON s.tenant_id = tn.tenant_id
      WHERE (s.nama_siswa LIKE ? OR s.nisn LIKE ?) AND ${statusCondition}
      ORDER BY s.nama_siswa ASC
      LIMIT 50
    `, ['%' + search + '%', '%' + search + '%']);
    
    res.json({ success: true, data: students });
  } catch (e) {
    console.error('Search students error:', e);
    res.status(500).json({ success: false, message: 'Gagal mencari siswa' });
  }
});

// GET /api/treasurer/bendahara/saldo - Saldo berjalan siswa (tunggakan / kelebihan) — baca dari billing_payment + incoming_payments
router.get('/treasurer/bendahara/saldo', authenticateBendahara, async (req, res) => {
  try {
    try {
      await billing.ensureBillingTables();
    } catch (e) {
      console.error('ensureBillingTables error:', e.message);
    }

    let tenantId = req.query.tenant_id || '';
    const statusFilter = req.query.status || ''; // 'tunggakan' | 'kelebihan' | 'lunas' | '' (semua)
    const studentStatusFilter = req.query.student_status || ''; // 'aktif' | 'alumni' | '' (semua)
    const search = req.query.search || ''; // Cari nama_siswa atau nisn
    const sort = req.query.sort || 'saldo_asc'; // saldo_asc | saldo_desc | nama_asc | nama_desc | iuran_desc | iuran_asc
    const limit = Math.max(1, Math.min(1000, parseInt(req.query.limit) || 25));
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const offset = (page - 1) * limit;

    // Handle 'all', empty, or 'null' string for tenant filter - show all schools
    if (tenantId === 'all' || !tenantId || tenantId === 'null') {
      tenantId = '';
    }
    const effectiveTenantId = tenantId || null;

    let where = 'WHERE 1=1';
    const params = [];
    if (effectiveTenantId) { where += ' AND s.tenant_id = ?'; params.push(effectiveTenantId); }

    if (statusFilter === 'tunggakan') { where += ' AND COALESCE(ss.saldo, 0) < 0'; }
    else if (statusFilter === 'kelebihan') { where += ' AND COALESCE(ss.saldo, 0) > 0'; }
    else if (statusFilter === 'lunas') { where += ' AND COALESCE(ss.saldo, 0) = 0'; }

    // Filter status siswa (aktif/alumni)
    if (studentStatusFilter === 'aktif') { where += ' AND s.status = "aktif"'; }
    else if (studentStatusFilter === 'alumni') { where += ' AND s.status = "alumni"'; }

    // Tambahkan filter pencarian
    if (search) {
      where += ' AND (s.nama_siswa LIKE ? OR s.nisn LIKE ?)';
      params.push('%' + search + '%', '%' + search + '%');
    }

    // Sorting
    let orderBy = 'saldo ASC';
    switch (sort) {
      case 'saldo_desc': orderBy = 'saldo DESC'; break;
      case 'nama_asc': orderBy = 's.nama_siswa ASC'; break;
      case 'nama_desc': orderBy = 's.nama_siswa DESC'; break;
      case 'iuran_desc': orderBy = 's.iuran_bulanan DESC'; break;
      case 'iuran_asc': orderBy = 's.iuran_bulanan ASC'; break;
      case 'saldo_asc':
      default: orderBy = 'saldo ASC'; break;
    }

    const query = `
      SELECT s.id, s.nama_siswa, s.nisn, s.tenant_id, tn.nama_sekolah,
        s.iuran_bulanan, s.ransportasi, s.subsidi, s.biaya_admin_va, s.va_number, p.no_wa as parent_wa,
        COALESCE(ss.saldo, 0) as saldo, c.nama_kelas, c.tingkatan
      FROM students s
      JOIN tenants tn ON s.tenant_id = tn.tenant_id
      LEFT JOIN classes c ON s.class_id = c.id
      LEFT JOIN parents p ON s.parent_id = p.id
      LEFT JOIN saldo_siswa ss ON ss.student_id = s.id
      ${where}
      ORDER BY ${orderBy}
      LIMIT ? OFFSET ?
    `;
    // Ensure limit and offset are integers for MySQL prepared statement
    const queryParams = [...params, Number(limit), Number(offset)];
    const data = await db.query(query, queryParams);

    // Auto-recalc students with missing saldo_siswa
    for (const d of data) {
      if (d.saldo === 0 && (d.iuran_bulanan > 0 || d.ransportasi > 0 || d.subsidi > 0 || d.biaya_admin_va > 0)) {
        try {
          await billing.recalcStudent(d.id);
          // Re-fetch saldo
          const [newSaldo] = await db.query('SELECT saldo FROM saldo_siswa WHERE student_id = ?', [d.id]);
          if (newSaldo) d.saldo = newSaldo.saldo;
        } catch (e) {
          console.error('Auto recalc error for student', d.id, e.message);
        }
      }
    }

    // Ringkasan global (dari saldo_siswa) - dengan filter yang sama
    const summaryWhere = search ? ' AND (s.nama_siswa LIKE ? OR s.nisn LIKE ?)' : '';
    const summaryParams = effectiveTenantId ? [effectiveTenantId] : [];
    if (search) summaryParams.push('%' + search + '%', '%' + search + '%');
    
    const tenantWhere = effectiveTenantId ? 'WHERE s.tenant_id = ?' : '';
    const [summary] = await db.query(`
      SELECT
        COUNT(*) as total_siswa,
        COALESCE(SUM(CASE WHEN COALESCE(ss.saldo,0) < 0 THEN -ss.saldo ELSE 0 END), 0) as total_tunggakan,
        COALESCE(SUM(CASE WHEN COALESCE(ss.saldo,0) > 0 THEN ss.saldo ELSE 0 END), 0) as total_kelebihan,
        COUNT(CASE WHEN COALESCE(ss.saldo,0) < 0 THEN 1 END) as jumlah_tunggakan,
        COUNT(CASE WHEN COALESCE(ss.saldo,0) > 0 THEN 1 END) as jumlah_kelebihan
      FROM students s
      LEFT JOIN saldo_siswa ss ON ss.student_id = s.id
      ${tenantWhere}${search ? summaryWhere : ''}
      ${studentStatusFilter === 'aktif' ? ' AND s.status = "aktif"' : ''}
      ${studentStatusFilter === 'alumni' ? ' AND s.status = "alumni"' : ''}
    `, [...summaryParams]);

    res.json({
      success: true,
      total: summary.total_siswa,
      data: data.map(d => ({
        ...d,
        saldo: parseFloat(d.saldo) || 0,
        iuran_bulanan: parseFloat(d.iuran_bulanan) || 0,
        va_number: d.va_number || '',
        parent_wa: d.parent_wa || ''
      })),
      summary: {
        total_siswa: summary.total_siswa || 0,
        total_tunggakan: summary.total_tunggakan || 0,
        total_kelebihan: summary.total_kelebihan || 0,
        jumlah_tunggakan: summary.jumlah_tunggakan || 0,
        jumlah_kelebihan: summary.jumlah_kelebihan || 0
      },
      pagination: { page, limit }
    });
  } catch (error) {
    console.error('Bendahara saldo error:', error);
    res.status(500).json({ success: false, message: 'Gagal mengambil saldo siswa' });
  }
});

// POST /api/treasurer/bendahara/billing/generate - Generate billing dari tahun_masuk ke bulan ini
router.post('/treasurer/bendahara/billing/generate', authenticateBendahara, async (req, res) => {
  try {
    await billing.ensureBillingTables();
    const { tenant_id, tahun_ajaran_id } = req.body;
    
    // If tahun_ajaran_id is provided, generate by TA
    if (tahun_ajaran_id) {
      const [ta] = await db.query('SELECT * FROM tahun_ajaran WHERE id = ?', [tahun_ajaran_id]);
      if (!ta.length) {
        return res.status(404).json({ success: false, message: 'Tahun ajaran tidak ditemukan' });
      }
      if (tenant_id) {
        const result = await billing.generateBillingByTahunAjaran(tenant_id, tahun_ajaran_id);
        res.json({
          success: true,
          message: `Billing TA ${ta[0].nama}: ${result.created} baris, ${result.skipped} dilewati`,
          created: result.created,
          skipped: result.skipped
        });
      } else {
        const tenants = await db.query('SELECT tenant_id, nama_sekolah FROM tenants');
        let totalCreated = 0;
        let totalSkipped = 0;
        const details = [];
        for (const tenant of tenants) {
          try {
            const result = await billing.generateBillingByTahunAjaran(tenant.tenant_id, tahun_ajaran_id);
            totalCreated += result.created;
            totalSkipped += result.skipped;
            details.push({ tenant_id: tenant.tenant_id, nama_sekolah: tenant.nama_sekolah, created: result.created, skipped: result.skipped });
          } catch (err) {
            console.error(`[BILLING-TA] Failed for tenant ${tenant.tenant_id}:`, err.message);
            details.push({ tenant_id: tenant.tenant_id, nama_sekolah: tenant.nama_sekolah, error: err.message });
          }
        }
        res.json({
          success: true,
          message: `Billing TA ${ta[0].nama} dibuat untuk ${tenants.length} sekolah`,
          total_created: totalCreated,
          total_skipped: totalSkipped,
          tenants_processed: tenants.length,
          details: details
        });
      }
      return;
    }

    // If tenant_id is provided, generate for that tenant only
    // Otherwise, generate for all tenants
    if (tenant_id) {
      const result = await billing.generateBilling(tenant_id);
      res.json({
        success: true,
        message: `Billing dibuat: ${result.created} baris, ${result.skipped} dilewati`,
        created: result.created,
        skipped: result.skipped
      });
    } else {
      // Generate for all tenants
      const tenants = await db.query('SELECT tenant_id, nama_sekolah FROM tenants');
      let totalCreated = 0;
      let totalSkipped = 0;
      const details = [];
      
      for (const tenant of tenants) {
        try {
          const result = await billing.generateBilling(tenant.tenant_id);
          totalCreated += result.created;
          totalSkipped += result.skipped;
          details.push({
            tenant_id: tenant.tenant_id,
            nama_sekolah: tenant.nama_sekolah,
            created: result.created,
            skipped: result.skipped
          });
        } catch (err) {
          console.error(`[BILLING] Failed for tenant ${tenant.tenant_id}:`, err.message);
          details.push({
            tenant_id: tenant.tenant_id,
            nama_sekolah: tenant.nama_sekolah,
            error: err.message
          });
        }
      }
      
      res.json({
        success: true,
        message: `Billing dibuat untuk ${tenants.length} sekolah: ${totalCreated} baris, ${totalSkipped} dilewati`,
        total_created: totalCreated,
        total_skipped: totalSkipped,
        tenants_processed: tenants.length,
        details: details
      });
    }
  } catch (error) {
    console.error('Generate billing error:', error);
    res.status(500).json({ success: false, message: 'Gagal generate billing' });
  }
});

// POST /api/treasurer/bendahara/billing/generate-by-tahun-ajaran - Generate billing by Tahun Ajaran
router.post('/treasurer/bendahara/billing/generate-by-tahun-ajaran', authenticateBendahara, async (req, res) => {
  try {
    await billing.ensureBillingTables();
    const { tenant_id, tahun_ajaran_id } = req.body;

    if (!tahun_ajaran_id) {
      return res.status(400).json({ success: false, message: 'tahun_ajaran_id wajib diisi' });
    }

    // Verify TA exists
    const [ta] = await db.query('SELECT * FROM tahun_ajaran WHERE id = ?', [tahun_ajaran_id]);
    if (!ta.length) {
      return res.status(404).json({ success: false, message: 'Tahun ajaran tidak ditemukan' });
    }

    if (tenant_id) {
      const result = await billing.generateBillingByTahunAjaran(tenant_id, tahun_ajaran_id);
      res.json({
        success: true,
        message: `Billing TA ${ta[0].nama}: ${result.created} baris, ${result.skipped} dilewati`,
        tahun_ajaran: result.tahun_ajaran,
        created: result.created,
        skipped: result.skipped
      });
    } else {
      // Generate for all tenants
      const tenants = await db.query('SELECT tenant_id, nama_sekolah FROM tenants');
      let totalCreated = 0;
      let totalSkipped = 0;
      const details = [];

      for (const tenant of tenants) {
        try {
          const result = await billing.generateBillingByTahunAjaran(tenant.tenant_id, tahun_ajaran_id);
          totalCreated += result.created;
          totalSkipped += result.skipped;
          details.push({
            tenant_id: tenant.tenant_id,
            nama_sekolah: tenant.nama_sekolah,
            created: result.created,
            skipped: result.skipped
          });
        } catch (err) {
          console.error(`[BILLING-TA] Failed for tenant ${tenant.tenant_id}:`, err.message);
          details.push({
            tenant_id: tenant.tenant_id,
            nama_sekolah: tenant.nama_sekolah,
            error: err.message
          });
        }
      }

      res.json({
        success: true,
        message: `Billing TA ${ta[0].nama} dibuat untuk ${tenants.length} sekolah`,
        tahun_ajaran: ta[0].nama,
        total_created: totalCreated,
        total_skipped: totalSkipped,
        tenants_processed: tenants.length,
        details: details
      });
    }
  } catch (error) {
    console.error('Generate billing by TA error:', error);
    res.status(500).json({ success: false, message: 'Gagal generate billing per TA' });
  }
});

// GET /api/treasurer/public/billing-by-ta - List billing summary per TA
router.get('/treasurer/public/billing-by-ta', async (req, res) => {
  try {
    const tenantId = req.query.tenant_id || '';
    let tenantFilter = '';
    let params = [];
    if (tenantId && tenantId !== 'GLOBAL') {
      tenantFilter = ' AND (ta.tenant_id = ? OR ta.tenant_id IS NULL)';
      params.push(tenantId);
    }

    const query = `
      SELECT 
        ta.nama as ta_nama,
        ta.tahun_mulai,
        ta.tahun_selesai,
        tn.tenant_id,
        tn.nama_sekolah,
        COUNT(DISTINCT s.id) as total_siswa,
        COUNT(DISTINCT bp.bulan) as total_bulan,
        COALESCE(SUM(bp.keterangan_spp), 0) as total_tagihan,
        CASE WHEN SUM(CASE WHEN bp.status = 'lunas' THEN 1 ELSE 0 END) = COUNT(DISTINCT bp.bulan) AND COUNT(DISTINCT bp.bulan) > 0 THEN 'lunas' ELSE 'belum' END as status
      FROM tahun_ajaran ta
      LEFT JOIN semester s2 ON s2.tahun_ajaran_id = ta.id
      LEFT JOIN students s ON s.tahun_ajaran_id = ta.id
      LEFT JOIN tenants tn ON s.tenant_id = tn.tenant_id
      LEFT JOIN billing_payment bp ON bp.student_id = s.id AND bp.tahun_ajaran_id = ta.id
      WHERE ta.is_active = 1
        ${tenantFilter}
      GROUP BY ta.id, tn.tenant_id, ta.nama, ta.tahun_mulai, ta.tahun_selesai
      ORDER BY ta.tahun_mulai DESC, tn.nama_sekolah ASC
    `;

    const [rows] = await db.query(query, params);

    res.json({
      success: true,
      data: rows.map(r => ({
        ta_nama: r.ta_nama,
        tahun_mulai: r.tahun_mulai,
        tahun_selesai: r.tahun_selesai,
        tenant_id: r.tenant_id,
        nama_sekolah: r.nama_sekolah || 'Global',
        total_siswa: r.total_siswa || 0,
        total_bulan: r.total_bulan || 0,
        total_tagihan: parseFloat(r.total_tagihan) || 0,
        status: r.status || 'belum'
      }))
    });
  } catch (error) {
    console.error('Billing by TA error:', error);
    res.status(500).json({ success: false, message: 'Error fetching billing by TA' });
  }
});

// POST /api/treasurer/bendahara/billing/generate-student - Generate billing for specific student
router.post('/treasurer/bendahara/billing/generate-student', authenticateBendahara, async (req, res) => {
  try {
    await billing.ensureBillingTables();
    const { student_id, bulan, spp_bulanan } = req.body;
    
    if (!student_id || !bulan) {
      return res.status(400).json({ success: false, message: 'student_id dan bulan wajib' });
    }

    const [student] = await db.query('SELECT id, tenant_id, iuran_bulanan, va_number, subsidi, ransportasi, status FROM students WHERE id = ?', [student_id]);
    if (!student) {
      return res.status(404).json({ success: false, message: 'Siswa tidak ditemukan' });
    }
    // Cek status alumni - tidak boleh generate billing baru
    if (student.status === 'alumni') {
      return res.status(400).json({ success: false, message: 'Siswa sudah alumni, tidak bisa generate billing baru' });
    }

    const spp = spp_bulanan !== undefined ? parseFloat(spp_bulanan) : parseFloat(student.iuran_bulanan) || 0;
    const transport = parseFloat(student.ransportasi) || 0;
    const subsidiAmount = parseFloat(student.subsidi) || 0;

    // Get biaya admin VA dari global payment_admin_settings (berlaku untuk semua)
    let biayaAdminVa = 0;
    if (student.va_number) {
      const psResult = await db.query(
        'SELECT biaya_admin_va FROM payment_admin_settings WHERE subject_type = ? AND subject_id = ?',
        ['global', 0]
      );
      const ps = Array.isArray(psResult) ? psResult[0] : psResult;
      if (ps) {
        biayaAdminVa = parseFloat(ps.biaya_admin_va) || 0;
      }
    }

    // Check if billing already exists
    const [existing] = await db.query(
      'SELECT id, status FROM billing_payment WHERE student_id = ? AND bulan = ?',
      [student_id, bulan]
    );

    if (existing) {
      if (existing.status === 'lunas') {
        return res.json({
          success: true,
          message: `Billing ${bulan} untuk siswa ini sudah lunas, tidak diubah`,
          action: 'skipped'
        });
      }

      // Update existing (hanya yang belum lunas)
      await db.query(
        'UPDATE billing_payment SET spp_bulanan = ?, ransportasi = ?, subsidi = ?, biaya_admin_va = ?, keterangan_spp = ?, status = "belum" WHERE id = ?',
        [spp, transport, subsidiAmount, biayaAdminVa, spp + transport - subsidiAmount, existing.id]
      );
      await billing.recalcStudent(student_id);
      res.json({
        success: true,
        message: `Billing ${bulan} untuk ${student_id} diupdate`,
        action: 'updated'
      });
    } else {
      // Create new
      await db.query(
        'INSERT INTO billing_payment (tenant_id, student_id, spp_bulanan, ransportasi, subsidi, biaya_admin_va, bulan, transaksi, keterangan_spp, status) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, "belum")',
        [student.tenant_id, student_id, spp, transport, subsidiAmount, biayaAdminVa, bulan, spp + transport - subsidiAmount]
      );
      await billing.recalcStudent(student_id);
      res.json({
        success: true,
        message: `Billing ${bulan} untuk ${student_id} dibuat`,
        action: 'created'
      });
    }
  } catch (error) {
    console.error('Generate student billing error:', error);
    res.status(500).json({ success: false, message: 'Gagal generate billing siswa' });
  }
});

// POST /api/treasurer/bendahara/billing/recalc - Hitung ulang saldo semua siswa di tenant
router.post('/treasurer/bendahara/billing/recalc', authenticateBendahara, async (req, res) => {
  try {
    await billing.ensureBillingTables();
    const { tenant_id } = req.body;
    
    if (tenant_id) {
      const result = await billing.recalcTenant(tenant_id);
      res.json({
        success: true,
        message: `Saldo dihitung ulang untuk ${result.updated} siswa`,
        updated: result.updated
      });
    } else {
      // Recalc for all tenants
      const tenants = await db.query('SELECT tenant_id, nama_sekolah FROM tenants');
      let totalUpdated = 0;
      const details = [];
      
      for (const tenant of tenants) {
        try {
          const result = await billing.recalcTenant(tenant.tenant_id);
          totalUpdated += result.updated;
          details.push({
            tenant_id: tenant.tenant_id,
            nama_sekolah: tenant.nama_sekolah,
            updated: result.updated
          });
        } catch (err) {
          console.error(`[RECALC] Failed for tenant ${tenant.tenant_id}:`, err.message);
          details.push({
            tenant_id: tenant.tenant_id,
            nama_sekolah: tenant.nama_sekolah,
            error: err.message
          });
        }
      }
      
      res.json({
        success: true,
        message: `Saldo dihitung ulang untuk ${tenants.length} sekolah: ${totalUpdated} siswa`,
        total_updated: totalUpdated,
        tenants_processed: tenants.length,
        details: details
      });
    }
  } catch (error) {
    console.error('Student billing error:', error);
    res.status(500).json({ success: false, message: 'Gagal mengambil data billing siswa' });
  }
});

// GET /api/treasurer/bendahara/billing/month?tenant_id=XXX&bulan=2026-09&search=keyword - Get billing for specific month
router.get('/treasurer/bendahara/billing/month', authenticateBendahara, async (req, res) => {
  try {
    await billing.ensureBillingTables();
    const { tenant_id, bulan, search } = req.query;
    
    if (!bulan || !/^\d{4}-\d{2}$/.test(bulan)) {
      return res.status(400).json({ success: false, message: 'Format bulan tidak benar (YYYY-MM)' });
    }

    let query = `
      SELECT 
        bp.id as billing_id,
        bp.student_id,
        bp.bulan,
        bp.spp_bulanan,
        bp.subsidi,
        bp.transaksi,
        bp.keterangan_spp,
        bp.status,
        bp.catatan,
        bp.metode_pembayaran,
        bp.tanggal_bayar,
        bp.dibayar_oleh,
        bp.catatan_pelunasan,
        s.nama_siswa,
        s.nisn,
        s.iuran_bulanan,
        s.ransportasi,
        s.tenant_id,
        s.tahun_masuk,
        s.va_number,
        tn.nama_sekolah,
        COALESCE(ss.saldo, 0) as saldo
      FROM billing_payment bp
      JOIN students s ON bp.student_id = s.id
      LEFT JOIN saldo_siswa ss ON s.id = ss.student_id
      LEFT JOIN tenants tn ON s.tenant_id = tn.tenant_id
      WHERE bp.bulan = ?
        AND (s.status = 'active' OR s.status = 'aktif' OR s.status IS NULL)
    `;
    const params = [bulan];

    if (tenant_id) {
      query += ' AND s.tenant_id = ?';
      params.push(tenant_id);
    }

    if (search) {
      query += ' AND (s.nama_siswa LIKE ? OR s.nisn LIKE ? OR s.va_number LIKE ? OR tn.nama_sekolah LIKE ?)';
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }

    query += ' ORDER BY s.nama_siswa ASC';
    const billings = await db.query(query, params);

    // Get students who don't have billing for this month
    let missingQuery = `
      SELECT 
        s.id as student_id,
        s.nama_siswa,
        s.nisn,
        s.iuran_bulanan,
        s.ransportasi,
        s.subsidi,
        s.tenant_id,
        s.tahun_masuk,
        s.va_number,
        tn.nama_sekolah
      FROM students s
      LEFT JOIN billing_payment bp ON s.id = bp.student_id AND bp.bulan = ?
      LEFT JOIN tenants tn ON s.tenant_id = tn.tenant_id
      WHERE bp.id IS NULL
        AND (s.status = 'active' OR s.status = 'aktif' OR s.status IS NULL)
    `;
    const missingParams = [bulan];

    if (tenant_id) {
      missingQuery += ' AND s.tenant_id = ?';
      missingParams.push(tenant_id);
    }

    if (search) {
      missingQuery += ' AND (s.nama_siswa LIKE ? OR s.nisn LIKE ? OR s.va_number LIKE ? OR tn.nama_sekolah LIKE ?)';
      const like = `%${search}%`;
      missingParams.push(like, like, like, like);
    }

    missingQuery += ' ORDER BY s.nama_siswa ASC';
    const missingStudents = await db.query(missingQuery, missingParams);

    res.json({
      success: true,
      data: {
        bulan: bulan,
        existing: billings.map(b => ({
          billing_id: b.billing_id,
          student_id: b.student_id,
          nama_siswa: b.nama_siswa,
          nisn: b.nisn,
          spp_bulanan: parseFloat(b.spp_bulanan) || 0,
          subsidi: parseFloat(b.subsidi) || 0,
          transaksi: parseFloat(b.transaksi) || 0,
          keterangan_spp: parseFloat(b.keterangan_spp) || 0,
          status: b.status,
          catatan: b.catatan,
          metode_pembayaran: b.metode_pembayaran,
          tanggal_bayar: b.tanggal_bayar,
          dibayar_oleh: b.dibayar_oleh,
          catatan_pelunasan: b.catatan_pelunasan,
          iuran_bulanan: parseFloat(b.iuran_bulanan) || 0,
          ransportasi: parseFloat(b.ransportasi) || 0,
          tahun_masuk: b.tahun_masuk,
          saldo: parseFloat(b.saldo) || 0,
          va_number: b.va_number,
          nama_sekolah: b.nama_sekolah
        })),
        missing: missingStudents.map(s => ({
          student_id: s.student_id,
          nama_siswa: s.nama_siswa,
          nisn: s.nisn,
          iuran_bulanan: parseFloat(s.iuran_bulanan) || 0,
          ransportasi: parseFloat(s.ransportasi) || 0,
          subsidi: parseFloat(s.subsidi) || 0,
          tahun_masuk: s.tahun_masuk,
          va_number: s.va_number,
          nama_sekolah: s.nama_sekolah
        }))
      }
    });
  } catch (error) {
    console.error('Get billing month error:', error);
    res.status(500).json({ success: false, message: 'Gagal mengambil data billing bulan' });
  }
});

// PUT /api/treasurer/bendahara/billing/update - Update billing (subsidi/potongan)
router.put('/treasurer/bendahara/billing/update', authenticateBendahara, async (req, res) => {
  try {
    await billing.ensureBillingTables();
    const { billing_id, spp_bulangan, subsidi, catatan } = req.body;

    if (!billing_id) {
      return res.status(400).json({ success: false, message: 'billing_id wajib' });
    }

    // Get current billing
    const [current] = await db.query('SELECT * FROM billing_payment WHERE id = ?', [billing_id]);
    if (!current) {
      return res.status(404).json({ success: false, message: 'Billing tidak ditemukan' });
    }

    const newSpp = spp_bulangan !== undefined ? parseFloat(spp_bulangan) : parseFloat(current.spp_bulanan);
    const subsidiAmount = subsidi ? parseFloat(subsidi) : 0;
    const ransportasiAmount = ransportasi !== undefined ? parseFloat(ransportasi) : (parseFloat(current.ransportasi) || 0);
    const finalSpp = Math.max(0, newSpp + ransportasiAmount - subsidiAmount);

    // Update billing
    await db.query(
      `UPDATE billing_payment
       SET spp_bulanan = ?, ransportasi = ?, subsidi = ?, keterangan_spp = ?, catatan = ?
       WHERE id = ?`,
      [newSpp, ransportasiAmount, subsidiAmount, finalSpp, catatan || null, billing_id]
    );

    // Recalc student balance
    await billing.recalcStudent(current.student_id);

    res.json({
      success: true,
      message: 'Billing berhasil diupdate',
      data: {
        billing_id: billing_id,
        student_id: current.student_id,
        bulan: current.bulan,
        spp_bulanan: finalSpp,
        subsidi: subsidiAmount
      }
    });
  } catch (error) {
    console.error('Update billing error:', error);
    res.status(500).json({ success: false, message: 'Gagal update billing' });
  }
});

// PUT /api/treasurer/bendahara/billing/update-iuran - Update iuran_bulanan siswa
router.put('/treasurer/bendahara/billing/update-iuran', authenticateBendahara, async (req, res) => {
  try {
    const { student_id, iuran_bulanan } = req.body;

    if (!student_id || iuran_bulanan === undefined) {
      return res.status(400).json({ success: false, message: 'student_id dan iuran_bulanan wajib' });
    }

    const newIuran = parseFloat(iuran_bulanan);
    if (isNaN(newIuran) || newIuran <= 0) {
      return res.status(400).json({ success: false, message: 'Iuran Bulanan harus > 0' });
    }

    const [student] = await db.query('SELECT id, nama_siswa, iuran_bulanan, ransportasi FROM students WHERE id = ?', [student_id]);
    if (!student) {
      return res.status(404).json({ success: false, message: 'Siswa tidak ditemukan' });
    }

    const oldIuran = parseFloat(student.iuran_bulanan) || 0;
    const transport = parseFloat(student.ransportasi) || 0;

    // Update iuran in students table
    await db.query('UPDATE students SET iuran_bulanan = ? WHERE id = ?', [newIuran, student_id]);

    // Update all future billings for this student
    const now = new Date();
    const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    await db.query(
      'UPDATE billing_payment SET spp_bulanan = ?, keterangan_spp = ? WHERE student_id = ? AND bulan >= ? AND status = "belum"',
      [newIuran, newIuran + transport, student_id, currentMonth]
    );

    // Recalc student balance
    await billing.recalcStudent(student_id);

    res.json({
      success: true,
      message: `Iuran ${student.nama_siswa} diupdate dari Rp ${oldIuran.toLocaleString('id-ID')} ke Rp ${newIuran.toLocaleString('id-ID')}`,
      data: {
        student_id: student_id,
        nama_siswa: student.nama_siswa,
        iuran_lama: oldIuran,
        iuran_baru: newIuran
      }
    });
  } catch (error) {
    console.error('Update iuran error:', error);
    res.status(500).json({ success: false, message: 'Gagal update iuran' });
  }
});
router.put('/treasurer/bendahara/billing/update-batch', authenticateBendahara, async (req, res) => {
  try {
    await billing.ensureBillingTables();
    const { updates } = req.body;

    if (!Array.isArray(updates) || updates.length === 0) {
      return res.status(400).json({ success: false, message: 'Array updates wajib' });
    }

    let updated = 0;
    const details = [];

    for (const update of updates) {
      try {
        const { billing_id, subsidi, catatan } = update;

        if (!billing_id) continue;

        const [current] = await db.query('SELECT * FROM billing_payment WHERE id = ?', [billing_id]);
        if (!current) continue;

        // SPP and Transportasi stay the same - only update subsidi
        const spp = parseFloat(current.spp_bulanan) || 0;
        const transport = parseFloat(current.ransportasi) || 0;
        const subsidiAmount = subsidi !== undefined ? parseFloat(subsidi) : 0;
        const finalTotal = Math.max(0, spp + transport - subsidiAmount);

        await db.query(
          `UPDATE billing_payment
           SET subsidi = ?, keterangan_spp = ?, catatan = ?
           WHERE id = ?`,
          [subsidiAmount, finalTotal, catatan || null, billing_id]
        );

        await billing.recalcStudent(current.student_id);
        updated++;
        details.push({
          billing_id: billing_id,
          student_id: current.student_id,
          bulan: current.bulan,
          spp_bulanan: spp,
          ransportasi: transport,
          subsidi: subsidiAmount,
          keterangan_spp: finalTotal,
          status: 'updated'
        });
      } catch (err) {
        details.push({
          billing_id: update.billing_id,
          error: err.message
        });
      }
    }

    res.json({
      success: true,
      message: `${updated} billing berhasil diupdate`,
      updated: updated,
      details: details
    });
  } catch (error) {
    console.error('Update batch billing error:', error);
    res.status(500).json({ success: false, message: 'Gagal update batch billing' });
  }
});

// POST /api/treasurer/bendahara/billing/create-batch - Create multiple billings for students without billing
router.post('/treasurer/bendahara/billing/create-batch', authenticateBendahara, async (req, res) => {
  try {
    await billing.ensureBillingTables();
    const { bulan, students } = req.body;

    if (!bulan || !Array.isArray(students) || students.length === 0) {
      return res.status(400).json({ success: false, message: 'bulan dan array students wajib' });
    }

    let created = 0;
    const details = [];

    for (const s of students) {
      try {
        const { student_id, subsidi } = s;

        if (!student_id) continue;

        // Check if billing already exists
        const [existing] = await db.query(
          'SELECT id FROM billing_payment WHERE student_id = ? AND bulan = ?',
          [student_id, bulan]
        );

        if (existing) {
          details.push({
            student_id: student_id,
            bulan: bulan,
            status: 'skipped',
            message: 'Billing sudah ada'
          });
          continue;
        }

        // Get SPP, Transportasi, and Subsidi from students table
        const [student] = await db.query(
          'SELECT iuran_bulanan, ransportasi, subsidi, va_number FROM students WHERE id = ?',
          [student_id]
        );

        if (!student) {
          details.push({
            student_id: student_id,
            bulan: bulan,
            status: 'error',
            message: 'Siswa tidak ditemukan'
          });
          continue;
        }

        const spp = parseFloat(student.iuran_bulanan) || 0;
        const transport = parseFloat(student.ransportasi) || 0;
        const subsidiAmount = parseFloat(student.subsidi) || 0;

        // Get biaya admin VA dari global payment_admin_settings (berlaku untuk semua)
        let biayaAdminVa = 0;
        if (student.va_number) {
          const psResult = await db.query(
            'SELECT biaya_admin_va FROM payment_admin_settings WHERE subject_type = ? AND subject_id = ?',
            ['global', 0]
          );
          const ps = Array.isArray(psResult) ? psResult[0] : psResult;
          if (ps) {
            biayaAdminVa = parseFloat(ps.biaya_admin_va) || 0;
          }
        }

        const keterangan = Math.max(0, spp + transport - subsidiAmount);

        await db.query(
          `INSERT INTO billing_payment (student_id, bulan, spp_bulanan, ransportasi, subsidi, biaya_admin_va, keterangan_spp, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'belum')`,
          [student_id, bulan, spp, transport, subsidiAmount, biayaAdminVa, keterangan]
        );

        await billing.recalcStudent(student_id);
        created++;
        details.push({
          student_id: student_id,
          bulan: bulan,
          spp_bulanan: spp,
          ransportasi: transport,
          subsidi: subsidiAmount,
          biaya_admin_va: biayaAdminVa,
          keterangan_spp: keterangan,
          status: 'created'
        });
        details.push({
          student_id: student_id,
          bulan: bulan,
          spp_bulanan: spp,
          ransportasi: transport,
          subsidi: subsidiAmount,
          status: 'created'
        });
      } catch (err) {
        details.push({
          student_id: s.student_id,
          bulan: bulan,
          status: 'error',
          error: err.message
        });
      }
    }

    res.json({
      success: true,
      message: `${created} billing baru berhasil dibuat`,
      created: created,
      details: details
    });
  } catch (error) {
    console.error('Create batch billing error:', error);
    res.status(500).json({ success: false, message: 'Gagal buat batch billing' });
  }
});

// POST /api/treasurer/bendahara/billing/reset - Reset selected billings (delete only if not paid)
router.post('/treasurer/bendahara/billing/reset', authenticateBendahara, async (req, res) => {
  try {
    const { billing_ids } = req.body;
    if (!Array.isArray(billing_ids) || billing_ids.length === 0) {
      return res.status(400).json({ success: false, message: 'billing_ids wajib diisi' });
    }

    const placeholders = billing_ids.map(() => '?').join(',');
    const targetBillings = await db.query(
      `SELECT id, student_id, bulan, status, spp_bulanan, keterangan_spp FROM billing_payment WHERE id IN (${placeholders})`,
      billing_ids
    );

    if (!targetBillings || targetBillings.length === 0) {
      return res.status(404).json({ success: false, message: 'Billing tidak ditemukan' });
    }

    let deleted = 0, skipped = 0;
    const deletedIds = [];
    const skippedDetails = [];

    for (const b of targetBillings) {
      if (b.status === 'lunas') {
        skipped++;
        skippedDetails.push({ billing_id: b.id, reason: 'sudah lunas' });
        continue;
      }
      try {
        await db.query('DELETE FROM billing_payment WHERE id = ?', [b.id]);
        if (b.student_id) {
          await billing.recalcStudent(b.student_id);
        }
        deleted++;
        deletedIds.push(b.id);
      } catch (err) {
        skippedDetails.push({ billing_id: b.id, reason: err.message });
      }
    }

    res.json({
      success: true,
      message: `Berhasil reset ${deleted} billing. ${skipped} dilewati (sudah lunas).`,
      deleted,
      skipped,
      deleted_ids: deletedIds,
      skipped_details: skippedDetails
    });
  } catch (error) {
    console.error('Reset billing error:', error);
    res.status(500).json({ success: false, message: 'Gagal reset billing' });
  }
});

// POST /api/treasurer/bendahara/billing/reset-all - Reset all billings for a month (optionally filtered by tenant)
router.post('/treasurer/bendahara/billing/reset-all', authenticateBendahara, async (req, res) => {
  try {
    const { tenant_id, bulan } = req.body;
    if (!bulan || !/^\d{4}-\d{2}$/.test(bulan)) {
      return res.status(400).json({ success: false, message: 'Format bulan tidak benar (YYYY-MM)' });
    }

    let query = `SELECT bp.id, bp.student_id, bp.status, s.tenant_id FROM billing_payment bp JOIN students s ON bp.student_id = s.id WHERE bp.bulan = ?`;
    const params = [bulan];
    if (tenant_id) {
      query += ' AND s.tenant_id = ?';
      params.push(tenant_id);
    }
    const targetBillings = await db.query(query, params);

    if (!targetBillings || targetBillings.length === 0) {
      return res.json({ success: true, message: 'Tidak ada billing untuk direset', deleted: 0, skipped: 0 });
    }

    let deleted = 0, skipped = 0;
    const affectedStudents = new Set();

    for (const b of targetBillings) {
      if (b.status === 'lunas') {
        skipped++;
        continue;
      }
      try {
        await db.query('DELETE FROM billing_payment WHERE id = ?', [b.id]);
        if (b.student_id) affectedStudents.add(b.student_id);
        deleted++;
      } catch (err) {
        skipped++;
      }
    }

    for (const studentId of affectedStudents) {
      try {
        await billing.recalcStudent(studentId);
      } catch (e) {
        // continue
      }
    }

    res.json({
      success: true,
      message: `Reset selesai: ${deleted} billing dihapus, ${skipped} dilewati (sudah lunas).`,
      deleted,
      skipped,
      total: targetBillings.length
    });
  } catch (error) {
    console.error('Reset all billing error:', error);
    res.status(500).json({ success: false, message: 'Gagal reset semua billing' });
  }
});

// POST /api/treasurer/bendahara/billing/lunasi - Tandai billing lunas (tunai/transfer ke rekening pusat)
router.post('/treasurer/bendahara/billing/lunasi', authenticateBendahara, async (req, res) => {
  try {
    await billing.ensureBillingTables();
    const { billing_ids, metode_pembayaran, tanggal_bayar, dibayar_oleh, catatan_pelunasan } = req.body;

    if (!Array.isArray(billing_ids) || billing_ids.length === 0) {
      return res.status(400).json({ success: false, message: 'billing_ids wajib diisi' });
    }
    if (!metode_pembayaran || !['tunai', 'transfer_pusat'].includes(metode_pembayaran)) {
      return res.status(400).json({ success: false, message: 'metode_pembayaran harus tunai atau transfer_pusat' });
    }
    if (!tanggal_bayar) {
      return res.status(400).json({ success: false, message: 'tanggal_bayar wajib diisi' });
    }

    const placeholders = billing_ids.map(() => '?').join(',');
    const targetBillings = await db.query(
      `SELECT id, student_id, status FROM billing_payment WHERE id IN (${placeholders})`,
      billing_ids
    );

    if (!targetBillings || targetBillings.length === 0) {
      return res.status(404).json({ success: false, message: 'Billing tidak ditemukan' });
    }

    let lunas = 0, dilewati = 0;
    const affectedStudents = new Set();
    const skippedDetails = [];

    for (const b of targetBillings) {
      if (b.status === 'lunas') {
        dilewati++;
        skippedDetails.push({ billing_id: b.id, reason: 'sudah lunas' });
        continue;
      }
      try {
        // Ambil data billing lengkap untuk hitung total
        const detailResult = await db.query(
          `SELECT student_id, tenant_id, bulan, COALESCE(spp_bulanan, 0) as spp, 
           COALESCE(ransportasi, 0) as transport, COALESCE(subsidi, 0) as subsidi, 
           COALESCE(biaya_admin_va, 0) as admin_va
           FROM billing_payment WHERE id = ?`,
          [b.id]
        );
        const detail = Array.isArray(detailResult) ? detailResult[0] : detailResult;

        const totalBayar = detail
          ? (parseFloat(detail.spp) + parseFloat(detail.transport) - parseFloat(detail.subsidi) + parseFloat(detail.admin_va))
          : 0;

        // Insert record ke incoming_payments supaya recalcStudent bisa mendeteksi pembayaran
        if (detail && detail.student_id) {
          try {
            await db.query(
              `INSERT INTO incoming_payments 
               (matched_student_id, periode, total_amount, channel, status, remarks, created_at) 
               VALUES (?, ?, ?, ?, 'Success', ?, NOW())`,
              [
                detail.student_id,
                detail.bulan,
                totalBayar,
                metode_pembayaran === 'tunai' ? 'Tunai' : 'Transfer Bank',
                `Pelunasan manual via bendahara - ${dibayar_oleh || '-'} ${catatan_pelunasan ? '(' + catatan_pelunasan + ')' : ''}`
              ]
            );
          } catch (e) {
            // Tabel incoming_payments mungkin tidak ada, lanjut tanpa error
            console.warn('[LUNASI] Gagal insert incoming_payments:', e.message);
          }
        }

        // Set transaksi = total tagihan supaya konsisten
        await db.query(
          `UPDATE billing_payment 
           SET status = 'lunas', 
               metode_pembayaran = ?, 
               tanggal_bayar = ?, 
               dibayar_oleh = ?, 
               catatan_pelunasan = ?,
               transaksi = ?,
               keterangan_spp = 0
           WHERE id = ?`,
          [metode_pembayaran, tanggal_bayar, dibayar_oleh || null, catatan_pelunasan || null, totalBayar, b.id]
        );
        if (b.student_id) affectedStudents.add(b.student_id);
        lunas++;
      } catch (err) {
        dilewati++;
        skippedDetails.push({ billing_id: b.id, reason: err.message });
      }
    }

    // Recalculate saldo siswa
    for (const studentId of affectedStudents) {
      try {
        await billing.recalcStudent(studentId);
      } catch (e) {
        // continue
      }
    }

    res.json({
      success: true,
      message: `Berhasil melunaskan ${lunas} billing. ${dilewati} dilewati (sudah lunas).`,
      lunas,
      dilewati,
      skipped_details: skippedDetails
    });
  } catch (error) {
    console.error('Lunasi billing error:', error);
    res.status(500).json({ success: false, message: 'Gagal melunaskan billing' });
  }
});

// GET /api/treasurer/bendahara/billing/invoice/:billing_id - Generate invoice/kwitansi as IMAGE (SVG)
router.get('/treasurer/bendahara/billing/invoice/:billing_id', authenticateBendahara, async (req, res) => {
  try {
    const { billing_id } = req.params;
    const { download } = req.query;

    // Get billing detail with student & school info
    const [billing] = await db.query(
      `SELECT bp.*, s.nama_siswa, s.nis, s.nisn, s.va_number, tn.nama_sekolah, tn.nomor_rekening, tn.nama_bank, tn.atas_nama_rekening
       FROM billing_payment bp
       JOIN students s ON bp.student_id = s.id
       JOIN tenants tn ON bp.tenant_id = tn.tenant_id
       WHERE bp.id = ?`,
      [billing_id]
    );

    if (!billing) {
      return res.status(404).json({ success: false, message: 'Billing tidak ditemukan' });
    }

    const spp = parseFloat(billing.spp_bulanan) || 0;
    const transport = parseFloat(billing.ransportasi) || 0;
    const subsidi = parseFloat(billing.subsidi) || 0;
    const adminVa = parseFloat(billing.biaya_admin_va) || 0;
    const total = spp + transport - subsidi + adminVa;
    const fmt = n => n.toLocaleString('id-ID');
    const metode = billing.metode_pembayaran === 'tunai' ? 'Tunai' : 'Transfer Bank';
    const tanggal = new Date(billing.tanggal_bayar).toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric' });
    const nomorKwitansi = `KWT-${String(billing_id).padStart(6, '0')}`;

    // SVG content (crisp, works in browser, easy to share)
    const svg = `
<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1000" viewBox="0 0 800 1000">
  <defs>
    <style>
      .title { font: bold 28px Arial; fill: #066e3a; text-anchor: middle; }
      .subtitle { font: 14px Arial; fill: #374151; text-anchor: middle; }
      .label { font: bold 13px Arial; fill: #1f2937; }
      .value { font: 13px Arial; fill: #374151; }
      .section { font: bold 14px Arial; fill: #066e3a; }
      .total { font: bold 18px Arial; fill: #066e3a; }
      .footer { font: 11px Arial; fill: #9ca3af; text-anchor: middle; }
      .line { stroke: #d1d5db; stroke-width: 1; }
      .thick { stroke: #066e3a; stroke-width: 2; }
      .watermark { font: bold 40px Arial; fill: #066e3a; opacity: 0.05; text-anchor: middle; }
    </style>
  </defs>
  
  <!-- Watermark -->
  <text x="400" y="520" class="watermark">LUNAS</text>
  
  <!-- Header -->
  <text x="400" y="60" class="title">KWITANSI PEMBAYARAN SPP</text>
  <text x="400" y="90" class="subtitle">Yayasan Pendidikan Islam Lutim (YPWI Lutim)</text>
  <text x="400" y="110" class="subtitle">${billing.nama_sekolah}</text>
  
  <!-- Divider -->
  <line x1="50" y1="125" x2="750" y2="125" class="thick"/>
  
  <!-- Kwitansi Info -->
  <text x="50" y="150" class="label">Nomor Kwitansi:</text>
  <text x="300" y="150" class="value">${nomorKwitansi}</text>
  <text x="50" y="175" class="label">Tanggal:</text>
  <text x="300" y="175" class="value">${tanggal}</text>
  
  <!-- Divider -->
  <line x1="50" y1="200" x2="750" y2="200" class="line"/>
  
  <!-- Siswa Info -->
  <text x="50" y="230" class="section">Data Siswa</text>
  <text x="50" y="260" class="label">Nama Siswa:</text>
  <text x="300" y="260" class="value">${billing.nama_siswa}</text>
  <text x="50" y="285" class="label">NIS / NISN:</text>
  <text x="300" y="285" class="value">${billing.nis} / ${billing.nisn}</text>
  <text x="50" y="310" class="label">Sekolah:</text>
  <text x="300" y="310" class="value">${billing.nama_sekolah}</text>
  
  <!-- Divider -->
  <line x1="50" y1="330" x2="750" y2="330" class="line"/>
  
  <!-- Rincian -->
  <text x="50" y="360" class="section">Rincian Pembayaran</text>
  
  <!-- Table Header -->
  <text x="60" y="390" class="label">Uraian</text>
  <text x="450" y="390" class="label">Jumlah</text>
  <text x="600" y="390" class="label">Harga (Rp)</text>
  <text x="720" y="390" class="label">Subtotal (Rp)</text>
  <line x1="50" y1="400" x2="750" y2="400" class="thick"/>
  
  <!-- Rows -->
  <text x="60" y="430" class="value">SPP Bulanan</text>
  <text x="450" y="430" class="value">1</text>
  <text x="600" y="430" class="value" text-anchor="end">${fmt(spp)}</text>
  <text x="720" y="430" class="value" text-anchor="end">${fmt(spp)}</text>
  
  ${transport > 0 ? `
  <text x="60" y="460" class="value">Transportasi</text>
  <text x="450" y="460" class="value">1</text>
  <text x="600" y="460" class="value" text-anchor="end">${fmt(transport)}</text>
  <text x="720" y="460" class="value" text-anchor="end">${fmt(transport)}</text>
  ` : ''}
  
  ${subsidi > 0 ? `
  <text x="60" y="490" class="value" fill="#dc2626">Subsidi</text>
  <text x="450" y="490" class="value" fill="#dc2626">1</text>
  <text x="600" y="490" class="value" text-anchor="end" fill="#dc2626">-${fmt(subsidi)}</text>
  <text x="720" y="490" class="value" text-anchor="end" fill="#dc2626">-${fmt(subsidi)}</text>
  ` : ''}
  
  ${adminVa > 0 ? `
  <text x="60" y="520" class="value">Biaya Admin VA BSI</text>
  <text x="450" y="520" class="value">1</text>
  <text x="600" y="520" class="value" text-anchor="end">${fmt(adminVa)}</text>
  <text x="720" y="520" class="value" text-anchor="end">${fmt(adminVa)}</text>
  ` : ''}
  
  <line x1="50" y1="540" x2="750" y2="540" class="thick"/>
  
  <!-- Total -->
  <text x="60" y="570" class="total">TOTAL</text>
  <text x="720" y="570" class="total" text-anchor="end">Rp ${fmt(total)}</text>
  
  <!-- Divider -->
  <line x1="50" y1="590" x2="750" y2="590" class="thick"/>
  
  <!-- Info Pembayaran -->
  <text x="50" y="620" class="section">Informasi Pembayaran</text>
  <text x="50" y="650" class="label">Metode:</text>
  <text x="300" y="650" class="value">${metode}</text>
  <text x="50" y="675" class="label">Dibayar oleh:</text>
  <text x="300" y="675" class="value">${billing.dibayar_oleh || '-'}</text>
  <text x="50" y="700" class="label">Catatan:</text>
  <text x="300" y="700" class="value">${billing.catatan_pelunasan || '-'}</text>
  <text x="50" y="725" class="label">No. VA / Rekening:</text>
  <text x="300" y="725" class="value">${billing.va_number || billing.nomor_rekening || '-'}</text>
  <text x="50" y="750" class="label">Bank:</text>
  <text x="300" y="750" class="value">${billing.nama_bank || 'BSI'}</text>
  
  <!-- Divider -->
  <line x1="50" y1="775" x2="750" y2="775" class="thick"/>
  
  <!-- Footer -->
  <text x="400" y="810" class="footer">Terima kasih atas pembayarannya.</text>
  <text x="400" y="830" class="footer">Kwitansi ini sah tanpa tanda tangan (dicetak secara otomatis).</text>
  <text x="400" y="860" class="footer">Dicetak pada: ${new Date().toLocaleString('id-ID')}</text>
</svg>
    `.trim();

    res.setHeader('Content-Type', 'image/svg+xml');
    res.setHeader('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename="kwitansi_${billing.nama_siswa.replace(/\s+/g, '_')}_${billing.bulan}.svg"`);
    res.send(svg);
  } catch (error) {
    console.error('Generate invoice image error:', error);
    res.status(500).json({ success: false, message: 'Gagal generate kwitansi image' });
  }
});
// GET /api/treasurer/bendahara/billing/invoice-data/:billing_id - Get invoice data for WhatsApp sharing
router.get('/treasurer/bendahara/billing/invoice-data/:billing_id', authenticateBendahara, async (req, res) => {
  try {
    const { billing_id } = req.params;

    const [billing] = await db.query(
      `SELECT bp.*, s.nama_siswa, s.nis, s.nisn, tn.nama_sekolah
       FROM billing_payment bp
       JOIN students s ON bp.student_id = s.id
       JOIN tenants tn ON bp.tenant_id = tn.tenant_id
       WHERE bp.id = ?`,
      [billing_id]
    );

    if (!billing) {
      return res.status(404).json({ success: false, message: 'Billing tidak ditemukan' });
    }

    const spp = parseFloat(billing.spp_bulanan) || 0;
    const transport = parseFloat(billing.ransportasi) || 0;
    const subsidi = parseFloat(billing.subsidi) || 0;
    const adminVa = parseFloat(billing.biaya_admin_va) || 0;
    const total = spp + transport - subsidi + adminVa;

    res.json({
      success: true,
      data: {
        billing_id: billing.id,
        nomor_kwitansi: `KWT-${String(billing_id).padStart(6, '0')}`,
        nama_siswa: billing.nama_siswa,
        nis: billing.nis,
        nisn: billing.nisn,
        nama_sekolah: billing.nama_sekolah,
        bulan: billing.bulan,
        tanggal_bayar: billing.tanggal_bayar,
        metode_pembayaran: billing.metode_pembayaran === 'tunai' ? 'Tunai' : 'Transfer Bank',
        dibayar_oleh: billing.dibayar_oleh || '-',
        catatan: billing.catatan_pelunasan || '-',
        spp,
        transport,
        subsidi,
        admin_va: adminVa,
        total,
        va_number: billing.va_number,
        nama_bank: billing.nama_bank || 'BSI',
      }
    });
  } catch (error) {
    console.error('Get invoice data error:', error);
    res.status(500).json({ success: false, message: 'Gagal ambil data kwitansi' });
  }
});

// POST /api/treasurer/bendahara/billing/lunasi-bulk
// Lunaskan banyak siswa untuk banyak bulan sekaligus (by tenant_id + bulan range + filter)
// Body: { tenant_id?, bulan_from, bulan_to, student_ids?, all_students?, metode_pembayaran, tanggal_bayar, dibayar_oleh?, catatan_pelunasan? }
router.post('/treasurer/bendahara/billing/lunasi-bulk', authenticateBendahara, async (req, res) => {
  try {
    await billing.ensureBillingTables();
    const {
      tenant_id,
      bulan_from,
      bulan_to,
      student_ids,
      all_students,
      metode_pembayaran,
      tanggal_bayar,
      dibayar_oleh,
      catatan_pelunasan
    } = req.body;

    // Validasi
    if (!bulan_from || !/^\d{4}-\d{2}$/.test(bulan_from)) {
      return res.status(400).json({ success: false, message: 'bulan_from wajib (YYYY-MM)' });
    }
    if (!bulan_to || !/^\d{4}-\d{2}$/.test(bulan_to)) {
      return res.status(400).json({ success: false, message: 'bulan_to wajib (YYYY-MM)' });
    }
    if (bulan_from > bulan_to) {
      return res.status(400).json({ success: false, message: 'bulan_from harus <= bulan_to' });
    }
    if (!metode_pembayaran || !['tunai', 'transfer_pusat'].includes(metode_pembayaran)) {
      return res.status(400).json({ success: false, message: 'metode_pembayaran harus tunai atau transfer_pusat' });
    }
    if (!tanggal_bayar) {
      return res.status(400).json({ success: false, message: 'tanggal_bayar wajib diisi' });
    }
    if (!all_students && (!Array.isArray(student_ids) || student_ids.length === 0)) {
      return res.status(400).json({ success: false, message: 'student_ids wajib (atau set all_students=true)' });
    }

    // Generate list bulan dari from sampai to
    const bulanList = [];
    const [yearFrom, monthFrom] = bulan_from.split('-').map(Number);
    const [yearTo, monthTo] = bulan_to.split('-').map(Number);
    let y = yearFrom, m = monthFrom;
    while (y < yearTo || (y === yearTo && m <= monthTo)) {
      bulanList.push(`${y}-${String(m).padStart(2, '0')}`);
      m++;
      if (m > 12) { m = 1; y++; }
    }

    // Bangun query untuk ambil billing yang akan dilunasi
    let billingQuery = `
      SELECT bp.id, bp.student_id, bp.bulan, bp.status,
        COALESCE(bp.spp_bulanan, 0) as spp,
        COALESCE(bp.ransportasi, 0) as transport,
        COALESCE(bp.subsidi, 0) as subsidi,
        COALESCE(bp.biaya_admin_va, 0) as admin_va
      FROM billing_payment bp
      JOIN students s ON bp.student_id = s.id
      WHERE bp.bulan IN (${bulanList.map(() => '?').join(',')})
        AND (s.status = 'active' OR s.status = 'aktif' OR s.status IS NULL)
        AND COALESCE(s.iuran_bulanan, 0) > 0
    `;
    const params = [...bulanList];

    if (tenant_id) {
      billingQuery += ' AND s.tenant_id = ?';
      params.push(tenant_id);
    }
    if (!all_students) {
      billingQuery += ` AND bp.student_id IN (${student_ids.map(() => '?').join(',')})`;
      params.push(...student_ids);
    }
    billingQuery += ' ORDER BY bp.bulan ASC, bp.student_id ASC';

    const targetBillings = await db.query(billingQuery, params);

    if (!targetBillings || targetBillings.length === 0) {
      return res.json({
        success: true,
        message: 'Tidak ada billing ditemukan untuk dilunasi',
        lunas: 0,
        dilewati: 0,
        inserted_payments: 0,
        total: 0,
        details: []
      });
    }

    let lunas = 0, dilewati = 0, insertedPayments = 0;
    const details = [];
    const affectedStudents = new Set();

    for (const b of targetBillings) {
      if (b.status === 'lunas') {
        dilewati++;
        details.push({ billing_id: b.id, student_id: b.student_id, bulan: b.bulan, status: 'skipped', reason: 'sudah lunas' });
        continue;
      }

      try {
        const spp = parseFloat(b.spp) || 0;
        const transport = parseFloat(b.transport) || 0;
        const subsidi = parseFloat(b.subsidi) || 0;
        const adminVa = parseFloat(b.admin_va) || 0;
        const totalBayar = spp + transport - subsidi + adminVa;

        // Insert record ke incoming_payments
        try {
          const stuResult = await db.query('SELECT tenant_id FROM students WHERE id = ?', [b.student_id]);
          const stu = Array.isArray(stuResult) ? stuResult[0] : stuResult;
          const studentTenantId = stu?.tenant_id || null;

          await db.query(
            `INSERT INTO incoming_payments 
             (matched_student_id, periode, total_amount, channel, status, remarks, created_at) 
             VALUES (?, ?, ?, ?, 'Success', ?, NOW())`,
            [
              b.student_id,
              b.bulan,
              totalBayar,
              metode_pembayaran === 'tunai' ? 'Tunai' : 'Transfer Bank',
              `Bulk pelunasan manual - ${dibayar_oleh || 'bendahara'} ${catatan_pelunasan ? '(' + catatan_pelunasan + ')' : ''}`
            ]
          );
          insertedPayments++;
        } catch (e) {
          console.warn('[LUNASI-BULK] Gagal insert incoming_payments:', e.message);
        }

        // Update billing_payment
        await db.query(
          `UPDATE billing_payment 
           SET status = 'lunas', 
               metode_pembayaran = ?, 
               tanggal_bayar = ?, 
               dibayar_oleh = ?, 
               catatan_pelunasan = ?,
               transaksi = ?,
               keterangan_spp = 0
           WHERE id = ?`,
          [metode_pembayaran, tanggal_bayar, dibayar_oleh || null, catatan_pelunasan || null, totalBayar, b.id]
        );

        if (b.student_id) affectedStudents.add(b.student_id);
        lunas++;
        details.push({
          billing_id: b.id,
          student_id: b.student_id,
          bulan: b.bulan,
          total: totalBayar,
          status: 'lunas'
        });
      } catch (err) {
        dilewati++;
        details.push({ billing_id: b.id, student_id: b.student_id, bulan: b.bulan, status: 'error', reason: err.message });
      }
    }

    // Recalculate saldo untuk siswa yang affected
    for (const studentId of affectedStudents) {
      try {
        await billing.recalcStudent(studentId);
      } catch (e) {
        console.warn('[LUNASI-BULK] Gagal recalc student:', studentId, e.message);
      }
    }

    res.json({
      success: true,
      message: `Berhasil melunaskan ${lunas} billing untuk ${affectedStudents.size} siswa (${bulanList.length} bulan). ${dilewati} dilewati (sudah lunas).`,
      lunas,
      dilewati,
      inserted_payments: insertedPayments,
      total: targetBillings.length,
      siswa_affected: affectedStudents.size,
      bulan_range: { from: bulan_from, to: bulan_to, count: bulanList.length },
      details: details.slice(0, 50) // Limit details untuk response
    });
  } catch (error) {
    console.error('Lunasi bulk billing error:', error);
    res.status(500).json({ success: false, message: 'Gagal melunaskan billing massal' });
  }
});

// POST /api/treasurer/bendahara/billing/preview-lunasi-bulk - Preview billing yang akan dilunasi (tanpa eksekusi)
router.post('/treasurer/bendahara/billing/preview-lunasi-bulk', authenticateBendahara, async (req, res) => {
  try {
    const { tenant_id, bulan_from, bulan_to, student_ids, all_students } = req.body;

    if (!bulan_from || !/^\d{4}-\d{2}$/.test(bulan_from)) {
      return res.status(400).json({ success: false, message: 'bulan_from wajib (YYYY-MM)' });
    }
    if (!bulan_to || !/^\d{4}-\d{2}$/.test(bulan_to)) {
      return res.status(400).json({ success: false, message: 'bulan_to wajib (YYYY-MM)' });
    }
    if (bulan_from > bulan_to) {
      return res.status(400).json({ success: false, message: 'bulan_from harus <= bulan_to' });
    }
    if (!all_students && (!Array.isArray(student_ids) || student_ids.length === 0)) {
      return res.status(400).json({ success: false, message: 'student_ids wajib (atau set all_students=true)' });
    }

    // Generate list bulan
    const bulanList = [];
    const [yearFrom, monthFrom] = bulan_from.split('-').map(Number);
    const [yearTo, monthTo] = bulan_to.split('-').map(Number);
    let y = yearFrom, m = monthFrom;
    while (y < yearTo || (y === yearTo && m <= monthTo)) {
      bulanList.push(`${y}-${String(m).padStart(2, '0')}`);
      m++;
      if (m > 12) { m = 1; y++; }
    }

    let query = `
      SELECT bp.id, bp.student_id, bp.bulan, bp.status,
        COALESCE(bp.spp_bulanan, 0) as spp,
        COALESCE(bp.ransportasi, 0) as transport,
        COALESCE(bp.subsidi, 0) as subsidi,
        COALESCE(bp.biaya_admin_va, 0) as admin_va
      FROM billing_payment bp
      JOIN students s ON bp.student_id = s.id
      WHERE bp.bulan IN (${bulanList.map(() => '?').join(',')})
        AND (s.status = 'active' OR s.status = 'aktif' OR s.status IS NULL)
        AND COALESCE(s.iuran_bulanan, 0) > 0
    `;
    const params = [...bulanList];
    if (tenant_id) {
      query += ' AND s.tenant_id = ?';
      params.push(tenant_id);
    }
    if (!all_students) {
      query += ` AND bp.student_id IN (${student_ids.map(() => '?').join(',')})`;
      params.push(...student_ids);
    }

    const billings = await db.query(query, params);
    const arr = Array.isArray(billings) ? billings : [];

    const unpaid = arr.filter(b => b.status !== 'lunas');
    const skipped = arr.filter(b => b.status === 'lunas');
    const totalAmount = unpaid.reduce((sum, b) => {
      return sum + (parseFloat(b.spp) || 0) + (parseFloat(b.transport) || 0) - (parseFloat(b.subsidi) || 0) + (parseFloat(b.admin_va) || 0);
    }, 0);
    const studentSet = new Set(unpaid.map(b => b.student_id));

    let tenantName = null;
    if (tenant_id) {
      const tResult = await db.query('SELECT nama_sekolah FROM tenants WHERE tenant_id = ?', [tenant_id]);
      const t = Array.isArray(tResult) ? tResult[0] : tResult;
      tenantName = t?.nama_sekolah || null;
    }

    res.json({
      success: true,
      data: {
        unpaid_count: unpaid.length,
        skipped_count: skipped.length,
        student_count: studentSet.size,
        month_count: bulanList.length,
        total_amount: totalAmount,
        tenant: tenantName
      }
    });
  } catch (error) {
    console.error('Preview lunasi bulk error:', error);
    res.status(500).json({ success: false, message: 'Gagal preview' });
  }
});

// GET /api/treasurer/public/students-by-tenant - List siswa aktif by tenant (untuk bulk lunas selection)
router.get('/treasurer/public/students-by-tenant', async (req, res) => {
  try {
    const { tenant_id, with_tunggakan } = req.query;
    let query = `
      SELECT s.id, s.nama_siswa, s.nisn, s.tenant_id, COALESCE(ss.saldo, 0) as saldo
      FROM students s
      LEFT JOIN saldo_siswa ss ON ss.student_id = s.id
      WHERE (s.status = 'active' OR s.status = 'aktif' OR s.status IS NULL)
        AND s.status != 'alumni'
        AND COALESCE(s.iuran_bulanan, 0) > 0
    `;
    const params = [];
    if (tenant_id) {
      query += ' AND s.tenant_id = ?';
      params.push(tenant_id);
    }
    query += ' ORDER BY s.nama_siswa ASC LIMIT 1000';
    const rows = await db.query(query, params);
    
    // If with_tunggakan=1, only return students with saldo < 0 (has tunggakan)
    let data = Array.isArray(rows) ? rows : [];
    if (with_tunggakan === '1') {
      data = data.filter(s => (parseFloat(s.saldo) || 0) < 0);
    }
    res.json({ success: true, data });
  } catch (error) {
    console.error('Students by tenant error:', error);
    res.status(500).json({ success: false, message: 'Gagal mengambil siswa' });
  }
});

// POST /api/treasurer/bendahara/billing/batal-lunas - Batalkan pelunasan manual (unmark lunas)
// Body: { billing_ids: [], alasan?: string }
router.post('/treasurer/bendahara/billing/batal-lunas', authenticateBendahara, async (req, res) => {
  try {
    await billing.ensureBillingTables();
    const { billing_ids, alasan } = req.body;

    if (!Array.isArray(billing_ids) || billing_ids.length === 0) {
      return res.status(400).json({ success: false, message: 'billing_ids wajib diisi' });
    }

    const placeholders = billing_ids.map(() => '?').join(',');
    const targetBillings = await db.query(
      `SELECT id, student_id, status, bulan FROM billing_payment WHERE id IN (${placeholders})`,
      billing_ids
    );

    if (!targetBillings || targetBillings.length === 0) {
      return res.status(404).json({ success: false, message: 'Billing tidak ditemukan' });
    }

    let dibatalkan = 0, dilewati = 0;
    const affectedStudents = new Set();
    const skippedDetails = [];
    const deletedPayments = [];

    for (const b of targetBillings) {
      if (b.status !== 'lunas') {
        dilewati++;
        skippedDetails.push({ billing_id: b.id, reason: 'tidak berstatus lunas' });
        continue;
      }
      try {
        // Hapus record incoming_payments yang terkait (yang dibuat saat pelunasan manual)
        try {
          const delResult = await db.query(
            `DELETE FROM incoming_payments 
             WHERE matched_student_id = ? AND periode = ? AND channel IN ('Tunai', 'Transfer Bank') AND (remarks LIKE '%Pelunasan manual%' OR remarks LIKE '%Pembayaran manual%')
             ORDER BY created_at DESC LIMIT 1`,
            [b.student_id, b.bulan]
          );
          if (delResult && delResult.affectedRows > 0) {
            deletedPayments.push({ student_id: b.student_id, bulan: b.bulan });
          }
        } catch (e) {
          console.warn('[BATAL-LUNAS] Gagal hapus incoming_payments:', e.message);
        }

        // Reset status billing_payment ke 'belum' dan hapus data pelunasan
        await db.query(
          `UPDATE billing_payment 
           SET status = 'belum', 
               metode_pembayaran = NULL, 
               tanggal_bayar = NULL, 
               dibayar_oleh = NULL, 
               catatan_pelunasan = ?,
               transaksi = 0,
               keterangan_spp = COALESCE(spp_bulanan, 0) + COALESCE(ransportasi, 0) - COALESCE(subsidi, 0) + COALESCE(biaya_admin_va, 0)
           WHERE id = ?`,
          [alasan ? `BATAL: ${alasan}` : null, b.id]
        );
        if (b.student_id) affectedStudents.add(b.student_id);
        dibatalkan++;
      } catch (err) {
        dilewati++;
        skippedDetails.push({ billing_id: b.id, reason: err.message });
      }
    }

    // Recalculate saldo siswa
    for (const studentId of affectedStudents) {
      try {
        await billing.recalcStudent(studentId);
      } catch (e) {
        console.warn('[BATAL-LUNAS] Gagal recalc student:', studentId, e.message);
      }
    }

    res.json({
      success: true,
      message: `Berhasil membatalkan ${dibatalkan} pelunasan. ${dilewati} dilewati.${deletedPayments.length > 0 ? ` ${deletedPayments.length} record incoming_payments dihapus.` : ''}`,
      dibatalkan,
      dilewati,
      deleted_payments: deletedPayments.length,
      siswa_affected: affectedStudents.size,
      skipped_details: skippedDetails
    });
  } catch (error) {
    console.error('Batal lunas error:', error);
    res.status(500).json({ success: false, message: 'Gagal membatalkan pelunasan' });
  }
});

// POST /api/treasurer/bendahara/billing/preview-batal-lunas-bulk - Preview billing yang akan diurungkan
// Body: { tenant_id?, bulan_from, bulan_to, student_ids?, all_students?, kelas? }
router.post('/treasurer/bendahara/billing/preview-batal-lunas-bulk', authenticateBendahara, async (req, res) => {
  try {
    await billing.ensureBillingTables();
    const { tenant_id, bulan_from, bulan_to, student_ids, all_students } = req.body;

    if (!bulan_from || !bulan_to) {
      return res.status(400).json({ success: false, message: 'bulan_from dan bulan_to wajib diisi' });
    }

    const conditions = ["bp.status = 'lunas'"];
    const params = [];

    conditions.push('bp.bulan >= ?');
    params.push(bulan_from);
    conditions.push('bp.bulan <= ?');
    params.push(bulan_to);

    if (tenant_id) {
      conditions.push('s.tenant_id = ?');
      params.push(tenant_id);
    }

    if (Array.isArray(student_ids) && student_ids.length > 0) {
      const ph = student_ids.map(() => '?').join(',');
      conditions.push(`bp.student_id IN (${ph})`);
      params.push(...student_ids);
    }

    const where = conditions.join(' AND ');

    const rows = await db.query(
      `SELECT bp.id, bp.student_id, s.nama_siswa, bp.bulan,
              bp.spp_bulanan, bp.ransportasi, bp.subsidi, bp.biaya_admin_va,
              bp.metode_pembayaran, bp.tanggal_bayar, bp.dibayar_oleh,
              bp.keterangan_spp, bp.transaksi
       FROM billing_payment bp
       JOIN students s ON s.id = bp.student_id
       WHERE ${where}
       ORDER BY s.nama_siswa, bp.bulan
       LIMIT 2000`,
      params
    );

    res.json({
      success: true,
      total: (rows || []).length,
      data: rows || []
    });
  } catch (error) {
    console.error('Preview batal-lunas-bulk error:', error);
    res.status(500).json({ success: false, message: 'Gagal memuat preview' });
  }
});

// POST /api/treasurer/bendahara/billing/batal-lunas-bulk - Batalkan pelunasan massal
// Body: { tenant_id?, bulan_from, bulan_to, student_ids?, all_students?, kelas?, alasan? }
router.post('/treasurer/bendahara/billing/batal-lunas-bulk', authenticateBendahara, async (req, res) => {
  try {
    await billing.ensureBillingTables();
    const { tenant_id, bulan_from, bulan_to, student_ids, all_students, alasan } = req.body;

    if (!bulan_from || !bulan_to) {
      return res.status(400).json({ success: false, message: 'bulan_from dan bulan_to wajib diisi' });
    }

    const conditions = ["bp.status = 'lunas'"];
    const params = [];

    conditions.push('bp.bulan >= ?');
    params.push(bulan_from);
    conditions.push('bp.bulan <= ?');
    params.push(bulan_to);

    if (tenant_id) {
      conditions.push('s.tenant_id = ?');
      params.push(tenant_id);
    }

    if (Array.isArray(student_ids) && student_ids.length > 0) {
      const ph = student_ids.map(() => '?').join(',');
      conditions.push(`bp.student_id IN (${ph})`);
      params.push(...student_ids);
    }

    const where = conditions.join(' AND ');

    const targetBillings = await db.query(
      `SELECT bp.id, bp.student_id, bp.bulan
       FROM billing_payment bp
       JOIN students s ON s.id = bp.student_id
       WHERE ${where}`,
      params
    );

    if (!targetBillings || targetBillings.length === 0) {
      return res.json({
        success: true,
        message: 'Tidak ada billing berstatus lunas pada rentang tersebut',
        dibatalkan: 0,
        dilewati: 0,
        siswa_affected: 0,
        deleted_payments: 0
      });
    }

    let dibatalkan = 0, dilewati = 0;
    const affectedStudents = new Set();
    const deletedPayments = [];

    for (const b of targetBillings) {
      try {
        // Hapus incoming_payments terkait (pelunasan manual)
        try {
          const delResult = await db.query(
            `DELETE FROM incoming_payments 
             WHERE matched_student_id = ? AND periode = ? AND channel IN ('Tunai', 'Transfer Bank') AND (remarks LIKE '%Pelunasan manual%' OR remarks LIKE '%Pembayaran manual%')
             ORDER BY created_at DESC LIMIT 1`,
            [b.student_id, b.bulan]
          );
          if (delResult && delResult.affectedRows > 0) {
            deletedPayments.push({ student_id: b.student_id, bulan: b.bulan });
          }
        } catch (e) {
          console.warn('[BATAL-LUNAS-BULK] Gagal hapus incoming_payments:', e.message);
        }

        await db.query(
          `UPDATE billing_payment 
           SET status = 'belum', 
               metode_pembayaran = NULL, 
               tanggal_bayar = NULL, 
               dibayar_oleh = NULL, 
               catatan_pelunasan = ?,
               transaksi = 0,
               keterangan_spp = COALESCE(spp_bulanan, 0) + COALESCE(ransportasi, 0) - COALESCE(subsidi, 0) + COALESCE(biaya_admin_va, 0)
           WHERE id = ?`,
          [alasan ? `BATAL BULK: ${alasan}` : 'BATAL BULK', b.id]
        );
        if (b.student_id) affectedStudents.add(b.student_id);
        dibatalkan++;
      } catch (err) {
        dilewati++;
        console.error('[BATAL-LUNAS-BULK] Skip billing', b.id, err.message);
      }
    }

    for (const studentId of affectedStudents) {
      try {
        await billing.recalcStudent(studentId);
      } catch (e) {
        console.warn('[BATAL-LUNAS-BULK] Gagal recalc student:', studentId, e.message);
      }
    }

    res.json({
      success: true,
      message: `Berhasil membatalkan ${dibatalkan} pelunasan. ${dilewati} dilewati.${deletedPayments.length > 0 ? ` ${deletedPayments.length} incoming_payments dihapus.` : ''}`,
      dibatalkan,
      dilewati,
      siswa_affected: affectedStudents.size,
      deleted_payments: deletedPayments.length,
      periode: { from: bulan_from, to: bulan_to }
    });
  } catch (error) {
    console.error('Batal lunas bulk error:', error);
    res.status(500).json({ success: false, message: 'Gagal membatalkan pelunasan massal' });
  }
});

// POST /api/treasurer/bendahara/billing/pembayaran-manual
// Input pembayaran manual dengan nominal tertentu (untuk cicilan/partial payment / overpayment)
// Body: { student_id, bulan, nominal, metode_pembayaran, tanggal_bayar, dibayar_oleh?, catatan? }
router.post('/treasurer/bendahara/billing/pembayaran-manual', authenticateBendahara, async (req, res) => {
  try {
    await billing.ensureBillingTables();
    const { student_id, bulan, nominal, metode_pembayaran, tanggal_bayar, dibayar_oleh, catatan } = req.body;

    if (!student_id || !bulan) {
      return res.status(400).json({ success: false, message: 'student_id dan bulan wajib' });
    }
    if (nominal === undefined || nominal === null || isNaN(parseFloat(nominal))) {
      return res.status(400).json({ success: false, message: 'nominal wajib diisi dan harus angka' });
    }
    const nominalNum = parseFloat(nominal);
    if (nominalNum <= 0) {
      return res.status(400).json({ success: false, message: 'nominal harus > 0' });
    }
    if (!metode_pembayaran || !['tunai', 'transfer_pusat'].includes(metode_pembayaran)) {
      return res.status(400).json({ success: false, message: 'metode_pembayaran harus tunai atau transfer_pusat' });
    }
    if (!tanggal_bayar) {
      return res.status(400).json({ success: false, message: 'tanggal_bayar wajib diisi' });
    }

    // Ambil billing untuk bulan ini
    const billingResult = await db.query(
      `SELECT id, student_id, bulan, spp_bulanan, ransportasi, subsidi, biaya_admin_va, status, transaksi
       FROM billing_payment WHERE student_id = ? AND bulan = ?`,
      [student_id, bulan]
    );
    const currentBilling = Array.isArray(billingResult) ? billingResult[0] : billingResult;

    if (!currentBilling) {
      return res.status(404).json({ success: false, message: `Billing untuk ${bulan} tidak ditemukan. Generate billing terlebih dahulu.` });
    }

    // Hitung total tagihan
    const spp = parseFloat(currentBilling.spp_bulanan) || 0;
    const transport = parseFloat(currentBilling.ransportasi) || 0;
    const subsidi = parseFloat(currentBilling.subsidi) || 0;
    const adminVa = parseFloat(currentBilling.biaya_admin_va) || 0;
    const totalTagihan = spp + transport - subsidi + adminVa;

    // Existing payment is already in billing_payment.transaksi (includes BSI allocations)
    const existingBayar = parseFloat(currentBilling.transaksi) || 0;

    const totalBayarSetelah = existingBayar + nominalNum;
    const newTransaksi = Math.min(totalBayarSetelah, totalTagihan);
    const keteranganSisa = Math.max(0, totalTagihan - newTransaksi);
    const statusBaru = newTransaksi >= totalTagihan ? 'lunas' : 'belum';

    // Insert incoming_payments (record pembayaran baru)
    try {
      await db.query(
        `INSERT INTO incoming_payments 
         (matched_student_id, periode, total_amount, channel, status, remarks, created_at) 
         VALUES (?, ?, ?, ?, 'Success', ?, NOW())`,
        [
          student_id,
          bulan,
          nominalNum,
          metode_pembayaran === 'tunai' ? 'Tunai' : 'Transfer Bank',
          `Pembayaran manual - ${dibayar_oleh || 'bendahara'} ${catatan ? '(' + catatan + ')' : ''} - ${statusBaru === 'lunas' ? 'LUNAS' : 'SEBAGIAN'}`
        ]
      );
    } catch (e) {
      console.warn('[PEMBAYARAN-MANUAL] Gagal insert incoming_payments:', e.message);
    }

    // Update billing_payment dengan transaksi baru
    await db.query(
      `UPDATE billing_payment 
       SET status = ?, 
           metode_pembayaran = ?,
           tanggal_bayar = ?,
           dibayar_oleh = ?,
           catatan_pelunasan = ?,
           transaksi = ?,
           keterangan_spp = ?
       WHERE id = ?`,
      [
        statusBaru,
        metode_pembayaran,
        tanggal_bayar,
        dibayar_oleh || null,
        catatan || null,
        newTransaksi,
        keteranganSisa,
        currentBilling.id
      ]
    );

    // Recalc saldo siswa
    try {
      await billing.recalcStudent(student_id);
    } catch (e) {
      console.warn('[PEMBAYARAN-MANUAL] Gagal recalc:', e.message);
    }

    res.json({
      success: true,
      message: statusBaru === 'lunas'
        ? `Pembayaran ${fmtRpPlain(nominalNum)} berhasil. Tagihan ${bulan} LUNAS.`
        : `Pembayaran sebagian ${fmtRpPlain(nominalNum)} berhasil. Sisa: ${fmtRpPlain(keteranganSisa)}.`,
      data: {
        billing_id: currentBilling.id,
        student_id,
        bulan,
        nominal_bayar: nominalNum,
        total_tagihan: totalTagihan,
        existing_bayar: existingBayar,
        total_terbayar: newTransaksi,
        sisa_tunggakan: keteranganSisa,
        status: statusBaru
      }
    });
  } catch (error) {
    console.error('Pembayaran manual error:', error);
    res.status(500).json({ success: false, message: 'Gagal input pembayaran manual' });
  }
});

function fmtRpPlain(v) {
  const n = parseFloat(v) || 0;
  return 'Rp ' + n.toLocaleString('id-ID');
}

// ===== BSI VA MANUAL ENDPOINTS =====

// GET /api/treasurer/bendahara/student-billing/:student_id - Detail billing siswa (semua billing, baik lunas maupun belum)
router.get('/treasurer/bendahara/student-billing/:student_id', authenticateBendahara, async (req, res) => {
  try {
    await billing.ensureBillingTables();
    const studentId = req.params.student_id;
    const [student] = await db.query('SELECT s.id, s.nama_siswa, s.nisn, s.tenant_id, s.iuran_bulanan, s.subsidi, s.ransportasi, s.va_number, tn.nama_sekolah FROM students s LEFT JOIN tenants tn ON s.tenant_id = tn.tenant_id WHERE s.id = ?', [studentId]);
    if (!student) {
      return res.status(404).json({ success: false, message: 'Siswa tidak ditemukan' });
    }
    // Ambil SEMUA billing (tidak filter status) - baik lunas maupun belum lunas
     const bills = await db.query(
       `SELECT id, bulan, spp_bulanan, ransportasi, subsidi, biaya_admin_va, transaksi, keterangan_spp, status,
               metode_pembayaran, tanggal_bayar, dibayar_oleh, catatan_pelunasan, catatan, created_at, updated_at
        FROM billing_payment WHERE student_id = ? ORDER BY bulan DESC`,
       [studentId]
     );
const [saldoRow] = await db.query('SELECT saldo FROM saldo_siswa WHERE student_id = ?', [studentId]);

    // Fetch payment history from incoming_payments (BSI imports + manual)
    const paymentHistory = await db.query(
      `SELECT id, transaction_id, total_amount, channel, status, remarks, 
              source_account, '' as sender_name, '' as va_name, created_at, periode
       FROM incoming_payments 
       WHERE matched_student_id = ? 
       ORDER BY created_at DESC`,
      [studentId]
    );

    const billIds = bills.map(b => b.id);
    const allocationsMap = {};
    if (billIds.length > 0) {
       const placeholders = billIds.map(() => '?').join(',');
       const allocs = await db.query(
         `SELECT a.billing_id, a.amount, a.incoming_payment_id, ip.periode, ip.total_amount, ip.channel, ip.remarks, ip.created_at
          FROM billing_payment_allocations a
          JOIN incoming_payments ip ON ip.id = a.incoming_payment_id
          WHERE a.billing_id IN (${placeholders})`,
         billIds
       );
       allocs.forEach(a => {
         if (!allocationsMap[a.billing_id]) allocationsMap[a.billing_id] = [];
         allocationsMap[a.billing_id].push(a);
       });
     }

    // Hitung ringkasan
    const totalBilling = bills.length;
    const lunasCount = bills.filter(b => b.status === 'lunas').length;
    const belumLunasCount = bills.filter(b => b.status !== 'lunas').length;
    const totalTagihan = bills.reduce((s, b) => s + (parseFloat(b.spp_bulanan) || 0) + (parseFloat(b.ransportasi) || 0) - (parseFloat(b.subsidi) || 0) + (parseFloat(b.biaya_admin_va) || 0), 0);
    const totalTerbayar = bills.reduce((s, b) => s + (parseFloat(b.transaksi) || 0), 0);
    const totalKeterangan = bills.reduce((s, b) => s + (parseFloat(b.keterangan_spp) || 0), 0);

    res.json({
      success: true,
      data: {
        student: {
          id: student.id,
          nama_siswa: student.nama_siswa,
          nisn: student.nisn,
          tenant_id: student.tenant_id,
          nama_sekolah: student.nama_sekolah,
          iuran_bulanan: student.iuran_bulanan,
          subsidi: student.subsidi,
          ransportasi: student.ransportasi,
          va_number: student.va_number
        },
        billing: bills.map(b => ({
          id: b.id,
          bulan: b.bulan,
          spp_bulanan: parseFloat(b.spp_bulanan) || 0,
          ransportasi: parseFloat(b.ransportasi) || 0,
          subsidi: parseFloat(b.subsidi) || 0,
          biaya_admin_va: parseFloat(b.biaya_admin_va) || 0,
          transaksi: parseFloat(b.transaksi) || 0,
          keterangan_spp: parseFloat(b.keterangan_spp) || 0,
          status: b.status,
          metode_pembayaran: b.metode_pembayaran,
          tanggal_bayar: b.tanggal_bayar,
          dibayar_oleh: b.dibayar_oleh,
          catatan_pelunasan: b.catatan_pelunasan,
          catatan: b.catatan,
          created_at: b.created_at,
          updated_at: b.updated_at,
          total_tagihan: (parseFloat(b.spp_bulanan) || 0) + (parseFloat(b.ransportasi) || 0) - (parseFloat(b.subsidi) || 0) + (parseFloat(b.biaya_admin_va) || 0),
          allocations: allocationsMap[b.id] || []
        })),
        summary: {
          total_billing: totalBilling,
          lunas_count: lunasCount,
          belum_lunas_count: belumLunasCount,
          total_tagihan: totalTagihan,
          total_terbayar: totalTerbayar,
          total_keterangan: totalKeterangan
        },
        saldo: parseFloat(saldoRow?.saldo) || 0,
        payment_history: paymentHistory.map(p => ({
          transaction_id: p.transaction_id,
          periode: p.periode,
          total_amount: parseFloat(p.total_amount) || 0,
          channel: p.channel,
          status: p.status,
          remarks: p.remarks,
          source_account: p.source_account,
          sender_name: p.sender_name,
          va_name: p.va_name,
          created_at: p.created_at
        }))
      }
    });
  } catch (error) {
    console.error('Student billing error:', error);
    res.status(500).json({ success: false, message: 'Gagal mengambil data billing siswa' });
  }
});

// Ambil VA prefix default dari config payment_gateways (default '2231')
async function getBsiVaPrefix(tenantId) {
  try {
    const [gw] = await db.query(
      'SELECT config FROM payment_gateways WHERE tenant_id = ? AND gateway = ? AND is_active = 1',
      [tenantId, 'bsi_manual']
    );
    if (gw && gw.config) {
      const cfg = typeof gw.config === 'string' ? JSON.parse(gw.config) : gw.config;
      if (cfg && cfg.va_prefix) return String(cfg.va_prefix);
    }
    const [def] = await db.query(
      'SELECT config FROM payment_gateways WHERE gateway = ? AND is_active = 1 LIMIT 1',
      ['bsi_manual']
    );
    if (def && def.config) {
      const cfg = typeof def.config === 'string' ? JSON.parse(def.config) : def.config;
      if (cfg && cfg.va_prefix) return String(cfg.va_prefix);
    }
  } catch (e) { /* fallback ke default */ }
  return '2231';
}

// Ambil Parent Account dari config payment_gateways (default '1029129123')
async function getBsiParentAccount(tenantId) {
  try {
    // Parent Account diambil dari bank_account_number tenant (sesuai kebutuhan BSI CUZ).
    const [t] = await db.query('SELECT bank_account_number FROM tenants WHERE tenant_id = ? LIMIT 1', [tenantId]);
    if (t && t.bank_account_number) return String(t.bank_account_number).replace(/\s/g, '');

    // Fallback ke config payment_gateways bila bank_account_number kosong.
    const [gw] = await db.query(
      'SELECT config FROM payment_gateways WHERE tenant_id = ? AND gateway = ? AND is_active = 1',
      [tenantId, 'bsi_manual']
    );
    if (gw && gw.config) {
      const cfg = typeof gw.config === 'string' ? JSON.parse(gw.config) : gw.config;
      if (cfg && cfg.parent_account) return String(cfg.parent_account).replace(/\s/g, '');
    }
  } catch (e) { /* fallback ke default */ }
  return '1029129123';
}

// POST /api/treasurer/bsi/create-single - buat VA BSI manual per siswa
// body: { tenant_id, student_id } -> VA = prefix + student_id, insert payment_transactions pending
router.post('/treasurer/bsi/create-single', authenticateBendahara, async (req, res) => {
  try {
    const { tenant_id, student_id, amount } = req.body;
    if (!tenant_id || !student_id) {
      return res.status(400).json({ success: false, message: 'tenant_id dan student_id wajib' });
    }
    if (!verifyTenantAccess(req, tenant_id)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak' });
    }

    const [student] = await db.query(
      'SELECT id, nama_siswa, tenant_id, iuran_bulanan, va_number FROM students WHERE id = ? AND tenant_id = ?',
      [student_id, tenant_id]
    );
    if (!student) {
      return res.status(404).json({ success: false, message: 'Siswa tidak ditemukan' });
    }

    // Validasi: siswa dengan iuran_bulanan = 0 tidak perlu dibuat VA
    const iuranBulanan = parseFloat(student.iuran_bulanan) || 0;
    if (iuranBulanan <= 0) {
      return res.status(400).json({
        success: false,
        message: `Siswa ${student.nama_siswa} memiliki SPP = 0. VA tidak dibuat untuk siswa yang tidak memiliki tagihan SPP.`,
        skipped: true
      });
    }

    const vaPrefix = (process.env.BSI_VA_PREFIX || '832231').replace(/[^0-9]/g, '');
    let vaNumber = student.va_number ? String(student.va_number).replace(/[^0-9]/g, '') : '';

    if (!vaNumber || vaNumber.length < 10) {
      const vaSuffix = String(Math.floor(1000000000 + Math.random() * 9000000000));
      vaNumber = `${vaPrefix}${vaSuffix}`;

      await db.query(
        'UPDATE students SET va_number = ?, va_name = ? WHERE id = ?',
        [vaNumber, student.nama_siswa, student_id]
      );
    }

    const finalAmount = amount !== undefined && amount !== null && !isNaN(parseFloat(amount))
      ? parseFloat(amount)
      : parseFloat(student.iuran_bulanan) || 0;

    await db.query(
      `INSERT INTO payment_transactions (tenant_id, student_id, gateway, external_id, amount, status, payment_method, description, metadata)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE amount = VALUES(amount), description = VALUES(description)`,
      [
        tenant_id,
        student_id,
        'bsi_manual',
        vaNumber,
        finalAmount,
        'pending',
        'BSI VA',
        `VA BSI ${vaNumber} - ${student.nama_siswa}`,
        JSON.stringify({ student_name: student.nama_siswa })
      ]
    );

    res.json({
      success: true,
      message: student.va_number ? 'VA BSI sudah ada dan tetap digunakan' : 'VA BSI berhasil dibuat',
      data: { student_id, va_number: vaNumber, va_name: student.nama_siswa, amount: finalAmount }
    });
   } catch (error) {
    console.error('Create BSI VA error:', error);
    res.status(500).json({ success: false, message: 'Gagal buat VA BSI' });
  }
});

// POST /api/treasurer/bsi/reset-va - Reset VA BSI untuk siswa (generate new VA, invalidate old)
router.post('/treasurer/bsi/reset-va', authenticateBendahara, async (req, res) => {
  try {
    const { tenant_id, student_id } = req.body;
    if (!tenant_id || !student_id) {
      return res.status(400).json({ success: false, message: 'tenant_id dan student_id wajib' });
    }
    if (!verifyTenantAccess(req, tenant_id)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak' });
    }

    const [student] = await db.query(
      'SELECT id, nama_siswa, tenant_id, iuran_bulanan, va_number FROM students WHERE id = ? AND tenant_id = ?',
      [student_id, tenant_id]
    );
    if (!student) {
      return res.status(404).json({ success: false, message: 'Siswa tidak ditemukan' });
    }

    const oldVa = student.va_number ? String(student.va_number).replace(/[^0-9]/g, '') : '';

    // Generate new VA number (ensure different from old)
    const vaPrefix = (process.env.BSI_VA_PREFIX || '832231').replace(/[^0-9]/g, '');
    let newVa;
    let attempts = 0;
    do {
      const vaSuffix = String(Math.floor(1000000000 + Math.random() * 9000000000));
      newVa = `${vaPrefix}${vaSuffix}`;
      attempts++;
    } while ((newVa === oldVa || (await db.query('SELECT 1 FROM students WHERE va_number = ? AND id != ?', [newVa, student_id])).length > 0) && attempts < 10);

    // Invalidate old payment_transactions record (mark as reset)
    if (oldVa) {
      await db.query(
        `UPDATE payment_transactions SET status = 'cancelled', description = CONCAT(description, ' [VA RESET to ${newVa}]')
         WHERE external_id = ? AND gateway = 'bsi_manual'`,
        [oldVa]
      );
    }

    // Update student VA number
    await db.query(
      'UPDATE students SET va_number = ?, va_name = ? WHERE id = ?',
      [newVa, student.nama_siswa, student_id]
    );

    // Clear export history for this student so they can be exported again with new VA
    if (oldVa) {
      await db.query(
        'DELETE FROM bsi_export_history WHERE student_id = ? AND va_number = ?',
        [student_id, oldVa]
      );
    }

    // Create new pending transaction record
    const finalAmount = parseFloat(student.iuran_bulanan) || 0;
    if (finalAmount > 0) {
      await db.query(
        `INSERT INTO payment_transactions (tenant_id, student_id, gateway, external_id, amount, status, payment_method, description, metadata)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE amount = VALUES(amount), description = VALUES(description)`,
        [
          tenant_id,
          student_id,
          'bsi_manual',
          newVa,
          finalAmount,
          'pending',
          'BSI VA',
          `VA BSI ${newVa} - ${student.nama_siswa} [RESET]`,
          JSON.stringify({ student_name: student.nama_siswa, reset: true, old_va: oldVa })
        ]
      );
    }

    res.json({
      success: true,
      message: 'VA BSI berhasil direset',
      data: {
        student_id,
        va_number: newVa,
        va_name: student.nama_siswa,
        old_va: oldVa,
        amount: finalAmount
      }
    });
  } catch (error) {
    console.error('Reset BSI VA error:', error);
    res.status(500).json({ success: false, message: 'Gagal reset VA BSI' });
  }
});
  
// POST /api/treasurer/bsi/reset-export-history - Reset riwayat export BSI untuk siswa/tenant
// body: { tenant_id, student_id? } - jika student_id dikosongkan, reset semua siswa di tenant
router.post('/treasurer/bsi/reset-export-history', authenticateBendahara, async (req, res) => {
  try {
    const { tenant_id, student_id } = req.body;
    if (!tenant_id) {
      return res.status(400).json({ success: false, message: 'tenant_id wajib' });
    }
    if (!verifyTenantAccess(req, tenant_id)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak' });
    }

    let query = 'DELETE FROM bsi_export_history WHERE tenant_id = ?';
    const params = [tenant_id];
    if (student_id) {
      query += ' AND student_id = ?';
      params.push(student_id);
    }

    const result = await db.query(query, params);
    
    res.json({
      success: true,
      message: student_id ? 'Riwayat export siswa direset' : 'Riwayat export semua siswa direset',
      data: { deleted_count: result.affectedRows }
    });
  } catch (error) {
    console.error('Reset BSI export history error:', error);
    res.status(500).json({ success: false, message: 'Gagal reset riwayat export BSI' });
  }
});
  
// GET /api/treasurer/bsi/export-history - Lihat riwayat export BSI
router.get('/treasurer/bsi/export-history', authenticateBendahara, async (req, res) => {
  try {
    const tenantId = req.query.tenant_id;
    if (!tenantId || !verifyTenantAccess(req, tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak' });
    }

    const query = `
      SELECT beh.id, beh.student_id, beh.va_number, beh.exported_at, beh.exported_by, beh.export_batch,
        s.nama_siswa, s.nisn, tn.nama_sekolah
      FROM bsi_export_history beh
      JOIN students s ON beh.student_id = s.id
      JOIN tenants tn ON beh.tenant_id = tn.tenant_id
      WHERE beh.tenant_id = ?
      ORDER BY beh.exported_at DESC
    `;
    const history = await db.query(query, [tenantId]);
    
    res.json({ success: true, data: history });
  } catch (error) {
    console.error('Get BSI export history error:', error);
    res.status(500).json({ success: false, message: 'Gagal mengambil riwayat export BSI' });
  }
});

// POST /api/bsi/import-report - Import laporan BSI dari CSV/JSON
// body: { records: [...] } -> array of objects dengan field: nama_siswa, nisn, va_number, iuran_bulanan, status, dll
router.post('/api/bsi/import-report', async (req, res) => {
  try {
    const records = req.body.records || [];
    let updated = 0, not_found = 0, error = 0;
    
    for (const record of records) {
      try {
        const { va_number, nama_siswa, nisn, iuran_bulanan, status } = record;
        
        if (!va_number) {
          error++;
          continue;
        }
        
        // Update student record with VA data
        const updateQuery = `
          UPDATE students 
          SET va_number = ?, va_name = ?, iuran_bulanan = ?, status = ?
          WHERE va_number = ? OR nisn = ?
        `;
        const [result] = await db.query(updateQuery, [
          va_number, nama_siswa || '', iuran_bulanan || 0, status || 'pending', 
          va_number, nisn || ''
        ]);
        
        if (result.affectedRows > 0) {
          updated++;
        } else {
          // Check if student exists by name or other fields
          const checkQuery = `
            SELECT id, nama_siswa, nisn FROM students WHERE nama_siswa = ? OR nisn = ?
          `;
          const [checkResult] = await db.query(checkQuery, [nama_siswa || '', nisn || '']);
          if (checkResult.length > 0) {
            not_found++;
          } else {
            // Create new student record (basic insert)
            // Determine tenant_id from authenticated user or VA prefix
            let tenantId = req.user?.tenant_id || null;
            if (!tenantId && va_number) {
              const bsiPrefix = process.env.BSI_VA_PREFIX || '832231';
              if (va_number.startsWith(bsiPrefix)) {
                const [tenant] = await db.query(
                  'SELECT tenant_id FROM tenants WHERE nomor_rekening LIKE ? LIMIT 1',
                  [`%${bsiPrefix}%`]
                );
                if (tenant) tenantId = tenant.tenant_id;
              }
            }
            if (!tenantId) {
              const [defaultTenant] = await db.query('SELECT tenant_id FROM tenants LIMIT 1');
              tenantId = defaultTenant?.tenant_id || 'UNKNOWN';
            }
            const iuranValue = parseFloat(iuran_bulanan) || 0;
            if (iuranValue <= 0) {
              error++;
              console.error('Iuran Bulanan wajib diisi (> 0) for:', nama_siswa);
              continue;
            }
            const insertQuery = `
              INSERT INTO students (nama_siswa, nisn, tenant_id, iuran_bulanan, va_number, va_name, status)
              VALUES (?, ?, ?, ?, ?, ?, 'pending')
            `;
            await db.query(insertQuery, [nama_siswa || '', nisn || '', tenantId, iuranValue, va_number, nama_siswa || '', 'pending']);
            updated++;
          }
        }
      } catch (e) {
        error++;
        console.error('Error importing record:', e.message);
      }
    }
    
    res.json({
      success: true,
      message: `Import selesai: ${updated} diterupdate, ${not_found} tidak ditemukan, ${error} error`,
      updated,
      not_found,
      error
    });
  } catch (error) {
    console.error('BSI Import Report error:', error);
    res.status(500).json({ success: false, message: 'Error import laporan BSI' });
  }
});

// POST /api/treasurer/bsi/create-all - buat VA BSI untuk semua siswa aktif (semua sekolah)
// body: { only_without_va: true/false } -> hanya buat untuk siswa yang belum punya VA
router.post('/treasurer/bsi/create-all', authenticateBendahara, async (req, res) => {
  try {
    const { only_without_va = true } = req.body;
    const vaPrefix = (process.env.BSI_VA_PREFIX || '832231').replace(/[^0-9]/g, '');
    
    // Get all active students
    let query = `
      SELECT s.id, s.nama_siswa, s.tenant_id, s.iuran_bulanan, s.va_number, tn.nama_sekolah
      FROM students s
      JOIN tenants tn ON s.tenant_id = tn.tenant_id
      WHERE (s.status = 'active' OR s.status = 'aktif' OR s.status IS NULL)
        AND COALESCE(s.iuran_bulanan, 0) > 0
    `;

    if (only_without_va) {
      query += ' AND (s.va_number IS NULL OR s.va_number = "")';
    }

    query += ' ORDER BY tn.nama_sekolah, s.nama_siswa';

    const students = await db.query(query);

    if (!students || students.length === 0) {
      return res.json({ success: true, message: 'Tidak ada siswa yang perlu dibuat VA (cek SPP > 0)', created: 0, skipped: 0 });
    }
    
    let created = 0;
    let skipped = 0;
    const details = [];
    
    for (const student of students) {
      try {
        let vaNumber = student.va_number ? String(student.va_number).replace(/[^0-9]/g, '') : '';
        
        // Generate new VA if doesn't exist
        if (!vaNumber || vaNumber.length < 10) {
          const vaSuffix = String(Math.floor(1000000000 + Math.random() * 9000000000));
          vaNumber = `${vaPrefix}${vaSuffix}`;
          
          await db.query(
            'UPDATE students SET va_number = ?, va_name = ? WHERE id = ?',
            [vaNumber, student.nama_siswa, student.id]
          );
          
          // Insert payment transaction
          const finalAmount = parseFloat(student.iuran_bulanan) || 0;
          await db.query(
            `INSERT INTO payment_transactions (tenant_id, student_id, gateway, external_id, amount, status, payment_method, description, metadata)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE amount = VALUES(amount), description = VALUES(description)`,
            [
              student.tenant_id,
              student.id,
              'bsi_manual',
              vaNumber,
              finalAmount,
              'pending',
              'BSI VA',
              `VA BSI ${vaNumber} - ${student.nama_siswa}`,
              JSON.stringify({ student_name: student.nama_siswa })
            ]
          );
          
          created++;
          details.push({
            student_id: student.id,
            nama_siswa: student.nama_siswa,
            nama_sekolah: student.nama_sekolah,
            va_number: vaNumber,
            status: 'created'
          });
        } else {
          skipped++;
          details.push({
            student_id: student.id,
            nama_siswa: student.nama_siswa,
            nama_sekolah: student.nama_sekolah,
            va_number: vaNumber,
            status: 'skipped_existing'
          });
        }
      } catch (err) {
        console.error(`[VA ALL] Failed for student ${student.id}:`, err.message);
        details.push({
          student_id: student.id,
          nama_siswa: student.nama_siswa,
          error: err.message
        });
      }
    }
    
    res.json({
      success: true,
      message: `VA dibuat: ${created} baru, ${skipped} sudah ada, ${students.length} total`,
      total_students: students.length,
      created: created,
      skipped: skipped,
      details: details
    });
  } catch (error) {
    console.error('Create all VA error:', error);
    res.status(500).json({ success: false, message: 'Gagal buat VA untuk semua siswa' });
  }
});

// GET /api/treasurer/bsi/generate-csv?tenant_id=XXX&force_export=1 - download CSV sesuai format BSI CUZ
// Header: Type,Parent Account,Virtual Account Number,Virtual Account Name,Amount,Remark,Transaction Date
router.get('/treasurer/bsi/generate-csv', authenticateBendahara, async (req, res) => {
  try {
    const tenantId = req.query.tenant_id;
    const forceExport = req.query.force_export === '1' || req.query.force_export === 'true';
    if (tenantId && !verifyTenantAccess(req, tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak' });
    }

    const vaPrefix = process.env.BSI_VA_PREFIX || '832231';
    const parentAccount = await getBsiParentAccount(tenantId);
    const userId = req.user?.id || req.user?.user_id || null;

    let query = `
      SELECT s.id, s.nama_siswa, s.tenant_id, tn.nama_sekolah, s.iuran_bulanan, s.va_number, p.nama_orang_tua, p.no_wa as parent_wa
      FROM students s
      JOIN tenants tn ON s.tenant_id = tn.tenant_id
      LEFT JOIN parents p ON s.parent_id = p.id
      WHERE (s.status = 'active' OR s.status = 'aktif' OR s.status IS NULL)
        AND s.va_number IS NOT NULL AND s.va_number != ''
    `;
    const params = [];
    if (!forceExport) {
      query += `
        AND NOT EXISTS (
          SELECT 1 FROM bsi_export_history beh 
          WHERE beh.student_id = s.id AND beh.va_number = s.va_number
        )
      `;
    }
    if (tenantId) {
      query += ' AND s.tenant_id = ?';
      params.push(tenantId);
    }
    query += ' ORDER BY tn.nama_sekolah, s.nama_siswa';

    const students = await db.query(query, params);

    if (!students || students.length === 0) {
      return res.status(400).json({ success: false, message: 'Tidak ada siswa untuk diexport' + (forceExport ? '' : ' (semua sudah diexport sebelumnya, gunakan force_export=1 untuk memaksa)') });
    }

    const header1 = 'Type,Parent Account,Virtual Account Number (Prefix VA + Number),Virtual Account Name,Virtual Account Scheme,Limit Debit,Limit Credit,Limit Transaction,Physical Card,Auto Renewal Limit,,Expire Date,KYC,,,,,Additional Info,,,,,,,,';
    const header2 = ',,,,,,,,,Every,Date / Day,15/06/2024,Name,Mobile Phone,ID Type,ID Number,Address,Label1;Value1,Label2;Value2,Label3;Value3,Label4;Value4,Label5;Value5,Label6;Value6,Label7;Value7,Label8;Value8,Label9;Value9';
    let expireDate;
    if (req.query.expire_date) {
      expireDate = req.query.expire_date;
    } else {
      const now = new Date();
      const year = now.getFullYear();
      const month = now.getMonth();
      const lastDay = new Date(year, month + 1, 0).getDate();
      expireDate = `${String(lastDay).padStart(2, '0')}/${String(month + 1).padStart(2, '0')}/${year}`;
    }
    const exportBatch = `EXP_${Date.now()}_${Math.random().toString(36).substr(2, 6).toUpperCase()}`;
    const rows = (students || []).map(s => {
      const rawVa = (s.va_number || `${vaPrefix}${String(s.id).padStart(10, '0')}`).replace(/[^0-9]/g, '');
      const va = rawVa.padStart(16, '0').slice(-16); // Pastikan 16 digit tanpa spasi
      const amount = parseFloat(s.iuran_bulanan) || 0;
      const limitAmount = '9999999999999'; // Fixed limit credit sesuai format BSI
      const kycName = 'USMAN'.replace(/[^a-zA-Z0-9\s]/g, '');
      const vaName = (s.nama_siswa || '').replace(/[^a-zA-Z0-9\s]/g, '').replace(/\s+/g, ' ').trim();
      const idType = 'KTP';
      const idNumber = '7324043113870004'; // NIK format seragam (contoh: ...0004)
      const mobilePhone = (() => {
        const raw = (s.parent_wa || '').replace(/[^0-9]/g, '');
        if (!raw) return '6285340631022';
        if (raw.startsWith('0')) return '62' + raw.slice(1);
        if (raw.startsWith('62')) return raw;
        return '62' + raw;
      })();
    const address = 'Malili'.replace(/[^a-zA-Z0-9\s]/g, '');
    return [
        'Credit',                              // 0: Type
        parentAccount.replace(/\s/g, ''),      // 1: Parent Account
        va,                                     // 2: Virtual Account Number (Prefix VA + Number)
        vaName,                                 // 3: Virtual Account Name
        'Open Limit',                           // 4: Virtual Account Scheme
        '',                                     // 5: Limit Debit
        limitAmount,                            // 6: Limit Credit (fixed 9999999999999)
        '',                                     // 7: Limit Transaction
        '',                                     // 8: Physical Card
        '',                                     // 9: Auto Renewal Limit
        '',                                     // 10: (empty column)
        expireDate,                             // 11: Expire Date
        kycName,                                // 12: KYC
        mobilePhone,                            // 13: Mobile Phone
        idType,                                 // 14: ID Type
        idNumber,                               // 15: ID Number
        address,                                // 16: Address
        '', '', '', '', '', '', '', '', ''  // 17-27: Additional Info (11 empty)
      ];
    });

    // Record export history
    const historyValues = students.map(s => 
      `(${s.id}, '${s.tenant_id}', '${s.va_number}', NOW(), ${userId || 'NULL'}, '${exportBatch}')`
    ).join(',');
    await db.query(
      `INSERT INTO bsi_export_history (student_id, tenant_id, va_number, exported_at, exported_by, export_batch) VALUES ${historyValues}`
    );

    const txt = [header1, header2, ...rows].join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename=BSI_VA_${tenantId || 'all'}_${Date.now()}.csv`);
    res.send(txt);
  } catch (error) {
    console.error('Generate BSI CSV error:', error);
    res.status(500).json({ success: false, message: 'Gagal generate CSV BSI' });
  }
});

// GET /api/treasurer/bsi/students-with-va - list siswa beserta VA (untuk tabel)
router.get('/treasurer/bsi/students-with-va', authenticateBendahara, async (req, res) => {
  try {
    const tenantId = req.query.tenant_id;
    if (tenantId && !verifyTenantAccess(req, tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak' });
    }
    let query = `
      SELECT s.id, s.nama_siswa, s.nisn, s.tenant_id, tn.nama_sekolah, s.iuran_bulanan, s.va_number,
        (SELECT status FROM payment_transactions pt WHERE pt.external_id = s.va_number AND pt.gateway = 'bsi_manual' ORDER BY pt.created_at DESC LIMIT 1) as va_status
      FROM students s
      JOIN tenants tn ON s.tenant_id = tn.tenant_id
      WHERE (s.status = 'active' OR s.status = 'aktif' OR s.status IS NULL)
    `;
    const params = [];
    if (tenantId) { query += ' AND s.tenant_id = ?'; params.push(tenantId); }
    query += ' ORDER BY tn.nama_sekolah, s.nama_siswa';
    const students = await db.query(query, params);
    res.json({ success: true, data: students });
  } catch (error) {
    console.error('BSI students with VA error:', error);
    res.status(500).json({ success: false, message: 'Gagal ambil data siswa VA' });
  }
});


// GET summary pendapatan per parent account (nomor VA tenant)
router.get('/treasurer/bsi/summary', authenticateToken, authenticateOperator, verifyTenantAccess, async (req, res) => {
  try {
    const tenantId = req.tenant_id;
    const [tenant] = await db.query(
      'SELECT bsi_va_number FROM tenants WHERE tenant_id = ?', [tenantId]
    );

    const [summary] = await db.query(
      `SELECT 
        SUM(amount) as total_pendapatan,
        COUNT(*) as jumlah_transaksi,
        MIN(transaction_date) as transaksi_pertama,
        MAX(transaction_date) as transaksi_terakhir
       FROM payment_bsi_transactions 
       WHERE beneficiary_va IN (
         SELECT REPLACE(REPLACE(REPLACE(va_number, 'BSI ', ''), ' ', ''), '-', '') 
         FROM students WHERE tenant_id = ?
       ) AND status = 'Success'`,
      [tenantId]
    );

    res.json({ success: true, data: summary[0] });
  } catch (e) {
    res.status(500).json({ success: false, message: 'Gagal ambil summary BSI' });
  }
});

// GET list transaksi BSI (all history)
router.get('/treasurer/bsi/transactions', authenticateToken, authenticateOperator, async (req, res) => {
  try {
    const tenantId = req.query.tenant_id || '';
    const limit = parseInt(req.query.limit) || 100;
    const offset = parseInt(req.query.offset) || 0;

    // Show ALL transactions (matched + unmatched).
    // If tenantId provided, filter by student's tenant.
    // Unmatched transactions (no student) are always shown.
    let where = '';
    const params = [];
    if (tenantId) {
      where = 'WHERE s.tenant_id = ? OR s.tenant_id IS NULL';
      params.push(tenantId);
    }

    const sql = `SELECT t.*, s.nama_siswa, s.id as student_id, s.tenant_id as student_tenant_id
       FROM payment_bsi_transactions t
       LEFT JOIN students s
         ON REPLACE(REPLACE(REPLACE(s.va_number, 'BSI ', ''), ' ', ''), '-', '') = t.beneficiary_va
       ${where}
       ORDER BY t.created_at DESC LIMIT ? OFFSET ?`;

    const [rows] = await db.query(sql, [...params, limit, offset]);

    const transactions = Array.isArray(rows) ? rows : [];

    res.json({ success: true, data: transactions });
  } catch (e) {
    console.error('BSI transactions error:', e.message, e.stack);
    res.status(500).json({ success: false, message: 'Gagal ambil transaksi BSI: ' + e.message });
  }
});

// DELETE transaksi BSI - jika terikat siswa, kurangi saldo
router.delete('/treasurer/bsi/transactions/:id', authenticateToken, authenticateOperator, async (req, res) => {
  try {
    const txId = req.params.id;

    const [tx] = await db.query(
      `SELECT t.*, s.id as student_id, s.tenant_id as student_tenant_id
       FROM payment_bsi_transactions t
       LEFT JOIN students s
         ON REPLACE(REPLACE(REPLACE(s.va_number, 'BSI ', ''), ' ', ''), '-', '') COLLATE utf8mb4_unicode_ci = t.beneficiary_va COLLATE utf8mb4_unicode_ci
       WHERE t.id = ?`,
      [txId]
    );

    if (!tx) {
      return res.status(404).json({ success: false, message: 'Transaksi tidak ditemukan' });
    }

    // Check tenant access
    if (tx.student_tenant_id && !verifyTenantAccess(req, tx.student_tenant_id)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak' });
    }

    const amount = parseFloat(tx.amount) || 0;
    const studentId = tx.student_id;

    // Delete transaction
    await db.query('DELETE FROM payment_bsi_transactions WHERE id = ?', [txId]);

    // If linked to student, recalculate saldo
    if (studentId && amount > 0) {
      try {
        // Get current saldo
        const [saldoRow] = await db.query('SELECT saldo FROM saldo_siswa WHERE student_id = ?', [studentId]);
        const currentSaldo = saldoRow ? parseFloat(saldoRow.saldo) || 0 : 0;
        const newSaldo = currentSaldo - amount;

        // Update saldo_siswa
        await db.query(
          'INSERT INTO saldo_siswa (student_id, saldo, total_billed, total_paid, last_updated) VALUES (?, ?, 0, 0, NOW()) ON DUPLICATE KEY UPDATE saldo = ?, last_updated = NOW()',
          [studentId, newSaldo, newSaldo]
        );

        // Also update billing_payment if exists (FIFO)
        await db.query(
          `UPDATE billing_payment SET keterangan_spp = keterangan_spp + ?, transaksi = transaksi - ? WHERE student_id = ? AND status = 'belum' ORDER BY tanggal ASC LIMIT 1`,
          [amount, amount, studentId]
        );
      } catch (e) {
        console.error('Saldo recalc error on delete:', e.message);
      }
    }

    res.json({ success: true, message: 'Transaksi dihapus', deletedId: txId });
  } catch (e) {
    res.status(500).json({ success: false, message: 'Gagal hapus transaksi' });
  }
});

// GET payroll data untuk bendahara sekolah
router.get('/treasurer/bendahara/payroll', authenticateBendahara, async (req, res) => {
  try {
    const tenantId = req.query.tenant_id || '';
    const bulan = parseInt(req.query.bulan) || (new Date().getMonth() + 1);
    const tahun = parseInt(req.query.tahun) || new Date().getFullYear();
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;
    const offset = (page - 1) * limit;

    let query = `
      SELECT t.id, t.nama, t.nik, t.gaji_pokok, t.tunj_kinerja, t.tunj_umum, t.tunj_istri, t.tunj_anak, t.tunj_kepala_sekolah, t.tunj_wali_kelas, t.honor_bendahara
      FROM teachers t
      JOIN teacher_assignments ta ON t.id = ta.teacher_id
      WHERE t.status_aktif = 1
    `;
    let params = [];

    if (tenantId) {
      query += ' AND ta.tenant_id = ?';
      params.push(tenantId);
    }

    query += ' ORDER BY t.nama ASC LIMIT ? OFFSET ?';
    params.push(limit, offset);

    const teachers = await db.query(query, params);

    // Get total count for pagination
    let countQuery = `
      SELECT COUNT(*) as total
      FROM teachers t
      JOIN teacher_assignments ta ON t.id = ta.teacher_id
      WHERE t.status_aktif = 1
    `;
    let countParams = [];
    if (tenantId) {
      countQuery += ' AND ta.tenant_id = ?';
      countParams.push(tenantId);
    }
    const countResult = await db.query(countQuery, countParams);
    const total = countResult[0]?.total || 0;

    const result = teachers.map(t => ({ 
      id: t.id, 
      nama: t.nama, 
      nik: t.nik || '',
      gaji_pokok: t.gaji_pokok || 0, 
      tunj_kinerja: t.tunj_kinerja || 0, 
      tunj_umum: t.tunj_umum || 0, 
      tunj_istri: t.tunj_istri || 0, 
      tunj_anak: t.tunj_anak || 0, 
      tunj_kepala_sekolah: t.tunj_kepala_sekolah || 0, 
      tunj_wali_kelas: t.tunj_wali_kelas || 0, 
      honor_bendahara: t.honor_bendahara || 0, 
      potongan: 0, 
      total_gaji: t.gaji_pokok || 0 
    }));
    res.json({ success: true, data: result, total: total });
  } catch (e) {
    console.error('Payroll error:', e);
    res.status(500).json({ success: false, message: 'Error payroll: ' + e.message });
  }
});

// PUT update salary field teacher
router.put('/treasurer/bendahara/teacher/:id', authenticateBendahara, async (req, res) => {
  try {
    const teacherId = req.params.id;
    const field = req.body.field;
    const value = req.body.value;
    await db.query('UPDATE teachers SET ' + field + ' = ? WHERE id = ?', [value, teacherId]);
    res.json({ success: true, message: 'Tersimpan' });
  } catch (e) {
    res.status(500).json({ success: false, message: 'Gagal simpan' });
  }
});

router.put('/treasurer/bendahara/spp/:id', authenticateBendahara, async (req, res) => {
  try {
    const studentId = req.params.id;
    const { iuran_bulanan } = req.body;
    const tenantId = req.query.tenant_id || req.body.tenant_id;
    if (!tenantId) {
      return res.status(400).json({ success: false, message: 'tenant_id required' });
    }
    const iuranValue = parseFloat(iuran_bulanan);
    if (isNaN(iuranValue) || iuranValue <= 0) {
      return res.status(400).json({ success: false, message: 'Iuran Bulanan harus > 0' });
    }
    await db.query('UPDATE students SET iuran_bulanan = ? WHERE id = ? AND tenant_id = ?', [iuranValue, studentId, tenantId]);
    res.json({ success: true, message: 'Iuran diupdate' });
  } catch (e) {
    res.status(500).json({ success: false, message: 'Gagal update SPP' });
  }
});

// ==================== AUTO BILLING REPORT & SETTINGS ====================

// GET /api/treasurer/bendahara/auto-billing/settings - Get auto billing settings
router.get('/treasurer/bendahara/auto-billing/settings', authenticateBendahara, async (req, res) => {
  try {
    // Ensure table exists
    await db.query(`
      CREATE TABLE IF NOT EXISTS bill_settings (
        id INT PRIMARY KEY DEFAULT 1,
        send_day INT DEFAULT 1,
        due_day INT DEFAULT 10,
        is_enabled TINYINT(1) DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    // Insert default if not exists
    const existing = await db.query('SELECT id FROM bill_settings LIMIT 1');
    if (existing.length === 0) {
      await db.query('INSERT INTO bill_settings (send_day, due_day, is_enabled) VALUES (1, 10, 0)');
    }
    const settings = await db.query('SELECT send_day, due_day, is_enabled FROM bill_settings LIMIT 1');
    res.json({
      success: true,
      data: settings[0] || { send_day: 1, due_day: 10, is_enabled: 0 }
    });
  } catch (error) {
    console.error('Get auto billing settings error:', error);
    res.status(500).json({ success: false, message: 'Gagal mengambil pengaturan' });
  }
});

// POST /api/treasurer/bendahara/auto-billing/toggle - Toggle auto billing on/off
router.post('/treasurer/bendahara/auto-billing/toggle', authenticateBendahara, async (req, res) => {
  try {
    // Ensure table exists
    await db.query(`
      CREATE TABLE IF NOT EXISTS bill_settings (
        id INT PRIMARY KEY DEFAULT 1,
        send_day INT DEFAULT 1,
        due_day INT DEFAULT 10,
        is_enabled TINYINT(1) DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    const { is_enabled, send_day, due_day } = req.body;
    await db.query(
      'UPDATE bill_settings SET is_enabled = ?, send_day = ?, due_day = ? WHERE id = 1',
      [is_enabled ? 1 : 0, send_day || 1, due_day || 10]
    );
    res.json({
      success: true,
      message: is_enabled ? 'Auto billing diaktifkan' : 'Auto billing dinonaktifkan'
    });
  } catch (error) {
    console.error('Toggle auto billing error:', error);
    res.status(500).json({ success: false, message: 'Gagal mengubah pengaturan' });
  }
});

// GET /api/treasurer/bendahara/auto-billing/report - Get auto billing report
router.get('/treasurer/bendahara/auto-billing/report', authenticateBendahara, async (req, res) => {
  try {
    // Ensure table exists with correct collation
    await db.query(`
      CREATE TABLE IF NOT EXISTS auto_billing_reports (
        id INT AUTO_INCREMENT PRIMARY KEY,
        tenant_id VARCHAR(50) NOT NULL,
        periode VARCHAR(20) NOT NULL,
        student_id INT NOT NULL,
        nama_siswa VARCHAR(255),
        no_wa VARCHAR(20),
        saldo DECIMAL(10,2) DEFAULT 0,
        status ENUM('terkirim', 'gagal', 'no_wa') NOT NULL,
        message_id VARCHAR(100),
        error_message TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_periode (periode),
        INDEX idx_tenant (tenant_id),
        INDEX idx_status (status)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    // Fix collation if table already existed with wrong collation
    await db.query(`ALTER TABLE auto_billing_reports CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);

    const { periode, status } = req.query;

    let query = `
      SELECT 
        abr.tenant_id,
        abr.periode,
        abr.student_id,
        abr.nama_siswa,
        abr.no_wa,
        abr.saldo,
        abr.status,
        abr.message_id,
        abr.error_message,
        abr.created_at,
        tn.nama_sekolah
      FROM auto_billing_reports abr
      LEFT JOIN tenants tn ON abr.tenant_id = tn.tenant_id
      WHERE 1=1
    `;
    const params = [];

    if (periode) {
      query += ' AND abr.periode = ?';
      params.push(periode);
    }

    if (status) {
      query += ' AND abr.status = ?';
      params.push(status);
    }

    query += ' ORDER BY abr.created_at DESC, tn.nama_sekolah ASC, abr.nama_siswa ASC';

    const reports = await db.query(query, params);

    // Summary
    const summaryQuery = `
      SELECT 
        periode,
        COUNT(*) as total,
        SUM(CASE WHEN status = 'terkirim' THEN 1 ELSE 0 END) as total_terkirim,
        SUM(CASE WHEN status = 'gagal' THEN 1 ELSE 0 END) as total_gagal,
        SUM(CASE WHEN status = 'no_wa' THEN 1 ELSE 0 END) as total_no_wa
      FROM auto_billing_reports
      GROUP BY periode
      ORDER BY periode DESC
    `;
    const summary = await db.query(summaryQuery);

    res.json({
      success: true,
      data: reports,
      summary: summary
    });
   } catch (error) {
    console.error('Get auto billing report error:', error);
    res.status(500).json({ success: false, message: 'Gagal mengambil laporan' });
  }
});

// ==================== FINANCIAL / JURNAL UMUM ====================

// GET /api/treasurer/financial/categories?tenant_id=XXX
router.get('/treasurer/financial/categories', authenticateBendahara, async (req, res) => {
  try {
    await billing.ensureBillingTables();
    const tenantId = req.query.tenant_id || req.tenant_id || '';
    if (tenantId && !verifyTenantAccess(req, tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak' });
    }
    const rows = await db.query(
      `SELECT c.id, c.tenant_id, c.jenis, c.nama, c.nomor_akun, c.kelompok_akun, c.urutan
       FROM financial_categories c
       INNER JOIN (
         SELECT MIN(id) AS rid FROM financial_categories
         WHERE (tenant_id = ? OR tenant_id IS NULL)
         GROUP BY COALESCE(tenant_id, '__NULL__'), nama, jenis
       ) AS t ON c.id = t.rid
       ORDER BY FIELD(c.jenis, 'beli', 'bayar', 'pemasukan', 'pengeluaran'), c.urutan`,
      [tenantId || null]
    );
    res.json({ success: true, data: rows });
   } catch (e) {
    console.error('Get financial categories error:', e);
    res.status(500).json({ success: false, message: 'Gagal mengambil kategori' });
  }
});

// POST /api/treasurer/financial/categories — create/edit kategori akun (bendahara)
router.post('/treasurer/financial/categories', authenticateBendahara, async (req, res) => {
  try {
    await billing.ensureBillingTables();
    const { tenant_id, jenis, nama, nomor_akun, kelompok_akun, urutan } = req.body;
    const tenantId = tenant_id || req.tenant_id || '';
    if (tenantId && !verifyTenantAccess(req, tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak' });
    }
    if (!nama) return res.status(400).json({ success: false, message: 'nama kategori wajib' });
    const j = jenis || 'beli';
    await db.query(
      `INSERT INTO financial_categories (tenant_id, jenis, nama, nomor_akun, kelompok_akun, urutan)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE nomor_akun=VALUES(nomor_akun), kelompok_akun=VALUES(kelompok_akun), urutan=VALUES(urutan)`,
      [tenantId || null, j, nama, nomor_akun || null, kelompok_akun || null, urutan || 0]
    );
    res.json({ success: true, message: 'Kategori akun berhasil disimpan' });
  } catch (e) {
    console.error('Save financial category error:', e);
    res.status(500).json({ success: false, message: 'Gagal menyimpan kategori' });
  }
});

// PUT /api/treasurer/financial/categories/:id — edit kategori akun (bendahara)
router.put('/treasurer/financial/categories/:id', authenticateBendahara, async (req, res) => {
  try {
    await billing.ensureBillingTables();
    const { id } = req.params;
    const { jenis, nama, nomor_akun, kelompok_akun, urutan } = req.body;
    if (!nama) return res.status(400).json({ success: false, message: 'nama kategori wajib' });
    const [existing] = await db.query('SELECT tenant_id FROM financial_categories WHERE id = ?', [id]);
    if (!existing) return res.status(404).json({ success: false, message: 'Kategori tidak ditemukan' });
    if (existing.tenant_id && !verifyTenantAccess(req, existing.tenant_id)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak' });
    }
    await db.query(
      `UPDATE financial_categories SET nama = ?, jenis = ?, nomor_akun = ?, kelompok_akun = ?, urutan = ? WHERE id = ?`,
      [nama, jenis || 'beli', nomor_akun || null, kelompok_akun || null, urutan || 0, id]
    );
    res.json({ success: true, message: 'Kategori akun berhasil diperbarui' });
  } catch (e) {
    console.error('Update financial category error:', e);
    res.status(500).json({ success: false, message: 'Gagal memperbarui kategori' });
  }
});

// DELETE /api/treasurer/financial/categories?tenant_id=XXX&nama=YYY&jenis=beli
router.delete('/treasurer/financial/categories', authenticateBendahara, async (req, res) => {
  try {
    await billing.ensureBillingTables();
    const { tenant_id, nama, jenis } = req.query;
    const tenantId = tenant_id || req.tenant_id || '';
    if (tenantId && !verifyTenantAccess(req, tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak' });
    }
    if (!nama) return res.status(400).json({ success: false, message: 'nama wajib' });
    const j = jenis || '';
    const params = [nama];
    let where = 'nama = ?';
    if (tenantId) {
      params.unshift(tenantId);
      where = '(tenant_id = ? OR tenant_id IS NULL) AND nama = ?';
    }
    if (j) {
      where += ' AND jenis = ?';
      params.push(j);
    }
    await db.query(`DELETE FROM financial_categories WHERE ${where}`, params);
    res.json({ success: true, message: 'Kategori akun berhasil dihapus' });
  } catch (e) {
    console.error('Delete financial category error:', e);
    res.status(500).json({ success: false, message: 'Gagal menghapus kategori' });
  }
});

// GET /api/treasurer/financial/transactions/:id — single transaction (for edit)
router.get('/treasurer/financial/transactions/:id', authenticateBendahara, async (req, res) => {
  try {
    await billing.ensureBillingTables();
    const { id } = req.params;
    const [row] = await db.query('SELECT * FROM financial_transactions WHERE id = ?', [id]);
    if (!row) return res.status(404).json({ success: false, message: 'Data tidak ditemukan' });
    if (row.tenant_id && !verifyTenantAccess(req, row.tenant_id)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak' });
    }
    // Load transaction items
    const items = await db.query('SELECT * FROM financial_transaction_items WHERE transaction_id = ? ORDER BY no_urut', [id]);
    res.json({ success: true, data: row, items: items || [] });
  } catch (e) {
    console.error('Get single financial transaction error:', e);
    res.status(500).json({ success: false, message: 'Gagal mengambil data' });
  }
});

// GET /api/treasurer/financial/transactions?tenant_id=XXX&bulan=2026-09&jenis=bayar
router.get('/treasurer/financial/transactions', authenticateBendahara, async (req, res) => {
  try {
    await billing.ensureBillingTables();
    const { tenant_id, bulan, jenis, search, page, limit } = req.query;
    const tenantId = tenant_id || req.tenant_id || '';
    if (tenantId && !verifyTenantAccess(req, tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak' });
    }

    const pageNum = parseInt(page) || 1;
    const limitNum = parseInt(limit) || 50;
    const offset = (pageNum - 1) * limitNum;

    let query = `SELECT ft.*, (SELECT COUNT(*) FROM financial_transaction_items WHERE transaction_id = ft.id) AS item_count FROM financial_transactions ft WHERE tenant_id = ?`;
    const params = [tenantId];
    if (bulan) {
      query += ` AND tanggal BETWEEN '${bulan}-01' AND LAST_DAY('${bulan}-01')`;
    }
    if (jenis) {
      query += ` AND jenis = ?`;
      params.push(jenis);
    }
    if (search) {
      query += ` AND (keterangan LIKE ? OR no_bukti LIKE ? OR akun LIKE ?)`;
      params.push(`%${search}%`, `%${search}%`, `%${search}%`);
    }
    query += ` ORDER BY tanggal DESC, created_at DESC LIMIT ? OFFSET ?`;
    params.push(limitNum, offset);

    const rows = await db.query(query, params);

    // Count total
    let countQuery = `SELECT COUNT(*) as total FROM financial_transactions WHERE tenant_id = ?`;
    const countParams = [tenantId];
    if (bulan) countQuery += ` AND tanggal BETWEEN '${bulan}-01' AND LAST_DAY('${bulan}-01')`;
    if (jenis) { countQuery += ` AND jenis = ?`; countParams.push(jenis); }
    if (search) { countQuery += ` AND (keterangan LIKE ? OR no_bukti LIKE ? OR akun LIKE ?)`; countParams.push(`%${search}%`, `%${search}%`, `%${search}%`); }
    const [countRow] = await db.query(countQuery, countParams);

    res.json({ success: true, data: rows, total: countRow.total, page: pageNum, limit: limitNum });
} catch (e) {
    console.error('BSI transactions error:', e.message, e.stack);
    res.status(500).json({ success: false, message: 'Gagal ambil transaksi BSI: ' + e.message });
  }
});

// POST /api/treasurer/financial/transactions — create
router.post('/treasurer/financial/transactions', authenticateBendahara, async (req, res) => {
  try {
    await billing.ensureBillingTables();
    const tenantId = req.body.tenant_id || req.tenant_id || '';
    if (tenantId && !verifyTenantAccess(req, tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak' });
    }
    const { tanggal, jenis, kategori, akun, keterangan, nominal, no_bukti, foto_struk, foto_barang, status, items } = req.body;
    if (!tanggal || !jenis || !kategori || !nominal) {
      return res.status(400).json({ success: false, message: 'tanggal, jenis, kategori, nominal wajib' });
    }
    const trxStatus = status || (foto_struk ? 'approved' : 'pending');
    const result = await db.query(
      `INSERT INTO financial_transactions (tenant_id, tanggal, jenis, kategori, akun, keterangan, nominal, no_bukti, foto_struk, foto_barang, status, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [tenantId, tanggal, jenis, kategori, akun || null, keterangan || null, parseFloat(nominal), no_bukti || null, foto_struk || null, foto_barang || null, trxStatus, req.username || req.user?.username || '']
    );

    // Insert items if provided
    if (Array.isArray(items) && items.length > 0) {
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        await db.query(
          `INSERT INTO financial_transaction_items (transaction_id, no_urut, nama_barang, qty, harga, total)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [result.insertId, i + 1, it.nama_barang || '', parseFloat(it.qty) || 1, parseFloat(it.harga) || 0, parseFloat(it.total) || 0]
        );
      }
    }

    res.json({ success: true, message: 'Transaksi berhasil dicatat', id: result.insertId, status: trxStatus });
  } catch (e) {
    console.error('Create financial transaction error:', e);
    res.status(500).json({ success: false, message: 'Gagal menyimpan transaksi' });
  }
});

// PUT /api/treasurer/financial/transactions/:id — update
router.put('/treasurer/financial/transactions/:id', authenticateBendahara, async (req, res) => {
  try {
    await billing.ensureBillingTables();
    const { id } = req.params;
    const { tanggal, jenis, kategori, akun, keterangan, nominal, no_bukti, foto_struk, foto_barang, status, items } = req.body;
    const [existing] = await db.query('SELECT tenant_id FROM financial_transactions WHERE id = ?', [id]);
    if (!existing) return res.status(404).json({ success: false, message: 'Data tidak ditemukan' });
    if (existing.tenant_id && !verifyTenantAccess(req, existing.tenant_id)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak' });
    }
    const trxStatus = status || (existing.tenant_id === 'YPWILUTIM' ? 'approved' : (foto_struk ? 'approved' : 'pending'));
    await db.query(
      `UPDATE financial_transactions SET tanggal = ?, jenis = ?, kategori = ?, akun = ?, keterangan = ?, nominal = ?, no_bukti = ?, foto_struk = ?, foto_barang = ?, status = ? WHERE id = ?`,
      [tanggal, jenis, kategori, akun || null, keterangan || null, parseFloat(nominal), no_bukti || null, foto_struk || null, foto_barang || null, trxStatus, id]
    );

    // Sync items
    if (Array.isArray(items)) {
      await db.query('DELETE FROM financial_transaction_items WHERE transaction_id = ?', [id]);
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        await db.query(
          `INSERT INTO financial_transaction_items (transaction_id, no_urut, nama_barang, qty, harga, total)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [id, i + 1, it.nama_barang || '', parseFloat(it.qty) || 1, parseFloat(it.harga) || 0, parseFloat(it.total) || 0]
        );
      }
    }

    res.json({ success: true, message: 'Transaksi berhasil diperbarui', status: trxStatus });
  } catch (e) {
    console.error('Update financial transaction error:', e);
    res.status(500).json({ success: false, message: 'Gagal memperbarui transaksi' });
  }
});

// DELETE /api/treasurer/financial/transactions/:id — delete
router.delete('/treasurer/financial/transactions/:id', authenticateBendahara, async (req, res) => {
  try {
    await billing.ensureBillingTables();
    const { id } = req.params;
    const [existing] = await db.query('SELECT tenant_id FROM financial_transactions WHERE id = ?', [id]);
    if (!existing) return res.status(404).json({ success: false, message: 'Data tidak ditemukan' });
    if (existing.tenant_id && !verifyTenantAccess(req, existing.tenant_id)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak' });
    }
    await db.query('DELETE FROM financial_transactions WHERE id = ?', [id]);
    res.json({ success: true, message: 'Transaksi berhasil dihapus' });
  } catch (e) {
    console.error('Delete financial transaction error:', e);
    res.status(500).json({ success: false, message: 'Gagal menghapus transaksi' });
  }
});

// GET /api/treasurer/financial/pending?tenant_id=XXX — list pending transactions (untuk approval)
router.get('/treasurer/financial/pending', authenticateBendahara, async (req, res) => {
  try {
    await billing.ensureBillingTables();
    const { tenant_id } = req.query;
    const tenantId = tenant_id || req.tenant_id || '';
    const filter = tenantId ? 'WHERE tenant_id = ? AND status = ?' : 'WHERE status = ?';
    const params = tenantId ? [tenantId, 'pending'] : ['pending'];
    const [rows] = await db.query(`SELECT * FROM financial_transactions ${filter} ORDER BY created_at DESC LIMIT 100`, params);
    res.json({ success: true, data: rows || [] });
  } catch (e) {
    console.error('Get pending transactions error:', e);
    res.status(500).json({ success: false, message: 'Gagal mengambil data' });
  }
});

// PUT /api/treasurer/financial/transactions/:id/approve — approve pending transaction
router.put('/treasurer/financial/transactions/:id/approve', authenticateBendahara, async (req, res) => {
  try {
    await billing.ensureBillingTables();
    const { id } = req.params;
    const { catatan } = req.body;
    const [existing] = await db.query('SELECT * FROM financial_transactions WHERE id = ?', [id]);
    if (!existing) return res.status(404).json({ success: false, message: 'Data tidak ditemukan' });
    if (existing.tenant_id && !verifyTenantAccess(req, existing.tenant_id)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak' });
    }
    const newKeterangan = catatan ? (existing.keterangan || '' + '\n' + catatan) : existing.keterangan;
    await db.query(
      `UPDATE financial_transactions SET status = 'approved', keterangan = ? WHERE id = ?`,
      [newKeterangan, id]
    );
    res.json({ success: true, message: 'Transaksi disetujui' });
  } catch (e) {
    console.error('Approve transaction error:', e);
    res.status(500).json({ success: false, message: 'Gagal approve' });
  }
});

// PUT /api/treasurer/financial/transactions/:id/reject — reject pending transaction
router.put('/treasurer/financial/transactions/:id/reject', authenticateBendahara, async (req, res) => {
  try {
    await billing.ensureBillingTables();
    const { id } = req.params;
    const { catatan } = req.body;
    const [existing] = await db.query('SELECT * FROM financial_transactions WHERE id = ?', [id]);
    if (!existing) return res.status(404).json({ success: false, message: 'Data tidak ditemukan' });
    if (existing.tenant_id && !verifyTenantAccess(req, existing.tenant_id)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak' });
    }
    const newKeterangan = catatan ? (existing.keterangan || '' + '\n' + catatan) : existing.keterangan;
    await db.query(
      `UPDATE financial_transactions SET status = 'rejected', keterangan = ? WHERE id = ?`,
      [newKeterangan, id]
    );
    res.json({ success: true, message: 'Transaksi ditolak' });
  } catch (e) {
    console.error('Reject transaction error:', e);
    res.status(500).json({ success: false, message: 'Gagal reject' });
  }
});

// GET /api/treasurer/financial/summary?tenant_id=XXX&bulan=2026-09
router.get('/treasurer/financial/summary', authenticateBendahara, async (req, res) => {
  try {
    await billing.ensureBillingTables();
    const { tenant_id, bulan } = req.query;
    const tenantId = tenant_id || req.tenant_id || '';
    if (tenantId && !verifyTenantAccess(req, tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak' });
    }

    let dateFilter = '';
    const params = [tenantId];
    if (bulan) {
      dateFilter = ` AND tanggal BETWEEN '${bulan}-01' AND LAST_DAY('${bulan}-01')`;
    }

    const [rows] = await db.query(`
      SELECT jenis, COUNT(*) as jumlah, SUM(nominal) as total
      FROM financial_transactions
      WHERE tenant_id = ?${dateFilter}
      GROUP BY jenis
    `, params);
    const summary = Array.isArray(rows) ? rows : [];

    const totals = { beli: 0, bayar: 0, pemasukan: 0, pengeluaran: 0, net: 0 };
    summary.forEach(r => {
      if (totals[r.jenis] !== undefined) totals[r.jenis] = parseFloat(r.total) || 0;
      if (r.jumlah !== undefined) totals[r.jumlah] = r.jumlah;
    });
    totals.net = (totals.pemasukan + totals.beli) - (totals.bayar + totals.pengeluaran);

    // Breakdown by kategori
    const [byKategoriRows] = await db.query(`
      SELECT jenis, kategori, COUNT(*) as jumlah, SUM(nominal) as total
      FROM financial_transactions
      WHERE tenant_id = ?${dateFilter}
      GROUP BY jenis, kategori
      ORDER BY jenis, total DESC
    `, params);
    const byKategori = Array.isArray(byKategoriRows) ? byKategoriRows : [];

    // Count pending transactions
    const [pendingCount] = await db.query(
      `SELECT COUNT(*) as cnt FROM financial_transactions WHERE tenant_id = ?${dateFilter} AND status = 'pending'`,
      params
    );
    res.json({ success: true, totals, by_kategori: byKategori, pending_count: pendingCount[0]?.cnt || 0 });
  } catch (e) {
    console.error('Get financial summary error:', e);
    res.status(500).json({ success: false, message: 'Gagal mengambil ringkasan' });
  }
});

// GET /api/treasurer/financial/account-info?tenant_id=XXX — ambil info rekening tenant
router.get('/treasurer/financial/account-info', authenticateBendahara, async (req, res) => {
  try {
    await billing.ensureBillingTables();
    const tenantId = req.query.tenant_id || req.tenant_id || '';
    if (tenantId && !verifyTenantAccess(req, tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak' });
    }
    const [t] = await db.query(
      'SELECT tenant_id, nama_sekolah, nomor_rekening, bank_account_number, bank_account_name FROM tenants WHERE tenant_id = ?',
      [tenantId]
    );
    res.json({ success: true, data: t || null });
  } catch (e) {
    console.error('Get financial account info error:', e);
    res.status(500).json({ success: false, message: 'Gagal mengambil info rekening' });
  }
});

// PUT /api/treasurer/financial/account-info — simpan info rekening sekolah (tabel tenants)
router.put('/treasurer/financial/account-info', authenticateBendahara, async (req, res) => {
  try {
    const tenantId = req.body?.tenant_id || req.query.tenant_id || req.tenant_id || '';
    if (!tenantId || !verifyTenantAccess(req, tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak' });
    }
    const num = String(req.body?.bank_account_number || '').replace(/\s+/g, '').trim();
    const name = String(req.body?.bank_account_name || '').trim();
    if (!num) {
      return res.status(400).json({ success: false, message: 'Nomor rekening wajib diisi' });
    }
    await db.query(
      'UPDATE tenants SET bank_account_number = ?, bank_account_name = ?, nomor_rekening = ? WHERE tenant_id = ?',
      [num, name || null, num, tenantId]
    );
    res.json({ success: true, message: 'Informasi rekening sekolah tersimpan', data: { tenant_id: tenantId, bank_account_number: num, bank_account_name: name || null, nomor_rekening: num } });
  } catch (e) {
    console.error('Update financial account info error:', e);
    res.status(500).json({ success: false, message: 'Gagal menyimpan info rekening' });
  }
});

// === SPMB: Export VA pendaftar untuk dimasukkan ke BSI, lalu bagikan ke orang tua ===
function parseRincianBiayaMasuk(text) {
  try {
    const j = JSON.parse(text || '');
    if (j && Array.isArray(j.items)) return j.items;
  } catch (e) { /* format lama baris teks */ }
  return String(text || '').split('\n').map(l => l.trim()).filter(Boolean).map(line => {
    const idx = line.lastIndexOf('|');
    const nominalRaw = idx > 0 ? line.slice(idx + 1).replace(/[^0-9]/g, '') : '';
    return { keterangan: idx > 0 ? line.slice(0, idx).trim() : line, nominal: nominalRaw ? Number(nominalRaw) : 0, varian: 'semua', children: [] };
  });
}
function rincianItemTotalLocal(it) {
  if (Array.isArray(it.children) && it.children.length) return it.children.reduce((s, c) => s + (Number(c.nominal) || 0), 0);
  return Number(it.nominal) || 0;
}
function buildBiayaMasukLines(app) {
  const items = parseRincianBiayaMasuk(app.rincian_biaya).filter(it => {
    const v = it.varian || 'semua';
    return v === 'semua' || (app.jenis_kelamin === 'L' && v === 'ikhwan') || (app.jenis_kelamin === 'P' && v === 'akhwat');
  });
  const lines = [];
  items.forEach(it => {
    lines.push(`- ${it.keterangan || 'Item'}: Rp ${(rincianItemTotalLocal(it) || 0).toLocaleString('id-ID')}`);
    (it.children || []).forEach(ch => lines.push(`  ↳ ${ch.keterangan || 'Sub-rincian'}: Rp ${(Number(ch.nominal) || 0).toLocaleString('id-ID')}`));
  });
  const total = items.reduce((s, it) => s + rincianItemTotalLocal(it), 0);
  return { lines, total };
}

router.get('/treasurer/spmb-va/applicants', authenticateBendahara, async (req, res) => {
  try {
    const tenantId = req.query.tenant_id || req.user?.tenant_id || '';
    if (tenantId && !verifyTenantAccess(req, tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak' });
    }
    const rows = await db.query(
      `SELECT sa.id, sa.nama, sa.tenant_id, sa.va_number, sa.va_distributed_at, sa.status, sa.payment_status, sa.jenis_kelamin,
              w.wave_name, w.tahun_ajaran, t.nama_sekolah
       FROM spmb_student_applications sa
       LEFT JOIN spmb_waves w ON sa.wave_id = w.id
       LEFT JOIN tenants t ON t.tenant_id = sa.tenant_id
       WHERE sa.va_number IS NOT NULL AND sa.va_number <> ''
         ${tenantId ? 'AND sa.tenant_id = ?' : ''}
       ORDER BY sa.va_distributed_at IS NOT NULL ASC, sa.created_at DESC`,
      tenantId ? [tenantId] : []
    );
    res.json({ success: true, data: Array.isArray(rows) ? rows : [] });
  } catch (e) {
    console.error('List SPMB VA error:', e);
    res.status(500).json({ success: false, message: 'Gagal mengambil daftar VA pendaftar' });
  }
});

router.get('/treasurer/spmb-va/export.csv', authenticateBendahara, async (req, res) => {
  try {
    const tenantId = req.query.tenant_id || req.user?.tenant_id || '';
    if (tenantId && !verifyTenantAccess(req, tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak' });
    }
    const rows = await db.query(
      `SELECT sa.nama, sa.va_number, sa.no_wa_ortu, sa.status, sa.va_distributed_at, w.wave_name, w.tahun_ajaran, t.nama_sekolah
       FROM spmb_student_applications sa
       LEFT JOIN spmb_waves w ON sa.wave_id = w.id
       LEFT JOIN tenants t ON t.tenant_id = sa.tenant_id
       WHERE sa.va_number IS NOT NULL AND sa.va_number <> ''
         ${tenantId ? 'AND sa.tenant_id = ?' : ''}
       ORDER BY sa.created_at ASC`,
      tenantId ? [tenantId] : []
    );
    const esc = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
    const header = ['Nama Pendaftar', 'Nomor VA', 'Sekolah', 'Gelombang', 'Tahun Ajaran', 'No WA Orang Tua', 'Status Pendaftaran', 'Status Distribusi'];
    const lines = [header.map(esc).join(',')];
    (Array.isArray(rows) ? rows : []).forEach(r => {
      lines.push([r.nama, r.va_number, r.nama_sekolah, [r.tahun_ajaran, r.wave_name].filter(Boolean).join(' - '), r.tahun_ajaran, r.no_wa_ortu, r.status, r.va_distributed_at ? 'Sudah dibagikan' : 'Belum dibagikan'].map(esc).join(','));
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="spmb-va-${tenantId || 'all'}.csv"`);
    res.send(lines.join('\n'));
  } catch (e) {
    console.error('Export SPMB VA error:', e);
    res.status(500).json({ success: false, message: 'Gagal export VA' });
  }
});

router.post('/treasurer/spmb-va/distribute', authenticateBendahara, async (req, res) => {
  try {
    const tenantId = req.body?.tenant_id || req.query.tenant_id || '';
    if (!tenantId || !verifyTenantAccess(req, tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak' });
    }
    const ids = Array.isArray(req.body?.application_ids) ? req.body.application_ids.map(x => parseInt(x, 10)).filter(x => !isNaN(x)) : null;
    const rows = await db.query(
      `SELECT sa.id, sa.nama, sa.nama_orang_tua, sa.no_wa_ortu, sa.jenis_kelamin, sa.va_number, w.rincian_biaya, t.nama_sekolah
       FROM spmb_student_applications sa
       LEFT JOIN spmb_waves w ON sa.wave_id = w.id
       LEFT JOIN tenants t ON t.tenant_id = sa.tenant_id
       WHERE sa.tenant_id = ? AND sa.va_number IS NOT NULL AND sa.va_number <> '' AND sa.va_distributed_at IS NULL
         ${ids ? `AND sa.id IN (${ids.map(() => '?').join(',')})` : ''}`,
      ids ? [tenantId, ...ids] : [tenantId]
    );

    let distributed = 0;
    let waSent = 0;
    for (const app of (Array.isArray(rows) ? rows : [])) {
      const upd = await db.query('UPDATE spmb_student_applications SET va_distributed_at = NOW() WHERE id = ? AND va_distributed_at IS NULL', [app.id]);
      if (!upd || !upd.affectedRows) continue;
      distributed++;
      try {
        const { sendFreeMessage } = require('../utils/whatsappTemplate');
        const { lines, total } = buildBiayaMasukLines(app);
        const sapaan = app.nama_orang_tua ? `Assalamu'alaikum Ayah/Bunda ${app.nama_orang_tua},` : "Assalamu'alaikum Ayah/Bunda,";
        let msg = `${sapaan}\n\nVirtual Account (VA) pembayaran ${app.nama || 'anak Anda'} di ${app.nama_sekolah || 'sekolah kami'} telah aktif dan dapat digunakan:\nNomor VA: ${app.va_number}\nGunakan VA ini untuk semua pembayaran anak Anda.`;
        if (lines.length) msg += `\n\nRincian Biaya Masuk anak Anda:\n${lines.join('\n')}\nTotal Biaya Masuk: Rp ${total.toLocaleString('id-ID')}`;
        msg += `\n\nPantau tagihan Anda di Portal Orang Tua YPWI (masuk cukup dengan nomor WA ini). Terima kasih.`;
        await sendFreeMessage(app.no_wa_ortu, msg);
        waSent++;
      } catch (e) {
        console.error('[SPMB VA distribute WA]', e.message);
      }
    }
    res.json({ success: true, message: `${distributed} VA dibagikan ke orang tua (${waSent} WA terkirim)`, data: { distributed, waSent } });
  } catch (e) {
    console.error('Distribute SPMB VA error:', e);
    res.status(500).json({ success: false, message: 'Gagal membagikan VA' });
  }
});

// POST /api/treasurer/financial/ocr/receipt — OCR struk via Gemini, kembalikan JSON terstruktur
router.post('/treasurer/financial/ocr/receipt', authenticateBendahara, upload.single('image'), (err, req, res, next) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({ success: false, message: 'Ukuran file terlalu besar. Maksimal 10MB.' });
      }
      return res.status(400).json({ success: false, message: 'Upload file gagal: ' + err.message });
    }
    next(err);
   }, async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'File gambar wajib diupload' });
    }

    const mimeType = req.file.mimetype || 'image/jpeg';

    // ALWAYS save foto struk ke disk (walau OCR gagal, foto tetap tersimpan agar bisa input manual barang)
    const fs = require('fs');
    const path = require('path');
    const uploadsDir = path.join(__dirname, '../../public/uploads/struk');
    if (!fs.existsSync(uploadsDir)) {
      fs.mkdirSync(uploadsDir, { recursive: true });
    }
    const ext = path.extname(mimeType.replace('image/', '.'));
    const fileName = `struk_${Date.now()}_${Math.random().toString(36).substring(2, 8)}${ext}`;
    const filePath = path.join(uploadsDir, fileName);
    fs.writeFileSync(filePath, req.file.buffer);
    const fotoStrukPath = `/uploads/struk/${fileName}`;

    // OCR bisa gagal — foto tetap tersedia untuk pengisian manual
    let result = {};
    let items = [];
    let ocrError = null;
    try {
      result = await extractReceiptFromImage(req.file.buffer, mimeType);
      try { items = await extractReceiptItems(req.file.buffer, mimeType); } catch (e) { items = []; }
    } catch (e) {
      ocrError = e.message || 'OCR gagal';
      console.error('OCR receipt error:', e);
      result = {};
    }

    const autoTotal = Array.isArray(items) && items.length > 0
      ? items.reduce((sum, i) => sum + (parseFloat(i.total) || 0), 0)
      : (result.nominal ? parseFloat(result.nominal) : 0);

    res.json({
      success: true,
      message: ocrError ? 'Foto struk tersimpan; OCR gagal, silakan input manual barang' : 'OCR berhasil',
      data: result,
      items: Array.isArray(items) ? items : [],
      foto_struk: fotoStrukPath,
      auto_total: autoTotal,
      ocr_error: ocrError
    });
  } catch (error) {
    console.error('OCR receipt error:', error);
    res.status(500).json({ success: false, message: error.message || 'OCR gagal' });
  }
});

// ==================== ISAK 35 FINANCIAL REPORTS ====================
const ISAK35_JENIS_KATEGORI = {
  beli: 'aset',
  pemasukan: 'pendapatan',
  pengeluaran: 'beban',
  bayar: 'beban'
};

function classifyKelompokAkun(row, kategoriMap) {
  const fromCat = kategoriMap[row.kategori];
  if (fromCat) return fromCat;
  return ISAK35_JENIS_KATEGORI[row.jenis] || 'beban';
}

async function generateIsak35Report(tenantId, bulan) {
  const dateFilter = bulan ? ` AND tanggal BETWEEN '${bulan}-01' AND LAST_DAY('${bulan}-01')` : '';
  const params = [tenantId];

  // Load kategori -> kelompok_akun map (prefer tenant-specific over global)
  const [cats] = await db.query(
    'SELECT nama, kelompok_akun FROM financial_categories WHERE tenant_id = ? OR tenant_id IS NULL ORDER BY tenant_id DESC',
    [tenantId || null]
  );
  const kategoriMap = {};
  (Array.isArray(cats) ? cats : []).forEach(c => {
    if (c.kelompok_akun && !kategoriMap[c.nama]) kategoriMap[c.nama] = c.kelompok_akun;
  });

  const [txRows] = await db.query(
    `SELECT * FROM financial_transactions WHERE tenant_id = ?${dateFilter} ORDER BY tanggal`,
    params
  );
  const tx = Array.isArray(txRows) ? txRows : [];

  // Kas masuk dari penerimaan SPP/BOS yang lunas pada periode (kas masuk tidak tercatat di jurnal)
  let sppMasuk = 0;
  if (tenantId) {
    const bulanParam = bulan || '';
    const [bpIn] = await db.query(
      `SELECT COALESCE(SUM(keterangan_spp),0) as total FROM billing_payment bp
       JOIN students s ON bp.student_id=s.id
       WHERE bp.tenant_id=? AND bp.status='lunas' AND DATE_FORMAT(bp.tanggal_bayar,'%Y-%m')=?`,
      [tenantId, bulanParam]
    );
    sppMasuk = parseFloat(bpIn[0]?.total || 0);
  }

  const acc = { aset: 0, aset_tetap: 0, liabilitas: 0, pendapatan: 0, beban: 0, kas_masuk: 0, kas_keluar: 0 };

  tx.forEach(r => {
    const kg = classifyKelompokAkun(r, kategoriMap);
    const nominal = parseFloat(r.nominal) || 0;
    if (kg === 'aset') { acc.aset += nominal; acc.kas_keluar += nominal; }
    else if (kg === 'aset_tetap') { acc.aset_tetap += nominal; acc.kas_keluar += nominal; }
    else if (kg === 'liabilitas') acc.liabilitas += nominal;
    else if (kg === 'pendapatan') { acc.pendapatan += nominal; acc.kas_masuk += nominal; }
    else if (kg === 'beban') { acc.beban += nominal; acc.kas_keluar += nominal; }
  });

  acc.pendapatan += sppMasuk;
  acc.kas_masuk += sppMasuk;

  const totalAset = acc.aset + acc.aset_tetap;
  const laba = acc.pendapatan - acc.beban;
  const totalAsetNet = laba;

  // Aset neto periode sebelumnya (saldo akumulasi)
  let prevAsetNet = 0;
  if (tenantId) {
    const prevFilter = bulan ? ` AND tanggal < '${bulan}-01'` : '';
    const [prevTx] = await db.query(
      `SELECT SUM(CASE WHEN jenis='pemasukan' THEN nominal ELSE 0 END) as p,
              SUM(CASE WHEN jenis IN ('pengeluaran','bayar','beli') THEN nominal ELSE 0 END) as b
       FROM financial_transactions WHERE tenant_id = ?${prevFilter}`,
      [tenantId]
    );
    if (prevTx[0]) {
      prevAsetNet = parseFloat(prevTx[0].p || 0) - parseFloat(prevTx[0].b || 0);
    }
  }

  return {
    periode: bulan || 'semua',
    tenant_id: tenantId,
    posisi_keuangan: {
      aset_lancar: acc.aset,
      aset_tetap: acc.aset_tetap,
      total_aset: totalAset,
      liabilitas: acc.liabilitas,
      total_liabilitas: acc.liabilitas,
      aset_net_terbatas: 0,
      aset_net_tanpa_batas: totalAsetNet,
      total_aset_net: totalAsetNet,
      total: Math.abs(totalAset - acc.liabilitas - totalAsetNet)
    },
    laporan_aktivitas: {
      pendapatan: acc.pendapatan,
      beban: acc.beban,
      selisih: laba,
      perubahan_aset_net: laba
    },
    perubahan_aset_net: {
      awal: prevAsetNet,
      akhir: prevAsetNet + laba,
      perubahan: laba
    },
    arus_kas: {
      kas_masuk: acc.kas_masuk,
      kas_keluar: acc.kas_keluar,
      selisih: acc.kas_masuk - acc.kas_keluar
    },
    catatan: [
      'Laporan disusun otomatis dari jurnal transaksi keuangan (financial_transactions) sesuai ISAK 35.',
      'Kas masuk mencakup pemasukan + penerimaan kas (SPP/BOS lunas).',
      'Kas keluar mencakup pengeluaran, pembayaran, dan pembelian aset.',
      'Aset dikelompokkan: lancar (inventory/perlengkapan) vs tetap (peralatan/kendaraan).'
    ]
  };
}

// GET /api/treasurer/financial/report?isak=1&tenant_id=XXX&bulan=2026-09&format=xlsx|pdf
router.get('/treasurer/financial/report', authenticateBendahara, async (req, res) => {
  try {
    await billing.ensureBillingTables();
    const { tenant_id, bulan, format } = req.query;
    const tenantId = tenant_id || req.tenant_id || '';
    if (tenantId && !verifyTenantAccess(req, tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak' });
    }

    const report = await generateIsak35Report(tenantId, bulan || '');

    if (format === 'xlsx' || format === 'pdf') {
      return await exportIsak35(report, tenantId, bulan || 'all', format, res);
    }

    res.json({ success: true, data: report });
  } catch (e) {
    console.error('Generate financial report error:', e);
    res.status(500).json({ success: false, message: e.message || 'Gagal generate laporan' });
  }
});

async function exportIsak35(report, tenantId, bulan, format, res) {
  const label = bulan === 'all' ? 'SEMUA PERIODE' : bulan;
  const title = `Laporan Keuangan ISAK 35 - ${tenantId || 'SEKOLAH'} ${label}`;

  if (format === 'xlsx') {
    const xlsx = require('xlsx');
    const wb = xlsx.utils.book_new();
    const cols = ['A', 'B', 'C', 'D'];
    const makeSheet = (name, rows) => {
      const ws = xlsx.utils.aoa_to_sheet(rows);
      ws['!cols'] = [{ wch: 30 }, { wch: 20 }, { wch: 25 }, { wch: 25 }];
      xlsx.utils.book_append_sheet(wb, ws, name);
    };
    makeSheet('Posisi Keuangan', [['POSISI KEUANGAN' + title], [], ['Kelompok', 'Jumlah', '', ''],
      ['Aset Lancar', report.posisi_keuangan.aset_lancar, '', ''],
      ['Aset Tetap', report.posisi_keuangan.aset_tetap, '', ''],
      ['--- Total Aset', report.posisi_keuangan.total_aset, '', ''],
      ['Liabilitas', report.posisi_keuangan.liabilitas, '', ''],
      ['--- Total Liabilitas', report.posisi_keuangan.total_liabilitas, '', ''],
      ['Aset Neto Tanpa Batas', report.posisi_keuangan.aset_net_tanpa_batas, '', ''],
      ['Aset Neto Terbatas', report.posisi_keuangan.aset_net_terbatas, '', ''],
      ['--- Total Aset Neto', report.posisi_keuangan.total_aset_net, '', ''],
      ['KESEIMBANGAN', `=ABS(${report.posisi_keuangan.total})`, '', '']]);
    makeSheet('Laporan Aktivitas', [['LAPORAN AKTIVITAS' + ' ' + title], [],
      ['Pendapatan', report.laporan_aktivitas.pendapatan, '', ''],
      ['Beban', report.laporan_aktivitas.beban, '', ''],
      ['Selisih', report.laporan_aktivitas.selisih, '', ''],
      ['Perubahan Aset Neto', report.laporan_aktivitas.perubahan_aset_net, '', '']]);
    makeSheet('Perubahan Aset Neto', [['PERUBAHAN ASET NETO' + ' ' + title], [],
      ['Awal', report.perubahan_aset_net.awal, '', ''],
      ['Akhir', report.perubahan_aset_net.akhir, '', ''],
      ['Perubahan', report.perubahan_aset_net.perubahan, '', '']]);
    makeSheet('Arus Kas', [['ARUS KAS' + ' ' + title], [],
      ['Kas Masuk', report.arus_kas.kas_masuk, '', ''],
      ['Kas Keluar', report.arus_kas.kas_keluar, '', ''],
      ['Selisih', report.arus_kas.selisih, '', '']]);
    const notes = [['CATATAN ATAS LAPORAN']];
    (report.catatan || []).forEach(c => notes.push([c]));
    makeSheet('Catatan', notes);

    const buf = xlsx.write(wb, { bookType: 'xlsx', type: 'buffer' });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="laporan_isak35_${tenantId || 'semua'}_${bulan || 'all'}.xlsx"`);
    return res.send(buf);
  }

  if (format === 'pdf') {
    const PDFDocument = require('pdfkit');
    const doc = new PDFDocument({ margin: 50 });
    const chunks = [];
    const stream = require('stream');
    const pass = new stream.PassThrough();
    pass.on('data', c => chunks.push(c));
    pass.on('end', () => {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="laporan_isak35_${tenantId || 'semua'}_${bulan || 'all'}.pdf"`);
      res.send(Buffer.concat(chunks));
    });
    doc.on('data', c => pass.write(c));
    doc.on('end', () => pass.end());

    doc.fontSize(16).text('LAPORAN KEUANGAN', { align: 'center' });
    doc.fontSize(12).text(`ISAK 35 ${title}`, { align: 'center' });
    doc.moveDown();

    const fmt = v => 'Rp ' + (parseFloat(v) || 0).toLocaleString('id-ID');

    const table = (headline, rows) => {
      doc.fontSize(11).font('Helvetica-Bold').text(headline);
      doc.font('Helvetica').table(
        [['Keterangan', 'Jumlah', '', ''], ...rows],
        { columnsSize: [180, 90, 90, 90], columnCount: 4 }
      );
      doc.moveDown(6);
    };
    table('POSISI KEUANGAN', [
      ['Aset Lancar', fmt(report.posisi_keuangan.aset_lancar), '', ''],
      ['Aset Tetap', fmt(report.posisi_keuangan.aset_tetap), '', ''],
      ['Total Aset', fmt(report.posisi_keuangan.total_aset), '', ''],
      ['Liabilitas', fmt(report.posisi_keuangan.liabilitas), '', ''],
      ['Aset Neto (Tanpa + Terbatas)', fmt(report.posisi_keuangan.total_aset_net), '', '']
    ]);
    table('LAPORAN AKTIVITAS', [
      ['Pendapatan', fmt(report.laporan_aktivitas.pendapatan), '', ''],
      ['Beban', fmt(report.laporan_aktivitas.beban), '', ''],
      ['Selisih (Laba/Rugi)', fmt(report.laporan_aktivitas.selisih), '', ''],
      ['Perubahan Aset Neto', fmt(report.laporan_aktivitas.perubahan_aset_net), '', '']
    ]);
    table('PERUBAHAN ASET NETO', [
      ['Saldo Awal', fmt(report.perubahan_aset_net.awal), '', ''],
      ['Saldo Akhir', fmt(report.perubahan_aset_net.akhir), '', ''],
      ['Perubahan', fmt(report.perubahan_aset_net.perubahan), '', '']
    ]);
    table('ARUS KAS', [
      ['Kas Masuk', fmt(report.arus_kas.kas_masuk), '', ''],
      ['Kas Keluar', fmt(report.arus_kas.kas_keluar), '', ''],
      ['Selisih', fmt(report.arus_kas.selisih), '', '']
    ]);
    doc.addPage();
    doc.fontSize(11).font('Helvetica-Bold').text('CATATAN ATAS LAPORAN');
    doc.font('Helvetica');
    (report.catatan || []).forEach((c, i) => doc.text(`${i + 1}. ${c}`));
    doc.end();
  }
}

// ============================================================
// UNIFIED PAYROLL API - With tenant filtering & 3-tier hierarchy
// ============================================================
const SALARY_COMPONENTS = [
  'kafalah_pokok', 'tunj_keluarga_istri', 'tunj_keluarga_anak', 'tunj_struktural',
  'tunj_fungsional', 'tunj_transportasi', 'tunj_kedatangan', 'tunj_tidak_pulang_cepat',
  'tunj_uang_makan', 'kjm', 'tunj_prestasi_kinerja', 'tunj_apresiasi', 'tunj_pembina',
  'tunj_jam_mengajar', 'pot_luar_tanggungan', 'pot_durasi_simt', 'pot_tawun', 'pot_piutang'
];

// GET /treasurer/payroll-unified - Unified payroll with tenant filtering
router.get('/treasurer/payroll-unified', authenticateOperator, async (req, res) => {
  try {
    const tenantId = req.query.tenant_id || null;
    const bulan = parseInt(req.query.bulan) || (new Date().getMonth() + 1);
    const tahun = parseInt(req.query.tahun) || new Date().getFullYear();
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 50;
    const offset = (page - 1) * limit;

    // Determine effective tenant filter (YPWILUTIM = all, others = unit only).
    // Non-central callers are restricted to their assigned units; an explicit
    // tenant_id is rejected unless the caller is allowed to access it.
    let effectiveTenantId = tenantId;
    const allowedTenants = getAllowedTenants(req);
    if (allowedTenants !== null) {
      if (tenantId) {
        if (!allowedTenants.includes(tenantId)) {
          return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
        }
      } else if (allowedTenants.length > 0) {
        effectiveTenantId = allowedTenants[0];
      } else {
        return res.status(403).json({ success: false, message: 'Akses ditolak: tidak ada unit yang ditugaskan' });
      }
    }

    // Get central defaults (YPWILUTIM settings)
    let centralSettings = {};
    try {
      const centralRows = await db.query(
        "SELECT setting_name, setting_value FROM salary_settings WHERE level = 'central' AND tenant_id = 'YPWILUTIM'",
        []
      );
      (centralRows || []).forEach(row => { centralSettings[row.setting_name] = parseFloat(row.setting_value) || 0; });
    } catch (e) { /* table may not exist yet */ }

    // Get school overrides for non-YPWILUTIM tenants
    let schoolSettings = {};
    if (effectiveTenantId && effectiveTenantId !== 'YPWILUTIM') {
      try {
        const schoolRows = await db.query(
          "SELECT setting_name, setting_value FROM salary_settings WHERE level = 'school' AND tenant_id = ? AND is_override = 1",
          [effectiveTenantId]
        );
        (schoolRows || []).forEach(row => { schoolSettings[row.setting_name] = parseFloat(row.setting_value) || 0; });
      } catch (e) { /* table may not exist yet */ }
    }

    // Get individual overrides
    let individualSettingsMap = {};
    try {
      const individualRows = await db.query(
        "SELECT teacher_id, setting_name, setting_value FROM salary_settings WHERE level = 'individual' AND tenant_id = ?",
        [effectiveTenantId || 'YPWILUTIM']
      );
      (individualRows || []).forEach(row => {
        if (!individualSettingsMap[row.teacher_id]) individualSettingsMap[row.teacher_id] = {};
        individualSettingsMap[row.teacher_id][row.setting_name] = parseFloat(row.setting_value) || 0;
      });
    } catch (e) { /* table may not exist yet */ }

    // Query teachers with tenant filtering
    let teacherQuery = `
      SELECT t.id, t.nama, t.nik, t.status_kepegawaian, t.gaji_pokok, t.tunj_kinerja, t.tunj_umum,
             t.tunj_istri, t.tunj_anak, t.tunj_kepala_sekolah, t.tunj_wali_kelas, t.honor_bendahara,
             t.tunj_kehadiran, ta.tenant_id, tn.nama_sekolah
      FROM teachers t
      JOIN teacher_assignments ta ON t.id = ta.teacher_id
      JOIN tenants tn ON ta.tenant_id = tn.tenant_id
      WHERE t.status_aktif = 1
    `;
    let teacherParams = [];
    if (effectiveTenantId) {
      teacherQuery += ' AND ta.tenant_id = ?';
      teacherParams.push(effectiveTenantId);
    }
    teacherQuery += ' ORDER BY tn.nama_sekolah ASC, t.nama ASC LIMIT ? OFFSET ?';
    teacherParams.push(limit, offset);

    const teachers = await db.query(teacherQuery, teacherParams);

    // Count query
    let countQuery = `
      SELECT COUNT(*) as total FROM teachers t
      JOIN teacher_assignments ta ON t.id = ta.teacher_id
      WHERE t.status_aktif = 1
    `;
    let countParams = [];
    if (effectiveTenantId) {
      countQuery += ' AND ta.tenant_id = ?';
      countParams.push(effectiveTenantId);
    }
    const countResult = await db.query(countQuery, countParams);
    const total = countResult[0]?.total || 0;

    // Build result with hierarchy applied
    const result = teachers.map(t => {
      const individual = individualSettingsMap[t.id] || {};
      const getVal = (comp, fallback) => {
        if (individual[comp] !== undefined) return individual[comp];
        if (schoolSettings[comp] !== undefined) return schoolSettings[comp];
        if (centralSettings[comp] !== undefined) return centralSettings[comp];
        return fallback;
      };

      const gaji_pokok = getVal('gaji_pokok', parseFloat(t.gaji_pokok) || 0);
      const tunj_kinerja = getVal('tunj_kinerja', parseFloat(t.tunj_kinerja) || 0);
      const tunj_umum = getVal('tunj_umum', parseFloat(t.tunj_umum) || 0);
      const tunj_istri = getVal('tunj_istri', parseFloat(t.tunj_istri) || 0);
      const tunj_anak = getVal('tunj_anak', parseFloat(t.tunj_anak) || 0);
      const tunj_kepala_sekolah = getVal('tunj_kepala_sekolah', parseFloat(t.tunj_kepala_sekolah) || 0);
      const tunj_wali_kelas = getVal('tunj_wali_kelas', parseFloat(t.tunj_wali_kelas) || 0);
      const honor_bendahara = getVal('honor_bendahara', parseFloat(t.honor_bendahara) || 0);
      const tunj_kehadiran = getVal('tunj_kehadiran', parseFloat(t.tunj_kehadiran) || 0);

      // Additional components from settings
      const tunj_keluarga_istri = getVal('tunj_keluarga_istri', 0);
      const tunj_keluarga_anak = getVal('tunj_keluarga_anak', 0);
      const tunj_struktural = getVal('tunj_struktural', 0);
      const tunj_fungsional = getVal('tunj_fungsional', 0);
      const tunj_transportasi = getVal('tunj_transportasi', 0);
      const tunj_kedatangan = getVal('tunj_kedatangan', 0);
      const tunj_tidak_pulang_cepat = getVal('tunj_tidak_pulang_cepat', 0);
      const tunj_uang_makan = getVal('tunj_uang_makan', 0);
      const kjm = getVal('kjm', 0);
      const tunj_prestasi_kinerja = getVal('tunj_prestasi_kinerja', 0);
      const tunj_apresiasi = getVal('tunj_apresiasi', 0);
      const tunj_pembina = getVal('tunj_pembina', 0);
      const tunj_jam_mengajar = getVal('tunj_jam_mengajar', 0);
      const pot_luar_tanggungan = getVal('pot_luar_tanggungan', 0);
      const pot_durasi_simt = getVal('pot_durasi_simt', 0);
      const pot_tawun = getVal('pot_tawun', 0);
      const pot_piutang = getVal('pot_piutang', 0);

      const totalPendapatan = gaji_pokok + tunj_kinerja + tunj_umum + tunj_istri + tunj_anak +
        tunj_kepala_sekolah + tunj_wali_kelas + honor_bendahara + tunj_kehadiran +
        tunj_keluarga_istri + tunj_keluarga_anak + tunj_struktural + tunj_fungsional +
        tunj_transportasi + tunj_kedatangan + tunj_tidak_pulang_cepat + tunj_uang_makan +
        kjm + tunj_prestasi_kinerja + tunj_apresiasi + tunj_pembina + tunj_jam_mengajar;

      const totalPotongan = pot_luar_tanggungan + pot_durasi_simt + pot_tawun + pot_piutang;
      const totalGaji = totalPendapatan - totalPotongan;

      return {
        id: t.id,
        nama: t.nama,
        nik: t.nik || '',
        tenant_id: t.tenant_id,
        nama_sekolah: t.nama_sekolah,
        status_kepegawaian: t.status_kepegawaian,
        // Income components
        gaji_pokok,
        tunj_kinerja,
        tunj_umum,
        tunj_istri,
        tunj_anak,
        tunj_kepala_sekolah,
        tunj_wali_kelas,
        honor_bendahara,
        tunj_kehadiran,
        tunj_keluarga_istri,
        tunj_keluarga_anak,
        tunj_struktural,
        tunj_fungsional,
        tunj_transportasi,
        tunj_kedatangan,
        tunj_tidak_pulang_cepat,
        tunj_uang_makan,
        kjm,
        tunj_prestasi_kinerja,
        tunj_apresiasi,
        tunj_pembina,
        tunj_jam_mengajar,
        // Deductions
        pot_luar_tanggungan,
        pot_durasi_simt,
        pot_tawun,
        pot_piutang,
        // Totals
        total_pendapatan: totalPendapatan,
        total_potongan: totalPotongan,
        total_gaji: totalGaji,
        // Override info
        has_individual_override: !!individualSettingsMap[t.id],
        has_school_override: Object.keys(schoolSettings).length > 0,
        has_central_settings: Object.keys(centralSettings).length > 0
      };
    });

    res.json({
      success: true,
      data: result,
      total: total,
      page: page,
      limit: limit,
      filters: { tenant_id: effectiveTenantId, bulan, tahun },
      central_defaults: centralSettings
    });
  } catch (e) {
    console.error('Unified payroll error:', e);
    res.status(500).json({ success: false, message: 'Error fetching unified payroll: ' + e.message });
  }
});

// GET /treasurer/salary-settings - Get salary settings at all levels
router.get('/treasurer/salary-settings', authenticateOperator, async (req, res) => {
  try {
    const tenantId = req.query.tenant_id || '';
    const teacherId = req.query.teacher_id || null;
    const level = req.query.level || null;

    // Authorize: non-central callers may only read salary settings for the
    // units they are assigned to.
    const allowedTenants = getAllowedTenants(req);
    if (allowedTenants !== null) {
      if (tenantId && !allowedTenants.includes(tenantId)) {
        return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
      }
      if (!tenantId && allowedTenants.length === 0) {
        return res.json({ success: true, data: [] });
      }
    }

    let query = 'SELECT * FROM salary_settings WHERE 1=1';
    let params = [];
    if (level) { query += ' AND level = ?'; params.push(level); }
    if (tenantId) { query += ' AND tenant_id = ?'; params.push(tenantId); }
    else if (allowedTenants !== null) {
      query += ` AND tenant_id IN (${allowedTenants.map(() => '?').join(',')})`;
      params.push(...allowedTenants);
    }
    if (teacherId) { query += ' AND teacher_id = ?'; params.push(teacherId); }
    query += ' ORDER BY level, setting_name';
    const rows = await db.query(query, params);
    res.json({ success: true, data: rows || [] });
  } catch (e) {
    console.error('Salary settings error:', e);
    res.status(500).json({ success: false, message: 'Error fetching salary settings: ' + e.message });
  }
});

// POST /treasurer/salary-settings - Update salary settings
router.post('/treasurer/salary-settings', authenticateOperator, async (req, res) => {
  try {
    const { level, tenant_id, teacher_id, settings } = req.body;
    if (!level || !tenant_id || !settings) {
      return res.status(400).json({ success: false, message: 'level, tenant_id, settings required' });
    }

    // Validate access
    const isYpwilutim = req.user.assignments?.some(a => a.tenant_id === 'YPWILUTIM');
    if (level === 'central' && !isYpwilutim) {
      return res.status(403).json({ success: false, message: 'Hanya admin pusat yang boleh mengatur central settings' });
    }
    if (level === 'school' && !isYpwilutim && req.user.assignments?.every(a => a.tenant_id !== tenant_id)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
    }
    if (level === 'individual' && req.user.assignments?.every(a => a.tenant_id !== tenant_id)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
    }

    // Upsert settings
    let saved = 0;
    for (const [name, value] of Object.entries(settings)) {
      try {
        await db.query(
          `INSERT INTO salary_settings (level, tenant_id, teacher_id, setting_name, setting_value, is_override)
           VALUES (?, ?, ?, ?, ?, 1)
           ON DUPLICATE KEY UPDATE setting_value = ?, is_override = 1`,
          [level, tenant_id, teacher_id || null, name, value, value]
        );
        saved++;
      } catch (e) {
        console.error('Save setting error:', e.message);
      }
    }
    res.json({ success: true, message: `${saved} settings saved`, saved });
  } catch (e) {
    console.error('Salary settings save error:', e);
    res.status(500).json({ success: false, message: 'Error saving salary settings: ' + e.message });
  }
});

// GET /treasurer/spmb-transactions - Get SPMB income/expense transactions
// Supports both Bendahara Sekolah (own school) and Bendahara Pusat (all schools)
router.get('/treasurer/spmb-transactions', authenticateSpmbBendaharaSekolah, async (req, res) => {
  try {
    const tenantId = req.query.tenant_id || null;
    const type = req.query.type || null;
    const startDate = req.query.start_date || null;
    const endDate = req.query.end_date || null;
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 50;
    const offset = (page - 1) * limit;

    // Determine effective tenant based on role
    let effectiveTenantId = tenantId;
    
    // Check if user is Bendahara Pusat (can access all)
    const isBendaharaPusat = spmbBendaharaPusatCanAccess(req, null);
    
    if (isBendaharaPusat) {
      // Bendahara Pusat can access all tenants, no restriction
      if (!tenantId) {
        effectiveTenantId = null; // All tenants
      }
    } else {
      // Bendahara Sekolah - restricted to their school
      const sekolahTenant = getSpmbBendaharaSekolahTenant(req);
      if (sekolahTenant) {
        if (tenantId) {
          // Check if requested tenant matches their school
          const allowedTenants = Array.isArray(sekolahTenant) ? sekolahTenant : [sekolahTenant];
          if (!allowedTenants.includes(tenantId)) {
            return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
          }
        }
        effectiveTenantId = Array.isArray(sekolahTenant) ? sekolahTenant[0] : sekolahTenant;
      } else if (!tenantId) {
        return res.status(403).json({ success: false, message: 'Akses ditolak: tidak ada unit sekolah yang ditugaskan' });
      }
    }

    let query = 'SELECT * FROM spmb_transactions WHERE 1=1';
    let params = [];
    if (effectiveTenantId) { query += ' AND tenant_id = ?'; params.push(effectiveTenantId); }
    if (type) { query += ' AND transaction_type = ?'; params.push(type); }
    if (startDate) { query += ' AND transaction_date >= ?'; params.push(startDate); }
    if (endDate) { query += ' AND transaction_date <= ?'; params.push(endDate); }
    query += ' ORDER BY transaction_date DESC LIMIT ? OFFSET ?';
    params.push(limit, offset);

    const rows = await db.query(query, params);

    // Summary
    let summaryQuery = 'SELECT transaction_type, SUM(amount) as total FROM spmb_transactions WHERE 1=1';
    let summaryParams = [];
    if (effectiveTenantId) { summaryQuery += ' AND tenant_id = ?'; summaryParams.push(effectiveTenantId); }
    if (startDate) { summaryQuery += ' AND transaction_date >= ?'; summaryParams.push(startDate); }
    if (endDate) { summaryQuery += ' AND transaction_date <= ?'; summaryParams.push(endDate); }
    summaryQuery += ' GROUP BY transaction_type';
    const summaryRows = await db.query(summaryQuery, summaryParams);

    const summary = { income: 0, expense: 0 };
    (summaryRows || []).forEach(r => {
      if (r.transaction_type === 'income') summary.income = parseFloat(r.total) || 0;
      if (r.transaction_type === 'expense') summary.expense = parseFloat(r.total) || 0;
    });
    summary.balance = summary.income - summary.expense;

    res.json({ success: true, data: rows || [], summary, filters: { tenant_id: effectiveTenantId, type, start_date: startDate, end_date: endDate } });
  } catch (e) {
    console.error('SPMB transactions error:', e);
    res.status(500).json({ success: false, message: 'Error fetching SPMB transactions: ' + e.message });
  }
});

// POST /treasurer/spmb-transactions - Create SPMB transaction
// Bendahara Sekolah can create for their school, Bendahara Pusat can create for any school
router.post('/treasurer/spmb-transactions', authenticateSpmbBendaharaSekolah, async (req, res) => {
  try {
    const { tenant_id, transaction_type, category, amount, description, transaction_date, application_id } = req.body;
    if (!tenant_id || !transaction_type || !category || !amount || !transaction_date) {
      return res.status(400).json({ success: false, message: 'tenant_id, transaction_type, category, amount, transaction_date required' });
    }

    // Check access based on role
    const isBendaharaPusat = spmbBendaharaPusatCanAccess(req, tenant_id);
    const sekolahTenant = getSpmbBendaharaSekolahTenant(req);
    
    if (!isBendaharaPusat) {
      // Bendahara Sekolah - can only create for their school
      const allowedTenants = Array.isArray(sekolahTenant) ? sekolahTenant : (sekolahTenant ? [sekolahTenant] : []);
      if (!allowedTenants.includes(tenant_id)) {
        return res.status(403).json({ success: false, message: 'Akses ditolak untuk tenant ini' });
      }
    }
    // Bendahara Pusat can create for any tenant (already checked by middleware)

    const createdBy = req.user.guru_id || null;
    await db.query(
      'INSERT INTO spmb_transactions (tenant_id, transaction_type, category, amount, description, transaction_date, created_by, application_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [tenant_id, transaction_type, category, amount, description || null, transaction_date, createdBy, application_id || null]
    );
    if (application_id && transaction_type === 'income') {
      await db.query("UPDATE spmb_student_applications SET payment_status = 'paid', payment_amount = ? WHERE id = ?", [amount, application_id]);
    }
    res.json({ success: true, message: 'Transaksi SPMB berhasil disimpan' });
  } catch (e) {
    console.error('SPMB transaction create error:', e);
    res.status(500).json({ success: false, message: 'Error creating SPMB transaction: ' + e.message });
  }
});

module.exports = router
