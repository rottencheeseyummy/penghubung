package id.penghubung.app

import android.app.Activity
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionConfig
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Display
import android.view.Surface
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeout
import org.json.JSONObject
import org.webrtc.DataChannel
import org.webrtc.IceCandidate
import org.webrtc.PeerConnection
import org.webrtc.RtpParameters
import org.webrtc.RtpTransceiver
import org.webrtc.SessionDescription
import org.webrtc.SurfaceTextureHelper
import org.webrtc.VideoSource
import org.webrtc.VideoTrack
import kotlin.math.min

/**
 * Layar HP ini. Satu persetujuan dipakai untuk semua sesi berikutnya sampai pengguna menekan Berhenti,
 * jadi komputer bisa menutup lalu membuka lagi tanpa bertanya ulang.
 */
object ScreenShare {
    private class Session(val link: Link, val pc: PeerConnection) { val ice = ArrayList<IceCandidate>(); var ready = false }

    var active by mutableStateOf(false)
        private set
    val watchers = mutableStateMapOf<String, String>()
    private val sessions = HashMap<String, Session>()
    private var asking: CompletableDeferred<Intent>? = null
    private var projection: MediaProjection? = null
    private var display: VirtualDisplay? = null
    private var helper: SurfaceTextureHelper? = null
    private var source: VideoSource? = null
    private var track: VideoTrack? = null
    private var shortSide = 1080
    private const val NOTE = 77

    // ---------- persetujuan ----------

    fun consent(data: Intent?) {
        val d = asking ?: return
        asking = null
        LinkService.cancel(Hub.ctx, NOTE)
        if (data != null) d.complete(data) else d.completeExceptionally(PhError("Permintaan ditolak di HP"))
    }

