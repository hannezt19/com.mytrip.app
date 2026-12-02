package com.mytrip.app;

import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.webkit.ValueCallback;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;

public class MainActivity extends BridgeActivity {
    /** Isi berkas KML yang dibuka dari WhatsApp/email; diambil halaman web lewat MyPlugin.getSharedFile. */
    static volatile String pendingText = null;
    /** Isi berkas yang sama dalam base64 (untuk data blok zip dari HZ Trip). */
    static volatile String pendingB64 = null;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(MyPlugin.class);
        super.onCreate(savedInstanceState);
        handleIntent(getIntent());
        blackStatusBar();
        try {
            getBridge().getWebView().getSettings().setTextZoom(100);
        } catch (Throwable ignored) {
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntent(intent);
        try {
            final WebView wv = getBridge().getWebView();
            if (wv != null) {
                wv.post(new Runnable() {
                    @Override
                    public void run() {
                        wv.evaluateJavascript("window.mtCheckFile && window.mtCheckFile()", null);
                    }
                });
            }
        } catch (Throwable ignored) {
        }
    }

    /** Baca berkas yang dikirim ke aplikasi (Buka dengan / Bagikan ke). Batas 4 MB (teks KML maksimal 1 MB). */
    @SuppressWarnings("deprecation")
    private void handleIntent(Intent it) {
        if (it == null) return;
        String a = it.getAction();
        Uri u = null;
        try {
            if (Intent.ACTION_VIEW.equals(a)) {
                u = it.getData();
            } else if (Intent.ACTION_SEND.equals(a)) {
                u = (Uri) it.getParcelableExtra(Intent.EXTRA_STREAM);
            }
        } catch (Throwable ignored) {
        }
        if (u == null) return;
        InputStream in = null;
        try {
            in = getContentResolver().openInputStream(u);
            if (in == null) return;
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            int total = 0;
            while ((n = in.read(buf)) > 0) {
                total += n;
                if (total > 4000000) return;
                bo.write(buf, 0, n);
            }
            byte[] all = bo.toByteArray();
            pendingText = all.length <= 1000000 ? new String(all, "UTF-8") : "";
            pendingB64 = android.util.Base64.encodeToString(all, android.util.Base64.NO_WRAP);
        } catch (Throwable ignored) {
        } finally {
            try {
                if (in != null) in.close();
            } catch (Throwable ignored) {
            }
        }
    }

    @SuppressWarnings("deprecation")
    private void blackStatusBar() {
        try {
            Window w = getWindow();
            w.setStatusBarColor(Color.BLACK);
            View decor = w.getDecorView();
            if (Build.VERSION.SDK_INT >= 23) {
                decor.setSystemUiVisibility(decor.getSystemUiVisibility() & ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);
            }
        } catch (Throwable ignored) {
        }
    }

    /** Tombol back: tanya halaman web dulu (tutup lembar / kembali ke Home). Hanya di Home aplikasi keluar. */
    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        WebView wv = null;
        try {
            wv = getBridge().getWebView();
        } catch (Exception ignored) {
        }
        if (wv == null) {
            super.onBackPressed();
            return;
        }
        wv.evaluateJavascript("(function(){return window.mtBack ? window.mtBack() : false;})()", new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String value) {
                if (!"true".equals(value)) {
                    MainActivity.super.onBackPressed();
                }
            }
        });
    }
}
