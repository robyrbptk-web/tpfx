// TPFX Sales Workspace - Google Apps Script backend (database = Google Sheets)
// Spreadsheet database: memakai sheet tempat script ini dibuat; jika script berdiri sendiri, dibuat otomatis.

function ss_() {
  let s = SpreadsheetApp.getActiveSpreadsheet();
  if (s) return s;

  const p = PropertiesService.getScriptProperties();
  const id = p.getProperty('SS_ID');

  if (id) return SpreadsheetApp.openById(id);

  s = SpreadsheetApp.create('TPFX Sales Database');
  p.setProperty('SS_ID', s.getId());

  return s;
}

const DEFAULT_TEAM = 'TPFX';
const USER_HEADERS = [
  'username', 'password', 'nama', 'aktif', 'role', 'photoUrl', 'team', 'bio', 'wa'
];
let TEAM_HEADER_READY_ = false;

function users_() {
  const s = ss_().getSheetByName('Users');
  if (!s) throw new Error('Sheet Users belum ada. Jalankan fungsi setup dulu.');
  if (!TEAM_HEADER_READY_) {
    if (s.getLastColumn() < 7 || !String(s.getRange(1, 7).getValue()).trim()) {
      s.getRange(1, 7).setValue('team');
    }
    // bio (kolom 8) dan wa (kolom 9) dipakai profil, chat, dan fallback telepon.
    if (s.getLastColumn() < 9) {
      s.getRange(1, 8, 1, 2).setValues([['bio', 'wa']]);
    }
    TEAM_HEADER_READY_ = true;
  }
  return s;
}

function teamLabel_(value) {
  const label = String(value == null ? '' : value).trim();
  return label || DEFAULT_TEAM;
}

function teamKey_(value) {
  return teamLabel_(value).toLowerCase();
}

function teamOfRow_(row) {
  return teamLabel_(row && row[6]);
}

function teamMap_() {
  const map = {};
  users_().getDataRange().getValues().slice(1).forEach(r => {
    const key = String(r[0] || '').toLowerCase();
    if (key) map[key] = teamOfRow_(r);
  });
  return map;
}

function isRootManager_(username) {
  const raw = PropertiesService.getScriptProperties()
    .getProperty('TEAM_ROOT_USERS') || 'kevin,roby';
  const key = String(username || '').toLowerCase();
  return raw.split(',').map(v => String(v || '').trim().toLowerCase())
    .filter(Boolean).indexOf(key) >= 0;
}

// Role di sheet bisa ditulis "Kepala Cabang", "KEPALA CABANG", atau ada spasi
// berlebih. Semua pengecekan memakai bentuk kanonik agar tidak salah deteksi.
function normalizeRole_(value) {
  const raw = String(value == null ? '' : value)
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
  if (raw == 'KEPALACABANG') return 'KEPALA_CABANG';
  return raw || 'BDO';
}

function roleOfRow_(row) {
  return normalizeRole_(row && row[4]);
}

let KEPALA_CABANG_ALIAS_CACHE_ = null;

function kepalaCabangAliasKeys_() {
  if (KEPALA_CABANG_ALIAS_CACHE_ !== null) return KEPALA_CABANG_ALIAS_CACHE_;
  const raw = PropertiesService.getScriptProperties()
    .getProperty('TEAM_KEPALA_CABANG_USERS');
  const fallback = 'lili,liliurianto,lili urianto';
  KEPALA_CABANG_ALIAS_CACHE_ = String(raw == null ? fallback : raw)
    .split(',')
    .map(v => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, ''))
    .filter(Boolean);
  return KEPALA_CABANG_ALIAS_CACHE_;
}

function identityKey_(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function isKepalaCabangRow_(row) {
  if (!row) return false;
  if (roleOfRow_(row) == 'KEPALA_CABANG') return true;
  const aliases = kepalaCabangAliasKeys_();
  if (!aliases.length) return false;
  const candidates = [identityKey_(row[0]), identityKey_(row[2])].filter(Boolean);
  return aliases.some(alias => candidates.some(c =>
    c == alias || (alias.length >= 8 && c.indexOf(alias) >= 0)
  ));
}

function effectiveRoleOfRow_(row) {
  if (!row) return 'BDO';
  const role = roleOfRow_(row);
  if (role == 'KEPALA_CABANG') return role;
  if (isKepalaCabangRow_(row)) return 'KEPALA_CABANG';
  return role;
}

// Kepala Cabang memakai menu manager yang sama dengan BM/DM, tetapi melihat
// seluruh tim (seperti owner) alih-alih hanya timnya sendiri.
function isKepalaCabang_(username) {
  const row = findUser_(username);
  return !!row && effectiveRoleOfRow_(row) == 'KEPALA_CABANG';
}

function isRootOrKepalaCabang_(username) {
  return isRootManager_(username) || isKepalaCabang_(username);
}

function canManageAccount_(account, targetRow) {
  if (!account || !targetRow) return false;
  if (isRootManager_(account[0])) return true;
  return teamKey_(teamOfRow_(account)) == teamKey_(teamOfRow_(targetRow));
}

function teamUserKeys_(team) {
  const wanted = teamKey_(team);
  const keys = {};
  users_().getDataRange().getValues().slice(1).forEach(r => {
    if (String(r[3]).toUpperCase() != 'Y') return;
    if (teamKey_(teamOfRow_(r)) != wanted) return;
    const key = String(r[0] || '').toLowerCase();
    if (key) keys[key] = true;
  });
  return keys;
}

function teamRecipients_(team) {
  const wanted = teamKey_(team);
  const names = [];
  users_().getDataRange().getValues().slice(1).forEach(r => {
    if (String(r[3]).toUpperCase() != 'Y') return;
    if (teamKey_(teamOfRow_(r)) != wanted) return;
    const name = String(r[0] || '');
    if (name) names.push(name);
  });
  return names;
}

// Postingan BM/DM/Kepala Cabang (dan owner) adalah pengumuman manajemen.
// Pengumuman Kepala Cabang/owner terlihat oleh semua tim, bukan hanya timnya.
function isManagementRole_(role) {
  return ['BM', 'DM', 'KEPALA_CABANG'].includes(normalizeRole_(role));
}

function feedAllowedKeys_(account) {
  if (!account) return {};
  const allTeams = isRootOrKepalaCabang_(account[0]);
  const allowed = allTeams ? {} : teamUserKeys_(teamOfRow_(account));
  users_().getDataRange().getValues().slice(1).forEach(r => {
    if (String(r[3]).toUpperCase() != 'Y') return;
    const isGlobalManager = isRootManager_(r[0]) ||
      effectiveRoleOfRow_(r) == 'KEPALA_CABANG';
    if (!allTeams && !isGlobalManager) return;
    const key = String(r[0] || '').toLowerCase();
    if (key) allowed[key] = true;
  });
  return allowed;
}

function isAnnouncementAuthor_(username, role) {
  return isManagementRole_(role);
}

function teamList_() {
  const seen = {};
  const list = [];
  users_().getDataRange().getValues().slice(1).forEach(r => {
    if (String(r[3]).toUpperCase() != 'Y') return;
    const label = teamOfRow_(r);
    const key = teamKey_(label);
    if (seen[key]) return;
    seen[key] = true;
    list.push(label);
  });
  return list.sort((a, b) => a.localeCompare(b));
}

function normalizeTeamName_(value, fallback) {
  const label = String(value == null ? '' : value).trim().replace(/\s+/g, ' ');
  if (!label) return teamLabel_(fallback);
  if (!/^[A-Za-z0-9][A-Za-z0-9 ._-]{1,39}$/.test(label)) return '';
  return label;
}

function callerContext_(t) {
  const username = user_(t);
  if (!username) return null;
  const account = findUser_(username);
  if (!account) return null;
  const root = isRootManager_(account[0]);
  const role = effectiveRoleOfRow_(account);
  const kepala = role == 'KEPALA_CABANG';
  return {
    username: String(account[0]),
    account: account,
    role: role,
    team: teamOfRow_(account),
    teamKey: teamKey_(teamOfRow_(account)),
    root: root,
    rootOrKepala: root || kepala
  };
}

function accountInTeam_(account, team) {
  return !!account && teamKey_(teamOfRow_(account)) == teamKey_(team);
}

function chatGroupTeam_(row, map) {
  const label = String(row && row[5] == null ? '' : row[5]).trim();
  if (label) return teamLabel_(label);
  const owner = String(row && row[2] || '').toLowerCase();
  return teamLabel_((map || teamMap_())[owner]);
}

function canChatWith_(account, peerRow) {
  if (!account || !peerRow) return false;
  if (isRootOrKepalaCabang_(account[0])) return true;
  return accountInTeam_(account, teamOfRow_(peerRow));
}

function postInTeam_(postId, allowedKeys) {
  return postData_().some(post =>
    post.id == String(postId) && allowedKeys[String(post.username).toLowerCase()]
  );
}

function data_() {
  const s = ss_().getSheetByName('Data');
  if (!s) throw new Error('Sheet Data belum ada. Jalankan fungsi setup dulu.');
  return s;
}

// Mengambil sheet; jika belum ada, dibuat otomatis lengkap dengan header.
// Jadi chat/feed tetap jalan walau setup() belum sempat dijalankan.
function sheetEnsure_(name, headers) {
  const b = ss_();
  let sh = b.getSheetByName(name);
  if (!sh) {
    sh = b.insertSheet(name);
    sh.appendRow(headers);
  }
  return sh;
}

function posts_() {
  return sheetEnsure_('Posts', ['id', 'username', 'nama', 'text', 'ts', 'imageUrl']);
}

const CHAT_FILE_MAX_BYTES = 8 * 1024 * 1024;
const CHAT_FILE_FOLDER = 'TPFX Chat Files';

function messages_() {
  const sh = sheetEnsure_('Messages', [
    'id', 'from', 'to', 'text', 'ts',
    'kind', 'fileId', 'fileName', 'mimeType', 'fileSize'
  ]);
  if (sh.getLastColumn() < 10) {
    sh.getRange(1, 6, 1, 5).setValues([
      ['kind', 'fileId', 'fileName', 'mimeType', 'fileSize']
    ]);
  }
  return sh;
}

function chatFileKind_(mime) {
  mime = String(mime || '').toLowerCase();
  if (mime.indexOf('image/') == 0) return 'image';
  if (mime.indexOf('audio/') == 0) return 'audio';
  if (mime.indexOf('video/') == 0) return 'video';
  return 'file';
}

function chatFileAllowed_(kind, mime) {
  mime = String(mime || '').toLowerCase().split(';')[0].trim();
  if (kind == 'image') {
    return /^image\/(?:jpeg|png|webp|gif)$/.test(mime);
  }
  if (kind == 'video') {
    return storyFileAllowed_('video', mime);
  }
  if (kind == 'audio') {
    return /^audio\/(?:webm|ogg|mp4|mpeg|mp3|wav|x-m4a|m4a)$/.test(mime);
  }
  return /^(?:application\/pdf|text\/plain|text\/csv|application\/msword|application\/vnd\.ms-excel|application\/vnd\.ms-powerpoint|application\/vnd\.openxmlformats-officedocument\.(?:wordprocessingml\.document|spreadsheetml\.sheet|presentationml\.presentation)|application\/zip|application\/x-zip-compressed|application\/vnd\.rar)$/.test(mime);
}

function chatAttachmentPreview_(attachment) {
  if (!attachment) return '';
  const kind = String(attachment.kind || 'file').toLowerCase();
  if (kind == 'image') return '📷 Foto';
  if (kind == 'audio') return '🎤 Pesan suara';
  return '📎 ' + String(attachment.name || 'Lampiran');
}

function chatAttachmentInput_(value) {
  if (!value || typeof value != 'object') return null;
  const id = String(value.id || '').trim();
  if (!/^[A-Za-z0-9_-]{10,}$/.test(id)) return null;
  const rawKind = String(value.kind || '').toLowerCase();
  const kind = ['image', 'audio', 'file'].indexOf(rawKind) >= 0 ? rawKind : 'file';
  const mime = String(value.mime || '').toLowerCase().split(';')[0].trim().slice(0, 120);
  const name = String(value.name || 'Lampiran')
    .replace(/[\r\n\t]+/g, ' ')
    .slice(0, 120) || 'Lampiran';
  const size = Math.max(0, Math.min(
    CHAT_FILE_MAX_BYTES,
    Number(value.size) || 0
  ));
  return { kind: kind, id: id, mime: mime, name: name, size: size };
}

function chatAttachmentFromRow_(row) {
  const id = String(row[6] || '').trim();
  if (!/^[A-Za-z0-9_-]{10,}$/.test(id)) return null;
  const rawKind = String(row[5] || '').toLowerCase();
  const kind = ['image', 'audio', 'file'].indexOf(rawKind) >= 0
    ? rawKind
    : 'file';
  const openUrl = 'https://drive.google.com/file/d/' + id + '/view';
  return {
    kind: kind,
    id: id,
    name: String(row[7] || 'Lampiran'),
    mime: String(row[8] || ''),
    size: Number(row[9]) || 0,
    url: kind == 'image'
      ? 'https://drive.google.com/thumbnail?id=' + id + '&sz=w1600'
      : 'https://drive.google.com/uc?export=download&id=' + id,
    openUrl: openUrl
  };
}

// Keep row numbers stable for active chat cursors while removing message contents.
function redactMessageRow_(sheet, rowNumber) {
  sheet.getRange(rowNumber, 2, 1, 9).clearContent();
}

function chatSummary_() {
  return sheetEnsure_('ChatSummary', [
    'key', 'type', 'target', 'text', 'ts', 'from', 'row'
  ]);
}

function chatThreadKey_(type, from, target) {
  if (type == 'personal') {
    return 'personal:' + [String(from).toLowerCase(), String(target).toLowerCase()]
      .sort().join('|');
  }
  return type + ':' + String(target);
}

function rebuildChatSummary_() {
  const messages = messages_();
  const lastRow = messages.getLastRow();
  const summary = chatSummary_();
  const latest = {};
  if (lastRow > 1) {
    messages.getRange(2, 1, lastRow - 1, 10).getValues().forEach((row, index) => {
      const from = String(row[1] || '');
      const to = String(row[2] || '');
      if (!String(row[0] || '').trim() || (!from && !to)) return;
      let type, target;
      if (to == 'global') {
        type = 'global';
        target = 'global';
      } else if (to.indexOf('group:') == 0) {
        type = 'group';
        target = to.slice(6);
      } else {
        type = 'personal';
        target = to;
      }
      const key = chatThreadKey_(type, from, target);
      const sheetRow = index + 2;
      if (!latest[key] || sheetRow > latest[key][6]) {
        const attachment = chatAttachmentFromRow_(row);
        const preview = String(row[3] || '') ||
          chatAttachmentPreview_(attachment);
        latest[key] = [
          key, type, target, preview, Number(row[4]) || 0,
          from, sheetRow
        ];
      }
    });
  }
  const oldLastRow = summary.getLastRow();
  if (oldLastRow > 1) summary.getRange(2, 1, oldLastRow - 1, 7).clearContent();
  const rows = Object.keys(latest).map(key => latest[key]);
  if (rows.length) summary.getRange(2, 1, rows.length, 7).setValues(rows);
}

function updateChatSummary_(type, target, from, text, ts, row) {
  const summary = chatSummary_();
  const key = chatThreadKey_(type, from, target);
  const lastRow = summary.getLastRow();
  const keys = lastRow > 1
    ? summary.getRange(2, 1, lastRow - 1, 1).getValues()
    : [];
  const index = keys.findIndex(value => String(value[0]) == key);
  const values = [key, type, target, text, ts, from, row];
  if (index < 0) summary.appendRow(values);
  else summary.getRange(index + 2, 1, 1, 7).setValues([values]);
}

function deleteChatSummary_(type, from, target) {
  const summary = chatSummary_();
  const key = chatThreadKey_(type, from, target);
  const rows = summary.getDataRange().getValues();
  for (let i = rows.length - 1; i >= 1; i--) {
    if (String(rows[i][0]) == key) summary.deleteRow(i + 1);
  }
}

function chatSummaryRows_() {
  return chatSummary_().getDataRange().getValues().slice(1);
}

function postLikes_() {
  return sheetEnsure_('PostLikes', ['postId', 'username', 'ts']);
}

function postPins_() {
  return sheetEnsure_('PostPins', ['postId', 'username', 'ts']);
}

function postComments_() {
  return sheetEnsure_('PostComments', ['id', 'postId', 'username', 'text', 'ts']);
}

function chatGroups_() {
  const sheet = sheetEnsure_(
    'ChatGroups', ['id', 'name', 'owner', 'members_json', 'ts', 'team']
  );
  if (sheet.getLastColumn() < 6 ||
      !String(sheet.getRange(1, 6).getValue()).trim()) {
    sheet.getRange(1, 6).setValue('team');
  }
  return sheet;
}


// ============================================================
// SESSION
// ============================================================

const DAYS = 30;

// Script Properties punya kuota total ~500 KB. Token login lama menumpuk
// karena tidak selalu logout, sehingga penyimpanan bisa penuh dan upload gagal
// saat sesi hendak diperpanjang. Simpan beberapa sesi terbaru per akun saja.
const SESSION_KEEP = 8;

function touchSession_(t, u) {
  if (!t || !u) return;
  const props = PropertiesService.getScriptProperties();
  const value = u + '|' + (Date.now() + DAYS * 864e5);
  try {
    props.setProperty('t_' + t, value);
    return;
  } catch (e) {
    // Penyimpanan properti penuh: bersihkan sesi lama lalu coba sekali lagi.
  }
  try {
    pruneSessions_();
    props.setProperty('t_' + t, value);
  } catch (e) {
    // Token saat ini tetap valid walau perpanjangan sesi gagal.
  }
}

function createSession_(u) {
  const props = PropertiesService.getScriptProperties();
  const t = Utilities.getUuid();
  const value = u + '|' + (Date.now() + DAYS * 864e5);
  try {
    props.setProperty('t_' + t, value);
  } catch (e) {
    pruneSessions_();
    try {
      props.setProperty('t_' + t, value);
    } catch (e2) {
      throw new Error(
        'Penyimpanan sesi penuh. Minta manager membuka database.html dan ' +
        'menekan "Rapikan database", lalu coba login lagi.'
      );
    }
  }
  return t;
}

function pruneSessions_() {
  const props = PropertiesService.getScriptProperties();
  const all = props.getProperties();
  const now = Date.now();
  const active = {};
  let removed = 0;

  Object.keys(all).forEach(key => {
    if (key.indexOf('t_') !== 0) return;
    const raw = String(all[key] || '');
    const cut = raw.lastIndexOf('|');
    const user = cut < 0 ? '' : raw.slice(0, cut);
    const exp = Number(raw.slice(cut + 1));
    if (!user || !exp || exp <= now) {
      props.deleteProperty(key);
      removed++;
      return;
    }
    (active[user] = active[user] || []).push({ key: key, exp: exp });
  });

  Object.keys(active).forEach(user => {
    const list = active[user].sort((a, b) => b.exp - a.exp);
    list.slice(SESSION_KEEP).forEach(item => {
      props.deleteProperty(item.key);
      removed++;
    });
  });

  let remaining = 0;
  Object.keys(active).forEach(user => {
    remaining += Math.min(active[user].length, SESSION_KEEP);
  });

  return { removed: removed, remaining: remaining };
}


// ============================================================
// DATABASE CALON NASABAH
// ============================================================

// TEMPEL seluruh record array lama (dari `const DATA=[...]` di database.html
// commit 388de7a) ke dalam array di bawah ini, tanpa mengubah isi record.
// Array harus berisi SELURUH daftar calon nasabah, semua kategori/kelompok.
// Format: [{ n: 'Nama kelompok', r: [ [nomor, pekerjaan, telepon], ... ] }, ...]
// Jangan menaruh isi array ini di file dokumentasi atau commit Git baru.

const DATABASE_DATA = [
  /* tempel seluruh record array lama di sini */
];


// ============================================================
// SETUP
// ============================================================

// Jalankan sekali jika sheet Users, Data, Posts & Messages belum ada.
//
// Aman dijalankan ulang.
// Akun manager akan dibuat jika belum ada.
// Jika akun sudah ada, nama profil TIDAK ditimpa.
// Password akun yang sudah ada juga TIDAK diubah.

function setup() {

  const b = ss_();
  const properties = PropertiesService.getScriptProperties();

  if (!b.getSheetByName('Users')) {
    b.insertSheet('Users').appendRow(USER_HEADERS);
  }

  if (!b.getSheetByName('Data')) {
    b.insertSheet('Data')
      .appendRow(['username', 'seq', 'json']);
  }

  if (!b.getSheetByName('Posts')) {
    b.insertSheet('Posts').appendRow([
      'id', 'username', 'nama', 'text', 'ts', 'imageUrl'
    ]);
  }

  const postsSheet = b.getSheetByName('Posts');
  if (postsSheet.getLastColumn() < 6) postsSheet.getRange(1, 6).setValue('imageUrl');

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
      'id', 'from', 'to', 'text', 'ts',
      'kind', 'fileId', 'fileName', 'mimeType', 'fileSize'
    ]);
  }
  const messagesSheet = b.getSheetByName('Messages');
  if (messagesSheet.getLastColumn() < 10) {
    messagesSheet.getRange(1, 6, 1, 5).setValues([
      ['kind', 'fileId', 'fileName', 'mimeType', 'fileSize']
    ]);
  }

  if (!b.getSheetByName('ChatGroups')) {
    b.insertSheet('ChatGroups').appendRow([
      'id', 'name', 'owner', 'members_json', 'ts', 'team'
    ]);
  }

  stories_();
  signals_();

  chatSummary_();
  pushSubs_();
  if (properties.getProperty('CHAT_SUMMARY_VERSION') != '1') {
    rebuildChatSummary_();
    properties.setProperty('CHAT_SUMMARY_VERSION', '1');
  }

  const usersSheet = b.getSheetByName('Users');
  if (!String(usersSheet.getRange(1, 6).getValue() || '').trim()) {
    usersSheet.getRange(1, 6).setValue('photoUrl');
  }
  if (!String(usersSheet.getRange(1, 7).getValue() || '').trim()) {
    usersSheet.getRange(1, 7).setValue('team');
  }
  if (usersSheet.getLastColumn() < 9) {
    usersSheet.getRange(1, 8, 1, 2).setValues([['bio', 'wa']]);
  }

  // Existing manager passwords are preserved. For a missing manager account,
  // configure its one-time initial password in Script Properties.
  ensureManager_(
    'kevin',
    managerInitialPassword_('INITIAL_BM_PASSWORD', 'kevin'),
    'Kevin Ricardo',
    'BM'
  );
  ensureManager_(
    'roby',
    managerInitialPassword_('INITIAL_DM_PASSWORD', 'roby'),
    'Roby',
    'DM'
  );
}

