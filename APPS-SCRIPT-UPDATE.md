# Pembaruan Google Apps Script

Versi backend lengkap yang menggabungkan fitur di bawah tersedia di [AppsScript-TPFX-Complete.gs](./AppsScript-TPFX-Complete.gs). File sumber yang dibagikan di chat tidak diubah; file baru tersebut dibuat sebagai salinan lengkap dengan perubahan.

**Penting sebelum mengganti Code.gs:** lampiran sumber yang diterima berisi placeholder kosong `DATABASE_DATA`. Jika Code.gs yang sedang terpasang memuat daftar kontak asli, salin isi array `DATABASE_DATA` yang asli ke file lengkap ini terlebih dahulu agar daftar itu tidak hilang setelah deploy. Jangan menyalin ulang `setup()` sebelum memeriksa akun yang sudah ada; fungsi `setup()` membuat sheet tambahan dan menjaga nama/password akun lama.

Untuk database baru yang belum mempunyai akun manager, isi Script Properties `INITIAL_BM_PASSWORD` dan `INITIAL_DM_PASSWORD` dengan password sementara minimal 12 karakter sebelum menjalankan `setup()`, kemudian hapus kedua property setelah akun dibuat dan atur password melalui proses yang aman. Jangan simpan password di repository.

File ini tetap memuat penjelasan perubahan dan endpoint per bagian sebagai referensi. Untuk instalasi penuh, gunakan file `.gs` lengkap; tidak perlu menempelkan endpoint satu per satu dari bagian bawah.

## 1. Ganti fungsi `ensureManager_`

Ganti fungsi lama dengan fungsi ini. Nama BM/DM yang telah diubah lewat profil tidak akan dikembalikan ke nama awal setiap kali `setup()` dijalankan.

```javascript
function ensureManager_(username, password, nama, role) {
  const r = findUser_(username);

  if (!r) {
    ensureUser_(username, password, nama, role);
    return;
  }

  const sh = users_();

  // Pertahankan nama yang telah diubah oleh pemilik akun.
  sh.getRange(r.idx, 4).setValue('Y');
  sh.getRange(r.idx, 5).setValue(String(role).toUpperCase());
}
```

## 2. Ganti fungsi `api_()`

Ganti fungsi `api_()` lama dengan fungsi ini:

```javascript
function api_() {
  return {
    login: login,
    logout: logout,
    ubahPassword: ubahPassword,
    loadState: loadState,
    saveState: saveState,
    dashboardDM: dashboardDM,
    uploadImg: uploadImg,
    listUsers: listUsers,
    createUser: createUser,
    resetBDOPassword: resetBDOPassword,
    updateBDOTarget: updateBDOTarget,
    updateProfile: updateProfile,
    updateProfilePhoto: updateProfilePhoto,
    deleteUser: deleteUser,
    databaseData: databaseData,
    importContacts: importContacts,
    setContactStatus: setContactStatus,
    addContactToPipeline: addContactToPipeline,
    storageReport: storageReport,
    storageCleanup: storageCleanup,
    teamLeads: teamLeads,
    chatNotificationSummary: chatNotificationSummary,
    checkSession: checkSession,
    socialFeed: socialFeed,
    recentPosts: recentPosts,
    createPost: createPost,
    deletePost: deletePost,
    togglePostLike: togglePostLike,
    togglePostPin: togglePostPin,
    postComments: postComments,
    addPostComment: addPostComment,
    chatContacts: chatContacts,
    chatHistory: chatHistory,
    chatSync: chatSync,
    sendChat: sendChat,
    chatGroups: chatGroups,
    createChatGroup: createChatGroup,
    deleteChatGroup: deleteChatGroup,
    groupHistory: groupHistory,
    sendGroupChat: sendGroupChat,
    globalChatHistory: globalChatHistory,
    sendGlobalChat: sendGlobalChat
  };
}
```

Jangan menghapus endpoint lain yang sudah ada.

## 3. Reset password dan target aktivitas BDO

Tempel dua endpoint berikut ke Code.gs. Reset password memakai helper hash yang sudah digunakan login (`hash_(username, password)`), hanya mengizinkan target role BDO, dan mencabut semua sesi aktif target. Sampaikan password sementara kepada BDO secara pribadi.

Target aktivitas disimpan sebagai override di Script Properties agar tidak tertimpa state lama saat aplikasi BDO melakukan sinkronisasi otomatis.

```javascript
function activityTargetKey_(username) {
  return 'activity_target_' + String(username).toLowerCase();
}


function resetBDOPassword(t, username, newPassword) {
  const caller = user_(t);
  if (!caller) return { err: 'AUTH' };

  const callerRole = role_(t);
  if (callerRole != 'BM' && callerRole != 'DM') {
    return { err: 'Akses ditolak' };
  }

  username = String(username || '').trim();
  newPassword = String(newPassword || '');
  if (!username) return { err: 'Username BDO tidak valid' };
  if (newPassword.length < 6 || newPassword.length > 128) {
    return { err: 'Password harus terdiri dari 6 sampai 128 karakter' };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const target = findUser_(username);
    if (!target || String(target[4]).toUpperCase() != 'BDO') {
      return { err: 'Akun BDO tidak ditemukan atau tidak aktif' };
    }

    users_().getRange(target.idx, 2).setValue(hash_(target[0], newPassword));

    const properties = PropertiesService.getScriptProperties();
    const all = properties.getProperties();
    const targetUsername = String(target[0]).toLowerCase();
    Object.keys(all).forEach(key => {
      if (key.indexOf('t_') != 0) return;
      const sessionUsername = String(all[key]).split('|')[0];
      if (sessionUsername.toLowerCase() == targetUsername) {
        properties.deleteProperty(key);
      }
    });
  } finally {
    lock.releaseLock();
  }

  return { ok: 1 };
}


function updateBDOTarget(t, username, targetValue) {
  const caller = user_(t);
  if (!caller) return { err: 'AUTH' };

  const callerRole = role_(t);
  if (callerRole != 'BM' && callerRole != 'DM') {
    return { err: 'Akses ditolak' };
  }

  username = String(username || '').trim();
  const target = Number(targetValue);
  if (!username) return { err: 'Username BDO tidak valid' };
  if (!Number.isInteger(target) || target < 1 || target > 1000) {
    return { err: 'Target harus bilangan bulat antara 1 sampai 1000' };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const account = findUser_(username);
    if (!account || String(account[4]).toUpperCase() != 'BDO') {
      return { err: 'Akun BDO tidak ditemukan atau tidak aktif' };
    }

    PropertiesService.getScriptProperties()
      .setProperty(activityTargetKey_(account[0]), String(target));
  } finally {
    lock.releaseLock();
  }

  return { ok: 1, target: target };
}
```

**Pertahankan target saat state dimuat/disimpan:**

1. Pada `loadState(t)`, tambahkan properti `target` pada object hasil sukses. Ambil nilainya dari override jika ada:

   ```javascript
   const targetOverride = PropertiesService.getScriptProperties()
     .getProperty(activityTargetKey_(u));
   ```

   Di dalam object hasil sukses:

   ```javascript
   target: targetOverride === null ? (state && state.target || 10) : Number(targetOverride)
   ```

2. Pada `saveState(t, json)`, di dalam blok `try` setelah lock didapatkan dan sebelum membuat `raw`, pertahankan override yang sudah ditetapkan manager:

   ```javascript
   const targetOverride = PropertiesService.getScriptProperties()
     .getProperty(activityTargetKey_(u));
   if (targetOverride !== null) parsed.target = Number(targetOverride);
   const raw = JSON.stringify(parsed);
   ```

   Ganti baris lama `const raw = String(json);` dengan snippet tersebut, agar penyimpanan BDO tidak menimpa target dari BM/DM.

3. Pada `dashboardDM(t)`, saat mengisi `state.target` di dalam `.map(r => ...)`, gunakan override:

   ```javascript
   const targetOverride = PropertiesService.getScriptProperties()
     .getProperty(activityTargetKey_(r[0]));
   // Dalam object state:
   target: targetOverride === null ? (s.target || 10) : Number(targetOverride),
   ```

   Letakkan deklarasi `targetOverride` sebelum `return` object untuk akun tersebut.

4. Pada `deleteUser`, sebelum `users_().deleteRow(target.idx)`, bersihkan override agar tidak tertinggal:

   ```javascript
   PropertiesService.getScriptProperties()
     .deleteProperty(activityTargetKey_(targetUsername));
   ```

   `targetUsername` pada fungsi hapus yang ada sudah lowercase.

Simpan Apps Script, lalu deploy versi baru Web App yang sama. Uji target di BM/DM dan login BDO kembali untuk melihat target terbaru; reset password mengeluarkan sesi BDO lama.

## 4. Tambahkan fungsi backend

Tempel dua fungsi berikut di Code.gs, misalnya setelah fungsi `createUser`.

```javascript
function updateProfile(t, nama) {
  const username = user_(t);

  if (!username) {
    return { err: 'AUTH' };
  }

  const callerRole = role_(t);

  if (callerRole != 'BM' && callerRole != 'DM') {
    return { err: 'Akses ditolak' };
  }

  nama = String(nama || '').trim();

  if (!nama) {
    return { err: 'Nama tidak boleh kosong' };
  }

  if (nama.length > 100) {
    return { err: 'Nama maksimal 100 karakter' };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);

  try {
    const akun = findUser_(username);

    if (!akun) {
      return { err: 'AUTH' };
    }

    users_().getRange(akun.idx, 3).setValue(nama);
  } finally {
    lock.releaseLock();
  }

  return { ok: 1, nama: nama };
}


function deleteUser(t, username) {
  const caller = user_(t);

  if (!caller) {
    return { err: 'AUTH' };
  }

  const callerRole = role_(t);

  if (callerRole != 'BM' && callerRole != 'DM') {
    return { err: 'Akses ditolak' };
  }

  username = String(username || '').trim();

  if (!username) {
    return { err: 'Username akun tidak valid' };
  }

  if (username.toLowerCase() == caller.toLowerCase()) {
    return { err: 'Akun yang sedang digunakan tidak dapat dihapus' };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);

  try {
    const target = findUser_(username);

    if (!target) {
      return { err: 'Akun tidak ditemukan atau sudah dihapus' };
    }

    const targetUsername = String(target[0]).toLowerCase();
    const scriptProperties = PropertiesService.getScriptProperties();
    const properties = scriptProperties.getProperties();

    Object.keys(properties).forEach(function(key) {
      if (key.indexOf('t_') != 0) return;

      const sessionUsername = String(properties[key]).split('|')[0];

      if (sessionUsername.toLowerCase() == targetUsername) {
        scriptProperties.deleteProperty(key);
      }
    });

    const data = data_();
    const rows = data.getDataRange().getValues();

    // Hapus data akun dari bawah ke atas agar indeks baris tetap valid.
    for (let i = rows.length - 1; i >= 1; i--) {
      if (String(rows[i][0]).toLowerCase() == targetUsername) {
        data.deleteRow(i + 1);
      }
    }

    purgeSocialData_(targetUsername);
    users_().deleteRow(target.idx);
  } finally {
    lock.releaseLock();
  }

  return { ok: 1 };
}
```

## 5. Database calon nasabah, impor massal, dan pipeline

`database.html` memanggil `databaseData(TOKEN)` untuk membaca data, `importContacts(TOKEN, group, rows)` untuk impor massal, `setContactStatus(TOKEN, phone, status)` untuk status follow-up, `addContactToPipeline(TOKEN, phone)` untuk menyambungkan kontak ke pipeline BDO, serta `storageReport(TOKEN)`/`storageCleanup(TOKEN)` untuk memeriksa dan merapikan kapasitas penyimpanan. Semua endpoint memerlukan sesi login (token `swt` di `localStorage`). `importContacts`, `storageReport`, dan `storageCleanup` hanya menerima role `BM` atau `DM`.

Kontak disimpan di sheet `Contacts` yang dibuat otomatis oleh `contacts_()`, bukan di frontend atau Git:

