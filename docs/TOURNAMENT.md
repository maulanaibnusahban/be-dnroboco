# Aturan dan lifecycle kompetisi

[Kembali ke README backend](../README.md)

## Daftar isi

- [Pendaftaran, verifikasi dan kehadiran](#pendaftaran-verifikasi-dan-kehadiran)
- [Pembentukan grup dan klasemen](#pembentukan-grup-dan-klasemen)
- [Pembentukan playoff](#pembentukan-playoff)
- [Jadwal dan penugasan](#jadwal-dan-penugasan)
- [Soccer Bot](#soccer-bot)
- [Sumo Bot](#sumo-bot)
- [Riwayat dan integritas](#riwayat-dan-integritas)

## Pendaftaran, verifikasi dan kehadiran

```mermaid
stateDiagram-v2
  [*] --> PENDING: pendaftaran diterima
  PENDING --> APPROVED: persetujuan dan tiket
  PENDING --> REJECTED: penolakan
  REJECTED --> PENDING: peninjauan kembali
  REJECTED --> APPROVED: persetujuan
  APPROVED --> PENDING: sebelum check-in
  APPROVED --> REJECTED: sebelum check-in
```

1. Pendaftaran publik memerlukan tim dan 1–5 anggota dengan tepat satu ketua. Controller memvalidasi bentuk input dan berkas. Layanan memeriksa turnamen, konflik email akun staf, serta keunikan nama/email tim. Komunitas yang sama dapat dipakai ulang. Tim, anggota dan registrasi dibuat dalam transaksi. Approval merupakan proses pemeriksaan administratif. Status pembayaran direpresentasikan oleh `Registration.status` dan bukti, tanpa model transaksi pembayaran terpisah.
2. Panitia mengubah status registrasi. Saat pertama disetujui, backend menyimpan token acak tiket dan waktu verifikasi, kemudian mengirim notifikasi. Tim juga dapat membuka tiket melalui dasbor. Perubahan ke status lain sebelum hadir membersihkan tiket dan waktu verifikasi.
3. Pada check-in, backend mengunci baris registrasi disetujui yang memiliki token tersebut. `Attendance.isPresent` menjadi `true` dan menyimpan waktu serta staf pemindai. Pemindaian token yang sama setelah hadir mengembalikan catatan awal. Setelah check-in, status harus tetap `APPROVED`.

Berkas registrasi dilayani berdasarkan otorisasi. Aturan field dan format ada di [referensi API](API.md#tim-dan-registrasi).

## Pembentukan grup dan klasemen

| Format | Alur |
|---|---|
| `GROUP_STAGE` | Grup lalu hasil kompetisi dari penyelesaian laga grup |
| `SINGLE_STAGE` | Langsung playoff dari pendaftaran disetujui |
| `DOUBLE_STAGE` | Grup, kemudian playoff dari peringkat grup |

Grup dibuat dari registrasi `APPROVED` menurut kategori. Registrasi diurutkan berdasarkan waktu pendaftaran dan UID. Untuk `n` tim pada satu kategori, service membuat `ceil(n / 4)` grup dan membagikan tim berdasarkan sisa bagi indeks terhadap jumlah grup. Posisi anggota dalam grup menjadi seed. Pemanggilan ulang mengembalikan grup yang ada. Kehadiran merupakan alur terpisah dari seleksi grup.

Pada grup berisi `n` tim, generator membuat `n * (n - 1) / 2` pasangan. Generator memakai kendala unik pasangan tim pada grup. Pertandingan disiapkan dengan Best of grup. Selesainya laga menambah `matchPlay` dan poin kedua tim dalam satu transaksi. Pemenang mendapat 3, hasil seri memberi 1 per tim, dan kalah memberi 0. Total skor Soccer menjadi gol, kemasukan dan selisih gol. Sumo memakai knockout, knockout kebobolan dan selisih knockout. Agregat diambil dari log.

Urutan bersama `groupInclude` ialah poin turun, selisih gol turun, gol turun, selisih knockout turun, knockout turun, seed naik, dan UID naik. Pertandingan dalam tiap kategori menghasilkan kolom agregat yang sesuai. Dasbor tim mengurutkan metrik kategori saat menghitung posisi tim. Peringkat komunitas menjumlahkan poin grup dari tim yang disetujui. Tidak ada tie-breaker head-to-head di implementasi saat ini.

## Pembentukan playoff

Untuk format gabungan, service memeriksa setiap grup memiliki seluruh pasangan yang diharapkan dan semua laga itu selesai. Maksimal dua tim teratas per grup lolos. Para juara grup ditempatkan sebelum para runner-up grup dalam daftar unggulan. Untuk playoff langsung, daftar berasal dari registrasi `APPROVED` menurut waktu pendaftaran. Generator memisahkan kategori, membuang ID duplikat, dan memerlukan minimal dua tim pada satu kategori.

Ukuran bagan dibulatkan ke pangkat dua. Urutan unggulan menempatkan tim awal dan akhir pada slot yang berlawanan. Slot yang kosong menjadi BYE. Setelah semua sumber target selesai, satu tim saja langsung maju. Target tanpa tim dibatalkan. Dua tim berbeda menjadi laga `SCHEDULED` yang kemudian dapat ditugaskan.

```mermaid
flowchart LR
  S["Unggulan dan BYE"] --> U["Upper bracket"]
  U -->|"Pemenang maju"| U
  U -->|"Pihak kalah masuk lower"| L["Lower bracket"]
  L -->|"Pemenang maju"| L
  L -->|"Pihak kalah gugur"| X["Eliminasi"]
  U -->|"Pemenang upper"| F["Satu Grand Final"]
  L -->|"Pemenang lower"| F
  F --> C["Juara dan runner-up"]
```

Pada single elimination, hanya jalur upper dipakai dan laga upper terakhir menentukan peringkat. Pada double elimination, hasil menang dan kalah mengisi slot target sesuai konektor yang sudah dibuat. Kekalahan setelah masuk lower bracket mengeliminasi tim. Grand Final menentukan juara dalam satu laga dan dapat mengakhiri kompetisi untuk tim upper saat kekalahan pertamanya. Jika hanya ada dua unggulan, pemenang dan pihak kalah pada laga upper mengisi dua slot final tanpa ronde lower terpisah.

Best of upper, lower, dan Grand Final diambil dari pengaturan per fase. Field `defaultBestOf` dapat disimpan melalui API. Generator membaca pengaturan fase, termasuk `groupBestOf` untuk grup. Pembuatan playoff mengembalikan grafik yang telah disiapkan bila bracket sudah ada. Data hasil lama yang sudah dimainkan tetap dapat dibaca sebagai arsip. `competitionStatus` dihitung dari seluruh kategori yang relevan. Pada format grup saja, setiap kategori yang mempunyai laga grup dinyatakan selesai setelah semua pasangan yang diharapkan berstatus final. Pada playoff, hasil juara menjadi syarat penyelesaian kategori.

## Jadwal dan penugasan

```mermaid
flowchart TD
  A["Laga SCHEDULED dengan dua slot tim"] --> B{"Sumber selesai dan kategori cocok"}
  B -->|Belum| W["Menunggu"]
  B -->|Ya| C["Cari lapangan tersedia dengan wasit sesuai"]
  C --> D["Hitung slot bebas konflik dan durasi reservasi"]
  D --> E["Simpan waktu, lapangan, wasit dan audit"]
  E --> F{"Jadwal tiba dan sumber daya bebas"}
  F -->|Belum| W
  F -->|Ya| G["Siap untuk dimulai"]
  G --> H["Wasit yang ditugaskan atau admin memulai"]
```

**Penempatan otomatis.** Laga kandidat berstatus `SCHEDULED`, memiliki kedua tim, dan belum mempunyai reservasi lengkap atau penugasan yang valid. Service memproses menurut waktu pembuatan, label ronde, lalu UID. Ia memeriksa kedua tim berbeda dan cocok dengan kategori. Setiap fixture sumber harus selesai atau batal. Lapangan harus `AVAILABLE` dengan wasit aktif yang kategori dan penugasannya sesuai.

Untuk tiap lapangan yang memenuhi syarat, scheduler mencari awal bebas konflik dari batas turnamen, dengan `startAt` dari admin atau waktu saat ini sebagai awal pencarian bila lebih lambat. Reservasi mempertimbangkan laga terjadwal, berlangsung, dan selesai yang mempunyai slot pada sumber daya bersama. Durasi reservasi memakai dua durasi babak Soccer atau satu durasi ronde Sumo, dikalikan Best of, ditambah jeda pergantian default 2 menit. Slot yang melewati akhir turnamen ditinggalkan. Pilihan diurutkan menurut waktu mulai paling awal, jumlah beban lapangan terendah, lalu kode lapangan. Jika pilihan belum tersedia, fixture tetap perlu ditangani ketika sumber daya atau dependensi berubah.

**Penempatan manual dan start.** Admin dapat mengubah laga yang belum mulai. Operasi memeriksa overlap reservasi berdasarkan lapangan, wasit, dan kedua tim. Bentrok dapat diperiksa lintas turnamen karena sumber daya yang sama dapat muncul dalam beberapa jadwal. Perubahan lapangan atau kategori saat laga aktif dibatasi. Sebelum start, backend mengecek waktu jadwal sudah tiba dan menolak jika ada laga aktif lain yang memakai tim, lapangan atau wasit yang sama. Area operasi menampilkan `READY`, `UPCOMING`, `WAITING`, `ONGOING` atau `HISTORY` beserta alasan bila belum siap.

**Contoh empat lapangan development.** Jika slug turnamen lokal diset pada seeder, sistem menyiapkan pasangan `SC-01` dan `SC-02` untuk Soccer serta `SM-01` dan `SM-02` untuk Sumo. Wasit mendapat kategori dan lapangan sesuai data seeder. Jumlah lapangan dibaca dari tabel dan dapat disesuaikan admin. Lapangan yang sedang dipakai mempunyai availability turunan `OCCUPIED`. Status tersimpan terdiri dari `AVAILABLE`, `MAINTENANCE`, dan `INACTIVE`.

## Soccer Bot

Soccer menggunakan dua `MatchPeriod` per gim. Durasi `roundDurationSoccer` dibaca dari pengaturan saat gim dibuat. Default adalah 3 menit. Babak kedua menyalin durasi babak pertama. Arah waktu dan sisa jam diperoleh dari jam backend.

```mermaid
flowchart LR
  R["Wasit memulai gim"] --> P1["Babak 1 berjalan"]
  P1 -->|Waktu habis dan wasit menutup| H["Jeda antar babak"]
  H -->|Wasit memulai lagi| P2["Babak 2 berjalan"]
  P2 -->|Waktu habis dan wasit menutup| S["Hitung hasil gim"]
  S -->|Seri berlanjut| R
  S -->|Hasil akhir tersedia| F["Selesaikan laga"]
  P1 <-->|Jeda atau timeout| T1["Jam berhenti"]
  P2 <-->|Jeda atau timeout| T2["Jam berhenti"]
```

Jam menyimpan waktu bermain yang telah lewat dan jangkar `runningSince`. Pause membekukan akumulasi. Timeout mengatur `timeoutUntil` selama 60 detik. Setelah tenggat, pembacaan jam menghitung sisa waktu seolah jam lanjut sejak tenggat. Mutasi berikutnya menyelaraskan status persisten dan menulis kejadian akhir timeout. Babak dapat ditutup setelah sisa waktu nol. Peralihan babak kedua menunggu tindakan wasit.

Gol dan penalti tercatat pada babak serta waktu server. Pelanggaran dan kartu menjadi aktivitas tanpa menambah skor. Skor gim adalah agregat poin kedua babak. Di BO1, skor laga Soccer menampilkan poin aktual. Pada seri dengan beberapa gim, skor laga menampilkan banyak gim yang dimenangi. Detail menampilkan gol total secara terpisah. Riwayat lama tanpa `MatchPeriod` menampilkan kejadian yang ada tanpa menebak babak.

## Sumo Bot

Sumo memakai `MatchRound` tanpa `MatchPeriod`. Default durasi ronde adalah 5 menit melalui `roundDurationSumo`. Knockout pada ronde aktif langsung menentukan hasil ronde dan menginisialisasi ronde berikutnya bila hasil seri masih terbuka. Wasit juga dapat menyelesaikan ronde secara manual dari kontrol. Countdown Sumo di frontend berjalan di klien. API tetap mengatur penugasan, status ronde, skor seri, serta hasil yang tersimpan.

Pada kedua kategori, seri dapat berakhir bila tim mencapai `ceil(bestOf / 2)` kemenangan. Bila jumlah unit mencapai Best of, tim yang unggul menang. Pada grup, jumlah maksimum tersebut dapat menghasilkan seri. Jika playoff mencapai Best of tanpa keunggulan, seri tetap terbuka hingga hasil menentukan. Implementasi belum mempunyai alur otomatis adu penalti terpisah. Riwayat Sumo memakai ronde, pemenang ronde dan total kemenangan seri.

## Riwayat dan integritas

```mermaid
stateDiagram-v2
  [*] --> PENDING: slot playoff menunggu
  [*] --> SCHEDULED: fixture grup
  PENDING --> SCHEDULED: dua slot terisi
  PENDING --> FINISHED: BYE dengan satu tim
  PENDING --> CANCELLED: tidak ada tim yang maju
  SCHEDULED --> ONGOING: laga siap dan dimulai
  ONGOING --> FINISHED: hasil dicatat
```

- `LogScore` menyimpan gol, penalti, knockout, kartu dan pelanggaran serta waktu, ronde, babak jika ada, dan UID ofisial pada catatan baru. `MatchPeriodEvent` memuat lifecycle babak, waktu bermain dan snapshot skor. Data tersebut dibentuk ulang oleh `presentMatch` menjadi `events` serta `timelineEvents` untuk frontend.
- Konfirmasi start menggunakan pencarian ronde aktif. Percobaan ulang mengembalikan ronde yang sama selama masih aktif. `requestId` pada skor memetakan ke UID log dan melindungi pengiriman ulang payload yang sama. Backend menolak UID ronde/babak lama dan mutasi skor pada laga yang telah final, di luar pengakuan replay yang sama.
- Mutasi laga dan penugasan memilih baris turnamen dan menguncinya di transaksi `Serializable` sebelum menulis. Konflik penulisan atau deadlock tertentu diulang secara terbatas. Audit penugasan menyimpan nilai lama dan baru untuk lapangan, wasit dan waktu.
- Penyelesaian grup, perubahan skor dan progresi playoff dilakukan dalam transaksi terkait. Setelah dependensi playoff selesai, pasangan baru ditetapkan dan scheduler dapat memberi slot. Informasi hasil dapat dibaca ulang dari API setelah reload.
- Jadwal mencegah bentrok berdasarkan tim yang mempunyai ID stabil. Peserta yang sama pada tim berbeda belum bisa dideteksi. Koreksi hasil final belum tersedia lewat UI atau API resmi.

Baca [skema dan relasi](DATABASE.md) untuk penyimpanan serta [kontrak API](API.md) untuk payload tindakan.
