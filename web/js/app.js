/* My Trip - pengatur: tiga halaman (Riwayat | Spidometer | Lintasan) dengan tombol bawah dan geser, tombol Back, mulai setelah data diri */
(function () {
  'use strict';
  var MT = window.MT, $ = MT.$, started = false;
  var PAGES = ['riw', 'home', 'map'], TT = { riw: 'RIWAYAT', home: 'SPIDOMETER', map: 'LINTASAN' };
  var idx = 1, pager = null, drag = null, noClickUntil = 0;
  MT.tab = 'home';

  function place(px, anim) {
    pager.style.transition = anim ? 'transform .22s ease-out' : 'none';
    pager.style.transform = 'translate3d(calc(' + (-idx * 100) + '% + ' + (px || 0) + 'px),0,0)';
  }

  MT.go = function (t) {
    var n = PAGES.indexOf(t); if (n < 0) return;
    var prev = MT.tab;
    idx = n; MT.tab = t;
    place(0, true);
    $('ttl').textContent = TT[t];
    $('top').classList.toggle('mapmode', t === 'map');
    $('app').className = 't-' + t;
    document.querySelectorAll('#nav button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-go') === t); });
    if (prev === 'map' && t !== 'map') MT.lintasan.hide();
    if (prev === 'riw' && t !== 'riw') MT.riwayat.reset();
    if (t === 'map') MT.lintasan.show();
    else if (t === 'riw') MT.riwayat.show();
    else MT.daySum();
  };

  // geser antar halaman
  function attach(el) {
    el.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (MT.gateOpen || MT.sheetOpen) return;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, on: false, dx: 0, t: Date.now(), el: el };
    });
    el.addEventListener('pointermove', function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.on) {
        if (Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy) * 1.6) { drag.on = true; try { el.setPointerCapture(e.pointerId); } catch (x) {} }
        else if (Math.abs(dy) > 14) { drag = null; return; }
        else return;
      }
      if ((idx === 0 && dx > 0) || (idx === PAGES.length - 1 && dx < 0)) dx = dx / 4;
      drag.dx = dx; place(dx, false);
    });
    function end(e) {
      if (!drag || e.pointerId !== drag.id) return;
      var d = drag; drag = null;
      if (!d.on) return;
      noClickUntil = Date.now() + 350;
      var W = $('main').clientWidth || 360, dt = Math.max(1, Date.now() - d.t), fast = Math.abs(d.dx) / dt > 0.5 && Math.abs(d.dx) > 40;
      var n = idx;
      if (Math.abs(d.dx) > W * 0.25 || fast) n = d.dx < 0 ? Math.min(PAGES.length - 1, idx + 1) : Math.max(0, idx - 1);
      if (n !== idx) MT.go(PAGES[n]); else place(0, true);
    }
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', function (e) { if (drag && e.pointerId === drag.id) { var w = drag.on; drag = null; if (w) place(0, true); } });
  }

  window.mtBack = function () {
    if (MT.gateOpen) return true;
    if ($('busy').classList.contains('on')) { var bx = $('busyX'); if (bx && bx.style.display !== 'none') bx.click(); return true; }
    var sh = document.querySelectorAll('.cfm');
    if (sh.length) { var top = sh[sh.length - 1], nb = top.querySelector('[data-n]'); if (nb) nb.click(); else { top.remove(); MT.sheetOpen = false; } return true; }
    if (MT.tab === 'map' && (MT.titik.backClose() || MT.lintasan.backClose())) return true;
    if (MT.tab === 'riw' && $('dayView').style.display !== 'none') { $('toMonth').click(); return true; }
    if (MT.tab !== 'home') { MT.go('home'); return true; }
    return false;
  };

  function start() {
    if (started) return; started = true;
    pager = $('pager');
    MT.initSpido(); if (MT.initKalib) MT.initKalib(); MT.initLintasan(); if (MT.initIkuti) MT.initIkuti(); MT.initRiwayat(); MT.initTitik(); MT.initBlok(); if (MT.initBlokPdf) MT.initBlokPdf();
    attach($('v-riw')); attach($('v-home')); attach($('top'));
    document.addEventListener('click', function (e) { if (Date.now() < noClickUntil) { e.stopPropagation(); e.preventDefault(); } }, true);
    $('nav').onclick = function (e) {
      var b = e.target.closest && e.target.closest('button[data-go]');
      if (b) MT.go(b.getAttribute('data-go'));
    };
    MT.pdf.ready.then(function () { if (MT.tab === 'riw') MT.riwayat.show(); });
    MT.go('home');
  }

  function boot() {
    try { if (!MT.profile) MT.showGate(start); else start(); } catch (e) { if (window.__dbg) window.__dbg('BOOT ' + e.message + ' ' + (e.stack || '').split('\n')[1]); }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
