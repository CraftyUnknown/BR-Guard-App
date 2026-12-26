package at.brguard.app;

import android.Manifest;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.speech.tts.TextToSpeech;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.Locale;

/** What the page cannot do by itself on Android: stay connected in the background, notify and speak. */
@CapacitorPlugin(name = "Companion", permissions = { @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS }) })
public class CompanionPlugin extends Plugin {

    private static final int ALERT_ID = 2;
    private boolean running = false;
    private TextToSpeech speech;
    private boolean speechReady = false;
    private String waiting;

    private NotificationManager manager() {
        return (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
    }

    @Override
    @PluginMethod
    public void requestPermissions(PluginCall call) {
        // Before Android 13 notifications need no question, but may still be switched off in the settings.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !allowed()) requestPermissionForAlias("notifications", call, "answered");
        else answered(call);
    }

    @PermissionCallback
    private void answered(PluginCall call) {
        call.resolve(new JSObject().put("notifications", allowed() ? "granted" : "denied"));
    }

    private boolean allowed() {
        return NotificationManagerCompat.from(getContext()).areNotificationsEnabled();
    }

    /** Starts the lasting notification, or changes its text. */
    @PluginMethod
    public void start(PluginCall call) {
        String title = call.getString("title", "BR Guard");
        String text = call.getString("text", "");
        try {
            if (running) manager().notify(RoomService.ROOM_ID, RoomService.roomNotification(getContext(), title, text));
            else {
                ContextCompat.startForegroundService(getContext(), new Intent(getContext(), RoomService.class).putExtra("title", title).putExtra("text", text));
                running = true;
            }
            call.resolve();
        } catch (RuntimeException e) {
            // Android refuses this when the app is not in front.
            call.reject("The background connection could not start", e);
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        stopService();
        call.resolve();
    }

    private void stopService() {
        running = false;
        getContext().stopService(new Intent(getContext(), RoomService.class));
    }

    @PluginMethod
    public void notify(PluginCall call) {
        RoomService.createChannels(getContext());
        manager()
            .notify(
                call.getString("tag", "alert"),
                ALERT_ID,
                RoomService.builder(getContext(), RoomService.CHANNEL_ALERTS, call.getString("title", "BR Guard"), call.getString("text", ""))
                    .setPriority(NotificationCompat.PRIORITY_HIGH)
                    .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                    .setDefaults(NotificationCompat.DEFAULT_ALL)
                    .setAutoCancel(true)
                    .build()
            );
        call.resolve();
    }

    /** Removes the alerts, but not the lasting notification. */
    @PluginMethod
    public void clear(PluginCall call) {
        for (android.service.notification.StatusBarNotification n : manager().getActiveNotifications()) {
            if (n.getId() == ALERT_ID) manager().cancel(n.getTag(), ALERT_ID);
        }
        call.resolve();
    }

    @PluginMethod
    public void speak(PluginCall call) {
        String text = call.getString("text", "");
        getActivity()
            .runOnUiThread(() -> {
                if (speech == null) {
                    speech = new TextToSpeech(getContext(), (status) -> getActivity().runOnUiThread(() -> speechStarted(status)));
                }
                if (speechReady) speech.speak(text, TextToSpeech.QUEUE_ADD, null, "brguard");
                else waiting = text;
                call.resolve();
            });
    }

    private void speechStarted(int status) {
        if (status != TextToSpeech.SUCCESS || speech == null) return;
        speech.setLanguage(Locale.UK);
        speechReady = true;
        if (waiting != null) speech.speak(waiting, TextToSpeech.QUEUE_ADD, null, "brguard");
        waiting = null;
    }

    @Override
    protected void handleOnDestroy() {
        if (speech != null) speech.shutdown();
        speech = null;
        speechReady = false;
        stopService();
        super.handleOnDestroy();
    }
}
