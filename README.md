# Dashboard Predictive Maintenance Motor Listrik

Aplikasi IoT industri untuk memantau kondisi motor listrik secara real-time melalui **MQTT**, menyimpan histori ke **SQLite** via **Django**, dan menampilkannya pada **Node.js/Express** (Landing Page 3D Three.js + Dashboard Chart.js).

> **Catatan:** Dashboard ini hanya menerima, memvalidasi, menyimpan, mengevaluasi ambang batas status, dan memvisualisasikan data telemetry dari payload MQTT. Tidak ada model ML/AI di dalam aplikasi ini.

---

## Arsitektur

```text
[Sensor / Simulator]
        │  MQTT publish (QoS 1)
        ▼
[Mosquitto Broker (:1883)]
        │                         │
        │ subscribe               │ subscribe (relay real-time)
        ▼                         ▼
[Django (mqtt_subscriber)]   [Node.js/Express (:3000)]
  - validasi & simpan          - serve landing 3D & dashboard
  - hitung status (RMS/suhu)   - Socket.IO relay ke browser
  - publish status ke MQTT     - proxy /api/* ke Django (:8000)
        │                         │
        ▼                         ▼
     [SQLite (WAL)]          [Browser Dashboard]
```

---

## Prasyarat

- **Python 3.10+**
- **Node.js 18+**
- **Eclipse Mosquitto** (via Docker `docker compose` atau instalasi Mosquitto lokal di Windows/Linux)

---

## 1. Instalasi

### A. Salin Konfigurasi Environment
Salin `.env.example` menjadi `.env` di root project (dan opsional di `backend/` serta `frontend/`):

```powershell
Copy-Item .env.example .env
```

### B. Setup Backend Django
```powershell
cd backend
python -m venv venv
.\venv\Scripts\Activate.ps1
pip install -r requirements.txt
python manage.py makemigrations monitoring
python manage.py migrate
python generate_data.py --reset
python manage.py createsuperuser
```

### C. Setup Frontend Node.js/Express
```powershell
cd ..\frontend
npm.cmd install
```
*(Catatan Windows: gunakan `npm.cmd` jika PowerShell memblokir eksekusi `npm.ps1`)*

### D. Setup Simulator
```powershell
cd ..\simulator
pip install -r requirements.txt
```

---

## 2. Cara Menjalankan

Jalankan masing-masing service pada terminal terpisah:

1. **MQTT Broker (Mosquitto)**:
   ```powershell
   docker compose up -d
   ```
   *(Jika tidak menggunakan Docker, jalankan `mosquitto -c mosquitto\mosquitto.conf -v` dari instalasi Mosquitto lokal).*

2. **Django REST API** (`backend/`):
   ```powershell
   python manage.py runserver 8000
   ```

3. **Django MQTT Subscriber** (`backend/`):
   ```powershell
   python manage.py mqtt_subscriber
   ```

4. **Node.js / Express Server** (`frontend/`):
   ```powershell
   npm.cmd start
   ```

5. **Simulator Telemetry** (`simulator/`):
   ```powershell
   python simulate.py --motor-id motor-01 --scenario normal --interval 1
   ```

Buka browser:
- **Dashboard Terpadu (3D Unit, Sparklines, Data & Analitik, Status)**: `http://localhost:3000/` (atau `http://localhost:3000/dashboard`)
- **Django Admin (ubah Threshold)**: `http://localhost:8000/admin`

---

## 3. Pengujian Skenario Simulator

Uji perubahan **Status Vibration** dan **Status Temperature** dengan mengganti `--scenario`:

- Normal:
  ```powershell
  python simulate.py --motor-id motor-01 --scenario normal
  ```
- Overheating (suhu naik bertahap melewati warning 70°C & critical 85°C):
  ```powershell
  python simulate.py --motor-id motor-01 --scenario overheating
  ```
- Bearing Fault (vibrasi & noise meningkat):
  ```powershell
  python simulate.py --motor-id motor-01 --scenario bearing_fault
  ```
- Random Spike:
  ```powershell
  python simulate.py --motor-id motor-01 --scenario random_spike
  ```

---

## 4. Konfigurasi Satuan & Retensi Data

- **Ubah Satuan Chart/Tooltip**: Edit `units.config.json` di root project (misal ganti `m/s` menjadi `µm` atau `dB`), lalu refresh browser.
- **Prune Data Lama (Retensi SQLite)**:
  ```powershell
  python manage.py prune_telemetry --days 30
  ```

---

## 5. Deploy ke VPS dengan Docker & Nginx (Port 3016)

Seluruh stack (**Mosquitto**, **Django + Gunicorn**, **MQTT Subscriber**, **Express**, dan **Nginx** pada port `3016`) sudah siap dijalankan menggunakan Docker Compose:

1. **Salin konfigurasi environment VPS** di server:
   ```bash
   cp .env.vps.example .env
   ```
   *(Edit `DJANGO_SECRET_KEY` dengan string acak yang aman).*

2. **Build dan jalankan seluruh container**:
   ```bash
   docker compose up -d --build
   ```

3. **Isi data demo awal (opsional)** atau buat akun Django Admin:
   ```bash
   docker compose exec backend python generate_data.py --reset
   docker compose exec backend python manage.py createsuperuser
   ```

4. **Buka port firewall di VPS** (`3016` untuk web & `1883` untuk MQTT sensor):
   ```bash
   sudo ufw allow 3016/tcp
   sudo ufw allow 1883/tcp
   ```

5. **Akses Dashboard**:
   - Domain: `http://dev.nayakacloud.com:3016`
   - IP Publik: `http://110.232.92.134:3016`
   - Django Admin: `http://dev.nayakacloud.com:3016/admin/`

---

## 6. Troubleshooting

- **Dashboard menampilkan "MQTT: Terputus"**: Pastikan broker Mosquitto berjalan di port `1883` (`MQTT_HOST` dan `MQTT_PORT` di `.env` sesuai).
- **Data tidak muncul di chart**: Pastikan `python manage.py mqtt_subscriber` dan `simulator/simulate.py` keduanya berjalan dan menggunakan `motor-id` yang sama.
- **`npm` error `UnauthorizedAccess` di PowerShell**: Gunakan `npm.cmd install` dan `npm.cmd start`.
