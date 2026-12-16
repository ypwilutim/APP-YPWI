// ============================================================
// AUTH MIDDLEWARE - Authentication & Authorization
// Extracted from server.js for modular architecture
// ============================================================

const jwt = require('jsonwebtoken');
const db = require('../../db');
const { logToFile } = require('../middlewares/logger');

const SECRET_KEY = process.env.JWT_SECRET || 'ypwi-secret-key-2026';

// ============================================================
// MIDDLEWARE
// ============================================================

const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) {
    return res.status(401).json({
      success: false,
      message: 'Akses ditolak. Token tidak ditemukan.'
    });
  }

  jwt.verify(token, SECRET_KEY, async (err, user) => {
    if (err) {
      return res.status(403).json({
        success: false,
        message: 'Akses ditolak. Token tidak valid.'
      });
    }
    console.log('[AUTH_DEBUG] JWT verified, user:', { id: user.id, role: user.role, guru_id: user.guru_id });
    req.user = user;

    // Use assignments from JWT if present (backward compatible), otherwise load from database
    if (user.assignments && user.assignments.length > 0) {
      req.user.assignments = user.assignments;
      console.log('[AUTH_DEBUG] Using assignments from JWT, count:', user.assignments.length);
    } else if (user.guru_id) {
      try {
        console.log('[AUTH_DEBUG] Loading assignments from DB for guru_id:', user.guru_id);
        const assignments = await db.query(
          'SELECT ta.tenant_id, ta.jabatan_di_unit, t.nama_sekolah FROM teacher_assignments ta JOIN tenants t ON ta.tenant_id = t.tenant_id WHERE ta.teacher_id = ?',
          [user.guru_id]
        );
        req.user.assignments = assignments;
        console.log('[AUTH_DEBUG] Loaded assignments from DB:', assignments?.length || 0, 'data:', assignments);
      } catch (error) {
        req.user.assignments = [];
        console.error('[AUTH_DEBUG] Error loading assignments:', error.message);
      }
    } else {
      req.user.assignments = [];
    }

    next();
  });
};

const authenticateAdmin = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  logToFile(`AUTH_ADMIN: Endpoint called, authHeader=${!!authHeader}, token=${!!token}`);

  if (!token) {
    logToFile('AUTH_ADMIN: No token found - returning 401');
    return res.status(401).json({ success: false, message: 'Access denied. Token not found.' });
  }
  jwt.verify(token, SECRET_KEY, async (err, user) => {
    logToFile(`AUTH_ADMIN: JWT verify - error=${!!err}, user=${!!user}`);
    if (err) {
      logToFile('AUTH_ADMIN: JWT invalid - returning 403');
      return res.status(403).json({ success: false, message: 'Access denied. Token not valid.' });
    }

    // Load assignments if not present in JWT (backward compatible)
    if (!user.assignments || user.assignments.length === 0) {
      if (user.guru_id) {
        try {
          const assignments = await db.query(
            'SELECT ta.tenant_id, ta.jabatan_di_unit, t.nama_sekolah FROM teacher_assignments ta JOIN tenants t ON ta.tenant_id = t.tenant_id WHERE ta.teacher_id = ?',
            [user.guru_id]
          );
          user.assignments = assignments;
          logToFile(`AUTH_ADMIN: Loaded assignments count=${assignments.length}`);
        } catch (error) {
          user.assignments = [];
          logToFile(`AUTH_ADMIN: Error loading assignments - ${error.message}`);
        }
      } else {
        user.assignments = [];
      }
    }

    // Allow admin OR guru with operator assignments
    const adminRoles = ['admin', 'tu', 'tatausaha', 'operator', 'ta', 'tata_usaha'];
    const hasAdminAccess = user.role === 'admin' ||
      (user.role === 'guru' && user.assignments &&
        user.assignments.some(a => adminRoles.includes((a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, ''))));

    logToFile(`AUTH_ADMIN: User role=${user.role}, hasAdminAccess=${hasAdminAccess}`);

    if (!hasAdminAccess) {
      logToFile('AUTH_ADMIN: Access denied - not admin/operator');
      return res.status(403).json({ success: false, message: 'Access denied. Admin/Operator role required.' });
    }
    logToFile('AUTH_ADMIN: Access granted');
    req.user = user;
    next();
  });
};

