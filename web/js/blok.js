/* My Trip - data blok dari HZ Trip (.hztrip terenkripsi, zip atau berkas langsung; format lama .hzblok ditolak): impor, simpan di IndexedDB, gambar poligon transparan bernomor,
 * cari blok dari sebuah titik. Hanya name/pts yang dipakai. Satu master saja; impor baru menggantikan yang lama. */
(function () {
  'use strict';
  var MT = window.MT, $ = MT.$, DBN = 'mt_blok', KON = 'mt_blok_on';
  var D = null, on = MT.ls.get(KON) !== '0', cbs = [], map = null, cv = null, ctx = null, raf = 0, memOnly = false, hl = null, hlT = 0;
  var MAXB = 6000, MAXP = 6000, TOL = 1, MINZ = 13, LABZ = 16, NMAX = 10, OUTLINE = false, pdfMode = false; // hanya nomor blok yang tampil (garis hanya untuk hasil pencarian)

  // ---------- inflate (zip metode 8), tanpa pustaka ----------
  var LB = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  var LE = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  var DB = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
  var DE = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
  var CO = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
  function tree(lens, off, num) {
    var t = { c: new Uint16Array(16), s: new Uint16Array(num) }, offs = new Uint16Array(16), i, sum = 0;
    for (i = 0; i < num; i++) t.c[lens[off + i]]++;
    t.c[0] = 0;
    for (i = 0; i < 16; i++) { offs[i] = sum; sum += t.c[i]; }
    for (i = 0; i < num; i++) if (lens[off + i]) t.s[offs[lens[off + i]]++] = i;
    return t;
  }
  function inflateRaw(src) {
    var bp = 0, out = new Uint8Array(Math.max(1024, src.length * 4)), op = 0, fin = 0, lastBitEnd = src.length * 8 + 64;
    function bit() { if (bp > lastBitEnd) throw new Error('Data zip rusak'); var b = (src[bp >> 3] >> (bp & 7)) & 1; bp++; return b; }
    function bits(n) { var v = 0, i; for (i = 0; i < n; i++) v |= bit() << i; return v; }
    function ensure(n) { if (op + n > out.length) { var o2 = new Uint8Array(Math.max(out.length * 2, op + n)); o2.set(out.subarray(0, op)); out = o2; } }
    function sym(t) {
      var sum = 0, cur = 0, len = 0;
      do { cur = 2 * cur + bit(); len++; if (len > 15) throw new Error('Data zip rusak'); sum += t.c[len]; cur -= t.c[len]; } while (cur >= 0);
      return t.s[sum + cur];
    }
    var fl = null, fd = null;
    function fixed() {
      if (fl) return;
      var l = new Uint8Array(288), i;
      for (i = 0; i < 144; i++) l[i] = 8; for (; i < 256; i++) l[i] = 9; for (; i < 280; i++) l[i] = 7; for (; i < 288; i++) l[i] = 8;
      fl = tree(l, 0, 288);
      var d = new Uint8Array(30); for (i = 0; i < 30; i++) d[i] = 5;
      fd = tree(d, 0, 30);
    }
    function block(lt, dt) {
      for (;;) {
        var s = sym(lt);
        if (s < 256) { ensure(1); out[op++] = s; continue; }
        if (s === 256) return;
        s -= 257; if (s > 28) throw new Error('Data zip rusak');
        var len = LB[s] + bits(LE[s]), ds = sym(dt);
        if (ds > 29) throw new Error('Data zip rusak');
        var dist = DB[ds] + bits(DE[ds]);
        if (dist > op) throw new Error('Data zip rusak');
        ensure(len);
        var i; for (i = 0; i < len; i++) { out[op] = out[op - dist]; op++; }
      }
    }
    while (!fin) {
      fin = bit();
      var type = bits(2);
      if (type === 0) {
        bp = (bp + 7) & ~7;
        var p = bp >> 3, n = src[p] | (src[p + 1] << 8);
        p += 4; ensure(n);
        if (p + n > src.length) throw new Error('Data zip rusak');
        out.set(src.subarray(p, p + n), op); op += n; bp = (p + n) * 8;
      } else if (type === 1) { fixed(); block(fl, fd); }
      else if (type === 2) {
        var hlit = bits(5) + 257, hdist = bits(5) + 1, hclen = bits(4) + 4, lens = new Uint8Array(320), i;
        for (i = 0; i < hclen; i++) lens[CO[i]] = bits(3);
        var ct = tree(lens, 0, 19), num = 0, all = new Uint8Array(hlit + hdist);
        while (num < hlit + hdist) {
          var s = sym(ct), prev, rep;
          if (s < 16) { all[num++] = s; }
          else {
            if (s === 16) { if (!num) throw new Error('Data zip rusak'); prev = all[num - 1]; rep = 3 + bits(2); }
            else if (s === 17) { prev = 0; rep = 3 + bits(3); }
            else { prev = 0; rep = 11 + bits(7); }
            if (num + rep > hlit + hdist) throw new Error('Data zip rusak');
            while (rep--) all[num++] = prev;
          }
        }
        block(tree(all, 0, hlit), tree(all, hlit, hdist));
      } else throw new Error('Data zip rusak');
    }
    return out.subarray(0, op);
  }
  function utf8(u) { return new TextDecoder('utf-8').decode(u); }
  // zip -> isi berkas *.hzblok (metode simpan 0 atau deflate 8)
  function unzip(u8) {
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), i, eo = -1;
    for (i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eo = i; break; }
    if (eo < 0) throw new Error('Berkas zip tidak dikenali');
    var n = dv.getUint16(eo + 10, true), p = dv.getUint32(eo + 16, true), list = [], k;
    for (k = 0; k < n; k++) {
      if (p + 46 > u8.length || dv.getUint32(p, true) !== 0x02014b50) break;
      var nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
      list.push({ m: dv.getUint16(p + 10, true), cs: dv.getUint32(p + 20, true), lo: dv.getUint32(p + 42, true), name: utf8(u8.subarray(p + 46, p + 46 + nl)) });
      p += 46 + nl + el + cl;
    }
    var pick = null;
    list.forEach(function (e) { if (!pick && /\.hztrip$/i.test(e.name)) pick = e; });
    if (!pick) list.forEach(function (e) { if (!pick && /\.hzblok$/i.test(e.name)) pick = e; });
    if (!pick) list.forEach(function (e) { if (!pick && !/\/$/.test(e.name)) pick = e; });
    if (!pick) throw new Error('Zip kosong');
    var lp = pick.lo;
    if (dv.getUint32(lp, true) !== 0x04034b50) throw new Error('Berkas zip rusak');
    var ds = lp + 30 + dv.getUint16(lp + 26, true) + dv.getUint16(lp + 28, true), raw = u8.subarray(ds, ds + pick.cs);
    if (pick.m === 0) return raw;
    if (pick.m === 8) return inflateRaw(raw);
    throw new Error('Metode zip tidak didukung');
  }

  // ---------- geometri ----------
  function simplify(pts, tolM) { // pts: [[lat,lng],...] cincin tanpa titik penutup; Douglas-Peucker dalam meter
    var n = pts.length; if (n <= 4) return pts;
    var la0 = pts[0][0], kx = 111320 * Math.cos(la0 * Math.PI / 180), ky = 110540, xy = pts.map(function (p) { return [(p[1] - pts[0][1]) * kx, (p[0] - la0) * ky]; });
    var keep = new Uint8Array(n), far = 0, md = -1, i;
    for (i = 1; i < n; i++) { var d0 = xy[i][0] * xy[i][0] + xy[i][1] * xy[i][1]; if (d0 > md) { md = d0; far = i; } }
    keep[0] = 1; keep[far] = 1;
    function seg(a, b) { // a..b (b boleh n = kembali ke titik 0)
      var st = [[a, b]];
      while (st.length) {
        var s = st.pop(), lo = s[0], hi = s[1], A = xy[lo], B = xy[hi % n], dx = B[0] - A[0], dy = B[1] - A[1], L2 = dx * dx + dy * dy, bi = -1, bd = tolM, j;
        for (j = lo + 1; j < hi; j++) {
          var P = xy[j], d;
          if (L2 === 0) d = Math.hypot(P[0] - A[0], P[1] - A[1]);
          else { var t = Math.max(0, Math.min(1, ((P[0] - A[0]) * dx + (P[1] - A[1]) * dy) / L2)); d = Math.hypot(P[0] - (A[0] + t * dx), P[1] - (A[1] + t * dy)); }
          if (d > bd) { bd = d; bi = j; }
        }
        if (bi >= 0) { keep[bi] = 1; st.push([lo, bi], [bi, hi]); }
      }
    }
    seg(0, far); seg(far, n);
    var out = []; for (i = 0; i < n; i++) if (keep[i]) out.push(pts[i]);
    return out.length >= 3 ? out : pts.slice(0, 3);
  }
  function inPoly(lat, lng, p) { // p datar [lat,lng,lat,lng,...]; sinar ke kanan
    var c = false, i, j, n = p.length / 2;
    for (i = 0, j = n - 1; i < n; j = i++) {
      var yi = p[i * 2], xi = p[i * 2 + 1], yj = p[j * 2], xj = p[j * 2 + 1];
      if ((yi > lat) !== (yj > lat) && lng < (xj - xi) * (lat - yi) / (yj - yi) + xi) c = !c;
    }
    return c;
  }
  function labelPt(p, bb) { // titik di dalam poligon untuk nomor: pusat massa; bila di luar, tengah irisan terlebar
    var n = p.length / 2, a = 0, cx = 0, cy = 0, i, j;
    for (i = 0, j = n - 1; i < n; j = i++) {
      var x0 = p[j * 2 + 1], y0 = p[j * 2], x1 = p[i * 2 + 1], y1 = p[i * 2], f = x0 * y1 - x1 * y0;
      a += f; cx += (x0 + x1) * f; cy += (y0 + y1) * f;
    }
    var lat, lng;
    if (Math.abs(a) < 1e-14) { lat = (bb[0] + bb[2]) / 2; lng = (bb[1] + bb[3]) / 2; }
    else { lat = cy / (3 * a); lng = cx / (3 * a); }
    if (inPoly(lat, lng, p)) return [lat, lng];
    var xs = [];
    for (i = 0, j = n - 1; i < n; j = i++) {
      var yi = p[i * 2], xi = p[i * 2 + 1], yj = p[j * 2], xj = p[j * 2 + 1];
      if ((yi > lat) !== (yj > lat)) xs.push((xj - xi) * (lat - yi) / (yj - yi) + xi);
    }
    xs.sort(function (u, v) { return u - v; });
    var best = -1, mid = null;
    for (i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1] - xs[i] > best) { best = xs[i + 1] - xs[i]; mid = (xs[i] + xs[i + 1]) / 2; }
    return mid === null ? [p[0], p[1]] : [lat, mid];
  }

  // ---------- baca isi .hzblok (versi 1 dan 2) ----------
  function bad() { return new Error('Bukan berkas data blok HZ Trip'); }
  function okLL(la, lo) { return typeof la === 'number' && typeof lo === 'number' && isFinite(la) && isFinite(lo) && Math.abs(la) <= 90 && Math.abs(lo) <= 180; }
  function ring(o, ver, q) { // -> [[lat,lng],...] atau null
    var r = [], i, a;
    if (ver === 1) {
      a = o && o.pts; if (!Array.isArray(a) || a.length > MAXP) return null;
      for (i = 0; i < a.length; i++) { var s = a[i]; if (!Array.isArray(s) || !okLL(+s[0], +s[1])) return null; r.push([+s[0], +s[1]]); }
    } else {
      a = o && (o.p || o.pts); if (!Array.isArray(a) || a.length % 2 || a.length / 2 > MAXP) return null;
      var la = 0, lo = 0;
      for (i = 0; i < a.length; i += 2) {
        if (typeof a[i] !== 'number' || typeof a[i + 1] !== 'number') return null;
        la += a[i]; lo += a[i + 1];
        if (!okLL(la / q, lo / q)) return null;
        r.push([la / q, lo / q]);
      }
    }
    if (r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1]) r.pop();
    return r.length >= 3 ? r : null;
  }
  function build(text, size) {
    var j;
    try { j = JSON.parse(text); } catch (e) { throw bad(); }
    if (!j || typeof j !== 'object' || (j.hzblok !== 1 && j.hzblok !== 2) || !Array.isArray(j.blocks)) throw bad();
    var ver = j.hzblok, q = ver === 2 ? (+j.q > 0 ? +j.q : 100000) : 1, blocks = [], i, skip = 0;
    if (j.blocks.length > MAXB) throw new Error('Terlalu banyak blok (maks ' + MAXB + ')');
    for (i = 0; i < j.blocks.length; i++) {
      var b = j.blocks[i], r = ring(b, ver, q);
      if (!r) { skip++; continue; }
      r = simplify(r, TOL);
      var p = [], bb = [90, 180, -90, -180], k;
      for (k = 0; k < r.length; k++) {
        p.push(r[k][0], r[k][1]);
        if (r[k][0] < bb[0]) bb[0] = r[k][0]; if (r[k][1] < bb[1]) bb[1] = r[k][1];
        if (r[k][0] > bb[2]) bb[2] = r[k][0]; if (r[k][1] > bb[3]) bb[3] = r[k][1];
      }
      var nm = String((b && (b.n != null ? b.n : b.name)) || '').replace(/\s+/g, '').slice(0, NMAX);
      blocks.push({ n: nm, p: p, b: bb, c: labelPt(p, bb) });
    }
    if (!blocks.length) throw new Error('Tidak ada blok yang bisa dibaca di berkas ini');
    var mn = j.master && j.master.name != null ? String(j.master.name).slice(0, 60) : '';
    return { name: mn || 'Master', tgl: String(j.tgl || '').slice(0, 20), ver: String(j.ver || '').slice(0, 20), n: blocks.length, skip: skip, size: size || 0, at: Date.now(), blocks: blocks };
  }

  // ---------- penyimpanan (IndexedDB) ----------
  function idb() {
    return new Promise(function (res, rej) {
      try {
        var r = indexedDB.open(DBN, 1);
        r.onupgradeneeded = function () { r.result.createObjectStore('d'); };
        r.onsuccess = function () { res(r.result); };
        r.onerror = function () { rej(r.error || new Error('IndexedDB')); };
      } catch (e) { rej(e); }
    });
  }
  function dbGet() { return idb().then(function (db) { return new Promise(function (res, rej) { var q = db.transaction('d', 'readonly').objectStore('d').get('master'); q.onsuccess = function () { res(q.result || null); }; q.onerror = function () { rej(q.error); }; }); }); }
  function dbPut(v) { return idb().then(function (db) { return new Promise(function (res, rej) { var tx = db.transaction('d', 'readwrite'); tx.objectStore('d').put(v, 'master'); tx.oncomplete = function () { res(); }; tx.onerror = function () { rej(tx.error); }; tx.onabort = function () { rej(tx.error); }; }); }); }
  function changed() { cbs.forEach(function (f) { try { f(); } catch (e) {} }); schedule(); }

  // ---------- gambar di kanvas (hanya blok yang masuk layar) ----------
  function sizeCv(w, h) {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (cv.__w !== w || cv.__h !== h || cv.__d !== dpr) {
      cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); cv.style.width = w + 'px'; cv.style.height = h + 'px';
      cv.__w = w; cv.__h = h; cv.__d = dpr;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function schedule() { if (!cv || raf) return; raf = requestAnimationFrame(function () { raf = 0; draw(); }); }
  function draw() {
    if (!cv || !map) return;
    var sz = map.getSize(), w = sz.x, h = sz.y;
    sizeCv(w, h);
    ctx.clearRect(0, 0, w, h);
    MT.blok.drawn = 0; MT.blok.labels = 0;
    if (!D) return;
    var z = map.getZoom();
    if (z < MINZ) return;
    var nw = map.containerPointToLatLng([0, 0]), se = map.containerPointToLatLng([w, h]);
    var vn = nw.lat, vs = se.lat, vw = nw.lng, ve = se.lng, i, k, vis = [];
    for (i = 0; i < D.blocks.length; i++) {
      var b = D.blocks[i], bb = b.b;
      if (bb[2] < vs || bb[0] > vn || bb[3] < vw || bb[1] > ve) continue;
      vis.push(b);
    }
    MT.blok.drawn = on ? vis.length : 0;
    if (OUTLINE) {
      ctx.beginPath();
      vis.forEach(function (b) {
        var p = b.p, s0 = map.latLngToContainerPoint([p[0], p[1]]), kk;
        ctx.moveTo(s0.x, s0.y);
        for (kk = 2; kk < p.length; kk += 2) { s0 = map.latLngToContainerPoint([p[kk], p[kk + 1]]); ctx.lineTo(s0.x, s0.y); }
        ctx.closePath();
      });
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.lineWidth = 3; ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.lineWidth = 1.2; ctx.stroke();
    }
    if (hl) { // blok hasil pencarian: garis kuning tebal sementara
      var hp = hl.p, hs = map.latLngToContainerPoint([hp[0], hp[1]]);
      ctx.beginPath(); ctx.moveTo(hs.x, hs.y);
      for (k = 2; k < hp.length; k += 2) { hs = map.latLngToContainerPoint([hp[k], hp[k + 1]]); ctx.lineTo(hs.x, hs.y); }
      ctx.closePath(); ctx.strokeStyle = '#000'; ctx.lineWidth = 6; ctx.stroke(); ctx.strokeStyle = '#F5C518'; ctx.lineWidth = 3.5; ctx.stroke();
    }
    if (!on || pdfMode || z < LABZ) return;
    var fs = z >= 19 ? 14 : (z >= 18 ? 13 : 12), rects = [];
    ctx.font = '700 ' + fs + 'px Barlow, Arial, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.fillStyle = '#000';
    for (i = 0; i < vis.length; i++) {
      var v = vis[i]; if (!v.n) continue;
      var c = map.latLngToContainerPoint(v.c);
      if (c.x < 0 || c.y < 0 || c.x > w || c.y > h) continue;
      var tw = ctx.measureText(v.n).width + 4, x0 = c.x - tw / 2, y0 = c.y - fs / 2 - 1, hit = false;
      for (k = 0; k < rects.length; k++) { var r = rects[k]; if (x0 < r[0] + r[2] && x0 + tw > r[0] && y0 < r[1] + r[3] && y0 + fs + 2 > r[1]) { hit = true; break; } }
      if (hit) continue;
      rects.push([x0, y0, tw, fs + 2]);
      ctx.strokeText(v.n, c.x, c.y); ctx.fillText(v.n, c.x, c.y);
    }
    MT.blok.labels = rects.length;
  }

  // ---------- berkas .hztrip (AES-256-GCM; hanya membuka, tidak mengekspor) ----------
  var MK = 'fe63dbcc65555f8c992dc2878110277724fc0330536055745712277a1003a97b';
  function expired() { return new Error('File sudah kedaluwarsa. Pakai file terbaru dari HZ Trip.'); }
  function newer() { return new Error('Berkas dari versi HZ Trip yang lebih baru. Perbarui aplikasi.'); }
  function hexU8(h) { var u = new Uint8Array(h.length / 2), i; for (i = 0; i < u.length; i++) u[i] = parseInt(h.substr(i * 2, 2), 16); return u; }
  function hourKey(hn) {
    var enc = new TextEncoder();
    return crypto.subtle.importKey('raw', hexU8(MK), 'HKDF', false, ['deriveKey']).then(function (k) {
      return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode('HZTRIP-BLOK-v1'), info: enc.encode('hour:' + hn) }, k, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    });
  }
  function gunzip(u) { // gzip = kepala + deflate mentah + 8 byte penutup; memakai inflate sendiri (tanpa DecompressionStream)
    if (u.length < 18 || u[0] !== 0x1f || u[1] !== 0x8b || u[2] !== 8) throw expired();
    var f = u[3], p = 10;
    if (f & 4) p += 2 + (u[p] | (u[p + 1] << 8));
    if (f & 8) { while (p < u.length && u[p++] !== 0); }
    if (f & 16) { while (p < u.length && u[p++] !== 0); }
    if (f & 2) p += 2;
    if (p >= u.length - 8) throw expired();
    return inflateRaw(u.subarray(p, u.length - 8));
  }
  function isHzt(u) { return u && u.length >= 3 && u[0] === 0x48 && u[1] === 0x5A && u[2] === 0x54; }
  function unpack(u8) { // -> Promise<teks JSON>; jam perangkat sekarang, tanpa toleransi
    if (!isHzt(u8) || u8.length < 34) return Promise.reject(expired());
    if (u8[3] !== 1) return Promise.reject(newer());
    if (!(window.crypto && crypto.subtle)) return Promise.reject(new Error('Perangkat ini tidak mendukung pembukaan berkas'));
    var hdr = u8.slice(0, 5), iv = u8.slice(5, 17), ct = u8.slice(17);
    return hourKey(Math.floor(Date.now() / 3600000))
      .then(function (k) { return crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv, additionalData: hdr }, k, ct); })
      .then(function (b) { return new Uint8Array(b); }, function () { throw expired(); })
      .then(function (b) { return hdr[4] === 1 ? gunzip(b) : b; })
      .then(function (b) { return utf8(b); });
  }

  // ---------- impor ----------
  function sniff(u8) { // zip, berkas .hztrip langsung, atau JSON lama yang memuat "hzblok" (ditolak dengan pesan kedaluwarsa)
    if (!u8 || u8.length < 4) return false;
    if (u8[0] === 0x50 && u8[1] === 0x4B) return true;
    if (isHzt(u8)) return true;
    var head = '', i;
    for (i = 0; i < Math.min(u8.length, 300); i++) head += String.fromCharCode(u8[i]);
    return /^\s*\{/.test(head) && /"hzblok"/.test(head);
  }
  function read(u8) { // -> Promise<data blok>
    var raw;
    try { raw = (u8[0] === 0x50 && u8[1] === 0x4B) ? unzip(u8) : u8; } catch (e) { return Promise.reject(e); }
    if (!isHzt(raw)) { // format lama (.hzblok / JSON polos) tidak dipakai lagi
      var head = '', i;
      for (i = 0; i < Math.min(raw.length, 300); i++) head += String.fromCharCode(raw[i]);
      return Promise.reject(/"hzblok"/.test(head) ? expired() : bad());
    }
    return unpack(raw).then(function (text) {
      var d;
      try { d = build(text, u8.length); } catch (e) { throw expired(); } // isi rusak
      return d;
    });
  }
  function confirmSave(d, size) {
    return new Promise(function (res) {
      var msg = 'Master: ' + d.name + '\nJumlah blok: ' + d.n + (d.skip ? ' (' + d.skip + ' dilewati karena rusak)' : '') + (d.tgl ? '\nDiekspor: ' + d.tgl : '') + (size ? '\nUkuran berkas: ' + Math.max(1, Math.round(size / 1024)) + ' KB' : '');
      if (D) msg += '\n\nData blok lama (' + D.name + ', ' + D.n + ' blok) akan diganti.';
      MT.confirm('Simpan data blok', msg, D ? 'Ganti' : 'Simpan', function () {
        D = d; on = true; MT.ls.set(KON, '1'); memOnly = false;
        dbPut(d).then(function () { MT.toast('Data blok tersimpan: ' + d.n + ' blok', 3500); }).catch(function () { memOnly = true; MT.toast('Data blok dipakai, tetapi tidak bisa disimpan permanen di ponsel ini', 6000); }).then(function () { changed(); res(true); });
        changed();
      }, false, function () { res(false); });
    });
  }
  function importBytes(u8) {
    return read(u8).then(function (d) { return confirmSave(d, u8.length); }, function (e) { MT.toast((e && e.message) || 'Berkas blok tidak bisa dibaca', 5000); return false; });
  }
  // dari objek {hzblok:1, master:{name}, blocks:[{name, pts:[[lat,lng],...]}]} (mis. hasil baca PDF)
  function importObj(o) {
    var d;
    try { d = build(JSON.stringify(o), 0); } catch (e) { MT.toast((e && e.message) || 'Data blok tidak bisa dibaca', 5000); return Promise.resolve(false); }
    return confirmSave(d, 0);
  }
  function pick() {
    var inp = $('blokIn'); if (!inp) return;
    inp.value = '';
    inp.onchange = function () {
      var f = this.files && this.files[0]; if (!f) return;
      if (f.size > 20 * 1024 * 1024) { MT.toast('Berkas terlalu besar untuk data blok', 4500); return; }
      f.arrayBuffer().then(function (b) { return importBytes(new Uint8Array(b)); }).catch(function () { MT.toast('Berkas tidak bisa dibaca', 4000); });
    };
    inp.click();
  }
  function fromB64(s) { var b = atob(s), u = new Uint8Array(b.length), i; for (i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }

  MT.blok = {
    drawn: 0, labels: 0,
    has: function () { return !!D; },
    info: function () { return D ? { name: D.name, n: D.n, tgl: D.tgl, size: D.size } : null; },
    isOn: function () { return on; },
    setOn: function (v) { on = !!v; MT.ls.set(KON, on ? '1' : '0'); schedule(); },
    toggle: function () {
      if (!D) { MT.toast('Belum ada data blok. Impor dulu lewat Riwayat atau panel Alat.', 4500); return; }
      MT.blok.setOn(!on); MT.toast(on ? 'Blok ditampilkan' : 'Blok disembunyikan', 1800);
    },
    find: function (lat, lng) {
      if (!D) return '';
      var i; for (i = 0; i < D.blocks.length; i++) { var b = D.blocks[i], bb = b.b; if (lat < bb[0] || lat > bb[2] || lng < bb[1] || lng > bb[3]) continue; if (inPoly(lat, lng, b.p)) return b.n; }
      return '';
    },
    // cari nomor blok (sebagian pun boleh): yang sama persis lebih dulu, lalu awalan, lalu mengandung
    search: function (q) {
      var s = String(q || '').replace(/\s+/g, '').toUpperCase(), r = [], i;
      if (!D || !s) return r;
      for (i = 0; i < D.blocks.length; i++) {
        var nm = D.blocks[i].n.toUpperCase(), rank = nm === s ? 0 : (nm.indexOf(s) === 0 ? 1 : (nm.indexOf(s) > 0 ? 2 : 9));
        if (rank < 9) r.push({ n: D.blocks[i].n, r: rank, i: i });
      }
      r.sort(function (a, c) { return a.r - c.r || (a.n < c.n ? -1 : a.n > c.n ? 1 : 0); });
      return r.slice(0, 30);
    },
    // terbang ke blok nomor ke-i dan tandai sebentar
    fly: function (i, mp) {
      var bl = D && D.blocks[i]; if (!bl || !mp) return false;
      if (!on) MT.blok.setOn(true);
      hl = bl; clearTimeout(hlT); hlT = setTimeout(function () { hl = null; schedule(); }, 8000);
      mp.fitBounds([[bl.b[0], bl.b[1]], [bl.b[2], bl.b[3]]], { padding: [60, 60], maxZoom: 19 });
      schedule();
      return true;
    },
    pick: pick, importBytes: importBytes, importObj: importObj,
    setPdfMode: function (v) { pdfMode = !!v; schedule(); },
    // garis luar semua blok: [[selatan, barat], [utara, timur]] atau null bila belum ada data blok
    extent: function () {
      if (!D || !D.blocks || !D.blocks.length) return null;
      var s = 90, w = 180, n = -90, e = -180, i, b;
      for (i = 0; i < D.blocks.length; i++) { b = D.blocks[i].b; if (b[0] < s) s = b[0]; if (b[1] < w) w = b[1]; if (b[2] > n) n = b[2]; if (b[3] > e) e = b[3]; }
      return [[s, w], [n, e]];
    },
    nmax: NMAX, sniff: sniff, fromB64: fromB64,
    onChange: function (f) { cbs.push(f); },
    attach: function (m) {
      if (map === m) return;
      map = m; cv = document.createElement('canvas'); cv.id = 'blokCv';
      cv.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;z-index:450';
      ctx = cv.getContext('2d');
      m.getContainer().appendChild(cv);
      m.on('move', schedule); m.on('moveend', schedule); m.on('resize', schedule); m.on('zoomend', function () { cv.style.visibility = 'visible'; schedule(); });
      m.on('zoomstart', function () { if (!m._mtFly) cv.style.visibility = 'hidden'; });
      schedule();
    },
    redraw: draw,
    __test: { inflateRaw: inflateRaw, unzip: unzip, simplify: simplify, build: build }
  };

  dbGet().then(function (v) { if (v && v.blocks && !D) { D = v; changed(); } }).catch(function () {});
  MT.initBlok = function () {
    MT.tools.add({ id: 'blok', o: 70, label: 'Blok', icon: '<path d="M4 5h7v7H4zM13 5h7v4h-7zM13 11h7v8h-7zM4 14h7v5H4z"/>', on: function () { return !!D && on; }, run: MT.blok.toggle });
    var b = $('blokImp'); if (b) b.onclick = pick;
  };
})();
