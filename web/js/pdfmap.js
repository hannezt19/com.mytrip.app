/* My Trip - satu peta PDF ber-geo (GeoPDF ArcGIS). Dipasang otomatis dari koordinat tertanam, tanpa kalibrasi.
 * Bagian di luar poligon (tanpa isi peta) dipangkas otomatis. Disimpan sebagai kotak gambar di IndexedDB. */
(function (root) {
  'use strict';
  var MT = root.MT, TS = 1024, DBN = 'mtpdf', ST = 'd', dbp = null, cur = null, LayerCls = null;

  function db() {
    if (dbp) return dbp;
    dbp = new Promise(function (res, rej) {
      var r = indexedDB.open(DBN, 1);
      r.onupgradeneeded = function () { r.result.createObjectStore(ST); };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
    return dbp;
  }
  function put(k, v) { return db().then(function (d) { return new Promise(function (res, rej) { var tx = d.transaction(ST, 'readwrite'); tx.objectStore(ST).put(v, k); tx.oncomplete = res; tx.onerror = function () { rej(tx.error); }; }); }); }
  function get(k) { return db().then(function (d) { return new Promise(function (res) { var q = d.transaction(ST, 'readonly').objectStore(ST).get(k); q.onsuccess = function () { res(q.result || null); }; q.onerror = function () { res(null); }; }); }); }
  function clearAll() { return db().then(function (d) { return new Promise(function (res) { var tx = d.transaction(ST, 'readwrite'); tx.objectStore(ST).clear(); tx.oncomplete = res; tx.onerror = res; }); }); }

  function loadLib() {
    if (root.pdfjsLib) return Promise.resolve(root.pdfjsLib);
    return new Promise(function (res, rej) {
      var s = document.createElement('script');
      s.src = 'vendor/pdf.min.js';
      s.onload = function () { root.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js'; res(root.pdfjsLib); };
      s.onerror = function () { rej(new Error('Pustaka PDF tidak ditemukan')); };
      document.head.appendChild(s);
    });
  }
  function pfx(m) { return m && m.gen ? m.gen + '|' : ''; }
  // hapus semua kunci tile yang bukan milik generasi `keep` ('' = lama tanpa awalan, null = hapus semua)
  function sweepKeys(keep) {
    return db().then(function (d) { return new Promise(function (res) {
      var tx = d.transaction(ST, 'readwrite'), os = tx.objectStore(ST), rq = os.openCursor();
      rq.onsuccess = function () {
        var c = rq.result; if (!c) return;
        var k = String(c.key);
        if (k !== 'meta') {
          var mine = keep === null ? false : (keep ? k.indexOf(keep + '|') === 0 : k.indexOf('t|') === 0);
          if (!mine) c.delete();
        }
        c.continue();
      };
      tx.oncomplete = res; tx.onerror = res; tx.onabort = res;
    }); });
  }

  function levelsFor(W, H) {
    var out = [], lv = 0;
    for (;;) {
      var d = Math.pow(2, lv), w = Math.ceil(W / d), h = Math.ceil(H / d);
      out.push({ w: w, h: h, cols: Math.ceil(w / TS), rows: Math.ceil(h / TS) });
      if (Math.max(w, h) <= TS) break;
      lv++;
    }
    return out;
  }

  // ---------- baca koordinat tertanam ----------
  function nums(s) { return (s.match(/-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?/g) || []).map(Number); }
  function utmToLL(E, N, zone, south) {
    var a = 6378137, f = 1 / 298.257223563, k0 = 0.9996, e2 = f * (2 - f), ep2 = e2 / (1 - e2), R = Math.PI / 180;
    var x = E - 500000, y = south ? N - 10000000 : N, M = y / k0;
    var mu = M / (a * (1 - e2 / 4 - 3 * e2 * e2 / 64 - 5 * e2 * e2 * e2 / 256)), e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
    var p1 = mu + (3 * e1 / 2 - 27 * Math.pow(e1, 3) / 32) * Math.sin(2 * mu) + (21 * e1 * e1 / 16 - 55 * Math.pow(e1, 4) / 32) * Math.sin(4 * mu) + (151 * Math.pow(e1, 3) / 96) * Math.sin(6 * mu) + (1097 * Math.pow(e1, 4) / 512) * Math.sin(8 * mu);
    var s = Math.sin(p1), c = Math.cos(p1), t = Math.tan(p1), N1 = a / Math.sqrt(1 - e2 * s * s), T1 = t * t, C1 = ep2 * c * c, R1 = a * (1 - e2) / Math.pow(1 - e2 * s * s, 1.5), D = x / (N1 * k0);
    var lat = p1 - (N1 * t / R1) * (D * D / 2 - (5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ep2) * Math.pow(D, 4) / 24 + (61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * ep2 - 3 * C1 * C1) * Math.pow(D, 6) / 720);
    var lon = ((zone - 1) * 6 - 180 + 3) * R + (D - (1 + 2 * T1 + C1) * Math.pow(D, 3) / 6 + (5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * ep2 + 24 * T1 * T1) * Math.pow(D, 5) / 120) / c;
    return [lat / R, lon / R];
  }
  // cari semua blok /GPTS dalam satu teks, pasangkan dengan /BBox terdekat
  function scanText(txt) {
    var out = [], re = /\/GPTS\s*\[([^\]]*)\]/g, m;
    var bi = [], rb = /\/BBox\s*\[([^\]]*)\]/g, q;
    while ((q = rb.exec(txt))) { var bn = nums(q[1]); if (bn.length === 4) bi.push({ at: q.index, b: bn }); }
    var zone = 48, south = true, w = /UTM[_ ]*Zone[_ ]*(\d{1,2})\s*([NS])?/i.exec(txt) || /EPSG[:\/ ]*32([67])(\d\d)/.exec(txt);
    if (w && /^[67]$/.test(w[1]) && w[2] && w[2].length === 2) { south = w[1] === '7'; zone = +w[2]; }
    else if (w) { zone = +w[1]; if (w[2]) south = /S/i.test(w[2]); }
    while ((m = re.exec(txt))) {
      var gp = nums(m[1]), lm = /\/LPTS\s*\[([^\]]*)\]/.exec(txt.slice(Math.max(0, m.index - 2500), m.index + 2500)), lp = lm ? nums(lm[1]) : [0, 0, 0, 1, 1, 1, 1, 0];
      if (gp.length < 6 || gp.length % 2 || lp.length !== gp.length) continue;
      var best = null;
      bi.forEach(function (x) { if (!best || Math.abs(x.at - m.index) < Math.abs(best.at - m.index)) best = x; });
      if (!best) continue;
      out.push({ gp: gp, lp: lp, bbox: best.b, zone: zone, south: south, geographic: gp.every(function (v, i) { return i % 2 ? Math.abs(v) <= 180 : Math.abs(v) <= 90; }) });
    }
    return out;
  }
  function inflate(u8) {
    if (typeof DecompressionStream === 'undefined') return Promise.resolve('');
    return new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer().then(function (b) { return new TextDecoder('latin1').decode(b); }).catch(function () { return ''; });
  }
  function readGeo(buf) {
    var txt = new TextDecoder('latin1').decode(buf), found = scanText(txt);
    if (found.length) return Promise.resolve(found);
    // ArcGIS sering memampatkan objek: cari di dalam aliran terkompresi
    var u8 = new Uint8Array(buf), jobs = [], re = /stream\r?\n/g, m, n = 0;
    while ((m = re.exec(txt)) && n < 400) {
      var s = m.index + m[0].length, e = txt.indexOf('endstream', s);
      if (e < 0) break;
      if (e - s > 40 && e - s < 4000000 && u8[s] === 0x78) { jobs.push(u8.subarray(s, e)); n++; }
      re.lastIndex = e;
    }
    var all = [], i = 0;
    function nx() {
      if (i >= jobs.length) return Promise.resolve(all);
      return inflate(jobs[i++]).then(function (t) { if (t && t.indexOf('/GPTS') >= 0) all = all.concat(scanText(t)); return nx(); });
    }
    return nx();
  }

  // ---------- kuadrat terkecil ----------
  function det3(m) { return m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]); }
  function fitAff(P) {
    var n = P.length, su = 0, sv = 0, suu = 0, suv = 0, svv = 0, sX = 0, sY = 0, suX = 0, svX = 0, suY = 0, svY = 0;
    P.forEach(function (p) { su += p.u; sv += p.v; suu += p.u * p.u; suv += p.u * p.v; svv += p.v * p.v; sX += p.X; sY += p.Y; suX += p.u * p.X; svX += p.v * p.X; suY += p.u * p.Y; svY += p.v * p.Y; });
    var Mx = [[suu, suv, su], [suv, svv, sv], [su, sv, n]], d = det3(Mx);
    if (Math.abs(d) < 1e-9) return null;
    function sol(r) { var o = []; for (var k = 0; k < 3; k++) { var m = Mx.map(function (row) { return row.slice(); }); for (var i = 0; i < 3; i++) m[i][k] = r[i]; o.push(det3(m) / d); } return o; }
    var a = sol([suX, svX, sX]), b = sol([suY, svY, sY]);
    return { A: a[0], B: a[1], C: a[2], D: b[0], E: b[1], F: b[2] };
  }
  // pasang koordinat: piksel gambar (u,v) dihitung terhadap BBox, skala s
  function geoAffine(g, s) {
    var bx0 = Math.min(g.bbox[0], g.bbox[2]), bx1 = Math.max(g.bbox[0], g.bbox[2]), by0 = Math.min(g.bbox[1], g.bbox[3]), by1 = Math.max(g.bbox[1], g.bbox[3]);
    var n = g.gp.length / 2, res = null;
    [false, true].forEach(function (down) {
      if (res) return;
      var P = [], i;
      for (i = 0; i < n; i++) {
        var lx = g.lp[2 * i], ly = g.lp[2 * i + 1], x = bx0 + lx * (bx1 - bx0), y = down ? by1 - ly * (by1 - by0) : by0 + ly * (by1 - by0);
        var a = g.gp[2 * i], b = g.gp[2 * i + 1], ll;
        if (g.geographic) ll = [a, b]; else if (a > 1e6 && b < 1e6) ll = utmToLL(b, a, g.zone, g.south); else ll = utmToLL(a, b, g.zone, g.south);
        var q = L.CRS.EPSG3857.project(L.latLng(ll[0], ll[1]));
        P.push({ u: (x - bx0) * s, v: (by1 - y) * s, X: q.x, Y: q.y });
      }
      var af = fitAff(P);
      // peta menghadap utara: ke kanan = timur (A>0), ke bawah = selatan (E<0)
      if (af && af.A > 0 && af.E < 0) res = af;
    });
    return res;
  }

  // ---------- pangkas otomatis ----------
  function inkGrid(blob) {
    return createImageBitmap(blob).then(function (bm) {
      var w = bm.width, h = bm.height, cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      var cx = cv.getContext('2d', { willReadFrequently: true }); cx.fillStyle = '#fff'; cx.fillRect(0, 0, w, h); cx.drawImage(bm, 0, 0); bm.close();
      var d = cx.getImageData(0, 0, w, h).data, gw = Math.ceil(w / 2), gh = Math.ceil(h / 2), g = new Uint8Array(gw * gh), x, y;
      for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
        var i = (y * w + x) * 4, r = d[i], gg = d[i + 1], b = d[i + 2], mn = r < gg ? (r < b ? r : b) : (gg < b ? gg : b);
        if (255 - mn > 24) g[(y >> 1) * gw + (x >> 1)] = 1; // bukan putih kertas
      }
      var out = new Uint8Array(gw * gh);
      for (y = 0; y < gh; y++) for (x = 0; x < gw; x++) {
        if (!g[y * gw + x]) continue;
        var n = 0;
        for (var dy = -2; dy <= 2; dy++) for (var dx = -2; dx <= 2; dx++) { var xx = x + dx, y2 = y + dy; if (xx >= 0 && y2 >= 0 && xx < gw && y2 < gh && g[y2 * gw + xx]) n++; }
        if (n >= 4) out[y * gw + x] = 1;
      }
      return { gw: gw, gh: gh, ink: out };
    });
  }
  function dilate(src, gw, gh, r) {
    var a = new Uint8Array(gw * gh), b = new Uint8Array(gw * gh), x, y, ps = new Int32Array(Math.max(gw, gh) + 1);
    for (y = 0; y < gh; y++) { ps[0] = 0; for (x = 0; x < gw; x++) ps[x + 1] = ps[x] + src[y * gw + x]; for (x = 0; x < gw; x++) a[y * gw + x] = ps[Math.min(gw, x + r + 1)] - ps[Math.max(0, x - r)] > 0 ? 1 : 0; }
    for (x = 0; x < gw; x++) { ps[0] = 0; for (y = 0; y < gh; y++) ps[y + 1] = ps[y] + a[y * gw + x]; for (y = 0; y < gh; y++) b[y * gw + x] = ps[Math.min(gh, y + r + 1)] - ps[Math.max(0, y - r)] > 0 ? 1 : 0; }
    return b;
  }
  function cropMask(G) {
    var gw = G.gw, gh = G.gh, dl = dilate(G.ink, gw, gh, Math.max(1, Math.round(0.01 * Math.max(gw, gh)))), i, x, y, any = false;
    for (i = 0; i < dl.length; i++) if (dl[i]) { any = true; break; }
    if (!any) return null;
    var out = new Uint8Array(gw * gh), st = [];
    function push(xx, yy) { var k = yy * gw + xx; if (!dl[k] && !out[k]) { out[k] = 1; st.push(k); } }
    for (x = 0; x < gw; x++) { push(x, 0); push(x, gh - 1); }
    for (y = 0; y < gh; y++) { push(0, y); push(gw - 1, y); }
    while (st.length) { var k = st.pop(), cx = k % gw, cy = (k - cx) / gw; if (cx > 0) push(cx - 1, cy); if (cx < gw - 1) push(cx + 1, cy); if (cy > 0) push(cx, cy - 1); if (cy < gh - 1) push(cx, cy + 1); }
    var cv = document.createElement('canvas'); cv.width = gw; cv.height = gh;
    var c2 = cv.getContext('2d'), im = c2.createImageData(gw, gh);
    for (i = 0; i < out.length; i++) im.data[i * 4 + 3] = out[i] ? 255 : 0; // 255 = dibuang
    c2.putImageData(im, 0, 0);
    return cv.toDataURL('image/png');
  }

  // ---------- impor ----------
  function importPdf(file, onProg, opt) {
    opt = opt || {};
    var prog = onProg || function () {}, thr = opt.replace ? 0.8 : 1, gen = 'g' + Date.now().toString(36), old = cur, committed = false;
    return file.arrayBuffer().then(function (buf) {
      return readGeo(buf).then(function (geos) {
        if (!geos.length) throw new Error('PDF ini tidak memuat koordinat (bukan GeoPDF). Ekspor dari ArcGIS dengan opsi "Sertakan informasi geospasial".');
        geos.sort(function (a, b) { return Math.abs((b.bbox[2] - b.bbox[0]) * (b.bbox[3] - b.bbox[1])) - Math.abs((a.bbox[2] - a.bbox[0]) * (a.bbox[3] - a.bbox[1])); });
        return loadLib().then(function (lib) {
          return lib.getDocument({ data: new Uint8Array(buf) }).promise.then(function (doc) {
            return doc.getPage(1).then(function (page) {
              if (page.rotate) throw new Error('Halaman PDF diputar, belum didukung');
              var g = geos[0], pv = page.view;
              var bx0 = Math.min(g.bbox[0], g.bbox[2]), bx1 = Math.max(g.bbox[0], g.bbox[2]), by0 = Math.min(g.bbox[1], g.bbox[3]), by1 = Math.max(g.bbox[1], g.bbox[3]);
              bx0 = Math.max(bx0, pv[0]); by0 = Math.max(by0, pv[1]); bx1 = Math.min(bx1, pv[2]); by1 = Math.min(by1, pv[3]);
              g.bbox = [bx0, by0, bx1, by1];
              // BBox yang dipakai: ukuran sebenarnya di halaman (setelah dipotong tepi halaman)
              var pw = bx1 - bx0, ph = by1 - by0;
              if (pw < 10 || ph < 10) throw new Error('Area peta pada PDF tidak valid');
              var s = 8192 / Math.max(pw, ph), W = Math.round(pw * s), H = Math.round(ph * s);
              s = W / pw;
              var af = geoAffine(g, s);
              if (!af) throw new Error('Koordinat di PDF tidak bisa dipakai (peta tidak menghadap utara atau sistem koordinat tidak dikenal)');
              var levels = levelsFor(W, H), jobs = [], total = 0;
              // tingkat kasar dulu (jadi latar), baru yang halus
              for (var lv0 = levels.length - 1; lv0 >= 0; lv0--) { var l0 = levels[lv0]; for (var ty0 = 0; ty0 < l0.rows; ty0++) for (var tx0 = 0; tx0 < l0.cols; tx0++) { jobs.push([lv0, tx0, ty0]); total++; } }
              var cv = document.createElement('canvas'), ctx = cv.getContext('2d'), bytes = 0, done = 0, lastBlob = null;
              function next(k) {
                if (k >= jobs.length) return Promise.resolve();
                var j = jobs[k], lv = j[0], tx = j[1], ty = j[2], l = levels[lv], d = Math.pow(2, lv);
                var tw = Math.min(TS, l.w - tx * TS), th = Math.min(TS, l.h - ty * TS), sc = s / d;
                cv.width = tw; cv.height = th; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, tw, th);
                var vp = page.getViewport({ scale: sc, offsetX: sc * (pv[0] - bx0) - tx * TS, offsetY: sc * (by1 - pv[3]) - ty * TS });
                return page.render({ canvasContext: ctx, viewport: vp, background: '#ffffff' }).promise.then(function () {
                  return new Promise(function (res, rej) { cv.toBlob(function (b) { b ? res(b) : rej(new Error('Gagal membuat gambar')); }, 'image/png'); });
                }).then(function (b) {
                  if (b.size <= 700000) return b;
                  return new Promise(function (res, rej) { cv.toBlob(function (b2) { b2 ? res(b2) : rej(new Error('Gagal membuat gambar')); }, 'image/jpeg', 0.86); });
                }).then(function (blob) {
                  bytes += blob.size;
                  if (lv === levels.length - 1) lastBlob = blob;
                  return put(gen + '|t|' + lv + '|' + tx + '|' + ty, blob);
                }).then(function () {
                  done++; prog(done / total * 0.95);
                  var p = k === 0 ? inkGrid(lastBlob).then(function (G) { var mask = cropMask(G); mk = mask ? { mask: mask, w: G.gw, h: G.gh } : null; }) : Promise.resolve();
                  p = p.then(function () { if (!committed && done / total >= thr && done < total) return commit(true); });
                  return p.then(function () { return new Promise(function (r) { setTimeout(r, opt.replace ? 25 : 0); }); });
                }).then(function () { return next(k + 1); });
              }
              var mk = null;
              function metaNow(partial) { return { name: file.name || 'peta.pdf', gen: gen, W: W, H: H, levels: levels, aff: af, bytes: bytes, at: Date.now(), partial: !!partial, crop: mk }; }
              // pindah ke peta baru (cache lama dihapus setelah peta baru siap)
              function commit(partial) {
                var meta = metaNow(partial);
                return put('meta', meta).then(function () { committed = true; cur = meta; return sweepKeys(gen); }).then(function () { if (opt.onCommit) opt.onCommit(meta); });
              }
              // tile kasar (satu keping) dibuat dulu, dari situ batas isi peta dihitung
              return next(0).then(function () {
                return commit(false).then(function () { prog(1); return cur; });
              });
            });
          }).then(function (m) { return m; });
        });
      });
    }).catch(function (e) {
      // gagal: peta lama (kalau sudah pindah ke yang baru, yang baru) tetap utuh, sisa tile generasi ini dibuang
      return sweepKeys(committed ? gen : (old ? (old.gen || '') : null)).then(function () { throw e; });
    });
  }

  // ---------- lapisan canvas ----------
  function layerClass() {
    if (LayerCls) return LayerCls;
    var PAD = 0.3;
    LayerCls = L.Layer.extend({
      initialize: function (meta) {
        this.meta = meta; this._bm = {}; this._ord = []; this._pend = {}; this._raf = 0;
        var a = meta.aff; this._toLL = function (u, v) { return L.CRS.EPSG3857.unproject(L.point(a.A * u + a.B * v + a.C, a.D * u + a.E * v + a.F)); };
      },
      onAdd: function (map) {
        if (!map.getPane('ovlPane')) { var p = map.createPane('ovlPane'); p.style.zIndex = 250; p.style.pointerEvents = 'none'; }
        var c = this._canvas = L.DomUtil.create('canvas', 'leaflet-zoom-animated');
        c.style.pointerEvents = 'none';
        map.getPane('ovlPane').appendChild(c);
        this._update();
      },
      onRemove: function () {
        L.DomUtil.remove(this._canvas); this._canvas = null;
        for (var k in this._bm) { try { this._bm[k].close(); } catch (e) {} }
        this._bm = {}; this._ord = []; this._pend = {};
        if (this._cropBm) { try { this._cropBm.close(); } catch (e) {} this._cropBm = null; }
        if (this._raf) { cancelAnimationFrame(this._raf); this._raf = 0; }
      },
      getEvents: function () { return { moveend: this._update, resize: this._update, viewreset: this._update, zoomanim: this._animZoom, move: this._flyFrame }; },
      // animasi terbang (flyTo) tidak memicu zoomanim: gambar ulang tiap frame agar peta ikut bergerak
      _flyFrame: function () { var me = this; if (!me._map || !me._map._mtFly || me._flyRaf) return; me._flyRaf = requestAnimationFrame(function () { me._flyRaf = 0; if (me._canvas && me._map && me._map._mtFly) me._update(); }); },
      _animZoom: function (e) {
        if (!this._center || !this._canvas || !this._map) return;
        var m = this._map, scale = m.getZoomScale(e.zoom, this._zoom), viewHalf = m.getSize().multiplyBy(0.5 + PAD),
          cur2 = m.project(this._center, e.zoom), off = viewHalf.multiplyBy(-scale).add(cur2).subtract(m._getNewPixelOrigin(e.center, e.zoom));
        L.DomUtil.setTransform(this._canvas, off, scale);
      },
      _update: function () {
        if (!this._canvas || !this._map) return;
        var m = this._map, size = m.getSize(), min = m.containerPointToLayerPoint(size.multiplyBy(-PAD)).round(), sz = size.multiplyBy(1 + PAD * 2).round();
        this._min = min; this._center = m.getCenter(); this._zoom = m.getZoom();
        this._canvas.width = sz.x; this._canvas.height = sz.y;
        L.DomUtil.setPosition(this._canvas, min);
        this._draw();
      },
      _redraw: function () { var me = this; if (me._raf) return; me._raf = requestAnimationFrame(function () { me._raf = 0; if (me._canvas) me._draw(); }); },
      _need: function (key) {
        var me = this;
        if (this._pend[key]) return;
        this._pend[key] = 1;
        get(pfx(me.meta) + 't|' + key).then(function (blob) {
          if (!blob || !me._canvas) { delete me._pend[key]; return null; }
          return createImageBitmap(blob);
        }).then(function (bm) {
          if (!bm) return;
          delete me._pend[key];
          if (!me._canvas) { bm.close(); return; }
          me._bm[key] = bm; me._ord.push(key);
          while (me._ord.length > 48) { var o = me._ord.shift(); try { me._bm[o].close(); } catch (e) {} delete me._bm[o]; }
          me._redraw();
        }).catch(function () { delete me._pend[key]; });
      },
      _draw: function () {
        var c = this._canvas, m = this._map, meta = this.meta;
        if (!c || !m) return;
        var ctx = c.getContext('2d');
        ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, c.width, c.height);
        var min = this._min, W = meta.W, H = meta.H, me = this;
        function pt(u, v) { var p = m.latLngToLayerPoint(me._toLL(u, v)); return { x: p.x - min.x, y: p.y - min.y }; }
        var p0 = pt(0, 0), p1 = pt(W, 0), p2 = pt(0, H);
        var sx = Math.hypot(p1.x - p0.x, p1.y - p0.y) / W, sy = Math.hypot(p2.x - p0.x, p2.y - p0.y) / H, s = Math.max(sx, sy);
        if (!isFinite(s) || s <= 0) return;
        var maxLv = meta.levels.length - 1, lv = Math.min(maxLv, Math.max(0, Math.floor(Math.log(1 / s) / Math.LN2)));
        function drawLevel(L1) {
          var l = meta.levels[L1], ax = (p1.x - p0.x) / l.w, ay = (p1.y - p0.y) / l.w, bx = (p2.x - p0.x) / l.h, by = (p2.y - p0.y) / l.h;
          ctx.setTransform(ax, ay, bx, by, p0.x, p0.y);
          for (var ty = 0; ty < l.rows; ty++) for (var tx = 0; tx < l.cols; tx++) {
            var x0 = tx * TS, y0 = ty * TS, x1 = Math.min(l.w, x0 + TS), y1 = Math.min(l.h, y0 + TS);
            var xs = [x0, x1, x0, x1], ys = [y0, y0, y1, y1], mnx = 1e9, mxx = -1e9, mny = 1e9, mxy = -1e9;
            for (var q = 0; q < 4; q++) {
              var X = ax * xs[q] + bx * ys[q] + p0.x, Y = ay * xs[q] + by * ys[q] + p0.y;
              if (X < mnx) mnx = X; if (X > mxx) mxx = X; if (Y < mny) mny = Y; if (Y > mxy) mxy = Y;
            }
            if (mxx < 0 || mxy < 0 || mnx > c.width || mny > c.height) continue;
            var key = L1 + '|' + tx + '|' + ty, bm = me._bm[key];
            if (bm) ctx.drawImage(bm, x0, y0, x1 - x0 + 0.6, y1 - y0 + 0.6); else me._need(key);
          }
        }
        if (lv < maxLv) drawLevel(maxLv);
        drawLevel(lv);
        var cr = meta.crop;
        if (cr && cr.mask) {
          if (!me._cropBm && !me._cropLoad) {
            me._cropLoad = 1;
            var im = new Image();
            im.onload = function () { createImageBitmap(im).then(function (bm) { if (!me._canvas) { bm.close(); return; } me._cropBm = bm; me._redraw(); }); };
            im.src = cr.mask;
          }
          if (me._cropBm) {
            ctx.setTransform((p1.x - p0.x) / W, (p1.y - p0.y) / W, (p2.x - p0.x) / H, (p2.y - p0.y) / H, p0.x, p0.y);
            ctx.globalCompositeOperation = 'destination-out'; ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(me._cropBm, 0, 0, W, H);
            ctx.globalCompositeOperation = 'source-over';
          }
        }
        ctx.setTransform(1, 0, 0, 1, 0, 0);
      }
    });
    return LayerCls;
  }

  function bounds(meta) {
    var a = meta.aff, pts = [[0, 0], [meta.W, 0], [0, meta.H], [meta.W, meta.H]].map(function (p) {
      return L.CRS.EPSG3857.unproject(L.point(a.A * p[0] + a.B * p[1] + a.C, a.D * p[0] + a.E * p[1] + a.F));
    });
    return L.latLngBounds(pts);
  }

  MT.pdf = {
    ready: get('meta').then(function (m) { cur = m; return m; }).catch(function () { cur = null; return null; }),
    has: function () { return !!cur; },
    info: function () { return cur; },
    import: function (f, onProg) { return importPdf(f, onProg, { replace: false }); },
    replace: function (f, onProg, onCommit) { return importPdf(f, onProg, { replace: true, onCommit: onCommit }); },
    remove: function () { cur = null; return clearAll(); },
    layer: function () { return cur ? new (layerClass())(cur) : null; },
    lib: loadLib,
    geo: { readGeo: readGeo, geoAffine: geoAffine },
    bounds: function () { return cur ? bounds(cur) : null; }
  };
})(window);