const authenticateOperator = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  logToFile(`AUTH_OPERATOR: Endpoint called, hasToken=${!!token}`);
  if (!token) {
    logToFile('AUTH_OPERATOR: No token found - returning 401');
    return res.status(401).json({ success: false, message: 'Access denied. Token not found.' });
  }
  jwt.verify(token, SECRET_KEY, async (err, user) => {
    if (err) {
      return res.status(403).json({ success: false, message: 'Access denied. Token not valid.' });
    }

    // Load assignments for role-based access (needed for both admin and guru)
    // Prefer assignments from JWT if present (backward compatible with old tokens)
    if (!user.assignments || user.assignments.length === 0) {
      // Only load assignments if user has guru_id (not for pure admin users)
      if (user.guru_id) {
        try {
          const assignments = await db.query(
            'SELECT ta.tenant_id, ta.jabatan_di_unit, t.nama_sekolah FROM teacher_assignments ta JOIN tenants t ON ta.tenant_id = t.tenant_id WHERE ta.teacher_id = ?',
            [user.guru_id]
          );
          user.assignments = assignments;
        } catch (error) {
          user.assignments = [];
        }
      } else {
        user.assignments = [];
      }
    }
    req.user = user;

    // Admin boleh semua
    if (user.role === 'admin') {
      logToFile(`AUTH_OPERATOR: Admin access granted`);
      return next();
    }
    // Bendahara (role khusus) boleh akses endpoint operasional
    if (user.role === 'bendahara') {
      logToFile(`AUTH_OPERATOR: Bendahara role access granted`);
      return next();
    }
    // Guru dengan assignment admin/TU/operator/bendahara/SDM: boleh akses
    if (user.role === 'guru' && user.assignments) {
      const adminRoles = ['tu', 'tatausaha', 'operator', 'ta', 'tata_usaha', 'admin', 'ketua', 'kepala', 'pimpinan', 'kepalasekolah', 'bendahara', 'sdm'];
      const hasAdminRole = user.assignments.some(a =>
        adminRoles.includes((a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, ''))
      );
      // SDM Pusat / SDM Sekolah: jabatan mengandung 'sdm' (mis. 'SDM Pusat', 'Kepala SDM', 'Staff SDM')
      const hasSdmRole = user.assignments.some(a =>
        (a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, '').includes('sdm')
      );
      if (hasAdminRole || hasSdmRole) {
        logToFile(`AUTH_OPERATOR: Guru with admin/SDM role access granted`);
        return next();
      }
    }
    logToFile(`AUTH_OPERATOR: Access denied - role=${user.role}`);
    return res.status(403).json({ success: false, message: 'Akses ditolak. Peran admin/operator diperlukan.' });
  });
};

const authenticateKetua = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return res.status(401).json({ success: false, message: 'Access denied. Token not found.' });
  jwt.verify(token, SECRET_KEY, async (err, user) => {
    if (err) return res.status(403).json({ success: false, message: 'Access denied. Token not valid.' });

    if (!user.assignments || user.assignments.length === 0) {
      if (user.guru_id) {
        try {
          user.assignments = await db.query(
            'SELECT ta.tenant_id, ta.jabatan_di_unit, t.nama_sekolah FROM teacher_assignments ta JOIN tenants t ON ta.tenant_id = t.tenant_id WHERE ta.teacher_id = ?',
            [user.guru_id]
          );
        } catch (error) {
          user.assignments = [];
        }
      } else {
        user.assignments = [];
      }
    }
    req.user = user;

    const ketuaRoles = ['ketua', 'kepala', 'pimpinan', 'kepalasekolah'];
    const hasKetuaRole = user.role === 'admin' || (user.role === 'guru' && user.assignments &&
      user.assignments.some(a => ketuaRoles.includes((a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, '')))
    );

    if (!hasKetuaRole) {
      return res.status(403).json({ success: false, message: 'Akses ditolak. Peran ketua/kepala/pimpinan diperlukan.' });
    }

    // Additional check: must be at YPWILUTIM for summary endpoints
    if (user.role !== 'admin') {
      const hasYPWILUTIM = user.assignments?.some(a => a.tenant_id === 'YPWILUTIM');
      if (!hasYPWILUTIM) {
        return res.status(403).json({ success: false, message: 'Akses ditolak. Hanya untuk ketua/kepala di YPWILUTIM.' });
      }
    }
    next();
  });
};

