package dev.sebargith.verystickynotes

import android.content.ClipData
import android.content.Intent
import android.net.Uri
import org.junit.Test

// Solo construye Intents en memoria. Nunca arranca la Activity ni el servicio de envío.
class SharedSelectionTest {
    private val photo = Uri.parse("content://test/foto.png")
    private val doc = Uri.parse("content://test/documento.pdf")

    @Test fun selectedTextOnly() {
        val sample = "  Línea uno\n  código 🙌\n"
        val source = Intent(Intent.ACTION_PROCESS_TEXT).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_PROCESS_TEXT, sample)
            putExtra(Intent.EXTRA_PROCESS_TEXT_READONLY, false)
            putExtra(Intent.EXTRA_TEXT, "ignorar")
            putExtra(Intent.EXTRA_STREAM, photo)
        }
        check(source.sharedSelection() == SharedSelection(sample, emptyList()))
        check(!source.sharedSelection().isWebShare(source.action))
    }

    @Test fun browserPreviewIsNotAnAttachment() {
        val url = "https://example.invalid/recurso"
        val source = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, url)
            clipData = ClipData.newRawUri("vista previa", photo)
        }
        check(source.sharedSelection() == SharedSelection(url, emptyList()))
        check(source.sharedSelection().isWebShare(source.action))
        check(!source.sharedSelection().isWebShare(Intent.ACTION_SEND_MULTIPLE))
    }

    @Test fun imageWithCaption() {
        val source = Intent(Intent.ACTION_SEND).apply {
            type = "image/png"
            putExtra(Intent.EXTRA_TEXT, "Pie de foto")
            putExtra(Intent.EXTRA_STREAM, photo)
            clipData = ClipData.newRawUri("foto", photo)
        }
        check(source.sharedSelection() == SharedSelection("Pie de foto", listOf(photo)))
        check(!source.sharedSelection().isWebShare(source.action))
    }

    @Test fun multipleStreamsAndTextKeepOrder() {
        val source = Intent(Intent.ACTION_SEND_MULTIPLE).apply {
            type = "*/*"
            putCharSequenceArrayListExtra(Intent.EXTRA_TEXT, arrayListOf("Uno", "Dos"))
            putParcelableArrayListExtra(Intent.EXTRA_STREAM, arrayListOf(doc, photo, doc))
        }
        check(source.sharedSelection() == SharedSelection("Uno\nDos", listOf(doc, photo)))
    }

    @Test fun clipFallbacksAndNoEmptyMessage() {
        val source = Intent(Intent.ACTION_SEND).apply {
            clipData = ClipData.newPlainText("entrada", "Compartido")
        }
        check(source.sharedSelection() == SharedSelection("Compartido", emptyList()))
        source.clipData = ClipData.newRawUri("foto", photo)
        source.putExtra(Intent.EXTRA_TEXT, " \n ")
        check(source.sharedSelection() == SharedSelection(null, listOf(photo)))
    }

    @Test fun documentInTreeDoesNotSelectParent() {
        check(Uri.parse("content://test/tree/albums").isSelectedTree())
        check(!Uri.parse("content://test/tree/albums/document/albums%2Ffoto.png").isSelectedTree())
        check(!photo.isSelectedTree())
    }
}
