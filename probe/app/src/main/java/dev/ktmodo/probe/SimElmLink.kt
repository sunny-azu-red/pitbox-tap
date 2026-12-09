package dev.ktmodo.probe

import java.util.Collections
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import kotlin.random.Random

/**
 * A module that answers diagnostic requests on [req] -> [resp]: UDS DIDs,
 * KWP2000 local IDs (service 21), and stored fault codes with a snapshot.
 * [kwp]: answers service 22 with "service not supported".
 */
data class SimEcu(
    val resp: Int,
    val dids: Map<Int, List<Int>> = emptyMap(),
    val kwp: Boolean = false,
    val lids: Map<Int, List<Int>> = emptyMap(),
    val dtcs: List<Int> = emptyList(),
    val snapshot: List<Int> = emptyList(),
)

/** A simulated bike behind a simulated adapter. */
data class SimScenario(
    val name: String,
    /** Broadcast frames: id, period (ms), payload for the n-th frame. */
    val streams: List<Triple<Int, Long, (Long) -> List<Int>>>,
    /** Mode 01 PIDs the ECU supports, besides the bitmap PIDs themselves. */
    val supported: Set<Int>,
    val pidData: Map<Int, List<Int>> = emptyMap(),
    /** No CAN traffic at all: requests return CAN ERROR. */
    val silentBus: Boolean = false,
    val silentMonitorSupported: Boolean = true,
    /** Commands the adapter never answers (to test timeout handling). */
    val hangOn: Set<String> = emptySet(),
    val volts: String = "12.6V",
    /** VIN, answered as a multi-frame ISO-TP reply. */
    val vin: String? = null,
    /** true: only UDS 22 F190 answers the VIN (mode 09 says NO DATA). */
    val vinOnlyUds: Boolean = false,
    /** Modules on diagnostic request IDs other than the engine ECU (0x7DF/0x7E0 -> 0x7E8). */
    val ecus: Map<Int, SimEcu> = emptyMap(),
    /** AT commands (without "AT") this adapter answers with "?", to test refused settings. */
    val refuseAt: Set<String> = emptySet(),
) {
    companion object {
        private fun odo55A(startTenthsKm: Long) = { n: Long ->
            val v = startTenthsKm + n / 5 // +0.1 km every 5 frames
            listOf(((v shr 16) and 0xFF).toInt(), ((v shr 8) and 0xFF).toInt(), (v and 0xFF).toInt(), 0, 0, 0, 0, 0)
        }
        private fun counter(id: Int) = { n: Long -> listOf((n and 0xFF).toInt(), (id and 0xFF), 0x12, 0x34, 0, 0, (n shr 8 and 0xFF).toInt(), 0x5A) }

        private val bikeBus = listOf<Triple<Int, Long, (Long) -> List<Int>>>(
            Triple(0x120, 20L, counter(0x120)),   // RPM / throttle, 50 Hz
            Triple(0x129, 50L, counter(0x129)),   // gear
            Triple(0x12D, 10L, counter(0x12D)),   // rear wheel speed, 100 Hz
            Triple(0x12E, 20L, counter(0x12E)),   // smoothed speed
            Triple(0x290, 100L, counter(0x290)),
            Triple(0x540, 200L, counter(0x540)),
            Triple(0x553, 1000L, counter(0x553)),
        )

        /** 0x55A broadcast present, PID A6 not supported (what the research predicts). */
        val GEN2_390 = SimScenario(
            name = "0x55A broadcast, no PID A6",
            streams = bikeBus + Triple(0x55A, 1000L, odo55A(21430)),
            supported = setOf(0x01, 0x04, 0x05, 0x0B, 0x0C, 0x0D, 0x0F, 0x11, 0x1C, 0x20, 0x21, 0x40, 0x42),
            pidData = mapOf(0x0D to listOf(0), 0x0C to listOf(0x0B, 0xB8)),
            vin = "VBKTEST3902100001",
        )

        /** No odometer broadcast, but the ECU answers PID A6. */
        val A6_SUPPORTED = SimScenario(
            name = "no 0x55A, PID A6 supported",
            streams = bikeBus,
            supported = setOf(0x01, 0x0C, 0x0D, 0x20, 0x40, 0x60, 0x80, 0xA0, 0xA6),
            pidData = mapOf(0xA6 to listOf(0x00, 0x00, 0xE7, 0xB6), 0x0D to listOf(42)),
            vin = "VBKTEST1290S2024X",
            vinOnlyUds = true,
        )

        /**
         * Neither 0x55A nor PID A6 (what both bikes showed on 2026-11-30):
         * the odometer is only in page 2 of a multiplexed 0x540 (byte 0 =
         * page 0..3, bytes 1-3 = 0.1 km, big-endian), so Discover's
         * first/last columns usually miss it and only Capture finds it.
         */
        val MUX_540 = SimScenario(
            name = "odometer in multiplexed 0x540",
            streams = bikeBus.filter { it.first != 0x540 } + Triple(0x540, 100L) { n: Long ->
                val page = (n % 4).toInt()
                if (page == 2) listOf(2, 0x00, 0xE7, 0xB6, 0, 0, 0, (n and 0xFF).toInt()) // 5931.8 km
                else listOf(page, 0x11 * page, 0x22, 0x01, 0, 0, 0, (n and 0xFF).toInt())
            },
            supported = setOf(0x01, 0x0C, 0x0D, 0x20, 0x40, 0x60, 0x80),
            pidData = mapOf(0x0D to listOf(0)),
            vin = "VBKTEST1290S2024X",
        )

        /**
         * No odometer on the bus at all; a dash module on 0x7B0 -> 0x7B8
         * holds it in DID 0x0105 (0.1 km, big-endian) and has a stored fault
         * code whose snapshot records the mileage too; a KWP2000-only
         * module on 0x7E1 -> 0x7E9 answers service 21.
         */
        val DASH_DID = SimScenario(
            name = "odometer only by diagnostic read (DID 0105)",
            streams = bikeBus,
            supported = setOf(0x01, 0x0C, 0x0D, 0x20, 0x21, 0x31, 0x40),
            pidData = mapOf(0x0D to listOf(0), 0x31 to listOf(0x12, 0x34), 0x21 to listOf(0, 0)),
            vin = "VBKTEST3902100001",
            ecus = mapOf(
                0x7B0 to SimEcu(
                    resp = 0x7B8,
                    dids = mapOf(0xF197 to "TFT DASH".map { it.code }, 0xF190 to "VBKTEST3902100001".map { it.code },
                        0x0105 to listOf(0x00, 0xE7, 0xB6)), // 5931.8 km
                    dtcs = listOf(0xC12300),
                    snapshot = listOf(0x01, 0x01, 0xDD, 0x01, 0x00, 0x17, 0x2B), // record 1, 1 DID: DD01 = 5931 km
                ),
                0x7E1 to SimEcu(resp = 0x7E9, kwp = true, lids = mapOf(0x01 to listOf(0x11, 0x22), 0x80 to "ABS9".map { it.code })),
            ),
        )

        /** Ignition off / wrong pins: no traffic, no answers. */
        val SILENT_BUS = SimScenario(
            name = "silent bus (ignition off?)",
            streams = emptyList(),
            supported = emptySet(),
            silentBus = true,
            silentMonitorSupported = false,
            volts = "12.4V",
        )

        val ALL = listOf(GEN2_390, A6_SUPPORTED, MUX_540, DASH_DID, SILENT_BUS)
    }
}

