import { getFirestore, doc, setDoc, getDoc, updateDoc, collection, getDocs, onSnapshot } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

// ---------------- firebase config ----------------
const firebaseConfig = {
  apiKey: "AIzaSyADjA-L6UbjZ729MKFbYrVx_kGVL4zQHDY",
  authDomain: "thesis-4f343.firebaseapp.com",
  projectId: "thesis-4f343",
  storageBucket: "thesis-4f343.appspot.com",
  messagingSenderId: "15257522505",
  appId: "1:15257522505:web:91aa120c7e9e5e05378a98"
};
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const provider = new GoogleAuthProvider();
auth.useDeviceLanguage();

// helper: generate readable id from name (no base64) (tm)
function generateId(name){
  const s = (name||'').toString().trim().toLowerCase();
  const slug = s.replace(/\s+/g,'-').replace(/[^a-z0-9-_]/g,'');
  return `${slug}-${Date.now().toString(36)}`;
}

function normalizeCode(code){
  return (code||'').toString().trim().toLowerCase().replace(/\s+/g,'-').replace(/[^a-z0-9-_]/g,'');
}

// ---------------- dom references ----------------
const loginBtn = document.getElementById('loginBtn');
const signupBtn = document.getElementById('signupBtn'); // signup is for parents only
const signupWithGoogleBtn = document.getElementById('signupWithGoogleBtn');
const parentLinkModal = document.getElementById('parentLinkModal');
const closeParentLinkModal = document.getElementById('closeParentLinkModal');
const addChildLinkBtn = document.getElementById('addChildLinkBtn');
const submitChildLinksBtn = document.getElementById('submitChildLinksBtn');
const childLinkInputs = document.getElementById('childLinkInputs');
const adminModal = document.getElementById('adminModal');
const closeAdminModal = document.getElementById('closeAdminModal');
const adminLoginForm = document.getElementById('adminLoginForm');
const adminLoginError = document.getElementById('adminLoginError');

// helper to interpret the admin query flag (accepts 'true','1','t','yes' and common typos starting with t)
function isAdminFlag(raw){
  if(!raw && raw !== '') return false;
  const s = (raw||'').toString().trim().toLowerCase();
  // if path-style like 'true/approve parents', split and take the first segment
  const first = s.split('/')[0];
  if(!first) return false;
  if(['1','true','t','yes','y'].includes(first)) return true;
  // accept common typos that start with 't' (like 'tueu')
  if(first[0] === 't') return true;
  return false;
}

// defensive: wire the center hud controls (header buttons removed)
const openLoginTypeBtn = document.getElementById('openLoginTypeBtn');
if(openLoginTypeBtn) openLoginTypeBtn.addEventListener('click', () => showLoginTypeModal());
if(signupBtn) signupBtn.addEventListener('click', () => handleAuth('signupParent'));
if(signupWithGoogleBtn) signupWithGoogleBtn.addEventListener('click', () => handleAuth('signupParent'));

// ---------------- helpers ----------------
function showNotif(msg, duration = 2000){
  const notifArea = document.getElementById('notifArea');
  if(!notifArea) return console.warn('notifArea not found');
  notifArea.innerText = msg;
  notifArea.className = 'notif';
  notifArea.style.display = 'block';
  setTimeout(() => notifArea.style.display = 'none', duration);
}

// ---------------- login type modal ----------------
function showLoginTypeModal(){
  let modal = document.getElementById('loginTypeModal');
  if(!modal){
    modal = document.createElement('div');
    modal.id = 'loginTypeModal';
    modal.innerHTML = `
      <div id="loginTypeModalContent" class="modal-content">
        <button id="closeLoginTypeModal" class="modal-close">&times;</button>
        <h2>Login as:</h2>
        <button id="loginAsParentBtn" class="modal-btn"><i class="fas fa-user"></i> Parent</button>         
      </div>
    `;
    document.body.appendChild(modal);
    document.getElementById('closeLoginTypeModal').onclick = () => modal.classList.remove('active');
    // teacher login option removed
    document.getElementById('loginAsParentBtn').onclick = () => { modal.classList.remove('active'); handleAuth('loginParent'); };
  }
  modal.classList.add('active');
}

// ---------------- auth logic ----------------
async function handleAuth(action){
  try {
    const result = await signInWithPopup(auth, provider);
    const user = result.user;
    const uid = user.uid;
    const userRef = doc(db, "users", uid);
    const userSnap = await getDoc(userRef);

    if(action === 'signupParent'){
      if(!userSnap.exists()){
        // ask user for required parent info before creating account record
        const extra = await showParentSignupInfoModal(user);
        if(!extra) {
          showNotif('Signup cancelled');
          await signOut(auth);
          return;
        }
        try{
          await setDoc(userRef, { email: user.email, role: 'parent', approved: false, displayName: user.displayName || extra.name || '', phone: extra.phone || '' });
          showNotif('Signup request submitted. Wait for admin approval.');
          await signOut(auth);
          setTimeout(()=> showParentLinkModal(uid), 1200);
        }catch(e){
          console.error('create parent user failed', e);
          showNotif('Failed to create signup request. Check Firestore rules or network.');
          await signOut(auth);
        }
      } else {
        showNotif('Account already exists. Please login.');
        await signOut(auth);
      }
      return;
    }

    // login logic
    if(action === 'loginTeacher'){
      // teachers are not allowed to signup/login via this public ui.
      showNotif("Teacher access is restricted. Contact admin.");
      await signOut(auth);
    }
    else if(action === 'loginParent'){
      if(userSnap.exists()){
        const data = userSnap.data();
        if(data.role !== 'parent'){
          showNotif('No parent account found for this email.');
          await signOut(auth);
          return;
        }
        if(!data.approved){
          showNotif('Parent account pending admin approval.');
          await signOut(auth);
          return;
        }
        renderDashboard(user, data.role, data.section, data.childIds || null);
      } else {
        // if user signed in with Google but no record exists, prompt for signup info and create pending request
        const extra = await showParentSignupInfoModal(user, true);
        if(!extra){ showNotif('Login cancelled'); await signOut(auth); return; }
        try{
          await setDoc(userRef, { email: user.email, role: 'parent', approved: false, displayName: user.displayName || extra.name || '', phone: extra.phone || '' });
          showNotif('Signup request created. Wait for admin approval.');
          await signOut(auth);
        }catch(e){ console.error('create parent on login path failed', e); showNotif('Failed to create request. Check Firestore rules or network.'); await signOut(auth); }
      }
    }
    else if(action === 'login'){
      // legacy admin/helper
      if(userSnap.exists()){
        const data = userSnap.data();
        if((data.role === "parent" || data.role === "teacher") && !data.approved){
          showNotif("Account pending admin approval.");
          await signOut(auth);
          return;
        }
        renderDashboard(user, data.role, data.section, data.childIds || null);
      } else {
        showNotif("No account found. Please signup first.");
        await signOut(auth);
      }
    }
  } catch(err){
    let msg = "Authentication failed: " + (err?.message || "Unknown error");
    showNotif(msg);
  }
}

// ---------------- render dashboard ----------------
function renderDashboard(user, role, section = null, childIds = null){
  // normalize role string for comparisons
  const roleKey = (role || '').toString();
  const homeEl = document.getElementById('home');
  const dashEl = document.getElementById('dashboard');
  if(homeEl) homeEl.style.display = 'none';
  if(dashEl) dashEl.style.display = 'block';
  const title = document.getElementById('dashboardTitle');
  if(title) title.innerText = (roleKey.toUpperCase ? roleKey.toUpperCase() : roleKey) + " Dashboard";
  const content = document.getElementById('dashboardContent');
  if(content) content.innerHTML = '';

  if(roleKey === 'ADMIN' || roleKey === 'admin'){
    renderAdminDashboard();
  } else if(roleKey.toLowerCase() === 'teacher'){
    renderTeacherDashboard(user, section);
  } else if(roleKey.toLowerCase() === 'parent'){
    renderParentDashboard(user, childIds);
  } else {
    showNotif('Unknown role. Contact admin.');
  }
}

