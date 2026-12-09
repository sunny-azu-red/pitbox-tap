package dev.ktmodo.probe

/**
 * The probe sequences, as plain Kotlin over an [ElmLink] (no Android
 * imports). The buttons in MainActivity and the end-to-end tests call these
 * same functions.
 *
 * Passive steps (init, listen, discover, capture, key cycle) send only AT
 * commands to the adapter; ATCSM1 asks it to monitor silently (no ACKs).
 * Request steps send read-only queries only: every bus request goes through
 * [Elm.checkRequest] first, and the diagnostic scan only addresses IDs in
 * 0x700..0x7FF that no module broadcasts on.
 */
class Probe(private val link: ElmLink, private val log: (String) -> Unit) {

    data class InitInfo(val ok: Boolean, val version: String, val silentMonitor: Boolean, val volts: String, val protocol: String)
    data class ListenResult(val frames: Int, val lastKm: Double?, val firstKm: Double?, val end: MonitorEnd, val otherLines: Int)
    data class IdStat(var count: Int = 0, var first: List<Int> = emptyList(), var last: List<Int> = emptyList(), var changes: Int = 0, var secs: Double = 0.0)
    data class Discovery(val ids: Map<Int, IdStat>, val seconds: Double, val bufferFull: Int)
    data class PidRead(val ok: Boolean, val text: String, val km: Double? = null)
    /** Every distinct payload of one ID (up to [MAX_KEPT]), with how often it was seen. */
    data class IdCapture(val id: Int, var frames: Int = 0, var secs: Double = 0.0, val payloads: LinkedHashMap<List<Int>, Int> = linkedMapOf(), var notKept: Int = 0, var bufferFull: Boolean = false, val ext: Boolean = false, var restarts: Int = 0)
    data class CaptureResult(val ids: Map<Int, IdCapture>, val hits: List<Elm.KmHit>)

    /** A module that answered a diagnostic request: request ID, reply ID, and how it answered 22 F190. */
    data class Ecu(val req: Int, val resp: Int, val firstReply: List<Int>) {
        val uds get() = !(firstReply.size >= 3 && firstReply[0] == 0x7F && firstReply[2] == 0x11)
        override fun toString() = "%03X->%03X".format(req, resp)
    }
    /** One positive diagnostic read: which module, which request, the reply payload. */
    data class DiagRead(val ecu: Ecu, val request: String, val payload: List<Int>)
    data class DiagResult(val ecus: List<Ecu>, val reads: List<DiagRead>, val hits: List<Pair<DiagRead, Elm.KmHit>>)

    /** Thrown inside a step when the user pressed Stop; long steps catch it and still log what they have. */
    class StopRequested : RuntimeException("stopped by the user")
    @Volatile private var stopRequested = false
    fun requestStop() { stopRequested = true }
    fun clearStop() { stopRequested = false }
    private fun checkStop() { if (stopRequested) throw StopRequested() }

    /** Every odometer candidate found in this connection, for the screen and the summary. */
    val found: MutableList<String> = java.util.Collections.synchronizedList(mutableListOf())

    /** The last diagnostic scan in this connection, so Watch can re-read its candidates. */
    @Volatile var lastDiag: DiagResult? = null
        private set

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

    /** The adapter refused or didn't confirm a setting that a request depends on. */
    class AdapterError(msg: String) : java.io.IOException(msg)

    private fun ok(c: String) = cmd(c).any { it.trim() == "OK" }

    /** A setting the next bus request depends on: tried twice, then the step stops rather than send anything. */
    private fun expectOk(c: String) {
        repeat(2) { if (ok(c)) return }
        throw AdapterError("the adapter did not accept $c, so nothing more is sent")
    }

    /** ATMA for [ms], ended early when the user presses Stop. */
    private fun mon(ms: Long, onLine: (String) -> Unit) = link.monitor("ATMA", ms, { stopRequested }, onLine)

    /** True once we set protocol 6 on an adapter that was on automatic: [finish] puts it back. */
    @Volatile private var restoreAutoProtocol = false

    private fun settings() {
        cmd("ATE0"); cmd("ATL0"); cmd("ATS1"); cmd("ATH1"); cmd("ATSP6")
    }

