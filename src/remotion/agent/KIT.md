# Visual kit v2 (engine agent) — gaya "bikin dari nol"

Kamu menulis `output/<id>/visual/Visual.tsx` yang mengekspor `export const Visual = (props: VisualProps) => …`.
Pipeline membungkusnya dengan `makeAgentRoot(Visual)`: Visual digambar layar penuh (1080×1920, 30 fps) **di bawah**
overlay bersama — scrim atas, header babak (kicker + judul + kotak istilah), caption kata-per-kata, badge brand,
kartu follow — dan audio (narasi, musik, SFX). Kamu **tidak** menggambar header, caption, atau kartu follow.

**Baca dulu contoh utuhnya:** `src/remotion/agent/examples/JalanRaya.tsx` (40 detik, 5 babak). Katalog pose/ekspresi
maskot + potongan dunia + kosakata overlay: komposisi `KitSheet` (frame 0–3, 10–15) di `examples/entry.tsx`.

```ts
import { Stage3D, Character, poseAt, expressionAt, wordFrame, sfxFrame, Callout, Chip, Burst, NATURE, type VisualProps } from "../../../src/remotion/agent/kit";
```

## 1. Aturan sutradara (wajib)

1. **Satu dunia yang berevolusi.** Satu `Stage3D`, satu lokasi, dari frame 0 sampai akhir. Tiap babak MENGUBAH dunia
   yang sama (parit → sungai → selat; jalan tanah → batu → aspal), bukan pindah ke ilustrasi baru. Simpan keadaan
   dunia sebagai fungsi murni `duniaPada(frame, t)` yang dipakai geometri, maskot, dan overlay.
2. **Maskot memerankan tiap kalimat.** "Kamu" = `Character`. Di setiap kalimat ia melakukan sesuatu (menaruh,
   mendorong, naik motor, terpeleset, menunjuk, bersorak) dengan ekspresi yang berganti. Jangan pernah hanya berdiri.
3. **Tiap kata kunci = perubahan yang terlihat tepat di frame katanya.** Ikat ke `wordFrame(...)`; benturan/aksi yang
   punya suara ikat ke `sfxFrame(...)` (lihat `beat.sfx`). Jangan pakai angka frame mati.
4. **Pola babak:** masalah (langit mendung/merah, maskot cemas, chip ✗/⚠, burst) → solusi (maskot bekerja, panah
   biru, benda baru masuk dengan `drop`+`squash`) → nama (callout di benda/lapisannya + chip ✓ tepat di SFX "ding").
5. **Kamera tidak pernah diam.** 3–6 `shots` per babak: dorong masuk, tarik mundur, close-up wajah, potongan bawah
   tanah (cutaway), potong (`cut: true`) saat ganti aksi. Goyangan genggam sudah otomatis.
6. **Anti-kaku:** benda masuk dengan `pop`/`drop`+`squash`, gerak besar diawali `anticipate`, benturan diberi
   `shake` + `jolt` kamera + `Puffs`. Pose berganti lewat `poseAt` (sudah overshoot).
7. **Merah = masalah/beban, biru = solusi/aliran, hijau ✓ = berhasil.** Konsisten di `ForceArrow`, `Arrow`, `Chip`.
8. **Tidak ada rentang > 1,5 detik tanpa perubahan yang terlihat**, dan **frame 0 sudah di tengah aksi** (bukan
   layar kosong / fade-in).
9. **Akhir:** sebelum `followCardFrom` maskot merayakan (burst "SELAMAT!", lompat, konfeti); mulai `followCardFrom`
   kartu follow menutup tengah layar → kamera mundur lebar & dunia tetap hidup pelan (kendaraan lewat, melambai).
10. Teks di layar hanya lewat overlay kit (callout HURUF BESAR 1–3 kata, chip 1–3 kata, burst 1 kata). Jangan
    mengulang isi caption. Jangan meniru maskot/brand kanal lain.

## 2. Zona layar (1080×1920) — `ZONES`

