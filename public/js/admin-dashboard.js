// Hidden filters for modal triggers - wait for DOM ready
document.addEventListener('DOMContentLoaded', function() {
  const hiddenFilters = document.createElement('div');
  hiddenFilters.style.display = 'none';
  hiddenFilters.innerHTML = '<select id="teacherTenantFilter"><option value="">Semua Sekolah</option></select>';
  document.body.appendChild(hiddenFilters);
});

const setEl = (id, val) => {
    const el = document.getElementById(id);
    if (el) {
        el.textContent = val;
        el.classList.remove('skeleton-loader', 'skeleton-text-lg');
    }
};

function checkAuth401403(response) {
    if (response.status === 401 || response.status === 403) {
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        window.location.replace('login.html');
        return true;
    }
    return false;
}

let currentTeacherId = null;
let currentRuleId = null;
let currentPage = 1;
let totalPages = 1;
let pageLimit = 10;
let currentMapContext = 'edit'; // 'edit' atau 'add' — menentukan field mana yang diupdate oleh map/deteksi
async function loadScannerDevices() {
    const container = document.getElementById('devices-list');
    if (!container) return;

    container.innerHTML = '<div class="text-center py-8 text-gray-500"><i class="fas fa-spinner fa-spin text-xl mb-2"></i><p>Memuat data device...</p></div>';

    try {
        const response = await fetch('/api/scanner/devices', {
            headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
        });

        if (response.status === 401 || response.status === 403) {
            container.innerHTML = '<div class="text-center py-8 text-gray-500">Akses ditolak</div>';
            return;
        }

        const data = await response.json();

        if (data.success && data.data && data.data.length > 0) {
            container.innerHTML = data.data.map(device => `
                <div class="bg-white border border-gray-200 rounded-lg p-4 flex justify-between items-center">
                    <div>
                        <h5 class="font-medium text-gray-900">${device.school_name || '-'} - ${device.device_name || device.device_id}</h5>
                        <p class="text-sm text-gray-600">Status: ${device.status || 'Aktif'} | Total Scan: ${device.total_scans_today || device.total_scans || 0}</p>
                        ${device.last_scan_time ? `<p class="text-xs text-gray-500 mt-1">Scan Terakhir: ${new Date(device.last_scan_time).toLocaleString('id-ID')}</p>` : ''}
                        ${device.last_scan && !device.last_scan_time ? `<p class="text-xs text-gray-500 mt-1">Scan Terakhir: ${new Date(device.last_scan).toLocaleString('id-ID')}</p>` : ''}
                    </div>
                    <div class="flex items-center space-x-2">
                        <span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${device.status === 'active' ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'}">
                            ${device.status === 'active' ? 'Aktif' : device.status || 'Aktif'}
                        </span>
                    </div>
                </div>
            `).join('');
        } else {
            container.innerHTML = '<div class="text-center py-8 text-gray-500">Belum ada device terdaftar</div>';
        }
    } catch (error) {
        console.error('Error loading scanner devices:', error);
        container.innerHTML = '<div class="text-center py-8 text-red-500">Error memuat device</div>';
    }
}

async function loadQRLogs() {
    const tbody = document.getElementById('qr-logs-table');
    if (!tbody) return;

    tbody.innerHTML = '<tr><td colspan="5" class="px-4 py-8 text-center text-gray-500"><i class="fas fa-spinner fa-spin mr-2"></i>Memuat logs...</td></tr>';

    try {
        const response = await fetch('/api/scanner/attendance/logs?limit=50', {
            headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
        });

        if (response.status === 401 || response.status === 403) {
            tbody.innerHTML = '<tr><td colspan="5" class="px-4 py-8 text-center text-gray-500">Akses ditolak</td></tr>';
            return;
        }

        const data = await response.json();

        if (data.success && data.data && data.data.length > 0) {
            tbody.innerHTML = data.data.map(log => `
                <tr class="hover:bg-gray-50">
                    <td class="px-4 py-3 text-sm text-gray-900">${log.teacher_name || '-'}</td>
                    <td class="px-4 py-3 text-sm text-gray-500">${log.school_name || '-'}</td>
                    <td class="px-4 py-3 text-sm text-gray-500">${log.device_name || log.device_id || '-'}</td>
                    <td class="px-4 py-3 text-sm text-gray-500">${log.waktu_scan ? new Date(log.waktu_scan).toLocaleString('id-ID') : '-'}</td>
                    <td class="px-4 py-3 text-sm">
                        <span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${log.sync_status === 'synced' ? 'bg-green-100 text-green-800' : 'bg-yellow-100 text-yellow-800'}">
                            ${log.sync_status === 'synced' ? 'Tersinkron' : log.sync_status || '-'}
                        </span>
                    </td>
                </tr>
            `).join('');
        } else {
            tbody.innerHTML = '<tr><td colspan="5" class="px-4 py-8 text-center text-gray-500">Belum ada log scanner</td></tr>';
        }
    } catch (error) {
        console.error('Error loading QR logs:', error);
        tbody.innerHTML = '<tr><td colspan="5" class="px-4 py-8 text-center text-red-500">Error memuat logs</td></tr>';
    }
}

let currentEmailFolder = 'sent';
let currentEmailPage = 1;
const EMAIL_PAGE_LIMIT = 20;

async function loadEmailList(folder = 'sent', page = 1) {
    currentEmailFolder = folder;
    currentEmailPage = page;
    const list = document.getElementById('emailList');
    if (!list) return;

    list.innerHTML = '<div class="px-3 py-6 text-center text-gray-500 text-sm"><i class="fas fa-spinner fa-spin mr-2"></i>Memuat email...</div>';

    const search = document.getElementById('emailSearch')?.value || '';

    const params = new URLSearchParams({
        folder,
        page: page.toString(),
        limit: EMAIL_PAGE_LIMIT.toString(),
        search
    });

    try {
        const response = await fetch(`/api/admin/emails?${params.toString()}`, {
            headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
        });

        if (response.status === 401 || response.status === 403) {
            list.innerHTML = '<div class="px-3 py-6 text-center text-gray-500 text-sm">Akses ditolak</div>';
            return;
        }

        const json = await response.json();

        if (json.success && json.data && json.data.length > 0) {
            list.innerHTML = json.data.map(email => `
                <div onclick="viewEmailDetail(${email.id})" class="px-3 py-3 cursor-pointer hover:bg-gray-50 border-b border-gray-100 last:border-b-0 ${email.is_read ? '' : 'bg-blue-50'}">
                    <div class="flex items-center justify-between mb-1">
                        <span class="text-sm font-medium text-gray-900 truncate mr-2">${escapeHtml(email.to_email)}</span>
                        <span class="text-xs text-gray-500 whitespace-nowrap">${formatEmailDate(email.created_at)}</span>
                    </div>
                    <div class="text-sm text-gray-700 font-medium truncate mb-1">${escapeHtml(email.subject || '(Tanpa Subjek)')}</div>
                    <div class="text-xs text-gray-500 truncate">${escapeHtml(email.body_text || '')}</div>
                    <div class="flex items-center gap-2 mt-1">
                        <span class="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${email.status === 'sent' ? 'bg-green-100 text-green-800' : email.status === 'failed' ? 'bg-red-100 text-red-800' : email.status === 'draft' ? 'bg-yellow-100 text-yellow-800' : 'bg-gray-100 text-gray-800'}">
                            ${email.status === 'sent' ? 'Terkirim' : email.status === 'failed' ? 'Gagal' : email.status === 'draft' ? 'Draft' : email.status}
                        </span>
                        ${email.has_attachments ? '<span class="text-xs text-gray-500"><i class="fas fa-paperclip mr-1"></i>Lampiran</span>' : ''}
                    </div>
                </div>
            `).join('');
        } else {
            list.innerHTML = '<div class="px-3 py-6 text-center text-gray-500 text-sm">Tidak ada email di folder ini</div>';
        }
    } catch (error) {
        console.error('Error loading email list:', error);
        list.innerHTML = '<div class="px-3 py-6 text-center text-red-500 text-sm">Error memuat email</div>';
    }
}

async function viewEmailDetail(emailId) {
    const detail = document.getElementById('emailDetail');
    if (!detail) return;

    detail.innerHTML = '<div class="text-center text-gray-500 py-12"><i class="fas fa-spinner fa-spin mr-2"></i>Memuat detail email...</div>';

    try {
        const response = await fetch(`/api/admin/emails/${emailId}`, {
            headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
        });

        if (response.status === 401 || response.status === 403) {
            detail.innerHTML = '<div class="text-center text-gray-500 py-12">Akses ditolak</div>';
            return;
        }

        const json = await response.json();

        if (json.success && json.data) {
            const email = json.data;
            detail.innerHTML = `
                <div class="border-b border-gray-100 pb-4 mb-4">
                    <div class="flex items-start justify-between mb-3">
                        <h4 class="text-lg font-semibold text-gray-900">${escapeHtml(email.subject || '(Tanpa Subjek)')}</h4>
                        <span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${email.status === 'sent' ? 'bg-green-100 text-green-800' : email.status === 'failed' ? 'bg-red-100 text-red-800' : email.status === 'draft' ? 'bg-yellow-100 text-yellow-800' : 'bg-gray-100 text-gray-800'}">
                            ${email.status === 'sent' ? 'Terkirim' : email.status === 'failed' ? 'Gagal' : email.status === 'draft' ? 'Draft' : email.status}
                        </span>
                    </div>
                    <div class="grid grid-cols-1 md:grid-cols-2 gap-2 text-sm text-gray-600">
                        <div><span class="font-medium">Dari:</span> ${escapeHtml(email.from_email)}</div>
                        <div><span class="font-medium">Kepada:</span> ${escapeHtml(email.to_email)}</div>
                        ${email.cc ? `<div><span class="font-medium">CC:</span> ${escapeHtml(email.cc)}</div>` : ''}
                        ${email.bcc ? `<div><span class="font-medium">BCC:</span> ${escapeHtml(email.bcc)}</div>` : ''}
                        <div><span class="font-medium">Kategori:</span> ${email.category || '-'}</div>
                        <div><span class="font-medium">Dibuat:</span> ${new Date(email.created_at).toLocaleString('id-ID')}</div>
                        ${email.sent_at ? `<div><span class="font-medium">Dikirim:</span> ${new Date(email.sent_at).toLocaleString('id-ID')}</div>` : ''}
                    </div>
                    ${email.error_message ? `<div class="mt-3 p-3 bg-red-50 border border-red-200 rounded-md text-sm text-red-700"><strong>Error:</strong> ${escapeHtml(email.error_message)}</div>` : ''}
                </div>
                <div class="prose max-w-none">
                    <div class="text-sm text-gray-700 leading-relaxed whitespace-pre-wrap">${email.body_html || escapeHtml(email.body_text || 'Tidak ada isi')}</div>
                </div>
            `;
        } else {
            detail.innerHTML = '<div class="text-center text-gray-500 py-12">Email tidak ditemukan</div>';
        }
    } catch (error) {
        console.error('Error loading email detail:', error);
        detail.innerHTML = '<div class="text-center text-red-500 py-12">Error memuat detail email</div>';
    }
}

function switchEmailFolder(folder) {
    document.querySelectorAll('[id^="folder-"]').forEach(btn => {
        btn.classList.remove('bg-blue-50', 'text-blue-700');
        btn.classList.add('text-gray-700', 'hover:bg-gray-100');
    });
    const activeBtn = document.getElementById('folder-' + folder);
    if (activeBtn) {
        activeBtn.classList.remove('text-gray-700', 'hover:bg-gray-100');
        activeBtn.classList.add('bg-blue-50', 'text-blue-700');
    }
    loadEmailList(folder, 1);
}

function refreshEmailList() {
    loadEmailList(currentEmailFolder, currentEmailPage);
}

function openComposeModal() {
    const modal = document.getElementById('composeEmailModal');
    if (modal) {
        modal.classList.remove('hidden');
        modal.classList.add('show');
    }
}

function closeComposeModal() {
    const modal = document.getElementById('composeEmailModal');
    if (modal) {
        modal.classList.add('hidden');
        modal.classList.remove('show');
    }
}

async function sendComposedEmail() {
    const to = document.getElementById('composeTo')?.value?.trim();
    const cc = document.getElementById('composeCc')?.value?.trim();
    const bcc = document.getElementById('composeBcc')?.value?.trim();
    const subject = document.getElementById('composeSubject')?.value?.trim();
    const body = document.getElementById('composeBody')?.value?.trim();

    if (!to || !subject || !body) {
        alert('Penerima, subjek, dan isi email diperlukan');
        return;
    }

    try {
        const response = await fetch('/api/admin/emails/send', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}`
            },
            body: JSON.stringify({ to, cc, bcc, subject, body })
        });

        const json = await response.json();

        if (json.success) {
            alert('Email berhasil dikirim');
            closeComposeModal();
            document.getElementById('composeTo').value = '';
            document.getElementById('composeCc').value = '';
            document.getElementById('composeBcc').value = '';
            document.getElementById('composeSubject').value = '';
            document.getElementById('composeBody').value = '';
            refreshEmailList();
        } else {
            alert('Gagal mengirim email: ' + json.message);
        }
    } catch (error) {
        console.error('Send email error:', error);
        alert('Error mengirim email');
    }
}

async function saveDraft() {
    const to = document.getElementById('composeTo')?.value?.trim();
    const cc = document.getElementById('composeCc')?.value?.trim();
    const bcc = document.getElementById('composeBcc')?.value?.trim();
    const subject = document.getElementById('composeSubject')?.value?.trim();
    const body = document.getElementById('composeBody')?.value?.trim();

    if (!to && !subject && !body) {
        alert('Draft kosong');
        return;
    }

    try {
        const response = await fetch('/api/admin/emails/draft', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}`
            },
            body: JSON.stringify({ to, cc, bcc, subject, body })
        });

        const json = await response.json();

        if (json.success) {
            alert('Draft tersimpan');
            closeComposeModal();
            document.getElementById('composeTo').value = '';
            document.getElementById('composeCc').value = '';
            document.getElementById('composeBcc').value = '';
            document.getElementById('composeSubject').value = '';
            document.getElementById('composeBody').value = '';
            refreshEmailList();
        } else {
            alert('Gagal menyimpan draft: ' + json.message);
        }
    } catch (error) {
        console.error('Save draft error:', error);
        alert('Error menyimpan draft');
    }
}

function formatEmailDate(dateString) {
    if (!dateString) return '-';
    const date = new Date(dateString);
    const now = new Date();
    const diff = now - date;
    const days = Math.floor(diff / (1000 * 60 * 60 * 24));

    if (days === 0) {
        return date.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    } else if (days === 1) {
        return 'Kemarin';
    } else if (days < 7) {
        return days + ' hari lalu';
    } else {
        return date.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });
    }
}

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

window.loadEmailList = loadEmailList;
window.viewEmailDetail = viewEmailDetail;
window.switchEmailFolder = switchEmailFolder;
window.refreshEmailList = refreshEmailList;
window.openComposeModal = openComposeModal;
window.closeComposeModal = closeComposeModal;
window.sendComposedEmail = sendComposedEmail;
window.saveDraft = saveDraft;
window.loadTenantLocations = fetchTenantLocations;
window.updateToggleVisual = updateToggleVisual;
window.showAddTenantModal = function () {
    const modal = document.getElementById('addTenantModal');
    if (modal) modal.classList.remove('hidden');
};

document.addEventListener('DOMContentLoaded', () => {
    // ==========================================
    // 1. LOGIKA TOMBOL OTOMATIS (AUTO DETECT)
    // ==========================================
    const modalDetectBtn = document.getElementById('autoDetectModalBtn');

    if (modalDetectBtn) {
        modalDetectBtn.addEventListener('click', function () {
            if (!navigator.geolocation) {
                alert('Browser Anda tidak mendukung fitur Geolocation.');
                return;
            }

            // Ubah status tombol menjadi loading
            const originalHTML = this.innerHTML;
            this.innerHTML = '<i class="fas fa-spinner fa-spin mr-2"></i>Mendeteksi...';
            this.disabled = true;

            // Ubah status teks petunjuk di bawah tombol
            const statusContainer = document.getElementById('locationStatus');
            if (statusContainer) {
                statusContainer.innerHTML = '<i class="fas fa-spinner fa-spin mr-1"></i> Menghubungi satelit GPS perangkat Anda...';
            }

            navigator.geolocation.getCurrentPosition(
                (position) => {
                    const lat = position.coords.latitude.toFixed(6);
                    const lng = position.coords.longitude.toFixed(6);

                    const latInput = document.getElementById('latitudeInput');
                    const lngInput = document.getElementById('longitudeInput');
                    const previewContainer = document.getElementById('coordinatePreview');
                    const accuracyCheck = document.getElementById('coordinateAccuracy');

                    // Masukkan data koordinat langsung ke dalam input form modal
                    if (latInput && lngInput) {
                        latInput.value = lat;
                        lngInput.value = lng;

                        // Trigger event 'input' agar fungsi peta di bawah langsung membaca perubahannya
                        latInput.dispatchEvent(new Event('input', { bubbles: true }));
                        lngInput.dispatchEvent(new Event('input', { bubbles: true }));
                    }

                    if (previewContainer) {
                        previewContainer.innerHTML = `<span class="text-blue-600 font-bold">${lat}, ${lng}</span>`;
                    }

                    if (accuracyCheck) {
                        accuracyCheck.classList.remove('hidden');
                    }

                    if (statusContainer) {
                        statusContainer.innerHTML = `<i class="fas fa-check-circle text-green-600 mr-1"></i> Lokasi berhasil disalin ke form modal!`;
                    }

                    this.innerHTML = originalHTML;
                    this.disabled = false;
                },
                (error) => {
                    this.innerHTML = originalHTML;
                    this.disabled = false;

                    if (statusContainer) {
                        statusContainer.innerHTML = `<i class="fas fa-exclamation-triangle text-red-500 mr-1"></i> Gagal: ${error.message}`;
                    }

                    if (error.code === 1) {
                        alert('Akses GPS ditolak. Tolong izinkan hak akses lokasi pada pengaturan browser Anda.');
                    } else {
                        alert(`Gagal mendeteksi koordinat perangkat: ${error.message}`);
                    }
                },
                { enableHighAccuracy: true, timeout: 10000 }
            );
        });
    }

    // ==========================================
    // 2. LOGIKA SINKRONISASI REAL-TIME INPUT -> PETA
    // ==========================================
    const latInput = document.getElementById('latitudeInput');
    const lngInput = document.getElementById('longitudeInput');

    if (latInput && lngInput) {
        function liveSyncFormToMap() {
            const lat = parseFloat(latInput.value);
            const lng = parseFloat(lngInput.value);

            // Validasi standar koordinat bumi
            if (!isNaN(lat) && !isNaN(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {

                // A. JIKA MENGGUNAKAN LEAFLET.JS
                if (typeof map !== 'undefined' && map !== null) {
                    if (typeof marker !== 'undefined' && marker !== null) {
                        marker.setLatLng([lat, lng]);
                    } else if (typeof mapMarker !== 'undefined' && mapMarker !== null) {
                        mapMarker.setLatLng([lat, lng]);
                    }

                    // Bergerak dinamis mengikuti rute koordinat baru
                    map.panTo([lat, lng]);

                    // Memaksa rendering ulang map agar tidak patah/blank saat modal dibuka-tutup
                    setTimeout(() => map.invalidateSize(), 50);
                }

                // B. JIKA MENGGUNAKAN GOOGLE MAPS
                else if (typeof google !== 'undefined' && typeof google.maps !== 'undefined') {
                    const newLatLng = new google.maps.LatLng(lat, lng);

                    if (typeof marker !== 'undefined' && typeof marker.setPosition === 'function') {
                        marker.setPosition(newLatLng);
                    }

                    if (typeof map !== 'undefined' && typeof map.panTo === 'function') {
                        map.panTo(newLatLng);
                    }
                }
            }
        }

        // Dengarkan ketikan manual pengguna (Karakter demi karakter)
        latInput.addEventListener('input', liveSyncFormToMap);
        lngInput.addEventListener('input', liveSyncFormToMap);

        // Dengarkan pengisian otomatis dari sistem (Termasuk fungsi dispatchEvent di atas)
        latInput.addEventListener('change', liveSyncFormToMap);
        lngInput.addEventListener('change', liveSyncFormToMap);
    }
});

// Load attendance logs when switching to attendance tab (handled in showTab)
// Removed auto-call on DOMContentLoaded to prevent premature API calls before auth is ready

async function fetchDashboardData() {
    try {
        const response = await fetch('/api/admin/summary', {
            headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
        });

        if (response.status === 401 || response.status === 403) {
            localStorage.removeItem('token');
            localStorage.removeItem('user');
            // window.location.replace("login.html");
            return;
        }

        const res = await response.json();

        if (res.success) {
            const d = res.data;
            setEl('totalTeachers', d.totalTeachers ?? 0);
            setEl('todayAttendance', d.activeToday ?? 0);
            setEl('lateCount', d.lateToday ?? 0);
            setEl('scannerStatus', 'Online');
            setEl('accountWithCount', d.teachersWithAccount ?? 0);
            setEl('accountWithoutCount', d.teachersWithoutAccount ?? 0);
        } else {
            // Clear loading animation even on error
            setEl('totalTeachers', 0);
            setEl('todayAttendance', 0);
            setEl('lateCount', 0);
            setEl('scannerStatus', 'Error');
            setEl('accountWithCount', 0);
            setEl('accountWithoutCount', 0);
        }
    } catch (error) {
        console.error('Dashboard fetch error:', error);
        setEl('totalTeachers', 0);
        setEl('todayAttendance', 0);
        setEl('lateCount', 0);
        setEl('scannerStatus', 'OFF');
    }
}

async function fetchTeachers(page = 1) {
    try {
        const tenantId = window.teacherTenantFilterValue || window.tenantId || (JSON.parse(localStorage.getItem('user') || '{}'))?.tenant_id || (JSON.parse(localStorage.getItem('user') || '{}'))?.assignments?.[0]?.tenant_id || '';
        const statusKepegawaian = window.teacherStatusFilterValue || '';
        const search = window.teacherSearchValue || '';

        let url = '/api/admin/teachers?page=' + page + '&limit=' + pageLimit;
        if (tenantId) url += '&tenant_id=' + tenantId;
        if (statusKepegawaian) url += '&status_kepegawaian=' + encodeURIComponent(statusKepegawaian);
        if (search) url += '&search=' + encodeURIComponent(search);

        const response = await fetch(url, {
            headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
        });

        if (response.status === 401 || response.status === 403) {
            localStorage.removeItem('token');
            localStorage.removeItem('user');
            // window.location.replace("login.html");
            return;
        }

        const res = await response.json();

        if (res.success) {
            console.log('Teachers data received:', res.data);
            const items = Array.isArray(res.data) ? res.data : (res.data ? [res.data] : []);
            console.log('Teachers items count:', items.length);

            // AMAN: Menggunakan Optional Chaining (?.) dan nilai cadangan jika pagination undefined
            currentPage = res.pagination?.page || page;
            totalPages = res.pagination?.totalPages || 1;

            const tbody = document.getElementById('teachersTable');
            console.log('Teachers tbody found:', !!tbody);

            if (tbody) {
                tbody.innerHTML = items.map(t => `
          <tr class="hover:bg-gray-50">
            <td class="px-6 py-4">
              <input type="checkbox" class="teacher-checkbox" value="${t.id}" onchange="updateSelectAll()">
            </td>
            <td class="px-6 py-4 text-sm text-gray-900">${t.nama || '-'}</td>
            <td class="px-6 py-4 text-sm text-gray-500">${t.nik || '-'}</td>
            <td class="px-6 py-4 text-sm text-gray-500">${t.nip || '-'}</td>
            <td class="px-6 py-4 text-sm text-gray-500">${t.status_kepegawaian || '-'}</td>
            <td class="px-6 py-4 text-sm text-gray-500">
              <div class="max-w-xs truncate" title="${Array.isArray(t.assignments)
                        ? t.assignments.map(a => a.nama_sekolah || a.tenant_id).join(', ')
                        : (typeof t.assignments === 'string' ? t.assignments : 'Belum ditugaskan')
                    }">
                ${Array.isArray(t.assignments)
                        ? t.assignments.map(a => a.nama_sekolah || a.tenant_id).join(', ')
                        : (typeof t.assignments === 'string' ? t.assignments : 'Belum ditugaskan')
                    }
              </div>
            </td>
            <td class="px-6 py-4 text-sm">
              <span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${t.status_aktif ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'}">
                ${t.status_aktif ? 'Aktif' : 'Nonaktif'}
              </span>
            </td>
            <td class="px-6 py-4 text-sm space-x-2">
              <button onclick="showMutasiTeachersModal(${t.id}, '${(t.nama || '-').replace(/'/g, "\\'")}', '${Array.isArray(t.assignments) ? t.assignments.map(a => a.nama_sekolah || a.tenant_id).join(', ') : (typeof t.assignments === 'string' ? t.assignments : '-')}', '${Array.isArray(t.assignments) ? t.assignments.map(a => a.tenant_id).join(',') : (typeof t.assignments === 'string' ? t.assignments.split(',')[0]?.split(':')[0] || '' : '')}')" class="inline-flex items-center p-1.5 text-purple-600 hover:text-purple-800 hover:bg-purple-50 rounded-md transition-colors duration-150" title="Mutasi">
                <i class="fas fa-exchange-alt text-sm"></i>
              </button>
              <button onclick="createUser(${t.id})" class="inline-flex items-center p-1.5 text-green-600 hover:text-green-800 hover:bg-green-50 rounded-md transition-colors duration-150" title="Buat User">
                <i class="fas fa-user-plus text-sm"></i>
              </button>
              <button onclick="editTeacher(${t.id})" class="inline-flex items-center p-1.5 text-blue-600 hover:text-blue-800 hover:bg-blue-50 rounded-md transition-colors duration-150" title="Edit">
                <i class="fas fa-edit text-sm"></i>
              </button>
              <button onclick="deleteTeacher(${t.id})" class="inline-flex items-center p-1.5 text-red-600 hover:text-red-800 hover:bg-red-50 rounded-md transition-colors duration-150" title="Hapus">
                <i class="fas fa-trash text-sm"></i>
              </button>
            </td>
          </tr>
        `).join('');
            }

            // AMAN: Mengirimkan objek cadangan kosong {} jika res.pagination tidak ada
            updatePaginationControls(res.pagination || { page: currentPage, totalPages: totalPages });

            console.log('Teachers table updated with', items.length, 'rows for page', currentPage);
        }
    } catch (error) {
        console.error('Teachers fetch error:', error);
    }
}

function handleTeacherSearch(event) {
    const searchValue = event.target.value.trim();
    window.teacherSearchValue = searchValue;
    fetchTeachers(1);
}

function handleStudentSearch(event) {
    const searchValue = event.target.value.trim();
    window.studentSearchValue = searchValue;
    loadStudents(1);
}

async function fetchRules() {
    try {
        const response = await fetch('/api/admin/rules', {
            headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
        });

        if (response.status === 401 || response.status === 403) {
            localStorage.removeItem('token');
            localStorage.removeItem('user');
            // window.location.replace("login.html");
            return;
        }

        const res = await response.json();

        if (res.success) {
            console.log('Rules data received:', res.data);
            const items = Array.isArray(res.data) ? res.data : (res.data ? [res.data] : []);
            console.log('Rules items count:', items.length);
            const container = document.getElementById('attendanceRules');
            console.log('Rules container found:', !!container);

            if (items.length === 0) {
                container.innerHTML = `
              <div class="text-center py-12">
                <i class="fas fa-clock text-4xl text-gray-400 mb-4"></i>
                <p class="text-gray-600">Belum ada aturan absensi</p>
                <button onclick="showAddRuleModal()" class="mt-4 inline-flex items-center px-4 py-2 bg-blue-600 border border-transparent rounded-md text-sm font-medium text-white hover:bg-blue-700">
                  <i class="fas fa-plus mr-2"></i>
                  Tambah Aturan Pertama
                </button>
              </div>
            `;
            } else {
                container.innerHTML = items.map(rule => `
              <div class="bg-white border border-gray-200 rounded-lg p-4">
                <div class="flex items-center justify-between">
                  <div>
                    <h5 class="font-medium text-gray-900">${rule.tenant_id === 'DEFAULT' ? 'Default' : rule.tenant_id} - ${rule.tipe}</h5>
                    <p class="text-sm text-gray-600">Jam: ${rule.jam_mulai} - ${rule.jam_selesai}</p>
                    <p class="text-sm text-gray-600">Status: ${rule.status_log === 'tepat_waktu' ? 'Tepat Waktu' : 'Terlambat'}</p>
                    ${rule.keterangan ? `<p class="text-sm text-gray-500">${rule.keterangan}</p>` : ''}
                  </div>
                  <div class="flex space-x-2">
                    <button onclick="editRule(${rule.id})" class="text-blue-600 hover:text-blue-800">
                      <i class="fas fa-edit"></i>
                    </button>
                    <button onclick="deleteRule(${rule.id})" class="text-red-600 hover:text-red-800">
                      <i class="fas fa-trash"></i>
                    </button>
                  </div>
                </div>
              </div>
            `).join('');
            }
            console.log('Rules container updated with', items.length, 'rules');
        }
    } catch (error) {
        console.error('Rules fetch error:', error);
    }
}

async function fetchAttendanceLogs() {
    try {
        const response = await fetch('/api/admin/attendance-logs', {
            headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
        });

        if (response.status === 401 || response.status === 403) {
            localStorage.removeItem('token');
            localStorage.removeItem('user');
            // window.location.replace("login.html");
            return;
        }

        const res = await response.json();

        if (res.success) {
          const items = Array.isArray(res.data) ? res.data : (res.data ? [res.data] : []);
          const tbody = document.getElementById('attendanceTable');
          tbody.innerHTML = items.map(a => {
            const jenisDisplay = a.jenis || (a.status === 'tepat_waktu' ? 'Masuk' : 'Pulang');
            return `<tr class="hover:bg-gray-50">
              <td class="px-6 py-4 text-sm text-gray-900">${a.nama || '-'}</td>
              <td class="px-6 py-4 text-sm text-gray-500">${a.nip || '-'}</td>
              <td class="px-6 py-4 text-sm text-gray-500">${jenisDisplay}</td>
              <td class="px-6 py-4 text-sm text-gray-500">${new Date(a.waktu_scan).toLocaleString('id-ID')}</td>
              <td class="px-6 py-4 text-sm">
                <span class="px-2 py-1 rounded-full text-xs ${a.status === 'tepat_waktu' ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'}">
                  ${a.status === 'tepat_waktu' ? 'Tepat Waktu' : 'Terlambat'}
                </span>
              </td>
              <td class="px-6 py-4 text-sm text-gray-500">${a.metode || '-'}</td>
            </tr>`;
          }).join('');
        }
      } catch (error) {
        console.error('Attendance logs fetch error:', error);
      }
    }

    window.loadAttendanceLogs = fetchAttendanceLogs;

    // ============================================================
    // MANUAL ATTENDANCE
    // ============================================================
    async function openManualAttendanceModal() {
        const modal = document.getElementById('manualAttendanceModal');
        const teacherSearch = document.getElementById('manualTeacherSearch');
        const teacherIdInput = document.getElementById('manualTeacherId');
        const teacherResults = document.getElementById('manualTeacherResults');
        const tenantSelect = document.getElementById('manualTenantId');
        const statusPreview = document.getElementById('manualStatusPreview');
        const statusText = document.getElementById('manualStatusText');
        const form = document.getElementById('manualAttendanceForm');

        if (!modal || !teacherSearch || !teacherIdInput || !teacherResults || !tenantSelect) return;

        teacherSearch.value = '';
        teacherIdInput.value = '';
        teacherResults.style.display = 'none';
        teacherResults.innerHTML = '';
        tenantSelect.innerHTML = '<option value="">-- Pilih Sekolah --</option>';
        const qrInput = document.getElementById('qrInput');
        if (qrInput) qrInput.value = '';
        if (statusPreview) { statusPreview.style.display = 'none'; statusText.textContent = ''; }
        if (form) form.reset();
        modal.style.display = 'flex';
        setManualMode('qr');

        // Get tenant_id from URL parameter (set by school-admin.html)
        const urlParams = new URLSearchParams(window.location.search);
        const urlTenantId = urlParams.get('tenant');

        try {
            // Pass tenant_id from URL to API so backend returns all tenants (for admin) or filters correctly (for guru)
            const apiUrl = urlTenantId ? `/api/admin/tenants?tenant_id=${encodeURIComponent(urlTenantId)}` : '/api/admin/tenants';
            const tenantRes = await fetch(apiUrl, {
                headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
            });
            const tenantJson = await tenantRes.json();
            if (tenantJson.success && Array.isArray(tenantJson.data)) {
                tenantJson.data.forEach(t => {
                    const opt = document.createElement('option');
                    opt.value = t.tenant_id;
                    opt.textContent = t.nama_sekolah || t.tenant_id;
                    tenantSelect.appendChild(opt);
                });

                // Pre-select tenant from URL if available
                if (urlTenantId) {
                    tenantSelect.value = urlTenantId;
                }
            }
        } catch (e) {
            console.error('Failed to load tenants for manual attendance:', e);
        }

        // Load teachers filtered by selected tenant
        await loadManualTeachers(tenantSelect.value);

        // Add event listener for tenant change
        tenantSelect.onchange = () => {
            teacherSearch.value = '';
            teacherIdInput.value = '';
            teacherResults.style.display = 'none';
            teacherResults.innerHTML = '';
            loadManualTeachers(tenantSelect.value);
        };

        // Teacher search with debounce
        let searchDebounce = null;
        teacherSearch.addEventListener('input', (e) => {
            clearTimeout(searchDebounce);
            searchDebounce = setTimeout(() => {
                const query = e.target.value.trim();
                if (query.length >= 2) {
                    searchManualTeachers(query, tenantSelect.value);
                } else if (query.length === 0) {
                    teacherResults.style.display = 'none';
                    teacherResults.innerHTML = '';
                }
            }, 300);
        });

        // Show results when focusing on search input (if there's a value)
        teacherSearch.addEventListener('focus', () => {
            if (teacherSearch.value.trim().length >= 2) {
                teacherResults.style.display = 'block';
            }
        });
    }

    // Click outside handler for teacher search results (added once)
    if (!window.__manualTeacherClickOutsideHandler) {
        window.__manualTeacherClickOutsideHandler = (e) => {
            const teacherSearch = document.getElementById('manualTeacherSearch');
            const teacherResults = document.getElementById('manualTeacherResults');
            if (teacherSearch && teacherResults && !teacherSearch.contains(e.target) && !teacherResults.contains(e.target)) {
                teacherResults.style.display = 'none';
            }
        };
        document.addEventListener('click', window.__manualTeacherClickOutsideHandler);
    }

    async function loadManualTeachers(tenantId) {
        const teacherResults = document.getElementById('manualTeacherResults');
        const teacherIdInput = document.getElementById('manualTeacherId');
        const teacherSearch = document.getElementById('manualTeacherSearch');
        
        if (!tenantId) {
            teacherResults.style.display = 'none';
            teacherResults.innerHTML = '';
            return;
        }

        try {
            const params = new URLSearchParams({
                limit: '50',
                tenant_id: tenantId
            });
            const teacherRes = await fetch(`/api/admin/teachers?${params.toString()}`, {
                headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
            });
            const teacherJson = await teacherRes.json();
            if (teacherJson.success && Array.isArray(teacherJson.data) && teacherJson.data.length > 0) {
                teacherResults.innerHTML = teacherJson.data.map(t => `
                    <div class="teacher-result-item px-3 py-2 hover:bg-blue-50 cursor-pointer border-b border-gray-100 last:border-0" 
                         data-teacher-id="${t.id}" 
                         data-teacher-name="${escapeHtml(t.nama || `Guru #${t.id}`)}"
                         style="font-size: 0.9rem;">
                        ${escapeHtml(t.nama || `Guru #${t.id}`)}
                    </div>
                `).join('');

                // Add click handlers for each result
                teacherResults.querySelectorAll('.teacher-result-item').forEach(item => {
                    item.addEventListener('click', () => {
                        teacherIdInput.value = item.dataset.teacherId;
                        if (teacherSearch) teacherSearch.value = item.dataset.teacherName;
                        teacherResults.style.display = 'none';
                    });
                });
            } else {
                teacherResults.innerHTML = '<div class="px-3 py-2 text-gray-500 text-sm">Tidak ada guru ditemukan</div>';
            }
        } catch (e) {
            console.error('Failed to load teachers for manual attendance:', e);
            teacherResults.innerHTML = '<div class="px-3 py-2 text-red-500 text-sm">Error memuat data guru</div>';
        }
    }

    async function searchManualTeachers(query, tenantId) {
        const teacherResults = document.getElementById('manualTeacherResults');
        const teacherIdInput = document.getElementById('manualTeacherId');
        const teacherSearch = document.getElementById('manualTeacherSearch');
        
        if (!tenantId) {
            teacherResults.innerHTML = '<div class="px-3 py-2 text-gray-500 text-sm">Pilih sekolah terlebih dahulu</div>';
            teacherResults.style.display = 'block';
            return;
        }

        try {
            const params = new URLSearchParams({
                limit: '20',
                search: query,
                tenant_id: tenantId
            });
            const teacherRes = await fetch(`/api/admin/teachers?${params.toString()}`, {
                headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
            });
            const teacherJson = await teacherRes.json();
            if (teacherJson.success && Array.isArray(teacherJson.data) && teacherJson.data.length > 0) {
                teacherResults.innerHTML = teacherJson.data.map(t => `
                    <div class="teacher-result-item px-3 py-2 hover:bg-blue-50 cursor-pointer border-b border-gray-100 last:border-0" 
                         data-teacher-id="${t.id}" 
                         data-teacher-name="${escapeHtml(t.nama || `Guru #${t.id}`)}"
                         style="font-size: 0.9rem;">
                        ${escapeHtml(t.nama || `Guru #${t.id}`)}
                    </div>
                `).join('');

                teacherResults.querySelectorAll('.teacher-result-item').forEach(item => {
                    item.addEventListener('click', () => {
                        teacherIdInput.value = item.dataset.teacherId;
                        if (teacherSearch) teacherSearch.value = item.dataset.teacherName;
                        teacherResults.style.display = 'none';
                    });
                });
                teacherResults.style.display = 'block';
            } else {
                teacherResults.innerHTML = '<div class="px-3 py-2 text-gray-500 text-sm">Tidak ada guru ditemukan</div>';
                teacherResults.style.display = 'block';
            }
        } catch (e) {
            console.error('Failed to search teachers:', e);
            teacherResults.innerHTML = '<div class="px-3 py-2 text-red-500 text-sm">Error mencari guru</div>';
            teacherResults.style.display = 'block';
        }
    }

    window.openManualAttendanceModal = openManualAttendanceModal;
    window.closeManualAttendanceModal = closeManualAttendanceModal;
    window.decodeQR = decodeQR;
    window.decodeQRFromFile = decodeQRFromFile;
    window.startQRScan = startQRScan;
    window.stopQRScan = stopQRScan;
    window.setManualMode = setManualMode;
    window.submitManualAttendance = submitManualAttendance;
    window.submitManualAttendanceDirect = submitManualAttendanceDirect;
    window.previewManualAttendanceStatus = previewManualAttendanceStatus;

    function closeManualAttendanceModal() {
        const modal = document.getElementById('manualAttendanceModal');
        if (modal) modal.style.display = 'none';
    }

    async function previewManualAttendanceStatus() {
        const tenantId = document.getElementById('manualTenantId').value;
        const jenis = document.getElementById('manualJenis').value;
        const jam = document.getElementById('manualJam').value;
        const tanggal = document.getElementById('manualTanggal').value;
        const statusPreview = document.getElementById('manualStatusPreview');
        const statusText = document.getElementById('manualStatusText');

        if (!tenantId || !jenis || !jam || !tanggal || !statusPreview || !statusText) return;

        try {
            const scanDate = new Date(`${tanggal}T${jam}:00`);
            const userTimezone = 'Asia/Makassar';
            const dayName = new Intl.DateTimeFormat('id-ID', { weekday: 'long', timeZone: userTimezone }).format(scanDate);
            const timeFormatter = new Intl.DateTimeFormat('id-ID', {
                hour: '2-digit',
                minute: '2-digit',
                hour12: false,
                timeZone: userTimezone
            });
            const timeParts = timeFormatter.formatToParts(scanDate);
            const timeOnly = timeParts.find(p => p.type === 'hour').value + ':' + timeParts.find(p => p.type === 'minute').value;
            const tipeRule = jenis === 'masuk' ? 'Datang' : 'Pulang';

            const res = await fetch(`/api/admin/attendance/rules?tenant_id=${encodeURIComponent(tenantId)}&tipe=${encodeURIComponent(tipeRule)}&time=${encodeURIComponent(timeOnly)}&day=${encodeURIComponent(dayName)}`, {
                headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
            });
            const json = await res.json();
            if (json.success && json.data && json.data.length > 0) {
                const rule = json.data[0];
                statusText.textContent = rule.status_log === 'tepat_waktu' ? 'Tepat Waktu' : 'Terlambat';
                statusText.style.color = rule.status_log === 'tepat_waktu' ? '#16a34a' : '#d97706';
                statusPreview.style.display = 'block';
                statusPreview.style.background = rule.status_log === 'tepat_waktu' ? '#f0fdf4' : '#fffbeb';
                statusPreview.style.borderColor = rule.status_log === 'tepat_waktu' ? '#bbf7d0' : '#fde68a';
            } else {
                statusText.textContent = 'Terlambat (default)';
                statusText.style.color = '#d97706';
                statusPreview.style.display = 'block';
                statusPreview.style.background = '#fffbeb';
                statusPreview.style.borderColor = '#fde68a';
            }
        } catch (e) {
            console.error('Preview status error:', e);
        }
    }

    async function submitManualAttendance(event) {
        event.preventDefault();
        console.log('[MANUAL_ATTENDANCE] submitManualAttendance called');
        const teacherId = document.getElementById('manualTeacherId').value;
        const tenantId = document.getElementById('manualTenantId').value;
        const tanggal = document.getElementById('manualTanggal').value;
        const jam = document.getElementById('manualJam').value;
        const jenis = document.getElementById('manualJenis').value;
        const submitBtn = document.getElementById('manualAttendanceSubmit');

        console.log('[MANUAL_ATTENDANCE] Form data:', { teacherId, tenantId, tanggal, jam, jenis });

        if (!teacherId || !tenantId || !tanggal || !jam || !jenis) {
            Swal.fire('Error', 'Semua field wajib diisi', 'error');
            return;
        }

        const originalText = submitBtn.innerHTML;
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<i class="fas fa-spinner spinner" style="margin-right:0.5rem;"></i>Menyimpan...';

        try {
            console.log('[MANUAL_ATTENDANCE] Sending POST request...');
            const token = window.authToken || localStorage.getItem('token') || '';
            console.log('[MANUAL_ATTENDANCE] Token available:', !!token);
            const postBody = { teacher_id: parseInt(teacherId), tenant_id: tenantId, tanggal, jenis, jam };
            console.log('[MANUAL_ATTENDANCE] POST body:', postBody);
            const response = await fetch('/api/admin/attendance/manual', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify(postBody)
            });
            console.log('[MANUAL_ATTENDANCE] Response received:', response.status);

            const result = await response.json();
            if (result.success) {
                Swal.fire({ title: 'Berhasil', text: result.message, icon: 'success', confirmButtonColor: '#066e3a' });
                closeManualAttendanceModal();
                if (typeof window.loadAttendanceLogs === 'function') {
                    window.loadAttendanceLogs();
                }
            } else {
                Swal.fire({ title: 'Gagal', text: result.message, icon: 'error', confirmButtonColor: '#dc2626' });
            }
        } catch (error) {
            console.error('[MANUAL_ATTENDANCE] Error:', error);
            Swal.fire({ title: 'Error', text: 'Terjadi kesalahan jaringan: ' + error.message, icon: 'error', confirmButtonColor: '#dc2626' });
        } finally {
            submitBtn.disabled = false;
            submitBtn.innerHTML = originalText;
        }
    }

    document.addEventListener('DOMContentLoaded', () => {
        const manualFields = ['manualTenantId', 'manualJenis', 'manualJam', 'manualTanggal'];
        manualFields.forEach(id => {
            const el = document.getElementById(id);
            if (el) el.addEventListener('change', previewManualAttendanceStatus);
        });
    });

    async function decodeQR(qrStringOverride) {
        const teacherSelect = document.getElementById('manualTeacherId');
        const tenantSelect = document.getElementById('manualTenantId');
        const qrInput = document.getElementById('qrInput');
        const qrString = (qrStringOverride || '').trim() || (qrInput ? qrInput.value.trim() : '');

        if (!qrString) {
            Swal.fire({ title: 'Kosong', text: 'QR tidak terbaca', icon: 'warning', confirmButtonColor: '#d97706' });
            return;
        }

        try {
            const response = await fetch('/api/admin/attendance/qr-decode', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}`
                },
                body: JSON.stringify({ qr_string: qrString })
            });

            const result = await response.json();
            if (result.success && result.data) {
                const payload = result.data.original_payload;
                if (payload && payload.ts) {
                    const ts = new Date(payload.ts);
                    const userTimezone = 'Asia/Makassar';
                    const tanggal = ts.toLocaleDateString('en-CA', { timeZone: userTimezone });
                    const timeFormatter = new Intl.DateTimeFormat('id-ID', {
                        hour: '2-digit',
                        minute: '2-digit',
                        hour12: false,
                        timeZone: userTimezone
                    });
                    const timeParts = timeFormatter.formatToParts(ts);
                    const jam = timeParts.find(p => p.type === 'hour').value + ':' + timeParts.find(p => p.type === 'minute').value;
                    const tanggalEl = document.getElementById('manualTanggal');
                    const jamEl = document.getElementById('manualJam');
                    if (tanggalEl) tanggalEl.value = tanggal;
                    if (jamEl) jamEl.value = jam;
                }
                await submitManualAttendanceDirect(result.data);
            } else {
                Swal.fire({ title: 'Gagal', text: result.message || 'QR tidak dikenali', icon: 'error', confirmButtonColor: '#dc2626' });
            }
        } catch (error) {
            console.error('QR decode error:', error);
            Swal.fire({ title: 'Error', text: 'Terjadi kesalahan jaringan', icon: 'error', confirmButtonColor: '#dc2626' });
        }
    }

    async function submitManualAttendanceDirect(qrData) {
        const jenisSelect = document.getElementById('manualJenis');
        const submitBtn = document.getElementById('manualAttendanceSubmit');
        const jenis = jenisSelect ? jenisSelect.value : 'masuk';

        if (!qrData || !qrData.teacher_id) {
            Swal.fire({ title: 'Gagal', text: 'Data guru dari QR tidak valid', icon: 'error', confirmButtonColor: '#dc2626' });
            return;
        }

        const originalText = submitBtn ? submitBtn.innerHTML : '';
        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.innerHTML = '<i class="fas fa-spinner spinner" style="margin-right:0.5rem;"></i>Menyimpan...';
        }

        try {
            const tanggalEl = document.getElementById('manualTanggal');
            const jamEl = document.getElementById('manualJam');
            const tanggal = tanggalEl ? tanggalEl.value : '';
            const jam = jamEl ? jamEl.value : '';

            if (!tanggal || !jam) {
                Swal.fire({ title: 'Kurang Data', text: 'Tanggal atau jam tidak tersedia dari QR', icon: 'warning', confirmButtonColor: '#d97706' });
                return;
            }

            const response = await fetch('/api/admin/attendance/manual', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}`
                },
                body: JSON.stringify({
                    teacher_id: qrData.teacher_id,
                    tenant_id: qrData.tenant_id,
                    tanggal,
                    jam,
                    jenis
                })
            });

            const result = await response.json();
            if (result.success) {
                Swal.fire({ title: 'Berhasil', text: `Absensi manual ${jenis.toUpperCase()} untuk ${qrData.nama} berhasil disimpan`, icon: 'success', confirmButtonColor: '#066e3a' });
                closeManualAttendanceModal();
                if (typeof window.loadAttendanceLogs === 'function') {
                    window.loadAttendanceLogs();
                }
            } else {
                Swal.fire({ title: 'Gagal', text: result.message || 'Gagal menyimpan absensi', icon: 'error', confirmButtonColor: '#dc2626' });
            }
        } catch (error) {
            console.error('Direct attendance submit error:', error);
            Swal.fire({ title: 'Error', text: 'Terjadi kesalahan jaringan', icon: 'error', confirmButtonColor: '#dc2626' });
        } finally {
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.innerHTML = originalText;
            }
        }
    }

    function setManualMode(mode) {
        const modeQR = document.getElementById('manualModeQR');
        const modeForm = document.getElementById('manualModeForm');
        const btnQR = document.getElementById('btnModeQR');
        const btnForm = document.getElementById('btnModeForm');

        if (mode === 'qr') {
            if (modeQR) modeQR.style.display = 'block';
            if (modeForm) modeForm.style.display = 'none';
            if (btnQR) { btnQR.style.background = '#2563eb'; btnQR.style.color = 'white'; }
            if (btnForm) { btnForm.style.background = '#e2e8f0'; btnForm.style.color = '#334155'; }
        } else {
            if (modeQR) modeQR.style.display = 'none';
            if (modeForm) modeForm.style.display = 'block';
            if (btnQR) { btnQR.style.background = '#e2e8f0'; btnQR.style.color = '#334155'; }
            if (btnForm) { btnForm.style.background = '#2563eb'; btnForm.style.color = 'white'; }
        }
    }

    async function decodeQRFromFile(event) {
        const file = event.target.files[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = function(e) {
            const img = new Image();
            img.onload = function() {
                const canvas = document.createElement('canvas');
                canvas.width = img.width;
                canvas.height = img.height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0);
                const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
                const code = jsQR(imageData.data, imageData.width, imageData.height);
                if (code && code.data) {
                    Swal.fire({ title: 'QR Terbaca', text: 'QR code berhasil dibaca dari gambar', icon: 'success', confirmButtonColor: '#066e3a' });
                    decodeQR(code.data);
                } else {
                    Swal.fire({ title: 'Gagal', text: 'QR code tidak ditemukan dalam gambar', icon: 'error', confirmButtonColor: '#dc2626' });
                }
            };
            img.src = e.target.result;
        };
        reader.readAsDataURL(file);
        event.target.value = '';
    }

    let qrScanInterval = null;
    async function startQRScan() {
        const modal = document.getElementById('qrScannerModal');
        const video = document.getElementById('qrVideo');
        const canvas = document.getElementById('qrCanvas');
        if (!modal || !video || !canvas) return;

        try {
            const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
            video.srcObject = stream;
            modal.style.display = 'flex';

            const ctx = canvas.getContext('2d');
            qrScanInterval = setInterval(() => {
                if (video.readyState === video.HAVE_ENOUGH_DATA) {
                    canvas.width = video.videoWidth;
                    canvas.height = video.videoHeight;
                    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
                    const code = jsQR(imageData.data, imageData.width, imageData.height);
                    if (code && code.data) {
                        stopQRScan();
                        Swal.fire({ title: 'QR Terbaca', text: 'QR code berhasil discan', icon: 'success', confirmButtonColor: '#066e3a' });
                        decodeQR(code.data);
                    }
                }
            }, 500);
        } catch (error) {
            console.error('QR scan error:', error);
            Swal.fire({ title: 'Error', text: 'Gagal mengakses kamera. Pastikan kamera sudah diizinkan.', icon: 'error', confirmButtonColor: '#dc2626' });
            stopQRScan();
        }
    }

    function stopQRScan() {
        if (qrScanInterval) {
            clearInterval(qrScanInterval);
            qrScanInterval = null;
        }
        const video = document.getElementById('qrVideo');
        if (video && video.srcObject) {
            video.srcObject.getTracks().forEach(track => track.stop());
            video.srcObject = null;
        }
        const modal = document.getElementById('qrScannerModal');
        if (modal) modal.style.display = 'none';
    }

    async function fetchTenantLocations() {
      try {
        const response = await fetch('/api/admin/tenants', {
            headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
        });

        if (response.status === 401 || response.status === 403) {
            localStorage.removeItem('token');
            localStorage.removeItem('user');
            // window.location.replace("login.html");
            return;
        }

        const res = await response.json();

        if (res.success) {
            const items = Array.isArray(res.data) ? res.data : (res.data ? [res.data] : []);
            const container = document.getElementById('tenantLocations');

            if (items.length === 0) {
                container.innerHTML = '<p class="text-gray-500">Tidak ada data tenant</p>';
                return;
            }

            // Update stats
            document.getElementById('totalSchools').textContent = items.length;
            document.getElementById('configuredLocations').textContent = items.filter(t => t.latitude && t.longitude).length;
            // Gunakan truthy check karena nilai bisa true/false/1/0
            const centralCount = items.filter(t => t.use_central_rules).length;
            document.getElementById('usingCentralRules').textContent = centralCount;
            console.log('[TENANT LIST] Total sekolah:', items.length, 'Lokasi terkonfigurasi:', items.filter(t => t.latitude && t.longitude).length, 'Gunakan aturan pusat:', centralCount);

            container.innerHTML = items.map(tenant => `
            <div class="bg-white border border-gray-200 rounded-lg p-6 hover:shadow-md transition-shadow duration-200">
              <div class="flex items-start justify-between mb-4">
                <div class="flex-1">
                  <h5 class="text-lg font-semibold text-gray-900 mb-1">${tenant.nama_sekolah}</h5>
                  <p class="text-sm text-gray-600">ID: ${tenant.tenant_id}</p>
                </div>
                <div class="flex items-center space-x-3">
                  <label class="flex items-center cursor-pointer">
                    <span class="mr-2 text-sm text-gray-600">Aturan Pusat</span>
                    <div class="relative">
                      <input type="checkbox" class="sr-only toggle-checkbox" data-action="toggle-central" data-tenant-id="${tenant.tenant_id}" ${tenant.use_central_rules ? 'checked' : ''}>
                        <div class="w-11 h-6 bg-gray-200 rounded-full toggle-track transition-colors duration-200 pointer-events-none ${tenant.use_central_rules ? 'bg-blue-600' : 'bg-gray-200'}"></div>
                       <div class="absolute left-0.5 top-0.5 w-5 h-5 bg-white border border-gray-300 rounded-full toggle-thumb transition-transform duration-200 pointer-events-none ${tenant.use_central_rules ? 'translate-x-5' : 'translate-x-0'}"></div>
                    </div>
                  </label>
                </div>
              </div>

              <div class="grid grid-cols-1 md:grid-cols-4 gap-4 mb-4">
                <div>
                  <label class="block text-xs font-medium text-gray-500 mb-1">Latitude</label>
                  <div class="text-sm font-mono text-gray-900 bg-gray-50 px-3 py-2 rounded border">
                    ${tenant.latitude ? parseFloat(tenant.latitude).toFixed(6) : 'Belum diatur'}
                  </div>
                </div>
                <div>
                  <label class="block text-xs font-medium text-gray-500 mb-1">Longitude</label>
                  <div class="text-sm font-mono text-gray-900 bg-gray-50 px-3 py-2 rounded border">
                    ${tenant.longitude ? parseFloat(tenant.longitude).toFixed(6) : 'Belum diatur'}
                  </div>
                </div>
                <div>
                  <label class="block text-xs font-medium text-gray-500 mb-1">Radius</label>
                  <div class="text-sm font-mono text-gray-900 bg-gray-50 px-3 py-2 rounded border">
                    ${tenant.location_radius || 100}m
                  </div>
                </div>
                <div>
                  <label class="block text-xs font-medium text-gray-500 mb-1">Status</label>
                  <div class="text-sm text-gray-900">
                    ${tenant.latitude && tenant.longitude ? 'Aktif' : 'Tidak Aktif'}
                  </div>
                </div>
              </div>

              <div class="flex items-center justify-between pt-4 border-t border-gray-200">
                <div class="text-sm text-gray-600">
                  ${tenant.location_name ? `📍 ${tenant.location_name}` : 'Nama lokasi belum diatur'}
                </div>
                <div class="flex space-x-2">
                  <button data-action="auto-detect" data-tenant-id="${tenant.tenant_id}" class="inline-flex items-center px-3 py-2 border border-blue-300 rounded-md text-sm font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 focus:ring-2 focus:ring-offset-2 focus:ring-blue-500 transition-colors duration-200">
                    <i class="fas fa-crosshairs mr-2"></i>
                    Auto Detect
                  </button>
                  <button data-action="edit-location" data-tenant-id="${tenant.tenant_id}" class="inline-flex items-center px-3 py-2 border border-gray-300 rounded-md text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 focus:ring-2 focus:ring-offset-2 focus:ring-gray-500 transition-colors duration-200">
                    <i class="fas fa-edit mr-2"></i>
                    Edit
                  </button>
                </div>
              </div>
            </div>
          `).join('');

            // Attach event listeners to the newly created buttons
            attachLocationButtonListeners();
        }
    } catch (error) {
        console.error('Tenant locations fetch error:', error);
        document.getElementById('tenantLocations').innerHTML = '<p style="color: var(--error-color);">Error memuat data lokasi</p>';
    }
}

// Function to update toggle visual appearance
function updateToggleVisual(checkbox) {
    if (!checkbox) return;
    const track = checkbox.closest('.relative')?.querySelector('.toggle-track');
    const thumb = checkbox.closest('.relative')?.querySelector('.toggle-thumb');

    console.log('[TOGGLE] updateToggleVisual - checked:', checkbox.checked, {
        track: !!track,
        thumb: !!thumb
    });

    if (!track || !thumb) {
        console.warn('[TOGGLE] toggle-track or toggle-thumb not found');
        return;
    }

    if (checkbox.checked) {
        track.classList.remove('bg-gray-200');
        track.classList.add('bg-blue-600');
        thumb.classList.add('translate-x-5');
        thumb.classList.remove('translate-x-0');
    } else {
        track.classList.remove('bg-blue-600');
        track.classList.add('bg-gray-200');
        thumb.classList.remove('translate-x-5');
        thumb.classList.add('translate-x-0');
    }
}

// Function to update toggle visual appearance
function updateAllToggleVisuals() {
    document.querySelectorAll('[data-action="toggle-central"]').forEach(checkbox => {
        updateToggleVisual(checkbox);
    });
}

// Function to attach event listeners to location buttons
function attachLocationButtonListeners() {
    // Auto-detect buttons
    document.querySelectorAll('[data-action="auto-detect"]').forEach(button => {
        button.addEventListener('click', function () {
            const tenantId = this.getAttribute('data-tenant-id');
            autoDetectLocation(tenantId);
        });
    });

    // Edit location buttons
    document.querySelectorAll('[data-action="edit-location"]').forEach(button => {
        button.addEventListener('click', function () {
            const tenantId = this.getAttribute('data-tenant-id');
            editTenantLocation(tenantId);
        });
    });

    // Toggle central rule buttons
    document.querySelectorAll('[data-action="toggle-central"]').forEach(checkbox => {
        // Update visual on load
        updateToggleVisual(checkbox);

        // Listen for changes
        checkbox.addEventListener('change', function () {
            const tenantId = this.getAttribute('data-tenant-id');
            const isChecked = this.checked;
            updateToggleVisual(this);
            toggleCentralRule(tenantId, isChecked);
        });
    });
}

// Toggle central rule for a tenant
async function toggleCentralRule(tenantId, isChecked) {
    console.log('[TOGGLE] Pengguna mengubah toggle:', { tenantId, isChecked });
    showToast(`Mengubah aturan pusat...`, 'info');

    try {
        // Log sebelum request
        console.log('[TOGGLE] Mengirim PUT request ke /api/admin/tenants/', tenantId, {
            use_central_rules: isChecked
        });

        const response = await fetch(`/api/admin/tenants/${tenantId}`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}`
            },
            body: JSON.stringify({ use_central_rules: isChecked })
        });

        console.log('[TOGGLE] Response status:', response.status, response.statusText);

        if (response.status === 401 || response.status === 403) {
            console.warn('[TOGGLE] Token expired / unauthorized, redirecting ke login');
            localStorage.removeItem('token');
            localStorage.removeItem('user');
            // window.location.replace("login.html");
            return;
        }

        if (!response.ok) {
            throw new Error('Failed to update central rule setting');
        }

        const result = await response.json();
        console.log('[TOGGLE] Response body:', result);

        if (result.success) {
            console.log('[TOGGLE] ✅ Berhasil di update di server');
            showToast(`Aturan pusat ${isChecked ? 'diaktifkan' : 'dinonaktifkan'} untuk tenant terpilih`, 'success');

            // Refresh data untuk memastikan UI sinkron
            fetchTenantLocations();
        } else {
            console.warn('[TOGGLE] ❌ Gagal di server:', result.message);
            showToast(`Gagal ${isChecked ? 'mengaktifkan' : 'menonaktifkan'} aturan pusat`, 'error');
            // Revert checkbox
            const checkbox = document.querySelector(`[data-action="toggle-central"][data-tenant-id="${tenantId}"]`);
            if (checkbox) {
                checkbox.checked = !isChecked;
                updateToggleVisual(checkbox);
            }
        }
    } catch (error) {
        console.error('[TOGGLE] ❌ Error:', error);
        showToast('Error updating central rule setting', 'error');
        // Revert checkbox
        const checkbox = document.querySelector(`[data-action="toggle-central"][data-tenant-id="${tenantId}"]`);
        if (checkbox) {
            checkbox.checked = !isChecked;
            updateToggleVisual(checkbox);
        }
    }
}

