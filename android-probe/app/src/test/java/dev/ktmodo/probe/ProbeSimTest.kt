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

    @Test fun `silent bus - nothing found, nothing crashes`() = withSim(SimScenario.SILENT_BUS) { p, _, _ ->
        val info = p.init()
        assertTrue(info.ok)
        assertFalse(info.silentMonitor)
        assertEquals(0, p.listen55A(500).frames)
        assertTrue(p.discoverIds(50).ids.isEmpty())
        assertTrue(p.supportedPids().isEmpty())
        assertFalse(p.readPid(0xA6).ok)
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
        val vin = p.readVin()
        assertFalse(vin.ok)
        assertEquals("timeout", vin.text)
        assertTrue(p.cmd("ATI").any { it.contains("ELM327") })
        assertTrue(logs.any { it.contains("resynced") })
    }

    @Test fun `manual box refuses state-changing services before anything is sent`() = withSim(SimScenario.GEN2_390) { p, sim, _ ->
        p.init()
        val before = sim.executed.size
        for (c in listOf("1003", "04", "2EF19001", "3101FF00", "1101", "2701"))
            assertTrue(p.manual(c).first().startsWith("REFUSED"))
        assertEquals(before, sim.executed.size)
        val r = p.manual("22F190")
        assertNotNull(r.firstOrNull())
        assertEquals("22F190", sim.executed.last())
    }
}
