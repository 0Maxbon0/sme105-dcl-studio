package com.maximizotech.sme105dclstudio;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private int priorOrientation;
    private boolean keptScreenOn;
    private final androidx.activity.OnBackPressedCallback instrumentBack =
        new androidx.activity.OnBackPressedCallback(false) {
            @Override public void handleOnBackPressed() {
                if (bridge != null) bridge.triggerWindowJSEvent("escort-instruments-back");
                setInstrumentMode("off");
            }
        };

    void setInstrumentMode(String mode) {
        boolean enabled = !"off".equals(mode);
        if (!enabled && !instrumentBack.isEnabled()) return;
        int flag = android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON;
        if (enabled && !instrumentBack.isEnabled()) {
            priorOrientation = getRequestedOrientation();
            keptScreenOn = (getWindow().getAttributes().flags & flag) != 0;
        }
        instrumentBack.setEnabled(enabled);
        if (enabled) getWindow().addFlags(flag);
        else if (!keptScreenOn) getWindow().clearFlags(flag);
        setRequestedOrientation(!enabled ? priorOrientation :
            "landscape".equals(mode) ? android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE :
            android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT);
    }
    @Override public void onCreate(Bundle savedInstanceState) {
        BridgeConnectionService.taskOpened();
        registerPlugin(ExportStoragePlugin.class);
        registerPlugin(BridgeConnectionPlugin.class);
        registerPlugin(WifiBridgePlugin.class);
        super.onCreate(savedInstanceState);
        getOnBackPressedDispatcher().addCallback(this, instrumentBack);
        bridge.getWebView().setRendererPriorityPolicy(android.webkit.WebView.RENDERER_PRIORITY_IMPORTANT, false);
    }
    @Override public void onResume() {
        super.onResume();
        BridgeConnectionService.ensureProtected(this);
        if (bridge != null) bridge.getWebView().evaluateJavascript(
            "window.dispatchEvent(new Event('sme105-native-resume'))", null);
    }
}
