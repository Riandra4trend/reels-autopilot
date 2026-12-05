# Reels Autopilot — Claude + Remotion → Instagram Reels · YouTube Shorts · TikTok

Generator video Reels gaya **"bikin dari nol"** (seperti @kalbotau): penonton diajak membangun sesuatu yang
familiar selangkah demi selangkah — tiap langkah muncul masalah, lalu dipasang solusi aslinya — sampai paham kenapa
setiap bagiannya ada. Semuanya jalan di komputer kamu dengan **subscription Claude** (Claude Code atau omp, tanpa
API key).

- **Hook di depan, ajakan follow di belakang.** Pembuka selalu berpola *"Kalau kamu …, kamu udah punya …"*,
  penutup *"Selamat, kamu udah bikin …"* lalu kalimat follow dari config, mis. *"Ingin tahu informasi menarik
  lainnya? Ayo follow @akunkamu!"* bersama kartu follow. Benda yang jauh dari keseharian (rig minyak, es di gurun)
  dibuka dari situasi sehari-hari yang bikin kamu butuh benda itu (*"Kalau kamu isi bensin ke motor, …"* → *"Tapi
  bensinnya habis, dan minyaknya ada jauh di tengah laut"*), lalu alurnya mengikuti urutan pembuatan asli dari
  langkah paling awal tanpa lompatan. Yang disebut di pembuka adalah apa adanya versi paling sederhana (*"kamu udah
  punya jalur roda"*, bukan *"rel kereta"*; *"sumber air sendiri"*, bukan *"PDAM"*); nama benda aslinya baru muncul
  saat benda itu benar-benar jadi, di babak akhir atau penutup.
- **Claude** riset fakta (web search), menulis naskah babak demi babak (*Tapi… → Jadi kamu… → Ini namanya…*),
  header tiap babak, kata kunci caption, efek suara, arahan visual, caption & hashtag.
- **Ide dari video referensi**: tempel link Reel Instagram (bahasa Inggris, Indonesia, atau lainnya). Videonya
  ditonton Gemini (transkrip, terjemahan, isi gambar, teks di layar) atau ditranskripsi Whisper lokal, lalu Claude
  menulis versi kita sendiri dalam format "bikin dari nol" berbahasa Indonesia — bukan menjiplak, dan faktanya dicek
  ulang.
- **Animasi 3D custom (engine `agent`)**: Claude Code menulis animasi Remotion khusus untuk tiap video — satu
  diorama low-poly yang terus di-upgrade, dengan **maskot** yang mengerjakan setiap aksi dan bereaksi pada setiap
  masalah, kamera yang terus bergerak, label, chip status, burst komik, dan panah. Claude me-review hasilnya sendiri
  lewat still frame.
- **Engine `template`** (cadangan / mode cepat): header babak + caption + ilustrasi emoji beranotasi.
- **3 tahap: Naskah → Suara → Video.** Naskah diedit dulu. Di tahap **Suara** kamu memilih narator dan cara
  bicaranya (arahan gaya, tekanan kata kunci, tempo/nada), membandingkan cuplikan beberapa gaya, lalu merekam
  beberapa **take** narasi dan memilih satu. Tiap take dibacakan sekali jalan (intonasi menyambung), lalu dipotong
  per babak; tahap **Video** memakai take itu apa adanya. Suara bisa **Edge** (gratis, tanpa key), **Gemini TTS**,
  atau **ElevenLabs**.
- **Slogan penutup tetap**: ajakan follow direkam sekali, dikunci, lalu rekaman yang sama persis dipasang di akhir
  setiap video (jeda dan kenyaringannya juga sama), jadi penutup semua video terdengar identik.
- **Audio jadi**: musik latar otomatis di bawah narasi, efek suara menempel pada aksi (krek, byur, ding), dan
  kenyaringan dinormalkan ke −14 LUFS (standar Reels).
- **Posting ke 3 platform, gratis, lewat API resmi**: Instagram Reels (Graph API), YouTube Shorts (YouTube Data
  API), dan TikTok (Content Posting API, masuk sebagai draft di inbox TikTok). Bisa terjadwal otomatis lewat Windows
  Task Scheduler.
- **Dashboard web** (`npm run ui`): bikin video, tonton hasilnya, edit caption & judul, posting per platform, pantau
  proses secara live, hubungkan akun, dan atur pengaturan dari browser.
- **Mode brand**: ketik brief brand (merek pipa, kamera, dll.) → videonya tetap "bikin dari nol" di dunia produk
  itu, dan produk brand jadi solusi salah satu babak, lengkap dengan disclosure.

```mermaid
flowchart LR
  A[Ide diketik / antrian / brainstorm] --> B[Claude: riset + naskah JSON]
  B --> C[Tahap Suara: take narasi + slogan tetap<br/>+ timing kata]
  C --> D{engine}
  D -- agent --> E[Claude Code menulis Visual.tsx<br/>cek tipe + review still]
  E -- gagal --> F
  D -- template --> F[scene template]
  E --> G[Remotion render + normalisasi audio]
  F --> G
  G --> H{Lolos cek?<br/>fakta, durasi, suara}
  H -- ya --> I[Posting: Instagram Reels · YouTube Shorts · draft TikTok]
  H -- tidak --> J[Status perlu review]
```

## 1. Persyaratan

| Kebutuhan | Keterangan |
| --- | --- |
| Windows 10/11 + Node.js ≥ 20 | `node -v` |
| Claude Code **atau** omp, sudah login subscription Claude | Claude Code dicari otomatis di PATH, `~/.local/bin`, atau ekstensi VS Code/Cursor; kalau tidak ada dipakai `omp`. Engine `agent` paling aman dengan Claude Code (izin tulis dibatasi ke folder video). |
| Internet | Claude, TTS, Google Fonts, API Instagram/YouTube/TikTok |
| GPU/WebGL | Render 3D memakai WebGL via ANGLE, sudah teruji di Windows |
| Akun tujuan posting (pilih yang mau dipakai) | Instagram **Professional** (Creator/Business) yang terhubung ke **Facebook Page**; channel **YouTube**; akun **TikTok**. Semua cara menghubungkannya gratis — lihat bagian 8 |

## 2. Instalasi

```powershell
cd C:\Users\riand\Project\AI\reels-autopilot
npm install
copy .env.example .env
```

Edit `reels.config.json`, minimal `account.handle` (username IG kamu). Kalau handle-nya susah dibaca mesin
(mis. `@fkt.kcl`), isi juga `account.handleSpoken` dengan cara mengucapkannya.

> Render pertama mengunduh Chrome Headless Shell (~100 MB) otomatis. Skill resmi Remotion untuk Claude Code
> sudah terpasang di `.claude/skills/remotion-best-practices` (dipakai engine agent).

## 3. Pemakaian cepat

```powershell
npm run ui      # dashboard web di http://localhost:4400 (dibuka otomatis di browser)
npm start       # atau menu interaktif di terminal
```

Di dashboard, bikin video jalan tiga tahap (penunjuk tahap ada di atas halaman naskah):

1. **Naskah** — **Buat video → Tulis naskah**: ketik bendanya (boleh ditambah poin yang wajib masuk), tempel link
   Reel Instagram sebagai **video referensi**, atau pilih brand, lalu Claude menulis naskahnya. Baca dan edit di
   halaman **Naskah** (judul, caption, hashtag, narasi tiap babak, kata kunci, efek suara, urutan babak), atau minta
   Claude merevisinya lewat kartu **Tuning naskah** (lihat [Tuning naskah](#tuning-naskah-revisi-dengan-ai)), lalu
   **Lanjut ke Suara**.
2. **Suara** — pilih suara dan cara bicaranya, dengarkan **cuplikan gaya bicara** (pembuka + babak pertama dengan
   beberapa gaya Gemini sekaligus), kunci **slogan penutup**, lalu **Rekam take** (±1–2 menit). Bandingkan take-nya
   (klik nama babak untuk lompat ke babak itu) dan **Pakai take ini** untuk yang terbaik.
3. **Video** — pilih gaya visual *Animasi 3D custom* (±25–70 menit) atau *Template cepat* (±5–15 menit) dan opsi
   langsung posting → **Buat video**. Setelah jadi, naskahnya hilang dari daftar dan kamu langsung dibawa ke videonya
   untuk dicek dan diposting.

Menu terminal (`npm start`), `npm run make -- "<ide>"`, dan autopilot tetap membuat video sekali jalan: narasinya
direkam saat itu dengan suara default (memakai slogan terkunci suara itu kalau ada).

Versi perintah langsung:

```powershell
npm run script -- "bikin kamar mandi dari nol, wajib bahas pipa S dan siapa penemunya"   # tahap 1: naskah saja
npm run revise -- 20261126-101500-bikin-kamar-mandi-dari-nol "pembukanya mulai dari kamu kebelet di kemah"  # tuning naskah
npm run script -- --url https://www.instagram.com/reel/ABC123xyz/ "fokus ke cara kerjanya"  # tahap 1 dari video referensi
npm run take -- 20261126-101500-bikin-kamar-mandi-dari-nol                              # tahap 2: rekam take narasi
npm run take -- 20261126-101500-bikin-kamar-mandi-dari-nol --use 2                      # tahap 2: pakai take 2
npm run make -- --draft 20261126-101500-bikin-kamar-mandi-dari-nol                      # tahap 3: naskah + take → video
npm run make -- "bikin kamar mandi dari nol, wajib bahas pipa S dan siapa penemunya"     # sekali jalan: ide → video
npm run make -- "jembatan" --engine template --upload --to youtube,tiktok
npm run make -- "sumur" --ref 20261115-003536-bikin-sumur-dari-nol
npm run voice                    # audisi suara narator
npm run slogan                   # rekam kandidat slogan penutup, lalu kunci satu (--lock <id>)
npm run list                     # riwayat + id video + status posting (IG/YT/TT: ✓ tayang, … draft TikTok, ✗ gagal)
npm run preview -- <id>          # buka di Remotion Studio (bisa scrub frame per frame)
npm run upload -- <id>           # posting ke semua akun terhubung (publish.platforms)
npm run upload -- <id> --to instagram,youtube   # posting ke platform tertentu (alias: ig, yt, tt)
npm run check                    # cek koneksi Instagram, YouTube, TikTok
npm run rerender -- <id>         # render ulang setelah mengedit visual/Visual.tsx atau props.json
npm run rerender -- <id> --engine agent   # bikin animasi 3D untuk video yang tadinya jatuh ke template
npm run rerender -- <id> --direction "babak 2 kapalnya lebih besar"   # tuning: Claude merevisi animasi 3D sesuai arahan, lalu render ulang
```

Opsi `script`: `--url <link>` (video referensi: link Reel Instagram; idenya boleh kosong, lihat di bawah), `--brand
<slug>` (tanpa ide = Claude memilih angle), `--ref <id>` (tiru ritme video lama), `--theme
paper|midnight|sunset|ocean|forest|neon`, `--no-research` (tanpa web search). Naskahnya tersimpan di
`data/drafts/<id>.json`; edit di dashboard (halaman **Naskah**) atau langsung di file itu, rekam narasinya dengan
`npm run take`, lalu lanjutkan dengan `npm run make -- --draft <id>`. Id naskah = id video nantinya, dan naskah
beserta take-nya dihapus setelah videonya jadi (kalau gagal, semuanya tetap ada dan bisa dicoba lagi).

### Video referensi dari Instagram

Punya Reel orang lain yang topiknya bagus? Tempel link-nya (kolom **Video referensi** di Buat video, `--url`, atau
langsung di teks ide/antrian ide) — boleh berbahasa Inggris, Indonesia, atau bahasa lain:

1. Videonya diunduh dengan [yt-dlp](https://github.com/yt-dlp/yt-dlp). Kalau belum terpasang, aplikasi mengunduh
   rilis resminya sendiri ke `data/tools` (checksum dicocokkan) dan memperbaruinya tiap minggu.
2. Dengan `GEMINI_API_KEY`, Gemini (`inspiration.model`) menonton videonya: transkrip bahasa aslinya, terjemahan ke
   bahasa akun, isi gambar per adegan, teks di layar, ringkasan, dan poin-poin faktanya. Tanpa key (atau kalau Gemini
   sedang sibuk), bahasanya dideteksi dan suaranya ditranskripsi Whisper lokal. Yang dibaca hanya 3 menit pertama.
3. Claude memakainya sebagai **bahan**: topik dan fakta yang benar diambil, ceritanya disusun ulang dari nol dalam
   format kita dan bahasa akun (bukan terjemahan kalimat per kalimat), istilah & contoh disesuaikan untuk penonton
   Indonesia, dan klaimnya dicek ulang lewat riset web. Teks ide tetap berlaku sebagai arahan tambahan.

Hasil bacaannya ikut tersimpan di naskah (`inspiration`) dan tampil di editor (kartu **Video referensi**: ringkasan,
poin, terjemahan, transkrip asli), link-nya juga dicatat di riwayat video. File videonya sendiri tidak disimpan.
Reel dari akun publik biasanya bisa diunduh tanpa login; kalau Instagram meminta login, isi `INSTAGRAM_COOKIES_FILE`
di `.env` (lihat `.env.example`).

Opsi `take` (lihat bagian 5): `--style "<arahan gaya>"`, `--voice <id>`, `--provider gemini|edge|elevenlabs`,
`--no-emphasis`, `--rate +10%` / `--pitch +0Hz` (Edge); `--preview [--style … --style …]` = cuplikan gaya saja;
`--use <n>|none` = pilih take untuk video; `--list` = daftar take.

Opsi `make`: `--engine agent|template`, `--url <link>` (video referensi), `--brand <slug>`, `--ref <id>` (tiru ritme video lama),
`--theme paper|midnight|sunset|ocean|forest|neon`, `--upload` (langsung posting, tanpa menunggu review),
`--to <platform,...>`, `--no-research` (tanpa web search), `--no-voice`. Dengan `--draft <id>` hanya `--engine`,
`--voice/--no-voice`, `--upload`, dan `--to` yang berlaku; ide, brand, referensi, tema, dan riset sudah ada di
naskahnya, dan narasinya memakai take yang dipilih. Take yang basi (naskahnya diubah sesudah direkam) ditolak; kalau
belum ada take yang dipilih, narasi direkam saat itu dengan suara default.

Posting tidak pernah dobel: platform yang sudah tayang (atau sudah di inbox TikTok) dilewati, jadi `upload` aman
diulang untuk platform yang tadi gagal.

Setiap video tersimpan di `output/<id>/`:

| File | Isi |
| --- | --- |
| `video.mp4` | Video siap posting (H.264/AAC, 1080×1920, 30 fps, −14 LUFS, faststart) |
| `cover.jpg` | Frame cover (dipakai juga sebagai `thumb_offset` Instagram) |
| `caption.txt` | Caption + disclosure + hashtag — dipakai Instagram dan deskripsi YouTube (TikTok: tinggal tempel). **Boleh diedit sebelum posting** |
| `title.txt` | Opsional: judul YouTube Shorts (maks 100 karakter) kalau beda dari judul naskah; diisi lewat dashboard |
| `script.json` | Naskah dari Claude (babak, `visual`, `sources`, `confidence`, `factCheckNote`) |
| `visual/` | Engine agent: `Visual.tsx` buatan Claude, `BRIEF.md` (tugasnya), `timeline.json`, `stills/` review |
| `props.json`, `public/` | Input render Remotion (narasi, SFX, musik, logo) |

Naskah yang belum dijadikan video tersimpan di `data/drafts/<id>.json`:

| Field | Isi |
| --- | --- |
| `idea`, `brand`, `refId`, `research` | Ide yang diketik, slug brand, video lama yang gayanya ditiru, dan apakah Claude riset di web |
| `inspiration` | Video referensi Instagram: link, pembuat, caption, bahasa, transkrip, terjemahan, isi gambar, teks di layar, ringkasan & poin (atau `null`) |
| `createdAt`, `updatedAt` | Waktu naskah ditulis Claude dan terakhir disimpan |
| `llm` | Provider, durasi, dan jumlah percobaan Claude (ikut ke riwayat video) |
| `script` | Naskah lengkap seperti `script.json`, tapi penutupnya hanya kalimat "Selamat, kamu udah bikin …": ajakan follow dari `account.cta` ditempel otomatis saat videonya dibuat |
| `chosenTake` | Nomor take narasi yang dipakai untuk video (tahap Suara); `null` = belum dipilih |

Rekaman tahap Suara ada di `data/drafts/<id>/`: `takes/take-<n>/` (`narration.wav` + `take.json`: suara & gaya,
durasi, timing kata per babak, dan sidik teks yang dibacakan — take yang naskahnya sudah diubah ditandai basi) dan
`previews/` (cuplikan gaya terakhir). Paling banyak 8 take disimpan; yang tertua (kecuali yang dipilih) dihapus.

## 4. Dashboard web

```powershell
npm run ui                    # http://localhost:4400, browser terbuka otomatis
npm run ui -- --port 4500     # port lain (ingat: redirect URI TikTok memakai port ini)
npm run ui -- --no-open       # tanpa membuka browser
```

Dashboard hanya bisa dibuka dari komputer ini (server cuma mendengarkan `localhost`, request dari situs lain
ditolak). Halamannya:

| Halaman | Isi |
| --- | --- |
| **Video** | Semua video dengan cover, durasi, status review, dan status posting per platform (IG/YT/TT). Klik untuk menonton, mengedit caption & judul YouTube, memposting ke platform yang dipilih, cek status draft TikTok, render ulang, **tuning video** dengan arahan visual, bacakan ulang, atau membuka foldernya |
| **Buat video** | Tahap 1: ide atau brand (termasuk profil brand baru + minta 5 angle dari Claude), referensi, tema, dan riset → Claude menulis naskah |
| **Naskah** | Naskah yang menunggu dijadikan video, dengan penunjuk tahap **1 Naskah · 2 Suara · 3 Video**. **Naskah**: edit judul, caption, hashtag, tiap babak (narasi, header, kata kunci, efek suara, arahan animasi; tambah/hapus/urutkan babak) dengan hitungan kata ±durasi dan peringatan, plus **Tuning naskah** (revisi dengan AI sesuai arahan + riwayat naskah yang bisa dikembalikan). **Suara**: pilih suara + cara bicara, cuplikan gaya, slogan penutup, rekam & bandingkan take, pilih satu. **Video**: gaya visual, voiceover, dan opsi langsung posting → **Buat video**. Di daftar naskah, tombol **Lanjut ke Suara** / **Lanjut ke Video** membuka tahap yang belum selesai |
| **Proses** | Proses yang sedang/pernah jalan dengan log live; bisa dibatalkan. Riwayat 50 proses terakhir (status, hasil, log) tetap ada setelah dashboard ditutup |
| **Autopilot** | Jalankan 1 siklus, edit antrian ide (`content/ideas.txt`), atur jam jadwal + pasang/hapus jadwal Windows |
| **Akun** | Hubungkan Instagram, YouTube, dan TikTok (panduan langkah demi langkah ada di halaman itu), cek koneksi, putuskan |
| **Pengaturan** | Bagian penting `reels.config.json` (akun, video, tujuan posting, YouTube, Instagram, autopilot) + pilih suara narator |

Proses berat (tulis naskah, bikin video, autopilot, render ulang, bacakan ulang, audisi suara) dijalankan satu per
satu sebagai proses CLI terpisah, jadi dashboard tetap responsif dan proses yang dibatalkan ikut menghentikan
Claude/Chrome di dalamnya. Rekam take, cuplikan gaya, dan rekam slogan boleh jalan berdampingan dengan proses berat
(mis. merekam narasi naskah berikutnya selagi video lain dirender). Selama naskah sedang diproses (rekam take,
cuplikan, atau dijadikan video), naskahnya terkunci (tidak bisa diedit/dihapus).

Semua yang sudah selesai tersimpan di disk, jadi pekerjaan bisa dilanjutkan di lain waktu: naskah dan take di
`data/drafts/`, video dan hasil posting di `data/history.json`, riwayat proses beserta lognya di `data/jobs/`
(`<id>.json` + `<id>.jsonl`, satu baris log per baris). Contoh: selesai menulis naskah dan merekam take hari ini,
besok buka **Naskah** → **Lanjut ke Video**. Proses yang masih berjalan saat dashboard ditutup (Ctrl+C, jendela
terminal ditutup, atau PC mati) ditandai **Terputus** dengan log sampai titik itu; tahap yang terputus dijalankan
ulang dari awal tahap itu (mis. pembuatan video mulai lagi dari awal, naskah dan take tetap dipakai).

### Tuning naskah (revisi dengan AI)

Alur naskah kurang nyambung, pembukanya terlalu tiba-tiba, atau hook-nya kurang lucu? Di halaman **Naskah**, kartu
**Tuning naskah** → tulis **Arahan revisi** (bebas, maks. 3000 karakter, mis. "pembukanya jangan langsung di rig:
mulai dari motor kehabisan bensin di pinggir pantai, terus bikin kapal ke tengah laut, lalu bikin rig dari awal")
→ **Revisi dengan AI**. Dari terminal: `npm run revise -- <id> "arahan" [--no-research]`. Claude menulis ulang
seluruh naskah mengikuti arahan (babak, header, arahan animasi, kata kunci, caption, dan sumber ikut disesuaikan)
dengan aturan format dan cek fakta yang sama seperti naskah baru; bagian yang tidak disebut arahan dipertahankan.
Perubahan yang belum disimpan ikut disimpan dulu sebelum revisi dimulai.

Naskah sebelum tiap revisi masuk **Riwayat naskah** (10 terakhir, di kartu yang sama) dan bisa dikembalikan; naskah
yang sedang dipakai ikut masuk riwayat, jadi mengembalikan pun bisa dibatalkan. Take narasi yang direkam sebelum
revisi jadi basi dan perlu direkam ulang di tahap **Suara**, tempat suara bisa di-tuning lewat gaya bicara,
cuplikan, tempo/nada, dan perbandingan take (lihat [Tahap Suara](#tahap-suara-take-gaya-bicara-dan-slogan-tetap)).

### Tuning video (arahan visual)

Animasi 3D yang sudah jadi kurang pas? Di halaman detail video, kartu **Tuning video** → tulis **Arahan visual**
(bebas, maks. 2000 karakter, mis. "babak 2 kapalnya lebih besar dan ombaknya lebih dramatis; karakter lebih
ekspresif waktu kehabisan bensin") → **Render ulang dengan arahan**. Dari terminal:
`npm run rerender -- <id> --direction "arahan"`. Claude merevisi `visual/Visual.tsx` yang sudah ada (yang tidak
disebut arahan dibiarkan), lalu hasilnya divalidasi (typecheck + render uji) dan video dirender ulang. Kalau
revisinya gagal, animasi dan video lama tetap dipakai. Video yang belum punya animasi 3D dibuat dari awal dengan
arahan itu. Tuning selalu memakai engine agent (animasi 3D), bukan template.

Arahan yang berhasil diterapkan disimpan di `output/<id>/visual/directions.json` dan tampil di kartu itu. Setiap kali
Claude mengerjakan animasi video itu lagi (tuning berikutnya, atau animasinya dibuat ulang), semua arahan lama ikut
di brief sebagai arahan yang tetap berlaku, jadi tuning baru tidak diam-diam membatalkan tuning sebelumnya.

## 5. Suara narator

Suara tidak datang dari skill. Skill (mis. Motion Format atau skill Remotion) hanya mengajari Claude membuat
videonya; suaranya diambil dari layanan text-to-speech, dan tiap kreator memilih suaranya sendiri. Motion Format dan
skill voiceover Remotion sama-sama memakai **ElevenLabs**. Aplikasi ini bisa memakai tiga layanan:

| Provider | Biaya | Catatan |
| --- | --- | --- |
| `edge` | Gratis, tanpa akun | Microsoft Edge Read Aloud. Pilihannya sedikit dan paling terdengar seperti AI. Default `en-AU-WilliamMultilingualNeural` (voice multilingual yang membaca Bahasa Indonesia; versi awal aplikasi memakai `id-ID-ArdiNeural`). |
| `gemini` | API key gratis dari [Google AI Studio](https://aistudio.google.com/apikey) (ada batas harian; versi berbayar ±US$0,02 per video 100 detik) | Suara unggulan (Achird, Puck, ...) dan suara penutur asli Indonesia. Dengarkan semuanya di [Google AI Studio → Generate speech](https://aistudio.google.com/generate-speech). Timing kata dihitung lokal dengan Whisper (model ±500 MB diunduh sekali ke `data/models`, tambah ±1 menit per video). |
| `elevenlabs` | Paket berbayar, mulai Starter ±US$6/bulan (±20 video 100 detik) | Ribuan suara di [Voice Library](https://elevenlabs.io/app/voice-library), termasuk suara orang Indonesia (filter *Language: Indonesian*). Paket gratis hanya bisa mendengarkan di web: suara Voice Library tidak bisa dipakai lewat API dan tidak ada lisensi komersial. Voice bawaan lama ElevenLabs tidak tersedia untuk akun baru dan dihapus 31 Desember 2026, jadi `voice.elevenlabs.voiceId` wajib diisi sendiri. Timing kata langsung dari API. |

Default `voice.provider` = `auto`: ElevenLabs kalau `ELEVENLABS_API_KEY` ada **dan** `voice.elevenlabs.voiceId` sudah
diisi, lalu Gemini kalau `GEMINI_API_KEY` ada, selain itu Edge.

```powershell
npm run voice                       # halaman "Pilih suara narator": semua suara yang bisa dipakai, bernomor
npm run voice -- "teks kamu sendiri"
npm run voice -- mirip              # suara yang mirip patokanmu (lihat di bawah), sedikit lebih asik
npm run voice -- pakai 3            # pakai suara nomor 3 dari halaman terakhir (tersimpan ke reels.config.json)
npm run revoice -- <id>             # bacakan ulang video yang sudah jadi dengan suara pilihan sekarang, lalu render ulang
npm run voice -- list               # suara tersimpan di ElevenLabs (My Voices) + suara regional Gemini
```

Halaman `output/_audisi-suara/index.html` berisi:

- **Suara di video referensi**: potongan suara dari video yang kamu jadikan contoh. Taruh file audio (`.mp3`,
  `.m4a`, `.wav`, ...) di `assets/voice-ref/`.
- **Semua suara yang bisa dipakai** membacakan naskah contoh yang sama: 8 suara Edge; suara Gemini kalau
  `GEMINI_API_KEY` diisi; dan kalau `ELEVENLABS_API_KEY` diisi, sampai 6 suara yang kamu simpan di My Voices (tombol
  **+** di Voice Library) beserta contoh resminya. Tiap contoh ElevenLabs memakai ±250 kredit.
- Nomor di tiap suara, untuk `npm run voice -- pakai <nomor>`.

### Tahap Suara: take, gaya bicara, dan slogan tetap

Tiap naskah punya tahap **Suara** sendiri (dashboard → Naskah → **2 Suara**, atau `npm run take`):

- **Pilih suara**: suara desain Gemini milikmu, suara Gemini, My Voices ElevenLabs, dan Edge. Cara bicaranya diatur
  per suara: Gemini = **arahan gaya** (frasa bebas berbahasa Inggris, mis. *"excited and curious, brisk pace, pitch
  rises on key words"*; ada tombol contoh) + **tekankan kata kunci**; Edge = tempo dan nada; ElevenLabs = stability,
  similarity, style, speed. **Jadikan suara default** menyimpannya ke `reels.config.json` untuk autopilot dan video
  sekali jalan.
- **Coba gaya bicara** (Gemini): pembuka + babak pertama dibacakan dengan sampai 6 gaya sekaligus supaya bisa
  dibandingkan berdampingan — jauh lebih hemat daripada merekam narasi penuh. **Pakai gaya ini** mengisi arahannya.
- **Intonasi ikut konteks** (Gemini dan ElevenLabs `eleven_v4`/`eleven_v3`, toggle di pengaturan suara;
  `--contextual` di terminal): sebelum take direkam, Claude menjadi sutradara suara dan mengarahkan intonasi tiap
  babak sesuai isinya (turun dan kesal di masalah, semangat di *"Jadi kamu …"*, bangga waktu menyebut istilah, kagum
  di angka) mengikuti `voice.target.intonation`. Gemini: tiap babak dibacakan dengan alur intonasinya sendiri dalam
  satu request (boleh dengan tag vokal seperti `<chuckle>`), dan jeda antar-babak yang terlalu panjang dipendekkan
  jadi maks. 0,35 detik. ElevenLabs: audio tag seperti `[mock-annoyed]` atau `[proud]` disisipkan tepat sebelum kata
  yang diwarnainya; tag tidak diucapkan dan timing kata diselaraskan Whisper. Tambah ±30–60 detik per take; teks dan
  caption tidak berubah. Cuplikan gaya tidak memakainya.
- **Slogan penutup**: ajakan follow (`account.cta`, mis. *"Begitulah cara dunia bekerja! Mau tau yang lainnya?
  Follow cara dunia bekerja!"*) direkam beberapa kali (Gemini: tiap kandidat dengan gaya berbeda), lalu satu
  **dikunci** untuk suara itu. Setiap narasi baru dengan suara itu memakai rekaman yang sama persis, dipasang 0,4
  detik sesudah kalimat penutup dan disamakan kenyaringannya, jadi penutup semua video terdengar identik. Tanpa
  slogan terkunci, penutupnya direkam baru di setiap take. Kalau `account.cta` diubah, slogan lama otomatis tidak
  dipakai sampai kamu merekam dan mengunci yang baru.
- **Rekam take**: seluruh badan narasi dibacakan dalam satu request (intonasi menyambung), lalu slogan dipasang.
  Rekam beberapa take dengan suara/gaya berbeda, dengarkan per babak, lalu **Pakai take ini**. Take yang direkam
  sebelum narasi atau ajakan follow diubah ditandai **basi** dan tidak bisa dipakai. Tahap ini tidak punya suara
  cadangan: kalau layanannya gagal, take-nya gagal dengan pesan penyebabnya.

```powershell
npm run take -- <naskah>                                          # rekam take dengan suara default
npm run take -- <naskah> --style "warm and enthusiastic, smiling" # gaya lain (Gemini)
npm run take -- <naskah> --contextual                             # intonasi ikut konteks (Gemini)
npm run take -- <naskah> --contextual --model gemini-3.8-flash-lite-tts   # model Lite: kuota harian terpisah
npm run take -- <naskah> --provider edge --voice id-ID-ArdiNeural --rate +10%
npm run take -- <naskah> --preview                                # cuplikan 4 gaya (gaya sekarang + contoh)
npm run take -- <naskah> --list                                   # daftar take (dipakai / basi / slogan tetap)
npm run take -- <naskah> --use 2                                  # pakai take 2 untuk videonya
npm run slogan                                                    # rekam 4 kandidat slogan dengan suara default
npm run slogan -- --list                                          # slogan terkunci + kandidat
npm run slogan -- --lock <id kandidat>                            # kunci kandidat itu untuk suaranya
npm run slogan -- --unlock gemini:voice_o19ba0dwv18b              # lepas kunci slogan suara itu
```

Rekaman slogan ada di `data/slogan/` (`slogan.json` + file audionya).

### Suara mirip patokan

`voice.target` di `reels.config.json` berisi patokan narator. Yang ditiru dari patokan adalah **intonasinya** (cara
bicara), bukan suaranya:

- `references`: potongan audio dari `assets/voice-ref/` yang kamu suka (sekarang dua video How Come).
- `delivery`: intonasi yang ditiru dari patokan, 1 kalimat bahasa Inggris. Dari pengukuran potongan How Come: tempo
  ±2,6 kata/detik, rentang nada lebar (±11 semiton, narasi Edge kita ±8), nada melonjak di kata kunci, jeda singkat di
  koma, dan jeda ±0,5 detik antarkalimat.
- `timbre`: warna suara, sengaja dibuat sedikit beda dari patokan (lebih rendah dan hangat, sedikit serak) supaya
  bukan meniru suara orang.

`npm run voice -- mirip` lalu membuat kandidat dengan pembawaan sedikit lebih asik:

- **Gemini** (`GEMINI_API_KEY`, gratis): mendesain 3 suara baru milikmu dengan intonasi `delivery` dan warna suara
  `timbre` (hangat, lebih cerah, lebih berkarakter). Kata kunci naskah diberi tekanan (`voice.gemini.emphasis`).
- **ElevenLabs** (`ELEVENLABS_API_KEY`): suara Voice Library yang warnanya paling mirip tiap potongan patokan.
  Membacakan narasi dengan suara itu lewat API perlu paket berbayar.

Ini bukan kloning: rekaman patokan hanya dipakai untuk mencari suara serupa di library. Meniru persis suara orang
lain perlu izin pemiliknya (ElevenLabs dan Gemini mewajibkan rekaman persetujuan dari pemilik suara).

Kalau provider `auto` gagal saat video dibuat sekali jalan/autopilot (kuota habis, key salah), narasi dibuat dengan
Edge dan videonya ditandai *perlu review* supaya tidak terposting dengan suara yang bukan pilihanmu. Karena itu
`pakai <nomor>` dan **Jadikan suara default** untuk suara Gemini/ElevenLabs tetap menyimpan `voice.provider` =
`auto` (selama key-nya ada); provider yang dipilih eksplisit tidak punya cadangan, jadi kalau gagal videonya dibuat
tanpa suara. Take di tahap Suara tidak pernah jatuh ke Edge.

Musik latar diambil dari `assets/music/` (sudah ada satu bed bawaan; lihat README di sana). Levelnya otomatis:
`video.musicLevelDb` dB di bawah narasi.

## 6. Video brand / endorse

Saat ada brand masuk, cukup ketik brief-nya:

```powershell
npm run ui   # Buat video → Brand → Brand baru (atau npm start → "Bikin video brand / endorse")
```

Isi nama brand, username IG (opsional), **brief bebas** (produk, keunggulan, target, CTA, hal yang dihindari),
warna brand & logo (opsional). Profil tersimpan di `brands/<slug>.json` dan bisa dipakai ulang:

```powershell
npm run brand -- list
npm run make -- --brand contoh-pipa "bikin kamar mandi dari nol"
npm run make -- --brand contoh-pipa          # tanpa ide: Claude memilih angle terbaik
```

Kalau idenya dikosongkan, Claude memberi 5 pilihan (benda yang dibangun, hook, alur langkah, peran brand); di
terminal juga bisa `npm run brand -- angles <slug> [--hint "fokus anti bocor"]`.
Aturan untuk Claude: video tetap menarik tanpa brand; tepat **satu** babak brand di sepertiga akhir, yaitu babak
yang masalahnya memang diselesaikan produk itu (*"Jadi kamu pakai …"*); klaim brand hanya dari brief. Logo asli
ditampilkan sebagai badge (bukan digambar ulang). Caption otomatis diberi disclosure (`brand.disclosure` atau
"Kolaborasi berbayar dengan @brand"); di Instagram ditambah label **Paid partnership** (kalau
`instagram.paidPartnershipLabel` aktif), di YouTube ditandai *paid product placement*, dan di TikTok nyalakan
**Pengungkapan konten → Konten bermerek** saat menyelesaikan draft.
Contoh profil: `brands/contoh-pipa.json` (brand fiktif).

## 7. Autopilot & jadwal harian

```powershell
npm run autopilot                 # 1 siklus: ide → video → posting ke akun terhubung di publish.platforms
npm run autopilot -- --no-publish # bikin video saja
npm run autopilot -- --engine template   # siklus cepat dengan scene template
npm run schedule:install          # daftarkan jadwal dari reels.config.json → schedule.times
npm run schedule:remove
```

- Sumber ide: baris teratas `content/ideas.txt` (antrian manual; baris boleh berisi link Reel Instagram, dengan atau
  tanpa arahan, yang jadi video referensi). Kalau kosong, Claude brainstorming `autopilot.brainstormCount` ide "bikin
  X dari nol", menghindari judul yang pernah dibuat, lalu dipilih yang paling akrab + paling banyak kejutannya.
- Engine mengikuti `video.engine` (default `agent`). Kalau animasi 3D gagal setelah 2 putaran perbaikan (atau kuota
  Claude habis), video tetap dibuat dengan tampilan template (`video.fallbackToTemplate`) supaya naskah & narasinya
  tidak hilang, lalu animasinya bisa dibuat belakangan dengan `npm run rerender -- <id> --engine agent`.
- Video **tidak** diposting otomatis (status `perlu review`) kalau `confidence` fakta di bawah
  `autopilot.minConfidence`, durasi > `video.maxSeconds`, narasi gagal, narasi terpaksa memakai suara cadangan,
  atau video jatuh ke tampilan template. Cek lalu posting dari dashboard atau `npm run upload -- <id>`.
- Tujuan posting: `publish.platforms` yang akunnya terhubung. TikTok menerima draft di inbox (maks 5 draft
  menunggu per 24 jam), jadi selesaikan draft-nya di aplikasi TikTok setiap hari.
- Jadwal memakai Windows Task Scheduler (folder **ReelsAutopilot**), berjalan saat kamu login; kalau PC mati
  saat jadwal, dijalankan begitu PC menyala. Satu siklus ±15 menit (template) sampai ±75 menit (agent) — beri jarak
  antar jadwal minimal 2 jam untuk engine agent.
- Log: `logs/<tanggal>.log` dan `logs/scheduler.log`. Riwayat: `data/history.json`.

## 8. Hubungkan akun (sekali saja, gratis)

Semua posting memakai API resmi yang gratis, tanpa layanan pihak ketiga berbayar. Cara termudah: `npm run ui` →
**Akun**, isi kredensial, klik **Hubungkan** (panduan yang sama ada di halaman itu). Kredensial aplikasi tersimpan di
`.env`, token akun di `data/instagram.json`, `data/youtube.json`, `data/tiktok.json` — jangan dibagikan. Cek semuanya
dengan `npm run check`.

| Platform | Hasil posting | Batas gratis |
| --- | --- | --- |
| Instagram Reels | Langsung tayang (+ label AI info; Paid partnership untuk video brand) | 100 post API / 24 jam |
| YouTube Shorts | Langsung tayang dengan privasi `youtube.privacy` (default public), label konten sintetis | 100 upload / hari per project Google Cloud |
| TikTok | **Draft di inbox aplikasi TikTok**: ketuk notifikasinya, tempel caption, lalu Posting | 5 draft menunggu / 24 jam |

> **Kenapa TikTok tidak langsung tayang?** Direct Post TikTok dari aplikasi yang belum diaudit hanya bisa memposting
> sebagai *private* ke akun *private*, dan TikTok tidak mengaudit aplikasi untuk pemakaian pribadi. Upload ke inbox
> (draft) adalah jalur resmi gratis yang tetap tayang publik dari akun biasa. Bot yang mengendalikan browser memang
> bisa memposting penuh otomatis, tapi melanggar ketentuan TikTok dan berisiko akun dibatasi, jadi tidak dipakai.

### Instagram Reels

Upload file lokal ke Instagram hanya bisa lewat **Instagram API with Facebook Login** (resumable upload ke
`rupload.facebook.com`). Versi "Instagram Login" mewajibkan video sudah di-hosting publik, jadi tidak dipakai.

1. **Akun IG Professional**: Instagram → Settings → Account type → Creator/Business.
2. **Hubungkan ke Facebook Page**: di Facebook Page → Settings → Linked accounts → Instagram
   (atau Accounts Center). Buat Page baru kalau belum punya.
3. **Buat Meta App**: <https://developers.facebook.com/apps> → Create app → tipe **Business**.
   Tambahkan produk **Facebook Login for Business** dan **Instagram** (API setup with Facebook login).
   App cukup di mode Development (kamu admin app, tidak perlu App Review untuk akun sendiri).
4. Salin **App ID** & **App Secret** (App settings → Basic) ke dashboard (Akun → Instagram → Simpan) atau ke `.env`
   (`META_APP_ID`, `META_APP_SECRET`).
5. Buka **Graph API Explorer** <https://developers.facebook.com/tools/explorer> → pilih app kamu →
   *Add permissions*: `instagram_basic`, `instagram_content_publish`, `pages_show_list`,
   `pages_read_engagement`, `business_management` → **Generate Access Token** → login & centang Page + akun IG
   → salin token.
6. Tempel token di dashboard (Akun → Instagram → Hubungkan; pilih Page kalau ada beberapa) atau di terminal dengan
   `npm run ig:setup`. Token ditukar jadi Page token yang tidak kedaluwarsa.

Kalau ganti password Facebook atau token dicabut, hubungkan ulang.

### YouTube Shorts

1. Buka <https://console.cloud.google.com> → buat project baru (gratis, tanpa billing).
2. **APIs & Services → Library** → aktifkan **YouTube Data API v3**.
3. **OAuth consent screen** (Google Auth Platform): tipe **External**, isi nama aplikasi & email. Di **Audience**
   klik **Publish app** supaya statusnya *In production*; dengan status *Testing* Google memutus koneksi setiap 7
   hari. Peringatan "Google hasn't verified this app" saat login itu wajar untuk pemakaian pribadi: klik
   **Advanced → Go to … (unsafe)**.
4. **Credentials → Create credentials → OAuth client ID** → tipe **Desktop app** → salin **Client ID** & **Client
   secret** ke dashboard (Akun → YouTube → Simpan) atau `.env` (`YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`).
   Client Desktop tidak perlu mendaftarkan redirect URI.
5. Dashboard → Akun → YouTube → **Hubungkan dengan Google** → pilih akun/channel → izinkan.

Video vertikal ≤ 3 menit otomatis jadi Shorts. Judulnya judul naskah (atau `title.txt`), deskripsinya `caption.txt`
ditambah `#shorts`, tag dari hashtag caption, kategori `youtube.categoryId`. Video brand otomatis ditandai *paid
product placement*; narasi AI ditandai konten sintetis (`publish.markAiGenerated`).

### TikTok

1. Daftar di <https://developers.tiktok.com> → **Manage apps → Connect an app** (isi nama, ikon, deskripsi).
2. Pindahkan toggle app ke **Sandbox** → **Create Sandbox**. Sandbox tidak perlu App Review.
3. Di sandbox tambahkan produk **Login Kit** (platform **Desktop**, redirect URI persis seperti yang ditampilkan
   dashboard, default `http://localhost:4400/oauth/tiktok/callback/`) dan **Content Posting API**. Pastikan scope
   `user.info.basic`, `user.info.profile`, dan `video.upload` aktif, lalu **Apply changes**.
4. **Sandbox settings → Target users → Add account** → login dengan akun TikTok kamu.
5. Salin **Client key** & **Client secret** ke dashboard (Akun → TikTok → Simpan) atau `.env`
   (`TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`) → **Hubungkan dengan TikTok**.

Setelah posting: buka aplikasi TikTok → notifikasi video siap di Kotak masuk → tempel caption (tombol **Salin
caption** di dashboard), nyalakan label konten buatan AI kalau narasinya AI, lalu **Posting**. Tombol **Cek status**
di dashboard mengisi link post setelah videonya tayang. Kalau koneksi kedaluwarsa (±180 hari), klik Hubungkan lagi.

## 9. Konfigurasi `reels.config.json`

| Kunci | Default | Fungsi |
| --- | --- | --- |
| `account.handle` | `@akunkamu` | Kartu follow + kalimat follow |
| `account.cta` | `Ingin tahu informasi menarik lainnya? Ayo follow {handle}!` | Kalimat follow di akhir **setiap** video (narasi + kartu follow); rekam & kunci sebagai slogan tetap di tahap Suara |
| `account.handleSpoken` | `null` | Cara TTS mengucapkan handle (default otomatis: `@fakta.kecil` → "fakta titik kecil") |
| `account.language` | `id` | `id` (Indonesia santai) atau `en` |
| `account.niche`, `audience`, `pillars` | membangun benda sehari-hari dari nol | Arah konten & brainstorm autopilot |
| `account.hashtags` | `[]` | Hashtag yang selalu ditambahkan |
| `llm.provider` | `auto` | `claude` (Claude Code), `omp`, atau `auto` |
| `llm.claude.model` / `effort` | `opus` / `null` | Model & effort Claude Code (`null` = ikut setting Claude Code kamu) |
| `llm.omp.model` / `thinking` | `null` / `high` | `null` = model default omp |
| `llm.research` | `true` | Claude web search untuk verifikasi fakta + sumber |
| `llm.agentTimeoutMinutes` | `60` | Total waktu Claude membuat animasi custom, termasuk putaran perbaikan (Visual.tsx terakhir yang valid tetap dipakai) |
| `llm.agentEffort` | `high` | Effort Claude Code khusus animasi custom (`xhigh`/`max` lebih detail tapi jauh lebih lama) |
| `inspiration.model` | `gemini-3.5-flash` | Model Gemini yang menonton video referensi Instagram (sibuk/tidak ada → `gemini-flash-latest`, tanpa key → Whisper lokal) |
| `voice.provider` | `auto` | `auto`, `edge`, `gemini`, `elevenlabs` — lihat bagian 5 |
| `voice.edge.name` / `rate` | `en-AU-WilliamMultilingualNeural` / `+12%` | Voice & tempo Edge |
| `voice.gemini.voice` / `style` / `emphasis` / `contextual` | `Achird` / `casual, friendly, lively` / `true` / `false` | Voice Gemini, arahan gaya bicara (frasa pendek berbahasa Inggris), tekanan pada kata kunci, intonasi ikut konteks |
| `voice.elevenlabs.voiceId` / `model` / `contextual` | `null` (wajib dipilih) / `eleven_multilingual_v2` / `false` | Voice ElevenLabs dari Voice Library atau Voice Design (+ `stability`, `similarity`, `style`, `speed`). `eleven_v4`: `style` diabaikan, `speed` diterapkan sesudah rekaman (tempo tanpa mengubah nada); `contextual` butuh `eleven_v4`/`eleven_v3` |
| `voice.target.references` / `delivery` / `timbre` / `intonation` | 2 potongan How Come / intonasinya / warna suara yang beda / pola intonasi per jenis kalimat | Patokan untuk `npm run voice -- mirip` dan sutradara intonasi |
| `video.engine` | `agent` | `agent` = animasi 3D custom, `template` = tampilan sederhana tanpa 3D |
| `video.fallbackToTemplate` | `true` | Kalau animasi 3D gagal, tetap buat video dengan template (ditahan untuk review, tidak diposting otomatis) |
| `video.targetSeconds` | `100` | Target panjang narasi (±2,4 kata/detik). 60 = versi pendek, 130 = sepanjang video referensi |
| `video.captions`, `sfx` | `true`, `true` | Caption kata-per-kata, efek suara |
| `video.musicLevelDb` | `-18` | Musik latar sekian dB di bawah narasi |
| `video.maxSeconds`, `crf` | `180`, `18` | Batas autopublish & kualitas encode |
| `publish.platforms` | `["instagram","youtube","tiktok"]` | Tujuan posting default (autopilot, `upload` tanpa `--to`, centang awal di dashboard); yang belum terhubung dilewati |
| `publish.markAiGenerated` | `true` | Label "AI info" Instagram & konten sintetis YouTube (narasi TTS realistis termasuk konten AI) |
| `instagram.paidPartnershipLabel` | `true` | Label Paid partnership untuk video brand |
| `instagram.inviteBrandAsCollaborator` | `false` | Undang akun IG brand sebagai collaborator |
| `youtube.privacy` | `public` | `public`, `unlisted`, atau `private` |
| `youtube.categoryId` | `27` | Kategori: 27 Education, 28 Science & Technology, 22 People & Blogs, 24 Entertainment |
| `youtube.madeForKids` | `false` | Konten untuk anak (aturan COPPA) |
| `youtube.notifySubscribers` | `true` | Notifikasi ke subscriber saat Shorts baru terbit |
| `autopilot.publish`, `minConfidence` | `true`, `medium` | Posting otomatis & ambang keyakinan fakta |
| `schedule.times` | `["11:30","19:00"]` | Jam posting harian |
| `ui.port` | `4400` | Port dashboard web; redirect URI TikTok mengikuti port ini |

## 10. Cara kerja

```
src/
  cli/          menu interaktif + perintah npm (+ `stills` untuk review frame, `voice` untuk audisi suara)
  ui/           dashboard web: server HTTP lokal (API JSON, Server-Sent Events, OAuth callback, riwayat proses di data/jobs) + web/ (HTML/CSS/JS tanpa build)
  pipeline/     llm (Claude Code/omp), prompts, script, cta, drafts (naskah tersimpan), inspiration (video referensi Instagram), takes (take narasi tahap Suara), voice/ (narasi, slogan tetap, katalog suara), timeline, loudness, agent-visual, render, produce, publish (semua platform), accounts, autopilot
  instagram/    Graph API: setup token, resumable upload, polling, publish, cek kuota
  youtube/      YouTube Data API: OAuth (PKCE), upload resumable yang bisa dilanjutkan, metadata Shorts
  tiktok/       TikTok Content Posting API: OAuth Desktop (PKCE), upload chunk ke inbox, cek status draft
  remotion/     komposisi "Reel": tema, layer bersama (header babak, caption, kartu follow, badge brand, audio), scene template
  remotion/agent/  kit animasi custom: maskot, bagian dunia, panggung + kamera, anotasi, helper gerak, KIT.md, contoh lengkap
  shared/       kontrak JSON naskah (zod), timeline beat/kata, konstanta
public/sfx/     efek suara (pop, click, whoosh, rise, fall, crack, thud, splash, fail, ding, success)
assets/music/   musik latar
brands/         profil brand
content/        antrian ide
```

**Naskah.** Claude Code dipanggil headless: `claude -p --output-format json --json-schema <schema>
--system-prompt … --tools WebSearch,WebFetch` di folder kosong. Tiap scene = satu babak dengan `voiceover`,
header (`kicker`, `title`, `term`), `keywords` (dikotaki di caption), `sfx` (kata → suara), dan `visual` (arahan
sutradara). Output divalidasi zod + aturan (hook di awal, penutup di akhir, jumlah babak, panjang narasi); kalau
melanggar, Claude diminta memperbaiki sendiri. Kata kunci/efek suara yang tidak benar-benar diucapkan dibuang.
Naskah disimpan tanpa ajakan follow; kalimat follow dari config baru dipasang setelah kalimat penutup saat videonya
dibuat. Naskah yang diedit di dashboard dicek ulang: struktur yang rusak (urutan hook/penutup, jumlah babak, scene
brand) memblokir pembuatan video, sedangkan panjang narasi, kata kunci/efek suara yang tidak diucapkan, dan ajakan
follow yang ikut diketik hanya jadi peringatan.

**Narasi.** Badan narasi (semua babak sampai kalimat penutup) disintesis dalam satu request (`src/pipeline/voice/`),
jadi intonasinya menyambung seperti satu take. Ajakan follow dibacakan terpisah — atau diambil dari slogan terkunci —
lalu digabung sesudah jeda tetap 0,4 detik, dengan kenyaringan disamakan ke badan narasi dan hening berlebih di awal
dipangkas. Timing kata berasal dari provider (Edge: word boundary, ElevenLabs: timing per karakter) atau, untuk
Gemini, dari Whisper lokal yang dicocokkan ke kata naskah. Rekaman dipotong per babak di tengah jeda, dan tiap babak
diberi napas ±0,25 detik sebelum babak berikutnya. Take tahap Suara disimpan beserta timing ini, jadi tahap Video
tidak memanggil TTS lagi.

**Animasi custom (agent).** Pipeline menulis `output/<id>/visual/BRIEF.md` berisi naskah, arahan visual, frame tiap
kata dan efek suara, aturan sutradara, dan aturan teknis, lalu menjalankan Claude Code di root proyek dengan
`--permission-mode dontAsk` + izin terbatas: baca file proyek (kecuali `.env` dan `data/` yang berisi token),
tulis/edit **hanya** `output/<id>/visual/**`, jalankan typecheck folder itu dan
`npx tsx src/cli/index.ts stills <id> <frame,…>`. Claude menulis `Visual.tsx` dengan kit di `src/remotion/agent/`
(maskot, dunia, kamera, anotasi), merender still, melihatnya, dan memperbaiki. Pipeline lalu memvalidasi ulang
(typecheck + render still tengah setiap beat); kalau gagal, sesi Claude dilanjutkan dengan pesan error (maks. 2
putaran) sebelum fallback ke template. Kalau waktu atau kuota habis di tengah jalan, `Visual.tsx` terakhir tetap
dipakai selama lolos validasi. Karena semua visual berupa kode, kamu juga bisa mengedit `Visual.tsx` sendiri lalu
`npm run rerender -- <id>`. Dengan omp tidak ada izin per-folder (semua tool auto-approve).

**Render & audio.** `@remotion/renderer` dengan `publicDir` per video; visual 3D memakai `chromiumOptions.gl =
"angle"`. Setelah render, audio dinormalkan ke −14 LUFS dengan ffmpeg bawaan Remotion (gambar tidak di-encode ulang).

**Contoh di Remotion Studio.** `npm run studio` membuka contoh scene template; `npm run studio:agent` membuka contoh
animasi custom yang dibaca Claude sebelum menulis Visual.tsx-nya sendiri.

**Posting.** `src/pipeline/publish.ts` memposting ke platform yang dipilih satu per satu; hasil tiap platform
(tayang, draft TikTok, atau gagal + pesannya) disimpan di `posts` pada `data/history.json`, jadi platform yang gagal
bisa diulang tanpa memposting dobel yang lain. Token YouTube (1 jam) dan TikTok (2 jam) diperbarui otomatis;
refresh token TikTok yang selalu berganti langsung disimpan.

**Dashboard.** `npm run ui` menjalankan server HTTP di `localhost` saja. Halaman statis di `src/ui/web/` memanggil
API JSON (`src/ui/routes.ts`); perubahan dikirim live lewat Server-Sent Events. Proses panjang dijalankan sebagai
perintah CLI terpisah (`script`, `take`, `slogan`, `make --draft`, `upload`, `rerender`, …) yang lognya dialirkan ke
browser. Naskah dibaca dan disimpan lewat `/api/drafts` (`src/pipeline/drafts.ts`); tahap Suara memakai
`/api/voices`, `/api/drafts/<id>/narration|takes|previews`, dan `/api/slogan` (`src/ui/narration-api.ts`). Request
yang mengubah data wajib membawa header khusus dashboard dan ditolak kalau datang dari situs lain.

## 11. Troubleshooting

| Gejala | Solusi |
| --- | --- |
| `Claude Code maupun omp tidak ditemukan` | Install Claude Code (`irm https://claude.ai/install.ps1 \| iex`) lalu `claude` → login, atau isi `CLAUDE_BIN`/`OMP_BIN` di `.env` |
| `Claude Code error (...)` / `You've hit your 5-hour limit` | Kuota subscription habis atau belum login. Naskah/narasi yang sudah jadi tidak hilang: video dirender dengan template, dan setelah kuota pulih `npm run rerender -- <id> --engine agent` membuat animasi 3D-nya untuk naskah yang sama |
| "Animasi custom gagal, dirender dengan template" | Lihat `output/<id>/visual/` (BRIEF, Visual.tsx, stills) dan log, lalu `npm run rerender -- <id> --engine agent` (membuat Visual.tsx kalau belum ada); naikkan `llm.agentTimeoutMinutes` bila sering timeout |
| Render 3D hitam/error WebGL | Update driver GPU; render memakai ANGLE |
| Suara terdengar "robot" / logat aneh | `npm run voice`, pilih suara lain; untuk hasil paling natural isi `GEMINI_API_KEY` atau `ELEVENLABS_API_KEY` |
| Handle dibaca aneh di akhir video | Isi `account.handleSpoken` (cara mengucapkannya, mis. `"fakta kecil"`) |
| `ElevenLabs: …` / `Gemini TTS: …` | Pesannya menyebut penyebab (key salah, kuota, voice tidak ada). Dengan `voice.provider: "auto"` video tetap jadi dengan suara Edge dan ditandai perlu review |
| Narasi gagal total | Edge TTS (layanan tidak resmi) sedang bermasalah; video tetap jadi tanpa suara dan ditandai perlu review |
| Take ditandai **basi** / "Take … sudah tidak cocok dengan naskah" | Narasi atau ajakan follow diubah sesudah take direkam. Rekam take baru di tahap Suara (take lama tetap bisa didengar untuk perbandingan) |
| Penutup tiap video terdengar beda | Kunci slogan untuk suara itu (tahap Suara → Slogan penutup, atau `npm run slogan`); take yang sudah direkam tetap memakai penutup lamanya |
| "Instagram tidak mengizinkan video ini diunduh tanpa login" | Ekspor cookies instagram.com dari browser yang sudah login (format Netscape) lalu isi `INSTAGRAM_COOKIES_FILE` di `.env`. Video dari akun privat tetap tidak bisa dipakai |
| "Video tidak bisa dibuka" (video referensi) | Link salah, videonya sudah dihapus, atau akunnya privat. Salin ulang link dari tombol **Bagikan → Salin link** |
| Video referensi hanya ditranskripsi Whisper (tanpa terjemahan/isi gambar) | `GEMINI_API_KEY` belum diisi, atau Gemini sedang sibuk (pesannya muncul di log). Naskahnya tetap ditulis; Claude yang menerjemahkan |
| Slogan terkunci tidak dipakai | Teks `account.cta`/`handleSpoken` berubah, atau take memakai suara lain (slogan dikunci per suara). Rekam dan kunci slogan baru |
| Video lama tidak bisa `rerender`/`preview` | Video yang dibuat sebelum format "bikin dari nol" memakai kontrak lama; `video.mp4`-nya tetap bisa diupload, untuk versi baru buat ulang dengan `npm run make` |
| `Token ... kedaluwarsa` (code 190) | Hubungkan ulang Instagram (dashboard → Akun, atau `npm run ig:setup`) |
| Error izin (code 10/200) | Pastikan 5 permission di langkah 5 dicentang dan Page terhubung ke akun IG. Kalau akses Page kamu didapat lewat Business Manager / Meta Business Suite, tambahkan juga izin `ads_management` dan `ads_read` (syarat Meta), lalu `npm run ig:setup` lagi |
| `Paid partnership` ditolak | Akun belum eligible branded content → set `instagram.paidPartnershipLabel` ke `false` (disclosure tetap ada di caption) |
| Status `ERROR` saat proses video | Cek `video.mp4` bisa diputar; render ulang dengan `npm run make` |
| YouTube: "Izin YouTube sudah kedaluwarsa atau dicabut" setiap ±7 hari | OAuth consent screen masih *Testing* → Google Auth Platform → Audience → **Publish app**, lalu Hubungkan ulang |
| YouTube: `accessNotConfigured` | YouTube Data API v3 belum diaktifkan di project Google Cloud itu |
| YouTube: kuota upload habis (`uploadLimitExceeded` / `quotaExceeded`) | Batas gratis 100 upload/hari per project; coba lagi besok |
| TikTok: `redirect_uri` tidak cocok saat login | Redirect URI di Login Kit (Desktop) harus persis sama dengan yang ditampilkan dashboard, termasuk port dan `/` di akhir |
| TikTok: `scope_not_authorized` | Tambahkan Content Posting API + scope `video.upload` di app/sandbox TikTok, Apply changes, lalu Hubungkan ulang |
| TikTok: `spam_risk_too_many_pending_share` | Sudah ada 5 draft menunggu dalam 24 jam; selesaikan atau hapus draft di aplikasi TikTok dulu |
| Draft TikTok tidak muncul | Buka Kotak masuk aplikasi TikTok (notifikasi sistem), pastikan akun yang login sama dengan target user sandbox; klik **Cek status** di dashboard |
| `npm run ui`: port sudah dipakai | Dashboard mungkin sudah berjalan; atau pakai `npm run ui -- --port 4500` (daftarkan juga redirect URI TikTok dengan port itu) |

## 12. Catatan

- **Fakta**: Claude diminta memverifikasi lewat web search dan mencantumkan sumber di `script.json`; tetap cek
  video yang ditandai `perlu review` sebelum diposting.
- **Pemakaian subscription**: engine agent jauh lebih "mahal" (sesi agent panjang) dibanding template. Kalau kuota
  sering habis, set `video.engine` ke `template` untuk autopilot dan pakai agent untuk video pilihan, atau turunkan
  `video.targetSeconds`.
- **Remotion** gratis untuk individu & perusahaan ≤ 3 orang; di atas itu butuh company license (remotion.pro).
- **Edge TTS** memakai layanan Read Aloud Microsoft Edge (tidak resmi, gratis); bisa berubah sewaktu-waktu.
- **Gemini TTS & ElevenLabs** mengirim teks narasi ke layanan masing-masing; cek ketentuan pemakaian komersial
  dan kuotanya.
- Batas API: Instagram 100 post / 24 jam (dicek sebelum upload), YouTube 100 upload / hari per project Google Cloud,
  TikTok 5 draft menunggu / 24 jam. Semuanya gratis.
- TikTok menolak konten berwatermark aplikasi pihak ketiga; video ini hanya memuat handle akunmu sendiri.
