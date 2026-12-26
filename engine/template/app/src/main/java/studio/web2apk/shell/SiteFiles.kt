package studio.web2apk.shell

import android.content.res.AssetManager
import android.net.Uri
import android.webkit.MimeTypeMap
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.io.IOException
import java.io.InputStream

/** Serves the pages packed inside the app from an https address, so they work without a network. */
class SiteFiles(private val assets: AssetManager) {

    fun respond(uri: Uri): WebResourceResponse {
        val path = uri.path.orEmpty().trim('/')
        val isPage = !path.substringAfterLast('/').contains('.')
        val candidates = when {
            path.isEmpty() -> listOf("index.html")
            // Links such as /about, then the main page for apps that do their own routing.
            isPage -> listOf("$path/index.html", "$path.html", path, "index.html")
            else -> listOf(path)
        }
        for (name in candidates) {
            val stream = open(name) ?: continue
            val type = typeOf(name)
            val charset = if (type.startsWith("text/") || type in TEXT_TYPES) "utf-8" else null
            return WebResourceResponse(type, charset, stream)
        }
        return WebResourceResponse(
            "text/plain", "utf-8", 404, "Not Found", emptyMap(), ByteArrayInputStream(ByteArray(0))
        )
    }

    private fun open(name: String): InputStream? =
        if (".." in name) null else try {
            assets.open("site/$name")
        } catch (_: IOException) {
            null
        }

    private fun typeOf(name: String): String {
        val extension = name.substringAfterLast('.', "").lowercase()
        return TYPES[extension]
            ?: MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension)
            ?: "application/octet-stream"
    }

    companion object {
        /** Reserved by Google for exactly this, so it can never be a real website. */
        const val HOST = "appassets.androidplatform.net"

        // Browsers refuse scripts with the wrong type, and older phones do not know these.
        private val TYPES = mapOf(
            "html" to "text/html", "css" to "text/css", "js" to "text/javascript", "mjs" to "text/javascript",
            "json" to "application/json", "webmanifest" to "application/manifest+json", "svg" to "image/svg+xml",
            "wasm" to "application/wasm", "woff" to "font/woff", "woff2" to "font/woff2", "webp" to "image/webp"
        )
        private val TEXT_TYPES = setOf("application/json", "image/svg+xml", "application/manifest+json")
    }
}
