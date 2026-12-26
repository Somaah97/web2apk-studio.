package studio.web2apk.shell

import android.content.Context
import org.json.JSONException
import org.json.JSONObject
import java.io.IOException
import java.net.URL
import javax.net.ssl.HttpsURLConnection
import kotlin.concurrent.thread

/**
 * Settings the owner changes from the platform without a new build: address, banner and message.
 * The last answer is kept on the phone, so opening the app never waits for the network.
 * Nothing about the user or the phone is sent.
 */
class LiveUpdates(private val context: Context) {

    private val address = context.getString(R.string.live_url)
    private val store = context.getSharedPreferences("live", Context.MODE_PRIVATE)

    fun saved(): JSONObject = parse(store.getString("json", null)) ?: JSONObject()

    fun refresh(onChange: (JSONObject) -> Unit) {
        val sinceLast = System.currentTimeMillis() - store.getLong("checked", 0)
        if (address.isEmpty() || sinceLast in 0..MIN_INTERVAL_MS) return
        thread {
            val text = download() ?: return@thread
            val json = parse(text) ?: return@thread
            store.edit().putString("json", text).putLong("checked", System.currentTimeMillis()).apply()
            onChange(json)
        }
    }

    fun isDismissed(id: String) = id in store.getStringSet("dismissed", emptySet()).orEmpty()

    fun dismiss(id: String) {
        val all = store.getStringSet("dismissed", emptySet()).orEmpty().toList().takeLast(50) + id
        store.edit().putStringSet("dismissed", all.toSet()).apply()
    }

    private fun download(): String? {
        var connection: HttpsURLConnection? = null
        return try {
            connection = URL(address).openConnection() as HttpsURLConnection
            connection.instanceFollowRedirects = false
            // Free hosting can need a minute to wake up. This runs in the background.
            connection.connectTimeout = 90_000
            connection.readTimeout = 90_000
            if (connection.responseCode != 200) return null
            val bytes = connection.inputStream.use { input ->
                val buffer = ByteArray(MAX_BYTES + 1)
                var size = 0
                while (size < buffer.size) {
                    val read = input.read(buffer, size, buffer.size - size)
                    if (read < 0) break
                    size += read
                }
                buffer.copyOf(size)
            }
            if (bytes.size > MAX_BYTES) null else String(bytes, Charsets.UTF_8)
        } catch (_: IOException) {
            null
        } finally {
            connection?.disconnect()
        }
    }

    private fun parse(text: String?): JSONObject? = try {
        text?.let { JSONObject(it) }
    } catch (_: JSONException) {
        null
    }

    private companion object {
        const val MIN_INTERVAL_MS = 60_000L
        const val MAX_BYTES = 16 * 1024
    }
}
