package id.penghubung.app

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject

class MainActivity : ComponentActivity() {
    companion object {
        var visible: MainActivity? = null
        val shared = mutableStateListOf<Uri>()
        val osName = mapOf("windows" to "Windows", "linux" to "Linux", "macos" to "macOS", "android" to "Android")
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (savedInstanceState == null) takeShared(intent)
        setContent {
            val remote = RemoteScreen.current
            if (remote != null) Theme(dark = true) { ScreenView(remote) } else Theme { Home() }
        }
    }
    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); takeShared(intent) }
    override fun onStart() { super.onStart(); visible = this; Hub.peers.keys.filter { it !in Hub.links }.forEach { Hub.dial(it) }; if (Hub.peers.isNotEmpty()) LinkService.start(this) }
    override fun onStop() { if (visible === this) visible = null; super.onStop() }

    @Suppress("DEPRECATION")
    private fun takeShared(i: Intent?) {
        val list = when (i?.action) {
            Intent.ACTION_SEND -> listOfNotNull(i.getParcelableExtra(Intent.EXTRA_STREAM) as? Uri)
            Intent.ACTION_SEND_MULTIPLE -> i.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM).orEmpty()
            else -> return
        }
        shared.clear()
        shared.addAll(list)
    }
}

private fun ago(t: Long): String {
    val m = (System.currentTimeMillis() - t) / 60_000
    return when { m < 1 -> "baru saja"; m < 60 -> "$m menit lalu"; m < 1440 -> "${m / 60} jam lalu"; else -> "${m / 1440} hari lalu" }
}

@Composable
private fun Home() {
    var page by rememberSaveable { mutableStateOf("") }
    val say: (String) -> Unit = { Toast.makeText(Hub.ctx, it, Toast.LENGTH_LONG).show() }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {}
    LaunchedEffect(Hub.peers.isNotEmpty()) { if (Hub.peers.isNotEmpty() && Build.VERSION.SDK_INT >= 33) ask.launch(Manifest.permission.POST_NOTIFICATIONS) }
    BackHandler(page.isNotEmpty()) { page = "" }
    Box(Modifier.fillMaxSize().safeDrawingPadding()) {
        when {
            page == "add" -> Pair(say, { page = "" }) { page = it }
            page == "self" -> Self { page = "" }
            Hub.peers[page] != null -> Device(Hub.peers.getValue(page), say) { page = "" }
            else -> Station(say) { page = it }
        }
    }
}

@Composable
private fun Page(back: () -> Unit, content: @Composable () -> Unit) = Column(Modifier.fillMaxSize()) {
    IconButton(back, Modifier.padding(start = 8.dp, top = 4.dp)) { Icon(Icons.Back, "Kembali") }
    Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 24.dp).padding(top = 8.dp, bottom = 32.dp)) { content() }
}

// ---------- jalur ----------

@Composable
private fun Station(say: (String) -> Unit, go: (String) -> Unit) = Column(Modifier.fillMaxSize().padding(horizontal = 24.dp)) {
    val list = Hub.peers.values.sortedByDescending { it.id in Hub.links }
    Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(top = 40.dp)) {
        Title("Stasiun")
        Gap(8)
        Note(when (val n = Hub.links.size) { 0 -> if (list.isEmpty()) "Belum ada komputer di jalur ini." else "Tidak ada yang tersambung"; else -> "$n komputer tersambung" })
        if (MainActivity.shared.isNotEmpty()) {
            Gap(24)
            Column(Modifier.fillMaxWidth().background(C.soft, RoundedCornerShape(14.dp)).padding(16.dp), Arrangement.spacedBy(12.dp)) {
                Text("Kirim ${MainActivity.shared.size} file ke mana?", fontWeight = FontWeight.SemiBold)
                Hub.links.values.forEach { l -> Btn(l.peer.name, Icons.Upload, Modifier.fillMaxWidth()) { val u = MainActivity.shared.toList(); MainActivity.shared.clear(); Hub.scope.launch { u.forEach { Hub.sendFile(l, it) } }; go(l.peer.id) } }
                if (Hub.links.isEmpty()) Note("Sambungkan komputer dulu.")
                Text("Batal", Modifier.clickable { MainActivity.shared.clear() }.padding(vertical = 8.dp), color = C.dim)
            }
        }
        Gap(24)
        Stop(Hub.name, if (ScreenShare.active) "HP ini, layar dibagikan" else "HP ini", self = true, on = true, first = true) { go("self") }
        list.forEach { p ->
            val on = p.id in Hub.links
            Stop(p.name, if (on) "${MainActivity.osName[p.os] ?: p.os}, tersambung" else "Terakhir ${ago(p.lastSeen)}", self = false, on = on, first = false) { go(p.id) }
        }
    }
    Btn("Tambah komputer", Icons.Plus, Modifier.fillMaxWidth().padding(vertical = 16.dp), main = list.isEmpty()) { go("add") }
}

