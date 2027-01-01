require('dotenv').config();

// Prevent crashes from unhandled rejections (e.g., WhatsApp/baileys)
process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
  // Don't exit the process, just log the error
});

process.on('uncaughtException', (err) => {
  console.error('Uncaught Exception:', err);
  // Don't exit the process, just log the error
});

console.log('Loading environment variables...');
console.log('EMAIL_HOST:', process.env.EMAIL_HOST ? 'LOADED' : 'NOT FOUND');

const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const helmet = require('helmet');
const axios = require('axios');
const PDFKit = require('pdfkit');
const nodemailer = require('nodemailer');
const QRCode = require('qrcode');
const db = require('./db');
const { requestLogger } = require('./src/middlewares/logger');
const { attachAcademicYear } = require('./src/middlewares/attachAcademicYear');
const validator = require('validator');

// Native fetch is available in modern Node.js, no import needed

// Helper function to check if current day matches rule days
function isDayMatch(ruleHari, currentDay) {
  if (!ruleHari || ruleHari.trim() === '') return true; // All days if empty

  const rule = ruleHari.toLowerCase().trim();
  const day = currentDay.toLowerCase().trim();

  // Handle range: 'senin-kamis'
  if (rule.includes('-')) {
    const [start, end] = rule.split('-').map(d => d.trim());
    const days = ['minggu', 'senin', 'selasa', 'rabu', 'kamis', 'jumat', 'sabtu'];
    const startIdx = days.indexOf(start);
    const endIdx = days.indexOf(end);
    const currentIdx = days.indexOf(day);

    if (startIdx === -1 || endIdx === -1 || currentIdx === -1) return false;
    return currentIdx >= startIdx && currentIdx <= endIdx;
  }

  // Handle multiple days: 'senin,rabu,kamis'
  const ruleDays = rule.split(',').map(d => d.trim());
  return ruleDays.includes(day);
}

// Format Islamic message with proper greeting
function formatIslamicMessage(nama, jenis_kelamin, message) {
  const panggilan = jenis_kelamin === 'P' ? 'Ustadzah' : 'Ustadz';
  return `Assalamu'alaikum ${panggilan} ${nama}\n\n${message}\n\nBarakallahu fiikum,\n*YPWI Lutim*`;
}

const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(requestLogger); // Robust logging - MUST after body parsers
app.use(attachAcademicYear);
const PORT = process.env.PORT || 3000;
const SECRET_KEY = process.env.JWT_SECRET || 'ypwi-secret-key-2026';

// Multer config for selfie uploads
const selfieStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, 'selfie/');
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, 'selfie-' + uniqueSuffix + path.extname(file.originalname));
  }
});
const selfieUpload = multer({ storage: selfieStorage });

// Environment check
console.log('🔧 Environment Configuration:');
console.log('   JWT_SECRET:', process.env.JWT_SECRET ? '✅ LOADED' : '❌ MISSING');
console.log('   DB_HOST:', process.env.DB_HOST ? '✅ LOADED' : '❌ MISSING');
console.log('   PORT:', PORT);
console.log('');

// Security middleware - disabled CSP for development with IP access
app.use(helmet({
  contentSecurityPolicy: false, // Disable CSP for IP access
  crossOriginOpenerPolicy: false, // Disable COOP for IP access
  crossOriginEmbedderPolicy: false // Disable COEP for IP access
}));

// Custom headers to prevent HTTPS redirect and allow IP access
app.use((req, res, next) => {
  // Prevent HTTPS redirect by setting appropriate headers
  res.setHeader('Strict-Transport-Security', 'max-age=0');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.setHeader('Cross-Origin-Embedder-Policy', 'unsafe-none');

  // Allow all origins for development
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  next();
});

// Preflight requests are handled by the CORS middleware above

// Input sanitization middleware
const sanitizeInput = (req, res, next) => {
  const sanitize = (obj) => {
    for (let key in obj) {
      if (typeof obj[key] === 'string') {
        // Trim whitespace only - do NOT HTML-encode (breaks JSON data)
        obj[key] = obj[key].trim();
      } else if (typeof obj[key] === 'object' && obj[key] !== null) {
        sanitize(obj[key]);
      }
    }
  };

  if (req.body) sanitize(req.body);
  if (req.query) sanitize(req.query);
  if (req.params) sanitize(req.params);

  next();
};

// Only apply sanitize to non-file-upload routes
app.use('/api', sanitizeInput);


// Error handling for multer and generic errors
app.use((error, req, res, next) => {
  if (error instanceof multer.MulterError) {
    if (error.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({
        success: false,
        message: 'File terlalu besar. Maksimal 5MB.'
      });
    }
    if (error.code === 'LIMIT_FILE_COUNT') {
      return res.status(400).json({
        success: false,
        message: 'Terlalu banyak file. Maksimal 1 file.'
      });
    }
  }

  if (error.message && (error.message.includes('Only image files') || error.message.includes('file gambar') || error.message.includes('Format file'))) {
    return res.status(400).json({
      success: false,
      message: error.message
    });
  }

  // Generic error handler - log full error for debugging
  console.error('[UNHANDLED ERROR]', error.message);
  console.error(error.stack);
  return res.status(500).json({
    success: false,
    message: 'Internal server error: ' + error.message
  });
});

// Configure multer for file uploads
const teacherStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, 'public/uploads/');
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, 'teacher-' + uniqueSuffix + path.extname(file.originalname));
  }
});

const teacherUpload = multer({
  storage: teacherStorage,
  limits: {
    fileSize: 5 * 1024 * 1024, // 5MB limit
    files: 1 // Maximum 1 file
  },
  fileFilter: (req, file, cb) => {
    // Check if file is an image
    if (!file.mimetype.startsWith('image/')) {
      return cb(new Error('Hanya file gambar yang diperbolehkan (JPG, PNG, GIF)'));
    }

    // Check file extension
    const allowedExtensions = ['.jpg', '.jpeg', '.png', '.gif'];
    const fileExtension = path.extname(file.originalname).toLowerCase();
    if (!allowedExtensions.includes(fileExtension)) {
      return cb(new Error('Format file tidak didukung. Gunakan JPG, PNG, atau GIF'));
    }

    cb(null, true);
  }
});

app.use(cors());
app.use(express.static('public', { index: false }));

// Redirect root: subdomain pembayaran -> landing publik, subdomain anakku -> parent portal, domain utama -> login admin
app.get('/', (req, res) => {
  const host = req.get('host') || '';
  if (host.toLowerCase().startsWith('payment.')) {
    return res.redirect('/landing.html');
  }
  if (host.toLowerCase().startsWith('anakku.')) {
    return res.sendFile(path.join(__dirname, 'public', 'anakku-portal.html'));
  }
  res.redirect('/login.html');
});

// Import modular routes
const absensiRoutes = require('./src/routes/absensi');
const authRoutes = require('./src/routes/auth');
const scannerRoutes = require('./src/routes/scanner');
const adminRoutes = require('./src/routes/admin');
const pundiSedekahRoutes = require('./src/routes/pundi-sedekah');
const spmbRoutes = require('./src/routes/spmb');
const tahunAjaranRoutes = require('./src/routes/tahun-ajaran');
const idcardRoutes = require('./src/routes/idcard');
const chatRoutes = require('./src/routes/chat');
const notificationsRoutes = require('./src/routes/notifications');
const skGuruRoutes = require('./src/routes/sk-guru');
const payrollRoutes = require('./src/routes/payroll');
const kafalahRoutes = require('./src/routes/kafalah');
const wahaRoutes = require('./src/routes/waha');
const waliKelasRoutes = require('./src/routes/wali-kelas');
const whatsappWebhookRoutes = require('./src/routes/whatsapp-webhook');
require('./src/notifications');

// SDM Dashboard Routes - Direktur SDM
const sdmDashboardRoutes = require('./src/routes/sdm-dashboard');
const sdmKpiRoutes = require('./src/routes/sdm-kpi');
const sdmRoutes = require('./src/routes/sdm');

// Start Baileys (WhatsApp Web) as the primary sender when WhatsApp is enabled
// Disabled by default for testing - set WHATSAPP_ENABLED=true to enable
if (process.env.WHATSAPP_ENABLED === 'true') {
  require('./src/utils/whatsappBaileys').initWhatsAppBaileys().catch(err => {
    console.error('[WAHA] Failed to initialize:', err.message);
  });
} else {
  console.log('[WAHA] WhatsApp initialization disabled (set WHATSAPP_ENABLED=true to enable)');
}

app.use('/api', absensiRoutes);
app.use('/api', authRoutes);
app.use('/api/parent', require('./src/routes/parent'));
app.use('/api', scannerRoutes);
app.use('/api', adminRoutes);
app.use('/api/pundi-sedekah', pundiSedekahRoutes);
app.use('/api', spmbRoutes);
app.use('/api', tahunAjaranRoutes);
app.use('/api', require('./src/routes/employment-rules'));
app.use('/api/idcard', idcardRoutes);
app.use('/api', chatRoutes);
app.use('/api', notificationsRoutes);
app.use('/api/sk-guru', skGuruRoutes);
// Alias kompatibilitas: endpoint SK Guru tanpa prefix /sk-guru (mis. GET /api/bulk-candidates)
app.use('/api', (req, res, next) => {
  if (req.method === 'GET' && req.path === '/bulk-candidates') {
    return skGuruRoutes(req, res, next);
  }
  next();
});
app.use('/api/admqu', require('./src/routes/admqu'));
app.use('/api', kafalahRoutes);
app.use('/api', require('./src/routes/paktaIntegritas'));
app.use('/api', wahaRoutes);
app.use('/api', waliKelasRoutes);
app.use('/api', require('./src/routes/treasurer'));
app.use('/api', require('./src/routes/paymentSettings'));
app.use('/api', require('./src/routes/bsi-import'));
app.use('/api', require('./src/routes/xendit'));
app.use('/api', require('./src/routes/payments'));
app.use('/api', require('./src/routes/midtrans'));
app.use('/api', require('./src/routes/doku'));
app.use('/api', require('./src/routes/public'));
app.use('/api', require('./src/routes/whatsapp-inbound'));
app.use('/api', whatsappWebhookRoutes);
app.use('/api/cs', require('./src/routes/whatsapp'));
app.use('/api', sdmDashboardRoutes);
app.use('/api', sdmKpiRoutes);
app.use('/api', sdmRoutes);
app.use('/api', payrollRoutes);

const logFilePath = path.join(__dirname, 'logs', 'app.log');
// Ensure logs directory exists
if (!fs.existsSync(path.join(__dirname, 'logs'))) {
  fs.mkdirSync(path.join(__dirname, 'logs'));
}
const logger = {
  request: (req, message = '') => {
    const timestamp = new Date().toISOString();
    const { method, url, headers, body } = req;
    const safeBody = { ...body };
    if (safeBody.password) safeBody.password = '[HIDDEN]';
    const logMessage = `[${timestamp}] 🌍 REQUEST  | ${method.padEnd(6)} | ${url.padEnd(40)} | Body: ${JSON.stringify(safeBody)}`;
    console.log(logMessage);
    fs.appendFileSync(logFilePath, logMessage + '\n', 'utf8');
  },
  response: (req, res, statusCode) => {
    const timestamp = new Date().toISOString();
    const logMessage = `[${timestamp}] 📤 RESPONSE | ${req.method.padEnd(6)} | ${req.url.padEnd(40)} | Status: ${statusCode}`;
    console.log(logMessage);
    fs.appendFileSync(logFilePath, logMessage + '\n', 'utf8');
  },
  loginDebug: {
    receivedData: (data) => {
      const timestamp = new Date().toISOString();
      const safeData = { ...data };
      if (safeData.password) safeData.password = '[HIDDEN]';
      const logMessage = `[${timestamp}] 🔐 LOGIN_DEBUG | [1/3] Data received from body: ${JSON.stringify(safeData)}`;
      console.log(logMessage);
      fs.appendFileSync(logFilePath, logMessage + '\n', 'utf8');
    },
    queryResult: (user) => {
      const timestamp = new Date().toISOString();
      let logMessage;
      if (user) {
        logMessage = `[${timestamp}] 🔐 LOGIN_DEBUG | [2/3] User found in DB: ${JSON.stringify({ id: user.id, username: user.username, role: user.role, tenant_id: user.tenant_id, guru_id: user.guru_id, hasPassword: !!user.password, is_profile_complete: user.is_profile_complete })}`;
      } else {
        logMessage = `[${timestamp}] 🔐 LOGIN_DEBUG | [2/3] No records found`;
      }
      console.log(logMessage);
      fs.appendFileSync(logFilePath, logMessage + '\n', 'utf8');
    },
    passwordCheck: (isValid) => {
      const timestamp = new Date().toISOString();
      const logMessage = `[${timestamp}] 🔐 LOGIN_DEBUG | [3/3] Password comparison result: ${isValid ? '✅ MATCH' : '❌ MISMATCH'}`;
      console.log(logMessage);
      fs.appendFileSync(logFilePath, logMessage + '\n', 'utf8');
    }
  },
  error: (error, context = '') => {
    const timestamp = new Date().toISOString();
    const logMessage = `\n[${timestamp}] ❌ ERROR    | Context: ${context}\n[${timestamp}] ❌ ERROR    | Message: ${error.message}\n[${timestamp}] ❌ ERROR    | Stack Trace:\n${error.stack}\n`;
    console.error(logMessage);
    fs.appendFileSync(logFilePath, logMessage + '\n', 'utf8');
  },
};

// Request logging middleware moved early (after body parsers) - duplicate removed to prevent empty body logs

const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) {
    return res.status(401).json({
      success: false,
      message: 'Akses ditolak. Token tidak ditemukan.'
    });
  }

  jwt.verify(token, SECRET_KEY, (err, user) => {
    if (err) {
      return res.status(403).json({
        success: false,
        message: 'Akses ditolak. Token tidak valid.'
      });
    }
    req.user = user;
    next();
  });
};

