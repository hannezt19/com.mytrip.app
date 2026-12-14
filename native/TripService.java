package com.mytrip.app;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.hardware.Sensor;
import android.hardware.SensorManager;
import android.hardware.TriggerEvent;
import android.hardware.TriggerEventListener;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Build;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.File;
import java.io.FileReader;
import java.io.FileWriter;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * My Trip: perekam GPS manual-semi-otomatis.
 * Pengguna menekan Mulai sekali. Saat kendaraan berhenti lebih dari 2 menit, potongan perjalanan ditutup
 * (titik diam di ujungnya dibuang) dan layanan menunggu. Begitu kendaraan bergerak lagi, potongan baru
 * dibuka sendiri. Pengguna menekan Berhenti untuk mengakhiri sesi.
 * Setiap potongan = satu berkas seg-ID.csv; ringkasannya satu baris di index.jsonl.
 */
public class TripService extends Service implements LocationListener {

    static final String ACT_START = "com.mytrip.app.START";
    static final String ACT_STOP = "com.mytrip.app.STOP";
    static final String ACT_CHECK = "com.mytrip.app.CHECK"; // cek berkala saat siaga (dari alarm)

    static final long STILL_MS = 120000L;   // berhenti lebih dari 2 menit: potongan ditutup
    static final float MOVE_KMH = 3f;       // di atas ini dianggap bergerak
    static final float START_KMH = 6f;      // potongan baru dibuka bila di atas ini (2 titik berturut-turut)
    static final float ACC_MAX = 50f;       // titik dengan akurasi lebih buruk diabaikan
    static final float ACC_GOOD = 30f;
    static final double MIN_SEG_M = 30.0;   // potongan lebih pendek dibuang (derau GPS)
    static final int MIN_SEG_PTS = 5;

    interface Listener {
        void onFix(long t, double lat, double lng, float speedMs, float acc, float rawMs);

        void onState();
    }

    static volatile Listener listener = null;
    static volatile boolean session = false;
    static volatile String state = "idle"; // idle | rec | wait
    static volatile String segId = null;
    static volatile double segDist = 0;
    static volatile float segMax = 0;
    static volatile long segT0 = 0;
    static volatile boolean gpsOn = true;
    static volatile boolean siaga = false; // siaga hemat baterai (state tetap "wait")

    private static final Object LOCK = new Object();

    // ---------- berkas ----------
    static File dir(Context c) {
        File d = new File(c.getFilesDir(), "trips");
        if (!d.exists()) d.mkdirs();
        return d;
    }

    static File indexFile(Context c) {
        return new File(dir(c), "index.jsonl");
    }

    static File delFile(Context c) {
        return new File(dir(c), "deleted.jsonl");
    }

    static File segFile(Context c, String id) {
        return new File(dir(c), "seg-" + id + ".csv");
    }

    static List<JSONObject> readLines(File f) {
        List<JSONObject> out = new ArrayList<JSONObject>();
        if (!f.exists()) return out;
        BufferedReader br = null;
        try {
            br = new BufferedReader(new FileReader(f));
            String ln;
            while ((ln = br.readLine()) != null) {
                ln = ln.trim();
                if (ln.length() < 2) continue;
                try {
                    out.add(new JSONObject(ln));
                } catch (Exception ignored) {
                }
            }
        } catch (Exception ignored) {
        } finally {
            try {
                if (br != null) br.close();
            } catch (Exception ignored) {
            }
        }
        return out;
    }

    static void appendLine(File f, JSONObject o) {
        try {
            FileWriter w = new FileWriter(f, true);
            w.write(o.toString());
            w.write("\n");
            w.close();
        } catch (Exception ignored) {
        }
    }

    static void writeAll(File f, List<JSONObject> list) {
        try {
            File tmp = new File(f.getPath() + ".tmp");
            FileWriter w = new FileWriter(tmp, false);
            for (JSONObject o : list) {
                w.write(o.toString());
                w.write("\n");
            }
            w.close();
            if (!tmp.renameTo(f)) {
                f.delete();
                tmp.renameTo(f);
            }
        } catch (Exception ignored) {
        }
    }

