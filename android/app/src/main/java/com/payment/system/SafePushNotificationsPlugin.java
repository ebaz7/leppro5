package com.payment.system;

import android.Manifest;
import android.util.Log;
import com.capacitorjs.plugins.pushnotifications.PushNotificationsPlugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;

/**
 * Crash-safe override of Capacitor's PushNotificationsPlugin.
 *
 * When the APK is built without google-services.json (e.g. direct/National Internet builds),
 * FirebaseApp is not initialized. Calling PushNotifications.register() or unregister() in the
 * upstream plugin invokes FirebaseMessaging.getInstance(), throwing an uncaught
 * IllegalStateException on Capacitor's plugin HandlerThread, which Bridge.callPluginMethod
 * rethrows as a fatal RuntimeException — killing the app immediately after login/logout.
 *
 * This subclass checks whether FirebaseApp is actually initialized first and cleanly resolves
 * when FCM is unavailable, while preserving full FCM behavior whenever google-services.json is present.
 */
@CapacitorPlugin(
    name = "PushNotifications",
    permissions = @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "receive")
)
public class SafePushNotificationsPlugin extends PushNotificationsPlugin {
    private static final String TAG = "SafePushNotifications";

    public SafePushNotificationsPlugin() {
        super();
    }

    @Override
    public void load() {
        try {
            super.load();
        } catch (Throwable t) {
            Log.w(TAG, "PushNotificationsPlugin.load() fallback (FCM unavailable): " + t.getMessage());
        }
    }

    @PluginMethod
    @Override
    public void register(PluginCall call) {
        if (!MainActivity.isFirebasePushAvailableStatic(getContext())) {
            Log.i(TAG, "FirebaseApp is not initialized; skipping FCM register cleanly (native SyncWorker/SSE active).");
            call.resolve();
            return;
        }
        try {
            super.register(call);
        } catch (Throwable t) {
            Log.w(TAG, "Safe guard caught FCM register error: " + t.getMessage());
            call.resolve();
        }
    }

    @PluginMethod
    @Override
    public void unregister(PluginCall call) {
        if (!MainActivity.isFirebasePushAvailableStatic(getContext())) {
            Log.i(TAG, "FirebaseApp is not initialized; skipping FCM unregister cleanly.");
            call.resolve();
            return;
        }
        try {
            super.unregister(call);
        } catch (Throwable t) {
            Log.w(TAG, "Safe guard caught FCM unregister error: " + t.getMessage());
            call.resolve();
        }
    }
}
