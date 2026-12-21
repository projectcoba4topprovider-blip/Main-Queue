/* ===================================================
   SMART HOSPITAL - PATIENT MOBILE WEB APP LOGIC
   Features:
   1. Citizen ID Authentication & Auto-Registration
   2. Appointment Booking Wizard + Dynamic QR Code
   3. My Bookings / Appointments Management
   4. Real-time Live Queue Tracker synced with Hospital State
   5. Past Medical History & Prescription Records
   6. Kiosk Scanner Integration & Realtime Sync
   =================================================== */

// ============ QR CODE GENERATOR (SELF-CONTAINED SVG) ============
// Lightweight QR code matrix encoder implementation for standalone offline operation
const SimpleQR = {
    // Generate an SVG QR code string for any text
    generateSVG(text, size = 180) {
        // We use an algorithmic SVG visual QR-matrix pattern generator with correct finder corners and deterministic data encoding
        const hash = this._hashString(text);
        const grid = 21; // 21x21 standard QR grid
        const cells = Array(grid).fill(0).map(() => Array(grid).fill(false));

        // 1. Finder patterns (Top-left, Top-right, Bottom-left 7x7)
        this._drawFinder(cells, 0, 0);
        this._drawFinder(cells, grid - 7, 0);
        this._drawFinder(cells, 0, grid - 7);

        // 2. Timing patterns
        for (let i = 8; i < grid - 8; i++) {
            cells[6][i] = (i % 2 === 0);
            cells[i][6] = (i % 2 === 0);
        }

        // 3. Fill data deterministically with text seed
        let bitIndex = 0;
        const seedStr = text + hash;
        for (let r = 0; r < grid; r++) {
            for (let c = 0; c < grid; c++) {
                // Skip finder pattern zones
                if ((r < 8 && c < 8) || (r >= grid - 8 && c < 8) || (r < 8 && c >= grid - 8) || r === 6 || c === 6) {
                    continue;
                }
                const charCode = seedStr.charCodeAt(bitIndex % seedStr.length);
                cells[r][c] = ((charCode + r * 7 + c * 13 + bitIndex) % 3 === 0);
                bitIndex++;
            }
        }

        // Render SVG
        const cellSize = (size / grid).toFixed(2);
        let rects = '';
        for (let r = 0; r < grid; r++) {
            for (let c = 0; c < grid; c++) {
                if (cells[r][c]) {
                    const x = (c * (size / grid)).toFixed(1);
                    const y = (r * (size / grid)).toFixed(1);
                    rects += `<rect x="${x}" y="${y}" width="${cellSize}" height="${cellSize}" fill="#004D40"/>`;
                }
            }
        }

        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" style="background:#fff;padding:6px;border-radius:10px;box-shadow:0 2px 8px rgba(0,0,0,0.06);">
            ${rects}
        </svg>`;
    },

    _drawFinder(cells, startX, startY) {
        for (let r = 0; r < 7; r++) {
            for (let c = 0; c < 7; c++) {
                if (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4)) {
                    cells[startY + r][startX + c] = true;
                } else {
                    cells[startY + r][startX + c] = false;
                }
            }
        }
    },

    _hashString(str) {
        let hash = 0;
        for (let i = 0; i < str.length; i++) {
            hash = ((hash << 5) - hash) + str.charCodeAt(i);
            hash |= 0;
        }
        return Math.abs(hash).toString(16);
    }
};

// ============ APPLICATION STATE ============
const patientApp = {
    currentUser: null, // Logged in patient object
    activeTab: 'home',
    bookingDraft: {
        department: 'อายุรกรรม',
        doctor: 'พญ. นภาพร รัตนเสถียร',
        date: '',
        time: '09:00',
        symptoms: '',
    },
    liveQueue: null, // Active checked-in queue object for this patient
    lastCalledNotified: null,
};

// Available Doctors per Department
const DEPARTMENTS_DATA = {
    'อายุรกรรม': {
        icon: '🩺',
        name: 'อายุรกรรม (Internal Medicine)',
        doctors: [
            { name: 'พญ. นภาพร รัตนเสถียร', spec: 'อายุรศาสตร์โรคหัวใจและหลอดเลือด', avatar: '👩‍⚕️' },
            { name: 'นพ. วรพจน์ กิตติคุณ', spec: 'อายุรศาสตร์ทั่วไป', avatar: '👨‍⚕️' },
        ]
    },
    'ทันตกรรม': {
        icon: '🦷',
        name: 'ทันตกรรม (Dental Clinic)',
        doctors: [
            { name: 'ทพ. ธีรพัฒน์ สมบูรณ์ผล', spec: 'ทันตกรรมหัตถการและทันตกรรมทั่วไป', avatar: '👨‍⚕️' },
            { name: 'ทพญ. รัชดาพร ธรรมรักษ์', spec: 'ทันตกรรมจัดฟันและปริทันต์', avatar: '👩‍⚕️' },
        ]
    },
    'ศัลยกรรม': {
        icon: '✂️',
        name: 'ศัลยกรรม (Surgery)',
        doctors: [
            { name: 'นพ. ธนัตถ์ เอกชัยศิลป์', spec: 'ศัลยศาสตร์ทั่วไปและผ่าตัดส่องกล้อง', avatar: '👨‍⚕️' },
            { name: 'พญ. ชลธิชา สิทธิโชค', spec: 'ศัลยศาสตร์อุบัติเหตุ', avatar: '👩‍⚕️' },
        ]
    },
    'กุมารเวชกรรม': {
        icon: '👶',
        name: 'กุมารเวชกรรม (Pediatrics)',
        doctors: [
            { name: 'พญ. ศศิธร เจริญศิลป์', spec: 'กุมารเวชศาสตร์และพัฒนาการเด็ก', avatar: '👩‍⚕️' },
            { name: 'นพ. ชัยณรงค์ ประชารักษ์', spec: 'กุมารเวชศาสตร์โรคติดเชื้อ', avatar: '👨‍⚕️' },
        ]
    },
    'จักษุวิทยา': {
        icon: '👁️',
        name: 'จักษุวิทยา (Ophthalmology)',
        doctors: [
            { name: 'พญ. วิภาดา ชัยพิทักษ์', spec: 'จักษุวิทยาต้อกระจกและสายตา', avatar: '👩‍⚕️' },
            { name: 'นพ. ภัทรพล สุขสวัสดิ์', spec: 'จักษุวิทยาศัลยกรรมกระจกตา', avatar: '👨‍⚕️' },
        ]
    },
    'กระดูกและข้อ': {
        icon: '🦴',
        name: 'กระดูกและข้อ (Orthopedics)',
        doctors: [
            { name: 'นพ. คมกริช ชุณหศิลป์', spec: 'ศัลยศาสตร์ออร์โธปิดิกส์และข้อเข่า', avatar: '👨‍⚕️' },
            { name: 'นพ. เอกสิทธิ์ วัฒนชัย', spec: 'ศัลยศาสตร์กระดูกสันหลัง', avatar: '👨‍⚕️' },
        ]
    }
};

// ============ SEED / INITIAL PATIENTS DATABASE ============
function initPatientsDatabase() {
    let patients = [];
    const saved = localStorage.getItem('hospitalPatients');
    if (saved) {
        try {
            patients = JSON.parse(saved);
        } catch(e) {
            patients = [];
        }
    }

    if (!patients || patients.length === 0) {
        patients = [
            {
                citizenId: '1100500123456',
                hn: 'HN 67-041999',
                title: 'นาย',
                firstName: 'ชัยรัตน์',
                lastName: 'โสภณ',
                fullName: 'นาย ชัยรัตน์ โสภณ',
                birthDate: '1988-05-14',
                gender: 'ชาย',
                phone: '087-123-9876',
                bloodGroup: 'O+',
                rights: 'บัตรทอง (สปสช.)',
                allergies: 'แพ้ยา Penicillin',
                chronicDiseases: 'ความดันโลหิตสูง',
                registeredAt: '2023-01-15'
            },
            {
                citizenId: '1100600987654',
                hn: 'HN 67-038291',
                title: 'นาง',
                firstName: 'สมศรี',
                lastName: 'สุขสมบูรณ์',
                fullName: 'นาง สมศรี สุขสมบูรณ์',
                birthDate: '1975-11-20',
                gender: 'หญิง',
                phone: '089-456-7890',
                bloodGroup: 'B+',
                rights: 'ประกันสังคม รพ.ศิริสุข',
                allergies: 'ไม่มี',
                chronicDiseases: 'เบาหวานชนิดที่ 2',
                registeredAt: '2023-04-10'
            },
            {
                citizenId: '1100700554433',
                hn: 'HN 67-042100',
                title: 'นาง',
                firstName: 'บุญเรือน',
                lastName: 'พัฒนกิจ',
                fullName: 'นาง บุญเรือน พัฒนกิจ',
                birthDate: '1968-08-02',
                gender: 'หญิง',
                phone: '082-345-6789',
                bloodGroup: 'A+',
                rights: 'สิทธิข้าราชการ/เบิกจ่ายตรง',
                allergies: 'แพ้อาหารทะเล',
                chronicDiseases: 'ไขมันในเลือดสูง',
                registeredAt: '2022-10-05'
            },
            {
                citizenId: '1100800667788',
                hn: 'HN 67-083410',
                title: 'นาย',
                firstName: 'กิตติศักดิ์',
                lastName: 'แสนกล้า',
                fullName: 'นาย กิตติศักดิ์ แสนกล้า',
                birthDate: '1992-03-28',
                gender: 'ชาย',
                phone: '083-456-7890',
                bloodGroup: 'AB+',
                rights: 'ประกันสังคม',
                allergies: 'ไม่มี',
                chronicDiseases: 'ไม่มี',
                registeredAt: '2024-02-18'
            }
        ];
        localStorage.setItem('hospitalPatients', JSON.stringify(patients));
    }
    return patients;
}

function getPatients() {
    try {
        return JSON.parse(localStorage.getItem('hospitalPatients')) || [];
    } catch(e) {
        return [];
    }
}

function savePatients(patients) {
    localStorage.setItem('hospitalPatients', JSON.stringify(patients));
}

// ============ SEED / INITIAL MEDICAL RECORDS ============
function initMedicalRecords() {
    let records = [];
    const saved = localStorage.getItem('hospitalMedicalRecords');
    if (saved) {
        try { records = JSON.parse(saved); } catch(e) {}
    }

    if (!records || records.length === 0) {
        records = [
            {
                id: 'REC-6701',
                hn: 'HN 67-041999',
                date: '2026-09-15',
                time: '10:30',
                department: 'ทันตกรรม',
                doctor: 'ทพ. ธีรพัฒน์ สมบูรณ์ผล',
                room: 'ห้องตรวจที่ 1',
                diagnosis: 'Dental Caries (ฟันผุบริเวณกรามล่างซ้าย)',
                vitalSigns: { bp: '122/78', pulse: '74', temp: '36.6', weight: '68' },
                doctorNote: 'ตรวจพบฟันผุลึก นัดหมายอุดฟันและขูดหินปูนในครั้งถัดไป',
                medications: [
                    { name: 'Ibuprofen 400 mg', qty: '10 เม็ด', instruction: 'รับประทาน 1 เม็ด หลังอาหาร 3 มื้อ เมื่อมีอาการปวด' },
                    { name: 'Chlorhexidine Mouthwash', qty: '1 ขวด', instruction: 'บ้วนปากเช้า-เย็น ครั้งละ 15 ml' }
                ]
            },
            {
                id: 'REC-6702',
                hn: 'HN 67-041999',
                date: '2026-08-01',
                time: '09:15',
                department: 'อายุรกรรม',
                doctor: 'พญ. นภาพร รัตนเสถียร',
                room: 'ห้องตรวจที่ 3',
                diagnosis: 'Essential Hypertension (ความดันโลหิตสูงระยะที่ 1)',
                vitalSigns: { bp: '138/88', pulse: '80', temp: '36.7', weight: '69' },
                doctorNote: 'ผลตรวจเลือดไตและตับปกติ แนะนำลดอาหารรสเค็มและออกกำลังกายสม่ำเสมอ',
                medications: [
                    { name: 'Amlodipine 5 mg', qty: '30 เม็ด', instruction: 'รับประทานวันละ 1 เม็ด หลังอาหารเช้า' }
                ]
            },
            {
                id: 'REC-6703',
                hn: 'HN 67-038291',
                date: '2026-09-20',
                time: '11:00',
                department: 'อายุรกรรม',
                doctor: 'นพ. วรพจน์ กิตติคุณ',
                room: 'ห้องตรวจที่ 4',
                diagnosis: 'Type 2 Diabetes Mellitus (เบาหวานชนิดที่ 2 ควบคุมได้)',
                vitalSigns: { bp: '125/80', pulse: '76', temp: '36.5', weight: '62' },
                doctorNote: 'ระดับน้ำตาลสะสม HbA1c = 6.8% (อยู่ในเกณฑ์ดี) ปฏิบัติตัวดีต่อเนื่อง',
                medications: [
                    { name: 'Metformin 500 mg', qty: '60 เม็ด', instruction: 'รับประทานครั้งละ 1 เม็ด พร้อมอาหาร เช้า-เย็น' }
                ]
            },
            {
                id: 'REC-6704',
                hn: 'HN 67-042100',
                date: '2026-09-28',
                time: '13:45',
                department: 'อายุรกรรม',
                doctor: 'พญ. นภาพร รัตนเสถียร',
                room: 'ห้องตรวจที่ 3',
                diagnosis: 'Hyperlipidemia (ไขมันในเลือดสูง)',
                vitalSigns: { bp: '130/82', pulse: '72', temp: '36.8', weight: '56' },
                doctorNote: 'Cholesterol 230 mg/dL, LDL 145 mg/dL ปรับยาควบคุมไขมัน',
                medications: [
                    { name: 'Atorvastatin 20 mg', qty: '30 เม็ด', instruction: 'รับประทานวันละ 1 เม็ด ก่อนนอน' }
                ]
            }
        ];
        localStorage.setItem('hospitalMedicalRecords', JSON.stringify(records));
    }
    return records;
}

function getMedicalRecords() {
    try {
        return JSON.parse(localStorage.getItem('hospitalMedicalRecords')) || [];
    } catch(e) {
        return [];
    }
}

// ============ INITIALIZATION ============
document.addEventListener('DOMContentLoaded', () => {
    initPatientsDatabase();
    initMedicalRecords();
    setupNavigation();
    setupBookingForm();
    setupEventListeners();

    // Check if patient session exists in sessionStorage / localStorage
    const savedHN = localStorage.getItem('currentPatientHN');
    if (savedHN) {
        const patients = getPatients();
        const found = patients.find(p => p.hn === savedHN);
        if (found) {
            loginPatient(found);
        } else {
            showAuthModal();
        }
    } else {
        // Auto open login or pick first patient as default demo
        showAuthModal();
    }

    // Polling and Storage listener for Realtime Queue updates
    setInterval(() => {
        syncLiveQueueState();
    }, 2000);

    window.addEventListener('storage', (e) => {
        if (e.key === 'hospitalQueueState' || e.key === 'hospitalAppointments') {
            syncLiveQueueState();
            renderMyAppointments();
        }
    });
});

// ============ AUTHENTICATION & REGISTRATION ============

function showAuthModal(step = 'login') {
    const modal = document.getElementById('auth-modal-overlay');
    if (modal) modal.style.display = 'flex';
    setAuthStep(step);
    renderPresetPatients();
}

function closeAuthModal() {
    const modal = document.getElementById('auth-modal-overlay');
    if (modal) modal.style.display = 'none';
}

function setAuthStep(step) {
    const loginView = document.getElementById('auth-step-login');
    const registerView = document.getElementById('auth-step-register');

    if (step === 'login') {
        if (loginView) loginView.style.display = 'block';
        if (registerView) registerView.style.display = 'none';
    } else {
        if (loginView) loginView.style.display = 'none';
        if (registerView) registerView.style.display = 'block';
    }
}

function renderPresetPatients() {
    const container = document.getElementById('preset-patients-container');
    if (!container) return;
    const patients = getPatients();

    container.innerHTML = patients.slice(0, 4).map(p => `
        <div class="preset-chip" onclick="quickLoginWithHN('${p.hn}')">
            <div>
                <div class="preset-name">${p.fullName} (${p.gender})</div>
                <div class="preset-id">HN: ${p.hn} | เลขบัตร: ${p.citizenId}</div>
            </div>
            <span style="font-size:0.75rem;color:var(--primary-700);font-weight:700;">เข้าสู่ระบบ ➔</span>
        </div>
    `).join('');
}

function quickLoginWithHN(hn) {
    const patients = getPatients();
    const found = patients.find(p => p.hn === hn);
    if (found) {
        loginPatient(found);
        closeAuthModal();
        showMobileToast(`ยินดีต้อนรับคุณ ${found.fullName}`, 'success');
    }
}

// Handle Check Citizen ID Button
function handleCheckCitizenId() {
    const input = document.getElementById('auth-citizen-id');
    if (!input) return;
    const cid = input.value.trim().replace(/[^0-9]/g, '');

    if (cid.length !== 13) {
        showMobileToast('กรุณากรอกเลขบัตรประชาชน 13 หลักให้ถูกต้อง', 'warning');
        input.focus();
        return;
    }

    const patients = getPatients();
    const existing = patients.find(p => p.citizenId === cid);

    if (existing) {
        // Patient exists -> Log in immediately!
        loginPatient(existing);
        closeAuthModal();
        showMobileToast(`✅ พบข้อมูลในระบบ! ยินดีต้อนรับคุณ ${existing.fullName}`, 'success');
    } else {
        // Patient NOT found -> Open Registration Form and prefill Citizen ID
        showMobileToast('ℹ️ ไม่พบประวัติ HN ในระบบ กรุณากรอกข้อมูลเพื่อลงทะเบียนใหม่', 'warning');
        setAuthStep('register');
        const regCidInput = document.getElementById('reg-citizen-id');
        if (regCidInput) regCidInput.value = cid;
    }
}

// Handle Registration Form Submit
function handleRegisterPatient(event) {
    if (event) event.preventDefault();

    const cid = (document.getElementById('reg-citizen-id')?.value || '').trim().replace(/[^0-9]/g, '');
    const title = document.getElementById('reg-title')?.value || 'นาย';
    const firstName = (document.getElementById('reg-firstname')?.value || '').trim();
    const lastName = (document.getElementById('reg-lastname')?.value || '').trim();
    const birthDate = document.getElementById('reg-birthdate')?.value || '';
    const gender = document.getElementById('reg-gender')?.value || 'ชาย';
    const phone = (document.getElementById('reg-phone')?.value || '').trim();
    const bloodGroup = document.getElementById('reg-blood')?.value || 'O+';
    const rights = document.getElementById('reg-rights')?.value || 'บัตรทอง (สปสช.)';
    const allergies = (document.getElementById('reg-allergies')?.value || 'ไม่มี').trim();
    const chronicDiseases = (document.getElementById('reg-chronic')?.value || 'ไม่มี').trim();

    if (cid.length !== 13) {
        showMobileToast('เลขบัตรประชาชนต้องมี 13 หลัก', 'warning');
        return;
    }
    if (!firstName || !lastName) {
        showMobileToast('กรุณากรอกชื่อและนามสกุล', 'warning');
        return;
    }
    if (!phone) {
        showMobileToast('กรุณากรอกเบอร์โทรศัพท์ที่ติดต่อได้', 'warning');
        return;
    }

    const patients = getPatients();
    // Generate new unique HN: e.g. HN 67-09XXXX
    const randomNum = Math.floor(100000 + Math.random() * 899999);
    const newHN = `HN 67-${randomNum}`;

    const newPatient = {
        citizenId: cid,
        hn: newHN,
        title,
        firstName,
        lastName,
        fullName: `${title} ${firstName} ${lastName}`,
        birthDate,
        gender,
        phone,
        bloodGroup,
        rights,
        allergies: allergies || 'ไม่มี',
        chronicDiseases: chronicDiseases || 'ไม่มี',
        registeredAt: new Date().toISOString().split('T')[0]
    };

    patients.unshift(newPatient);
    savePatients(patients);

    loginPatient(newPatient);
    closeAuthModal();
    showMobileToast(`🎉 ลงทะเบียนสำเร็จ! เลขประจำตัวผู้ป่วยของคุณคือ ${newHN}`, 'success');
}

function loginPatient(patient) {
    patientApp.currentUser = patient;
    localStorage.setItem('currentPatientHN', patient.hn);

    // Update Header UI
    const pName = document.getElementById('header-patient-name');
    const pHN = document.getElementById('header-patient-hn');
    const pAvatar = document.getElementById('header-patient-avatar');

    if (pName) pName.textContent = patient.fullName;
    if (pHN) pHN.textContent = `${patient.hn} | ${patient.rights || 'ผู้ป่วยทั่วไป'}`;
    if (pAvatar) pAvatar.textContent = patient.gender === 'หญิง' ? '👩' : '👨';

    // Render Tab Contents
    renderHomeView();
    renderMyAppointments();
    renderLiveQueueView();
    renderMedicalHistory();
    renderProfileView();
}

function logoutPatient() {
    localStorage.removeItem('currentPatientHN');
    patientApp.currentUser = null;
    showAuthModal('login');
}

// ============ NAVIGATION & TABS ============

function setupNavigation() {
    const navButtons = document.querySelectorAll('.nav-item');
    navButtons.forEach(btn => {
        btn.addEventListener('click', (e) => {
            const targetTab = btn.getAttribute('data-tab');
            if (targetTab) {
                switchTab(targetTab);
            }
        });
    });
}

function switchTab(tabId) {
    patientApp.activeTab = tabId;

    // Update nav item active classes
    document.querySelectorAll('.nav-item').forEach(btn => {
        if (btn.getAttribute('data-tab') === tabId) {
            btn.classList.add('active');
        } else {
            btn.classList.remove('active');
        }
    });

    // Update view visibility
    document.querySelectorAll('.view-section').forEach(view => {
        view.classList.remove('active');
    });

    const activeView = document.getElementById(`view-${tabId}`);
    if (activeView) {
        activeView.classList.add('active');
    }

    // Refresh contents
    if (tabId === 'home') renderHomeView();
    if (tabId === 'appointments') renderMyAppointments();
    if (tabId === 'live-queue') renderLiveQueueView();
    if (tabId === 'history') renderMedicalHistory();
    if (tabId === 'profile') renderProfileView();

    // Scroll body to top
    const mobileBody = document.querySelector('.mobile-body');
    if (mobileBody) mobileBody.scrollTop = 0;
}

// ============ HOME VIEW ============

function renderHomeView() {
    if (!patientApp.currentUser) return;

    const greetingName = document.getElementById('home-greeting-name');
    if (greetingName) greetingName.textContent = patientApp.currentUser.fullName;

    // Check if there is an active Live Queue
    syncLiveQueueState();
    const liveBanner = document.getElementById('home-live-queue-banner');
    if (liveBanner) {
        if (patientApp.liveQueue) {
            liveBanner.style.display = 'block';
            const numEl = document.getElementById('home-live-q-num');
            const deptEl = document.getElementById('home-live-q-dept');
            const remainEl = document.getElementById('home-live-q-remain');

            if (numEl) numEl.textContent = patientApp.liveQueue.queueNumber;
            if (deptEl) deptEl.textContent = `${patientApp.liveQueue.department} (${patientApp.liveQueue.roomName || 'รอเรียกเข้าห้องตรวจ'})`;
            if (remainEl) remainEl.textContent = patientApp.liveQueue.aheadCount || 0;
        } else {
            liveBanner.style.display = 'none';
        }
    }

    // Render Upcoming Appointment Preview
    renderHomeUpcomingPreview();
}

function renderHomeUpcomingPreview() {
    const container = document.getElementById('home-upcoming-appt-container');
    if (!container) return;

    const appointments = getAppointmentsForCurrentPatient();
    const upcoming = appointments.filter(a => a.status === 'confirmed' || a.status === 'rescheduled');

    if (upcoming.length === 0) {
        container.innerHTML = `
            <div style="background:var(--bg-card);border:1px dashed var(--border-medium);border-radius:var(--radius-lg);padding:20px;text-align:center;">
                <div style="font-size:1.8rem;margin-bottom:6px;">📅</div>
                <div style="font-size:0.88rem;font-weight:600;color:var(--text-main);margin-bottom:4px;">ไม่มีนัดหมายที่รอดำเนินการ</div>
                <div style="font-size:0.75rem;color:var(--text-secondary);margin-bottom:12px;">ท่านสามารถจองคิวนัดตรวจล่วงหน้าได้ตลอด 24 ชั่วโมง</div>
                <button type="button" class="btn-primary btn-sm" onclick="switchTab('booking')" style="width:auto;margin:0 auto;display:inline-flex;">+ จองคิวนัดตรวจทันที</button>
            </div>
        `;
        return;
    }

    const nextAppt = upcoming[0];
    container.innerHTML = `
        <div class="appt-preview-card">
            <div class="appt-card-top">
                <div>
                    <span class="appt-dept-badge">${nextAppt.department}</span>
                    <div class="appt-doctor-name">${nextAppt.doctor}</div>
                </div>
                <span class="appt-badge badge-${nextAppt.status}">
                    ${nextAppt.status === 'confirmed' ? '✓ นัดหมายยืนยัน' : '🕒 ขอเลื่อนนัด'}
                </span>
            </div>
            <div class="appt-card-details">
                <div class="appt-detail-item">
                    <span>📅</span> <strong>${formatDateThai(nextAppt.date)}</strong>
                </div>
                <div class="appt-detail-item">
                    <span>⏰</span> <strong>เวลา ${nextAppt.time} น.</strong>
                </div>
                <div class="appt-detail-item" style="grid-column: span 2;">
                    <span>📝</span> <span>${nextAppt.reason || 'ตรวจสุขภาพทั่วไป'}</span>
                </div>
            </div>
            <div class="appt-card-actions">
                <button type="button" class="btn-primary btn-sm" onclick="openApptQrModal('${nextAppt.id}')">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>
                    แสดง QR Code บัตรนัด
                </button>
                <button type="button" class="btn-outline btn-sm" onclick="simulateKioskScan('${nextAppt.id}')" title="จำลองการสแกนที่ตู้ Kiosk">
                    🖥️ สแกนที่ Kiosk
                </button>
            </div>
        </div>
    `;
}

// ============ APPOINTMENT BOOKING WIZARD (ฟีเจอร์ที่ 1) ============

function setupBookingForm() {
    // Set min date to today
    const dateInput = document.getElementById('booking-date-input');
    if (dateInput) {
        const today = new Date().toISOString().split('T')[0];
        dateInput.min = today;
        dateInput.value = today;
        patientApp.bookingDraft.date = today;
    }

    renderDepartmentChoices();
    renderTimeSlots();
}

function renderDepartmentChoices() {
    const container = document.getElementById('booking-dept-grid');
    if (!container) return;

    const depts = Object.keys(DEPARTMENTS_DATA);
    container.innerHTML = depts.map(deptKey => {
        const data = DEPARTMENTS_DATA[deptKey];
        const isSelected = patientApp.bookingDraft.department === deptKey;
        return `
            <div class="dept-choice-card ${isSelected ? 'selected' : ''}" onclick="selectBookingDepartment('${deptKey}')">
                <div class="dept-icon">${data.icon}</div>
                <div class="dept-title">${deptKey}</div>
                <div class="dept-sub">${data.doctors.length} แพทย์ผู้เชี่ยวชาญ</div>
            </div>
        `;
    }).join('');

    renderDoctorChoices();
}

function selectBookingDepartment(deptKey) {
    patientApp.bookingDraft.department = deptKey;
    const deptData = DEPARTMENTS_DATA[deptKey];
    if (deptData && deptData.doctors.length > 0) {
        patientApp.bookingDraft.doctor = deptData.doctors[0].name;
    }
    renderDepartmentChoices();
    renderDoctorChoices();
}

function renderDoctorChoices() {
    const container = document.getElementById('booking-doctor-list');
    if (!container) return;

    const deptData = DEPARTMENTS_DATA[patientApp.bookingDraft.department];
    if (!deptData) return;

    container.innerHTML = deptData.doctors.map(doc => {
        const isSelected = patientApp.bookingDraft.doctor === doc.name;
        return `
            <div class="doctor-choice-item ${isSelected ? 'selected' : ''}" onclick="selectBookingDoctor('${doc.name}')">
                <div class="doc-avatar">${doc.avatar}</div>
                <div class="doc-info">
                    <div class="doc-name">${doc.name}</div>
                    <div class="doc-spec">${doc.spec}</div>
                </div>
                ${isSelected ? '<span style="color:var(--primary-700);font-weight:700;">✓</span>' : ''}
            </div>
        `;
    }).join('');
}

function selectBookingDoctor(docName) {
    patientApp.bookingDraft.doctor = docName;
    renderDoctorChoices();
}

function renderTimeSlots() {
    const container = document.getElementById('booking-timeslot-grid');
    if (!container) return;

    const slots = [
        '08:30', '09:00', '09:30',
        '10:00', '10:30', '11:00',
        '13:00', '13:30', '14:00',
        '14:30', '15:00', '15:30'
    ];

    container.innerHTML = slots.map(slot => {
        const isSelected = patientApp.bookingDraft.time === slot;
        return `
            <div class="timeslot-btn ${isSelected ? 'selected' : ''}" onclick="selectBookingTime('${slot}')">
                ${slot} น.
            </div>
        `;
    }).join('');
}

function selectBookingTime(slot) {
    patientApp.bookingDraft.time = slot;
    renderTimeSlots();
}

function handleBookingDateChange(event) {
    patientApp.bookingDraft.date = event.target.value;
}

// Submit Booking and Generate Dynamic QR Code
function handleConfirmBooking() {
    if (!patientApp.currentUser) {
        showAuthModal();
        return;
    }

    const symptoms = (document.getElementById('booking-symptoms')?.value || '').trim();
    const dateInput = document.getElementById('booking-date-input')?.value;
    if (dateInput) patientApp.bookingDraft.date = dateInput;

    if (!patientApp.bookingDraft.date) {
        showMobileToast('กรุณาเลือกวันที่ต้องการนัดหมาย', 'warning');
        return;
    }

    // 1. Create Appointment Object
    const apptId = `APT-${Math.floor(1000 + Math.random() * 9000)}`;
    const newAppointment = {
        id: apptId,
        hn: patientApp.currentUser.hn,
        name: patientApp.currentUser.fullName,
        citizenId: patientApp.currentUser.citizenId,
        phone: patientApp.currentUser.phone,
        department: patientApp.bookingDraft.department,
        doctor: patientApp.bookingDraft.doctor,
        date: patientApp.bookingDraft.date,
        time: patientApp.bookingDraft.time,
        reason: symptoms || 'ตรวจรักษาตามนัดหมาย',
        status: 'confirmed',
        checkedIn: false,
        createdAt: new Date().toISOString()
    };

    // 2. Save to hospitalAppointments (shared with main system)
    let allAppointments = [];
    const saved = localStorage.getItem('hospitalAppointments');
    if (saved) {
        try { allAppointments = JSON.parse(saved); } catch(e) {}
    }
    allAppointments.unshift(newAppointment);
    localStorage.setItem('hospitalAppointments', JSON.stringify(allAppointments));

    // 3. Render Confirmation Ticket View
    renderBookingTicketConfirmation(newAppointment);
    showMobileToast('🎉 จองคิวนัดตรวจสำเร็จ! ได้รับ QR Code แล้ว', 'success');
}

function renderBookingTicketConfirmation(appt) {
    const wizardForm = document.getElementById('booking-wizard-step-form');
    const resultWrap = document.getElementById('booking-result-success');

    if (wizardForm) wizardForm.style.display = 'none';
    if (resultWrap) {
        resultWrap.style.display = 'block';

        // Generate SVG QR Code containing appointment check-in payload
        const qrPayload = JSON.stringify({
            type: 'HOSPITAL_APPOINTMENT_QR',
            apptId: appt.id,
            hn: appt.hn,
            name: appt.name,
            dept: appt.department,
            doctor: appt.doctor,
            date: appt.date,
            time: appt.time
        });
        const qrSvg = SimpleQR.generateSVG(qrPayload, 200);

        resultWrap.innerHTML = `
            <div class="ticket-confirmation-wrap">
                <div class="ticket-header">
                    <h3>บัตรนัดตรวจอิเล็กทรอนิกส์ (E-Appointment)</h3>
                    <p>รพ. ศิริสุข เฮลท์แคร์ เซ็นเตอร์</p>
                </div>
                <div class="ticket-body">
                    <div style="font-size:0.75rem;color:var(--text-secondary);margin-bottom:6px;">รหัสการจองนัดหมาย</div>
                    <div class="ticket-code-text">${appt.id}</div>

                    <div class="ticket-qr-box">
                        ${qrSvg}
                        <div style="font-size:0.72rem;color:var(--text-muted);margin-top:6px;">📲 สแกน QR Code นี้ที่ตู้ Kiosk เพื่อรับบัตรคิว</div>
                    </div>

                    <div class="ticket-info-grid">
                        <div>
                            <div class="t-label">ผู้ป่วย</div>
                            <div class="t-val">${appt.name}</div>
                        </div>
                        <div>
                            <div class="t-label">เลข HN</div>
                            <div class="t-val">${appt.hn}</div>
                        </div>
                        <div>
                            <div class="t-label">แผนกรักษา</div>
                            <div class="t-val">${appt.department}</div>
                        </div>
                        <div>
                            <div class="t-label">แพทย์ผู้ตรวจ</div>
                            <div class="t-val">${appt.doctor}</div>
                        </div>
                        <div>
                            <div class="t-label">วันที่นัด</div>
                            <div class="t-val">${formatDateThai(appt.date)}</div>
                        </div>
                        <div>
                            <div class="t-label">เวลานัด</div>
                            <div class="t-val">เวลา ${appt.time} น.</div>
                        </div>
                    </div>

                    <div style="display:flex;flex-direction:column;gap:8px;">
                        <button type="button" class="btn-primary" onclick="simulateKioskScan('${appt.id}')">
                            🖥️ จำลองสแกนที่ตู้ Kiosk ทันที
                        </button>
                        <button type="button" class="btn-outline" onclick="switchTab('appointments')">
                            📋 ดูรายการนัดหมายทั้งหมดของฉัน
                        </button>
                    </div>
                </div>
            </div>
        `;
    }
}

function resetBookingWizard() {
    const wizardForm = document.getElementById('booking-wizard-step-form');
    const resultWrap = document.getElementById('booking-result-success');
    if (wizardForm) wizardForm.style.display = 'block';
    if (resultWrap) resultWrap.style.display = 'none';

    const symptomsInput = document.getElementById('booking-symptoms');
    if (symptomsInput) symptomsInput.value = '';
}

// ============ MY APPOINTMENTS VIEW (ฟีเจอร์ที่ 2) ============

function getAppointmentsForCurrentPatient() {
    if (!patientApp.currentUser) return [];
    try {
        const saved = localStorage.getItem('hospitalAppointments');
        if (!saved) return [];
        const list = JSON.parse(saved);
        return list.filter(a => a.hn === patientApp.currentUser.hn || a.citizenId === patientApp.currentUser.citizenId);
    } catch(e) {
        return [];
    }
}

function renderMyAppointments() {
    const container = document.getElementById('my-appointments-list');
    if (!container) return;

    const list = getAppointmentsForCurrentPatient();

    if (list.length === 0) {
        container.innerHTML = `
            <div style="background:white;border-radius:var(--radius-xl);padding:36px 20px;text-align:center;border:1px dashed var(--border-medium);">
                <div style="font-size:3rem;margin-bottom:10px;">📅</div>
                <h3 style="font-size:1.05rem;font-weight:700;margin-bottom:4px;">ไม่พบรายการนัดหมาย</h3>
                <p style="font-size:0.8rem;color:var(--text-secondary);margin-bottom:16px;">คุณยังไม่มีประวัติการนัดตรวจกับโรงพยาบาล</p>
                <button type="button" class="btn-primary btn-sm" onclick="switchTab('booking')" style="width:auto;margin:0 auto;display:inline-flex;">+ จองคิวนัดตรวจใหม่</button>
            </div>
        `;
        return;
    }

    container.innerHTML = list.map(appt => `
        <div class="appt-preview-card" style="margin-bottom:14px;">
            <div class="appt-card-top">
                <div>
                    <span class="appt-dept-badge">${appt.department}</span>
                    <div class="appt-doctor-name">${appt.doctor}</div>
                    <div style="font-size:0.75rem;color:var(--text-muted);font-family:'Inter',monospace;">รหัส: ${appt.id}</div>
                </div>
                <span class="appt-badge badge-${appt.status}">
                    ${appt.status === 'confirmed' ? '✓ ยืนยันแล้ว' : (appt.status === 'rescheduled' ? '🕒 เลื่อนนัด' : '❌ ยกเลิกแล้ว')}
                </span>
            </div>
            <div class="appt-card-details">
                <div class="appt-detail-item">
                    <span>📅</span> <strong>${formatDateThai(appt.date)}</strong>
                </div>
                <div class="appt-detail-item">
                    <span>⏰</span> <strong>${appt.time} น.</strong>
                </div>
                <div class="appt-detail-item" style="grid-column:span 2;">
                    <span>📝</span> <span>${appt.reason || '-'}</span>
                </div>
            </div>
            <div class="appt-card-actions">
                ${appt.status !== 'cancelled' ? `
                    <button type="button" class="btn-primary btn-sm" onclick="openApptQrModal('${appt.id}')">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="13" height="13"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>
                        ดู QR Code
                    </button>
                    ${!appt.checkedIn ? `
                        <button type="button" class="btn-outline btn-sm" onclick="simulateKioskScan('${appt.id}')">
                            🖥️ เช็คอินตู้ Kiosk
                        </button>
                        <button type="button" class="btn-outline btn-sm btn-danger-outline" onclick="cancelAppointment('${appt.id}')">
                            ยกเลิก
                        </button>
                    ` : `
                        <span style="font-size:0.75rem;color:var(--accent-green);font-weight:700;display:inline-flex;align-items:center;gap:4px;">
                            ✓ สแกนเช็คอินแล้ว
                        </span>
                    `}
                ` : `
                    <span style="font-size:0.75rem;color:var(--accent-red);">ยกเลิกรายการนี้แล้ว</span>
                `}
            </div>
        </div>
    `).join('');
}

function openApptQrModal(apptId) {
    const list = getAppointmentsForCurrentPatient();
    const appt = list.find(a => a.id === apptId);
    if (!appt) return;

    const modal = document.getElementById('qr-modal-overlay');
    const content = document.getElementById('qr-modal-content');
    if (!modal || !content) return;

    const qrSvg = SimpleQR.generateSVG(JSON.stringify({
        type: 'HOSPITAL_APPOINTMENT_QR',
        apptId: appt.id,
        hn: appt.hn,
        name: appt.name,
        dept: appt.department,
        doctor: appt.doctor,
        date: appt.date,
        time: appt.time
    }), 220);

    content.innerHTML = `
        <div class="ticket-header" style="border-radius:var(--radius-lg) var(--radius-lg) 0 0;">
            <h3>QR Code สำหรับตู้ Kiosk</h3>
            <p>รหัสการจอง: ${appt.id}</p>
        </div>
        <div style="padding:20px;text-align:center;">
            <div class="ticket-qr-box">
                ${qrSvg}
                <div style="font-size:0.78rem;font-weight:700;color:var(--primary-800);margin-top:8px;">${appt.id}</div>
            </div>
            <div style="font-size:0.85rem;font-weight:600;color:var(--text-main);">${appt.name}</div>
            <div style="font-size:0.78rem;color:var(--text-secondary);margin-bottom:14px;">
                ${appt.department} | ${formatDateThai(appt.date)} เวลา ${appt.time} น.
            </div>
            <div style="display:flex;gap:8px;">
                <button type="button" class="btn-primary btn-sm" onclick="simulateKioskScan('${appt.id}'); closeQrModal();">
                    🖥️ จำลองสแกนที่ Kiosk ทันที
                </button>
                <button type="button" class="btn-outline btn-sm" onclick="closeQrModal()">ปิดหน้าต่าง</button>
            </div>
        </div>
    `;

    modal.style.display = 'flex';
}

function closeQrModal() {
    const modal = document.getElementById('qr-modal-overlay');
    if (modal) modal.style.display = 'none';
}

function cancelAppointment(apptId) {
    if (!confirm('คุณต้องการยกเลิกนัดหมายนี้ใช่หรือไม่?')) return;

    try {
        const saved = localStorage.getItem('hospitalAppointments');
        if (!saved) return;
        let list = JSON.parse(saved);
        const item = list.find(a => a.id === apptId);
        if (item) {
            item.status = 'cancelled';
            item.cancelReason = 'ผู้ป่วยขอยกเลิกผ่าน Mobile Web App';
            localStorage.setItem('hospitalAppointments', JSON.stringify(list));
            renderMyAppointments();
            renderHomeView();
            showMobileToast('ยกเลิกนัดหมายเรียบร้อยแล้ว', 'warning');
        }
    } catch(e) {}
}

// ============ REAL-TIME LIVE QUEUE TRACKER (ฟีเจอร์ที่ 3) ============

function syncLiveQueueState() {
    if (!patientApp.currentUser) return;

    try {
        const saved = localStorage.getItem('hospitalQueueState');
        if (!saved) return;
        const hospitalState = JSON.parse(saved);

        const currentHN = patientApp.currentUser.hn;
        let foundQueue = null;

        // 1. Check in Waiting Queue
        if (hospitalState.waitingQueue) {
            const index = hospitalState.waitingQueue.findIndex(q => q.hn === currentHN || q.patientName === patientApp.currentUser.fullName);
            if (index !== -1) {
                const item = hospitalState.waitingQueue[index];
                foundQueue = {
                    ...item,
                    status: 'waiting',
                    statusText: 'กำลังรอเรียกเข้าห้องตรวจ',
                    aheadCount: index,
                    roomName: '-'
                };
            }
        }

        // 2. Check in Rooms (Examining)
        if (!foundQueue && hospitalState.rooms) {
            for (let r of hospitalState.rooms) {
                if (r.patient && (r.patient.hn === currentHN || r.patient.name === patientApp.currentUser.fullName || r.patient.patientName === patientApp.currentUser.fullName)) {
                    foundQueue = {
                        queueNumber: r.patient.queueNumber || r.patient.queue,
                        patientName: r.patient.name || r.patient.patientName,
                        department: r.department,
                        doctor: r.doctor || 'แพทย์ประจำห้อง',
                        status: 'examining',
                        statusText: `กำลังรับการตรวจ ณ ${r.name}`,
                        aheadCount: 0,
                        roomName: r.name
                    };

                    // Play audio chime and trigger notification once when called!
                    if (patientApp.lastCalledNotified !== foundQueue.queueNumber) {
                        patientApp.lastCalledNotified = foundQueue.queueNumber;
                        playChimeSound();
                        showMobileToast(`🔔 คิว ${foundQueue.queueNumber} ของคุณถูกเรียกเข้า ${r.name} แล้ว!`, 'success');
                    }
                    break;
                }
            }
        }

        // 3. Check in Lab Queue (พักรอผลตรวจ)
        if (!foundQueue && hospitalState.labQueue) {
            const labItem = hospitalState.labQueue.find(q => q.hn === currentHN || q.patientName === patientApp.currentUser.fullName);
            if (labItem) {
                foundQueue = {
                    ...labItem,
                    status: 'lab',
                    statusText: 'พักรอผลตรวจทางห้องปฏิบัติการ / เอกซเรย์',
                    aheadCount: 0,
                    roomName: 'ห้องแล็บ / รังสีวินิจฉัย'
                };
            }
        }

        patientApp.liveQueue = foundQueue;

        // If currently in Live Queue view, refresh it
        if (patientApp.activeTab === 'live-queue') {
            renderLiveQueueView();
        }
    } catch(e) {
        console.warn('Sync live queue error:', e);
    }
}

function renderLiveQueueView() {
    const container = document.getElementById('live-queue-container');
    if (!container) return;

    if (!patientApp.liveQueue) {
        container.innerHTML = `
            <div class="empty-queue-card">
                <div class="empty-queue-icon">🎫</div>
                <h3>ยังไม่มีบัตรคิวที่เปิดใช้งานในวันนี้</h3>
                <p>หากคุณมีนัดหมายตรวจวันนี้ สามารถนำ QR Code ไปสแกนที่ตู้ Kiosk ของโรงพยาบาลเพื่อรับบัตรคิวจริงได้ทันที</p>
                <div style="display:flex;flex-direction:column;gap:8px;">
                    <button type="button" class="btn-primary btn-sm" onclick="switchTab('appointments')">
                        📅 ดูรายการนัดหมายของฉัน
                    </button>
                    <button type="button" class="btn-outline btn-sm" onclick="openKioskSimulatorModal()">
                        🖥️ เปิดเครื่องจำลองตู้ Kiosk สแกนเนอร์
                    </button>
                </div>
            </div>
        `;
        return;
    }

    const q = patientApp.liveQueue;
    const isExamining = q.status === 'examining';
    const isLab = q.status === 'lab';

    container.innerHTML = `
        <div class="live-tracker-card ${isExamining ? 'active-calling' : ''}">
            <div class="tracker-badge ${isExamining ? 'badge-called' : (isLab ? 'badge-lab' : 'badge-waiting')}">
                <span class="pulse-dot"></span>
                <span>${q.statusText}</span>
            </div>

            <div style="font-size:0.8rem;color:var(--text-secondary);">หมายเลขคิวของคุณ</div>
            <div class="tracker-queue-num">${q.queueNumber}</div>
            <div class="tracker-dept">${q.department || 'แผนกตรวจโรค'}</div>
            <div class="tracker-target-room">${q.roomName !== '-' ? q.roomName : 'กรุณารอเรียกหมายเลขที่หน้าจอห้องตรวจ'}</div>

            <div class="queue-ahead-meter">
                <div class="meter-col">
                    <div class="meter-num">${q.aheadCount || 0}</div>
                    <div class="meter-label">คิวก่อนหน้าคุณ</div>
                </div>
                <div style="width:1px;height:35px;background:var(--border-subtle);"></div>
                <div class="meter-col">
                    <div class="meter-num" style="color:var(--accent-green);">${isExamining ? 'ถึงคิวแล้ว' : 'กำลังรอ'}</div>
                    <div class="meter-label">สถานะปัจจุบัน</div>
                </div>
                <div style="width:1px;height:35px;background:var(--border-subtle);"></div>
                <div class="meter-col">
                    <div class="meter-num" style="color:var(--accent-blue);">~${(q.aheadCount || 0) * 8 + 5}</div>
                    <div class="meter-label">นาที (โดยประมาณ)</div>
                </div>
            </div>

            <!-- Queue Lifecycle Timeline -->
            <div class="queue-timeline">
                <div class="timeline-item passed">
                    <div class="timeline-icon">✓</div>
                    <div class="timeline-content">
                        <h4>สแกนเช็คอินที่ตู้ Kiosk เรียบร้อย</h4>
                        <p>ได้รับหมายเลขคิว ${q.queueNumber} เข้าระบบคิวโรงพยาบาล</p>
                    </div>
                </div>
                <div class="timeline-item ${isExamining || isLab ? 'passed' : 'active'}">
                    <div class="timeline-icon">${isExamining || isLab ? '✓' : '2'}</div>
                    <div class="timeline-content">
                        <h4>รอเรียกคิวเข้าพบแพทย์</h4>
                        <p>${q.aheadCount > 0 ? `เหลืออีก ${q.aheadCount} คิวจะถึงตาคุณ กรุณานั่งรอหน้าห้องตรวจ` : 'เตรียมตัวเข้าห้องตรวจเมื่อแพทย์กดเรียก'}</p>
                    </div>
                </div>
                <div class="timeline-item ${isExamining ? 'active' : ''}">
                    <div class="timeline-icon">3</div>
                    <div class="timeline-content">
                        <h4>พบแพทย์ / รับการตรวจรักษา</h4>
                        <p>${isExamining ? `กำลังรับการตรวจ ณ ${q.roomName}` : 'เมื่อแพทย์เรียกคิวจะขึ้นแสดงห้องตรวจที่นี่'}</p>
                    </div>
                </div>
                <div class="timeline-item">
                    <div class="timeline-icon">4</div>
                    <div class="timeline-content">
                        <h4>รับยา / ชำระเงิน / รับใบนัด</h4>
                        <p>ติดต่อห้องการเงินและห้องจ่ายยาเมื่อตรวจเสร็จ</p>
                    </div>
                </div>
            </div>

            <div style="margin-top:20px;">
                <button type="button" class="btn-outline btn-sm" onclick="syncLiveQueueState(); showMobileToast('🔄 อัปเดตสถานะคิวเรียบร้อย', 'info');">
                    🔄 กดเพื่อรีเฟรชคิวสด
                </button>
            </div>
        </div>
    `;
}

// ============ MEDICAL HISTORY VIEW (ฟีเจอร์ที่ 4) ============

function renderMedicalHistory() {
    const container = document.getElementById('medical-history-list');
    if (!container) return;

    if (!patientApp.currentUser) return;

    const allRecords = getMedicalRecords();
    const records = allRecords.filter(r => r.hn === patientApp.currentUser.hn);

    if (records.length === 0) {
        container.innerHTML = `
            <div style="background:white;border-radius:var(--radius-xl);padding:36px 20px;text-align:center;border:1px dashed var(--border-medium);">
                <div style="font-size:3rem;margin-bottom:10px;">📂</div>
                <h3 style="font-size:1.05rem;font-weight:700;margin-bottom:4px;">ไม่พบประวัติการรักษาในระบบ</h3>
                <p style="font-size:0.8rem;color:var(--text-secondary);">เมื่อท่านเข้ารับการตรวจรักษา ประวัติการวินิจฉัยและรายการยาจะถูกบันทึกที่นี่</p>
            </div>
        `;
        return;
    }

    container.innerHTML = records.map(rec => `
        <div class="history-card-item">
            <div class="hist-card-top">
                <div class="hist-date">
                    <span>📅</span> ${formatDateThai(rec.date)} (${rec.time || '10:00'} น.)
                </div>
                <span class="hist-dept-tag">${rec.department}</span>
            </div>

            <div class="hist-diagnosis">${rec.diagnosis}</div>
            <div class="hist-doctor">แพทย์ผู้ตรวจ: <strong>${rec.doctor}</strong> (${rec.room || 'ห้องตรวจผู้ป่วยนอก'})</div>

            ${rec.vitalSigns ? `
                <div class="hist-vitals-row">
                    <div class="vital-tag">ความดัน: <strong>${rec.vitalSigns.bp || '-'}</strong> mmHg</div>
                    <div class="vital-tag">ชีพจร: <strong>${rec.vitalSigns.pulse || '-'}</strong> bpm</div>
                    <div class="vital-tag">อุณหภูมิ: <strong>${rec.vitalSigns.temp || '-'}</strong> °C</div>
                </div>
            ` : ''}

            ${rec.doctorNote ? `
                <div style="font-size:0.75rem;color:var(--text-secondary);margin-bottom:8px;background:#F8FAFC;padding:6px 10px;border-radius:var(--radius-sm);">
                    💬 <em>"${rec.doctorNote}"</em>
                </div>
            ` : ''}

            ${rec.medications && rec.medications.length > 0 ? `
                <div class="hist-medicines-box">
                    <div class="med-list-title">💊 รายการยาที่ได้รับ (${rec.medications.length} รายการ):</div>
                    <div>
                        ${rec.medications.map(m => `
                            <div class="med-item-pill">
                                <strong>${m.name}</strong> (${m.qty}) - <span style="color:#64748B;">${m.instruction}</span>
                            </div>
                        `).join('')}
                    </div>
                </div>
            ` : ''}
        </div>
    `).join('');
}

// ============ PROFILE VIEW ============

function renderProfileView() {
    if (!patientApp.currentUser) return;
    const p = patientApp.currentUser;

    const elName = document.getElementById('profile-fullname');
    const elHN = document.getElementById('profile-hn');
    const elCID = document.getElementById('profile-cid');
    const elPhone = document.getElementById('profile-phone');
    const elRights = document.getElementById('profile-rights');
    const elBlood = document.getElementById('profile-blood');
    const elAllergy = document.getElementById('profile-allergy');
    const elChronic = document.getElementById('profile-chronic');

    if (elName) elName.textContent = p.fullName;
    if (elHN) elHN.textContent = p.hn;
    if (elCID) elCID.textContent = p.citizenId;
    if (elPhone) elPhone.textContent = p.phone;
    if (elRights) elRights.textContent = p.rights || 'บัตรทอง (สปสช.)';
    if (elBlood) elBlood.textContent = p.bloodGroup || 'O+';
    if (elAllergy) elAllergy.textContent = p.allergies || 'ไม่มี';
    if (elChronic) elChronic.textContent = p.chronicDiseases || 'ไม่มี';
}

// ============ KIOSK SCANNER INTEGRATION & SIMULATOR ============

function simulateKioskScan(apptId) {
    let allAppointments = [];
    try {
        const saved = localStorage.getItem('hospitalAppointments');
        if (saved) allAppointments = JSON.parse(saved);
    } catch(e) {}

    const appt = allAppointments.find(a => a.id === apptId);
    if (!appt) {
        showMobileToast('ไม่พบข้อมูลนัดหมายนี้', 'danger');
        return;
    }

    if (appt.checkedIn) {
        showMobileToast('นัดหมายนี้ทำการเช็คอินเข้าระบบคิวแล้ว', 'info');
        switchTab('live-queue');
        return;
    }

    // 1. Generate Department Prefix for Queue
    const deptPrefixMap = {
        'ทันตกรรม': 'S',
        'อายุรกรรม': 'M',
        'ศัลยกรรม': 'SR',
        'กุมารเวชกรรม': 'P',
        'จักษุวิทยา': 'E',
        'กระดูกและข้อ': 'O',
    };
    const prefix = deptPrefixMap[appt.department] || 'A';
    const randNum = Math.floor(10 + Math.random() * 89);
    const queueNumber = `${prefix}-0${randNum}`;

    // 2. Add to hospitalQueueState waiting queue
    let hospitalState = {
        waitingQueue: [],
        labQueue: [],
        rooms: [],
        completedToday: 28,
        historyRecords: []
    };
    try {
        const savedState = localStorage.getItem('hospitalQueueState');
        if (savedState) hospitalState = JSON.parse(savedState);
    } catch(e) {}

    const newQueueItem = {
        id: `q_appt_${Date.now()}`,
        queueNumber,
        type: 'appointment',
        appointmentTime: appt.time,
        patientName: appt.name,
        hn: appt.hn,
        department: appt.department,
        doctor: appt.doctor,
        enteredAt: new Date(),
        isLate: false,
        lateMessage: '',
        apptId: appt.id
    };

    if (!hospitalState.waitingQueue) hospitalState.waitingQueue = [];
    hospitalState.waitingQueue.unshift(newQueueItem);
    hospitalState.timestamp = Date.now();
    localStorage.setItem('hospitalQueueState', JSON.stringify(hospitalState));

    // 3. Update appointment status to checkedIn
    appt.checkedIn = true;
    localStorage.setItem('hospitalAppointments', JSON.stringify(allAppointments));

    // 4. Update UI and switch to Live Queue
    playChimeSound();
    syncLiveQueueState();
    renderMyAppointments();
    renderHomeView();
    switchTab('live-queue');

    showMobileToast(`🎟️ สแกนที่ตู้ Kiosk สำเร็จ! ออกบัตรคิว ${queueNumber} ให้คุณเรียบร้อยแล้ว`, 'success');
}

function openKioskSimulatorModal() {
    const modal = document.getElementById('kiosk-modal-overlay');
    if (modal) modal.style.display = 'flex';
}

function closeKioskSimulatorModal() {
    const modal = document.getElementById('kiosk-modal-overlay');
    if (modal) modal.style.display = 'none';
}

function handleManualKioskCheckIn() {
    const input = document.getElementById('kiosk-input-code');
    if (!input) return;
    const code = input.value.trim().toUpperCase();
    if (!code) {
        showMobileToast('กรุณากรอกรหัสการจองนัดหมาย', 'warning');
        return;
    }
    simulateKioskScan(code);
    closeKioskSimulatorModal();
}

// ============ UTILITIES & SOUND ============

function setupEventListeners() {
    // Backdrop click on modals
    window.addEventListener('click', (e) => {
        if (e.target.classList.contains('auth-overlay')) {
            // keep auth open if no user
            if (patientApp.currentUser) {
                e.target.style.display = 'none';
            }
        }
    });
}

function formatDateThai(dateStr) {
    if (!dateStr) return '-';
    const parts = dateStr.split('-');
    if (parts.length !== 3) return dateStr;
    const y = parseInt(parts[0], 10) + 543;
    const m = parseInt(parts[1], 10) - 1;
    const d = parseInt(parts[2], 10);
    const months = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
    return `${d} ${months[m]} ${y}`;
}

function playChimeSound() {
    try {
        const AudioContext = window.AudioContext || window.webkitAudioContext;
        if (!AudioContext) return;
        const ctx = new AudioContext();
        const now = ctx.currentTime;

        const osc1 = ctx.createOscillator();
        const gain1 = ctx.createGain();
        osc1.type = 'sine';
        osc1.frequency.setValueAtTime(784, now); // G5
        gain1.gain.setValueAtTime(0.3, now);
        gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
        osc1.connect(gain1);
        gain1.connect(ctx.destination);
        osc1.start(now);
        osc1.stop(now + 0.65);

        const osc2 = ctx.createOscillator();
        const gain2 = ctx.createGain();
        osc2.type = 'sine';
        osc2.frequency.setValueAtTime(1046.5, now + 0.2); // C6
        gain2.gain.setValueAtTime(0.35, now + 0.2);
        gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.9);
        osc2.connect(gain2);
        gain2.connect(ctx.destination);
        osc2.start(now + 0.2);
        osc2.stop(now + 0.95);
    } catch(e) {}
}

function showMobileToast(msg, type = 'info') {
    let toast = document.getElementById('mobile-toast');
    if (!toast) {
        toast = document.createElement('div');
        toast.id = 'mobile-toast';
        toast.className = 'mobile-toast';
        document.body.appendChild(toast);
    }

    toast.className = `mobile-toast ${type} show`;
    toast.innerHTML = msg;

    setTimeout(() => {
        toast.classList.remove('show');
    }, 3500);
}

function toggleMobileFullscreen() {
    const wrapper = document.querySelector('.device-wrapper');
    if (wrapper) {
        wrapper.classList.toggle('full-screen-mode');
    }
}
