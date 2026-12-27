package com.example.theapp

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkRequest
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewFeature
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.biometric.BiometricPrompt
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.fragment.app.FragmentActivity
import com.example.theapp.ui.theme.TheAppTheme
import java.util.concurrent.Executor

import android.graphics.Bitmap
import android.view.View
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.Text
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.work.*
import java.util.concurrent.TimeUnit

import android.Manifest
import android.content.pm.PackageManager
import androidx.core.app.ActivityCompat

class MainActivity : FragmentActivity() {
    companion object {
        const val BASE_URL = "https://www.onlinebar.co.ke"
        const val ADMIN_URL = "$BASE_URL/admin"
        const val OFFLINE_STORAGE_PREFS = "titan_offline_storage"
    }

    private lateinit var executor: Executor
    private lateinit var biometricPrompt: BiometricPrompt
    private lateinit var promptInfo: BiometricPrompt.PromptInfo
    private var titanWebView: WebView? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    
    private var memberPassBitmap by mutableStateOf<Bitmap?>(null)

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { permissions ->
        val cameraGranted = permissions[Manifest.permission.CAMERA] ?: false
        val locationGranted = permissions[Manifest.permission.ACCESS_FINE_LOCATION] ?: false
        
        if (!cameraGranted) {
            Toast.makeText(this, "Camera permission is required for scanning SKU", Toast.LENGTH_SHORT).show()
        }
        if (!locationGranted) {
            Toast.makeText(this, "Location permission is required for grid tracking", Toast.LENGTH_SHORT).show()
        }
    }

