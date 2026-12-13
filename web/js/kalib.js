/* My Trip - kalibrasi kecepatan dasbor + peringatan batas kecepatan (ikon spiker di Spidometer; tekan lama = lembar pengaturan) */
(function () {
  'use strict';
  var MT = window.MT, $ = MT.$;
  var PTS = [20, 40, 60, 80];

  function lsGet(k, d) { try { var v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }

  // Kalibrasi bawaan (hasil uji dasbor Fortuner, Innova, dan unit lain): GPS saat dasbor 20/40/60/80.
  // Harus sama dengan DEF_KAL di TripService.java.
  var DEF = [17.8, 36.9, 54.8, 73.2];
  var stored = lsGet('mt_cal', null);
  var mode = 'def'; // 'def' = bawaan, 'own' = kalibrasi sendiri, 'off' = GPS asli
  var cal = DEF.slice();
  if (Array.isArray(stored) && stored.length === 4) {
    cal = stored.map(function (x) { x = +x; return x > 0 && isFinite(x) ? x : 0; });
    mode = cal.some(function (x) { return x > 0; }) ? 'own' : 'off';
  }
  var showRaw = lsGet('mt_calgps', false) === true;
  var lim = lsGet('mt_lim', null);
  if (!lim || typeof lim !== 'object') lim = { on: false, kmh: 58 };
  lim.on = lim.on === true; lim.kmh = Math.max(5, Math.min(200, Math.round(+lim.kmh || 58)));

  function calOn() { return cal.some(function (x) { return x > 0; }); }
  function f1(x) { return x.toFixed(1).replace('.', ','); }

  /** GPS (km/j) -> angka dasbor (km/j). Harus sama dengan dashOf di TripService.java. */
  MT.dash = function (g) {
    var gx = [0], dy = [0], i;
    if (!(g > 0)) return g;
    for (i = 0; i < 4; i++) if (cal[i] > 0 && cal[i] > gx[gx.length - 1]) { gx.push(cal[i]); dy.push(PTS[i]); }
    if (gx.length === 1) return g;
    for (i = 1; i < gx.length; i++) if (g <= gx[i]) return dy[i - 1] + (g - gx[i - 1]) * (dy[i] - dy[i - 1]) / (gx[i] - gx[i - 1]);
    var n = gx.length, sl = (dy[n - 1] - dy[n - 2]) / (gx[n - 1] - gx[n - 2]);
    if (sl < 0.5) sl = 1;
    return dy[n - 1] + (g - gx[n - 1]) * sl;
  };

  function call(name, arg) {
    try { var f = MT.P && MT.P[name]; if (typeof f !== 'function') return null; var r = f.call(MT.P, arg); if (r && r.catch) r.catch(function () {}); return r; } catch (e) { return null; }
  }
  function sync() {
    call('setKal', { kal: calOn() ? cal.join(',') : '' });
    call('setLimit', { on: lim.on, kmh: lim.kmh });
  }
  function saveCal() { if (mode === 'def') mode = 'own'; lsSet('mt_cal', cal); sync(); }
  function toDefault() { try { localStorage.removeItem('mt_cal'); } catch (e) {} cal = DEF.slice(); mode = 'def'; sync(); }
  function toOff() { cal = [0, 0, 0, 0]; mode = 'off'; lsSet('mt_cal', cal); sync(); }
  function saveLim() { lsSet('mt_lim', lim); sync(); drawBtn(); }

  // penyangga GPS asli (stabilitas kalibrasi)
  var buf = [], liveG = null;
  function onFix(f) {
    if (f.vr == null || !isFinite(f.vr)) return;
    liveG = f.vr * 3.6;
    buf.push({ t: Date.now(), g: liveG, acc: f.acc || 99 });
    if (buf.length > 12) buf.shift();
    var raw = $('gRaw');
    if (raw) raw.textContent = (showRaw && calOn() && MT.S.session && MT.S.state === 'rec') ? 'GPS asli ' + Math.round(liveG) + ' km/j' : '';
    if (sheetOpen()) drawLive();
  }

  // ---------- tombol spiker ----------
  var ICO_ON = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/><path d="M19 6a8.5 8.5 0 0 1 0 12"/></svg>';
  var ICO_OFF = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M3 3l18 18"/></svg>';
  function drawBtn() {
    var b = $('bLim'); if (!b) return;
    b.className = lim.on ? 'on' : '';
    b.setAttribute('aria-pressed', lim.on ? 'true' : 'false');
    b.querySelector('.lc').innerHTML = lim.on ? ICO_ON : ICO_OFF;
    b.querySelector('small').textContent = lim.on ? String(lim.kmh) : '';
  }

  // ---------- lembar pengaturan ----------
  var sheet = null;
  function sheetOpen() { return sheet && document.body.contains(sheet); }
  function drawLive() {
    var g = $('spG'); if (!g) return;
    var fresh = buf.length && Date.now() - buf[buf.length - 1].t <= 3000 && MT.S.session;
    g.textContent = fresh ? f1(liveG) : '–';
  }
  function drawSheet() {
    if (!sheetOpen()) return;
    $('spLim').textContent = lim.kmh;
    $('spOn').checked = lim.on;
    $('spRaw').checked = showRaw;
    $('spMode').textContent = mode === 'def' ? 'Memakai kalibrasi bawaan.' : mode === 'own' ? 'Memakai kalibrasi sendiri.' : 'Kalibrasi mati: memakai GPS asli.';
    PTS.forEach(function (T, i) {
      var b = sheet.querySelector('[data-k="' + i + '"]');
      b.querySelector('small').textContent = cal[i] > 0 ? 'GPS ' + f1(cal[i]) + ' ✓' : 'belum';
      b.className = 'spk' + (cal[i] > 0 ? ' ok' : '');
    });
    drawLive();
  }
  function stepLim(d) { lim.kmh = Math.max(5, Math.min(200, lim.kmh + d)); saveLim(); drawSheet(); }
  function openSheet() {
    if (sheetOpen() || MT.sheetOpen) return;
    var d = document.createElement('div');
    d.className = 'cfm'; d.id = 'spSheet';
    d.innerHTML = '<div>' +
      '<b>Kecepatan</b>' +
      '<span class="npl">BATAS KECEPATAN</span>' +
      '<div class="npn"><button class="btn spb" data-s="-1" aria-label="Kurangi batas">−</button><span><b id="spLim">58</b> km/j</span><button class="btn spb" data-s="1" aria-label="Tambah batas">+</button></div>' +
      '<label class="spc"><input type="checkbox" id="spOn"> Peringatan nyala</label>' +
      '<button class="btn spt" data-a="test">Coba suara</button>' +
      '<span class="npl">KALIBRASI DASBOR</span>' +
      '<p class="sph" id="spMode"></p>' +
      '<div class="spgw"><b id="spG">–</b><small>km/j GPS asli</small></div>' +
      '<p class="sph">Saat dasbor menunjukkan angka di bawah dan kecepatan stabil, ketuk tombol angka itu. Perekaman harus menyala.</p>' +
      '<div class="spgrid">' + PTS.map(function (T, i) { return '<button class="spk" data-k="' + i + '"><b>' + T + '</b><small>belum</small></button>'; }).join('') + '</div>' +
      '<label class="spc"><input type="checkbox" id="spRaw"> Tampilkan angka GPS kecil di Spidometer</label>' +
      '<div class="row" style="margin-top:.625rem"><button class="btn spr" data-a="def">Kembali ke bawaan</button><button class="btn spr" data-a="off">Matikan kalibrasi</button></div>' +
      '<div class="row" style="margin-top:.5rem"><button class="btn pri" data-a="close">Selesai</button></div>' +
      '</div>';
    d.onclick = function (e) {
      var t = e.target;
      if (t === d) { close(); return; }
      var s = t.closest && t.closest('[data-s]'); if (s) { stepLim(+s.getAttribute('data-s')); return; }
      var k = t.closest && t.closest('[data-k]'); if (k) { capture(+k.getAttribute('data-k')); return; }
      var a = t.closest && t.closest('[data-a]'); if (!a) return;
      var w = a.getAttribute('data-a');
      if (w === 'close') close();
      else if (w === 'test') { if (!call('speedAlertTest', {})) MT.toast('Suara peringatan hanya tersedia di aplikasi', 3000); }
      else if (w === 'def') {
        MT.confirm('Kembali ke bawaan?', 'Kalibrasi sendiri diganti angka bawaan. Data yang sudah tercatat tidak berubah.', 'Kembali', function () {
          toDefault(); drawSheet(); MT.toast('Memakai kalibrasi bawaan', 2500);
        }, true);
      } else if (w === 'off') {
        MT.confirm('Matikan kalibrasi?', 'Angka kecepatan memakai GPS asli, tanpa penyesuaian dasbor. Data yang sudah tercatat tidak berubah.', 'Matikan', function () {
          toOff(); drawSheet(); MT.toast('Kalibrasi mati, memakai GPS asli', 2500);
        }, true);
      }
    };
    d.addEventListener('change', function (e) {
      if (e.target.id === 'spOn') { lim.on = e.target.checked; saveLim(); }
      else if (e.target.id === 'spRaw') { showRaw = e.target.checked; lsSet('mt_calgps', showRaw); var r = $('gRaw'); if (r && !showRaw) r.textContent = ''; }
    });
    // tombol -/+ ditahan: berulang
    var rep = null, tmo = null;
    d.addEventListener('pointerdown', function (e) {
      var s = e.target.closest && e.target.closest('[data-s]'); if (!s) return;
      var st = +s.getAttribute('data-s');
      tmo = setTimeout(function () { rep = setInterval(function () { stepLim(st); }, 90); }, 450);
    });
    function stopRep() { clearTimeout(tmo); clearInterval(rep); tmo = rep = null; }
    d.addEventListener('pointerup', stopRep); d.addEventListener('pointercancel', stopRep); d.addEventListener('pointerleave', stopRep);
    sheet = d;
    MT.sheetOpen = true;
    document.body.appendChild(d);
    drawSheet();
  }
  function close() { if (sheet) { sheet.remove(); sheet = null; } MT.sheetOpen = false; }

  function capture(i) {
    var T = PTS[i], now = Date.now();
    if (!MT.S.session || !buf.length || now - buf[buf.length - 1].t > 3000) { MT.toast('Perekaman belum menyala atau GPS belum ada', 3500); return; }
    var w = buf.filter(function (b) { return now - b.t <= 6000; });
    if (w.length < 4) { MT.toast('Data GPS belum cukup, tunggu beberapa detik', 3500); return; }
    var mx = -1, mn = 1e9, sum = 0, wa = 0;
    w.forEach(function (b) { if (b.g > mx) mx = b.g; if (b.g < mn) mn = b.g; sum += b.g; if (b.acc > wa) wa = b.acc; });
    if (mx - mn > 2.5) { MT.toast('Kecepatan belum stabil', 3000); return; }
    if (wa > 30) { MT.toast('Akurasi GPS kurang baik', 3000); return; }
    var g = sum / w.length;
    if (g < 0.6 * T || g > 1.05 * T) { MT.toast('GPS ' + f1(g) + ' terlalu jauh dari ' + T + '. Periksa angka dasbor.', 4000); return; }
    g = Math.round(g * 10) / 10;
    var j;
    for (j = 0; j < 4; j++) {
      if (j === i || !(cal[j] > 0)) continue;
      if ((j < i && cal[j] >= g) || (j > i && cal[j] <= g)) { MT.toast('Bentrok dengan ' + PTS[j] + ' (GPS ' + f1(cal[j]) + '). Ulangi atau Reset.', 4500); return; }
    }
    cal[i] = g; saveCal(); drawSheet();
    MT.toast(T + ' km/j tersimpan · GPS ' + f1(g), 3000);
  }

  MT.initKalib = function () {
    var gw = document.querySelector('.gwrap'); if (!gw || $('bLim')) return;
    var b = document.createElement('button');
    b.id = 'bLim'; b.type = 'button'; b.setAttribute('aria-label', 'Peringatan batas kecepatan');
    b.innerHTML = '<span class="lc"></span><small></small>';
    gw.appendChild(b);
    var timer = null, longDone = false;
    b.addEventListener('pointerdown', function () { longDone = false; clearTimeout(timer); timer = setTimeout(function () { longDone = true; openSheet(); }, 600); });
    function cancel() { clearTimeout(timer); }
    b.addEventListener('pointerup', cancel); b.addEventListener('pointerleave', cancel); b.addEventListener('pointercancel', cancel);
    b.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    b.addEventListener('click', function () {
      if (longDone) { longDone = false; return; }
      lim.on = !lim.on; saveLim();
      MT.toast(lim.on ? 'Peringatan batas ' + lim.kmh + ' km/j nyala' : 'Peringatan batas mati', 2500);
    });
    drawBtn();
    MT.on('fix', onFix);
    sync();
    setTimeout(sync, 3000);
  };
})();
