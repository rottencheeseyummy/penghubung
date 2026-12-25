package id.penghubung.app

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import org.webrtc.AudioTrack
import org.webrtc.DataChannel
import org.webrtc.IceCandidate
import org.webrtc.PeerConnection
import org.webrtc.RtpTransceiver
import org.webrtc.SessionDescription
import org.webrtc.VideoTrack
import java.nio.ByteBuffer
import java.util.UUID

/** Layar komputer yang sedang dibuka di HP ini. */
class RemoteScreen private constructor(val link: Link, val quality: String) {
    val s: String = UUID.randomUUID().toString()
    var video by mutableStateOf<VideoTrack?>(null)
    var live by mutableStateOf(false)
    var error by mutableStateOf<String?>(null)
    var control by mutableStateOf(true)
    var stats by mutableStateOf("")
    var muted by mutableStateOf(false)
    private var audio: AudioTrack? = null
    private var pc: PeerConnection? = null
    private var dc: DataChannel? = null
    private val ice = ArrayList<IceCandidate>()
    private var ready = false
    private var closed = false

    private suspend fun start(display: String?) {
        try {
            val r = link.request("screen.start", json("s" to s, "quality" to quality, "audio" to true).apply { if (display != null) put("display", display) }) as? JSONObject
            control = r?.optBoolean("control", true) ?: true
        } catch (e: PhError) {
            fail(e.message!!)
        }
        while (!closed) {
            delay(1000)
            pc?.getStats { rep ->
                val v = rep.statsMap.values.firstOrNull { it.type == "inbound-rtp" && it.members["kind"] == "video" }?.members
                val rtt = rep.statsMap.values.firstOrNull { it.type == "candidate-pair" && it.members["nominated"] == true }?.members?.get("currentRoundTripTime") as? Double
                val line = "${v?.get("frameHeight") ?: "-"}p  ${(v?.get("framesPerSecond") as? Double)?.toInt() ?: 0} fps  ${((rtt ?: 0.0) * 1000).toInt()} ms"
                Hub.scope.launch { stats = line }
            }
        }
    }

    fun onEvent(n: String, p: JSONObject) {
        Hub.scope.launch {
            if (closed) return@launch
            try {
                when (n) {
                    "rtc.offer" -> offer(p.getString("sdp"))
                    "rtc.ice" -> Rtc.iceIn(p)?.let { if (ready) pc?.addIceCandidate(it) else ice.add(it) }
                    "screen.ended" -> fail("Layar dihentikan dari komputer")
                }
            } catch (e: Exception) {
                fail(e.message ?: "Sambungan video gagal")
            }
        }
    }

    private suspend fun offer(sdp: String) {
        val c = Rtc.connection(object : RtcObserver() {
            override fun onIceCandidate(c: IceCandidate) { Hub.scope.launch { Rtc.iceOut(link, s, c) } }
            override fun onDataChannel(c: DataChannel) { dc = c }
            override fun onTrack(t: RtpTransceiver) {
                val k = t.receiver.track()
                Hub.scope.launch { if (k is VideoTrack) video = k; if (k is AudioTrack) audio = k }
            }
            override fun onIceConnectionChange(st: PeerConnection.IceConnectionState?) {
                Hub.scope.launch {
                    if (st == PeerConnection.IceConnectionState.CONNECTED) live = true
                    if (st == PeerConnection.IceConnectionState.FAILED) fail("Jalur video tidak bisa dibuat. Periksa firewall atau jaringan.")
                }
            }
        })
        pc = c
        c.remote(SessionDescription(SessionDescription.Type.OFFER, sdp))
        val a = c.answer()
        c.local(a)
        link.event("rtc.answer", json("s" to s, "sdp" to a.description))
        ready = true
        ice.forEach { c.addIceCandidate(it) }
        ice.clear()
    }

    fun mute(v: Boolean) { muted = v; audio?.setEnabled(!v) }
    /** Alasan pertama yang benar; jalur video yang ikut putus sesudahnya hanya akibat. */
    fun fail(m: String) { if (!closed && error == null) error = m }

    // ---------- input ----------

    fun send(m: JSONObject) { dc?.takeIf { it.state() == DataChannel.State.OPEN }?.send(DataChannel.Buffer(ByteBuffer.wrap(m.toString().toByteArray()), false)) }
    fun move(x: Float, y: Float) = send(json("k" to "m", "x" to x.toDouble(), "y" to y.toDouble()))
    fun moveBy(x: Float, y: Float) = send(json("k" to "r", "x" to x.toDouble(), "y" to y.toDouble()))
    fun button(b: Int, down: Boolean) = send(json("k" to "b", "b" to b, "d" to if (down) 1 else 0))
    fun click(b: Int = 0) { button(b, true); button(b, false) }
    fun wheel(x: Float, y: Float) = send(json("k" to "w", "x" to x.toDouble(), "y" to y.toDouble()))
    fun key(c: String, down: Boolean) = send(json("k" to "k", "c" to c, "d" to if (down) 1 else 0))
    fun tapKey(vararg c: String) { c.forEach { key(it, true) }; c.reversed().forEach { key(it, false) } }
    fun text(t: String) = send(json("k" to "t", "s" to t))

    fun close() {
        if (closed) return
        closed = true
        if (current === this) current = null
        video = null
        Hub.scope.launch { runCatching { link.request("screen.stop", json("s" to s)) } }
        // Ditunda sesaat supaya tampilan sempat melepas track video.
        Hub.scope.launch { delay(300); pc?.dispose(); pc = null }
    }

    companion object {
        var current by mutableStateOf<RemoteScreen?>(null)
            private set

        fun open(link: Link, quality: String, display: String? = null): RemoteScreen {
            current?.close()
            return RemoteScreen(link, quality).also { current = it; Hub.scope.launch { it.start(display) } }
        }
    }
}