| Kolom | Isi |
| --- | --- |
| `id` | id unik kontak |
| `group` | nama kelompok/impor |
| `name` | nama kontak (opsional) |
| `seq` | nomor urut dari file |
| `job` | pekerjaan/kategori |
| `phone` | nomor ternormalisasi `62...` |
| `assignedTo` | username BDO pemilik kontak |
| `createdBy` | username manager yang mengimpor |
| `createdAt` | timestamp |
| `status` | status follow-up (lihat daftar di bawah) |
| `statusAt` | timestamp perubahan status terakhir |

`contacts_()` menambahkan dua kolom status secara otomatis jika sheet `Contacts` lama masih berisi 9 kolom. Status yang valid: `new`, `contacted`, `noanswer`, `inactive`, `answered`, `responded`, `pipeline`, `lost`. Nilai kosong atau tidak dikenal dibaca sebagai `new`.

Pembagian bersifat stabil. Saat impor, setiap kontak langsung diberi `assignedTo` ke BDO aktif dengan beban paling sedikit, sehingga kontak yang sudah dibagikan tidak diacak ulang ketika BDO baru ditambahkan dan tidak ada perebutan data. `DATABASE_DATA` lama dimigrasikan otomatis ke sheet `Contacts` saat database pertama kali dibaca atau diimpor, dan tetap dibaca sebagai fallback sebelum migrasi.

`importContacts` memvalidasi nomor dengan pola `^62\d{8,13}$`, melewati nomor duplikat (termasuk terhadap kontak yang sudah ada), membatasi 5.000 baris per impor, dan memakai `LockService` agar dua impor bersamaan tidak bentrok. Responsnya berisi `added`, `duplicate`, `invalid`, `total`, dan `perBdo`.

`databaseData` mengembalikan bentuk berikut. Setiap baris kontak berisi `[seq, job, phone, name, status]`, dan `name` adalah nama lengkap akun yang login (dipakai template WhatsApp):

```javascript
{
  rows: [{ n: 'Nama BDO', u: 'username', r: [[1, 'PNS', '62812...', 'Budi', 'new']] }],
  role: 'BM',
  user: 'manager',
  name: 'Kevin Ricardo',
  groups: ['Prospek Oktober'],
  total: 1200
}
```

`setContactStatus` hanya mengizinkan role `BM`/`DM` atau BDO yang memiliki kontak (`assignedTo` sama dengan username sesi). Status `pipeline` tidak dapat diset melalui endpoint ini. `addContactToPipeline` hanya untuk BDO pemilik kontak: endpoint memeriksa duplikat nomor pada `state.leads` milik BDO tersebut, membuat lead baru (`source: 'WhatsApp'`, `status: 'warm'`, catatan dari kelompok/pekerjaan) beserta satu activity, menyimpan state melalui `saveState`, lalu mengubah status kontak menjadi `pipeline`. Responsnya berisi `ok`, `phone`, `leadId`, dan `already`.

### Deploy database, status, dan pipeline

Frontend `database.html` otomatis ter-deploy oleh Vercel setelah push ke GitHub. Backend harus diperbarui manual di Apps Script:

1. Salin `CONTACT_HEADERS`, `CONTACT_STATUSES`, `contacts_`, `activeBdos_`, `normalizePhone_`, `legacyContacts_`, `pickLeastLoaded_`, `migrateLegacyContacts_`, `importContacts`, `normalizeContactStatus_`, `contactRecords_`, `contactByPhone_`, `canManageContact_`, `ensureContactsMigrated_`, `databaseData`, `setContactStatus`, dan `addContactToPipeline` dari `AppsScript-TPFX-Complete.gs`.
2. Salin juga blok kapasitas: `SESSION_KEEP`, `touchSession_`, `createSession_`, `pruneSessions_`, `storageError_`, `driveError_`, `isQuotaError_`, `recoverStorage_`, `SHEET_CELL_LIMIT`, `PROPERTY_STORAGE_LIMIT`, `storageReport`, `compactDataSheet_`, `trimSheets_`, `storageCleanup`, dan `writeStateRows_` (versi `saveState` terbaru memanggilnya).
3. Tambahkan `importContacts: importContacts`, `setContactStatus: setContactStatus`, `addContactToPipeline: addContactToPipeline`, `storageReport: storageReport`, dan `storageCleanup: storageCleanup` ke `api_()`.
4. Jangan menimpa `DATABASE_DATA` asli dengan placeholder dari repo. Jika men-deploy file lengkap, salin dulu array asli ke file tersebut.
5. Deploy versi baru Web App, lalu uji impor, perubahan status, tombol pipeline, serta tombol **Cek kapasitas** dan **Rapikan database** dengan akun BM/DM.

Frontend mendukung XLSX/XLS (SheetJS dimuat hanya saat dibutuhkan), CSV, dan TXT. Kolom Nama, Pekerjaan, Telepon, No, dan Kelompok dideteksi otomatis (termasuk file tanpa baris judul), nomor dinormalisasi dan dicek duplikatnya, lalu pratinjau serta hasil pembagian per BDO ditampilkan. Akun BDO tidak melihat kartu impor.

Pesan WhatsApp memakai template yang dapat diubah BDO. Placeholder `{bdo}` diganti nama lengkap akun yang login dan `{nama}` diganti nama kontak (atau `Bapak/Ibu` bila kosong). Menekan tombol Chat WA pada kontak yang belum diproses otomatis menandai status `contacted` (bila server sudah versi terbaru). Tombol **Sambung ke pipeline** muncul setelah status `responded` dan hanya dapat dipakai BDO pemilik kontak.

Status kini disimpan di sheet `Contacts` dan menjadi acuan semua perangkat. Browser tetap menyimpan salinan lokal sebagai fallback bila backend belum diperbarui. Daftar nomor hanya diterima oleh browser setelah sesi berhasil divalidasi; jangan membuat endpoint publik untuk database ini.

### Kapasitas penyimpanan dan perawatan otomatis

Gejala "tidak bisa upload" atau "gagal menyimpan" biasanya berasal dari tiga kuota Google: sel spreadsheet (total 10.000.000 sel per file), Script Properties (~500 KB untuk semua token sesi), atau penyimpanan Google Drive (folder `TPFX Bukti Aktivitas`). Sejak versi `2026-10-29-storage-maintenance` backend menangani ketiganya:

- **Sesi tidak lagi memblokir upload.** `touchSession_` tidak melempar error saat properti penuh; `pruneSessions_` membuang token kedaluwarsa dan menyisakan 8 sesi terbaru per akun.
- **Pulih otomatis.** Jika `saveState` atau `importContacts` ditolak karena kuota, backend menjalankan `recoverStorage_` (buang sesi lama, lipat salinan `Data`, kembalikan baris/kolom kosong) lalu mengulang penulisan sekali. Jika data baru sudah tertulis dan hanya penghapusan baris lama yang gagal, backend tidak menulis ulang agar tidak menambah salinan.
- **Pesan error jelas.** `storageError_` menjelaskan kuota spreadsheet/properti, `driveError_` menjelaskan kuota Drive dan menyarankan menghapus file bukti lama. Perapian tidak dapat mengosongkan Drive yang benar-benar penuh.
- **Panel manager.** Kartu **Kapasitas & perawatan database** (hanya BM/DM) memanggil `storageReport` untuk menampilkan persentase pemakaian sel, properti/sesi, Drive, jumlah baris `Data`, dan file bukti. Tombol **Rapikan database** memanggil `storageCleanup`.

`storageReport(TOKEN)` mengembalikan `spreadsheet`, `sheets` (baris/kolom terpakai dan teralokasi per sheet), `allocatedCells`, `cellLimit`, `cellPercent`, `properties` (`bytes`, `limitBytes`, `percent`, `sessions`, `expiredSessions`), `data.rows`, `drive` (`used`, `limit`, `folderFiles`, `folderBytes`, atau `available: false` bila Drive tidak dapat dibaca), dan `warnings`. Pemindaian file bukti dibatasi 5.000 file pertama.

`storageCleanup(TOKEN)` memakai `LockService` dan mengembalikan `{ ok, sessions, data, trimmed }`:

| Bagian | Perilaku |
| --- | --- |
| `sessions.removed` | token kedaluwarsa dan sesi lama di atas 8 per akun |
| `data.removed` / `data.users` | baris `Data` dari salinan penyimpanan yang lebih lama; hanya salinan yang paling baru dan valid yang dipertahankan |
| `data.skipped` | akun yang seluruh barisnya tidak membentuk JSON valid; barisnya **tidak** dihapus |
| `trimmed` | sheet yang baris/kolom kosong teralokasinya dikembalikan (menyisakan 100 baris dan 5 kolom cadangan) |

Perapian tidak menghapus kontak, akun, status, atau state terbaru. Jika laporan tetap menunjukkan sel atau Drive di atas 90% setelah perapian, manager harus menghapus data/file lama atau menambah kapasitas Google.

### Bagikan lead yang diinput BDO/Sales

Lead pada menu **Leads** disimpan per akun di sheet `Data`, dengan baris berformat `[username, seq, potongan_json_state]` (satu state bisa terpecah menjadi beberapa baris berurutan). Tambahkan endpoint berikut agar semua akun aktif ber-role `BDO` atau `SALES` dapat melihat dan menghubungi lead seluruh anggota tim. Endpoint hanya membaca data dan tetap memerlukan sesi login.

```javascript
function teamLeads(t) {
  const username = user_(t);
  const caller = username && findUser_(username);
  if (!caller || String(caller[3]).toUpperCase() != 'Y') {
    return { err: 'AUTH' };
  }
  if (!['BDO', 'SALES'].includes(String(caller[4]).toUpperCase())) {
    return { err: 'Akses ditolak' };
  }

  const owners = {};
  users_().getDataRange().getValues().slice(1).forEach(r => {
    const role = String(r[4] || '').toUpperCase();
    if (String(r[3]).toUpperCase() == 'Y' && (role == 'BDO' || role == 'SALES')) {
      owners[String(r[0]).toLowerCase()] = String(r[2] || r[0]);
    }
  });

  const chunks = {};
  data_().getDataRange().getValues().slice(1).forEach(r => {
    const key = String(r[0] || '').toLowerCase();
    if (owners[key]) (chunks[key] = chunks[key] || []).push(r);
  });

  const rows = [];
  Object.keys(chunks).forEach(key => {
    const savedRows = chunks[key].sort((a, b) => Number(a[1]) - Number(b[1]));
    const state = JSON.parse(savedRows.map(r => String(r[2] || '')).join(''));
    if (!state || !Array.isArray(state.leads)) {
      throw new Error('Format state lead tidak valid untuk akun ' + key);
    }

    state.leads.forEach(lead => {
      if (!lead || typeof lead != 'object') {
        throw new Error('Format lead tidak valid untuk akun ' + key);
      }
      rows.push({
        id: lead.id,
        name: String(lead.name || ''),
        phone: String(lead.phone || ''),
        product: String(lead.product || ''),
        status: String(lead.status || 'new'),
        interest: String(lead.interest || ''),
        last: String(lead.last || ''),
        next: String(lead.next || ''),
        notes: String(lead.notes || ''),
        c: String(lead.c || ''),
        owner: owners[key]
      });
    });
  });

  rows.sort((a, b) => String(b.c).localeCompare(String(a.c)));
  return { rows: rows };
}
```

Setelah menambahkan fungsi ke `api_()` dan Code.gs, deploy versi Web App terbaru. Di workspace, buka **Leads → Lead Tim** untuk mencari seluruh lead BDO/Sales dan memakai tombol **WhatsApp**. Tombol tersebut membuka percakapan dengan nomor lead; akun lain tidak dapat mengubah atau menghapus data lead pemiliknya.

## 6. Feed sosial dan chat di `index.html`

Tambahkan sheet penyimpanan berikut ke fungsi `setup()` setelah pembuatan sheet `Data`:

