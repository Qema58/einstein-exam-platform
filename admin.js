/* لوحة التحكم — v2 */
const $ = id => document.getElementById(id);
const KEY = 'a11v2tok';
let TOKEN = localStorage.getItem(KEY) || '';
window.TOKEN = TOKEN;
let ME = null, GROUPS = [], CURRENT = null;

async function api(path, body, method) {
  const opt = { method: method || (body === undefined ? 'GET' : 'POST'), headers: { 'content-type': 'application/json' } };
  if (TOKEN) opt.headers.authorization = 'Bearer ' + TOKEN;
  if (body !== undefined) opt.body = JSON.stringify(body);
  const ac = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ac ? setTimeout(() => ac.abort(), 20000) : null;
  if (ac) opt.signal = ac.signal;
  let r;
  try {
    r = await fetch('/api/v2' + path, opt);
  } catch (e) {
    return { status: 0, ok: false, error: 'network' };
  } finally {
    if (timer) clearTimeout(timer);
  }
  let j = {};
  try { j = await r.json(); } catch (e) {}
  if (r.status === 401 && TOKEN && path !== '/auth/login') sessionExpired();
  return { status: r.status, ok: r.ok, ...j };
}
function sessionExpired() {
  TOKEN = ''; window.TOKEN = '';
  try { localStorage.removeItem(KEY); } catch (e) {}
  const bar = $('ownerTabs'); if (bar) bar.classList.add('hide');
  show('login');
  const m = $('lErr'); if (m) { m.className = 'err'; m.textContent = 'انتهت الجلسة. ادخل تاني بنفس اسم المستخدم وكلمة السر.'; }
}
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const show = id => {
  ['setup', 'login', 'recover', 'owner', 'teacher'].forEach(s => { const el = $(s); if (el) el.classList.toggle('hide', s !== id); });
  if (id === 'setup' || id === 'login' || id === 'recover') {
    ['ownerTabs', 'teacherTabs'].forEach(b => { const el = $(b); if (el) el.classList.add('hide'); });
  }
};

(async function boot() {
  const st = await api('/setup/status');
  if (!st.ownerExists) { show('setup'); $('pill').textContent = 'أول تشغيل'; return; }
  if (TOKEN) { const me = await api('/me'); if (me.ok) return enter(me.user); }
  show('login');
})();

$('sBtn').onclick = async () => {
  const name = $('sName').value.trim(), username = $('sUser').value.trim(), password = $('sPass').value;
  $('sErr').textContent = '';
  if (!name || username.length < 3 || password.length < 8) { $('sErr').textContent = 'اكمل البيانات: اسم، اسم مستخدم 3 حروف، كلمة سر 8 حروف.'; return; }
  const r = await api('/setup/owner', { name, username, password });
  if (!r.ok) { $('sErr').textContent = r.error === 'owner_exists' ? 'فيه حساب مالك بالفعل.' : 'حصلت مشكلة، حاول تاني.'; return; }
  const l = await api('/auth/login', { username, password });
  if (l.ok) { TOKEN = l.token; window.TOKEN = TOKEN; localStorage.setItem(KEY, TOKEN); enter(l.user); }
};

$('lBtn').onclick = async () => {
  const btn = $('lBtn');
  $('lErr').textContent = '';
  const username = $('u').value.trim(), password = $('p').value;
  if (!username || !password) { $('lErr').textContent = 'اكتب اسم المستخدم وكلمة السر'; return; }
  const old = btn.textContent;
  btn.disabled = true; btn.textContent = 'جارٍ التحقق...';
  const back = () => { btn.disabled = false; btn.textContent = old; };
  try {
    const r = await api('/auth/login', { username, password });
    if (!r || !r.ok) {
      $('lErr').textContent = !r || r.error === 'network' ? 'تعذّر الاتصال بالإنترنت. اتأكد من الاتصال وحاول تاني.' :
        r.error === 'throttled' ? 'محاولات كتير غلط. استنى 10 دقايق.' :
        r.error === 'bad_credentials' ? 'اسم المستخدم أو كلمة السر غلط.' : 'حصلت مشكلة، حاول تاني.';
      back();
      return;
    }
    TOKEN = r.token; window.TOKEN = TOKEN; localStorage.setItem(KEY, TOKEN);
    await enter(r.user);
  } catch (e) {
    $('lErr').textContent = 'حصلت مشكلة، حاول تاني.';
  } finally {
    back();
  }
};
$('p').addEventListener('keydown', e => { if (e.key === 'Enter') $('lBtn').click(); });
$('pEye').onclick = () => {
  const i = $('p');
  i.type = i.type === 'password' ? 'text' : 'password';
  $('pEye').textContent = i.type === 'password' ? 'إظهار كلمة السر' : 'إخفاء كلمة السر';
};

/* ---- نسيت كلمة السر (المالك) ---- */
$('forgotBtn').onclick = () => {
  $('rcUser').value = ($('u').value || '').trim();
  $('rcCode').value = ''; $('rcNew').value = ''; $('rcNew2').value = '';
  const m = $('rcMsg'); m.className = 'err'; m.textContent = '';
  show('recover');
};
$('rcBack').onclick = () => { show('login'); };
$('rcSave').onclick = async () => {
  const m = $('rcMsg'); m.className = 'err'; m.textContent = '';
  const username = $('rcUser').value.trim(), code = $('rcCode').value.replace(/\D/g, '');
  const p1 = $('rcNew').value, p2 = $('rcNew2').value;
  if (!username || !code) { m.textContent = 'اكتب اسم المستخدم وكود الاسترجاع'; return; }
  if (p1.length < 8) { m.textContent = 'كلمة السر الجديدة لازم ٨ حروف على الأقل'; return; }
  if (p1 !== p2) { m.textContent = 'كلمتين السر الجداد مش زي بعض'; return; }
  $('rcSave').disabled = true;
  const r = await api('/auth/recover', { username, code, new_password: p1 });
  $('rcSave').disabled = false;
  if (!r.ok) {
    m.textContent = r.error === 'throttled' ? 'محاولات كتير. استنى 10 دقايق وجرّب تاني.' :
      r.error === 'bad_code' ? 'اسم المستخدم أو كود الاسترجاع غلط.' :
      r.error === 'weak_password' ? 'كلمة السر الجديدة لازم ٨ حروف على الأقل.' :
      'حصلت مشكلة، حاول تاني.';
    return;
  }
  show('login');
  $('u').value = r.username || username;
  $('p').value = '';
  const ok = $('lErr'); ok.className = 'err ok';
  ok.textContent = 'تم تعيين كلمة السر. ادخل بكلمة السر الجديدة.';
};

/* ===== تبويبات المالك: تبديل في نفس الصفحة بدون تنقّل ===== */
const O_TABS = ['owner', 'account', 'reports', 'exams', 'teachers'];
function oTab(id) {
  if (O_TABS.indexOf(id) < 0) id = 'owner';
  ['setup', 'login', 'recover', 'teacher', 'review', 'events'].forEach(t => { const el = $(t); if (el) el.classList.add('hide'); });
  O_TABS.forEach(t => { const el = $(t); if (el) el.classList.toggle('hide', t !== id); });
  const bar = $('ownerTabs');
  if (bar) {
    bar.classList.remove('hide');
    bar.querySelectorAll('.tab').forEach(b => b.classList.toggle('on', b.dataset.tab === id));
  }
  const tb = $('teacherTabs'); if (tb) tb.classList.add('hide');
  /* أزرار الرجوع القديمة مش محتاجة مع التبويبات */
  const rb = $('rBack'); if (rb) rb.style.display = 'none';
  const xb = $('exBack'); if (xb) xb.style.display = 'none';
  try { history.replaceState(null, '', '#' + id); } catch (e) {}
  if (id === 'owner' || id === 'teachers') loadOwner();
  else if (id === 'account') accountShow();
  else if (id === 'reports') reportsShow();
  else if (id === 'exams' && window.Builder) { window.Builder.levels(window.LEVELS || []); window.Builder.open(); }
}
document.addEventListener('click', e => {
  const t = e.target && e.target.closest ? e.target.closest('#ownerTabs .tab') : null;
  if (t) { oTab(t.dataset.tab); }
});

/* ================= تبويبات لوحة المدرس ================= */
const T_TABS = ['groups', 'reports', 'exams'];
function tTab(id) {
  if (T_TABS.indexOf(id) < 0) id = 'groups';
  ['setup', 'login', 'recover', 'owner', 'account', 'teachers', 'review', 'events'].forEach(t => { const el = $(t); if (el) el.classList.add('hide'); });
  $('teacher').classList.toggle('hide', id !== 'groups');
  $('reports').classList.toggle('hide', id !== 'reports');
  $('exams').classList.toggle('hide', id !== 'exams');
  const ob = $('ownerTabs'); if (ob) ob.classList.add('hide');
  const bar = $('teacherTabs');
  if (bar) {
    bar.classList.remove('hide');
    bar.querySelectorAll('.tab[data-ttab]').forEach(b => b.classList.toggle('on', b.dataset.ttab === id));
  }
  const rb = $('rBack'); if (rb) rb.style.display = 'none';
  const xb = $('exBack'); if (xb) xb.style.display = 'none';
  try { history.replaceState(null, '', '#' + id); } catch (e) {}
  if (id === 'groups') loadTeacher();
  else if (id === 'reports') reportsShow();
  else if (id === 'exams' && window.Builder) { window.Builder.levels(window.LEVELS || []); window.Builder.open(); }
}
document.addEventListener('click', e => {
  const t = e.target && e.target.closest ? e.target.closest('#teacherTabs .tab[data-ttab]') : null;
  if (t) tTab(t.dataset.ttab);
});

