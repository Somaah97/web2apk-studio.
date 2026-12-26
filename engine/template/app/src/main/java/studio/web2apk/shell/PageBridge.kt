package studio.web2apk.shell

import android.app.Activity
import android.content.Intent
import android.os.VibrationEffect
import android.os.Vibrator
import android.webkit.WebView
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** Gives the app's own site the standard navigator.share and navigator.vibrate, which WebView lacks. */
class PageBridge(private val activity: Activity) {

    fun install(web: WebView, host: String, tapVibration: Boolean) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) ||
            !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
        ) return
        // Other sites, including frames inside the page, never see it.
        val origins = setOf("https://$host", "https://*.$host")
        WebViewCompat.addWebMessageListener(web, "Web2APK", origins) { _, message, _, _, _ ->
            receive(message.data)
        }
        WebViewCompat.addDocumentStartJavaScript(web, SCRIPT + if (tapVibration) TAP_SCRIPT else "", origins)
    }

    private fun receive(data: String?) {
        try {
            val json = JSONObject(data ?: return)
            json.optJSONObject("share")?.let {
                share(it.optString("title"), listOf(it.optString("text"), it.optString("url")))
            }
            json.optJSONArray("vibrate")?.let(::vibrate)
        } catch (_: JSONException) {
            // Not a message of ours.
        }
    }

    fun share(title: String, parts: List<String>) {
        val text = parts.filter { it.isNotBlank() }.joinToString("\n").ifBlank { title }
        if (text.isBlank()) return
        val send = Intent(Intent.ACTION_SEND)
            .setType("text/plain")
            .putExtra(Intent.EXTRA_SUBJECT, title.take(200))
            .putExtra(Intent.EXTRA_TEXT, text.take(4000))
        activity.startActivity(Intent.createChooser(send, null))
    }

    private fun vibrate(pattern: JSONArray) {
        val vibrator = activity.getSystemService(Vibrator::class.java)
        val steps = (0 until minOf(pattern.length(), 20)).map { pattern.optLong(it).coerceIn(0, 1000) }
        if (steps.all { it == 0L }) return vibrator.cancel()
        // The web pattern starts with a vibration, Android's starts with a pause.
        vibrator.vibrate(VibrationEffect.createWaveform((listOf(0L) + steps).toLongArray(), -1))
    }

    private companion object {
        const val SCRIPT = """
(function () {
  if (window.top !== window || !window.Web2APK) return;
  var send = function (m) { window.Web2APK.postMessage(JSON.stringify(m)); };
  var add = function (n, f) { Object.defineProperty(navigator, n, { value: f, configurable: true }); };
  add('canShare', function (d) { return !!d && !(d.files && d.files.length) && !!(d.title || d.text || d.url); });
  add('share', function (d) {
    if (!navigator.canShare(d)) return Promise.reject(new TypeError('Nothing to share'));
    var url = d.url === undefined ? '' : new URL(d.url, location.href).href;
    send({ share: { title: String(d.title || ''), text: String(d.text || ''), url: url } });
    return Promise.resolve();
  });
  add('vibrate', function (p) { send({ vibrate: [].concat(p) }); return true; });
})();
"""
        const val TAP_SCRIPT = """
document.addEventListener('click', function (e) {
  if (e.isTrusted && window.top === window && e.target.closest && e.target.closest('a,button,[role=button],input[type=submit]')) navigator.vibrate(20);
}, true);
"""
    }
}
