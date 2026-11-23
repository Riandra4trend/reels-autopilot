# Musik latar

Setiap video memilih satu file dari folder ini secara acak dan memutarnya berulang di bawah narasi.

- `bed-ceria.wav` — bed bawaan (marimba ringan, 38,4 detik, loop mulus). Dibuat dengan kode khusus untuk proyek ini,
  jadi bebas dipakai tanpa atribusi.
- Mau ganti? Taruh file musikmu sendiri (`.mp3`, `.m4a`, `.aac`, `.wav`, `.ogg`) dan hapus yang tidak dipakai.
  Sumber aman: YouTube Audio Library, Pixabay Music, atau musik yang lisensinya kamu punya.
- Folder kosong = video tanpa musik (narasi + efek suara tetap ada).

Level musik tidak perlu diatur per file: pipeline mengukur kenyaringan tiap track dan narasinya, lalu menaruh musik
`video.musicLevelDb` dB di bawah narasi (default `-18`; `-12` lebih terasa, `-24` nyaris tak terdengar).

Video yang diposting lewat API **tidak bisa** memakai library musik Instagram, jadi musik harus sudah tertanam di
file video.
