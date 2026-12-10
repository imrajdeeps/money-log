package io.github.imrajdeeps.hisaab;

import android.content.Intent;
import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

/**
 * Hisaab's Android app (2.5.1). Back first asks the page (window.hisaabBack, in src/data/native.ts) to close an open dialog or sheet;
 * otherwise it goes back a page, and from the first page it leaves the app as Android's own Back would.
 * What other apps share into Hisaab, and the long-press shortcuts, go to HisaabNativePlugin (2.5.3) until the page takes them.
 */
public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(HisaabNativePlugin.class);
        super.onCreate(savedInstanceState);
        if (savedInstanceState == null) HisaabNativePlugin.receive(this, getIntent()); // not again when Android rebuilds the screen
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                back();
            }
        });
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        HisaabNativePlugin.receive(this, intent);
    }

    private void back() {
        WebView web = getBridge().getWebView();
        web.evaluateJavascript("typeof window.hisaabBack === 'function' && window.hisaabBack() === true", handled -> {
            if ("true".equals(handled)) return;
            if (web.canGoBack()) web.goBack();
            else moveTaskToBack(true);
        });
    }
}
