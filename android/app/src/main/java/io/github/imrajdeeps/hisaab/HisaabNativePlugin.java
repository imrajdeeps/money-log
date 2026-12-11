package io.github.imrajdeeps.hisaab;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.DocumentsContract;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import androidx.core.content.IntentCompat;
import androidx.core.content.pm.ShortcutInfoCompat;
import androidx.core.content.pm.ShortcutManagerCompat;
import androidx.core.graphics.drawable.IconCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Hisaab's own native plugin (2.5.3, Android A1): saving a file (Save to, and the share sheet), what other apps share into Hisaab, and the
 * long-press shortcuts. The page's side is src/data/nativeBridge.ts. No permission is needed for any of it.
 *
 * What arrives (a share, a shortcut) is kept here until the page takes it: the app may still be starting, or already open. Taking it
 * clears it, so it is handed over once.
 */
@CapacitorPlugin(name = "HisaabNative")
public class HisaabNativePlugin extends Plugin {

    static final String EXTRA_OPEN = "io.github.imrajdeeps.hisaab.OPEN";
    private static final Set<String> OPENS = new HashSet<>(Arrays.asList("add", "income", "month"));
    private static final int MAX_TEXT = 10_000; // the page keeps at most 2,000 characters; this only stops a huge one crossing over
    private static final long MAX_IMAGE_BYTES = 20L * 1024 * 1024;
    private static final int MAX_LABEL = 25; // Android's limit for a shortcut's long label
    private static final Pattern SAFE_NAME = Pattern.compile("[A-Za-z0-9._-]{1,120}");
    private static final long CHOSEN_WAIT_MS = 600; // Android's word on the app picked in the share sheet may come just after the sheet closes

    private static final Object LOCK = new Object();
    private static JSObject pending; // guarded by LOCK
    private static HisaabNativePlugin current; // guarded by LOCK: the loaded plugin, told when something arrives
    private static final ExecutorService COPIER = Executors.newSingleThreadExecutor();

    // The backup's text while Android's Save to screen is open. Not kept in the call: Capacitor copies an open call's data into the
    // screen's saved state, which Android limits to about 1 MB, so a large backup would stop the app as the screen opens.
    private String documentText;

    @Override
    public void load() {
        synchronized (LOCK) {
            current = this;
        }
    }

    @Override
    protected void handleOnDestroy() {
        synchronized (LOCK) {
            if (current == this) current = null;
        }
    }

    // ---- What arrives from outside (MainActivity hands every launch and new intent here) ----