    static double haversine(double la1, double lo1, double la2, double lo2) {
        double r = 6371000.0, p = Math.PI / 180.0;
        double dla = (la2 - la1) * p, dlo = (lo2 - lo1) * p;
        double a = Math.sin(dla / 2) * Math.sin(dla / 2) + Math.cos(la1 * p) * Math.cos(la2 * p) * Math.sin(dlo / 2) * Math.sin(dlo / 2);
        return 2 * r * Math.asin(Math.min(1.0, Math.sqrt(a)));
    }

    /** Daftar potongan selesai (urut waktu). Potongan yatim (aplikasi dimatikan paksa) dipulihkan dulu. */
    static List<JSONObject> listTrips(Context c) {
        synchronized (LOCK) {
            recoverOrphans(c);
            return readLines(indexFile(c));
        }
    }

    /** Berkas seg-*.csv yang belum ada di index (dan bukan potongan aktif) dihitung ulang dan dicatat. */
    static void recoverOrphans(Context c) {
        File[] fs = dir(c).listFiles();
        if (fs == null) return;
        Set<String> known = new HashSet<String>();
        for (JSONObject o : readLines(indexFile(c))) known.add(o.optString("id"));
        for (File f : fs) {
            String n = f.getName();
            if (!n.startsWith("seg-") || !n.endsWith(".csv")) continue;
            String id = n.substring(4, n.length() - 4);
            if (known.contains(id) || id.equals(segId)) continue;
            JSONObject m = scan(f, id);
            if (m == null) {
                f.delete();
            } else {
                appendLine(indexFile(c), m);
            }
        }
    }

    /** Kalibrasi bawaan (GPS saat dasbor 20/40/60/80). Dipakai bila aplikasi belum pernah mengirim pengaturan. Harus sama dengan DEF di kalib.js. */
    /** true = kecepatan memakai kalibrasi dasbor (default), false = GPS asli. */
    static boolean dashOn(SharedPreferences pr) {
        return !pr.contains("kal") || !pr.getString("kal", "").isEmpty();
    }

    static final String DEF_KAL = "17.8,36.9,54.8,73.2";

    // peredam kecepatan: rata-rata bergerak ~2 dtk, cepat (~0,7 dtk) bila selisih >8 km/j, nol bila GPS <1 km/j. Sama dengan MT.smooth di JS.
    private double smKmh = 0;
    private long smT = 0;

    double smoothDash(double dashKmh, double gpsKmh, long t) {
        if (gpsKmh < 1.0) {
            smKmh = 0;
            smT = t;
            return 0;
        }
        double dt = smT > 0 ? (t - smT) / 1000.0 : 99.0;
        smT = t;
        if (dt <= 0) return smKmh;
        if (dt > 5.0) {
            smKmh = dashKmh;
            return smKmh;
        }
        double tau = Math.abs(dashKmh - smKmh) > 8.0 ? 0.7 : 2.0;
        smKmh += (dashKmh - smKmh) * (1.0 - Math.exp(-dt / tau));
        return smKmh;
    }

    /** Kalibrasi dasbor: GPS (km/j) -> angka dasbor (km/j). s = "g20,g40,g60,g80", kosong = GPS asli. Harus sama dengan MT.dash di JS. */
    static double dashOf(String s, double g) {
        if (s == null || s.length() == 0 || g <= 0) return g;
        String[] a = s.split(",");
        double[] gx = new double[5];
        double[] dy = new double[5];
        int n = 1;
        for (int i = 0; i < a.length && i < 4; i++) {
            double v;
            try {
                v = Double.parseDouble(a[i].trim());
            } catch (Exception e) {
                continue;
            }
            if (v > 0 && v > gx[n - 1]) {
                gx[n] = v;
                dy[n] = 20.0 * (i + 1);
                n++;
            }
        }
        if (n == 1) return g;
        for (int i = 1; i < n; i++) {
            if (g <= gx[i]) return dy[i - 1] + (g - gx[i - 1]) * (dy[i] - dy[i - 1]) / (gx[i] - gx[i - 1]);
        }
        double sl = (dy[n - 1] - dy[n - 2]) / (gx[n - 1] - gx[n - 2]);
        if (sl < 0.5) sl = 1.0;
        return dy[n - 1] + (g - gx[n - 1]) * sl;
    }