function showTab(tabName) {
    document.querySelectorAll('.tab-content').forEach(tab => tab.classList.add('hidden'));
    document.querySelectorAll('.nav-item').forEach(nav => {
        nav.classList.remove('nav-active', 'bg-blue-600', 'text-white');
        nav.classList.add('text-gray-600');
    });

    const activeTab = document.getElementById(tabName + 'Tab');
    if (activeTab) activeTab.classList.remove('hidden');

    const activeBtn = document.querySelector(`button[data-tab="${tabName}"]`);
    if (activeBtn) {
        activeBtn.classList.add('nav-active');
        activeBtn.classList.remove('text-gray-600');
    }

    const titles = {
        dashboard: 'Dashboard',
        teachers: 'Manajemen Guru',
        'pending-registrations': 'Pendaftaran Guru Baru',
        students: 'Manajemen Siswa',
        attendance: 'Log Kehadiran',
        payroll: 'Penggajian',
        documents: 'Dokumen HR',
        settings: 'Pengaturan',
        evaluations: 'Penilaian Guru Otomatis',
        whatsapp: 'Pesan WhatsApp',
        email: 'Log Email',
        'qr-generator': 'QR Scanner & Generator',
        'approval-reset': 'Approval & Reset',
        'sk-guru': 'SK Guru'
    };
    setEl('pageTitle', titles[tabName]);

    if (tabName === 'dashboard') fetchDashboardData();
    else if (tabName === 'teachers') { fetchTeachers(1); loadTeacherTenants(); }
    else if (tabName === 'pending-registrations') loadPendingRegistrations();
    else if (tabName === 'students') { loadStudents(); loadStudentClasses(); }
    else if (tabName === 'attendance') fetchAttendanceLogs();
    else if (tabName === 'email') loadEmailLogs();
    else if (tabName === 'qr-generator') {
        loadScannerDevices();
        loadQRLogs();
        initQRGenerator();
    }
    else if (tabName === 'settings') {
        showSettingsTab('locations');
    }
    else if (tabName === 'approval-reset') initApprovalResetTab();
    else if (tabName === 'sk-guru') loadSKList();
}

function showAddTeacherModal() {
    currentTeacherId = null;
    document.getElementById('teacherModalTitle').textContent = 'Tambah Guru';
    document.getElementById('teacherForm').reset();

    const tenantSelect = document.getElementById('teacherTenantSelect');
    if (tenantSelect) {
      tenantSelect.innerHTML = '<option value="">Pilih Sekolah</option>';
      fetch('/api/admin/tenants', {
          headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
      })
          .then(res => res.json())
          .then(data => {
              if (data.success) {
                  data.data.forEach(tenant => {
                      const option = document.createElement('option');
                      option.value = tenant.tenant_id;
                      option.textContent = tenant.nama_sekolah;
                      tenantSelect.appendChild(option);
                  });
              }
          });
    }

    const modal = document.getElementById('teacherModal') || document.getElementById('addTeacherModal');
    if (modal) modal.classList.add('show');
}

function hideTeacherModal() {
    const modal = document.getElementById('teacherModal') || document.getElementById('addTeacherModal');
    if (modal) modal.classList.remove('show');
    if (modal) modal.style.display = 'none';
}

function showAddRuleModal() {
    currentRuleId = null;
    document.getElementById('ruleModalTitle').textContent = 'Tambah Aturan';
    document.getElementById('ruleForm').reset();

    document.querySelectorAll('input[name="target"]').forEach(cb => {
        cb.checked = false;
        cb.disabled = false;
    });
    adminOnTargetChange();

    // Populate tenant options
    const tenantSelect = document.querySelector('select[name="tenant_id"]');
    tenantSelect.innerHTML = '<option value="">Pilih Tenant</option>';

    // Fetch tenants for dropdown
    fetch('/api/admin/tenants', {
        headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
    })
        .then(res => res.json())
        .then(data => {
            if (data.success) {
                data.data.forEach(tenant => {
                    const option = document.createElement('option');
                    option.value = tenant.tenant_id;
                    option.textContent = tenant.nama_sekolah;
                    tenantSelect.appendChild(option);
                });
            }
        })
        .catch(error => console.error('Error fetching tenants:', error));

    document.getElementById('ruleModal').classList.add('show');
}

function hideRuleModal() {
    document.getElementById('ruleModal').classList.remove('show');
}

function showLocationModal() {
    currentMapContext = 'edit';
    document.getElementById('locationModal').classList.add('show');
}

function hideLocationModal() {
    document.getElementById('locationModal').classList.remove('show');
    const checkbox = document.getElementById('useCentralRulesInput');
    if (checkbox) {
        checkbox.checked = false;
        updateToggleVisual(checkbox);
    }
}

async function editTeacher(id) {
    try {
        const response = await fetch(`/api/admin/teachers/${id}`, {
            headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
        });
        const res = await response.json();

        if (res.success) {
            const teacher = res.data;
            document.getElementById('teacherModalTitle').textContent = 'Edit Guru';
            const form = document.getElementById('teacherForm');
            if (!form) return;

            const set = (name, val) => {
                const el = form.elements[name];
                if (el) el.value = (val == null ? '' : val);
            };
            const set0 = (name, val) => {
                const el = form.elements[name];
                if (el) el.value = (val == null ? '0' : val);
            };

            set('nama', teacher.nama);
            set('nik', teacher.nik);
            set('nip', teacher.nip);
            set('status_kepegawaian', teacher.status_kepegawaian);
            set('email', teacher.email);
            set('tempat_lahir', teacher.tempat_lahir);
            set('tanggal_lahir', teacher.tanggal_lahir);
            set('jenis_kelamin', teacher.jenis_kelamin);
            set('alamat', teacher.alamat);
            set('no_wa', teacher.no_wa);
            set('status_perkawinan', teacher.status_perkawinan);
            set0('jumlah_anak', teacher.jumlah_anak);
            set('pendidikan_terakhir', teacher.pendidikan_terakhir);
            set('tmt', teacher.tmt);
            set0('gaji_pokok', teacher.gaji_pokok);
            set0('tunj_kinerja', teacher.tunj_kinerja);
            set0('tunj_kehadiran', teacher.tunj_kehadiran);
            set('BANK', teacher.BANK);
            set('nomor_rekening', teacher.nomor_rekening);

            // Jabatan from first assignment
            if (teacher.assignments && teacher.assignments.length > 0) {
                set('jabatan_di_unit', teacher.assignments[0].jabatan_di_unit);
            }

            // Store tenant_id & id on form
            form.dataset.editId = id;
            form.dataset.tenantId = (teacher.assignments && teacher.assignments[0]?.tenant_id) || '';

            // Show modal
            const modalEl = document.getElementById('teacherModal') || document.getElementById('addTeacherModal');
            if (modalEl) {
                modalEl.classList.add('show');
                modalEl.style.display = 'flex';
            }
        }
    } catch (error) {
        console.error('Error fetching teacher detail:', error);
    }
}

async function editRule(id) {
    try {
        const response = await fetch(`/api/admin/rules/${id}`, {
            headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
        });
        const res = await response.json();

        if (res.success) {
            currentRuleId = id;

            const rule = res.data;
            document.getElementById('ruleModalTitle').textContent = 'Edit Aturan';
            const form = document.getElementById('ruleForm');

            document.querySelectorAll('input[name="target"]').forEach(cb => {
                cb.checked = false;
                cb.disabled = true;
            });

            if (rule.tenant_id) {
                const tenantCb = document.querySelector('input[name="target"][value="tenant"]');
                if (tenantCb) tenantCb.checked = true;
            } else if (rule.tipe_unit) {
                const centralCb = document.querySelector(`input[name="target"][value="central_${rule.tipe_unit}"]`);
                if (centralCb) centralCb.checked = true;
            }

            adminOnTargetChange();

            form.tipe.value = rule.tipe;
            form.jam_mulai.value = rule.jam_mulai;
            form.jam_selesai.value = rule.jam_selesai;
            form.keterangan.value = rule.keterangan;
            form.status_log.value = rule.status_log;

            const tenantSelect = document.querySelector('select[name="tenant_id"]');
            if (tenantSelect.options.length <= 1) {
                fetch('/api/admin/tenants', {
                    headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
                })
                    .then(res => res.json())
                    .then(data => {
                        if (data.success) {
                            tenantSelect.innerHTML = '<option value="">Pilih Tenant</option>';
                            data.data.forEach(tenant => {
                                const option = document.createElement('option');
                                option.value = tenant.tenant_id;
                                option.textContent = tenant.nama_sekolah;
                                tenantSelect.appendChild(option);
                            });
                            tenantSelect.value = rule.tenant_id;
                        }
                    });
            } else {
                tenantSelect.value = rule.tenant_id;
            }

            document.getElementById('ruleModal').classList.add('show');
        }
    } catch (error) {
        console.error('Error fetching rule detail:', error);
    }
}

async function editTenantLocation(tenantId) {
    try {
        const response = await fetch('/api/admin/tenants', {
            headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
        });
        const res = await response.json();

        if (res.success) {
            const tenant = res.data.find(t => t.tenant_id === tenantId);
            if (tenant) {
                document.getElementById('locationModalTitle').textContent = 'Edit Lokasi Sekolah';
                const form = document.getElementById('locationForm');
                document.getElementById('locationTenantIdHidden').value = tenant.tenant_id;
                document.getElementById('locationNamaSekolah').value = tenant.nama_sekolah;
                form.latitude.value = tenant.latitude || '';
                form.longitude.value = tenant.longitude || '';
                form.location_radius.value = tenant.location_radius || 100;
                form.location_name.value = tenant.location_name || '';
                // Set toggle for use_central_rules
                const useCentralRulesCheckbox = document.getElementById('useCentralRulesInput');
                if (useCentralRulesCheckbox) {
                    useCentralRulesCheckbox.checked = tenant.use_central_rules === true;
                    updateToggleVisual(useCentralRulesCheckbox);
                }

                // Update coordinate preview
                updateCoordinatePreview();

                // Reset map state
                const mapContainer = document.getElementById('mapContainer');
                if (!mapContainer.classList.contains('hidden')) {
                    toggleMap(); // Close map if open
                }

                showLocationModal();
            }
        }
    } catch (error) {
        console.error('Error fetching tenant detail:', error);
    }
}

async function deleteTeacher(id) {
    if (confirm('Apakah Anda yakin ingin menghapus guru ini?')) {
        try {
            const response = await fetch(`/api/admin/teachers/${id}`, {
                method: 'DELETE',
                headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
            });
            const res = await response.json();
            if (res.success) {
                fetchTeachers(currentPage);
            }
        } catch (error) {
            console.error('Delete teacher error:', error);
        }
    }
}

async function loadPendingRegistrations() {
    const tbody = document.getElementById('pendingRegistrationsTable');
    if (!tbody) return;
    tbody.innerHTML = '<tr><td colspan="9" class="px-4 py-8 text-center text-gray-500">Memuat data...</td></tr>';

    try {
        const response = await fetch('/api/admin/pending-registrations', {
            headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
        });
        const res = await response.json();
        if (res.success && Array.isArray(res.data)) {
            if (res.data.length === 0) {
                tbody.innerHTML = '<tr><td colspan="9" class="px-4 py-8 text-center text-gray-500">Tidak ada pendaftaran baru</td></tr>';
                return;
            }
            tbody.innerHTML = res.data.map(reg => `
                <tr class="hover:bg-gray-50">
                    <td class="px-4 py-4 text-sm text-gray-900">${reg.nama || '-'}</td>
                    <td class="px-4 py-4 text-sm text-gray-500">${reg.nik || '-'}</td>
                    <td class="px-4 py-4 text-sm text-gray-500">${reg.email || '-'}</td>
                    <td class="px-4 py-4 text-sm text-gray-500">${reg.no_wa || '-'}</td>
                    <td class="px-4 py-4 text-sm text-gray-500">${reg.nama_sekolah || reg.tenant_id}</td>
                    <td class="px-4 py-4 text-sm text-gray-500">${reg.jabatan_di_unit || '-'}</td>
                    <td class="px-4 py-4 text-sm text-gray-500">${reg.created_at ? new Date(reg.created_at).toLocaleDateString('id-ID') : '-'}</td>
                    <td class="px-4 py-4 text-sm space-x-2">
                        <button onclick="openPendingAssignmentModal(${reg.id}, '${(reg.tenant_id || '').replace(/'/g, "\\'")}', '${(reg.jabatan_di_unit || 'Guru').replace(/'/g, "\\'")}')" class="text-blue-600 hover:text-blue-800" title="Ubah Penempatan">
                            <i class="fas fa-edit"></i>
                        </button>
                        <button onclick="approveRegistration(${reg.id})" class="text-green-600 hover:text-green-800" title="Setujui">
                            <i class="fas fa-check"></i>
                        </button>
                        <button onclick="rejectRegistration(${reg.id})" class="text-red-600 hover:text-red-800" title="Tolak">
                            <i class="fas fa-times"></i>
                        </button>
                    </td>
                </tr>
            `).join('');
        } else {
            tbody.innerHTML = '<tr><td colspan="9" class="px-4 py-8 text-center text-gray-500">Gagal memuat data</td></tr>';
        }
    } catch (error) {
        console.error('Load pending registrations error:', error);
    }
}

async function openPendingAssignmentModal(id, currentTenant, currentJabatan) {
    const modal = document.getElementById('pendingAssignmentModal');
    const tenantSelect = document.getElementById('pendingTenantId');
    const positionSelect = document.getElementById('pendingJabatan');
    const hiddenId = document.getElementById('pendingTeacherId');

    if (!modal || !tenantSelect || !positionSelect || !hiddenId) return;

    hiddenId.value = id;
    tenantSelect.innerHTML = '<option value="">Memuat...</option>';

    try {
        const r = await fetch('/api/admin/tenants', {
            headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
        });
        const d = await r.json();
        if (d.success) {
            tenantSelect.innerHTML = '<option value="">Pilih Sekolah</option>';
            (d.data || []).forEach(t => {
                const opt = document.createElement('option');
                opt.value = t.tenant_id;
                opt.textContent = t.nama_sekolah || t.tenant_id;
                tenantSelect.appendChild(opt);
            });
            tenantSelect.value = currentTenant || '';
        }
    } catch (e) {
        console.error('[LOAD TENANTS FOR PENDING ASSIGNMENT]', e);
        tenantSelect.innerHTML = '<option value="">Error</option>';
    }

    // Bangun ulang opsi jabatan sesuai tenant (YPWILUTIM = SDM Pusat, lainnya = SDM)
    syncJabatanOptions();

    // Set nilai jabatan yang sedang berlaku (jika ada)
    if (currentJabatan) {
        const exists = Array.from(positionSelect.options).some(o => o.value === currentJabatan);
        if (exists) {
            positionSelect.value = currentJabatan;
        } else {
            // Jabatan lama di luar daftar: tetap tampilkan sebagai opsi terpilih
            const legacy = document.createElement('option');
            legacy.value = currentJabatan;
            legacy.textContent = currentJabatan;
            positionSelect.appendChild(legacy);
            positionSelect.value = currentJabatan;
        }
    }

    modal.style.display = 'flex';
}

// Tenant pusat: YPWILUTIM -> jabatan "SDM Pusat".
// Tenant lain -> jabatan "SDM" (SDM Sekolah).
const SDM_PUSAT_TENANT = 'YPWILUTIM';
const SDM_BASE_JABATAN = [
    'Ketua', 'Pimpinan', 'Pimpinan Pondok', 'Kepala Sekolah', 'Wakasek',
    'Guru', 'Guru Mapel', 'Guru Mengaji', 'Wali Kelas', 'Muhaffiz', 'Muhaffizah',
    'Bendahara', 'TU', 'Tata Usaha', 'Operator', 'Admin', 'Media', 'Security',
    'Cleaning Service', 'Bag. Dapur', 'Bag. Kantin'
];

function syncJabatanOptions() {
    const tenantSelect = document.getElementById('pendingTenantId');
    const positionSelect = document.getElementById('pendingJabatan');
    const hint = document.getElementById('sdmJabatanHint');
    if (!tenantSelect || !positionSelect) return;

    const tenantId = tenantSelect.value;
    const previous = positionSelect.value;

    // Opsi dasar + opsi SDM sesuai tenant
    const options = [...SDM_BASE_JABATAN];
    if (tenantId === SDM_PUSAT_TENANT) {
        options.push('SDM Pusat');
    } else if (tenantId) {
        options.push('SDM');
    }

    positionSelect.innerHTML = '';
    options.forEach(j => {
        const opt = document.createElement('option');
        opt.value = j;
        opt.textContent = j;
        positionSelect.appendChild(opt);
    });

    // Pertahankan pilihan sebelumnya jika masih tersedia
    if (previous && options.includes(previous)) {
        positionSelect.value = previous;
    }

    if (hint) {
        if (tenantId === SDM_PUSAT_TENANT) {
            hint.style.display = 'block';
            hint.textContent = 'Tenant pusat: hanya bisa diberi jabatan "SDM Pusat" (akses semua sekolah).';
        } else if (tenantId) {
            hint.style.display = 'block';
            hint.textContent = 'Tenant sekolah: hanya bisa diberi jabatan "SDM" (akses terbatas unit ini).';
        } else {
            hint.style.display = 'none';
            hint.textContent = '';
        }
    }
}

