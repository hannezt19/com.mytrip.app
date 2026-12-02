/* My Trip - ekspor KML satu hari: nama-nip-hari-tgl-bln-thn.kml, berisi semua trip hari itu */
(function () {
  'use strict';
  var MT = window.MT, p2 = MT.p2;

  function xml(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]; }); }
  function keyDate(key) { var a = key.split('-'); return new Date(+a[0], +a[1] - 1, +a[2]); }

  MT.kmlName = function (key) {
    var d = keyDate(key), pf = MT.profile || { nama: 'x', nip: '0' };
    return (MT.slug(pf.panggilan || pf.depan || pf.nama) || 'pengguna') + '-' + pf.nip + '-' + MT.HARI[d.getDay()] + '-' + p2(d.getDate()) + '-' + p2(d.getMonth() + 1) + '-' + String(d.getFullYear()).slice(2) + '.kml';
  };

  MT.tripsOfDay = function (key) {
    return MT.P.listTrips().then(function (r) {
      return (r.trips || []).filter(function (t) { return MT.dayKey(t.t0) === key; }).sort(function (a, b) { return a.t0 - b.t0; });
    });
  };
  MT.deletedOfDay = function (key) {
    return MT.P.listDeleted().then(function (r) {
      return (r.trips || []).filter(function (t) { return MT.dayKey(t.t0) === key; }).sort(function (a, b) { return a.t0 - b.t0; });
    }).catch(function () { return []; });
  };

  var COLORS = ['ff50d03f', 'ff18c5f5', 'ffffa500', 'ff5b5bff', 'fff07fa0', 'ffd4d400'];

  MT.buildKml = function (key) {
    var pf = MT.profile, name = MT.kmlName(key);
    return Promise.all([MT.tripsOfDay(key), MT.deletedOfDay(key)]).then(function (rs) {
      var trips = rs[0], dels = rs[1];
      var marks = MT.marks ? MT.marks.ofDay(key, true) : [], mdel = MT.marks ? MT.marks.delOfDay(key).length : 0;
      if (!trips.length && !marks.length) return null;
      var jobs = trips.map(function (t) { return MT.P.getPoints({ id: t.id }).then(function (r) { return MT.parseCsv(r.csv); }); });
      return Promise.all([Promise.all(jobs), Promise.all(marks.map(MT.markPlacemark))]).then(function (rr) {
        var all = rr[0], mpm = rr[1];
        var totM = 0, i, folders = [], styles = [];
        trips.forEach(function (t) { totM += t.dist || 0; });
        for (i = 0; i < COLORS.length; i++) styles.push('<Style id="s' + i + '"><LineStyle><color>' + COLORS[i] + '</color><width>4</width></LineStyle></Style>');
        trips.forEach(function (t, k) {
          var pts = all[k], coords = pts.map(function (p) { return p.lng.toFixed(6) + ',' + p.lat.toFixed(6) + ',' + Math.round(p.alt); }).join(' ');
          var durH = Math.max(1 / 3600, (t.t1 - t.t0) / 3600000), avg = (t.dist / 1000) / durH;
          var lbl = 'Trip ' + (k + 1) + ' · ' + MT.hm(t.t0) + '–' + MT.hm(t.t1);
          var desc = 'Jarak ' + MT.km(t.dist) + ' km, maks ' + Math.round(t.max) + ' km/j, rata-rata ' + Math.round(avg) + ' km/j, durasi ' + MT.dur(t.t1 - t.t0);
          var f = '<Folder><name>' + xml(lbl) + '</name>';
          f += '<Placemark><name>' + xml('Trip ' + (k + 1)) + '</name><description>' + xml(desc) + '</description><styleUrl>#s' + (k % COLORS.length) + '</styleUrl>' +
            '<TimeSpan><begin>' + new Date(t.t0).toISOString() + '</begin><end>' + new Date(t.t1).toISOString() + '</end></TimeSpan>' +
            '<ExtendedData><Data name="jarak_km"><value>' + (t.dist / 1000).toFixed(3) + '</value></Data><Data name="maks_kmj"><value>' + Math.round(t.max * 10) / 10 + '</value></Data><Data name="rata_kmj"><value>' + avg.toFixed(1) + '</value></Data><Data name="mulai"><value>' + MT.hms(t.t0) + '</value></Data><Data name="selesai"><value>' + MT.hms(t.t1) + '</value></Data><Data name="titik"><value>' + pts.length + '</value></Data><Data name="lokasi_palsu"><value>' + (t.mock || 0) + '</value></Data></ExtendedData>' +
            '<LineString><tessellate>1</tessellate><coordinates>' + coords + '</coordinates></LineString></Placemark>';
          if (pts.length) {
            var a = pts[0], z = pts[pts.length - 1];
            f += '<Placemark><name>Mulai ' + (k + 1) + ' ' + MT.hms(t.t0) + '</name><Point><coordinates>' + a.lng.toFixed(6) + ',' + a.lat.toFixed(6) + ',0</coordinates></Point></Placemark>';
            f += '<Placemark><name>Selesai ' + (k + 1) + ' ' + MT.hms(t.t1) + '</name><Point><coordinates>' + z.lng.toFixed(6) + ',' + z.lat.toFixed(6) + ',0</coordinates></Point></Placemark>';
          }
          folders.push(f + '</Folder>');
        });
        var delTxt = dels.map(function (d) { return MT.hm(d.t0) + '–' + MT.hm(d.t1) + ' ' + MT.km(d.dist || 0) + ' km'; }).join('; ');
        var ed = [
          ['nama_panggilan', pf.panggilan], ['nama_lengkap', pf.lengkap], ['nip', pf.nip], ['id_perangkat', pf.androidId], ['seri_ponsel', pf.model],
          ['tanggal', key], ['hari', MT.HARI[keyDate(key).getDay()]], ['diekspor', new Date().toISOString()],
          ['jumlah_trip', trips.length], ['jumlah_titik', marks.length], ['titik_dihapus', mdel], ['total_km', (totM / 1000).toFixed(3)],
          ['trip_dihapus', dels.length], ['ringkasan_dihapus', delTxt], ['aplikasi', 'My Trip ' + MT.version]
        ].map(function (x) { return '<Data name="' + x[0] + '"><value>' + xml(x[1]) + '</value></Data>'; }).join('');
        var text = '<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document>' +
          '<name>' + xml(name.replace(/\.kml$/, '')) + '</name>' +
          '<description>' + xml((pf.lengkap || pf.nama) + ' · NIP ' + pf.nip + ' · ' + MT.dayLabel(key) + ' · ' + trips.length + ' trip · ' + MT.km(totM) + ' km') + '</description>' +
          '<ExtendedData>' + ed + '</ExtendedData>' + styles.join('') + folders.join('') + (marks.length ? '<Folder><name>Titik tanda</name>' + mpm.join('') + '</Folder>' : '') + '</Document></kml>\n';
        return { name: name, text: text, count: trips.length, dist: totM, deleted: dels.length };
      });
    });
  };

  // simpan dan bagikan berkas teks
  var sharing = false;
  MT.saveText = function (name, text, mime) {
    var P = window.Capacitor && window.Capacitor.Plugins;
    if (MT.native && P && P.Filesystem) {
      if (sharing) { MT.toast('Masih ada proses bagikan, tunggu sebentar'); return Promise.resolve(); }
      sharing = true;
      return P.Filesystem.writeFile({ path: 'MyTrip/' + name, data: text, directory: 'CACHE', encoding: 'utf8', recursive: true }).then(function (w) {
        return P.Share ? P.Share.share({ title: name, url: w.uri, dialogTitle: 'Simpan atau bagikan' }) : null;
      }).catch(function (e) {
        var m = e && e.message || String(e);
        if (!/cancel/i.test(m)) MT.toast('Gagal menyimpan: ' + m);
      }).then(function () { sharing = false; });
    }
    try {
      var url = URL.createObjectURL(new Blob([text], { type: mime || 'application/vnd.google-earth.kml+xml' }));
      var a = document.createElement('a');
      a.href = url; a.download = name; document.body.appendChild(a); a.click(); document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    } catch (e) { MT.toast('Gagal menyimpan: ' + e.message); }
    return Promise.resolve();
  };
})();
