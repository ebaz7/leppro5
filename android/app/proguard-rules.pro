# ProGuard / R8 Rules for Dlkam Android (Capacitor 6 + WorkManager + Native Bridges)
# Keeps all JavaScriptInterface bridges, Capacitor plugins, workers, and receivers intact.

# Preserve attributes needed for reflection, annotations, and stack traces
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod,JavascriptInterface
-keepattributes SourceFile,LineNumberTable

# Capacitor Core & Plugins
-keep class com.getcapacitor.** { *; }
-keep interface com.getcapacitor.** { *; }
-keep class com.capacitorjs.plugins.** { *; }
-keepclassmembers class * extends com.getcapacitor.Plugin {
    @com.getcapacitor.PluginMethod public *;
    @com.getcapacitor.annotation.PermissionCallback *;
    @com.getcapacitor.annotation.ActivityCallback *;
}
-keep class * extends com.getcapacitor.Plugin { *; }
-keep class * extends com.getcapacitor.BridgeActivity { *; }

# Keep ALL @JavascriptInterface methods (CRITICAL for DlkamAndroid native bridge)
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class com.payment.system.MainActivity { *; }
-keep class com.payment.system.MainActivity$DlkamAndroidBridge { *; }
-keep class com.payment.system.SafePushNotificationsPlugin { *; }
-keepclassmembers class com.payment.system.MainActivity$DlkamAndroidBridge {
    public *;
}

# Keep Background Receivers & WorkManager Workers
-keep class com.payment.system.SyncWorker { *; }
-keep class com.payment.system.BootReceiver { *; }
-keep class com.payment.system.BackgroundAlarmReceiver { *; }
-keep class * extends androidx.work.Worker { *; }
-keep class * extends androidx.work.ListenableWorker { *; }
-keep class * extends android.content.BroadcastReceiver { *; }

# Keep Android WebView JavaScript bridge callbacks
-keepclassmembers class fqcn.of.javascript.interface.for.webview {
    public *;
}

# Capacitor Community & Third-Party Plugins
-keep class com.getcapacitor.community.** { *; }
-keep class ee.forgr.capacitor.** { *; }
-keep class com.capgo.** { *; }

# Firebase Messaging (optional if google-services.json is configured)
-dontwarn com.google.firebase.**
-keep class com.google.firebase.FirebaseApp { public static *** getApps(...); }
-keep class com.google.firebase.messaging.** { *; }

# OkHttp / Retrofit / Gson / Play Services safe guards
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn org.apache.commons.**
-dontwarn org.w3c.dom.**
-dontwarn com.sun.**
-dontwarn javax.annotation.**
-dontwarn androidx.webkit.**
-keep class androidx.core.content.FileProvider { *; }
