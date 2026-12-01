/* My Trip - data diri wajib: nama panggilan (2-8 huruf), nama lengkap, NIP (4 atau 6 angka). Seri ponsel terbaca otomatis. */
(function () {
  'use strict';
  var MT = window.MT, $ = MT.$, KEY = 'mt_profile', cb = null, dev = { androidId: '', model: '' };

  function load() {
    var s = MT.ls.get(KEY);
    if (!s) return null;
    try {
      var o = JSON.parse(s);
      if (o && o.panggilan && o.lengkap && o.nip) return o;
      if (o && o.depan && o.nip) { // data v0.3.x: nama depan jadi panggilan, depan + belakang jadi nama lengkap
        var pg = String(o.depan).trim().split(/\s+/)[0].replace(/[^A-Za-z]/g, '').slice(0, 8);
        if (pg.length >= 2) {
          var n = {
            panggilan: pg, lengkap: (String(o.depan).trim() + (o.belakang ? ' ' + String(o.belakang).trim() : '')).slice(0, 40), nip: o.nip,
            androidId: o.androidId || '', model: o.model || '', at: o.at || Date.now()
          };
          n.depan = n.panggilan; n.belakang = ''; n.nama = n.lengkap;
          MT.ls.set(KEY, JSON.stringify(n));
          return n;
        }
      }
    } catch (e) {}
    return null; // data tidak dikenali: diminta diisi ulang
  }
  MT.profile = load();
  MT.gateOpen = false;

  MT.slug = function (s) {
    return String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  };

  var PGL_RE = /^[A-Za-z]{2,8}$/, LKP_RE = /^[A-Za-z][A-Za-z .'\-]{1,39}$/, NIP_RE = /^([0-9]{4}|[0-9]{6})$/;
  function vals() {
    return {
      panggilan: $('gDepan').value.trim(),
      lengkap: $('gBelakang').value.trim().replace(/\s+/g, ' '),
      nip: $('gNip').value.replace(/\s/g, '')
    };
  }
  function check() {
    var v = vals(), msg = '';
    if (v.panggilan && !PGL_RE.test(v.panggilan)) msg = 'Nama panggilan hanya huruf tanpa spasi, 2 sampai 8 huruf.';
    else if (v.lengkap && !LKP_RE.test(v.lengkap)) msg = 'Nama lengkap hanya huruf, 2 sampai 40 karakter.';
    else if (v.nip && !/^[0-9]*$/.test(v.nip)) msg = 'NIP hanya angka.';
    else if (v.nip.length >= 4 && !NIP_RE.test(v.nip)) msg = 'NIP harus tepat 4 atau 6 angka.';
    $('gErr').textContent = msg;
    $('gOk').disabled = !(PGL_RE.test(v.panggilan) && LKP_RE.test(v.lengkap) && NIP_RE.test(v.nip));
  }

  function save() {
    var v = vals();
    MT.confirm('Periksa data Anda', 'Nama panggilan: ' + v.panggilan + '\nNama lengkap: ' + v.lengkap + '\nNIP: ' + v.nip + '\nSeri ponsel: ' + (dev.model || '-') + '\n\nData tidak bisa diubah setelah disimpan.', 'Simpan', function () {
      var o = {
        panggilan: v.panggilan, lengkap: v.lengkap, nip: v.nip,
        androidId: dev.androidId || '', model: dev.model || '', at: Date.now()
      };
      o.depan = o.panggilan; o.belakang = ''; o.nama = o.lengkap;
      if (!MT.ls.set(KEY, JSON.stringify(o))) { MT.toast('Penyimpanan ponsel tidak tersedia, data diri gagal disimpan'); return; }
      MT.profile = o;
      $('gate').classList.remove('on');
      MT.gateOpen = false;
      if (cb) cb();
    });
  }

  MT.showGate = function (done) {
    cb = done; MT.gateOpen = true;
    $('gate').classList.add('on');
    ['gDepan', 'gBelakang', 'gNip'].forEach(function (id) { $(id).oninput = check; });
    $('gOk').onclick = save;
    MT.P.deviceInfo().then(function (d) { dev = d || dev; $('gModel').textContent = dev.model || '–'; }).catch(function () {});
    check();
  };
})();
