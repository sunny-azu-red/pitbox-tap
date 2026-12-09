package dev.ktmodo.probe

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.ClipData
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.WindowInsets
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.ListView
import android.widget.ScrollView
import android.widget.Spinner
import android.widget.TextView
import java.io.File
import java.util.concurrent.Executors

@SuppressLint("MissingPermission", "SetTextI18n")
class MainActivity : Activity() {

    private val ui = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private lateinit var log: SessionLog

    private lateinit var status: TextView
    private lateinit var sub: TextView
    private lateinit var logView: TextView
    private lateinit var logScroll: ScrollView
    private lateinit var bike: EditText
    private lateinit var sim: CheckBox
    private lateinit var scenario: Spinner
    private lateinit var devicesAdapter: ArrayAdapter<String>
    private lateinit var actionButtons: List<Button>

    private val found = linkedMapOf<String, Pair<BluetoothDevice, String>>()
    private var scanning = false
    private var scanGen = 0
    @Volatile private var link: ElmLink? = null
    @Volatile private var probe: Probe? = null
    @Volatile private var busy = false
    /** Counts the steps started, so a Stop timer only ever affects the step it was meant for. */
    private var jobGen = 0

    private val uiLines = ArrayDeque<String>()
    private var uiDirty = false

    @Volatile private var bikeTag = ""
    /** The odometer the rider read off the dash, if typed in. */
    @Volatile private var dashKm: Double? = null