// Access for: admin role OR guru with jabatan bendahara/admin at any tenant
// verifyTenantAccess will be used in routes to check specific tenant access
const authenticateBendahara = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) {
    return res.status(401).json({ success: false, message: 'Akses ditolak. Token tidak ditemukan.' });
  }
  jwt.verify(token, SECRET_KEY, async (err, user) => {
    if (err) {
      return res.status(403).json({ success: false, message: 'Akses ditolak. Token tidak valid.' });
    }

    if (!user.assignments || user.assignments.length === 0) {
      if (user.guru_id) {
        try {
          user.assignments = await db.query(
            'SELECT ta.tenant_id, ta.jabatan_di_unit, t.nama_sekolah FROM teacher_assignments ta JOIN tenants t ON ta.tenant_id = t.tenant_id WHERE ta.teacher_id = ?',
            [user.guru_id]
          );
        } catch (error) {
          user.assignments = [];
        }
      } else {
        user.assignments = [];
      }
    }
    req.user = user;

    // DEBUG: Log what we're checking
    console.log('[AUTH_BENDAHARA_DEBUG] user.role:', user.role, 'guru_id:', user.guru_id);
    console.log('[AUTH_BENDAHARA_DEBUG] assignments:', JSON.stringify(user.assignments));

    // 1. Role admin selalu diizinkan
    if (user.role === 'admin') {
      return next();
    }

    // 2. Guru dengan jabatan bendahara/admin/SDM di manapun tenant
    if (user.role === 'guru' && user.assignments) {
      const bendaharaRoles = ['bendahara', 'admin', 'sdm', 'sumberdayamanusia'];
      const hasBendaharaAccess = user.assignments.some(a =>
        bendaharaRoles.some(r => (a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, '').includes(r))
      );
       if (hasBendaharaAccess) {
        return next();
      }
    }

    console.log('[AUTH_BENDAHARA_DEBUG] Access DENIED - role:', user.role, 'assignments:', JSON.stringify(user.assignments || []));
    return res.status(403).json({ success: false, message: 'Akses ditolak. Peran bendahara/admin diperlukan.', debug: { role: user.role, guru_id: user.guru_id, assignments: user.assignments || [] } });
  });
};

// Access for: admin role OR guru dengan jabatan SDM
// - SDM di tenant YPWILUTIM -> boleh akses lintas tenant (req.sdmAllTenants = true)
// - SDM di tenant lain -> hanya tenant assignment-nya (req.sdmTenants = [tenant_id])
const authenticateSDM = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ success: false, message: 'Access denied. Token not found.' });
  }
  jwt.verify(token, SECRET_KEY, async (err, user) => {
    if (err) {
      return res.status(403).json({ success: false, message: 'Access denied. Token not valid.' });
    }

    if (!user.assignments || user.assignments.length === 0) {
      if (user.guru_id) {
        try {
          user.assignments = await db.query(
            'SELECT ta.tenant_id, ta.jabatan_di_unit, t.nama_sekolah FROM teacher_assignments ta JOIN tenants t ON ta.tenant_id = t.tenant_id WHERE ta.teacher_id = ?',
            [user.guru_id]
          );
        } catch (error) {
          user.assignments = [];
        }
      } else {
        user.assignments = [];
      }
    }
    req.user = user;

    // Admin selalu boleh
    if (user.role === 'admin') {
      req.sdmAllTenants = true;
      req.sdmTenants = null;
      return next();
    }

    // Guru dengan jabatan SDM di salah satu unit
    if (user.role === 'guru' && user.assignments) {
      const sdmRoles = ['sdm', 'sumberdayamanusia'];
      const sdmAssignments = (user.assignments || []).filter(a =>
        sdmRoles.some(r => (a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, '').includes(r))
      );
      if (sdmAssignments.length > 0) {
        req.sdmAllTenants = sdmAssignments.some(a => a.tenant_id === 'YPWILUTIM');
        req.sdmTenants = req.sdmAllTenants ? null : [...new Set(sdmAssignments.map(a => a.tenant_id))];
        return next();
      }
    }

    return res.status(403).json({ success: false, message: 'Akses ditolak. Peran SDM diperlukan.' });
  });
};

// Cek apakah user SDM boleh mengakses tenant tertentu
function sdmCanAccessTenant(req, tenantId) {
  if (!tenantId) return true;
  if (req.user && req.user.role === 'admin') return true;
  if (req.sdmAllTenants) return true;
  const allowed = req.sdmTenants || [];
  return allowed.includes(tenantId);
}

function verifyTenantAccess(req, requestedTenantId) {
  if (!requestedTenantId) return true;
  const userRole = req.user?.role;
  const assignments = req.user?.assignments || [];

  if (userRole === 'admin') return true;

  if (userRole === 'guru' && assignments.length > 0) {
    const adminRoles = ['tu', 'tatausaha', 'operator', 'ta', 'tata_usaha', 'admin', 'ketua', 'kepala', 'pimpinan', 'kepalasekolah', 'bendahara', 'sdm'];
    const allowedTenants = assignments
      .filter(a => {
        const normalized = (a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, '');
        return adminRoles.includes(normalized) || normalized.includes('sdm');
      })
      .map(a => a.tenant_id);

    // User YPWILUTIM bendahara boleh akses semua tenant
    if (allowedTenants.includes('YPWILUTIM')) return true;

    if (allowedTenants.includes(requestedTenantId)) return true;
  }

  return false;
}

// Returns the tenant_ids the caller may access, or null when the caller is
// allowed every tenant (admin, or a central/YPWILUTIM role). Centralizing this
// keeps tenant authorization consistent across routes.
function getAllowedTenants(req) {
  const user = req.user || {};
  const assignments = user.assignments || [];
  if (user.role === 'admin') return null;
  const adminRoles = ['tu', 'tatausaha', 'operator', 'ta', 'tata_usaha', 'admin', 'ketua', 'kepala', 'pimpinan', 'kepalasekolah', 'bendahara', 'sdm'];
  const allowed = assignments
    .filter(a => adminRoles.includes((a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, '')))
    .map(a => a.tenant_id);
  // YPWILUTIM (pusat) roles may access every tenant
  if (allowed.includes('YPWILUTIM')) return null;
  return [...new Set(allowed)];
}

