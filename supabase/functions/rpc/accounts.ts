// Akun, sesi, state aplikasi, profil, lokasi kerja, dan dashboard BM/DM.

import {
  allStates,
  canManageAccount,
  callerContext,
  createSession,
  findAnyUser,
  findUser,
  getProp,
  hashPassword,
  isRootManager,
  isKepalaCabang,
  isRootOrKepalaCabang,
  normalizeTeamName,
  parseState,
  passOk,
  pruneSessions,
  readStateJson,
  sessionUser,
  setProp,
  delProp,
  svc,
  teamKey,
  teamList,
  teamOf,
  touchSession,
  writeStateJson,
} from './core.ts';

const LOCATION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const LOCATION_FRESH_MS = 15 * 60 * 1000;

function activityTargetKey(username: string): string {
  return 'activity_target_' + String(username).toLowerCase();
}

// ============================================================
// LOGIN / LOGOUT / PASSWORD
// ============================================================

export async function login(u: string, pw: string) {
  const row = await findUser(String(u || '').trim());
  if (!row || !(await passOk(row, String(pw ?? '')))) return { err: 1 };

  if (String(row.password).indexOf('h:') !== 0) {
    await svc().from('users')
      .update({ password: await hashPassword(row.username, String(pw)) })
      .eq('username', row.username);
  }

  return { token: await createSession(row.username) };
}

export async function logout(t: string) {
  if (t) await svc().from('sessions').delete().eq('token', t);
  return { ok: 1 };
}

export async function ubahPassword(t: string, lama: string, baru: string) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'Sesi habis, login ulang' };
  if (!(await passOk(ctx.account, String(lama ?? '')))) return { err: 'Password lama salah' };
  if (String(baru ?? '').length < 6) return { err: 'Password baru minimal 6 karakter' };

  await svc().from('users')
    .update({ password: await hashPassword(ctx.account.username, String(baru)) })
    .eq('username', ctx.account.username);
  return { ok: 1 };
}

export async function checkSession(t: string) {
  const username = await sessionUser(t);
  const row = username ? await findUser(username) : null;
  if (!row) return { ok: 0 };
  return { ok: 1, user: row.username, nama: row.nama, role: String(row.role || 'BDO').toUpperCase() };
}

// ============================================================
// LOAD / SAVE STATE
// ============================================================

export async function loadState(t: string) {
  const username = await sessionUser(t);
  if (!username) return { err: 'AUTH' };
  await touchSession(t, username);

  const me = await findUser(username);
  if (!me) return { err: 'AUTH' };

  let state: Record<string, unknown> | null = null;
  try {
    const raw = await readStateJson(me.username);
    state = raw ? JSON.parse(raw) : null;
  } catch {
    return {
      err: 'Data akun tidak valid. Data belum dihapus. Hubungi admin untuk pemulihan data.',
    };
  }

  const override = await getProp(activityTargetKey(me.username));
  const root = await isRootManager(me.username);

  return {
    state,
    name: me.nama,
    user: me.username,
    role: String(me.role || 'BDO').toUpperCase(),
    team: teamOf(me),
    root,
    teams: root ? await teamList() : [],
    target: override === null ? ((state && (state.target as number)) || 10) : Number(override),
    photoUrl: String(me.photo_url || ''),
    bio: String(me.bio || ''),
    wa: String(me.wa || ''),
  };
}

export async function saveState(t: string, json: string) {
  const username = await sessionUser(t);
  if (!username) return { err: 'AUTH' };

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(String(json || ''));
  } catch {
    return { err: 'JSON data tidak valid. Data lama dipertahankan.' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { err: 'Format data tidak valid. Data lama dipertahankan.' };
  }

  await touchSession(t, username);

  // Override target dari BM/DM tidak boleh tertimpa state lama.
  const override = await getProp(activityTargetKey(username));
  if (override !== null) parsed.target = Number(override);

  const raw = JSON.stringify(parsed);
  if (raw.length > 5 * 1024 * 1024) {
    return { err: 'Data terlalu besar untuk disimpan. Hubungi admin.' };
  }

  await writeStateJson(username, raw);
  return { ok: 1 };
}

// ============================================================
// DASHBOARD BM / DM
// ============================================================

