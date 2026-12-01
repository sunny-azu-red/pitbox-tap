package dev.ktmodo.probe

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Collections

/**
 * End-to-end: the real Probe + StreamElmLink framing against the simulated
 * ELM327 (fragmented replies, echo, filters, BUFFER FULL, timeouts).
 * The bus runs 10x faster than real time so the tests stay short.
 */
class ProbeSimTest {
    private fun <T> withSim(s: SimScenario, bufferFullAfter: Int = 400, block: (Probe, SimElmLink, List<String>) -> T): T {
        val logs = Collections.synchronizedList(mutableListOf<String>())
        val sim = SimElmLink(s, { logs += it }, seed = 7, speed = 10.0, bufferFullAfter = bufferFullAfter)
        try {
            return block(Probe(sim) { logs += it }, sim, logs)
        } finally {
            sim.close()
        }
    }

    private fun isBusRequest(c: String) = !c.startsWith("AT")

    @Test fun `Gen-2 style bike - odometer from the 0x55A broadcast, passively`() = withSim(SimScenario.GEN2_390) { p, sim, _ ->
        val info = p.init()
        assertTrue(info.ok)
        assertTrue(info.silentMonitor)
        assertTrue(info.protocol.contains("CAN 11/500"))

        val seen = mutableListOf<Double>()
        val r = p.listen55A(2_000) { seen += it }
        assertTrue("frames: ${r.frames}", r.frames >= 10)
        assertEquals(2143.0, r.firstKm!!, 0.5)
        assertTrue(r.lastKm!! >= r.firstKm!!)
        assertEquals(r.frames, seen.size)

        val d = p.discoverIds(300)
        for (id in listOf(0x120, 0x12D, 0x290, 0x55A)) assertTrue("missing %03X".format(id), id in d.ids)
        assertTrue(d.ids.keys.all { it in setOf(0x120, 0x129, 0x12D, 0x12E, 0x290, 0x540, 0x553, 0x55A) })

        // everything so far was passive: adapter commands only
        val sent = sim.executed.toList()
        assertTrue("bus request during a passive step: ${sent.filter(::isBusRequest)}", sent.none(::isBusRequest))

        val sup = p.supportedPids()
        assertTrue(0x0D in sup)
        assertFalse(0xA6 in sup)
        val a6 = p.readPid(0xA6)
        assertFalse(a6.ok)
        assertEquals("NO DATA", a6.text)
        assertEquals("0 km/h", p.readPid(0x0D).text)
        val vin = p.readVin()
        assertTrue(vin.ok)
        assertEquals("VBKTEST3902100001", vin.text)
    }

    @Test fun `VIN only through UDS 22 F190`() = withSim(SimScenario.A6_SUPPORTED) { p, sim, _ ->
        p.init()
        val vin = p.readVin()
        assertTrue(vin.ok)
        assertEquals("VBKTEST1290S2024X", vin.text)
        assertTrue("0902" in sim.executed && "22F190" in sim.executed)
    }

    @Test fun `run all - one summary that pairs the odometer with the VIN`() = withSim(SimScenario.GEN2_390) { p, sim, logs ->
        val s = p.runAll("390-2021", listenMs = 1_500, perBucketMs = 150)
        assertEquals(2143.0, s.odo55A!!, 0.5)
        assertFalse(s.a6Supported)
        assertEquals("VBKTEST3902100001", s.vin.text)
        val summary = logs.last { it.startsWith("SUMMARY") }
        assertTrue(summary, summary.contains("bike=390-2021") && summary.contains("VIN=VBKTEST3902100001") && summary.contains("0x55A=2143"))
        // the passive part ran before the first bus request
        val firstRequest = sim.executed.indexOfFirst { !it.startsWith("AT") }
        assertTrue(sim.executed.subList(0, firstRequest).contains("ATMA"))
        // and every bus request was a read-only one
        assertTrue(sim.executed.filter { !it.startsWith("AT") }.all { Elm.checkManual(it).ok })
    }

    @Test fun `bike without a broadcast but with PID A6`() = withSim(SimScenario.A6_SUPPORTED) { p, sim, _ ->
        assertTrue(p.init().ok)
        assertEquals(0, p.listen55A(1_000).frames)
        val sup = p.supportedPids()
        assertTrue("A6 not found in $sup", 0xA6 in sup)
        val r = p.readPid(0xA6)
        assertTrue(r.ok)
        assertEquals(5931.8, r.km!!, 1e-9)
        // only standard mode 01 requests ever reached the bus
        assertTrue(sim.executed.filter(::isBusRequest).all { it.startsWith("01") })
    }

