/* My Trip - buat data blok langsung dari PDF peta yang terpasang:
 *  1. baca layer PDF, pengguna memilih layer garis blok
 *  2. cari nomor blok (pola 00/00, 000/000a, 000 AA 000a, ...) dari teks PDF
 *  3. garis blok digambar jadi bitmap, lalu diisi dari titik nomor blok -> poligon
 *  4. laporan + periksa, lalu simpan sebagai data blok (nama tanpa spasi, maks 10 karakter)
 * Juga menyimpan salinan PDF terpasang (MT.pdfsrc) supaya tidak perlu memilih PDF lagi. */
(function () {
  'use strict';
  var MT = window.MT, $ = MT.$, RM = 6378137, TS = 1024;
  var PAT = [/^\d{2,3}\/\d{2,3}[A-Za-z]?$/, /^\d{2,3}[A-Za-z]{2}\d{2,3}[A-Za-z]?$/];
  var running = false, cancelled = false;

  function okName(s) { return s.length <= 10 && PAT.some(function (r) { return r.test(s); }); }

  // ---------- salinan PDF terpasang ----------
  var sdb = null;
  function sidb() {
    if (sdb) return sdb;
    sdb = new Promise(function (res, rej) {
      try {
        var r = indexedDB.open('mt_pdfsrc', 1);
        r.onupgradeneeded = function () { r.result.createObjectStore('f'); };
        r.onsuccess = function () { res(r.result); };
        r.onerror = function () { rej(r.error); };
      } catch (e) { rej(e); }
    });
    return sdb;
  }
  function sput(k, v) { return sidb().then(function (d) { return new Promise(function (res, rej) { var tx = d.transaction('f', 'readwrite'); tx.objectStore('f').put(v, k); tx.oncomplete = res; tx.onerror = function () { rej(tx.error); }; }); }); }
  function sget(k) { return sidb().then(function (d) { return new Promise(function (res) { var q = d.transaction('f', 'readonly').objectStore('f').get(k); q.onsuccess = function () { res(q.result || null); }; q.onerror = function () { res(null); }; }); }); }
  function nat() { return MT.native && !MT.isMock && MT.P && MT.P.keepPdf; }
  MT.pdfsrc = {
    // PDF yang baru dipilih (belum dipakai)
    save: function (f) { return (nat() ? MT.P.keepPdf() : sput('new', { blob: f, name: f.name })).catch(function () {}); },
    // peta baru sudah dipakai: salinan baru jadi salinan resmi
    commit: function () {
      if (nat()) return MT.P.commitPdf().catch(function () {});
      return sget('new').then(function (v) { return v ? sput('cur', v) : null; }).catch(function () {});
    },
    get: function () {
      if (nat()) {
        var C = window.Capacitor, fsP = C && C.Plugins && C.Plugins.Filesystem;
        return MT.P.pdfSource().then(function (r) {
          if (!r || !r.has || !fsP) return null;
          return fsP.getUri({ path: r.path, directory: 'DATA' }).then(function (u) { return fetch(C.convertFileSrc(u.uri)); })
            .then(function (x) { if (!x.ok) throw new Error('baca'); return x.blob(); })
            .then(function (b) { var i = MT.pdf.info(); return new File([b], (i && i.name) || 'peta.pdf', { type: 'application/pdf' }); });
        }).catch(function () { return null; });
      }
      return sget('cur').then(function (v) { return v ? new File([v.blob], v.name || 'peta.pdf', { type: 'application/pdf' }) : null; }).catch(function () { return null; });
    }
  };

  // ---------- bantu ----------
  function bget(a, i) { return (a[i >> 3] >> (i & 7)) & 1; }
  function bset(a, i) { a[i >> 3] |= 1 << (i & 7); }
  function bclr(a, i) { a[i >> 3] &= ~(1 << (i & 7)); }
  function unproj(X, Y) { return [(2 * Math.atan(Math.exp(Y / RM)) - Math.PI / 2) * 180 / Math.PI, X / RM * 180 / Math.PI]; }
  function tick() { return new Promise(function (r) { setTimeout(r, 0); }); }
  function chk() { if (cancelled) throw new Error('Dibatalkan'); }

  // posisi gambar (u,v) pada skala s -> lat,lng
  function llOf(af, u, v) { return unproj(af.A * u + af.B * v + af.C, af.D * u + af.E * v + af.F); }

  // ---------- georeferensi: sama persis dengan pemasangan peta ----------
  function geoSetup(buf, page) {
    return MT.pdf.geo.readGeo(buf).then(function (geos) {
      if (!geos.length) throw new Error('PDF ini tidak memuat koordinat');
      geos.sort(function (a, b) { return Math.abs((b.bbox[2] - b.bbox[0]) * (b.bbox[3] - b.bbox[1])) - Math.abs((a.bbox[2] - a.bbox[0]) * (a.bbox[3] - a.bbox[1])); });
      var g = geos[0], pv = page.view;
      var bx0 = Math.min(g.bbox[0], g.bbox[2]), bx1 = Math.max(g.bbox[0], g.bbox[2]), by0 = Math.min(g.bbox[1], g.bbox[3]), by1 = Math.max(g.bbox[1], g.bbox[3]);
      bx0 = Math.max(bx0, pv[0]); by0 = Math.max(by0, pv[1]); bx1 = Math.min(bx1, pv[2]); by1 = Math.min(by1, pv[3]);
      g.bbox = [bx0, by0, bx1, by1];
      var pw = bx1 - bx0, ph = by1 - by0;
      if (pw < 10 || ph < 10) throw new Error('Area peta pada PDF tidak valid');
      var s = 8192 / Math.max(pw, ph), W = Math.round(pw * s), H = Math.round(ph * s);
      s = W / pw;
      var af = MT.pdf.geo.geoAffine(g, s);
      if (!af) throw new Error('Koordinat di PDF tidak bisa dipakai');
      return { pv: pv, bx0: bx0, by1: by1, s: s, W: W, H: H, af: af };
    });
  }

  // ---------- teks: cari nomor blok ----------
  // tc = getTextContent(); keluaran: [{n, x, y(PDF), h}] dalam koordinat halaman PDF
  function findLabels(tc) {
    var raw = [], out = [];
    (tc.items || []).forEach(function (it) {
      if (!it || !it.transform) return;
      var str = String(it.str || '').replace(/\s+/g, '');
      if (!str || str.length > 10 || !/^[0-9A-Za-z\/]+$/.test(str)) return;
      if (!/\d/.test(str) && str.length !== 2) return;
      var h = Math.abs(it.height) || Math.hypot(it.transform[2], it.transform[3]) || 1;
      raw.push({ s: str, x: it.transform[4], y: it.transform[5], w: Math.abs(it.width) || h * 0.55 * str.length, h: h, rot: Math.abs(it.transform[1]) > Math.abs(it.transform[0]) * 0.3, used: false });
    });
    // kelompokkan per baris
    var rows = {};
    raw.forEach(function (r) { var k = Math.round(r.y / Math.max(r.h * 0.8, 0.5)); (rows[k] = rows[k] || []).push(r); });
    Object.keys(rows).forEach(function (k) { rows[k].sort(function (a, b) { return a.x - b.x; }); });
    function near(r) { // item pada baris yang sama, tepat di kanan r
      var best = null, bd = 1e9;
      [-1, 0, 1].forEach(function (d) {
        (rows[+Object.keys(rows).filter(function (kk) { return kk === String(Math.round(r.y / Math.max(r.h * 0.8, 0.5)) + d); })[0]] || []).forEach(function (c) {
          if (c === r || c.used || c.rot) return;
          if (Math.abs(c.y - r.y) > r.h * 0.5) return;
          var gap = c.x - (r.x + r.w);
          if (gap < -r.h * 0.4 || gap > r.h * 1.8) return;
          if (gap < bd) { bd = gap; best = c; }
        });
      });
      return best;
    }
    raw.sort(function (a, b) { return b.y - a.y || a.x - b.x; });
    raw.forEach(function (r) {
      if (r.used) return;
      var chain = [r], cur = r, k;
      for (k = 0; k < 2; k++) { var nx = r.rot ? null : near(cur); if (!nx) break; chain.push(nx); cur = nx; }
      var hit = null;
      for (k = chain.length; k >= 1; k--) {
        var nm = chain.slice(0, k).map(function (c) { return c.s; }).join('');
        if (okName(nm)) { hit = { n: nm, k: k }; break; }
      }
      if (!hit) return;
      var used = chain.slice(0, hit.k), x0 = used[0].x, last = used[used.length - 1], x1 = last.x + last.w, hh = used[0].h;
      used.forEach(function (c) { c.used = true; });
      out.push({ n: hit.n, x: (x0 + x1) / 2, y: r.y + hh * 0.35, h: hh });
    });
    // teks ganda (bayangan/halo) pada tempat yang sama
    var res = [];
    out.forEach(function (a) { if (!res.some(function (b) { return b.n === a.n && Math.abs(b.x - a.x) < a.h * 2 && Math.abs(b.y - a.y) < a.h * 2; })) res.push(a); });
    return res;
  }

  // ---------- bitmap garis blok ----------
  function buildMask(page, cfg, G, prog) {
    var W = G.W, H = G.H, bits = new Uint8Array(((W * H) >> 3) + 1), cv = document.createElement('canvas'), ctx = cv.getContext('2d', { willReadFrequently: true });
    var cols = Math.ceil(W / TS), rows = Math.ceil(H / TS), total = cols * rows, done = 0, jobs = [], ty, tx;
    for (ty = 0; ty < rows; ty++) for (tx = 0; tx < cols; tx++) jobs.push([tx, ty]);
    function next(k) {
      if (k >= jobs.length) return Promise.resolve({ bits: bits, W: W, H: H });
      chk();
      var tx0 = jobs[k][0], ty0 = jobs[k][1], tw = Math.min(TS, W - tx0 * TS), th = Math.min(TS, H - ty0 * TS);
      cv.width = tw; cv.height = th; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, tw, th);
      var vp = page.getViewport({ scale: G.s, offsetX: G.s * (G.pv[0] - G.bx0) - tx0 * TS, offsetY: G.s * (G.by1 - G.pv[3]) - ty0 * TS });
      return page.render({ canvasContext: ctx, viewport: vp, background: '#ffffff', optionalContentConfigPromise: cfg ? Promise.resolve(cfg) : undefined }).promise.then(function () {
        var d = ctx.getImageData(0, 0, tw, th).data, x, y, i = 0;
        for (y = 0; y < th; y++) {
          var base = (ty0 * TS + y) * W + tx0 * TS;
          for (x = 0; x < tw; x++, i += 4) if (d[i] + d[i + 1] + d[i + 2] < 735) bset(bits, base + x); // bukan putih = garis
        }
        done++; prog(done / total);
        return tick();
      }).then(function () { return next(k + 1); });
    }
    return next(0);
  }

  // ---------- isi dari satu titik ----------
  function fillFrom(M, vis, sx, sy, maxArea) {
    var W = M.W, H = M.H, bits = M.bits, stack = [sx, sy], spans = [], area = 0, leak = false;
    function free(x, y) { var i = y * W + x; return !bget(bits, i) && !bget(vis, i); }
    while (stack.length) {
      var y = stack.pop(), x = stack.pop();
      if (!free(x, y)) continue;
      var xl = x, xr = x;
      while (xl > 0 && free(xl - 1, y)) xl--;
      while (xr < W - 1 && free(xr + 1, y)) xr++;
      if (xl === 0 || xr === W - 1 || y === 0 || y === H - 1) leak = true;
      var i, rowBase = y * W;
      for (i = xl; i <= xr; i++) bset(vis, rowBase + i);
      spans.push(y, xl, xr); area += xr - xl + 1;
      if (area > maxArea) { leak = true; break; }
      var dy;
      for (dy = -1; dy <= 1; dy += 2) {
        var ny = y + dy; if (ny < 0 || ny >= H) { leak = true; continue; }
        var inRun = false;
        for (i = xl; i <= xr; i++) {
          var f = free(i, ny);
          if (f && !inRun) { stack.push(i, ny); inRun = true; } else if (!f) inRun = false;
        }
      }
    }
    return { spans: spans, area: area, leak: leak };
  }
  function unvisit(M, vis, spans) {
    var k, i;
    for (k = 0; k < spans.length; k += 3) { var b = spans[k] * M.W; for (i = spans[k + 1]; i <= spans[k + 2]; i++) bclr(vis, b + i); }
  }

  // kontur luar dari kumpulan span -> cincin piksel
  var DX = [1, 1, 0, -1, -1, -1, 0, 1], DY = [0, 1, 1, 1, 0, -1, -1, -1];
  function outline(spans) {
    var minx = 1e9, maxx = -1, miny = 1e9, maxy = -1, k;
    for (k = 0; k < spans.length; k += 3) {
      if (spans[k] < miny) miny = spans[k]; if (spans[k] > maxy) maxy = spans[k];
      if (spans[k + 1] < minx) minx = spans[k + 1]; if (spans[k + 2] > maxx) maxx = spans[k + 2];
    }
    var bw = maxx - minx + 3, bh = maxy - miny + 3, g = new Uint8Array(bw * bh), i;
    for (k = 0; k < spans.length; k += 3) { var rb = (spans[k] - miny + 1) * bw - minx + 1; for (i = spans[k + 1]; i <= spans[k + 2]; i++) g[rb + i] = 1; }
    function at(x, y) { return x >= 0 && y >= 0 && x < bw && y < bh && g[y * bw + x] === 1; }
    var sx = -1, sy = -1, x, y;
    for (y = 0; y < bh && sx < 0; y++) for (x = 0; x < bw; x++) if (at(x, y)) { sx = x; sy = y; break; }
    if (sx < 0) return null;
    var cx = sx, cy = sy, b = 4, path = [[cx, cy]], guard = bw * bh * 2 + 16, steps = 0;
    do {
      var d = -1, j;
      for (j = 1; j <= 8; j++) { var t = (b + j) % 8; if (at(cx + DX[t], cy + DY[t])) { d = t; break; } }
      if (d < 0) break; // piksel tunggal
      var pr = (d + 7) % 8, px = cx + DX[pr], py = cy + DY[pr];
      cx += DX[d]; cy += DY[d];
      for (j = 0; j < 8; j++) if (cx + DX[j] === px && cy + DY[j] === py) { b = j; break; }
      path.push([cx, cy]);
      steps++;
    } while (!(cx === sx && cy === sy) && steps < guard);
    if (path.length > 1) path.pop();
    return path.map(function (p) { return [p[0] + minx - 1 + 0.5, p[1] + miny - 1 + 0.5]; }); // piksel gambar (u,v)
  }
  function dp(ring, tol) { // penyederhanaan cincin tertutup (Douglas-Peucker)
    var n = ring.length; if (n <= 4) return ring;
    var far = 0, md = -1, i;
    for (i = 1; i < n; i++) { var d0 = Math.pow(ring[i][0] - ring[0][0], 2) + Math.pow(ring[i][1] - ring[0][1], 2); if (d0 > md) { md = d0; far = i; } }
    var keep = new Uint8Array(n); keep[0] = 1; keep[far] = 1;
    function seg(a, b) {
      var st = [[a, b]];
      while (st.length) {
        var s = st.pop(), lo = s[0], hi = s[1], A = ring[lo], B = ring[hi % n], dx = B[0] - A[0], dy = B[1] - A[1], L2 = dx * dx + dy * dy, bi = -1, bd = tol, j;
        for (j = lo + 1; j < hi; j++) {
          var P = ring[j], d;
          if (L2 === 0) d = Math.hypot(P[0] - A[0], P[1] - A[1]);
          else { var t = Math.max(0, Math.min(1, ((P[0] - A[0]) * dx + (P[1] - A[1]) * dy) / L2)); d = Math.hypot(P[0] - (A[0] + t * dx), P[1] - (A[1] + t * dy)); }
          if (d > bd) { bd = d; bi = j; }
        }
        if (bi >= 0) { keep[bi] = 1; st.push([lo, bi], [bi, hi]); }
      }
    }
    seg(0, far); seg(far, n);
    var out = []; for (i = 0; i < n; i++) if (keep[i]) out.push(ring[i]);
    return out.length >= 3 ? out : ring.slice(0, 3);
  }

  // ---------- proses utama ----------
  // labels: [{n, u, v, hpx}]; hasil: {blocks:[{n, pts:[[lat,lng]], est, why}], stats}
  function fillAll(M, labels, G, prog) {
    var af = G.af, vis = new Uint8Array(M.bits.length), mpp = Math.hypot(af.A, af.D), res = [], k = 0;
    var lat0 = llOf(af, G.W / 2, G.H / 2)[0], gpp = mpp * Math.cos(lat0 * Math.PI / 180); // meter tanah per piksel
    var maxArea = Math.round(3e6 / (gpp * gpp)), minArea = 20, tolPx = Math.max(1, 1.2 / gpp);
    var st = { found: labels.length, ok: 0, est: 0, dup: 0, gpp: gpp };
    labels.sort(function (a, b) { return a.v - b.v || a.u - b.u; });
    function square(l) { // poligon perkiraan 30 m x 30 m di sekitar nomor
      var X = af.A * l.u + af.B * l.v + af.C, Y = af.D * l.u + af.E * l.v + af.F, h = 15 / Math.cos(lat0 * Math.PI / 180);
      return [unproj(X - h, Y + h), unproj(X + h, Y + h), unproj(X + h, Y - h), unproj(X - h, Y - h)];
    }
    function one(l) {
      var cu = Math.round(l.u), cv = Math.round(l.v), r, maxR = Math.max(10, Math.round(l.hpx * 1.5)), a, b, outcome = null;
      for (r = 0; r <= maxR && !outcome; r += (r < 4 ? 2 : 4)) {
        var pts = r === 0 ? [[0, 0]] : [[-r, -r], [0, -r], [r, -r], [-r, 0], [r, 0], [-r, r], [0, r], [r, r]];
        for (a = 0; a < pts.length && !outcome; a++) {
          var x = cu + pts[a][0], y = cv + pts[a][1];
          if (x < 1 || y < 1 || x >= M.W - 1 || y >= M.H - 1) continue;
          var i = y * M.W + x;
          if (bget(M.bits, i)) continue;
          if (bget(vis, i)) { outcome = { t: 'dup' }; break; }
          var f = fillFrom(M, vis, x, y, maxArea);
          if (f.leak) { unvisit(M, vis, f.spans); outcome = { t: 'leak' }; break; }
          if (f.area < minArea) { unvisit(M, vis, f.spans); continue; }
          var ring = outline(f.spans);
          if (!ring || ring.length < 3) { unvisit(M, vis, f.spans); continue; }
          ring = dp(ring, tolPx);
          outcome = { t: 'ok', ring: ring };
        }
      }
      return outcome || { t: 'none' };
    }
    function loop() {
      var t0 = Date.now();
      while (k < labels.length && Date.now() - t0 < 40) {
        chk();
        var l = labels[k++], o = one(l);
        if (o.t === 'ok') { res.push({ n: l.n, pts: o.ring.map(function (p) { return llOf(af, p[0], p[1]); }), est: false }); st.ok++; }
        else if (o.t === 'dup') { res.push({ n: l.n, pts: square(l), est: true, drop: true, why: 'Dua nomor dalam satu poligon' }); st.dup++; }
        else { res.push({ n: l.n, pts: square(l), est: true, why: o.t === 'leak' ? 'Garis blok tidak tertutup (poligon bocor)' : 'Poligon tidak terbentuk' }); st.est++; }
      }
      prog(k / labels.length);
      if (k >= labels.length) return Promise.resolve({ blocks: res, stats: st });
      return tick().then(loop);
    }
    return loop();
  }

  // ---------- tampilan ----------
  function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function sheet(html) {
    var d = document.createElement('div');
    d.className = 'cfm bpf'; d.innerHTML = '<div>' + html + '</div>';
    MT.sheetOpen = true; document.body.appendChild(d);
    return d;
  }
  function close(d) { if (d && d.parentNode) d.remove(); MT.sheetOpen = false; }

  function layerStep(doc, page, cfg, layers, G) {
    return new Promise(function (resolve, reject) {
      var auto = /blok|block|batas|bound|poligon|polygon|petak/i;
      var h = '<b>Pilih layer garis blok</b><p>Centang layer yang berisi garis batas blok saja. Nomor blok dibaca dari teks PDF, tidak dari layer.</p><div class="lyl">';
      layers.forEach(function (l, i) { h += '<label><input type="checkbox" data-i="' + i + '"' + (auto.test(l.name) ? ' checked' : '') + '> <span>' + esc(l.name) + '</span></label>'; });
      h += '</div><canvas class="lyp" width="300" height="200"></canvas><div class="muted" id="lyMsg"></div><div class="row"><button class="btn" data-n="1">Batal</button><button class="btn pri" data-y="1">Lanjut</button></div>';
      var d = sheet(h), cvp = d.querySelector('.lyp'), tm = 0, gen = 0;
      function hidden() { var hid = {}; d.querySelectorAll('input[data-i]').forEach(function (c) { hid[layers[+c.getAttribute('data-i')].id] = !c.checked; }); return hid; }
      function apply(hid) { layers.forEach(function (l) { cfg.setVisibility(l.id, !hid[l.id]); }); }
      function preview() {
        var my = ++gen, hid = hidden(), c = cvp.getContext('2d'), sc = 300 / Math.max(G.W, G.H) * G.s / G.s;
        apply(hid);
        var f = 300 / G.W; if (G.H * f > 200) f = 200 / G.H;
        cvp.width = Math.max(10, Math.round(G.W * f)); cvp.height = Math.max(10, Math.round(G.H * f));
        c.fillStyle = '#fff'; c.fillRect(0, 0, cvp.width, cvp.height);
        $('lyMsg') && ($('lyMsg').textContent = 'Memuat pratinjau…');
        var sp = G.s * f;
        var vp = page.getViewport({ scale: sp, offsetX: sp * (G.pv[0] - G.bx0) / 1, offsetY: sp * (G.by1 - G.pv[3]) });
        page.render({ canvasContext: c, viewport: vp, background: '#ffffff', optionalContentConfigPromise: Promise.resolve(cfg) }).promise.then(function () {
          if (my === gen && $('lyMsg')) $('lyMsg').textContent = 'Pratinjau: hanya layer yang dicentang.';
        }).catch(function () { if (my === gen && $('lyMsg')) $('lyMsg').textContent = 'Pratinjau tidak bisa dibuat.'; });
      }
      d.querySelector('.lyl').onchange = function () { clearTimeout(tm); tm = setTimeout(preview, 350); };
      d.onclick = function (e) {
        if (e.target.getAttribute && e.target.getAttribute('data-y')) {
          var hid = hidden(), any = layers.some(function (l) { return !hid[l.id]; });
          if (!any) { MT.toast('Centang minimal satu layer', 2500); return; }
          close(d); apply(hid); resolve(hid);
        } else if ((e.target.getAttribute && e.target.getAttribute('data-n')) || e.target === d) { close(d); reject(new Error('Dibatalkan')); }
      };
      setTimeout(preview, 100);
    });
  }

  function review(result, pdfName) {
    return new Promise(function (resolve) {
      var st = result.stats, b = result.blocks, names = {}, kembar = {};
      b.forEach(function (x) { if (!x.drop) names[x.n] = (names[x.n] || 0) + 1; });
      Object.keys(names).forEach(function (n) { if (names[n] > 1) kembar[n] = names[n]; });
      var probs = [];
      b.forEach(function (x, i) { if (x.est || x.drop || kembar[x.n]) probs.push(i); });
      var h = '<b>Hasil baca PDF</b><div class="rvs">' +
        '<div>Nomor blok ditemukan: <b>' + st.found + '</b></div>' +
        '<div>Poligon terbentuk: <b>' + st.ok + '</b></div>' +
        '<div>Tanpa poligon (perkiraan 30 m): <b>' + st.est + '</b></div>' +
        '<div>Dobel dalam satu poligon: <b>' + st.dup + '</b></div>' +
        '<div>Nama kembar: <b>' + Object.keys(kembar).length + '</b></div></div>';
      if (probs.length) {
        h += '<p>Perlu diperiksa (centang = dipakai):</p><div class="lyl">';
        probs.slice(0, 300).forEach(function (i) {
          var x = b[i];
          h += '<label><input type="checkbox" data-i="' + i + '"' + (x.drop ? '' : ' checked') + '> <span><b>' + esc(x.n) + '</b> <small>' + esc(x.why || (kembar[x.n] ? 'Nama kembar' : '')) + '</small></span></label>';
        });
        if (probs.length > 300) h += '<div class="muted">… dan ' + (probs.length - 300) + ' lagi</div>';
        h += '</div>';
      }
      h += '<div class="row"><button class="btn" data-n="1">Batal</button><button class="btn pri" data-y="1">Simpan blok</button></div>';
      var d = sheet(h);
      d.onclick = function (e) {
        if (e.target.getAttribute && e.target.getAttribute('data-y')) {
          var use = b.filter(function (x, i) { return probs.indexOf(i) < 0 || !!d.querySelector('input[data-i="' + i + '"]:checked'); });
          close(d); resolve(use);
        } else if ((e.target.getAttribute && e.target.getAttribute('data-n')) || e.target === d) { close(d); resolve(null); }
      };
    });
  }

  function run(file) {
    var pdfName = (MT.pdf.info() && MT.pdf.info().name) || file.name || 'Peta PDF', cfg = null, layers = [], doc = null;
    cancelled = false;
    function prog(t, p) { MT.busy(true, 'Membaca blok dari PDF', t, p, function () { cancelled = true; }); }
    prog('Membuka PDF…', 0.02);
    return file.arrayBuffer().then(function (buf) {
      return MT.pdf.lib().then(function (lib) {
        return lib.getDocument({ data: new Uint8Array(buf.slice(0)) }).promise.then(function (d) {
          doc = d; return doc.getPage(1);
        }).then(function (page) {
          if (page.rotate) throw new Error('Halaman PDF diputar, belum didukung');
          return geoSetup(buf, page).then(function (G) {
            var cur = MT.pdf.info();
            if (cur && (Math.abs(cur.W - G.W) > 3 || Math.abs(cur.H - G.H) > 3)) throw new Error('PDF ini berbeda dari peta yang terpasang');
            return doc.getOptionalContentConfig().catch(function () { return null; }).then(function (c) {
              cfg = c;
              var groups = c && c.getGroups ? c.getGroups() : null;
              if (groups) Object.keys(groups).forEach(function (id) { layers.push({ id: id, name: String(groups[id].name || id) }); });
              MT.busy(false);
              return layers.length ? layerStep(doc, page, cfg, layers, G) : null;
            }).then(function () {
              prog('Membaca nomor blok…', 0.05);
              return page.getTextContent();
            }).then(function (tc) {
              var raw = findLabels(tc), labels = [];
              raw.forEach(function (r) {
                var u = (r.x - G.bx0) * G.s, v = (G.by1 - r.y) * G.s;
                if (u >= 0 && v >= 0 && u < G.W && v < G.H) labels.push({ n: r.n, u: u, v: v, hpx: r.h * G.s });
              });
              if (!labels.length) throw new Error('Tidak ada nomor blok sesuai pola yang terbaca di PDF. Pastikan nomor blok berupa teks (bukan gambar).');
              prog('Membaca garis blok…', 0.1);
              return buildMask(page, cfg, G, function (p) { prog('Membaca garis blok ' + Math.round(p * 100) + '%', 0.1 + p * 0.6); }).then(function (M) {
                return fillAll(M, labels, G, function (p) { prog('Membentuk poligon ' + Math.round(p * 100) + '%', 0.7 + p * 0.3); });
              });
            });
          });
        });
      });
    }).then(function (result) {
      MT.busy(false);
      try { doc && doc.destroy(); } catch (e) {}
      return review(result, pdfName).then(function (use) {
        if (!use || !use.length) return false;
        return MT.blok.importObj({
          hzblok: 1, app: 'My Trip', master: { name: pdfName.replace(/\.pdf$/i, '') },
          blocks: use.map(function (x) { return { name: x.n, pts: x.pts }; })
        });
      });
    }).catch(function (e) {
      MT.busy(false);
      try { doc && doc.destroy(); } catch (x) {}
      var m = (e && e.message) || String(e);
      if (!/Dibatalkan/.test(m)) MT.toast(m, 7000); else MT.toast('Dibatalkan', 2000);
      return false;
    });
  }

  function start() {
    if (running) return;
    if (!MT.pdf.has()) { MT.toast('Pasang peta PDF dulu (tekan lama judul RIWAYAT)', 4500); return; }
    if (MT.pdfBusy) { MT.toast('Peta PDF sedang diproses, tunggu sampai selesai', 3500); return; }
    running = true;
    MT.pdfsrc.get().then(function (f) {
      if (f) return f;
      return new Promise(function (res) {
        MT.confirm('Pilih PDF peta', 'Salinan PDF asli belum tersimpan di ponsel ini. Pilih PDF yang sama dengan peta yang terpasang (' + ((MT.pdf.info() && MT.pdf.info().name) || '') + '). Salinannya disimpan supaya tidak perlu memilih lagi.', 'Pilih PDF', function () {
          MT.choosePdf().then(function (pf) {
            if (!pf) { res(null); return; }
            MT.pdfsrc.save(pf).then(function () { return MT.pdfsrc.commit(); }).then(function () { res(pf); });
          }).catch(function (e) { MT.toast((e && e.message) || 'PDF tidak bisa dipilih', 4500); res(null); });
        }, false, function () { res(null); });
      });
    }).then(function (f) { return f ? run(f) : false; }).then(function () { running = false; }, function () { running = false; });
  }

  MT.blokpdf = { start: start, __test: { findLabels: findLabels, okName: okName, outline: outline, dp: dp, fillAll: fillAll } };
  MT.initBlokPdf = function () { /* dibuka dari tekan lama tombol "Ganti peta PDF" di Riwayat */ };
})();
