package dev.sebargith.verystickynotes

import android.app.Activity
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin
import java.io.File

@InvokeArg
class InstallArgs {
  lateinit var path: String
}

/** Instala un APK ya descargado y comprobado por el núcleo en Rust. */
@TauriPlugin
class InstallerPlugin(private val activity: Activity) : Plugin(activity) {
  @Command
  fun transfers(invoke: Invoke) {
    activity.runOnUiThread {
      try {
        val main = activity as MainActivity
        main.transferAction(invoke.getArgs().getString("action"))
        val prefs = main.transferPrefs()
        val result = app.tauri.plugin.JSObject()
        result.put("enabled", prefs.getBoolean("enabled", false))
        result.put("folder", prefs.getString("folder", null)?.let { android.net.Uri.parse(it).lastPathSegment } ?: "Descargas / Very Sticky Notes")
        invoke.resolve(result)
      } catch (_: Exception) { invoke.reject("No se pudo configurar la transferencia") }
    }
  }
  @Command
  fun install(invoke: Invoke) {
    try {
      val args = invoke.parseArgs(InstallArgs::class.java)
      val apk = File(args.path)
      val installer = activity.packageManager.packageInstaller
      val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
      if (Build.VERSION.SDK_INT >= 31) {
        // Si Android lo permite (la app se actualiza a sí misma), no pide confirmación.
        params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
      }
      val sessionId = installer.createSession(params)
      installer.openSession(sessionId).use { session ->
        apk.inputStream().use { input ->
          session.openWrite("actualizacion.apk", 0, apk.length()).use { out ->
            input.copyTo(out)
            session.fsync(out)
          }
        }
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or
          (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
        val pending = PendingIntent.getBroadcast(
          activity, sessionId, Intent(activity, InstallReceiver::class.java), flags
        )
        session.commit(pending.intentSender)
      }
      invoke.resolve()
    } catch (e: Exception) {
      invoke.reject(e.message ?: "No se pudo iniciar la instalación.")
    }
  }
}

/** Recibe el estado de la instalación; si Android pide confirmación, muestra su ventana. */
class InstallReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.getIntExtra(PackageInstaller.EXTRA_STATUS, -1) != PackageInstaller.STATUS_PENDING_USER_ACTION) return
    val confirm: Intent? = if (Build.VERSION.SDK_INT >= 33) {
      intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
    } else {
      @Suppress("DEPRECATION") intent.getParcelableExtra(Intent.EXTRA_INTENT)
    }
    confirm?.let {
      it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      context.startActivity(it)
    }
  }
}
