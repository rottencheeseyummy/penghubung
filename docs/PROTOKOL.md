# Protokol Penghubung v1

Setiap desktop adalah **stasiun**: ia menjalankan server WebSocket di atas TLS. HP dan desktop lain adalah **klien**. Setelah tersambung, kedua sisi setara: siapa pun boleh meminta layar atau perintah dari sisi lain, sejauh izinnya mengizinkan.

| Port | Fungsi |
| --- | --- |
| TCP 47801 | WebSocket + TLS (perintah, signaling, file) |
| UDP 47800 | Penemuan perangkat di jaringan lokal |
| UDP acak | Media WebRTC (DTLS-SRTP) |

## Penemuan

Klien menyiarkan `{"penghubung":1,"q":"who"}` ke UDP 47800. Stasiun membalas langsung ke pengirim:

```json
{"penghubung":1,"id":"…","name":"PC-RUMAH","os":"windows","port":47801}
```

Isi balasan ini **tidak dipercaya**. Fungsinya hanya mengisi daftar; keaslian dibuktikan saat jabat tangan.

## Jabat tangan

Sertifikat stasiun dibuat sendiri (self-signed). `fp` = SHA-256 dari sertifikat DER, heksadesimal huruf kecil.

1. Stasiun → `{"t":"hello","v":1,"id","name","os","nonce"}`
2. Klien → salah satu dari:
   - `{"t":"pair","id","name","os","nonce","proof"}`
   - `{"t":"auth","id","name","os","nonce","proof"}`
3. Stasiun → `{"t":"ok","proof","secret"?,"macs","perms"}` atau `{"t":"err","code"}`

```
kunci  = pair: PBKDF2-HMAC-SHA256(kode, salt=nonceStasiun, 200000, 32 byte)
         auth: secret (32 byte, diterima saat pairing)
proof  = HMAC-SHA256(kunci, peran | fp | nonceStasiun | nonceKlien | idStasiun | idKlien)
```

`peran` = `client` atau `server`; pemisahnya karakter `|`. `fp` adalah sidik jari yang **benar-benar dilihat** oleh pihak itu, sehingga perantara dengan sertifikat lain menghasilkan bukti yang salah.

Kode pairing: 8 karakter dari `ABCDEFGHJKMNPQRSTVWXYZ23456789`, berlaku 5 menit, sekali pakai, dan hangus setelah 5 percobaan gagal. Sesudah pairing, klien mengunci `fp` dan menolak sertifikat lain.

QR: `penghubung://pair?h=<ip,ip>&p=47801&f=<fp>&c=<kode>&n=<nama>`

## Pesan

```
{"t":"req","i":1,"m":"apps.list","p":{}}
{"t":"res","i":1,"r":…}          {"t":"res","i":1,"e":"pesan"}
{"t":"ev","n":"rtc.offer","p":{}}
```

| Metode | Arah | Isi |
| --- | --- | --- |
| `screen.start` | penonton → sumber | `{s, display?, quality, audio}` |
| `screen.stop` | dua arah | `{s}` |
| `screen.displays` | → desktop | daftar monitor |
| `apps.list` / `apps.icon` / `apps.launch` | dua arah | aplikasi |
| `windows.list` / `windows.focus` / `windows.close` | → desktop | jendela |
| `prompt.send` | → desktop | `{app?, text, enter}` |
| `clip.set` | dua arah | `{text}` |
| `stats.get` | dua arah | CPU, RAM, baterai; dari desktop juga `standby`, `locked`, dan di Windows `wake` (siap dibangunkan) |
| `power` | → desktop | `standby.on`, `standby.off`, `lock`, `sleep` |
| `media` | → desktop | `play`, `next`, `prev`, `up`, `down`, `mute` |
| `file.begin` / `file.end` | dua arah | `{id, name, size}` |

Event signaling: `rtc.offer`, `rtc.answer`, `rtc.ice`, masing-masing membawa `s` (id sesi). **Sumber layar** selalu yang membuat offer dan data channel `input`.

Event `asleep` dikirim desktop tepat sebelum masuk Sleep, lalu sambungan ditutup. Untuk membangunkannya, perangkat lain mengirim paket Wake-on-LAN (UDP 7 dan 9) ke alamat siaran dan ke alamat terakhir komputer, diulang tiap 1,5 detik sampai sambungan baru berhasil atau 90 detik berlalu.

Isi file dikirim sebagai frame biner: 16 byte id transfer, lalu potongan data maksimal 64 KiB.

## Input (data channel, JSON)

Koordinat dinormalisasi 0..1 terhadap layar sumber.

| Pesan | Arti |
| --- | --- |
| `{"k":"m","x","y"}` | gerak pointer absolut |
| `{"k":"r","x","y"}` | gerak relatif, piksel |
| `{"k":"b","b":0,"d":1}` | tombol mouse (0 kiri, 1 tengah, 2 kanan) |
| `{"k":"w","x","y"}` | roda, satuan 120 per langkah |
| `{"k":"k","c":"KeyA","d":1}` | tombol, memakai `KeyboardEvent.code` |
| `{"k":"t","s":"teks"}` | ketik teks Unicode |
| `{"k":"g","a":"back"}` | aksi Android: `back`, `home`, `recents`, `notifications`, `lock` |