| zona | y | isi |
| --- | --- | --- |
| header | 220–400 | kicker + judul (overlay). Di atas y 470 ada scrim sewarna tema: jangan taruh wajah/benda penting di y < 400 |
| panggung | 400–1230 | subjek, aksi, overlay kit |
| caption | 1230–1480 | caption kata-per-kata TANPA kotak → latar di sini harus tenang (tanah, rumput, air), tanpa teks/wajah |
| UI Instagram | > 1500 | hanya lanjutan latar (tanah potongan, lantai) |
| kartu follow | 380–1240 mulai `followCardFrom` | tengah layar tertutup kartu; overlay kit hilang otomatis sebelum itu |

`lookAt` kamera jatuh di y 960, padahal pusat panggung y≈815 → **bidik sedikit di bawah pusat subjek**.
Callout/Chip/Burst/StatCard/Arrow otomatis digeser keluar dari band header & caption dan dari tepi layar.

## 3. VisualProps & Beat

| field | isi |
| --- | --- |
| `script` | `VideoScript` (scene: `voiceover`, `visual` = arahan sutradara, `kicker`, `title`, `term`, `keywords`, `sfx`) |
| `beats` | satu `Beat` per scene: `index`, `type`, `from`, `durationInFrames`, `voiceover`, `visual`, `kicker`, `title`, `term`, `keywords`, `words[] {text, frame, endFrame}`, `sfx[] {sound, frame}` — semua frame ABSOLUT |
| `durationInFrames` | total video |
| `followCardFrom` | frame absolut kartu follow muncul (di dalam beat `cta`) |
| `locale`, `palette`, `brand` | `"id-ID"`, warna tema (`accent accent2 good bad text …`), `BrandStyle \| null` |

`useCurrentFrame()` di Visual = frame absolut. Jangan bungkus Visual dengan `<Sequence>`.
Beat `brand`: overlay menaruh badge brand di y≈380–620 → tampilkan produk secara generik di bawahnya, jangan gambar logo.

## 4. Kit — semua export

### Waktu & sinkron
| export | contoh |
| --- | --- |
| `getBeat(beats, n \| type)` | `const cta = getBeat(beats, "cta");` (error bila tidak ada) |
| `wordFrame(beats, n \| type, needle, fallback?)` | `wordFrame(beats, 1, "lumpur")` — frame kata diucapkan; tanpa beda kapital/tanda baca, kata terakhir cukup awalan, frasa boleh. **Kena kemunculan PERTAMA** → kata yang berulang pakai frasa: `"Jadi tanahnya"`, `"biar air"` |
| `sfxFrame(beats, n \| type, sound, nth?, fallback?)` | `const krek = sfxFrame(beats, 2, "crack");` — tempat benturan mendarat |
| `beatAt(beats, frame)` | `const { beat, local, progress } = beatAt(beats, frame);` |
| `ramp(frame, from, to, easing?)` | `ramp(frame, f, f + 12)` → 0..1 clamped |
| `keyframes(frame, [[f, v], …], easing?)` / `keyframesVec3` | `keyframes(frame, [[a, 0], [b, 1.2]])` |
| `lerp`, `lerpVec3`, `clamp01` | `lerp(0.2, 1, t)` |
| `EASE` | `linear in out inOut soft snap outBack inBack inOutBack bounce elastic` |