function enter(user) {
  ME = user;
  window.ROLE = user.role;
  if (user.role === 'student') {
    TOKEN = ''; window.TOKEN = ''; localStorage.removeItem(KEY);
    show('login');
    $('lErr').textContent = 'الحساب ده حساب طالب. ادخل من صفحة الطالب: einstein-academy-exams.pages.dev';
    return;
  }
  $('pill').textContent = user.role === 'owner' ? 'المالك' : 'مدرس';
  if (user.role === 'owner') {
    const h = (location.hash || '').replace('#', '');
    oTab(O_TABS.indexOf(h) >= 0 ? h : 'owner');
  } else {
    const bar = $('ownerTabs'); if (bar) bar.classList.add('hide');
    tTab('groups');
  }
}
async function logout() { await api('/auth/logout', {}, 'POST'); TOKEN = ''; localStorage.removeItem(KEY); ['ownerTabs', 'teacherTabs'].forEach(b => { const el = $(b); if (el) el.classList.add('hide'); }); show('login'); }
$('oOut').onclick = logout; $('cOut').onclick = logout;
document.addEventListener('click', e => {
  if (e.target && (e.target.id === 'oExams' || e.target.id === 'cExams')) {
    window.Builder.levels(window.LEVELS || []);
    window.Builder.open();
  }
});

async function loadOwner() {
  const r = await api('/owner/overview');
  if (!r.ok) return;
  TCRED = {};
  LAST_TEACHERS = {};
  r.teachers.forEach(t => { TCRED[t.id] = { username: t.username, password: t.password || '' }; LAST_TEACHERS[t.id] = { name: t.name }; });
  LAST_GROUPS = r.groups || [];
  const lv = await api('/owner/levels');
  window.LEVELS = lv.levels || [];
  $('oStats').innerHTML = [
    ['المدرسون', r.teachers.filter(t => t.role === 'teacher').length],
    ['المجموعات', r.groups.length],
    ['الطلبة', r.counts.students],
    ['النتائج', r.counts.results]
  ].map(([k, v]) => `<div class="st"><b>${v}</b><span>${k}</span></div>`).join('');
  $('oMaster').checked = !!r.masterOpen;
  $('oStopTxt').innerHTML = r.emergencyStop
    ? `متوقف من ${esc(new Date(r.emergencyStop).toLocaleString('ar-EG'))}. <button class="mini" id="oResume">استئناف</button>`
    : 'بيوقف كل المحاولات الجارية وبيحفظ إجاباتها زي ما هي.';

  $('tGrid').innerHTML = '<div class="rgrid-head"><span>المدرس وبيانات الدخول</span><span>الحالة</span><span>إجراءات</span></div>' +
    r.teachers.map(t => `<div class="rgrid-row">
      <div class="rc-main"><b>${esc(t.name)}</b>${t.role === 'owner' ? ' <small>(المالك)</small>' : ''}${t.role === 'owner' ? '' : `
        <div class="cred"><span class="lbl">المستخدم</span><span class="code">${esc(t.username)}</span><button class="mini copy" type="button" data-copy="u" data-id="${t.id}">نسخ</button></div>
        <div class="cred"><span class="lbl">الباسوورد</span><span class="code">${t.password ? esc(t.password) : 'مش محفوظ'}</span>${t.password ? `<button class="mini copy" type="button" data-copy="p" data-id="${t.id}">نسخ</button>` : `<button class="mini" type="button" data-reset="${t.id}">اعمل باسوورد</button>`}</div>`}</div>
      <div class="rc-state ${t.active ? 'on' : 'off'}" data-lbl="الحالة">${t.active ? 'نشط' : 'موقوف'}</div>
      <div class="rc-acts">${t.role === 'owner' ? '' : `<button class="mini" data-reset="${t.id}">باسورد جديد</button><button class="mini" data-active="${t.id}" data-v="${t.active ? 0 : 1}">${t.active ? 'إيقاف' : 'تشغيل'}</button><button class="mini del" data-del="${t.id}">حذف</button>`}</div>
    </div>`).join('');

  $('gGrid').innerHTML = '<div class="rgrid-head"><span>المجموعة والامتحانات المفتوحة</span><span>المدرس</span><span>المستوى</span><span>طلبة</span><span></span></div>' +
    (r.groups.length ? r.groups.map(g => `<div class="rgrid-row">
      <div class="rc-main"><b>${esc(g.name)}</b><div class="gex">${g.open_exams ? 'امتحانات مفتوحة: ' + esc(g.open_exams) : 'مفيش امتحانات مفتوحة'}</div></div>
      <div class="rc-main">${esc(g.teacher_name)}</div>
      <div class="rc-state" data-lbl="المستوى">${esc(g.level_code)}</div>
      <div class="rc-state" data-lbl="طلبة">${g.students}</div>
      <div class="rc-acts"><button class="mini" data-gopen="${g.id}">الطلبة والمواعيد</button></div>
    </div>`).join('')
      : '<div class="rgrid-row"><div class="empty">مفيش مجموعات لسه</div></div>');
  $('gGrid').querySelectorAll('[data-gopen]').forEach(b => b.onclick = async () => {
    show('teacher'); await loadTeacher(); openGroup(+b.dataset.gopen);
  });

  $('tGrid').querySelectorAll('[data-reset]').forEach(b => b.onclick = async () => {
    const x = await api(`/owner/teachers/${b.dataset.reset}/reset`, {});
    if (x.ok) {
      $('tCreds').classList.remove('hide');
      $('tCreds').innerHTML = '<b>اتعمل باسوورد جديد.</b> ظاهر تحت اسم المدرس فوق، ومعاه زرار «نسخ».';
      loadOwner();
    }
  });
  $('tGrid').querySelectorAll('[data-active]').forEach(b => b.onclick = async () => {
    await api(`/owner/teachers/${b.dataset.active}/active`, { active: b.dataset.v === '1' }); loadOwner();
  });
  $('tGrid').querySelectorAll('[data-del]').forEach(b => b.onclick = () => askDelete(+b.dataset.del));
  if ($('oResume')) $('oResume').onclick = async () => {
    /* رفع الإيقاف بيقفل المحاولات على دفعات زي الإيقاف نفسه:
       الطلب الواحد بياخد دفعة صغيرة، والشاشة بتكمّل لحد ما remaining تبقى صفر. */
    let guard = 0, failed = 0, remaining = 0;
    while (guard++ < 500) {
      const r = await api('/owner/emergency-resume', {});
      if (!r || !r.ok) { failed++; if (failed >= 3) break; await new Promise(x => setTimeout(x, 800)); continue; }
      failed = 0;
      remaining = r.remaining || 0;
      if (!r.resumed) continue;
      break;
    }
    loadOwner();
    if (remaining > 0 || failed >= 3)
      alert('رفع الإيقاف اتسجل، بس فيه محاولات لسه بتتقفل. اضغط «رفع الإيقاف» تاني لحد ما العدد يخلص.');
  };
}
$('oMaster').onchange = async e => { await api('/owner/master', { open: e.target.checked }); };
$('oStop').onclick = async () => {
  if (!confirm('إيقاف طارئ لكل المحاولات الجارية؟')) return;
  /* الإيقاف بيقفل المحاولات على دفعات صغيرة عشان الطلب مايعديش حدود D1.
     لو دفعة فشلت (شبكة أو سيرفر) بنكمّل من اللي بعدها بدل ما نقف،
     وفي الآخر بنقول للمستخدم إذا كان فيه محاولات لسه. */
  let guard = 0, failed = 0, remaining = 0;
  while (guard++ < 500) {
    const r = await api('/owner/emergency-stop', {});
    if (!r || !r.ok) { failed++; if (failed >= 3) break; await new Promise(x => setTimeout(x, 800)); continue; }
    failed = 0;
    remaining = r.remaining || 0;
    if (!remaining) break;
  }
  loadOwner();
  if (remaining > 0 || failed >= 3)
    alert('الإيقاف اتسجل، بس فيه محاولات لسه بتتقفل. اضغط «إيقاف طارئ» تاني لحد ما العدد يخلص.');
};
$('tAddBtn').onclick = () => {
  const box = $('tAddBox');
  box.classList.toggle('hide');
  $('ntMsg').textContent = '';
  if (!box.classList.contains('hide')) $('ntName').focus();
};
$('ntCancel').onclick = () => {
  $('tAddBox').classList.add('hide');
  $('ntName').value = '';
  $('ntMsg').textContent = '';
};
$('ntAdd').onclick = async () => {
  const m = $('ntMsg'); m.className = 'err'; m.textContent = '';
  const name = $('ntName').value.trim();
  if (!name) { m.textContent = 'اكتب اسم المدرس الأول'; return; }
  $('ntAdd').disabled = true;
  const r = await api('/owner/teachers', { name });
  $('ntAdd').disabled = false;
  if (!r.ok) {
    m.textContent = r.error === 'bad_input' ? 'اكتب اسم المدرس الأول' :
      r.status === 403 ? 'الحساب ده مش مالك.' : 'مقدرتش أضيف المدرس، حاول تاني.';
    return;
  }
  $('ntName').value = '';
  $('tAddBox').classList.add('hide');
  $('tCreds').classList.remove('hide');
  $('tCreds').innerHTML = `<b>اتضاف ${esc(r.teacher.name)}.</b> اسم المستخدم والباسوورد بتوعه تحت في الجدول، ومعاهم زرار «نسخ».`;
  loadOwner();
};

