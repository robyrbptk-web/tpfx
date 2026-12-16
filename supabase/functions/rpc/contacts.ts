// Database calon nasabah: impor merata ke seluruh BDO aktif + status kontak.

import {
  DEFAULT_TEAM,
  callerContext,
  findUser,
  isRootManager,
  isRootOrKepalaCabang,
  readStateJson,
  svc,
  teamKey,
  touchSession,
  writeStateJson,
} from './core.ts';

const CONTACT_STATUSES = [
  'new', 'contacted', 'noanswer', 'inactive',
  'answered', 'responded', 'pipeline', 'lost',
];

type ContactRow = {
  id: string;
  group_name: string;
  name: string;
  seq: string;
  job: string;
  phone: string;
  assigned_to: string;
  created_by: string;
  created_at: number;
  status: string;
  status_at: number;
  team: string;
};

type Bdo = { username: string; name: string; key: string; team: string };

export function normalizePhone(value: unknown): string {
  let d = String(value == null ? '' : value).replace(/\D/g, '');
  if (!d) return '';
  if (d.indexOf('00') === 0) d = d.slice(2);
  if (d.indexOf('620') === 0) d = '62' + d.slice(3);
  else if (d.indexOf('0') === 0) d = '62' + d.slice(1);
  else if (d.indexOf('8') === 0) d = '62' + d;
  return d;
}

function validPhone(phone: string): boolean {
  return /^62\d{8,13}$/.test(phone);
}

function normalizeContactStatus(value: unknown): string {
  const key = String(value == null ? '' : value).toLowerCase().trim();
  return CONTACT_STATUSES.indexOf(key) >= 0 ? key : 'new';
}

function pickLeastLoaded(bdos: Bdo[], counts: Record<string, number>): Bdo {
  let best = bdos[0];
  for (const bdo of bdos) {
    if ((counts[bdo.key] || 0) < (counts[best.key] || 0)) best = bdo;
  }
  return best;
}

export async function activeBdos(team: string): Promise<Bdo[]> {
  const wanted = teamKey(team);
  const { data, error } = await svc()
    .from('users')
    .select('username,nama,aktif,role,team')
    .eq('aktif', 'Y');
  if (error) throw new Error(error.message);
  return (data ?? [])
    .filter((r) => String(r.role || '').toUpperCase() === 'BDO')
    .filter((r) => teamKey(r.team) === wanted)
    .map((r) => ({
      username: String(r.username),
      name: String(r.nama || r.username),
      key: String(r.username).toLowerCase(),
      team: String(r.team || DEFAULT_TEAM),
    }));
}

async function sessionOf(token: string) {
  const ctx = await callerContext(token);
  if (!ctx) return null;
  await touchSession(token, ctx.username);
  return ctx;
}

async function teamContacts(team: string): Promise<ContactRow[]> {
  const { data, error } = await svc()
    .from('contacts')
    .select('id,group_name,name,seq,job,phone,assigned_to,created_by,created_at,status,status_at,team')
    .eq('team', team)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []) as ContactRow[];
}

// ============================================================
// IMPOR
// ============================================================

export async function importContacts(token: string, group: unknown, rows: unknown) {
  const ctx = await sessionOf(token);
  if (!ctx) return { err: 'AUTH' };
  const rootOrKepala = await isRootOrKepalaCabang(ctx.username);
  if (ctx.role !== 'BM' && ctx.role !== 'DM' && !rootOrKepala) {
    return { err: 'Impor kontak hanya untuk akun manager (BM/DM/Kepala Cabang)' };
  }
  return importContactRows(ctx, group, rows, 5000);
}

export async function importPhoneContacts(token: string, group: unknown, rows: unknown) {
  const ctx = await sessionOf(token);
  if (!ctx) return { err: 'AUTH' };
  if (ctx.role !== 'BM' && ctx.role !== 'DM' && ctx.role !== 'BDO' && ctx.role !== 'KEPALA_CABANG') {
    return { err: 'Akun ini tidak dapat mengimpor kontak' };
  }
  if (!Array.isArray(rows)) return { err: 'Tidak ada kontak untuk diimpor' };

  const pairs = rows
    .map((row) => {
      if (!Array.isArray(row)) return null;
      const name = String(row[0] == null ? '' : row[0]).trim().slice(0, 120);
      const phone = String(row[1] == null ? '' : row[1]).trim();
      if (!name && !phone) return null;
      return ['', name, '', '', phone];
    })
    .filter(Boolean) as unknown[][];

  return importContactRows(ctx, group, pairs, 2000);
}

function jakartaDate(offsetDays = 0): string {
  const date = new Date(Date.now() + offsetDays * 864e5);
  const fmt = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  return fmt.format(date).replace(/\./g, '');
}

