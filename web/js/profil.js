/* My Trip - data diri wajib: nama depan, nama belakang (boleh kosong), NIP (4 atau 6 angka). Seri ponsel terbaca otomatis. */
(function () {
  'use strict';
  var MT = window.MT, $ = MT.$, KEY = 'mt_profile', cb = null, dev = { androidId: '', model: '' };

  function load() {
    var s = MT.ls.get(KEY);
    if (!s) return null;
    try { var o = JSON.parse(s); if (o && o.depan && o.nip) return o; } catch (e) {}
    return null; // data versi lama (tanpa nama depan) diminta diisi ulang
  }
  MT.profile = load();
  MT.gateOpen = false;

  MT.slug = function (s) {
    return String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  };

  var NAMA_RE = /^[A-Za-z][A-Za-z .'\-]{1,19}$/, NIP_RE = /^([0-9]{4}|[0-9]{6})$/;
  function vals() {
    return {
      depan: $('gDepan').value.trim().replace(/\s+/g, ' '),
      belakang: $('gBelakang').value.trim().replace(/\s+/g, ' '),
      nip: $('gNip').value.replace(/\s/g, '')
    };
  }
  function check() {
    var v = vals(), msg = '';
    if (v.depan && !NAMA_RE.test(v.depan)) msg = 'Nama depan hanya huruf, 2 sampai 20 karakter.';
    else if (v.belakang && !NAMA_RE.test(v.belakang)) msg = 'Nama belakang hanya huruf, 2 sampai 20 karakter.';
    else if (v.nip && !/^[0-9]*$/.test(v.nip)) msg = 'NIP hanya angka.';
    else if (v.nip.length >= 4 && !NIP_RE.test(v.nip)) msg = 'NIP harus tepat 4 atau 6 angka.';
    $('gErr').textContent = msg;
    $('gOk').disabled = !(NAMA_RE.test(v.depan) && (!v.belakang || NAMA_RE.test(v.belakang)) && NIP_RE.test(v.nip));
  }

  function save() {
    var v = vals();
    MT.confirm('Periksa data Anda', 'Nama depan: ' + v.depan + '\nNama belakang: ' + (v.belakang || '-') + '\nNIP: ' + v.nip + '\nSeri ponsel: ' + (dev.model || '-') + '\n\nData tidak bisa diubah setelah disimpan.', 'Simpan', function () {
      var o = {
        depan: v.depan, belakang: v.belakang, nama: v.depan + (v.belakang ? ' ' + v.belakang : ''), nip: v.nip,
        androidId: dev.androidId || '', model: dev.model || '', at: Date.now()
      };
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