async function closePendingAssignmentModal() {
    const modal = document.getElementById('pendingAssignmentModal');
    if (modal) modal.style.display = 'none';
}

async function savePendingAssignment() {
    const hiddenId = document.getElementById('pendingTeacherId');
    const tenantSelect = document.getElementById('pendingTenantId');
    const positionSelect = document.getElementById('pendingJabatan');
    
    if (!hiddenId || !tenantSelect || !positionSelect) return;
    
    const id = hiddenId.value;
    const tenantId = tenantSelect.value;
    const jabatan = positionSelect.value;
    
    if (!tenantId) {
        Swal.fire({ title: 'Kosong', text: 'Pilih sekolah terlebih dahulu', icon: 'warning', confirmButtonColor: '#d97706' });
        return;
    }
    
    try {
        const response = await fetch(`/api/admin/teachers/${id}/assignment`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}`
            },
            body: JSON.stringify({ tenant_id: tenantId, jabatan_di_unit: jabatan })
        });
        const res = await response.json();
        if (res.success) {
            Swal.fire({ title: 'Berhasil', text: 'Penempatan dan jabatan berhasil diupdate', icon: 'success', confirmButtonColor: '#066e3a' });
            closePendingAssignmentModal();
            loadPendingRegistrations();
        } else {
            Swal.fire({ title: 'Gagal', text: res.message || 'Gagal update penempatan', icon: 'error', confirmButtonColor: '#dc2626' });
        }
    } catch (error) {
        Swal.fire({ title: 'Error', text: 'Terjadi kesalahan jaringan', icon: 'error', confirmButtonColor: '#dc2626' });
    }
}

async function approveRegistration(id) {
    const tmt = prompt('Masukkan TMT (YYYY-MM-DD):', new Date().toISOString().split('T')[0]);
    if (tmt === null) return;
    const scanId = prompt('Masukkan Scan ID (kartu angka):', '');
    if (scanId === null) return;

    try {
        const response = await fetch(`/api/admin/approve-registration/${id}`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}`
            },
            body: JSON.stringify({ status_kepegawaian, tmt, scan_id: scanId })
        });
        const res = await response.json();
        if (res.success) {
            Swal.fire({ title: 'Berhasil', text: res.message, icon: 'success', confirmButtonColor: '#066e3a' });
            loadPendingRegistrations();
        } else {
            Swal.fire({ title: 'Gagal', text: res.message, icon: 'error', confirmButtonColor: '#dc2626' });
        }
    } catch (error) {
        Swal.fire({ title: 'Error', text: 'Terjadi kesalahan jaringan', icon: 'error', confirmButtonColor: '#dc2626' });
    }
}

async function editPendingAssignment(id) {
    const tenantSelect = document.getElementById('pendingTenantId');
    const positionSelect = document.getElementById('pendingJabatan');
    const modal = document.getElementById('pendingAssignmentModal');
    
    if (!tenantSelect || !positionSelect || !modal) return;
    
    const tenantId = tenantSelect.value;
    const jabatan = positionSelect.value;
    
    if (!tenantId) {
        Swal.fire({ title: 'Kosong', text: 'Pilih sekolah terlebih dahulu', icon: 'warning', confirmButtonColor: '#d97706' });
        return;
    }
    
    try {
        const response = await fetch(`/api/admin/teachers/${id}/assignment`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}`
            },
            body: JSON.stringify({ tenant_id: tenantId, jabatan_di_unit: jabatan })
        });
        const res = await response.json();
        if (res.success) {
            Swal.fire({ title: 'Berhasil', text: 'Penempatan dan jabatan berhasil diupdate', icon: 'success', confirmButtonColor: '#066e3a' });
            if (modal) modal.style.display = 'none';
            loadPendingRegistrations();
        } else {
            Swal.fire({ title: 'Gagal', text: res.message || 'Gagal update penempatan', icon: 'error', confirmButtonColor: '#dc2626' });
        }
    } catch (error) {
        Swal.fire({ title: 'Error', text: 'Terjadi kesalahan jaringan', icon: 'error', confirmButtonColor: '#dc2626' });
    }
}

async function rejectRegistration(id) {
    const reason = prompt('Alasan penolakan (opsional):', '');
    if (reason === null) return;

    try {
        const response = await fetch(`/api/admin/reject-registration/${id}`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}`
            },
            body: JSON.stringify({ reason })
        });
        const res = await response.json();
        if (res.success) {
            Swal.fire({ title: 'Berhasil', text: res.message, icon: 'success', confirmButtonColor: '#066e3a' });
            loadPendingRegistrations();
        } else {
            Swal.fire({ title: 'Gagal', text: res.message, icon: 'error', confirmButtonColor: '#dc2626' });
        }
    } catch (error) {
        Swal.fire({ title: 'Error', text: 'Terjadi kesalahan jaringan', icon: 'error', confirmButtonColor: '#dc2626' });
    }
}

async function deleteRule(id) {
    if (confirm('Apakah Anda yakin ingin menghapus aturan ini?')) {
        try {
            const response = await fetch(`/api/admin/rules/${id}`, {
                method: 'DELETE',
                headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
            });
            const res = await response.json();
            if (res.success) {
                fetchRules();
            }
        } catch (error) {
            console.error('Delete rule error:', error);
        }
    }
}

function toggleMobileMenu() {
    const modal = document.getElementById('mobileMenuModal');
    const menuBtn = document.getElementById('mobileMenuBtn');
    if (!modal) return;

    if (modal.classList.contains('hidden')) {
        modal.classList.remove('hidden');
        modal.classList.add('show');
        setTimeout(() => {
            modal.style.display = 'flex';
        }, 10);
        if (menuBtn) {
            menuBtn.innerHTML = '<i class="fas fa-times"></i>';
        }
    } else {
        modal.style.display = 'none';
        modal.classList.add('hidden');
        modal.classList.remove('show');
        if (menuBtn) {
            menuBtn.innerHTML = '<i class="fas fa-bars"></i> Menu';
        }
    }
}

// Bulk actions
function toggleSelectAll() {
    const selectAll = document.getElementById('selectAll');
    const checkboxes = document.querySelectorAll('.teacher-checkbox');
    checkboxes.forEach(cb => cb.checked = selectAll.checked);
}

function updateSelectAll() {
    const checkboxes = document.querySelectorAll('.teacher-checkbox');
    const selectAll = document.getElementById('selectAll');
    selectAll.checked = checkboxes.length > 0 && Array.from(checkboxes).every(cb => cb.checked);
}

function getSelectedTeacherIds() {
    const checkboxes = document.querySelectorAll('.teacher-checkbox:checked');
    return Array.from(checkboxes).map(cb => parseInt(cb.value));
}

async function deleteSelectedTeachers() {
    const selectedIds = getSelectedTeacherIds();
    if (selectedIds.length === 0) {
        alert('Pilih guru yang ingin dihapus');
        return;
    }
    if (!confirm(`Hapus ${selectedIds.length} guru terpilih?`)) return;

    try {
        const promises = selectedIds.map(id =>
            fetch(`/api/admin/teachers/${id}`, {
                method: 'DELETE',
                headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
            })
        );
        await Promise.all(promises);
        fetchTeachers(currentPage);
    } catch (error) {
        console.error('Bulk delete error:', error);
        alert('Terjadi kesalahan saat menghapus');
    }
}

window.loadTeacherTenants = async function () {
    const tenantFilter = document.getElementById('teacherTenantFilter');
    if (!tenantFilter) return;

    try {
        const response = await fetch('/api/admin/tenants', {
            headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
        });
        const data = await response.json();

        if (data.success) {
            tenantFilter.innerHTML = '<option value="">Semua Sekolah</option>' + data.data.map(t => `<option value="${t.tenant_id}">${t.nama_sekolah}</option>`).join('');
        }
    } catch (error) {
        console.error('Error loading tenants:', error);
    }
};

async function createUsersForSelected() {
    const selectedIds = getSelectedTeacherIds();
    if (selectedIds.length === 0) {
        alert('Pilih guru yang ingin dibuat user-nya');
        return;
    }

    try {
        const promises = selectedIds.map(id =>
            fetch(`/api/admin/teachers/${id}/create-user`, {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
            })
        );
        const results = await Promise.all(promises);
        let successCount = 0;
        let errorMessages = [];
        for (let i = 0; i < results.length; i++) {
            const res = await results[i].json();
            if (res.success) {
                successCount++;
            } else {
                errorMessages.push(`Guru ${selectedIds[i]}: ${res.message}`);
            }
        }
        if (successCount > 0) {
            alert(`${successCount} user berhasil dibuat`);
        }
        if (errorMessages.length > 0) {
            alert('Error:\n' + errorMessages.join('\n'));
        }
        fetchTeachers(currentPage);
    } catch (error) {
        console.error('Bulk create user error:', error);
        alert('Terjadi kesalahan');
    }
}

async function createUser(teacherId) {
    if (!confirm('Buat user account untuk guru ini?')) return;

    try {
        const response = await fetch(`/api/admin/teachers/${teacherId}/create-user`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
        });
        const res = await response.json();
        if (res.success) {
            alert('User account berhasil dibuat');
            fetchTeachers(currentPage);
        } else {
            alert('Error: ' + res.message);
        }
    } catch (error) {
        console.error('Create user error:', error);
        alert('Terjadi kesalahan');
    }
}

function logout() {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    // window.location.href = "login.html";
}

// Pagination functions
function updatePaginationControls(pagination) {
    const { page, totalPages, total, limit } = pagination;

    // Update pagination info
    const startRecord = (page - 1) * limit + 1;
    const endRecord = Math.min(page * limit, total);
    document.getElementById('paginationInfo').textContent = `Menampilkan ${startRecord}-${endRecord} dari ${total} data`;

    // Update prev/next buttons
    const prevBtn = document.getElementById('prevPageBtn');
    const nextBtn = document.getElementById('nextPageBtn');

    const hasPrevPage = page > 1;
    const hasNextPage = page < totalPages;

    prevBtn.disabled = !hasPrevPage;
    nextBtn.disabled = !hasNextPage;

    prevBtn.onclick = hasPrevPage ? prevPage : null;
    nextBtn.onclick = hasNextPage ? nextPage : null;

    // Update page numbers
    const pageNumbersContainer = document.getElementById('pageNumbers');
    pageNumbersContainer.innerHTML = '';

    const maxVisiblePages = 5;
    let startPage = Math.max(1, currentPage - Math.floor(maxVisiblePages / 2));
    let endPage = Math.min(totalPages, startPage + maxVisiblePages - 1);

    if (endPage - startPage + 1 < maxVisiblePages) {
        startPage = Math.max(1, endPage - maxVisiblePages + 1);
    }

    // Add first page and ellipsis if needed
    if (startPage > 1) {
        pageNumbersContainer.appendChild(createPageButton(1));
        if (startPage > 2) {
            const ellipsis = document.createElement('span');
            ellipsis.className = 'px-3 py-2 text-sm text-gray-500';
            ellipsis.textContent = '...';
            pageNumbersContainer.appendChild(ellipsis);
        }
    }

    // Add page numbers
    for (let i = startPage; i <= endPage; i++) {
        pageNumbersContainer.appendChild(createPageButton(i, i === currentPage));
    }

    // Add last page and ellipsis if needed
    if (endPage < totalPages) {
        if (endPage < totalPages - 1) {
            const ellipsis = document.createElement('span');
            ellipsis.className = 'px-3 py-2 text-sm text-gray-500';
            ellipsis.textContent = '...';
            pageNumbersContainer.appendChild(ellipsis);
        }
        pageNumbersContainer.appendChild(createPageButton(totalPages));
    }
}

function createPageButton(pageNum, isActive = false) {
    const button = document.createElement('button');
    button.className = `px-3 py-2 text-sm font-medium rounded-md ${isActive
        ? 'bg-blue-600 text-white'
        : 'text-gray-500 bg-white border border-gray-300 hover:bg-gray-50'
        }`;
    button.textContent = pageNum;
    if (!isActive) {
        button.onclick = () => goToPage(pageNum);
    }
    return button;
}

function goToPage(page) {
    if (page >= 1 && page <= totalPages) {
        currentPage = page;
        fetchTeachers(page);
    }
}

function prevPage() {
    if (currentPage > 1) {
        goToPage(currentPage - 1);
    }
}

function nextPage() {
    if (currentPage < totalPages) {
        goToPage(currentPage + 1);
    }
}

// Toast notification function
function showToast(message, type = 'info') {
    // Create toast element
    const toast = document.createElement('div');
    toast.className = `fixed top-4 right-4 z-50 p-4 rounded-lg shadow-lg max-w-sm ${type === 'success' ? 'bg-green-500 text-white' :
        type === 'error' ? 'bg-red-500 text-white' :
            'bg-blue-500 text-white'
        }`;

    toast.innerHTML = `
        <div class="flex items-center">
          <i class="fas ${type === 'success' ? 'fa-check-circle' :
            type === 'error' ? 'fa-exclamation-circle' :
                'fa-info-circle'
        } mr-2"></i>
          <span>${message}</span>
        </div>
      `;

    document.body.appendChild(toast);

    // Auto remove after 3 seconds
    setTimeout(() => {
        toast.remove();
    }, 3000);
}

// Settings Navigation
function showSettingsTab(tabName) {
    // Hide all setting contents
    document.querySelectorAll('.setting-content').forEach(content => {
        content.classList.add('hidden');
    });

    // Remove active class from all nav items
    document.querySelectorAll('.settings-nav-item').forEach(item => {
        item.classList.remove('active', 'text-blue-600', 'border-blue-500');
        item.classList.add('text-gray-500', 'border-transparent');
    });

    // Show selected content and activate nav item
    const content = document.getElementById(tabName + 'Setting');
    const navItem = document.querySelector(`[data-setting="${tabName}"]`);

    if (content) content.classList.remove('hidden');
    if (navItem) {
        navItem.classList.add('active', 'text-blue-600', 'border-blue-500');
        navItem.classList.remove('text-gray-500', 'border-transparent');
    }

    // Load data based on tab (semua fungsi dijaga dengan typeof agar tidak error jika belum terdefinisi)
    if (tabName === 'locations') {
        if (typeof fetchTenantLocations === 'function') fetchTenantLocations();
        // Update all toggle visuals after loading
        if (typeof updateAllToggleVisuals === 'function') setTimeout(updateAllToggleVisuals, 100);
    } else if (tabName === 'locations-multi') {
        if (typeof loadTenantLocations === 'function') loadTenantLocations();
    } else if (tabName === 'attendance') {
        if (typeof fetchRules === 'function') fetchRules();
    } else if (tabName === 'sk-automation') {
        if (typeof window.loadSkAutomationSettings === 'function') window.loadSkAutomationSettings();
        if (typeof window.loadSkApprovalList === 'function') window.loadSkApprovalList();
    } else if (tabName === 'system') {
        if (typeof window.loadSystemSettings === 'function') window.loadSystemSettings();
    } else if (tabName === 'security') {
        if (typeof window.loadSecuritySettings === 'function') window.loadSecuritySettings();
    } else if (tabName === 'bill') {
        if (typeof window.loadBillSettings === 'function') window.loadBillSettings();
    } else if (tabName === 'payments') {
        if (typeof window.loadPaymentSettings === 'function') window.loadPaymentSettings();
    }
}

// Auto Detect Location Functions
async function autoDetectLocation(tenantId) {
    if (!navigator.geolocation) {
        alert('Browser tidak mendukung geolokasi');
        return;
    }

    // AMAN: Mencari tombol berdasarkan atribut data, bukan menggunakan variabel 'event' yang rawan crash
    const button = document.querySelector(`[data-action="auto-detect"][data-tenant-id="${tenantId}"]`);
    let originalText = '<i class="fas fa-crosshairs mr-2"></i>Auto Detect';

    if (button) {
        originalText = button.innerHTML;
        button.innerHTML = '<i class="fas fa-spinner fa-spin mr-2"></i>Detecting...';
        button.disabled = true;
    }

    try {
        const position = await new Promise((resolve, reject) => {
            navigator.geolocation.getCurrentPosition(resolve, reject, {
                enableHighAccuracy: true,
                timeout: 10000,
                maximumAge: 300000
            });
        });

        const latitude = position.coords.latitude.toFixed(6);
        const longitude = position.coords.longitude.toFixed(6);

        // Ambil data form lain yang mungkin dibutuhkan oleh backend V5.0 Anda jika ada
        const response = await fetch(`/api/admin/tenants/${tenantId}`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}`
            },
            body: JSON.stringify({
                latitude: latitude,
                longitude: longitude,
                location_radius: 100, // Radius default geofence 100 meter
                location_name: `Auto-detected at ${new Date().toLocaleString('id-ID')}`
            })
        });

        const res = await response.json();

        // Memeriksa response.ok atau res.success sesuai standarisasi API Anda
        if (response.ok || res.success) {
            alert(`Lokasi berhasil dideteksi dan disimpan!\nLatitude: ${latitude}\nLongitude: ${longitude}`);

            // Sinkronisasi fungsi refresh daftar tenant
            if (typeof fetchTenantLocations === 'function') fetchTenantLocations();
            else if (typeof loadTenants === 'function') loadTenants();
            else if (typeof fetchTenants === 'function') fetchTenants();

        } else {
            throw new Error(res.message || 'Failed to update location');
        }

    } catch (error) {
        console.error('Location detection error:', error);
        if (error.code === 1) {
            alert('Akses lokasi ditolak. Silakan izinkan akses lokasi di browser Anda.');
        } else if (error.code === 2) {
            alert('Lokasi tidak dapat dideteksi. Pastikan GPS aktif dan coba lagi.');
        } else {
            alert('Error mendeteksi lokasi: ' + error.message);
        }
    } finally {
        if (button) {
            button.innerHTML = originalText;
            button.disabled = false;
        }
    }
}

async function autoDetectLocationModal(event) {
    console.log('🔍 Detect location button clicked');

    // Tentukan field berdasarkan konteks modal
    const isAddModal = currentMapContext === 'add';
    const latFieldId = isAddModal ? 'locationLat' : 'latitudeInput';
    const lngFieldId = isAddModal ? 'locationLng' : 'longitudeInput';
    const coordPreviewId = isAddModal ? 'coordinatePreviewModal' : 'coordinatePreview';
    const statusDivId = isAddModal ? 'tenantLocationStatus' : 'locationStatus';

    if (!navigator.geolocation) {
        console.error('❌ Geolocation not supported');
        alert('Browser tidak mendukung geolokasi');
        return;
    }

    const button = event.target.closest('button');
    console.log('Button found:', !!button);

    const originalText = button.innerHTML;
    const statusDiv = document.getElementById(statusDivId);
    const latInput = document.getElementById(latFieldId);
    const lngInput = document.getElementById(lngFieldId);
    const coordPreview = document.getElementById(coordPreviewId);

    console.log('Status div found:', !!statusDiv);
    console.log('Lat input found:', !!latInput);
    console.log('Lng input found:', !!lngInput);

    button.innerHTML = '<i class="fas fa-spinner fa-spin mr-2"></i>Detecting...';
    button.disabled = true;
    statusDiv.innerHTML = '<i class="fas fa-spinner fa-spin mr-1"></i>Mendapatkan koordinat GPS...';

    try {
        const position = await new Promise((resolve, reject) => {
            navigator.geolocation.getCurrentPosition(resolve, reject, {
                enableHighAccuracy: true,
                timeout: 15000,
                maximumAge: 300000
            });
        });

        const latitude = position.coords.latitude.toFixed(6);
        const longitude = position.coords.longitude.toFixed(6);
        const accuracy = Math.round(position.coords.accuracy);

        console.log('📍 GPS coordinates obtained:', { latitude, longitude, accuracy });

        // Fill the form inputs
        if (latInput) latInput.value = latitude;
        if (lngInput) lngInput.value = longitude;

        // Update coordinate preview
        if (coordPreview) coordPreview.innerHTML = `📍 ${latitude}, ${longitude}`;

        // Update status
        statusDiv.innerHTML = `<i class="fas fa-check-circle mr-1 text-green-600"></i>Lokasi berhasil dideteksi (akurasi: ${accuracy}m)`;
        statusDiv.classList.add('text-green-600');
        setTimeout(() => {
            statusDiv.classList.remove('text-green-600');
        }, 3000);

        console.log('Form updated successfully');

        // Update mini map with GPS coordinates
        if (isAddModal) {
            updateMiniMap(latitude, longitude);
        } else {
            updateLocationMap(latitude, longitude);
        }
        console.log('Map updated with GPS coordinates');

    } catch (error) {
        console.error('Modal location detection error:', error);
        let errorMessage = 'Gagal mendapatkan lokasi';

        if (error.code === 1) {
            errorMessage = 'Akses lokasi ditolak. Izinkan akses lokasi di browser.';
        } else if (error.code === 2) {
            errorMessage = 'Lokasi tidak dapat ditemukan. Pastikan GPS aktif.';
        } else if (error.code === 3) {
            errorMessage = 'Timeout mendeteksi lokasi. Coba lagi.';
        }

        statusDiv.innerHTML = `<i class="fas fa-exclamation-triangle mr-1 text-red-600"></i>${errorMessage}`;
        statusDiv.classList.add('text-red-600');
        setTimeout(() => {
            statusDiv.classList.remove('text-red-600');
        }, 3000);

        // Fallback: Update map with default coordinates
        console.log('⚠️ GPS failed, using default coordinates');
        const defaultLat = -2.2166;
        const defaultLng = 113.9209;

        if (isAddModal) {
            updateMiniMap(defaultLat, defaultLng);
        } else {
            updateLocationMap(defaultLat, defaultLng);
        }

        if (latInput) latInput.value = defaultLat.toFixed(6);
        if (lngInput) lngInput.value = defaultLng.toFixed(6);
        if (coordPreview) coordPreview.innerHTML = `📍 ${defaultLat.toFixed(6)}, ${defaultLng.toFixed(6)} (Default)`;

    } finally {
        button.innerHTML = originalText;
        button.disabled = false;
    }
}

// Refresh tenant locations
function refreshTenantLocations() {
    const container = document.getElementById('tenantLocations');
    container.innerHTML = `
        <div class="text-center py-12">
          <div class="animate-spin rounded-full h-12 w-12 border-4 border-blue-500 border-t-transparent mx-auto mb-4"></div>
          <p class="text-gray-600">Memuat ulang data lokasi...</p>
        </div>
      `;
    fetchTenantLocations();
}

// Update coordinate preview when inputs change
const latInput = document.getElementById('latitudeInput');
const lngInput = document.getElementById('longitudeInput');
if (latInput) latInput.addEventListener('input', updateCoordinatePreview);
if (lngInput) lngInput.addEventListener('input', updateCoordinatePreview);

function updateCoordinatePreview() {
    const lat = document.getElementById('latitudeInput').value;
    const lng = document.getElementById('longitudeInput').value;
    const preview = document.getElementById('coordinatePreview');

    if (lat && lng) {
        preview.innerHTML = `📍 ${parseFloat(lat).toFixed(6)}, ${parseFloat(lng).toFixed(6)}`;
    } else {
        preview.innerHTML = '';
    }
}

document.getElementById('teacherForm').addEventListener('submit', async (e) => {
    if (e.currentTarget.dataset.submitHandler === 'school') return;
    e.preventDefault();
    const formData = new FormData(e.target);
    const data = Object.fromEntries(formData);

    const submitBtn = e.target.querySelector('button[type="submit"]');
    const originalText = submitBtn.textContent;
    submitBtn.disabled = true;
    submitBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Menyimpan...';

    try {
        const method = currentTeacherId ? 'PUT' : 'POST';
        const url = currentTeacherId ? `/api/admin/teachers/${currentTeacherId}` : '/api/admin/teachers';

        const response = await fetch(url, {
            method,
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}`
            },
            body: JSON.stringify(data)
        });

        const res = await response.json();
        if (res.success) {
            hideTeacherModal();
            fetchTeachers(currentPage);
        }
    } catch (error) {
        console.error('Teacher form submit error:', error);
    } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = originalText;
    }
});

document.getElementById('ruleForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;
    const formData = new FormData(form);

    const tipe = formData.get('tipe');
    const jam_mulai = formData.get('jam_mulai');
    const jam_selesai = formData.get('jam_selesai');
    const keterangan = formData.get('keterangan') || '';
    const status_log = formData.get('status_log');
    const hari = Array.from(form.querySelectorAll('input[name="hari"]:checked')).map(cb => cb.value).join(',');
    const checkedTargets = Array.from(form.querySelectorAll('input[name="target"]:checked')).map(cb => cb.value);

    if (checkedTargets.length === 0) {
      showToast('Pilih minimal satu target aturan', 'error');
      return;
    }

    if (checkedTargets.includes('tenant') && !formData.get('tenant_id')) {
      showToast('Pilih sekolah untuk target Tenant Spesifik', 'error');
      return;
    }

    const submitBtn = form.querySelector('button[type="submit"]');
    const originalText = submitBtn.textContent;
    submitBtn.disabled = true;
    submitBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Menyimpan...';

    try {
      let successCount = 0;
      let errorCount = 0;

      for (const target of checkedTargets) {
        const payload = {
          tipe,
          jam_mulai,
          jam_selesai,
          keterangan,
          status_log,
          hari: hari || null
        };

        if (target === 'tenant') {
          payload.tenant_id = formData.get('tenant_id');
        } else {
          payload.tipe_unit = target.replace('central_', '');
        }

        const method = currentRuleId ? 'PUT' : 'POST';
        const url = currentRuleId ? `/api/admin/rules/${currentRuleId}` : '/api/admin/rules';

        const response = await fetch(url, {
          method,
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}`
          },
          body: JSON.stringify(payload)
        });

        const res = await response.json();
        if (res.success) {
          successCount++;
        } else {
          errorCount++;
          console.error(`Error saving rule for target ${target}:`, res.message);
        }
      }

      if (errorCount === 0) {
        hideRuleModal();
        fetchRules();
        showToast(`${successCount} aturan berhasil disimpan`, 'success');
      } else {
        showToast(`${successCount} berhasil, ${errorCount} gagal disimpan`, 'error');
      }
    } catch (error) {
      console.error('Rule form submit error:', error);
      showToast('Terjadi kesalahan saat menyimpan aturan', 'error');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = originalText;
    }
});

document.getElementById('locationForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    
    const useCentralRulesInput = document.getElementById('useCentralRulesInput');
    if (!useCentralRulesInput) {
        return;
    }
    
    const formData = new FormData(e.target);
    const data = Object.fromEntries(formData);
    const tenantId = data.tenant_id;

    if (!tenantId) {
        showToast('Tenant ID tidak ditemukan', 'error');
        return;
    }

    data.use_central_rules = useCentralRulesInput.checked;

    const submitBtn = e.target.querySelector('button[type="submit"]');
    const originalText = submitBtn.textContent;
    submitBtn.disabled = true;
    submitBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Menyimpan...';

    try {
        const response = await fetch(`/api/admin/tenants/${tenantId}`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}`
            },
            body: JSON.stringify(data)
        });

        if (response.status === 401 || response.status === 403) {
            localStorage.removeItem('token');
            localStorage.removeItem('user');
            // window.location.replace("login.html");
            return;
        }

        const res = await response.json();
        if (res.success) {
            hideLocationModal();
            fetchTenantLocations();
            showToast('Lokasi berhasil disimpan', 'success');
        } else {
            showToast('Error: ' + (res.message || 'Gagal menyimpan lokasi'), 'error');
        }
    } catch (error) {
        console.error('Location form submit error:', error);
        showToast('Terjadi kesalahan saat menyimpan lokasi', 'error');
    } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = originalText;
    }
});