async function importContactRows(
  ctx: { username: string; role: string; team: string },
  group: unknown,
  rows: unknown,
  maxRows: number,
) {
  const bdos = await activeBdos(ctx.team);
  if (!bdos.length) return { err: 'Belum ada akun BDO aktif untuk pembagian kontak' };
  if (!Array.isArray(rows) || !rows.length) return { err: 'Tidak ada kontak untuk diimpor' };
  if (rows.length > maxRows) return { err: 'Maksimal ' + maxRows + ' kontak per impor' };

  const groupName = String(group || '').trim().slice(0, 80) || ('Impor ' + jakartaDate());

  const existing = await teamContacts(ctx.team);
  const counts: Record<string, number> = {};
  const seen: Record<string, true> = {};

  for (const r of existing) {
    const phone = normalizePhone(r.phone);
    if (phone) seen[phone] = true;
    const owner = String(r.assigned_to || '').toLowerCase();
    if (bdos.some((b) => b.key === owner)) counts[owner] = (counts[owner] || 0) + 1;
  }

  const now = Date.now();
  const values: ContactRow[] = [];
  let skipped = 0;
  let duplicate = 0;
  let invalid = 0;

  for (const raw of rows) {
    if (!Array.isArray(raw)) {
      invalid++;
      skipped++;
      continue;
    }

    const rowGroup = String(raw[0] || '').trim().slice(0, 80) || groupName;
    const name = String(raw[1] == null ? '' : raw[1]).trim().slice(0, 120);
    const seq = String(raw[2] == null ? '' : raw[2]).trim();
    const job = String(raw[3] == null ? '' : raw[3]).trim().slice(0, 120);
    const phone = normalizePhone(raw[4]);

    if (!validPhone(phone)) {
      invalid++;
      skipped++;
      continue;
    }
    if (seen[phone]) {
      duplicate++;
      skipped++;
      continue;
    }

    seen[phone] = true;
    const target = pickLeastLoaded(bdos, counts);
    counts[target.key] = (counts[target.key] || 0) + 1;

    values.push({
      id: 'c_' + now + '_' + values.length + '_' + crypto.randomUUID().slice(0, 8),
      group_name: rowGroup,
      name,
      seq,
      job,
      phone,
      assigned_to: target.username,
      created_by: ctx.username,
      created_at: now,
      status: '',
      status_at: 0,
      team: String(ctx.team || DEFAULT_TEAM),
    });
  }

  if (values.length) {
    const { error } = await svc().from('contacts').insert(values);
    if (error) {
      if (error.code === '23505') {
        return { err: 'Sebagian nomor sudah ada di database. Muat ulang lalu impor lagi.' };
      }
      throw new Error(error.message);
    }
  }

  return {
    ok: 1,
    group: groupName,
    added: values.length,
    skipped,
    duplicate,
    invalid,
    total: existing.length + values.length,
    perBdo: bdos.map((bdo) => ({
      username: bdo.username,
      name: bdo.name,
      count: counts[bdo.key] || 0,
    })),
  };
}

// ============================================================
// BACA DATABASE
// ============================================================

export async function databaseData(token: string) {
  const ctx = await sessionOf(token);
  if (!ctx) return { err: 'AUTH' };

  const bdos = await activeBdos(ctx.team);
  if (!bdos.length) return { err: 'Belum ada akun BDO aktif untuk pembagian kontak' };

  const byKey: Record<string, Bdo> = {};
  const counts: Record<string, number> = {};
  for (const bdo of bdos) {
    byKey[bdo.key] = bdo;
    counts[bdo.key] = 0;
  }

  const all = await teamContacts(ctx.team);

  // Buang nomor tidak valid dan duplikat, urutan tetap seperti aslinya.
  const seen: Record<string, true> = {};
  const records = all.filter((r) => {
    const phone = normalizePhone(r.phone);
    if (!validPhone(phone)) return false;
    if (seen[phone]) return false;
    seen[phone] = true;
    r.phone = phone;
    return true;
  });

  for (const r of records) {
    const key = String(r.assigned_to || '').toLowerCase();
    if (byKey[key]) counts[key]++;
  }

  const rowsByKey: Record<string, unknown[][]> = {};
  const groups: string[] = [];
  for (const bdo of bdos) rowsByKey[bdo.key] = [];

  for (const r of records) {
    let key = String(r.assigned_to || '').toLowerCase();
    if (!byKey[key]) {
      const target = pickLeastLoaded(bdos, counts);
      key = target.key;
      counts[key]++;
    }
    if (r.group_name && groups.indexOf(r.group_name) < 0) groups.push(r.group_name);
    rowsByKey[key].push([
      r.seq,
      r.job,
      r.phone,
      r.name,
      normalizeContactStatus(r.status),
    ]);
  }

  for (const bdo of bdos) {
    rowsByKey[bdo.key].forEach((row, index) => {
      if (String(row[0] == null ? '' : row[0]).trim() === '') row[0] = index + 1;
    });
  }

  return {
    rows: bdos.map((bdo) => ({ n: bdo.name, u: bdo.username, r: rowsByKey[bdo.key] })),
    role: String(ctx.role || 'BDO').toUpperCase(),
    user: String(ctx.username || ''),
    name: String(ctx.account.nama || ''),
    team: String(ctx.team || DEFAULT_TEAM),
    root: await isRootManager(ctx.username),
    groups,
    total: records.length,
  };
}