### Gerak (fungsi murni dari frame)
| export | contoh |
| --- | --- |
| `pop(frame, at, bounce?)` | `scale={pop(frame, f)}` — muncul 0→1 dengan overshoot |
| `settle(frame, at, from, to, bounce?)` | `settle(frame, f, 0, 0.4, 0.5)` — pegas ke nilai baru |
| `stagger(frame, at, index, gap?)` | `scale={stagger(frame, f, i, 3)}` — barisan muncul berurutan |
| `pulse(frame, at, frames?)` | `1 + pulse(frame, f, 8) * 0.2` — tonjolan 0→1→0 |
| `shake(frame, at, amp?, frames?, seed?)` | `x + shake(frame, krek, 0.1, 14, 0)` — getar teredam |
| `wobble(frame, period?, amp?, phase?)` | `rotation-z={wobble(frame, 50, 0.05)}` — ayunan terus-menerus |
| `squash(frame, at, amount?, frames?)` | `<group scale={squash(frame, land)}>` — gepeng saat mendarat lalu membal |
| `anticipate(frame, from, to, back?)` | `lerp(a, b, anticipate(frame, f, f + 20))` — ancang-ancang → melesat → lewat sedikit |
| `drop(frame, land, height?, frames?)` | `y + drop(frame, sfxFrame(beats, 1, "click"), 4)` — MENDARAT tepat di frame `land` |
| `hop(frame, at, height?, frames?)` | `y + hop(frame, f, 0.5)` — lompat parabola |
| `travel(frame, [[f, [x,y,z]], …], easing?)` | `const w = travel(frame, [[a, P], [b, Q]]);` → `position`, `heading` (rotationY), `moving`, `distance` (roda: `distance / 0.21`) |
| `mixColor(a, b, t)` | `mixColor(NATURE.path, NATURE.mud, basah)` |

### Panggung & kamera
| export | contoh |
| --- | --- |
| `<Stage3D shots overlay? …>` | `<Stage3D shots={shots} overlay={<Catatan />} overcast={hujan} jolt={shake(frame, f, 0.12)}>…3D…</Stage3D>` — langit krem + kabut jarak + matahari berbayang lembut. Opsi: `fov` (32), `drift` (1; 0 = mati), `sky=[atas, cakrawala]`, `haze=[mulai, penuh] \| false`, `sun`, `sunIntensity`, `shadowArea`, `flat` |
| `Shot` | `{ at: f, position: [2, 1, 9], lookAt: [0, 0.6, 1], fov?: 30, ease?: EASE.out, cut?: true }` — kamera TIBA di shot pada `at`; antar shot selalu bergerak; `cut` = potong langsung |
| `useStage()` | `const { project, camera, cuts } = useStage();` di dalam `overlay` → `project([x,y,z])` = `{ x, y, depth, visible }` (lihat `Label` di `examples/KitSheet.tsx`) |
| `cameraAt(frame, shots, fov?, drift?)`, `makeProjector(state)` | matematika kamera yang sama, di luar React |

Rumus framing (potret itu SEMPIT): piksel per unit di jarak `d` = `3580/d` (fov 30) atau `3140/d` (fov 34); lebar
layar ≈ `0.30·d` (fov 30), `0.34·d` (fov 34). Maskot berdiri utuh (1.9 unit) di antara header dan caption butuh
`d ≥ 9`. Kamera sedikit serong (5°) sudah menggeser titik hilang ke tepi layar.

### Maskot
| export | contoh |
| --- | --- |
| `<Character …>` | `<Character position={[0, 0, 1]} rotationY={0.6} pose={poseAt(frame, …)} expression={expressionAt(frame, …)} look={[2, 1, 0]} />` — menghadap +Z, origin = telapak kaki, tinggi ±1.9. Opsi: `rotation` (jungkir balik), `scale`, `colors` (`skin hair top pants shoes hat`), `hat="helm"`, `headTurn`, `squash`, `blob`, `idle`, `seed`, `handL`/`handR` (benda di tangan) |
| pose | `stand walk crouch sit ride push carry point cheer shrug fall faceplant wave think` (`POSES`, `PoseName`) |
| `poseAt(frame, keys, blend?)` | `poseAt(frame, [[0, "stand"], [f1, "crouch"], [f2, "cheer", 6]])` — tiap key MULAI di frame-nya, selesai `blend` frame (default 10) dengan overshoot |
| pose custom | `{ ...POSES.ride, armL: POSES.cheer.armL }`, `mixPose(POSES.stand, POSES.fall, 0.6)`, `walkPose(walkPhase(frame), 1.3)` |
| ekspresi | `smile happy worried strain shock sad` (`FACES`, `ExpressionName`) |
| `expressionAt(frame, keys, blend?)` | `expressionAt(frame, [[0, "smile"], [krek - 1, "shock", 2], [krek + 20, "sad"]])` |
| `mixFace`, `Pose`, `Face`, `CHARACTER_COLORS`, `CHARACTER_HEAD_Y`, `WALK_SPEED` | tipe & konstanta (anchor callout di kepala: `y + CHARACTER_HEAD_Y`) |

