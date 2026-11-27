# Agent Flow - mode simulasi dan API nyata

Aplikasi kantor 2D tanpa framework dan database. Membutuhkan Python 3; tidak perlu paket Python tambahan. Planner, Executor, dan Reviewer dapat memakai provider, key, dan model berbeda. Kolom khusus yang kosong mengambil nilai konfigurasi utama pada kolom yang sama.

## Menjalankan

Setelah file terbaru disalin ke proyek permanen:

```powershell
cd D:\agent-flow
python server.py
```

Buka http://127.0.0.1:8000 lalu muat ulang (Ctrl+F5). Hentikan server lama dahulu dengan Ctrl+C; server harus memakai server.py terbaru. Port alternatif: `python server.py --port 8001`, buka http://127.0.0.1:8001. Server hanya mendengarkan loopback lokal. Jangan membuka index.html langsung atau memakai server statis lain: mode API membutuhkan backend ini.

## Mencoba tanpa biaya API

Pilih Simulasi lokal lalu Mulai simulasi. Skenario tetap: Planner merencanakan, Executor membuat draf, Reviewer meminta satu revisi, Executor memperbaiki, lalu Reviewer menyetujui. Semua keluaran ditandai simulasi. Tidak memakai key, jaringan model, atau database.

## Mencoba API nyata

1. Pilih mode API nyata.
2. Isi API Key utama atau key khusus ketiga agent dari penyedia Chat Completions yang Anda percaya. Key dapat menimbulkan biaya. Konfigurasi utama boleh kosong bila seluruh kolom khusus lengkap.
3. Isi Base URL (misalnya `https://api.openai.com/v1`) atau endpoint lengkap `https://api.openai.com/v1/chat/completions`. Untuk penyedia lain gunakan URL mereka. Root URL otomatis mendapat `/v1/chat/completions`; path base lain mendapat `/chat/completions`. HTTPS wajib untuk semua endpoint provider, termasuk saat aplikasi dijalankan lokal. Endpoint loopback dan jaringan privat ditolak; tes menggunakan transport mock, bukan pengecualian keamanan runtime.
4. Isi ID model utama yang tersedia pada akun/penyedia Anda, atau model khusus tiap agent. Tidak ada model yang diasumsikan tersedia.
5. Isi tugas lalu klik Mulai API nyata. Tugas dan keluaran antar-agent dikirim ke penyedia tersebut. Anda bertanggung jawab memilih endpoint yang dipercaya; key akan dikirim ke endpoint itu.
6. Lihat rencana, draf, catatan Reviewer, setiap hasil revisi, dan hasil akhir/status persetujuan. Keluaran model tetap perlu diperiksa manusia.

Adapter mengirim POST Chat Completions dengan `model`, `messages`, dan `stream: false`, menggunakan Bearer authentication. Provider harus mengembalikan teks pada `choices[0].message.content`. Token streaming upstream tidak digunakan: backend mengalirkan event NDJSON (`application/x-ndjson`) setiap langkah/keluaran agent, bukan menunggu seluruh orkestrasi selesai. Animasi handoff diputar berurutan sehingga tampilan mungkin sedikit tertinggal dari backend.

## Orkestrasi dan revisi

Planner menerima tugas; Executor menerima tugas dan rencana. Reviewer menerima tugas, rencana, dan draf; wajib mengembalikan JSON polos berikut, tanpa code fence:

```json
{"approved": true, "feedback": "Catatan pemeriksaan."}
```

`approved` harus boolean dan `feedback` harus string. Format lain menghasilkan error, bukan persetujuan otomatis. Jika ditolak, Executor menerima draf sebelumnya dan feedback, lalu Reviewer memeriksa ulang. Maksimal 2 putaran revisi (maksimal 7 panggilan model: 1 Planner, 3 Executor, 3 Reviewer). Setelah batas tercapai dan masih ditolak, proses berakhir dengan BELUM DISETUJUI serta draf terakhir, bukan error palsu atau persetujuan otomatis. Tidak ada retry otomatis.

