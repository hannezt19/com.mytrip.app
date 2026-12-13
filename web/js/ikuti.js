/* My Trip - mode ikut saat merekam (Lintasan).
 * Segitiga biru diam di layar, peta yang bergerak mengikuti. Di satelit peta ikut berputar (arah jalan ke atas)
 * dan zoom otomatis mengikuti kecepatan. Tombol: Kompas, Ikuti, Menyala (hanya tampil saat sesi rekam menyala).
 * Mode Peta PDF: tidak berputar dan tidak ada zoom otomatis, hanya ikut. */
(function () {
  'use strict';
  var MT = window.MT, $ = MT.$;
  var ANCH = 0.6;          // segitiga di 2/5 tinggi layar dari bawah (saat peta berputar)
  var IDLE = 8000;         // detik tanpa sentuhan sebelum kembali mengikuti
  var TURN_KMH = 5;        // di bawah ini arah peta tidak berubah (arah GPS goyang saat pelan)
  var fol = false, manualOff = false, rot = true, awk = false, rotated = false, aimOn = false, aimWas = false;
  var H = 0, zCur = null, lastLL = null, lastTouch = 0, down = 0, drag = null, wasRec = false, poll = 0, wl = null;

  function lt() { return MT.lintasan || {}; }
  function mp() { return lt().peek ? lt().peek() : null; }
  function isPdf() { return lt().isPdf ? lt().isPdf() : false; }
  function recOn() { return !!(MT.S && MT.S.session); }
  function r2(z) { return Math.round(z * 2) / 2; }
  function wantRot() { return recOn() && !isPdf() && rot && !aimOn; }
  function norm(a) { return ((a + 540) % 360 + 360) % 360 - 180; }

  // ---------- tombol dan penanda ----------
  function btns() {
    var b;
    b = $('bFol'); if (b) { b.classList.toggle('on', fol); b.setAttribute('aria-pressed', fol ? 'true' : 'false'); }
    b = $('bAwk'); if (b) { b.classList.toggle('on', awk); b.setAttribute('aria-pressed', awk ? 'true' : 'false'); }
    b = $('bCmp'); if (b) { b.classList.toggle('on', rot); b.setAttribute('aria-pressed', rot ? 'true' : 'false'); var n = b.querySelector('.nd'); if (n) n.style.transform = 'rotate(' + (rotated ? -H : 0) + 'deg)'; }
  }
  function classes() {
    var v = $('v-map'); if (!v) return;
    v.classList.toggle('rec', recOn());
    v.classList.toggle('pdfm', isPdf());
  }
  function zText(z) { var s = (Math.round(z * 2) / 2).toFixed(1).replace('.', ','); return s.replace(/,0$/, ''); }
  function zUpd() { var m = mp(), e = $('zInd'); if (m && e) e.textContent = 'Zoom ' + zText(m.getZoom()); }

  // ---------- panel kecepatan (angka dasbor) ----------
  function speedShow(f) {
    var e = $('sInd'), b = e && e.firstChild; if (!b) return;
    var k = MT.hys ? MT.hys(Math.max(0, (f && f.v || 0) * 3.6)) : Math.round(Math.max(0, (f && f.v || 0) * 3.6));
    b.textContent = k; e.style.color = MT.zoneColor(k);
  }

  // ---------- putaran peta ----------
  function geom() {
    var v = $('v-map'), W = v && v.clientWidth, Ht = v && v.clientHeight;
    if (!W || !Ht) return null;
    var ax = W / 2, ay = Ht * ANCH;
    var R = Math.max(Math.hypot(ax, ay), Math.hypot(W - ax, ay), Math.hypot(ax, Ht - ay), Math.hypot(W - ax, Ht - ay));
    return { ax: ax, ay: ay, S: Math.ceil(R * 2) + 4 };
  }
  function setAng(a, instant) {
    var el = $('map'); if (!el) return;
    if (instant) el.style.transition = 'none';
    el.style.transform = 'rotate(' + (-a) + 'deg)';
    el.style.setProperty('--ur', a + 'deg');
    if (instant) { void el.offsetWidth; el.style.transition = ''; }
    btns();
  }
  function attrib() {
    var e = $('rotAttr'), a = document.querySelector('.leaflet-control-attribution');
    if (e && a) e.textContent = a.textContent;
  }
  function setRotated(on) {
    var m = mp(), el = $('map'), v = $('v-map');
    if (!m || !el) return;
    if (on) {
      var g = geom(); if (!g) return;
      var fresh = !rotated, c = m.getCenter();
      el.classList.add('rotmode'); v.classList.add('rot');
      el.style.left = (g.ax - g.S / 2) + 'px'; el.style.top = (g.ay - g.S / 2) + 'px';
      el.style.width = g.S + 'px'; el.style.height = g.S + 'px'; el.style.right = 'auto'; el.style.bottom = 'auto';
      if (fresh) { try { m.dragging.disable(); } catch (e) {} m.options.touchZoom = 'center'; }
      rotated = true;
      try { m.invalidateSize({ animate: false }); m.setView(fresh && fol && lastLL ? lastLL : c, m.getZoom(), { animate: false }); } catch (e2) {}
      setAng(H, true); attrib();
    } else if (rotated) {
      rotated = false; H = 0;
      el.classList.remove('rotmode'); v.classList.remove('rot');
      el.style.cssText = ''; el.style.removeProperty('--ur');
      try { m.dragging.enable(); } catch (e) {}
      m.options.touchZoom = true;
      try { m.invalidateSize({ animate: false }); if (fol && lastLL) m.setView(lastLL, m.getZoom(), { animate: false }); } catch (e2) {}
      btns();
    }
    zUpd();
  }
  function relayout() { if (rotated) setRotated(true); }

  // ---------- zoom otomatis mengikuti kecepatan ----------
  function zoomFor(kmh) {
    var raw = Math.max(15, Math.min(18, 18 - (kmh - 20) / 20));
    if (zCur == null || Math.abs(raw - zCur) >= 0.65) zCur = r2(raw);
    return zCur;
  }

  // ---------- ikut ----------
  function fix(f, ll) {
    lastLL = ll;
    var m = mp(); if (!m || !fol) return;
    var kmh = Math.max(0, (f.v || 0) * 3.6);
    try {
      if (rotated && rot && kmh >= TURN_KMH && lt().bearing) { H += norm(lt().bearing() - H) * 0.35; setAng(H); }
      var z = isPdf() ? m.getZoom() : zoomFor(kmh);
      if (Math.abs(z - m.getZoom()) > 0.01) m.setView(ll, z, { animate: true });
      else m.panTo(ll, { animate: true, duration: 1, easeLinearity: 1, noMoveStart: true });
    } catch (e) {}
  }
  function resume() {
    var m = mp();
    fol = true; manualOff = false; zCur = null;
    if (wantRot() && !rotated) {
      if (lt().bearing) H = norm(lt().bearing());
      setRotated(true);
    }
    if (m && lastLL) {
      try {
        var z = isPdf() ? m.getZoom() : zoomFor(MT.lastFix ? Math.max(0, (MT.lastFix.v || 0) * 3.6) : 0);
        m.setView(lastLL, z, { animate: true });
      } catch (e) {}
    }
    btns();
  }
  function pause(manual) { fol = false; manualOff = !!manual; btns(); }
  function blocked() {
    if (aimOn || MT.sheetOpen) return true;
    return !!document.querySelector('#markCard.on,#markPanel.on,#calSheet.on,#toolSheet.on,#spSheet.on');
  }
  function tickPoll() {
    if (!recOn() || fol || manualOff || down > 0 || MT.tab !== 'map') return;
    if (Date.now() - lastTouch < IDLE || blocked()) return;
    resume();
  }

  // ---------- sentuhan pada peta ----------
  function touchStart(e) {
    down++; lastTouch = Date.now();
    if (!recOn()) return;
    if (fol) pause(false);
    if (rotated && down === 1) drag = { x: e.clientX, y: e.clientY, id: e.pointerId }; else drag = null;
  }
  function touchMove(e) {
    lastTouch = Date.now();
    if (!rotated || !drag || down !== 1 || e.pointerId !== drag.id) return;
    var m = mp(), dx = e.clientX - drag.x, dy = e.clientY - drag.y, a = H * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    drag.x = e.clientX; drag.y = e.clientY;
    if (!m) return;
    // geser layar -> geser di kerangka peta yang berputar
    var cx = dx * c - dy * s, cy = dx * s + dy * c;
    try { m.panBy([-cx, -cy], { animate: false }); } catch (e2) {}
  }
  function touchEnd() { down = Math.max(0, down - 1); lastTouch = Date.now(); if (!down) drag = null; }
  function hook() {
    var el = $('map'); if (!el || el.__ik) return;
    el.__ik = true;
    el.addEventListener('pointerdown', touchStart, true);
    el.addEventListener('pointermove', touchMove, true);
    el.addEventListener('pointerup', touchEnd, true);
    el.addEventListener('pointercancel', touchEnd, true);
  }

  // ---------- layar tetap menyala ----------
  function setAwake(v) {
    awk = !!v;
    try {
      if (MT.native && MT.P && typeof MT.P.keepAwake === 'function') { var r = MT.P.keepAwake({ on: awk }); if (r && r.catch) r.catch(function () {}); }
      else if (navigator.wakeLock) {
        if (awk) navigator.wakeLock.request('screen').then(function (l) { wl = l; if (!awk) { try { l.release(); } catch (e) {} } }).catch(function () {});
        else if (wl) { try { wl.release(); } catch (e) {} wl = null; }
      }
    } catch (e) {}
    btns();
  }

  // ---------- siklus rekam ----------
  function recStart() {
    fol = true; manualOff = false; rot = true; H = 0; zCur = null;
    classes();
    if (lt().recStart) lt().recStart();
    if (MT.lastFix && !lastLL) lastLL = [MT.lastFix.lat, MT.lastFix.lng];
    refresh();
    if (mp() && lastLL) resume();
    btns();
  }
  function recStop() {
    fol = false; manualOff = false; speedShow(null);
    setAwake(false);
    setRotated(false); H = 0;
    classes(); btns();
  }
  function refresh() { // dipanggil saat sesi, mode satelit/Peta, atau ukuran layar berubah
    classes();
    if (!mp()) { btns(); return; }
    hook();
    if (wantRot()) { if (!rotated) { if (lt().bearing) H = norm(lt().bearing()); setRotated(true); } else relayout(); }
    else if (rotated) setRotated(false);
    zUpd(); btns();
  }

  function compassTap() {
    if (!recOn() || isPdf()) return;
    rot = !rot;
    if (rot) { if (lt().bearing) H = norm(lt().bearing()); refresh(); if (fol) resume(); }
    else { H = 0; setAng(0); setTimeout(function () { if (!rot) refresh(); }, 950); btns(); }
  }
  function folTap() {
    if (!recOn()) return;
    if (fol) pause(true); else { lastTouch = 0; resume(); }
  }

  // Tandai: peta berhenti mengikuti dan kembali tegak; selesai Tandai langsung mengikuti lagi
  function aim(on) {
    if (!recOn()) { aimOn = !!on; return; }
    if (on) { aimWas = fol; aimOn = true; fol = false; refresh(); }
    else { aimOn = false; refresh(); if (aimWas) resume(); aimWas = false; }
  }

  MT.initIkuti = function () {
    var b;
    if ((b = $('bFol'))) b.onclick = folTap;
    if ((b = $('bAwk'))) b.onclick = function () { setAwake(!awk); MT.toast(awk ? 'Layar tetap menyala selama merekam' : 'Layar boleh padam', 1800); };
    if ((b = $('bCmp'))) b.onclick = compassTap;
    MT.on('fix', speedShow);
    MT.on('state', function () {
      var r = recOn();
      if (r !== wasRec) { wasRec = r; if (r) recStart(); else recStop(); }
    });
    window.addEventListener('resize', function () { relayout(); });
    document.addEventListener('visibilitychange', function () { down = 0; drag = null; if (awk && !document.hidden && !MT.native) setAwake(true); });
    poll = setInterval(tickPoll, 1000);
    if (recOn()) { wasRec = true; recStart(); } else classes();
  };

  MT.ikuti = {
    fix: fix, aim: aim, refresh: refresh, zoomChanged: zUpd,
    shown: function () { refresh(); if (recOn() && fol && lastLL) resume(); },
    follow: function () { return fol; },
    state: function () { return { fol: fol, rot: rot, rotated: rotated, awk: awk, H: H, zCur: zCur, down: down, manualOff: manualOff }; },
    _poll: tickPoll, _touch: function (t) { lastTouch = t; }
  };
})();