    /** Tambahan jarak antar dua titik: kecepatan dasbor x selang waktu bila selang <= 10 detik, selain itu jarak garis lurus. */
    static double legDist(double d, double dt, float v) {
        if (dt <= 0) return 0;
        if (dt <= 10.0) return v * dt;
        return d / dt * 3.6 < 250.0 ? d : 0;
    }

    /** Hitung ringkasan dari berkas CSV. null bila terlalu pendek. */
    static JSONObject scan(File f, String id) {
        BufferedReader br = null;
        try {
            br = new BufferedReader(new FileReader(f));
            String ln;
            long t0 = 0, t1 = 0, pt = 0;
            double dist = 0, plat = 0, plng = 0;
            float max = 0;
            int n = 0, mockN = 0;
            char kal = 0;
            while ((ln = br.readLine()) != null) {
                if (ln.startsWith("#")) {
                    if (ln.length() > 1) kal = ln.charAt(1);
                    continue;
                }
                String[] p = ln.split(",");
                if (p.length < 5) continue;
                try {
                    long t = Long.parseLong(p[0]);
                    double la = Double.parseDouble(p[1]), lo = Double.parseDouble(p[2]);
                    float v = Float.parseFloat(p[3]), acc = Float.parseFloat(p[4]);
                    if (n == 0) t0 = t;
                    if (n > 0) {
                        double d = haversine(plat, plng, la, lo);
                        double dt = (t - pt) / 1000.0;
                        dist += legDist(d, dt, v);
                    }
                    if (acc <= ACC_GOOD && v * 3.6f <= 250f && v * 3.6f > max) max = v * 3.6f;
                    if (p.length >= 7 && "1".equals(p[6].trim())) mockN++;
                    t1 = t;
                    pt = t;
                    plat = la;
                    plng = lo;
                    n++;
                } catch (Exception ignored) {
                }
            }
            if (n < MIN_SEG_PTS || dist < MIN_SEG_M) return null;
            JSONObject o = new JSONObject();
            o.put("id", id);
            o.put("t0", t0);
            o.put("t1", t1);
            o.put("dist", Math.round(dist));
            o.put("max", Math.round(max * 10f) / 10.0);
            o.put("n", n);
            if (mockN > 0) o.put("mock", mockN);
            if (kal == 'd' || kal == 'g') o.put("kal", String.valueOf(kal));
            return o;
        } catch (Exception e) {
            return null;
        } finally {
            try {
                if (br != null) br.close();
            } catch (Exception ignored) {
            }
        }
    }

    static String readCsv(Context c, String id) {
        File f = segFile(c, id);
        if (!f.exists()) return "";
        StringBuilder sb = new StringBuilder();
        BufferedReader br = null;
        try {
            br = new BufferedReader(new FileReader(f));
            String ln;
            while ((ln = br.readLine()) != null) sb.append(ln).append('\n');
        } catch (Exception ignored) {
        } finally {
            try {
                if (br != null) br.close();
            } catch (Exception ignored) {
            }
        }
        return sb.toString();
    }

    /** Hapus satu potongan utuh dan catat penghapusannya (tidak ada pemotongan sebagian). */
    static boolean deleteTrip(Context c, String id) {
        synchronized (LOCK) {
            if (id == null || id.equals(segId)) return false;
            List<JSONObject> all = readLines(indexFile(c)), keep = new ArrayList<JSONObject>();
            JSONObject gone = null;
            for (JSONObject o : all) {
                if (id.equals(o.optString("id"))) gone = o;
                else keep.add(o);
            }
            if (gone == null) return false;
            try {
                gone.put("delAt", System.currentTimeMillis());
            } catch (Exception ignored) {
            }
            appendLine(delFile(c), gone);
            writeAll(indexFile(c), keep);
            segFile(c, id).delete();
            return true;
        }
    }

    // ---------- layanan ----------
    private LocationManager lm;
    private PowerManager.WakeLock wl;
    private SharedPreferences pr;
    private long interval = 0;

    // siaga hemat baterai
    private final Siaga sg = new Siaga();
    private Handler hd;
    private SensorManager sman;
    private Sensor sigS;
    private TriggerEventListener trig;
    private static final long FALLBACK_MS = 20000L; // tanpa sensor gerak: GPS dijarangkan
    private final Runnable winEnd = new Runnable() {
        @Override
        public void run() {
            if (session && "wait".equals(state) && !siaga) goSiaga();
        }
    };