function managerInitialPassword_(propertyName, username) {
  if (findUser_(username)) return '';
  const password = PropertiesService.getScriptProperties().getProperty(propertyName);
  if (!password || password.length < 12) {
    throw new Error(
      'Set Script Property ' + propertyName +
      ' to a temporary password of at least 12 characters before setup().'
    );
  }
  return password;
}


// ============================================================
// ENSURE MANAGER
// ============================================================

// Membuat / memperbaiki akun manager.
// Nama yang sudah diedit melalui Edit Profile TIDAK ditimpa.
// Password akun yang sudah ada TIDAK diubah.

function ensureManager_(username, password, nama, role) {

  const r = findUser_(username);

  if (!r) {
    ensureUser_(username, password, nama, role);
    return;
  }

  const sh = users_();

  // Pertahankan nama yang telah diubah oleh pemilik akun.
  // Setup hanya memastikan akun aktif dan role tetap benar.
  sh.getRange(r.idx, 4).setValue('Y');
  sh.getRange(r.idx, 5).setValue(normalizeRole_(role));
}


// ============================================================
// API
// ============================================================

const API_VERSION = '2026-12-17-status-sakit-izin-bdo';

function doGet() {
  return out_({
    ok: true,
    app: 'TPFX Sales API',
    version: API_VERSION,
    endpoints: Object.keys(api_())
  });
}


function out_(o) {
  return ContentService
    .createTextOutput(JSON.stringify(o))
    .setMimeType(ContentService.MimeType.JSON);
}


function api_() {
  return {
    login: login,
    logout: logout,
    ubahPassword: ubahPassword,
    loadState: loadState,
    saveState: saveState,
    dashboardDM: dashboardDM,
    teamActivityMonitor: teamActivityMonitor,
    uploadImg: uploadImg,
    uploadChatFile: uploadChatFile,
    listUsers: listUsers,
    createUser: createUser,
    resetBDOPassword: resetBDOPassword,
    updateBDOTarget: updateBDOTarget,
    setBdoStatus: setBdoStatus,
    clearBdoStatus: clearBdoStatus,
    shareLocation: shareLocation,
    clearLocation: clearLocation,
    teamLocations: teamLocations,
    updateProfile: updateProfile,
    updateProfilePhoto: updateProfilePhoto,
    deleteUser: deleteUser,
    databaseData: databaseData,
    importContacts: importContacts,
    importPhoneContacts: importPhoneContacts,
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
    sendGlobalChat: sendGlobalChat,
    chatSearch: chatSearch,
    pushConfig: pushConfig,
    subscribePush: subscribePush,
    unsubscribePush: unsubscribePush,
    testPush: testPush,
    updateContactDetails: updateContactDetails,
    addStory: addStory,
    listStories: listStories,
    deleteStory: deleteStory,
    viewStory: viewStory,
    sendSignal: sendSignal,
    pullSignals: pullSignals,
    callConfig: callConfig
  };
}


function doPost(e) {

  try {

    if (!e || !e.postData || !e.postData.contents) {
      throw new Error('Request kosong');
    }

    const req = JSON.parse(e.postData.contents);
    const f = api_()[req.fn];

    if (!f) {
      throw new Error('Fungsi tidak dikenal: ' + req.fn + ' (deployment belum versi terbaru?)');
    }

    let result = f.apply(null, req.args || []);

    // Jaminan: frontend selalu menerima properti `result`
    // (undefined akan hilang saat JSON.stringify).
    if (result === undefined) result = { ok: 1 };

    return out_({ result: result });

  } catch (err) {

    return out_({ error: String(err.message || err) });

  }
}


// ============================================================
// PASSWORD / HASH
// ============================================================

function hash_(u, p) {
  return 'h:' +
    Utilities.base64Encode(
      Utilities.computeDigest(
        Utilities.DigestAlgorithm.SHA_256,
        String(u).toLowerCase() + ':' + p + ':tpfx'
      )
    );
}


// ============================================================
// USER
// ============================================================

function findUser_(u) {

  const v = users_().getDataRange().getValues();

  for (let i = 1; i < v.length; i++) {

    if (
      String(v[i][0]).toLowerCase() == String(u).toLowerCase() &&
      String(v[i][3]).toUpperCase() == 'Y'
    ) {
      v[i].idx = i + 1;
      return v[i];
    }

  }

  return null;
}


function passOk_(r, pw) {

  if (!r) return false;

  const st = String(r[1]);

  return st.indexOf('h:') == 0
    ? st === hash_(r[0], pw)
    : st === String(pw);
}


function user_(t) {

  if (!t) return null;

  const p = PropertiesService.getScriptProperties();
  const r = p.getProperty('t_' + t);

  if (!r) return null;

  const parts = r.split('|');
  const u = parts[0];
  const exp = Number(parts[1]);

  if (!u || !exp || Date.now() > exp) {
    p.deleteProperty('t_' + t);
    return null;
  }

  return u;
}


function role_(t) {

  const u = user_(t);

  if (!u) return null;

  const r = findUser_(u);

  return r ? effectiveRoleOfRow_(r) : null;
}


function ensureUser_(username, password, nama, role, team) {

  const existing = findUser_(username);

  if (existing) return false;

  users_().appendRow([
    String(username).trim(),
    hash_(username, password),
    String(nama).trim(),
    'Y',
    normalizeRole_(role),
    '',
    teamLabel_(team)
  ]);

  return true;
}


// ============================================================
// LOGIN
// ============================================================

function login(u, pw) {

  const r = findUser_(u);

  if (!r || !passOk_(r, pw)) {
    return { err: 1 };
  }

  // Kalau password lama masih plaintext, otomatis diubah menjadi hash.
  if (String(r[1]).indexOf('h:') != 0) {
    users_().getRange(r.idx, 2).setValue(hash_(r[0], pw));
  }

  const t = createSession_(r[0]);

  return { token: t };
}


// ============================================================
// LOGOUT
// ============================================================

function logout(t) {

  if (t) {
    PropertiesService.getScriptProperties().deleteProperty('t_' + t);
  }

  return { ok: 1 };
}


// ============================================================
// UBAH PASSWORD
// ============================================================

function ubahPassword(t, lama, baru) {

  const u = user_(t);

  if (!u) return { err: 'Sesi habis, login ulang' };

  const r = findUser_(u);

  if (!r) return { err: 'Akun tidak ditemukan' };

  if (!passOk_(r, lama)) return { err: 'Password lama salah' };

  if (String(baru).length < 6) {
    return { err: 'Password baru minimal 6 karakter' };
  }

  users_().getRange(r.idx, 2).setValue(hash_(r[0], baru));

  return { ok: 1 };
}


// ============================================================
// LOAD STATE
// ============================================================

function loadState(t) {

  const u = user_(t);

  if (!u) return { err: 'AUTH' };

  // Perpanjang session otomatis setiap kali user aktif membuka data.
  touchSession_(t, u);

  const rows = data_()
    .getDataRange()
    .getValues()
    .slice(1)
    .filter(r => String(r[0]) == String(u))
    .sort((a, b) => Number(a[1]) - Number(b[1]));

  let d = '';

  try {

    d = rows.map(r => String(r[2] || '')).join('');

    const state = d ? JSON.parse(d) : null;

    const me = findUser_(u);

    if (!me) return { err: 'AUTH' };

    const targetOverride = PropertiesService.getScriptProperties()
      .getProperty(activityTargetKey_(u));

    const meRole = effectiveRoleOfRow_(me);

    return {
      state: state,
      name: me[2],
      user: u,
      role: meRole,
      team: teamOfRow_(me),
      root: isRootManager_(u),
      teams: isRootOrKepalaCabang_(u) ? teamList_() : [],
      target: targetOverride === null
        ? (state && state.target || 10)
        : Number(targetOverride),
      leave: isManagementRole_(meRole) ? null : bdoStatusFor_(me[0]),
      photoUrl: String(me[5] || ''),
      bio: String(me[7] || ''),
      wa: String(me[8] || '')
    };

  } catch (e) {

    // Jangan hapus data jika JSON rusak.
    return {
      err: 'Data akun tidak valid. Data belum dihapus. Hubungi admin untuk pemulihan data.'
    };

  }
}


// ============================================================
// SAVE STATE
// ============================================================

function saveState(t, json) {

  const u = user_(t);

  if (!u) return { err: 'AUTH' };

  // ==========================================================
  // VALIDASI JSON
  // ==========================================================
  // Sangat penting: jangan menyentuh database sebelum JSON valid.

  let parsed;

  try {
    parsed = JSON.parse(String(json || ''));
  } catch (e) {
    return { err: 'JSON data tidak valid. Data lama dipertahankan.' };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { err: 'Format data tidak valid. Data lama dipertahankan.' };
  }

  // Kepala Cabang hanya mengawasi; tidak boleh mencatat/mengunggah aktivitas.
  const account = findUser_(u);
  if (account && effectiveRoleOfRow_(account) == 'KEPALA_CABANG') {
    const current = loadState(t);
    parsed.acts = current && current.state && Array.isArray(current.state.acts)
      ? current.state.acts
      : [];
  }

  // ==========================================================
  // PERPANJANG SESSION
  // ==========================================================

  touchSession_(t, u);

  // ==========================================================
  // LOCK
  // ==========================================================

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);

  try {

    try {

      writeStateRows_(u, parsed);

    } catch (e) {

      // Data baru sudah tertulis; yang gagal hanya menghapus baris lama.
      // Jangan tulis ulang supaya tidak menambah salinan.
      if (e && e.saved) {
        try { recoverStorage_(); } catch (e2) {}
        return { ok: 1 };
      }

      if (!isQuotaError_(e)) throw storageError_(e);

      // Penyimpanan penuh: rapikan dulu, lalu ulangi sekali.
      try { recoverStorage_(); } catch (e2) {}

      try {
        writeStateRows_(u, parsed);
      } catch (e3) {
        throw storageError_(e3);
      }

    }

  } finally {

    lock.releaseLock();

  }

  return { ok: 1 };
}

function writeStateRows_(u, parsed) {

  let saved = false;

  try {

    const s = data_();
    const v = s.getDataRange().getValues();

    // Simpan nomor baris data lama.
    const oldRows = [];

    for (let i = 1; i < v.length; i++) {
      if (String(v[i][0]) == String(u)) {
        oldRows.push(i + 1);
      }
    }

    // ========================================================
    // TULIS DATA BARU TERLEBIH DAHULU
    // ========================================================
    // Maksimum 40.000 karakter per cell agar aman terhadap
    // batas cell Google Sheets.

    const rows = [];
    // Pertahankan target yang ditetapkan manager (BM/DM).
    const targetOverride = PropertiesService.getScriptProperties()
      .getProperty(activityTargetKey_(u));

    if (targetOverride !== null) parsed.target = Number(targetOverride);

    const raw = JSON.stringify(parsed);

    for (let i = 0, n = 0; i < raw.length; i += 40000) {
      rows.push([u, n++, raw.slice(i, i + 40000)]);
    }

    if (!rows.length) {
      rows.push([u, 0, '{}']);
    }

    const startRow = s.getLastRow() + 1;

    s.getRange(startRow, 1, rows.length, 3).setValues(rows);

    saved = true;

    // ========================================================
    // BARU SETELAH DATA BARU BERHASIL DITULIS,
    // DATA LAMA DIHAPUS
    // ========================================================

    for (let i = oldRows.length - 1; i >= 0; i--) {
      s.deleteRow(oldRows[i]);
    }

  } catch (e) {

    if (saved && e && typeof e === 'object') e.saved = true;

    throw e;

  }
}


// ============================================================
// STATUS SAKIT / IZIN BDO
// ============================================================
// Ditandai oleh BM/DM/Kepala Cabang. Disimpan satu baris per BDO di
// sheet BdoStatus; status aktif jika tanggal berada pada rentang
// start..end. Status tidak menambah aktivitas apa pun.

const BDO_STATUS_HEADERS = [
  'username', 'type', 'note', 'start', 'end', 'by', 'byName', 'ts'
];
const BDO_STATUS_TYPES = ['sakit', 'izin'];

function bdoStatusSheet_() {
  return sheetEnsure_('BdoStatus', BDO_STATUS_HEADERS);
}

function bdoDateKey_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  }
  const s = String(value || '').trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y ||
      dt.getUTCMonth() !== mo - 1 ||
      dt.getUTCDate() !== d) return '';
  return s;
}

function bdoStatusType_(value) {
  const s = String(value || '').trim().toLowerCase();
  return BDO_STATUS_TYPES.indexOf(s) >= 0 ? s : '';
}

function bdoStatusFromRow_(row) {
  if (!row) return null;
  const type = bdoStatusType_(row[1]);
  const start = bdoDateKey_(row[3]);
  const end = bdoDateKey_(row[4]) || start;
  if (!type || !start || !end || end < start) return null;
  return {
    type: type,
    note: String(row[2] || '').trim().slice(0, 160),
    start: start,
    end: end,
    by: String(row[5] || ''),
    byName: String(row[6] || ''),
    ts: Number(row[7]) || 0
  };
}

function bdoStatusMap_() {
  const map = {};
  const sheet = ss_().getSheetByName('BdoStatus');
  if (!sheet) return map;
  const rows = sheet.getDataRange().getValues().slice(1);
  rows.forEach(r => {
    const key = String(r[0] || '').trim().toLowerCase();
    if (!key) return;
    const status = bdoStatusFromRow_(r);
    if (status) map[key] = status;
  });
  return map;
}

function bdoStatusFor_(username) {
  const key = String(username || '').trim().toLowerCase();
  if (!key) return null;
  return bdoStatusMap_()[key] || null;
}

function bdoStatusCanManage_(ctx) {
  return !!ctx && (
    ctx.rootOrKepala ||
    ctx.role == 'BM' ||
    ctx.role == 'DM'
  );
}

function bdoStatusTarget_(ctx, username) {
  const target = findUser_(username);
  if (!target) return { err: 'Akun BDO tidak ditemukan atau tidak aktif' };
  const role = effectiveRoleOfRow_(target);
  if (role != 'BDO' && role != 'SALES') {
    return { err: 'Akun BDO tidak ditemukan atau tidak aktif' };
  }
  if (!ctx.rootOrKepala && !accountInTeam_(ctx.account, target)) {
    return { err: 'Akun ini bukan anggota tim Anda' };
  }
  return { target: target };
}

function setBdoStatus(t, username, type, note, startDate, endDate) {
  const ctx = callerContext_(t);
  if (!ctx) return { err: 'AUTH' };
  if (!bdoStatusCanManage_(ctx)) {
    return { err: 'Hanya BM/DM/Kepala Cabang yang dapat menandai status BDO' };
  }

  username = String(username || '').trim();
  if (!username) return { err: 'Username BDO tidak valid' };

  type = bdoStatusType_(type);
  if (!type) return { err: 'Status harus sakit atau izin' };

  const today = Utilities.formatDate(
    new Date(),
    Session.getScriptTimeZone(),
    'yyyy-MM-dd'
  );
  const start = startDate ? bdoDateKey_(startDate) : today;
  if (!start) return { err: 'Tanggal mulai tidak valid' };
  const end = endDate ? bdoDateKey_(endDate) : start;
  if (!end) return { err: 'Tanggal selesai tidak valid' };
  if (end < start) {
    return { err: 'Tanggal selesai tidak boleh sebelum tanggal mulai' };
  }

  note = String(note || '').trim().replace(/\s+/g, ' ').slice(0, 160);

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const found = bdoStatusTarget_(ctx, username);
    if (found.err) return { err: found.err };
    const target = found.target;

    const row = [
      String(target[0]),
      type,
      note,
      start,
      end,
      ctx.username,
      String(ctx.account[2] || ctx.username),
      Date.now()
    ];
    const sheet = bdoStatusSheet_();
    const values = sheet.getDataRange().getValues();
    const key = String(target[0]).toLowerCase();
    let updated = false;
    for (let i = values.length - 1; i >= 1; i--) {
      if (String(values[i][0] || '').trim().toLowerCase() != key) continue;
      if (!updated) {
        sheet.getRange(i + 1, 1, 1, BDO_STATUS_HEADERS.length).setValues([row]);
        updated = true;
      } else {
        sheet.deleteRow(i + 1);
      }
    }
    if (!updated) sheet.appendRow(row);

    return { ok: 1, status: bdoStatusFromRow_(row) };
  } finally {
    lock.releaseLock();
  }
}

