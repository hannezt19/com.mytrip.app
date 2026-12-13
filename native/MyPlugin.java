package com.mytrip.app;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.BitmapFactory;
import android.graphics.Matrix;
import android.media.ExifInterface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Looper;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.provider.Settings;

import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.List;
import java.util.regex.Pattern;

/** Jembatan antara tampilan web My Trip dan TripService (perekam GPS). */
@CapacitorPlugin(
        name = "MyTrip",
        permissions = {
                @Permission(alias = "location", strings = {
                        Manifest.permission.ACCESS_FINE_LOCATION,
                        Manifest.permission.ACCESS_COARSE_LOCATION
                }),
                @Permission(alias = "notifications", strings = {"android.permission.POST_NOTIFICATIONS"})
        }
)
public class MyPlugin extends Plugin {

    private static final Pattern ID_RE = Pattern.compile("^[0-9]{6,20}$");

    @Override
    public void load() {
        TripService.listener = new TripService.Listener() {
            @Override
            public void onFix(long t, double lat, double lng, float speedMs, float acc, float rawMs) {
                JSObject o = new JSObject();
                o.put("t", t);
                o.put("lat", lat);
                o.put("lng", lng);
                o.put("v", speedMs);
                o.put("vr", rawMs);
                o.put("acc", acc);
                notifyListeners("fix", o);
            }

            @Override
            public void onState() {
                notifyListeners("state", statusObject());
            }
        };
    }

    @Override
    protected void handleOnDestroy() {
        TripService.listener = null;
        stopLocate();
    }

    // ---- Lokasi saya (tanpa merekam trip): GPS menyala sementara, hasil dikirim lewat event "locfix" ----
    private LocationManager locMgr;
    private LocationListener locL;

