package dev.ktmodo.probe

/**
 * Pure ELM327 helpers (no Android imports, unit-tested on the JVM).
 *
 * Assumes the adapter is set to spaces on (ATS1) and, for bus data, headers
 * on (ATH1), which is what [Probe] configures.
 */
object Elm {

    /** A CAN frame as printed by the ELM327 monitor (ATMA, headers on, CAF off). */
    data class Frame(val id: Int, val data: List<Int>)

    /** Adapter or bus error replies. */
    private val ERRORS = listOf(
        "NO DATA", "CAN ERROR", "UNABLE TO CONNECT", "BUS INIT", "BUS ERROR", "BUS BUSY",
        "BUFFER FULL", "STOPPED", "DATA ERROR", "FB ERROR", "LV RESET", "ACT ALERT",
        "RX ERROR", "ERR", "TIMEOUT", "?",
    )

    /**
     * Non-empty reply lines without the prompt, "SEARCHING..." and the echo of
     * [sentCmd] (if echo is still on).
     */
    fun lines(raw: String, sentCmd: String? = null): List<String> {
        val out = raw.split('\r', '\n')
            .map { it.trim().trimEnd('>').trim() }
            .filter { it.isNotEmpty() && !it.startsWith("SEARCHING") }
        if (sentCmd != null && out.isNotEmpty() &&
            out[0].replace(" ", "").equals(sentCmd.replace(" ", ""), ignoreCase = true)
        ) return out.drop(1)
        return out
    }

    /** The first error line in a reply, or null. */
    fun errorOf(lines: List<String>): String? =
        lines.firstOrNull { l -> ERRORS.any { e -> l.uppercase().startsWith(e) } }

    /** Hex tokens of one line ("7E8 06 41 00 BE ..." -> [0x7E8, 6, 0x41, 0, 0xBE]); null if any token isn't hex. */
    fun hexTokens(line: String): List<Int>? {
        val t = line.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
        if (t.isEmpty()) return null
        return t.map { tok -> if (tok.length in 1..8 && tok.all { it.isDigit() || it.uppercaseChar() in 'A'..'F' }) tok.toLong(16).toInt() else return null }
    }

    /**
     * Mode 01 replies: for every responding ECU line, the data bytes after
     * "41 <pid>". Works with headers on or off.
     */
    fun mode01Payloads(raw: String, pid: Int): List<List<Int>> =
        lines(raw).mapNotNull { line ->
            val t = hexTokens(line) ?: return@mapNotNull null
            val i = (0 until t.size - 1).firstOrNull { t[it] == 0x41 && t[it + 1] == pid } ?: return@mapNotNull null
            t.drop(i + 2)
        }

    /**
     * Decode a "supported PIDs" bitmap (4 bytes A..D) returned for [base]
     * (0x00, 0x20, ...). Bit 7 of A is PID base+1, bit 0 of D is base+0x20.
     */
    fun supportedFromBitmap(base: Int, bytes: List<Int>): Set<Int> {
        val out = sortedSetOf<Int>()
        for (byteIdx in 0 until minOf(4, bytes.size))
            for (bit in 7 downTo 0)
                if ((bytes[byteIdx] shr bit) and 1 == 1) out += base + byteIdx * 8 + (7 - bit) + 1
        return out
    }

    /**
     * Reassemble ISO-TP (ISO 15765-2) replies printed with headers on and CAN
     * auto-formatting on: "7E8 10 14 49 02 01 ..." (first frame), "7E8 21 ..."
     * (consecutive frames) or "7E8 06 41 ..." (single frame). Returns the
     * payload per responding ECU header, in arrival order.
     */
    fun isoTpPayloads(raw: String): Map<Int, List<Int>> {
        val acc = linkedMapOf<Int, MutableList<Int>>()
        val want = mutableMapOf<Int, Int>()
        for (line in lines(raw)) {
            val toks = line.trim().split(Regex("\\s+"))
            if (toks.size < 2 || toks[0].length != 3) continue
            val t = hexTokens(line) ?: continue
            val header = t[0]
            val pci = t[1]
            when (pci shr 4) {
                0 -> { acc[header] = t.drop(2).take(pci and 0x0F).toMutableList(); want[header] = pci and 0x0F }
                1 -> if (t.size >= 3) { want[header] = ((pci and 0x0F) shl 8) or t[2]; acc[header] = t.drop(3).toMutableList() }
                2 -> acc[header]?.addAll(t.drop(2))
            }
        }
        return acc.mapValues { (h, d) -> d.take(want[h] ?: d.size) }
    }