// ============================================================
// STATUS KONTAK
// ============================================================

async function contactByPhone(phone: string, team: string) {
  const target = normalizePhone(phone);
  if (!target) return null;
  const { data, error } = await svc()
    .from('contacts')
    .select('id,name,group_name,job,phone,assigned_to,status,status_at,team')
    .eq('phone', target)
    .eq('team', team)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

function canManageContact(ctx: { username: string; role: string; team: string }, record: {
  team: string;
  assigned_to: string;
}): boolean {
  if (!record) return false;
  if (teamKey(record.team) !== teamKey(ctx.team)) return false;
  if (ctx.role === 'BM' || ctx.role === 'DM' || ctx.role === 'KEPALA_CABANG') return true;
  return String(record.assigned_to || '').toLowerCase() === ctx.username.toLowerCase();
}

export async function setContactStatus(token: string, phone: unknown, status: unknown) {
  const ctx = await sessionOf(token);
  if (!ctx) return { err: 'AUTH' };

  const key = String(status == null ? '' : status).toLowerCase().trim();
  if (CONTACT_STATUSES.indexOf(key) < 0) return { err: 'Status kontak tidak valid' };
  if (key === 'pipeline') return { err: 'Gunakan tombol Sambung ke pipeline' };

  const target = normalizePhone(phone);
  if (!validPhone(target)) return { err: 'Nomor kontak tidak valid' };

  const record = await contactByPhone(target, ctx.team);
  if (!record) return { err: 'Kontak tidak ditemukan. Muat ulang halaman.' };
  if (!canManageContact(ctx, record)) return { err: 'Kontak ini bukan milik Anda' };

  const at = Date.now();
  const { error } = await svc()
    .from('contacts')
    .update({ status: key, status_at: at })
    .eq('id', record.id);
  if (error) throw new Error(error.message);

  return { ok: 1, phone: target, status: key, statusAt: at };
}

// ============================================================
// SAMBUNG KE PIPELINE
// ============================================================

function formatDateJakarta(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
  return parts;
}

export async function addContactToPipeline(token: string, phone: unknown) {
  const ctx = await sessionOf(token);
  if (!ctx) return { err: 'AUTH' };
  if (ctx.role !== 'BDO') {
    return { err: 'Pipeline hanya untuk akun BDO pemilik kontak' };
  }

  const target = normalizePhone(phone);
  if (!validPhone(target)) return { err: 'Nomor kontak tidak valid' };

  const record = await contactByPhone(target, ctx.team);
  if (!record) return { err: 'Kontak tidak ditemukan. Muat ulang halaman.' };
  if (String(record.assigned_to || '').toLowerCase() !== ctx.username.toLowerCase()) {
    return { err: 'Kontak ini bukan milik Anda' };
  }

  let state: Record<string, unknown> = {};
  try {
    state = JSON.parse(await readStateJson(ctx.username) || '{}');
  } catch {
    state = {};
  }
  if (!state || typeof state !== 'object') state = {};

  const leads = Array.isArray(state.leads) ? state.leads as Record<string, unknown>[] : [];
  const acts = Array.isArray(state.acts) ? state.acts as Record<string, unknown>[] : [];
  state.leads = leads;
  state.acts = acts;
  if (state.target == null) state.target = 10;

  const existing = leads.find((l) => l && normalizePhone(l.phone) === target) ?? null;

  const now = new Date();
  const today = formatDateJakarta(now);
  const tomorrow = formatDateJakarta(new Date(now.getTime() + 864e5));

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
      notes: [record.group_name, record.job].filter(Boolean).join(' · '),
    };
    leads.unshift(lead);
    acts.unshift({
      id: Date.now() + 1,
      type: 'wa',
      text: 'Kontak database tersambung: ' + String(lead.name),
      leadId: lead.id,
      ts: Date.now(),
    });
  }

  await writeStateJson(ctx.username, JSON.stringify(state));

  const { error } = await svc()
    .from('contacts')
    .update({ status: 'pipeline', status_at: Date.now() })
    .eq('id', record.id);
  if (error) throw new Error(error.message);

  return {
    ok: 1,
    phone: target,
    name: lead.name,
    leadId: lead.id,
    status: 'pipeline',
    already: existing ? 1 : 0,
  };
}
