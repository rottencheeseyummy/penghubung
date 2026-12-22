# Penghubung

Satu stasiun untuk Windows, Linux, macOS, dan Android. HP bisa melihat dan mengontrol komputer, komputer bisa melihat dan mengontrol HP, dan komputer bisa saling terhubung.

## Pasang

Berkas siap pakai ada di folder `rilis/`.

| Perangkat | Berkas |
| --- | --- |
| Windows 10/11 | `Penghubung-0.1.0-win-x64.exe` |
| HP Android 8 ke atas | `Penghubung-0.1.0-android-arm64.apk` (HP lama 32-bit: `-arm32`) |
| Linux x64 | `Penghubung-0.1.0-linux-x64.tar.gz` |
| macOS | Bangun di Mac: `cd desktop && npm install && npm run pack:mac` |

Installer Windows belum ditandatangani, jadi SmartScreen akan bertanya. Pilih **More info**, lalu **Run anyway**.

Di Linux:

```bash
tar xzf Penghubung-0.1.0-linux-x64.tar.gz
cd Penghubung-0.1.0-linux-x64
./penghubung-desktop
```

Bila `libnss3.so` atau `libasound.so.2` tidak ditemukan, di Ubuntu pasang dengan `sudo apt install libnss3 libasound2t64`. Bila muncul pesan tentang *SUID sandbox* (Ubuntu 23.10 ke atas), jalankan sekali di folder itu: `sudo chown root chrome-sandbox && sudo chmod 4755 chrome-sandbox`.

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

Saat Windows masuk **Sleep sungguhan**, prosesor berhenti. Tidak ada aplikasi yang bisa berjalan, termasuk ini. Karena itu ada **Siaga**:

- Semua monitor tertutup hitam dan lampu layar laptop diredupkan ke nol, seperti tidur.
- Komputer tetap bekerja penuh. Dari HP kamu tetap melihat desktop dan bisa mengontrolnya.
- Mulai dari HP, dari tray, atau `Ctrl+Alt+S`. Tekan lagi untuk mengakhiri.

Pengaturan yang mendukungnya:

- **Jangan tidur sendiri** (aktif sejak awal) mencegah Windows tertidur karena lama tidak disentuh.
- **Tetap menyala saat layar laptop ditutup** (mati sejak awal) mengubah aksi tutup layar di Windows, dan mengembalikannya saat dimatikan.

Siaga bukan kunci layar: orang di depan komputer masih bisa memakai keyboard dan mouse. Bila komputer terlanjur Sleep, tombol **Bangunkan** mengirim Wake-on-LAN. Umumnya ini hanya berhasil lewat kabel LAN dengan fitur WoL aktif di BIOS.

## Batasan yang perlu diketahui

- **Layar kunci dan jendela UAC Windows** tidak terlihat dan tidak bisa dikontrol. Windows melindunginya dari aplikasi biasa. Pakai Siaga, bukan Kunci, bila ingin terus mengontrol dari jauh.
- **Aplikasi yang berjalan sebagai Administrator** mengabaikan input dari Penghubung, kecuali Penghubung juga dijalankan sebagai Administrator.
- **Linux dengan sesi Wayland** bisa menampilkan layar lewat portal, tetapi kontrolnya membutuhkan sesi X11.
- **macOS** meminta izin Screen Recording dan Accessibility.
- Suara komputer diteruskan ke perangkat lain dari Windows saja. Suara HP belum diteruskan.
- Android ke Android belum didukung.
- Aplikasi Android yang memblokir tangkapan layar, seperti perbankan, tampil hitam.

## Keamanan

- Semua perintah berjalan di atas TLS, dan video di atas DTLS-SRTP. Tidak ada server perantara dan tidak ada akun.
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
docs/      Protokol bersama
```

```powershell
cd desktop; npm install; npx install-electron
npm start              # jalankan
npm test               # uji pairing, keamanan, dan logika
node test/e2e.mjs      # dua stasiun nyata; menggerakkan mouse selama uji
npm run pack:win       # installer Windows
npm run pack:linux     # paket Linux, bisa dari Windows

cd ../android; ./gradlew assembleRelease
```

APK ditandatangani dengan kunci debug PC ini. Itu cukup untuk dipasang langsung, tetapi Play Store membutuhkan keystore sendiri.