Status: idle, thinking, working, handoff, done. Event: task_started, status_changed, agent_output, handoff, rework_requested, task_completed, error. Setiap event normal membawa sequence, state, dan simulated. DOC menandai hasil awal; R1/R2 berwarna jingga menandai revisi. Log event bisa digulir. Keluaran ditampilkan sebagai teks, bukan HTML/Markdown aktif.

## Error dan Reset

Pesan khusus tersedia untuk key/akses ditolak (401/403), model/endpoint/parameter (400/404/405/422), rate limit/kuota (429), timeout, jaringan/TLS, respons Chat Completions tidak valid, Reviewer tidak valid, dan stream terputus sebelum event terminal. Error tidak mengesahkan hasil. Provider yang tidak mendukung kontrak teks Chat Completions perlu adapter berbeda.

Reset membatalkan fetch/pembacaan stream, animasi, dan timer browser, membersihkan key dan hasil, serta menolak callback sesi lama. Panggilan upstream yang sedang berlangsung TIDAK selalu bisa langsung dihentikan. Backend mendeteksi putus koneksi saat menulis event berikutnya; mungkin ada pekerjaan/panggilan lanjutan sebelum disconnect terdeteksi. Provider dapat tetap menyelesaikan dan menagih panggilan yang sudah diterima. Jangan klik mulai berulang untuk mencoba membatalkan biaya. Timeout upstream 60 detik per operasi jaringan; timeout tanpa event browser 120 detik. Ini bukan batas total durasi tugas.

## Key dan data

Key hanya berada di memori browser/request/backend dan dikirim ke provider yang dikonfigurasi. Keempat input password (utama dan tiga khusus) dibersihkan saat panggilan dimulai atau Reset. Karena tidak disimpan, masukkan kembali key sebelum mengulang mode API. Tidak ada localStorage, database, penulisan key ke disk, atau logging request/key di server. Jangan menaruh key di URL, source code, atau screenshot. Browser extensions dan provider berada di luar kendali aplikasi. HTTP redirect upstream tidak pernah diikuti dan body error provider tidak dibaca atau ditampilkan. URL divalidasi, seluruh jawaban DNS harus berupa IP publik, dan koneksi dikunci ke IP yang sudah divalidasi dengan pemeriksaan sertifikat TLS serta hostname asli. Proxy dari environment tidak dipakai. Validasi DNS diulang pada setiap panggilan; koneksi tidak melakukan resolusi DNS kedua. Hanya file frontend yang diizinkan disajikan server. Aplikasi ini untuk pemakaian lokal, bukan server publik multi-user.

## File dan pengujian

- server.py: server lokal, resolusi konfigurasi per-agent, validasi endpoint/IP, transport HTTPS dengan IP pinning, adapter API, orkestrasi dan NDJSON.
- simulation.js: state/event skenario lokal, tanpa DOM atau API.
- app.js: UI, pembacaan NDJSON bertahap, animasi berurutan, dan kontrol Reset.
- index.html / style.css: kantor, konfigurasi bersama, hasil, log, responsivitas.
- README.md: panduan ini.

Uji manual: jalankan simulasi sampai selesai; Reset saat berjalan lalu langsung mulai ulang. Di mode API, coba tugas pendek dengan endpoint/model yang valid. Periksa respons Reviewer dan hasil revisi. Di layar kecil, geser kantor horizontal; keluaran panjang membungkus, bubble panjang dapat digulir. Preferensi reduced-motion dihormati.

Pengujian otomatis tahap ini memakai mock; tidak membuktikan koneksi/kuota/model provider nyata. API provider nyata belum diuji karena tidak ada key valid yang disediakan. Audit Chrome headless desktop dan emulasi mobile sudah dijalankan; perangkat mobile fisik dan browser lain tetap perlu diuji terpisah.

## Menjalankan tes mock

Dari folder proyek (Node.js hanya diperlukan untuk tes JavaScript, bukan untuk menjalankan aplikasi):

