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
  // Solo dos recursos públicos. No se aceptan URL, rutas de destino ni cabeceras del WebView.
  @Command
  fun releaseAsset(invoke: Invoke) {
    kotlin.concurrent.thread {
      try {
        val args = invoke.getArgs()
        val version = args.optString("version", "")
        val manifest = version.isEmpty()
        val limit = if (manifest) 65536L else args.getLong("size")
        require(limit > 0 && (manifest || version.matches(Regex("[0-9]+[.][0-9]+[.][0-9]+"))))
        val resource = if (manifest) "latest/download/manifest.json" else "download/android-v$version/app.apk"
        var url = java.net.URL("https://github.com/sebargith/very-sticky-notes/releases/$resource")
        repeat(6) {
          require(url.protocol == "https" && (url.host == "github.com" || url.host.endsWith(".githubusercontent.com")))
          val conn = url.openConnection() as javax.net.ssl.HttpsURLConnection
          conn.instanceFollowRedirects = false
          conn.connectTimeout = 8000
          conn.readTimeout = 30000
          conn.useCaches = false
          conn.setRequestProperty("User-Agent", "VeryStickyNotes-Updater")
          conn.setRequestProperty("Accept-Encoding", "identity")
          try {
            when (conn.responseCode) {
              301,302,303,307,308 -> url = java.net.URL(url,requireNotNull(conn.getHeaderField("Location")))
              200 -> {
                val result = app.tauri.plugin.JSObject()
                val memory = if (manifest) java.io.ByteArrayOutputStream() else null
                val file = if (!manifest) File.createTempFile("vsn-update-", ".apk", activity.cacheDir) else null
                try {
                  (memory ?: requireNotNull(file).outputStream()).use { out ->
                    conn.inputStream.use { input ->
                      val buf = ByteArray(65536)
                      var count = 0L
                      while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        count += n
                        require(count <= limit)
                        out.write(buf,0,n)
                      }
                      require(manifest || count == limit)
                    }
                  }
                  result.put("value", memory?.toString("UTF-8") ?: requireNotNull(file).absolutePath)
                  invoke.resolve(result)
                } catch (e:Exception) { file?.delete(); throw e }
                return@thread
              }
              else -> error("HTTP")
            }
          } finally { conn.disconnect() }
        }
        error("Redirecciones")
      } catch (_:Exception) { invoke.reject("No se pudo descargar la actualización desde GitHub.") }
    }
  }

  @Command
  fun transfers(invoke: Invoke) {
    activity.runOnUiThread {
      try {
        val main = activity as MainActivity
        val action = invoke.getArgs().getString("action")
        if (action == "takeInboxRequest") {
          val result = app.tauri.plugin.JSObject()
          result.put("openInbox", main.takeInboxRequest())
          invoke.resolve(result)
          return@runOnUiThread
        }
        main.transferAction(action)
        val prefs = main.transferPrefs()
        val result = app.tauri.plugin.JSObject()
        result.put("enabled", main.receiveEnabled())
        result.put("lastUpload", prefs.getString("lastUpload", ""))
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