// ── Tenant Location Modal (Tambah / Edit Lokasi Tenant) ──
let _tenantLocationFormListenerAdded = false;
function initTenantLocationForm() {
  if (_tenantLocationFormListenerAdded) return;
  const form = document.getElementById('tenantLocationForm');
  if (!form) return;
  _tenantLocationFormListenerAdded = true;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();

    const locationId = document.getElementById('locationId').value;
    const tenantId = document.getElementById('locationTenantId').value;
    const locationName = document.getElementById('locationName').value;
    const latitude = parseFloat(document.getElementById('locationLat').value);
    const longitude = parseFloat(document.getElementById('locationLng').value);
    const locationRadius = parseInt(document.getElementById('locationRadius').value) || 100;

    if (!tenantId) {
      showToast('Pilih sekolah/tenant terlebih dahulu', 'error');
      return;
    }
    if (!locationName) {
      showToast('Nama lokasi wajib diisi', 'error');
      return;
    }
    if (isNaN(latitude) || isNaN(longitude)) {
      showToast('Latitude dan Longitude wajib diisi', 'error');
      return;
    }

    const submitBtn = form.querySelector('button[type="submit"]');
    const originalText = submitBtn.textContent;
    submitBtn.disabled = true;
    submitBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Menyimpan...';

    try {
      const body = {
        tenant_id: tenantId,
        location_name: locationName,
        latitude: latitude,
        longitude: longitude,
        location_radius: locationRadius,
        is_active: true
      };

      let url, method;
      if (locationId) {
        url = `/api/admin/tenant-locations/${locationId}`;
        method = 'PUT';
      } else {
        url = '/api/admin/tenant-locations';
        method = 'POST';
      }

      const response = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}`
        },
        body: JSON.stringify(body)
      });

      if (response.status === 401 || response.status === 403) {
        console.warn('[TENANT LOCATION] Token expired / unauthorized, redirecting to login');
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        window.location.replace('login.html');
        return;
      }

      const res = await response.json();
      if (res.success) {
        hideTenantLocationModal();
        loadTenantLocations();
        showToast('Lokasi berhasil disimpan', 'success');
      } else {
        showToast('Gagal menyimpan: ' + (res.message || 'Terjadi kesalahan'), 'error');
      }
    } catch (error) {
      console.error('Tenant location form submit error:', error);
      showToast('Terjadi kesalahan saat menyimpan lokasi', 'error');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = originalText;
    }
  });
}
initTenantLocationForm();

document.addEventListener('DOMContentLoaded', function () {
    // Run auth check first
    const token = localStorage.getItem('token');
    const userData = localStorage.getItem('user');

    if (!token || !userData) {
        // window.location.replace("/login.html");
        return;
    }

    try {
        const user = JSON.parse(userData);
        window.authToken = token;
        window.currentUser = user;

        // Now initialize UI components after auth is confirmed
        initAllUI();
    } catch (e) {
        // window.location.replace("/login.html");
    }
});

function initAllUI() {
    const now = new Date();
    setEl('currentDate', now.toLocaleDateString('id-ID', {
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric'
    }));

    setEl('adminName', window.currentUser?.username || 'Admin');

    // Attach tab click handlers
    document.querySelectorAll('.nav-item').forEach(btn => {
        btn.addEventListener('click', function () {
            const tab = this.getAttribute('data-tab');
            showTab(tab);
        });
    });

    // Email filter listeners
    document.getElementById('emailSearch')?.addEventListener('input', () => loadEmailList(currentEmailFolder, 1));

    // Add settings navigation event listeners
    document.querySelectorAll('.settings-nav-item').forEach(item => {
        item.addEventListener('click', function () {
            const setting = this.getAttribute('data-setting');
            showSettingsTab(setting);
        });
    });

    // Add coordinate preview listeners
    document.getElementById('latitudeInput')?.addEventListener('input', updateCoordinatePreview);
    document.getElementById('longitudeInput')?.addEventListener('input', updateCoordinatePreview);

    // Add modal coordinate preview listeners for tenant location modal
    document.getElementById('locationLat')?.addEventListener('input', () => {
      const lat = document.getElementById('locationLat')?.value;
      const lng = document.getElementById('locationLng')?.value;
      const preview = document.getElementById('coordinatePreviewModal');
      if (preview) {
        if (lat && lng) preview.innerHTML = `<span class="font-mono">${parseFloat(lat).toFixed(6)}, ${parseFloat(lng).toFixed(6)}</span>`;
        else preview.innerHTML = '<span class="text-gray-500">Belum ada koordinat dipilih</span>';
      }
    });
    document.getElementById('locationLng')?.addEventListener('input', () => {
      const lat = document.getElementById('locationLat')?.value;
      const lng = document.getElementById('locationLng')?.value;
      const preview = document.getElementById('coordinatePreviewModal');
      if (preview) {
        if (lat && lng) preview.innerHTML = `<span class="font-mono">${parseFloat(lat).toFixed(6)}, ${parseFloat(lng).toFixed(6)}</span>`;
        else preview.innerHTML = '<span class="text-gray-500">Belum ada koordinat dipilih</span>';
      }
    });

    // Add modal auto-detect button listener
    document.getElementById('detectLocationBtn')?.addEventListener('click', (event) => autoDetectLocationModal(event));

    // Add device modal button
    document.getElementById('add-device-modal-btn')?.addEventListener('click', () => {
        const modal = document.getElementById('addDeviceModal');
        modal.classList.remove('hidden');
        modal.classList.add('show');

        // Load tenant options for device modal
        fetch('/api/admin/tenants', {
            headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
        })
            .then(res => res.json())
            .then(data => {
                if (data.success) {
                    const select = document.getElementById('deviceTenantId');
                    select.innerHTML = '<option value="">Pilih Sekolah</option>';
                    data.data.forEach(tenant => {
                        const option = document.createElement('option');
                        option.value = tenant.tenant_id;
                        option.textContent = tenant.nama_sekolah;
                        option.dataset.schoolName = tenant.nama_sekolah;
                        select.appendChild(option);
                    });
                    select.addEventListener('change', function() {
                        const selected = this.options[this.selectedIndex];
                        const schoolNameInput = document.getElementById('deviceSchoolName');
                        const tokenInput = document.getElementById('deviceRegistrationToken');
                        if (schoolNameInput) schoolNameInput.value = selected ? selected.dataset.schoolName || '' : '';
                        if (tokenInput && this.value) {
                            tokenInput.value = 'YPWI-' + (this.value || 'REG').toUpperCase() + '-' + Math.random().toString(36).substring(2, 8).toUpperCase();
                        }
                    });
                }
            })
            .catch(error => console.error('Error loading tenants for device modal:', error));

            // Regenerate token button
            document.getElementById('btnRegenerateToken')?.addEventListener('click', function() {
                const tenantSelect = document.getElementById('deviceTenantId');
                const tokenInput = document.getElementById('deviceRegistrationToken');
                if (tenantSelect && tokenSelect.value && tokenInput) {
                    tokenInput.value = 'YPWI-' + tenantSelect.value.toUpperCase() + '-' + Math.random().toString(36).substring(2, 8).toUpperCase();
                }
            });
    });


    // Refresh devices button
    document.getElementById('refresh-devices')?.addEventListener('click', loadScannerDevices);

    // Add device form submit
    document.getElementById('addDeviceForm')?.addEventListener('submit', handleSubmitDevice);

    // Auto evaluation button
    document.getElementById('runAutoEvaluation')?.addEventListener('click', runAutoEvaluation);

    fetchDashboardData();

    // Load access requests for admin only
    if ((window.authToken || localStorage.getItem('token')) && window.currentUser?.role === 'admin') {
      loadAccessRequests();
    }

    // Initialize PDF report and recap view
    initPdfReport();
    initRecapView();

    // WhatsApp functionality
    setupWhatsApp();
};

// Stub functions for WhatsApp and other features
function loadTenantsForWhatsApp() { }
function loadTeachersForWhatsApp() { }
function setupMessageTemplates() { }
function runAutoEvaluation() { }
function initPdfReport() { }
function initRecapView() { }
function updateWhatsAppStatus(msg, type) { }

// WhatsApp Functions
function setupWhatsApp() {
    loadTenantsForWhatsApp();
    loadTeachersForWhatsApp();
    setupMessageTemplates();

    // Bulk WhatsApp form
    const bulkForm = document.getElementById('bulkWhatsAppForm');
    if (bulkForm) bulkForm.addEventListener('submit', async (e) => {
        e.preventDefault();

        const tenantId = document.getElementById('bulkTenantSelect').value;
        const message = document.getElementById('bulkMessage').value.trim();

        if (!tenantId || !message) {
            alert('Pilih unit sekolah dan isi pesan!');
            return;
        }

        if (!confirm(`Kirim pesan ke semua guru di unit ${tenantId}?`)) {
            return;
        }

        try {
            const btn = e.target.querySelector('button[type="submit"]');
            const originalText = btn.innerHTML;
            btn.innerHTML = '<i class="fas fa-spinner fa-spin mr-2"></i>Mengirim...';
            btn.disabled = true;

            const response = await fetch(`/api/admin/send-whatsapp-bulk/${tenantId}`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}`
                },
                body: JSON.stringify({ message })
            });

            const result = await response.json();

            if (result.success) {
                updateWhatsAppStatus(`✅ ${result.message || 'Pesan berhasil dikirim ke ' + (result.total_sent || 0) + ' guru'}`, 'success');
                document.getElementById('bulkWhatsAppForm').reset();
            } else {
                updateWhatsAppStatus(`❌ Gagal mengirim: ${result.message}`, 'error');
            }

            btn.innerHTML = originalText;
            btn.disabled = false;

        } catch (error) {
            console.error('Bulk WhatsApp error:', error);
            updateWhatsAppStatus('❌ Terjadi kesalahan saat mengirim pesan', 'error');
            e.target.querySelector('button[type="submit"]').innerHTML = '<i class="fab fa-whatsapp mr-2"></i>Kirim Pesan Massal';
            e.target.querySelector('button[type="submit"]').disabled = false;
        }
    });

    // Single WhatsApp form
    document.getElementById('singleWhatsAppForm').addEventListener('submit', async (e) => {
        e.preventDefault();

        const teacherId = document.getElementById('singleTeacherSelect').value;
        const message = document.getElementById('singleMessage').value.trim();

        if (!teacherId || !message) {
            alert('Pilih guru dan isi pesan!');
            return;
        }

        if (!confirm('Kirim pesan ke guru yang dipilih?')) {
            return;
        }

        try {
            const btn = e.target.querySelector('button[type="submit"]');
            const originalText = btn.innerHTML;
            btn.innerHTML = '<i class="fas fa-spinner fa-spin mr-2"></i>Mengirim...';
            btn.disabled = true;

            const response = await fetch(`/api/admin/send-whatsapp-single/${teacherId}`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}`
                },
                body: JSON.stringify({ message })
            });

            const result = await response.json();

            if (result.success) {
                updateWhatsAppStatus(`✅ Pesan berhasil dikirim ke ${result.recipient || 'guru'}`, 'success');
                document.getElementById('singleWhatsAppForm').reset();
            } else {
                updateWhatsAppStatus(`❌ Gagal mengirim: ${result.message}`, 'error');
            }

            btn.innerHTML = originalText;
            btn.disabled = false;

        } catch (error) {
            console.error('Single WhatsApp error:', error);
            updateWhatsAppStatus('❌ Terjadi kesalahan saat mengirim pesan', 'error');
            e.target.querySelector('button[type="submit"]').innerHTML = '<i class="fab fa-whatsapp mr-2"></i>Kirim Pesan';
            e.target.querySelector('button[type="submit"]').disabled = false;
        }
    });

    // Refresh button
    const refreshWhatsAppBtn = document.getElementById('refreshWhatsApp');
    if (refreshWhatsAppBtn) refreshWhatsAppBtn.addEventListener('click', () => {
        loadTenantsForWhatsApp();
        loadTeachersForWhatsApp();
        updateWhatsAppStatus('🔄 Data diperbarui', 'info');
    });
}

// Students Tab Functions
let currentStudentPage = 1;
let studentLimit = 25;
let totalStudents = 0;
let totalStudentPages = 0;
let studentSortBy = 'nama_siswa';
let studentSortDir = 'ASC';
let studentGenderFilterValue = '';

window.sortStudents = function (field) {
    if (studentSortBy === field) {
        studentSortDir = studentSortDir === 'ASC' ? 'DESC' : 'ASC';
    } else {
        studentSortBy = field;
        studentSortDir = 'ASC';
    }
    loadStudents(1);
};

window.loadStudents = async function (page = 1) {
    currentStudentPage = page;
    const tbody = document.getElementById('studentsTable');
    const searchInput = document.getElementById('studentSearch');
    const search = window.studentSearchValue || (searchInput ? searchInput.value.trim() : '');
    const classId = window.studentClassFilterValue || '';
    const tenantId = window.studentTenantFilterValue || window.tenantId || (JSON.parse(localStorage.getItem('user') || '{}'))?.tenant_id || (JSON.parse(localStorage.getItem('user') || '{}'))?.assignments?.[0]?.tenant_id || '';
    const gender = window.studentGenderFilterValue || '';

    tbody.innerHTML = '<tr><td colspan="11" class="px-6 py-12 text-center text-gray-500"><i class="fas fa-spinner fa-spin"></i> Memuat...</td></tr>';

    try {
        const params = new URLSearchParams({
            page,
            limit: studentLimit,
            sortBy: studentSortBy,
            sortDir: studentSortDir
        });
        if (search) params.append('search', search);
        if (classId) params.append('class_id', classId);
        if (tenantId) params.append('tenant_id', tenantId);
        if (gender) params.append('jenis_kelamin', gender);

        const response = await fetch('/api/admin/students?' + params.toString(), {
            headers: { 'Authorization': 'Bearer ' + localStorage.getItem('token') }
        });
        const data = await response.json();

if (data.success) {
            totalStudents = data.pagination?.total || 0;
            totalStudentPages = data.pagination?.totalPages || 1;

            tbody.innerHTML = data.data.map(s => `
              <tr class="${!s.nama_kelas || s.class_id === null ? 'bg-yellow-50' : ''}">
                <td class="px-6 py-4 text-center"><input type="checkbox" class="student-checkbox" value="${s.id}" onchange="updateMutasiBtnState()"></td>
                <td class="px-6 py-4">${s.nama_siswa || '-'}${!s.nama_kelas || s.class_id === null ? '<span class="text-xs text-yellow-600 font-semibold">(Belum ada kelas)</span>' : ''}</td>
                <td class="px-6 py-4">${s.nisn || '-'}</td>
                <td class="px-6 py-4">${s.nis || '-'}</td>
                <td class="px-6 py-4">${s.nama_kelas || '-'}</td>
                <td class="px-6 py-4">${s.jenis_kelamin === 'L' ? 'Laki-laki' : s.jenis_kelamin === 'P' ? 'Perempuan' : '-'}</td>
                <td class="px-6 py-4">${s.nama_sekolah || '-'}</td>
                <td class="px-6 py-4">${s.sekolah_tujuan || '-'}</td>
                <td class="px-6 py-4">${s.nama_orang_tua || '-'}<br><small>${s.no_wa_ortu || ''}</small></td>
                <td class="px-6 py-4">Rp ${(s.iuran_bulanan || 0).toLocaleString('id-ID')}</td>
                <td class="px-6 py-4">
                  <button onclick="showStudentMutasiModal(${s.id}, '${(s.nama_siswa || '').replace(/'/g, "\\'")}', '${(s.nama_sekolah || '').replace(/'/g, "\\'")}', '${s.tenant_id || ''}')" class="text-purple-600 hover:text-purple-800 mr-2" title="Mutasi">
                    <i class="fas fa-exchange-alt"></i>
                  </button>
                  <button onclick="editStudent(${s.id})" class="text-blue-600 hover:text-blue-800 mr-2" title="Edit">
                    <i class="fas fa-edit"></i>
                  </button>
                  <button onclick="deleteStudent(${s.id}, '${s.nama_siswa || ''}')" class="text-red-600 hover:text-red-800" title="Hapus">
                    <i class="fas fa-trash"></i>
                  </button>
                </td>
              </tr>
            `).join('') || '<tr><td colspan="11" class="px-6 py-12 text-center text-gray-500">Tidak ada data siswa</td></tr>';

renderStudentPagination();
        } else {
            tbody.innerHTML = '<tr><td colspan="11" class="px-6 py-12 text-center text-red-500">Gagal memuat data</td></tr>';
        }
    } catch (error) {
        tbody.innerHTML = '<tr><td colspan="11" class="px-6 py-12 text-center text-red-500">Error: ' + error.message + '</td></tr>';
    }
};


window.loadStudentClasses = async function () {
    // Populate school filter from user assignments
    const filter = document.getElementById('studentSchoolFilter');
    if (!filter) return;
    try {
        const user = JSON.parse(localStorage.getItem('user') || '{}');
        const assignments = user.assignments || [];
        const seen = new Set();
        const options = ['<option value="">Semua Sekolah (Akses Anda)</option>'];
        // Always include current tenant
        const current = window.tenantId;
        if (current && !seen.has(current)) {
            const cs = assignments.find(a => a.tenant_id === current);
            options.push(`<option value="${current}" selected>${cs ? cs.nama_sekolah : current}</option>`);
            seen.add(current);
        }
        assignments.forEach(a => {
            if (!seen.has(a.tenant_id)) {
                options.push(`<option value="${a.tenant_id}">${a.nama_sekolah || a.tenant_id}</option>`);
                seen.add(a.tenant_id);
            }
        });
        filter.innerHTML = options.join('');
        window.studentTenantFilterValue = current || '';
    } catch (e) { console.error('[STUDENT SCHOOL FILTER]', e); }
};

window.onStudentSchoolFilterChange = function () {
    const v = document.getElementById('studentSchoolFilter').value;
    window.studentTenantFilterValue = v;
    // When changing school, also reset class filter
    const cSel = document.getElementById('studentClassFilter');
    if (cSel) cSel.value = '';
    window.studentClassFilterValue = '';
    loadStudents(1);
};

window.changeStudentPage = function (newPage) {
    if (newPage < 1 || newPage > totalStudentPages) return;
    loadStudents(newPage);
};

window.changeStudentLimit = function (newLimit) {
    studentLimit = parseInt(newLimit);
    loadStudents(1);
};

function renderStudentPagination() {
    const paginationInfo = document.getElementById('studentPaginationInfo');
    if (paginationInfo) {
        paginationInfo.textContent = 'Menampilkan ' + ((currentStudentPage - 1) * studentLimit + 1) + ' - ' + Math.min(currentStudentPage * studentLimit, totalStudents) + ' dari ' + totalStudents + ' data';
    }

    const pageNumbers = document.getElementById('studentPageNumbers');
    if (pageNumbers) {
        let html = '';
        const maxVisible = 5;
        let start = Math.max(1, currentStudentPage - Math.floor(maxVisible / 2));
        let end = Math.min(totalStudentPages, start + maxVisible - 1);
        if (end - start < maxVisible - 1) start = Math.max(1, end - maxVisible + 1);

        for (let i = start; i <= end; i++) {
            html += '<button onclick="changeStudentPage(' + i + ')" class="px-3 py-1 rounded ' + (i === currentStudentPage ? 'bg-blue-600 text-white' : 'bg-white border border-gray-300 text-gray-700 hover:bg-gray-50') + '">' + i + '</button>';
        }
        pageNumbers.innerHTML = html;
    }

    const prevBtn = document.getElementById('studentPrevPageBtn');
    const nextBtn = document.getElementById('studentNextPageBtn');
    if (prevBtn) prevBtn.disabled = currentStudentPage <= 1;
    if (nextBtn) nextBtn.disabled = currentStudentPage >= totalStudentPages;
}

window.updateStudentPayment = async function (studentId, currentIuran) {
    const { value: newIuran } = await Swal.fire({
        title: 'Update Iuran Bulanan',
        input: 'number',
        inputLabel: 'Iuran Bulanan Baru',
        inputValue: currentIuran,
        inputAttributes: {
            min: 0,
            step: 1000
        },
        showCancelButton: true,
        confirmButtonText: 'Update',
        cancelButtonText: 'Batal',
        preConfirm: (value) => {
            if (value === '' || value === null) return 0;
            if (parseInt(value) < 0) return Swal.showValidationMessage('Iuran tidak boleh negatif');
            return parseInt(value);
        }
    });

    if (newIuran !== undefined) {
        try {
            const response = await fetch('/api/admin/students/' + studentId + '/payment', {
                method: 'PUT',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': 'Bearer ' + localStorage.getItem('token')
                },
                body: JSON.stringify({ iuran_bulanan: newIuran })
            });
            const data = await response.json();
            if (data.success) {
                Swal.fire('Berhasil', 'Iuran berhasil diupdate', 'success');
                loadStudents(currentStudentPage);
            } else {
                Swal.fire('Error', data.message, 'error');
            }
        } catch (error) {
            alert('Terjadi kesalahan saat menghapus');
        }
    }
}

window.showTeacherTransferModal = async function () {
    const selectedIds = getSelectedTeacherIds();
    if (selectedIds.length === 0) {
        alert('Pilih guru yang ingin dimutasi');
        return;
    }

    const tenantsRes = await fetch('/api/admin/tenants', {
        headers: { 'Authorization': 'Bearer ' + localStorage.getItem('token') }
    });
    const tenantsData = await tenantsRes.json();
    const tenants = tenantsData.success ? tenantsData.data : [];

    Swal.fire({
        title: 'Mutasi Guru',
        html: `
          <select id="transferTenantSelect" class="swal2-input">
            <option value="">Pilih Sekolah Tujuan</option>
            ${tenants.map(t => `<option value="${t.tenant_id}">${t.nama_sekolah}</option>`).join('')}
          </select>
          <input id="transferJabatan" class="swal2-input" placeholder="Jabatan di Sekolah Baru" value="Guru">
        `,
        showCancelButton: true,
        confirmButtonText: 'Mutasi',
        preConfirm: () => ({
            tenant_id: document.getElementById('transferTenantSelect').value,
            jabatan_di_unit: document.getElementById('transferJabatan').value
        })
    }).then(async (result) => {
        if (result.isConfirmed && result.value.tenant_id) {
            try {
                const promises = selectedIds.map(id =>
                    fetch('/api/admin/teachers/' + id + '/transfer', {
                        method: 'PUT',
                        headers: {
                            'Content-Type': 'application/json',
                            'Authorization': 'Bearer ' + localStorage.getItem('token')
                        },
                        body: JSON.stringify(result.value)
                    })
                );
                await Promise.all(promises);
                Swal.fire('Berhasil', 'Guru berhasil dipindahkan', 'success');
                fetchTeachers(currentPage);
            } catch (error) {
                Swal.fire('Error', 'Gagal memindahkan guru', 'error');
            }
        }
    });
}

window.showStudentTransferModal = async function () {
    const selectedIds = getSelectedStudentIds();
    if (selectedIds.length === 0) {
        alert('Pilih siswa yang ingin dimutasi');
        return;
    }

    const tenantsRes = await fetch('/api/admin/tenants', {
        headers: { 'Authorization': 'Bearer ' + localStorage.getItem('token') }
    });
    const tenantsData = await tenantsRes.json();
    const tenants = tenantsData.success ? tenantsData.data : [];

    let classes = [];
    let selectedTenantId = '';
    const loadClasses = async (tenantId) => {
        if (!tenantId) {
            classes = [];
            return;
        }
        const classesRes = await fetch('/api/admin/classes?tenant_id=' + tenantId, {
            headers: { 'Authorization': 'Bearer ' + localStorage.getItem('token') }
        });
        const classesData = await classesRes.json();
        classes = classesData.success ? classesData.data : [];
    };

    const tenantSelect = document.createElement('select');
    tenantSelect.innerHTML = '<option value="">Pilih Sekolah Tujuan</option>' + tenants.map(t => `<option value="${t.tenant_id}">${t.nama_sekolah}</option>`).join('');

    Swal.fire({
        title: 'Mutasi Siswa',
        html: `
          <select id="studentTransferTenant" class="swal2-input" onchange="window.loadTransferClasses(this.value)">
            <option value="">Pilih Sekolah Tujuan</option>
            ${tenants.map(t => `<option value="${t.tenant_id}">${t.nama_sekolah}</option>`).join('')}
          </select>
          <select id="studentTransferClass" class="swal2-input">
            <option value="">Pilih Kelas Tujuan</option>
          </select>
        `,
        showCancelButton: true,
        confirmButtonText: 'Mutasi',
        preConfirm: () => ({
            tenant_id: document.getElementById('studentTransferTenant').value,
            class_id: document.getElementById('studentTransferClass').value
        })
    }).then(async (result) => {
        if (result.isConfirmed && result.value.tenant_id) {
            try {
                const promises = selectedIds.map(id =>
                    fetch('/api/admin/students/' + id + '/transfer', {
                        method: 'PUT',
                        headers: {
                            'Content-Type': 'application/json',
                            'Authorization': 'Bearer ' + localStorage.getItem('token')
                        },
                        body: JSON.stringify(result.value)
                    })
                );
                await Promise.all(promises);
                Swal.fire('Berhasil', 'Siswa berhasil dipindahkan', 'success');
                loadStudents(currentStudentPage);
            } catch (error) {
                Swal.fire('Error', 'Gagal memindahkan siswa', 'error');
            }
        }
    });
}

window.loadTransferClasses = async function (tenantId) {
    const classSelect = document.getElementById('studentTransferClass');
    if (!tenantId) {
        classSelect.innerHTML = '<option value="">Pilih Kelas Tujuan</option>';
        return;
    }
    const res = await fetch('/api/admin/classes?tenant_id=' + tenantId, {
        headers: { 'Authorization': 'Bearer ' + localStorage.getItem('token') }
    });
    const data = await res.json();
    if (data.success) {
        classSelect.innerHTML = '<option value="">Pilih Kelas Tujuan</option>' + data.data.map(c => `<option value="${c.id}">${c.nama_kelas}</option>`).join('');
    }
}

window.showAddStudentModal = function () {
    Swal.fire({
        title: 'Tambah Siswa Baru',
        html: `
          <input id="sw_nis" class="swal2-input" placeholder="NIS" required>
          <input id="sw_nisn" class="swal2-input" placeholder="NISN">
          <input id="sw_nama" class="swal2-input" placeholder="Nama Siswa" required>
          <select id="sw_kelas" class="swal2-input"></select>
          <input id="sw_iuran" class="swal2-input" placeholder="Iuran Bulanan" type="number">
        `,
        didOpen: async () => {
            const res = await fetch('/api/admin/classes', {
                headers: { 'Authorization': 'Bearer ' + localStorage.getItem('token') }
            });
            const cls = await res.json();
            if (cls.success) {
                document.getElementById('sw_kelas').innerHTML = '<option value="">Pilih Kelas</option>' + cls.data.map(c => `<option value="${c.id}">${c.nama_kelas}</option>`).join('');
            }
        },
        preConfirm: () => {
            return {
                nis: document.getElementById('sw_nis').value,
                nisn: document.getElementById('sw_nisn').value,
                nama_siswa: document.getElementById('sw_nama').value,
                class_id: document.getElementById('sw_kelas').value,
                iuran_bulanan: document.getElementById('sw_iuran').value
            };
        }
    }).then(async (result) => {
        if (result.isConfirmed) {
            const res = await fetch('/api/admin/students', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': 'Bearer ' + localStorage.getItem('token')
                },
                body: JSON.stringify({ ...result.value, tenant_id: window.currentUser?.tenant_id })
            });
            const data = await res.json();
            if (data.success) {
                Swal.fire('Berhasil', 'Siswa berhasil ditambahkan', 'success');
                loadStudents();
            } else {
                Swal.fire('Error', data.message, 'error');
            }
        }
    });
};

// Student Filter Modal
window.showStudentFilterModal = function () {
    const currentTenantFilter = window.studentTenantFilterValue || '';
    const currentClassFilter = window.studentClassFilterValue || '';
    const currentGenderFilter = window.studentGenderFilterValue || '';

    Swal.fire({
        title: 'Filter Siswa',
        html: `
       <div class="text-left space-y-3">
          <div>
            <label class="block text-sm font-medium text-gray-700 mb-1">Sekolah</label>
            <select id="filterTenant" class="swal2-input w-full">
              <option value="">Semua Sekolah</option>
            </select>
          </div>
          <div>
            <label class="block text-sm font-medium text-gray-700 mb-1">Kelas</label>
            <select id="filterClass" class="swal2-input w-full">
              <option value="">Semua Kelas</option>
            </select>
          </div>
          <div>
            <label class="block text-sm font-medium text-gray-700 mb-1">Jenis Kelamin</label>
            <select id="filterGender" class="swal2-input w-full">
              <option value="">Semua</option>
              <option value="L">Laki-laki</option>
              <option value="P">Perempuan</option>
            </select>
          </div>
       </div>
      `,
        didOpen: async () => {
            document.getElementById('filterGender').value = currentGenderFilter;
            const tenantRes = await fetch('/api/admin/tenants', {
                headers: { 'Authorization': 'Bearer ' + localStorage.getItem('token') }
            });
            const tenantData = await tenantRes.json();
            if (tenantData.success) {
                document.getElementById('filterTenant').innerHTML += tenantData.data.map(t => `<option value="${t.tenant_id}" ${t.tenant_id === currentTenantFilter || t.tenant_id === window.currentUser?.tenant_id ? 'selected' : ''}>${t.nama_sekolah}</option>`).join('');
            }

            const loadFilteredClasses = async () => {
                const selectedTenantId = document.getElementById('filterTenant').value;
                const classRes = await fetch('/api/admin/classes' + (selectedTenantId ? '?tenant_id=' + selectedTenantId : ''), {
                    headers: { 'Authorization': 'Bearer ' + localStorage.getItem('token') }
                });
                const classData = await classRes.json();
                if (classData.success) {
                    const classSelect = document.getElementById('filterClass');
                    classSelect.innerHTML = '<option value="">Semua Kelas</option>';
                    classData.data.forEach(c => {
                        const selected = c.id == currentClassFilter ? 'selected' : '';
                        classSelect.innerHTML += `<option value="${c.id}" ${selected}>${c.nama_kelas}</option>`;
                    });
                }
            };

            document.getElementById('filterTenant').addEventListener('change', loadFilteredClasses);
            await loadFilteredClasses();
        },
        showCancelButton: true,
        confirmButtonText: 'Terapkan Filter',
        cancelButtonText: 'Batal'
    }).then(async (result) => {
        if (result.isConfirmed) {
            window.studentTenantFilterValue = document.getElementById('filterTenant').value;
            window.studentClassFilterValue = document.getElementById('filterClass').value;
            window.studentGenderFilterValue = document.getElementById('filterGender').value;
            loadStudents();
        }
    });
};

// Teacher Filter Modal
window.showTeacherFilterModal = function () {
    const currentTenantFilter = window.teacherTenantFilterValue || '';

    Swal.fire({
        title: 'Filter Guru',
        html: `
      <div class="text-left space-y-3">
        <div>
          <label class="block text-sm font-medium text-gray-700 mb-1">Sekolah</label>
          <select id="teacherFilterTenant" class="swal2-input w-full">
            <option value="">Semua Sekolah</option>
          </select>
        </div>
        <div>
          <label class="block text-sm font-medium text-gray-700 mb-1">Status Kepegawaian</label>
          <select id="teacherFilterStatus" class="swal2-input w-full">
            <option value="">Semua Status</option>
            <option value="PNS">PNS</option>
            <option value="Non-PNS">Non-PNS</option>
            <option value="Kontrak">Kontrak</option>
          </select>
        </div>
      </div>
            `,
        didOpen: async () => {
            const res = await fetch('/api/admin/tenants', {
                headers: { 'Authorization': 'Bearer ' + localStorage.getItem('token') }
            });
            const data = await res.json();
            if (data.success) {
                document.getElementById('teacherFilterTenant').innerHTML += data.data.map(t => `<option value="${t.tenant_id}">${t.nama_sekolah}</option>`).join('');
            }
        },
        showCancelButton: true,
        confirmButtonText: 'Terapkan Filter',
        cancelButtonText: 'Batal'
    }).then((result) => {
        if (result.isConfirmed) {
            window.teacherTenantFilterValue = document.getElementById('teacherFilterTenant').value;
            window.teacherStatusFilterValue = document.getElementById('teacherFilterStatus').value;
            fetchTeachers(1);
        }
    });
};

window.loadTeacherTenants = async function () {
    // Hidden tenant filter for teacher modal
};

// Make functions globally available for onclick attributes
window.showAddTeacherModal = showAddTeacherModal;
window.showAddRuleModal = showAddRuleModal;
window.refreshTenantLocations = refreshTenantLocations;
window.hideTeacherModal = hideTeacherModal;
window.hideRuleModal = hideRuleModal;
window.hideLocationModal = hideLocationModal;
window.editTeacher = editTeacher;
window.deleteTeacher = deleteTeacher;
window.toggleSelectAll = toggleSelectAll;
window.updateSelectAll = updateSelectAll;
window.deleteSelectedTeachers = deleteSelectedTeachers;
window.createUsersForSelected = createUsersForSelected;
window.createUser = createUser;
window.editRule = editRule;
window.deleteRule = deleteRule;
window.showSettingsTab = showSettingsTab;
window.showAccountModal = showAccountModal;
window.closeAccountModal = closeAccountModal;
window.toggleSelectAllNoAccount = toggleSelectAllNoAccount;
window.sendEmailToSelected = sendEmailToSelected;
window.loadAkunGuru = loadAkunGuru;
window.showAddTeacherModal = showAddTeacherModal;
window.hideTeacherModal = hideTeacherModal;
window.showAddRuleModal = showAddRuleModal;
window.hideRuleModal = hideRuleModal;
window.hideLocationModal = hideLocationModal;
window.deleteSelectedTeachers = deleteSelectedTeachers;
window.createUsersForSelected = createUsersForSelected;
window.refreshTenantLocations = refreshTenantLocations;

// Stub functions untuk fitur yang belum diimplementasi sepenuhnya
window.openWhatsAppMessenger = function () { };
window.showMutasiTeachersModal = async function (id, nama, oldSchool, oldTenant) {
    const modal = document.getElementById('teacherMutasiModal');
    if (!modal) return;

    document.getElementById('mutasiTeacherId').value = id || '';
    document.getElementById('mutasiTeacherName').value = nama || '-';
    document.getElementById('mutasiOldSchool').value = oldSchool || '-';
    document.getElementById('mutasiReason').value = '';

    const targetWrapper = document.getElementById('mutasiTargetWrapper');
    const targetSel = document.getElementById('mutasiTarget');

    const authHdr = () => ({ 'Authorization': 'Bearer ' + (window.authToken || localStorage.getItem('token') || '') });
    const tenantsRes = await fetch('/api/admin/tenants?limit=500', { headers: authHdr() });
    const tenantsData = await tenantsRes.json();
    const tenants = tenantsData.success ? tenantsData.data : [];

    const currentOldTenant = String(oldTenant || '').split(',')[0];
    targetSel.innerHTML = '<option value="">Pilih Sekolah Tujuan</option>' +
      tenants.filter(t => String(t.tenant_id) !== currentOldTenant).map(t => `<option value="${t.tenant_id}">${t.nama_sekolah}</option>`).join('') +
      '<option value="other">Lainnya...</option>';

    document.getElementById('mutasiOtherInput').classList.add('hidden');
    document.getElementById('mutasiType').value = 'transfer';
    targetWrapper.classList.remove('hidden');

    modal.classList.add('show');
  };

  window.closeTeacherMutasiModal = function () {
    const modal = document.getElementById('teacherMutasiModal');
    if (modal) modal.classList.remove('show');
  };

  window.toggleTeacherMutasiType = function () {
    const type = document.getElementById('mutasiType').value;
    const targetWrapper = document.getElementById('mutasiTargetWrapper');
    targetWrapper.classList.toggle('hidden', type !== 'transfer');
  };

  window.toggleTeacherMutasiOtherInput = function () {
    const target = document.getElementById('mutasiTarget').value;
    const otherInput = document.getElementById('mutasiOtherInput');
    otherInput.classList.toggle('hidden', target !== 'other');
  };

  window.submitTeacherMutasi = async function () {
    const teacherId = document.getElementById('mutasiTeacherId').value;
    const mutasiType = document.getElementById('mutasiType').value;
    const targetTenant = document.getElementById('mutasiTarget').value;
    const otherSchoolName = document.getElementById('mutasiOtherSchoolName').value.trim();
    const reason = document.getElementById('mutasiReason').value.trim();

    if (mutasiType === 'transfer' && !targetTenant) {
      alert('Pilih tujuan mutasi');
      return;
    }

    if (!reason) {
      alert('Alasan mutasi wajib diisi');
      return;
    }

    try {
      const authHdr = () => ({ 'Authorization': 'Bearer ' + (window.authToken || localStorage.getItem('token') || '') });

      if (mutasiType === 'transfer' && targetTenant) {
        const finalTenantId = targetTenant === 'other' ? otherSchoolName : targetTenant;
        const res = await fetch('/api/admin/mutasi/teachers/' + teacherId + '/adopt', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHdr() },
          body: JSON.stringify({ tenant_id: finalTenantId, jabatan_di_unit: 'Guru' })
        });
        const data = await res.json();
        closeTeacherMutasiModal();
        fetchTeachers(1);
        if (data.success) {
          showToast(data.message || 'Guru berhasil dimutasi ke sekolah tujuan', 'success');
        } else {
          showToast(data.message || 'Gagal memindahkan guru', 'error');
        }
      } else {
        const res = await fetch('/api/admin/mutasi/teachers/' + teacherId + '/initiate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHdr() },
          body: JSON.stringify({ reason: (mutasiType === 'keluar' ? 'Keluar/Resign: ' : '') + reason })
        });
        const data = await res.json();
        closeTeacherMutasiModal();
        fetchTeachers(1);
        if (data.success) {
          showToast(data.message || 'Mutasi berhasil diproses', 'success');
        } else {
          showToast(data.message || 'Gagal memproses mutasi', 'error');
        }
      }
    } catch (e) {
      console.error('[TEACHER MUTASI]', e);
      showToast('Terjadi kesalahan', 'error');
    }
  };
window.loadStudentPaymentSummary = function () { };
window.loadEmploymentRules = function () { };
window.createBackup = function () { };
window.restoreDatabase = function () { };
// ============================================================
// SK GURU FUNCTIONALITY
// ============================================================

const skGuruAuthHdr = () => ({ 'Authorization': 'Bearer ' + (window.authToken || localStorage.getItem('token') || '') });
let skGuruTeacherSearchTimeout = null;
let skGuruCurrentPreviewData = null;

window.showSkGuruModal = async function () {
    const modal = document.getElementById('skGuruModal');
    if (modal) { modal.classList.remove('hidden'); modal.classList.add('show'); }
    
    const hintEl = document.getElementById('skLastNumberHint');
    if (hintEl) {
        hintEl.classList.add('hidden');
        hintEl.textContent = '';
    }
    
    try {
        const res = await fetch('/api/sk-guru/last-number', { headers: skGuruAuthHdr() });
        const result = await res.json();
        if (result.success && result.data && result.data.no_surat) {
            if (hintEl) {
                hintEl.textContent = 'Nomor surat terakhir: ' + result.data.no_surat;
                hintEl.classList.remove('hidden');
            }
        }
    } catch (e) {
        console.error('[SK GURU] last-number fetch error:', e);
    }
};

window.hideSkGuruModal = function () {
     const modal = document.getElementById('skGuruModal');
     if (modal) { modal.classList.remove('show'); modal.classList.add('hidden'); }
     const form = document.getElementById('skGuruForm');
     if (form) form.reset();
     const teacherIdInput = document.getElementById('skTeacherId');
     if (teacherIdInput) teacherIdInput.value = '';
     const searchInput = document.getElementById('skTeacherSearch');
     if (searchInput) searchInput.value = '';
     const suggestionsBox = document.getElementById('skTeacherSuggestions');
     if (suggestionsBox) { suggestionsBox.innerHTML = ''; suggestionsBox.classList.add('hidden'); }

      const tglMulaiInput = document.getElementById('skTglMulai');
      const useTodayCheckbox = document.getElementById('skUseTodayAsStart');
      if (tglMulaiInput) tglMulaiInput.value = '';
      if (useTodayCheckbox) useTodayCheckbox.checked = false;
      const noSuratHint = document.getElementById('skNoSuratHint');
      if (noSuratHint) noSuratHint.textContent = '';
      const lastNumberHint = document.getElementById('skLastNumberHint');
      if (lastNumberHint) { lastNumberHint.textContent = ''; lastNumberHint.classList.add('hidden'); }
     
     setTimeout(() => {
       window.updateSkAutoDates && window.updateSkAutoDates();
     }, 100);
 };

document.addEventListener('DOMContentLoaded', function() {
    const skTglMulai = document.getElementById('skTglMulai');
    const skTglSelesai = document.getElementById('skTglSelesai');
    const skUseTodayAsStart = document.getElementById('skUseTodayAsStart');
    const skTentangType = document.getElementById('skTentangType');
    
    if (skTglMulai) {
        skTglMulai.addEventListener('change', function () {
            const useTodayCheckbox = document.getElementById('skUseTodayAsStart');
            if (useTodayCheckbox) useTodayCheckbox.checked = false;
            window.updateSkAutoDates();
        });
    }
    if (skTglSelesai) {
        skTglSelesai.addEventListener('change', window.updateSkAutoDates);
    }
    if (skUseTodayAsStart) {
        skUseTodayAsStart.addEventListener('change', window.updateSkAutoDates);
    }
    if (skTentangType) {
        skTentangType.addEventListener('change', window.updateSkTentangFromType);
    }
});

window.hideSkPreviewModal = function () {
    const previewModal = document.getElementById('skPreviewModal');
    if (previewModal) { previewModal.classList.remove('show'); previewModal.classList.add('hidden'); }
    skGuruCurrentPreviewData = null;
    window.showSkGuruModal();
};

window.backToSkGuruForm = function () {
    const previewModal = document.getElementById('skPreviewModal');
    if (previewModal) { previewModal.classList.remove('show'); previewModal.classList.add('hidden'); }
    window.showSkGuruModal();
};

window.updateSkAutoDates = function() {
    const tglMulaiInput = document.getElementById('skTglMulai');
    const autoDateInput = document.getElementById('skTglMulaiAuto');
    const useTodayCheckbox = document.getElementById('skUseTodayAsStart');

    const today = new Date();
    const todayMonth = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0');

    if (useTodayCheckbox?.checked && tglMulaiInput) {
        tglMulaiInput.value = todayMonth;
    }

    if (autoDateInput) {
        autoDateInput.value = tglMulaiInput?.value || todayMonth;
    }
};

window.updateSkTentangFromType = function() {
    const tentangType = document.getElementById('skTentangType')?.value;
    const tentangInput = document.getElementById('skTentang');
    const unitInput = document.getElementById('skUnit');
    const periodHelp = document.getElementById('skPeriodHelp');
    const tglSelesaiInput = document.getElementById('skTglSelesai');
    const tglMulaiInput = document.getElementById('skTglMulai');
    
    if (!tentangType || !tentangInput) return;
    
    const tentag_map = {
        'baru': 'PENGANGKATAN GURU',
        'kembali': 'PENGANGKATAN KEMBALI GURU',
        'honorer_guru': 'PENGANGKATAN GURU HONOR',
        'honorer_pegawai': 'PENGANGKATAN PEGAWAI HONOR',
        'kontrak_guru': 'PENGANGKATAN GURU KONTRAK',
        'kontrak_pegawai': 'PENGANGKATAN PEGAWAI KONTRAK',
        'tetap_guru': 'PENGANGKATAN GURU TETAP',
        'tetap_pegawai': 'PENGANGKATAN PEGAWAI TETAP',
        'pimpinan': 'PENGANGKATAN PIMPINAN'
    };
    
    const tentag_label = tentag_map[tentangType] || 'PENGANGKATAN GURU';
    const unit = unitInput?.value || '';
    
    tentangInput.value = tentag_label + ' (' + unit + ')';
    
    if (periodHelp) {
        if (tentangType === 'pimpinan') {
            periodHelp.textContent = 'Periode untuk Pimpinan: 4 tahun hingga akhir Desember tahun ke-4.';
        } else {
            periodHelp.textContent = 'Periode untuk Guru: 1 tahun hingga akhir Desember tahun ini.';
        }
    }
    
    if (tglSelesaiInput) {
        const today = new Date();
        const currYear = today.getFullYear();
        const idnMonths = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
        const decMonthIdx = idnMonths.indexOf('Desember');
        const lastDayDec = new Date(currYear, decMonthIdx + 1, 0).getDate();
        
        const isPimpinan = tentangType === 'pimpinan';
        const periodYears = isPimpinan ? 4 : 1;
        const endYear = currYear + periodYears - 1;
        tglSelesaiInput.value = String(endYear) + '-' + String(decMonthIdx + 1).padStart(2, '0');
    }
};

window.previewSkGuru = async function () {
    const teacherId = document.getElementById('skTeacherId')?.value;
    const tentangType = document.getElementById('skTentangType')?.value;
    const pt = document.getElementById('skPT')?.value;
    const tmt = document.getElementById('skTmt')?.value;
    const noSurat = document.getElementById('skNoSurat')?.value;
    const tglMulai = document.getElementById('skTglMulai')?.value;
    const tglSelesai = document.getElementById('skTglSelesai')?.value;
    const tentang = document.getElementById('skTentang')?.value;

    if (!teacherId) {
        showToast('Pilih guru terlebih dahulu', 'error');
        return;
    }

    try {
        const res = await fetch('/api/sk-guru/preview', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...skGuruAuthHdr() },
            body: JSON.stringify({ teacher_id: teacherId, tentang_type: tentangType, pt: pt || '', tmt_custom: tmt || '', no_surat: noSurat || '', tgl_mulai_custom: tglMulai || '', tgl_selesai_custom: tglSelesai || '', tentang: tentang || '' })
        });
        const data = await res.json();
        if (data.success && data.data) {
            skGuruCurrentPreviewData = data.data;
            document.getElementById('previewNoSurat').textContent = data.data.no_surat || '-';
            document.getElementById('previewTentang').textContent = data.data.tentang || '-';
            document.getElementById('previewTglMulai').textContent = data.data.tglMulai || '-';
            document.getElementById('previewTglSelesai').textContent = data.data.tglSelesai || '-';
            document.getElementById('previewNama').textContent = data.data.nama || '-';
            document.getElementById('previewTtl').textContent = data.data.ttl || '-';
            document.getElementById('previewTmt').textContent = data.data.tmt || '-';
            document.getElementById('previewPt').textContent = data.data.pt || '-';
            document.getElementById('previewNiy').textContent = data.data.niy || '-';
            document.getElementById('previewUnit').textContent = data.data.unit || '-';
            document.getElementById('previewJabatan').textContent = data.data.jabatan || '-';
            document.getElementById('previewStatus').textContent = data.data.status || '-';
            document.getElementById('previewBh').textContent = data.data.bh || '-';
            document.getElementById('previewBm').textContent = data.data.bm || '-';
            const masa = data.data.tglMulai && data.data.tglSelesai ? data.data.tglMulai + ' - ' + data.data.tglSelesai : '-';
            document.getElementById('previewMasa').textContent = masa;

            const previewModal = document.getElementById('skPreviewModal');
            if (previewModal) { previewModal.classList.remove('hidden'); previewModal.classList.add('show'); }
            const skGuruModal = document.getElementById('skGuruModal');
            if (skGuruModal) { skGuruModal.classList.remove('show'); skGuruModal.classList.add('hidden'); }
        } else {
            showToast(data.message || 'Gagal mempreviu SK', 'error');
        }
    } catch (e) {
        console.error('[SK GURU PREVIEW]', e);
        showToast('Terjadi kesalahan saat mempreviu', 'error');
    }
};

window.confirmGenerateSk = async function () {
    if (!skGuruCurrentPreviewData) {
        showToast('Silakan preview SK terlebih dahulu', 'error');
        return;
    }

    const teacherId = document.getElementById('skTeacherId')?.value;
    const tentangType = document.getElementById('skTentangType')?.value;
    const pt = document.getElementById('skPT')?.value;
    const tmt = document.getElementById('skTmt')?.value;
    const format = document.getElementById('skFormat')?.value || 'pdf';
    const noSurat = document.getElementById('skNoSurat')?.value;
    const tglMulai = document.getElementById('skTglMulai')?.value;
    const tglSelesai = document.getElementById('skTglSelesai')?.value;
    const tentang = document.getElementById('skTentang')?.value;
    console.log('[SK GURU GENERATE OUT]', { noSurat, tglMulai, tglSelesai, tentang });

    if (!teacherId) {
        showToast('Pilih guru terlebih dahulu', 'error');
        return;
    }

    const downloadBtn = event?.target;
    if (downloadBtn) {
        downloadBtn.disabled = true;
        downloadBtn.innerHTML = '<i class="fas fa-spinner fa-spin mr-2"></i>Generating...';
    }

    try {
        const res = await fetch('/api/sk-guru/generate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...skGuruAuthHdr() },
            body: JSON.stringify({ teacher_id: teacherId, tentang_type: tentangType, pt: pt || '', tmt_custom: tmt || '', format: format, no_surat: noSurat || '', tgl_mulai_custom: tglMulai || '', tgl_selesai_custom: tglSelesai || '', tentang: tentang || '' })
        });

        if (!res.ok) {
            const data = await res.json().catch(() => null);
            throw new Error(data?.message || 'Gagal generate SK');
        }

        const blob = await res.blob();
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = format === 'docx' ? 'SK_Guru.docx' : 'SK_Guru.pdf';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.URL.revokeObjectURL(url);

        window.hideSkPreviewModal();
        window.hideSkGuruModal();
        showToast('SK Guru berhasil digenerate dan diunduh', 'success');
    } catch (e) {
        console.error('[SK GURU GENERATE]', e);
        showToast(e.message || 'Terjadi kesalahan saat generate SK', 'error');
    } finally {
        if (downloadBtn) {
            downloadBtn.disabled = false;
            downloadBtn.innerHTML = '<i class="fas fa-download mr-2"></i>Download SK';
        }
    }
};

let skBulkRows = [];
let skBulkSearch = '';

window.openSkBulkModal = async function () {
    const modal = document.getElementById('skBulkModal');
    if (modal) { modal.classList.remove('hidden'); modal.classList.add('show'); }
    skBulkRows = [];
    skBulkSearch = '';
    const searchInput = document.getElementById('skBulkSearch');
    if (searchInput) searchInput.value = '';
    renderSkBulkTable();
    updateSkBulkSelectedInfo();
    await loadSkBulkTenantOptions();
    await loadSkBulkCandidates();
};

window.hideSkBulkModal = function () {
    const modal = document.getElementById('skBulkModal');
    if (modal) { modal.classList.remove('show'); modal.classList.add('hidden'); }
    skBulkRows = [];
};

window.loadSkBulkTenantOptions = async function () {
    const select = document.getElementById('skBulkTenant');
    if (!select) return;
    try {
        const res = await fetch('/api/admin/tenants', { headers: skGuruAuthHdr() });
        const data = await res.json();
        if (data.success && data.data) {
            const allOption = '<option value="all">Semua Sekolah</option>';
            select.innerHTML = allOption + data.data.map(t => '<option value="' + t.tenant_id + '">' + (t.nama_sekolah || t.tenant_id) + '</option>').join('');
            if (data.data.length === 1) select.value = data.data[0].tenant_id;
        }
    } catch (e) {
        console.error('[SK BULK] load tenants error:', e);
    }
};

const SK_BULK_IDN_MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
window.fmtDateDisplay = function (v) {
    if (!v) return '-';
    const parts = String(v).split('-');
    if (parts.length < 2) return v;
    const y = parts[0], m = parts[1];
    const d = parts[2] ? parseInt(parts[2], 10) : 1;
    const mi = parseInt(m, 10) - 1;
    return d + ' ' + (SK_BULK_IDN_MONTHS[mi] || '') + ' ' + y + ' M';
};
window.computePeriodeFromDates = function (mulaiStr, selesaiStr) {
    if (!mulaiStr || !selesaiStr) return '';
    const pm = String(mulaiStr).split('-'), ps = String(selesaiStr).split('-');
    if (pm.length < 2 || ps.length < 2) return '';
    const m = new Date(parseInt(pm[0], 10), parseInt(pm[1], 10) - 1, pm[2] ? parseInt(pm[2], 10) : 1);
    const s = new Date(parseInt(ps[0], 10), parseInt(ps[1], 10) - 1, ps[2] ? parseInt(ps[2], 10) : 1);
    let totalMonths = (s.getFullYear() - m.getFullYear()) * 12 + (s.getMonth() - m.getMonth());
    if (s.getDate() < m.getDate()) totalMonths--;
    if (totalMonths < 0) totalMonths = 0;
    const years = Math.floor(totalMonths / 12), months = totalMonths % 12;
    if (years >= 1) return years + ' Tahun' + (months > 0 ? ' ' + months + ' Bulan' : '');
    return months + ' Bulan';
};
window.toDateInputValue = function (v, isEnd) {
    if (!v) return '';
    const parts = String(v).split('-');
    if (parts.length >= 3) return parts[0] + '-' + parts[1] + '-' + parts[2];
    if (parts.length === 2) {
        const y = parts[0], m = parts[1];
        if (isEnd) {
            const lastDay = new Date(parseInt(y, 10), parseInt(m, 10), 0).getDate();
            return y + '-' + m + '-' + String(lastDay).padStart(2, '0');
        }
        return y + '-' + m + '-01';
    }
    return '';
};
window.updateSkBulkPeriodeAuto = function () {
    const mulai = document.getElementById('skBulkTglMulai')?.value;
    const selesai = document.getElementById('skBulkTglSelesai')?.value;
    const periodeInput = document.getElementById('skBulkPeriode');
    if (!periodeInput || periodeInput.value) return;
    periodeInput.value = computePeriodeFromDates(mulai, selesai) || '';
};
window.applySkBulkDates = async function () {
    const mulai = document.getElementById('skBulkTglMulai')?.value;
    const selesai = document.getElementById('skBulkTglSelesai')?.value;
    const periode = (document.getElementById('skBulkPeriode')?.value || '').trim();
    const jabatan = (document.getElementById('skBulkJabatan')?.value || '').trim();
    const tentang = (document.getElementById('skBulkTentang')?.value || '').trim();
    if (!mulai && !selesai && !periode && !jabatan && !tentang) { showToast('Isi minimal satu field', 'warning'); return; }
    const selected = skBulkRows.filter(r => r.selected);
    if (selected.length === 0) { showToast('Pilih setidaknya satu guru dulu', 'warning'); return; }
    const result = await Swal.fire({
        title: 'Terapkan Periode SK',
        html: '<p class="text-sm text-gray-600">Menerapkan tanggal mulai' + (mulai ? ' <b>' + mulai + '</b>' : ' (tidak berubah)') + ', tanggal akhir' + (selesai ? ' <b>' + selesai + '</b>' : ' (tidak berubah)') + (periode ? ', periode <b>' + periode + '</b>' : ', periode otomatis') + (jabatan ? ', jabatan <b>' + jabatan + '</b>' : '') + (tentang ? ', tentang <b>' + tentang + '</b>' : '') + ' ke <b>' + selected.length + ' guru</b> terpilih.</p>',
        icon: 'warning',
        showCancelButton: true,
        confirmButtonText: 'Ya, Terapkan',
        cancelButtonText: 'Batal',
        confirmButtonColor: '#3b82f6'
    });
    if (!result.isConfirmed) return;
    for (const r of selected) {
        if (mulai) r.sk.tgl_mulai_month = mulai;
        if (selesai) r.sk.tgl_selesai_month = selesai;
        if (periode) r.sk.periode_custom = periode;
        if (jabatan) r.sk.jabatan = jabatan;
        if (tentang) r.sk.tentang = tentang;
        r.sk.tgl_mulai = fmtDateDisplay(r.sk.tgl_mulai_month);
        r.sk.tgl_selesai = fmtDateDisplay(r.sk.tgl_selesai_month);
        r.sk.periode = (r.sk.tgl_mulai_month && r.sk.tgl_selesai_month) ? (r.sk.tgl_mulai + ' - ' + r.sk.tgl_selesai) : '-';
    }
    renderSkBulkTable();
    updateSkBulkSelectedInfo();
    showToast('Periode diterapkan ke ' + selected.length + ' guru', 'success');
};

window.loadSkBulkCandidates = async function () {
    const tenantSelect = document.getElementById('skBulkTenant');
    const tenantId = tenantSelect?.value || 'all';
    const infoEl = document.getElementById('skBulkInfo');
    if (infoEl) infoEl.textContent = 'Memuat daftar guru...';
    try {
        const res = await fetch('/api/sk-guru/bulk-candidates?tenant_id=' + encodeURIComponent(tenantId), { headers: skGuruAuthHdr() });
        const ct = res.headers.get('content-type') || '';
        if (!res.ok || !ct.includes('application/json')) {
            throw new Error('Respons server tidak valid (HTTP ' + res.status + '). Endpoint /api/sk-guru/bulk-candidates tidak mengembalikan JSON.');
        }
        const data = await res.json();
        if (data.success) {
            skBulkRows = (data.data || []).map(r => ({
                teacher_id: r.teacher_id,
                nama: r.nama,
                nik: r.nik,
                nama_sekolah: r.nama_sekolah,
                unit: r.unit,
                qualified: r.qualified,
                years_of_service: r.years_of_service,
                min_years: r.min_years,
                already_has_sk: r.already_has_sk,
                selected: r.qualified && !r.already_has_sk,
                manual_verified: false,
                tenant_id: r.tenant_id,
                sk: r.sk || {}
            }));
            renderSkBulkTable();
            updateSkBulkSelectedInfo();

            // Clear bulk apply fields
            const fields = ['skBulkTglMulai', 'skBulkTglSelesai', 'skBulkPeriode', 'skBulkJabatan', 'skBulkTentang'];
            fields.forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });

            if (infoEl) {
                const belumLayak = skBulkRows.filter(r => !r.qualified && !r.already_has_sk).length;
                infoEl.textContent = skBulkRows.length + ' guru aktif dimuat' + (data.note ? ' — ' + data.note : '') + '. Nomor surat bersifat provisional; nomor final ditetapkan saat generate.' + (belumLayak > 0 ? ' ' + belumLayak + ' guru belum layak (masa kerja di bawah syarat): centang "Verifikasi" pada kolom Verifikasi untuk tetap generate SK-nya.' : '');
            }
        } else {
            showToast(data.message || 'Gagal memuat kandidat bulk SK', 'error');
            if (infoEl) infoEl.textContent = 'Gagal memuat data.';
        }
    } catch (e) {
        console.error('[SK BULK CANDIDATES]', e);
        const msg = (e && e.message) ? e.message : 'Terjadi kesalahan saat memuat kandidat';
        showToast('Gagal memuat kandidat SK: ' + msg, 'error');
        if (infoEl) infoEl.textContent = 'Gagal memuat data: ' + msg;
    }
};

window.filterSkBulkTable = function () {
    skBulkSearch = (document.getElementById('skBulkSearch')?.value || '').toLowerCase();
    renderSkBulkTable();
};

window.toggleSkBulkSelectAll = function (checkbox) {
    try {
        const checked = checkbox?.checked || false;
        skBulkRows.forEach(r => { r.selected = checked && (r.qualified || r.manual_verified); });
        renderSkBulkTable();
        updateSkBulkSelectedInfo();
    } catch (e) {
        console.error('toggleSkBulkSelectAll error:', e);
    }
};

window.toggleSkBulkSelectAllBtn = function () {
    skBulkRows.forEach(r => { r.selected = (r.qualified || r.manual_verified); });
    renderSkBulkTable();
    updateSkBulkSelectedInfo();
};

window.toggleSkBulkUnselectAllBtn = function () {
    skBulkRows.forEach(r => { r.selected = false; });
    renderSkBulkTable();
    updateSkBulkSelectedInfo();
};

window.handleSkBulkRowClick = function (idx, checkbox) {
    const row = skBulkRows[idx];
    if (row) {
        row.selected = checkbox.checked;
    }
    updateSkBulkSelectedInfo();
    return true;
};

window.toggleSkBulkRow = function (idx, checkbox) {
    const row = skBulkRows[idx];
    if (row) row.selected = checkbox ? checkbox.checked : !row.selected;
    // Update select all checkbox state (without triggering onchange)
    const selectAll = document.getElementById('skBulkSelectAll');
    if (selectAll) {
        const filteredRows = skBulkRows.filter(r => {
            if (!skBulkSearch) return true;
            const hay = ((r.nama || '') + ' ' + (r.nik || '')).toLowerCase();
            return hay.includes(skBulkSearch);
        });
        const handler = selectAll.onchange;
        selectAll.onchange = null;
        selectAll.checked = filteredRows.length > 0 && filteredRows.every(r => r.selected);
        selectAll.indeterminate = filteredRows.some(r => r.selected) && !filteredRows.every(r => r.selected);
        selectAll.onchange = handler;
    }
    updateSkBulkSelectedInfo();
};

window.toggleSkBulkManualVerify = function (index) {
    const row = skBulkRows[index];
    if (!row) return;
    row.manual_verified = !row.manual_verified;
    row.selected = row.manual_verified;
    renderSkBulkTable();
    updateSkBulkSelectedInfo();
};

window.renderSkBulkTable = function () {
    const tbody = document.getElementById('skBulkTable');
    if (!tbody) return;
    const rows = skBulkRows.filter(r => {
        if (!skBulkSearch) return true;
        const hay = ((r.nama || '') + ' ' + (r.nik || '')).toLowerCase();
        return hay.includes(skBulkSearch);
    });
    if (rows.length === 0) {
        tbody.innerHTML = '<tr><td colspan="12" class="px-4 py-8 text-center text-gray-500">' + (skBulkRows.length === 0 ? 'Klik "Muat Daftar Guru" untuk menampilkan kandidat' : 'Tidak ada yang cocok dengan pencarian') + '</td></tr>';
        return;
    }
    tbody.innerHTML = rows.map(r => {
        const idx = skBulkRows.indexOf(r);
        const statusBadge = r.already_has_sk
            ? '<span class="text-blue-600">Sudah punya SK</span>'
            : (r.qualified
                ? '<span class="text-green-600">✓ Layak (' + r.years_of_service + ' thn)</span>'
                : (r.manual_verified
                    ? '<span class="text-amber-600">⚠ Verifikasi Manual (' + r.years_of_service + '/' + r.min_years + ' thn)</span>'
                    : '<span class="text-red-600">✗ ' + r.years_of_service + '/' + r.min_years + ' thn</span>'));
        const canSelect = r.qualified || r.manual_verified;
        const selectCheckbox = canSelect
            ? '<input type="checkbox" ' + (r.selected ? 'checked' : '') + ' onclick="handleSkBulkRowClick(' + idx + ', this)" onchange="return false;">'
            : '<input type="checkbox" disabled title="Belum layak — centang Verifikasi dulu">';
        const verifyCell = (r.qualified || r.already_has_sk)
            ? '<span class="text-gray-400 text-xs">—</span>'
            : '<label class="inline-flex items-center text-xs cursor-pointer select-none"><input type="checkbox" ' + (r.manual_verified ? 'checked' : '') + ' onchange="toggleSkBulkManualVerify(' + idx + ')" class="mr-1"> Verifikasi</label>';
        return '<tr class="hover:bg-gray-50">' +
            '<td class="px-3 py-2">' + selectCheckbox + '</td>' +
            '<td class="px-3 py-2 text-gray-400">Akan ditetapkan</td>' +
            '<td class="px-3 py-2 font-medium">' + (r.nama || '-') + '<div class="text-xs text-gray-400">NIK: ' + (r.nik || '-') + '</div></td>' +
            '<td class="px-3 py-2">' + (r.nama_sekolah || '-') + '<div class="text-xs text-gray-400">' + (r.unit || '-') + '</div></td>' +
            '<td class="px-3 py-2">' + (r.sk.tentang || '-') + '</td>' +
            '<td class="px-3 py-2">' + (r.sk.periode || '-') + '</td>' +
            '<td class="px-3 py-2">' + (r.sk.tmt || '-') + '</td>' +
            '<td class="px-3 py-2">' + (r.sk.pt || '-') + '</td>' +
            '<td class="px-3 py-2">' + (r.sk.niy || '-') + '</td>' +
            '<td class="px-3 py-2 text-xs">' + statusBadge + '</td>' +
            '<td class="px-3 py-2">' + verifyCell + '</td>' +
            '<td class="px-3 py-2"><button type="button" onclick="openSkBulkEdit(' + idx + ')" class="text-blue-600 hover:text-blue-800" title="Edit"><i class="fas fa-edit"></i></button></td>' +
            '</tr>';
    }).join('');
};

window.updateSkBulkSelectedInfo = function () {
    const n = skBulkRows.filter(r => r.selected).length;
    const info = document.getElementById('skBulkSelectedInfo');
    if (info) info.textContent = n + ' guru terpilih';
    const btn = document.getElementById('skBulkGenerateBtn');
    if (btn) btn.innerHTML = '<i class="fas fa-file-export mr-2"></i>Generate SK Terpilih (' + n + ')';
};

window.openSkBulkEdit = function (index) {
    const row = skBulkRows[index];
    if (!row) return;
    const typeSel = document.getElementById('skBulkEditType');
    if (typeSel) typeSel.value = row.sk.tentang_type || 'baru';
    const noSurat = document.getElementById('skBulkEditNoSurat');
    if (noSurat) noSurat.value = row.sk.no_surat || '';
    const tentang = document.getElementById('skBulkEditTentang');
    if (tentang) tentang.value = row.sk.tentang || '';
    const tglMulai = document.getElementById('skBulkEditTglMulai');
    if (tglMulai) tglMulai.value = toDateInputValue(row.sk.tgl_mulai_month, false);
    const tglSelesai = document.getElementById('skBulkEditTglSelesai');
    if (tglSelesai) tglSelesai.value = toDateInputValue(row.sk.tgl_selesai_month, true);
    const periodeEdit = document.getElementById('skBulkEditPeriode');
    if (periodeEdit) periodeEdit.value = row.sk.periode_custom || '';
    const pt = document.getElementById('skBulkEditPT');
    if (pt) pt.value = row.sk.pt || '';
    const tmt = document.getElementById('skBulkEditTmt');
    if (tmt) tmt.value = row.sk.tmt_month || '';
    const jabatan = document.getElementById('skBulkEditJabatan');
    if (jabatan) jabatan.value = row.sk.jabatan || '';
    const namaEl = document.getElementById('skBulkEditNama');
    if (namaEl) namaEl.textContent = (row.nama || '-') + ' — ' + (row.nama_sekolah || '-') + (row.unit ? ' / ' + row.unit : '');
    const idxInput = document.getElementById('skBulkEditIndex');
    if (idxInput) idxInput.value = index;
    const modal = document.getElementById('skBulkEditModal');
    if (modal) { modal.classList.remove('hidden'); modal.classList.add('show'); }
};

window.hideSkBulkEditModal = function () {
    const modal = document.getElementById('skBulkEditModal');
    if (modal) { modal.classList.remove('show'); modal.classList.add('hidden'); }
};

window.updateSkBulkEditTentang = function () {
    const typeSel = document.getElementById('skBulkEditType');
    const tentangInput = document.getElementById('skBulkEditTentang');
    const tglSelesaiInput = document.getElementById('skBulkEditTglSelesai');
    if (!typeSel) return;
    const tentag_map = {
        'baru': 'PENGANGKATAN GURU',
        'kembali': 'PENGANGKATAN KEMBALI GURU',
        'honorer_guru': 'PENGANGKATAN GURU HONOR',
        'honorer_pegawai': 'PENGANGKATAN PEGAWAI HONOR',
        'kontrak_guru': 'PENGANGKATAN GURU KONTRAK',
        'kontrak_pegawai': 'PENGANGKATAN PEGAWAI KONTRAK',
        'tetap_guru': 'PENGANGKATAN GURU TETAP',
        'tetap_pegawai': 'PENGANGKATAN PEGAWAI TETAP',
        'pimpinan': 'PENGANGKATAN PIMPINAN'
    };
    const label = tentag_map[typeSel.value] || 'PENGANGKATAN GURU';
    const idx = parseInt(document.getElementById('skBulkEditIndex')?.value, 10);
    const row = skBulkRows[idx];
    const sekolah = row?.nama_sekolah || '';
    if (tentangInput) tentangInput.value = sekolah ? label + ' (' + sekolah + ')' : label;
    if (tglSelesaiInput) {
        const today = new Date();
        const isPimpinan = typeSel.value === 'pimpinan';
        const endYear = today.getFullYear() + (isPimpinan ? 4 : 1) - 1;
        tglSelesaiInput.value = endYear + '-12-31';
    }
    const periodeInput = document.getElementById('skBulkEditPeriode');
    if (periodeInput && !periodeInput.value) {
        const tglMulaiInput = document.getElementById('skBulkEditTglMulai');
        periodeInput.value = computePeriodeFromDates(tglMulaiInput?.value || '', tglSelesaiInput?.value || '');
    }
};

window.saveSkBulkEdit = function () {
    const idx = parseInt(document.getElementById('skBulkEditIndex')?.value, 10);
    const row = skBulkRows[idx];
    if (!row) {
        showToast('Baris tidak ditemukan', 'error');
        return;
    }
    row.sk.tentang_type = document.getElementById('skBulkEditType')?.value || 'baru';
    row.sk.no_surat = document.getElementById('skBulkEditNoSurat')?.value || '';
    row.sk.tentang = document.getElementById('skBulkEditTentang')?.value || '';
    row.sk.tgl_mulai_month = document.getElementById('skBulkEditTglMulai')?.value || '';
    row.sk.tgl_selesai_month = document.getElementById('skBulkEditTglSelesai')?.value || '';
    row.sk.periode_custom = document.getElementById('skBulkEditPeriode')?.value || '';
    row.sk.pt = document.getElementById('skBulkEditPT')?.value || '';
    row.sk.tmt_month = document.getElementById('skBulkEditTmt')?.value || '';
    row.sk.jabatan = document.getElementById('skBulkEditJabatan')?.value || '';

    const idnMonths = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
    const fmtTmtDisplay = (m) => {
        if (!m) return '-';
        const parts = m.split('-');
        if (parts.length < 2) return m;
        const mi = parseInt(parts[1], 10) - 1;
        return (idnMonths[mi] || '').toUpperCase() + ' ' + parts[0];
    };
    row.sk.tgl_mulai = fmtDateDisplay(row.sk.tgl_mulai_month);
    row.sk.tgl_selesai = fmtDateDisplay(row.sk.tgl_selesai_month);
    row.sk.tmt = fmtTmtDisplay(row.sk.tmt_month);
    row.sk.periode = (row.sk.tgl_mulai_month && row.sk.tgl_selesai_month) ? (row.sk.tgl_mulai + ' - ' + row.sk.tgl_selesai) : '-';

    hideSkBulkEditModal();
    renderSkBulkTable();
    showToast('Perubahan disimpan', 'success');
};

window.submitSkBulkGenerate = async function () {
    const selected = skBulkRows.filter(r => r.selected);
    if (selected.length === 0) {
        showToast('Pilih setidaknya satu guru terlebih dahulu', 'warning');
        return;
    }
    // Step 1: Preview - get proposed surat numbers
    const btn = document.getElementById('skBulkGenerateBtn');
    if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin mr-2"></i>Memuat nomor surat...'; }

    const payload = {
            rows: selected.map(r => ({
            teacher_id: r.teacher_id,
            nama: r.nama,
            tenant_id: r.tenant_id,
            tentang_type: r.sk.tentang_type || 'baru',
            pt: r.sk.pt || '',
            tmt_custom: r.sk.tmt_month || '',
            no_surat: r.sk.no_surat || '',
            tgl_mulai_custom: r.sk.tgl_mulai_month || '',
            tgl_selesai_custom: r.sk.tgl_selesai_month || '',
            tentang: r.sk.tentang || '',
            periode_custom: r.sk.periode_custom || '',
            jabatan: r.sk.jabatan || '',
            manual_verified: !!r.manual_verified
        }))
    };

    let previewData;
    try {
        const previewRes = await fetch('/api/sk-guru/bulk-generate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...skGuruAuthHdr() },
            body: JSON.stringify({ ...payload, preview_only: true })
        });
        previewData = await previewRes.json();
    } catch (e) {
        if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-file-export mr-2"></i>Generate SK Terpilih (' + selected.length + ')'; }
        showToast('Gagal memuat nomor surat', 'error');
        return;
    }

    if (!previewData.success) {
        if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-file-export mr-2"></i>Generate SK Terpilih (' + selected.length + ')'; }
        showToast(previewData.message || 'Gagal memuat preview', 'error');
        return;
    }

    const proposed = previewData.data?.proposed || [];
    const skipped = previewData.data?.skipped || [];
    const errors = previewData.data?.errors || [];

    // Build preview HTML
    let previewHtml = '<p class="text-sm mb-2"><b>' + proposed.length + ' guru akan di-generate:</b></p>';
    if (proposed.length > 0) {
        previewHtml += '<div class="max-h-40 overflow-y-auto text-left text-xs mb-2 border rounded p-2">';
        previewHtml += proposed.map(p => '<div>' + (p.nama || '-') + ' → <b>' + (p.no_surat || '-') + '</b></div>').join('');
        previewHtml += '</div>';
    }
    if (skipped.length > 0) {
        previewHtml += '<p class="text-sm mb-1 text-yellow-600">' + skipped.length + ' dilewati:</p><div class="max-h-24 overflow-y-auto text-left text-xs mb-2">' + skipped.map(s => '<div>' + (s.nama || '-') + ': ' + (s.reason || '') + '</div>').join('') + '</div>';
    }
    if (errors.length > 0) {
        previewHtml += '<p class="text-sm mb-1 text-red-600">' + errors.length + ' gagal:</p><div class="max-h-24 overflow-y-auto text-left text-xs">' + errors.map(e => '<div>' + (e.nama || '-') + ': ' + (e.reason || '') + '</div>').join('') + '</div>';
    }

    if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-file-export mr-2"></i>Generate SK Terpilih (' + selected.length + ')'; }

    // Step 2: Confirm with surat numbers shown
    const confirmResult = await Swal.fire({
        title: 'Konfirmasi Generate SK',
        html: previewHtml,
        icon: proposed.length > 0 ? 'info' : 'warning',
        showCancelButton: true,
        confirmButtonText: 'Generate Sekarang',
        cancelButtonText: 'Batal',
        confirmButtonColor: '#16a34a'
    });
    if (!confirmResult.isConfirmed) return;

    if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin mr-2"></i>Starting...'; }

    // Generate unique jobId for this bulk generate
    const jobId = 'sk-bulk-' + Date.now() + '-' + Math.random().toString(36).substr(2, 9);

    try {
        const res = await fetch('/api/sk-guru/bulk-generate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...skGuruAuthHdr() },
            body: JSON.stringify({ ...payload, jobId })
        });
        const data = await res.json();
        
        if (!data.success) {
            throw new Error(data.message || 'Gagal memulai generate');
        }

        // Show progress modal and start polling
        showBulkGenerateProgress(jobId, data.data?.total || selected.length, data.jobId);

    } catch (e) {
        if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-file-export mr-2"></i>Generate SK Terpilih (' + selected.length + ')'; }
        showToast('Gagal memulai generate: ' + e.message, 'error');
    }
}

window.downloadSkBulkZip = async function (teacherIds) {
    if (!Array.isArray(teacherIds) || teacherIds.length === 0) {
        showToast('Tidak ada data untuk diunduh', 'warning');
        return;
    }

    // First, get the SK IDs from the list (since bulk generate returns teacher_ids, not SK IDs)
    try {
        const res = await fetch('/api/sk-guru/list', { headers: skGuruAuthHdr() });
        const data = await res.json();
        if (!data.success || !data.data) {
            showToast('Gagal memuat daftar SK', 'error');
            return;
        }

        // Find SK IDs for the generated teachers (most recent ones)
        const skList = data.data;
        const skIds = [];
        for (const tid of teacherIds) {
            // Find the most recent SK for this teacher
            const teacherSks = skList.filter(sk => sk.teacher_id === tid).sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
            if (teacherSks.length > 0) {
                skIds.push(teacherSks[0].id);
            }
        }

        if (skIds.length === 0) {
            showToast('Tidak ditemukan SK untuk diunduh', 'warning');
            return;
        }

        showSkLoading('Mengunduh ZIP SK', 'Menyiapkan ' + skIds.length + ' file PDF...', 'Mengambil daftar SK...');
        updateSkLoading(20, 'Server memproses PDF...', 'Ini bisa memakan waktu beberapa detik...');
        
        // Download ZIP
        const downloadRes = await fetch('/api/sk-guru/bulk-download', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...skGuruAuthHdr() },
            body: JSON.stringify({ sk_ids: skIds })
        });

        updateSkLoading(60, 'Menerima file ZIP...', 'Mengunduh...');
        if (!downloadRes.ok) {
            const err = await downloadRes.json().catch(() => ({ message: 'Download gagal' }));
            hideSkLoading();
            showToast(err.message || 'Gagal mengunduh ZIP', 'error');
            return;
        }

        updateSkLoading(80, 'Mengunduh file...', 'Menyimpan ke perangkat...');
        const blob = await downloadRes.blob();
        updateSkLoading(95, 'Menyimpan...', 'Hampir selesai...');
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `SK_Bulk_${Date.now()}.zip`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.URL.revokeObjectURL(url);
        updateSkLoading(100, 'Selesai!', 'ZIP berhasil diunduh');
        setTimeout(hideSkLoading, 500);
        showToast('ZIP berhasil diunduh', 'success');

    } catch (e) {
        console.error('[SK BULK DOWNLOAD]', e);
        hideSkLoading();
        showToast('Terjadi kesalahan saat mengunduh ZIP', 'error');
    }
};

window.loadSkAutomationSettings = async function () {
    try {
        const res = await fetch('/api/sk-guru/settings', { headers: skGuruAuthHdr() });
        const data = await res.json();
        if (data.success && data.data) {
            const s = data.data;
            const minYearsInput = document.getElementById('minServiceYears');
            if (minYearsInput) minYearsInput.value = s.min_service_years || 2;
            const enabledCheckbox = document.getElementById('autoGenerateEnabled');
            if (enabledCheckbox) enabledCheckbox.checked = s.auto_generate_enabled ? true : false;
            const dateInput = document.getElementById('autoGenerateDate');
            if (dateInput) dateInput.value = s.auto_generate_date || '01-01';

            const toggleBtn = document.getElementById('toggleAutoGenerateBtn');
            const toggleLabel = document.getElementById('toggleAutoGenerateLabel');
            if (toggleBtn) {
                if (s.auto_generate_enabled) {
                    toggleBtn.classList.remove('bg-gray-400');
                    toggleBtn.classList.add('bg-green-600');
                    toggleBtn.textContent = 'AKTIF';
                } else {
                    toggleBtn.classList.remove('bg-green-600');
                    toggleBtn.classList.add('bg-gray-400');
                    toggleBtn.textContent = 'MATI';
                }
            }
            if (toggleLabel) {
                toggleLabel.textContent = s.auto_generate_enabled ? 'Auto-generate: AKTIF' : 'Auto-generate: MATI';
            }
        }
    } catch (e) {
        console.error('[SK GURU SETTINGS LOAD]', e);
    }
};

window.toggleAutoGenerateSk = async function () {
    try {
        const res = await fetch('/api/sk-guru/settings', { headers: skGuruAuthHdr() });
        const data = await res.json();
        if (data.success && data.data) {
            const currentlyEnabled = data.data.auto_generate_enabled ? true : false;
            const res2 = await fetch('/api/sk-guru/save-settings', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...skGuruAuthHdr() },
                body: JSON.stringify({
                    min_service_years: data.data.min_service_years || 2,
                    auto_generate_enabled: !currentlyEnabled,
                    auto_generate_date: data.data.auto_generate_date || '01-01'
                })
            });
            const result = await res2.json();
            if (result.success) {
                showToast(result.message || 'Pengaturan berhasil diperbarui', 'success');
                window.loadSkAutomationSettings();
            } else {
                showToast(result.message || 'Gagal memperbarui pengaturan', 'error');
            }
        }
    } catch (e) {
        console.error('[SK GURU TOGGLE]', e);
        showToast('Terjadi kesalahan', 'error');
    }
};

window.loadSkApprovalList = async function () {
    const container = document.getElementById('skApprovalList');
    if (!container) return;

    container.innerHTML = '<tr><td colspan="7" class="px-4 py-8 text-center text-gray-500"><i class="fas fa-spinner fa-spin mr-2"></i>Memuat data...</td></tr>';

    try {
        const res = await fetch('/api/sk-guru/approval', { headers: skGuruAuthHdr() });
        const data = await res.json();
        if (data.success && data.data && data.data.length > 0) {
            container.innerHTML = data.data.map(t => {
                const qualifiedClass = t.qualified ? 'text-green-600' : 'text-red-600';
                const qualifiedText = t.qualified ? '✓ Layak' : '✗ Tidak layak';
                const alreadyGen = t.already_generated ? '<span class="text-blue-600">Sudah dibuat</span>' : '';
                const approvedBadge = t.approval_status === 'approved' ? '<span class="text-green-600 font-medium">Disetujui</span>' :
                    t.approval_status === 'rejected' ? '<span class="text-red-600">Ditolak</span>' :
                    '<span class="text-yellow-600">Menunggu</span>';
                const checkbox = (!t.qualified || t.already_generated || t.approval_status === 'approved')
                    ? '<input type="checkbox" disabled class="ml-2">'
                    : '<input type="checkbox" name="approval_ids" value="' + t.teacher_id + '" class="ml-2">';
                return '<tr>' +
                    '<td class="px-4 py-3 text-sm">' + checkbox + (t.nama || '-') + '</td>' +
                    '<td class="px-4 py-3 text-sm">' + (t.tenant_name || '-') + '</td>' +
                    '<td class="px-4 py-3 text-sm">' + (t.unit || '-') + '</td>' +
                    '<td class="px-4 py-3 text-sm ' + qualifiedClass + '">' + qualifiedText + ' (' + (t.years_of_service || 0) + ' tahun)</td>' +
                    '<td class="px-4 py-3 text-sm">' + alreadyGen + '</td>' +
                    '<td class="px-4 py-3 text-sm">' + approvedBadge + '</td>' +
                    '<td class="px-4 py-3 text-sm">' + (t.approval_status === 'approved' || !t.qualified || t.already_generated
                        ? '<button disabled class="text-green-600 mr-1" title="Sudah disetujui"><i class="fas fa-check"></i></button>'
                        : '<button onclick="approveSkGuru(' + t.teacher_id + ')" class="text-blue-600 hover:text-blue-800 mr-1" title="Setujui"><i class="fas fa-check"></i></button>') + '</td>' +
                    '</tr>';
            }).join('');
        } else {
            container.innerHTML = '<tr><td colspan="7" class="px-4 py-8 text-center text-gray-500"><i class="fas fa-file-alt text-3xl mb-2"></i><p>Tidak ada guru yang perlu disetujui</p></td></tr>';
        }
    } catch (e) {
        console.error('[SK GURU APPROVAL LIST]', e);
        container.innerHTML = '<tr><td colspan="7" class="px-4 py-8 text-center text-gray-500">Gagal memuat data</td></tr>';
    }
};

window.approveSkGuru = async function (teacherId) {
    try {
        const res = await fetch('/api/sk-guru/approve', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...skGuruAuthHdr() },
            body: JSON.stringify({ teacher_ids: [teacherId] })
        });
        const data = await res.json();
        if (data.success) {
            showToast(data.message || 'Guru disetujui', 'success');
            window.loadSkApprovalList();
        } else {
            showToast(data.message || 'Gagal menyetujui guru', 'error');
        }
    } catch (e) {
        console.error('[SK GURU APPROVE]', e);
        showToast('Terjadi kesalahan', 'error');
    }
};

window.approveSelectedSkGuru = async function () {
    const checkboxes = document.querySelectorAll('input[name="approval_ids"]:checked');
    if (checkboxes.length === 0) {
        showToast('Pilih setidaknya satu guru', 'warning');
        return;
    }
    const teacherIds = Array.from(checkboxes).map(cb => parseInt(cb.value));
    try {
        const res = await fetch('/api/sk-guru/approve', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...skGuruAuthHdr() },
            body: JSON.stringify({ teacher_ids: teacherIds })
        });
        const data = await res.json();
        if (data.success) {
            showToast(data.message || 'Guru disetujui', 'success');
            window.loadSkApprovalList();
        } else {
            showToast(data.message || 'Gagal menyetujui guru', 'error');
        }
    } catch (e) {
        console.error('[SK GURU APPROVE SELECTED]', e);
        showToast('Terjadi kesalahan', 'error');
    }
};

window.saveSkAutomationSettings = async function () {
    const minServiceYears = document.getElementById('minServiceYears')?.value;
    const autoGenerateEnabled = document.getElementById('autoGenerateEnabled')?.checked;
    const autoGenerateDate = document.getElementById('autoGenerateDate')?.value;

    const saveBtn = event?.target;
    if (saveBtn) {
        saveBtn.disabled = true;
        saveBtn.innerHTML = '<i class="fas fa-spinner fa-spin mr-2"></i>Menyimpan...';
    }

    try {
        const res = await fetch('/api/sk-guru/save-settings', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...skGuruAuthHdr() },
            body: JSON.stringify({
                min_service_years: minServiceYears,
                auto_generate_enabled: autoGenerateEnabled,
                auto_generate_date: autoGenerateDate
            })
        });
        const data = await res.json();
        if (data.success) {
            showToast(data.message || 'Pengaturan berhasil disimpan', 'success');
        } else {
            showToast(data.message || 'Gagal menyimpan pengaturan', 'error');
        }
    } catch (e) {
        console.error('[SK GURU SETTINGS]', e);
        showToast('Terjadi kesalahan saat menyimpan pengaturan', 'error');
    } finally {
        if (saveBtn) {
            saveBtn.disabled = false;
            saveBtn.innerHTML = '<i class="fas fa-save mr-2"></i>Simpan Pengaturan';
        }
    }
};

window.searchSkGuruList = function (value) {
    if (typeof window.loadSkGuruList !== 'function') return;
    if (window._skGuruSearchTimer) clearTimeout(window._skGuruSearchTimer);
    window._skGuruSearchTimer = setTimeout(function () {
        window.loadSkGuruList(value || '');
    }, 300);
};

window.loadSkGuruList = async function (searchQuery) {
    const tableBody = document.getElementById('skGuruTable');
    if (!tableBody) return;

    tableBody.innerHTML = '<tr><td colspan="8" class="px-4 py-8 text-center text-gray-500"><i class="fas fa-spinner fa-spin mr-2"></i>Memuat data SK Guru...</td></tr>';

    try {
        let listUrl = '/api/sk-guru/list';
        if (searchQuery !== undefined && searchQuery !== null && String(searchQuery).trim() !== '') {
            listUrl += '?q=' + encodeURIComponent(String(searchQuery).trim());
        }
        const res = await fetch(listUrl, { headers: skGuruAuthHdr() });
        const data = await res.json();
        if (data.success && data.data && data.data.length > 0) {
            tableBody.innerHTML = data.data.map(sk => {
                const createdDate = sk.created_at ? new Date(sk.created_at).toLocaleDateString('id-ID') : '-';
                const tmtDate = sk.tmt || '-';
                let actions = '<button onclick="viewSK(' + sk.id + ')" class="text-green-600 hover:text-green-800 mr-2" title="Lihat"><i class="fas fa-eye"></i></button>';
                actions += '<button onclick="downloadSkGuru(' + sk.id + ')" class="text-blue-600 hover:text-blue-800 mr-2" title="Unduh"><i class="fas fa-download"></i></button>';
                actions += '<button onclick="deleteSkGuru(' + sk.id + ', \'' + (sk.teacher_name || sk.nama || '').replace(/'/g, "\\'") + '\')" class="text-red-600 hover:text-red-800 mr-2" title="Hapus"><i class="fas fa-trash"></i></button>';
                return '<tr>' +
                    '<td class="px-4 py-3 text-sm"><input type="checkbox" class="sk-list-row-checkbox w-4 h-4" value="' + sk.id + '" onchange="updateSkListBulkBar()"></td>' +
                    '<td class="px-4 py-3 text-sm">' + (sk.no_surat || '-') + '</td>' +
                    '<td class="px-4 py-3 text-sm font-medium">' + (sk.teacher_name || sk.nama || '-') + '</td>' +
                    '<td class="px-4 py-3 text-sm">' + (sk.tentang || '-') + '</td>' +
                    '<td class="px-4 py-3 text-sm">' + (sk.niy || '-') + '</td>' +
                    '<td class="px-4 py-3 text-sm">' + (tmtDate) + '</td>' +
                    '<td class="px-4 py-3 text-sm">' + (createdDate) + '</td>' +
                    '<td class="px-4 py-3 text-sm">' + actions + '</td>' +
                    '</tr>';
            }).join('');
        } else {
            tableBody.innerHTML = '<tr><td colspan="8" class="px-4 py-8 text-center text-gray-500"><i class="fas fa-file-alt text-3xl mb-2"></i><p>Tidak ada data SK Guru</p></td></tr>';
        }
        // Reset bulk bar
        const selectAll = document.getElementById('skListSelectAll');
        if (selectAll) selectAll.checked = false;
        const bulkBar = document.getElementById('skListBulkBar');
        if (bulkBar) bulkBar.classList.add('hidden');
    } catch (e) {
        console.error('[SK GURU LIST]', e);
        tableBody.innerHTML = '<tr><td colspan="8" class="px-4 py-8 text-center text-gray-500">Gagal memuat data</td></tr>';
    }
};

window.toggleSkListSelectAll = function (checkbox) {
    const checked = checkbox?.checked;
    document.querySelectorAll('.sk-list-row-checkbox').forEach(cb => {
        cb.checked = checked;
    });
    updateSkListBulkBar();
};

window.updateSkListBulkBar = function () {
    const checkboxes = document.querySelectorAll('.sk-list-row-checkbox:checked');
    const count = checkboxes.length;
    const bulkActions = document.getElementById('skListBulkActions');
    const countEl = document.getElementById('skListSelectedCount');
    const selectAll = document.getElementById('skListSelectAll');
    
    if (count > 0) {
        if (bulkActions) bulkActions.classList.remove('hidden');
        if (bulkActions) bulkActions.classList.add('flex');
        if (countEl) countEl.textContent = count + ' SK terpilih';
    } else {
        if (bulkActions) bulkActions.classList.add('hidden');
        if (bulkActions) bulkActions.classList.remove('flex');
    }
    
    // Update select all checkbox state
    const allCheckboxes = document.querySelectorAll('.sk-list-row-checkbox');
    if (selectAll && allCheckboxes.length > 0) {
        selectAll.checked = count === allCheckboxes.length;
        selectAll.indeterminate = count > 0 && count < allCheckboxes.length;
    }
};

window.downloadSkListBulkZip = async function () {
    const checkboxes = document.querySelectorAll('.sk-list-row-checkbox:checked');
    const skIds = Array.from(checkboxes).map(cb => parseInt(cb.value, 10));
    
    if (skIds.length === 0) {
        showToast('Pilih minimal satu SK untuk diunduh', 'warning');
        return;
    }

    showSkLoading('Mengunduh ZIP SK', 'Menyiapkan ' + skIds.length + ' file PDF...', 'Mengirim request ke server...');
    try {
        updateSkLoading(20, 'Server memproses PDF...', 'Ini bisa memakan waktu beberapa detik...');
        const res = await fetch('/api/sk-guru/bulk-download', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...skGuruAuthHdr() },
            body: JSON.stringify({ sk_ids: skIds })
        });

        updateSkLoading(60, 'Menerima file ZIP...', 'Ukuran: ' + (res.headers.get('content-length') || 'unknown') + ' bytes');
        if (!res.ok) {
            const err = await res.json().catch(() => ({ message: 'Download gagal' }));
            hideSkLoading();
            showToast(err.message || 'Gagal mengunduh ZIP', 'error');
            return;
        }

        updateSkLoading(80, 'Mengunduh file...', 'Menyimpan ke perangkat...');
        const blob = await res.blob();
        updateSkLoading(95, 'Menyimpan...', 'Hampir selesai...');
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `SK_Bulk_${Date.now()}.zip`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.URL.revokeObjectURL(url);
        updateSkLoading(100, 'Selesai!', 'ZIP berhasil diunduh');
        setTimeout(hideSkLoading, 500);
        showToast('ZIP berhasil diunduh', 'success');
    } catch (e) {
        console.error('[SK LIST BULK DOWNLOAD]', e);
        hideSkLoading();
        showToast('Terjadi kesalahan saat mengunduh ZIP', 'error');
    }
};

window.deleteSkListBulk = async function () {
    const checkboxes = document.querySelectorAll('.sk-list-row-checkbox:checked');
    const skIds = Array.from(checkboxes).map(cb => parseInt(cb.value, 10));
    
    if (skIds.length === 0) {
        showToast('Pilih minimal satu SK untuk dihapus', 'warning');
        return;
    }

    const confirmResult = await Swal.fire({
        title: 'Hapus SK Terpilih?',
        html: 'Yakin ingin menghapus <b>' + skIds.length + ' SK</b>?<br><span class="text-sm text-amber-600">Nomor surat akan direset untuk tenant/tahun yang tidak memiliki SK tersisa.</span>',
        icon: 'warning',
        showCancelButton: true,
        confirmButtonText: 'Ya, Hapus Semua',
        cancelButtonText: 'Batal',
        confirmButtonColor: '#dc2626'
    });
    if (!confirmResult.isConfirmed) return;

    showSkLoading('Menghapus SK (Bulk)', 'Menghapus ' + skIds.length + ' SK...', 'Memproses...');
    try {
        let successCount = 0;
        let errorCount = 0;
        
        for (let i = 0; i < skIds.length; i++) {
            const skId = skIds[i];
            updateSkLoading(Math.round((i / skIds.length) * 90), 'Menghapus SK ' + (i + 1) + ' dari ' + skIds.length, 'ID: ' + skId);
            
            try {
                const res = await fetch('/api/sk-guru/' + skId, {
                    method: 'DELETE',
                    headers: skGuruAuthHdr()
                });
                const data = await res.json();
                if (data.success) {
                    successCount++;
                } else {
                    errorCount++;
                    console.error('[DELETE SK BULK] Error for ID ' + skId + ':', data.message);
                }
            } catch (e) {
                errorCount++;
                console.error('[DELETE SK BULK] Exception for ID ' + skId + ':', e);
            }
        }
        
        updateSkLoading(100, 'Selesai!', 'Berhasil: ' + successCount + ', Gagal: ' + errorCount);
        setTimeout(hideSkLoading, 500);
        
        if (successCount > 0) {
            showToast(successCount + ' SK berhasil dihapus', 'success');
            loadSkGuruList();
        }
        if (errorCount > 0) {
            showToast(errorCount + ' SK gagal dihapus', 'error');
        }
    } catch (e) {
        console.error('[DELETE SK LIST BULK]', e);
        hideSkLoading();
        showToast('Terjadi kesalahan saat menghapus SK', 'error');
    }
};

window.deleteSkGuru = async function (skId, nama) {
    const confirmResult = await Swal.fire({
        title: 'Hapus SK?',
        html: 'Yakin ingin menghapus SK untuk <b>' + (nama || '-') + '</b> (ID: ' + skId + ')?<br><span class="text-sm text-amber-600">Nomor surat akan direset jika ini SK terakhir untuk tenant/tahun ini.</span>',
        icon: 'warning',
        showCancelButton: true,
        confirmButtonText: 'Ya, Hapus',
        cancelButtonText: 'Batal',
        confirmButtonColor: '#dc2626'
    });
    if (!confirmResult.isConfirmed) return;

    showSkLoading('Menghapus SK', 'Menghapus data...', 'SK ID: ' + skId);
    try {
        updateSkLoading(50, 'Mengirim request hapus...', '');
        const res = await fetch('/api/sk-guru/' + skId, {
            method: 'DELETE',
            headers: skGuruAuthHdr()
        });
        updateSkLoading(80, 'Memproses...', '');
        const data = await res.json();
        updateSkLoading(100, 'Selesai!', '');
        setTimeout(hideSkLoading, 300);
        if (data.success) {
            showToast(data.message || 'SK berhasil dihapus', 'success');
            loadSkGuruList();
        } else {
            showToast(data.message || 'Gagal menghapus SK', 'error');
        }
    } catch (e) {
        console.error('[DELETE SK]', e);
        hideSkLoading();
        showToast('Terjadi kesalahan saat menghapus SK', 'error');
    }
};

// ============ Loading Progress Modal ============
window.showSkLoading = function (title, message, detail) {
    const modal = document.getElementById('skLoadingModal');
    if (!modal) return;
    document.getElementById('skLoadingTitle').textContent = title || 'Memproses...';
    document.getElementById('skLoadingMessage').textContent = message || 'Mohon tunggu...';
    document.getElementById('skLoadingDetail').textContent = detail || '';
    document.getElementById('skLoadingBar').style.width = '0%';
    document.getElementById('skLoadingPercent').textContent = '0%';
    modal.classList.remove('hidden');
    modal.classList.add('show');
};

window.updateSkLoading = function (percent, message, detail) {
    const bar = document.getElementById('skLoadingBar');
    const percentEl = document.getElementById('skLoadingPercent');
    const msgEl = document.getElementById('skLoadingMessage');
    const detailEl = document.getElementById('skLoadingDetail');
    if (bar) bar.style.width = Math.min(100, Math.max(0, percent)) + '%';
    if (percentEl) percentEl.textContent = Math.min(100, Math.max(0, Math.round(percent))) + '%';
    if (message && msgEl) msgEl.textContent = message;
    if (detail && detailEl) detailEl.textContent = detail;
};

window.hideSkLoading = function () {
    const modal = document.getElementById('skLoadingModal');
    if (!modal) return;
    modal.classList.remove('show');
    modal.classList.add('hidden');
};

// Download with progress (simulated since we can't track actual progress from backend)
window.downloadSkGuru = async function (skId) {
    showSkLoading('Mengunduh SK', 'Menghubungi server...', 'SK ID: ' + skId);
    try {
        updateSkLoading(20, 'Meminta file PDF...', 'Menyiapkan respons...');
        const res = await fetch('/api/sk-guru/file/' + skId + '?format=pdf', {
            headers: skGuruAuthHdr()
        });
        updateSkLoading(60, 'Menerima data...', 'Memproses file...');
        if (!res.ok) {
            const data = await res.json().catch(() => null);
            hideSkLoading();
            showToast(data?.message || 'Gagal mengunduh SK', 'error');
            return;
        }
        updateSkLoading(80, 'Mengunduh file...', 'Menyimpan ke perangkat...');
        const blob = await res.blob();
        updateSkLoading(95, 'Menyimpan...', 'Hampir selesai...');
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'SK_Guru_' + skId + '.pdf';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.URL.revokeObjectURL(url);
        updateSkLoading(100, 'Selesai!', 'File berhasil diunduh');
        setTimeout(hideSkLoading, 500);
    } catch (e) {
        console.error('[SK GURU DOWNLOAD]', e);
        hideSkLoading();
        showToast('Terjadi kesalahan saat mengunduh', 'error');
    }
};

async function searchSkTeachers(query) {
    const suggestionsBox = document.getElementById('skTeacherSuggestions');
    if (!suggestionsBox || query.length < 2) {
        if (suggestionsBox) suggestionsBox.classList.add('hidden');
        return;
    }

    try {
        const res = await fetch('/api/admin/teachers?search=' + encodeURIComponent(query) + '&limit=20', {
            headers: skGuruAuthHdr()
        });
        const data = await res.json();
        if (data.success && data.data && data.data.length > 0) {
            suggestionsBox.innerHTML = data.data.map(t => {
                const safeNama = (t.nama || '').replace(/'/g, "\\'");
                const safeNik = (t.nik || '').replace(/'/g, "\\'");
                return '<div class="px-4 py-2 hover:bg-gray-100 cursor-pointer border-b border-gray-100 last:border-0"' +
                    "onclick=\"selectSkTeacher(" + t.id + ", '" + safeNama + "', '" + safeNik + "')\">" +
                    '<div class="font-medium text-gray-900">' + (t.nama || '-') + '</div>' +
                    '<div class="text-xs text-gray-500">NIK: ' + (t.nik || '-') + ' | ' + (t.status_kepegawaian || '-') + '</div>' +
                    '</div>';
            }).join('');
            suggestionsBox.classList.remove('hidden');
        } else {
            suggestionsBox.innerHTML = '<div class="px-4 py-2 text-gray-500">Tidak ada guru ditemukan</div>';
            suggestionsBox.classList.remove('hidden');
        }
    } catch (e) {
        console.error('[SK GURU SEARCH]', e);
    }
}

window.selectSkTeacher = async function (id, nama, nik) {
     const teacherIdInput = document.getElementById('skTeacherId');
     const searchInput = document.getElementById('skTeacherSearch');
     const suggestionsBox = document.getElementById('skTeacherSuggestions');
     if (teacherIdInput) teacherIdInput.value = id;
     if (searchInput) searchInput.value = nama + ' (NIK: ' + nik + ')';
     if (suggestionsBox) { suggestionsBox.innerHTML = ''; suggestionsBox.classList.add('hidden'); }

     try {
         const res = await fetch('/api/sk-guru/teachers/' + id + '/data', { headers: skGuruAuthHdr() });
         const data = await res.json();
         if (data.success && data.data) {
             const d = data.data;
             const ptInput = document.getElementById('skPT');
             if (ptInput && d.pt) ptInput.value = d.pt;
             const tmtInput = document.getElementById('skTmt');
             if (tmtInput && d.tmt_formatted) tmtInput.value = d.tmt_formatted;
             
              const noSuratInput = document.getElementById('skNoSurat');
               if (noSuratInput) noSuratInput.value = d.no_surat || '';
              const noSuratHint = document.getElementById('skNoSuratHint');
              if (noSuratHint) {
                   noSuratHint.textContent = d.no_surat ? '(Nomor otomatis — bisa diubah)' : '';
              }
             
             const tentangInput = document.getElementById('skTentang');
             if (tentangInput && d.tentang) tentangInput.value = d.tentang;
             
             const unitInput = document.getElementById('skUnit');
             if (unitInput && d.unit) unitInput.value = d.unit;
             
             const tglMulaiInput = document.getElementById('skTglMulai');
              if (tglMulaiInput) tglMulaiInput.value = d.tgl_mulai_month || '';
             
             const tglSelesaiInput = document.getElementById('skTglSelesai');
              if (tglSelesaiInput) tglSelesaiInput.value = d.tgl_selesai_month || '';
             
             const autoDateInput = document.getElementById('skTglMulaiAuto');
              if (autoDateInput) autoDateInput.value = d.tgl_mulai_month || '';
             
             const tentangTypeInput = document.getElementById('skTentangType');
             const unitLower = (d.unit || '').toLowerCase();
             if (tentangTypeInput && (unitLower.includes('kepala') || unitLower.includes('pimpinan'))) {
                 tentangTypeInput.value = 'pimpinan';
             }
             
             if (typeof updateSkAutoDates === 'function') {
                 updateSkAutoDates();
             }
             if (typeof updateSkTentangFromType === 'function') {
                 updateSkTentangFromType();
             }
         }
     } catch (e) {
         console.error('[SK GURU SELECT]', e);
     }
 };

function initSkGuruModal() {
    const searchInput = document.getElementById('skTeacherSearch');
    if (searchInput) {
        searchInput.addEventListener('input', function () {
            clearTimeout(skGuruTeacherSearchTimeout);
            const query = this.value.trim();
            if (query.length < 2) {
                const suggestionsBox = document.getElementById('skTeacherSuggestions');
                if (suggestionsBox) { suggestionsBox.innerHTML = ''; suggestionsBox.classList.add('hidden'); }
                return;
            }
            skGuruTeacherSearchTimeout = setTimeout(() => searchSkTeachers(query), 300);
        });

        document.addEventListener('click', function (e) {
            const suggestionsBox = document.getElementById('skTeacherSuggestions');
            if (suggestionsBox && !searchInput.contains(e.target) && !suggestionsBox.contains(e.target)) {
                suggestionsBox.classList.add('hidden');
            }
        });
    }

    const form = document.getElementById('skGuruForm');
    if (form) {
        form.addEventListener('submit', async function (e) {
            e.preventDefault();
            await confirmGenerateSkDirect();
        });
    }
}

async function confirmGenerateSkDirect() {
    const teacherId = document.getElementById('skTeacherId')?.value;
    const tentangType = document.getElementById('skTentangType')?.value;
    const pt = document.getElementById('skPT')?.value;
    const tmt = document.getElementById('skTmt')?.value;
    const format = document.getElementById('skFormat')?.value || 'pdf';
    const noSurat = document.getElementById('skNoSurat')?.value;
    const tglMulai = document.getElementById('skTglMulai')?.value;
    const tglSelesai = document.getElementById('skTglSelesai')?.value;
    const tentang = document.getElementById('skTentang')?.value;

    if (!teacherId) {
        showToast('Pilih guru terlebih dahulu', 'error');
        return;
    }

    const generateBtn = document.getElementById('skGenerateBtn');
    let originalHtml = '';
    if (generateBtn) {
        originalHtml = generateBtn.innerHTML;
        generateBtn.disabled = true;
        generateBtn.innerHTML = '<i class="fas fa-spinner fa-spin mr-2"></i>Generating...';
    }

    try {
        const res = await fetch('/api/sk-guru/generate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...skGuruAuthHdr() },
            body: JSON.stringify({ teacher_id: teacherId, tentang_type: tentangType, pt: pt || '', tmt_custom: tmt || '', format: format, no_surat: noSurat || '', tgl_mulai_custom: tglMulai || '', tgl_selesai_custom: tglSelesai || '', tentang: tentang || '' })
        });

        if (!res.ok) {
            const data = await res.json().catch(() => null);
            throw new Error(data?.message || 'Gagal generate SK');
        }

        const blob = await res.blob();
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = format === 'docx' ? 'SK_Guru.docx' : 'SK_Guru.pdf';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.URL.revokeObjectURL(url);

        window.hideSkGuruModal();
        showToast('SK Guru berhasil digenerate dan diunduh', 'success');
    } catch (e) {
        console.error('[SK GURU GENERATE DIRECT]', e);
        showToast(e.message || 'Terjadi kesalahan saat generate SK', 'error');
    } finally {
        if (generateBtn) {
            generateBtn.disabled = false;
            generateBtn.innerHTML = originalHtml;
        }
    }
}

document.addEventListener('DOMContentLoaded', function () {
    initSkGuruModal();
    if (typeof loadSkGuruList === 'function') loadSkGuruList();
});
window.refreshBankSettings = function () { };
window.loadBillSettings = function () { };
window.saveBillSettings = function () { alert('Fitur pengaturan iuran belum tersedia'); };
window.loadPaymentSettings = function () { };
window.savePaymentSettings = function () { alert('Fitur pengaturan payment belum tersedia'); };
window.testPaymentConnection = function () { alert('Fitur test payment belum tersedia'); };
window.generateMonthlyInvoices = function () { alert('Fitur generate invoice bulanan belum tersedia'); };
window.hideSalaryModal = function () { };
window.saveSalary = function () { alert('Fitur pengaturan gaji belum tersedia'); };
window.openBulkBillModal = function () { alert('Fitur bulk bill belum tersedia'); };
window.closeChangePasswordModal = function () { };
window.changePassword = function () { alert('Fitur change password belum tersedia'); };
window.closeStudentEditModal = function () { };
window.saveStudentEdit = function () { alert('Fitur edit siswa belum tersedia'); };

// Stub functions for admin dashboard (hanya fallback bila belum didefinisikan oleh halaman lain seperti school-admin.html)
// Student edit helpers (always available for the single Edit action)
{
  const studentAuthHdr = () => ({ 'Authorization': 'Bearer ' + (window.authToken || localStorage.getItem('token') || '') });

  async function populateStudentEditSelects(tenantId, classId) {
    const tSel = document.getElementById('editStudentTenant');
    const cSel = document.getElementById('editStudentClass');
    try {
      const tr = await fetch('/api/admin/tenants?limit=500', { headers: studentAuthHdr() }).then(r => r.json());
      if (tSel) {
        tSel.innerHTML = (tr.data || []).map(t => {
          const selected = String(t.tenant_id) === String(tenantId);
          return `<option value="${t.tenant_id}" ${selected ? 'selected' : ''}>${t.nama_sekolah}</option>`;
        }).join('');
      }
    } catch (e) { console.error(e); }
    try {
      const effectiveTenantId = tenantId || window.tenantId || (JSON.parse(localStorage.getItem('user') || '{}'))?.tenant_id || (JSON.parse(localStorage.getItem('user') || '{}'))?.assignments?.[0]?.tenant_id;
      const cr = await fetch('/api/admin/classes?limit=1000&tenant_id=' + (effectiveTenantId || ''), { headers: studentAuthHdr() }).then(r => r.json());
      if (cSel) cSel.innerHTML = '<option value="">-- Pilih Kelas --</option>' + (cr.data || []).map(c => `<option value="${c.id}" ${c.id === classId ? 'selected' : ''}>${c.tingkatan ? c.tingkatan + ' - ' : ''}${c.nama_kelas}</option>`).join('');
    } catch (e) { console.error(e); }
  }

  window.fetchClassesForTenant = async function (tenantId) {
    const cSel = document.getElementById('editStudentClass');
    if (!cSel || !tenantId) return;
    try {
      const cr = await fetch('/api/admin/classes?limit=1000&tenant_id=' + tenantId, { headers: studentAuthHdr() }).then(r => r.json());
      cSel.innerHTML = '<option value="">-- Pilih Kelas --</option>' + (cr.data || []).map(c => `<option value="${c.id}">${c.tingkatan ? c.tingkatan + ' - ' : ''}${c.nama_kelas}</option>`).join('');
    } catch (e) { console.error(e); }
  }

  window.editStudent = async function (id) {
    try {
      const res = await fetch('/api/admin/students/' + id, { headers: studentAuthHdr() });
      const data = await res.json();
      if (!data.success) { alert('Gagal memuat data siswa'); return; }
      const s = data.data;
      document.getElementById('editStudentId').value = s.id;
      document.getElementById('editStudentNama').value = s.nama_siswa || '';
      document.getElementById('editStudentNis').value = s.nis || '';
      document.getElementById('editStudentNisn').value = s.nisn || '';
      document.getElementById('editStudentJk').value = s.jenis_kelamin || '';
      document.getElementById('editStudentIuran').value = s.iuran_bulanan ?? 0;
      document.getElementById('editStudentParent').value = s.nama_orang_tua || '';
      document.getElementById('editStudentWa').value = s.no_wa_ortu || '';
      document.getElementById('editStudentNik').value = s.nik_orang_tua || '';
      document.getElementById('editStudentEmail').value = s.email_orang_tua || '';
      document.getElementById('editStudentRansportasi').value = s.ransportasi ?? 0;
      document.getElementById('editStudentSubsidi').value = s.subsidi ?? 0;
      document.getElementById('editStudentPrivat').value = s.privat ?? 0;
      document.getElementById('editStudentBiayaLain').value = s.biaya_lain ?? 0;
      document.getElementById('editStudentBiayaLainNama').value = s.biaya_lain_nama || '';
      const tahunMasukField = document.getElementById('editStudentTahunMasuk');
      if (tahunMasukField) {
        // Populate from database (s.tahun_masuk) - primary source
        if (s.tahun_masuk) {
          tahunMasukField.value = s.tahun_masuk;
        }
      }
      document.getElementById('editStudentStatus').value = s.status || 'aktif';
      await populateStudentEditSelects(s.tenant_id, s.class_id);
      showEditStep(1);
      document.getElementById('studentEditModal').classList.add('show');
    } catch (e) { console.error(e); alert('Error memuat siswa'); }
  };

  window.deleteStudent = async function (id, nama) {
    if (!confirm('Hapus siswa "' + nama + '" secara permanen?\n\nData yang akan dihapus:\n- Data siswa\n- Data orang tua\n- Riwayat pendidikan\n- Semua data terkait\n\nTindakan ini tidak dapat dibatalkan.')) {
      return;
    }
    try {
      const res = await fetch('/api/admin/students/' + id, {
        method: 'DELETE',
        headers: studentAuthHdr()
      });
      const d = await res.json();
      if (d.success) {
        showToast('Siswa berhasil dihapus', 'success');
        loadStudents(currentStudentPage);
      } else {
        alert(d.message || 'Gagal menghapus siswa');
      }
    } catch (e) {
      console.error(e);
      alert('Error menghapus siswa');
    }
  };

  window.saveStudentEdit = async function () {
    const id = document.getElementById('editStudentId').value;
    const tahunMasukField = document.getElementById('editStudentTahunMasuk');
    const tahunMasuk = tahunMasukField ? tahunMasukField.value.trim() : '';
    const payload = {
      tenant_id: document.getElementById('editStudentTenant').value,
      class_id: document.getElementById('editStudentClass').value || null,
      nama_siswa: document.getElementById('editStudentNama').value,
      nis: document.getElementById('editStudentNis').value,
      nisn: document.getElementById('editStudentNisn').value,
      jenis_kelamin: document.getElementById('editStudentJk').value,
      iuran_bulanan: parseFloat(document.getElementById('editStudentIuran').value) || 0,
      nama_orang_tua: document.getElementById('editStudentParent').value,
      no_wa: document.getElementById('editStudentWa').value,
      nik_orang_tua: document.getElementById('editStudentNik').value,
      email_orang_tua: document.getElementById('editStudentEmail').value,
      ransportasi: parseFloat(document.getElementById('editStudentRansportasi').value) || 0,
      subsidi: parseFloat(document.getElementById('editStudentSubsidi').value) || 0,
      privat: parseFloat(document.getElementById('editStudentPrivat').value) || 0,
      biaya_lain: parseFloat(document.getElementById('editStudentBiayaLain').value) || 0,
      biaya_lain_nama: document.getElementById('editStudentBiayaLainNama').value,
      tahun_masuk: tahunMasuk,
      status: document.getElementById('editStudentStatus').value
    };
    try {
      const res = await fetch('/api/admin/students/' + id, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...studentAuthHdr() },
        body: JSON.stringify(payload)
      });
      const d = await res.json();
      if (d.success) {
        document.getElementById('studentEditModal').classList.remove('show');
        window.loadStudents(1);
        alert('Data siswa berhasil disimpan');
      } else { alert(d.message || 'Gagal menyimpan'); }
    } catch (e) { console.error(e); alert('Error menyimpan'); }
  };

  window.closeStudentEditModal = function () {
    document.getElementById('studentEditModal')?.classList.remove('show');
    showEditStep(1);
  };

  // Generate NIS for existing student (edit modal)
  window.generateNisEdit = async function () {
    const studentId = document.getElementById('editStudentId').value;
    const nisField = document.getElementById('editStudentNis');
    const currentNis = nisField.value;

    if (currentNis) {
      if (!confirm('Siswa sudah punya NIS: ' + currentNis + '. Generate ulang?')) return;
    }

    // Validate required fields
    const tahunMasukField = document.getElementById('editStudentTahunMasuk');
    const tahunMasuk = tahunMasukField ? tahunMasukField.value.trim() : '';
    const tenantSelect = document.getElementById('editStudentTenant');
    const tenantId = tenantSelect ? tenantSelect.value : '';
    const namaOrtu = document.getElementById('editStudentParent').value.trim();
    const noWa = document.getElementById('editStudentWa').value.trim();
    const namaSiswa = document.getElementById('editStudentNama').value.trim();

    const errors = [];
    if (!namaSiswa) errors.push('Nama Siswa');
    if (!tahunMasuk) errors.push('Tahun Masuk');
    if (!tenantId) errors.push('Sekolah (Tenant)');
    if (!namaOrtu && !noWa) errors.push('Data Orang Tua (minimal nama atau no. WA)');

    if (errors.length > 0) {
      alert('Lengkapi data berikut terlebih dahulu:\n- ' + errors.join('\n- '));
      return;
    }

    try {
      console.log('[GEN NIS] tahunMasuk from form:', tahunMasuk);
      const res = await fetch('/api/admin/students/' + studentId + '/generate-nis', {
        method: 'POST',
        headers: { ...studentAuthHdr(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ tahun_masuk: tahunMasuk })
      });
      const d = await res.json();
      console.log('[GEN NIS] Response:', d);
      if (d.success) {
        nisField.value = d.data.nis;
        alert('NIS berhasil dibuat: ' + d.data.nis);
      } else {
        alert(d.message || 'Gagal generate NIS');
      }
    } catch (e) {
      console.error(e);
      alert('Error generate NIS');
    }
  };



  // Edit student step navigation
  let currentEditStep = 1;

  window.showEditStep = function (step) {
    currentEditStep = step;
    for (let i = 1; i <= 3; i++) {
      const bar = document.getElementById('editStep' + i + 'Bar');
      const content = document.getElementById('editStep' + i + 'Content');
      if (bar) {
        if (i === step) {
          bar.className = 'flex-1 text-center py-2 bg-blue-600 text-white text-sm cursor-pointer' + (i === 1 ? ' rounded-l-md' : '') + (i === 3 ? ' rounded-r-md' : '');
        } else {
          bar.className = 'flex-1 text-center py-2 bg-gray-300 text-gray-700 text-sm cursor-pointer' + (i === 1 ? ' rounded-l-md' : '') + (i === 3 ? ' rounded-r-md' : '');
        }
      }
      if (content) content.classList.toggle('hidden', i !== step);
    }
    const prevBtn = document.getElementById('editPrevBtn');
    const nextBtn = document.getElementById('editNextBtn');
    const saveBtn = document.getElementById('editSaveBtn');
    if (prevBtn) prevBtn.classList.toggle('hidden', step === 1);
    if (nextBtn) nextBtn.classList.toggle('hidden', step === 3);
    if (saveBtn) saveBtn.classList.toggle('hidden', step !== 3);
  };

  window.nextEditStep = function () {
    if (currentEditStep < 3) showEditStep(currentEditStep + 1);
  };

  window.prevEditStep = function () {
    if (currentEditStep > 1) showEditStep(currentEditStep - 1);
  };

  // Student Mutasi Functions
  window.showStudentMutasiModal = async function (id, namaSiswa, oldSchool, oldTenant) {
    const modal = document.getElementById('studentMutasiModal');
    console.log('[MUTASI] open mutasi modal', { id, namaSiswa, oldSchool, oldTenant });
    if (!modal) {
      console.error('[MUTASI] studentMutasiModal not found');
      return;
    }
    
    if (!id) {
      const checked = Array.from(document.querySelectorAll('.student-checkbox:checked')).map(cb => cb.value);
      if (checked.length === 0) return;
      if (checked.length === 1) {
        id = checked[0];
      } else {
        openBulkMutasiModal(checked);
        return;
      }
    }
    
    const studentIdEl = document.getElementById('studentMutasiStudentId');
    const oldSchoolEl = document.getElementById('studentMutasiOldSchool');
    const reasonEl = document.getElementById('studentMutasiReason');
    const targetSel = document.getElementById('studentMutasiTarget');
    
    if (studentIdEl) studentIdEl.value = id;
    if (oldSchoolEl) oldSchoolEl.value = oldSchool || '-';
    if (reasonEl) reasonEl.value = '';
    
    if (!targetSel) {
      console.error('[MUTASI] studentMutasiTarget not found');
      modal.classList.add('show');
      return;
    }
    
    try {
      const authHdr = () => ({ 'Authorization': 'Bearer ' + (window.authToken || localStorage.getItem('token') || '') });
      console.log('[MUTASI] fetch tenants...');
      const tenantsRes = await fetch('/api/admin/tenants?limit=500', { headers: authHdr() });
      console.log('[MUTASI] tenants status', tenantsRes.status);
      const tenantsData = await tenantsRes.json();
      console.log('[MUTASI] tenants data', tenantsData);
      const tenants = tenantsData.success ? tenantsData.data : [];
      targetSel.innerHTML = '<option value="">Pilih Tujuan Mutasi</option>' +
        tenants.filter(t => t.tenant_id !== oldTenant).map(t => `<option value="${t.tenant_id}">${t.nama_sekolah}</option>`).join('') +
        '<option value="keluar">Keluar</option>' +
        '<option value="berhenti">Berhenti</option>';
    } catch (e) {
      console.error('[MUTASI] Gagal memuat daftar sekolah:', e);
      targetSel.innerHTML = '<option value="">Pilih Tujuan Mutasi</option><option value="keluar">Keluar</option><option value="berhenti">Berhenti</option>';
    }
    
    modal.classList.add('show');
  };

  window.toggleMutasiOtherInput = function () {
    const target = document.getElementById('mutasiTarget').value;
    const otherInput = document.getElementById('mutasiOtherInput');
    otherInput.classList.toggle('hidden', target !== 'other');
  };

  // Checkbox handlers
  window.toggleSelectAllStudents = function () {
    const selectAll = document.getElementById('selectAllStudents');
    const checkboxes = document.querySelectorAll('.student-checkbox');
    checkboxes.forEach(cb => cb.checked = selectAll.checked);
    updateMutasiBtnState();
  };

  window.updateMutasiBtnState = function () {
    const checked = document.querySelectorAll('.student-checkbox:checked');
    const btn = document.getElementById('mutasiBtn');
    if (btn) btn.disabled = checked.length === 0;
  };

  window.closeStudentMutasiModal = function () {
    const modal = document.getElementById('studentMutasiModal');
    if (modal) modal.classList.remove('show');
  };

  // Bulk mutasi modal opener for admin-dashboard
  window.openBulkMutasiModal = async function (ids) {
    const modal = document.getElementById('studentMutasiModal');
    if (!modal) return;
    document.getElementById('studentMutasiStudentId').value = ids.join(',');
    document.getElementById('studentMutasiOldSchool').value = ids.length + ' siswa dipilih';
    document.getElementById('studentMutasiReason').value = '';

    const targetSel = document.getElementById('studentMutasiTarget');
    try {
      const authHdr = () => ({ 'Authorization': 'Bearer ' + (window.authToken || localStorage.getItem('token') || '') });
      const tenantsRes = await fetch('/api/admin/tenants?limit=500', { headers: authHdr() });
      const tenantsData = await tenantsRes.json();
      const tenants = tenantsData.success ? tenantsData.data : [];
      targetSel.innerHTML = '<option value="">Pilih Tujuan Mutasi</option>' +
        tenants.map(t => `<option value="${t.tenant_id}">${t.nama_sekolah}</option>`).join('') +
        '<option value="keluar">Keluar</option>' +
        '<option value="berhenti">Berhenti</option>';
    } catch (e) {
      console.error('[MUTASI] Gagal memuat daftar sekolah:', e);
      targetSel.innerHTML = '<option value="">Pilih Tujuan Mutasi</option><option value="keluar">Keluar</option><option value="berhenti">Berhenti</option>';
    }

    modal.classList.add('show');
  };

  window.submitStudentMutasi = async function () {
    const idInput = document.getElementById('studentMutasiStudentId').value;
    const ids = idInput.includes(',') ? idInput.split(',').map(s => s.trim()) : [idInput];
    const targetTenant = document.getElementById('studentMutasiTarget').value;
    const reason = document.getElementById('studentMutasiReason').value.trim();

    if (!targetTenant) {
      if (typeof Swal !== 'undefined') {
        Swal.fire('Error', 'Pilih tujuan mutasi', 'error');
      } else {
        alert('Pilih tujuan mutasi');
      }
      return;
    }

    const isSpecialExit = targetTenant === 'keluar' || targetTenant === 'berhenti';
    const finalStatus = isSpecialExit ? 'keluar' : null;

    try {
      const authHdr = () => ({ 'Authorization': 'Bearer ' + (window.authToken || localStorage.getItem('token') || '') });
      const promises = ids.map(sid => {
        if (isSpecialExit) {
          return fetch('/api/admin/students/' + sid, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', ...authHdr() },
            body: JSON.stringify({ status: finalStatus })
          }).then(r => r.json());
        }
        return fetch('/api/admin/students/' + sid + '/mutasi', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHdr() },
          body: JSON.stringify({ target_tenant_id: targetTenant, reason })
        }).then(r => r.json());
      });

      const results = await Promise.all(promises);
      const success = results.filter(r => r.success).length;
      closeStudentMutasiModal();
      loadStudents(1);
      if (typeof Swal !== 'undefined') {
        showToast(`${success}/${ids.length} siswa berhasil dimutasi`, 'success');
      } else {
        console.log(`${success}/${ids.length} siswa berhasil dimutasi`);
      }
    } catch (e) {
      console.error('[BULK MUTASI]', e);
      if (typeof Swal !== 'undefined') {
        showToast('Terjadi kesalahan', 'error');
      }
    }
  };
}

if (typeof window.loadAttendanceLogs !== 'function') {
  window.loadAttendanceLogs = async function (page = 1) {
    try {
      const response = await fetch('/api/admin/attendance-logs?page=' + page + '&limit=50', {
        headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
      });

      if (checkAuth401403(response)) return;

      const res = await response.json();

      if (res.success) {
        const tbody = document.getElementById('attendanceTable');
        const items = res.data || [];
        if (!tbody) return;

        if (items.length === 0) {
          tbody.innerHTML = '<tr><td colspan="6" class="px-6 py-4 text-center text-gray-500">Tidak ada log absensi hari ini</td></tr>';
          return;
        }

        tbody.innerHTML = items.map(log => `
          <tr class="hover:bg-gray-50">
            <td class="px-6 py-4 text-sm text-gray-900 font-medium">${log.nama_guru || log.teacher_id || '-'}</td>
            <td class="px-6 py-4 text-sm text-gray-500">${log.nip || '-'}</td>
            <td class="px-6 py-4 text-sm text-gray-500 capitalize">${log.jenis || '-'}</td>
            <td class="px-6 py-4 text-sm text-gray-500">
              ${log.waktu_scan ? new Date(log.waktu_scan).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) : '-'} WITA
            </td>
            <td class="px-6 py-4 text-sm">
              <span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium 
                ${log.status === 'tepat_waktu' ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'}">
                ${log.status ? log.status.replace('_', ' ') : '-'}
              </span>
            </td>
            <td class="px-6 py-4 text-sm text-gray-500 capitalize">${log.metode || '-'}</td>
          </tr>
        `).join('');
      }
    } catch (error) {
      console.error('Gagal memuat log absensi:', error);
    }
  };
}

// ===== Attendance Monthly Recap (samakan dengan Rekap Absensi di bendahara-dashboard.html) =====
document.addEventListener('DOMContentLoaded', function () {
    const monthSelect = document.getElementById('recapMonthSelect');
    if (monthSelect && !monthSelect.dataset.defaulted) {
        monthSelect.value = String(new Date().getMonth() + 1);
        monthSelect.dataset.defaulted = '1';
    }
});

window.switchAdminAttendanceView = function(view) {
    const logSection = document.getElementById('logViewSection');
    const monthlySection = document.getElementById('monthlyRecapSection');
    const logBtn = document.getElementById('logViewBtn');
    const monthlyBtn = document.getElementById('monthlyViewBtn');
    if (logSection) logSection.classList.toggle('hidden', view === 'monthly');
    if (monthlySection) monthlySection.classList.toggle('hidden', view !== 'monthly');
    if (logBtn) {
        logBtn.classList.toggle('bg-blue-600', view === 'log');
        logBtn.classList.toggle('text-white', view === 'log');
        logBtn.classList.toggle('bg-gray-200', view !== 'log');
        logBtn.classList.toggle('text-gray-700', view !== 'log');
    }
    if (monthlyBtn) {
        monthlyBtn.classList.toggle('bg-blue-600', view === 'monthly');
        monthlyBtn.classList.toggle('text-white', view === 'monthly');
        monthlyBtn.classList.toggle('bg-gray-200', view !== 'monthly');
        monthlyBtn.classList.toggle('text-gray-700', view !== 'monthly');
    }
};

window.loadAdminMonthlyRecap = async function() {
    const monthNames = ['', 'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
    const tenantId = document.getElementById('recapTenantSelect')?.value;
    const month = document.getElementById('recapMonthSelect')?.value;
    const year = document.getElementById('recapYearSelect')?.value;
    const content = document.getElementById('monthlyRecapContent');
    if (!tenantId || !month || !year) { showToast('Pilih sekolah, bulan, dan tahun', 'error'); return; }
    if (content) content.innerHTML = '<p class="text-center py-8"><i class="fas fa-spinner fa-spin"></i> Memuat...</p>';
    try {
        const token = localStorage.getItem('token');
        const res = await fetch('/api/admin/attendance-monthly?tenant_id=' + tenantId + '&bulan=' + month + '&tahun=' + year, {
            headers: token ? { 'Authorization': 'Bearer ' + token } : {}
        });
        const json = await res.json();
        if (!json.success) { showToast('Gagal memuat data', 'error'); return; }
        const data = json.data;
        const daysInMonth = json.daysInMonth || 30;
        let headerHtml = '<tr><th rowspan="2" class="p-1 border">No</th><th rowspan="2" class="p-1 border">Nama</th><th colspan="' + daysInMonth + '" class="p-1 border">Bulan: ' + monthNames[parseInt(month)] + ' ' + year + '</th><th colspan="7" class="p-1 border">Keterangan</th></tr><tr>';
        for (let d = 1; d <= daysInMonth; d++) headerHtml += '<th class="p-1 border">' + d + '</th>';
        headerHtml += '<th class="p-1 border">H</th><th class="p-1 border">T</th><th class="p-1 border">I</th><th class="p-1 border">S</th><th class="p-1 border">D</th><th class="p-1 border">C</th><th class="p-1 border">TK</th></tr>';
        let bodyHtml = '';
        data.forEach((d, i) => {
            bodyHtml += '<tr><td class="p-1 text-center border">' + (i + 1) + '</td><td class="p-1 border">' + (d.nama || '') + '</td>';
            for (let day = 1; day <= daysInMonth; day++) bodyHtml += '<td class="p-1 text-center border">' + (d['tgl_' + day] || '') + '</td>';
            bodyHtml += '<td class="p-1 text-center border">' + (d.hadir || 0) + '</td><td class="p-1 text-center border">' + (d.terlambat || 0) + '</td><td class="p-1 text-center border">' + (d.izin || 0) + '</td><td class="p-1 text-center border">' + (d.sakit || 0) + '</td><td class="p-1 text-center border">' + (d.dinas_luar || 0) + '</td><td class="p-1 text-center border">' + (d.cuti || 0) + '</td><td class="p-1 text-center border">' + (d.tanpa_keterangan || 0) + '</td></tr>';
        });
        if (content) content.innerHTML = '<div class="overflow-x-auto"><table class="w-full text-sm border-collapse"><thead>' + headerHtml + '</thead><tbody>' + bodyHtml + '</tbody></table></div>';
    } catch (e) {
        if (content) content.innerHTML = '<p class="text-red-500 p-4">Error: ' + e.message + '</p>';
    }
};

window.exportAdminMonthlyPdf = async function() {
    const tenantId = document.getElementById('recapTenantSelect')?.value;
    const month = document.getElementById('recapMonthSelect')?.value;
    const year = document.getElementById('recapYearSelect')?.value;
    const tenantName = document.getElementById('recapTenantSelect')?.selectedOptions[0]?.text || '';
    if (!tenantId || !month || !year) { showToast('Pilih sekolah, bulan, dan tahun', 'error'); return; }
    try {
        const token = localStorage.getItem('token');
        const res = await fetch('/api/admin/attendance-export-pdf?tenant_id=' + tenantId + '&bulan=' + month + '&tahun=' + year + '&tenant_name=' + encodeURIComponent(tenantName), {
            headers: token ? { 'Authorization': 'Bearer ' + token } : {}
        });
        if (!res.ok) {
            const json = await res.json().catch(() => ({ message: 'Gagal export PDF' }));
            showToast(json.message || 'Gagal export PDF', 'error');
            return;
        }
        const blob = await res.blob();
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'rekap_absensi_' + tenantId + '_' + year + String(month).padStart(2, '0') + '.pdf';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.URL.revokeObjectURL(url);
    } catch (e) {
        showToast('Gagal export PDF: ' + e.message, 'error');
    }
};

window.exportAdminMonthlyExcel = function() {
    const monthNames = ['', 'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
    const tenantId = document.getElementById('recapTenantSelect')?.value;
    const month = document.getElementById('recapMonthSelect')?.value;
    const year = document.getElementById('recapYearSelect')?.value;
    const tenantName = document.getElementById('recapTenantSelect')?.selectedOptions[0]?.text || '';
    const content = document.getElementById('monthlyRecapContent');
    const table = content?.querySelector('table');
    if (!table) { showToast('Data belum dimuat', 'error'); return; }
    const headerRows = table.querySelectorAll('thead tr');
    let daysInMonth = 30;
    if (headerRows.length > 1) {
        const thCount = headerRows[1].querySelectorAll('th').length;
        if (thCount > 7) daysInMonth = thCount - 7;
    }
    const rows = table.querySelectorAll('tbody tr');
    let html = '<table border="1" cellspacing="0" cellpadding="4"><tr><th colspan="10">' + tenantName + ' - ' + monthNames[parseInt(month)] + ' ' + year + '</th></tr><tr><th>No</th><th>Nama</th><th>Bulan</th><th>H (Tepat Waktu)</th><th>T (Terlambat)</th><th>I (Izin)</th><th>S (Sakit)</th><th>D (Dinas Luar)</th><th>C (Cuti)</th><th>TK (Tanpa Keterangan)</th></tr><tbody>';
    rows.forEach((r, i) => {
        const cells = r.querySelectorAll('td');
        const base = 2 + daysInMonth;
        html += '<tr><td>' + (i + 1) + '</td><td>' + (cells[1]?.textContent || '') + '</td><td>' + monthNames[parseInt(month)] + ' ' + year + '</td><td>' + (cells[base]?.textContent || 0) + '</td><td>' + (cells[base + 1]?.textContent || 0) + '</td><td>' + (cells[base + 2]?.textContent || 0) + '</td><td>' + (cells[base + 3]?.textContent || 0) + '</td><td>' + (cells[base + 4]?.textContent || 0) + '</td><td>' + (cells[base + 5]?.textContent || 0) + '</td><td>' + (cells[base + 6]?.textContent || 0) + '</td></tr>';
    });
    html += '</tbody></table>';
    const blob = new Blob(['\ufeff' + html], { type: 'application/vnd.ms-excel' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'rekap_absensi_' + tenantId + '_' + year + String(month).padStart(2, '0') + '.xls';
    a.click();
    URL.revokeObjectURL(url);
};

window.loadTenantFilters = async function() {
    const tenantSelect = document.getElementById('recapTenantSelect');
    const yearSelect = document.getElementById('recapYearSelect');
    if (tenantSelect && tenantSelect.options.length <= 1) tenantSelect.innerHTML = '<option value="">Memuat...</option>';
    try {
        const token = localStorage.getItem('token');
        const res = await fetch('/api/admin/tenants', { headers: token ? { 'Authorization': 'Bearer ' + token } : {} });
        const json = await res.json();
        const opts = (json.data || []).map(t => '<option value="' + t.tenant_id + '">' + t.nama_sekolah + '</option>').join('');
        if (tenantSelect) tenantSelect.innerHTML = '<option value="">Pilih Sekolah...</option>' + opts;
        if (yearSelect && yearSelect.options.length <= 1) {
            const curYear = new Date().getFullYear();
            for (let y = curYear - 2; y <= curYear + 1; y++) {
                const o = document.createElement('option'); o.value = y; o.textContent = y;
                if (y === curYear) o.selected = true;
                yearSelect.appendChild(o);
            }
        }
    } catch (e) {
        if (tenantSelect) tenantSelect.innerHTML = '<option value="">Gagal memuat</option>';
    }
};

async function showAccountModal() {
    const modal = document.getElementById('accountModal');
    if (!modal) return;
    modal.classList.add('show');
    await loadNoAccountTeachers();
}

function closeAccountModal() {
    const modal = document.getElementById('accountModal');
    if (modal) {
        modal.classList.remove('show');
    }
}

async function loadNoAccountTeachers() {
    // Tabel ada di tab akun-guru dan di modal; keduanya perlu diisi
    const tbodies = ['noAccountTableBody', 'noAccountTableBodyModal']
        .map(id => document.getElementById(id))
        .filter(Boolean);
    if (tbodies.length === 0) return;
    const setHtml = (html) => tbodies.forEach(t => { t.innerHTML = html; });

    setHtml('<tr><td colspan="6" class="text-center py-8 text-gray-500"><i class="fas fa-spinner fa-spin"></i> Memuat data...</td></tr>');

    try {
        const response = await fetch('/api/admin/teacher-account-summary', {
            headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
        });

        if (response.status === 401 || response.status === 403) {
            setHtml('<tr><td colspan="8" class="text-center py-8 text-gray-500">Akses ditolak</td></tr>');
            return;
        }

        const data = await response.json();

        if (data.success && data.data && data.data.length > 0) {
            setHtml(data.data.map(teacher => `
                <tr class="hover:bg-gray-50">
                    <td class="px-4 py-3">
                        <input type="checkbox" class="no-account-checkbox" value="${teacher.id}">
                    </td>
                    <td class="px-4 py-3 text-sm text-gray-900">${teacher.nama || '-'}</td>
                    <td class="px-4 py-3 text-sm text-gray-500">${teacher.nik || '-'}</td>
                    <td class="px-4 py-3 text-sm text-gray-500">${teacher.nip || '-'}</td>
                    <td class="px-4 py-3 text-sm text-gray-500">${teacher.email || '-'}</td>
                    <td class="px-4 py-3 text-sm text-gray-500">${teacher.no_wa || '-'}</td>
                    <td class="px-4 py-3 text-sm text-gray-500">${teacher.assignments && teacher.assignments.length > 0 ? teacher.assignments.map(a => a.nama_sekolah || a.tenant_id).join(', ') : '-'}</td>
                    <td class="px-4 py-3 text-sm">
                        <button onclick="createUser(${teacher.id})" class="text-green-600 hover:text-green-800" title="Buat Akun">
                            <i class="fas fa-user-plus"></i>
                        </button>
                    </td>
                </tr>
            `).join(''));
        } else {
            setHtml('<tr><td colspan="8" class="text-center py-8 text-gray-500">Semua guru sudah memiliki akun</td></tr>');
        }
    } catch (error) {
        console.error('Error loading no account teachers:', error);
        setHtml('<tr><td colspan="8" class="text-center py-8 text-red-500">Error memuat data</td></tr>');
    }
}

function toggleSelectAllNoAccount(source) {
    const selectAll = source || document.getElementById('selectAllNoAccount') || document.getElementById('selectAllNoAccountModal');
    if (!selectAll) return;
    document.querySelectorAll('.no-account-checkbox').forEach(cb => { cb.checked = selectAll.checked; });
}

async function sendEmailToSelected() {
    const checkboxes = document.querySelectorAll('.no-account-checkbox:checked');
    const teacherIds = Array.from(checkboxes).map(cb => parseInt(cb.value));

    if (teacherIds.length === 0) {
        alert('Pilih minimal satu guru untuk dikirim email');
        return;
    }

    const customMessage = prompt('Masukkan pesan email (opsional):', 'Akun sistem absensi Anda belum dibuat. Silakan hubungi admin untuk mengaktivasi akun Anda.');
    if (customMessage === null) return;

    try {
        const response = await fetch('/api/admin/send-email-no-account', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}`
            },
            body: JSON.stringify({ teacher_ids: teacherIds, message: customMessage })
        });

        const result = await response.json();

        if (result.success) {
            alert(result.message);
            loadNoAccountTeachers();
        } else {
            alert('Error: ' + result.message);
        }
    } catch (error) {
        console.error('Send email error:', error);
        alert('Terjadi kesalahan');
    }
}