// ---------------- admin dashboard ----------------
function renderAdminDashboard(){
  // render sidebar navigation
  try{
    const sidebar = document.getElementById('adminSidebar');
    if(sidebar){
      sidebar.innerHTML = `
        <div class="card">
          <div style="font-weight:700;margin-bottom:8px;color:#82b2ff;">Admin</div>
          <ul class="admin-list">
            <li><a href="?admin=true/approve parents" class="link admin-link" data-view="approve parents">Approve Parents</a></li>
            <li><a href="?admin=true/seed data" class="link admin-link" data-view="seed data">Seed Data</a></li>
            <li><a href="?admin=true/view sections & students" class="link admin-link" data-view="view sections & students">View Sections & Students</a></li>
            <li><a href="?admin=true/students dashboard" class="link admin-link" data-view="students dashboard">Students Dashboard</a></li>
            <li><a href="?admin=true&view=add_learner" class="link admin-link" data-view="add_learner">Add Learner</a></li>
            <li><a href="?admin=true/parent management" class="link admin-link" data-view="parent management">Parent Management</a></li>
            <li><a href="?admin=true/mailbox" class="link admin-link" data-view="mailbox">Mailbox</a></li>
          </ul>
        </div>
      `
      // wire sidebar links
      Array.from(sidebar.querySelectorAll('.admin-link')).forEach(a=>{
        a.addEventListener('click', (ev)=>{ ev.preventDefault(); const v = a.getAttribute('data-view'); try{ history.pushState({admin:true,view:v}, '', '?admin=true/' + encodeURIComponent(v)); }catch(e){} adminRouter(v); });
      });
    }
  }catch(e){ console.error('sidebar render failed', e); }

  const content = document.getElementById('dashboardContent');
  if(!content) return;
  content.innerHTML = `
    <div class="card">
      <div style="font-size:1.3rem; font-weight:600; color:#82b2ff;">Welcome, Admin!</div>
      <div style="margin-top:.9rem; font-size:.99rem;">
        <b>Admin Features:</b>
        <ul style="margin-top:.4rem; margin-left:1rem; text-align:left;">
          <li><b>Approve Parents</b> - Approve requests for parent accounts</li>
      <li><b>Seed Data</b> - Instantly create example students, sections, and scores</li>
          <li><b>View All Sections & Students</b> - See all sections, students, and scores</li>
          <li><b>Parent Account Management</b> - See parent-linked students</li>
        </ul>
      </div>
      <div style="margin-top:1.1rem;">
        <button class="add-btn" id="approveUsersBtn">Approve Parents</button>
        <button class="add-btn" id="seedDataBtn">Seed Data</button>
        <button class="add-btn" id="viewSectionsBtn">View Sections & Students</button>
        <button class="add-btn" id="studentsDashboardBtn">Students Dashboard</button>
        <button class="add-btn" id="openAddLearnerModalBtn">Add Learner (Modal)</button>
        <button class="add-btn" id="viewParentsBtn">Parent Management</button>
      </div>
      <div id="adminToolArea" style="margin-top:1.3rem;"></div>
    </div>
  `;

  // wire buttons
  // realtime Approve Parents view (uses onSnapshot to update instantly)
  document.getElementById('approveUsersBtn').onclick = async ()=>{
    try{ history.pushState({admin:true,view:'approve parents'}, '', '?admin=true/' + encodeURIComponent('approve parents')); }catch(e){}
    const area = document.getElementById('adminToolArea');
    if(!area) return;
    // unsubscribe previous listener if exists
    if(window._approveUsersUnsub) try{ window._approveUsersUnsub(); }catch(e){}
    const qCol = collection(db, 'users');
    window._approveUsersUnsub = onSnapshot(qCol, (snap)=>{
      let html = `<div class="card"><b>Approve Parents</b><ul>`;
      snap.forEach(docSnap=>{
        const d = docSnap.data();
        if(d.role === 'parent' && !d.approved){
          html += `<li>${d.email} (${d.role}) <button class="add-btn approve-btn" data-id="${docSnap.id}">Approve</button></li>`;
        }
      });
      html += `</ul></div>`;
      area.innerHTML = html;
      area.querySelectorAll('.approve-btn').forEach(btn=>{
        btn.onclick = async ()=>{
          const uid = btn.getAttribute('data-id');
          await updateDoc(doc(db, 'users', uid), { approved: true });
          showNotif('Parent approved!');
        };
      });
    }, (err)=>{ console.error('approve users snapshot failed', err); showNotif('Failed to load users'); });
  };

  // viewteachersbtn removed (teachers are managed via admin directly)

  document.getElementById('seedDataBtn').onclick = async ()=>{
    try{ history.pushState({admin:true,view:'seed data'}, '', '?admin=true/' + encodeURIComponent('seed data')); }catch(e){}
    // create a seeded section with a timestamp so it doesn't overwrite an existing one
    const sectionId = `Seeded Section ${Date.now()}`;
    const sectionRef = doc(db, "sections", sectionId);
    await setDoc(sectionRef, {
      teacherId: "seedTeacher",
      teacherEmail: "seed@school.edu",
      students: [
        {id: btoa("Juan Dela Cruz"), name: "Juan Dela Cruz", scores: {"Quiz #1": 15, "Long Test": 30}},
        {id: btoa("Maria Santos"), name: "Maria Santos", scores: {"Quiz #1": 18, "Long Test": 27}},
      ],
      tables: [],
      writtenWorks: [
        {title: "Quiz #1", maxScore: 20},
        {title: "Long Test", maxScore: 35},
      ]
    });
    // also create demo parent accounts linked to the seeded students (approved)
    try{
      const juanCode = btoa("Juan Dela Cruz");
      const mariaCode = btoa("Maria Santos");
      await setDoc(doc(db, 'users', `seed_parent_juan_${Date.now()}`), { email: 'parent.juan@example.com', role: 'parent', approved: true, childIds: [juanCode] });
      await setDoc(doc(db, 'users', `seed_parent_maria_${Date.now()}`), { email: 'parent.maria@example.com', role: 'parent', approved: true, childIds: [mariaCode] });
    }catch(e){ console.error('seed parent docs failed', e); }
    showNotif("Seed data created!");
    // refresh admin dashboard so admin stays on the dashboard
    renderAdminDashboard();
  };

  // realtime view sections
  document.getElementById('viewSectionsBtn').onclick = async ()=>{
    try{ history.pushState({admin:true,view:'view sections & students'}, '', '?admin=true/' + encodeURIComponent('view sections & students')); }catch(e){}
    const area = document.getElementById('adminToolArea'); if(!area) return;
    if(window._sectionsUnsub) try{ window._sectionsUnsub(); }catch(e){}
    const col = collection(db, 'sections');
    window._sectionsUnsub = onSnapshot(col, (snap)=>{
      let html = `<div class="card"><b>All Sections & Students</b><ul>`;
      snap.forEach(docSnap=>{
        const d = docSnap.data();
        html += `<li><b>Section:</b> ${docSnap.id} (Teacher: ${d.teacherEmail})<ul>`;
        (d.students||[]).forEach(stu=>{
          html += `<li><button class="admin-student-btn" data-section-id="${docSnap.id}" data-student-id="${stu.id}">${stu.name}</button> - Scores: ${JSON.stringify(stu.scores || {})} <button class="add-btn download-stud" data-section="${docSnap.id}" data-student="${stu.id}">Download</button></li>`;
        });
        html += `</ul></li>`;
      });
      html += `</ul></div>`;
      area.innerHTML = html;
      area.querySelectorAll('.admin-student-btn').forEach(btn=> btn.onclick = ()=> openStudentDetail(btn.getAttribute('data-section-id'), btn.getAttribute('data-student-id'), btn.innerText));
      area.querySelectorAll('.download-stud').forEach(btn=> btn.onclick = ()=> generateStudentPDF(btn.getAttribute('data-section'), btn.getAttribute('data-student')));
    }, (err)=>{ console.error('sections snapshot failed', err); showNotif('Failed to load sections'); });
  };

  // students dashboard: list all students across sections with edit/add/delete
  // Students dashboard uses realtime sections collection
  document.getElementById('studentsDashboardBtn').onclick = async ()=>{
    try{ history.pushState({admin:true,view:'students dashboard'}, '', '?admin=true/' + encodeURIComponent('students dashboard')); }catch(e){}
    const area = document.getElementById('adminToolArea'); if(!area) return;
    if(window._studentsUnsub) try{ window._studentsUnsub(); }catch(e){}
    const col = collection(db, 'sections');
    window._studentsUnsub = onSnapshot(col, (snap)=>{
      let html = `<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;"><b>Students Dashboard</b><button class="add-btn" id="addGlobalStudentBtn">+</button></div><div id="studentsListArea" style="margin-top:12px;"></div></div>`;
      area.innerHTML = html;
      const listArea = document.getElementById('studentsListArea'); if(!listArea) return;
      listArea.innerHTML = '';
      snap.forEach(secDoc=>{
        const sec = secDoc.data();
        const secDiv = document.createElement('div'); secDiv.className = 'card'; secDiv.innerHTML = `<b>Section: ${secDoc.id}</b>`;
        (sec.students||[]).forEach(stu=>{
          const row = document.createElement('div'); row.className = 'student-row';
          row.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;"><div><b>${stu.name}</b><div style="font-size:.9rem;color:#cfd8dc;">Code: ${stu.id}</div></div><div><button class="add-btn" data-section="${secDoc.id}" data-student="${stu.id}">D</button> <button class="add-btn edit-student-btn" data-section="${secDoc.id}" data-student="${stu.id}">E</button> <button class="add-btn delete-student-btn" data-section="${secDoc.id}" data-student="${stu.id}">X</button></div></div>`;
          secDiv.appendChild(row);
        });
        listArea.appendChild(secDiv);
      });

      document.getElementById('addGlobalStudentBtn').onclick = async ()=>{
        try{ history.pushState({admin:true,view:'students add'}, '', '?admin=true/' + encodeURIComponent('students add')); }catch(e){}
        const sectionId = prompt('Enter section name to add student in:'); if(!sectionId) return;
        const name = prompt("Enter student's full name:"); if(!name) return;
        const secRef = doc(db, 'sections', sectionId);
        const secSnap = await getDoc(secRef);
        let students = []; if(secSnap.exists()) students = secSnap.data().students || [];
        students.push({ id: btoa(name), name, scores: {} });
        if(secSnap.exists()) await updateDoc(secRef, { students }); else await setDoc(secRef, { teacherId: 'seed', teacherEmail: 'seed@local', students, tables: [] });
        showNotif('Student added');
      };

      // wire edit/delete/download
      listArea.querySelectorAll('.edit-student-btn').forEach(btn=> btn.onclick = ()=> openStudentDetail(btn.getAttribute('data-section'), btn.getAttribute('data-student'), btn.parentNode.parentNode.querySelector('b').innerText));
      listArea.querySelectorAll('.delete-student-btn').forEach(btn=> btn.onclick = async ()=>{
        if(!confirm('Delete this student?')) return;
        const sectionId = btn.getAttribute('data-section'); const studentId = btn.getAttribute('data-student');
        const secRef = doc(db, 'sections', sectionId); const secSnap = await getDoc(secRef); if(!secSnap.exists()) return showNotif('Section not found');
        let students = secSnap.data().students || []; students = students.filter(s=>s.id !== studentId); await updateDoc(secRef, { students }); showNotif('Student deleted');
      });
      listArea.querySelectorAll('button[data-section][data-student]').forEach(btn=>{ if(btn.classList.contains('edit-student-btn')||btn.classList.contains('delete-student-btn')) return; btn.onclick = ()=> generateStudentPDF(btn.getAttribute('data-section'), btn.getAttribute('data-student')); });
    }, (err)=>{ console.error('students snapshot failed', err); showNotif('Failed to load students'); });
  };

  document.getElementById('viewParentsBtn').onclick = async ()=>{
    try{ history.pushState({admin:true,view:'parent management'}, '', '?admin=true/' + encodeURIComponent('parent management')); }catch(e){}
    const usersSnap = await getDocs(collection(db, "users"));
    let html = `<div class="card"><b>Parent Accounts</b><ul>`;
    usersSnap.forEach(docSnap=>{
      const d = docSnap.data();
      if(d.role === "parent"){
        html += `<li>${d.email} ${d.approved? '(Approved)':'(Pending Approval)'} - Linked: ${JSON.stringify(d.childIds || [])}</li>`;
      }
    });
    html += '</ul></div>';
    document.getElementById('adminToolArea').innerHTML = html;
  };

  // inject Add Learner modal into DOM so it's only present for admins
  if(!document.getElementById('addLearnerModal')){
    const modalHtml = `
      <div id="addLearnerModal" class="modal">
        <div class="modal-content">
          <button class="modal-close" id="closeAddLearnerModal">&times;</button>
          <h2>Add Learner</h2>
          <form id="addLearnerForm" class="stack">
            <input type="text" id="learnerName" placeholder="Learner full name" required />
            <input type="text" id="learnerCode" placeholder="Learner code (unique)" required />
            <select id="learnerGrade" required>
              <option value="">Select Grade / Section (CCS)</option>
              <option value="Grade 11 - CCS">Grade 11 - CCS</option>
              <option value="Grade 12 - CCS">Grade 12 - CCS</option>
            </select>
            <div class="modal-actions"><button type="submit">Create Learner</button></div>
          </form>
          <div id="addLearnerError" class="error"></div>
        </div>
      </div>
    `;
    const wrapper = document.createElement('div'); wrapper.innerHTML = modalHtml;
    document.body.appendChild(wrapper.firstElementChild);

    // wire modal handlers
    const adminModalEl = document.getElementById('addLearnerModal');
    const closeBtn = document.getElementById('closeAddLearnerModal');
    const form = document.getElementById('addLearnerForm');
    if(closeBtn && adminModalEl) closeBtn.addEventListener('click', ()=> adminModalEl.classList.remove('active'));
    if(adminModalEl) adminModalEl.addEventListener('click', (ev)=>{ if(ev.target === adminModalEl) adminModalEl.classList.remove('active'); });
    document.addEventListener('keydown', (ev)=>{ if(ev.key === 'Escape' && adminModalEl && adminModalEl.classList.contains('active')) adminModalEl.classList.remove('active'); });
    if(form){
      form.addEventListener('submit', async (ev)=>{
        ev.preventDefault();
        const name = (document.getElementById('learnerName')?.value || '').trim();
        const code = (document.getElementById('learnerCode')?.value || '').trim();
        const grade = (document.getElementById('learnerGrade')?.value || '').trim();
        if(!name || !code || !grade){ const err = document.getElementById('addLearnerError'); if(err) err.innerText = 'Please fill all fields.'; return; }
        // persist to a default section or prompt for section; using a simple prompt for now
        const sectionId = prompt('Enter section ID to add learner into (e.g. Grade 11 - CCS):', grade) || grade;
        try{
          const secRef = doc(db, 'sections', sectionId);
          const secSnap = await getDoc(secRef);
          let students = [];
          if(secSnap.exists()) students = secSnap.data().students || [];
          if(students.find(s=>s.id === code || s.name.toLowerCase() === name.toLowerCase())){ showNotif('Learner already exists in section.'); return; }
          students.push({ id: normalizeCode(code) || btoa(name), name, scores: {} });
          if(secSnap.exists()) await updateDoc(secRef, { students }); else await setDoc(secRef, { teacherId: 'admin', teacherEmail: 'admin@local', students, tables: [] });
          showNotif('Learner added to section ' + sectionId);
          adminModalEl.classList.remove('active');
          form.reset();
          // refresh admin view list if needed
          // navigate to students list view
          adminRouter('students dashboard');
        }catch(e){ console.error(e); showNotif('Failed to add learner'); }
      });
    }
  }

  // wire the Add Learner button
  const openAddLearnerBtn = document.getElementById('openAddLearnerModalBtn');
  if(openAddLearnerBtn){
    openAddLearnerBtn.onclick = ()=>{
      try{ history.pushState({admin:true,view:'add_learner'}, '', '?admin=true&view=add_learner'); }catch(e){}
      const modal = document.getElementById('addLearnerModal');
      if(modal) modal.classList.add('active');
    };
  }

  // admin mailbox rendering function (show parent messages)
  const adminToolArea = document.getElementById('adminToolArea');
  async function showAdminMailbox(){
    // realtime listener for messages
    const msgsCol = collection(db, 'messages');
    onSnapshot(msgsCol, (snap)=>{
      let html = `<div class="card"><b>Parent Messages</b><ul>`;
      snap.forEach(docSnap=>{
        const m = docSnap.data();
        html += `<li><b>${m.fromEmail}</b> (child: ${m.childCode || 'N/A'}) - ${m.createdAt? new Date(m.createdAt).toLocaleString(): ''}<div>${m.message}</div><div style="margin-top:6px;"><button class="add-btn genpdf" data-id="${docSnap.id}">Generate PDF</button></div></li>`;
      });
      html += '</ul></div>';
      adminToolArea.innerHTML = html;
      document.querySelectorAll('.genpdf').forEach(btn=>{
        btn.onclick = async ()=>{
          const id = btn.getAttribute('data-id');
          const docRef = doc(db, 'messages', id);
          const docSnap = await getDoc(docRef);
          if(!docSnap.exists()) return showNotif('Message not found');
          const m = docSnap.data();
          // generate pdf using jspdf
          try{
            const { jsPDF } = window.jspdf;
            const pdf = new jsPDF();
            pdf.setFontSize(14);
            pdf.text('Student Grade Request', 14, 20);
            pdf.setFontSize(11);
            pdf.text(`From: ${m.fromEmail}`, 14, 34);
            pdf.text(`Child Code: ${m.childCode || 'N/A'}`, 14, 42);
            pdf.text('Message:', 14, 56);
            const lines = pdf.splitTextToSize(m.message || '', 180);
            pdf.text(lines, 14, 64);
            pdf.save(`grade_request_${m.childCode || 'child'}.pdf`);
            showNotif('PDF generated and downloaded');
          }catch(e){ showNotif('PDF generation failed'); }
        };
      });
    }, (err)=>{ console.error('mailbox snapshot failed', err); });
  }
  const mailboxBtn = document.createElement('button');
  mailboxBtn.className = 'add-btn';
  mailboxBtn.style.marginLeft = '8px';
  mailboxBtn.innerText = 'Mailbox';
  mailboxBtn.onclick = showAdminMailbox;
  mailboxBtn.onclick = ()=>{
    try{ history.pushState({admin:true,view:'mailbox'}, '', '?admin=true/' + encodeURIComponent('mailbox')); }catch(e){}
    showAdminMailbox();
  };
  adminToolArea.parentNode.insertBefore(mailboxBtn, adminToolArea);

  // wire open add learner modal button (admin-only control)
  // NOTE: actual wiring with history.pushState is done earlier to avoid duplicate declarations.

  // support url flag to open messages after admin logs in
  window._openAdminMessagesOnNextDashboard = false;
  // support url flag to open dashboard after admin logs in
  window._openAdminDashboardOnNext = false;

  // generate student pdf: includes subjects and scores
  async function generateStudentPDF(sectionId, studentId){
    try{
      const secRef = doc(db, 'sections', sectionId);
      const secSnap = await getDoc(secRef);
      if(!secSnap.exists()) return showNotif('Section not found');
      const sec = secSnap.data();
      const stu = (sec.students || []).find(s=>s.id === studentId);
      if(!stu) return showNotif('Student not found');
      const { jsPDF } = window.jspdf;
      const pdf = new jsPDF();
      pdf.setFontSize(14);
      pdf.text(`Grades for ${stu.name}`, 14, 20);
      pdf.setFontSize(11);
      pdf.text(`Section: ${sectionId}`, 14, 30);
      pdf.text(`Student Code: ${studentId}`, 14, 36);
      pdf.text('Subjects & Grades:', 14, 46);
      let y = 56;
      const subs = stu.subjects || [];
      if(subs.length === 0){ pdf.text('No subjects found', 14, y); }
      subs.forEach(sub=>{
        const line = `${sub.title} : ${sub.grade}`;
        const lines = pdf.splitTextToSize(line, 180);
        pdf.text(lines, 14, y);
        y += (lines.length * 8) + 4;
        if(y > 270){ pdf.addPage(); y = 20; }
      });
      pdf.save(`grades_${stu.name.replace(/\s+/g,'_')}.pdf`);
      showNotif('Student PDF downloaded');
    }catch(e){ console.error(e); showNotif('Failed to generate student PDF'); }
  }
}

