//  < !--Quran Reader Integration-- >
// Quran Reader Widget Functionality
const QURAN_STORAGE_KEY_PAGE = 'quranCurrentPage';
const QURAN_STORAGE_KEY_KHATAM = 'quranKhatam';
const TOTAL_PAGES = 604;

// Update Quran widget UI
function updateQuranWidget() {
    const quranPageTextEl = document.getElementById('quranPageText');
    const quranProgressBarEl = document.getElementById('quranProgressBar');
    const quranKhatamTextEl = document.getElementById('quranKhatamText');

    if (!quranPageTextEl || !quranProgressBarEl || !quranKhatamTextEl) return;

    // Prefer legacy key 'quranPage' if present, otherwise use existing key
    const pageFromLegacy = localStorage.getItem('quranPage');
    const pageFromKey = localStorage.getItem(QURAN_STORAGE_KEY_PAGE);
    const currentPage = parseInt(pageFromLegacy || pageFromKey) || 1;
    // khatam can be stored under different keys. Prefer quranKhatam, fallback to khatamCount or any key starting with 'khatamCount'
    let totalKhatam = parseInt(localStorage.getItem(QURAN_STORAGE_KEY_KHATAM));
    if (isNaN(totalKhatam)) {
        const fallback = localStorage.getItem('khatamCount');
        totalKhatam = parseInt(fallback);
    }
    if (isNaN(totalKhatam)) {
        // search for keys starting with khatamCount
        for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k && k.startsWith('khatamCount')) {
                const v = parseInt(localStorage.getItem(k));
                if (!isNaN(v)) { totalKhatam = v; break; }
            }
        }
    }
    totalKhatam = isNaN(totalKhatam) ? 0 : totalKhatam;

    quranPageTextEl.textContent = `Halaman ${currentPage}/${TOTAL_PAGES}`;

    const progressPercent = ((currentPage - 1) / (TOTAL_PAGES - 1)) * 100;
    quranProgressBarEl.style.width = `${progressPercent}%`;

    quranKhatamTextEl.textContent = `Khatam: ${totalKhatam}`;
}

// Handle read button click / card click
function handleQuranRead() {
    window.open('quran-reader.html', '_blank');
}

// Initialize Quran widget
function initQuranWidget() {
    updateQuranWidget();

    // Listen for storage changes (when quran-reader.html updates localStorage)
    window.addEventListener('storage', function (e) {
        if (e.key === QURAN_STORAGE_KEY_PAGE || e.key === QURAN_STORAGE_KEY_KHATAM || e.key === 'quranPage') {
            updateQuranWidget();
        }
    });

    // Add click listener to read button
    const quranReadBtnEl = document.getElementById('quranReadBtn');
    if (quranReadBtnEl) {
        quranReadBtnEl.addEventListener('click', handleQuranRead);
    }

    // Make the whole widget clickable to open reader
    const quranWidgetEl = document.getElementById('quranWidget');
    if (quranWidgetEl) {
        quranWidgetEl.style.cursor = 'pointer';
        quranWidgetEl.addEventListener('click', function (e) {
            // Prevent double handling when clicking the read button itself
            if (e.target && (e.target.id === 'quranReadBtn' || e.target.closest && e.target.closest('#quranReadBtn'))) return;
            handleQuranRead();
        });
    }
}

// Avatar utility functions - defined early so they can be used in HTML
function showAvatarFallback(show) {
    const fallback = document.getElementById('avatarFallback');
    const img = document.getElementById('userPhoto');

    if (show) {
        fallback.classList.add('show');
        img.style.display = 'none';
    } else {
        fallback.classList.remove('show');
        img.style.display = 'block';
    }
}

function showFallbackAvatar(img) {
    console.log('Image failed to load, showing fallback');
    showAvatarFallback(true);
}

function showUserPhoto() {
    console.log('Image loaded successfully, hiding fallback');
    const fallback = document.getElementById('avatarFallback');
    const img = document.getElementById('userPhoto');
    fallback.classList.remove('show');
    img.style.display = 'block';
}

// JAVASCRIPT UX CONTROLLER
const token = localStorage.getItem('token');
const user = JSON.parse(localStorage.getItem('user') || '{}');
window.token = token;
window.userRole = (parseJwt(token) || {}).role || user.role || null;
window.userTenantId = (parseJwt(token) || {}).tenant_id || user.tenant_id || null;

if (!token) {
    window.location.href = 'login.html';
}

// Decode JWT token and extract payload
function parseJwt(token) {
    try {
        const base64Url = token.split('.')[1];
        const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
        const jsonPayload = decodeURIComponent(atob(base64).split('').map(c => {
            return '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2);
        }).join(''));
        return JSON.parse(jsonPayload);
    } catch (e) {
        return null;
    }
}

// Check if JWT token is expired (proactive check)
function isTokenExpired(token) {
    if (!token) return true;
    const payload = parseJwt(token);
    if (!payload || !payload.exp) return true;
    const now = Math.floor(Date.now() / 1000);
    return payload.exp < now;
}

// Proactive logout helper
function forceLogout() {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    window.location.replace('login.html');
}

// Global fetch wrapper: proactive token expiry check + auto-logout on 401 (only for expired tokens)
(function () {
    const _fetch = window.fetch.bind(window);
    window.fetch = async function (input, init) {
        const currentToken = localStorage.getItem('token');
        if (!currentToken || isTokenExpired(currentToken)) {
            forceLogout();
            return new Response(null, { status: 401, statusText: 'Token expired' });
        }
        try {
            const res = await _fetch(input, init);
            // Only logout on 401 (unauthorized), not on 403 (forbidden) to allow error handling
            if (res && res.status === 401) {
                forceLogout();
            }
            return res;
        } catch (err) {
            throw err;
        }
    };
})();


// Helper: cek apakah pengguna memiliki peran admin
// Berdasarkan role JWT atau jabatan_di_unit di assignment
function userHasAdminRole(assignments) {
    const list = assignments || [];
    if (window.userRole === 'admin') return true;
    const adminJabatans = ['admin', 'operator', 'media', 'tu', 'tatausaha', 'kepala', 'pimpinan'];
    return list.some(a => {
        const jabatan = (a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, '');
        return adminJabatans.some(role => jabatan.includes(role));
    });
}

async function setTeacherInfo() {
    const teacherNameEl = document.getElementById('teacherName');
    const teacherDetailsEl = document.getElementById('teacherDetails');
    const userPhotoElement = document.getElementById('userPhoto');
    const adminSection = document.getElementById('adminNavSection');

    // Inisialisasi dari localStorage sebagai fallback
    if (!window.userAssignments && user.assignments) {
        window.userAssignments = user.assignments;
    }

    try {
        const response = await fetch('/api/teacher/info', {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        const data = await response.json();

        if (data.success) {
            const teacher = data.teacher;
            const assignments = data.assignments || [];

            // Jika profil belum lengkap (is_profile_complete = 0), arahkan ke halaman pelengkapan profil
            if (data.is_profile_complete === 0) {
                const teacherId = teacher.id || (user && user.guru_id);
                if (teacherId) {
                    window.location.href = 'complete-profile.html?teacher_id=' + teacherId;
                    return;
                }
            }

            if (teacherNameEl) teacherNameEl.textContent = teacher.nama || user.username || 'Guru';

            const seen = new Set();
            const schoolNames = assignments
                .map(a => a.nama_sekolah || a.tenant_id)
                .filter(name => {
                    if (seen.has(name)) return false;
                    seen.add(name);
                    return true;
                })
                .join(', ');
            if (teacherDetailsEl) teacherDetailsEl.textContent = `Unit Sekolah: ${schoolNames || 'Tidak ada'}`;

            window.userAssignments = assignments;

            if (userPhotoElement) {
                if (teacher.link_foto && teacher.link_foto.trim() !== '' && teacher.link_foto !== 'null') {
                    userPhotoElement.src = teacher.link_foto;
                    userPhotoElement.onload = showUserPhoto;
                    userPhotoElement.onerror = showFallbackAvatar;
                } else {
                    userPhotoElement.src = '';
                    showFallbackAvatar();
                }
            }
        } else {
            // API gagal/tidak ditemukan - fallback dari localStorage
            if (teacherNameEl) teacherNameEl.textContent = user.username || 'Admin';
            if (teacherDetailsEl) teacherDetailsEl.textContent = `Tenant: ${window.userTenantId || 'YPWILUTIM'}`;
            if (userPhotoElement) { userPhotoElement.src = ''; showFallbackAvatar(); }
        }
    } catch (error) {
        console.error('Error loading teacher info:', error);
        // Fallback saat fetch gagal
        if (teacherNameEl) teacherNameEl.textContent = user.username || 'Admin';
        if (teacherDetailsEl) teacherDetailsEl.textContent = `Tenant: ${window.userTenantId || 'YPWILUTIM'}`;
        if (userPhotoElement) { userPhotoElement.src = ''; showFallbackAvatar(); }
    }

    // Render admin nav section untuk semua admin role
    const isAdmin = userHasAdminRole(window.userAssignments || []);
    if (adminSection && isAdmin) {
        adminSection.style.display = 'flex';
        let htmlContent = '';

        htmlContent += `<button onclick="showAdminUnitModal(window.userAssignments || [])" style="display:inline-flex;align-items:center;gap:0.4rem;padding:0.3rem 0.75rem;background:#2563eb;color:white;border-radius:0.5rem;font-size:0.8rem;font-weight:600;border:none;cursor:pointer;"><span class="fas fa-school mr-1"></span> Admin Unit</button>`;

        if (canApproveIzin(window.userAssignments || [])) {
            htmlContent += `<button onclick="openApprovalIzinModal()" style="display:inline-flex;align-items:center;gap:0.4rem;padding:0.3rem 0.75rem;background:#7c3aed;color:white;border-radius:0.5rem;font-size:0.8rem;font-weight:600;border:none;cursor:pointer;"><span class="fas fa-user-check mr-1"></span> Approval Izin</button>`;
        }

        adminSection.innerHTML = htmlContent;
    }
}

// ============================================================
// PAKTA INTEGRITAS - Modal & akses khusus pimpinan unit
// ============================================================
const PAKTA_SIGNER_JABATANS = ['kepalasekolah', 'pimpinan', 'pimpinanpondok', 'ketua'];
const PAKTA_VIEWER_TENANT = 'YPWILUTIM';
const PAKTA_VIEWER_JABATANS = ['admin', 'ketua'];

function isPaktaSigner(assignments) {
    return (assignments || []).some(a =>
        PAKTA_SIGNER_JABATANS.includes((a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, ''))
    );
}

function isPaktaViewer(assignments) {
    return (assignments || []).some(a =>
        a.tenant_id === PAKTA_VIEWER_TENANT &&
        PAKTA_VIEWER_JABATANS.includes((a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, ''))
    );
}

function openPaktaModal() {
    const m = document.getElementById('paktaIntegritasModal');
    if (m) m.style.display = 'flex';
}

function closePaktaModal() {
    const m = document.getElementById('paktaIntegritasModal');
    if (m) m.style.display = 'none';
}

function goToPaktaSign() {
    window.location.href = 'pakta-sign.html';
}

// ============================================================
// APPROVAL PERIZINAN (admin / ketua / kepala unit)
// ============================================================
const IZIN_LABEL = { izin: 'Izin', sakit: 'Sakit', cuti: 'Cuti', dinas_luar: 'Dinas Luar' };
const STATUS_LABEL = { pending: 'Menunggu', approved: 'Disetujui', rejected: 'Ditolak' };
const STATUS_COLOR = { pending: '#d97706', approved: '#15803d', rejected: '#dc2626' };

function openApprovalIzinModal() {
    const m = document.getElementById('approvalIzinModal');
    if (m) m.style.display = 'flex';
    loadApprovalIzin();
}

function closeApprovalIzinModal() {
    const m = document.getElementById('approvalIzinModal');
    if (m) m.style.display = 'none';
}

document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape') {
        const m = document.getElementById('approvalIzinModal');
        if (m && m.style.display !== 'none') {
            m.style.display = 'none';
        }
    }
});

let selectedApprovalIds = new Set();

function updateApprovalBulkBar() {
    const bar = document.getElementById('approvalBulkBar');
    const count = document.getElementById('approvalSelectedCount');
    if (!bar) return;
    const n = selectedApprovalIds.size;
    if (count) count.textContent = n;
    bar.style.display = n > 0 ? 'block' : 'none';
    const selectAll = document.getElementById('approvalSelectAll');
    const checkboxes = document.querySelectorAll('.approval-check');
    if (selectAll) {
        selectAll.checked = checkboxes.length > 0 && [...checkboxes].every(c => c.checked);
        selectAll.indeterminate = checkboxes.length > 0 && [...checkboxes].some(c => c.checked) && !selectAll.checked;
    }
}

function toggleApprovalSelection(id, checked) {
    if (checked) selectedApprovalIds.add(id);
    else selectedApprovalIds.delete(id);
    updateApprovalBulkBar();
}

function toggleApprovalSelectAll(checked) {
    document.querySelectorAll('.approval-check').forEach(c => {
        c.checked = checked;
        const id = parseInt(c.value, 10);
        if (checked) selectedApprovalIds.add(id);
        else selectedApprovalIds.delete(id);
    });
    updateApprovalBulkBar();
}

function clearApprovalSelection() {
    selectedApprovalIds.clear();
    document.querySelectorAll('.approval-check').forEach(c => { c.checked = false; });
    updateApprovalBulkBar();
}

async function loadApprovalIzin() {
    const listEl = document.getElementById('approvalIzinList');
    const subtitleEl = document.getElementById('approvalIzinSubtitle');
    if (!listEl) return;

    clearApprovalSelection();

    const filter = document.getElementById('approvalIzinFilter')?.value || 'pending';
    const assignments = window.userAssignments || [];
    const tenantFilter = getApprovalTenantFilter(assignments);
    const principalOnly = isKetuaYPWILUTIM(assignments);

    if (subtitleEl) {
        const scope = !tenantFilter ? 'Semua unit sekolah'
            : 'Unit: ' + assignments.filter(a => tenantFilter.includes(a.tenant_id)).map(a => a.nama_sekolah || a.tenant_id).join(', ');
        const base = tenantFilter ? `Data perizinan ${scope}` : 'Data perizinan seluruh unit';
        subtitleEl.textContent = principalOnly ? `${base} (hanya izin kepala sekolah)` : base;
    }

    listEl.innerHTML = '<div style="padding:2rem 0;text-align:center;color:#94a3b8;font-size:0.9rem;"><i class="fas fa-spinner spinner" style="font-size:1.25rem;margin-bottom:0.5rem;display:inline-block;"></i><p style="margin:0;">Memuat data perizinan...</p></div>';

    try {
        const params = new URLSearchParams();
        params.set('status', filter);
        if (tenantFilter) tenantFilter.forEach(t => params.append('tenant_id', t));
        if (principalOnly) params.set('principal_only', '1');

        const response = await fetch(`/api/admin/leave-requests?${params.toString()}`, {
            headers: { 'Authorization': 'Bearer ' + (window.token || localStorage.getItem('token')) }
        });
        const result = await response.json();

        if (!response.ok || !result.success) {
            listEl.innerHTML = `<div style="padding:2rem 0;text-align:center;color:#dc2626;font-size:0.9rem;">${result.message || 'Gagal memuat data'}</div>`;
            return;
        }

        const data = result.data || [];
        if (data.length === 0) {
            listEl.innerHTML = '<div style="padding:2rem 0;text-align:center;color:#94a3b8;font-size:0.9rem;">Tidak ada pengajuan izin pada filter ini.</div>';
            return;
        }

        const hasPending = data.some(r => (r.status || 'pending') === 'pending');
        const selectAllHtml = hasPending
            ? `<div style="display:flex;align-items:center;gap:0.5rem;padding:0 0.25rem 0.5rem;border-bottom:1px solid #f1f5f9;margin-bottom:0.5rem;">
                 <input type="checkbox" id="approvalSelectAll" onchange="toggleApprovalSelectAll(this.checked)" style="width:1.1rem;height:1.1rem;accent-color:#7c3aed;cursor:pointer;">
                 <label for="approvalSelectAll" style="font-size:0.82rem;font-weight:600;color:#475569;cursor:pointer;">Pilih Semua (yang menunggu)</label>
               </div>`
            : '';

        listEl.innerHTML = selectAllHtml + data.map(r => {
            const jenis = IZIN_LABEL[r.jenis] || r.jenis || '-';
            const status = r.status || 'pending';
            const tglMulai = r.tanggal_mulai ? new Date(r.tanggal_mulai).toLocaleDateString('id-ID') : '-';
            const tglSelesai = r.tanggal_selesai ? new Date(r.tanggal_selesai).toLocaleDateString('id-ID') : '-';
            const created = r.created_at ? new Date(r.created_at).toLocaleString('id-ID') : '-';
            const isPending = status === 'pending';

            const checkboxHtml = isPending
                ? `<input type="checkbox" class="approval-check" value="${r.id}" onchange="toggleApprovalSelection(${r.id}, this.checked)" style="width:1.25rem;height:1.25rem;accent-color:#7c3aed;cursor:pointer;flex-shrink:0;margin-top:0.15rem;">`
                : `<div style="width:1.25rem;flex-shrink:0;"></div>`;

            const actions = isPending
                ? `<div style="display:flex;gap:0.5rem;margin-top:0.75rem;">
                     <button onclick="processApprovalIzin(${r.id}, 'approved')" style="flex:1;padding:0.5rem;border-radius:0.5rem;border:none;background:#16a34a;color:white;font-weight:600;font-size:0.8rem;cursor:pointer;"><i class="fas fa-check"></i> Setujui</button>
                     <button onclick="processApprovalIzin(${r.id}, 'rejected')" style="flex:1;padding:0.5rem;border-radius:0.5rem;border:none;background:#dc2626;color:white;font-weight:600;font-size:0.8rem;cursor:pointer;"><i class="fas fa-times"></i> Tolak</button>
                   </div>`
                : `<div style="margin-top:0.75rem;font-size:0.8rem;color:#64748b;">${r.catatan ? 'Catatan: ' + escapeHtml(r.catatan) : 'Tidak ada catatan'}</div>`;

            return `
            <div style="border:1px solid #e2e8f0;border-radius:0.75rem;padding:1rem;margin-bottom:0.75rem;background:#fff;display:flex;gap:0.75rem;">
                ${checkboxHtml}
                <div style="flex:1;min-width:0;">
                    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:0.5rem;">
                        <div style="min-width:0;">
                            <div style="font-weight:700;color:#0f172a;font-size:0.95rem;">${escapeHtml(r.teacher_name || '-')}</div>
                            <div style="font-size:0.78rem;color:#64748b;margin-top:0.15rem;">${escapeHtml(r.nama_sekolah || r.tenant_id || '-')}</div>
                        </div>
                        <span style="flex-shrink:0;padding:0.25rem 0.6rem;border-radius:999px;font-size:0.72rem;font-weight:700;background:${STATUS_COLOR[status]}1a;color:${STATUS_COLOR[status]};">${STATUS_LABEL[status]}</span>
                    </div>
                    <div style="margin-top:0.6rem;display:flex;flex-wrap:wrap;gap:0.4rem;">
                        <span style="background:#f3f4f6;color:#475569;padding:0.2rem 0.55rem;border-radius:0.4rem;font-size:0.75rem;font-weight:600;">${jenis}</span>
                        <span style="background:#eff6ff;color:#2563eb;padding:0.2rem 0.55rem;border-radius:0.4rem;font-size:0.75rem;">${tglMulai}${tglSelesai && tglSelesai !== tglMulai ? ' s.d. ' + tglSelesai : ''}</span>
                    </div>
                    <div style="margin-top:0.6rem;font-size:0.82rem;color:#334155;line-height:1.5;">${escapeHtml(r.keterangan || '-')}</div>
                    <div style="margin-top:0.4rem;font-size:0.72rem;color:#94a3b8;">Diajukan: ${created}</div>
                    ${actions}
                </div>
            </div>`;
        }).join('');

        updateApprovalBulkBar();
    } catch (error) {
        console.error('Approval izin load error:', error);
        listEl.innerHTML = '<div style="padding:2rem 0;text-align:center;color:#dc2626;font-size:0.9rem;">Terjadi kesalahan saat memuat data.</div>';
    }
}

async function processApprovalIzin(id, status) {
    const catatan = status === 'rejected'
        ? prompt('Catatan penolakan (opsional):')
        : prompt('Catatan persetujuan (opsional):');
    if (catatan === null) return;

    try {
        const response = await fetch(`/api/admin/leave-requests/${id}/status`, {
            method: 'PUT',
            headers: {
                'Authorization': 'Bearer ' + (window.token || localStorage.getItem('token')),
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ status, catatan })
        });
        const result = await response.json();
        if (result.success) {
            if (window.Swal) {
                Swal.fire({ icon: 'success', title: 'Berhasil', text: result.message, timer: 1500, showConfirmButton: false });
            }
            loadApprovalIzin();
        } else {
            alert(result.message || 'Gagal memproses izin');
        }
    } catch (error) {
        console.error('Approval izin process error:', error);
        alert('Terjadi kesalahan saat memproses izin');
    }
}

async function bulkProcessApprovalIzin(status) {
    const ids = [...selectedApprovalIds];
    if (ids.length === 0) return;
    const label = status === 'approved' ? 'menyetujui' : 'menolak';
    if (!confirm(`Yakin ingin ${label} ${ids.length} pengajuan izin yang dipilih?`)) return;

    const catatan = prompt('Catatan (opsional):');
    if (catatan === null) return;

    try {
        let successCount = 0;
        for (const id of ids) {
            const response = await fetch(`/api/admin/leave-requests/${id}/status`, {
                method: 'PUT',
                headers: {
                    'Authorization': 'Bearer ' + (window.token || localStorage.getItem('token')),
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ status, catatan: catatan || null })
            });
            const result = await response.json();
            if (result.success) successCount++;
        }
        if (window.Swal) {
            Swal.fire({ icon: 'success', title: 'Selesai', text: `${successCount} dari ${ids.length} berhasil ${status === 'approved' ? 'disetujui' : 'ditolak'}`, timer: 1800, showConfirmButton: false });
        }
        loadApprovalIzin();
    } catch (error) {
        console.error('Bulk approval error:', error);
        alert('Terjadi kesalahan saat memproses izin terpilih');
    }
}

