package at.brguard.app;

import android.content.Context;
import android.content.SharedPreferences;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.plugin.WebView;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Replaces the app's pages with newer ones from the latest release. Only the pages: a change to the
 * Android part needs a new APK. A version that never gets as far as reporting ready() is dropped again.
 */
@CapacitorPlugin(name = "Updates")
public class UpdatePlugin extends Plugin {

    private static final String SOURCE = "https://github.com/CraftyUnknown/BR-Guard-App/releases/latest/download/BR-Guard-Android.zip";
    private static final int TRIES = 3;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("updates", Context.MODE_PRIVATE);
    }

    /** Capacitor looks here for the folder to show, and empties it when a new APK is installed. */
    private static SharedPreferences capacitor(Context context) {
        return context.getSharedPreferences(WebView.WEBVIEW_PREFS_NAME, Context.MODE_PRIVATE);
    }

    private static File folder(Context context, int version) {
        return new File(context.getFilesDir(), "pages-" + version);
    }

    /** Runs before the pages are loaded. */
    static void prepare(Context context) {
        SharedPreferences prefs = prefs(context);
        String path = capacitor(context).getString(WebView.CAP_SERVER_PATH, "");
        int version = prefs.getInt("version", 0);
        if (!path.isEmpty() && !prefs.getBoolean("works", false)) {
            int tries = prefs.getInt("tries", 0);
            if (tries >= TRIES) {
                capacitor(context).edit().putString(WebView.CAP_SERVER_PATH, "").commit();
                prefs.edit().putInt("broken", version).putInt("version", 0).commit();
                path = "";
            } else {
                prefs.edit().putInt("tries", tries + 1).commit();
            }
        }
        File[] files = context.getFilesDir().listFiles();
        if (files == null) return;
        for (File f : files) if (f.getName().startsWith("pages-") && !f.getPath().equals(path)) Bundles.delete(f);
    }

    /** The version on screen, and the newest one that is ready for the next start. */
    @PluginMethod
    public void info(PluginCall call) {
        SharedPreferences prefs = prefs(getContext());
        String shown = getBridge().getServerBasePath();
        int version = prefs.getInt("version", 0);
        boolean updated = version > 0 && folder(getContext(), version).getPath().equals(shown);
        JSObject result = new JSObject();
        result.put("version", updated ? version : prefs.getInt("shown", BuildConfig.VERSION_CODE));
        result.put("shell", BuildConfig.SHELL);
        result.put("broken", prefs.getInt("broken", 0));
        call.resolve(result);
    }

    /** The pages have started properly. */
    @PluginMethod
    public void ready(PluginCall call) {
        SharedPreferences prefs = prefs(getContext());
        int version = prefs.getInt("version", 0);
        boolean updated = version > 0 && folder(getContext(), version).getPath().equals(getBridge().getServerBasePath());
        SharedPreferences.Editor edit = prefs.edit().putInt("shown", updated ? version : BuildConfig.VERSION_CODE);
        if (updated) edit.putBoolean("works", true);
        edit.commit();
        call.resolve();
    }

    @PluginMethod
    public void download(PluginCall call) {
        int version = call.getInt("version", 0);
        String sha256 = call.getString("sha256", "");
        if (version <= BuildConfig.VERSION_CODE || sha256.length() != 64) {
            call.reject("Not a newer version");
            return;
        }
        worker.execute(() -> {
            File zip = new File(getContext().getCacheDir(), "update.zip");
            try {
                HttpURLConnection connection = (HttpURLConnection) new URL(SOURCE).openConnection();
                connection.setConnectTimeout(20_000);
                connection.setReadTimeout(30_000);
                connection.setUseCaches(false);
                try (InputStream in = connection.getInputStream()) {
                    if (!Bundles.save(in, zip).equalsIgnoreCase(sha256)) throw new IOException("The download does not match its checksum");
                } finally {
                    connection.disconnect();
                }
                File folder = folder(getContext(), version);
                Bundles.unpack(zip, folder);
                prefs(getContext()).edit().putInt("version", version).putInt("tries", 0).putBoolean("works", false).commit();
                capacitor(getContext()).edit().putString(WebView.CAP_SERVER_PATH, folder.getPath()).commit();
                call.resolve();
            } catch (IOException | RuntimeException e) {
                call.reject(e.getMessage());
            } finally {
                zip.delete();
            }
        });
    }

    /** Shows the downloaded version now instead of at the next start. */
    @PluginMethod
    public void restart(PluginCall call) {
        String path = capacitor(getContext()).getString(WebView.CAP_SERVER_PATH, "");
        call.resolve();
        if (!path.isEmpty() && new File(path).isDirectory()) getBridge().setServerBasePath(path);
    }
}
