# Merilis versi baru

1. Naikkan versi di `desktop/package.json` (`version`) dan `android/app/build.gradle.kts` (`versionCode` dan `versionName`), lalu tulis perubahannya di `CHANGELOG.md`.
2. Commit, lalu buat tag:

   ```bash
   git tag v0.2.0
   git push origin main v0.2.0
   ```

   Alur [Paket](../.github/workflows/paket.yml) membangun installer Windows, Linux, dan macOS untuk x64 dan ARM64, menjalankan dua stasiun dari setiap paket sampai saling tersambung, lalu menaruh hasilnya di draf rilis.
3. Bangun APK di PC yang memegang kunci tanda tangannya, lalu tambahkan ke draf:

   ```bash
   cd android && ./gradlew assembleRelease
   ```

   | Hasil di `app/build/outputs/apk/release/` | Nama di rilis |
   | --- | --- |
   | `app-arm64-v8a-release.apk` | `Penghubung-<versi>-android-arm64.apk` |
   | `app-armeabi-v7a-release.apk` | `Penghubung-<versi>-android-arm32.apk` |
   | `app-x86_64-release.apk` | `Penghubung-<versi>-android-x64.apk` |
   | `app-universal-release.apk` | `Penghubung-<versi>-android-universal.apk` |

4. Unggah `SHA256SUMS.txt` untuk semua berkas, isi catatan rilis, lalu terbitkan.

## Kunci tanda tangan Android

APK memakai kunci debug di `~/.android/debug.keystore`. Simpan salinannya: tanpa kunci yang sama, HP menolak pembaruan dan aplikasi harus dihapus dulu. Play Store membutuhkan keystore sendiri.
