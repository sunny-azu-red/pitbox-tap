package dev.ktmodo.probe

import java.io.IOException

class ElmTimeout(val partial: String) : IOException("ELM327 did not answer in time")

class LinkLost : IOException("connection to the adapter was lost")

enum class MonitorEnd { TIME_UP, ENDED_BY_ADAPTER }

/** A serial pipe to an ELM327: the real BLE link or the simulator. */
interface ElmLink {
    /**
     * Send one command line and return the raw reply up to (not including)
     * the '>' prompt. [quiet]: don't log TX/RX (long sweeps log a summary
     * instead); a timeout is still logged.
     */
    fun send(cmd: String, timeoutMs: Long = 3000, quiet: Boolean = false): String

    /**
     * Send a monitor command (ATMA) and stream reply lines to [onLine] for
     * [durationMs], or until [shouldStop] says so, then stop it. Returns how
     * the monitor ended.
     */
    fun monitor(cmd: String, durationMs: Long, shouldStop: () -> Boolean = { false }, onLine: (String) -> Unit): MonitorEnd

    /** Get back to a known idle prompt after a timeout. Never repeats a command. */
    fun interrupt()

    fun close()
}

/**
 * ELM327 framing over any byte transport. The transport calls [onBytes] with
 * whatever chunk arrived (BLE notifications are 20-byte-ish fragments) and
 * implements [writeRaw]. Shared by [BleElmLink] and [SimElmLink], so the
 * simulator exercises exactly this code.
 *
 * Two ELM327 rules shape it:
 * - A bare CR repeats the previous command. So nothing here ever sends a
 *   bare CR: a monitor or a busy adapter is stopped with a SPACE. Any
 *   character stops it, and an idle adapter ignores spaces inside a command
 *   line, so a stray space can't trigger anything.
 * - After a stop or timeout, a late prompt could shift every later reply by
 *   one command. [resync] sends ATI until the reply really is ATI's.
 */
abstract class StreamElmLink(protected val log: (String) -> Unit) : ElmLink {
    private val lock = Object()
    private val buf = StringBuilder()
    @Volatile private var dead = false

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

    /** The transport is gone: every wait ends at once with [LinkLost]. */
    fun markDead() {
        synchronized(lock) {
            dead = true
            lock.notifyAll()
        }
    }

    val isDead get() = dead

    private fun clear() = synchronized(lock) { buf.setLength(0) }

    private fun write(s: String) {
        if (dead) throw LinkLost()
        writeRaw(s.toByteArray(Charsets.US_ASCII))
    }

    override fun send(cmd: String, timeoutMs: Long, quiet: Boolean): String {
        clear()
        if (!quiet) log("TX  $cmd")
        write(cmd + "\r")
        try {
            val r = waitPrompt(timeoutMs)
            if (!quiet) log("RX  ${Elm.show(r).ifEmpty { "(empty)" }}")
            return r
        } catch (e: ElmTimeout) {
            log("RX  (no prompt after $timeoutMs ms for $cmd; partial: ${Elm.show(e.partial)})")
            throw e
        }
    }

    private fun waitPrompt(timeoutMs: Long): String {
        val deadline = System.nanoTime() + timeoutMs * 1_000_000
        synchronized(lock) {
            while (true) {
                if (dead) throw LinkLost()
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

    /** Complete lines from the buffer, and whether a prompt was reached (monitor ended). Call under [lock]. */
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

    override fun monitor(cmd: String, durationMs: Long, shouldStop: () -> Boolean, onLine: (String) -> Unit): MonitorEnd {
        clear()
        log("TX  $cmd   (monitoring for $durationMs ms)")
        write(cmd + "\r")
        val end = System.nanoTime() + durationMs * 1_000_000
        val echo = cmd.replace(" ", "")
        val emit = { ls: List<String> -> ls.filter { it.replace(" ", "") != echo }.forEach(onLine) }
        while (true) {
            val (lines, prompt) = synchronized(lock) {
                if (dead) throw LinkLost()
                var r = takeLines()
                if (!r.second && r.first.isEmpty()) {
                    val left = (end - System.nanoTime()) / 1_000_000
                    if (left > 0) {
                        lock.wait(minOf(left, 100))
                        r = takeLines() // read again, so a prompt that arrived while waiting isn't missed
                    }
                }
                r
            }
            emit(lines)
            if (prompt) {
                log("RX  (monitor ended by the adapter)")
                return MonitorEnd.ENDED_BY_ADAPTER
            }
            if (System.nanoTime() >= end || shouldStop()) break
        }
        // Time is up. Check once more under the lock: if the adapter already
        // ended the monitor, it is idle and must not be sent anything.
        val (tail, ended) = synchronized(lock) { takeLines() }
        emit(tail)
        if (ended) {
            log("RX  (monitor ended by the adapter)")
            return MonitorEnd.ENDED_BY_ADAPTER
        }
        for (attempt in 1..3) {
            write(" ") // stops ATMA; never repeats a command
            val deadline = System.nanoTime() + 1500L * 1_000_000
            while (System.nanoTime() < deadline) {
                val (ls, p) = synchronized(lock) {
                    if (dead) throw LinkLost()
                    var r = takeLines()
                    if (!r.second) { lock.wait(100); r = takeLines() }
                    r
                }
                emit(ls)
                if (p) {
                    log("TX  ␠   (monitor stopped)")
                    return MonitorEnd.TIME_UP
                }
            }
        }
        log("!!  monitor did not stop after 3 attempts")
        resync()
        return MonitorEnd.TIME_UP
    }

    /**
     * After a timeout: a SPACE interrupts a busy adapter (it answers
     * "STOPPED" and a prompt) and is ignored by an idle one, which can then
     * leave nothing pending. Then [resync].
     */
    override fun interrupt() {
        write(" ")
        try { waitPrompt(1000) } catch (_: ElmTimeout) {}
        resync()
    }

    /** Re-align replies with commands: ATI until the reply is really ATI's. */
    private fun resync() {
        for (attempt in 1..3) {
            Thread.sleep(200)
            clear()
            try {
                val r = send("ATI", 1500)
                if (r.contains("ELM", ignoreCase = true)) {
                    clear()
                    log("..  resynced with the adapter")
                    return
                }
            } catch (_: ElmTimeout) {
            }
        }
        clear()
        log("!!  adapter still not answering")
    }
}