```javascript
  if (!b.getSheetByName('Posts')) {
    b.insertSheet('Posts').appendRow([
      'id', 'username', 'nama', 'text', 'ts', 'photoUrl'
    ]);
  }
  const postsSheet = b.getSheetByName('Posts');
  if (postsSheet.getLastColumn() < 6) postsSheet.getRange(1, 6).setValue('photoUrl');

  if (!b.getSheetByName('PostLikes')) {
    b.insertSheet('PostLikes').appendRow(['postId', 'username', 'ts']);
  }
  if (!b.getSheetByName('PostPins')) {
    b.insertSheet('PostPins').appendRow(['postId', 'username', 'ts']);
  }
  if (!b.getSheetByName('PostComments')) {
    b.insertSheet('PostComments').appendRow([
      'id', 'postId', 'username', 'text', 'ts'
    ]);
  }

  if (!b.getSheetByName('Messages')) {
    b.insertSheet('Messages').appendRow([
      'id', 'from', 'to', 'text', 'ts'
    ]);
  }

  if (!b.getSheetByName('ChatGroups')) {
    b.insertSheet('ChatGroups').appendRow([
      'id', 'name', 'owner', 'members_json', 'ts'
    ]);
  }
  const usersSheet = b.getSheetByName('Users');
  if (usersSheet.getLastColumn() < 6) usersSheet.getRange(1, 6).setValue('photoUrl');
```

`Users` tetap memakai kolom A=username, C=nama, D=status, E=role; kolom F yang ditambahkan hanya menyimpan URL foto profil. `Posts` tetap mempertahankan kolom lama dan menambahkan URL foto di kolom F. `setup()` menambahkan sheet/kolom saja dan tidak menghapus data lama.

Tambahkan helper dan endpoint berikut ke Code.gs:

```javascript
function posts_() {
  const sheet = ss_().getSheetByName('Posts');
  if (!sheet) throw new Error('Sheet Posts belum ada. Jalankan setup dulu.');
  return sheet;
}


function messages_() {
  const sheet = ss_().getSheetByName('Messages');
  if (!sheet) throw new Error('Sheet Messages belum ada. Jalankan setup dulu.');
  return sheet;
}


function socialFeed(t) {
  const username = user_(t);
  if (!username || !findUser_(username)) return { err: 'AUTH' };

  const feed = posts_().getDataRange().getValues().slice(1)
    .filter(r => String(r[3] || '').trim())
    .map(r => ({
      id: String(r[0]),
      username: String(r[1]),
      nama: String(r[2]),
      text: String(r[3]),
      ts: Number(r[4]),
      kind: 'post'
    }));

  const activeUsers = {};
  users_().getDataRange().getValues().slice(1).forEach(r => {
    if (String(r[3]).toUpperCase() == 'Y') {
      activeUsers[String(r[0]).toLowerCase()] = String(r[2] || r[0]);
    }
  });

  const chunks = {};
  data_().getDataRange().getValues().slice(1).forEach(r => {
    const key = String(r[0]).toLowerCase();
    if (activeUsers[key]) (chunks[key] = chunks[key] || []).push(r);
  });

  const labels = {
    call: 'Mencatat panggilan',
    wa: 'Menghubungi calon nasabah',
    meet: 'Melakukan pertemuan',
    post: 'Mencatat aktivitas promosi',
    shot: 'Mengunggah bukti aktivitas'
  };
  const since = Date.now() - 30 * 864e5;

  Object.keys(chunks).forEach(key => {
    const rows = chunks[key].sort((a, b) => Number(a[1]) - Number(b[1]));
    let state;
    try {
      state = JSON.parse(rows.map(r => String(r[2] || '')).join(''));
    } catch (e) {
      Logger.log('Feed melewati state JSON tidak valid untuk ' + key);
      return;
    }

    (state.acts || []).forEach(a => {
      const ts = Number(a.ts);
      if (!ts || ts < since) return;
      feed.push({
        id: 'activity-' + key + '-' + String(a.id || ts),
        username: rows[0][0],
        nama: activeUsers[key],
        text: labels[a.type] || 'Mencatat aktivitas penjualan',
        ts: ts,
        kind: 'activity'
      });
    });
  });

  feed.sort((a, b) => b.ts - a.ts);
  return { rows: feed.slice(0, 100) };
}


function createPost(t, text) {
  const username = user_(t);
  const account = username && findUser_(username);
  if (!account) return { err: 'AUTH' };

  text = String(text || '').trim();
  if (!text) return { err: 'Isi postingan tidak boleh kosong' };
  if (text.length > 500) return { err: 'Postingan maksimal 500 karakter' };

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    posts_().appendRow([
      Utilities.getUuid(), String(account[0]), String(account[2]), text, Date.now()
    ]);
  } finally {
    lock.releaseLock();
  }
  return { ok: 1 };
}


function recentPosts(t) {
  const username = user_(t);
  const account = username && findUser_(username);
  if (!account || String(account[3]).toUpperCase() != 'Y') {
    return { err: 'AUTH' };
  }

  const sheet = posts_();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return { rows: [] };

  const startRow = Math.max(2, lastRow - 99);
  const values = sheet.getRange(startRow, 1, lastRow - startRow + 1, 5)
    .getValues();

  const rows = values
    .filter(r => String(r[3] || '').trim())
    .map(r => ({
      id: String(r[0]),
      username: String(r[1]),
      nama: String(r[2]),
      text: String(r[3]),
      ts: Number(r[4]) || 0,
      kind: 'post'
    }))
    .sort((a, b) => b.ts - a.ts);

  return { rows: rows };
}


function chatContacts(t) {
  const username = user_(t);
  if (!username || !findUser_(username)) return { err: 'AUTH' };

  const contacts = {};
  users_().getDataRange().getValues().slice(1).forEach(r => {
    const other = String(r[0]);
    if (String(r[3]).toUpperCase() != 'Y' ||
        other.toLowerCase() == username.toLowerCase()) return;
    contacts[other.toLowerCase()] = {
      username: other,
      nama: String(r[2] || other),
      role: String(r[4] || 'BDO').toUpperCase(),
      lastText: '',
      lastTs: 0,
      lastFrom: ''
    };
  });

  messages_().getDataRange().getValues().slice(1).forEach(r => {
    const from = String(r[1]);
    const to = String(r[2]);
    if (from.toLowerCase() != username.toLowerCase() &&
        to.toLowerCase() != username.toLowerCase()) return;
    const other = (from.toLowerCase() == username.toLowerCase() ? to : from).toLowerCase();
    const contact = contacts[other];
    const ts = Number(r[4]) || 0;
    if (contact && ts >= contact.lastTs) {
      contact.lastText = String(r[3]);
      contact.lastTs = ts;
      contact.lastFrom = from;
    }
  });

  return {
    rows: Object.keys(contacts).map(k => contacts[k])
      .sort((a, b) => b.lastTs - a.lastTs || a.nama.localeCompare(b.nama))
  };
}


function chatHistory(t, peer) {
  const username = user_(t);
  if (!username || !findUser_(username)) return { err: 'AUTH' };

  peer = String(peer || '').trim();
  if (!peer || peer.toLowerCase() == username.toLowerCase() ||
      !findUser_(peer)) return { err: 'Akun chat tidak ditemukan' };

  const rows = messages_().getDataRange().getValues().slice(1)
    .filter(r =>
      (String(r[1]).toLowerCase() == username.toLowerCase() &&
       String(r[2]).toLowerCase() == peer.toLowerCase()) ||
      (String(r[1]).toLowerCase() == peer.toLowerCase() &&
       String(r[2]).toLowerCase() == username.toLowerCase())
    )
    .sort((a, b) => Number(a[4]) - Number(b[4]))
    .slice(-100)
    .map(r => ({
      id: String(r[0]),
      from: String(r[1]),
      to: String(r[2]),
      text: String(r[3]),
      ts: Number(r[4])
    }));

  return { rows: rows };
}


function sendChat(t, peer, text) {
  const username = user_(t);
  if (!username || !findUser_(username)) return { err: 'AUTH' };

  peer = String(peer || '').trim();
  if (!peer || peer.toLowerCase() == username.toLowerCase() ||
      !findUser_(peer)) return { err: 'Akun chat tidak ditemukan' };

  text = String(text || '').trim();
  if (!text) return { err: 'Pesan tidak boleh kosong' };
  if (text.length > 1000) return { err: 'Pesan maksimal 1000 karakter' };

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    messages_().appendRow([
      Utilities.getUuid(), username, peer, text, Date.now()
    ]);
  } finally {
    lock.releaseLock();
  }
  return { ok: 1 };
}


function chatGroups_() {
  const sheet = ss_().getSheetByName('ChatGroups');
  if (!sheet) throw new Error('Sheet ChatGroups belum ada. Jalankan setup dulu.');
  return sheet;
}


function groupMembers_(row) {
  const members = JSON.parse(String(row[3] || '[]'));
  if (!Array.isArray(members)) throw new Error('Daftar anggota grup tidak valid.');
  return members.map(name => String(name).toLowerCase());
}


function chatGroups(t) {
  const username = user_(t);
  const account = username && findUser_(username);
  if (!account || String(account[3]).toUpperCase() != 'Y') return { err: 'AUTH' };

  const lastMessages = {};
  messages_().getDataRange().getValues().slice(1).forEach(r => {
    const target = String(r[2] || '');
    if (target.indexOf('group:') != 0) return;
    const id = target.slice(6);
    if (!lastMessages[id] || Number(r[4]) >= lastMessages[id].ts) {
      lastMessages[id] = {
        text: String(r[3]),
        ts: Number(r[4]) || 0,
        from: String(r[1] || '')
      };
    }
  });

  const rows = chatGroups_().getDataRange().getValues().slice(1)
    .filter(r => groupMembers_(r).indexOf(String(username).toLowerCase()) >= 0)
    .map(r => {
      const id = String(r[0]);
      const members = groupMembers_(r);
      const last = lastMessages[id] || {};
      return {
        id: id,
        name: String(r[1]),
        memberCount: members.length,
        lastText: String(last.text || ''),
        lastTs: Number(last.ts) || 0,
        lastFrom: String(last.from || '')
      };
    })
    .sort((a, b) => b.lastTs - a.lastTs || a.name.localeCompare(b.name));

  return { rows: rows };
}


function createChatGroup(t, name, selectedMembers) {
  const username = user_(t);
  const account = username && findUser_(username);
  if (!account || String(account[3]).toUpperCase() != 'Y') return { err: 'AUTH' };

  name = String(name || '').trim();
  if (!name) return { err: 'Nama grup tidak boleh kosong' };
  if (name.length > 60) return { err: 'Nama grup maksimal 60 karakter' };
  if (!Array.isArray(selectedMembers)) return { err: 'Daftar anggota grup tidak valid' };

  const active = {};
  users_().getDataRange().getValues().slice(1).forEach(r => {
    if (String(r[3]).toUpperCase() == 'Y') {
      active[String(r[0]).toLowerCase()] = String(r[0]);
    }
  });

  const members = [String(username)];
  selectedMembers.forEach(value => {
    const key = String(value || '').trim().toLowerCase();
    if (!key || key == String(username).toLowerCase()) return;
    if (!active[key]) throw new Error('Anggota grup tidak aktif atau tidak ditemukan: ' + key);
    if (members.map(x => x.toLowerCase()).indexOf(key) < 0) members.push(active[key]);
  });

  if (members.length < 2) return { err: 'Pilih minimal satu anggota lain untuk grup' };
  if (members.length > 50) return { err: 'Grup maksimal 50 anggota' };

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const id = Utilities.getUuid();
    chatGroups_().appendRow([id, name, username, JSON.stringify(members), Date.now()]);
    return { ok: 1, groupId: id };
  } finally {
    lock.releaseLock();
  }
}


function groupHistory(t, groupId) {
  const username = user_(t);
  const account = username && findUser_(username);
  if (!account || String(account[3]).toUpperCase() != 'Y') return { err: 'AUTH' };

  groupId = String(groupId || '').trim();
  const groups = chatGroups_().getDataRange().getValues().slice(1);
  const group = groups.find(r => String(r[0]) == groupId);
  if (!group) return { err: 'Grup tidak ditemukan' };
  if (groupMembers_(group).indexOf(String(username).toLowerCase()) < 0) {
    return { err: 'Anda bukan anggota grup ini' };
  }

  const names = {};
  users_().getDataRange().getValues().slice(1).forEach(r => {
    const key = String(r[0] || '').toLowerCase();
    if (key) names[key] = String(r[2] || r[0]);
  });

  const rows = messages_().getDataRange().getValues().slice(1)
    .filter(r => String(r[2]) == 'group:' + groupId)
    .sort((a, b) => Number(a[4]) - Number(b[4]))
    .slice(-200)
    .map(r => ({
      id: String(r[0]),
      from: String(r[1]),
      nama: names[String(r[1]).toLowerCase()] || String(r[1]),
      text: String(r[3]),
      ts: Number(r[4]) || 0
    }));

  return { rows: rows };
}


function sendGroupChat(t, groupId, text) {
  const username = user_(t);
  const account = username && findUser_(username);
  if (!account || String(account[3]).toUpperCase() != 'Y') return { err: 'AUTH' };

  groupId = String(groupId || '').trim();
  const group = chatGroups_().getDataRange().getValues().slice(1)
    .find(r => String(r[0]) == groupId);
  if (!group) return { err: 'Grup tidak ditemukan' };
  if (groupMembers_(group).indexOf(String(username).toLowerCase()) < 0) {
    return { err: 'Anda bukan anggota grup ini' };
  }

  text = String(text || '').trim();
  if (!text) return { err: 'Pesan tidak boleh kosong' };
  if (text.length > 1000) return { err: 'Pesan maksimal 1000 karakter' };

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    messages_().appendRow([
      Utilities.getUuid(), username, 'group:' + groupId, text, Date.now()
    ]);
  } finally {
    lock.releaseLock();
  }
  return { ok: 1 };
}


function purgeSocialData_(username) {
  const key = String(username).toLowerCase();
  const posts = posts_();
  const postRows = posts.getDataRange().getValues();
  for (let i = postRows.length - 1; i >= 1; i--) {
    if (String(postRows[i][1]).toLowerCase() == key) posts.deleteRow(i + 1);
  }

  const messages = messages_();
  const messageRows = messages.getDataRange().getValues();
  for (let i = messageRows.length - 1; i >= 1; i--) {
    if (String(messageRows[i][1]).toLowerCase() == key ||
        String(messageRows[i][2]).toLowerCase() == key) {
      messages.deleteRow(i + 1);
    }
  }

  const groups = chatGroups_();
  const groupRows = groups.getDataRange().getValues();
  for (let i = groupRows.length - 1; i >= 1; i--) {
    const members = groupMembers_(groupRows[i])
      .filter(member => member != key);
    if (members.length < 2) {
      const groupId = 'group:' + String(groupRows[i][0]);
      const currentMessages = messages.getDataRange().getValues();
      for (let j = currentMessages.length - 1; j >= 1; j--) {
        if (String(currentMessages[j][2]) == groupId) messages.deleteRow(j + 1);
      }
      groups.deleteRow(i + 1);
    } else {
      groups.getRange(i + 1, 4).setValue(JSON.stringify(members));
      if (String(groupRows[i][2]).toLowerCase() == key) {
        groups.getRange(i + 1, 3).setValue(members[0]);
      }
    }
  }
}
```

