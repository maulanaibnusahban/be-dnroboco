# Referensi API DN ROBOCO

[Kembali ke README backend](../README.md)

## Daftar isi

- [Konvensi dan autentikasi](#konvensi-dan-autentikasi)
- [Kesehatan dan autentikasi akun](#kesehatan-dan-autentikasi-akun)
- [Tim dan registrasi](#tim-dan-registrasi)
- [Turnamen dan grup](#turnamen-dan-grup)
- [Pertandingan](#pertandingan)
- [Lapangan dan penugasan](#lapangan-dan-penugasan)
- [Contoh permintaan](#contoh-permintaan)
- [Dokumen dan Socket.IO](#dokumen-dan-socketio)

## Konvensi dan autentikasi

Gunakan origin API dari `BASE_URL`. Contoh lokal memakai `http://127.0.0.1:3001`. Rute bisnis berada di bawah `/api`. Untuk request berizin kirim `Authorization: Bearer <access-token>`. Kirim `Content-Type: application/json` untuk payload JSON. Biarkan klien multipart membentuk boundary saat mengirim file.

- **Publik** menerima request tanpa token. **Staf pendaftaran** berarti `PENDAF` atau `ADMIN`. **Ofisial** berarti `ADMIN` atau `REFREE`. Wasit harus memiliki penugasan pertandingan yang cocok dan kategori yang benar. **Tim** berarti `PARTICIPANT` dan selalu terikat pada tim dalam token.
- `:slug` turnamen berarti string slug. `:uid`, `:tourId`, `:tournamentId`, `:matchId` dan nama parameter ID serupa berarti ID objek yang disebut. `:uid` di path verifikasi tim mengacu ke UID registrasi. Gunakan UID registrasi untuk operasi verifikasi. Alias kompatibilitas juga menerima UID tim dan memilih pendaftaran terbaru, sehingga UID registrasi memastikan turnamen yang dimaksud. UID umum pada data buatan aplikasi adalah UUID.
- Waktu jadwal operasional berupa ISO 8601 bertanda zona, seperti `2027-06-12T09:00:00+07:00`. Response waktu dari Prisma biasa diserialisasi sebagai ISO UTC. FE menampilkan jadwal dengan zona Asia/Jakarta.
- Envelope sukses berisi `success: true`, `status`, `message` dan `data` bila handler mengembalikan objek. Envelope gagal berisi `success: false`, `status`, `message`, dan `error` opsional. Endpoint file menggunakan body biner. `GET /` mengembalikan teks.
- Status umum adalah `200` untuk sukses, `201` untuk pembuatan tertentu, `400` untuk input keliru, `401` untuk autentikasi gagal atau kedaluwarsa, `403` untuk izin tidak sesuai, `404` untuk data atau rute yang tidak ditemukan, `409` untuk konflik bisnis atau penulisan, `413` untuk berkas terlalu besar, `429` untuk rate limit, `500` untuk error internal dan `503` pada layanan yang belum siap.

```mermaid
sequenceDiagram
  actor U as Pengguna
  participant N as NextAuth pada Next.js
  participant A as Express
  participant D as MySQL
  U->>N: Masuk dengan email dan kata sandi
  N->>A: POST /api/auth/user/login
  A->>D: Cari staf atau tim dan baca hash
  A-->>N: JWT akses berumur 8 jam
  N-->>U: Sesi NextAuth
  U->>A: Request JSON dengan Bearer token
  A->>D: Validasi akun, role dan cakupan objek
  A-->>U: Response API
```

Login dengan email mencari akun staf dahulu, lalu tim. Endpoint login peserta dengan nama tim tetap tersedia. JWT API memakai HS256, issuer `dn-roboco` dan audience `dn-roboco-api`. Frontend memverifikasi token dari API lalu menyimpan token dan kedaluwarsa dalam sesi NextAuth. Cookie sesi NextAuth dapat memiliki umur lebih panjang daripada JWT API. Frontend menolak sesi untuk operasi API setelah token API kedaluwarsa. Saat ini tidak ada endpoint refresh maupun pencabutan JWT API setelah logout. Logout mengakhiri sesi NextAuth. Reset kata sandi memakai digest dan validitas 15 menit dengan konfirmasi satu kali.

## Kesehatan dan autentikasi akun

| Method | Endpoint | Akses | Keterangan |
|---|---|---|---|
| GET | `/` | Publik | Teks layanan |
| GET | `/health` | Publik | Uji MySQL `SELECT 1` |
| GET | `/api/health` | Publik | Alias health |
| GET | `/public/<aset>` | Publik | Aset statis bawaan dari `public/` |
| GET | `/api/auth/users` | Admin | Daftar akun staf tanpa hash |
| POST | `/api/auth/user/login` | Publik | JSON `email` dan `password`, response `data.token` |
| POST | `/api/auth/participant/login` | Publik | JSON `name` dan `password`, response `data.access_token` |
| POST | `/api/auth/user/register` | Admin | JSON `name`, `email`, `password`, `role`. `201` saat akun dibuat. |
| POST | `/api/auth/user/forgot-password` | Publik | JSON `email`. Pesan sukses seragam saat email terdaftar atau tidak. |
| POST | `/api/auth/user/reset-password` | Publik | JSON `newPassword` dan `token`. Token juga bisa dibaca dari query. |

Email dinormalisasi ke huruf kecil. Login menerima kata sandi hingga 512 karakter sebagai batas input. Pembuatan staf dan reset membutuhkan minimal 8 karakter dan maksimal 72 byte. Role staf yang bisa dibuat adalah `ADMIN`, `PENDAF` dan `REFREE`. Role default pada endpoint pembuatan staf adalah `PENDAF`. Token reset berupa string Base64URL 43 karakter dari tautan reset. Email reset dikirim hanya jika akun ditemukan dan layanan email siap.

## Tim dan registrasi

| Method | Endpoint | Akses | Keterangan |
|---|---|---|---|
| POST | `/api/teams/registration` | Publik | Pendaftaran multipart, respons `201` |
| POST | `/api/teams/create-by-admin` | Staf pendaftaran | Pendaftaran JSON, respons `201` |
| POST | `/api/teams/attendeance` | Staf pendaftaran | Check-in dari JSON `{ "token": "<tiket>" }` |
| GET | `/api/teams/get-all` | Staf pendaftaran | Daftar tim untuk verifikasi, edit dan ekspor |
| GET | `/api/teams/profile` | Tim | Profil dari tim di dalam token |
| GET | `/api/teams/dashboard` | Tim | Tim, pendaftaran, riwayat, dan statistik |
| PUT | `/api/teams/update` | Tim | Ubah nama, logo atau kata sandi sendiri |
| PUT | `/api/teams/update/:uid/status` | Staf pendaftaran | Verifikasi registrasi dengan JSON `status` |
| PATCH | `/api/teams/:uid` | Staf pendaftaran | Edit `name`, `email`, `communityName` |
| PATCH | `/api/teams/:uid/participants/:participantId` | Staf pendaftaran | Edit `name`, `phone` atau `twibbon` anggota dari tim itu |
| DELETE | `/api/teams/delete/:uid` | Admin | Hapus jika tidak terikat pada aktivitas yang dibatasi |
| GET | `/api/teams/community` | Publik | Daftar komunitas |
| GET | `/api/teams/community/rank` | Publik | Peringkat komunitas. Filter `tournamentId` opsional. |
| GET | `/api/teams/logos/:filename` | Publik | Stream gambar logo |
| GET | `/api/teams/files/:kind/:filename` | Staf pendaftaran atau tim pemilik | `invoice`, `participant`, `id-card`, atau `qr`. Untuk `qr`, parameter terakhir adalah UID registrasi. |
| GET | `/api/teams/certificate` | Tim | Daftar metadata sertifikat sendiri |
| GET | `/api/teams/certificate/:uid` | Tim pemilik | Stream unduhan PDF |

**Pendaftaran publik.** Isi `name`, `email`, `communityName`, `category`, `tournamentId`, `password` dan `confirmPassword`. Kategori adalah `SOCCER` atau `SUMO`. Nama tim 3–50 karakter. Kata sandi perlu huruf besar, huruf kecil, angka dan simbol. Kirim field berulang `participantsName`, `participantsRoleInTeam`, `participantsPhone`, `participantsTwibbon`, `participantsImage` dan `participantsIdentityCardImage` dengan urutan anggota yang sama. Ada 1–5 anggota dan tepat satu `LEADER`. Nomor diawali `08` dan berisi 10–15 digit. Tautan twibbon memakai HTTPS. File `invoice`, foto, dan kartu identitas tiap anggota wajib. Logo opsional. [Batas unggahan](DATABASE.md#penyimpanan-berkas).

**Pendaftaran staf.** Field tim dan susunan peserta sama. Dokumen multipart dan konfirmasi kata sandi tidak dipakai oleh endpoint JSON. Telepon dan twibbon bisa kosong. Bila kata sandi dihilangkan atau kosong, API membuat kredensial awal dan menyertakannya dalam response `no-store`. Sampaikan hanya ke pemilik akun.

**Pencarian dan pembaruan.** `GET /api/teams/get-all` menerima `search`, `category`, `status`, `page` dan `pageSize`. Ketika paginasi diminta, default ukuran halaman 25, maksimal 100. Update kata sandi profil memerlukan `currentPassword`, `password` dan `confirmPassword`. Verifikasi registrasi memakai enum `PENDING`, `APPROVED` atau `REJECTED`. Tiket untuk scan hanya sah pada registrasi disetujui.

## Turnamen dan grup

| Method | Endpoint | Akses | Keterangan |
|---|---|---|---|
| GET | `/api/tournament/get` | Publik | Daftar turnamen |
| GET | `/api/tournament/get/:slug` | Publik | Detail, pengaturan, grup, pertandingan dan hasil |
| GET | `/api/tournament/images/:filename` | Publik | Stream banner |
| POST | `/api/tournament/create` | Admin | Buat turnamen, `201` |
| PUT | `/api/tournament/update/:uid` | Admin | Edit sebagian metadata dan banner |
| DELETE | `/api/tournament/delete/:uid` | Admin | Hapus turnamen jika syarat integritas terpenuhi |
| PUT | `/api/tournament/:tourId/settings/update` | Admin | Edit konfigurasi pertandingan |
| PUT | `/api/tournament/:tourId/certificates/:teamId` | Admin | Multipart satu PDF di field `certificate` |
| POST | `/api/groups/create/:tournamentId` | Admin | Bentuk grup dari registrasi disetujui |
| GET | `/api/groups/get/:tourId` | Publik | Grup dan urutan klasemen |

Create memerlukan `name`, `slug`, `startDate` dan `stageType`. Field opsional adalah `description`, `location`, `endDate`, `playoffType` dan gambar multipart `image`. Slug memakai huruf kecil, angka, dan pemisah garis hubung. Format tanggal menerima ISO date atau datetime ISO dengan zona. Akhir turnamen perlu sama dengan atau setelah awal. Request JSON bisa langsung atau dibungkus properti `data`. Untuk pembaruan pengaturan, kirim salah satu dari `defaultBestOf`, `groupBestOf`, `upperBestOf`, `lowerBestOf`, `grandFinalBestOf`, `roundDurationSoccer`, `roundDurationSumo`. Best of menerima bilangan ganjil 1–15. Durasi berupa menit positif hingga 60. Generator membaca nilai Best of per fase. Field `defaultBestOf` tersimpan pada pengaturan. Sertifikat hanya untuk tim yang memiliki registrasi disetujui pada turnamen tersebut.

Detail turnamen publik mengembalikan `competitionStatus` dan `categoryResults`. Hasil per kategori mencakup `category`, `status`, `champion`, `runnerUp`, `finalMatchId` dan indikator hasil arsip. Bagan kompetisi saat ini berakhir di satu final. Arsip hasil lama disediakan terpisah bila tersedia.

## Pertandingan

| Method | Endpoint | Akses | Keterangan |
|---|---|---|---|
| POST | `/api/matches/create` | Admin | Buat laga menggunakan JSON `tourId` |
| POST | `/api/matches/create/:tourId` | Admin | Buat laga grup atau playoff langsung sesuai format |
| POST | `/api/matches/playoff/:tourId` | Admin | Buat playoff untuk turnamen yang memenuhi syarat |
| PATCH | `/api/matches/schedule/:matchId` | Admin | Ubah `scheduledAt` pada laga yang sudah punya lapangan |
| POST | `/api/matches/get` | Publik | JSON `tourId` dan `category` opsional |
| GET | `/api/matches/ongoing` | Publik | Laga dengan status `SCHEDULED` atau `ONGOING` |
| GET | `/api/matches/history` | Publik | Riwayat final atau batal yang relevan |
| GET | `/api/matches/team/ongoing` | Tim | Laga aktif atau mendatang milik tim |
| GET | `/api/matches/team/history` | Tim | Riwayat milik tim |
| GET | `/api/matches/round/:matchId` | Publik | Detail pertandingan dan ronde |
| GET | `/api/matches/official/:matchId` | Ofisial | Detail serta kesiapan kontrol |
| POST | `/api/matches/round/:tourId/create/:matchId` | Ofisial | Mulai laga atau siapkan unit pertandingan berikutnya |
| POST | `/api/matches/period/:matchId` | Ofisial | Kontrol babak Soccer |
| PUT | `/api/matches/score/update/:matchId` | Ofisial | Catat aktivitas atau skor |
| POST | `/api/matches/finish-round/:matchId` | Ofisial | Tutup ronde Sumo atau ronde legacy dengan `roundId` opsional |
| POST | `/api/matches/end/:matchId` | Ofisial | Alias menutup ronde |

Rute daftar menerima `tournamentId`, `category`, `search`, `page` dan `limit`. Ukuran default saat paginasi diminta adalah 30, maksimal 100. Detail menampilkan tim, lapangan, wasit, status, laga, ronde, `events`, dan `timelineEvents` Soccer. Detail ofisial dan operasional menambahkan `readiness`.

- Aksi babak menerima `action`, `roundId` dan `periodId`. Aksi yang tersedia adalah `START_SECOND_HALF`, `PAUSE`, `RESUME`, `TIMEOUT` dan `FINISH`. Untuk memulai babak kedua, kirim UID babak pertama yang sudah selesai. `FINISH` memerlukan waktu babak habis.
- Skor menerima `teamId`, `type`, `value` bilangan bulat 1–20, `minute` bilangan bulat 0–60, dan `requestId` UUID opsional. Jenisnya `GOAL`, `KNOCKOUT`, `PENALTY`, `FOUL`, `YELLOW_CARD` dan `RED_CARD`. Sertakan `roundId` untuk knockout dan `roundId` serta `periodId` aktif untuk Soccer baru. Backend menghitung waktu Soccer dari jam server. Kirim ulang UUID dan isi yang sama untuk percobaan ulang yang idempoten.
- Mulai dan selesaikan pertandingan memenuhi validasi kesiapan serta penugasan. Mutasi yang tidak cocok dengan ronde atau babak aktif mengembalikan konflik.

## Lapangan dan penugasan

| Method | Endpoint | Akses | Keterangan |
|---|---|---|---|
| GET | `/api/operations/tournaments/:tournamentId` | Admin | Lapangan, wasit, laga dan ringkasan |
| POST | `/api/operations/tournaments/:tournamentId/fields` | Admin | Buat lapangan `201` |
| PATCH | `/api/operations/tournaments/:tournamentId/fields/:fieldId` | Admin | Edit sebagian data lapangan |
| DELETE | `/api/operations/tournaments/:tournamentId/fields/:fieldId` | Admin | Hapus lapangan tanpa laga terkait |
| PATCH | `/api/operations/referees/:refereeId` | Admin | Edit `username`, `category` dan `available` |
| POST | `/api/operations/tournaments/:tournamentId/assign` | Admin | Bagi jadwal dan penugasan otomatis |
| PATCH | `/api/operations/tournaments/:tournamentId/matches/:matchId` | Admin | Penugasan manual ke lapangan dan waktu |
| GET | `/api/operations/referee` | Wasit | Lapangan, daftar penugasan dan riwayat sendiri |

Untuk lapangan, isi `code` (1–32 karakter huruf, angka, atau garis hubung), `name`, `category`, `status`, dan `refereeId` opsional. Status persisten adalah `AVAILABLE`, `MAINTENANCE`, dan `INACTIVE`. Label `OCCUPIED` dihitung dari laga aktif. Mengubah kategori wasit yang sedang terpasang pada lapangan dengan kategori lama akan ditolak. Hapus penugasan lama melalui operasi edit lapangan terlebih dahulu.

Endpoint otomatis menerima `startAt` dan `turnoverMinutes` opsional. Hasil mengandung `assigned` dan `pending`. Endpoint manual memerlukan `fieldId` dan `scheduledAt`. `turnoverMinutes` menerima 0–60 menit. Field `readiness` memakai `READY`, `UPCOMING`, `WAITING`, `ONGOING` atau `HISTORY`, disertai `reason` dan indikator terlambat.

## Contoh permintaan

Periksa API tanpa menulis data.

```bash
API=http://127.0.0.1:3001
curl -fsS "$API/health"
curl -fsS "$API/api/matches/history?category=SOCCER&page=1&limit=10"
```

Response health ketika database tersambung.

```json
{
  "success": true,
  "status": 200,
  "message": "MySQL connected.",
  "data": { "database": "connected" }
}
```

Contoh request login memakai nilai pengganti. Isi data pengguna hanya di terminal privat. Gunakan token pada `data.token` dari respons login untuk request selanjutnya.

```bash
curl -sS -X POST "$API/api/auth/user/login" \
  -H 'Content-Type: application/json' \
  -d '{"email":"<email-akun>","password":"<kata-sandi-akun>"}'

curl -fsS "$API/api/operations/referee" \
  -H "Authorization: Bearer $TOKEN"
```

Contoh kegagalan akses tanpa token.

```json
{
  "success": false,
  "status": 401,
  "message": "Access token is required"
}
```

Contoh perubahan status pendaftaran pada fixture QA. `REGISTRATION_ID` harus berisi UID pendaftaran. `STAFF_TOKEN` berasal dari staf pendaftaran atau admin.

```bash
curl -fsS -X PUT "$API/api/teams/update/$REGISTRATION_ID/status" \
  -H "Authorization: Bearer $STAFF_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"status":"APPROVED"}'
```

## Dokumen dan Socket.IO

Entry point ini belum menyediakan Swagger atau OpenAPI. Paket proyek gabungan dapat menyertakan `DN ROBOCO.postman_collection.json` pada folder induk. Impor ke Postman bila tersedia dan cocokkan endpoint lama terhadap tabel di atas. Dokumentasi endpoint bersumber dari [router Express](../src/routes/index.ts).

Socket.IO terpasang di server HTTP yang sama. Aplikasi dapat bergabung atau keluar dari ruang berdasarkan UID turnamen. Server mengirim perubahan turnamen dan pengaturan, hasil pembuatan grup atau pertandingan, kontrol ronde, perkembangan pertandingan, serta perubahan operasional. Browser frontend saat ini memakai HTTP. Detail authorization tetap mengikuti endpoint REST.