    private void stopLocate() {
        try {
            if (locMgr != null && locL != null) locMgr.removeUpdates(locL);
        } catch (Exception ignored) {
        }
        locL = null;
        locMgr = null;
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

    /** Tabel kalibrasi dasbor: "g20,g40,g60,g80" (kosong = GPS asli). */
    @PluginMethod
    public void setKal(PluginCall call) {
        String kal = call.getString("kal", "");
        getContext().getSharedPreferences("mytrip", Context.MODE_PRIVATE).edit().putString("kal", kal == null ? "" : kal).apply();
        call.resolve();
    }

    /** Peringatan batas kecepatan: nyala/mati dan batas (km/j). */
    @PluginMethod
    public void setLimit(PluginCall call) {
        Boolean on = call.getBoolean("on", false);
        Integer kmh = call.getInt("kmh", 58);
        getContext().getSharedPreferences("mytrip", Context.MODE_PRIVATE).edit()
                .putBoolean("limOn", on != null && on)
                .putInt("lim", kmh == null ? 58 : Math.max(5, Math.min(200, kmh))).apply();
        if (on != null && on) SpeedAlert.warm(getContext());
        call.resolve();
    }

    /** Layar tetap menyala selama aplikasi terbuka (tombol Menyala saat merekam). */
    @PluginMethod
    public void keepAwake(final PluginCall call) {
        final boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        final Activity a = getActivity();
        if (a == null) { call.resolve(); return; }
        a.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    if (on) a.getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    else a.getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                } catch (Throwable ignored) {
                }
                call.resolve();
            }
        });
    }

    /** Tombol "Coba suara". */
    @PluginMethod
    public void speedAlertTest(PluginCall call) {
        SpeedAlert.warm(getContext());
        SpeedAlert.play(getContext());
        call.resolve();
    }

    /** Buka titik di aplikasi peta (Google Maps) lewat intent geo:. */
    @PluginMethod
    public void openMap(PluginCall call) {
        try {
            Double la = call.getDouble("lat"), lo = call.getDouble("lng");
            if (la == null || lo == null) { call.reject("Koordinat kosong"); return; }
            String label = call.getString("label", "Titik");
            boolean nav = Boolean.TRUE.equals(call.getBoolean("nav", false));
            Uri u = nav ? Uri.parse("google.navigation:q=" + la + "," + lo + "&mode=d")
                    : Uri.parse("geo:" + la + "," + lo + "?q=" + la + "," + lo + "(" + Uri.encode(label) + ")");
            Intent it = new Intent(Intent.ACTION_VIEW, u);
            if (nav) it.setPackage("com.google.android.apps.maps");
            it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try {
                getContext().startActivity(it);
            } catch (Exception e1) {
                Uri wu = nav ? Uri.parse("https://www.google.com/maps/dir/?api=1&destination=" + la + "," + lo + "&travelmode=driving")
                        : Uri.parse("https://www.google.com/maps/search/?api=1&query=" + la + "," + lo);
                Intent w = new Intent(Intent.ACTION_VIEW, wu);
                w.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(w);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("Aplikasi peta tidak bisa dibuka: " + e.getMessage());
        }
    }

    @PluginMethod
    public void locateStart(PluginCall call) {
        if (!hasLocation()) {
            call.reject("Izin lokasi belum diberikan");
            return;
        }
        stopLocate();
        boolean gps = false;
        boolean net = Boolean.TRUE.equals(call.getBoolean("net", false));
        JSObject lastObj = null;
        try {
            locMgr = (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
            locL = new LocationListener() {
                @Override
                public void onLocationChanged(Location l) {
                    JSObject o = new JSObject();
                    o.put("t", l.getTime());
                    o.put("lat", l.getLatitude());
                    o.put("lng", l.getLongitude());
                    o.put("acc", l.hasAccuracy() ? l.getAccuracy() : 999);
                    o.put("v", l.hasSpeed() ? l.getSpeed() : 0);
                    o.put("mock", isMockLoc(l));
                    o.put("p", LocationManager.GPS_PROVIDER.equals(l.getProvider()) ? "gps" : "net");
                    notifyListeners("locfix", o);
                }

                @Override
                public void onProviderEnabled(String provider) {
                }

                @Override
                public void onProviderDisabled(String provider) {
                }

                @Override
                public void onStatusChanged(String provider, int status, Bundle extras) {
                }
            };
            gps = locMgr.isProviderEnabled(LocationManager.GPS_PROVIDER);
            if (gps) {
                locMgr.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000L, 0f, locL, Looper.getMainLooper());
            }
            if (net) { // "Lokasi saya": perkiraan cepat dari lokasi terakhir + lokasi jaringan
                try {
                    if (locMgr.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                        locMgr.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 1000L, 0f, locL, Looper.getMainLooper());
                    }
                } catch (Exception ignored) {
                }
                Location best = null;
                try {
                    Location a = locMgr.getLastKnownLocation(LocationManager.GPS_PROVIDER);
                    Location b = locMgr.getLastKnownLocation(LocationManager.NETWORK_PROVIDER);
                    if (a != null && b != null) best = a.getTime() >= b.getTime() ? a : b;
                    else best = a != null ? a : b;
                } catch (Exception ignored) {
                }
                if (best != null) {
                    lastObj = new JSObject();
                    lastObj.put("t", best.getTime());
                    lastObj.put("lat", best.getLatitude());
                    lastObj.put("lng", best.getLongitude());
                    lastObj.put("acc", best.hasAccuracy() ? best.getAccuracy() : 999);
                    lastObj.put("v", 0);
                    lastObj.put("mock", isMockLoc(best));
                    lastObj.put("p", "last");
                }
            }
        } catch (SecurityException e) {
            call.reject("Izin lokasi belum diberikan");
            return;
        } catch (Exception e) {
            call.reject("Gagal membaca lokasi: " + e.getMessage());
            return;
        }
        JSObject r = new JSObject();
        r.put("gps", gps);
        if (lastObj != null) r.put("last", lastObj);
        call.resolve(r);
    }

    @PluginMethod
    public void locateStop(PluginCall call) {
        stopLocate();
        call.resolve();
    }

    private boolean hasLocation() {
        return getPermissionState("location") == PermissionState.GRANTED;
    }

    private JSObject statusObject() {
        JSObject o = new JSObject();
        o.put("session", TripService.session);
        o.put("state", TripService.state);
        o.put("segId", TripService.segId);
        o.put("dist", TripService.segDist);
        o.put("max", TripService.segMax);
        o.put("t0", TripService.segT0);
        o.put("gps", TripService.gpsOn);
        o.put("siaga", TripService.siaga);
        o.put("permission", hasLocation());
        return o;
    }

    @PluginMethod
    public void ensurePermissions(PluginCall call) {
        if (hasLocation()) {
            JSObject o = new JSObject();
            o.put("granted", true);
            call.resolve(o);
            return;
        }
        requestPermissionForAliases(new String[]{"location", "notifications"}, call, "permResult");
    }

    @PermissionCallback
    private void permResult(PluginCall call) {
        JSObject o = new JSObject();
        o.put("granted", hasLocation());
        call.resolve(o);
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (!hasLocation()) {
            call.reject("Izin lokasi belum diberikan");
            return;
        }
        try {
            Context c = getContext();
            Intent it = new Intent(c, TripService.class).setAction(TripService.ACT_START);
            ContextCompat.startForegroundService(c, it);
        } catch (Exception e) {
            call.reject("Gagal memulai: " + e.getMessage());
            return;
        }
        call.resolve(statusObject());
    }

    @PluginMethod
    public void stop(PluginCall call) {
        try {
            Context c = getContext();
            if (TripService.session) {
                Intent it = new Intent(c, TripService.class).setAction(TripService.ACT_STOP);
                ContextCompat.startForegroundService(c, it);
            } else {
                c.getSharedPreferences("mytrip", Context.MODE_PRIVATE).edit().putBoolean("session", false).apply();
            }
        } catch (Exception e) {
            call.reject("Gagal berhenti: " + e.getMessage());
            return;
        }
        call.resolve(statusObject());
    }

    @PluginMethod
    public void status(PluginCall call) {
        call.resolve(statusObject());
    }

    @PluginMethod
    public void listTrips(PluginCall call) {
        JSArray arr = new JSArray();
        List<JSONObject> l = TripService.listTrips(getContext());
        for (JSONObject o : l) arr.put(o);
        JSObject r = new JSObject();
        r.put("trips", arr);
        call.resolve(r);
    }

    @PluginMethod
    public void listDeleted(PluginCall call) {
        JSArray arr = new JSArray();
        for (JSONObject o : TripService.readLines(TripService.delFile(getContext()))) arr.put(o);
        JSObject r = new JSObject();
        r.put("trips", arr);
        call.resolve(r);
    }

    @PluginMethod
    public void getPoints(PluginCall call) {
        String id = call.getString("id", "");
        if (id == null || !ID_RE.matcher(id).matches()) {
            call.reject("ID tidak valid");
            return;
        }
        JSObject r = new JSObject();
        r.put("csv", TripService.readCsv(getContext(), id));
        call.resolve(r);
    }

    @PluginMethod
    public void deleteTrip(PluginCall call) {
        String id = call.getString("id", "");
        if (id == null || !ID_RE.matcher(id).matches()) {
            call.reject("ID tidak valid");
            return;
        }
        boolean ok = TripService.deleteTrip(getContext(), id);
        JSObject r = new JSObject();
        r.put("ok", ok);
        call.resolve(r);
    }

    // ---- Kamera: buka aplikasi kamera langsung (bukan pemilih berkas), foto ditulis ke cache aplikasi ----
    private String pendingPhoto = null;

    @PluginMethod
    public void takePhoto(PluginCall call) {
        try {
            File dir = new File(getContext().getCacheDir(), "MyTrip");
            if (!dir.exists()) dir.mkdirs();
            File f = new File(dir, "cam-" + System.currentTimeMillis() + ".jpg");
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
            Intent it = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
            it.putExtra(MediaStore.EXTRA_OUTPUT, uri);
            it.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            pendingPhoto = "MyTrip/" + f.getName();
            startActivityForResult(call, it, "photoResult");
        } catch (Exception e) {
            call.reject("Kamera tidak bisa dibuka: " + e.getMessage());
        }
    }

    @ActivityCallback
    private void photoResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        String p = pendingPhoto;
        pendingPhoto = null;
        if (result != null && result.getResultCode() == Activity.RESULT_OK && p != null) {
            File f = new File(getContext().getCacheDir(), p);
            if (f.exists() && f.length() > 0) {
                JSObject r = new JSObject();
                r.put("path", p);
                r.put("size", f.length());
                call.resolve(r);
                return;
            }
        }
        call.reject("Foto dibatalkan");
    }

    /** Perkecil foto kamera (sisi terpanjang maks 'max' px), putar sesuai EXIF, simpan JPEG kecil di cache. */
    @PluginMethod
    public void shrinkPhoto(PluginCall call) {
        String p = call.getString("path");
        int max = call.getInt("max", 1280);
        int q = call.getInt("q", 85);
        String outP = call.getString("out");
        String stampP = call.getString("stamp");
        Float sxF = call.getFloat("sx", 0f), syF = call.getFloat("sy", 0f), sfsF = call.getFloat("sfs", 64f);
        Bitmap b = null, r = null;
        try {
            if (p == null || !p.startsWith("MyTrip/") || p.contains("..")) { call.reject("Jalur tidak valid"); return; }
            if (outP != null && (!outP.startsWith("MyTrip/") || outP.contains(".."))) { call.reject("Jalur keluaran tidak valid"); return; }
            if (stampP != null && (!stampP.startsWith("MyTrip/") || stampP.contains(".."))) { call.reject("Jalur stempel tidak valid"); return; }
            File src = new File(getContext().getCacheDir(), p);
            if (!src.exists()) { call.reject("Foto tidak ada"); return; }
            BitmapFactory.Options o = new BitmapFactory.Options();
            o.inJustDecodeBounds = true;
            BitmapFactory.decodeFile(src.getAbsolutePath(), o);
            int L = Math.max(o.outWidth, o.outHeight);
            if (L <= 0) { call.reject("Foto tidak terbaca"); return; }
            int ss = 1;
            while (L / (ss * 2) >= max) ss *= 2;
            o = new BitmapFactory.Options();
            o.inSampleSize = ss;
            b = BitmapFactory.decodeFile(src.getAbsolutePath(), o);
            if (b == null) { call.reject("Foto tidak terbaca"); return; }
            int ori = ExifInterface.ORIENTATION_NORMAL;
            try { ori = new ExifInterface(src.getAbsolutePath()).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL); } catch (Exception ignored) { }
            Matrix m = new Matrix();
            switch (ori) {
                case ExifInterface.ORIENTATION_ROTATE_90: m.postRotate(90); break;
                case ExifInterface.ORIENTATION_ROTATE_180: m.postRotate(180); break;
                case ExifInterface.ORIENTATION_ROTATE_270: m.postRotate(270); break;
                case ExifInterface.ORIENTATION_FLIP_HORIZONTAL: m.postScale(-1, 1); break;
                case ExifInterface.ORIENTATION_FLIP_VERTICAL: m.postScale(1, -1); break;
                case ExifInterface.ORIENTATION_TRANSPOSE: m.postRotate(90); m.postScale(-1, 1); break;
                case ExifInterface.ORIENTATION_TRANSVERSE: m.postRotate(270); m.postScale(-1, 1); break;
                default: break;
            }
            float sc = Math.min(1f, (float) max / Math.max(b.getWidth(), b.getHeight()));
            if (sc < 1f) m.postScale(sc, sc);
            r = Bitmap.createBitmap(b, 0, 0, b.getWidth(), b.getHeight(), m, true);
            boolean stamped = false;
            if (stampP != null) { // tempel stempel watermark (kiri bawah), ukuran 3% sisi terpanjang seperti jalur lama
                File sf = new File(getContext().getFilesDir(), stampP);
                Bitmap st = sf.exists() ? BitmapFactory.decodeFile(sf.getAbsolutePath()) : null;
                if (st == null) { call.reject("Stempel tidak ada"); return; }
                if (!r.isMutable()) {
                    Bitmap t = r.copy(Bitmap.Config.ARGB_8888, true);
                    if (t == null) { st.recycle(); call.reject("Memori tidak cukup"); return; }
                    if (r != b) r.recycle();
                    r = t;
                }
                float longSide = Math.max(r.getWidth(), r.getHeight());
                float fs = Math.max(18f, Math.round(longSide * 0.03f)), pad = Math.round(fs * 0.6f), stampSc = fs / sfsF;
                Matrix mm = new Matrix();
                mm.postScale(stampSc, stampSc);
                mm.postTranslate(pad - sxF * stampSc, (r.getHeight() - pad) - syF * stampSc);
                Canvas cv = new Canvas(r);
                cv.drawBitmap(st, mm, new Paint(Paint.FILTER_BITMAP_FLAG | Paint.ANTI_ALIAS_FLAG));
                st.recycle();
                stamped = true;
            }
            File dst = outP != null ? new File(getContext().getCacheDir(), outP) : new File(src.getParentFile(), "s-" + System.currentTimeMillis() + ".jpg");
            File dd = dst.getParentFile();
            if (dd != null && !dd.exists()) dd.mkdirs();
            FileOutputStream out = new FileOutputStream(dst);
            try { r.compress(Bitmap.CompressFormat.JPEG, q, out); out.flush(); } finally { try { out.close(); } catch (Exception ignored) { } }
            JSObject res = new JSObject();
            res.put("path", outP != null ? outP : "MyTrip/" + dst.getName());
            res.put("stamped", stamped);
            res.put("w", r.getWidth());
            res.put("h", r.getHeight());
            call.resolve(res);
        } catch (OutOfMemoryError e) {
            call.reject("Memori tidak cukup untuk memperkecil foto");
        } catch (Exception e) {
            call.reject("Foto gagal diperkecil: " + e.getMessage());
        } finally {
            if (r != null && r != b) r.recycle();
            if (b != null) b.recycle();
        }
    }

    // ---- Pilih PDF peta: pemilih berkas bawaan Android, dibuka di folder Download ----
    /** Pindahkan PDF pilihan (cache) jadi salinan peta baru di penyimpanan aplikasi; dipakai membaca nomor blok. */
    @PluginMethod
    public void keepPdf(PluginCall call) {
        try {
            File src = new File(getContext().getCacheDir(), "MyTrip/pick.pdf");
            File dir = new File(getContext().getFilesDir(), "MyTrip");
            if (!dir.exists()) dir.mkdirs();
            File dst = new File(dir, "map-new.pdf");
            if (dst.exists()) dst.delete();
            if (!src.exists()) { call.reject("PDF pilihan tidak ada"); return; }
            if (!src.renameTo(dst)) {
                InputStream in = new java.io.FileInputStream(src);
                FileOutputStream out = new FileOutputStream(dst);
                try {
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                    out.flush();
                } finally {
                    try { in.close(); } catch (Exception ignored) { }
                    try { out.close(); } catch (Exception ignored) { }
                }
                src.delete();
            }
            JSObject r = new JSObject();
            r.put("size", dst.length());
            call.resolve(r);
        } catch (Exception e) {
            call.reject("Salinan PDF gagal disimpan: " + e.getMessage());
        }
    }

    /** Salinan baru menggantikan salinan lama (dipanggil setelah peta baru dipakai). */
    @PluginMethod
    public void commitPdf(PluginCall call) {
        try {
            File dir = new File(getContext().getFilesDir(), "MyTrip");
            File nw = new File(dir, "map-new.pdf"), cur = new File(dir, "map.pdf");
            if (nw.exists()) {
                if (cur.exists()) cur.delete();
                nw.renameTo(cur);
            }
            JSObject r = new JSObject();
            r.put("has", cur.exists());
            call.resolve(r);
        } catch (Exception e) {
            call.reject("Gagal: " + e.getMessage());
        }
    }

    @PluginMethod
    public void pdfSource(PluginCall call) {
        File cur = new File(new File(getContext().getFilesDir(), "MyTrip"), "map.pdf");
        JSObject r = new JSObject();
        r.put("has", cur.exists());
        r.put("size", cur.exists() ? cur.length() : 0);
        r.put("path", "MyTrip/map.pdf");
        call.resolve(r);
    }

    @PluginMethod
    public void pickPdf(PluginCall call) {
        try {
            Intent it = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            it.addCategory(Intent.CATEGORY_OPENABLE);
            it.setType("application/pdf");
            try {
                it.putExtra(DocumentsContract.EXTRA_INITIAL_URI,
                        DocumentsContract.buildDocumentUri("com.android.externalstorage.documents", "primary:Download"));
            } catch (Throwable ignored) {
            }
            startActivityForResult(call, it, "pdfResult");
        } catch (Exception e) {
            call.reject("Pemilih berkas tidak bisa dibuka: " + e.getMessage());
        }
    }

    @ActivityCallback
    private void pdfResult(final PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result == null || result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            call.reject("Dibatalkan");
            return;
        }
        final Uri u = result.getData().getData();
        new Thread(new Runnable() {
            @Override
            public void run() {
                InputStream in = null;
                FileOutputStream out = null;
                try {
                    String name = "peta.pdf";
                    Cursor c = null;
                    try {
                        c = getContext().getContentResolver().query(u, null, null, null, null);
                        if (c != null && c.moveToFirst()) {
                            int ix = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                            if (ix >= 0 && c.getString(ix) != null) name = c.getString(ix);
                        }
                    } finally {
                        if (c != null) c.close();
                    }
                    File dir = new File(getContext().getCacheDir(), "MyTrip");
                    if (!dir.exists()) dir.mkdirs();
                    File f = new File(dir, "pick.pdf");
                    in = getContext().getContentResolver().openInputStream(u);
                    if (in == null) { call.reject("Berkas tidak bisa dibaca"); return; }
                    out = new FileOutputStream(f);
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                    out.flush();
                    JSObject r = new JSObject();
                    r.put("path", "MyTrip/pick.pdf");
                    r.put("name", name);
                    r.put("size", f.length());
                    call.resolve(r);
                } catch (Exception e) {
                    call.reject("Berkas gagal dibaca: " + e.getMessage());
                } finally {
                    try { if (in != null) in.close(); } catch (Exception ignored) { }
                    try { if (out != null) out.close(); } catch (Exception ignored) { }
                }
            }
        }).start();
    }

    /** Isi berkas KML yang dibuka dari luar aplikasi (sekali baca). */
    @PluginMethod
    public void getSharedFile(PluginCall call) {
        String t = MainActivity.pendingText;
        String b = MainActivity.pendingB64;
        MainActivity.pendingText = null;
        MainActivity.pendingB64 = null;
        JSObject r = new JSObject();
        r.put("text", t == null ? "" : t);
        r.put("b64", b == null ? "" : b);
        call.resolve(r);
    }

    @PluginMethod
    public void deviceInfo(PluginCall call) {
        JSObject r = new JSObject();
        String aid = "";
        try {
            aid = Settings.Secure.getString(getContext().getContentResolver(), Settings.Secure.ANDROID_ID);
        } catch (Exception ignored) {
        }
        r.put("androidId", aid == null ? "" : aid);
        r.put("model", Build.MODEL == null ? "" : Build.MODEL);
        r.put("sdk", Build.VERSION.SDK_INT);
        call.resolve(r);
    }
}
