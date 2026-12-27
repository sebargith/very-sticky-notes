package dev.sebargith.verystickynotes

import android.app.*
import android.content.*
import android.net.Uri
import android.os.*
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.widget.Toast
import androidx.core.app.NotificationCompat
import androidx.documentfile.provider.DocumentFile
import java.io.File
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

private const val CHANNEL = "vsn_files"
private const val NOTICE = 47823
fun Context.transferPrefs() = getSharedPreferences("transfers", Context.MODE_PRIVATE)

// Las versiones anteriores solo escribían «false» al detener o desactivar explícitamente.
fun Context.receiveEnabled() = transferPrefs().getBoolean("enabled", true)
private val Context.transferBase: File
    get() = if (BuildConfig.DEBUG) File(dataDir, "dev") else dataDir

fun Context.hasLocalNetworkAccess() = Build.VERSION.SDK_INT < 37 ||
    checkSelfPermission("android.permission.ACCESS_LOCAL_NETWORK") == android.content.pm.PackageManager.PERMISSION_GRANTED

// También se ejecuta sin Activity al actualizar o reiniciar. La validación del vínculo
// queda en Rust. No se mantiene un servicio en espera si todavía no hay PC.
fun Context.resumeTransfers() {
    if (!receiveEnabled() || !hasLocalNetworkAccess()) return
    if (TransferService.isPaired(transferBase.path)) startTransfers()
}

fun Context.startTransfers(items: List<Uri> = emptyList()) {
    val request = Intent(this, TransferService::class.java)
    if (items.isNotEmpty()) {
        val clips = ClipData.newRawUri("Archivos", items.first())
        items.drop(1).forEach { clips.addItem(ClipData.Item(it)) }
        request.clipData = clips
        request.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    if (Build.VERSION.SDK_INT >= 26) startForegroundService(request) else startService(request)
}

class TransferBoot : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        runCatching { context.resumeTransfers() }
    }
}

class ShareToPc : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        @Suppress("DEPRECATION")
        val items = when (intent.action) {
            Intent.ACTION_SEND -> listOfNotNull(intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))
            Intent.ACTION_SEND_MULTIPLE -> intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM).orEmpty()
            else -> emptyList()
        }.ifEmpty {
            intent.clipData?.let { c -> (0 until c.itemCount).mapNotNull { c.getItemAt(it).uri } }.orEmpty()
        }
        val allowed = items.distinct().filter {
            it.scheme == "content" && it.authority != "$packageName.fileprovider" &&
                checkUriPermission(it, Process.myPid(), Process.myUid(), Intent.FLAG_GRANT_READ_URI_PERMISSION) == 0
        }
        val ok = allowed.isNotEmpty() && runCatching { startTransfers(allowed) }.isSuccess
        Toast.makeText(this, if (ok) "Preparando envío al PC" else "No se pudo acceder al archivo", Toast.LENGTH_SHORT).show()
        finish()
    }
}

// No depende de una Activity, WebView ni servidor externo.
class TransferService : Service() {
    companion object {
        init { System.loadLibrary("very_sticky_notes_lib") }
        @JvmStatic external fun isPaired(base: String): Boolean
    }
    private external fun exchange(base: String, source: String, name: String, mode: Int): Int
    private external fun status(): String?
    private val worker = Executors.newSingleThreadScheduledExecutor()
    private val clock = Executors.newSingleThreadScheduledExecutor()
    private val base by lazy { transferBase }
    private val root by lazy { File(base,"transfers") }
    private val notices by lazy { getSystemService(NotificationManager::class.java) }
    // Solo el ejecutor de trabajo programa sondeos. Un envío nuevo adelanta el siguiente.
    private var nextPoll: java.util.concurrent.ScheduledFuture<*>? = null
    private val main = Handler(Looper.getMainLooper())
    private var waitingNotice = false
    private var uploadCount = 0
    private var failedCount = 0
    private val staging = java.util.concurrent.atomic.AtomicInteger()
    private var lastNotice = ""
    private var completedAt = 0L
    @Volatile private var stopped = false
    override fun onBind(intent: Intent?) = null