function getTenantFilter(tenantId) {
  if (tenantId) {
    return { where: 'tenant_id = ?', params: [tenantId] };
  }
  return { where: '', params: [] };
}

// Check if current day matches rule days
function isDayMatch(ruleHari, currentDay) {
  if (!ruleHari || ruleHari.trim() === '') return true;

  const rule = ruleHari.toLowerCase().trim();
  const day = currentDay.toLowerCase().trim();

  if (rule.includes('-')) {
    const [start, end] = rule.split('-').map(d => d.trim());
    const days = ['minggu', 'senin', 'selasa', 'rabu', 'kamis', 'jumat', 'sabtu'];
    const startIdx = days.indexOf(start);
    const endIdx = days.indexOf(end);
    const currentIdx = days.indexOf(day);
    if (startIdx === -1 || endIdx === -1 || currentIdx === -1) return false;
    return currentIdx >= startIdx && currentIdx <= endIdx;
  }

  const ruleDays = rule.split(',').map(d => d.trim());
  return ruleDays.includes(day);
}

// Calculate distance between two coordinates (Haversine formula)
function calculateDistance(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLng = (lng2 - lng1) * Math.PI / 180;
  const a =
    Math.sin(dLat/2) * Math.sin(dLat/2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLng/2) * Math.sin(dLng/2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
  return R * c;
}

// Format Islamic message with proper greeting
function formatIslamicMessage(nama, jenis_kelamin, message) {
  const panggilan = jenis_kelamin === 'P' ? 'Ustadzah' : 'Ustadz';
  return `Assalamu'alaikum ${panggilan} ${nama}\n\n${message}\n\nBarakallahu fiikum,\n*YPWI Lutim*`;
}

function isSuperAdminTenant(tenantId) {
  return tenantId === 'YPWILUTIM';
}

function isPrivilegedOperator(user) {
  if (!user) return false;
  if (user.role === 'admin' || user.role === 'bendahara') return true;
  if (user.role === 'guru' && Array.isArray(user.assignments)) {
    const adminRoles = ['tu', 'tatausaha', 'operator', 'ta', 'tata_usaha', 'admin', 'ketua', 'kepala', 'pimpinan', 'kepalasekolah', 'bendahara', 'sdm'];
    return user.assignments.some(a => {
      const normalized = (a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, '');
      return adminRoles.includes(normalized) || normalized.includes('sdm');
    });
  }
  return false;
}

// ==================== SPMB ROLE-BASED MIDDLEWARE ====================

// SPMB Admin Sekolah: Operator/TU/TA/Admin/Ketua/Kepala Sekolah di tenant sekolah
// Bisa: kelola landing page, program, gelombang, faq, statistik, kelola pendaftar siswa & panitia
const authenticateSpmbAdmin = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) {
    return res.status(401).json({ success: false, message: 'Akses ditolak. Token tidak ditemukan.' });
  }
  jwt.verify(token, SECRET_KEY, async (err, user) => {
    if (err) {
      return res.status(403).json({ success: false, message: 'Akses ditolak. Token tidak valid.' });
    }

    // Handle SPMB Panitia JWT (role: spmb_panitia)
    if (user.role === 'spmb_panitia') {
      // Fetch committee divisions to populate user.divisions
      if (user.committee_id) {
        try {
          const divResult = await db.query(
            'SELECT division FROM spmb_committee_divisions WHERE committee_id = ?',
            [user.committee_id]
          );
          user.divisions = (divResult || []).map(r => r.division);
        } catch (e) {
          user.divisions = [];
        }
      }
      // tenant_id is already in the token
      req.user = user;
      return next();
    }

    if (!user.assignments || user.assignments.length === 0) {
      if (user.guru_id) {
        try {
          user.assignments = await db.query(
            'SELECT ta.tenant_id, ta.jabatan_di_unit, t.nama_sekolah FROM teacher_assignments ta JOIN tenants t ON ta.tenant_id = t.tenant_id WHERE ta.teacher_id = ?',
            [user.guru_id]
          );
        } catch (error) {
          user.assignments = [];
        }
      } else {
        user.assignments = [];
      }
    }
    req.user = user;

    // Admin selalu diizinkan
    if (user.role === 'admin') {
      return next();
    }

    // 1. Guru dengan jabatan operator/admin/TU/TA/ketua/kepala di tenant sekolah
    if (user.role === 'guru' && user.assignments) {
      const spmbAdminRoles = ['tu', 'tatausaha', 'operator', 'ta', 'tata_usaha', 'admin', 'ketua', 'kepala', 'pimpinan', 'kepalasekolah'];
      const hasSpmbAdminAccess = user.assignments.some(a =>
        spmbAdminRoles.some(r => (a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, '').includes(r))
      );
      if (hasSpmbAdminAccess) {
        return next();
      }
    }

    // 2. Guru yang terdaftar di kepanitiaan SPMB (teacher_assignments dengan jabatan SPMB)
    // Cek jabatan_di_unit yang mengandung kata kunci SPMB
    if (user.role === 'guru' && user.assignments) {
      const spmbCommitteeKeywords = ['spmb', 'panitia', 'pendaftaran', 'penerimaan', 'murid', 'baru'];
      const hasSpmbCommittee = user.assignments.some(a => {
        const jabatan = (a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, '');
        return spmbCommitteeKeywords.some(k => jabatan.includes(k));
      });
      if (hasSpmbCommittee) {
        return next();
      }
    }

    // 3. Cek tabel spmb_committees untuk akses panitia SPMB yang sudah disetujui
    if (user.role === 'guru' && user.guru_id) {
      try {
        const committeeCheck = await db.query(
          'SELECT tenant_id, spmb_role FROM spmb_committees WHERE teacher_id = ? AND is_active = 1',
          [user.guru_id]
        );
        if (committeeCheck && committeeCheck.length > 0) {
          // Set tenant_id dari komite SPMB pertama jika user belum punya tenant_id
          if (!user.tenant_id && committeeCheck[0].tenant_id) {
            user.tenant_id = committeeCheck[0].tenant_id;
          }
          return next();
        }
      } catch (error) {
        console.error('[SPMB_AUTH] Committee check error:', error.message);
      }
    }

    return res.status(403).json({ success: false, message: 'Akses ditolak. Peran Admin Sekolah (Operator/TU/TA/Ketua/Kepala Sekolah) atau Keanggotaan Panitia SPMB diperlukan untuk kelola SPMB.' });
  });
};