async function loadTeacher() {
  const r = await api('/teacher/overview');
  if (!r.ok) return;
  GROUPS = r.groups;
  window.LEVELS = r.levels || [];
  const strip = $('lockStrip');
  if (strip) {
    strip.innerHTML = [
      ['المفتاح العام (المالك)', r.masterOpen ? 'open' : 'closed', r.masterOpen ? 'مفتوح' : 'مقفول'],
      ['مواعيد المجموعات', 'open', 'كل مجموعة بموعدها'],
      ['الإيقاف الطارئ', r.emergencyStop ? 'stop' : 'open', r.emergencyStop ? 'شغال — الامتحانات واقفة' : 'مفيش']
    ].map(([k, c, v]) => `<span class="pill ${c}">${k}: ${v}</span>`).join('');
  }
  $('gLevel').innerHTML = (r.groupLevels || []).map(l => `<option value="${l.id}">${esc(l.code)}</option>`).join('');
  $('gList').innerHTML = '<tr><th>المجموعة</th><th>المستوى</th><th>طلبة</th><th></th></tr>' +
    (r.groups.length ? r.groups.map(g => `<tr><td>${esc(g.name)}</td><td>${esc(g.level_code)}</td>
      <td>${g.students}</td><td><button class="mini" data-open="${g.id}">الطلبة</button></td></tr>`).join('')
      : '<tr><td colspan="4" class="empty">لسه مفيش مجموعات — اعمل أول مجموعة</td></tr>');
  $('gList').querySelectorAll('[data-open]').forEach(b => b.onclick = () => openGroup(+b.dataset.open));
  $('groupCard').classList.add('hide');
}
$('gAddBtn').onclick = () => {
  const box = $('gAddBox');
  box.classList.toggle('hide');
  $('gMsg').textContent = '';
  if (!box.classList.contains('hide')) $('gName').focus();
};
$('gCancel').onclick = () => {
  $('gAddBox').classList.add('hide');
  $('gName').value = '';
  $('gMsg').textContent = '';
};
$('gAdd').onclick = async () => {
  const msg = $('gMsg');
  msg.className = 'err'; msg.textContent = '';
  const name = $('gName').value.trim(), group_level_id = +$('gLevel').value;
  if (!name) { msg.textContent = 'اكتب اسم المجموعة الأول'; return; }
  if (!group_level_id) { msg.textContent = 'اختار المستوى'; return; }
  $('gAdd').disabled = true;
  const r = await api('/teacher/groups', { name, group_level_id });
  $('gAdd').disabled = false;
  if (!r.ok) {
    msg.textContent = r.error === 'bad_level' ? 'اختار مستوى صحيح' : 'مقدرتش أعمل المجموعة، حاول تاني.';
    return;
  }
  $('gName').value = '';
  $('gAddBox').classList.add('hide');
  await loadTeacher();
  const note = document.createElement('div');
  note.className = 'note';
  note.textContent = 'اتعملت مجموعة «' + r.group.name + '». ادخل عليها من الجدول عشان تضيف الطلبة.';
  const card = $('gAddBox').parentNode;
  if (card) card.insertBefore(note, $('gAddBox'));
  setTimeout(() => note.remove(), 8000);
};

/* ---- Cairo <-> UTC helpers (the panel speaks Cairo time, the DB stores UTC) ---- */
const CAIRO_FMT = new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', hour12: false,
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
function cairoParts(date) {
  const o = {};
  CAIRO_FMT.formatToParts(date).forEach(p => { if (p.type !== 'literal') o[p.type] = p.value; });
  return o;
}
/* التواريخ في البانل بتتعرض بتوقيت القاهرة، مش UTC زي ما هي مخزّنة. */
const CAIRO_DISP = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
function cairoStamp(iso, withTime) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso);
  const o = {};
  CAIRO_DISP.formatToParts(d).forEach(p => { if (p.type !== 'literal') o[p.type] = p.value; });
  const day = o.year + '-' + o.month + '-' + o.day;
  return withTime ? day + ' ' + o.hour + ':' + o.minute : day;
}
function cairoToUtc(localStr) {
  if (!localStr) return '';
  const base = Date.parse(localStr.length === 16 ? localStr + ':00Z' : localStr + 'Z');
  if (isNaN(base)) return '';
  let utc = base;
  for (let i = 0; i < 2; i++) {
    const p = cairoParts(new Date(utc));
    const asCairo = Date.UTC(+p.year, +p.month - 1, +p.day, (+p.hour) % 24, +p.minute, +p.second);
    utc = base - (asCairo - utc);
  }
  return new Date(utc).toISOString();
}
function utcToCairoInput(iso) {
  if (!iso) return '';
  const p = cairoParts(new Date(iso));
  return `${p.year}-${p.month}-${p.day}T${String((+p.hour) % 24).padStart(2, '0')}:${p.minute}`;
}
function cairoLabel(iso) {
  if (!iso) return '';
  const p = cairoParts(new Date(iso));
  return `${p.day}/${p.month}/${p.year} · ${String((+p.hour) % 24).padStart(2, '0')}:${p.minute}`;
}

let STUDENTS = [], PWEDIT = null;

function suggestPassword() {
  const chars = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const buf = new Uint8Array(8);
  (window.crypto || {}).getRandomValues ? window.crypto.getRandomValues(buf) : buf.forEach((_, i) => buf[i] = Math.floor(Math.random() * 256));
  return [...buf].map(b => chars[b % chars.length]).join('');
}

function renderStudents() {
  const rows = STUDENTS || [];
  SREC = {};
  rows.forEach(s => { SREC[s.id] = { username: s.username, password: s.password || '' }; });
  $('sTbl').innerHTML = '<div class="rgrid-head"><span>الطالب وبيانات الدخول</span><span>الحالة</span><span>إجراءات</span></div>' +
    (rows.length ? rows.map(s => `<div class="rgrid-row" data-row="${s.id}">
      <div class="rc-main"><b>${esc(s.name)}</b>
        <div class="cred"><span class="lbl">المستخدم</span><span class="code">${esc(s.username)}</span><button class="mini copy" type="button" data-scopy="u" data-sid="${s.id}">نسخ</button></div>
        <div class="cred"><span class="lbl">الباسوورد</span><span class="code">${s.password ? esc(s.password) : 'مش محفوظ'}</span>${s.password ? `<button class="mini copy" type="button" data-scopy="p" data-sid="${s.id}">نسخ</button>` : '<span class="cred-none">—</span>'}</div>
        ${PWEDIT === s.id ? `<div class="pwedit">
          <label class="f" for="pw-${s.id}">اكتب الباسوورد اللي انت عايزه</label>
          <input class="t pw-in" id="pw-${s.id}" type="text" dir="ltr" autocomplete="off" spellcheck="false" placeholder="6 حروف على الأقل">
          <div class="pwbtns">
            <button class="b small" type="button" data-pwsave="${s.id}">حفظ الباسوورد</button>
            <button class="mini" type="button" data-pwsug="${s.id}">اقترح واحد</button>
            <button class="mini ghost" type="button" data-pwcancel="${s.id}">إلغاء</button>
          </div>
          <div class="err pw-msg" id="pwmsg-${s.id}"></div>
        </div>` : ''}
      </div>
      <div class="rc-state ${s.active ? 'on' : 'off'}" data-lbl="الحالة">${s.active ? 'نشط' : 'موقوف'}</div>
      <div class="rc-acts"><button class="mini" data-asg="${s.id}" data-nm="${esc(s.name)}">امتحانات</button>
      <button class="mini" data-pwnew="${s.id}">باسورد جديد</button>
      <button class="mini" data-a="${s.id}" data-v="${s.active ? 0 : 1}">${s.active ? 'إيقاف' : 'تشغيل'}</button></div>
    </div>`).join('')
      : '<div class="rgrid-row"><div class="empty">مفيش طلبة في المجموعة</div></div>');

  $('sTbl').querySelectorAll('[data-asg]').forEach(b => b.onclick = () => openAssignments(+b.dataset.asg, b.dataset.nm));
  $('sTbl').querySelectorAll('[data-a]').forEach(b => b.onclick = async () => {
    await api(`/teacher/students/${b.dataset.a}/active`, { active: b.dataset.v === '1' }); openGroup(CURRENT && CURRENT.id);
  });
  $('sTbl').querySelectorAll('[data-pwnew]').forEach(b => b.onclick = () => {
    PWEDIT = +b.dataset.pwnew;
    renderStudents();
    const inp = $('pw-' + PWEDIT); if (inp) inp.focus();
  });
  $('sTbl').querySelectorAll('[data-pwsug]').forEach(b => b.onclick = () => {
    const inp = $('pw-' + b.dataset.pwsug);
    if (inp) { inp.value = suggestPassword(); inp.focus(); }
  });
  $('sTbl').querySelectorAll('[data-pwcancel]').forEach(b => b.onclick = () => { PWEDIT = null; renderStudents(); });
  $('sTbl').querySelectorAll('[data-pwsave]').forEach(b => b.onclick = async () => {
    const sid = +b.dataset.pwsave;
    const inp = $('pw-' + sid), msg = $('pwmsg-' + sid);
    const pw = inp ? inp.value.trim() : '';
    if (!pw) { msg.className = 'err pw-msg'; msg.textContent = 'اكتب الباسوورد الأول'; inp && inp.focus(); return; }
    if (pw.length < 6) { msg.className = 'err pw-msg'; msg.textContent = 'الباسوورد لازم 6 حروف على الأقل'; inp && inp.focus(); return; }
    msg.className = 'pw-msg'; msg.textContent = 'بيتحفظ...';
    b.disabled = true;
    const x = await api(`/teacher/students/${sid}/reset`, { password: pw });
    b.disabled = false;
    if (!x.ok) {
      msg.className = 'err pw-msg';
      msg.textContent = x.error === 'bad_password' ? 'الباسوورد قصير أوي — 6 حروف على الأقل' : 'مقدرتش أحفظ الباسوورد، حاول تاني.';
      return;
    }
    PWEDIT = null;
    const row = STUDENTS.find(s => s.id === sid);
    if (row) row.password = x.password || pw;
    renderStudents();
  });
}

/* لون ثابت لكل مجموعة — بيتغير فورًا لما يفتح مجموعة تانية */
const GACCENTS = [
  ['#8E1B1B', '#F4B400'],
  ['#14573F', '#7FD1B9'],
  ['#1B3E75', '#8CBBF2'],
  ['#55236B', '#C89BE0'],
  ['#7A4408', '#F0B27A'],
  ['#0D5261', '#7FD3E2'],
  ['#6B1B33', '#E895AE'],
  ['#3B4A16', '#BCD182']
];
function paintGroupFrame(g) {
  const frame = $('gFrame'); if (!frame) return;
  const a = GACCENTS[(g ? +g.id : 0) % GACCENTS.length];
  frame.style.setProperty('--gaccent', a[0]);
  frame.style.setProperty('--gaccent-line', a[1]);
  /* إعادة تشغيل الأنيميشن عشان التغيير يبان */
  frame.style.animation = 'none';
  void frame.offsetWidth;
  frame.style.animation = '';
  const bits = [];
  if (g && g.level_code) bits.push('المستوى ' + g.level_code);
  if (g && g.students != null) bits.push((+g.students || 0) + ' طالب');
  $('gMeta').textContent = bits.join(' · ');
}

