package at.brguard.app;

import android.os.Bundle;
import android.view.WindowManager;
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
        // The timetable stays visible for a whole run.
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }
}
