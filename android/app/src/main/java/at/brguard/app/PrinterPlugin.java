package at.brguard.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothClass;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothSocket;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.provider.Settings;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.IOException;
import java.io.OutputStream;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Sends bytes to a receipt printer that is paired with the phone (Bluetooth serial port). */
@SuppressLint("MissingPermission") // every method that needs it checks granted() first
@CapacitorPlugin(name = "Printer", permissions = { @Permission(alias = "bluetooth", strings = { Manifest.permission.BLUETOOTH_CONNECT }) })
public class PrinterPlugin extends Plugin {

    private static final UUID SERIAL_PORT = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");
    private final ExecutorService worker = Executors.newSingleThreadExecutor();

    private BluetoothAdapter adapter() {
        BluetoothManager manager = (BluetoothManager) getContext().getSystemService(Context.BLUETOOTH_SERVICE);
        return manager == null ? null : manager.getAdapter();
    }

    /** Before Android 12 the permission is part of the installation. */
    private boolean granted() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.S || getPermissionState("bluetooth") == PermissionState.GRANTED;
    }

    @PluginMethod
    public void allow(PluginCall call) {
        if (granted()) answered(call);
        else requestPermissionForAlias("bluetooth", call, "answered");
    }

    @PermissionCallback
    private void answered(PluginCall call) {
        call.resolve(new JSObject().put("state", granted() ? "granted" : "denied"));
    }

    @PluginMethod
    public void list(PluginCall call) {
        BluetoothAdapter adapter = adapter();
        if (!granted()) {
            call.reject("Bluetooth is not allowed");
            return;
        }
        boolean on = adapter != null && adapter.isEnabled();
        JSArray printers = new JSArray();
        JSArray others = new JSArray();
        if (on) {
            for (BluetoothDevice device : adapter.getBondedDevices()) {
                String name = device.getName() == null ? device.getAddress() : device.getName();
                BluetoothClass kind = device.getBluetoothClass();
                // Printers call themselves imaging devices; cheap ones often give no kind at all.
                boolean printer = kind != null && kind.getMajorDeviceClass() == BluetoothClass.Device.Major.IMAGING;
                (printer ? printers : others).put(new JSObject().put("name", name).put("address", device.getAddress()));
            }
        }
        for (int i = 0; i < others.length(); i++) printers.put(others.opt(i));
        call.resolve(new JSObject().put("on", on).put("devices", printers));
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        getActivity().startActivity(new Intent(Settings.ACTION_BLUETOOTH_SETTINGS));
        call.resolve();
    }

    @PluginMethod
    public void print(PluginCall call) {
        BluetoothAdapter adapter = adapter();
        String address = call.getString("address", "");
        if (!granted() || adapter == null || !adapter.isEnabled() || !BluetoothAdapter.checkBluetoothAddress(address)) {
            call.reject("Bluetooth is off or not allowed");
            return;
        }
        byte[] data;
        try {
            data = Base64.decode(call.getString("data", ""), Base64.DEFAULT);
        } catch (IllegalArgumentException e) {
            call.reject("Nothing to print");
            return;
        }
        worker.execute(() -> {
            BluetoothDevice device = adapter.getRemoteDevice(address);
            try (BluetoothSocket socket = connect(device)) {
                OutputStream out = socket.getOutputStream();
                for (int i = 0; i < data.length; i += 1024) {
                    out.write(data, i, Math.min(1024, data.length - i));
                    out.flush();
                    Thread.sleep(20);
                }
                // Closing at once would throw away what the printer has not taken yet.
                Thread.sleep(1500);
                call.resolve();
            } catch (IOException e) {
                call.reject("The printer did not answer", e);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                call.reject("Printing was stopped", e);
            }
        });
    }

    private BluetoothSocket connect(BluetoothDevice device) throws IOException {
        BluetoothSocket socket = device.createRfcommSocketToServiceRecord(SERIAL_PORT);
        try {
            socket.connect();
            return socket;
        } catch (IOException first) {
            socket.close();
            // Some simple printers only accept a connection without encryption.
            BluetoothSocket plain = device.createInsecureRfcommSocketToServiceRecord(SERIAL_PORT);
            try {
                plain.connect();
                return plain;
            } catch (IOException second) {
                plain.close();
                throw second;
            }
        }
    }

    @Override
    protected void handleOnDestroy() {
        worker.shutdown();
        super.handleOnDestroy();
    }
}