Maskot sudah bernapas, berkedip, dan berayun sendiri. `walk`: geser posisi ±`WALK_SPEED` unit/frame (atau pakai
`travel`). `ride`: taruh sebagai anak `<Scooter>`. `sit`: pinggul 0.4 di atas `position`.

### Dunia (R3F, di dalam Stage3D)
| export | contoh |
| --- | --- |
| `NATURE` | palet alam: `grass path topsoil soil mud water wood bamboo stone gravel concrete steel asphalt roadLine wall roof load fix warn ok ink …` — pakai ini, bukan hex acak |
| `<Clay color smooth? />` | `<mesh castShadow><boxGeometry args={[1, 1, 1]} /><Clay color={NATURE.wood} /></mesh>` — material clay matte low-poly |
| `<Ground>` | `<Ground position={[0, 0, -197]} size={[400, 400]} cutaway />` — lempeng rumput; `cutaway` = muka +Z menampilkan lapisan tanah (`layers`, `pebbles`) untuk shot bawah tanah |
| `<Water>` | `<Water position={[0, -0.4, 0]} size={[8, 40]} ripples={[{ x: 0, z: 2, from: f }]} />` |
| `<Grass>` | `<Grass position={[-6, 0, -5]} area={[8, 14]} count={500} keep={(x, z) => Math.hypot(x, z) > 2} />` |
| `<Tree>` `<Rock>` `<Cloud>` | `<Tree position={[3, 0, -9]} kind="pine" scale={1.3} seed={2} />` · `<Rock scale={[80, 30, 40]} color={NATURE.grassDark} />` (bukit jauh) |
| `<House>` `<Fence>` | `<House position={[3, 0, -4]} kind="warung" rotationY={-0.5} />` · `<Fence from={[-3, 2]} to={[3, 2]} />` |
| `<Strip>` | `<Strip from={[0, -40]} to={[0, 3]} width={2.6} color={NATURE.asphalt} reveal={t} dashes={{ length: 1, gap: 1 }} />` — jalan/papan/rel |
| `<Scooter>` | `<Scooter position={p} rotationY={h} wheelSpin={d / 0.21}><Character pose="ride" blob={false} /></Scooter>` |
| `<ForceArrow>` | `<ForceArrow from={[0, 3, 0]} to={[0, 1, 0]} kind="load" grow={pop(frame, f)} />` (merah) · `kind="fix"` (biru) |
| `<Puffs>` | `<Puffs at={[0, 0.1, 1]} from={krek} color={NATURE.mud} gravity={1} rise={1.4} />` — debu/asap (`gravity` 0) atau cipratan/serpihan/konfeti |
| `<Rain>` | `<Rain position={[0, 0, 1]} area={[16, 20]} strength={hujan} />` + `overcast={hujan}` di Stage3D |
| `<BlobShadow>` | `<BlobShadow position={[x, 0, z]} radius={0.5} />` — bayangan kontak untuk benda melayang |
| `<Instances>` | `<Instances count={40} animated place={(i) => ({ position: [i, 0, 0], scale: 0.3, color: "#fff" })}><boxGeometry /><Clay color="#ffffff" /></Instances>` — banyak salinan, satu draw call |

Benda khusus topik (alat, kendaraan, bangunan) rakit sendiri dari primitif + `Clay`, 5–15 mesh per benda (lihat
`Tamper`/`Roller` di contoh). Tanpa drei, tanpa tekstur gambar, tanpa model eksternal.

### Overlay 2D (di prop `overlay` Stage3D)
Semua menerima `at` = titik 3D `[x, y, z]` (menempel ke benda) atau layar `{ x, y }`, `from` (frame muncul), `to?`
(frame mulai hilang, memudar 6 frame; bila kamera `cut` saat memudar, overlay langsung hilang → cukup tulis
`to={frameCut - 1}`), `dx`/`dy` (geser piksel).

