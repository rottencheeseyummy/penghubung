package id.penghubung.app

import android.media.AudioAttributes
import org.json.JSONObject
import org.webrtc.DataChannel
import org.webrtc.DefaultVideoDecoderFactory
import org.webrtc.DefaultVideoEncoderFactory
import org.webrtc.EglBase
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpReceiver
import org.webrtc.RtpTransceiver
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.audio.JavaAudioDeviceModule
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlin.coroutines.suspendCoroutine

object Rtc {
    val egl: EglBase by lazy { EglBase.create() }
    val factory: PeerConnectionFactory by lazy {
        PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions.builder(Hub.ctx).createInitializationOptions())
        val audio = JavaAudioDeviceModule.builder(Hub.ctx)
            .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MOVIE).build())
            .createAudioDeviceModule()
        PeerConnectionFactory.builder().setAudioDeviceModule(audio)
            .setVideoEncoderFactory(DefaultVideoEncoderFactory(egl.eglBaseContext, true, true))
            .setVideoDecoderFactory(DefaultVideoDecoderFactory(egl.eglBaseContext))
            .createPeerConnectionFactory()
    }

    fun connection(observer: PeerConnection.Observer): PeerConnection {
        val c = PeerConnection.RTCConfiguration(listOf(PeerConnection.IceServer.builder("stun:stun.l.google.com:19302").createIceServer())).apply {
            sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
            bundlePolicy = PeerConnection.BundlePolicy.MAXBUNDLE
            continualGatheringPolicy = PeerConnection.ContinualGatheringPolicy.GATHER_CONTINUALLY
        }
        return factory.createPeerConnection(c, observer) ?: throw PhError("WebRTC tidak bisa dimulai")
    }

    fun iceOut(link: Link, s: String, c: IceCandidate) =
        link.event("rtc.ice", json("s" to s, "candidate" to json("candidate" to c.sdp, "sdpMid" to c.sdpMid, "sdpMLineIndex" to c.sdpMLineIndex)))

    fun iceIn(p: JSONObject): IceCandidate? = p.optJSONObject("candidate")?.let { IceCandidate(it.optString("sdpMid"), it.optInt("sdpMLineIndex"), it.optString("candidate")) }
}

open class RtcObserver : PeerConnection.Observer {
    override fun onSignalingChange(s: PeerConnection.SignalingState?) {}
    override fun onIceConnectionChange(s: PeerConnection.IceConnectionState?) {}
    override fun onIceConnectionReceivingChange(r: Boolean) {}
    override fun onIceGatheringChange(s: PeerConnection.IceGatheringState?) {}
    override fun onIceCandidate(c: IceCandidate) {}
    override fun onIceCandidatesRemoved(c: Array<out IceCandidate>?) {}
    override fun onAddStream(s: MediaStream?) {}
    override fun onRemoveStream(s: MediaStream?) {}
    override fun onDataChannel(c: DataChannel) {}
    override fun onRenegotiationNeeded() {}
    override fun onAddTrack(r: RtpReceiver?, s: Array<out MediaStream>?) {}
    override fun onTrack(t: RtpTransceiver) {}
}

private class Sdp(val ok: (SessionDescription?) -> Unit, val no: (String?) -> Unit) : SdpObserver {
    override fun onCreateSuccess(d: SessionDescription?) = ok(d)
    override fun onSetSuccess() = ok(null)
    override fun onCreateFailure(e: String?) = no(e)
    override fun onSetFailure(e: String?) = no(e)
}
private suspend fun sdp(f: (SdpObserver) -> Unit) = suspendCoroutine { k -> f(Sdp({ k.resume(it) }, { k.resumeWithException(PhError(it ?: "SDP ditolak")) })) }
suspend fun PeerConnection.offer() = sdp { createOffer(it, MediaConstraints()) }!!
suspend fun PeerConnection.answer() = sdp { createAnswer(it, MediaConstraints()) }!!
suspend fun PeerConnection.local(d: SessionDescription) { sdp { setLocalDescription(it, d) } }
suspend fun PeerConnection.remote(d: SessionDescription) { sdp { setRemoteDescription(it, d) } }
