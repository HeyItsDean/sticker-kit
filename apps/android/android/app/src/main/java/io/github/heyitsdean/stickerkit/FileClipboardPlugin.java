package io.github.heyitsdean.stickerkit;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.net.Uri;
import androidx.core.content.FileProvider;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.IOException;

/**
 * Puts a sticker or GIF on the clipboard as a file, so it can be pasted into a chat or a keyboard.
 *
 * A web page can only copy a still PNG. A GIF has to go as a file the other app is allowed to read,
 * which is what the file provider is for. Only files this app staged in its own outbox are accepted.
 */
@CapacitorPlugin(name = "FileClipboard")
public class FileClipboardPlugin extends Plugin {

    @PluginMethod
    public void copyFile(PluginCall call) {
        String location = call.getString("uri");
        String label = call.getString("label", "Sticker");
        Context context = getContext();
        try {
            File outbox = new File(context.getCacheDir(), "outbox").getCanonicalFile();
            String path = location == null ? null : location.startsWith("file://") ? Uri.parse(location).getPath() : location;
            File file = path == null ? null : new File(path).getCanonicalFile();
            if (file == null || !file.getPath().startsWith(outbox.getPath() + File.separator) || !file.isFile()) {
                call.reject("That file was not prepared by Sticker Kit");
                return;
            }
            Uri uri = FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", file);
            ClipboardManager clipboard = (ClipboardManager) context.getSystemService(Context.CLIPBOARD_SERVICE);
            if (clipboard == null) {
                call.reject("This phone has no clipboard to copy to");
                return;
            }
            clipboard.setPrimaryClip(ClipData.newUri(context.getContentResolver(), label, uri));
            call.resolve();
        } catch (IOException | RuntimeException e) {
            call.reject("Couldn’t copy the file: " + e.getMessage());
        }
    }
}
