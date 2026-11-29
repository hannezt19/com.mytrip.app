/* My Trip - data diri wajib (nama dan NIP). Tanpa ini aplikasi tidak terbuka. */
(function () {
  'use strict';
  var MT = window.MT, $ = MT.$, KEY = 'mt_profile', cb = null;

  function load() {
    var s = MT.ls.get(KEY);
    if (!s) return null;
    try { var o = JSON.parse(s); if (o && o.nama && o.nip) return o; } catch (e) {}
    return null;
  }
  MT.profile = load();
  MT.gateOpen = false;

  MT.slug = function (s) {
    return String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  };

  var NAMA_RE = /^[A-Za-z][A-Za-z .'\-]{2,39}$/, NIP_RE = /^[0-9]{4,25}$/;
  function vals() { return { nama: $('gNama').value.trim().replace(/\s+/g, ' '), nip: $('gNip').value.replace(/\s/g, '') }; }
  function check() {
    var v = vals(), msg = '';
    if (v.nama && !NAMA_RE.test(v.nama)) msg = 'Nama hanya huruf, minimal 3 karakter.';
    else if (v.nip && !NIP_RE.test(v.nip)) msg = 'NIP hanya angka (4 sampai 25 digit).';
    $('gErr').textContent = msg;
    $('gOk').disabled = !(NAMA_RE.test(v.nama) && NIP_RE.test(v.nip));
  }

  function save() {
    var v = vals();
    MT.confirm('Periksa data Anda', 'Nama: ' + v.nama + '\nNIP: ' + v.nip + '\n\nData tidak bisa diubah setelah disimpan.', 'Simpan', function () {
      MT.P.deviceInfo().catch(function () { return {}; }).then(function (d) {
        var o = { nama: v.nama, nip: v.nip, androidId: d.androidId || '', model: d.model || '', at: Date.now() };
        if (!MT.ls.set(KEY, JSON.stringify(o))) { MT.toast('Penyimpanan ponsel tidak tersedia, data diri gagal disimpan'); return; }
        MT.profile = o;
        $('gate').classList.remove('on');
        MT.gateOpen = false;
        if (cb) cb();
      });
    });
  }

  MT.showGate = function (done) {
    cb = done; MT.gateOpen = true;
    $('gate').classList.add('on');
    $('gNama').oninput = check; $('gNip').oninput = check;
    $('gOk').onclick = save;
    check();
  };
})();