async function openGroup(id) {
  CURRENT = GROUPS.find(g => g.id === id);
  const r = await api(`/teacher/groups/${id}/students`);
  if (!r.ok) return;
  $('gTitle').textContent = (r.group && r.group.name) || (CURRENT ? CURRENT.name : 'المجموعة');
  paintGroupFrame(CURRENT || (r.group ? { id: r.group.id, name: r.group.name } : null));
  $('groupCard').classList.remove('hide');
  try { $('groupCard').scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (x) { $('groupCard').scrollIntoView(); }
  $('sCreds').classList.add('hide');
  STUDENTS = r.students || [];
  PWEDIT = null;
  renderStudents();
  loadGroupExams(id);
  loadSessions(id);
}

async function loadGroupExams(gid) {
  const box = $('geList');
  if (!box) return;
  const r = await api(`/teacher/groups/${gid}/exams`);
  if (!r.ok) { box.innerHTML = '<div class="empty">مقدرتش أجيب امتحانات المجموعة.</div>'; return; }
  const exams = r.exams || [];
  box.innerHTML = exams.length ? exams.map(e => `<div class="gexamcard">
      <div class="gexam-main">
        <b>${esc(e.title_de)}</b>
        <div class="gexam-meta">
          <span class="gchip">${esc(e.code)}</span>
          <span class="gchip">${e.duration_min || 60} دقيقة</span>
          <span class="gchip ${e.open ? 'on' : 'off'}">${e.open ? 'مفتوح للمجموعة دي' : 'مقفول للمجموعة دي'}</span>
        </div>
      </div>
      <label class="switch"><input type="checkbox" data-ge="${e.id}" ${e.open ? 'checked' : ''}><span class="slider"></span></label>
    </div>`).join('') : '<div class="empty">مفيش امتحان منشور لسه. اعمل امتحان من تاب الامتحانات الأول.</div>';
  box.querySelectorAll('[data-ge]').forEach(cb => cb.onchange = async () => {
    const x = await api(`/teacher/groups/${gid}/exams`, { exam_id: +cb.dataset.ge, open: cb.checked });
    const msg = $('geMsg');
    if (msg) { msg.className = 'bld-msg ' + (x.ok ? 'ok' : 'err'); msg.textContent = x.ok ? 'اتحفظ.' : 'مقدرتش أحفظ، حاول تاني.'; }
    loadGroupExams(gid);
  });
}

function sessStatus(row, nowIso) {
  if (row.closed_at) return ['closed', 'مقفول'];
  const now = Date.parse(nowIso), opens = Date.parse(row.opens_at_utc), latest = Date.parse(row.latest_start_utc);
  if (now < opens) return ['soon', 'هيفتح ' + cairoLabel(row.opens_at_utc)];
  if (now <= latest) return ['open', 'مفتوح دلوقتي'];
  return ['late', 'انتهى وقت البدء'];
}

async function loadSessions(gid) {
  const r = await api(`/teacher/groups/${gid}/sessions`);
  if (!r.ok) return;
  $('sessExam').innerHTML = (r.exams || []).map(e => `<option value="${e.id}">${esc(e.title_de)} · v${e.current_version}</option>`).join('')
    || '<option value="">مفيش امتحان منشور</option>';
  const rows = r.sessions || [];
  $('sessList').innerHTML = rows.length ? rows.map(x => {
    const [cls, label] = sessStatus(x, r.now);
    return `<div class="sessrow">
      <div>
        <div class="sname">${esc(x.title_de)} <span class="pill ${cls}">${esc(label)}</span></div>
        <div class="stime">يفتح ${cairoLabel(x.opens_at_utc)} · آخر بداية ${cairoLabel(x.latest_start_utc)} · ${x.duration_min} دقيقة<br>
        ${x.attempts} بدأوا · ${x.submitted} سلّموا</div>
      </div>
      <div class="sacts">
        ${x.closed_at ? `<button class="bld-btn bld-btn-ghost" data-reopen="${x.id}">إعادة فتح</button>`
          : `<button class="bld-btn bld-btn-danger" data-close="${x.id}">قفل الموعد</button>`}
      </div>
    </div>`;
  }).join('') : '<div class="empty">مفيش مواعيد للمجموعة دي لسه</div>';
  $('sessList').querySelectorAll('[data-close]').forEach(b => b.onclick = async () => {
    await api(`/teacher/sessions/${b.dataset.close}/close`, {}); loadSessions(gid);
  });
  $('sessList').querySelectorAll('[data-reopen]').forEach(b => b.onclick = async () => {
    await api(`/teacher/sessions/${b.dataset.reopen}/reopen`, {}); loadSessions(gid);
  });
}

$('sessAdd').onclick = async () => {
  const gid = CURRENT && CURRENT.id;
  if (!gid) return;
  const exam_id = +$('sessExam').value || 0;
  const opens_at_utc = cairoToUtc($('sessOpens').value);
  const latest_start_utc = cairoToUtc($('sessLatest').value);
  const duration_min = +$('sessDur').value || 60;
  const msg = $('sessMsg');
  if (!exam_id) { msg.className = 'bld-msg err'; msg.textContent = 'اختار امتحان منشور الأول'; return; }
  if (!opens_at_utc || !latest_start_utc) { msg.className = 'bld-msg err'; msg.textContent = 'اكتب وقت الفتح وآخر بداية'; return; }
  msg.className = 'bld-msg'; msg.textContent = 'بيتحفظ...';
  const r = await api(`/teacher/groups/${gid}/sessions`, { exam_id, opens_at_utc, latest_start_utc, duration_min });
  if (r.ok) {
    msg.className = 'bld-msg ok';
    msg.textContent = `تم فتح الموعد: يفتح ${cairoLabel(opens_at_utc)} · آخر بداية ${cairoLabel(latest_start_utc)}`;
    $('sessOpens').value = ''; $('sessLatest').value = '';
    loadSessions(gid);
  } else {
    msg.className = 'bld-msg err';
    msg.textContent = r.detail || (r.error === 'bad_window' ? 'آخر بداية قبل وقت الفتح' : 'مقدرتش أحفظ الموعد');
  }
};
$('gBack').onclick = () => {
  $('groupCard').classList.add('hide');
  if (window.ROLE === 'owner') { show('owner'); loadOwner(); } else { loadTeacher(); }
};
$('sAdd').onclick = async () => {
  const list = $('sList').value.trim();
  if (!list || !CURRENT) return;
  const r = await api(`/teacher/groups/${CURRENT.id}/students`, { list });
  if (r.ok && r.created.length) {
    $('sList').value = '';
    creds($('sCreds'), r.created);
    openGroup(CURRENT.id);
  }
};

function creds(box, rows) {
  box.classList.remove('hide');
  box.innerHTML = '<b>بيانات الدخول — بتظهر مرة واحدة بس، انسخها أو اطبعها دلوقتي.</b>' +
    '<table><tr><th>الاسم</th><th>اسم المستخدم</th><th>كلمة السر</th></tr>' +
    rows.map(r => `<tr><td>${esc(r.name)}</td><td class="code">${esc(r.username)}</td><td class="code">${esc(r.password)}</td></tr>`).join('') +
    '</table>';
}

/* ===== قوايم منسدلة على ستايل الموقع بدل قوايم المتصفح ===== */
function enhanceSelect(sel) {
  if (sel.dataset.csel) return;
  sel.dataset.csel = '1';
  const wrap = document.createElement('span');
  wrap.className = 'csel';
  sel.parentNode.insertBefore(wrap, sel);
  wrap.appendChild(sel);
  sel.classList.add('csel-native');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'csel-btn';
  btn.innerHTML = '<span class="csel-txt"></span><i class="csel-arw"></i>';
  const list = document.createElement('div');
  list.className = 'csel-list hide';
  wrap.appendChild(btn);
  wrap.appendChild(list);
  const txt = btn.querySelector('.csel-txt');
  const sync = () => {
    const o = sel.options[sel.selectedIndex];
    txt.textContent = o ? o.textContent : '';
    list.innerHTML = [...sel.options].map((op, i) =>
      `<button type="button" class="csel-opt${op.selected ? ' on' : ''}" data-i="${i}">${esc(op.textContent)}</button>`).join('');
  };
  const close = () => { list.classList.add('hide'); wrap.classList.remove('open'); };
  btn.onclick = e => {
    e.stopPropagation();
    const willOpen = list.classList.contains('hide');
    document.querySelectorAll('.csel-list').forEach(l => l.classList.add('hide'));
    document.querySelectorAll('.csel.open').forEach(w => w.classList.remove('open'));
    if (willOpen) { sync(); list.classList.remove('hide'); wrap.classList.add('open'); }
  };
  list.onclick = e => {
    const b = e.target.closest('.csel-opt');
    if (!b) return;
    e.stopPropagation();
    sel.selectedIndex = +b.dataset.i;
    sync(); close();
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  };
  new MutationObserver(sync).observe(sel, { childList: true, subtree: true, attributes: true });
  sync();
}
function enhanceSelects(root) {
  (root || document).querySelectorAll('select').forEach(enhanceSelect);
}
enhanceSelects();
new MutationObserver(() => enhanceSelects()).observe(document.body, { childList: true, subtree: true });
document.addEventListener('click', () => {
  document.querySelectorAll('.csel-list').forEach(l => l.classList.add('hide'));
  document.querySelectorAll('.csel.open').forEach(w => w.classList.remove('open'));
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    document.querySelectorAll('.csel-list').forEach(l => l.classList.add('hide'));
    document.querySelectorAll('.csel.open').forEach(w => w.classList.remove('open'));
  }
});

