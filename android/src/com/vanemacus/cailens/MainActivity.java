package com.vanemacus.cailens;

import android.app.Activity;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.ConsoleMessage;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.HashMap;
import java.util.Map;

/**
 * CaILens Android 外壳。
 *
 * 设计要点：
 * 1. 前端 dist 放在 assets/www，通过 https://cailens.local/ 这个「虚拟源」加载，
 *    而不是 file://。file:// 是不透明来源（opaque origin），IndexedDB / localStorage
 *    会被 WebView 直接拒绝，而 CaILens 的网页版数据层就是 Dexie(IndexedDB)。
 * 2. 该虚拟源由 shouldInterceptRequest 从 assets 读出，全程不出网。
 * 3. 浏览器版用 <a download> + Blob 导出文件，WebView 不支持，故注入一段 shim
 *    把 Blob 走 CailensHost 桥写成真实文件。
 * 4. 返回键先交给 HashRouter 的历史，再判定双击退出。
 */
public class MainActivity extends Activity {

    private static final String TAG = "CaILens";
    private static final String HOST = "cailens.local";
    private static final String ORIGIN = "https://" + HOST + "/";
    private static final String VERSION = "4.0.0";

    private static final int REQ_FILE_PICK = 4101;
    private static final int REQ_WRITE_STORAGE = 4102;

    private WebView web;
    private ValueCallback<Uri[]> fileCallback;
    private PendingSave pendingSave;
    private long lastBackAt = 0L;
    private boolean dark;

    private static final class PendingSave {
        final String name;
        final String mime;
        final byte[] data;

        PendingSave(String name, String mime, byte[] data) {
            this.name = name;
            this.mime = mime;
            this.data = data;
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        dark = getSharedPreferences("ui", MODE_PRIVATE).getBoolean("dark", false);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(bgColor());

        web = new WebView(this);
        web.setLayoutParams(new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        root.addView(web);
        setContentView(root);

        configureWebView();
        applyChrome(dark);
        web.loadUrl(ORIGIN);
    }

    private int bgColor() {
        return dark ? Color.parseColor("#1A1A1A") : Color.parseColor("#F2EEE3");
    }

    private void configureWebView() {
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        // 页面内容全部来自 APK 内的 assets，不需要文件系统 / content:// 直读
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true); // 仅用于 <input type=file> 选中的 content://
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setSupportMultipleWindows(false);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setGeolocationEnabled(false);
        s.setUserAgentString(s.getUserAgentString() + " CaILensAndroid/" + VERSION);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            s.setSafeBrowsingEnabled(false); // 无外部链接加载，关闭以免误报
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            s.setForceDark(WebSettings.FORCE_DARK_OFF); // 深色由应用自己控制
        }

        web.setBackgroundColor(bgColor());
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        try {
            int flags = getApplicationInfo().flags;
            WebView.setWebContentsDebuggingEnabled((flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0);
        } catch (Throwable ignored) {
        }

        web.addJavascriptInterface(new HostBridge(this), "CailensHost");
        web.setWebViewClient(new Client(this));
        web.setWebChromeClient(new Chrome(this));

        web.setDownloadListener(new AndroidDownloadListener(this));
    }

    // ── WebView 客户端 ───────────────────────────────────────────

    /** 静态嵌套是有意为之：d8 8.2.2 在「非静态内部类继承带嵌套类型的平台类」时会 NPE。 */
    private static final class Client extends WebViewClient {
        private final MainActivity host;

        Client(MainActivity host) {
            this.host = host;
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (uri != null && HOST.equals(uri.getHost())) {
                return host.serveFromAssets(uri);
            }
            return null;
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (uri != null && HOST.equals(uri.getHost())) return false;
            host.openExternal(uri);
            return true;
        }

