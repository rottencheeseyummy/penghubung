package id.penghubung.app

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.launch

/** Draf prompt per komputer; tetap ada saat berpindah dari halaman perangkat ke layar penuh. */
class PromptState private constructor() {
    var text by mutableStateOf("")
    var app by mutableStateOf<String?>(null)
    var busy by mutableStateOf(false)

    fun send(link: Link, done: (String?) -> Unit) {
        busy = true
        Hub.scope.launch {
            val err = try {
                link.request("prompt.send", json("text" to text, "enter" to true).apply { app?.let { put("app", it) } }, 30_000)
                text = ""
                null
            } catch (e: PhError) { e.message }
            busy = false
            done(err)
        }
    }

    companion object {
        private val all = HashMap<String, PromptState>()
        fun of(peer: String) = all.getOrPut(peer) { PromptState() }
    }
}
