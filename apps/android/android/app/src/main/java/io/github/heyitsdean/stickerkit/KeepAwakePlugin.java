package io.github.heyitsdean.stickerkit;

import android.content.Context;
import android.os.PowerManager;
import android.view.WindowManager;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Keeps the phone awake while a sync is running.
 *
 * A phone that turns its screen off in the middle of a transfer drops the connection, which is the usual reason a
 * sync fails. While this is on, the screen stays lit and the processor is not allowed to doze. It is released when
 * the sync ends, when the app is closed, and after a safety limit in case the page never asks to release it.
 */
@CapacitorPlugin(name = "KeepAwake")
public class KeepAwakePlugin extends Plugin {

    /** Longest it will stay awake on its own, so a bug can never leave the screen lit for ever. */
    private static final long LIMIT_MS = 60L * 60L * 1000L;

    private PowerManager.WakeLock lock;

    @PluginMethod
    public void set(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        if (getActivity() == null) {
            call.resolve();
            return;
        }
        getActivity().runOnUiThread(() -> {
            try {
                if (on) {
                    getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    acquire();
                } else {
                    getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    release();
                }
                call.resolve();
            } catch (RuntimeException e) {
                call.reject("Couldn’t change the wake lock: " + e.getMessage());
            }
        });
    }

    private void acquire() {
        if (lock != null && lock.isHeld()) return;
        PowerManager power = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
        if (power == null) return;
        lock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "StickerKit:sync");
        lock.setReferenceCounted(false);
        lock.acquire(LIMIT_MS);
    }

    private void release() {
        if (lock != null && lock.isHeld()) lock.release();
        lock = null;
    }

    @Override
    protected void handleOnDestroy() {
        release();
    }
}