/* ===== حذف مدرس: تأكيد قبل التنفيذ ===== */
let LAST_GROUPS = [];
let LAST_TEACHERS = {};
function askDelete(id) {
  const btn = document.querySelector(`#tGrid [data-del="${id}"]`);
  if (!btn) return;
  const line = btn.closest('.rgrid-row');
  if (!line) return;
  if (line.nextElementSibling && line.nextElementSibling.classList.contains('del-confirm')) return;
  const t = LAST_TEACHERS[id] || {};
  const gs = (LAST_GROUPS || []).filter(g => g.teacher_id === id);
  const students = gs.reduce((a, g) => a + (+g.students || 0), 0);
  const box = document.createElement('div');
  box.className = 'del-confirm';
  box.innerHTML = `<b>تحذف ${esc(t.name || 'المدرس ده')}؟</b>
    <div class="dcl">${gs.length
      ? `هيتحذف المدرس، و${gs.length} مجموعة بتاعته هتتقفل وتختفي (${gs.map(g => esc(g.name)).join('، ')}). ${students} طالب هيتشالوا من المجموعات، بس حساباتهم ونتايجهم القديمة زي ما هي.`
      : 'المدرس مالوش مجموعات، فمفيش طلبة هيتأثروا.'}</div>
    <div class="btnrow"><button class="b" id="delYes" type="button">أيوه، احذفه</button><button class="b ghost" id="delNo" type="button">إلغاء</button></div>
    <div class="err" id="delMsg"></div>`;
  line.parentNode.insertBefore(box, line.nextSibling);
  box.querySelector('#delNo').onclick = () => box.remove();
  box.querySelector('#delYes').onclick = async () => {
    const y = box.querySelector('#delYes');
    y.disabled = true;
    const r = await api(`/owner/teachers/${id}/delete`, { confirm: true });
    if (!r.ok) {
      y.disabled = false;
      box.querySelector('#delMsg').textContent = 'مقدرتش أحذف المدرس، حاول تاني.';
      return;
    }
    box.remove();
    $('tCreds').classList.remove('hide');
    $('tCreds').innerHTML = `<b>اتحذف ${esc(r.deleted.name)}.</b>` +
      (r.deleted.groups
        ? ` ${r.deleted.groups} مجموعة بتاعته اتقفلت، و${r.deleted.members} طالب اتشالوا منها. حسابات الطلبة ونتايجهم زي ما هي.`
        : ' مكنش ليه مجموعات.');
    loadOwner();
  };
}

/* ===== نسخ بيانات الدخول من جدول المدرسين ===== */
let TCRED = {};
let SREC = {};
async function copyText(txt, btn, near) {
  let ok = false;
  try { await navigator.clipboard.writeText(txt); ok = true; } catch (e) { ok = false; }
  if (!ok) {
    const ta = document.createElement('textarea');
    ta.value = txt;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed'; ta.style.top = '-1000px'; ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select(); ta.setSelectionRange(0, txt.length);
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.remove();
  }
  const old = btn.textContent;
  btn.textContent = ok ? 'اتنسخ ✓' : 'اختار وانسخ';
  btn.classList.toggle('done', ok);
  if (!ok && near) {
    try {
      const rg = document.createRange();
      rg.selectNodeContents(near);
      const sel = window.getSelection();
      sel.removeAllRanges(); sel.addRange(rg);
    } catch (e) {}
  }
  setTimeout(() => { btn.textContent = old; btn.classList.remove('done'); }, 1600);
}
document.addEventListener('click', e => {
  const b = e.target && e.target.closest ? e.target.closest('[data-copy]') : null;
  if (!b) return;
  const rec = TCRED[b.dataset.id] || {};
  const txt = b.dataset.copy === 'p' ? rec.password : rec.username;
  if (!txt) return;
  copyText(txt, b, b.parentNode ? b.parentNode.querySelector('.code') : null);
});
document.addEventListener('click', e => {
  const b = e.target && e.target.closest ? e.target.closest('[data-scopy]') : null;
  if (!b) return;
  const rec = SREC[b.dataset.sid] || {};
  const txt = b.dataset.scopy === 'p' ? rec.password : rec.username;
  if (!txt) return;
  copyText(txt, b, b.parentNode ? b.parentNode.querySelector('.code') : null);
});


