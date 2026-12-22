package id.penghubung.app

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.graphics.Path
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.KeyEvent
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import org.json.JSONObject
import kotlin.math.abs

/** Menjalankan sentuhan dan ketikan dari komputer. Hanya dinyalakan pengguna sendiri lewat Setelan. */
class ControlService : AccessibilityService() {
    companion object {
        var instance by mutableStateOf<ControlService?>(null)
            private set
    }

    private val main = Handler(Looper.getMainLooper())
    override fun onServiceConnected() { instance = this }
    override fun onDestroy() { if (instance === this) instance = null; super.onDestroy() }
    override fun onAccessibilityEvent(event: AccessibilityEvent?) {}
    override fun onInterrupt() {}

    // ---------- sentuhan: satu goresan panjang yang disambung potongan demi potongan ----------

    private var px = 0f
    private var py = 0f
    private var lastX = 0f
    private var lastY = 0f
    private var down = false
    private var active = false
    private var busy = false
    private var stroke: GestureDescription.StrokeDescription? = null

    fun apply(m: JSONObject) {
        when (m.optString("k")) {
            "m" -> {
                val (w, h) = ScreenShare.screenSize()
                px = (m.getDouble("x").coerceIn(0.0, 1.0) * (w - 1)).toFloat()
                py = (m.getDouble("y").coerceIn(0.0, 1.0) * (h - 1)).toFloat()
            }
            "b" -> if (m.optInt("b") == 0) {
                if (m.optInt("d") == 1) { down = true; if (!active) { active = true; lastX = px; lastY = py; stroke = null; pump() } } else down = false
            }
            "w" -> wheel(m)
            "t" -> type(m.optString("s"))
            "k" -> if (m.optInt("d") == 1) key(m.optString("c"))
            "g" -> performGlobalAction(when (m.optString("a")) {
                "back" -> GLOBAL_ACTION_BACK
                "home" -> GLOBAL_ACTION_HOME
                "recents" -> GLOBAL_ACTION_RECENTS
                "notifications" -> GLOBAL_ACTION_NOTIFICATIONS
                "lock" -> if (Build.VERSION.SDK_INT >= 28) GLOBAL_ACTION_LOCK_SCREEN else return
                else -> return
            })
        }
    }

    fun release() { down = false }

    private fun pump() {
        if (busy || !active) return
        val more = down
        val x = px
        val y = py
        val path = Path().apply { moveTo(lastX, lastY); lineTo(x, y) }
        val s = stroke?.continueStroke(path, 0, 40, more) ?: GestureDescription.StrokeDescription(path, 0, 40, more)
        stroke = s
        busy = true
        val sent = dispatchGesture(GestureDescription.Builder().addStroke(s).build(), object : GestureResultCallback() {
            override fun onCompleted(g: GestureDescription?) { busy = false; lastX = x; lastY = y; if (more) pump() else finish() }
            override fun onCancelled(g: GestureDescription?) { busy = false; finish() }
        }, main)
        if (!sent) { busy = false; finish() }
    }
    private fun finish() {
        active = false
        stroke = null
        // Ketukan baru yang datang saat goresan lama masih berjalan.
        if (down) { active = true; lastX = px; lastY = py; pump() }
    }

    private var wheelBusy = false
    private var wy = 0f
    private var wx = 0f
    private fun wheel(m: JSONObject) {
        wy += m.optDouble("y").toFloat()
        wx += m.optDouble("x").toFloat()
        m.optJSONObject("at")?.let { a -> val (w, h) = ScreenShare.screenSize(); px = (a.getDouble("x") * w).toFloat().coerceIn(1f, w - 2f); py = (a.getDouble("y") * h).toFloat().coerceIn(1f, h - 2f) }
        scroll()
    }
    private fun scroll() {
        if (wheelBusy || active || (abs(wy) < 8 && abs(wx) < 8)) return
        val (w, h) = ScreenShare.screenSize()
        val dy = (-wy * 2.2f).coerceIn(-h * .4f, h * .4f)
        val dx = (-wx * 2.2f).coerceIn(-w * .4f, w * .4f)
        wy = 0f; wx = 0f
        val sy = py.coerceIn(h * .15f, h * .85f)
        val path = Path().apply { moveTo(px, sy); lineTo((px + dx).coerceIn(1f, w - 2f), (sy + dy).coerceIn(1f, h - 2f)) }
        wheelBusy = true
        val done = object : GestureResultCallback() {
            override fun onCompleted(g: GestureDescription?) { wheelBusy = false; scroll() }
            override fun onCancelled(g: GestureDescription?) { wheelBusy = false }
        }
        if (!dispatchGesture(GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(path, 0, 120)).build(), done, main)) wheelBusy = false
    }

    // ---------- ketikan ----------

    private fun editor() = if (Build.VERSION.SDK_INT >= 33) inputMethod?.currentInputConnection else null
    private fun field(): AccessibilityNodeInfo? = findFocus(AccessibilityNodeInfo.FOCUS_INPUT)?.takeIf { it.isEditable }

    private fun type(s: String) {
        if (s.isEmpty()) return
        if (Build.VERSION.SDK_INT >= 33) editor()?.let { it.commitText(s, 1, null); return }
        edit { text, a, b -> text.replaceRange(a, b, s) to a + s.length }
    }

    private fun edit(f: (String, Int, Int) -> Pair<String, Int>) {
        val n = field() ?: return
        val text = if (n.isShowingHintText) "" else n.text?.toString().orEmpty()
        val a = n.textSelectionStart.takeIf { it in 0..text.length } ?: text.length
        val b = n.textSelectionEnd.takeIf { it in a..text.length } ?: a
        val (out, at) = f(text, a, b)
        n.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, out) })
        n.performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, Bundle().apply { putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, at); putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, at) })
    }

    private val codes = mapOf(
        "Backspace" to KeyEvent.KEYCODE_DEL, "Delete" to KeyEvent.KEYCODE_FORWARD_DEL, "Enter" to KeyEvent.KEYCODE_ENTER, "NumpadEnter" to KeyEvent.KEYCODE_ENTER,
        "Tab" to KeyEvent.KEYCODE_TAB, "ArrowLeft" to KeyEvent.KEYCODE_DPAD_LEFT, "ArrowRight" to KeyEvent.KEYCODE_DPAD_RIGHT, "ArrowUp" to KeyEvent.KEYCODE_DPAD_UP,
        "ArrowDown" to KeyEvent.KEYCODE_DPAD_DOWN, "Home" to KeyEvent.KEYCODE_MOVE_HOME, "End" to KeyEvent.KEYCODE_MOVE_END,
    )
    private fun key(c: String) {
        val k = codes[c] ?: return
        if (Build.VERSION.SDK_INT >= 33) editor()?.let {
            it.sendKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, k))
            it.sendKeyEvent(KeyEvent(KeyEvent.ACTION_UP, k))
            return
        }
        when (k) {
            KeyEvent.KEYCODE_DEL -> edit { t, a, b -> if (a != b) t.removeRange(a, b) to a else if (a > 0) t.removeRange(a - 1, a) to a - 1 else t to 0 }
            KeyEvent.KEYCODE_ENTER -> if (Build.VERSION.SDK_INT >= 30) field()?.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id)
        }
    }
}