// ---------------- teacher dashboard ----------------
async function renderTeacherDashboard(user, section){
  const content = document.getElementById('dashboardContent');
  if(!content) return;
  content.innerHTML = `<div class="card section-card" id="sectionCard"></div>`;
  const sectionRef = doc(db, "sections", section || user?.uid || 'section-' + (user?.uid || 'unknown'));
  let sectionSnap = await getDoc(sectionRef);
  if(!sectionSnap.exists()){
    await setDoc(sectionRef, { teacherId: user.uid, teacherEmail: user.email, students: [], tables: [] });
    sectionSnap = await getDoc(sectionRef);
  }
  const sectionData = sectionSnap.data();
  const secCard = document.getElementById('sectionCard');
  secCard.innerHTML = `
    <div class="section-title"><b>Section:</b> ${section || sectionSnap.id}</div>
  <div class="list-label">Learners</div>
  <div class="student-list" id="studentList"></div>
  <!-- Teachers cannot create learners via this modal; Admins should use the Add Learner (Modal) button in Admin Dashboard -->
  <div style="margin-top:8px;color:#cfd8dc;font-size:0.95rem;">Note: Only admins can add learners via the modal.</div>
    <hr style="margin:20px 0; border:none; border-top:1px solid #607d8b;">
    <div class="list-label">Assessment Tables</div>
    <div id="tableList"></div>
    <button class="add-btn" id="addTableBtn" title="Add Table"><i class="fas fa-plus"></i></button>
  `;

  renderStudentList(sectionData.students || []);
  renderTables(sectionData.tables || [], sectionData.students || []);

  // Teacher add-student prompt flow removed — admin modal is the supported path for creating learners.

  document.getElementById('addTableBtn').onclick = async ()=>{
    let tableName = '';
    while(!tableName || tableName.length < 2){
      tableName = prompt("Enter Table Category (e.g. 'Written Works', 'Performance Tasks', 'Exams'):");
      if(tableName === null) return;
    }
    let tables = sectionData.tables || [];
    if(tables.find(t=>t.name.toLowerCase() === tableName.toLowerCase())){ showNotif('Table already exists.'); return; }
    tables.push({ name: tableName, items: [] });
    await updateDoc(sectionRef, { tables });
    sectionData.tables = tables;
    showNotif('Table added!');
    renderTables(tables, sectionData.students || []);
  };

  function renderTables(tables, students){
    const container = document.getElementById('tableList');
    if(!tables.length){ container.innerHTML = '<div style="color:#bdbdbd; margin:10px 0;">No tables yet.</div>'; return; }
    container.innerHTML = '';
    tables.forEach((table, tIdx)=>{
      let html = `<div class="card" style="margin-bottom:10px;"><div><b>${table.name}</b> <button class="add-btn" id="addItemBtn_${tIdx}" style="margin-left:10px;">Add Assessment</button></div>`;
      if(!table.items || !table.items.length){ html += '<div style="color:#bdbdbd; margin:10px 0;">No assessments yet.</div>'; }
      else {
        table.items.forEach((item, iIdx)=>{
          html += `<div style="margin-top:8px;"><div style="font-weight:600;color:#82b2ff;">${item.type}: ${item.title} <span style="color:#a5d6a7;">(Max: ${item.maxScore})</span></div>`;
          students.forEach((student, sIdx)=>{
            const score = student.scores && student.scores[item.title] !== undefined ? student.scores[item.title] : '';
            html += `<div class="input-row" style="align-items:center;"><a href="#student-${student.id}" style="min-width:110px;color:#4666E5;">${student.name}</a><input type="number" min="0" max="${item.maxScore}" value="${score}" id="score_${tIdx}_${iIdx}_${sIdx}" /><button class="add-btn" id="saveScore_${tIdx}_${iIdx}_${sIdx}" style="width:29px;height:29px;font-size:0.95rem;">Save</button></div>`;
          });
          html += `</div>`;
        });
      }
      html += `</div>`;
      container.innerHTML += html;
    });

    // wire add item buttons and save buttons
    tables.forEach((table, tIdx)=>{
      const addItemBtn = document.getElementById(`addItemBtn_${tIdx}`);
      if(addItemBtn) addItemBtn.onclick = async ()=>{
        let itemType = '';
        while(!itemType || itemType.length < 2){ itemType = prompt("Enter Assessment Type (e.g. 'Quiz', 'Essay'):"); if(itemType === null) return; }
        let itemTitle = '';
        while(!itemTitle || itemTitle.length < 2){ itemTitle = prompt("Enter Assessment Title (e.g. 'Quiz #1'):"); if(itemTitle === null) return; }
        let maxScore = '';
        while(!maxScore || isNaN(parseInt(maxScore,10)) || parseInt(maxScore,10) < 1){ maxScore = prompt("Enter Max Score for this Assessment:"); if(maxScore === null) return; }
        maxScore = parseInt(maxScore,10);
        let tablesUpd = sectionData.tables || [];
        tablesUpd[tIdx].items = tablesUpd[tIdx].items || [];
        tablesUpd[tIdx].items.push({ type: itemType, title: itemTitle, maxScore });
        await updateDoc(sectionRef, { tables: tablesUpd });
        sectionData.tables = tablesUpd;
        showNotif('Assessment added!');
        renderTables(tablesUpd, sectionData.students || []);
      };

      (table.items || []).forEach((item, iIdx)=>{
        (sectionData.students || []).forEach((student, sIdx)=>{
          const saveBtn = document.getElementById(`saveScore_${tIdx}_${iIdx}_${sIdx}`);
          const scoreInput = document.getElementById(`score_${tIdx}_${iIdx}_${sIdx}`);
          if(saveBtn && scoreInput){
            saveBtn.onclick = async ()=>{
              const val = parseInt(scoreInput.value,10);
              if(isNaN(val) || val < 0 || val > item.maxScore){ showNotif('Invalid score.'); return; }
              const studentsUpd = [...(sectionData.students || [])];
              studentsUpd[sIdx].scores = studentsUpd[sIdx].scores || {};
              studentsUpd[sIdx].scores[item.title] = val;
              await updateDoc(sectionRef, { students: studentsUpd });
              sectionData.students = studentsUpd;
              showNotif('Score saved for ' + studentsUpd[sIdx].name);
              renderStudentList(studentsUpd);
              renderTables(sectionData.tables || [], studentsUpd);
            };
          }
        });
      });
    });
  }

  function renderStudentList(students){
    const list = document.getElementById('studentList');
    if(!students || !students.length){ list.innerHTML = '<div style="color:#bdbdbd;">No learners yet.</div>'; return; }
    list.innerHTML = '';
    students.forEach((student)=>{
      let totalScore = 0; let count = 0;
      if(student.scores){ Object.values(student.scores).forEach(v=>{ totalScore += Number(v) || 0; count++; }); }
      list.innerHTML += `<div class="student-item"><button class="open-student-btn" data-student-id="${student.id}">${student.name}</button><span class="score-box">${count? `Total: ${totalScore}` : '-'}</span><button class="add-btn download-stud" data-student="${student.id}">Download</button></div>`;
    });
    // wire open student buttons for teacher/admin
    Array.from(document.getElementsByClassName('open-student-btn')).forEach(btn=>{
      btn.onclick = ()=>{
        const sid = btn.getAttribute('data-student-id');
        // section id is section || sectionsnap.id (captured via closure)
        openStudentDetail(section || sectionSnap.id, sid, btn.innerText);
      };
    });
    Array.from(document.getElementsByClassName('download-stud')).forEach(btn=>{
      btn.onclick = ()=>{
        const sid = btn.getAttribute('data-student');
        generateStudentPDF(section || sectionSnap.id, sid);
      };
    });
  }
}

