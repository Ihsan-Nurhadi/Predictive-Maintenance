# PROMPT: Dashboard Predictive Maintenance Motor Listrik

## 1. Peran & Tujuan

Kamu adalah seorang senior full-stack engineer yang berpengalaman di aplikasi IoT industri. Bangun sebuah **dashboard predictive maintenance** untuk memantau kondisi motor listrik secara real-time. Data dikirim dari mesin ke dashboard melalui **MQTT**, disimpan di **SQLite**, diproses oleh backend **Django**, dan ditampilkan oleh frontend **Node.js/Express**.

Hasil akhir harus berupa **project yang bisa langsung dijalankan** (lengkap dengan struktur folder, seluruh source code, file konfigurasi, simulator data, dan README cara menjalankan). Jangan hanya memberi potongan kode atau pseudo-code.

---

## 2. Tech Stack (Wajib)

| Layer | Teknologi |
|---|---|
| Frontend server | Node.js + Express |
| Frontend UI | Bebas (disarankan vanilla JS/HTML/CSS atau React + Vite). Pilih yang paling ringan dan jelaskan alasannya |
| Backend | Django + Django REST Framework |
| Database | SQLite |
| Protokol mesin → dashboard | MQTT (broker Mosquitto) |
| Chart | Bebas (disarankan Chart.js, ECharts, atau uPlot) |
| 3D landing page | Three.js (atau React Three Fiber jika memakai React) |

Tambahan yang diperbolehkan: `paho-mqtt` (Django), `mqtt.js` dan `socket.io` atau SSE (Express), `docker-compose` untuk Mosquitto.

---

## 3. Arsitektur

```
[Sensor / Mesin]
      │  MQTT publish
      ▼
[MQTT Broker (Mosquitto)]
      │                         │
      │ subscribe               │ subscribe (relay real-time)
      ▼                         ▼
[Django Backend]          [Node.js/Express]
  - ingest & simpan         - serve frontend
  - hitung status           - relay data live ke browser
  - REST API histori        - proxy REST ke Django
      │                         │
      ▼                         ▼
   [SQLite]                 [Browser Dashboard]
```

Aturan arsitektur:
1. Django menjalankan MQTT subscriber sebagai **management command** terpisah (contoh: `python manage.py mqtt_subscriber`), bukan di dalam request cycle.
2. Django bertanggung jawab atas: validasi payload, penyimpanan ke SQLite, perhitungan status, dan REST API data historis.
3. Express bertanggung jawab atas: menyajikan halaman, relay data live ke browser (Socket.IO atau SSE), dan proxy ke REST API Django.
4. Django mempublikasikan hasil status ke topik MQTT terpisah agar Express bisa meneruskannya ke browser.

---

## 4. Parameter yang Diukur

| No | Parameter | Tipe tampilan | Satuan |
|---|---|---|---|
| 1 | Temperature | **Chart** | °C |
| 2 | Speed sumbu X | **Chart** | m/s |
| 3 | Speed sumbu Y | **Chart** | m/s |
| 4 | Speed sumbu Z | **Chart** | m/s |
| 5 | Displacement X | **Chart** | m/s |
| 6 | Displacement Z | **Chart** | m/s |
| 7 | Noise | **Chart** | m/s |
| 8 | Status berdasarkan Vibration | **Status card** (bukan chart) | Normal / Warning / Critical |
| 9 | Status berdasarkan Temperature | **Status card** (bukan chart) | Normal / Warning / Critical |

Catatan satuan:
- Parameter 2–7 ditampilkan dalam **m/s** sesuai kebutuhan. Simpan satuan di **satu file konfigurasi** (`units.config`) agar mudah diganti nanti tanpa mengubah kode (misalnya displacement menjadi µm atau mm, noise menjadi dB).
- Label satuan pada sumbu chart, tooltip, dan tabel harus diambil dari konfigurasi tersebut.

---

## 5. Spesifikasi MQTT

**Broker:** Mosquitto, host dan port diambil dari `.env`.

**Topik:**

| Topik | Arah | Keterangan |
|---|---|---|
| `factory/motor/{motor_id}/telemetry` | Mesin → Dashboard | Data sensor |
| `factory/motor/{motor_id}/status` | Django → Express | Hasil status (vibration & temperature) |

**Payload telemetry (JSON):**

```json
{
  "motor_id": "motor-01",
  "timestamp": "2026-12-01T10:15:30Z",
  "temperature": 62.4,
  "speed_x": 2.1,
  "speed_y": 1.8,
  "speed_z": 2.4,
  "displacement_x": 0.35,
  "displacement_z": 0.41,
  "noise": 0.72
}
```

**Payload status (JSON):**

```json
{
  "motor_id": "motor-01",
  "timestamp": "2026-12-01T10:15:30Z",
  "vibration_status": "normal",
  "temperature_status": "warning"
}
```