    static void receive(Context context, Intent intent) {
        if (intent == null || (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return; // reopened from Recents: already handed over
        String open = intent.getStringExtra(EXTRA_OPEN);
        if (open != null && OPENS.contains(open)) {
            offer(one("open", open));
            return;
        }
        if (!Intent.ACTION_SEND.equals(intent.getAction())) return;
        String type = intent.getType() == null ? "" : intent.getType();
        if (type.startsWith("image/")) {
            Uri uri = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri.class);
            if (uri != null) copyImage(context.getApplicationContext(), uri);
            return;
        }
        CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        if (text == null) return;
        String t = text.toString().trim();
        if (t.isEmpty()) return;
        offer(one("text", t.length() > MAX_TEXT ? t.substring(0, MAX_TEXT) : t));
    }

    /** The shared picture is copied at once: Android's permission to read it ends with the sharing app's task. */
    private static void copyImage(Context context, Uri uri) {
        // Only another app's content: never a file path, and never this app's own files handed back to it.
        if (!ContentResolver.SCHEME_CONTENT.equals(uri.getScheme()) || (context.getPackageName() + ".fileprovider").equals(uri.getAuthority())) {
            offer(one("error", "unreadable"));
            return;
        }
        COPIER.execute(() -> {
            File dir = new File(context.getCacheDir(), "incoming");
            emptyDir(dir);
            if (!dir.isDirectory() && !dir.mkdirs()) {
                offer(one("error", "unreadable"));
                return;
            }
            File file = new File(dir, "shared-" + System.currentTimeMillis());
            String failed = copyAtMost(context.getContentResolver(), uri, file);
            if (failed != null) {
                if (file.exists() && !file.delete()) file.deleteOnExit();
                offer(one("error", failed));
            } else offer(one("image", file.getAbsolutePath()));
        });
    }

    /** null when copied; otherwise why not. */
    private static String copyAtMost(ContentResolver resolver, Uri uri, File to) {
        try (InputStream in = resolver.openInputStream(uri); OutputStream out = new FileOutputStream(to)) {
            if (in == null) return "unreadable";
            byte[] buf = new byte[64 * 1024];
            long total = 0;
            for (int n = in.read(buf); n != -1; n = in.read(buf)) {
                total += n;
                if (total > MAX_IMAGE_BYTES) return "too-large";
                out.write(buf, 0, n);
            }
            return total == 0 ? "unreadable" : null;
        } catch (IOException | SecurityException e) {
            return "unreadable";
        }
    }

    private static void emptyDir(File dir) {
        File[] old = dir.listFiles();
        if (old == null) return;
        for (File f : old) if (!f.delete()) f.deleteOnExit();
    }

    private static JSObject one(String key, String value) {
        JSObject o = new JSObject();
        o.put(key, value);
        return o;
    }

    private static void offer(JSObject what) {
        HisaabNativePlugin plugin;
        synchronized (LOCK) {
            pending = what; // a newer share takes the place of one not yet taken
            plugin = current;
        }
        if (plugin != null) plugin.notifyListeners("incoming", new JSObject());
    }

    /** The page has read the shared picture: its copy is not kept. */
    @PluginMethod
    public void forgetPicture(PluginCall call) {
        File dir = new File(getContext().getCacheDir(), "incoming");
        COPIER.execute(() -> emptyDir(dir)); // after any copy still running, never in the middle of one
        call.resolve();
    }

    @PluginMethod
    public void takeIncoming(PluginCall call) {
        JSObject what;
        synchronized (LOCK) {
            what = pending;
            pending = null;
        }
        JSObject res = new JSObject();
        if (what != null) res.put("incoming", what);
        call.resolve(res);
    }

    // ---- Saving a file ----

    /** A backup: Android's Save to screen, where the person picks the folder, then the text is written there. */
    @PluginMethod
    public void saveDocument(PluginCall call) {
        String name = call.getString("name");
        String mime = call.getString("mime");
        if (name == null || mime == null || call.getString("text") == null || !SAFE_NAME.matcher(name).matches()) {
            call.reject("A file name, type and text are needed.");
            return;
        }
        documentText = call.getString("text");
        call.getData().remove("text");
        Intent pick = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(mime).putExtra(Intent.EXTRA_TITLE, name);
        startActivityForResult(call, pick, "documentPicked");
    }

    @ActivityCallback
    private void documentPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        String text = documentText;
        documentText = null;
        Uri uri = result.getData() == null ? null : result.getData().getData();
        if (result.getResultCode() != Activity.RESULT_OK || uri == null || text == null) { // text is gone if Android ended the app meanwhile
            if (text == null && uri != null) removeDocument(uri);
            call.resolve(answer("saved", false));
            return;
        }
        execute(() -> {
            try (OutputStream out = getContext().getContentResolver().openOutputStream(uri, "w")) {
                if (out == null) throw new IOException("No file to write to.");
                out.write(text.getBytes(StandardCharsets.UTF_8));
                call.resolve(answer("saved", true));
            } catch (IOException | SecurityException e) {
                removeDocument(uri); // the Save to screen already made the file: an empty one must not look like a backup
                call.reject("The file could not be written.", e);
            }
        });
    }

    private void removeDocument(Uri uri) {
        try {
            DocumentsContract.deleteDocument(getContext().getContentResolver(), uri);
        } catch (Exception ignored) {
            // the folder's app may not allow it; nothing more to do
        }
    }