function clearBdoStatus(t, username) {
  const ctx = callerContext_(t);
  if (!ctx) return { err: 'AUTH' };
  if (!bdoStatusCanManage_(ctx)) {
    return { err: 'Hanya BM/DM/Kepala Cabang yang dapat mengubah status BDO' };
  }

  username = String(username || '').trim();
  if (!username) return { err: 'Username BDO tidak valid' };

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const found = bdoStatusTarget_(ctx, username);
    if (found.err) return { err: found.err };
    const target = found.target;

    const sheet = ss_().getSheetByName('BdoStatus');
    if (!sheet) return { ok: 1 };
    const values = sheet.getDataRange().getValues();
    const key = String(target[0]).toLowerCase();
    for (let i = values.length - 1; i >= 1; i--) {
      if (String(values[i][0] || '').trim().toLowerCase() == key) {
        sheet.deleteRow(i + 1);
      }
    }
    return { ok: 1 };
  } finally {
    lock.releaseLock();
  }
}


// ============================================================
// DASHBOARD BM / DM
// ============================================================

function dashboardDM(t) {

  const u = user_(t);

  if (!u) return { err: 1 };

  const callerRole = role_(t);
  const rootOrKepala = isRootOrKepalaCabang_(u);

  if (callerRole != 'DM' && callerRole != 'BM' && !rootOrKepala) {
    return { err: 1 };
  }

  const callerRow = findUser_(u);

  if (!callerRow) return { err: 1 };

  const team = teamOfRow_(callerRow);

  const ch = {};

  data_()
    .getDataRange()
    .getValues()
    .slice(1)
    .forEach(r => {
      (ch[r[0]] = ch[r[0]] || []).push(r);
    });

  // BM dan DM menggunakan dashboard yang sama.
  // Yang ditampilkan adalah akun aktif BDO/Sales.

  const statusMap = bdoStatusMap_();

  const rows = users_()
    .getDataRange()
    .getValues()
    .slice(1)
    .filter(r =>
      String(r[3]).toUpperCase() == 'Y' &&
      !isRootManager_(r[0]) &&
      !isManagementRole_(effectiveRoleOfRow_(r)) &&
      (rootOrKepala || accountInTeam_(r, team))
    )
    .map(r => {

      const j = (ch[r[0]] || [])
        .sort((a, b) => a[1] - b[1])
        .map(x => x[2])
        .join('');

      let s = {};

      try {
        s = j ? JSON.parse(j) : {};
      } catch (e) {
        s = {};
      }

      const targetOverride = PropertiesService.getScriptProperties()
        .getProperty(activityTargetKey_(r[0]));

      return {
        user: r[0],
        nama: r[2],
        role: effectiveRoleOfRow_(r),
        team: teamOfRow_(r),
        leave: statusMap[String(r[0] || '').trim().toLowerCase()] || null,
        state: {
          target: targetOverride === null ? (s.target || 10) : Number(targetOverride),
          leads: s.leads || [],
          acts: s.acts || []
        }
      };

    });

  return { rows: rows };
}


// ============================================================
// PANTAU AKTIVITAS TIM (SEMUA BDO)
// ============================================================
// Semua akun aktif dapat melihat BDO/Sales satu tim (server tetap
// membatasi lintas tim; owner/Kepala Cabang melihat semua tim).
// Hanya nama, tim, timestamp aktivitas, dan data paling awal yang
// dikirim, tanpa detail lead, nomor HP, atau isi aktivitas.

function teamActivityMonitor(t) {

  const ctx = callerContext_(t);

  if (!ctx) return { err: 'AUTH' };

  const allTeams = ctx.rootOrKepala;

  const ch = {};

  data_()
    .getDataRange()
    .getValues()
    .slice(1)
    .forEach(r => {
      const key = String(r[0] || '').trim().toLowerCase();
      if (!key) return;
      (ch[key] = ch[key] || []).push(r);
    });

  const statusMap = bdoStatusMap_();

  const rows = users_()
    .getDataRange()
    .getValues()
    .slice(1)
    .filter(r =>
      String(r[3]).toUpperCase() == 'Y' &&
      !isRootManager_(r[0]) &&
      !isManagementRole_(effectiveRoleOfRow_(r)) &&
      (allTeams || accountInTeam_(r, ctx.team))
    )
    .map(r => {

      const key = String(r[0] || '').trim().toLowerCase();

      const json = (ch[key] || [])
        .sort((a, b) => Number(a[1]) - Number(b[1]))
        .map(x => String(x[2] || ''))
        .join('');

      let state = {};

      try {
        state = json ? JSON.parse(json) : {};
      } catch (e) {
        state = {};
      }

      const acts = Array.isArray(state.acts) ? state.acts : [];
      const leads = Array.isArray(state.leads) ? state.leads : [];

      const timestamps = [];
      let oldest = null;

      acts.forEach(a => {
        const ts = Number(a && a.ts);
        if (!Number.isFinite(ts) || ts <= 0) return;
        timestamps.push(ts);
        if (oldest === null || ts < oldest) oldest = ts;
      });

      leads.forEach(l => {
        const c = Number(l && l.c);
        if (Number.isFinite(c) && c > 0 && (oldest === null || c < oldest)) {
          oldest = c;
        }
      });

      return {
        user: String(r[0] || ''),
        nama: String(r[2] || r[0] || ''),
        role: effectiveRoleOfRow_(r),
        team: teamOfRow_(r),
        leave: statusMap[key] || null,
        acts: timestamps,
        oldest: oldest
      };

    })
    .sort((a, b) => String(a.nama || '').localeCompare(String(b.nama || ''), 'id'));

  return {
    rows: rows,
    ts: Date.now()
  };
}


// ============================================================
// LOKASI KERJA BDO
// ============================================================
// Satu baris per akun: posisi terakhir yang dibagikan sendiri oleh BDO.
// BM/DM hanya dapat membaca posisi anggota timnya.

const LOCATION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const LOCATION_FRESH_MS = 15 * 60 * 1000;

function locations_() {
  return sheetEnsure_('Locations', [
    'username', 'nama', 'lat', 'lng', 'accuracy', 'address', 'ts', 'sharing'
  ]);
}

function locationNumber_(value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return n;
}

function shareLocation(t, lat, lng, accuracy, address) {
  const ctx = callerContext_(t);
  if (!ctx) return { err: 'AUTH' };

  const la = locationNumber_(lat, -90, 90);
  const lo = locationNumber_(lng, -180, 180);
  if (la === null || lo === null) return { err: 'Koordinat lokasi tidak valid' };

  const acc = locationNumber_(accuracy, 0, 100000);
  const row = [
    ctx.username,
    String(ctx.account[2] || ctx.username),
    la,
    lo,
    acc === null ? '' : Math.round(acc),
    String(address || '').trim().slice(0, 180),
    Date.now(),
    'Y'
  ];

  const sheet = locations_();
  const values = sheet.getDataRange().getValues();
  const key = String(ctx.username).toLowerCase();

  for (let i = values.length - 1; i >= 1; i--) {
    if (String(values[i][0] || '').toLowerCase() != key) continue;
    sheet.getRange(i + 1, 1, 1, 8).setValues([row]);
    return { ok: 1, ts: row[6] };
  }

  sheet.appendRow(row);
  return { ok: 1, ts: row[6] };
}

function clearLocation(t) {
  const ctx = callerContext_(t);
  if (!ctx) return { err: 'AUTH' };

  const sheet = locations_();
  const values = sheet.getDataRange().getValues();
  const key = String(ctx.username).toLowerCase();

  for (let i = values.length - 1; i >= 1; i--) {
    if (String(values[i][0] || '').toLowerCase() != key) continue;
    sheet.getRange(i + 1, 8).setValue('N');
    return { ok: 1, ts: values[i][6] };
  }

  return { ok: 1 };
}

function myLocationStatus(t) {
  const ctx = callerContext_(t);
  if (!ctx) return { err: 'AUTH' };
  
  const sheet = locations_();
  const values = sheet.getDataRange().getValues();
  const key = String(ctx.username).toLowerCase();
  
  for (let i = values.length - 1; i >= 1; i--) {
    if (String(values[i][0] || '').toLowerCase() != key) continue;
    const ts = Number(values[i][6]) || 0;
    const sharing = String(values[i][7] || '').toUpperCase();
    return {
      ok: 1,
      hasLocation: true,
      sharing: sharing == 'Y',
      ts: ts,
      lat: Number(values[i][2]),
      lng: Number(values[i][3])
    };
  }
  
  return { ok: 1, hasLocation: false, sharing: false, ts: 0 };
}

function teamLocations(t) {
  const ctx = callerContext_(t);
  if (!ctx) return { err: 'AUTH' };
  if (ctx.role != 'BM' && ctx.role != 'DM' && !ctx.rootOrKepala) {
    return { err: 'Hanya BM/DM/Kepala Cabang yang dapat melacak lokasi tim' };
  }

  const now = Date.now();
  const stored = {};
  locations_().getDataRange().getValues().slice(1).forEach(r => {
    const key = String(r[0] || '').toLowerCase();
    const ts = Number(r[6]) || 0;
    const sharing = String(r[7] || '').toUpperCase();
    if (!key || ts < now - LOCATION_MAX_AGE_MS) return;
    stored[key] = {
      lat: Number(r[2]),
      lng: Number(r[3]),
      accuracy: Number(r[4]) || 0,
      address: String(r[5] || ''),
      ts: ts,
      sharing: sharing == 'Y'
    };
  });

  const rows = users_()
    .getDataRange()
    .getValues()
    .slice(1)
    .filter(r =>
      String(r[3]).toUpperCase() == 'Y' &&
      !isRootManager_(r[0]) &&
      !isManagementRole_(effectiveRoleOfRow_(r)) &&
      (ctx.rootOrKepala || accountInTeam_(r, ctx.team))
    )
    .map(r => {
      const loc = stored[String(r[0] || '').toLowerCase()] || null;
      return {
        user: r[0],
        nama: String(r[2] || r[0]),
        team: teamOfRow_(r),
        photoUrl: String(r[5] || ''),
        lat: loc ? loc.lat : null,
        lng: loc ? loc.lng : null,
        accuracy: loc ? loc.accuracy : 0,
        address: loc ? loc.address : '',
        ts: loc ? loc.ts : 0,
        fresh: !!loc && now - loc.ts <= LOCATION_FRESH_MS,
        sharing: !!loc && loc.sharing
      };
    });

  return { rows: rows, ts: now };
}


// ============================================================
// LIST USERS
// ============================================================

function listUsers(t) {

  const ctx = callerContext_(t);

  if (!ctx || (ctx.role != 'BM' && ctx.role != 'DM' && !ctx.rootOrKepala)) {
    return { err: 1 };
  }

  const rows = users_()
    .getDataRange()
    .getValues()
    .slice(1)
    .filter(x =>
      String(x[3]).toUpperCase() == 'Y' &&
      (ctx.rootOrKepala || accountInTeam_(x, ctx.team))
    )
    .map(x => ({
      username: String(x[0]),
      nama: String(x[2]),
      role: effectiveRoleOfRow_(x),
      photoUrl: String(x[5] || ''),
      team: teamOfRow_(x)
    }));

  return { rows: rows };
}


// ============================================================
// CREATE USER
// ============================================================

function createUser(t, username, password, nama, role, team) {

  const ctx = callerContext_(t);

  if (!ctx || (ctx.role != 'BM' && ctx.role != 'DM' && !ctx.rootOrKepala)) {
    return { err: 'Akses ditolak' };
  }

  username = String(username || '').trim();
  password = String(password || '');
  nama = String(nama || '').trim();
  role = normalizeRole_(role || 'BDO');

  if (!username || !nama || !password) {
    return { err: 'Data akun belum lengkap' };
  }

  if (!/^[a-zA-Z0-9._-]{3,30}$/.test(username)) {
    return { err: 'Username 3-30 karakter: huruf, angka, titik, _ atau -' };
  }

  if (password.length < 6) {
    return { err: 'Password minimal 6 karakter' };
  }

  if (!['BM', 'DM', 'BDO', 'SALES', 'KEPALA_CABANG'].includes(role)) {
    return { err: 'Role tidak valid' };
  }

  const teamName = ctx.rootOrKepala
    ? normalizeTeamName_(team, ctx.team)
    : ctx.team;

  if (!teamName) {
    return { err: 'Nama tim 2-40 karakter: huruf, angka, spasi, titik, _ atau -' };
  }

  // Manager tim hanya boleh membuat akun di timnya sendiri, termasuk BM/DM.
  if (!ctx.rootOrKepala && teamKey_(teamName) != ctx.teamKey) {
    return { err: 'Anda hanya dapat membuat akun untuk tim sendiri' };
  }

  if (findUser_(username)) {
    return { err: 'Username sudah digunakan' };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);

  try {

    if (findUser_(username)) {
      return { err: 'Username sudah digunakan' };
    }

    users_().appendRow([
      username,
      hash_(username, password),
      nama,
      'Y',
      role,
      '',
      teamName
    ]);

  } finally {

    lock.releaseLock();

  }

  return { ok: 1, team: teamName };
}


// ============================================================
// RESET PASSWORD & TARGET AKTIVITAS BDO (BM / DM)
// ============================================================

// Target aktivitas disimpan sebagai override di Script Properties
// agar tidak tertimpa state lama saat aplikasi BDO sinkron otomatis.

function activityTargetKey_(username) {
  return 'activity_target_' + String(username).toLowerCase();
}


// Hanya untuk akun role BDO. Semua sesi aktif target dicabut.
// Sampaikan password sementara kepada BDO secara pribadi.

function resetBDOPassword(t, username, newPassword) {

  const caller = user_(t);

  if (!caller) return { err: 'AUTH' };

  const callerRole = role_(t);
  const rootOrKepala = isRootOrKepalaCabang_(caller);

  if (callerRole != 'BM' && callerRole != 'DM' && !rootOrKepala) {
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

    if (!target || effectiveRoleOfRow_(target) != 'BDO') {
      return { err: 'Akun BDO tidak ditemukan atau tidak aktif' };
    }

    if (!rootOrKepala && !canManageAccount_(findUser_(caller), target)) {
      return { err: 'Akun ini bukan anggota tim Anda' };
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
  const rootOrKepala = isRootOrKepalaCabang_(caller);

  if (callerRole != 'BM' && callerRole != 'DM' && !rootOrKepala) {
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

    if (!account || effectiveRoleOfRow_(account) != 'BDO') {
      return { err: 'Akun BDO tidak ditemukan atau tidak aktif' };
    }

    if (!rootOrKepala && !canManageAccount_(findUser_(caller), account)) {
      return { err: 'Akun ini bukan anggota tim Anda' };
    }

    PropertiesService.getScriptProperties()
      .setProperty(activityTargetKey_(account[0]), String(target));

  } finally {

    lock.releaseLock();

  }

  return { ok: 1, target: target };
}


// ============================================================
// UPDATE PROFILE
// ============================================================

// BM / DM dapat mengubah nama profil akunnya sendiri.
// Username tidak diubah.

function updateProfile(t, nama) {

  const username = user_(t);

  if (!username) return { err: 'AUTH' };

  const callerRole = role_(t);

  if (callerRole != 'BM' && callerRole != 'DM' && !isRootOrKepalaCabang_(username)) {
    return { err: 'Akses ditolak' };
  }

  nama = String(nama || '').trim();

  if (!nama) return { err: 'Nama tidak boleh kosong' };

  if (nama.length > 100) return { err: 'Nama maksimal 100 karakter' };

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);

  try {

    const akun = findUser_(username);

    if (!akun) return { err: 'AUTH' };

    users_().getRange(akun.idx, 3).setValue(nama);

  } finally {

    lock.releaseLock();

  }

  return { ok: 1, nama: nama };
}

function validImageUrl_(url) {
  const value = String(url || '');
  return /^https:\/\/drive\.google\.com\/(?:thumbnail\?id=[A-Za-z0-9_-]+&sz=w\d{1,4}|uc\?export=view&id=[A-Za-z0-9_-]+)$/i
    .test(value);
}

function updateProfilePhoto(t, photoUrl) {
  const username = user_(t);
  const account = username && findUser_(username);
  if (!account) return { err: 'AUTH' };

  photoUrl = String(photoUrl || '').trim();
  if (!validImageUrl_(photoUrl)) {
    return { err: 'URL foto profil tidak valid' };
  }

  users_().getRange(account.idx, 6).setValue(photoUrl);
  return { ok: 1, photoUrl: photoUrl };
}


// ============================================================
// DELETE USER
// ============================================================

// BM / DM dapat menghapus akun user lain.
// Akun yang sedang login tidak dapat menghapus dirinya sendiri.
//
// Saat akun dihapus:
// 1. Session user dihapus.
// 2. Seluruh data/activity user dihapus dari Data.
// 3. Posting dan chat user dihapus (Posts & Messages).
// 4. Akun user dihapus dari Users.

function deleteUser(t, username) {

  const caller = user_(t);

  if (!caller) return { err: 'AUTH' };

  const callerRole = role_(t);
  const rootOrKepala = isRootOrKepalaCabang_(caller);

  if (callerRole != 'BM' && callerRole != 'DM' && !rootOrKepala) {
    return { err: 'Akses ditolak' };
  }

  username = String(username || '').trim();

  if (!username) return { err: 'Username akun tidak valid' };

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

    if (!rootOrKepala && !canManageAccount_(findUser_(caller), target)) {
      return { err: 'Akun ini bukan anggota tim Anda' };
    }

    if (isRootManager_(target[0]) && !isRootManager_(caller)) {
      return { err: 'Akun owner tidak dapat dihapus' };
    }

    const targetUsername = String(target[0]).toLowerCase();

    // ========================================================
    // HAPUS SESSION USER
    // ========================================================

    const scriptProperties = PropertiesService.getScriptProperties();
    const properties = scriptProperties.getProperties();

    Object.keys(properties).forEach(function(key) {

      if (key.indexOf('t_') != 0) return;

      const sessionUsername = String(properties[key]).split('|')[0];

      if (sessionUsername.toLowerCase() == targetUsername) {
        scriptProperties.deleteProperty(key);
      }

    });

    // ========================================================
    // HAPUS DATA USER
    // ========================================================

    const data = data_();
    const rows = data.getDataRange().getValues();

    // Hapus dari bawah ke atas agar indeks baris tetap valid.
    for (let i = rows.length - 1; i >= 1; i--) {
      if (String(rows[i][0]).toLowerCase() == targetUsername) {
        data.deleteRow(i + 1);
      }
    }

    // ========================================================
    // HAPUS POSTING & CHAT USER
    // ========================================================

    purgeSocialData_(targetUsername);

    // ========================================================
    // HAPUS LOKASI KERJA
    // ========================================================

    const locationSheet = locations_();
    const locationRows = locationSheet.getDataRange().getValues();
    for (let i = locationRows.length - 1; i >= 1; i--) {
      if (String(locationRows[i][0] || '').toLowerCase() == targetUsername) {
        locationSheet.deleteRow(i + 1);
      }
    }

    // ========================================================
    // HAPUS STATUS SAKIT / IZIN
    // ========================================================

    const statusSheet = ss_().getSheetByName('BdoStatus');
    if (statusSheet) {
      const statusRows = statusSheet.getDataRange().getValues();
      for (let i = statusRows.length - 1; i >= 1; i--) {
        if (String(statusRows[i][0] || '').toLowerCase() == targetUsername) {
          statusSheet.deleteRow(i + 1);
        }
      }
    }

    // ========================================================
    // HAPUS OVERRIDE TARGET AKTIVITAS
    // ========================================================

    PropertiesService.getScriptProperties()
      .deleteProperty(activityTargetKey_(targetUsername));

    // ========================================================
    // HAPUS USER
    // ========================================================

    users_().deleteRow(target.idx);

  } finally {

    lock.releaseLock();

  }

  return { ok: 1 };
}


