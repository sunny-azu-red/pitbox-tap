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

    /** Result of the manual-command allowlist check. */
    data class Verdict(val ok: Boolean, val reason: String)

    /** AT commands that act on the vehicle bus, or that would hang the command box. */
    private val BLOCKED_AT = listOf(
        "PP" to "programmable parameters (writes the adapter's EEPROM)",
        "RTR" to "sends a CAN remote frame",
        "FI" to "K-line fast init (transmits)",
        "SI" to "K-line slow init (transmits)",
        "SW" to "wakeup messages (transmit periodically)",
        "WM" to "wakeup messages (transmit periodically)",
        "MA" to "monitor: use the Listen / Discover buttons",
        "MR" to "monitor: use the Listen / Discover buttons",
        "MT" to "monitor: use the Listen / Discover buttons",
        "BRD" to "changes the adapter's baud rate",
        "BRT" to "changes the adapter's baud rate",
    )

    /**
     * Manual command allowlist.
     * - AT commands: allowed, except the ones in [BLOCKED_AT].
     * - Bus requests: only read-only services 0x01 (current data), 0x09
     *   (vehicle info) and 0x22 (ReadDataByIdentifier, one DID). Everything
     *   else is refused: 0x04 (clear DTCs), 0x10 (session control), 0x11
     *   (reset), 0x14 (clear DTCs), 0x27 (security), 0x2E (write), 0x2F, 0x31
     *   (routines), 0x3B, 0x3D ...
     */
    fun checkManual(cmd: String): Verdict {
        val c = cmd.replace(" ", "").uppercase()
        if (c.isEmpty()) return Verdict(false, "empty (an empty line makes the ELM327 repeat the last command)")
        if (c.startsWith("AT")) {
            val rest = c.substring(2)
            BLOCKED_AT.firstOrNull { rest.startsWith(it.first) }?.let { return Verdict(false, "AT${it.first}: ${it.second}") }
            return Verdict(true, "adapter command")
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