    private val scannerLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        if (result.resultCode == RESULT_OK) {
            val barcode = result.data?.getStringExtra("SCAN_RESULT")
            val triage = result.data?.getStringExtra("TRIAGE_RESULT")

            barcode?.let {
                titanWebView?.evaluateJavascript("javascript:if(window.onTitanScan) window.onTitanScan('$it');", null)
                Toast.makeText(this, "SKU Captured: $it", Toast.LENGTH_SHORT).show()
            }

            triage?.let {
                titanWebView?.evaluateJavascript("javascript:if(window.onTitanTriage) window.onTitanTriage('$it');", null)
                Toast.makeText(this, "AI Triage: $it", Toast.LENGTH_LONG).show()
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        installSplashScreen()
        super.onCreate(savedInstanceState)
        
        executor = ContextCompat.getMainExecutor(this)
        
        var isAuthorized by mutableStateOf(false)
        var isAuthenticating by mutableStateOf(true)

        biometricPrompt = BiometricPrompt(this, executor,
            object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                    super.onAuthenticationError(errorCode, errString)
                    isAuthenticating = false
                    Toast.makeText(applicationContext, "Authentication error: $errString", Toast.LENGTH_SHORT).show()
                    if (errorCode == BiometricPrompt.ERROR_NEGATIVE_BUTTON) {
                        finish()
                    }
                }

                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    super.onAuthenticationSucceeded(result)
                    isAuthorized = true
                    isAuthenticating = false
                }

                override fun onAuthenticationFailed() {
                    super.onAuthenticationFailed()
                    Toast.makeText(applicationContext, "Authentication failed", Toast.LENGTH_SHORT).show()
                }
            })

        promptInfo = BiometricPrompt.PromptInfo.Builder()
            .setTitle("Online Bar Secure Access")
            .setSubtitle("Biometric authorization required for Command Access")
            .setNegativeButtonText("Exit")
            .build()

        biometricPrompt.authenticate(promptInfo)

        requestInitialPermissions()
        scheduleWidgetUpdates()

        val connectivityManager = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val networkRequest = NetworkRequest.Builder().build()
        networkCallback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                runOnUiThread {
                    syncOfflineDrops()
                }
            }
        }
        networkCallback?.let { connectivityManager.registerNetworkCallback(networkRequest, it) }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (titanWebView?.canGoBack() == true) {
                    titanWebView?.goBack()
                } else {
                    finish()
                }
            }
        })

        setContent {
            TheAppTheme {
                Surface(
                    modifier = Modifier.fillMaxSize(),
                    color = MaterialTheme.colorScheme.background,
                ) {
                    Box(modifier = Modifier.fillMaxSize()) {
                        // Parallel Background Pre-Loading for 0ms render latency
                        TitanHubWebBridge(
                            url = ADMIN_URL,
                            onWebViewCreated = { titanWebView = it }
                        )

                        // Smooth Instant Fade-In once Biometric Auth succeeds
                        AnimatedVisibility(
                            visible = isAuthenticating && !isAuthorized,
                            enter = fadeIn(),
                            exit = fadeOut()
                        ) {
                            Box(
                                modifier = Modifier
                                    .fillMaxSize()
                                    .background(MaterialTheme.colorScheme.background),
                                contentAlignment = Alignment.Center
                            ) {
                                CircularProgressIndicator(color = MaterialTheme.colorScheme.primary)
                            }
                        }

                        LaunchedEffect(isAuthorized, intent) {
                            if (isAuthorized) {
                                handleIntent(intent)
                            }
                        }

                        // Titan Member Pass Overlay
                        memberPassBitmap?.let { bitmap ->
                            Dialog(onDismissRequest = { memberPassBitmap = null }) {
                                Box(
                                    modifier = Modifier
                                        .size(320.dp)
                                        .background(MaterialTheme.colorScheme.surface, shape = MaterialTheme.shapes.extraLarge)
                                        .padding(24.dp),
                                    contentAlignment = Alignment.Center
                                ) {
                                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                        Text(
                                            "Titan Member Pass",
                                            style = MaterialTheme.typography.headlineSmall,
                                            color = MaterialTheme.colorScheme.primary,
                                            modifier = Modifier.padding(bottom = 16.dp)
                                        )
                                        Image(
                                            bitmap = bitmap.asImageBitmap(),
                                            contentDescription = "Member QR",
                                            modifier = Modifier.size(200.dp)
                                        )
                                        Text(
                                            "Scan for Secure Handover",
                                            style = MaterialTheme.typography.bodySmall,
                                            color = MaterialTheme.colorScheme.secondary,
                                            modifier = Modifier.padding(top = 16.dp)
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    private fun handleIntent(intent: Intent?) {
        val shortcutId = intent?.getStringExtra("shortcut_id")
        when (shortcutId) {
            "scan_sku" -> {
                launchScanner()
            }
            "new_order" -> {
                titanWebView?.loadUrl("$ADMIN_URL/orders?action=new")
            }
        }
    }

    override fun onStop() {
        super.onStop()
        val connectivityManager = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        networkCallback?.let { connectivityManager.unregisterNetworkCallback(it) }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIntent(intent)
    }

    private fun requestInitialPermissions() {
        val permissions = mutableListOf(
            Manifest.permission.CAMERA,
            Manifest.permission.ACCESS_FINE_LOCATION,
            Manifest.permission.ACCESS_COARSE_LOCATION
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            permissions.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        
        permissionLauncher.launch(permissions.toTypedArray())
    }

    fun launchScanner(mode: String = "BARCODE") {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            permissionLauncher.launch(arrayOf(Manifest.permission.CAMERA))
            return
        }
        val intent = Intent(this, ScannerActivity::class.java).apply {
            putExtra("SCAN_MODE", mode)
        }
        scannerLauncher.launch(intent)
    }

    fun setMemberPass(bitmap: Bitmap) {
        memberPassBitmap = bitmap
    }

    private fun scheduleWidgetUpdates() {
        val constraints = Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .build()

        val request = PeriodicWorkRequestBuilder<WidgetUpdateWorker>(1, TimeUnit.HOURS)
            .setConstraints(constraints)
            .build()

        WorkManager.getInstance(this).enqueueUniquePeriodicWork(
            "ob_widget_sync",
            ExistingPeriodicWorkPolicy.KEEP,
            request
        )
        val initialSync = OneTimeWorkRequestBuilder<WidgetUpdateWorker>()
            .setConstraints(constraints)
            .build()
        WorkManager.getInstance(this).enqueueUniqueWork(
            "ob_widget_initial_sync",
            ExistingWorkPolicy.KEEP,
            initialSync
        )
    }

    private fun syncOfflineDrops() {
        val prefs = getSharedPreferences(OFFLINE_STORAGE_PREFS, Context.MODE_PRIVATE)
        val queue = prefs.getStringSet("offline_drops", mutableSetOf())?.toList() ?: emptyList()
        
        if (queue.isNotEmpty()) {
            Toast.makeText(this, "Master Hub: Syncing ${queue.size} Offline Drops...", Toast.LENGTH_SHORT).show()
            queue.forEach { orderId ->
                // Fire and forget JS bridge to trigger the web-based completion logic
                titanWebView?.post {
                    titanWebView?.evaluateJavascript("javascript:if(window.onTitanOfflineSync) window.onTitanSyncOrder('$orderId');", null)
                }
            }
            prefs.edit().remove("offline_drops").apply()
        }
    }
}

class TitanBridge(private val activity: MainActivity, private val webView: WebView) {
    private val prefs = activity.getSharedPreferences(MainActivity.OFFLINE_STORAGE_PREFS, Context.MODE_PRIVATE)

    @JavascriptInterface
    fun setRiderSession(phone: String, token: String, origin: String) {
        val uri = Uri.parse(origin)
        val host = uri.host
        val allowedHosts = setOf("onlinebar.co.ke", "www.onlinebar.co.ke", "onlinebar.onrender.com")
        if (phone.length !in 7..40 || token.isBlank() || token.length > 2048
            || uri.scheme != "https" || host == null || host !in allowedHosts || uri.port != -1
            || uri.userInfo != null || uri.query != null || uri.fragment != null
            || uri.path.orEmpty().isNotEmpty() && uri.path != "/") {
            clearRiderSession()
            return
        }
        RiderSessionStorage.save(activity, phone, token, uri.buildUpon().path(null).clearQuery().fragment(null).build().toString().trimEnd('/'))
    }

    @JavascriptInterface
    fun clearRiderSession() {
        RiderSessionStorage.clear(activity)
    }

    @JavascriptInterface
    fun requestWidgetPin() {
        activity.runOnUiThread {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
                Toast.makeText(activity, "Home-screen widgets require Android 8 or newer.", Toast.LENGTH_LONG).show()
                return@runOnUiThread
            }

            val manager = AppWidgetManager.getInstance(activity)
            if (!manager.isRequestPinAppWidgetSupported) {
                Toast.makeText(activity, "This launcher does not support adding widgets from the app.", Toast.LENGTH_LONG).show()
                return@runOnUiThread
            }

            val provider = ComponentName(activity, OnlineBarWidgetProvider::class.java)
            if (!manager.requestPinAppWidget(provider, null, null)) {
                Toast.makeText(activity, "Your launcher could not start the widget request.", Toast.LENGTH_LONG).show()
            }
        }
    }

    @JavascriptInterface
    fun triggerScanner(mode: String = "BARCODE") {
        activity.runOnUiThread {
            activity.launchScanner(mode)
        }
    }

    @JavascriptInterface
    fun generateMemberPass(token: String) {
        // Phase 10: Dynamic QR Node
        activity.runOnUiThread {
            try {
                val bitmap = QRCodeGenerator.generate("TITAN-PASS|$token")
                activity.setMemberPass(bitmap)
            } catch (e: Exception) {
                Toast.makeText(activity, "Encryption Error", Toast.LENGTH_SHORT).show()
            }
        }
    }

    @JavascriptInterface
    fun queueMissionCompletion(orderId: Int) {
        // Phase 9: Offline Survival Persistence
        activity.runOnUiThread {
            val queue = prefs.getStringSet("offline_drops", mutableSetOf())?.toMutableSet() ?: mutableSetOf()
            queue.add(orderId.toString())
            prefs.edit().putStringSet("offline_drops", queue).apply()
            
            Toast.makeText(activity, "Drop Saved Locally. Syncing on Uplink...", Toast.LENGTH_LONG).show()
        }
    }

    @JavascriptInterface
    fun toggleTracking(active: Boolean) {
        activity.runOnUiThread {
            if (active && ActivityCompat.checkSelfPermission(activity, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
                Toast.makeText(activity, "Location permission required for tracking", Toast.LENGTH_SHORT).show()
                return@runOnUiThread
            }
            
            val intent = Intent(activity, LocationService::class.java)
            if (active) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    activity.startForegroundService(intent)
                } else {
                    activity.startService(intent)
                }
                Toast.makeText(activity, "Grid Tracker Active", Toast.LENGTH_SHORT).show()
            } else {
                activity.stopService(intent)
                Toast.makeText(activity, "Grid Tracker Offline", Toast.LENGTH_SHORT).show()
            }
        }
    }

    @JavascriptInterface
    fun sendNotification(title: String, body: String) {
        // Native notification can be triggered directly here or via a utility
    }
}

@Composable
fun TitanHubWebBridge(url: String, onWebViewCreated: (WebView) -> Unit) {
    AndroidView(
        modifier = Modifier.fillMaxSize(),
        factory = { context ->
            WebView(context).apply {
                // Maximum Hardware Acceleration
                setLayerType(View.LAYER_TYPE_HARDWARE, null)
                
                webViewClient = object : WebViewClient() {
                    override fun onPageFinished(view: WebView?, url: String?) {
                        super.onPageFinished(view, url)
                        // Trigger fast pre-render optimizations
                    }
                }
                
                settings.apply {
                    javaScriptEnabled = true
                    domStorageEnabled = true
                    databaseEnabled = true
                    loadWithOverviewMode = true
                    useWideViewPort = true
                    cacheMode = WebSettings.LOAD_DEFAULT // Ultra-fast caching with freshness checks
                    setSupportMultipleWindows(true)
                    allowFileAccess = true
                    allowContentAccess = true
                    loadsImagesAutomatically = true
                    
                    // Hardware Pre-rasterization for silky smooth scrolling speed
                    offscreenPreRaster = true
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        setSafeBrowsingEnabled(true)
                    }
                }

                if (WebViewFeature.isFeatureSupported(WebViewFeature.FORCE_DARK)) {
                    WebSettingsCompat.setForceDark(settings, WebSettingsCompat.FORCE_DARK_OFF)
                }

                addJavascriptInterface(TitanBridge(context as MainActivity, this), "TitanNode")
                onWebViewCreated(this)
                loadUrl(url)
            }
        }
    )
}
