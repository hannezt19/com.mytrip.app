/* My Trip - kalibrasi kecepatan dasbor + peringatan batas kecepatan (ikon spiker di Spidometer; tekan lama = lembar pengaturan) */
(function () {
  'use strict';
  var MT = window.MT, $ = MT.$;
  var PTS = [20, 40, 60, 80];

  function lsGet(k, d) { try { var v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }

  // Kalibrasi tetap (hasil uji dasbor Fortuner, Innova, dan unit lain): GPS saat dasbor 20/40/60/80.
  // Harus sama dengan DEF_KAL di TripService.java. Kalibrasi sendiri sudah dihapus; pemakai hanya memilih Dasbor atau GPS asli.
  var DEF = [17.8, 36.9, 54.8, 73.2];
  try { localStorage.removeItem('mt_cal'); } catch (e) {}
  var dashOn = lsGet('mt_cm', 'd') !== 'g'; // true = Dasbor (default), false = GPS asli
  var showRaw = lsGet('mt_calgps', false) === true;
  var lim = lsGet('mt_lim', null);
  if (!lim || typeof lim !== 'object') lim = { on: false, kmh: 58 };
  lim.on = lim.on === true; lim.kmh = Math.max(5, Math.min(200, Math.round(+lim.kmh || 58)));

  function calOn() { return dashOn; }
  function f1(x) { return x.toFixed(1).replace('.', ','); }

  /** GPS (km/j) -> angka dasbor (km/j). Harus sama dengan dashOf di TripService.java. */
  MT.dash = function (g) {
    var gx = [0], dy = [0], i;
    if (!(g > 0)) return g;
    if (!dashOn) return g;
    for (i = 0; i < 4; i++) if (DEF[i] > gx[gx.length - 1]) { gx.push(DEF[i]); dy.push(PTS[i]); }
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
    call('setKal', { kal: dashOn ? DEF.join(',') : '' });
    call('setLimit', { on: lim.on, kmh: lim.kmh });
  }
  function setMode(d) { dashOn = d; lsSet('mt_cm', d ? 'd' : 'g'); sync(); var r = $('gRaw'); if (r && !d) r.textContent = ''; }
  function tripRunning() { return !!(MT.S && MT.S.session && MT.S.state === 'rec' && MT.S.segId); }
  function saveLim() { lsSet('mt_lim', lim); sync(); drawBtn(); }

  // angka GPS asli kecil di Spidometer (opsional)
  function onFix(f) {
    if (f.vr == null || !isFinite(f.vr)) return;
    var raw = $('gRaw');
    if (raw) raw.textContent = (showRaw && dashOn && MT.S.session && MT.S.state === 'rec') ? 'GPS asli ' + Math.round(f.vr * 3.6) + ' km/j' : '';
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
  function drawSheet() {
    if (!sheetOpen()) return;
    $('spLim').textContent = lim.kmh;
    $('spOn').checked = lim.on;
    $('spRaw').checked = showRaw;
    var b = sheet.querySelectorAll('[data-m]'), k;
    for (k = 0; k < b.length; k++) { var on = (b[k].getAttribute('data-m') === 'd') === dashOn; b[k].className = 'spm' + (on ? ' on' : ''); b[k].setAttribute('aria-pressed', on ? 'true' : 'false'); }
  }
  function stepLim(d) { lim.kmh = Math.max(5, Math.min(200, lim.kmh + d)); saveLim(); drawSheet(); }
  function openSheet() {
    if (sheetOpen() || MT.sheetOpen) return;
    var d = document.createElement('div');
    d.className = 'cfm'; d.id = 'spSheet';
    d.innerHTML = '<div>' +
      '<div class="spth"><b>Kecepatan</b><div class="spseg"><button class="spm" data-m="d">Dasbor</button><button class="spm" data-m="g">GPS asli</button></div></div>' +
      '<span class="npl">BATAS KECEPATAN</span>' +
      '<div class="npn"><button class="btn spb" data-s="-1" aria-label="Kurangi batas">−</button><span><b id="spLim">58</b> km/j</span><button class="btn spb" data-s="1" aria-label="Tambah batas">+</button></div>' +
      '<label class="spc"><input type="checkbox" id="spOn"> Peringatan nyala</label>' +
      '<button class="btn spt" data-a="test">Coba suara</button>' +
      '<label class="spc"><input type="checkbox" id="spRaw"> Tampilkan angka GPS kecil di Spidometer</label>' +
      '<div class="row" style="margin-top:.625rem"><button class="btn pri" data-a="close">Selesai</button></div>' +
      '</div>';
    d.onclick = function (e) {
      var t = e.target;
      if (t === d) { close(); return; }
      var s = t.closest && t.closest('[data-s]'); if (s) { stepLim(+s.getAttribute('data-s')); return; }
      var m = t.closest && t.closest('[data-m]');
      if (m) {
        var want = m.getAttribute('data-m') === 'd';
        if (want === dashOn) return;
        if (tripRunning()) { MT.toast('Ganti mode setelah trip selesai', 3000); return; }
        setMode(want); drawSheet(); MT.toast(want ? 'Kecepatan memakai dasbor' : 'Kecepatan memakai GPS asli', 2500);
        return;
      }
      var a = t.closest && t.closest('[data-a]'); if (!a) return;
      var w = a.getAttribute('data-a');
      if (w === 'close') close();
      else if (w === 'test') { if (!call('speedAlertTest', {})) MT.toast('Suara peringatan hanya tersedia di aplikasi', 3000); }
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
