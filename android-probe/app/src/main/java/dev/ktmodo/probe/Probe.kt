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
    data class IdStat(var count: Int = 0, var first: List<Int> = emptyList(), var last: List<Int> = emptyList(), var changes: Int = 0, var secs: Double = 0.0)
    data class Discovery(val ids: Map<Int, IdStat>, val seconds: Double, val bufferFull: Int)
    data class PidRead(val ok: Boolean, val text: String, val km: Double? = null)
    /** Every distinct payload of one ID (up to [MAX_KEPT]), with how often it was seen. */
    data class IdCapture(val id: Int, var frames: Int = 0, var secs: Double = 0.0, val payloads: LinkedHashMap<List<Int>, Int> = linkedMapOf(), var notKept: Int = 0, var bufferFull: Boolean = false)
    data class CaptureResult(val ids: Map<Int, IdCapture>, val hits: List<Elm.KmHit>)

    /** The IDs the last Discover found, so Capture can run on its own. */
    @Volatile var lastDiscovery: Discovery? = null
        private set

    /** Send an AT/OBD command and return its reply lines (echo stripped). Timeouts are logged and resynced. */
    fun cmd(c: String, timeoutMs: Long = 3000): List<String> =
        try {
            Elm.lines(link.send(c, timeoutMs), c)
        } catch (e: ElmTimeout) {
            link.interrupt()
            listOf("TIMEOUT")
        }

    /** True once we set protocol 6 on an adapter that was on automatic: [finish] puts it back. */
    @Volatile private var restoreAutoProtocol = false

    private fun settings() {
        cmd("ATE0"); cmd("ATL0"); cmd("ATS1"); cmd("ATH1"); cmd("ATSP6")
    }

    /**
     * Passive steps never rely on Init having run: fixed protocol 6 (so ATMA
     * can't start an automatic protocol search, which transmits), silent
     * monitoring, headers on and CAN auto-formatting off (raw frames).
     */
    private fun passiveSetup() {
        cmd("ATE0"); cmd("ATS1"); cmd("ATH1"); cmd("ATSP6"); cmd("ATCSM1"); cmd("ATCAF0")
    }

    /** Reset and configure the adapter. Nothing is sent on the bus. */
    fun init(): InitInfo {
        log("== Init adapter (adapter commands only; nothing is sent on the bus)")
        val z = cmd("ATZ", 5000)
        cmd("ATE0")
        val before = cmd("ATDP").joinToString(" ")
        if (before.contains("AUTO", ignoreCase = true)) restoreAutoProtocol = true
        log("   adapter protocol before: $before" + if (restoreAutoProtocol) " (will be set back to automatic on disconnect)" else "")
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
        passiveSetup()
        cmd("ATCRA 55A")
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
        reset() // filters off and CAN auto-formatting back on
        log("== Listen done: $frames frame(s) of 0x55A" + (last?.let { ", odometer ${"%.1f".format(it)} km" } ?: ""))
        return ListenResult(frames, last, first, end, other)
    }

    /**
     * Passive survey of every 11-bit ID: 16 buckets of 0x80 IDs via
     * ATCF/ATCM, [perBucketMs] each, so the adapter's buffer doesn't overflow.
     */
    fun discoverIds(perBucketMs: Long = 2_000, onProgress: (Int, Int) -> Unit = { _, _ -> }): Discovery {
        log("== Discover IDs: 16 x ${perBucketMs / 1000.0} s (passive)")
        passiveSetup()
        cmd("ATCRA")
        val stats = sortedMapOf<Int, IdStat>()
        var bufferFull = 0
        val t0 = System.nanoTime()
        for (b in 0 until 16) {
            cmd("ATCF %03X".format(b * 0x80))
            cmd("ATCM 780")
            val seen = mutableSetOf<Int>()
            val tb = System.nanoTime()
            link.monitor("ATMA", perBucketMs) { line ->
                if (line.startsWith("BUFFER FULL")) { bufferFull++; log("    BUFFER FULL in bucket ${"%03X".format(b * 0x80)} (window cut short)"); return@monitor }
                val f = Elm.parseMonitorLine(line) ?: return@monitor
                val s = stats.getOrPut(f.id) { IdStat(first = f.data) }
                if (s.count > 0 && f.data != s.last) s.changes++
                s.count++
                s.last = f.data
                seen += f.id
            }
            val bucketSecs = (System.nanoTime() - tb) / 1e9
            for (id in seen) stats[id]!!.secs = bucketSecs
            onProgress(b + 1, 16)
        }
        log("== Discovered ${stats.size} ID(s); counts are per bucket window (rate uses the window's real length)")
        log("   ID    frames   rate/s  changes  first data               last data                ascii")
        for ((id, s) in stats) {
            val hex = { d: List<Int> -> d.joinToString(" ") { "%02X".format(it) } }
            log("   %03X  %7d  %7.1f  %7d  %-23s  %-23s  %s".format(id, s.count, s.count / maxOf(s.secs, 0.05), s.changes, hex(s.first), hex(s.last), Elm.ascii(s.last)))
        }
        if (0x55A in stats) log("   0x55A present: candidate odometer ${"%.1f".format(Elm.odometer55A(Elm.Frame(0x55A, stats[0x55A]!!.last)))} km")
        reset()
        return Discovery(stats, (System.nanoTime() - t0) / 1e9, bufferFull).also { lastDiscovery = it }
    }

    /**
     * Passive capture, one ID at a time (ATCRA <id>), [perIdMs] each: logs
     * every distinct payload, which shows multiplexed frames and slow
     * counters that Discover's first/last columns miss. If [dashKm] is
     * given, the payloads are searched for it (see [Elm.kmCandidates]).
     * Runs Discover first if it hasn't run in this connection.
     */
    fun captureIds(ids: Collection<Int>? = null, perIdMs: Long = 2_500, dashKm: Double? = null, onProgress: (Int, Int) -> Unit = { _, _ -> }): CaptureResult {
        val list = (ids ?: (lastDiscovery ?: discoverIds()).ids.keys).sorted()
        log("== Capture: ${list.size} ID(s) x ${perIdMs / 1000.0} s each, every distinct payload (passive)")
        passiveSetup()
        val out = sortedMapOf<Int, IdCapture>()
        for ((i, id) in list.withIndex()) {
            cmd("ATCRA %03X".format(id))
            val c = IdCapture(id)
            val t = System.nanoTime()
            link.monitor("ATMA", perIdMs) { line ->
                if (line.startsWith("BUFFER FULL")) { c.bufferFull = true; return@monitor }
                val f = Elm.parseMonitorLine(line) ?: return@monitor
                if (f.id != id) return@monitor
                c.frames++
                val n = c.payloads[f.data]
                when {
                    n != null -> c.payloads[f.data] = n + 1
                    c.payloads.size < MAX_KEPT -> c.payloads[f.data] = 1
                    else -> c.notKept++
                }
            }
            c.secs = (System.nanoTime() - t) / 1e9
            out[id] = c
            logCapture(c)
            onProgress(i + 1, list.size)
        }
        reset()
        val hits = if (dashKm != null) Elm.kmCandidates(dashKm, out.mapValues { it.value.payloads.keys }) else emptyList()
        if (dashKm != null) {
            log("== Dash km %.1f: %d candidate field(s) in the captured payloads".format(dashKm, hits.size))
            for (h in hits) log("   candidate $h")
        }
        return CaptureResult(out, hits)
    }

    private fun logCapture(c: IdCapture) {
        val hex = { d: List<Int> -> d.joinToString(" ") { "%02X".format(it) } }
        // how many different values each byte position took: a mux index or a slow counter stands out
        val width = c.payloads.keys.maxOfOrNull { it.size } ?: 0
        val perByte = (0 until width).joinToString(" ") { b -> c.payloads.keys.mapNotNull { it.getOrNull(b) }.toSet().size.toString() }
        log("   %03X  %d frame(s) in %.1f s, %d distinct%s%s   values per byte: %s".format(
            c.id, c.frames, c.secs, c.payloads.size + c.notKept,
            if (c.notKept > 0) " (first $MAX_KEPT kept)" else "",
            if (c.bufferFull) ", BUFFER FULL" else "", perByte))
        for ((p, n) in c.payloads.entries.take(MAX_SHOWN)) log("        %-23s  x%-4d %s".format(hex(p), n, Elm.ascii(p)))
        if (c.payloads.size > MAX_SHOWN) log("        … ${c.payloads.size - MAX_SHOWN} more distinct payload(s) not shown")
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

    /**
     * VIN (SENDS standard read requests). Tries, in order:
     * 1. mode 09 PID 00 (which mode 09 PIDs exist; informational),
     * 2. mode 09 PID 02 (OBD-II VIN),
     * 3. UDS ReadDataByIdentifier 0xF190 (the standard VIN identifier), which
     *    many bikes answer when they don't implement mode 09.
     * All are read-only. Multi-frame replies are reassembled per ECU.
     */
    fun readVin(): PidRead {
        log("== Read VIN (SENDS standard read-only requests: 0900, 0902, then 22F190)")
        prepareRequests()
        val r0900 = request("0900")
        Elm.isoTpPayloads(r0900).values.firstOrNull { it.size >= 6 && it[0] == 0x49 && it[1] == 0x00 }?.let {
            val sup = Elm.supportedFromBitmap(0, it.drop(2).take(4))
            log("   mode 09 PIDs: " + sup.joinToString(" ") { p -> "%02X".format(p) } + if (0x02 in sup) "  (02 = VIN)" else "  (no 02)")
        }
        for (c in listOf("0902", "22F190")) {
            val raw = request(c, 5000)
            val payloads = Elm.isoTpPayloads(raw)
            for ((hdr, p) in payloads) {
                val vin = Elm.vinFrom(p)
                if (vin != null) {
                    log("== VIN: $vin (from %03X via $c)".format(hdr))
                    return PidRead(true, vin)
                }
                Elm.negative(p)?.let { log("   %03X: $it".format(hdr)) }
                    ?: log("   %03X: undecoded payload ${p.joinToString(" ") { "%02X".format(it) }} (${Elm.ascii(p)})".format(hdr))
            }
            if (payloads.isEmpty()) log("   $c: ${Elm.errorOf(Elm.lines(raw, c)) ?: "no usable reply"}")
        }
        log("== VIN: not available through 0902 or 22F190")
        return PidRead(false, "not available")
    }

    /** Send a fixed probe request; a timeout is logged, resynced and returns "". */
    private fun request(c: String, timeoutMs: Long = 4000): String =
        try { link.send(c, timeoutMs) } catch (e: ElmTimeout) { link.interrupt(); "" }

    data class Summary(val init: InitInfo, val odo55A: Double?, val frames55A: Int, val ids: Int, val a6Supported: Boolean, val a6: PidRead?, val vin: PidRead, val dashKm: Double? = null, val kmHits: List<Elm.KmHit> = emptyList())

    /**
     * The whole sequence for one bike: init, listen 0x55A, discover IDs,
     * capture each ID, then the read-only requests (supported PIDs, A6 if
     * supported, VIN). Ends with one SUMMARY line in the log.
     */
    fun runAll(bike: String, listenMs: Long = 15_000, perBucketMs: Long = 2_000, perIdMs: Long = 2_500, dashKm: Double? = null, onStep: (String) -> Unit = {}): Summary {
        log("######## RUN ALL: $bike ########")
        log("   dash odometer entered: " + (dashKm?.let { "%.1f km".format(it) } ?: "none"))
        onStep("Init"); val init = init()
        onStep("Listen 0x55A"); val l = listen55A(listenMs)
        onStep("Discover IDs"); val d = discoverIds(perBucketMs) { i, n -> onStep("Discover IDs $i/$n") }
        onStep("Capture"); val cap = captureIds(d.ids.keys, perIdMs, dashKm) { i, n -> onStep("Capture $i/$n") }
        onStep("Supported PIDs"); val sup = supportedPids()
        val a6 = if (0xA6 in sup) { onStep("Read A6"); readPid(0xA6) } else null
        onStep("Read VIN"); val vin = readVin()
        val s = Summary(init, l.lastKm, l.frames, d.ids.size, 0xA6 in sup, a6, vin, dashKm, cap.hits)
        log("SUMMARY bike=$bike | adapter=${init.version} battery=${init.volts} | 0x55A=" +
            (l.lastKm?.let { "%.1f km (%d frames)".format(it, l.frames) } ?: "none") +
            " | A6=" + (a6?.text ?: "not supported") + " | VIN=" + (if (vin.ok) vin.text else "not available") +
            " | ${d.ids.size} CAN IDs seen" +
            " | dash=" + (dashKm?.let { "%.1f km, %d candidate field(s)".format(it, cap.hits.size) } ?: "not entered"))
        return s
    }

    /** A manual command, only if it passes [Elm.checkManual]. */
    fun manual(command: String): List<String> {
        val v = Elm.checkManual(command)
        if (!v.ok) {
            log("REFUSED  $command: ${v.reason}")
            return listOf("REFUSED: ${v.reason}")
        }
        log("== Manual: $command (${v.reason})")
        val c = command.trim()
        // A bus request must go out with CAN auto-formatting on, or the ELM sends
        // the bytes raw and "0104" becomes a 1-byte service 04 (Clear DTCs).
        if (!c.replace(" ", "").uppercase().startsWith("AT")) cmd("ATCAF1")
        return cmd(c, 5000)
    }

    companion object {
        /** Distinct payloads kept per ID for the km search, and shown per ID in the log. */
        const val MAX_KEPT = 256
        const val MAX_SHOWN = 32
    }

    /** Before disconnecting: put the adapter's protocol back to automatic if that's how we found it. */
    fun finish() {
        if (restoreAutoProtocol) {
            log("== Restoring the adapter's automatic protocol setting")
            cmd("ATSP0")
            restoreAutoProtocol = false
        }
    }
}
