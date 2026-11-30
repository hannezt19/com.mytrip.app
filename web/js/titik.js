/* My Trip - titik tanda: simpan, kamera, bagikan lewat WhatsApp, cari, buka berkas titik dari luar */
(function () {
  'use strict';
  var MT = window.MT, $ = MT.$, p2 = MT.p2, KEY = 'mt_marks', KDEL = 'mt_marks_del', KGAR = 'mt_marks_gar';
  var list = [], del = [], gar = [];
  var map = null, grp = null;
  var tandai = false, scope = 'day', selId = null, panel = 'none', query = '', view = [];
  var fixer = null, camPending = false, camTimer = 0, camBusy = false;

  // ---------- penyimpanan ----------
  function loadJ(k) { try { var v = JSON.parse(MT.ls.get(k) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; } }
  function saveAll() {
    var ok = MT.ls.set(KEY, JSON.stringify(list));
    MT.ls.set(KDEL, JSON.stringify(del)); MT.ls.set(KGAR, JSON.stringify(gar));
    if (!ok) MT.toast('Penyimpanan ponsel penuh, titik mungkin tidak tersimpan', 4500);
  }
  list = loadJ(KEY); del = loadJ(KDEL); gar = loadJ(KGAR);

  MT.marks = {
    all: function () { return list; },
    ofDay: function (key, ownOnly) { return list.filter(function (m) { return MT.dayKey(m.t) === key && (!ownOnly || m.own); }).sort(function (a, b) { return a.t - b.t; }); },
    delOfDay: function (key) { return del.filter(function (m) { return m.own && MT.dayKey(m.t) === key; }); }
  };

  function lab(m) { var w = String(m.depan || '').trim().split(/\s+/)[0] || '-'; return w.slice(0, 8); }
  function dt(t) { var d = new Date(t); return p2(d.getDate()) + '/' + p2(d.getMonth() + 1) + '/' + String(d.getFullYear()).slice(2) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes()); }
  function xml(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]; }); }
  function today() { return MT.dayKey(Date.now()); }

  // ---------- KML satu titik ----------
  function fileBase(m) {
    var w = String(m.depan || '').trim().split(/\s+/)[0].replace(/[^A-Za-z]/g, '') || 'Titik', d = new Date(m.t);
    return w + '-' + p2(d.getHours()) + p2(d.getMinutes()) + '-' + p2(d.getDate()) + p2(d.getMonth() + 1) + String(d.getFullYear()).slice(2);
  }
  MT.markPlacemark = function (m) {
    var ed = [['app', 'My Trip'], ['jenis', 'titik'], ['id', m.id], ['t', m.t], ['nama_depan', m.depan], ['nama_belakang', m.belakang], ['nip', m.nip], ['seri_ponsel', m.model], ['akurasi_m', m.acc]]
      .map(function (x) { return '<Data name="' + x[0] + '"><value>' + xml(x[1]) + '</value></Data>'; }).join('');
    return '<Placemark><name>' + xml(lab(m)) + '</name><description>' + xml((m.depan + (m.belakang ? ' ' + m.belakang : '')) + ' · NIP ' + m.nip + ' · ±' + m.acc + ' m · ' + dt(m.t)) + '</description>' +
      '<TimeStamp><when>' + new Date(m.t).toISOString() + '</when></TimeStamp><ExtendedData>' + ed + '</ExtendedData>' +
      '<Point><coordinates>' + m.lng.toFixed(6) + ',' + m.lat.toFixed(6) + ',0</coordinates></Point></Placemark>';
  };
  function pointKml(m) {
    return '<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>' + xml(fileBase(m)) + '</name>' + MT.markPlacemark(m) + '</Document></kml>\n';
  }
  function parseKml(text) {
    var out = [];
    try {
      var doc = new DOMParser().parseFromString(text, 'application/xml');
      if (doc.getElementsByTagName('parsererror').length) return out;
      var pms = doc.getElementsByTagName('Placemark'), i, j;
      for (i = 0; i < pms.length; i++) {
        var pm = pms[i], pt = pm.getElementsByTagName('Point')[0];
        if (!pt) continue;
        var data = {}, ds = pm.getElementsByTagName('Data');
        for (j = 0; j < ds.length; j++) { var v = ds[j].getElementsByTagName('value')[0]; data[ds[j].getAttribute('name')] = v ? v.textContent : ''; }
        if (data.jenis !== 'titik' || !data.id || !data.nip) continue;
        var ce = pt.getElementsByTagName('coordinates')[0], c = ce ? ce.textContent.trim().split(',') : [], lng = +c[0], lat = +c[1];
        if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
        out.push({ id: String(data.id), t: +data.t || Date.now(), lat: lat, lng: lng, acc: Math.round(+data.akurasi_m || 0), own: false, depan: String(data.nama_depan || '').slice(0, 20), belakang: String(data.nama_belakang || '').slice(0, 20), nip: String(data.nip).slice(0, 6), model: String(data.seri_ponsel || '').slice(0, 30), status: 'diterima', photo: null });
      }
    } catch (e) {}
    return out;
  }

  // ---------- GPS untuk titik ----------
  function fixPush(f) { if (fixer && f && isFinite(f.acc) && (!fixer.best || f.acc < fixer.best.acc)) fixer.best = f; }
  function fixStart() {
    fixer = { best: null };
    MT.P.locateStart().then(function (g) { if (g && g.gps === false) MT.lintasan.pill('GPS ponsel mati. Nyalakan lokasi (GPS).', 5000); }).catch(function () {});
  }
  function fixStop() { fixer = null; MT.P.locateStop().catch(function () {}); }
  function fixWait(ms, good) {
    return new Promise(function (res) {
      var t0 = Date.now();
      (function poll() {
        var b = fixer && fixer.best, el = Date.now() - t0;
        if (b && (b.acc <= good || el >= ms)) return res(b);
        if (el >= ms + 1500) return res(fixer ? fixer.best : null);
        setTimeout(poll, 250);
      })();
    });
  }

  // ---------- buat titik ----------
  function newMark(fix, status) {
    var pf = MT.profile || {}, t = Date.now();
    return { id: t + '-' + pf.nip, t: t, lat: fix.lat, lng: fix.lng, acc: Math.round(fix.acc), own: true, depan: pf.depan || pf.nama || '', belakang: pf.belakang || '', nip: pf.nip || '', model: pf.model || '', status: status, photo: null };
  }
  function addMark(m) { list.push(m); saveAll(); }

  function plain() {
    if (camBusy) return;
    camBusy = true;
    MT.lintasan.map();
    MT.P.ensurePermissions().then(function (r) {
      if (!r || !r.granted) throw new Error('Izin lokasi diperlukan');
      fixStart(); MT.lintasan.pill('Mencari GPS…');
      return fixWait(6000, 20);
    }).then(function (best) {
      fixStop(); camBusy = false;
      if (!best) { MT.lintasan.pill('GPS belum dapat sinyal. Coba di tempat terbuka.', 4500); return; }
      var m = newMark(best, 'lokal'); addMark(m);
      MT.lintasan.pill('Titik dibuat · akurasi ±' + m.acc + ' m', 3500);
      scopeFor(m); select(m.id, true);
    }).catch(function (e) { fixStop(); camBusy = false; MT.toast(e && e.message || 'Gagal membuat titik', 4000); });
  }

  // ---------- kamera ----------
  function camCancel() { camPending = false; clearTimeout(camTimer); fixStop(); camBusy = false; }
  function camTap() {
    if (camBusy) return;
    camBusy = true;
    MT.lintasan.map();
    MT.P.ensurePermissions().then(function (r) {
      if (!r || !r.granted) throw new Error('Izin lokasi diperlukan');
      fixStart(); MT.lintasan.pill('Mencari GPS…');
      return fixWait(6000, 20);
    }).then(function (best) {
      if (!best) { fixStop(); camBusy = false; MT.lintasan.pill('GPS belum dapat sinyal. Coba di tempat terbuka.', 4500); return; }
      MT.lintasan.pill('Akurasi ±' + Math.round(best.acc) + ' m', 3000);
      function go() {
        camPending = true; camBusy = false; clearTimeout(camTimer); camTimer = setTimeout(camCancel, 180000);
        if (MT.native && fsPlugin()) { // kamera langsung dari sisi native
          MT.P.takePhoto().then(function (r) { return photoFromPath(r.path); }).catch(function (e) {
            var msg = e && e.message || String(e);
            camCancel();
            if (!/batal|cancel/i.test(msg)) MT.toast('Kamera gagal: ' + msg, 5000);
          });
        } else { $('camIn').value = ''; $('camIn').click(); } // browser (uji)
      }
      if (best.acc > 50) MT.confirm('GPS lemah', 'Akurasi sekitar ±' + Math.round(best.acc) + ' m, lokasi titik kurang tepat.\n\nTetap lanjut memotret?', 'Lanjut', go, false, camCancel);
      else go();
    }).catch(function (e) { fixStop(); camBusy = false; MT.toast(e && e.message || 'Gagal membuka kamera', 4000); });
  }
  // watermark kiri bawah: "mytrip v<versi> | NIP <nip>" dengan font khas yang dikemas di aplikasi
  function watermark(cv) {
    var ctx = cv.getContext('2d'), longSide = Math.max(cv.width, cv.height), fs = Math.max(18, Math.round(longSide * 0.03)), pad = Math.round(fs * 0.6);
    var nip = (MT.profile && MT.profile.nip) || '', text = 'mytrip v' + MT.version + (nip ? ' | NIP ' + nip : '');
    ctx.save();
    ctx.font = '700 ' + fs + 'px MTWM, "Courier New", monospace'; ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
    ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(3, fs * 0.2);
    ctx.strokeStyle = 'rgba(0,0,0,.85)'; ctx.fillStyle = 'rgba(255,255,255,.93)';
    ctx.strokeText(text, pad, cv.height - pad); ctx.fillText(text, pad, cv.height - pad);
    ctx.restore();
  }
  function wmReady() {
    try { if (document.fonts && document.fonts.load) return document.fonts.load('700 40px MTWM', 'mytrip v0123456789 NIP|').catch(function () {}); } catch (e) {}
    return Promise.resolve();
  }
  // foto diperkecil (sisi terpanjang 1280 px, JPEG 70%) supaya cepat diproses dan dikirim
  function shrink(file) {
    return Promise.all([createImageBitmap(file), wmReady()]).then(function (r) {
      var bm = r[0], s = Math.min(1, 1280 / Math.max(bm.width, bm.height)), cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.round(bm.width * s)); cv.height = Math.max(1, Math.round(bm.height * s));
      cv.getContext('2d').drawImage(bm, 0, 0, cv.width, cv.height); bm.close();
      watermark(cv);
      return new Promise(function (res, rej) { cv.toBlob(function (b) { b ? res(b) : rej(new Error('Foto gagal diproses')); }, 'image/jpeg', 0.7); });
    });
  }
  MT.__shrink = shrink; // dipakai pengujian
  function b64(blob) { return new Promise(function (res) { var r = new FileReader(); r.onload = function () { res(String(r.result).split(',')[1]); }; r.readAsDataURL(blob); }); }
  function fsPlugin() { var P = window.Capacitor && window.Capacitor.Plugins; return MT.native && P && P.Filesystem && P.Share ? P : null; }

  function photoFromPath(path) {
    var P = fsPlugin();
    return P.Filesystem.readFile({ path: path, directory: 'CACHE' }).then(function (r) {
      P.Filesystem.deleteFile({ path: path, directory: 'CACHE' }).catch(function () {});
      return fetch('data:image/jpeg;base64,' + r.data).then(function (x) { return x.blob(); });
    }).then(function (blob) { onPhoto(blob); });
  }
  function onPhoto(file) {
    camPending = false; clearTimeout(camTimer);
    var best = fixer && fixer.best; fixStop(); camBusy = false;
    if (!file) return;
    if (!best) { MT.toast('Lokasi belum didapat, foto dibatalkan', 4000); return; }
    MT.busy(true, 'Memproses foto', '', 0.4);
    var m = newMark(best, 'belum');
    shrink(file).then(function (blob) {
      var P = fsPlugin();
      if (!P) return null;
      return b64(blob).then(function (d) {
        var path = 'MyTrip/' + fileBase(m) + '.jpg';
        return P.Filesystem.writeFile({ path: path, data: d, directory: 'CACHE', recursive: true }).then(function () { m.photo = path; });
      });
    }).then(function () {
      MT.busy(false);
      addMark(m); scopeFor(m); render();
      doShare(m, true);
    }).catch(function (e) { MT.busy(false); MT.toast('Foto gagal diproses: ' + (e && e.message || e), 4500); });
  }

  // ---------- bagikan ----------
  function gcAdd(path) { if (path) { gar.push({ p: path, t: Date.now() }); saveAll(); } }
  function sweep() {
    var P = fsPlugin(); if (!P || !gar.length) return;
    var keep = [], now = Date.now();
    gar.forEach(function (g) {
      if (now - g.t < 5 * 60000) { keep.push(g); return; }
      P.Filesystem.deleteFile({ path: g.p, directory: 'CACHE' }).catch(function () {});
    });
    gar = keep; saveAll();
  }
  function doShare(m, withPhoto) {
    var base = fileBase(m), text = pointKml(m), P = fsPlugin();
    if (!P) { // browser (uji): unduh berkas titik
      return MT.saveText(base + '.kml', text).then(function () { sent(m, base); });
    }
    var kmlPath = 'MyTrip/' + base + '.kml', files = [];
    return P.Filesystem.writeFile({ path: kmlPath, data: text, directory: 'CACHE', encoding: 'utf8', recursive: true }).then(function (w) {
      files.push(w.uri);
      if (withPhoto && m.photo) {
        return P.Filesystem.stat({ path: m.photo, directory: 'CACHE' }).then(function (st) { files.unshift(st.uri); }, function () { m.photo = null; });
      }
    }).then(function () {
      return P.Share.share({ title: 'Titik ' + lab(m), files: files, dialogTitle: 'Kirim titik' });
    }).then(function () { sent(m, base); }).catch(function (e) {
      var msg = e && e.message || String(e);
      if (/cancel/i.test(msg)) MT.toast('Belum dikirim. Buka titiknya lalu ketuk Kirim ulang.', 5000);
      else MT.toast('Gagal mengirim: ' + msg, 5000);
      gcAdd(kmlPath);
      render();
    });
  }
  function sent(m, base) {
    m.status = 'terkirim';
    if (m.photo) { gcAdd(m.photo); m.photo = null; }
    gcAdd('MyTrip/' + base + '.kml');
    saveAll(); render();
    MT.toast('Titik ' + lab(m) + ' terkirim', 3000);
  }

  // ---------- tampilan pin ----------
  function pinIcon(m, sel) {
    var col = m.own ? '#F5C518' : '#FF5B50', hollow = m.status === 'belum', sc = sel ? 1.35 : 1;
    var svg = '<svg width="34" height="44" viewBox="0 0 34 44" style="transform:scale(' + sc + ');transform-origin:50% 100%"><path d="M17 42C17 42 3 27 3 16a14 14 0 1 1 28 0C31 27 17 42 17 42z" fill="' + (hollow ? 'rgba(0,0,0,.35)' : col) + '" stroke="' + (hollow ? col : '#fff') + '" stroke-width="3.5"/><circle cx="17" cy="16" r="5" fill="' + (hollow ? col : '#000') + '"/></svg>';
    return L.divIcon({ className: 'pin', iconSize: [96, 72], iconAnchor: [48, 44], html: '<div class="pw">' + svg + '<div class="plb">' + xml(lab(m)) + '</div></div>' });
  }
  function visible() {
    var t = today(), q = query.trim().toLowerCase();
    return list.filter(function (m) {
      if (scope === 'day' && MT.dayKey(m.t) !== t) return false;
      if (q && (m.depan + ' ' + m.belakang + ' ' + m.nip).toLowerCase().indexOf(q) < 0) return false;
      return true;
    }).sort(function (a, b) { return b.t - a.t; });
  }
  function renderPins() {
    if (!grp) return;
    grp.clearLayers();
    var t = today();
    list.forEach(function (m) {
      if (scope === 'day' && MT.dayKey(m.t) !== t) return;
      var sel = m.id === selId;
      var mk = L.marker([m.lat, m.lng], { icon: pinIcon(m, sel), keyboard: false, zIndexOffset: sel ? 800 : (m.own ? 300 : 200) }).addTo(grp);
      mk.on('click', function (e) { if (window.L && L.DomEvent && e && e.originalEvent) L.DomEvent.stopPropagation(e); select(m.id, false); });
      if (sel && m.acc > 0) L.circle([m.lat, m.lng], { radius: m.acc, color: m.own ? '#F5C518' : '#FF5B50', weight: 2, fillOpacity: 0.12, interactive: false }).addTo(grp);
    });
  }
  function find(id) { for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i]; return null; }
  function statusText(m) { return { lokal: 'tersimpan di ponsel', belum: 'belum dikirim', terkirim: 'terkirim', diterima: 'diterima dari NIP ' + m.nip }[m.status] || m.status; }

  function renderCard() {
    var c = $('markCard'), m = selId && find(selId);
    if (!m || !tandai || panel === 'list') { c.classList.remove('on'); return; }
    c.innerHTML = '<b>' + xml(m.depan + (m.belakang ? ' ' + m.belakang : '')) + '</b><div class="mc2">NIP ' + xml(m.nip) + ' · ' + xml(m.model || '-') + '</div><div class="mc2">Akurasi ±' + m.acc + ' m · ' + dt(m.t) + '</div><div class="mc2">' + statusText(m) + '</div>' +
      '<div class="row">' + (m.own && m.status !== 'terkirim' ? '<button class="btn sm" data-a="send">Kirim ulang</button>' : (m.own ? '<button class="btn sm" data-a="send">Kirim lagi</button>' : '')) +
      '<button class="btn sm" data-a="del">Hapus</button><button class="btn sm" data-a="close" style="margin-left:auto">Tutup</button></div>';
    c.classList.add('on');
  }
  function rowsHtml() {
    view = visible();
    if (!view.length) return '<div class="muted" style="padding:.75rem .25rem;color:#cfd8dc">Tidak ada titik' + (scope === 'day' ? ' hari ini. Ketuk Semua untuk melihat seluruhnya.' : '.') + '</div>';
    return view.map(function (m) {
      return '<div class="mkrow' + (m.id === selId ? ' on' : '') + '" data-id="' + xml(m.id) + '"><b>' + xml(lab(m)) + '</b><span>' + dt(m.t) + '</span><small>' + xml(m.nip) + ' · ±' + m.acc + ' m' + (m.own ? ' · milik saya' : '') + '</small></div>';
    }).join('');
  }
  function renderPanel(rebuild) {
    var p = $('markPanel');
    if (!tandai || panel === 'none') { p.classList.remove('on'); return; }
    p.classList.add('on');
    if (panel === 'list') {
      if (rebuild) {
        p.innerHTML = '<div class="srow"><input type="search" id="mkQ" placeholder="Cari nama atau NIP" autocomplete="off" value="' + xml(query) + '"><button class="btn" id="mkImp">Impor</button><button class="btn" id="mkX" aria-label="Tutup">✕</button></div><div id="mkRows"></div>';
      }
      var r = $('mkRows'); if (r) r.innerHTML = rowsHtml();
    } else {
      view = visible();
      var i = -1, k; for (k = 0; k < view.length; k++) if (view[k].id === selId) i = k;
      var m = i >= 0 ? view[i] : null;
      p.innerHTML = '<div class="mkmini"><button class="btn" id="mkUp" aria-label="Lebih baru">▲</button><button class="btn" id="mkDn" aria-label="Lebih lama">▼</button><div class="tx">' + (m ? xml(lab(m)) + ' ' + dt(m.t) + '<br>' + (i + 1) + ' dari ' + view.length : 'Pilih titik') + '</div><button class="btn" id="mkExp" aria-label="Daftar">☰</button></div>';
    }
  }
  function render() { renderPins(); renderCard(); renderPanel(panel === 'list' && !$('mkRows')); }

  function scopeFor(m) { if (MT.dayKey(m.t) !== today() && scope === 'day') setScope('all'); }
  function setScope(s) {
    scope = s;
    document.querySelectorAll('#mkScope button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-s') === s); });
    render();
  }
  function select(id, fly) {
    var m = find(id); if (!m) return;
    selId = id;
    if (fly !== false) { var mp = MT.lintasan.map(); mp.setView([m.lat, m.lng], Math.max(mp.getZoom(), 18)); }
    if (!tandai) setTandai(true);
    if (panel === 'list') panel = 'mini';
    renderPins(); renderCard(); renderPanel(true);
  }
  function setTandai(v) {
    tandai = v;
    $('v-map').classList.toggle('tm', v);
    $('tMark').textContent = '⌖ Tandai: ' + (v ? 'Nyala' : 'Mati');
    if (!v) { panel = 'none'; selId = null; }
    render();
  }

  // ---------- berkas masuk ----------
  function importText(text) {
    var found = parseKml(text), added = [], i;
    for (i = 0; i < found.length; i++) {
      if (find(found[i].id)) continue;
      list.push(found[i]); added.push(found[i]);
    }
    if (added.length) saveAll();
    return { found: found.length, added: added };
  }
  function incoming(text) {
    var r = importText(text);
    if (!r.found) { MT.toast('Berkas ini bukan titik My Trip', 4500); return; }
    if (!r.added.length) { MT.toast('Titik sudah ada di daftar', 3500); return; }
    var m = r.added[0];
    MT.toast(r.added.length + ' titik diterima · NIP ' + m.nip, 4000);
    MT.go('map'); MT.lintasan.map();
    setTimeout(function () { scopeFor(m); setTandai(true); select(m.id, true); }, 500);
  }
  window.mtCheckFile = function () { MT.P.getSharedFile().then(function (r) { if (r && r.text) incoming(r.text); }).catch(function () {}); };

  // ---------- kait ke peta ----------
  MT.titik = {
    mapReady: function (m) { map = m; grp = L.layerGroup().addTo(map); renderPins(); },
    onShow: function () { render(); },
    mapClick: function () { if (selId) { selId = null; render(); if (panel === 'mini') { panel = 'none'; renderPanel(true); } } },
    backClose: function () {
      if (panel !== 'none' || selId) { panel = 'none'; selId = null; render(); return true; }
      return false;
    }
  };

  MT.initTitik = function () {
    MT.on('fix', fixPush);
    MT.P.addListener('locfix', fixPush);
    $('tMark').onclick = function () { $('toolSheet').classList.remove('on'); setTandai(!tandai); };
    $('bMark').onclick = plain;
    $('bCam').onclick = camTap;
    $('camIn').onchange = function () { onPhoto(this.files && this.files[0]); };
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) return;
      if (camPending && !MT.native) setTimeout(function () { if (camPending) camCancel(); }, 3500);
      window.mtCheckFile();
    });
    $('mkScope').onclick = function (e) { var s = e.target.getAttribute('data-s'); if (s) setScope(s); };
    $('mkList').onclick = function () { panel = panel === 'list' ? 'none' : 'list'; renderCard(); renderPanel(true); };
    $('markPanel').onclick = function (e) {
      var row = e.target.closest && e.target.closest('.mkrow'), id = e.target.id;
      if (row) { select(row.getAttribute('data-id'), true); return; }
      if (id === 'mkX') { panel = 'none'; renderCard(); renderPanel(true); }
      else if (id === 'mkImp') { $('kmlIn').value = ''; $('kmlIn').click(); }
      else if (id === 'mkExp') { panel = 'list'; renderCard(); renderPanel(true); }
      else if (id === 'mkUp' || id === 'mkDn') {
        var i = -1, k; for (k = 0; k < view.length; k++) if (view[k].id === selId) i = k;
        var n = id === 'mkUp' ? i - 1 : i + 1;
        if (i >= 0 && n >= 0 && n < view.length) select(view[n].id, true);
      }
    };
    $('markPanel').oninput = function (e) { if (e.target.id === 'mkQ') { query = e.target.value; var r = $('mkRows'); if (r) r.innerHTML = rowsHtml(); } };
    $('kmlIn').onchange = function () {
      var f = this.files && this.files[0]; if (!f) return;
      f.text().then(function (t) { incoming(t); }).catch(function () { MT.toast('Berkas tidak bisa dibaca', 4000); });
    };
    $('markCard').onclick = function (e) {
      var a = e.target.getAttribute('data-a'), m = selId && find(selId);
      if (!a || !m) return;
      if (a === 'close') { selId = null; render(); }
      else if (a === 'send') doShare(m, !!m.photo);
      else if (a === 'del') {
        MT.confirm('Hapus titik ini?', lab(m) + ' · NIP ' + m.nip + ' · ' + dt(m.t) + '\n\nPenghapusan dicatat.', 'Hapus', function () {
          list = list.filter(function (x) { return x.id !== m.id; });
          del.push({ id: m.id, t: m.t, own: !!m.own, nip: m.nip, depan: m.depan, at: Date.now() });
          if (m.photo) gcAdd(m.photo);
          selId = null; saveAll(); render(); MT.toast('Titik dihapus');
        }, true);
      }
    };
    sweep(); setInterval(sweep, 60000);
    window.mtCheckFile();
  };
})();
