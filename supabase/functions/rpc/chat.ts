// Chat personal, grup, dan global. Kursor memakai kolom `seq` (dulu nomor baris).

import {
  callerContext,
  findUser,
  svc,
  teamKey,
  teamMap,
  teamOf,
  teamRecipients,
  teamUserKeys,
  isRootManager,
  isRootOrKepalaCabang,
} from './core.ts';
import { attachmentFromMessage, attachmentInput, attachmentPreview, type Attachment } from './media.ts';
import { pushQuiet, pushToUsers } from './push.ts';
import { socialUsers } from './social.ts';
import { latestTeamStory } from './stories.ts';

type MessageRow = {
  seq: number;
  id: string;
  from_user: string;
  to_target: string;
  body: string;
  ts: number;
  kind: string;
  file_id: string;
  file_name: string;
  mime_type: string;
  file_size: number;
};

type ProfileMap = Record<string, { nama: string; role: string; photoUrl: string }>;

function msgObject(row: MessageRow, profiles: ProfileMap, type: string) {
  const from = String(row.from_user || '');
  const profile = profiles[from.toLowerCase()] || ({} as { nama?: string; role?: string; photoUrl?: string });
  const message: Record<string, unknown> = {
    id: String(row.id),
    from,
    nama: profile.nama || from,
    role: profile.role || '',
    photoUrl: profile.photoUrl || '',
    text: String(row.body || ''),
    ts: Number(row.ts) || 0,
    row: Number(row.seq) || 0,
  };
  const attachment = attachmentFromMessage(row as never);
  if (attachment) message.attachment = attachment;
  if (type === 'personal') message.to = String(row.to_target || '');
  return message;
}

async function lastSeq(): Promise<number> {
  const { data, error } = await svc()
    .from('messages')
    .select('seq')
    .order('seq', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return Number(data?.seq ?? 0);
}

async function conversationPage(
  type: string,
  target: string,
  username: string,
  beforeSeq: unknown,
  profiles: ProfileMap,
  pageSize: number,
  visibleKeys?: Record<string, true>,
) {
  const s = svc();
  const cursor = await lastSeq();
  const explicit = Number(beforeSeq) > 0 ? Math.min(cursor + 1, Math.floor(Number(beforeSeq))) : 0;
  const before = explicit || cursor + 1;
  const wanted = pageSize + 1;

  let rows: MessageRow[] = [];

  if (type === 'personal') {
    const [a, b] = await Promise.all([
      s.from('messages')
        .select('*')
        .eq('from_user', username)
        .ilike('to_target', target)
        .lt('seq', before)
        .order('seq', { ascending: false })
        .limit(wanted),
      s.from('messages')
        .select('*')
        .ilike('from_user', target)
        .eq('to_target', username)
        .lt('seq', before)
        .order('seq', { ascending: false })
        .limit(wanted),
    ]);
    if (a.error) throw new Error(a.error.message);
    if (b.error) throw new Error(b.error.message);
    rows = ((a.data ?? []) as MessageRow[]).concat((b.data ?? []) as MessageRow[]);
    rows.sort((x, y) => Number(y.seq) - Number(x.seq));
    rows = rows.slice(0, wanted);
  } else if (type === 'group') {
    const { data, error } = await s.from('messages')
      .select('*')
      .eq('to_target', 'group:' + target)
      .lt('seq', before)
      .order('seq', { ascending: false })
      .limit(wanted);
    if (error) throw new Error(error.message);
    rows = (data ?? []) as MessageRow[];
  } else {
    const { data, error } = await s.from('messages')
      .select('*')
      .eq('to_target', 'global')
      .lt('seq', before)
      .order('seq', { ascending: false })
      .limit(Math.max(wanted, 200));
    if (error) throw new Error(error.message);
    rows = ((data ?? []) as MessageRow[]).filter((r) =>
      !visibleKeys || !!visibleKeys[String(r.from_user).toLowerCase()]
    ).slice(0, wanted);
  }

  const hasMore = rows.length > pageSize;
  const page = rows.slice(0, pageSize).reverse()
    .map((row) => msgObject(row, profiles, type));
  return { rows: page, cursor, hasMore };
}

// ============================================================
// SINKRONISASI CHAT
// ============================================================

async function assertThread(
  ctx: Awaited<ReturnType<typeof callerContext>>,
  type: string,
  target: string,
) {
  if (!ctx) return { err: 'AUTH' };
  if (type === 'personal') {
    const peer = target && await findUser(target);
    if (!peer || target.toLowerCase() === ctx.username.toLowerCase()) {
      return { err: 'Akun chat tidak ditemukan' };
    }
    if (!ctx.root && teamKey(teamOf(peer)) !== ctx.teamKey) {
      return { err: 'Akun chat tidak ditemukan' };
    }
  } else if (type === 'group') {
    const group = await groupById(target);
    if (!group || teamKey(await groupTeam(group)) !== ctx.teamKey) {
      return { err: 'Grup tidak ditemukan' };
    }
    if (groupMembers(group).indexOf(ctx.username.toLowerCase()) < 0) {
      return { err: 'Anda bukan anggota grup ini' };
    }
  } else if (type !== 'global') {
    return { err: 'Jenis chat tidak valid' };
  }
  return { ok: 1 };
}

export async function chatSync(t: string, type: unknown, target: unknown, afterRow: unknown) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };

  const kind = String(type || '');
  const dest = String(target || '').trim();
  const guard = await assertThread(ctx, kind, dest);
  if (guard.err) return guard;

  const visible = await teamUserKeys(ctx.team);
  const last = await lastSeq();
  const cursor = Math.max(0, Math.floor(Number(afterRow) || 0));
  if (cursor >= last) return { rows: [], cursor: last };

  const start = cursor + 1;
  const end = Math.min(last, start + 999);
  const { data, error } = await svc()
    .from('messages')
    .select('*')
    .gte('seq', start)
    .lte('seq', end)
    .order('seq', { ascending: true });
  if (error) throw new Error(error.message);

  const profiles = await socialUsers(ctx.root ? null : ctx.team);
  const rows = ((data ?? []) as MessageRow[])
    .filter((row) => {
      const from = String(row.from_user || '').toLowerCase();
      const to = String(row.to_target || '').toLowerCase();
      if (kind === 'global') return to === 'global' && !!visible[from];
      if (kind === 'group') return to === ('group:' + dest).toLowerCase();
      return (from === ctx.username.toLowerCase() && to === dest.toLowerCase()) ||
        (from === dest.toLowerCase() && to === ctx.username.toLowerCase());
    })
    .map((row) => msgObject(row, profiles, kind));

  return { rows, cursor: end, hasMore: end < last };
}

