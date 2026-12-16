const db = require('../../db');

async function ensureBillingTables() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS payment_bsi_transactions (
      id INT AUTO_INCREMENT PRIMARY KEY,
      tenant_id INT DEFAULT NULL,
      transaction_id VARCHAR(100) UNIQUE NOT NULL,
      
      -- Hasil pemecahan Source Account (Nomor & Nama Pengirim)
      source_account VARCHAR(50),
      sender_name VARCHAR(150),
      
      -- Hasil pemecahan Beneficiary Account (Nomor VA & Nama Pemilik VA)
      beneficiary_va VARCHAR(50),
      va_name VARCHAR(150),
      
      -- Detail Transaksi & BSI
      billing_number VARCHAR(50),
      additional_info TEXT,
      remarks TEXT,
      transaction_date VARCHAR(50),
      periode VARCHAR(20),
      amount DECIMAL(15,2) DEFAULT 0,
      channel VARCHAR(100),
      transfer_type VARCHAR(50),
      status VARCHAR(30),
      
      -- Relasi & Status Sistem
      matched_student_id INT DEFAULT NULL,
      is_matched TINYINT(1) DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      
      INDEX idx_tenant (tenant_id),
      INDEX idx_transaction (transaction_id),
      INDEX idx_beneficiary_va (beneficiary_va),
      INDEX idx_matched_student (matched_student_id)
    )
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS incoming_payments (
      id INT AUTO_INCREMENT PRIMARY KEY,
      transaction_id VARCHAR(100) UNIQUE,
      beneficiary_va VARCHAR(50),
      matched_student_id INT,
      periode VARCHAR(20),
      total_amount DECIMAL(12,2),
      channel VARCHAR(100),
      status VARCHAR(20),
      remarks TEXT,
      source_account VARCHAR(50),
      sender_name VARCHAR(100),
      va_name VARCHAR(100),
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_matched_student (matched_student_id),
      INDEX idx_transaction (transaction_id),
      INDEX idx_beneficiary_va (beneficiary_va)
    )
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS saldo_siswa (
      student_id INT PRIMARY KEY,
      saldo DECIMAL(12,2) DEFAULT 0,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);
}

function extractVA(str) {
  if (!str) return null;
  const digits = String(str).replace(/[^0-9]/g, '');
  return digits.length > 0 ? digits : null;
}

