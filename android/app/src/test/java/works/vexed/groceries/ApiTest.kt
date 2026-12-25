package works.vexed.groceries

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

/** Only the app's own answer counts; a captive portal's page is a network problem (25-12-2026). */
class ApiTest {
    private val json = "application/json; charset=utf-8"
    private val page = "<!doctype html><title>Hotel Wi-Fi</title>"
    private val ok = """{"ok":true}"""

    // The parser stands in for JSONObject: the body, when it looks like an object.
    private fun answer(status: Int, type: String?, body: String) =
        Api.appAnswer(status, type, body, parse = { b -> b.takeIf { it.startsWith("{") } }, errorOf = { "unpaired" })

    private fun notOurs(status: Int, type: String?, body: String) {
        assertThrows(Api.NotOurAnswer::class.java) { answer(status, type, body) }
    }

    @Test fun jsonOkCounts() = assertEquals(ok, answer(200, json, ok))
    @Test fun htmlOkDoesNot() = notOurs(200, "text/html; charset=utf-8", page)
    @Test fun noContentTypeDoesNot() = notOurs(200, null, ok)
    @Test fun brokenJsonDoesNot() = notOurs(200, json, page)
    @Test fun redirectDoesNot() = notOurs(302, json, ok)
    @Test fun portal401IsNotUnlinked() = notOurs(401, "text/html", page)

    @Test fun our401StaysAnHttpError() {
        val e = assertThrows(Api.HttpError::class.java) { answer(401, json, """{"error":"unpaired"}""") }
        assertEquals(401, e.status)
        assertEquals("unpaired", e.code)
    }
}