    @Test fun `multiplexed odometer - Capture finds the page Discover misses, passively`() = withSim(SimScenario.MUX_540) { p, sim, logs ->
        p.init()
        val r = p.captureIds(perIdMs = 400, dashKm = 5931.0) // runs Discover first
        val c = r.ids.getValue(0x540)
        assertTrue("pages: ${c.payloads.keys}", c.payloads.keys.map { it[0] }.toSet() == setOf(0, 1, 2, 3))
        assertTrue("hits: ${r.hits}", r.hits.any { it.id == 0x540 && it.start == 1 && it.width == 3 && it.bigEndian && it.unit == "0.1 km" })
        assertTrue(logs.any { it.startsWith("   candidate 540 bytes 1-3 big-endian, 0.1 km") })
        // one filtered monitor per ID, and nothing but adapter commands
        assertEquals(16 + r.ids.size, sim.executed.count { it == "ATMA" })
        assertTrue(sim.executed.none(::isBusRequest))
        assertTrue(sim.unsafe.isEmpty())
    }

    @Test fun `run all with the dash km reports the candidates in the summary`() = withSim(SimScenario.MUX_540) { p, _, logs ->
        val s = p.runAll("1290-2024", listenMs = 300, perBucketMs = 150, perIdMs = 300, dashKm = 5931.0)
        assertTrue(s.kmHits.any { it.id == 0x540 })
        val summary = logs.last { it.startsWith("SUMMARY") }
        assertTrue(summary, Regex("dash=5931.0 km, [1-9]\\d* candidate").containsMatchIn(summary))
    }

    @Test fun `diagnostic scan finds the modules and the odometer DID, read-only`() = withSim(SimScenario.DASH_DID) { p, sim, logs ->
        p.init()
        p.discoverIds(150)
        val r = p.diagScan(5931.0, ranges = listOf(0x0100..0x010F, 0xDD00..0xDD03))
        val pairs = r.ecus.map { it.req to it.resp }.toSet()
        assertTrue("modules: ${r.ecus}", setOf(0x7B0 to 0x7B8, 0x7E0 to 0x7E8, 0x7E1 to 0x7E9).all { it in pairs })
        assertFalse(r.ecus.first { it.req == 0x7E1 }.uds) // KWP2000 only
        assertTrue("hits: ${r.hits}", r.hits.any { it.first.request == "220105" && it.second.unit == "0.1 km" })
        assertTrue("snapshot: ${r.hits}", r.hits.any { it.first.request.startsWith("1904") })
        assertTrue(r.reads.any { it.ecu.req == 0x7E1 && it.request == "2101" })
        assertTrue(r.reads.any { it.request == "22F197" && Elm.ascii(it.payload).contains("TFT DASH") })
        assertTrue(logs.any { it.contains("ODOMETER CANDIDATE") })
        // flow control goes to the module's own request ID
        assertTrue(sim.executed.containsAll(listOf("ATFCSH7B0", "ATFCSD300000", "ATFCSM1")))
        assertTrue("unsafe: ${sim.unsafe}", sim.unsafe.isEmpty())
        // every bus request was read-only, and none went to a broadcast ID
        assertTrue(sim.executed.filter(::isBusRequest).all { Elm.checkRequest(it).ok })
    }

    @Test fun `deep scan - every passive step, then diagnostics, one summary`() = withSim(SimScenario.MUX_540) { p, sim, logs ->
        val s = p.deepScan("1290-2024", 5931.0, bucketMs = 200, didRanges = listOf(0xF190..0xF191), extMs = 300, captureMinMs = 300, captureMaxMs = 600)
        assertTrue(s.found.toString(), s.found.any { it.startsWith("broadcast 540") })
        assertEquals(7, s.ids)
        assertEquals(0, s.ext)
        assertTrue(s.vin.ok)
        val summary = logs.last { it.startsWith("DEEP SUMMARY") }
        assertTrue(summary, summary.contains("bike=1290-2024") && summary.contains("dash=5931 km") && Regex("candidates=[1-9]").containsMatchIn(summary))
        // passive before the first bus request, and nothing unsafe at all
        val firstRequest = sim.executed.indexOfFirst(::isBusRequest)
        assertTrue(sim.executed.subList(0, firstRequest).count { it == "ATMA" } > 16)
        assertTrue("unsafe: ${sim.unsafe}", sim.unsafe.isEmpty())
    }

