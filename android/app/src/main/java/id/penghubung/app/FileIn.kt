package id.penghubung.app

import android.content.ContentValues
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import id.penghubung.app.Protocol.hex
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.io.OutputStream

/** File masuk ke Download/Penghubung. */
object FileIn {
    private class Sink(val link: Link, val out: OutputStream, var t: Transfer, val commit: () -> Unit, val abort: () -> Unit) { var shown = 0L }
    private val sinks = HashMap<String, Sink>()

    private fun safe(raw: String) = raw.substringAfterLast('/').substringAfterLast('\\').replace(Regex("[<>:\"|?*\\p{Cntrl}]"), "_").trim('.', ' ').take(180).ifEmpty { "file" }

    suspend fun begin(link: Link, p: JSONObject) {
        val id = p.getString("id")
        val size = p.getLong("size")
        if (!id.matches(Regex("[0-9a-f]{32}")) || id in sinks || size < 0) throw PhError("Permintaan file tidak valid")
        val name = safe(p.getString("name"))
        val t = Transfer(id, link.peer.id, name, size, 0, true, "active")
        sinks[id] = withContext(Dispatchers.IO) { open(link, name, t) }
        Hub.track(t)
    }

    private fun open(link: Link, name: String, t: Transfer): Sink {
        val cr = Hub.ctx.contentResolver
        if (Build.VERSION.SDK_INT >= 29) {
            val uri: Uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, name)
                put(MediaStore.Downloads.RELATIVE_PATH, "${Environment.DIRECTORY_DOWNLOADS}/Penghubung")
                put(MediaStore.Downloads.IS_PENDING, 1)
            }) ?: throw PhError("Penyimpanan tidak bisa ditulis")
            return Sink(link, cr.openOutputStream(uri)!!, t, { cr.update(uri, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null) }, { cr.delete(uri, null, null) })
        }
        val dir = File(Hub.ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "Penghubung").apply { mkdirs() }
        var f = File(dir, name)
        var i = 1
        while (f.exists()) f = File(dir, "${name.substringBeforeLast('.')} (${i++}).${name.substringAfterLast('.', "bin")}")
        return Sink(link, f.outputStream(), t, {}, { f.delete() })
    }

    suspend fun chunk(link: Link, data: ByteArray) {
        if (data.size < 17) return
        val s = sinks[data.copyOf(16).hex()]?.takeIf { it.link === link } ?: return
        val done = s.t.done + data.size - 16
        if (done > s.t.size) return fail(s.t.id, "Ukuran file melebihi yang dijanjikan")
        try {
            withContext(Dispatchers.IO) { s.out.write(data, 16, data.size - 16) }
        } catch (e: Exception) {
            return fail(s.t.id, e.message ?: "Penyimpanan penuh")
        }
        s.t = s.t.copy(done = done)
        if (done - s.shown > 512 * 1024) { s.shown = done; Hub.track(s.t) }
    }

    suspend fun end(link: Link, id: String) {
        val s = sinks[id]?.takeIf { it.link === link } ?: throw PhError("Transfer tidak ditemukan")
        if (s.t.done != s.t.size) { fail(id, "File tidak lengkap"); throw PhError("File tidak lengkap") }
        sinks.remove(id)
        withContext(Dispatchers.IO) { s.out.close(); s.commit() }
        Hub.track(s.t.copy(state = "done"))
        LinkService.notify(Hub.ctx, "File diterima", "${s.t.name} ada di Download/Penghubung")
    }

    private fun fail(id: String, why: String) {
        val s = sinks.remove(id) ?: return
        runCatching { s.out.close() }
        runCatching { s.abort() }
        Hub.track(s.t.copy(state = "error", error = why))
    }

    fun dropLink(link: Link) = sinks.values.filter { it.link === link }.forEach { fail(it.t.id, "Sambungan terputus") }
}
