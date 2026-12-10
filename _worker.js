/* ============================================================
   أكاديمية اينشتاين — منصة الامتحانات v2
   Cloudflare Pages Function (advanced mode). Same-origin JSON API.
   All state in D1 (tables prefixed e2_). Nothing here touches the
   live a11_* tables used by the current site.
   ============================================================ */
const P = 'e2_';
const PBKDF2_ITER = 100000;
const TOKEN_TTL_HOURS = 12;
const TEMPLATE_VERSION = 'a11-report-v1';

/* ---------------- small utils ---------------- */
const nowIso = () => new Date().toISOString();
const isoZ = (x) => { const t = String(x == null ? '' : x); return /^\d{4}-\d{2}-\d{2}T/.test(t) ? t : (t ? t.replace(' ', 'T') + 'Z' : t); };
const enc = new TextEncoder();

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
  });
}
const fail = (error, status = 400, extra = {}) => json({ ok: false, error, ...extra }, status);

function hex(buf) {
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function sha256hex(str) {
  return hex(await crypto.subtle.digest('SHA-256', enc.encode(str)));
}
function rnd(nBytes) {
  const a = new Uint8Array(nBytes);
  crypto.getRandomValues(a);
  return hex(a.buffer);
}
function pick(alphabet, n) {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  let out = '';
  for (let i = 0; i < n; i++) out += alphabet[a[i] % alphabet.length];
  return out;
}
const PW_ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newPassword = () => pick(PW_ALPHABET, 8);
const newToken = () => rnd(32);

function normCode(x) {
  return String(x || '').replace(/\D/g, '');
}

async function hashPassword(pw) {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const key = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITER, hash: 'SHA-256' }, key, 256);
  return `pbkdf2$${PBKDF2_ITER}$${hex(salt.buffer)}$${hex(bits)}`;
}
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
async function checkPassword(pw, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iter = parseInt(parts[1], 10);
  const salt = new Uint8Array(parts[2].match(/../g).map(h => parseInt(h, 16)));
  const key = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' }, key, 256);
  return safeEqual(hex(bits), parts[3]);
}

/* Password the owner must be able to read back in the teachers list.
   Stored sealed (AES-GCM) so a database dump does not expose it in clear;
   the login itself still checks the pbkdf2 hash only. */
const PW_SEAL_LEGACY = 'einstein-e2-teacher-pw-v1';
const NO_LEVEL_CODE = '—';
/* عدد المحاولات اللي الإيقاف الطارئ يقفلها في الطلب الواحد (بحد أقصى لاستعلامات D1) */
const EMERGENCY_CHUNK = 5; // groups no longer carry a level; this row keeps the NOT NULL column valid
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => new Uint8Array(atob(String(s)).split('').map(c => c.charCodeAt(0)));
/* كلمات السر المخزّنة بصيغة قابلة للعرض بتتقفل بمفتاح من سر الإعدادات (PW_SEAL_KEY)،
   ومفتاح النسخة القديمة يفضل للقراءة بس عشان الصفوف القديمة تفضل تفتح. */
const sealSecret = (env) => (env && env.PW_SEAL_KEY ? String(env.PW_SEAL_KEY) : '');
/* المفتاح بقى إلزاميًا: مفيش رجوع لمفتاح مكتوب في الكود وقت الكتابة.
   لو السر مش متظبط، العملية بتفشل بدل ما تقفل كلمة السر بمفتاح معروف. */
function sealSecretRequired(env) {
  const s = sealSecret(env);
  if (!s) throw new Error('PW_SEAL_KEY is not configured');
  return s;
}
async function sealKeyFor(secret) {
  const raw = await crypto.subtle.digest('SHA-256', enc.encode(secret));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function sealPw(pw, env) {
  const secret = sealSecretRequired(env);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await sealKeyFor(secret), enc.encode(String(pw)));
  return 'v2:' + b64(iv) + ':' + b64(ct);
}
async function openPw(sealed, env) {
  const p = String(sealed || '').split(':');
  if (p.length !== 3) return '';
  const secret = sealSecret(env);
  let tries = [];
  /* v2 بيتفتح بالسر الحقيقي بس — مفيش رجوع للمفتاح القديم.
     v1 صفوف قديمة اتقفلت قبل ما السر يتظبط، وبتفضل تتقرأ عشان كلمات السر دي متضيعش. */
  if (p[0] === 'v2') tries = secret ? [secret] : [];
  else if (p[0] === 'v1') tries = [PW_SEAL_LEGACY];
  else return '';
  for (const t of tries) {
    try {
      const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(p[1]) }, await sealKeyFor(t), unb64(p[2]));
      return new TextDecoder().decode(pt);
    } catch (e) {}
  }
  return '';
}

/* ---------------- db helpers ---------------- */
const one = (env, sql, ...a) => env.DB.prepare(sql).bind(...a).first();
async function all(env, sql, ...a) {
  const r = await env.DB.prepare(sql).bind(...a).all();
  return r.results || [];
}
const run = (env, sql, ...a) => env.DB.prepare(sql).bind(...a).run();

async function audit(env, ctx, action, target, meta, request) {
  try {
    await run(env,
      `INSERT INTO ${P}audit(ts,actor_role,actor_id,action,target,meta,ip,ua) VALUES(?,?,?,?,?,?,?,?)`,
      nowIso(), ctx ? ctx.role : 'anon', ctx ? ctx.id : null, action, target || null,
      meta ? JSON.stringify(meta) : null,
      request ? (request.headers.get('cf-connecting-ip') || '') : null,
      request ? (request.headers.get('user-agent') || '').slice(0, 180) : null);
  } catch (e) { /* audit must never break the request */ }
}

