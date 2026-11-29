package dev.ktmodo.probe

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ElmTest {
    @Test fun `0x55A from the 1390 log decodes to 591_0 km`() {
        val f = Elm.parseMonitorLine("55A 00 17 16 00 00 00 00 00")!!
        assertEquals(0x55A, f.id)
        assertEquals(591.0, Elm.odometer55A(f)!!, 1e-9)
    }

    @Test fun `0x55A Gen-2 390 sample 21430 decodes to 2143_0 km`() {
        assertEquals(2143.0, Elm.odometer55A(Elm.Frame(0x55A, listOf(0x00, 0x53, 0xB6, 0, 0, 0, 0, 0)))!!, 1e-9)
    }

    @Test fun `other IDs are not an odometer`() {
        assertNull(Elm.odometer55A(Elm.parseMonitorLine("120 00 17 16 00 00 00 00 00")!!))
    }

    @Test fun `monitor parser rejects junk and 29-bit lines`() {
        assertNull(Elm.parseMonitorLine("BUFFER FULL"))
        assertNull(Elm.parseMonitorLine("18 DA F1 10 02 41 00"))
        assertNull(Elm.parseMonitorLine("OK"))
    }

    @Test fun `supported PID bitmap - the SAE example BE 1F A8 13`() {
        val s = Elm.supportedFromBitmap(0x00, listOf(0xBE, 0x1F, 0xA8, 0x13))
        assertEquals(setOf(0x01, 0x03, 0x04, 0x05, 0x06, 0x07, 0x0C, 0x0D, 0x0E, 0x0F, 0x10, 0x11, 0x13, 0x15, 0x1C, 0x1F, 0x20), s)
    }

    @Test fun `mode 01 payloads with and without headers`() {
        assertEquals(listOf(listOf(0x00, 0x00, 0xE7, 0xB6)), Elm.mode01Payloads("7E8 06 41 A6 00 00 E7 B6\r\r", 0xA6))
        assertEquals(listOf(listOf(0x2A)), Elm.mode01Payloads("41 0D 2A\r", 0x0D))
        assertEquals(2, Elm.mode01Payloads("7E8 06 41 00 BE 1F A8 13\r7E9 06 41 00 80 00 00 01\r", 0x00).size)
        assertTrue(Elm.mode01Payloads("NO DATA\r", 0xA6).isEmpty())
    }

    @Test fun `A6 odometer decode`() {
        assertEquals(5931.8, Elm.odometerA6(listOf(0x00, 0x00, 0xE7, 0xB6))!!, 1e-9)
        assertEquals(429496729.5, Elm.odometerA6(listOf(0xFF, 0xFF, 0xFF, 0xFF))!!, 1e-6)
        assertNull(Elm.odometerA6(listOf(1, 2)))
    }

    @Test fun `lines strips echo, prompt and SEARCHING`() {
        assertEquals(listOf("OK"), Elm.lines("ATE0\rOK\r\r", "ATE0"))
        assertEquals(listOf("41 00 BE 1F A8 13"), Elm.lines("SEARCHING...\r41 00 BE 1F A8 13\r\r>", "0100"))
        assertEquals("NO DATA", Elm.errorOf(Elm.lines("NO DATA\r")))
        assertEquals("?", Elm.errorOf(listOf("?")))
    }

    @Test fun `allowlist accepts read-only commands`() {
        for (c in listOf("01A6", "01 0D", "0100", "0902", "22F190", "22 F1 90", "ATSH7E0", "ATI", "ATRV", "ATCRA 55A"))
            assertTrue(c, Elm.checkManual(c).ok)
    }

    @Test fun `allowlist refuses anything that changes state`() {
        for (c in listOf(
            "04",             // clear DTCs
            "1003", "1002",   // diagnostic session control
            "1101",           // ECU reset
            "14FFFFFF",       // clear diagnostic information
            "2701",           // security access
            "2EF19001",       // write data by identifier
            "2F0101", "3101FF00", "3B01", "3D", "0A", "08",
            "22F1", "22F19001", "01", "090201",
            "ATPP0CSV23", "ATRTR", "ATFI", "ATSI", "ATMA", "ATBRD23",
            "", " ", "ZZ", "123",
        )) assertFalse("'$c' should be refused", Elm.checkManual(c).ok)
    }
}