type SummaryRow = { key_name: string; type: string; target: string; body: string; ts: number; from_user: string; row_no: number };

async function summaryRows(): Promise<SummaryRow[]> {
  const { data, error } = await svc().from('chat_summary').select('*');
  if (error) throw new Error(error.message);
  return (data ?? []) as SummaryRow[];
}

export async function chatContacts(t: string) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };

  const { data, error } = await svc()
    .from('users')
    .select('username,nama,aktif,role,photo_url,team,bio,wa')
    .eq('aktif', 'Y');
  if (error) throw new Error(error.message);

  const me = ctx.username.toLowerCase();
  const contacts: Record<string, Record<string, unknown>> = {};

  for (const r of data ?? []) {
    const other = String(r.username || '');
    if (other.toLowerCase() === me) continue;
    if (!ctx.root && teamKey(r.team) !== ctx.teamKey) continue;
    contacts[other.toLowerCase()] = {
      username: other,
      nama: String(r.nama || other),
      role: String(r.role || 'BDO').toUpperCase(),
      photoUrl: String(r.photo_url || ''),
      bio: String(r.bio || ''),
      wa: String(r.wa || ''),
      lastText: '',
      lastTs: 0,
      lastFrom: '',
    };
  }

  for (const row of await summaryRows()) {
    if (String(row.type) !== 'personal') continue;
    const parts = String(row.key_name).slice('personal:'.length).split('|');
    if (parts.length !== 2) continue;
    const other = parts[0] === me ? parts[1] : parts[1] === me ? parts[0] : '';
    const contact = contacts[other];
    if (!contact) continue;
    contact.lastText = String(row.body || '');
    contact.lastTs = Number(row.ts) || 0;
    contact.lastFrom = String(row.from_user || '');
  }

  return {
    rows: Object.keys(contacts)
      .map((k) => contacts[k])
      .sort((a, b) =>
        Number(b.lastTs) - Number(a.lastTs) ||
        String(a.nama).localeCompare(String(b.nama))
      ),
  };
}