// SPMB Bendahara Sekolah: Bendahara di tenant sekolah
// Bisa: kelola transaksi SPMB (pemasukan/pengeluaran) untuk sekolahnya saja
const authenticateSpmbBendaharaSekolah = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) {
    return res.status(401).json({ success: false, message: 'Akses ditolak. Token tidak ditemukan.' });
  }
  jwt.verify(token, SECRET_KEY, async (err, user) => {
    if (err) {
      return res.status(403).json({ success: false, message: 'Akses ditolak. Token tidak valid.' });
    }

    if (!user.assignments || user.assignments.length === 0) {
      if (user.guru_id) {
        try {
          user.assignments = await db.query(
            'SELECT ta.tenant_id, ta.jabatan_di_unit, t.nama_sekolah FROM teacher_assignments ta JOIN tenants t ON ta.tenant_id = t.tenant_id WHERE ta.teacher_id = ?',
            [user.guru_id]
          );
        } catch (error) {
          user.assignments = [];
        }
      } else {
        user.assignments = [];
      }
    }
    req.user = user;

    // Admin selalu diizinkan
    if (user.role === 'admin') {
      return next();
    }

    // 1. Guru dengan jabatan bendahara di tenant sekolah (bukan YPWILUTIM) - bendahara umum
    if (user.role === 'guru' && user.assignments) {
      const hasBendaharaSekolah = user.assignments.some(a =>
        (a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, '').includes('bendahara') &&
        a.tenant_id !== 'YPWILUTIM'
      );
      if (hasBendaharaSekolah) {
        return next();
      }
    }

    // 2. Guru dengan jabatan bendahara SPMB spesifik (teacher_assignments)
    if (user.role === 'guru' && user.assignments) {
      const spmbBendaharaKeywords = ['bendaharaspmb', 'bendahara_spmb', 'bendahara spmb', 'spmbbendahara'];
      const hasSpmbBendahara = user.assignments.some(a => {
        const jabatan = (a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, '');
        return spmbBendaharaKeywords.some(k => jabatan.includes(k)) || 
               (jabatan.includes('bendahara') && jabatan.includes('spmb'));
      });
      if (hasSpmbBendahara && user.assignments[0].tenant_id !== 'YPWILUTIM') {
        return next();
      }
    }

    // 3. Cek tabel spmb_committees untuk bendahara SPMB yang sudah disetujui
    if (user.role === 'guru' && user.guru_id) {
      try {
        const committeeCheck = await db.query(
          `SELECT sc.tenant_id, sc.spmb_role FROM spmb_committees sc 
           WHERE sc.teacher_id = ? AND sc.is_active = 1 
           AND LOWER(sc.spmb_role) LIKE '%bendahara%'`,
          [user.guru_id]
        );
        if (committeeCheck && committeeCheck.length > 0) {
          if (!user.tenant_id && committeeCheck[0].tenant_id) {
            user.tenant_id = committeeCheck[0].tenant_id;
          }
          return next();
        }
      } catch (error) {
        console.error('[SPMB_AUTH] Committee bendahara check error:', error.message);
      }
    }

    return res.status(403).json({ success: false, message: 'Akses ditolak. Peran Bendahara Sekolah atau Bendahara SPMB diperlukan untuk kelola dana SPMB sekolah.' });
  });
};

