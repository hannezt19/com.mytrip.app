/* My Trip - titik tanda: Tandai (teropong + tombol +), alat ukur, kamera, kirim, kode berkas (fmt 2),
 * nama titik berurutan, pengenal pengirim di sisi penerima, cari (nama, NIP, koordinat), berkas masuk dari luar */
(function () {
  'use strict';
  var MT = window.MT, $ = MT.$, p2 = MT.p2, KEY = 'mt_marks', KDEL = 'mt_marks_del', KGAR = 'mt_marks_gar', KCNT = 'mt_cnt', KPEER = 'mt_peers';
  var MAXDAY = 100, BLUE = '#3B82F6', RED = '#FF5B50', YEL = '#F5C518';
  var list = [], del = [], gar = [], cnt = {}, peers = [];
  var map = null, grp = null;
  var scope = 'day', selId = null, panel = 'none', query = '', view = [];
  var blkRes = [], fixer = null, camPending = false, camTimer = 0, camBusy = false, camNn = null, camT = 0, modeNote = '';
  var aim = { on: false, pts: [], lay: null, labs: [], rub: null };

  // ---------- penyimpanan ----------
  function loadJ(k, def) { try { var v = JSON.parse(MT.ls.get(k) || (def || '[]')); return v && typeof v === 'object' ? v : (def ? JSON.parse(def) : []); } catch (e) { return def ? JSON.parse(def) : []; } }
  function saveAll() {
    var ok = MT.ls.set(KEY, JSON.stringify(list));
    MT.ls.set(KDEL, JSON.stringify(del)); MT.ls.set(KGAR, JSON.stringify(gar)); MT.ls.set(KCNT, JSON.stringify(cnt)); MT.ls.set(KPEER, JSON.stringify(peers));
    if (!ok) MT.toast('Penyimpanan ponsel penuh, titik mungkin tidak tersimpan', 4500);
  }
  list = loadJ(KEY); del = loadJ(KDEL); gar = loadJ(KGAR); cnt = loadJ(KCNT, '{}'); peers = loadJ(KPEER);
  if (!Array.isArray(list)) list = []; if (!Array.isArray(del)) del = []; if (!Array.isArray(gar)) gar = []; if (!Array.isArray(peers)) peers = [];
  // data lama (v0.3.x): nama depan jadi panggilan; sumber: milik sendiri = kamera, diterima = peta
  list.forEach(function (m) {
    if (m.panggilan === undefined) {
      m.panggilan = String(m.depan || '').trim().split(/\s+/)[0].replace(/[^A-Za-z]/g, '').slice(0, 8);
      m.lengkap = (String(m.depan || '') + (m.belakang ? ' ' + m.belakang : '')).trim();
    }
    if (!m.src) m.src = m.own ? 'kamera' : 'peta';
    if (m.nm === undefined) m.nm = '';
    if (m.note === undefined) m.note = '';
  });

  MT.marks = {
    all: function () { return list; },
    ofDay: function (key, ownOnly) { return list.filter(function (m) { return MT.dayKey(m.t) === key && (!ownOnly || m.own); }).sort(function (a, b) { return a.t - b.t; }); },
    delOfDay: function (key) { return del.filter(function (m) { return m.own && MT.dayKey(m.t) === key; }); }
  };

  // ---------- pembantu ----------
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  var xml = esc;
  function lab(m) { return m.nm || String(m.panggilan || '-').slice(0, 8); }
  function dt(t) { var d = new Date(t); return p2(d.getDate()) + '/' + p2(d.getMonth() + 1) + '/' + String(d.getFullYear()).slice(2) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes()); }
  function today() { return MT.dayKey(Date.now()); }
  function ll6(la, lo) { return (+la).toFixed(6) + ', ' + (+lo).toFixed(6); }
  function lastOf(a) { return a && a.length ? a[a.length - 1] : ''; }
  function prevOf(a) { return a && a.length > 1 ? a[a.length - 2] : ''; }
  function hav(a, b) {
    var R = 6371008.8, r = Math.PI / 180, dLa = (b[0] - a[0]) * r, dLo = (b[1] - a[1]) * r;
    var x = Math.sin(dLa / 2) * Math.sin(dLa / 2) + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLo / 2) * Math.sin(dLo / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
  }
  function fmtM(m) {
    if (m < 10) return m.toFixed(1).replace('.', ',') + ' m';
    return String(Math.round(m)).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ' m';
  }
  function bearing(a, b) { // azimut awal dari a menuju b, derajat bulat 0-359 dari utara searah jarum jam
    var r = Math.PI / 180, f1 = a[0] * r, f2 = b[0] * r, dl = (b[1] - a[1]) * r;
    var y = Math.sin(dl) * Math.cos(f2), x = Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl);
    return (Math.round(Math.atan2(y, x) / r) + 360) % 360;
  }
  function cleanPs(x) { // perkiraan lokasi pengirim {k km, a azimut, u umur GPS detik}; tidak sah = null
    if (!x || typeof x !== 'object') return null;
    var k = +x.k, a = +x.a, u = +x.u;
    if (!isFinite(k) || k < 0 || k > 20000) return null;
    var r = { k: Math.round(k * 10) / 10, u: (isFinite(u) && u >= 0) ? Math.min(Math.round(u), 120) : 0 };
    if (r.k > 0 && isFinite(a)) r.a = ((Math.round(a) % 360) + 360) % 360;
    return r;
  }
  function fmtKm(k) { var s = k.toFixed(1).split('.'); return s[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + s[1]; }
  function psTxt(p) { return p.k === 0 ? 'di sekitar titik (kurang dari 100 m)' : fmtKm(p.k) + ' km' + (p.a != null ? ' · ' + p.a + '°' : ''); }
  var PS_NOTE = 'Titik dari peta membawa perkiraan lokasi Anda saat mengirim (sekitar 100 m).';
  var PS_FWD = 'Meneruskan titik dari peta ikut membawa perkiraan lokasi Anda (sekitar 100 m).';
  function copyText(t) {
    function done() { MT.toast('Koordinat disalin: ' + t, 2500); }
    function fallback() {
      try { var ta = document.createElement('textarea'); ta.value = t; ta.style.cssText = 'position:fixed;left:-999px;top:0'; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); document.body.removeChild(ta); done(); } catch (e) { MT.toast('Gagal menyalin', 2500); }
    }
    try { if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(t).then(done, fallback); return; } } catch (e) {}
    fallback();
  }
  function openMap(m, nav) {
    var o = { lat: m.lat, lng: m.lng, label: lab(m), nav: !!nav };
    if (MT.P.openMap) MT.P.openMap(o).catch(function (e) { MT.toast('Gagal membuka peta: ' + (e && e.message || e), 3500); });
  }
  // koordinat yang diketik/ditempel: "-5.123456, 105.123456"
  function parseCoord(q) {
    var s = String(q || '').trim().replace(/;/g, ','); if (!s) return null;
    var t = s.split(/\s*,\s*|\s+/);
    if (t.length !== 2 || !/^-?\d+(\.\d+)?$/.test(t[0]) || !/^-?\d+(\.\d+)?$/.test(t[1])) return null;
    var la = +t[0], lo = +t[1];
    if (Math.abs(la) > 90 || Math.abs(lo) > 180) return null;
    return [la, lo];
  }

  // ---------- nama titik dan penghitung harian ----------
  function pfxOf(pg) {
    var s = String(pg || 'XX').toUpperCase().replace(/[^A-Z]/g, '') || 'XX';
    return s.length >= 3 ? s.charAt(0) + s.charAt(2) : (s.length === 2 ? s : s + s);
  }
  function prefix() { return pfxOf(MT.profile && MT.profile.panggilan); }
  function seqOf(nm) { var r = /\.(\d+)$/.exec(String(nm || '')); return r ? +r[1] : 0; }
  function maxSeq(key) {
    var mx = +cnt[key] || 0;
    list.forEach(function (m) { if (m.own && MT.dayKey(m.t) === key) mx = Math.max(mx, seqOf(m.nm)); });
    del.forEach(function (m) { if (m.own && MT.dayKey(m.t) === key) mx = Math.max(mx, seqOf(m.nm)); });
    return mx;
  }
  function dayNo() { var d = new Date().getDay(); return d === 0 ? 7 : d; }
  function nextNm() { // nomor dipakai saat titik disimpan; nomor yang dihapus tidak dipakai lagi
    var n = maxSeq(today()) + 1;
    if (n > MAXDAY) return null;
    return { n: n, nm: prefix() + '.' + dayNo() + '.' + n };
  }
  function commitNm(n) { cnt[today()] = n; }

  function srcOf(v) { v = String(v || '').toLowerCase(); return v === 'kamera' ? 'kamera' : (v === 'gps' ? 'gps' : 'peta'); } // nilai tak dikenal dibaca peta

  // ---------- pengenal pengirim (disimpan di ponsel penerima) ----------
  function pushHist(a, v) { if (!v) return; if (lastOf(a) !== v) a.push(v); if (a.length > 20) a.shift(); }
  function low(x) { return String(x || '').toLowerCase(); }
  function samePerson(a, b) { return lastOf(a.ni) === lastOf(b.ni) && low(lastOf(a.nl)) === low(lastOf(b.nl)); }
  function mergePrev(a, prev) { if (prev && a.indexOf(prev) < 0) a.unshift(prev); }
  function touchPeer(o) { // o: {dev, nip, pg, nl, sp, at, h:{pg,nl,ni}} - h = nilai lama yang dibawa pengirim
    var p = null, i, warn = '';
    if (o.dev) for (i = 0; i < peers.length; i++) if (peers[i].dev === o.dev) { p = peers[i]; break; }
    if (!p) for (i = 0; i < peers.length; i++) if (lastOf(peers[i].ni) === o.nip && (!peers[i].dev || !o.dev)) { p = peers[i]; break; }
    if (p) {
      if (o.dev && !p.dev) p.dev = o.dev;
      if (lastOf(p.ni) !== o.nip) warn = 'Perangkat ini sebelumnya memakai NIP ' + lastOf(p.ni);
    } else {
      var same = [];
      for (i = 0; i < peers.length; i++) if (lastOf(peers[i].ni) === o.nip && peers[i].dev && o.dev && peers[i].dev !== o.dev) same.push(peers[i]);
      if (same.length) {
        var other = same.filter(function (x) { return low(lastOf(x.nl)) !== low(o.nl); });
        if (other.length) warn = 'NIP ' + o.nip + ' sebelumnya dipakai nama lain (' + (lastOf(other[0].nl) || '-') + ')';
        else if (same.length >= 2) warn = 'NIP ' + o.nip + ' dipakai lebih dari 2 ponsel';
      }
      p = { k: 'p' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36), dev: o.dev || '', pg: [], nl: [], ni: [], sp: [] };
      peers.push(p);
    }
    if (o.at && (!p.at || o.at < p.at)) p.at = o.at;
    if (o.h) { mergePrev(p.pg, o.h.pg); mergePrev(p.nl, o.h.nl); mergePrev(p.ni, o.h.ni); }
    pushHist(p.pg, o.pg); pushHist(p.nl, o.nl); pushHist(p.ni, o.nip); pushHist(p.sp, o.sp);
    return { p: p, warn: warn };
  }
  function peerBy(k) { for (var i = 0; i < peers.length; i++) if (peers[i].k === k) return peers[i]; return null; }
  function dotsOf(p, f) { // dua pengirim berbeda dengan nama/seri sama: yang kedua diberi titik di belakangnya (orang yang sama dengan dua ponsel tidak)
    var cur = low(lastOf(p[f])), n = 0, i;
    for (i = 0; i < peers.length; i++) { if (peers[i] === p) break; if (low(lastOf(peers[i][f])) === cur && !samePerson(peers[i], p)) n++; }
    return n ? new Array(n + 1).join('.') : '';
  }
  function phoneRank(p) { // 0 = ponsel yang lebih dulu mendaftar, 1 = ponsel kedua milik orang yang sama
    if (!p || !p.dev) return 0;
    var g = peers.filter(function (x) { return x.dev && samePerson(x, p); });
    g.sort(function (a, b) { return ((a.at || 1e15) - (b.at || 1e15)) || (peers.indexOf(a) - peers.indexOf(b)); });
    return Math.max(0, g.indexOf(p));
  }
  function peerView(p) {
    return { pg: lastOf(p.pg) + dotsOf(p, 'pg'), pgP: prevOf(p.pg), nl: lastOf(p.nl), nlP: prevOf(p.nl), nip: lastOf(p.ni), nipP: prevOf(p.ni), sp: lastOf(p.sp) + dotsOf(p, 'sp'), spP: prevOf(p.sp) };
  }
  function labd(m) { // nama titik untuk tampilan: ponsel kedua pembuat diberi ² setelah dua huruf awal
    var n = lab(m);
    if (!m.own && m.nm && m.cid) { var p = peerBy(m.cid); if (p && phoneRank(p) === 1) n = n.replace(/^([A-Za-z]{2})/, '$1\u00B2'); }
    return n;
  }
  function who(m) { // data pengirim yang ditampilkan
    var p = null, i;
    if (m.pid) for (i = 0; i < peers.length; i++) if (peers[i].k === m.pid) { p = peers[i]; break; }
    if (!p) return { pg: m.panggilan || '', pgP: '', nl: m.lengkap || '', nlP: '', nip: m.nip, nipP: '', sp: m.model || '', spP: '' };
    return { pg: lastOf(p.pg) + dotsOf(p, 'pg'), pgP: prevOf(p.pg), nl: lastOf(p.nl), nlP: prevOf(p.nl), nip: lastOf(p.ni), nipP: prevOf(p.ni), sp: lastOf(p.sp) + dotsOf(p, 'sp'), spP: prevOf(p.sp) };
  }

  // ---------- KML satu titik (fmt 2: data lengkap dalam satu kode) ----------
  function fileBase(m) {
    if (m.nm) return m.nm.replace(/\./g, '-') + '-' + m.nip;
    var w = String(m.panggilan || '').replace(/[^A-Za-z]/g, '') || 'Titik', d = new Date(m.t);
    return w + '-' + p2(d.getHours()) + p2(d.getMinutes()) + '-' + p2(d.getDate()) + p2(d.getMonth() + 1) + String(d.getFullYear()).slice(2);
  }
  function payload(m) {
    var o = {
      v: 2, app: 'My Trip', id: m.id, t: m.t, lat: +m.lat.toFixed(6), lng: +m.lng.toFixed(6), acc: m.acc, sumber: m.src, nama_titik: m.nm || '',
      panggilan: m.panggilan, lengkap: m.lengkap, nip: m.nip, seri: m.model || '', dev: m.dev || '', catatan: m.note || '', blok: m.blok || '', mock: m.mock ? 1 : 0,
      at: m.own ? ((MT.profile && MT.profile.at) || 0) : (m.cat || 0)
    };
    if (m.own) { if (m.src === 'peta' && m.psTmp) o.ps = m.psTmp; } else if (m.ps) o.ps = m.ps; // ps pembuat dibawa apa adanya
    if (!m.own) o.fw = fwOf(m, o);
    return o;
  }
  function identOf(p, ps) { // identitas satu ponsel beserta nilai lamanya (untuk dibawa penerus)
    return { pg: lastOf(p.pg), nl: lastOf(p.nl), ni: lastOf(p.ni), sp: lastOf(p.sp), dev: p.dev || '', at: p.at || 0, hp: prevOf(p.pg), hl: prevOf(p.nl), hn: prevOf(p.ni), ps: ps || undefined };
  }
  function fwOf(m, o) { // data penerus: s = pengirim (saya), r = sumber (yang mengirim titik ini kepada saya) beserta riwayatnya
    var pf = MT.profile || {}, r = m.pid && peerBy(m.pid);
    var s = { pg: pf.panggilan || '', nl: pf.lengkap || '', ni: pf.nip || '', sp: pf.model || '', dev: pf.androidId || '', at: pf.at || 0 };
    if (m.psTmp) s.ps = m.psTmp; // posisi saya saat meneruskan
    var rps = m.fw && m.fw.s ? m.fw.s.ps : m.ps; // posisi sumber (pengirim kepada saya), dibawa apa adanya
    return { s: s, r: r ? identOf(r, rps) : null };
  }
  MT.markPlacemark = function (m) {
    return MT.kode.enc(payload(m)).then(function (kode) {
      var ed = [['app', 'My Trip'], ['jenis', 'titik'], ['fmt', 2], ['sumber', m.src], ['id', m.id], ['t', m.t], ['nip', m.nip], ['nama_depan', m.panggilan], ['kode', kode]]
        .map(function (x) { return '<Data name="' + x[0] + '"><value>' + xml(x[1]) + '</value></Data>'; }).join('');
      return '<Placemark><name>' + xml(lab(m)) + '</name><description>' + xml(m.lengkap + ' · NIP ' + m.nip + ' · ' + dt(m.t)) + '</description>' +
        '<TimeStamp><when>' + new Date(m.t).toISOString() + '</when></TimeStamp><ExtendedData>' + ed + '</ExtendedData>' +
        '<Point><coordinates>' + m.lng.toFixed(6) + ',' + m.lat.toFixed(6) + ',0</coordinates></Point></Placemark>';
    });
  };
  // ---------- perkiraan lokasi pengirim (ps) ----------
  var lastPos = null;
  function posPush(f) {
    if (!f || !isFinite(f.lat) || !isFinite(f.lng) || (f.p && f.p !== 'gps')) return;
    lastPos = { lat: f.lat, lng: f.lng, mock: f.mock === true, at: Date.now() };
  }
  function posFresh() { return lastPos && Date.now() - lastPos.at <= 120000 ? lastPos : null; }
  function posGet() { // fix GPS terbaru (maksimal 120 detik); bila tidak ada, cari GPS sampai 5 detik; gagal = kosong
    if (posFresh()) return Promise.resolve(lastPos);
    if (fixer) return Promise.resolve(null);
    return new Promise(function (res) {
      var t0 = Date.now(), done = false;
      function fin(v) { if (done) return; done = true; MT.P.locateStop().catch(function () {}); res(v); }
      MT.P.locateStart().then(function (g) { if (g && g.gps === false) fin(null); }).catch(function () { fin(null); });
      (function poll() { if (done) return; if (posFresh()) return fin(lastPos); if (Date.now() - t0 >= 5000) return fin(null); setTimeout(poll, 200); })();
    });
  }
  function psFor(m) {
    if (m.own && m.src !== 'peta') return Promise.resolve(null);
    return posGet().then(function (pos) {
      if (!pos || pos.mock) return null;
      var a = [m.lat, m.lng], b = [pos.lat, pos.lng], dm = hav(a, b), km = dm < 100 ? 0 : Math.round(dm / 100) / 10;
      var r = { k: km, u: Math.max(0, Math.min(120, Math.round((Date.now() - pos.at) / 1000))) };
      if (km > 0) r.a = bearing(a, b);
      return r;
    }).catch(function () { return null; });
  }
  function pointKml(m) {
    return MT.markPlacemark(m).then(function (pm) {
      return '<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>' + xml(fileBase(m)) + '</name>' + pm + '</Document></kml>\n';
    });
  }
  function cs(v, n) { return String(v == null ? '' : v).slice(0, n); }
  function cleanId(x, withH) {
    if (!x || typeof x !== 'object') return null;
    var r = { pg: cs(x.pg, 20), nl: cs(x.nl, 40), ni: cs(x.ni, 6), sp: cs(x.sp, 30), dev: cs(x.dev, 40), at: isFinite(+x.at) ? +x.at : 0 };
    if (withH) { r.hp = cs(x.hp, 20); r.hl = cs(x.hl, 40); r.hn = cs(x.hn, 6); }
    var q = cleanPs(x.ps); if (q) r.ps = q;
    return r.ni ? r : null;
  }
  function cleanFw(f) { var s = cleanId(f.s), r = cleanId(f.r, true); return s ? { s: s, r: r } : null; }
  // membaca berkas titik (isi berkas yang dinilai, bukan ekstensinya). Format lama (fmt 1) dan berkas tanpa kode tetap diterima.
  function parseKml(text) {
    var out = [], jobs = [];
    try {
      var doc = new DOMParser().parseFromString(text, 'application/xml');
      if (doc.getElementsByTagName('parsererror').length) return Promise.resolve(out);
      var pms = doc.getElementsByTagName('Placemark'), i, j;
      for (i = 0; i < pms.length; i++) (function (pm) {
        var pt = pm.getElementsByTagName('Point')[0];
        if (!pt) return;
        var data = {}, ds = pm.getElementsByTagName('Data');
        for (j = 0; j < ds.length; j++) { var v = ds[j].getElementsByTagName('value')[0]; data[ds[j].getAttribute('name')] = v ? v.textContent : ''; }
        if (data.jenis !== 'titik' || !data.id || !data.nip) return;
        var ce = pt.getElementsByTagName('coordinates')[0], c = ce ? ce.textContent.trim().split(',') : [], lng = +c[0], lat = +c[1];
        if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return;
        var m = {
          id: String(data.id), t: +data.t || Date.now(), lat: lat, lng: lng, acc: Math.round(+data.akurasi_m || 0), own: false,
          panggilan: String(data.nama_depan || '').slice(0, 20), lengkap: (String(data.nama_depan || '') + (data.nama_belakang ? ' ' + data.nama_belakang : '')).trim().slice(0, 40),
          nip: String(data.nip).slice(0, 6), model: String(data.seri_ponsel || '').slice(0, 30), dev: '', src: srcOf(data.sumber), nm: String(data.nama_titik || '').slice(0, 12),
          note: String(data.catatan || '').slice(0, 300), blok: String(data.blok || '').slice(0, 60), app: String(data.app || ''), nocode: true, flag: null, mock: false, status: 'diterima', photo: null
        };
        var job = Promise.resolve(null);
        if (data.kode) {
          job = MT.kode.dec(data.kode).then(function (o) {
            m.nocode = false;
            if (!o) { m.flag = 'ubah'; return; }
            if (String(o.id) !== m.id || String(o.nip) !== m.nip) m.flag = 'ubah';
            if (isFinite(+o.lat) && isFinite(+o.lng)) {
              if (Math.abs(o.lat - lat) > 1e-5 || Math.abs(o.lng - lng) > 1e-5) { if (!m.flag) m.flag = 'lokasi'; m.lat = +o.lat; m.lng = +o.lng; } // lokasi asli dari kode
            }
            if (o.mock && !m.flag) m.flag = 'palsu';
            m.mock = !!o.mock;
            if (o.panggilan) m.panggilan = String(o.panggilan).slice(0, 20);
            if (o.lengkap) m.lengkap = String(o.lengkap).slice(0, 40);
            if (o.seri) m.model = String(o.seri).slice(0, 30);
            if (o.dev) m.dev = String(o.dev).slice(0, 40);
            if (isFinite(+o.at) && +o.at > 0) m.cat = +o.at;
            if (o.fw && typeof o.fw === 'object') m.fw = cleanFw(o.fw);
            var qp = cleanPs(o.ps); if (qp) m.ps = qp;
            if (o.sumber) m.src = srcOf(o.sumber);
            if (o.nama_titik) m.nm = String(o.nama_titik).slice(0, 12);
            if (o.catatan != null) m.note = String(o.catatan).slice(0, 300);
            if (o.blok != null) m.blok = String(o.blok).slice(0, 60);
            if (isFinite(+o.acc)) m.acc = Math.round(+o.acc);
            if (isFinite(+o.t) && String(o.id) === m.id) m.t = +o.t;
          });
        }
        jobs.push(job.then(function () { out.push(m); }));
      })(pms[i]);
    } catch (e) {}
    return Promise.all(jobs).then(function () { return out; });
  }

  // ---------- GPS untuk titik ----------
  function fixPush(f) {
    if (!fixer || !f || !isFinite(f.acc)) return;
    if (f.p && f.p !== 'gps') return; // fix jaringan dari "Lokasi saya" tidak dipakai untuk titik
    if (f.mock === true) fixer.mock = true;
    if (!fixer.best || f.acc < fixer.best.acc) fixer.best = f;
  }
  function fixStart() {
    fixer = { best: null, mock: false };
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
  function newMark(fix, src, status, t0) {
    var pf = MT.profile || {}, t = t0 || Date.now();
    return {
      id: t + '-' + pf.nip, t: t, lat: fix.lat, lng: fix.lng, acc: Math.round(fix.acc || 0), own: true, panggilan: pf.panggilan || '', lengkap: pf.lengkap || '',
      nip: pf.nip || '', model: pf.model || '', dev: pf.androidId || '', src: src, nm: '', note: '', blok: (MT.blok && MT.blok.find(fix.lat, fix.lng)) || '', mock: false, flag: null, status: status, photo: null
    };
  }
  function addMark(m) { list.push(m); saveAll(); }
  function limitMsg() { MT.toast('Batas ' + MAXDAY + ' titik hari ini sudah tercapai. Titik baru bisa dibuat besok.', 5000); }

  // ---------- kamera ----------
  function camCancel() { camPending = false; clearTimeout(camTimer); fixStop(); camBusy = false; camNn = null; camT = 0; }
  // Tombol kamera: kamera langsung terbuka, GPS mencari bersamaan. Waktu dan nomor titik = saat tombol ditekan.
  function camTap() {
    if (camBusy) return;
    var nn = nextNm();
    if (!nn) { limitMsg(); return; }
    camBusy = true; camNn = nn; camT = Date.now();
    MT.lintasan.map();
    MT.P.ensurePermissions().then(function (r) {
      if (!r || !r.granted) throw new Error('Izin lokasi diperlukan');
      fixStart();
      camPending = true; camBusy = false; clearTimeout(camTimer); camTimer = setTimeout(camCancel, 180000);
      if (MT.native && fsPlugin()) { // kamera langsung dari sisi native
        MT.P.takePhoto().then(function (r2) { return onPhoto(null, r2.path); }).catch(function (e) {
          var msg = e && e.message || String(e);
          camCancel();
          if (!/batal|cancel/i.test(msg)) MT.toast('Kamera gagal: ' + msg, 5000);
        });
      } else { $('camIn').value = ''; $('camIn').click(); } // browser (uji)
    }).catch(function (e) { camCancel(); MT.toast(e && e.message || 'Gagal membuka kamera', 4000); });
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

  // baca berkas cache sebagai Blob lewat alamat berkas (cepat); cadangan: base64 lewat jembatan
  function readCache(path) {
    var P = fsPlugin(), C = window.Capacitor;
    return P.Filesystem.getUri({ path: path, directory: 'CACHE' }).then(function (u) {
      return fetch(C.convertFileSrc(u.uri)).then(function (x) { if (!x.ok) throw new Error('baca'); return x.blob(); });
    }).catch(function () {
      return P.Filesystem.readFile({ path: path, directory: 'CACHE' }).then(function (r) { return fetch('data:image/jpeg;base64,' + r.data).then(function (x) { return x.blob(); }); });
    });
  }
  // ---- stempel watermark: gambar "mytrip v<versi> | NIP <nip>" dibuat sekali (font khas), disimpan, lalu ditempel oleh Java ----
  var stampMeta = null;
  function ensureStamp() {
    var P = fsPlugin();
    if (!P) return Promise.reject(new Error('Penyimpanan tidak tersedia'));
    var nip = (MT.profile && MT.profile.nip) || '', text = 'mytrip v' + MT.version + (nip ? ' | NIP ' + nip : '');
    if (!stampMeta) { try { stampMeta = JSON.parse(localStorage.getItem('mt_stamp') || 'null'); } catch (e) { stampMeta = null; } }
    if (stampMeta && stampMeta.key === text) return Promise.resolve(stampMeta);
    return wmReady().then(function () {
      var fs0 = 64, mg = Math.ceil(fs0 * 0.2) + 2, cv = document.createElement('canvas'), ctx = cv.getContext('2d'), font = '700 ' + fs0 + 'px MTWM, "Courier New", monospace';
      ctx.font = font;
      cv.width = Math.ceil(ctx.measureText(text).width) + mg * 2; cv.height = Math.ceil(fs0 * 1.5);
      ctx = cv.getContext('2d'); ctx.font = font; ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left'; ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(3, fs0 * 0.2);
      ctx.strokeStyle = 'rgba(0,0,0,.85)'; ctx.fillStyle = 'rgba(255,255,255,.93)';
      var sy = Math.round(fs0 * 1.15);
      ctx.strokeText(text, mg, sy); ctx.fillText(text, mg, sy);
      return new Promise(function (res, rej) { cv.toBlob(function (b) { b ? res(b) : rej(new Error('Stempel gagal dibuat')); }, 'image/png'); }).then(b64).then(function (d) {
        return P.Filesystem.writeFile({ path: 'MyTrip/stamp.png', data: d, directory: 'DATA', recursive: true });
      }).then(function () {
        stampMeta = { key: text, path: 'MyTrip/stamp.png', sx: mg, sy: sy, sfs: fs0 };
        try { localStorage.setItem('mt_stamp', JSON.stringify(stampMeta)); } catch (e) {}
        return stampMeta;
      });
    });
  }
  // jalur cepat: satu panggilan Java (perkecil + putar + tempel stempel + simpan JPEG final)
  function fastPhoto(path, base) {
    return ensureStamp().then(function (st) {
      return MT.P.shrinkPhoto({ path: path, max: 1280, q: 70, out: 'MyTrip/' + base + '.jpg', stamp: st.path, sx: st.sx, sy: st.sy, sfs: st.sfs });
    }).then(function (r) {
      if (!r || !r.path || !r.stamped) throw new Error('hasil Java tidak lengkap');
      return r.path;
    });
  }
  // jalur lama (cadangan): perkecil di Java tanpa stempel, watermark + JPEG di WebView
  function slowPhoto(path, base) {
    var P = fsPlugin(), tmp = null;
    var pre = (MT.P.shrinkPhoto ? MT.P.shrinkPhoto({ path: path, max: 1280 }).then(function (r) { tmp = r && r.path; return tmp || path; }) : Promise.resolve(path)).catch(function () { tmp = null; return path; });
    return pre.then(readCache).then(function (blob) {
      return shrink(blob);
    }).then(function (blob) {
      return b64(blob).then(function (d) {
        var out = 'MyTrip/' + base + '.jpg';
        return P.Filesystem.writeFile({ path: out, data: d, directory: 'CACHE', recursive: true }).then(function () { return out; });
      });
    }).then(function (out) {
      if (tmp && tmp !== path) P.Filesystem.deleteFile({ path: tmp, directory: 'CACHE' }).catch(function () {});
      return out;
    });
  }
  // lokasi di ujung: GPS sudah mencari sejak tombol ditekan. Bila akurasi belum ≤20 m, tunggu paling lama 2 detik; belum ada fix sama sekali: 6 detik
  function finalFix() {
    var b = fixer && fixer.best;
    if (b && b.acc <= 20) return Promise.resolve(b);
    MT.busy(true, 'Menunggu GPS', '', 0.9);
    return fixWait(b ? 2000 : 6000, 20);
  }
  function onPhoto(file, path) {
    camPending = false; clearTimeout(camTimer); camBusy = false;
    if (!file && !path) { camCancel(); return; }
    var nn = camNn || nextNm(), tPress = camT || Date.now(), P = fsPlugin();
    camNn = null; camT = 0;
    if (!nn) { fixStop(); limitMsg(); return; }
    var nip = (MT.profile && MT.profile.nip) || '', base = nn.nm.replace(/\./g, '-') + '-' + nip;
    MT.busy(true, 'Memproses foto', '', 0.4);
    var mode = 'slow', why = '';
    var job;
    if (path && P) {
      job = fastPhoto(path, base).then(function (out) { mode = 'fast'; return out; }, function (e) {
        why = (e && e.message || String(e)).slice(0, 80);
        return slowPhoto(path, base);
      }).then(function (out) {
        P.Filesystem.deleteFile({ path: path, directory: 'CACHE' }).catch(function () {});
        return out;
      });
    } else {
      job = shrink(file).then(function (blob) { // browser (uji)
        if (!P) return null;
        return b64(blob).then(function (d) {
          var out = 'MyTrip/' + base + '.jpg';
          return P.Filesystem.writeFile({ path: out, data: d, directory: 'CACHE', recursive: true }).then(function () { return out; });
        });
      });
    }
    return job.then(function (photo) {
      return finalFix().then(function (best) {
        var mock = !!(fixer && fixer.mock); fixStop();
        MT.busy(false);
        if (!best) { MT.toast('Lokasi belum didapat, foto dibatalkan', 4000); return; }
        var m = newMark(best, 'kamera', 'belum', tPress); m.nm = nn.nm; m.mock = mock; m.photo = photo; if (mock) m.flag = 'palsu';
        commitNm(nn.n); addMark(m); scopeFor(m); render();
        modeNote = path ? (mode === 'fast' ? 'fast' : 'slow' + (why ? ' (' + why + ')' : '')) : ''; // fast = jalur Java baru, slow = jalur lama; dibaca saat toast hasil kirim
        if (mock) MT.toast('Lokasi palsu terdeteksi pada titik ini', 4500);
        doShare(m, true);
      });
    }).catch(function (e) { fixStop(); MT.busy(false); MT.toast('Foto gagal diproses: ' + (e && e.message || e), 4500); });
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
  function shareText(m) {
    return 'Titik ' + lab(m) + ' dari ' + m.panggilan + ' (NIP ' + m.nip + ')' + (m.note ? '\nCatatan: ' + m.note : '') + '\n' + ll6(m.lat, m.lng) + '\nhttps://maps.google.com/?q=' + m.lat.toFixed(6) + ',' + m.lng.toFixed(6);
  }
  function doShare(m, withPhoto) {
    var base = fileBase(m), P = fsPlugin();
    if (!m.own) MT.toast(PS_FWD, 4500);
    return psFor(m).then(function (ps) { m.psTmp = ps; return pointKml(m); }).then(function (t) { delete m.psTmp; return t; }, function (e) { delete m.psTmp; throw e; }).then(function (text) {
      if (!P) { // browser (uji): unduh berkas titik
        return MT.saveText(base + '.kml', text).then(function () { sent(m, base); });
      }
      var kmlPath = 'MyTrip/' + base + '.kml', files = [], hasPhoto = false;
      return P.Filesystem.writeFile({ path: kmlPath, data: text, directory: 'CACHE', encoding: 'utf8', recursive: true }).then(function (w) {
        files.push(w.uri);
        if (withPhoto && m.photo) {
          return P.Filesystem.stat({ path: m.photo, directory: 'CACHE' }).then(function (st) { files.unshift(st.uri); hasPhoto = true; }, function () { m.photo = null; });
        }
      }).then(function () {
        // Bila ada foto, teks TIDAK disertakan: WhatsApp membuang foto dan hanya mengirim teks bila berkas dan teks dikirim bersamaan.
        var opt = { title: 'Titik ' + lab(m), files: files, dialogTitle: 'Kirim titik' };
        if (!hasPhoto) opt.text = shareText(m);
        return P.Share.share(opt);
      }).then(function () { sent(m, base); }).catch(function (e) {
        var msg = e && e.message || String(e);
        if (/cancel/i.test(msg)) MT.toast('Belum dikirim. Buka titiknya lalu ketuk Kirim ulang.' + modeTag(), 5000);
        else MT.toast('Gagal mengirim: ' + msg, 5000);
        gcAdd(kmlPath);
        if (m.own && m.status !== 'terkirim') m.status = 'belum';
        saveAll(); render();
      });
    });
  }
  function modeTag() { var t = modeNote ? ' · ' + modeNote : ''; modeNote = ''; return t; }
  function sent(m, base) {
    if (m.own) m.status = 'terkirim'; else m.fwd = Date.now();
    if (m.photo) { gcAdd(m.photo); m.photo = null; }
    gcAdd('MyTrip/' + base + '.kml');
    saveAll(); render();
    MT.toast('Titik ' + labd(m) + ' terkirim' + modeTag(), 3500);
  }

  // ---------- tampilan pin ----------
  function pinCol(m) { if (m.flag) return RED; if (m.own) return YEL; return m.src === 'peta' ? BLUE : RED; } // kamera dan gps merah
  function pinIcon(m, sel) {
    var col = pinCol(m), hollow = m.own && m.status === 'belum', sc = sel ? 1.35 : 1;
    var ring = m.flag ? '<circle cx="17" cy="16" r="10.5" fill="none" stroke="#fff" stroke-width="3"/>' : '';
    var svg = '<svg width="24" height="31" viewBox="0 0 34 44" style="transform:scale(' + sc + ');transform-origin:50% 100%"><path d="M17 42C17 42 3 27 3 16a14 14 0 1 1 28 0C31 27 17 42 17 42z" fill="' + (hollow ? 'rgba(0,0,0,.35)' : col) + '" stroke="' + (hollow ? col : '#fff') + '" stroke-width="3.5"/>' + ring + '<circle cx="17" cy="16" r="5" fill="' + (hollow ? col : '#000') + '"/></svg>';
    return L.divIcon({ className: 'pin', iconSize: [96, 52], iconAnchor: [48, 30], html: '<div class="pw">' + svg + '<div class="plb">' + esc(labd(m)) + '</div></div>' });
  }
  function visible() {
    var t = MT.selDay || today(), q = query.trim().toLowerCase();
    return list.filter(function (m) {
      if (scope === 'day' && MT.dayKey(m.t) !== t) return false;
      if (q) {
        var w = who(m);
        if ((lab(m) + ' ' + w.pg + ' ' + w.nl + ' ' + w.nip + ' ' + (m.note || '')).toLowerCase().indexOf(q) < 0) return false;
      }
      return true;
    }).sort(function (a, b) { return b.t - a.t; });
  }
  function renderPins() {
    if (!grp) return;
    grp.clearLayers();
    var t = MT.selDay || today();
    list.forEach(function (m) {
      if (scope === 'day' && MT.dayKey(m.t) !== t) return;
      var sel = m.id === selId;
      var mk = L.marker([m.lat, m.lng], { icon: pinIcon(m, sel), keyboard: false, zIndexOffset: sel ? 800 : (m.own ? 300 : 200) }).addTo(grp);
      mk.on('click', function (e) { if (window.L && L.DomEvent && e && e.originalEvent) L.DomEvent.stopPropagation(e); select(m.id, false); });
      if (sel && m.acc > 0) L.circle([m.lat, m.lng], { radius: m.acc, color: pinCol(m), weight: 2, fillOpacity: 0.12, interactive: false }).addTo(grp);
    });
  }
  function find(id) { for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i]; return null; }
  function statusText(m) { return { lokal: 'tersimpan di ponsel', belum: 'belum dikirim', terkirim: 'terkirim', diterima: 'diterima dari NIP ' + m.nip }[m.status] || m.status; }
  function statusFull(m) { return statusText(m) + (m.fwd ? ' · sudah diteruskan' : ''); }
  var FLAGTXT = { ubah: 'Data diubah (kode tidak cocok)', lokasi: 'Lokasi di berkas diubah. Yang dipakai lokasi asli dari kode.', palsu: 'Lokasi palsu terdeteksi di ponsel pengirim' };

  function prv(t) { return t ? '<small class="prv">' + esc(t) + '</small>' : ''; }
  function accCls(a) { return a <= 15 ? 'ag' : (a <= 50 ? 'ay' : 'ar'); }
  function o2(v) { return v ? '<i class="o">/' + esc(v) + '</i>' : ''; }
  var ICO_SEND = '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4l7 6-7 6V12c-6 0-9 2-11 6 .5-6 4-10 11-10z"/></svg>';
  var ICO_COPY = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h8"/></svg>';
  var ICO_NAV = '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-6-5.7-6-10.5a6 6 0 0 1 12 0C18 15.3 12 21 12 21z"/><path d="M9 11h5l-1.8-1.8M14 11l-1.8 1.8"/></svg>';
  function idBlock(k, v, small) { // dua baris: nama (panggilan / lama . lengkap / lama), lalu NIP; teks panjang berjalan ke kiri
    return '<div class="idb' + (small ? ' sm' : '') + '"><span class="k">' + k + '</span><div class="idt"><div class="mq"><span><b>' + esc(v.pg) + '</b>' + o2(v.pgP) + ' · ' + esc(v.nl) + o2(v.nlP) + '</span></div>' +
      '<div class="mq"><span>NIP <b>' + esc(v.nip) + '</b>' + o2(v.nipP) + '</span></div>' + (small ? '' : (v.sp ? '<div class="mq sp"><span>' + esc(v.sp) + o2(v.spP) + '</span></div>' : '')) + '</div></div>';
  }
  function runMq() { // hanya teks yang tidak muat yang berjalan
    document.querySelectorAll('#markCard .mq').forEach(function (e) {
      var sp = e.firstChild, over = sp.scrollWidth - e.clientWidth;
      if (over > 2) { sp.classList.add('run'); sp.style.setProperty('--d', '-' + (over + 8) + 'px'); sp.style.animationDuration = (2 + over / 28) + 's'; }
    });
  }
  var psOpen = '';
  function psLines(m) { // baris perkiraan lokasi: pembuat, peneruskan, sumber (hanya yang ada isinya)
    var rows = [], f = m.fw;
    if (m.ps) rows.push(['Pembuat (' + pfxOf(m.panggilan) + ')', m.ps]);
    if (f && f.s && f.s.ps) rows.push(['Peneruskan (' + pfxOf(f.s.pg) + ')', f.s.ps]);
    if (f && f.r && f.r.ps && !(f.r.ni === m.nip && f.r.pg === m.panggilan)) rows.push(['Sumber (' + pfxOf(f.r.pg) + ')', f.r.ps]);
    return rows.map(function (r) { return '<div>' + esc(r[0]) + ': <b>' + esc(psTxt(r[1])) + '</b></div>'; }).join('');
  }
  function renderCard() {
    var c = $('markCard'), m = selId && find(selId);
    if (!m || panel === 'list' || aim.on) { c.classList.remove('on'); return; }
    var h = '<div class="mch"><b>' + esc(labd(m)) + '</b><span class="tag ' + (m.src === 'peta' ? 'p' : 'k') + '">' + (m.src === 'kamera' ? 'foto kamera' : (m.src === 'gps' ? 'lokasi GPS' : 'tanda peta')) + '</span></div>';
    if (m.note) h += '<div class="mcnote">' + esc(m.note) + '</div>';
    if (!m.own) {
      var pe = m.pid && peerBy(m.pid), se = m.sid && peerBy(m.sid);
      h += idBlock('PENGIRIM', pe ? peerView(pe) : who(m), false);
      if (se) h += idBlock('SUMBER', peerView(se), true);
    }
    var pl = m.own ? '' : psLines(m);
    h += '<div class="mc2 dtr"><span>' + (m.src === 'peta' ? 'Ditandai di peta' : 'Akurasi <b class="' + accCls(m.acc) + '">±' + m.acc + ' m</b>') + ' · ' + dt(m.t) + '</span>' + (pl ? '<button class="psb' + (psOpen === m.id ? ' on' : '') + '" data-a="ps" aria-expanded="' + (psOpen === m.id) + '" aria-label="Perkiraan lokasi pengirim"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg></button>' : '') + '</div>';
    if (pl && psOpen === m.id) h += '<div class="psx">' + pl + '</div>';
    if (m.blok) h += '<div class="mc2">Blok ' + esc(m.blok) + '</div>';
    h += '<div class="mc2">' + esc(statusFull(m)) + '</div>';
    if (m.flag) h += '<div class="mcwarn r">' + esc(FLAGTXT[m.flag] || 'Data tidak cocok') + '</div>';
    if (m.mock && !m.flag) h += '<div class="mcwarn r">' + esc(FLAGTXT.palsu) + '</div>';
    if (m.warn) h += '<div class="mcwarn">' + esc(m.warn) + '</div>';
    if (!m.own && m.nocode) h += '<small class="prv">tanpa kode</small>';
    h += '<div class="mc2 xy"><span>' + ll6(m.lat, m.lng) + '</span><button class="cp" data-a="copy" aria-label="Salin koordinat">' + ICO_COPY + '</button></div>';
    h += '<div class="rw"><button class="btn nav" data-a="nav">' + ICO_NAV + '<span>NAVIGASI</span></button><button class="btn mp" data-a="maps" aria-label="Lihat di Google Maps">Maps</button></div>';
    h += '<div class="rw2"><button class="btn dl" data-a="del">Hapus</button><button class="btn sd" data-a="send" aria-label="' + (m.own ? (m.status !== 'terkirim' ? 'Kirim ulang' : 'Kirim lagi') : 'Teruskan titik') + '">' + ICO_SEND + '</button></div>';
    c.innerHTML = h;
    c.classList.add('on');
    runMq();
  }
  function rowsHtml() {
    var h = '', g = parseCoord(query);
    if (g) h += '<div class="mkrow go" data-go="' + g[0] + ',' + g[1] + '"><b>Pergi ke koordinat</b><small>' + ll6(g[0], g[1]) + ' · ketuk untuk memindah peta dan menandai</small></div>';
    blkRes = MT.blok ? MT.blok.search(query) : [];
    blkRes.forEach(function (x, k) { h += '<div class="mkrow blk" data-blk="' + k + '"><b>Blok ' + esc(x.n) + '</b><small>ketuk untuk melihat blok di peta</small></div>'; });
    var q0 = query.trim();
    if (q0 && !g && MT.blok && !MT.blok.has()) h += '<div class="mkrow blk" data-impblok="1"><b>Belum ada data blok</b><small>Ketuk untuk mengimpor berkas .hztrip dari HZ Trip. Pencarian nomor blok memakai data ini.</small></div>';
    else if (q0 && !g && MT.blok && MT.blok.has() && !blkRes.length) h += '<div class="mkrow nf"><b>Blok "' + esc(q0) + '" tidak ditemukan</b><small>Cek nomor blok, atau impor data blok yang lebih baru.</small></div>';
    view = visible();
    if (!view.length) return h + (g || blkRes.length || h ? '' : '<div class="muted" style="padding:.75rem .25rem;color:#cfd8dc">Tidak ada titik' + (scope === 'day' ? ' hari ini. Ketuk Semua untuk melihat seluruhnya.' : '.') + '</div>');
    return h + view.map(function (m) {
      var w = m.own ? { pg: m.panggilan } : who(m);
      return '<div class="mkrow' + (m.id === selId ? ' on' : '') + '" data-id="' + esc(m.id) + '"><b><i class="dot ' + (m.flag ? 'f' : (m.own ? 'y' : (m.src === 'peta' ? 'b' : 'r'))) + '"></i>' + esc(labd(m)) + '</b><span>' + dt(m.t) + '</span><small>' + esc(w.pg) + ' · ' + esc(m.nip) + (m.src === 'peta' ? ' · peta' : ' · ±' + m.acc + ' m') + (m.own ? ' · milik saya' : '') + '</small></div>';
    }).join('');
  }
  function renderPanel(rebuild) {
    var p = $('markPanel');
    if (panel !== 'list') p.style.bottom = '';
    if (panel === 'none' || aim.on) { p.classList.remove('on'); return; }
    p.classList.add('on');
    if (panel === 'list') {
      if (rebuild) {
        p.innerHTML = '<div class="srow"><input type="search" id="mkQ" placeholder="Blok, nama, NIP, atau koordinat" autocomplete="off" value="' + esc(query) + '"><button class="btn" id="mkX" aria-label="Tutup">✕</button></div><div class="srow2"><div class="seg" id="mkScope"><button data-s="day"' + (scope === 'day' ? ' class="on"' : '') + '>Hari</button><button data-s="all"' + (scope === 'all' ? ' class="on"' : '') + '>Semua</button></div></div><div id="mkRows"></div>';
      }
      var r = $('mkRows'); if (r) r.innerHTML = rowsHtml();
    } else {
      view = visible();
      var i = -1, k; for (k = 0; k < view.length; k++) if (view[k].id === selId) i = k;
      var m = i >= 0 ? view[i] : null;
      p.innerHTML = '<div class="mkmini"><button class="btn" id="mkUp" aria-label="Lebih baru">▲</button><button class="btn" id="mkDn" aria-label="Lebih lama">▼</button><div class="tx">' + (m ? esc(labd(m)) + ' ' + dt(m.t) + '<br>' + (i + 1) + ' dari ' + view.length : 'Pilih titik') + '</div><button class="btn" id="mkExp" aria-label="Daftar">☰</button></div>';
    }
  }
  function render() { renderPins(); renderCard(); renderPanel(panel === 'list' && !$('mkRows')); }

  function scopeFor(m) { if (MT.dayKey(m.t) !== (MT.selDay || today()) && scope === 'day') setScope('all'); }
  function setScope(s) {
    scope = s;
    document.querySelectorAll('#mkScope button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-s') === s); });
    render();
  }
  function select(id, fly) {
    var m = find(id); if (!m) return;
    selId = id;
    if (fly !== false) { var mp = MT.lintasan.map(); mp.setView([m.lat, m.lng], Math.max(mp.getZoom(), 18)); }
    if (panel === 'list') panel = 'mini';
    renderPins(); renderCard(); renderPanel(true);
  }
  function openList() { panel = 'list'; selId = null; renderCard(); renderPanel(true); }

  // ---------- Tandai: teropong di tengah peta, tombol +, Simpan; dua titik atau lebih = alat ukur ----------
  function clipSeg(a, b, w, h, mg) { // potong ruas (piksel kontainer) ke layar; null bila di luar
    var x0 = a.x, y0 = a.y, dx = b.x - a.x, dy = b.y - a.y, t0 = 0, t1 = 1, i, p, q, r;
    var P = [-dx, dx, -dy, dy], Q = [x0 + mg, w + mg - x0, y0 + mg, h + mg - y0];
    for (i = 0; i < 4; i++) {
      p = P[i]; q = Q[i];
      if (p === 0) { if (q < 0) return null; continue; }
      r = q / p;
      if (p < 0) { if (r > t1) return null; if (r > t0) t0 = r; } else { if (r < t0) return null; if (r < t1) t1 = r; }
    }
    return [t0, t1];
  }
  function aimPlace() { // angka jarak menempel di tengah garis yang terlihat, ikut bergeser saat peta digeser
    if (!aim.on || !map || aim.pts.length < 2) return;
    var sz = map.getSize(), i;
    for (i = 0; i < aim.labs.length; i++) {
      var A = map.latLngToContainerPoint(aim.pts[i]), B = map.latLngToContainerPoint(aim.pts[i + 1]), c = clipSeg(A, B, sz.x, sz.y, 0), lb = aim.labs[i];
      if (!c) { lb.setOpacity(0); continue; }
      var tm = (c[0] + c[1]) / 2, X = A.x + (B.x - A.x) * tm, Y = A.y + (B.y - A.y) * tm;
      lb.setLatLng(map.containerPointToLatLng([X, Y])); lb.setOpacity(1);
    }
  }
  function aimRub() { // garis bantu dari titik terakhir ke tengah teropong, dengan jarak dan azimut langsung
    if (!aim.on || !map || !aim.lay) return;
    var n = aim.pts.length;
    if (!n) { aim.rub = null; return; }
    var a = aim.pts[n - 1], c = map.getCenter(), cc = [c.lat, c.lng], d = hav(a, cc);
    if (!aim.rub) {
      aim.rub = {
        line: L.polyline([a, cc], { color: BLUE, weight: 3, opacity: 0.9, dashArray: '8 8', interactive: false }).addTo(aim.lay),
        lab: L.marker(a, { icon: L.divIcon({ className: 'dlab rb', iconSize: [130, 24], iconAnchor: [65, 12], html: '<span></span>' }), interactive: false, keyboard: false, zIndexOffset: 850 }).addTo(aim.lay)
      };
    }
    aim.rub.line.setLatLngs([a, cc]);
    var sz = map.getSize(), A = map.latLngToContainerPoint(a), B = map.latLngToContainerPoint(cc), cl = clipSeg(A, B, sz.x, sz.y, 0), lb = aim.rub.lab;
    if (!cl || d < 0.5) { lb.setOpacity(0); return; }
    var tm = (cl[0] + cl[1]) / 2, X = A.x + (B.x - A.x) * tm, Y = A.y + (B.y - A.y) * tm, el = lb.getElement && lb.getElement();
    if (el && el.firstChild) el.firstChild.textContent = fmtM(d) + ' · ' + bearing(a, cc) + '°';
    lb.setLatLng(map.containerPointToLatLng([X, Y])); lb.setOpacity(1);
  }
  function aimTick() {
    if (!map) return;
    var c = map.getCenter();
    $('aimTxt').textContent = ll6(c.lat, c.lng);
    var bk = MT.blok ? MT.blok.find(c.lat, c.lng) : '';
    $('aimCnt').textContent = aimCntText(bk);
    aimPlace(); aimRub();
  }
  function aimCntText(bk) { return 'Titik hari ini ' + maxSeq(today()) + '/' + MAXDAY + (aim.pts.length >= 2 ? ' · mode ukur' : '') + (bk ? ' · Blok ' + bk : ''); }
  function aimDraw() {
    if (!aim.lay) return;
    aim.lay.clearLayers(); aim.labs = []; aim.rub = null;
    var i, tot = 0, pts = aim.pts;
    if (pts.length >= 2) L.polyline(pts, { color: BLUE, weight: 4, opacity: 0.95, interactive: false }).addTo(aim.lay);
    for (i = 0; i < pts.length; i++) L.circleMarker(pts[i], { radius: 7, color: BLUE, weight: 3, fillColor: '#fff', fillOpacity: 1, interactive: false }).addTo(aim.lay);
    for (i = 0; i < pts.length - 1; i++) {
      var d = hav(pts[i], pts[i + 1]); tot += d;
      var lb = L.marker(pts[i], { icon: L.divIcon({ className: 'dlab', iconSize: [130, 24], iconAnchor: [65, 12], html: '<span>' + fmtM(d) + ' · ' + bearing(pts[i], pts[i + 1]) + '°</span>' }), interactive: false, keyboard: false, zIndexOffset: 900 }).addTo(aim.lay);
      aim.labs.push(lb);
    }
    var ukur = pts.length >= 2;
    $('aimSave').style.display = pts.length === 1 ? '' : 'none';
    $('aimUndo').disabled = !pts.length;
    $('aimTot').style.display = ukur ? 'block' : 'none';
    $('aimTot').textContent = 'Total ' + fmtM(tot);
    aimTick();
  }
  function aimOpen(ll) {
    if (aim.on) return;
    var mp = MT.lintasan.map(); if (!mp) return;
    map = map || mp;
    selId = null; panel = 'none'; aim.on = true; aim.pts = [];
    if (MT.ikuti) MT.ikuti.aim(true);
    $('bMark').classList.add('on'); $('bMark').setAttribute('aria-pressed', 'true');
    if (ll) mp.setView(ll, Math.max(mp.getZoom(), 18), { animate: false });
    $('v-map').classList.add('aim');
    aim.lay = L.layerGroup().addTo(mp);
    mp.on('move', aimTick);
    render(); aimDraw(); aimTick();
  }
  function aimClose() {
    if (!aim.on) return;
    aim.on = false; aim.pts = [];
    if (MT.ikuti) MT.ikuti.aim(false);
    $('v-map').classList.remove('aim');
    $('bMark').classList.remove('on'); $('bMark').setAttribute('aria-pressed', 'false');
    if (map) { map.off('move', aimTick); if (aim.lay) map.removeLayer(aim.lay); }
    aim.lay = null; aim.labs = []; aim.rub = null;
    render();
  }
  function aimPlus() { var c = map.getCenter(); aim.pts.push([c.lat, c.lng]); aimDraw(); }
  function aimUndo() { aim.pts.pop(); aimDraw(); }

  function saveSheet() { // panel isian titik baru: nama titik otomatis, catatan, tanggal dan jam
    if (MT.sheetOpen || aim.pts.length !== 1) return;
    var nn = nextNm();
    if (!nn) { limitMsg(); return; }
    var pt = aim.pts[0], now = Date.now();
    var d = document.createElement('div');
    d.className = 'cfm';
    d.innerHTML = '<div><b>Titik baru</b><div class="npn"><span>Nama titik</span><b id="npNm"></b></div><div class="npn"><span>Tanggal dan jam</span><b id="npDt"></b></div><div class="mc2" id="npXY"></div>' +
      '<label class="npl" for="npNote">Catatan</label><textarea id="npNote" maxlength="200" rows="3" placeholder="Instruksi atau keterangan (boleh kosong)"></textarea><small class="npi">' + PS_NOTE + '</small>' +
      '<div class="row"><button class="btn" data-n="1">Batal</button><button class="btn" id="npSave">Simpan</button><button class="btn pri" id="npSend">Simpan dan kirim</button></div></div>';
    d.querySelector('#npNm').textContent = nn.nm; d.querySelector('#npDt').textContent = dt(now); var bk0 = MT.blok ? MT.blok.find(pt[0], pt[1]) : ''; d.querySelector('#npXY').textContent = ll6(pt[0], pt[1]) + (bk0 ? ' · Blok ' + bk0 : '');
    function close() { d.remove(); MT.sheetOpen = false; }
    function make(send) {
      var nn2 = nextNm();
      if (!nn2) { close(); limitMsg(); return; }
      var note = d.querySelector('#npNote').value.trim();
      close();
      var m = newMark({ lat: pt[0], lng: pt[1], acc: 0 }, 'peta', send ? 'belum' : 'lokal');
      m.nm = nn2.nm; m.note = note;
      commitNm(nn2.n); addMark(m);
      aim.pts = []; aimDraw(); scopeFor(m); render();
      MT.toast('Titik ' + m.nm + ' tersimpan', 2500);
      if (send) doShare(m, false);
    }
    d.onclick = function (e) {
      if (e.target.id === 'npSave') make(false);
      else if (e.target.id === 'npSend') make(true);
      else if (e.target.getAttribute('data-n') || e.target === d) close();
    };
    MT.sheetOpen = true;
    document.body.appendChild(d);
  }

  // ---------- berkas masuk ----------
  function importText(text) {
    return parseKml(text).then(function (found) {
      var added = [], exist = [], i;
      for (i = 0; i < found.length; i++) {
        var m = found[i];
        if (find(m.id)) { exist.push(find(m.id)); continue; }
        if (m.flag !== 'ubah') {
          var cr = touchPeer({ dev: m.dev, nip: m.nip, pg: m.panggilan, nl: m.lengkap, sp: m.model, at: m.cat });
          m.cid = cr.p.k;
          if (m.fw && m.fw.s) {
            var sp = touchPeer({ dev: m.fw.s.dev, nip: m.fw.s.ni, pg: m.fw.s.pg, nl: m.fw.s.nl, sp: m.fw.s.sp, at: m.fw.s.at });
            m.pid = sp.p.k; if (sp.warn) m.warn = sp.warn;
            if (m.fw.r) { var so = touchPeer({ dev: m.fw.r.dev, nip: m.fw.r.ni, pg: m.fw.r.pg, nl: m.fw.r.nl, sp: m.fw.r.sp, at: m.fw.r.at, h: { pg: m.fw.r.hp, nl: m.fw.r.hl, ni: m.fw.r.hn } }); m.sid = so.p.k; }
          } else { m.pid = cr.p.k; if (cr.warn) m.warn = cr.warn; }
        }
        list.push(m); added.push(m);
      }
      if (added.length || found.length) saveAll();
      return { found: found.length, added: added, exist: exist };
    });
  }
  function incoming(text) {
    return importText(text).then(function (r) {
      if (!r.found) { MT.toast('Berkas ini bukan titik My Trip', 4500); return; }
      if (!r.added.length) {
        MT.toast('Titik sudah ada di daftar', 3500);
        if (r.exist && r.exist.length) { var ex = r.exist[0]; MT.go('map'); MT.lintasan.map(); setTimeout(function () { scopeFor(ex); select(ex.id, true); }, 500); }
        return;
      }
      var m = r.added[0], bad = r.added.filter(function (x) { return x.flag; }).length;
      MT.toast(r.added.length + ' titik diterima · NIP ' + m.nip + (bad ? ' · ada data yang tidak cocok (pin bercincin putih)' : ''), 4500);
      MT.go('map'); MT.lintasan.map();
      setTimeout(function () { scopeFor(m); select(m.id, true); }, 500);
    });
  }
  // berkas dari luar: data blok HZ Trip (zip/.hztrip) atau berkas titik (KML)
  window.mtCheckFile = function () {
    MT.P.getSharedFile().then(function (r) {
      if (!r) return;
      if (r.b64 && MT.blok) { var u = MT.blok.fromB64(r.b64); if (MT.blok.sniff(u)) { MT.blok.importBytes(u); return; } }
      if (r.text) incoming(r.text);
    }).catch(function () {});
  };

  // ---------- kait ke peta ----------
  MT.titik = {
    mapReady: function (m) { map = m; grp = L.layerGroup().addTo(map); renderPins(); },
    onShow: function () { render(); },
    mapClick: function () { if (selId && !aim.on) { selId = null; render(); if (panel === 'mini') { panel = 'none'; renderPanel(true); } } },
    backClose: function () {
      if (aim.on) { aimClose(); return true; }
      if (panel !== 'none' || selId) { panel = 'none'; selId = null; render(); return true; }
      return false;
    }
  };

  MT.initTitik = function () {
    MT.on('fix', fixPush);
    MT.on('fix', posPush);
    MT.P.addListener('locfix', posPush);
    MT.P.addListener('locfix', fixPush);
    MT.tools.add({ id: 'cari', o: 5, label: 'Cari', icon: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l5 5"/>', run: function () { openList(); setTimeout(function () { var q = $('mkQ'); if (q) q.focus(); }, 60); } });
    MT.tools.add({ id: 'mark', o: 10, label: 'Tandai', icon: '<path d="M12 21s-6-5.7-6-10.5a6 6 0 0 1 12 0C18 15.3 12 21 12 21z"/><path d="M12 8v5M9.5 10.5h5"/>', on: function () { return aim.on; }, run: function () { if (!aim.on) aimOpen(); } });
    MT.tools.add({ id: 'ukur', o: 20, label: 'Ukur', icon: '<path d="M3 17L17 3l4 4L7 21z"/><path d="M7 13l2 2M10 10l2 2M13 7l2 2"/>', run: function () { if (!aim.on) aimOpen(); MT.toast('Ketuk + dua kali atau lebih untuk mengukur jarak', 4000); } });
    MT.tools.add({ id: 'cam', o: 30, label: 'Kamera', icon: '<path d="M4 8h3l1.5-2h7L17 8h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>', run: camTap });
    MT.tools.add({ id: 'list', o: 40, label: 'Daftar titik', icon: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>', run: openList });
    $('bMark').onclick = function () { if (typeof MT.lintasan.closeTools === 'function') MT.lintasan.closeTools(); if (aim.on) aimClose(); else aimOpen(); };
    $('aimX').onclick = aimClose;
    $('aimPlus').onclick = aimPlus;
    $('aimUndo').onclick = aimUndo;
    $('aimSave').onclick = saveSheet;
    $('aimXY').onclick = function () { if (map) { var c = map.getCenter(); copyText(ll6(c.lat, c.lng)); } };
    $('bCam').onclick = camTap;
    $('camIn').onchange = function () { onPhoto(this.files && this.files[0], null); };
    if (MT.native) setTimeout(function () { ensureStamp().catch(function () {}); }, 2500); // stempel disiapkan sebelum foto pertama
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) return;
      if (camPending && !MT.native) setTimeout(function () { if (camPending) camCancel(); }, 3500);
      window.mtCheckFile();
    });
    $('markPanel').onclick = function (e) {
      var row = e.target.closest && e.target.closest('.mkrow'), id = e.target.id, sc = e.target.getAttribute && e.target.getAttribute('data-s');
      if (sc) { setScope(sc); return; }
      if (row && row.getAttribute('data-impblok')) { MT.blok.pick(); return; }
      if (row && row.classList.contains('nf')) return;
      if (row && row.getAttribute('data-blk') != null) {
        var bi = blkRes[+row.getAttribute('data-blk')];
        if (bi && MT.blok.fly(bi.i, MT.lintasan.map())) { panel = 'none'; renderPanel(true); }
        return;
      }
      if (row && row.getAttribute('data-go')) {
        var g = row.getAttribute('data-go').split(',').map(Number);
        panel = 'none'; renderPanel(true); aimOpen([g[0], g[1]]);
        MT.toast('Peta dipindah ke koordinat. Ketuk + untuk menandai.', 3500);
        return;
      }
      if (row) { select(row.getAttribute('data-id'), true); return; }
      if (id === 'mkX') { panel = 'none'; renderCard(); renderPanel(true); }
      else if (id === 'mkExp') { panel = 'list'; renderCard(); renderPanel(true); }
      else if (id === 'mkUp' || id === 'mkDn') {
        var i = -1, k; for (k = 0; k < view.length; k++) if (view[k].id === selId) i = k;
        var n = id === 'mkUp' ? i - 1 : i + 1;
        if (i >= 0 && n >= 0 && n < view.length) select(view[n].id, true);
      }
    };
    // panel pencarian naik di atas keyboard (mode keyboard Android berbeda-beda, jadi diukur)
    var fullH = window.innerHeight, kbT = [];
    function kbMeasure() {
      var q = $('mkQ'), pn = $('markPanel');
      if (!q || document.activeElement !== q) { pn.style.bottom = ''; return; }
      var vv = window.visualViewport, ih = window.innerHeight, vh = vv ? vv.height + vv.offsetTop : ih, lift;
      if (fullH - ih > 100) lift = 0;                 // tampilan sudah mengecil mengikuti keyboard
      else if (ih - vh > 100) lift = Math.round(ih - vh); // keyboard menutupi tampilan
      else lift = Math.round(fullH * 0.42);           // tidak terdeteksi: perkiraan
      pn.style.bottom = 'calc(.75rem + ' + lift + 'px)';
    }
    function kbSoon() { kbT.forEach(clearTimeout); kbT = [0, 120, 350, 800].map(function (ms) { return setTimeout(kbMeasure, ms); }); }
    window.addEventListener('resize', function () { var a = document.activeElement; if (!a || a.id !== 'mkQ') fullH = Math.max(fullH, window.innerHeight); kbMeasure(); });
    if (window.visualViewport) window.visualViewport.addEventListener('resize', kbMeasure);
    $('markPanel').addEventListener('focusin', function (e) { if (e.target.id === 'mkQ') kbSoon(); });
    $('markPanel').addEventListener('focusout', function (e) { if (e.target.id === 'mkQ') setTimeout(kbMeasure, 80); });
    $('markPanel').oninput = function (e) { if (e.target.id === 'mkQ') { query = e.target.value; var r = $('mkRows'); if (r) r.innerHTML = rowsHtml(); } };
    $('kmlIn').onchange = function () {
      var f = this.files && this.files[0]; if (!f) return;
      f.text().then(function (t) { return incoming(t); }).catch(function () { MT.toast('Berkas tidak bisa dibaca', 4000); });
    };
    $('markCard').onclick = function (e) {
      var be = e.target.closest && e.target.closest('[data-a]'), a = be && be.getAttribute('data-a'), m = selId && find(selId);
      if (!a || !m) return;
      if (a === 'ps') { psOpen = psOpen === m.id ? '' : m.id; renderCard(); }
      else if (a === 'copy') copyText(ll6(m.lat, m.lng));
      else if (a === 'nav') openMap(m, true);
      else if (a === 'maps') openMap(m);
      else if (a === 'send') {
        if (!m.own && (m.flag === 'ubah' || m.nocode)) { MT.toast('Titik ini tidak bisa diteruskan (data tidak cocok)', 3500); return; }
        doShare(m, !!m.photo);
      }
      else if (a === 'del') {
        MT.confirm('Hapus titik ini?', lab(m) + ' · NIP ' + m.nip + ' · ' + dt(m.t) + '\n\nPenghapusan dicatat.', 'Hapus', function () {
          list = list.filter(function (x) { return x.id !== m.id; });
          del.push({ id: m.id, t: m.t, own: !!m.own, nip: m.nip, panggilan: m.panggilan, nm: m.nm || '', at: Date.now() });
          if (m.photo) gcAdd(m.photo);
          selId = null; saveAll(); render(); MT.toast('Titik dihapus');
        }, true);
      }
    };
    sweep(); setInterval(sweep, 60000);
    window.mtCheckFile();
  };
})();