Tambahkan pemanggilan `purgeSocialData_(targetUsername);` ke fungsi `deleteUser`, sebelum `users_().deleteRow(target.idx)`, agar posting dan chat ikut terhapus saat akun dihapus.

Chat menggunakan percakapan personal yang sudah ada dan grup dengan beberapa anggota. Semua role dapat membuat grup, mengirim pesan personal, dan mengirim pesan ke grup yang mereka ikuti. Grup disimpan di sheet `ChatGroups`; pesan grup disimpan di sheet `Messages` dengan kolom `to` bernilai `group:<id grup>`. Akses riwayat dan pengiriman grup divalidasi di Apps Script berdasarkan keanggotaan. `purgeSocialData_` menghapus pesan milik akun yang dihapus, mengeluarkan akun itu dari grup, dan menghapus grup yang tersisa kurang dari dua anggota.

### Fitur foto, interaksi feed, chat global, dan hapus grup

Tambahkan endpoint berikut ke `api_()` (jangan hapus endpoint lama): `updateProfilePhoto`, `deletePost`, `togglePostLike`, `togglePostPin`, `postComments`, `addPostComment`, `deleteChatGroup`, `globalChatHistory`, dan `sendGlobalChat`. Jalankan `setup()` satu kali untuk membuat `PostLikes`, `PostPins`, `PostComments`, serta menambahkan header kolom foto bila belum ada. Foto feed/profil diunggah lewat endpoint `uploadImg` yang sudah ada; endpoint baru hanya menyimpan URL Google Drive hasil upload.

#### Endpoint interaksi feed

Tempel helper dan endpoint ini di Code.gs. Ganti fungsi `socialFeed`, `recentPosts`, dan `createPost` versi lama dengan implementasi di bawah. Postingan hanya dapat dihapus oleh pemiliknya; BM/DM dapat menyematkan dan melepas sematan postingan. Komentar dan suka tersedia untuk semua akun aktif.

```javascript
function updateProfilePhoto(t, photoUrl) {
  const username = user_(t);
  const account = username && findUser_(username);
  if (!account || String(account[3]).toUpperCase() != 'Y') return { err: 'AUTH' };
  photoUrl = String(photoUrl || '').trim();
  if (!/^https:\/\/.+/i.test(photoUrl) || photoUrl.length > 2000) {
    return { err: 'URL foto profil tidak valid' };
  }
  users_().getRange(account.idx, 6).setValue(photoUrl);
  return { ok: 1, photoUrl: photoUrl };
}

function socialUsers_() {
  const users = {};
  users_().getDataRange().getValues().slice(1).forEach(r => {
    const key = String(r[0] || '').toLowerCase();
    if (key) users[key] = {
      nama: String(r[2] || r[0]),
      role: String(r[4] || 'BDO').toUpperCase(),
      photoUrl: String(r[5] || '')
    };
  });
  return users;
}

function enrichSocialPosts_(rows, viewer) {
  const likes = {};
  const likedByViewer = {};
  postsLikes_().getDataRange().getValues().slice(1).forEach(r => {
    const id = String(r[0] || '');
    if (!id) return;
    likes[id] = (likes[id] || 0) + 1;
    if (String(r[1] || '').toLowerCase() == String(viewer).toLowerCase()) {
      likedByViewer[id] = true;
    }
  });
  const pins = {};
  postsPins_().getDataRange().getValues().slice(1).forEach(r => {
    pins[String(r[0] || '')] = true;
  });
  const commentCounts = {};
  postComments_().getDataRange().getValues().slice(1).forEach(r => {
    const id = String(r[1] || '');
    if (id) commentCounts[id] = (commentCounts[id] || 0) + 1;
  });
  const users = socialUsers_();
  return rows.map(post => {
    const profile = users[String(post.username).toLowerCase()] || {};
    return Object.assign({}, post, {
      nama: post.nama || profile.nama || post.username,
      role: profile.role || '',
      profilePhoto: profile.photoUrl || '',
      likes: likes[String(post.id)] || 0,
      liked: !!likedByViewer[String(post.id)],
      pinned: !!pins[String(post.id)],
      commentsCount: commentCounts[String(post.id)] || 0
    });
  }).sort((a, b) =>
    Number(b.pinned) - Number(a.pinned) || Number(b.ts) - Number(a.ts)
  );
}

function postsLikes_() {
  const sheet = ss_().getSheetByName('PostLikes');
  if (!sheet) throw new Error('Sheet PostLikes belum ada. Jalankan setup().');
  return sheet;
}

function postsPins_() {
  const sheet = ss_().getSheetByName('PostPins');
  if (!sheet) throw new Error('Sheet PostPins belum ada. Jalankan setup().');
  return sheet;
}

function postComments_() {
  const sheet = ss_().getSheetByName('PostComments');
  if (!sheet) throw new Error('Sheet PostComments belum ada. Jalankan setup().');
  return sheet;
}

function socialPostRows_(limit) {
  const sheet = posts_();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  const startRow = Math.max(2, lastRow - limit + 1);
  const selected = {};
  sheet.getRange(startRow, 1, lastRow - startRow + 1, 6).getValues()
    .filter(r => String(r[3] || '').trim() || String(r[5] || '').trim())
    .forEach(r => { selected[String(r[0])] = r; });
  const pinnedIds = postsPins_().getDataRange().getValues().slice(1)
    .map(r => String(r[0] || '')).filter(Boolean);
  pinnedIds.forEach(id => {
    if (selected[id]) return;
    const match = sheet.getRange(2, 1, lastRow - 1, 1)
      .createTextFinder(id).matchEntireCell(true).findNext();
    if (match) selected[id] = sheet.getRange(match.getRow(), 1, 1, 6).getValues()[0];
  });
  return Object.keys(selected).map(id => {
    const r = selected[id];
    return {
      id: String(r[0]),
      username: String(r[1]),
      nama: String(r[2]),
      text: String(r[3] || ''),
      ts: Number(r[4]) || 0,
      imageUrl: String(r[5] || ''),
      kind: 'post'
    };
  });
}

function socialFeed(t) {
  const username = user_(t);
  const account = username && findUser_(username);
  if (!account || String(account[3]).toUpperCase() != 'Y') return { err: 'AUTH' };
  const profiles = socialUsers_();
  const feed = enrichSocialPosts_(socialPostRows_(100), username);
  const activeUsers = {};
  users_().getDataRange().getValues().slice(1).forEach(r => {
    if (String(r[3]).toUpperCase() == 'Y') {
      activeUsers[String(r[0]).toLowerCase()] = true;
    }
  });
  const chunks = {};
  data_().getDataRange().getValues().slice(1).forEach(r => {
    const key = String(r[0] || '').toLowerCase();
    if (profiles[key] && activeUsers[key]) (chunks[key] = chunks[key] || []).push(r);
  });
  const labels = {
    call: 'Mencatat panggilan', wa: 'Menghubungi calon nasabah',
    meet: 'Melakukan pertemuan', post: 'Mencatat aktivitas promosi',
    shot: 'Mengunggah bukti aktivitas'
  };
  const since = Date.now() - 30 * 864e5;
  Object.keys(chunks).forEach(key => {
    const savedRows = chunks[key].sort((a, b) => Number(a[1]) - Number(b[1]));
    let state;
    try {
      state = JSON.parse(savedRows.map(r => String(r[2] || '')).join(''));
    } catch (e) {
      Logger.log('Feed melewati state JSON tidak valid untuk ' + key);
      return;
    }
    (state.acts || []).forEach(activity => {
      const ts = Number(activity.ts) || 0;
      if (!ts || ts < since) return;
      const profile = profiles[key];
      feed.push({
        id: 'activity-' + key + '-' + String(activity.id || ts),
        username: savedRows[0][0], nama: profile.nama,
        role: profile.role, profilePhoto: profile.photoUrl,
        text: labels[activity.type] || 'Mencatat aktivitas penjualan',
        ts: ts, kind: 'activity'
      });
    });
  });
  feed.sort((a, b) =>
    Number(b.pinned) - Number(a.pinned) || Number(b.ts) - Number(a.ts)
  );
  return { rows: feed.slice(0, 100) };
}

function recentPosts(t) {
  const username = user_(t);
  const account = username && findUser_(username);
  if (!account || String(account[3]).toUpperCase() != 'Y') return { err: 'AUTH' };
  return { rows: enrichSocialPosts_(socialPostRows_(100), username) };
}

function createPost(t, text, imageUrl) {
  const username = user_(t);
  const account = username && findUser_(username);
  if (!account || String(account[3]).toUpperCase() != 'Y') return { err: 'AUTH' };
  text = String(text || '').trim();
  imageUrl = String(imageUrl || '').trim();
  if (!text && !imageUrl) return { err: 'Isi postingan atau foto wajib diisi' };
  if (text.length > 500) return { err: 'Postingan maksimal 500 karakter' };
  if (imageUrl && (!/^https:\/\/.+/i.test(imageUrl) || imageUrl.length > 2000)) {
    return { err: 'URL foto postingan tidak valid' };
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    posts_().appendRow([
      Utilities.getUuid(), String(account[0]), String(account[2]),
      text, Date.now(), imageUrl
    ]);
  } finally {
    lock.releaseLock();
  }
  return { ok: 1 };
}

function deletePost(t, postId) {
  const username = user_(t);
  const account = username && findUser_(username);
  if (!account || String(account[3]).toUpperCase() != 'Y') return { err: 'AUTH' };
  postId = String(postId || '').trim();
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = posts_();
    const rows = sheet.getDataRange().getValues();
    const index = rows.findIndex((r, i) => i > 0 && String(r[0]) == postId);
    if (index < 1) return { err: 'Postingan tidak ditemukan' };
    if (String(rows[index][1]).toLowerCase() != String(username).toLowerCase()) {
      return { err: 'Anda hanya dapat menghapus postingan sendiri' };
    }
    sheet.deleteRow(index + 1);
    [
      { sheet: postsLikes_(), column: 1 },
      { sheet: postsPins_(), column: 1 },
      { sheet: postComments_(), column: 2 }
    ].forEach(meta => {
      const values = meta.sheet.getDataRange().getValues();
      for (let i = values.length - 1; i >= 1; i--) {
        if (String(values[i][meta.column - 1]) == postId) {
          meta.sheet.deleteRow(i + 1);
        }
      }
    });
  } finally {
    lock.releaseLock();
  }
  return { ok: 1 };
}

function togglePostLike(t, postId) {
  const username = user_(t);
  const account = username && findUser_(username);
  if (!account || String(account[3]).toUpperCase() != 'Y') return { err: 'AUTH' };
  postId = String(postId || '').trim();
  const post = posts_().getDataRange().getValues().slice(1)
    .some(r => String(r[0]) == postId);
  if (!post) return { err: 'Postingan tidak ditemukan' };
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = postsLikes_();
    const values = sheet.getDataRange().getValues();
    const index = values.findIndex((r, i) => i > 0 &&
      String(r[0]) == postId &&
      String(r[1]).toLowerCase() == String(username).toLowerCase());
    if (index > 0) {
      sheet.deleteRow(index + 1);
      return { ok: 1, liked: false };
    }
    sheet.appendRow([postId, username, Date.now()]);
    return { ok: 1, liked: true };
  } finally {
    lock.releaseLock();
  }
}

function togglePostPin(t, postId) {
  const username = user_(t);
  const account = username && findUser_(username);
  if (!account || String(account[3]).toUpperCase() != 'Y') return { err: 'AUTH' };
  if (!['BM', 'DM'].includes(String(account[4]).toUpperCase())) {
    return { err: 'Hanya BM/DM yang dapat menyematkan postingan' };
  }
  postId = String(postId || '').trim();
  const exists = posts_().getDataRange().getValues().slice(1)
    .some(r => String(r[0]) == postId);
  if (!exists) return { err: 'Postingan tidak ditemukan' };
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = postsPins_();
    const values = sheet.getDataRange().getValues();
    const index = values.findIndex((r, i) => i > 0 && String(r[0]) == postId);
    if (index > 0) {
      sheet.deleteRow(index + 1);
      return { ok: 1, pinned: false };
    }
    sheet.appendRow([postId, username, Date.now()]);
    return { ok: 1, pinned: true };
  } finally {
    lock.releaseLock();
  }
}

function postComments(t, postId) {
  const username = user_(t);
  const account = username && findUser_(username);
  if (!account || String(account[3]).toUpperCase() != 'Y') return { err: 'AUTH' };
  postId = String(postId || '').trim();
  const exists = posts_().getDataRange().getValues().slice(1)
    .some(r => String(r[0]) == postId);
  if (!exists) return { err: 'Postingan tidak ditemukan' };
  const users = socialUsers_();
  const rows = postComments_().getDataRange().getValues().slice(1)
    .filter(r => String(r[1]) == postId)
    .slice(-100)
    .map(r => {
      const commenter = users[String(r[2]).toLowerCase()] || {};
      return {
        id: String(r[0]), username: String(r[2]),
        nama: commenter.nama || String(r[2]), photoUrl: commenter.photoUrl || '',
        text: String(r[3]), ts: Number(r[4]) || 0
      };
    });
  return { rows: rows };
}

function addPostComment(t, postId, text) {
  const username = user_(t);
  const account = username && findUser_(username);
  if (!account || String(account[3]).toUpperCase() != 'Y') return { err: 'AUTH' };
  postId = String(postId || '').trim();
  text = String(text || '').trim();
  if (!text) return { err: 'Komentar tidak boleh kosong' };
  if (text.length > 500) return { err: 'Komentar maksimal 500 karakter' };
  const exists = posts_().getDataRange().getValues().slice(1)
    .some(r => String(r[0]) == postId);
  if (!exists) return { err: 'Postingan tidak ditemukan' };
  postComments_().appendRow([Utilities.getUuid(), postId, username, text, Date.now()]);
  return { ok: 1 };
}
```