@Composable
private fun Stop(name: String, note: String, self: Boolean, on: Boolean, first: Boolean, click: () -> Unit) {
    val lane by animateColorAsState(if (on) C.lane else C.rail, label = "jalur")
    Row(Modifier.fillMaxWidth().height(80.dp).clip(RoundedCornerShape(14.dp)).clickable(onClick = click), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.width(40.dp).fillMaxHeight(), Alignment.Center) {
            if (!first) Box(Modifier.width(7.dp).height(80.dp).offset(y = (-40).dp).background(lane))
            Box(Modifier.size(24.dp).background(if (self) C.lane else C.paper, CircleShape).border(5.dp, if (self) C.ink else lane, CircleShape))
        }
        GapW(12)
        Column(Modifier.weight(1f)) {
            Text(name, fontSize = 18.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Note(note)
        }
    }
}

// ---------- HP ini ----------

@Composable
private fun Self(back: () -> Unit) = Page(back) {
    val ctx = androidx.compose.ui.platform.LocalContext.current
    var name by remember { mutableStateOf(Hub.name) }
    Title(Hub.name)
    Head("Nama di stasiun")
    Field(name, { name = it; Hub.rename(it) }, "Nama HP")
    Head("Kontrol dari komputer")
    val on = ControlService.instance != null
    if (on) Note("Aktif. Komputer yang diizinkan bisa menyentuh, menggeser, mengetik, dan membuka aplikasi di HP ini.")
    else {
        Note("Android meminta kamu menyalakannya sendiri di Setelan, bagian Aksesibilitas, pilih Penghubung. Bila tombolnya tidak bisa ditekan, buka Info aplikasi, menu titik tiga, lalu Izinkan setelan terbatas.")
        Gap(16)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Btn("Buka Aksesibilitas", main = true) { ctx.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) }
            Btn("Info aplikasi") { ctx.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + ctx.packageName))) }
        }
    }
    Head("Layar HP")
    val scope = rememberCoroutineScope()
    if (ScreenShare.active) {
        Note(if (ScreenShare.watchers.isEmpty()) "Siap ditonton. Komputer yang diizinkan bisa membuka layar HP tanpa bertanya lagi." else "Sedang ditonton ${ScreenShare.watchers.values.joinToString()}.")
        Gap(16)
        Btn("Berhenti membagikan") { ScreenShare.stopAll() }
    } else {
        Note("Setujui sekali di sini, lalu komputer bisa membuka layar HP kapan saja sampai kamu menekan Berhenti. Android menghentikannya sendiri saat HP dikunci atau dinyalakan ulang.")
        Gap(16)
        Btn("Siapkan layar HP", Icons.Monitor) { scope.launch { runCatching { ScreenShare.prepare("Penghubung") } } }
    }
}

// ---------- pasangkan ----------

