package id.penghubung.app

import android.annotation.SuppressLint
import android.app.ActivityManager
import android.app.Application
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.net.wifi.WifiManager
import android.os.BatteryManager
import android.os.Build
import android.provider.OpenableColumns
import android.provider.Settings
import android.util.Base64
import android.util.Log
import android.widget.Toast
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import id.penghubung.app.Protocol.hex
import id.penghubung.app.Protocol.unhex
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.NetworkInterface
import java.net.SocketTimeoutException
import java.util.UUID

data class Peer(
    val id: String, val name: String, val os: String, val secret: String, val fp: String,
    val hosts: List<String>, val port: Int, val macs: List<String>, val perms: Map<String, Boolean>, val lastSeen: Long,
) {
    fun may(p: String) = perms[p] != false
    fun toJson() = json(
        "id" to id, "name" to name, "os" to os, "secret" to secret, "fp" to fp, "hosts" to JSONArray(hosts), "port" to port,
        "macs" to JSONArray(macs), "perms" to JSONObject(perms), "lastSeen" to lastSeen,
    )
    companion object {
        fun strings(a: JSONArray?) = a?.let { List(it.length()) { i -> it.getString(i) } } ?: emptyList()
        fun of(o: JSONObject) = Peer(
            o.getString("id"), o.getString("name"), o.getString("os"), o.getString("secret"), o.getString("fp"), strings(o.getJSONArray("hosts")),
            o.getInt("port"), strings(o.optJSONArray("macs")), o.getJSONObject("perms").let { p -> p.keys().asSequence().associateWith { p.getBoolean(it) } }, o.optLong("lastSeen"),
        )
    }
}

data class Found(val id: String, val name: String, val os: String, val host: String, val port: Int)
data class RemoteApp(val id: String, val name: String, val ai: Boolean)
data class Transfer(val id: String, val peer: String, val name: String, val size: Long, val done: Long, val incoming: Boolean, val state: String, val error: String = "")

class App : Application() {
    override fun onCreate() {
        super.onCreate()
        Hub.start(this)
    }
}