Pada `loadState(t)`, tambahkan `photoUrl: String(account[5] || '')` ke object sukses yang dikembalikan; gunakan nama variabel akun aktual yang sudah dipakai fungsi tersebut (`u`/`userRow` jika bukan `account`). Jalankan `setup()` supaya kolom F di `Users` tersedia. Feed menampilkan role BM/DM di samping nama, avatar profil, foto postingan, tombol suka/komentar, dan sematan.

Di `purgeSocialData_(username)`, setelah mendapatkan `postRows`, simpan ID postingan akun itu sebelum baris dihapus:

```javascript
const ownedPostIds = {};
postRows.slice(1).forEach(r => {
  if (String(r[1]).toLowerCase() == key) ownedPostIds[String(r[0])] = true;
});
```

Di akhir fungsi tersebut, sebelum `}`, bersihkan interaksi postingan agar penghapusan akun tidak meninggalkan suka, pin, atau komentar yatim:

```javascript
[
  { sheet: postsLikes_(), postColumn: 1, userColumn: 2 },
  { sheet: postsPins_(), postColumn: 1, userColumn: 2 },
  { sheet: postComments_(), postColumn: 2, userColumn: 3 }
].forEach(meta => {
  const values = meta.sheet.getDataRange().getValues();
  for (let i = values.length - 1; i >= 1; i--) {
    const belongsToDeletedUser =
      String(values[i][meta.userColumn - 1]).toLowerCase() == key;
    const belongsToDeletedPost = !!ownedPostIds[String(values[i][meta.postColumn - 1])];
    if (belongsToDeletedUser || belongsToDeletedPost) meta.sheet.deleteRow(i + 1);
  }
});
```

#### Hapus grup chat dan chat global

Tambahkan endpoint berikut. Hapus grup dibatasi ke pembuat grup atau BM/DM, dan riwayat grup ikut dihapus. Chat global memakai `Messages.to = 'global'`; semua akun aktif dapat membaca dan membalas di satu ruang yang sama.

```javascript
function deleteChatGroup(t, groupId) {
  const username = user_(t);
  const account = username && findUser_(username);
  if (!account || String(account[3]).toUpperCase() != 'Y') return { err: 'AUTH' };
  groupId = String(groupId || '').trim();
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const groups = chatGroups_();
    const values = groups.getDataRange().getValues();
    const index = values.findIndex((r, i) => i > 0 && String(r[0]) == groupId);
    if (index < 1) return { err: 'Grup tidak ditemukan' };
    const owner = String(values[index][2] || '');
    if (owner.toLowerCase() != String(username).toLowerCase() &&
        !['BM', 'DM'].includes(String(account[4]).toUpperCase())) {
      return { err: 'Hanya pembuat grup atau BM/DM yang dapat menghapus grup' };
    }
    const messages = messages_();
    const messageRows = messages.getDataRange().getValues();
    for (let i = messageRows.length - 1; i >= 1; i--) {
      if (String(messageRows[i][2]) == 'group:' + groupId) messages.deleteRow(i + 1);
    }
    groups.deleteRow(index + 1);
  } finally {
    lock.releaseLock();
  }
  return { ok: 1 };
}

function globalChatHistory(t) {
  const username = user_(t);
  const account = username && findUser_(username);
  if (!account || String(account[3]).toUpperCase() != 'Y') return { err: 'AUTH' };
  const profiles = socialUsers_();
  const rows = messages_().getDataRange().getValues().slice(1)
    .filter(r => String(r[2]) == 'global')
    .sort((a, b) => Number(a[4]) - Number(b[4]))
    .slice(-200)
    .map(r => {
      const sender = profiles[String(r[1]).toLowerCase()] || {};
      return {
        id: String(r[0]), from: String(r[1]),
        nama: sender.nama || String(r[1]), role: sender.role || '',
        photoUrl: sender.photoUrl || '', text: String(r[3]),
        ts: Number(r[4]) || 0
      };
    });
  return { rows: rows };
}

function sendGlobalChat(t, unusedTarget, text) {
  const username = user_(t);
  const account = username && findUser_(username);
  if (!account || String(account[3]).toUpperCase() != 'Y') return { err: 'AUTH' };
  text = String(text || '').trim();
  if (!text) return { err: 'Pesan tidak boleh kosong' };
  if (text.length > 1000) return { err: 'Pesan maksimal 1000 karakter' };
  messages_().appendRow([Utilities.getUuid(), username, 'global', text, Date.now()]);
  return { ok: 1 };
}
```

Pada `chatGroups(t)`, tambahkan properti ini ke object grup:

```javascript
owner: String(r[2] || ''),
```

Pada `chatContacts(t)`, tambahkan properti ini pada object kontak:

```javascript
photoUrl: String(r[5] || ''),
```

Di fungsi `chatHistory` dan `groupHistory`, sebelum membuat hasil pesan siapkan lookup profil:

```javascript
const profiles = socialUsers_();
```

Lalu pada `.map(r => ({ ... }))` di `chatHistory`, tambahkan properti pengirim:

```javascript
nama: (profiles[String(r[1]).toLowerCase()] || {}).nama || String(r[1]),
role: (profiles[String(r[1]).toLowerCase()] || {}).role || '',
photoUrl: (profiles[String(r[1]).toLowerCase()] || {}).photoUrl || '',
```

Di `groupHistory`, properti `nama` sudah dibuat dari lookup yang ada; pertahankan dan tambahkan hanya `role` serta `photoUrl` dengan ekspresi yang sama. Jangan menghilangkan properti pesan yang sudah dikembalikan. Pada `chatNotificationSummary(t)`, ganti fungsi lama dengan implementasi berikut; kontak sekaligus membawa foto profil dan summary global:

```javascript
function chatNotificationSummary(t) {
  const username = user_(t);
  const account = username && findUser_(username);
  if (!account || String(account[3]).toUpperCase() != 'Y') return { err: 'AUTH' };

  const userKey = String(username).toLowerCase();
  const profiles = socialUsers_();
  const contacts = {};
  users_().getDataRange().getValues().slice(1).forEach(r => {
    const peer = String(r[0] || '');
    const profile = profiles[peer.toLowerCase()] || {};
    if (String(r[3]).toUpperCase() != 'Y' || peer.toLowerCase() == userKey) return;
    contacts[peer.toLowerCase()] = {
      username: peer, nama: profile.nama || peer,
      role: profile.role || 'BDO', photoUrl: profile.photoUrl || '',
      lastText: '', lastTs: 0, lastFrom: ''
    };
  });

  const groups = {};
  chatGroups_().getDataRange().getValues().slice(1).forEach(r => {
    const id = String(r[0]);
    const members = groupMembers_(r);
    if (members.indexOf(userKey) < 0) return;
    groups[id] = {
      id: id, name: String(r[1]), owner: String(r[2] || ''),
      memberCount: members.length, lastText: '', lastTs: 0, lastFrom: ''
    };
  });
  const global = { id: 'global', lastText: '', lastTs: 0, lastFrom: '' };

  messages_().getDataRange().getValues().slice(1).forEach(r => {
    const from = String(r[1] || ''), to = String(r[2] || '');
    const ts = Number(r[4]) || 0;
    if (to == 'global') {
      if (ts >= global.lastTs) {
        global.lastText = String(r[3] || '');
        global.lastTs = ts;
        global.lastFrom = from;
      }
      return;
    }
    if (to.indexOf('group:') == 0) {
      const group = groups[to.slice(6)];
      if (group && ts >= group.lastTs) {
        group.lastText = String(r[3] || '');
        group.lastTs = ts;
        group.lastFrom = from;
      }
      return;
    }
    let peer = '';
    if (from.toLowerCase() == userKey) peer = to.toLowerCase();
    else if (to.toLowerCase() == userKey) peer = from.toLowerCase();
    const contact = contacts[peer];
    if (contact && ts >= contact.lastTs) {
      contact.lastText = String(r[3] || '');
      contact.lastTs = ts;
      contact.lastFrom = from;
    }
  });

  return {
    contacts: Object.keys(contacts).map(key => contacts[key])
      .sort((a, b) => b.lastTs - a.lastTs || a.nama.localeCompare(b.nama)),
    groups: Object.keys(groups).map(key => groups[key])
      .sort((a, b) => b.lastTs - a.lastTs || a.name.localeCompare(b.name)),
    global: global
  };
}
```

### Notifikasi pesan baru dan notifikasi HP (Web Push)

`index.html` tetap memeriksa `chatNotificationSummary` selama halaman terbuka, tetapi notifikasi HP memakai Web Push standar tanpa Firebase/Supabase:

- `sw.js` menerima event `push` dan menampilkan notifikasi lewat `registration.showNotification` (bukan `new Notification`, yang gagal di Chrome Android).
- `api/push.js` adalah relay Vercel yang menandatangani VAPID dengan paket `web-push` dan mengirim ke endpoint langganan. Jalur ini gratis pada paket Vercel Hobby.
- Apps Script tidak dapat menandatangani ES256, jadi ia hanya menyimpan langganan di sheet `PushSubs` dan memanggil relay memakai header `x-push-secret`.

Setelah pesan terkirim, `sendChat`, `sendGroupChat`, dan `sendGlobalChat` memanggil relay secara diam-diam (`pushQuiet_`): kegagalan relay tidak menggagalkan pengiriman chat. Notifikasi personal berjudul nama pengirim dan membuka `#chat=personal:<pengirim>`; notifikasi grup membuka `#chat=group:<id>`; chat global membuka `#chat=global`. Postingan yang dibuat BM/DM juga dikirim ke seluruh akun aktif sebagai notifikasi pengumuman dan membuka `#feed`. Penerima tidak menerima notifikasi untuk pesannya sendiri. Satu endpoint hanya disimpan sekali, maksimal 10 perangkat per akun, dan endpoint yang sudah mati (HTTP 404/410) dihapus otomatis.

#### Menyiapkan relay push (sekali saja)

1. Pasang dependensi lokal di folder frontend: `npm install` (menghasilkan `node_modules/`, jangan di-commit).
2. Buat kunci VAPID: `npx web-push generate-vapid-keys --json`.
3. Buat secret relay acak: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
4. Di Vercel → Project → Settings → Environment Variables, tambahkan untuk Production dan Preview:
   - `VAPID_PUBLIC_KEY` — public key dari langkah 2
   - `VAPID_PRIVATE_KEY` — private key dari langkah 2
   - `PUSH_RELAY_SECRET` — secret dari langkah 3
   - `VAPID_SUBJECT` (opsional) — `mailto:admin@domain-anda`
5. Redeploy, lalu buka `https://domain-anda.vercel.app/api/push`. Respons yang benar: `{ "enabled": true, "publicKey": "..." }`.
6. Di editor Apps Script, jalankan sekali `setPushConfig('SECRET_DARI_LANGKAH_3', 'https://domain-anda.vercel.app')`. Secret dan origin disimpan di Script Properties; jangan menaruh secret di frontend atau repository.
7. Deploy ulang Web App. Setelah pengguna login, aplikasi otomatis mendaftarkan perangkat: bila izin notifikasi sudah diberikan, langganan push dibuat tanpa tombol apa pun; bila izin belum diputuskan, permintaan izin muncul saat login dan pada sentuhan pertama di layar. Notifikasi bersifat wajib untuk tim: tidak ada tombol mematikan. Halaman Chat hanya menampilkan status, dan bila izin diblokir menampilkan tombol bantuan untuk membuka pengaturan izin situs. Di iPhone, tambahkan dulu aplikasi ke Layar Utama dan buka dari ikonnya (iOS 16.4+).

Endpoint push yang ditambahkan ke `api_()`: `pushConfig`, `subscribePush`, `unsubscribePush`, dan `testPush` (diagnostik opsional; frontend tidak lagi memakainya). Fungsi relay yang perlu disalin ke Apps Script: `pushSubs_`, `setPushConfig`, `pushConfig`, `subscribePush`, `unsubscribePush`, `removePushEndpoints_`, `chatSenderName_`, `pushQuiet_`, `pushToUsers_`, dan `testPush`, beserta pemanggilan pada `sendChat`/`sendGroupChat`/`sendGlobalChat` dan `createPost` untuk pengumuman BM/DM.

Push menjaga notifikasi tetap masuk saat aplikasi ditutup atau HP terkunci, selama situs diizinkan mengirim notifikasi oleh sistem. Suara, nada, dan getaran mengikuti pengaturan notifikasi HP (mode senyap/DND ikut memengaruhinya); aplikasi memakai urgency tinggi dan getaran `[90,40,90]`, tetapi browser tidak mengizinkan file suara khusus untuk Web Push. Kendala yang tidak bisa diatasi kode: daya tahan baterai (Doze/App Standby) dapat menunda notifikasi beberapa menit, dan Safari iOS hanya mengizinkan Web Push untuk PWA yang sudah dipasang ke Layar Utama.

## 7. Diagnostik jika login atau chat mendapat respons kosong

Frontend mengharapkan setiap request Apps Script mengembalikan JSON dengan properti `result`. Jika melihat pesan **“Apps Script tidak mengembalikan hasil”**, periksa hal berikut:

1. Fungsi `loadState(t)` harus selalu mengembalikan `{ err: 'AUTH' }` untuk token tidak valid, atau object `{ state, name, user, role }` untuk sesi aktif. Jangan menghapus `return` pada hasil sesi.
2. Fungsi `doPost(e)` harus membungkus hasil fungsi API sebagai `{ result: f.apply(null, req.args || []) }`.
3. Pastikan fungsi lama dan baru terdaftar pada `api_()`: `loadState`, `socialFeed`, `recentPosts`, `createPost`, `deletePost`, `togglePostLike`, `togglePostPin`, `postComments`, `addPostComment`, `updateProfilePhoto`, `uploadChatFile`, `chatContacts`, `chatNotificationSummary`, `chatHistory`, `chatSync`, `sendChat`, `chatGroups`, `createChatGroup`, `deleteChatGroup`, `groupHistory`, `sendGroupChat`, `globalChatHistory`, `sendGlobalChat`, `pushConfig`, `subscribePush`, `unsubscribePush`, dan `testPush`.
4. Jalankan `setup()` agar sheet `Posts`, `PostLikes`, `PostPins`, `PostComments`, `Messages`, `ChatGroups`, `ChatSummary`, dan `PushSubs` tersedia, kolom foto tersedia di `Posts` dan `Users`, serta ringkasan chat lama diindeks sekali. Menyimpan kode saja tidak memperbarui deployment Web App.
5. Keluar dari aplikasi, login kembali, lalu buka Feed/Chat. Token yang lama dapat tidak berlaku setelah akun dihapus atau sesi berakhir.

## 8. Feed dan chat terasa lambat

Frontend menampilkan postingan/pesan secara langsung sambil menyimpan ke Apps Script. Feed mengambil postingan terbaru dari `recentPosts` setiap 10 detik saat tab Feed terbuka; endpoint ini hanya membaca maksimal 100 baris terakhir dari sheet `Posts`, tidak memindai sheet `Data`. Tambahkan `recentPosts` pada `api_()` dan tempel fungsi di atas sebelum deploy versi baru.

Saat halaman Chat terlihat, `chatSync` memeriksa pesan baru setiap 3 detik dan hanya membaca baris `Messages` yang bertambah setelah cursor terakhir; request tidak ditumpuk jika request sebelumnya belum selesai, tab sedang tersembunyi, atau pengiriman/unggahan masih berjalan. Riwayat 50 pesan terbaru dibaca dengan bantuan nomor baris terakhir thread di `ChatSummary`, sehingga sheet `Messages` tidak lagi dipindai dari bawah untuk percakapan lama. Frontend juga menyimpan 60 pesan terakhir per percakapan di `localStorage`; saat chat dibuka, cache langsung ditampilkan sebelum respons server tiba. Request RPC biasa dibatasi 30 detik dan unggahan lampiran 120 detik, dengan pesan kesalahan yang jelas jika koneksi lambat. Ringkasan percakapan tetap dibaca dari sheet `ChatSummary`, bukan dengan memindai semua pesan setiap polling. `chatHistory`, `groupHistory`, dan `globalChatHistory` memuat 50 pesan terbaru, lalu tombol **Muat pesan sebelumnya** melakukan pagination berdasarkan nomor baris sheet. Tidak ada pemangkasan otomatis riwayat; saat grup/akun dihapus, isi pesan terkait dibersihkan tanpa menggeser baris agar cursor aktif tetap akurat. Jalankan `setup()` sekali setelah menyalin backend baru agar index `ChatSummary` dibuat dari pesan lama.

Polling Apps Script bukan push real-time: interval aktual juga dipengaruhi waktu eksekusi Google, jaringan, dan throttling browser. Tab yang ditutup tidak menerima pesan atau notifikasi. Untuk foto, endpoint `uploadImg` menyimpan gambar di Drive dengan akses tautan dan mengembalikan URL thumbnail langsung (`thumbnail?id=...&sz=w1200`); `updateProfilePhoto` menyimpannya di kolom F `Users`. Deploy backend baru agar unggahan berikutnya memakai URL thumbnail. Frontend juga mengubah URL `uc?export=view` lama ke format thumbnail saat ditampilkan.

Endpoint sesi dapat diuji tanpa kredensial dengan memanggil `loadState` menggunakan token kosong: respons yang diharapkan adalah `{ "result": { "err": "AUTH" } }`, bukan respons tanpa `result`.

**Catatan riwayat Git:** data lama pernah ada di commit `388de7a`. Menghapusnya dari versi terbaru tidak menghapus data dari riwayat commit. Jika repository dapat diakses publik, data di commit lama masih dapat dilihat melalui history; penghapusan dari history memerlukan perubahan riwayat Git dan koordinasi sebelum force-push.

## 9. Multi-tim (BM/DM sendiri) dan ekspor data

Setiap akun memiliki kolom `team` di sheet `Users` (kolom ke-7). Akun lama yang kolomnya kosong otomatis dianggap tim `TPFX`, jadi perilaku tim yang sudah ada tidak berubah.

- **Owner aplikasi** ditentukan Script Property `TEAM_ROOT_USERS` (default `kevin,roby`). Owner dapat membuat akun untuk tim baru, melihat daftar akun semua tim, dan hanya owner yang boleh membuka perawatan database.
- **BM/DM tim** hanya melihat dashboard, akun, lead, feed, chat, dan database timnya sendiri. Akun yang mereka buat selalu masuk tim yang sama; kolom Tim di form akun dikunci.
- **Isolasi data**: dashboard, daftar akun, lead tim, feed/postingan, aktivitas, chat personal/grup/global, kontak database, impor kontak, status kontak, dan pipeline difilter berdasarkan tim pemanggil. Nama tim ditampilkan di header dan nama file ekspor.
- **Chat lintas tim ditolak** untuk personal, grup, dan global. Grup baru hanya boleh berisi anggota satu tim. Grup lama tanpa kolom tim mengikuti tim pemiliknya.
- **Kontak** menyimpan tim di kolom ke-12 sheet `Contacts`. Nomor yang sama boleh diimpor oleh tim berbeda; duplikat hanya dicek di dalam tim yang sama.
- **Ekspor**: BDO/Sales mengekspor lead miliknya dari halaman profil (CSV/Excel). BM/DM mengekspor lead tim yang sedang difilter, rekap tim, dan aktivitas tim. `database.html` mengekspor kontak tim (manager) atau kontak sendiri (BDO). File Excel memakai SheetJS lokal di `vendor/xlsx.full.min.js`; CSV memakai BOM UTF-8 agar terbaca benar di Excel.