    /**
     * Passive steps never rely on Init having run: fixed protocol 6 (so ATMA
     * can't start an automatic protocol search, which transmits; checked),
     * silent monitoring, headers and spaces on (the format run 1 proved on
     * the Vgate) and CAN auto-formatting off (raw frames).
     */
    private fun passiveSetup() {
        cmd("ATE0"); cmd("ATS1"); cmd("ATH1"); expectOk("ATSP6"); cmd("ATCSM1"); cmd("ATCAF0")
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
        val end = mon(durationMs) { line ->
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
     * [split]: a bucket that overflows is listened to again as two halves,
     * down to single IDs, so a slow ID hidden among fast ones still shows up.
     */
    fun discoverIds(perBucketMs: Long = 2_000, split: Boolean = false, onProgress: (Int, Int) -> Unit = { _, _ -> }): Discovery {
        log("== Discover IDs: 16 x ${perBucketMs / 1000.0} s (passive)" + if (split) ", busy buckets split in halves" else "")
        passiveSetup()
        cmd("ATCRA")
        val stats = sortedMapOf<Int, IdStat>()
        var bufferFull = 0
        val t0 = System.nanoTime()
        val queue = ArrayDeque((0 until 16).map { it * 0x80 to 0x780 })
        var windows = 0
        while (queue.isNotEmpty()) {
            checkStop()
            val (cf, cm) = queue.removeFirst()
            cmd("ATCF %03X".format(cf))
            cmd("ATCM %03X".format(cm))
            val seen = mutableSetOf<Int>()
            var full = false
            val tb = System.nanoTime()
            mon(perBucketMs) { line ->
                if (line.startsWith("BUFFER FULL")) { full = true; bufferFull++; log("    BUFFER FULL in bucket %03X/%03X (window cut short)".format(cf, cm)); return@mon }
                val f = Elm.parseMonitorLine(line) ?: return@mon
                val s = stats.getOrPut(f.id) { IdStat(first = f.data) }
                if (s.count > 0 && f.data != s.last) s.changes++
                s.count++
                s.last = f.data
                seen += f.id
            }
            val bucketSecs = (System.nanoTime() - tb) / 1e9
            for (id in seen) stats[id]!!.secs += bucketSecs
            windows++
            if (full && split && cm != 0x7FF) {
                val bit = Integer.highestOneBit(cm.inv() and 0x7FF)
                queue.addFirst((cf or bit) to (cm or bit))
                queue.addFirst(cf to (cm or bit))
                log("    splitting it into %03X/%03X and %03X/%03X".format(cf, cm or bit, cf or bit, cm or bit))
            }
            onProgress(windows, windows + queue.size)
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
    fun captureIds(
        ids: Collection<Int>? = null, perIdMs: Long = 2_500, dashKm: Double? = null,
        windowFor: ((Int) -> Long)? = null, label: String = "Capture",
        onProgress: (Int, Int) -> Unit = { _, _ -> },
    ): CaptureResult {
        val list = (ids ?: (lastDiscovery ?: discoverIds()).ids.keys).sorted()
        log("== $label: ${list.size} ID(s), " + (if (windowFor == null) "${perIdMs / 1000.0} s each" else "window per ID from its rate") +
            ", every distinct payload (passive)")
        passiveSetup()
        val out = sortedMapOf<Int, IdCapture>()
        for ((i, id) in list.withIndex()) {
            checkStop()
            cmd("ATCRA %03X".format(id))
            val c = IdCapture(id)
            val window = windowFor?.invoke(id) ?: perIdMs
            val t = System.nanoTime()
            // A fast ID can still overflow the adapter's buffer: start the monitor again until the window is used up.
            while (true) {
                val left = window - (System.nanoTime() - t) / 1_000_000
                if (left < 300) break
                val end = mon(left) { line ->
                    if (line.startsWith("BUFFER FULL")) { c.bufferFull = true; return@mon }
                    val f = Elm.parseMonitorLine(line) ?: return@mon
                    if (f.id != id) return@mon
                    c.frames++
                    val n = c.payloads[f.data]
                    when {
                        n != null -> c.payloads[f.data] = n + 1
                        c.payloads.size < MAX_KEPT -> c.payloads[f.data] = 1
                        else -> c.notKept++
                    }
                }
                if (end != MonitorEnd.ENDED_BY_ADAPTER || ++c.restarts > 40) break
            }
            c.secs = (System.nanoTime() - t) / 1e9
            out[id] = c
            logCapture(c)
            onProgress(i + 1, list.size)
        }
        reset()
        val all = if (dashKm != null) Elm.kmCandidates(dashKm, out.mapValues { it.value.payloads.keys }) else emptyList()
        // Strong: the same field bytes in at least 3 frames. A counter or a sensor value that
        // drifts through the window now and then hits once or twice with different bytes.
        val hits = all.filter { h ->
            val field = { p: List<Int> -> p.subList(h.start, h.start + h.width) }
            val want = field(h.payload)
            out[h.id]!!.payloads.entries.filter { (p, _) -> p.size >= h.start + h.width && field(p) == want }.sumOf { it.value } >= 3
        }
        if (dashKm != null) {
            log("== Dash km %.0f: %d candidate field(s) in the captured payloads, %d weak".format(dashKm, hits.size, all.size - hits.size))
            for (h in hits) { log("   candidate $h"); found += "broadcast $h" }
            for (h in all - hits.toSet()) log("   weak (seen in fewer than 3 frames) $h")
        }
        return CaptureResult(out, hits)
    }

    private fun logCapture(c: IdCapture) {
        val hex = { d: List<Int> -> d.joinToString(" ") { "%02X".format(it) } }
        // how many different values each byte position took: a mux index or a slow counter stands out
        val width = c.payloads.keys.maxOfOrNull { it.size } ?: 0
        val perByte = (0 until width).joinToString(" ") { b -> c.payloads.keys.mapNotNull { it.getOrNull(b) }.toSet().size.toString() }
        log("   %s  %d frame(s) in %.1f s, %d distinct%s%s   values per byte: %s".format(
            if (c.ext) "%08X".format(c.id) else "%03X".format(c.id), c.frames, c.secs, c.payloads.size + c.notKept,
            if (c.notKept > 0) " (first $MAX_KEPT kept)" else "",
            if (c.bufferFull) ", BUFFER FULL x${c.restarts}" else "", perByte))
        // Rolling counters and checksums make almost every frame unique. Mask
        // the bytes that change nearly every frame, so each multiplexed page
        // or slow value shows up as one line with its count.
        val n = c.payloads.size
        val noisy = (0 until width).filter { b -> c.payloads.keys.mapNotNull { it.getOrNull(b) }.toSet().size > maxOf(8, n / 2) }.toSet()
        if (n > MAX_SHOWN && noisy.isNotEmpty()) {
            val masked = linkedMapOf<String, Int>()
            for ((p, k) in c.payloads) {
                val m = p.indices.joinToString(" ") { i -> if (i in noisy) "--" else "%02X".format(p[i]) }
                masked[m] = (masked[m] ?: 0) + k
            }
            log("        byte(s) ${noisy.joinToString(",")} change almost every frame (counter or checksum), shown as --; ${masked.size} pattern(s):")
            for ((m, k) in masked.entries.take(MAX_SHOWN)) log("        %-23s  x%d".format(m, k))
            if (masked.size > MAX_SHOWN) log("        … ${masked.size - MAX_SHOWN} more pattern(s) not shown")
            for (p in c.payloads.keys.take(4)) log("        e.g. %-23s  %s".format(hex(p), Elm.ascii(p)))
        } else {
            for ((p, k) in c.payloads.entries.take(MAX_SHOWN)) log("        %-23s  x%-4d %s".format(hex(p), k, Elm.ascii(p)))
            if (n > MAX_SHOWN) log("        … ${n - MAX_SHOWN} more distinct payload(s) not shown")
        }
    }

    /** Battery voltage as the adapter measures it (an adapter command, nothing on the bus). */
    fun volts(): Double? {
        val r = cmd("ATRV").joinToString(" ")
        val v = Regex("(\\d+(?:\\.\\d+)?)\\s*V").find(r)?.groupValues?.get(1)?.toDoubleOrNull()
        log("   battery $r" + if (v != null && v < 12.0) "  (low: is the engine running?)" else "")
        return v
    }

    /**
     * Passive listen on protocol 7 (29-bit IDs, 500 kbit/s) for [durationMs]:
     * shows whether anything on the bus uses extended IDs, which protocol 6
     * never displays. The adapter only listens (fixed protocol, silent monitor).
     */
    fun listenExtended(durationMs: Long = 20_000): Map<Int, IdCapture> {
        log("== Listen for 29-bit frames, ${durationMs / 1000.0} s (passive, protocol 7)")
        passiveSetup()
        val out = sortedMapOf<Int, IdCapture>()
        val t = System.nanoTime()
        try {
            expectOk("ATSP7")
            cmd("ATCRA")
            var restarts = 0
            while (true) {
                checkStop()
                val left = durationMs - (System.nanoTime() - t) / 1_000_000
                if (left < 300) break
                val end = mon(left) { line ->
                    val f = Elm.parseMonitorLine29(line) ?: return@mon
                    val c = out.getOrPut(f.id) { IdCapture(f.id, ext = true) }
                    c.frames++
                    val n = c.payloads[f.data]
                    if (n != null) c.payloads[f.data] = n + 1 else if (c.payloads.size < MAX_KEPT) c.payloads[f.data] = 1 else c.notKept++
                }
                if (end != MonitorEnd.ENDED_BY_ADAPTER || ++restarts > 40) break
            }
        } finally {
            // back to protocol 6 whatever happened, so no later request can go out as a 29-bit frame
            expectOk("ATSP6")
            reset()
        }
        val secs = (System.nanoTime() - t) / 1e9
        log("== 29-bit: ${out.size} ID(s)" + if (out.isEmpty()) " (none: the bus is 11-bit only)" else "")
        for (c in out.values) { c.secs = secs; logCapture(c) }
        return out
    }

    /** Read every supported mode 01 PID once and log the raw value (SENDS standard read requests). */
    fun readAllPids(sup: Set<Int>, dashKm: Double? = null) {
        log("== Every supported mode 01 PID (SENDS standard OBD-II read requests)")
        prepareRequests()
        for (pid in sup.filter { it % 0x20 != 0 }) {
            checkStop()
            val c = "01%02X".format(pid)
            val p = Elm.mode01Payloads(request(c), pid).firstOrNull()
            if (p.isNullOrEmpty()) { log("   PID %02X: no reply".format(pid)); continue }
            val v = if (p.size >= 2) (p[0] shl 8) or p[1] else p.firstOrNull() ?: 0
            val note = when (pid) {
                0x21 -> " = $v km driven with the MIL on"
                0x31 -> " = $v km since the fault codes were cleared" + (dashKm?.let { "  (dash %.0f km, difference %.0f)".format(it, it - v) } ?: "")
                0x4D -> " = $v min with the MIL on"
                0x4E -> " = $v min since the fault codes were cleared"
                0x30 -> " = ${p[0]} warm-ups since the codes were cleared"
                0x0D -> " = ${p[0]} km/h"
                0x0C -> " = ${v / 4} rpm"
                0x05 -> " = ${p[0] - 40} °C coolant"
                else -> ""
            }
            log("   PID %02X: %s%s".format(pid, p.joinToString(" ") { "%02X".format(it) }, note))
        }
    }

    /** Read every supported mode 09 PID (vehicle info: calibration IDs, ECU name ...), multi-frame replies reassembled. */
    fun readMode09All() {
        log("== Every supported mode 09 PID (SENDS standard OBD-II read requests)")
        prepareRequests()
        val sup = Elm.isoTpPayloads(request("0900")).values.firstOrNull { it.size >= 6 && it[0] == 0x49 && it[1] == 0x00 }
            ?.let { Elm.supportedFromBitmap(0, it.drop(2).take(4)) } ?: emptySet()
        for (pid in sup.filter { it % 0x20 != 0 }) {
            checkStop()
            val c = "09%02X".format(pid)
            for ((h, p) in Elm.isoTpPayloads(request(c, 5000)))
                log("   %03X %s: %s  (%s)".format(h, c, p.joinToString(" ") { "%02X".format(it) }, Elm.ascii(p)))
        }
    }

    /** Send a read-only request built by the probe. [Elm.checkRequest] has the last word: anything else is a bug and is never sent. */
    private fun readOnly(c: String, timeoutMs: Long = 2000, quiet: Boolean = true): String {
        val v = Elm.checkRequest(c.replace(" ", "").uppercase())
        check(v.ok) { "refused to send $c: ${v.reason}" }
        return try { link.send(c, timeoutMs, quiet) } catch (e: ElmTimeout) { link.interrupt(); "" }
    }

    private fun quietCmd(c: String) = try { link.send(c, 2000, quiet = true) } catch (e: ElmTimeout) { link.interrupt(); "" }

    private fun hex(d: List<Int>) = d.joinToString(" ") { "%02X".format(it) }

    /**
     * Read-only diagnostic scan (SENDS requests, all checked by
     * [Elm.checkRequest]):
     * 1. Find modules: 22 F190 to each request ID in 0x7E0..0x7E7, then
     *    0x700..0x7FF, skipping 0x7DF, 0x7E8..0x7EF, any ID a module
     *    broadcasts on and any reply ID already found. Replies are accepted
     *    on 0x700..0x7FF (and 0x600..0x6FF when nothing broadcasts there).
     *    A responder counts only if it answers the same request twice.
     * 2. Per module: identification DIDs F180..F19F, KWP2000 1A 80..9F and
     *    21 00..FF if it speaks them, and stored fault codes with their
     *    snapshot and extended data (19 02 / 19 04 / 19 06), which often
     *    record the mileage.
     * 3. DID sweep, the likeliest ranges first, all modules per range, until
     *    [budgetMs] runs out or the user presses Stop. Every positive reply
     *    is logged and searched for [dashKm].
     */
    fun diagScan(dashKm: Double?, budgetMs: Long = 60 * 60_000L, ranges: List<IntRange> = DID_RANGES,
                 onStep: (String) -> Unit = {}): DiagResult {
        log("== Diagnostic scan (SENDS read-only requests: 22, 21, 1A, 19 only, default session)")
        val disc = lastDiscovery
        val broadcast = disc?.ids?.keys ?: emptySet()
        val ecus = mutableListOf<Ecu>()
        val reads = mutableListOf<DiagRead>()
        val hits = mutableListOf<Pair<DiagRead, Elm.KmHit>>()
        val result = DiagResult(ecus, reads, hits)
        lastDiag = result
        // The broadcast IDs are what keeps the requests off normal traffic: without them, no requests.
        if (disc == null || broadcast.isEmpty()) {
            log("!!  Discover decoded no broadcast traffic, so the IDs in use are unknown: no diagnostic requests sent")
            return result
        }
        if (broadcast.any { it in 0x700..0x7FF }) {
            log("!!  a module broadcasts in 0x700..0x7FF (%s): the scan would talk over it, so it is skipped".format(
                broadcast.filter { it in 0x700..0x7FF }.joinToString(" ") { "%03X".format(it) }))
            return result
        }
        // Replies are accepted on 0x600..0x7FF only if nothing broadcasts on 0x6xx: a
        // broadcast passing the filter would keep the adapter waiting after every request.
        val rxLow = if (broadcast.none { it in 0x600..0x6FF }) 0x600 else 0x700
        fun record(e: Ecu, c: String, p: List<Int>, label: String = c) {
            val r = DiagRead(e, c, p)
            reads += r
            log("   %s %s: %s  (%s)".format(e, label, hex(p), Elm.ascii(p)))
            if (dashKm == null || p.isEmpty() || p[0] == 0x7F) return
            val h = Elm.kmCandidates(dashKm, mapOf(e.resp to listOf(p)))
            if (h.isEmpty()) return
            // a second read must give the same bytes, or it's a coincidence in a changing value
            val again = askAgain(e, c)
            for (x in h) {
                hits += r to x
                if (again == p) {
                    val what = "diagnostic $e $label: $x"
                    found += what
                    log("!!  ODOMETER CANDIDATE  $what")
                    onStep("ODOMETER CANDIDATE: $e $label")
                } else log("   weak candidate (second read differs: ${again?.let(::hex) ?: "no reply"}): $e $label: $x")
            }
        }
        fun ask(e: Ecu, c: String, timeoutMs: Long = 2000): List<Int>? = Elm.isoTpPayloads(readOnly(c, timeoutMs))[e.resp]?.takeIf { it.isNotEmpty() }
        /** Errors in one module or range are logged and skipped; Stop and a lost link end the scan. */
        fun guarded(what: String, block: () -> Unit) {
            try { block() } catch (x: StopRequested) { throw x } catch (x: LinkLost) { throw x } catch (x: Exception) {
                log("!!  $what failed: ${x.javaClass.simpleName}: ${x.message}; going on")
                try { link.interrupt() } catch (_: Exception) {}
            }
        }

        try {
            // 1. which modules answer
            diagSetup(0x32, rxLow = rxLow) // 200 ms per reply
            val order = (0x7E0..0x7E7) + (0x700..0x7FF).filter { it !in 0x7E0..0x7EF && it != 0x7DF }
            val replyIds = mutableSetOf<Int>()
            log("   looking for modules: 22 F190 to ${order.size} request IDs, replies accepted on %03X..7FF".format(rxLow))
            for ((i, req) in order.withIndex()) {
                checkStop()
                if (req in broadcast || req in replyIds) continue
                if (i % 32 == 0) onStep("Diag: looking for modules ${i + 1}/${order.size}")
                guarded("module search at %03X".format(req)) {
                    diagHeader(req)
                    val replies = Elm.isoTpPayloads(readOnly("22F190")).filter { (id, p) -> id in rxLow..0x7FF && id !in broadcast && p.isNotEmpty() }
                    for ((resp, p) in replies) {
                        // confirm: the same module answers the same request again
                        val again = Elm.isoTpPayloads(readOnly("22F190"))[resp]
                        if (again == null) { log("   %03X answered %03X once, not again: ignored".format(resp, req)); continue }
                        val e = Ecu(req, resp, p)
                        ecus += e
                        replyIds += resp
                        log("== Module $e answers: ${hex(p)}" + (Elm.negative(p)?.let { "  ($it)" } ?: "  (${Elm.ascii(p)})"))
                    }
                }
            }
            log("== ${ecus.size} module(s): " + ecus.joinToString(" ") + if (ecus.isEmpty()) " (none answered)" else "")
            val sweep = ecus.distinctBy { it.resp }.sortedBy { if (it.req == 0x7E0) 1 else 0 } // engine ECU last: the dash or body module is likelier

            // 2. identification, KWP services, fault codes
            for (e in sweep) guarded("module $e") {
                checkStop()
                log("== Module $e: identification, fault codes" + if (e.uds) "" else " (answers 22 with 'service not supported': KWP2000)")
                onStep("Diag: identifying $e")
                diagSetup(0x19, e.req, e.resp)
                if (e.uds) for (did in 0xF180..0xF19F) {
                    checkStop()
                    val c = "22%04X".format(did)
                    val p = ask(e, c) ?: continue
                    if (p[0] == 0x62) record(e, c, p)
                }
                val p1a = ask(e, "1A80")
                if (p1a != null && p1a[0] != 0x7F) for (opt in 0x80..0x9F) {
                    checkStop()
                    val p = ask(e, "1A%02X".format(opt)) ?: continue
                    if (p[0] == 0x5A) record(e, "1A%02X".format(opt), p)
                }
                val p21 = ask(e, "2101")
                if (p21 != null && !(p21[0] == 0x7F && p21.getOrNull(2) == 0x11)) {
                    log("   $e speaks service 21: reading local IDs 00..FF")
                    for (lid in 0x00..0xFF) {
                        checkStop()
                        val p = ask(e, "21%02X".format(lid)) ?: continue
                        if (p[0] == 0x61) record(e, "21%02X".format(lid), p)
                    }
                }
                val dtc = ask(e, "1902FF")
                if (dtc != null && dtc[0] == 0x59) {
                    record(e, "1902FF", dtc, "fault codes")
                    val codes = dtc.drop(3).chunked(4).filter { it.size == 4 }.map { it.take(3) }
                    for (code in codes.take(12)) {
                        val d = code.joinToString("") { "%02X".format(it) }
                        ask(e, "1904${d}FF", 3000)?.let { if (it[0] == 0x59) record(e, "1904${d}FF", it, "snapshot of $d") }
                        ask(e, "1906${d}FF", 3000)?.let { if (it[0] == 0x59) record(e, "1906${d}FF", it, "extended data of $d") }
                    }
                } else if (dtc != null) log("   $e 19 02: ${Elm.negative(dtc) ?: hex(dtc)}")
            }

            // 3. DID sweep
            val udsEcus = sweep.filter { it.uds }
            if (udsEcus.isEmpty()) return result
            val total = ranges.sumOf { it.count() } * udsEcus.size
            log("== DID sweep: ${udsEcus.joinToString(" ")}, ${ranges.size} range(s), $total reads; stops after ${budgetMs / 60_000} min or on Stop")
            val t0 = System.nanoTime()
            var done = 0
            var budgetUsed = false
            sweep@ for (range in ranges) for (e in udsEcus) {
              if (budgetUsed) break@sweep
              guarded("$e %04X-%04X".format(range.first, range.last)) {
                diagSetup(0x19, e.req, e.resp)
                // "22F190 1": the adapter returns as soon as one reply is in, instead of waiting out the timeout
                val fast = ask(e, "22F190 1") != null
                val nrc = sortedMapOf<Int, MutableList<Int>>()
                var silent = 0
                var streak = 0
                var answered = false
                val tr = System.nanoTime()
                var did = range.first
                while (did <= range.last) {
                    checkStop()
                    if ((System.nanoTime() - t0) / 1_000_000 > budgetMs) { log("== DID sweep: time budget used up at $e %04X".format(did)); budgetUsed = true; return@guarded }
                    val c = "22%04X".format(did)
                    var raw = readOnly(if (fast) "$c 1" else c)
                    var p = Elm.isoTpPayloads(raw)[e.resp]?.takeIf { it.isNotEmpty() }
                    val firstFrame = raw.lines().any { Elm.hexTokens(it)?.getOrNull(1)?.shr(4) == 1 }
                    val code = if (p != null && p[0] == 0x7F) p.getOrNull(2) else null
                    if (fast && ((p != null && p[0] == 0x62 && firstFrame) || code == 0x78 || code == 0x21)) {
                        // a multi-frame reply, "response pending" or "busy": let the module finish, then read it again in full
                        Thread.sleep(if (code == 0x21) 200 else 1_200)
                        raw = readOnly(c, 5000)
                        p = Elm.isoTpPayloads(raw)[e.resp]?.takeIf { it.isNotEmpty() } ?: p
                    }
                    when {
                        p == null -> { silent++; streak++ }
                        p[0] == 0x7F -> { nrc.getOrPut(p.getOrElse(2) { 0 }) { mutableListOf() } += did; streak = 0; answered = true }
                        p[0] == 0x62 -> { record(e, c, p); streak = 0; answered = true }
                        else -> { log("   $e $c: unexpected ${hex(p)}"); streak = 0 }
                    }
                    if (++done % 128 == 0) onStep("Diag: DIDs $done/$total, $e %04X".format(did) +
                        if (found.isNotEmpty()) " · ${found.size} candidate(s)!" else "")
                    // A module that answered before and now says nothing 32 times running: the adapter may
                    // have reset or the module gone quiet. Set up again, check, and repeat those 32.
                    if (streak >= 32 && answered) {
                        log("   $e: 32 reads without a reply after %04X; setting up again".format(did))
                        diagSetup(0x19, e.req, e.resp)
                        streak = 0
                        answered = false
                        if (ask(e, "22F190") != null) { silent -= 32; done -= 32; did -= 31; continue }
                        log("   $e no longer answers: rest of %04X-%04X skipped".format(range.first, range.last))
                        break
                    }
                    did++
                }
                val ms = (System.nanoTime() - tr) / 1e6 / range.count()
                log("   %s %04X-%04X: %.0f ms a read; no reply %d; %s".format(e, range.first, range.last, ms, silent,
                    nrc.entries.joinToString("; ") { (code, dids) ->
                        "${Elm.nrcName(code)} x${dids.size}" + if (code != 0x31 && dids.size <= 64) " [" + dids.joinToString(" ") { "%04X".format(it) } + "]" else ""
                    }.ifEmpty { "no negative replies" }))
              }
            }
            log("== DID sweep " + if (budgetUsed) "ended by its time budget" else "finished")
        } catch (e: StopRequested) {
            log("== Diagnostic scan stopped by the user")
            throw e
        } finally {
            log("== Diagnostic scan: ${ecus.size} module(s), ${reads.size} positive read(s), ${hits.size} km match(es), ${found.size} candidate(s) in this connection")
            for ((r, h) in hits) log("   match ${r.ecu} ${r.request}: $h")
            try { reset() } catch (_: Exception) {}
        }
        return result
    }

    /** Re-read a diagnostic request in full (no reply-count digit), for confirming a candidate. */
    private fun askAgain(e: Ecu, c: String): List<Int>? =
        Elm.isoTpPayloads(readOnly(c, 5000))[e.resp]?.takeIf { it.isNotEmpty() }

    @Volatile private var fcOn = false

    /**
     * Request mode for diagnostics, every setting checked: protocol 6, CAN
     * auto-formatting on (never raw), [st] x 4 ms reply timeout, fixed
     * timing, replies filtered to [resp] (or to [rxLow]..0x7FF), and the
     * header and flow control set to [req].
     */
    private fun diagSetup(st: Int, req: Int? = null, resp: Int? = null, rxLow: Int = 0x700) {
        reset()
        fcOn = false
        expectOk("ATSP6"); expectOk("ATCAF1")
        cmd("ATAT0"); cmd("ATST %02X".format(st))
        if (resp != null) expectOk("ATCRA %03X".format(resp))
        else { expectOk("ATCF %03X".format(rxLow and 0x700)); expectOk("ATCM %03X".format(rxLow and 0x700)) }
        if (req != null) diagHeader(req)
    }

    /**
     * Request header [req], and ISO-TP flow control sent to the same ID:
     * left to itself the adapter would send it to the reply ID minus 8,
     * which for some modules is the wrong ID, and their long replies would
     * be cut after the first frame. Flow control is "clear to send, no
     * block limit, no gap" (30 00 00). Both stay in 0x700..0x7FF.
     */
    private fun diagHeader(req: Int) {
        check(req in 0x700..0x7FF && req !in 0x7E8..0x7EF) { "request ID %03X is outside the diagnostic range".format(req) }
        expectOk("ATSH %03X".format(req))
        if (fcUnsupported) return
        if (!ok("ATFCSH %03X".format(req))) { fcRefused(); return }
        if (!fcOn) {
            if (!ok("ATFCSD 300000") || !ok("ATFCSM1")) { fcRefused(); return }
            fcOn = true
        }
    }

    @Volatile private var fcUnsupported = false
    private fun fcRefused() {
        fcUnsupported = true
        cmd("ATFCSM0")
        log("!!  the adapter refuses custom flow control: long replies may be cut after the first frame")
    }

    /**
     * Passive key-off / key-on capture: some modules send a value only when
     * the ignition goes off or comes on. For each ID range in turn the app
     * listens while the rider turns the key OFF ([offMs]) and back ON
     * ([onMs]), following [prompt]. Logs every ID with its payloads and when
     * it first appeared, and marks IDs that Discover didn't see.
     * If the adapter loses power with the key off, the diagnostic port's 12 V
     * is switched: the step ends with "connection lost".
     */
    fun keyCycle(offMs: Long = 12_000, onMs: Long = 35_000, prompt: (String, String) -> Unit = { _, _ -> }) {
        val known = lastDiscovery?.ids?.keys ?: emptySet()
        val ranges = listOf(0x600 to 0x600, 0x400 to 0x600, 0x000 to 0x400)
        log("== Key cycle (passive): ${ranges.size} rounds of key OFF ${offMs / 1000} s, key ON ${onMs / 1000} s")
        for ((n, r) in ranges.withIndex()) {
            val (cf, cm) = r
            val label = "%03X-%03X".format(cf, cf or (cm.inv() and 0x7FF))
            passiveSetup()
            cmd("ATCRA")
            cmd("ATCF %03X".format(cf)); cmd("ATCM %03X".format(cm))
            val caps = sortedMapOf<Int, IdCapture>()
            val firstSeen = mutableMapOf<Int, Double>()
            for ((phase, ms) in listOf("OFF" to offMs, "ON" to onMs)) {
                checkStop()
                log("== Key cycle ${n + 1}/${ranges.size} ($label): key $phase now")
                prompt(if (phase == "OFF") "Turn the key OFF" else "Turn the key ON",
                    "Key cycle ${n + 1}/${ranges.size}, IDs $label · engine stays off · ${ms / 1000} s")
                val t = System.nanoTime()
                while (true) {
                    val left = ms - (System.nanoTime() - t) / 1_000_000
                    if (left < 300) break
                    val end = mon(left) { line ->
                        val f = Elm.parseMonitorLine(line) ?: return@mon
                        val key = if (phase == "OFF") -f.id - 1 else f.id // keep the two phases apart
                        val c = caps.getOrPut(key) { IdCapture(f.id) }
                        if (key !in firstSeen) firstSeen[key] = (System.nanoTime() - t) / 1e9
                        c.frames++
                        val k = c.payloads[f.data]
                        if (k != null) c.payloads[f.data] = k + 1 else if (c.payloads.size < MAX_KEPT) c.payloads[f.data] = 1 else c.notKept++
                    }
                    if (end != MonitorEnd.ENDED_BY_ADAPTER) break
                }
                volts()
            }
            for ((key, c) in caps) {
                val phase = if (key < 0) "key OFF" else "key ON"
                log("   %s, first after %.1f s%s:".format(phase, firstSeen[key] ?: 0.0, if (c.id !in known) "  NEW: not seen by Discover" else ""))
                logCapture(c)
            }
        }
        reset()
        log("== Key cycle done")
    }

    /**
     * Watch while the rear wheel turns on the stand: repeats a short capture
     * of every ID, PID 0D (speed) and any diagnostic read that matched the
     * dash km, so a counter that rises with distance shows up in the log.
     * Runs for [durationMs] or until Stop.
     */
    fun watch(durationMs: Long = 4 * 60_000L, dashKm: Double? = null, candidates: List<DiagRead> = emptyList(), onStep: (String) -> Unit = {}) {
        val ids = (lastDiscovery ?: discoverIds()).ids.keys
        log("== Watch (wheel turning): ${ids.size} IDs, ${candidates.size} diagnostic candidate(s), ${durationMs / 1000} s")
        val t0 = System.nanoTime()
        var pass = 0
        try {
            while ((System.nanoTime() - t0) / 1_000_000 < durationMs) {
                checkStop()
                pass++
                val secs = (System.nanoTime() - t0) / 1e9
                prepareRequests()
                val speed = Elm.mode01Payloads(request("010D"), 0x0D).firstOrNull()?.firstOrNull()
                log("== Watch pass $pass at %.0f s: PID 0D %s".format(secs, speed?.let { "$it km/h" } ?: "no reply"))
                onStep("Watch pass $pass · ${speed ?: "?"} km/h · %.0f s".format(secs))
                for (r in candidates) {
                    diagSetup(0x19, r.ecu.req, r.ecu.resp)
                    val p = Elm.isoTpPayloads(readOnly(r.request, 5000, quiet = false))[r.ecu.resp]
                    log("   ${r.ecu} ${r.request}: ${p?.let(::hex) ?: "no reply"}")
                }
                captureIds(ids, perIdMs = 1_200, dashKm = dashKm, label = "Watch pass $pass capture")
            }
        } catch (e: StopRequested) {
            log("== Watch stopped by the user")
        }
        reset()
    }

    data class DeepSummary(val init: InitInfo, val ids: Int, val ext: Int, val vin: PidRead, val diag: DiagResult?, val found: List<String>)

    /**
     * Everything in one go, engine running: init, long discovery (busy
     * buckets split), a capture of every ID sized to its rate, a 29-bit
     * listen, every PID and mode 09 item, the VIN, then the diagnostic scan,
     * which runs until [diagBudgetMs] or Stop. Ends with a DEEP SUMMARY line.
     */
    fun deepScan(bike: String, dashKm: Double?, bucketMs: Long = 10_000, diagBudgetMs: Long = 60 * 60_000L,
                 didRanges: List<IntRange> = DID_RANGES, extMs: Long = 20_000,
                 captureMinMs: Long = 4_000, captureMaxMs: Long = 20_000, onStep: (String) -> Unit = {}): DeepSummary {
        log("######## DEEP SCAN: $bike ########")
        log("   dash odometer entered: " + (dashKm?.let { "%.1f km".format(it) } ?: "none"))
        found.clear()
        var ids = 0; var ext = 0
        var vin = PidRead(false, "not read")
        var diag: DiagResult? = null
        val init = init()
        /** One phase failing (an odd reply, a stuck adapter) is logged and the scan goes on; Stop and a lost link end it. */
        fun phase(name: String, block: () -> Unit) {
            onStep(name)
            try { block() } catch (x: StopRequested) { throw x } catch (x: LinkLost) { throw x } catch (x: Exception) {
                log("!!  $name failed: ${x.javaClass.simpleName}: ${x.message}; going on with the next step")
                try { link.interrupt() } catch (_: Exception) {}
            }
        }
        try {
            var d: Discovery? = null
            phase("Discover (long)") { d = discoverIds(bucketMs, split = true) { i, n -> onStep("Discover $i/$n") }; ids = d!!.ids.size }
            d?.let { disc ->
                // enough frames to see a multiplexed frame cycle: about 80, between 4 and 20 s per ID
                val window = { id: Int ->
                    val s = disc.ids[id]
                    val rate = if (s == null || s.secs <= 0) 1.0 else s.count / s.secs
                    (80_000 / maxOf(rate, 0.1)).toLong().coerceIn(captureMinMs, captureMaxMs)
                }
                phase("Capture") { captureIds(disc.ids.keys, dashKm = dashKm, windowFor = window) { i, n -> onStep("Capture $i/$n") } }
            }
            phase("Battery") { volts() }
            phase("29-bit listen") { ext = listenExtended(extMs).size }
            var sup = emptySet<Int>()
            phase("OBD PIDs") { sup = supportedPids() }
            phase("Every PID") { readAllPids(sup, dashKm) }
            phase("Mode 09") { readMode09All() }
            phase("VIN") { vin = readVin() }
            phase("Battery") { volts() }
            phase("Diagnostic scan") { diag = diagScan(dashKm, diagBudgetMs, didRanges, onStep) }
        } catch (e: StopRequested) {
            log("== Deep scan stopped by the user")
        } finally {
            try { volts() } catch (_: Exception) {}
            val f = found.toList()
            log("DEEP SUMMARY bike=$bike | dash=" + (dashKm?.let { "%.0f km".format(it) } ?: "not entered") +
                " | VIN=" + (if (vin.ok) vin.text else "not available") + " | $ids CAN IDs, $ext 29-bit" +
                " | modules=" + (diag?.ecus?.joinToString(" ") ?: "not scanned") +
                " | odometer candidates=${f.size}")
            for (x in f) log("   FOUND $x")
        }
        return DeepSummary(init, ids, ext, vin, diag, found.toList())
    }

    /** Back to plain request mode: defaults, no filters, CAN auto-formatting on. */
    private fun reset() {
        cmd("ATD")
        settings()
        cmd("ATCSM1")
    }

    /** Request mode: protocol 6 and CAN auto-formatting on, both checked, so a request can never go out raw. */
    private fun prepareRequests() {
        reset()
        expectOk("ATSP6")
        expectOk("ATCAF1")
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
        if (!c.replace(" ", "").uppercase().startsWith("AT")) {
            try { expectOk("ATSP6"); expectOk("ATCAF1") } catch (e: AdapterError) {
                log("REFUSED  $command: ${e.message}")
                return listOf("REFUSED: ${e.message}")
            }
        }
        return cmd(c, 5000)
    }

    companion object {
        /** Distinct payloads kept per ID for the km search, and shown per ID in the log. */
        const val MAX_KEPT = 2048
        const val MAX_SHOWN = 32

        /**
         * DID sweep order, likeliest first: identification, OBD-as-DID (F4A6
         * is the odometer there), DD00 (some makers' odometer DIDs), the
         * low manufacturer ranges and the supplier range FD00..FEFF, then
         * everything else, so a long enough run covers all 65536.
         */
        val DID_RANGES: List<IntRange> = run {
            val first = listOf(0xF180..0xF1FF, 0xF400..0xF4FF, 0xDD00..0xDDFF, 0x0100..0x01FF, 0x0200..0x03FF,
                0x1000..0x10FF, 0x2000..0x20FF, 0xFD00..0xFEFF, 0x0000..0x00FF, 0x0400..0x0FFF)
            val taken = BooleanArray(0x10000)
            for (r in first) for (d in r) taken[d] = true
            val rest = mutableListOf<IntRange>()
            var d = 0
            while (d < 0x10000) {
                if (taken[d]) { d++; continue }
                val end = minOf(d or 0xFFF, 0xFFFF) // in blocks of up to 4096
                var e = d
                while (e < end && !taken[e + 1]) e++
                rest += d..e
                d = e + 1
            }
            first + rest
        }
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