/* ================= phase 7: التقارير ================= */
let R_REPORT = null;
function reportsShow() {
  ['setup','login','owner','teacher','exams','account'].forEach(id => { const el = $(id); if (el) el.classList.add('hide'); });
  $('reports').classList.remove('hide');
  loadReports(true);
}
async function loadReports(first) {
  if (first) {
    const f = await api('/reports/filters');
    if (f.ok) {
      $('rGroup').innerHTML = '<option value="">كل المجموعات</option>' + f.groups.map(g => `<option value="${g.id}">${esc(g.name)}</option>`).join('');
      $('rLevel').innerHTML = '<option value="">كل المستويات</option>' + f.levels.map(l => `<option value="${l.id}">${esc(l.code)}</option>`).join('');
      $('rExam').innerHTML = '<option value="">كل الامتحانات</option>' + f.exams.map(e => `<option value="${e.id}">${esc(e.title_de)}</option>`).join('');
      if (f.teachers && f.teachers.length) {
        $('rTeacher').innerHTML = '<option value="">كل المدرسين</option>' + f.teachers.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('');
      } else if ($('rTeacherWrap')) {
        $('rTeacherWrap').classList.add('hide');
      }
    }
  }
  const q = new URLSearchParams();
  [['group_id','rGroup'],['exam_id','rExam'],['level_id','rLevel'],['teacher_id','rTeacher']].forEach(([k,id]) => {
    const v = $(id) && $(id).value; if (v) q.set(k, v);
  });
  const r = await api('/reports/summary' + (q.toString() ? '?' + q.toString() : ''));
  if (!r.ok) return;
  R_REPORT = r;
  const s = r.stats || {};
  /* المتوسط وأعلى/أقل درجة ونسبة النجاح على النتائج المعتمدة بس */
  $('rStats').innerHTML = [
    ['معتمدة', s.approved || 0], ['مستنية تصحيح', s.pending || 0],
    ['متوسط المعتمد', (s.avg_pct || 0) + '%'], ['أعلى معتمد', (s.best || 0) + '%'],
    ['أقل معتمد', (s.worst || 0) + '%'], ['ناجح (60%+)', s.passed || 0]
  ].map(([k, v]) => `<div class="st"><b>${v}</b><span>${k}</span></div>`).join('');
  const pend = (r.rows || []).filter(x => +x.pending_review === 1);
  if ($('rPendingN')) $('rPendingN').textContent = pend.length;
  if ($('rPendingBtn')) {
    $('rPendingBtn').disabled = !pend.length;
    $('rPendingBtn').onclick = () => { if (pend.length) reviewShow(pend[0].id); };
  }
  $('rTbl').innerHTML = '<tr><th>الطالب</th><th>الامتحان</th><th>المجموعة</th><th>المدرس</th><th>الدرجة</th><th>النسبة</th><th>التنبيهات</th><th>التاريخ</th><th></th></tr>' +
    ((r.rows || []).length ? r.rows.map(x => `<tr>
      <td>${esc(x.student_name)}${(+x.attempt_no > 1) ? ' <small>· محاولة ' + (+x.attempt_no) + '</small>' : ''}${(+x.pending_review === 1) ? ' <small>(مستني تصحيح)</small>' : ''}${(+x.retake_allowed === 1) ? ' <small class="on">· إعادة مفتوحة</small>' : ''}</td>
      <td>${esc(x.title_de)}</td><td>${esc(x.group_name || '—')}</td>
      <td>${esc(x.teacher_name || '—')}</td>
      <td class="code">${(+x.pending_review === 1) ? '— / ' + x.total : x.score + ' / ' + x.total}</td>
      <td class="${(+x.pending_review === 1) ? '' : ((+x.pct) >= 60 ? 'on' : 'off')}">${(+x.pending_review === 1) ? '—' : x.pct + '%'}</td>
      <td class="code">${(+x.copy_hits || 0) + (+x.leave_hits || 0)}</td>
      <td class="code">${esc(cairoStamp(x.submitted_at, false))}</td>
      <td style="white-space:nowrap">${(+x.pending_review === 1) ? `<button class="mini" data-rv="${x.id}">تصحيح</button> ` : `<button class="mini" data-pdf="${x.id}">PDF</button> `}<button class="mini" data-ev="${x.attempt_id}">الأحداث</button>${(+x.pending_review === 1 || +x.retake_allowed === 1) ? '' : ` <button class="mini" data-retake="${x.student_id}:${x.exam_id}:${x.version_id || ''}" data-ver="${x.exam_version || ''}">فتح إعادة</button>`}${(+x.pending_review === 0 && !(+x.review_released === 1)) ? ` <button class="mini" data-release="${x.id}">فتح المراجعة</button>` : ''}${(+x.review_released === 1) ? ' <small class="on">· المراجعة مفتوحة</small>' : ''}</td></tr>`).join('')
      : '<tr><td colspan="9" class="empty">مفيش نتائج بالفلاتر دي</td></tr>');
  $('rTbl').querySelectorAll('[data-pdf]').forEach(b => b.onclick = () => reportPdf(+b.dataset.pdf, b));
  loadLive();
  $('rTbl').querySelectorAll('[data-rv]').forEach(b => b.onclick = () => reviewShow(+b.dataset.rv));
  $('rTbl').querySelectorAll('[data-ev]').forEach(b => b.onclick = () => eventsShow(+b.dataset.ev));
  bindRetake($('rTbl'));
  bindRelease($('rTbl'));
  /* محاولات ملغاة: الطالب بدأ امتحان تاني من غير ما يجيب حاجة — مالهاش نتيجة، والمدرس بس يفتح إعادة */
  const ab = r.abandoned || [];
  if ($('rAbandN')) $('rAbandN').textContent = ab.length;
  if ($('rAband')) {
    $('rAband').innerHTML = '<tr><th>الطالب</th><th>الامتحان</th><th>المحاولة</th><th>اتلغت امتى</th><th></th></tr>' +
      (ab.length ? ab.map(x => `<tr>
        <td>${esc(x.student_name)} <small>${esc(x.student_code || '')}</small></td>
        <td>${esc(x.title_de)}</td>
        <td class="code">${+x.attempt_no || 1}</td>
        <td class="code">${esc(cairoStamp(x.abandoned_at, true))}</td>
        <td style="white-space:nowrap"><button class="mini" data-retake="${x.student_id}:${x.exam_id}:${x.version_id || ''}">فتح إعادة</button> <button class="mini" data-ev="${x.attempt_id}">الأحداث</button></td></tr>`).join('')
        : '<tr><td colspan="5" class="empty">مفيش محاولات ملغاة</td></tr>');
    bindRetake($('rAband'));
    bindRelease($('rAband'));
    $('rAband').querySelectorAll('[data-ev]').forEach(b => b.onclick = () => eventsShow(+b.dataset.ev));
  }
  /* فتح المراجعة للطالب: المدرس بيقول صريح إن الطالب يشوف الإجابات الصح،
     وبعد كده مفيش إعادة على نفس النسخة. */
  function bindRelease(scope) {
    if (!scope) return;
    scope.querySelectorAll('[data-release]').forEach(b => b.onclick = async () => {
      const rid = +b.dataset.release;
      if (!confirm('تفتح المراجعة للطالب؟ هيشوف الإجابات الصح، وبعد كده مفيش إعادة على نفس النسخة — أي إعادة لازم تكون بنسخة تانية.')) return;
      b.disabled = true;
      const rr = await api('/results/' + rid + '/release', {});
      if (!rr.ok) { $('rMsg').className = 'bld-msg err'; $('rMsg').textContent = 'مقدرتش أفتح المراجعة: ' + (rr.error || ''); b.disabled = false; return; }
      $('rMsg').className = 'bld-msg ok';
      $('rMsg').textContent = 'المراجعة اتفتحت للطالب — الإجابات الصح ظاهرة له دلوقتي.';
      loadReports(false);
    });
  }
  function bindRetake(scope) {
    if (!scope) return;
    scope.querySelectorAll('[data-retake]').forEach(b => b.onclick = async () => {
    const parts = b.dataset.retake.split(':').map(Number);
    /* المدرس بيختار النسخة اللي الإعادة هتمشي عليها: الافتراضي نسخة الطالب نفسها،
       ويقدر يحوّلها لأحدث نسخة منشورة لو عايز أسئلة تانية. */
    const vr = await api('/exams/' + parts[1] + '/versions');
    const vers = (vr && vr.ok && Array.isArray(vr.versions)) ? vr.versions : [];
    const latest = vers.filter(v => v.published_at).sort((a, b2) => b2.version - a.version)[0];
    const mine = vers.find(v => +v.id === +parts[2]);
    const defV = mine || latest || vers[vers.length - 1];
    if (!defV) { $('rMsg').className = 'bld-msg err'; $('rMsg').textContent = 'الامتحان ده مفيش له نسخ منشورة.'; return; }
    const hint = vers.map(v => 'نسخة ' + v.version + (v.published_at ? ' (منشورة)' : ' (مسودة)') + (mine && v.id === mine.id ? ' ← نسخة الطالب' : '')).join('\n');
    const typed = prompt('الإعادة هتمشي على أي نسخة؟ اكتب رقم النسخة.\n\n' + hint, String(defV.version));
    if (typed === null) return;
    const picked = vers.find(v => String(v.version) === String(typed).trim()) || defV;
    if (!confirm('تفتح للطالب ده محاولة جديدة على النسخة ' + picked.version + '؟ المحاولة القديمة ونتيجتها بيفضلوا زي ما هم.')) return;
    b.disabled = true;
    const rr = await api('/retake', { student_id: parts[0], exam_id: parts[1], version_id: picked.id });
    if (!rr.ok) { $('rMsg').className = 'bld-msg err'; $('rMsg').textContent = 'مقدرتش أفتح الإعادة: ' + (rr.error || ''); b.disabled = false; return; }
    $('rMsg').className = 'bld-msg ok';
    $('rMsg').textContent = 'الإعادة اتفتحت' + (rr.student ? ' لـ ' + rr.student : '') + ' على النسخة ' + (rr.version || picked.version) + ' — المحاولة رقم ' + (rr.next_attempt_no || '') + '. الطالب هيشوفها لما يفتح المنصة.';
    loadReports(false);
    });
  }
}
/* المحاولات الشغالة: مين جوه الامتحان دلوقتي، فاضله قد إيه، وآخر حفظ */
let LIVE_T = null;
function leftText(iso) {
  const t = Date.parse(iso || '');
  if (isNaN(t)) return '—';
  const s = Math.max(0, Math.round((t - Date.now()) / 1000));
  const m = Math.floor(s / 60), ss = s % 60;
  return (s <= 0 ? 'انتهى' : (m + ':' + String(ss).padStart(2, '0')));
}
async function loadLive() {
  const r = await api('/attempts/live');
  if (!r.ok) return;
  const rows = r.attempts || [];
  if ($('rLiveN')) $('rLiveN').textContent = '(' + rows.length + ')';
  $('rLive').innerHTML = '<tr><th>الطالب</th><th>الامتحان</th><th>المجموعة</th><th>المدرس</th><th>الباقي</th><th>آخر حفظ</th><th>تنبيهات</th><th></th></tr>' +
    (rows.length ? rows.map(x => `<tr>
      <td>${esc(x.student_name)}${x.username ? ' <small>' + esc(x.username) + '</small>' : ''}</td>
      <td>${esc(x.title_de)}</td><td>${esc(x.group_name || '—')}</td><td>${esc(x.teacher_name || '—')}</td>
      <td class="code">${leftText(x.deadline_at)}</td>
      <td class="code">${x.autosave_at ? esc(String(x.autosave_at).slice(11, 16)) : 'لسه'}</td>
      <td class="code">${(+x.copy_hits || 0) + (+x.leave_hits || 0)}</td>
      <td><button class="mini" data-close="${x.id}">إيقاف المحاولة</button></td></tr>`).join('')
      : '<tr><td colspan="8" class="empty">مفيش محاولات شغالة دلوقتي</td></tr>');
  $('rLive').querySelectorAll('[data-close]').forEach(b => b.onclick = async () => {
    if (!confirm('تقفل محاولة الطالب دي بالإجابات المحفوظة؟')) return;
    b.disabled = true;
    const rr = await api('/attempts/' + b.dataset.close + '/close', {});
    if (!rr.ok) { $('rMsg').className = 'bld-msg err'; $('rMsg').textContent = 'مقدرتش أقفل المحاولة: ' + (rr.error || ''); b.disabled = false; return; }
    $('rMsg').className = 'bld-msg ok';
    $('rMsg').textContent = rr.pending_review ? 'المحاولة اتقفلت وراحت لانتظار التصحيح.' : 'المحاولة اتقفلت والنتيجة اتسجلت.';
    loadLive();
  });
  if (LIVE_T) clearInterval(LIVE_T);
  LIVE_T = setInterval(() => { const el = $('reports'); if (el && !el.classList.contains('hide')) loadLive(); else { clearInterval(LIVE_T); LIVE_T = null; } }, 20000);
}
async function reportPdf(id, btn) {
  const msg = $('rMsg');
  msg.className = 'bld-msg'; msg.textContent = 'بيتجهز الـ PDF...';
  if (btn) btn.disabled = true;
  const r = await api('/reports/result/' + id);
  if (!r.ok) {
    msg.className = 'bld-msg err';
    msg.textContent = (r.error === 'pending_review') ? 'النتيجة دي لسه مستنية التصحيح — اعتمدها الأول وبعدين اطبعها.' : 'مقدرتش أجيب النتيجة';
    if (btn) btn.disabled = false; return;
  }
  if (!window.A11Report) { msg.className = 'bld-msg err'; msg.textContent = 'مقدرتش أجيب النتيجة'; if (btn) btn.disabled = false; return; }
  try {
    const data = { sections: (r.exam && r.exam.sections) || [] };
    const out = await window.A11Report.build(Object.assign({}, r, { plays: r.plays || {} }), data);
    out.pdf.save(out.name);
    msg.className = 'bld-msg ok'; msg.textContent = 'تم تحميل ' + out.name;
  } catch (e) {
    msg.className = 'bld-msg err'; msg.textContent = 'مشكلة في توليد الـ PDF';
  }
  if (btn) btn.disabled = false;
}
$('rRun').onclick = () => loadReports(false);
if (document.getElementById('rLiveBtn')) document.getElementById('rLiveBtn').onclick = () => loadLive();
['rGroup','rExam','rLevel','rTeacher'].forEach(id => { const el = $(id); if (el) el.onchange = () => loadReports(false); });
$('rCsv').onclick = async () => {
  /* الملف بيتولّد على السيرفر بنفس فلاتر الجدول: بيضم المحاولات الملغية،
     وبيحمي من حقن الصيغ في الإكسل. */
  const f = (R_REPORT && R_REPORT.filters) || {};
  const qs = new URLSearchParams();
  ['group_id', 'exam_id', 'level_id', 'teacher_id'].forEach(k => { if (f[k]) qs.set(k, f[k]); });
  const msg = $('rMsg');
  if (msg) { msg.className = 'bld-msg'; msg.textContent = 'بيتجهز ملف الـ CSV...'; }
  let r;
  try {
    r = await fetch('/api/v2/reports/export.csv?' + qs.toString(), { headers: TOKEN ? { authorization: 'Bearer ' + TOKEN } : {} });
  } catch (e) {
    if (msg) { msg.className = 'bld-msg err'; msg.textContent = 'مقدرتش أنزّل الملف'; }
    return;
  }
  if (!r.ok) {
    if (r.status === 401 && TOKEN) sessionExpired();
    if (msg) { msg.className = 'bld-msg err'; msg.textContent = 'مقدرتش أنزّل الملف'; }
    return;
  }
  const blob = await r.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'نتائج-' + new Date().toISOString().slice(0, 10) + '.csv';
  a.click(); URL.revokeObjectURL(a.href);
  if (msg) { msg.className = 'bld-msg ok'; msg.textContent = 'تم تنزيل ملف الـ CSV'; };
};
$('rBack').onclick = () => { $('reports').classList.add('hide'); if (window.ROLE === 'owner') { oTab('owner'); } else { tTab('groups'); } };
document.addEventListener('click', e => {
  if (e.target && (e.target.id === 'oReports' || e.target.id === 'cReports')) reportsShow();
});


