package io.github.heyitsdean.stickerkit;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Plugins of our own must be registered before the bridge is created.
        registerPlugin(ShareReceiverPlugin.class);
        registerPlugin(AppUpdatePlugin.class);
        registerPlugin(WhatsAppPlugin.class);
        registerPlugin(FileClipboardPlugin.class);
        registerPlugin(KeepAwakePlugin.class);
        registerPlugin(BlePlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