export async function chatHistory(t: string, peer: unknown, beforeRow: unknown) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };

  const dest = String(peer || '').trim();
  const peerRow = dest && await findUser(dest);
  if (!dest || dest.toLowerCase() === ctx.username.toLowerCase() || !peerRow) {
    return { err: 'Akun chat tidak ditemukan' };
  }
  if (!ctx.root && teamKey(teamOf(peerRow)) !== ctx.teamKey) {
    return { err: 'Akun chat tidak ditemukan' };
  }

  return conversationPage(
    'personal', dest, ctx.username, beforeRow,
    await socialUsers(ctx.root ? null : ctx.team), 50,
  );
}

export async function chatSearch(t: string, type: unknown, target: unknown, query: unknown) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };

  const kind = String(type || '');
  const dest = String(target || '').trim();
  const guard = await assertThread(ctx, kind, dest);
  if (guard.err) return guard;

  let q = String(query || '').trim().toLowerCase();
  if (q.length < 2) return { err: 'Kata kunci minimal 2 karakter' };
  if (q.length > 60) q = q.slice(0, 60);
  // Buang karakter yang punya arti khusus di filter PostgREST.
  const safe = q.replace(/[,()*]/g, ' ').trim() || q;

  const s = svc();
  const visible = await teamUserKeys(ctx.team);
  const limit = 60;

  let data: MessageRow[] = [];
  const base = () => s.from('messages')
    .select('*')
    .or('body.ilike.%' + safe + '%,file_name.ilike.%' + safe + '%')
    .order('seq', { ascending: false })
    .limit(200);

  if (kind === 'personal') {
    const [a, b] = await Promise.all([
      s.from('messages').select('*')
        .eq('from_user', ctx.username).ilike('to_target', dest)
        .or('body.ilike.%' + safe + '%,file_name.ilike.%' + safe + '%')
        .order('seq', { ascending: false }).limit(limit),
      s.from('messages').select('*')
        .ilike('from_user', dest).eq('to_target', ctx.username)
        .or('body.ilike.%' + safe + '%,file_name.ilike.%' + safe + '%')
        .order('seq', { ascending: false }).limit(limit),
    ]);
    if (a.error) throw new Error(a.error.message);
    if (b.error) throw new Error(b.error.message);
    data = ((a.data ?? []) as MessageRow[]).concat((b.data ?? []) as MessageRow[])
      .sort((x, y) => Number(y.seq) - Number(x.seq))
      .slice(0, limit);
  } else if (kind === 'group') {
    const res = await s.from('messages').select('*')
      .eq('to_target', 'group:' + dest)
      .or('body.ilike.%' + safe + '%,file_name.ilike.%' + safe + '%')
      .order('seq', { ascending: false }).limit(limit);
    if (res.error) throw new Error(res.error.message);
    data = (res.data ?? []) as MessageRow[];
  } else {
    const res = await base().eq('to_target', 'global');
    if (res.error) throw new Error(res.error.message);
    data = ((res.data ?? []) as MessageRow[])
      .filter((r) => !!visible[String(r.from_user).toLowerCase()])
      .slice(0, limit);
  }

  const profiles = await socialUsers(ctx.root ? null : ctx.team);
  return {
    rows: data.map((row) => msgObject(row, profiles, kind)),
    cursor: await lastSeq(),
    limited: data.length >= limit,
  };
}

// ============================================================
// KIRIM PESAN
// ============================================================

function chatThreadKey(type: string, from: string, target: string): string {
  if (type === 'personal') {
    return 'personal:' + [String(from).toLowerCase(), String(target).toLowerCase()].sort().join('|');
  }
  return type + ':' + String(target);
}

async function insertMessage(
  from: string,
  to: string,
  text: string,
  attach: Attachment | null,
): Promise<{ seq: number; ts: number }> {
  const ts = Date.now();
  const { data, error } = await svc().from('messages').insert({
    id: crypto.randomUUID(),
    from_user: from,
    to_target: to,
    body: text,
    ts,
    kind: attach ? attach.kind : '',
    file_id: attach ? attach.id : '',
    file_name: attach ? attach.name : '',
    mime_type: attach ? attach.mime : '',
    file_size: attach ? attach.size : 0,
  }).select('seq').single();
  if (error) throw new Error(error.message);
  return { seq: Number(data.seq), ts };
}

async function updateChatSummary(
  type: string,
  target: string,
  from: string,
  preview: string,
  ts: number,
  rowNo: number,
) {
  const key = chatThreadKey(type, from, target);
  const { error } = await svc().from('chat_summary').upsert({
    key_name: key,
    type,
    target,
    body: preview,
    ts,
    from_user: from,
    row_no: rowNo,
  }, { onConflict: 'key_name' });
  if (error) throw new Error(error.message);
}

