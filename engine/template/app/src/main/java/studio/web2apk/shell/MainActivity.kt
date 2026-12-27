package studio.web2apk.shell

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.app.DownloadManager
import android.app.KeyguardManager
import android.content.ActivityNotFoundException
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Color
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.net.Uri
import android.net.http.SslError
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.MediaStore
import android.provider.Settings
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.GeolocationPermissions
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import org.json.JSONObject

@Suppress("DEPRECATION")
class MainActivity : Activity() {

    private lateinit var root: FrameLayout
    private lateinit var container: FrameLayout
    private lateinit var splash: View
    private lateinit var errorView: View
    private lateinit var progress: ProgressBar
    private var webView: WebView? = null

    private lateinit var startUrl: String
    private val live by lazy { LiveUpdates(this) }
    private val bridge by lazy { PageBridge(this) }
    private val siteFiles by lazy { SiteFiles(assets) }
    private val updater by lazy { Updater(this) }
    private var liveNow = JSONObject()
    private var dialog: AlertDialog? = null
    private val internalHosts = mutableSetOf<String>()
    private var firstPageShown = false
    private var failed = false
    private var failedUrl: String? = null

    private val allowCamera by lazy { resources.getBoolean(R.bool.allow_camera) }
    private val allowLocation by lazy { resources.getBoolean(R.bool.allow_location) }
    private val appLock by lazy { resources.getBoolean(R.bool.app_lock) }
    private lateinit var lockView: View
    private var authenticating = false
    private var unlockPrompt: CancellationSignal? = null
    private var promptClosedAt = 0L
    private var photoUri: Uri? = null
    private val permissionCallbacks = mutableMapOf<Int, (Boolean) -> Unit>()
    private var nextPermissionRequest = 100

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
        lockView = findViewById(R.id.lock_view)
        findViewById<Button>(R.id.lock_open).setOnClickListener { unlock() }
        // Keeps the page out of screenshots and the recent apps list.
        if (appLock) window.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)

        liveNow = live.saved()
        startUrl = addressFrom(liveNow)
        Uri.parse(startUrl).host?.let { internalHosts.add(baseHost(it)) }
        setUpSystemBars()
        findViewById<Button>(R.id.retry).setOnClickListener { retry() }

        findViewById<View>(R.id.share_button).apply {
            // Packed pages have no address that would open for someone else.
            val online = Uri.parse(startUrl).host != SiteFiles.HOST
            if (online && resources.getBoolean(R.bool.share_button)) visibility = View.VISIBLE
            setOnClickListener {
                val web = webView ?: return@setOnClickListener
                bridge.share(web.title.orEmpty(), listOf(web.title.orEmpty(), web.url.orEmpty()))
            }
        }

        createWebView()
        // History of a previous address must not bring that address back.
        val restored = savedInstanceState?.takeIf { it.getString("start") == startUrl }?.let { webView?.restoreState(it) }
        if (restored == null) webView?.loadUrl(startUrl)

        showBanner()
        // Never leave the user stuck behind the splash on a very slow page.
        handler.postDelayed({ hideSplash() }, 12_000)
    }

    // --- Remote updates -------------------------------------------------------------------

    private fun addressFrom(json: JSONObject): String {
        val url = json.optString("url")
        return if (url.startsWith("https://")) url else getString(R.string.start_url)
    }

    private fun checkForUpdates() = live.refresh { json ->
        runOnUiThread {
            if (isDestroyed) return@runOnUiThread
            liveNow = json
            showBanner()
            showMessage()
            // A new address is used from the next start, or now if the old one does not open.
            val address = addressFrom(json)
            if (address != startUrl && errorView.visibility == View.VISIBLE) {
                failedUrl = null
                recreate()
            }
        }
    }

    private fun showBanner() {
        val banner = findViewById<View>(R.id.banner)
        val data = liveNow.optJSONObject("banner")
        val id = data?.optString("id").orEmpty()
        if (data == null || data.isNull("text") || live.isDismissed(id)) {
            banner.visibility = View.GONE
            return
        }
        val color = try {
            Color.parseColor(data.optString("color"))
        } catch (_: IllegalArgumentException) {
            getColor(R.color.primary)
        }
        val ink = if (Color.luminance(color) > 0.179f) Color.BLACK else Color.WHITE
        val text = findViewById<TextView>(R.id.banner_text)
        val close = findViewById<TextView>(R.id.banner_close)
        banner.setBackgroundColor(color)
        text.setTextColor(ink)
        close.setTextColor(ink)
        text.text = data.optString("text")
        text.setOnClickListener { follow(data) }
        close.setOnClickListener {
            live.dismiss(id)
            banner.visibility = View.GONE
        }
        banner.visibility = View.VISIBLE
    }

    /** A new version first, then the owner's message: never two windows at once. */
    private fun showMessage() {
        if (dialog?.isShowing == true || lockView.visibility == View.VISIBLE || isFinishing) return
        dialog = updater.offer(liveNow.optJSONObject("update")) { showOwnerMessage() }
        if (dialog?.isShowing != true) showOwnerMessage()
    }

    private fun showOwnerMessage() {
        val data = liveNow.optJSONObject("message") ?: return
        val id = data.optString("id")
        if (live.isDismissed(id) || lockView.visibility == View.VISIBLE || isFinishing) return
        live.dismiss(id)
        dialog = AlertDialog.Builder(this)
            .setTitle(data.optString("title"))
            .setMessage(data.optString("body"))
            .setPositiveButton(data.optString("button")) { _, _ -> follow(data) }
            .show()
    }

    private fun follow(data: JSONObject) {
        val link = data.optString("link")
        if (data.isNull("link") || !link.startsWith("https://")) return
        val uri = Uri.parse(link)
        if (isInternal(uri)) webView?.loadUrl(link) else openExternally(uri)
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
            setGeolocationEnabled(allowLocation)
            setSupportMultipleWindows(false)
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            safeBrowsingEnabled = true
        }
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false)

        Uri.parse(startUrl).host?.let {
            bridge.install(web, baseHost(it), resources.getBoolean(R.bool.tap_vibration))
        }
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

    /** Asks Android for a permission, or answers at once if it was already decided. */
    private fun withPermission(vararg names: String, then: (Boolean) -> Unit) {
        val granted = { names.any { checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED } }
        if (granted()) return then(true)
        val code = nextPermissionRequest++
        permissionCallbacks[code] = { then(granted()) }
        requestPermissions(names, code)
    }

    override fun onRequestPermissionsResult(code: Int, names: Array<String>, results: IntArray) {
        permissionCallbacks.remove(code)?.invoke(true)
    }

    // --- App lock -------------------------------------------------------------------------

    private fun showLock() {
        closeFullscreen()
        dialog?.dismiss()
        container.visibility = View.INVISIBLE
        lockView.visibility = View.VISIBLE
    }

    private fun hideLock() {
        locked = false
        authenticating = false
        container.visibility = View.VISIBLE
        lockView.visibility = View.GONE
        showMessage()
    }

    private fun unlock() {
        if (authenticating) return
        val body = findViewById<TextView>(R.id.lock_body)
        val button = findViewById<Button>(R.id.lock_open)
        val keyguard = getSystemService(KeyguardManager::class.java)
        if (!keyguard.isDeviceSecure) {
            body.setText(R.string.lock_missing)
            button.setText(R.string.lock_settings)
            button.setOnClickListener {
                button.setText(R.string.lock_open)
                button.setOnClickListener { unlock() }
                startActivity(Intent(Settings.ACTION_SECURITY_SETTINGS))
            }
            return
        }
        body.setText(R.string.lock_body)
        authenticating = true
        if (Build.VERSION.SDK_INT < 30) {
            val intent = keyguard.createConfirmDeviceCredentialIntent(
                getString(R.string.app_name),
                getString(R.string.lock_body)
            )
            startActivityForResult(intent, REQUEST_UNLOCK)
            return
        }
        val cancel = CancellationSignal()
        unlockPrompt = cancel
        BiometricPrompt.Builder(this)
            .setTitle(getString(R.string.app_name))
            .setSubtitle(getString(R.string.lock_body))
            .setAllowedAuthenticators(
                BiometricManager.Authenticators.BIOMETRIC_WEAK or
                    BiometricManager.Authenticators.DEVICE_CREDENTIAL
            )
            .build()
            .authenticate(
                cancel,
                mainExecutor,
                object : BiometricPrompt.AuthenticationCallback() {
                    override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) =
                        hideLock()

                    override fun onAuthenticationError(code: Int, message: CharSequence) {
                        authenticating = false
                        promptClosedAt = SystemClock.elapsedRealtime()
                    }
                }
            )
    }

    override fun onStart() {
        super.onStart()
        if (!appLock) {
            showMessage()
            return checkForUpdates()
        }
        val away = SystemClock.elapsedRealtime() - leftAt
        if (!authenticating && leftAt > 0 && away > RELOCK_AFTER_MS) locked = true
        if (locked) {
            showLock()
            if (!authenticating) unlock()
        }
        checkForUpdates()
    }

    override fun onStop() {
        leftAt = SystemClock.elapsedRealtime()
        super.onStop()
    }

    private fun closeFullscreen() {
        customView?.let { root.removeView(it) }
        customView = null
        customViewCallback?.onCustomViewHidden()
        customViewCallback = null
    }

    private inner class Client : WebViewClient() {
        override fun shouldInterceptRequest(
            view: WebView,
            request: WebResourceRequest
        ): WebResourceResponse? =
            if (request.url.host == SiteFiles.HOST) siteFiles.respond(request.url) else null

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

        // Only the camera, only for the app's own site, and only if the project turned it on.
        override fun onPermissionRequest(request: PermissionRequest) {
            val camera = PermissionRequest.RESOURCE_VIDEO_CAPTURE
            if (!allowCamera || camera !in request.resources || !isInternal(request.origin)) {
                return request.deny()
            }
            withPermission(Manifest.permission.CAMERA) { granted ->
                if (granted) request.grant(arrayOf(camera)) else request.deny()
            }
        }

        override fun onGeolocationPermissionsShowPrompt(
            origin: String,
            callback: GeolocationPermissions.Callback
        ) {
            if (!allowLocation || !isInternal(Uri.parse(origin))) {
                return callback.invoke(origin, false, false)
            }
            withPermission(
                Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.ACCESS_COARSE_LOCATION
            ) { granted -> callback.invoke(origin, granted, false) }
        }

        override fun onShowFileChooser(
            view: WebView,
            callback: ValueCallback<Array<Uri>>,
            params: FileChooserParams
        ): Boolean {
            fileCallback?.onReceiveValue(null)
            fileCallback = callback
            val wantsImages = params.acceptTypes.all {
                it.isBlank() || it.startsWith("image/") || it == "*/*" || it.startsWith(".")
            }
            if (allowCamera && wantsImages && Build.VERSION.SDK_INT >= 29) {
                withPermission(Manifest.permission.CAMERA) { granted -> openChooser(params, granted) }
            } else {
                openChooser(params, false)
            }
            return true
        }

        private fun openChooser(params: FileChooserParams, withCamera: Boolean) {
            val chooser = Intent.createChooser(params.createIntent(), null)
            if (withCamera) {
                photoUri = contentResolver.insert(
                    MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
                    ContentValues().apply {
                        put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg")
                    }
                )
                val camera = Intent(MediaStore.ACTION_IMAGE_CAPTURE)
                    .putExtra(MediaStore.EXTRA_OUTPUT, photoUri)
                    .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
                chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS, arrayOf(camera))
            }
            try {
                startActivityForResult(chooser, REQUEST_FILE)
            } catch (_: ActivityNotFoundException) {
                fileCallback?.onReceiveValue(null)
                fileCallback = null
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
        if (requestCode == REQUEST_UNLOCK) {
            authenticating = false
            if (resultCode == RESULT_OK) hideLock()
            return
        }
        super.onActivityResult(requestCode, resultCode, data)
    }

    private fun pickedFiles(resultCode: Int, data: Intent?): Array<Uri>? {
        val photo = photoUri
        photoUri = null
        if (photo != null) {
            // The camera app writes into our entry and returns no data of its own.
            if (resultCode == RESULT_OK && data?.data == null && data?.clipData == null) {
                return arrayOf(photo)
            }
            contentResolver.delete(photo, null, null)
        }
        val clip = data?.clipData
        if (resultCode == RESULT_OK && clip != null) {
            return Array(clip.itemCount) { clip.getItemAt(it).uri }
        }
        return WebChromeClient.FileChooserParams.parseResult(resultCode, data)
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        val web = webView
        if (lockView.visibility == View.VISIBLE) {
            // The press that closes the phone's prompt can also arrive here. It must not leave the app.
            val justClosed = SystemClock.elapsedRealtime() - promptClosedAt < 1_000
            if (authenticating) unlockPrompt?.cancel() else if (!justClosed) moveTaskToBack(true)
        } else if (customView != null) {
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
        outState.putString("start", startUrl)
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
        dialog?.dismiss()
        webView?.let {
            container.removeView(it)
            it.destroy()
        }
        webView = null
        super.onDestroy()
    }

    private companion object {
        const val REQUEST_FILE = 1
        const val REQUEST_UNLOCK = 2
        const val RELOCK_AFTER_MS = 30_000L

        // Shared by the whole process, so turning the phone does not ask again.
        var locked = true
        var leftAt = 0L
        val EXTERNAL_SCHEMES =
            setOf("https", "http", "tel", "mailto", "sms", "whatsapp", "geo", "market")
    }
}
