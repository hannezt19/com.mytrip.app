/* My Trip - peta dasar satelit dengan cache lokal (IndexedDB), batas tetap 250 MB, hapus yang paling lama tidak dipakai */
(function () {
  'use strict';
  var MT = window.MT;
  var CAP = 250 * 1024 * 1024, dbp = null, total = -1, pruning = false, touched = {};

  function open() {
    if (dbp) return dbp;
    dbp = new Promise(function (res, rej) {
      try {
        var rq = indexedDB.open('mttiles', 1);
        rq.onupgradeneeded = function () {
          var db = rq.result;
          db.createObjectStore('tiles', { keyPath: 'k' });
          db.createObjectStore('use', { keyPath: 'k' });
        };
        rq.onsuccess = function () { res(rq.result); };
        rq.onerror = function () { rej(rq.error); };
      } catch (e) { rej(e); }
    });
    dbp.catch(function () {});
    return dbp;
  }
  function sizeNow() {
    if (total >= 0) return Promise.resolve(total);
    return open().then(function (db) {
      return new Promise(function (res) {
        var s = 0, rq = db.transaction('use', 'readonly').objectStore('use').openCursor();
        rq.onsuccess = function () {
          var c = rq.result;
          if (c) { s += c.value.sz || 0; c.continue(); } else { total = s; res(s); }
        };
        rq.onerror = function () { res(0); };
      });
    }).catch(function () { return 0; });
  }
  function get(k) {
    return open().then(function (db) {
      return new Promise(function (res) {
        var rq = db.transaction('tiles', 'readonly').objectStore('tiles').get(k);
        rq.onsuccess = function () {
          var r = rq.result;
          if (r && !touched[k]) {
            touched[k] = 1; // catat terakhir dipakai (sekali per sesi)
            try { db.transaction('use', 'readwrite').objectStore('use').put({ k: k, sz: r.b.size, t: Date.now() }); } catch (e) {}
          }
          res(r ? r.b : null);
        };
        rq.onerror = function () { res(null); };
      });
    }).catch(function () { return null; });
  }
  function put(k, blob) {
    return sizeNow().then(function () {
      return open().then(function (db) {
        return new Promise(function (res) {
          var tx = db.transaction(['tiles', 'use'], 'readwrite');
          tx.objectStore('tiles').put({ k: k, b: blob });
          tx.objectStore('use').put({ k: k, sz: blob.size, t: Date.now() });
          tx.oncomplete = function () { total += blob.size; touched[k] = 1; if (total > CAP) prune(); res(); };
          tx.onerror = function () { res(); };
        });
      });
    }).catch(function () {});
  }
  function prune() {
    if (pruning) return;
    pruning = true;
    open().then(function (db) {
      return new Promise(function (res) {
        var all = [], rq = db.transaction('use', 'readonly').objectStore('use').openCursor();
        rq.onsuccess = function () {
          var c = rq.result;
          if (c) { all.push(c.value); c.continue(); return; }
          all.sort(function (a, b) { return a.t - b.t; });
          var goal = CAP * 0.9, i = 0, tx = db.transaction(['tiles', 'use'], 'readwrite');
          while (total > goal && i < all.length) {
            tx.objectStore('tiles').delete(all[i].k); tx.objectStore('use').delete(all[i].k);
            total -= all[i].sz || 0; delete touched[all[i].k]; i++;
          }
          tx.oncomplete = function () { res(); }; tx.onerror = function () { res(); };
        };
        rq.onerror = function () { res(); };
      });
    }).catch(function () {}).then(function () { pruning = false; });
  }

  MT.TC = { get: get, put: put, size: sizeNow, cap: CAP };

  var Cls = null;
  MT.satLayer = function () {
    if (!Cls) {
      Cls = L.TileLayer.extend({
        createTile: function (coords, done) {
          var img = document.createElement('img'), url = this.getTileUrl(coords), k = coords.z + '/' + coords.x + '/' + coords.y;
          img.alt = ''; img.setAttribute('role', 'presentation');
          function show(b) {
            var u = URL.createObjectURL(b);
            img.onload = function () { URL.revokeObjectURL(u); done(null, img); };
            img.onerror = function () { URL.revokeObjectURL(u); done(null, img); };
            img.src = u;
          }
          get(k).then(function (b) {
            if (b) { show(b); return; }
            return fetch(url, { mode: 'cors' }).then(function (r) { if (!r.ok) throw new Error('http'); return r.blob(); }).then(function (bl) { put(k, bl); show(bl); });
          }).catch(function () { done(null, img); });
          return img;
        }
      });
    }
    return new Cls('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 21, maxNativeZoom: 17, attribution: 'Esri World Imagery', keepBuffer: 3
    });
  };
})();