export async function dashboardDM(t: string) {
  const ctx = await callerContext(t);
  const rootOrKepala = await isRootOrKepalaCabang(ctx?.username || '');
  if (!ctx || (ctx.role !== 'DM' && ctx.role !== 'BM' && !rootOrKepala)) return { err: 1 };

  const { data, error } = await svc()
    .from('users')
    .select('username,nama,role,team,aktif')
    .eq('aktif', 'Y');
  if (error) throw new Error(error.message);

  const states = await allStates();
  const rows = [];
  for (const r of data ?? []) {
    const role = String(r.role || 'BDO').toUpperCase();
    if (role === 'BM' || role === 'DM') continue;
    if (!rootOrKepala && teamKey(r.team) !== ctx.teamKey) continue;

    let s: Record<string, unknown> = {};
    try {
      s = states[r.username] ? JSON.parse(states[r.username]) : {};
    } catch {
      s = {};
    }

    const override = await getProp(activityTargetKey(r.username));
    rows.push({
      user: r.username,
      nama: r.nama,
      team: teamOf(r as never),
      state: {
        target: override === null ? ((s.target as number) || 10) : Number(override),
        leads: s.leads || [],
        acts: s.acts || [],
      },
    });
  }

  return { rows };
}

// ============================================================
// LOKASI KERJA
// ============================================================

function locationNumber(value: unknown, min: number, max: number): number | null {
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return n;
}

export async function shareLocation(
  t: string,
  lat: unknown,
  lng: unknown,
  accuracy: unknown,
  address: unknown,
) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };

  const la = locationNumber(lat, -90, 90);
  const lo = locationNumber(lng, -180, 180);
  if (la === null || lo === null) return { err: 'Koordinat lokasi tidak valid' };

  const acc = locationNumber(accuracy, 0, 100000);
  const payload = {
    username: ctx.username,
    nama: String(ctx.account.nama || ctx.username),
    lat: la,
    lng: lo,
    accuracy: acc === null ? null : Math.round(acc),
    address: String(address || '').trim().slice(0, 180),
    ts: Date.now(),
  };

  const { error } = await svc().from('locations').upsert(payload, { onConflict: 'username' });
  if (error) throw new Error(error.message);
  return { ok: 1, ts: payload.ts };
}

export async function clearLocation(t: string) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };
  const { error } = await svc().from('locations').delete().eq('username', ctx.username);
  if (error) throw new Error(error.message);
  return { ok: 1 };
}

export async function teamLocations(t: string) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };
  const rootOrKepala = await isRootOrKepalaCabang(ctx.username);
  if (ctx.role !== 'BM' && ctx.role !== 'DM' && !rootOrKepala) {
    return { err: 'Hanya BM/DM/Kepala Cabang yang dapat melacak lokasi tim' };
  }

  const now = Date.now();
  const { data: locs, error: locErr } = await svc()
    .from('locations')
    .select('username,lat,lng,accuracy,address,ts');
  if (locErr) throw new Error(locErr.message);

  const stored: Record<string, { lat: number; lng: number; accuracy: number; address: string; ts: number }> = {};
  for (const r of locs ?? []) {
    const key = String(r.username || '').toLowerCase();
    const ts = Number(r.ts) || 0;
    if (!key || ts < now - LOCATION_MAX_AGE_MS) continue;
    stored[key] = {
      lat: Number(r.lat),
      lng: Number(r.lng),
      accuracy: Number(r.accuracy) || 0,
      address: String(r.address || ''),
      ts,
    };
  }

  const { data: users, error } = await svc()
    .from('users')
    .select('username,nama,role,team,photo_url,aktif')
    .eq('aktif', 'Y');
  if (error) throw new Error(error.message);

  const rows = (users ?? [])
    .filter((r) =>
      ['BM', 'DM'].indexOf(String(r.role || '').toUpperCase()) < 0 &&
      (rootOrKepala || teamKey(r.team) === ctx.teamKey)
    )
    .map((r) => {
      const loc = stored[String(r.username || '').toLowerCase()] || null;
      return {
        user: r.username,
        nama: String(r.nama || r.username),
        team: teamOf(r as never),
        photoUrl: String(r.photo_url || ''),
        lat: loc ? loc.lat : null,
        lng: loc ? loc.lng : null,
        accuracy: loc ? loc.accuracy : 0,
        address: loc ? loc.address : '',
        ts: loc ? loc.ts : 0,
        fresh: !!loc && now - loc.ts <= LOCATION_FRESH_MS,
      };
    });

  return { rows, ts: now };
}