async function loadAkunGuru() {
    try {
        const response = await fetch('/api/admin/summary', {
            headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
        });

        if (response.status === 401 || response.status === 403) {
            localStorage.removeItem('token');
            localStorage.removeItem('user');
            return;
        }

        const res = await response.json();

        if (res.success) {
            const d = res.data;
            const el = (id, val) => { const e = document.getElementById(id); if (e) e.textContent = val; };
            el('akunTotalGuru', d.totalTeachers ?? 0);
            el('akunPunyaAkun', d.teachersWithAccount ?? 0);
            el('akunBelumAkun', d.teachersWithoutAccount ?? 0);
        }
    } catch (error) {
        console.error('Error loading akun guru summary:', error);
    }

    await loadNoAccountTeachers();
}

// Global exports for onclick handlers
window.editTenantLocation = editTenantLocation;
window.autoDetectLocationModal = autoDetectLocationModal;
window.toggleMap = function () {
    const mapContainer = document.getElementById('mapContainer');
    if (mapContainer) mapContainer.classList.toggle('hidden');
};
window.centerMapOnCurrent = function () { };
window.clearMapMarker = function () { };
window.updateMiniMap = function () { };
window.updateLocationMap = function () { };
window.updateCoordinatePreview = updateCoordinatePreview;
window.copyCoordinates = function () {
    const lat = document.getElementById('latitudeInput')?.value;
    const lng = document.getElementById('longitudeInput')?.value;
    if (lat && lng) navigator.clipboard.writeText(`${lat}, ${lng}`);
};
window.copyCoordinatesModal = function () {
    const lat = document.getElementById('locationLat')?.value;
    const lng = document.getElementById('locationLng')?.value;
    if (lat && lng) navigator.clipboard.writeText(`${lat}, ${lng}`);
};
window.goToPage = goToPage;
window.prevPage = prevPage;
window.nextPage = nextPage;
window.hideTenantLocationModal = function () {
    const modal = document.getElementById('tenantLocationModal');
    if (modal) modal.classList.add('hidden');
};
window.hideAddDeviceModal = function () {
    const modal = document.getElementById('addDeviceModal');
    if (modal) { modal.classList.remove('show'); modal.classList.add('hidden'); }
};
window.hideAddTenantModal = function () {
    const modal = document.getElementById('addTenantModal');
    if (modal) modal.classList.add('hidden');
};
window.selectTeacher = function (id) { };
window.editDevice = function (id) { };
window.changeDeviceStatus = function (id, status) { };
window.deleteDevice = function (id) { };
window.handleSubmitDevice = async function (event) {
    event.preventDefault();

    const tenantId = document.getElementById('deviceTenantId')?.value;
    const schoolName = document.getElementById('deviceSchoolName')?.value;
    const registrationToken = document.getElementById('deviceRegistrationToken')?.value;
    const deviceStatus = document.getElementById('deviceStatus')?.value;
    const deviceName = document.getElementById('deviceName')?.value || 'Scanner QR';

    if (!tenantId) {
        alert('Pilih sekolah/tenant terlebih dahulu');
        return;
    }

    const authHeader = () => ({ 'Authorization': 'Bearer ' + (window.authToken || localStorage.getItem('token') || ''), 'Content-Type': 'application/json' });

    try {
        const response = await fetch('/api/admin/scanner-devices', {
            method: 'POST',
            headers: authHeader(),
            body: JSON.stringify({
                tenant_id: tenantId,
                registration_token: registrationToken,
                device_name: deviceName,
                status: deviceStatus
            })
        });

        const result = await response.json();

        if (result.success) {
            alert('Otorisasi scanner berhasil dirilis');
            hideAddDeviceModal();
            if (typeof loadScannerDevices === 'function') loadScannerDevices();
        } else {
            alert('Gagal: ' + (result.message || 'Unknown error'));
        }
    } catch (error) {
        console.error('Submit device error:', error);
        alert('Terjadi kesalahan sistem');
    }
};
// Location management for locations-multi settings
window.loadTenantLocations = async function () {
  try {
    const container = document.getElementById('tenantLocationsList');
    if (!container) return;
    container.innerHTML = '<div class="text-center py-12"><div class="animate-spin rounded-full h-12 w-12 border-4 border-blue-500 border-t-transparent mx-auto mb-4"></div><p class="text-gray-600">Memuat data lokasi...</p></div>';

    const response = await fetch('/api/admin/tenant-locations', {
      headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
    });

    if (response.status === 401 || response.status === 403) {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      return;
    }

    const res = await response.json();
    const items = res.success ? res.data : [];

    if (items.length === 0) {
      container.innerHTML = '<div class="text-center py-12 text-gray-500 text-sm">Belum ada lokasi pecahan</div>';
      return;
    }

    container.innerHTML = items.map(loc => `
      <div class="bg-white border border-gray-200 rounded-lg p-4 mb-2">
        <div class="flex items-start justify-between mb-3">
          <div class="flex-1">
            <h5 class="font-medium text-gray-900">${loc.location_name || 'Lokasi Pecahan'}</h5>
            <p class="text-sm text-gray-600 mt-1">ID: ${loc.id} | Tenant: ${loc.tenant_id || '-'}</p>
          </div>
          <span class="px-2 py-1 text-xs font-semibold rounded-full ${loc.is_active ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'}">${loc.is_active ? 'Aktif' : 'Nonaktif'}</span>
        </div>
        <div class="grid grid-cols-2 gap-4 mb-3">
          <div><span class="text-xs text-gray-500">Lat:</span> <span class="font-mono text-gray-900">${loc.latitude ? parseFloat(loc.latitude).toFixed(6) : '-'}</span></div>
          <div><span class="text-xs text-gray-500">Lng:</span> <span class="font-mono text-gray-900">${loc.longitude ? parseFloat(loc.longitude).toFixed(6) : '-'}</span></div>
        </div>
        <div class="flex space-x-2 pt-2 border-t border-gray-100">
          <button onclick="showAddLocationModal(${loc.id})" class="inline-flex items-center px-2 py-1 border border-blue-300 rounded-md text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100"><i class="fas fa-edit mr-1"></i>Edit</button>
          <button onclick="toggleLocationStatus(${loc.id}, ${loc.is_active})" class="inline-flex items-center px-2 py-1 rounded-md text-xs font-medium ${loc.is_active ? 'border border-orange-300 text-orange-700 bg-orange-50 hover:bg-orange-100' : 'border border-green-300 text-green-700 bg-green-50 hover:bg-green-100'}"><i class="fas fa-${loc.is_active ? 'pause' : 'play'} mr-1"></i>${loc.is_active ? 'Nonaktifkan' : 'Aktifkan'}</button>
          <button onclick="deleteTenantLocation(${loc.id})" class="inline-flex items-center px-2 py-1 border border-red-300 rounded-md text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100"><i class="fas fa-trash mr-1"></i>Hapus</button>
        </div>
      </div>
    `).join('');
  } catch (e) {
    console.error('Load tenant locations error:', e);
    const container = document.getElementById('tenantLocationsList');
    if (container) container.innerHTML = '<p class="text-red-500 text-center py-4">Error memuat data lokasi</p>';
  }
};