// SPMB Bendahara Pusat/Yayasan: Bendahara di YPWILUTIM (pusat)
// Bisa: kelola transaksi SPMB untuk semua sekolah (view all), ringkasan keuangan yayasan
const authenticateSpmbBendaharaPusat = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) {
    return res.status(401).json({ success: false, message: 'Akses ditolak. Token tidak ditemukan.' });
  }
  jwt.verify(token, SECRET_KEY, async (err, user) => {
    if (err) {
      return res.status(403).json({ success: false, message: 'Akses ditolak. Token tidak valid.' });
    }

    if (!user.assignments || user.assignments.length === 0) {
      if (user.guru_id) {
        try {
          user.assignments = await db.query(
            'SELECT ta.tenant_id, ta.jabatan_di_unit, t.nama_sekolah FROM teacher_assignments ta JOIN tenants t ON ta.tenant_id = t.tenant_id WHERE ta.teacher_id = ?',
            [user.guru_id]
          );
        } catch (error) {
          user.assignments = [];
        }
      } else {
        user.assignments = [];
      }
    }
    req.user = user;

    // Admin selalu diizinkan
    if (user.role === 'admin') {
      return next();
    }

    // 1. Guru dengan jabatan bendahara di YPWILUTIM - bendahara umum pusat
    if (user.role === 'guru' && user.assignments) {
      const hasBendaharaPusat = user.assignments.some(a =>
        (a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, '').includes('bendahara') &&
        a.tenant_id === 'YPWILUTIM'
      );
      if (hasBendaharaPusat) {
        return next();
      }
    }

    // 2. Guru dengan jabatan bendahara SPMB spesifik di YPWILUTIM (teacher_assignments)
    if (user.role === 'guru' && user.assignments) {
      const spmbBendaharaKeywords = ['bendaharaspmb', 'bendahara_spmb', 'bendahara spmb', 'spmbbendahara'];
      const hasSpmbBendaharaPusat = user.assignments.some(a => {
        const jabatan = (a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, '');
        return (spmbBendaharaKeywords.some(k => jabatan.includes(k)) || 
               (jabatan.includes('bendahara') && jabatan.includes('spmb'))) &&
               a.tenant_id === 'YPWILUTIM';
      });
      if (hasSpmbBendaharaPusat) {
        return next();
      }
    }

    // 3. Ketua/Kepala Yayasan di YPWILUTIM juga boleh
    if (user.role === 'guru' && user.assignments) {
      const ketuaRoles = ['ketua', 'kepala', 'pimpinan'];
      const hasKetuaPusat = user.assignments.some(a =>
        ketuaRoles.some(r => (a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, '').includes(r)) &&
        a.tenant_id === 'YPWILUTIM'
      );
      if (hasKetuaPusat) {
        return next();
      }
    }

    // 4. Cek tabel spmb_committees untuk bendahara SPMB pusat yang sudah disetujui
    if (user.role === 'guru' && user.guru_id) {
      try {
        const committeeCheck = await db.query(
          `SELECT sc.tenant_id, sc.spmb_role FROM spmb_committees sc 
           WHERE sc.teacher_id = ? AND sc.is_active = 1 
           AND LOWER(sc.spmb_role) LIKE '%bendahara%'`,
          [user.guru_id]
        );
        if (committeeCheck && committeeCheck.length > 0) {
          return next();
        }
      } catch (error) {
        console.error('[SPMB_AUTH] Committee bendahara pusat check error:', error.message);
      }
    }

    return res.status(403).json({ success: false, message: 'Akses ditolak. Peran Bendahara Pusat/Ketua Yayasan (YPWILUTIM) atau Bendahara SPMB Pusat diperlukan untuk kelola dana SPMB tingkat yayasan.' });
  });
};