// Admin-only middleware
const authenticateAdmin = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) {
    return res.status(401).json({ success: false, message: 'Access denied. Token not found.' });
  }
  jwt.verify(token, SECRET_KEY, (err, user) => {
    if (err) {
      return res.status(403).json({ success: false, message: 'Access denied. Token not valid.' });
    }
    if (user.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Access denied. Admin role required.' });
    }
    req.user = user;
    next();
  });
};

// Operator (guru/TU) middleware: mengizinkan admin DAN guru dengan assignment admin/TU/operator
const authenticateOperator = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) {
    return res.status(401).json({ success: false, message: 'Access denied. Token not found.' });
  }
  jwt.verify(token, SECRET_KEY, (err, user) => {
    if (err) {
      return res.status(403).json({ success: false, message: 'Access denied. Token not valid.' });
    }
    // Admin boleh semua
    if (user.role === 'admin') {
      req.user = user;
      return next();
    }
    // Guru dengan assignment admin/TU/operator/ta/bendahara: boleh akses
    if (user.role === 'guru' && user.assignments) {
      const adminRoles = ['tu', 'tatausaha', 'operator', 'ta', 'tata_usaha', 'admin', 'bendahara'];
      const hasAdminRole = user.assignments.some(a =>
        adminRoles.includes((a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, ''))
      );
      if (hasAdminRole) {
        req.user = user;
        return next();
      }
    }
    return res.status(403).json({ success: false, message: 'Akses ditolak. Peran admin/operator diperlukan.' });
  });
};

// Helper: Build tenant filter untuk query SQL
function getTenantFilter(tenantId) {
  if (tenantId) {
    return { where: 'tenant_id = ?', params: [tenantId] };
  }
  return { where: '', params: [] };
}

// Helper: Verify tenant access untuk operators
function verifyTenantAccess(req, requestedTenantId) {
  if (!requestedTenantId) return true; // Admin pusat: akses semua
  const userRole = req.user?.role;
  const assignments = req.user?.assignments || [];

  // Super admin boleh semua
  if (userRole === 'admin') return true;

  // Guru dengan assignment admin/TU/operator/ta: cek apakah tenant_id ada di assignment-nya
  if (userRole === 'guru' && assignments.length > 0) {
    const adminRoles = ['tu', 'tatausaha', 'operator', 'ta', 'tata_usaha', 'admin'];
    const allowedTenants = assignments
      .filter(a => adminRoles.includes((a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, '')))
      .map(a => a.tenant_id);

    if (allowedTenants.includes(requestedTenantId)) return true;
  }

  return false;
}

// Helper: hanya Ketua di YPWILUTIM (atau role admin) yang dapat melihat data seluruh sekolah (yayasan).
// req.user.assignments dapat kosong/undefined untuk guru (lihat auth.js loader),
// jadi diverifikasi langsung dari database berdasarkan guru_id.
async function isYayasanLeader(user) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  if (user.role === 'guru' && user.guru_id) {
    try {
      const rows = await db.query(
        'SELECT jabatan_di_unit FROM teacher_assignments WHERE teacher_id = ? AND tenant_id = ?',
        [user.guru_id, 'YPWILUTIM']
      );
      return (rows || []).some(r =>
        (r.jabatan_di_unit || '').toLowerCase().replace(/\s/g, '').includes('ketua')
      );
    } catch (e) {
      console.error('isYayasanLeader DB error:', e.message);
      return false;
    }
  }
  return false;
}

// Resolve sekolah milik seorang guru pemimpin (Kepala Sekolah / Pimpinan / Ketua)
// agar endpoint level-sekolah hanya menampilkan data sekolahnya sendiri.
async function resolveLeaderTenant(user) {
  if (!user || user.role !== 'guru' || !user.guru_id) return null;
  const leadTerms = ['kepala', 'pimpinan', 'ketua'];
  try {
    const rows = await db.query(
      'SELECT tenant_id, jabatan_di_unit FROM teacher_assignments WHERE teacher_id = ?',
      [user.guru_id]
    );
    const matched = (rows || []).find(r =>
      leadTerms.some(t => (r.jabatan_di_unit || '').toLowerCase().replace(/\s/g, '').includes(t))
    );
    return matched ? matched.tenant_id : null;
  } catch (e) {
    console.error('resolveLeaderTenant DB error:', e.message);
    return null;
  }
}

// WhatsApp integration using Baileys (WhatsApp Web protocol) - replaces Whacenter
async function sendWhatsAppMessage(number, message) {
  if (process.env.WHATSAPP_ENABLED === 'false') {
    console.log('📤 WhatsApp disabled, skipping message to:', number);
    return { success: true, message: 'WhatsApp disabled' };
  }

  try {
    const baileys = require('./src/utils/whatsappBaileys');

    if (!baileys.isConnected()) {
      return {
        success: false,
        message: 'WhatsApp belum terhubung. Buka fitur "WhatsApp Messenger" dan scan QR terlebih dahulu.'
      };
    }

    // Ensure number starts with country code (Indonesia)
    let cleanNumber = number.replace(/\D/g, '');
    if (!cleanNumber.startsWith('62')) {
      if (cleanNumber.startsWith('0')) {
        cleanNumber = '62' + cleanNumber.substring(1);
      } else {
        cleanNumber = '62' + cleanNumber;
      }
    }

    console.log(`[WHATSAPP] Sending to ${cleanNumber}: ${message.substring(0, 50)}...`);
    const result = await baileys.sendWhatsAppBaileys(cleanNumber, message);
    return { success: true, message: 'Message sent successfully', messageId: result.messageId };
  } catch (error) {
    console.error('❌ WhatsApp send error:', error.message);
    return { success: false, message: `Gagal mengirim pesan: ${error.message}` };
  }
}

// Export WhatsApp function to global for use in route modules
global.sendWhatsAppMessage = sendWhatsAppMessage;

// Export email function to global for use in route modules
global.sendEmail = async (to, subject, htmlContent, textContent = '', attachments = [], category = 'system', relatedId = null, cc = null, bcc = null) => {
  if (!process.env.EMAIL_ENABLED || process.env.EMAIL_ENABLED !== 'true') {
    console.log('📧 Email disabled, skipping email to:', to);
    return { success: true, message: 'Email disabled' };
  }

  const transporter = createEmailTransporter();
  if (!transporter) {
    return { success: false, message: 'Email transporter not configured' };
  }

  try {
    await db.query(`
      CREATE TABLE IF NOT EXISTS email_logs (
        id INT AUTO_INCREMENT PRIMARY KEY,
        from_email VARCHAR(255) NOT NULL,
        to_email VARCHAR(255) NOT NULL,
        cc VARCHAR(255) DEFAULT NULL,
        bcc VARCHAR(255) DEFAULT NULL,
        subject VARCHAR(255) NOT NULL,
        category VARCHAR(100) DEFAULT 'system',
        related_id INT DEFAULT NULL,
        status ENUM('pending', 'sent', 'failed', 'draft') DEFAULT 'pending',
        message_id VARCHAR(255) DEFAULT NULL,
        error_message TEXT DEFAULT NULL,
        body_text TEXT DEFAULT NULL,
        body_html LONGTEXT DEFAULT NULL,
        has_attachments TINYINT(1) DEFAULT 0,
        is_read TINYINT(1) DEFAULT 0,
        sent_at TIMESTAMP NULL DEFAULT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    const logResult = await db.query(
      'INSERT INTO email_logs (from_email, to_email, subject, category, related_id, status, body_text, body_html, has_attachments, cc, bcc) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        process.env.EMAIL_USER || 'noreply@ypwilutim.com',
        to,
        subject,
        category,
        relatedId,
        'pending',
        textContent || null,
        htmlContent || null,
        attachments && attachments.length > 0 ? 1 : 0,
        cc || null,
        bcc || null
      ]
    );
    const logId = logResult.insertId;

    try {
      const info = await transporter.sendMail({
        from: `"YPWI Lutim" <${process.env.EMAIL_USER}>`,
        to: to,
        cc: cc || undefined,
        bcc: bcc || undefined,
        subject: subject,
        html: htmlContent,
        text: textContent,
        attachments: attachments
      });

      await db.query(
        'UPDATE email_logs SET status = ?, message_id = ?, sent_at = CURRENT_TIMESTAMP WHERE id = ?',
        ['sent', info.messageId, logId]
      );

      console.log('✅ Email sent: %s', info.messageId);
      return { success: true, message: 'Email sent successfully', messageId: info.messageId, logId };
    } catch (error) {
      await db.query(
        'UPDATE email_logs SET status = ?, error_message = ? WHERE id = ?',
        ['failed', error.message, logId]
      );

      console.error('❌ Email error:', error.message);
      return { success: false, message: `Email error: ${error.message}`, logId };
    }
  } catch (error) {
    console.error('❌ Email log error:', error.message);
    return { success: false, message: `Email error: ${error.message}` };
  }
};

// Email transporter setup
const createEmailTransporter = () => {
  if (!process.env.EMAIL_HOST) {
    console.log('📧 Email host not configured, skipping email setup');
    return null;
  }
  
  return nodemailer.createTransport({
    host: process.env.EMAIL_HOST,
    port: parseInt(process.env.EMAIL_PORT) || 465,
    secure: parseInt(process.env.EMAIL_PORT) === 465,
    auth: {
      user: process.env.EMAIL_USER,
      pass: process.env.EMAIL_PASS
    }
  });
};

// Test route
app.get('/api/test', (req, res) => {
  console.log('[DEBUG] /api/test called');
  res.json({ success: true, message: 'Test route works', timestamp: new Date().toISOString() });
});

// Dashboard route


// app.post('/api/change-password', authenticateToken, async (req, res) => {
//   try {
//     const { oldPassword, newPassword } = req.body;

//     if (!oldPassword || !newPassword) {
//       return res.status(400).json({ success: false, message: 'Password lama dan baru harus diisi' });
//     }

//     if (newPassword.length < 8) {
//       return res.status(400).json({ success: false, message: 'Password baru minimal 8 karakter' });
//     }

//     // Check password strength
//     if (!/(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/.test(newPassword)) {
//       return res.status(400).json({ success: false, message: 'Password harus mengandung huruf besar, huruf kecil, dan angka' });
//     }

//     // Get current user data
//     const userRows = await db.query('SELECT password, is_default_password FROM users WHERE id = ?', [req.user.id]);
//     if (userRows.length === 0) {
//       return res.status(404).json({ success: false, message: 'User tidak ditemukan' });
//     }

//     const user = userRows[0];

//     // Verify old password
//     const isOldPasswordValid = await bcrypt.compare(oldPassword, user.password);
//     if (!isOldPasswordValid) {
//       return res.status(400).json({ success: false, message: 'Password lama salah' });
//     }

//     // Hash new password
//     const hashedNewPassword = await bcrypt.hash(newPassword, 10);

//     // Update password and reset default password flag
//     await db.query(
//       'UPDATE users SET password = ?, is_default_password = 0, updated_at = NOW() WHERE id = ?',
//       [hashedNewPassword, req.user.id]
//     );

//     res.json({
//       success: true,
//       message: 'Password berhasil diubah!'
//     });
//   } catch (error) {
//     logger.error(error, 'Change password route');
//     res.status(500).json({ success: false, message: 'Error changing password' });
//   }
// });

app.post('/api/change-password', authenticateToken, async (req, res) => {
  try {
    const { oldPassword, newPassword, confirmPassword } = req.body;

    // 1. Validasi Input
    if (!oldPassword || !newPassword || !confirmPassword) {
      return res.status(400).json({ success: false, message: 'Semua field wajib diisi' });
    }
    if (newPassword !== confirmPassword) {
      return res.status(400).json({ success: false, message: 'Password baru dan konfirmasi tidak cocok' });
    }

// 2. Ambil data user
    const userRows = await db.query('SELECT u.id, u.password, t.nama, t.email FROM users u LEFT JOIN teachers t ON u.guru_id = t.id WHERE u.id = ?', [req.user.id]);

    if (!userRows || userRows.length === 0) {
      return res.status(404).json({ success: false, message: 'User tidak ditemukan' });
    }

    const user = userRows[0];

    // 3. Verifikasi password lama
    if (!user.password) {
      return res.status(400).json({ success: false, message: 'User tidak memiliki password. Silakan hubungi admin.' });
    }
    const isOldPasswordValid = await bcrypt.compare(oldPassword, user.password);
    if (!isOldPasswordValid) {
      return res.status(400).json({ success: false, message: 'Password lama salah' });
    }

    // 4. Update password baru
    const hashedNewPassword = await bcrypt.hash(newPassword, 10);
    await db.query(
      'UPDATE users SET password = ?, is_default_password = 0, updated_at = NOW() WHERE id = ?',
      [hashedNewPassword, req.user.id]
    );

    // 5. Send email notification (optional, non-blocking)
    if (user && user.email) {
      try {
        if (typeof global.sendEmail === 'function') {
          const htmlMessage = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Password Diubah - YPWI Lutim</title>
</head>
<body style="margin: 0; padding: 0; font-family: Arial, sans-serif; background-color: #f5f5f5;">
  <div style="max-width: 600px; margin: 20px auto; background: white; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 6px rgba(0,0,0,0.1);">
    <div style="background: linear-gradient(135deg, #066e3a 0%, #0a8a4a 100%); padding: 30px; text-align: center;">
      <h1 style="margin: 0; color: white; font-size: 24px;">YPWI LUTIM</h1>
      <p style="margin: 5px 0 0 0; color: rgba(255,255,255,0.9); font-size: 14px;">Notifikasi Keamanan</p>
    </div>
    <div style="padding: 30px;">
      <h2 style="margin: 0 0 20px 0; color: #333; font-size: 20px;">🔐 Password Berhasil Diubah</h2>
      <p style="margin: 0 0 15px 0; color: #555; font-size: 16px; line-height: 1.6;">
        Assalamu'alaikum <strong>${user.nama || 'Guru'}</strong>,
      </p>
      <p style="margin: 0 0 20px 0; color: #555; font-size: 16px; line-height: 1.6;">
        Password akun YPWI Lutim Anda telah berhasil diubah.
      </p>
      <table style="width: 100%; border-collapse: collapse; margin: 20px 0;">
        <tr><td style="padding: 8px 0; border-bottom: 1px solid #eee; color: #666;">Tanggal:</td><td style="padding: 8px 0; border-bottom: 1px solid #eee; font-weight: 600;">${new Date().toLocaleDateString('id-ID')}</td></tr>
        <tr><td style="padding: 8px 0; color: #666;">Waktu:</td><td style="padding: 8px 0; font-weight: 600;">${new Date().toLocaleTimeString('id-ID', { hour12: false }).slice(0, 5)} WIB</td></tr>
      </table>
      <p style="margin: 20px 0 0 0; color: #888; font-size: 14px;">Email ini dikirim otomatis oleh sistem.</p>
    </div>
  </div>
</body>
</html>`;
          await global.sendEmail(user.email, 'Password Berhasil Diubah - YPWI Lutim', htmlMessage);
        }
      } catch (emailErr) {
        console.warn('Email notification failed (password still changed):', emailErr.message);
      }
    }