/* ================= phase 9: امتحانات الطالب (تفتح أكتر من امتحان في نفس الوقت) ================= */
let ASG_STUDENT = 0;
async function openAssignments(sid, name) {
  ASG_STUDENT = sid;
  $('asgCard').classList.remove('hide');
  $('asgTitle').textContent = 'امتحانات ' + (name || 'الطالب');
  $('asgMsg').textContent = '';
  const r = await api(`/teacher/students/${sid}/assignments`);
  if (!r.ok) { $('asgMsg').className = 'bld-msg err'; $('asgMsg').textContent = 'مقدرتش أجيب امتحانات الطالب'; return; }
  $('asgExam').innerHTML = (r.exams || []).map(e => `<option value="${e.id}">${esc(e.title_de)}</option>`).join('')
    || '<option value="">مفيش امتحان منشور</option>';
  const rows = r.assignments || [];
  $('asgList').innerHTML = rows.length ? rows.map(a => {
    const [cls, label] = sessStatus({ closed_at: a.closed_at, opens_at_utc: a.opens_at_utc, latest_start_utc: a.latest_start_utc }, r.now);
    return `<div class="sessrow">
      <div>
        <div class="sname">${esc(a.title_de)} <span class="pill ${cls}">${esc(label)}</span></div>
        <div class="stime">يفتح ${cairoLabel(a.opens_at_utc)} · آخر بداية ${cairoLabel(a.latest_start_utc)} · ${a.duration_min} دقيقة<br>
        ${a.attempts ? 'الطالب بدأ الامتحان ده' : 'لسه مبدأش'}</div>
      </div>
      <div class="sacts">${a.closed_at
        ? `<button class="bld-btn bld-btn-ghost" data-asg-reopen="${a.id}">إعادة فتح</button>`
        : `<button class="bld-btn bld-btn-danger" data-asg-close="${a.id}">قفل</button>`}</div>
    </div>`;
  }).join('') : '<div class="empty">مفيش امتحانات مفتوحة للطالب ده لوحده</div>';
  $('asgList').querySelectorAll('[data-asg-close]').forEach(b => b.onclick = async () => {
    await api(`/teacher/assignments/${b.dataset.asgClose}/close`, {}); openAssignments(sid, name);
  });
  $('asgList').querySelectorAll('[data-asg-reopen]').forEach(b => b.onclick = async () => {
    await api(`/teacher/assignments/${b.dataset.asgReopen}/reopen`, {}); openAssignments(sid, name);
  });
}
$('asgClose').onclick = () => { $('asgCard').classList.add('hide'); ASG_STUDENT = 0; };
$('asgAdd').onclick = async () => {
  if (!ASG_STUDENT) return;
  const exam_id = +$('asgExam').value || 0;
  const opens_at_utc = cairoToUtc($('asgOpens').value);
  const latest_start_utc = cairoToUtc($('asgLatest').value);
  const duration_min = +$('asgDur').value || 60;
  const msg = $('asgMsg');
  if (!exam_id) { msg.className = 'bld-msg err'; msg.textContent = 'اختار امتحان منشور'; return; }
  if (!opens_at_utc || !latest_start_utc) { msg.className = 'bld-msg err'; msg.textContent = 'اكتب وقت الفتح وآخر بداية'; return; }
  msg.className = 'bld-msg'; msg.textContent = 'بيتحفظ...';
  const r = await api(`/teacher/students/${ASG_STUDENT}/assignments`, { exam_id, opens_at_utc, latest_start_utc, duration_min });
  if (r.ok) {
    msg.className = 'bld-msg ok';
    msg.textContent = `اتفتح للطالب: ${cairoLabel(opens_at_utc)} → آخر بداية ${cairoLabel(latest_start_utc)}`;
    $('asgOpens').value = ''; $('asgLatest').value = '';
    openAssignments(ASG_STUDENT, $('asgTitle').textContent.replace('امتحانات ', ''));
  } else {
    msg.className = 'bld-msg err';
    msg.textContent = r.detail || 'مقدرتش أحفظ';
  }
};

/* ---- حسابي: تغيير اسم المستخدم وكلمة السر (المالك) ---- */
function accountShow() {
  ['setup','login','owner','teacher','exams','reports'].forEach(id => { const el = $(id); if (el) el.classList.add('hide'); });
  $('account').classList.remove('hide');
  const msg = $('acMsg'); msg.className = 'bld-msg'; msg.textContent = '';
  $('acCur').value = ''; $('acNew').value = ''; $('acNew2').value = '';
  api('/owner/me').then(r => {
    if (!r.ok) return;
    $('acUser').value = r.username || '';
    const st = $('acRecState');
    if (st) st.innerHTML = r.has_recover
      ? '<b>فيه كود استرجاع محفوظ.</b> تقدر تغيّره في أي وقت من هنا.'
      : 'لسه مفيش كود استرجاع. اكتب كود من ٤ لـ٦ أرقام تحت، وبعد كده تقدر تعمل كلمة سر جديدة بنفسك من شاشة الدخول.';
  });
}
$('oAccount') && ($('oAccount').onclick = () => oTab('account'));
async function saveRecoverCode(code, okText) {
  const msg = $('acRecMsg'); msg.className = 'bld-msg'; msg.textContent = '';
  const cur = $('acRecCur').value;
  if (!cur) { msg.className = 'bld-msg err'; msg.textContent = 'اكتب كلمة السر الحالية الأول'; return; }
  const r = await api('/owner/recover', { current_password: cur, code });
  if (!r.ok) {
    msg.className = 'bld-msg err';
    msg.textContent = r.error === 'bad_password' ? 'كلمة السر الحالية غلط.' :
      r.error === 'bad_code' ? 'الكود لازم يكون من ٤ لـ٦ أرقام.' : 'مقدرتش أحفظ، حاول تاني.';
    return;
  }
  $('acRecCur').value = ''; $('acRecCode').value = '';
  msg.className = 'bld-msg ok';
  msg.textContent = okText;
  const st = $('acRecState');
  if (st) st.innerHTML = r.has_recover
    ? '<b>فيه كود استرجاع محفوظ.</b> تقدر تغيّره في أي وقت من هنا.'
    : 'لسه مفيش كود استرجاع. اكتب كود من ٤ لـ٦ أرقام تحت.';
}
$('acRecSave').onclick = () => {
  const code = $('acRecCode').value.replace(/\D/g, '');
  if (!/^\d{4,6}$/.test(code)) {
    const msg = $('acRecMsg'); msg.className = 'bld-msg err';
    msg.textContent = 'الكود لازم يكون من ٤ لـ٦ أرقام.'; return;
  }
  saveRecoverCode(code, 'تم. كود الاسترجاع اتحفظ.');
};
$('acRecClear').onclick = () => saveRecoverCode('', 'تم إلغاء كود الاسترجاع.');
$('acSave').onclick = async () => {
  const cur = $('acCur').value, user = $('acUser').value.trim(), p1 = $('acNew').value, p2 = $('acNew2').value;
  const msg = $('acMsg');
  const err = t => { msg.className = 'bld-msg err'; msg.textContent = t; };
  if (!cur) return err('اكتب كلمة السر الحالية الأول');
  if (p1 !== p2) return err('كلمتين السر الجداد مش زي بعض');
  if (p1 && p1.length < 8) return err('كلمة السر الجديدة لازم ٨ حروف على الأقل');
  if (!p1 && !user) return err('مفيش حاجة هتتغير');
  $('acSave').disabled = true;
  const body = { current_password: cur };
  if (user) body.username = user;
  if (p1) body.new_password = p1;
  const r = await api('/owner/me', body);
  $('acSave').disabled = false;
  if (r.ok) {
    if (r.token) { TOKEN = r.token; window.TOKEN = r.token; try { localStorage.setItem(KEY, r.token); } catch (e) {} }
    const parts = [];
    if ((r.changed || []).indexOf('username') >= 0) parts.push('اسم المستخدم بقى ' + r.username);
    if ((r.changed || []).indexOf('password') >= 0) parts.push('كلمة السر اتغيرت');
    msg.className = 'bld-msg ok';
    msg.textContent = parts.length ? ('تم الحفظ · ' + parts.join(' · ') + ' · استخدم البيانات الجديدة في الدخول الجاي') : 'مفيش حاجة اتغيرت';
    $('acCur').value = ''; $('acNew').value = ''; $('acNew2').value = '';
    if (r.username) $('acUser').value = r.username;
  } else {
    err(r.error === 'bad_password' ? 'كلمة السر الحالية غلط'
      : r.error === 'username_taken' ? 'اسم المستخدم ده متاخد، جرّب غيره'
      : r.error === 'bad_username' ? 'اسم المستخدم: حروف إنجليزي صغيرة وأرقام و . _ - بس، من ٣ لـ٣٢ حرف'
      : r.error === 'weak_password' ? 'كلمة السر الجديدة قصيرة'
      : 'مقدرتش أحفظ، جرّب تاني');
  }
};

/* ---- تنزيل كل الـPDF مرة واحدة ---- */
document.addEventListener('click', async e => {
  if (!e.target || e.target.id !== 'rAll') return;
  const rows = (R_REPORT && R_REPORT.rows) || [];
  const msg = $('rMsg');
  if (!rows.length) { msg.className = 'bld-msg err'; msg.textContent = 'مفيش نتائج بالفلاتر دي'; return; }
  e.target.disabled = true;
  let ok = 0;
  for (const x of rows) {
    msg.className = 'bld-msg';
    msg.textContent = `بيتجهز ${ok} من ${rows.length}…`;
    const r = await api('/reports/result/' + x.id);
    if (r.ok && window.A11Report) {
      try {
        const out = await window.A11Report.build(Object.assign({}, r, { plays: r.plays || {} }),
          { sections: (r.exam && r.exam.sections) || [] });
        out.pdf.save(out.name);
        ok++;
      } catch (err) {}
    }
    await new Promise(res => setTimeout(res, 700));
  }
  msg.className = 'bld-msg ok';
  msg.textContent = `تم تنزيل ${ok} ملف PDF من ${rows.length}`;
  e.target.disabled = false;
});


