# Deployment dan pemeliharaan DN ROBOCO

[Kembali ke README backend](../README.md)

## Daftar isi

- [Topologi dan persiapan](#topologi-dan-persiapan)
- [Database dan storage](#database-dan-storage)
- [Backend](#backend)
- [Admin pertama](#admin-pertama)
- [Frontend](#frontend)
- [Reverse proxy dan HTTPS](#reverse-proxy-dan-https)
- [Verifikasi dan pemantauan](#verifikasi-dan-pemantauan)
- [Update dan rollback](#update-dan-rollback)

## Topologi dan persiapan

Contoh berikut memakai VPS Linux dengan systemd dan Nginx. Startup Express, Next.js, kesehatan API, dan alur integrasi telah diperiksa di lingkungan lokal proyek. Topologi VPS, domain placeholder, dan contoh konfigurasi merupakan resep deployment. Host production dan konfigurasi aktual belum diverifikasi.

```mermaid
flowchart LR
    U["Browser"] -->|"HTTPS"| F["Nginx frontend"]
    U -->|"HTTPS API dan CORS"| A["Nginx API"]
    F -->|"Loopback port 3000"| N["Next.js"]
    A -->|"Loopback port 3001"| E["Express"]
    N -->|"HTTPS login dan proxy berkas"| A
    E --> D["MySQL privat"]
    E --> V["Volume upload persisten"]
    E --> M["Resend"]
```

Siapkan Node.js 22 dan npm, MySQL 8 dengan InnoDB, Git, Nginx, DNS, sertifikat TLS, serta ruang untuk build, database, unggahan, dan backup. Arahkan `kompetisi.example` dan `api.kompetisi.example` ke reverse proxy. Origin API harus dapat diakses dari browser dan runtime Next. Tempatkan tiap repo di direktori release terpisah dan jalankan proses Node sebagai akun OS khusus. Biarkan MySQL dan kedua port aplikasi berada pada jaringan privat atau loopback.

Kapasitas minimum server belum diukur. Pantau CPU saat build, RAM saat upload, latensi query dan ukuran berkas aktual untuk memperkirakan kapasitas. Repo belum menyertakan resep container atau CI produksi.

## Database dan storage

Buat schema dengan akun administrasi MySQL. Gunakan akun runtime dengan hak data minimum serta akun migrasi yang punya izin DDL pada schema aplikasi. Contoh SQL memakai identitas dan kata sandi pengganti. Sesuaikan host akun dengan lokasi runtime dan database.

```sql
CREATE DATABASE IF NOT EXISTS dnroboco
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'dnroboco_app'@'127.0.0.1' IDENTIFIED BY '<password-runtime>';
CREATE USER 'dnroboco_migrator'@'127.0.0.1' IDENTIFIED BY '<password-migrasi>';
GRANT SELECT, INSERT, UPDATE, DELETE ON dnroboco.* TO 'dnroboco_app'@'127.0.0.1';
GRANT ALL PRIVILEGES ON dnroboco.* TO 'dnroboco_migrator'@'127.0.0.1';
```

Simpan URL koneksi runtime dan migrasi secara terpisah. Gunakan URL encoding pada komponen kredensial. Backend menolak username `root` saat `NODE_ENV=production`. Tetapkan `UPLOAD_ROOT=/var/lib/dn-roboco/uploads` atau mount persisten setara. Pastikan pemilik folder sesuai dengan akun systemd. Tempatkan file di luar root pengiriman berkas Nginx agar otorisasi dokumen privat tetap diperiksa di Express.

**Cadangan.** Gunakan akun dump dengan hak yang memadai. Jadwalkan jendela yang menjeda penulisan aplikasi agar dump database dan snapshot unggahan mengacu ke titik yang sama. Jalankan dari direktori cadangan privat. Ganti nama akun contoh sebelum memakai perintah.

```bash
umask 077
mysqldump -h 127.0.0.1 -u akun_backup -p \
  --single-transaction --no-tablespaces dnroboco > dnroboco.sql
tar -czf dnroboco-uploads.tar.gz -C /var/lib/dn-roboco uploads
```

Uji pemulihan di schema kosong dan direktori baru yang terisolasi. Contoh mengimpor ke schema pemulihan yang sudah dibuat dan mengekstrak ke folder terpisah.

```bash
mysql -h 127.0.0.1 -u akun_restore -p dnroboco_restore < dnroboco.sql
mkdir -p /var/lib/dn-roboco-restore
tar -xzf dnroboco-uploads.tar.gz -C /var/lib/dn-roboco-restore
```

Jalankan pemeriksaan koneksi, jumlah record bisnis, dan akses file pada salinan pemulihan. `migrate reset`, `DROP DATABASE` dan `TRUNCATE` dapat menghilangkan data. Prosedur rilis normal memakai migrasi terversi dan cadangan yang telah diperiksa.

## Backend

1. Siapkan `/etc/dn-roboco/backend.env` dengan izin baca terbatas untuk supervisor. Isi `NODE_ENV=production`, `HOST=127.0.0.1`, `PORT=3001`, `DATABASE_URL` akun runtime, `JWT_SECRET` acak minimal 32 byte, `BASE_URL=https://api.kompetisi.example`, `URL_FRONTEND=https://kompetisi.example`, dan `UPLOAD_ROOT` yang persisten. Tambahkan `CORS_ORIGINS` bila perlu. Isi `RESEND_API_KEY` dan `MAIL_FROM` bila memerlukan email tiket dan reset.
2. Siapkan `/etc/dn-roboco/backend-migrate.env` secara terpisah. File ini memuat `DATABASE_URL` akun migrasi. Setelah cadangan siap, jalankan dari release backend.

```bash
npm ci --include=dev
npm run prisma:generate
npm run build
node --env-file=/etc/dn-roboco/backend-migrate.env node_modules/prisma/build/index.js migrate deploy
```

3. Jalankan build yang sudah dihasilkan. Contoh unit systemd memakai direktori release aktif. Sesuaikan path dan pengguna OS.

```ini
[Unit]
Description=DN ROBOCO API
After=network.target

[Service]
User=dnroboco
Group=dnroboco
WorkingDirectory=/srv/dn-roboco/backend/current
EnvironmentFile=/etc/dn-roboco/backend.env
ExecStart=/usr/bin/node dist/index.js
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
```

Host yang mendukung binary Prisma dan filesystem persisten dapat menjalankan perintah Node yang sama. Bila memakai artefak dependency khusus production, jalankan kompilasi dan generate pada tahap build dengan OS dan arsitektur yang kompatibel. Sertakan hasil Prisma Client di runtime. Jalankan migration CLI dari lingkungan yang masih memiliki dependency pengembangan.

## Admin pertama

Seeder proyek dibatasi untuk development. Jika database production masih baru, buat admin pertama melalui tugas provisioning satu kali setelah migrasi. Jalankan sebagai operator berwenang dari release backend. Contoh meminta nilai secara interaktif, menghasilkan hash bcrypt cost 10, memeriksa bentrok email staf dan tim, dan menyimpan role `ADMIN` pada akun baru.

```bash
read -r -p 'Email admin: ' BOOTSTRAP_ADMIN_EMAIL
read -r -s -p 'Kata sandi admin: ' BOOTSTRAP_ADMIN_PASSWORD
printf '\n'
export BOOTSTRAP_ADMIN_EMAIL BOOTSTRAP_ADMIN_PASSWORD
node --env-file=/etc/dn-roboco/backend.env - <<'NODE'
const bcrypt = require('bcrypt')
const { PrismaClient } = require('@prisma/client')
const { z } = require('zod')
const db = new PrismaClient()

async function createAdmin() {
  const email = z.email().max(191).parse(
    process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase()
  )
  const secret = process.env.BOOTSTRAP_ADMIN_PASSWORD ?? ''
  if (secret.length < 12 || Buffer.byteLength(secret, 'utf8') > 72) {
    throw new Error('Gunakan 12 karakter atau lebih, dengan batas 72 byte.')
  }
  const password = await bcrypt.hash(secret, 10)
  await db.$transaction(async (tx) => {
    const staff = await tx.user.findUnique({ where: { email }, select: { role: true } })
    if (staff?.role === 'ADMIN') return
    const team = await tx.team.findUnique({ where: { email }, select: { uid: true } })
    if (staff || team) throw new Error('Email sudah terpakai.')
    await tx.user.create({ data: { email, name: 'Administrator', password, role: 'ADMIN' } })
  }, { isolationLevel: 'Serializable' })
  console.log('Akun admin tersedia.')
}

createAdmin()
  .catch(() => { console.error('Bootstrap admin gagal. Periksa input dan konfigurasi database.'); process.exitCode = 1 })
  .finally(() => db.$disconnect())
NODE
unset BOOTSTRAP_ADMIN_EMAIL BOOTSTRAP_ADMIN_PASSWORD
```

Setelah admin dapat masuk, gunakan tab **Users** untuk staf lain. Atur kategori wasit dan lapangan dari tab **Lapangan**.

## Frontend

Set `NEXT_PUBLIC_API_URL=https://api.kompetisi.example`, `NEXTAUTH_URL=https://kompetisi.example`, `JWT_SECRET` sama persis dengan backend, dan `NEXTAUTH_SECRET` yang berbeda. Berikan environment yang sesuai saat build dan saat server Next mulai. Runtime Next memerlukan koneksi API untuk login dan proxy berkas. `URL_FRONTEND` di backend harus sama dengan origin browser.

Dari release frontend, setelah variabel tersedia, jalankan build dan proses Next.

```bash
npm ci --include=dev
npm run build
npm start -- --hostname 127.0.0.1 --port 3000
```

Untuk systemd, pakai akun OS, `WorkingDirectory` release frontend, `EnvironmentFile` privat dan `Restart=on-failure`. Contoh `ExecStart` adalah `/usr/bin/npm start -- --hostname 127.0.0.1 --port 3000` dengan path npm yang sesuai. Platform terkelola dapat menjalankan FE bila mendukung NextAuth dan route handler server. Build standalone tersedia dengan `NEXT_STANDALONE=1` dan perlu membawa aset `public/` serta `.next/static/`.

## Reverse proxy dan HTTPS

Gunakan sertifikat TLS untuk kedua domain. Pada Nginx, deklarasikan `map` di konteks `http` dan pisahkan virtual host frontend dan API. Ganti nama host dan path sertifikat berikut, lalu validasi konfigurasi lewat `nginx -t` sebelum reload.

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}

server {
    listen 443 ssl;
    server_name kompetisi.example;
    ssl_certificate     /etc/ssl/kompetisi/fullchain.pem;
    ssl_certificate_key /etc/ssl/kompetisi/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}

server {
    listen 443 ssl;
    server_name api.kompetisi.example;
    ssl_certificate     /etc/ssl/api-kompetisi/fullchain.pem;
    ssl_certificate_key /etc/ssl/api-kompetisi/privkey.pem;
    client_max_body_size 128m;

    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
    }
}
```

Atur redirect HTTP ke HTTPS sesuai provisioning sertifikat. Batas body contoh mengakomodasi beberapa unggahan dalam satu formulir. Batas per file mengikuti Multer. Reverse proxy meneruskan host dan protokol bagi sesi frontend. CORS ditentukan oleh Express. Konfigurasi IP proxy tepercaya belum ada di bootstrap Express. Evaluasi strategi rate limit per IP sebelum layanan dipakai serentak dari banyak perangkat.

## Verifikasi dan pemantauan

- Periksa `GET /health` dari internal server dan domain API. HTTP 200 berarti API dapat melakukan query MySQL. Pantau 503 dan latensi.
- Buka frontend melalui HTTPS. Cek login, redirect role, request lintas origin, logo, dokumen privat, dan logout. Konfirmasi origin sesuai setting sesi.
- Verifikasi email dengan penerima yang sah dan periksa izin storage. Uji penugasan dan satu alur laga pada turnamen QA dengan database serta volume terpisah.
- Pantau journal systemd, log Nginx dan MySQL, masa berlaku TLS, ruang disk, RAM, kegagalan email dan retensi backup. Atur rotasi log dan batas izin. Jaga header Bearer, kata sandi, dan payload dokumen tetap di luar log.
- Selaraskan jam server karena masa berlaku sesi, jadwal, timeout Soccer dan log bergantung pada timestamp.

## Update dan rollback

1. Catat commit kedua repo, migrasi terakhir, environment, dan lokasi volume. Cadangkan database dan file pada snapshot yang sama.
2. Siapkan release baru. Verifikasi tipe dan build, siapkan backend kompatibel, lalu jalankan migrasi yang sudah diuji memakai akun migrasi.
3. Pindahkan runtime ke backend dan frontend dari release yang cocok. Restart dengan supervisor, lalu periksa health, login, file, operasional dan hasil. Build ulang frontend jika URL API berubah.
4. Bila aplikasi perlu dikembalikan, gunakan build sebelumnya yang kompatibel dengan schema saat ini. Prisma deploy tidak membatalkan SQL yang telah diterapkan. Untuk perubahan schema yang tidak kompatibel, pilih perbaikan forward atau pemulihan cadangan yang telah diuji, dengan memperhitungkan data yang masuk sejak snapshot.

Lingkungan staging dapat meniru domain, TLS dan reverse proxy memakai schema serta volume terisolasi. Deployment production, pergantian DNS dan restore nyata tidak termasuk verifikasi lokal dokumentasi ini.