async function insertIncoming(rec) {
  const transactionId = rec['Transaction ID#'] || rec.transaction_id || '';
  const beneficiaryAccount = rec['Beneficiary Account'] || rec.beneficiary_account || rec.va_number || '';
  const va = extractVA(beneficiaryAccount);
  
  if (!va) {
    return { duplicate: false, matchedStudentId: null };
  }

  let matchedStudentId = null;
  const studentResult = await db.query(
    'SELECT id FROM students WHERE REPLACE(REPLACE(REPLACE(va_number, "BSI ", ""), " ", ""), "-", "") COLLATE utf8mb4_unicode_ci = ? COLLATE utf8mb4_unicode_ci LIMIT 1',
    [va]
  );
  if (studentResult.length > 0) {
    matchedStudentId = studentResult[0].id;
  }

  // Satu VA untuk semua pembayaran: bila belum menjadi siswa, VA yang sama milik pendaftar SPMB.
  let matchedApplication = null;
  if (!matchedStudentId) {
    const appResult = await db.query(
      'SELECT id, nama, no_wa_ortu, nama_orang_tua, payment_status, payment_amount, biaya_pendaftaran, student_id, status, tenant_id FROM spmb_student_applications WHERE va_number = ? ORDER BY id DESC LIMIT 1',
      [va]
    );
    if (Array.isArray(appResult) && appResult.length > 0) {
      matchedApplication = appResult[0];
    }
  }

  const periode = rec['Transaction Date-Time'] || rec.tanggal_transaksi || '';
  let periodeFormatted = '';
  if (periode) {
    const match = periode.match(/(\d{2})\s+(\w{3})\s+(\d{4})/);
    if (match) {
      const monthMap = { 'Jan': '01', 'Feb': '02', 'Mar': '03', 'Apr': '04', 'Mei': '05', 'Jun': '06', 
                        'Jul': '07', 'Agu': '08', 'Sep': '09', 'Okt': '10', 'Nov': '11', 'Des': '12' };
      periodeFormatted = `${match[3]}-${monthMap[match[2]] || '01'}`;
    } else {
      const match2 = periode.match(/(\d{4})-(\d{2})/);
      if (match2) periodeFormatted = `${match2[1]}-${match2[2]}`;
    }
  }

  const totalAmount = parseFloat(rec['Total Amount'] || rec.nominal || 0);
  const channel = rec['Channel'] || rec.channel || '';
  const status = rec['Status'] || rec.status_bank || '';
  const remarks = rec['Remarks'] || rec.remarks || '';
  const sourceAccount = rec['Source Account'] || rec.source_account_no || '';
  const senderName = rec['Nama Pengirim'] || rec.nama_pengirim || '';
  const vaName = rec['Nama VA Siswa'] || rec.nama_va_siswa || '';
  const billingNumber = rec['Billing Number'] || rec.billing_number || '';
  const additionalInfo = [
    rec['Source Additional Info(1)'] || '',
    rec['Source Additional Info(2)'] || '',
    rec['Source Additional Info(3)'] || '',
    rec['Source Additional Info(4)'] || '',
    rec['Source Additional Info(5)'] || '',
    rec['Source Additional Info(6)'] || '',
    rec['Source Additional Info(7)'] || '',
    rec['Source Additional Info(8)'] || '',
    rec['Source Additional Info(9)'] || '',
    rec['Beneficiary Additional Info(1)'] || '',
    rec['Beneficiary Additional Info(2)'] || '',
    rec['Beneficiary Additional Info(3)'] || '',
    rec['Beneficiary Additional Info(4)'] || '',
    rec['Beneficiary Additional Info(5)'] || '',
    rec['Beneficiary Additional Info(6)'] || '',
    rec['Beneficiary Additional Info(7)'] || '',
    rec['Beneficiary Additional Info(8)'] || '',
    rec['Beneficiary Additional Info(9)'] || ''
  ].filter(x => x).join(' | ');
  const transferType = rec['Transfer Type'] || rec.transfer_type || '';

  // Insert raw transaction to payment_bsi_transactions (always saved)
  await db.query(
    `INSERT INTO payment_bsi_transactions 
     (tenant_id, transaction_id, source_account, sender_name, beneficiary_va, va_name,
      billing_number, additional_info, remarks, transaction_date, periode, amount,
      channel, transfer_type, status, matched_student_id, is_matched)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE 
       tenant_id=VALUES(tenant_id), source_account=VALUES(source_account), sender_name=VALUES(sender_name),
       beneficiary_va=VALUES(beneficiary_va), va_name=VALUES(va_name),
       billing_number=VALUES(billing_number), additional_info=VALUES(additional_info), remarks=VALUES(remarks),
       transaction_date=VALUES(transaction_date), periode=VALUES(periode), amount=VALUES(amount),
       channel=VALUES(channel), transfer_type=VALUES(transfer_type), status=VALUES(status),
       matched_student_id=VALUES(matched_student_id), is_matched=VALUES(is_matched)`,
    [null, transactionId, sourceAccount, senderName, va, vaName,
     billingNumber, additionalInfo, remarks, periode, periodeFormatted, totalAmount,
     channel, transferType, status, matchedStudentId, (matchedStudentId || matchedApplication) ? 1 : 0]
  );

  // Check duplicate for incoming_payments (only insert if matched student)
  const existing = await db.query(
    'SELECT id FROM incoming_payments WHERE transaction_id = ? LIMIT 1',
    [transactionId]
  );
  if (existing.length > 0) {
    return { duplicate: true, matchedStudentId };
  }

  if (matchedStudentId || matchedApplication) {
    await db.query(
      `INSERT INTO incoming_payments 
       (transaction_id, beneficiary_va, matched_student_id, periode, total_amount, channel, status, remarks, source_account, sender_name, va_name)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [transactionId, va, matchedStudentId, periodeFormatted, totalAmount, channel, status, remarks, sourceAccount, senderName, vaName]
    );

    if (matchedStudentId) {
      // Auto-allocate payment to oldest unpaid billing periods (FIFO)
      await allocatePaymentToBilling(matchedStudentId, totalAmount, transactionId, channel, status, remarks);
    } else {
      // Pendaftar (belum/sudah diterima): alokasi pertama ke biaya pendaftaran.
      await allocateToApplication(matchedApplication, totalAmount, transactionId, channel, status, remarks);
    }
  }

  return { duplicate: false, matchedStudentId, matchedApplicationId: matchedApplication ? matchedApplication.id : null };
}

async function allocateToApplication(app, amount, transactionId, channel, status, remarks) {
  const dup = await db.query(
    'SELECT id FROM spmb_transactions WHERE application_id = ? AND description LIKE ? LIMIT 1',
    [app.id, `%BSI: ${transactionId}%`]
  );
  if (dup.length > 0) return;

  const due = parseFloat(app.biaya_pendaftaran || 0);
  const already = parseFloat(app.payment_amount || 0);
  const remainingDue = due > 0 ? Math.max(0, due - already) : 0;
  const applied = due > 0 ? Math.min(amount, remainingDue) : 0;
  const newTotal = already + amount;
  let newStatus = app.payment_status;
  if (due > 0) newStatus = newTotal >= due ? 'paid' : 'partial';

  await db.query(
    'UPDATE spmb_student_applications SET payment_amount = ?, payment_status = ? WHERE id = ?',
    [newTotal, newStatus, app.id]
  );

  if (applied > 0) {
    await db.query(
      'INSERT INTO spmb_transactions (tenant_id, transaction_type, category, amount, description, transaction_date, created_by, application_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [app.tenant_id || null, 'income', 'pendaftaran', applied, `${remarks || ''} (BSI: ${transactionId})`, new Date().toISOString().split('T')[0], null, app.id]
    );
  }

  if (newStatus === 'paid' && app.payment_status !== 'paid') {
    try {
      const { sendFreeMessage } = require('./whatsappTemplate');
      const sapaan = app.nama_orang_tua ? `Assalamu'alaikum Ayah/Bunda ${app.nama_orang_tua},` : "Assalamu'alaikum Ayah/Bunda,";
      await sendFreeMessage(app.no_wa_ortu, `${sapaan}\n\nPembayaran biaya pendaftaran ${app.nama || 'anak Anda'} telah LUNAS terverifikasi. Pendaftaran Anda dapat diteruskan ke tahap penerimaan. Pantau statusnya di Portal Orang Tua YPWI.\nTerima kasih.`);
    } catch (e) {
      console.error('[SPMB VA notify]', e.message);
    }
  }
}

