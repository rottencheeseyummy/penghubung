package id.penghubung.app

import id.penghubung.app.Protocol.hex
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.channels.trySendBlocking
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString
import org.json.JSONArray
import org.json.JSONObject
import java.security.SecureRandom
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLContext
import javax.net.ssl.X509TrustManager

class PhError(message: String) : Exception(message)

fun json(vararg p: Pair<String, Any?>) = JSONObject().apply { p.forEach { (k, v) -> put(k, v ?: JSONObject.NULL) } }

/** Saluran mentah ke stasiun: pesan diantar berurutan, dan pembaca lambat menahan pengirim. */
class Wire private constructor(private val pin: String?) : WebSocketListener() {
    val inbox = Channel<Any>(64)
    private val opened = CompletableDeferred<Unit>()
    lateinit var ws: WebSocket
    var fp = ""

    // Sertifikat stasiun dibuat sendiri, jadi CA tidak berlaku. Keasliannya dari sidik jari yang dikunci,
    // atau saat pairing dengan kode, dari sidik jari yang ikut dihitung dalam bukti HMAC.
    private val trust = object : X509TrustManager {
        override fun checkClientTrusted(c: Array<X509Certificate>, a: String) = throw CertificateException()
        override fun checkServerTrusted(c: Array<X509Certificate>, a: String) {
            fp = Protocol.fingerprint(c[0].encoded)
            if (pin != null && pin != fp) throw CertificateException("Sertifikat perangkat berubah")
        }
        override fun getAcceptedIssuers() = emptyArray<X509Certificate>()
    }

    override fun onOpen(webSocket: WebSocket, response: Response) { opened.complete(Unit) }
    override fun onMessage(webSocket: WebSocket, text: String) { inbox.trySendBlocking(text) }
    override fun onMessage(webSocket: WebSocket, bytes: ByteString) { inbox.trySendBlocking(bytes) }
    override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(1000, null); end(null) }
    override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = end(null)
    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = end(t)
    private fun end(t: Throwable?) {
        opened.completeExceptionally(t ?: PhError("Sambungan ditutup"))
        inbox.close()
    }

    suspend fun next(): JSONObject = withTimeout(10_000) {
        JSONObject(inbox.receiveCatching().getOrNull() as? String ?: throw PhError("Sambungan ditutup"))
    }

    companion object {
        private val base = OkHttpClient.Builder().connectTimeout(5, TimeUnit.SECONDS).readTimeout(0, TimeUnit.SECONDS).pingInterval(15, TimeUnit.SECONDS).build()

        suspend fun open(host: String, port: Int, pin: String?): Wire {
            val w = Wire(pin)
            val tls = SSLContext.getInstance("TLS").apply { init(null, arrayOf(w.trust), SecureRandom()) }
            val client = base.newBuilder().sslSocketFactory(tls.socketFactory, w.trust).hostnameVerifier { _, _ -> true }.build()
            w.ws = client.newWebSocket(Request.Builder().url("wss://$host:$port/").build(), w)
            try {
                withTimeout(7_000) { w.opened.await() }
            } catch (e: Throwable) {
                w.ws.cancel()
                throw e
            }
            return w
        }
    }
}

