package io.github.heyitsdean.stickerkit;

import android.Manifest;
import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattServer;
import android.bluetooth.BluetoothGattServerCallback;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.le.AdvertiseCallback;
import android.bluetooth.le.AdvertiseData;
import android.bluetooth.le.AdvertiseSettings;
import android.bluetooth.le.BluetoothLeAdvertiser;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanFilter;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelUuid;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.UUID;

/**
 * Bluetooth Low Energy as a second road for syncing, for when the internet route cannot connect.
 *
 * It only moves packets: the page cuts messages into packets, encrypts them with a key made from the pairing code,
 * and puts them back together (see packages/app/src/sync/ble.ts). Two roles:
 *
 *  - host: this phone is the "peripheral". It advertises the Sticker Kit service and waits for the other device.
 *    A web page cannot do this, which is why the phone has to be the one that shows the code.
 *  - join: this phone is the "central". It looks for a device advertising the service and connects to it.
 *
 * Only one link at a time. The service has two characteristics: the central writes to RX, the peripheral notifies on TX.
 */
@CapacitorPlugin(
    name = "StickerBle",
    permissions = {
        @Permission(strings = { Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_ADVERTISE }, alias = "bluetooth31"),
        @Permission(strings = { Manifest.permission.ACCESS_FINE_LOCATION }, alias = "location")
    }
)
@SuppressLint("MissingPermission")
public class BlePlugin extends Plugin {

    private static final UUID SERVICE = UUID.fromString("f5c0a8e0-6b3a-4c52-9a51-5b1c8c6e2d01");
    private static final UUID RX = UUID.fromString("f5c0a8e0-6b3a-4c52-9a51-5b1c8c6e2d02");
    private static final UUID TX = UUID.fromString("f5c0a8e0-6b3a-4c52-9a51-5b1c8c6e2d03");
    /** Carries a short tag made from the pairing code, so the joining phone finds the right device at once. */
    private static final UUID TAG_SERVICE = UUID.fromString("0000fff0-0000-1000-8000-00805f9b34fb");
    private static final UUID CCC = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");
    private static final int WANT_MTU = 247;
    private static final long SCAN_MS = 20_000;
    /** Once a link exists, setup (packet size, finding the service, subscribing) must finish within this long. */
    private static final long SETUP_MS = 20_000;
    /** Some phones never answer the packet-size request; services are looked up anyway after this long. */
    private static final long MTU_WAIT_MS = 3_000;

    private final Handler main = new Handler(Looper.getMainLooper());

    private BluetoothAdapter adapter;
    // The call that is waiting for a connection, and the one waiting for a write to go out.
    private PluginCall connecting;
    private PluginCall writing;
    private int mtu = 23;
    private boolean open = false;
    // Where setup has got to, for the log and for the message when it gets stuck.
    private String stage = "starting";
    private boolean discovering = false;
    private Runnable setupWatchdog;
    // 4 bytes from the pairing code (or null): advertised by the host, searched for by the joiner.
    private byte[] tag;

    // Peripheral side
    private BluetoothGattServer server;
    private BluetoothGattCharacteristic tx;
    private BluetoothDevice central;
    private BluetoothLeAdvertiser advertiser;
    private AdvertiseCallback advertising;

    // Central side
    private BluetoothGatt gatt;
    private BluetoothGattCharacteristic rx;
    private ScanCallback scanning;
    private BluetoothLeScanner scanner;

    // ---- Questions and permissions -------------------------------------------------------------------------