    private BufferedWriter wr = null;
    private long lastFlush = 0, lastLogT = 0, lastMoveT = 0, lastNotifT = 0;
    private double lastLat = 0, lastLng = 0;
    private long lastT = 0;
    private int nPts = 0;
    private long wT0 = 0, wT1 = 0;
    private final List<double[]> tail = new ArrayList<double[]>();   // titik diam yang belum ditulis: t, lat, lng, v, acc, alt
    private final List<double[]> pre = new ArrayList<double[]>();    // titik terakhir saat menunggu
    private int goodMove = 0;
    private long prevT = 0;
    private double prevLat = 0, prevLng = 0;

    @Override
    public void onCreate() {
        super.onCreate();
        pr = getSharedPreferences("mytrip", MODE_PRIVATE);
        if (pr.getBoolean("limOn", false)) SpeedAlert.warm(this);
        lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        hd = new Handler(Looper.getMainLooper());
        try {
            sman = (SensorManager) getSystemService(Context.SENSOR_SERVICE);
            sigS = sman == null ? null : sman.getDefaultSensor(Sensor.TYPE_SIGNIFICANT_MOTION);
        } catch (Throwable t) {
            sigS = null;
        }
        createChannel();
    }

    @Override
    public IBinder onBind(Intent i) {
        return null;
    }

    @Override
    public int onStartCommand(Intent it, int flags, int startId) {
        String a = it == null ? null : it.getAction();
        if (ACT_STOP.equals(a)) {
            goForeground();
            endSession();
            stopForeground(true);
            stopSelf();
            return START_NOT_STICKY;
        }
        if (ACT_CHECK.equals(a)) {
            if (!pr.getBoolean("session", false)) {
                goForeground();
                stopForeground(true);
                stopSelf();
                return START_NOT_STICKY;
            }
            goForeground();
            if (!session) beginSession();
            else if (siaga) leaveSiaga(Siaga.ALARM_WINDOW_MS);
            return START_STICKY;
        }
        if (a == null && !pr.getBoolean("session", false)) {
            goForeground();
            stopForeground(true);
            stopSelf();
            return START_NOT_STICKY;
        }
        goForeground();
        if (!session) beginSession();
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        clearSiaga();
        stopUpdates();
        closeSegment(false);
        releaseWl();
        if (!pr.getBoolean("session", false)) {
            session = false;
            state = "idle";
        }
        notifyState();
        super.onDestroy();
    }

    private void beginSession() {
        session = true;
        pr.edit().putBoolean("session", true).apply();
        state = "rec"; // segmen dibuka pada titik pertama
        clearSiaga();
        lastMoveT = 0;
        tail.clear();
        pre.clear();
        goodMove = 0;
        segId = null;
        segDist = 0;
        segMax = 0;
        segT0 = 0;
        acquireWl();
        synchronized (LOCK) {
            recoverOrphans(this);
        }
        applyInterval(1000L, true);
        notifyState();
    }

    private void endSession() {
        clearSiaga();
        pr.edit().putBoolean("session", false).apply();
        stopUpdates();
        closeSegment(true);
        session = false;
        state = "idle";
        releaseWl();
        notifyState();
    }

