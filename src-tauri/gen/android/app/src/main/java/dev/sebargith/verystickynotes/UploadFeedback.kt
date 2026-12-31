package dev.sebargith.verystickynotes

// Se usa en el único trabajador de TransferService. Solo el modo 1 de exchange()
// devuelve 1 después de que el PC haya verificado y guardado el envío.
internal class UploadFeedback {
    private var confirmed = 0
    private var skipped = 0
    private var waiting = false

    fun newRequest(preparationErrors: Int = 0) {
        waiting = false
        skipped += preparationErrors
    }

    fun afterExchange(result: Int, queued: Boolean): String? {
        if (result == 1) {
            confirmed++
            // Agrupar el lote mientras avance. Si se interrumpe, informar lo ya recibido.
            if (queued) return null
        }
        val message = when {
            confirmed > 1 -> "El PC recibió $confirmed envíos"
            confirmed == 1 -> "El PC recibió el envío"
            !queued || waiting -> null
            result == 0 || result == -2 -> "Envío pendiente. Comprueba la vinculación con el PC."
            result == -3 -> "En cola. Abre la app del PC en la misma red Wi-Fi."
            result == -4 -> "En cola. Comprueba que la app del PC esté actualizada."
            else -> "Conexión interrumpida. Se reintentará el envío automáticamente."
        }
        val pending = if (confirmed > 0 && queued) " · Quedan envíos pendientes" else ""
        val partial = if (skipped > 0) " · $skipped sin preparar" else ""
        confirmed = 0
        waiting = queued
        if (!queued) skipped = 0
        return message?.let { it + pending + partial }
    }
}
