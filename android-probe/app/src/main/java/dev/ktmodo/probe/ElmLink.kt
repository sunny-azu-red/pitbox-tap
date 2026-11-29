package dev.ktmodo.probe

import java.io.IOException

class ElmTimeout(val partial: String) : IOException("ELM327 did not answer in time")

enum class MonitorEnd { TIME_UP, ENDED_BY_ADAPTER }

/** A serial pipe to an ELM327: the real BLE link or the simulator. */
interface ElmLink {
    /** Send one command line and return the raw reply up to (not including) the '>' prompt. */
    fun send(cmd: String, timeoutMs: Long = 3000): String

    /**
     * Send a monitor command (ATMA) and stream reply lines to [onLine] for
     * [durationMs], then stop it. Returns how the monitor ended.
     */
    fun monitor(cmd: String, durationMs: Long, onLine: (String) -> Unit): MonitorEnd

    /** Get back to a prompt after a timeout. */
    fun interrupt()

    fun close()
}

/**
 * ELM327 framing over any byte transport. The transport calls [onBytes] with
 * whatever chunk arrived (BLE notifications are 20-byte-ish fragments) and
 * implements [writeRaw]. Shared by [BleElmLink] and [SimElmLink], so the
 * simulator exercises exactly this code.
 */
abstract class StreamElmLink(protected val log: (String) -> Unit) : ElmLink {
    private val lock = Object()
    private val buf = StringBuilder()

    protected abstract fun writeRaw(data: ByteArray)

    fun onBytes(data: ByteArray) {
        synchronized(lock) {
            for (b in data) {
                val ch = (b.toInt() and 0xFF).toChar()
                if (ch != '\u0000') buf.append(ch)
            }
            lock.notifyAll()
        }
    }

    private fun clear() = synchronized(lock) { buf.setLength(0) }

    private fun write(s: String) = writeRaw(s.toByteArray(Charsets.US_ASCII))

    override fun send(cmd: String, timeoutMs: Long): String {
        clear()
        log("TX  $cmd")
        write(cmd + "\r")
        try {
            val r = waitPrompt(timeoutMs)
            log("RX  ${Elm.show(r).ifEmpty { "(empty)" }}")
            return r
        } catch (e: ElmTimeout) {
            log("RX  (no prompt after $timeoutMs ms; partial: ${Elm.show(e.partial)})")
            throw e
        }
    }

    private fun waitPrompt(timeoutMs: Long): String {
        val deadline = System.nanoTime() + timeoutMs * 1_000_000
        synchronized(lock) {
            while (true) {
                val i = buf.indexOf(">")
                if (i >= 0) {
                    val r = buf.substring(0, i)
                    buf.delete(0, i + 1)
                    return r
                }
                val left = (deadline - System.nanoTime()) / 1_000_000
                if (left <= 0) throw ElmTimeout(buf.toString())
                lock.wait(left)
            }
        }
    }

    /** Complete lines from the buffer, and whether a prompt was reached (monitor ended). */
    private fun takeLines(): Pair<List<String>, Boolean> {
        val out = mutableListOf<String>()
        while (true) {
            var idx = -1
            for (k in buf.indices) {
                val c = buf[k]
                if (c == '\r' || c == '\n' || c == '>') { idx = k; break }
            }
            if (idx < 0) return out to false
            val c = buf[idx]
            val line = buf.substring(0, idx).trim()
            buf.delete(0, idx + 1)
            if (line.isNotEmpty()) out += line
            if (c == '>') return out to true
        }
    }

    override fun monitor(cmd: String, durationMs: Long, onLine: (String) -> Unit): MonitorEnd {
        clear()
        log("TX  $cmd   (monitoring for $durationMs ms)")
        write(cmd + "\r")
        val end = System.nanoTime() + durationMs * 1_000_000
        val echo = cmd.replace(" ", "")
        var endedByAdapter = false
        while (true) {
            val (lines, prompt) = synchronized(lock) {
                val r = takeLines()
                if (!r.second && r.first.isEmpty()) {
                    val left = (end - System.nanoTime()) / 1_000_000
                    if (left > 0) lock.wait(minOf(left, 100))
                }
                r
            }
            lines.filter { it.replace(" ", "") != echo }.forEach(onLine)
            if (prompt) { endedByAdapter = true; break }
            if (System.nanoTime() >= end) break
        }
        if (endedByAdapter) {
            log("RX  (monitor ended by the adapter)")
            return MonitorEnd.ENDED_BY_ADAPTER
        }
        // Any character stops ATMA. Collect what is left up to the prompt.
        for (attempt in 1..3) {
            write("\r")
            try {
                val rest = waitPrompt(1500)
                Elm.lines(rest).filter { it.replace(" ", "") != echo }.forEach(onLine)
                log("TX  ⏎   (monitor stopped)")
                return MonitorEnd.TIME_UP
            } catch (_: ElmTimeout) {
                synchronized(lock) { takeLines().first }.forEach(onLine)
            }
        }
        log("!!  monitor did not stop after 3 attempts")
        return MonitorEnd.TIME_UP
    }

    /**
     * After a timeout: a CR interrupts a busy ELM327. If it was already idle,
     * the CR repeats the previous command, which [Probe] only ever sends from
     * its own fixed, read-only set.
     */
    override fun interrupt() {
        for (attempt in 1..2) {
            write("\r")
            try {
                waitPrompt(1500)
                clear()
                log("..  resynced with the adapter")
                return
            } catch (_: ElmTimeout) {
            }
        }
        clear()
        log("!!  adapter still not answering")
    }
}
