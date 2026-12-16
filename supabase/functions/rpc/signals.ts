// Sinyal panggilan WebRTC (invite/offer/answer/ICE) + konfigurasi ICE.

import { callerContext, findUser, getProp, svc, teamKey, teamOf } from './core.ts';
import { pushQuiet, pushToUsers } from './push.ts';

const SIGNAL_MAX_PAYLOAD = 60000;
const SIGNAL_PRUNE_ROWS = 5000;
const SIGNAL_MAX_AGE_MS = 60 * 60 * 1000;
const SIGNAL_TYPES = ['invite', 'accept', 'decline', 'busy', 'offer', 'answer', 'hangup'];
const RTC_ICE_PROP = 'RTC_ICE_SERVERS';

const RTC_DEFAULT_ICE = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  {
    urls: [
      'turn:openrelay.metered.ca:80',
      'turn:openrelay.metered.ca:443?transport=tcp',
    ],
    username: 'openrelayproject',
    credential: 'openrelayproject',
  },
];

type SignalRow = {
  seq: number;
  room: string;
  from_user: string;
  to_user: string;
  type: string;
  payload: string;
  ts: number;
};

async function roomPartners(room: string): Promise<[string, string] | null> {
  const { data, error } = await svc()
    .from('signals')
    .select('from_user,to_user')
    .eq('room', room)
    .order('seq', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return [
    String(data.from_user || '').toLowerCase(),
    String(data.to_user || '').toLowerCase(),
  ];
}

export async function sendSignal(
  t: string,
  room: unknown,
  to: unknown,
  type: unknown,
  payload: unknown,
) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };

  const roomId = String(room || '').trim();
  const peer = String(to || '').trim();
  const kind = String(type || '').toLowerCase();

  if (!/^[A-Za-z0-9_-]{6,64}$/.test(roomId)) return { err: 'Ruang panggilan tidak valid' };
  if (SIGNAL_TYPES.indexOf(kind) < 0) return { err: 'Jenis sinyal tidak dikenal' };

  const peerRow = peer && await findUser(peer);
  if (!peerRow || peer.toLowerCase() === ctx.username.toLowerCase()) {
    return { err: 'Akun panggilan tidak ditemukan' };
  }
  if (!ctx.root && teamKey(teamOf(peerRow)) !== ctx.teamKey) {
    return { err: 'Akun panggilan tidak ditemukan' };
  }

  const body = String(payload == null ? '' : payload);
  if (body.length > SIGNAL_MAX_PAYLOAD) return { err: 'Data sinyal terlalu besar' };

  const me = ctx.username.toLowerCase();
  const partners = await roomPartners(roomId);
  if (partners) {
    const samePair = (partners[0] === me && partners[1] === peer.toLowerCase()) ||
      (partners[1] === me && partners[0] === peer.toLowerCase());
    if (!samePair || kind === 'invite') {
      return { err: 'Ruang panggilan sudah dipakai percakapan lain' };
    }
  }

  const ts = Date.now();
  const { error } = await svc().from('signals').insert({
    room: roomId,
    from_user: ctx.username,
    to_user: peer,
    type: kind,
    payload: body,
    ts,
  });
  if (error) throw new Error(error.message);

  if (kind === 'invite') {
    pushQuiet(() => pushToUsers([peer], {
      title: 'Panggilan masuk',
      body: String(ctx.account.nama || ctx.username) + ' menelepon Anda',
      url: './index.html#call=personal:' + ctx.username,
      tag: 'tpfx-call-' + roomId,
    }));
  }

  return { ok: 1, ts };
}

export async function pullSignals(t: string, afterRow: unknown, room: unknown) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };

  const s = svc();
  const wanted = String(room || '').trim();
  const me = ctx.username.toLowerCase();
  const cursor = Math.max(0, Math.floor(Number(afterRow) || 0));

  const { count } = await s.from('signals').select('*', { count: 'exact', head: true });
  let pruned = 0;
  if ((count ?? 0) > SIGNAL_PRUNE_ROWS) {
    const cutoff = Date.now() - SIGNAL_MAX_AGE_MS;
    const { data: old } = await s
      .from('signals')
      .select('seq')
      .lt('ts', cutoff)
      .limit(5000);
    if (old && old.length) {
      pruned = old.length;
      await s.from('signals').delete().lt('ts', cutoff);
    }
  }

  const { data: lastRow } = await s
    .from('signals')
    .select('seq')
    .order('seq', { ascending: false })
    .limit(1)
    .maybeSingle();
  const last = Number(lastRow?.seq ?? 0);

  if (cursor >= last) return { rows: [], cursor: last, pruned };

  const start = cursor + 1;
  const end = Math.min(last, start + 999);

  const { data, error } = await s
    .from('signals')
    .select('*')
    .gte('seq', start)
    .lte('seq', end)
    .order('seq', { ascending: true });
  if (error) throw new Error(error.message);

  const rows = ((data ?? []) as SignalRow[])
    .filter((row) => String(row.to_user || '').toLowerCase() === me)
    .filter((row) => !wanted || String(row.room) === wanted)
    .map((row) => ({
      row: Number(row.seq),
      room: String(row.room),
      from: String(row.from_user || ''),
      type: String(row.type || ''),
      payload: String(row.payload || ''),
      ts: Number(row.ts) || 0,
    }));

  return { rows, cursor: end, pruned };
}

export async function callConfig(t: string) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };

  let ice = RTC_DEFAULT_ICE;
  const raw = String((await getProp(RTC_ICE_PROP)) || '').trim();
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length && parsed.every((s) => s && s.urls)) {
        ice = parsed;
      }
    } catch {
      // pakai default
    }
  }

  return {
    ice,
    ttlMs: SIGNAL_MAX_AGE_MS,
    wa: String(ctx.account.wa || ''),
  };
}