```powershell
python -m unittest discover -s tests -v
node tests/test_frontend.cjs
node tests/test_simulation.cjs
```

Tes menggunakan endpoint loopback dan token dummy; tidak memerlukan API key nyata atau biaya penyedia. Suite test_frontend.cjs memakai DOM mock, stream mock, dan server HTTP lokal sungguhan dengan provider mock. Suite test_browser.cjs terpisah memakai Chrome nyata; keduanya tidak menghubungi provider eksternal.

## Pengaturan lanjutan per-agent

Buka Pengaturan lanjutan, kemudian buka Planner, Executor, atau Reviewer. Setiap bagian bisa ditutup kembali tanpa menghapus input. Fallback dihitung backend sebelum panggilan pertama, per kolom dan per peran:

| Kolom khusus | Jika kosong / hanya spasi |
| --- | --- |
| API Key khusus | API Key utama |
| Base URL/endpoint khusus | Base URL utama |
| Model khusus | Model utama |

Konfigurasi utama boleh sepenuhnya kosong bila ketiga kolom khusus milik SEMUA agent lengkap. Konfigurasi yang tetap tidak lengkap setelah fallback ditolak sebelum panggilan model; pesan menyebut peran yang perlu diperbaiki.

Peringatan yang juga ditampilkan di UI:

> Jika Base URL khusus berbeda tetapi API Key khusus kosong, API Key utama akan dikirim ke penyedia tersebut.

Jangan mengirim key satu provider ke provider lain secara tidak sengaja. Jika mengganti provider, biasanya key dan model juga perlu diganti. Fallback tidak otomatis menguji apakah sebuah key cocok dengan provider tujuan.

Contoh berikut menggunakan domain `.example`, nama model placeholder, dan key milik Anda sendiri; bukan konfigurasi provider yang sudah diuji:

1. **Semua memakai utama:** isi key utama, `https://provider-a.example/v1`, dan `model-a`. Biarkan semua pengaturan khusus kosong.
2. **Executor memakai key berbeda:** isi utama seperti contoh 1. Isi hanya key khusus Executor; URL dan model Executor tetap dari utama.
3. **Reviewer memakai URL dan model berbeda:** isi URL Reviewer `https://provider-b.example/v1` dan model `model-b`. Jika key Reviewer kosong, key utama akan dikirim ke provider B. Isi key Reviewer milik provider B bila berbeda.
4. **Semua memakai provider berbeda, utama kosong:** isi ketiga kolom untuk Planner, Executor, DAN Reviewer. Gunakan key masing-masing provider. Satu kolom efektif kosong saja akan menghasilkan error peran.

Tidak semua provider kompatibel dengan format OpenAI Chat Completions. Implementasi ini memerlukan Bearer authentication, `model` dan `messages`, serta keluaran teks pada `choices[0].message.content`. Provider dengan autentikasi/format berbeda, tools-only output, atau endpoint Responses memerlukan adapter terpisah. Reviewer tetap wajib mengembalikan JSON dengan boolean `approved` dan string `feedback`.

## Kebijakan endpoint dan penggunaan bersama

Semua endpoint provider wajib HTTPS; userinfo (`user:pass@host`), query, fragment (termasuk delimiter kosong), karakter kontrol, dan backslash ditolak. Host localhost, loopback, link-local/metadata, private, multicast, reserved dan alamat khusus/tunnel yang berisiko ditolak. Bila DNS mengembalikan campuran IP publik dan privat, seluruh endpoint ditolak sebelum key dikirim. Tidak ada opsi browser untuk menonaktifkan pemeriksaan tersebut. Provider LAN/lokal tidak didukung kebijakan ini.

Server bawaan tetap terikat `127.0.0.1`; HTTP antara browser dan server hanya untuk pengembangan di komputer yang sama. Aplikasi belum menyediakan mode server publik/bersama. Jika diterapkan untuk pengguna bersama, gunakan gateway HTTPS yang diautentikasi, pembatasan akses/kuota, serta firewall egress. Jangan mengubah bind ke `0.0.0.0` atau mempublikasikan port HTTP ini secara langsung. Pemeriksaan Host/Origin saat ini sengaja hanya menerima alamat loopback; reverse proxy tidak otomatis didukung dan perlu konfigurasi deployment tersendiri. Kebijakan endpoint HTTPS/IP publik tetap berlaku terlepas dari bagaimana UI diakses.