    /** A calendar file: written to the app's cache, then offered in the share sheet, read-only to the app picked there. */
    @PluginMethod
    public void shareFile(PluginCall call) {
        String name = call.getString("name");
        String mime = call.getString("mime");
        String text = call.getString("text");
        if (name == null || mime == null || text == null || !SAFE_NAME.matcher(name).matches()) {
            call.reject("A file name, type and text are needed.");
            return;
        }
        Context ctx = getContext();
        File dir = new File(ctx.getCacheDir(), "shared"); // the one cache folder file_paths.xml opens to other apps
        emptyDir(dir);
        File file = new File(dir, name);
        try {
            if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("No folder for the file.");
            try (OutputStream out = new FileOutputStream(file)) {
                out.write(text.getBytes(StandardCharsets.UTF_8));
            }
        } catch (IOException e) {
            call.reject("The file could not be written.", e);
            return;
        }
        call.getData().remove("text"); // written: not kept in the open call (see documentText)
        Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", file);
        Intent send = new Intent(Intent.ACTION_SEND).setType(mime).putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        send.setClipData(ClipData.newRawUri(name, uri)); // carries the read permission through the share sheet to the app picked
        ShareChosen.reset();
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0); // mutable: Android adds the app picked
        PendingIntent chosen = PendingIntent.getBroadcast(ctx, 0, new Intent(ctx, ShareChosen.class), flags);
        Intent sheet = Intent.createChooser(send, call.getString("title", name), chosen.getIntentSender());
        startActivityForResult(call, sheet, "sheetClosed");
    }

    @ActivityCallback
    private void sheetClosed(PluginCall call, ActivityResult result) {
        if (call == null) return;
        new Handler(Looper.getMainLooper()).postDelayed(() -> call.resolve(answer("shared", ShareChosen.wasChosen())), CHOSEN_WAIT_MS);
    }

    private static JSObject answer(String key, boolean value) {
        JSObject o = new JSObject();
        o.put(key, value);
        return o;
    }

    // ---- Reminders (2.5.6): Android's notification settings for Hisaab, where a refused permission is given back ----

    @PluginMethod
    public void openNotificationSettings(PluginCall call) {
        Context ctx = getContext();
        Intent intent;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, ctx.getPackageName());
        } else {
            intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", ctx.getPackageName(), null));
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            ctx.startActivity(intent);
            call.resolve();
        } catch (android.content.ActivityNotFoundException e) {
            call.reject("No settings screen.");
        }
    }

    // ---- Long-press shortcuts, in the app's language (the page sets the words) ----

    @PluginMethod
    public void setShortcuts(PluginCall call) {
        JSArray items = call.getArray("items");
        if (items == null) {
            call.reject("No shortcuts given.");
            return;
        }
        Context ctx = getContext();
        List<ShortcutInfoCompat> list = new ArrayList<>();
        try {
            for (int i = 0; i < items.length(); i++) {
                JSONObject item = items.getJSONObject(i);
                String id = item.optString("id");
                String label = item.optString("label").trim();
                if (!OPENS.contains(id) || label.isEmpty()) continue;
                if (label.length() > MAX_LABEL) label = label.substring(0, MAX_LABEL);
                Intent open = new Intent(ctx, MainActivity.class).setAction(Intent.ACTION_VIEW).putExtra(EXTRA_OPEN, id);
                list.add(new ShortcutInfoCompat.Builder(ctx, id).setShortLabel(label).setLongLabel(label).setIcon(IconCompat.createWithResource(ctx, iconOf(id))).setIntent(open).build());
            }
        } catch (JSONException e) {
            call.reject("The shortcuts could not be read.", e);
            return;
        }
        ShortcutManagerCompat.setDynamicShortcuts(ctx, list);
        call.resolve();
    }

    private static int iconOf(String id) {
        if ("income".equals(id)) return R.drawable.ic_shortcut_income;
        if ("month".equals(id)) return R.drawable.ic_shortcut_month;
        return R.drawable.ic_shortcut_add;
    }
}
