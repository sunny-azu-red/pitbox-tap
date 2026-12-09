package dev.ktmodo.probe

import java.io.BufferedWriter
import java.io.File
import java.io.FileWriter
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Timestamped log, written through to files/logs/probe-<bike>-<time>.txt as
 * it happens, so nothing is lost if the app is closed. [onLine] feeds the UI.
 */
class SessionLog(private val dir: File, private val onLine: (String) -> Unit) {
    private val time = SimpleDateFormat("HH:mm:ss.SSS", Locale.US)
    private var writer: BufferedWriter? = null
    var file: File? = null
        private set

    @Synchronized
    fun start(bike: String) {
        writer?.close()
        dir.mkdirs()
        val tag = bike.trim().ifEmpty { "bike" }.replace(Regex("[^A-Za-z0-9._-]"), "_")
        val stamp = SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(Date())
        file = File(dir, "probe-$tag-$stamp.txt")
        writer = BufferedWriter(FileWriter(file!!, true))
        line("Session log ${file!!.name} (bike: ${bike.ifBlank { "?" }})")
    }

    @Synchronized
    fun line(s: String) {
        val l = "${time.format(Date())}  $s"
        writer?.apply { write(l); newLine(); flush() }
        onLine(l)
    }

    @Synchronized
    fun close() {
        writer?.close()
        writer = null
    }
}