    private val likely = Regex("vlink|vgate|obd|elm|v-link|icar|unnamed obd", RegexOption.IGNORE_CASE)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        // targetSdk 35 is edge-to-edge: keep content clear of the status/nav bars and keyboard
        val root = findViewById<View>(R.id.root)
        root.setOnApplyWindowInsetsListener { v, insets ->
            val b = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.ime())
            val dp = resources.displayMetrics.density
            v.setPadding(b.left + (8 * dp).toInt(), b.top + (4 * dp).toInt(), b.right + (8 * dp).toInt(), b.bottom + (4 * dp).toInt())
            insets
        }

        status = findViewById(R.id.status)
        sub = findViewById(R.id.sub)
        logView = findViewById(R.id.log)
        logScroll = findViewById(R.id.logScroll)
        bike = findViewById(R.id.bike)
        bike.addTextChangedListener(object : android.text.TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun afterTextChanged(s: android.text.Editable?) { bikeTag = s?.toString()?.trim().orEmpty() }
        })
        findViewById<EditText>(R.id.dashKm).addTextChangedListener(object : android.text.TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            // whole km, digits only: "27,138", "27.138" and "27 138" all read as 27138; under 100 is a typo
            override fun afterTextChanged(s: android.text.Editable?) {
                dashKm = s?.toString()?.filter { it.isDigit() }?.take(7)?.toDoubleOrNull()?.takeIf { it >= 100 }
            }
        })
        sim = findViewById(R.id.sim)
        scenario = findViewById(R.id.scenario)

        log = SessionLog(File(filesDir, "logs")) { line -> appendUi(line) }
        log.start("app-start")

        scenario.adapter = ArrayAdapter(this, android.R.layout.simple_spinner_dropdown_item, SimScenario.ALL.map { it.name })
        sim.setOnCheckedChangeListener { _, on ->
            scenario.visibility = if (on) View.VISIBLE else View.GONE
            findViewById<Button>(R.id.btnScan).text = if (on) "Connect sim" else "Scan"
        }

        devicesAdapter = ArrayAdapter(this, android.R.layout.simple_list_item_1, mutableListOf())
        val list = findViewById<ListView>(R.id.devices)
        list.adapter = devicesAdapter
        list.onItemClickListener = AdapterView.OnItemClickListener { _, _, pos, _ ->
            val entry = found.values.toList().getOrNull(pos) ?: return@OnItemClickListener
            connectBle(entry.first, entry.second)
        }

        findViewById<Button>(R.id.btnScan).setOnClickListener { if (sim.isChecked) connectSim(scenario.selectedItemPosition) else startScan() }
        findViewById<Button>(R.id.btnDisconnect).setOnClickListener {
            if (busy) {
                // Ask the step to stop at its next request, so it still logs its summary;
                // if it hasn't stopped after 6 s, closing the link makes it fail at once.
                log.line("!!  Stop pressed")
                probe?.requestStop()
                setStatus("Stopping…", "finishing the current request and writing the summary")
                val gen = jobGen // a later step must not be cut off by this timer
                ui.postDelayed({ if (busy && gen == jobGen) { log.line("!!  aborted by the user"); link?.close() } }, 6_000)
            } else run("Disconnect", needLink = false) { disconnect() }
        }
        findViewById<Button>(R.id.btnShare).setOnClickListener { shareLog() }

        actionButtons = listOf(
            button(R.id.btnDeep, "Deep scan") { p ->
                val tag = bikeTag
                val km = dashKm
                log.line("   Dash km as read from the field: " + (km?.let { "%.0f".format(it) } ?: "none (no km search)"))
                val t0 = System.nanoTime()
                // the simulator runs in real time: short windows, so a dry run reaches the diagnostic scan in a minute
                val simulated = link is SimElmLink
                val s = p.deepScan(tag, km, bucketMs = if (simulated) 1_000 else 10_000, extMs = if (simulated) 1_000 else 20_000,
                    captureMinMs = if (simulated) 500 else 4_000, captureMaxMs = if (simulated) 1_500 else 20_000) { step ->
                    val min = (System.nanoTime() - t0) / 60e9
                    setStatus(if (p.found.isEmpty()) "Deep scan: %.0f min".format(min) else "${p.found.size} CANDIDATE(S)! %.0f min".format(min),
                        "$step · engine running · Stop whenever you need to")
                }
                setStatus(if (s.found.isEmpty()) "No odometer candidate" else "${s.found.size} odometer candidate(s)",
                    "VIN ${if (s.vin.ok) s.vin.text else "not available"} · ${s.ids} CAN IDs · " +
                        "${s.diag?.ecus?.size ?: 0} module(s) · " + (if (km == null) "no dash km entered · " else "") + "Share log")
            },
            button(R.id.btnKey, "Key cycle") { p ->
                p.keyCycle { main, detail -> setStatus(main, detail) }
                setStatus("Key cycle done", "turn the key ON again · Share log")
            },
            button(R.id.btnWatch, "Wheel watch") { p ->
                val cands = p.lastDiag?.hits?.map { it.first }?.distinct().orEmpty()
                p.watch(dashKm = dashKm, candidates = cands) { step -> setStatus("Watching…", "$step · Stop when done") }
                setStatus("Watch done", "back to neutral, engine off · Share log")
            },
            button(R.id.btnAll, "Run all") { p ->
                val tag = bikeTag
                val s = p.runAll(tag, dashKm = dashKm) { step -> setStatus("Running: $step", "$tag · leave the bike as it is until Run all ends") }
                val odo = s.odo55A?.let { "%.1f km".format(it) } ?: s.a6?.takeIf { it.ok }?.text
                    ?: if (s.kmHits.isNotEmpty()) "${s.kmHits.size} km candidate(s)" else "no odometer"
                setStatus(odo, "VIN ${if (s.vin.ok) s.vin.text else "not available"} · ${s.ids} CAN IDs · " +
                    (if (s.dashKm == null) "no dash km entered · " else "") + "Share log now")
            },
            button(R.id.btnInit, "Init") { p ->
                val r = p.init()
                setStatus(if (r.ok) "Adapter ready" else "Init failed", "${r.version} · battery ${r.volts} · silent monitor ${if (r.silentMonitor) "on" else "unsupported"}")
            },
            button(R.id.btnListen, "Listen 0x55A") { p ->
                setStatus("Listening for 0x55A…", "passive, 15 s")
                val r = p.listen55A(15_000) { km -> setStatus("%.1f km".format(km), "live from 0x55A (passive)") }
                if (r.frames == 0) setStatus("No 0x55A frames", "${r.otherLines} other line(s) in 15 s — try Discover")
                else setStatus("%.1f km".format(r.lastKm), "0x55A: ${r.frames} frame(s) in 15 s · compare with the dash!")
            },
            button(R.id.btnDiscover, "Discover IDs") { p ->
                val d = p.discoverIds(2_000) { i, n -> setStatus("Discovering… $i/$n", "passive, ~32 s") }
                setStatus("${d.ids.size} CAN IDs seen", (if (0x55A in d.ids) "0x55A present · " else "no 0x55A · ") +
                    "table in the log" + (if (d.bufferFull > 0) " · ${d.bufferFull}× BUFFER FULL" else ""))
            },
            button(R.id.btnCapture, "Capture") { p ->
                val km = dashKm
                val r = p.captureIds(dashKm = km) { i, n -> setStatus("Capturing… $i/$n", "passive, one ID at a time") }
                setStatus(if (km == null) "${r.ids.size} IDs captured" else "${r.hits.size} km candidate(s)",
                    (if (km == null) "enter the dash km to search the payloads · " else "") + "payloads in the log")
            },
            button(R.id.btnPids, "Supported PIDs") { p ->
                val s = p.supportedPids()
                setStatus(if (s.isEmpty()) "No OBD answer" else "A6 ${if (0xA6 in s) "SUPPORTED" else "not supported"}",
                    if (s.isEmpty()) "see log" else "${s.size} PIDs: " + s.joinToString(" ") { "%02X".format(it) })
            },
            button(R.id.btnA6, "Read A6") { p ->
                val r = p.readPid(0xA6)
                setStatus(if (r.ok) r.text else "A6: ${r.text}", "OBD-II PID A6 (odometer)")
            },
            button(R.id.btn0D, "Read speed") { p ->
                val r = p.readPid(0x0D)
                setStatus(if (r.ok) r.text else "0D: ${r.text}", "OBD-II PID 0D (speed)")
            },
            button(R.id.btnVin, "Read VIN") { p ->
                val r = p.readVin()
                setStatus(if (r.ok) r.text else "VIN: ${r.text}", "mode 09 PID 02, then UDS 22 F190")
            },
            button(R.id.btnSend, "Manual", input = { findViewById<EditText>(R.id.manual).text.toString() }) { p, c ->
                val r = p.manual(c)
                setStatus(r.firstOrNull() ?: "(empty)", c)
            },
        )

        requestBtPermissions()
        setStatus("Not connected", "Ignition ON, plug in the adapter, then Scan (or tick Simulated)")
    }

    // ------------------------------------------------------------------ UI --
    private fun appendUi(line: String) {
        synchronized(uiLines) {
            uiLines.addLast(line)
            while (uiLines.size > 1500) uiLines.removeFirst()
            if (uiDirty) return
            uiDirty = true
        }
        ui.postDelayed({
            val text = synchronized(uiLines) { uiDirty = false; uiLines.joinToString("\n") }
            logView.text = text
            logScroll.post { logScroll.fullScroll(View.FOCUS_DOWN) }
        }, 150)
    }

    private fun setStatus(main: String, detail: String) = ui.post {
        status.text = main
        sub.text = detail
    }

    /** Called on the UI thread only. */
    private fun showBusy(b: Boolean) {
        busy = b
        actionButtons.forEach { it.isEnabled = !b }
        // long scans must not die because the phone went to sleep
        if (b) window.addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        findViewById<Button>(R.id.btnDisconnect).text = if (b) "Stop" else "Disconnect"
    }

    private fun button(id: Int, name: String, action: (Probe) -> Unit): Button =
        button(id, name, { "" }) { p, _ -> action(p) }

    /** [input] is read on the UI thread when tapped; [action] runs on the worker. */
    private fun button(id: Int, name: String, input: () -> String, action: (Probe, String) -> Unit): Button =
        findViewById<Button>(id).also { btn ->
            btn.setOnClickListener {
                val arg = input()
                run(name) { action(probe ?: throw LinkLost(), arg) }
            }
        }

    /** Called on the UI thread: marks busy at once, so a double tap can't queue a second job. */
    private fun run(name: String, needLink: Boolean = true, action: () -> Unit) {
        if (busy) return
        if (needLink && probe == null) {
            setStatus("Not connected", "Scan and tap the adapter first (or tick Simulated)")
            return
        }
        showBusy(true)
        jobGen++
        probe?.clearStop()
        worker.execute {
            try {
                action()
            } catch (e: Probe.StopRequested) {
                log.line("!!  $name stopped by the user")
                setStatus("Stopped", "$name stopped · Share log")
            } catch (e: LinkLost) {
                log.line("!!  $name: connection to the adapter lost")
                dropLink()
                setStatus("Connection lost", "Scan and connect again")
            } catch (e: Exception) {
                log.line("!!  $name failed: ${e.javaClass.simpleName}: ${e.message}")
                setStatus("$name failed", e.message ?: e.javaClass.simpleName)
            } finally {
                ui.post { showBusy(false) }
            }
        }
    }

    // ---------------------------------------------------------- permissions --
    private fun hasBtPermissions() = listOf(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT)
        .all { checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }

    private fun requestBtPermissions() {
        if (!hasBtPermissions())
            requestPermissions(arrayOf(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT), 1)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        log.line("Bluetooth permissions ${if (hasBtPermissions()) "granted" else "DENIED (Scan will not work; Simulated still does)"}")
    }

    // ----------------------------------------------------------------- scan --
    private val scanCb = object : ScanCallback() {
        override fun onScanResult(callbackType: Int, result: ScanResult) {
            val uuids = result.scanRecord?.serviceUuids?.map { it.uuid.toString().lowercase() } ?: emptyList()
            val obdService = uuids.any { it.startsWith("e7810a71") || it.startsWith("0000fff0") || it.startsWith("0000ffe0") || it.startsWith("000018f0") }
            val name = result.scanRecord?.deviceName ?: result.device.name ?: (if (obdService) "unnamed OBD? (${uuids.first().take(8)})" else return)
            val star = if (likely.containsMatchIn(name)) "★ " else "   "
            val label = "$star$name   ${result.device.address}   ${result.rssi} dBm"
            val isNew = result.device.address !in found
            found[result.device.address] = result.device to name
            if (isNew && star.isNotBlank()) log.line("SCAN found $label")
            ui.post {
                devicesAdapter.clear()
                devicesAdapter.addAll(found.values.map { (d, n) ->
                    (if (likely.containsMatchIn(n)) "★ " else "   ") + "$n   ${d.address}"
                })
            }
        }

        override fun onScanFailed(errorCode: Int) {
            log.line("SCAN failed: error $errorCode")
            setStatus("Scan failed", "error $errorCode")
        }
    }

    private fun startScan() {
        if (!hasBtPermissions()) { requestBtPermissions(); return }
        val bt = getSystemService(BluetoothManager::class.java)?.adapter
        if (bt == null) { setStatus("No Bluetooth", "this device has no Bluetooth adapter"); return }
        if (!bt.isEnabled) { startActivity(Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE)); return }
        if (scanning) return
        found.clear()
        devicesAdapter.clear()
        scanning = true
        log.line("SCAN BLE for 10 s (★ = looks like an OBD adapter; the Vgate BLE side is usually \"IOS-Vlink\")")
        setStatus("Scanning…", "tap the ★ adapter when it appears")
        bt.bluetoothLeScanner.startScan(null, ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build(), scanCb)
        val gen = ++scanGen
        ui.postDelayed({ if (gen == scanGen) stopScan() }, 10_000) // a stale timer can't cut a later scan short
    }

    private fun stopScan() {
        if (!scanning) return
        scanning = false
        try { getSystemService(BluetoothManager::class.java)?.adapter?.bluetoothLeScanner?.stopScan(scanCb) } catch (_: Exception) {}
        log.line("SCAN stopped, ${found.size} named device(s)")
        if (probe == null) setStatus("Scan done", "${found.size} device(s); tap the adapter to connect")
    }

    // ----------------------------------------------------------- connection --
    private fun connectBle(device: BluetoothDevice, name: String) {
        if (busy) return
        stopScan()
        val tag = bikeTag
        run("Connect", needLink = false) {
            disconnect()
            log.start(tag)
            log.line("Connecting to $name ${device.address}")
            setStatus("Connecting…", name)
            val l = BleElmLink.connect(this, device, log::line)
            l.onDisconnected = {
                log.line("!!  BLE link dropped (adapter unplugged or out of range?)")
                if (link === l) { link = null; probe = null }
                setStatus("Connection lost", "Scan and connect again")
            }
            link = l
            probe = Probe(l, log::line)
            setStatus("Connected", "$name · now press 1 Init")
        }
    }

    private fun connectSim(scenarioIndex: Int) {
        val tag = bikeTag.ifBlank { "SIM" }
        run("Connect sim", needLink = false) {
            disconnect()
            log.start(tag)
            val sc = SimScenario.ALL[scenarioIndex.coerceIn(0, SimScenario.ALL.size - 1)]
            val l = SimElmLink(sc, log::line)
            link = l
            probe = Probe(l, log::line)
            setStatus("Simulated adapter", "${sc.name} · press 1 Init")
        }
    }

    /** Worker thread: restore the adapter's protocol setting, then close. */
    private fun disconnect() {
        try { probe?.finish() } catch (e: Exception) { log.line("!!  could not restore the adapter: ${e.message}") }
        dropLink()
        setStatus("Not connected", "")
    }

    private fun dropLink() {
        link?.close()
        link = null
        probe = null
    }

    // ---------------------------------------------------------------- share --
    private fun shareLog() {
        val f = log.file ?: return
        val uri = LogProvider.uriFor(f)
        val send = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_SUBJECT, f.name)
            putExtra(Intent.EXTRA_STREAM, uri)
            clipData = ClipData.newRawUri(f.name, uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        startActivity(Intent.createChooser(send, "Share ${f.name}"))
    }

    override fun onDestroy() {
        stopScan()
        link?.close()
        log.close()
        worker.shutdownNow()
        super.onDestroy()
    }
}
