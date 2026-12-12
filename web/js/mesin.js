/* My Trip - suara mesin ala game balap saat Putar ulang di Lintasan (WebAudio, tanpa berkas suara).
   Nada mengikuti kecepatan titik yang sedang diputar (angka tercatat), bukan pengali putar. */
(function () {
  'use strict';
  var MT = window.MT, $ = MT.$;

  // 6 gigi: km/j per 1000 rpm. Pindah gigi naik di UP rpm, turun di DOWN rpm (histeresis).
  var RATIO = [6, 10, 15, 21, 28, 36], IDLE = 900, RED = 7200, UP = 6300, DOWN = 2800;
  var ac = null, N = null, timer = null, on = false;
  var passNext = 0, passLive = 0, gustAt = 0, gust = 1, passCount = 0;
  var gear = 0, rpm = IDLE, lastKmh = null, lastT = 0, accel = 0, loadS = 0.4, shiftAt = 0, shiftUntil = 0;

  function curve(k) {
    var c = new Float32Array(1024), i, x;
    for (i = 0; i < 1024; i++) { x = i / 512 - 1; c[i] = Math.tanh(x * k); }
    return c;
  }

  function build() {
    var A = window.AudioContext || window.webkitAudioContext;
    if (!A) return false;
    ac = new A();
    var n = {};
    n.master = ac.createGain(); n.master.gain.value = 0;
    var comp = ac.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 6;
    n.lp = ac.createBiquadFilter(); n.lp.type = 'lowpass'; n.lp.Q.value = 2.2; n.lp.frequency.value = 800;
    n.hp = ac.createBiquadFilter(); n.hp.type = 'highpass'; n.hp.frequency.value = 55;
    n.drive = ac.createGain(); n.drive.gain.value = 2;
    n.shaper = ac.createWaveShaper(); n.shaper.curve = curve(3); n.shaper.oversample = '2x';
    n.am = ac.createGain(); n.am.gain.value = 0.75;     // denyut silinder
    n.lfo = ac.createOscillator(); n.lfo.type = 'sine'; n.lfo.frequency.value = 28;
    n.lfoG = ac.createGain(); n.lfoG.gain.value = 0.25;
    n.lfo.connect(n.lfoG); n.lfoG.connect(n.am.gain);
    n.o1 = ac.createOscillator(); n.o1.type = 'sawtooth';
    n.o2 = ac.createOscillator(); n.o2.type = 'square';
    n.o3 = ac.createOscillator(); n.o3.type = 'sawtooth';
    n.o4 = ac.createOscillator(); n.o4.type = 'sine';   // raungan tinggi di putaran atas
    n.g1 = ac.createGain(); n.g1.gain.value = 0.5;
    n.g2 = ac.createGain(); n.g2.gain.value = 0.22;
    n.g3 = ac.createGain(); n.g3.gain.value = 0.35;
    n.g4 = ac.createGain(); n.g4.gain.value = 0;
    n.o1.connect(n.g1); n.o2.connect(n.g2); n.o3.connect(n.g3); n.o4.connect(n.g4);
    n.g1.connect(n.drive); n.g2.connect(n.drive); n.g3.connect(n.drive); n.g4.connect(n.drive);
    n.drive.connect(n.shaper); n.shaper.connect(n.am); n.am.connect(n.lp); n.lp.connect(n.hp); n.hp.connect(n.master);
    // desis angin dan ban
    var len = ac.sampleRate * 2, buf = ac.createBuffer(1, len, ac.sampleRate), d = buf.getChannelData(0), i;
    for (i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    n.noise = ac.createBufferSource(); n.noise.buffer = buf; n.noise.loop = true;
    n.nbp = ac.createBiquadFilter(); n.nbp.type = 'bandpass'; n.nbp.frequency.value = 900; n.nbp.Q.value = 0.7;
    n.ng = ac.createGain(); n.ng.gain.value = 0;
    n.noise.connect(n.nbp); n.nbp.connect(n.ng); n.ng.connect(n.master);
    // angin: derau lembut, makin kencang mengikuti kecepatan, dengan hembusan acak
    n.wlp = ac.createBiquadFilter(); n.wlp.type = 'lowpass'; n.wlp.frequency.value = 500; n.wlp.Q.value = 0.4;
    n.whp = ac.createBiquadFilter(); n.whp.type = 'highpass'; n.whp.frequency.value = 120;
    n.wg = ac.createGain(); n.wg.gain.value = 0;
    n.noise.connect(n.wlp); n.wlp.connect(n.whp); n.whp.connect(n.wg); n.wg.connect(n.master);
    n.comp = comp;
    n.master.connect(comp); comp.connect(ac.destination);
    [n.o1, n.o2, n.o3, n.o4, n.lfo, n.noise].forEach(function (o) { o.start(); });
    N = n;
    return true;
  }

  function set(p, v, tau) { try { p.setTargetAtTime(v, ac.currentTime, tau || 0.05); } catch (e) { p.value = v; } }

  // kendaraan lain yang berpapasan: mendekat, melintas (nada turun, efek Doppler), menjauh
  function pass(kind, mult, kmh) {
    if (!N || passLive >= 4) return;
    var t0 = ac.currentTime + 0.02, k = kind || (function () { var r = Math.random(); return r < 0.28 ? 'motor' : (r < 0.76 ? 'mobil' : 'truk'); })();
    var P = k === 'motor' ? { f: 150 + Math.random() * 70, lp: 2200, v: 0.16, d: 1.3 }
          : k === 'mobil' ? { f: 85 + Math.random() * 40, lp: 1100, v: 0.24, d: 1.7 }
          : { f: 50 + Math.random() * 25, lp: 650, v: 0.40, d: 2.3 };
    var dur = Math.max(0.7, P.d * (0.8 + Math.random() * 0.5) / Math.pow(Math.max(1, mult || 1), 0.3));
    var vol = P.v * (0.55 + 0.45 * Math.min(1, (kmh || 0) / 80)) * (0.8 + Math.random() * 0.4);
    var hi = 1.14, lo = 0.87, tm = t0 + dur * 0.5;
    var g = ac.createGain(), lp = ac.createBiquadFilter(), o = ac.createOscillator(), o2 = ac.createOscillator(), og = ac.createGain();
    var nz = ac.createBufferSource(), nb = ac.createBiquadFilter(), ng = ac.createGain(), pan = null;
    o.type = 'sawtooth'; o2.type = 'square'; og.gain.value = 0.35;
    o.frequency.setValueAtTime(P.f * hi, t0);
    o.frequency.setTargetAtTime(P.f * lo, tm - dur * 0.12, dur * 0.12);
    o2.frequency.setValueAtTime(P.f * 2 * hi, t0);
    o2.frequency.setTargetAtTime(P.f * 2 * lo, tm - dur * 0.12, dur * 0.12);
    lp.type = 'lowpass'; lp.Q.value = 1.2;
    lp.frequency.setValueAtTime(P.lp * 0.5, t0); lp.frequency.linearRampToValueAtTime(P.lp, tm); lp.frequency.linearRampToValueAtTime(P.lp * 0.35, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, tm);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(lp); o2.connect(og); og.connect(lp); lp.connect(g);
    // desis lewat (whoosh) bersama puncak lintasan
    nz.buffer = N.noise.buffer; nz.loop = true;
    nb.type = 'bandpass'; nb.Q.value = 0.8;
    nb.frequency.setValueAtTime(500, t0); nb.frequency.linearRampToValueAtTime(1300, tm); nb.frequency.linearRampToValueAtTime(400, t0 + dur);
    ng.gain.setValueAtTime(0.0001, t0); ng.gain.exponentialRampToValueAtTime(vol * (k === 'truk' ? 0.9 : 0.6), tm); ng.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    nz.connect(nb); nb.connect(ng); ng.connect(g);
    var out = g;
    if (ac.createStereoPanner) {
      pan = ac.createStereoPanner();
      var side = Math.random() < 0.5 ? -1 : 1;
      pan.pan.setValueAtTime(0.85 * side, t0); pan.pan.linearRampToValueAtTime(-0.85 * side, t0 + dur);
      g.connect(pan); out = pan;
    }
    out.connect(N.comp);
    o.start(t0); o2.start(t0); nz.start(t0);
    var end = t0 + dur + 0.1;
    o.stop(end); o2.stop(end); nz.stop(end);
    passLive++;
    o.onended = function () {
      passLive = Math.max(0, passLive - 1);
      try { out.disconnect(); g.disconnect(); } catch (e) {}
    };
  }

  // jeda acak antar kendaraan: makin rapat saat pengali besar dan saat kecepatan tinggi
  function nextGap(mult, kmh) {
    var mean = 14000 / Math.pow(Math.max(1, mult), 0.6) / Math.max(0.6, Math.min(1.6, 0.5 + kmh / 60));
    return Math.max(500, -Math.log(1 - Math.random()) * mean);
  }

  

  function silence() { if (N) set(N.master.gain, 0, 0.07); }

  function tick() {
    if (!on || !N) return;
    var st = MT.pbNow ? MT.pbNow() : null;
    if (!st || !st.on) { setOn(false); return; } // panel Putar ditutup: senyap dan tombol kembali mati
    if (!st.playing) { silence(); lastKmh = null; passNext = 0; return; }
    var now = performance.now(), kmh = Math.max(0, st.kmh || 0);
    // percepatan per detik waktu rekaman (dibagi pengali putar)
    if (lastKmh != null && now > lastT) {
      var dt = (now - lastT) / 1000 * Math.max(1, st.mult || 1), a = (kmh - lastKmh) / dt;
      accel += (Math.max(-12, Math.min(12, a)) - accel) * 0.3;
    }
    lastKmh = kmh; lastT = now;
    // gigi
    var want = kmh / RATIO[gear] * 1000;
    if (now - shiftAt > 450) {
      if (want > UP && gear < RATIO.length - 1) { gear++; shiftAt = now; shiftUntil = now + 320; }
      else if (want < DOWN && gear > 0) { gear--; shiftAt = now; shiftUntil = now + 200; }
    }
    var tgt = Math.max(IDLE, Math.min(RED, kmh / RATIO[gear] * 1000));
    rpm += (tgt - rpm) * (now < shiftUntil ? 0.18 : 0.4);
    // beban: gas dalam saat menambah kecepatan, lepas gas saat mengurangi
    var load = accel > 1.5 ? 1 : (accel < -2 ? -0.5 : 0.35);
    loadS += (load - loadS) * 0.25;
    var f = rpm / 60 * 4, shifting = now < shiftUntil;
    set(N.o1.frequency, f); set(N.o2.frequency, f * 2); set(N.o3.frequency, f * 1.006); set(N.o4.frequency, f * 6);
    set(N.lfo.frequency, rpm / 60 * 2);
    set(N.g4.gain, Math.max(0, (rpm - 4200) / 3000) * 0.07);
    set(N.lp.frequency, 380 + rpm * 0.55 + Math.max(0, loadS) * 700 + (shifting ? -300 : 0));
    set(N.drive.gain, 1.6 + Math.max(0, loadS) * 2.6 + rpm / 3200);
    var base = 0.10 + rpm / RED * 0.20;
    var vol = base * (loadS > 0.8 ? 1.25 : (loadS < 0 ? 0.6 : 1)) * (shifting ? 0.3 : 1);
    set(N.master.gain, Math.min(0.4, vol), 0.04);
    set(N.ng.gain, Math.min(0.12, kmh / 160 * 0.12), 0.1);
    // angin
    if (now > gustAt) { gust = 0.65 + Math.random() * 0.55; gustAt = now + 1200 + Math.random() * 2200; }
    var wv = Math.pow(Math.min(1, kmh / 110), 1.4);
    set(N.wg.gain, Math.min(0.30, wv * 0.30 * gust), 0.5);
    set(N.wlp.frequency, 350 + kmh * 9 * gust, 0.4);
    // kendaraan lain
    if (kmh >= 5) {
      if (!passNext) passNext = now + nextGap(st.mult || 1, kmh) * 0.5;
      if (now >= passNext) { passCount++; pass(null, st.mult || 1, kmh); passNext = now + nextGap(st.mult || 1, kmh); }
    } else passNext = 0;
  }

  function setOn(v) {
    on = v;
    var b = $('pbSnd');
    if (b) { b.classList.toggle('sel', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); }
    if (on) {
      if (!N && !build()) { on = false; MT.toast('Suara tidak didukung di perangkat ini', 3000); if (b) b.classList.remove('sel'); return; }
      try { if (ac.state === 'suspended') ac.resume(); } catch (e) {}
      gear = 0; rpm = IDLE; lastKmh = null; accel = 0; loadS = 0.4;
      if (!timer) timer = setInterval(tick, 60);
    } else {
      silence(); if (N) set(N.wg.gain, 0, 0.1);
      passNext = 0;
      if (timer) { clearInterval(timer); timer = null; }
      try { if (ac && ac.state === 'running') setTimeout(function () { if (!on && ac) ac.suspend(); }, 400); } catch (e) {}
    }
  }

  var b0 = $('pbSnd');
  if (b0) b0.addEventListener('click', function () { setOn(!on); });
  MT.mesin = { state: function () { return { on: on, gear: gear + 1, rpm: Math.round(rpm), ctx: ac ? ac.state : 'none', passes: passCount, live: passLive }; }, tick: tick, set: setOn, pass: function (k) { if (N) pass(k, 1, 60); } };
})();
