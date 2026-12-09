package dev.ktmodo.probe

import android.annotation.SuppressLint
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothGattService
import android.bluetooth.BluetoothProfile
import android.bluetooth.BluetoothStatusCodes
import android.content.Context
import android.os.Build
import java.io.IOException
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit

/**
 * ELM327 over Bluetooth LE (Vgate iCar Pro BLE 4.0 "IOS-Vlink" and similar).
 * No system pairing: connect straight from a scan result.
 *
 * The serial pipe is auto-detected: known adapter UUIDs first, then any
 * vendor service with a notify and a write characteristic. Every service
 * and characteristic is logged so a failed match can be fixed from the log.
 */
@SuppressLint("MissingPermission")
class BleElmLink private constructor(log: (String) -> Unit) : StreamElmLink(log) {

    companion object {
        private fun u16(x: String) = UUID.fromString("0000$x-0000-1000-8000-00805f9b34fb")
        private val CCCD = u16("2902")

        /** (service, notify characteristic, write characteristic) */
        private val KNOWN = listOf(
            Triple(UUID.fromString("e7810a71-73ae-499d-8c15-faa9aef0c3f2"), UUID.fromString("bef8d6c9-9c21-4c9e-b632-bd58c1009f9f"), UUID.fromString("bef8d6c9-9c21-4c9e-b632-bd58c1009f9f")), // Vgate / Vlink
            Triple(u16("ffe0"), u16("ffe1"), u16("ffe1")),
            Triple(u16("fff0"), u16("fff1"), u16("fff2")),
            Triple(u16("18f0"), u16("2af0"), u16("2af1")),
        )
        private val STANDARD = setOf("1800", "1801", "180a", "180f", "1805", "180d").map(::u16).toSet()

        /** Firmware-update services: never auto-select these as the serial pipe. */
        private val NEVER = setOf(
            u16("fe59"),                                            // Nordic secure DFU
            UUID.fromString("00001530-1212-efde-1523-785feabcd123"), // Nordic legacy DFU
            UUID.fromString("f000ffc0-0451-4000-b000-000000000000"), // TI OAD
            UUID.fromString("9e5d1e47-5c13-43a0-8635-82ad38a1386f"), // Espressif OTA
        )

        /** Connect, find the serial pipe and enable notifications. Blocks up to 20 s. */
        fun connect(ctx: Context, device: BluetoothDevice, log: (String) -> Unit): BleElmLink {
            val l = BleElmLink(log)
            log("BLE  connecting to ${device.address} (LE transport, no pairing)")
            l.gatt = device.connectGatt(ctx, false, l.cb, BluetoothDevice.TRANSPORT_LE)
            if (!l.ready.await(20, TimeUnit.SECONDS)) {
                l.close()
                throw IOException("BLE setup timed out (${l.failure ?: "no answer"})")
            }
            l.failure?.let { l.close(); throw IOException(it) }
            return l
        }

        private fun props(c: BluetoothGattCharacteristic): String {
            val p = c.properties
            return listOfNotNull(
                "read".takeIf { p and BluetoothGattCharacteristic.PROPERTY_READ != 0 },
                "write".takeIf { p and BluetoothGattCharacteristic.PROPERTY_WRITE != 0 },
                "writeNR".takeIf { p and BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE != 0 },
                "notify".takeIf { p and BluetoothGattCharacteristic.PROPERTY_NOTIFY != 0 },
                "indicate".takeIf { p and BluetoothGattCharacteristic.PROPERTY_INDICATE != 0 },
            ).joinToString("/")
        }

        private fun canNotify(c: BluetoothGattCharacteristic) =
            c.properties and (BluetoothGattCharacteristic.PROPERTY_NOTIFY or BluetoothGattCharacteristic.PROPERTY_INDICATE) != 0

        private fun canWrite(c: BluetoothGattCharacteristic) =
            c.properties and (BluetoothGattCharacteristic.PROPERTY_WRITE or BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE) != 0
    }

    private var gatt: BluetoothGatt? = null
    private var writeChar: BluetoothGattCharacteristic? = null
    private var writeType = BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
    @Volatile private var mtu = 23
    private val ready = CountDownLatch(1)
    private val writeDone = Semaphore(0)
    @Volatile private var failure: String? = null
    @Volatile var connected = false
        private set

    /** Called once if the BLE link drops after setup (adapter unplugged, out of range). */
    @Volatile var onDisconnected: (() -> Unit)? = null
    private var rxChunks = 0

    private fun pick(services: List<BluetoothGattService>): Pair<BluetoothGattCharacteristic, BluetoothGattCharacteristic>? {
        for ((s, n, w) in KNOWN) {
            val svc = services.firstOrNull { it.uuid == s } ?: continue
            val nc = svc.getCharacteristic(n)
            val wc = svc.getCharacteristic(w)
            if (nc != null && wc != null && canNotify(nc) && canWrite(wc)) {
                log("BLE  serial pipe: known service $s")
                return nc to wc
            }
        }
        for (svc in services) {
            if (svc.uuid in STANDARD || svc.uuid in NEVER) continue
            val nc = svc.characteristics.firstOrNull(::canNotify) ?: continue
            val wc = svc.characteristics.firstOrNull(::canWrite) ?: continue
            log("BLE  serial pipe: auto-detected vendor service ${svc.uuid}")
            return nc to wc
        }
        return null
    }

