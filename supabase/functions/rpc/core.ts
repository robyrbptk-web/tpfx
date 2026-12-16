// Inti backend TPFX: koneksi Supabase, sesi, akun, dan helper tim.
// Semua handler memakai service role (tabel dikunci RLS tanpa policy).

import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';

export const DEFAULT_TEAM = 'TPFX';
export const SESSION_DAYS = 30;
export const SESSION_KEEP = 8;

export type UserRow = {
  username: string;
  password: string;
  nama: string;
  aktif: string;
  role: string;
  photo_url: string;
  team: string;
  bio: string;
  wa: string;
};

let client: SupabaseClient | null = null;

export function svc(): SupabaseClient {
  if (client) return client;
  const url = Deno.env.get('SUPABASE_URL') ?? '';
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!url || !key) throw new Error('SUPABASE_URL / SERVICE_ROLE_KEY belum diisi');
  client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { 'x-application-name': 'tpfx-rpc' } },
  });
  return client;
}

export function storagePublicUrl(bucket: string, path: string): string {
  const base = Deno.env.get('SUPABASE_URL') ?? '';
  return `${base}/storage/v1/object/public/${bucket}/${path}`;
}

// ============================================================
// PROPERTIES (pengganti PropertiesService)
// ============================================================

export async function getProp(key: string): Promise<string | null> {
  const { data, error } = await svc().from('props').select('value').eq('key', key).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? String(data.value ?? '') : null;
}

export async function setProp(key: string, value: string): Promise<void> {
  const { error } = await svc().from('props').upsert({ key, value: String(value) });
  if (error) throw new Error(error.message);
}

export async function delProp(key: string): Promise<void> {
  const { error } = await svc().from('props').delete().eq('key', key);
  if (error) throw new Error(error.message);
}

// ============================================================
// TIM
// ============================================================

export function teamLabel(value: unknown): string {
  const label = String(value == null ? '' : value).trim();
  return label || DEFAULT_TEAM;
}

export function teamKey(value: unknown): string {
  return teamLabel(value).toLowerCase();
}

export function teamOf(row: UserRow | null | undefined): string {
  return teamLabel(row && row.team);
}

export function normalizeTeamName(value: unknown, fallback?: string): string {
  const label = String(value == null ? '' : value).trim().replace(/\s+/g, ' ');
  if (!label) return teamLabel(fallback);
  if (!/^[A-Za-z0-9][A-Za-z0-9 ._-]{1,39}$/.test(label)) return '';
  return label;
}

export async function isRootManager(username: string): Promise<boolean> {
  const raw = (await getProp('TEAM_ROOT_USERS')) ?? 'kevin,roby';
  const key = String(username || '').toLowerCase();
  return raw.split(',').map((v) => v.trim().toLowerCase()).filter(Boolean).includes(key);
}

export async function isKepalaCabang(username: string): Promise<boolean> {
  // Cek role di tabel users
  const { data, error } = await svc()
    .from('users')
    .select('role')
    .ilike('username', username)
    .maybeSingle();
  if (error || !data) return false;
  return String(data.role || '').toUpperCase() === 'KEPALA_CABANG';
}

export async function isRootOrKepalaCabang(username: string): Promise<boolean> {
  return (await isRootManager(username)) || (await isKepalaCabang(username));
}

export function accountInTeam(account: UserRow | null, team: string): boolean {
  return !!account && teamKey(teamOf(account)) === teamKey(team);
}

export async function teamList(): Promise<string[]> {
  const { data, error } = await svc().from('users').select('team,aktif');
  if (error) throw new Error(error.message);
  const seen: Record<string, true> = {};
  const list: string[] = [];
  for (const row of data ?? []) {
    if (String(row.aktif).toUpperCase() !== 'Y') continue;
    const label = teamLabel(row.team);
    const key = teamKey(label);
    if (seen[key]) continue;
    seen[key] = true;
    list.push(label);
  }
  return list.sort((a, b) => a.localeCompare(b));
}

export async function teamUserKeys(team: string): Promise<Record<string, true>> {
  const wanted = teamKey(team);
  const { data, error } = await svc().from('users').select('username,aktif,team');
  if (error) throw new Error(error.message);
  const keys: Record<string, true> = {};
  for (const row of data ?? []) {
    if (String(row.aktif).toUpperCase() !== 'Y') continue;
    if (teamKey(row.team) !== wanted) continue;
    const key = String(row.username || '').toLowerCase();
    if (key) keys[key] = true;
  }
  return keys;
}

export async function teamRecipients(team: string): Promise<string[]> {
  const wanted = teamKey(team);
  const { data, error } = await svc().from('users').select('username,aktif,team');
  if (error) throw new Error(error.message);
  const names: string[] = [];
  for (const row of data ?? []) {
    if (String(row.aktif).toUpperCase() !== 'Y') continue;
    if (teamKey(row.team) !== wanted) continue;
    if (row.username) names.push(String(row.username));
  }
  return names;
}

