package id.penghubung.app

import android.graphics.BitmapFactory
import android.util.Base64
import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ProvideTextStyle
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** Warna yang sama dengan desktop/src/renderer/base.css. */
data class Palette(val paper: Color, val face: Color, val ink: Color, val dim: Color, val line: Color, val rail: Color, val soft: Color, val bad: Color) {
    val lane = Color(0xFFFFC61A)
    val onLane = Color(0xFF17191C)
}
val Light = Palette(Color(0xFFF4F5F6), Color.White, Color(0xFF17191C), Color(0xFF626A72), Color(0xFFDFE2E5), Color(0xFFC3C8CD), Color(0xFFECEEF0), Color(0xFFB3261E))
val Dark = Palette(Color(0xFF131517), Color(0xFF1B1E21), Color(0xFFEEF0F2), Color(0xFF9AA2AA), Color(0xFF2C3135), Color(0xFF454C53), Color(0xFF24282C), Color(0xFFFF8A80))
val LocalPalette = staticCompositionLocalOf { Light }
val C @Composable get() = LocalPalette.current

@Composable
fun Theme(dark: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    val p = if (dark) Dark else Light
    val scheme = (if (dark) darkColorScheme() else lightColorScheme()).copy(primary = p.ink, background = p.paper, surface = p.paper, onSurface = p.ink, onBackground = p.ink)
    CompositionLocalProvider(LocalPalette provides p) { MaterialTheme(scheme) { Surface(color = p.paper, contentColor = p.ink) { ProvideTextStyle(TextStyle(letterSpacing = 0.sp), content) } } }
}

@Composable fun Title(s: String) = Text(s, fontSize = 32.sp, lineHeight = 36.sp, fontWeight = FontWeight.SemiBold, letterSpacing = (-0.6).sp)
@Composable fun Head(s: String) = Text(s, Modifier.padding(top = 32.dp, bottom = 12.dp), fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
@Composable fun Note(s: String, m: Modifier = Modifier) = Text(s, m, color = C.dim, fontSize = 14.sp, lineHeight = 20.sp)

@Composable
fun Btn(label: String, icon: ImageVector? = null, m: Modifier = Modifier, main: Boolean = false, on: Boolean = true, click: () -> Unit) {
    val fg = if (main) C.onLane else C.ink
    Surface(click, m, on, RoundedCornerShape(12.dp), if (main) C.lane.copy(alpha = if (on) 1f else .45f) else C.face, if (on) fg else fg.copy(alpha = .45f), border = if (main) null else BorderStroke(1.dp, C.line)) {
        Row(Modifier.heightIn(min = 48.dp).padding(horizontal = 16.dp), Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally), Alignment.CenterVertically) {
            if (icon != null) Icon(icon, null, Modifier.size(20.dp))
            Text(label, fontSize = 15.sp, fontWeight = if (main) FontWeight.SemiBold else FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
fun Toggle(label: String, note: String, on: Boolean, set: (Boolean) -> Unit) {
    val track by animateColorAsState(if (on) C.ink else C.rail, label = "jalur")
    Row(Modifier.fillMaxWidth().toggleable(on, role = Role.Switch, onValueChange = set).heightIn(min = 60.dp).padding(vertical = 10.dp), Arrangement.spacedBy(20.dp), Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) { Text(label, fontSize = 15.sp); if (note.isNotEmpty()) Note(note) }
        Box(Modifier.size(44.dp, 26.dp).background(track, CircleShape).padding(3.dp), if (on) Alignment.CenterEnd else Alignment.CenterStart) {
            Box(Modifier.size(20.dp).background(if (on) C.lane else Color.White, CircleShape))
        }
    }
    Box(Modifier.fillMaxWidth().size(1.dp).background(C.line))
}

@Composable
fun Field(value: String, set: (String) -> Unit, hint: String, m: Modifier = Modifier, lines: Int = 1, keys: KeyboardOptions = KeyboardOptions.Default) {
    BasicTextField(value, set, m.fillMaxWidth(), textStyle = TextStyle(color = C.ink, fontSize = 16.sp, lineHeight = 22.sp), cursorBrush = SolidColor(C.ink), singleLine = lines == 1, minLines = lines, maxLines = if (lines == 1) 1 else 8, keyboardOptions = keys) { inner ->
        Box(Modifier.background(C.face, RoundedCornerShape(12.dp)).border(1.dp, C.line, RoundedCornerShape(12.dp)).padding(16.dp, 14.dp)) {
            if (value.isEmpty()) Text(hint, color = C.dim, fontSize = 16.sp)
            inner()
        }
    }
}

@Composable
fun Chip(label: String, on: Boolean, click: () -> Unit) = Box(
    Modifier.clip(RoundedCornerShape(10.dp)).background(if (on) C.ink else C.soft).clickable(role = Role.RadioButton, onClick = click).heightIn(min = 40.dp).padding(horizontal = 14.dp), Alignment.Center,
) { Text(label, color = if (on) C.paper else C.ink, fontSize = 14.sp, fontWeight = FontWeight.Medium) }

private val icons = mutableStateMapOf<String, ImageBitmap?>()

@Composable
fun AppTile(link: Link, a: RemoteApp, m: Modifier = Modifier, click: () -> Unit) {
    val key = link.peer.id + a.id
    LaunchedEffect(key) {
        if (key !in icons) runCatching { link.request("apps.icon", json("id" to a.id)) as? String }.getOrNull()?.let {
            val b = Base64.decode(it, Base64.DEFAULT)
            icons[key] = BitmapFactory.decodeByteArray(b, 0, b.size)?.asImageBitmap()
        }
    }
    Column(m.clip(RoundedCornerShape(12.dp)).clickable(onClick = click).padding(4.dp, 12.dp), Arrangement.spacedBy(8.dp), Alignment.CenterHorizontally) {
        val i = icons[key]
        if (i != null) Image(i, null, Modifier.size(40.dp))
        else Box(Modifier.size(40.dp).background(C.soft, RoundedCornerShape(10.dp)), Alignment.Center) { Text(a.name.take(1), fontWeight = FontWeight.SemiBold) }
        Text(a.name, fontSize = 12.sp, lineHeight = 15.sp, maxLines = 2, minLines = 2, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
    }
}

@Composable
fun Composer(link: Link, apps: List<RemoteApp>, say: (String) -> Unit, sent: () -> Unit = {}) {
    val st = PromptState.of(link.peer.id)
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Field(st.text, { st.text = it }, "Tulis prompt untuk komputer", lines = 3)
        androidx.compose.foundation.lazy.LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp), contentPadding = PaddingValues(end = 8.dp)) {
            item { Chip("Jendela aktif", st.app == null) { st.app = null } }
            apps.filter { it.ai }.forEach { a -> item(a.id) { Chip(a.name, st.app == a.id) { st.app = a.id } } }
        }
        Btn(if (st.busy) "Mengirim…" else "Kirim", Icons.Send, Modifier.fillMaxWidth(), main = true, on = !st.busy && st.text.isNotBlank()) {
            st.send(link) { err -> say(err ?: "Prompt terkirim"); if (err == null) sent() }
        }
    }
}

@Composable fun Gap(h: Int) = Spacer(Modifier.size(h.dp))
@Composable fun GapW(w: Int) = Spacer(Modifier.width(w.dp))
