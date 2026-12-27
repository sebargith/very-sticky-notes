package dev.sebargith.verystickynotes

import android.os.Bundle

// Sin edge-to-edge: la interfaz empieza debajo de la barra de estado y no queda tapada.
class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    if (android.os.Build.VERSION.SDK_INT >= 37 && checkSelfPermission("android.permission.ACCESS_LOCAL_NETWORK") != 0)
      requestPermissions(arrayOf("android.permission.ACCESS_LOCAL_NETWORK"), 412)
    if (transferPrefs().getBoolean("enabled", false)) startTransfers()
  }

  fun transferAction(action: String) {
    when(action) {
      "enable" -> {
        val permissions = mutableListOf<String>()
        if (android.os.Build.VERSION.SDK_INT >= 33) permissions.add("android.permission.POST_NOTIFICATIONS")
        if (android.os.Build.VERSION.SDK_INT >= 37) permissions.add("android.permission.ACCESS_LOCAL_NETWORK")
        val missing = permissions.filter { checkSelfPermission(it) != 0 }
        if (missing.isNotEmpty()) requestPermissions(missing.toTypedArray(), 413)
        transferPrefs().edit().putBoolean("enabled",true).apply()
        startTransfers()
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
