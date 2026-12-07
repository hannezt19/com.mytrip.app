/* My Trip - inti: pembantu umum, jembatan ke native (atau tiruan di browser), data diri tersimpan */
(function () {
  'use strict';
  var MT = window.MT = {};
  var cap = window.Capacitor;
  MT.version = '0.3.20';
  document.addEventListener('DOMContentLoaded', function () { var v = document.getElementById('verTxt'); if (v) v.textContent = 'Versi ' + MT.version; });
  MT.native = !!(cap && cap.isNativePlatform && cap.isNativePlatform());

  function $(id) { return document.getElementById(id); }
  MT.$ = $;
  MT.esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var tt = 0;
  MT.toast = function (m, ms) {
    var t = $('toast'); t.textContent = m; t.style.display = 'block';
    clearTimeout(tt); tt = setTimeout(function () { t.style.display = 'none'; }, ms || 2600);
  };
  MT.HARI = ['minggu', 'senin', 'selasa', 'rabu', 'kamis', 'jumat', 'sabtu'];
  MT.BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  function p2(n) { return (n < 10 ? '0' : '') + n; }
  MT.p2 = p2;
  MT.dayKey = function (t) { var d = new Date(t); return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); };
  MT.hm = function (t) { var d = new Date(t); return p2(d.getHours()) + ':' + p2(d.getMinutes()); };
  MT.hms = function (t) { var d = new Date(t); return p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds()); };
  MT.dayLabel = function (key) {
    var a = key.split('-'), d = new Date(+a[0], +a[1] - 1, +a[2]);
    return MT.HARI[d.getDay()] + ' ' + d.getDate() + ' ' + MT.BULAN[d.getMonth()] + ' ' + d.getFullYear();
  };
  MT.km = function (m) { return (m / 1000).toFixed(m >= 100000 ? 1 : 2).replace('.', ','); };
  MT.dur = function (ms) {
    var s = Math.max(0, Math.round(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60);
    return h ? h + ' j ' + m + ' m' : (m ? m + ' m' : s + ' d');
  };
  MT.zoneColor = function (kmh) { return kmh >= 90 ? '#FF5B50' : kmh >= 60 ? '#F5C518' : '#3FD07A'; };

  // penyimpanan kecil (data diri); aman bila localStorage tidak tersedia
  MT.ls = {
    get: function (k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { window.localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  };

  // dialog konfirmasi
  MT.confirm = function (title, msg, okLabel, fn, danger, onNo) {
    var d = document.createElement('div');
    d.className = 'cfm';
    d.innerHTML = '<div><b></b><p></p><div class="row"><button class="btn" data-n="1">Batal</button><button class="btn pri" data-y="1"></button></div></div>';
    d.querySelector('b').textContent = title;
    d.querySelector('p').textContent = msg;
    var ok = d.querySelector('[data-y]'); ok.textContent = okLabel;
    if (danger) { ok.style.background = 'var(--r)'; ok.style.borderColor = 'var(--r)'; ok.style.color = '#fff'; }
    d.onclick = function (e) {
      if (e.target.getAttribute('data-y')) { d.remove(); MT.sheetOpen = false; fn(); }
      else if (e.target.getAttribute('data-n') || e.target === d) { d.remove(); MT.sheetOpen = false; if (onNo) onNo(); }
    };
    MT.sheetOpen = true;
    document.body.appendChild(d);
  };
  MT.busy = function (on, title, msg, pct, onCancel) {
    var b = $('busy'), x = $('busyX');
    if (x) { x.style.display = on && onCancel ? 'block' : 'none'; x.onclick = on && onCancel ? onCancel : null; }
    if (!on) { b.classList.remove('on'); return; }
    b.classList.add('on');
    $('busyT').textContent = title || 'Memproses…';
    $('busyM').textContent = msg || '';
    $('busyBar').style.width = Math.round((pct || 0) * 100) + '%';
  };

  // CSV potongan -> larik titik
  MT.parseCsv = function (csv) {
    var out = [], lines = String(csv || '').split('\n'), i;
    for (i = 0; i < lines.length; i++) {
      var p = lines[i].split(',');
      if (p.length < 5) continue;
      var t = +p[0], la = +p[1], lo = +p[2];
      if (!isFinite(t) || !isFinite(la) || !isFinite(lo)) continue;
      out.push({ t: t, lat: la, lng: lo, v: +p[3] || 0, acc: +p[4] || 0, alt: +p[5] || 0 });
    }
    return out;
  };

  // ---------- jembatan ke native ----------
  function realPlugin() {
    if (!cap) return null;
    try { return cap.registerPlugin ? cap.registerPlugin('MyTrip') : (cap.Plugins && cap.Plugins.MyTrip); } catch (e) { return null; }
  }

  // tiruan untuk uji di browser (tanpa ponsel): mengirim titik palsu dan memotong potongan sendiri
  function mockPlugin() {
    var L = {}, trips = [], deleted = [], csv = {}, seg = null, st = { session: false, state: 'idle', segId: null, dist: 0, max: 0, t0: 0, gps: true, permission: true };
    var timer = null, locTimer = null, lat = -4.95, lng = 105.2, tick = 0, phase = 'rec';
    function emit(n, o) { (L[n] || []).forEach(function (f) { try { f(o); } catch (e) {} }); }
    function closeSeg() {
      if (!seg) return;
      if (seg.n >= 5 && st.dist >= 30) {
        var m = { id: seg.id, t0: seg.t0, t1: seg.t1, dist: Math.round(st.dist), max: Math.round(st.max * 10) / 10, n: seg.n };
        trips.push(m); csv[seg.id] = seg.rows.join('\n') + '\n';
      }
      seg = null; st.segId = null; st.dist = 0; st.max = 0; st.t0 = 0;
    }
    function step() {
      tick++;
      var t = Date.now();
      if (phase === 'rec') {
        if (!seg) { seg = { id: String(t), t0: t, t1: t, n: 0, rows: [] }; st.segId = seg.id; st.t0 = t; }
        var v = 11 + 3 * Math.sin(tick / 6); // m/s
        lat += 0.00006; lng += 0.00008;
        st.dist += v * 0.2; st.max = Math.max(st.max, v * 3.6);
        seg.rows.push([t, lat.toFixed(6), lng.toFixed(6), v.toFixed(2), '5.0', '10'].join(',')); seg.n++; seg.t1 = t;
        emit('fix', { t: t, lat: lat, lng: lng, v: v, acc: 5 });
        if (tick % 40 === 0) { closeSeg(); phase = 'wait'; st.state = 'wait'; emit('state', st); }
      } else {
        emit('fix', { t: t, lat: lat, lng: lng, v: 0, acc: 5 });
        if (tick % 25 === 0) { phase = 'rec'; st.state = 'rec'; emit('state', st); }
      }
    }
    return {
      addListener: function (n, f) { (L[n] = L[n] || []).push(f); return Promise.resolve({ remove: function () {} }); },
      ensurePermissions: function () { return Promise.resolve({ granted: true }); },
      start: function () { st.session = true; st.state = 'rec'; phase = 'rec'; clearInterval(timer); timer = setInterval(step, 200); emit('state', st); return Promise.resolve(st); },
      stop: function () { clearInterval(timer); closeSeg(); st.session = false; st.state = 'idle'; emit('state', st); return Promise.resolve(st); },
      status: function () { return Promise.resolve(JSON.parse(JSON.stringify(st))); },
      listTrips: function () { return Promise.resolve({ trips: trips.slice() }); },
      listDeleted: function () { return Promise.resolve({ trips: deleted.slice() }); },
      getPoints: function (o) { return Promise.resolve({ csv: csv[o.id] || (seg && seg.id === o.id ? seg.rows.join('\n') : '') }); },
      deleteTrip: function (o) {
        var i; for (i = 0; i < trips.length; i++) if (trips[i].id === o.id) { var g = trips.splice(i, 1)[0]; g.delAt = Date.now(); deleted.push(g); delete csv[o.id]; return Promise.resolve({ ok: true }); }
        return Promise.resolve({ ok: false });
      },
      deviceInfo: function () { return Promise.resolve({ androidId: 'mock0123456789ab', model: 'SM-A155F', sdk: 0 }); },
      locateStart: function () {
        var n = 0; clearInterval(locTimer);
        locTimer = setInterval(function () { n++; emit('locfix', { t: Date.now(), lat: -4.95 + n * 0.00001, lng: 105.2, acc: Math.max(6, 60 - n * 6), v: 0, mock: !!window.__mockLoc }); }, 500);
        return Promise.resolve({ gps: true });
      },
      locateStop: function () { clearInterval(locTimer); return Promise.resolve(); },
      __emit: emit,
      openMap: function (o) { try { window.__lastMap = o; window.open(o.nav ? 'https://www.google.com/maps/dir/?api=1&destination=' + o.lat + ',' + o.lng + '&travelmode=driving' : 'https://www.google.com/maps/search/?api=1&query=' + o.lat + ',' + o.lng, '_blank'); } catch (e) {} return Promise.resolve(); },
      getSharedFile: function () { var t = window.__sharedText || '', b = window.__sharedB64 || ''; window.__sharedText = ''; window.__sharedB64 = ''; return Promise.resolve({ text: t, b64: b }); },
      __seed: function (t, c) { trips.push(t); csv[t.id] = c; }
    };
  }
  MT.P = (MT.native && realPlugin()) || mockPlugin();
  MT.isMock = !(MT.native && realPlugin());
})();
