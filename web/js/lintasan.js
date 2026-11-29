/* My Trip - layar Lintasan: peta Leaflet (satelit bawaan), lintasan hari terpilih, tombol peta PDF */
(function () {
  'use strict';
  var MT = window.MT, $ = MT.$, map = null, grp = null, liveLine = null, me = null, pdfLayer = null, pdfOn = false, livePts = [], liveSeg = null, fitted = false, focusId = null;

  MT.selDay = MT.dayKey(Date.now());

  function chip(t) { $('mapChip').textContent = t; }

  function drawPts(pts, g) {
    if (pts.length < 2) return;
    var run = [[pts[0].lat, pts[0].lng]], col = MT.zoneColor(pts[1].v * 3.6), i;
    for (i = 1; i < pts.length; i++) {
      var c = MT.zoneColor(pts[i].v * 3.6), ll = [pts[i].lat, pts[i].lng];
      run.push(ll);
      if (c !== col) { L.polyline(run, { color: col, weight: 5, opacity: .95, lineCap: 'round', interactive: false }).addTo(g); run = [ll]; col = c; }
    }
    if (run.length > 1) L.polyline(run, { color: col, weight: 5, opacity: .95, lineCap: 'round', interactive: false }).addTo(g);
  }

  function ensureMap() {
    if (map) return;
    map = L.map('map', { zoomControl: false, attributionControl: true, maxZoom: 21, preferCanvas: true, zoomSnap: 0.5 }).setView([-2.5, 118], 5);
    MT.satLayer().addTo(map);
    grp = L.layerGroup().addTo(map);
    var pb = MT.pdf.bounds();
    if (pb) map.fitBounds(pb);
  }

  function loadDay() {
    if (!map) return;
    var key = MT.selDay;
    return MT.tripsOfDay(key).then(function (trips) {
      return Promise.all(trips.map(function (t) { return MT.P.getPoints({ id: t.id }).then(function (r) { return MT.parseCsv(r.csv); }); })).then(function (all) {
        grp.clearLayers();
        var b = null, d = 0, foc = null;
        all.forEach(function (pts, i) {
          drawPts(pts, grp); d += trips[i].dist || 0;
          pts.forEach(function (p) { if (!b) b = L.latLngBounds([p.lat, p.lng], [p.lat, p.lng]); else b.extend([p.lat, p.lng]); });
          if (focusId && String(trips[i].id) === String(focusId) && pts.length) foc = L.latLngBounds(pts.map(function (p) { return [p.lat, p.lng]; }));
          if (pts.length) {
            L.circleMarker([pts[0].lat, pts[0].lng], { radius: 6, color: '#fff', weight: 2, fillColor: '#3FD07A', fillOpacity: 1, interactive: false }).addTo(grp);
            L.circleMarker([pts[pts.length - 1].lat, pts[pts.length - 1].lng], { radius: 6, color: '#fff', weight: 2, fillColor: '#FF5B50', fillOpacity: 1, interactive: false }).addTo(grp);
          }
        });
        MT.mapBounds = b;
        chip(MT.dayLabel(key) + ' · ' + trips.length + ' potongan · ' + MT.km(d) + ' km');
        if (foc) { map.fitBounds(foc, { padding: [40, 40], maxZoom: 19 }); focusId = null; fitted = true; }
        else if (!fitted && b) { map.fitBounds(b, { padding: [40, 40], maxZoom: 18 }); fitted = true; }
      });
    });
  }

  function liveReset() {
    livePts = []; if (liveLine) { liveLine.setLatLngs([]); }
  }
  function onFix(f) {
    if (!map) return;
    var ll = [f.lat, f.lng];
    if (!me) me = L.circleMarker(ll, { radius: 8, color: '#fff', weight: 3, fillColor: '#00D4FF', fillOpacity: 1, interactive: false }).addTo(map);
    else me.setLatLng(ll);
    if (!liveLine) liveLine = L.polyline([], { color: '#00D4FF', weight: 4, opacity: .9, interactive: false }).addTo(map);
    if (MT.S.session && MT.S.state === 'rec' && MT.S.segId) {
      if (liveSeg !== MT.S.segId) { liveReset(); liveSeg = MT.S.segId; }
      liveLine.addLatLng(ll);
    }
  }

  function showPdf(on) {
    if (!map) return;
    if (on && !MT.pdf.has()) { MT.toast('Belum ada peta PDF. Impor lewat Riwayat (tekan lama di kanan judul).', 4000); return; }
    if (pdfLayer) { map.removeLayer(pdfLayer); pdfLayer = null; }
    pdfOn = on && MT.pdf.has();
    if (pdfOn) { pdfLayer = MT.pdf.layer().addTo(map); }
    $('bPdf').classList.toggle('on', pdfOn);
  }

  MT.lintasan = {
    show: function () {
      ensureMap();
      setTimeout(function () { map.invalidateSize(); loadDay(); }, 30);
    },
    focus: function (key, id) { MT.selDay = key; focusId = id || null; fitted = false; },
    pdfChanged: function () { if (!map) return; var was = pdfOn; showPdf(false); if (MT.pdf.has()) { showPdf(true); var b = MT.pdf.bounds(); if (b) map.fitBounds(b); } else if (was) showPdf(false); },
    reload: function () { if (map) loadDay(); }
  };

  MT.initLintasan = function () {
    MT.on('fix', onFix);
    MT.on('trips', function () { liveReset(); if (map) loadDay(); });
    $('bPdf').onclick = function () { ensureMap(); showPdf(!pdfOn); };
    $('bLoc').onclick = function () {
      ensureMap();
      var f = MT.lastFix;
      if (!f) { MT.toast(MT.S.session ? 'Menunggu sinyal GPS…' : 'Posisi belum diketahui. Mulai merekam untuk melihat posisi.'); return; }
      map.setView([f.lat, f.lng], Math.max(map.getZoom(), 17));
    };
    $('bFit').onclick = function () {
      ensureMap();
      var b = MT.mapBounds || (pdfOn ? MT.pdf.bounds() : null);
      if (b) map.fitBounds(b, { padding: [40, 40], maxZoom: 18 }); else MT.toast('Belum ada lintasan pada hari ini');
    };
  };
})();
