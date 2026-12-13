package com.mytrip.app;

/**
 * Aturan "Siaga hemat baterai" (tanpa Android, supaya bisa diuji sendiri).
 * Setelah trip dipotong dan kendaraan Menunggu {@link #WAIT_MS}, layanan masuk Siaga: GPS dan WakeLock dimatikan.
 * Bangun lewat sensor gerak signifikan atau cek berkala tiap {@link #CHECK_MS}; bila dalam jendela cek tidak ada gerak, siaga lagi.
 */
final class Siaga {
    static final long WAIT_MS = 300000L;          // Menunggu 5 menit -> siaga
    static final long CHECK_MS = 300000L;         // cek berkala tiap 5 menit selama siaga
    static final long SENSOR_WINDOW_MS = 120000L; // jendela cek setelah sensor gerak membangunkan
    static final long ALARM_WINDOW_MS = 45000L;   // jendela cek setelah cek berkala (GPS butuh waktu mencari satelit)
    static final long EXTEND_MS = 60000L;         // ada gerakan: jendela diperpanjang

    boolean active = false;   // sedang siaga
    long waitSince = 0;       // mulai Menunggu
    long deadline = 0;        // akhir jendela cek (0 = tidak ada jendela)

    void reset() {
        active = false;
        waitSince = 0;
        deadline = 0;
    }

    void onWaitStart(long now) {
        active = false;
        waitSince = now;
        deadline = 0;
    }

    /** Sudah cukup lama Menunggu (di luar jendela cek)? */
    boolean dueToSleep(long now) {
        return !active && deadline == 0 && waitSince > 0 && now - waitSince >= WAIT_MS;
    }

    void sleep() {
        active = true;
        deadline = 0;
    }

    void wake(long now, long windowMs) {
        active = false;
        deadline = now + windowMs;
    }

    /** Perpanjang jendela cek karena ada gerakan. Mengembalikan true bila diperpanjang. */
    boolean extend(long now) {
        if (deadline == 0 || active) return false;
        long nd = now + EXTEND_MS;
        if (nd <= deadline) return false;
        deadline = nd;
        return true;
    }

    void clearWindow() {
        deadline = 0;
    }
}