| export | contoh |
| --- | --- |
| `<Callout>` | `<Callout at={[0.7, -0.15, 3]} text="lapis pondasi" from={f} to={g} dx={150} dy={-200} />` — label kapital + garis + titik |
| `<Chip>` | `<Chip at={[0, 2.4, 1]} kind="bad" text="selip" from={f} to={g} />` — `ok` ✓ · `bad` ✗ · `warn` ⚠ · `info` → |
| `<Burst>` | `<Burst at={[0, 1.5, 1]} text="KREK!" from={krek} to={krek + 30} />` — kata komik; opsi `color`, `fontSize`, `tilt` |
| `<StatCard>` | `<StatCard at={{ x: 780, y: 560 }} label="Burj Khalifa" value={828} unit="m" from={f} />` — angka dihitung naik |
| `<Arrow>` | `<Arrow start={[0.8, 0.9, 3]} end={[1.6, 0.1, 3]} kind="fix" bend={-0.3} from={f} />` — panah 2D melengkung |
| `ZONES`, `FONT_STACK`, `EMOJI_STACK` | konstanta zona & font untuk overlay custom |

## 5. Resep

```tsx
// Benda jatuh & mendarat TEPAT di SFX, dengan squash + debu + guncangan kamera
const land = sfxFrame(beats, 2, "thud");
<group position={[x, drop(frame, land, 4), z]} scale={squash(frame, land)}>…</group>
<Puffs at={[x, 0.1, z]} from={land} />            // dan di Stage3D: jolt={shake(frame, land, 0.12)}

// Maskot berjalan ke titik lalu bereaksi
const w = travel(frame, [[a, [-2, 0, 1]], [a + 24, [0, 0, 1]]]);
<Character position={w.position} rotationY={w.moving ? w.heading : 0.4}
  pose={poseAt(frame, [[a, "walk"], [a + 24, "stand", 6], [krek - 1, "fall", 3]])}
  expression={expressionAt(frame, [[a, "smile"], [krek - 1, "shock", 2]])} />

// Cutaway: kamera turun ke muka potongan Ground (z = tepi +Z), callout di lapisannya
{ at: f, position: [2.3, 0.85, 10.7], lookAt: [0, 0.27, 3], fov: 30 }
```

## 6. Performa (target ≤ 3 detik render per detik video)

Patokan: contoh JalanRaya (40 detik, ±150 mesh + 940 helai rumput + hujan) = ±2,2 detik render per detik video
(termasuk bundling), sampai ±3 saat mesin sibuk.

- < 250 mesh terlihat; benda berulang (> 8 salinan) lewat `Instances`/`Grass`, bukan `.map` mesh.
- `Grass` total ≤ ±1200 helai, `Rain` ≤ 300, segmen radial ≤ 16, ikosahedron detail ≤ 2.
- Satu lampu bayangan (milik Stage3D). Jangan tambah `castShadow` pada lampu lain, postprocessing, atau
  `meshPhysicalMaterial`/transmission. Transparan: `transparent opacity depthWrite={false}`.
- Geometri custom (`ExtrudeGeometry`, `LatheGeometry`) buat sekali dengan `useMemo`.
- Jangan render komponen yang belum/sudah lewat waktunya (`frame < f ? null : …`).

## 7. Determinisme

- Dilarang: `Math.random()`, `Date`, `performance.now()`, `setTimeout`, CSS `animation`/`transition`, `useFrame`,
  state yang berubah antar render. Remotion merender frame acak-urut di beberapa tab paralel.
- Acak → `random("seed-" + i)` dari `remotion`. Semua nilai dihitung dari `useCurrentFrame()` + `beats`.
- Aset hanya lewat `staticFile(...)`; tidak ada fetch jaringan.

## 8. Gotcha yang sudah diverifikasi (three r187, R3F 9, @remotion/three 4.0.543)