window.showAddLocationModal = async function (locationId) {
  currentMapContext = 'add';
  const modal = document.getElementById('tenantLocationModal');
  if (!modal) return;

  const title = document.getElementById('tenantLocationModalTitle');
  if (title) title.textContent = locationId ? 'Edit Lokasi' : 'Tambah Lokasi Baru';

  const form = document.getElementById('tenantLocationForm');
  if (form) form.reset();
  const locIdInput = document.getElementById('locationId');
  if (locIdInput) locIdInput.value = locationId ? locationId : '';

  // Populate tenant dropdown if the field exists (admin-dashboard.html has it, school-admin.html may not)
  const tenantSelect = document.getElementById('locationTenantId');
  const tenantIdField = document.getElementById('locationTenantIdHidden');
  if (tenantSelect) {
    try {
      const r = await fetch('/api/admin/tenants', {
        headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
      });
      const d = await r.json();
      if (d.success && d.data) {
        tenantSelect.innerHTML = '<option value="">Pilih Sekolah</option>' + d.data.map(t =>
          `<option value="${t.tenant_id}">${t.nama_sekolah || t.tenant_id}</option>`
        ).join('');
      }
    } catch (e) {
      console.error('Error loading tenants for location modal:', e);
    }
  }
  // For school-admin.html which uses a hidden tenant_id field
  if (tenantIdField && !tenantSelect) {
    if (window.tenantId) tenantIdField.value = window.tenantId;
  }

  // If editing, populate form with existing data
  if (locationId) {
    try {
      const r = await fetch(`/api/admin/tenant-locations/${locationId}`, {
        headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
      });
      const d = await r.json();
      if (d.success && d.data) {
        const loc = d.data;
        if (tenantSelect) tenantSelect.value = loc.tenant_id || '';
        const nameInput = document.getElementById('locationName');
        if (nameInput) nameInput.value = loc.location_name || '';
        const latInput = document.getElementById('locationLat');
        if (latInput) latInput.value = loc.latitude || '';
        const lngInput = document.getElementById('locationLng');
        if (lngInput) lngInput.value = loc.longitude || '';
        const radiusInput = document.getElementById('locationRadius');
        if (radiusInput) radiusInput.value = loc.location_radius || 100;

        const coordPreview = document.getElementById('coordinatePreviewModal');
        if (coordPreview) coordPreview.innerHTML = `<span class="font-mono">${loc.latitude || '?'}, ${loc.longitude || '?'}</span>`;
      }
    } catch (e) {
      console.error('Error loading location detail:', e);
    }
  }

  modal.classList.remove('hidden');
  modal.classList.add('flex');
};

