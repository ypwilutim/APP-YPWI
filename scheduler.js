const cron = require('node-cron');
const fs = require('fs');
const path = require('path');
const os = require('os');

// Lock file to prevent cron job overlap
const LOCK_DIR = path.join(os.tmpdir(), 'ypwi-scheduler-locks');
const ensureLockDir = () => {
  if (!fs.existsSync(LOCK_DIR)) {
    fs.mkdirSync(LOCK_DIR, { recursive: true });
  }
};

function acquireLock(jobName) {
  ensureLockDir();
  const lockFile = path.join(LOCK_DIR, `${jobName}.lock`);
  // If lock file exists and process is still running, another instance is running
  if (fs.existsSync(lockFile)) {
    try {
      const pid = parseInt(fs.readFileSync(lockFile, 'utf8').trim(), 10);
      process.kill(pid, 0); // Check if process exists
      console.log(`[CRON] Lock exists for ${jobName}, PID ${pid} is running. Skipping.`);
      return false;
    } catch (e) {
      // Stale lock file (process died), remove it
      fs.unlinkSync(lockFile);
    }
  }
  // Create lock file with current PID
  fs.writeFileSync(lockFile, process.pid.toString());
  return true;
}

function releaseLock(jobName) {
  const lockFile = path.join(LOCK_DIR, `${jobName}.lock`);
  if (fs.existsSync(lockFile)) {
    fs.unlinkSync(lockFile);
  }
}
const db = require('./db');
const { sendBillTemplate, formatPhoneNumber } = require('./src/utils/whatsappTemplate');
const { generateBilling, recalcTenant } = require('./src/utils/billing');
const axios = require('axios');

// Ensure settings table exists on startup
async function initBillSettings() {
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

  // Create auto-billing report table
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
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
}

function getIndonesianMonthName(date) {
  const months = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  return months[date.getMonth()];
}

function getCurrentPeriode() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