    private fun fail(msg: String) {
        log("BLE  $msg")
        if (failure == null) failure = msg
        ready.countDown()
    }

    private val cb = object : BluetoothGattCallback() {
        override fun onConnectionStateChange(g: BluetoothGatt, status: Int, newState: Int) {
            log("BLE  connection state $newState (status $status)")
            if (newState == BluetoothProfile.STATE_CONNECTED) {
                if (!g.requestMtu(185)) g.discoverServices()
            } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                val wasUp = connected
                connected = false
                markDead() // any command waiting on the adapter fails at once
                try { g.close() } catch (_: Exception) {}
                if (gatt === g) gatt = null
                fail("disconnected (status $status)")
                if (wasUp) onDisconnected?.invoke()
            }
        }

        override fun onMtuChanged(g: BluetoothGatt, mtu: Int, status: Int) {
            this@BleElmLink.mtu = if (status == BluetoothGatt.GATT_SUCCESS) mtu else 23
            log("BLE  MTU ${this@BleElmLink.mtu} (status $status)")
            g.discoverServices()
        }

        override fun onServicesDiscovered(g: BluetoothGatt, status: Int) {
            log("BLE  services discovered (status $status):")
            for (s in g.services) {
                log("       service ${s.uuid}")
                for (c in s.characteristics) log("         char ${c.uuid}  [${props(c)}]")
            }
            val pipe = pick(g.services) ?: return fail("no serial characteristic found (see the service list above)")
            val (nc, wc) = pipe
            writeChar = wc
            writeType = if (wc.properties and BluetoothGattCharacteristic.PROPERTY_WRITE != 0)
                BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT else BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE
            log("BLE  notify ${nc.uuid}, write ${wc.uuid} (${if (writeType == BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT) "with response" else "no response"})")
            g.setCharacteristicNotification(nc, true)
            val d = nc.getDescriptor(CCCD)
            if (d == null) {
                log("BLE  no CCCD descriptor; assuming notifications are on")
                connected = true
                ready.countDown()
                return
            }
            val v = if (nc.properties and BluetoothGattCharacteristic.PROPERTY_NOTIFY != 0)
                BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE else BluetoothGattDescriptor.ENABLE_INDICATION_VALUE
            val ok = if (Build.VERSION.SDK_INT >= 33) g.writeDescriptor(d, v) == BluetoothStatusCodes.SUCCESS
            else @Suppress("DEPRECATION") run { d.value = v; g.writeDescriptor(d) }
            if (!ok) fail("could not enable notifications")
        }

        override fun onDescriptorWrite(g: BluetoothGatt, d: BluetoothGattDescriptor, status: Int) {
            log("BLE  notifications enabled (status $status)")
            if (status == BluetoothGatt.GATT_SUCCESS) {
                connected = true
                ready.countDown()
            } else fail("enabling notifications failed (status $status)")
        }

        override fun onCharacteristicChanged(g: BluetoothGatt, c: BluetoothGattCharacteristic, value: ByteArray) {
            rx(value)
        }

        @Deprecated("API < 33")
        override fun onCharacteristicChanged(g: BluetoothGatt, c: BluetoothGattCharacteristic) {
            @Suppress("DEPRECATION")
            if (Build.VERSION.SDK_INT < 33) rx(c.value ?: return)
        }

        override fun onCharacteristicWrite(g: BluetoothGatt, c: BluetoothGattCharacteristic, status: Int) {
            if (status != BluetoothGatt.GATT_SUCCESS) log("BLE  write status $status")
            writeDone.release()
        }
    }

    private fun rx(value: ByteArray) {
        if (rxChunks < 40) {
            rxChunks++
            log("BLE  rx[${value.size}] ${value.joinToString(" ") { "%02X".format(it) }}")
        }
        onBytes(value)
    }

    override fun writeRaw(data: ByteArray) {
        val g = gatt ?: throw LinkLost()
        if (!connected) throw LinkLost()
        val ch = writeChar ?: throw IOException("no write characteristic")
        val chunk = maxOf(20, mtu - 3)
        var i = 0
        while (i < data.size) {
            val part = data.copyOfRange(i, minOf(data.size, i + chunk))
            var tries = 0
            writeDone.drainPermits() // drop a late callback from an earlier write
            while (true) {
                val ok = if (Build.VERSION.SDK_INT >= 33) g.writeCharacteristic(ch, part, writeType) == BluetoothStatusCodes.SUCCESS
                else @Suppress("DEPRECATION") run { ch.writeType = writeType; ch.value = part; g.writeCharacteristic(ch) }
                if (ok) break
                if (++tries > 100) throw IOException("BLE write keeps failing (busy)")
                Thread.sleep(10)
            }
            writeDone.tryAcquire(1, TimeUnit.SECONDS)
            i += part.size
        }
    }

    override fun close() {
        connected = false
        markDead()
        gatt?.let {
            log("BLE  disconnect")
            try { it.disconnect() } catch (_: Exception) {}
            try { it.close() } catch (_: Exception) {}
        }
        gatt = null
    }
}