    @Test fun `long discover splits a busy bucket until the slow IDs show`() = withSim(SimScenario.GEN2_390, bufferFullAfter = 30) { p, sim, _ ->
        p.init()
        val d = p.discoverIds(400, split = true)
        assertTrue(d.bufferFull > 0)
        assertTrue(sim.executed.count { it == "ATMA" } > 16)
        for (id in listOf(0x120, 0x129, 0x12D, 0x12E, 0x290, 0x540, 0x553, 0x55A)) assertTrue("missing %03X".format(id), id in d.ids)
    }

    @Test fun `Stop ends the deep scan cleanly with its summary`() = withSim(SimScenario.DASH_DID) { p, _, logs ->
        Thread { Thread.sleep(1_500); p.requestStop() }.start()
        val s = p.deepScan("390-2021", 27138.0, bucketMs = 300, extMs = 300, captureMinMs = 300, captureMaxMs = 600)
        assertTrue(logs.any { it.contains("stopped by the user") })
        assertTrue(logs.any { it.startsWith("DEEP SUMMARY") })
        assertNotNull(s)
        p.clearStop()
        assertTrue(p.cmd("ATI").any { it.contains("ELM327") }) // the link still works
    }

    @Test fun `key cycle and watch - prompts, passive capture, then re-reads`() = withSim(SimScenario.DASH_DID) { p, sim, _ ->
        p.init()
        p.discoverIds(100)
        val prompts = mutableListOf<String>()
        p.keyCycle(offMs = 300, onMs = 400) { main, _ -> prompts += main }
        assertEquals(6, prompts.size)
        assertTrue(sim.executed.none(::isBusRequest))
        p.diagScan(5931.0, ranges = listOf(0x0105..0x0105))
        p.watch(1_500, 5931.0, p.lastDiag!!.hits.map { it.first }.distinct())
        assertTrue(sim.executed.count { it.startsWith("220105") } >= 2) // the sweep, then the watch
        assertTrue("unsafe: ${sim.unsafe}", sim.unsafe.isEmpty())
    }

    @Test fun `review R4 - an adapter that refuses ATCAF1 never gets a request, and the deep scan goes on`() =
        withSim(SimScenario.DASH_DID.copy(refuseAt = setOf("CAF1"))) { p, sim, logs ->
            assertTrue(p.manual("0104").first().startsWith("REFUSED")) // would be service 04 (Clear DTCs) if sent raw
            p.deepScan("390-2021", 5931.0, bucketMs = 150, didRanges = listOf(0x0105..0x0105), extMs = 200, captureMinMs = 200, captureMaxMs = 300)
            assertTrue(sim.executed.none(::isBusRequest))
            assertTrue(logs.count { it.contains("going on with the next step") } >= 3)
            assertTrue(logs.any { it.startsWith("DEEP SUMMARY") })
            assertTrue("unsafe: ${sim.unsafe}", sim.unsafe.isEmpty())
        }

    @Test fun `review R9 - Stop ends a long monitor window at once`() = withSim(SimScenario.GEN2_390) { p, _, _ ->
        p.init()
        Thread { Thread.sleep(500); p.requestStop() }.start()
        val t0 = System.nanoTime()
        try {
            p.captureIds(listOf(0x120, 0x290), perIdMs = 20_000)
            org.junit.Assert.fail("expected StopRequested")
        } catch (_: Probe.StopRequested) {
        }
        assertTrue((System.nanoTime() - t0) / 1e9 < 3.0)
        p.clearStop()
        assertTrue(p.cmd("ATI").any { it.contains("ELM327") })
    }

    @Test fun `review R1 - no diagnostic requests when Discover decoded nothing`() = withSim(SimScenario.DASH_DID) { p, sim, logs ->
        p.init()
        val r = p.diagScan(5931.0, ranges = listOf(0x0105..0x0105))
        assertTrue(r.ecus.isEmpty())
        assertTrue(sim.executed.none(::isBusRequest))
        assertTrue(logs.any { it.contains("no diagnostic requests sent") })
    }

    @Test fun `silent bus - nothing found, nothing crashes`() = withSim(SimScenario.SILENT_BUS) { p, _, _ ->
        val info = p.init()
        assertTrue(info.ok)
        assertFalse(info.silentMonitor)
        assertEquals(0, p.listen55A(500).frames)
        assertTrue(p.discoverIds(50).ids.isEmpty())
        assertTrue(p.supportedPids().isEmpty())
        assertFalse(p.readPid(0xA6).ok)
        assertFalse(p.readVin().ok)
    }