// Helper: Get allowed tenants for SPMB admin (their assigned school tenants)
function getSpmbAdminTenants(req) {
  const user = req.user || {};
  const assignments = user.assignments || [];
  if (user.role === 'admin') return null; // all tenants
  
  // 1. Admin roles (operator/TU/TA/ketua/kepala)
  const spmbAdminRoles = ['tu', 'tatausaha', 'operator', 'ta', 'tata_usaha', 'admin', 'ketua', 'kepala', 'pimpinan', 'kepalasekolah'];
  let allowed = assignments
    .filter(a => spmbAdminRoles.includes((a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, '')))
    .map(a => a.tenant_id)
    ;
  
  // 2. SPMB committee keywords in jabatan_di_unit
  const spmbCommitteeKeywords = ['spmb', 'panitia', 'pendaftaran', 'penerimaan', 'murid', 'baru'];
  const spmbCommitteeTenants = assignments
    .filter(a => {
      const jabatan = (a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, '');
      return spmbCommitteeKeywords.some(k => jabatan.includes(k));
    })
    .map(a => a.tenant_id)
    ;
  
  allowed = [...new Set([...allowed, ...spmbCommitteeTenants])];
  
  // 3. Also check spmb_committees table for active members
  if (user.guru_id) {
    try {
      const committeeTenants = db.query(
        'SELECT DISTINCT tenant_id FROM spmb_committees WHERE teacher_id = ? AND is_active = 1',
        [user.guru_id]
      ).then(rows => rows.map(r => r.tenant_id));
      // Note: This is async, so we can't easily include it here. 
      // The middleware will handle committee check separately.
    } catch (e) {}
  }
  
  return allowed;
}

// Helper: Get allowed tenant for SPMB bendahara sekolah
function getSpmbBendaharaSekolahTenant(req) {
  const user = req.user || {};
  const assignments = user.assignments || [];
  if (user.role === 'admin') return null;
  
  // 1. Bendahara umum
  let bendaharaAssignments = assignments.filter(a =>
    (a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, '').includes('bendahara') &&
    a.tenant_id !== 'YPWILUTIM'
  );
  
  // 2. Bendahara SPMB spesifik
  const spmbBendaharaKeywords = ['bendaharaspmb', 'bendahara_spmb', 'bendahara spmb', 'spmbbendahara'];
  const spmbBendaharaAssignments = assignments.filter(a => {
    const jabatan = (a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, '');
    return spmbBendaharaKeywords.some(k => jabatan.includes(k)) || 
           (jabatan.includes('bendahara') && jabatan.includes('spmb'));
  });
  
  bendaharaAssignments = [...bendaharaAssignments, ...spmbBendaharaAssignments];
  
  if (bendaharaAssignments.length === 1) return bendaharaAssignments[0].tenant_id;
  return bendaharaAssignments.map(a => a.tenant_id);
}

// Helper: Check if SPMB bendahara pusat can access tenant
function spmbBendaharaPusatCanAccess(req, tenantId) {
  if (!tenantId) return true;
  const user = req.user || {};
  if (user.role === 'admin') return true;
  
  const assignments = user.assignments || [];
  
  // 1. Bendahara pusat umum
  const hasBendaharaPusat = assignments.some(a =>
    (a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, '').includes('bendahara') &&
    a.tenant_id === 'YPWILUTIM'
  );
  if (hasBendaharaPusat) return true;
  
  // 2. Bendahara SPMB pusat spesifik
  const spmbBendaharaKeywords = ['bendaharaspmb', 'bendahara_spmb', 'bendahara spmb', 'spmbbendahara'];
  const hasSpmbBendaharaPusat = assignments.some(a => {
    const jabatan = (a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, '');
    return (spmbBendaharaKeywords.some(k => jabatan.includes(k)) || 
           (jabatan.includes('bendahara') && jabatan.includes('spmb'))) &&
           a.tenant_id === 'YPWILUTIM';
  });
  if (hasSpmbBendaharaPusat) return true;
  
  // 3. Ketua pusat
  const ketuaRoles = ['ketua', 'kepala', 'pimpinan'];
  const hasKetuaPusat = assignments.some(a =>
    ketuaRoles.some(r => (a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, '').includes(r)) &&
    a.tenant_id === 'YPWILUTIM'
  );
  return hasKetuaPusat;
}

function getUserTeacherIds(user) {
  const ids = new Set();
  if (user?.guru_id) ids.add(user.guru_id);
  if (user?.assignments) {
    user.assignments.forEach(a => {
      if (a.teacher_id) ids.add(a.teacher_id);
    });
  }
  return Array.from(ids);
}

// ==================== SPMB PANITIA AUTHENTICATION ====================

// SPMB Panitia Authentication (JWT-based, separate from main auth)
const authenticateSpmbPanitia = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) {
    return res.status(401).json({ success: false, message: 'Token tidak ditemukan' });
  }
  jwt.verify(token, SECRET_KEY, async (err, user) => {
    if (err) {
      return res.status(403).json({ success: false, message: 'Token tidak valid' });
    }
    if (user.role !== 'spmb_panitia') {
      return res.status(403).json({ success: false, message: 'Akses ditolak. Peran panitia SPMB diperlukan.' });
    }
    
    // Fetch divisions from database
    const divisions = await getCommitteeDivisions(user.id);
    user.divisions = divisions;
    user.committee_id = user.id; // committee_id is the same as registration id
    
    req.user = user;
    next();
  });
};

// ==================== SPMB DIVISION-BASED MIDDLEWARE ====================

