package studio.web2apk.shell

import android.annotation.SuppressLint
import android.app.Activity
import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.net.http.SslError
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.webkit.CookieManager
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ProgressBar
import android.widget.Toast

@Suppress("DEPRECATION")
class MainActivity : Activity() {

    private lateinit var root: FrameLayout
    private lateinit var container: FrameLayout
    private lateinit var splash: View
    private lateinit var errorView: View
    private lateinit var progress: ProgressBar
    private var webView: WebView? = null

    private val startUrl by lazy { getString(R.string.start_url) }
    private val internalHosts = mutableSetOf<String>()
    private var firstPageShown = false
    private var failed = false
    private var failedUrl: String? = null

    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var customView: View? = null
    private var customViewCallback: WebChromeClient.CustomViewCallback? = null
    private val handler = Handler(Looper.getMainLooper())

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        root = findViewById(R.id.root)
        container = findViewById(R.id.web_container)
        splash = findViewById(R.id.splash)
        errorView = findViewById(R.id.error_view)
        progress = findViewById(R.id.progress)

        Uri.parse(startUrl).host?.let { internalHosts.add(baseHost(it)) }
        setUpSystemBars()
        findViewById<Button>(R.id.retry).setOnClickListener { retry() }

        createWebView()
        val restored = savedInstanceState?.let { webView?.restoreState(it) }
        if (restored == null) webView?.loadUrl(startUrl)