// ============================================================
// MANAJEMEN AKUN (BM / DM)
// ============================================================

export async function listUsers(t: string) {
  const ctx = await callerContext(t);
  const rootOrKepala = await isRootOrKepalaCabang(ctx?.username || '');
  if (!ctx || (ctx.role !== 'BM' && ctx.role !== 'DM' && !rootOrKepala)) return { err: 1 };

  const { data, error } = await svc()
    .from('users')
    .select('username,nama,role,photo_url,team,aktif')
    .eq('aktif', 'Y');
  if (error) throw new Error(error.message);

  const rows = (data ?? [])
    .filter((r) => rootOrKepala || teamKey(r.team) === ctx.teamKey)
    .map((r) => ({
      username: String(r.username),
      nama: String(r.nama || ''),
      role: String(r.role || 'BDO').toUpperCase(),
      photoUrl: String(r.photo_url || ''),
      team: teamOf(r as never),
    }));

  return { rows };
}

export async function createUser(
  t: string,
  username: unknown,
  password: unknown,
  nama: unknown,
  role: unknown,
  team: unknown,
) {
  const ctx = await callerContext(t);
  const rootOrKepala = await isRootOrKepalaCabang(ctx?.username || '');
  if (!ctx || (ctx.role !== 'BM' && ctx.role !== 'DM' && !rootOrKepala)) return { err: 'Akses ditolak' };

  const uname = String(username || '').trim();
  const pass = String(password || '');
  const fullName = String(nama || '').trim();
  const roleName = String(role || 'BDO').toUpperCase();

  if (!uname || !fullName || !pass) return { err: 'Data akun belum lengkap' };
  if (!/^[a-zA-Z0-9._-]{3,30}$/.test(uname)) {
    return { err: 'Username 3-30 karakter: huruf, angka, titik, _ atau -' };
  }
  if (pass.length < 6) return { err: 'Password minimal 6 karakter' };
  if (!['BM', 'DM', 'BDO', 'SALES', 'KEPALA_CABANG'].includes(roleName)) return { err: 'Role tidak valid' };

  const teamName = rootOrKepala ? normalizeTeamName(team, ctx.team) : ctx.team;
  if (!teamName) {
    return { err: 'Nama tim 2-40 karakter: huruf, angka, spasi, titik, _ atau -' };
  }
  if (!rootOrKepala && teamKey(teamName) !== ctx.teamKey) {
    return { err: 'Anda hanya dapat membuat akun untuk tim sendiri' };
  }
  if (await findAnyUser(uname)) return { err: 'Username sudah digunakan' };

  const { error } = await svc().from('users').insert({
    username: uname,
    password: await hashPassword(uname, pass),
    nama: fullName,
    aktif: 'Y',
    role: roleName,
    photo_url: '',
    team: teamName,
    bio: '',
    wa: '',
  });
  if (error) {
    if (String(error.message).toLowerCase().includes('duplicate')) {
      return { err: 'Username sudah digunakan' };
    }
    throw new Error(error.message);
  }

  return { ok: 1, team: teamName };
}

export async function resetBDOPassword(t: string, username: unknown, newPassword: unknown) {
  const ctx = await callerContext(t);
  const rootOrKepala = await isRootOrKepalaCabang(ctx?.username || '');
  if (!ctx) return { err: 'AUTH' };
  if (ctx.role !== 'BM' && ctx.role !== 'DM' && !rootOrKepala) return { err: 'Akses ditolak' };

  const uname = String(username || '').trim();
  const pass = String(newPassword || '');
  if (!uname) return { err: 'Username BDO tidak valid' };
  if (pass.length < 6 || pass.length > 128) {
    return { err: 'Password harus terdiri dari 6 sampai 128 karakter' };
  }

  const target = await findUser(uname);
  if (!target || String(target.role).toUpperCase() !== 'BDO') {
    return { err: 'Akun BDO tidak ditemukan atau tidak aktif' };
  }
  if (!(await canManageAccount(ctx.account, target)) && !rootOrKepala) {
    return { err: 'Akun ini bukan anggota tim Anda' };
  }

  const { error } = await svc().from('users')
    .update({ password: await hashPassword(target.username, pass) })
    .eq('username', target.username);
  if (error) throw new Error(error.message);

  // Cabut semua sesi aktif akun tersebut.
  await svc().from('sessions').delete().eq('username', target.username);
  return { ok: 1 };
}