async function ensureBillingTables() {
  // Ensure tagihan_siswa table exists
  await db.query(`
    CREATE TABLE IF NOT EXISTS tagihan_siswa (
      id INT AUTO_INCREMENT PRIMARY KEY,
      student_id INT NOT NULL,
      tenant_id INT NOT NULL,
      periode VARCHAR(20) NOT NULL,
      jumlah_tagihan DECIMAL(10,2) DEFAULT 0,
      status ENUM('terkirim', 'gagal', 'diterima') DEFAULT 'terkirim',
      message_id VARCHAR(100),
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY unique_tagihan (student_id, periode)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  // Create auto-billing report table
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
}

// Run at 00:00 - Generate billing only
async function runAutoBillGeneration() {
  if (!acquireLock('auto_bill_generation')) {
    console.log('[BILL_GEN] Previous run still in progress, skipping.');
    return;
  }
  try {
    await ensureBillingTables();

    const now = new Date();
    const today = now.getDate();
    const periode = getCurrentPeriode();

    // Check if billing already generated this month
    const alreadyGenerated = await db.query(
      'SELECT COUNT(*) as count FROM auto_billing_reports WHERE periode = ?',
      [periode]
    );

    if (alreadyGenerated[0].count > 0) {
      console.log('[BILL_GEN] Billing already generated this month, skipping...');
      return;
    }

    // Generate billing for all tenants
    console.log('[BILL_GEN] Generating billing for all tenants...');
    const tenants = await db.query('SELECT tenant_id FROM tenants');
    let successCount = 0;
    let failCount = 0;

    for (const tenant of tenants) {
      try {
        await generateBilling(tenant.tenant_id);
        await recalcTenant(tenant.tenant_id);
        console.log(`[BILL_GEN] Billing generated for tenant ${tenant.tenant_id}`);
        successCount++;
      } catch (err) {
        console.error(`[BILL_GEN] Billing failed for tenant ${tenant.tenant_id}:`, err.message);
        failCount++;
      }
    }

    console.log(`[BILL_GEN] Completed: ${successCount} tenants processed, ${failCount} failed`);
  } catch (err) {
    console.error('[BILL_GEN] Error:', err.message);
  } finally {
    releaseLock('auto_bill_generation');
  }
}

// Run at 07:00 - Send WhatsApp messages
async function runAutoBillReminder() {
  if (!acquireLock('auto_bill_reminder')) {
    console.log('[BILL_REMINDER] Previous run still in progress, skipping.');
    return;
  }
  try {
    await ensureBillingTables();

    // Get settings
    const settings = await db.query('SELECT send_day, due_day, is_enabled FROM bill_settings LIMIT 1');
    if (!settings.length || !settings[0].is_enabled) {
      console.log('[BILL_REMINDER] Auto bill sending is disabled, skipping...');
      return;
    }

    const now = new Date();
    const today = now.getDate();
    const sendDay = settings[0].send_day;

    // Only run on send day
    if (today !== sendDay) {
      console.log(`[BILL_REMINDER] Today is ${today}, scheduled day is ${sendDay}, skipping...`);
      return;
    }

    const periode = getCurrentPeriode();
    const dueDay = settings[0].due_day;
    const jatuhTempo = `${String(dueDay).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;

    // Check if already sent this month
    const alreadySent = await db.query(
      'SELECT COUNT(*) as count FROM auto_billing_reports WHERE periode = ? AND status IN ("terkirim", "gagal", "no_wa")',
      [periode]
    );

    if (alreadySent[0].count > 0) {
      console.log('[BILL_REMINDER] Bill already sent this month, skipping...');
      return;
    }

    // Get students with saldo < 0 (tunggakan) AND have VA number
    console.log('[BILL_REMINDER] Getting students with arrears and VA...');
    const studentsWithArrears = await db.query(`
      SELECT s.id, s.nama_siswa, s.tenant_id, s.va_number, s.class_id,
        c.nama_kelas, c.tingkatan, tn.nama_sekolah,
        p.no_wa as parent_wa, p.nama_orang_tua,
        ss.saldo
      FROM saldo_siswa ss
      JOIN students s ON ss.student_id = s.id
      JOIN tenants tn ON s.tenant_id = tn.tenant_id
      LEFT JOIN parents p ON s.parent_id = p.id
      LEFT JOIN classes c ON s.class_id = c.id
      WHERE ss.saldo < 0 AND s.status = 'aktif'
        AND s.va_number IS NOT NULL AND s.va_number != ''
      ORDER BY tn.nama_sekolah ASC, s.nama_siswa ASC
    `);

    console.log(`[BILL_REMINDER] Found ${studentsWithArrears.length} students with arrears`);

    // Get treasurer phone for each tenant
    console.log('[BILL_REMINDER] Sending WhatsApp messages...');
    const treasurerPhones = {};
    for (const student of studentsWithArrears) {
      if (!treasurerPhones[student.tenant_id]) {
        const [bendahara] = await db.query(
          `SELECT t.no_wa FROM teacher_assignments ta
           JOIN teachers t ON ta.teacher_id = t.id
           WHERE ta.tenant_id = ? AND ta.jabatan_di_unit = 'bendahara'
           LIMIT 1`,
          [student.tenant_id]
        );
        treasurerPhones[student.tenant_id] = bendahara?.no_wa || '';
      }
    }

    let sentCount = 0;
    let failCount = 0;
    let noWaCount = 0;

    // Send WA messages
    for (const student of studentsWithArrears) {
      const saldoVal = parseFloat(student.saldo || 0);
      const jumlahTagihan = Math.abs(saldoVal);

      // Skip if no WA number
      if (!student.parent_wa) {
        noWaCount++;
        await db.query(
          `INSERT INTO auto_billing_reports (tenant_id, periode, student_id, nama_siswa, no_wa, saldo, status, error_message)
           VALUES (?, ?, ?, ?, ?, ?, 'no_wa', 'Tidak memiliki nomor WA')`,
          [student.tenant_id, periode, student.id, student.nama_siswa, student.parent_wa, saldoVal]
        );
        console.log(`[BILL_REMINDER] SKIP (no WA): ${student.nama_siswa}`);
        continue;
      }

      try {
        const formattedPhone = formatPhoneNumber(student.parent_wa);
        if (!formattedPhone) {
          noWaCount++;
          await db.query(
            `INSERT INTO auto_billing_reports (tenant_id, periode, student_id, nama_siswa, no_wa, saldo, status, error_message)
             VALUES (?, ?, ?, ?, ?, ?, 'no_wa', 'Format nomor WA tidak valid')`,
            [student.tenant_id, periode, student.id, student.nama_siswa, student.parent_wa, saldoVal]
          );
          console.log(`[BILL_REMINDER] SKIP (invalid WA): ${student.nama_siswa}`);
          continue;
        }

        const namaSekolah = student.nama_sekolah || '';
        const teleponBendahara = treasurerPhones[student.tenant_id] || '';
        // Add + prefix for WhatsApp click-to-chat link
        const teleponBendaharaFormatted = teleponBendahara ? `+${teleponBendahara.replace(/[^0-9]/g, '')}` : '';
        const infoSekolah = teleponBendaharaFormatted ? `${namaSekolah} - ${teleponBendaharaFormatted}` : namaSekolah;

        const vaRaw = (student.va_number || '').replace(/[^0-9]/g, '');
        const vaNumber = vaRaw ? `BSI ${vaRaw}` : '-';
        const kelas = student.nama_kelas || (student.tingkatan ? `Kelas ${student.tingkatan}` : '-');

        const result = await sendBillTemplate(formattedPhone, {
          nama_siswa: student.nama_siswa,
          bulan: getIndonesianMonthName(now),
          jumlah_tagihan: `Rp ${jumlahTagihan.toLocaleString('id-ID')}`,
          tanggal_jatuh_tempo: jatuhTempo,
          nomor_rekening: vaNumber,
          nama_penerima: (student.nama_siswa || '').replace(/,/g, ' '),
          kelas: kelas,
          nama_siswa_2: student.nama_siswa,
          info_sekolah: infoSekolah,
          nama_sekolah: namaSekolah,
          va_raw: vaRaw
        }, 'tagihan_spp_bsi');

        await db.query(
          `INSERT INTO auto_billing_reports (tenant_id, periode, student_id, nama_siswa, no_wa, saldo, status, message_id)
           VALUES (?, ?, ?, ?, ?, ?, 'terkirim', ?)`,
          [student.tenant_id, periode, student.id, student.nama_siswa, student.parent_wa, saldoVal, result.messageId]
        );

        // Also insert to tagihan_siswa for compatibility
        await db.query(
          `INSERT IGNORE INTO tagihan_siswa (student_id, tenant_id, periode, jumlah_tagihan, status, message_id)
           VALUES (?, ?, ?, ?, 'terkirim', ?)`,
          [student.id, student.tenant_id, periode, jumlahTagihan, result.messageId]
        );

        sentCount++;
        console.log(`[BILL_REMINDER] SENT: ${student.nama_siswa} (${formattedPhone})`);
      } catch (error) {
        failCount++;
        await db.query(
          `INSERT INTO auto_billing_reports (tenant_id, periode, student_id, nama_siswa, no_wa, saldo, status, error_message)
           VALUES (?, ?, ?, ?, ?, ?, 'gagal', ?)`,
          [student.tenant_id, periode, student.id, student.nama_siswa, student.parent_wa, saldoVal, error.message]
        );
        console.error(`[BILL_REMINDER] FAILED: ${student.nama_siswa} - ${error.message}`);
      }
    }

    console.log(`[BILL_REMINDER] Completed: ${sentCount} sent, ${failCount} failed, ${noWaCount} no WA`);
    
    // Send failure notification if there are failures
    if (failCount > 0 || noWaCount > 0) {
      await sendAutoBillingNotification(periode, sentCount, failCount, noWaCount);
    }
  } catch (err) {
    console.error('[BILL_REMINDER] Error:', err.message);
    // Send critical error notification
    await sendAutoBillingNotification(periode, 0, 0, 0, err.message);
  } finally {
    releaseLock('auto_bill_reminder');
  }
}

// Send notification to admin about auto billing results
async function sendAutoBillingNotification(periode, sentCount, failCount, noWaCount, errorMessage = null) {
  try {
    // Get admin/phone numbers for notification
    const admins = await db.query(`
      SELECT t.no_wa FROM teacher_assignments ta
      JOIN teachers t ON ta.teacher_id = t.id
      WHERE ta.jabatan_di_unit IN ('bendahara', 'admin', 'kepala_sekolah')
      AND t.no_wa IS NOT NULL AND t.no_wa != ''
      LIMIT 5
    `);
    
    let message;
    if (errorMessage) {
      message = `[ALERT] Auto Billing GAGAL\nPeriode: ${periode}\nError: ${errorMessage}\n\nSegera periksa sistem.`;
    } else {
      const total = sentCount + failCount + noWaCount;
      message = `[REPORT] Auto Billing Selesai\nPeriode: ${periode}\n\nTotal: ${total}\nTerkirim: ${sentCount}\nGagal: ${failCount}\nTidak Ada WA: ${noWaCount}`;
    }
    
    // Send WhatsApp notification to admins
    const { sendFreeMessage } = require('./src/utils/whatsappTemplate');
    for (const admin of admins) {
      try {
        if (admin.no_wa) {
          await sendFreeMessage(admin.no_wa, message);
        }
      } catch (err) {
        console.error('[NOTIFY] Failed to send notification:', err.message);
      }
    }
  } catch (err) {
    console.error('[NOTIFY] Error sending notification:', err.message);
  }
}

async function runAutoMonthlyInvoiceGeneration() {
  if (!acquireLock('auto_monthly_invoice')) {
    console.log('[MONTHLY_INVOICE] Previous run still in progress, skipping.');
    return;
  }
  try {
    console.log('[MONTHLY_INVOICE] Starting auto invoice generation...');
    
    const now = new Date();
    const periode = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    
    const tenants = await db.query('SELECT tenant_id, nama_sekolah FROM tenants');
    if (!tenants || tenants.length === 0) {
      console.log('[MONTHLY_INVOICE] No tenants found');
      return;
    }

    let totalGenerated = 0;
    
    for (const tenant of tenants) {
      const settings = await db.query(
        'SELECT monthly_invoice_amount, bill_send_day, due_day FROM bill_settings WHERE tenant_id = ? LIMIT 1',
        [tenant.tenant_id]
      );
      const monthlyAmount = settings.length > 0 && settings[0].monthly_invoice_amount ? parseFloat(settings[0].monthly_invoice_amount) : 0;
      const dueDay = settings.length > 0 && settings[0].due_day ? settings[0].due_day : 10;
      const dueDate = new Date(now.getFullYear(), now.getMonth() + 1, dueDay);
      
      const students = await db.query(
        `SELECT s.id, s.nama_siswa, s.nis, s.parent_id, p.no_wa as parent_wa, p.nama_orang_tua, p.email as parent_email, tn.nama_sekolah
         FROM students s
         LEFT JOIN parents p ON s.parent_id = p.id
         JOIN tenants tn ON s.tenant_id = tn.tenant_id
         WHERE s.tenant_id = ?`,
        [tenant.tenant_id]
      );

      for (const student of students) {
        const [existing] = await db.query(
          'SELECT id FROM payment_invoices WHERE student_id = ? AND tenant_id = ? AND periode = ?',
          [student.id, tenant.tenant_id, periode]
        );

        if (existing) {
          continue;
        }

        const invoiceNumber = `INV-${tenant.tenant_id}-${periode}-${student.id}-${Date.now().toString(36).toUpperCase()}`;
        const description = `SPP ${student.nama_siswa} - ${student.nama_sekolah} - ${periode}`;
        const metadata = JSON.stringify({
          student_name: student.nama_siswa,
          school_name: student.nama_sekolah,
          parent_wa: student.parent_wa || null,
          parent_email: student.parent_email || null,
          parent_name: student.nama_orang_tua || null,
          type: 'SPP'
        });

        const [result] = await db.query(
          `INSERT INTO payment_invoices (tenant_id, student_id, invoice_number, amount, description, periode, status, due_date, metadata)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            tenant.tenant_id,
            student.id,
            invoiceNumber,
            monthlyAmount,
            description,
            periode,
            monthlyAmount > 0 ? 'pending' : 'paid',
            dueDate.toISOString().slice(0, 10),
            metadata
          ]
        );

        const invoiceId = result.insertId;

        await db.query(
          'INSERT INTO payment_status_history (invoice_id, old_status, new_status, changed_by, notes) VALUES (?, ?, ?, ?, ?)',
          [invoiceId, null, monthlyAmount > 0 ? 'pending' : 'paid', 0, 'Invoice bulanan otomatis']
        );

        totalGenerated++;

        const amountText = `Rp ${monthlyAmount.toLocaleString('id-ID')}`;
        const message = `Assalamu'alaikum Bapak/Ibu ${student.nama_orang_tua || 'Wali Murid'},

Tagihan SPP untuk:
- Siswa: ${student.nama_siswa} (${student.nis || '-'})
- Bulan: ${periode}
- Jumlah: ${amountText}
- No. Invoice: ${invoiceNumber}
- Jatuh Tempo: ${dueDate.toLocaleDateString('id-ID')}

Silakan lakukan pembayaran sebelum tanggal jatuh tempo.
Hubungi admin/bendahara jika ada kendala. Terima kasih.`;

        if (student.parent_wa) {
          const formatted = formatPhoneNumber(student.parent_wa);
          if (formatted) {
            try {
              await sendBillTemplate(formatted, {
                nama_siswa: student.nama_siswa,
                bulan: getIndonesianMonthName(now),
                jumlah_tagihan: amountText,
                tanggal_jatuh_tempo: dueDate.toLocaleDateString('id-ID')
              });
            } catch (err) {
              console.error('[MONTHLY_INVOICE] WA failed for', student.nama_siswa, err.message);
            }
          }
        }

        if (student.parent_email && process.env.EMAIL_ENABLED === 'true') {
          const html = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Tagihan SPP - ${student.nama_siswa}</title>
</head>
<body style="margin: 0; padding: 0; font-family: Arial, sans-serif; background-color: #f5f5f5;">
  <div style="max-width: 600px; margin: 20px auto; background: white; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 6px rgba(0,0,0,0.1);">
    <div style="background: linear-gradient(135deg, #066e3a 0%, #0a8a4a 100%); padding: 30px; text-align: center;">
      <h1 style="margin: 0; color: white; font-size: 24px;">YPWI Lutim</h1>
      <p style="margin: 5px 0 0 0; color: rgba(255,255,255,0.9); font-size: 14px;">Tagihan SPP</p>
    </div>
    <div style="padding: 30px;">
      <h2 style="margin: 0 0 20px 0; color: #333;">Assalamu'alaikum ${student.nama_orang_tua || 'Wali Murid'}</h2>
      <p style="color: #555; line-height: 1.6;">Berikut adalah tagihan SPP untuk:</p>
      <table style="width: 100%; border-collapse: collapse; margin: 20px 0;">
        <tr><td style="padding: 8px 0; border-bottom: 1px solid #eee; color: #666;">Siswa</td><td style="padding: 8px 0; border-bottom: 1px solid #eee; font-weight: 600;">${student.nama_siswa} (${student.nis || '-'})</td></tr>
        <tr><td style="padding: 8px 0; border-bottom: 1px solid #eee; color: #666;">Bulan</td><td style="padding: 8px 0; border-bottom: 1px solid #eee; font-weight: 600;">${periode}</td></tr>
        <tr><td style="padding: 8px 0; border-bottom: 1px solid #eee; color: #666;">Jumlah</td><td style="padding: 8px 0; border-bottom: 1px solid #eee; font-weight: 600; color: #d97706;">${amountText}</td></tr>
        <tr><td style="padding: 8px 0; border-bottom: 1px solid #eee; color: #666;">No. Invoice</td><td style="padding: 8px 0; border-bottom: 1px solid #eee; font-weight: 600;">${invoiceNumber}</td></tr>
        <tr><td style="padding: 8px 0; color: #666;">Jatuh Tempo</td><td style="padding: 8px 0; font-weight: 600; color: #dc2626;">${dueDate.toLocaleDateString('id-ID')}</td></tr>
      </table>
      <p style="color: #555; line-height: 1.6;">Silakan hubungi admin/bendahara untuk informasi pembayaran.</p>
      <p style="margin-top: 20px; color: #888; font-size: 14px;">Email ini dikirim otomatis oleh sistem.</p>
    </div>
  </div>
</body>
</html>`;
          try {
            await global.sendEmail(student.parent_email, `Tagihan SPP ${student.nama_siswa} - ${getIndonesianMonthName(now)}`, html);
          } catch (err) {
            console.error('[MONTHLY_INVOICE] Email failed for', student.nama_siswa, err.message);
          }
        }
      }
    }

    console.log(`[MONTHLY_INVOICE] Completed: ${totalGenerated} invoices generated`);
  } catch (err) {
    console.error('[MONTHLY_INVOICE] Error:', err);
  } finally {
    releaseLock('auto_monthly_invoice');
  }
}

// Run on 1st day of every month at 08:00 AM
cron.schedule('0 8 1 * *', runAutoMonthlyInvoiceGeneration);

// Run auto billing generation at 00:00 every day (will only process on 1st of month)
cron.schedule('0 0 * * *', runAutoBillGeneration);

// Run auto bill reminder at 07:00 WITA every day (will only process on configured send_day)
cron.schedule('0 7 * * *', runAutoBillReminder);

module.exports = { runAutoSkGeneration, runAutoBillGeneration, runAutoBillReminder, runAutoMonthlyInvoiceGeneration };
async function runAutoSkGeneration() {
  if (!acquireLock('auto_sk_generation')) {
    console.log('[SK_GEN] Previous run still in progress, skipping.');
    return;
  }
  try {
    const settings = await db.query('SELECT auto_generate_date, auto_generate_enabled, min_service_years FROM sk_automation_settings LIMIT 1');
    
    if (!settings.length || !settings[0].auto_generate_enabled) return;
    
    const today = new Date();
    const mm = String(today.getMonth() + 1).padStart(2, '0');
    const dd = String(today.getDate()).padStart(2, '0');
    const todayMM = `${mm}-${dd}`;
    
    if (settings[0].auto_generate_date && settings[0].auto_generate_date === todayMM) {
      console.log('Running auto SK generation...');
      
      const approvedTeachersRaw = await db.query(
        `SELECT t.id as teacher_id, t.nama, t.nik, t.nip, t.tempat_lahir, t.tanggal_lahir, t.status_kepegawaian, t.tmt, t.pendidikan_terakhir, ta.id as assignment_id, ta.created_at as assignment_created_at, ta.jabatan_di_unit as unit, tn.nama_sekolah, tn.id as tenant_pk, aq.tentang_type
         FROM sk_approval_queue aq
         JOIN teachers t ON aq.teacher_id = t.id
         JOIN teacher_assignments ta ON t.id = ta.teacher_id
         JOIN tenants tn ON ta.tenant_id = tn.tenant_id
         WHERE aq.status = 'approved'
         ORDER BY tn.nama_sekolah, t.nama, ta.created_at ASC, ta.id ASC`
      );
      const teacherMap = new Map();
      for (const t of approvedTeachersRaw) {
        const key = (t.teacher_id || '') + '|' + (t.tenant_id || '');
        if (!teacherMap.has(key)) teacherMap.set(key, t);
      }
      const approvedTeachers = [...teacherMap.values()];

      const hijriMonths = ['Muharam', 'Safar', 'Rabiul Awal', 'Rabiul Akhir', 'Jumadil Awal', 'Jumadil Akhir', 'Rajab', 'Syaban', 'Ramadhan', 'Syawal', 'Dzul Qaidah', 'Dzul Hijjah'];
      const idnMonths = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
      
      function gregorianToHijri(gregorianDate) {
        const hijriYear = gregorianDate.getFullYear() - 622;
        const hijriMonth = hijriMonths[gregorianDate.getMonth()] || '';
        const hijriDay = gregorianDate.getDate();
        return { day: hijriDay, month: hijriMonth, year: hijriYear };
      }
      
      function parseDate(dateStr) {
        if (!dateStr) return null;
        const parts = typeof dateStr === 'string' ? dateStr.split('-') : null;
        if (parts && parts.length >= 1) {
          return new Date(parts[0], parts[1] ? parseInt(parts[1]) - 1 : 0, parts[2] ? parseInt(parts[2]) : 1);
        }
        return null;
      }
      
      function romanize(num) {
        const romans = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
        return romans[num - 1] || String(num);
      }

      function formatJabatan(jabatanDiUnit) {
        if (!jabatanDiUnit) return 'GURU';
        const lower = (jabatanDiUnit || '').toLowerCase();
        const guruKeywords = ['walikelas', 'guru mapel', 'guru', 'wakasek'];
        if (guruKeywords.some(kw => lower.includes(kw))) {
          return 'GURU';
        }
        return jabatanDiUnit;
      }
      
      function getStatusKepegawaian(status, tentangType) {
        const raw = String(status || '').trim().toUpperCase();
        const statusMap = {
          'HONOR': 'HONOR', 'HONORER': 'HONOR', 'GURU HONOR': 'HONOR', 'GURU HONORER': 'HONOR',
          'GTY': 'GTY', 'GURU TETAP YAYASAN': 'GTY', 'TETAP': 'GTY', 'GTY/PTY': 'GTY',
          'PTY': 'PTY', 'PEGAWAI TETAP YAYASAN': 'PTY',
          'GTTY': 'GTTY', 'GURU TIDAK TETAP YAYASAN': 'GTTY', 'GTT': 'GTTY', 'GURU TIDAK TETAP': 'GTTY', 'TIDAK TETAP': 'GTTY',
          'PTTY': 'PTTY', 'PEGAWAI TIDAK TETAP YAYASAN': 'PTTY', 'PTT': 'PTTY', 'PEGAWAI TIDAK TETAP': 'PTTY',
          'PKY': 'PKY', 'PEGAWAI KONTRAK YAYASAN': 'PKY',
          'GKY': 'GKY', 'GURU KONTRAK YAYASAN': 'GKY', 'KONTRAK': 'GKY'
        };
        if (statusMap[raw]) return statusMap[raw];
        const typeMap = {
          'honorer_guru': 'HONOR', 'honorer_pegawai': 'HONOR',
          'kontrak_guru': 'GKY', 'kontrak_pegawai': 'PKY',
          'tetap_guru': 'GTY', 'tetap_pegawai': 'PTY'
        };
        const t = String(tentangType || '').toLowerCase();
        if (typeMap[t]) return typeMap[t];
        return 'GTY';
      }
      
      function buildSkData(teacher, tentangType, pt, hijriYear) {
        const now = new Date();
        const birthDate = parseDate(teacher.tanggal_lahir) || now;
        const hijriToday = gregorianToHijri(now);
        const tmtDate = parseDate(teacher.tmt);
        
        const romanMonth = romanize(hijriMonths.indexOf(hijriToday.month) + 1);
        const noSurat = `QR.${String(hijriYear * 1000 + now.getDate()).padStart(3, '0')}/02/YPWI-LT/${romanMonth}/${hijriYear}`;
        
        let tentang = 'PENGANGKATAN GURU';
        if (tentangType === 'kembali') {
          tentang = 'PENGANGKATAN KEMBALI GURU';
        }
        
        const bhFormatted = hijriToday.day + ' ' + hijriToday.month + ' ' + hijriToday.year + ' H';
        const bmFormatted = now.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }) + ' M';
        
        const currMonthIdx = now.getMonth();
        const currYear = now.getFullYear();
        const lastDayDec = new Date(currYear, idnMonths.indexOf('Desember') + 1, 0).getDate();
        const tglSelesai = lastDayDec + ' ' + idnMonths[idnMonths.indexOf('Desember')] + ' ' + currYear + ' M';
        const tglMulai = (currMonthIdx === 0)
          ? '1 ' + idnMonths[0] + ' ' + currYear + ' M'
          : now.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }) + ' M';
        
        const birthDay = String(tmtDate ? tmtDate.getDate() : now.getDate()).padStart(2, '0');
        const birthMonth = String(tmtDate ? tmtDate.getMonth() + 1 : now.getMonth() + 1).padStart(2, '0');
        const birthYear = String(tmtDate ? tmtDate.getFullYear() : now.getFullYear());
        const tmtMonth = tmtDate ? String(tmtDate.getMonth() + 1).padStart(2, '0') : '01';
        const tmtYear = tmtDate ? tmtDate.getFullYear() : now.getFullYear();
        const tmtYear2digit = tmtDate ? String(tmtYear).slice(-2) : String(now.getFullYear()).slice(-2);
        const tenantId2digit = teacher.tenant_pk ? String(teacher.tenant_pk).padStart(2, '0') : (teacher.tenant_id || '').slice(-2);
        const seq = '001';
        const niy = teacher.nip || (birthDay + birthMonth + birthYear + tmtMonth + tmtYear2digit + tenantId2digit + seq);
        
        return {
          noSurat, tentang, 
          ttl: teacher.tempat_lahir + ', ' + birthDate.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }),
          tmtFormatted: tmtDate ? tmtDate.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' }).toUpperCase() : '',
          niy,
          unit: teacher.nama_sekolah || '-',
          bhFormatted,
          bmFormatted,
          tglMulai,
          tglSelesai,
          jabatan: formatJabatan(teacher.unit),
          status: getStatusKepegawaian(teacher.status_kepegawaian, teacher.tentang_type || 'baru')
        };
      }
      
      const minYears = settings[0].min_service_years || 2;
      const hijriToday = gregorianToHijri(today);
      const results = [];
      const skipped = [];
      
      for (const teacher of approvedTeachers) {
        const tmtDate = parseDate(teacher.tmt);
        const yearsOfService = tmtDate ? (today.getFullYear() - tmtDate.getFullYear()) : 0;
        
        if (yearsOfService < minYears) {
          skipped.push({ teacher_id: teacher.teacher_id, nama: teacher.nama, reason: 'Belum mencapai ' + minYears + ' tahun pengabdian' });
          continue;
        }

        let nomorUrut = 0;
        try {
          const seqRows = await db.query('SELECT last_number FROM sk_sequence WHERE tenant_id = ? AND hijri_year = ? AND hijri_month = ?',
            [teacher.tenant_id || teacher.tenant_id, hijriToday.year, hijriMonths[0]]);
          nomorUrut = seqRows.length ? seqRows[0].last_number + 1 : 1;
        } catch(e) { nomorUrut = 1; }
        
        const skData = buildSkData(teacher, teacher.tentang_type || 'baru', 'Ya', hijriToday.year);
        
        await db.query(
          'INSERT INTO sk_guru (teacher_id, tenant_id, no_surat, tentang, ttl, tmt, pt, niy, unit, bh, bm, jabatan, status, tentag_type, tgl_mulai, tgl_selesai, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())',
          [teacher.teacher_id, teacher.tenant_id || teacher.tenant_id, skData.noSurat, skData.tentang, skData.ttl, skData.tmtFormatted, teacher.pendidikan_terakhir, skData.niy, skData.unit, skData.bhFormatted, skData.bmFormatted, skData.jabatan, skData.status, teacher.tentang_type || 'baru', skData.tglMulai || null, skData.tglSelesai || null]
        );
        
        await db.query('UPDATE sk_approval_queue SET status = ? WHERE teacher_id = ? AND tentang_type = ?',
          ['generated', teacher.teacher_id, teacher.tentang_type || 'baru']);
        
        await db.query('UPDATE teachers SET nip = ? WHERE id = ?', [skData.niy, teacher.teacher_id]);
        results.push({ teacher_id: teacher.teacher_id, nama: teacher.nama, niy: skData.niy });
      }
      
      console.log(`Auto SK generation: ${results.length} SK generated, ${skipped.length} skipped`);
    }
  } catch (err) {
    console.error('Scheduler error:', err.message);
  } finally {
    releaseLock('auto_sk_generation');
  }
}

cron.schedule('0 0 * * *', runAutoSkGeneration);

function gregorianToHijri(gregorianDate) {
  const hijriYear = gregorianDate.getFullYear() - 622;
  const hijriMonths = ['Muharam', 'Safar', 'Rabiul Awal', 'Rabiul Akhir', 'Jumadil Awal', 'Jumadil Akhir', 'Rajab', 'Syaban', 'Ramadhan', 'Syawal', 'Dzul Qaidah', 'Dzul Hijjah'];
  const hijriMonth = hijriMonths[gregorianDate.getMonth()] || '';
  const hijriDay = gregorianDate.getDate();
  return { day: hijriDay, month: hijriMonth, year: hijriYear };
}

module.exports = { runAutoSkGeneration, runAutoBillGeneration, runAutoBillReminder, runAutoMonthlyInvoiceGeneration };