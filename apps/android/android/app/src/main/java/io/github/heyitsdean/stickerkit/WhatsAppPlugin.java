package io.github.heyitsdean.stickerkit;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Keeps sticker packs on disk for {@link StickerContentProvider}, and asks WhatsApp to add them.
 * The page prepares the images (512 px WebP) and the pack description; this only stores and hands over.
 */
@CapacitorPlugin(name = "WhatsAppStickers")
public class WhatsAppPlugin extends Plugin {

    private static final String ADD_ACTION = "com.whatsapp.intent.action.ENABLE_STICKER_PACK";
    private static final String[] WHATSAPP = {"com.whatsapp", "com.whatsapp.w4b"};

    static JSONObject readManifest(File file) throws IOException, JSONException {
        try (InputStream in = new FileInputStream(file)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int n;
            while ((n = in.read(buffer)) > 0) {
                out.write(buffer, 0, n);
            }
            return new JSONObject(new String(out.toByteArray(), StandardCharsets.UTF_8));
        }
    }

    private File packDir(String id, boolean create) throws IOException {
        if (!StickerContentProvider.safeName(id)) {
            throw new IOException("Not a valid pack name");
        }
        File dir = new File(StickerContentProvider.packsDir(getContext()), id);
        if (create && !dir.isDirectory() && !dir.mkdirs()) {
            throw new IOException("Couldn’t create the pack folder");
        }
        return dir;
    }

    /** Which WhatsApp apps are installed, so the page can say so before offering to add. */
    @PluginMethod
    public void installed(PluginCall call) {
        boolean found = false;
        for (String name : WHATSAPP) {
            try {
                getContext().getPackageManager().getPackageInfo(name, 0);
                found = true;
            } catch (Exception ignored) {
                // Not installed.
            }
        }
        JSObject result = new JSObject();
        result.put("installed", found);
        call.resolve(result);
    }

    /** Writes one image into a pack's folder. */
    @PluginMethod
    public void writeFile(PluginCall call) {
        try {
            String name = call.getString("name");
            String data = call.getString("data");
            if (!StickerContentProvider.safeName(name) || data == null) {
                call.reject("Not a valid file");
                return;
            }
            File file = new File(packDir(call.getString("id"), true), name);
            try (FileOutputStream out = new FileOutputStream(file)) {
                out.write(Base64.decode(data, Base64.DEFAULT));
            }
            call.resolve();
        } catch (Exception error) {
            call.reject(error.getMessage() == null ? "Couldn’t write the file" : error.getMessage());
        }
    }

    /**
     * Writes the pack's description, then removes images that are no longer part of it.
     * The description goes last, so a pack is never listed before its images are all there.
     */
    @PluginMethod
    public void savePack(PluginCall call) {
        try {
            File dir = packDir(call.getString("id"), true);
            JSObject manifest = call.getObject("manifest");
            JSArray keepList = call.getArray("keep");
            if (manifest == null || keepList == null) {
                call.reject("Missing pack details");
                return;
            }
            Set<String> keep = new HashSet<>();
            for (int i = 0; i < keepList.length(); i++) {
                keep.add(keepList.getString(i));
            }
            keep.add(StickerContentProvider.MANIFEST);
            File temporary = new File(dir, "pack.tmp");
            try (FileOutputStream out = new FileOutputStream(temporary)) {
                out.write(manifest.toString().getBytes(StandardCharsets.UTF_8));
            }
            File[] files = dir.listFiles();
            for (int i = 0; files != null && i < files.length; i++) {
                String name = files[i].getName();
                if (!keep.contains(name) && !name.equals("pack.tmp")) {
                    files[i].delete();
                }
            }
            File target = new File(dir, StickerContentProvider.MANIFEST);
            if (!temporary.renameTo(target)) {
                call.reject("Couldn’t save the pack");
                return;
            }
            getContext().getContentResolver().notifyChange(Uri.parse("content://" + StickerContentProvider.authority(getContext()) + "/metadata"), null);
            call.resolve();
        } catch (Exception error) {
            call.reject(error.getMessage() == null ? "Couldn’t save the pack" : error.getMessage());
        }
    }

    /** Every pack stored here, as its description. */
    @PluginMethod
    public void listPacks(PluginCall call) {
        JSArray packs = new JSArray();
        File[] folders = StickerContentProvider.packsDir(getContext()).listFiles();
        for (int i = 0; folders != null && i < folders.length; i++) {
            File manifest = new File(folders[i], StickerContentProvider.MANIFEST);
            if (!folders[i].isDirectory() || !manifest.isFile()) {
                continue;
            }
            try {
                packs.put(readManifest(manifest));
            } catch (Exception ignored) {
                // Damaged: skipped.
            }
        }
        JSObject result = new JSObject();
        result.put("packs", packs);
        call.resolve(result);
    }

    @PluginMethod
    public void removePack(PluginCall call) {
        try {
            File dir = packDir(call.getString("id"), false);
            File[] files = dir.listFiles();
            for (int i = 0; files != null && i < files.length; i++) {
                files[i].delete();
            }
            dir.delete();
            getContext().getContentResolver().notifyChange(Uri.parse("content://" + StickerContentProvider.authority(getContext()) + "/metadata"), null);
            call.resolve();
        } catch (Exception error) {
            call.reject(error.getMessage() == null ? "Couldn’t remove the pack" : error.getMessage());
        }
    }

    /** Asks WhatsApp to add the pack. WhatsApp shows its own confirmation; the result says what the person chose. */
    @PluginMethod
    public void addPack(PluginCall call) {
        String id = call.getString("id");
        String name = call.getString("name");
        if (!StickerContentProvider.safeName(id)) {
            call.reject("Not a valid pack name");
            return;
        }
        Intent intent = new Intent();
        intent.setAction(ADD_ACTION);
        intent.putExtra("sticker_pack_id", id);
        intent.putExtra("sticker_pack_authority", StickerContentProvider.authority(getContext()));
        intent.putExtra("sticker_pack_name", name == null ? id : name);
        try {
            startActivityForResult(call, intent, "addResult");
        } catch (ActivityNotFoundException error) {
            JSObject result = new JSObject();
            result.put("status", "not-installed");
            call.resolve(result);
        }
    }

    @ActivityCallback
    private void addResult(PluginCall call, ActivityResult result) {
        if (call == null) {
            return;
        }
        JSObject out = new JSObject();
        if (result.getResultCode() == android.app.Activity.RESULT_OK) {
            out.put("status", "added");
        } else {
            Intent data = result.getData();
            String problem = data == null ? null : data.getStringExtra("validation_error");
            if (problem != null) {
                out.put("status", "error");
                out.put("error", problem);
            } else {
                out.put("status", "cancelled");
            }
        }
        call.resolve(out);
    }
}
