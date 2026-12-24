# Reglas ProGuard / R8 para Capacitor + Cordova (Anexo Cobro)
# Evita que R8 elimine o renombre plugins nativos invocados por reflexión.

-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod

# Capacitor core y plugins oficiales
-keep class com.getcapacitor.** { *; }
-keep class com.capacitorjs.plugins.** { *; }
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keepclassmembers class * {
    @com.getcapacitor.PluginMethod <methods>;
    @com.getcapacitor.annotation.PermissionCallback <methods>;
    @com.getcapacitor.annotation.ActivityCallback <methods>;
}

# Cordova plugins (BluetoothSerial, etc.)
-keep class org.apache.cordova.** { *; }
-keep class com.megster.cordova.** { *; }
-keep class * extends org.apache.cordova.CordovaPlugin { *; }

# Google Play Services Location (Geolocation)
-keep class com.google.android.gms.location.** { *; }

# App MainActivity y WebView JS interfaces
-keep class com.anexocobro.app.** { *; }
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