/** Satu-satunya pemilik sambungan. Semua keadaan diubah di main thread. */
@SuppressLint("StaticFieldLeak")
object Hub {
    // Satu kegagalan tidak boleh mematikan proses yang memegang semua sambungan.
    private val survive = CoroutineExceptionHandler { _, e -> Log.e("Penghubung", "Tugas gagal", e) }
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate + survive)
    lateinit var ctx: Context
    private val prefs by lazy { ctx.getSharedPreferences("stasiun", Context.MODE_PRIVATE) }

    lateinit var id: String
    var name by mutableStateOf("")
    val peers = mutableStateMapOf<String, Peer>()
    val links = mutableStateMapOf<String, Link>()
    val transfers = mutableStateListOf<Transfer>()
    private val dialers = HashMap<String, Job>()
    /** Komputer yang pamit tidur, dan yang sedang dibangunkan. */
    val asleep = mutableStateMapOf<String, Boolean>()
    val waking = mutableStateMapOf<String, Boolean>()

    fun start(c: Context) {
        ctx = c.applicationContext
        id = prefs.getString("id", null) ?: UUID.randomUUID().toString().also { prefs.edit().putString("id", it).apply() }
        name = prefs.getString("name", null) ?: runCatching { Settings.Global.getString(c.contentResolver, Settings.Global.DEVICE_NAME) }.getOrNull() ?: Build.MODEL
        prefs.getString("peers", null)?.let { s -> JSONArray(s).let { a -> repeat(a.length()) { i -> Peer.of(a.getJSONObject(i)).let { peers[it.id] = it } } } }
        peers.keys.forEach { dial(it) }
        ctx.getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) { scope.launch { peers.keys.filter { it !in links }.forEach { dial(it) } } }
        })
    }

    private fun save() = prefs.edit().putString("peers", JSONArray(peers.values.map { it.toJson() }).toString()).apply()
    fun rename(n: String) { if (n.isNotBlank()) { name = n.trim().take(60); prefs.edit().putString("name", name).apply() } }
    fun update(id: String, f: (Peer) -> Peer) { peers[id]?.let { peers[id] = f(it); save() } }
    fun setPerm(id: String, key: String, v: Boolean) {
        update(id) { it.copy(perms = it.perms + (key to v)) }
        if (key == "view" && !v) ScreenShare.dropPeer(id)
    }

    fun forget(id: String) {
        dialers.remove(id)?.cancel()
        links[id]?.close()
        peers.remove(id)
        save()
    }

    // ---------- sambungan ----------

    suspend fun pair(hosts: List<String>, port: Int, code: String, fp: String?): Peer {
        var last: Throwable = PhError("Alamat tidak ada")
        for (host in hosts) {
            try {
                val g = Link.greet(host, port, fp, "pair", id to name) { nonce -> withContext(Dispatchers.Default) { Protocol.pairingKey(code, nonce) } }
                val pid = g.hello.getString("id")
                val p = Peer(
                    pid, g.hello.optString("name", host), g.hello.optString("os"), g.reply.getString("secret"), g.wire.fp,
                    listOf(host) + hosts.filter { it != host }, port, Peer.strings(g.reply.optJSONArray("macs")),
                    peers[pid]?.perms ?: mapOf("view" to true, "control" to true, "files" to true, "clipboard" to true), System.currentTimeMillis(),
                )
                dialers.remove(pid)?.cancel()
                links[pid]?.close()
                peers[pid] = p
                save()
                dial(pid, g, host)
                return p
            } catch (e: PhError) {
                throw e
            } catch (e: Exception) {
                last = e
            }
        }
        throw PhError("Komputer tidak terjangkau. Pastikan satu jaringan dan firewall mengizinkan Penghubung. (${last.message ?: last.javaClass.simpleName})")
    }

    fun dial(pid: String, first: Link.Companion.Greeting? = null, firstHost: String = "") {
        dialers.remove(pid)?.cancel()
        LinkService.start(ctx)
        dialers[pid] = scope.launch {
            var ready = first
            var host = firstHost
            var wait = 1500L
            while (true) {
                val p = peers[pid] ?: return@launch
                if (ready == null) for (h in p.hosts) {
                    ready = runCatching { Link.greet(h, p.port, p.fp, "auth", id to name) { p.secret.unhex() } }.getOrNull()
                    if (ready != null) { host = h; break }
                }
                val g = ready
                ready = null
                if (g == null) {
                    delay(if (pid in waking) 1000 else wait)
                    wait = (wait * 1.6).toLong().coerceAtMost(20_000)
                    continue
                }
                wait = 1500
                update(pid) { it.copy(name = g.hello.optString("name", it.name), macs = Peer.strings(g.reply.optJSONArray("macs")).ifEmpty { it.macs }, hosts = listOf(host) + it.hosts.filter { h -> h != host }, lastSeen = System.currentTimeMillis()) }
                val link = Link(g.wire, peers.getValue(pid), host, scope, ::handle)
                link.onEvent = { n, m -> onEvent(link, n, m) }
                link.onBinary = { if (peers[pid]?.may("files") == true) FileIn.chunk(link, it) }
                links[pid] = link
                asleep.remove(pid)
                try {
                    link.run()
                } finally {
                    if (links[pid] === link) links.remove(pid)
                    update(pid) { it.copy(lastSeen = System.currentTimeMillis()) }
                    ScreenShare.dropLink(link)
                    RemoteScreen.current?.takeIf { it.link === link }?.fail(if (pid in asleep) "${link.peer.name} sedang tidur" else "Komputer terputus")
                    FileIn.dropLink(link)
                }
            }
        }
    }

    private fun onEvent(link: Link, n: String, p: JSONObject) {
        val s = p.optString("s")
        val r = RemoteScreen.current
        when {
            n == "asleep" -> asleep[link.peer.id] = true
            r != null && r.s == s && r.link === link -> r.onEvent(n, p)
            n.startsWith("rtc.") -> ScreenShare.onEvent(link, s, n, p)
        }
    }

    // ---------- perintah dari komputer ----------

    private suspend fun handle(link: Link, m: String, p: JSONObject): Any? {
        val need = when (m) {
            "screen.start" -> "view"
            "apps.list", "apps.icon", "apps.launch" -> "control"
            "clip.set", "clip.get" -> "clipboard"
            "file.begin", "file.end" -> "files"
            else -> null
        }
        if (need != null && peers[link.peer.id]?.may(need) != true) throw PhError("Izin dimatikan di HP")
        return when (m) {
            "screen.start" -> ScreenShare.serve(link, p.getString("s"), p.optString("quality"))
            "screen.stop" -> { ScreenShare.stopSession(p.optString("s")); null }
            "apps.list" -> withContext(Dispatchers.Default) { JSONArray(launchables().map { (pkg, label) -> json("id" to pkg, "name" to label) }) }
            "apps.icon" -> withContext(Dispatchers.Default) { icon(p.getString("id")) }
            "apps.launch" -> {
                val i = ctx.packageManager.getLaunchIntentForPackage(p.getString("id")) ?: throw PhError("Aplikasi tidak ditemukan")
                val from = ControlService.instance ?: throw PhError("Nyalakan izin kontrol di HP supaya aplikasi bisa dibuka dari jauh")
                from.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            }
            "stats.get" -> stats()
            "clip.set" -> ctx.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("Penghubung", p.optString("text")))
            "clip.get" -> readClip() ?: throw PhError("Android hanya mengizinkan ini saat Penghubung terbuka di HP")
            "file.begin" -> FileIn.begin(link, p)
            "file.end" -> FileIn.end(link, p.getString("id"))
            else -> throw PhError("Tidak tersedia di Android")
        }
    }

    fun readClip(): String? = ctx.getSystemService(ClipboardManager::class.java).primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(ctx)?.toString()
    fun writeClip(s: String) = ctx.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("Penghubung", s))

    private fun launchables() = ctx.packageManager
        .queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0)
        .map { it.activityInfo.packageName to it.loadLabel(ctx.packageManager).toString() }.distinctBy { it.first }.sortedBy { it.second.lowercase() }

    private fun icon(pkg: String): String? = runCatching {
        val d = ctx.packageManager.getApplicationIcon(pkg)
        val b = Bitmap.createBitmap(96, 96, Bitmap.Config.ARGB_8888)
        d.setBounds(0, 0, 96, 96)
        d.draw(Canvas(b))
        ByteArrayOutputStream().also { b.compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray().let { Base64.encodeToString(it, Base64.NO_WRAP) }
    }.getOrNull()

    private fun stats(): JSONObject {
        val bm = ctx.getSystemService(BatteryManager::class.java)
        val mem = ActivityManager.MemoryInfo().also { ctx.getSystemService(ActivityManager::class.java).getMemoryInfo(it) }
        return json(
            "ram" to (100 - 100 * mem.availMem / mem.totalMem).toInt(),
            "battery" to json("percent" to bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY), "charging" to bm.isCharging),
        )
    }

    // ---------- file keluar ----------

    fun track(t: Transfer) {
        val i = transfers.indexOfFirst { it.id == t.id }
        if (i < 0) { transfers.add(0, t); if (transfers.size > 20) transfers.removeAt(20) } else transfers[i] = t
    }

    suspend fun sendFile(link: Link, uri: Uri) {
        try {
            sendReadable(link, uri)
        } catch (e: Exception) {
            // Izin baca bisa sudah dicabut oleh aplikasi asalnya.
            track(Transfer(Protocol.nonce(16), link.peer.id, uri.lastPathSegment ?: "File", 0, 0, false, "error", "File tidak bisa dibaca"))
            Toast.makeText(ctx, "File tidak bisa dibaca", Toast.LENGTH_LONG).show()
        }
    }

    private suspend fun sendReadable(link: Link, uri: Uri) {
        val (fname, size) = withContext(Dispatchers.IO) {
            ctx.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
                if (c.moveToFirst()) (c.getString(0) ?: "file") to (if (c.isNull(1)) -1L else c.getLong(1)) else null
            } ?: ((uri.lastPathSegment ?: "file") to -1L)
        }
        val length = if (size >= 0) size else withContext(Dispatchers.IO) { ctx.contentResolver.openInputStream(uri)?.use { s -> val b = ByteArray(65536); var n = 0L; while (true) { val r = s.read(b); if (r < 0) break; n += r }; n } } ?: throw PhError("File tidak bisa dibaca")
        val raw = Protocol.nonce(16)
        var t = Transfer(raw, link.peer.id, fname, length, 0, false, "active")
        track(t)
        try {
            link.request("file.begin", json("id" to raw, "name" to fname, "size" to length))
            withContext(Dispatchers.IO) {
                val head = raw.unhex()
                (ctx.contentResolver.openInputStream(uri) ?: throw PhError("File tidak bisa dibaca")).use { s ->
                    val buf = ByteArray(Protocol.CHUNK)
                    var shown = 0L
                    var sent = 0L
                    while (true) {
                        val n = s.read(buf)
                        if (n < 0) break
                        link.binary(head + buf.copyOf(n))
                        sent += n
                        if (sent - shown > 512 * 1024) { shown = sent; withContext(Dispatchers.Main) { t = t.copy(done = sent); track(t) } }
                    }
                }
            }
            link.request("file.end", json("id" to raw), 60_000)
            track(t.copy(done = length, state = "done"))
        } catch (e: Exception) {
            track(t.copy(state = "error", error = e.message ?: "Gagal"))
        }
    }

    // ---------- jaringan lokal ----------

    suspend fun discover(): List<Found> = withContext(Dispatchers.IO) {
        val lock = ctx.getSystemService(WifiManager::class.java)?.createMulticastLock("penghubung")
        val found = LinkedHashMap<String, Found>()
        runCatching {
            lock?.acquire()
            DatagramSocket().use { s ->
                s.broadcast = true
                s.soTimeout = 300
                val q = json("penghubung" to Protocol.VERSION, "q" to "who").toString().toByteArray()
                broadcasts().forEach { a -> runCatching { s.send(DatagramPacket(q, q.size, a, Protocol.DISCOVERY_PORT)) } }
                val end = System.currentTimeMillis() + 1800
                val buf = ByteArray(1024)
                while (System.currentTimeMillis() < end) {
                    val pkt = DatagramPacket(buf, buf.size)
                    try { s.receive(pkt) } catch (_: SocketTimeoutException) { continue }
                    runCatching {
                        val m = JSONObject(String(buf, 0, pkt.length))
                        if (m.optInt("penghubung") == Protocol.VERSION && m.has("id")) found.putIfAbsent(m.getString("id"), Found(m.getString("id"), m.getString("name").take(60), m.optString("os"), pkt.address.hostAddress!!, m.getInt("port")))
                    }
                }
            }
        }
        runCatching { lock?.release() }
        found.values.toList()
    }

    private fun broadcasts(): Set<InetAddress> =
        NetworkInterface.getNetworkInterfaces().asSequence().filter { it.isUp && !it.isLoopback }.flatMap { it.interfaceAddresses }.mapNotNull { it.broadcast }.toSet() +
            InetAddress.getByName("255.255.255.255")

    /** Dikirim juga langsung ke alamat terakhir, karena sebagian router tidak meneruskan siaran ke Wi-Fi yang tidur. */
    private suspend fun signalWake(p: Peer) = withContext(Dispatchers.IO) {
        DatagramSocket().use { s ->
            s.broadcast = true
            val targets = broadcasts() + p.hosts.mapNotNull { h -> runCatching { InetAddress.getByName(h) }.getOrNull() }
            for (mac in p.macs) {
                val m = mac.replace(":", "").takeIf { it.length == 12 }?.unhex() ?: continue
                val pkt = ByteArray(6) { -1 } + ByteArray(96) { m[it % 6] }
                for (a in targets) for (port in listOf(7, 9)) runCatching { s.send(DatagramPacket(pkt, pkt.size, a, port)) }
            }
        }
    }

    /** Membangunkan komputer dari Sleep dan menunggu sampai benar-benar tersambung. */
    suspend fun wake(pid: String, timeoutMs: Long = 90_000): Link {
        val end = System.currentTimeMillis() + timeoutMs
        waking[pid] = true
        try {
            if (pid !in links) dial(pid)
            while (System.currentTimeMillis() < end) {
                links[pid]?.let { return it }
                signalWake(peers[pid] ?: throw PhError("Komputer sudah dihapus"))
                delay(1500)
            }
        } finally {
            waking.remove(pid)
        }
        throw PhError("Komputer tidak menjawab. Pastikan komputer tidur, bukan mati, dan HP memakai Wi-Fi yang sama.")
    }

    suspend fun wakeScreen(pid: String, quality: String) {
        val up = wake(pid)
        if ((up.request("stats.get") as? JSONObject)?.optBoolean("locked") == true)
            throw PhError("Komputer sudah bangun, tetapi terkunci. Buka kuncinya di komputer, atau nyalakan \"Tanpa PIN setelah bangun\" di sana.")
        RemoteScreen.open(up, quality)
    }
}
