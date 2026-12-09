package io.github.heyitsdean.stickerkit;

import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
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
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Downloads a newer Sticker Kit from this project's GitHub releases and hands it to Android's installer.
 *
 * Android only installs a package over an existing one when both are signed with the same key, so
 * a file from anywhere else cannot replace this app. The checks here are for a clear message
 * before that point, not a replacement for it.
 */
@CapacitorPlugin(name = "AppUpdate")
public class AppUpdatePlugin extends Plugin {

    private static final String PROJECT = "https://github.com/HeyItsDean/sticker-kit/";
    private static final int MAX_REDIRECTS = 5;

    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private volatile boolean cancelled;

    @Override
    protected void handleOnDestroy() {
        cancelled = true;
        worker.shutdown();
        super.handleOnDestroy();
    }

    /** Whether Android lets this app start installs. If not, the person has to switch that on in Settings. */
    @PluginMethod
    public void canInstall(PluginCall call) {
        JSObject result = new JSObject();
        result.put("allowed", getContext().getPackageManager().canRequestPackageInstalls());
        call.resolve(result);
    }

    @PluginMethod
    public void openInstallSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(intent);
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("This phone has no screen for that setting. Look for “Install unknown apps” in Settings.");
        }
    }

    /** Opens one of this project's pages in the browser. */
    @PluginMethod
    public void openUrl(PluginCall call) {
        String url = call.getString("url");
        if (url == null || !url.startsWith(PROJECT)) {
            call.reject("Only Sticker Kit’s own pages can be opened from here");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(intent);
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("No browser is installed");
        }
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        cancelled = true;
        call.resolve();
    }

    /** Downloads a release file into the app's cache and checks it. Progress arrives as "progress" events. */
    @PluginMethod
    public void download(PluginCall call) {
        final String url = call.getString("url");
        final String sha256 = call.getString("sha256");
        if (url == null || !url.startsWith(PROJECT + "releases/download/")) {
            call.reject("That is not a Sticker Kit release file");
            return;
        }
        cancelled = false;
        worker.execute(() -> {
            try {
                File file = fetch(url, sha256);
                verify(file);
                JSObject result = new JSObject();
                result.put("path", file.getAbsolutePath());
                call.resolve(result);
            } catch (Failure e) {
                call.reject(e.getMessage(), e.code);
            } catch (Exception e) {
                call.reject("The download failed: " + e.getMessage(), "DOWNLOAD");
            }
        });
    }

    /** Starts Android's installer for a file this plugin downloaded. */
    @PluginMethod
    public void install(PluginCall call) {
        String path = call.getString("path");
        Context context = getContext();
        try {
            File updates = new File(context.getCacheDir(), "updates").getCanonicalFile();
            File file = path == null ? null : new File(path).getCanonicalFile();
            if (file == null || !file.getPath().startsWith(updates.getPath() + File.separator) || !file.isFile()) {
                call.reject("That file was not downloaded by Sticker Kit");
                return;
            }
            Uri uri = FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", file);
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("This phone has no installer to open the file");
        } catch (IOException | RuntimeException e) {
            call.reject("Couldn’t start the installer: " + e.getMessage());
        }
    }

    // Downloading

    private File fetch(String start, String expectedSha256) throws Exception {
        File dir = new File(getContext().getCacheDir(), "updates");
        clear(dir);
        if (!dir.isDirectory() && !dir.mkdirs()) throw new Failure("There is no room to keep the download", "DOWNLOAD");
        File target = new File(dir, "sticker-kit.apk");

        HttpURLConnection connection = open(start);
        boolean done = false;
        try (InputStream in = connection.getInputStream(); OutputStream out = new FileOutputStream(target)) {
            long total = connection.getContentLengthLong();
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] buffer = new byte[64 * 1024];
            long received = 0;
            long lastReport = 0;
            int read;
            while ((read = in.read(buffer)) != -1) {
                if (cancelled) throw new Failure("Cancelled", "CANCELLED");
                out.write(buffer, 0, read);
                digest.update(buffer, 0, read);
                received += read;
                long now = System.currentTimeMillis();
                if (now - lastReport > 150) {
                    lastReport = now;
                    progress(received, total);
                }
            }
            progress(received, total);

            if (expectedSha256 != null && !expectedSha256.isEmpty()) {
                if (!hex(digest.digest()).equals(expectedSha256.toLowerCase(Locale.ROOT))) {
                    throw new Failure("The download doesn’t match what GitHub published. Try again.", "CHECKSUM");
                }
            }
            done = true;
        } finally {
            connection.disconnect();
            if (!done) target.delete();
        }
        return target;
    }

    /** Follows GitHub's redirect to wherever it keeps release files, and nowhere else. */
    private HttpURLConnection open(String start) throws IOException {
        String address = start;
        for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
            URL url = new URL(address);
            if (!"https".equals(url.getProtocol()) || !trusted(url.getHost())) {
                throw new Failure("The download pointed somewhere unexpected", "DOWNLOAD");
            }
            HttpURLConnection connection = (HttpURLConnection) url.openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(15_000);
            connection.setReadTimeout(30_000);
            connection.setRequestProperty("User-Agent", "StickerKit-Updater");
            connection.setRequestProperty("Accept", "application/octet-stream");
            int code = connection.getResponseCode();
            if (code >= 300 && code < 400) {
                String next = connection.getHeaderField("Location");
                connection.disconnect();
                if (next == null) throw new Failure("GitHub sent an empty redirect", "DOWNLOAD");
                address = new URL(url, next).toString();
                continue;
            }
            if (code != 200) {
                connection.disconnect();
                throw new Failure("GitHub answered " + code, "DOWNLOAD");
            }
            return connection;
        }
        throw new Failure("GitHub redirected too many times", "DOWNLOAD");
    }

    private static boolean trusted(String host) {
        return host.equals("github.com") || host.endsWith(".github.com") || host.endsWith(".githubusercontent.com");
    }

    private void progress(long received, long total) {
        JSObject data = new JSObject();
        data.put("received", received);
        data.put("total", total);
        notifyListeners("progress", data);
    }

    private static void clear(File dir) {
        File[] old = dir.listFiles();
        if (old == null) return;
        for (File file : old) file.delete();
    }

    private static String hex(byte[] bytes) {
        StringBuilder text = new StringBuilder();
        for (byte b : bytes) text.append(String.format(Locale.ROOT, "%02x", b));
        return text.toString();
    }

    // Checking

    /** Stops early, with a plain explanation, for the cases where Android would refuse the install. */
    @SuppressWarnings("deprecation")
    private void verify(File file) throws Failure {
        Context context = getContext();
        PackageManager manager = context.getPackageManager();
        int flags = Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;

        PackageInfo downloaded = manager.getPackageArchiveInfo(file.getAbsolutePath(), flags);
        if (downloaded == null) throw new Failure("The downloaded file isn’t an app Android can read", "INVALID");
        if (!context.getPackageName().equals(downloaded.packageName)) {
            throw new Failure("The downloaded file is for a different app", "INVALID");
        }

        PackageInfo current;
        try {
            current = manager.getPackageInfo(context.getPackageName(), flags);
        } catch (PackageManager.NameNotFoundException e) {
            throw new Failure("Couldn’t read the installed version", "INVALID");
        }

        long newer = Build.VERSION.SDK_INT >= 28 ? downloaded.getLongVersionCode() : downloaded.versionCode;
        long installed = Build.VERSION.SDK_INT >= 28 ? current.getLongVersionCode() : current.versionCode;
        if (newer <= installed) {
            throw new Failure("Android won’t put an older build over a newer one", "NOT_NEWER");
        }

        Signature[] theirs = signers(downloaded);
        Signature[] ours = signers(current);
        boolean unknown = theirs == null || ours == null || theirs.length == 0 || ours.length == 0;
        if (!unknown && !new HashSet<>(Arrays.asList(theirs)).equals(new HashSet<>(Arrays.asList(ours)))) {
            throw new Failure(
                "This copy of Sticker Kit was signed with a different key, so Android won’t update it in place. "
                    + "To switch: back up your library, uninstall this app, install the new one, then restore the backup.",
                "SIGNATURE"
            );
        }
    }

    @SuppressWarnings("deprecation")
    private static Signature[] signers(PackageInfo info) {
        if (Build.VERSION.SDK_INT >= 28) {
            SigningInfo signing = info.signingInfo;
            return signing == null ? null : signing.getApkContentsSigners();
        }
        return info.signatures;
    }

    /** A failure with a message fit for the screen and a code the screen can act on. */
    private static class Failure extends IOException {
        final String code;

        Failure(String message, String code) {
            super(message);
            this.code = code;
        }
    }
}
