/* My Trip - suara mesin ala game balap saat Putar ulang di Lintasan (WebAudio, tanpa berkas suara).
   Nada mengikuti kecepatan titik yang sedang diputar (angka tercatat), bukan pengali putar. */
(function () {
  'use strict';
  var MT = window.MT, $ = MT.$;

  // 6 gigi: km/j per 1000 rpm. Pindah gigi naik di UP rpm, turun di DOWN rpm (histeresis).
  var RATIO = [6, 10, 15, 21, 28, 36], IDLE = 900, RED = 7200, UP = 6300, DOWN = 2800;
  var ac = null, N = null, timer = null, on = false;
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
    n.master.connect(comp); comp.connect(ac.destination);
    [n.o1, n.o2, n.o3, n.o4, n.lfo, n.noise].forEach(function (o) { o.start(); });
    N = n;
    return true;
  }

  function set(p, v, tau) { try { p.setTargetAtTime(v, ac.currentTime, tau || 0.05); } catch (e) { p.value = v; } }

  function silence() { if (N) set(N.master.gain, 0, 0.07); }

  function tick() {
    if (!on || !N) return;
    var st = MT.pbNow ? MT.pbNow() : null;
    if (!st || !st.on) { setOn(false); return; } // panel Putar ditutup: senyap dan tombol kembali mati
    if (!st.playing) { silence(); lastKmh = null; return; }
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
      silence();
      if (timer) { clearInterval(timer); timer = null; }
      try { if (ac && ac.state === 'running') setTimeout(function () { if (!on && ac) ac.suspend(); }, 400); } catch (e) {}
    }
  }

  var b0 = $('pbSnd');
  if (b0) b0.addEventListener('click', function () { setOn(!on); });
  MT.mesin = { state: function () { return { on: on, gear: gear + 1, rpm: Math.round(rpm), ctx: ac ? ac.state : 'none' }; }, tick: tick, set: setOn };
})();