Error provider selalu diganti dengan pesan kategori aman dan nama peran yang gagal, bukan body error, URL, Authorization header, atau pesan exception mentah. Key yang diterima disensor dari pesan/hasil event bila dipantulkan sebagai teks literal atau escape JSON. Ini pertahanan tambahan; tidak menyatakan deteksi semua encoding rahasia yang mungkin dibuat provider. Tidak ada log key atau konfigurasi ke disk; key masih berada sementara di memori dan dikirim ke endpoint efektif yang dipilih.

## Cakupan tes tahap per-agent

Suite mock mencakup semua memakai utama, override key saja, override URL/model dengan key fallback, semua khusus dengan utama kosong, whitespace fallback, konfigurasi tidak lengkap, endpoint tidak valid, DNS privat/campuran, koneksi IP terkunci dan TLS hostname, redirect ditolak, serta error peran tanpa kebocoran key. Tes UI mock memeriksa payload per-agent, pembersihan empat key, rendering teks aman, stream terputus dan Reset. Tes orkestrasi/revisi tahap sebelumnya tetap dijalankan.

Belum ada provider nyata yang dinyatakan berhasil diuji: tidak ada key valid yang digunakan. Chrome desktop dan emulasi mobile 390/320 px sudah diaudit. Perangkat fisik, browser lain, dan deployment HTTPS bersama belum diuji.

UI memeriksa GET /api/capabilities sebelum mengirim key. Jika backend lama belum mendukung konfigurasi per-agent, permintaan ditolak di browser: hentikan server lama dan jalankan server.py terbaru.

## Demo: preset, fase, dan tampilan

Tiga tombol preset mengisi tugas tentang botol minum pintar, ide konten kedai kopi, atau rencana peluncuran aplikasi pengingat belajar. Memilih preset tidak menjalankan proses. Tugas tetap dapat diedit sebelum Mulai. Setelah mulai, tugas/preset dikunci sementara agar teks tugas tidak berubah di tengah rekaman; Reset atau proses selesai membuka edit kembali. Reset mempertahankan tugas dan konfigurasi non-key, tetapi menghapus key, hasil, log, animasi, dan status proses.

Toolbar Mulai, Reset, dan Jalankan lagi berada tepat sebelum kantor dan tetap terjangkau saat halaman digulir. Jalankan lagi aktif setelah proses berakhir atau error, dan memulai sesi baru dengan tugas saat ini. Pada mode API, isi ulang key sebelum menjalankan lagi; tidak ada key yang disimpan untuk pemakaian ulang.

Fase siap, berpikir, bekerja, handoff, revisi, selesai, dan error memakai label serta simbol. Handoff biru menampilkan pengirim dan penerima. Revisi jingga menampilkan R1/R2 pada paket dan badge agent. Indikator titik aktif dan teks Proses sedang berjalan menunjukkan proses belum selesai. Status bahasa Indonesia adalah label tampilan; kode status/event backend tetap sama.

Untuk rekaman, gulir ke toolbar dan kantor, pilih mode simulasi jika hanya ingin demo tanpa biaya. Buka demo desktop pada lebar sekitar 1280-1440 px bila memungkinkan; layar sempit tetap dapat menggeser kantor horizontal. Simulasi diberi jeda baca 1,8 detik per keluaran; handoff berjalan 2,6 detik dan pengiriman paket 1,9 detik, berurutan. Preferensi reduced-motion memangkas gerakan. Ini hanya pengaturan waktu tampilan/simulasi: isi keluaran API nyata tidak diganti atau dipalsukan.

