package dev.ktmodo.probe

/**
 * The probe sequences, as plain Kotlin over an [ElmLink] (no Android
 * imports). The buttons in MainActivity and the end-to-end tests call these
 * same functions.
 *
 * Passive steps (init, listen, discover) send only AT commands to the
 * adapter; ATCSM1 asks it to monitor silently (no ACKs). Request steps send
 * standard read-only OBD-II queries.
 */
class Probe(private val link: ElmLink, private val log: (String) -> Unit) {

    data class InitInfo(val ok: Boolean, val version: String, val silentMonitor: Boolean, val volts: String, val protocol: String)
    data class ListenResult(val frames: Int, val lastKm: Double?, val firstKm: Double?, val end: MonitorEnd, val otherLines: Int)
    data class IdStat(var count: Int = 0, var first: List<Int> = emptyList(), var last: List<Int> = emptyList(), var changes: Int = 0)
    data class Discovery(val ids: Map<Int, IdStat>, val seconds: Double, val bufferFull: Int)
    data class PidRead(val ok: Boolean, val text: String, val km: Double? = null)

    /** Send an AT/OBD command and return its reply lines (echo stripped). Timeouts are logged and resynced. */
    fun cmd(c: String, timeoutMs: Long = 3000): List<String> =
        try {
            Elm.lines(link.send(c, timeoutMs), c)
        } catch (e: ElmTimeout) {
            link.interrupt()
            listOf("TIMEOUT")
        }

    private fun settings() {
        cmd("ATE0"); cmd("ATL0"); cmd("ATS1"); cmd("ATH1"); cmd("ATSP6")
    }

    /** Reset and configure the adapter. Nothing is sent on the bus. */
    fun init(): InitInfo {
        log("== Init adapter (adapter commands only; nothing is sent on the bus)")
        val z = cmd("ATZ", 5000)
        settings()
        val csm = cmd("ATCSM1")
        val silent = csm.any { it == "OK" }
        if (!silent) log("!!  ATCSM1 not supported: this adapter may ACK frames while monitoring (normal for any OBD scanner)")
        val ver = cmd("ATI").joinToString(" ")
        cmd("AT@1")
        val volts = cmd("ATRV").joinToString(" ")
        val proto = cmd("ATDP").joinToString(" ")
        val ok = z.any { it.contains("ELM") } || ver.contains("ELM")
        log("== Init ${if (ok) "OK" else "FAILED"}: $ver, battery $volts, protocol $proto, silent monitor ${if (silent) "on" else "unsupported"}")
        return InitInfo(ok, ver, silent, volts, proto)
    }

    /** Listen for the dash odometer frame 0x55A only (passive). */
    fun listen55A(durationMs: Long = 15_000, onKm: (Double) -> Unit = {}): ListenResult {
        log("== Listen for 0x55A, ${durationMs / 1000.0} s (passive)")
        cmd("ATCAF0"); cmd("ATH1"); cmd("ATCRA 55A")
        var frames = 0
        var other = 0
        var first: Double? = null
        var last: Double? = null
        val end = link.monitor("ATMA", durationMs) { line ->
            val f = Elm.parseMonitorLine(line)
            val km = f?.let(Elm::odometer55A)
            if (km != null) {
                frames++
                if (first == null) first = km
                last = km
                onKm(km)
                log("    $line   -> ${"%.1f".format(km)} km")
            } else {
                other++
                log("    $line")
            }
        }
        cmd("ATCRA")
        log("== Listen done: $frames frame(s) of 0x55A" + (last?.let { ", odometer ${"%.1f".format(it)} km" } ?: ""))
        return ListenResult(frames, last, first, end, other)
    }

    /**
     * Passive survey of every 11-bit ID: 16 buckets of 0x80 IDs via
     * ATCF/ATCM, [perBucketMs] each, so the adapter's buffer doesn't overflow.
     */
    fun discoverIds(perBucketMs: Long = 2_000, onProgress: (Int, Int) -> Unit = { _, _ -> }): Discovery {
        log("== Discover IDs: 16 x ${perBucketMs / 1000.0} s (passive)")
        cmd("ATCAF0"); cmd("ATH1"); cmd("ATCRA")
        val stats = sortedMapOf<Int, IdStat>()
        var bufferFull = 0
        val t0 = System.nanoTime()
        for (b in 0 until 16) {
            cmd("ATCF %03X".format(b * 0x80))
            cmd("ATCM 780")
            link.monitor("ATMA", perBucketMs) { line ->
                if (line.startsWith("BUFFER FULL")) { bufferFull++; log("    BUFFER FULL in bucket ${"%03X".format(b * 0x80)}"); return@monitor }
                val f = Elm.parseMonitorLine(line) ?: return@monitor
                val s = stats.getOrPut(f.id) { IdStat(first = f.data) }
                if (s.count > 0 && f.data != s.last) s.changes++
                s.count++
                s.last = f.data
            }
            onProgress(b + 1, 16)
        }
        val secs = perBucketMs / 1000.0
        log("== Discovered ${stats.size} ID(s); counts are per ${secs} s window")
        log("   ID    frames   rate/s  changes  first data               last data")
        for ((id, s) in stats) {
            val hex = { d: List<Int> -> d.joinToString(" ") { "%02X".format(it) } }
            log("   %03X  %7d  %7.1f  %7d  %-23s  %s".format(id, s.count, s.count / secs, s.changes, hex(s.first), hex(s.last)))
        }
        if (0x55A in stats) log("   0x55A present: candidate odometer ${"%.1f".format(Elm.odometer55A(Elm.Frame(0x55A, stats[0x55A]!!.last)))} km")
        reset()
        return Discovery(stats, (System.nanoTime() - t0) / 1e9, bufferFull)
    }