/** Sambungan yang sudah terbukti asli. Kedua sisi setara. */
class Link(
    private val wire: Wire,
    val peer: Peer,
    val address: String,
    private val scope: CoroutineScope,
    private val dispatch: suspend (Link, String, JSONObject) -> Any?,
) {
    private var seq = 0
    private val pending = HashMap<Int, CompletableDeferred<Any?>>()
    var onEvent: (String, JSONObject) -> Unit = { _, _ -> }
    var onBinary: suspend (ByteArray) -> Unit = {}

    /** Berjalan sampai sambungan putus. */
    suspend fun run() {
        try {
            for (m in wire.inbox) when (m) {
                is ByteString -> onBinary(m.toByteArray())
                is String -> onText(JSONObject(m))
            }
        } finally {
            pending.values.forEach { it.completeExceptionally(PhError("Perangkat terputus")) }
            pending.clear()
            wire.ws.cancel()
        }
    }

    private fun onText(m: JSONObject) {
        when (m.optString("t")) {
            "req" -> scope.launch {
                val out = json("t" to "res", "i" to m.get("i"))
                try {
                    val r = dispatch(this@Link, m.getString("m"), m.optJSONObject("p") ?: JSONObject())
                    out.put("r", if (r == null || r == Unit) JSONObject.NULL else r)
                } catch (e: Exception) {
                    out.put("e", e.message ?: "Gagal")
                }
                wire.ws.send(out.toString())
            }
            "res" -> pending.remove(m.getInt("i"))?.let { d ->
                if (m.has("e")) d.completeExceptionally(PhError(m.getString("e"))) else d.complete(m.opt("r").takeIf { it != JSONObject.NULL })
            }
            "ev" -> onEvent(m.getString("n"), m.optJSONObject("p") ?: JSONObject())
        }
    }

    suspend fun request(method: String, params: JSONObject = JSONObject(), timeoutMs: Long = 20_000): Any? {
        val i = ++seq
        val d = CompletableDeferred<Any?>()
        pending[i] = d
        if (!wire.ws.send(json("t" to "req", "i" to i, "m" to method, "p" to params).toString())) throw PhError("Perangkat terputus")
        return try {
            withTimeout(timeoutMs) { d.await() }
        } catch (_: kotlinx.coroutines.TimeoutCancellationException) {
            throw PhError("Perangkat tidak menjawab")
        } finally {
            pending.remove(i)
        }
    }

    suspend fun list(method: String): List<JSONObject> =
        (request(method, timeoutMs = 60_000) as? JSONArray)?.let { a -> List(a.length()) { a.getJSONObject(it) } } ?: emptyList()

    fun event(name: String, params: JSONObject) { wire.ws.send(json("t" to "ev", "n" to name, "p" to params).toString()) }

    suspend fun binary(data: ByteArray) = withContext(Dispatchers.IO) {
        while (wire.ws.queueSize() > 4L * 1024 * 1024) delay(5)
        if (!wire.ws.send(data.toByteString())) throw PhError("Perangkat terputus")
    }

    fun close() = wire.ws.cancel()

    companion object {
        private val errors = mapOf(
            "code" to "Kode salah atau sudah kedaluwarsa",
            "unknown" to "HP ini belum dipasangkan. Pasangkan ulang.",
            "auth" to "Bukti identitas tidak cocok",
        )

        class Greeting(val wire: Wire, val hello: JSONObject, val reply: JSONObject)

        suspend fun greet(host: String, port: Int, pin: String?, kind: String, me: Pair<String, String>, keyOf: suspend (String) -> ByteArray): Greeting {
            val w = Wire.open(host, port, pin)
            try {
                val hello = w.next()
                if (hello.optString("t") != "hello" || hello.optInt("v") != Protocol.VERSION) throw PhError("Versi Penghubung berbeda")
                val t = Protocol.Transcript(w.fp, hello.getString("nonce"), Protocol.nonce(), hello.getString("id"), me.first)
                val key = keyOf(t.serverNonce)
                w.ws.send(json("t" to kind, "id" to me.first, "name" to me.second, "os" to "android", "macs" to JSONArray(), "nonce" to t.clientNonce, "proof" to Protocol.proof(key, "client", t)).toString())
                val r = w.next()
                if (r.optString("t") != "ok") throw PhError(errors[r.optString("code")] ?: "Ditolak oleh komputer")
                if (!Protocol.same(r.optString("proof"), Protocol.proof(key, "server", t))) throw PhError("Komputer gagal membuktikan identitasnya")
                return Greeting(w, hello, r)
            } catch (e: Throwable) {
                w.ws.cancel()
                throw e
            }
        }
    }
}
