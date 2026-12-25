package id.penghubung.app

import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.ActivityInfo
import android.text.InputType
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.ViewConfiguration
import android.view.WindowManager
import android.view.inputmethod.BaseInputConnection
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputMethodManager
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.mutableStateSetOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import kotlinx.coroutines.launch
import org.json.JSONObject
import org.webrtc.RendererCommon
import org.webrtc.SurfaceViewRenderer
import org.webrtc.VideoTrack
import kotlin.math.abs
import kotlin.math.hypot

/** Tombol pengubah (Ctrl, Alt, …) yang sedang ditahan dari baris tombol. */
class Mods { val on = mutableStateSetOf<String>() }

/** Kanvas layar komputer: video, sentuhan, dan keyboard. */
@SuppressLint("ViewConstructor")
class RemoteView(ctx: Context, private val r: RemoteScreen, private val mods: Mods) : FrameLayout(ctx) {
    val renderer = SurfaceViewRenderer(ctx)
    var pad = false
    private var track: VideoTrack? = null
    private var vw = 16f
    private var vh = 9f
    private var zoom = 1f
    private var ox = 0f
    private var oy = 0f
    private val slop = ViewConfiguration.get(ctx).scaledTouchSlop.toFloat()

    init {
        isFocusable = true
        isFocusableInTouchMode = true
        setBackgroundColor(0xFF0E0F11.toInt())
        renderer.init(Rtc.egl.eglBaseContext, object : RendererCommon.RendererEvents {
            override fun onFirstFrameRendered() {}
            override fun onFrameResolutionChanged(w: Int, h: Int, rot: Int) { post { vw = w.toFloat(); vh = h.toFloat(); place() } }
        })
        renderer.setScalingType(RendererCommon.ScalingType.SCALE_ASPECT_FIT)
        renderer.setEnableHardwareScaler(true)
        addView(renderer, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    }

    fun show(t: VideoTrack?) {
        if (t === track) return
        track?.let { runCatching { it.removeSink(renderer) } }
        track = t
        t?.addSink(renderer)
    }
    fun dispose() { show(null); renderer.release() }

    /** Tinggi yang tertutup keyboard. Gambar tidak mengecil, hanya bergeser supaya titik terakhir tetap terlihat. */
    var covered = 0
        set(v) {
            if (field == v) return
            field = v
            if (v > 0) oy = (height - v) / 2f - height / 2f - (focusY - .5f) * vh * fit * zoom
            place()
        }
    private var focusY = .5f

    // Ukuran gambar di layar sebelum diperbesar.
    private val fit get() = minOf(width / vw, height / vh)
    override fun onSizeChanged(w: Int, h: Int, ow: Int, oh: Int) { super.onSizeChanged(w, h, ow, oh); place() }
    private fun place() {
        if (width == 0) return
        // SurfaceViewRenderer memotong gambar bila rasionya berbeda, jadi ukurannya dibuat tepat sama dengan video.
        val w = (vw * fit).toInt()
        val h = (vh * fit).toInt()
        if (renderer.layoutParams.width != w || renderer.layoutParams.height != h) post { renderer.layoutParams = LayoutParams(w, h, Gravity.CENTER) }
        val maxX = ((vw * fit * zoom - width) / 2).coerceAtLeast(0f)
        val maxY = ((vh * fit * zoom - height) / 2).coerceAtLeast(0f)
        ox = ox.coerceIn(-maxX, maxX)
        oy = oy.coerceIn(-maxY - covered, maxY)
        renderer.scaleX = zoom
        renderer.scaleY = zoom
        renderer.translationX = ox
        renderer.translationY = oy
    }
    private fun nx(x: Float) = ((x - width / 2 - ox) / (vw * fit * zoom) + .5f).coerceIn(0f, 1f)
    private fun ny(y: Float) = ((y - height / 2 - oy) / (vh * fit * zoom) + .5f).coerceIn(0f, 1f)

    // ---------- sentuhan ----------
    // Sentuh: ketuk = klik, geser = gulir, tahan = klik kanan, tahan lalu geser = seret.
    // Trackpad: geser = gerakkan kursor, dua jari = gulir, ketuk dua jari = klik kanan.

    private var sx = 0f
    private var sy = 0f
    private var lx = 0f
    private var ly = 0f
    private var moved = false
    private var held = false
    private var fingers = 0
    private var span = 0f
    private var pinching = false
    private var lastTap = 0L
    private var tapDrag = false
    private val hold = Runnable {
        held = true
        performHapticFeedback(android.view.HapticFeedbackConstants.LONG_PRESS)
        if (!pad) r.move(nx(sx), ny(sy))
    }

    /** Tombol kiri baru ditekan saat jari benar-benar menyeret, supaya tahan lama tidak ikut mengeklik. */
    private var dragging = false
    private fun drag(on: Boolean) { if (dragging != on) { dragging = on; r.button(0, on) } }

    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(e: MotionEvent): Boolean {
        val n = e.pointerCount
        var cx = 0f
        var cy = 0f
        for (i in 0 until n) { cx += e.getX(i) / n; cy += e.getY(i) / n }
        when (e.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                sx = e.x; sy = e.y; lx = e.x; ly = e.y
                moved = false; held = false; fingers = 1; pinching = false
                tapDrag = pad && e.eventTime - lastTap < 250
                postDelayed(hold, if (tapDrag) 120L else 420L)
            }
            MotionEvent.ACTION_POINTER_DOWN -> {
                removeCallbacks(hold)
                drag(false)
                held = false
                fingers = maxOf(fingers, n)
                span = hypot(e.getX(0) - e.getX(1), e.getY(0) - e.getY(1))
                lx = cx; ly = cy; sx = cx; sy = cy
            }
            MotionEvent.ACTION_POINTER_UP -> { val k = if (e.actionIndex == 0) 1 else 0; lx = e.getX(k); ly = e.getY(k) }
            MotionEvent.ACTION_MOVE -> {
                if (!moved && hypot(cx - sx, cy - sy) > slop) {
                    moved = true
                    removeCallbacks(hold)
                    if (held || tapDrag) { held = true; drag(true) }
                }
                val dx = cx - lx
                val dy = cy - ly
                if (n >= 2) {
                    val now = hypot(e.getX(0) - e.getX(1), e.getY(0) - e.getY(1))
                    if (!pinching && abs(now - span) > slop * 2) { pinching = true; span = now }
                    if (pinching) {
                        val z = (zoom * now / span).coerceIn(1f, 5f)
                        val k = z / zoom
                        ox = (cx - width / 2) - ((cx - width / 2) - ox) * k + dx
                        oy = (cy - height / 2) - ((cy - height / 2) - oy) * k + dy
                        zoom = z
                        span = now
                        moved = true
                        place()
                    } else if (moved) { if (zoom > 1f && !pad) { ox += dx; oy += dy; place() } else r.wheel(-dx * 2.2f, -dy * 2.2f) }
                    lx = cx; ly = cy
                } else if (held && moved) {
                    if (pad) relative(dx, dy) else r.move(nx(e.x), ny(e.y))
                    lx = cx; ly = cy
                } else if (moved && fingers == 1) {
                    if (pad) relative(dx, dy)
                    else {
                        if (lx == sx && ly == sy) r.move(nx(sx), ny(sy))
                        r.wheel(-dx * 2.2f, -dy * 2.2f)
                    }
                    lx = cx; ly = cy
                }
            }
            MotionEvent.ACTION_UP -> {
                removeCallbacks(hold)
                if (dragging) drag(false)
                else if (held && !moved && !tapDrag) r.click(2)
                else if (!moved) {
                    if (fingers >= 2) r.click(2)
                    else { if (!pad) { focusY = ny(e.y); r.move(nx(e.x), focusY) }; r.click(); lastTap = e.eventTime }
                }
                held = false
            }
            MotionEvent.ACTION_CANCEL -> { removeCallbacks(hold); drag(false); held = false }
        }
        return true
    }
    private fun relative(dx: Float, dy: Float) {
        val speed = 1f + (hypot(dx, dy) / 14f).coerceAtMost(2.2f)
        r.moveBy(dx * speed, dy * speed)
    }