    private suspend fun ask(who: String): Intent {
        asking?.let { return it.await() }
        val d = CompletableDeferred<Intent>()
        asking = d
        val i = Intent(Hub.ctx, ConsentActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        // Layanan aksesibilitas boleh membuka layar dari latar belakang; tanpa itu pengguna mengetuk notifikasi.
        (ControlService.instance ?: MainActivity.visible)?.startActivity(i)
            ?: LinkService.notify(Hub.ctx, "$who ingin melihat layar HP", "Ketuk untuk menyetujui", PendingIntent.getActivity(Hub.ctx, 2, i, PendingIntent.FLAG_IMMUTABLE), NOTE)
        return try {
            withTimeout(80_000) { d.await() }
        } catch (_: TimeoutCancellationException) {
            asking = null
            LinkService.cancel(Hub.ctx, NOTE)
            throw PhError("Belum disetujui di HP")
        }
    }

    suspend fun prepare(who: String) {
        if (active) return
        val data = ask(who)
        LinkService.share(Hub.ctx, true)
        val p = Hub.ctx.getSystemService(MediaProjectionManager::class.java).getMediaProjection(Activity.RESULT_OK, data) ?: throw PhError("Layar tidak bisa ditangkap")
        p.registerCallback(object : MediaProjection.Callback() { override fun onStop() { Hub.scope.launch { stopAll() } } }, Handler(Looper.getMainLooper()))
        projection = p
        val h = SurfaceTextureHelper.create("layar", Rtc.egl.eglBaseContext)
        val src = Rtc.factory.createVideoSource(true)
        val (w, hh) = size()
        h.setTextureSize(w, hh)
        src.capturerObserver.onCapturerStarted(true)
        h.startListening { src.capturerObserver.onFrameCaptured(it) }
        display = p.createVirtualDisplay("Penghubung", w, hh, Hub.ctx.resources.displayMetrics.densityDpi, DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, Surface(h.surfaceTexture), null, null)
        helper = h
        source = src
        track = Rtc.factory.createVideoTrack("layar", src)
        Hub.ctx.getSystemService(DisplayManager::class.java).registerDisplayListener(rotation, Handler(Looper.getMainLooper()))
        active = true
        // Layar diam tidak menghasilkan frame; tanpa ini penonton baru melihat layar kosong.
        Hub.scope.launch { while (isActive && active) { if (sessions.isNotEmpty()) helper?.forceFrame(); delay(500) } }
    }

    fun screenSize(): Pair<Int, Int> {
        val m = android.graphics.Point()
        @Suppress("DEPRECATION")
        Hub.ctx.getSystemService(DisplayManager::class.java).getDisplay(Display.DEFAULT_DISPLAY).getRealSize(m)
        return m.x to m.y
    }

    private fun size(): Pair<Int, Int> {
        val (w, h) = screenSize()
        val k = min(1f, shortSide / min(w, h).toFloat())
        return ((w * k).toInt() / 2 * 2) to ((h * k).toInt() / 2 * 2)
    }

    private var lastSize = 0 to 0
    private fun fit() {
        val s = size()
        if (s == lastSize) return
        lastSize = s
        helper?.setTextureSize(s.first, s.second)
        display?.resize(s.first, s.second, Hub.ctx.resources.displayMetrics.densityDpi)
    }
    private val rotation = object : DisplayManager.DisplayListener {
        override fun onDisplayAdded(id: Int) {}
        override fun onDisplayRemoved(id: Int) {}
        override fun onDisplayChanged(id: Int) { if (id == Display.DEFAULT_DISPLAY && active) fit() }
    }

    // ---------- sesi ----------

    suspend fun serve(link: Link, s: String, quality: String): JSONObject {
        prepare(link.peer.name)
        sessions.filterValues { it.link.peer.id == link.peer.id }.keys.toList().forEach { stopSession(it) }
        val (side, fps, rate) = when (quality) { "hemat" -> Triple(720, 30, 2_500_000); "tajam" -> Triple(1440, 60, 20_000_000); else -> Triple(1080, 60, 8_000_000) }
        shortSide = side
        fit()
        val pc = Rtc.connection(object : RtcObserver() {
            override fun onIceCandidate(c: IceCandidate) { Hub.scope.launch { Rtc.iceOut(link, s, c) } }
            override fun onIceConnectionChange(st: PeerConnection.IceConnectionState?) {
                if (st == PeerConnection.IceConnectionState.FAILED) Hub.scope.launch { stopSession(s) }
            }
        })
        sessions[s] = Session(link, pc)
        watchers[link.peer.id] = link.peer.name
        val dc = pc.createDataChannel("input", DataChannel.Init())
        dc.registerObserver(object : DataChannel.Observer {
            override fun onBufferedAmountChange(n: Long) {}
            override fun onStateChange() {}
            override fun onMessage(b: DataChannel.Buffer) {
                val raw = ByteArray(b.data.remaining()).also { b.data.get(it) }
                Hub.scope.launch {
                    if (Hub.peers[link.peer.id]?.may("control") == true && s in sessions) runCatching { ControlService.instance?.apply(JSONObject(String(raw))) }
                }
            }
        })
        val enc = RtpParameters.Encoding(null, true, null).apply { maxBitrateBps = rate; maxFramerate = fps }
        val tr = pc.addTransceiver(track!!, RtpTransceiver.RtpTransceiverInit(RtpTransceiver.RtpTransceiverDirection.SEND_ONLY, listOf("layar"), listOf(enc)))
        tr.sender.parameters = tr.sender.parameters.apply { degradationPreference = RtpParameters.DegradationPreference.MAINTAIN_RESOLUTION }
        val offer = pc.offer()
        pc.local(offer)
        link.event("rtc.offer", json("s" to s, "sdp" to offer.description))
        if (ControlService.instance == null) LinkService.notify(Hub.ctx, "Komputer hanya bisa melihat", "Nyalakan izin kontrol di Penghubung supaya HP bisa digerakkan dari komputer.")
        return json("ok" to true, "control" to (ControlService.instance != null && Hub.peers[link.peer.id]?.may("control") == true))
    }

    fun onEvent(link: Link, s: String, n: String, p: JSONObject) {
        val x = sessions[s]?.takeIf { it.link === link } ?: return
        Hub.scope.launch {
            runCatching {
                if (n == "rtc.answer") {
                    x.pc.remote(SessionDescription(SessionDescription.Type.ANSWER, p.getString("sdp")))
                    x.ready = true
                    x.ice.forEach { x.pc.addIceCandidate(it) }
                    x.ice.clear()
                } else if (n == "rtc.ice") Rtc.iceIn(p)?.let { if (x.ready) x.pc.addIceCandidate(it) else x.ice.add(it) }
            }
        }
    }

    fun stopSession(s: String) {
        val x = sessions.remove(s) ?: return
        if (sessions.values.none { it.link.peer.id == x.link.peer.id }) watchers.remove(x.link.peer.id)
        ControlService.instance?.release()
        x.link.event("screen.ended", json("s" to s))
        x.pc.dispose()
    }
    fun dropLink(link: Link) = sessions.filterValues { it.link === link }.keys.toList().forEach { stopSession(it) }
    fun dropPeer(id: String) = sessions.filterValues { it.link.peer.id == id }.keys.toList().forEach { stopSession(it) }

    fun stopAll() {
        if (!active) return
        active = false
        sessions.keys.toList().forEach { stopSession(it) }
        Hub.ctx.getSystemService(DisplayManager::class.java).unregisterDisplayListener(rotation)
        display?.release(); display = null
        helper?.stopListening(); helper?.dispose(); helper = null
        track?.dispose(); track = null
        source?.dispose(); source = null
        projection?.stop(); projection = null
        lastSize = 0 to 0
        Hub.scope.launch { runCatching { LinkService.share(Hub.ctx, false) } }
    }
}

/** Hanya menampilkan dialog persetujuan sistem. */
class ConsentActivity : Activity() {
    private var answered = false
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedInstanceState != null) return
        val m = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        // Seluruh layar, bukan satu aplikasi: kontrol jarak jauh butuh beranda dan perpindahan aplikasi.
        val i = if (Build.VERSION.SDK_INT >= 34) m.createScreenCaptureIntent(MediaProjectionConfig.createConfigForDefaultDisplay()) else m.createScreenCaptureIntent()
        @Suppress("DEPRECATION")
        startActivityForResult(i, 1)
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        answered = true
        ScreenShare.consent(data.takeIf { resultCode == RESULT_OK })
        finish()
    }
    override fun onDestroy() {
        if (isFinishing && !answered) ScreenShare.consent(null)
        super.onDestroy()
    }
}
