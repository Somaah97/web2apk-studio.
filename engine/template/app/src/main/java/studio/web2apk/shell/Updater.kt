package studio.web2apk.shell

import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.text.format.Formatter
import android.widget.ProgressBar
import android.widget.Toast
import androidx.core.content.FileProvider
import androidx.core.content.pm.PackageInfoCompat
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.URL
import java.security.MessageDigest
import javax.net.ssl.HttpsURLConnection
import kotlin.concurrent.thread

/**
 * Offers a newer build of this same app, downloads it and hands it to the system installer.
 * Android itself refuses an update that is not signed with the same key.
 */
class Updater(private val activity: Activity) {

    private val address = activity.getString(R.string.live_url)
    private val store = activity.getSharedPreferences("live", Context.MODE_PRIVATE)
    private val installed by lazy {
        PackageInfoCompat.getLongVersionCode(activity.packageManager.getPackageInfo(activity.packageName, 0))
    }

    /** Shows the offer if there is one to show now. [onLater] runs when the user puts it off. */
    fun offer(update: JSONObject?, onLater: () -> Unit): AlertDialog? {
        val version = update?.optLong("versionCode") ?: return null
        if (address.isEmpty() || version <= installed) return null
        val required = update.optBoolean("required")
        val sinceAsked = System.currentTimeMillis() - store.getLong("asked-$version", 0)
        if (!required && sinceAsked in 0..ASK_AGAIN_MS) return null

        val size = Formatter.formatShortFileSize(activity, update.optLong("size"))
        val notes = if (update.isNull("notes")) "" else "\n\n" + update.optString("notes")
        val builder = AlertDialog.Builder(activity)
            .setTitle(R.string.update_title)
            .setMessage(activity.getString(R.string.update_body, update.optString("versionName"), size) + notes)
            .setCancelable(!required)
            .setPositiveButton(R.string.update_now) { _, _ -> download(version, update.optString("sha256")) }
        if (!required) {
            val later = {
                store.edit().putLong("asked-$version", System.currentTimeMillis()).apply()
                onLater()
            }
            builder.setNegativeButton(R.string.update_later) { _, _ -> later() }
            builder.setOnCancelListener { later() }
        }
        return builder.show()
    }

    private fun download(version: Long, sha256: String) {
        val bar = ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal).apply {
            isIndeterminate = true
            val side = (24 * resources.displayMetrics.density).toInt()
            setPadding(side, side, side, 0)
        }
        var cancelled = false
        val dialog = AlertDialog.Builder(activity)
            .setTitle(R.string.update_downloading)
            .setView(bar)
            .setCancelable(false)
            .setNegativeButton(R.string.cancel) { _, _ -> cancelled = true }
            .show()
        thread {
            val file = try {
                fetch(version, sha256) { done, total ->
                    if (total > 0) bar.post {
                        bar.isIndeterminate = false
                        bar.progress = (done * 100 / total).toInt()
                    }
                    !cancelled
                }
            } catch (_: IOException) {
                null
            }
            activity.runOnUiThread {
                if (activity.isDestroyed) return@runOnUiThread
                dialog.dismiss()
                if (cancelled) return@runOnUiThread
                if (file == null || !isNewerCopyOfThisApp(file)) {
                    Toast.makeText(activity, R.string.update_failed, Toast.LENGTH_LONG).show()
                } else {
                    install(file)
                }
            }
        }
    }

    private fun fetch(version: Long, sha256: String, onProgress: (Long, Long) -> Boolean): File {
        val folder = File(activity.cacheDir, "updates")
        // Only ever keeps one update, so old ones do not pile up.
        folder.listFiles()?.forEach { it.delete() }
        folder.mkdirs()
        val file = File(folder, "update.apk")
        val connection = URL("$address/apk/$version").openConnection() as HttpsURLConnection
        try {
            connection.instanceFollowRedirects = false
            connection.connectTimeout = 90_000
            connection.readTimeout = 90_000
            if (connection.responseCode != 200) throw IOException("HTTP ${connection.responseCode}")
            val total = connection.contentLengthLong
            val digest = MessageDigest.getInstance("SHA-256")
            var done = 0L
            connection.inputStream.use { input ->
                file.outputStream().use { output ->
                    val buffer = ByteArray(64 * 1024)
                    while (true) {
                        val read = input.read(buffer)
                        if (read < 0) break
                        done += read
                        if (done > MAX_BYTES || !onProgress(done, total)) throw IOException("Stopped")
                        digest.update(buffer, 0, read)
                        output.write(buffer, 0, read)
                    }
                }
            }
            val actual = digest.digest().joinToString("") { "%02x".format(it) }
            if (!actual.equals(sha256, ignoreCase = true)) throw IOException("Damaged download")
            return file
        } finally {
            connection.disconnect()
        }
    }

    /** A project whose package ID was changed must not install itself as a second app. */
    private fun isNewerCopyOfThisApp(file: File): Boolean {
        val info = activity.packageManager.getPackageArchiveInfo(file.path, 0) ?: return false
        return info.packageName == activity.packageName && PackageInfoCompat.getLongVersionCode(info) > installed
    }

    private fun install(file: File) {
        val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.updates", file)
        try {
            activity.startActivity(
                Intent(Intent.ACTION_VIEW)
                    .setDataAndType(uri, "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            )
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(activity, R.string.update_failed, Toast.LENGTH_LONG).show()
        }
    }

    private companion object {
        const val ASK_AGAIN_MS = 24 * 3_600_000L
        const val MAX_BYTES = 200L * 1024 * 1024
    }
}
