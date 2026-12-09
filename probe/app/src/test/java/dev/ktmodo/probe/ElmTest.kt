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

    @Test fun `ISO-TP VIN reassembly - mode 09 and UDS F190`() {
        val raw = "7E8 10 14 49 02 01 56 42 4B\r7E8 21 54 45 53 54 33 39 30\r7E8 22 32 31 30 30 30 30 31\r\r"
        val p = Elm.isoTpPayloads(raw)[0x7E8]!!
        assertEquals(20, p.size)
        assertEquals("VBKTEST3902100001", Elm.vinFrom(p))
        val uds = "7E8 10 14 62 F1 90 56 42 4B\r7E8 21 54 45 53 54 31 32 39\r7E8 22 30 53 32 30 32 34 58\r"
        assertEquals("VBKTEST1290S2024X", Elm.vinFrom(Elm.isoTpPayloads(uds)[0x7E8]!!))
    }

    @Test fun `negative responses and junk are not a VIN`() {
        val p = Elm.isoTpPayloads("7E8 03 7F 22 31\r")[0x7E8]!!
        assertNull(Elm.vinFrom(p))
        assertEquals("negative response to service 22: request out of range", Elm.negative(p))
        assertFalse(Elm.isVin("VBKTEST390210000I")) // I is not allowed
        assertFalse(Elm.isVin("SHORT"))
    }

    @Test fun `allowlist accepts read-only commands`() {
        for (c in listOf("01A6", "01 0D", "0100", "0902", "22F190", "22 F1 90", "ATSH7E0", "AT SH 7DF", "ATI", "AT@1", "ATRV", "ATDPN", "ATCRA 55A", "atcaf1", "ATZ"))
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
            // review findings: adapter-side transmit, arbitrary IDs, raw mode, monitors
            "ATFCSH7E0", "ATFCSD021101", "ATFCSM1", "ATSH120", "ATSH 7E8", "ATSH18DAF110",
            "ATCSM0", "ATCAF0", "ATSP1", "ATSP0", "ATTP6", "ATCEA", "ATCEA01", "ATMP0100", "ATDM1", "ATMR55", "ATKW0",
            // smuggled second command / control characters
            "ATI\r1101", "AT\nSI", "0100\r04", "01A6\t", "22F190;",
            "", " ", "ZZ", "123",
        )) assertFalse("'$c' should be refused", Elm.checkManual(c).ok)
    }

    @Test fun `km search finds big- and little-endian fields at each scale, within the dash rounding`() {
        val p = mapOf(
            0x310 to listOf(listOf(0xFF, 0xFF, 0x4A, 0x33, 0, 0, 0, 0)),         // 18995 km, BE
            0x450 to listOf(listOf(0, 0xFE, 0xE5, 0x02, 0, 0, 0, 0)),           // 189950 x 0.1 km, LE
            0x551 to listOf(listOf(0, 0, 0, 0, 0x01, 0x21, 0xD7, 0x38)),       // 18995000 m, BE
        )
        val hits = Elm.kmCandidates(18995.0, p)
        assertTrue(hits.toString(), hits.any { it.id == 0x310 && it.start == 2 && it.width == 2 && it.bigEndian && it.unit == "1 km" })
        assertTrue(hits.toString(), hits.any { it.id == 0x450 && it.start == 1 && !it.bigEndian && it.unit == "0.1 km" })
        assertTrue(hits.toString(), hits.any { it.id == 0x551 && it.start == 4 && it.width == 4 && it.bigEndian && it.unit == "1 m" })
        assertTrue(Elm.kmCandidates(21000.0, p).isEmpty())
    }

    @Test fun `monitor lines with spaces off, and 29-bit lines`() {
        assertEquals(Elm.Frame(0x55A, listOf(0, 0x17, 0x16, 0, 0, 0, 0, 0)), Elm.parseMonitorLine("55A0017160000000000"))
        assertEquals(Elm.Frame(0x6E2, emptyList()), Elm.parseMonitorLine("6E2"))
        assertNull(Elm.parseMonitorLine("55A001716000000000")) // even length: not an 11-bit frame
        assertNull(Elm.parseMonitorLine("STOPPED"))
        assertEquals(Elm.Frame(0x18DAF110, listOf(2, 0x41, 0), ext = true), Elm.parseMonitorLine29("18 DA F1 10 02 41 00"))
        assertEquals(Elm.Frame(0x18DAF110, listOf(2, 0x41, 0), ext = true), Elm.parseMonitorLine29("18DAF110024100"))
        assertNull(Elm.parseMonitorLine29("55A 00 17"))
    }

    @Test fun `km search also finds BCD and ASCII odometers`() {
        val bcd = Elm.kmCandidates(27138.0, mapOf(0x7B8 to listOf(listOf(0x62, 0x01, 0x05, 0x02, 0x71, 0x38))))
        assertTrue(bcd.toString(), bcd.any { it.unit == "BCD 1 km" && it.start == 3 && it.width == 3 })
        val ascii = Elm.kmCandidates(18995.0, mapOf(0x7B8 to listOf(listOf(0x62, 0x01, 0x05) + "018995".map { it.code })))
        assertTrue(ascii.toString(), ascii.any { it.unit == "ASCII 1 km" })
    }

    @Test fun `read-only request check`() {
        for (ok in listOf("22F190", "22F1901", "2101", "1A90", "1902FF", "1904C12300FF", "1906C12300FF", "0100", "0902"))
            assertTrue(ok, Elm.checkRequest(ok).ok)
        for (bad in listOf("1003", "1101", "14FFFFFF", "04", "2701", "2EF19001", "3101FF00", "23001000", "3E00", "1905", "22F1", "0902AA"))
            assertFalse(bad, Elm.checkRequest(bad).ok)
        assertTrue(Elm.checkManual("ATSH 7B0").ok)
        assertTrue(Elm.checkManual("ATCF 700").ok)
        assertFalse(Elm.checkManual("ATSH 120").ok)
        assertFalse(Elm.checkManual("ATSH 18DAF110").ok)
    }
}