// ============================================================
// UPLOAD IMAGE
// ============================================================

function uploadImg(t, dataUrl) {

  const u = user_(t);

  if (!u) throw new Error('auth');
  if (!findUser_(u)) throw new Error('auth');

  // Upload bisa menjadi aktivitas pertama setelah app lama dibiarkan terbuka,
  // jadi sesi diperpanjang di sini juga (tanpa menggagalkan upload bila penuh).
  touchSession_(t, u);

  let folder;

  try {
    const it = DriveApp.getFoldersByName('TPFX Bukti Aktivitas');
    folder = it.hasNext()
      ? it.next()
      : DriveApp.createFolder('TPFX Bukti Aktivitas');
  } catch (e) {
    throw driveError_(e);
  }

  const raw = String(dataUrl || '');

  if (raw.length > 8 * 1024 * 1024) {
    throw new Error('Ukuran gambar terlalu besar');
  }

  const match = raw.match(/^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/i);
  if (!match) {
    throw new Error('Format gambar tidak valid');
  }

  try {
    const f = folder.createFile(
      Utilities.newBlob(
        Utilities.base64Decode(match[1]),
        'image/jpeg',
        u + '_' + Date.now() + '.jpg'
      )
    );

    f.setSharing(
      DriveApp.Access.ANYONE_WITH_LINK,
      DriveApp.Permission.VIEW
    );

    return 'https://drive.google.com/thumbnail?id=' + f.getId() + '&sz=w1200';
  } catch (e) {
    throw driveError_(e);
  }
}


function uploadChatFile(t, dataUrl, name, mime) {

  const u = user_(t);

  if (!u || !findUser_(u)) return { err: 'AUTH' };

  touchSession_(t, u);

  const raw = String(dataUrl || '');
  const match = raw.match(
    /^data:([^;,]+)(?:;[^,]*)?;base64,([A-Za-z0-9+/]+={0,2})$/
  );

  if (!match) return { err: 'Format lampiran tidak valid' };

  let type = String(mime || match[1] || '')
    .toLowerCase().split(';')[0].trim();
  if (!type) type = 'application/octet-stream';

  const kind = chatFileKind_(type);
  if (!chatFileAllowed_(kind, type)) {
    return { err: 'Jenis lampiran tidak didukung' };
  }

  let bytes;
  try {
    bytes = Utilities.base64Decode(match[2]);
  } catch (e) {
    return { err: 'Lampiran rusak atau tidak dapat dibaca' };
  }

  if (!bytes || !bytes.length) return { err: 'Lampiran kosong' };
  if (bytes.length > CHAT_FILE_MAX_BYTES) {
    return { err: 'Ukuran lampiran maksimal 8 MB' };
  }

  let folder;
  try {
    const it = DriveApp.getFoldersByName(CHAT_FILE_FOLDER);
    folder = it.hasNext()
      ? it.next()
      : DriveApp.createFolder(CHAT_FILE_FOLDER);
  } catch (e) {
    throw driveError_(e);
  }

  const safeName = String(name || 'lampiran')
    .replace(/[^\w.\- ()\[\]]+/g, '_')
    .slice(-80) || 'lampiran';

  try {
    const file = folder.createFile(Utilities.newBlob(
      bytes,
      type,
      u + '_' + Date.now() + '_' + safeName
    ));
    file.setSharing(
      DriveApp.Access.ANYONE_WITH_LINK,
      DriveApp.Permission.VIEW
    );
    return {
      ok: 1,
      file: {
        id: file.getId(),
        name: file.getName() || safeName,
        mime: type,
        size: bytes.length,
        kind: kind
      }
    };
  } catch (e) {
    throw driveError_(e);
  }
}

function isQuotaError_(e) {
  const msg = String((e && e.message) || e);
  return /exceeded|quota|maximum|too many cells|too large|limit/i.test(msg);
}

function storageError_(e) {
  const msg = String((e && e.message) || e);
  // Jangan bungkus dua kali pesan yang sudah ramah untuk pengguna.
  if (msg.indexOf('Penyimpanan Google penuh') === 0 ||
      msg.indexOf('Penyimpanan Google Drive penuh') === 0) {
    return e;
  }
  if (isQuotaError_(e)) {
    return new Error(
      'Penyimpanan Google penuh atau melewati batas. Ruang sudah dicoba ' +
      'dirapikan otomatis; jika masih gagal, minta manager membuka ' +
      'database.html lalu menekan "Rapikan database". Detail: ' + msg
    );
  }
  return e instanceof Error ? e : new Error(msg);
}

function driveError_(e) {
  const msg = String((e && e.message) || e);
  if (/quota|exceeded|storage/i.test(msg)) {
    return new Error(
      'Penyimpanan Google Drive penuh. Hapus file bukti aktivitas lama atau ' +
      'kosongkan Drive, lalu coba unggah lagi. Detail: ' + msg
    );
  }
  return e instanceof Error ? e : new Error(msg);
}

// Perbaikan ringan yang aman dijalankan otomatis saat penyimpanan menolak
// penulisan baru: buang sesi kedaluwarsa, salinan Data ganda, lalu kembalikan
// baris/kolom kosong yang sudah terlanjur mengunci kuota sel.
function recoverStorage_() {
  const sessions = pruneSessions_();
  const data = compactDataSheet_();
  const trimmed = trimSheets_();
  return { sessions: sessions, data: data, trimmed: trimmed };
}

// ============================================================
// KAPASITAS & PERAWATAN DATABASE
// ============================================================

const SHEET_CELL_LIMIT = 10000000;
const PROPERTY_STORAGE_LIMIT = 524288;

function storageReport(t) {

  // Sengaja tidak memakai loadState: laporan kapasitas harus tetap bisa dibuka
  // walau JSON state manager sendiri sedang bermasalah.
  const username = user_(t);

  if (!username) return { err: 'AUTH' };

  const me = findUser_(username);

  if (!me) return { err: 'AUTH' };

  const role = roleOfRow_(me);

  if (role != 'BM' && role != 'DM') {
    return { err: 'Hanya manager yang dapat memeriksa kapasitas database' };
  }

  if (!isRootManager_(me[0])) {
    return { err: 'Perawatan database hanya untuk owner aplikasi' };
  }

  const book = ss_();
  const sheets = book.getSheets().map(sh => {
    const allocatedRows = sh.getMaxRows();
    const allocatedColumns = sh.getMaxColumns();
    return {
      name: sh.getName(),
      rows: sh.getLastRow(),
      columns: sh.getLastColumn(),
      allocatedRows: allocatedRows,
      allocatedColumns: allocatedColumns,
      allocatedCells: allocatedRows * allocatedColumns
    };
  }).sort((a, b) => b.allocatedCells - a.allocatedCells);

  const allocatedCells = sheets.reduce((n, s) => n + s.allocatedCells, 0);

  const properties = PropertiesService.getScriptProperties().getProperties();
  const propBytes = JSON.stringify(properties).length;
  const now = Date.now();
  let sessions = 0;
  let expiredSessions = 0;

  Object.keys(properties).forEach(key => {
    if (key.indexOf('t_') !== 0) return;
    sessions++;
    const raw = String(properties[key] || '');
    const exp = Number(raw.slice(raw.lastIndexOf('|') + 1));
    if (!exp || exp <= now) expiredSessions++;
  });

  let drive = { available: false };
  try {
    const folders = DriveApp.getFoldersByName('TPFX Bukti Aktivitas');
    const folder = folders.hasNext() ? folders.next() : null;
    let files = 0;
    let bytes = 0;
    let truncated = false;
    if (folder) {
      const list = folder.getFiles();
      while (list.hasNext()) {
        const file = list.next();
        files++;
        bytes += Number(file.getSize() || 0);
        if (files >= 5000) {
          truncated = true;
          break;
        }
      }
    }
    drive = {
      available: true,
      used: Number(DriveApp.getStorageUsed() || 0),
      limit: Number(DriveApp.getStorageLimit() || 0),
      folderFiles: files,
      folderBytes: bytes,
      truncated: truncated
    };
  } catch (e) {
    drive = { available: false, error: String((e && e.message) || e) };
  }

  const dataSheet = book.getSheetByName('Data');
  const dataRows = dataSheet ? Math.max(0, dataSheet.getLastRow() - 1) : 0;

  const warnings = [];

  if (allocatedCells >= SHEET_CELL_LIMIT * 0.8) {
    warnings.push('Sel spreadsheet terpakai ' + Math.round(allocatedCells / SHEET_CELL_LIMIT * 100) + '% (batas 10.000.000).');
  }
  if (propBytes >= PROPERTY_STORAGE_LIMIT * 0.8) {
    warnings.push('Penyimpanan properti/sesi terpakai ' + Math.round(propBytes / PROPERTY_STORAGE_LIMIT * 100) + '% (batas 500 KB).');
  }
  if (expiredSessions > 0) {
    warnings.push(expiredSessions + ' sesi kedaluwarsa belum dibersihkan.');
  }
  if (drive.available && drive.limit && drive.used / drive.limit >= 0.9) {
    warnings.push('Penyimpanan Google Drive terpakai ' + Math.round(drive.used / drive.limit * 100) + '%.');
  }
  if (drive.available && drive.truncated) {
    warnings.push('Jumlah file bukti lebih dari 5.000; ukuran folder dihitung sebagian.');
  }

  return {
    ok: 1,
    spreadsheet: { name: book.getName(), url: book.getUrl() },
    sheets: sheets,
    allocatedCells: allocatedCells,
    cellLimit: SHEET_CELL_LIMIT,
    cellPercent: Math.round(allocatedCells / SHEET_CELL_LIMIT * 1000) / 10,
    properties: {
      keys: Object.keys(properties).length,
      bytes: propBytes,
      limitBytes: PROPERTY_STORAGE_LIMIT,
      percent: Math.round(propBytes / PROPERTY_STORAGE_LIMIT * 1000) / 10,
      sessions: sessions,
      expiredSessions: expiredSessions
    },
    data: { rows: dataRows },
    drive: drive,
    warnings: warnings
  };
}

function compactDataSheet_() {

  const sheet = data_();
  const lastRow = sheet.getLastRow();

  if (lastRow < 2) return { removed: 0, users: 0, skipped: 0 };

  const values = sheet.getRange(2, 1, lastRow - 1, 3).getValues();
  const byUser = {};

  values.forEach((row, index) => {
    const user = String(row[0] || '');
    if (!user) return;
    (byUser[user] = byUser[user] || []).push({
      row: index + 2,
      seq: Number(row[1]),
      json: String(row[2] || '')
    });
  });

  const rowsToDelete = [];
  let users = 0;
  let skipped = 0;

  Object.keys(byUser).forEach(user => {
    const list = byUser[user].sort((a, b) => a.row - b.row);
    const sets = [];
    let current = null;
    let lastSeq = -1;

    list.forEach(item => {
      if (!current || item.seq === 0 || item.seq <= lastSeq) {
        current = [];
        sets.push(current);
      }
      current.push(item);
      lastSeq = item.seq;
    });

    let keep = null;

    for (let i = sets.length - 1; i >= 0; i--) {
      const set = sets[i];
      let valid = true;
      set.forEach((item, index) => {
        if (item.seq !== index) valid = false;
      });
      if (!valid) continue;
      try {
        const parsed = JSON.parse(set.map(item => item.json).join(''));
        if (parsed && typeof parsed === 'object' &&
            Array.isArray(parsed.leads) && Array.isArray(parsed.acts)) {
          keep = set;
          break;
        }
      } catch (e) {}
    }

    if (!keep) {
      skipped++;
      return;
    }

    const keepRows = {};
    keep.forEach(item => { keepRows[item.row] = true; });
    const extra = list.filter(item => !keepRows[item.row]);

    if (extra.length) {
      users++;
      extra.forEach(item => rowsToDelete.push(item.row));
    }
  });

  rowsToDelete.sort((a, b) => b - a).forEach(row => sheet.deleteRow(row));

  return { removed: rowsToDelete.length, users: users, skipped: skipped };
}

function trimSheets_() {
  const report = [];

  ss_().getSheets().forEach(sh => {
    const maxRows = sh.getMaxRows();
    const lastRow = Math.max(1, sh.getLastRow());
    let removedRows = 0;
    let removedColumns = 0;

    if (maxRows - lastRow > 200) {
      removedRows = maxRows - lastRow - 100;
      sh.deleteRows(lastRow + 1, removedRows);
    }

    const maxColumns = sh.getMaxColumns();
    const lastColumn = Math.max(1, sh.getLastColumn());

    if (maxColumns - lastColumn > 5) {
      removedColumns = maxColumns - lastColumn - 5;
      sh.deleteColumns(lastColumn + 1, removedColumns);
    }

    if (removedRows || removedColumns) {
      report.push({
        sheet: sh.getName(),
        removedRows: removedRows,
        removedColumns: removedColumns
      });
    }
  });

  return report;
}

function storageCleanup(t) {

  const username = user_(t);

  if (!username) return { err: 'AUTH' };

  const me = findUser_(username);

  if (!me) return { err: 'AUTH' };

  const role = roleOfRow_(me);

  if (role != 'BM' && role != 'DM') {
    return { err: 'Hanya manager yang dapat merapikan database' };
  }

  if (!isRootManager_(me[0])) {
    return { err: 'Perawatan database hanya untuk owner aplikasi' };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);

  try {
    const sessions = pruneSessions_();
    const data = compactDataSheet_();
    const trimmed = trimSheets_();
    return { ok: 1, sessions: sessions, data: data, trimmed: trimmed };
  } finally {
    lock.releaseLock();
  }
}


// ============================================================
// DATABASE & CEK SESI
// ============================================================

// Kedua endpoint memvalidasi token melalui loadState;
// database hanya dikirim kepada akun dengan sesi aktif.
// JANGAN membuat endpoint publik untuk database ini.

// Kontak disimpan di sheet Contacts. Setiap baris punya assignedTo (username
// BDO) supaya pembagian stabil: impor baru hanya menambah beban BDO yang
// paling sedikit, bukan mengacak ulang kontak yang sudah dibagikan.
// DATABASE_DATA lama tetap dibaca sebagai fallback dan dimigrasikan otomatis
// saat impor pertama.

const CONTACT_HEADERS = [
  'id', 'group', 'name', 'seq', 'job', 'phone',
  'assignedTo', 'createdBy', 'createdAt', 'status', 'statusAt', 'team'
];

const CONTACT_STATUSES = [
  'new', 'contacted', 'noanswer', 'inactive',
  'answered', 'responded', 'pipeline', 'lost'
];

function contacts_() {
  const sheet = sheetEnsure_('Contacts', CONTACT_HEADERS);
  if (sheet.getLastColumn() < CONTACT_HEADERS.length) {
    const have = sheet.getLastColumn()
      ? sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0]
      : [];
    const matches = have.length === 0 || have.every((h, i) =>
      i < CONTACT_HEADERS.length && String(h) == CONTACT_HEADERS[i]
    );
    if (matches) {
      sheet.getRange(1, have.length + 1, 1, CONTACT_HEADERS.length - have.length)
        .setValues([CONTACT_HEADERS.slice(have.length)]);
    }
  }
  return sheet;
}

function activeBdos_(team) {
  const wanted = team == null ? null : teamKey_(team);
  return users_().getDataRange().getValues().slice(1)
    .filter(r =>
      String(r[3]).toUpperCase() == 'Y' &&
      effectiveRoleOfRow_(r) == 'BDO' &&
      (!wanted || teamKey_(teamOfRow_(r)) == wanted)
    )
    .map(r => ({
      username: String(r[0]),
      name: String(r[2] || r[0]),
      key: String(r[0]).toLowerCase(),
      team: teamOfRow_(r)
    }));
}

function normalizePhone_(value) {
  let d = String(value == null ? '' : value).replace(/\D/g, '');
  if (!d) return '';
  if (d.indexOf('00') == 0) d = d.slice(2);
  if (d.indexOf('620') == 0) d = '62' + d.slice(3);
  else if (d.indexOf('0') == 0) d = '62' + d.slice(1);
  else if (d.indexOf('8') == 0) d = '62' + d;
  return d;
}

function legacyContacts_() {
  const rows = [];
  if (!Array.isArray(DATABASE_DATA)) return rows;
  DATABASE_DATA.forEach(group => {
    if (!group || !Array.isArray(group.r)) return;
    group.r.forEach(row => {
      if (!Array.isArray(row) || row.length < 3) return;
      rows.push({
        group: String(group.n || ''),
        name: '',
        seq: row[0],
        job: String(row[1] || ''),
        phone: normalizePhone_(row[2]),
        assignedTo: '',
        status: ''
      });
    });
  });
  return rows.filter(r => r.phone);
}

function pickLeastLoaded_(bdos, counts) {
  let best = bdos[0];
  bdos.forEach(bdo => {
    if ((counts[bdo.key] || 0) < (counts[best.key] || 0)) best = bdo;
  });
  return best;
}

function migrateLegacyContacts_(sheet, bdos, username, team) {
  if (sheet.getLastRow() > 1) return;
  if (teamKey_(team) != teamKey_(DEFAULT_TEAM)) return;
  const legacy = legacyContacts_();
  if (!legacy.length) return;
  const counts = {};
  const values = legacy.map((row, index) => {
    const target = pickLeastLoaded_(bdos, counts);
    counts[target.key] = (counts[target.key] || 0) + 1;
    return [
      'c_' + Date.now() + '_' + index,
      row.group,
      row.name,
      row.seq,
      row.job,
      row.phone,
      target.username,
      String(username || ''),
      Date.now(),
      '',
      0,
      teamLabel_(team)
    ];
  });
  sheet.getRange(2, 1, values.length, CONTACT_HEADERS.length).setValues(values);
}

function importContacts(t, group, rows) {
  const session = loadState(t);
  if (!session || session.err) return { err: session.err || 'AUTH' };

  const role = normalizeRole_(session.role);
  if (role != 'BM' && role != 'DM' && !isRootOrKepalaCabang_(session.user)) {
    return { err: 'Impor kontak hanya untuk akun manager (BM/DM/Kepala Cabang)' };
  }

  return importContactRows_(session, group, rows, 5000);
}

// Kontak dari address book HP. BDO boleh menyumbang hasil kurasi mereka sendiri
// ke database tim; baris [nama, nomor] diubah ke format impor yang sama supaya
// pembagiannya memakai mesin pickLeastLoaded_ dan tetap merata ke semua BDO.
function importPhoneContacts(t, group, rows) {
  const session = loadState(t);
  if (!session || session.err) return { err: session.err || 'AUTH' };

  const role = normalizeRole_(session.role);
  if (role != 'BM' && role != 'DM' && role != 'BDO' && role != 'KEPALA_CABANG') {
    return { err: 'Akun ini tidak dapat mengimpor kontak' };
  }
  if (!Array.isArray(rows)) return { err: 'Tidak ada kontak untuk diimpor' };

  const pairs = rows.map(row => {
    if (!Array.isArray(row)) return null;
    const name = String(row[0] == null ? '' : row[0]).trim().slice(0, 120);
    const phone = String(row[1] == null ? '' : row[1]).trim();
    if (!name && !phone) return null;
    return ['', name, '', '', phone];
  }).filter(Boolean);

  return importContactRows_(session, group, pairs, 2000);
}