async function setting(env, key, dflt) {
  const r = await one(env, `SELECT value FROM ${P}settings WHERE key=?`, key);
  return r ? r.value : dflt;
}
async function setSetting(env, key, value) {
  await run(env, `INSERT INTO ${P}settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, key, String(value));
}

/* ---------------- auth ---------------- */
/* قفل المحاولات الفاشلة: 8 محاولات = 10 دقايق، وبعد 16 = ساعة.
   الأرقام دي بتغطي كلمة سر وكود استرجاع قصير (4-6 أرقام) في نفس الوقت. */
function lockWindowMs(fails) { return (fails >= 16 ? 60 : 10) * 60 * 1000; }
async function currentUser(request, env) {
  const h = request.headers.get('authorization') || '';
  const m = h.match(/^Bearer\s+(.+)$/i);
  if (!m) return null;
  const th = await sha256hex(m[1].trim());
  const row = await one(env, `SELECT * FROM ${P}tokens WHERE token_hash=?`, th);
  if (!row) return null;
  if (row.expires_at <= nowIso()) return null;
  if (row.role === 'student') {
    const s = await one(env, `SELECT id,name,username,active FROM ${P}students WHERE id=?`, row.subject_id);
    if (!s || !s.active) return null;
    return { role: 'student', id: s.id, name: s.name, username: s.username, token_hash: th };
  }
  const t = await one(env, `SELECT id,name,username,role,active,exam_open FROM ${P}teachers WHERE id=?`, row.subject_id);
  if (!t || !t.active) return null;
  return { role: t.role === 'owner' ? 'owner' : 'teacher', id: t.id, name: t.name,
           username: t.username, exam_open: t.exam_open, token_hash: th };
}
async function issueToken(env, role, subjectId) {
  const token = newToken();
  const th = await sha256hex(token);
  const exp = new Date(Date.now() + TOKEN_TTL_HOURS * 3600 * 1000).toISOString();
  await run(env, `INSERT INTO ${P}tokens(token_hash,role,subject_id,created_at,expires_at) VALUES(?,?,?,?,?)`,
    th, role, subjectId, nowIso(), exp);
  return { token, expires_at: exp };
}

/* ---------------- routing ---------------- */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    /* ملفات المراجعة ماتتوزعش على الموقع العام (كاش الحافة بيفضل يخدمها أسبوع) */
    if (url.pathname.startsWith('/rv')) return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
    if (!url.pathname.startsWith('/api/')) {
      const res = await env.ASSETS.fetch(request);
      /* الصوت لازم يعلن إنه بيدعم الـ Range، وإلا المتصفح بيعتبره مش قابل
         للتقديم/الإرجاع (seekable فاضية) والطالب مايقدرش يرجع يسمع جزء تاني. */
      const ct = String(res.headers.get('content-type') || '');
      if (res.status < 400 && /^(audio|video)\//i.test(ct) && !res.headers.get('accept-ranges')) {
        const h = new Headers(res.headers);
        h.set('accept-ranges', 'bytes');
        return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
      }
      return res;
    }
    try {
      return await route(request, env, url);
    } catch (e) {
      return json({ ok: false, error: 'server', detail: String((e && e.message) || e) }, 500);
    }
  }
};

async function route(request, env, url) {
  const path = url.pathname.replace(/^\/api\/v2/, '');
  const method = request.method.toUpperCase();
  const body = async () => { try { return await request.json(); } catch (e) { return {}; } };

  if (path === '/health') return json({ ok: true, v: 2, template: TEMPLATE_VERSION });

  /* ---- public info (login screen numbers) ---- */
  if (path === '/public/info' && method === 'GET') {
    const e = await one(env, `SELECT * FROM ${P}exams WHERE status='published' ORDER BY id LIMIT 1`);
    if (!e) return json({ ok: true, exam: null });
    const v = await one(env, `SELECT * FROM ${P}exam_versions WHERE exam_id=? AND version=?`, e.id, e.current_version);
    const secs = v ? await all(env, `SELECT count(*) AS n, sum(CASE WHEN audio_key IS NOT NULL THEN 1 ELSE 0 END) AS a
      FROM ${P}sections WHERE version_id=?`, v.id) : [{ n: 0, a: 0 }];
    const wr = v ? await one(env, `SELECT count(*) AS n FROM ${P}questions WHERE type='text' AND section_id IN
      (SELECT id FROM ${P}sections WHERE version_id=?)`, v.id) : { n: 0 };
    return json({ ok: true, exam: { title: v ? v.title_de : e.title_de, title_ar: e.title_ar,
      total_points: v ? v.total_points : 0, sections: secs[0].n || 0, audio: secs[0].a || 0, written: wr.n || 0 } });
  }

  /* ---- first run ---- */
  if (path === '/setup/status') {
    const o = await one(env, `SELECT count(*) AS n FROM ${P}teachers WHERE role='owner'`);
    const lv = await all(env, `SELECT id,code,name_ar,sort FROM ${P}levels WHERE code<>? ORDER BY sort`, NO_LEVEL_CODE);
    return json({ ok: true, ownerExists: (o && o.n) > 0, levels: lv });
  }
  if (path === '/setup/owner' && method === 'POST') {
    const b = await body();
    const exists = await one(env, `SELECT count(*) AS n FROM ${P}teachers WHERE role='owner'`);
    if (exists && exists.n > 0) return fail('owner_exists', 409);
    const name = String(b.name || '').trim(), username = String(b.username || '').trim().toLowerCase();
    const pw = String(b.password || '');
    if (!name || username.length < 3 || pw.length < 8) return fail('bad_input');
    const hash = await hashPassword(pw);
    await run(env, `INSERT INTO ${P}teachers(name,username,pass_sha,role,active,exam_open,created_at) VALUES(?,?,?,'owner',1,1,?)`,
      name, username, hash, nowIso());
    const t = await one(env, `SELECT id,name,username FROM ${P}teachers WHERE username=?`, username);
    await audit(env, { role: 'owner', id: t.id }, 'setup.owner', 'teacher:' + t.id, null, request);
    return json({ ok: true, owner: { id: t.id, name: t.name, username: t.username } });
  }

  /* ---- media (public, unguessable key) ---- */
  if (path.startsWith('/media/') && method === 'GET') {
    const key = path.slice('/media/'.length);
    const m = await one(env, `SELECT * FROM ${P}media WHERE key=?`, key);
    if (!m) return new Response('not found', { status: 404 });
    const chunks = await all(env, `SELECT data_b64 FROM ${P}media_chunks WHERE media_key=? ORDER BY idx`, key);
    const b64 = chunks.map(c => c.data_b64).join('');
    const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    return new Response(bin, { headers: { 'content-type': m.mime, 'cache-control': 'public, max-age=86400' } });
  }

  /* ---- login ---- */
  if (path === '/auth/login' && method === 'POST') {
    const b = await body();
    const username = String(b.username || '').trim().toLowerCase();
    const password = String(b.password || '');
    if (!username || !password) return fail('bad_input');
    const th = await one(env, `SELECT * FROM ${P}login_throttle WHERE username=?`, username);
    if (th && th.fails >= 8 && th.last_at && (Date.now() - Date.parse(th.last_at)) < lockWindowMs(th.fails)) {
      return fail('throttled', 429);
    }
    const t = await one(env, `SELECT * FROM ${P}teachers WHERE username=?`, username);
    const s = t ? null : await one(env, `SELECT * FROM ${P}students WHERE username=?`, username);
    const row = t || s;
    const ok = row && row.active && !row.deleted_at ? await checkPassword(password, row.pass_sha) : false;
    if (!ok) {
      await run(env, `INSERT INTO ${P}login_throttle(username,fails,last_at) VALUES(?,1,?)
                      ON CONFLICT(username) DO UPDATE SET fails=fails+1,last_at=excluded.last_at`, username, nowIso());
      await audit(env, null, 'auth.login_fail', username, null, request);
      return fail('bad_credentials', 401);
    }
    await run(env, `DELETE FROM ${P}login_throttle WHERE username=?`, username);
    /* توكنات منتهية بتتشال عند الدخول: الجدول مايكبرش بلا حدود (كان فيه 777 صف). */
    await run(env, `DELETE FROM ${P}tokens WHERE expires_at < ?`, nowIso());
    const role = t ? (t.role === 'owner' ? 'owner' : 'teacher') : 'student';
    const tok = await issueToken(env, role, row.id);
    await audit(env, { role, id: row.id }, 'auth.login', role + ':' + row.id, null, request);
    return json({ ok: true, token: tok.token, expires_at: tok.expires_at,
      user: { role, id: row.id, name: row.name, username: row.username } });
  }

  /* ---- استرجاع كلمة سر المالك بجملة الاسترجاع ---- */
  if (path === '/auth/recover' && method === 'POST') {
    const b = await body();
    const username = String(b.username || '').trim().toLowerCase();
    const code = normCode(b.code);
    const newPass = String(b.new_password || '');
    if (!username || !code) return fail('bad_input');
    if (newPass.length < 8) return fail('weak_password', 400);
    const key = 'recover:' + username;
    const th = await one(env, `SELECT * FROM ${P}login_throttle WHERE username=?`, key);
    if (th && th.fails >= 8 && th.last_at && (Date.now() - Date.parse(th.last_at)) < lockWindowMs(th.fails)) {
      return fail('throttled', 429);
    }
    const t = await one(env, `SELECT * FROM ${P}teachers WHERE username=? AND role='owner'`, username);
    const ok = t && t.active && t.recover_sha ? await checkPassword(code, t.recover_sha) : false;
    if (!ok) {
      await run(env, `INSERT INTO ${P}login_throttle(username,fails,last_at) VALUES(?,1,?)
                      ON CONFLICT(username) DO UPDATE SET fails=fails+1,last_at=excluded.last_at`, key, nowIso());
      await audit(env, null, 'auth.recover_fail', username, null, request);
      return fail('bad_code', 401);
    }
    await run(env, `DELETE FROM ${P}login_throttle WHERE username=?`, key);
    await run(env, `UPDATE ${P}teachers SET pass_sha=?,pass_show=?,updated_at=? WHERE id=?`,
      await hashPassword(newPass), await sealPw(newPass, env), nowIso(), t.id);
    await run(env, `DELETE FROM ${P}tokens WHERE role IN ('owner','teacher') AND subject_id=?`, t.id);
    await audit(env, { role: 'owner', id: t.id }, 'auth.recover_ok', 'teacher:' + t.id, null, request);
    return json({ ok: true, username: t.username });
  }

  /* ---- everything below needs a session ---- */
  const me = await currentUser(request, env);
  if (!me) return fail('unauthorized', 401);

  if (path.startsWith('/student/') || path.startsWith('/exams') || path === '/media') {
    const ex = await examRoutes(env, me, path, method, body, request);
    if (ex) return ex;
  }

  if (path === '/auth/logout' && method === 'POST') {
    await run(env, `DELETE FROM ${P}tokens WHERE token_hash=?`, me.token_hash);
    return json({ ok: true });
  }
  if (path === '/me') {
    return json({ ok: true, user: { role: me.role, id: me.id, name: me.name, username: me.username,
      exam_open: me.exam_open } });
  }


/* ================= EXAMS + ENGINE (phase 3) ================= */
function normC(x) {
  return String(x == null ? '' : x).toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/[.,!?;:'"„“”()\-–—]/g, ' ').replace(/\s+/g, ' ').trim();
}

/* بيانات الامتحان قبل البدء: عنوان ومدة وإحصاءات — من غير أي سؤال أو مفتاح */
async function examMeta(env, versionId) {
  const v = await one(env, `SELECT v.*, e.code FROM ${P}exam_versions v JOIN ${P}exams e ON e.id=v.exam_id WHERE v.id=?`, versionId);
  if (!v) return null;
  const st = await one(env, `SELECT
      (SELECT count(*) FROM ${P}sections WHERE version_id=?) AS secs,
      (SELECT count(*) FROM ${P}sections WHERE version_id=? AND audio_json IS NOT NULL) AS audio,
      (SELECT count(*) FROM ${P}questions q JOIN ${P}sections s ON s.id=q.section_id WHERE s.version_id=? AND q.type='text') AS written`,
    versionId, versionId, versionId);
  return { id: v.code, exam_id: v.exam_id, version: v.version, version_id: v.id,
    title: v.title_de, title_ar: v.title_ar, total_points: v.total_points, duration_min: v.duration_min,
    sections: [], meta: { sections: st ? st.secs : 0, audio: st ? st.audio : 0, written: st ? st.written : 0 } };
}

async function examPayload(env, versionId, withKeys) {
  const v = await one(env, `SELECT * FROM ${P}exam_versions WHERE id=?`, versionId);
  if (!v) return null;
  const exam = await one(env, `SELECT * FROM ${P}exams WHERE id=?`, v.exam_id);
  const secs = await all(env, `SELECT * FROM ${P}sections WHERE version_id=? ORDER BY position`, versionId);
  const qs = await all(env, `SELECT q.*, k.key_json FROM ${P}questions q
    LEFT JOIN ${P}question_keys k ON k.question_id=q.id
    JOIN ${P}sections s ON s.id=q.section_id WHERE s.version_id=? ORDER BY s.position, q.position`, versionId);
  const ops = await all(env, `SELECT o.question_id, o.label FROM ${P}options o
    JOIN ${P}questions q ON q.id=o.question_id JOIN ${P}sections s ON s.id=q.section_id
    WHERE s.version_id=? ORDER BY o.position`, versionId);
  const optBy = {};
  for (const o of ops) (optBy[o.question_id] = optBy[o.question_id] || []).push(o.label);
  const qBy = {};
  for (const q of qs) (qBy[q.section_id] = qBy[q.section_id] || []).push(q);
  const out = { id: exam.code, exam_id: exam.id, version: v.version, version_id: v.id,
    title: v.title_de, title_ar: v.title_ar, total_points: v.total_points,
    duration_min: v.duration_min, sections: [] };
  for (const s of secs) {
    const items = [];
    for (const q of (qBy[s.id] || [])) {
      const pr = JSON.parse(q.prompt_json || '{}');
      const it = Object.assign({ id: q.code, type: q.type, points: q.points }, pr);
      const labels = optBy[q.id];
      if (labels && labels.length) it.options = labels;
      if (q.hint) it.hint = q.hint;
      if (withKeys) { it.answer = q.key_json ? JSON.parse(q.key_json) : null; it.qid = q.id; }
      items.push(it);
    }
    const sec = { id: s.code || ('s' + s.position), num: s.num_label, title: s.title_ar, de: s.title_de, items };
    if (s.intro) sec.intro = s.intro;
    if (s.audio_json) sec.audio = JSON.parse(s.audio_json);
    out.sections.push(sec);
  }
  return out;
}

async function locksFor(env, teacherId) {
  const stop = await setting(env, 'emergency_stop_at', '');
  const master = (await setting(env, 'master_open', '1')) === '1';
  const t = teacherId ? await one(env, `SELECT exam_open, active FROM ${P}teachers WHERE id=?`, teacherId) : null;
  return { emergency: !!stop, master, teacherOpen: t ? !!t.exam_open : false, teacherActive: t ? !!t.active : false };
}

async function attemptFor(env, me, examId, wantActive) {
  if (examId) {
    const at = await one(env, `SELECT * FROM ${P}attempts WHERE student_id=? AND exam_id=? ORDER BY id DESC LIMIT 1`, me.id, examId);
    return at || null;
  }
  if (wantActive) {
    const at = await one(env, `SELECT * FROM ${P}attempts WHERE student_id=? AND state='active' ORDER BY id DESC LIMIT 1`, me.id);
    if (at) return at;
  }
  return await one(env, `SELECT * FROM ${P}attempts WHERE student_id=? ORDER BY id DESC LIMIT 1`, me.id);
}

/* آخر محاولة للطالب في الامتحان: الطالب بيشوف آخر محاولة بس، القديمة بتفضل للمدرس */
function latestFor(attempts, examId) {
  let best = null;
  for (const a of attempts) if (a.exam_id === examId && (!best || a.id > best.id)) best = a;
  return best;
}

/* ---------- الإيقاف الطارئ: بيوقف المحاولات الشغالة كمان، مش البدء بس ---------- */
async function emergencyOn(env) {
  const v = await setting(env, 'emergency_stop_at', '');
  return !!v;
}

/* ---------- ملكية الامتحان: مين يحق له يعدّل ---------- */
function examMine(me, e) { return !!e && !!e.created_by && e.created_by === me.id; }
function canEditExam(me, e) { return !!e && (me.role === 'owner' || examMine(me, e)); }
/* مين يقدر يستخدم الامتحان في جدولة أو تخصيص: صاحبه، أو مشترك مع المدرسين،
   أو بتاع الإدارة (المدرسين بيشوفوه وبيشتغلوا بيه). امتحان مدرس تاني مش مشترك: لأ. */
async function canUseExam(env, me, e) {
  if (!e) return false;
  if (me.role === 'owner' || examMine(me, e) || e.shared_all === 1) return true;
  const c = e.created_by ? await one(env, `SELECT role FROM ${P}teachers WHERE id=?`, e.created_by) : null;
  return !!(c && c.role === 'owner');
}
/* بيقفل أي محاولة لامتحان تاني لسه شغالة (الطالب بيمتحن امتحان واحد في الوقت نفسه) */
async function closeOtherActive(env, me, keepExamId) {
  const rows = await all(env, `SELECT * FROM ${P}attempts WHERE student_id=? AND state='active' AND exam_id<>?`,
    me.id, +keepExamId || 0);
  const closed = [];
  let failed = 0;
  for (const a of rows) {
    const res = await closeExpired(env, me, a, 'other_exam');
    if (res && res.failed) failed++;            /* الإغلاق ماحصلش: مابنقولش للطالب إنه اتقفل */
    else if (res) closed.push(a.exam_id);
  }
  return { closed, failed };
}

/* ---------- وقت الامتحان: السيرفر هو اللي بيحكم ---------- */
/* سياسة وقت واحدة في كل المسارات: الـ deadline هو نهاية الامتحان.
   بعده مفيش إجابة جديدة بتتحفظ، وأي طلب (حفظ، تسليم، تحديث الحالة) بيقفل المحاولة
   بالإجابات المحفوظة على السيرفر. مفيش سماح مختلف من مسار لمسار. */
function deadlineMs(at) {
  const t = Date.parse(isoZ(at && at.deadline_at));
  return isNaN(t) ? 0 : t;
}
function pastDeadline(at, graceMs) {
  const dl = deadlineMs(at);
  return dl > 0 && Date.now() > dl + (graceMs || 0);
}

/* إنهاء المحاولة وتسجيل نتيجتها — مسار واحد للتسليم ولانتهاء الوقت */
async function finalizeAttempt(env, me, at, answers, plays, submittedIso, kind, meta, expectRev, tsJson) {
  const g = await gradeAttempt(env, at.exam_version_id, answers);
  /* المجموعة والمدرس المثبّتين على المحاولة وقت البدء هما المرجع.
     المحاولات القديمة اللي اتسجلت قبل التثبيت بترجع للحساب القديم. */
  let groupId = at.group_id || null, teacherId = at.teacher_id || null;
  if (!groupId || !teacherId) {
    const c0 = await studentContext(env, me, at.exam_id);
    const g0 = (c0.sess && c0.sess.group) ? c0.sess.group : (c0.groups[0] || {});
    if (!groupId) groupId = g0.id || null;
    if (!teacherId) teacherId = g0.teacher_id || (c0.sess ? c0.sess.teacher_id : null) || null;
  }
  const group = groupId ? (await one(env, `SELECT id,name,teacher_id FROM ${P}groups WHERE id=?`, groupId) || {}) : {};
  if (!teacherId) teacherId = group.teacher_id || null;
  const teacher = teacherId ? await one(env, `SELECT name FROM ${P}teachers WHERE id=?`, teacherId) : null;
  const pct = g.total ? Math.round(g.score * 100 / g.total) : 0;
  /* البوابة: أي امتحان فيه سؤال مفتوح بيمر على المدرس، حتى لو الطالب سابه فاضي.
     مفيش درجة بتظهر للطالب قبل تأكيد المدرس. */
  const openItems = (g.open || []);
  const needsReview = openItems.length > 0;
  /* التسليم وكتابة النتيجة في دفعة واحدة: D1 بينفذ الـ batch كمعاملة واحدة،
     فلو كتابة النتيجة فشلت المحاولة مابتتقفلش — ومفيش طالب بيفضل بمحاولة مقفولة من غير نتيجة.
     الإدخال محمي بشرط الحالة، فلو مسار تاني قفل المحاولة في نفس اللحظة مفيش نتيجة بتتكتب مرتين. */
  /* لو التسليم جه بنسخة إجابات محددة، شرط النسخة بيدخل في نفس الـ UPDATE:
     atomic، فمستحيل يتصحح على إجابات أقدم من اللي الطالب بعتها. */
  const revGuard = (expectRev === null || expectRev === undefined) ? '' : ' AND answer_revision=?';
  /* التسليم النهائي بيتقفل بالإيقاف الطارئ كمان، في نفس الـUPDATE:
     تسليم وصل بعد الإيقاف مابيكتبش نتيجة على محاولة المفروض تتقفل بالإجابات المحفوظة.
     مسارات الإغلاق (closeExpired) مستثناة لأنها هي اللي بتقفل وقت الإيقاف. */
  const emGuard = (kind === 'submit')
    ? ` AND NOT EXISTS (SELECT 1 FROM ${P}settings WHERE key='emergency_stop_at' AND value<>'')` : '';
  /* أوقات الإجابات بتتكتب في نفس الـUPDATE: التسليم وإغلاق المحاولة وأوقاتها
     كلهم في جملة واحدة جوه نفس المعاملة، مش تحديث منفصل قبلها. */
  const updStmt = env.DB.prepare(`UPDATE ${P}attempts SET state='submitted', submitted_at=?, answers_json=?, plays_json=?, score=?, total=?, pct=?,
        review_state=?, answers_ts_json=COALESCE(?, answers_ts_json) WHERE id=? AND state='active'${revGuard}${emGuard}`);
  const updBinds = [submittedIso, JSON.stringify(answers), JSON.stringify(plays), g.score, g.total, pct, needsReview ? 'pending' : null, tsJson || null, at.id];
  if (revGuard) updBinds.push(expectRev);
  const batch = await env.DB.batch([
    updStmt.bind(...updBinds),
    env.DB.prepare(`INSERT INTO ${P}results(attempt_id,student_id,student_name,exam_id,exam_version_id,group_id,group_name,
        teacher_id,teacher_name,score,total,pct,detail_json,plays_json,answers_json,submitted_at,template_version,created_at,
        pending_review,auto_score)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?
      WHERE EXISTS(SELECT 1 FROM ${P}attempts WHERE id=? AND state='submitted')
        AND NOT EXISTS(SELECT 1 FROM ${P}results WHERE attempt_id=?)`)
      .bind(at.id, me.id, me.name, at.exam_id, at.exam_version_id, groupId, group.name || null,
        teacherId, teacher ? teacher.name : null, g.score, g.total, pct,
        JSON.stringify(g.details), JSON.stringify(plays), JSON.stringify(answers), submittedIso, TEMPLATE_VERSION, submittedIso,
        needsReview ? 1 : 0, g.score, at.id, at.id),
    /* الحدث بيتكتب للمسار اللي قفل المحاولة فعلًا بس، مش لكل طلب اتسلّم بعد كده */
    env.DB.prepare(`INSERT INTO ${P}attempt_events(attempt_id,ts,kind,meta)
      SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM ${P}attempts WHERE id=? AND submitted_at=?)`)
      .bind(at.id, submittedIso, kind || 'submit', JSON.stringify(Object.assign({ score: g.score, total: g.total }, meta || {})), at.id, submittedIso)
  ]);
  const upd = batch && batch[0];
  if (!upd || !upd.meta || upd.meta.changes !== 1) {
    /* محاولة اتقفلت من مسار تاني في نفس اللحظة: مفيش كتابة تانية.
       ولو السبب إن النسخة اتقدمت (autosave أحدث وصل قبل التسليم) بنقولها صريحة
       عشان الطالب يعيد التسليم بأحدث إجابات بدل ما يتصحح على نسخة قديمة. */
    if (kind === 'submit' && await emergencyOn(env)) return { emergency: true };
    const now = await one(env, `SELECT state, answer_revision FROM ${P}attempts WHERE id=?`, at.id);
    if (revGuard && now && now.state === 'active' && +now.answer_revision !== +expectRev)
      return { conflict: true, revision: +now.answer_revision };
    const r0 = await one(env, `SELECT * FROM ${P}results WHERE attempt_id=?`, at.id);
    return { skipped: true, needsReview: !!(r0 && r0.pending_review), open: [], result: r0 };
  }
  const r = await one(env, `SELECT * FROM ${P}results WHERE attempt_id=?`, at.id);
  return { needsReview, open: openItems, result: r };
}

/* قفل المحاولة بعد انتهاء وقتها بالإجابات المحفوظة على السيرفر */
/* محاولة اتقفلت عشان الطالب بدأ امتحان تاني ومفيش فيها أي إجابة:
   بتتسجّل ملغاة من غير نتيجة، والطالب مايقدرش يبدأها تاني لوحده — المدرس بس يفتح إعادة. */
/* دمج أوقات الإجابات: الأحدث لكل سؤال بيكسب. القيمة الجاية من الشاشة مابتسبقش
   وقت السيرفر، فساعة جهاز غلط مابتخليش إجابة قديمة تبان أحدث من الحفظ الحقيقي. */
function mergeTs(storedJson, incoming) {
  let base = {};
  try { base = JSON.parse(storedJson || '{}') || {}; } catch (x) { base = {}; }
  if (!incoming || typeof incoming !== 'object') return Object.keys(base).length ? base : null;
  const cap = Date.now() + 60000;
  const out = Object.assign({}, base);
  Object.keys(incoming).forEach(k => {
    let v = +incoming[k];
    if (!isFinite(v) || v <= 0) return;
    if (v > cap) v = cap;
    if (!out[k] || v > +out[k]) out[k] = v;
  });
  return Object.keys(out).length ? out : null;
}
function noAnswers(a) {
  try {
    const o = (a && typeof a === 'object') ? a : {};
    const keys = Object.keys(o);
    if (!keys.length) return true;
    return keys.every(k => {
      const v = o[k];
      if (v === null || v === undefined || v === '') return true;
      if (Array.isArray(v)) return v.every(x => x === null || x === undefined || String(x).trim() === '');
      return false;
    });
  } catch (x) { return false; }
}
async function abandonAttempt(env, at, kind) {
  const stamp = nowIso();
  /* الحالة المتاحة في المخطط هي stopped؛ الإلغاء بيتميّز بحدثه وبعدم وجود نتيجة */
  /* الإلغاء ذرّي: بنشترط نفس رقم النسخة اللي قريناه، فلو autosave وصل في نفس اللحظة
     الإلغاء بيفشل وبنعيد المحاولة بدل ما نلغي محاولة اتغيّرت تحتها. */
  const upd = await run(env, `UPDATE ${P}attempts SET state='stopped', submitted_at=NULL
      WHERE id=? AND state='active' AND answer_revision=?`, at.id, +at.answer_revision || 0);
  if (!upd || !upd.meta || upd.meta.changes !== 1) return { conflict: true };
  await run(env, `INSERT INTO ${P}attempt_events(attempt_id,ts,kind,meta) VALUES(?,?,?,?)`,
    at.id, stamp, 'abandoned', JSON.stringify({ reason: kind || 'time_up' }));
  return { abandoned: true };
}
async function closeExpired(env, me, at, kind) {
  if (!at || at.state !== 'active') return null;
  /* كل مسار بيقفل محاولة (وقت خلص، إيقاف طارئ، امتحان تاني) بيمشي بنفس القاعدة:
     بنقرأ المحاولة من جديد، بنصحح على أحدث إجابات محفوظة، وبنمرر رقم النسخة في شرط الإغلاق.
     لو autosave أحدث وصل في نفس اللحظة (conflict) بنعيد القراءة والتجربة —
     عمرها ما بتتصحح على إجابات أقدم من اللي على السيرفر. */
  for (let i = 0; i < 3; i++) {
    const fresh = await one(env, `SELECT * FROM ${P}attempts WHERE id=?`, at.id);
    if (!fresh || fresh.state !== 'active') return null;
    let answers = {}, plays = {};
    try { answers = JSON.parse(fresh.answers_json || '{}'); } catch (x) {}
    try { plays = JSON.parse(fresh.plays_json || '{}'); } catch (x) {}
    /* محاولة من غير أي إجابة بتتسجّل ملغاة من غير نتيجة على كل المسارات
       (الوقت خلص، الإيقاف الطارئ، قفل المدرس، فتح امتحان تاني) — قاعدة واحدة،
       مش «صفر» على مسار و«ملغاة» على مسار تاني. */
    if (noAnswers(answers)) {
      const ab = await abandonAttempt(env, fresh, kind || 'time_up');
      if (!ab || !ab.conflict) return ab;
      continue;
    }
    const dl = deadlineMs(fresh);
    const res = await finalizeAttempt(env, me, fresh, answers, plays, nowIso(), kind || 'time_up',
      { deadline_at: fresh.deadline_at, late_ms: dl ? Date.now() - dl : null }, +fresh.answer_revision || 0);
    if (!res || !res.conflict) return res;
  }
  /* ثلاث محاولات فاشلة = الإغلاق ماحصلش. بنرجّع فشل صريح عشان مفيش مسار
     يقول للطالب أو للمدرس إن المحاولة اتقفلت وهي لسه شغالة. */
  return { failed: true };
}

function attemptDoneJson(res, me) {
  const r = res && res.result;
  if (res && res.needsReview) {
    return json({ ok: true, pending_review: true, open_count: (res.open || []).length,
      name: me.name, code: me.username, submitted_at: r ? r.submitted_at : nowIso() });
  }
  return json({ ok: true, ...resultPayload(r, me.username, { withKeys: releasedOf(r) }) });
}

async function studentOffers(env, me) {
  const groups = await all(env, `SELECT g.id, g.name, g.teacher_id, g.level_id FROM ${P}memberships m
    JOIN ${P}groups g ON g.id=m.group_id WHERE m.student_id=? AND m.removed_at IS NULL`, me.id);
  const gids = groups.map(g => g.id);
  const offers = [];
  if (gids.length) {
    const ph = gids.map(() => '?').join(',');
    const sess = await all(env, `SELECT * FROM ${P}sessions WHERE group_id IN (${ph})`, ...gids);
    const ge = await all(env, `SELECT ge.group_id, ge.exam_id, e.status, e.current_version,
        (SELECT v.id FROM ${P}exam_versions v WHERE v.exam_id=e.id AND v.version=e.current_version) AS version_id,
        (SELECT v.duration_min FROM ${P}exam_versions v WHERE v.exam_id=e.id AND v.version=e.current_version) AS dur
      FROM ${P}group_exams ge JOIN ${P}exams e ON e.id=ge.exam_id
      WHERE ge.open=1 AND ge.group_id IN (${ph})`, ...gids);
    const nowMs0 = Date.now();
    for (const x of ge) {
      if (!x.version_id) continue;
      if (sess.some(s => s.group_id === x.group_id && s.exam_id === x.exam_id)) continue;
      const g = groups.find(y => y.id === x.group_id);
      offers.push({ kind: 'group', id: 0, exam_id: x.exam_id, version_id: x.version_id,
        opens: isoZ(new Date(nowMs0 - 60000).toISOString()),
        latest: isoZ(new Date(nowMs0 + 365 * 24 * 3600 * 1000).toISOString()),
        dur: x.dur || 60, closed_at: null, group: g || null, teacher_id: g ? g.teacher_id : null });
    }
    for (const s of sess) {
      const g = groups.find(x => x.id === s.group_id);
      offers.push({ kind: 'group', id: s.id, exam_id: s.exam_id, version_id: s.exam_version_id,
        opens: isoZ(s.opens_at_utc), latest: isoZ(s.latest_start_utc), dur: s.duration_min,
        closed_at: s.closed_at, group: g || null, teacher_id: g ? g.teacher_id : null });
    }
  }
  const asg = await all(env, `SELECT * FROM ${P}assignments WHERE student_id=?`, me.id);
  for (const a of asg) {
    offers.push({ kind: 'assignment', id: a.id, exam_id: a.exam_id, version_id: a.exam_version_id,
      opens: isoZ(a.opens_at_utc), latest: isoZ(a.latest_start_utc), dur: a.duration_min,
      closed_at: a.closed_at, group: null, teacher_id: a.created_by || null, note: a.note });
  }
  const attempts = await all(env, `SELECT * FROM ${P}attempts WHERE student_id=? ORDER BY id`, me.id);
  const results = await all(env, `SELECT * FROM ${P}results WHERE student_id=?`, me.id);
  const exams = await all(env, `SELECT id,code,title_ar,title_de FROM ${P}exams`);
  return { groups, offers, attempts, results, exams };
}

/* one entry per exam the student can see, with its own availability and state */
/* اختيار العرض مرة واحدة: نفس الدالة بتستخدمها القائمة والبدء،
   فالجلسة والنسخة والمدة والمدرس كلهم بيجوا من نفس العرض. */
function offerScore(x, nowMs) {
  return (x.closed_at ? -1 : 0) + (nowMs >= Date.parse(x.opens) && nowMs <= Date.parse(x.latest) ? 100 : 0);
}
function pickOffer(offers, examId, nowMs) {
  let best = null;
  for (const o of offers) {
    if (o.exam_id !== examId) continue;
    if (!best) { best = o; continue; }
    const a = offerScore(o, nowMs), b = offerScore(best, nowMs);
    if (a > b || (a === b && Date.parse(o.opens) > Date.parse(best.opens))) best = o;
  }
  return best;
}
async function studentExamList(env, me) {
  const c = await studentOffers(env, me);
  const nowMs = Date.now();
  const byExam = new Map();
  for (const o of c.offers) {
    if (!byExam.has(o.exam_id)) byExam.set(o.exam_id, o);
  }
  for (const examId of Array.from(byExam.keys())) byExam.set(examId, pickOffer(c.offers, examId, nowMs));
  const out = [];
  for (const [examId, o] of byExam) {
    const exam = c.exams.find(e => e.id === examId) || { title_de: 'Exam', code: '' };
    const at = latestFor(c.attempts, examId);
    const res = at ? c.results.find(r => r.attempt_id === at.id) : null;
    const locks = await locksFor(env, o.teacher_id);
    const base = { exam_id: examId, title: exam.title_de, title_ar: exam.title_ar, code: exam.code,
      kind: o.kind, opens_at: o.opens, latest_start: o.latest, duration_min: o.dur };
    /* إعادة مفتوحة من المدرس: الامتحان بيرجع متاح للطالب بمحاولة جديدة،
       والنتيجة القديمة بتفضل زي ما هي عند المدرس. */
    if (at && at.state !== 'active' && at.retake_allowed && !locks.emergency && locks.master
        && !(o.kind === 'group' && !locks.teacherActive) && !o.closed_at) {
      out.push(Object.assign(base, { state: 'available', retake: true,
        attempt_no: (+at.attempt_no || 1) + 1, last_state: at.state }));
      continue;
    }
    /* محاولة اتلغت لأن الطالب بدأ امتحان تاني من غير إجابة: مش متاحة تاني لوحده */
    if (at && at.state === 'stopped' && !res) {
      out.push(Object.assign(base, { state: 'abandoned', attempt_no: at.attempt_no || 1 }));
      continue;
    }
    if (at && at.state === 'submitted') {
      /* النتيجة مستنية اعتماد المدرس: مفيش درجة ولا نسبة تطلع للطالب */
      if (res && res.pending_review) {
        out.push(Object.assign(base, { state: 'pending_review', submitted_at: res.submitted_at }));
        continue;
      }
      const shownScore = res ? res.score : at.score;
      out.push(Object.assign(base, { state: 'submitted', score: shownScore, of: at.total,
        pct: res ? res.pct : (at.total ? Math.round(shownScore * 100 / at.total) : 0) }));
      continue;
    }
    if (at && at.state === 'active') {
      if (locks.emergency) { out.push(Object.assign(base, { state: 'closed', why: 'emergency' })); continue; }
      out.push(Object.assign(base, { state: 'running', started_at: at.started_at, deadline_at: at.deadline_at }));
      continue;
    }
    if (o.closed_at) { out.push(Object.assign(base, { state: 'closed', why: 'session_closed' })); continue; }
    if (locks.emergency) { out.push(Object.assign(base, { state: 'closed', why: 'emergency' })); continue; }
    if (!locks.master) { out.push(Object.assign(base, { state: 'closed', why: 'master' })); continue; }
    if (o.kind === 'group' && !locks.teacherActive) { out.push(Object.assign(base, { state: 'closed', why: 'teacher' })); continue; }
    if (nowMs < Date.parse(o.opens)) { out.push(Object.assign(base, { state: 'closed', why: 'not_open_yet' })); continue; }
    if (nowMs > Date.parse(o.latest)) { out.push(Object.assign(base, { state: 'closed', why: 'latest_start_passed' })); continue; }
    out.push(Object.assign(base, { state: 'available' }));
  }
  out.sort((a, b) => (a.state === 'available' ? 0 : 1) - (b.state === 'available' ? 0 : 1) || a.exam_id - b.exam_id);
  return out;
}

async function studentContext(env, me, examId) {
  const list = await studentExamList(env, me);
  /* من غير exam_id: المحاولة الشغالة هي اللي بتتفتح — مش أول امتحان في القائمة،
     وإلا طالب عنده امتحان شغال وامتحان مسلَّم كان بيشوف النتيجة القديمة ومحاولته مستخبية */
  const pick = examId ? list.find(x => x.exam_id === examId)
    : (list.find(x => x.state === 'running') || list[0]);
  const c = await studentOffers(env, me);
  const sess = pick ? pickOffer(c.offers, pick.exam_id, Date.now()) : null;
  const attempt = pick ? latestFor(c.attempts, pick.exam_id) : null;
  const result = attempt ? (c.results.find(r => r.attempt_id === attempt.id) || null) : null;
  const group = sess ? sess.group : null;
  return { groups: c.groups, sess, attempt, result, group, entry: pick, list };
}

async function gradeAttempt(env, versionId, answers) {
  const qs = await all(env, `SELECT q.*, k.key_json FROM ${P}questions q
    LEFT JOIN ${P}question_keys k ON k.question_id=q.id
    JOIN ${P}sections s ON s.id=q.section_id WHERE s.version_id=? ORDER BY s.position, q.position`, versionId);
  const details = {};
  const open = [];
  let score = 0; let total = 0;
  for (const q of qs) {
    total += q.points;
    if (!q.key_json) {
      /* سؤال مفتوح (مقالي) بيتصحح من المدرس */
      if (q.type === 'text') open.push({ code: q.code, points: q.points, prompt: JSON.parse(q.prompt_json || '{}') });
      continue;
    }
    const key = JSON.parse(q.key_json);
    const a = answers ? answers[q.code] : undefined;
    if (q.type === 'mc') {
      const got = (a === null || a === undefined || a === '') ? null : +a;
      const ok = got !== null && got === key[0];
      details[q.code] = { ok, got: [got], exp: [key[0]], earned: ok ? Number(q.points) : 0, max_points: Number(q.points) };
      if (ok) score += Number(q.points);
    } else if (q.type === 'blanks') {
      const got = Array.isArray(a) ? a.map(x => String(x == null ? '' : x).trim()) : [];
      const exp = key.map(x => String(x));
      let right = 0;
      for (let i = 0; i < exp.length; i++) {
        if (normC(got[i]) !== '' && normC(got[i]) === normC(exp[i])) right++;
      }
      /* الدرجة بتتقسم على عدد الفراغات: سؤال بفراغين و4 درجات، فراغ صح = 2 */
      const earned = exp.length > 0 ? Math.round(Number(q.points) * right / exp.length * 100) / 100 : 0;
      details[q.code] = { ok: right === exp.length && exp.length > 0, got, exp, earned, max_points: Number(q.points) };
      score += earned;
    }
  }
  return { score: Math.round(score * 100) / 100, total, details, open };
}

async function examRoutes(env, me, path, method, body, request) {
  let m;
  /* ---------- student ---------- */
  if (me.role === 'student') {
    if (path === '/student/exams' && method === 'GET') {
      return json({ ok: true, exams: await studentExamList(env, me) });
    }

    if (path === '/student/exam' && method === 'GET') {
      const u = new URL(request.url);
      const wantId = +u.searchParams.get('exam_id') || 0;
      let c = await studentContext(env, me, wantId);
      /* المحاولة اللي وقتها خلص بتتقفل هنا بالإجابات المحفوظة، قبل ما الشاشة تعرض أي حاجة */
      if (c.attempt && c.attempt.state === 'active' && pastDeadline(c.attempt, 0)) {
        const cl = await closeExpired(env, me, c.attempt);
        if (!cl || cl.failed) return fail('close_failed', 503, { reason: 'time_up' });
        c = await studentContext(env, me, wantId);
      }
      /* الإيقاف الطارئ بيقفل المحاولة الشغالة قبل ما الشاشة تعرضها:
         مفيش محاولة بتفضل «شغالة» بعد الإيقاف. */
      if (c.attempt && c.attempt.state === 'active' && await emergencyOn(env)) {
        const cl = await closeExpired(env, me, c.attempt, 'emergency_stop');
        if (!cl || cl.failed) return fail('close_failed', 503, { reason: 'emergency_stop' });
        c = await studentContext(env, me, wantId);
      }
      const list = c.list || [];
      if (!c.entry) return json({ ok: true, state: 'none', why: 'not_assigned', exams: list });
      const e = c.entry;
      if (e.state === 'running') {
        const payload = await examPayload(env, c.attempt.exam_version_id, false);
        return json({ ok: true, state: 'running', exam: payload, exams: list, server_now: nowIso(),
          attempt: { id: c.attempt.id, version_id: c.attempt.exam_version_id,
            started_at: c.attempt.started_at, deadline_at: c.attempt.deadline_at,
            revision: +c.attempt.answer_revision || 0,
            answers: JSON.parse(c.attempt.answers_json || '{}'), plays: JSON.parse(c.attempt.plays_json || '{}'),
            answers_ts: JSON.parse(c.attempt.answers_ts_json || '{}') } });
      }
      if (e.state === 'pending_review') {
        return json({ ok: true, state: 'pending_review', exams: list,
          exam: { exam_id: e.exam_id, title: e.title }, submitted_at: e.submitted_at });
      }
      if (e.state === 'submitted') {
        if (c.result && c.result.pending_review) {
          return json({ ok: true, state: 'pending_review', exams: list,
            exam: { exam_id: e.exam_id, title: e.title }, submitted_at: c.result.submitted_at });
        }
        const ex2 = await examPayload(env, c.result ? c.result.exam_version_id : c.attempt.exam_version_id, false);
        /* مفيش مفاتيح إجابة للطالب قبل ما المدرس يعتمد ويطلق المراجعة */
        const rp2 = resultPayload(c.result, me.username, { withKeys: releasedOf(c.result) });
        return json({ ok: true, state: 'submitted', exams: list, exam: ex2,
          sections: sectionScores(ex2, rp2.details), result: rp2 });
      }
      if (e.state === 'abandoned') {
        /* محاولة ملغاة: الشاشة بتقول كده، ومافيش أسئلة بتتبعت للطالب
           (كانت بتخرج كأن الامتحان متاح وده كان بيسمح بقراءة الأسئلة ببلاش). */
        return json({ ok: true, state: 'abandoned', why: 'abandoned', exams: list,
          exam: { exam_id: e.exam_id, title: e.title } });
      }
      if (e.state === 'closed') {
        /* وقت الفتح وآخر بداية بيتبعتوا مع الحالة المقفولة، عشان الطالب يشوف
           امتى يرجع بدل ما الرسالة تقول «لسه مفتحش» من غير وقت. */
        return json({ ok: true, state: 'closed', why: e.why, exams: list,
          session: { opens_at: e.opens_at || null, latest_start: e.latest_start || null },
          exam: { exam_id: e.exam_id, title: e.title } });
      }
      /* الطالب مابيستلمش الأسئلة قبل ما المحاولة تبدأ فعلاً: بيانات الامتحان وإحصاءاته بس */
      const payload = await examMeta(env, c.sess.version_id);
      return json({ ok: true, state: 'available', exam: payload, exams: list,
        retake: !!e.retake, attempt_no: e.attempt_no || 1,
        session: { opens_at: e.opens_at, latest_start: e.latest_start, duration_min: e.duration_min } });
    }

    if (path === '/student/attempt/start' && method === 'POST') {
      const b = await body();
      const wantId = +((b && b.exam_id) || 0);
      let c = await studentContext(env, me, wantId);
      if (!c.entry) return fail('not_assigned', 403);
      if (c.attempt && c.attempt.state === 'active' && pastDeadline(c.attempt, 0)) {
        const cl = await closeExpired(env, me, c.attempt);
        if (!cl || cl.failed) return fail('close_failed', 503, { reason: 'time_up' });
        c = await studentContext(env, me, wantId);
      }
      const e = c.entry;
      /* الإعادة: المدرس (أو الإدارة) بس اللي بيفتحها. من غيرها المحاولة المنتهية بتقفل الباب. */
      const retakeOk = !!(c.attempt && c.attempt.retake_allowed && c.attempt.state !== 'active');
      if (c.attempt && c.attempt.state === 'submitted' && !retakeOk) {
        /* نتيجة مستنية تصحيح المدرس مابتطلعش من هنا بدرجة */
        if (c.result && c.result.pending_review) return fail('finished_pending', 409);
        return fail('finished', 409, { score: c.attempt.score, of: c.attempt.total });
      }
      if (c.attempt && c.attempt.state !== 'active' && !retakeOk) {
        return fail('finished', 409, { state: c.attempt.state });
      }
      if (c.attempt && c.attempt.state === 'active' && await emergencyOn(env)) {
        const res = await closeExpired(env, me, c.attempt, 'emergency_stop');
        /* الإغلاق ممكن يفشل (تعارض متكرر): بنقولها صريحة بدل ما نرجّع شاشة نتيجة */
        if (!res || res.failed) return fail('close_failed', 409, { reason: 'emergency_stop' });
        return attemptDoneJson(res, me);
      }
      if (c.attempt && c.attempt.state === 'active') {
        const payload = await examPayload(env, c.attempt.exam_version_id, false);
        return json({ ok: true, resumed: true, exam_id: c.attempt.exam_id, exam: payload, server_now: nowIso(),
          attempt: { id: c.attempt.id, version_id: c.attempt.exam_version_id,
            started_at: c.attempt.started_at, deadline_at: c.attempt.deadline_at,
            revision: +c.attempt.answer_revision || 0,
            answers: JSON.parse(c.attempt.answers_json || '{}'), plays: JSON.parse(c.attempt.plays_json || '{}'),
            answers_ts: JSON.parse(c.attempt.answers_ts_json || '{}') } });
      }
      if (retakeOk) {
        /* الإعادة المفتوحة من المدرس بتتخطى نافذة الوقت بس،
           مش الإيقاف الطارئ ولا قفل الامتحانات ولا قفل الجلسة. */
        const rw = (e.state === 'closed' ? (e.why || '') : '');
        if (rw && rw !== 'latest_start_passed' && rw !== 'not_open_yet') return fail('closed', 403, { why: rw });
      } else if (e.state !== 'available') return fail('closed', 403, { why: e.why || 'closed' });
      /* امتحان واحد في الوقت نفسه: أي محاولة شغالة لامتحان تاني بتتقفل الأول
         (بالإجابات المحفوظة) وبعدها الطالب يقدر يبدأ. */
      const others = await all(env, `SELECT id,exam_id FROM ${P}attempts WHERE student_id=? AND state='active' AND exam_id<>?`, me.id, e.exam_id);
      if (others.length) {
        const co = await closeOtherActive(env, me, e.exam_id);
        if (co.failed) return fail('close_failed', 409, { reason: 'other_exam' });
      }
      const started = new Date();
      const deadline = new Date(started.getTime() + e.duration_min * 60000).toISOString();
      /* المجموعة والمدرس بيتثبّتوا على المحاولة لحظة البدء، مش بيتحسبوا وقت التسليم */
      const startGroup = (c.sess && c.sess.kind === 'group' && c.sess.group) ? c.sess.group : null;
      const startGroupId = startGroup ? (startGroup.id || null) : null;
      const startTeacherId = startGroup ? (startGroup.teacher_id || null) : ((c.sess && c.sess.teacher_id) || null);
      const prev = retakeOk ? c.attempt : null;
      /* الإعادة بتمشي على النسخة اللي اتثبتت وقت المنح، لو المدرس اختار واحدة */
      const pinnedVer = (prev && prev.retake_version_id) ? +prev.retake_version_id : 0;
      const startVerId = pinnedVer || (c.sess ? c.sess.version_id : 0);
      /* محاولة شغالة واحدة بس لكل طالب: فهرس فريد بيمنع اتنين في نفس اللحظة،
         ولو التانية سبقتنا بنقفلها ونعيد المحاولة */
      for (let attemptTry = 0; attemptTry < 3; attemptTry++) {
        const left = await all(env, `SELECT id FROM ${P}attempts WHERE student_id=? AND state='active' AND exam_id<>?`, me.id, e.exam_id);
        if (left.length) {
          const co = await closeOtherActive(env, me, e.exam_id);
          if (co.failed) return fail('close_failed', 409, { reason: 'other_exam' });
        }
        try {
          /* الإيقاف الطارئ شرط في نفس الإدخال: محاولة جديدة مابتتفتحش بعد الإيقاف
             حتى لو العلم اتكتب بين الفحص والكتابة. */
          const ins = await run(env, `INSERT INTO ${P}attempts(student_id,exam_id,exam_version_id,session_id,started_at,deadline_at,state,answers_json,plays_json,group_id,teacher_id,attempt_no,retake_of,opened_by,opened_at)
            SELECT ?,?,?,?,?,?,'active','{}','{}',?,?,?,?,?,?
            WHERE NOT EXISTS (SELECT 1 FROM ${P}settings WHERE key='emergency_stop_at' AND value<>'')`,
            me.id, e.exam_id, startVerId, (c.sess && c.sess.kind === 'group' && c.sess.id) ? c.sess.id : null, started.toISOString(), deadline,
            startGroupId, startTeacherId,
            prev ? ((+prev.attempt_no || 1) + 1) : 1, prev ? prev.id : null,
            prev ? prev.retake_allowed_by : null, prev ? prev.retake_allowed_at : null);
          if (ins && ins.meta && ins.meta.changes === 1) break;
          if (await emergencyOn(env)) return fail('emergency_stop', 409, { started: false });
          continue;
        } catch (insErr) {
          if (!/UNIQUE/i.test(String((insErr && insErr.message) || insErr))) throw insErr;
        }
      }
      /* الإذن بيتستهلك مرة واحدة: مش يفضل مفتوح لمحاولة تالتة */
      if (prev) await run(env, `UPDATE ${P}attempts SET retake_allowed=0, retake_version_id=NULL WHERE id=?`, prev.id);
      const at = await one(env, `SELECT * FROM ${P}attempts WHERE student_id=? AND exam_id=? ORDER BY id DESC LIMIT 1`, me.id, e.exam_id);
      await run(env, `INSERT INTO ${P}attempt_events(attempt_id,ts,kind,meta) VALUES(?,?,'start',?)`,
        at.id, nowIso(), JSON.stringify({ offer: (c.sess ? c.sess.kind : 'none') + ':' + (c.sess ? c.sess.id : 0),
          retake_of: prev ? prev.id : null, attempt_no: at.attempt_no || 1 }));
      const payload = await examPayload(env, at.exam_version_id, false);
      return json({ ok: true, exam_id: at.exam_id, exam: payload, server_now: nowIso(),
        attempt: { id: at.id, version_id: at.exam_version_id, started_at: at.started_at, deadline_at: at.deadline_at, answers: {}, plays: {} } });
    }

    if (path === '/student/attempt/event' && method === 'POST') {
      const b = await body();
      const evExam = +((b && b.exam_id) || 0);
      if (!evExam) return fail('bad_exam_id', 400, { detail: 'exam_id مطلوب' });
      const at = await attemptFor(env, me, evExam, false);
      /* طلب قديم جاي من محاولة سابقة: مايتكتبش على المحاولة الجديدة */
      const evWant = +((b && b.attempt_id) || 0);
      if (at && evWant && evWant !== at.id) return fail('stale_attempt', 409, { current: at.id });
      if (at) await run(env, `INSERT INTO ${P}attempt_events(attempt_id,ts,kind,meta) VALUES(?,?,?,?)`,
        at.id, nowIso(), String(b.kind || 'event').slice(0, 60), JSON.stringify({ count: b.count || 1 }));
      return json({ ok: true });
    }

    if (path === '/student/attempt/autosave' && method === 'POST') {
      const b = await body();
      const asExam = +((b && b.exam_id) || 0);
      if (!asExam) return fail('bad_exam_id', 400, { detail: 'exam_id مطلوب' });
      const at = await attemptFor(env, me, asExam, false);
      if (!at || at.state !== 'active') return fail('no_attempt', 409);
      /* إجابة قديمة من محاولة سابقة (اتأخرت في الشبكة) مايصحّ تعدّل محاولة جديدة */
      const asWant = +((b && b.attempt_id) || 0);
      if (asWant && asWant !== at.id) return fail('stale_attempt', 409, { current: at.id });
      /* الإيقاف الطارئ بيقفل المحاولة الشغالة بالإجابات المحفوظة */
      if (await emergencyOn(env)) {
        const res = await closeExpired(env, me, at, 'emergency_stop');
        if (!res || res.failed) return fail('close_failed', 409, { reason: 'emergency_stop' });
        return fail('emergency_stop', 409, { submitted: true, pending_review: !!(res && res.needsReview) });
      }
      /* بعد الوقت مفيش حفظ جديد: المحاولة بتتقفل بالإجابات اللي اتحفظت قبل كده */
      if (pastDeadline(at, 0)) {
        const res = await closeExpired(env, me, at);
        if (!res || res.failed) return fail('close_failed', 409, { reason: 'time_up' });
        return fail('time_up', 409, { submitted: true, deadline_at: at.deadline_at,
          pending_review: !!(res && res.needsReview) });
      }
      /* الحفظ مسموح للمحاولة الشغالة بس: لو التسليم/الإيقاف/انتهاء الوقت قفلها في نفس اللحظة،
         الحفظ ده مابيكتبش فوق الإجابات اللي اتصححت */
      /* ترتيب الحفظ: كل حفظ بيقول على أي نسخة اتبنى، ولو نسخة أقدم وصلت بعد
         نسخة أحدث بيترفض بـ 409 بدل ما يكتب فوق الجديد. */
      const rev = (b && typeof b.revision === 'number') ? b.revision : null;
      /* مفيش حفظ من غير رقم نسخة: الحفظ اللي مش عارف هو مبني على أنهي نسخة
         ممكن يكتب فوق إجابات أحدث منه. */
      if (rev === null) return fail('revision_required', 409, { revision: +at.answer_revision || 0 });
      /* الإيقاف الطارئ جزء من شرط الحفظ نفسه: لو العلم اتكتب بين الفحص والكتابة
         الحفظ مابيعديش، فمفيش إجابة بتتحفظ بعد الإيقاف. */
      const guard = ` AND NOT EXISTS (SELECT 1 FROM ${P}settings WHERE key='emergency_stop_at' AND value<>'')`;
      /* كل حفظ بياخد أوقات الإجابات (key → ms) وبيحتفظ بالأحدث لكل سؤال،
         فالدمج بعد كده بيقدر يعرف مين الأحدث: السيرفر ولا الشاشة. */
      const tsJson = JSON.stringify(mergeTs(at.answers_ts_json, b.ats) || {});
      const upd = rev === null
        ? await run(env, `UPDATE ${P}attempts SET answers_json=?, plays_json=?, answers_ts_json=?, autosave_at=?, answer_revision=answer_revision+1
            WHERE id=? AND state='active'` + guard,
            JSON.stringify(b.answers || {}), JSON.stringify(b.plays || {}), tsJson, nowIso(), at.id)
        : await run(env, `UPDATE ${P}attempts SET answers_json=?, plays_json=?, answers_ts_json=?, autosave_at=?, answer_revision=answer_revision+1
            WHERE id=? AND state='active' AND answer_revision=?` + guard,
            JSON.stringify(b.answers || {}), JSON.stringify(b.plays || {}), tsJson, nowIso(), at.id, rev);
      if (!upd || !upd.meta || upd.meta.changes !== 1) {
        const cur = await one(env, `SELECT state, answer_revision FROM ${P}attempts WHERE id=?`, at.id);
        if (cur && cur.state === 'active' && rev !== null) {
          /* الحفظ اترفض لأن الإيقاف الطارئ اشتغل في نفس اللحظة: بنقفل بالإجابات
             اللي اتحفظت قبله، مش بنقول للطالب إن الحفظ فشل من غير سبب. */
          if (await emergencyOn(env)) {
            const res = await closeExpired(env, me, at, 'emergency_stop');
            if (!res || res.failed) return fail('close_failed', 409, { reason: 'emergency_stop' });
            return fail('emergency_stop', 409, { submitted: true, pending_review: !!(res && res.needsReview) });
          }
          return fail('revision_conflict', 409, { revision: cur.answer_revision });
        }
        return fail('attempt_closed', 409, { state: cur ? cur.state : 'gone' });
      }
      return json({ ok: true, at: nowIso(), revision: rev === null ? (+at.answer_revision || 0) + 1 : rev + 1,
        answers_ts: mergeTs(at.answers_ts_json, b.ats) || {} });
    }

    if (path === '/student/attempt/submit' && method === 'POST') {
      const b = await body();
      /* محاولة الطالب في الامتحان اللي بيبعته هو — مفيش رجوع لآخر محاولة */
      const subExam = +((b && b.exam_id) || 0);
      if (!subExam) return fail('bad_exam_id', 400, { detail: 'exam_id مطلوب' });
      const at = await attemptFor(env, me, subExam, false);
      if (!at) return fail('no_attempt', 409);
      /* تسليم قديم جاي من محاولة سابقة مايسلّمش المحاولة الجديدة بإجابات قديمة */
      const subWant = +((b && b.attempt_id) || 0);
      if (subWant && subWant !== at.id) return fail('stale_attempt', 409, { current: at.id });
      if (at.state !== 'active') {
        /* محاولة مقفولة (اتسلمت، خلص وقتها، أو اتلغت): مفيش تسليم جديد عليها */
        const r = await one(env, `SELECT * FROM ${P}results WHERE attempt_id=?`, at.id);
        if (at.state === 'submitted') return attemptDoneJson({ needsReview: !!(r && r.pending_review), open: [], result: r }, me);
        return fail('finished', 409, { state: at.state });
      }
      /* تسليم مبني على نسخة إجابات أقدم من المحفوظ: بيترفض بدل ما يكتب فوق الأحدث */
      const subRev = (b && typeof b.revision === 'number') ? b.revision : null;
      /* التسليم لازم يقول هو مبني على أنهي نسخة: من غير رقم نسخة السيرفر مش قادر
         يضمن إنه بيصحح على أحدث إجابات. */
      if (subRev === null) return fail('revision_required', 409, { revision: +at.answer_revision || 0 });
      if (+at.answer_revision !== subRev)
        return fail('revision_conflict', 409, { revision: +at.answer_revision });
      if (await emergencyOn(env)) {
        const res = await closeExpired(env, me, at, 'emergency_stop');
        if (!res || res.failed) return fail('close_failed', 409, { reason: 'emergency_stop' });
        return attemptDoneJson(res, me);
      }
      /* متأخر عن الوقت بأكتر من السماح: بيتحسب اللي اتحفظ على السيرفر، مش اللي جاي دلوقتي */
      if (pastDeadline(at, 0)) {
        const res = await closeExpired(env, me, at);
        if (!res || res.failed) return fail('close_failed', 409, { reason: 'time_up' });
        return attemptDoneJson(res, me);
      }
      /* أوقات الإجابات بتتحسب هنا وبتتكتب جوه نفس معاملة التسليم (finalizeAttempt) */
      const subTs = mergeTs(at.answers_ts_json, b.ats);
      const res = await finalizeAttempt(env, me, at, b.answers || {}, b.plays || {}, nowIso(), 'submit', null, subRev,
        subTs ? JSON.stringify(subTs) : null);
      if (res && res.emergency) return fail('emergency_stop', 409, { submitted: false });
      if (res && res.conflict) return fail('revision_conflict', 409, { revision: res.revision });
      return attemptDoneJson(res, me);
    }

    if (path === '/student/result' && method === 'GET') {
      const r = await one(env, `SELECT * FROM ${P}results WHERE student_id=? ORDER BY id DESC LIMIT 1`, me.id);
      if (!r) return fail('not_found', 404);
      /* سياسة واحدة: أي نتيجة مستنية تصحيح المدرس مابتخرجش من السيرفر بالدرجة ولا بالتفاصيل */
      if (r.pending_review) {
        const e = await one(env, `SELECT e.id, e.code, e.title_de, e.title_ar FROM ${P}exams e WHERE e.id=?`, r.exam_id);
        return json({ ok: true, state: 'pending_review', submitted_at: r.submitted_at,
          exam: e ? { exam_id: e.id, code: e.code, title: e.title_de, title_ar: e.title_ar } : null });
      }
      const ex = await examPayload(env, r.exam_version_id, false);
      /* الأقسام بتتحسب من التفاصيل الكاملة على السيرفر، بعدين المفاتيح تتشال من الرد */
      const full = JSON.parse(r.detail_json || '{}');
      const rp = resultPayload(r, me.username, { withKeys: releasedOf(r) });
      return json({ ok: true, exam: ex, sections: sectionScores(ex, full), ...rp });
    }
  }

  /* ---------- staff: exam builder ---------- */
  if (me.role === 'student' && (path === '/exams' || path.startsWith('/exams/'))) return fail('forbidden', 403);
  if (me.role === 'owner' || me.role === 'teacher') {
    if (path === '/exams' && method === 'GET') {
      const exams = await all(env, `SELECT e.id,e.code,e.title_ar,e.title_de,e.status,e.current_version,e.created_by,e.shared_all,
          COALESCE(l.code,'') AS level_code, COALESCE(t.role,'') AS creator_role, COALESCE(t.name,'') AS creator_name,
          (SELECT count(*) FROM ${P}exam_versions v WHERE v.exam_id=e.id) AS versions
        FROM ${P}exams e JOIN ${P}levels l ON l.id=e.level_id
        LEFT JOIN ${P}teachers t ON t.id=e.created_by ORDER BY e.id`);
      /* المدرس بيشوف بتاعه، أو المشترك مع الكل، أو اللي عملته الإدارة. صاحب الامتحان أو المالك بس يعدّل */
      const visible = me.role === 'owner' ? exams
        : exams.filter(x => x.created_by === me.id || x.shared_all === 1 || x.creator_role === 'owner');
      return json({ ok: true, exams: visible.map(x => Object.assign({}, x,
        { mine: x.created_by === me.id, can_edit: me.role === 'owner' || x.created_by === me.id })) });
    }
    if (path === '/exams' && method === 'POST') {
      const b = await body();
      const title = String(b.title_de || '').trim(), code = String(b.code || '').trim();
      if (!title || !code) return fail('bad_input');
      const lv = await one(env, `SELECT id FROM ${P}levels WHERE id=?`, +b.level_id || 0);
      if (!lv) return fail('bad_level');
      await run(env, `INSERT INTO ${P}exams(code,level_id,title_ar,title_de,status,created_at,created_by,shared_all) VALUES(?,?,?,?,'draft',?,?,0)`,
        code, lv.id, String(b.title_ar || title), title, nowIso(), me.id);
      const e = await one(env, `SELECT id FROM ${P}exams WHERE code=?`, code);
      await audit(env, me, 'exam.create', 'exam:' + e.id, { code }, request);
      return json({ ok: true, exam: { id: e.id, code } });
    }
    m = path.match(/^\/exams\/(\d+)$/);
    if (m && method === 'GET') {
      const e = await one(env, `SELECT * FROM ${P}exams WHERE id=?`, +m[1]);
      if (!e) return fail('not_found', 404);
      const creator = e.created_by ? await one(env, `SELECT role FROM ${P}teachers WHERE id=?`, e.created_by) : null;
      const canSee = me.role === 'owner' || e.created_by === me.id || e.shared_all === 1 || (creator && creator.role === 'owner');
      if (!canSee) return fail('forbidden', 403, { detail: 'الامتحان ده مش بتاعك' });
      const canEdit = canEditExam(me, e);
      /* المحرر بيفتح أحدث نسخة (مسودة أو منشورة)، وبيرجّع معاها المنشور
         عشان الشاشة تقول للمدرس إن اللي قدامه مسودة لسه ماتنشرتش. */
      const latest = await one(env, `SELECT * FROM ${P}exam_versions WHERE exam_id=? ORDER BY version DESC LIMIT 1`, e.id);
      const v = latest || null;
      if (!v) return json({ ok: true, exam: e, can_edit: canEdit, version: null, structure: null, is_draft: false });
      return json({ ok: true, exam: e, can_edit: canEdit, version: v, structure: await examPayload(env, v.id, true),
        is_draft: !v.published_at || v.version !== e.current_version,
        published_version: e.current_version || null, latest_version: v.version });
    }
    m = path.match(/^\/exams\/(\d+)\/versions$/);
    if (m && method === 'GET') {
      const eidv = +m[1];
      const exv = await one(env, `SELECT e.id, e.created_by, e.shared_all, COALESCE(t.role,'') AS creator_role
        FROM ${P}exams e LEFT JOIN ${P}teachers t ON t.id=e.created_by WHERE e.id=?`, eidv);
      if (!exv) return fail('not_found', 404);
      const canSeeV = me.role === 'owner' || exv.created_by === me.id || exv.shared_all === 1 || exv.creator_role === 'owner';
      if (!canSeeV) return fail('forbidden', 403);
      const vers = await all(env, `SELECT id, version, published_at FROM ${P}exam_versions WHERE exam_id=? ORDER BY version`, eidv);
      return json({ ok: true, versions: vers });
    }
    if (m && method === 'POST') {
      const e = await one(env, `SELECT * FROM ${P}exams WHERE id=?`, +m[1]);
      if (!e) return fail('not_found', 404);
      if (!canEditExam(me, e)) return fail('not_your_exam', 403, { detail: 'الامتحان ده مش بتاعك — تقدر تشوفه بس' });
      const b = await body();
      const secs = Array.isArray(b.sections) ? b.sections : [];
      const TYPES = ['mc', 'blanks', 'text', 'example'];
      for (const s of secs) for (const it of (s.items || [])) {
        if (!TYPES.includes(it.type)) return fail('bad_item_type', 400, { detail: String(it.type || '') });
        if (it.points === undefined || it.points === null || it.points === '') it.points = autoItemPoints(it);
        if (!(+it.points >= 0)) return fail('bad_item_points', 400, { detail: String(it.points) });
        if (it.type === 'mc' && !Array.isArray(it.options)) return fail('bad_item_options', 400, { detail: String(it.id || '') });
      }
      let total = 0;
      for (const s of secs) for (const it of (s.items || [])) total += (+it.points || 0);
      /* رقم النسخة بيتحجز الأول بشكل ذري: لو نسخة تانية سبقتنا في نفس اللحظة
         القيد (exam_id,version) بيرفض، وبنعيد المحاولة برقم جديد.
         كده مستحيل نسختين ياخدوا نفس الرقم، والتراجع بيمس نسختنا بس. */
      let verRow = null;
      for (let attempt = 0; attempt < 4 && !verRow; attempt++) {
        try {
          verRow = await env.DB.prepare(`INSERT INTO ${P}exam_versions(exam_id,version,title_ar,title_de,total_points,duration_min,created_by,created_at)
            SELECT ?,COALESCE(MAX(version),0)+1,?,?,?,?,?,? FROM ${P}exam_versions WHERE exam_id=?
            RETURNING id, version`)
            .bind(e.id, b.title_ar || e.title_ar, b.title_de || e.title_de, total, +b.duration_min || 60, me.id, nowIso(), e.id).first();
        } catch (err) { verRow = null; }
      }
      if (!verRow) return fail('version_busy', 409, { detail: 'مقدرتش أحجز رقم نسخة جديد دلوقتي — جرّب تاني' });
      const version = +verRow.version, versionId = +verRow.id;
      const SEC = `(SELECT id FROM ${P}sections WHERE version_id=${versionId} AND position=?)`;
      const stmts = [];
      for (let si = 0; si < secs.length; si++) {
        const s = secs[si];
        stmts.push(env.DB.prepare(`INSERT INTO ${P}sections(version_id,position,kind,num_label,title_ar,title_de,intro,audio_key,code,audio_json)
          VALUES(${versionId},?,?,?,?,?,?,?,?,?)`).bind(si + 1, 'mixed', s.num || '', s.title || '', s.de || '',
          s.intro || null, (s.audio && s.audio.src) || null, s.id || ('s' + (si + 1)), s.audio ? JSON.stringify(s.audio) : null));
        const items = s.items || [];
        for (let ii = 0; ii < items.length; ii++) {
          const it = items[ii];
          const prompt = {};
          ['lines', 'blanks', 'bullets', 'note', 'clock', 'q', 'images', 'optionImages', 'imageAlt', 'num', 'asPassage', 'exampleAnswer', 'lineKinds'].forEach(k => { if (it[k] !== undefined) prompt[k] = it[k]; });
          stmts.push(env.DB.prepare(`INSERT INTO ${P}questions(section_id,position,type,points,prompt_json,hint,code)
            VALUES(${SEC},?,?,?,?,?,?)`).bind(si + 1, ii + 1, it.type, +it.points || 0,
            JSON.stringify(prompt), it.hint || null, it.id || ('q' + (ii + 1))));
          const opts = it.options || [];
          for (let oi = 0; oi < opts.length; oi++)
            stmts.push(env.DB.prepare(`INSERT INTO ${P}options(question_id,position,label) VALUES(
              (SELECT id FROM ${P}questions WHERE section_id=${SEC} AND position=?),?,?)`)
              .bind(si + 1, ii + 1, oi, String(opts[oi])));
          /* keys are normalised server-side: mc -> [index], blanks -> [text...] */
          let ans = it.answer;
          if (ans !== null && ans !== undefined) {
            if (it.type === 'mc') {
              const n = Array.isArray(ans) ? +ans[0] : +ans;
              ans = isNaN(n) ? null : [n];
            } else if (it.type === 'blanks') {
              ans = (Array.isArray(ans) ? ans : [ans]).map(x => String(x == null ? '' : x));
            }
            if (ans !== null && ans !== undefined && !(Array.isArray(ans) && ans.length === 0))
              stmts.push(env.DB.prepare(`INSERT INTO ${P}question_keys(question_id,key_json) VALUES(
                (SELECT id FROM ${P}questions WHERE section_id=${SEC} AND position=?),?)`)
                .bind(si + 1, ii + 1, JSON.stringify(ans)));
          }
        }
      }
      /* المحتوى كله في دفعة واحدة (معاملة واحدة). لو الدفعة كبيرة على الحد،
         بنقسمها، والتراجع بيمس النسخة اللي إحنا حجزناها بالـ id بتاعها بس. */
      try {
        try {
          await env.DB.batch(stmts);
        } catch (bigErr) {
          for (let i = 0; i < stmts.length; i += 40) await env.DB.batch(stmts.slice(i, i + 40));
        }
      } catch (err) {
        await run(env, `DELETE FROM ${P}question_keys WHERE question_id IN (SELECT q.id FROM ${P}questions q
          JOIN ${P}sections s ON s.id=q.section_id WHERE s.version_id=?)`, versionId);
        await run(env, `DELETE FROM ${P}options WHERE question_id IN (SELECT q.id FROM ${P}questions q
          JOIN ${P}sections s ON s.id=q.section_id WHERE s.version_id=?)`, versionId);
        await run(env, `DELETE FROM ${P}questions WHERE section_id IN (SELECT id FROM ${P}sections WHERE version_id=?)`, versionId);
        await run(env, `DELETE FROM ${P}sections WHERE version_id=?`, versionId);
        await run(env, `DELETE FROM ${P}exam_versions WHERE id=?`, versionId);
        return fail('server', 500, { detail: String((err && err.message) || err) });
      }
      await audit(env, me, 'exam.version_create', 'exam:' + e.id, { version, total }, request);
      return json({ ok: true, version, version_id: versionId, total_points: total });
    }
    m = path.match(/^\/exams\/(\d+)\/share$/);
    if (m && method === 'POST') {
      if (me.role !== 'owner') return fail('forbidden', 403);
      const b = await body();
      const e = await one(env, `SELECT * FROM ${P}exams WHERE id=?`, +m[1]);
      if (!e) return fail('not_found', 404);
      const shared = b.shared ? 1 : 0;
      await run(env, `UPDATE ${P}exams SET shared_all=?, updated_at=? WHERE id=?`, shared, nowIso(), e.id);
      await audit(env, me, 'exam.share', 'exam:' + e.id, { shared }, request);
      return json({ ok: true, shared });
    }
    m = path.match(/^\/exams\/(\d+)\/publish$/);
    if (m && method === 'POST') {
      const b = await body();
      const e = await one(env, `SELECT * FROM ${P}exams WHERE id=?`, +m[1]);
      if (!e) return fail('not_found', 404);
      if (!canEditExam(me, e)) return fail('not_your_exam', 403, { detail: 'الامتحان ده مش بتاعك — تقدر تشوفه بس' });
      const v = await one(env, `SELECT * FROM ${P}exam_versions WHERE exam_id=? AND version=?`, e.id, +b.version || 0);
      if (!v) return fail('bad_version', 404);
      /* فحص كامل قبل النشر: امتحان فاضي، مفتاح بره الاختيارات، اختيارات فاضية،
         عدد الفراغات مش مطابق، أكواد مكررة، سؤال كتابي عليه مفتاح تلقائي،
         مجموع صفر، مدة غلط. كل المشاكل بترجع مع بعض عشان تتصلح مرة واحدة. */
      const vsecs = await all(env, `SELECT id,code FROM ${P}sections WHERE version_id=? ORDER BY position`, v.id);
      const vitems = await all(env, `SELECT q.code,q.type,q.points,q.prompt_json,k.key_json,
          (SELECT count(*) FROM ${P}options o WHERE o.question_id=q.id) AS opts,
          (SELECT count(*) FROM ${P}options o WHERE o.question_id=q.id AND trim(COALESCE(o.label,''))='') AS empty_opts
        FROM ${P}questions q JOIN ${P}sections s ON s.id=q.section_id
        LEFT JOIN ${P}question_keys k ON k.question_id=q.id
        WHERE s.version_id=? ORDER BY s.position, q.position`, v.id);
      const problems = [];
      const addP = (code, detail, q) => problems.push({ code, detail, q: q || null });
      const scored = vitems.filter(q => q.type === 'mc' || q.type === 'blanks');
      const real = vitems.filter(q => q.type !== 'example');
      if (!vsecs.length || !vitems.length) addP('empty_exam', 'الامتحان فاضي — مفيش أقسام أو أسئلة');
      else if (!real.length) addP('empty_exam', 'الامتحان كله أمثلة — مفيش سؤال بيتحسب');
      if (!(+v.total_points > 0)) addP('zero_total', 'مجموع درجات الامتحان صفر');
      if (!(+v.duration_min > 0)) addP('bad_duration', 'مدة الامتحان لازم تكون أكبر من صفر');
      const seen = {};
      for (const q of vitems) {
        const code = String(q.code || '').trim();
        if (code) { seen[code] = (seen[code] || 0) + 1; }
      }
      const dups = Object.keys(seen).filter(c => seen[c] > 1);
      if (dups.length) addP('duplicate_codes', 'أكواد أسئلة مكررة: ' + dups.join('، '));
      for (const q of vitems) {
        let key = null;
        try { key = q.key_json ? JSON.parse(q.key_json) : null; } catch (e) { key = null; }
        if (q.type === 'text') {
          if (key) addP('text_with_key', 'سؤال كتابي عليه إجابة تلقائية — لازم يتصحح يدوي', q.code);
          continue;
        }
        if (q.type !== 'mc' && q.type !== 'blanks') continue;
        if (!key) { addP('missing_key', 'سؤال من غير إجابة صح', q.code); continue; }
        if (q.type === 'mc') {
          if (+q.opts < 2) addP('mc_needs_options', 'سؤال اختيار من متعدد بأقل من اختيارين', q.code);
          if (+q.empty_opts > 0) addP('empty_option', 'فيه اختيار فاضي في السؤال', q.code);
          const idx = Array.isArray(key) ? +key[0] : NaN;
          if (!(idx >= 0 && idx < (+q.opts || 0))) addP('bad_mc_key', 'الإجابة الصح بره نطاق الاختيارات', q.code);
        } else {
          const arr = Array.isArray(key) ? key : [key];
          if (!arr.length || arr.some(x => String(x == null ? '' : x).trim() === ''))
            addP('blank_key_empty', 'فيه فراغ من غير إجابة في المفتاح', q.code);
          let blanks = 0;
          try { const p = JSON.parse(q.prompt_json || '{}'); blanks = +(p.blanks || 0); } catch (e) { blanks = 0; }
          if (blanks && arr.length !== blanks)
            addP('blanks_mismatch', 'عدد الفراغات ' + blanks + ' والمفتاح فيه ' + arr.length, q.code);
        }
      }
      if (problems.length)
        return fail('invalid_exam', 400, { detail: 'الامتحان فيه ' + problems.length + ' مشكلة لازم تتصلح قبل النشر', problems });
      await run(env, `UPDATE ${P}exam_versions SET published_at=? WHERE id=?`, nowIso(), v.id);
      await run(env, `UPDATE ${P}exams SET status='published', current_version=?, updated_at=? WHERE id=?`, v.version, nowIso(), e.id);
      await audit(env, me, 'exam.publish', 'exam:' + e.id, { version: v.version }, request);
      return json({ ok: true, version: v.version });
    }
  }

  /* ---------- media ---------- */
  if (me.role === 'owner' || me.role === 'teacher') {
    if (path === '/media' && method === 'POST') {
      const b = await body();
      /* رفع الصوت: نوع صوت معروف + حد أقصى للحجم + بيانات base64 سليمة */
      const AUDIO_MIME = ['audio/mpeg', 'audio/mp3', 'audio/mp4', 'audio/aac', 'audio/m4a', 'audio/x-m4a',
        'audio/ogg', 'audio/opus', 'audio/wav', 'audio/wave', 'audio/x-wav', 'audio/webm'];
      /* صور أسئلة الامتحان: png/jpeg/webp — حد أصغر من الصوت لأنها صور صغيرة */
      const IMAGE_MIME = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'];
      const MAX_MEDIA = 12 * 1024 * 1024;
      const MAX_IMAGE = 4 * 1024 * 1024;
      const mime = String(b.mime || '').toLowerCase().split(';')[0].trim();
      const isImage = IMAGE_MIME.includes(mime);
      const filename = String(b.filename || (isImage ? 'image.png' : 'audio.mp3')).slice(0, 120);
      const b64 = String(b.data_b64 || '').replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
      if (!AUDIO_MIME.includes(mime) && !isImage)
        return fail('bad_media_type', 400, { detail: 'الملف لازم يكون صوت (mp3 أو m4a أو ogg أو wav) أو صورة (png أو jpeg)', mime });
      if (!b64) return fail('bad_input');
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return fail('bad_media_data', 400, { detail: 'بيانات الملف مش سليمة' });
      const bytes = Math.floor(b64.length * 3 / 4);
      if (isImage && bytes > MAX_IMAGE) return fail('media_too_large', 400, { detail: 'أقصى حجم للصورة 4 ميجابايت', size: bytes, max: MAX_IMAGE });
      if (!isImage && bytes > MAX_MEDIA) return fail('media_too_large', 400, { detail: 'أقصى حجم للملف الصوتي 12 ميجابايت', size: bytes, max: MAX_MEDIA });
      const key = rnd(8);
      await run(env, `INSERT INTO ${P}media(key,filename,mime,size,created_at) VALUES(?,?,?,?,?)`,
        key, filename, mime, bytes, nowIso());
      const CH = 60000;
      let idx = 0;
      for (let i = 0; i < b64.length; i += CH) {
        await run(env, `INSERT INTO ${P}media_chunks(media_key,idx,data_b64) VALUES(?,?,?)`, key, idx++, b64.slice(i, i + CH));
      }
      return json({ ok: true, key, url: '/api/v2/media/' + key, size: bytes });
    }
  }
  return null;
}

/* درجة كل سؤال: كل إجابة = درجة. mc = 1، مقالي = 1، مثال = 0، فراغات = عدد الفراغات */
function autoItemPoints(it) {
  if (it.type === 'mc') return 1;
  if (it.type === 'text') return 1;
  if (it.type === 'example') return 0;
  if (it.type === 'passage') return 0;
  if (it.type === 'blanks') {
    const a = Array.isArray(it.answer) ? it.answer : (it.answer == null || it.answer === '' ? [] : [it.answer]);
    return a.length || (+it.blanks || 1);
  }
  return 1;
}


/* درجات الأقسام على السيرفر: نفس قواعد التصحيح (نقاط السؤال من النسخة نفسها).
   الهدف إن شاشة الطالب متحسبش الدرجة من مفاتيح الإجابات في المتصفح. */
function sectionScores(exam, details) {
  const out = [];
  const d = details || {};
  for (const sec of (exam && exam.sections) || []) {
    let earned = 0, max = 0;
    for (const it of (sec.items || [])) {
      const w = +it.points || 0;
      if (it.type === 'example') continue;
      max += w;
      const x = d[it.id];
      if (!x) continue;
      if (it.type === 'mc') { if (x.ok) earned += w; continue; }
      if (it.type === 'blanks') {
        const exp = x.exp || [], got = x.got || [];
        let right = 0;
        for (let k = 0; k < exp.length; k++) if (normC(got[k]) !== '' && normC(got[k]) === normC(exp[k])) right++;
        if (exp.length) earned += w * right / exp.length;
        continue;
      }
      if (x.manual) earned += (+((x.got || [])[0]) || 0);
    }
    out.push({ id: sec.id, num: sec.num, title: sec.title, de: sec.de || '',
      earned: Math.round(earned * 10) / 10, max, counted: max > 0 });
  }
  return out;
}
/* مفاتيح الإجابة (exp) مابتخرجش للطالب قبل ما المدرس يفتح المراجعة.
   الدرجة والتصحيح (ok/earned) بيفضلوا موجودين، عشان الشاشة تقدر تقول صح/غلط
   من غير ما تقول الإجابة الصح. */
function stripKeys(details) {
  const out = {};
  for (const k of Object.keys(details || {})) {
    const x = Object.assign({}, details[k]);
    delete x.exp; delete x.exp_text; delete x.expected;
    out[k] = x;
  }
  return out;
}
function releasedOf(r) { return !!(r && +r.review_released === 1); }
function resultPayload(r, code, opts) {
  if (!r) return { ok: false, error: 'not_found' };
  const full = JSON.parse(r.detail_json || '{}');
  const hide = !!(opts && opts.withKeys === false);
  return { name: r.student_name, code: code || r.student_name, score: r.score, of: r.total, total: r.total,
    pct: r.pct, details: hide ? stripKeys(full) : full, plays: JSON.parse(r.plays_json || '{}'),
    answers: JSON.parse(r.answers_json || '{}'), submitted_at: r.submitted_at, group: r.group_name,
    teacher: r.teacher_name, template_version: r.template_version, released: releasedOf(r) };
}

  /* ================= OWNER ================= */
  if (me.role === 'owner') {
    if (path === '/owner/overview' && method === 'GET') {
      const tRows = await all(env, `SELECT id,name,username,role,active,exam_open,created_at,pass_show FROM ${P}teachers WHERE deleted_at IS NULL ORDER BY role DESC, id`);
      const teachers = await Promise.all(tRows.map(async t => {
        const { pass_show, ...rest } = t;
        return { ...rest, password: t.role === 'teacher' ? await openPw(pass_show, env) : '' };
      }));
      const groups = await all(env, `SELECT g.id,g.name,g.teacher_id,t.name AS teacher_name,COALESCE(gl.code,'') AS level_code,
          (SELECT count(*) FROM ${P}memberships m WHERE m.group_id=g.id AND m.removed_at IS NULL) AS students,
          (SELECT group_concat(e.code, ' · ') FROM ${P}group_exams ge JOIN ${P}exams e ON e.id=ge.exam_id
            WHERE ge.group_id=g.id AND ge.open=1) AS open_exams
        FROM ${P}groups g JOIN ${P}teachers t ON t.id=g.teacher_id LEFT JOIN ${P}group_levels gl ON gl.id=g.group_level_id
        WHERE g.archived_at IS NULL ORDER BY g.id`);
      const counts = await one(env, `SELECT
          (SELECT count(*) FROM ${P}students) AS students,
          (SELECT count(*) FROM ${P}exams) AS exams,
          (SELECT count(*) FROM ${P}results) AS results`);
      return json({ ok: true, teachers, groups, counts,
        masterOpen: (await setting(env, 'master_open', '1')) === '1',
        emergencyStop: await setting(env, 'emergency_stop_at', ''),
        tz: await setting(env, 'academy_tz', 'Africa/Cairo') });
    }
    if (path === '/owner/teachers' && method === 'POST') {
      const b = await body();
      const name = String(b.name || '').trim();
      if (!name) return fail('bad_input');
      const username = await nextUsername(env, 't', 'teachers');
      const pw = newPassword();
      const hash = await hashPassword(pw);
      await run(env, `INSERT INTO ${P}teachers(name,username,pass_sha,pass_show,role,active,exam_open,created_at) VALUES(?,?,?,?,'teacher',1,1,?)`,
        name, username, hash, await sealPw(pw, env), nowIso());
      const t = await one(env, `SELECT id FROM ${P}teachers WHERE username=?`, username);
      await audit(env, me, 'owner.teacher_create', 'teacher:' + t.id, { name }, request);
      return json({ ok: true, teacher: { id: t.id, name, username, password: pw } });
    }
    let m = path.match(/^\/owner\/teachers\/(\d+)\/(reset|active|delete)$/);
    if (m && method === 'POST') {
      const id = +m[1];
      const t = await one(env, `SELECT * FROM ${P}teachers WHERE id=?`, id);
      if (!t) return fail('not_found', 404);
      if (t.role === 'owner') return fail('forbidden', 403);
      if (m[2] === 'reset') {
        const pw = newPassword();
        await run(env, `UPDATE ${P}teachers SET pass_sha=?,pass_show=?,updated_at=? WHERE id=?`, await hashPassword(pw), await sealPw(pw, env), nowIso(), id);
        await run(env, `DELETE FROM ${P}tokens WHERE role IN ('teacher','owner') AND subject_id=?`, id);
        await audit(env, me, 'owner.teacher_reset', 'teacher:' + id, null, request);
        return json({ ok: true, password: pw });
      }
      if (m[2] === 'delete') {
        const b = await body();
        if (!b.confirm) return fail('need_confirm', 400);
        const gs = await all(env, `SELECT id,name FROM ${P}groups WHERE teacher_id=? AND archived_at IS NULL`, id);
        const now = nowIso();
        let members = 0;
        for (const g of gs) {
          const r = await run(env, `UPDATE ${P}memberships SET removed_at=? WHERE group_id=? AND removed_at IS NULL`, now, g.id);
          members += (r && r.meta && r.meta.changes) || 0;
          await run(env, `UPDATE ${P}groups SET archived_at=? WHERE id=?`, now, g.id);
        }
        await run(env, `DELETE FROM ${P}tokens WHERE role IN ('teacher','owner') AND subject_id=?`, id);
        await run(env, `UPDATE ${P}teachers SET active=0, deleted_at=?, pass_show=NULL, recover_sha=NULL, updated_at=? WHERE id=? AND role<>'owner'`,
          now, now, id);
        await audit(env, me, 'owner.teacher_delete', 'teacher:' + id,
          { name: t.name, username: t.username, groups: gs.map(g => g.name), members }, request);
        return json({ ok: true, deleted: { id, name: t.name, username: t.username, groups: gs.length, members } });
      }
      const b = await body();
      await run(env, `UPDATE ${P}teachers SET active=?,updated_at=? WHERE id=?`, b.active ? 1 : 0, nowIso(), id);
      if (!b.active) await run(env, `DELETE FROM ${P}tokens WHERE role IN ('teacher','owner') AND subject_id=?`, id);
      await audit(env, me, 'owner.teacher_active', 'teacher:' + id, { active: !!b.active }, request);
      return json({ ok: true });
    }
    if (path === '/owner/master' && method === 'POST') {
      const b = await body();
      await setSetting(env, 'master_open', b.open ? '1' : '0');
      await audit(env, me, 'owner.master', null, { open: !!b.open }, request);
      return json({ ok: true, masterOpen: !!b.open });
    }
    if (path === '/owner/emergency-stop' && method === 'POST') {
      /* وقت الإيقاف بيتسجل مرة واحدة بس: الدفعات اللي بعده بتكمّل على نفس الوقت */
      /* الوقت بيتسجل مرة واحدة بجملة ذرّية: طلبين في نفس اللحظة مش بيكتبوا وقتين،
         وبعدها بنقرأ القيمة المسجّلة فكل الدفعات بتكمّل على نفس الوقت. */
      const stamp = nowIso();
      /* جملة واحدة ذرّية: بتكتب الوقت لو مفيش وقت مسجّل (أو كان فاضي)، وبتسيب
         أول وقت اتسجل زي ما هو — الدفعات والطلبات المتزامنة بتكمّل على نفس اللحظة. */
      await run(env, `INSERT INTO ${P}settings(key,value) VALUES('emergency_stop_at',?)
          ON CONFLICT(key) DO UPDATE SET value=excluded.value
          WHERE ${P}settings.value IS NULL OR ${P}settings.value=''`, stamp);
      const at = (await setting(env, 'emergency_stop_at', '')) || stamp;
      /* الإيقاف بيقفل المحاولات الشغالة في نفس اللحظة، مش لما الطالب يلمس السيرفر:
         محاولة فيها إجابات محفوظة بتتسجل بنتيجتها، ومحاولة من غير أي إجابة بتتسجّل ملغاة
         من غير نتيجة (زي قاعدة الإلغاء). مفيش محاولة بتفضل «شغالة» بعد الإيقاف. */
      /* بنقفل المحاولات على دفعات: كل محاولة بتاخد كام استعلام (تصحيح + كتابة نتيجة)،
         فلو الأرقام كبرت طلب واحد كان هيعدي حدود D1. الدفعة بتقفل 20 محاولة،
         والشاشة بتكمّل لحد ما remaining تبقى صفر. العلم اتسجل قبل أي قفل،
         فأي محاولة لسه شغالة بتتقفل أول ما الطالب يلمس السيرفر كمان. */
      const rows = await all(env, `SELECT * FROM ${P}attempts WHERE state='active' ORDER BY id LIMIT ?`, EMERGENCY_CHUNK);
      let closed = 0, abandoned = 0, failed = 0;
      for (const a of rows) {
        const st = await one(env, `SELECT id,name,username FROM ${P}students WHERE id=?`, a.student_id);
        if (!st) { failed++; continue; }
        /* مسار واحد للإغلاق: closeExpired بيقرر — إجابات موجودة = نتيجة،
           من غير إجابات = ملغاة. نفس القاعدة على كل المسارات. */
        const res = await closeExpired(env, st, a, 'emergency_stop');
        /* null = المحاولة اتقفلت من طلب تاني في نفس اللحظة، مش فشل */
        if (!res) continue;
        if (res.failed) failed++;
        else if (res.abandoned) abandoned++;
        else closed++;
      }
      const left = await one(env, `SELECT count(*) AS n FROM ${P}attempts WHERE state='active'`);
      const remaining = left ? +left.n : 0;
      await audit(env, me, 'owner.emergency_stop', null, { at, closed, abandoned, failed, remaining }, request);
      return json({ ok: true, stoppedAt: at, closed, abandoned, failed, remaining });
    }
    if (path === '/owner/emergency-resume' && method === 'POST') {
      /* الإيقاف بيسري على كل محاولة كانت شغالة وقت الضغط عليه، حتى لو الطالب
         كان أوفلاين ومالمسش السيرفر. بنقفلهم بالإجابات المحفوظة قبل ما نشيل العلم. */
      const stopAt = await setting(env, 'emergency_stop_at', '');
      let closed = 0, abandoned = 0, failed = 0;
      if (stopAt) {
        /* دفعات زي الإيقاف نفسه: كل محاولة بتاخد كام استعلام، فالطلب الواحد
           مايعديش EMERGENCY_CHUNK، والشاشة بتكمّل لحد ما remaining تبقى صفر. */
        const rows = await all(env, `SELECT * FROM ${P}attempts WHERE state='active' AND started_at<=?
            ORDER BY id LIMIT ?`, stopAt, EMERGENCY_CHUNK);
        for (const a of rows) {
          const st = await one(env, `SELECT id,name,username FROM ${P}students WHERE id=?`, a.student_id);
          if (!st) { failed++; continue; }
          const res = await closeExpired(env, st, a, 'emergency_stop');
          if (!res) continue;
          if (res.failed) failed++;
          else if (res.abandoned) abandoned++;
          else closed++;
        }
      }
      const left = stopAt
        ? await one(env, `SELECT count(*) AS n FROM ${P}attempts WHERE state='active' AND started_at<=?`, stopAt)
        : { n: 0 };
      const remaining = +((left && left.n) || 0);
      /* العلم بيتشال بس لما مفيش محاولة من وقت الإيقاف لسه شغالة */
      if (!remaining) await setSetting(env, 'emergency_stop_at', '');
      await audit(env, me, 'owner.emergency_resume', null, { closed, abandoned, failed, remaining }, request);
      return json({ ok: true, closed, abandoned, failed, remaining, resumed: !remaining });
    }
    if (path === '/owner/groups' && method === 'GET') {
      const groups = await all(env, `SELECT g.id,g.name,g.teacher_id,t.name AS teacher_name,COALESCE(gl.code,'') AS level_code,
          (SELECT count(*) FROM ${P}memberships m WHERE m.group_id=g.id AND m.removed_at IS NULL) AS students
        FROM ${P}groups g JOIN ${P}teachers t ON t.id=g.teacher_id LEFT JOIN ${P}group_levels gl ON gl.id=g.group_level_id
        WHERE g.archived_at IS NULL ORDER BY g.id`);
      return json({ ok: true, groups });
    }
    if (path === '/owner/students' && method === 'GET') {
      const rows = await all(env, `SELECT s.id,s.name,s.username,s.active,s.pass_show,
          (SELECT g.name FROM ${P}memberships m JOIN ${P}groups g ON g.id=m.group_id
            WHERE m.student_id=s.id AND m.removed_at IS NULL ORDER BY m.id DESC LIMIT 1) AS group_name
        FROM ${P}students s ORDER BY s.id`);
      const students = await Promise.all(rows.map(async s => {
        const { pass_show, ...rest } = s;
        return { ...rest, password: await openPw(pass_show, env) };
      }));
      return json({ ok: true, students });
    }
    if (path === '/owner/levels' && method === 'GET') {
      return json({ ok: true, levels: await all(env, `SELECT id,code,name_ar,sort FROM ${P}levels WHERE code<>? ORDER BY sort`, NO_LEVEL_CODE) });
    }
    if (path === '/owner/recover' && method === 'POST') {
      const b = await body();
      const cur = String(b.current_password || '');
      const meRow = await one(env, `SELECT * FROM ${P}teachers WHERE id=?`, me.id);
      if (!meRow) return fail('not_found', 404);
      if (!cur || !(await checkPassword(cur, meRow.pass_sha))) return fail('bad_password', 400);
      const code = normCode(b.code);
      if (!code) {
        await run(env, `UPDATE ${P}teachers SET recover_sha=NULL,updated_at=? WHERE id=?`, nowIso(), me.id);
        await run(env, `DELETE FROM ${P}login_throttle WHERE username=?`, 'recover:' + meRow.username);
        await audit(env, me, 'owner.recover_clear', 'teacher:' + me.id, null, request);
        return json({ ok: true, has_recover: false });
      }
      if (!/^\d{4,6}$/.test(code)) return fail('bad_code', 400);
      await run(env, `UPDATE ${P}teachers SET recover_sha=?,updated_at=? WHERE id=?`,
        await hashPassword(code), nowIso(), me.id);
      await run(env, `DELETE FROM ${P}login_throttle WHERE username=?`, 'recover:' + meRow.username);
      await audit(env, me, 'owner.recover_set', 'teacher:' + me.id, null, request);
      return json({ ok: true, has_recover: true });
    }
    if (path === '/owner/me' && method === 'GET') {
      const meRow = await one(env, `SELECT id,name,username,recover_sha FROM ${P}teachers WHERE id=?`, me.id);
      return json({ ok: true, name: meRow.name, username: meRow.username, has_recover: !!meRow.recover_sha });
    }
    if (path === '/owner/me' && method === 'POST') {
      const b = await body();
      const cur = String(b.current_password || '');
      const meRow = await one(env, `SELECT * FROM ${P}teachers WHERE id=?`, me.id);
      if (!meRow) return fail('not_found', 404);
      if (!cur || !(await checkPassword(cur, meRow.pass_sha))) return fail('bad_password', 400);
      const newUser = String(b.username || '').trim().toLowerCase();
      const newPass = String(b.new_password || '');
      const changed = [];
      if (newUser && newUser !== meRow.username) {
        if (!/^[a-z0-9._-]{3,32}$/.test(newUser)) return fail('bad_username', 400);
        const clashT = await one(env, `SELECT id FROM ${P}teachers WHERE username=? AND id<>?`, newUser, me.id);
        const clashS = await one(env, `SELECT id FROM ${P}students WHERE username=?`, newUser);
        if (clashT || clashS) return fail('username_taken', 409);
        await run(env, `UPDATE ${P}teachers SET username=?,updated_at=? WHERE id=?`, newUser, nowIso(), me.id);
        changed.push('username');
      }
      if (newPass) {
        if (newPass.length < 8) return fail('weak_password', 400);
        await run(env, `UPDATE ${P}teachers SET pass_sha=?,pass_show=?,updated_at=? WHERE id=?`, await hashPassword(newPass), await sealPw(newPass, env), nowIso(), me.id);
        changed.push('password');
      }
      if (!changed.length) return json({ ok: true, changed, username: meRow.username, token: null });
      await run(env, `DELETE FROM ${P}tokens WHERE role='owner' AND subject_id=?`, me.id);
      const tok = await issueToken(env, 'owner', me.id);
      await audit(env, me, 'owner.self_update', 'teacher:' + me.id, { changed }, request);
      const after = await one(env, `SELECT username FROM ${P}teachers WHERE id=?`, me.id);
      return json({ ok: true, changed, username: after.username, token: tok.token, expires_at: tok.expires_at });
    }
  }

  /* ================= TEACHER ================= */
  if (me.role === 'teacher' || me.role === 'owner') {
    if (path === '/teacher/overview' && method === 'GET') {
      const groups = await all(env, `SELECT g.id,g.name,g.group_level_id,COALESCE(gl.code,'') AS level_code,gl.name_ar AS level_name,
          (SELECT count(*) FROM ${P}memberships m WHERE m.group_id=g.id AND m.removed_at IS NULL) AS students
        FROM ${P}groups g LEFT JOIN ${P}group_levels gl ON gl.id=g.group_level_id
        WHERE g.teacher_id=? AND g.archived_at IS NULL ORDER BY g.id`, me.id);
      const levels = await all(env, `SELECT id,code,name_ar,sort FROM ${P}levels WHERE code<>? ORDER BY sort`, NO_LEVEL_CODE);
      const groupLevels = await all(env, `SELECT id,code,name_ar,sort FROM ${P}group_levels ORDER BY sort`);
      return json({ ok: true, groups, levels, groupLevels, examOpen: !!me.exam_open,
        masterOpen: (await setting(env, 'master_open', '1')) === '1',
        emergencyStop: await setting(env, 'emergency_stop_at', '') });
    }
    /* ---------- phase 7: reports ---------- */
    if (path === '/reports/filters' && method === 'GET') {
      const isOwner = me.role === 'owner';
      const groups = await all(env, `SELECT g.id,g.name,COALESCE(gl.code,'') AS level_code,t.name AS teacher_name FROM ${P}groups g
        LEFT JOIN ${P}group_levels gl ON gl.id=g.group_level_id JOIN ${P}teachers t ON t.id=g.teacher_id
        WHERE g.archived_at IS NULL ${isOwner ? '' : 'AND g.teacher_id=' + me.id} ORDER BY g.id`);
      /* المدرس بيشوف في الفلاتر الامتحانات اللي يقدر يستخدمها بس (بتاعته أو المشتركة
         أو بتاعة الإدارة)، مش كل امتحانات المدرسين التانيين. */
      const allExams = await all(env, `SELECT e.id,e.code,e.title_de,e.status,e.created_by,e.shared_all,
          COALESCE(t.role,'') AS creator_role FROM ${P}exams e LEFT JOIN ${P}teachers t ON t.id=e.created_by ORDER BY e.id`);
      const exams = [];
      for (const x of allExams) if (isOwner || x.created_by === me.id || x.shared_all === 1 || x.creator_role === 'owner') exams.push(x);
      const levels = await all(env, `SELECT id,code,name_ar FROM ${P}group_levels ORDER BY sort`);
      const teachers = isOwner ? await all(env, `SELECT id,name,username FROM ${P}teachers WHERE active=1 AND deleted_at IS NULL ORDER BY id`) : [];
      return json({ ok: true, groups, exams, levels, teachers });
    }
    if (path === '/reports/summary' && method === 'GET') {
      const u = new URL(request.url);
      const isOwner = me.role === 'owner';
      const where = [], args = [];
      const gid = +u.searchParams.get('group_id') || 0;
      const eid = +u.searchParams.get('exam_id') || 0;
      const lid = +u.searchParams.get('level_id') || 0;
      const tid = +u.searchParams.get('teacher_id') || 0;
      if (!isOwner) { where.push('r.teacher_id=?'); args.push(me.id); }
      if (gid) { where.push('r.group_id=?'); args.push(gid); }
      if (eid) { where.push('r.exam_id=?'); args.push(eid); }
      if (lid) { where.push('g.group_level_id=?'); args.push(lid); }
      if (tid && isOwner) { where.push('r.teacher_id=?'); args.push(tid); }
      const sql = `SELECT r.id,r.student_name,r.student_id,r.exam_id,r.score,r.total,r.pct,r.submitted_at,r.group_name,r.teacher_name,
          e.title_de, e.code AS exam_code, v.version AS exam_version,
          r.attempt_id, r.pending_review, a.attempt_no, a.retake_allowed, r.exam_version_id AS version_id, r.review_released,
          (SELECT count(*) FROM ${P}attempt_events ae WHERE ae.attempt_id=r.attempt_id AND ae.kind IN ('copy','printscreen')) AS copy_hits,
          (SELECT count(*) FROM ${P}attempt_events ae WHERE ae.attempt_id=r.attempt_id AND ae.kind IN ('leave-page','auto-submit-away')) AS leave_hits
        FROM ${P}results r JOIN ${P}exams e ON e.id=r.exam_id JOIN ${P}exam_versions v ON v.id=r.exam_version_id
        LEFT JOIN ${P}groups g ON g.id=r.group_id
        LEFT JOIN ${P}attempts a ON a.id=r.attempt_id
        ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY r.submitted_at DESC LIMIT 1000`;
      const rows = await all(env, sql, ...args);
      /* محاولات اتلغت (الطالب بدأ امتحان تاني من غير إجابة): مالهاش نتيجة،
         فبتظهر للمدرس في قايمة منفصلة بدل ما تختفي. */
      const abWhere = ["a.state='stopped'", "NOT EXISTS(SELECT 1 FROM ${P}results rr WHERE rr.attempt_id=a.id)".replace('${P}', P)];
      const abArgs = [];
      if (!isOwner) { abWhere.push('a.teacher_id=?'); abArgs.push(me.id); }
      if (gid) { abWhere.push('a.group_id=?'); abArgs.push(gid); }
      if (eid) { abWhere.push('a.exam_id=?'); abArgs.push(eid); }
      if (tid && isOwner) { abWhere.push('a.teacher_id=?'); abArgs.push(tid); }
      const abandoned = await all(env, `SELECT a.id AS attempt_id, a.exam_id, a.attempt_no, a.started_at,
          s.id AS student_id, s.name AS student_name, s.username AS student_code, e.title_de, e.code AS exam_code,
          (SELECT ae.ts FROM ${P}attempt_events ae WHERE ae.attempt_id=a.id AND ae.kind='abandoned' ORDER BY ae.ts DESC LIMIT 1) AS abandoned_at
        FROM ${P}attempts a JOIN ${P}students s ON s.id=a.student_id JOIN ${P}exams e ON e.id=a.exam_id
        WHERE ${abWhere.join(' AND ')} ORDER BY a.started_at DESC LIMIT 200`, ...abArgs);
      /* الإحصائيات من النتائج المعتمدة بس: نتيجة لسه مستنية تصحيح المدرس
         مابتدخلش في المتوسط ولا أعلى درجة ولا نسبة النجاح. */
      const approved = rows.filter(r => !(+r.pending_review === 1));
      const stats = {
        count: rows.length,
        approved: approved.length,
        pending: rows.length - approved.length,
        avg_pct: approved.length ? Math.round(approved.reduce((a, r) => a + (+r.pct || 0), 0) / approved.length) : 0,
        best: approved.length ? Math.max(...approved.map(r => +r.pct || 0)) : 0,
        worst: approved.length ? Math.min(...approved.map(r => +r.pct || 0)) : 0,
        passed: approved.filter(r => (+r.pct || 0) >= 60).length
      };
      return json({ ok: true, rows, abandoned, stats, filters: { group_id: gid, exam_id: eid, level_id: lid, teacher_id: tid } });
    }
    /* تصدير CSV من السيرفر: نفس فلاتر الجدول ونفس الصلاحيات (المدرس بيشوف نتايج
       مجموعاته بس)، وبيضم المحاولات الملغية زي ما الجدول بيعرضها، وبيمنع حقن
       الصيغ في الإكسل (خلية بتبدأ بـ = أو + أو - أو @ أو تاب). */
    if (path === '/reports/export.csv' && method === 'GET') {
      const u = new URL(request.url);
      const isOwner = me.role === 'owner';
      const where = [], args = [];
      const gid = +u.searchParams.get('group_id') || 0;
      const eid = +u.searchParams.get('exam_id') || 0;
      const lid = +u.searchParams.get('level_id') || 0;
      const tid = +u.searchParams.get('teacher_id') || 0;
      if (!isOwner) { where.push('r.teacher_id=?'); args.push(me.id); }
      if (gid) { where.push('r.group_id=?'); args.push(gid); }
      if (eid) { where.push('r.exam_id=?'); args.push(eid); }
      if (lid) { where.push('g.group_level_id=?'); args.push(lid); }
      if (tid && isOwner) { where.push('r.teacher_id=?'); args.push(tid); }
      const rows = await all(env, `SELECT r.id,r.student_name,r.score,r.total,r.pct,r.submitted_at,r.group_name,r.teacher_name,
          e.title_de,r.pending_review,a.attempt_no
        FROM ${P}results r JOIN ${P}exams e ON e.id=r.exam_id
        LEFT JOIN ${P}groups g ON g.id=r.group_id
        LEFT JOIN ${P}attempts a ON a.id=r.attempt_id
        ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY r.submitted_at DESC LIMIT 1000`, ...args);
      const abWhere = ["a.state='stopped'", "NOT EXISTS(SELECT 1 FROM ${P}results rr WHERE rr.attempt_id=a.id)".replace('${P}', P)];
      const abArgs = [];
      if (!isOwner) { abWhere.push('a.teacher_id=?'); abArgs.push(me.id); }
      if (gid) { abWhere.push('a.group_id=?'); abArgs.push(gid); }
      if (eid) { abWhere.push('a.exam_id=?'); abArgs.push(eid); }
      if (lid) { abWhere.push('g.group_level_id=?'); abArgs.push(lid); }
      if (tid && isOwner) { abWhere.push('a.teacher_id=?'); abArgs.push(tid); }
      const abandoned = await all(env, `SELECT a.attempt_no,a.started_at,s.name AS student_name,e.title_de,
          gr.name AS group_name,t.name AS teacher_name,
          (SELECT ae.ts FROM ${P}attempt_events ae WHERE ae.attempt_id=a.id AND ae.kind='abandoned' ORDER BY ae.ts DESC LIMIT 1) AS abandoned_at
        FROM ${P}attempts a JOIN ${P}students s ON s.id=a.student_id JOIN ${P}exams e ON e.id=a.exam_id
        LEFT JOIN ${P}groups gr ON gr.id=a.group_id
        LEFT JOIN ${P}groups g ON g.id=a.group_id
        LEFT JOIN ${P}teachers t ON t.id=a.teacher_id
        WHERE ${abWhere.join(' AND ')} ORDER BY a.started_at DESC LIMIT 200`, ...abArgs);
      const HEAD = ['student', 'exam', 'group', 'teacher', 'attempt', 'status', 'score', 'total', 'pct', 'submitted_at_cairo'];
      const tz = await setting(env, 'academy_tz', 'Africa/Cairo');
      /* التصدير بيتطبع بتوقيت الأكاديمية (القاهرة) مش UTC، واسم العمود بيقول كده. */
      const stampOf = iso => {
        if (!iso) return '';
        const d = new Date(iso);
        if (isNaN(d.getTime())) return String(iso);
        try {
          const o = {};
          new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
            .formatToParts(d).forEach(p => { if (p.type !== 'literal') o[p.type] = p.value; });
          return `${o.year}-${o.month}-${o.day} ${o.hour}:${o.minute}`;
        } catch (e) { return String(iso); }
      };
      const txt = v => {
        let s = (v === null || v === undefined) ? '' : String(v);
        if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
        return '"' + s.replace(/"/g, '""') + '"';
      };
      const num = v => (v === null || v === undefined || v === '') ? '' : String(v);
      const lines = [HEAD.join(',')];
      for (const x of rows) {
        const pend = +x.pending_review === 1;
        lines.push([txt(x.student_name), txt(x.title_de), txt(x.group_name), txt(x.teacher_name), num(x.attempt_no || 1),
          txt(pend ? 'pending_review' : 'approved'), num(pend ? '' : x.score), num(x.total), num(pend ? '' : x.pct),
          txt(stampOf(x.submitted_at))].join(','));
      }
      for (const x of abandoned) {
        lines.push([txt(x.student_name), txt(x.title_de), txt(x.group_name), txt(x.teacher_name), num(x.attempt_no || 1),
          txt('abandoned'), '', '', '', txt(stampOf(x.abandoned_at || x.started_at))].join(','));
      }
      const stamp = new Date().toISOString().slice(0, 10);
      return new Response('\ufeff' + lines.join('\r\n'), {
        headers: {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': 'attachment; filename="results-' + stamp + '.csv"',
          'cache-control': 'no-store'
        }
      });
    }
    /* فتح إعادة محاولة: مالك المنصة، أو مدرس المجموعة اللي الطالب فيها.
       المحاولة القديمة ونتيجتها بيفضلوا زي ما هم. */
    /* فتح المراجعة للطالب: قرار صريح من المدرس/المالك، مش نتيجة الاعتماد.
       بعد الفتح الطالب بيشوف الإجابات الصح، وبالتالي مفيش إعادة على نفس النسخة. */
    const relM = path.match(/^\/results\/(\d+)\/release$/);
    if (relM && method === 'POST') {
      const rid = +relM[1];
      const r = await one(env, `SELECT * FROM ${P}results WHERE id=?`, rid);
      if (!r) return fail('not_found', 404);
      if (r.pending_review) return fail('pending_review', 409, { detail: 'النتيجة لسه مستنية تصحيح' });
      const ex = await one(env, `SELECT e.id, e.created_by, e.shared_all FROM ${P}exams e WHERE e.id=?`, r.exam_id);
      const canSee = me.role === 'owner' || (ex && (ex.created_by === me.id || ex.shared_all === 1));
      if (!canSee) return fail('forbidden', 403, { detail: 'الامتحان ده مش بتاعك' });
      if (+r.review_released === 1) return json({ ok: true, released: true, already: true });
      /* الحماية لازم تبقى في الاتجاهين: مسار منح الإعادة بيرفض لو الإجابات منشورة،
         وهنا بنرفض لو فيه إعادة ممنوحة على نفس النسخة أو محاولة شغالة عليها.
         من غير كده الطالب بياخد مفاتيح الإجابات ويمتحن نفس النسخة تاني. */
      /* الإعادة بتتفتح على نفس صف المحاولة اللي طلعت منه النتيجة، فمابنستبعدوش:
         بنبص على أي محاولة للطالب في نفس الامتحان، وبنرفض لو فيه إعادة ممنوحة
         على نفس النسخة، أو محاولة شغالة على نفس النسخة. */
      /* الفحص والكتابة في نفس الجملة: لو طلب منح إعادة وصل في نفس اللحظة،
         واحد منهم بس بيكسب ومفيش حالة بيفلت فيها الاتنين. */
      const relUpd = await run(env, `UPDATE ${P}results SET review_released=1
        WHERE id=? AND pending_review=0 AND review_released=0
          AND NOT EXISTS (SELECT 1 FROM ${P}attempts a
            WHERE a.student_id=${P}results.student_id AND a.exam_id=${P}results.exam_id
              AND ( (a.retake_allowed=1 AND a.retake_version_id=${P}results.exam_version_id)
                    OR (a.state='active' AND a.exam_version_id=${P}results.exam_version_id) ))`, rid);
      if (!relUpd || !relUpd.meta || !relUpd.meta.changes) {
        const clash = await one(env, `SELECT id, state, retake_allowed, attempt_no FROM ${P}attempts
          WHERE student_id=? AND exam_id=?
            AND ( (retake_allowed=1 AND retake_version_id=?)
                  OR (state='active' AND exam_version_id=?) )
          ORDER BY id DESC LIMIT 1`,
          r.student_id, r.exam_id, r.exam_version_id, r.exam_version_id);
        if (!clash) {
          const again = await one(env, `SELECT review_released FROM ${P}results WHERE id=?`, rid);
          if (again && +again.review_released === 1) return json({ ok: true, released: true, already: true });
          return fail('release_failed', 409, { detail: 'النتيجة ماتفتحتش — جرّب تاني' });
        }
        return fail('retake_granted', 409, {
          detail: clash.retake_allowed
            ? 'فيه إعادة ممنوحة على نفس النسخة — الإجابات هتبان للطالب قبل ما يمتحنها تاني'
            : 'فيه محاولة شغالة على نفس النسخة — الإجابات مش هتتفتح وهي شغالة',
          attempt_no: clash.attempt_no
        });
      }
      await audit(env, me, 'teacher.release', 'result:' + rid, { student: r.student_id, exam: r.exam_id }, request);
      return json({ ok: true, released: true });
    }

    if (path === '/retake' && method === 'POST') {
      const b = await body();
      const sid = +((b && b.student_id) || 0), eid = +((b && b.exam_id) || 0);
      const allow = !(b && b.allow === false);
      if (!sid || !eid) return fail('bad_input', 400, { detail: 'student_id و exam_id مطلوبين' });
      const st = await one(env, `SELECT id,name,username FROM ${P}students WHERE id=?`, sid);
      if (!st) return fail('not_found', 404);
      const at = await one(env, `SELECT * FROM ${P}attempts WHERE student_id=? AND exam_id=? ORDER BY id DESC LIMIT 1`, sid, eid);
      if (!at) return fail('no_attempt', 409, { detail: 'الطالب مامتحنش الامتحان ده' });
      if (at.state === 'active') return fail('attempt_running', 409, { detail: 'المحاولة لسه شغالة' });
      let ok = me.role === 'owner';
      if (!ok) {
        let gid = at.group_id || 0;
        if (!gid) {
          const g = await one(env, `SELECT g.id FROM ${P}memberships m JOIN ${P}groups g ON g.id=m.group_id
            WHERE m.student_id=? AND g.teacher_id=? ORDER BY g.id LIMIT 1`, sid, me.id);
          gid = g ? g.id : 0;
        }
        if (gid) {
          const g = await one(env, `SELECT teacher_id FROM ${P}groups WHERE id=?`, gid);
          ok = !!(g && g.teacher_id === me.id);
        }
      }
      if (!ok) return fail('forbidden', 403, { detail: 'الإعادة بيد مدرس المجموعة أو الإدارة' });
      const cur = +at.attempt_no || 1;
      if (!allow) {
        await run(env, `UPDATE ${P}attempts SET retake_allowed=0, retake_allowed_by=NULL, retake_allowed_at=NULL, retake_version_id=NULL WHERE id=?`, at.id);
        await audit(env, me, 'staff.retake_cancel', 'attempt:' + at.id, { student: sid, exam: eid }, request);
        return json({ ok: true, allowed: false, attempt_no: cur });
      }
      /* النسخة اللي الإعادة هتمشي عليها: الافتراضي نسخة المحاولة نفسها،
         والمدرس يقدر يختار نسخة تانية (أحدث منشورة مثلًا) وقت المنح. */
      let wantVer = +((b && b.version_id) || 0) || +at.exam_version_id || 0;
      const ver = await one(env, `SELECT id, version, published_at FROM ${P}exam_versions WHERE id=? AND exam_id=?`, wantVer, eid);
      if (!ver) return fail('bad_version', 400, { detail: 'النسخة دي مش من الامتحان' });
      const rel = await one(env, `SELECT review_released, exam_version_id FROM ${P}results WHERE attempt_id=?`, at.id);
      if (allow && rel && +rel.review_released === 1 && +rel.exam_version_id === +wantVer) {
        return fail('answers_released', 409, { detail: 'الطالب شاف الإجابات الصح للنسخة دي — اختار نسخة تانية للإعادة' });
      }
      if (at.retake_allowed && +at.retake_version_id === +wantVer) return json({ ok: true, allowed: true, already: true, attempt_no: cur, next_attempt_no: cur + 1, version_id: wantVer, version: ver.version });
      /* نفس فكرة النشر: الفحص جوه جملة الكتابة، فمستحيل تتفتح إعادة على نسخة
         الإجابات بتاعتها اتنشرت في نفس اللحظة. */
      /* الفحص بيبص على كل نتائج الطالب في الامتحان على النسخة اللي الإعادة هتمشي
         عليها، مش على نتيجة المحاولة الأخيرة بس: الطالب ممكن يكون شاف إجابات
         النسخة دي في محاولة أقدم، والإعادة الجديدة على نفس النسخة تبقى غش. */
      const grantUpd = await run(env, `UPDATE ${P}attempts SET retake_allowed=1, retake_allowed_by=?, retake_allowed_at=?, retake_version_id=?
        WHERE id=? AND NOT EXISTS (SELECT 1 FROM ${P}results r
          WHERE r.student_id=${P}attempts.student_id
            AND r.exam_id=${P}attempts.exam_id
            AND r.exam_version_id=?
            AND r.review_released=1)`,
        me.id, nowIso(), wantVer, at.id, wantVer);
      if (!grantUpd || !grantUpd.meta || !grantUpd.meta.changes) {
        return fail('answers_released', 409, { detail: 'الطالب شاف الإجابات الصح للنسخة دي — اختار نسخة تانية للإعادة' });
      }
      await audit(env, me, 'staff.retake_open', 'attempt:' + at.id, { student: sid, exam: eid, version_id: wantVer }, request);
      return json({ ok: true, allowed: true, attempt_no: cur, next_attempt_no: cur + 1, student: st.name,
        version_id: wantVer, version: ver.version });
    }

    const rm = path.match(/^\/reports\/result\/(\d+)$/);
    if (rm && method === 'GET') {
      const r = await one(env, `SELECT r.*, s.username AS student_code FROM ${P}results r
        LEFT JOIN ${P}students s ON s.id=r.student_id WHERE r.id=?`, +rm[1]);
      if (!r) return fail('not_found', 404);
      if (me.role !== 'owner' && r.teacher_id !== me.id) return fail('forbidden', 403);
      /* النتيجة المعلقة مابتطبعش كتقرير نهائي */
      if (r.pending_review) return fail('pending_review', 409, { detail: 'النتيجة لسه مستنية تصحيح المدرس' });
      const ex3 = await examPayload(env, r.exam_version_id, false);
      const rp3 = resultPayload(r, r.student_code);
      return json({ ok: true, exam: ex3, sections: sectionScores(ex3, rp3.details), ...rp3 });
    }
    /* ---------- التصحيح اليدوي ---------- */
    if (path === '/reviews' && method === 'GET') {
      const args = [];
      let where = 'r.pending_review=1';
      if (me.role !== 'owner') { where += ' AND r.teacher_id=?'; args.push(me.id); }
      const rows = await all(env, `SELECT r.id,r.attempt_id,r.student_name,r.score,r.total,r.pct,r.submitted_at,
          r.group_name,r.teacher_name,e.title_de,e.code AS exam_code
        FROM ${P}results r JOIN ${P}exams e ON e.id=r.exam_id
        WHERE ${where} ORDER BY r.submitted_at DESC LIMIT 200`, ...args);
      return json({ ok: true, count: rows.length, items: rows });
    }
    const rvm = path.match(/^\/reviews\/(\d+)$/);
    if (rvm) {
      const res = await one(env, `SELECT r.*, s.username AS student_code,
          (SELECT e.title_de FROM ${P}exams e WHERE e.id=r.exam_id) AS exam_title_de
        FROM ${P}results r
        LEFT JOIN ${P}students s ON s.id=r.student_id WHERE r.id=?`, +rvm[1]);
      if (!res) return fail('not_found', 404);
      if (me.role !== 'owner' && res.teacher_id !== me.id) return fail('forbidden', 403);
      const qs = await all(env, `SELECT q.code,q.type,q.points,q.prompt_json,k.key_json
        FROM ${P}questions q JOIN ${P}sections s ON s.id=q.section_id
        LEFT JOIN ${P}question_keys k ON k.question_id=q.id
        WHERE s.version_id=? ORDER BY s.position, q.position`, res.exam_version_id);
      const answers = JSON.parse(res.answers_json || '{}');
      const manual = JSON.parse(res.manual_json || '{}');
      if (method === 'GET') {
        const items = qs.filter(q => q.type === 'text' && !q.key_json).map(q => ({
          code: q.code, points: q.points, prompt: JSON.parse(q.prompt_json || '{}'),
          answer: String(answers[q.code] == null ? '' : answers[q.code]),
          mark: manual[q.code] ? +manual[q.code].points : null,
          ok: manual[q.code] ? !!manual[q.code].ok : null
        }));
        return json({ ok: true, id: res.id, attempt_id: res.attempt_id, student_name: res.student_name,
          student_code: res.student_code, exam_title: res.exam_title_de || '', group_name: res.group_name,
          submitted_at: res.submitted_at, auto_score: res.auto_score == null ? res.score : res.auto_score,
          total: res.total, pending: !!res.pending_review, items });
      }
      if (method === 'POST') {
        /* النتيجة المعتمدة مابتتعتمدش تاني من نفس الشاشة: الاعتماد حصل خلاص ومسجّل */
        if (!res.pending_review) return fail('already_reviewed', 409, { detail: 'النتيجة دي معتمدة خلاص' });
        const b = await body();
        const marks = Array.isArray(b.marks) ? b.marks : [];
        const manualMap = {};
        let sum = 0;
        /* الاعتماد بيترفض لو ناقص أو غلط: مفيش تحويل صامت لدرجة تانية.
           (صفر مش معناها «مصحّح» — السؤال اللي المدرس مالمسوش بيتقال عليه ناقص.) */
        const textQs = qs.filter(q => q.type === 'text' && !q.key_json);
        const known = new Set(textQs.map(q => q.code));
        const missing = [], bad = [], unknown = [];
        for (const m of marks) {
          const code = (m && typeof m.code === 'string') ? m.code : '';
          if (!code || !known.has(code)) unknown.push(code || '(بدون كود)');
        }
        for (const q of textQs) {
          const m = marks.find(x => x && x.code === q.code);
          if (!m || typeof m.ok !== 'boolean') { missing.push(q.code); continue; }
          const raw = m.points;
          if (raw === null || raw === undefined || raw === '') { bad.push({ code: q.code, why: 'missing', min: 0, max: q.points }); continue; }
          const pts = typeof raw === 'number' ? raw : Number(raw);
          if (!isFinite(pts)) { bad.push({ code: q.code, why: 'not_a_number', min: 0, max: q.points }); continue; }
          if (pts < 0 || pts > (+q.points || 0)) { bad.push({ code: q.code, why: 'out_of_range', min: 0, max: q.points, got: pts }); continue; }
          if (!m.ok && pts > 0) { bad.push({ code: q.code, why: 'wrong_marked_with_points', min: 0, max: q.points, got: pts }); continue; }
          const ok = !!m.ok;
          const final = ok ? pts : 0;
          manualMap[q.code] = { ok, points: final, of: q.points };
          sum += final;
        }
        if (missing.length) return fail('incomplete_marks', 400,
          { detail: 'فيه أسئلة مفتوحة لسه من غير تصحيح', missing });
        if (bad.length) return fail('bad_mark', 400,
          { detail: 'في درجة بره المسموح — الدرجة لازم تكون رقم من صفر لدرجة السؤال', bad });
        if (unknown.length) return fail('unknown_question', 400,
          { detail: 'في كود سؤال مش موجود في النسخة دي', unknown });
        const auto = res.auto_score == null ? res.score : res.auto_score;
        const finalScore = auto + sum;
        const pct = res.total ? Math.round(finalScore * 100 / res.total) : 0;
        const details = JSON.parse(res.detail_json || '{}');
        Object.keys(manualMap).forEach(code => {
          details[code] = { ok: manualMap[code].ok, got: [manualMap[code].points], exp: [manualMap[code].of], manual: true };
        });
        const stamp = nowIso();
        /* الاعتماد بيمشي مرة واحدة بس: لو حد تاني اعتمد قبله، التحديث مابيمسش صف */
        const upd = await run(env, `UPDATE ${P}results SET score=?,pct=?,manual_json=?,detail_json=?,pending_review=0
          WHERE id=? AND pending_review=1`,
          finalScore, pct, JSON.stringify(manualMap), JSON.stringify(details), res.id);
        if (!upd || !upd.meta || !upd.meta.changes) return fail('already_reviewed', 409, { detail: 'النتيجة دي معتمدة خلاص' });
        await env.DB.batch([
          env.DB.prepare(`UPDATE ${P}attempts SET review_state='done',reviewed_at=?,reviewed_by=? WHERE id=?`)
            .bind(stamp, me.id, res.attempt_id),
          env.DB.prepare(`INSERT INTO ${P}attempt_events (attempt_id,ts,kind,meta) VALUES (?,?,?,?)`)
            .bind(res.attempt_id, stamp, 'review', JSON.stringify({ score: finalScore, by: me.id }))
        ]);
        await audit(env, me, 'teacher.review', 'result:' + res.id, { score: finalScore }, request);
        return json({ ok: true, score: finalScore, total: res.total, pct });
      }
    }
    /* المحاولات الشغالة دلوقتي: المدرس بيشوف مين جوه الامتحان، فاضله قد إيه،
       وآخر حفظ، وعدد محاولات النسخ/الخروج. */
    if (path === '/attempts/live' && method === 'GET') {
      const isOwner = me.role === 'owner';
      const where = ["a.state='active'"];
      const args = [];
      if (!isOwner) { where.push('(a.teacher_id=? OR (a.teacher_id IS NULL AND g.teacher_id=?))'); args.push(me.id, me.id); }
      const rows = await all(env, `SELECT a.id,a.student_id,a.exam_id,a.started_at,a.deadline_at,a.autosave_at,
          s.name AS student_name, s.username, e.title_de, g.name AS group_name, t.name AS teacher_name,
          (SELECT count(*) FROM ${P}attempt_events ae WHERE ae.attempt_id=a.id AND ae.kind IN ('copy','printscreen')) AS copy_hits,
          (SELECT count(*) FROM ${P}attempt_events ae WHERE ae.attempt_id=a.id AND ae.kind IN ('leave-page','auto-submit-away')) AS leave_hits
        FROM ${P}attempts a JOIN ${P}students s ON s.id=a.student_id JOIN ${P}exams e ON e.id=a.exam_id
        LEFT JOIN ${P}groups g ON g.id=a.group_id LEFT JOIN ${P}teachers t ON t.id=a.teacher_id
        WHERE ${where.join(' AND ')} ORDER BY a.started_at`, ...args);
      /* محاولة عدّى وقتها وطالبها مابقاش يدخل: بتتقفل بالإجابات المحفوظة
         قبل ما تتعرض، عشان مايفضلش في الشاشة محاولة شبح مفتوحة للأبد. */
      const live = [];
      let settled = 0;
      for (const r of rows) {
        if (pastDeadline(r, 0)) {
          const at = await one(env, `SELECT * FROM ${P}attempts WHERE id=?`, r.id);
          const st = await one(env, `SELECT id,name FROM ${P}students WHERE id=?`, r.student_id);
          if (at && st) {
            const res = await closeExpired(env, st, at);
            if (res && res.failed) { live.push(r); continue; }   /* فشل الإغلاق: المحاولة تفضل معروضة */
            settled++;
          }
          continue;
        }
        live.push(r);
      }
      return json({ ok: true, now: nowIso(), count: live.length, settled, attempts: live });
    }
    const acm = path.match(/^\/attempts\/(\d+)\/close$/);
    if (acm && method === 'POST') {
      const at = await one(env, `SELECT * FROM ${P}attempts WHERE id=?`, +acm[1]);
      if (!at) return fail('not_found', 404);
      if (me.role !== 'owner') {
        let allowed = at.teacher_id === me.id;
        if (!allowed && at.group_id) {
          const g = await one(env, `SELECT teacher_id FROM ${P}groups WHERE id=?`, at.group_id);
          allowed = !!(g && g.teacher_id === me.id);
        }
        if (!allowed) return fail('forbidden', 403);
      }
      if (at.state !== 'active') return fail('not_active', 409, { state: at.state });
      const st = await one(env, `SELECT id,name,username FROM ${P}students WHERE id=?`, at.student_id);
      if (!st) return fail('not_found', 404);
      const res = await closeExpired(env, st, at, 'teacher_stop');
      /* لو الإغلاق فشل مابنقولش للمدرس إن المحاولة اتقفلت */
      if (!res || res.failed) return fail('close_failed', 409, { attempt_id: at.id });
      await audit(env, me, 'staff.attempt_close', 'attempt:' + at.id, { exam: at.exam_id }, request);
      return json({ ok: true, closed: true, pending_review: !!(res && res.needsReview) });
    }
    const evm = path.match(/^\/attempts\/(\d+)\/events$/);
    if (evm && method === 'GET') {
      const at = await one(env, `SELECT * FROM ${P}attempts WHERE id=?`, +evm[1]);
      if (!at) return fail('not_found', 404);
      const res = await one(env, `SELECT * FROM ${P}results WHERE attempt_id=?`, at.id);
      if (me.role !== 'owner') {
        let allowed = !!(res && res.teacher_id === me.id) || at.teacher_id === me.id;
        if (!allowed && at.group_id) {
          const g = await one(env, `SELECT teacher_id FROM ${P}groups WHERE id=?`, at.group_id);
          allowed = !!(g && g.teacher_id === me.id);
        }
        if (!allowed) return fail('forbidden', 403);
      }
      const student = await one(env, `SELECT name,username FROM ${P}students WHERE id=?`, at.student_id);
      const rows = await all(env, `SELECT ts,kind FROM ${P}attempt_events WHERE attempt_id=? ORDER BY ts`, at.id);
      return json({ ok: true, attempt_id: at.id, student: student || null,
        started_at: at.started_at, submitted_at: at.submitted_at, events: rows });
    }
    if (path === '/teacher/toggle' && method === 'POST') {
      const b = await body();
      await run(env, `UPDATE ${P}teachers SET exam_open=?,updated_at=? WHERE id=?`, b.open ? 1 : 0, nowIso(), me.id);
      await audit(env, me, 'teacher.toggle', 'teacher:' + me.id, { open: !!b.open }, request);
      return json({ ok: true, examOpen: !!b.open });
    }
    if (path === '/teacher/groups' && method === 'POST') {
      const b = await body();
      const name = String(b.name || '').trim();
      const groupLevelId = +b.group_level_id || 0;
      if (!name || !groupLevelId) return fail('bad_input');
      const gl = await one(env, `SELECT id,code FROM ${P}group_levels WHERE id=?`, groupLevelId);
      if (!gl) return fail('bad_level');
      // level_id is the retired fine-grained column: it keeps the legacy placeholder row, never shown
      let legacy = await one(env, `SELECT id FROM ${P}levels WHERE code=?`, NO_LEVEL_CODE);
      /* الصف القديم (level_id) لسه NOT NULL: لو الصف المؤقت مش موجود بنعمله بدل ما الفتح يفشل */
      if (!legacy) {
        await run(env, `INSERT OR IGNORE INTO ${P}levels(code,name_ar,sort,created_at) VALUES(?,?,0,?)`,
          NO_LEVEL_CODE, NO_LEVEL_CODE, nowIso());
        legacy = await one(env, `SELECT id FROM ${P}levels WHERE code=?`, NO_LEVEL_CODE);
      }
      if (!legacy) return fail('server', 500, { detail: 'level placeholder missing' });
      await run(env, `INSERT INTO ${P}groups(level_id,group_level_id,teacher_id,name,created_at) VALUES(?,?,?,?,?)`,
        legacy.id, gl.id, me.id, name, nowIso());
      const g = await one(env, `SELECT id FROM ${P}groups WHERE teacher_id=? ORDER BY id DESC LIMIT 1`, me.id);
      await audit(env, me, 'teacher.group_create', 'group:' + g.id, { name, level: gl.code }, request);
      return json({ ok: true, group: { id: g.id, name, level_code: gl.code } });
    }
    let m = path.match(/^\/teacher\/groups\/(\d+)\/students$/);
    if (m) {
      const gid = +m[1];
      const g = await ownGroup(env, me, gid);
      if (!g) return fail('forbidden', 403);
      if (method === 'GET') {
        const rows = await all(env, `SELECT s.id,s.name,s.username,s.active,s.pass_show,m.joined_at
          FROM ${P}memberships m JOIN ${P}students s ON s.id=m.student_id
          WHERE m.group_id=? AND m.removed_at IS NULL ORDER BY s.name`, gid);
        const students = await Promise.all(rows.map(async s => {
          const { pass_show, ...rest } = s;
          return { ...rest, password: await openPw(pass_show, env) };
        }));
        return json({ ok: true, group: { id: g.id, name: g.name }, students });
      }
      if (method === 'POST') {
        const b = await body();
        const names = String(b.list || '').split('\n').map(x => x.trim()).filter(Boolean);
        const created = [];
        for (const name of names) {
          const username = await nextUsername(env, 's', 'students');
          const pw = newPassword();
          await run(env, `INSERT INTO ${P}students(name,username,pass_sha,pass_show,active,created_at) VALUES(?,?,?,?,1,?)`,
            name, username, await hashPassword(pw), await sealPw(pw, env), nowIso());
          const s = await one(env, `SELECT id FROM ${P}students WHERE username=?`, username);
          await run(env, `INSERT INTO ${P}memberships(group_id,student_id,joined_at) VALUES(?,?,?)`, gid, s.id, nowIso());
          created.push({ id: s.id, name, username, password: pw });
        }
        await audit(env, me, 'teacher.students_add', 'group:' + gid, { count: created.length }, request);
        return json({ ok: true, created });
      }
    }
    m = path.match(/^\/teacher\/students\/(\d+)\/assignments$/);
    if (m) {
      const sid = +m[1];
      if (me.role !== 'owner' && !(await studentInMyGroups(env, me, sid))) return fail('forbidden', 403);
      if (method === 'GET') {
        const st = await one(env, `SELECT id,name,username FROM ${P}students WHERE id=?`, sid);
        if (!st) return fail('not_found', 404);
        const rows = await all(env, `SELECT a.*, e.title_de, e.code AS exam_code, v.version,
            (SELECT count(*) FROM ${P}attempts t WHERE t.student_id=a.student_id AND t.exam_id=a.exam_id) AS attempts
          FROM ${P}assignments a JOIN ${P}exams e ON e.id=a.exam_id JOIN ${P}exam_versions v ON v.id=a.exam_version_id
          WHERE a.student_id=? ORDER BY a.opens_at_utc DESC`, sid);
        const allExams = await all(env, `SELECT e.id,e.code,e.title_de,e.current_version,e.created_by,e.shared_all FROM ${P}exams e
          WHERE e.status='published' AND e.current_version IS NOT NULL ORDER BY e.id`);
        const exams = [];
        for (const x of allExams) if (await canUseExam(env, me, x)) exams.push(x);
        return json({ ok: true, student: st, assignments: rows, exams, now: nowIso() });
      }
      if (method === 'POST') {
        const b = await body();
        const ex = await one(env, `SELECT * FROM ${P}exams WHERE id=?`, +b.exam_id || 0);
        if (!ex) return fail('bad_exam');
        if (!(await canUseExam(env, me, ex))) return fail('not_your_exam', 403, { detail: 'الامتحان ده لمدرس تاني ومش مشترك' });
        if (!ex.current_version) return fail('not_published', 400, { detail: 'الامتحان مش منشور' });
        const ver = await one(env, `SELECT * FROM ${P}exam_versions WHERE exam_id=? AND version=?`, ex.id, ex.current_version);
        const opens = String(b.opens_at_utc || '').trim(), latest = String(b.latest_start_utc || '').trim();
        const dur = +b.duration_min || 0;
        if (!opens || !latest || !dur) return fail('bad_input');
        if (isNaN(Date.parse(opens)) || isNaN(Date.parse(latest))) return fail('bad_input');
        if (Date.parse(latest) < Date.parse(opens)) return fail('bad_window', 400, { detail: 'آخر بداية قبل وقت الفتح' });
        await run(env, `INSERT INTO ${P}assignments(student_id,exam_id,exam_version_id,opens_at_utc,latest_start_utc,duration_min,note,created_by,created_at)
          VALUES(?,?,?,?,?,?,?,?,?)
          ON CONFLICT(student_id,exam_id) DO UPDATE SET exam_version_id=excluded.exam_version_id,
            opens_at_utc=excluded.opens_at_utc, latest_start_utc=excluded.latest_start_utc,
            duration_min=excluded.duration_min, note=excluded.note, closed_at=NULL`,
          sid, ex.id, ver.id, opens, latest, dur, String(b.note || '') || null, me.id, nowIso());
        const row = await one(env, `SELECT id FROM ${P}assignments WHERE student_id=? AND exam_id=?`, sid, ex.id);
        await audit(env, me, 'teacher.assignment_set', 'assignment:' + row.id, { student: sid, exam: ex.id, opens, latest, dur }, request);
        return json({ ok: true, assignment: { id: row.id } });
      }
    }
    m = path.match(/^\/teacher\/assignments\/(\d+)\/(close|reopen)$/);
    if (m && method === 'POST') {
      const aid = +m[1];
      const a = await one(env, `SELECT * FROM ${P}assignments WHERE id=?`, aid);
      if (!a) return fail('not_found', 404);
      if (me.role !== 'owner' && !(await studentInMyGroups(env, me, a.student_id))) return fail('forbidden', 403);
      if (m[2] === 'close') await run(env, `UPDATE ${P}assignments SET closed_at=? WHERE id=?`, nowIso(), aid);
      else await run(env, `UPDATE ${P}assignments SET closed_at=NULL WHERE id=?`, aid);
      await audit(env, me, 'teacher.assignment_' + m[2], 'assignment:' + aid, null, request);
      return json({ ok: true, closed: m[2] === 'close' });
    }
    m = path.match(/^\/teacher\/groups\/(\d+)\/exams$/);
    if (m) {
      const gid = +m[1];
      const g = await ownGroup(env, me, gid);
      if (!g) return fail('forbidden', 403);
      if (method === 'GET') {
        const exams = await all(env, `SELECT e.id,e.code,e.title_ar,e.title_de,e.current_version,e.created_by,e.shared_all,
            (SELECT v.duration_min FROM ${P}exam_versions v WHERE v.exam_id=e.id AND v.version=e.current_version) AS duration_min,
            COALESCE(ge.open,0) AS open
          FROM ${P}exams e LEFT JOIN ${P}group_exams ge ON ge.exam_id=e.id AND ge.group_id=?
          WHERE e.status='published' ORDER BY e.id`, gid);
        const allowed = [];
        for (const x of exams) if (await canUseExam(env, me, x)) allowed.push(x);
        return json({ ok: true, group: { id: g.id, name: g.name }, exams: allowed });
      }
      if (method === 'POST') {
        const b = await body();
        const examId = +b.exam_id || 0;
        const ex = await one(env, `SELECT id,created_by,shared_all FROM ${P}exams WHERE id=?`, examId);
        if (!ex) return fail('bad_exam', 400);
        if (!(await canUseExam(env, me, ex))) return fail('not_your_exam', 403, { detail: 'الامتحان ده لمدرس تاني ومش مشترك' });
        const open = b.open ? 1 : 0;
        await run(env, `INSERT INTO ${P}group_exams(group_id,exam_id,open,updated_at) VALUES(?,?,?,?)
                        ON CONFLICT(group_id,exam_id) DO UPDATE SET open=excluded.open, updated_at=excluded.updated_at`,
          gid, examId, open, nowIso());
        await audit(env, me, 'teacher.group_exam', 'group:' + gid, { exam_id: examId, open }, request);
        return json({ ok: true, exam_id: examId, open: !!open });
      }
    }
    m = path.match(/^\/teacher\/groups\/(\d+)\/sessions$/);
    if (m) {
      const gid = +m[1];
      const g = await ownGroup(env, me, gid);
      if (!g) return fail('forbidden', 403);
      if (method === 'GET') {
        const now = nowIso();
        const rows = await all(env, `SELECT s.id,s.exam_id,s.opens_at_utc,s.latest_start_utc,s.duration_min,s.closed_at,s.note,
            e.title_de, e.code AS exam_code, v.version,
            (SELECT count(*) FROM ${P}attempts a WHERE a.session_id=s.id) AS attempts,
            (SELECT count(*) FROM ${P}attempts a WHERE a.session_id=s.id AND a.state='submitted') AS submitted
          FROM ${P}sessions s JOIN ${P}exams e ON e.id=s.exam_id JOIN ${P}exam_versions v ON v.id=s.exam_version_id
          WHERE s.group_id=? ORDER BY s.opens_at_utc DESC`, gid);
        const allExams = await all(env, `SELECT e.id,e.code,e.title_de,e.current_version,e.created_by,e.shared_all FROM ${P}exams e
          WHERE e.status='published' AND e.current_version IS NOT NULL ORDER BY e.id`);
        const exams = [];
        for (const x of allExams) if (await canUseExam(env, me, x)) exams.push(x);
        return json({ ok: true, now, sessions: rows, exams });
      }
      if (method === 'POST') {
        const b = await body();
        const ex = await one(env, `SELECT * FROM ${P}exams WHERE id=?`, +b.exam_id || 0);
        if (!ex) return fail('bad_exam');
        if (!(await canUseExam(env, me, ex))) return fail('not_your_exam', 403, { detail: 'الامتحان ده لمدرس تاني ومش مشترك' });
        if (!ex.current_version) return fail('not_published', 400, { detail: 'الامتحان مش منشور' });
        const ver = await one(env, `SELECT * FROM ${P}exam_versions WHERE exam_id=? AND version=?`, ex.id, ex.current_version);
        const opens = String(b.opens_at_utc || '').trim(), latest = String(b.latest_start_utc || '').trim();
        const dur = +b.duration_min || 0;
        if (!opens || !latest || !dur) return fail('bad_input');
        if (isNaN(Date.parse(opens)) || isNaN(Date.parse(latest))) return fail('bad_input');
        if (Date.parse(latest) < Date.parse(opens)) return fail('bad_window', 400, { detail: 'آخر بداية قبل وقت الفتح' });
        await run(env, `INSERT INTO ${P}sessions(group_id,exam_id,exam_version_id,opens_at_utc,latest_start_utc,duration_min,note,created_by,created_at)
          VALUES(?,?,?,?,?,?,?,?,?)`, gid, ex.id, ver.id, opens, latest, dur, String(b.note || '') || null, me.id, nowIso());
        const row = await one(env, `SELECT id FROM ${P}sessions WHERE group_id=? ORDER BY id DESC LIMIT 1`, gid);
        await audit(env, me, 'teacher.session_create', 'session:' + row.id, { group: gid, exam: ex.id, opens, latest, dur }, request);
        return json({ ok: true, session: { id: row.id } });
      }
    }
    m = path.match(/^\/teacher\/sessions\/(\d+)\/(close|reopen)$/);
    if (m && method === 'POST') {
      const sid = +m[1];
      const sess = await one(env, `SELECT * FROM ${P}sessions WHERE id=?`, sid);
      if (!sess) return fail('not_found', 404);
      const g = await ownGroup(env, me, sess.group_id);
      if (!g) return fail('forbidden', 403);
      if (m[2] === 'close') {
        await run(env, `UPDATE ${P}sessions SET closed_at=? WHERE id=?`, nowIso(), sid);
        await audit(env, me, 'teacher.session_close', 'session:' + sid, null, request);
      } else {
        await run(env, `UPDATE ${P}sessions SET closed_at=NULL WHERE id=?`, sid);
        await audit(env, me, 'teacher.session_reopen', 'session:' + sid, null, request);
      }
      return json({ ok: true, closed: m[2] === 'close' });
    }
    m = path.match(/^\/teacher\/students\/(\d+)\/(reset|active)$/);
    if (m && method === 'POST') {
      const sid = +m[1];
      if (!(await studentInMyGroups(env, me, sid))) return fail('forbidden', 403);
      if (m[2] === 'reset') {
        /* the teacher types the password himself; a random one is only a fallback */
        const b = await body().catch(() => ({}));
        let pw = String((b && b.password) || '').trim();
        if (pw) {
          if (pw.length < 6) return fail('bad_password', 400, { detail: 'short' });
          if (pw.length > 64) return fail('bad_password', 400, { detail: 'long' });
        } else {
          pw = newPassword();
        }
        await run(env, `UPDATE ${P}students SET pass_sha=?,pass_show=?,updated_at=? WHERE id=?`, await hashPassword(pw), await sealPw(pw, env), nowIso(), sid);
        await run(env, `DELETE FROM ${P}tokens WHERE role='student' AND subject_id=?`, sid);
        await audit(env, me, 'teacher.student_reset', 'student:' + sid, null, request);
        return json({ ok: true, password: pw });
      }
      const b = await body();
      await run(env, `UPDATE ${P}students SET active=?,updated_at=? WHERE id=?`, b.active ? 1 : 0, nowIso(), sid);
      if (!b.active) await run(env, `DELETE FROM ${P}tokens WHERE role='student' AND subject_id=?`, sid);
      await audit(env, me, 'teacher.student_active', 'student:' + sid, { active: !!b.active }, request);
      return json({ ok: true });
    }
  }

  /* ================= STUDENT ================= */
  if (me.role === 'student') {
    if (path === '/student/home' && method === 'GET') {
      const groups = await all(env, `SELECT g.id,g.name,COALESCE(gl.code,'') AS level_code FROM ${P}memberships m
        JOIN ${P}groups g ON g.id=m.group_id LEFT JOIN ${P}group_levels gl ON gl.id=g.group_level_id
        WHERE m.student_id=? AND m.removed_at IS NULL`, me.id);
      return json({ ok: true, student: { id: me.id, name: me.name }, groups });
    }
  }

  return fail('not_found', 404);
}

/* ---------------- domain helpers ---------------- */
async function ownGroup(env, me, gid) {
  const g = await one(env, `SELECT * FROM ${P}groups WHERE id=? AND archived_at IS NULL`, gid);
  if (!g) return null;
  if (me.role === 'owner') return g;
  return g.teacher_id === me.id ? g : null;
}
async function studentInMyGroups(env, me, sid) {
  if (me.role === 'owner') {
    return !!(await one(env, `SELECT 1 AS x FROM ${P}students WHERE id=?`, sid));
  }
  const r = await one(env, `SELECT 1 AS x FROM ${P}memberships m JOIN ${P}groups g ON g.id=m.group_id
    WHERE m.student_id=? AND m.removed_at IS NULL AND g.teacher_id=? LIMIT 1`, sid, me.id);
  return !!r;
}
async function nextUsername(env, prefix, table) {
  const r = await one(env, `SELECT max(id) AS m FROM ${P}${table}`);
  const n = (r && r.m) || 0;
  const pad = prefix === 's' ? 4 : 3;
  for (let i = 1; i <= 60; i++) {
    const cand = prefix + String(n + i).padStart(pad, '0');
    const t = await one(env, `SELECT 1 AS x FROM ${P}teachers WHERE username=?`, cand);
    const s = t ? { x: 1 } : await one(env, `SELECT 1 AS x FROM ${P}students WHERE username=?`, cand);
    if (!t && !s) return cand;
  }
  return prefix + Date.now().toString(36);
}