function messagePreview(text: string, attach: Attachment | null): string {
  return text || attachmentPreview(attach);
}

export async function sendChat(t: string, peer: unknown, text: unknown, attachment: unknown) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };

  const dest = String(peer || '').trim();
  const peerRow = dest && await findUser(dest);
  if (!dest || dest.toLowerCase() === ctx.username.toLowerCase() || !peerRow) {
    return { err: 'Akun chat tidak ditemukan' };
  }
  if (!ctx.root && teamKey(teamOf(peerRow)) !== ctx.teamKey) {
    return { err: 'Akun chat tidak ditemukan' };
  }

  const body = String(text || '').trim();
  const attach = attachmentInput(attachment);
  if (!body && !attach) return { err: 'Pesan tidak boleh kosong' };
  if (body.length > 1000) return { err: 'Pesan maksimal 1000 karakter' };

  const preview = messagePreview(body, attach);
  const { seq, ts } = await insertMessage(ctx.username, dest, body, attach);
  await updateChatSummary('personal', dest, ctx.username, preview, ts, seq);

  const senderName = String(ctx.account.nama || ctx.username);
  pushQuiet(() => pushToUsers([dest], {
    title: senderName,
    body: preview,
    url: './index.html#chat=personal:' + encodeURIComponent(ctx.username),
    tag: 'tpfx-dm-' + ctx.username.toLowerCase(),
  }));

  return { ok: 1 };
}

// ============================================================
// CHAT GRUP
// ============================================================

type GroupRow = {
  id: string;
  name: string;
  owner: string;
  members_json: string;
  ts: number;
  team: string;
};

async function groupById(id: string): Promise<GroupRow | null> {
  if (!id) return null;
  const { data, error } = await svc().from('chat_groups').select('*').eq('id', id).maybeSingle();
  if (error) throw new Error(error.message);
  return (data as GroupRow) ?? null;
}

function groupMembers(row: GroupRow): string[] {
  let members: unknown;
  try {
    members = JSON.parse(String(row.members_json || '[]'));
  } catch {
    throw new Error('Daftar anggota grup tidak valid.');
  }
  if (!Array.isArray(members)) throw new Error('Daftar anggota grup tidak valid.');
  return members.map((name) => String(name).toLowerCase());
}

async function groupTeam(row: GroupRow): Promise<string> {
  const label = String(row.team || '').trim();
  if (label) return label;
  const map = await teamMap();
  return map[String(row.owner || '').toLowerCase()] || 'TPFX';
}

export async function chatGroups(t: string) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };

  const teams = await teamMap();
  const last: Record<string, { text: string; ts: number; from: string }> = {};
  for (const r of await summaryRows()) {
    if (String(r.type) !== 'group') continue;
    last[String(r.target)] = {
      text: String(r.body || ''),
      ts: Number(r.ts) || 0,
      from: String(r.from_user || ''),
    };
  }

  const { data, error } = await svc().from('chat_groups').select('*');
  if (error) throw new Error(error.message);

  const me = ctx.username.toLowerCase();
  const rows = [];
  for (const group of (data ?? []) as GroupRow[]) {
    const label = String(group.team || '').trim() || teams[String(group.owner || '').toLowerCase()] || 'TPFX';
    if (teamKey(label) !== ctx.teamKey) continue;
    const members = groupMembers(group);
    if (members.indexOf(me) < 0) continue;
    const info = last[String(group.id)] || { text: '', ts: 0, from: '' };
    rows.push({
      id: String(group.id),
      name: String(group.name),
      owner: String(group.owner || ''),
      team: label,
      memberCount: members.length,
      lastText: info.text,
      lastTs: info.ts,
      lastFrom: info.from,
    });
  }

  rows.sort((a, b) => b.lastTs - a.lastTs || a.name.localeCompare(b.name));
  return { rows };
}

