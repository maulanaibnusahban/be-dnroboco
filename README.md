# DN ROBOCO — Backend

![Express 5.1.0, Prisma 6.19.0 dan TypeScript 5.9.3](docs/stack.svg)

API DN ROBOCO menyimpan data dan menegakkan aturan kompetisi robotika Soccer Bot dan Sumo Bot. Layanan ini menghubungkan alur registrasi, verifikasi, check-in, penjadwalan, hasil pertandingan, dan sertifikat dengan frontend Next.js.

## Daftar isi

- [Gambaran proyek](#gambaran-proyek)
- [Arsitektur dan modul](#arsitektur-dan-modul)
- [Teknologi dan struktur proyek](#teknologi-dan-struktur-proyek)
- [Database dan aturan kompetisi](#database-dan-aturan-kompetisi)
- [Akses dan kontrak API](#akses-dan-kontrak-api)
- [Konfigurasi dan instalasi](#konfigurasi-dan-instalasi)
- [Akun development](#akun-development)
- [Pengujian](#pengujian)
- [Deployment dan pemeliharaan](#deployment-dan-pemeliharaan)
- [Keamanan dan keterbatasan](#keamanan-dan-keterbatasan)
- [Pemecahan masalah](#pemecahan-masalah)
- [Pengembangan dan repositori terkait](#pengembangan-dan-repositori-terkait)

## Gambaran proyek

Kebutuhan penyelenggaraan kompetisi robotika Dinus Robotic Club Universitas Dian Nuswantoro meliputi satu sumber data tim, prosedur verifikasi yang dapat ditelusuri, dan beberapa pertandingan yang dapat berjalan secara bersamaan. Backend memastikan identitas tim, peran staf, hak akses dokumen, dan perubahan hasil tetap konsisten saat aplikasi dipakai dari beberapa perangkat. Konteks ini menjelaskan kebutuhan desain sistem. Riwayat kejadian yang melatarbelakangi tiap fitur belum tercatat secara lengkap.

| Kebutuhan | Solusi | Modul |
|---|---|---|
| Menghubungkan tim dan anggota ke turnamen tanpa duplikasi pendaftaran | Satu registrasi per pasangan tim dan turnamen. Berkas yang berhasil disimpan ditautkan ke data tim atau registrasi. | `teams.service.ts` dan model `Registration` |
| Memeriksa bukti dan check-in | Persetujuan pendaftaran menerbitkan tiket QR. Pemindaian menulis kehadiran secara idempoten. | `teams.service.ts` |
| Menyiapkan grup dan menentukan peserta playoff | Grup per kategori, pasangan round robin, peringkat, unggulan dan progresi bracket | `group.service.ts` dan `playoff.service.ts` |
| Menangani konflik beberapa lapangan | Reservasi waktu, validasi kategori, deteksi bentrok tim dan wasit, dan audit penugasan | `operations.service.ts` dan `field-operations.service.ts` |
| Menyimpan hasil yang dapat ditelusuri | Catatan skor, ronde, babak Soccer, waktu backend, identitas wasit, dan agregasi hasil | `match.service.ts` dan `soccer-clock.ts` |

## Arsitektur dan modul

```mermaid
flowchart LR
  B["Browser dan Next.js"] --> H["Express HTTP"]
  B -.->|"Socket.IO tersedia"| W["Ruang turnamen"]
  H --> R["Router dan middleware akses"]
  R --> C["Controller dan validasi Zod"]
  C --> S["Service dan transaksi"]
  S --> P["Prisma Client"]
  P --> D["MySQL"]
  C --> F["Penyimpanan dokumen"]
  S --> M["Resend atau outbox lokal"]
  S --> W
```

`src/index.ts` mengatur Express dan server HTTP, memasang Helmet, Morgan, CORS dan parser JSON, lalu memasang router di `/api`. Router memilih middleware dan handler. Controller menormalkan input dan status HTTP. Service menjalankan aturan bisnis memakai Prisma Client dan transaksi. Beberapa operasi file dan sertifikat langsung memakai Prisma di controller. Penangan error di entry point memberi envelope yang sama untuk validasi, konflik, dan error yang tidak terduga.

| Modul | Tanggung jawab |
|---|---|
| Autentikasi dan akun staf | Login staf atau tim, pembuatan akun staf oleh admin, reset kata sandi, dan pemeriksaan peran |
| Tim dan registrasi | Pendaftaran publik atau staf, profil tim, edit peserta, verifikasi pembayaran, komunitas, check-in QR, dokumen privat |
| Turnamen dan grup | Metadata, banner, pengaturan format dan durasi, grup, klasemen, status kompetisi |
| Pertandingan dan playoff | Penjadwalan laga, kontrol ronde atau babak, skor, log, progresi, juara dan riwayat |
| Operasional | Lapangan, kategori wasit, antrean, pembagian otomatis, perubahan penugasan, dan audit |
| Sertifikat | Admin mengunggah PDF bagi registrasi yang disetujui. Tim memperoleh dokumen miliknya. |
| Penyimpanan dan notifikasi | Gambar dan PDF disimpan di filesystem. Tiket dan reset dikirim lewat Resend atau outbox development. Ekspor Excel dibuat di browser frontend. |

Socket.IO memakai ruang `tournament-<uid>` melalui `join-tournament` dan `leave-tournament`. Emisi kode mencakup `groups:generate`, `matches:generate`, `round:start`, `match:update` dan `operations:update`. Saat ini frontend memakai polling dan invalidasi cache untuk tampilan aktif.

## Teknologi dan struktur proyek

Versi library berikut diambil dari `package-lock.json`.

| Teknologi | Versi | Peran |
|---|---|---|
| Express | 5.1.0 | HTTP, routing, dan middleware |
| Prisma CLI dan Client | 6.19.0 | Akses relasional, transaksi, dan migrasi |
| MySQL | 8.0.30 pada lingkungan lokal yang diuji | Penyimpanan operasional InnoDB |
| TypeScript | 5.9.3 | Kontrak service, DTO, dan build CommonJS |
| Zod | 4.1.12 | Validasi input HTTP |
| bcrypt dan jsonwebtoken | 6.0.0 dan 9.0.2 | Hash kata sandi dan JWT akses |
| Multer dan qrcode | 2.0.2 dan 1.5.4 | Multipart dan pembuatan tiket QR |
| Helmet, CORS dan express-rate-limit | 8.1.0, 2.8.5 dan 8.2.0 | Header, origin browser, serta pembatasan laju |
| Socket.IO dan Resend | 4.8.1 dan 6.4.0 | Notifikasi ruang turnamen dan email |
| dotenv dan Morgan | 17.2.3 dan 1.10.1 | Konfigurasi lingkungan dan log HTTP |

```text
be-roboco/
├── src/
│   ├── index.ts        Bootstrap, middleware umum, health dan error handler
│   ├── config/         Environment runtime dan Prisma Client
│   ├── routes/         Router HTTP per area
│   ├── middleware/     Validasi JWT dan role
│   ├── controller/     Validasi request, serialisasi response dan file
│   ├── service/        Aturan bisnis, query, pencatatan hasil dan Socket.IO
│   ├── utils/          Upload, mailer, JWT, tipe dan penangan error
│   └── template/      Aset dan templat email
├── prisma/             Skema, SQL migrasi dan seeder development
├── tests/              Node Test Runner dan smoke test HTTP
├── public/             Aset statis bawaan backend
└── docs/               Referensi API, skema, aturan, dan deployment
```

## Database dan aturan kompetisi

Skema Prisma memakai provider `mysql` dan `DATABASE_URL`. Instalasi lokal dokumentasi memakai schema `dnroboco` dengan `utf8mb4`. Yang disimpan antara lain staf, tim, anggota, pendaftaran, kehadiran, konfigurasi, klasemen, fixture, penugasan, log kejadian dan metadata sertifikat. File binari tersimpan terpisah di storage. [Rincian skema, tipe, indeks, migrasi, ERD dan kebijakan file](docs/DATABASE.md).

- Pendaftaran publik membentuk tim dan 1–5 anggota dengan tepat satu ketua. `APPROVED` menjadi syarat untuk grup atau seeding langsung. Kehadiran dicatat dari pemindaian tiket.
- `GROUP_STAGE` hanya memakai grup, `SINGLE_STAGE` membuat playoff langsung, dan `DOUBLE_STAGE` memakai grup diikuti playoff. Pada format gabungan, hingga dua tim teratas per grup lolos setelah semua laga grup selesai.
- Double elimination menggunakan upper dan lower bracket dengan satu Grand Final. Juara lower bracket dapat langsung menjadi juara dengan menang di final. Status kompetisi dihitung dari hasil pertandingan di API. Hasil arsip lama tetap tersedia.
- Scheduler mempertimbangkan kesiapan, kategori, jam reservasi, ketersediaan lapangan dan wasit, serta bentrok tim. Hak mutasi wasit diperiksa ulang di dalam transaksi.
- Soccer memakai dua babak per gim, masing-masing tiga menit secara default. Jam babak tersimpan di backend. Sumo memakai ronde, durasi default lima menit, dan pencatatan knockout. Nilai Best of Series default adalah 1 untuk grup, 3 untuk upper/lower, dan 5 untuk Grand Final. [Rincian skor, tie-breaker, penugasan, lifecycle dan integritas](docs/TOURNAMENT.md).

## Akses dan kontrak API

| Peran | Akses utama |
|---|---|
| Publik | Informasi turnamen, grup, pertandingan, komunitas dan logo. Pendaftaran dan permintaan autentikasi juga tersedia. |
| `PARTICIPANT` | Profil dan riwayat tim sendiri, tiket dan dokumen sendiri, serta sertifikat tim |
| `PENDAF` | Daftar tim, penambahan dan edit administratif, verifikasi pendaftaran, scan QR dan berkas administratif |
| `REFREE` | Dasbor wasit dan operasi laga yang ditugaskan. Kategori, lapangan dan wasit dicocokkan oleh service. |
| `ADMIN` | Pengelolaan akun, turnamen, grup, pertandingan, dan lapangan. Dapat menjalankan kontrol laga sesuai syarat kesiapan. |

Untuk request terlindungi kirim `Authorization: Bearer <access-token>`. Login utama menerima email. JWT HS256 berumur 8 jam. Middleware memeriksa JWT, akun dan role yang berlaku, lalu service memeriksa penugasan atau kepemilikan. Frontend NextAuth memakai token ini untuk sesi browser dan proxy dokumen. Logout di frontend mengakhiri sesi NextAuth. [Alur autentikasi, endpoint, validasi dan request contoh](docs/API.md).

Response JSON memiliki `success`, `status` dan `message`. Hasil operasi sukses berada pada `data`. Field `error` bisa berisi detail validasi. Layanan dokumen dan gambar dapat mengembalikan stream biner. Base URL lokal adalah `http://127.0.0.1:3001`.

| Area | Endpoint utama |
|---|---|
| Kesehatan | `GET /health` dan `GET /api/health` |
| Login dan reset | `POST /api/auth/user/login`, `/user/forgot-password`, `/user/reset-password` di bawah `/api/auth` |
| Tim | `POST /api/teams/registration`, `GET /api/teams/dashboard` dan `GET /api/teams/get-all` |
| Turnamen | `GET /api/tournament/get/:slug`, `POST /api/tournament/create` |
| Grup dan laga | `POST /api/groups/create/:tournamentId`, `GET /api/matches/history` |
| Operasional dan kontrol | `GET /api/operations/referee`, `GET /api/operations/tournaments/:tournamentId`, `GET /api/matches/official/:matchId` |
| Sertifikat | `GET /api/teams/certificate` dan `PUT /api/tournament/:tourId/certificates/:teamId` |

## Konfigurasi dan instalasi

Siapkan Git, Node.js, npm dan server MySQL beserta klien `mysql`. Layanan ini telah dijalankan dengan Node.js 22.17.1 dan MySQL 8.0.30. Gunakan Node.js 22 yang juga sesuai dengan frontend. Pastikan pengguna proses Node dapat menulis folder unggahan.

| Variabel | Kebutuhan | Contoh atau perilaku |
|---|---|---|
| `NODE_ENV` | Production harus diset eksplisit | `development` lokal, `production` server |
| `HOST`, `PORT` | Opsional | `127.0.0.1`, `3001` |
| `DATABASE_URL` | Wajib | `mysql://<user>:<password>@127.0.0.1:3306/dnroboco`. Gunakan URL encoding untuk karakter khusus. |
| `JWT_SECRET` | Wajib, minimal 32 byte | Secret acak yang juga disimpan secara privat di server Next.js |
| `URL_FRONTEND` | Wajib di production | `https://kompetisi.example`. Dipakai untuk CORS dan tautan reset. Default lokal `http://localhost:3000`. |
| `BASE_URL` | Wajib di production | `https://api.kompetisi.example` atau `http://127.0.0.1:3001` |
| `CORS_ORIGINS` | Opsional | Origin tambahan dipisahkan koma tanpa path |
| `UPLOAD_ROOT` | Opsional lokal, tetapkan persisten di production | `./uploads` atau `/var/lib/dn-roboco/uploads` |
| `RESEND_API_KEY`, `MAIL_FROM` | Isi keduanya untuk email eksternal | API key dari environment dan alamat pengirim yang terverifikasi |
| `DEV_ADMIN_EMAIL`, `DEV_ADMIN_PASSWORD` | Wajib hanya saat seed development | Isi secara lokal |
| `DEV_PENDAF_EMAIL`, `DEV_PENDAF_PASSWORD` dan `DEV_REFREE_EMAIL`, `DEV_REFREE_PASSWORD` | Opsional. Isi pasangan yang dipakai. | Akun staf development |
| `DEV_EVENT_TOURNAMENT_SLUG` | Opsional | Slug turnamen lokal yang sudah dibuat |
| `DEV_REFEREE_SOCCER1_PASSWORD`, `DEV_REFEREE_SOCCER2_PASSWORD`, `DEV_REFEREE_SUMO1_PASSWORD`, `DEV_REFEREE_SUMO2_PASSWORD` | Wajib untuk seed empat lapangan jika slug diisi | Nilai development privat per akun |

Mode development memakai `.dev-mail/` ketika Resend belum dikonfigurasi. Sistem email production memerlukan konfigurasi Resend untuk pengiriman. Variabel QA dijelaskan pada bagian pengujian.

Dengan Git Bash atau shell POSIX, clone dan install backend.

```bash
git clone https://github.com/maulanaibnusahban/be-dnroboco.git be-roboco
cd be-roboco
npm ci
cp -n .env.example .env
node -p "require('node:crypto').randomBytes(48).toString('hex')"
```

Buka `.env` untuk mengisi URL database, secret, dan variabel seeder. Jalankan MySQL dan buat schema kosong bila belum tersedia. Perintah MySQL memakai akun administratif lokal. Untuk akun lokal yang memiliki kata sandi, tambahkan `-p` agar klien meminta kata sandi secara interaktif.

```bash
mysql -h 127.0.0.1 -P 3306 -u root -e 'CREATE DATABASE IF NOT EXISTS dnroboco CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci'
npm run prisma:generate
npm run prisma:migrate
npm run db:seed
npm run dev
```

Di terminal lain, periksa health. Setelah status 200, jalankan frontend dari repo terpisah dengan `NEXT_PUBLIC_API_URL=http://127.0.0.1:3001` dan `JWT_SECRET` yang sama.

```bash
curl -fsS http://127.0.0.1:3001/health
```

| Perintah | Tujuan |
|---|---|
| `npm run dev` | Nodemon dan ts-node |
| `npm run typecheck` | TypeScript tanpa menghasilkan build |
| `npm run build` | Kompilasi ke `dist/` |
| `npm start` | Build lalu jalankan `dist/index.js` |
| `node dist/index.js` | Jalankan build yang telah disiapkan |
| `npm run prisma:generate` | Buat Prisma Client dari schema |
| `npm run prisma:migrate` | Terapkan migrasi yang belum tercatat pada database tujuan |
| `npm run db:seed` | Siapkan akun development sesuai konfigurasi |

## Akun development

Seeder dibatasi pada MySQL loopback dengan nama database `dnroboco` dan lingkungan nonproduction. Set akun admin, lalu pilih akun tambahan pendaftaran dan wasit. Seed dijalankan ulang secara idempoten. Jika kata sandi yang dikonfigurasi berbeda, seeder memperbarui hash akun yang cocok. Nama email akun staf tetap unik.

Untuk menyiapkan contoh konfigurasi dua lapangan Soccer dan dua lapangan Sumo, buat turnamen terlebih dahulu lewat admin, set slug, isi empat variabel kata sandi dan jalankan ulang seed. Profil wasit mendapat kategori dan username. Login menggunakan email. Atur penugasan dari tab Lapangan di frontend. Gunakan hanya data tim fiktif pada pengujian dan simpan setiap salinan bukti/QR secara privat.

## Pengujian

Pemeriksaan tipe, build, dan uji bracket murni dapat dijalankan tanpa menulis data MySQL.

```bash
npm run typecheck
npm run build
node --test tests/playoff-modified.test.cjs
```

Suite HTTP membuat fixture dan sebagian mengubah skor, akun atau berkas. Siapkan backend terpisah di port 3101 dengan email outbox development, secret sendiri, dan storage sementara. Pakai `.env.qa` berisi URL database dan kredensial admin QA. Buat akun fixture di schema QA dengan bootstrap bcrypt seperti pada panduan deployment. Seeder lokal hanya menerima schema `dnroboco`.

| Suite | Perintah | Prasyarat dan cakupan |
|---|---|---|
| Bracket HTTP | `node --env-file=.env.qa tests/bracket-three-team.test.mjs` | Schema lokal `dnroboco_qa_*`. `QA_API_URL` atau `BASE_URL` menuju backend QA. Menguji BYE, progresi, hasil dan format final. |
| Operasional | `node --env-file=.env.qa tests/operations-workflow.test.cjs` | Schema `dnroboco_qa_*` dan port 3101. `OPERATIONS_TEST_URL` bila perlu. Uji penugasan, konflik, dan balapan start atau reassignment. |
| Smoke | `node --env-file=.env.qa tests/recovery-smoke.mjs` | Schema `dnroboco_qa_*`, API QA dan akun admin, pendaftaran, wasit sesuai fixture suite. Mencakup registrasi sampai hasil dan sertifikat. |
| Autentikasi | `npm run test:auth` | Mengharuskan schema lokal `dnroboco` dan mail outbox. Gunakan instance MySQL/disposable yang terpisah dari database simulasi aktif. `TEST_BACKEND_URL` menargetkan proses tes. |
| Alur tim | `npm run test:team` | Guard mengharuskan schema `dnroboco`. Gunakan instance disposable, siapkan admin, dan atur `QA_API_URL` bila port berbeda. Menguji registrasi, file privat, verifikasi, dan check-in. |

Untuk smoke dengan env eksplisit, jalankan perintah tabel. Script `npm run test:recovery` hanya menjalankan file tes, sehingga variabel QA perlu sudah tersedia di environment proses. Suite autentikasi mengandalkan outbox lokal. Pakai konfigurasi development tanpa kredensial pengiriman eksternal.

## Deployment dan pemeliharaan

Deploy dengan Node.js dan MySQL, volume persisten, reverse proxy HTTPS, dan supervisor proses. API dan frontend harus dapat saling mengakses melalui origin yang disepakati. Gunakan akun MySQL runtime yang memiliki hak minimum dan akun migrasi terpisah. Cadangkan database dan unggahan sebelum migrasi. [Runbook deployment terintegrasi, pembuatan admin, backup, restore, update dan rollback](docs/DEPLOYMENT.md).

## Keamanan dan keterbatasan

- Kata sandi di-hash dengan bcrypt cost 10. Token reset valid 15 menit, disimpan sebagai digest SHA-256, dan dikonsumsi satu kali. JWT dan CORS dikonfigurasi dari environment. Backend menggunakan input terikat Prisma untuk query SQL eksplisit dan otorisasi per route serta data.
- Rate limit autentikasi adalah 40 request selama 15 menit. Pendaftaran publik dibatasi 20 request per 10 menit. Saat memakai reverse proxy, tinjau identitas IP yang dilihat Express karena bootstrap saat ini belum menyetel `trust proxy`.
- Dokumen privat diperiksa terhadap role staf berizin atau tim pemilik. Deploy storage di luar webroot. Pembaruan data final dan pengelolaan konflik dijalankan dalam transaksi.
- Sistem menjadwalkan berdasarkan UID tim. Identitas anggota lintas tim belum tersedia. Laga final menolak pencatatan skor baru dan belum mempunyai alur koreksi hasil.
- Jam Soccer tersimpan di backend. Jam Sumo masih dikelola pada klien. Room Socket.IO yang ada memakai pembatasan CORS. Otorisasi langganan room, penyimpanan volume bersama untuk beberapa replika dan koordinasi broadcast lintas instance belum tersedia di repo.
- Pengiriman email berlangsung pada alur request. Repo belum menyediakan antrean pekerjaan email atau proses retry terjadwal. Status pendaftaran dapat tetap disetujui ketika email tiket gagal. Tiket tersedia di dasbor tim.

## Pemecahan masalah

| Gejala | Tindakan |
|---|---|
| API gagal start atau `/health` mengembalikan 503 | Periksa servis MySQL, schema, URL koneksi, migrasi dan secret minimum 32 byte. |
| `EADDRINUSE` pada 3001 | Cari proses yang memakai port. Gunakan satu instance pada alamat tersebut, atau ubah port dan konfigurasi frontend. |
| `401` atau `403` | Periksa masa berlaku token, issuer, audience, role dan cakupan objek. Pada kontrol laga, cocokkan kategori dan lapangan. |
| `409` ketika start atau penugasan | Baca alasan kesiapan. Periksa peserta, laga sumber, status lapangan, wasit, dan waktu reservasi. Muat ulang data setelah konflik penulisan. |
| Gambar atau sertifikat gagal | Periksa format, batas Multer dan reverse proxy, izin `UPLOAD_ROOT`, serta hubungan dokumen dengan akun yang meminta. |
| Reset atau tiket tidak masuk | Periksa `.dev-mail/` pada mode development, atau pasangan Resend dan alamat pengirim pada production. |
| Migrasi gagal | Cek log SQL, schema tujuan dan status Prisma. Cadangkan sebelum pemulihan. Langkah pemulihan ada pada runbook. |

## Pengembangan dan repositori terkait

Tambahkan route ke modul yang sesuai, pasang `requireRoles` dan validasi input di batas HTTP. Letakkan aturan bisnis dan pembatasan objek pada service. Gunakan `sendResponse` dan `HttpError` untuk kontrak yang konsisten. Untuk operasi pertandingan, pakai transaksi yang sudah mengunci turnamen, lalu uji persaingan operasi pada database QA. PR yang mengubah API perlu menyertakan pembaruan jenis data frontend dan dokumentasi terkait.

- [Repositori frontend dari origin lokal](https://github.com/maulanaibnusahban/fe-dnroboco)
- [Referensi API](docs/API.md) · [Database dan file](docs/DATABASE.md) · [Aturan turnamen](docs/TOURNAMENT.md) · [Runbook deployment](docs/DEPLOYMENT.md)
- Riwayat Git mencantumkan `zappto` dan `maulanaibnusaban` sebagai nama author commit. Lihat `git shortlog -sn --all` untuk riwayat kerja. `package.json` mendeklarasikan identifier `ISC`. Teks lisensi terpisah belum tersedia di repo.
