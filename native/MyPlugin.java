package com.mytrip.app;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONObject;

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
            public void onFix(long t, double lat, double lng, float speedMs, float acc) {
                JSObject o = new JSObject();
                o.put("t", t);
                o.put("lat", lat);
                o.put("lng", lng);
                o.put("v", speedMs);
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

    @PluginMethod
    public void deviceInfo(PluginCall call) {
        JSObject r = new JSObject();
        String aid = "";
        try {
            aid = Settings.Secure.getString(getContext().getContentResolver(), Settings.Secure.ANDROID_ID);
        } catch (Exception ignored) {
        }
        r.put("androidId", aid == null ? "" : aid);
        r.put("model", (Build.MANUFACTURER == null ? "" : Build.MANUFACTURER) + " " + (Build.MODEL == null ? "" : Build.MODEL));
        r.put("sdk", Build.VERSION.SDK_INT);
        call.resolve(r);
    }
}