    @Test fun `unfiltered monitor hits BUFFER FULL and the link recovers`() = withSim(SimScenario.GEN2_390, bufferFullAfter = 50) { p, sim, _ ->
        p.init()
        p.cmd("ATCAF0"); p.cmd("ATCRA")
        val lines = mutableListOf<String>()
        val end = sim.monitor("ATMA", 5_000) { lines += it }
        assertEquals(MonitorEnd.ENDED_BY_ADAPTER, end)
        assertTrue(lines.any { it.startsWith("BUFFER FULL") })
        assertTrue(p.cmd("ATI").any { it.contains("ELM327") })
    }

    @Test fun `a hung command times out and the link resyncs`() = withSim(SimScenario.GEN2_390.copy(hangOn = setOf("0902"))) { p, _, logs ->
        p.init()
        val vin = p.readVin() // 0902 hangs; 22F190 still answers
        assertTrue(vin.ok)
        assertEquals("VBKTEST3902100001", vin.text)
        assertTrue(p.cmd("ATI").any { it.contains("ELM327") })
        assertTrue(logs.any { it.contains("resynced") })
    }

    @Test fun `review C1 - manual requests after Listen still go out formatted`() = withSim(SimScenario.GEN2_390) { p, sim, _ ->
        p.init()
        p.listen55A(500)
        p.manual("0104") // would be service 04 (Clear DTCs) if sent raw
        p.manual("ATCRA 55A")
        p.manual("0120")
        assertTrue("unsafe sends: ${sim.unsafe}", sim.unsafe.isEmpty())
        val i = sim.executed.lastIndexOf("0120")
        assertEquals("ATCAF1", sim.executed[i - 1])
    }

    @Test fun `review I2 - Listen and Discover without Init never search protocols`() = withSim(SimScenario.GEN2_390) { p, sim, _ ->
        // no init(): the adapter starts on automatic protocol
        assertTrue(p.listen55A(800).frames > 0)
        p.discoverIds(80)
        assertTrue("unsafe: ${sim.unsafe}", sim.unsafe.isEmpty())
        val firstMonitor = sim.executed.indexOf("ATMA")
        assertTrue(sim.executed.subList(0, firstMonitor).containsAll(listOf("ATSP6", "ATCSM1", "ATCAF0")))
        assertTrue(sim.executed.none { !it.startsWith("AT") })
    }

    @Test fun `review I1 - BUFFER FULL in every bucket never restarts a monitor or shifts replies`() =
        withSim(SimScenario.GEN2_390, bufferFullAfter = 5) { p, sim, _ ->
            p.init()
            val d = p.discoverIds(300)
            assertTrue(d.bufferFull > 0)
            assertEquals(16, sim.executed.count { it == "ATMA" }) // exactly one per bucket, never repeated
            // replies still line up with their commands afterwards
            val sup = p.supportedPids()
            assertTrue(0x0D in sup)
            assertEquals("VBKTEST3902100001", p.readVin().text)
            assertTrue(sim.unsafe.isEmpty())
        }

    @Test fun `silent bus - monitors are stopped cleanly`() = withSim(SimScenario.SILENT_BUS) { p, sim, _ ->
        p.init()
        assertEquals(MonitorEnd.TIME_UP, p.listen55A(400).end)
        assertTrue(p.cmd("ATI").any { it.contains("ELM327") })
        assertEquals(1, sim.executed.count { it == "ATMA" })
    }

    @Test fun `link lost mid-run fails fast`() = withSim(SimScenario.GEN2_390) { p, sim, _ ->
        p.init()
        Thread { Thread.sleep(300); sim.close() }.start()
        val t0 = System.nanoTime()
        try {
            p.listen55A(10_000)
            org.junit.Assert.fail("expected LinkLost")
        } catch (_: LinkLost) {
        }
        assertTrue((System.nanoTime() - t0) / 1e9 < 2.0)
    }

    @Test fun `disconnect restores the adapter's automatic protocol`() = withSim(SimScenario.GEN2_390) { p, sim, _ ->
        p.init()
        p.finish()
        assertEquals("ATSP0", sim.executed.last())
    }

    @Test fun `manual box refuses state-changing services before anything is sent`() = withSim(SimScenario.GEN2_390) { p, sim, _ ->
        p.init()
        val before = sim.executed.size
        for (c in listOf("1003", "04", "2EF19001", "3101FF00", "1101", "2701", "ATFCSD021101", "ATSH120", "ATCAF0", "ATI\r1101"))
            assertTrue(p.manual(c).first().startsWith("REFUSED"))
        assertEquals(before, sim.executed.size)
        val r = p.manual("22F190")
        assertNotNull(r.firstOrNull())
        assertEquals("22F190", sim.executed.last())
    }
}