Persyaratan:
- QoS 1 untuk telemetry.
- Validasi payload: field wajib, tipe angka, dan rentang wajar. Payload tidak valid dicatat ke log dan dibuang, jangan sampai membuat subscriber crash.
- Auto-reconnect ke broker dengan exponential backoff.
- Dukungan multi-motor melalui `motor_id` (default tampilkan satu motor, tetapi struktur data siap untuk lebih dari satu).

---

## 6. Backend Django

### 6.1 Model (SQLite)

- **Motor**: `motor_id` (unique), `name`, `location`, `created_at`
- **Telemetry**: `motor` (FK), `timestamp` (index), `temperature`, `speed_x`, `speed_y`, `speed_z`, `displacement_x`, `displacement_z`, `noise`
- **StatusLog**: `motor` (FK), `timestamp`, `vibration_status`, `temperature_status`
- **ThresholdConfig**: `motor` (FK), `parameter`, `warning_value`, `critical_value`

### 6.2 Logika Status

- **Status Temperature** dihitung dari `temperature` terhadap ambang warning dan critical.
- **Status Vibration** dihitung dari nilai gabungan (RMS) dari `speed_x`, `speed_y`, `speed_z` terhadap ambang warning dan critical.
- Keluaran: `normal`, `warning`, `critical`.
- Ambang batas disimpan di `ThresholdConfig` dan bisa diubah lewat Django Admin. Berikan nilai default yang masuk akal dan beri komentar bahwa nilai tersebut harus disesuaikan dengan spesifikasi motor sebenarnya (misalnya mengacu ISO 10816 / ISO 20816 untuk vibrasi).
- Tambahkan **debounce/hysteresis** sederhana agar status tidak berkedip saat nilai berada di sekitar ambang.

### 6.3 REST API

| Endpoint | Fungsi |
|---|---|
| `GET /api/motors/` | Daftar motor |
| `GET /api/motors/{id}/telemetry/?from=&to=&limit=` | Histori telemetry |
| `GET /api/motors/{id}/latest/` | Data terbaru + status |
| `GET /api/motors/{id}/status-history/` | Riwayat perubahan status |
| `GET /api/motors/{id}/thresholds/` | Ambang batas aktif |
| `GET /api/health/` | Health check |

Persyaratan: pagination, filter rentang waktu, CORS terbatas ke origin frontend, dan pengaturan SQLite WAL mode agar tulis dan baca bersamaan lebih aman.

### 6.4 Retensi Data

Sediakan management command pembersih data (`python manage.py prune_telemetry --days 30`) agar SQLite tidak membengkak.

---

## 7. Frontend (Node.js/Express)

### 7.1 Struktur Halaman

1. **Landing page** (`/`)
2. **Dashboard** (`/dashboard`)

### 7.2 Landing Page

**Konsep:** halaman pembuka dengan **model 3D motor listrik** sebagai elemen utama, mengacu pada gambar referensi yang dilampirkan (motor listrik industri berwarna biru dengan sensor kecil terpasang di bodi).

**Persyaratan model 3D:**
- Render dengan Three.js.
- Jika file model `.glb` tidak tersedia, buat motor **secara prosedural** dari primitif: bodi silinder dengan sirip pendingin, end-cap depan dan belakang, poros logam, terminal box di atas, kaki dudukan (base mount), dan sensor kecil di bodi. Warna utama **biru industri** dengan poros berwarna logam.
- Sediakan juga jalur untuk memuat `.glb` eksternal (`/assets/models/motor.glb`) dengan fallback otomatis ke model prosedural.
- Interaksi: rotasi pelan otomatis, drag untuk memutar, zoom terbatas. Hentikan auto-rotate saat pengguna berinteraksi.
- Pencahayaan: soft, natural (kombinasi hemisphere/ambient + directional light dengan bayangan lembut). Material PBR standar.
- Responsif dan ringan: batasi pixel ratio, pause render saat tab tidak aktif, dan beri loading indicator sederhana.

**Gaya visual landing page (WAJIB):**
- **Minimalis.** Latar polos (putih/abu sangat terang atau abu gelap netral), tipografi bersih, whitespace lega.
- **DILARANG: efek glow, neon, bloom, outer glow, gradient berpendar, partikel bercahaya, garis cahaya, dan warna fluoresen.** Tidak ada `box-shadow` berwarna terang, tidak ada `text-shadow` glow, dan tidak ada post-processing bloom di Three.js.
- Elemen UI di luar model 3D cukup: judul, satu kalimat deskripsi, dan satu tombol **"Buka Dashboard"**. Tidak ada panel melayang, hologram, atau grafik dekoratif seperti pada gambar referensi. Gambar referensi hanya dipakai untuk **bentuk dan warna motor**, bukan untuk gaya efeknya.
- Palet warna terbatas: 1 warna aksen (biru), netral, dan warna status (hijau/kuning/merah) hanya di dashboard.

### 7.3 Dashboard

**Layout:**
- Header: nama motor, indikator koneksi (MQTT/live), waktu update terakhir.
- Baris atas: **2 status card**
  - **Status Vibration** (Normal / Warning / Critical)
  - **Status Temperature** (Normal / Warning / Critical)
  - Tampilkan nilai terkini dan ambangnya. Warna status solid dan datar (tanpa glow).
