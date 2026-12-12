package com.mytrip.app;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTrack;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;

import java.util.Locale;

/**
 * Peringatan batas kecepatan: nada "ding-dong" ala bandara (disintesis, tanpa berkas suara),
 * lalu suara "Anda melewati batas kecepatan" (TTS bawaan Android), ding-dong penutup, plus getar.
 * Memakai volume media; musik yang sedang berputar dikecilkan sebentar (audio focus).
 */
final class SpeedAlert {
    private SpeedAlert() {
    }

    private static final int RATE = 22050;
    private static final long SPEAK_DELAY_MS = 1500L;
    private static final String TXT_ID = "Anda melewati batas kecepatan";
    private static final String TXT_EN = "You are exceeding the speed limit";

    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static TextToSpeech tts = null;
    private static boolean ttsReady = false;
    private static boolean ttsId = true;
    private static short[] tone = null;
    private static long busyUntil = 0L;
    private static AudioFocusRequest focusReq = null;
    private static final AudioManager.OnAudioFocusChangeListener FOCUS_L = new AudioManager.OnAudioFocusChangeListener() {
        @Override
        public void onAudioFocusChange(int change) {
        }
    };

    private static AudioAttributes attrs() {
        return new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                .build();
    }

    /** Siapkan TTS dan nada lebih dulu supaya bunyi seketika saat dibutuhkan. */
    static void warm(final Context c) {
        final Context app = c.getApplicationContext();
        if (tone == null) tone = makeTone();
        MAIN.post(new Runnable() {
            @Override
            public void run() {
                if (tts != null) return;
                try {
                    tts = new TextToSpeech(app, new TextToSpeech.OnInitListener() {
                        @Override
                        public void onInit(int status) {
                            if (status != TextToSpeech.SUCCESS || tts == null) {
                                ttsReady = false;
                                return;
                            }
                            int r = tts.setLanguage(new Locale("id", "ID"));
                            ttsId = !(r == TextToSpeech.LANG_MISSING_DATA || r == TextToSpeech.LANG_NOT_SUPPORTED);
                            if (!ttsId) {
                                int r2 = tts.setLanguage(Locale.US);
                                if (r2 == TextToSpeech.LANG_MISSING_DATA || r2 == TextToSpeech.LANG_NOT_SUPPORTED) {
                                    ttsReady = false;
                                    return;
                                }
                            }
                            try {
                                tts.setAudioAttributes(attrs());
                            } catch (Throwable ignored) {
                            }
                            tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                                @Override
                                public void onStart(String id) {
                                }

                                @Override
                                public void onDone(String id) {
                                    finish(app);
                                }

                                @Override
                                public void onError(String id) {
                                    finish(app);
                                }
                            });
                            ttsReady = true;
                        }
                    });
                } catch (Throwable e) {
                    tts = null;
                    ttsReady = false;
                }
            }
        });
    }

    /** Bunyikan peringatan (nada, lalu suara, plus getar). Aman dipanggil dari thread mana pun. */
    static void play(final Context c) {
        final Context app = c.getApplicationContext();
        long now = System.currentTimeMillis();
        if (now < busyUntil) return;
        busyUntil = now + 9000L;
        if (tone == null) tone = makeTone();
        MAIN.post(new Runnable() {
            @Override
            public void run() {
                requestFocus(app);
                vibrate(app);
                playTone();
                MAIN.postDelayed(new Runnable() {
                    @Override
                    public void run() {
                        speak(app);
                    }
                }, SPEAK_DELAY_MS);
            }
        });
    }

    private static void speak(Context app) {
        if (tts == null || !ttsReady) {
            warm(app);
            finish(app);
            return;
        }
        try {
            int r = tts.speak(ttsId ? TXT_ID : TXT_EN, TextToSpeech.QUEUE_FLUSH, null, "mt-limit");
            if (r != TextToSpeech.SUCCESS) finish(app);
        } catch (Throwable e) {
            finish(app);
        }
    }

    /** Penutup: ding-dong sekali lagi sesudah ucapan, baru lepas audio focus. */
    private static void finish(final Context app) {
        MAIN.postDelayed(new Runnable() {
            @Override
            public void run() {
                playTone();
                long ms = (long) (tone.length * 1000.0 / RATE) + 200L;
                busyUntil = System.currentTimeMillis() + ms;
                MAIN.postDelayed(new Runnable() {
                    @Override
                    public void run() {
                        abandonFocus(app);
                    }
                }, ms);
            }
        }, 250L);
    }

    private static void requestFocus(Context app) {
        try {
            AudioManager am = (AudioManager) app.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return;
            focusReq = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                    .setAudioAttributes(attrs())
                    .setOnAudioFocusChangeListener(FOCUS_L)
                    .build();
            am.requestAudioFocus(focusReq);
        } catch (Throwable ignored) {
        }
    }

    private static void abandonFocus(Context app) {
        try {
            AudioManager am = (AudioManager) app.getSystemService(Context.AUDIO_SERVICE);
            if (am != null && focusReq != null) am.abandonAudioFocusRequest(focusReq);
        } catch (Throwable ignored) {
        }
    }

    @SuppressWarnings("deprecation")
    private static void vibrate(Context app) {
        try {
            Vibrator v = (Vibrator) app.getSystemService(Context.VIBRATOR_SERVICE);
            if (v == null || !v.hasVibrator()) return;
            long[] pat = new long[]{0, 220, 110, 220};
            if (Build.VERSION.SDK_INT >= 26) v.vibrate(VibrationEffect.createWaveform(pat, -1));
            else v.vibrate(pat, -1);
        } catch (Throwable ignored) {
        }
    }

    private static void playTone() {
        try {
            final short[] s = tone;
            final AudioTrack tr = new AudioTrack.Builder()
                    .setAudioAttributes(attrs())
                    .setAudioFormat(new AudioFormat.Builder()
                            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                            .setSampleRate(RATE)
                            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                            .build())
                    .setBufferSizeInBytes(s.length * 2)
                    .setTransferMode(AudioTrack.MODE_STATIC)
                    .build();
            tr.write(s, 0, s.length);
            tr.play();
            long ms = (long) (s.length * 1000.0 / RATE) + 300L;
            MAIN.postDelayed(new Runnable() {
                @Override
                public void run() {
                    try {
                        tr.release();
                    } catch (Throwable ignored) {
                    }
                }
            }, ms);
        } catch (Throwable ignored) {
        }
    }

    /** Ding (G5) lalu dong (D#5): sinus + harmonik, meredup eksponensial, seperti pengumuman bandara. */
    private static short[] makeTone() {
        double dur = 1.45;
        int n = (int) (RATE * dur);
        double[] buf = new double[n];
        addBell(buf, 0.00, 784.0, 0.55);   // ding
        addBell(buf, 0.52, 622.25, 0.85);  // dong
        short[] out = new short[n];
        for (int i = 0; i < n; i++) {
            double x = buf[i] * 0.55;
            if (x > 1) x = 1;
            if (x < -1) x = -1;
            out[i] = (short) (x * 32000);
        }
        return out;
    }

    private static void addBell(double[] buf, double t0, double f, double tau) {
        int s0 = (int) (t0 * RATE);
        double[] amp = {1.0, 0.35, 0.18};
        double[] mul = {1.0, 2.0, 3.0};
        for (int i = s0; i < buf.length; i++) {
            double t = (i - s0) / (double) RATE;
            double env = Math.exp(-t / tau);
            if (t < 0.004) env *= t / 0.004; // serangan halus, mencegah letupan
            double x = 0;
            for (int k = 0; k < 3; k++) x += amp[k] * Math.sin(2 * Math.PI * f * mul[k] * t) * Math.exp(-t * k * 2.0 / tau);
            buf[i] += x * env * 0.6;
        }
    }
}
