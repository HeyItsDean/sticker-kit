package io.github.heyitsdean.stickerkit;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.UriMatcher;
import android.content.res.AssetFileDescriptor;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.text.TextUtils;
import java.io.File;
import java.io.FileNotFoundException;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Hands sticker packs to WhatsApp, following WhatsApp's sticker contract
 * (https://github.com/WhatsApp/stickers). The packs are folders under files/whatsapp, written by
 * {@link WhatsAppPlugin}: a pack.json describing the pack, and its images.
 */
public class StickerContentProvider extends ContentProvider {

    static final String ROOT = "whatsapp";
    static final String MANIFEST = "pack.json";

    private static final String METADATA = "metadata";
    private static final String STICKERS = "stickers";
    private static final String STICKERS_ASSET = "stickers_asset";

    private static final int METADATA_CODE = 1;
    private static final int METADATA_CODE_FOR_SINGLE_PACK = 2;
    private static final int STICKERS_CODE = 3;
    private static final int STICKERS_ASSET_CODE = 4;

    private final UriMatcher matcher = new UriMatcher(UriMatcher.NO_MATCH);

    static String authority(android.content.Context context) {
        return context.getPackageName() + ".stickercontentprovider";
    }

    static File packsDir(android.content.Context context) {
        return new File(context.getFilesDir(), ROOT);
    }

    /** Pack and file names come from outside this process, so only plain names are accepted. */
    static boolean safeName(String name) {
        return name != null && name.matches("[A-Za-z0-9_.\\-]{1,100}") && !name.startsWith(".");
    }

    @Override
    public boolean onCreate() {
        String authority = authority(getContext());
        matcher.addURI(authority, METADATA, METADATA_CODE);
        matcher.addURI(authority, METADATA + "/*", METADATA_CODE_FOR_SINGLE_PACK);
        matcher.addURI(authority, STICKERS + "/*", STICKERS_CODE);
        matcher.addURI(authority, STICKERS_ASSET + "/*/*", STICKERS_ASSET_CODE);
        return true;
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        switch (matcher.match(uri)) {
            case METADATA_CODE:
                return metadata(null);
            case METADATA_CODE_FOR_SINGLE_PACK:
                return metadata(uri.getLastPathSegment());
            case STICKERS_CODE:
                return stickers(uri.getLastPathSegment());
            default:
                throw new IllegalArgumentException("Unknown URI: " + uri);
        }
    }

    @Override
    public AssetFileDescriptor openAssetFile(Uri uri, String mode) throws FileNotFoundException {
        if (matcher.match(uri) != STICKERS_ASSET_CODE) {
            throw new IllegalArgumentException("Unknown URI: " + uri);
        }
        List<String> segments = uri.getPathSegments();
        String identifier = segments.get(segments.size() - 2);
        String fileName = segments.get(segments.size() - 1);
        if (!safeName(identifier) || !safeName(fileName)) {
            throw new FileNotFoundException("Not a sticker file");
        }
        File file = new File(new File(packsDir(getContext()), identifier), fileName);
        if (!file.isFile()) {
            throw new FileNotFoundException("No such sticker file");
        }
        return new AssetFileDescriptor(ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY), 0, AssetFileDescriptor.UNKNOWN_LENGTH);
    }

    private List<JSONObject> packs(String only) {
        List<JSONObject> packs = new ArrayList<>();
        File[] folders = packsDir(getContext()).listFiles();
        if (folders == null) {
            return packs;
        }
        for (File folder : folders) {
            if (!folder.isDirectory() || !safeName(folder.getName())) {
                continue;
            }
            if (only != null && !only.equals(folder.getName())) {
                continue;
            }
            try {
                packs.add(WhatsAppPlugin.readManifest(new File(folder, MANIFEST)));
            } catch (Exception ignored) {
                // A pack that is half written or damaged is left out rather than breaking the others.
            }
        }
        return packs;
    }

    private Cursor metadata(String only) {
        MatrixCursor cursor = new MatrixCursor(new String[] {
            "sticker_pack_identifier",
            "sticker_pack_name",
            "sticker_pack_publisher",
            "sticker_pack_icon",
            "android_play_store_link",
            "ios_app_download_link",
            "sticker_pack_publisher_email",
            "sticker_pack_publisher_website",
            "sticker_pack_privacy_policy_website",
            "sticker_pack_license_agreement_website",
            "image_data_version",
            "whatsapp_will_not_cache_stickers",
            "animated_sticker_pack",
        });
        for (JSONObject pack : packs(only)) {
            cursor.addRow(new Object[] {
                pack.optString("identifier"),
                pack.optString("name"),
                pack.optString("publisher"),
                pack.optString("tray"),
                "",
                "",
                "",
                "",
                "",
                "",
                pack.optString("version", "1"),
                0,
                0,
            });
        }
        cursor.setNotificationUri(getContext().getContentResolver(), Uri.parse("content://" + authority(getContext()) + "/" + METADATA));
        return cursor;
    }

    private Cursor stickers(String identifier) {
        MatrixCursor cursor = new MatrixCursor(new String[] {"sticker_file_name", "sticker_emoji", "sticker_accessibility_text"});
        for (JSONObject pack : packs(identifier)) {
            JSONArray stickers = pack.optJSONArray("stickers");
            if (stickers == null) {
                continue;
            }
            for (int i = 0; i < stickers.length(); i++) {
                JSONObject sticker = stickers.optJSONObject(i);
                if (sticker == null) {
                    continue;
                }
                JSONArray emojis = sticker.optJSONArray("emojis");
                List<String> list = new ArrayList<>();
                for (int e = 0; emojis != null && e < emojis.length(); e++) {
                    list.add(emojis.optString(e));
                }
                cursor.addRow(new Object[] {sticker.optString("file"), TextUtils.join(",", list), sticker.optString("alt", "")});
            }
        }
        cursor.setNotificationUri(getContext().getContentResolver(), Uri.parse("content://" + authority(getContext()) + "/" + STICKERS + "/" + identifier));
        return cursor;
    }

    @Override
    public String getType(Uri uri) {
        String authority = authority(getContext());
        switch (matcher.match(uri)) {
            case METADATA_CODE:
                return "vnd.android.cursor.dir/vnd." + authority + "." + METADATA;
            case METADATA_CODE_FOR_SINGLE_PACK:
                return "vnd.android.cursor.item/vnd." + authority + "." + METADATA;
            case STICKERS_CODE:
                return "vnd.android.cursor.dir/vnd." + authority + "." + STICKERS;
            case STICKERS_ASSET_CODE:
                return "image/webp";
            default:
                throw new IllegalArgumentException("Unknown URI: " + uri);
        }
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        throw new UnsupportedOperationException("Not supported");
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException("Not supported");
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException("Not supported");
    }
}