window.toggleLocationStatus = async function (id, status) {
  if (!confirm(`Yakin ${!status ? 'mengaktifkan' : 'menonaktifkan'} lokasi ini?`)) return;
  try {
    const r = await fetch(`/api/admin/tenant-locations/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` },
      body: JSON.stringify({ is_active: !status })
    });
    const d = await r.json();
    if (d.success) {
      loadTenantLocations();
      showToast(`Lokasi ${!status ? 'diaktifkan' : 'dinonaktifkan'}`, 'success');
    } else {
      showToast(d.message || 'Gagal memperbarui status', 'error');
    }
  } catch (e) {
    console.error('Toggle location status error:', e);
    showToast('Terjadi kesalahan', 'error');
  }
};

window.deleteTenantLocation = async function (id) {
  if (!confirm('Yakin ingin menghapus lokasi ini?')) return;
  try {
    const r = await fetch(`/api/admin/tenant-locations/${id}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
    });
    const d = await r.json();
    if (d.success) {
      loadTenantLocations();
      showToast('Lokasi berhasil dihapus', 'success');
    } else {
      showToast(d.message || 'Gagal menghapus lokasi', 'error');
    }
  } catch (e) {
    console.error('Delete location error:', e);
    showToast('Terjadi kesalahan', 'error');
  }
};

// Access request management
window.loadAccessRequests = async function () {
  try {
    const response = await fetch('/api/admin/profile-access/requests?status=pending', {
      headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
    });

    if (response.status === 401 || response.status === 403) {
      return;
    }

    const result = await response.json();
    
    if (result.success) {
      renderAccessRequests(result.data);
    }
  } catch (error) {
    console.error('Error loading access requests:', error);
  }
};

window.renderAccessRequests = function (requests) {
  const container = document.getElementById('accessRequestsList');
  const countBadge = document.getElementById('accessRequestCount');
  
  if (!container) return;

  if (requests.length === 0) {
    container.innerHTML = '<p class="text-gray-500 text-center py-4">Tidak ada permintaan akses pending</p>';
    if (countBadge) countBadge.classList.add('hidden');
    return;
  }

  if (countBadge) {
    countBadge.textContent = `${requests.length} pending`;
    countBadge.classList.remove('hidden');
  }

  container.innerHTML = requests.map(req => {
    const verificationBadge = req.verification_status === 'verified' 
      ? '<span class="px-2 py-1 bg-green-100 text-green-800 text-xs font-medium rounded-full">NIK Terverifikasi</span>'
      : req.verification_status === 'failed'
        ? '<span class="px-2 py-1 bg-red-100 text-red-800 text-xs font-medium rounded-full">NIK Tidak Ditemukan</span>'
        : '<span class="px-2 py-1 bg-yellow-100 text-yellow-800 text-xs font-medium rounded-full">Belum Verifikasi</span>';

    return `
    <div class="p-4 bg-gray-50 rounded-lg border border-gray-200">
      <div class="flex items-start justify-between">
        <div class="flex-1 grid grid-cols-1 lg:grid-cols-3 gap-4">
          <!-- Photo Uploads -->
          <div class="space-y-3">
            <div>
              <p class="text-sm font-medium text-gray-700 mb-1">Selfie:</p>
              ${req.selfie_url 
                ? `<img src="${req.selfie_url}" alt="Selfie" class="w-32 h-32 object-cover rounded-lg border border-gray-300" onerror="this.src='data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%22128%22 height=%22128%22><rect width=%22128%22 height=%22128%22 fill=%22%23f3f4f6%22/><text x=%2264%22 y=%2264%22 text-anchor=%22middle%22 fill=%22%239ca3af%22>No Image</text></svg>'">`
                : '<p class="text-sm text-gray-500">Tidak ada foto selfie</p>'
              }
            </div>
            <div>
              <p class="text-sm font-medium text-gray-700 mb-1">KTP:</p>
              ${req.ktp_url 
                ? `<img src="${req.ktp_url}" alt="KTP" class="w-32 h-32 object-cover rounded-lg border border-gray-300 cursor-pointer" onclick="window.open('${req.ktp_url}', '_blank')" onerror="this.src='data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%22128%22 height=%22128%22><rect width=%22128%22 height=%22128%22 fill=%22%23f3f4f6%22/><text x=%2264%22 y=%2264%22 text-anchor=%22middle%22 fill=%22%239ca3af%22>No Image</text></svg>'">`
                : '<p class="text-sm text-gray-500">Tidak ada foto KTP</p>'
              }
            </div>
          </div>

          <!-- Requester Info -->
          <div class="space-y-2">
            <p class="font-medium text-gray-900">${req.ktp_nama || req.requester_name}</p>
            <p class="text-sm text-gray-600">📧 ${req.requester_email || 'Tidak ada email'}</p>
            <p class="text-sm text-gray-600">📱 ${req.nomor_wa || 'Tidak ada WA'}</p>
            <p class="text-xs text-gray-400">${new Date(req.created_at).toLocaleString('id-ID')}</p>
            <div class="mt-2">${verificationBadge}</div>
            ${req.matched_teacher_id ? `<p class="text-xs text-green-600 mt-1">✓ Terkait dengan Guru ID: ${req.matched_teacher_id}</p>` : ''}
          </div>

          <!-- KTP Extracted Data -->
          <div class="space-y-2">
            <p class="text-sm font-medium text-gray-700">Data dari KTP:</p>
            <div class="text-sm text-gray-600 space-y-1">
              ${req.ktp_nik ? `<p><strong>NIK:</strong> ${req.ktp_nik}</p>` : ''}
              ${req.ktp_nama ? `<p><strong>Nama:</strong> ${req.ktp_nama}</p>` : ''}
              ${req.ktp_tempat_lahir || req.ktp_tanggal_lahir ? `<p><strong>TTL:</strong> ${req.ktp_tempat_lahir || ''}${req.ktp_tempat_lahir && req.ktp_tanggal_lahir ? ', ' : ''}${req.ktp_tanggal_lahir || ''}</p>` : ''}
              ${req.ktp_jenis_kelamin ? `<p><strong>Jenis Kelamin:</strong> ${req.ktp_jenis_kelamin}</p>` : ''}
              ${req.ktp_golongan_darah ? `<p><strong>Golongan Darah:</strong> ${req.ktp_golongan_darah}</p>` : ''}
              ${req.ktp_alamat ? `<p><strong>Alamat:</strong> ${req.ktp_alamat}</p>` : ''}
              ${req.ktp_rt_rw ? `<p><strong>RT/RW:</strong> ${req.ktp_rt_rw}</p>` : ''}
              ${req.ktp_kel_desa ? `<p><strong>Kel/Desa:</strong> ${req.ktp_kel_desa}</p>` : ''}
              ${req.ktp_kecamatan ? `<p><strong>Kecamatan:</strong> ${req.ktp_kecamatan}</p>` : ''}
              ${req.ktp_agama ? `<p><strong>Agama:</strong> ${req.ktp_agama}</p>` : ''}
              ${req.ktp_status_perkawinan ? `<p><strong>Status Perkawinan:</strong> ${req.ktp_status_perkawinan}</p>` : ''}
              ${req.ktp_pekerjaan ? `<p><strong>Pekerjaan:</strong> ${req.ktp_pekerjaan}</p>` : ''}
              ${req.ktp_kewarganegaraan ? `<p><strong>Kewarganegaraan:</strong> ${req.ktp_kewarganegaraan}</p>` : ''}
              ${req.ktp_berlaku_hingga ? `<p><strong>Berlaku Hingga:</strong> ${req.ktp_berlaku_hingga}</p>` : ''}
              ${!req.ktp_nik && !req.ktp_nama ? '<p class="text-gray-400 italic">Belum ada data KTP yang diekstrak</p>' : ''}
            </div>
          </div>
        </div>

        <!-- Action Buttons -->
        <div class="flex flex-col space-y-2 ml-4 mt-4 lg:mt-0">
          <button onclick="approveAccessRequest(${req.id})" class="px-3 py-1.5 bg-green-600 text-white text-sm rounded-lg hover:bg-green-700">
            <i class="fas fa-check mr-1"></i>Setujui
          </button>
          <button onclick="denyAccessRequest(${req.id})" class="px-3 py-1.5 bg-red-600 text-white text-sm rounded-lg hover:bg-red-700">
            <i class="fas fa-times mr-1"></i>Tolak
          </button>
        </div>
      </div>
    </div>
  `}).join('');
};

window.approveAccessRequest = async function (id) {
  try {
    const response = await fetch(`/api/admin/profile-access/${id}/approve`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ notes: 'Disetujui oleh admin' })
    });

    const result = await response.json();
    
    if (result.success) {
      alert('Permintaan akses disetujui');
      loadAccessRequests();
    } else {
      alert('Gagal: ' + (result.message || 'Unknown error'));
    }
  } catch (error) {
    console.error('Error approving request:', error);
    alert('Terjadi kesalahan sistem');
  }
};

window.denyAccessRequest = async function (id) {
  try {
    const response = await fetch(`/api/admin/profile-access/${id}/deny`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ notes: 'Ditolak oleh admin' })
    });

    const result = await response.json();

    if (result.success) {
      alert('Permintaan akses ditolak');
      loadAccessRequests();
    } else {
      alert('Gagal: ' + (result.message || 'Unknown error'));
    }
  } catch (error) {
    console.error('Error denying request:', error);
    alert('Terjadi kesalahan sistem');
  }
};

// ============================================================
// QR CODE GENERATOR FUNCTIONALITY
// ============================================================

let qrTeacherSearchTimeout = null;
let currentQRData = null;

function initQRGenerator() {
  const form = document.getElementById('qr-generate-form');
  const searchInput = document.getElementById('qr-teacher-search');
  const suggestionsBox = document.getElementById('qr-teacher-suggestions');
  const tenantSelect = document.getElementById('qr-tenant-select');
  const downloadBtn = document.getElementById('download-qr');
  const printBtn = document.getElementById('print-qr');
  const whatsappBtn = document.getElementById('share-qr-whatsapp');

  // Load tenants for dropdown
  if (tenantSelect) {
    loadTenantsForQR();
  }

  // Teacher search with debounce
  if (searchInput) {
    searchInput.addEventListener('input', function() {
      clearTimeout(qrTeacherSearchTimeout);
      const query = this.value.trim();

      if (query.length < 2) {
        if (suggestionsBox) suggestionsBox.classList.add('hidden');
        return;
      }

      qrTeacherSearchTimeout = setTimeout(() => searchTeachers(query), 300);
    });

    // Hide suggestions when clicking outside
    document.addEventListener('click', function(e) {
      if (!searchInput.contains(e.target) && suggestionsBox && !suggestionsBox.contains(e.target)) {
        suggestionsBox.classList.add('hidden');
      }
    });
  }

  // Form submission
  if (form) {
    form.addEventListener('submit', async function(e) {
      e.preventDefault();
      await generateQRCode();
    });
  }

  // Download button
  if (downloadBtn) {
    downloadBtn.addEventListener('click', downloadQRCode);
  }

  // Print button
  if (printBtn) {
    printBtn.addEventListener('click', printQRCode);
  }

  // WhatsApp share button
  if (whatsappBtn) {
    whatsappBtn.addEventListener('click', shareQRViaWhatsApp);
  }
}

async function loadTenantsForQR() {
  const select = document.getElementById('qr-tenant-select');
  if (!select) return;

  try {
    const response = await fetch('/api/admin/tenants', {
      headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
    });

    const data = await response.json();
    if (data.success && data.data) {
      select.innerHTML = '<option value="">Pilih Sekolah</option>' +
        data.data.map(t => `<option value="${t.tenant_id}">${t.nama_sekolah || t.tenant_id}</option>`).join('');
    }
  } catch (error) {
    console.error('Error loading tenants for QR:', error);
  }
}

async function searchTeachers(query) {
  const suggestionsBox = document.getElementById('qr-tenant-select');
  const tenantId = suggestionsBox ? suggestionsBox.value : '';

  try {
    let url = `/api/admin/teachers?search=${encodeURIComponent(query)}`;
    if (tenantId) url += `&tenant_id=${encodeURIComponent(tenantId)}`;

    const response = await fetch(url, {
      headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
    });

    const data = await response.json();
    const suggestionsEl = document.getElementById('qr-teacher-suggestions');

    if (data.success && data.data && data.data.length > 0 && suggestionsEl) {
      suggestionsEl.innerHTML = data.data.map(t => `
        <div class="px-4 py-2 hover:bg-gray-100 cursor-pointer border-b border-gray-100 last:border-0"
             onclick="selectQRTeacher(${t.id}, '${t.nama.replace(/'/g, "\\'")}', '${t.nik || t.id}')">
          <div class="font-medium text-gray-900">${t.nama}</div>
          <div class="text-xs text-gray-500">NIK: ${t.nik || '-'}</div>
        </div>
      `).join('');
      suggestionsEl.classList.remove('hidden');
    } else if (suggestionsEl) {
      suggestionsEl.innerHTML = '<div class="px-4 py-2 text-gray-500">Tidak ada guru ditemukan</div>';
      suggestionsEl.classList.remove('hidden');
    }
  } catch (error) {
    console.error('Error searching teachers:', error);
  }
}

function selectQRTeacher(id, name, nik) {
  document.getElementById('qr-teacher-id').value = id;
  document.getElementById('qr-teacher-search').value = name;
  document.getElementById('qr-teacher-name').value = name;
  document.getElementById('qr-scan-id').value = nik || id;
  const suggestionsBox = document.getElementById('qr-teacher-suggestions');
  if (suggestionsBox) suggestionsBox.classList.add('hidden');
}

async function generateQRCode() {
  const teacherId = document.getElementById('qr-teacher-id').value;
  const scanId = document.getElementById('qr-scan-id').value;
  const tenantId = document.getElementById('qr-tenant-select').value;
  const expiryHours = document.getElementById('qr-expiry-hours').value || 24;
  const generateBtn = document.getElementById('generate-qr-btn');

  if (!teacherId || !scanId) {
    Swal.fire({ title: 'Data Tidak Lengkap', text: 'Pilih guru terlebih dahulu', icon: 'warning', confirmButtonColor: '#d97706' });
    return;
  }

  if (!tenantId) {
    Swal.fire({ title: 'Data Tidak Lengkap', text: 'Pilih sekolah terlebih dahulu', icon: 'warning', confirmButtonColor: '#d97706' });
    return;
  }

  // Disable button and show loading
  if (generateBtn) {
    generateBtn.disabled = true;
    generateBtn.innerHTML = '<i class="fas fa-spinner fa-spin mr-2"></i>Generating...';
  }

  try {
    // Calculate expiry time
    const now = new Date();
    const expiryTime = new Date(now.getTime() + parseInt(expiryHours) * 60 * 60 * 1000);
    const timestamp = now.getTime();

    // Create QR data payload (tanpa type - otomatis ditentukan scanner)
    const qrPayload = {
      scan_id: scanId,
      teacher_id: parseInt(teacherId),
      tenant_id: tenantId,
      timestamp: timestamp,
      expiry: expiryTime.toISOString()
    };

    // Encode to base64
    const qrString = btoa(JSON.stringify(qrPayload));

    // Generate QR code using the API
    const response = await fetch(`/api/qrcode/${encodeURIComponent(qrString)}?size=300`, {
      headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
    });

    const result = await response.json();

    if (result.success && result.qr_url) {
      // Store current QR data for download/print/share
      currentQRData = {
        qrUrl: result.qr_url,
        qrString: qrString,
        teacherName: document.getElementById('qr-teacher-name').value,
        scanId: scanId,
        expiry: expiryTime.toLocaleString('id-ID')
      };

      // Display QR code
      const container = document.getElementById('qr-image-container');
      const resultDiv = document.getElementById('qr-result');
      const expirySpan = document.getElementById('qr-expiry-time');

      if (container) {
        container.innerHTML = `<img src="${result.qr_url}" alt="QR Code" class="max-w-full h-auto">`;
      }
      if (expirySpan) {
        expirySpan.textContent = currentQRData.expiry;
      }
      if (resultDiv) {
        resultDiv.classList.remove('hidden');
      }
    } else {
      throw new Error(result.message || 'Gagal generate QR code');
    }
  } catch (error) {
    console.error('QR generation error:', error);
    Swal.fire({ title: 'Gagal', text: 'Gagal generate QR code: ' + error.message, icon: 'error', confirmButtonColor: '#dc2626' });
  } finally {
    // Re-enable button
    if (generateBtn) {
      generateBtn.disabled = false;
      generateBtn.innerHTML = '<i class="fas fa-qrcode mr-2"></i>Generate QR Code';
    }
  }
}

function downloadQRCode() {
  if (!currentQRData) {
    Swal.fire({ title: 'Tidak Ada QR', text: 'Generate QR code terlebih dahulu', icon: 'warning', confirmButtonColor: '#d97706' });
    return;
  }

  const link = document.createElement('a');
  link.href = currentQRData.qrUrl;
  link.download = `QR_${currentQRData.teacherName.replace(/\s+/g, '_')}_${currentQRData.scanId}.png`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

function printQRCode() {
  if (!currentQRData) {
    Swal.fire({ title: 'Tidak Ada QR', text: 'Generate QR code terlebih dahulu', icon: 'warning', confirmButtonColor: '#d97706' });
    return;
  }

  const printWindow = window.open('', '_blank');
  if (!printWindow) {
    Swal.fire({ title: 'Pop-up Diblokir', text: 'Izinkan pop-up untuk mencetak QR code', icon: 'warning', confirmButtonColor: '#d97706' });
    return;
  }

  printWindow.document.write(`
    <!DOCTYPE html>
    <html>
    <head>
      <title>QR Code - ${currentQRData.teacherName}</title>
      <style>
        body { display: flex; justify-content: center; align-items: center; min-height: 100vh; margin: 0; font-family: Arial, sans-serif; }
        .qr-container { text-align: center; padding: 20px; }
        .qr-container img { max-width: 300px; }
        .qr-container h2 { margin: 10px 0; color: #333; }
        .qr-container p { color: #666; margin: 5px 0; }
        .qr-container .expiry { color: #dc2626; font-weight: bold; margin-top: 15px; }
        @media print { body { margin: 0; } }
      </style>
    </head>
    <body>
      <div class="qr-container">
        <h2>${currentQRData.teacherName}</h2>
        <p>Scan ID: ${currentQRData.scanId}</p>
        <img src="${currentQRData.qrUrl}" alt="QR Code">
        <p class="expiry">Berlaku sampai: ${currentQRData.expiry}</p>
      </div>
      <script>window.onload = function() { window.print(); }<\/script>
    </body>
    </html>
  `);
  printWindow.document.close();
}

function shareQRViaWhatsApp() {
  if (!currentQRData) {
    Swal.fire({ title: 'Tidak Ada QR', text: 'Generate QR code terlebih dahulu', icon: 'warning', confirmButtonColor: '#d97706' });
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

  // Get tenant_id from the selected tenant
  const tenantId = document.getElementById('qr-tenant-select')?.value || '';

  // Fetch admin WhatsApp number from API
  fetch(`/api/admin/whatsapp-number?tenant_id=${encodeURIComponent(tenantId)}`, {
    headers: { 'Authorization': `Bearer ${window.authToken || localStorage.getItem('token') || ''}` }
  })
    .then(res => res.json())
    .then(result => {
      Swal.close();

      if (result.success && result.data && result.data.no_wa) {
        // Format nomor WA (hapus karakter non-digit, tambah kode negara jika perlu)
        let noWa = result.data.no_wa.replace(/\D/g, '');
        // Jika dimulai dengan 0, ganti dengan 62 (Indonesia)
        if (noWa.startsWith('0')) {
          noWa = '62' + noWa.substring(1);
        }
        // Jika belum ada kode negara, tambahkan 62
        if (!noWa.startsWith('62')) {
          noWa = '62' + noWa;
        }

        // Create message text
        const message = `Halo ${currentQRData.teacherName},\n\n` +
          `Berikut adalah QR Code absensi Anda:\n\n` +
          `📋 Scan ID: ${currentQRData.scanId}\n` +
          `⏰ Berlaku sampai: ${currentQRData.expiry}\n\n` +
          `Silakan scan QR code ini untuk absensi.\n` +
          `Jangan bagikan QR code ini kepada orang lain!\n\n` +
          `---\n` +
          `QR Code: ${currentQRData.qrString}`;

        // Encode message for URL
        const encodedMessage = encodeURIComponent(message);

        // Open WhatsApp directly to admin's number with pre-filled message
        const whatsappUrl = `https://wa.me/${noWa}?text=${encodedMessage}`;

        // Open in new window
        const whatsappWindow = window.open(whatsappUrl, '_blank');
        if (!whatsappWindow) {
          Swal.fire({ title: 'Pop-up Diblokir', text: 'Izinkan pop-up untuk membuka WhatsApp', icon: 'warning', confirmButtonColor: '#d97706' });
        }
      } else {
        // Fallback: tanpa nomor, user harus memilih kontak manual
        Swal.fire({
          title: 'Nomor Admin Tidak Ditemukan',
          text: 'Nomor WhatsApp admin tidak tersedia. WhatsApp akan terbuka tanpa nomor tujuan.',
          icon: 'warning',
          confirmButtonColor: '#d97706',
          confirmButtonText: 'Lanjutkan'
        }).then((res) => {
          if (res.isConfirmed) {
            // Create message text
            const message = `Halo ${currentQRData.teacherName},\n\n` +
              `Berikut adalah QR Code absensi Anda:\n\n` +
              `📋 Scan ID: ${currentQRData.scanId}\n` +
              `⏰ Berlaku sampai: ${currentQRData.expiry}\n\n` +
              `Silakan scan QR code ini untuk absensi.\n` +
              `Jangan bagikan QR code ini kepada orang lain!\n\n` +
              `---\n` +
              `QR Code: ${currentQRData.qrString}`;

            const encodedMessage = encodeURIComponent(message);
            const whatsappUrl = `https://wa.me/?text=${encodedMessage}`;
            const whatsappWindow = window.open(whatsappUrl, '_blank');
            if (!whatsappWindow) {
              Swal.fire({ title: 'Pop-up Diblokir', text: 'Izinkan pop-up untuk membuka WhatsApp', icon: 'warning', confirmButtonColor: '#d97706' });
            }
          }
        });
      }
    })
    .catch(error => {
      Swal.close();
      console.error('Error fetching admin WhatsApp:', error);

      // Fallback: tanpa nomor, user harus memilih kontak manual
      Swal.fire({
        title: 'Gagal Mengambil Nomor',
        text: 'Terjadi kesalahan. WhatsApp akan terbuka tanpa nomor tujuan.',
        icon: 'warning',
        confirmButtonColor: '#d97706',
        confirmButtonText: 'Lanjutkan'
      }).then((res) => {
        if (res.isConfirmed) {
          const message = `Halo ${currentQRData.teacherName},\n\n` +
            `Berikut adalah QR Code absensi Anda:\n\n` +
            `📋 Scan ID: ${currentQRData.scanId}\n` +
            `⏰ Berlaku sampai: ${currentQRData.expiry}\n\n` +
            `Silakan scan QR code ini untuk absensi.\n` +
            `Jangan bagikan QR code ini kepada orang lain!\n\n` +
            `---\n` +
            `QR Code: ${currentQRData.qrString}`;

          const encodedMessage = encodeURIComponent(message);
          const whatsappUrl = `https://wa.me/?text=${encodedMessage}`;
          const whatsappWindow = window.open(whatsappUrl, '_blank');
          if (!whatsappWindow) {
            Swal.fire({ title: 'Pop-up Diblokir', text: 'Izinkan pop-up untuk membuka WhatsApp', icon: 'warning', confirmButtonColor: '#d97706' });
          }
        }
      });
    });
}

// Initialize QR generator when DOM is ready
document.addEventListener('DOMContentLoaded', function() {
  // Only initialize if we're on the admin dashboard with QR generator
  if (document.getElementById('qr-generate-form')) {
    initQRGenerator();
  }
});

// Initialize Approval & Reset Tab
function initApprovalResetTab() {
  // Sub-tab click handler
  document.querySelectorAll('.subtab-btn').forEach(btn => {
    btn.addEventListener('click', function() {
      // Hide all subtab content
      document.querySelectorAll('.subtab-content').forEach(content => {
        content.classList.add('hidden');
      });
      // Remove selected from all buttons
      document.querySelectorAll('.subtab-btn').forEach(b => {
        b.classList.remove('bg-blue-600', 'text-white');
        b.classList.add('bg-gray-200', 'text-gray-700');
        b.setAttribute('aria-selected', 'false');
      });
      
      // Show selected content
      const subtabId = this.getAttribute('data-subtab');
      document.getElementById('subtab-content-' + subtabId).classList.remove('hidden');
      this.classList.remove('bg-gray-200', 'text-gray-700');
      this.classList.add('bg-blue-600', 'text-white');
      this.setAttribute('aria-selected', 'true');
    });
  });

  // Initialize perizinan load
  loadApprovalPerizinan();
}

const IZIN_LABEL = { izin: 'Izin', sakit: 'Sakit', cuti: 'Cuti', dinas_luar: 'Dinas Luar' };
const STATUS_LABEL = { pending: 'Menunggu', approved: 'Disetujui', rejected: 'Ditolak' };
const STATUS_COLOR = { pending: '#d97706', approved: '#15803d', rejected: '#dc2626' };

// Load Approval Perizinan
async function loadApprovalPerizinan() {
  const status = document.getElementById('izinStatusFilter')?.value || 'pending';
  const tenant = document.getElementById('izinTenantFilter')?.value || '';
  
  const params = new URLSearchParams();
  params.set('status', status);
  if (tenant) params.set('tenant_id', tenant);
  
  try {
    const res = await fetch(`/api/admin/leave-requests?${params.toString()}`, {
      headers: { 'Authorization': 'Bearer ' + (window.token || localStorage.getItem('token')) }
    });
    const result = await res.json();
    
    const listEl = document.getElementById('approvalPerizinanList');
    if (!listEl) return;
    
    if (!result.success || !result.data) {
      listEl.innerHTML = '<div class="text-center py-8 text-gray-500">Gagal memuat data</div>';
      return;
    }
    
    const data = result.data || [];
    if (data.length === 0) {
      listEl.innerHTML = '<div class="text-center py-8 text-gray-500">Tidak ada pengajuan izin pada filter ini</div>';
      return;
    }
    
    const hasPending = data.some(r => (r.status || 'pending') === 'pending');
    
    const html = data.map(r => {
      const status = r.status || 'pending';
      const isPending = status === 'pending';
      const tglMulai = r.tanggal_mulai ? new Date(r.tanggal_mulai).toLocaleDateString('id-ID') : '-';
      const tglSelesai = r.tanggal_selesai ? new Date(r.tanggal_selesai).toLocaleDateString('id-ID') : '-';
      const created = r.created_at ? new Date(r.created_at).toLocaleString('id-ID') : '-';
      const jenisLabel = IZIN_LABEL[r.jenis] || r.jenis || '-';
      const statusClass = STATUS_COLOR[status] || '#64748b';
      const statusLabel = STATUS_LABEL[status] || status;
      const actions = isPending
        ? `<div class="flex gap-2 mt-2">
             <button onclick="processApprovalIzin(${r.id}, 'approved')" class="px-2 py-1 bg-green-100 text-green-800 rounded text-xs">Setujui</button>
             <button onclick="processApprovalIzin(${r.id}, 'rejected')" class="px-2 py-1 bg-red-100 text-red-800 rounded text-xs">Tolak</button>
           </div>`
        : `<div class="text-sm text-gray-500 mt-2">${r.catatan || 'Tidak ada catatan'}</div>`;
      
      return `
        <div class="border rounded-lg p-3 ${isPending ? 'bg-yellow-50' : 'bg-gray-50'} transition-colors">
          <div class="flex justify-between items-start">
            <div>
              <div class="font-medium text-gray-900">${escapeHtml(r.teacher_name || '-')}</div>
              <div class="text-xs text-gray-500">${escapeHtml(r.nama_sekolah || r.tenant_id || '-')}</div>
            </div>
            <span class="px-2 py-1 rounded text-xs font-medium ${statusClass}">${statusLabel}</span>
          </div>
          <div class="mt-1 text-xs text-gray-500">
            <div>Jenis: ${jenisLabel}</div>
            <div>Periode: ${tglMulai}${tglSelesai && tglSelesai !== tglMulai ? ' s.d. ' + tglSelesai : ''}</div>
            <div>Diajukan: ${created}</div>
            ${r.catatan ? `<div>Catatan: ${escapeHtml(r.catatan)}</div>` : ''}
          </div>
          ${actions}
        </div>`;
    }).join('');
    
    listEl.innerHTML = html;
    
    // Show/hide bulk bar
    const bulkBar = document.getElementById('izinBulkBar');
    if (bulkBar) {
      bulkBar.style.display = hasPending ? 'flex' : 'none';
    }
    
  } catch (error) {
    console.error('Approval perizinan load error:', error);
    document.getElementById('approvalPerizinanList').innerHTML = '<div class="text-center py-8 text-red-500">Terjadi kesalahan saat memuat data</div>';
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
      loadApprovalPerizinan();
    } else {
      alert(result.message || 'Gagal memproses izin');
    }
  } catch (error) {
    console.error('Approval izin process error:', error);
    alert('Terjadi kesalahan saat memproses izin');
  }
}