export async function updateBDOTarget(t: string, username: unknown, targetValue: unknown) {
  const ctx = await callerContext(t);
  const rootOrKepala = await isRootOrKepalaCabang(ctx?.username || '');
  if (!ctx) return { err: 'AUTH' };
  if (ctx.role !== 'BM' && ctx.role !== 'DM' && !rootOrKepala) return { err: 'Akses ditolak' };

  const uname = String(username || '').trim();
  const target = Number(targetValue);
  if (!uname) return { err: 'Username BDO tidak valid' };
  if (!Number.isInteger(target) || target < 1 || target > 1000) {
    return { err: 'Target harus bilangan bulat antara 1 sampai 1000' };
  }

  const account = await findUser(uname);
  if (!account || String(account.role).toUpperCase() !== 'BDO') {
    return { err: 'Akun BDO tidak ditemukan atau tidak aktif' };
  }
  if (!(await canManageAccount(ctx.account, account)) && !rootOrKepala) {
    return { err: 'Akun ini bukan anggota tim Anda' };
  }

  await setProp(activityTargetKey(account.username), String(target));
  return { ok: 1, target };
}

export async function updateProfile(t: string, nama: unknown) {
  const ctx = await callerContext(t);
  const rootOrKepala = await isRootOrKepalaCabang(ctx?.username || '');
  if (!ctx) return { err: 'AUTH' };
  if (ctx.role !== 'BM' && ctx.role !== 'DM' && !rootOrKepala) return { err: 'Akses ditolak' };

  const fullName = String(nama || '').trim();
  if (!fullName) return { err: 'Nama tidak boleh kosong' };
  if (fullName.length > 100) return { err: 'Nama maksimal 100 karakter' };

  const { error } = await svc().from('users')
    .update({ nama: fullName })
    .eq('username', ctx.username);
  if (error) throw new Error(error.message);
  return { ok: 1, nama: fullName };
}

function normalizeWa(value: unknown): string {
  const raw = String(value || '').replace(/[^\d+]/g, '');
  if (!raw) return '';
  let digits = raw.replace(/^\+/, '');
  if (/^0+/.test(digits)) digits = '62' + digits.replace(/^0+/, '');
  if (!/^\d+$/.test(digits)) return '';
  if (digits.length < 9 || digits.length > 15) return '';
  return digits;
}

// Bio dan nomor WhatsApp diisi sendiri oleh tiap akun.
export async function updateContactDetails(t: string, bio: unknown, wa: unknown) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };

  const nextBio = String(bio == null ? ctx.account.bio ?? '' : bio)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 140);

  const waDigits = wa == null ? String(ctx.account.wa || '') : normalizeWa(wa);
  if (String(wa || '').trim() && !waDigits) {
    return { err: 'Nomor WhatsApp tidak valid. Gunakan format 08xx atau +628xx.' };
  }

  const { error } = await svc().from('users')
    .update({ bio: nextBio, wa: waDigits })
    .eq('username', ctx.username);
  if (error) throw new Error(error.message);

  await touchSession(t, ctx.username);
  return { ok: 1, bio: nextBio, wa: waDigits };
}

export function validImageUrl(url: unknown): boolean {
  const value = String(url || '');
  if (/^https:\/\/drive\.google\.com\/(?:thumbnail\?id=[A-Za-z0-9_-]+&sz=w\d{1,4}|uc\?export=view&id=[A-Za-z0-9_-]+)$/i.test(value)) {
    return true;
  }
  return /^https:\/\/[a-z0-9-]+\.supabase\.co\/storage\/v1\/object\/public\/activity\/[A-Za-z0-9._-]+$/.test(value);
}

export async function updateProfilePhoto(t: string, photoUrl: unknown) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };

  const url = String(photoUrl || '').trim();
  if (!validImageUrl(url)) return { err: 'URL foto profil tidak valid' };

  const { error } = await svc().from('users')
    .update({ photo_url: url })
    .eq('username', ctx.username);
  if (error) throw new Error(error.message);
  return { ok: 1, photoUrl: url };
}

