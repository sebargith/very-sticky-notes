package dev.sebargith.verystickynotes

import android.content.Intent
import android.os.Bundle

import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
class MainActivity : TauriActivity() {
  private var inboxRequested = false

  override fun onCreate(savedInstanceState: Bundle?) {
    inboxRequested = intent.action == OPEN_INBOX
    super.onCreate(savedInstanceState)
    // Android 15+ impone edge-to-edge. Reservar el área real incluso al rotar
    // o al abrir el teclado, sin sumar dos veces la barra de navegación.
    WindowCompat.setDecorFitsSystemWindows(window, false)
    val content = findViewById<android.view.View>(android.R.id.content)
    window.decorView.setBackgroundColor(android.graphics.Color.rgb(42, 44, 48))
    WindowCompat.getInsetsController(window, content).apply {
      isAppearanceLightStatusBars = false
      isAppearanceLightNavigationBars = false
    }
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val safe = insets.getInsets(WindowInsetsCompat.Type.systemBars() or
        WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
      view.setPadding(safe.left, safe.top, safe.right, safe.bottom)
      WindowInsetsCompat.CONSUMED
    }
    ViewCompat.requestApplyInsets(content)
    if (!hasLocalNetworkAccess()) requestPermissions(arrayOf("android.permission.ACCESS_LOCAL_NETWORK"), 412)
  }

  override fun onNewIntent(intent: Intent) {
    if (intent.action == OPEN_INBOX) inboxRequested = true
    super.onNewIntent(intent)
  }

  fun takeInboxRequest(): Boolean {
    val requested = inboxRequested
    inboxRequested = false
    return requested
  }

  override fun onResume() {
    super.onResume()
    // Si Android bloqueó el inicio en segundo plano, reintentar al volver a la app.
    runCatching { resumeTransfers() }
  }

  fun transferAction(action: String) {
    when(action) {
      "paired" -> resumeTransfers()
      "sendShared", "exportShared" -> startTransfers(action = action)
      "enable" -> {
        transferPrefs().edit().putBoolean("enabled",true).apply()
        if (!hasLocalNetworkAccess()) requestPermissions(arrayOf("android.permission.ACCESS_LOCAL_NETWORK"), 412)
        else resumeTransfers()
      }
      "disable" -> {
        transferPrefs().edit().putBoolean("enabled",false).apply()
        stopService(android.content.Intent(this, TransferService::class.java))
      }
      "folder","sendFolder" -> startActivityForResult(android.content.Intent(android.content.Intent.ACTION_OPEN_DOCUMENT_TREE),
        if(action=="folder") 410 else 411)
    }
  }

  override fun onActivityResult(requestCode: Int, resultCode: Int, data: android.content.Intent?) {
    super.onActivityResult(requestCode,resultCode,data)
    if (requestCode !in 410..411 || resultCode != RESULT_OK) return
    val uri = data?.data ?: return
    try {
      if (requestCode == 410) {
        contentResolver.takePersistableUriPermission(uri, 3)
        transferPrefs().edit().putString("folder",uri.toString()).apply()
      } else startTransfers(listOf(uri))
    } catch (_: Exception) {
      android.widget.Toast.makeText(this,"No hay acceso a la carpeta",android.widget.Toast.LENGTH_SHORT).show()
    }
  }
}
