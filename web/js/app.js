/* My Trip - pengatur: navigasi tiga tab, tombol kembali, mulai aplikasi setelah data diri */
(function () {
  'use strict';
  var MT = window.MT, $ = MT.$, TT = { home: 'SPIDOMETER', map: 'LINTASAN', riw: 'RIWAYAT' }, started = false;
  MT.tab = 'home';

  MT.go = function (t) {
    MT.tab = t;
    ['home', 'map', 'riw'].forEach(function (k) { $('v-' + k).classList.toggle('on', k === t); });
    document.querySelectorAll('#nav button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-go') === t); });
    $('ttl').textContent = TT[t];
    $('main').classList.toggle('pg', t === 'map');
    if (t === 'map') MT.lintasan.show();
    else if (t === 'riw') MT.riwayat.show();
    else { MT.daySum(); }
  };

  window.mtBack = function () {
    if (MT.gateOpen) return true;
    if ($('busy').classList.contains('on')) return true;
    var sh = document.querySelectorAll('.cfm');
    if (sh.length) { sh[sh.length - 1].remove(); MT.sheetOpen = false; return true; }
    if (MT.tab !== 'home') { MT.go('home'); return true; }
    return false;
  };

  function start() {
    if (started) return; started = true;
    MT.initSpido(); MT.initLintasan(); MT.initRiwayat();
    document.getElementById('nav').onclick = function (e) {
      var b = e.target.closest && e.target.closest('button[data-go]');
      if (b) MT.go(b.getAttribute('data-go'));
    };
    MT.pdf.ready.then(function () { if (MT.tab === 'riw') MT.riwayat.show(); });
    MT.go('home');
  }

  function boot() {
    if (!MT.profile) MT.showGate(start); else start();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