// ---------------- parent dashboard ----------------
async function renderParentDashboard(user, childIds){
  const content = document.getElementById('dashboardContent');
  if(!content) return;
  content.innerHTML = `<div class="card"><b>Parent Dashboard</b><div id="parentArea"></div></div>`;
  const parentArea = document.getElementById('parentArea');
  const usersSnap = await getDocs(collection(db, 'sections'));

  if(!childIds || !childIds.length){
    parentArea.innerHTML = `<div>No linked children. Use the link modal to add child codes.</div>`;
    return;
  }

  let found = false;
  for(const code of childIds){
    const sectionsSnap = await getDocs(collection(db, 'sections'));
    sectionsSnap.forEach(secDoc=>{
      const sec = secDoc.data();
      (sec.students || []).forEach(stu=>{
        if(stu.id === code || stu.id === btoa(code) || stu.id === code.trim()){
          found = true;
          const studentCard = document.createElement('div');
          studentCard.className = 'card';
          studentCard.innerHTML = `<b>${stu.name}</b><div>Scores: ${JSON.stringify(stu.scores || {})}</div>`;
          parentArea.appendChild(studentCard);
        }
      });
    });
  }
  if(!found) parentArea.innerHTML = `<div class="card">No grades found for your children.</div>`;
}

// ---------------- parent link modal ----------------
function showParentLinkModal(uid){
  if(!parentLinkModal) return;
  parentLinkModal.classList.add('active');
  childLinkInputs.innerHTML = '<div class="child-link-row"><input type="text" class="childLinkInput" placeholder="Paste code here..." /></div>';
}
if(closeParentLinkModal) closeParentLinkModal.onclick = () => parentLinkModal.classList.remove('active');
if(addChildLinkBtn) addChildLinkBtn.onclick = () => {
  const row = document.createElement('div'); row.className = 'child-link-row'; row.innerHTML = '<input type="text" class="childLinkInput" placeholder="Paste code here..." />'; childLinkInputs.appendChild(row);
};
if(submitChildLinksBtn) submitChildLinksBtn.onclick = async ()=>{
  const inputs = Array.from(document.getElementsByClassName('childLinkInput'));
  const codes = inputs.map(inp=>inp.value.trim()).filter(v=>v.length>0);
  if(codes.length === 0){ showNotif('Please enter at least one code.'); return; }
  const user = auth.currentUser;
  const uid = user ? user.uid : null;
  if(!uid){ showNotif('User not found.'); return; }
  await updateDoc(doc(db, 'users', uid), { childIds: codes });
  showNotif('Children linked!');
  parentLinkModal.classList.remove('active');
};