Bubble memiliki area baca tersendiri di atas furnitur; teks panjang bisa digulir. Hasil, pesan error, dan log membungkus teks panjang dan dapat digulir dalam panelnya; tidak ada pemotongan isi menggunakan elipsis. Form memakai label di atas input, dua kolom desktop dan satu kolom mobile.

Uji singkat: klik tiap preset dan edit tugas; Mulai simulasi; amati fase serta badge revisi; Reset saat karakter bergerak; segera Mulai lagi; setelah selesai klik Jalankan lagi. Pada mode API, masukkan key lagi sebelum pengulangan. Tes otomatis mencakup ketiga preset persis sesuai teks, fase/status, teks/error panjang, Reset saat animasi menunggu, serta pengulangan. Tes layout statis memeriksa asosiasi label, breakpoint, dan aturan wrapping/scroll; bukan pengganti rendering browser desktop/mobile. Pada audit akhir, Chrome headless berhasil dirender dan diuji otomatis; hasil tangkapan layar juga diperiksa.

## Audit akhir (27 November 2026)

Lihat AUDIT.md untuk cakupan dan batasan. Audit menemukan dan memperbaiki race saat Reset menunggu JSON capabilities: respons sesi lama kini tidak boleh membaca, membersihkan, atau mengirim input key sesi baru. JSON Reviewer dengan nama kolom duplikat ditolak sebagai ambigu. Frontend memvalidasi sequence, state, peran, revision/revisions 0-2, serta boolean approval sebelum menampilkan event. Endpoint HEAD memakai whitelist yang sama dengan GET; error internal tetap menghasilkan NDJSON berurutan dan aman. Target gulir fase/hasil diberi offset dinamis agar toolbar lengket tidak menutupi judul.

Jalankan pemeriksaan dari folder proyek:

```powershell
python -B -m unittest discover -s tests -v
node --check app.js
node --check simulation.js
node tests/test_frontend.cjs
node tests/test_simulation.cjs
node tests/test_browser.cjs
```

Tes JavaScript membutuhkan Node.js modern dengan fetch global. Tes browser juga memerlukan WebSocket global dan Chrome. Lokasi Chrome Windows dideteksi secara default; set variabel AGENT_FLOW_BROWSER_PATH ke executable Chrome bila perlu. Bila prasyarat tidak tersedia, test_browser.cjs mencetak SKIP, bukan bukti kelulusan browser. Tes itu memakai profil sementara, mode headless, dan fixture lokal (termasuk flag no-sandbox khusus lingkungan pengujian); jangan gunakan profil uji untuk key nyata. Tidak membutuhkan npm atau paket Python tambahan.

Tes browser menguji form desktop, mobile emulation 390/320 px, preset/edit tugas, handoff dan revisi, Reset saat animasi aktif, restart/rerun, keluaran panjang yang tetap berupa teks, pesan error panjang, serta tidak adanya exception JavaScript tak tertangani. Pemeriksaan visual dilakukan pada tangkapan layar; ini bukan pengujian sentuhan atau perangkat mobile fisik. Seluruh inferensi pada tes adalah mock. Test fixture tests/http_mock_fixture.py hanya dijalankan oleh tes dan tidak pernah menghubungi provider nyata.

Batas revisi berlaku per tugas/request, bukan kuota global antar-tab atau antar-pengguna. Mengirim request baru atau Mulai ulang memulai tugas baru; pekerjaan upstream lama mungkin masih ditagih setelah Reset. Tidak ada jaminan pembatalan provider instan. Batas respons provider 2 MB dan batas buffer event frontend 3 juta karakter menghasilkan error jika terlampaui, bukan pemotongan hasil diam-diam. Resolver DNS dan setiap alamat yang dicoba dapat menambah durasi; timeout bukan batas wall-clock seluruh tugas.

File audit-manifest.json berisi ukuran dan SHA-256 keenam file utama, dokumentasi audit, serta seluruh file tes. Manifest tidak memuat key dan tidak disajikan lewat HTTP. Node.js digunakan untuk tes saja; aplikasi tetap dijalankan dengan Python dan browser.