/* ================= التصحيح اليدوي ================= */
let RV = null;
function hideAllPanels() {
  ['setup','login','owner','teacher','exams','reports','account','review','events'].forEach(id => {
    const el = $(id); if (el) el.classList.add('hide');
  });
}
function promptText(p) {
  const bits = [];
  (p.lines || []).forEach(l => bits.push(String(l.t || '').replace(/_{3,}/g, '____')));
  if (p.bullets) p.bullets.forEach(b => bits.push('• ' + b));
  return bits.join('\n') || 'سؤال مفتوح';
}
async function reviewShow(id) {
  const r = await api('/reviews/' + id);
  if (!r.ok) return;
  RV = r;
  hideAllPanels();
  $('review').classList.remove('hide');
  $('rvHead').innerHTML = `<b>${esc(r.student_name)}</b>${r.student_code ? ' · ' + esc(r.student_code) : ''} — ${esc(r.exam_title)}
    <br>المجموعة: ${esc(r.group_name || '—')} · اتسلّم: <span dir="ltr">${esc(cairoStamp(r.submitted_at, true))}</span>
    <br>الدرجة التلقائية: <b>${r.auto_score} / ${r.total}</b> — والمدرس بيكمل عليها درجة الأسئلة المفتوحة.`;
  $('rvMsg').textContent = '';
  $('rvList').innerHTML = (r.items || []).length ? r.items.map((it, i) => {
    const full = +it.points || 0;
    const marked = it.mark != null;
    const okNow = marked && it.ok === true;
    const badNow = marked && it.ok === false;
    return `<div class="rvitem" data-code="${esc(it.code)}" data-of="${full}">
      <div class="rvq"><b>السؤال ${i + 1} · درجته ${full}</b>${esc(promptText(it.prompt))}</div>
      <div class="rva"><b>إجابة الطالب</b><div class="ans">${it.answer ? esc(it.answer) : '<span style="color:#a98">مكتبش حاجة</span>'}</div></div>
      <div class="rvmark">
        <span class="rvstat" data-stat style="font-weight:700;${marked ? 'color:#2E7D32' : 'color:#B26A00'}">${marked ? 'مصحّح' : 'لم يتم التصحيح'}</span>
        <button class="mini ok${okNow ? ' on' : ''}" type="button" data-mark="1">صح</button>
        <button class="mini bad${badNow ? ' on' : ''}" type="button" data-mark="0">غلط</button>
        <span>الدرجة:</span>
        <input class="t rvpts" type="number" min="0" max="${full}" step="0.5" placeholder="—" value="${marked ? it.mark : ''}" ${full ? '' : 'disabled'}>
        <span class="rvof">من ${full}</span>
        ${full ? `<button class="mini" type="button" data-fill="${full}">كاملة</button>
        <button class="mini" type="button" data-fill="${full / 2}">نص</button>
        <button class="mini" type="button" data-fill="0">صفر</button>` : '<small style="color:#a98">السؤال ده ملوش درجة في الامتحان</small>'}
      </div>
    </div>`;
  }).join('') : '<div class="empty">مفيش أسئلة مفتوحة في المحاولة دي.</div>';
  $('rvList').querySelectorAll('.rvitem').forEach(box => {
    const inp = box.querySelector('.rvpts');
    const okB = box.querySelector('[data-mark="1"]'), badB = box.querySelector('[data-mark="0"]');
    const stat = box.querySelector('[data-stat]');
    const full = +box.dataset.of || 0;
    /* «لم يتم التصحيح» حالة مستقلة عن «صح بصفر درجة»: السؤال مابيتحسبش مصحح
       غير لما المدرس يلمسه (يحدد صح/غلط أو يكتب درجة). */
    box.dataset.touched = box.dataset.touched || '0';
    const touch = () => {
      box.dataset.touched = '1';
      if (stat) { stat.textContent = 'مصحّح'; stat.style.color = '#2E7D32'; }
    };
    const setMark = ok => {
      box.dataset.ok = ok ? '1' : '0';
      okB.classList.toggle('on', ok); badB.classList.toggle('on', !ok);
      if (inp && !inp.disabled) inp.value = ok ? full : 0;
      touch();
    };
    okB.onclick = () => setMark(true);
    badB.onclick = () => setMark(false);
    if (inp) inp.addEventListener('input', () => {
      touch();
      if (box.dataset.ok === undefined) box.dataset.ok = (parseFloat(inp.value) > 0) ? '1' : '0';
      const pos = parseFloat(inp.value) > 0;
      okB.classList.toggle('on', pos); badB.classList.toggle('on', !pos);
    });
    box.querySelectorAll('[data-fill]').forEach(b => b.onclick = () => {
      if (inp && !inp.disabled) inp.value = b.dataset.fill;
      if (inp && !inp.disabled) box.dataset.ok = (+b.dataset.fill > 0) ? '1' : '0';
      if (inp && !inp.disabled) { okB.classList.toggle('on', +b.dataset.fill > 0); badB.classList.toggle('on', +b.dataset.fill <= 0); }
      if (inp && !inp.disabled) touch();
    });
  });
  window.scrollTo(0, 0);
}
$('rvBack').onclick = () => { hideAllPanels(); reportsShow(); };
$('rvSave').onclick = async () => {
  if (!RV) return;
  const msg = $('rvMsg'); msg.className = 'err'; msg.textContent = '';
  const marks = [];
  let bad = false, left = 0, outOfRange = '';
  $('rvList').querySelectorAll('.rvitem').forEach(box => {
    const code = box.dataset.code, of = +box.dataset.of || 0;
    const inp = box.querySelector('.rvpts');
    /* السؤال اللي المدرس مالمسوش مابيتصدّرش خالص — «صفر» مش معناها «مصحّح» */
    if (box.dataset.touched !== '1') { left++; return; }
    let pts = inp && !inp.disabled ? parseFloat(inp.value) : 0;
    /* درجة بره المسموح بتتقال للمدرس، مش بتتحول بصمت لدرجة تانية */
    if (!isFinite(pts) || pts < 0 || pts > of) { outOfRange = code; return; }
    if (pts > of) pts = of;
    const ok = box.dataset.ok === '1' && pts > 0;
    if (pts > 0 && box.dataset.ok !== '1') { bad = true; }
    marks.push({ code, ok, points: ok ? pts : 0 });
  });
  if (outOfRange) { msg.textContent = 'الدرجة لازم تكون من صفر لدرجة السؤال — راجع السؤال ' + outOfRange + '.'; return; }
  if (left) { msg.textContent = 'لسه فاضل ' + left + ' سؤال ما صححتهمش — الاعتماد محتاج تصحيح كل الأسئلة المفتوحة.'; return; }
  if (bad) { msg.textContent = 'في سؤال محدد «صح» بدرجة صفر — ظبط الدرجة الأول.'; return; }
  $('rvSave').disabled = true;
  const r = await api('/reviews/' + RV.id, { marks }, 'POST');
  $('rvSave').disabled = false;
  if (!r.ok) {
    msg.textContent = r.error === 'bad_mark' ? 'في درجة بره المسموح — الدرجة لازم تكون رقم من صفر لدرجة السؤال.'
      : r.error === 'incomplete_marks' ? 'فيه سؤال مفتوح لسه من غير تصحيح.'
      : r.error === 'unknown_question' ? 'في سؤال مش موجود في النسخة دي — حدّث الصفحة وجرّب تاني.'
      : r.error === 'already_reviewed' ? 'النتيجة دي معتمدة خلاص — حدّث الصفحة.'
      : 'مقدرتش أحفظ الدرجة، جرّب تاني.';
    return;
  }
  msg.className = 'ok';
  msg.textContent = 'تم التصحيح. الدرجة النهائية ' + r.score + ' من ' + r.total + ' (' + r.pct + '%) وهتظهر للطالب دلوقتي.';
  setTimeout(() => { hideAllPanels(); reportsShow(); }, 1400);
};

/* ================= أحداث المحاولة ================= */
const EV_LABEL = {
  copy: 'محاولة نسخ', printscreen: 'محاولة تصوير الشاشة', 'leave-page': 'خروج من صفحة الامتحان',
  'auto-submit-away': 'تسليم تلقائي بعد غياب', start: 'بداية الامتحان', submit: 'تسليم'
};
async function eventsShow(attemptId) {
  const r = await api('/attempts/' + attemptId + '/events');
  if (!r.ok) return;
  hideAllPanels();
  $('events').classList.remove('hide');
  const evs = (r.events || []);
  $('evHead').innerHTML = `<b>${esc((r.student && r.student.name) || 'طالب')}</b>${r.student && r.student.username ? ' · ' + esc(r.student.username) : ''}
    <br>بدأ: <span dir="ltr">${esc(cairoStamp(r.started_at, true))}</span> · سلّم: <span dir="ltr">${esc(cairoStamp(r.submitted_at, true))}</span>
    <br>عدد التنبيهات: <b>${evs.filter(e => e.kind !== 'start' && e.kind !== 'submit').length}</b>`;
  $('evList').innerHTML = '<div class="rgrid-head" style="grid-template-columns:1fr 1fr"><span>الوقت</span><span>النوع</span></div>' +
    (evs.length ? evs.map(e => `<div class="evtrow">
      <span class="t" dir="ltr">${esc(cairoStamp(e.ts, true))}</span>
      <span class="k">${esc(EV_LABEL[e.kind] || e.kind)}</span></div>`).join('')
      : '<div class="empty">مفيش أحداث مسجلة للمحاولة دي.</div>');
  window.scrollTo(0, 0);
}
$('evBack').onclick = () => { hideAllPanels(); reportsShow(); };