        @Override
        public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
            super.onPageStarted(view, url, favicon);
            view.evaluateJavascript(SHIM, null);
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            super.onPageFinished(view, url);
            view.evaluateJavascript(SHIM, null);
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame()) {
                Log.e(TAG, "load error " + error.getErrorCode() + " " + error.getDescription());
                host.toast("界面加载失败：" + error.getDescription());
            }
        }
    }

    private static final class AndroidDownloadListener implements DownloadListener {
        private final MainActivity host;

        AndroidDownloadListener(MainActivity host) {
            this.host = host;
        }

        @Override
        public void onDownloadStart(String url, String userAgent, String contentDisposition,
                                    String mimeType, long contentLength) {
            host.handleDownload(url, mimeType);
        }
    }

    private WebResourceResponse serveFromAssets(Uri uri) {
        String path = uri.getPath();
        if (path == null || path.isEmpty() || "/".equals(path)) path = "/index.html";
        String assetPath = "www" + path;
        if (path.endsWith("/")) assetPath = assetPath + "index.html";

        InputStream in = null;
        try {
            in = getAssets().open(assetPath);
        } catch (IOException e) {
            // HashRouter 不需要 history 回退，但静态资源缺失时兜底到 index.html
            if (!hasExtension(path)) {
                try {
                    in = getAssets().open("www/index.html");
                    assetPath = "www/index.html";
                } catch (IOException ignored) {
                }
            }
            if (in == null) {
                Map<String, String> headers = new HashMap<>();
                headers.put("Cache-Control", "no-store");
                return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found",
                        headers, new ByteArrayInputStream(new byte[0]));
            }
        }

        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-cache");
        headers.put("Access-Control-Allow-Origin", "*");
        WebResourceResponse resp = new WebResourceResponse(mimeOf(assetPath), encodingOf(assetPath),
                200, "OK", headers, in);
        return resp;
    }

    private static boolean hasExtension(String path) {
        int slash = path.lastIndexOf('/');
        int dot = path.lastIndexOf('.');
        return dot > slash;
    }

    private static String mimeOf(String path) {
        String p = path.toLowerCase();
        if (p.endsWith(".html")) return "text/html";
        if (p.endsWith(".js") || p.endsWith(".mjs")) return "text/javascript";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".json")) return "application/json";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
        if (p.endsWith(".webp")) return "image/webp";
        if (p.endsWith(".ico")) return "image/x-icon";
        if (p.endsWith(".woff2")) return "font/woff2";
        if (p.endsWith(".woff")) return "font/woff";
        if (p.endsWith(".ttf")) return "font/ttf";
        if (p.endsWith(".otf")) return "font/otf";
        if (p.endsWith(".wasm")) return "application/wasm";
        if (p.endsWith(".txt") || p.endsWith(".md")) return "text/plain";
        return "application/octet-stream";
    }

    private static String encodingOf(String path) {
        String mime = mimeOf(path);
        if (mime.startsWith("text/") || mime.endsWith("json") || mime.endsWith("svg+xml")) return "utf-8";
        return null;
    }

    // ── 文件选择 / 权限 ─────────────────────────────────────────

    private static final class Chrome extends WebChromeClient {
        private final MainActivity host;

        Chrome(MainActivity host) {
            this.host = host;
        }

        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                        FileChooserParams params) {
            if (host.fileCallback != null) {
                host.fileCallback.onReceiveValue(null);
            }
            host.fileCallback = callback;

            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            String[] accept = params == null ? null : params.getAcceptTypes();
            String mime = "*/*";
            if (accept != null) {
                for (String a : accept) {
                    if (a != null && a.contains("/")) {
                        mime = a;
                        break;
                    }
                }
            }
            intent.setType(mime);
            if (params != null && params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
                intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            }
            try {
                host.startActivityForResult(Intent.createChooser(intent, "选择文件"), REQ_FILE_PICK);
            } catch (Throwable t) {
                host.fileCallback = null;
                host.toast("无法打开文件选择器");
                return false;
            }
            return true;
        }

        @Override
        public boolean onConsoleMessage(ConsoleMessage msg) {
            Log.d(TAG, msg.message() + " @" + msg.lineNumber());
            return true;
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE_PICK) {
            if (fileCallback == null) return;
            Uri[] result = null;
            if (resultCode == RESULT_OK && data != null) {
                if (data.getClipData() != null) {
                    int n = data.getClipData().getItemCount();
                    result = new Uri[n];
                    for (int i = 0; i < n; i++) {
                        result[i] = data.getClipData().getItemAt(i).getUri();
                    }
                } else if (data.getData() != null) {
                    result = new Uri[]{data.getData()};
                }
            }
            fileCallback.onReceiveValue(result);
            fileCallback = null;
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        if (requestCode == REQ_WRITE_STORAGE) {
            boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            if (granted && pendingSave != null) {
                PendingSave p = pendingSave;
                pendingSave = null;
                writeLegacyDownload(p);
            } else {
                pendingSave = null;
                toast("没有存储权限，导出已取消");
            }
            return;
        }
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
    }

    // ── 导出落盘 ───────────────────────────────────────────────

    private void saveBytes(final String name, final String mime, final byte[] data) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                ContentValues cv = new ContentValues();
                cv.put(MediaStore.MediaColumns.DISPLAY_NAME, sanitize(name));
                cv.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                cv.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/CaILens");
                Uri item = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                if (item == null) throw new IOException("MediaStore 拒绝写入");
                OutputStream os = getContentResolver().openOutputStream(item);
                if (os == null) throw new IOException("无法打开输出流");
                os.write(data);
                os.close();
                toast("已保存到 下载/CaILens/" + sanitize(name));
            } catch (Throwable t) {
                Log.e(TAG, "save failed", t);
                toast("导出失败：" + t.getMessage());
            }
            return;
        }

        // Android 8/9：需要运行时写权限
        if (checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE)
                != PackageManager.PERMISSION_GRANTED) {
            pendingSave = new PendingSave(name, mime, data);
            requestPermissions(new String[]{android.Manifest.permission.WRITE_EXTERNAL_STORAGE},
                    REQ_WRITE_STORAGE);
            return;
        }
        writeLegacyDownload(new PendingSave(name, mime, data));
    }

    private void writeLegacyDownload(PendingSave p) {
        try {
            File dir = new File(Environment.getExternalStoragePublicDirectory(
                    Environment.DIRECTORY_DOWNLOADS), "CaILens");
            if (!dir.exists() && !dir.mkdirs()) throw new IOException("无法创建目录");
            File out = new File(dir, sanitize(p.name));
            FileOutputStream fos = new FileOutputStream(out);
            fos.write(p.data);
            fos.close();
            toast("已保存到 " + out.getAbsolutePath());
        } catch (Throwable t) {
            Log.e(TAG, "legacy save failed", t);
            toast("导出失败：" + t.getMessage());
        }
    }

    private static String sanitize(String name) {
        if (name == null || name.trim().isEmpty()) return "cailens-export";
        String n = name.replace('/', '_').replace('\\', '_').replace(':', '_').trim();
        return n.length() > 120 ? n.substring(0, 120) : n;
    }

    // ── JS 桥 ──────────────────────────────────────────────────

    private static final class HostBridge {
        private final MainActivity host;

        HostBridge(MainActivity host) {
            this.host = host;
        }

        @JavascriptInterface
        public String version() {
            return VERSION;
        }

        @JavascriptInterface
        public boolean isAndroidHost() {
            return true;
        }

        @JavascriptInterface
        public void toast(final String message) {
            host.toast(String.valueOf(message));
        }

        @JavascriptInterface
        public void setDarkMode(final boolean value) {
            host.setDarkMode(value);
        }

        /** shim 把浏览器式 Blob 下载转成 base64 传进来。 */
        @JavascriptInterface
        public String saveBase64(String name, String mime, String base64) {
            try {
                byte[] data = Base64.decode(base64, Base64.DEFAULT);
                host.saveBytes(name, mime == null ? "application/octet-stream" : mime, data);
                return sanitize(name);
            } catch (Throwable t) {
                Log.e(TAG, "saveBase64 failed", t);
                return null;
            }
        }

        @JavascriptInterface
        public void saveText(String name, String mime, String text) {
            try {
                String m = (mime == null || mime.isEmpty()) ? "text/plain" : mime;
                host.saveBytes(name, m, text.getBytes("UTF-8"));
            } catch (Throwable t) {
                Log.e(TAG, "saveText failed", t);
            }
        }
    }

    // ── 注入脚本 ───────────────────────────────────────────────

    private static final String SHIM =
            "(function(){" +
            "  var H = window.CailensHost;" +
            "  if (!H || window.__cailensShim) return;" +
            "  window.__cailensShim = 1;" +
            "  var click = HTMLAnchorElement.prototype.click;" +
            "  HTMLAnchorElement.prototype.click = function(){" +
            "    try {" +
            "      var href = this.href || '';" +
            "      var dl = this.getAttribute('download');" +
            "      if (dl && href.indexOf('blob:') === 0) {" +
            "        var self = this;" +
            "        fetch(href).then(function(r){ return r.blob(); }).then(function(b){" +
            "          var fr = new FileReader();" +
            "          fr.onload = function(){" +
            "            var s = String(fr.result);" +
            "            var i = s.indexOf(',');" +
            "            if (i > 0) H.saveBase64(dl, b.type || 'application/octet-stream', s.slice(i + 1));" +
            "          };" +
            "          fr.readAsDataURL(b);" +
            "        }).catch(function(e){ H.toast('导出失败: ' + e); });" +
            "        return;" +
            "      }" +
            "    } catch (e) {}" +
            "    return click.apply(this, arguments);" +
            "  };" +
            "  function sync(){" +
            "    try { H.setDarkMode(document.documentElement.classList.contains('dark')); } catch (e) {}" +
            "  }" +
            "  sync();" +
            "  new MutationObserver(sync).observe(document.documentElement, {attributes:true, attributeFilter:['class']});" +
            "  document.documentElement.classList.add('android-host');" +
            "})();";

    // ── 系统栏 / 生命周期 / 返回键 ─────────────────────────────

    private void applyChrome(boolean isDark) {
        getWindow().setStatusBarColor(isDark ? Color.parseColor("#1A1A1A") : Color.parseColor("#F2EEE3"));
        getWindow().setNavigationBarColor(isDark ? Color.parseColor("#1A1A1A") : Color.parseColor("#F2EEE3"));
        View decor = getWindow().getDecorView();
        int flags = decor.getSystemUiVisibility();
        if (isDark) {
            flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            flags &= ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        } else {
            flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            }
        }
        decor.setSystemUiVisibility(flags);
    }

    private void handleDownload(String url, String mimeType) {
        if (url == null) return;
        if (url.startsWith("blob:")) {
            // Blob 只有页面自己能读，由注入的 shim 走 CailensHost 桥落盘
            return;
        }
        if (url.startsWith("data:")) {
            int comma = url.indexOf(',');
            if (comma > 0) {
                try {
                    byte[] data = Base64.decode(url.substring(comma + 1), Base64.DEFAULT);
                    saveBytes("cailens-export",
                            mimeType == null ? "application/octet-stream" : mimeType, data);
                } catch (Throwable t) {
                    toast("导出失败：" + t.getMessage());
                }
            }
            return;
        }
        openExternal(Uri.parse(url));
    }

    private void setDarkMode(final boolean value) {
        if (value == dark) return;
        dark = value;
        getSharedPreferences("ui", MODE_PRIVATE).edit().putBoolean("dark", value).apply();
        runOnUiThread(new ThemeRunnable(this, value));
    }

    /** d8 8.2.2 处理匿名内部类会 NPE，这里一律用静态嵌套类承载 Runnable。 */
    private static final class ThemeRunnable implements Runnable {
        private final MainActivity host;
        private final boolean value;

        ThemeRunnable(MainActivity host, boolean value) {
            this.host = host;
            this.value = value;
        }

        @Override
        public void run() {
            host.applyChrome(value);
            if (host.web != null) host.web.setBackgroundColor(host.bgColor());
        }
    }

    private void openExternal(Uri uri) {
        if (uri == null) return;
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, uri);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (Throwable t) {
            toast("没有可以打开该链接的应用");
        }
    }

    private void toast(final String msg) {
        runOnUiThread(() -> Toast.makeText(MainActivity.this, msg, Toast.LENGTH_SHORT).show());
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) {
            web.goBack();
            return;
        }
        long now = System.currentTimeMillis();
        if (now - lastBackAt < 2000) {
            super.onBackPressed();
        } else {
            lastBackAt = now;
            toast("再按一次退出");
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
    }

    @Override
    protected void onPause() {
        if (web != null) web.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            web.loadUrl("about:blank");
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