    /** Back to plain request mode: defaults, no filters, CAN auto-formatting on. */
    private fun reset() {
        cmd("ATD")
        settings()
        cmd("ATCSM1")
    }

    private fun prepareRequests() {
        reset()
        cmd("ATCAF1")
    }

    /** OBD-II mode 01 supported-PID bitmaps (SENDS standard read requests). */
    fun supportedPids(): Set<Int> {
        log("== Supported PIDs (SENDS standard OBD-II mode 01 read requests)")
        prepareRequests()
        val sup = sortedSetOf<Int>()
        var base = 0x00
        while (base <= 0xA0) {
            val c = "01%02X".format(base)
            val raw = try { link.send(c, 4000) } catch (e: ElmTimeout) { link.interrupt(); log("    $c timed out"); break }
            val payloads = Elm.mode01Payloads(raw, base)
            if (payloads.isEmpty()) {
                log("    $c: ${Elm.errorOf(Elm.lines(raw, c)) ?: "no usable reply"}")
                break
            }
            for (p in payloads) sup += Elm.supportedFromBitmap(base, p.take(4))
            if ((base + 0x20) !in sup) break
            base += 0x20
        }
        log("== Supported PIDs: " + (if (sup.isEmpty()) "none" else sup.joinToString(" ") { "%02X".format(it) }))
        log("   A6 (odometer): ${if (0xA6 in sup) "SUPPORTED" else "not supported"};  0D (speed): ${if (0x0D in sup) "supported" else "not supported"}")
        return sup
    }

    /** Read one mode 01 PID (SENDS a standard read request). */
    fun readPid(pid: Int): PidRead {
        val c = "01%02X".format(pid)
        log("== Read PID ${"%02X".format(pid)} (SENDS a standard OBD-II read request)")
        prepareRequests()
        val raw = try { link.send(c, 4000) } catch (e: ElmTimeout) { link.interrupt(); return PidRead(false, "timeout") }
        val payloads = Elm.mode01Payloads(raw, pid)
        if (payloads.isEmpty()) {
            val err = Elm.errorOf(Elm.lines(raw, c)) ?: "no usable reply"
            log("== PID ${"%02X".format(pid)}: $err")
            return PidRead(false, err)
        }
        val p = payloads.first()
        return when (pid) {
            0xA6 -> Elm.odometerA6(p)?.let { PidRead(true, "%.1f km".format(it), it) } ?: PidRead(false, "short reply")
            0x0D -> Elm.speed0D(p)?.let { PidRead(true, "$it km/h") } ?: PidRead(false, "short reply")
            else -> PidRead(true, p.joinToString(" ") { "%02X".format(it) })
        }.also { log("== PID ${"%02X".format(pid)}: ${it.text}") }
    }

    /** VIN via mode 09 PID 02 (SENDS a standard read request). */
    fun readVin(): PidRead {
        log("== Read VIN (SENDS a standard OBD-II mode 09 read request)")
        prepareRequests()
        val raw = try { link.send("0902", 5000) } catch (e: ElmTimeout) { link.interrupt(); return PidRead(false, "timeout") }
        val ls = Elm.lines(raw, "0902")
        Elm.errorOf(ls)?.let { log("== VIN: $it"); return PidRead(false, it) }
        // headers on: "7E8 10 14 49 02 01 57 ..." then "7E8 21 ..." consecutive frames
        val bytes = mutableListOf<Int>()
        for (l in ls) {
            val t = Elm.hexTokens(l) ?: continue
            if (t.size < 2) continue
            val body = t.drop(1)
            val pci = body.first()
            bytes += when (pci shr 4) { 1 -> body.drop(2); 2 -> body.drop(1); 0 -> body.drop(1); else -> body }
        }
        val i = (0 until bytes.size - 1).firstOrNull { bytes[it] == 0x49 && bytes[it + 1] == 0x02 }
        val vin = if (i == null) "" else bytes.drop(i + 3).filter { it in 0x20..0x7E }.map { it.toChar() }.joinToString("").take(17)
        log("== VIN: ${vin.ifEmpty { "could not decode" }}")
        return PidRead(vin.isNotEmpty(), vin.ifEmpty { "could not decode" })
    }

    /** A manual command, only if it passes [Elm.checkManual]. */
    fun manual(command: String): List<String> {
        val v = Elm.checkManual(command)
        if (!v.ok) {
            log("REFUSED  $command: ${v.reason}")
            return listOf("REFUSED: ${v.reason}")
        }
        log("== Manual: $command (${v.reason})")
        return cmd(command.trim(), 5000)
    }
}