- Selalu pakai `Stage3D` (membungkus `ThreeCanvas` dengan width/height eksplisit). `useCurrentFrame()` bekerja di
  dalam canvas; context React buatanmu sendiri JANGAN diandalkan di dalam canvas — oper lewat props.
- Update imperatif (ref, `setMatrixAt`, atribut geometri) HARUS di `useLayoutEffect`: ThreeCanvas menggambar frame
  di `useEffect`, jadi `useEffect` terlambat satu frame.
- `PCFSoftShadowMap` sudah dihapus di three r182+ → Stage3D memakai `shadows="percentage"` + `shadow-radius`.
  Benda: `castShadow`; lantai: `receiveShadow`.
- Stage3D default `flat` (tanpa tone mapping) supaya warna `NATURE` tampil apa adanya; warna terang (> #f0) di
  bawah matahari bisa "terbakar" → turunkan sedikit.
- `look` pada `Character` memakai `position`/`rotationY` miliknya sendiri; bila karakter ada di dalam `<group>`
  yang diputar/digeser (mis. anak `<Scooter>`), pakai `headTurn`.
- Tetes `Rain` di dekat lensa otomatis dibuang; partikel buatanmu sendiri jangan lewat < 3 unit dari kamera.
- Muka potongan `Ground` ada di z = `position.z + depth/2`. Benda yang harus terlihat di potongan (lapisan jalan,
  pipa, pondasi) tonjolkan 0.02–0.05 di depannya supaya tidak z-fighting.
- Warning konsol `THREE.Clock … deprecated` berasal dari R3F dan aman. Render selalu `--gl=angle`.
- Bundling harus dijalankan dari root proyek (dari folder lain: `React is not defined`).

## 9. Alur kerja cepat (video 90–130 detik, 8–12 babak)

Susunan file di `output/<id>/visual/`:

```
Visual.tsx      Stage3D + shots + komposisi <Scenery/> <World/> <Hero/> <Notes/>
world.ts        konstanta posisi, `timeline(props)` (semua wordFrame/sfxFrame bernama), `worldAt(frame, t)`
Scenery.tsx     pemandangan diam (Ground, Grass, Tree, House, Cloud)
World.tsx       benda yang berevolusi, membaca `worldAt`
props.tsx       benda khusus topik (alat, kendaraan)
Hero.tsx        maskot: satu cabang `if (frame < t.bN)` per babak
shots.ts        daftar Shot per babak
Notes.tsx       overlay per babak (Callout/Chip/Burst/Arrow/StatCard)
```

1. Baca `timeline.json`/BRIEF: catat kata kunci & SFX tiap babak → tulis `timeline()` dulu (±5 momen per babak).
2. Tentukan dunia & 3–4 tahap evolusinya; tulis `Scenery` + `World` dengan `worldAt`. Render still frame 0.
3. Tulis `Hero` babak demi babak (salin pola contoh: bekerja → masalah → solusi → menunjuk/bersorak).
4. Tulis `shots` (3–6 per babak) memakai rumus framing, lalu `Notes`.
5. Still di tengah tiap babak + tepat sesudah tiap SFX; perbaiki; baru render penuh.

## 10. Review

```
npx tsx src/cli/index.ts stills <id> 0,45,120,200,…
```

Hasil: `output/<id>/visual/stills/f<frame>.png`. LIHAT tiap PNG dan periksa:

- Maskot utuh di y 400–1230, wajahnya terbaca (tidak tertutup alat, tidak menunduk membelakangi kamera).
- Callout/chip/burst tidak menimpa wajah maskot: arahkan `dx`/`dy` ke sisi benda yang kosong (dinding, langit, tanah).
- Tidak ada wajah/teks/benda penting di band header (y < 400) dan caption (y 1230–1480).
- Tiap babak: ada masalah yang terlihat, solusi yang terlihat, callout nama, dan minimal satu chip/burst.
- Dua still berjarak 1,5 detik tidak boleh terlihat sama.
- Benturan/burst muncul di frame SFX-nya (still di `sfxFrame` + 2).