        // Never leave the user stuck behind the splash on a very slow page.
        handler.postDelayed({ hideSplash() }, 12_000)
    }

    private fun setUpSystemBars() {
        val primary = getColor(R.color.primary)
        if (Build.VERSION.SDK_INT >= 35) {
            // Android 15+ draws edge to edge: keep content clear of bars and keyboard.
            root.setOnApplyWindowInsetsListener { view, insets ->
                val bars = insets.getInsets(
                    WindowInsets.Type.systemBars() or
                        WindowInsets.Type.displayCutout() or
                        WindowInsets.Type.ime()
                )
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
                WindowInsets.CONSUMED
            }
        } else {
            window.statusBarColor = primary
            window.navigationBarColor = primary
        }
        if (Color.luminance(primary) > 0.5f) {
            window.decorView.systemUiVisibility =
                View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createWebView() {
        val web = WebView(this)
        webView = web
        val nightMode = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK
        if (nightMode == Configuration.UI_MODE_NIGHT_YES && resources.getBoolean(R.bool.dark_mode)) {
            container.setBackgroundColor(Color.BLACK)
            web.setBackgroundColor(Color.BLACK)
        }
        container.addView(
            web,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        )

        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            loadWithOverviewMode = true
            useWideViewPort = true
            builtInZoomControls = true
            displayZoomControls = false
            // Locked down: the page gets no access to files or app content.
            allowFileAccess = false
            allowContentAccess = false
            setGeolocationEnabled(false)
            setSupportMultipleWindows(false)
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            safeBrowsingEnabled = true
        }
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false)

        web.webViewClient = Client()
        web.webChromeClient = Chrome()
        web.setDownloadListener { url, userAgent, disposition, mime, _ ->
            download(url, userAgent, disposition, mime)
        }
    }

    private fun baseHost(host: String) = host.lowercase().removePrefix("www.")

    private fun isInternal(uri: Uri): Boolean {
        if (uri.scheme != "https") return false
        val host = uri.host?.lowercase() ?: return false
        return internalHosts.any { host == it || host.endsWith(".$it") }
    }

    private fun openExternally(uri: Uri) {
        if (uri.scheme?.lowercase() !in EXTERNAL_SCHEMES) return
        try {
            startActivity(
                Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE)
            )
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(this, R.string.no_app, Toast.LENGTH_SHORT).show()
        }
    }

    private fun download(url: String, userAgent: String?, disposition: String?, mime: String?) {
        if (!url.startsWith("https://")) {
            Toast.makeText(this, R.string.download_unsupported, Toast.LENGTH_LONG).show()
            return
        }
        val name = URLUtil.guessFileName(url, disposition, mime)
        val request = DownloadManager.Request(Uri.parse(url))
            .setMimeType(mime)
            .setTitle(name)
            .setNotificationVisibility(
                DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED
            )
        CookieManager.getInstance().getCookie(url)?.let { request.addRequestHeader("Cookie", it) }
        userAgent?.let { request.addRequestHeader("User-Agent", it) }
        if (Build.VERSION.SDK_INT >= 29) {
            request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name)
        } else {
            // Avoids asking for the storage permission on older devices.
            request.setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, name)
        }
        getSystemService(DownloadManager::class.java).enqueue(request)
        Toast.makeText(this, R.string.download_started, Toast.LENGTH_SHORT).show()
    }

    private fun hideSplash() {
        if (splash.visibility != View.VISIBLE) return
        splash.animate().alpha(0f).setDuration(250).withEndAction {
            splash.visibility = View.GONE
        }.start()
    }

    private fun showError(url: String?) {
        failed = true
        failedUrl = url
        errorView.visibility = View.VISIBLE
        progress.visibility = View.GONE
        hideSplash()
    }

    private fun retry() {
        failed = false
        webView?.loadUrl(failedUrl ?: startUrl)
    }

    private fun closeFullscreen() {
        customView?.let { root.removeView(it) }
        customView = null
        customViewCallback?.onCustomViewHidden()
        customViewCallback = null
    }

    private inner class Client : WebViewClient() {
        override fun shouldOverrideUrlLoading(
            view: WebView,
            request: WebResourceRequest
        ): Boolean {
            val uri = request.url
            if (isInternal(uri)) return false
            if (!request.isForMainFrame) return uri.scheme != "https"
            // The site itself moved (e.g. example.com -> example.net) on the first load.
            if (!firstPageShown && request.isRedirect && uri.scheme == "https") {
                uri.host?.let { internalHosts.add(baseHost(it)) }
                return false
            }
            openExternally(uri)
            return true
        }

        override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
            failed = false
        }

        override fun onPageCommitVisible(view: WebView, url: String?) {
            if (failed) return
            firstPageShown = true
            errorView.visibility = View.GONE
            hideSplash()
        }

        override fun onReceivedError(
            view: WebView,
            request: WebResourceRequest,
            error: WebResourceError
        ) {
            if (request.isForMainFrame) showError(request.url.toString())
        }

        override fun onReceivedSslError(
            view: WebView,
            sslHandler: SslErrorHandler,
            error: SslError
        ) {
            sslHandler.cancel()
            if (error.url == view.url || !firstPageShown) showError(error.url)
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            container.removeView(view)
            view.destroy()
            createWebView()
            webView?.loadUrl(startUrl)
            return true
        }
    }

    private inner class Chrome : WebChromeClient() {
        override fun onProgressChanged(view: WebView, value: Int) {
            progress.progress = value
            progress.visibility = if (value < 100 && !failed) View.VISIBLE else View.GONE
        }

        // Camera, microphone and similar are not granted to the page.
        override fun onPermissionRequest(request: PermissionRequest) = request.deny()

        override fun onShowFileChooser(
            view: WebView,
            callback: ValueCallback<Array<Uri>>,
            params: FileChooserParams
        ): Boolean {
            fileCallback?.onReceiveValue(null)
            fileCallback = callback
            return try {
                startActivityForResult(params.createIntent(), REQUEST_FILE)
                true
            } catch (_: ActivityNotFoundException) {
                fileCallback = null
                false
            }
        }

        override fun onShowCustomView(view: View, callback: CustomViewCallback) {
            if (customView != null) {
                callback.onCustomViewHidden()
                return
            }
            customView = view
            customViewCallback = callback
            view.setBackgroundColor(Color.BLACK)
            root.addView(view)
        }

        override fun onHideCustomView() = closeFullscreen()
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode == REQUEST_FILE) {
            fileCallback?.onReceiveValue(pickedFiles(resultCode, data))
            fileCallback = null
            return
        }
        super.onActivityResult(requestCode, resultCode, data)
    }

    private fun pickedFiles(resultCode: Int, data: Intent?): Array<Uri>? {
        val clip = data?.clipData
        if (resultCode == RESULT_OK && clip != null) {
            return Array(clip.itemCount) { clip.getItemAt(it).uri }
        }
        return WebChromeClient.FileChooserParams.parseResult(resultCode, data)
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        val web = webView
        if (customView != null) {
            closeFullscreen()
        } else if (web != null && web.canGoBack()) {
            errorView.visibility = View.GONE
            web.goBack()
        } else {
            super.onBackPressed()
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView?.saveState(outState)
    }

    override fun onPause() {
        webView?.onPause()
        CookieManager.getInstance().flush()
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        webView?.onResume()
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        webView?.let {
            container.removeView(it)
            it.destroy()
        }
        webView = null
        super.onDestroy()
    }

    private companion object {
        const val REQUEST_FILE = 1
        val EXTERNAL_SCHEMES =
            setOf("https", "http", "tel", "mailto", "sms", "whatsapp", "geo", "market")
    }
}