// ---------------- Add Learner Modal wiring ----------------
// Add Learner modal is injected and wired when admin dashboard renders.

// ---------------- parent message ui ----------------
const parentMessageModal = document.getElementById('parentMessageModal');
const closeParentMessageModal = document.getElementById('closeParentMessageModal');
const pmChildSelect = document.getElementById('pmChildSelect');
const pmMessageText = document.getElementById('pmMessageText');
const pmSendBtn = document.getElementById('pmSendBtn');

function openParentMessageModal(){
  if(!parentMessageModal) return;
  // populate pmchildselect from current user's linked childids (if signed in)
  pmChildSelect.innerHTML = '';
  const user = auth.currentUser;
  if(user){
    getDoc(doc(db, 'users', user.uid)).then(snap=>{
      const data = snap.exists() ? snap.data() : null;
      const ids = (data && data.childIds) ? data.childIds : [];
      if(ids.length === 0) pmChildSelect.innerHTML = '<option value="">(No linked children)</option>';
      ids.forEach(id=>{ const opt = document.createElement('option'); opt.value = id; opt.innerText = id; pmChildSelect.appendChild(opt); });
    });
  } else {
    pmChildSelect.innerHTML = '<option value="">(Sign in first)</option>';
  }
  parentMessageModal.classList.add('active');
}