@Composable
private fun Pair(say: (String) -> Unit, back: () -> Unit, done: (String) -> Unit) = Page(back) {
    val scope = rememberCoroutineScope()
    var host by rememberSaveable { mutableStateOf("") }
    var port by rememberSaveable { mutableStateOf(Protocol.PORT) }
    var code by rememberSaveable { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var found by remember { mutableStateOf<List<Found>?>(null) }
    var round by remember { mutableStateOf(0) }
    LaunchedEffect(round) { found = null; found = Hub.discover() }
    fun join(hosts: List<String>, port: Int, code: String, fp: String?) {
        busy = true
        scope.launch {
            try { done(Hub.pair(hosts, port, code, fp).id) } catch (e: PhError) { say(e.message!!) } finally { busy = false }
        }
    }
    val scan = rememberLauncherForActivityResult(ScanContract()) { r ->
        val raw = r.contents ?: return@rememberLauncherForActivityResult
        val q = Protocol.parsePairUri(raw)
        if (q == null) say("Ini bukan kode Penghubung") else join(q.hosts, q.port, q.code, q.fp)
    }
    Title("Tambah komputer")
    Gap(8)
    Note("Buka Penghubung di komputer, pilih Tambah perangkat, lalu pindai kodenya.")
    Gap(24)
    Btn(if (busy) "Menghubungkan…" else "Pindai kode QR", Icons.Scan, Modifier.fillMaxWidth(), main = true, on = !busy) {
        scan.launch(ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE).setBeepEnabled(false).setOrientationLocked(false).setPrompt("Arahkan ke kode di layar komputer"))
    }
    Head("Atau ketik kodenya")
    FlowRow(Modifier.padding(bottom = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        found?.forEach { f -> Chip(f.name, host == f.host) { host = f.host; port = f.port } }
        Chip(if (found == null) "Mencari…" else "Cari lagi", false) { if (found != null) round++ }
    }
    Field(host, { host = it.trim(); port = it.substringAfter(':', "").toIntOrNull() ?: Protocol.PORT }, "Alamat, misalnya 192.168.1.10", keys = KeyboardOptions(keyboardType = KeyboardType.Uri))
    Gap(8)
    Field(code, { code = it.uppercase().take(9) }, "Kode 8 karakter", keys = KeyboardOptions(capitalization = KeyboardCapitalization.Characters, autoCorrectEnabled = false))
    Gap(12)
    Btn("Hubungkan", null, Modifier.fillMaxWidth(), on = !busy && host.isNotBlank() && Protocol.normalizeCode(code).length == 8) { join(listOf(host.substringBefore(':')), port, code, null) }
}

// ---------- perangkat ----------

suspend fun loadApps(l: Link) = l.list("apps.list").map { RemoteApp(it.getString("id"), it.getString("name"), it.optBoolean("ai")) }

@Composable
private fun Device(p: Peer, say: (String) -> Unit, back: () -> Unit) = Page(back) {
    val link = Hub.links[p.id]
    val scope = rememberCoroutineScope()
    var stat by remember { mutableStateOf<JSONObject?>(null) }
    var apps by remember { mutableStateOf<List<RemoteApp>>(emptyList()) }
    var find by rememberSaveable { mutableStateOf("") }
    var quality by rememberSaveable { mutableStateOf("seimbang") }
    var sure by remember { mutableStateOf(false) }
    fun act(ok: String? = null, f: suspend () -> Unit) { scope.launch { try { f(); ok?.let(say) } catch (e: PhError) { say(e.message!!) } } }
    LaunchedEffect(link) {
        stat = null
        if (link == null) return@LaunchedEffect
        launch { runCatching { apps = loadApps(link) }.onFailure { if (it is PhError) say(it.message!!) } }
        while (true) { stat = runCatching { link.request("stats.get") as? JSONObject }.getOrNull(); delay(3000) }
    }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { u -> if (link != null) Hub.scope.launch { u.forEach { Hub.sendFile(link, it) } } }

    Title(p.name)
    Gap(8)
    Note(listOfNotNull(
        MainActivity.osName[p.os], if (link == null) "terakhir ${ago(p.lastSeen)}" else null,
        stat?.let { "CPU ${it.optInt("cpu")}%" }, stat?.let { "RAM ${it.optInt("ram")}%" },
        stat?.optJSONObject("battery")?.let { "baterai ${it.optInt("percent")}%" }, if (stat?.optBoolean("standby") == true) "siaga" else null,
        if (stat?.optBoolean("locked") == true) "terkunci" else null, if (link == null && p.id in Hub.asleep) "sedang tidur" else null,
    ).joinToString(", "))
    Gap(24)
    if (link == null) {
        if (p.macs.isNotEmpty()) {
            val waking = p.id in Hub.waking
            Btn(if (waking) "Membangunkan…" else "Bangunkan dan buka layar", Icons.Power, Modifier.fillMaxWidth(), main = true) {
                if (!waking) act { Hub.wakeScreen(p.id, quality) }
            }
            Gap(12)
            Note(if (waking) "Biasanya perlu 5 sampai 30 detik." else "HP dan komputer harus di jaringan yang sama. Di komputer, nyalakan dulu \"Bisa dibangunkan dari perangkat lain\".")
        } else Note("Buka Penghubung di komputer untuk menyambungkannya lagi.")
    } else {
        Btn("Buka layar", Icons.Monitor, Modifier.fillMaxWidth(), main = true) { RemoteScreen.open(link, quality) }
        Gap(12)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { listOf("hemat" to "Hemat", "seimbang" to "Seimbang", "tajam" to "Tajam").forEach { (k, v) -> Chip(v, quality == k) { quality = k } } }
        Head("Prompt")
        Composer(link, apps, say)
        Head("Kirim dan atur")
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Btn("Kirim file", Icons.Upload) { pick.launch(arrayOf("*/*")) }
            Btn("Kirim clipboard", Icons.CopyOut) { act("Clipboard dikirim") { link.request("clip.set", json("text" to (Hub.readClip() ?: throw PhError("Clipboard HP kosong")))) } }
            Btn("Ambil clipboard", Icons.CopyIn) { act("Clipboard diambil") { Hub.writeClip(link.request("clip.get") as? String ?: "") } }
            val sb = stat?.optBoolean("standby") == true
            Btn(if (sb) "Akhiri Siaga" else "Mulai Siaga", Icons.Moon) { act(if (sb) "Siaga diakhiri" else "Layar komputer digelapkan, komputer tetap bekerja") { link.request("power", json("a" to if (sb) "standby.off" else "standby.on")) } }
            Btn("Kunci", Icons.Lock) { act("Komputer dikunci") { link.request("power", json("a" to "lock")) } }
            if (stat != null && stat?.optBoolean("wake", true) == true) Btn("Tidurkan", Icons.Power) { act("Komputer ditidurkan") { link.request("power", json("a" to "sleep")) } }
        }
        val mine = Hub.transfers.filter { it.peer == p.id }.take(4)
        if (mine.isNotEmpty()) {
            Head("File")
            mine.forEach { t ->
                Column(Modifier.fillMaxWidth().padding(vertical = 8.dp)) {
                    Text(t.name, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Note(when (t.state) { "done" -> if (t.incoming) "Diterima di Download/Penghubung" else "Terkirim"; "error" -> t.error; else -> "${100 * t.done / t.size.coerceAtLeast(1)}%" })
                }
            }
        }
        Head("Aplikasi")
        Field(find, { find = it }, "Cari aplikasi")
        Gap(8)
        val shown = apps.filter { it.name.contains(find, true) }.take(if (find.isEmpty()) 12 else 24)
        shown.chunked(4).forEach { row ->
            Row { row.forEach { a -> AppTile(link, a, Modifier.weight(1f)) { act { link.request("apps.launch", json("id" to a.id)); RemoteScreen.open(link, quality) } } }; repeat(4 - row.size) { Box(Modifier.weight(1f)) } }
        }
    }
    Head("Yang boleh dilakukan ${p.name}")
    listOf("view" to ("Melihat layar HP" to "Android tetap meminta persetujuanmu."), "control" to ("Mengontrol HP" to ""), "files" to ("Mengirim file ke HP" to ""), "clipboard" to ("Mengisi clipboard HP" to ""))
        .forEach { (k, v) -> Toggle(v.first, v.second, p.may(k)) { Hub.setPerm(p.id, k, it) } }
    Gap(20)
    if (sure) FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) { Btn("Hapus ${p.name}") { back(); Hub.forget(p.id) }; Btn("Batal") { sure = false } }
    else Text("Hapus komputer", Modifier.clickable { sure = true }.padding(vertical = 12.dp), color = C.bad)
}
