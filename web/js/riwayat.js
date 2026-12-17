/* My Trip - halaman Riwayat: daftar 30 hari, rincian per hari, hapus satu trip utuh, ekspor KML, info, impor PDF (tombol tersembunyi) */
(function () {
  'use strict';
  var MT = window.MT, $ = MT.$, key = MT.dayKey(Date.now()), view = 'month', openA = {}, dpOpen = false;
  var BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

  function todayKey() { return MT.dayKey(Date.now()); }
  function shift(k, n) { var a = k.split('-'), d = new Date(+a[0], +a[1] - 1, +a[2] + n); return MT.dayKey(d.getTime()); }

  function setView(v) {
    view = v;
    $('monthView').style.display = v === 'month' ? 'block' : 'none';
    $('dayView').style.display = v === 'day' ? 'block' : 'none';
    $('v-riw').scrollTop = 0;
  }

  // ---------- HM = waktu bergerak (kecepatan titik >= 3 km/j); disimpan per trip supaya cepat ----------
  var MV_MIN = 3 / 3.6, MV_GAP = 10000, mvC = {}, mvBusy = false;
  try { mvC = JSON.parse(localStorage.getItem('mt_mv') || '{}') || {}; } catch (e) { mvC = {}; }
  function mvSave() { try { localStorage.setItem('mt_mv', JSON.stringify(mvC)); } catch (e) {} }
  function mvCalc(csv) {
    var p = MT.parseCsv(csv), ms = 0, i, dt;
    for (i = 1; i < p.length; i++) { dt = p[i].t - p[i - 1].t; if (dt <= 0) continue; if (dt > MV_GAP) dt = MV_GAP; if (p[i].v >= MV_MIN) ms += dt; }
    return ms;
  }
  function mvOf(t) { return mvC[t.id] != null ? mvC[t.id] : Math.max(0, (t.t1 || 0) - (t.t0 || 0)); }
  function mvFill(miss) { // hitung trip yang belum punya waktu bergerak, satu per satu
    if (mvBusy || !miss.length) return Promise.resolve(false);
    mvBusy = true;
    var i = 0;
    function next() {
      if (i >= miss.length) { mvBusy = false; mvSave(); return Promise.resolve(true); }
      var t = miss[i++];
      return MT.P.getPoints({ id: t.id }).then(function (r) { mvC[t.id] = mvCalc(r.csv); }, function () { mvC[t.id] = Math.max(0, (t.t1 || 0) - (t.t0 || 0)); }).then(function () { return new Promise(function (ok) { setTimeout(ok, 0); }).then(next); });
    }
    return next();
  }

  function fmt1(v) { return (v >= 100 ? String(Math.round(v)) : (Math.round(v * 10) / 10).toFixed(1).replace('.', ',')).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); }
  function cols(o) {
    var hm = o.ms / 3600000, km = o.d / 1000, avg = hm > 0 ? km / hm : 0;
    function c(l, v) { return '<div><i>' + l + '</i><b>' + v + '</b></div>'; }
    return '<div class="rg">' + c('MAX', Math.round(o.mx)) + c('AVG', Math.round(avg)) + c('HM', fmt1(hm)) + c('KM', fmt1(km)) + c('TRIP', o.n) + '</div>';
  }
  function add(o, t) { o.n += t.n; o.d += t.d; o.ms += t.ms; if (t.mx > o.mx) o.mx = t.mx; }
  function newO() { return { n: 0, d: 0, ms: 0, mx: 0, kd: 0 }; }
  function kmode(t) { return t.kal === 'd' ? 1 : t.kal === 'g' ? 2 : 0; }
  function ktag(f) { return f === 1 ? 'DASBOR' : f === 2 ? 'GPS ASLI' : f === 3 ? 'CAMPUR' : ''; }

  function renderMonth() {
    return MT.P.listTrips().then(function (r) {
      var by = {}, miss = [];
      (r.trips || []).forEach(function (t) {
        var k = MT.dayKey(t.t0);
        var o = by[k] || (by[k] = newO()); o.n++; o.d += t.dist || 0; o.ms += mvOf(t); o.kd |= kmode(t); if ((t.max || 0) > o.mx) o.mx = t.max;
        if (mvC[t.id] == null && t.t1 > t.t0 && !(MT.S && MT.S.segId === t.id)) miss.push(t);
      });
      if (miss.length) mvFill(miss).then(function (done) { if (done && view === 'month') renderMonth(); });
      var days = Object.keys(by).sort().reverse(), tk = todayKey(), ym0 = tk.slice(0, 7), y0 = tk.slice(0, 4);
      var mon = {}, yr = {}, cur = '';
      days.forEach(function (k) {
        var ym = k.slice(0, 7), y = k.slice(0, 4);
        var wd = new Date(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10)).getDay();
        var row = '<div class="mrow' + (ktag(by[k].kd) ? ' kx' : '') + '" data-k="' + k + '"><div class="rt w' + wd + '"><big>' + k.slice(8, 10) + '</big><small>' + k.slice(5, 7) + '-' + k.slice(2, 4) + '</small></div>' + cols(by[k]) + (ktag(by[k].kd) ? '<span class="kt">' + ktag(by[k].kd) + '</span>' : '') + '</div>';
        if (ym >= ym0) { cur += row; return; }
        var m = mon[ym] || (mon[ym] = { ym: ym, o: newO(), h: '' }); add(m.o, by[k]); m.h += row;
        var yy = yr[y] || (yr[y] = { o: newO(), ms: {} }); add(yy.o, by[k]); yy.ms[ym] = m;
      });
      function acc(id, big, small, o, body) {
        return '<div class="acc' + (openA[id] ? ' open' : '') + '" data-a="' + id + '"><button class="accb"><div class="rt"><big' + (small ? '' : ' class="yr"') + '>' + big + '</big>' + (small ? '<small>' + small + '</small>' : '') + '</div>' + cols(o) + '<i>▾</i></button><div class="accbody" style="display:' + (openA[id] ? 'block' : 'none') + '">' + body + '</div></div>';
      }
      var h = cur;
      Object.keys(mon).sort().reverse().forEach(function (ym) { if (ym.slice(0, 4) === y0) h += acc('m' + ym, ym.slice(5, 7), ym.slice(0, 4), mon[ym].o, mon[ym].h); });
      Object.keys(yr).sort().reverse().forEach(function (y) {
        if (y === y0) return;
        var b = '';
        Object.keys(yr[y].ms).sort().reverse().forEach(function (ym) { var m = yr[y].ms[ym]; b += acc('m' + ym, ym.slice(5, 7), ym.slice(0, 4), m.o, m.h); });
        h += acc('y' + y, y, '', yr[y].o, b);
      });
      $('monthList').innerHTML = h || '<div class="empty">Belum ada trip.</div>';
    });
  }

  function renderDay() {
    $('dDate').value = key; $('dDate').max = todayKey();
    $('dNext').disabled = key >= todayKey();
    return MT.tripsOfDay(key).then(function (tr) {
      var d = 0, mx = 0;
      tr.forEach(function (t) { d += t.dist || 0; if (t.max > mx) mx = t.max; });
      $('rN').textContent = tr.length; $('rKm').textContent = tr.length ? MT.km(d) : '0'; $('rMax').textContent = tr.length ? Math.round(mx) : '–';
      var h = '';
      tr.forEach(function (t, i) {
        var hrs = Math.max(1 / 3600, mvOf(t) / 3600000);
        h += '<div class="trip"><div class="h"><b>Trip ' + (i + 1) + '</b><span>' + MT.hm(t.t0) + ' – ' + MT.hm(t.t1) + '</span></div>' +
          '<div class="m">' + MT.km(t.dist) + ' km · maks ' + Math.round(t.max) + ' km/j · rata-rata ' + Math.round(t.dist / 1000 / hrs) + ' km/j · ' + MT.dur(t.t1 - t.t0) + (t.kal ? ' · ' + (t.kal === 'd' ? 'Dasbor' : 'GPS asli') : '') + '</div>' + (t.mock > 0 ? '<div class="m" style="color:var(--r);font-weight:700">Lokasi palsu terdeteksi (' + t.mock + ' titik)</div>' : '') +
          '<div class="row"><button class="btn sm" data-v="' + MT.esc(t.id) + '">Lihat di peta</button><button class="btn sm danger" data-d="' + MT.esc(t.id) + '">Hapus</button></div></div>';
      });
      $('tripList').innerHTML = h || '<div class="empty">Tidak ada trip pada hari ini.</div>';
      $('btnKml').disabled = !tr.length;
      $('toMap').disabled = !tr.length;
      $('kmlNote').textContent = tr.length ? 'Berkas: ' + MT.kmlName(key) : 'Tidak ada yang bisa diekspor.';
      MT.trips = tr;
    });
  }

  function kv(a, b) { return '<div class="kv"><span>' + a + '</span><b>' + MT.esc(b) + '</b></div>'; }
  function renderInfo() {
    var pf = MT.profile || {}, p = MT.pdf.info();
    return Promise.all([MT.TC.size(), MT.P.listDeleted().catch(function () { return { trips: [] }; })]).then(function (r) {
      renderBlok();
      var mb = (r[0] / 1048576).toFixed(0), del = (r[1].trips || []).length;
      $('info').innerHTML = kv('Nama panggilan', pf.panggilan || '-') + kv('Nama lengkap', pf.lengkap || '-') + kv('NIP', pf.nip || '-') + kv('Seri ponsel', pf.model || '-') + kv('ID perangkat', pf.androidId || '-') +
        kv('Cache peta satelit', mb + ' MB dari ' + Math.round(MT.TC.cap / 1048576) + ' MB') +
        kv('Peta PDF', p ? p.name + ' (' + (p.bytes / 1048576).toFixed(1) + ' MB)' : 'Belum ada') +
        kv('Trip dihapus', String(del));
    });
  }

  function renderBlok() {
    var i = MT.blok && MT.blok.info(), el = $('blokInfo'); if (!el) return;
    el.textContent = i ? 'Master: ' + i.name + ' · ' + i.n + ' blok' + (i.tgl ? ' · diekspor ' + i.tgl : '') + (MT.blok.isOn() ? '' : ' · disembunyikan') : 'Belum ada data blok. Impor berkas .hztrip dari HZ Trip.';
    $('blokImp').textContent = i ? 'Ganti data blok' : 'Impor data blok';
    var hp = !!(MT.pdf && MT.pdf.has && MT.pdf.has());
    $('mapPdf').textContent = hp ? 'Ganti peta PDF' : 'Pasang peta PDF';
    $('dpSum').innerHTML = i ? '<strong>' + i.n + '</strong> blok' : (hp ? 'peta terpasang' : 'belum ada');
  }

  function refresh() { renderBlok(); return view === 'day' ? renderDay() : Promise.all([renderMonth(), renderInfo()]); }

  MT.riwayat = {
    show: function () { refresh(); },
    reset: function () { setView('month'); }
  };

  // ---------- ganti peta PDF (tekan lama judul RIWAYAT) ----------
  // pemilih berkas bawaan Android (dibuka di folder Download); cadangan: kolom berkas biasa
  function chooseFile() {
    var P = window.Capacitor && window.Capacitor.Plugins, fsP = MT.native && P && P.Filesystem;
    if (MT.native && !MT.isMock && MT.P.pickPdf && fsP) {
      return MT.P.pickPdf().then(function (r) {
        var C = window.Capacitor;
        return fsP.getUri({ path: r.path, directory: 'CACHE' }).then(function (u) {
          return fetch(C.convertFileSrc(u.uri)).then(function (x) { if (!x.ok) throw new Error('baca'); return x.blob(); });
        }).catch(function () {
          return fsP.readFile({ path: r.path, directory: 'CACHE' }).then(function (d) { return fetch('data:application/pdf;base64,' + d.data).then(function (x) { return x.blob(); }); });
        }).then(function (blob) {
          return new File([blob], r.name || 'peta.pdf', { type: 'application/pdf' });
        });
      }).catch(function (e) {
        var msg = e && e.message || String(e);
        if (/batal|cancel/i.test(msg)) return null;
        throw e;
      });
    }
    return new Promise(function (res) {
      var inp = $('pdfIn');
      inp.onchange = function () { res(inp.files && inp.files[0] || null); };
      inp.value = ''; inp.click();
    });
  }

  function chip(t) { var c = $('pdfProg'); if (!c) return; if (t) { c.textContent = t; c.style.display = 'block'; } else c.style.display = 'none'; }

  function doImport(f, replace) {
    MT.pdfBusy = true;
    if (!replace) {
      MT.busy(true, 'Memasang peta PDF', 'Jangan tutup aplikasi. Ini bisa beberapa menit.', 0);
      MT.pdf.import(f, function (p) { MT.busy(true, 'Memasang peta PDF', Math.round(p * 100) + '%', p); }).then(function () {
        if (MT.pdfsrc) MT.pdfsrc.commit();
        MT.busy(false); MT.pdfBusy = false; MT.toast('Peta PDF terpasang', 3000); renderInfo(); MT.lintasan.pdfChanged();
      }).catch(function (e) {
        MT.busy(false); MT.pdfBusy = false; MT.toast(e && e.message || 'Gagal memasang peta PDF', 7000);
        renderInfo(); MT.lintasan.pdfChanged();
      });
      return;
    }
    // ganti: peta lama tetap dipakai, peta baru disiapkan di latar; pindah saat 80%, lalu cache lama dihapus
    chip('Menyiapkan peta baru 0%');
    MT.toast('Menyiapkan peta baru. Peta lama tetap dipakai sampai 80%.', 4500);
    MT.pdf.replace(f, function (p) { chip('Menyiapkan peta baru ' + Math.round(p * 100) + '%'); }, function () {
      if (MT.pdfsrc) MT.pdfsrc.commit();
      MT.toast('Sekarang memakai peta baru: ' + f.name, 4500); renderInfo(); MT.lintasan.pdfChanged(true);
    }).then(function () {
      chip(''); MT.pdfBusy = false; renderInfo(); MT.lintasan.pdfChanged(true);
    }).catch(function (e) {
      chip(''); MT.pdfBusy = false; MT.toast((e && e.message || 'Gagal memasang peta PDF') + ' Peta lama tidak diubah.', 7000);
      renderInfo(); MT.lintasan.pdfChanged(true);
    });
  }

  MT.choosePdf = chooseFile;
  function pickPdf() {
    if (MT.sheetOpen || MT.pdfBusy) { if (MT.pdfBusy) MT.toast('Peta PDF sedang diproses, tunggu sampai selesai', 3500); return; }
    chooseFile().then(function (f) {
      if (f && MT.pdfsrc) MT.pdfsrc.save(f);
      if (!f) return;
      var old = MT.pdf.info();
      if (!old) { doImport(f, false); return; }
      MT.confirm('Ganti peta PDF?', 'Lama: ' + old.name + '\nBaru: ' + f.name + '\n\nPeta lama tetap dipakai sampai peta baru siap 80%, lalu dihapus otomatis.', 'Ganti', function () { doImport(f, true); });
    }).catch(function (e) { MT.toast('Gagal membuka pemilih berkas: ' + (e && e.message || e), 4500); });
  }

  MT.initRiwayat = function () {
    setView('month');
    if (MT.blok) MT.blok.onChange(renderBlok);
    $('dpBtn').onclick = function () { dpOpen = !dpOpen; $('dpBody').style.display = dpOpen ? 'block' : 'none'; $('dpAcc').classList.toggle('open', dpOpen); };
    // ketuk = pasang/ganti peta PDF; tekan lama = buat blok dari PDF
    (function () {
      var b = $('mapPdf'), tm = null, lg = false;
      function stop() { clearTimeout(tm); tm = null; }
      b.addEventListener('pointerdown', function () {
        lg = false; stop();
        tm = setTimeout(function () {
          lg = true; tm = null;
          if (!(MT.pdf && MT.pdf.has && MT.pdf.has())) { MT.toast('Pasang peta PDF dulu', 3000); return; }
          if (MT.blokpdf && MT.blokpdf.start) MT.blokpdf.start();
        }, 600);
      });
      b.addEventListener('pointerup', stop); b.addEventListener('pointerleave', stop); b.addEventListener('pointercancel', stop);
      b.addEventListener('contextmenu', function (e) { e.preventDefault(); });
      b.addEventListener('click', function () { if (lg) { lg = false; return; } pickPdf(); });
    })();
    $('titikImp').onclick = function () { $('kmlIn').value = ''; $('kmlIn').click(); };
    $('monthList').onclick = function (e) {
      var ab = e.target.closest && e.target.closest('.accb');
      if (ab) {
        var box = ab.parentNode, id = box.getAttribute('data-a'), op = !box.classList.contains('open');
        openA[id] = op; box.classList.toggle('open', op); box.querySelector('.accbody').style.display = op ? 'block' : 'none';
        return;
      }
      var r = e.target.closest && e.target.closest('.mrow');
      if (!r) return;
      key = r.getAttribute('data-k'); setView('day'); renderDay();
    };
    $('toMonth').onclick = function () { setView('month'); renderMonth(); };
    $('toMap').onclick = function () { MT.lintasan.focus(key, null); MT.go('map'); };
    $('dPrev').onclick = function () { key = shift(key, -1); renderDay(); };
    $('dNext').onclick = function () { if (key < todayKey()) { key = shift(key, 1); renderDay(); } };
    $('dDate').onchange = function () { if (this.value && this.value <= todayKey()) { key = this.value; renderDay(); } };
    MT.on('trips', function () { if (MT.tab === 'riw') refresh(); });

    $('tripList').onclick = function (e) {
      var v = e.target.getAttribute('data-v'), d = e.target.getAttribute('data-d');
      if (v) { MT.lintasan.focus(key, v); MT.go('map'); return; }
      if (d) {
        var t = (MT.trips || []).filter(function (x) { return String(x.id) === d; })[0];
        if (!t) return;
        MT.confirm('Hapus trip ini?', MT.hm(t.t0) + '–' + MT.hm(t.t1) + ' · ' + MT.km(t.dist) + ' km\n\nSeluruh trip dihapus (tidak bisa sebagian). Penghapusan dicatat dan ikut tertulis di KML.', 'Hapus', function () {
          MT.P.deleteTrip({ id: d }).then(function () { MT.toast('Trip dihapus'); renderDay(); MT.daySum(); MT.lintasan.reload(); });
        }, true);
      }
    };

    $('btnKml').onclick = function () {
      var b = this; b.disabled = true;
      MT.buildKml(key).then(function (r) {
        if (!r) { MT.toast('Tidak ada trip pada hari ini'); return; }
        return MT.saveText(r.name, r.text);
      }).catch(function (e) { MT.toast('Gagal membuat KML: ' + (e && e.message || e), 4000); }).then(function () { b.disabled = false; });
    };

    // tekan lama judul "RIWAYAT" (hanya di halaman Riwayat)
    var tm = 0, sx = 0, sy = 0, z = $('ttl');
    function cancel() { clearTimeout(tm); tm = 0; }
    z.addEventListener('pointerdown', function (e) {
      if (MT.tab !== 'riw') return;
      sx = e.clientX; sy = e.clientY; cancel();
      tm = setTimeout(function () { tm = 0; if (navigator.vibrate) try { navigator.vibrate(30); } catch (x) {} pickPdf(); }, 700);
    });
    z.addEventListener('pointermove', function (e) { if (tm && Math.hypot(e.clientX - sx, e.clientY - sy) > 12) cancel(); });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (n) { z.addEventListener(n, cancel); });
    z.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  };
})();
