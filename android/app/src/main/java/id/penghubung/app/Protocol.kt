package id.penghubung.app

import java.net.URLDecoder
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Mac
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec

/** Sama persis dengan desktop/src/shared/protocol.ts. Rinciannya di docs/PROTOKOL.md. */
object Protocol {
    const val VERSION = 1
    const val PORT = 47801
    const val DISCOVERY_PORT = 47800
    const val CHUNK = 64 * 1024

    data class Transcript(val fp: String, val serverNonce: String, val clientNonce: String, val serverId: String, val clientId: String)
    data class PairUri(val hosts: List<String>, val port: Int, val fp: String, val code: String, val name: String)

    fun ByteArray.hex() = joinToString("") { "%02x".format(it) }
    fun String.unhex() = ByteArray(length / 2) { substring(it * 2, it * 2 + 2).toInt(16).toByte() }

    fun nonce(bytes: Int = 24) = ByteArray(bytes).also { SecureRandom().nextBytes(it) }.hex()
    fun fingerprint(der: ByteArray) = MessageDigest.getInstance("SHA-256").digest(der).hex()

    fun proof(key: ByteArray, role: String, t: Transcript): String {
        val mac = Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(key, "HmacSHA256")) }
        return mac.doFinal(listOf(role, t.fp, t.serverNonce, t.clientNonce, t.serverId, t.clientId).joinToString("|").toByteArray()).hex()
    }

    fun same(a: String, b: String) = MessageDigest.isEqual(a.toByteArray(), b.toByteArray())

    fun normalizeCode(code: String) = code.uppercase().filter { it in 'A'..'Z' || it in '0'..'9' }

    fun pairingKey(code: String, serverNonce: String): ByteArray =
        SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
            .generateSecret(PBEKeySpec(normalizeCode(code).toCharArray(), serverNonce.toByteArray(), 200_000, 256)).encoded

    fun parsePairUri(raw: String): PairUri? {
        val query = raw.trim().removePrefix("penghubung://pair?").takeIf { it != raw.trim() } ?: return null
        val q = query.split('&').mapNotNull { p ->
            p.split('=', limit = 2).takeIf { it.size == 2 }?.let { it[0] to runCatching { URLDecoder.decode(it[1], "UTF-8") }.getOrDefault("") }
        }.toMap()
        val fp = q["f"].orEmpty()
        val hosts = q["h"].orEmpty().split(',').filter { it.isNotBlank() }
        val port = q["p"]?.toIntOrNull() ?: PORT
        if (!fp.matches(Regex("[0-9a-f]{64}")) || hosts.isEmpty() || port !in 1..65535) return null
        return PairUri(hosts, port, fp, normalizeCode(q["c"].orEmpty()), q["n"].orEmpty())
    }
}
