# Antarmuka Humanoit dalam Bahasa Indonesia

Editor memakai bahasa Inggris secara default. Buka **Pengaturan → Umum → Editor** (Settings → General → Editor), pilih **Bahasa Indonesia** di **Language**, lalu klik **Save**. Antarmuka langsung berganti tanpa memuat ulang proyek, dan browser mengingat pilihan Anda. Klik **Cancel** untuk membatalkan perubahan.

## Menjalankan secara lokal

Gunakan Node.js 22.12 atau yang lebih baru. Siapkan dulu folder aset privat sesuai [petunjuk pratinjau browser](packages.md#browser-preview), lalu isi `HUMANOIT_PREVIEW_HOME` di file `.env.local` pada akar repositori dengan path absolut folder itu. Simpan aset privat di luar repositori. Setelah itu, jalankan perintah berikut dari akar repositori.

```sh
npm ci
npm run dev
```

Buka [editor lokal](http://localhost:5848/) dengan Chrome atau Edge versi desktop, lalu klik **New Project**. Saat pertama dipakai, browser mengunduh sekitar 83 MB data karakter. Pratinjau browser tidak memerlukan Companion. Alat lokal seperti simulasi kain memerlukan [penyiapan Companion](companion.md#optional-models-and-solvers) terpisah.

## Yang diterjemahkan

Terjemahan mencakup panel umum, petunjuk, pengaturan, dan opsi ekspor. Halaman otorisasi Companion, sebagian alat khusus, keterangan pihak ketiga, dan sebagian pesan galat masih berbahasa Inggris. Untuk lisensi, teks aslinya yang berlaku.

## Memperbaiki terjemahan

Frasa ada di [id.json](../src/app/i18n/id.json). Label yang disusun saat berjalan, misalnya label berisi angka, mengikuti aturan di [id.js](../src/app/i18n/id.js). Pertahankan pengenal program, pintasan, satuan, dan ekstensi file.

Jalankan `npm run test:public` untuk memeriksa frasa.
