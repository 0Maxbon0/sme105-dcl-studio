package com.maximizotech.sme105dclstudio;

import android.content.Intent;
import android.os.Build;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "BridgeConnection")
public class BridgeConnectionPlugin extends Plugin {
    private static Runnable closeBluetooth;
    private static final android.os.Handler main = new android.os.Handler(android.os.Looper.getMainLooper());
    private static Runnable recoveryCheck;

    static void closeForTaskRemoval() {
        cancelRecoveryChecks();
        Runnable close = closeBluetooth;
        closeBluetooth = null;
        if (close != null) close.run();
    }

    private static void cancelRecoveryChecks() {
        if (recoveryCheck != null) main.removeCallbacks(recoveryCheck);
        recoveryCheck = null;
    }

    @PluginMethod public void instrumentMode(PluginCall call) {
        String mode = call.getString("mode", "off");
        if (!("portrait".equals(mode) || "landscape".equals(mode) || "off".equals(mode))) {
            call.reject("Invalid instrument orientation");
            return;
        }
        MainActivity activity = (MainActivity)getActivity();
        activity.runOnUiThread(() -> {
            if (activity.isFinishing() || activity.isDestroyed()) { call.reject("Activity closed"); return; }
            activity.setInstrumentMode(mode);
            call.resolve();
        });
    }

    @PluginMethod public void lastTaskRemoval(PluginCall call) {
        JSObject result = new JSObject();
        result.put("at", BridgeConnectionService.lastTaskRemoval(getContext()));
        call.resolve(result);
    }

    @PluginMethod public void recoveryPending(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            cancelRecoveryChecks();
            if (!BridgeConnectionService.isTaskRemoved() && BridgeConnectionService.isBluetoothWanted()) {
                long deadline = android.os.SystemClock.elapsedRealtime() + 30_000;
                recoveryCheck = new Runnable() {
                    public void run() {
                        if (recoveryCheck != this || BridgeConnectionService.isTaskRemoved()
                            || !BridgeConnectionService.isBluetoothWanted()) return;
                        getBridge().triggerWindowJSEvent("sme105-ble-recovery-check");
                        main.postDelayed(this, android.os.SystemClock.elapsedRealtime() < deadline ? 2000 : 15000);
                    }
                };
                main.post(recoveryCheck);
            }
            call.resolve();
        });
    }

    @PluginMethod public void start(PluginCall call) {
        String id = call.getString("deviceId");
        getActivity().runOnUiThread(() -> {
            if (id == null || BridgeConnectionService.isTaskRemoved()) { call.reject("Bridge task closed or missing device"); return; }
            try {
                // Retain the exact plugin owning this GATT connection until task removal.
                var bluetooth = (com.capacitorjs.community.plugins.bluetoothle.BluetoothLe)
                    getBridge().getPlugin("BluetoothLe").getInstance();
                closeBluetooth = () -> {
                    JSObject params = new JSObject();
                    params.put("deviceId", id);
                    bluetooth.disconnect(new PluginCall(null, "BluetoothLe", PluginCall.CALLBACK_ID_DANGLING, "disconnect", params) {
                        @Override public void resolve() {}
                        @Override public void reject(String message, String code, Exception error, JSObject data) {
                            android.util.Log.w("EscortScope", "Bluetooth task teardown: " + message);
                        }
                    });
                };
                Intent intent = new Intent(getContext(), BridgeConnectionService.class);
                BridgeConnectionService.setBluetoothConnectionWanted(true);
                if (!BridgeConnectionService.isRunning()) {
                    if (Build.VERSION.SDK_INT >= 26) getContext().startForegroundService(intent);
                    else getContext().startService(intent);
                }
                call.resolve();
            } catch (Exception error) {
                closeBluetooth = null;
                BridgeConnectionService.setBluetoothConnectionWanted(false);
                BridgeConnectionService.stopIfUnowned(getContext());
                call.reject("Cannot protect Bluetooth connection: " + error.getMessage(), error);
            }
        });
    }

    @PluginMethod public void setRecording(PluginCall call) {
        boolean active = call.getBoolean("active", false);
        // startForegroundService is asynchronous; schedule this update on the main
        // queue after service creation, rather than racing it on the plugin thread.
        getActivity().runOnUiThread(() -> {
            if (call.getBoolean("connected", true)) cancelRecoveryChecks();
            if (!BridgeConnectionService.setRecording(active) && active) call.reject("Bluetooth connection service is not running");
            else call.resolve();
        });
    }
    @PluginMethod public void stop(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            cancelRecoveryChecks();
            closeBluetooth = null;
            BridgeConnectionService.setBluetoothConnectionWanted(false);
            BridgeConnectionService.stopIfUnowned(getContext());
            call.resolve();
        });
    }
    @Override protected void handleOnDestroy() {
        // Plugin and Activity teardown can happen while either transport still owns the
        // process-wide foreground service or a recording still needs its wake lock.
        BridgeConnectionService.stopIfUnowned(getContext());
    }
}