function importContactRows_(session, group, rows, maxRows) {
  const bdos = activeBdos_(session.team);
  if (!bdos.length) {
    return { err: 'Belum ada akun BDO aktif untuk pembagian kontak' };
  }

  if (!Array.isArray(rows) || !rows.length) {
    return { err: 'Tidak ada kontak untuk diimpor' };
  }
  if (rows.length > maxRows) {
    return { err: 'Maksimal ' + maxRows + ' kontak per impor' };
  }

  const groupName = String(group || '').trim().slice(0, 80) ||
    ('Impor ' + Utilities.formatDate(
      new Date(), Session.getScriptTimeZone(), 'dd MMM yyyy'
    ));

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);

  try {
    const sheet = contacts_();
    migrateLegacyContacts_(sheet, bdos, session.user, session.team);

    const lastRow = sheet.getLastRow();
    const allExisting = lastRow > 1
      ? sheet.getRange(2, 1, lastRow - 1, CONTACT_HEADERS.length).getValues()
      : [];
    const existing = allExisting.filter(r =>
      teamKey_(r[11]) == teamKey_(session.team)
    );

    const counts = {};
    const seen = {};

    existing.forEach(r => {
      const phone = normalizePhone_(r[5]);
      if (phone) seen[phone] = true;
      const owner = String(r[6] || '').toLowerCase();
      const bdo = bdos.find(b => b.key == owner);
      if (bdo) counts[bdo.key] = (counts[bdo.key] || 0) + 1;
    });

    const values = [];
    let skipped = 0;
    let duplicate = 0;
    let invalid = 0;

    rows.forEach(row => {
      if (!Array.isArray(row)) {
        invalid++;
        skipped++;
        return;
      }

      const rowGroup = String(row[0] || '').trim().slice(0, 80) || groupName;
      const name = String(row[1] == null ? '' : row[1]).trim().slice(0, 120);
      const seq = String(row[2] == null ? '' : row[2]).trim();
      const job = String(row[3] == null ? '' : row[3]).trim().slice(0, 120);
      const phone = normalizePhone_(row[4]);

      if (!/^62\d{8,13}$/.test(phone)) {
        invalid++;
        skipped++;
        return;
      }
      if (seen[phone]) {
        duplicate++;
        skipped++;
        return;
      }

      seen[phone] = true;
      const target = pickLeastLoaded_(bdos, counts);
      counts[target.key] = (counts[target.key] || 0) + 1;

      values.push([
        'c_' + Date.now() + '_' + values.length,
        rowGroup,
        name,
        seq,
        job,
        phone,
        target.username,
        String(session.user || ''),
        Date.now(),
        '',
        0,
        String(session.team || DEFAULT_TEAM)
      ]);
    });

    if (values.length) {
      try {
        sheet.getRange(
          sheet.getLastRow() + 1, 1, values.length, CONTACT_HEADERS.length
        ).setValues(values);
      } catch (e) {
        if (!isQuotaError_(e)) throw e;
        // Tanpa ini impor selalu gagal ketika kuota sel sudah penuh:
        // rapikan dulu, lalu tulis sekali lagi.
        recoverStorage_();
        sheet.getRange(
          sheet.getLastRow() + 1, 1, values.length, CONTACT_HEADERS.length
        ).setValues(values);
      }
    }

    return {
      ok: 1,
      group: groupName,
      added: values.length,
      skipped: skipped,
      duplicate: duplicate,
      invalid: invalid,
      total: existing.length + values.length,
      perBdo: bdos.map(bdo => ({
        username: bdo.username,
        name: bdo.name,
        count: counts[bdo.key] || 0
      }))
    };
  } catch (e) {
    throw storageError_(e);
  } finally {
    lock.releaseLock();
  }
}

function normalizeContactStatus_(value) {
  const key = String(value == null ? '' : value).toLowerCase().trim();
  return CONTACT_STATUSES.indexOf(key) >= 0 ? key : 'new';
}

function contactRecords_(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  return sheet
    .getRange(2, 1, lastRow - 1, CONTACT_HEADERS.length)
    .getValues()
    .map((r, index) => ({
      row: index + 2,
      group: String(r[1] || ''),
      name: String(r[2] || ''),
      seq: r[3],
      job: String(r[4] || ''),
      phone: normalizePhone_(r[5]),
      assignedTo: String(r[6] || ''),
      status: normalizeContactStatus_(r[9]),
      statusAt: Number(r[10] || 0),
      team: teamLabel_(r[11])
    }));
}

function contactByPhone_(sheet, phone, team) {
  const target = normalizePhone_(phone);
  if (!target) return null;
  const wanted = team == null ? null : teamKey_(team);
  return contactRecords_(sheet).find(r =>
    r.phone == target && (!wanted || teamKey_(r.team) == wanted)
  ) || null;
}

function canManageContact_(session, record) {
  if (!record) return false;
  const role = normalizeRole_(session.role);
  if (teamKey_(record.team) != teamKey_(session.team)) return false;
  if (role == 'BM' || role == 'DM' || role == 'KEPALA_CABANG') return true;
  return String(record.assignedTo || '').toLowerCase() ==
    String(session.user || '').toLowerCase();
}

function ensureContactsMigrated_(sheet, bdos, username, team) {
  if (sheet.getLastRow() > 1) return;
  if (teamKey_(team) != teamKey_(DEFAULT_TEAM)) return;
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    migrateLegacyContacts_(sheet, bdos, username, team);
  } finally {
    lock.releaseLock();
  }
}

function databaseData(t) {

  const session = loadState(t);

  if (!session || session.err) return { err: session.err || 'AUTH' };

  const bdos = activeBdos_(session.team);

  if (!bdos.length) {
    return { err: 'Belum ada akun BDO aktif untuk pembagian kontak' };
  }

  const byKey = {};
  const counts = {};
  bdos.forEach(bdo => {
    byKey[bdo.key] = bdo;
    counts[bdo.key] = 0;
  });

  const sheet = contacts_();
  ensureContactsMigrated_(sheet, bdos, session.user, session.team);

  let records = contactRecords_(sheet).filter(r =>
    teamKey_(r.team) == teamKey_(session.team)
  );

  if (!records.length && teamKey_(session.team) == teamKey_(DEFAULT_TEAM)) {
    records = legacyContacts_().map(r => ({
      group: r.group,
      name: r.name,
      seq: r.seq,
      job: r.job,
      phone: r.phone,
      assignedTo: '',
      status: 'new',
      team: session.team
    }));
  }

  const seen = {};
  records = records.filter(r => {
    if (!/^62\d{8,13}$/.test(r.phone)) return false;
    if (seen[r.phone]) return false;
    seen[r.phone] = true;
    return true;
  });

  records.forEach(r => {
    const key = String(r.assignedTo || '').toLowerCase();
    if (byKey[key]) counts[key]++;
  });

  const rowsByKey = {};
  const groups = [];
  bdos.forEach(bdo => {
    rowsByKey[bdo.key] = [];
  });

  records.forEach(r => {
    let key = String(r.assignedTo || '').toLowerCase();
    if (!byKey[key]) {
      const target = pickLeastLoaded_(bdos, counts);
      key = target.key;
      counts[key]++;
    }
    if (r.group && groups.indexOf(r.group) < 0) groups.push(r.group);
    rowsByKey[key].push([
      r.seq, r.job, r.phone, r.name, normalizeContactStatus_(r.status)
    ]);
  });

  bdos.forEach(bdo => {
    rowsByKey[bdo.key].forEach((row, index) => {
      if (String(row[0] == null ? '' : row[0]).trim() === '') row[0] = index + 1;
    });
  });

  return {
    rows: bdos.map(bdo => ({
      n: bdo.name,
      u: bdo.username,
      r: rowsByKey[bdo.key]
    })),
    role: normalizeRole_(session.role || 'BDO'),
    user: String(session.user || ''),
    name: String(session.name || ''),
    team: String(session.team || DEFAULT_TEAM),
    root: isRootManager_(session.user),
    groups: groups,
    total: records.length
  };
}

function setContactStatus(t, phone, status) {

  const session = loadState(t);

  if (!session || session.err) return { err: session.err || 'AUTH' };

  const key = String(status == null ? '' : status).toLowerCase().trim();

  if (CONTACT_STATUSES.indexOf(key) < 0) return { err: 'Status kontak tidak valid' };

  if (key == 'pipeline') {
    return { err: 'Gunakan tombol Sambung ke pipeline' };
  }

  const target = normalizePhone_(phone);

  if (!/^62\d{8,13}$/.test(target)) return { err: 'Nomor kontak tidak valid' };

  const bdos = activeBdos_(session.team);

  if (!bdos.length) {
    return { err: 'Belum ada akun BDO aktif untuk pembagian kontak' };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);

  try {

    const sheet = contacts_();
    migrateLegacyContacts_(sheet, bdos, session.user, session.team);

    const record = contactByPhone_(sheet, target, session.team);

    if (!record) {
      return { err: 'Kontak tidak ditemukan. Muat ulang halaman.' };
    }

    if (!canManageContact_(session, record)) {
      return { err: 'Kontak ini bukan milik Anda' };
    }

    const at = Date.now();
    sheet.getRange(record.row, 10, 1, 2).setValues([[key, at]]);

    return { ok: 1, phone: target, status: key, statusAt: at };
  } finally {
    lock.releaseLock();
  }
}

function addContactToPipeline(t, phone) {

  const session = loadState(t);

  if (!session || session.err) return { err: session.err || 'AUTH' };

  const role = normalizeRole_(session.role);

  if (role != 'BDO') {
    return { err: 'Pipeline hanya untuk akun BDO pemilik kontak' };
  }

  const target = normalizePhone_(phone);

  if (!/^62\d{8,13}$/.test(target)) return { err: 'Nomor kontak tidak valid' };

  const bdos = activeBdos_(session.team);

  if (!bdos.length) {
    return { err: 'Belum ada akun BDO aktif untuk pembagian kontak' };
  }

  const sheet = contacts_();

  ensureContactsMigrated_(sheet, bdos, session.user, session.team);

  const record = contactByPhone_(sheet, target, session.team);

  if (!record) {
    return { err: 'Kontak tidak ditemukan. Muat ulang halaman.' };
  }

  if (String(record.assignedTo || '').toLowerCase() !=
      String(session.user || '').toLowerCase()) {
    return { err: 'Kontak ini bukan milik Anda' };
  }

  const state = session.state && typeof session.state == 'object'
    ? session.state
    : {};

  if (!Array.isArray(state.leads)) state.leads = [];
  if (!Array.isArray(state.acts)) state.acts = [];
  if (state.target == null) state.target = session.target || 10;

  const existing = state.leads.find(l =>
    l && normalizePhone_(l.phone) == target
  );

  const tz = Session.getScriptTimeZone();
  const now = new Date();
  const today = Utilities.formatDate(now, tz, 'yyyy-MM-dd');
  const tomorrow = Utilities.formatDate(
    new Date(now.getTime() + 864e5), tz, 'yyyy-MM-dd'
  );

  let lead = existing;

  if (!lead) {
    lead = {
      id: Date.now(),
      c: today,
      log: [],
      name: record.name || ('Kontak ' + target.slice(-4)),
      phone: target,
      product: '',
      source: 'WhatsApp',
      interest: 'Sedang',
      status: 'warm',
      last: today,
      next: tomorrow,
      notes: [record.group, record.job].filter(Boolean).join(' · ')
    };
    state.leads.unshift(lead);
    state.acts.unshift({
      id: Date.now() + 1,
      type: 'wa',
      text: 'Kontak database tersambung: ' + lead.name,
      leadId: lead.id,
      ts: Date.now()
    });
  }

  const saved = saveState(t, JSON.stringify(state));

  if (!saved || saved.err) {
    return { err: (saved && saved.err) || 'Gagal menyimpan pipeline' };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);

  try {
    const contactsSheet = contacts_();
    const fresh = contactByPhone_(contactsSheet, target, session.team);
    if (fresh) {
      contactsSheet.getRange(fresh.row, 10, 1, 2)
        .setValues([['pipeline', Date.now()]]);
    }
  } finally {
    lock.releaseLock();
  }

  return {
    ok: 1,
    phone: target,
    name: lead.name,
    leadId: lead.id,
    status: 'pipeline',
    already: existing ? 1 : 0
  };
}

