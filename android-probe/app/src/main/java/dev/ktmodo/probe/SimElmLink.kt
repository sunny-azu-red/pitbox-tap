package dev.ktmodo.probe

import java.util.Collections
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import kotlin.random.Random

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

        /** Ignition off / wrong pins: no traffic, no answers. */
        val SILENT_BUS = SimScenario(
            name = "silent bus (ignition off?)",
            streams = emptyList(),
            supported = emptySet(),
            silentBus = true,
            silentMonitorSupported = false,
            volts = "12.4V",
        )

        val ALL = listOf(GEN2_390, A6_SUPPORTED, MUX_540, SILENT_BUS)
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
        echo = true; headers = false; spaces = true; caf = true; cra = null; cf = 0; cm = 0
    }

    private fun at(x: String) {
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
            x.startsWith("SH") -> reply("OK")
            x == "MA" -> {
                // on automatic protocol a real ELM327 first searches, sending requests
                if (protocol == 0) unsafe += "ATMA on automatic protocol (protocol search transmits)"
                // a silent bus just stays silent until the monitor is stopped
                monitoring = true; monitorCount = 0; nextDue.clear()
            }
            else -> reply("?")
        }
    }

    private fun fmt(data: List<Int>): String {
        val sep = if (spaces) " " else ""
        val bytes = if (headers) listOf(data.size) + data else data
        val body = bytes.joinToString(sep) { "%02X".format(it) }
        return if (headers) "7E8$sep$body" else body
    }

    /** Multi-frame ISO-TP reply as the ELM327 prints it with headers on. */
    private fun isoTp(payload: List<Int>): String {
        if (payload.size <= 7) return fmt(payload)
        val sep = if (spaces) " " else ""
        val hex = { b: List<Int> -> b.joinToString(sep) { "%02X".format(it) } }
        val out = StringBuilder()
        out.append("7E8").append(sep).append(hex(listOf(0x10 or (payload.size shr 8), payload.size and 0xFF) + payload.take(6))).append("\r")
        var i = 6
        var sn = 1
        while (i < payload.size) {
            val chunk = payload.subList(i, minOf(payload.size, i + 7))
            out.append("7E8").append(sep).append(hex(listOf(0x20 or (sn and 0x0F)) + chunk + List(7 - chunk.size) { 0xAA })).append("\r")
            i += 7; sn++
        }
        return out.toString().trimEnd('\r')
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

    private fun obd(cmd: String) {
        val prefix = if (protocol == 0) "SEARCHING...\r" else ""
        if (!cmd.all { it.isDigit() || it in 'A'..'F' } || cmd.length % 2 != 0) { reply("?"); return }
        if (!caf) {
            // CAF0: the bytes go out raw, without the ISO-TP length byte, so the
            // ECU reads the first data byte as the service ("0104" -> service 04!)
            unsafe += "raw CAF0 request $cmd (ECU would see service ${cmd.substring(2, 4)})"
            reply("NO DATA"); return
        }
        if (scenario.silentBus) { reply(prefix + "CAN ERROR"); return }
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
