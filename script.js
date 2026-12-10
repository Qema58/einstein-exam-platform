/* ============================================================
   Einstufungstest A1.1 — أكاديمية اينشتاين
   بيانات الامتحان (بدون مفتاح إجابات — التصحيح على السيرفر)
   ============================================================ */

/* ============================================================
   Einstufungstest A1.1 — أكاديمية اينشتاين (v2)
   الامتحان والأسئلة بييجوا من قاعدة البيانات وقت الدخول.
   مفيش مفتاح إجابات في الملف: التصحيح على السيرفر.
   ============================================================ */
const API = "/api/v2";
let TOKEN = localStorage.getItem("a11v2tok") || "";
let CURRENT_EXAM_ID = 0;
const exq = () => CURRENT_EXAM_ID ? ("?exam_id=" + CURRENT_EXAM_ID) : "";
/* كل طلب للمحاولة لازم يمشي بمعرّف الامتحان الرقمي (CURRENT_EXAM_ID)، مش كود الامتحان */
const exb = (b) => Object.assign({}, b || {}, CURRENT_EXAM_ID ? { exam_id: CURRENT_EXAM_ID } : {}, ATTEMPT_ID ? { attempt_id: ATTEMPT_ID } : {});
let EXAM = { id: "", title: "" };
let SECTIONS = [];
let ALL_ITEMS = [], TOTAL_POINTS = 0, SEC_POINTS = {};
let pendingStart = false;

const $ = id => document.getElementById(id);
const ANSWERS = {};        /* id -> قيمة */
let lastBk = null;
const PLAY_COUNT = {};     /* مفتاح الصوت -> عدد التشغيلات */
let studentName = "", studentCode = "", studentPass = "", done = false;
/* مفتاح تخزين الإجابات مربوط بالمحاولة نفسها (معرّفها + نسخة الامتحان)،
   عشان إجابات امتحان قديم ماترجعش في امتحان جديد على نفس الجهاز. */
let ATTEMPT_TAG = "";
/* معرّف المحاولة بيتبعت مع كل طلب، عشان طلب قديم اتأخر مايعدّلش محاولة جديدة */
let ATTEMPT_ID = 0;
function setAttemptTag(at) {
  ATTEMPT_ID = (at && at.id) ? +at.id : 0;
  SAVE_REV = 0; SAVE_BUSY = false; SAVE_DIRTY = false;
  ATTEMPT_TAG = (at && at.id ? String(at.id) : "0") + ":" + (at && at.version_id ? String(at.version_id) : "0");
}
/* وقت آخر تعديل لكل سؤال (ms). بيمشي مع الحفظ ومع السيرفر، والدمج بياخد الأحدث. */
let ANS_TS = {};
function markAns(id) { if (id) ANS_TS[id] = Date.now(); }
/* MERGE_BEGIN */
function isEmptyAns(v) {
  return v === undefined || v === null || v === ''
    || (Array.isArray(v) && v.every(x => x === null || x === undefined || String(x).trim() === ''));
}
function mergeAnswers(srv, srvTs, local, localTs) {
  /* دمج إجابات السيرفر مع الشاشة: كل سؤال لوحده، والأحدث وقته هو اللي يكسب.
     الحذف تعديل صالح: قيمة فاضية بتوقيت أحدث بتكسب زي أي إجابة، فالإجابة اللي
     الطالب مسحها مابتترجعش في المزامنة. التعادل (نفس الوقت أو مفيش وقت للاتنين)
     بيتحل لصالح اللي فيه إجابة، ولو الاتنين فيهم إجابة الشاشة تكسب وتترفع. */
  const a = {}, t = {};
  let push = false;
  const keys = {};
  [srv || {}, local || {}, srvTs || {}, localTs || {}].forEach(o => Object.keys(o).forEach(k => { keys[k] = 1; }));
  Object.keys(keys).forEach(k => {
    const sv = (srv || {})[k], lv = (local || {})[k];
    const st = +((srvTs || {})[k]) || 0, lt = +((localTs || {})[k]) || 0;
    const sEmpty = isEmptyAns(sv), lEmpty = isEmptyAns(lv);
    let takeLocal;
    if (lt > st) takeLocal = true;
    else if (st > lt) takeLocal = false;
    else takeLocal = (!lEmpty || sEmpty);
    const val = takeLocal ? lv : sv;
    a[k] = (val === undefined || val === null) ? '' : val;
    t[k] = takeLocal ? (lt || st || 0) : (st || lt || 0);
    if (takeLocal) {
      const lvN = lEmpty ? '' : JSON.stringify(lv);
      const svN = sEmpty ? '' : JSON.stringify(sv);
      if (lvN !== svN) push = true;
    }
  });
  return { answers: a, ts: t, push: push };
}
/* MERGE_END */
function ansKey() { return "a11Ans:v2:" + studentCode + ":" + ATTEMPT_TAG; }
function subKey() { return "a11Submit:v2:" + studentCode + ":" + ATTEMPT_TAG; }
/* مفاتيح الصيغة القديمة (من غير :v2:) بس هي اللي بتتشال.
   مفاتيح النسخة الحالية فيها معرّف المحاولة وبتمسك إجابات وتسليمات معلقة،
   فحذفها كان بيرمي شغل الطالب مع كل إعادة تحميل. */
function purgeOldKeys() {
  try {
    const kill = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;
      const legacy = (k.indexOf("a11Ans:") === 0 || k.indexOf("a11Submit:") === 0) && k.indexOf(":v2:") === -1;
      if (legacy) kill.push(k);
    }
    kill.forEach(k => localStorage.removeItem(k));
  } catch (x) {}
}

function itemPoints(it) {
  if (it.type === "mc") return it.points || 1;
  if (it.type === "blanks") return (it.points === null || it.points === undefined) ? (it.blanks || 1) : +it.points;
  return it.points || 0;
}
function prepare() {
  ALL_ITEMS.length = 0;
  SECTIONS.forEach(sec => sec.items.forEach(it => ALL_ITEMS.push(Object.assign({ sec: sec.id }, it))));
  TOTAL_POINTS = ALL_ITEMS.reduce((a, it) => a + itemPoints(it), 0);
  Object.keys(SEC_POINTS).forEach(k => delete SEC_POINTS[k]);
  SECTIONS.forEach(sec => { SEC_POINTS[sec.id] = sec.items.reduce((a, it) => a + itemPoints(it), 0); });
}

function isAnswered(it) {
  const v = ANSWERS[it.id];
  if (it.type === "mc") return typeof v === "number";
  if (it.type === "blanks") return Array.isArray(v) && v.length === it.blanks && v.every(x => String(x || "").trim() !== "");
  if (it.type === "text") return String(v || "").trim().length > 0;
  return true;
}
function answeredPoints() {
  let n = 0;
  ALL_ITEMS.forEach(it => {
    if (it.type === "blanks") {
      const v = ANSWERS[it.id] || [];
      for (let i = 0; i < (it.blanks || 0); i++) if (String(v[i] || "").trim() !== "") n++;
    } else if (isAnswered(it)) n += itemPoints(it);
  });
  return n;
}