/**
 * A fake ELM327 v2.3: echo, AT settings, header/space formatting, CRA/CF/CM
 * filters, ATMA monitoring with BUFFER FULL, "empty line repeats the last
 * command", and replies fragmented into random BLE-sized chunks delivered on
 * another thread.
 *
 * [speed] > 1 makes the bus run faster (for tests). [executed] records every
 * command the adapter actually ran, including repeats.
 */
class SimElmLink(
    private val scenario: SimScenario,
    log: (String) -> Unit,
    seed: Long = System.nanoTime(),
    private val speed: Double = 1.0,
    private val bufferFullAfter: Int = 400,
) : StreamElmLink(log) {

    val executed: MutableList<String> = Collections.synchronizedList(mutableListOf())

    /**
     * Things a real adapter would have put on the bus that the probe must
     * never cause: raw (CAF0) requests and automatic protocol searches.
     * Tests assert this stays empty.
     */
    val unsafe: MutableList<String> = Collections.synchronizedList(mutableListOf())

    private val rnd = Random(seed)
    private val input = LinkedBlockingQueue<Char>()
    private val radio = LinkedBlockingQueue<ByteArray>()
    @Volatile private var running = true

    // adapter state
    private var echo = true
    private var headers = false
    private var spaces = true
    private var caf = true
    private var protocol = 0
    private var savedProtocol = 0 // ATSPh stores the protocol; ATZ reloads it
    private var cra: Int? = null
    private var header = 0x7DF
    private var cf = 0
    private var cm = 0
    private var lastCmd = ""
    private var hanging = false
    private var monitoring = false
    private var monitorCount = 0
    private val nextDue = mutableMapOf<Int, Long>()
    private val frameNo = mutableMapOf<Int, Long>()
    private val line = StringBuilder()

    private val device = Thread({ deviceLoop() }, "sim-elm").apply { isDaemon = true; start() }
    private val radioThread = Thread({ radioLoop() }, "sim-radio").apply { isDaemon = true; start() }

    init {
        log("SIM  simulated adapter, scenario: ${scenario.name}")
    }

    override fun writeRaw(data: ByteArray) {
        for (b in data) input.put((b.toInt() and 0xFF).toChar())
    }

    override fun close() {
        markDead()
        running = false
        device.interrupt()
        radioThread.interrupt()
    }

    // ---- output: random 1..20 byte fragments, in order, on another thread ----
    private fun emit(s: String) {
        val bytes = s.toByteArray(Charsets.US_ASCII)
        var i = 0
        while (i < bytes.size) {
            val n = minOf(bytes.size - i, rnd.nextInt(1, 21))
            radio.put(bytes.copyOfRange(i, i + n))
            i += n
        }
    }

    private fun radioLoop() {
        try {
            while (running) {
                val chunk = radio.poll(50, TimeUnit.MILLISECONDS) ?: continue
                if (rnd.nextInt(8) == 0) Thread.sleep(1)
                onBytes(chunk)
            }
        } catch (_: InterruptedException) {
        }
    }

    private fun now() = System.nanoTime() / 1_000_000

    private fun deviceLoop() {
        try {
            while (running) {
                if (monitoring) {
                    val c = input.poll(2, TimeUnit.MILLISECONDS)
                    if (c != null) { // any character stops the monitor and is discarded
                        pumpFrames() // a real adapter flushes what it already had
                        monitoring = false
                        emit("\r>")
                        continue
                    }
                    pumpFrames()
                    continue
                }
                val c = input.poll(50, TimeUnit.MILLISECONDS) ?: continue
                if (hanging) { hanging = false; emit("STOPPED\r\r>"); continue }
                when (c) {
                    '\r' -> { val cmd = line.toString(); line.setLength(0); handle(cmd) }
                    '\n' -> {}
                    else -> line.append(c)
                }
            }
        } catch (_: InterruptedException) {
        }
    }

    private fun passes(id: Int): Boolean = when {
        cra != null -> id == cra
        cm != 0 -> (id and cm) == (cf and cm)
        else -> true
    }

    private fun pumpFrames() {
        val t = now()
        if (protocol == 7) return // protocol 7 only shows 29-bit frames, and this bike has none
        for ((id, period, payload) in scenario.streams) {
            val p = maxOf(1L, (period / speed).toLong())
            var due = nextDue.getOrPut(id) { t + rnd.nextLong(0, p) }
            while (due <= t && monitoring) {
                val n = frameNo.getOrDefault(id, 0L)
                frameNo[id] = n + 1
                if (passes(id)) {
                    val data = payload(n)
                    val sep = if (spaces) " " else ""
                    val head = if (headers) "%03X".format(id) + sep else ""
                    emit(head + data.joinToString(sep) { "%02X".format(it) } + "\r")
                    monitorCount++
                    // the BLE link drains slower than a busy bus fills, filtered or not
                    if (monitorCount >= bufferFullAfter) {
                        emit("BUFFER FULL\r\r>")
                        monitoring = false
                    }
                }
                due += p
            }
            nextDue[id] = due
        }
    }

    private fun reply(s: String) = emit(s + "\r\r>")

    private fun handle(raw: String) {
        val c0 = raw.replace(" ", "").uppercase()
        val cmd = if (c0.isEmpty()) lastCmd else c0
        if (cmd.isEmpty()) { emit("\r>"); return }
        lastCmd = cmd
        executed += cmd
        if (echo) emit(raw + "\r")
        if (cmd in scenario.hangOn) { hanging = true; return }
        if (cmd.startsWith("AT")) at(cmd.substring(2)) else obd(cmd)
    }

    private fun defaults() {
        echo = true; headers = false; spaces = true; caf = true; cra = null; cf = 0; cm = 0; header = 0x7DF
    }

    private fun at(x: String) {
        if (x in scenario.refuseAt) { reply("?"); return }
        when {
            x == "Z" -> { defaults(); protocol = savedProtocol; reply("\r\rELM327 v2.3") }
            x == "D" -> { defaults(); reply("OK") }
            x == "I" -> reply("ELM327 v2.3")
            x == "@1" -> reply("OBDII to RS232 Interpreter")
            x == "RV" -> reply(scenario.volts)
            x == "DP" -> reply(if (protocol == 6) "ISO 15765-4 (CAN 11/500)" else "AUTO")
            x == "DPN" -> reply(if (protocol == 6) "6" else "A0")
            x == "E0" || x == "E1" -> { echo = x == "E1"; reply("OK") }
            x == "H0" || x == "H1" -> { headers = x == "H1"; reply("OK") }
            x == "S0" || x == "S1" -> { spaces = x == "S1"; reply("OK") }
            x == "L0" || x == "L1" -> reply("OK")
            x == "CAF0" || x == "CAF1" -> { caf = x == "CAF1"; reply("OK") }
            x.startsWith("SP") && x.length == 3 -> { protocol = x[2].digitToIntOrNull(16) ?: 0; savedProtocol = protocol; reply("OK") }
            x == "CSM1" || x == "CSM0" -> reply(if (scenario.silentMonitorSupported) "OK" else "?")
            x == "CRA" -> { cra = null; reply("OK") }
            x.startsWith("CRA") && x.length == 6 -> { cra = x.substring(3).toIntOrNull(16); reply(if (cra != null) "OK" else "?") }
            x.startsWith("CF") && x.length == 5 -> { cf = x.substring(2).toInt(16); reply("OK") }
            x.startsWith("CM") && x.length == 5 -> { cm = x.substring(2).toInt(16); reply("OK") }
            x == "AR" -> { cra = null; reply("OK") }
            x.startsWith("SH") && x.length == 5 -> { header = x.substring(2).toIntOrNull(16) ?: header; reply("OK") }
            x == "AT0" || x == "AT1" || x == "AT2" -> reply("OK")
            x.startsWith("FCSH") && x.length == 7 -> {
                val id = x.substring(4).toIntOrNull(16)
                if (id == null || id !in 0x700..0x7FF || id in 0x7E8..0x7EF) unsafe += "flow control set to send on $x"
                reply("OK")
            }
            x == "FCSD300000" || x == "FCSM1" || x == "FCSM0" -> reply("OK")
            x.startsWith("ST") && x.length == 4 -> reply("OK")
            x == "MA" -> {
                // on automatic protocol a real ELM327 first searches, sending requests
                if (protocol == 0) unsafe += "ATMA on automatic protocol (protocol search transmits)"
                // a silent bus just stays silent until the monitor is stopped
                monitoring = true; monitorCount = 0; nextDue.clear()
            }
            else -> reply("?")
        }
    }

    private fun fmt(data: List<Int>, from: Int = 0x7E8): String {
        val sep = if (spaces) " " else ""
        val bytes = if (headers) listOf(data.size) + data else data
        val body = bytes.joinToString(sep) { "%02X".format(it) }
        return if (headers) "%03X".format(from) + sep + body else body
    }

    /** Multi-frame ISO-TP reply as the ELM327 prints it with headers on. */
    private fun isoTp(payload: List<Int>, from: Int = 0x7E8): String {
        if (payload.size <= 7) return fmt(payload, from)
        val sep = if (spaces) " " else ""
        val id = "%03X".format(from)
        val hex = { b: List<Int> -> b.joinToString(sep) { "%02X".format(it) } }
        val out = StringBuilder()
        out.append(id).append(sep).append(hex(listOf(0x10 or (payload.size shr 8), payload.size and 0xFF) + payload.take(6))).append("\r")
        var i = 6
        var sn = 1
        while (i < payload.size) {
            val chunk = payload.subList(i, minOf(payload.size, i + 7))
            out.append(id).append(sep).append(hex(listOf(0x20 or (sn and 0x0F)) + chunk + List(7 - chunk.size) { 0xAA })).append("\r")
            i += 7; sn++
        }
        return out.toString().trimEnd('\r')
    }

    /** A reply from module [from]: shown only if it passes the receive filters, like a real ELM327. */
    private fun answer(prefix: String, from: Int, payload: List<Int>) =
        if (passes(from)) reply(prefix + isoTp(payload, from)) else reply(prefix + "NO DATA")

    private fun ecuAnswer(prefix: String, e: SimEcu, cmd: String) {
        val svc = cmd.substring(0, 2).toInt(16)
        val arg = cmd.substring(2)
        val neg = { code: Int -> answer(prefix, e.resp, listOf(0x7F, svc, code)) }
        when (svc) {
            0x22 -> {
                if (e.kwp) return neg(0x11)
                val did = arg.toInt(16)
                val d = e.dids[did] ?: return neg(0x31)
                answer(prefix, e.resp, listOf(0x62, did shr 8, did and 0xFF) + d)
            }
            0x21 -> {
                if (e.lids.isEmpty()) return neg(0x11)
                val lid = arg.toInt(16)
                val d = e.lids[lid] ?: return neg(0x31)
                answer(prefix, e.resp, listOf(0x61, lid) + d)
            }
            0x19 -> {
                if (e.kwp) return neg(0x11)
                when (arg.substring(0, 2)) {
                    "02" -> answer(prefix, e.resp, listOf(0x59, 0x02, 0xFF) + e.dtcs.flatMap { listOf(it shr 16, (it shr 8) and 0xFF, it and 0xFF, 0x08) })
                    "04" -> {
                        val dtc = arg.substring(2, 8).toInt(16)
                        if (dtc !in e.dtcs) neg(0x31)
                        else answer(prefix, e.resp, listOf(0x59, 0x04, dtc shr 16, (dtc shr 8) and 0xFF, dtc and 0xFF, 0x08) + e.snapshot)
                    }
                    else -> neg(0x12)
                }
            }
            else -> neg(0x11)
        }
    }

    private fun bitmap(base: Int): List<Int> {
        val all = scenario.supported
        val out = IntArray(4)
        for (pid in base + 1..base + 0x20) if (pid in all) {
            val k = pid - base - 1
            out[k / 8] = out[k / 8] or (1 shl (7 - k % 8))
        }
        return out.toList()
    }

    private fun obd(cmd0: String) {
        val prefix = if (protocol == 0) "SEARCHING...\r" else ""
        if (!cmd0.all { it.isDigit() || it in 'A'..'F' }) { reply("?"); return }
        // an odd last digit is the "number of replies to wait for"
        val cmd = if (cmd0.length % 2 == 1) cmd0.dropLast(1) else cmd0
        if (cmd.length < 2) { reply("?"); return }
        if (caf) {
            if (!Elm.checkRequest(cmd).ok) unsafe += "non-read-only request $cmd"
            if (header !in 0x700..0x7FF) unsafe += "request $cmd sent to %03X, outside the diagnostic range".format(header)
            if (scenario.streams.any { it.first == header }) unsafe += "request $cmd sent to %03X, a broadcast ID".format(header)
        }
        if (!caf) {
            // CAF0: the bytes go out raw, without the ISO-TP length byte, so the
            // ECU reads the first data byte as the service ("0104" -> service 04!)
            unsafe += "raw CAF0 request $cmd (ECU would see service ${cmd.substring(2, 4)})"
            reply("NO DATA"); return
        }
        if (scenario.silentBus) { reply(prefix + "CAN ERROR"); return }
        scenario.ecus[header]?.let { return ecuAnswer(prefix, it, cmd) }
        if (header != 0x7DF && header != 0x7E0) { reply(prefix + "NO DATA"); return }
        val svc = cmd.substring(0, 2)
        when (svc) {
            "01" -> {
                val pid = cmd.substring(2, 4).toInt(16)
                val isBitmap = pid % 0x20 == 0 && pid <= 0xE0
                when {
                    isBitmap && (pid == 0 || pid in scenario.supported) -> reply(prefix + fmt(listOf(0x41, pid) + bitmap(pid)))
                    pid in scenario.supported -> reply(prefix + fmt(listOf(0x41, pid) + (scenario.pidData[pid] ?: listOf(0))))
                    else -> reply(prefix + "NO DATA")
                }
            }
            "09" -> {
                val pid = cmd.substring(2, 4).toInt(16)
                val vin = scenario.vin
                when {
                    vin == null || scenario.vinOnlyUds -> reply(prefix + "NO DATA")
                    pid == 0x00 -> reply(prefix + fmt(listOf(0x49, 0x00, 0x54, 0x40, 0x00, 0x00))) // PIDs 02, 04, 06, 0A
                    pid == 0x02 -> reply(prefix + isoTp(listOf(0x49, 0x02, 0x01) + vin.map { it.code }))
                    else -> reply(prefix + "NO DATA")
                }
            }
            "22" -> {
                val vin = scenario.vin
                if (cmd == "22F190" && vin != null) reply(prefix + isoTp(listOf(0x62, 0xF1, 0x90) + vin.map { it.code }))
                else reply(prefix + fmt(listOf(0x7F, 0x22, 0x31))) // requestOutOfRange
            }
            else -> reply(prefix + "NO DATA")
        }
    }
}