// modal to collect basic parent info when signing up via Google (returns {name,phone} or null)
function showParentSignupInfoModal(user, isLoginFlow = false){
  return new Promise((resolve)=>{
    // create modal markup
    let modal = document.getElementById('parentSignupInfoModal');
    if(!modal){
      modal = document.createElement('div'); modal.id = 'parentSignupInfoModal'; modal.className = 'modal';
      modal.innerHTML = `
        <div class="modal-content">
          <button class="modal-close" id="closeParentSignupInfo">&times;</button>
          <h3>${isLoginFlow? 'Complete Signup' : 'Parent Signup'}</h3>
          <div style="margin-top:8px;"><input id="ps_name" placeholder="Full name"/></div>
          <div style="margin-top:8px;"><input id="ps_phone" placeholder="Phone (optional)"/></div>
          <div style="margin-top:12px;"><button id="ps_submit" class="add-btn">Submit</button> <button id="ps_cancel" class="add-btn" style="background:#777;">Cancel</button></div>
        </div>`;
      document.body.appendChild(modal);
      document.getElementById('closeParentSignupInfo').onclick = ()=>{ modal.classList.remove('active'); resolve(null); };
    }
    // prefill name if available
    const nameIn = document.getElementById('ps_name');
    const phoneIn = document.getElementById('ps_phone');
    if(nameIn) nameIn.value = user.displayName || '';
    modal.classList.add('active');
    const submit = document.getElementById('ps_submit');
    const cancel = document.getElementById('ps_cancel');
    const doResolve = (val)=>{ modal.classList.remove('active'); resolve(val); };
    submit.onclick = ()=>{ const n = (document.getElementById('ps_name')?.value || '').trim(); const p = (document.getElementById('ps_phone')?.value || '').trim(); if(!n){ alert('Enter your full name'); return; } doResolve({name: n, phone: p}); };
    cancel.onclick = ()=> doResolve(null);
  });
}
if(closeParentMessageModal) closeParentMessageModal.onclick = ()=> parentMessageModal.classList.remove('active');
if(pmSendBtn) pmSendBtn.onclick = async ()=>{
  const user = auth.currentUser;
  const message = pmMessageText.value && pmMessageText.value.trim();
  const childCode = pmChildSelect.value || '';
  if(!user){ showNotif('Sign in first to send message'); return; }
  if(!message){ showNotif('Enter a message'); return; }
  await setDoc(doc(db, 'messages', Date.now().toString()), { fromUid: user.uid, fromEmail: user.email, childCode, message, createdAt: Date.now() });
  showNotif('Message sent to admin');
  pmMessageText.value = '';
  parentMessageModal.classList.remove('active');
};

// expose function so ui can call it (e.g., a parent button could call openparentmessagemodal())
window.openParentMessageModal = openParentMessageModal;

// ---------------- student detail (admin) ----------------
const studentDetailModal = document.getElementById('studentDetailModal');
const closeStudentDetailModal = document.getElementById('closeStudentDetailModal');
const studentDetailTitle = document.getElementById('studentDetailTitle');
const studentSubjectsList = document.getElementById('studentSubjectsList');
const newSubjectTitle = document.getElementById('newSubjectTitle');
const newSubjectGrade = document.getElementById('newSubjectGrade');
const addSubjectBtn = document.getElementById('addSubjectBtn');

let _currentSectionId = null;
let _currentStudentId = null;

function openStudentDetail(sectionId, studentId, studentName){
  _currentSectionId = sectionId;
  _currentStudentId = studentId;
  studentDetailTitle.innerText = `Student: ${studentName}`;
  // load student's subjects from section doc
  getDoc(doc(db, 'sections', sectionId)).then(snap=>{
    if(!snap.exists()) return; const s = snap.data();
    const stu = (s.students||[]).find(x=>x.id === studentId);
    studentSubjectsList.innerHTML = '';
    const subs = (stu && stu.subjects) ? stu.subjects : [];
    subs.forEach((it, idx)=>{
      const div = document.createElement('div'); div.className = 'card';
      div.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;"><div><b>${it.title}</b> - ${it.grade}</div><div><button class="add-btn edit-subject-btn" data-idx="${idx}">Edit</button> <button class="add-btn delete-subject-btn" data-idx="${idx}">Delete</button></div></div>`;
      studentSubjectsList.appendChild(div);
    });
    // wire buttons
    Array.from(studentSubjectsList.getElementsByClassName('edit-subject-btn')).forEach(btn=>{
      btn.onclick = ()=>{
        const idx = parseInt(btn.getAttribute('data-idx'),10);
        const cur = subs[idx];
        const newTitle = prompt('Subject title:', cur.title);
        if(newTitle === null) return;
        const newGrade = prompt('Grade:', cur.grade);
        if(newGrade === null) return;
        // update subject
        (async ()=>{
          const secRef = doc(db, 'sections', sectionId);
          const secSnap2 = await getDoc(secRef);
          if(!secSnap2.exists()) return showNotif('Section not found');
          const students2 = secSnap2.data().students || [];
          const i = students2.findIndex(s=>s.id === studentId);
          if(i === -1) return showNotif('Student not found');
          students2[i].subjects = students2[i].subjects || [];
          students2[i].subjects[idx] = { title: newTitle, grade: newGrade };
          await updateDoc(secRef, { students: students2 });
          showNotif('Subject updated');
          openStudentDetail(sectionId, studentId, studentName);
        })();
      };
    });
    Array.from(studentSubjectsList.getElementsByClassName('delete-subject-btn')).forEach(btn=>{
      btn.onclick = ()=>{
        const idx = parseInt(btn.getAttribute('data-idx'),10);
        if(!confirm('Delete this subject?')) return;
        (async ()=>{
          const secRef = doc(db, 'sections', sectionId);
          const secSnap2 = await getDoc(secRef);
          if(!secSnap2.exists()) return showNotif('Section not found');
          const students2 = secSnap2.data().students || [];
          const i = students2.findIndex(s=>s.id === studentId);
          if(i === -1) return showNotif('Student not found');
          students2[i].subjects = students2[i].subjects || [];
          students2[i].subjects.splice(idx,1);
          await updateDoc(secRef, { students: students2 });
          showNotif('Subject deleted');
          openStudentDetail(sectionId, studentId, studentName);
        })();
      };
    });
  });
  studentDetailModal.classList.add('active');
}
if(closeStudentDetailModal) closeStudentDetailModal.onclick = ()=> studentDetailModal.classList.remove('active');
if(addSubjectBtn) addSubjectBtn.onclick = async ()=>{
  const title = newSubjectTitle.value && newSubjectTitle.value.trim();
  const grade = newSubjectGrade.value && newSubjectGrade.value.trim();
  if(!title || !grade){ showNotif('Enter subject and grade'); return; }
  if(!_currentSectionId || !_currentStudentId){ showNotif('No student selected'); return; }
  const secRef = doc(db, 'sections', _currentSectionId);
  const secSnap = await getDoc(secRef);
  if(!secSnap.exists()){ showNotif('Section not found'); return; }
  const sec = secSnap.data();
  const students = sec.students || [];
  const idx = students.findIndex(s=>s.id === _currentStudentId);
  if(idx === -1){ showNotif('Student not found'); return; }
  students[idx].subjects = students[idx].subjects || [];
  students[idx].subjects.push({ title, grade });
  await updateDoc(secRef, { students });
  showNotif('Subject added');
  // refresh list
  openStudentDetail(_currentSectionId, _currentStudentId, studentDetailTitle.innerText.replace('Student: ','') );
  newSubjectTitle.value = ''; newSubjectGrade.value = '';
};

