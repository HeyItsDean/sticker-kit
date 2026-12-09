package io.github.heyitsdean.stickerkit;

import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Takes files that other apps send to Sticker Kit through Android's share sheet.
 *
 * Each file is copied into the app's cache straight away, because the permission to read it
 * belongs to the sender and does not last. The web side then reads the copies and imports them.
 * Nothing here decides what counts as a sticker: the library inspects the bytes itself.
 */
@CapacitorPlugin(name = "ShareReceiver")
public class ShareReceiverPlugin extends Plugin {

    /** Pictures larger than this are refused, matching the library's own limit. */
    private static final long MAX_PICTURE_BYTES = 25L * 1024 * 1024;
    /** ZIP files may be bigger, as they are unpacked and checked entry by entry. */
    private static final long MAX_ZIP_BYTES = 512L * 1024 * 1024;
    /** Nobody shares more than this at once on purpose. */
    private static final int MAX_FILES = 200;

    private final Object lock = new Object();
    private final List<JSObject> pending = new ArrayList<>();
    private final ExecutorService worker = Executors.newSingleThreadExecutor();

    /** Called for the intent that started the app, and for every later one. */
    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (intent == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_SEND.equals(action) && !Intent.ACTION_SEND_MULTIPLE.equals(action)) return;
        // Opening the app again from the recent apps list replays the old share. Ignore that.
        if ((intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;

        final List<Uri> uris = streams(intent);
        if (uris.isEmpty()) return;
        final String batch = Long.toString(Math.abs(System.nanoTime()), 36);
        worker.execute(() -> receive(uris, batch));
    }

    @Override
    protected void handleOnDestroy() {
        worker.shutdown();
        super.handleOnDestroy();
    }

    /** Hands over what has arrived since the last call, so nothing is lost if the screen was not ready. */
    @PluginMethod
    public void takePending(PluginCall call) {
        JSArray batches = new JSArray();
        synchronized (lock) {
            for (JSObject batch : pending) batches.put(batch);
            pending.clear();
        }
        JSObject result = new JSObject();
        result.put("batches", batches);
        call.resolve(result);
    }

    private void receive(List<Uri> uris, String batch) {
        Context context = getContext();
        ContentResolver resolver = context.getContentResolver();
        File dir = new File(new File(context.getCacheDir(), "inbox"), batch);
        JSArray files = new JSArray();
        JSArray skipped = new JSArray();

        int index = 0;
        for (Uri uri : uris) {
            String name = displayName(resolver, uri);
            try {
                String type = resolver.getType(uri);
                long limit = type != null && type.toLowerCase().contains("zip") ? MAX_ZIP_BYTES : MAX_PICTURE_BYTES;
                File target = new File(dir, index + "." + extensionFor(type));
                copy(resolver, uri, target, limit);

                JSObject item = new JSObject();
                if (name != null) item.put("name", name);
                item.put("mime", type == null ? "" : type);
                item.put("uri", Uri.fromFile(target).toString());
                files.put(item);
                index++;
            } catch (TooLarge e) {
                skipped.put(problem(name, "Larger than " + (e.limit / (1024 * 1024)) + " MB"));
            } catch (SecurityException e) {
                skipped.put(problem(name, "Android didn’t let Sticker Kit read it"));
            } catch (Exception e) {
                skipped.put(problem(name, "Couldn’t read it"));
            }
        }

        JSObject entry = new JSObject();
        entry.put("dir", "inbox/" + batch);
        entry.put("files", files);
        entry.put("skipped", skipped);
        synchronized (lock) {
            pending.add(entry);
        }
        // The screen answers by asking for what is waiting.
        notifyListeners("shared", new JSObject());
    }

    private static JSObject problem(String name, String reason) {
        JSObject item = new JSObject();
        item.put("name", name == null ? "Shared file" : name);
        item.put("reason", reason);
        return item;
    }

    /** The shared files' addresses. Only content addresses are taken: anything else is not something the sender can grant. */
    @SuppressWarnings("deprecation")
    private static List<Uri> streams(Intent intent) {
        List<Uri> found = new ArrayList<>();
        if (Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction())) {
            ArrayList<Uri> many;
            if (Build.VERSION.SDK_INT >= 33) {
                many = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri.class);
            } else {
                many = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            }
            if (many != null) found.addAll(many);
        } else {
            Uri one;
            if (Build.VERSION.SDK_INT >= 33) {
                one = intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class);
            } else {
                one = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            }
            if (one != null) found.add(one);
        }
        ClipData clip = intent.getClipData();
        if (found.isEmpty() && clip != null) {
            for (int i = 0; i < clip.getItemCount(); i++) {
                Uri uri = clip.getItemAt(i).getUri();
                if (uri != null) found.add(uri);
            }
        }

        List<Uri> allowed = new ArrayList<>();
        for (Uri uri : found) {
            if (uri != null && "content".equals(uri.getScheme()) && allowed.size() < MAX_FILES) allowed.add(uri);
        }
        return allowed;
    }

    private static String displayName(ContentResolver resolver, Uri uri) {
        try (Cursor cursor = resolver.query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int column = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (column >= 0) return cursor.getString(column);
            }
        } catch (RuntimeException ignored) {
            // The sender may not offer a name. The web side then picks one.
        }
        return null;
    }

    /** Only used for the copy's own file name. The file's real type is read from its bytes later. */
    private static String extensionFor(String mime) {
        String extension = mime == null ? null : MimeTypeMap.getSingleton().getExtensionFromMimeType(mime);
        return extension == null || !extension.matches("[A-Za-z0-9]{1,8}") ? "bin" : extension;
    }

    private static void copy(ContentResolver resolver, Uri uri, File target, long limit) throws IOException {
        File parent = target.getParentFile();
        if (parent != null && !parent.isDirectory() && !parent.mkdirs()) {
            throw new IOException("No room to keep the file");
        }
        boolean done = false;
        try (InputStream in = resolver.openInputStream(uri); OutputStream out = new FileOutputStream(target)) {
            if (in == null) throw new IOException("The other app gave no file");
            byte[] buffer = new byte[64 * 1024];
            long total = 0;
            int read;
            while ((read = in.read(buffer)) != -1) {
                total += read;
                if (total > limit) throw new TooLarge(limit);
                out.write(buffer, 0, read);
            }
            done = true;
        } finally {
            if (!done) target.delete();
        }
    }

    private static class TooLarge extends IOException {
        final long limit;

        TooLarge(long limit) {
            super("Too large");
            this.limit = limit;
        }
    }
}