export async function teamMap(): Promise<Record<string, string>> {
  const { data, error } = await svc().from('users').select('username,team');
  if (error) throw new Error(error.message);
  const map: Record<string, string> = {};
  for (const row of data ?? []) {
    const key = String(row.username || '').toLowerCase();
    if (key) map[key] = teamLabel(row.team);
  }
  return map;
}

export async function canManageAccount(account: UserRow, targetRow: UserRow | null): Promise<boolean> {
  if (!account || !targetRow) return false;
  if (await isRootManager(account.username)) return true;
  return teamKey(teamOf(account)) === teamKey(teamOf(targetRow));
}

// ============================================================
// PASSWORD & SESI
// ============================================================

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

// Sama dengan hash_() Apps Script: sha256(username + ':' + password + ':tpfx').
export async function hashPassword(username: string, password: string): Promise<string> {
  const payload = new TextEncoder().encode(
    String(username).toLowerCase() + ':' + password + ':tpfx',
  );
  const digest = await crypto.subtle.digest('SHA-256', payload);
  return 'h:' + bytesToBase64(new Uint8Array(digest));
}

export async function passOk(row: UserRow | null, pw: string): Promise<boolean> {
  if (!row) return false;
  const st = String(row.password || '');
  if (st.indexOf('h:') === 0) return st === await hashPassword(row.username, pw);
  return st === String(pw);
}

export async function findUser(username: string): Promise<UserRow | null> {
  if (!username) return null;
  const { data, error } = await svc()
    .from('users')
    .select('username,password,nama,aktif,role,photo_url,team,bio,wa')
    .ilike('username', username)
    .eq('aktif', 'Y')
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as UserRow) ?? null;
}

export async function findAnyUser(username: string): Promise<UserRow | null> {
  if (!username) return null;
  const { data, error } = await svc()
    .from('users')
    .select('username,password,nama,aktif,role,photo_url,team,bio,wa')
    .ilike('username', username)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as UserRow) ?? null;
}

export async function createSession(username: string): Promise<string> {
  const token = crypto.randomUUID();
  const { error } = await svc().from('sessions').insert({
    token,
    username,
    expires_at: Date.now() + SESSION_DAYS * 864e5,
  });
  if (error) throw new Error(error.message);
  await pruneSessions(username);
  return token;
}

export async function touchSession(token: string, username: string): Promise<void> {
  if (!token || !username) return;
  const { error } = await svc().from('sessions').update({
    expires_at: Date.now() + SESSION_DAYS * 864e5,
  }).eq('token', token);
  if (error) {
    // Sesi tetap valid walau perpanjangan gagal.
    console.error('touchSession', error.message);
  }
}

export async function sessionUser(token: string): Promise<string | null> {
  if (!token) return null;
  const { data, error } = await svc()
    .from('sessions')
    .select('username,expires_at')
    .eq('token', token)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  if (!data.username || !Number(data.expires_at) || Date.now() > Number(data.expires_at)) {
    await svc().from('sessions').delete().eq('token', token);
    return null;
  }
  return String(data.username);
}

export async function pruneSessions(username?: string): Promise<void> {
  const s = svc();
  await s.from('sessions').delete().lt('expires_at', Date.now());
  if (!username) return;
  const { data } = await s
    .from('sessions')
    .select('token,expires_at')
    .eq('username', username)
    .order('expires_at', { ascending: false });
  const extra = (data ?? []).slice(SESSION_KEEP).map((r) => r.token);
  if (extra.length) await s.from('sessions').delete().in('token', extra);
}

export type Ctx = {
  username: string;
  account: UserRow;
  role: string;
  team: string;
  teamKey: string;
  root: boolean;
};

export async function callerContext(token: string): Promise<Ctx | null> {
  const username = await sessionUser(token);
  if (!username) return null;
  const account = await findUser(username);
  if (!account) return null;
  const team = teamOf(account);
  return {
    username: String(account.username),
    account,
    role: String(account.role || 'BDO').toUpperCase(),
    team,
    teamKey: teamKey(team),
    root: await isRootManager(account.username),
  };
}

// ============================================================
// STATE APLIKASI
// ============================================================

export async function readStateJson(username: string): Promise<string> {
  const { data, error } = await svc()
    .from('user_state')
    .select('json')
    .eq('username', username)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return String(data?.json ?? '');
}

export async function writeStateJson(username: string, json: string): Promise<void> {
  const { error } = await svc().from('user_state').upsert({
    username,
    json,
    updated_at: new Date().toISOString(),
  });
  if (error) throw new Error(error.message);
}

export async function parseState(username: string): Promise<Record<string, unknown>> {
  const raw = await readStateJson(username);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export async function allStates(): Promise<Record<string, string>> {
  const { data, error } = await svc().from('user_state').select('username,json');
  if (error) throw new Error(error.message);
  const map: Record<string, string> = {};
  for (const row of data ?? []) map[String(row.username)] = String(row.json ?? '');
  return map;
}