- Area chart (7 chart, real-time, grid responsif):
  1. Temperature (°C)
  2. Speed X (m/s)
  3. Speed Y (m/s)
  4. Speed Z (m/s)
  5. Displacement X (m/s)
  6. Displacement Z (m/s)
  7. Noise (m/s)
- Setiap chart menampilkan: judul, satuan, nilai terkini, dan **garis ambang warning/critical** untuk parameter yang punya ambang.

**Fitur chart:**
- Update real-time dengan jendela data bergulir (misalnya 60 detik terakhir) tanpa re-render penuh.
- Pemilih rentang waktu: Live, 15 menit, 1 jam, 24 jam (mengambil dari REST API untuk histori).
- Tooltip dengan timestamp dan nilai, tombol pause/resume, dan ekspor CSV untuk rentang yang dipilih.
- Tangani data hilang (gap pada garis) dan tampilkan peringatan "tidak ada data" jika tidak ada pesan lebih dari N detik.

**Gaya visual dashboard:** tetap minimalis, flat, tanpa glow/neon/bayangan berpendar. Dukung light mode, dark mode opsional. Pastikan kontras dan keterbacaan baik, dan jangan mengandalkan warna saja untuk status (sertakan teks/ikon).

### 7.4 Express

- Menyajikan file statis dan halaman.
- Terhubung ke MQTT broker (`mqtt.js`), lalu meneruskan telemetry dan status ke browser lewat Socket.IO atau SSE.
- Proxy `/api/*` ke Django.
- Konfigurasi lewat `.env`, logging yang rapi, dan penanganan error.

---

## 8. Simulator Data (Wajib)

Buat skrip simulator (Node.js atau Python) yang mem-publish telemetry ke MQTT setiap 1 detik agar dashboard bisa diuji tanpa mesin asli:
- Menghasilkan data realistis dengan noise acak kecil.
- Mode skenario: `normal`, `overheating` (suhu naik bertahap), `bearing_fault` (vibrasi dan noise naik), `random_spike`.
- Parameter lewat CLI: `--motor-id`, `--scenario`, `--interval`.

---

## 9. Struktur Folder yang Diharapkan

```
predictive-maintenance/
├── README.md
├── docker-compose.yml          # Mosquitto
├── mosquitto/mosquitto.conf
├── backend/                    # Django
│   ├── manage.py
│   ├── requirements.txt
│   ├── config/                 # settings, urls
│   └── monitoring/             # models, views, serializers, services, management/commands
├── frontend/                   # Node.js/Express
│   ├── package.json
│   ├── server.js
│   ├── .env.example
│   └── public/
│       ├── index.html          # landing
│       ├── dashboard.html
│       ├── css/
│       ├── js/                 # three scene, charts, socket client
│       └── assets/models/
└── simulator/
```

---

## 10. Kualifikasi & Kriteria Penerimaan

Hasil dianggap selesai jika:

- [ ] Semua service dapat dijalankan mengikuti README (maksimal beberapa perintah).
- [ ] Simulator mengirim data → muncul di dashboard dalam kurang dari 2 detik.
- [ ] Data tersimpan di SQLite dan dapat diambil lewat REST API.
- [ ] 7 chart (parameter 1–7) tampil dan update real-time dengan satuan sesuai konfigurasi.
- [ ] 2 status card (parameter 8–9) berubah sesuai skenario simulator.
- [ ] Landing page menampilkan motor 3D yang dapat diputar, dengan tampilan minimalis dan **tanpa efek glow/neon**.
- [ ] Ambang batas dapat diubah lewat Django Admin tanpa mengubah kode.
- [ ] Reconnect otomatis berfungsi saat broker dimatikan lalu dinyalakan kembali.
- [ ] Payload tidak valid tidak membuat sistem crash.
- [ ] Tidak ada kredensial yang di-hardcode (gunakan `.env` + `.env.example`).
- [ ] Kode rapi, diberi komentar seperlunya, dan konsisten.

---

## 11. Di Luar Lingkup (Jangan Dibuat Dulu)

- Model machine learning prediktif sesungguhnya (RUL, deteksi anomali). Siapkan saja **titik integrasi** (service class kosong yang terdokumentasi) agar bisa ditambahkan nanti.
- Autentikasi pengguna lengkap dan multi-tenant.
- Deployment produksi (cukup catatan singkat di README).

---

## 12. Cara Kerja yang Diharapkan

1. Mulai dengan ringkasan rencana singkat (asumsi dan keputusan teknis).
2. Tampilkan struktur folder.
3. Berikan kode lengkap per file, berurutan: broker → backend → simulator → frontend.
4. Tutup dengan README: instalasi, menjalankan, pengujian dengan simulator, dan troubleshooting.
5. Jika ada informasi yang belum jelas (misalnya nilai ambang sebenarnya, jumlah motor), **buat asumsi yang masuk akal, tulis asumsinya secara eksplisit**, dan lanjutkan, jangan berhenti untuk bertanya.
