package io.github.yoav2242spec.tripsmap;

import android.app.Activity;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import java.io.OutputStream;

/** The trip map's own window: shows the published app, which keeps itself available offline. */
public class Main extends Activity {
  private static final String HOME = "https://yoav2242-spec.github.io/trips-map/";
  private WebView web;
  private ValueCallback<Uri[]> picking;
  private GeolocationPermissions.Callback locating;
  private String locatingOrigin;

  @Override protected void onCreate(Bundle state) {
    super.onCreate(state);
    web = new WebView(this);
    web.setFitsSystemWindows(true);
    setContentView(web);
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setDatabaseEnabled(true);
    s.setGeolocationEnabled(true);
    s.setAllowFileAccess(false);
    s.setUserAgentString(s.getUserAgentString() + " TripsApp");
    web.addJavascriptInterface(new Saver(), "TripsAndroid");
    web.setWebViewClient(new WebViewClient() {
      public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
        String url = r.getUrl().toString();
        if (url.startsWith(HOME)) return false;
        open(url); // Amap, Google Maps and sources open outside the app
        return true;
      }
      @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
        if (r.isForMainFrame()) v.loadData("<meta name=viewport content='width=device-width'><p dir=rtl style='font:20px sans-serif;padding:32px'>בפתיחה הראשונה צריך אינטרנט. התחברו, ואז <a href='" + HOME + "'>נסו שוב</a>.</p>", "text/html; charset=utf-8", "utf-8");
      }
    });
    web.setWebChromeClient(new WebChromeClient() {
      @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
        if (picking != null) picking.onReceiveValue(null);
        picking = cb;
        Intent i = p.createIntent();
        i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
        try { startActivityForResult(i, 1); } catch (Exception e) { picking = null; return false; }
        return true;
      }
      @Override public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback cb) {
        if (!HOME.startsWith(origin.replaceAll("/$", "") + "/")) { cb.invoke(origin, false, false); return; }
        if (checkSelfPermission("android.permission.ACCESS_FINE_LOCATION") == PackageManager.PERMISSION_GRANTED) { cb.invoke(origin, true, false); return; }
        locating = cb;
        locatingOrigin = origin;
        requestPermissions(new String[] {"android.permission.ACCESS_FINE_LOCATION", "android.permission.ACCESS_COARSE_LOCATION"}, 2);
      }
    });
    if (state == null || web.restoreState(state) == null) web.loadUrl(HOME);
  }

  private void open(String url) {
    try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); }
    catch (Exception e) { Toast.makeText(this, "אין בטלפון אפליקציה שפותחת את הקישור", Toast.LENGTH_LONG).show(); }
  }

  @Override protected void onActivityResult(int code, int result, Intent data) {
    if (code != 1 || picking == null) return;
    Uri[] out = null;
    if (result == RESULT_OK && data != null) {
      if (data.getClipData() != null) {
        out = new Uri[data.getClipData().getItemCount()];
        for (int i = 0; i < out.length; i++) out[i] = data.getClipData().getItemAt(i).getUri();
      } else if (data.getData() != null) out = new Uri[] {data.getData()};
    }
    picking.onReceiveValue(out);
    picking = null;
  }

  @Override public void onRequestPermissionsResult(int code, String[] names, int[] results) {
    if (code != 2 || locating == null) return;
    boolean ok = false;
    for (int r : results) ok |= r == PackageManager.PERMISSION_GRANTED;
    locating.invoke(locatingOrigin, ok, false);
    locating = null;
  }

  @Override public void onBackPressed() { if (web.canGoBack()) web.goBack(); else super.onBackPressed(); }
  @Override protected void onSaveInstanceState(Bundle out) { super.onSaveInstanceState(out); web.saveState(out); }

  /** A backup file goes to the phone's Downloads folder (a page inside an app can't download by itself). */
  private class Saver {
    @JavascriptInterface public boolean save(String name, String text) {
      try {
        ContentValues v = new ContentValues();
        v.put("_display_name", name);
        v.put("mime_type", "text/plain");
        Uri at = getContentResolver().insert(Uri.parse("content://media/external/downloads"), v);
        OutputStream o = getContentResolver().openOutputStream(at);
        o.write(text.getBytes("UTF-8"));
        o.close();
        return true;
      } catch (Exception e) { return false; }
    }
  }
}