    /** A plausible VIN: 17 characters, digits and capitals without I, O, Q. */
    fun isVin(s: String) = s.length == 17 && s.all { it.isDigit() || (it in 'A'..'Z' && it !in "IOQ") }

    /**
     * VIN from a mode 09 PID 02 payload ("49 02 01" + 17 ASCII bytes) or a
     * UDS ReadDataByIdentifier F190 payload ("62 F1 90" + 17 ASCII bytes).
     */
    fun vinFrom(payload: List<Int>): String? {
        val body = when {
            payload.size >= 3 && payload[0] == 0x49 && payload[1] == 0x02 -> payload.drop(if (payload.size >= 20) 3 else 2)
            payload.size >= 3 && payload[0] == 0x62 && payload[1] == 0xF1 && payload[2] == 0x90 -> payload.drop(3)
            else -> return null
        }
        val s = body.filter { it in 0x20..0x7E }.map { it.toChar() }.joinToString("").trim().takeLast(17)
        return s.takeIf(::isVin)
    }

    /** Negative response ("7F <service> <code>") in a payload, as text, or null. */
    fun negative(payload: List<Int>): String? {
        if (payload.size < 3 || payload[0] != 0x7F) return null
        val why = mapOf(0x11 to "service not supported", 0x12 to "sub-function not supported", 0x13 to "bad length",
            0x22 to "conditions not correct", 0x31 to "request out of range", 0x33 to "security access denied",
            0x7F to "service not supported in this session")
        return "negative response to service %02X: %s".format(payload[1], why[payload[2]] ?: "code %02X".format(payload[2]))
    }

    /** Printable-ASCII view of frame data ('.' for anything else), to spot text such as a VIN. */
    fun ascii(data: List<Int>) = data.joinToString("") { if (it in 0x20..0x7E) it.toChar().toString() else "." }

    /** SAE J1979 PID A6 (odometer): 4 bytes, unsigned, 0.1 km per bit. */
    fun odometerA6(payload: List<Int>): Double? {
        if (payload.size < 4) return null
        val v = (payload[0].toLong() shl 24) or (payload[1].toLong() shl 16) or (payload[2].toLong() shl 8) or payload[3].toLong()
        return v / 10.0
    }

    /** PID 0D (vehicle speed): 1 byte, km/h. */
    fun speed0D(payload: List<Int>): Int? = payload.firstOrNull()

    /**
     * One ATMA line with headers on and CAN auto-formatting off:
     * "55A 00 17 16 00 00 00 00 00" -> Frame(0x55A, [0, 0x17, 0x16, 0, 0, 0, 0, 0]).
     * Only 11-bit IDs (3 hex digits) are accepted; anything else returns null.
     */
    fun parseMonitorLine(line: String): Frame? {
        val toks = line.trim().split(Regex("\\s+"))
        if (toks.size < 2 || toks[0].length != 3) return null
        val t = hexTokens(line) ?: return null
        if (toks.drop(1).any { it.length != 2 }) return null
        return Frame(t[0], t.drop(1))
    }

    /**
     * KTM dash odometer frame 0x55A (seen on the 2026 390 Adventure and the
     * 2024 1390 Super Duke): D0..D2 big-endian, 0.1 km per bit.
     */
    fun odometer55A(f: Frame): Double? =
        if (f.id == 0x55A && f.data.size >= 3) ((f.data[0] shl 16) or (f.data[1] shl 8) or f.data[2]) / 10.0 else null

    /** One place in a captured payload that decodes to the odometer the rider read off the dash. */
    data class KmHit(val id: Int, val start: Int, val width: Int, val bigEndian: Boolean, val unit: String, val km: Double, val payload: List<Int>) {
        override fun toString() = "%03X bytes %d-%d %s, %s per bit -> %.2f km   (%s)".format(
            id, start, start + width - 1, if (bigEndian) "big-endian" else "little-endian", unit, km,
            payload.joinToString(" ") { "%02X".format(it) })
    }

    private val KM_UNITS = listOf("1 km" to 1.0, "0.1 km" to 10.0, "0.01 km" to 100.0, "1 m" to 1000.0)