/* ---------- الاتصال بالسيرفر ---------- */
async function api(path, body, method) {
  const opt = { method: method || (body === undefined ? "GET" : "POST"), headers: { "content-type": "application/json" } };
  if (TOKEN) opt.headers.authorization = "Bearer " + TOKEN;
  if (body !== undefined) opt.body = JSON.stringify(body);
  const ac = typeof AbortController === "function" ? new AbortController() : null;
  const timer = ac ? setTimeout(() => ac.abort(), 12000) : null;
  if (ac) opt.signal = ac.signal;
  try {
    const r = await fetch(API + path, opt);
    let j = {};
    try { j = await r.json(); } catch (x) {}
    return Object.assign({ http: r.status }, j);
  } catch (e) {
    return { ok: false, error: "network" };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/* الأحداث اللي بتتبعت للسيرفر (بتتخزن لو النت قطع) */
function pendGet() { try { return JSON.parse(localStorage.getItem("a11Pend") || "[]"); } catch (x) { return []; } }
function pendSet(a) { try { localStorage.setItem("a11Pend", JSON.stringify(a)); } catch (x) {} }
async function sendKeep(p) {
  const r = await api(p.path, p.body);
  if (!r || r.error === "network") { const a = pendGet(); a.push(p); pendSet(a.slice(-60)); return false; }
  return true;
}
async function flushPend() {
  const a = pendGet(); if (!a.length) return; pendSet([]);
  for (const p of a) { await sendKeep(p); }
}
setInterval(() => { if (!document.hidden) flushPend(); }, 7000);
window.addEventListener("online", flushPend);

const evCount = {};
function logEvent(kind) {
  evCount[kind] = (evCount[kind] || 0) + 1;
  sendKeep({ path: "/student/attempt/event", body: exb({ kind: kind, count: evCount[kind] }) });
}

/* ---------- تحذيرات النسخ / التصوير / الخروج ---------- */
let warnTimer = null;
function warn(msg, auto) {
  let w = document.getElementById("warnBox");
  if (!w) {
    w = document.createElement("div");
    w.id = "warnBox"; w.setAttribute("role", "alert");
    w.style.cssText = "position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:99999;width:92vw;max-width:520px;background:#8E1B1B;color:#fff;border:2px solid #F4B400;border-radius:14px;padding:14px 16px;font:700 15px Cairo,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.35);text-align:center;direction:rtl;display:none;box-sizing:border-box";
    w.innerHTML = '<span id="warnTxt"></span><button id="warnX" type="button" aria-label="إغلاق" style="display:block;margin:10px auto 0;background:#F4B400;color:#4a1010;border:0;border-radius:10px;padding:8px 26px;font:800 15px Cairo,sans-serif;cursor:pointer">حسنًا</button>';
    document.body.appendChild(w);
    document.getElementById("warnX").addEventListener("click", () => { w.style.display = "none"; clearTimeout(warnTimer); });
  }
  document.getElementById("warnTxt").textContent = "\u26A0\uFE0F " + msg;
  w.style.display = "block";
  clearTimeout(warnTimer);
  if (auto) warnTimer = setTimeout(() => { w.style.display = "none"; }, auto);
}

const MSG_SS = "تم تسجيل محاولة أخذ سكرين شوت";
const MSG_CP = "تم تسجيل محاولة نسخ";
const MSG_LV = "تم تسجيل خروجك من صفحة الامتحان";
const lastK = {};
function live() { return !done && !!studentCode && !$("exam").classList.contains("hide"); }

/* ---------- عدّاد الوقت: مصدره deadline_at من السيرفر ---------- */
let DEADLINE = 0, clockT = null, timeUpAt = 0, timeUpTry = 0;
/* العدّاد بيمشي على ساعة السيرفر مش ساعة الجهاز: بنحسب الفرق مرة وبنحدّثه مع كل رد */
let SRV_SKEW = 0;
function setServerNow(iso) {
  const t = Date.parse(iso || "");
  if (!isNaN(t) && t > 0) SRV_SKEW = t - Date.now();
}
function nowMs() { return Date.now() + SRV_SKEW; }
function setDeadline(iso) {
  const t = Date.parse(iso || "");
  DEADLINE = isNaN(t) ? 0 : t;
}
function inExam() {
  return !done && !!studentCode &&
    (!$("exam").classList.contains("hide") || !$("review").classList.contains("hide"));
}
function fmtLeft(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
  const p = n => String(n).padStart(2, "0");
  return (h > 0 ? h + ":" + p(m) : p(m)) + ":" + p(ss);
}
function tick() {
  const els = [$("timer"), $("timerR")].filter(Boolean);
  if (!DEADLINE) { els.forEach(el => { el.textContent = ""; }); return; }
  const left = DEADLINE - nowMs();
  const on = inExam();
  const txt = on ? (left > 0 ? "الوقت الباقي " + fmtLeft(left) : "انتهى الوقت") : "";
  els.forEach(el => { el.textContent = txt; el.classList.toggle("low", on && left <= 300000); });
  if (left <= 0) timeUp();
}
function startClock() {
  if (clockT) { clearInterval(clockT); clockT = null; }
  if (!DEADLINE) return;
  tick();
  clockT = setInterval(tick, 1000);
}
function stopClock() {
  if (clockT) { clearInterval(clockT); clockT = null; }
  const el = $("timer");
  const el2 = $("timerR");
  [el, el2].filter(Boolean).forEach(x => { x.textContent = ""; x.classList.remove("low"); });
}
function timeUp() {
  if (done || submitting || !inExam()) return;
  const now = Date.now();
  if (!timeUpAt) {
    timeUpAt = now;
    logEvent("time-up");
    warn("انتهى وقت الامتحان. بيتم تسليم الإجابات اللي كتبتها لحد دلوقتي.", 0);
  }
  if (now - timeUpTry < 10000) return;
  timeUpTry = now;
  submitExam(true).then(r => { if (!r || !r.ok) setTimeout(timeUp, 15000); });
}
/* حالة الحفظ الحقيقية: مفيش ادعاء «محفوظ» غير بعد رد السيرفر */
let SAVE_STATE = "idle", SAVE_AT = "";
function saveTag(state, at) {
  SAVE_STATE = state;
  if (at) SAVE_AT = at;
  const el = $("saveTag");
  if (!el) return;
  el.className = "sv";
  if (state === "saving") { el.textContent = "بيتحفظ..."; el.classList.add("wait"); return; }
  if (state === "saved") {
    let t = "";
    try { t = new Date(SAVE_AT).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" }); } catch (x) {}
    el.textContent = t ? "محفوظ " + t : "محفوظ";
    el.classList.add("ok");
    return;
  }
  if (state === "offline") { el.textContent = "مش متصل — إجاباتك محفوظة على الجهاز"; el.classList.add("off"); return; }
  el.textContent = "";
}
function onSave(r) {
  if (r && r.at) setServerNow(r.at);
  if (r && r.ok) saveTag("saved", r.at || new Date().toISOString());
  else if (r && r.error === "time_up") timeUp();
  else if (r && r.error === "network") saveTag("offline");
}
/* المحاولة اتقفلت من مسار تاني (تسليم من جهاز تاني / إيقاف / انتهاء وقت): بنبطّل الحفظ ونعرض الحالة */
function closedErr(r) { return !!(r && (r.error === "time_up" || r.error === "emergency_stop" || r.error === "attempt_closed" || r.error === "no_attempt")); }
function stopSaving() {
  if (retryT) { clearTimeout(retryT); retryT = null; }
  if (autoT) { clearTimeout(autoT); autoT = null; }
  done = true; stopClock(); stopPendingWatch();
  loadExamState();
}
function hit(kind, msg) {
  if (!live()) return;
  const t = Date.now();
  if (t - (lastK[kind] || 0) < 1500) return;
  lastK[kind] = t; logEvent(kind); warn(msg);
}
function psHit() { hit("printscreen", MSG_SS); }
function cpHit() { hit("copy", MSG_CP); }
function kd(e) {
  const k = (e.key || "").toLowerCase(), c = e.code || "", mod = e.ctrlKey || e.metaKey;
  if (k === "printscreen" || c === "PrintScreen" || e.keyCode === 44) { psHit(); return; }
  if (e.metaKey && e.shiftKey && (k === "s" || c === "KeyS" || k === "3" || k === "4" || k === "5" || c === "Digit3" || c === "Digit4" || c === "Digit5")) { psHit(); e.preventDefault(); return; }
  if (mod && e.shiftKey && (k === "s" || c === "KeyS")) { psHit(); e.preventDefault(); return; }
  if (mod && !e.shiftKey && (k === "p" || c === "KeyP" || k === "s" || c === "KeyS" || k === "u" || c === "KeyU")) { psHit(); e.preventDefault(); return; }
  if (mod && (k === "c" || c === "KeyC" || k === "x" || c === "KeyX" || k === "a" || c === "KeyA" || k === "insert")) {
    const a = document.activeElement;
    if (a && (a.tagName === "TEXTAREA" || (a.tagName === "INPUT" && (a.classList.contains("bk") || a.classList.contains("t")))) && (k === "c" || k === "x" || k === "a")) return;
    cpHit(); e.preventDefault();
  }
}
function ku(e) { if ((e.key || "") === "PrintScreen" || e.code === "PrintScreen" || e.keyCode === 44) psHit(); }
function onCopy(e) { if (!live()) return; e.preventDefault(); try { e.clipboardData && e.clipboardData.setData("text/plain", ""); } catch (x) {} cpHit(); }
[window, document].forEach(t => {
  t.addEventListener("keydown", kd, true);
  t.addEventListener("keyup", ku, true);
  t.addEventListener("copy", onCopy, true);
  t.addEventListener("cut", onCopy, true);
  t.addEventListener("contextmenu", e => { if (live()) { e.preventDefault(); cpHit(); } }, true);
  t.addEventListener("dragstart", e => { if (live()) e.preventDefault(); }, true);
});
document.addEventListener("selectstart", e => {
  if (!live()) return;
  const n = e.target && (e.target.nodeType === 1 ? e.target : e.target.parentElement);
  if (n && n.closest && n.closest("textarea,input")) return;
  e.preventDefault();
}, true);
document.addEventListener("click", () => { try { window.focus(); } catch (x) {} }, true);

let leftAt = false, lvT = 0, lvTO = null;
const AWAY_LIMIT = 5 * 60 * 1000;
function away() { if (!live() || leftAt) return; leftAt = true; lvT = Date.now(); logEvent("leave-page"); clearTimeout(lvTO); lvTO = setTimeout(() => { if (leftAt && live()) autoSubmitAway(); }, AWAY_LIMIT); }
function back() { if (!leftAt) return; leftAt = false; clearTimeout(lvTO); if (!live()) return; if (Date.now() - lvT > AWAY_LIMIT) { autoSubmitAway(); } else { warn(MSG_LV); } }
function autoSubmitAway() { if (!live()) return; logEvent("auto-submit-away"); submitExam(true).then(() => warn("اتسلّم الامتحان تلقائيًا لأنك غبت من صفحة الامتحان أكتر من 5 دقايق", 12000)); }
document.addEventListener("visibilitychange", () => { if (document.hidden) away(); else back(); });
if (!((window.matchMedia && matchMedia("(pointer:coarse)").matches) || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || ""))) window.addEventListener("blur", away);
window.addEventListener("focus", back);
window.addEventListener("pagehide", away);
window.addEventListener("pageshow", back);
document.addEventListener("selectionchange", () => {
  if (!live()) return;
  const s = window.getSelection && window.getSelection();
  if (s && !s.isCollapsed && s.toString().trim()) {
    const a = document.activeElement;
    if (a && (a.tagName === "TEXTAREA" || a.tagName === "INPUT")) return;
    try { s.removeAllRanges(); } catch (x) {}
    cpHit();
  }
});
let lpT = null;
function lpClear() { clearTimeout(lpT); lpT = null; }
document.addEventListener("touchstart", e => {
  if (!live()) return;
  if (e.touches && e.touches.length >= 3) { cpHit(); return; }
  const n = e.target && e.target.closest ? e.target.closest("textarea,input") : null;
  if (n) return;
  lpClear(); lpT = setTimeout(() => { cpHit(); }, 550);
}, { capture: true, passive: true });
["touchend", "touchmove", "touchcancel"].forEach(t => document.addEventListener(t, lpClear, { capture: true, passive: true }));

/* ============================================================
   الرسم
   ============================================================ */
function normC(x) {
  return String(x == null ? "" : x).toLowerCase()
    .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
    .replace(/[.,!?;:'\"\u201e\u201c\u201d()]/g, " ").replace(/\s+/g, " ").trim();
}
function esc(s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
function gap(t) { return esc(t).replace(/_{4,}/g, '<span class="b">______</span>'); }
function lineHTML(l) {
  const spk = l.s ? '<span class="spk">' + esc(l.s) + "</span> " : "";
  return '<span class="line">' + spk + gap(l.t) + "</span>";
}
function clockSVG() {
  return '<div class="clockwrap"><svg viewBox="0 0 100 100" aria-label="Uhr">' +
    '<circle cx="50" cy="50" r="46" fill="#fff" stroke="#8E1B1B" stroke-width="2"/>' +
    '<g stroke="#8E1B1B" stroke-width="1.4">' +
    '<line x1="50" y1="8" x2="50" y2="14"/><line x1="50" y1="86" x2="50" y2="92"/>' +
    '<line x1="8" y1="50" x2="14" y2="50"/><line x1="86" y1="50" x2="92" y2="50"/>' +
    "</g>" +
    '<g fill="#8E1B1B" font-size="9" font-family="Arial" text-anchor="middle">' +
    '<text x="50" y="26">12</text><text x="76" y="54">3</text><text x="50" y="82">6</text><text x="24" y="54">9</text>' +
    "</g>" +
    '<line x1="50" y1="50" x2="50" y2="27" stroke="#8E1B1B" stroke-width="4" stroke-linecap="round" transform="rotate(12.5 50 50)"/>' +
    '<line x1="50" y1="50" x2="50" y2="16" stroke="#C62828" stroke-width="2.4" stroke-linecap="round" transform="rotate(150 50 50)"/>' +
    '<circle cx="50" cy="50" r="3" fill="#C62828"/>' +
    "</svg></div>";
}

function audioHTML(sec) {
  const a = sec.audio;
  return '<div class="audio" data-audio="' + sec.id + '">' +
    '<div class="ah"><div class="ic">🎧</div><div><b>' + esc(a.label) + '</b><small>' + esc(a.note) + "</small></div></div>" +
    '<audio controls preload="metadata" playsinline src="' + esc(a.src) + '"></audio>' +
    '<div class="ap"><span class="plays" data-plays="' + sec.id + '">تم التشغيل: 0 مرة</span>' +
    '<button class="aurep" type="button" data-rep="' + sec.id + '">إعادة من الأول</button></div>' +
    "</div>";
}

function itemNumber(sec, i) {
  if (sec.id === "schreiben") return "✎";
  if (sec.id === "hoeren2") return "abcde"[i] || (i + 1);
  if (sec.id === "pronomen" || sec.id === "verben") return String(i);
  return String(i + 1);
}

function itemHTML(sec, it, i) {
  const n = it.num != null && it.num !== '' ? it.num : itemNumber(sec, i);
  /* نص قراءة: مثال من غير اختيارات وبيتعرض كقطعة نص من غير رقم ومن غير إجابة */
  if (it.asPassage) {
    /* كتلة نصية: كل سطر ليه نوعه (عنوان / هدف / شكل / نقاط / تعليمات) عشان الطالب يفرّق بينهم بنظرة */
    const kinds = it.lineKinds || [], lines = it.lines || [];
    let inner = "";
    let k = 0;
    while (k < lines.length) {
      const kind = kinds[k] || "";
      if (kind === "title") { inner += '<div class="spk-t">' + esc(lines[k].t) + "</div>"; k++; continue; }
      if (kind === "h") { inner += '<div class="spk-h">' + esc(lines[k].t) + "</div>"; k++; continue; }
      if (kind === "bullet") {
        const items = [];
        while (k < lines.length && (kinds[k] || "") === "bullet") { items.push("<li>" + esc(lines[k].t) + "</li>"); k++; }
        inner += '<ul class="spk-bul">' + items.join("") + "</ul>";
        continue;
      }
      if (kind === "ansage") {
        const items = [];
        while (k < lines.length && (kinds[k] || "") === "ansage") { items.push(esc(lines[k].t)); k++; }
        inner += '<div class="spk-ansage"><b>Ansage</b>' + items.map(t => "<p>" + t + "</p>").join("") + "</div>";
        continue;
      }
      inner += "<p>" + esc(lines[k].t) + "</p>"; k++;
    }
    if (it.images && it.images.length) inner += '<div class="qimgs">' + it.images.map(u => '<img src="' + esc(u) + '" alt="">').join("") + "</div>";
    return '<div class="q passage-item" id="q-' + it.id + '"><div class="passage">' + inner + "</div></div>";
  }
  let h = '<div class="q" id="q-' + it.id + '">';
  if (it.type !== "blanks") {
    h += '<div class="qhead"><span class="qn">' + esc(n) + "</span><div class=\"qt\">";
    h += (it.lines || []).map(lineHTML).join("");
    h += "</div></div>";
  }
  if (it.clock) h += clockSVG();
  /* صور السؤال: صورة أو أكتر فوق الاختيارات (زي أسئلة السماع اللي اختياراتها صور) */
  if (it.images && it.images.length) {
    h += '<div class="qimgs">' + it.images.map(u =>
      '<img src="' + esc(u) + '" alt="' + esc(it.imageAlt || "") + '" loading="lazy">').join("") + "</div>";
  }

  if (it.type === "example") {
    /* المثال المحلول: بنعرض اختياراته والصح معلّم عليه، من غير أي إدخال */
    const exA = typeof it.exampleAnswer === "number" ? it.exampleAnswer : null;
    if (it.options && it.options.length) {
      const oi = it.optionImages || [];
      h += '<div class="opts ex' + (oi.length ? " pic" : "") + '">' + it.options.map((o, j) =>
        '<div class="opt' + (exA === j ? " right" : "") + '"><span class="ol">' + optLabel(o, j) + '</span>' +
        (oi[j] ? '<img class="optimg" src="' + esc(oi[j]) + '" alt="" loading="lazy">' : '') +
        '<span>' + esc(o) + "</span>" + (exA === j ? '<span class="tick">✓</span>' : '') + "</div>"
      ).join("") + "</div>";
    }
    h += '<div class="hint" style="margin:8px 0 0">' + esc(it.note || 'مثال محلول — مش مطلوب منك حاجة هنا.') + '</div>';
  } else if (it.type === "mc") {
    const oi = it.optionImages || [];
    h += '<div class="opts' + (oi.length ? " pic" : "") + '">' + it.options.map((o, j) =>
      '<label class="opt' + (it.options.length === 2 ? " two" : "") + '" data-opt="' + it.id + '" data-j="' + j + '">' +
      '<input type="radio" name="' + it.id + '" value="' + j + '"><span class="ol">' + optLabel(o, j) + '</span>' +
      (oi[j] ? '<img class="optimg" src="' + esc(oi[j]) + '" alt="" loading="lazy">' : '') +
      '<span>' + esc(o) + "</span></label>"
    ).join("") + "</div>";
  } else if (it.type === "blanks") {
    let bi = 0;
    const rows = (it.lines || []).map(l => {
      const spk = l.s ? '<span class="spk">' + esc(l.s) + "</span> " : "";
      const seg = esc(l.t).split(/_{3,}/);
      let out = spk;
      seg.forEach((s, k) => {
        out += s;
        if (k < seg.length - 1) {
          out += '<input class="bk" type="text" dir="ltr" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-item="' + it.id + '" data-k="' + bi + '">';
          bi++;
        }
      });
      return out;
    });
    h += '<div class="fill">' + rows.map((t, k) => '<div style="width:100%">' + (k === 0 ? '<span class="qn">' + esc(n) + "</span> " : "") + t + "</div>").join("") + "</div>";
  } else if (it.type === "text") {
    if (it.bullets) h += '<div class="passage" style="margin-top:10px">' + it.bullets.map(b => "• " + esc(b)).join("<br>") + (it.hint ? "<br><b>" + esc(it.hint) + "</b>" : "") + "</div>";
    h += '<textarea class="t" id="txt-' + it.id + '" rows="6" dir="auto" placeholder="Schreibe deine E-Mail hier ... (25–30 Wörter)" data-text="' + it.id + '"></textarea>';
    if (it.note) h += '<div class="hint" style="margin:8px 0 0">' + esc(it.note) + "</div>";
  }
  return h + "</div>";
}

/* شرح القسم: السطور العادية زي ما هي، والإعلانات (a) b) ...) كل واحد في بلوك لوحده */
function linkify(escaped) {
  return escaped.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
}

function introHTML(txt) {
  let lines = String(txt).split("\n");
  const vids = [];
  lines = lines.filter(l => {
    const m = /^VIDEO\s+(https?:\/\/\S+)$/.exec(l.trim());
    if (m) { vids.push(m[1]); return false; }
    return true;
  });
  const vhtml = vids.map(u => {
    const id = (/youtu\.be\/([\w-]{6,})/.exec(u) || /[?&]v=([\w-]{6,})/.exec(u) || [null, ""])[1];
    const src = id ? "https://www.youtube.com/embed/" + id : u;
    return '<div class="secvideo"><iframe src="' + esc(src) + '" title="Video" loading="lazy" allow="accelerometer; encrypted-media; picture-in-picture" allowfullscreen frameborder="0"></iframe></div>';
  }).join("");
  txt = lines.join("\n");
  const firstAd = lines.findIndex(l => /^[a-j]\) /.test(l));
  if (firstAd <= 0) return vhtml + '<div class="passage secintro" style="margin-top:14px"><b>' + linkify(esc(txt)) + "</b></div>";
  const instr = lines.slice(0, firstAd).join("\n");
  const ads = lines.slice(firstAd).map(l => {
    const m = /^([a-j])\)\s*([\s\S]*)$/.exec(l) || [null, "", l];
    const parts = m[2].split(" — ");
    const head = parts.shift();
    const rest = parts.join(" — ");
    return '<div class="adcard"><div class="adhead"><span class="adtag">' + esc(m[1]) + "</span>" + esc(head) + "</div>" +
      (rest ? '<div class="adbody">' + esc(rest) + "</div>" : "") + "</div>";
  }).join("");
  return vhtml + '<div class="passage secintro" style="margin-top:14px"><b>' + linkify(esc(instr)) + "</b></div>" +
    '<div class="adlist">' + ads + "</div>";
}

function optLabel(o, j) {
  return /^keine passende Anzeige/i.test(String(o)) ? "0" : String.fromCharCode(97 + j);
}

function render() {
  $("qs").innerHTML = SECTIONS.map((sec, i) => {
    let body = "";
    if (sec.intro) body += introHTML(sec.intro);
    if (sec.audio) body += audioHTML(sec);
    if (sec.video) body += '<div class="secvideo"><iframe src="' + esc(sec.video) + '" title="Video" loading="lazy" allow="accelerometer; encrypted-media; picture-in-picture" allowfullscreen frameborder="0"></iframe></div>';
    if (sec.passage) body += '<div class="passage">' + sec.passage.map(p => "<p>" + esc(p) + "</p>").join("") + "</div>";
    if (sec.items.some(it => it.type === "blanks")) body += '<div class="gap-hint">اكتب إجابتك في المربعات الفاضية</div>';
    if (sec.items.some(it => (it.lines || []).some(l => l.s)))
      body += '<div class="gap-hint spk-legend"><b>الرمز اللي جنب كل سطر</b> معناه الشخص اللي بيتكلم في الحوار — كل رمز شخص مختلف، والرموز دي مش اختيارات. المطلوب منك تكتب الكلمة الناقصة في الفراغ.</div>';
    body += sec.items.map((it, i) => itemHTML(sec, it, i)).join("");
    if (sec.items.some(it => it.type === "blanks")) {
      body += '<div class="umlauts uml-sec" data-sec="' + sec.id + '"><span class="ul-hint">حروف ألمانية:</span>' +
        '<button type="button" data-uml="ä">ä</button><button type="button" data-uml="ö">ö</button>' +
        '<button type="button" data-uml="ü">ü</button><button type="button" data-uml="ß">ß</button></div>';
    }
    return '<div class="sect" id="sect-' + sec.id + '">' +
      '<div class="sect-head"><span class="num">' + (i + 1) + "</span><div><h2>" + esc(sec.title) + "</h2><span class=\"de\">" + esc(sec.num) + " · " + esc(sec.de) + "</span></div></div>" +
      '<div class="sect-body">' + body + "</div></div>";
  }).join("");

  $("sectnav").innerHTML = SECTIONS.map(sec => '<a href="#sect-' + sec.id + '" data-nav="' + sec.id + '">' + esc(sec.num) + "</a>").join("");
  bind();
  update();
}

function bind() {
  document.querySelectorAll(".opt").forEach(el => {
    el.addEventListener("click", () => {
      const id = el.getAttribute("data-opt"), j = +el.getAttribute("data-j");
      ANSWERS[id] = j; markAns(id);
      document.querySelectorAll('[data-opt="' + id + '"]').forEach(o => o.classList.remove("sel"));
      el.classList.add("sel");
      el.querySelector("input").checked = true;
      update(); save();
    });
  });
  document.querySelectorAll("input.bk").forEach(inp => {
    inp.addEventListener("focus", () => { lastBk = inp; });
    inp.addEventListener("input", () => {
      const id = inp.getAttribute("data-item"), k = +inp.getAttribute("data-k");
      if (!Array.isArray(ANSWERS[id])) ANSWERS[id] = [];
      ANSWERS[id][k] = inp.value; markAns(id);
      update(); save();
    });
  });
  document.querySelectorAll("textarea[data-text]").forEach(t => {
    t.addEventListener("input", () => { const id = t.getAttribute("data-text"); ANSWERS[id] = t.value; markAns(id); update(); save(); });
  });
  document.querySelectorAll(".uml-sec button").forEach(b => {
    b.addEventListener("click", e => {
      e.preventDefault();
      const ch = b.getAttribute("data-uml");
      const sec = b.closest(".sect");
      let a = lastBk;
      if (!a || !sec || !sec.contains(a)) a = sec ? sec.querySelector("input.bk") : null;
      if (!a) return;
      const p = a.selectionStart == null ? a.value.length : a.selectionStart;
      a.value = a.value.slice(0, p) + ch + a.value.slice(a.selectionEnd == null ? p : a.selectionEnd);
      a.selectionStart = a.selectionEnd = p + 1;
      a.dispatchEvent(new Event("input"));
      a.focus();
    });
  });
  document.querySelectorAll(".audio").forEach(box => {
    const key = box.getAttribute("data-audio");
    const au = box.querySelector("audio");
    const lab = box.querySelector('[data-plays="' + key + '"]');
    au.addEventListener("play", () => {
      PLAY_COUNT[key] = (PLAY_COUNT[key] || 0) + 1;
      lab.textContent = "تم التشغيل: " + PLAY_COUNT[key] + " مرة";
      logEvent("audio-play:" + key);
      save();
    });
    au.addEventListener("error", () => { lab.textContent = "تعذّر تحميل الصوت — تأكد من الاتصال وأعد تحميل الصفحة"; });
    const rep = box.querySelector('[data-rep="' + key + '"]');
    if (rep) rep.addEventListener("click", () => { try { au.currentTime = 0; au.play(); } catch (x) {} });
  });
}

function update() {
  const p = answeredPoints();
  $("cnt").textContent = p + " / " + TOTAL_POINTS;
  $("bar").style.width = Math.round(p * 100 / TOTAL_POINTS) + "%";
  SECTIONS.forEach(sec => {
    const a = $("sect-" + sec.id), nav = document.querySelector('[data-nav="' + sec.id + '"]');
    const full = sec.items.every(it => it.type === "example" || isAnswered(it));
    if (nav) nav.classList.toggle("done", full);
    if (a) a.setAttribute("data-done", full ? "1" : "0");
  });
}

let autoT = null, retryT = null;
/* حفظ واحد بس في الهوا: الباقي بيتجمع ويتحفظ بالنسخة الصح */
let SAVE_REV = 0, SAVE_BUSY = false, SAVE_DIRTY = false;
function pushSave() {
  if (!ATTEMPT_TAG || !live() || done) return;
  SAVE_DIRTY = true;
  if (SAVE_BUSY) return;
  flushSave();
}
/* مزامنة حقيقية مع السيرفر: بنجيب حالته ورقم نسخته وندمج إجابات السيرفر مع الشاشة،
   بدل ما نبعت نسختنا المحلية القديمة ونكتب فوق أحدث نسخة. */
/* كل مزامنة بتاخد رقم، والرد اللي مش بتاع آخر مزامنة بيترمي.
   السبب: لو مزامنة قديمة اتأخرت ووصلت بعد حفظ أحدث، كانت بترجّع رقم النسخة لورا
   والحفظ اللي بعدها كان بيتبعت بنسخة قديمة ويتضرب بـ revision_conflict. */
let RESYNC_SEQ = 0;
async function resyncFromServer() {
  const seq = ++RESYNC_SEQ;
  const atId = ATTEMPT_ID;
  const st = await api("/student/exam" + exq());
  /* الرد بيخص المحاولة اللي طلبته. لو المحاولة اتغيّرت في النص (محاولة جديدة
     بدأت) الرد بيترمي، عشان إجابة أو رقم نسخة من محاولة قديمة مايدخلش الجديدة. */
  if (atId !== ATTEMPT_ID) return false;
  if (seq !== RESYNC_SEQ) return false;
  if (!st) return false;
  if (!st.ok) { if (closedErr(st)) stopSaving(); return false; }
  /* المحاولة مش شغالة (اتقفلت/اتسلّمت/انتهى وقتها): بنبطّل الحفظ ونعرض الحالة */
  if (st.state !== "running" || !st.attempt) { stopSaving(); return false; }
  /* رقم النسخة مابيرجعش لورا أبدًا: بناخد الأكبر من اللي عندنا واللي جاي من السيرفر */
  if (typeof st.attempt.revision === "number") SAVE_REV = Math.max(SAVE_REV, +st.attempt.revision || 0);
  const srv = st.attempt.answers || {};
  /* مفيش «السيرفر دايمًا يكسب» ولا «الشاشة دايمًا تكسب»: كل سؤال بيقارن بوقته،
     والأحدث هو اللي بيتحفظ. لو المحلي أحدث من المحفوظ على السيرفر بنعلّمه للرفع. */
  const mg = mergeAnswers(srv, st.attempt.answers_ts || {}, ANSWERS, ANS_TS);
  Object.keys(ANSWERS).forEach(k => { delete ANSWERS[k]; });
  Object.assign(ANSWERS, mg.answers);
  ANS_TS = mg.ts;
  if (mg.push) SAVE_DIRTY = true;
  Object.keys(st.attempt.plays || {}).forEach(k => { PLAY_COUNT[k] = Math.max(PLAY_COUNT[k] || 0, +st.attempt.plays[k] || 0); });
  try { localStorage.setItem(ansKey(), JSON.stringify({ a: ANSWERS, p: PLAY_COUNT, t: ANS_TS, at: Date.now() })); } catch (x) {}
  try { render(); restore(); } catch (x) {}
  return true;
}

async function flushSave() {
  if (SAVE_BUSY) return;
  SAVE_BUSY = true;
  while (SAVE_DIRTY && live() && !done) {
    SAVE_DIRTY = false;
    saveTag("saving");
    const atId = ATTEMPT_ID;
    const r = await api("/student/attempt/autosave", exb({ answers: buildAnswers(), plays: PLAY_COUNT, revision: SAVE_REV, ats: ANS_TS }));
    /* رد حفظ بيخص المحاولة اللي بعتته: محاولة جديدة في النص = الرد بيترمي */
    if (atId !== ATTEMPT_ID) break;
    if (r && r.ok) {
      if (typeof r.revision === "number") SAVE_REV = Math.max(SAVE_REV, +r.revision || 0);
      onSave(r);
    } else if (r && r.error === "revision_conflict") {
      /* مش بنبعت نسختنا تاني على طول: بنعمل مزامنة مع السيرفر الأول */
      const okSync = await resyncFromServer();
      if (!okSync) { saveTag("offline"); SAVE_BUSY = false; scheduleRetry(); return; }
      SAVE_DIRTY = true;
    } else if (r && r.error === "time_up") { timeUp(); break; }
    else if (closedErr(r)) { stopSaving(); break; }
    else { saveTag("offline"); SAVE_BUSY = false; scheduleRetry(); return; }
  }
  SAVE_BUSY = false;
}
function scheduleRetry() {
  if (retryT) return;
  retryT = setTimeout(async () => {
    retryT = null;
    if (!inExam() || done) return;
    saveTag("saving");
    /* بعد قطع الشبكة مابنبعش النسخة المحلية القديمة: مزامنة مع السيرفر الأول،
       وبعدها الحفظ العادي بنسخة السيرفر (نفس مسار الحفظ الوحيد). */
    const okSync = await resyncFromServer();
    if (!okSync) { if (inExam() && !done) { saveTag("offline"); scheduleRetry(); } return; }
    pushSave();
  }, 8000);
}
function save() {
  if (!ATTEMPT_TAG) return;
  try {
    localStorage.setItem(ansKey(), JSON.stringify({ a: ANSWERS, p: PLAY_COUNT, t: ANS_TS, at: Date.now() }));
  } catch (x) {}
  if (!live() || done) return;
  clearTimeout(autoT);
  saveTag("saving");
  autoT = setTimeout(() => { autoT = null; pushSave(); }, 1500);
}
/* النبضة كل 30 ثانية: مابتكتبش على السيرفر لو مفيش تعديل جديد.
   فيه تعديل مستني؟ بنحفظه. مفيش؟ بنسأل السيرفر قراءة بس (0 كتابة) عشان نعرف
   الامتحان اتقفل ولا لسه، وناخد إجابات الأجهزة التانية. */
let HB_BUSY = false;
function heartbeat() {
  if (!ATTEMPT_TAG || !live() || done) return;
  if (autoT) return;
  if (SAVE_DIRTY || SAVE_BUSY) { pushSave(); return; }
  if (HB_BUSY) return;
  HB_BUSY = true;
  const fin = () => { HB_BUSY = false; };
  try { resyncFromServer().then(fin, fin); } catch (x) { fin(); }
}
setInterval(heartbeat, 30000);
function restore() {
  try {
    const raw = localStorage.getItem(ansKey());
    if (!raw) return;
    const d = JSON.parse(raw);
    if (!d || !d.a) return;
    /* الاستئناف بيستخدم نفس دالة الدمج: الأحدث لكل سؤال هو اللي يكسب، سواء كان
       إجابة أو حذف. مفيش «السيرفر دايمًا» ولا «المحلي دايمًا»، والإجابة القديمة
       مابتاخدش توقيت جديد. */
    const mg = mergeAnswers(ANSWERS, ANS_TS, d.a, d.t || {});
    Object.keys(ANSWERS).forEach(k => { delete ANSWERS[k]; });
    Object.assign(ANSWERS, mg.answers);
    ANS_TS = mg.ts;
    if (mg.push) SAVE_DIRTY = true;
    Object.keys(d.p || {}).forEach(k => { PLAY_COUNT[k] = Math.max(PLAY_COUNT[k] || 0, d.p[k] || 0); });
    /* إعادة الرسم بالقيم المحفوظة */
    Object.keys(ANSWERS).forEach(id => {
      const v = ANSWERS[id];
      if (typeof v === "number") {
        const el = document.querySelector('[data-opt="' + id + '"][data-j="' + v + '"]');
        if (el) { el.classList.add("sel"); const i = el.querySelector("input"); if (i) i.checked = true; }
      }
    });
    document.querySelectorAll("input.bk").forEach(inp => {
      const id = inp.getAttribute("data-item"), k = +inp.getAttribute("data-k");
      const v = ANSWERS[id];
      if (Array.isArray(v) && v[k] != null) inp.value = v[k];
    });
    document.querySelectorAll("textarea[data-text]").forEach(t => {
      const v = ANSWERS[t.getAttribute("data-text")];
      if (v) t.value = v;
    });
    Object.keys(PLAY_COUNT).forEach(k => {
      const lab = document.querySelector('[data-plays="' + k + '"]');
      if (lab) lab.textContent = "تم التشغيل: " + PLAY_COUNT[k] + " مرة";
    });
    update();
  } catch (x) {}
}

/* ============================================================
   البدء والمراجعة والتسليم
   ============================================================ */
async function start() {
  const e = $("err");
  e.textContent = "";
  if (pendingStart) { await startAttempt(); return; }
  const u = $("user").value.trim().toLowerCase(), pw = $("pass").value;
  if (!u || !pw) { e.textContent = "اكتب اسم المستخدم وكلمة السر"; return; }
  const btn = $("startBtn");
  if (btn.dataset.refresh === "1") {
    btn.disabled = true; btn.textContent = "بحدّث...";
    await loadExamState();
    if (btn.dataset.refresh === "1") { btn.disabled = false; btn.textContent = "تحديث"; }
    return;
  }
  btn.disabled = true; btn.textContent = "جارٍ التحقق...";
  let done = false;
  const fail = m => { if (done) return; done = true; clearTimeout(guard); e.textContent = m; btn.disabled = false; btn.textContent = "دخول"; };
  /* لو الطلب علّق لأي سبب، الزرار ميفضلش واقف على «جارٍ التحقق» */
  const guard = setTimeout(() => fail("الطلب اتأخر ومجاش رد. اتأكد من النت واضغط دخول تاني."), 15000);

  let l;
  try {
    l = await api("/auth/login", { username: u, password: pw });
  } catch (x) {
    fail("حصلت مشكلة في الاتصال. جرّب تاني.");
    return;
  }
  clearTimeout(guard);
  if (!l || !l.ok) {
    const map = {
      bad_input: "اكتب اسم المستخدم وكلمة السر",
      bad_credentials: "اسم المستخدم أو كلمة السر غلط. راجع اللي وصلك من المدرس.",
      throttled: "محاولات كتير غلط. استنى 10 دقايق وجرّب تاني.",
      network: "تعذّر الاتصال بالإنترنت. اتأكد من الاتصال وحاول تاني."
    };
    fail(map[l.error] || "حصلت مشكلة، حاول تاني أو كلّم المدرس.");
    return;
  }
  if (l.user && l.user.role && l.user.role !== "student") {
    /* مالك أو مدرس: نفس الشاشة، وبعد الدخول يروح للوحة التحكم */
    try { localStorage.setItem("a11v2tok", l.token); } catch (x) {}
    btn.textContent = "بيتم التحويل للوحة التحكم...";
    e.textContent = "";
    try { location.href = "/admin"; } catch (x) {}
    setTimeout(() => { if (document.querySelector("#startBtn")) fail("لو الصفحة مكتبتش تفتح، اضغط دخول تاني أو افتح /admin."); }, 12000);
    return;
  }
  TOKEN = l.token;
  try { localStorage.setItem("a11v2tok", TOKEN); } catch (x) {}
  studentName = (l.user && l.user.name) || ""; studentCode = (l.user && l.user.username) || u;
  done = true;
  btn.disabled = false; btn.textContent = "دخول"; btn.dataset.refresh = "";
  /* بعد الدخول منعملش بدء تلقائي: بنعرض حالة الامتحان، والبدء بيبقى من زرار «ابدأ الامتحان».
     وطالب عنده أكتر من امتحان بيشوف قايمة الامتحانات ويختار — زي boot بالظبط،
     مش يفتحله أول امتحان في القائمة وأي امتحان شغال يفضل مستخبي. */
  const allList = await api("/student/exams");
  const myList = (allList && allList.exams) || [];
  if (myList.length > 1) { showPicker(myList); return; }
  if (myList.length === 1) CURRENT_EXAM_ID = myList[0].exam_id;
  await loadExamState();
}

async function startAttempt() {
  const e = $("err"), btn = $("startBtn");
  btn.disabled = true; btn.textContent = "جارٍ التحضير...";
  const s = await api("/student/attempt/start", exb({}));
  if (!s.ok) {
    btn.disabled = false; btn.textContent = "ابدأ الامتحان";
    if (s.error === "finished_pending") {
      e.textContent = "انت سلّمت الامتحان ده. الدرجة هتظهر هنا أول ما المدرس يصحح الأسئلة المفتوحة.";
      return;
    }
    if (s.error === "finished") {
      e.textContent = "انت سلّمت الامتحان ده قبل كده. درجتك: " + s.score + " من " + s.of;
      return;
    }
    const m = {
      closed: "مفيش امتحان متاح دلوقتي — الامتحان مقفول. جرّب تاني لما المدرس يفتحه.",
      not_assigned: "مفيش امتحان متاح لحسابك دلوقتي. كلّم المدرس.",
      server: "حصلت مشكلة في السيرفر. جرّب تاني، ولو كررت كلّم المدرس.",
      network: "تعذّر الاتصال بالإنترنت أو بالخادم. اتأكد من الاتصال وحاول تاني."
    };
    e.textContent = m[s.error] || "حصلت مشكلة، حاول تاني أو كلّم المدرس.";
    return;
  }
  applyExam(s.exam);
  if (s.exam_id) CURRENT_EXAM_ID = +s.exam_id;
  btn.disabled = false; btn.textContent = "ابدأ الامتحان";
  setAttemptTag(s.attempt);
  setServerNow(s.server_now);
  setDeadline(s.attempt && s.attempt.deadline_at);
  showExam();
  if (s.attempt && s.attempt.answers) applyAnswers(s.attempt.answers, s.attempt.plays || {}, s.attempt.answers_ts || {});
  /* الكاش المحلي بعد إجابات السيرفر: بيكمّل الفراغات بس */
  restore();
  startClock();
}

function applyExam(payload) {
  EXAM = { id: payload.id, title: payload.title, title_ar: payload.title_ar, total: payload.total_points };
  SECTIONS = payload.sections || [];
  prepare();
}

function applyAnswers(answers, plays, ts) {
  Object.keys(answers || {}).forEach(k => { if (ANSWERS[k] === undefined) ANSWERS[k] = answers[k]; });
  Object.keys(ts || {}).forEach(k => { ANS_TS[k] = Math.max(ANS_TS[k] || 0, +ts[k] || 0); });
  Object.keys(plays || {}).forEach(k => { if (!PLAY_COUNT[k]) PLAY_COUNT[k] = plays[k]; });
  redrawAnswers();
}

function redrawAnswers() {
  Object.keys(ANSWERS).forEach(id => {
    const v = ANSWERS[id];
    if (typeof v === "number") {
      const el = document.querySelector('[data-opt="' + id + '"][data-j="' + v + '"]');
      if (el) { el.classList.add("sel"); const i = el.querySelector("input"); if (i) i.checked = true; }
    }
  });
  document.querySelectorAll("input.bk").forEach(inp => {
    const id = inp.getAttribute("data-item"), k = +inp.getAttribute("data-k");
    const v = ANSWERS[id];
    if (Array.isArray(v) && v[k] != null) inp.value = v[k];
  });
  document.querySelectorAll("textarea[data-text]").forEach(t => {
    const v = ANSWERS[t.getAttribute("data-text")];
    if (v) t.value = v;
  });
  Object.keys(PLAY_COUNT).forEach(k => {
    const lab = document.querySelector('[data-plays="' + k + '"]');
    if (lab) lab.textContent = "تم التشغيل: " + PLAY_COUNT[k] + " مرة";
  });
  update();
}

function fillMeta() {
  /* شاشة «ابدأ» بتيجي من بيانات الامتحان من غير أسئلة، فالإحصاءات بتيجي من السيرفر */
  const m = EXAM.meta || null;
  const secs = SECTIONS.length || (m ? m.sections : 0);
  const audio = SECTIONS.length ? SECTIONS.filter(s => s.audio).length : (m ? m.audio : 0);
  const written = ALL_ITEMS.length ? ALL_ITEMS.filter(it => it.type === "text").length : (m ? m.written : 0);
  if ($("mPoints")) $("mPoints").textContent = SECTIONS.length ? TOTAL_POINTS : (EXAM.total_points || 0);
  if ($("mSecs")) $("mSecs").textContent = secs;
  if ($("mAudio")) $("mAudio").textContent = audio;
  if ($("mWritten")) $("mWritten").textContent = written;
}

function showExam() {
  $("login").classList.add("hide");
  $("exam").classList.remove("hide");
  $("who").textContent = studentName;
  $("pill").textContent = "جارٍ الامتحان";
  render();
  fillMeta();
  window.scrollTo(0, 0);
}

async function publicInfo() {
  const p = await api("/public/info");
  if (p && p.ok && p.exam) {
    if ($("mPoints")) $("mPoints").textContent = p.exam.total_points;
    if ($("mSecs")) $("mSecs").textContent = p.exam.sections;
    if ($("mAudio")) $("mAudio").textContent = p.exam.audio;
    if ($("mWritten")) $("mWritten").textContent = p.exam.written;
    /* اسم الامتحان مبيظهرش في هيدر صفحة الدخول */
  }
}

async function boot() {
  publicInfo();
  if (!TOKEN) return;
  const me = await api("/me");
  if (!me.ok) { TOKEN = ""; try { localStorage.removeItem("a11v2tok"); } catch (x) {} return; }
  if (!me.user || me.user.role !== "student") return;
  studentName = me.user.name; studentCode = me.user.username;
  const all = await api("/student/exams");
  const list = (all && all.exams) || [];
  if (list.length > 1) { showPicker(list); return; }
  if (list.length === 1) CURRENT_EXAM_ID = list[0].exam_id;
  await loadExamState();
}

function studentHome(title, msg) {
  $("user").style.display = "none";
  $("pass").style.display = "none";
  document.querySelectorAll("#login label.f").forEach(l => { l.style.display = "none"; });
  const eye = document.getElementById("passEye"); if (eye) eye.style.display = "none";
  const fg = document.getElementById("forgotBtn"); if (fg) fg.style.display = "none";
  const hints = document.getElementById("preExamHints"); if (hints) hints.classList.add("hide");
  const h = document.querySelector("#login h1"); if (h) h.textContent = title;
  const sub = document.querySelector("#login .sub"); if (sub) sub.textContent = msg;
  const btn = $("startBtn");
  btn.disabled = false; btn.textContent = "تحديث"; btn.dataset.refresh = "1";
  const out = document.getElementById("stuOut"); if (out) out.classList.remove("hide");
  $("login").classList.remove("hide");
  $("err").textContent = "";
  $("pill").textContent = "";
}

async function loadExamState() {
  const st = await api("/student/exam" + exq());
  if (!st || !st.ok) {
    if (st && st.http === 401) { TOKEN = ""; try { localStorage.removeItem("a11v2tok"); } catch (x) {} return; }
    studentHome("أهلاً " + (studentName || ""), "مقدرتش أجيب حالة الامتحان. اتأكد من النت واضغط «تحديث».");
    return;
  }
  /* معرّف الامتحان الرقمي لازم يتحدد مهما كان طريق الدخول (الدخول بالفورم مش بيمر على boot) */
  if (!CURRENT_EXAM_ID && st.exams && st.exams.length) CURRENT_EXAM_ID = +st.exams[0].exam_id;
  if (st.state === "none") {
    studentHome("أهلاً " + (studentName || ""),
      "انت داخل بحسابك. مفيش امتحان متاح لك دلوقتي — أول ما المدرس يفتح امتحانك هيظهر هنا. اضغط «تحديث» بعد ما تكلمه.");
    return;
  }
  if (st.state === "running") {
    applyExam(st.exam);
    setAttemptTag(st.attempt);
    setServerNow(st.server_now);
    setDeadline(st.attempt && st.attempt.deadline_at);
    showExam();
    applyAnswers(st.attempt.answers || {}, st.attempt.plays || {}, st.attempt.answers_ts || {});
    /* إجابات السيرفر هي المرجع؛ الكاش المحلي بيكمّل الفراغات بعدها */
    restore();
    saveTag("saved", new Date().toISOString());
    startClock();
    /* لو كان فيه تسليم متعلّق من قبل ما النت يقطع، بنكمّله */
    try {
      const q = ATTEMPT_TAG ? localStorage.getItem(subKey()) : null;
      if (q) { const saved = JSON.parse(q); if (saved && saved.answers) setTimeout(async () => { if (await resyncFromServer()) submitExam(true); }, 1200); }
    } catch (x) {}
    return;
  }
  if (st.state === "pending_review") { showPendingReview(st); return; }
  if (st.state === "submitted") {
    if (st.exam) applyExam(st.exam);
    done = true;
    showResult(Object.assign({}, st.result || {}, { exam: st.exam || null, sections: st.sections || [] }));
    return;
  }
  if (st.state === "available") { applyExam(st.exam); pendingStart = true; AVAIL = st; showReady(); return; }
  if (st.state === "abandoned") { showClosed(Object.assign({}, st, { why: "abandoned" })); return; }
  if (st.state === "closed") { showClosed(st); return; }
  studentHome("أهلاً " + (studentName || ""), "مفيش امتحان متاح لك دلوقتي. اضغط «تحديث» بعد ما تكلم المدرس.");
}

let pendingT = null, pendingWatch = false;
function stopPendingWatch() { pendingWatch = false; if (pendingT) { clearInterval(pendingT); pendingT = null; } }
function showPendingReview(st) {
  done = true;
  stopClock();
  stopPendingWatch();
  $("exam").classList.add("hide");
  $("review").classList.add("hide");
  studentHome("تم تسليم إجاباتك", "إجاباتك وصلت للمدرس، وفي أسئلة مفتوحة مستنية تصحيحه. الدرجة النهائية هتظهر هنا أول ما يصححها.");
  const btn = $("startBtn");
  if (btn) { btn.textContent = "تحديث"; btn.dataset.refresh = "1"; }
  const out = document.getElementById("stuOut");
  if (out) out.classList.remove("hide");
  $("pill").textContent = "";
  const h1 = document.querySelector("#login h1"); if (h1) h1.textContent = "تم تسليم إجاباتك";
  /* الشاشة بتحدّث نفسها لحد ما المدرس يعتمد الدرجة */
  const when = st && st.submitted_at ? new Date(st.submitted_at).toLocaleString("ar-EG") : "";
  const stuOutEl = document.getElementById("stuOut");
  if (stuOutEl) {
    const note = document.createElement("div");
    note.className = "hint";
    note.id = "pendingNote";
    note.textContent = (when ? "اتسلّم في " + when + ". " : "") + "الشاشة بتحدّث لوحدها — سيبها مفتوحة والدرجة هتظهر أول ما المدرس يعتمدها.";
    const prev = document.getElementById("pendingNote");
    if (prev) prev.remove();
    stuOutEl.parentNode.insertBefore(note, stuOutEl);
  }
  pendingWatch = true;
  pendingT = setInterval(async () => {
    if (!pendingWatch) { stopPendingWatch(); return; }
    const st2 = await api("/student/exam" + exq());
    if (!st2 || !st2.ok) return;
    if (st2.state !== "pending_review") { stopPendingWatch(); done = false; await loadExamState(); }
  }, 30000);
}

var AVAIL = null;
function showReady() {
  $("user").style.display = "none";
  $("pass").style.display = "none";
  /* الطالب داخل بالفعل: مفيش إظهار كلمة سر ولا نسيت كلمة السر هنا */
  const eyeBtn = document.getElementById("passEye"); if (eyeBtn) eyeBtn.style.display = "none";
  const fgBtn = document.getElementById("forgotBtn"); if (fgBtn) fgBtn.style.display = "none";
  document.querySelectorAll("#login label.f").forEach(l => { l.style.display = "none"; });
  const h = document.querySelector("#login h1");
  if (h) h.textContent = EXAM.title || "الامتحان";
  const sub = document.querySelector("#login .sub");
  if (sub) sub.textContent = (AVAIL && AVAIL.retake)
    ? "أهلاً " + studentName + " — المدرس فتحلك إعادة، دي المحاولة رقم " + (AVAIL.attempt_no || 2) + ". اضغط ابدأ لما تكون مستعد."
    : "أهلاً " + studentName + " — الاختبار جاهز. اضغط ابدأ لما تكون مستعد.";
  $("startBtn").textContent = "ابدأ الامتحان";
  const hints = document.getElementById("preExamHints");
  if (hints) hints.classList.remove("hide");
  $("pill").textContent = EXAM.title || "";
  fillMeta();
}

function when(iso) {
  if (!iso) return "";
  try {
    return new Intl.DateTimeFormat("ar-EG", { timeZone: "Africa/Cairo", hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
  } catch (x) { return new Date(iso).toLocaleString("ar-EG"); }
}

function showClosed(st) {
  const e = $("err");
  const opensAt = (st.session && st.session.opens_at) || st.opens_at;
  const latestAt = (st.session && st.session.latest_start) || st.latest_start;
  const map = {
    not_assigned: "مفيش امتحان متاح لحسابك دلوقتي. كلّم المدرس.",
    emergency: "الامتحان متوقف مؤقتًا من إدارة الأكاديمية. جرّب تاني بعد شوية.",
    master: "الامتحانات مقفولة دلوقتي. جرّب تاني لما المدرس يفتحها.",
    teacher: "الامتحان مقفول عند مدرسك دلوقتي. جرّب تاني لما يفتحه.",
    not_open_yet: "الامتحان لسه مفتحش." + (opensAt ? " بيفتح " + when(opensAt) + " (بتوقيت القاهرة)." : ""),
    latest_start_passed: "فات وقت بدء الامتحان" + (latestAt ? " (آخر بداية كانت " + when(latestAt) + " بتوقيت القاهرة)." : ".") + " كلّم المدرس.",
    abandoned: "المحاولة دي اتلغت لأنك بدأت امتحان تاني من غير ما تجاوب فيها. المدرس بس اللي يقدر يفتحلك إعادة."
  };
  studentHome("أهلاً " + (studentName || ""), map[st.why] || "الامتحان مش متاح دلوقتي.");
}

function goReview() {
  const unPts = TOTAL_POINTS - answeredPoints();
  let h = "";
  SECTIONS.forEach(sec => {
    const pts = sec.items.reduce((a, it) => a + itemPoints(it), 0);
    let got = 0;
    sec.items.forEach(it => {
      if (it.type === "blanks") {
        const v = ANSWERS[it.id] || [];
        for (let i = 0; i < (it.blanks || 0); i++) if (String(v[i] || "").trim() !== "") got++;
      } else if (isAnswered(it)) got += itemPoints(it);
    });
    let st = "لسه فاضي", cls = "";
    if (pts > 0 && got >= pts) { st = "كمّل"; cls = "ok"; }
    else if (got > 0) { st = got + " / " + pts; cls = "part"; }
    if (sec.id === "schreiben") { st = isAnswered(sec.items[0]) ? "مكتوب" : "لسه فاضي"; cls = isAnswered(sec.items[0]) ? "ok" : ""; }
    h += '<div class="rvs" data-go="' + sec.id + '"><span class="nm">' + esc(sec.num) + " · " + esc(sec.title) + '</span><span class="st ' + cls + '">' + esc(st) + "</span></div>";
  });
  $("rvList").innerHTML = h;
  const w = $("rvWarn");
  if (unPts > 0) {
    w.classList.remove("hide");
    w.textContent = "لسه فاضل " + unPts + " درجة ما اتحلّتش. تقدر ترجع تحلّها، أو تسلّم على أي حال.";
    $("confirmBtn").textContent = "تسليم على أي حال";
  } else {
    w.classList.add("hide");
    $("confirmBtn").textContent = "تسليم الإجابات";
  }
  $("rvList").querySelectorAll(".rvs").forEach(el => {
    el.addEventListener("click", () => {
      const id = el.getAttribute("data-go");
      $("review").classList.add("hide");
      $("exam").classList.remove("hide");
      const t = $("sect-" + id);
      if (t) t.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  });
  $("exam").classList.add("hide");
  $("review").classList.remove("hide");
  window.scrollTo(0, 0);
}

function buildAnswers() {
  const out = {};
  ALL_ITEMS.forEach(it => {
    if (it.type === "example") return;
    const v = ANSWERS[it.id];
    if (it.type === "mc") out[it.id] = typeof v === "number" ? v : null;
    else if (it.type === "blanks") {
      const arr = [];
      for (let i = 0; i < (it.blanks || 0); i++) arr.push(String((v && v[i]) || "").trim());
      out[it.id] = arr;
    } else if (it.type === "text") out[it.id] = String(v || "").trim();
  });
  return out;
}

/* مسار واحد بعد التسليم: أي محاولة فيها سؤال مفتوح بتروح لشاشة الانتظار،
   مش للنتيجة — سواء التسليم جه من الزرار أو من إعادة المحاولة بعد قطع النت. */
function afterSubmitOk(r) {
  done = true;
  stopClock();
  stopPendingWatch();
  try { localStorage.removeItem(ansKey()); localStorage.removeItem(subKey()); } catch (x) {}
  if (r && r.pending_review) { showPendingReview(r); return r; }
  showResult(r);
  return r;
}

let submitting = false;
async function submitExam(auto) {
  if (submitting || done) return;
  submitting = true;
  $("confirmBtn").disabled = true;
  $("subBtn").disabled = true;
  /* payload بـ let: التسليم بنسخة قديمة بيعيد المحاولة بنسخة محدّثة (كان بـ const
     والريسيلت: TypeError وقت التسليم فالطالب يفضل معلّق والأزرار مقفولة) */
  let payload = exb({ answers: buildAnswers(), plays: PLAY_COUNT, revision: SAVE_REV, ats: ANS_TS });
  let r;
  try {
    r = await api("/student/attempt/submit", payload);
    /* التسليم بنسخة قديمة؟ بنعمل مزامنة حقيقية مع السيرفر (حالته + رقم نسخته + دمج)
       وبعدها نسلّم النسخة المدمجة مرة واحدة. لو التعارض اتكرر، بنوقف ونقول للطالب
       بدل ما نفضل نبعت نسخة قديمة في حلقة. */
    if (r && r.error === "revision_conflict") {
      const okSync = await resyncFromServer();
      if (!okSync) { r = { ok: false, error: "sync_failed" }; }
      else {
        payload = Object.assign({}, payload, { answers: buildAnswers(), plays: PLAY_COUNT, revision: SAVE_REV, ats: ANS_TS });
        r = await api("/student/attempt/submit", payload);
        if (r && r.error === "revision_conflict")
          r = { ok: false, error: "sync_failed" };
      }
    }
  } catch (x) {
    /* أي خطأ غير متوقع مايقفلش شاشة التسليم: الأزرار ترجع والطالب يجرّب تاني */
    r = { ok: false, error: "network" };
  }
  submitting = false;
  $("confirmBtn").disabled = false;
  $("subBtn").disabled = false;
  if (!r || !r.ok) {
    $("err3").textContent = (r && r.error === "sync_failed")
      ? "إجاباتك اتعدّلت من مكان تاني في نفس الوقت. اضغط «تسليم» تاني بعد ما الصفحة تحدّث — إجاباتك هنا محفوظة."
      : "تعذّر تسليم الإجابات بسبب مشكلة في الاتصال. إجاباتك محفوظة على جهازك، والسيرفر بيحاول تاني لوحده — سيب الصفحة مفتوحة.";
    if (ATTEMPT_TAG) { try { localStorage.setItem(subKey(), JSON.stringify(payload)); } catch (x) {} }
    /* بنعيد التسليم لوحدنا كل 10 ثواني لحد ما يوصل */
    if (!r || r.error === "network") setTimeout(() => { if (!done) submitExam(true); }, 10000);
    return r;
  }
  return afterSubmitOk(r);
}

let LAST_RESULT = null;
function showResult(r) {
  LAST_RESULT = r;
  stopClock();
  $("login").classList.add("hide");
  $("exam").classList.add("hide");
  $("review").classList.add("hide");
  $("res").classList.remove("hide");
  $("pill").textContent = "تم التسليم";
  const of = r.of || TOTAL_POINTS;
  const sc = r.score || 0;
  const pct = Math.round(sc * 100 / of);
  $("ring").style.setProperty("--p", pct);
  $("sc").textContent = pct + "%";
  $("scOf").textContent = sc + " / " + of;
  $("lv").innerHTML = '<div class="lvl">' + esc(EXAM.title || "A1.1") + '</div>';
  $("nm").textContent = studentName + " · " + (EXAM.title || "");

  if (r.demo) {
    $("bd").innerHTML = "";
    $("rev").innerHTML = '<div class="note">وضع تجربة: التصحيح بيتم على السيرفر (Google Apps Script) بعد ربطه، ومفتاح الإجابات مش موجود في ملفات الصفحة.</div>';
    window.scrollTo(0, 0);
    return;
  }

  const d = r.details || {};
  let bd = "";
  /* الدرجات بتتحسب على السيرفر؛ بنستخدمها لو موجودة */
  const srvSecs = Array.isArray(r.sections) ? r.sections : [];
  srvSecs.forEach(sec => {
    if (!sec.counted) { bd += '<div class="b"><b>' + esc(sec.title) + '</b><span>مش محسوب في الدرجة</span></div>'; return; }
    const got = Math.round((+sec.earned || 0) * 10) / 10, pts = +sec.max || 0;
    const pc = pts ? Math.round(got * 100 / pts) : 0;
    bd += '<div class="b"><b>' + esc(sec.num) + " · " + esc(sec.title) + "</b><span>" + got + " / " + pts + '</span><div class="bmini"><i style="width:' + pc + '%"></i></div></div>';
  });
  if (!srvSecs.length) SECTIONS.forEach(sec => {
    const pts = sec.items.reduce((a, it) => a + itemPoints(it), 0);
    if (!pts) {
      bd += '<div class="b"><b>' + esc(sec.title) + '</b><span>مش محسوب في الدرجة</span></div>';
      return;
    }
    let got = 0;
    sec.items.forEach(it => {
      const x = d[it.id];
      if (!x) return;
      const w = +it.points || itemPoints(it);
      if (it.type === "mc") { if (x.ok) got += w; return; }
      if (it.type === "blanks") {
        const gg = x.got || [], ee = x.exp || [];
        let right = 0;
        for (let k = 0; k < ee.length; k++) if (normC(gg[k]) === normC(ee[k]) && normC(ee[k]) !== "") right++;
        if (ee.length) got += w * right / ee.length;
        return;
      }
      if (x.manual) got += (+((x.got || [])[0]) || 0);
    });
    got = Math.round(got * 10) / 10;
    const p = pts ? Math.round(got * 100 / pts) : 0;
    bd += '<div class="b"><b>' + esc(sec.num) + " · " + esc(sec.title) + "</b><span>" + got + " / " + pts +
      '</span><div class="bmini"><i style="width:' + p + '%"></i></div></div>';
  });
  $("bd").innerHTML = bd;

  let rv = "";
  /* الإجابات الصح مابتتقالش للطالب غير لما المدرس يفتح المراجعة */
  const showKeys = r.released !== false;
  if (!showKeys) rv += '<div class="note">الإجابات الصح بتظهر بعد ما المدرس يفتح المراجعة.</div>';
  if ($("revSub")) $("revSub").textContent = showKeys ? 'الإجابة الصحيحة بالأخضر، والخاطئة بالأحمر مع تصحيحها.' : 'إجابتك الصحيحة بالأخضر والغلط بالأحمر — الإجابة الصح بتظهر بعد فتح المراجعة.';
  SECTIONS.forEach(sec => {
    sec.items.forEach((it, i) => {
      if (it.type === "example" || it.type === "text" || it.type === "passage") return;
      const x = d[it.id];
      if (!x) return;
      const ok = !!x.ok;
      const qtext = (it.lines || []).map(l => l.t).join(" ").replace(/_{3,}/g, "______");
      let body = "";
      if (it.type === "mc") {
        const gi = x.got ? x.got[0] : null;
        const ei = x.exp ? x.exp[0] : null;
        const gotTxt = (typeof gi === "number" && gi >= 0 && it.options[gi] != null) ? it.options[gi] : "—";
        const expTxt = (typeof ei === "number" && ei >= 0 && it.options[ei] != null) ? it.options[ei] : "";
        body = ok ? '<span class="c">✓ ' + esc(gotTxt) + "</span>" : (showKeys ? '<span class="w">✗ ' + esc(gotTxt) + '</span> — الصح: <span class="c">' + esc(expTxt) + "</span>" : '<span class="w">✗ ' + esc(gotTxt) + "</span>");
      } else {
        const got = x.got || [], exp = x.exp || [];
        body = got.map((g, k) => {
          if (!showKeys) { const okB = !!x.ok; return '<span class="' + (okB ? "c" : "w") + '">' + (okB ? "✓ " : "✗ ") + esc(g || "—") + "</span>"; }
          const good = normC(g) === normC(exp[k]) && normC(exp[k]) !== "";
          return good ? '<span class="c">✓ ' + esc(g || "—") + "</span>" : '<span class="w">✗ ' + esc(g || "—") + "</span> → <span class=\"c\">" + esc(exp[k] || "") + "</span>";
        }).join(" · ");
      }
      rv += '<div class="rv ' + (ok ? "ok" : "bad") + '"><b>' + esc(sec.num) + " · Frage " + esc(itemNumber(sec, i)) + '</b><div class="q">' + esc(qtext) + "</div>" + body + "</div>";
    });
  });
  $("rev").innerHTML = rv || '<div class="note">مفيش تفاصيل مراجعة.</div>';
  window.scrollTo(0, 0);
}

/* ربط الأزرار */
$("passEye").addEventListener("click", () => {
  const i = $("pass");
  i.type = i.type === "password" ? "text" : "password";
  $("passEye").textContent = i.type === "password" ? "إظهار كلمة السر" : "إخفاء كلمة السر";
});
$("startBtn").addEventListener("click", start);
$("stuOut").addEventListener("click", async () => {
  try { await api("/auth/logout", {}, "POST"); } catch (x) {}
  TOKEN = ""; try { localStorage.removeItem("a11v2tok"); } catch (x) {}
  location.reload();
});

/* ===== نسيت كلمة السر (المالك) ===== */
$("forgotBtn").addEventListener("click", () => {
  $("login").classList.add("hide");
  $("recover").classList.remove("hide");
  $("rcUser").value = ($("user").value || "").trim();
  $("rcCode").value = ""; $("rcNew").value = ""; $("rcNew2").value = "";
  const m = $("rcMsg"); m.className = "err"; m.textContent = "";
  window.scrollTo(0, 0);
});
$("rcBack").addEventListener("click", () => {
  $("recover").classList.add("hide");
  $("login").classList.remove("hide");
});
$("rcSave").addEventListener("click", async () => {
  const m = $("rcMsg"); m.className = "err"; m.textContent = "";
  const username = $("rcUser").value.trim(), code = $("rcCode").value.replace(/\D/g, "");
  const p1 = $("rcNew").value, p2 = $("rcNew2").value;
  if (!username || !code) { m.textContent = "اكتب اسم المستخدم وكود الاسترجاع"; return; }
  if (p1.length < 8) { m.textContent = "كلمة السر الجديدة لازم ٨ حروف على الأقل"; return; }
  if (p1 !== p2) { m.textContent = "كلمتين السر الجداد مش زي بعض"; return; }
  $("rcSave").disabled = true;
  const r = await api("/auth/recover", { username, code, new_password: p1 });
  $("rcSave").disabled = false;
  if (!r.ok) {
    m.textContent = r.error === "throttled" ? "محاولات كتير. استنى 10 دقايق وجرّب تاني." :
      r.error === "bad_code" ? "اسم المستخدم أو كود الاسترجاع غلط." :
      r.error === "weak_password" ? "كلمة السر الجديدة لازم ٨ حروف على الأقل." :
      "حصلت مشكلة، حاول تاني.";
    return;
  }
  $("recover").classList.add("hide");
  $("login").classList.remove("hide");
  $("user").value = r.username || username;
  $("pass").value = "";
  const ok = $("err"); ok.className = "err ok";
  ok.textContent = "تم تعيين كلمة السر. ادخل بكلمة السر الجديدة.";
});
$("subBtn").addEventListener("click", goReview);
$("backBtn").addEventListener("click", () => { $("review").classList.add("hide"); $("exam").classList.remove("hide"); window.scrollTo(0, 0); });
$("confirmBtn").addEventListener("click", () => submitExam(false));
$("pass").addEventListener("keydown", e => { if (e.key === "Enter") start(); });
$("user").addEventListener("keydown", e => { if (e.key === "Enter") $("pass").focus(); });

/* إعادة إرسال أي تسليم اتخزن بسبب قطع النت */
window.addEventListener("online", async () => {
  try {
    if (!ATTEMPT_TAG || done) return;
    const raw = localStorage.getItem(subKey());
    if (!raw) return;
    JSON.parse(raw);
    /* التسليم المعلّق مايتبعتش بنسخته القديمة: مزامنة مع السيرفر الأول،
       وبعدها نفس مسار التسليم العادي (بيبني أحدث إجابات على الشاشة). */
    const okSync = await resyncFromServer();
    if (!okSync) return;
    submitExam(true);
  } catch (x) {}
});

/* بدء التشغيل */
purgeOldKeys();
boot();

/* ---- النتيجة PDF بنفس التصميم المعتمد ---- */
(function () {
  const btn = document.getElementById("pdfBtn");
  if (!btn) return;
  btn.onclick = async () => {
    const msg = document.getElementById("pdfMsg");
    if (!LAST_RESULT || !window.A11Report) { if (msg) msg.textContent = "مفيش نتيجة جاهزة"; return; }
    btn.disabled = true; if (msg) msg.textContent = "بيتجهز...";
    try {
      const r = Object.assign({}, LAST_RESULT, { name: studentName || LAST_RESULT.name, plays: LAST_RESULT.plays || {} });
      /* الـ PDF بيتبني من نسخة الامتحان اللي الطالب قعدها، مش من اللي مفتوحة على الشاشة دلوقتي */
      const resExam = (LAST_RESULT && LAST_RESULT.exam && Array.isArray(LAST_RESULT.exam.sections)) ? LAST_RESULT.exam : null;
      const data = { sections: resExam ? resExam.sections : ((typeof SECTIONS !== "undefined" && SECTIONS) || (EXAM && EXAM.sections) || []) };
      const out = await window.A11Report.build(r, data);
      out.pdf.save(out.name);
      if (msg) msg.textContent = "تم تحميل الملف";
    } catch (e) {
      if (msg) msg.textContent = "مشكلة في توليد الـ PDF";
    }
    btn.disabled = false;
  };
})();

/* ---- اختيار الامتحان لما يكون فيه أكتر من امتحان متاح ---- */
function showPicker(list) {
  ["login","exam","review","res"].forEach(id => { const el = $(id); if (el) el.classList.add("hide"); });
  const box = $("pickerList");
  if (!box) return;
  $("picker").classList.remove("hide");
  $("pickName").textContent = studentName || "";
  box.innerHTML = list.map(x => {
    const st = x.state;
    const pill = (st === "available" && x.retake) ? '<span class="pk ok">إعادة متاحة</span>'
      : st === "available" ? '<span class="pk ok">متاح دلوقتي</span>'
      : st === "running" ? '<span class="pk run">شغال</span>'
      : st === "submitted" ? '<span class="pk done">تم التسليم · ' + (x.pct || 0) + '%</span>'
      : '<span class="pk off">مقفول</span>';
    const when = x.opens_at ? ("يفتح " + cairoWhen(x.opens_at) + " · آخر بداية " + cairoWhen(x.latest_start)) : "";
    return '<button class="pickrow" data-exam="' + x.exam_id + '">' +
      '<span class="pkt">' + esc(x.title || "") + '</span>' + pill +
      '<span class="pkw">' + esc(when) + '</span></button>';
  }).join("");
  box.querySelectorAll("[data-exam]").forEach(b => b.onclick = async () => {
    CURRENT_EXAM_ID = +b.dataset.exam;
    $("picker").classList.add("hide");
    await loadExamState();
  });
}
function cairoWhen(iso) {
  try {
    const d = new Date(iso);
    return new Intl.DateTimeFormat("ar-EG", { timeZone: "Africa/Cairo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
  } catch (e) { return iso; }
}