export async function createChatGroup(t: string, name: unknown, selectedMembers: unknown) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };

  const groupName = String(name || '').trim();
  if (!groupName) return { err: 'Nama grup tidak boleh kosong' };
  if (groupName.length > 60) return { err: 'Nama grup maksimal 60 karakter' };
  if (!Array.isArray(selectedMembers)) return { err: 'Daftar anggota grup tidak valid' };

  const { data, error } = await svc().from('users')
    .select('username,aktif,team')
    .eq('aktif', 'Y');
  if (error) throw new Error(error.message);

  const active: Record<string, string> = {};
  for (const r of data ?? []) {
    if (teamKey(r.team) === ctx.teamKey) active[String(r.username).toLowerCase()] = String(r.username);
  }

  const members = [ctx.username];
  for (const value of selectedMembers) {
    const key = String(value || '').trim().toLowerCase();
    if (!key || key === ctx.username.toLowerCase()) continue;
    if (!active[key]) throw new Error('Anggota grup tidak aktif atau beda tim: ' + key);
    if (members.map((x) => x.toLowerCase()).indexOf(key) < 0) members.push(active[key]);
  }

  if (members.length < 2) return { err: 'Pilih minimal satu anggota lain untuk grup' };
  if (members.length > 50) return { err: 'Grup maksimal 50 anggota' };

  const id = crypto.randomUUID();
  const { error: insertError } = await svc().from('chat_groups').insert({
    id,
    name: groupName,
    owner: ctx.username,
    members_json: JSON.stringify(members),
    ts: Date.now(),
    team: ctx.team,
  });
  if (insertError) throw new Error(insertError.message);

  return { ok: 1, groupId: id };
}

export async function groupHistory(t: string, groupId: unknown, beforeRow: unknown) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };

  const id = String(groupId || '').trim();
  const group = await groupById(id);
  if (!group || teamKey(await groupTeam(group)) !== ctx.teamKey) {
    return { err: 'Grup tidak ditemukan' };
  }
  if (groupMembers(group).indexOf(ctx.username.toLowerCase()) < 0) {
    return { err: 'Anda bukan anggota grup ini' };
  }

  return conversationPage(
    'group', id, ctx.username, beforeRow, await socialUsers(ctx.team), 50,
  );
}

export async function sendGroupChat(t: string, groupId: unknown, text: unknown, attachment: unknown) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };

  const id = String(groupId || '').trim();
  const group = await groupById(id);
  if (!group || teamKey(await groupTeam(group)) !== ctx.teamKey) {
    return { err: 'Grup tidak ditemukan' };
  }
  if (groupMembers(group).indexOf(ctx.username.toLowerCase()) < 0) {
    return { err: 'Anda bukan anggota grup ini' };
  }

  const body = String(text || '').trim();
  const attach = attachmentInput(attachment);
  if (!body && !attach) return { err: 'Pesan tidak boleh kosong' };
  if (body.length > 1000) return { err: 'Pesan maksimal 1000 karakter' };

  const preview = messagePreview(body, attach);
  const { seq, ts } = await insertMessage(ctx.username, 'group:' + id, body, attach);
  await updateChatSummary('group', id, ctx.username, preview, ts, seq);

  const senderName = String(ctx.account.nama || ctx.username);
  const recipients = groupMembers(group).filter((name) => name !== ctx.username.toLowerCase());
  pushQuiet(() => pushToUsers(recipients, {
    title: senderName + ' · ' + String(group.name || 'Grup'),
    body: preview,
    url: './index.html#chat=group:' + encodeURIComponent(id),
    tag: 'tpfx-group-' + id,
  }));

  return { ok: 1 };
}

export async function deleteChatGroup(t: string, groupId: unknown) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };

  const id = String(groupId || '').trim();
  if (!id) return { err: 'ID grup tidak valid' };

  const group = await groupById(id);
  if (!group || teamKey(await groupTeam(group)) !== ctx.teamKey) {
    return { err: 'Grup tidak ditemukan' };
  }

  const owner = String(group.owner || '');
  const rootOrKepala = await isRootOrKepalaCabang(ctx.username);
  if (owner.toLowerCase() !== ctx.username.toLowerCase() && !rootOrKepala) {
    return { err: 'Hanya pembuat grup atau BM/DM/Kepala Cabang yang dapat menghapus grup' };
  }

  const s = svc();
  await s.from('messages').delete().eq('to_target', 'group:' + id);
  await s.from('chat_summary').delete().eq('key_name', 'group:' + id);
  await s.from('chat_groups').delete().eq('id', id);

  return { ok: 1 };
}

export async function globalChatHistory(t: string, _unused: unknown, beforeRow: unknown) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };

  return conversationPage(
    'global', 'global', ctx.username, beforeRow,
    await socialUsers(ctx.team), 50, await teamUserKeys(ctx.team),
  );
}