async function allocatePaymentToBilling(studentId, amount, transactionId, channel, status, remarks) {
  // Check if this transaction was already allocated (prevent double allocation on re-import)
  const alreadyAllocated = await db.query(
    `SELECT id FROM billing_payment 
     WHERE student_id = ? AND catatan_pelunasan LIKE ? LIMIT 1`,
    [studentId, `%BSI: ${transactionId}%`]
  );
  if (alreadyAllocated.length > 0) {
    console.log(`Transaction ${transactionId} already allocated for student ${studentId}, skipping`);
    return;
  }

  let remainingAmount = parseFloat(amount);

  // Get oldest unpaid billing periods
  const unpaidBills = await db.query(
    `SELECT id, bulan, keterangan_spp, transaksi 
     FROM billing_payment 
     WHERE student_id = ? AND status = 'belum' 
     ORDER BY bulan ASC`,
    [studentId]
  );

  for (const bill of unpaidBills) {
    if (remainingAmount <= 0) break;

    const billAmount = parseFloat(bill.keterangan_spp || 0);
    if (billAmount <= 0) continue;

    if (remainingAmount >= billAmount) {
      // Full payment for this period
      await db.query(
        `UPDATE billing_payment 
         SET status = 'lunas', 
             keterangan_spp = 0,
             transaksi = ?, 
             metode_pembayaran = 'gateway', 
             tanggal_bayar = NOW(), 
             dibayar_oleh = 'BSI Import', 
             catatan_pelunasan = ?
         WHERE id = ?`,
        [billAmount, `${remarks} (BSI: ${transactionId})`, bill.id]
      );
      remainingAmount -= billAmount;
    } else {
      // Partial payment - update transaksi but keep status as 'belum' with reduced keterangan_spp
      // Actually, for partial we could create a new record or just reduce
      await db.query(
        `UPDATE billing_payment 
         SET keterangan_spp = keterangan_spp - ?, 
             transaksi = transaksi + ? 
         WHERE id = ?`,
        [remainingAmount, remainingAmount, bill.id]
      );
      remainingAmount = 0;
    }
  }
}

async function recalcStudent(studentId) {
  const billingPayments = await db.query(
    `SELECT 
       COALESCE(SUM(transaksi), 0) as total_paid,
       COALESCE(SUM(keterangan_spp + transaksi), 0) as total_billed
     FROM billing_payment 
     WHERE student_id = ?`,
    [studentId]
  );

  const bp = billingPayments[0] || { total_paid: 0, total_billed: 0 };

  const saldo = parseFloat(bp.total_paid) - parseFloat(bp.total_billed);

  await db.query(
    `INSERT INTO saldo_siswa (student_id, saldo) VALUES (?, ?)
     ON DUPLICATE KEY UPDATE saldo = VALUES(saldo)`,
    [studentId, saldo]
  );
}

module.exports = {
  ensureBillingTables,
  extractVA,
  insertIncoming,
  recalcStudent
};