    /**
     * Search captured payloads for the dash odometer [dashKm]: every
     * byte-aligned 2-, 3- and 4-byte field, both byte orders, scaled as km,
     * 0.1 km, 10 m or 1 m. The dash shows whole km and may round either way,
     * so a field matches if it lies within [dashKm - 1, dashKm + 1.5).
     * Returns one hit per (ID, field, order, unit), first payload kept.
     */
    fun kmCandidates(dashKm: Double, payloads: Map<Int, Collection<List<Int>>>): List<KmHit> {
        val hits = linkedMapOf<List<Any>, KmHit>()
        for ((id, list) in payloads) for (p in list) for (w in 2..4) for (s in 0..p.size - w) {
            val f = p.subList(s, s + w)
            for (be in listOf(true, false)) {
                val bytes = if (be) f else f.reversed()
                val v = bytes.fold(0L) { acc, b -> (acc shl 8) or b.toLong() }
                for ((unit, perKm) in KM_UNITS) {
                    val km = v / perKm
                    if (km >= dashKm - 1.0 && km < dashKm + 1.5)
                        hits.getOrPut(listOf(id, s, w, be, unit)) { KmHit(id, s, w, be, unit, km, p) }
                }
            }
        }
        return hits.values.toList()
    }

    /** Result of the manual-command allowlist check. */
    data class Verdict(val ok: Boolean, val reason: String)

    /**
     * Adapter commands the manual box may send: an explicit ALLOWLIST, not a
     * blocklist. Anything that can make the adapter transmit on its own
     * (custom flow control ATFC*, K-line inits, wakeups, RTR, other
     * protocols, extended addressing), send to arbitrary CAN IDs (ATSH other
     * than the OBD request IDs), drop silent monitoring (ATCSM0), switch off
     * CAN auto-formatting (ATCAF0: raw frames, so "0104" would go out as a
     * service 04 Clear DTCs), monitor (would hang the box) or write the
     * adapter's EEPROM (ATPP) is refused.
     */
    private val AT_ALLOWED = listOf(
        "I", "@1", "RV", "DP", "DPN", "D", "Z", "WS", "AR", "CAF1", "CSM1", "SP6",
        "E0", "E1", "H0", "H1", "S0", "S1", "L0", "L1", "AT0", "AT1", "AT2", "CRA",
    )
    private val AT_ALLOWED_RE = listOf(
        Regex("CRA[0-9A-F]{3}"),         // receive filter (receive-only)
        Regex("ST[0-9A-F]{2}"),          // reply timeout
        Regex("SH(7DF|7E[0-7])"),        // request header: functional 7DF or one ECU 7E0..7E7
    )

    /**
     * Manual-command check. Only letters, digits, spaces and '@' are
     * accepted, so a pasted CR/LF can't smuggle in a second command.
     * - AT commands: only [AT_ALLOWED] / [AT_ALLOWED_RE].
     * - Bus requests: only read-only services 0x01 (current data), 0x09
     *   (vehicle info) and 0x22 (ReadDataByIdentifier, one DID). Everything
     *   else is refused: 0x04 (clear DTCs), 0x10 (session control), 0x11
     *   (reset), 0x14 (clear DTCs), 0x27 (security), 0x2E (write), 0x2F, 0x31
     *   (routines), 0x3B, 0x3D ...
     * [Probe.manual] also forces CAN auto-formatting on before a bus request.
     */
    fun checkManual(cmd: String): Verdict {
        if (cmd.any { !(it == ' ' || it == '@' || (it.code < 128 && it.isLetterOrDigit())) })
            return Verdict(false, "only letters, digits and spaces are allowed (no line breaks or symbols)")
        val c = cmd.replace(" ", "").uppercase()
        if (c.isEmpty()) return Verdict(false, "empty (an empty line makes the ELM327 repeat the last command)")
        if (c.startsWith("AT")) {
            val rest = c.substring(2)
            return if (rest in AT_ALLOWED || AT_ALLOWED_RE.any { it.matches(rest) }) Verdict(true, "adapter command")
            else Verdict(false, "AT$rest is not on the adapter-command allowlist")
        }
        if (!c.all { it.isDigit() || it in 'A'..'F' } || c.length % 2 != 0)
            return Verdict(false, "not an AT command and not an even number of hex digits")
        return when (c.substring(0, 2)) {
            "01" -> if (c.length in 4..14) Verdict(true, "OBD-II mode 01 (read current data)") else Verdict(false, "mode 01 takes 1 to 6 PIDs")
            "09" -> if (c.length == 4) Verdict(true, "OBD-II mode 09 (read vehicle info)") else Verdict(false, "mode 09 takes one PID")
            "22" -> if (c.length == 6) Verdict(true, "UDS ReadDataByIdentifier (read-only)") else Verdict(false, "service 22 takes exactly one 2-byte DID")
            else -> Verdict(false, "service 0x${c.substring(0, 2)} is not on the read-only allowlist (01, 09, 22)")
        }
    }

    /** Printable form of a raw reply for the log: CR as ⏎. */
    fun show(raw: String): String = raw.replace("\r", "⏎").replace("\n", "")
}
