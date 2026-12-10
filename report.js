/* ============================================================
   تقرير نتيجة الطالب (نفس تصميم PDF المعتمد)
   ============================================================ */
(function () {
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function norm(s) {
    return String(s == null ? "" : s).toLowerCase()
      .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
      .replace(/[.,!?;:'"„“”\-–—()]/g, " ").replace(/\s+/g, " ").trim();
  }
  var L = "ABCD";

  /* التقرير بيطبع التاريخ بتوقيت القاهرة، زي البانل. */
  var CAIRO = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  function cairoParts(iso) {
    if (!iso) return null;
    var d = new Date(iso);
    if (isNaN(d.getTime())) return null;
    var o = {};
    CAIRO.formatToParts(d).forEach(function (p) { if (p.type !== "literal") o[p.type] = p.value; });
    return o;
  }
  function cairoDate(iso) {
    var o = cairoParts(iso);
    return o ? o.year + "-" + o.month + "-" + o.day : String(iso || "").slice(0, 10);
  }
  function cairoGerman(iso) {
    var o = cairoParts(iso);
    return o ? o.day + "." + o.month + "." + o.year + ", " + o.hour + ":" + o.minute : String(iso || "");
  }

  function itemText(it) {
    if (it.type === "blanks") {
      return (it.lines || []).map(function (l) { return (l.s ? l.s + ": " : "") + l.t; }).join(" ");
    }
    return it.q || "";
  }

  function answersHTML(it, d) {
    if (!d) return "";
    if (it.type === "mc") {
      var got = d.got && d.got[0];
      var exp = d.exp && d.exp[0];
      var expTxt = (typeof exp === "number" && it.options && it.options[exp] != null) ? L[exp] + ") " + it.options[exp] : "";
      if (got === null || got === undefined || got === "") {
        return '<div class="rqa">Richtig: <span class="ar">' + esc(expTxt) + "</span></div>";
      }
      var gotTxt = (typeof got === "number" && it.options && it.options[got] != null) ? L[got] + ") " + it.options[got] : String(got);
      if (d.ok) return '<div class="rqa">Richtig: <span class="ar">' + esc(gotTxt) + "</span></div>";
      return '<div class="rqa bad">Deine Antwort: ' + esc(gotTxt) + "</div>" +
             '<div class="rqa">Richtig: <span class="ar">' + esc(expTxt) + "</span></div>";
    }
    var out = "";
    var gg = d.got || [], ee = d.exp || [];
    for (var i = 0; i < ee.length; i++) {
      var g = gg[i] == null ? "" : String(gg[i]);
      var e = ee[i] == null ? "" : String(ee[i]);
      if (!String(g).trim()) out += '<div class="rqa">' + (i + 1) + '. — Richtig: <span class="ar">' + esc(e) + "</span></div>";
      else if (norm(g) === norm(e)) out += '<div class="rqa">' + (i + 1) + ". " + esc(g) + "</div>";
      else out += '<div class="rqa bad">' + (i + 1) + ". Deine Antwort: " + esc(g) + ' &rarr; <span class="ar">Richtig: ' + esc(e) + "</span></div>";
    }
    return out;
  }

  function buildReport(r, data) {
    var secs = (data && data.sections) || [];
    var det = r.details || {};
    var right = 0, wrong = 0, blank = 0;
    Object.keys(det).forEach(function (id) {
      var d = det[id];
      if ((d.exp || []).length > 1 || (d.got || []).length > 1) {
        var gg = d.got || [], ee = d.exp || [];
        for (var i = 0; i < ee.length; i++) {
          if (!String(gg[i] || "").trim()) blank++;
          else if (norm(gg[i]) === norm(ee[i])) right++;
          else wrong++;
        }
      } else {
        var g = d.got && d.got[0];
        if (g === null || g === undefined || g === "") blank++;
        else if (d.ok) right++; else wrong++;
      }
    });

    var plays = r.plays || {};
    var h = [];
    h.push('<div class="rep">');
    h.push('<div class="rh"><div class="lg"><img src="assets/logo.png" alt=""></div>');
    h.push('<div class="rk">EINSTEIN ACADEMY</div>');
    h.push('<h1>Einstufungstest A1.1</h1><div class="rs">Ergebnisbericht | Placement test result</div></div>');

    h.push('<div class="rinfo"><div class="il">');
    h.push('<span class="rlab">TEILNEHMER/IN</span>');
    h.push('<div class="rnm">' + esc(r.name || "") + "</div>");
    h.push('<div class="rmt">Datum: ' + esc(cairoGerman(r.submitted_at)) + "</div>");
    h.push('<div class="rmt">Code: ' + esc(r.code || "") + " &middot; H&ouml;ren: " + (plays.hoeren1 || 0) + "x / " + (plays.hoeren2 || 0) + "x</div>");
    h.push("</div>");
    h.push('<div class="rc1"><span class="rlab">ERGEBNIS</span><div class="v">' + r.score + " / " + r.total + '</div><div class="p">' + r.pct + "%</div></div>");
    /* الجزء الكتابي: من أسئلة النسخة نفسها، وبدرجة المدرس لو النتيجة معتمدة. */
    var textItems = [];
    secs.forEach(function (sec) { (sec.items || []).forEach(function (it) { if (it.type === "text") textItems.push(it); }); });
    var wEarned = 0, wMax = 0, wPending = false;
    textItems.forEach(function (it) {
      wMax += +it.points || 0;
      var d = det[it.id];
      if (d && d.manual) wEarned += +((d.got || [])[0] || 0);
      else wPending = true;
    });
    if (textItems.length) {
      h.push('<div class="rc2"><span class="rlab">SCHREIBTEIL</span><div class="v">' +
        (wPending ? 'offen' : (wEarned + " / " + wMax)) + '</div><div class="g">' +
        (wPending ? 'Lehrerin' : 'korrigiert') + '</div></div>');
    }
    h.push("</div>");

    h.push('<div class="rstats"><span class="ok">Richtig: ' + right + '</span><span class="bad">Falsch: ' + wrong + '</span><span class="mu">Ohne Antwort: ' + blank + "</span></div>");
    if (textItems.length) {
      h.push('<div class="rnote">' + (wPending
        ? 'الدرجة دي للأسئلة التلقائية بس (من ' + r.total + '). سؤال الكتابة بيتصحح مع المدرس، والدرجة النهائية بعده.'
        : 'الدرجة النهائية بتشمل تصحيح المدرس للجزء الكتابي (' + wEarned + ' من ' + wMax + ').') + '</div>');
    }
    h.push('<div class="rbar">Auswertung der Antworten</div>');

    secs.forEach(function (sec) {
      h.push('<div class="rsec"><b>' + esc(sec.num || "") + "</b><span>" + esc(sec.title || "") + "</span></div>");
      var n = 0;
      sec.items.forEach(function (it) {
        var num;
        if (it.type === "example") num = "0";
        else { n++; num = String(n); }
        var d = det[it.id];
        var cls = "blank";
        if (it.type === "example") cls = "blank";
        else if (it.type === "text") cls = "gold";
        else if (d && d.ok) cls = "ok";
        else if (d && (d.got || []).some(function (x) { return String(x || "").trim() !== ""; })) cls = "bad";
        h.push('<div class="rq ' + cls + '"><div class="rqn">' + esc(num) + '</div><div class="qc">');
        h.push('<div class="rqt">' + esc(itemText(it)) + "</div>");
        if (it.type === "example") {
          if (d) h.push('<div class="rqa">Richtig: <span class="ar">' + esc((d.exp || []).map(function (x, i) { return (i + 1) + ". " + x; }).join("  ")) + "</span></div>");
        } else if (it.type === "text") {
          /* إجابة الطالب الكتابية + درجة المدرس لو النتيجة معتمدة (مش كود سؤال ثابت) */
          var ansTxt = r.answers ? r.answers[it.id] : "";
          h.push('<div class="wtext">' + esc(String(ansTxt == null ? "" : ansTxt)) + '</div>');
          if (d && d.manual) h.push('<div class="rqa">Bewertung: <span class="ar">' + (+((d.got || [])[0] || 0)) + " / " + (+it.points || 0) + "</span></div>");
          else h.push('<div class="rqa" style="color:#8a6d00">Wird von der Lehrerin korrigiert - die Endnote folgt danach.</div>');
        } else {
          h.push(answersHTML(it, d));
        }
        h.push("</div></div>");
      });
    });

    h.push('<div class="rfoot">Einstufungstest A1.1 &middot; ' + esc(cairoDate(r.submitted_at)) + " &middot; أكاديمية اينشتاين</div>");
    h.push("</div>");
    return h.join("");
  }

  function slug(s) {
    return String(s || "student").replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
  }

  async function build(r, data) {
    var stage = document.getElementById("pdfStage");
    stage.innerHTML = buildReport(r, data);
    var el = stage.firstElementChild;
    if (document.fonts && document.fonts.ready) { try { await document.fonts.ready; } catch (e) {} }
    var imgs = Array.prototype.slice.call(el.querySelectorAll("img"));
    await Promise.all(imgs.map(function (im) { return im.complete ? Promise.resolve() : new Promise(function (res) { im.onload = im.onerror = res; }); }));

    var SCALE = 2;
    var canvas = await html2canvas(el, { scale: SCALE, backgroundColor: "#ffffff", useCORS: true, logging: false, windowWidth: 794 });
    var jsPDF = window.jspdf.jsPDF;
    var pdf = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait", compress: true });

    var PW = 210, PH = 297;
    var cssW = canvas.width / SCALE;
    var cssH = canvas.height / SCALE;
    var pageCss = cssW * PH / PW;

    /* نقاط القطع: بداية/نهاية كل بلوك، عشان مفيش سؤال يتقطع بين صفحتين */
    var box = el.getBoundingClientRect();
    var cuts = [];
    /* نقط القطع: نهاية كل سؤال، وبداية كل عنوان قسم (عشان العنوان يفضل مع أول سؤال) */
    Array.prototype.forEach.call(el.querySelectorAll(".rq"), function (n) {
      cuts.push(Math.round(n.getBoundingClientRect().bottom - box.top));
    });
    Array.prototype.forEach.call(el.querySelectorAll(".rsec,.rbar,.rfoot"), function (n) {
      cuts.push(Math.round(n.getBoundingClientRect().top - box.top));
    });
    cuts = cuts.filter(function (v) { return v > 0; }).sort(function (a, b) { return a - b; });

    var pages = [], y0 = 0, guard = 0;
    while (y0 < cssH - 6 && guard++ < 60) {
      var limit = y0 + pageCss;
      if (limit >= cssH - 6) { pages.push([y0, cssH]); break; }
      var best = null;
      for (var i = 0; i < cuts.length; i++) {
        var c = cuts[i];
        if (c > y0 + pageCss * 0.45 && c <= limit) { if (best === null || c > best) best = c; }
      }
      var br = (best === null) ? limit : best;
      pages.push([y0, br]);
      y0 = br;
    }

    pages.forEach(function (pg, idx) {
      var hCss = pg[1] - pg[0];
      var c2 = document.createElement("canvas");
      c2.width = canvas.width;
      c2.height = Math.ceil(hCss * SCALE);
      var ctx = c2.getContext("2d");
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c2.width, c2.height);
      ctx.drawImage(canvas, 0, -Math.round(pg[0] * SCALE));
      if (idx > 0) pdf.addPage();
      pdf.addImage(c2.toDataURL("image/jpeg", 0.93), "JPEG", 0, 0, PW, hCss * PW / cssW);
    });

    var name = slug(r.name) + " - " + cairoDate(r.submitted_at) + ".pdf";
    stage.innerHTML = "";
    return { pdf: pdf, name: name };
  }

  async function download(r, data) {
    var x = await build(r, data);
    x.pdf.save(x.name);
    return x.name;
  }

  window.A11Report = { buildReport: buildReport, build: build, download: download };
})();
