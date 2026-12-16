/* My Trip - halaman Lintasan: peta satelit (bawaan) + peta PDF, trip hari ini, posisi langsung (segitiga biru),
 * Lokasi saya (tanpa merekam), Alat peta (Putar ulang, Lihat semua) */
(function () {
  'use strict';
  var MT = window.MT, $ = MT.$;
  var satL = null, pdfLim = null, pdfRelax = false, map = null, grp = null, liveGrp = null, pdfLayer = null, pdfOn = false;
  var meDot = null, meTri = null, bearing = 0, lastLL = null, follow = true;
  var trips = [], pts = {}, selId = null, fitted = false, pendingDay = null, pendingId = null;
  var liveId = null, livePrev = null, liveRun = null, liveColor = null, liveT = 0;
  var locating = false, locTimer = 0, pillT = 0;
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
  var CAL_SVG = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="margin-left:.375rem;vertical-align:-.2rem"><rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>';
  function setHdr() { var e = $('hdrDate'); if (e) e.innerHTML = hdrDate(MT.selDay) + CAL_SVG; }

  // ---------- peta ----------
  function ensureMap() {
    if (map) return;
    map = L.map('map', { zoomControl: false, attributionControl: true, maxZoom: 21, preferCanvas: true, zoomSnap: 0.5 }).setView([-2.5, 118], 5);
    if (map.attributionControl && map.attributionControl.setPosition) map.attributionControl.setPosition('bottomleft');
    satL = MT.satLayer().addTo(map);
    grp = L.layerGroup().addTo(map);
    liveGrp = L.layerGroup().addTo(map);
    map.on('dragstart', function () { follow = false; stopFly(); });
    map.on('moveend', function () { flying = false; map._mtFly = false; if (!pb) pdfBack(); });
    map.on('zoom', function () { ringSize(map.getZoom(), false); });
    map.on('zoomanim', function (e) { ringSize(e.zoom, true); });
    map.on('zoomend', function () { ringSize(map.getZoom(), false); pdfRefresh(); });
    map.on('zoom', function () { if (MT.ikuti) MT.ikuti.zoomChanged(); });
    map.on('resize', function () { pdfRefresh(); });
    map.getContainer().addEventListener('pointerdown', stopFly, true);
    map.on('click', function () { closeTools(); if (accOpen) { accOpen = false; renderChips(); } if (MT.titik && MT.titik.mapClick) MT.titik.mapClick(); });
    var pb0 = MT.pdf.bounds();
    if (pb0) map.fitBounds(pb0);
    if (MT.titik && MT.titik.mapReady) MT.titik.mapReady(map);
    if (MT.blok && MT.blok.attach) MT.blok.attach(map);
  }

  function triIcon(deg) {
    // dibungkus agar tetap terlihat tegak saat peta miring (--ur = putaran peta, --sy = kompensasi miring; tanpa miring = tak berubah)
    var tf = 'rotate(var(--ur,0deg)) scaleY(var(--sy,1)) rotate(calc(var(--ur,0deg) * -1)) rotate(' + Math.round(deg) + 'deg)';
    return L.divIcon({
      className: 'tri', iconSize: [56, 56], iconAnchor: [28, 28],
      html: '<svg width="56" height="56" viewBox="0 0 44 44" style="transform:' + tf + '"><path d="M22 3 L38 39 L22 30 L6 39 Z" fill="#1E66FF" stroke="#fff" stroke-width="3" stroke-linejoin="round"/></svg>'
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
    // area ketuk besar (44 px) di atas titik/segitiga, tidak terlihat
    if (!meHit) {
      meHit = L.marker(ll, { icon: L.divIcon({ className: 'mehit', iconSize: [44, 44], iconAnchor: [22, 22] }), keyboard: false, zIndexOffset: 1200 }).addTo(map);
      meHit.on('click', function (e) { if (L.DomEvent && L.DomEvent.stopPropagation) L.DomEvent.stopPropagation(e); dotTap(); });
    } else meHit.setLatLng(ll);
  }
  // ketuk titik lokasi: tampilkan akurasi 8 detik (ketuk lagi: sembunyikan). Layar tidak bergerak, GPS tidak dinyalakan
  function dotTap() {
    if (locating) return;
    if (accLab) { accHide(); return; }
    var a = curFix, b = MT.lastFix;
    var f = a && b ? (b.t > a.t ? b : a) : (a || b);
    if (!f || !isFinite(f.acc)) return;
    accShow(f); hideLater(REPEAT_LABEL);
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
    if (!h) h = '<span class="chip none">Belum ada trip' + (isToday() ? ' hari ini' : '') + '</span>';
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
  // ---- Lokasi saya (gaya Google Maps) ----
  // Ketuk scope: layar ditarik SEKALI ke perkiraan lokasi (zoom mengikuti akurasi). Selama mencari hanya titik dan label yang bergerak.
  var LOC_MAX = 30000, ACC_LABEL = 15, ACC_STOP = 5, GRACE = 3000, REPEAT_LABEL = 8000, FLY_MAX = 3;
  var flying = false, ringFix = null, meHit = null, accCircle = null, accLab = null, labText = '', labT = 0, curFix = null, searchFix = null, gpsSeen = false, pullFirst = false, graceT = 0, labelMode = 'live', labelOff = false;

  function zoomForAcc(acc, lat) {
    var W = map.getSize().x || 390, mpp = 2 * Math.max(acc, 3) / (0.3 * W); // lingkaran akurasi = ±30% lebar layar
    var z = Math.log(156543.03392 * Math.cos(lat * Math.PI / 180) / mpp) / Math.LN2;
    return Math.max(12, Math.min(19, Math.round(z * 2) / 2));
  }
  function pullTo(f) {
    if (!map || !f) return;
    var ll = [f.lat, f.lng], z = zoomForAcc(f.acc, f.lat), c = map.getCenter(), d = distM([c.lat, c.lng], ll), dz = Math.abs(z - map.getZoom());
    if (pdfLim && !pdfLim.contains(ll)) pdfFree('Anda di luar peta PDF');
    flying = true; map._mtFly = true;
    if (typeof map.flyTo !== 'function' || (d < 30 && dz < 1)) { map.setView(ll, z, { animate: true, duration: 0.8 }); return; } // sangat dekat: zoom halus saja
    // terbang: menjauh, meluncur, lalu mendekat. Lama menyesuaikan jarak (1 - 3 detik)
    var dur = Math.min(FLY_MAX, Math.max(1, 0.9 + Math.log(1 + d / 100) / Math.LN10 * 0.8 + dz * 0.1));
    map.flyTo(ll, z, { animate: true, duration: dur, easeLinearity: 0.25 });
  }
  function stopFly() { if (flying && map) { flying = false; map._mtFly = false; try { map.stop(); } catch (e) {} } }
  function accShow(f) {
    if (!map || !f) return;
    var ll = [f.lat, f.lng], txt = '±' + Math.round(f.acc) + ' m';
    // lingkaran akurasi = elemen DOM yang ukurannya dihitung ulang tiap frame zoom (ikut animasi zoom/terbang)
    ringFix = { acc: f.acc, lat: f.lat };
    if (!accCircle) accCircle = L.marker(ll, { icon: L.divIcon({ className: 'accring-w', iconSize: [0, 0], html: '<div class="accring"></div>' }), interactive: false, keyboard: false, zIndexOffset: -200 }).addTo(map);
    else accCircle.setLatLng(ll);
    ringSize(map.getZoom(), false);
    if (!accLab) accLab = L.marker(ll, { icon: labIcon(txt), interactive: false, keyboard: false, zIndexOffset: 1100 }).addTo(map);
    else { accLab.setLatLng(ll); }
    if (txt !== labText) { accLab.setIcon(labIcon(txt)); }
    labText = txt;
  }
  function ringSize(zoom, anim) {
    if (!accCircle || !ringFix || !accCircle.getElement) return;
    var el = accCircle.getElement(), r = el && el.firstChild;
    if (!r) return;
    var mpp = 156543.03392 * Math.cos(ringFix.lat * Math.PI / 180) / Math.pow(2, zoom), d = Math.max(6, Math.min(6000, 2 * ringFix.acc / mpp));
    r.classList.toggle('anim', !!anim);
    r.style.width = r.style.height = d + 'px';
  }
  function labIcon(t) { return L.divIcon({ className: 'acclab', iconSize: [84, 26], iconAnchor: [42, 40], html: '<span>' + t + '</span>' }); }
  function accHide() {
    clearTimeout(labT); clearTimeout(graceT);
    if (accCircle && map) { map.removeLayer(accCircle); accCircle = null; }
    if (accLab && map) { map.removeLayer(accLab); accLab = null; }
    labText = '';
  }
  function hideLater(ms) { clearTimeout(labT); labT = setTimeout(accHide, ms); }

  function stopLocate(why) {
    clearTimeout(locTimer);
    var was = locating;
    locating = false;
    if (was) MT.P.locateStop().catch(function () {});
    if (!was) { if (why === 'hide') { $('accPill').style.display = 'none'; accHide(); } return; }
    if (why === 'timeout') {
      if (curFix) pill('Akurasi terbaik ±' + Math.round(curFix.acc) + ' m. Ketuk scope untuk mencari lagi.', 5000);
      else pill('GPS belum dapat sinyal. Coba di tempat terbuka.', 5000);
      hideLater(GRACE);
    } else if (why === 'ok') { $('accPill').style.display = 'none'; hideLater(GRACE); }
    else { $('accPill').style.display = 'none'; accHide(); }
  }
  function onFix(f) {
    if (!map) return;
    var ll = [f.lat, f.lng], tri = MT.S.session;
    updateMe(ll, tri);
    if (isToday() && MT.S.session && MT.S.state === 'rec' && MT.S.segId) {
      if (liveId !== MT.S.segId) syncLive();
      addLivePt({ t: f.t, lat: f.lat, lng: f.lng, v: f.v });
    }
    if (tri && !pb && MT.tab === 'map') {
      if (MT.ikuti) MT.ikuti.fix(f, ll); // mode ikut saat merekam (ikuti.js)
      else if (follow) map.panTo(ll, { animate: true });
    }
    if (accLab && !locating) accShow(f); // label hasil ketuk titik ikut bergerak selagi tampil
  }
  function onLoc(f) {
    if (!locating || !map || !f || !isFinite(f.acc)) return;
    var gps = !f.p || f.p === 'gps';
    // fix jaringan hanya dipakai selagi belum ada fix GPS, dan hanya bila lebih baik
    if (!gps && (gpsSeen || (searchFix && f.acc >= searchFix.acc))) return;
    if (gps) gpsSeen = true;
    curFix = searchFix = f;
    $('accPill').style.display = 'none';
    if (!MT.S.session) updateMe([f.lat, f.lng], false);
    if (labelMode === 'live' ? !labelOff : !!accLab) accShow(f); // 'timed': label hanya diperbarui selagi masih tampil
    if (pullFirst) { pullFirst = false; pullTo(f); }
    if (labelMode === 'live' && !labelOff) {
      if (f.acc < ACC_LABEL) { if (!graceT) graceT = setTimeout(function () { graceT = 0; labelOff = true; accHide(); }, GRACE); }
      else { clearTimeout(graceT); graceT = 0; }
    }
    if (gps && f.acc <= ACC_STOP) stopLocate('ok');
  }
  function startLocate() {
    ensureMap();
    if (locating) return; // pencarian masih berjalan: abaikan
    MT.P.ensurePermissions().then(function (r) {
      if (!r || !r.granted) { MT.toast('Izin lokasi diperlukan', 4000); return; }
      if (locating) return;
      if (recording()) follow = true;
      var known = curFix || (MT.lastFix && MT.S.session ? MT.lastFix : null);
      locating = true; gpsSeen = false; pullFirst = false; searchFix = null; labelOff = false;
      clearTimeout(graceT); graceT = 0; clearTimeout(labT);
      labelMode = curFix ? 'timed' : 'live';
      clearTimeout(locTimer); locTimer = setTimeout(function () { stopLocate('timeout'); }, LOC_MAX);
      if (known) {
        curFix = known; pullTo(known); accShow(known);
        if (labelMode === 'timed') hideLater(REPEAT_LABEL);
        else if (known.acc < ACC_LABEL) { graceT = setTimeout(function () { graceT = 0; labelOff = true; accHide(); }, GRACE); }
      } else { pill('Mencari GPS…'); pullFirst = true; }
      return MT.P.locateStart({ net: true }).then(function (g) {
        if (g && g.gps === false) { stopLocate('hide'); pill('GPS ponsel mati. Nyalakan lokasi (GPS).', 5000); return; }
        if (g && g.last && locating && !curFix) onLoc(g.last);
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
    // mode Peta: satelit ditutup dan layar dibatasi seluas peta PDF + 20% tiap sisi
    if (satL) { if (pdfOn) { if (map.hasLayer(satL)) map.removeLayer(satL); } else if (!map.hasLayer(satL)) satL.addTo(map); }
    $('map').classList.toggle('pdfmode', pdfOn);
    if (pdfOn) pdfLayer = MT.pdf.layer().addTo(map);
    pdfLimit(pdfOn);
    $('bPdf').classList.toggle('on', pdfOn);
    $('bPdf').setAttribute('aria-pressed', pdfOn ? 'true' : 'false');
    if (MT.ikuti) MT.ikuti.refresh();
  }

  // Batas geser peta PDF: isi peta (blok terluar; cadangan tepi PDF) boleh lepas dari tepi layar paling banyak 20% ukuran layar,
  // di zoom berapa pun. Batas dihitung ulang tiap zoom/ukuran layar berubah.
  var pdfC = null;
  function pdfContent() {
    var e = MT.blok && MT.blok.extent && MT.blok.extent();
    if (e) return L.latLngBounds(e[0], e[1]);
    return MT.pdf.bounds();
  }
  function pdfMinZoom() { return map.getBoundsZoom(pdfC.pad(1 / 3)); } // isi peta = 60% sisi layar yang paling sempit
  function pdfPad() {
    var sz = map.getSize(), nw = map.containerPointToLatLng([0, 0]), se = map.containerPointToLatLng([sz.x, sz.y]);
    var dw = Math.abs(se.lng - nw.lng) * 0.2, dh = Math.abs(nw.lat - se.lat) * 0.2;
    return L.latLngBounds([pdfC.getSouth() - dh, pdfC.getWest() - dw], [pdfC.getNorth() + dh, pdfC.getEast() + dw]);
  }
  function pdfLock() { map.options.maxBoundsViscosity = 1; map.setMinZoom(pdfMinZoom()); pdfLim = pdfPad(); map.setMaxBounds(pdfLim); }
  function pdfRefresh() {
    if (!map || !pdfOn || !pdfC || pdfRelax) return;
    try { map.setMinZoom(pdfMinZoom()); pdfLim = pdfPad(); map.setMaxBounds(pdfLim); } catch (e) {}
  }
  function pdfLimit(on) {
    var b = on && pdfContent();
    pdfRelax = false;
    if (!b) { pdfC = null; pdfLim = null; map.setMaxBounds(null); map.setMinZoom(0); return; }
    pdfC = b;
    pdfLock();
  }
  // masuk mode Peta: tampilan dipertahankan bila masih di dalam area PDF; hanya bila di luar, pindah ke seluruh peta
  function pdfEntry() {
    var C = pdfContent(), P = MT.pdf.bounds();
    if (!C || !P) return null;
    var mz = map.getBoundsZoom(C.pad(1 / 3)), z = Math.max(map.getZoom(), mz), c = map.getCenter();
    if (P.contains(c)) return { ll: c, z: z };
    if (lastLL && P.contains(L.latLng(lastLL[0], lastLL[1]))) return { ll: L.latLng(lastLL[0], lastLL[1]), z: z };
    return { fit: C };
  }
  function pdfFree(msg) { // batas dilonggarkan sementara (Lokasi saya atau Putar ulang di luar peta PDF)
    if (!pdfLim || pdfRelax) return;
    pdfRelax = true; map.setMaxBounds(null); map.setMinZoom(0);
    if (msg) MT.toast(msg, 3500);
  }
  function pdfBack() { // batas dipasang lagi begitu tampilan kembali di dalam area PDF
    if (!pdfLim || !pdfRelax) return;
    if (pdfLim.contains(map.getCenter()) && map.getZoom() >= pdfMinZoom()) { pdfRelax = false; pdfLock(); }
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
    s.kmh = (a.v + (b.v - a.v) * k) * 3.6; // untuk suara mesin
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
  MT.pbNow = function () { return pb ? { on: true, playing: !!pb.playing, kmh: pb.kmh || 0, mult: pb.mult || 1 } : { on: false }; };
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
    pbClose(); closeTools(); pdfFree(); // putar ulang boleh keluar dari batas peta PDF
    var dur = l.map(function (t) { var p = pts[t.id]; return Math.max(1000, p[p.length - 1].t - p[0].t); }), tot = 0;
    dur.forEach(function (d) { tot += d; });
    pb = { seq: l, pts: l.map(function (t) { return pts[t.id]; }), dur: dur, total: tot, pos: 0, mult: 10, playing: false, raf: 0, last: 0, deg: 0, mk: null, trail: null, drag: false };
    $('pbBar').classList.add('on'); $('v-map').classList.add('pb');
    document.querySelectorAll('#pbBar [data-m]').forEach(function (b) { b.classList.toggle('sel', +b.getAttribute('data-m') === pb.mult); });
    pbRender(true); pbPlayPause(true);
  }

  // ---------- kalender (pintasan tanggal) ----------
  var calM = null, calTrips = {}, calOpen = false;
  var CAL_HARI = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'], CAL_COL = { 1: '#2E7DD7', 2: '#12A08A', 3: '#5AA32A', 4: '#C97A0A', 5: '#D8542F', 6: '#C2306B', 0: '#7B4CC2' };
  function calKey(y, m, d) { return y + '-' + MT.p2(m + 1) + '-' + MT.p2(d); }
  function calTypes(key) {
    var t = { y: 0, b: 0, r: 0 };
    ((MT.marks && MT.marks.ofDay(key)) || []).forEach(function (m) { if (m.flag) t.r = 1; else if (m.own) t.y = 1; else if (m.src === 'peta') t.b = 1; else t.r = 1; });
    return t;
  }
  function calRender() {
    var box = $('calBox'); if (!box) return;
    var y = calM.y, m = calM.m, first = new Date(y, m, 1), lead = (first.getDay() + 6) % 7, n = new Date(y, m + 1, 0).getDate(), tk = today();
    var h = '<div class="calh"><button data-c="prev" aria-label="Bulan sebelumnya">‹</button><b>' + MT.BULAN[m] + ' ' + y + '</b><button class="cto" data-c="today">Hari ini</button><button data-c="next" aria-label="Bulan berikutnya">›</button></div><div class="calg">';
    CAL_HARI.forEach(function (d) { h += '<i class="cw">' + d + '</i>'; });
    for (var i = 0; i < lead; i++) h += '<span></span>';
    for (var d = 1; d <= n; d++) {
      var k = calKey(y, m, d), wd = new Date(y, m, d).getDay(), fut = k > tk, tr = !!calTrips[k] || (k === tk && recording()), ty = calTypes(k);
      var sq = (ty.y ? '<i class="y"></i>' : '') + (ty.b ? '<i class="b"></i>' : '') + (ty.r ? '<i class="r"></i>' : '');
      h += '<button class="cd' + (tr ? ' tr' : '') + (k === MT.selDay ? ' sel' : '') + (k === tk ? ' td' : '') + '" data-k="' + k + '"' + (fut ? ' disabled' : '') + (tr ? ' style="--c:' + CAL_COL[wd] + '"' : '') + '><u>' + sq + '</u><span>' + d + '</span></button>';
    }
    box.innerHTML = h + '</div>';
  }
  function calShow() {
    var a = MT.selDay.split('-'); calM = { y: +a[0], m: +a[1] - 1 };
    calOpen = true; $('calSheet').classList.add('on'); closeTools();
    calRender();
    MT.P.listTrips().then(function (r) { calTrips = {}; (r.trips || []).forEach(function (t) { calTrips[MT.dayKey(t.t0)] = 1; }); if (calOpen) calRender(); }).catch(function () {});
  }
  function calHide() { calOpen = false; var e = $('calSheet'); if (e) e.classList.remove('on'); }
  function pickDay(k) {
    calHide();
    if (k === MT.selDay) return;
    MT.selDay = k; selId = null; fitted = false; setHdr();
    if (MT.titik) MT.titik.onShow();
    loadDay().then(function () {
      var mk = (MT.marks && MT.marks.ofDay(k)) || [];
      if (!trips.length && !mk.length) { MT.toast('Tidak ada data hari ini', 2000); return; }
      if (!trips.length && mk.length && map) {
        var b = L.latLngBounds(mk.map(function (m) { return [m.lat, m.lng]; }));
        map.fitBounds(b, { padding: [60, 60], maxZoom: 18 });
      }
    });
  }
  function initCal() {
    $('hdrDate').onclick = function () { if (MT.tab === 'map') calShow(); };
    $('calSheet').onclick = function (e) {
      if (e.target === $('calSheet')) { calHide(); return; }
      var b = e.target.closest && e.target.closest('button'); if (!b || b.disabled) return;
      var c = b.getAttribute('data-c'), k = b.getAttribute('data-k');
      if (k) { pickDay(k); return; }
      if (c === 'prev') { calM.m--; if (calM.m < 0) { calM.m = 11; calM.y--; } calRender(); }
      else if (c === 'next') { calM.m++; if (calM.m > 11) { calM.m = 0; calM.y++; } calRender(); }
      else if (c === 'today') { var a = today().split('-'); calM = { y: +a[0], m: +a[1] - 1 }; calRender(); pickDay(today()); }
    };
  }

  MT.lintasan = {
    show: function () {
      ensureMap();
      if (pendingDay) { MT.selDay = pendingDay; selId = pendingId; pendingDay = null; pendingId = null; fitted = false; }
      else if (MT.selDay !== today()) { MT.selDay = today(); selId = null; fitted = false; }
      setHdr();
      setTimeout(function () { if (!map) return; map.invalidateSize(); if (MT.titik) MT.titik.onShow(); loadDay(); syncLive(); if (MT.ikuti) MT.ikuti.shown(); if (MT.lastFix && MT.S.session) updateMe([MT.lastFix.lat, MT.lastFix.lng], true); }, 30);
    },
    hide: function () { calHide(); stopLocate('hide'); closeTools(); accOpen = false; if (pb && pb.playing) pbPlayPause(false); },
    focus: function (key, id) { pendingDay = key; pendingId = id || null; },
    closeTools: closeTools,
    peek: function () { return map; },
    isPdf: function () { return pdfOn; },
    bearing: function () { return bearing; },
    recStart: function () { closeTools(); stopLocate('hide'); if (pdfOn) showPdf(false); },
    map: function () { ensureMap(); return map; },
    pill: pill,
    backClose: function () {
      if (calOpen) { calHide(); return true; }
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
      if (MT.pdf.has()) { showPdf(true); var b = pdfC || MT.pdf.bounds(); if (b) map.fitBounds(b); }
    },
    reload: function () { if (map) loadDay(); }
  };

  MT.initLintasan = function () {
    initCal();
    MT.on('fix', onFix);
    MT.P.addListener('locfix', onLoc);
    MT.on('trips', function () { liveClear(); if (map) loadDay(); });
    MT.on('state', function () { if (!map) return; syncLive(); renderChips(); renderTrips(false); });
    $('bPdf').onclick = function () {
      ensureMap();
      var e = !pdfOn && MT.pdf.has() ? pdfEntry() : null;
      showPdf(!pdfOn);
      if (!pdfOn) return;
      if (e && e.ll) map.setView(e.ll, e.z, { animate: false });
      else if (e && e.fit) map.fitBounds(e.fit);
      else { var pb1 = MT.pdf.bounds(); if (pb1) map.fitBounds(pb1); }
    };
    if (MT.blok && MT.blok.onChange) MT.blok.onChange(function () { if (map && pdfOn && !pdfRelax) { pdfLimit(true); } });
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