// SK Manual Approval Functions
async function loadApprovalSKManual() {
  const tenant = document.getElementById('skManualTenantFilter')?.value || '';
  
  try {
    const res = await fetch(`/api/sk-guru/list?tenant_id=${encodeURIComponent(tenant)}`, {
      headers: skGuruAuthHdr()
    });
    const data = await res.json();
    
    const tableEl = document.getElementById('skManualTable');
    if (!tableEl) return;
    
    if (!data.success || !data.data || data.data.length === 0) {
      tableEl.innerHTML = '<tr><td colspan="8" class="px-4 py-8 text-center text-gray-500"><i class="fas fa-file-alt text-3xl mb-2"></i><p>Tidak ada data SK</p></td></tr>';
      return;
    }
    
    const html = data.data.map(t => {
      const approvedClass = t.approval_status === 'approved' ? 'text-green-600' : t.approval_status === 'rejected' ? 'text-red-600' : 'text-yellow-600';
      const alreadyGen = t.already_generated ? '<span class="text-blue-600">Sudah dibuat</span>' : '';
      const qualifiedClass = t.qualified ? 'text-green-600' : 'text-red-600';
      const qualifiedText = t.qualified ? '✓ Layak' : '✗ Tidak layak';
      
      return '<tr class="cursor-pointer hover:bg-gray-50 transition-colors">' +
        '<td><input type="checkbox" name="skManual_ids" value="' + t.teacher_id + '" class="skManual-check w-4 h-4"></td>' +
        '<td>' + (t.no_surat || '-') + '</td>' +
        '<td>' + (t.nama || '-') + '</td>' +
        '<td>' + (t.tenant_name || '-') + '</td>' +
        '<td>' + (t.tentang || '-') + '</td>' +
        '<td>' + (t.tmt || '-') + '</td>' +
        '<td>' + (t.created_at ? new Date(t.created_at).toLocaleDateString('id-ID') : '-') + '</td>' +
        '<td><span class="' + approvedClass + '">' + (t.approval_status || 'Menunggu') + '</span></td>' +
        '</tr>';
    }).join('');

    tableEl.innerHTML = html;
  } catch (error) {
    console.error('SK Manual approval load error:', error);
    document.getElementById('skManualTable').innerHTML = '<tr><td colspan="8" class="px-4 py-8 text-center text-red-500">Gagal memuat data</td></tr>';
  }
}

// SK Auto Approval Functions
async function loadApprovalSKAuto() {
  const tenant = document.getElementById('skAutoTenantFilter')?.value || '';
  
  try {
    const res = await fetch('/api/sk-guru/approval', {
      headers: skGuruAuthHdr()
    });
    const data = await res.json();
    
    const tableEl = document.getElementById('skAutoTable');
    if (!tableEl) return;
    
    if (!data.success || !data.data || data.data.length === 0) {
      tableEl.innerHTML = '<tr><td colspan="8" class="px-4 py-8 text-center text-gray-500"><i class="fas fa-file-alt text-3xl mb-2"></i><p>Tidak ada guru yang perlu disetujui</p></td></tr>';
      return;
    }
    
    const html = data.data.map(t => {
      const qualifiedClass = t.qualified ? 'text-green-600' : 'text-red-600';
      const qualifiedText = t.qualified ? '✓ Layak' : '✗ Tidak layak';
      const alreadyGen = t.already_generated ? '<span class="text-blue-600">Sudah dibuat</span>' : '';
      const approvedBadge = t.approval_status === 'approved' ? '<span class="text-green-600 font-medium">Disetujui</span>' :
        t.approval_status === 'rejected' ? '<span class="text-red-600">Ditolak</span>' : '<span class="text-yellow-600">Menunggu</span>';
      const checkbox = (!t.qualified || t.already_generated || t.approval_status === 'approved')
        ? '<input type="checkbox" disabled class="ml-2">' 
        : '<input type="checkbox" name="skAuto_ids" value="' + t.teacher_id + '" class="ml-2">';
      
      return '<tr>' +
        '<td class="px-4 py-3 text-sm">' + checkbox + (t.nama || '-') + '</td>' +
        '<td class="px-4 py-3 text-sm">' + (t.tenant_name || '-') + '</td>' +
        '<td class="px-4 py-3 text-sm">' + (t.unit || '-') + '</td>' +
        '<td class="px-4 py-3 text-sm ' + qualifiedClass + '">' + qualifiedText + ' (' + (t.years_of_service || 0) + ' tahun)</td>' +
        '<td class="px-4 py-3 text-sm">' + alreadyGen + '</td>' +
        '<td class="px-4 py-3 text-sm">' + approvedBadge + '</td>' +
        '<td class="px-4 py-3 text-sm">' + (t.approval_status === 'approved' || !t.qualified || t.already_generated
          ? '<button disabled class="text-green-600 mr-1" title="Sudah disetujui"><i class="fas fa-check"></i></button>'
          : '<button onclick="approveSkGuru(' + t.teacher_id + ')" class="text-blue-600 hover:text-blue-800 mr-1" title="Setujui"><i class="fas fa-check"></i></button>') + '</td>' +
        '</tr>';
    }).join('');
    
    tableEl.innerHTML = html;
  } catch (error) {
    console.error('SK Auto approval load error:', error);
    document.getElementById('skAutoTable').innerHTML = '<tr><td colspan="8" class="px-4 py-8 text-center text-red-500">Gagal memuat data</td></tr>';
  }
}

// Reset Absensi Functions
async function loadResetAbsensi() {
  try {
    // Load tenants
    const tenantRes = await fetch('/api/admin/tenants?limit=500', {
      headers: { 'Authorization': 'Bearer ' + (window.authToken || localStorage.getItem('token')) }
    });
    const tenantData = await tenantRes.json();
    
    const tenantFilter = document.getElementById('resetTenantFilter');
    if (tenantFilter && tenantData.success && tenantData.data) {
      tenantFilter.innerHTML = '<option value="">Semua Sekolah</option>';
      tenantData.data.forEach(t => {
        const opt = document.createElement('option');
        opt.value = t.tenant_id;
        opt.textContent = t.nama_sekolah || t.tenant_id;
        tenantFilter.appendChild(opt);
      });
    }
    
    // Load teacher suggestions helper
    window.loadResetTeacherSuggestions = function(query) {
      if (!query || query.length < 2) {
        document.getElementById('resetTeacherSuggestions').classList.add('hidden');
        return;
      }
      
      fetch(`/api/admin/teachers?search=${encodeURIComponent(query)}&limit=10`, {
        headers: { 'Authorization': 'Bearer ' + (window.authToken || localStorage.getItem('token')) }
      })
        .then(res => res.json())
        .then(data => {
          const suggestionsEl = document.getElementById('resetTeacherSuggestions');
          if (!data.success) return;
          
          suggestionsEl.innerHTML = data.data.map(t => `
            <div class="px-3 py-1 hover:bg-gray-100 cursor-pointer text-sm">
              <span>${escapeHtml(t.nama)} (${t.nik || '-'})</span>
            </div>
          `).join('');
          
          suggestionsEl.classList.remove('hidden');
        })
        .catch(err => console.error('Reset teacher suggestions error:', err));
    };
    
    // Set up teacher search event listener
    const teacherSearch = document.getElementById('resetTeacherSearch');
    if (teacherSearch) {
      let searchDebounce = null;
      teacherSearch.addEventListener('input', (e) => {
        clearTimeout(searchDebounce);
        searchDebounce = setTimeout(() => {
          loadResetTeacherSuggestions(e.target.value.trim());
        }, 300);
      });
      
      // Hide suggestions on click outside
      document.addEventListener('click', (e) => {
        if (!teacherSearch.contains(e.target) && !document.getElementById('resetTeacherSuggestions').contains(e.target)) {
          document.getElementById('resetTeacherSuggestions').classList.add('hidden');
        }
      });
    }
    
  } catch (error) {
    console.error('Load reset absensi error:', error);
  }
}

function toggleResetConfirm(checked) {
  const resetExecuteBtn = document.getElementById('resetExecuteBtn');
  if (checked) {
    resetExecuteBtn.disabled = false;
    resetExecuteBtn.style.opacity = '1';
    resetExecuteBtn.style.cursor = 'pointer';
  } else {
    resetExecuteBtn.disabled = true;
    resetExecuteBtn.style.opacity = '0.5';
    resetExecuteBtn.style.cursor = 'not-allowed';
  }
}

async function previewResetAbsensi() {
  const tenantId = document.getElementById('resetTenantFilter')?.value || '';
  const teacherId = document.getElementById('resetTeacherId')?.value || '';
  const dateFrom = document.getElementById('resetDateFrom')?.value || '';
  const dateTo = document.getElementById('resetDateTo')?.value || '';
  const jenis = document.getElementById('resetJenisFilter')?.value || 'semua';
  
  const params = new URLSearchParams();
  if (tenantId) params.set('tenant_id', tenantId);
  if (teacherId) params.set('teacher_id', teacherId);
  if (dateFrom) params.set('date_from', dateFrom);
  if (dateTo) params.set('date_to', dateTo);
  if (jenis && jenis !== 'semua') params.set('jenis', jenis);
  
  try {
    const res = await fetch(`/api/admin/attendance/reset/preview?${params.toString()}`, {
      headers: { 'Authorization': 'Bearer ' + (window.authToken || localStorage.getItem('token')) }
    });
    const result = await res.json();
    
    if (!result.success) {
      Swal.fire({ title: 'Error', text: result.message || 'Gagal pratinjau', icon: 'error', confirmButtonColor: '#dc2626' });
      return;
    }
    
    // Show preview
    const previewEl = document.getElementById('resetPreviewArea');
    const previewTable = document.getElementById('resetPreviewTable');
    const previewCount = document.getElementById('resetPreviewCount');
    
    if (result.data && result.data.length > 0) {
      const html = result.data.map(l => `
        <tr>
          <td class="px-3 py-1 text-sm">${escapeHtml(l.teacher_name || '-')}</td>
          <td class="px-3 py-1 text-sm">${escapeHtml(l.nama_sekolah || '-')}</td>
          <td class="px-3 py-1 text-sm">${l.tanggal ? new Date(l.tanggal).toLocaleDateString('id-ID') : '-'}</td>
          <td class="px-3 py-1 text-sm">${l.jenis || '-'}</td>
          <td class="px-3 py-1 text-sm">${l.jam_scan || '-'}</td>
          <td class="px-3 py-1 text-sm">${l.status || '-'}</td>
        </tr>
      `).join('');
      
      previewTable.innerHTML = html;
      previewCount.textContent = `Menampilkan ${result.data.length} data absensi`;
    } else {
      previewTable.innerHTML = '<tr><td colspan="6" class="text-center text-gray-500">Tidak ada data yang akan dihapus</td></tr>';
      previewCount.textContent = '';
    }
    
    previewEl.classList.remove('hidden');
    toggleResetConfirm(document.getElementById('resetConfirm').checked);
    document.getElementById('resetExecuteBtn').disabled = result.data.length === 0;
    
  } catch (error) {
    console.error('Reset preview error:', error);
    Swal.fire({ title: 'Error', text: 'Terjadi kesalahan saat pratinjau', icon: 'error', confirmButtonColor: '#dc2626' });
  }
}

async function executeResetAbsensi() {
  if (!confirm('Yakin ingin menghapus data absensi yang ditampilkan? Tindakan ini tidak dapat dibatalkan.')) return;
  
  const tenantId = document.getElementById('resetTenantFilter')?.value || '';
  const teacherId = document.getElementById('resetTeacherId')?.value || '';
  const dateFrom = document.getElementById('resetDateFrom')?.value || '';
  const dateTo = document.getElementById('resetDateTo')?.value || '';
  const jenis = document.getElementById('resetJenisFilter')?.value || 'semua';
  
  const params = new URLSearchParams();
  if (tenantId) params.set('tenant_id', tenantId);
  if (teacherId) params.set('teacher_id', teacherId);
  if (dateFrom) params.set('date_from', dateFrom);
  if (dateTo) params.set('date_to', dateTo);
  if (jenis && jenis !== 'semua') params.set('jenis', jenis);
  
  try {
    const res = await fetch(`/api/admin/attendance/reset/preview?${params.toString()}`, {
      headers: { 'Authorization': 'Bearer ' + (window.authToken || localStorage.getItem('token')) }
    });
    const result = await res.json();
    
    if (result.success) {
      Swal.fire({ title: 'Sukses', text: result.message, icon: 'success', confirmButtonColor: '#10b981', timer: 1500, showConfirmButton: false });
      // Refresh the tab
      loadResetAbsensi();
      // Hide preview
      document.getElementById('resetPreviewArea').classList.add('hidden');
      toggleResetConfirm(false);
      document.getElementById('resetExecuteBtn').disabled = true;
    } else {
      Swal.fire({ title: 'Error', text: result.message || 'Gagal menghapus data', icon: 'error', confirmButtonColor: '#dc2626' });
    }
  } catch (error) {
    console.error('Execute reset error:', error);
    Swal.fire({ title: 'Error', text: 'Terjadi kesalahan', icon: 'error', confirmButtonColor: '#dc2626' });
  }
}

// Initialize tab when DOM is ready
document.addEventListener('DOMContentLoaded', function() {
  // Only initialize if we're on the admin dashboard with approval-reset tab
  if (document.getElementById('approval-resetTab')) {
    initApprovalResetTab();
  }



});
// ==================== SK REQUEST APPROVAL ====================
async function loadPendingSkRequests() {
  try {
    const res = await fetch('/api/sk-guru/pending-requests', { headers: skGuruAuthHdr() });
    const data = await res.json();
    const tableEl = document.getElementById('skRequestTable');
    if (!tableEl) return;
    if (!data.success || !data.data || data.data.length === 0) {
      tableEl.innerHTML = '<tr><td colspan="5" class="px-4 py-8 text-center text-gray-500">Tidak ada pengajuan SK</td></tr>';
      return;
    }
    tableEl.innerHTML = data.data.map(r => `
      <tr>
        <td class="px-4 py-3 text-sm">${r.nama || '-'}</td>
        <td class="px-4 py-3 text-sm">${r.nama_sekolah || '-'}</td>
        <td class="px-4 py-3 text-sm">${r.tentang_type === 'jabatan' ? 'Pengangkatan Jabatan' : 'Pengangkatan Guru'}</td>
        <td class="px-4 py-3 text-sm">${r.created_at ? new Date(r.created_at).toLocaleDateString('id-ID') : '-'}</td>
        <td class="px-4 py-3 text-sm">
          <button onclick="approveSkRequest(${r.id})" class="px-3 py-1 bg-green-600 text-white rounded text-xs hover:bg-green-700">Setujui & Generate</button>
        </td>
      </tr>
    `).join('');
  } catch (err) {
    console.error('Load pending SK requests error:', err);
    const tableEl = document.getElementById('skRequestTable');
    if (tableEl) tableEl.innerHTML = '<tr><td colspan="5" class="px-4 py-8 text-center text-red-500">Gagal memuat pengajuan</td></tr>';
  }
}

async function approveSkRequest(requestId) {
  try {
    const res = await fetch('/api/sk-guru/approve-request', {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, skGuruAuthHdr()),
      body: JSON.stringify({ request_id: requestId })
    });
    const data = await res.json();
    if (data.success) {
      Swal.fire('Berhasil', data.message, 'success');
      loadPendingSkRequests();
    } else {
      Swal.fire('Gagal', data.message, 'error');
    }
  } catch (err) {
    Swal.fire('Error', err.message, 'error');
  }
}

// ==================== BULK GENERATE PROGRESS ====================
function showBulkGenerateProgress(jobId, total, serverJobId) {
  const actualJobId = serverJobId || jobId;
  let pollInterval = null;
  let startTime = Date.now();

  Swal.fire({
    title: 'Generate SK Guru',
    html: `
      <div class="text-left space-y-4">
        <div>
          <div class="flex justify-between text-sm mb-1">
            <span class="text-gray-600">Progress</span>
            <span id="progressPercent" class="font-bold text-purple-600">0%</span>
          </div>
          <div class="w-full bg-gray-200 rounded-full h-3">
            <div id="progressBar" class="bg-purple-600 h-3 rounded-full transition-all duration-300" style="width: 0%"></div>
          </div>
        </div>
        <div class="grid grid-cols-2 gap-2 text-sm">
          <div>
            <span class="text-gray-500">Diproses:</span>
            <span id="progressProcessed" class="font-bold text-gray-900">0</span> / <span id="progressTotal">${total}</span>
          </div>
          <div>
            <span class="text-gray-500">Berhasil:</span>
            <span id="progressGenerated" class="font-bold text-green-600">0</span>
          </div>
          <div>
            <span class="text-gray-500">Dilewati:</span>
            <span id="progressSkipped" class="font-bold text-yellow-600">0</span>
          </div>
          <div>
            <span class="text-gray-500">Gagal:</span>
            <span id="progressErrors" class="font-bold text-red-600">0</span>
          </div>
        </div>
        <div class="text-sm text-gray-500">
          Sedang memproses: <span id="progressCurrent" class="font-medium text-gray-900">-</span>
        </div>
        <div class="text-xs text-gray-400">
          Waktu: <span id="progressElapsed">0s</span>
        </div>
      </div>
    `,
    showCancelButton: false,
    showConfirmButton: false,
    allowOutsideClick: false,
    allowEscapeKey: false,
    didOpen: () => {
      const poll = async () => {
        try {
          const res = await fetch('/api/sk-guru/bulk-progress/' + actualJobId, {
            headers: skGuruAuthHdr()
          });
          const data = await res.json();
          
          if (!data.success) {
            console.warn('Progress fetch failed:', data.message);
            return;
          }
          
          const p = data.data;
          
          // Update UI
          document.getElementById('progressPercent').textContent = p.percentage + '%';
          document.getElementById('progressBar').style.width = p.percentage + '%';
          document.getElementById('progressProcessed').textContent = p.processed;
          document.getElementById('progressGenerated').textContent = p.generated?.length || 0;
          document.getElementById('progressSkipped').textContent = p.skipped?.length || 0;
          document.getElementById('progressErrors').textContent = p.errors?.length || 0;
          document.getElementById('progressCurrent').textContent = p.current || '-';
          
          const elapsed = Math.round((Date.now() - startTime) / 1000);
          document.getElementById('progressElapsed').textContent = elapsed + 's';
          
          if (p.status === 'completed' || p.status === 'failed') {
            clearInterval(pollInterval);
            
            setTimeout(() => {
              Swal.close();
              showBulkGenerateResult(p);
            }, 500);
          }
        } catch (e) {
          console.error('Progress poll error:', e);
        }
      };
      
      pollInterval = setInterval(poll, 1500);
      poll(); // Initial poll
    },
    willClose: () => {
      if (pollInterval) clearInterval(pollInterval);
    }
  });
}

function showBulkGenerateResult(progress) {
  const gen = progress.generated || [];
  const skipped = progress.skipped || [];
  const errors = progress.errors || [];
  
  let html = '<p class="text-sm mb-2"><b>' + gen.length + ' SK berhasil dibuat</b></p>';
  if (gen.length > 0) {
    html += '<div class="max-h-40 overflow-y-auto text-left text-xs mb-2">' + gen.map(g => '<div>' + (g.nama || '-') + (g.manual_verified ? ' <span class="text-amber-600 font-medium">[verifikasi manual]</span>' : '') + ' → ' + (g.no_surat || '-') + '</div>').join('') + '</div>';
  }
  if (skipped.length > 0) {
    html += '<p class="text-sm mb-1 text-yellow-600">' + skipped.length + ' dilewati:</p><div class="max-h-24 overflow-y-auto text-left text-xs mb-2">' + skipped.map(s => '<div>' + (s.nama || '-') + ': ' + (s.reason || '') + '</div>').join('') + '</div>';
  }
  if (errors.length > 0) {
    html += '<p class="text-sm mb-1 text-red-600">' + errors.length + ' gagal:</p><div class="max-h-24 overflow-y-auto text-left text-xs">' + errors.map(e => '<div>' + (e.nama || '-') + ': ' + (e.reason || '') + '</div>').join('') + '</div>';
  }

  Swal.fire({
    title: progress.status === 'completed' ? 'Generate Selesai' : 'Generate Gagal',
    html: html,
    icon: progress.status === 'completed' ? 'success' : 'error',
    confirmButtonText: 'OK',
    confirmButtonColor: '#16a34a'
  }).then(() => {
    // Refresh the SK list
    loadSKList();
    // Clear selection
    document.querySelectorAll('.sk-list-row-checkbox:checked').forEach(cb => cb.checked = false);
    updateSkListBulkBar();
  });
}
async function loadSKList() {
  const tableEl = document.getElementById('skGuruTable');
  if (!tableEl) return;

  // Get current filter values
  const search = document.getElementById('skSearchInput')?.value || '';
  const dateFrom = document.getElementById('skFilterDateFrom')?.value || '';
  const dateTo = document.getElementById('skFilterDateTo')?.value || '';
  const page = window.skCurrentPage || 1;
  const limit = window.skPageLimit || 25;
  const sortBy = window.skSortBy || 'created_at';
  const sortOrder = window.skSortOrder || 'DESC';

  tableEl.innerHTML = '<tr><td colspan="7" class="px-4 py-8 text-center text-gray-500"><i class="fas fa-spinner fa-spin text-xl mb-2"></i><p>Memuat data...</p></td></tr>';

  try {
    const params = new URLSearchParams({
      tenant_id: window.tenantId || '',
      page: page.toString(),
      limit: limit.toString(),
      sort_by: sortBy,
      sort_order: sortOrder
    });
    if (search) params.append('q', search);
    if (dateFrom) params.append('date_from', dateFrom);
    if (dateTo) params.append('date_to', dateTo);

    const res = await fetch('/api/sk-guru/list?' + params.toString(), {
      headers: skGuruAuthHdr()
    });
    const data = await res.json();

    if (!data.success) {
      tableEl.innerHTML = '<tr><td colspan="7" class="px-4 py-8 text-center text-red-500">Gagal memuat: ' + (data.message || 'Unknown error') + '</td></tr>';
      return;
    }

    if (!data.data || data.data.length === 0) {
      tableEl.innerHTML = '<tr><td colspan="7" class="px-4 py-8 text-center text-gray-500">Belum ada SK Guru</td></tr>';
      renderSKPagination(null);
      return;
    }

    tableEl.innerHTML = data.data.map(sk => `
      <tr class="hover:bg-gray-50">
        <td class="px-4 py-3 text-sm font-medium text-gray-900">${sk.no_surat || '-'}</td>
        <td class="px-4 py-3 text-sm text-gray-900">${sk.teacher_name || '-'}</td>
        <td class="px-4 py-3 text-sm text-gray-600 max-w-xs truncate block">${sk.tentang || '-'}</td>
        <td class="px-4 py-3 text-sm text-gray-600 font-mono text-xs">${sk.niy || '-'}</td>
        <td class="px-4 py-3 text-sm text-gray-600">${sk.tmt || '-'}</td>
        <td class="px-4 py-3 text-sm text-gray-600">${sk.created_at ? new Date(sk.created_at).toLocaleDateString('id-ID') : '-'}</td>
        <td class="px-4 py-3 text-sm">
          <button onclick="viewSK(${sk.id})" class="px-3 py-1 bg-purple-600 text-white rounded text-xs hover:bg-purple-700"><i class="fas fa-eye mr-1"></i>Lihat</button>
          <button onclick="downloadSK(${sk.id})" class="px-3 py-1 bg-blue-600 text-white rounded text-xs hover:bg-blue-700 ml-1"><i class="fas fa-download mr-1"></i>PDF</button>
        </td>
      </tr>
    `).join('');

    renderSKPagination(data.pagination);
  } catch (err) {
    console.error('Load SK list error:', err);
    tableEl.innerHTML = '<tr><td colspan="7" class="px-4 py-8 text-center text-red-500">Gagal memuat data</td></tr>';
  }
}

function renderSKPagination(pagination) {
  const container = document.getElementById('skPagination');
  if (!container) return;

  if (!pagination || pagination.totalPages <= 1) {
    container.innerHTML = '';
    return;
  }

  const { page, totalPages, total, limit } = pagination;
  let html = '<div class="flex items-center justify-between">';
  
  // Info
  const start = (page - 1) * limit + 1;
  const end = Math.min(page * limit, total);
  html += `<div class="text-sm text-gray-700">Menampilkan ${start}-${end} dari ${total} data</div>`;
  
  // Pagination controls
  html += '<div class="flex items-center space-x-2">';
  html += `<select id="skPageLimitSelect" onchange="changeSKPageLimit(this.value)" class="px-2 py-1 border border-gray-300 rounded text-sm">`;
  [25, 50, 100].forEach(l => {
    html += `<option value="${l}" ${l === limit ? 'selected' : ''}>${l} per halaman</option>`;
  });
  html += '</select>';
  
  html += `<button id="skPrevPageBtn" onclick="changeSKPage(${page - 1})" class="px-3 py-1.5 text-sm font-medium text-gray-500 bg-white border border-gray-300 rounded-md hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed" ${page <= 1 ? 'disabled' : ''}><i class="fas fa-chevron-left mr-1"></i>Sebelumnya</button>`;
  
  // Page numbers
  let startPage = Math.max(1, page - 2);
  let endPage = Math.min(totalPages, page + 2);
  if (endPage - startPage < 4) {
    if (startPage === 1) endPage = Math.min(5, totalPages);
    else if (endPage === totalPages) startPage = Math.max(1, totalPages - 4);
  }
  
  html += '<div class="flex items-center space-x-1">';
  for (let p = startPage; p <= endPage; p++) {
    html += `<button onclick="changeSKPage(${p})" class="w-8 h-8 rounded-md text-sm font-medium ${p === page ? 'bg-purple-600 text-white' : 'text-gray-500 bg-white border border-gray-300 hover:bg-gray-50'}">${p}</button>`;
  }
  html += '</div>';
  
  html += `<button id="skNextPageBtn" onclick="changeSKPage(${page + 1})" class="px-3 py-1.5 text-sm font-medium text-gray-500 bg-white border border-gray-300 rounded-md hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed" ${page >= totalPages ? 'disabled' : ''}>Selanjutnya<i class="fas fa-chevron-right ml-1"></i></button>`;
  
  html += '</div></div>';
  container.innerHTML = html;
}

window.changeSKPage = function(page) {
  window.skCurrentPage = page;
  loadSKList();
};

window.changeSKPageLimit = function(limit) {
  window.skPageLimit = parseInt(limit);
  window.skCurrentPage = 1;
  loadSKList();
};

window.changeSKSort = function(sortBy) {
  if (window.skSortBy === sortBy) {
    window.skSortOrder = window.skSortOrder === 'ASC' ? 'DESC' : 'ASC';
  } else {
    window.skSortBy = sortBy;
    window.skSortOrder = 'DESC';
  }
  loadSKList();
};

// Search debounce
let skSearchTimeout = null;
window.handleSKSearch = function(event) {
  clearTimeout(skSearchTimeout);
  skSearchTimeout = setTimeout(() => {
    window.skCurrentPage = 1;
    loadSKList();
  }, 300);
};

window.clearSKFilters = function() {
  document.getElementById('skSearchInput').value = '';
  document.getElementById('skFilterDateFrom').value = '';
  document.getElementById('skFilterDateTo').value = '';
  window.skCurrentPage = 1;
  loadSKList();
};

function viewSK(skId) {
  // Auth is Bearer-token only (no cookies), so fetch the PDF with the token
  // and open it in a new tab via a blob URL instead of a plain window.open.
  const token = window.authToken || localStorage.getItem('token') || '';
  if (!token) {
    showToast('Session habagal, silakan login ulang', 'error');
    return;
  }
  const url = '/api/sk-guru/file/' + skId + '?view=1';
  fetch(url, { headers: { 'Authorization': 'Bearer ' + token } })
    .then(res => {
      if (!res.ok) {
        return res.json().catch(() => ({})).then(d => {
          throw new Error(d.message || ('Gagal membuka SK (HTTP ' + res.status + ')'));
        });
      }
      return res.blob();
    })
    .then(blob => {
      const blobUrl = window.URL.createObjectURL(blob);
      const win = window.open(blobUrl, '_blank');
      if (!win) {
        // popup blocked — fall back to inline download
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = 'SK_Guru_' + skId + '.pdf';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      }
      setTimeout(() => window.URL.revokeObjectURL(blobUrl), 60000);
    })
    .catch(e => {
      console.error('[VIEW SK]', e);
      showToast(e.message || 'Gagal membuka SK', 'error');
    });
}

function downloadSK(skId) {
  window.location.href = '/api/sk-guru/file/' + skId + '?format=pdf';
}
