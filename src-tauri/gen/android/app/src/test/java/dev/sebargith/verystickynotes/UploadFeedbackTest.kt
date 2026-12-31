package dev.sebargith.verystickynotes

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class UploadFeedbackTest {
    @Test fun aSingleAcknowledgementIsConfirmedOnce() {
        val feedback = UploadFeedback()
        feedback.newRequest()
        assertEquals("El PC recibió el envío", feedback.afterExchange(1, false))
        assertNull(feedback.afterExchange(0, false))
        assertNull(feedback.afterExchange(-3, false))
    }

    @Test fun onlyOneConfirmationAfterSeveralFiles() {
        val feedback = UploadFeedback()
        feedback.newRequest()
        assertNull(feedback.afterExchange(1, true))
        assertNull(feedback.afterExchange(1, true))
        assertEquals("El PC recibió 3 envíos", feedback.afterExchange(1, false))
    }

    @Test fun pendingAndRetriesNeverCountAsDelivery() {
        for (code in listOf(0, -1, -2, -3, -4)) {
            val feedback = UploadFeedback()
            val pending = requireNotNull(feedback.afterExchange(code, true))
            check(!pending.contains("recibió"))
            assertNull(feedback.afterExchange(code, true))
            assertEquals("El PC recibió el envío", feedback.afterExchange(1, false))
        }
    }

    @Test fun partialAcknowledgementDoesNotClaimTheWholeQueue() {
        val feedback = UploadFeedback()
        assertNull(feedback.afterExchange(1, true))
        assertEquals("El PC recibió el envío · Quedan envíos pendientes", feedback.afterExchange(-1, true))
        assertNull(feedback.afterExchange(-1, true))
        assertEquals("El PC recibió el envío", feedback.afterExchange(1, false))
    }

    @Test fun preparationErrorsAreLimitedToTheAffectedBatch() {
        val feedback = UploadFeedback()
        feedback.newRequest(preparationErrors = 2)
        assertEquals("El PC recibió el envío · 2 sin preparar", feedback.afterExchange(1, false))
        feedback.newRequest()
        assertEquals("El PC recibió el envío", feedback.afterExchange(1, false))
    }
}