Setelah menyalin backend baru, jalankan `setup()` sekali untuk menambahkan header `team` pada `Users`, `ChatGroups`, dan `Contacts`. Kolom baru tidak mengubah akun, password, atau data lama. Deploy ulang Web App agar endpoint memakai filter tim baru.

## 10. Lampiran chat, pesan suara, dan riwayat cepat

Sheet `Messages` sekarang memiliki 10 kolom: `id, from, to, text, ts, kind, fileId, fileName, mimeType, fileSize`. Kolom 6–10 boleh kosong untuk pesan teks lama. `messages_()` dan `setup()` menambahkan header kolom baru secara otomatis bila sheet lama masih 5 kolom; tidak ada data lama yang diubah, dan `redactMessageRow_` membersihkan kolom 2–10 saat pesan/grup dihapus.

Endpoint baru `uploadChatFile(t, dataUrl, name, mime)`:

- Hanya menerima data URL `data:<mime>;base64,...` dengan sesi login valid.
- Ukuran maksimal 8 MB. Jenis yang diizinkan: foto JPG/PNG/WEBP/GIF; audio WebM/OGG/MP4/MPEG/MP3/WAV/M4A; dokumen PDF, Word, Excel, PowerPoint, TXT, CSV, ZIP, RAR.
- File disimpan di folder Drive `TPFX Chat Files` dengan akses "siapa saja yang memiliki tautan dapat melihat", lalu mengembalikan `{ ok: 1, file: { id, name, mime, size, kind } }`.
- Jenis file lain, data rusak, atau file terlalu besar dikembalikan sebagai `{ err: '...' }` agar frontend dapat menampilkan pesan yang jelas.

`sendChat`, `sendGroupChat`, dan `sendGlobalChat` menerima parameter keempat `attachment` (`{ id, kind, name, mime, size }` dari hasil unggahan). Pesan boleh berisi teks saja, lampiran saja, atau keduanya; pesan kosong ditolak. Metadata lampiran disimpan pada kolom 6–10 dan preview thread di `ChatSummary` memakai `📷 Foto`, `🎤 Pesan suara`, atau `📎 <nama file>` bila teks kosong. `chatHistory`, `groupHistory`, `globalChatHistory`, dan `chatSync` mengembalikan properti `attachment` berisi `url` (thumbnail Drive untuk foto, unduhan langsung untuk audio/file), `openUrl` (`/file/d/<id>/view`), nama, mime, dan ukuran.

Di frontend:

- Tombol lampiran memakai ikon SVG (bukan emoji) dan membuka pemilih foto/file. Foto non-GIF dikecilkan ke maksimal 1400 px dan dikompres JPEG sebelum diunggah; jenis file divalidasi di browser dan di server.
- Tombol mikrofon merekam pesan suara dengan `MediaRecorder` (WebM/Opus, OGG, atau MP4 sesuai dukungan browser), maksimal 120 detik, dengan tombol Kirim/Batal. Rekaman di bawah 0,7 detik dibuang.
- Lampiran ditampilkan sebagai pratinjau lokal, baru diunggah saat tombol Kirim ditekan. Bila unggahan/gagal kirim, teks dan lampiran dikembalikan ke composer agar tidak hilang.
- Pesan suara diputar langsung di dalam gelembung chat dengan tombol putar/jeda, progress bar yang bisa diklik, durasi, dan tombol unduh. Pemutaran dapat diulang berkali-kali tanpa membuka Drive; saat pesan baru masuk, posisi putar dipertahankan.
- Foto, file, dan audio memakai proxy Vercel `api/media.js` (`/api/media?id=<fileId>&mime=<mime>&name=<nama>`), sehingga tidak dialihkan ke halaman Drive. Proxy hanya meneruskan ID valid, membatasi 16 MB, mendukung HTTP Range/HEAD, memakai cache CDN satu tahun, dan mengirim `Content-Disposition: inline`. File di atas 4 MB tetap dibuka lewat Drive karena batas respons Vercel.
- Kartu file menampilkan ikon dokumen, nama, ukuran, dan tombol unduh. Bila proxy gagal, foto otomatis mencoba thumbnail Drive lalu menampilkan tautan **Foto — buka lampiran**; audio mencoba unduhan Drive sebelum menampilkan status gagal.

Setelah menyalin backend baru: jalankan `setup()` sekali (menambah header `Messages`), lalu deploy versi baru dengan ID deployment yang sama. Proxy media ikut ter-deploy otomatis lewat Vercel dari folder `api/`.

## 11. Running text deposit, harga live, dan berita XAUUSD (UPDATE)

Halaman Home (BDO/Sales) dan dashboard BM/DM menampilkan running text **UPDATE** bergaya panel biru gelap. Running text ini menggabungkan dua jenis informasi:

1. **Closing** — maksimal 5 lead berstatus `deal` terbaru. Yang ditampilkan hanya **nama BDO yang closing dan nominal deposit**; nama nasabah dan produk tidak ditampilkan. Untuk BM/DM, lead diambil dari seluruh anggota tim dan nama BDO memakai profil anggota tersebut. Nominal diambil dari catatan lead bila ada pola `Rp` (contoh `Rp15.000.000`); bila nominal tidak tercatat, item menampilkan `Closing baru`.
2. **Harga XAUUSD live** — badge `XAUUSD $3,876.40` dengan titik hijau `LIVE`, diperbarui tiap 60 detik selama halaman terlihat. Bila sumber harga gagal, badge diganti keterangan `Closing & berita emas` tanpa mengganggu teks berjalan.
3. **Berita XAUUSD** — maksimal 6 berita trading emas terbaru dengan label kuning `XAUUSD`, judul, dan nama media. Setiap berita dapat diklik untuk membuka artikel di tab baru.

Tata letak mobile memakai dua baris: kepala panel (label `UPDATE` + badge harga) dan jendela marquee selebar penuh di bawahnya, dengan garis pemisah halus. Ini menghilangkan tabrakan antara label, harga, dan judul berita pada layar 320–390 px. Judul berita tidak dipotong di mobile; kecepatan animasi dihitung dari panjang konten (24–96 detik) agar nyaman dibaca. Animasi berhenti saat kursor diarahkan, salinan kedua ditandai `aria-hidden` dan tidak dapat difokuskan, dan animasi otomatis nonaktif pada pengaturan `prefers-reduced-motion`.

### Sumber berita dan harga tanpa API key

`api/news.js` adalah Vercel Function yang mengambil RSS Google News khusus kata kunci `XAUUSD` (versi Inggris dan Indonesia), lalu memakai RSS Bing News `XAUUSD` sebagai cadangan bila hasil kurang dari 3 item. Tidak ada API key maupun biaya. Endpoint membuang berita di luar 21 hari, membuang sinyal trading personal dan duplikat, membatasi 6 item, serta mengambil harga emas live dari `api.gold-api.com/price/XAU`:

```json
{
  "ok": true,
  "items": [{ "title": "...", "url": "https://...", "source": "FXEmpire", "ts": 1790000000000 }],
  "price": { "value": 3876.4, "currency": "USD", "updated": 1790000000000, "source": "gold-api.com" },
  "updated": 1790000000000,
  "stale": false
}
```

Cache berita di memori function berlaku 5 menit, cache harga 60 detik, dan respons diberi `Cache-Control: public, max-age=60, s-maxage=60, stale-while-revalidate=300`. Bila semua sumber gagal, endpoint tetap merespons HTTP 200 dengan `{ "ok": false, "items": [], "price": null }` agar halaman tidak error; frontend menyimpan berita/harga terakhir di `localStorage` (`tpfx_gold_news`), memuat ulang tiap 2 menit saat aktif, dan tetap menampilkan closing bila berita tidak tersedia. Tidak perlu mengubah Apps Script untuk fitur berita; cukup deploy Vercel seperti biasa.

## 12. Pencarian chat, kamera, lokasi, dan stiker

**Pencarian** — endpoint baru `chatSearch(t, type, target, query)`:
- Validasi akses sama seperti `chatHistory`/`groupHistory`/`globalChatHistory` (personal harus rekan yang boleh dihubungi, grup harus diikuti, global memfilter tim).
- Kata kunci minimal 2 karakter dan maksimal 60 karakter; pencarian tidak peka huruf besar/kecil pada teks pesan dan nama file lampiran.
- Memindai `Messages` dari baris terbaru ke belakang maksimal 12 blok × 1000 baris dan mengembalikan maksimal 60 pesan, sehingga riwayat lama tetap bisa dicari tanpa memuat seluruh sheet.
- Respons: `{ rows: [...], cursor, limited }`; setiap baris memakai bentuk yang sama dengan riwayat chat (termasuk `row`).

Di frontend, tombol kaca pembesar di kepala percakapan membuka kolom pencarian. Pesan yang sudah dimuat disaring langsung dengan sorotan kata kunci, lalu hasil dari riwayat lebih lama ditampilkan di bagian **Dari riwayat lebih lama**. Mengetuk hasil memuat 50 pesan konteks di sekitar baris tersebut, menutup pencarian, dan menyorot gelembung yang dituju.

**Kamera dan lokasi** — tombol lampiran di composer membuka menu berisi **Kamera**, **Foto & file**, dan **Lokasi**, sehingga deretan tombol tidak lagi berdesakan. Kamera memakai `<input type="file" accept="image/*" capture="environment">` (kamera belakang di HP, pemilih file di desktop); foto & file memakai input lampiran biasa.

Bagikan lokasi memakai GPS presisi tinggi (`watchPosition`, `enableHighAccuracy`, `maximumAge: 0`). Titik tidak langsung dianggap selesai: aplikasi terus mengambil bacaan hingga akurasi ≤20 m atau maksimal 30 detik, memilih bacaan terbaik, dan memperbarui peta/badge selama proses. Tombol kirim muncul setelah ±4–6 detik sehingga pengguna tidak menunggu terlalu lama, tetapi pencarian sinyal tetap berjalan di belakang. Bila akurasi >500 m (biasanya karena izin lokasi hanya **perkiraan**), muncul peringatan untuk mengaktifkan **Lokasi tepat (Precise)** dan GPS akurasi tinggi. Tombol **Atur titik** membuka peta Leaflet (OpenStreetMap, gratis tanpa API key) dengan pin yang bisa digeser/diketuk bila perangkat tetap memberi titik meleset. Sheet pengirim menampilkan pratinjau peta, badge akurasi (`Akurasi bagus` ≤30 m, `Cukup akurat` ≤100 m, `Akurasi rendah` >100 m) atau `Titik disesuaikan`, alamat hasil reverse geocode, serta tombol **Kirim lokasi**, **Perbarui**, dan **Atur titik**. Pesan terkirim berformat:

```
📍 Lokasi saya (akurasi ±8 m)
https://www.google.com/maps?q=-0.918600,104.466500
Jl. Jend. Sudirman No. 12, Tanjung Pinang
```

Tautan Google tetap dipakai agar pesan lama tetap terbaca. Di chat, pesan dirender sebagai kartu dengan pratinjau tile **OpenStreetMap** (gratis, tanpa API key), pin, alamat, dan koordinat; mengetuk kartu membuka sheet peta interaktif OpenStreetMap berisi tombol **Rute Google Maps**, **OpenStreetMap**, dan **Salin** koordinat. Alamat diambil dari `api/geocode.js` (Vercel Function) yang memanggil Nominatim reverse geocoding dengan cache memori 24 jam; bila gagal, titik tetap bisa dikirim tanpa alamat. Tidak ada perubahan skema backend.