    private void acquireWl() {
        try {
            if (wl == null) {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "mytrip:rec");
                wl.setReferenceCounted(false);
            }
            if (!wl.isHeld()) wl.acquire();
        } catch (Exception ignored) {
        }
    }

    private void releaseWl() {
        try {
            if (wl != null && wl.isHeld()) wl.release();
        } catch (Exception ignored) {
        }
    }

    private void applyInterval(long ms, boolean force) {
        if (!force && ms == interval) return;
        interval = ms;
        try {
            lm.removeUpdates(this);
            lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, ms, 0f, this, Looper.getMainLooper());
            gpsOn = lm.isProviderEnabled(LocationManager.GPS_PROVIDER);
        } catch (SecurityException e) {
            gpsOn = false;
        } catch (Exception ignored) {
        }
    }

    private void stopUpdates() {
        try {
            lm.removeUpdates(this);
        } catch (Exception ignored) {
        }
        interval = 0;
    }

    /** Lokasi berasal dari aplikasi lokasi palsu (mock)? */
    @SuppressWarnings("deprecation")
    private static boolean isMockLoc(Location l) {
        try {
            if (Build.VERSION.SDK_INT >= 31) return l.isMock();
            return l.isFromMockProvider();
        } catch (Throwable t) {
            return false;
        }
    }

    // ---------- titik GPS ----------
    @Override
    public void onLocationChanged(Location loc) {
        if (loc == null) return;
        long t = loc.getTime() > 0 ? loc.getTime() : System.currentTimeMillis();
        float acc = loc.hasAccuracy() ? loc.getAccuracy() : 99f;
        double lat = loc.getLatitude(), lng = loc.getLongitude();
        float v;
        if (loc.hasSpeed()) {
            v = loc.getSpeed();
        } else if (prevT > 0 && t > prevT) {
            v = (float) (haversine(prevLat, prevLng, lat, lng) / ((t - prevT) / 1000.0));
        } else {
            v = 0f;
        }
        prevT = t;
        prevLat = lat;
        prevLng = lng;
        // kalibrasi dasbor: angka yang dicatat dan ditampilkan; GPS asli (v) tetap dipakai untuk semua pemicu
        double dRaw = dashOf(pr.contains("kal") ? pr.getString("kal", "") : DEF_KAL, v * 3.6);
        float vD = (float) (smoothDash(dRaw, v * 3.6, t) / 3.6);
        Listener l = listener;
        if (l != null) {
            try {
                l.onFix(t, lat, lng, vD, acc, v);
            } catch (Throwable ignored) {
            }
        }
        if (session && "rec".equals(state)) checkLimit(vD * 3.6, acc);
        if (!session || acc > ACC_MAX) return;
        double alt = loc.hasAltitude() ? loc.getAltitude() : 0.0;
        double[] p = new double[]{t, lat, lng, v, acc, alt, isMockLoc(loc) ? 1.0 : 0.0, vD};
        if ("rec".equals(state)) onRec(p); else onWait(p);
        long now = System.currentTimeMillis();
        if (now - lastNotifT > 15000L) {
            lastNotifT = now;
            updateNotif();
        }
    }

    // ---------- peringatan batas kecepatan ----------
    private boolean overWas = false;
    private long lastOverAlert = 0L;

    private void checkLimit(double dashKmh, float acc) {
        if (!pr.getBoolean("limOn", false)) {
            overWas = false;
            return;
        }
        if (acc > 30f) return;
        int lim = pr.getInt("lim", 58);
        if (Math.round(dashKmh) > lim) {
            long now = System.currentTimeMillis();
            if (!overWas || now - lastOverAlert >= 30000L) {
                overWas = true;
                lastOverAlert = now;
                SpeedAlert.play(this);
            }
        } else {
            overWas = false;
        }
    }

    private void onRec(double[] p) {
        long t = (long) p[0];
        float kmh = (float) p[3] * 3.6f;
        if (lastMoveT == 0) lastMoveT = t; // awal sesi: hitung 2 menit diam dari titik pertama
        if (kmh >= MOVE_KMH) {
            if (wr == null) openSegment(t);
            for (double[] q : tail) write(q);
            tail.clear();
            write(p);
            lastMoveT = t;
        } else {
            if (wr == null) {
                // belum ada potongan: belum ada yang direkam, cukup tunggu 2 menit
                if (t - lastMoveT >= STILL_MS) enterWait();
                return;
            }
            tail.add(p);
            if (tail.size() > 400) tail.remove(0);
            if (t - lastMoveT >= STILL_MS) {
                closeSegment(true); // titik diam di ujung dibuang
                enterWait();
            }
        }
    }

    private void enterWait() {
        state = "wait";
        goodMove = 0;
        pre.clear();
        tail.clear();
        applyInterval(2000L, false);
        sg.onWaitStart(System.currentTimeMillis());
        updateNotif();
        notifyState();
    }

    // ---------- siaga hemat baterai ----------
    /** Masuk siaga: GPS dan WakeLock dimatikan; bangun lewat sensor gerak signifikan + cek berkala. */
    private void goSiaga() {
        hd.removeCallbacks(winEnd);
        sg.sleep();
        siaga = true;
        goodMove = 0;
        pre.clear();
        releaseWl();
        if (sigS != null) {
            stopUpdates();
            armSensor();
            setCheckAlarm();
        } else {
            applyInterval(FALLBACK_MS, true); // tanpa sensor: GPS dijarangkan saja
        }
        updateNotif();
        notifyState();
    }

    /** Bangun dari siaga: GPS menyala lagi, ada jendela cek gerak sepanjang windowMs. */
    private void leaveSiaga(long windowMs) {
        disarmSensor();
        cancelCheckAlarm();
        sg.wake(System.currentTimeMillis(), windowMs);
        siaga = false;
        acquireWl();
        applyInterval(1000L, true);
        hd.removeCallbacks(winEnd);
        hd.postDelayed(winEnd, windowMs);
        updateNotif();
        notifyState();
    }

    private void clearSiaga() {
        try {
            if (hd != null) hd.removeCallbacks(winEnd);
            disarmSensor();
            cancelCheckAlarm();
        } catch (Throwable ignored) {
        }
        sg.reset();
        siaga = false;
    }

    private void armSensor() {
        try {
            if (sman == null || sigS == null) return;
            if (trig == null) {
                trig = new TriggerEventListener() {
                    @Override
                    public void onTrigger(TriggerEvent event) {
                        hd.post(new Runnable() {
                            @Override
                            public void run() {
                                if (session && siaga) leaveSiaga(Siaga.SENSOR_WINDOW_MS);
                            }
                        });
                    }
                };
            }
            sman.requestTriggerSensor(trig, sigS);
        } catch (Throwable ignored) {
        }
    }

    private void disarmSensor() {
        try {
            if (sman != null && sigS != null && trig != null) sman.cancelTriggerSensor(trig, sigS);
        } catch (Throwable ignored) {
        }
    }

    private PendingIntent checkPi() {
        Intent i = new Intent(this, TripService.class).setAction(ACT_CHECK);
        return PendingIntent.getService(this, 72, i, PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0));
    }

    private void setCheckAlarm() {
        try {
            AlarmManager am = (AlarmManager) getSystemService(Context.ALARM_SERVICE);
            long at = System.currentTimeMillis() + Siaga.CHECK_MS;
            if (Build.VERSION.SDK_INT >= 23) am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, checkPi());
            else am.set(AlarmManager.RTC_WAKEUP, at, checkPi());
        } catch (Throwable ignored) {
        }
    }

    private void cancelCheckAlarm() {
        try {
            ((AlarmManager) getSystemService(Context.ALARM_SERVICE)).cancel(checkPi());
        } catch (Throwable ignored) {
        }
    }

    private void onWait(double[] p) {
        float kmh = (float) p[3] * 3.6f;
        long nowT = System.currentTimeMillis();
        if (siaga) {
            // hanya terjadi tanpa sensor gerak (GPS dijarangkan): bergerak -> bangun penuh
            if (kmh >= MOVE_KMH) leaveSiaga(Siaga.SENSOR_WINDOW_MS); else return;
        }
        if (kmh >= MOVE_KMH && sg.extend(nowT)) { // ada gerakan: jangan keburu tidur lagi
            hd.removeCallbacks(winEnd);
            hd.postDelayed(winEnd, Siaga.EXTEND_MS);
        }
        pre.add(p);
        while (pre.size() > 3) pre.remove(0);
        if (kmh >= START_KMH && p[4] <= ACC_GOOD) goodMove++; else goodMove = 0;
        if (goodMove >= 2) {
            long t = (long) pre.get(0)[0];
            openSegment(t);
            for (double[] q : pre) write(q);
            pre.clear();
            state = "rec";
            sg.clearWindow();
            hd.removeCallbacks(winEnd);
            lastMoveT = (long) p[0];
            tail.clear();
            applyInterval(1000L, false);
            updateNotif();
            notifyState();
        } else if (sg.dueToSleep(nowT)) {
            goSiaga();
        }
    }

    private void openSegment(long t) {
        synchronized (LOCK) {
            long id = t;
            while (segFile(this, String.valueOf(id)).exists()) id++;
            segId = String.valueOf(id);
            try {
                wr = new BufferedWriter(new FileWriter(segFile(this, segId), true));
                wr.write(dashOn(pr) ? "#d\n" : "#g\n"); // mode kecepatan trip ini (Dasbor / GPS asli)
            } catch (Exception e) {
                wr = null;
            }
        }
        nPts = 0;
        segDist = 0;
        segMax = 0;
        segT0 = t;
        wT0 = t;
        wT1 = t;
        lastLat = 0;
        lastLng = 0;
        lastT = 0;
        notifyState();
    }

    private void write(double[] p) {
        if (wr == null) return;
        long t = (long) p[0];
        double lat = p[1], lng = p[2];
        float v = (float) (p.length > 7 ? p[7] : p[3]), acc = (float) p[4]; // p[7] = kecepatan dasbor (m/s); p[3] = GPS asli
        if (nPts > 0 && t <= lastT) return;
        if (nPts > 0) {
            double d = haversine(lastLat, lastLng, lat, lng);
            double dt = (t - lastT) / 1000.0;
            segDist += legDist(d, dt, v);
        }
        if (acc <= ACC_GOOD && v * 3.6f <= 250f && v * 3.6f > segMax) segMax = v * 3.6f;
        try {
            wr.write(String.format(Locale.US, "%d,%.6f,%.6f,%.2f,%.1f,%.0f,%d\n", t, lat, lng, v, acc, p[5], p.length > 6 && p[6] > 0 ? 1 : 0));
            long now = System.currentTimeMillis();
            if (now - lastFlush > 3000L) {
                wr.flush();
                lastFlush = now;
            }
        } catch (Exception ignored) {
        }
        lastLat = lat;
        lastLng = lng;
        lastT = t;
        wT1 = t;
        nPts++;
    }

    /** Tutup potongan aktif: tulis ringkasan ke index, atau buang bila terlalu pendek. */
    private void closeSegment(boolean notify) {
        if (wr == null) {
            segId = null;
            return;
        }
        String id = segId;
        try {
            wr.flush();
            wr.close();
        } catch (Exception ignored) {
        }
        wr = null;
        synchronized (LOCK) {
            File f = segFile(this, id);
            JSONObject m = scan(f, id);
            if (m == null) {
                f.delete();
            } else {
                appendLine(indexFile(this), m);
            }
        }
        segId = null;
        segDist = 0;
        segMax = 0;
        segT0 = 0;
        tail.clear();
        if (notify) notifyState();
    }

    private void notifyState() {
        Listener l = listener;
        if (l != null) {
            try {
                l.onState();
            } catch (Throwable ignored) {
            }
        }
    }

    @Override
    public void onProviderEnabled(String provider) {
        if (LocationManager.GPS_PROVIDER.equals(provider)) {
            gpsOn = true;
            notifyState();
        }
    }

    @Override
    public void onProviderDisabled(String provider) {
        if (LocationManager.GPS_PROVIDER.equals(provider)) {
            gpsOn = false;
            notifyState();
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onStatusChanged(String provider, int status, Bundle extras) {
    }

    // ---------- notifikasi ----------
    private void createChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel("mytrip_rec", "Perekaman", NotificationManager.IMPORTANCE_LOW);
            ch.setShowBadge(false);
            ((NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE)).createNotificationChannel(ch);
        }
    }

    private Notification buildNotif() {
        Intent open = getPackageManager().getLaunchIntentForPackage(getPackageName());
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0));
        String text;
        if ("rec".equals(state) && segId != null) {
            text = String.format(Locale.US, "Merekam: %.2f km", segDist / 1000.0);
        } else if ("wait".equals(state)) {
            text = "Berhenti. Merekam lagi otomatis saat bergerak.";
        } else {
            text = "Menunggu kendaraan bergerak.";
        }
        if (siaga) text = sigS != null ? "Siaga hemat baterai. GPS mati sampai kendaraan bergerak." : "Siaga hemat baterai. GPS dijarangkan sampai kendaraan bergerak.";
        if (!gpsOn) text = "GPS mati. Nyalakan GPS di pengaturan ponsel.";
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, "mytrip_rec") : new Notification.Builder(this);
        b.setContentTitle("My Trip").setContentText(text).setSmallIcon(android.R.drawable.ic_menu_mylocation).setOngoing(true).setContentIntent(pi);
        return b.build();
    }

    private void goForeground() {
        Notification n = buildNotif();
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(71, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
        } else {
            startForeground(71, n);
        }
    }

    private void updateNotif() {
        try {
            ((NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE)).notify(71, buildNotif());
        } catch (Exception ignored) {
        }
    }
}
