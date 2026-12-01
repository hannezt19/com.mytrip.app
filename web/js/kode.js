/* My Trip - kode berkas titik (fmt 2): data lengkap dienkripsi AES-256-GCM, dibuka hanya oleh My Trip dan HZ Trip.
 * Bentuk:  kode = "MT2." + base64url( iv(12 byte) + ciphertext + tag(16 byte) )
 * Kunci   = SHA-256( UTF-8( SECRET ) ), tanpa AAD. Isi = JSON UTF-8.
 * Dipakai bersama HZ Trip: SECRET harus sama persis di kedua aplikasi. */
(function () {
  'use strict';
  var MT = window.MT, SECRET = 'mytrip-hztrip-kode-2026-a', PFX = 'MT2.', keyP = null;

  function sub() { return window.crypto && window.crypto.subtle; }
  function key() {
    if (keyP) return keyP;
    var s = sub();
    if (!s) return Promise.reject(new Error('Enkripsi tidak tersedia'));
    keyP = s.digest('SHA-256', new TextEncoder().encode(SECRET)).then(function (h) { return s.importKey('raw', h, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']); });
    return keyP;
  }
  function b64u(buf) {
    var u = new Uint8Array(buf), s = '', i;
    for (i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function unb64u(t) {
    var s = String(t).replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '=';
    var b = atob(s), u = new Uint8Array(b.length), i;
    for (i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
    return u;
  }

  MT.kode = {
    enc: function (obj) {
      return key().then(function (k) {
        var iv = window.crypto.getRandomValues(new Uint8Array(12));
        return sub().encrypt({ name: 'AES-GCM', iv: iv }, k, new TextEncoder().encode(JSON.stringify(obj))).then(function (ct) {
          var out = new Uint8Array(12 + ct.byteLength); out.set(iv, 0); out.set(new Uint8Array(ct), 12);
          return PFX + b64u(out);
        });
      });
    },
    // hasil: objek, atau null bila kode rusak / diubah / bukan dari aplikasi ini
    dec: function (str) {
      var t = String(str || '').trim();
      if (t.indexOf(PFX) !== 0) return Promise.resolve(null);
      return key().then(function (k) {
        var u = unb64u(t.slice(PFX.length));
        if (u.length < 12 + 16) return null;
        return sub().decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12) }, k, u.subarray(12)).then(function (pt) {
          var o = JSON.parse(new TextDecoder().decode(pt));
          return o && typeof o === 'object' ? o : null;
        });
      }).catch(function () { return null; });
    }
  };
})();