    @PluginMethod
    public void capabilities(PluginCall call) {
        boolean le = getContext().getPackageManager().hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE);
        BluetoothAdapter found = adapter();
        JSObject out = new JSObject();
        out.put("supported", le && found != null);
        out.put("enabled", found != null && found.isEnabled());
        call.resolve(out);
    }

    private BluetoothAdapter adapter() {
        if (adapter == null) {
            BluetoothManager manager = (BluetoothManager) getContext().getSystemService(Context.BLUETOOTH_SERVICE);
            adapter = manager == null ? null : manager.getAdapter();
        }
        return adapter;
    }

    private String[] aliases() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? new String[] { "bluetooth31" } : new String[] { "location" };
    }

    private boolean permitted() {
        for (String alias : aliases()) {
            if (getPermissionState(alias) != PermissionState.GRANTED) return false;
        }
        return true;
    }

    /** Checks Bluetooth is usable, asking for permission first if needed. Returns true when ready to go on. */
    private static byte[] parseTag(String hex) {
        if (hex == null || hex.length() != 8) return null;
        try {
            byte[] out = new byte[4];
            for (int i = 0; i < 4; i++) out[i] = (byte) Integer.parseInt(hex.substring(i * 2, i * 2 + 2), 16);
            return out;
        } catch (NumberFormatException e) {
            return null;
        }
    }

    private boolean ready(PluginCall call, String callback) {
        if (adapter() == null || !getContext().getPackageManager().hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE)) {
            call.reject("This phone has no Bluetooth Low Energy");
            return false;
        }
        if (!permitted()) {
            requestPermissionForAliases(aliases(), call, callback);
            return false;
        }
        if (!adapter().isEnabled()) {
            call.reject("Bluetooth is off. Turn it on in the phone’s settings and try again.");
            return false;
        }
        return true;
    }

    @PermissionCallback
    private void hostPermission(PluginCall call) {
        if (permitted()) host(call);
        else call.reject("Bluetooth permission was not given. Allow “Nearby devices” for Sticker Kit and try again.");
    }

    @PermissionCallback
    private void joinPermission(PluginCall call) {
        if (permitted()) join(call);
        else call.reject("Bluetooth permission was not given. Allow “Nearby devices” for Sticker Kit and try again.");
    }

    // ---- Host: wait to be found -------------------------------------------------------------------------------

    @PluginMethod
    public void host(PluginCall call) {
        if (!ready(call, "hostPermission")) return;
        stop("Replaced by a new connection");
        connecting = call;
        tag = parseTag(call.getString("tag"));
        BluetoothManager manager = (BluetoothManager) getContext().getSystemService(Context.BLUETOOTH_SERVICE);
        server = manager.openGattServer(getContext(), serverCallback);
        if (server == null) {
            fail("Couldn’t start Bluetooth on this phone");
            return;
        }
        BluetoothGattService service = new BluetoothGattService(SERVICE, BluetoothGattService.SERVICE_TYPE_PRIMARY);
        BluetoothGattCharacteristic rxChar = new BluetoothGattCharacteristic(
            RX,
            BluetoothGattCharacteristic.PROPERTY_WRITE | BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE,
            BluetoothGattCharacteristic.PERMISSION_WRITE
        );
        tx = new BluetoothGattCharacteristic(TX, BluetoothGattCharacteristic.PROPERTY_NOTIFY, BluetoothGattCharacteristic.PERMISSION_READ);
        tx.addDescriptor(new BluetoothGattDescriptor(CCC, BluetoothGattDescriptor.PERMISSION_READ | BluetoothGattDescriptor.PERMISSION_WRITE));
        service.addCharacteristic(rxChar);
        service.addCharacteristic(tx);
        server.addService(service);
        // Advertising starts in onServiceAdded, once the server is ready to answer.
    }

    private void advertise() {
        advertiser = adapter().getBluetoothLeAdvertiser();
        if (advertiser == null) {
            fail("This phone cannot be found over Bluetooth (no advertising support)");
            return;
        }
        AdvertiseSettings settings = new AdvertiseSettings.Builder()
            .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY)
            .setConnectable(true)
            .setTimeout(0)
            .build();
        // The service id alone: the name would only make the phone easier to track.
        AdvertiseData.Builder builder = new AdvertiseData.Builder().setIncludeDeviceName(false).addServiceUuid(new ParcelUuid(SERVICE));
        if (tag != null) builder.addServiceData(new ParcelUuid(TAG_SERVICE), tag);
        AdvertiseData data = builder.build();
        advertising = new AdvertiseCallback() {
            @Override
            public void onStartFailure(int errorCode) {
                fail("Couldn’t start waiting for the other device (Bluetooth error " + errorCode + ")");
            }
        };
        advertiser.startAdvertising(settings, data, advertising);
    }

    private final BluetoothGattServerCallback serverCallback = new BluetoothGattServerCallback() {
        @Override
        public void onServiceAdded(int status, BluetoothGattService service) {
            if (status == BluetoothGatt.GATT_SUCCESS) advertise();
            else fail("Couldn’t start Bluetooth on this phone");
        }

        @Override
        public void onConnectionStateChange(BluetoothDevice device, int status, int newState) {
            if (newState == BluetoothProfile.STATE_CONNECTED) {
                if (central != null) {
                    // One at a time. A second device is turned away.
                    server.cancelConnection(device);
                    return;
                }
                central = device;
                mtu = 23;
                stage("a device connected, waiting for it to subscribe");
                watchSetup();
                if (advertiser != null && advertising != null) advertiser.stopAdvertising(advertising);
            } else if (newState == BluetoothProfile.STATE_DISCONNECTED && device.equals(central)) {
                central = null;
                // Dropped before it ever finished connecting: go back to waiting for the next one.
                if (!open && connecting != null) advertise();
                else closed();
            }
        }

        @Override
        public void onMtuChanged(BluetoothDevice device, int newMtu) {
            if (device.equals(central)) mtu = newMtu;
        }

        @Override
        public void onDescriptorWriteRequest(BluetoothDevice device, int requestId, BluetoothGattDescriptor descriptor, boolean preparedWrite, boolean responseNeeded, int offset, byte[] value) {
            if (responseNeeded) server.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, value);
            boolean enabled = value != null && value.length == 2 && value[0] == BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE[0];
            if (enabled && device.equals(central) && connecting != null) {
                // The central is subscribed. Give the MTU a moment to settle, then report the packet size.
                main.postDelayed(() -> established(), 300);
            }
        }

        @Override
        public void onCharacteristicWriteRequest(BluetoothDevice device, int requestId, BluetoothGattCharacteristic characteristic, boolean preparedWrite, boolean responseNeeded, int offset, byte[] value) {
            if (responseNeeded) server.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, value);
            // A device that is already sending is plainly connected, even if its subscription never reached us.
            if (connecting != null && device.equals(central)) established();
            if (RX.equals(characteristic.getUuid()) && value != null) packet(value);
        }

        @Override
        public void onNotificationSent(BluetoothDevice device, int status) {
            writeDone(status == BluetoothGatt.GATT_SUCCESS);
        }
    };

    // ---- Join: look for the host ------------------------------------------------------------------------------

    @PluginMethod
    public void join(PluginCall call) {
        if (!ready(call, "joinPermission")) return;
        stop("Replaced by a new connection");
        connecting = call;
        tag = parseTag(call.getString("tag"));
        scanner = adapter().getBluetoothLeScanner();
        if (scanner == null) {
            fail("Couldn’t start looking for devices");
            return;
        }
        ScanFilter.Builder wanted = new ScanFilter.Builder().setServiceUuid(new ParcelUuid(SERVICE));
        // With a tag, only the device showing this very code is picked, even with other phones around.
        if (tag != null) wanted.setServiceData(new ParcelUuid(TAG_SERVICE), tag, new byte[] { -1, -1, -1, -1 });
        ScanFilter filter = wanted.build();
        ScanSettings settings = new ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build();
        scanning = new ScanCallback() {
            @Override
            public void onScanResult(int callbackType, ScanResult result) {
                if (connecting == null || gatt != null) return;
                // The first device showing the service. A wrong one is dropped when the code check fails.
                scanner.stopScan(this);
                gatt = result.getDevice().connectGatt(getContext(), false, clientCallback, BluetoothDevice.TRANSPORT_LE);
            }

            @Override
            public void onScanFailed(int errorCode) {
                fail("Couldn’t look for devices (Bluetooth error " + errorCode + ")");
            }
        };
        scanner.startScan(java.util.Collections.singletonList(filter), settings, scanning);
        main.postDelayed(() -> {
            if (connecting != null && gatt == null) fail("Didn’t find the other device. Keep the two close, and make sure it is showing its code.");
        }, SCAN_MS);
    }

    private final BluetoothGattCallback clientCallback = new BluetoothGattCallback() {
        @Override
        public void onConnectionStateChange(BluetoothGatt g, int status, int newState) {
            if (newState == BluetoothProfile.STATE_CONNECTED) {
                mtu = 23;
                discovering = false;
                stage("connected, asking for bigger packets");
                watchSetup();
                if (!g.requestMtu(WANT_MTU)) discover(g);
                else main.postDelayed(() -> discover(g), MTU_WAIT_MS);
            } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                if (connecting != null) fail("Couldn’t connect to the other device");
                else closed();
            }
        }

        @Override
        public void onMtuChanged(BluetoothGatt g, int newMtu, int status) {
            if (status == BluetoothGatt.GATT_SUCCESS) mtu = newMtu;
            discover(g);
        }

        @Override
        public void onServicesDiscovered(BluetoothGatt g, int status) {
            BluetoothGattService service = g.getService(SERVICE);
            if (status != BluetoothGatt.GATT_SUCCESS || service == null) {
                fail("The other device is not running Sticker Kit");
                return;
            }
            rx = service.getCharacteristic(RX);
            BluetoothGattCharacteristic notify = service.getCharacteristic(TX);
            if (rx == null || notify == null) {
                fail("The other device is not running a matching version of Sticker Kit");
                return;
            }
            stage("subscribing to the other device");
            g.setCharacteristicNotification(notify, true);
            BluetoothGattDescriptor ccc = notify.getDescriptor(CCC);
            if (ccc == null) {
                fail("The other device is not running a matching version of Sticker Kit");
                return;
            }
            ccc.setValue(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE);
            if (!g.writeDescriptor(ccc)) fail("Couldn’t subscribe to the other device");
        }

        @Override
        public void onDescriptorWrite(BluetoothGatt g, BluetoothGattDescriptor descriptor, int status) {
            if (connecting == null) return;
            if (status == BluetoothGatt.GATT_SUCCESS) established();
            else fail("Couldn’t listen to the other device");
        }

        @Override
        public void onCharacteristicChanged(BluetoothGatt g, BluetoothGattCharacteristic characteristic) {
            byte[] value = characteristic.getValue();
            if (value != null) packet(value);
        }

        @Override
        public void onCharacteristicWrite(BluetoothGatt g, BluetoothGattCharacteristic characteristic, int status) {
            writeDone(status == BluetoothGatt.GATT_SUCCESS);
        }
    };

    // ---- Progress and timeouts -------------------------------------------------------------------------------

    /** Tells the page where setup is, so a stuck connection shows exactly which step it stopped at. */
    private void stage(String text) {
        stage = text;
        JSObject event = new JSObject();
        event.put("text", text);
        notifyListeners("stage", event);
    }

    /** A link exists but setup never finishes: say where it stopped instead of waiting for the page's timeout. */
    private void watchSetup() {
        unwatchSetup();
        setupWatchdog = () -> {
            if (connecting != null) fail("Bluetooth connected but setup got stuck (" + stage + "). Turn Bluetooth off and on, keep the phones close, and try again.");
        };
        main.postDelayed(setupWatchdog, SETUP_MS);
    }

    private void unwatchSetup() {
        if (setupWatchdog != null) main.removeCallbacks(setupWatchdog);
        setupWatchdog = null;
    }

    private void discover(BluetoothGatt g) {
        if (discovering || g != gatt) return;
        discovering = true;
        stage("looking for the Sticker Kit service");
        if (!g.discoverServices()) fail("Couldn’t look up services on the other device");
    }

    // ---- Moving packets --------------------------------------------------------------------------------------

    @PluginMethod
    public void write(PluginCall call) {
        String text = call.getString("value");
        if (!open || text == null) {
            call.reject("The Bluetooth connection is not open");
            return;
        }
        byte[] bytes = Base64.decode(text, Base64.NO_WRAP);
        if (writing != null) {
            call.reject("A write is already in progress");
            return;
        }
        writing = call;
        boolean started;
        if (server != null && central != null) {
            tx.setValue(bytes);
            started = server.notifyCharacteristicChanged(central, tx, false);
        } else if (gatt != null && rx != null) {
            rx.setWriteType(BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE);
            rx.setValue(bytes);
            started = gatt.writeCharacteristic(rx);
        } else {
            started = false;
        }
        if (!started) writeDone(false);
    }

    private void writeDone(boolean ok) {
        PluginCall call = writing;
        writing = null;
        if (call == null) return;
        if (ok) call.resolve();
        else call.reject("Couldn’t send over Bluetooth");
    }

    private void packet(byte[] value) {
        JSObject event = new JSObject();
        event.put("value", Base64.encodeToString(value, Base64.NO_WRAP));
        notifyListeners("packet", event);
    }

    private void established() {
        PluginCall call = connecting;
        if (call == null) return;
        connecting = null;
        unwatchSetup();
        stage("connected");
        open = true;
        JSObject out = new JSObject();
        // What one write can carry: the link's MTU minus the 3 bytes of header Bluetooth adds.
        out.put("maxPacket", Math.max(20, mtu - 3));
        call.resolve(out);
    }

    private void fail(String message) {
        PluginCall call = connecting;
        connecting = null;
        stop(message);
        if (call != null) call.reject(message);
    }

    private void closed() {
        boolean wasOpen = open;
        stop("The connection closed");
        if (wasOpen) notifyListeners("closed", new JSObject());
    }

    /** Shuts everything down. Safe to call at any time, and more than once. */
    private void stop(String reason) {
        open = false;
        unwatchSetup();
        discovering = false;
        if (scanner != null && scanning != null) {
            try {
                scanner.stopScan(scanning);
            } catch (RuntimeException ignored) {
            }
        }
        scanner = null;
        scanning = null;
        if (advertiser != null && advertising != null) {
            try {
                advertiser.stopAdvertising(advertising);
            } catch (RuntimeException ignored) {
            }
        }
        advertiser = null;
        advertising = null;
        if (server != null) {
            if (central != null) server.cancelConnection(central);
            server.close();
        }
        server = null;
        central = null;
        tx = null;
        if (gatt != null) {
            gatt.disconnect();
            gatt.close();
        }
        gatt = null;
        rx = null;
        PluginCall call = writing;
        writing = null;
        if (call != null) call.reject(reason);
    }

    @PluginMethod
    public void close(PluginCall call) {
        PluginCall waiting = connecting;
        connecting = null;
        stop("Closed");
        if (waiting != null) waiting.reject("Stopped");
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        connecting = null;
        stop("The app closed");
    }
}