res.json({ success: true, message: 'Password berhasil diubah!' });

  } catch (error) {
    console.error('Change password error:', error.message);
    console.error('Stack trace:', error.stack);
    res.status(500).json({ success: false, message: 'Terjadi kesalahan sistem', error: error.message });
  }
});

// Render ID card template with actual data (requires REMOVE_BG_API_KEY)
app.post('/api/idcard/render', authenticateToken, async (req, res) => {
  try {
    const { template, data } = req.body;
    
    // For now, return template as-is - frontend will handle placeholder replacement
    res.json({ success: true, template });
  } catch (error) {
    console.error('ID card render error:', error.message);
    res.status(500).json({ success: false, message: 'Gagal render template' });
  }
});

// Remove Background API endpoint (requires REMOVE_BG_API_KEY in .env)
app.post('/api/remove-bg', authenticateToken, async (req, res) => {
  try {
    const { imageUrl } = req.body;
    
    if (!process.env.REMOVE_BG_API_KEY) {
      return res.status(500).json({ success: false, message: 'Remove.bg API key tidak dikonfigurasi' });
    }
    
    if (!imageUrl) {
      return res.status(400).json({ success: false, message: 'imageUrl diperlukan' });
    }
    
    const response = await axios.post('https://api.remove.bg/v1.0/removebg', 
      new URLSearchParams({ image_url: imageUrl }),
      {
        headers: { 'X-Api-Key': process.env.REMOVE_BG_API_KEY },
        responseType: 'arraybuffer'
      }
    );
    
    const base64 = Buffer.from(response.data).toString('base64');
    res.json({ success: true, image: `data:image/png;base64,${base64}` });
  } catch (error) {
    console.error('Remove BG error:', error.message);
    res.status(500).json({ success: false, message: 'Gagal menghapus background' });
  }
});