export async function sendGlobalChat(t: string, _unused: unknown, text: unknown, attachment: unknown) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };

  const body = String(text || '').trim();
  const attach = attachmentInput(attachment);
  if (!body && !attach) return { err: 'Pesan tidak boleh kosong' };
  if (body.length > 1000) return { err: 'Pesan maksimal 1000 karakter' };

  const preview = messagePreview(body, attach);
  const { seq, ts } = await insertMessage(ctx.username, 'global', body, attach);
  await updateChatSummary('global', 'global', ctx.username, preview, ts, seq);

  const senderName = String(ctx.account.nama || ctx.username);
  const recipients = (await teamRecipients(ctx.team))
    .filter((name) => name && name.toLowerCase() !== ctx.username.toLowerCase());
  pushQuiet(() => pushToUsers(recipients, {
    title: senderName + ' · Grup Global',
    body: preview,
    url: './index.html#chat=global',
    tag: 'tpfx-global',
  }));

  return { ok: 1 };
}

// ============================================================
// RINGKASAN NOTIFIKASI
// ============================================================

export async function chatNotificationSummary(t: string) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };

  const userKey = ctx.username.toLowerCase();
  const profiles = await socialUsers(ctx.team);
  const teamKeys = await teamUserKeys(ctx.team);
  const teams = await teamMap();

  const { data: users, error } = await svc()
    .from('users')
    .select('username,nama,aktif,role,team,photo_url,bio,wa')
    .eq('aktif', 'Y');
  if (error) throw new Error(error.message);

  const contacts: Record<string, Record<string, unknown>> = {};
  for (const r of users ?? []) {
    const peer = String(r.username || '');
    if (!peer || peer.toLowerCase() === userKey) continue;
    if (teamKey(r.team) !== ctx.teamKey) continue;
    const profile = profiles[peer.toLowerCase()] || ({} as { nama?: string; role?: string; photoUrl?: string; bio?: string; wa?: string });
    contacts[peer.toLowerCase()] = {
      username: peer,
      nama: profile.nama || peer,
      role: profile.role || 'BDO',
      photoUrl: profile.photoUrl || '',
      bio: profile.bio || '',
      wa: profile.wa || '',
      lastText: '',
      lastTs: 0,
      lastFrom: '',
    };
  }

  const { data: groupRows } = await svc().from('chat_groups').select('*');
  const groups: Record<string, Record<string, unknown>> = {};
  for (const group of (groupRows ?? []) as GroupRow[]) {
    const members = groupMembers(group);
    if (members.indexOf(userKey) < 0) continue;
    const label = String(group.team || '').trim() || teams[String(group.owner || '').toLowerCase()] || 'TPFX';
    if (teamKey(label) !== ctx.teamKey) continue;
    groups[String(group.id)] = {
      id: String(group.id),
      name: String(group.name),
      owner: String(group.owner || ''),
      memberCount: members.length,
      lastText: '',
      lastTs: 0,
      lastFrom: '',
    };
  }

  const global = { id: 'global', lastText: '', lastTs: 0, lastFrom: '' };

  for (const r of await summaryRows()) {
    const type = String(r.type || '');
    const from = String(r.from_user || '');
    if (type === 'global') {
      if (teamKeys[from.toLowerCase()]) {
        global.lastText = String(r.body || '');
        global.lastTs = Number(r.ts) || 0;
        global.lastFrom = from;
      }
    } else if (type === 'group') {
      const group = groups[String(r.target)];
      if (group) {
        group.lastText = String(r.body || '');
        group.lastTs = Number(r.ts) || 0;
        group.lastFrom = from;
      }
    } else if (type === 'personal') {
      const match = String(r.key_name).slice('personal:'.length).split('|');
      const peer = match[0] === userKey ? match[1] : match[1] === userKey ? match[0] : '';
      const contact = contacts[peer];
      if (contact) {
        contact.lastText = String(r.body || '');
        contact.lastTs = Number(r.ts) || 0;
        contact.lastFrom = from;
      }
    }
  }

  return {
    contacts: Object.values(contacts)
      .sort((a, b) => Number(b.lastTs) - Number(a.lastTs) || String(a.nama).localeCompare(String(b.nama))),
    groups: Object.values(groups)
      .sort((a, b) => Number(b.lastTs) - Number(a.lastTs) || String(a.name).localeCompare(String(b.name))),
    global,
    story: await latestTeamStory(ctx),
  };
}

export { isRootManager };