    // ---------- keyboard ----------

    fun keyboard(show: Boolean) {
        val m = context.getSystemService(InputMethodManager::class.java)
        if (show) { requestFocus(); m.showSoftInput(this, 0) } else m.hideSoftInputFromWindow(windowToken, 0)
    }
    override fun onCheckIsTextEditor() = true
    override fun onCreateInputConnection(o: EditorInfo): InputConnection {
        o.inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS or InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD
        o.imeOptions = EditorInfo.IME_FLAG_NO_EXTRACT_UI or EditorInfo.IME_FLAG_NO_FULLSCREEN or EditorInfo.IME_ACTION_NONE
        return object : BaseInputConnection(this, false) {
            private var draft = ""
            // Keyboard HP mengubah kata yang sedang diketik; yang dikirim hanya selisihnya.
            private fun become(next: String) {
                val same = draft.commonPrefixWith(next).length
                repeat(draft.length - same) { r.tapKey("Backspace") }
                if (next.length > same) typed(next.substring(same))
                draft = next
            }
            override fun setComposingText(t: CharSequence, p: Int): Boolean { become(t.toString()); return true }
            override fun commitText(t: CharSequence, p: Int): Boolean { become(t.toString()); draft = ""; return true }
            override fun finishComposingText(): Boolean { draft = ""; return true }
            override fun deleteSurroundingText(b: Int, a: Int): Boolean { repeat(b) { r.tapKey("Backspace") }; repeat(a) { r.tapKey("Delete") }; return true }
            override fun sendKeyEvent(e: KeyEvent): Boolean { hardware(e); return true }
        }
    }
    private fun typed(s: String) {
        val c = s.singleOrNull()
        val code = when (c) { null -> null; in 'a'..'z', in 'A'..'Z' -> "Key${c.uppercaseChar()}"; in '0'..'9' -> "Digit$c"; ' ' -> "Space"; else -> null }
        if (mods.on.isNotEmpty() && code != null) { r.tapKey(*mods.on.toTypedArray(), code); mods.on.clear() } else r.text(s)
    }
    fun press(code: String) { r.tapKey(*mods.on.toTypedArray(), code); mods.on.clear() }