// ID Card Template Management
app.post('/api/idcard/templates', authenticateToken, async (req, res) => {
  try {
    const { template_name, template_data } = req.body;
    
    if (!template_name || !template_data) {
      return res.status(400).json({ success: false, message: 'Nama template dan data diperlukan' });
    }
    
    // Check if table exists, create if not
    await db.query(`
      CREATE TABLE IF NOT EXISTS idcard_templates (
        id INT AUTO_INCREMENT PRIMARY KEY,
        template_name VARCHAR(100) UNIQUE,
        template_data LONGTEXT,
        created_by INT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    
    // Insert or update template
    const existing = await db.query('SELECT id FROM idcard_templates WHERE template_name = ?', [template_name]);
    
    if (existing.length > 0) {
      await db.query(
        'UPDATE idcard_templates SET template_data = ? WHERE template_name = ?',
        [JSON.stringify(template_data), template_name]
      );
    } else {
      await db.query(
        'INSERT INTO idcard_templates (template_name, template_data, created_by) VALUES (?, ?, ?)',
        [template_name, JSON.stringify(template_data), req.user.id]
      );
    }
    
    res.json({ success: true, message: 'Template tersimpan' });
  } catch (error) {
    console.error('Save template error:', error.message);
    res.status(500).json({ success: false, message: 'Gagal menyimpan template' });
  }
});

app.get('/api/idcard/templates', authenticateToken, async (req, res) => {
  try {
    // Create table if not exists
    await db.query(`
      CREATE TABLE IF NOT EXISTS idcard_templates (
        id INT AUTO_INCREMENT PRIMARY KEY,
        template_name VARCHAR(100) UNIQUE,
        template_data LONGTEXT,
        created_by INT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    
    const templates = await db.query('SELECT id, template_name, created_at FROM idcard_templates ORDER BY created_at DESC');
    res.json({ success: true, templates });
  } catch (error) {
    console.error('Get templates error:', error.message);
    res.status(500).json({ success: false, message: 'Gagal mengambil templates' });
  }
});

app.get('/api/idcard/templates/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const templates = await db.query('SELECT template_data FROM idcard_templates WHERE id = ?', [id]);
    
    if (templates.length > 0) {
      res.json({ success: true, template: JSON.parse(templates[0].template_data) });
    } else {
      res.json({ success: false, message: 'Template tidak ditemukan' });
    }
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Generate QR code for ID card
app.get('/api/qrcode/:text', async (req, res) => {
  try {
    const text = decodeURIComponent(req.params.text);
    const size = parseInt(req.query.size) || 200;

    const qrDataUrl = await QRCode.toDataURL(text, {
      width: size,
      margin: 1,
      errorCorrectionLevel: 'M'
    });

    res.json({ success: true, qr_url: qrDataUrl });
  } catch (error) {
    console.error('QR generation error:', error);
    res.status(500).json({ success: false, message: 'Gagal generate QR' });
  }
});

// Get teacher list by tenant with completion status
app.get('/api/admin/tenant-teachers/:tenantId', authenticateOperator, async (req, res) => {
  try {
    const { tenantId } = req.params;

    // Verify tenant access
    if (!verifyTenantAccess(req, tenantId)) {
      return res.status(403).json({ success: false, message: 'Akses ditolak: Anda tidak berwenang mengakses data guru sekolah ini' });
    }

    // Get teachers for this tenant with their completion status
    const teachers = await db.query(`
      SELECT
        t.id,
        t.nama,
        t.email,
        t.no_wa,
        t.jenis_kelamin,
        t.status_aktif,
        COALESCE(u.is_profile_complete, 0) as is_profile_complete,
        COALESCE(u.is_default_password, 1) as is_default_password,
        CASE
          WHEN u.is_profile_complete = 1 THEN 100
          WHEN u.id IS NOT NULL THEN 50  -- Has account but profile not complete
          ELSE 0  -- No account
        END as persentase_kelengkapan
      FROM teacher_assignments ta
      JOIN teachers t ON ta.teacher_id = t.id
      LEFT JOIN users u ON t.id = u.guru_id
      WHERE ta.tenant_id = ?
      ORDER BY persentase_kelengkapan ASC, t.nama ASC
    `, [tenantId]);

    res.json({
      success: true,
      data: teachers
    });
  } catch (error) {
    console.error('Tenant teachers error:', error);
    res.status(500).json({ success: false, message: 'Error fetching tenant teachers' });
  }
});

async function startServer() {
  console.log('Starting server...');
  try {
    await db.initializeDatabase();
    console.log('Database initialized, starting server');

    // Run SQL migration files from migrations/ directory
    await runSqlMigrations();

    // Auto-migrate students table columns
    const db2 = require('./db');
    const columns = [
      { name: 'ransportasi', type: 'decimal(10,2) DEFAULT 0.00' },
      { name: 'subsidi', type: 'decimal(10,2) DEFAULT 0.00' },
      { name: 'privat', type: 'decimal(10,2) DEFAULT 0.00' },
      { name: 'biaya_lain', type: 'decimal(10,2) DEFAULT 0.00' },
      { name: 'biaya_lain_nama', type: 'varchar(255) DEFAULT NULL' },
      { name: 'tanggal_masuk', type: 'date DEFAULT NULL' },
      { name: 'tahun_masuk', type: 'varchar(10) DEFAULT NULL' },
      { name: 'status', type: "varchar(20) DEFAULT 'aktif'" }
    ];
    for (const col of columns) {
      try {
        await db2.query(`ALTER TABLE students ADD COLUMN ${col.name} ${col.type}`);
        console.log(`[MIGRATION] Added column: ${col.name}`);
      } catch (e) {
        if (e.code !== 'ER_DUP_FIELDNAME') {
          console.log(`[MIGRATION] Column ${col.name} already exists or error: ${e.message}`);
        }
      }
    }

    // Create upload directories if not exists
    const fs = require('fs');
    const path = require('path');
    const uploadDirs = ['public/uploads', 'public/uploads/access-requests'];
    uploadDirs.forEach(dir => {
      const fullPath = path.join(process.cwd(), dir);
      if (!fs.existsSync(fullPath)) {
        fs.mkdirSync(fullPath, { recursive: true });
        console.log(`Created directory: ${dir}`);
      }
    });

    // Create profile access requests table if not exists
    await db.query(`
      CREATE TABLE IF NOT EXISTS profile_access_requests (
        id INT AUTO_INCREMENT PRIMARY KEY,
        session_id VARCHAR(255) NOT NULL,
        requester_name VARCHAR(255) NOT NULL,
        requester_email VARCHAR(255),
        reason TEXT,
        status ENUM('pending', 'approved', 'denied') DEFAULT 'pending',
        approved_by INT,
        approved_at DATETIME,
        notes TEXT,
        selfie_url VARCHAR(500),
        ktp_url VARCHAR(500),
        ktp_nik VARCHAR(20),
        ktp_nama VARCHAR(255),
        ktp_alamat TEXT,
        ktp_tempat_lahir VARCHAR(255),
        ktp_tanggal_lahir DATE,
        ktp_jenis_kelamin VARCHAR(10),
        ktp_golongan_darah VARCHAR(5),
        ktp_agama VARCHAR(50),
        ktp_status_perkawinan VARCHAR(50),
        ktp_pekerjaan VARCHAR(100),
        ktp_kewarganegaraan VARCHAR(10),
        ktp_berlaku_hingga VARCHAR(100),
        ktp_rt_rw VARCHAR(10),
        ktp_kel_desa VARCHAR(100),
        ktp_kecamatan VARCHAR(100),
        verification_status ENUM('pending', 'verified', 'failed') DEFAULT 'pending',
        matched_teacher_id INT,
        matched_user_id INT,
        verification_token VARCHAR(255),
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX(session_id),
        INDEX(status),
        INDEX(ktp_nik),
        INDEX(verification_status)
      )
    `);

    // Add new columns if not exists (for existing tables)
    try {
      await db.query(`ALTER TABLE profile_access_requests ADD COLUMN IF NOT EXISTS ktp_golongan_darah VARCHAR(5) AFTER ktp_jenis_kelamin`);
      await db.query(`ALTER TABLE profile_access_requests ADD COLUMN IF NOT EXISTS ktp_agama VARCHAR(50) AFTER ktp_golongan_darah`);
      await db.query(`ALTER TABLE profile_access_requests ADD COLUMN IF NOT EXISTS ktp_status_perkawinan VARCHAR(50) AFTER ktp_agama`);
      await db.query(`ALTER TABLE profile_access_requests ADD COLUMN IF NOT EXISTS ktp_pekerjaan VARCHAR(100) AFTER ktp_status_perkawinan`);
      await db.query(`ALTER TABLE profile_access_requests ADD COLUMN IF NOT EXISTS ktp_kewarganegaraan VARCHAR(10) AFTER ktp_pekerjaan`);
      await db.query(`ALTER TABLE profile_access_requests ADD COLUMN IF NOT EXISTS ktp_berlaku_hingga VARCHAR(100) AFTER ktp_kewarganegaraan`);
      await db.query(`ALTER TABLE profile_access_requests ADD COLUMN IF NOT EXISTS ktp_rt_rw VARCHAR(10) AFTER ktp_berlaku_hingga`);
      await db.query(`ALTER TABLE profile_access_requests ADD COLUMN IF NOT EXISTS ktp_kel_desa VARCHAR(100) AFTER ktp_rt_rw`);
      await db.query(`ALTER TABLE profile_access_requests ADD COLUMN IF NOT EXISTS ktp_kecamatan VARCHAR(100) AFTER ktp_kel_desa`);
      await db.query(`ALTER TABLE profile_access_requests ADD COLUMN IF NOT EXISTS verification_token VARCHAR(255) AFTER matched_user_id`);
    } catch (e) {
      console.log('Profile access requests table migration note:', e.message);
    }

    // ============================================
    // Auto-Migration: Ensure missing tables and columns
    // exist on hosting DB (self-healing pattern)
    // ============================================

    // Helper: add column if it doesn't exist
    async function ensureColumn(table, column, definition) {
      try {
        const [cols] = await db.query(
          'SELECT COUNT(*) as c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
          [table, column]
        );
        if (cols.c === 0) {
          await db.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`);
          console.log(`[MIGRATION] Added column: ${table}.${column}`);
        }
      } catch (e) {
        console.log(`[MIGRATION] Column ${table}.${column}: ${e.message}`);
      }
    }

    // Helper: relax a column to NULLable only when it currently is NOT NULL.
    // Keeps the DDL a no-op on subsequent starts (avoids a table rebuild).
    async function ensureColumnNullable(table, column, definition) {
      try {
        const rows = await db.query(
          `SELECT IS_NULLABLE FROM information_schema.COLUMNS
           WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
          [table, column]
        );
        if (rows.length && rows[0].IS_NULLABLE === 'NO') {
          await db.query(`ALTER TABLE \`${table}\` MODIFY COLUMN \`${column}\` ${definition}`);
          console.log(`[MIGRATION] Made nullable: ${table}.${column}`);
        }
      } catch (e) {
        console.log(`[MIGRATION] Column ${table}.${column}: ${e.message}`);
      }
    }

    // Helper: run SQL migration files from migrations/ directory
    async function runSqlMigrations() {
      const fs = require('fs');
      const path = require('path');
      const migrationsDir = path.join(process.cwd(), 'migrations');
      
      // Create migrations history table if not exists
      await db.query(`
        CREATE TABLE IF NOT EXISTS migrations_history (
          id INT AUTO_INCREMENT PRIMARY KEY,
          filename VARCHAR(255) NOT NULL UNIQUE,
          executed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
      `);
      
      // Get already executed migrations
      const executed = await db.query('SELECT filename FROM migrations_history');
      const executedSet = new Set((executed || []).map(r => r.filename));
      
      // Read migration files
      if (!fs.existsSync(migrationsDir)) {
        console.log('[MIGRATION] No migrations directory found');
        return;
      }
      
      const files = fs.readdirSync(migrationsDir)
        .filter(f => f.endsWith('.sql'))
        .sort(); // Execute in alphabetical order
      
      for (const file of files) {
        if (executedSet.has(file)) {
          console.log(`[MIGRATION] Skipping already executed: ${file}`);
          continue;
        }
        
        const filePath = path.join(migrationsDir, file);
        const sql = fs.readFileSync(filePath, 'utf8');
        
        try {
          console.log(`[MIGRATION] Executing: ${file}`);
          // Use runMultiple for multi-statement SQL files
          await db.runMultiple(sql);
          // Record as executed
          await db.query('INSERT INTO migrations_history (filename) VALUES (?)', [file]);
          console.log(`[MIGRATION] Completed: ${file}`);
        } catch (e) {
          console.error(`[MIGRATION] Failed: ${file}`, e.message);
          // Don't throw - continue with other migrations
        }
      }
    }
    
    // Helper: create table if not exists
    async function ensureTable(sql, name) {
      try {
        await db.query(sql);
        console.log(`[MIGRATION] Ensured table: ${name}`);
      } catch (e) {
        console.log(`[MIGRATION] Table ${name}: ${e.message}`);
      }
    }

    // --- students: biaya_admin_va ---
    await ensureColumn('students', 'biaya_admin_va', 'DECIMAL(10,2) NOT NULL DEFAULT 0.00 AFTER subsidi');

    // --- students: tambahan kolom dari fix_payroll_columns_hosting.sql ---
    await ensureColumn('students', 'iuran_bulanan', 'DECIMAL(10,2) DEFAULT 0.00 AFTER jenis_kelamin');
    await ensureColumn('students', 'biaya_lain', 'DECIMAL(10,2) DEFAULT 0.00 AFTER privat');

    // --- teachers: kolom payroll yang belum ada di hosting ---
    await ensureColumn('teachers', 'tunj_umum', 'DECIMAL(12,2) NOT NULL DEFAULT 0.00 AFTER tunj_kinerja');
    await ensureColumn('teachers', 'tunj_istri', 'DECIMAL(12,2) NOT NULL DEFAULT 0.00 AFTER tunj_umum');
    await ensureColumn('teachers', 'tunj_anak', 'DECIMAL(12,2) NOT NULL DEFAULT 0.00 AFTER tunj_istri');
    await ensureColumn('teachers', 'tunj_kepala_sekolah', 'DECIMAL(12,2) NOT NULL DEFAULT 0.00 AFTER tunj_anak');
    await ensureColumn('teachers', 'tunj_wali_kelas', 'DECIMAL(12,2) NOT NULL DEFAULT 0.00 AFTER tunj_kepala_sekolah');
    await ensureColumn('teachers', 'honor_bendahara', 'DECIMAL(12,2) NOT NULL DEFAULT 0.00 AFTER tunj_wali_kelas');
    await ensureColumn('teachers', 'potongan', 'DECIMAL(12,2) NOT NULL DEFAULT 0.00 AFTER honor_bendahara');
    await ensureColumn('teachers', 'pending_password_hash', 'VARCHAR(255) DEFAULT NULL AFTER link_foto');

// --- teachers: Google Drive backup metadata for profile photos/documents ---
await ensureColumn('teachers', 'drive_profile_folder_id', 'VARCHAR(255) DEFAULT NULL AFTER pending_password_hash');
await ensureColumn('teachers', 'drive_foto_file_id', 'VARCHAR(255) DEFAULT NULL AFTER drive_profile_folder_id');
await ensureColumn('teachers', 'drive_foto_web_view_link', 'VARCHAR(500) DEFAULT NULL AFTER drive_foto_file_id');
await ensureColumn('teachers', 'drive_ktp_file_id', 'VARCHAR(255) DEFAULT NULL AFTER drive_foto_web_view_link');
await ensureColumn('teachers', 'drive_ktp_web_view_link', 'VARCHAR(500) DEFAULT NULL AFTER drive_ktp_file_id');
await ensureColumn('teachers', 'drive_kk_file_id', 'VARCHAR(255) DEFAULT NULL AFTER drive_ktp_web_view_link');
await ensureColumn('teachers', 'drive_kk_web_view_link', 'VARCHAR(500) DEFAULT NULL AFTER drive_kk_file_id');
await ensureColumn('teachers', 'drive_ijazah_file_id', 'VARCHAR(255) DEFAULT NULL AFTER drive_kk_web_view_link');
await ensureColumn('teachers', 'drive_ijazah_web_view_link', 'VARCHAR(500) DEFAULT NULL AFTER drive_ijazah_file_id');

    // --- sk_guru: flag verifikasi manual untuk bulk generate guru yang belum layak ---
    await ensureColumn('sk_guru', 'manual_verified', 'TINYINT(1) NOT NULL DEFAULT 0 COMMENT "1=SK dibuat via verifikasi manual operator (belum memenuhi syarat masa kerja)" AFTER tentag_type');

// --- sk_guru: Google Drive archive metadata ---
await ensureColumn('sk_guru', 'drive_file_id', 'VARCHAR(255) DEFAULT NULL AFTER manual_verified');
await ensureColumn('sk_guru', 'drive_file_name', 'VARCHAR(255) DEFAULT NULL AFTER drive_file_id');
await ensureColumn('sk_guru', 'drive_folder_id', 'VARCHAR(255) DEFAULT NULL AFTER drive_file_name');
await ensureColumn('sk_guru', 'drive_web_view_link', 'VARCHAR(500) DEFAULT NULL AFTER drive_folder_id');
await ensureColumn('sk_guru', 'drive_uploaded_at', 'DATETIME DEFAULT NULL AFTER drive_web_view_link');

    // --- teacher_assignments: kolom payroll override + is_paid ---
    await ensureColumn('teacher_assignments', 'is_paid', 'TINYINT(1) NOT NULL DEFAULT 1 COMMENT "1=digaji, 0=tidak"');
    await ensureColumn('teacher_assignments', 'gaji_pokok', 'DECIMAL(12,2) NOT NULL DEFAULT 0.00');
    await ensureColumn('teacher_assignments', 'tunj_kinerja', 'DECIMAL(12,2) NOT NULL DEFAULT 0.00');
    await ensureColumn('teacher_assignments', 'tunj_umum', 'DECIMAL(12,2) NOT NULL DEFAULT 0.00');
    await ensureColumn('teacher_assignments', 'tunj_istri', 'DECIMAL(12,2) NOT NULL DEFAULT 0.00');
    await ensureColumn('teacher_assignments', 'tunj_anak', 'DECIMAL(12,2) NOT NULL DEFAULT 0.00');
    await ensureColumn('teacher_assignments', 'tunj_kepala_sekolah', 'DECIMAL(12,2) NOT NULL DEFAULT 0.00');
    await ensureColumn('teacher_assignments', 'tunj_wali_kelas', 'DECIMAL(12,2) NOT NULL DEFAULT 0.00');
    await ensureColumn('teacher_assignments', 'honor_bendahara', 'DECIMAL(12,2) NOT NULL DEFAULT 0.00');
    await ensureColumn('teacher_assignments', 'tunj_kehadiran', 'DECIMAL(12,2) NOT NULL DEFAULT 0.00');
    await ensureColumn('teacher_assignments', 'potongan', 'DECIMAL(12,2) NOT NULL DEFAULT 0.00');

    // --- SPMB tables ---
    await ensureColumn('spmb_registrations', 'foto_path', 'VARCHAR(500) DEFAULT NULL');
    await ensureColumn('spmb_registrations', 'ktp_path', 'VARCHAR(500) DEFAULT NULL');
    await ensureColumn('spmb_registrations', 'kk_path', 'VARCHAR(500) DEFAULT NULL');
    await ensureColumn('spmb_registrations', 'ijazah_path', 'VARCHAR(500) DEFAULT NULL');
    await ensureColumn('spmb_registrations', 'user_id', 'INT DEFAULT NULL');

    // --- billing_payment: kolom biaya tambahan ---
    await ensureColumn('billing_payment', 'ransportasi', 'DECIMAL(12,2) DEFAULT 0.00');
    await ensureColumn('billing_payment', 'subsid', 'DECIMAL(12,2) DEFAULT 0.00');
    await ensureColumn('billing_payment', 'biaya_admin_va', 'DECIMAL(12,2) DEFAULT 0.00');

    // --- payment_admin_settings (auto-created at runtime, ensure schema) ---
    await ensureTable(`
      CREATE TABLE IF NOT EXISTS payment_admin_settings (
        id INT(11) NOT NULL AUTO_INCREMENT PRIMARY KEY,
        subject_type VARCHAR(20) NOT NULL,
        subject_id INT(11) NOT NULL,
        tenant_id VARCHAR(20) DEFAULT NULL,
        biaya_admin_va DECIMAL(12,2) NOT NULL DEFAULT 2000.00 COMMENT 'Biaya admin VA BSI per transaksi',
        keterangan TEXT DEFAULT NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uniq_subject (subject_type, subject_id),
        KEY idx_tenant (tenant_id),
        KEY idx_subject (subject_type, subject_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `, 'payment_admin_settings');

    // Seed global payment_admin_settings
    try {
      await db.query(
        `INSERT IGNORE INTO payment_admin_settings (subject_type, subject_id, biaya_admin_va, keterangan) 
         VALUES ('global', 0, 2000.00, 'Default biaya admin VA BSI - berlaku untuk semua siswa & guru')`
      );
      console.log('[MIGRATION] Seeded payment_admin_settings global');
    } catch (e) {
      console.log('[MIGRATION] payment_admin_settings seed:', e.message);
    }

    // --- bsi_export_history (track exported students to avoid duplicate exports) ---
    await ensureTable(`
      CREATE TABLE IF NOT EXISTS bsi_export_history (
        id INT(11) NOT NULL AUTO_INCREMENT PRIMARY KEY,
        student_id INT(11) NOT NULL,
        tenant_id VARCHAR(50) NOT NULL,
        va_number VARCHAR(50) NOT NULL,
        exported_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        exported_by INT(11) DEFAULT NULL COMMENT 'User ID who exported',
        export_batch VARCHAR(100) DEFAULT NULL COMMENT 'Batch identifier for grouped exports',
        UNIQUE KEY uniq_student_va (student_id, va_number),
        KEY idx_tenant (tenant_id),
        KEY idx_exported_at (exported_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `, 'bsi_export_history');

    // --- SPMB tables ---
    await ensureTable(`
      CREATE TABLE IF NOT EXISTS spmb_settings (
        id INT AUTO_INCREMENT PRIMARY KEY,
        tenant_id VARCHAR(50) NOT NULL,
        is_open TINYINT(1) DEFAULT 0,
        judul_flyer VARCHAR(255) DEFAULT NULL,
        keterangan_flyer TEXT DEFAULT NULL,
        no_wa VARCHAR(20) DEFAULT NULL,
        primary_color VARCHAR(7) DEFAULT '#066e3a',
        accent_color VARCHAR(7) DEFAULT '#f59e0b',
        school_name VARCHAR(255) DEFAULT NULL,
        school_tagline VARCHAR(255) DEFAULT NULL,
        dokumen_persyaratan TEXT DEFAULT NULL,
        logo_url TEXT DEFAULT NULL,
        logo_file_id VARCHAR(255) DEFAULT NULL,
        flyer_url TEXT DEFAULT NULL,
        flyer_file_id VARCHAR(255) DEFAULT NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uk_spmb_tenant (tenant_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `, 'spmb_settings');

    await ensureTable(`
      CREATE TABLE IF NOT EXISTS spmb_programs (
        id INT AUTO_INCREMENT PRIMARY KEY,
        tenant_id VARCHAR(50) NOT NULL,
        wave_id INT DEFAULT NULL,
        program_name VARCHAR(255) DEFAULT NULL,
        description TEXT DEFAULT NULL,
        quota INT DEFAULT 0,
        is_active TINYINT(1) DEFAULT 1,
        tanggal_buka DATE DEFAULT NULL,
        tanggal_tutup DATE DEFAULT NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        KEY idx_spmb_programs_tenant (tenant_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `, 'spmb_programs');

    await ensureTable(`
      CREATE TABLE IF NOT EXISTS spmb_waves (
        id INT AUTO_INCREMENT PRIMARY KEY,
        tenant_id VARCHAR(50) NOT NULL,
        wave_number INT DEFAULT NULL,
        wave_name VARCHAR(255) DEFAULT NULL,
        tahun_ajaran VARCHAR(20) DEFAULT NULL,
        tahun_ajaran_id INT DEFAULT NULL,
        registration_start DATE DEFAULT NULL,
        registration_end DATE DEFAULT NULL,
        max_participants INT DEFAULT 0,
        biaya_pendaftaran DECIMAL(14,2) DEFAULT NULL,
        rincian_biaya TEXT DEFAULT NULL,
        persyaratan TEXT DEFAULT NULL,
        jadwal_kegiatan TEXT DEFAULT NULL,
        contact_person VARCHAR(255) DEFAULT NULL,
        is_active TINYINT(1) DEFAULT 1,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        KEY idx_spmb_waves_tenant (tenant_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `, 'spmb_waves');

    await ensureTable(`
      CREATE TABLE IF NOT EXISTS spmb_tahun_ajaran (
        id INT AUTO_INCREMENT PRIMARY KEY,
        tenant_id VARCHAR(50) NOT NULL,
        tahun_ajaran VARCHAR(20) NOT NULL,
        is_active TINYINT(1) DEFAULT 0,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        KEY idx_spmb_ta_tenant (tenant_id),
        KEY idx_spmb_ta_tenant_active (tenant_id, is_active)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `, 'spmb_tahun_ajaran');

    await ensureTable(`
      CREATE TABLE IF NOT EXISTS spmb_faqs (
        id INT AUTO_INCREMENT PRIMARY KEY,
        tenant_id VARCHAR(50) NOT NULL,
        question TEXT DEFAULT NULL,
        answer TEXT DEFAULT NULL,
        sort_order INT DEFAULT 0,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        KEY idx_spmb_faqs_tenant (tenant_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `, 'spmb_faqs');

    await ensureTable(`
      CREATE TABLE IF NOT EXISTS spmb_stats (
        id INT AUTO_INCREMENT PRIMARY KEY,
        tenant_id VARCHAR(50) NOT NULL,
        label VARCHAR(255) DEFAULT NULL,
        value INT DEFAULT 0,
        sort_order INT DEFAULT 0,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        KEY idx_spmb_stats_tenant (tenant_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `, 'spmb_stats');

    await ensureTable(`
      CREATE TABLE IF NOT EXISTS spmb_registrations (
        id INT AUTO_INCREMENT PRIMARY KEY,
        tenant_id VARCHAR(50) NOT NULL,
        nama VARCHAR(255) DEFAULT NULL,
        nik VARCHAR(20) DEFAULT NULL,
        email VARCHAR(255) DEFAULT NULL,
        no_wa VARCHAR(20) DEFAULT NULL,
        tempat_lahir VARCHAR(255) DEFAULT NULL,
        tanggal_lahir DATE DEFAULT NULL,
        jenis_kelamin ENUM('L','P') DEFAULT NULL,
        alamat TEXT DEFAULT NULL,
        pendidikan_terakhir VARCHAR(50) DEFAULT NULL,
        jurusan VARCHAR(255) DEFAULT NULL,
        nama_sekolah_pendidikan VARCHAR(255) DEFAULT NULL,
        tahun_angkatan VARCHAR(10) DEFAULT NULL,
        tenant_id_sekolah VARCHAR(50) DEFAULT NULL,
        jabatan_di_unit VARCHAR(100) DEFAULT NULL,
        status ENUM('pending','approved','rejected') DEFAULT 'pending',
        password_hash VARCHAR(255) DEFAULT NULL,
        foto_path VARCHAR(500) DEFAULT NULL,
        ktp_path VARCHAR(500) DEFAULT NULL,
        kk_path VARCHAR(500) DEFAULT NULL,
        ijazah_path VARCHAR(500) DEFAULT NULL,
        user_id INT DEFAULT NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        KEY idx_spmb_registrations_tenant (tenant_id),
        KEY idx_spmb_registrations_user (user_id),
        CONSTRAINT fk_spmb_registrations_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `, 'spmb_registrations');

     await ensureTable(`
       CREATE TABLE IF NOT EXISTS spmb_committees (
         id INT AUTO_INCREMENT PRIMARY KEY,
         tenant_id VARCHAR(50) NOT NULL,
         teacher_id INT DEFAULT NULL,
         nama VARCHAR(255) DEFAULT NULL,
         spmb_role VARCHAR(100) DEFAULT NULL,
         is_active TINYINT(1) DEFAULT 1,
         created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
         KEY idx_spmb_committees_tenant (tenant_id),
         KEY idx_spmb_committees_teacher (teacher_id),
         CONSTRAINT fk_spmb_committees_teacher FOREIGN KEY (teacher_id) REFERENCES teachers (id) ON DELETE SET NULL
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
     `, 'spmb_committees');

     await ensureTable(`
       CREATE TABLE IF NOT EXISTS spmb_student_applications (
         id INT AUTO_INCREMENT PRIMARY KEY,
         tenant_id VARCHAR(50) NOT NULL,
         program_id INT DEFAULT NULL,
         wave_id INT DEFAULT NULL,
         nama VARCHAR(255) NOT NULL,
         nik VARCHAR(20) DEFAULT NULL,
         nisn VARCHAR(50) DEFAULT NULL,
         tempat_lahir VARCHAR(255) DEFAULT NULL,
         tanggal_lahir DATE DEFAULT NULL,
         jenis_kelamin ENUM('L','P') DEFAULT NULL,
         alamat TEXT DEFAULT NULL,
         nama_orang_tua VARCHAR(255) DEFAULT NULL,
         no_wa_ortu VARCHAR(20) DEFAULT NULL,
         email_ortu VARCHAR(255) DEFAULT NULL,
         pendidikan_terakhir VARCHAR(50) DEFAULT NULL,
         nama_sekolah_asal VARCHAR(255) DEFAULT NULL,
         tahun_lulus VARCHAR(10) DEFAULT NULL,
         status ENUM('pending','verified','accepted','rejected','enrolled') DEFAULT 'pending',
         payment_status ENUM('unpaid','paid') DEFAULT 'unpaid',
         payment_amount DECIMAL(14,2) DEFAULT 0,
         foto_path VARCHAR(500) DEFAULT NULL,
         kk_path VARCHAR(500) DEFAULT NULL,
         akta_path VARCHAR(500) DEFAULT NULL,
         ijazah_path VARCHAR(500) DEFAULT NULL,
         rapor_path VARCHAR(500) DEFAULT NULL,
         notes TEXT DEFAULT NULL,
         reviewed_by INT DEFAULT NULL,
         reviewed_at TIMESTAMP NULL DEFAULT NULL,
         student_id INT DEFAULT NULL,
         created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
         updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
         KEY idx_spmb_sa_tenant (tenant_id),
         KEY idx_spmb_sa_status (status),
         KEY idx_spmb_sa_wave (wave_id),
         KEY idx_spmb_sa_nisn (nisn)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
     `, 'spmb_student_applications');

    await ensureColumn('spmb_waves', 'registration_fee', 'DECIMAL(14,2) DEFAULT 0');
    await ensureColumn('spmb_waves', 'tahun_ajaran_id', 'INT DEFAULT NULL');
    await ensureColumn('spmb_waves', 'biaya_pendaftaran', 'DECIMAL(14,2) DEFAULT NULL');
    await ensureColumn('spmb_waves', 'rincian_biaya', 'TEXT DEFAULT NULL');
    await ensureColumn('spmb_waves', 'persyaratan', 'TEXT DEFAULT NULL');
    await ensureColumn('spmb_waves', 'jadwal_kegiatan', 'TEXT DEFAULT NULL');
    await ensureColumn('spmb_waves', 'contact_person', 'VARCHAR(255) DEFAULT NULL');
    await ensureColumn('spmb_programs', 'wave_id', 'INT DEFAULT NULL');
    await ensureColumn('spmb_student_applications', 'bukti_pembayaran_path', 'VARCHAR(500) DEFAULT NULL');
    await ensureColumn('spmb_student_applications', 'biaya_pendaftaran', 'DECIMAL(14,2) DEFAULT NULL');
    await ensureColumn('students', 'nik', 'VARCHAR(20) DEFAULT NULL');
    await ensureColumn('spmb_student_applications', 'source_student_id', 'INT DEFAULT NULL');
    await ensureColumn('spmb_student_applications', 'va_number', 'VARCHAR(32) DEFAULT NULL');
    await ensureColumn('spmb_student_applications', 'va_distributed_at', 'DATETIME DEFAULT NULL');
    await ensureColumn('spmb_student_applications', 'jadwal_kehadiran', 'TEXT DEFAULT NULL');
    await ensureColumn('spmb_settings', 'judul_flyer', 'VARCHAR(255) DEFAULT NULL');
    await ensureColumn('spmb_settings', 'keterangan_flyer', 'TEXT DEFAULT NULL');
    await ensureColumn('spmb_settings', 'no_wa', 'VARCHAR(20) DEFAULT NULL');
    await ensureColumn('spmb_settings', 'primary_color', "VARCHAR(7) DEFAULT '#066e3a'");
    await ensureColumn('spmb_settings', 'accent_color', "VARCHAR(7) DEFAULT '#f59e0b'");
    await ensureColumn('spmb_settings', 'school_name', 'VARCHAR(255) DEFAULT NULL');
    await ensureColumn('spmb_settings', 'school_tagline', 'VARCHAR(255) DEFAULT NULL');
    await ensureColumn('spmb_settings', 'logo_url', 'TEXT DEFAULT NULL');
    await ensureColumn('spmb_settings', 'logo_file_id', 'VARCHAR(255) DEFAULT NULL');
    await ensureColumn('spmb_settings', 'flyer_url', 'TEXT DEFAULT NULL');
    await ensureColumn('spmb_settings', 'flyer_file_id', 'VARCHAR(255) DEFAULT NULL');
    await ensureColumn('spmb_settings', 'dokumen_persyaratan', 'TEXT DEFAULT NULL');
    await ensureColumn('spmb_student_applications', 'dokumen_lainnya', 'TEXT DEFAULT NULL');
    await ensureColumn('spmb_settings', 'whatsapp_group_link', 'TEXT DEFAULT NULL');
    await ensureColumn('spmb_waves', 'tahun_ajaran', 'VARCHAR(20) DEFAULT NULL');
    await ensureColumn('spmb_transactions', 'application_id', 'INT DEFAULT NULL');
    await ensureColumn('spmb_committees', 'nama', 'VARCHAR(255) DEFAULT NULL');


    // --- Kafalah tables ---
    await ensureTable(`
      CREATE TABLE IF NOT EXISTS kafalah_settings (
        id INT(11) NOT NULL DEFAULT 1,
        tunj_pengabdian DECIMAL(12,2) NOT NULL DEFAULT 150000,
        tunj_fungsional DECIMAL(12,2) NOT NULL DEFAULT 100000,
        tunj_transport DECIMAL(12,2) NOT NULL DEFAULT 168000,
        tunj_tepat_waktu DECIMAL(12,2) NOT NULL DEFAULT 120000,
        tunj_tidak_cepat_pulang DECIMAL(12,2) NOT NULL DEFAULT 120000,
        tunj_prestasi_kinerja DECIMAL(12,2) NOT NULL DEFAULT 150000,
        nominal_kjm DECIMAL(12,2) NOT NULL DEFAULT 10000,
        tunj_pembina DECIMAL(12,2) NOT NULL DEFAULT 0,
        tunj_pondok DECIMAL(12,2) NOT NULL DEFAULT 0,
        tunj_anak DECIMAL(12,2) NOT NULL DEFAULT 20000,
        tunj_istri DECIMAL(12,2) NOT NULL DEFAULT 0,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `, 'kafalah_settings');

    await ensureTable(`
      CREATE TABLE IF NOT EXISTS kafalah_gaji_matrix (
        id INT(11) NOT NULL AUTO_INCREMENT,
        status_pegawai ENUM('PT','PK') NOT NULL,
        jenjang VARCHAR(20) NOT NULL,
        pendidikan VARCHAR(10) NOT NULL,
        masa_kerja_min INT(11) NOT NULL,
        masa_kerja_max INT(11) NOT NULL,
        nominal DECIMAL(12,2) NOT NULL DEFAULT 0,
        PRIMARY KEY (id),
        KEY idx_lookup (status_pegawai, jenjang, pendidikan, masa_kerja_min, masa_kerja_max)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `, 'kafalah_gaji_matrix');

    await ensureTable(`
      CREATE TABLE IF NOT EXISTS kafalah_jabatan_tunjangan (
        id INT(11) NOT NULL AUTO_INCREMENT,
        jabatan_key VARCHAR(50) NOT NULL,
        jabatan_label VARCHAR(100) NOT NULL,
        nominal DECIMAL(12,2) NOT NULL DEFAULT 0,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        UNIQUE KEY uniq_key (jabatan_key)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `, 'kafalah_jabatan_tunjangan');

    try {
      await db.query(`
        INSERT IGNORE INTO kafalah_jabatan_tunjangan (jabatan_key, jabatan_label, nominal) VALUES
          ('kepalasekolah', 'Kepala Sekolah', 800000),
          ('kepsek', 'Kepala Sekolah', 800000),
          ('pimpinanpondok', 'Pimpinan Pondok', 500000),
          ('pimpinan', 'Pimpinan', 500000),
          ('ketua', 'Ketua', 600000),
          ('wakasek', 'Wakasek', 600000),
          ('bendahara', 'Bendahara', 400000),
          ('bendaharawali', 'Bendahara/Wali Kelas', 500000),
          ('walikelas', 'Wali Kelas', 100000),
          ('walikelasmengaji', 'Wali Kelas (Mengaji)', 100000),
          ('pjinternalpondok', 'PJ. Internal Pondok', 500000),
          ('guru', 'Guru', 0),
          ('gurumapel', 'Guru Mapel', 0),
          ('gurumengaji', 'Guru Mengaji', 0),
          ('muhaffiz', 'Muhaffiz', 0),
          ('muhaffizah', 'Muhaffizah', 0),
          ('tu', 'Tata Usaha', 400000),
          ('tatacara', 'Tata Usaha', 400000),
          ('operator', 'Operator', 100000),
          ('admin', 'Admin', 0),
          ('media', 'Media', 0),
          ('security', 'Security', 150000),
          ('cleaningservice', 'Cleaning Service', 150000),
          ('bagdapur', 'Bag. Dapur', 150000),
          ('bagkantin', 'Bag. Kantin', 150000)
      `);
      console.log('[MIGRATION] Seeded kafalah_jabatan_tunjangan');
    } catch (e) {
      console.log('[MIGRATION] kafalah_jabatan_tunjangan seed:', e.message);
    }

    await ensureTable(`
      CREATE TABLE IF NOT EXISTS kafalah_kenaikan_config (
        id INT(11) NOT NULL AUTO_INCREMENT,
        status_pegawai ENUM('PT','PK') NOT NULL,
        jenjang VARCHAR(20) NOT NULL,
        pendidikan VARCHAR(20) NOT NULL,
        gaji_awal DECIMAL(12,2) NOT NULL DEFAULT 0,
        kenaikan_per_tahun DECIMAL(12,2) NOT NULL DEFAULT 0,
        interval_tahun INT(11) NOT NULL DEFAULT 2,
        masa_kerja_max INT(11) NOT NULL DEFAULT 20,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        UNIQUE KEY uniq_combo (status_pegawai, jenjang, pendidikan)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `, 'kafalah_kenaikan_config');

    await ensureTable(`
      CREATE TABLE IF NOT EXISTS kafalah_pendidikan_ref (
        id INT(11) NOT NULL AUTO_INCREMENT,
        kode VARCHAR(20) NOT NULL,
        label VARCHAR(100) NOT NULL,
        urutan INT(11) NOT NULL DEFAULT 0,
        is_active TINYINT(1) NOT NULL DEFAULT 1,
        PRIMARY KEY (id),
        UNIQUE KEY uniq_kode (kode)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `, 'kafalah_pendidikan_ref');

    try {
      await db.query(`
        INSERT IGNORE INTO kafalah_pendidikan_ref (kode, label, urutan, is_active) VALUES
          ('SMA', 'SMA / Sederajat', 1, 1),
          ('D3', 'Diploma 3 (D3)', 2, 1),
          ('S1', 'Sarjana (S1)', 3, 1),
          ('S2', 'Magister (S2)', 4, 1),
          ('S3', 'Doktor (S3)', 5, 1)
      `);
      console.log('[MIGRATION] Seeded kafalah_pendidikan_ref');
    } catch (e) {
      console.log('[MIGRATION] kafalah_pendidikan_ref seed:', e.message);
    }

    await ensureTable(`
      CREATE TABLE IF NOT EXISTS kafalah_teacher_overrides (
        id INT(11) NOT NULL AUTO_INCREMENT,
        teacher_id INT(11) NOT NULL,
        tenant_id VARCHAR(50) NOT NULL,
        is_active TINYINT(1) NOT NULL DEFAULT 0,
        tunj_struktural DECIMAL(12,2) DEFAULT NULL,
        tunj_pembina DECIMAL(12,2) DEFAULT NULL,
        tunj_pondok DECIMAL(12,2) DEFAULT NULL,
        tunj_apresiasi DECIMAL(12,2) DEFAULT NULL,
        tunj_transport DECIMAL(12,2) DEFAULT NULL,
        tunj_tepat_waktu DECIMAL(12,2) DEFAULT NULL,
        tunj_tidak_cepat_pulang DECIMAL(12,2) DEFAULT NULL,
        tunj_uang_makan DECIMAL(12,2) DEFAULT NULL,
        tunj_fungsional DECIMAL(12,2) DEFAULT NULL,
        tunj_prestasi_kinerja DECIMAL(12,2) DEFAULT NULL,
        tunj_jam_mengajar DECIMAL(12,2) DEFAULT NULL,
        tunj_istri DECIMAL(12,2) DEFAULT NULL,
        tunj_anak DECIMAL(12,2) DEFAULT NULL,
        nominal_kjm DECIMAL(12,2) DEFAULT NULL,
        pot_luar_tanggungan DECIMAL(12,2) DEFAULT NULL,
        pot_durasi_simt DECIMAL(12,2) DEFAULT NULL,
        pot_taawun DECIMAL(12,2) DEFAULT NULL,
        pot_piutang DECIMAL(12,2) DEFAULT NULL,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        UNIQUE KEY uniq_teacher_tenant (teacher_id, tenant_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `, 'kafalah_teacher_overrides');

    await ensureTable(`
      CREATE TABLE IF NOT EXISTS sk_approval_queue (
        id INT(11) NOT NULL AUTO_INCREMENT,
        teacher_id INT(11) NOT NULL,
        tenant_id VARCHAR(50) NOT NULL,
        status ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
        tentang_type ENUM('baru','jabatan') NOT NULL DEFAULT 'baru',
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        INDEX idx_teacher_tenant (teacher_id, tenant_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `, 'sk_approval_queue');

    // Pastikan tabel sk_automation_settings ada dengan id AUTO_INCREMENT
    await ensureTable(`
      CREATE TABLE IF NOT EXISTS sk_automation_settings (
        id INT(11) NOT NULL AUTO_INCREMENT,
        min_service_years INT(11) NOT NULL DEFAULT 2,
        auto_generate_enabled TINYINT(1) NOT NULL DEFAULT 1,
        schedule_day INT(11) NOT NULL DEFAULT 1,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        auto_generate_date VARCHAR(5) DEFAULT '01-01',
        PRIMARY KEY (id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `, 'sk_automation_settings');

    // Perbaiki tabel lama yang id-nya belum AUTO_INCREMENT (INSERT default row gagal -> settings 500)
    try {
      const idColumn = await db.query("SHOW COLUMNS FROM sk_automation_settings LIKE 'id'");
      if (idColumn && idColumn[0] && !String(idColumn[0].Extra || '').toLowerCase().includes('auto_increment')) {
        await db.query('ALTER TABLE sk_automation_settings MODIFY COLUMN id INT(11) NOT NULL AUTO_INCREMENT');
        console.log('[MIGRATION] sk_automation_settings.id -> AUTO_INCREMENT');
      }
    } catch (e) {
      console.log('[MIGRATION] sk_automation_settings auto_increment check:', e.message);
    }

    // Seed 1 baris default agar scheduler auto-generate menemukan pengaturan
    try {
      const skSettingsRows = await db.query('SELECT id FROM sk_automation_settings LIMIT 1');
      if (!skSettingsRows || skSettingsRows.length === 0) {
        await db.query(
          'INSERT INTO sk_automation_settings (min_service_years, auto_generate_enabled, auto_generate_date) VALUES (?, ?, ?)',
          [2, 1, '01-01']
        );
        console.log('[MIGRATION] Seeded sk_automation_settings default row');
      }
    } catch (e) {
      console.log('[MIGRATION] sk_automation_settings seed:', e.message);
    }

    // Migration: Add new columns to existing kafalah_teacher_overrides table.
    // Each column is guarded via information_schema so this is safe to run on
    // every start and on both MySQL and MariaDB (ADD COLUMN IF NOT EXISTS is
    // MariaDB-only and would throw silently-failed DDL on MySQL).
    await ensureColumn('kafalah_teacher_overrides', 'is_active', 'TINYINT(1) NOT NULL DEFAULT 0');
    await ensureColumn('kafalah_teacher_overrides', 'tunj_transport', 'DECIMAL(12,2) DEFAULT NULL');
    await ensureColumn('kafalah_teacher_overrides', 'tunj_tepat_waktu', 'DECIMAL(12,2) DEFAULT NULL');
    await ensureColumn('kafalah_teacher_overrides', 'tunj_tidak_cepat_pulang', 'DECIMAL(12,2) DEFAULT NULL');
    await ensureColumn('kafalah_teacher_overrides', 'tunj_uang_makan', 'DECIMAL(12,2) DEFAULT NULL');
    await ensureColumn('kafalah_teacher_overrides', 'tunj_fungsional', 'DECIMAL(12,2) DEFAULT NULL');
    await ensureColumn('kafalah_teacher_overrides', 'tunj_prestasi_kinerja', 'DECIMAL(12,2) DEFAULT NULL');
    await ensureColumn('kafalah_teacher_overrides', 'tunj_jam_mengajar', 'DECIMAL(12,2) DEFAULT NULL');
    await ensureColumn('kafalah_teacher_overrides', 'tunj_istri', 'DECIMAL(12,2) DEFAULT NULL');
    await ensureColumn('kafalah_teacher_overrides', 'tunj_anak', 'DECIMAL(12,2) DEFAULT NULL');
    await ensureColumn('kafalah_teacher_overrides', 'nominal_kjm', 'DECIMAL(12,2) DEFAULT NULL');
    await ensureColumn('kafalah_teacher_overrides', 'pot_luar_tanggungan', 'DECIMAL(12,2) DEFAULT NULL');
    await ensureColumn('kafalah_teacher_overrides', 'pot_durasi_simt', 'DECIMAL(12,2) DEFAULT NULL');
    await ensureColumn('kafalah_teacher_overrides', 'pot_taawun', 'DECIMAL(12,2) DEFAULT NULL');
    await ensureColumn('kafalah_teacher_overrides', 'pot_piutang', 'DECIMAL(12,2) DEFAULT NULL');
    // Change existing columns to DEFAULT NULL only when still NOT NULL.
    for (const col of ['tunj_struktural', 'tunj_pembina', 'tunj_pondok', 'tunj_apresiasi']) {
      await ensureColumnNullable('kafalah_teacher_overrides', col, 'DECIMAL(12,2) DEFAULT NULL');
    }

    await ensureTable(`
      CREATE TABLE IF NOT EXISTS kafalah_payroll (
        id INT(11) NOT NULL AUTO_INCREMENT,
        teacher_id INT(11) NOT NULL,
        tenant_id VARCHAR(50) NOT NULL,
        periode_mulai DATE NOT NULL,
        periode_selesai DATE NOT NULL,
        label_periode VARCHAR(50) DEFAULT NULL,
        nama VARCHAR(200) DEFAULT NULL,
        nik VARCHAR(30) DEFAULT NULL,
        jabatan VARCHAR(100) DEFAULT NULL,
        status_pegawai VARCHAR(10) DEFAULT NULL,
        jenjang VARCHAR(20) DEFAULT NULL,
        pendidikan VARCHAR(10) DEFAULT NULL,
        masa_kerja_tahun INT(11) DEFAULT 0,
        jumlah_anak INT(11) DEFAULT 0,
        predikat_kinerja VARCHAR(5) DEFAULT NULL,
        hari_efektif INT(11) DEFAULT 0,
        hadir INT(11) DEFAULT 0,
        tidak_hadir INT(11) DEFAULT 0,
        tepat_waktu INT(11) DEFAULT 0,
        terlambat INT(11) DEFAULT 0,
        tidak_absen_masuk INT(11) DEFAULT 0,
        cepat_pulang INT(11) DEFAULT 0,
        tidak_absen_pulang INT(11) DEFAULT 0,
        kjm INT(11) DEFAULT 0,
        kafalah_pokok DECIMAL(12,2) NOT NULL DEFAULT 0,
        tunj_keluarga_istri DECIMAL(12,2) NOT NULL DEFAULT 0,
        tunj_keluarga_anak DECIMAL(12,2) NOT NULL DEFAULT 0,
        total_a DECIMAL(14,2) NOT NULL DEFAULT 0,
        tunj_struktural DECIMAL(12,2) NOT NULL DEFAULT 0,
        tunj_pengabdian DECIMAL(12,2) NOT NULL DEFAULT 0,
        tunj_fungsional DECIMAL(12,2) NOT NULL DEFAULT 0,
        tunj_pembina DECIMAL(12,2) NOT NULL DEFAULT 0,
        tunj_pondok DECIMAL(12,2) NOT NULL DEFAULT 0,
        tunj_transport DECIMAL(12,2) NOT NULL DEFAULT 0,
        tunj_tepat_waktu DECIMAL(12,2) NOT NULL DEFAULT 0,
        tunj_tidak_cepat_pulang DECIMAL(12,2) NOT NULL DEFAULT 0,
        tunj_kjm DECIMAL(12,2) NOT NULL DEFAULT 0,
        tunj_prestasi_kinerja DECIMAL(12,2) NOT NULL DEFAULT 0,
        tunj_apresiasi DECIMAL(12,2) NOT NULL DEFAULT 0,
        total_b DECIMAL(14,2) NOT NULL DEFAULT 0,
        potong_taawun DECIMAL(12,2) NOT NULL DEFAULT 0,
        potong_simt DECIMAL(12,2) NOT NULL DEFAULT 0,
        potong_pinjaman DECIMAL(12,2) NOT NULL DEFAULT 0,
        potong_cuti_luar_tanggungan DECIMAL(12,2) NOT NULL DEFAULT 0,
        potong_persen_cuti DECIMAL(5,2) NOT NULL DEFAULT 0,
        total_c DECIMAL(14,2) NOT NULL DEFAULT 0,
        total_pendapatan DECIMAL(14,2) NOT NULL DEFAULT 0,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        created_by INT(11) DEFAULT NULL,
        PRIMARY KEY (id),
        UNIQUE KEY uniq_teacher_periode (teacher_id, tenant_id, periode_mulai, periode_selesai),
        KEY idx_periode (periode_mulai, periode_selesai),
        KEY idx_tenant (tenant_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `, 'kafalah_payroll');

    // Seed kafalah_settings default row
    try {
      await db.query('INSERT IGNORE INTO kafalah_settings (id) VALUES (1)');
      console.log('[MIGRATION] Seeded kafalah_settings');
    } catch (e) {
      console.log('[MIGRATION] kafalah_settings seed:', e.message);
    }

    // --- Tahun Ajaran tables ---
    await ensureTable(`
      CREATE TABLE IF NOT EXISTS tahun_ajaran (
        id INT(11) NOT NULL AUTO_INCREMENT PRIMARY KEY,
        nama VARCHAR(20) NOT NULL COMMENT 'Format: 2024/2025',
        tahun_mulai YEAR NOT NULL COMMENT 'Tahun mulai',
        tahun_selesai YEAR NOT NULL COMMENT 'Tahun selesai',
        bulan_mulai TINYINT(2) NOT NULL DEFAULT 7 COMMENT 'Bulan mulai TA',
        tanggal_mulai DATE NOT NULL COMMENT 'Tanggal mulai TA',
        tanggal_selesai DATE NOT NULL COMMENT 'Tanggal selesai TA',
        is_active TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Hanya 1 aktif per tenant/global',
        tenant_id VARCHAR(50) DEFAULT NULL COMMENT 'NULL = global',
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uk_ta_tenant_nama (tenant_id, nama),
        KEY idx_ta_tenant_active (tenant_id, is_active),
        KEY idx_ta_date_range (tanggal_mulai, tanggal_selesai)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `, 'tahun_ajaran');

    await ensureTable(`
      CREATE TABLE IF NOT EXISTS semester (
        id INT(11) NOT NULL AUTO_INCREMENT PRIMARY KEY,
        tahun_ajaran_id INT(11) NOT NULL,
        nama ENUM('Ganjil','Genap') NOT NULL,
        tanggal_mulai DATE NOT NULL,
        tanggal_selesai DATE NOT NULL,
        is_active TINYINT(1) NOT NULL DEFAULT 0,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uk_semester_ta_nama (tahun_ajaran_id, nama),
        KEY idx_semester_ta (tahun_ajaran_id),
        KEY idx_semester_date (tanggal_mulai, tanggal_selesai),
        CONSTRAINT fk_semester_tahun_ajaran FOREIGN KEY (tahun_ajaran_id) REFERENCES tahun_ajaran (id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `, 'semester');

    // Seed default tahun ajaran if empty
    try {
      const [taRows] = await db.query('SELECT COUNT(*) as c FROM tahun_ajaran');
      if (taRows[0].c === 0) {
        await db.query(`
          INSERT INTO tahun_ajaran (nama, tahun_mulai, tahun_selesai, bulan_mulai, tanggal_mulai, tanggal_selesai, is_active, tenant_id) VALUES
          ('2024/2025', 2024, 2025, 7, '2024-07-01', '2025-06-30', 0, NULL),
          ('2025/2026', 2025, 2026, 7, '2025-07-01', '2026-06-30', 1, NULL),
          ('2026/2027', 2026, 2027, 7, '2026-07-01', '2027-06-30', 0, NULL)
        `);
        console.log('[MIGRATION] Seeded default tahun_ajaran');
      }
    } catch (e) {
      console.log('[MIGRATION] tahun_ajaran seed:', e.message);
    }

    // ============================================
    // Admin teacher completion progress
    app.get('/api/admin/teacher-completion-progress', authenticateOperator, async (req, res) => {
      try {
        console.log('Teacher completion progress endpoint called');

        // Simple query first to test database
        const simpleCount = await db.query('SELECT COUNT(*) as count FROM teachers WHERE status_aktif = 1');
        console.log('Total active teachers:', simpleCount[0].count);

        // Get basic teacher data first
        const basicTeachers = await db.query('SELECT id, nama FROM teachers WHERE status_aktif = 1 ORDER BY nama ASC LIMIT 5');
        console.log('Sample teachers:', basicTeachers);

        // Get all active teachers with their completion data
        const teachers = await db.query(`
        SELECT
          t.id,
          t.nama,
          t.nik,
          t.nip,
          t.email,
          t.tempat_lahir,
          t.tanggal_lahir,
          t.jenis_kelamin,
          t.alamat,
          t.no_wa,
          t.status_kepegawaian,
          t.tmt,
          COUNT(ta.teacher_id) as assignment_count,
          GROUP_CONCAT(DISTINCT ta.jabatan_di_unit) as jabatan_list,
          GROUP_CONCAT(DISTINCT tn.nama_sekolah) as sekolah_list
        FROM teachers t
        LEFT JOIN teacher_assignments ta ON t.id = ta.teacher_id
        LEFT JOIN tenants tn ON ta.tenant_id = tn.tenant_id
        WHERE t.status_aktif = 1
        GROUP BY t.id
        ORDER BY t.nama ASC
      `);

        console.log('Teacher completion progress query result:', teachers.length, 'teachers found');

        // Calculate completion percentage for each teacher
        const completionData = teachers.map(teacher => {
          // Define fields to check (excluding system fields and NIY if exists)
          const fieldsToCheck = [
            'nama', 'nik', 'nip', 'email', 'tempat_lahir', 'tanggal_lahir',
            'jenis_kelamin', 'alamat', 'no_wa', 'status_kepegawaian', 'tmt'
          ];

          let filledFields = 0;
          let totalFields = fieldsToCheck.length;

          // Check each field
          fieldsToCheck.forEach(field => {
            if (teacher[field] && teacher[field].toString().trim() !== '') {
              filledFields++;
            }
          });

          // Bonus for having assignments (minimum 1)
          const hasAssignments = teacher.assignment_count > 0;
          if (hasAssignments) {
            filledFields += 1; // Bonus point for assignments
            totalFields += 1;
          }

          // Calculate percentage
          const percentage = Math.round((filledFields / totalFields) * 100);

          return {
            id: teacher.id,
            nama: teacher.nama,
            nik: teacher.nik,
            nip: teacher.nip,
            email: teacher.email,
            filled_fields: filledFields,
            total_fields: totalFields,
            has_assignments: hasAssignments,
            assignment_count: teacher.assignment_count,
            jabatan_list: teacher.jabatan_list,
            sekolah_list: teacher.sekolah_list,
            completion_percentage: percentage,
            status: percentage >= 100 ? 'Lengkap' :
              percentage >= 80 ? 'Hampir Lengkap' :
                percentage >= 50 ? 'Sedang Dilengkapi' : 'Perlu Dilengkapi'
          };
        });

        console.log('Calculated completion data sample:', completionData.slice(0, 3));

        // Calculate overall statistics
        const stats = {
          total_teachers: completionData.length,
          complete_teachers: completionData.filter(t => t.completion_percentage >= 100).length,
          average_completion: completionData.length > 0 ? Math.round(completionData.reduce((sum, t) => sum + t.completion_percentage, 0) / completionData.length) : 0,
          completion_distribution: {
            lengkap: completionData.filter(t => t.completion_percentage >= 100).length,
            hampir_lengkap: completionData.filter(t => t.completion_percentage >= 80 && t.completion_percentage < 100).length,
            sedang_dilengkapi: completionData.filter(t => t.completion_percentage >= 50 && t.completion_percentage < 80).length,
            perlu_dilengkapi: completionData.filter(t => t.completion_percentage < 50).length
          }
        };

        console.log('Completion stats:', stats);

        res.json({
          success: true,
          data: completionData,
          stats: stats
        });
      } catch (error) {
        console.error('Teacher completion progress error:', error);
        res.status(500).json({ success: false, message: 'Error fetching teacher completion progress', error: error.message });
      }
    });

  } catch (dbError) {
    console.log('Database connection failed:', dbError.message);
    console.log('Continuing without database...');
  }


  /**
   * GET /api/version
   * Public endpoint to get current app version
   */
  app.get('/api/version', (req, res) => {
    res.json({
      success: true,
      version: '1.0.3',
      timestamp: new Date().toISOString(),
      features: [
        'Scanner offline-capable',
        'Auto masuk/pulang detection',
        'Force refresh for PWA',
        'iOS compatibility'
      ]
    });
  });

  /**
   * GET /api/test-buttons
   * Test endpoint to verify button functionality
   */
  app.get('/api/test-buttons', (req, res) => {
    res.json({
      success: true,
      message: 'Server is running and buttons should work',
      timestamp: new Date().toISOString(),
      buttons: {
        torch: 'Toggle flashlight',
        switch_camera: 'Switch front/back camera',
        sync: 'Sync offline data',
        manual_scan: 'Start manual scan',
        force_refresh: 'Force app refresh',
        test: 'Test button'
      }
    });
  });

  /**
   * POST /api/log-click
   * Log button clicks from scanner (for mobile debugging)
   */
  app.post('/api/log-click', (req, res) => {
    const { button, userAgent, timestamp } = req.body;
    console.log(`[BUTTON-CLICK] ${button} clicked at ${timestamp}`);
    console.log(`[BUTTON-CLICK] User-Agent: ${req.get('User-Agent')}`);
    console.log(`[BUTTON-CLICK] IP: ${req.ip}`);

    res.json({
      success: true,
      message: `Button ${button} click logged`,
      timestamp: new Date().toISOString()
    });
  });
  // ============================================
  // EVALUATION ENDPOINTS
  // ============================================

  // Get teachers for evaluation (by evaluator's tenant)
  app.get('/api/evaluations/teachers', authenticateToken, async (req, res) => {
    try {
      let tenantId = req.query.tenant_id;

      // Determine accessible tenants based on user role
      if (req.user.role === 'admin' && !tenantId) {
        return res.status(400).json({ success: false, message: 'tenant_id required for admin' });
      }

      // For guru with kepala_sekolah/pimpinan_pondok role, use their assigned tenant
      if (!tenantId) {
        const assignments = req.user.assignments || [];
        const relevantAssignments = assignments.filter(a =>
          ['kepala_sekolah', 'pimpinan_pondok'].includes((a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, ''))
        );
        if (relevantAssignments.length > 0) {
          tenantId = relevantAssignments[0].tenant_id;
        }
      }

      if (!tenantId) {
        return res.status(400).json({ success: false, message: 'No accessible tenant found' });
      }

      // Verify access for non-admin
      if (req.user.role === 'guru') {
        const assignments = req.user.assignments || [];
        const hasAccess = assignments.some(a =>
          a.tenant_id === tenantId &&
          ['kepala_sekolah', 'pimpinan_pondok'].includes((a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, ''))
        );
        if (!hasAccess) {
          return res.status(403).json({ success: false, message: 'Access denied to this tenant' });
        }
      }

      // Get teachers for this tenant
      const teachers = await db.query(`
          SELECT t.id, t.nama, t.scan_id, t.jenis_kelamin
          FROM teachers t
          JOIN teacher_assignments ta ON t.id = ta.teacher_id
          WHERE ta.tenant_id = ? AND t.status_aktif = 1
          ORDER BY t.nama ASC
        `, [tenantId]);

      res.json({ success: true, data: teachers });
    } catch (error) {
      console.error('Get teachers for evaluation error:', error);
      res.status(500).json({ success: false, message: 'Error fetching teachers' });
    }
  });

  // Get my evaluations (for kepala sekolah/pimpinan pondok to see their given evaluations)
  app.get('/api/evaluations/my-evaluations', authenticateToken, async (req, res) => {
    try {
      if (req.user.role !== 'guru' && req.user.role !== 'admin') {
        return res.status(403).json({ success: false, message: 'Access denied' });
      }

      let query = `
          SELECT e.*, t.nama as teacher_name, tn.nama_sekolah
          FROM evaluations e
          JOIN teachers t ON e.teacher_id = t.id
          LEFT JOIN tenants tn ON e.tenant_id = tn.tenant_id
          WHERE 1=1
        `;
      let params = [];

      if (req.user.role === 'guru') {
        query += ' AND e.evaluator_id = ?';
        params.push(req.user.id);
      }

      query += ' ORDER BY e.evaluation_date DESC, e.created_at DESC LIMIT 100';

      const evaluations = await db.query(query, params);
      res.json({ success: true, data: evaluations });
    } catch (error) {
      console.error('Get my evaluations error:', error);
      res.status(500).json({ success: false, message: 'Error fetching evaluations' });
    }
  });

  // Get evaluations summary (average score per teacher)
  app.get('/api/evaluations/summary', authenticateToken, async (req, res) => {
    try {
      let tenantId = req.query.tenant_id;

        // Tentukan tenant yang dapat diakses untuk non-admin (sekolah milik pemimpin guru ini)
        if (req.user.role === 'guru' && !tenantId) {
          tenantId = await resolveLeaderTenant(req.user);
        }

      let query = `
          SELECT 
            t.id as teacher_id,
            t.nama as teacher_name,
            COALESCE(AVG(e.score), 0) as avg_score,
            COUNT(e.id) as evaluation_count
          FROM teachers t
          JOIN teacher_assignments ta ON t.id = ta.teacher_id
          LEFT JOIN evaluations e ON t.id = e.teacher_id
        `;
      let params = [];
      let whereAdded = false;

      if (tenantId) {
        query += ' WHERE ta.tenant_id = ?';
        params.push(tenantId);
        whereAdded = true;
      }

      query += ' GROUP BY t.id, t.nama ORDER BY avg_score DESC';

      const summary = await db.query(query, params);
      res.json({ success: true, data: summary });
    } catch (error) {
      console.error('Get evaluations summary error:', error);
      res.status(500).json({ success: false, message: 'Error fetching summary' });
    }
  });

  // Create evaluation
  app.post('/api/evaluations', authenticateToken, async (req, res) => {
    try {
      const { teacher_id, score, category, notes, evaluation_date } = req.body;

      if (!teacher_id || score === undefined) {
        return res.status(400).json({ success: false, message: 'teacher_id and score required' });
      }

      // Validate score (1-5)
      if (score < 1 || score > 5) {
        return res.status(400).json({ success: false, message: 'Score must be between 1 and 5' });
      }

      // Determine tenant from teacher's assignment
      const [assignment] = await db.query(
        'SELECT tenant_id FROM teacher_assignments WHERE teacher_id = ? LIMIT 1',
        [teacher_id]
      );

      if (!assignment) {
        return res.status(404).json({ success: false, message: 'Teacher not found or not assigned to any tenant' });
      }

      const tenant_id = assignment.tenant_id;

      // Verify evaluator access - only kepala_sekolah/pimpinan_pondok can evaluate
      if (req.user.role === 'guru') {
        const assignments = req.user.assignments || [];
        const hasAccess = assignments.some(a =>
          a.tenant_id === tenant_id &&
          ['kepala_sekolah', 'pimpinan_pondok'].includes((a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, ''))
        );
        if (!hasAccess) {
          return res.status(403).json({ success: false, message: 'Only kepala sekolah or pimpinan pondok can evaluate teachers' });
        }
      } else if (req.user.role === 'admin') {
        // Admin can evaluate anyone - access granted
      } else {
        return res.status(403).json({ success: false, message: 'Insufficient permissions' });
      }

      const evaluator_id = req.user.id;

      const result = await db.query(
        `INSERT INTO evaluations (teacher_id, evaluator_id, tenant_id, score, category, notes, evaluation_date) 
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [teacher_id, evaluator_id, tenant_id, score, category || 'kehadiran', notes || '', evaluation_date || new Date().toISOString().split('T')[0]]
      );

      res.json({ success: true, message: 'Evaluation recorded', data: { id: result.insertId } });
    } catch (error) {
      console.error('Create evaluation error:', error);
      res.status(500).json({ success: false, message: 'Error creating evaluation' });
    }
  });

  // Get evaluations (for viewing)
  app.get('/api/evaluations', authenticateToken, async (req, res) => {
    try {
      let tenantId = req.query.tenant_id;
      const teacherId = req.query.teacher_id;

        // Tentukan tenant yang dapat diakses untuk non-admin (sekolah milik pemimpin guru ini)
        if (req.user.role === 'guru' && !tenantId) {
          tenantId = await resolveLeaderTenant(req.user);
        }

      let query = `
          SELECT e.*, t.nama as teacher_name, u.username as evaluator_name
          FROM evaluations e
          JOIN teachers t ON e.teacher_id = t.id
          JOIN users u ON e.evaluator_id = u.id
          WHERE 1=1
        `;
      const params = [];

      if (tenantId) {
        query += ' AND e.tenant_id = ?';
        params.push(tenantId);
      }

      if (teacherId) {
        query += ' AND e.teacher_id = ?';
        params.push(teacherId);
      }

      query += ' ORDER BY e.evaluation_date DESC, e.created_at DESC LIMIT 100';

      const evaluations = await db.query(query, params);

      res.json({ success: true, data: evaluations });
    } catch (error) {
      console.error('Get evaluations error:', error);
      res.status(500).json({ success: false, message: 'Error fetching evaluations' });
    }
  });

  // ============================================
  // AUTOMATIC EVALUATION FROM ATTENDANCE
  // ============================================

  async function calculateAutoEvaluation(teacher_id, tenant_id, month = null) {
    if (!month) {
      const now = new Date();
      month = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
    }

    try {
      const stats = await db.query(`
          SELECT 
            COUNT(*) as total_days,
            SUM(CASE WHEN status = 'hadir' THEN 1 ELSE 0 END) as present_days,
            SUM(CASE WHEN status = 'telat' THEN 1 ELSE 0 END) as late_days,
            SUM(CASE WHEN status = 'alpha' OR status IS NULL THEN 1 ELSE 0 END) as alpha_days
          FROM absensi 
          WHERE teacher_id = ? AND tenant_id = ? AND DATE_FORMAT(waktu_scan, '%Y-%m') = ?
          AND (status = 'hadir' OR status = 'telat' OR status = 'alpha')
        `, [teacher_id, tenant_id, month]);

      const stat = stats[0] || { total_days: 0, present_days: 0, late_days: 0, alpha_days: 0 };

      let score = 0;
      if (stat.total_days > 0) {
        const rate = (stat.present_days / stat.total_days) * 100;
        if (rate >= 95) score = 5.0;
        else if (rate >= 90) score = 4.5;
        else if (rate >= 85) score = 4.0;
        else if (rate >= 80) score = 3.5;
        else if (rate >= 75) score = 3.0;
        else if (rate >= 70) score = 2.5;
        else if (rate >= 65) score = 2.0;
        else score = 1.0;
      }

      return {
        score: parseFloat(score.toFixed(2)),
        total_days: stat.total_days,
        present_days: stat.present_days,
        late_days: stat.late_days,
        alpha_days: stat.alpha_days
      };
    } catch (error) {
      console.error('Auto evaluation error:', error);
      return { score: 0, total_days: 0, present_days: 0, late_days: 0, alpha_days: 0 };
    }
  }

  // Run auto evaluation for all teachers
  app.post('/api/evaluations/auto-calculate', authenticateToken, async (req, res) => {
    try {
       const userRole = req.user.role;
       const isAdmin = await isYayasanLeader(req.user);

        // Get user's assigned tenant if not admin (hanya Ketua/admin yang dapat semua sekolah)
        let tenantId = null;
        if (!isAdmin) {
          tenantId = await resolveLeaderTenant(req.user);
          if (!tenantId) {
            return res.status(403).json({ success: false, message: 'Akses ditolak. Tidak ditemukan unit yang Anda pimpin.' });
          }
        }

      // Get teachers based on role
      let teachers;
      if (isAdmin) {
        teachers = await db.query('SELECT id, tenant_id FROM teachers WHERE status_aktif = 1');
      } else {
        teachers = await db.query('SELECT id, tenant_id FROM teachers WHERE status_aktif = 1 AND tenant_id = ?', [tenantId]);
      }

      const results = [];

      for (const teacher of teachers) {
        const evalData = await calculateAutoEvaluation(teacher.id, teacher.tenant_id);

        if (evalData.total_days > 0 && evalData.score > 0) {
          await db.query(`
              INSERT INTO evaluations (teacher_id, evaluator_id, tenant_id, score, category, notes, evaluation_date)
              VALUES (?, NULL, ?, ?, 'kehadiran', ?, CURDATE())
              ON DUPLICATE KEY UPDATE score = VALUES(score), notes = VALUES(notes)
            `, [teacher.id, teacher.tenant_id, evalData.score, `Otomatis: ${evalData.present_days}/${evalData.total_days} hari hadir`]);

          results.push({ teacher_id: teacher.id, score: evalData.score });
        }
      }

      res.json({ success: true, message: `Berhasil menilai ${results.length} guru`, data: results });
    } catch (error) {
      console.error('Auto calculate error:', error);
      res.status(500).json({ success: false, message: 'Error auto calculating evaluations' });
    }
  });

  // Get all evaluations (for Ketua Yayasan - admin can see all)
  app.get('/api/evaluations/all', authenticateToken, async (req, res) => {
    try {
      if (!(await isYayasanLeader(req.user))) {
        return res.status(403).json({ success: false, message: 'Hanya Ketua Yayasan yang bisa melihat semua nilai' });
      }

      const query = `
          SELECT e.*, t.nama as teacher_name, tn.nama_sekolah, u.username as evaluator_name
          FROM evaluations e
          JOIN teachers t ON e.teacher_id = t.id
          JOIN tenants tn ON e.tenant_id = tn.tenant_id
          LEFT JOIN users u ON e.evaluator_id = u.id
          ORDER BY e.tenant_id, e.evaluation_date DESC
        `;

      const evaluations = await db.query(query);
      res.json({ success: true, data: evaluations });
    } catch (error) {
      console.error('Get all evaluations error:', error);
      res.status(500).json({ success: false, message: 'Error fetching all evaluations' });
    }
  });

  // Get evaluation summary across all schools (for Ketua Yayasan dashboard)
  app.get('/api/evaluations/yayasan-summary', authenticateToken, async (req, res) => {
    try {
      if (!(await isYayasanLeader(req.user))) {
        return res.status(403).json({ success: false, message: 'Hanya Ketua Yayasan yang bisa melihat ringkasan yayasan' });
      }

      const summary = await db.query(`
          SELECT 
            e.tenant_id,
            tn.nama_sekolah,
            COUNT(DISTINCT e.teacher_id) as total_guru,
            AVG(e.score) as avg_score,
            MIN(e.score) as min_score,
            MAX(e.score) as max_score
          FROM evaluations e
          JOIN tenants tn ON e.tenant_id = tn.tenant_id
          WHERE e.evaluation_date >= DATE_SUB(CURDATE(), INTERVAL 3 MONTH)
          GROUP BY e.tenant_id, tn.nama_sekolah
          ORDER BY avg_score DESC
        `);

      res.json({ success: true, data: summary });
    } catch (error) {
      console.error('Yayasan summary error:', error);
      res.status(500).json({ success: false, message: 'Error fetching yayasan summary' });
    }
  });

  // ============================================
  // END EVALUATION ENDPOINTS
  // ============================================

  // ============================================
  // WHATSAPP WEBHOOK (Meta Graph API)
  // ============================================
  const crypto = require('crypto');

  app.get('/api/whatsapp/webhook', (req, res) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];

    if (mode && token) {
      if (mode === 'subscribe' && token === process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN) {
        console.log('[WA] Webhook terverifikasi oleh Meta');
        res.status(200).send(challenge);
      } else {
        res.sendStatus(403);
      }
    } else {
      res.sendStatus(400);
    }
  });

// POST /api/whatsapp/webhook - Webhook untuk menerima pesan dari Meta WhatsApp API
   app.post('/api/whatsapp/webhook', async (req, res) => {
     const signature = req.headers['x-hub-signature-256'];
     if (signature && process.env.WHATSAPP_APP_SECRET) {
       const rawBody = JSON.stringify(req.body);
       const expected = 'sha256=' + crypto.createHmac('sha256', process.env.WHATSAPP_APP_SECRET).update(rawBody).digest('hex');
       if (signature !== expected) {
         console.warn('[WA] Webhook signature mismatch — meneruskan payload untuk testing');
       }
     } else if (signature && !process.env.WHATSAPP_APP_SECRET) {
       console.warn('[WA] Webhook signature mismatch — tambahkan WHATSAPP_APP_SECRET di .env untuk verifikasi penuh');
     }

     const payload = req.body;

     if (payload.object !== 'whatsapp_business_account') {
       return res.sendStatus(404);
     }

     payload.entry?.forEach(async (entry) => {
       entry.changes?.forEach(async (change) => {
         if (change.field === 'messages') {
           const value = change.value;
           const contacts = value.contacts || [];
           const contactMap = {};
           contacts.forEach(c => {
             contactMap[c.wa_id] = c.profile?.name || c.verified_name || null;
           });

            value.messages?.forEach(async (msg) => {
              const from = msg.from;
              const messageType = msg.type;
              const profileName = contactMap[from] || msg.profile?.name || null;

              // Handle media content (image, document, video, audio)
              let textBody = '';
              let mediaUrl = null;
              if (messageType === 'text') {
                textBody = msg.text?.body || '';
              } else if (msg[messageType]?.link) {
                mediaUrl = msg[messageType].link;
                textBody = `[${messageType}]`;
              } else {
                textBody = `[${messageType}]`;
              }

              console.log(`[WA] Pesan Masuk | Dari: ${from} | Tipe: ${messageType} | Isi: ${textBody}`);

              // Simpan ke database
              try {
                // Cari parent berdasarkan nomor WA
                const parent = await db.query(
                  'SELECT id FROM parents WHERE REPLACE(REPLACE(no_wa, "+", ""), " ", "") LIKE CONCAT("%", REPLACE(REPLACE(?, "+", ""), " ", ""), "%") OR REPLACE(REPLACE(no_wa, "+", ""), " ", "") = ?',
                  [from, from]
                );

                const parentId = parent?.[0]?.id || null;

                 await db.query(
                   `INSERT INTO whatsapp_messages 
                    (from_phone, message, message_type, wa_message_id, profile_name, parent_id, status, direction, media_url) 
                    VALUES (?, ?, ?, ?, ?, ?, 'received', 'incoming', ?)`,
                   [from, textBody || '', messageType, msg.id, profileName, parentId, mediaUrl]
                 );
              } catch (e) {
                console.error('[WA] Gagal menyimpan pesan masuk:', e.message);
              }

              if (messageType === 'text') {
                const normalized = String(textBody).trim().toUpperCase();

                if (normalized === 'STOP') {
                  console.log(`[WA] Stop opt-out request: ${from}`);
                } else if (normalized === 'YA' || /^OTP[- ]/.test(normalized)) {
                  console.log(`[WA] Balasan OTP dari ${from}: ${textBody}`);
                }
              }
            });
        }

        if (change.field === 'messaging_status') {
          const status = change.value;
          console.log('[WA] Status Update:', JSON.stringify(status));
          
          // Update message status in database
          try {
            const messageId = status.id;
            const messageStatus = status.status; // sent, delivered, read, failed
            
            if (messageId && messageStatus) {
              await db.query(
                'UPDATE whatsapp_messages SET status = ? WHERE wa_message_id = ?',
                [messageStatus, messageId]
              );
              console.log(`[WA] Status updated: ${messageId} -> ${messageStatus}`);
              
              // Log read receipts
              if (messageStatus === 'read') {
                const timestamp = status.timestamp ? new Date(parseInt(status.timestamp) * 1000) : new Date();
                console.log(`[WA] Message read at ${timestamp.toISOString()}`);
              }
            }
          } catch (e) {
            console.error('[WA] Error updating status:', e.message);
          }
        }
      });
    });

    res.status(200).send('EVENT_RECEIVED');
  });

  // 404 untuk endpoint /api yang tidak dikenal: selalu JSON (bukan HTML)
  app.use('/api', (req, res) => {
    res.status(404).json({ success: false, message: 'Endpoint API tidak ditemukan: ' + req.method + ' ' + req.originalUrl });
  });

  app.use((req, res, next) => {
    // Debugging mentah: lihat semua header yang benar-benar masuk ke server
    console.log("Daftar Header Lengkap:", req.headers);
    next();
  });

app.listen(PORT, '0.0.0.0', () => {
      console.log('🚀 Server YPWI Lutim berjalan di http://localhost:' + PORT);
      console.log('🌐 Juga dapat diakses di http://0.0.0.0:' + PORT + ' atau IP lokal Anda');
      console.log('🔐 Login endpoint: POST /api/auth/login');
      console.log('📊 Dashboard endpoint: GET /api/dashboard (protected)');
      console.log('📱 Scanner endpoints: POST /api/scanner/attendance, POST /api/scanner/register');
      console.log('🔍 QR Generator: GET /api/scanner/qr/generate?scan_id=XXX');
    });

    // Cleanup old progress entries (> 24 jam) setiap 1 jam
    const cleanupOldProgress = async () => {
      try {
        const cutoff = Date.now() - (24 * 60 * 60 * 1000);
        const result = await db.query(
          'DELETE FROM sk_bulk_progress WHERE completed_at IS NOT NULL AND completed_at < ?',
          [cutoff]
        );
        const affectedRows = Array.isArray(result) ? result[0]?.affectedRows : result?.affectedRows;
        if (affectedRows > 0) {
          console.log('[CLEANUP] Deleted ' + affectedRows + ' old progress entries');
        }
      } catch (e) {
        console.error('[CLEANUP] Progress cleanup error:', e.message);
      }
    };
    // Jalankan sekali setelah 10 detik, lalu setiap 1 jam
    setTimeout(cleanupOldProgress, 10000);
    setInterval(cleanupOldProgress, 60 * 60 * 1000);

    require('./scheduler');
  }

startServer().catch(err => {
  console.error('Server start failed:', err.message);
  process.exit(1);
});

app.use('/api', require('./src/routes/bsi-import'));
app.use('/api', require('./src/routes/spp-summary'));
