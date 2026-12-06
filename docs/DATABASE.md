# Database dan penyimpanan berkas

[Kembali ke README backend](../README.md)

## Daftar isi

- [Model relasional](#model-relasional)
- [Integritas dan indeks](#integritas-dan-indeks)
- [Migrasi](#migrasi)
- [Penyimpanan berkas](#penyimpanan-berkas)
- [Kamus kolom](#kamus-kolom)

## Model relasional

`prisma/schema.prisma` menjadi definisi Prisma Client. SQL pada `prisma/migrations/` menetapkan bentuk database. Provider adalah MySQL. Setup development memakai nama schema `dnroboco`. SQL baseline dan tabel baru memakai `utf8mb4` dan `utf8mb4_unicode_ci`. Konfigurasi penyimpanan production memakai InnoDB untuk mendukung transaksi dan row lock.

**Akun, registrasi dan pengelolaan turnamen**

```mermaid
erDiagram
    COMMUNITY o|--o{ TEAM : "mengelompokkan"
    TEAM ||--o{ PARTICIPANT : "memiliki anggota"
    TEAM ||--o{ REGISTRATION : "mendaftar"
    TOURNAMENT ||--o{ REGISTRATION : "menerima"
    REGISTRATION ||--o| ATTENDANCE : "mencatat check-in"
    TEAM ||--o{ CERTIFICATE : "menerima"
    TOURNAMENT ||--o{ CERTIFICATE : "menerbitkan"
    TOURNAMENT ||--o| SETTING : "dikonfigurasi"
    TOURNAMENT ||--o{ GROUP : "memiliki"
    GROUP ||--o{ GROUP_TEAM : "berisi"
    TEAM ||--o{ GROUP_TEAM : "masuk"
    TOURNAMENT ||--o{ BRACKET : "membentuk"
    TOURNAMENT ||--o{ TOURNAMENT_FIELD : "menyediakan"
    USER o|--o{ TOURNAMENT_FIELD : "ditugaskan"
```

**Pertandingan, penugasan dan kejadian**

```mermaid
erDiagram
    TOURNAMENT ||--o{ MATCH : "menyelenggarakan"
    GROUP o|--o{ MATCH : "memiliki laga grup"
    BRACKET o|--o{ MATCH : "memiliki laga playoff"
    TEAM o|--o{ MATCH : "slot A"
    TEAM o|--o{ MATCH : "slot B"
    TEAM o|--o{ MATCH : "pemenang laga"
    TOURNAMENT_FIELD o|--o{ MATCH : "menjadi lokasi"
    USER o|--o{ MATCH : "memimpin"
    MATCH ||--o{ MATCH_ASSIGNMENT_CHANGE : "mencatat perubahan"
    MATCH ||--o{ MATCH_ROUND : "memiliki unit seri"
    TEAM o|--o{ MATCH_ROUND : "pemenang ronde"
    MATCH_ROUND ||--o{ MATCH_PERIOD : "berisi babak Soccer"
    MATCH_PERIOD ||--o{ MATCH_PERIOD_EVENT : "mencatat lifecycle"
    MATCH ||--o{ LOG_SCORE : "mencatat aktivitas"
    TEAM ||--o{ LOG_SCORE : "pelaku skor"
    MATCH_ROUND ||--o{ LOG_SCORE : "lingkup ronde"
    GROUP_TEAM o|--o{ LOG_SCORE : "lingkup klasemen"
    MATCH_PERIOD o|--o{ LOG_SCORE : "lingkup babak"
```

Model `User` adalah akun staf. Akun kontestan disimpan di `Team`. `Participant` menyimpan data orang sebagai anggota satu tim. Satu tim dapat mendaftar pada beberapa turnamen melalui `Registration`. Status verifikasi berada di registrasi, sedangkan status kehadiran berada pada `Attendance`. Hubungan `Match.teamAId`, `teamBId`, dan `winnerId` boleh kosong selama slot playoff belum ditentukan atau hasil seri.

`Match.nextMatchWinId` dan `nextMatchLoseId` menyimpan sambungan graf. Keduanya berupa ID berindeks yang dirangkai oleh service. Field tersebut tidak mendeklarasikan FK self-relation. ID wasit pada `LogScore` dan `MatchPeriodEvent` serta ID aktor/lapangan/wasit pada `MatchAssignmentChange` adalah referensi audit. Relasi FK audit dideklarasikan ke pertandingan. Struktur ini mempertahankan snapshot penugasan.

## Integritas dan indeks

- Keunikan `Registration(teamId, tournamentId)` dan `Attendance(registrationId)` mencegah registrasi ulang yang ganda dan check-in ganda. `GroupTeam(groupId, teamId)`, pasangan grup pada `Match`, dan nomor ronde/babak unik mengikat catatan ke satu konteks.
- `TournamentField(tournamentId, code)` mencegah kode ganda. `TournamentField(tournamentId, refereeId)` membatasi satu lapangan terpasang per wasit dalam satu turnamen. Wasit dapat tercatat di turnamen berbeda. Scheduler memeriksa bentrok waktu saat lintas turnamen.
- `Match` mempunyai indeks field, wasit, slot tim, status dan jadwal. Indeks tersebut mendukung pencarian konflik serta antrean. Indeks graf mendukung pencarian pertandingan sumber. `LogScore(periodId)` dan `MatchPeriodEvent(periodId, createdAt)` mendukung riwayat per babak.
- Field `Match.fieldId` dan `Match.refereeId` memakai pembatasan penghapusan agar histori tetap mempunyai rujukan. `Team.communityId` menjadi null ketika komunitas terkait dihapus. Audit penugasan terhapus bersama pertandingan jika penghapusan yang sah dilakukan.
- Tanggal turnamen menyimpan batas waktu perencanaan. `competitionStatus` dihitung dari laga pada response API. Data persisten tidak memiliki kolom status turnamen. `OCCUPIED` untuk lapangan dihitung dari laga aktif.

## Migrasi

| Migrasi | Perubahan |
|---|---|
| `20261205000000_mysql_baseline` | Membuat tabel, indeks, dan FK baseline di MySQL |
| `20261205001000_team_password_reset` | Menambah digest token reset tim dan masa berlaku |
| `20261206000100_single_grand_final` | Memutus kaitan final ke slot legacy dan membatalkan slot lama yang tidak pernah dimainkan. Catatan yang telah dimainkan dipertahankan. |
| `20261206001000_match_operations` | Lapangan, metadata wasit, reservasi pertandingan, indeks dan audit perubahan |
| `20261206002000_soccer_period` | Babak Soccer, kejadian lifecycle, dan tautan skor per babak |

`prisma migrate deploy` memakai riwayat SQL yang ada. Seeder development dijalankan terpisah untuk akun dan lapangan, setelah schema siap. Nilai daftar peserta, registrasi, skor, dan riwayat menjadi data operasional. Gunakan database QA untuk verifikasi migrasi dan uji tulis. [Persiapan database, backup dan restore](DEPLOYMENT.md#database-dan-storage).

## Penyimpanan berkas

`UPLOAD_ROOT` menentukan root. Default adalah `uploads/` di backend. Path relatif pada environment diselesaikan dari direktori kerja proses. Metadata URL atau nama file berada di database.

| Jenis | Folder / lokasi | Validasi dan akses |
|---|---|---|
| Logo tim | `team/logo/` | JPEG, PNG, WebP hingga 10 MiB per gambar. Stream publik dari `/api/teams/logos/`. |
| Bukti pembayaran | `team/invoices/` | Format gambar yang sama. Staf berizin atau tim pemilik. |
| Foto peserta | `team/participants/` | Format gambar yang sama. Staf berizin atau tim pemilik. |
| Kartu identitas | `team/id-cards/` | Format gambar yang sama. Staf berizin atau tim pemilik. |
| Tiket QR | `Registration.qrToken` | PNG dihasilkan saat diminta pada endpoint privat. Token harus milik registrasi yang disetujui. |
| Banner turnamen | `tournaments/` | JPEG, PNG, WebP maksimal 8 MiB. Disajikan lewat endpoint gambar turnamen. |
| Sertifikat | `certificates/` | PDF maksimal 8 MiB dengan header `%PDF-`. Tim pemilik menerima unduhan. |
| Ekspor Excel | Browser frontend | Data dilihat dan dikonversi ke XLSX dari daftar yang sudah diotorisasi. |
| Email development | `.dev-mail/` | Digunakan saat Resend belum diisi di luar production. Lindungi isi karena dapat memuat tiket dan tautan reset. |

Multer menaruh file tim lebih dulu di `team/.incoming/`. Handler membatasi jumlah unggahan, memeriksa MIME dan signature isi, lalu menyimpan dengan nama UUID. Pendaftaran publik menerima sampai 12 file, 30 field teks, dan total maksimal 42 bagian multipart menurut parser. Banner dan sertifikat memakai buffer upload satu file. Jalur storage dibuat saat penulisan. Akses file privat memakai `Cache-Control: private, no-store`. Handler membersihkan file sementara atau file baru ketika gagal menyimpan data. Penggantian logo, banner, sertifikat, dan penghapusan objek yang diizinkan memicu pembersihan berkas terkait. Simpan backup database bersama snapshot `UPLOAD_ROOT` dan batasi akses kedua cadangan.

## Kamus kolom

Nama dan tipe di bawah mengikuti schema. Tipe enum menyebut nama tipe Prisma. `uuid()` dan `@updatedAt` dikelola Prisma. Default `now()` menyimpan waktu pembuatan. ID yang ditandai FK memiliki relasi seperti di ERD. Daftar enum ada setelah tabel model.

### `User`

Autentikasi staf dan profil ofisial.

| Kolom | Tipe MySQL | Constraint | Kegunaan |
|---|---|---|---|
| `uid` | `VARCHAR(191)` | NOT NULL, PK, Default `uuid()` | Pengenal unik |
| `email` | `VARCHAR(191)` | NOT NULL, UNIQUE | Alamat akun |
| `name` | `VARCHAR(191)` | NOT NULL | Nama tampilan |
| `password` | `VARCHAR(191)` | NOT NULL | Hash bcrypt |
| `role` | `ENUM UserRole` | NOT NULL, Default `ADMIN` | Peran staf |
| `resetToken` | `CHAR(64)` | NULL, UNIQUE | Digest token reset |
| `resetTokenExpiresAt` | `DATETIME(3)` | NULL | Masa berlaku token reset |
| `createdAt` | `DATETIME(3)` | NOT NULL, Default `now()` | Waktu dibuat |
| `updatedAt` | `DATETIME(3)` | NOT NULL, `@updatedAt` | Waktu tercatat saat diubah |
| `username` | `VARCHAR(191)` | NULL, UNIQUE | Nama pengguna untuk profil wasit |
| `refereeCategory` | `ENUM CompetitionCategory` | NULL | Kategori yang boleh diwasiti |
| `refereeAvailable` | `BOOLEAN` | NOT NULL, Default `true` | Ketersediaan wasit |

Indeks `(uid, email, name)`

### `Team`

Akun kontestan dan identitas tim.

| Kolom | Tipe MySQL | Constraint | Kegunaan |
|---|---|---|---|
| `uid` | `VARCHAR(191)` | NOT NULL, PK, Default `uuid()` | Pengenal unik |
| `name` | `VARCHAR(191)` | NOT NULL, UNIQUE | Nama tampilan |
| `email` | `VARCHAR(191)` | NOT NULL, UNIQUE | Alamat akun |
| `school` | `VARCHAR(191)` | NOT NULL | Nama sekolah atau komunitas |
| `logo` | `VARCHAR(191)` | NULL | Rujukan logo publik |
| `password` | `VARCHAR(191)` | NOT NULL | Hash bcrypt |
| `resetToken` | `CHAR(64)` | NULL, UNIQUE | Digest token reset |
| `resetTokenExpiresAt` | `DATETIME(3)` | NULL | Masa berlaku token reset |
| `category` | `ENUM CompetitionCategory` | NOT NULL | Kategori kompetisi |
| `createdAt` | `DATETIME(3)` | NOT NULL, Default `now()` | Waktu dibuat |
| `updatedAt` | `DATETIME(3)` | NOT NULL, `@updatedAt` | Waktu tercatat saat diubah |
| `communityId` | `VARCHAR(191)` | NULL, FK ke `Community.uid` | ID community |

Indeks `(category, name)` · Indeks `(communityId)`

### `Participant`

Anggota satu tim dan berkas peserta.

| Kolom | Tipe MySQL | Constraint | Kegunaan |
|---|---|---|---|
| `uid` | `VARCHAR(191)` | NOT NULL, PK, Default `uuid()` | Pengenal unik |
| `name` | `VARCHAR(191)` | NOT NULL | Nama tampilan |
| `teamId` | `VARCHAR(191)` | NOT NULL, FK ke `Team.uid` | ID team |
| `image` | `VARCHAR(191)` | NULL | Rujukan gambar |
| `phone` | `VARCHAR(191)` | NULL | Telepon anggota |
| `twibbon` | `TEXT` | NULL | Tautan twibbon |
| `identityCardImage` | `VARCHAR(191)` | NULL | Rujukan kartu identitas privat |
| `roleInTeam` | `ENUM RoleParticipant` | NOT NULL | Peran anggota dalam tim |
| `createdAt` | `DATETIME(3)` | NOT NULL, Default `now()` | Waktu dibuat |
| `updatedAt` | `DATETIME(3)` | NOT NULL, `@updatedAt` | Waktu tercatat saat diubah |

Indeks `(name, teamId, roleInTeam)`

### `Tournament`

Metadata, tanggal dan format event.

| Kolom | Tipe MySQL | Constraint | Kegunaan |
|---|---|---|---|
| `uid` | `VARCHAR(191)` | NOT NULL, PK, Default `uuid()` | Pengenal unik |
| `name` | `VARCHAR(191)` | NOT NULL | Nama tampilan |
| `slug` | `VARCHAR(191)` | NOT NULL, UNIQUE | Identitas URL turnamen |
| `description` | `TEXT` | NULL | Deskripsi |
| `image` | `VARCHAR(191)` | NULL | Rujukan gambar |
| `location` | `VARCHAR(191)` | NULL | Lokasi event |
| `startDate` | `DATETIME(3)` | NOT NULL | Batas awal turnamen |
| `endDate` | `DATETIME(3)` | NULL | Batas akhir turnamen |
| `stageType` | `ENUM TournamentStageType` | NOT NULL | Susunan fase |
| `playoffType` | `ENUM PlayoffType` | NULL | Format eliminasi |
| `createdAt` | `DATETIME(3)` | NOT NULL, Default `now()` | Waktu dibuat |
| `updatedAt` | `DATETIME(3)` | NOT NULL, `@updatedAt` | Waktu tercatat saat diubah |

Indeks `(name, uid, slug, stageType, playoffType)`

### `Setting`

Best of dan durasi per turnamen.

| Kolom | Tipe MySQL | Constraint | Kegunaan |
|---|---|---|---|
| `uid` | `VARCHAR(191)` | NOT NULL, PK, Default `uuid()` | Pengenal unik |
| `tournamentId` | `VARCHAR(191)` | NOT NULL, UNIQUE, FK ke `Tournament.uid` | ID tournament |
| `defaultBestOf` | `INT` | NOT NULL, Default `3` | Nilai default yang tersimpan. Generator memakai nilai per fase. |
| `groupBestOf` | `INT` | NOT NULL, Default `1` | Best of grup |
| `upperBestOf` | `INT` | NOT NULL, Default `3` | Best of upper |
| `lowerBestOf` | `INT` | NOT NULL, Default `3` | Best of lower |
| `grandFinalBestOf` | `INT` | NOT NULL, Default `5` | Best of Grand Final |
| `roundDurationSoccer` | `DOUBLE` | NULL, Default `3` | Menit per babak Soccer |
| `roundDurationSumo` | `DOUBLE` | NULL, Default `5` | Menit per ronde Sumo |
| `createdAt` | `DATETIME(3)` | NOT NULL, Default `now()` | Waktu dibuat |
| `updatedAt` | `DATETIME(3)` | NOT NULL, `@updatedAt` | Waktu tercatat saat diubah |

Indeks `(uid, tournamentId, defaultBestOf, grandFinalBestOf, groupBestOf, lowerBestOf, upperBestOf)`

### `Registration`

Pengajuan tim pada satu turnamen.

| Kolom | Tipe MySQL | Constraint | Kegunaan |
|---|---|---|---|
| `uid` | `VARCHAR(191)` | NOT NULL, PK, Default `uuid()` | Pengenal unik |
| `teamId` | `VARCHAR(191)` | NOT NULL, FK ke `Team.uid` | ID team |
| `tournamentId` | `VARCHAR(191)` | NOT NULL, FK ke `Tournament.uid` | ID tournament |
| `qrToken` | `VARCHAR(191)` | NULL, UNIQUE | Token tiket check-in |
| `qrUrl` | `VARCHAR(191)` | NULL | Rute privat tiket |
| `twibbon` | `VARCHAR(191)` | NULL | Tautan twibbon |
| `invoice` | `VARCHAR(191)` | NULL | Rujukan bukti pembayaran |
| `status` | `ENUM RegistrationStatus` | NOT NULL, Default `PENDING` | Status tersimpan |
| `registeredAt` | `DATETIME(3)` | NOT NULL, Default `now()` | Waktu pendaftaran |
| `verifiedAt` | `DATETIME(3)` | NULL | Waktu persetujuan |
| `createdAt` | `DATETIME(3)` | NOT NULL, Default `now()` | Waktu dibuat |
| `updatedAt` | `DATETIME(3)` | NOT NULL, Default `now()` | Waktu tercatat saat diubah |

Unik `(teamId, tournamentId)` · Indeks `(tournamentId, status)`

### `Attendance`

Pencatatan check-in untuk registrasi.

| Kolom | Tipe MySQL | Constraint | Kegunaan |
|---|---|---|---|
| `uid` | `VARCHAR(191)` | NOT NULL, PK, Default `uuid()` | Pengenal unik |
| `registrationId` | `VARCHAR(191)` | NOT NULL, UNIQUE, FK ke `Registration.uid` | ID registration |
| `isPresent` | `BOOLEAN` | NOT NULL, Default `false` | Status hadir |
| `scannedAt` | `DATETIME(3)` | NULL | Waktu scan pertama |
| `scannedBy` | `VARCHAR(191)` | NOT NULL | UID staf yang mencatat kehadiran |

Indeks `(uid, registrationId, isPresent, scannedAt, scannedBy)`

### `Group`

Tahap grup pada satu event.

| Kolom | Tipe MySQL | Constraint | Kegunaan |
|---|---|---|---|
| `uid` | `VARCHAR(191)` | NOT NULL, PK, Default `uuid()` | Pengenal unik |
| `tournamentId` | `VARCHAR(191)` | NOT NULL, FK ke `Tournament.uid` | ID tournament |
| `name` | `VARCHAR(191)` | NOT NULL | Nama tampilan |
| `createdAt` | `DATETIME(3)` | NOT NULL, Default `now()` | Waktu dibuat |

Unik `(tournamentId, name)`

### `GroupTeam`

Tim dalam grup dan agregat klasemen.

| Kolom | Tipe MySQL | Constraint | Kegunaan |
|---|---|---|---|
| `uid` | `VARCHAR(191)` | NOT NULL, PK, Default `uuid()` | Pengenal unik |
| `groupId` | `VARCHAR(191)` | NOT NULL, FK ke `Group.uid` | ID group |
| `teamId` | `VARCHAR(191)` | NOT NULL, FK ke `Team.uid` | ID team |
| `seed` | `INT` | NULL | Urutan unggulan di grup |
| `point` | `INT` | NULL, Default `0` | Poin klasemen |
| `matchPlay` | `INT` | NULL, Default `0` | Jumlah pertandingan selesai |
| `golScore` | `INT` | NULL, Default `0` | Gol |
| `golConceded` | `INT` | NULL, Default `0` | Kemasukan gol |
| `golDifferent` | `INT` | NULL, Default `0` | Selisih gol |
| `knockoutScore` | `INT` | NULL, Default `0` | Jumlah knockout |
| `knockoutConceded` | `INT` | NULL, Default `0` | Knockout kebobolan |
| `knockoutDifferent` | `INT` | NULL, Default `0` | Selisih knockout |
| `createdAt` | `DATETIME(3)` | NOT NULL, Default `now()` | Waktu dibuat |
| `updatedAt` | `DATETIME(3)` | NOT NULL, Default `now()` | Waktu tercatat saat diubah |

Unik `(groupId, teamId)` · Indeks `(uid, groupId, teamId)`

### `Match`

Fixture, reservasi, hasil, dan konektor playoff.

| Kolom | Tipe MySQL | Constraint | Kegunaan |
|---|---|---|---|
| `uid` | `VARCHAR(191)` | NOT NULL, PK, Default `uuid()` | Pengenal unik |
| `tournamentId` | `VARCHAR(191)` | NOT NULL, FK ke `Tournament.uid` | ID tournament |
| `groupId` | `VARCHAR(191)` | NULL, FK ke `Group.uid` | ID group |
| `bracketId` | `VARCHAR(191)` | NULL, FK ke `Bracket.uid` | ID bracket |
| `teamAId` | `VARCHAR(191)` | NULL, FK ke `Team.uid` | ID teamA |
| `teamBId` | `VARCHAR(191)` | NULL, FK ke `Team.uid` | ID teamB |
| `bestOf` | `INT` | NOT NULL, Default `3` | Konfigurasi seri laga |
| `scoreA` | `INT` | NOT NULL, Default `0` | Skor slot A |
| `scoreB` | `INT` | NOT NULL, Default `0` | Skor slot B |
| `winnerId` | `VARCHAR(191)` | NULL, FK ke `Team.uid` | ID winner |
| `status` | `ENUM MatchStatus` | NOT NULL, Default `PENDING` | Status tersimpan |
| `roundLabel` | `VARCHAR(191)` | NULL | Label laga |
| `category` | `ENUM CompetitionCategory` | NULL | Kategori kompetisi |
| `scheduledAt` | `DATETIME(3)` | NULL | Mulai yang direncanakan |
| `scheduledEndAt` | `DATETIME(3)` | NULL | Akhir reservasi |
| `fieldId` | `VARCHAR(191)` | NULL, FK ke `TournamentField.uid` | ID lapangan |
| `refereeId` | `VARCHAR(191)` | NULL, FK ke `User.uid` | UID akun ofisial |
| `nextMatchWinId` | `VARCHAR(191)` | NULL | ID tujuan pemenang |
| `nextMatchLoseId` | `VARCHAR(191)` | NULL | ID tujuan pihak kalah |
| `nextMatchWinSlotIsB` | `BOOLEAN` | NOT NULL, Default `false` | Pemenang masuk slot B bila true |
| `nextMatchLoseSlotIsB` | `BOOLEAN` | NOT NULL, Default `false` | Pihak kalah masuk slot B bila true |
| `createdAt` | `DATETIME(3)` | NOT NULL, Default `now()` | Waktu dibuat |
| `updatedAt` | `DATETIME(3)` | NOT NULL, `@updatedAt` | Waktu tercatat saat diubah |

Unik `(groupId, teamAId, teamBId)` · Indeks `(fieldId, status, scheduledAt)` · Indeks `(refereeId, status, scheduledAt)` · Indeks `(teamAId, status, scheduledAt)` · Indeks `(teamBId, status, scheduledAt)` · Indeks `(nextMatchWinId)` · Indeks `(nextMatchLoseId)` · Indeks `(tournamentId, category, status)` · Indeks `(tournamentId, scheduledAt)`

### `MatchRound`

Ronde Sumo, gim Soccer baru, atau ronde legacy.

| Kolom | Tipe MySQL | Constraint | Kegunaan |
|---|---|---|---|
| `uid` | `VARCHAR(191)` | NOT NULL, PK, Default `uuid()` | Pengenal unik |
| `matchId` | `VARCHAR(191)` | NOT NULL, FK ke `Match.uid` | ID match |
| `roundNumber` | `INT` | NOT NULL | Urutan ronde atau gim |
| `winnerId` | `VARCHAR(191)` | NULL, FK ke `Team.uid` | ID winner |
| `scoreDetail` | `VARCHAR(191)` | NULL | Detail skor opsional |
| `status` | `ENUM StatusRounds` | NOT NULL, Default `ACTIVE` | Status tersimpan |
| `duration` | `DOUBLE` | NOT NULL, Default `3` | Durasi ronde atau gim dalam menit |
| `endTime` | `VARCHAR(191)` | NOT NULL | Waktu akhir yang disimpan sebagai string |
| `createdAt` | `DATETIME(3)` | NOT NULL, Default `now()` | Waktu dibuat |

Unik `(matchId, roundNumber)` · Indeks `(matchId, status)`

### `LogScore`

Kejadian pertandingan dan waktu aktivitas.

| Kolom | Tipe MySQL | Constraint | Kegunaan |
|---|---|---|---|
| `uid` | `VARCHAR(191)` | NOT NULL, PK, Default `uuid()` | Pengenal unik |
| `matchId` | `VARCHAR(191)` | NOT NULL, FK ke `Match.uid` | ID match |
| `teamId` | `VARCHAR(191)` | NOT NULL, FK ke `Team.uid` | ID team |
| `roundId` | `VARCHAR(191)` | NOT NULL, FK ke `MatchRound.uid` | ID round |
| `groupTeamId` | `VARCHAR(191)` | NULL, FK ke `GroupTeam.uid` | ID groupTeam |
| `golScore` | `INT` | NULL, Default `0` | Gol |
| `knockout` | `INT` | NULL, Default `0` | Poin knockout |
| `pinalty` | `INT` | NULL, Default `0` | Poin penalti |
| `foul` | `INT` | NULL, Default `0` | Jumlah pelanggaran |
| `yellowCard` | `INT` | NULL, Default `0` | Jumlah kartu kuning |
| `redCard` | `INT` | NULL, Default `0` | Jumlah kartu merah |
| `periodId` | `VARCHAR(191)` | NULL, FK ke `MatchPeriod.uid` | ID period |
| `refereeId` | `VARCHAR(191)` | NULL | UID akun ofisial |
| `periodElapsedMs` | `INT` | NULL | Waktu bermain dalam babak |
| `totalElapsedMs` | `INT` | NULL | Akumulasi waktu bermain yang tercatat |
| `time` | `VARCHAR(191)` | NOT NULL | Penanda menit atau ronde pada log |
| `createdAt` | `DATETIME(3)` | NOT NULL, Default `now()` | Waktu dibuat |

Indeks `(periodId)`

### `Bracket`

Tahapan playoff menurut kategori dan ronde.

| Kolom | Tipe MySQL | Constraint | Kegunaan |
|---|---|---|---|
| `uid` | `VARCHAR(191)` | NOT NULL, PK, Default `uuid()` | Pengenal unik |
| `tournamentId` | `VARCHAR(191)` | NOT NULL, FK ke `Tournament.uid` | ID tournament |
| `type` | `ENUM BracketType` | NOT NULL | Jenis tahap atau kejadian |
| `category` | `ENUM CompetitionCategory` | NULL | Kategori kompetisi |
| `round` | `INT` | NOT NULL | Nomor tahap bracket |
| `name` | `VARCHAR(191)` | NULL | Nama tampilan |
| `createdAt` | `DATETIME(3)` | NOT NULL, Default `now()` | Waktu dibuat |

Unik `(tournamentId, category, type, round)`

### `Community`

Asal sekolah atau komunitas tim.

| Kolom | Tipe MySQL | Constraint | Kegunaan |
|---|---|---|---|
| `uid` | `VARCHAR(191)` | NOT NULL, PK, Default `uuid()` | Pengenal unik |
| `name` | `VARCHAR(191)` | NOT NULL, UNIQUE | Nama tampilan |
| `createdAt` | `DATETIME(3)` | NOT NULL, Default `now()` | Waktu dibuat |
| `updatedAt` | `DATETIME(3)` | NOT NULL, `@updatedAt` | Waktu tercatat saat diubah |

### `Certificate`

Metadata PDF satu tim pada satu turnamen.

| Kolom | Tipe MySQL | Constraint | Kegunaan |
|---|---|---|---|
| `uid` | `VARCHAR(191)` | NOT NULL, PK, Default `uuid()` | Pengenal unik |
| `tournamentId` | `VARCHAR(191)` | NOT NULL, FK ke `Tournament.uid` | ID tournament |
| `teamId` | `VARCHAR(191)` | NOT NULL, FK ke `Team.uid` | ID team |
| `filePath` | `VARCHAR(191)` | NOT NULL | Nama file penyimpanan |
| `filename` | `VARCHAR(191)` | NOT NULL | Nama file unduhan |
| `createdAt` | `DATETIME(3)` | NOT NULL, Default `now()` | Waktu dibuat |
| `updatedAt` | `DATETIME(3)` | NOT NULL, `@updatedAt` | Waktu tercatat saat diubah |

Unik `(tournamentId, teamId)`

### `MatchPeriod`

Jam dan status babak Soccer.

| Kolom | Tipe MySQL | Constraint | Kegunaan |
|---|---|---|---|
| `uid` | `VARCHAR(191)` | NOT NULL, PK, Default `uuid()` | Pengenal unik |
| `roundId` | `VARCHAR(191)` | NOT NULL, FK ke `MatchRound.uid` | ID round |
| `number` | `INT` | NOT NULL | Nomor babak Soccer |
| `durationMs` | `INT` | NOT NULL | Durasi babak dalam milidetik |
| `elapsedMs` | `INT` | NOT NULL, Default `0` | Waktu bermain yang sudah tersimpan dalam milidetik |
| `status` | `ENUM MatchPeriodStatus` | NOT NULL, Default `RUNNING` | Status tersimpan |
| `startedAt` | `DATETIME(3)` | NOT NULL, Default `now()` | Saat babak dimulai |
| `runningSince` | `DATETIME(3)` | NULL | Jangkar waktu server saat jam berjalan |
| `timeoutUntil` | `DATETIME(3)` | NULL | Akhir timeout |
| `endedAt` | `DATETIME(3)` | NULL | Saat babak selesai |

Unik `(roundId, number)`

### `MatchPeriodEvent`

Perubahan lifecycle dan snapshot skor.

| Kolom | Tipe MySQL | Constraint | Kegunaan |
|---|---|---|---|
| `id` | `INT` | NOT NULL, PK, Default `autoincrement()` | Urutan kejadian |
| `periodId` | `VARCHAR(191)` | NOT NULL, FK ke `MatchPeriod.uid` | ID period |
| `type` | `ENUM MatchPeriodEventType` | NOT NULL | Jenis tahap atau kejadian |
| `refereeId` | `VARCHAR(191)` | NULL | UID akun ofisial |
| `periodElapsedMs` | `INT` | NOT NULL | Waktu bermain dalam babak |
| `totalElapsedMs` | `INT` | NOT NULL | Akumulasi waktu bermain yang tercatat |
| `scoreA` | `INT` | NOT NULL | Skor slot A |
| `scoreB` | `INT` | NOT NULL | Skor slot B |
| `createdAt` | `DATETIME(3)` | NOT NULL, Default `now()` | Waktu dibuat |

Indeks `(periodId, createdAt)`

### `TournamentField`

Lapangan operasional per kategori.

| Kolom | Tipe MySQL | Constraint | Kegunaan |
|---|---|---|---|
| `uid` | `VARCHAR(191)` | NOT NULL, PK, Default `uuid()` | Pengenal unik |
| `tournamentId` | `VARCHAR(191)` | NOT NULL, FK ke `Tournament.uid` | ID tournament |
| `code` | `VARCHAR(191)` | NOT NULL | Kode lapangan dalam turnamen |
| `name` | `VARCHAR(191)` | NOT NULL | Nama tampilan |
| `category` | `ENUM CompetitionCategory` | NOT NULL | Kategori kompetisi |
| `status` | `ENUM FieldStatus` | NOT NULL, Default `AVAILABLE` | Status tersimpan |
| `refereeId` | `VARCHAR(191)` | NULL, FK ke `User.uid` | UID akun ofisial |
| `createdAt` | `DATETIME(3)` | NOT NULL, Default `now()` | Waktu dibuat |
| `updatedAt` | `DATETIME(3)` | NOT NULL, `@updatedAt` | Waktu tercatat saat diubah |

Unik `(tournamentId, code)` · Unik `(tournamentId, refereeId)` · Indeks `(tournamentId, category, status)`

### `MatchAssignmentChange`

Riwayat perubahan jadwal, lapangan, atau wasit.

| Kolom | Tipe MySQL | Constraint | Kegunaan |
|---|---|---|---|
| `uid` | `VARCHAR(191)` | NOT NULL, PK, Default `uuid()` | Pengenal unik |
| `matchId` | `VARCHAR(191)` | NOT NULL, FK ke `Match.uid` | ID match |
| `actorId` | `VARCHAR(191)` | NULL | UID aktor perubahan bila tercatat |
| `previousFieldId` | `VARCHAR(191)` | NULL | ID lapangan sebelum perubahan |
| `previousRefereeId` | `VARCHAR(191)` | NULL | UID wasit sebelum perubahan |
| `previousScheduledAt` | `DATETIME(3)` | NULL | Jadwal sebelum perubahan |
| `fieldId` | `VARCHAR(191)` | NOT NULL | ID lapangan |
| `refereeId` | `VARCHAR(191)` | NOT NULL | UID akun ofisial |
| `scheduledAt` | `DATETIME(3)` | NOT NULL | Mulai yang direncanakan |
| `scheduledEndAt` | `DATETIME(3)` | NOT NULL | Akhir reservasi |
| `createdAt` | `DATETIME(3)` | NOT NULL, Default `now()` | Waktu dibuat |

Indeks `(matchId, createdAt)`

### Enum Prisma

| Enum | Nilai |
|---|---|
| `UserRole` | `ADMIN`, `REFREE`, `PENDAF` |
| `TournamentStageType` | `GROUP_STAGE`, `SINGLE_STAGE`, `DOUBLE_STAGE` |
| `PlayoffType` | `SINGLE_ELIM`, `DOUBLE_ELIM` |
| `CompetitionCategory` | `SUMO`, `SOCCER` |
| `FieldStatus` | `AVAILABLE`, `MAINTENANCE`, `INACTIVE` |
| `RoleParticipant` | `MEMBER`, `LEADER` |
| `BracketType` | `UPPER`, `LOWER`, `GRAND_FINAL` |
| `StatusRounds` | `ACTIVE`, `FINISHED` |
| `MatchStatus` | `PENDING`, `SCHEDULED`, `ONGOING`, `FINISHED`, `CANCELLED` |
| `RegistrationStatus` | `PENDING`, `APPROVED`, `REJECTED` |
| `MatchPeriodStatus` | `RUNNING`, `PAUSED`, `TIMEOUT`, `FINISHED` |
| `MatchPeriodEventType` | `MATCH_STARTED`, `FIRST_HALF_STARTED`, `FIRST_HALF_ENDED`, `HALF_TIME_STARTED`, `SECOND_HALF_STARTED`, `SECOND_HALF_ENDED`, `GAME_FINISHED`, `MATCH_FINISHED`, `PAUSE`, `RESUME`, `TIMEOUT_STARTED`, `TIMEOUT_ENDED` |