function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function canApproveIzin(assignments) {
    const list = assignments || [];
    // Admin role selalu bisa approve (YPWILUTIM admin melihat semua, admin lain hanya tenant-nya via server-side filter)
    if (window.userRole === 'admin') return true;
    if (list.length === 0) return false;

    const ketuaRoles = ['kepalasekolah', 'pimpinan', 'ketua', 'kepalapondok'];
    const adminJabatans = ['admin', 'operator', 'media', 'tu', 'tatausaha', 'kepala', 'pimpinan'];

    // Admin jabatan di YPWILUTIM juga bisa approve semua
    const isAdminYpwilutim = list.some(a => {
        const jabatan = (a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, '');
        return a.tenant_id === 'YPWILUTIM' && adminJabatans.some(role => jabatan.includes(role));
    });
    if (isAdminYpwilutim) return true;

    const isKetuaYpwilutim = list.some(a => {
        const jabatan = (a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, '');
        return a.tenant_id === 'YPWILUTIM' && ketuaRoles.includes(jabatan);
    });
    if (isKetuaYpwilutim) return true;

    const isKetuaOther = list.some(a => {
        const jabatan = (a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, '');
        return a.tenant_id !== 'YPWILUTIM' && ketuaRoles.includes(jabatan);
    });
    if (isKetuaOther) return true;

    return false;
}

function getApprovalTenantFilter(assignments) {
    const list = assignments || [];
    if (window.userRole === 'admin') {
        if (window.userTenantId === 'YPWILUTIM') return null; // semua tenant
        return window.userTenantId ? [window.userTenantId] : []; // hanya tenant sendiri
    }

    const ketuaRoles = ['kepalasekolah', 'pimpinan', 'ketua', 'kepalapondok'];
    const adminJabatans = ['admin', 'operator', 'media', 'tu', 'tatausaha', 'kepala', 'pimpinan'];

    // Admin jabatan di YPWILUTIM juga melihat semua tenant
    const isAdminYpwilutim = list.some(a => {
        const jabatan = (a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, '');
        return a.tenant_id === 'YPWILUTIM' && adminJabatans.some(role => jabatan.includes(role));
    });
    if (isAdminYpwilutim) return null;

    const isKetuaYpwilutim = list.some(a => {
        const jabatan = (a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, '');
        return a.tenant_id === 'YPWILUTIM' && ketuaRoles.includes(jabatan);
    });
    if (isKetuaYpwilutim) return null;

    const allowed = list
        .filter(a => {
            const jabatan = (a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, '');
            return a.tenant_id !== 'YPWILUTIM' && ketuaRoles.includes(jabatan);
        })
        .map(a => a.tenant_id);
    return allowed.length > 0 ? allowed : [];
}

function isKetuaYPWILUTIM(assignments) {
    const list = assignments || [];
    const ketuaRoles = ['kepalasekolah', 'pimpinan', 'ketua', 'kepalapondok'];
    return list.some(a => {
        const jabatan = (a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, '');
        return a.tenant_id === 'YPWILUTIM' && ketuaRoles.includes(jabatan);
    });
}

async function initPaktaIntegritas() {
    try {
        const periode = new Date().toISOString().slice(0, 7);
        const lbl = document.getElementById('paktaPeriodeLabel');
        if (lbl) lbl.textContent = periode;

        const res = await fetch('/api/pakta/me', {
            headers: { 'Authorization': 'Bearer ' + (window.token || localStorage.getItem('token')) }
        });
        const json = await res.json();
        if (json.success) {
            if (json.data && json.data.status === 'sudah') {
                closePaktaModal();
            } else {
                openPaktaModal();
            }
        }
    } catch (e) {
        // Jangan paksa tampil modal bila pengecekan gagal
    }
}

let currentAttendanceRule = null;
let currentLocation = null;
    window.isLocationValid = false;

function updateLocationDisplay(success, message) {
    const locationInfo = document.getElementById('locationInfo');
    locationInfo.className = success ? 'location-info success' : 'location-info error';
    locationInfo.innerHTML = `<span>${message}</span>`;
}

function showLocationPermissionBanner() {
    const banner = document.getElementById('locationPermissionBanner');
    if (banner) banner.style.display = 'block';
}

function dismissLocationBanner() {
    const banner = document.getElementById('locationPermissionBanner');
    if (banner) banner.style.display = 'none';
}

function retryLocationPermission() {
    dismissLocationBanner();
    requestLocationPermission();
}

function showAttendanceLoading() {
    const loading = document.getElementById('attendanceLoading');
    if (loading) loading.style.display = 'block';
}

function hideAttendanceLoading() {
    const loading = document.getElementById('attendanceLoading');
    if (loading) loading.style.display = 'none';
}

function getLocationErrorMessage(error) {
    switch (error.code) {
        case error.PERMISSION_DENIED:
            return 'Akses lokasi ditolak. Izinkan akses lokasi untuk melanjutnya.';
        case error.POSITION_UNAVAILABLE:
            return 'Lokasi tidak tersedia. Pastikan GPS aktif.';
        case error.TIMEOUT:
            return 'Timeout mendapatkan lokasi. Coba lagi.';
        default:
            return 'Error mendapatkan lokasi: ' + error.message;
    }
}

// Helper: Pengecekan hari absen (format: senin / senin,selasa / senin-rabu)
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

function togglePassword(inputId) {
    const input = document.getElementById(inputId);
    const icon = input.nextElementSibling; // Asumsi span tepat setelah input

    if (input.type === "password") {
        input.type = "text";
        icon.textContent = "🙈"; // Ganti ikon saat terbuka
    } else {
        input.type = "password";
        icon.textContent = "👁️"; // Ganti ikon saat tertutup
    }
}

function toggleAdminDropdown() {
    var menu = document.getElementById('adminDropdownMenu');
    if (menu) {
        menu.style.display = menu.style.display === 'none' ? 'block' : 'none';
    }
}

function toggleEvaluatorDropdown() {
    var menu = document.getElementById('evaluatorDropdownMenu');
    if (menu) {
        menu.style.display = menu.style.display === 'none' ? 'block' : 'none';
    }
}

// Close dropdowns when clicking outside
document.addEventListener('click', function (e) {
    var adminMenu = document.getElementById('adminDropdownMenu');
    var adminSection = document.getElementById('adminNavSection');
    var evalMenu = document.getElementById('evaluatorDropdownMenu');

    if (adminMenu && adminSection && !adminSection.contains(e.target)) {
        adminMenu.style.display = 'none';
    }
    if (evalMenu && adminSection && !adminSection.contains(e.target)) {
        evalMenu.style.display = 'none';
    }
});

function enableAttendanceButtons() {
    // Tidak dipakai lagi - sudah digantikan loadRecentAttendance
}

function getCurrentAttendancePeriod() {
    if (!currentAttendanceRule) return { period: 'unknown', canAttend: true };

    const rule = currentAttendanceRule;
    const now = new Date();
    const currentMinutes = now.getHours() * 60 + now.getMinutes();

    const [masukH, masukM] = (rule.jam_masuk || rule.jam_mulai || '07:00').split(':').map(Number);
    const [pulangH, pulangM] = (rule.jam_pulang || rule.jam_selesai || '16:00').split(':').map(Number);

    const masukStart = masukH * 60 + masukM;
    const pulangStart = pulangH * 60 + pulangM;

    // Toleransi 2 jam untuk setiap periode
    const masukEnd = masukStart + 120;
    const pulangEnd = pulangStart + 120;

    if (currentMinutes >= masukStart && currentMinutes <= masukEnd) {
        return { period: 'masuk', canAttend: true, label: 'Absen Masuk' };
    }

    if (currentMinutes >= pulangStart && currentMinutes <= pulangEnd) {
        return { period: 'pulang', canAttend: true, label: 'Absen Pulang' };
    }

    return { period: 'outside', canAttend: false, label: 'Di Luar Jam Absensi' };
}

async function updateAttendanceButtonsState() {
    console.log('updateAttendanceButtonsState called, currentLocation:', currentLocation);
    const checkInBtn = document.getElementById('checkInBtn');
    const checkOutBtn = document.getElementById('checkOutBtn');
    const locationInfo = document.getElementById('locationInfo');

    // Pastikan variabel absen diinisialisasi
    if (window.hasCheckedInToday === undefined) window.hasCheckedInToday = false;
    if (window.hasCheckedOutToday === undefined) window.hasCheckedOutToday = false;

    if (!currentLocation) {
        if (checkInBtn) checkInBtn.disabled = true;
        if (checkOutBtn) checkOutBtn.disabled = true;
        if (locationInfo) {
            locationInfo.className = 'location-info error';
            locationInfo.innerHTML = '<span>❌ Lokasi tidak tersedia. Aktifkan GPS untuk absensi.</span>';
        }
        return;
    }

    try {
        const result = await validateLocationRadius(currentLocation.latitude, currentLocation.longitude);
        console.log('Radius validation result:', result);

        const isInsideValidZone = result.withinRadius;
        window.isLocationValid = isInsideValidZone;

        let statusHtml = '';
        let statusClass = '';

        if (isInsideValidZone) {
            statusClass = 'location-info success';
            statusHtml = `<span>✅ Lokasi valid — Dalam radius ${result.radius}m dari ${result.schoolName}</span>`;
        } else {
            statusClass = 'location-info error';
            statusHtml = `<span>❌ Di luar radius unit Anda (${result.schoolName})</span>`;
        }

        if (locationInfo) {
            locationInfo.className = statusClass;
            locationInfo.innerHTML = statusHtml;
        }

        if (isInsideValidZone && window.currentRulesTenantId) {
            await loadAttendanceRules();
            await loadRecentAttendance();
        }

        applyTimeRulesToButtons(isInsideValidZone, statusClass, statusHtml, checkInBtn, checkOutBtn, locationInfo);
    } catch (error) {
        console.error('Radius validation error:', error);
        window.isLocationValid = false;
        if (checkInBtn) checkInBtn.disabled = true;
        if (checkOutBtn) checkOutBtn.disabled = true;
        if (locationInfo) {
            locationInfo.className = 'location-info error';
            locationInfo.innerHTML = '<span>❌ Gagal memvalidasi lokasi. Absensi tidak diizinkan.</span>';
        }
    }
}

function applyTimeRulesToButtons(isInsideValidZone, statusClass, statusHtml, checkInBtn, checkOutBtn, locationInfo) {
    const permissionBtn = document.getElementById('permissionBtn');
    if (permissionBtn) permissionBtn.style.display = 'inline-block';

    const hasCheckedInToday = window.hasCheckedInToday === true;

    if (window.currentAttendanceRules && window.currentAttendanceRules.length > 0) {
        const sekarang = new Date();
        const currentMinutes = sekarang.getHours() * 60 + sekarang.getMinutes();
        const dayNames = ['minggu', 'senin', 'selasa', 'rabu', 'kamis', 'jumat', 'sabtu'];
        const currentDay = dayNames[sekarang.getDay()];

        let bolehCheckIn = false;
        let bolehCheckOut = false;
        let statusSesiAktif = '';
        let nextRule = null;
        let nextRuleDiff = Infinity;

        const hasPulangRuleToday = window.currentAttendanceRules.some(r => {
            const hari = r.hari || r.hari_kerja || '';
            return isDayMatch(hari, currentDay) && (r.tipe || '').toLowerCase().includes('pulang');
        });

        console.log('[DEBUG_RULE] Menit sekarang:', currentMinutes, 'Hari:', currentDay, 'hasPulangRuleToday:', hasPulangRuleToday);

        window.currentAttendanceRules.forEach(rule => {
            const tipeRule = (rule.tipe || '').toLowerCase().trim();
            const mulai = rule.jam_mulai;
            const selesai = rule.jam_selesai;

            if (!isDayMatch(rule.hari, currentDay)) return;

            const [mulaiH, mulaiM] = ((rule.jam_mulai || rule.jam_masuk || '00:00').split(':').map(n => parseInt(n) || 0));
            const [selesaiH, selesaiM] = ((rule.jam_selesai || rule.jam_pulang || '00:00').split(':').map(n => parseInt(n) || 0));
            const mulaiMenit = mulaiH * 60 + mulaiM;
            const selesaiMenit = selesaiH * 60 + selesaiM;

            const isOvernight = mulaiMenit > selesaiMenit;
            const isInRange = isOvernight
                ? (currentMinutes >= mulaiMenit || currentMinutes <= selesaiMenit)
                : (currentMinutes >= mulaiMenit && currentMinutes <= selesaiMenit);

            if (isInRange) {
                console.log(`[DEBUG_RULE] Cocok dengan Rule ID ${rule.id}: ${rule.tipe} (${mulai} - ${selesai})`);

                if (tipeRule === 'datang' && !hasCheckedInToday) {
                    bolehCheckIn = true;
                    statusSesiAktif = rule.status_log || 'Tepat Waktu';
                }
                if (tipeRule === 'pulang' && hasCheckedInToday) {
                    bolehCheckOut = true;
                    statusSesiAktif = rule.status_log || 'Pulang';
                }
            } else {
                let diffMenit = mulaiMenit - currentMinutes;
                if (isOvernight && diffMenit < 0) diffMenit += 1440;
                const diffMs = diffMenit * 60 * 1000;
                if (diffMs < nextRuleDiff && diffMs > 0) {
                    nextRuleDiff = diffMs;
                    nextRule = rule;
                }
if (diffMenit < 0 && !isOvernight) {
                    // Rule sudah lewat
                    } else if (tipeRule === 'pulang' && mulaiMenit > currentMinutes && !nextRule && window.hasCheckedInToday) {
                    nextRuleDiff = diffMenit;
                    nextRule = rule;
                }
            }
        });

        checkInBtn.style.display = 'none';
        checkInBtn.disabled = true;
        checkOutBtn.style.display = 'none';
        checkOutBtn.disabled = true;

        // Jika sudah absen masuk dan pulang, sembunyikan semua tombol
        if (window.hasCheckedOutToday) {
            const distanceText = window.lastDistanceResult !== undefined ? `<br><small>📍 Jarak Anda saat ini: ${Math.round(window.lastDistanceResult)} meter dari target</small>` : '';
            locationInfo.className = 'location-info success';
            locationInfo.innerHTML = statusHtml + distanceText + '<br><small>✅ Absensi hari ini selesai (sudah masuk & pulang).</small>';
            return;
        }

        if (!hasCheckedInToday) {
            checkInBtn.style.display = 'block';
            checkInBtn.disabled = !bolehCheckIn || !isInsideValidZone;
            checkOutBtn.style.display = 'none';
            checkOutBtn.disabled = true;
        } else {
            checkInBtn.style.display = 'none';
            checkInBtn.disabled = true;

            if (hasPulangRuleToday) {
                checkOutBtn.style.display = 'block';
                checkOutBtn.disabled = !bolehCheckOut || !isInsideValidZone;
            } else {
                checkOutBtn.style.display = 'none';
                checkOutBtn.disabled = true;
                updateAttendanceWidget('Absensi Hari Ini Selesai', '#15803d', '#dcfce7');
            }
        }

        if (!isInsideValidZone) {
            checkInBtn.title = 'Aktifkan GPS untuk melakukan absensi';
            checkOutBtn.title = 'Aktifkan GPS untuk melakukan absensi';
        } else {
            checkInBtn.title = '';
            checkOutBtn.title = '';
        }

        const distanceText = window.lastDistanceResult !== undefined ? `<br><small>📍 Jarak Anda saat ini: ${Math.round(window.lastDistanceResult)} meter dari target</small>` : '';
        let infoTambahanAturan = '';

        if (!hasCheckedInToday) {
            if (bolehCheckIn) {
                infoTambahanAturan = `<br><small>🕒 Sesi aktif: <b>Absen Datang</b> (${statusSesiAktif})</small>`;
            } else if (nextRule) {
                const totalSeconds = Math.floor(nextRuleDiff / 1000);
                const hours = String(Math.floor(totalSeconds / 3600)).padStart(2, '0');
                const minutes = String(Math.floor((totalSeconds % 3600) / 60)).padStart(2, '0');
                const seconds = String(totalSeconds % 60).padStart(2, '0');
                const ruleLabel = (nextRule.tipe || '').toLowerCase().includes('datang') ? 'Absen Datang' : 'Absen Pulang';
                infoTambahanAturan = `<br><small>⏳ Sesi berikutnya (${ruleLabel}) akan dibuka dalam: ${hours}:${minutes}:${seconds}</small>`;
            } else {
                infoTambahanAturan = `<br><small>🕒 Sesi absen belum dibuka / sudah ditutup (Jam sekarang: ${String(sekarang.getHours()).padStart(2, '0')}:${String(sekarang.getMinutes()).padStart(2, '0')})</small>`;
            }
        } else {
            if (hasPulangRuleToday) {
                if (bolehCheckOut) {
                    infoTambahanAturan = `<br><small>🕒 Sesi aktif: <b>Absen Pulang</b> (${statusSesiAktif})</small>`;
                } else if (nextRule && nextRule.tipe && (nextRule.tipe || '').toLowerCase().includes('pulang')) {
                    const totalSeconds = Math.floor(nextRuleDiff / 1000);
                    const hours = String(Math.floor(totalSeconds / 3600)).padStart(2, '0');
                    const minutes = String(Math.floor((totalSeconds % 3600) / 60)).padStart(2, '0');
                    const seconds = String(totalSeconds % 60).padStart(2, '0');
                    infoTambahanAturan = `<br><small>⏳ Absen Pulang akan dibuka dalam: ${hours}:${minutes}:${seconds}</small>`;
                } else {
                    infoTambahanAturan = `<br><small>🕒 Menunggu jam absen pulang...</small>`;
                }
            } else {
                infoTambahanAturan = `<br><small>✅ Unit ini hanya memerlukan absen masuk. Absensi hari ini selesai.</small>`;
            }
        }

        locationInfo.className = statusClass;
        locationInfo.innerHTML = statusHtml + distanceText + infoTambahanAturan;

    } else {
        checkInBtn.style.display = 'none';
        checkInBtn.disabled = true;
        checkOutBtn.style.display = 'none';
        checkOutBtn.disabled = true;
        const distanceText = window.lastDistanceResult !== undefined ? `<br><small>📍 Jarak Anda saat ini: ${Math.round(window.lastDistanceResult)} meter dari target</small>` : '';
        locationInfo.className = 'location-info warning';
        locationInfo.innerHTML = statusHtml + distanceText + '<br><small>⚠️ Tenant ini belum memiliki aturan absensi.</small>';
    }
}

// ==========================================
// FUNGSI VALIDASI RADIUS GEOFENCING
// HANYA CEK HOME TENANT (tenant_id assignment guru)
// ==========================================
async function validateLocationRadius(userLat, userLng) {
    try {
        if (!window.userAssignments || window.userAssignments.length === 0) {
            console.log('[VALIDATE_RADIUS] Tidak ada unit assigned');
            return {
                withinRadius: false,
                isDinasLuarAllowed: false,
                distance: 0,
                radius: 0,
                schoolName: 'Tidak ada unit yang ditugaskan'
            };
        }

        const acc = (currentLocation && currentLocation.accuracy) ? currentLocation.accuracy : 0;

        // Ambil semua units (termasuk tenant_locations) untuk validasi radius
        const unitsResponse = await fetch('/api/units/all', {
            headers: { 'Authorization': 'Bearer ' + token }
        });

        if (!unitsResponse.ok) {
            throw new Error('Failed to fetch all units');
        }

        const unitsData = await unitsResponse.json();
        if (!unitsData.success || !unitsData.units) {
            throw new Error('No units data');
        }

        const assignedTenantIds = window.userAssignments.map(a => a.tenant_id);
        const allUnitsResults = [];

        for (const unit of unitsData.units) {
            if (!unit.latitude || !unit.longitude) continue;

            const tLat = parseFloat(unit.latitude);
            const tLng = parseFloat(unit.longitude);
            const dist = calculateDistance(userLat, userLng, tLat, tLng) * 1000;
            const rad = unit.location_radius || 100;
            const eff = dist + (acc * 0.1);

            // Prioritize assigned tenant units, but also consider all units as fallback
            const isAssignedTenant = assignedTenantIds.includes(unit.tenant_id);
            const pushUnit = isAssignedTenant ? true : (allUnitsResults.length < 3); // Maksimal 3 unit fallback

            if (pushUnit) {
                allUnitsResults.push({
                    tenantId: unit.tenant_id,
                    schoolName: unit.nama_sekolah,
                    distance: dist,
                    radius: rad,
                    effectiveDist: eff,
                    isHomeUnit: isAssignedTenant
                });
            }
        }

        allUnitsResults.sort((a, b) => {
            // Prioritize home units (assigned tenant) over fallback units
            if (a.isHomeUnit && !b.isHomeUnit) return -1;
            if (!a.isHomeUnit && b.isHomeUnit) return 1;
            return a.effectiveDist - b.effectiveDist;
        });

        // Cari unit pertama yang dalam radius (prioritaskan home unit)
        for (const unit of allUnitsResults) {
            if (unit.effectiveDist <= unit.radius) {
                console.log('[VALIDATE_RADIUS] Unit aktif ditemukan:', unit.schoolName, 'tenant:', unit.tenantId);
                window.currentNearestTenantId = unit.tenantId;
                window.currentRulesTenantId = unit.tenantId;
                window.lastDistanceResult = unit.distance;
                window.isHomeUnit = unit.isHomeUnit;
                return {
                    withinRadius: true,
                    distance: unit.distance,
                    radius: unit.radius,
                    schoolName: unit.schoolName,
                    tenant_id: unit.tenantId,
                    isHomeUnit: unit.isHomeUnit,
                    isDinasLuarCandidate: !unit.isHomeUnit
                };
            }
        }

        // Jika tidak ada home unit dalam radius, cek fallback unit terdekat
        for (const unit of allUnitsResults) {
            if (unit.effectiveDist <= unit.radius) {
                console.log('[VALIDATE_RADIUS] Unit fallback ditemukan:', unit.schoolName, 'tenant:', unit.tenantId);
                window.currentNearestTenantId = unit.tenantId;
                window.currentRulesTenantId = unit.tenantId;
                window.lastDistanceResult = unit.distance;
                window.isHomeUnit = false;
                return {
                    withinRadius: true,
                    distance: unit.distance,
                    radius: unit.radius,
                    schoolName: unit.schoolName,
                    tenant_id: unit.tenantId,
                    isHomeUnit: false,
                    isDinasLuarCandidate: true
                };
            }
        }

        console.log('[VALIDATE_RADIUS] Di luar radius semua unit yang ditugaskan');
        return {
            withinRadius: false,
            isDinasLuarAllowed: false,
            distance: 0,
            radius: 0,
            schoolName: 'Di luar radius semua unit Anda'
        };

    } catch (error) {
        console.error('Error validating radius:', error);
        return {
            withinRadius: false,
            isDinasLuarAllowed: false,
            distance: 0,
            radius: 0,
            schoolName: 'Error validasi lokasi'
        };
    }
}