// ---------------- admin modal ----------------
// build or enhance the admin modal ui and implement secure-ish client-side ban logic
if(adminModal){
  // if the modal has no content or minimal content, replace it with a clearer admin login ui
  try{
    adminModal.innerHTML = adminModal.innerHTML && adminModal.innerHTML.trim().length > 40 ? adminModal.innerHTML : `
      <div class="modal-inner" style="max-width:420px;padding:20px;background:#0f1724;color:#e6eef8;border-radius:8px;box-shadow:0 8px 30px rgba(2,6,23,0.6);">
        <button id="closeAdminModalBtn" style="float:right;background:transparent;border:none;color:#fff;font-size:20px;">&times;</button>
        <h2 style="margin-top:0;color:#82b2ff;">Admin Login</h2>
        <div id="adminLoginError" style="color:#ffd2d2;margin-bottom:8px;min-height:18px;"></div>
        <form id="adminLoginForm" style="display:flex;flex-direction:column;gap:8px;">
          <input id="adminUsername" placeholder="Username" autocomplete="username" style="padding:10px;border-radius:6px;border:1px solid #233242;background:#08121a;color:#e6eef8;" />
          <input id="adminPassword" placeholder="Password" type="password" autocomplete="current-password" style="padding:10px;border-radius:6px;border:1px solid #233242;background:#08121a;color:#e6eef8;" />
          <div style="display:flex;justify-content:space-between;align-items:center;margin-top:6px;"><small style="color:#a5b4c8">Secure admin access</small><button type="submit" style="background:#4e8bff;color:#fff;border:none;padding:8px 12px;border-radius:6px;">Sign in</button></div>
        </form>
        <div style="margin-top:10px;color:#b9c7d6;font-size:0.9rem;">Note: multiple failed attempts will temporarily block this client for 24 hours.</div>
      </div>
    `;
  }catch(e){/* ignore dom build errors */}

  // reselect elements (we may have recreated them)
  const closeAdminBtn = document.getElementById('closeAdminModalBtn') || closeAdminModal;
  if(closeAdminBtn) closeAdminBtn.addEventListener('click', ()=>{ adminModal.classList.remove('active'); const err = document.getElementById('adminLoginError'); if(err) err.innerText = ''; });

  const adminLoginErrorEl = document.getElementById('adminLoginError');
  const adminForm = document.getElementById('adminLoginForm');

  // ban helpers (client-side): store in localstorage
  function getBanInfo(){
    const attempts = parseInt(localStorage.getItem('admin_failed_attempts') || '0',10) || 0;
    const expires = parseInt(localStorage.getItem('admin_ban_expires') || '0',10) || 0;
    return { attempts, expires };
  }
  function setBanExpires(ts){ localStorage.setItem('admin_ban_expires', String(ts)); localStorage.setItem('admin_failed_attempts','0'); }
  function setAttempts(n){ localStorage.setItem('admin_failed_attempts', String(n)); }
  function clearBan(){ localStorage.removeItem('admin_ban_expires'); localStorage.removeItem('admin_failed_attempts'); }
  function isBanned(){ const info = getBanInfo(); return info.expires && info.expires > Date.now(); }

  // show ban status in modal if banned
  try{
    if(isBanned()){
      const info = getBanInfo();
      const remaining = Math.max(0, info.expires - Date.now());
      const hrs = Math.floor(remaining/3600000);
      const mins = Math.floor((remaining%3600000)/60000);
      if(adminLoginErrorEl) adminLoginErrorEl.innerText = `Too many failed attempts. Try again in ${hrs}h ${mins}m.`;
      if(adminForm){ Array.from(adminForm.querySelectorAll('input,button')).forEach(i=>i.disabled = true); }
    }
  }catch(e){}

  if(adminForm){
    adminForm.onsubmit = async function(e){
      e.preventDefault();
      const errEl = document.getElementById('adminLoginError');
      if(!errEl) return;
      errEl.innerText = '';

      if(isBanned()){
        const info = getBanInfo();
        const remaining = Math.max(0, info.expires - Date.now());
        const hrs = Math.floor(remaining/3600000);
        const mins = Math.floor((remaining%3600000)/60000);
        errEl.innerText = `Blocked due to repeated failures. Try again in ${hrs}h ${mins}m.`;
        return;
      }

      const username = (document.getElementById('adminUsername')?.value || '').trim();
      const password = document.getElementById('adminPassword')?.value || '';

      // simple hardcoded check (client-side); keep as before but with tracking
  const GOOD_USER = 'kimmy';
  // updated per request
  const GOOD_PASS = 'kimmycute';

      if(username === GOOD_USER && password === GOOD_PASS){
        clearBan();
        adminModal.classList.remove('active');
        showNotif('Admin login successful!');
        renderDashboard({email: 'kimmy@local.admin'}, 'admin');
        // open dashboard or mailbox automatically if requested via url
        setTimeout(()=>{
          try{
            if(window._openAdminDashboardOnNext){ try{ renderAdminDashboard(); }catch(e){} window._openAdminDashboardOnNext = false; }
            if(window._openAdminDashboardOnNextView){ try{ adminRouter(window._openAdminDashboardOnNextView); }catch(e){} window._openAdminDashboardOnNextView = null; }
            if(window._openAdminMessagesOnNextDashboard){ try{ showAdminMailbox(); }catch(e){} window._openAdminMessagesOnNextDashboard = false; }
          }catch(e){}
        }, 300);
        return;
      }

      // failed login: increment attempts; ban after threshold
      try{
        const info = getBanInfo();
        let attempts = info.attempts + 1;
        setAttempts(attempts);
        const THRESH = 5;
        if(attempts >= THRESH){
          const expires = Date.now() + (24 * 60 * 60 * 1000);
          setBanExpires(expires);
          errEl.innerText = 'Too many failed attempts. This client is blocked for 24 hours.';
          if(adminForm) Array.from(adminForm.querySelectorAll('input,button')).forEach(i=>i.disabled = true);
          // log ban to firestore for admin audit (best-effort)
          try{
            await setDoc(doc(db, 'bans', String(Date.now())), { usernameAttempt: username, userAgent: navigator.userAgent, attempts, createdAt: Date.now() });
          }catch(e){}
        } else {
          errEl.innerText = `Invalid credentials. Attempts: ${attempts}/${THRESH}`;
        }
      }catch(e){ errEl.innerText = 'Invalid credentials.'; }
    };
  }
}