// Middleware to check if panitia has required division(s)
const requireSpmbDivision = (allowedDivisions = []) => async (req, res, next) => {
  try {
    // req.user should already be set by authenticateSpmbPanitia or authenticateSpmbAdmin
    const user = req.user;
    if (!user) {
      return res.status(401).json({ success: false, message: 'Akses ditolak. Token tidak ditemukan.' });
    }

    // Admin sekolah selalu bisa akses semua divisi di tenant mereka
    if (user.role === 'admin') {
      return next();
    }

    // Jika tidak ada divisi yang ditentukan, hanya cek autentikasi panitia
    if (!allowedDivisions || allowedDivisions.length === 0) {
      return next();
    }

    // Jika user sudah punya divisions (dari authenticateSpmbAdmin untuk spmb_panitia), gunakan itu —
    // kecuali request menargetkan tenant lain dari token panitia (satu akun bisa jadi panitia di >1 tenant;
    // divisi harus diambil ulang untuk tenant yang diminta di bawah).
    const requestedTenantEarly = req.params.tenantId || req.query.tenant_id || req.body?.tenant_id || null;
    const tenantMismatch = requestedTenantEarly && user.tenant_id && String(requestedTenantEarly) !== String(user.tenant_id);
    if (!tenantMismatch && user.divisions && user.divisions.length > 0) {
      const hasRequiredDivision = allowedDivisions.some(d => user.divisions.includes(d));
      if (!hasRequiredDivision) {
        return res.status(403).json({ 
          success: false, 
          message: `Akses ditolak. Diperlukan divisi: ${allowedDivisions.join(', ')}. Divisi Anda: ${user.divisions.join(', ') || 'tidak ada'}`
        });
      }
      return next();
    }

    // Selalu fetch divisi terbaru dari DB untuk memastikan sinkronisasi
    // (admin bisa ubah divisi kapan saja via PUT /admin/spmb/committees/:id/divisions)
    let userDivisions = [];
    // Get tenant_id from request params (for config/landing endpoints), query params, or user object
    const tenantId = req.params.tenantId || req.query.tenant_id || user.tenant_id;
    const teacherIdForDivision = user.guru_id || user.teacher_id;
    const committeeId = (!tenantMismatch && user.committee_id) || (teacherIdForDivision && tenantId ? await getCommitteeIdByTeacher(teacherIdForDivision, tenantId) : null);
    if (committeeId) {
      userDivisions = await getCommitteeDivisions(committeeId);
      // Update user object untuk request selanjutnya
      user.divisions = userDivisions;
      user.committee_id = committeeId;
    }
    
    // Cek apakah user punya minimal satu divisi yang diizinkan
    const hasRequiredDivision = allowedDivisions.some(d => userDivisions.includes(d));
    
    if (!hasRequiredDivision) {
      return res.status(403).json({ 
        success: false, 
        message: `Akses ditolak. Diperlukan divisi: ${allowedDivisions.join(', ')}. Divisi Anda: ${userDivisions.join(', ') || 'tidak ada'}`
      });
    }

    next();
  } catch (error) {
    console.error('[SPMB_DIVISION_AUTH] Error:', error.message);
    res.status(500).json({ success: false, message: 'Error checking division access' });
  }
};

// Helper: Get committee ID by teacher_id and tenant_id
async function getCommitteeIdByTeacher(teacherId, tenantId) {
  try {
    const db = require('../../db');
    const rows = await db.query(
      'SELECT id FROM spmb_committees WHERE teacher_id = ? AND tenant_id = ? AND is_active = 1 LIMIT 1',
      [teacherId, tenantId]
    );
    return rows && rows.length > 0 ? rows[0].id : null;
  } catch (error) {
    console.error('[SPMB] Error fetching committee ID:', error.message);
    return null;
  }
}

// Helper: Get committee divisions from database
async function getCommitteeDivisions(committeeId) {
  try {
    const db = require('../../db');
    const rows = await db.query(
      'SELECT division FROM spmb_committee_divisions WHERE committee_id = ?',
      [committeeId]
    );
    return (rows || []).map(r => r.division);
  } catch (error) {
    console.error('[SPMB] Error fetching committee divisions:', error.message);
    return [];
  }
}

module.exports = {
  authenticateToken,
  authenticateAdmin,
  authenticateOperator,
  authenticateKetua,
  authenticateBendahara,
  authenticateSDM,
  authenticateSpmbAdmin,
  authenticateSpmbBendaharaSekolah,
  authenticateSpmbBendaharaPusat,
  authenticateSpmbPanitia,
  requireSpmbDivision,
  getCommitteeDivisions,
  sdmCanAccessTenant,
  verifyTenantAccess,
  isPrivilegedOperator,
  getAllowedTenants,
  getSpmbAdminTenants,
  getSpmbBendaharaSekolahTenant,
  spmbBendaharaPusatCanAccess,
  getUserTeacherIds,
  isDayMatch,
  calculateDistance,
  formatIslamicMessage,
  getTenantFilter,
  isSuperAdminTenant,
  SECRET_KEY
};