function teamLeads(t) {
  const username = user_(t);
  const caller = username && findUser_(username);
  if (!caller) return { err: 'AUTH' };

  const callerRole = effectiveRoleOfRow_(caller);
  const rootOrKepala = isRootOrKepalaCabang_(username);
  if (callerRole != 'BDO' && callerRole != 'SALES' && !rootOrKepala) {
    return { err: 'Akses ditolak' };
  }

  const owners = {};
  users_().getDataRange().getValues().slice(1).forEach(r => {
    const role = effectiveRoleOfRow_(r);
    if (String(r[3]).toUpperCase() == 'Y' &&
        !isRootManager_(r[0]) &&
        (role == 'BDO' || role == 'SALES') &&
        (rootOrKepala || accountInTeam_(r, teamOfRow_(caller)))) {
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
    let state;
    try {
      state = JSON.parse(savedRows.map(r => String(r[2] || '')).join(''));
    } catch (e) {
      throw new Error('Data lead tidak valid untuk akun ' + owners[key]);
    }
    if (!state || !Array.isArray(state.leads)) {
      throw new Error('Format daftar lead tidak valid untuk akun ' + owners[key]);
    }

    state.leads.forEach(lead => {
      if (!lead || typeof lead != 'object') {
        throw new Error('Format lead tidak valid untuk akun ' + owners[key]);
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


function checkSession(t) {

  const session = loadState(t);

  if (!session || session.err) {
    return { err: 'AUTH' };
  }

  return { ok: 1 };
}


// ============================================================
// SOCIAL FEED
// ============================================================

function socialUsers_(team) {
  const users = {};
  const wanted = team == null ? null : teamKey_(team);
  users_().getDataRange().getValues().slice(1).forEach(r => {
    const key = String(r[0] || '').toLowerCase();
    if (!key || String(r[3]).toUpperCase() != 'Y') return;
    if (wanted && teamKey_(teamOfRow_(r)) != wanted) return;
    users[key] = {
      nama: String(r[2] || r[0]),
      role: effectiveRoleOfRow_(r),
      photoUrl: String(r[5] || ''),
      bio: String(r[7] || ''),
      wa: String(r[8] || '')
    };
  });
  return users;
}

function postData_(limit, allowed) {
  const sheet = posts_();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  const startRow = limit ? Math.max(2, lastRow - limit + 1) : 2;
  const rows = sheet.getRange(startRow, 1, lastRow - startRow + 1, 6).getValues();
  const selected = {};
  rows.forEach(r => { selected[String(r[0])] = r; });

  if (limit) {
    postPins_().getDataRange().getValues().slice(1).forEach(pin => {
      const id = String(pin[0] || '');
      if (!id || selected[id]) return;
      const match = sheet.getRange(2, 1, lastRow - 1, 1)
        .createTextFinder(id).matchEntireCell(true).findNext();
      if (match) selected[id] = sheet.getRange(match.getRow(), 1, 1, 6).getValues()[0];
    });
  }

  return Object.keys(selected).map(id => selected[id])
    .filter(r => String(r[3] || '').trim() || String(r[5] || '').trim())
    .filter(r => !allowed || allowed[String(r[1]).toLowerCase()])
    .map(r => ({
      id: String(r[0]),
      username: String(r[1]),
      nama: String(r[2]),
      text: String(r[3] || ''),
      ts: Number(r[4]) || 0,
      imageUrl: String(r[5] || ''),
      kind: 'post'
    }));
}

function enrichPosts_(rows, viewer, team) {
  const likes = {};
  const liked = {};
  postLikes_().getDataRange().getValues().slice(1).forEach(r => {
    const postId = String(r[0] || '');
    if (!postId) return;
    likes[postId] = (likes[postId] || 0) + 1;
    if (String(r[1] || '').toLowerCase() == String(viewer).toLowerCase()) {
      liked[postId] = true;
    }
  });

  const pins = {};
  postPins_().getDataRange().getValues().slice(1).forEach(r => {
    const postId = String(r[0] || '');
    if (postId) pins[postId] = true;
  });

  const comments = {};
  postComments_().getDataRange().getValues().slice(1).forEach(r => {
    const postId = String(r[1] || '');
    if (postId) comments[postId] = (comments[postId] || 0) + 1;
  });

  const profiles = socialUsers_(null);
  return rows.map(post => {
    const profile = profiles[String(post.username).toLowerCase()] || {};
    const role = normalizeRole_(profile.role);
    return Object.assign({}, post, {
      nama: post.nama || profile.nama || post.username,
      role: role,
      profilePhoto: profile.photoUrl || '',
      likes: likes[post.id] || 0,
      liked: !!liked[post.id],
      pinned: !!pins[post.id],
      announcement: post.kind == 'post' &&
        isAnnouncementAuthor_(post.username, role),
      commentsCount: comments[post.id] || 0
    });
  }).sort((a, b) =>
    Number(Boolean(b.announcement)) - Number(Boolean(a.announcement)) ||
    Number(b.pinned) - Number(a.pinned) ||
    Number(b.ts) - Number(a.ts)
  );
}

function socialFeed(t) {
  const username = user_(t);
  const account = username && findUser_(username);
  if (!account) return { err: 'AUTH' };

  const allTeams = isRootOrKepalaCabang_(account[0]);
  const team = teamOfRow_(account);
  const allowed = feedAllowedKeys_(account);
  const feed = enrichPosts_(postData_(100, allowed), username, allTeams ? null : team);
  const activeUsers = socialUsers_(allTeams ? null : team);
  const chunks = {};
  data_().getDataRange().getValues().slice(1).forEach(r => {
    const key = String(r[0] || '').toLowerCase();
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
      const profile = activeUsers[key];
      if (!profile) return;
      if (isManagementRole_(profile.role)) return;
      feed.push({
        id: 'activity-' + key + '-' + String(activity.id || ts),
        username: savedRows[0][0],
        nama: profile.nama,
        role: profile.role,
        profilePhoto: profile.photoUrl,
        text: labels[activity.type] || 'Mencatat aktivitas penjualan',
        ts: ts,
        kind: 'activity',
        announcement: false
      });
    });
  });

  feed.sort((a, b) =>
    Number(Boolean(b.announcement)) - Number(Boolean(a.announcement)) ||
    Number(b.pinned) - Number(a.pinned) ||
    Number(b.ts) - Number(a.ts)
  );
  return { rows: feed.slice(0, 100) };
}

function recentPosts(t) {
  const username = user_(t);
  const account = username && findUser_(username);
  if (!account) return { err: 'AUTH' };
  const allTeams = isRootOrKepalaCabang_(account[0]);
  const team = teamOfRow_(account);
  return {
    rows: enrichPosts_(postData_(100, feedAllowedKeys_(account)), username, allTeams ? null : team)
  };
}

function createPost(t, text, imageUrl) {
  const username = user_(t);
  const account = username && findUser_(username);
  if (!account) return { err: 'AUTH' };

  text = String(text || '').trim();
  imageUrl = String(imageUrl || '').trim();
  if (!text && !imageUrl) return { err: 'Isi postingan atau foto wajib diisi' };
  if (text.length > 500) return { err: 'Postingan maksimal 500 karakter' };
  if (imageUrl && !validImageUrl_(imageUrl)) {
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

  // Postingan BM/DM/Kepala Cabang adalah pengumuman: kirim push ke semua bawahan aktif.
  // BM/DM menjangkau timnya sendiri, Kepala Cabang/owner menjangkau semua tim.
  const accountRole = effectiveRoleOfRow_(account);
  const announcementAll = isRootOrKepalaCabang_(account[0]);
  if (isManagementRole_(accountRole) || announcementAll) {
    const recipients = (announcementAll
      ? users_().getDataRange().getValues().slice(1)
          .filter(r => String(r[3]).toUpperCase() == 'Y')
          .map(r => String(r[0] || ''))
      : teamRecipients_(teamOfRow_(account)))
      .filter(name => name && name.toLowerCase() != String(username).toLowerCase());
    pushQuiet_(() => pushToUsers_(recipients, {
      title: String(account[2] || 'Manajemen') + ' · Pengumuman',
      body: text || 'Postingan baru dengan foto',
      url: './index.html#feed',
      tag: 'tpfx-feed-' + String(account[0]).toLowerCase()
    }));
  }

  return { ok: 1 };
}

function deletePost(t, postId) {
  const username = user_(t);
  const account = username && findUser_(username);
  if (!account) return { err: 'AUTH' };
  postId = String(postId || '').trim();
  if (!postId) return { err: 'ID postingan tidak valid' };

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = posts_();
    const values = sheet.getDataRange().getValues();
    const index = values.findIndex((r, i) => i > 0 && String(r[0]) == postId);
    if (index < 1) return { err: 'Postingan tidak ditemukan' };
    if (String(values[index][1]).toLowerCase() != String(username).toLowerCase()) {
      return { err: 'Anda hanya dapat menghapus postingan sendiri' };
    }
    sheet.deleteRow(index + 1);
    deletePostMetadata_(postId);
  } finally {
    lock.releaseLock();
  }
  return { ok: 1 };
}

function deletePostMetadata_(postId) {
  [
    { sheet: postLikes_(), postColumn: 1 },
    { sheet: postPins_(), postColumn: 1 },
    { sheet: postComments_(), postColumn: 2 }
  ].forEach(item => {
    const values = item.sheet.getDataRange().getValues();
    for (let i = values.length - 1; i >= 1; i--) {
      if (String(values[i][item.postColumn - 1]) == String(postId)) {
        item.sheet.deleteRow(i + 1);
      }
    }
  });
}

function togglePostLike(t, postId) {
  const username = user_(t);
  const account = username && findUser_(username);
  if (!account) return { err: 'AUTH' };
  postId = String(postId || '').trim();
  if (!postInTeam_(postId, feedAllowedKeys_(account))) {
    return { err: 'Postingan tidak ditemukan' };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = postLikes_();
    const rows = sheet.getDataRange().getValues();
    const index = rows.findIndex((r, i) =>
      i > 0 && String(r[0]) == postId &&
      String(r[1]).toLowerCase() == String(username).toLowerCase()
    );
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
  if (!account) return { err: 'AUTH' };
  if (!isManagementRole_(effectiveRoleOfRow_(account)) &&
      !isRootOrKepalaCabang_(account[0])) {
    return { err: 'Hanya BM/DM/Kepala Cabang yang dapat menyematkan postingan' };
  }
  postId = String(postId || '').trim();
  if (!postInTeam_(postId, feedAllowedKeys_(account))) {
    return { err: 'Postingan tidak ditemukan' };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = postPins_();
    const rows = sheet.getDataRange().getValues();
    const index = rows.findIndex((r, i) => i > 0 && String(r[0]) == postId);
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
  if (!account) return { err: 'AUTH' };
  postId = String(postId || '').trim();
  if (!postInTeam_(postId, feedAllowedKeys_(account))) {
    return { err: 'Postingan tidak ditemukan' };
  }

  const profiles = socialUsers_(null);
  const rows = postComments_().getDataRange().getValues().slice(1)
    .filter(r => String(r[1]) == postId)
    .slice(-100)
    .map(r => {
      const profile = profiles[String(r[2]).toLowerCase()] || {};
      return {
        id: String(r[0]),
        username: String(r[2]),
        nama: profile.nama || String(r[2]),
        role: profile.role || '',
        photoUrl: profile.photoUrl || '',
        text: String(r[3]),
        ts: Number(r[4]) || 0
      };
    });
  return { rows: rows };
}

function addPostComment(t, postId, text) {
  const username = user_(t);
  const account = username && findUser_(username);
  if (!account) return { err: 'AUTH' };
  postId = String(postId || '').trim();
  text = String(text || '').trim();
  if (!text) return { err: 'Komentar tidak boleh kosong' };
  if (text.length > 500) return { err: 'Komentar maksimal 500 karakter' };
  if (!postInTeam_(postId, feedAllowedKeys_(account))) {
    return { err: 'Postingan tidak ditemukan' };
  }
  postComments_().appendRow([
    Utilities.getUuid(), postId, username, text, Date.now()
  ]);
  return { ok: 1 };
}


// ============================================================
// CHAT
// ============================================================

function conversationMatches_(row, type, target, username, visibleKeys) {
  const from = String(row[1] || '').toLowerCase();
  const to = String(row[2] || '').toLowerCase();
  if (type == 'global') {
    return to == 'global' && (!visibleKeys || !!visibleKeys[from]);
  }
  if (type == 'group') return to == ('group:' + target).toLowerCase();
  return (from == username.toLowerCase() && to == target.toLowerCase()) ||
    (from == target.toLowerCase() && to == username.toLowerCase());
}

function chatMessageObject_(row, rowNumber, profiles, type) {
  const from = String(row[1] || '');
  const profile = profiles[from.toLowerCase()] || {};
  const message = {
    id: String(row[0]),
    from: from,
    nama: profile.nama || from,
    role: profile.role || '',
    photoUrl: profile.photoUrl || '',
    text: String(row[3] || ''),
    ts: Number(row[4]) || 0,
    row: rowNumber
  };
  const attachment = chatAttachmentFromRow_(row);
  if (attachment) message.attachment = attachment;
  if (type == 'personal') message.to = String(row[2] || '');
  return message;
}

function chatThreadAnchor_(type, target, username) {
  const key = type == 'personal'
    ? chatThreadKey_('personal', username, target)
    : type + ':' + String(target);
  const summary = chatSummaryRows_();
  for (let i = summary.length - 1; i >= 0; i--) {
    if (String(summary[i][0]) != key) continue;
    const row = Number(summary[i][6]) || 0;
    if (row > 1) return row + 1;
  }
  return 0;
}

function conversationPage_(type, target, username, beforeRow, profiles, pageSize, visibleKeys) {
  const messages = messages_();
  const cursor = messages.getLastRow();
  const explicit = Number(beforeRow) > 1
    ? Math.min(cursor + 1, Math.floor(Number(beforeRow)))
    : 0;
  // Mulai dari baris pesan terakhir thread (ChatSummary) supaya riwayat
  // percakapan lama tidak perlu memindai seluruh sheet dari bawah.
  const anchor = explicit || chatThreadAnchor_(type, target, username);
  const before = anchor ? Math.min(cursor + 1, anchor) : cursor + 1;
  let end = before - 1;
  const found = [];
  const blockSize = 1000;
  const maxBlocks = 12;
  let blocks = 0;
  while (end >= 2 && found.length <= pageSize && blocks < maxBlocks) {
    const start = Math.max(2, end - blockSize + 1);
    const values = messages
      .getRange(start, 1, end - start + 1, 10).getValues();
    for (let i = values.length - 1; i >= 0; i--) {
      if (conversationMatches_(values[i], type, target, username, visibleKeys)) {
        found.push(chatMessageObject_(values[i], start + i, profiles, type));
        if (found.length > pageSize) break;
      }
    }
    end = start - 1;
    blocks++;
  }
  const hasMore = found.length > pageSize || end >= 2;
  const rows = found.slice(0, pageSize).reverse();
  return { rows: rows, cursor: cursor, hasMore: hasMore };
}

function chatSync(t, type, target, afterRow) {
  const ctx = callerContext_(t);
  if (!ctx) return { err: 'AUTH' };

  const username = ctx.username;
  const team = ctx.team;
  const visible = teamUserKeys_(team);

  type = String(type || '');
  target = String(target || '').trim();
  if (type == 'personal') {
    const peer = target && findUser_(target);
    if (!peer || target.toLowerCase() == username.toLowerCase() ||
        !canChatWith_(ctx.account, peer)) {
      return { err: 'Akun chat tidak ditemukan' };
    }
  } else if (type == 'group') {
    const group = chatGroups_().getDataRange().getValues().slice(1)
      .find(row => String(row[0]) == target);
    if (!group || teamKey_(chatGroupTeam_(group)) != ctx.teamKey) {
      return { err: 'Grup tidak ditemukan' };
    }
    if (groupMembers_(group).indexOf(String(username).toLowerCase()) < 0) {
      return { err: 'Anda bukan anggota grup ini' };
    }
  } else if (type != 'global') {
    return { err: 'Jenis chat tidak valid' };
  }

  const messages = messages_();
  const lastRow = messages.getLastRow();
  const cursor = Math.max(1, Math.floor(Number(afterRow) || 1));
  if (cursor >= lastRow) return { rows: [], cursor: lastRow };

  const start = Math.max(2, cursor + 1);
  const end = Math.min(lastRow, start + 999);
  const values = messages.getRange(start, 1, end - start + 1, 10).getValues();
  const profiles = socialUsers_(ctx.rootOrKepala ? null : team);
  const rows = [];
  values.forEach((row, index) => {
    if (conversationMatches_(row, type, target, username, visible)) {
      rows.push(chatMessageObject_(row, start + index, profiles, type));
    }
  });
  return { rows: rows, cursor: end, hasMore: end < lastRow };
}

function chatContacts(t) {

  const ctx = callerContext_(t);

  if (!ctx) return { err: 'AUTH' };

  const username = ctx.username;
  const contacts = {};

  users_().getDataRange().getValues().slice(1).forEach(r => {

    const other = String(r[0]);

    if (
      String(r[3]).toUpperCase() != 'Y' ||
      other.toLowerCase() == username.toLowerCase() ||
      !canChatWith_(ctx.account, r)
    ) return;

    contacts[other.toLowerCase()] = {
      username: other,
      nama: String(r[2] || other),
      role: effectiveRoleOfRow_(r),
      photoUrl: String(r[5] || ''),
      bio: String(r[7] || ''),
      wa: String(r[8] || ''),
      lastText: '',
      lastTs: 0,
      lastFrom: ''
    };

  });

  chatSummaryRows_().forEach(r => {
    if (String(r[1]) != 'personal') return;
    const key = String(r[0]);
    const match = key.slice('personal:'.length).split('|');
    if (match.length != 2) return;
    const other = match[0] == username.toLowerCase() ? match[1] :
      match[1] == username.toLowerCase() ? match[0] : '';
    const contact = contacts[other];
    if (!contact) return;
    contact.lastText = String(r[3] || '');
    contact.lastTs = Number(r[4]) || 0;
    contact.lastFrom = String(r[5] || '');
  });

  return {
    rows: Object.keys(contacts)
      .map(k => contacts[k])
      .sort((a, b) => b.lastTs - a.lastTs || a.nama.localeCompare(b.nama))
  };
}


function chatHistory(t, peer, beforeRow) {

  const ctx = callerContext_(t);

  if (!ctx) return { err: 'AUTH' };

  const username = ctx.username;
  const profiles = socialUsers_(ctx.rootOrKepala ? null : ctx.team);

  peer = String(peer || '').trim();
  const peerRow = peer && findUser_(peer);

  if (
    !peer ||
    peer.toLowerCase() == username.toLowerCase() ||
    !peerRow ||
    !canChatWith_(ctx.account, peerRow)
  ) return { err: 'Akun chat tidak ditemukan' };

  return conversationPage_(
    'personal', peer, username, beforeRow, profiles, 50
  );
}


function chatSearch(t, type, target, query) {

  const ctx = callerContext_(t);

  if (!ctx) return { err: 'AUTH' };

  const username = ctx.username;
  const team = ctx.team;
  const visible = teamUserKeys_(team);

  type = String(type || '');
  target = String(target || '').trim();

  if (type == 'personal') {
    const peer = target && findUser_(target);
    if (!peer || target.toLowerCase() == username.toLowerCase() ||
        !canChatWith_(ctx.account, peer)) {
      return { err: 'Akun chat tidak ditemukan' };
    }
  } else if (type == 'group') {
    const group = chatGroups_().getDataRange().getValues().slice(1)
      .find(row => String(row[0]) == target);
    if (!group || teamKey_(chatGroupTeam_(group)) != ctx.teamKey) {
      return { err: 'Grup tidak ditemukan' };
    }
    if (groupMembers_(group).indexOf(String(username).toLowerCase()) < 0) {
      return { err: 'Anda bukan anggota grup ini' };
    }
  } else if (type != 'global') {
    return { err: 'Jenis chat tidak valid' };
  }

  query = String(query || '').trim().toLowerCase();
  if (query.length < 2) return { err: 'Kata kunci minimal 2 karakter' };
  if (query.length > 60) query = query.slice(0, 60);

  const messages = messages_();
  const cursor = messages.getLastRow();
  const profiles = socialUsers_(ctx.rootOrKepala ? null : team);
  const limit = 60;
  const rows = [];
  const blockSize = 1000;
  const maxBlocks = 12;
  let end = cursor;
  let blocks = 0;

  while (end >= 2 && rows.length < limit && blocks < maxBlocks) {
    const start = Math.max(2, end - blockSize + 1);
    const values = messages
      .getRange(start, 1, end - start + 1, 10).getValues();
    for (let i = values.length - 1; i >= 0; i--) {
      const row = values[i];
      if (!conversationMatches_(row, type, target, username, visible)) continue;
      const text = String(row[3] || '').toLowerCase();
      const fileName = String(row[7] || '').toLowerCase();
      if (text.indexOf(query) < 0 && fileName.indexOf(query) < 0) continue;
      rows.push(chatMessageObject_(row, start + i, profiles, type));
      if (rows.length >= limit) break;
    }
    end = start - 1;
    blocks++;
  }

  return {
    rows: rows,
    cursor: cursor,
    limited: rows.length >= limit
  };
}


function sendChat(t, peer, text, attachment) {
  const ctx = callerContext_(t);

  if (!ctx) return { err: 'AUTH' };

  const username = ctx.username;

  peer = String(peer || '').trim();
  const peerRow = peer && findUser_(peer);

  if (
    !peer ||
    peer.toLowerCase() == username.toLowerCase() ||
    !peerRow ||
    !canChatWith_(ctx.account, peerRow)
  ) return { err: 'Akun chat tidak ditemukan' };

  text = String(text || '').trim();
  const attach = chatAttachmentInput_(attachment);

  if (!text && !attach) return { err: 'Pesan tidak boleh kosong' };

  if (text.length > 1000) return { err: 'Pesan maksimal 1000 karakter' };

  const preview = text || chatAttachmentPreview_(attach);

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);

  try {

    const messages = messages_();
    const ts = Date.now();
    messages.appendRow([
      Utilities.getUuid(),
      username,
      peer,
      text,
      ts,
      attach ? attach.kind : '',
      attach ? attach.id : '',
      attach ? attach.name : '',
      attach ? attach.mime : '',
      attach ? attach.size : ''
    ]);
    updateChatSummary_('personal', peer, username, preview, ts, messages.getLastRow());

  } finally {

    lock.releaseLock();

  }

  const senderName = chatSenderName_(username);
  pushQuiet_(() => pushToUsers_([peer], {
    title: senderName,
    body: preview,
    url: './index.html#chat=personal:' + encodeURIComponent(username),
    tag: 'tpfx-dm-' + String(username).toLowerCase()
  }));

  return { ok: 1 };
}


// ============================================================
// CHAT GRUP
// ============================================================

function groupMembers_(row) {
  const members = JSON.parse(String(row[3] || '[]'));
  if (!Array.isArray(members)) throw new Error('Daftar anggota grup tidak valid.');
  return members.map(name => String(name).toLowerCase());
}


function chatGroups(t) {

  const ctx = callerContext_(t);

  if (!ctx) return { err: 'AUTH' };

  const username = ctx.username;
  const teams = teamMap_();
  const lastMessages = {};
  chatSummaryRows_().forEach(r => {
    if (String(r[1]) != 'group') return;
    lastMessages[String(r[2])] = {
      text: String(r[3] || ''),
      ts: Number(r[4]) || 0,
      from: String(r[5] || '')
    };
  });

  const rows = chatGroups_().getDataRange().getValues().slice(1)
    .filter(r =>
      teamKey_(chatGroupTeam_(r, teams)) == ctx.teamKey &&
      groupMembers_(r).indexOf(String(username).toLowerCase()) >= 0
    )
    .map(r => {
      const id = String(r[0]);
      const members = groupMembers_(r);
      const last = lastMessages[id] || {};
      return {
        id: id,
        name: String(r[1]),
        owner: String(r[2] || ''),
        team: chatGroupTeam_(r, teams),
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

  const ctx = callerContext_(t);

  if (!ctx) return { err: 'AUTH' };

  const username = ctx.username;

  name = String(name || '').trim();

  if (!name) return { err: 'Nama grup tidak boleh kosong' };
  if (name.length > 60) return { err: 'Nama grup maksimal 60 karakter' };
  if (!Array.isArray(selectedMembers)) return { err: 'Daftar anggota grup tidak valid' };

  const active = {};

  users_().getDataRange().getValues().slice(1).forEach(r => {
    if (String(r[3]).toUpperCase() == 'Y' && accountInTeam_(r, ctx.team)) {
      active[String(r[0]).toLowerCase()] = String(r[0]);
    }
  });

  const members = [String(username)];

  selectedMembers.forEach(value => {
    const key = String(value || '').trim().toLowerCase();
    if (!key || key == String(username).toLowerCase()) return;
    if (!active[key]) throw new Error('Anggota grup tidak aktif atau beda tim: ' + key);
    if (members.map(x => x.toLowerCase()).indexOf(key) < 0) members.push(active[key]);
  });

  if (members.length < 2) return { err: 'Pilih minimal satu anggota lain untuk grup' };
  if (members.length > 50) return { err: 'Grup maksimal 50 anggota' };

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);

  try {

    const id = Utilities.getUuid();

    chatGroups_().appendRow([
      id, name, username, JSON.stringify(members), Date.now(), ctx.team
    ]);

    return { ok: 1, groupId: id };

  } finally {

    lock.releaseLock();

  }
}


function groupHistory(t, groupId, beforeRow) {

  const ctx = callerContext_(t);

  if (!ctx) return { err: 'AUTH' };

  const username = ctx.username;

  groupId = String(groupId || '').trim();

  const group = chatGroups_().getDataRange().getValues().slice(1)
    .find(r => String(r[0]) == groupId);

  if (!group || teamKey_(chatGroupTeam_(group)) != ctx.teamKey) {
    return { err: 'Grup tidak ditemukan' };
  }

  if (groupMembers_(group).indexOf(String(username).toLowerCase()) < 0) {
    return { err: 'Anda bukan anggota grup ini' };
  }

  return conversationPage_(
    'group', groupId, username, beforeRow, socialUsers_(ctx.team), 50
  );
}


function sendGroupChat(t, groupId, text, attachment) {

  const ctx = callerContext_(t);

  if (!ctx) return { err: 'AUTH' };

  const username = ctx.username;

  groupId = String(groupId || '').trim();

  const group = chatGroups_().getDataRange().getValues().slice(1)
    .find(r => String(r[0]) == groupId);

  if (!group || teamKey_(chatGroupTeam_(group)) != ctx.teamKey) {
    return { err: 'Grup tidak ditemukan' };
  }

  if (groupMembers_(group).indexOf(String(username).toLowerCase()) < 0) {
    return { err: 'Anda bukan anggota grup ini' };
  }

  text = String(text || '').trim();
  const attach = chatAttachmentInput_(attachment);

  if (!text && !attach) return { err: 'Pesan tidak boleh kosong' };
  if (text.length > 1000) return { err: 'Pesan maksimal 1000 karakter' };

  const preview = text || chatAttachmentPreview_(attach);

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);

  try {

    const messages = messages_();
    const ts = Date.now();
    messages.appendRow([
      Utilities.getUuid(), username, 'group:' + groupId, text, ts,
      attach ? attach.kind : '',
      attach ? attach.id : '',
      attach ? attach.name : '',
      attach ? attach.mime : '',
      attach ? attach.size : ''
    ]);
    updateChatSummary_('group', groupId, username, preview, ts, messages.getLastRow());

  } finally {

    lock.releaseLock();

  }

  const senderName = chatSenderName_(username);
  const groupName = String(group[1] || 'Grup');
  const recipients = groupMembers_(group)
    .filter(name => name != String(username).toLowerCase());
  pushQuiet_(() => pushToUsers_(recipients, {
    title: senderName + ' · ' + groupName,
    body: preview,
    url: './index.html#chat=group:' + encodeURIComponent(groupId),
    tag: 'tpfx-group-' + groupId
  }));

  return { ok: 1 };
}

function deleteChatGroup(t, groupId) {
  const ctx = callerContext_(t);
  if (!ctx) return { err: 'AUTH' };
  const username = ctx.username;
  groupId = String(groupId || '').trim();
  if (!groupId) return { err: 'ID grup tidak valid' };

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const groups = chatGroups_();
    const rows = groups.getDataRange().getValues();
    const index = rows.findIndex((r, i) => i > 0 && String(r[0]) == groupId);
    if (index < 1 || teamKey_(chatGroupTeam_(rows[index])) != ctx.teamKey) {
      return { err: 'Grup tidak ditemukan' };
    }
    const owner = String(rows[index][2] || '');
    if (owner.toLowerCase() != String(username).toLowerCase() &&
        !['BM', 'DM'].includes(ctx.role) &&
        !ctx.rootOrKepala) {
      return { err: 'Hanya pembuat grup atau BM/DM/Kepala Cabang yang dapat menghapus grup' };
    }

    const messages = messages_();
    const messageRows = messages.getDataRange().getValues();
    for (let i = messageRows.length - 1; i >= 1; i--) {
      if (String(messageRows[i][2]) == 'group:' + groupId) {
        redactMessageRow_(messages, i + 1);
      }
    }
    deleteChatSummary_('group', groupId, groupId);
    groups.deleteRow(index + 1);
  } finally {
    lock.releaseLock();
  }
  return { ok: 1 };
}

function globalChatHistory(t, unusedTarget, beforeRow) {
  const ctx = callerContext_(t);
  if (!ctx) return { err: 'AUTH' };

  return conversationPage_(
    'global', 'global', ctx.username, beforeRow, socialUsers_(ctx.team), 50,
    teamUserKeys_(ctx.team)
  );
}

function sendGlobalChat(t, unusedTarget, text, attachment) {
  const ctx = callerContext_(t);
  if (!ctx) return { err: 'AUTH' };
  const username = ctx.username;

  text = String(text || '').trim();
  const attach = chatAttachmentInput_(attachment);

  if (!text && !attach) return { err: 'Pesan tidak boleh kosong' };
  if (text.length > 1000) return { err: 'Pesan maksimal 1000 karakter' };

  const preview = text || chatAttachmentPreview_(attach);

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const messages = messages_();
    const ts = Date.now();
    messages.appendRow([
      Utilities.getUuid(), username, 'global', text, ts,
      attach ? attach.kind : '',
      attach ? attach.id : '',
      attach ? attach.name : '',
      attach ? attach.mime : '',
      attach ? attach.size : ''
    ]);
    updateChatSummary_('global', 'global', username, preview, ts, messages.getLastRow());
  } finally {
    lock.releaseLock();
  }

  const senderName = chatSenderName_(username);
  const recipients = teamRecipients_(ctx.team)
    .filter(name => name && name.toLowerCase() != String(username).toLowerCase());
  pushQuiet_(() => pushToUsers_(recipients, {
    title: senderName + ' · Grup Global',
    body: preview,
    url: './index.html#chat=global',
    tag: 'tpfx-global'
  }));

  return { ok: 1 };
}


// Ringkasan chat personal + grup dalam satu request (untuk notifikasi browser).
// lastFrom dipakai frontend untuk membedakan pesan masuk dari pesan sendiri.

function chatNotificationSummary(t) {

  const ctx = callerContext_(t);

  if (!ctx) return { err: 'AUTH' };

  const userKey = String(ctx.username).toLowerCase();
  const profiles = socialUsers_(ctx.team);
  const teamKeys = teamUserKeys_(ctx.team);
  const teams = teamMap_();

  const contacts = {};

  users_().getDataRange().getValues().slice(1).forEach(r => {

    const peer = String(r[0] || '');

    if (String(r[3]).toUpperCase() != 'Y' || peer.toLowerCase() == userKey) return;
    if (!accountInTeam_(r, ctx.team)) return;

    contacts[peer.toLowerCase()] = {
      username: peer,
      nama: profiles[peer.toLowerCase()].nama || peer,
      role: profiles[peer.toLowerCase()].role || 'BDO',
      photoUrl: profiles[peer.toLowerCase()].photoUrl || '',
      bio: profiles[peer.toLowerCase()].bio || '',
      wa: profiles[peer.toLowerCase()].wa || '',
      lastText: '',
      lastTs: 0,
      lastFrom: ''
    };

  });

  const groups = {};

  chatGroups_().getDataRange().getValues().slice(1).forEach(r => {

    const id = String(r[0]);
    const members = groupMembers_(r);

    if (members.indexOf(userKey) < 0) return;
    if (teamKey_(chatGroupTeam_(r, teams)) != ctx.teamKey) return;

    groups[id] = {
      id: id,
      name: String(r[1]),
      owner: String(r[2] || ''),
      memberCount: members.length,
      lastText: '',
      lastTs: 0,
      lastFrom: ''
    };

  });

  const global = {
    id: 'global',
    lastText: '',
    lastTs: 0,
    lastFrom: ''
  };

  chatSummaryRows_().forEach(r => {
    const type = String(r[1] || '');
    const target = String(r[2] || '');
    const from = String(r[5] || '');
    if (type == 'global') {
      if (teamKeys[String(from || '').toLowerCase()]) {
        global.lastText = String(r[3] || '');
        global.lastTs = Number(r[4]) || 0;
        global.lastFrom = from;
      }
    } else if (type == 'group') {
      const group = groups[target];
      if (group) {
        group.lastText = String(r[3] || '');
        group.lastTs = Number(r[4]) || 0;
        group.lastFrom = from;
      }
    } else if (type == 'personal') {
      const match = String(r[0]).slice('personal:'.length).split('|');
      const peer = match[0] == userKey ? match[1] :
        match[1] == userKey ? match[0] : '';
      const contact = contacts[peer];
      if (contact) {
        contact.lastText = String(r[3] || '');
        contact.lastTs = Number(r[4]) || 0;
        contact.lastFrom = from;
      }
    }
  });

  return {
    contacts: Object.keys(contacts).map(key => contacts[key])
      .sort((a, b) => b.lastTs - a.lastTs || a.nama.localeCompare(b.nama)),
    groups: Object.keys(groups).map(key => groups[key])
      .sort((a, b) => b.lastTs - a.lastTs || a.name.localeCompare(b.name)),
    global: global,
    story: latestTeamStory_(ctx),
    announcement: latestAnnouncement_(ctx)
  };
}


// Pengumuman manajemen terbaru yang terlihat oleh pemanggil, untuk notifikasi
// saat aplikasi terbuka (pelengkap web push ke semua bawahan).

function latestAnnouncement_(ctx) {
  const allowed = feedAllowedKeys_(ctx.account);
  const rows = postData_(100, allowed);
  const profiles = socialUsers_(null);
  const me = String(ctx.username || '').toLowerCase();
  let latest = null;
  rows.forEach(post => {
    const author = String(post.username || '');
    if (author.toLowerCase() == me) return;
    const profile = profiles[author.toLowerCase()] || {};
    const role = normalizeRole_(profile.role);
    if (!isAnnouncementAuthor_(author, role)) return;
    const ts = Number(post.ts) || 0;
    if (!latest || ts > latest.ts) {
      latest = {
        id: String(post.id),
        username: author,
        nama: post.nama || profile.nama || author,
        role: role,
        text: String(post.text || ''),
        ts: ts,
        imageUrl: String(post.imageUrl || '')
      };
    }
  });
  return latest;
}


// Story terbaru yang terlihat oleh pemanggil, untuk notifikasi saat aplikasi terbuka.

function latestTeamStory_(ctx) {
  const sheet = stories_();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return null;
  const start = Math.max(2, lastRow - 39);
  const values = sheet.getRange(start, 1, lastRow - start + 1, 11).getValues();
  const visible = socialUsers_(ctx.rootOrKepala ? null : ctx.team);
  const now = Date.now();
  const me = String(ctx.username || '').toLowerCase();
  let newest = null;
  values.forEach(row => {
    const author = String(row[1] || '').toLowerCase();
    if (!author || author == me || !visible[author]) return;
    if ((Number(row[10]) || 0) <= now) return;
    if (!newest || (Number(row[9]) || 0) > newest.ts) {
      newest = {
        id: String(row[0]),
        username: String(row[1]),
        nama: String(row[2] || author),
        ts: Number(row[9]) || 0
      };
    }
  });
  return newest;
}


// ============================================================
// NOTIFIKASI HP (WEB PUSH)
// ============================================================
// Pengiriman push dilakukan oleh relay Vercel (/api/push) karena Apps Script
// tidak dapat menandatangani VAPID/ES256. Apps Script hanya menyimpan
// langganan dan meneruskan permintaan dengan secret.
//
// Sekali saja, jalankan dari editor Apps Script:
//   setPushConfig('SECRET_DARI_VERCEL', 'https://domain-anda.vercel.app')

const PUSH_SECRET_PROP = 'PUSH_RELAY_SECRET';
const PUSH_ORIGIN_PROP = 'PUSH_APP_ORIGIN';
const PUSH_CONTACT_PROP = 'PUSH_CONTACT';
const PUSH_MAX_SUBS_PER_USER = 10;

function pushSubs_() {
  return sheetEnsure_('PushSubs', [
    'endpoint', 'p256dh', 'auth', 'username', 'origin', 'ua', 'ts'
  ]);
}

function setPushConfig(secret, appOrigin, contact) {
  secret = String(secret || '').trim();
  appOrigin = String(appOrigin || '').trim().replace(/\/+$/, '');
  if (secret.length < 16) {
    throw new Error('Secret minimal 16 karakter.');
  }
  if (!/^https:\/\/[a-z0-9.-]+$/i.test(appOrigin)) {
    throw new Error('Origin harus https://domain tanpa path.');
  }
  const props = PropertiesService.getScriptProperties();
  props.setProperty(PUSH_SECRET_PROP, secret);
  props.setProperty(PUSH_ORIGIN_PROP, appOrigin);
  props.setProperty(
    PUSH_CONTACT_PROP,
    String(contact || '').trim() ||
      ('mailto:admin@' + appOrigin.replace(/^https:\/\//i, ''))
  );
  return { ok: 1, origin: appOrigin };
}

function pushConfig(t) {
  const username = user_(t);
  if (!username) return { err: 'AUTH' };
  const props = PropertiesService.getScriptProperties();
  return {
    enabled: !!(props.getProperty(PUSH_SECRET_PROP) && props.getProperty(PUSH_ORIGIN_PROP)),
    origin: String(props.getProperty(PUSH_ORIGIN_PROP) || '')
  };
}

function subscribePush(t, json) {
  const username = user_(t);
  if (!username) return { err: 'AUTH' };

  let sub;
  try {
    sub = JSON.parse(String(json || ''));
  } catch (e) {
    return { err: 'Langganan push tidak valid' };
  }

  const endpoint = String(sub && sub.endpoint || '');
  if (!/^https:\/\/\S+$/.test(endpoint) || endpoint.length > 500) {
    return { err: 'Endpoint push tidak valid' };
  }

  const keys = (sub && sub.keys) || {};
  const p256dh = String(keys.p256dh || '');
  const auth = String(keys.auth || '');
  if (!p256dh || !auth || p256dh.length > 200 || auth.length > 100) {
    return { err: 'Kunci langganan push tidak lengkap' };
  }

  const props = PropertiesService.getScriptProperties();
  const origin = String(props.getProperty(PUSH_ORIGIN_PROP) || '');
  if (!origin) return { err: 'Push belum dikonfigurasi manager' };

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);

  try {
    const sheet = pushSubs_();
    const rows = sheet.getDataRange().getValues();
    const userKey = String(username).toLowerCase();

    // Satu endpoint hanya boleh muncul sekali; baris lama dengan endpoint yang
    // sama (milik akun ini maupun akun lain di perangkat yang sama) diganti.
    const staleRows = [];
    const mine = [];
    for (let i = rows.length - 1; i >= 1; i--) {
      if (String(rows[i][0]) == endpoint) {
        staleRows.push(i + 1);
      } else if (String(rows[i][3] || '').toLowerCase() == userKey) {
        mine.push({ row: i + 1, ts: Number(rows[i][6]) || 0 });
      }
    }
    staleRows.sort((a, b) => b - a).forEach(row => sheet.deleteRow(row));

    // Sisakan ruang untuk langganan baru, buang yang paling lama lebih dulu.
    // Baris dihapus dari nomor terbesar agar nomor baris lain tidak bergeser.
    mine.sort((a, b) => (a.ts - b.ts) || (a.row - b.row));
    const excess = mine.length - (PUSH_MAX_SUBS_PER_USER - 1);
    if (excess > 0) {
      mine.slice(0, excess)
        .sort((a, b) => b.row - a.row)
        .forEach(item => sheet.deleteRow(item.row));
    }

    sheet.appendRow([
      endpoint,
      p256dh,
      auth,
      username,
      origin,
      String(sub.userAgent || sub.ua || '').slice(0, 200),
      Date.now()
    ]);

    return { ok: 1 };
  } catch (e) {
    throw storageError_(e);
  } finally {
    lock.releaseLock();
  }
}

function unsubscribePush(t, endpoint) {
  const username = user_(t);
  if (!username) return { err: 'AUTH' };
  endpoint = String(endpoint || '');
  if (!endpoint) return { err: 'Endpoint push tidak valid' };

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = pushSubs_();
    const rows = sheet.getDataRange().getValues();
    for (let i = rows.length - 1; i >= 1; i--) {
      if (String(rows[i][0]) != endpoint) continue;
      if (String(rows[i][3]).toLowerCase() != String(username).toLowerCase()) continue;
      sheet.deleteRow(i + 1);
    }
  } finally {
    lock.releaseLock();
  }
  return { ok: 1 };
}

function removePushEndpoints_(endpoints) {
  if (!endpoints || !endpoints.length) return 0;
  const wanted = {};
  endpoints.forEach(value => {
    const key = String(value || '');
    if (key) wanted[key] = true;
  });
  const sheet = pushSubs_();
  const rows = sheet.getDataRange().getValues();
  let removed = 0;
  for (let i = rows.length - 1; i >= 1; i--) {
    if (!wanted[String(rows[i][0])]) continue;
    sheet.deleteRow(i + 1);
    removed++;
  }
  return removed;
}

function chatSenderName_(username) {
  const account = findUser_(username);
  return String((account && account[2]) || username || 'Anggota TPFX');
}

function pushQuiet_(fn) {
  try {
    fn();
  } catch (e) {
    console.error('Notifikasi push gagal:', e);
  }
}

function pushToUsers_(usernames, note) {
  const props = PropertiesService.getScriptProperties();
  const secret = String(props.getProperty(PUSH_SECRET_PROP) || '');
  const origin = String(props.getProperty(PUSH_ORIGIN_PROP) || '');
  if (!secret || !origin || !usernames || !usernames.length) {
    return { sent: 0, failed: 0, subscriptions: 0 };
  }

  const wanted = {};
  usernames.forEach(name => {
    const key = String(name || '').toLowerCase();
    if (key) wanted[key] = true;
  });

  const subs = [];
  const seen = {};
  pushSubs_().getDataRange().getValues().slice(1).forEach(row => {
    const owner = String(row[3] || '').toLowerCase();
    if (!wanted[owner]) return;
    const endpoint = String(row[0] || '');
    const p256dh = String(row[1] || '');
    const auth = String(row[2] || '');
    if (!endpoint || !p256dh || !auth || seen[endpoint]) return;
    seen[endpoint] = true;
    subs.push({ endpoint: endpoint, keys: { p256dh: p256dh, auth: auth } });
  });

  if (!subs.length) return { sent: 0, failed: 0, subscriptions: 0 };

  const payload = {
    notification: {
      title: String(note.title || 'TPFX Workspace').slice(0, 90),
      body: String(note.body || '').slice(0, 180),
      url: String(note.url || './index.html').slice(0, 300),
      tag: String(note.tag || 'tpfx').slice(0, 60)
    },
    subs: subs.slice(0, 100)
  };

  let response;
  try {
    response = UrlFetchApp.fetch(origin + '/api/push', {
      method: 'post',
      contentType: 'application/json',
      headers: { 'x-push-secret': secret },
      payload: JSON.stringify(payload),
      muteHttpExceptions: true
    });
  } catch (e) {
    console.error('Relay push tidak dapat dihubungi:', e);
    return { sent: 0, failed: subs.length, subscriptions: subs.length };
  }

  let data = {};
  try {
    data = JSON.parse(response.getContentText());
  } catch (e) {}

  if (Array.isArray(data.gone) && data.gone.length) {
    try { removePushEndpoints_(data.gone); } catch (e) {}
  }

  return {
    sent: Number(data.sent) || 0,
    failed: Number(data.failed) || 0,
    subscriptions: subs.length
  };
}

function testPush(t) {
  const username = user_(t);
  if (!username) return { err: 'AUTH' };
  const result = pushToUsers_([username], {
    title: 'TPFX Workspace',
    body: 'Notifikasi HP aktif. Pesan baru akan muncul di sini.',
    url: './index.html#chat=global',
    tag: 'tpfx-test'
  });
  return { ok: 1, sent: result.sent, failed: result.failed, subscriptions: result.subscriptions };
}


// ============================================================
// PURGE DATA SOSIAL (dipanggil dari deleteUser)
// ============================================================

// Menghapus posting & pesan milik akun, mengeluarkan akun dari grup,
// dan menghapus grup yang tersisa kurang dari dua anggota.

function purgeSocialData_(username) {

  const key = String(username).toLowerCase();

  const posts = posts_();
  const postRows = posts.getDataRange().getValues();
  const ownedPostIds = {};
  postRows.slice(1).forEach(r => {
    if (String(r[1]).toLowerCase() == key) ownedPostIds[String(r[0])] = true;
  });

  for (let i = postRows.length - 1; i >= 1; i--) {
    if (String(postRows[i][1]).toLowerCase() == key) posts.deleteRow(i + 1);
  }

  [
    { sheet: postLikes_(), postColumn: 1, userColumn: 2 },
    { sheet: postPins_(), postColumn: 1, userColumn: 2 },
    { sheet: postComments_(), postColumn: 2, userColumn: 3 }
  ].forEach(item => {
    const values = item.sheet.getDataRange().getValues();
    for (let i = values.length - 1; i >= 1; i--) {
      const authoredByDeletedUser =
        String(values[i][item.userColumn - 1]).toLowerCase() == key;
      const attachedToDeletedPost =
        !!ownedPostIds[String(values[i][item.postColumn - 1])];
      if (authoredByDeletedUser || attachedToDeletedPost) {
        item.sheet.deleteRow(i + 1);
      }
    }
  });

  const stories = stories_();
  const storyRows = stories.getDataRange().getValues();
  for (let i = storyRows.length - 1; i >= 1; i--) {
    if (String(storyRows[i][1]).toLowerCase() != key) continue;
    const fileId = String(storyRows[i][5] || '').trim();
    stories.deleteRow(i + 1);
    if (/^[A-Za-z0-9_-]{10,}$/.test(fileId)) {
      try {
        DriveApp.getFileById(fileId).setTrashed(true);
      } catch (e) {}
    }
  }

  const signals = signals_();
  const signalRows = signals.getDataRange().getValues();
  for (let i = signalRows.length - 1; i >= 1; i--) {
    if (String(signalRows[i][1]).toLowerCase() == key ||
        String(signalRows[i][2]).toLowerCase() == key) {
      signals.deleteRow(i + 1);
    }
  }

  const messages = messages_();
  const messageRows = messages.getDataRange().getValues();

  for (let i = messageRows.length - 1; i >= 1; i--) {
    if (
      String(messageRows[i][1]).toLowerCase() == key ||
      String(messageRows[i][2]).toLowerCase() == key
    ) redactMessageRow_(messages, i + 1);
  }

  const groups = chatGroups_();
  const groupRows = groups.getDataRange().getValues();

  for (let i = groupRows.length - 1; i >= 1; i--) {

    const members = groupMembers_(groupRows[i]).filter(member => member != key);

    if (members.length < 2) {

      const groupId = 'group:' + String(groupRows[i][0]);
      const currentMessages = messages.getDataRange().getValues();

      for (let j = currentMessages.length - 1; j >= 1; j--) {
        if (String(currentMessages[j][2]) == groupId) {
          redactMessageRow_(messages, j + 1);
        }
      }

      groups.deleteRow(i + 1);

    } else {

      groups.getRange(i + 1, 4).setValue(JSON.stringify(members));

      if (String(groupRows[i][2]).toLowerCase() == key) {
        groups.getRange(i + 1, 3).setValue(members[0]);
      }

    }

  }

  rebuildChatSummary_();
}
// ============================================================
// PROFIL: BIO & NOMOR WHATSAPP
// ============================================================
// Bio (kolom 8) dan nomor WhatsApp (kolom 9) diisi sendiri oleh tiap akun.
// Nomor WhatsApp dipakai sebagai tautan fallback bila panggilan
// peer-to-peer di dalam aplikasi tidak tersambung.

function normalizeWa_(value) {
  const raw = String(value || '').replace(/[^\d+]/g, '');
  if (!raw) return '';
  let digits = raw.replace(/^\+/, '');
  if (/^0+/.test(digits)) digits = '62' + digits.replace(/^0+/, '');
  if (!/^\d+$/.test(digits)) return '';
  if (digits.length < 9 || digits.length > 15) return '';
  return digits;
}

function updateContactDetails(t, bio, wa) {
  const username = user_(t);
  const account = username && findUser_(username);
  if (!account) return { err: 'AUTH' };

  bio = String(bio == null ? (account[7] == null ? '' : account[7]) : bio)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 140);

  const waDigits = wa == null ? String(account[8] || '') : normalizeWa_(wa);
  if (String(wa || '').trim() && !waDigits) {
    return { err: 'Nomor WhatsApp tidak valid. Gunakan format 08xx atau +628xx.' };
  }

  const sheet = users_();
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    sheet.getRange(account.idx, 8, 1, 2).setValues([[bio, waDigits]]);
  } finally {
    lock.releaseLock();
  }

  touchSession_(t, username);
  return { ok: 1, bio: bio, wa: waDigits };
}


// ============================================================
// STORY (HILANG OTOMATIS SESUDAH 24 JAM)
// ============================================================

const STORY_TTL_MS = 24 * 60 * 60 * 1000;
const STORY_PER_USER_LIMIT = 10;
const STORY_TEXT_MAX = 200;
const STORY_CAPTION_MAX = 200;

function stories_() {
  const sh = sheetEnsure_('Stories', [
    'id', 'username', 'nama', 'kind', 'text',
    'fileId', 'fileName', 'mimeType', 'size', 'ts', 'expires', 'viewers'
  ]);
  // Kolom viewers dipakai daftar "dilihat oleh" seperti story WhatsApp.
  if (sh.getLastColumn() < 12) {
    sh.getRange(1, 12).setValue('viewers');
  }
  return sh;
}

function storyViewerList_(value) {
  return String(value || '')
    .split(',')
    .map(v => String(v || '').trim().toLowerCase())
    .filter(Boolean)
    .filter(function (v, i, all) { return all.indexOf(v) == i; })
    .slice(0, 200);
}

function viewStory(t, id) {
  const ctx = callerContext_(t);
  if (!ctx) return { err: 'AUTH' };

  id = String(id || '').trim();
  if (!id) return { err: 'Story tidak ditemukan' };

  const sheet = stories_();
  const values = sheet.getDataRange().getValues();
  const viewer = String(ctx.username || '').toLowerCase();

  for (let i = values.length - 1; i >= 1; i--) {
    if (String(values[i][0]) != id) continue;
    const author = String(values[i][1] || '').toLowerCase();
    // Story teks tidak punya statistik penonton, sama seperti di WhatsApp.
    if (String(values[i][3] || 'text') == 'text' || author == viewer) {
      return { ok: 1, views: storyViewerList_(values[i][11]).length };
    }
    const viewers = storyViewerList_(values[i][11]);
    if (viewers.indexOf(viewer) < 0) {
      viewers.push(viewer);
      sheet.getRange(i + 1, 12).setValue(viewers.join(','));
    }
    return { ok: 1, views: viewers.length };
  }

  return { err: 'Story tidak ditemukan' };
}

function storyFileAllowed_(kind, mime) {
  mime = String(mime || '').toLowerCase().split(';')[0].trim();
  if (kind == 'image') return /^image\/(?:jpeg|png|webp|gif)$/.test(mime);
  if (kind == 'video') return /^video\/(?:mp4|webm|quicktime|x-m4v|3gpp)$/.test(mime);
  return false;
}

function storyFileInput_(value, kind) {
  if (!value || typeof value != 'object') return null;
  const id = String(value.id || '').trim();
  if (!/^[A-Za-z0-9_-]{10,}$/.test(id)) return null;
  const mime = String(value.mime || '').toLowerCase().split(';')[0].trim();
  if (!storyFileAllowed_(kind, mime)) return null;
  return {
    id: id,
    mime: mime.slice(0, 120),
    name: String(value.name || 'Story')
      .replace(/[\r\n\t]+/g, ' ')
      .slice(0, 120) || 'Story',
    size: Math.max(0, Math.min(CHAT_FILE_MAX_BYTES, Number(value.size) || 0))
  };
}

function storyFileFromRow_(row) {
  const id = String(row[5] || '').trim();
  if (!/^[A-Za-z0-9_-]{10,}$/.test(id)) return null;
  const kind = String(row[3] || 'image');
  return {
    kind: kind,
    id: id,
    name: String(row[6] || 'Story'),
    mime: String(row[7] || ''),
    size: Number(row[8]) || 0,
    url: kind == 'video'
      ? 'https://drive.google.com/uc?export=download&id=' + id
      : 'https://drive.google.com/thumbnail?id=' + id + '&sz=w1600'
  };
}

function addStory(t, kind, text, file) {
  const ctx = callerContext_(t);
  if (!ctx) return { err: 'AUTH' };

  kind = String(kind || '').toLowerCase();
  if (['image', 'video', 'text'].indexOf(kind) < 0) {
    return { err: 'Jenis story tidak dikenal' };
  }

  text = String(text || '').replace(/[\r\n\t]{2,}/g, ' ').trim();
  const limit = kind == 'text' ? STORY_TEXT_MAX : STORY_CAPTION_MAX;
  if (text.length > limit) {
    return { err: 'Teks story maksimal ' + limit + ' karakter' };
  }
  if (kind == 'text' && !text) return { err: 'Teks story tidak boleh kosong' };

  let input = null;
  if (kind != 'text') {
    input = storyFileInput_(file, kind);
    if (!input) return { err: 'File story tidak valid atau formatnya tidak didukung' };
  }

  const sheet = stories_();
  const rows = sheet.getDataRange().getValues();
  const now = Date.now();
  const mine = rows.slice(1).filter(function (r) {
    return String(r[1] || '').toLowerCase() == ctx.username.toLowerCase() &&
      (Number(r[10]) || 0) > now;
  });
  if (mine.length >= STORY_PER_USER_LIMIT) {
    return { err: 'Maksimal ' + STORY_PER_USER_LIMIT + ' story aktif. Hapus story lama dulu.' };
  }

  const id = Utilities.getUuid();
  sheet.appendRow([
    id, ctx.username, String(ctx.account[2] || ctx.username), kind, text,
    input ? input.id : '', input ? input.name : '', input ? input.mime : '',
    input ? input.size : 0, now, now + STORY_TTL_MS, ''
  ]);

  const storyText = text || (kind == 'text' ? '' : (kind == 'video' ? 'Video baru' : 'Foto baru'));
  const recipients = teamRecipients_(ctx.team)
    .filter(name => name && name.toLowerCase() != ctx.username.toLowerCase());
  pushQuiet_(function () {
    pushToUsers_(recipients, {
      title: String(ctx.account[2] || ctx.username) + ' menambahkan story',
      body: storyText,
      url: './index.html#story=' + encodeURIComponent(ctx.username),
      tag: 'tpfx-story-' + id
    });
  });

  return {
    ok: 1,
    story: {
      id: id,
      username: ctx.username,
      nama: String(ctx.account[2] || ctx.username),
      kind: kind,
      text: text,
      file: input ? Object.assign({}, input, { type: kind }) : null,
      ts: now,
      expires: now + STORY_TTL_MS
    }
  };
}

function listStories(t) {
  const ctx = callerContext_(t);
  if (!ctx) return { err: 'AUTH' };

  const sheet = stories_();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return { rows: [] };

  const start = Math.max(2, lastRow - 1999);
  const values = sheet.getRange(start, 1, lastRow - start + 1, 12).getValues();
  const profiles = socialUsers_(ctx.rootOrKepala ? null : ctx.team);
  const now = Date.now();
  const expired = [];
  const stories = [];

  values.forEach(function (row, index) {
    const author = String(row[1] || '').toLowerCase();
    if (!author) return;
    if ((Number(row[10]) || 0) <= now) {
      expired.push({ row: start + index, id: String(row[5] || '') });
      return;
    }
    // Story hanya tampil untuk anggota tim yang sama (owner/Kepala Cabang melihat semua).
    if (!ctx.rootOrKepala && !profiles[author]) return;

    const profile = profiles[author] || {};
    const story = {
      id: String(row[0]),
      username: String(row[1]),
      nama: String(row[2] || profile.nama || row[1]),
      photoUrl: String(profile.photoUrl || ''),
      kind: String(row[3] || 'text'),
      text: String(row[4] || ''),
      file: storyFileFromRow_(row),
      ts: Number(row[9]) || 0,
      expires: Number(row[10]) || 0
    };
    // Daftar "dilihat oleh" hanya boleh dibaca pembuatnya, sama seperti WhatsApp.
    if (author == ctx.username.toLowerCase()) {
      story.viewers = storyViewerList_(row[11]);
    }
    stories.push(story);
  });

  for (let i = expired.length - 1; i >= 0; i--) {
    if (expired[i].id && /^[A-Za-z0-9_-]{10,}$/.test(expired[i].id)) {
      try {
        DriveApp.getFileById(expired[i].id).setTrashed(true);
      } catch (e) {}
    }
    try {
      sheet.deleteRow(expired[i].row);
    } catch (e) {}
  }

  return { rows: stories };
}

function deleteStory(t, id) {
  const ctx = callerContext_(t);
  if (!ctx) return { err: 'AUTH' };

  id = String(id || '').trim();
  if (!id) return { err: 'Story tidak ditemukan' };

  const sheet = stories_();
  const values = sheet.getDataRange().getValues();

  for (let i = values.length - 1; i >= 1; i--) {
    if (String(values[i][0]) != id) continue;
    const author = String(values[i][1] || '').toLowerCase();
    const isMine = author == ctx.username.toLowerCase();
    // Hanya pemilik story (atau owner/Kepala Cabang) yang boleh menghapus, seperti di WhatsApp.
    if (!isMine && !ctx.rootOrKepala) {
      return { err: 'Hanya pembuatnya yang dapat menghapus story ini' };
    }
    const fileId = String(values[i][5] || '').trim();
    sheet.deleteRow(i + 1);
    if (fileId && /^[A-Za-z0-9_-]{10,}$/.test(fileId)) {
      try {
        DriveApp.getFileById(fileId).setTrashed(true);
      } catch (e) {}
    }
    return { ok: 1 };
  }

  return { err: 'Story tidak ditemukan' };
}


// ============================================================
// SINYAL PANGGILAN (WebRTC suara & video di dalam aplikasi)
// ============================================================
// Baris sinyal terus ditambahkan; pembaca memakai kursor baris seperti
// chatSync sehingga tiap perangkat hanya menarik baris baru. Setiap pesan
// signaling hanya bisa dibaca oleh penerimanya (kolom to == akun saya).

const SIGNAL_MAX_PAYLOAD = 60000;
const SIGNAL_PRUNE_ROWS = 5000;
const SIGNAL_MAX_AGE_MS = 60 * 60 * 1000;
const SIGNAL_TYPES = [
  'invite', 'accept', 'decline', 'busy', 'offer', 'answer', 'hangup'
];
const RTC_ICE_PROP = 'RTC_ICE_SERVERS';
const RTC_DEFAULT_ICE_ = [
  {
    urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302']
  },
  {
    urls: [
      'turn:openrelay.metered.ca:80',
      'turn:openrelay.metered.ca:443?transport=tcp'
    ],
    username: 'openrelayproject',
    credential: 'openrelayproject'
  }
];

function signals_() {
  return sheetEnsure_('Signals', ['room', 'from', 'to', 'type', 'payload', 'ts']);
}

function signalRoomPartners_(room) {
  const values = signals_().getDataRange().getValues();
  for (let i = values.length - 1; i >= 1; i--) {
    if (String(values[i][0]) != room) continue;
    return [
      String(values[i][1] || '').toLowerCase(),
      String(values[i][2] || '').toLowerCase()
    ];
  }
  return null;
}

function sendSignal(t, room, to, type, payload) {
  const ctx = callerContext_(t);
  if (!ctx) return { err: 'AUTH' };

  room = String(room || '').trim();
  to = String(to || '').trim();
  type = String(type || '').toLowerCase();

  if (!/^[A-Za-z0-9_-]{6,64}$/.test(room)) return { err: 'Ruang panggilan tidak valid' };
  if (SIGNAL_TYPES.indexOf(type) < 0) return { err: 'Jenis sinyal tidak dikenal' };

  const peerRow = to && findUser_(to);
  if (!peerRow || to.toLowerCase() == ctx.username.toLowerCase() ||
      !canChatWith_(ctx.account, peerRow)) {
    return { err: 'Akun panggilan tidak ditemukan' };
  }

  const body = String(payload == null ? '' : payload);
  if (body.length > SIGNAL_MAX_PAYLOAD) return { err: 'Data sinyal terlalu besar' };

  const me = ctx.username.toLowerCase();
  const partners = signalRoomPartners_(room);
  if (partners) {
    const samePair = (partners[0] == me && partners[1] == to.toLowerCase()) ||
      (partners[1] == me && partners[0] == to.toLowerCase());
    if (!samePair || type == 'invite') {
      return { err: 'Ruang panggilan sudah dipakai percakapan lain' };
    }
  }

  const sheet = signals_();
  const ts = Date.now();
  sheet.appendRow([room, ctx.username, to, type, body, ts]);

  if (type == 'invite') {
    pushQuiet_(function () {
      pushToUsers_([to], {
        title: 'Panggilan masuk',
        body: String(ctx.account[2] || ctx.username) + ' menelepon Anda',
        url: './index.html#call=personal:' + ctx.username,
        tag: 'tpfx-call-' + room
      });
    });
  }

  return { ok: 1, ts: ts };
}

function pullSignals(t, afterRow, room) {
  const ctx = callerContext_(t);
  if (!ctx) return { err: 'AUTH' };

  const sheet = signals_();
  let lastRow = sheet.getLastRow();
  const wanted = String(room || '').trim();
  const me = ctx.username.toLowerCase();
  let cursor = Math.max(1, Math.floor(Number(afterRow) || 1));
  let pruned = 0;

  if (lastRow > SIGNAL_PRUNE_ROWS) {
    const cutoff = Date.now() - SIGNAL_MAX_AGE_MS;
    const times = sheet.getRange(2, 6, lastRow - 1, 1).getValues();
    let stop = 1;
    for (let i = 0; i < times.length; i++) {
      if ((Number(times[i][0]) || 0) > cutoff) break;
      stop = i + 2;
    }
    if (stop >= 2) {
      try {
        sheet.deleteRows(2, stop - 1);
        pruned = stop - 1;
        cursor = Math.max(1, cursor - pruned);
        lastRow = sheet.getLastRow();
      } catch (e) {}
    }
  }

  if (cursor >= lastRow) return { rows: [], cursor: lastRow, pruned: pruned };

  const start = cursor + 1;
  const end = Math.min(lastRow, start + 999);
  const values = sheet.getRange(start, 1, end - start + 1, 6).getValues();
  const rows = [];

  values.forEach(function (row, index) {
    if (String(row[2] || '').toLowerCase() != me) return;
    if (wanted && String(row[0]) != wanted) return;
    rows.push({
      row: start + index,
      room: String(row[0]),
      from: String(row[1] || ''),
      type: String(row[3] || ''),
      payload: String(row[4] || ''),
      ts: Number(row[5]) || 0
    });
  });

  return { rows: rows, cursor: end, pruned: pruned };
}

function callConfig(t) {
  const ctx = callerContext_(t);
  if (!ctx) return { err: 'AUTH' };

  let ice = RTC_DEFAULT_ICE_;
  const raw = String(
    PropertiesService.getScriptProperties().getProperty(RTC_ICE_PROP) || ''
  ).trim();
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length &&
          parsed.every(function (s) { return s && s.urls; })) {
        ice = parsed;
      }
    } catch (e) {}
  }

  return {
    ice: ice,
    ttlMs: SIGNAL_MAX_AGE_MS,
    wa: String(ctx.account[8] || '')
  };
}