function showAdminIfRoute(){
  try{
    const urlParams = new URLSearchParams(window.location.search);
    const rawSearch = window.location.search || '';
    // accept only explicit 'true' for the admin flag
  const adminParam = (urlParams.get('admin') || '');
  const viewParam = (urlParams.get('view') || '').toLowerCase();
  const adminLooksTrue = isAdminFlag(adminParam) || rawSearch.toLowerCase().includes('admin=true=') || rawSearch.toLowerCase().includes('?admin=');
  if(!adminLooksTrue) return;

    const shorthandMatch = rawSearch.match(/[?&]admin\s*=\s*(true)(?:[\/=]([^&]+))?/i);
    const shorthandView = shorthandMatch && shorthandMatch[2] ? shorthandMatch[2].toLowerCase() : null;
    const finalView = shorthandView || viewParam;

    // defensive ui adjustments
    try{ const homeEl = document.getElementById('home'); if(homeEl) homeEl.style.display = 'none'; }catch(e){}
    try{ const dashEl = document.getElementById('dashboard'); if(dashEl) dashEl.style.display = 'block'; }catch(e){}
    try{ const mainHud = document.getElementById('mainHudBoxes'); if(mainHud) mainHud.style.display = 'none'; }catch(e){}

    // show admin login modal so the admin must sign in (username/password)
    try{
      // set flag so successful admin login opens dashboard automatically
      window._openAdminDashboardOnNext = true;
      // capture requested view label (supports ?admin=true/<label> or ?admin=tueu/<label>)
      const raw = window.location.search || '';
      // try path-style first
      const m1 = raw.match(/\?admin\s*=\s*([^&\/]*)\/?(.*)$/i);
      const viewCandidate = m1 && m1[2] ? m1[2] : (urlParams.get('view') || null);
      window._openAdminDashboardOnNextView = viewCandidate ? decodeURIComponent(viewCandidate.replace(/^\//,'')) : null;
      const adm = document.getElementById('adminModal');
      if(adm) adm.classList.add('active');
      else {
        // fallback: render dashboard if admin modal not present
        renderDashboard({email:'admin@local'}, 'admin');
      }
    }catch(e){ console.error('renderDashboard failed', e); }

    // trigger the requested admin subview after a short delay to allow dom wiring
    setTimeout(()=>{
      try{
        const btnText = (finalView || '').toLowerCase();
        if(['messages','mailbox'].includes(btnText)){
          const mailboxBtn = Array.from(document.querySelectorAll('.add-btn')).find(b=>b.innerText && b.innerText.trim().toLowerCase() === 'mailbox');
          if(mailboxBtn) mailboxBtn.click();
        } else if(['approve','approve-parents','approve_parents'].includes(btnText)){
          const approveBtn = document.getElementById('approveUsersBtn'); if(approveBtn) approveBtn.click();
        } else if(['seed','seeddata','seed_data','seed data'].includes(btnText)){
          const seedBtn = document.getElementById('seedDataBtn'); if(seedBtn) seedBtn.click();
        } else if(['sections','viewsections','view_sections'].includes(btnText)){
          const viewSecBtn = document.getElementById('viewSectionsBtn'); if(viewSecBtn) viewSecBtn.click();
        } else if(['students','studentsdashboard','students_dashboard'].includes(btnText)){
          const studBtn = document.getElementById('studentsDashboardBtn'); if(studBtn) studBtn.click();
        } else if(['parents','parentmanagement','parent_management'].includes(btnText)){
          const parentBtn = document.getElementById('viewParentsBtn'); if(parentBtn) parentBtn.click();
        }
      }catch(e){ console.error('admin subview trigger failed', e); }
    }, 300);
  }catch(e){ console.error('showAdminIfRoute error', e); }
}
showAdminIfRoute();

// Admin router: open specific admin subviews based on 'view' (used with ?admin=true&view=...)
function adminRouter(view){
  try{
    let v = (view||'').toString().toLowerCase();
    // support path style: ?admin=true/<label>
    if(!v){
      const raw = window.location.search || '';
      const m = raw.match(/\?admin=\s*true\/?(.*)$/i);
      if(m && m[1]) v = decodeURIComponent(m[1].replace(/^\//,''));
    }
    v = (v||'').toString().toLowerCase();
    if(!v) return;
    // ensure admin dashboard is rendered
    renderDashboard({email:'admin@local'}, 'admin');
    // tiny delay to allow DOM wiring
    setTimeout(()=>{
      if(['approve','approve-parents','approve_parents'].includes(v)){
        document.getElementById('approveUsersBtn')?.click();
      } else if(v === 'mailbox' || v === 'messages'){
        // open mailbox view
        try{ showAdminMailbox(); }catch(e){ console.error(e); }
      } else if(['seed','seeddata','seed_data','seed data'].includes(v)){
        document.getElementById('seedDataBtn')?.click();
      } else if(['sections','viewsections','view_sections','view sections & students'].includes(v)){
        document.getElementById('viewSectionsBtn')?.click();
      } else if(['students','studentsdashboard','students_dashboard','students dashboard'].includes(v)){
        document.getElementById('studentsDashboardBtn')?.click();
      } else if(['parents','parentmanagement','parent_management','parent management'].includes(v)){
        document.getElementById('viewParentsBtn')?.click();
      } else if(v === 'add_learner' || v === 'add learner'){
        document.getElementById('openAddLearnerModalBtn')?.click();
      }
    }, 220);
  }catch(e){ console.error('adminRouter error', e); }
}

// respond to back/forward navigation
window.addEventListener('popstate', (ev)=>{
  try{
    const params = new URLSearchParams(window.location.search);
    const adminParamRaw = params.get('admin') || '';
    // accept flexible admin flags (e.g., 'tueu')
    if(isAdminFlag(adminParamRaw)){
      let view = (params.get('view')||'');
      if(!view){
        const raw = window.location.search || '';
        const m = raw.match(/\?admin\s*=\s*([^&\/]*)\/?(.*)$/i);
        if(m && m[2]) view = decodeURIComponent(m[2].replace(/^\//,''));
      }
      view = (view||'').toString().toLowerCase();
      if(view) adminRouter(view);
      else renderDashboard({email:'admin@local'}, 'admin');
    }
  }catch(e){ console.error('popstate admin handler failed', e); }
});

// wire static login modal buttons from static html if present
const staticLoginAsParent = document.getElementById('loginAsParent');
const staticLoginAsAdmin = document.getElementById('loginAsAdmin');
if(staticLoginAsParent) staticLoginAsParent.onclick = () => { const modal = document.getElementById('loginTypeModal'); if(modal) modal.classList.remove('active'); handleAuth('loginParent'); };
if(staticLoginAsAdmin) staticLoginAsAdmin.onclick = () => { const modal = document.getElementById('loginTypeModal'); if(modal) modal.classList.remove('active'); if(adminModal) adminModal.classList.add('active'); };

// ---------------- auth state & logout ----------------
// ---------------- auth state & logout ----------------
onAuthStateChanged(auth, async (user) => {
  try{
    const openLoginTypeBtnEl = document.getElementById('openLoginTypeBtn');
    const signupWithGoogleBtnEl = document.getElementById('signupWithGoogleBtn');
    const dashActions = document.getElementById('dashActions') || document.getElementById('dashboardTitle');
    if (user) {
      // fetch user role from firestore (if exists)
      let role = null;
      try{
        const snap = await getDoc(doc(db, 'users', user.uid));
        if(snap.exists()) role = snap.data().role || null;
      }catch(e){ console.error('failed to fetch user doc', e); }

      // hide signup/login for signed-in parents
      if(openLoginTypeBtnEl) openLoginTypeBtnEl.style.display = 'none';
      if(signupWithGoogleBtnEl) signupWithGoogleBtnEl.style.display = 'none';

      // show logout button in dashActions
      if(dashActions){
        const logoutBtn = document.createElement('button');
        logoutBtn.innerText = 'Logout';
        logoutBtn.className = 'add-btn';
        logoutBtn.style.width = 'auto';
        logoutBtn.onclick = ()=> logout();
        // clear existing controls then append
        if(dashActions) dashActions.innerHTML = '';
        dashActions.appendChild(logoutBtn);
      }

      // automatically render dashboard if the user is parent or teacher
      if(role === 'parent'){
        renderDashboard(user, 'parent', null, (await getDoc(doc(db,'users',user.uid))).data()?.childIds || null);
      } else if(role === 'teacher'){
        renderDashboard(user, 'teacher');
      } else {
        // leave other roles to manual admin login or public flow
      }
    } else {
      // show home view when signed out
      const dash = document.getElementById('dashboard');
      const home = document.getElementById('home');
      if (dash) dash.style.display = 'none';
      if (home) home.style.display = 'block';
      if(openLoginTypeBtnEl) openLoginTypeBtnEl.style.display = '';
      if(signupWithGoogleBtnEl) signupWithGoogleBtnEl.style.display = '';
      if(dashActions) dashActions.innerHTML = '';
    }
  }catch(e){ console.error('onAuthStateChanged handler failed', e); }
});

function logout(){
  signOut(auth).then(()=>{
    const dash = document.getElementById('dashboard');
    const home = document.getElementById('home');
    if(dash) dash.style.display = 'none';
    if(home) home.style.display = 'block';
    // do not reload the page; keep it client-side
    // window.location.reload();
  }).catch(err=>{
    showNotif('Logout failed');
  });
}

// expose logout to global (so inline onclick can call it)
window.appLogout = logout;

// ---------------- end ----------------