export async function deleteUser(t: string, username: unknown) {
  const ctx = await callerContext(t);
  const rootOrKepala = await isRootOrKepalaCabang(ctx?.username || '');
  if (!ctx) return { err: 'AUTH' };
  if (ctx.role !== 'BM' && ctx.role !== 'DM' && !rootOrKepala) return { err: 'Akses ditolak' };

  const uname = String(username || '').trim();
  if (!uname) return { err: 'Username akun tidak valid' };
  if (uname.toLowerCase() === ctx.username.toLowerCase()) {
    return { err: 'Akun yang sedang digunakan tidak dapat dihapus' };
  }

  const target = await findUser(uname);
  if (!target) return { err: 'Akun tidak ditemukan atau sudah dihapus' };
  if (!(await canManageAccount(ctx.account, target)) && !rootOrKepala) {
    return { err: 'Akun ini bukan anggota tim Anda' };
  }
  if ((await isRootManager(target.username)) && !rootOrKepala) {
    return { err: 'Akun owner tidak dapat dihapus' };
  }

  const key = target.username.toLowerCase();
  const s = svc();

  await s.from('sessions').delete().eq('username', target.username);
  await s.from('user_state').delete().eq('username', target.username);
  await s.from('stories').delete().eq('username', target.username);
  await s.from('locations').delete().eq('username', target.username);
  await s.from('push_subs').delete().eq('username', target.username);
  await s.from('messages').delete().eq('from_user', target.username);
  await s.from('messages').delete().eq('to_target', target.username);
  await s.from('chat_groups').delete().eq('owner', target.username);
  await s.from('posts').delete().eq('username', target.username);
  await s.from('post_likes').delete().eq('username', target.username);
  await s.from('post_pins').delete().eq('username', target.username);
  await s.from('post_comments').delete().eq('username', target.username);
  await delProp(activityTargetKey(key));
  await s.from('users').delete().eq('username', target.username);

  return { ok: 1 };
}

// ============================================================
// STATUS PENYIMPANAN (halaman database)
// ============================================================

export async function storageReport(t: string) {
  const ctx = await callerContext(t);
  const rootOrKepala = await isRootOrKepalaCabang(ctx?.username || '');
  if (!ctx || (ctx.role !== 'BM' && ctx.role !== 'DM' && !rootOrKepala)) return { err: 'Akses ditolak' };

  const s = svc();
  const count = async (table: string) => {
    const { count: n, error } = await s.from(table).select('*', { count: 'exact', head: true });
    if (error) throw new Error(error.message);
    return n ?? 0;
  };

  const [users, contacts, messages, posts, stories, sessions] = await Promise.all([
    count('users'),
    count('contacts'),
    count('messages'),
    count('posts'),
    count('stories'),
    count('sessions'),
  ]);

  return {
    ok: 1,
    backend: 'supabase',
    // Struktur ini menyesuaikan panel kapasitas lama di database.html.
    cellPercent: 0,
    allocatedCells: 0,
    cellLimit: 0,
    properties: { percent: 0, bytes: 0, limitBytes: 0, sessions, expiredSessions: 0 },
    drive: { available: false },
    sheets: [
      { name: 'users', rows: users },
      { name: 'contacts', rows: contacts },
      { name: 'messages', rows: messages },
      { name: 'posts', rows: posts },
      { name: 'stories', rows: stories },
    ],
    data: { rows: contacts },
    warnings: [],
  };
}

export async function storageCleanup(t: string) {
  const ctx = await callerContext(t);
  const rootOrKepala = await isRootOrKepalaCabang(ctx?.username || '');
  if (!ctx || (ctx.role !== 'BM' && ctx.role !== 'DM' && !rootOrKepala)) return { err: 'Akses ditolak' };

  const before = await svc().from('sessions').select('token', { count: 'exact', head: false })
    .lt('expires_at', Date.now());
  const removed = before.data?.length ?? 0;
  if (removed) {
    await svc().from('sessions').delete().lt('expires_at', Date.now());
  }
  await pruneSessions();

  return { ok: 1, data: { removed: 0 }, sessions: { removed }, trimmed: [] };
}

export { parseState as readParsedState };
