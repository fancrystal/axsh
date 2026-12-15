package cn.com.maishikeji.axsh

import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.net.http.SslError
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.webkit.JsResult
import android.webkit.SslErrorHandler
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.google.zxing.BarcodeFormat
import com.google.zxing.integration.android.IntentIntegrator
import com.journeyapps.barcodescanner.BarcodeEncoder
import org.json.JSONException
import org.json.JSONObject

class MainActivity : Activity() {
    private lateinit var web: WebView
    private lateinit var offline: LinearLayout
    private lateinit var errorText: TextView
    private var lastUrl = SitePolicy.home

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        web = WebView(this)
        val layout = FrameLayout(this)
        layout.addView(web, FrameLayout.LayoutParams(-1, -1))
        offline = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(32, 0, 32, 0)
            setBackgroundColor(Color.rgb(246, 245, 238))
            visibility = View.GONE
            errorText = TextView(this@MainActivity).apply {
                textSize = 17f
                gravity = Gravity.CENTER
            }
            addView(errorText)
            addView(Button(this@MainActivity).apply {
                text = "重新加载"
                setOnClickListener { web.loadUrl(lastUrl) }
            })
        }
        layout.addView(offline, FrameLayout.LayoutParams(-1, -1))
        setContentView(layout)
        configureWebView()

        val incoming = intent?.dataString?.let(SitePolicy::normalizeReferral)
        lastUrl = incoming ?: SitePolicy.home
        if (incoming != null || savedInstanceState == null || web.restoreState(savedInstanceState) == null) {
            web.loadUrl(lastUrl)
        }
    }

    private fun configureWebView() {
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setSupportMultipleWindows(false)
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(web, "AxshNative", setOf(SitePolicy.origin)) { _, message, origin, mainFrame, _ ->
                if (mainFrame && origin.toString() == SitePolicy.origin) {
                    runOnUiThread { onStoreMessage(message.data) }
                }
            }
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (!request.isForMainFrame) return false
                if (SitePolicy.openInStore(request.url.toString())) return false
                if (request.url.scheme in listOf("http", "https")) openExternal(request.url)
                return true
            }

            override fun onPageStarted(view: WebView, url: String, favicon: android.graphics.Bitmap?) {
                if (SitePolicy.openInStore(url)) {
                    lastUrl = url
                    offline.visibility = View.GONE
                }
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame) showError("网络连接失败，请检查网络后重试")
            }

            override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
                if (request.isForMainFrame && response.statusCode >= 400) showError("商城暂时无法打开，请稍后重试")
            }

            override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
                handler.cancel()
                if (error.url == lastUrl) showError("商城连接验证失败，请稍后重试")
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onJsAlert(view: WebView, url: String, message: String, result: JsResult): Boolean {
                if (!SitePolicy.openInStore(url)) return super.onJsAlert(view, url, message, result)
                AlertDialog.Builder(this@MainActivity).setMessage(message)
                    .setPositiveButton("确定") { _, _ -> result.confirm() }
                    .setOnCancelListener { result.cancel() }.show()
                return true
            }

            override fun onJsConfirm(view: WebView, url: String, message: String, result: JsResult): Boolean {
                if (!SitePolicy.openInStore(url)) return super.onJsConfirm(view, url, message, result)
                AlertDialog.Builder(this@MainActivity).setMessage(message)
                    .setPositiveButton("确定") { _, _ -> result.confirm() }
                    .setNegativeButton("取消") { _, _ -> result.cancel() }
                    .setOnCancelListener { result.cancel() }.show()
                return true
            }
        }
    }

    private fun onStoreMessage(raw: String?) {
        val message = try { JSONObject(raw ?: return) } catch (_: JSONException) { return }
        when (message.optString("type")) {
            "referral" -> SitePolicy.referralForPhone(message.optString("phone"))?.let { showReferral(it) }
            "scan" -> startScan()
        }
    }

    private fun showReferral(url: String) {
        val code = ImageView(this).apply {
            adjustViewBounds = true
            scaleType = ImageView.ScaleType.FIT_CENTER
            contentDescription = "臻选生活推广二维码"
            setPadding(20, 12, 20, 12)
            setImageBitmap(BarcodeEncoder().encodeBitmap(url, BarcodeFormat.QR_CODE, 600, 600))
        }
        AlertDialog.Builder(this).setTitle("推广二维码").setView(code)
            .setNegativeButton("关闭", null)
            .setPositiveButton("分享链接") { _, _ -> shareReferral(url) }.show()
    }

    private fun shareReferral(url: String) {
        val intent = Intent(Intent.ACTION_SEND).setType("text/plain")
            .putExtra(Intent.EXTRA_TEXT, "邀请你加入臻选生活：$url")
        try { startActivity(Intent.createChooser(intent, "分享臻选生活")) }
        catch (_: ActivityNotFoundException) { toast("无法打开分享") }
    }

    private fun startScan() {
        try {
            IntentIntegrator(this).setDesiredBarcodeFormats(IntentIntegrator.QR_CODE)
                .setCaptureActivity(ReferralScanActivity::class.java)
                .setOrientationLocked(false)
                .setPrompt("请将臻选生活推广二维码对准扫描框")
                .setBeepEnabled(false).initiateScan()
        } catch (_: ActivityNotFoundException) { toast("无法打开扫码") }
    }

    private fun openExternal(uri: Uri) {
        try { startActivity(Intent(Intent.ACTION_VIEW, uri)) }
        catch (_: ActivityNotFoundException) { toast("无法打开外部链接") }
    }

    private fun showError(message: String) {
        errorText.text = message
        offline.visibility = View.VISIBLE
    }

    private fun toast(message: String) = Toast.makeText(this, message, Toast.LENGTH_SHORT).show()

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        intent.dataString?.let(SitePolicy::normalizeReferral)?.let(::deliverReferral)
    }

    private fun deliverReferral(referral: String) {
        val phone = JSONObject.quote(referral.substringAfter("?ref="))
        web.evaluateJavascript(
            "window.dispatchEvent(new CustomEvent('axsh-native-referral',{detail:$phone,cancelable:true}))"
        ) { handled ->
            if (handled != "false") web.loadUrl(referral)
        }
    }

    @Deprecated("Android scanner result compatibility")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        val raw = IntentIntegrator.parseActivityResult(requestCode, resultCode, data)?.contents ?: return
        val referral = SitePolicy.normalizeReferral(raw)
        if (referral == null) toast("请扫描臻选生活推广二维码") else deliverReferral(referral)
    }

    @Deprecated("Android back navigation compatibility")
    override fun onBackPressed() {
        if (offline.visibility == View.VISIBLE) {
            leaveStore()
            return
        }
        web.evaluateJavascript("window.dispatchEvent(new Event('axsh-native-back',{cancelable:true}))") { result ->
            if (result != "false") leaveStore()
        }
    }

    private fun leaveStore() {
        if (web.canGoBack()) web.goBack() else {
            AlertDialog.Builder(this).setMessage("退出臻选生活？")
                .setNegativeButton("取消", null).setPositiveButton("退出") { _, _ -> finish() }.show()
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        web.saveState(outState)
        super.onSaveInstanceState(outState)
    }

    override fun onDestroy() {
        (web.parent as? FrameLayout)?.removeView(web)
        web.destroy()
        super.onDestroy()
    }
}