    private fun notification(message: String): Notification {
        val stop = PendingIntent.getService(this,0, Intent(this,TransferService::class.java).setAction("stop"),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        return NotificationCompat.Builder(this,CHANNEL).setSmallIcon(android.R.drawable.stat_sys_upload)
            .setContentTitle("Very Sticky Notes · Archivos").setContentText(message)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).setOnlyAlertOnce(true)
            .setOngoing(true).setSilent(true).addAction(0,"Detener",stop).build()
    }
    private fun update(msg: String) {
        if (stopped || lastNotice == msg) return
        lastNotice = msg
        notices.notify(NOTICE,notification(msg))
    }
    private fun uploadResult(message: String) {
        transferPrefs().edit().putString("lastUpload", message).apply()
        update(message)
        main.post { Toast.makeText(applicationContext, message, Toast.LENGTH_LONG).show() }
    }

    private fun hasUploads() = File(root, "out").listFiles()?.any { it.extension == "job" } == true

    override fun onCreate() {
        super.onCreate()
        if (Build.VERSION.SDK_INT >= 26) notices.createNotificationChannel(
            NotificationChannel(CHANNEL,"Transferencias",NotificationManager.IMPORTANCE_LOW))
        startForeground(NOTICE,notification("Buscando el PC en la red local"))
        clock.scheduleWithFixedDelay({ status()?.takeIf { it.isNotEmpty() }?.let { update(it) } },1,1,TimeUnit.SECONDS)
    }
    override fun onStartCommand(intent: Intent?,flags:Int,startId:Int):Int {
        if (intent?.action=="stop") {
            transferPrefs().edit().putBoolean("enabled",false).apply()
            stopSelf()
            return START_NOT_STICKY
        }
        val clips=intent?.clipData
        if (clips!=null) staging.incrementAndGet()
        worker.execute {
            if (clips == null) {
                if (nextPoll == null) poll()
                return@execute
            }
            try {
                if (!isPaired(base.path)) {
                    uploadResult("Vincula el celular con tu PC antes de compartir.")
                    stopSelfResult(startId)
                    return@execute
                }
                waitingNotice = false
                var errors = 0
                awake {
                    for (i in 0 until clips.itemCount) {
                        runCatching {
                            val uri = requireNotNull(clips.getItemAt(i).uri)
                            val doc = if (DocumentsContract.isTreeUri(uri)) DocumentFile.fromTreeUri(this,uri)
                                else DocumentFile.fromSingleUri(this,uri)
                            stage(requireNotNull(doc),"")
                        }.onFailure { errors++ }
                    }
                }
                if (errors > 0) {
                    uploadResult("No se pudieron preparar $errors elementos. Revisa el acceso y el espacio.")
                }
                failedCount += errors
            } finally { staging.decrementAndGet() }
            nextPoll?.cancel(false)
            poll()
        }
        return START_STICKY
    }
    private fun awake(action:()->Unit) {
        val lock=getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"VSN:transfer")
        lock.acquire(30*60*1000L)
        try { action() } finally { if (lock.isHeld) lock.release() }
    }

    // Las autorizaciones de compartir caducan. Conservar una copia privada hasta el acuse.
    private fun stage(doc: DocumentFile,prefix:String) {
        val part=(doc.name ?: "archivo").map { if (it in "\\/:*?\"<>|" || it.isISOControl()) '_' else it }.joinToString("").trimEnd(' ','.').ifEmpty { "archivo" }
        val name=prefix+part
        val children=if (doc.isDirectory) doc.listFiles() else emptyArray()
        if (children.isNotEmpty()) {
            children.forEach { stage(it,"$name/") }
            return
        }
        val file=File(File(root,"stage").apply { mkdirs() },UUID.randomUUID().toString())
        try {
            if (doc.isDirectory) check(file.mkdir())
            else requireNotNull(contentResolver.openInputStream(doc.uri)).use { input ->
                file.outputStream().use { output -> input.copyTo(output,524288); output.fd.sync() }
            }
            check(exchange(base.path,file.path,name,2)==1)
            update("En cola para el PC")
        } catch (e:Exception) { file.delete(); throw e }
    }

    private fun poll() {
        if (stopped) return
        var delay=6L
        try {
            awake {
                val upload=exchange(base.path,"","",1)
                val queued = hasUploads()
                if (upload > 0) {
                    uploadCount++
                    if (!queued) {
                        val partial = if (failedCount > 0) " · $failedCount sin preparar" else ""
                        uploadResult(if (uploadCount == 1) "Archivo recibido en el PC$partial" else "$uploadCount archivos recibidos en el PC$partial")
                        uploadCount = 0
                        waitingNotice = false
                    }
                } else if (!waitingNotice && queued) {
                    waitingNotice = true
                    uploadResult(when (upload) {
                        0 -> "Envío pendiente. Comprueba la vinculación y vuelve a compartir el archivo."
                        -2 -> "Envío pendiente. Comprueba la vinculación con el PC."
                        -3 -> "En cola. Abre la app del PC en la misma red Wi-Fi."
                        -4 -> "En cola. Cierra la app del PC desde la bandeja con Salir y vuelve a abrirla."
                        else -> "Conexión interrumpida. Se reintentará el envío automáticamente."
                    })
                }
                if (!queued) failedCount = 0
                deliver()
                val enabled=receiveEnabled()
                val download=if (upload>=0 && enabled) exchange(base.path,"","",0) else minOf(upload,0)
                if (download>0) deliver()
                if (upload>0 || download>0) {
                    completedAt=SystemClock.elapsedRealtime()
                    delay=0
                }
                if (download<0) {
                    update(when(download) {
                        -2 -> "Vincula este celular con tu PC"
                        -3 -> "Esperando al PC en la red local"
                        else -> "Conexión interrumpida · se reintentará"
                    })
                    delay=12
                } else if (upload==0 && download==0) {
                    if (SystemClock.elapsedRealtime()-completedAt>5000) {
                        update("Conectado · listo para recibir")
                        if (!enabled && staging.get()==0 && !queued)
                            stopSelf()
                    }
                }
            }
        } catch (_:Exception) { update("No se pudo guardar. Revisa la carpeta y el espacio."); delay=15 }
        if (!stopped) nextPoll = worker.schedule({ poll() },delay,TimeUnit.SECONDS)
    }

    private fun deliver() {
        val inbox=File(root,"in")
        if (!inbox.isDirectory) return
        val tree=transferPrefs().getString("folder",null)?.let { requireNotNull(DocumentFile.fromTreeUri(this,Uri.parse(it))) }
        for (file in inbox.walkBottomUp()) {
            if (file==inbox) continue
            val relative=file.relativeTo(inbox)
            if (tree!=null) {
                var dir:DocumentFile=tree
                val path=if (file.isDirectory) relative else relative.parentFile
                path?.path?.split('/')?.forEach { part ->
                    dir=dir.findFile(part) ?: requireNotNull(dir.createDirectory(part))
                    check(dir.isDirectory)
                }
                if (file.isFile) {
                    val out=requireNotNull(dir.createFile("application/octet-stream",file.name))
                    try { copy(file,out.uri) } catch(e:Exception){out.delete();throw e}
                }
            } else if (Build.VERSION.SDK_INT>=29) {
                if (file.isFile) {
                    val values=ContentValues().apply {
                        put(MediaStore.MediaColumns.DISPLAY_NAME,file.name)
                        put(MediaStore.MediaColumns.MIME_TYPE,"application/octet-stream")
                        put(MediaStore.MediaColumns.RELATIVE_PATH,"Download/Very Sticky Notes/"+relative.parent.orEmpty())
                        put(MediaStore.MediaColumns.IS_PENDING,1)
                    }
                    val uri=requireNotNull(contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI,values))
                    try {
                        copy(file,uri)
                        values.clear()
                        values.put(MediaStore.MediaColumns.IS_PENDING,0)
                        check(contentResolver.update(uri,values,null,null)>0)
                    } catch(e:Exception){contentResolver.delete(uri,null,null);throw e}
                }
            } else {
                val dest=File(requireNotNull(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)),relative.path)
                if(file.isDirectory) dest.mkdirs() else {
                    dest.parentFile?.mkdirs()
                    var target=dest
                    var n=1
                    while(target.exists()) target=File(dest.parentFile,"${n++}-${dest.name}")
                    file.copyTo(target)
                }
            }
            check(file.delete())
        }
    }
    private fun copy(file:File,uri:Uri) {
        requireNotNull(contentResolver.openOutputStream(uri,"w")).use { output ->
            file.inputStream().use { input -> check(input.copyTo(output,524288)==file.length()) }
        }
    }
    override fun onDestroy() {
        stopped=true
        worker.shutdownNow()
        clock.shutdownNow()
        super.onDestroy()
    }
}
