/* My Trip - layar Home: spidometer, tombol rekam, ringkasan hari ini */
(function () {
  'use strict';
  var MT = window.MT, $ = MT.$;

  // pesan sederhana antar modul
  var L = {};
  MT.on = function (n, f) { (L[n] = L[n] || []).push(f); };
  MT.emit = function (n, o) { (L[n] || []).forEach(function (f) { try { f(o); } catch (e) {} }); };

  MT.S = { session: false, state: 'idle', segId: null, dist: 0, max: 0, t0: 0, gps: true, permission: true };
  MT.lastFix = null;

  var MAXV = 120, CX = 180, CY = 170, R = 140, A0 = 150, SPAN = 240, shown = 0, target = 0, raf = 0, lastSeg = null;

  function arc(from, to) {
    var a1 = (A0 + SPAN * from) * Math.PI / 180, a2 = (A0 + SPAN * to) * Math.PI / 180;
    var x1 = CX + R * Math.cos(a1), y1 = CY + R * Math.sin(a1), x2 = CX + R * Math.cos(a2), y2 = CY + R * Math.sin(a2);
    return 'M' + x1.toFixed(1) + ' ' + y1.toFixed(1) + ' A' + R + ' ' + R + ' 0 ' + ((to - from) * SPAN > 180 ? 1 : 0) + ' 1 ' + x2.toFixed(1) + ' ' + y2.toFixed(1);
  }
  function drawGauge(kmh) {
    var f = Math.max(0, Math.min(1, kmh / MAXV));
    $('gTrack').setAttribute('d', arc(0, 1));
    $('gVal').setAttribute('d', f < 0.004 ? '' : arc(0, f));
    $('gVal').setAttribute('stroke', MT.zoneColor(kmh));
    $('gNum').textContent = Math.round(kmh);
  }
  function anim() {
    shown += (target - shown) * 0.25;
    if (Math.abs(target - shown) < 0.3) shown = target;
    drawGauge(shown);
    raf = shown === target ? 0 : requestAnimationFrame(anim);
  }
  // Angka bulat yang tampil hanya berganti bila nilai halus melewati angka tampil sebesar 0,65 (tidak bolak-balik 49-51)
  var hv = 0;
  MT.hys = function (k) {
    if (!(k >= 0.5)) { hv = 0; return 0; }
    if (Math.abs(k - hv) >= 0.65) hv = Math.round(k);
    return hv;
  };
  // Peredam kecepatan (km/j dasbor); harus sama dengan TripService.smoothDash. Dipakai hanya di mode uji (tanpa native).
  var sm = 0, smT = 0;
  MT.smooth = function (dashKmh, gpsKmh, t) {
    if (gpsKmh < 1) { sm = 0; smT = t; return 0; }
    var dt = smT > 0 ? (t - smT) / 1000 : 99;
    smT = t;
    if (dt <= 0) return sm;
    if (dt > 5) { sm = dashKmh; return sm; }
    var tau = Math.abs(dashKmh - sm) > 8 ? 0.7 : 2.0;
    sm += (dashKmh - sm) * (1 - Math.exp(-dt / tau));
    return sm;
  };
  function setSpeed(k) { target = k; if (!raf) raf = requestAnimationFrame(anim); }

  function stats() {
    var s = MT.S;
    if (s.session && s.segId) {
      $('sMax').textContent = Math.round(s.max);
      var h = Math.max(1, Date.now() - s.t0) / 3600000;
      $('sAvg').textContent = Math.round(s.dist / 1000 / h);
      $('sKm').textContent = MT.km(s.dist);
    } else { $('sMax').textContent = $('sAvg').textContent = $('sKm').textContent = '–'; }
  }

  function render() {
    var s = MT.S, b = $('btnRec');
    if (s.session) { b.className = 'recbtn stop'; b.innerHTML = '<span class="dot"></span>Berhenti merekam'; }
    else { b.className = 'recbtn start'; b.textContent = 'Mulai merekam'; }
    var t = '';
    if (!s.session) t = 'Belum merekam';
    else if (s.state === 'rec') t = '<b>Merekam</b> · trip berjalan';
    else if (s.siaga) t = '<b>Siaga hemat</b> · merekam lagi otomatis saat bergerak';
    else t = '<b>Menunggu bergerak</b> · trip baru otomatis dimulai';
    $('stLine').innerHTML = t;
    var w = '';
    if (s.session && !s.permission) w = 'Izin lokasi dicabut. Buka Pengaturan ponsel, izinkan lokasi untuk My Trip.';
    else if (s.session && !s.gps) w = 'GPS ponsel mati, perjalanan tidak tercatat. Nyalakan lokasi (GPS).';
    $('warnBox').innerHTML = w ? '<div class="warn">' + MT.esc(w) + '</div>' : '';
    stats();
    if (!s.session) setSpeed(0);
  }

  function daySum() {
    MT.tripsOfDay(MT.dayKey(Date.now())).then(function (tr) {
      var d = 0, i; for (i = 0; i < tr.length; i++) d += tr[i].dist || 0;
      $('daySum').innerHTML = 'Hari ini: <b style="color:var(--tx)">' + tr.length + ' trip</b> · ' + MT.km(d) + ' km';
    });
  }

  function setStatus(o) {
    if (!o) return;
    var prev = MT.S;
    MT.S = o;
    if (!o.session || o.state !== 'rec') { if (o.state === 'wait' || !o.session) setSpeed(MT.hys(0)); }
    if (lastSeg !== o.segId) { if (lastSeg) { daySum(); MT.emit('trips'); } lastSeg = o.segId; }
    if (prev.state !== o.state || prev.session !== o.session) MT.emit('state', o);
    render();
  }
  MT.refreshStatus = function () { return MT.P.status().then(setStatus).catch(function () {}); };
  MT.daySum = daySum;

  MT.initSpido = function () {
    drawGauge(0); render(); daySum();
    MT.P.addListener('fix', function (f) {
      if (f.vr == null) { f.vr = f.v; var dk = MT.dash ? MT.dash(f.v * 3.6) : f.v * 3.6; f.v = MT.smooth(dk, f.v * 3.6, f.t || Date.now()) / 3.6; } // mode uji: dasbor dihitung di JS
      MT.lastFix = f;
      if (MT.S.session && MT.S.state === 'rec') {
        // statistik jalan memakai status asli dari native; angka kecepatan dari fix
        setSpeed(MT.hys(Math.max(0, f.v * 3.6)));
      } else setSpeed(MT.hys(0));
      MT.emit('fix', f);
      stats();
    });
    MT.P.addListener('state', function (o) { setStatus(o); });
    MT.refreshStatus();
    setInterval(function () { if (MT.S.session) MT.refreshStatus(); }, 1500);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) { MT.refreshStatus(); daySum(); } });

    $('btnRec').onclick = function () {
      if (MT.S.session) {
        MT.confirm('Berhenti merekam?', 'Trip yang sedang berjalan disimpan. Perekaman berhenti sampai Anda menekan Mulai lagi.', 'Berhenti', function () {
          MT.P.stop().then(function (o) { setStatus(o); daySum(); MT.emit('trips'); });
        }, true);
        return;
      }
      MT.P.ensurePermissions().then(function (r) {
        if (!r || !r.granted) { MT.toast('Izin lokasi diperlukan untuk merekam', 4000); return; }
        return MT.P.start().then(function (o) { setStatus(o); });
      }).catch(function (e) { MT.toast('Gagal memulai: ' + (e && e.message || e), 4000); });
    };
  };
})();
