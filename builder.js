/* منشئ الامتحانات — v2 */
(function () {
  const $ = id => document.getElementById(id);
  let EX = null, STRUCT = null, LEVELS = [];
  /* النسخة اللي على الشاشة: بتيجي من رد السيرفر نفسه، مش من نص رسالة نجاح */
  let DRAFT = null, DIRTY = false;
  function setDraft(version, id) {
    DRAFT = version ? { version: +version, id: id ? +id : null } : null;
  }
  window.addEventListener('beforeunload', e => {
    if (!DIRTY || !EX || !EX.can_edit) return;
    e.preventDefault(); e.returnValue = '';
    return '';
  });

  function api(path, body, method) {
    const opt = { method: method || (body === undefined ? 'GET' : 'POST'), headers: { 'content-type': 'application/json' } };
    if (window.TOKEN) opt.headers.authorization = 'Bearer ' + window.TOKEN;
    if (body !== undefined) opt.body = JSON.stringify(body);
    return fetch('/api/v2' + path, opt).then(r => r.json().catch(() => ({ ok: false }))).then(j => Object.assign({ http: 200 }, j));
  }
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  /* أنواع الأسئلة بالعربي — القيمة اللي بتتخزن في الملف هي الكود الإنجليزي زي ما هو */
  const QTYPES = [
    ['mc', 'اختيار من متعدد'],
    ['blanks', 'فراغات'],
    ['text', 'مقالي'],
    ['example', 'مثال']
  ];

  /* كل إجابة = درجة: اختيار 1، مقالي 1، مثال 0، فراغات بعدد الفراغات */
  function autoPoints(it) {
    if (it.type === 'mc') return 1;
    if (it.type === 'text') return 1;
    if (it.type === 'example') return 0;
    if (it.type === 'blanks') {
      const n = Array.isArray(it.answer) ? it.answer.length : 0;
      return n || it.blanks || 1;
    }
    return 1;
  }

  window.Builder = { open, levels: (l) => { LEVELS = l; } };

  function open() {
    ['setup','login','owner','teacher','exams','account','reports'].forEach(s => $(s) && $(s).classList.toggle('hide', s !== 'exams'));
    $('exEditor').classList.add('hide');
    $('exListWrap').classList.remove('hide');
    $('exLevel').innerHTML = LEVELS.map(l => `<option value="${l.id}">${esc(l.code)}</option>`).join('');
    loadList();
  }

  async function loadList() {
    const r = await api('/exams');
    const exams = (r.exams || []);
    const who = e => e.mine ? 'بتاعي' : (e.creator_role === 'owner' ? 'من الإدارة' : 'من مدرس');
    const shareBtn = e => (window.ROLE === 'owner' && e.creator_role === 'teacher')
      ? `<button class="mini" data-share="${e.id}" data-on="${e.shared_all ? 1 : 0}">${e.shared_all ? 'إلغاء المشاركة' : 'مشاركة مع المدرسين'}</button>` : '';
    $('exList').innerHTML = '<tr><th>الامتحان</th><th>المستوى</th><th>النسخة</th><th>الحالة</th><th>الصلاحية</th><th></th></tr>' +
      (exams.length ? exams.map(e => `<tr><td>${esc(e.title_de)}</td><td>${esc(e.level_code)}</td>
        <td>${e.current_version || '—'}</td><td>${esc(e.status)}</td><td>${esc(who(e))}${e.shared_all ? ' · مشترك' : ''}</td>
        <td><button class="mini" data-open="${e.id}">${e.can_edit ? 'تعديل' : 'عرض'}</button> ${shareBtn(e)}</td></tr>`).join('')
        : '<tr><td colspan="6" class="empty">مفيش امتحانات لسه</td></tr>');
    $('exList').querySelectorAll('[data-open]').forEach(b => b.onclick = () => openExam(+b.dataset.open));
    $('exList').querySelectorAll('[data-share]').forEach(b => b.onclick = async () => {
      b.disabled = true;
      const r = await api('/exams/' + b.dataset.share + '/share', { shared: b.dataset.on !== '1' });
      b.disabled = false;
      if (!r.ok) { $('exMsg').textContent = 'مقدرتش أغيّر المشاركة: ' + (r.error || ''); return; }
      loadList();
    });
  }

  $('exAdd').onclick = async () => {
    const code = $('exCode').value.trim(), title_de = $('exTitleDe').value.trim(), level_id = +$('exLevel').value;
    if (!code || !title_de) return;
    const r = await api('/exams', { code, title_de, title_ar: title_de, level_id });
    if (r.ok) { $('exCode').value = ''; $('exTitleDe').value = ''; loadList(); }
  };
  $('exBack').onclick = () => {
    if (window.ROLE === 'owner') { if (typeof oTab === 'function') oTab('owner'); else document.getElementById('owner').classList.remove('hide'); $('exams').classList.add('hide'); return; }
    if (typeof tTab === 'function') { tTab('groups'); return; }
    document.getElementById('teacher').classList.remove('hide'); $('exams').classList.add('hide');
  };

  async function openExam(id) {
    const r = await api('/exams/' + id);
    if (!r.ok) return;
    EX = r.exam;
    STRUCT = r.structure ? r.structure.sections : [];
    $('exTitle').textContent = r.exam.title_de;
    $('exDur').value = (r.version && r.version.duration_min) || 60;
    $('exListWrap').classList.add('hide');
    $('exEditor').classList.remove('hide');
    EX.can_edit = r.can_edit !== false;
    $('exSave').disabled = !EX.can_edit;
    $('exPublish').disabled = !EX.can_edit;
    $('exSave').title = EX.can_edit ? '' : 'الامتحان ده مش بتاعك — عرض بس';
    $('exPublish').title = $('exSave').title;
    setDraft(r.version && r.version.version, r.version && r.version.id);
    DIRTY = false;
    $('exMsg').className = 'bld-msg';
    $('exMsg').textContent = EX.can_edit
      ? (r.version
          ? (r.is_draft
              ? ('مسودة محفوظة: النسخة ' + r.version.version + ' — المنشور للطلاب دلوقتي: ' + (r.published_version || 'مفيش') + '. راجعها وانشرها لما تخلص.')
              : ('النسخة المنشورة: ' + r.version.version))
          : 'امتحان جديد — مفيش نسخة لسه')
      : ('عرض فقط — الامتحان ده ' + (r.exam && r.exam.created_by === 1 ? 'من الإدارة' : 'لمدرس تاني') + '، مش هينفع تعدّل فيه');
    renderSections();
  }

  const ICON = {
    plus: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
    trash: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M4 7h16M9 7V5h6v2m-8 0 1 12h8l1-12" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    sound: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M4 10v4h3l4 3V7L7 10H4zm11-1a4 4 0 0 1 0 6" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  };

  /* عرض فقط: بنقفل كل أدوات التعديل، مش زرار الحفظ بس */
  function lockIfReadOnly() {
    if (!EX || EX.can_edit) return;
    const box = document.getElementById('exSections');
    if (!box) return;
    box.querySelectorAll('input,select,textarea').forEach(el => { el.disabled = true; });
    box.querySelectorAll('button').forEach(b => { if (!b.hasAttribute('data-keep')) b.disabled = true; });
    /* أي عنصر بيترسم بعد كده (قوايم اختيار النوع مثلًا) بيتقفل هو كمان لحظة ما يظهر،
       عشان الحالة المقفولة تبان في الشكل مش بس في منع الحدث. */
    if (!box.dataset.lockObs) {
      box.dataset.lockObs = '1';
      const fix = () => {
        if (EX && EX.can_edit) return;
        box.querySelectorAll('input,select,textarea').forEach(el => { if (!el.disabled) el.disabled = true; });
        box.querySelectorAll('button').forEach(b => { if (!b.disabled && !b.hasAttribute('data-keep')) b.disabled = true; });
      };
      new MutationObserver(fix).observe(box, { childList: true, subtree: true });
    }
    /* أي زرار بيترسم بعد كده (اختيارات الإجابة مثلًا) مابيشتغلش: بنمسك الحدث قبل ما يوصل */
    if (!box.dataset.lockBound) {
      box.dataset.lockBound = '1';
      const stop = ev => {
        if (EX && EX.can_edit) return;
        const t = ev.target;
        if (t && t.closest && t.closest('[data-keep], audio, video')) return;
        ev.preventDefault(); ev.stopPropagation();
      };
      ['click', 'change', 'input', 'keydown', 'paste'].forEach(k => box.addEventListener(k, stop, true));
    }
  }
  function renderSections() {
    const wrap = $('exSections');
    wrap.innerHTML = STRUCT.map((s, si) => {
      const items = s.items || [];
      const pts = items.reduce((a, it) => a + (+it.points || 0), 0);
      return `
      <section class="bld-sec">
        <header class="bld-sechead">
          <div class="bld-secnum">${esc(s.num || ('Teil ' + (si + 1)))}</div>
          <div class="bld-sectitles">
            <label class="bld-fld"><span>اسم القسم</span>
              <input class="bld-in" data-sec-title="${si}" value="${esc(s.title || '')}" placeholder="Grammatik"></label>
            <label class="bld-fld"><span>العنوان بالألماني</span>
              <input class="bld-in" data-sec-de="${si}" value="${esc(s.de || '')}" placeholder="Fragen 1–25"></label>
            <label class="bld-fld bld-fld-sm"><span>Teil</span>
              <input class="bld-in" data-sec-num="${si}" value="${esc(s.num || '')}" placeholder="Teil 1"></label>
          </div>
        </header>
        <div class="bld-secbar">
          <span class="bld-meta">${items.length} سؤال · ${pts} درجة</span>
          <div class="bld-acts">
            <label class="bld-btn bld-btn-ghost bld-upload">
              ${ICON.sound}<span>صوت القسم</span>
              <input type="file" accept="audio/*" data-sec-audio="${si}" hidden>
            </label>
            <button type="button" class="bld-btn bld-btn-soft" data-add-q="${si}">${ICON.plus}<span>سؤال</span></button>
            <button type="button" class="bld-btn bld-btn-danger" data-del-sec="${si}">${ICON.trash}<span>حذف القسم</span></button>
          </div>
        </div>
        <div class="bld-audio" id="audio-${si}">${s.audio
          ? `<span class="bld-audio-name">${esc(s.audio.label || 'صوت مرفق')}</span><audio controls preload="none" src="${esc(s.audio.src || '')}"></audio>`
          : '<span class="bld-audio-empty">مفيش صوت على القسم ده</span>'}</div>
        <div class="bld-items">
          ${items.map((it, qi) => {
            const ans = it.answer == null ? '' : (typeof it.answer === 'number'
              ? String.fromCharCode(97 + it.answer)
              : (it.answer[0] == null ? '' : it.answer[0]));
            return `
            <article class="bld-item">
              <header class="bld-itemhead">
                <span class="bld-itemno">${qi + 1}</span>
                <div class="bld-itemgrid">
                  <label class="bld-fld"><span>النوع</span>
                    <select class="bld-in" data-q-type="${si}.${qi}">
                      ${QTYPES.map(([v, label]) => `<option value="${v}" ${it.type === v ? 'selected' : ''}>${label}</option>`).join('')}
                    </select></label>
                  <label class="bld-fld bld-fld-xs"><span>الدرجة</span>
                    <input class="bld-in" data-q-points="${si}.${qi}" type="number" min="0" max="10" value="${it.points || 0}"></label>
                  <label class="bld-fld bld-fld-sm"><span>كود السؤال</span>
                    <input class="bld-in bld-code" data-q-id="${si}.${qi}" value="${esc(it.id || '')}" placeholder="g1"></label>
                </div>
                <button type="button" class="bld-iconbtn" data-del-q="${si}.${qi}" title="حذف السؤال" aria-label="حذف السؤال">${ICON.trash}</button>
              </header>
              <div class="bld-imgs">
                <span class="bld-imgs-lbl">صور السؤال</span>
                <div class="bld-thumbs">${(it.images || []).map((u, k) => `<span class="bld-thumb"><img src="${esc(u)}" alt=""><button type="button" class="bld-iconbtn" data-del-img="${si}.${qi}.${k}" title="حذف الصورة">×</button></span>`).join('')}</div>
                <label class="bld-uploadb">رفع صورة<input type="file" accept="image/*" data-q-img="${si}.${qi}"></label>
              </div>
              <label class="bld-fld bld-fld-wide"><span>نص السؤال</span>
                <textarea class="bld-in" rows="3" data-q-lines="${si}.${qi}" placeholder="■ النص  (■ للمتحدث / ▲ للرد)">${esc((it.lines || []).map(l => (l.s ? l.s + ' ' : '') + l.t).join('\n'))}</textarea></label>
              ${it.type === 'mc' ? `<div class="bld-two">
                <label class="bld-fld"><span>الاختيارات (كل اختيار في سطر)</span>
                  <textarea class="bld-in" rows="4" data-q-opts="${si}.${qi}" placeholder="a) ...">${esc((it.options || []).join('\n'))}</textarea></label>
                <div class="bld-fld bld-fld-ans"><span>الإجابة الصحيحة — دوس على الاختيار الصح</span>
                  <div class="bld-keypick">
                    ${((it.options && it.options.length) ? it.options : ['', '', '', '']).map((op, oi) => {
                      const cur = typeof it.answer === 'number' ? it.answer : (Array.isArray(it.answer) ? +it.answer[0] : null);
                      return `<button type="button" class="bld-key${cur === oi ? ' on' : ''}" data-key-pick="${si}.${qi}.${oi}">
                        <b>${String.fromCharCode(97 + oi)}</b><span>${esc(op || ('اختيار ' + (oi + 1)))}</span></button>`;
                    }).join('')}
                  </div>
                </div>
              </div>
              <div class="bld-imgs">
                <span class="bld-imgs-lbl">صور الاختيارات (بالترتيب)</span>
                <div class="bld-thumbs">${(it.optionImages || []).map((u, k) => `<span class="bld-thumb"><b>${String.fromCharCode(97 + k)}</b><img src="${esc(u)}" alt=""><button type="button" class="bld-iconbtn" data-del-oimg="${si}.${qi}.${k}" title="حذف الصورة">×</button></span>`).join('')}</div>
                <label class="bld-uploadb">رفع صور الاختيارات<input type="file" accept="image/*" multiple data-q-oimg="${si}.${qi}"></label>
              </div>` : ''}
              ${it.type === 'blanks' ? `<label class="bld-fld bld-fld-wide"><span>إجابات الفراغات (مفصولة بـ |)</span>
                <input class="bld-in" data-q-ans="${si}.${qi}" value="${esc(Array.isArray(it.answer) ? it.answer.join(' | ') : '')}" placeholder="ist | sind"></label>` : ''}
              ${it.type === 'text' ? `<div class="bld-note">سؤال مقالي: الطالب بيكتب إجابته بنفسه، ومفيش إجابة صح بتتحفظ هنا. درجته الافتراضية 1 (كل إجابة = درجة)، وبتتصحح يدوي — المدرس بيدّي الدرجة ويأكدها قبل ما تظهر للطالب.</div>` : ''}
              ${it.type === 'example' ? `<div class="bld-note">سؤال مثال: بيتعرض للطالب كمثال محلول ومش مطلوب منه إجابة، ودرجته 0${(+it.points || 0) > 0 ? ' — الدرجة اللي كتبتها فوق هتزوّد إجمالي الامتحان من غير ما حد ياخدها' : ''}.</div>` : ''}
            </article>`;
          }).join('')}
        </div>
      </section>`;
    }).join('');

    wrap.querySelectorAll('[data-key-pick]').forEach(b => b.onclick = () => {
      const [si, qi, oi] = b.dataset.keyPick.split('.').map(Number);
      collect();
      STRUCT[si].items[qi].answer = oi;
      renderSections();
    });
    wrap.querySelectorAll('[data-q-opts]').forEach(t => t.addEventListener('change', () => {
      collect(); renderSections();
    }));
    /* عدد الفراغات بيتحدد من الإجابات، والدرجة بتتظبط عليه (كل فراغ = درجة) */
    wrap.querySelectorAll('[data-q-ans]').forEach(inp => inp.addEventListener('change', () => {
      const [si, qi] = inp.dataset.qAns.split('.').map(Number);
      collect();
      const it = STRUCT[si].items[qi];
      if (it.type === 'blanks') it.points = autoPoints(it);
      renderSections();
    }));
    /* تغيير النوع بيعرض حقول الإجابة بتاعته فورًا */
    wrap.querySelectorAll('[data-q-type]').forEach(s => s.addEventListener('change', () => {
      const [si, qi] = s.dataset.qType.split('.').map(Number);
      collect();
      const it = STRUCT[si].items[qi];
      it.type = s.value;
      if (it.type === 'mc') {
        if (!Array.isArray(it.options) || !it.options.length) it.options = ['', '', '', ''];
        if (typeof it.answer !== 'number') it.answer = 0;
      } else if (it.type === 'blanks') {
        if (!Array.isArray(it.answer)) it.answer = [''];
      } else {
        it.answer = '';
      }
      it.points = autoPoints(it);
      renderSections();
    }));
    wrap.querySelectorAll('[data-add-q]').forEach(b => b.onclick = () => {
      const si = +b.dataset.addQ;
      STRUCT[si].items = STRUCT[si].items || [];
      STRUCT[si].items.push({ id: 'q' + Date.now().toString(36), type: 'mc', points: 1, lines: [{ s: '■', t: '' }], options: ['', '', '', ''], answer: 0 });
      collect(); renderSections();
    });
    /* بنقرا الفورم الأول وبعدين نشيل: collect() بتقرا عناصر HTML، فلو شيلنا
       من المصفوفة قبلها بتتحسب البيانات على السؤال الغلط */
    wrap.querySelectorAll('[data-del-q]').forEach(b => b.onclick = () => {
      const [si, qi] = b.dataset.delQ.split('.').map(Number);
      collect();
      STRUCT[si].items.splice(qi, 1);
      DIRTY = true;
      renderSections();
    });
    wrap.querySelectorAll('[data-del-sec]').forEach(b => b.onclick = () => {
      collect();
      STRUCT.splice(+b.dataset.delSec, 1);
      DIRTY = true;
      renderSections();
    });
    wrap.querySelectorAll('[data-q-img]').forEach(inp => inp.onchange = async () => {
      const [si, qi] = inp.dataset.qImg.split('.').map(Number);
      const f = inp.files[0];
      if (!f) return;
      const b64 = await new Promise(res => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.readAsDataURL(f); });
      collect();
      const r = await api('/media', { filename: f.name, mime: f.type || 'image/png', data_b64: b64 });
      if (!r.ok) { alert('فشل رفع الصورة'); return; }
      const it = STRUCT[si].items[qi];
      it.images = (it.images || []).concat([r.url]);
      DIRTY = true;
      renderSections();
    });
    wrap.querySelectorAll('[data-q-oimg]').forEach(inp => inp.onchange = async () => {
      const [si, qi] = inp.dataset.qOimg.split('.').map(Number);
      const files = Array.from(inp.files || []);
      if (!files.length) return;
      collect();
      const it = STRUCT[si].items[qi];
      const urls = [];
      for (const f of files) {
        const b64 = await new Promise(res => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.readAsDataURL(f); });
        const r = await api('/media', { filename: f.name, mime: f.type || 'image/png', data_b64: b64 });
        if (!r.ok) { alert('فشل رفع صورة: ' + f.name); return; }
        urls.push(r.url);
      }
      it.optionImages = (it.optionImages || []).concat(urls);
      DIRTY = true;
      renderSections();
    });
    wrap.querySelectorAll('[data-del-img]').forEach(b => b.onclick = () => {
      const [si, qi, k] = b.dataset.delImg.split('.').map(Number);
      collect();
      STRUCT[si].items[qi].images.splice(k, 1);
      if (!STRUCT[si].items[qi].images.length) delete STRUCT[si].items[qi].images;
      DIRTY = true; renderSections();
    });
    wrap.querySelectorAll('[data-del-oimg]').forEach(b => b.onclick = () => {
      const [si, qi, k] = b.dataset.delOimg.split('.').map(Number);
      collect();
      STRUCT[si].items[qi].optionImages.splice(k, 1);
      if (!STRUCT[si].items[qi].optionImages.length) delete STRUCT[si].items[qi].optionImages;
      DIRTY = true; renderSections();
    });
    wrap.querySelectorAll('[data-sec-audio]').forEach(inp => inp.onchange = async () => {
      const si = +inp.dataset.secAudio, f = inp.files[0];
      if (!f) return;
      const b64 = await new Promise(res => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.readAsDataURL(f); });
      $('audio-' + si).textContent = 'جارٍ الرفع...';
      const r = await api('/media', { filename: f.name, mime: f.type || 'audio/mpeg', data_b64: b64 });
      if (r.ok) {
        STRUCT[si].audio = { src: r.url, label: f.name, note: 'اسمع وسجّل الإجابات.' };
        $('audio-' + si).innerHTML = `<span class="bld-audio-name">${esc(f.name)}</span><audio controls preload="none" src="${esc(r.url || '')}"></audio>`;
      }
      else $('audio-' + si).textContent = 'فشل الرفع';
    });
  
    lockIfReadOnly();}

  function collect() {
    const wrap = $('exSections');
    wrap.querySelectorAll('[data-sec-num]').forEach(i => { STRUCT[+i.dataset.secNum].num = i.value; });
    wrap.querySelectorAll('[data-sec-title]').forEach(i => { STRUCT[+i.dataset.secTitle].title = i.value; });
    wrap.querySelectorAll('[data-sec-de]').forEach(i => { STRUCT[+i.dataset.secDe].de = i.value; });
    wrap.querySelectorAll('[data-q-type]').forEach(i => { const [si, qi] = i.dataset.qType.split('.').map(Number); STRUCT[si].items[qi].type = i.value; });
    wrap.querySelectorAll('[data-q-points]').forEach(i => { const [si, qi] = i.dataset.qPoints.split('.').map(Number); STRUCT[si].items[qi].points = +i.value || 0; });
    wrap.querySelectorAll('[data-q-id]').forEach(i => { const [si, qi] = i.dataset.qId.split('.').map(Number); STRUCT[si].items[qi].id = i.value.trim(); });
    wrap.querySelectorAll('[data-q-lines]').forEach(i => {
      const [si, qi] = i.dataset.qLines.split('.').map(Number);
      const lines = i.value.split('\n').filter(x => x.trim() !== '').map(line => {
        const m = line.match(/^([■▲△○●])\s*(.*)$/);
        return m ? { s: m[1], t: m[2] } : { s: '', t: line };
      });
      STRUCT[si].items[qi].lines = lines;
      if (STRUCT[si].items[qi].type === 'blanks') {
        const n = lines.reduce((a, l) => a + (l.t.match(/_{3,}/g) || []).length, 0);
        STRUCT[si].items[qi].blanks = n;
      }
    });
    wrap.querySelectorAll('[data-q-opts]').forEach(i => {
      const [si, qi] = i.dataset.qOpts.split('.').map(Number);
      STRUCT[si].items[qi].options = i.value.split('\n').map(x => x.trim()).filter(x => x !== '');
    });
    wrap.querySelectorAll('[data-q-ans]').forEach(i => {
      const [si, qi] = i.dataset.qAns.split('.').map(Number);
      const it = STRUCT[si].items[qi];
      if (it.type === 'mc') {
        const v = i.value.trim().toLowerCase();
        const n = /^[a-d]$/.test(v) ? v.charCodeAt(0) - 97 : parseInt(v, 10);
        it.answer = isNaN(n) ? null : n;
      } else if (it.type === 'blanks') {
        it.answer = i.value.split('|').map(x => x.trim());
      }
    });
  }

  document.addEventListener('input', e => {
    if (EX && EX.can_edit && e.target && e.target.closest && e.target.closest('#exSections, #exDur')) DIRTY = true;
  });
  $('secAdd').onclick = () => {
    collect();
    DIRTY = true;
    STRUCT.push({ id: 'sec' + Date.now().toString(36), num: $('secNum').value || ('Teil ' + (STRUCT.length + 1)),
      title: $('secTitle').value || 'قسم', de: '', items: [] });
    $('secNum').value = ''; $('secTitle').value = '';
    renderSections();
  };

  $('exSave').onclick = async () => {
    collect();
    const body = { title_de: EX.title_de, title_ar: EX.title_ar, duration_min: +$('exDur').value || 60, sections: STRUCT };
    $('exMsg').className = 'bld-msg';
    $('exMsg').textContent = 'جارٍ الحفظ...';
    const r = await api('/exams/' + EX.id + '/versions', body);
    $('exMsg').className = 'bld-msg ' + (r.ok ? 'ok' : 'err');
    if (!r.ok) { $('exMsg').textContent = 'فشل الحفظ' + (r.detail ? ': ' + r.detail : ''); return; }
    setDraft(r.version, r.version_id);
    DIRTY = false;
    $('exMsg').textContent = 'تم حفظ النسخة ' + r.version + ' (' + r.total_points + ' درجة) — لسه مسودة، انشرها لما تخلص.';
  };
  $('exPublish').onclick = async () => {
    if (!DRAFT) { $('exMsg').className = 'bld-msg err'; $('exMsg').textContent = 'احفظ نسخة الأول وبعدين انشرها'; return; }
    if (DIRTY) { $('exMsg').className = 'bld-msg err'; $('exMsg').textContent = 'فيه تعديلات مش محفوظة — احفظها الأول عشان تت نشر.'; return; }
    $('exMsg').className = 'bld-msg';
    $('exMsg').textContent = 'جارٍ النشر...';
    const r = await api('/exams/' + EX.id + '/publish', { version: DRAFT.version });
    $('exMsg').className = 'bld-msg ' + (r.ok ? 'ok' : 'err');
    if (r.ok) { $('exMsg').textContent = 'تم نشر النسخة ' + r.version; return; }
    if (r.error === 'invalid_exam' && Array.isArray(r.problems)) {
      $('exMsg').textContent = 'مش هينفع تنشر — ' + r.problems.length + ' مشكلة: ' + r.problems.map(p => (p.q ? p.q + ': ' : '') + p.detail).join(' · ');
      return;
    }
    $('exMsg').textContent = 'فشل النشر' + (r.detail ? ': ' + r.detail : '');
  };
})();