**Emoji dan stiker** — panel emoji/stiker di atas composer berisi 86 emoji dan 50 stiker. Mode Emoji menyisipkan karakter ke teks; mode Stiker langsung mengirim pesan. Pesan yang isinya hanya emoji (tanpa teks/lampiran) dirender besar dengan animasi pop dan mengapung. GIF juga tetap didukung sebagai lampiran foto dan beranimasi di `<img>`; tidak ada API GIF berbayar/berkunci yang dipakai.

Tidak ada perubahan schema untuk pencarian, kamera, lokasi, atau stiker, sehingga `setup()` tidak perlu dijalankan ulang; cukup deploy frontend (Vercel) dan backend (versi baru pada deployment ID yang sama).

## 13. Role Kepala Cabang

Role baru `KEPALA_CABANG` memakai menu manager yang sama dengan BM/DM, tetapi melihat data seluruh tim seperti owner aplikasi. Perubahan backend:

- `createUser` menerima role `KEPALA_CABANG`, dan `loadState` mengembalikan role tersebut apa adanya.
- Helper `isKepalaCabang_`/`isRootOrKepalaCabang_` dipakai oleh `dashboardDM`, `listUsers`, `createUser`, `resetBDOPassword`, `updateBDOTarget`, `updateProfile`, `deleteUser`, `teamLeads`, `importContacts`, `teamLocations`, `togglePostPin`, dan `deleteChatGroup`.
- `callerContext_` kini menyertakan `rootOrKepala` sehingga pengecekan hak akses konsisten.
- Akun Kepala Cabang dapat membuat akun di tim mana pun, mengelola target/reset password lintas tim, dan pengumuman feed-nya dikirim ke seluruh akun aktif (bukan hanya satu tim).
- `deleteUser` ikut menghapus baris lokasi kerja akun tersebut.

Di frontend (`index.html` dan `database.html`), Kepala Cabang diarahkan ke tampilan manager, dapat membuka **Kelola Akun** dan impor database, serta melihat label tim pada daftar Sales. Tab Tim menampilkan **Semua tim** dan daftar Sales menyertakan nama timnya. Tidak ada perubahan skema sheet, jadi `setup()` tidak perlu dijalankan ulang; cukup deploy ulang Apps Script dan unggah kedua file HTML.

## 14. Kepala Cabang tanpa aktivitas dan pengumuman manajemen

- Kepala Cabang hanya mengawasi: tombol/form unggah aktivitas diblokir di frontend, `saveState` mempertahankan daftar aktivitas lama dan tidak menerima aktivitas baru dari akun `KEPALA_CABANG`, dan akun Kepala Cabang tidak lagi dihitung sebagai anggota BDO/Sales di `dashboardDM`.
- Hanya postingan dari BM, DM, dan Kepala Cabang yang ditandai `announcement` oleh backend (`enrichPosts_`), ditampilkan di urutan teratas feed, dan disorot dengan kartu bergradien, garis aksen beranimasi, kilau bergerak, serta badge **Pengumuman** yang berdenyut. Postingan BDO tetap tampil biasa tanpa sorotan.
- `feedAllowedKeys_` membuat pengumuman Kepala Cabang/owner terlihat lintas tim; interaksi suka/komentar/semat juga memakai daftar akses yang sama. Tampilan feed Kepala Cabang mencakup semua tim.
- `createPost` mengirim web push pengumuman ke semua akun aktif satu tim (BM/DM) atau seluruh akun aktif (Kepala Cabang/owner). `chatNotificationSummary` kini juga mengembalikan `announcement` terbaru agar aplikasi yang sedang terbuka menampilkan notifikasi lokal dan memuat ulang feed.
- Versi API terbaru: `2026-12-17-kepala-cabang-pengumuman`. Tidak ada perubahan skema sheet.

## 15. Pantau aktivitas per tanggal dan penanda BDO tidak aktif

- Tab **Aktivitas** untuk BM/DM/Kepala Cabang kini memiliki pemilih tanggal (`dmActDate`). Saat tab dibuka, default menampilkan aktivitas hari ini; pengguna dapat memilih tanggal lain atau menekan **Semua periode** untuk kembali memakai chip Hari ini/Minggu ini/Bulan ini. Ekspor CSV/Excel mengikuti filter tanggal dan BDO yang aktif.
- Pada tanggal terpilih, ditampilkan kartu **BDO tidak ada aktivitas** dengan nama BDO berwarna merah. Untuk tanggal hari ini, kartu juga menampilkan akumulasi hari beruntun tanpa aktivitas.
- Nama BDO yang belum memiliki aktivitas hari ini diberi tanda merah dan badge **TIDAK ADA AKTIVITAS HARI INI** di kartu Dashboard Tim/Kinerja Sales, halaman detail BDO, dan daftar BDO tanpa aktivitas. Jumlah hari tanpa aktivitas dihitung beruntun sampai hari ini; jika BDO belum pernah punya aktivitas, perhitungan dibatasi oleh data lead paling awal (atau 1 hari bila belum ada data).
- Perubahan ini hanya di `index.html`; tidak ada perubahan backend/skema sheet.

## 16. Pantauan aktivitas tim untuk semua BDO

- Endpoint baru `teamActivityMonitor(t)` dapat dipanggil semua akun aktif. Endpoint mengembalikan daftar BDO/Sales aktif satu tim (owner/Kepala Cabang melihat semua tim) berisi nama, tim, daftar timestamp aktivitas, dan timestamp data paling awal; detail lead, nomor HP, dan isi aktivitas tidak dikirim.
- Di frontend, tab **Activity** milik BDO/Sales kini menampilkan kartu **Pantau Aktivitas Tim** di bagian atas: jumlah BDO yang tidak ada aktivitas hari ini, nama BDO bertanda merah dengan badge **TIDAK ADA AKTIVITAS HARI INI**, akumulasi hari tanpa aktivitas, serta pilihan periode **7/14/30 hari** untuk melihat tanggal-tanggal tanpa aktivitas (chip tanggal merah) dan jumlah hari aktif.
- Tombol cepat **👥 Aktivitas Tim** ditambahkan di beranda BDO/Sales untuk membuka tampilan tersebut.
- Versi API terbaru: `2026-12-17-pantau-aktivitas-bdo`. Tidak ada perubahan skema sheet, tetapi Apps Script perlu di-deploy ulang agar endpoint baru tersedia.

## 17. Kepala Cabang dikecualikan dari aktivitas dan lokasi

- Role kini dinormalisasi di backend dan frontend: penulisan seperti `Kepala Cabang`, `KEPALA CABANG`, atau spasi berlebih tetap dikenali sebagai `KEPALA_CABANG`. Dengan begitu akun Kepala Cabang selalu memakai menu manager, tidak bisa mengunggah aktivitas, dan tidak masuk daftar BDO/Sales.
- `dashboardDM`, `teamActivityMonitor`, `teamLocations`, `activeBdos_`, `teamLeads`, dan feed aktivitas kini sama-sama mengecualikan akun manajemen (`BM`, `DM`, `KEPALA_CABANG`) serta akun owner (`TEAM_ROOT_USERS`). Kepala Cabang tidak lagi muncul di pemantauan aktivitas, laporan aktivitas, pilihan target/reset BDO, peta lokasi BDO, atau sebagai pengunggah aktivitas di feed.
- Sebagai pengaman tambahan, akun Kepala Cabang dapat dikenali dari nama/username melalui Script Property `TEAM_KEPALA_CABANG_USERS` (pisahkan dengan koma). Jika properti belum diisi, default-nya mengenali `lili`, `liliurianto`, dan `lili urianto` sebagai Kepala Cabang meskipun sel role di sheet belum ditulis `KEPALA_CABANG`.
- Field `role` ikut dikirim pada respons `dashboardDM` dan `teamActivityMonitor`, dan frontend menyaring ulang baris manajemen/akun Kepala Cabang sebagai lapisan pengaman. Jadi meskipun backend belum di-deploy ulang, akun Kepala Cabang tetap tersaring dari daftar dashboard, aktivitas tim, lokasi, lead, dan feed aktivitas di perangkat yang sudah memuat frontend terbaru.
- Versi API terbaru: `2026-12-17-kepala-cabang-dari-aktivitas-2`. Tidak ada perubahan skema sheet; Apps Script perlu di-deploy ulang sebagai versi baru.

## 18. Tanda sakit / izin BDO dari dashboard DM

- Endpoint baru `setBdoStatus(t, username, type, note, startDate, endDate)` dan `clearBdoStatus(t, username)` untuk BM/DM/Kepala Cabang (dan owner). Hanya akun BDO/Sales aktif di tim yang boleh ditandai (Kepala Cabang/owner dapat lintas tim). `type` hanya `sakit` atau `izin`; tanggal divalidasi `YYYY-MM-DD`; tanggal selesai default sama dengan tanggal mulai.
- Status disimpan di sheet `BdoStatus` (dibuat otomatis) dengan kolom `username, type, note, start, end, by, byName, ts`, satu baris per BDO. `dashboardDM` dan `teamActivityMonitor` mengirim field `leave`; `loadState` juga mengirim `leave` untuk akun BDO/Sales agar bisa menampilkan pemberitahuan di beranda.
- DM/BM/Kepala Cabang dapat:
  - menandai cepat **Sakit** atau **Izin** (berlaku hari ini) dari kartu BDO di tab **Tim**;
  - mengisi catatan opsional dan tanggal **Sampai tanggal** di halaman detail BDO;
  - menekan **Aktif kembali** / **Hapus status** untuk mencabut tanda.
- BDO yang ditandai sakit/izin hari ini tidak masuk hitungan **“Tidak ada aktivitas hari ini”** di Dashboard Tim, Kinerja Sales, halaman detail BDO, Pantau Aktivitas Tim, maupun filter tanggal di tab Aktivitas. Kartu dan namanya memakai badge **Sakit** (kuning) atau **Izin** (biru), bukan merah. Tanggal dalam rentang sakit/izin juga ditampilkan sebagai chip tersendiri di Pantau Aktivitas Tim dan tidak dihitung sebagai hari tanpa aktivitas.
- Status otomatis tidak aktif setelah tanggal selesai; tidak mengubah data aktivitas/lead dan tidak memengaruhi target. Ekspor rekap tim menambahkan kolom **Status hari ini**.
- Versi API terbaru: `2026-12-17-status-sakit-izin-bdo`. Sheet `BdoStatus` dibuat otomatis saat pertama dipakai; Apps Script perlu di-deploy ulang sebagai versi baru.

## 19. Detail tanggal tanpa aktivitas dan grafik per BDO

- Teks **�X hari tanpa aktivitas** pada daftar **Tidak ada aktivitas hari ini** di Dashboard Tim, kartu Kinerja Sales, detail BDO, dan Pantau Aktivitas Tim kini dapat diklik (juga bisa difokuskan dengan keyboard lalu Enter/Spasi).
- Klik membuka modal detail BDO berisi:
  - ringkasan jumlah hari beruntun tanpa upload aktivitas, tanggal aktivitas terakhir, total aktivitas, jumlah hari aktif, dan jumlah tanggal tanpa aktivitas;
  - grafik batang aktivitas **14 / 30 / 60 / 90 hari terakhir** (default 30 hari): hijau = ada aktivitas, merah = tidak ada upload, kuning = sakit/izin;
  - daftar tanggal tanpa upload aktivitas dikelompokkan per bulan (hingga 365 hari terakhir), serta blok terpisah untuk tanggal sakit/izin yang tidak dihitung sebagai tanpa aktivitas.
- Data diambil dari `TEAM` (dashboard manager) atau `TEAM_MONITOR` (tab Activity), sehingga tidak perlu endpoint atau perubahan Apps Script. Cukup deploy ulang frontend (`index.html`) ke Vercel; API version tetap `2026-12-17-status-sakit-izin-bdo`.
