<div align="center">

<img src="docs/gambar/ikon.png" width="96" alt="">

# Penghubung

**Satu stasiun untuk Windows, Linux, macOS, dan Android.**<br>
HP mengontrol komputer, komputer mengontrol HP, dan komputer saling mengontrol. Langsung antarperangkat, tanpa akun dan tanpa server perantara.

[![Rilis](https://img.shields.io/github/v/release/rottencheeseyummy/penghubung?label=rilis&color=ffc61a)](https://github.com/rottencheeseyummy/penghubung/releases/latest)
[![Uji](https://github.com/rottencheeseyummy/penghubung/actions/workflows/uji.yml/badge.svg)](https://github.com/rottencheeseyummy/penghubung/actions/workflows/uji.yml)
[![Lisensi MIT](https://img.shields.io/badge/lisensi-MIT-17191c)](LICENSE)

**[Unduh untuk perangkatmu](https://github.com/rottencheeseyummy/penghubung/releases/latest)**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/gambar/desktop-gelap.png">
  <img src="docs/gambar/desktop-terang.png" width="640" alt="Penghubung di komputer: perangkat yang tersambung, tombol Buka layar, dan kotak prompt">
</picture>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/gambar/hp-gelap.png">
  <img src="docs/gambar/hp-terang.png" width="200" alt="Penghubung di HP: tombol Buka layar, prompt ke aplikasi AI, dan kirim file">
</picture>

</div>

## Yang bisa dilakukan

- **Layar dua arah.** Lihat dan kontrol Windows dari HP, atau HP dari komputer. Ada mode sentuh dan mode trackpad.
- **Prompt dari HP.** Tulis di HP, lalu kirim ke Claude, ChatGPT, Gemini, atau aplikasi AI lain yang terpasang di komputer.
- **Siaga.** Layar komputer mati seperti tidur, tetapi komputernya tetap bisa dipakai dari jauh.
- **Aplikasi dan jendela.** Buka aplikasi dan ganti jendela tanpa menyentuh komputer.
- **File dan clipboard.** Kirim ke dua arah.
- **Izin per perangkat.** Melihat, mengontrol, file, dan clipboard diatur terpisah.

## Pasang

Ambil berkasnya di [halaman rilis](https://github.com/rottencheeseyummy/penghubung/releases/latest).

| Perangkat | Berkas |
| --- | --- |
| Windows 10/11, Intel atau AMD | `win-x64.exe`, atau `win-x64-portable.exe` tanpa instalasi |
| Windows 11 ARM | `win-arm64.exe`, atau `win-arm64-portable.exe` |
| Mac Apple Silicon (M1 ke atas) | `mac-arm64.dmg` |
| Mac Intel | `mac-x64.dmg` |
| Ubuntu, Debian, Mint | `linux-amd64.deb` (ARM: `linux-arm64.deb`) |
| Fedora, openSUSE | `linux-x86_64.rpm` (ARM: `linux-aarch64.rpm`) |
| Linux lain | `linux-x64.tar.gz` (ARM: `linux-arm64.tar.gz`) |
| HP Android 8 ke atas | `android-arm64.apk` |
| HP Android lama 32-bit | `android-arm32.apk` |
| Ragu HP-nya yang mana | `android-universal.apk` |

Aplikasi ini belum memakai sertifikat berbayar, jadi sistem akan bertanya saat pertama kali dibuka:

- **Windows:** pilih **More info**, lalu **Run anyway**.
- **macOS:** buka sekali sampai ditolak, lalu **System Settings → Privacy & Security → Open Anyway**. Setelah itu izinkan **Screen Recording** dan **Accessibility**.
- **Android:** izinkan pemasangan dari browser atau pengelola file yang kamu pakai.

<details>
<summary>Linux dari tar.gz</summary>

```bash
tar xzf Penghubung-*-linux-x64.tar.gz
cd Penghubung-*-linux-x64
./penghubung-desktop
```

Bila `libnss3.so` atau `libasound.so.2` tidak ditemukan, di Ubuntu pasang dengan `sudo apt install libnss3 libasound2t64`. Bila muncul pesan tentang *SUID sandbox* (Ubuntu 23.10 ke atas), jalankan sekali di folder itu: `sudo chown root chrome-sandbox && sudo chmod 4755 chrome-sandbox`.

</details>

## Hubungkan HP

1. Buka Penghubung di komputer. Saat Windows Firewall bertanya, izinkan untuk jaringan **Private**.
2. Pilih **Tambah perangkat**. Kode QR muncul.
3. Di HP, pilih **Tambah komputer**, lalu **Pindai kode QR**.

Sesudah itu keduanya tersambung sendiri setiap kali berada di jaringan yang sama. Untuk memakai di luar rumah, pasang [Tailscale](https://tailscale.com) di kedua perangkat sebelum memindai; alamat Tailscale ikut masuk ke kode QR.

### Supaya komputer bisa mengontrol HP

Di HP, buka **HP ini**, lalu:

- **Buka Aksesibilitas**, pilih Penghubung, nyalakan. Bila tombolnya terkunci, buka **Info aplikasi**, menu titik tiga, **Izinkan setelan terbatas**, lalu ulangi.
- **Siapkan layar HP** untuk menyetujui sekali di awal. Android menghentikannya saat HP dikunci atau dinyalakan ulang, dan itu tidak bisa dilewati aplikasi mana pun.

## Mengontrol Windows dari HP

| Gerakan | Mode sentuh | Mode trackpad |
| --- | --- | --- |
| Ketuk | Klik di titik itu | Klik di posisi kursor |
| Geser satu jari | Gulir | Gerakkan kursor |
| Tahan | Klik kanan | Klik kanan |
| Tahan lalu geser | Seret | Seret (atau ketuk dua kali lalu geser) |
| Dua jari | Gulir, cubit untuk perbesar | Gulir, ketuk untuk klik kanan |

**Prompt** membuka aplikasi AI di komputer (Claude, ChatGPT, Gemini, dan lainnya), menempelkan teks, lalu menekan Enter. Teks hanya dikirim bila aplikasi itu benar-benar berada di depan.

## Sleep dan Siaga

### Bangun dari Sleep sungguhan

Saat Sleep, prosesor berhenti, jadi tidak ada aplikasi yang bisa berjalan. HP membuka komputer yang tidur dengan membangunkannya dulu: ketuk **Bangunkan dan buka layar**, HP mengirim sinyal bangun, menunggu komputer tersambung, lalu membuka layarnya.

Siapkan sekali di Windows, di bagian **Bangun dari Sleep**. Windows meminta izin administrator untuk tiap pilihan.

- **Bisa dibangunkan dari perangkat lain** mengizinkan kartu jaringan membangunkan PC, hanya oleh sinyal bangun. Selama dicolok, PC juga tidak pindah ke hibernasi. Dikembalikan saat dimatikan.
- **Tanpa PIN setelah bangun** membuat Windows langsung ke desktop. Tanpa ini PC bangun ke layar kunci, yang tidak bisa dibuka dari HP. Akibatnya, siapa pun yang membangunkan PC juga langsung masuk.

Syaratnya:

- Penghubung sedang berjalan saat PC ditidurkan, dan HP berada di jaringan yang sama. Sinyal bangun tidak lewat Tailscale atau internet.
- Kartu jaringan dan BIOS mendukung Wake-on-LAN. Lewat kabel paling andal; lewat Wi-Fi tergantung laptop dan router.
- PC tidur, bukan mati, dimulai ulang, atau hibernasi. Saat memakai baterai, Windows tetap bisa pindah ke hibernasi.

Di Linux dan macOS, izin bangun lewat jaringan diatur dari sistemnya sendiri.

### Siaga

Siaga cocok bila jaringanmu tidak meneruskan sinyal bangun, atau ada pekerjaan yang harus tetap berjalan:

- Semua monitor tertutup hitam dan lampu layar laptop diredupkan ke nol, seperti tidur.
- Komputer tetap bekerja penuh. Dari HP kamu tetap melihat desktop dan bisa mengontrolnya.
- Mulai dari HP, dari tray, atau `Ctrl+Alt+S`. Tekan lagi untuk mengakhiri.

Pengaturan yang mendukungnya:

- **Jangan tidur sendiri** (aktif sejak awal) mencegah Windows tertidur karena lama tidak disentuh.
- **Tetap menyala saat layar laptop ditutup** (mati sejak awal) mengubah aksi tutup layar di Windows, dan mengembalikannya saat dimatikan.

Siaga bukan kunci layar: orang di depan komputer masih bisa memakai keyboard dan mouse.

## Batasan yang perlu diketahui

- **Layar kunci dan jendela UAC Windows** tidak terlihat dan tidak bisa dikontrol. Windows melindunginya dari aplikasi biasa. Pakai Siaga, bukan Kunci, bila ingin terus mengontrol dari jauh.
- **Aplikasi yang berjalan sebagai Administrator** mengabaikan input dari Penghubung, kecuali Penghubung juga dijalankan sebagai Administrator.
- **Linux dengan sesi Wayland** bisa menampilkan layar lewat portal, tetapi kontrolnya membutuhkan sesi X11.
- **macOS** meminta izin Screen Recording dan Accessibility.
- Suara komputer diteruskan ke perangkat lain dari Windows saja. Suara HP belum diteruskan.
- Android ke Android belum didukung.
- Aplikasi Android yang memblokir tangkapan layar, seperti perbankan, tampil hitam.

## Keamanan

- Semua perintah berjalan di atas TLS, dan video di atas DTLS-SRTP. Tidak ada akun, dan isi layar maupun perintah tidak lewat server siapa pun. Server STUN publik Google hanya ditanyai alamat jaringan saat layar dibuka.
- Kode pairing berlaku 5 menit, sekali pakai, dan hangus setelah 5 percobaan gagal.
- Sesudah pairing, sertifikat komputer dikunci. Komputer palsu di alamat yang sama ditolak.
- Izin tiap perangkat (melihat, mengontrol, file, clipboard) bisa dimatikan kapan saja dan langsung berlaku.
- Komputer memberi tahu saat ada yang mulai melihat layarnya, kecuali sedang Siaga.
- Perangkat yang dipasangkan dengan izin mengontrol sama kuatnya dengan orang yang duduk di depan komputer. Pasangkan hanya perangkat milikmu.

Rincian protokol ada di [docs/PROTOKOL.md](docs/PROTOKOL.md).

## Pengembangan

```
desktop/   Electron + TypeScript + React   (Windows, Linux, macOS)
android/   Kotlin + Jetpack Compose + WebRTC
docs/      protokol bersama dan cara merilis
```

```bash
cd desktop
npm install && npx install-electron
npm start                # jalankan
npm test                 # pairing, keamanan, dan logika
npx electron-builder     # paket untuk sistem yang sedang dipakai
npm run test:paket       # dua stasiun dari paket itu saling tersambung

cd ../android
./gradlew assembleRelease
```

`node test/e2e.mjs` menguji lebih jauh di Windows, tetapi menggerakkan mouse selama uji. Di Windows, `npm run pack:linux` membuat paket Linux.

Cara menerbitkan versi baru ada di [docs/RILIS.md](docs/RILIS.md). Perubahan tiap versi ada di [CHANGELOG.md](CHANGELOG.md).

## Lisensi

[MIT](LICENSE)
