package at.brguard.app;

import android.os.Bundle;
import android.view.WindowManager;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(OcrPlugin.class);
        registerPlugin(CompanionPlugin.class);
        registerPlugin(PrinterPlugin.class);
        registerPlugin(UpdatePlugin.class);
        UpdatePlugin.prepare(this);
        super.onCreate(savedInstanceState);
        // Back goes through the app's own pages; from the start screen it leaves the app running.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView pages = getBridge() == null ? null : getBridge().getWebView();
                if (pages != null && pages.canGoBack()) pages.goBack();
                else moveTaskToBack(true);
            }
        });
        // The timetable stays visible for a whole run.
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }
}