    private val codes = mapOf(
        KeyEvent.KEYCODE_DEL to "Backspace", KeyEvent.KEYCODE_FORWARD_DEL to "Delete", KeyEvent.KEYCODE_ENTER to "Enter", KeyEvent.KEYCODE_TAB to "Tab", KeyEvent.KEYCODE_ESCAPE to "Escape",
        KeyEvent.KEYCODE_DPAD_LEFT to "ArrowLeft", KeyEvent.KEYCODE_DPAD_RIGHT to "ArrowRight", KeyEvent.KEYCODE_DPAD_UP to "ArrowUp", KeyEvent.KEYCODE_DPAD_DOWN to "ArrowDown",
        KeyEvent.KEYCODE_CTRL_LEFT to "ControlLeft", KeyEvent.KEYCODE_CTRL_RIGHT to "ControlRight", KeyEvent.KEYCODE_ALT_LEFT to "AltLeft", KeyEvent.KEYCODE_ALT_RIGHT to "AltRight",
        KeyEvent.KEYCODE_SHIFT_LEFT to "ShiftLeft", KeyEvent.KEYCODE_SHIFT_RIGHT to "ShiftRight", KeyEvent.KEYCODE_META_LEFT to "MetaLeft", KeyEvent.KEYCODE_SPACE to "Space",
        KeyEvent.KEYCODE_MOVE_HOME to "Home", KeyEvent.KEYCODE_MOVE_END to "End", KeyEvent.KEYCODE_PAGE_UP to "PageUp", KeyEvent.KEYCODE_PAGE_DOWN to "PageDown", KeyEvent.KEYCODE_MINUS to "Minus",
        KeyEvent.KEYCODE_EQUALS to "Equal", KeyEvent.KEYCODE_LEFT_BRACKET to "BracketLeft", KeyEvent.KEYCODE_RIGHT_BRACKET to "BracketRight", KeyEvent.KEYCODE_BACKSLASH to "Backslash",
        KeyEvent.KEYCODE_SEMICOLON to "Semicolon", KeyEvent.KEYCODE_APOSTROPHE to "Quote", KeyEvent.KEYCODE_COMMA to "Comma", KeyEvent.KEYCODE_PERIOD to "Period", KeyEvent.KEYCODE_SLASH to "Slash", KeyEvent.KEYCODE_GRAVE to "Backquote",
    )
    private fun hardware(e: KeyEvent): Boolean {
        val c = codes[e.keyCode] ?: when (e.keyCode) {
            in KeyEvent.KEYCODE_A..KeyEvent.KEYCODE_Z -> "Key${'A' + (e.keyCode - KeyEvent.KEYCODE_A)}"
            in KeyEvent.KEYCODE_0..KeyEvent.KEYCODE_9 -> "Digit${e.keyCode - KeyEvent.KEYCODE_0}"
            in KeyEvent.KEYCODE_F1..KeyEvent.KEYCODE_F12 -> "F${e.keyCode - KeyEvent.KEYCODE_F1 + 1}"
            else -> return false
        }
        if (mods.on.isNotEmpty() && e.action == KeyEvent.ACTION_DOWN) press(c) else r.key(c, e.action == KeyEvent.ACTION_DOWN)
        return true
    }
    override fun onKeyDown(k: Int, e: KeyEvent) = hardware(e) || super.onKeyDown(k, e)
    override fun onKeyUp(k: Int, e: KeyEvent) = hardware(e) || super.onKeyUp(k, e)
}