function calculateDistance(lat1, lng1, lat2, lng2) {
    const R = 6371; // Earth's radius in kilometers
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLng = (lng2 - lng1) * Math.PI / 180;
    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
        Math.sin(dLng / 2) * Math.sin(dLng / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    const distance = R * c;
    return distance;
}

// Helper: Normalisasi tenant_id untuk perbandingan aman (hilangkan spasi, uppercase)
function normalizeTenantId(tenantId) {
    return (tenantId || "").toString().replace(/\s+/g, '').toUpperCase();
}

async function checkDinasLuar(userLat, userLng) {
    try {
        const response = await fetch('/api/units/all', {
            headers: { 'Authorization': `Bearer ${token}` }
        });

        if (!response.ok) {
            throw new Error('Failed to fetch all units');
        }

        const data = await response.json();

        if (!data.success || !data.units) {
            return { canDinasLuar: false };
        }

        // Ambil home tenant dari assignments atau user profile
        const userHomeTenant = window.userAssignments && window.userAssignments.length > 0
            ? window.userAssignments[0].tenant_id
            : (user.tenant_id || '');
        const currentHomeTenant = normalizeTenantId(userHomeTenant);

        for (const unit of data.units) {
            if (!unit.latitude || !unit.longitude) continue;

            const distance = calculateDistance(userLat, userLng, parseFloat(unit.latitude), parseFloat(unit.longitude));
            const radius = unit.location_radius || 100;

            if (distance * 1000 <= radius) {
                // Perbandingan aman: normalisasi tenant_id sebelum dibandingkan
                const detectedTenant = normalizeTenantId(unit.tenant_id);
                const isHomeUnit = currentHomeTenant === detectedTenant ||
                    (unit.nama_sekolah && userHomeTenant && unit.nama_sekolah.includes(userHomeTenant));

                return {
                    canDinasLuar: !isHomeUnit, // Jika home unit, jangan anggap dinas luar
                    unit: unit,
                    isHomeUnit: isHomeUnit
                };
            }
        }

        return { canDinasLuar: false };
    } catch (error) {
        console.error('Error checking dinas luar:', error);
        return { canDinasLuar: false };
    }
}

async function detectNearbyUnits(lat, lng) {
    try {
        const response = await fetch(`/api/units/nearby?lat=${lat}&lng=${lng}`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        const data = await response.json();
        if (data.success) {
            const nearestUnit = data.nearestUnit;
            if (nearestUnit) {
                console.log('Nearest unit detected:', nearestUnit);
                // Update UI to show nearest unit
                const locationInfo = document.getElementById('locationInfo');
                const existingText = locationInfo.querySelector('span').textContent;
                locationInfo.innerHTML = `<span>${existingText}<br><small>🏫 Unit Terdekat: ${nearestUnit.nama_sekolah} (${nearestUnit.distance.toFixed(1)}km)</small></span>`;
            }
        }
    } catch (error) {
        console.error('Error detecting nearby units:', error);
    }
}

let locationWatcher = null;

function requestLocationPermission() {
    if ('geolocation' in navigator) {
        navigator.geolocation.getCurrentPosition(
            async function (position) {
                currentLocation = {
                    latitude: position.coords.latitude,
                    longitude: position.coords.longitude,
                    accuracy: position.coords.accuracy
                };
                updateLocationDisplay(true, `Lokasi didapatkan (${Math.round(position.coords.accuracy)}m akurasi)`);
                const waitForAssignments = new Promise(resolve => {
                    if (window.userAssignments?.length) return resolve();
                    const check = setInterval(() => {
                        if (window.userAssignments?.length) {
                            clearInterval(check);
                            resolve();
                        }
                    }, 100);
                    setTimeout(() => { clearInterval(check); resolve(); }, 5000);
                });

                await waitForAssignments;
                await loadRecentAttendance();
                await updateUnitSelector();
                await loadAttendanceRules();
                await updateAttendanceButtonsState();
                await detectNearbyUnits(position.coords.latitude, position.coords.longitude);
                startLocationWatcher();

            },
            function (error) {
                console.error('Location error:', error);
                updateLocationDisplay(false, getLocationErrorMessage(error));
                showLocationPermissionBanner();
                
                // Tunggu userAssignments terisi dulu baru panggil
                const waitForAssignments = new Promise(resolve => {
                    if (window.userAssignments?.length) return resolve();
                    const check = setInterval(() => {
                        if (window.userAssignments?.length) {
                            clearInterval(check);
                            resolve();
                        }
                    }, 100);
                    setTimeout(() => { clearInterval(check); resolve(); }, 3000);
                });
waitForAssignments.then(async () => {
                    await updateUnitSelector();
                    await loadAttendanceRules();
                    await loadRecentAttendance();
                    updateAttendanceButtonsState();
                    const checkInBtn = document.getElementById('checkInBtn');
                    const checkOutBtn = document.getElementById('checkOutBtn');
                    const locationInfo = document.getElementById('locationInfo');
                    if (checkInBtn && checkOutBtn && locationInfo) {
                        applyTimeRulesToButtons(false, 'location-info warning', 
                            '<span>⚠️ GPS tidak aktif. Absensi dibatasi.</span>', 
                            checkInBtn, checkOutBtn, locationInfo);
                    }
                });
            },
            {
                enableHighAccuracy: true,
                timeout: 20000,
                maximumAge: 300000
            }
        );
    } else {
        updateLocationDisplay(false, 'Geolokasi tidak didukung oleh browser ini.');
        // Tunggu userAssignments terisi dulu baru panggil loadRecentAttendance
        setTimeout(() => {
            updateUnitSelector();
            loadAttendanceRules();
            loadRecentAttendance();
        }, 100);
    }
}

function startLocationWatcher() {
    if (locationWatcher) {
        navigator.geolocation.clearWatch(locationWatcher);
    }

    locationWatcher = navigator.geolocation.watchPosition(
        function (position) {
            // Update location if it changed significantly (>10 meters)
            const newLocation = {
                latitude: position.coords.latitude,
                longitude: position.coords.longitude,
                accuracy: position.coords.accuracy
            };

            const distanceChanged = currentLocation ?
                calculateDistance(
                    currentLocation.latitude, currentLocation.longitude,
                    newLocation.latitude, newLocation.longitude
                ) * 1000 > 10 : true; // Always update if no previous location

            if (distanceChanged) {
                console.log('Location changed, updating status...');
                currentLocation = newLocation;
                updateLocationDisplay(true, `Lokasi diperbarui (${Math.round(position.coords.accuracy)}m akurasi)`);
                loadRecentAttendance().then(() => {
                    loadAttendanceRules();
                    updateAttendanceButtonsState();
                });
            }
        },
        function (error) {
            console.warn('Location watch error:', error);
            // Don't update display for watch errors, keep current status
        },
        {
            enableHighAccuracy: true,
            timeout: 15000,
            maximumAge: 60000
        }
    );
}

async function recordAttendance(jenis) {
    if (!currentLocation) { alert('Lokasi belum didapatkan.'); return; }
    hideAttendanceLoading();

    const checkInBtn = document.getElementById('checkInBtn');
    const checkOutBtn = document.getElementById('checkOutBtn');

    if (checkInBtn) { checkInBtn.disabled = true; checkInBtn.style.opacity = '0.6'; }
    if (checkOutBtn) { checkOutBtn.disabled = true; checkOutBtn.style.opacity = '0.6'; }

    try {
        const radiusCheck = await validateLocationRadius(currentLocation.latitude, currentLocation.longitude);
        if (!radiusCheck.withinRadius) {
            const dinasCheck = await checkDinasLuar(currentLocation.latitude, currentLocation.longitude);
            if (dinasCheck && dinasCheck.canDinasLuar) {
                showDinasLuarModal(jenis, dinasCheck);
                return;
            }
            alert(`Anda di luar radius: ${radiusCheck.schoolName}. Pilih "Ajukan Izin" untuk absen dinas luar.`);
            return;
        }

        if (radiusCheck.tenant_id) {
            window.currentNearestTenantId = radiusCheck.tenant_id;
        }

        const now = new Date();
        const currentMin = now.getHours() * 60 + now.getMinutes();

        const matchedRule = window.currentAttendanceRules.find(r => {
            const [h1, m1] = r.jam_mulai.split(':');
            const [h2, m2] = r.jam_selesai.split(':');
            const startMin = h1 * 60 + +m1;
            const endMin = h2 * 60 + +m2;
            const inTimeRange = startMin <= endMin
                ? currentMin >= startMin && currentMin <= endMin
                : currentMin >= startMin || currentMin <= endMin;
            return inTimeRange && r.tipe.toLowerCase() === (jenis === 'masuk' ? 'datang' : 'pulang');
        });

        if (!matchedRule) {
            alert("Saat ini bukan jam absen yang diizinkan.");
            return;
        }

        if (jenis === 'pulang' && !window.hasCheckedInToday) {
            alert("Anda tidak bisa absen pulang karena belum melakukan absen masuk hari ini.");
            return;
        }

        const formData = new FormData();
        formData.append('jenis', jenis);
        formData.append('metode', 'dashboard');
        formData.append('tenant_id', window.currentNearestTenantId || window.currentRulesTenantId || window.userAssignments?.[0]?.tenant_id || '');
        formData.append('latitude', currentLocation.latitude);
        formData.append('longitude', currentLocation.longitude);
        formData.append('waktu_absen', now.toISOString());
        formData.append('client_timezone', Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Makassar');
        const y = now.getFullYear();
        const m = String(now.getMonth() + 1).padStart(2, '0');
        const d = String(now.getDate()).padStart(2, '0');
        const h = String(now.getHours()).padStart(2, '0');
        const min = String(now.getMinutes()).padStart(2, '0');
        const s = String(now.getSeconds()).padStart(2, '0');
        const localDateTime = `${y}-${m}-${d} ${h}:${min}:${s}`;
        formData.append('waktu_scan', localDateTime);
        formData.append('rule_id', matchedRule.id);
        formData.append('status', matchedRule.status_log.toLowerCase().replace(' ', '_'));

        if (!navigator.onLine) {
            const offlineData = {
                id: Date.now(),
                jenis,
                metode: 'dashboard',
                latitude: currentLocation.latitude,
                longitude: currentLocation.longitude,
                waktu_scan: `${y}-${m}-${d} ${h}:${min}:${s}`,
                timestamp: now.toISOString(),
                token: window.token || localStorage.getItem('token'),
                rule_id: matchedRule.id,
                status: matchedRule.status_log.toLowerCase().replace(' ', '_'),
                tenant_id: window.currentNearestTenantId || window.userAssignments?.[0]?.tenant_id
            };
            const stored = JSON.parse(localStorage.getItem('offlineAttendance') || '[]');
            stored.push(offlineData);
            localStorage.setItem('offlineAttendance', JSON.stringify(stored));
            Swal.fire({
                title: 'Offline',
                text: 'Absensi tersimpan offline. Akan dikirim otomatis saat online.',
                icon: 'info',
                confirmButtonColor: '#066e3a'
            });
            return;
        }

        // Show quotes modal with dalil sebagai loading indicator
        showAbsenQuotesModal();

        console.log('[DEBUG_ATTENDANCE] Sending attendance with tenant_id:', window.currentNearestTenantId || window.currentRulesTenantId || window.userAssignments?.[0]?.tenant_id);
        console.log('[DEBUG_ATTENDANCE] formData tenant_id:', formData.get('tenant_id'));
        const response = await fetch('/api/attendance', {
            method: 'POST',
            headers: {
                'Authorization': 'Bearer ' + (window.token || localStorage.getItem('token'))
            },
            body: formData
        });

        const result = await response.json();

        await new Promise(r => setTimeout(r, 500));
        await loadRecentAttendance();
        loadTodaySummary();

        if (result.success) {
            showAbsenQuotesSuccess();
        } else {
            const modal = document.getElementById('absenQuotesModal');
            if (modal) modal.style.display = 'none';
            Swal.fire({
                title: 'Gagal',
                text: result.message,
                icon: 'error',
                confirmButtonColor: '#dc2626'
            });
        }
    } catch (error) {
        console.error('Submit error:', error);
        loadTodaySummary();
        loadRecentAttendance();
        const modal = document.getElementById('absenQuotesModal');
        if (modal) modal.style.display = 'none';
        Swal.fire({
            title: 'Error',
            text: 'Terjadi kesalahan jaringan',
            icon: 'error',
            confirmButtonColor: '#dc2626'
        });
    } finally {
        hideAttendanceLoading();
        if (checkInBtn) { checkInBtn.disabled = false; checkInBtn.style.opacity = ''; }
        if (checkOutBtn) { checkOutBtn.disabled = false; checkOutBtn.style.opacity = ''; }
    }
}

function showAttendanceResult(success, message, data = null) {
    const title = success ? 'Berhasil' : 'Gagal';
    const icon = success ? 'success' : 'error';

    Swal.fire({
        title: title,
        text: message,
        icon: icon,
        confirmButtonColor: success ? '#066e3a' : '#dc2626'
    }).then(() => {
        if (success) {
            loadTodaySummary();
            loadRecentAttendance();
        }
    });
}

function updateConnectionStatus() {
    const statusEl = document.getElementById('connectionStatus');
    if (!statusEl) return;
    if (navigator.onLine) {
        statusEl.innerHTML = '<i class="fas fa-circle text-green-500 mr-1"></i>Sistem Online';
        statusEl.className = 'badge badge-success';
    } else {
        statusEl.innerHTML = '<i class="fas fa-wifi-slash text-red-500 mr-1"></i>Koneksi Offline';
        statusEl.className = 'badge badge-error';
    }
}

function showOfflineMessage() {
    updateConnectionStatus();
}

async function syncOfflineAttendance() {
    updateConnectionStatus();

    try {
        const offlineData = JSON.parse(localStorage.getItem('offlineAttendance') || '[]');
        if (offlineData.length === 0) return;

        let syncedCount = 0;
        for (const data of offlineData) {
            try {
                const response = await fetch('/api/attendance', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${data.token}`
                    },
                    // Di dalam loop sync
                    body: JSON.stringify({
                        jenis: data.jenis,
                        metode: data.metode,
                        latitude: data.latitude,
                        longitude: data.longitude,
                        waktu_absen: data.timestamp,
                        waktu_scan: data.waktu_scan || new Date(data.timestamp).toLocaleTimeString('id-ID', { hour12: false }),
                        tenant_id: data.tenant_id // Kirim tenant_id hasil deteksi lokasi
                    })
                });

                if (response.ok) {
                    syncedCount++;
                    const index = offlineData.indexOf(data);
                    offlineData.splice(index, 1);
                }
            } catch (error) {
                console.error('Failed to sync:', data.id, error);
            }
        }

        localStorage.setItem('offlineAttendance', JSON.stringify(offlineData));

        if (syncedCount > 0) {
            showAttendanceResult(true, `${syncedCount} absensi offline berhasil dikirim`);
            loadTodaySummary();
        }
    } catch (error) {
        console.error('Sync error:', error);
    }
}

// TAMBAHKAN FUNGSI INI DI DALAM TAG <SCRIPT> DASHBOARD.HTML

async function checkActiveLeave() {
    try {
        const today = new Date().toISOString().split('T')[0];
        const now = new Date();
        const currentHour = now.getHours();

        const response = await fetch('/api/leave-requests?status=approved', {
            headers: { 'Authorization': 'Bearer ' + (window.token || localStorage.getItem('token')) }
        });

        if (response.ok) {
            const result = await response.json();
            if (result.success && result.data.length > 0) {
                const activeLeave = result.data.find(leave => {
                    return leave.tanggal_mulai <= today && leave.tanggal_selesai >= today;
                });

                const permissionBtn = document.getElementById('permissionBtn');
                if (permissionBtn) {
                    if (activeLeave) {
                        // Cek apakah hari terakhir dan jam >= 18:00
                        const isLastDay = activeLeave.tanggal_selesai === today;
                        if (isLastDay && currentHour >= 18) {
                            permissionBtn.style.display = 'inline-block';
                            permissionBtn.disabled = false;
                            permissionBtn.innerHTML = '<i class="fas fa-file-medical" style="margin-right: 0.4rem;"></i>Ajukan Izin Lagi';
                        } else {
                            permissionBtn.style.display = 'none';
                            permissionBtn.disabled = true;
                        }
                    } else {
                        permissionBtn.style.display = 'inline-block';
                        permissionBtn.disabled = false;
                        permissionBtn.innerHTML = '<i class="fas fa-file-medical" style="margin-right: 0.4rem;"></i>Ajukan Izin';
                    }
                }
            }
        }
    } catch (error) {
        console.error('Leave check error:', error);
    }
}

async function loadLeaveStatus() {
    try {
        const response = await fetch('/api/leave-requests?status=all', {
            headers: { 'Authorization': 'Bearer ' + (window.token || localStorage.getItem('token')) }
        });

        const leaveStatusList = document.getElementById('leaveStatusList');
        if (!leaveStatusList) return;

        if (response.ok) {
            const result = await response.json();
            if (result.success && result.data.length > 0) {
                let html = '';
                result.data.forEach(leave => {
                    const statusColor = leave.status === 'approved' ? '#15803d' : leave.status === 'rejected' ? '#dc2626' : '#b45309';
                    const statusBg = leave.status === 'approved' ? '#dcfce7' : leave.status === 'rejected' ? '#fef2f2' : '#fef3c7';
                    html += `
                        <div style="padding: 0.6rem 0; border-bottom: 1px solid #f1f5f9; display: flex; flex-direction: column; gap: 0.25rem;">
                            <div style="display: flex; justify-content: space-between; align-items: center;">
                                <span style="font-weight: 600; color: #0f172a; font-size: 0.85rem;">${leave.jenis.toUpperCase()}</span>
                                <span style="font-size: 0.75rem; background: ${statusBg}; color: ${statusColor}; padding: 0.125rem 0.5rem; border-radius: 0.25rem; font-weight: 600;">${leave.status.toUpperCase()}</span>
                            </div>
                            <div style="font-size: 0.75rem; color: #6b7280;">
                                ${leave.tanggal_mulai} s/d ${leave.tanggal_selesai}
                            </div>
                            <div style="font-size: 0.75rem; color: #64748b; font-style: italic;">${leave.keterangan}</div>
                        </div>
                    `;
                });
                leaveStatusList.innerHTML = html || '<p style="padding: 0.5rem 0; text-align: center; color: #94a3b8; font-size: 0.85rem;">Tidak ada pengajuan izin aktif</p>';
            } else {
                leaveStatusList.innerHTML = '<p style="padding: 0.5rem 0; text-align: center; color: #94a3b8; font-size: 0.85rem;">Tidak ada pengajuan izin aktif</p>';
            }
        }
    } catch (error) {
        console.error('Leave status load error:', error);
        document.getElementById('leaveStatusList').innerHTML = '<p style="padding: 0.5rem 0; text-align: center; color: #dc2626; font-size: 0.85rem;">Error memuat data</p>';
    }
}

async function updateUnitSelector() {
    const container = document.getElementById('unitSelectorCard');
    const select = document.getElementById('unitSelector');
    const info = document.getElementById('unitSelectorInfo');
    if (!container || !select) return;

    if (!window.userAssignments || window.userAssignments.length <= 1) {
        container.style.display = 'none';
        return;
    }

    container.style.display = 'block';
    select.innerHTML = '<option value="">-- Pilih Unit --</option>';
    window.userAssignments.forEach(a => {
        const option = document.createElement('option');
        option.value = a.tenant_id;
        option.textContent = a.nama_sekolah || a.tenant_id;
        select.appendChild(option);
    });

    const current = window.currentRulesTenantId || window.userAssignments[0]?.tenant_id;
    if (current) {
        select.value = current;
    }
    if (info) {
        info.textContent = current ? `Unit aktif: ${window.userAssignments.find(a => a.tenant_id === current)?.nama_sekolah || current}` : '';
    }
}

function onUnitSelectorChange(value) {
    const info = document.getElementById('unitSelectorInfo');
    if (!value) {
        window.currentRulesTenantId = window.userAssignments?.[0]?.tenant_id || '';
        if (info) info.textContent = '';
    } else {
        window.currentRulesTenantId = value;
        const assignment = window.userAssignments.find(a => a.tenant_id === value);
        if (info) info.textContent = `Unit aktif: ${assignment?.nama_sekolah || value}`;
    }
    loadAttendanceRules();
    updateAttendanceButtonsState();
}

async function loadAttendanceRules() {
    try {
        const url = new URL('/api/attendance-rules', window.location.origin);
        const tenantId = window.currentRulesTenantId || window.userAssignments?.[0]?.tenant_id || user.tenant_id;
        if (tenantId) {
            url.searchParams.set('tenant_id', tenantId);
        }

        console.log('[loadAttendanceRules] URL:', url.toString(), 'tenantId:', tenantId);
        const response = await fetch(url.toString(), {
            headers: { 'Authorization': 'Bearer ' + (window.token || localStorage.getItem('token')) }
        });

        if (response.ok) {
            const result = await response.json();
            if (result.success) {
                window.currentAttendanceRules = result.rules;
                if (result.source_tenant && result.source_tenant !== 'universal') {
                    window.currentRulesTenantId = result.source_tenant || tenantId;
                } else if (window.userAssignments && window.userAssignments.length > 0) {
                    window.currentRulesTenantId = window.userAssignments[0]?.tenant_id;
                } else {
                    window.currentRulesTenantId = '';
                }
                console.log('[DASHBOARD] Aturan absensi berhasil dimuat:', result.source_tenant, window.currentAttendanceRules);
            } else {
                window.currentAttendanceRules = [];
                window.currentRulesTenantId = tenantId;
            }
        } else {
            window.currentAttendanceRules = [];
            window.currentRulesTenantId = tenantId;
        }
    } catch (error) {
        console.error('Gagal mengambil data aturan absensi dari server:', error);
        window.currentAttendanceRules = [];
    }
    updateDashboardRuleStatus();
}

function updateDashboardRuleStatus(rules) {
    const statusText = document.getElementById('ruleStatusText');
    const statusBadge = document.getElementById('ruleStatusBadge');
    const nextInfo = document.getElementById('ruleNextInfo');

    if (!statusText || !statusBadge) return;

    const activeRules = rules || window.currentAttendanceRules || [];
    console.log('[updateDashboardRuleStatus] Rules:', activeRules);

    if (!activeRules || activeRules.length === 0) {
        statusText.textContent = 'Tidak ada aturan untuk unit Anda';
        statusBadge.innerHTML = '<i class="fas fa-exclamation" style="margin-right: 0.25rem;"></i>Tidak Ada';
        statusBadge.style.background = '#fef3c7';
        statusBadge.style.color = '#92400e';
        if (nextInfo) nextInfo.textContent = 'Belum ada jadwal sesi absensi sekolah Anda';
        return;
    }

    const sekarang = new Date();
    const currentMinutes = sekarang.getHours() * 60 + sekarang.getMinutes();
    const dayNames = ['minggu', 'senin', 'selasa', 'rabu', 'kamis', 'jumat', 'sabtu'];
    const currentDayIndex = sekarang.getDay();
    const currentDay = dayNames[currentDayIndex];

    let activeRule = null;
    let nextRule = null;
    let nextRuleDiff = Infinity;

    const rulesForToday = activeRules.filter(rule => {
        const hari = rule.hari || rule.hari_kerja || '';
        return isDayMatch(hari, currentDay);
    });

    rulesForToday.forEach(rule => {
        const mulai = rule.jam_mulai || rule.jam_masuk || '00:00';
        const selesai = rule.jam_selesai || rule.jam_pulang || '23:59';
        const [mulaiH, mulaiM] = mulai.split(':').map(n => parseInt(n) || 0);
        const [selesaiH, selesaiM] = selesai.split(':').map(n => parseInt(n) || 0);
        const mulaiMenit = mulaiH * 60 + mulaiM;
        const selesaiMenit = selesaiH * 60 + selesaiM;

        if (currentMinutes >= mulaiMenit && currentMinutes <= selesaiMenit) {
            activeRule = rule;
        } else if (mulaiMenit > currentMinutes) {
            const diff = mulaiMenit - currentMinutes;
            if (diff < nextRuleDiff) {
                nextRuleDiff = diff;
                nextRule = rule;
            }
        }
    });

    const formatTime = (time) => (time || '00:00').substring(0, 5);
    const capitalize = (s) => s ? s.charAt(0).toUpperCase() + s.slice(1) : '';

    if (activeRule) {
        const isPulang = (activeRule.nama_aturan || activeRule.tipe || '').toLowerCase().includes('pulang') ||
                          (activeRule.jam_pulang && !(activeRule.jam_mulai || activeRule.jam_masuk));
        const tipeLabel = isPulang ? 'Absen Pulang' : 'Absen Datang';
        statusText.textContent = `Aturan aktif: ${tipeLabel} (${formatTime(activeRule.jam_mulai || activeRule.jam_masuk)} - ${formatTime(activeRule.jam_selesai || activeRule.jam_pulang)})`;
        statusBadge.innerHTML = '<i class="fas fa-check-circle" style="margin-right: 0.25rem;"></i>Aktif';
        statusBadge.style.background = '#dcfce7';
        statusBadge.style.color = '#15803d';
        if (nextInfo) nextInfo.textContent = activeRule.status_log || activeRule.keterangan || '-';
    } else if (nextRule) {
        const totalSeconds = nextRuleDiff * 60;
        const hours = String(Math.floor(totalSeconds / 3600)).padStart(2, '0');
        const minutes = String(Math.floor((totalSeconds % 3600) / 60)).padStart(2, '0');
        const isPulang = (nextRule.nama_aturan || nextRule.tipe || '').toLowerCase().includes('pulang') ||
                          (nextRule.jam_pulang && !(nextRule.jam_mulai || nextRule.jam_masuk));
        const tipeLabel = isPulang ? 'Absen Pulang' : 'Absen Datang';
        statusText.textContent = `Aturan berikutnya: ${tipeLabel} (${formatTime(nextRule.jam_mulai || nextRule.jam_masuk)} - ${formatTime(nextRule.jam_selesai || nextRule.jam_pulang)})`;
        statusBadge.innerHTML = '<i class="fas fa-clock" style="margin-right: 0.25rem;"></i>Menunggu';
        statusBadge.style.background = '#dbeafe';
        statusBadge.style.color = '#1d4ed8';
        if (nextInfo) nextInfo.textContent = `Dibuka dalam ${hours}:${minutes} • ${nextRule.hari || nextRule.hari_kerja || ''}`;
    } else {
        const isMultiDay = rulesForToday.length > 0 && (rulesForToday[0]?.hari || rulesForToday[0]?.hari_kerja || '').includes(',');
        const hasPulang = rulesForToday.some(r => (r.nama_aturan || r.tipe || '').toLowerCase().includes('pulang') ||
                                                   (r.jam_pulang && !(r.jam_mulai || r.jam_masuk)));
        
        if (rulesForToday.length === 0) {
            let foundNextDay = null;
            for (let offset = 1; offset <= 7; offset++) {
                const nextDayIndex = (currentDayIndex + offset) % 7;
                const nextDay = dayNames[nextDayIndex];
                const nextDayRules = activeRules.filter(r => {
                    const hari = (r.hari || r.hari_kerja || '');
                    return isDayMatch(hari, nextDay);
                });
                if (nextDayRules.length > 0) {
                    foundNextDay = { day: nextDay, rules: nextDayRules };
                    break;
                }
            }
            
            if (foundNextDay) {
                const nextDay = foundNextDay.day;
                const firstRule = foundNextDay.rules[0];
                const nextTime = firstRule.jam_mulai || firstRule.jam_masuk || '00:00';
                const isNextPulang = (firstRule.nama_aturan || firstRule.tipe || '').toLowerCase().includes('pulang') ||
                                       (firstRule.jam_pulang && !(firstRule.jam_mulai || firstRule.jam_masuk));
                const tipeLabel = isNextPulang ? 'Absen Pulang' : 'Absen Datang';
                const isNextDay = dayNames[(currentDayIndex + 1) % 7] === nextDay;
                statusText.textContent = isNextDay 
                    ? `Besok: ${tipeLabel} (${formatTime(nextTime)})`
                    : `${capitalize(nextDay)}: ${tipeLabel} (${formatTime(nextTime)})`;
                statusBadge.innerHTML = '<i class="fas fa-calendar-day" style="margin-right: 0.25rem;"></i>Jadwal';
                statusBadge.style.background = '#eff6ff';
                statusBadge.style.color = '#0c4a6e';
                if (nextInfo) nextInfo.textContent = `Jadwal untuk hari ${capitalize(nextDay)} pukul ${formatTime(nextTime)}`;
            } else {
                statusText.textContent = 'Tidak ada jadwal absensi yang tersedia';
                statusBadge.innerHTML = '<i class="fas fa-exclamation" style="margin-right: 0.25rem;"></i>Tidak Ada';
                statusBadge.style.background = '#fef3c7';
                statusBadge.style.color = '#92400e';
                if (nextInfo) nextInfo.textContent = 'Belum ada jadwal sesi absensi sekolah Anda';
            }
        } else if (!isMultiDay && !hasPulang) {
            const isPulang = (activeRules[0]?.nama_aturan || activeRules[0]?.tipe || '').toLowerCase().includes('pulang') ||
                              (activeRules[0]?.jam_pulang && !activeRules[0]?.jam_masuk);
            const tipeLabel = isPulang ? 'Absen Pulang' : 'Absen Datang';
            statusText.textContent = `Sedang aktif: ${tipeLabel}`;
            statusBadge.innerHTML = '<i class="fas fa-check-double" style="margin-right: 0.25rem;"></i>Selesai';
            statusBadge.style.background = '#e2fbe8';
            statusBadge.style.color = '#15803d';
            if (nextInfo) nextInfo.textContent = 'Hanya ada aturan absen masuk untuk unit ini.';
        } else {
            let foundNextDay = null;
            for (let offset = 1; offset <= 7; offset++) {
                const nextDayIndex = (currentDayIndex + offset) % 7;
                const nextDay = dayNames[nextDayIndex];
                const nextDayRules = activeRules.filter(r => {
                    const hari = (r.hari || r.hari_kerja || '');
                    return isDayMatch(hari, nextDay);
                });
                if (nextDayRules.length > 0) {
                    foundNextDay = { day: nextDay, rules: nextDayRules };
                    break;
                }
            }
            
            if (foundNextDay) {
                const nextDay = foundNextDay.day;
                const firstRule = foundNextDay.rules[0];
                const nextTime = firstRule.jam_mulai || firstRule.jam_masuk || '00:00';
                const isNextPulang = (firstRule.nama_aturan || firstRule.tipe || '').toLowerCase().includes('pulang') ||
                                       (firstRule.jam_pulang && !(firstRule.jam_mulai || firstRule.jam_masuk));
                const tipeLabel = isNextPulang ? 'Absen Pulang' : 'Absen Datang';
                const isNextDay = dayNames[(currentDayIndex + 1) % 7] === nextDay;
                statusText.textContent = isNextDay 
                    ? `Besok: ${tipeLabel} (${formatTime(nextTime)})`
                    : `${capitalize(nextDay)}: ${tipeLabel} (${formatTime(nextTime)})`;
                statusBadge.innerHTML = '<i class="fas fa-calendar-day" style="margin-right: 0.25rem;"></i>Jadwal';
                statusBadge.style.background = '#eff6ff';
                statusBadge.style.color = '#0c4a6e';
                if (nextInfo) nextInfo.textContent = `Jadwal untuk hari ${capitalize(nextDay)} pukul ${formatTime(nextTime)}`;
            } else {
                statusText.textContent = 'Sesi hari ini telah berakhir';
                statusBadge.innerHTML = '<i class="fas fa-check-double" style="margin-right: 0.25rem;"></i>Selesai';
                statusBadge.style.background = '#e2fbe8';
                statusBadge.style.color = '#15803d';
                if (nextInfo) nextInfo.textContent = 'Tidak ada jadwal absensi yang tersedia.';
            }
        }
    }
}

async function loadTodaySummary() {
    console.log('loadTodaySummary called (numbers only)');
    try {
        const response = await fetch('/api/dashboard', {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        console.log('response status:', response.status);

        let data = null;
        if (response.ok) {
            data = await response.json();
            if (data.success) {
                document.getElementById('totalAttendance').textContent = data.data.totalAbsensi;
                document.getElementById('lastStatus').textContent = data.data.absensiToday;
                document.getElementById('lastStatus').className = data.data.absensiToday === 'Belum absen' ? 'badge badge-warning' : 'badge badge-success';

                // Button state is handled by loadRecentAttendance for tenant-aware logic
            }
        }

        console.log('Checking password modal:', { data_user: data?.data?.user, is_default_password: data?.data?.user?.is_default_password });
        if (data && data.success && data.data && data.data.user && data.data.user.is_default_password) {
            console.log('Showing password change modal now');
            const modal = document.getElementById('changePasswordModal');
            console.log('Modal element:', modal);
            if (modal) {
                modal.style.display = 'flex';
                modal.classList.add('show');
                console.log('Modal classes after:', modal.className);
            } else {
                console.error('Modal not found');
            }
        } else {
            console.log('Not showing modal - conditions not met');
        }

    } catch (error) {
        console.error('Summary load error:', error);
    }
}





async function loadRecentAttendance() {
    console.log('Loading recent attendance');
    if (window.isLocationValid === undefined) window.isLocationValid = false;
    try {
        const response = await fetch('/api/attendance-history', {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        console.log('Attendance history response status:', response.status);

        const recentDiv = document.getElementById('recentAttendance');
        const statusBox = document.getElementById('lastStatus');
        const timeBox = document.getElementById('lastTime');
        const totalBox = document.getElementById('totalAttendance');
        const checkInBtn = document.getElementById('checkInBtn');
        const checkOutBtn = document.getElementById('checkOutBtn');
        const locationInfo = document.getElementById('locationInfo');

        if (response.ok) {
            const data = await response.json();
            console.log('Attendance history data:', data);

            const activeTenantId = window.currentNearestTenantId || window.userAssignments?.[0]?.tenant_id;
            const todayWITA = new Date();
            const witaDateStr = todayWITA.getFullYear() + '-' + String(todayWITA.getMonth() + 1).padStart(2, '0') + '-' + String(todayWITA.getDate()).padStart(2, '0');

            if (data.success && data.data.length > 0) {
                const groups = {};
                const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agt', 'Sep', 'Okt', 'Nov', 'Des'];

                data.data.forEach(attendance => {
                    const [datePart] = (attendance.waktu_scan || '').split(' ');
                    const [y, m] = datePart ? datePart.split('-') : ['unknown', 'unknown'];
                    const groupKey = y && m ? `${y}-${m}` : 'unknown';
                    if (!groups[groupKey]) groups[groupKey] = [];
                    groups[groupKey].push(attendance);
                });

                let html = '';
                Object.keys(groups).forEach(groupKey => {
                    if (groupKey === 'unknown') return;
                    const [y, m] = groupKey.split('-');
                    html += `<div class="attendance-month-group" style="margin-bottom:0.75rem;"><h4 style="font-size:0.9rem;font-weight:700;color:#0f172a;margin:0 0 0.5rem 0;">${monthNames[parseInt(m, 10) - 1] || m} ${y}</h4>`;
                    groups[groupKey].forEach(attendance => {
                        const datePart = attendance.waktu_scan?.split(' ')[0] || '';
                        const timePart = attendance.waktu_scan?.split(' ')[1] || '';
                        const dd = datePart.split('-')[2];
                        const shortDate = dd ? `${parseInt(dd)} ${monthNames[parseInt(datePart.split('-')[1]) - 1]}` : '';
                        const timeStr = timePart ? timePart.slice(0, 5) : '';
                        const jenisText = attendance.jenis === 'masuk' ? 'Masuk' : 'Pulang';
                        const statusText = attendance.status === 'tepat_waktu' ? 'Tepat Waktu' : 'Terlambat';
                        html += `<div class="recent-attendance-item" style="padding:0.6rem 0.5rem;border-bottom:1px solid #f1f5f9;display:flex;justify-content:space-between;align-items:flex-start;gap:0.5rem;"><div style="flex:1;"><div style="display:flex;align-items:center;gap:0.5rem;"><span style="font-weight:700;color:#0f172a">${shortDate}</span><span style="color:#94a3b8">|</span><span style="font-weight:600;color:${attendance.jenis === 'masuk' ? '#16a34a' : '#dc2626'}">${jenisText}</span></div><div style="font-size:0.78rem;color:#6b7280;margin-top:0.25rem">${timeStr} • ${statusText}</div></div></div>`;
                    });
                    html += '</div>';
                });
                recentDiv.innerHTML = html;

                const wrapperEl = document.getElementById('historyWrapper');
                if (wrapperEl) { wrapperEl.style.maxHeight = '210px'; wrapperEl.style.overflowY = 'auto'; }
                const toggleBtn = document.getElementById('toggleHistoryBtn');
                if (toggleBtn) toggleBtn.style.display = 'none';
                const fadeEl = document.getElementById('historyFade');
                if (fadeEl) fadeEl.style.display = 'none';

                if (totalBox) totalBox.innerText = data.data.length;

const todaysLogs = data.data.filter(log => log.waktu_scan?.split(' ')[0] === witaDateStr && log.tenant_id === activeTenantId);
                const hasMasukToday = todaysLogs.some(log => log.jenis === 'masuk');
                const hasPulangToday = todaysLogs.some(log => log.jenis === 'pulang');
                const logTerbaru = todaysLogs.length > 0 ? todaysLogs[0] : { jenis: null };
                
                window.hasCheckedInToday = hasMasukToday && !hasPulangToday;
                window.hasCheckedOutToday = hasMasukToday && hasPulangToday; // Sudah absen masuk + pulang
                if (timeBox) timeBox.innerText = logTerbaru.waktu_scan?.split(' ')[1]?.slice(0, 5) || '';

                if (statusBox) {
                    if (hasPulangToday) {
                        statusBox.innerText = 'Sudah Pulang';
                        statusBox.style.setProperty('background', '#eff6ff', 'important');
                        statusBox.style.setProperty('color', '#1e40af', 'important');
                    } else if (hasMasukToday) {
                        statusBox.innerText = 'Sudah Masuk';
                        statusBox.style.setProperty('background', '#e2fbe8', 'important');
                        statusBox.style.setProperty('color', '#15803d', 'important');
                    } else {
                        statusBox.innerText = 'Belum absen';
                        statusBox.style.setProperty('background', '#fef3c7', 'important');
statusBox.style.setProperty('color', '#92400e', 'important');
                    }
                }
            } else if (data.data.length === 0) {
                recentDiv.innerHTML = '<p class="text-center text-gray-500">Belum ada riwayat absensi</p>';
                if (statusBox) { statusBox.innerText = 'Belum absen'; statusBox.style.setProperty('background', '#fef3c7', 'important'); statusBox.style.setProperty('color', '#92400e', 'important'); }
                if (timeBox) timeBox.innerText = '-';
                if (totalBox) totalBox.innerText = '0';
                if (checkInBtn) checkInBtn.style.display = 'inline-block';
                if (checkOutBtn) { checkOutBtn.style.display = 'none'; }
                window.hasCheckedInToday = false;
            }
        } else {
            recentDiv.innerHTML = '<p class="text-center text-red-500">Gagal memuat data</p>';
        }
    } catch (error) {
        console.error('Recent attendance load error:', error);
        document.getElementById('recentAttendance').innerHTML = '<p class="text-center text-red-500">Error loading data</p>';
    }
    updateDashboardRuleStatus();
}

function toggleHistoryLayout() {
    const wrapper = document.getElementById('historyWrapper');
    const btn = document.getElementById('toggleHistoryBtn');
    const icon = document.getElementById('toggleHistoryIcon');

    if (wrapper.style.maxHeight === 'none' || wrapper.style.maxHeight === '') {
        wrapper.style.maxHeight = '200px';
        btn.querySelector('span').textContent = 'Lihat Selengkapnya';
        icon.className = 'fas fa-chevron-down';
    } else {
        wrapper.style.maxHeight = 'none';
        btn.querySelector('span').textContent = 'Sembunyikan';
        icon.className = 'fas fa-chevron-up';
    }
}

function logout() {
    console.log('Logout called');
    if (confirm('Apakah Anda yakin ingin logout?')) {
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        window.location.replace('login.html');
    }
}

function hardRefresh() {
    console.log('Hard refresh triggered');
    window.location.reload(true);
}

function closeChangePasswordModal() {
    const modal = document.getElementById('changePasswordModal');
    if (modal) {
        modal.style.display = 'none';
        modal.classList.remove('show');
    }
    document.getElementById('oldPassword').value = '';
    document.getElementById('newPassword').value = '';
    document.getElementById('confirmPassword').value = '';
}

let currentDinasJenis = null;
let currentDinasUnit = null;

function showDinasLuarModal(jenis, dinasCheck) {
    currentDinasJenis = jenis;
    currentDinasUnit = dinasCheck.unit;
    document.getElementById('dinasUnitName').textContent = dinasCheck.unit.nama_sekolah;
    document.getElementById('dinasLuarModal').classList.add('show');
}

function closeDinasLuarModal() {
    document.getElementById('dinasLuarModal').classList.remove('show');
    document.getElementById('kegiatanDinas').value = '';
    document.getElementById('selfieInput').value = '';
    currentDinasJenis = null;
    currentDinasUnit = null;
}

async function submitDinasLuar() {
    const kegiatan = document.getElementById('kegiatanDinas').value.trim();
    if (!kegiatan) {
        Swal.fire('Error', 'Harap isi kegiatan yang dilakukan', 'error');
        return;
    }

    const metode = 'dashboard';
    const checkInBtn = document.getElementById('checkInBtn');
    const checkOutBtn = document.getElementById('checkOutBtn');

    checkInBtn.disabled = true;
    checkOutBtn.disabled = true;

    const originalText = currentDinasJenis === 'masuk' ? checkInBtn.innerHTML : checkOutBtn.innerHTML;
    const processingBtn = currentDinasJenis === 'masuk' ? checkInBtn : checkOutBtn;
    processingBtn.innerHTML = '<i class="fas fa-spinner spinner" style="margin-right: 0.5rem;"></i>Menyimpan...';

    try {
        const formData = new FormData();
        formData.append('jenis', currentDinasJenis);
        formData.append('metode', metode);
        formData.append('latitude', currentLocation.latitude);
        formData.append('longitude', currentLocation.longitude);
        formData.append('dinas_luar', 'true');
        formData.append('kegiatan_dinas', kegiatan);
        formData.append('waktu_absen', new Date().toISOString());

        const selfieInput = document.getElementById('selfieInput');
        if (selfieInput.files[0]) {
            formData.append('selfie', selfieInput.files[0]);
        }

        const response = await fetch('/api/attendance', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${token}`
            },
            body: formData
        });

        const result = await response.json();

        if (result.success) {
            showAttendanceResult(true, result.message + ' (Dinas Luar)', result.data);
            loadTodaySummary();
            closeDinasLuarModal();
        } else {
            showAttendanceResult(false, result.message);
        }
    } catch (error) {
        console.error('Dinas luar error:', error);
        showAttendanceResult(false, 'Terjadi kesalahan saat mengirim absensi dinas luar');
    } finally {
        checkInBtn.disabled = false;
        checkOutBtn.disabled = false;
        processingBtn.innerHTML = originalText;
    }
}

async function changePassword() {
    const oldPassword = document.getElementById('oldPassword').value;
    const newPassword = document.getElementById('newPassword').value;
    const confirmPassword = document.getElementById('confirmPassword').value;

    if (!oldPassword || !newPassword || !confirmPassword) {
        Swal.fire('Error', 'Semua field harus diisi', 'error');
        return;
    }

    if (newPassword !== confirmPassword) {
        Swal.fire('Error', 'Password baru dan konfirmasi tidak cocok', 'error');
        return;
    }

    if (newPassword.length < 8) {
        Swal.fire('Error', 'Password baru minimal 8 karakter', 'error');
        return;
    }

    // Check password strength
    if (!/(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/.test(newPassword)) {
        Swal.fire('Error', 'Password harus mengandung huruf besar, huruf kecil, dan angka', 'error');
        return;
    }

    try {
        const response = await fetch('/api/change-password', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify({
                oldPassword: oldPassword,
                newPassword: newPassword,
                confirmPassword: confirmPassword
            })
        });

        const result = await response.json();
        if (result.success) {
            Swal.fire('Berhasil', 'Password berhasil diubah', 'success');
            closeChangePasswordModal();
        } else {
            Swal.fire('Error', result.message || result.error || 'Gagal mengubah password', 'error');
        }
    } catch (error) {
        console.error('Change password error:', error);
        Swal.fire('Error', error.message || 'Terjadi kesalahan', 'error');
    }
}

// Profile photo functions
function changeProfilePhoto() {
    // Create file input dynamically
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = function (e) {
        const file = e.target.files[0];
        if (file) {
            uploadProfilePhoto(file);
        }
    };
    input.click();
}

async function uploadProfilePhoto(file) {
    const formData = new FormData();
    formData.append('photo', file);

    try {
        const response = await fetch('/api/upload-profile-photo', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${token}`
            },
            body: formData
        });

        const result = await response.json();
        if (result.success) {
            // Update photo immediately
            document.getElementById('userPhoto').src = result.photoUrl;
            showAvatarFallback(false);
            Swal.fire('Berhasil', 'Foto profil berhasil diperbarui', 'success');
        } else {
            Swal.fire('Error', result.message, 'error');
        }
    } catch (error) {
        console.error('Upload error:', error);
        Swal.fire('Error', 'Gagal mengupload foto', 'error');
    }
}

// Initialize on load
initializeDashboard();

// Initialize Dashboard
async function initializeDashboard() {
     console.log('Initializing dashboard');
     await setTeacherInfo();  // Wait for teacher info to load assignments
     requestLocationPermission();
     loadTodaySummary();
     loadLeaveStatus();
     checkActiveLeave();
     updateConnectionStatus();
     checkAndShowAllUnitsSummary(); // Check and load all units summary for ketua/admin (after assignments loaded)
      if (canApproveIzin(window.userAssignments || [])) {
        openApprovalIzinModal();
      }
      // loadAttendanceRules() dan loadRecentAttendance() dipanggil dari requestLocationPermission setelah lokasi didapatkan
      initQuranWidget(); // Initialize Quran widget

window.attendanceInterval = setInterval(function () {
          checkActiveLeave(); // Cek izin setiap 30 detik
      }, 30000);

     window.addEventListener('online', syncOfflineAttendance);
window.addEventListener('offline', showOfflineMessage);
 }

// Check if user has ketua/admin role at YPWILUTIM and show all units summary
function checkAndShowAllUnitsSummary() {
    const assignments = window.userAssignments || [];
    console.log('[DEBUG] checkAndShowAllUnitsSummary - assignments:', assignments);
    
    const hasKetuaOrAdminAtYpwilutim = assignments.some(a => {
        const jabatan = (a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, '');
        console.log('[DEBUG] Checking role:', a.tenant_id, jabatan);
        return a.tenant_id === 'YPWILUTIM' && (jabatan.includes('ketua') || jabatan.includes('admin') || jabatan.includes('kepala') || jabatan.includes('pimpinan') || jabatan.includes('kepalasekolah'));
    });
    
    console.log('[DEBUG] hasKetuaOrAdminAtYpwilutim:', hasKetuaOrAdminAtYpwilutim);
    
    if (hasKetuaOrAdminAtYpwilutim) {
        loadAllUnitsSummary();
    }
}

// Load attendance summary for all units
async function loadAllUnitsSummary(dateFilter = null) {
    const widget = document.getElementById('allUnitsSummaryWidget');
    const tbody = document.getElementById('allUnitsSummaryBody');
    const periodEl = document.getElementById('allUnitsPeriod');
    const dateInput = document.getElementById('allUnitsDateFilter');

    if (!widget) return;

    widget.style.display = 'block';

    // Set default date to today if no filter
    const targetDate = dateFilter || new Date().toISOString().split('T')[0];
    if (dateInput) dateInput.value = targetDate;

    try {
        const response = await fetch(`/api/summary/all-units?date=${targetDate}`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });

        if (response.ok) {
            const result = await response.json();
            if (result.success && result.data) {
                periodEl.textContent = `Periode: ${result.date || targetDate}`;

                if (result.data.length === 0) {
                    tbody.innerHTML = '<tr><td colspan="6" style="padding: 1rem; text-align: center; color: #94a3b8;">Tidak ada data unit</td></tr>';
                } else {
                    tbody.innerHTML = result.data.map(item => `
                        <tr style="border-bottom: 1px solid #f1f5f9; cursor: pointer;" onclick="showTeachersModal('${item.tenant_id}', 'hadir', '${targetDate}')">
                            <td style="padding: 0.5rem; font-weight: 500; color: #0f172a;">${item.nama_sekolah || item.tenant_id}</td>
                            <td style="padding: 0.5rem; text-align: center; color: #475569;">${item.total_guru || 0}</td>
                            <td style="padding: 0.5rem; text-align: center; color: #15803d; font-weight: 600; cursor: pointer;" onclick="event.stopPropagation(); showTeachersModal('${item.tenant_id}', 'hadir', '${targetDate}')">${item.hadir || 0}</td>
                            <td style="padding: 0.5rem; text-align: center; color: #d97706; font-weight: 600; cursor: pointer;" onclick="event.stopPropagation(); showTeachersModal('${item.tenant_id}', 'terlambat', '${targetDate}')">${item.terlambat || 0}</td>
                            <td style="padding: 0.5rem; text-align: center; color: #2563eb; font-weight: 600; cursor: pointer;" onclick="event.stopPropagation(); showTeachersModal('${item.tenant_id}', 'izin', '${targetDate}')">${item.izin || 0}</td>
                            <td style="padding: 0.5rem; text-align: center; color: #dc2626; font-weight: 600; cursor: pointer;" onclick="event.stopPropagation(); showTeachersModal('${item.tenant_id}', 'alpha', '${targetDate}')">${item.alpha || 0}</td>
                        </tr>
                    `).join('');
                }
            } else if (result.message) {
                tbody.innerHTML = `<tr><td colspan="6" style="padding: 1rem; text-align: center; color: #dc2626;">${result.message}</td></tr>`;
            }
        } else {
            const errorText = await response.text().catch(() => 'Unknown error');
            tbody.innerHTML = `<tr><td colspan="6" style="padding: 1rem; text-align: center; color: #dc2626;">Error: ${response.status} - ${errorText}</td></tr>`;
        }
    } catch (error) {
        console.error('All units summary error:', error);
        tbody.innerHTML = '<tr><td colspan="6" style="padding: 1rem; text-align: center; color: #dc2626;">Error memuat data</td></tr>';
    }
}

function refreshAllUnitsSummaryWithDate() {
    const dateInput = document.getElementById('allUnitsDateFilter');
    if (dateInput) loadAllUnitsSummary(dateInput.value);
}

// Modal untuk menampilkan daftar guru
let teachersModal, currentTenantId, currentStatus;
function showTeachersModal(tenantId, status, dateFilter = null) {
    currentTenantId = tenantId;
    currentStatus = status;
    const selectedDate = dateFilter || (document.getElementById('allUnitsDateFilter')?.value) || new Date().toISOString().split('T')[0];

    if (!teachersModal || !document.contains(teachersModal)) {
        teachersModal = document.createElement('div');
        teachersModal.className = 'modal-overlay';
        teachersModal.style.cssText = 'display:flex;position:fixed;inset:0;background:rgba(15,23,42,0.6);backdrop-filter:blur(4px);z-index:1000;align-items:center;justify-content:center;padding:1rem;';
        teachersModal.innerHTML = `
            <div style="background:white;border-radius:1rem;max-width:500px;width:100%;max-height:80vh;display:flex;flex-direction:column;">
                <div style="padding:1rem;border-bottom:1px solid #e2e8f0;">
                    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:0.5rem;">
                        <h3 id="teachersModalTitle" style="margin:0;font-size:1.1rem;font-weight:600;"></h3>
                        <button onclick="closeTeachersModal()" style="background:none;border:none;color:#64748b;cursor:pointer;font-size:1.25rem;">&times;</button>
                    </div>
                    <input type="date" id="teachersDateFilter" onchange="loadTeachersForDate()" style="width:100%;padding:0.5rem;border:1px solid #cbd5e1;border-radius:0.5rem;font-size:0.9rem;">
                </div>
                <div id="teachersModalBody" style="padding:1rem;overflow-y:auto;flex:1;"></div>
            </div>
        `;
        document.body.appendChild(teachersModal);
    } else {
        teachersModal.style.display = 'flex';
    }

    document.getElementById('teachersDateFilter').value = selectedDate;

    const statusLabels = { hadir: 'Hadir', terlambat: 'Terlambat', izin: 'Izin', alpha: 'Tidak Absen' };
    document.getElementById('teachersModalTitle').textContent = `Daftar Guru - ${statusLabels[status] || status}`;
    loadTeachersForDate(selectedDate);
}

async function loadTeachersForDate(date = null) {
    const dateToUse = date || document.getElementById('teachersDateFilter')?.value || new Date().toISOString().split('T')[0];
    const modalBody = document.getElementById('teachersModalBody');
    modalBody.innerHTML = '<div style="padding:1rem;text-align:center;color:#94a3b8;"><i class="fas fa-spinner fa-spin"></i> Memuat...</div>';

    try {
        const response = await fetch(`/api/summary/unit-teachers?tenant_id=${currentTenantId}&status=${currentStatus}&date=${dateToUse}`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        const data = await response.json();

        if (data.success && data.data.length > 0) {
            const isAlpha = currentStatus === 'alpha';
            const headerBtn = isAlpha ? `
                <button onclick="sendBulkMessage('${dateToUse}')" style="background:#2563eb;color:white;border:none;padding:0.4rem 0.8rem;border-radius:0.5rem;font-size:0.8rem;cursor:pointer;">
                    <i class="fas fa-paper-plane"></i> Kirim Massal
                </button>
            ` : '';
            
            const teachersList = data.data.map(t => `
                <div style="padding:0.5rem 0;border-bottom:1px solid #f1f5f9;display:flex;align-items:center;justify-content:space-between;">
                    <div>
                        <div style="font-weight:600;color:#0f172a;">${t.nama}</div>
                        <div style="font-size:0.8rem;color:#64748b;">NIP: ${t.nip || '-'} | Waktu: ${t.waktu_scan ? new Date(t.waktu_scan).toLocaleTimeString('id-ID') : 'Belum absen'}</div>
                    </div>
                    ${isAlpha ? `<button onclick="sendMessageToTeacher('${t.nama}')" style="background:#ef4444;color:white;border:none;padding:0.3rem 0.6rem;border-radius:0.4rem;font-size:0.75rem;cursor:pointer;"><i class="fas fa-paper-plane"></i></button>` : ''}
                </div>
            `).join('');
            
            modalBody.innerHTML = `
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:0.5rem;padding-bottom:0.5rem;border-bottom:1px solid #e2e8f0;">
                    <div style="font-weight:600;color:#0f172a;">
                        <i class="fas fa-exclamation-triangle" style="color:#dc2626;margin-right:0.5rem;"></i>Guru Belum Absen
                    </div>
                    ${headerBtn}
                </div>
                ${teachersList}
            `;
        } else {
            modalBody.innerHTML = '<div style="padding:2rem;text-align:center;color:#94a3b8;">Tidak ada guru dalam kategori ini</div>';
        }
    } catch (err) {
        console.error('Teachers modal error:', err);
        modalBody.innerHTML = '<div style="padding:2rem;text-align:center;color:#dc2626;">Error memuat data</div>';
    }
}

async function sendBulkMessage(date) {
    const teacherNames = [];
    const items = document.querySelectorAll('#teachersModalBody > div > div > div:first-child');
    items.forEach(d => teacherNames.push(d.textContent));

    const { value: message } = await Swal.fire({
        title: 'Kirim Pesan Massal',
        html: `<textarea id="bulkMessage" class="swal2-textarea" placeholder="Tulis pesan tegur..." style="width:100%;min-height:100px;"></textarea>`,
        showCancelButton: true,
        confirmButtonText: 'Kirim ke Semua',
        cancelButtonText: 'Batal',
        preConfirm: () => document.getElementById('bulkMessage').value
    });

    if (!message) return;

    const sendPromises = teacherNames.map(name =>
        fetch('/api/chat/conversations', {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ targetName: name, targetUserType: 'guru' })
        }).then(r => r.json()).then(c => {
            if (c.success) {
                return fetch(`/api/chat/conversations/${c.conversationId}/messages`, {
                    method: 'POST',
                    headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
                    body: JSON.stringify({ message: `[TEGUR] ${message}` })
                });
            }
        })
    );

    await Promise.all(sendPromises);
    Swal.fire('Berhasil', `Pesan terkirim ke ${teacherNames.length} guru`, 'success');
}

async function sendMessageToTeacher(teacherName) {
    const { value: message } = await Swal.fire({
        title: `Kirim Tegur ke ${teacherName}`,
        html: `<textarea id="teacherMessage" class="swal2-textarea" placeholder="Tulis pesan..." style="width:100%;min-height:100px;"></textarea>`,
        showCancelButton: true,
        confirmButtonText: 'Kirim',
        cancelButtonText: 'Batal',
        preConfirm: () => document.getElementById('teacherMessage').value
    });

    if (!message) return;

    try {
        const conv = await fetch('/api/chat/conversations', {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ targetName: teacherName, targetUserType: 'guru' })
        }).then(r => r.json());

        if (conv.success) {
            await fetch(`/api/chat/conversations/${conv.conversationId}/messages`, {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({ message: `[TEGUR] ${message}` })
            });
            Swal.fire('Berhasil', 'Pesan terkirim', 'success');
        }
    } catch (err) {
        Swal.fire('Gagal', 'Tidak dapat mengirim pesan', 'error');
    }
}

function closeTeachersModal() {
    if (teachersModal) teachersModal.style.display = 'none';
}

// Setup global error handler for user photo (fallback if script loads before DOM)
window.showFallbackAvatar = function(img) { 
    const fallback = document.getElementById('avatarFallback'); 
    if (fallback) fallback.classList.add('show'); 
    const userPhoto = document.getElementById('userPhoto');
    if (userPhoto) userPhoto.style.display = 'none';
};
window.showUserPhoto = function() { 
    const fallback = document.getElementById('avatarFallback'); 
    if (fallback) fallback.classList.remove('show'); 
    const userPhoto = document.getElementById('userPhoto');
    if (userPhoto) userPhoto.style.display = 'block';
};

// ========================================================
// PWA INSTALL PROMPT
// ========================================================
let deferredPrompt;
const installBanner = document.createElement('div');
installBanner.id = 'pwa-install-banner';
installBanner.style.cssText = `
      position: fixed; bottom: 0; left: 0; right: 0;
      background: linear-gradient(135deg, #2563eb, #1d4ed8);
      color: white; padding: 1rem; text-align: center;
      display: none; z-index: 9999; flex-direction: column;
      gap: 0.5rem; box-shadow: 0 -2px 10px rgba(0,0,0,0.1);
    `;
installBanner.innerHTML = `
      <div style="font-weight: 600; margin-bottom: 0.25rem;">
        <i class="fas fa-download"></i> Install Aplikasi Dashboard
      </div>
      <div style="font-size: 0.85rem; opacity: 0.9;">Akses lebih cepat & bisa offline</div>
      <div style="display: flex; gap: 0.5rem; justify-content: center; margin-top: 0.5rem;">
        <button id="install-btn" style="background: white; color: #2563eb; border: none; padding: 0.5rem 1rem; border-radius: 0.25rem; font-weight: 600; cursor: pointer;">Install</button>
        <button id="dismiss-btn" style="background: transparent; color: white; border: 1px solid white; padding: 0.5rem 1rem; border-radius: 0.25rem; font-weight: 600; cursor: pointer;">Nanti</button>
      </div>
    `;
document.body.appendChild(installBanner);

window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    installBanner.style.display = 'flex';
});

document.getElementById('install-btn')?.addEventListener('click', async () => {
    if (deferredPrompt) {
        deferredPrompt.prompt();
        const { outcome } = await deferredPrompt.userChoice;
        if (outcome === 'accepted') {
            console.log('PWA installed');
        }
        deferredPrompt = null;
        installBanner.style.display = 'none';
    }
});

document.getElementById('dismiss-btn')?.addEventListener('click', () => {
    installBanner.style.display = 'none';
});

// Register service worker for PWA
if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/scanner-sw.js')
        .then(reg => console.log('[SW] Dashboard registered:', reg.scope))
        .catch(err => console.log('[SW] Dashboard registration failed:', err));
}

// Navigate to admin unit
window.goToAdminUnit = function (select) {
    if (select.value) {
        window.location.href = 'school-admin.html?tenant=' + select.value;
    }
}

// Variabel scope lokal
let currentAdminUnits = [];
let selectedAdminUnitId = null;

// Setup bendahara/treasurer nav button
function setupTreasurerNav() {
    const mobileNav = document.getElementById('mobileTreasurerNav');
    const desktopBtn = document.getElementById('desktopTreasurerBtn');
    const mobileAdminNav = document.getElementById('mobileAdminNav');

    const assignments = window.userAssignments || [];
    const hasBendahara = assignments.some(a => {
        const jabatan = (a.jabatan_di_unit || '').toLowerCase().replace(/\s/g, '');
        return jabatan === 'bendahara';
    });

    const hasAdminRoles = userHasAdminRole(assignments);

    if (hasBendahara) {
        const isYPWILUTIM = assignments.some(a => a.tenant_id === 'YPWILUTIM');
        const targetPage = isYPWILUTIM ? 'bendahara-dashboard.html' : 'bendahara-sekolah.html';
        if (mobileNav) {
            mobileNav.style.display = 'block';
            mobileNav.onclick = () => { window.location.href = targetPage; };
        }
        if (desktopBtn) {
            desktopBtn.style.display = 'block';
            desktopBtn.onclick = () => { window.location.href = targetPage; };
        }
    }

    if (hasAdminRoles) {
        if (mobileAdminNav) {
            mobileAdminNav.style.display = 'block';
            mobileAdminNav.onclick = () => { showAdminUnitModal(assignments); };
        }
    }

    const normJab = (v) => (v || '').toLowerCase().replace(/[\s_]+/g, '');
    const hasSdmRole = assignments.some(a => {
        const jabatan = normJab(a.jabatan_di_unit);
        return jabatan === 'sdmpusat' || jabatan === 'sdmsekolah' || jabatan === 'sdm';
    });
    const isLeader = assignments.some(a => {
        const jabatan = normJab(a.jabatan_di_unit);
        return jabatan === 'kepalasekolah' || jabatan === 'pimpinan' || jabatan === 'ketua';
    });
    const desktopSdmBtn = document.getElementById('desktopSdmBtn');
    const mobileSdmNav = document.getElementById('mobileSdmNav');
    if (hasSdmRole || isLeader) {
        const sdmTarget = hasSdmRole ? 'sdm-dashboard-v2.html' : 'kpi-evaluation.html';
        if (desktopSdmBtn) {
            desktopSdmBtn.style.display = 'block';
            desktopSdmBtn.onclick = () => { window.location.href = sdmTarget; };
        }
        if (mobileSdmNav) {
            mobileSdmNav.style.display = 'block';
            mobileSdmNav.onclick = () => { window.location.href = sdmTarget; };
        }
    }

    if (canApproveIzin(assignments)) {
        let mobileApproval = document.getElementById('mobileApprovalNav');
        if (!mobileApproval) {
            mobileApproval = document.createElement('div');
            mobileApproval.id = 'mobileApprovalNav';
            mobileApproval.style.cssText = 'text-align: center; color: #7c3aed; cursor: pointer;';
            mobileApproval.innerHTML = '<i class="fas fa-user-check" style="font-size: 1.3rem; display: block; margin-bottom: 2px;"></i><span style="font-size: 0.65rem; font-weight: 600;">Approval</span>';
            const bottomNav = document.querySelector('.mobile-bottom-nav');
            if (bottomNav) bottomNav.appendChild(mobileApproval);
        }
        mobileApproval.onclick = () => { openApprovalIzinModal(); };
    }
}

// Menampilkan Modal
let storedAdminUnits = [];

function showAdminUnitModal(units) {
    const listEl = document.getElementById('adminUnitList');
    const modal = document.getElementById('adminUnitModal');
    const confirmBtn = document.getElementById('confirmAdminUnitBtn');

    if (!listEl || !modal) return;

    const adminRoles = ['admin', 'operator', 'media', 'tu', 'tatausaha'];
    const filteredUnits = units.filter(u => {
        const jabatan = (u.jabatan_di_unit || '').toLowerCase().replace(/\s/g, '');
        return adminRoles.some(role => jabatan.includes(role));
    });

    currentAdminUnits = filteredUnits;
    selectedAdminUnitId = null;

    listEl.innerHTML = filteredUnits.map((unit) => `
    <label class="unit-option">
        <div class="unit-icon">
            <i class="fas fa-school text-blue-600 text-lg"></i>
        </div>
        
        <div class="flex-1 min-w-0 mr-3">
            <div class="font-bold text-slate-800 truncate text-[15px]">
                ${unit.nama_sekolah || unit.tenant_id}
            </div>
            <div class="text-xs text-slate-500 font-medium mt-0.5 truncate flex items-center gap-1.5">
                <span class="bg-slate-100 px-1.5 py-0.5 rounded text-[10px] uppercase font-bold">
                    ${unit.tenant_id}
                </span>
                <span>•</span>
                <span>${unit.jabatan_di_unit || 'Admin'}</span>
            </div>
        </div>

        <input type="radio" 
               name="adminUnit" 
               value="${unit.tenant_id}" 
               onchange="handleUnitSelection('${unit.tenant_id}', this)" 
               class="unit-radio">
    </label>
`).join('');

    modal.style.display = 'flex';
    confirmBtn.disabled = true;
    confirmBtn.classList.add('btn-disabled');
}

// Menangani pemilihan unit
function handleUnitSelection(tenantId, radioEl) {
    selectedAdminUnitId = tenantId;

    // Reset visual
    document.querySelectorAll('.unit-option').forEach(el => el.classList.remove('unit-option-selected'));
    radioEl.closest('.unit-option').classList.add('unit-option-selected');

    // Aktifkan tombol
    const confirmBtn = document.getElementById('confirmAdminUnitBtn');
    confirmBtn.disabled = false;
    confirmBtn.classList.remove('btn-disabled');
}

// Menutup modal
function closeAdminUnitModal() {
    document.getElementById('adminUnitModal').style.display = 'none';
}

// Aksi konfirmasi
function confirmAdminUnit() {
    if (selectedAdminUnitId) {
        window.location.href = `school-admin.html?tenant=${selectedAdminUnitId}`;
    }
}

// Inisialisasi
document.addEventListener('DOMContentLoaded', () => {
    setTimeout(setupTreasurerNav, 2000);
    // Check SPMB panitia status for button visibility
    checkSpmbPanitia();
});

// Permission Modal functions
function showPermissionModal() {
    document.getElementById('permissionModal').style.display = 'flex';
}

function closePermissionModal() {
    document.getElementById('permissionModal').style.display = 'none';
    document.getElementById('permissionType').value = '';
    document.getElementById('permissionStartDate').value = '';
    document.getElementById('permissionEndDate').value = '';
    document.getElementById('permissionKeterangan').value = '';
}

async function submitPermission() {
    const permissionType = document.getElementById('permissionType').value;
    const startDate = document.getElementById('permissionStartDate').value;
    const endDate = document.getElementById('permissionEndDate').value;
    const keterangan = document.getElementById('permissionKeterangan').value.trim();
    const submitBtn = document.getElementById('submitPermissionBtn');

    if (!permissionType) {
        Swal.fire('Error', 'Pilih jenis izin terlebih dahulu', 'error');
        return;
    }

    if (!keterangan) {
        Swal.fire('Error', 'Keterangan wajib diisi', 'error');
        return;
    }

    const originalText = submitBtn.innerHTML;
    submitBtn.disabled = true;
    submitBtn.innerHTML = '<i class="fas fa-spinner spinner" style="margin-right: 0.5rem;"></i>Menyimpan...';

    try {
        const response = await fetch('/api/leave-request', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': 'Bearer ' + (window.token || localStorage.getItem('token'))
            },
            body: JSON.stringify({
                jenis: permissionType,
                keterangan: keterangan,
                tanggal_mulai: startDate,
                tanggal_selesai: endDate || startDate,
                tenant_id: (window.userAssignments || []).map(a => a.tenant_id).filter(Boolean)
            })
        });

        const result = await response.json();

        if (result.success) {
            Swal.fire({ title: 'Berhasil', text: 'Pengajuan izin berhasil dikirim (status: pending)', icon: 'success', confirmButtonColor: '#066e3a' });
            closePermissionModal();
            loadTodaySummary();
        } else {
            Swal.fire({ title: 'Gagal', text: result.message, icon: 'error', confirmButtonColor: '#dc2626' });
        }
    } catch (error) {
        console.error('Permission submit error:', error);
        Swal.fire({ title: 'Error', text: 'Terjadi kesalahan jaringan', icon: 'error', confirmButtonColor: '#dc2626' });
    } finally {
        submitBtn.disabled = false;
        submitBtn.innerHTML = originalText;
    }
}// ============================================================
// Edit Profile Modal Functions
// ============================================================

// Open edit profile modal and load teacher data
function openEditProfileModal() {
    const modal = document.getElementById('editProfileModal');
    if (modal) {
        modal.style.display = 'flex';
        loadEditProfileData();
    }
}

function openCompleteProfile() {
    const teacherId = document.getElementById('editTeacherId').value;
    if (teacherId) {
        window.location.href = 'complete-profile.html?teacher_id=' + teacherId;
    }
}

// Close edit profile modal
function closeEditProfileModal() {
    const modal = document.getElementById('editProfileModal');
    if (modal) {
        modal.style.display = 'none';
        const preview = document.getElementById('editPhotoPreview');
        if (preview) {
            preview.src = '';
            preview.style.display = 'none';
        }
        const photoInput = document.getElementById('editPhotoInput');
        if (photoInput) photoInput.value = '';
    }
}

function handleEditPhotoClick() {
    const photoInput = document.getElementById('editPhotoInput');
    if (photoInput) photoInput.click();
}

document.addEventListener('DOMContentLoaded', function() {
    const editPhotoInput = document.getElementById('editPhotoInput');
    if (editPhotoInput) {
        editPhotoInput.addEventListener('change', function(e) {
            const file = e.target.files[0];
            if (file) {
                const reader = new FileReader();
                reader.onload = function(event) {
                    const preview = document.getElementById('editPhotoPreview');
                    if (preview) {
                        preview.src = event.target.result;
                        preview.style.display = 'block';
                    }
                };
                reader.readAsDataURL(file);
            }
        });
    }
});

async function loadEditProfileData() {
    try {
        const teacherInfo = await fetch('/api/teacher/info', {
            headers: { 'Authorization': 'Bearer ' + (window.token || localStorage.getItem('token')) }
        }).then(r => r.json());

        if (teacherInfo.success && teacherInfo.teacher) {
            const teacher = teacherInfo.teacher;
            document.getElementById('editTeacherId').value = teacher.id || '';
            const sv = (id, val) => {
                const el = document.getElementById(id);
                if (el && val != null) el.textContent = val;
            };
            const setText = (id, val, map) => {
                const el = document.getElementById(id);
                if (el) el.textContent = map ? (map[val] || val) : val;
            };
            sv('editNama', teacher.nama);
            sv('editNik', teacher.nik);
            sv('editNip', teacher.nip);
            sv('editEmail', teacher.email);
            sv('editTempatLahir', teacher.tempat_lahir);
            sv('editTanggalLahir', teacher.tanggal_lahir);
            setText('editJenisKelaminText', teacher.jenis_kelamin, { L: 'Laki-laki', P: 'Perempuan' });
            sv('editAlamat', teacher.alamat);
            sv('editNoWa', teacher.no_wa);
            setText('editStatusKepegawaianText', teacher.status_kepegawaian, { PTY: 'PTY', PKY: 'PKY', Honor: 'Honor' });
            setText('editStatusAktifText', teacher.status_aktif, { 1: 'Aktif', 0: 'Tidak Aktif' });
            sv('editTmt', teacher.tmt);
            if (teacher.pendidikan_terakhir) {
                const parts = teacher.pendidikan_terakhir.split('/');
                sv('editPendidikanText', parts[0] || '');
                sv('editJurusan', parts[1] || '');
                sv('editNamaSekolahPendidikan', parts[2] || '');
            }
            sv('editBank', teacher.bank);
            sv('editNomorRekening', teacher.nomor_rekening);
            if (teacher.link_foto) {
                const preview = document.getElementById('editPhotoPreview');
                if (preview) {
                    preview.src = teacher.link_foto;
                    preview.style.display = 'block';
                }
                document.getElementById('editPhotoPlaceholder').style.display = 'none';
            }
        }
    } catch (error) {
        console.error('Error loading teacher data:', error);
        Swal.fire({ title: 'Error', text: 'Gagal memuat data profil', icon: 'error' });
    }
}

function openCompleteProfile() {
    const teacherId = document.getElementById('editTeacherId');
    const id = teacherId ? teacherId.value : '';
    window.location.href = 'complete-profile.html' + (id ? '?teacher_id=' + id : '');
}

function showAllUnitsSummaryModal() {
    const modal = document.getElementById('allUnitsSummaryModal');
    const tableBody = document.getElementById('allUnitsSummaryModalBody');
    const widgetBody = document.getElementById('allUnitsSummaryBody');
    const dateFilter = document.getElementById('allUnitsModalDateFilter');
    
    if (dateFilter && document.getElementById('allUnitsDateFilter')) {
        dateFilter.value = document.getElementById('allUnitsDateFilter').value;
    }
    
    if (tableBody && widgetBody) {
        tableBody.innerHTML = widgetBody.innerHTML;
    }
    
    if (modal) modal.style.display = 'flex';
}

function closeAllUnitsSummaryModal() {
    const modal = document.getElementById('allUnitsSummaryModal');
    if (modal) modal.style.display = 'none';
}

// ============================================================
// EMAIL CONFIRMATION MODAL (SIMPLE, NO OTP)
// ============================================================

function isEmailVerified() {
    return localStorage.getItem('email_verified') === 'true';
}

function setEmailVerified() {
    localStorage.setItem('email_verified', 'true');
    localStorage.setItem('email_verified_at', new Date().toISOString());
}

function showEmailVerificationModal() {
    const modal = document.getElementById('emailVerificationModal');
    if (modal) {
        modal.style.display = 'flex';
        loadTeacherEmailForConfirmation();
    }
}

function closeEmailVerificationModal() {
    const modal = document.getElementById('emailVerificationModal');
    if (modal) {
        modal.style.display = 'none';
    }
}

async function loadTeacherEmailForConfirmation() {
    try {
        const response = await fetch('/api/teacher/info', {
            headers: { 'Authorization': 'Bearer ' + (window.token || localStorage.getItem('token')) }
        });
        const data = await response.json();
        if (data.success && data.teacher) {
            const emailInput = document.getElementById('verifyEmailInput');
            if (emailInput && data.teacher.email) {
                emailInput.value = data.teacher.email;
            }
        }
    } catch (error) {
        console.error('Error loading teacher email:', error);
    }
}

async function confirmEmail() {
    const emailInput = document.getElementById('verifyEmailInput');
    const confirmBtn = document.getElementById('confirmEmailBtn');
    const email = emailInput ? emailInput.value.trim() : '';

    if (!email) {
        Swal.fire({ title: 'Gagal', text: 'Email wajib diisi', icon: 'error', confirmButtonColor: '#dc2626' });
        return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        Swal.fire({ title: 'Gagal', text: 'Format email tidak valid', icon: 'error', confirmButtonColor: '#dc2626' });
        return;
    }

    if (confirmBtn) {
        confirmBtn.disabled = true;
        confirmBtn.innerHTML = '<i class="fas fa-spinner fa-spin" style="margin-right: 0.4rem;"></i> Menyimpan...';
    }

    try {
        const response = await fetch('/api/auth/update-email', {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': 'Bearer ' + (window.token || localStorage.getItem('token'))
            },
            body: JSON.stringify({ email })
        });

        const result = await response.json();

        if (result.success) {
            setEmailVerified();
            Swal.fire({ title: 'Berhasil', text: 'Email berhasil diperbarui dan diverifikasi', icon: 'success', confirmButtonColor: '#15803d' });
            closeEmailVerificationModal();
        } else {
            Swal.fire({ title: 'Gagal', text: result.message, icon: 'error', confirmButtonColor: '#dc2626' });
            if (confirmBtn) {
                confirmBtn.disabled = false;
                confirmBtn.innerHTML = '<i class="fas fa-check" style="margin-right: 0.4rem;"></i> Ya, Email Sudah Benar';
            }
        }
    } catch (error) {
        console.error('Confirm email error:', error);
        Swal.fire({ title: 'Error', text: 'Terjadi kesalahan jaringan', icon: 'error', confirmButtonColor: '#dc2626' });
        if (confirmBtn) {
            confirmBtn.disabled = false;
            confirmBtn.innerHTML = '<i class="fas fa-check" style="margin-right: 0.4rem;"></i> Ya, Email Sudah Benar';
        }
    }
}

// Prevent closing email confirmation modal by clicking overlay
document.addEventListener('click', function (e) {
    const emailVerifModal = document.getElementById('emailVerificationModal');
    if (emailVerifModal && emailVerifModal.style.display === 'flex') {
        if (e.target === emailVerifModal) {
            e.stopPropagation();
            e.preventDefault();
        }
    }
}, true);

// Check email confirmation status on page load
async function checkEmailVerification() {
    if (isEmailVerified()) return;

    try {
        const response = await fetch('/api/teacher/info', {
            headers: { 'Authorization': 'Bearer ' + (window.token || localStorage.getItem('token')) }
        });
        const data = await response.json();
        if (data.success && data.teacher && data.teacher.email) {
            showEmailVerificationModal();
        }
    } catch (error) {
        console.error('Error checking email verification:', error);
    }
}

// Initialize email verification check when dashboard loads
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', checkEmailVerification);
} else {
    checkEmailVerification();
}

// ============================================================
// PROBLEM ATTENDANCE QR
// ============================================================
function showProblemQR() {
    const modal = document.getElementById('problemQRModal');
    const container = document.getElementById('problemQRImage');
    if (!modal || !container) return;

    // Reset stored data
    currentProblemQRData = null;

    // Reset tombol: tampilkan Download, sembunyikan WhatsApp
    const downloadBtn = document.getElementById('btn-download-qr');
    const whatsappBtn = document.getElementById('btn-share-qr-whatsapp');
    if (downloadBtn) {
        downloadBtn.style.display = 'flex';
    }
    if (whatsappBtn) {
        whatsappBtn.style.display = 'none';
    }

    container.innerHTML = '<div style="text-align:center;padding:2rem;"><i class="fas fa-spinner fa-spin" style="font-size:1.5rem;color:#2563eb;"></i><p style="margin-top:0.5rem;color:#64748b;font-size:0.875rem;">Membuat QR...</p></div>';
    modal.style.display = 'flex';

    (async () => {
        try {
            const token = window.token || localStorage.getItem('token');
            const res = await fetch('/api/teacher/info', {
                headers: { 'Authorization': 'Bearer ' + token }
            });
            const data = await res.json();
            if (!data.success || !data.teacher) {
                container.innerHTML = '<p style="color:#dc2626;text-align:center;">Gagal memuat data guru</p>';
                return;
            }

            const teacher = data.teacher;
            const scanId = teacher.scan_id || teacher.id;
            const payload = {
                scan_id: String(scanId),
                nama: teacher.nama || '',
                email: teacher.email || '',
                no_wa: teacher.no_wa || '',
                ts: Date.now()
            };

            const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(payload))));
            const qrRes = await fetch('/api/qrcode/' + encodeURIComponent(encoded) + '?size=200', {
                headers: { 'Authorization': 'Bearer ' + token }
            });
            const qrData = await qrRes.json();

            if (qrData.success && qrData.qr_url) {
                // Store QR data for sharing
                currentProblemQRData = {
                    qrUrl: qrData.qr_url,
                    qrString: encoded,
                    teacherName: teacher.nama || '',
                    scanId: String(scanId),
                    email: teacher.email || '',
                    noWa: teacher.no_wa || ''
                };
                container.innerHTML = '<img src="' + qrData.qr_url + '" style="max-width:200px;height:auto;border-radius:0.5rem;" alt="QR Absen Masalah">';
            } else {
                container.innerHTML = '<p style="color:#dc2626;text-align:center;">Gagal generate QR</p>';
            }
        } catch (e) {
            console.error('Problem QR error:', e);
            container.innerHTML = '<p style="color:#dc2626;text-align:center;">Terjadi kesalahan</p>';
        }
    })();
}

function closeProblemQRModal() {
    const modal = document.getElementById('problemQRModal');
    if (modal) modal.style.display = 'none';
    // Reset stored data when modal is closed
    currentProblemQRData = null;
}

// ============================================================
// PROBLEM QR WHATSAPP SHARE & DOWNLOAD
// ============================================================

// Global variable to store problem QR data for sharing
let currentProblemQRData = null;

async function shareProblemQRViaWhatsApp() {
    if (!currentProblemQRData) {
        Swal.fire({
            title: 'Tidak Ada QR',
            text: 'QR code belum tersedia. Silakan buka ulang modal.',
            icon: 'warning',
            confirmButtonColor: '#d97706'
        });
        return;
    }

    // Show loading
    Swal.fire({
        title: 'Mengambil nomor Admin...',
        text: 'Mohon tunggu sebentar',
        allowOutsideClick: false,
        didOpen: () => {
            Swal.showLoading();
        }
    });

    try {
        const token = window.token || localStorage.getItem('token');

        // Fetch admin WhatsApp number from API
        const response = await fetch('/api/admin/whatsapp-number', {
            headers: { 'Authorization': 'Bearer ' + token }
        });
        const result = await response.json();

        Swal.close();

        // Get admin WhatsApp number
        let noWa = null;
        let adminName = 'Admin';

        if (result.success && result.data && result.data.no_wa) {
            adminName = result.data.nama || 'Admin';
            // Format nomor WA (hapus karakter non-digit, tambah kode negara jika perlu)
            noWa = result.data.no_wa.replace(/\D/g, '');
            // Jika dimulai dengan 0, ganti dengan 62 (Indonesia)
            if (noWa.startsWith('0')) {
                noWa = '62' + noWa.substring(1);
            }
            // Jika belum ada kode negara, tambahan 62
            if (!noWa.startsWith('62')) {
                noWa = '62' + noWa;
            }
        }

        // Download QR code first (works on all devices including iPhone)
        downloadQRCodeFile();

        // Open WhatsApp with admin's number
        openWhatsAppWithMessage(noWa, adminName);

    } catch (error) {
        Swal.close();
        console.error('Error sharing QR:', error);

        // Fallback: download QR and open WhatsApp without number
        downloadQRCodeFile();
        openWhatsAppWithMessage(null, 'Admin');
    }
}

// Download QR code file - works on all devices (iOS, Android, desktop)
function downloadQRCodeFile() {
    if (!currentProblemQRData) return;

    const qrUrl = currentProblemQRData.qrUrl;
    const fileName = `QR_Absen_${currentProblemQRData.teacherName.replace(/\s+/g, '_')}.png`;

    // data: URL → convert to Blob (works on iOS Safari)
    if (qrUrl && qrUrl.startsWith('data:')) {
        try {
            const arr = qrUrl.split(',');
            const mime = (arr[0].match(/:(.*?);/) || ['', 'image/png'])[1];
            const bstr = atob(arr[1]);
            let n = bstr.length;
            const u8arr = new Uint8Array(n);
            while (n--) {
                u8arr[n] = bstr.charCodeAt(n);
            }
            const blob = new Blob([u8arr], { type: mime });
            const blobUrl = URL.createObjectURL(blob);

            const link = document.createElement('a');
            link.href = blobUrl;
            link.download = fileName;
            link.style.display = 'none';
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
            return;
        } catch (e) {
            console.error('Blob conversion failed, fallback to direct download:', e);
        }
    }

    // Fallback: cross-origin or remote URL
    const link = document.createElement('a');
    link.href = qrUrl;
    link.download = fileName;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
}

// Open WhatsApp with message
function openWhatsAppWithMessage(noWa, adminName) {
    if (!currentProblemQRData) return;

    const message = `Halo ${adminName},\n\n` +
        `Saya ${currentProblemQRData.teacherName} mengalami masalah saat absen.\n\n` +
        `Mohon bantuan untuk dicatat secara manual.\n\n` +
        `QR Code sudah di-download, silakan lampirkan.`;

    const encodedMessage = encodeURIComponent(message);

    // Use wa.me link (works on both Android and iPhone)
    let whatsappUrl;
    if (noWa) {
        whatsappUrl = `https://wa.me/${noWa}?text=${encodedMessage}`;
    } else {
        whatsappUrl = `https://wa.me/?text=${encodedMessage}`;
    }

    // Open WhatsApp - works on both Android and iPhone
    window.open(whatsappUrl, '_blank');
}

function openProblemQRWhatsAppWithoutNumber() {
    if (!currentProblemQRData) return;

    // Download QR code
    downloadQRCodeFile();

    // Open WhatsApp without number
    openWhatsAppWithMessage(null, 'Admin');
}

function downloadProblemQR() {
    if (!currentProblemQRData) {
        Swal.fire({
            title: 'Tidak Ada QR',
            text: 'QR code belum tersedia. Silakan buka ulang modal.',
            icon: 'warning',
            confirmButtonColor: '#d97706'
        });
        return;
    }

    // Download QR code
    downloadQRCodeFile();

    // Show success feedback
    const Toast = Swal.mixin({
        toast: true,
        position: 'top-end',
        showConfirmButton: false,
        timer: 2500,
        timerProgressBar: true
    });
    Toast.fire({
        icon: 'success',
        title: 'QR Code sedang diunduh'
    });

    // Setelah download selesai, tampilkan tombol WhatsApp dan sembunyikan tombol Download
    const downloadBtn = document.getElementById('btn-download-qr');
    const whatsappBtn = document.getElementById('btn-share-qr-whatsapp');

    if (downloadBtn) {
        downloadBtn.style.display = 'none';
    }
    if (whatsappBtn) {
        whatsappBtn.style.display = 'flex';
    }
}

// ============================================================
// ABSEN QUOTES MODAL SYSTEM
// ============================================================
// Menampilkan kutipan ayat/hadits saat proses absen
// Setelah berhasil, tampilkan tombol OK untuk reload halaman
// ============================================================

const ABSEN_QUOTES = [
    { text: '"Sesungguhnya orang-orang yang bertakwa akan diberi pertimbangan (taqwa) yang lebih lanjut, dan ditambahkan rezeki."', source: 'QS. Shahihah - QS. Ali Imron: 267' },
    { text: '"Sesuaikanlah diri kamu dengan orang yang tak bertakwa; kemudian engkau akan mendapatkan tempat yang malang (diminati) orang-orang beriman."', source: 'HR. Bukhari' },
    { text: '"Barangsiapa yang beriman kepada Allah dan hari akhir, maka hendaklah ia mengucapkan yang baik."', source: 'HR. Bukhari/Muslim' },
    { text: '"Ketahuilah, sesungguhnya orang yang bertakwa adalah orang yang konsisten menyiapkan diri untuk kebaikan."', source: 'HR. Ahmad' },
    { text: '"Sesungguhnya amat baiknya orang yang bertakwa, dan dianugerahkan pula oleh Allah sesuatu yang terbaik di sampingnya."', source: 'QS. An-Nahl: 97' },
    { text: '"Sesungguhnya orang-orang yang selalu bersyukur, Kami beri kesempanan yang lebih penuh."', source: 'QS. Fussilat: 39' },
    { text: '"Barangsiapa yang beriman kepada Allah dan hari akhir, maka hendaklah ia jujur."', source: 'HR. Tirmidzi Hassan' },
    { text: '"Sesungguhnya orang-orang yang bertakwa (termasuk) orang yang selalu menjaga shalat dan konsisten."', source: 'QS. Al-Maarij: 28-32' },
    { text: '"Berjualanlah kamu kepada Allah, maka karena (iman kepada) Allah, barang apa yang engkau niatkan itu akan Kami berikan kepadamu."', source: 'HR. Turmudzi' },
    { text: '"Sesungguhnya yang lebih utama bagimu ialah (menyiapkan) akhirat dari yang sempasti, tetapi jadilah kamu tekun pada dunia (dengan ikhlas)."', source: 'HR. Abu Dawud' }
];

let currentAbsenQuote = null;

function showAbsenQuotesModal() {
    const modal = document.getElementById('absenQuotesModal');
    if (!modal) return;
    
    const quotesText = document.getElementById('absenQuotesText');
    const quotesSource = document.getElementById('absenQuotesSource');
    const successDiv = document.getElementById('absenQuotesSuccess');
    
    currentAbsenQuote = ABSEN_QUOTES[Math.floor(Math.random() * ABSEN_QUOTES.length)];
    
    if (quotesText) {
        quotesText.innerHTML = `<span style="font-style: italic;">${currentAbsenQuote.text}</span>`;
        quotesText.style.minHeight = '60px';
    }
    if (quotesSource && currentAbsenQuote) {
        quotesSource.textContent = currentAbsenQuote.source;
    }
    if (successDiv) successDiv.style.display = 'none';
    
    // Show loading content, hide success
    const quotesContent = document.getElementById('absenQuotesContent');
    if (quotesContent) quotesContent.style.display = 'flex';
    
    modal.style.display = 'flex';
}

function showAbsenQuotesSuccess() {
    const modal = document.getElementById('absenQuotesModal');
    const successDiv = document.getElementById('absenQuotesSuccess');
    const quotesContent = document.getElementById('absenQuotesContent');
    const loadingEl = document.getElementById('absenQuotesLoading');
    
    if (modal) modal.style.display = 'flex';
    if (quotesContent) quotesContent.style.display = 'flex';
    if (loadingEl) loadingEl.style.display = 'none';
    if (successDiv) successDiv.style.display = 'block';
}

function confirmAbsenSuccess() {
    window.location.reload();
}

// ============================================================
// PRAYER TIME NOTIFICATION SYSTEM
// ============================================================
// Data from Aladhan API using Kemenag (method 20)
// Location: browser geolocation or fallback to Jakarta
// Notification: browser notification + in-app modal + tone sound
// Trigger: 5 minutes before and during prayer time
// ============================================================

const PRAYER_NAMES = {
    Fajr: 'Subuh',
    Sunrise: 'Terbit',
    Dhuhr: 'Dzuhur',
    Asr: 'Ashar',
    Maghrib: 'Maghrib',
    Isha: 'Isya'
};

const PRAYER_ORDER = ['Fajr', 'Sunrise', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'];
const PRAYER_DISPLAY = ['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'];
const PRAYER_ICON = {
    'Fajr': '🌙',
    'Dhuhr': '☀️',
    'Asr': '🌤️',
    'Maghrib': '🌇',
    'Isha': '🌌'
};

// Parse prayer time string (handles "04:28" or "04:28 (WITA)")
function parsePrayerTime(timeStr) {
    const clean = (timeStr || '').split(' ')[0];
    const parts = clean.split(':').map(Number);
    const h = parts[0] || 0;
    const m = parts[1] || 0;
    return { h, m, minutes: h * 60 + m };
}
let prayerTimesData = null;
let prayerCachedLocation = null;
let prayerNotificationShown = {};
let prayerCheckInterval = null;

// Reverse geocode lat/lng ke nama kabupaten / kecamatan / kota (bukan propinsi)
async function reverseGeocodeLocation(lat, lng) {
    try {
        const cacheKey = `prayer_geo_${lat.toFixed(3)}_${lng.toFixed(3)}`;
        const cached = localStorage.getItem(cacheKey);
        if (cached) return cached;

        const response = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=10`,
            { headers: { 'Accept-Language': 'id', 'User-Agent': 'YPWI-Dashboard' } }
        );
        if (!response.ok) return null;

        const data = await response.json();
        const addr = data.address || {};

        // Prioritas: kabupaten/kota > kecamatan > desa (bukan propinsi)
        let name = addr.county || addr.municipality || addr.district || addr.city || addr.town
            || addr.city_district || addr.suburb || addr.village || null;

        if (!name && data.display_name) {
            // Fallback: ambil kabupaten dari display_name (format: "Kabupaten X, Provinsi Y, Indonesia")
            const parts = data.display_name.split(', ');
            if (parts.length > 1) {
                name = parts[parts.length - 3] || parts[0];
            } else {
                name = data.name || null;
            }
        }

        if (name) {
            localStorage.setItem(cacheKey, name);
            localStorage.setItem(cacheKey + '_ts', Date.now().toString());
        }
        return name;
    } catch (e) {
        console.error('Reverse geocode error:', e);
        return null;
    }
}

// Update elemen lokasi di card dan modal dengan nama kabupaten/desa/kota
async function updatePrayerLocation(lat, lng) {
    const cardText = document.getElementById('prayerCardLocationText');
    const modalText = document.getElementById('prayerLocationText');

    if (!lat || !lng) {
        lat = parseFloat(localStorage.getItem('prayerLat')) || -6.2088;
        lng = parseFloat(localStorage.getItem('prayerLng')) || 106.8456;
    }

    if (!prayerCachedLocation) {
        prayerCachedLocation = await reverseGeocodeLocation(lat, lng);
    }

    const display = prayerCachedLocation || 'Lokasi tidak tersedia';
    if (cardText) cardText.textContent = display;
    if (modalText) modalText.textContent = display;
}

// Generate HTML untuk 5 waktu shalat (atau semua yang tersedia)
function renderPrayerTimingsList(timings, currentMinutes) {
    if (!timings) return '<div style="color:#94a3b8;font-size:0.85rem;">Tidak ada data</div>';

    return PRAYER_DISPLAY.map(prayer => {
        const timeStr = timings[prayer] || '-';
        const prayerTime = parsePrayerTime(timeStr);
        const prayerMinutes = prayerTime.minutes;

        let bgStyle = 'background:#f3f4f6;';
        let textStyle = 'color:#64748b;';

        if (timings[prayer] && currentMinutes >= prayerMinutes && currentMinutes < prayerMinutes + 30) {
            bgStyle = 'background:#dcfce7;';
            textStyle = 'color:#15803d;';
        } else if (timings[prayer] && currentMinutes < prayerMinutes) {
            bgStyle = 'background:#eff6ff;';
            textStyle = 'color:#2563eb;';
        } else if (timings[prayer] && currentMinutes >= prayerMinutes + 30) {
            bgStyle = 'background:#e5e7eb;';
            textStyle = 'color:#9ca3af;';
        }

        return `<div style="display:flex;justify-content:space-between;align-items:center;padding:0.4rem 0.5rem;border-radius:0.4rem;font-size:0.82rem;${bgStyle}">
            <span style="display:flex;align-items:center;gap:0.4rem;">
                <span style="font-size:1rem;">${PRAYER_ICON[prayer] || '🕌'}</span>
                <span style="font-weight:600;${textStyle}">${PRAYER_NAMES[prayer]}</span>
            </span>
            <span style="${textStyle};font-family:monospace;font-weight:700;font-variant-numeric:tabular-nums;">${timeStr}</span>
        </div>`;
    }).join('');
}
let currentPrayerLocationKey = null;

let prayerWatchId = null;

async function initPrayerTimes() {
    console.log('Initializing prayer times...');
    
    // Check if geolocation is available (requires HTTPS or localhost)
    if (!navigator.geolocation) {
        console.log('Geolocation not supported, using fallback');
        await loadPrayerTimesForLocation(-6.2088, 106.8456);
        startPrayerCheck();
        requestNotificationPermission();
        return;
    }
    
    try {
        console.log('Requesting geolocation...');
        const position = await getUserLocation();
        console.log('Location obtained:', position.coords.latitude, position.coords.longitude);
        await loadPrayerTimesForLocation(position.coords.latitude, position.coords.longitude);
        startPrayerCheck();
        requestNotificationPermission();
        
        // Watch for location changes
        if (navigator.geolocation && !prayerWatchId) {
            prayerWatchId = navigator.geolocation.watchPosition(
                async (newPosition) => {
                    const newLat = newPosition.coords.latitude;
                    const newLng = newPosition.coords.longitude;
                    const oldLat = parseFloat(localStorage.getItem('prayerLat')) || 0;
                    const oldLng = parseFloat(localStorage.getItem('prayerLng')) || 0;
                    
                    // If location changed by more than 0.01 degrees (~1km)
                    if (Math.abs(newLat - oldLat) > 0.01 || Math.abs(newLng - oldLng) > 0.01) {
                        console.log('Location changed, refreshing prayer times...');
                        await loadPrayerTimesForLocation(newLat, newLng);
                    }
                },
                (err) => console.log('Prayer location watch error:', err.message),
                { enableHighAccuracy: false, timeout: 10000, maximumAge: 3600000 }
            );
        }
    } catch (e) {
        console.log('Prayer times init with fallback:', e.message);
        await loadPrayerTimesForLocation(-6.2088, 106.8456);
        startPrayerCheck();
        requestNotificationPermission();
    }
}

function getUserLocation() {
    return new Promise((resolve, reject) => {
        if (!navigator.geolocation) {
            reject(new Error('Geolocation not supported'));
            return;
        }
        navigator.geolocation.getCurrentPosition(resolve, reject, {
            enableHighAccuracy: false,
            timeout: 10000,
            maximumAge: 3600000
        });
    });
}

function getLocationKey(lat, lng) {
    return `prayer_${lat.toFixed(2)}_${lng.toFixed(2)}`;
}

async function loadPrayerTimesForLocation(lat, lng) {
    const locationKey = getLocationKey(lat, lng);
    const now = new Date();
    const month = now.getMonth() + 1;
    const year = now.getFullYear();
    
    // Check if location changed
    const storedLocationKey = localStorage.getItem('prayerLocationKey');
    const storedTimestamp = localStorage.getItem('prayerLocationTimestamp');
    
    if (storedLocationKey === locationKey && storedTimestamp) {
        const cacheAge = Date.now() - parseInt(storedTimestamp, 10);
        // Cache valid for 1 hour
        if (cacheAge < 3600000) {
            console.log('Using cached prayer times for location:', locationKey);
            loadCachedPrayerTimes(now);
            return;
        }
    }
    
    // Location changed or cache expired - fetch fresh data
    console.log('Fetching fresh prayer times for location:', locationKey);
    try {
        await fetchMonthlyPrayerTimes(lat, lng, month, year, locationKey);
    } catch (e) {
        console.error('Failed to fetch monthly prayer times, trying cache:', e);
        // Try to load from cache even if expired
        loadCachedPrayerTimes(now);
    }
}

async function fetchMonthlyPrayerTimes(lat, lng, month, year, locationKey) {
    const currentNow = new Date();
    try {
        const url = `https://api.aladhan.com/v1/calendar?latitude=${lat}&longitude=${lng}&month=${month}&year=${year}&method=20`;
        console.log('Fetching prayer times from:', url);
        
        const response = await fetch(url);
        console.log('API Response status:', response.status);
        
        const data = await response.json();
        console.log('API Response code:', data.code);
        console.log('API has data:', !!data.data);
        console.log('API data type:', Array.isArray(data.data) ? 'array' : typeof data.data);
        
        if (data.code === 200 && data.data && Array.isArray(data.data)) {
            console.log('First item in data:', data.data[0]?.date?.gregorian);
            
            // Store monthly data in localStorage
            const monthlyData = {
                locationKey: locationKey,
                month: month,
                year: year,
                fetchedAt: Date.now(),
                data: data.data
            };
            
            localStorage.setItem('prayerTimesMonthly', JSON.stringify(monthlyData));
            localStorage.setItem('prayerLocationKey', locationKey);
            localStorage.setItem('prayerLocationTimestamp', Date.now().toString());
            localStorage.setItem('prayerLat', lat.toString());
            localStorage.setItem('prayerLng', lng.toString());
            
            console.log('Saved to localStorage. Total days:', data.data.length);
            
            // Load today's data
            const today = String(currentNow.getDate()).padStart(2, '0');
            console.log('Looking for today:', today);
            
            const todayData = data.data.find(d => d.date.gregorian.day === today);
            console.log('Found today data:', !!todayData);
            
            if (todayData) {
                console.log('Today timings:', todayData.timings);
                prayerTimesData = {
                    date: todayData.date,
                    timings: todayData.timings,
                    hijri: todayData.date.hijri
                };
                console.log('prayerTimesData set:', !!prayerTimesData);
                updatePrayerLocation(lat, lng);
            } else {
                console.log('Today not found in data, available days:', data.data.map(d => d.date.gregorian.day).slice(0, 5));
            }
        } else {
            console.error('API returned unexpected format');
        }
    } catch (e) {
        console.error('Failed to fetch prayer times:', e);
        // Try to load from cache as fallback
        loadCachedPrayerTimes(currentNow);
    }
}

function loadCachedPrayerTimes(now) {
    try {
        const cached = localStorage.getItem('prayerTimesMonthly');
        if (!cached) {
            fetchPrayerTimes(-6.2088, 106.8456);
            return;
        }
        
        const monthlyData = JSON.parse(cached);
        const today = String(now.getDate()).padStart(2, '0');
        const todayData = monthlyData.data.find(d => d.date.gregorian.day === today);
        
        if (todayData) {
            prayerTimesData = {
                date: todayData.date,
                timings: todayData.timings,
                hijri: todayData.date.hijri
            };
        }
        if (prayerTimesData) {
            updatePrayerLocation(
                parseFloat(localStorage.getItem('prayerLat')) || -6.2088,
                parseFloat(localStorage.getItem('prayerLng')) || 106.8456
            );
        }
    } catch (e) {
        console.error('Failed to load cached prayer times:', e);
    }
}

async function fetchPrayerTimes(lat, lng) {
    // Legacy single-day fetch - kept for compatibility
    const locationKey = getLocationKey(lat, lng);
    const storedLocationKey = localStorage.getItem('prayerLocationKey');
    
    if (storedLocationKey !== locationKey) {
        // Location changed - fetch monthly data instead
        const now = new Date();
        await fetchMonthlyPrayerTimes(lat, lng, now.getMonth() + 1, now.getFullYear(), locationKey);
        return;
    }
    
    try {
        const now = new Date();
        const date = `${now.getDate()}-${now.getMonth() + 1}-${now.getFullYear()}`;
        
        const response = await fetch(
            `https://api.aladhan.com/v1/timings/${date}?latitude=${lat}&longitude=${lng}&method=20`
        );
        const data = await response.json();
        
        if (data.code === 200 && data.data && data.data.timings) {
            prayerTimesData = {
                date: data.data.date,
                timings: data.data.timings,
                hijri: data.data.date.hijri
            };
            updatePrayerLocation(lat, lng);
        }
    } catch (e) {
        console.error('Failed to fetch prayer times:', e);
    }
}

function startPrayerCheck() {
    if (prayerCheckInterval) clearInterval(prayerCheckInterval);
    checkPrayerTimes();
    updatePrayerCard();
    prayerCheckInterval = setInterval(() => {
        checkPrayerTimes();
        updatePrayerCard();
        updatePrayerTimingsList();
    }, 30000);
    
    // Update countdown every minute
    setInterval(() => { updatePrayerCard(); updatePrayerTimingsList(); }, 60000);
    
    // Refresh data at midnight for new day
    const now = new Date();
    const msUntilMidnight = (24 - now.getHours()) * 3600000 - now.getMinutes() * 60000 - now.getSeconds() * 1000;
    setTimeout(() => {
        refreshPrayerTimesForNewDay();
    }, msUntilMidnight);
}

async function refreshPrayerTimesForNewDay() {
    const lat = parseFloat(localStorage.getItem('prayerLat')) || -6.2088;
    const lng = parseFloat(localStorage.getItem('prayerLng')) || 106.8456;
    const now = new Date();
    const month = now.getMonth() + 1;
    const year = now.getFullYear();
    const locationKey = getLocationKey(lat, lng);
    
    // Reset notification flags for new day
    prayerNotificationShown = {};
    
    // Try to load from cached monthly data first
    loadCachedPrayerTimes(now);
    
    // If today not in cache, fetch fresh
    const cached = localStorage.getItem('prayerTimesMonthly');
    if (cached) {
        try {
            const monthlyData = JSON.parse(cached);
            const today = String(now.getDate()).padStart(2, '0');
            const todayData = monthlyData.data.find(d => d.date.gregorian.day === today);
            if (!todayData) {
                await fetchMonthlyPrayerTimes(lat, lng, month, year, locationKey);
            }
        } catch (e) {
            await fetchMonthlyPrayerTimes(lat, lng, month, year, locationKey);
        }
    } else {
        await fetchMonthlyPrayerTimes(lat, lng, month, year, locationKey);
    }
}

function checkPrayerTimes() {
    if (!prayerTimesData) {
        console.log('No prayer times data available yet');
        return;
    }

    const now = new Date();
    const currentTime = now.getHours() * 60 + now.getMinutes();
    const timings = prayerTimesData.timings;
    console.log('Checking prayer times at', now.toLocaleTimeString(), '- current minutes:', currentTime);

    PRAYER_ORDER.forEach(prayer => {
        const prayerTime = parsePrayerTime(timings[prayer]).minutes;
        const prayerId = `${prayerTimesData.date.gregorian.date}-${prayer}`;
        
        console.log(`Prayer ${prayer}: ${timings[prayer]} (${prayerTime} min) - window: ${prayerTime-5} to ${prayerTime+30}`);
        
        // Show notification 5 min before and during prayer time (30 min window)
        const isWithinWindow = currentTime >= prayerTime - 5 && currentTime < prayerTime + 30;
        
        if (isWithinWindow && !prayerNotificationShown[prayerId]) {
            prayerNotificationShown[prayerId] = true;
            console.log('Triggering notification for', prayer);
            showPrayerNotification(prayer, timings[prayer]);
        }
        
        // Reset notification flag at midnight
        if (currentTime < 5) {
            prayerNotificationShown[prayerId] = false;
        }
    });
}

function showPrayerNotification(prayer, time) {
    const title = `Waktu ${PRAYER_NAMES[prayer]}`;
    const body = `Sudah masuk waktu ${PRAYER_NAMES[prayer]} (${time})`;
    
    // Browser notification
    if (Notification.permission === 'granted') {
        try {
            new Notification(title, { body, icon: '/favicon.ico', tag: prayer });
        } catch (e) {}
    } else if (Notification.permission !== 'denied') {
        Notification.requestPermission().then(perm => {
            if (perm === 'granted') {
                try {
                    new Notification(title, { body, icon: '/favicon.ico', tag: prayer });
                } catch (e) {}
            }
        });
    }
    
    // In-app modal
    showPrayerModal(prayer, time);
    
    // Sound - play real adzan audio (Subuh vs non-Subuh)
    playAdzanTone(prayer);
}

function showPrayerModal(prayer, time) {
    const modal = document.getElementById('prayerTimeModal');
    if (!modal) return;
    
    const icons = {
        Fajr: '🌙',
        Sunrise: '🌅',
        Dhuhr: '☀️',
        Asr: '🌤️',
        Maghrib: '🌇',
        Isha: '🌌'
    };
    
    document.getElementById('prayerIcon').textContent = icons[prayer] || '🕌';
    document.getElementById('prayerName').textContent = PRAYER_NAMES[prayer] || prayer;
    document.getElementById('prayerTime').textContent = time;
    document.getElementById('prayerDate').textContent = prayerTimesData?.hijri?.date 
        ? `${prayerTimesData.hijri.day} ${prayerTimesData.hijri.month.en} ${prayerTimesData.hijri.year} H` 
        : '';

    // Populate all 5 prayer times in modal
    const timingsList = document.getElementById('prayerTimingsList');
    const allTimings = document.getElementById('prayerAllTimings');
    if (timingsList && prayerTimesData?.timings) {
        const now = new Date();
        const currentMinutes = now.getHours() * 60 + now.getMinutes();
        timingsList.innerHTML = renderPrayerTimingsList(prayerTimesData.timings, currentMinutes);
        if (allTimings) allTimings.style.display = 'block';
    }

    // Update location in modal
    const lat = parseFloat(localStorage.getItem('prayerLat')) || -6.2088;
    const lng = parseFloat(localStorage.getItem('prayerLng')) || 106.8456;
    updatePrayerLocation(lat, lng);

    modal.style.display = 'flex';
    
    // Auto close after 5 minutes
    setTimeout(() => {
        modal.style.display = 'none';
    }, 300000);
}

// Update mini prayer card in dashboard
function updatePrayerCard() {
    const cardName = document.getElementById('prayerCardName');
    const cardCountdown = document.getElementById('prayerCardCountdown');
    if (!cardName || !cardCountdown) return;

    console.log('updatePrayerCard called, prayerTimesData:', prayerTimesData ? 'has data' : 'no data');

    if (!prayerTimesData || !prayerTimesData.timings) {
        cardName.textContent = 'Tidak tersedia';
        cardCountdown.textContent = '--:--';
        return;
    }

    const now = new Date();
    const currentMinutes = now.getHours() * 60 + now.getMinutes();
    const timings = prayerTimesData.timings;
    const PRAYER_WINDOW = 20; // 20 menit jeda "sedang berlangsung"

    // Cek apakah ada waktu shalat sedang berlangsung (dalam 20 menit terakhir)
    let currentPrayer = null;
    let currentPrayerMinutes = null;
    for (const prayer of PRAYER_DISPLAY) {
        const prayerMinutes = parsePrayerTime(timings[prayer]).minutes;
        if (currentMinutes >= prayerMinutes && currentMinutes < prayerMinutes + PRAYER_WINDOW) {
            currentPrayer = prayer;
            currentPrayerMinutes = prayerMinutes;
            break;
        }
    }

    let displayPrayer = currentPrayer;
    let displayPrayerMinutes = currentPrayerMinutes;
    let isCurrent = !!currentPrayer;

    // Jika tidak sedang berlangsung, cari yang akan datang
    if (!currentPrayer) {
        let nextPrayer = null;
        let nextPrayerMinutes = Infinity;

        for (const prayer of PRAYER_ORDER) {
            const prayerMinutes = parsePrayerTime(timings[prayer]).minutes;
            if (prayerMinutes > currentMinutes && prayerMinutes < nextPrayerMinutes) {
                nextPrayer = prayer;
                nextPrayerMinutes = prayerMinutes;
            }
        }

        // Jika tidak ada yang akan datang hari ini, pakai Fajr besok
        if (!nextPrayer) {
            nextPrayer = 'Fajr';
            nextPrayerMinutes = (24 * 60) + parsePrayerTime(timings['Fajr']).minutes;
        }

        displayPrayer = nextPrayer;
        displayPrayerMinutes = nextPrayerMinutes;
    }

    const diffMinutes = displayPrayerMinutes - currentMinutes;
    const hoursLeft = Math.floor(diffMinutes / 60);
    const minsLeft = diffMinutes % 60;

    // Waktu jadwal shalat (strip timezone suffix)
    const prayerTimeStr = (timings[displayPrayer] || '-').split(' ')[0];

    cardName.textContent = isCurrent
        ? `🕐 ${PRAYER_NAMES[displayPrayer]} · ${prayerTimeStr}`
        : `${PRAYER_NAMES[displayPrayer]} · ${prayerTimeStr}`;

    if (isCurrent) {
        cardCountdown.textContent = `Berlangsung (${minsLeft} menit lagi)`;
    } else if (hoursLeft > 0) {
        cardCountdown.textContent = `${hoursLeft}j ${minsLeft}m`;
    } else {
        cardCountdown.textContent = `${minsLeft} menit`;
    }

    // Update location (kabupaten / desa / kota)
    const lat = parseFloat(localStorage.getItem('prayerLat')) || -6.2088;
    const lng = parseFloat(localStorage.getItem('prayerLng')) || 106.8456;
    if (!prayerCachedLocation) {
        updatePrayerLocation(lat, lng);
    } else {
        const cardText = document.getElementById('prayerCardLocationText');
        const modalText = document.getElementById('prayerLocationText');
        if (cardText) cardText.textContent = prayerCachedLocation;
        if (modalText) modalText.textContent = prayerCachedLocation;
    }

    // Pulse animation when <= 5 minutes atau sedang berlangsung
    const card = document.getElementById('prayerTimeCard');
    if (card && (diffMinutes <= 5 || isCurrent)) {
        card.style.animation = 'prayerPulse 1s infinite';
    } else if (card) {
        card.style.animation = 'none';
    }
}

let prayerAudioContext = null;
let adzanAudioSubuh = null;
let adzanAudioGeneral = null;

// Preload audio elemen adzan (Subuh & umum)
function initPrayerAudio() {
    if (prayerAudioContext) return prayerAudioContext;
    try {
        prayerAudioContext = new (window.AudioContext || window.webkitAudioContext)();
    } catch (e) {
        console.warn('AudioContext not available:', e);
    }

    try {
        adzanAudioSubuh = new Audio('assets/audio/Adzan-Shubuh-Abu-Hazim.mp3');
        adzanAudioSubuh.preload = 'auto';
    } catch (e) { console.warn('Subuh adzan preload failed:', e); }

    try {
        adzanAudioGeneral = new Audio('assets/audio/Adzan-Misyari-Rasyid.mp3');
        adzanAudioGeneral.preload = 'auto';
    } catch (e) { console.warn('General adzan preload failed:', e); }

    return prayerAudioContext;
}

['touchstart', 'mousedown', 'click', 'keydown'].forEach(evt => {
    document.addEventListener(evt, function handler() {
        initPrayerAudio();
        document.removeEventListener(evt, handler);
    });
});

// Main: play real adzan audio file (Subuh vs non-Subuh)
// prayer param: 'Fajr' = Subuh (pakai Adzan-Shubuh), yang lain pake Adzan-Misyari
function playAdzanTone(prayer) {
    const isFajr = prayer === 'Fajr';
    const audio = isFajr ? adzanAudioSubuh : adzanAudioGeneral;

    if (audio && typeof audio.play === 'function') {
        audio.currentTime = 0;
        audio.play().catch(e => {
            console.warn('Adzan audio play failed, using tone fallback:', e);
            playAdzanToneFallback(isFajr);
        });
        return;
    }

    // Fallback: generated tone pattern
    playAdzanToneFallback(isFajr);
}

// Fallback ton sederhana via Web Audio API
function playAdzanToneFallback(isFajr) {
    if (!prayerAudioContext) {
        var ctx = initPrayerAudio();
        if (!ctx) return;
    }

    try {
        if (prayerAudioContext.state === 'suspended') {
            prayerAudioContext.resume();
        }

        const now = prayerAudioContext.currentTime;
        const notes = isFajr
            ? [
                { freq: 784, start: 0, duration: 0.6 },
                { freq: 784, start: 0.7, duration: 0.6 },
                { freq: 880, start: 1.4, duration: 0.8 },
                { freq: 784, start: 2.3, duration: 0.6 },
                { freq: 660, start: 3.0, duration: 0.6 },
                { freq: 587, start: 3.7, duration: 0.8 },
                { freq: 523, start: 4.6, duration: 1.0 }
            ]
            : [
                { freq: 660, start: 0, duration: 0.4 },
                { freq: 660, start: 0.5, duration: 0.4 },
                { freq: 660, start: 1.0, duration: 0.8 },
                { freq: 523, start: 1.9, duration: 0.4 },
                { freq: 660, start: 2.4, duration: 0.8 },
                { freq: 784, start: 3.3, duration: 0.6 },
                { freq: 660, start: 4.0, duration: 0.8 },
                { freq: 523, start: 4.9, duration: 0.4 },
                { freq: 587, start: 5.4, duration: 0.4 },
                { freq: 659, start: 5.9, duration: 1.2 }
            ];

        notes.forEach(note => {
            const osc = prayerAudioContext.createOscillator();
            const gain = prayerAudioContext.createGain();
            osc.connect(gain);
            gain.connect(prayerAudioContext.destination);
            osc.frequency.value = note.freq;
            osc.type = 'sine';
            gain.gain.setValueAtTime(0.15, now + note.start);
            gain.gain.exponentialRampToValueAtTime(0.01, now + note.start + note.duration);
            osc.start(now + note.start);
            osc.stop(now + note.start + note.duration);
        });
    } catch (e) {
        console.error('Audio play failed:', e);
    }
}

function openPrayerModal() {
    const modal = document.getElementById('prayerTimeModal');
    if (!modal) {
        console.error('Prayer modal not found');
        return;
    }

    // Show current/next prayer header in modal
    if (prayerTimesData && prayerTimesData.timings) {
        const now = new Date();
        const currentMinutes = now.getHours() * 60 + now.getMinutes();
        let nextPrayer = null;
        let nextPrayerMinutes = Infinity;

        for (const prayer of PRAYER_ORDER) {
            const prayerMinutes = parsePrayerTime(prayerTimesData.timings[prayer]).minutes;
            if (prayerMinutes > currentMinutes && prayerMinutes < nextPrayerMinutes) {
                nextPrayer = prayer;
                nextPrayerMinutes = prayerMinutes;
            }
        }

        if (!nextPrayer) {
            nextPrayer = 'Fajr';
        }

        const icons = {
            Fajr: '🌙', Dhuhr: '☀️', Asr: '🌤️', Maghrib: '🌇', Isha: '🌌'
        };
        document.getElementById('prayerIcon').textContent = icons[nextPrayer] || '🕌';
        document.getElementById('prayerName').textContent = PRAYER_NAMES[nextPrayer] || nextPrayer;
        document.getElementById('prayerTime').textContent = prayerTimesData.timings[nextPrayer] || '-';
        document.getElementById('prayerDate').textContent = prayerTimesData?.hijri?.date
            ? `${prayerTimesData.hijri.day} ${prayerTimesData.hijri.month.en} ${prayerTimesData.hijri.year} H`
            : '';

        const timingsList = document.getElementById('prayerTimingsList');
        const allTimings = document.getElementById('prayerAllTimings');
        if (timingsList) {
            timingsList.innerHTML = renderPrayerTimingsList(prayerTimesData.timings, currentMinutes);
            if (allTimings) allTimings.style.display = 'block';
        }

        const lat = parseFloat(localStorage.getItem('prayerLat')) || -6.2088;
        const lng = parseFloat(localStorage.getItem('prayerLng')) || 106.8456;
        updatePrayerLocation(lat, lng);
    }

    modal.style.display = 'flex';
}

function closePrayerModal() {
    const modal = document.getElementById('prayerTimeModal');
    if (modal) modal.style.display = 'none';
}

// Update prayer timings list in modal (jika sedang terbuka)
function updatePrayerTimingsList() {
    const allTimings = document.getElementById('prayerAllTimings');
    const modal = document.getElementById('prayerTimeModal');
    if (!allTimings || !modal || modal.style.display !== 'flex') return;

    if (prayerTimesData && prayerTimesData.timings) {
        const now = new Date();
        const currentMinutes = now.getHours() * 60 + now.getMinutes();
        const listEl = document.getElementById('prayerTimingsList');
        if (listEl) {
            listEl.innerHTML = renderPrayerTimingsList(prayerTimesData.timings, currentMinutes);
        }
    }
}

async function refreshPrayerLocation() {
    try {
        const position = await getUserLocation();
        await loadPrayerTimesForLocation(position.coords.latitude, position.coords.longitude);
        prayerCachedLocation = null;
        await updatePrayerLocation(position.coords.latitude, position.coords.longitude);
        updatePrayerCard();

        if (typeof Swal !== 'undefined') {
            Swal.fire({
                icon: 'success',
                title: 'Lokasi diperbarui',
                text: 'Jadwal shalat telah diperbarui sesuai lokasi baru',
                timer: 2000,
                showConfirmButton: false,
                position: 'top-end',
                toast: true
            });
        }
    } catch (e) {
        console.error('Failed to refresh location:', e);
        if (typeof Swal !== 'undefined') {
            Swal.fire({
                icon: 'error',
                title: 'Gagal',
                text: 'Tidak dapat memperbarui lokasi',
                position: 'top-end',
                toast: true,
                timer: 2000
            });
        }
    }
}

function requestNotificationPermission() {
    if ('Notification' in window && Notification.permission === 'default') {
        Notification.requestPermission().catch(() => {});
    }
}

// Initialize prayer times when dashboard loads
if (typeof window !== 'undefined') {
    window.addEventListener('load', () => {
        setTimeout(initPrayerTimes, 3000);
    });
}

// Debug: expose prayer functions globally for testing
if (typeof window !== 'undefined') {
    window.testPrayerTimes = async function() {
        console.log('=== Prayer Times Debug ===');
        console.log('localStorage prayer keys:', Object.keys(localStorage).filter(k => k.startsWith('prayer')));
        console.log('prayerTimesData:', prayerTimesData);
        console.log('Location key:', localStorage.getItem('prayerLocationKey'));
        console.log('Geolocation supported:', !!navigator.geolocation);
        console.log('Notification permission:', Notification.permission);
        
        // Test API directly
        console.log('Testing Aladhan API...');
        try {
            const testRes = await fetch('https://api.aladhan.com/v1/timings/04-09-2026?latitude=-6.2088&longitude=106.8456&method=20');
            const testData = await testRes.json();
            console.log('API Response code:', testData.code);
            console.log('API has timings:', !!testData.data?.timings);
            if (testData.data?.timings) {
                console.log('Sample timings:', {
                    Fajr: testData.data.timings.Fajr,
                    Dhuhr: testData.data.timings.Dhuhr,
                    Asr: testData.data.timings.Asr,
                    Maghrib: testData.data.timings.Maghrib,
                    Isha: testData.data.timings.Isha
                });
            }
        } catch (e) {
            console.error('API Test failed:', e);
        }
        
        if (!prayerTimesData) {
            console.log('No data yet, trying fetch...');
            try {
                await fetchMonthlyPrayerTimes(-6.2088, 106.8456, new Date().getMonth() + 1, new Date().getFullYear(), 'prayer_-6.21_106.85');
            } catch (e) {
                console.error('Fetch failed:', e);
            }
        }
        updatePrayerCard();
        console.log('Card updated. Next prayer:', document.getElementById('prayerCardName')?.textContent);
        console.log('Card countdown:', document.getElementById('prayerCardCountdown')?.textContent);
    };
    
    window.clearPrayerCache = function() {
        Object.keys(localStorage).filter(k => k.startsWith('prayer')).forEach(k => localStorage.removeItem(k));
        console.log('Prayer cache cleared');
        prayerTimesData = null;
        updatePrayerCard();
    };
}

// Inject prayer pulse animation
(function injectPrayerAnimation() {
    if (document.getElementById('prayer-animation-style')) return;
    const style = document.createElement('style');
    style.id = 'prayer-animation-style';
    style.textContent = `
        @keyframes prayerPulse {
            0%, 100% { transform: scale(1); box-shadow: 0 8px 20px -4px rgba(5,150,105,0.35); }
            50% { transform: scale(1.03); box-shadow: 0 12px 28px -4px rgba(5,150,105,0.55); }
        }
    `;
    document.head.appendChild(style);
})();

// ==================== ADMQU NAVIGATION ====================
function navigateToADMQU() {
  const assignments = window.userAssignments || [];
  const uniqueTenants = [...new Map(assignments.map(a => [a.tenant_id, a])).values()];

  if (uniqueTenants.length === 0) {
    Swal.fire('Error', 'Tidak ada data assignment', 'error');
    return;
  }

  if (uniqueTenants.length === 1) {
    window.location.href = 'admqu.html?tenant_id=' + encodeURIComponent(uniqueTenants[0].tenant_id);
    return;
  }

  const options = uniqueTenants.map(a =>
    '<option value="' + a.tenant_id + '">' + (a.nama_sekolah || a.tenant_id) + ' (' + (a.jabatan_di_unit || '-') + ')</option>'
  ).join('');

  Swal.fire({
    title: 'Pilih Sekolah/Tenant',
    html: '<select id="swalTenantSelect" class="swal2-select" style="width:100%;">' + options + '</select>',
    showCancelButton: true,
    confirmButtonText: 'Lanjut ke ADMQU',
    preConfirm: () => {
      const sel = document.getElementById('swalTenantSelect');
      return sel ? sel.value : null;
    }
  }).then(result => {
    if (result.isConfirmed && result.value) {
      window.location.href = 'admqu.html?tenant_id=' + encodeURIComponent(result.value);
    }
  });
}

// ==================== PWA UPDATE ====================
async function checkPwaUpdate() {
  if (!('serviceWorker' in navigator)) {
    Swal.fire('Info', 'PWA tidak didukung di browser ini', 'info');
    return;
  }

  const registration = await navigator.serviceWorker.ready;
  
  // Check if there's a waiting SW
  if (registration.waiting) {
    promptReload();
    return;
  }

  // Check for updates
  try {
    await registration.update();
    
    if (registration.waiting) {
      promptReload();
    } else if (registration.installing) {
      // Wait for installing to finish
      registration.installing.addEventListener('statechange', () => {
        if (registration.waiting) promptReload();
      });
    } else {
      Swal.fire('Info', 'Aplikasi sudah versi terbaru', 'info');
    }
  } catch (err) {
    console.error('PWA update check failed:', err);
    Swal.fire('Error', 'Gagal cek update: ' + err.message, 'error');
  }
}

function promptReload() {
  Swal.fire({
    title: 'Update Tersedia',
    text: 'Versi baru aplikasi siap. Reload halaman untuk menerapkan update?',
    icon: 'question',
    showCancelButton: true,
    confirmButtonText: 'Reload Sekarang',
    cancelButtonText: 'Nanti',
    confirmButtonColor: '#3730a3'
  }).then((result) => {
    if (result.isConfirmed) {
      if (navigator.serviceWorker.controller) {
        navigator.serviceWorker.controller.postMessage({ type: 'SKIP_WAITING' });
      }
      window.location.reload();
    }
  });
}

function showUpdateBadge() {
  document.getElementById('pwaUpdateBadge')?.style.setProperty('display', 'inline-block');
  document.getElementById('mobilePwaUpdateBadge')?.style.setProperty('display', 'inline-block');
}

// Auto-check on page load
window.addEventListener('load', () => {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.ready.then(reg => {
      if (reg.waiting) {
        showUpdateBadge();
      }
    });
  }
});

// Listen for SW updates while page is open
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // SW updated - could show toast
    console.log('[PWA] Service worker updated');
  });
}

// ==================== SPMB PANITIA ACCESS ====================
async function checkSpmbPanitia() {
  try {
    const token = getAuthToken();
    if (!token) return;
    const res = await fetch('/api/spmb/panitia-status', { headers: { 'Authorization': 'Bearer ' + token } });
    const data = await res.json();
    if (data.success && data.is_panitia) {
      const container = document.getElementById('spmbPanitiaBtnContainer');
      if (container) container.style.display = 'inline-block';
      window.spmbPanitiaTenant = data.tenant_id;
    }
  } catch (e) {
    console.error('Check SPMB panitia error:', e);
  }
}

function openSpmbPanitia() {
  const token = getAuthToken();
  if (!token) { alert('Token tidak ditemukan'); return; }
  window.open('/SPMB/spmb-dashboard.html?token=' + encodeURIComponent(token), '_blank');
}

// ==================== PWA TOKEN HELPER ====================
function getAuthToken() {
  return localStorage.getItem('token') 
    || sessionStorage.getItem('token')
    || window.token
    || (window.opener && window.opener.localStorage && window.opener.localStorage.getItem('token'))
    || (window.parent && window.parent !== window && window.parent.localStorage && window.parent.localStorage.getItem('token'));
}

function toggleMobileNavMenu() {
    const modal = document.getElementById("mobileNavModal");
    const toggleBtn = document.getElementById("mobileNavToggle");
    if (!modal) return;

    if (modal.classList.contains("hidden")) {
        modal.classList.remove("hidden");
        modal.classList.add("show");
        setTimeout(() => {
            modal.style.display = "flex";
        }, 10);
        if (toggleBtn) {
            toggleBtn.innerHTML = `<i class="fas fa-times"></i> Menu Navigasi`;
        }
    } else {
        modal.style.display = "none";
        modal.classList.add("hidden");
        modal.classList.remove("show");
        if (toggleBtn) {
            toggleBtn.innerHTML = `<i class="fas fa-bars"></i>Menu Navigasi`;
        }
    }
}
