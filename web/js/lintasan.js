/* My Trip - halaman Lintasan: peta satelit (bawaan) + peta PDF, trip hari ini, posisi langsung (segitiga biru),
 * Lokasi saya (tanpa merekam), Alat peta (Putar ulang, Lihat semua) */
(function () {
  'use strict';
  var MT = window.MT, $ = MT.$;
  var map = null, grp = null, liveGrp = null, pdfLayer = null, pdfOn = false;
  var meDot = null, meTri = null, bearing = 0, lastLL = null, follow = true;
  var trips = [], pts = {}, selId = null, fitted = false, pendingDay = null, pendingId = null;
  var liveId = null, livePrev = null, liveRun = null, liveColor = null, liveT = 0;
  var locating = false, locTimer = 0, pillT = 0, firstLoc = true, refineT = 0;
  var pb = null, accOpen = false;

  // daftar fitur panel Alat: modul lain menambah satu entri {id, o (urutan), label, icon (isi svg), run, on?}
  MT.tools = {
    defs: [],
    add: function (d) { MT.tools.defs = MT.tools.defs.filter(function (x) { return x.id !== d.id; }); MT.tools.defs.push(d); }
  };

  MT.selDay = MT.dayKey(Date.now());
  function today() { return MT.dayKey(Date.now()); }
  function isToday() { return MT.selDay === today(); }
  function recording() { return !!MT.S.session; }

  function hdrDate(key) {
    var a = key.split('-'), d = new Date(+a[0], +a[1] - 1, +a[2]), h = MT.HARI[d.getDay()];
    return h.charAt(0).toUpperCase() + h.slice(1) + ' ' + MT.p2(d.getDate()) + '/' + MT.p2(d.getMonth() + 1) + '/' + String(d.getFullYear()).slice(2);
  }
  MT.hdrDate = hdrDate;

  // ---------- peta ----------
  function ensureMap() {
    if (map) return;
    map = L.map('map', { zoomControl: false, attributionControl: true, maxZoom: 21, preferCanvas: true, zoomSnap: 0.5 }).setView([-2.5, 118], 5);
    if (map.attributionControl && map.attributionControl.setPosition) map.attributionControl.setPosition('bottomleft');
    MT.satLayer().addTo(map);
    grp = L.layerGroup().addTo(map);
    liveGrp = L.layerGroup().addTo(map);
    map.on('dragstart', function () { follow = false; });
    map.on('click', function () { closeTools(); if (accOpen) { accOpen = false; renderChips(); } if (MT.titik && MT.titik.mapClick) MT.titik.mapClick(); });
    var pb0 = MT.pdf.bounds();
    if (pb0) map.fitBounds(pb0);
    if (MT.titik && MT.titik.mapReady) MT.titik.mapReady(map);
    if (MT.blok && MT.blok.attach) MT.blok.attach(map);
  }

  function triIcon(deg) {
    return L.divIcon({
      className: 'tri', iconSize: [44, 44], iconAnchor: [22, 22],
      html: '<svg width="44" height="44" viewBox="0 0 44 44" style="transform:rotate(' + Math.round(deg) + 'deg)"><path d="M22 3 L38 39 L22 30 L6 39 Z" fill="#1E66FF" stroke="#fff" stroke-width="3" stroke-linejoin="round"/></svg>'
    });
  }
  function calcBearing(a, b) {
    var R = Math.PI / 180, dl = (b[1] - a[1]) * R, y = Math.sin(dl) * Math.cos(b[0] * R), x = Math.cos(a[0] * R) * Math.sin(b[0] * R) - Math.sin(a[0] * R) * Math.cos(b[0] * R) * Math.cos(dl);
    return (Math.atan2(y, x) / R + 360) % 360;
  }
  function distM(a, b) {
    var R = Math.PI / 180, dy = (b[0] - a[0]) * R * 6371000, dx = (b[1] - a[1]) * R * 6371000 * Math.cos(a[0] * R);
    return Math.sqrt(dx * dx + dy * dy);
  }
  function updateMe(ll, tri) {
    if (!map) return;
    if (tri) {
      if (lastLL && distM(lastLL, ll) >= 3) bearing = calcBearing(lastLL, ll);
      if (!meTri) meTri = L.marker(ll, { icon: triIcon(bearing), interactive: false, keyboard: false, zIndexOffset: 1000 }).addTo(map);
      else { meTri.setLatLng(ll); meTri.setIcon(triIcon(bearing)); }
      if (meDot) { map.removeLayer(meDot); meDot = null; }
    } else {
      if (!meDot) meDot = L.circleMarker(ll, { radius: 9, color: '#fff', weight: 3, fillColor: '#1E66FF', fillOpacity: 1, interactive: false }).addTo(map);
      else meDot.setLatLng(ll);
    }
    if (!lastLL || distM(lastLL, ll) >= 3) lastLL = ll;
  }

  // ---------- trip hari terpilih ----------
  function drawPts(arr, g, col) {
    if (arr.length < 2) return;
    if (col) { L.polyline(arr.map(function (p) { return [p.lat, p.lng]; }), { color: col, weight: 5, opacity: .9, interactive: false }).addTo(g); return; }
    var run = [[arr[0].lat, arr[0].lng]], c = MT.zoneColor(arr[1].v * 3.6), i;
    for (i = 1; i < arr.length; i++) {
      var cc = MT.zoneColor(arr[i].v * 3.6), ll = [arr[i].lat, arr[i].lng];
      run.push(ll);
      if (cc !== c) { L.polyline(run, { color: c, weight: 6, opacity: .95, lineCap: 'round', interactive: false }).addTo(g); run = [ll]; c = cc; }
    }
    if (run.length > 1) L.polyline(run, { color: c, weight: 6, opacity: .95, lineCap: 'round', interactive: false }).addTo(g);
  }
  function boundsOf(list) {
    var b = null;
    list.forEach(function (t) { (pts[t.id] || []).forEach(function (p) { if (!b) b = L.latLngBounds([p.lat, p.lng], [p.lat, p.lng]); else b.extend([p.lat, p.lng]); }); });
    return b;
  }
  function renderTrips(fit) {
    if (!map) return;
    grp.clearLayers();
    var rec = isToday() && recording();
    trips.forEach(function (t) {
      var p = pts[t.id] || [], colored = selId ? String(t.id) === String(selId) : !rec;
      drawPts(p, grp, colored ? null : '#7C8A92');
      if (colored && p.length) {
        L.circleMarker([p[0].lat, p[0].lng], { radius: 7, color: '#fff', weight: 2, fillColor: '#3FD07A', fillOpacity: 1, interactive: false }).addTo(grp);
        L.circleMarker([p[p.length - 1].lat, p[p.length - 1].lng], { radius: 7, color: '#fff', weight: 2, fillColor: '#FF5B50', fillOpacity: 1, interactive: false }).addTo(grp);
      }
    });
    var list = selId ? trips.filter(function (t) { return String(t.id) === String(selId); }) : trips, b = boundsOf(list);
    MT.mapBounds = b;
    if (fit && b && (selId || !fitted)) { map.fitBounds(b, { padding: [60, 60], maxZoom: 18 }); fitted = true; }
  }
  function renderChips() {
    var h = '', sel = null;
    trips.forEach(function (t) {
      var on = String(t.id) === String(selId); if (on) sel = t;
      h += '<button class="chip' + (on ? ' on' : '') + '" data-id="' + MT.esc(t.id) + '">' + MT.hm(t.t0) + '–' + MT.hm(t.t1) + '</button>';
    });
    var live = isToday() && recording();
    if (live) h += '<span class="chip live"><i></i>Berjalan</span>';
    if (!h) h = '<span class="chip none">Belum ada trip hari ini</span>';
    var lbl = sel ? MT.hm(sel.t0) + '–' + MT.hm(sel.t1) : String(trips.length);
    $('chips').innerHTML = '<button class="tripbtn' + (accOpen ? ' open' : '') + '" id="tripBtn" aria-expanded="' + (accOpen ? 'true' : 'false') + '">' + (live ? '<i class="rd"></i>' : '') + 'Trip <b>' + lbl + '</b> <span class="ar">' + (accOpen ? '▴' : '▾') + '</span></button>' +
      '<div class="tripacc' + (accOpen ? ' on' : '') + '">' + h + '</div>';
    var d = 0; trips.forEach(function (t) { d += t.dist || 0; });
    $('mapChip').textContent = trips.length + ' trip · ' + MT.km(d) + ' km';
  }
  function loadDay() {
    if (!map) return Promise.resolve();
    var key = MT.selDay;
    return MT.tripsOfDay(key).then(function (list) {
      return Promise.all(list.map(function (t) { return MT.P.getPoints({ id: t.id }).then(function (r) { return MT.parseCsv(r.csv); }); })).then(function (all) {
        if (key !== MT.selDay) return;
        trips = list; pts = {};
        list.forEach(function (t, i) { pts[t.id] = all[i]; });
        if (selId && !pts[selId]) selId = null;
        renderChips(); renderTrips(true); syncLive();
      });
    });
  }

  // ---------- trip yang sedang direkam ----------
  function addLivePt(p) {
    if (p.t <= liveT) return;
    liveT = p.t;
    var ll = [p.lat, p.lng], col = MT.zoneColor(p.v * 3.6);
    if (livePrev) {
      if (liveRun && col === liveColor) liveRun.addLatLng(ll);
      else { liveRun = L.polyline([livePrev, ll], { color: col, weight: 7, opacity: 1, lineCap: 'round', interactive: false }).addTo(liveGrp); liveColor = col; }
    }
    livePrev = ll;
  }
  function liveClear() { if (liveGrp) liveGrp.clearLayers(); liveId = null; livePrev = null; liveRun = null; liveColor = null; liveT = 0; }
  function syncLive() {
    if (!map) return;
    if (!isToday() || !MT.S.session || !MT.S.segId || MT.S.state !== 'rec') { if (liveId) liveClear(); return; }
    if (liveId === MT.S.segId) return;
    liveClear(); liveId = MT.S.segId;
    var id = liveId;
    MT.P.getPoints({ id: id }).then(function (r) {
      if (liveId !== id) return;
      MT.parseCsv(r.csv).forEach(addLivePt);
    }).catch(function () {});
  }

  // ---------- posisi ----------
  function pill(t, ms) {
    var p = $('accPill'); p.textContent = t; p.style.display = 'block';
    clearTimeout(pillT);
    if (ms) pillT = setTimeout(function () { p.style.display = 'none'; }, ms);
  }
  function stopLocate(why) {
    if (!locating) return;
    locating = false; clearTimeout(locTimer); clearTimeout(refineT);
    MT.P.locateStop().catch(function () {});
    if (why === 'timeout') pill('GPS belum dapat sinyal. Coba di tempat terbuka.', 5000);
    else if (why === 'ok') { clearTimeout(pillT); pillT = setTimeout(function () { $('accPill').style.display = 'none'; }, 4000); }
    else $('accPill').style.display = 'none';
  }
  function onFix(f) {
    if (!map) return;
    var ll = [f.lat, f.lng], tri = MT.S.session;
    updateMe(ll, tri);
    if (isToday() && MT.S.session && MT.S.state === 'rec' && MT.S.segId) {
      if (liveId !== MT.S.segId) syncLive();
      addLivePt({ t: f.t, lat: f.lat, lng: f.lng, v: f.v });
    }
    if (follow && tri && !pb && MT.tab === 'map') map.panTo(ll, { animate: true });
    if (locating) onLoc(f);
  }
  function onLoc(f) {
    if (!locating || !map) return;
    var ll = [f.lat, f.lng];
    pill('Akurasi ±' + Math.round(f.acc) + ' m');
    if (!MT.S.session) updateMe(ll, false);
    if (firstLoc) {
      firstLoc = false;
      map.setView(ll, Math.max(map.getZoom(), 17));
      refineT = setTimeout(function () { stopLocate('ok'); }, 20000);
    } else if (follow) map.panTo(ll, { animate: true });
  }
  function startLocate() {
    ensureMap(); follow = true;
    MT.P.ensurePermissions().then(function (r) {
      if (!r || !r.granted) { MT.toast('Izin lokasi diperlukan', 4000); return; }
      if (locating) stopLocate('hide');
      locating = true; firstLoc = true;
      pill('Mencari GPS…');
      clearTimeout(locTimer); locTimer = setTimeout(function () { stopLocate('timeout'); }, 90000);
      if (MT.lastFix && MT.S.session) { onLoc(MT.lastFix); }
      return MT.P.locateStart().then(function (g) {
        if (g && g.gps === false) { stopLocate('hide'); pill('GPS ponsel mati. Nyalakan lokasi (GPS).', 5000); }
      });
    }).catch(function (e) { stopLocate('hide'); MT.toast('Gagal membaca lokasi: ' + (e && e.message || e), 4000); });
  }

  // ---------- peta PDF ----------
  function showPdf(on) {
    if (!map) return;
    if (on && !MT.pdf.has()) { MT.toast('Belum ada peta PDF. Pasang lewat Riwayat (tekan lama judul RIWAYAT).', 4500); return; }
    if (pdfLayer) { map.removeLayer(pdfLayer); pdfLayer = null; }
    pdfOn = on && MT.pdf.has();
    if (MT.blok && MT.blok.setPdfMode) MT.blok.setPdfMode(pdfOn);
    if (pdfOn) pdfLayer = MT.pdf.layer().addTo(map);
    $('bPdf').classList.toggle('on', pdfOn);
    $('bPdf').setAttribute('aria-pressed', pdfOn ? 'true' : 'false');
  }

  // ---------- alat peta ----------
  function closeTools() { $('toolSheet').classList.remove('on'); }
  function toolsBuild() {
    var h = '<div class="tph">Alat peta</div><div class="tgrid">';
    MT.tools.defs.slice().sort(function (a, b) { return a.o - b.o; }).forEach(function (d) {
      var st = d.on && d.on();
      h += '<button class="tt' + (st ? ' st' : '') + '" data-t="' + d.id + '"><svg viewBox="0 0 24 24" aria-hidden="true">' + d.icon + '</svg><span>' + d.label + '</span></button>';
    });
    $('toolSheet').innerHTML = h + '</div>';
  }
  function toggleTools() {
    var el = $('toolSheet');
    if (el.classList.contains('on')) { closeTools(); return; }
    accOpen = false; renderChips();
    toolsBuild(); el.classList.add('on');
  }
  function fitAll() {
    var b = MT.mapBounds || (pdfOn ? MT.pdf.bounds() : null);
    if (b) map.fitBounds(b, { padding: [60, 60], maxZoom: 18 }); else MT.toast('Belum ada trip pada hari ini');
  }

  // putar ulang
  function pbList() {
    var l = selId ? trips.filter(function (t) { return String(t.id) === String(selId); }) : trips;
    return l.filter(function (t) { return pts[t.id] && pts[t.id].length > 1; });
  }
  // kamera mengikuti segitiga dengan lembut (mengejar sedikit demi sedikit tiap frame, bukan loncat)
  function pbFollow(ll, snap) {
    if (!map.latLngToContainerPoint || !map.getSize || !map.panBy) return;
    var sz = map.getSize(), cp = map.latLngToContainerPoint(ll), dx = cp.x - sz.x / 2, dy = cp.y - sz.y / 2;
    if (!isFinite(dx) || !isFinite(dy)) return;
    var far = Math.hypot(dx, dy) > Math.min(sz.x, sz.y) * 1.0;
    if (snap || far) {
      if (snap && Math.abs(dx) < sz.x * 0.3 && Math.abs(dy) < sz.y * 0.3) return;
      map.panBy([dx, dy], { animate: false }); return;
    }
    var mx = dx * 0.14, my = dy * 0.14;
    if (Math.abs(mx) + Math.abs(my) >= 0.4) map.panBy([mx, my], { animate: false });
  }
  function pbRender(full) {
    var s = pb, pos = Math.min(s.pos, s.total), i = 0, cum = 0;
    while (i < s.seq.length - 1 && pos > cum + s.dur[i]) { cum += s.dur[i]; i++; }
    var p = s.pts[i], loc = Math.max(0, Math.min(pos - cum, s.dur[i])), tt = p[0].t + loc, lo = 0, hi = p.length - 1;
    while (hi - lo > 1) { var m = (lo + hi) >> 1; if (p[m].t <= tt) lo = m; else hi = m; }
    var a = p[lo], b = p[hi], span = Math.max(1, b.t - a.t), k = Math.max(0, Math.min(1, (tt - a.t) / span));
    var ll = [a.lat + (b.lat - a.lat) * k, a.lng + (b.lng - a.lng) * k];
    if (distM([a.lat, a.lng], [b.lat, b.lng]) >= 1) s.deg = calcBearing([a.lat, a.lng], [b.lat, b.lng]);
    if (!s.mk) s.mk = L.marker(ll, { icon: triIcon(s.deg), interactive: false, keyboard: false, zIndexOffset: 2000 }).addTo(map);
    else {
      s.mk.setLatLng(ll);
      if (s.iconDeg == null || Math.abs(((s.deg - s.iconDeg + 540) % 360) - 180) >= 4) { s.iconDeg = s.deg; s.mk.setIcon(triIcon(s.deg)); }
    }
    if (full || !s.lastTrail || Date.now() - s.lastTrail > 120) {
      s.lastTrail = Date.now();
      var tr = p.slice(0, lo + 1).map(function (q) { return [q.lat, q.lng]; }); tr.push(ll);
      if (!s.trail) s.trail = L.polyline(tr, { color: '#00D4FF', weight: 8, opacity: .95, interactive: false }).addTo(map); else s.trail.setLatLngs(tr);
    }
    pbFollow(ll, full);
    $('pbInfo').textContent = MT.hms(tt) + ' · ' + Math.round((a.v + (b.v - a.v) * k) * 3.6) + ' km/j · Trip ' + (i + 1) + '/' + s.seq.length;
    if (!s.drag) $('pbSl').value = s.total ? Math.round(pos / s.total * 1000) : 0;
  }
  function pbFrame(ts) {
    var s = pb; if (!s || !s.playing) return;
    var dt = s.last ? ts - s.last : 0; s.last = ts;
    s.pos += dt * s.mult;
    if (s.pos >= s.total) { s.pos = s.total; s.playing = false; $('pbPlay').textContent = '▶'; }
    pbRender(false);
    if (s.playing) s.raf = requestAnimationFrame(pbFrame);
  }
  function pbPlayPause(on) {
    var s = pb; if (!s) return;
    s.playing = on; s.last = 0; $('pbPlay').textContent = on ? '⏸' : '▶';
    cancelAnimationFrame(s.raf);
    if (on) { if (s.pos >= s.total) s.pos = 0; s.raf = requestAnimationFrame(pbFrame); }
  }
  function pbClose() {
    if (!pb) return;
    cancelAnimationFrame(pb.raf);
    if (pb.mk && map) map.removeLayer(pb.mk);
    if (pb.trail && map) map.removeLayer(pb.trail);
    pb = null;
    $('pbBar').classList.remove('on'); $('v-map').classList.remove('pb');
  }
  function pbOpen() {
    var l = pbList();
    if (!l.length) { MT.toast('Tidak ada trip untuk diputar'); return; }
    pbClose(); closeTools();
    var dur = l.map(function (t) { var p = pts[t.id]; return Math.max(1000, p[p.length - 1].t - p[0].t); }), tot = 0;
    dur.forEach(function (d) { tot += d; });
    pb = { seq: l, pts: l.map(function (t) { return pts[t.id]; }), dur: dur, total: tot, pos: 0, mult: 10, playing: false, raf: 0, last: 0, deg: 0, mk: null, trail: null, drag: false };
    $('pbBar').classList.add('on'); $('v-map').classList.add('pb');
    document.querySelectorAll('#pbBar [data-m]').forEach(function (b) { b.classList.toggle('sel', +b.getAttribute('data-m') === pb.mult); });
    pbRender(true); pbPlayPause(true);
  }

  MT.lintasan = {
    show: function () {
      ensureMap();
      if (pendingDay) { MT.selDay = pendingDay; selId = pendingId; pendingDay = null; pendingId = null; fitted = false; }
      else if (MT.selDay !== today()) { MT.selDay = today(); selId = null; fitted = false; }
      $('hdrDate').textContent = hdrDate(MT.selDay);
      setTimeout(function () { if (!map) return; map.invalidateSize(); if (MT.titik) MT.titik.onShow(); loadDay(); syncLive(); if (MT.lastFix && MT.S.session) updateMe([MT.lastFix.lat, MT.lastFix.lng], true); }, 30);
    },
    hide: function () { stopLocate('hide'); closeTools(); accOpen = false; if (pb && pb.playing) pbPlayPause(false); },
    focus: function (key, id) { pendingDay = key; pendingId = id || null; },
    closeTools: closeTools,
    map: function () { ensureMap(); return map; },
    pill: pill,
    backClose: function () {
      if (pb) { pbClose(); return true; }
      if ($('toolSheet').classList.contains('on')) { closeTools(); return true; }
      if (accOpen) { accOpen = false; renderChips(); return true; }
      return false;
    },
    pdfChanged: function (keep) {
      if (!map) return;
      var was = pdfOn;
      showPdf(false);
      if (keep) { if (was && MT.pdf.has()) showPdf(true); return; } // ganti di latar: pertahankan nyala/mati dan posisi peta
      if (MT.pdf.has()) { showPdf(true); var b = MT.pdf.bounds(); if (b) map.fitBounds(b); }
    },
    reload: function () { if (map) loadDay(); }
  };

  MT.initLintasan = function () {
    MT.on('fix', onFix);
    MT.P.addListener('locfix', onLoc);
    MT.on('trips', function () { liveClear(); if (map) loadDay(); });
    MT.on('state', function () { if (!map) return; syncLive(); renderChips(); renderTrips(false); });
    $('bPdf').onclick = function () { ensureMap(); showPdf(!pdfOn); };
    $('bLoc').onclick = function () { startLocate(); };
    MT.tools.add({ id: 'play', o: 50, label: 'Putar ulang', icon: '<path d="M8 5v14l11-7z"/>', run: function () { ensureMap(); pbOpen(); } });
    MT.tools.add({ id: 'fit', o: 60, label: 'Lihat semua', icon: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>', run: function () { ensureMap(); fitAll(); } });
    $('bTool').onclick = toggleTools;
    $('toolSheet').onclick = function (e) {
      var b = e.target.closest && e.target.closest('.tt[data-t]');
      if (!b) return;
      var id = b.getAttribute('data-t'), d = MT.tools.defs.filter(function (x) { return x.id === id; })[0];
      closeTools();
      if (d && d.run) d.run();
    };
    $('chips').onclick = function (e) {
      if (e.target.closest && e.target.closest('#tripBtn')) { accOpen = !accOpen; renderChips(); return; }
      var b = e.target.closest && e.target.closest('.chip[data-id]');
      if (!b) return;
      var id = b.getAttribute('data-id');
      selId = String(selId) === id ? null : id;
      accOpen = false;
      pbClose(); renderChips(); renderTrips(true);
      if (!selId) fitAll();
    };
    $('pbPlay').onclick = function () { if (pb) pbPlayPause(!pb.playing); };
    $('pbX').onclick = pbClose;
    $('pbBar').onclick = function (e) {
      var m = e.target.getAttribute && e.target.getAttribute('data-m');
      if (m && pb) { pb.mult = +m; document.querySelectorAll('#pbBar [data-m]').forEach(function (b) { b.classList.toggle('sel', +b.getAttribute('data-m') === pb.mult); }); }
    };
    $('pbSl').oninput = function () { if (!pb) return; pb.drag = true; pb.pos = +this.value / 1000 * pb.total; pbRender(true); };
    $('pbSl').onchange = function () { if (pb) pb.drag = false; };
  };
})();