@Composable
fun ScreenView(r: RemoteScreen) {
    val act = LocalActivity.current!!
    val scope = rememberCoroutineScope()
    val mods = remember(r) { Mods() }
    var view by remember(r) { mutableStateOf<RemoteView?>(null) }
    var bar by remember(r) { mutableStateOf(true) }
    var pad by remember(r) { mutableStateOf(false) }
    var keys by remember(r) { mutableStateOf(false) }
    var sheet by remember(r) { mutableStateOf("") }
    var apps by remember(r) { mutableStateOf<List<RemoteApp>>(emptyList()) }
    val say: (String) -> Unit = { Toast.makeText(Hub.ctx, it, Toast.LENGTH_LONG).show() }
    fun req(m: String, p: JSONObject = JSONObject()) = scope.launch { try { r.link.request(m, p) } catch (e: PhError) { say(e.message!!) } }

    DisposableEffect(r) {
        val w = act.window
        val bars = WindowCompat.getInsetsController(w, w.decorView)
        bars.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        bars.hide(WindowInsetsCompat.Type.systemBars())
        w.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        act.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        onDispose {
            view?.dispose()
            bars.show(WindowInsetsCompat.Type.systemBars())
            w.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            act.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        }
    }
    LaunchedEffect(r) { runCatching { apps = loadApps(r.link) } }
    val density = LocalDensity.current
    val ime = WindowInsets.ime.getBottom(density)
    val row = with(density) { 52.dp.roundToPx() }
    // Keyboard juga bisa ditutup dari tombolnya sendiri.
    var shown by remember(r) { mutableStateOf(false) }
    LaunchedEffect(ime > 0) { if (ime > 0) shown = true else if (shown) { shown = false; keys = false } }
    BackHandler { if (sheet.isNotEmpty()) sheet = "" else if (keys) { keys = false; view?.keyboard(false) } else r.close() }

    Box(Modifier.fillMaxSize().background(Color(0xFF0E0F11))) {
        AndroidView({ RemoteView(it, r, mods).also { v -> view = v } }, Modifier.fillMaxSize()) { it.show(r.video); it.pad = pad; it.covered = if (keys && ime > 0) ime + row else 0 }

        if (r.error != null || !r.live) Column(Modifier.fillMaxSize().background(Color(0xFF0E0F11)), Arrangement.spacedBy(20.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) {
            val pid = r.link.peer.id
            val linked = pid in Hub.links
            val back = r.error != null && linked && Hub.links[pid] !== r.link
            Text(if (back) "${r.link.peer.name} tersambung lagi" else r.error ?: "Menyambungkan ke ${r.link.peer.name}", Modifier.widthIn(max = 480.dp).padding(horizontal = 24.dp), fontSize = 18.sp, textAlign = TextAlign.Center)
            val waking = pid in Hub.waking
            if (r.error == null || waking) LinearProgressIndicator(Modifier.widthIn(max = 200.dp), color = C.lane, trackColor = C.line)
            if (r.error != null && (linked || Hub.peers[pid]?.macs?.isNotEmpty() == true))
                Btn(if (waking) "Membangunkan…" else if (linked) "Buka lagi" else "Bangunkan dan buka layar", if (linked) Icons.Monitor else Icons.Power, main = true) {
                    if (!waking) scope.launch { try { Hub.wakeScreen(pid, r.quality) } catch (e: PhError) { say(e.message!!) } }
                }
            Btn("Kembali") { r.close() }
        } else {
            if (keys) Row(Modifier.align(Alignment.BottomCenter).imePadding().fillMaxWidth().background(C.paper).horizontalScroll(rememberScrollState()).padding(6.dp), Arrangement.spacedBy(6.dp)) {
                listOf("Ctrl" to "ControlLeft", "Alt" to "AltLeft", "Shift" to "ShiftLeft", "Win" to "MetaLeft").forEach { (n, c) -> Chip(n, c in mods.on) { if (!mods.on.remove(c)) mods.on.add(c) } }
                listOf("Esc" to "Escape", "Tab" to "Tab", "←" to "ArrowLeft", "↑" to "ArrowUp", "↓" to "ArrowDown", "→" to "ArrowRight", "Del" to "Delete", "Home" to "Home", "End" to "End", "F2" to "F2", "F4" to "F4", "F5" to "F5", "F11" to "F11").forEach { (n, c) -> Chip(n, false) { view?.press(c) } }
            }
            Column(Modifier.align(Alignment.CenterEnd).fillMaxHeight(), if (keys) Arrangement.Top else Arrangement.Center, Alignment.End) {
                if (keys) Box(Modifier.padding(8.dp).background(C.face.copy(alpha = .94f), RoundedCornerShape(16.dp)).padding(4.dp)) { Tool(Icons.Keyboard, "Tutup keyboard", true) { keys = false; view?.keyboard(false) } }
                else if (!bar) Box(Modifier.size(28.dp, 72.dp).clickable(onClickLabel = "Buka alat") { bar = true }, Alignment.CenterEnd) { Box(Modifier.size(5.dp, 48.dp).background(C.lane, RoundedCornerShape(3.dp))) }
                else Column(Modifier.padding(8.dp).background(C.face.copy(alpha = .94f), RoundedCornerShape(16.dp)).verticalScroll(rememberScrollState()).padding(4.dp)) {
                    Tool(Icons.Keyboard, "Keyboard", keys) { keys = !keys; view?.keyboard(keys) }
                    Tool(if (pad) Icons.Mouse else Icons.Touch, if (pad) "Mode trackpad, ganti ke sentuh" else "Mode sentuh, ganti ke trackpad", pad) { pad = !pad; say(if (pad) "Trackpad: geser untuk menggerakkan kursor" else "Sentuh: ketuk langsung di layar") }
                    Tool(Icons.Apps, "Aplikasi", sheet == "apps") { sheet = if (sheet == "apps") "" else "apps" }
                    Tool(Icons.Prompt, "Prompt", sheet == "prompt") { sheet = if (sheet == "prompt") "" else "prompt" }
                    Tool(Icons.Windows, "Ganti jendela") { r.tapKey("MetaLeft", "Tab") }
                    Tool(if (r.muted) Icons.Mute else Icons.Sound, "Suara", r.muted) { r.mute(!r.muted) }
                    Tool(Icons.Moon, "Mulai atau akhiri Siaga") { scope.launch { try { val on = (r.link.request("stats.get") as? JSONObject)?.optBoolean("standby") == true; r.link.request("power", json("a" to if (on) "standby.off" else "standby.on")); say(if (on) "Siaga diakhiri" else "Layar komputer digelapkan") } catch (e: PhError) { say(e.message!!) } } }
                    Tool(Icons.More, "Sembunyikan alat") { bar = false; sheet = "" }
                    Tool(Icons.Close, "Tutup layar") { r.close() }
                }
            }
            if (sheet.isNotEmpty()) Column(Modifier.align(Alignment.CenterStart).imePadding().padding(8.dp).fillMaxHeight().widthIn(max = 400.dp).fillMaxWidth(.6f).background(C.face, RoundedCornerShape(16.dp)).padding(16.dp)) {
                if (sheet == "apps") {
                    var find by remember { mutableStateOf("") }
                    Field(find, { find = it }, "Cari aplikasi")
                    LazyVerticalGrid(GridCells.Adaptive(84.dp), Modifier.weight(1f).padding(top = 8.dp)) {
                        items(apps.filter { it.name.contains(find, true) }, { it.id }) { a -> AppTile(r.link, a) { sheet = ""; req("apps.launch", json("id" to a.id)) } }
                    }
                } else Column(Modifier.verticalScroll(rememberScrollState())) { Composer(r.link, apps, say) { sheet = "" } }
            }
            if (bar) Text(if (r.control) r.stats else "Hanya melihat", Modifier.align(Alignment.TopStart).padding(12.dp).background(Color(0xB30E0F11), RoundedCornerShape(8.dp)).padding(10.dp, 5.dp), color = C.dim, fontSize = 12.sp)
        }
    }
}

@Composable
private fun Tool(i: ImageVector, label: String, on: Boolean = false, click: () -> Unit) =
    Box(Modifier.clip(RoundedCornerShape(12.dp)).background(if (on) C.lane else Color.Transparent).clickable(onClick = click).size(48.dp, 40.dp), Alignment.Center) { Icon(i, label, tint = if (on) C.onLane else C.ink) }
