// Web Push: simpan langganan di Postgres, kirim lewat relay Vercel /api/push
// (relay yang menandatangani VAPID, sama seperti sebelumnya).

import { callerContext, delProp, getProp, setProp, svc } from './core.ts';

const PUSH_SECRET_PROP = 'PUSH_RELAY_SECRET';
const PUSH_ORIGIN_PROP = 'PUSH_APP_ORIGIN';
const PUSH_CONTACT_PROP = 'PUSH_CONTACT';
const PUSH_MAX_SUBS_PER_USER = 10;

export async function setPushConfig(secret: unknown, appOrigin: unknown, contact: unknown) {
  const value = String(secret || '').trim();
  const origin = String(appOrigin || '').trim().replace(/\/+$/, '');
  if (value.length < 16) throw new Error('Secret minimal 16 karakter.');
  if (!/^https:\/\/[a-z0-9.-]+$/i.test(origin)) {
    throw new Error('Origin harus https://domain tanpa path.');
  }
  await setProp(PUSH_SECRET_PROP, value);
  await setProp(PUSH_ORIGIN_PROP, origin);
  await setProp(
    PUSH_CONTACT_PROP,
    String(contact || '').trim() || ('mailto:admin@' + origin.replace(/^https:\/\//i, '')),
  );
  return { ok: 1, origin };
}

export async function pushConfig(t: string) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };
  const secret = await getProp(PUSH_SECRET_PROP);
  const origin = await getProp(PUSH_ORIGIN_PROP);
  return { enabled: !!(secret && origin), origin: String(origin || '') };
}

export async function subscribePush(t: string, json: unknown) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };

  let sub: Record<string, unknown>;
  try {
    sub = JSON.parse(String(json || ''));
  } catch {
    return { err: 'Langganan push tidak valid' };
  }

  const endpoint = String((sub && sub.endpoint) || '');
  if (!/^https:\/\/\S+$/.test(endpoint) || endpoint.length > 500) {
    return { err: 'Endpoint push tidak valid' };
  }

  const keys = (sub && (sub.keys as Record<string, unknown>)) || {};
  const p256dh = String(keys.p256dh || '');
  const auth = String(keys.auth || '');
  if (!p256dh || !auth || p256dh.length > 200 || auth.length > 100) {
    return { err: 'Kunci langganan push tidak lengkap' };
  }

  const origin = String((await getProp(PUSH_ORIGIN_PROP)) || '');
  if (!origin) return { err: 'Push belum dikonfigurasi manager' };

  const s = svc();
  await s.from('push_subs').delete().eq('endpoint', endpoint);

  // Batasi jumlah perangkat per akun, buang yang paling lama.
  const { data: mine } = await s
    .from('push_subs')
    .select('endpoint,ts')
    .eq('username', ctx.username)
    .order('ts', { ascending: true });
  const excess = (mine ?? []).length - (PUSH_MAX_SUBS_PER_USER - 1);
  if (excess > 0) {
    const stale = (mine ?? []).slice(0, excess).map((r) => r.endpoint);
    if (stale.length) await s.from('push_subs').delete().in('endpoint', stale);
  }

  const { error } = await s.from('push_subs').insert({
    endpoint,
    p256dh,
    auth,
    username: ctx.username,
    origin,
    ua: String(sub.userAgent || sub.ua || '').slice(0, 200),
    ts: Date.now(),
  });
  if (error) throw new Error(error.message);

  return { ok: 1 };
}

export async function unsubscribePush(t: string, endpoint: unknown) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };
  const value = String(endpoint || '');
  if (!value) return { err: 'Endpoint push tidak valid' };

  await svc().from('push_subs').delete().eq('endpoint', value).eq('username', ctx.username);
  return { ok: 1 };
}

export async function removePushEndpoints(endpoints: unknown): Promise<number> {
  if (!Array.isArray(endpoints) || !endpoints.length) return 0;
  const wanted = endpoints.map((v) => String(v || '')).filter(Boolean);
  if (!wanted.length) return 0;
  const { error } = await svc().from('push_subs').delete().in('endpoint', wanted);
  if (error) return 0;
  return wanted.length;
}

export async function pushToUsers(usernames: string[], note: {
  title?: string;
  body?: string;
  url?: string;
  tag?: string;
}) {
  const secret = String((await getProp(PUSH_SECRET_PROP)) || '');
  const origin = String((await getProp(PUSH_ORIGIN_PROP)) || '');
  if (!secret || !origin || !usernames || !usernames.length) {
    return { sent: 0, failed: 0, subscriptions: 0 };
  }

  const wanted: Record<string, true> = {};
  for (const name of usernames) {
    const key = String(name || '').toLowerCase();
    if (key) wanted[key] = true;
  }

  const { data, error } = await svc()
    .from('push_subs')
    .select('endpoint,p256dh,auth,username');
  if (error) return { sent: 0, failed: 0, subscriptions: 0 };

  const subs: { endpoint: string; keys: { p256dh: string; auth: string } }[] = [];
  const seen: Record<string, true> = {};
  for (const row of data ?? []) {
    if (!wanted[String(row.username || '').toLowerCase()]) continue;
    const endpoint = String(row.endpoint || '');
    if (!endpoint || !row.p256dh || !row.auth || seen[endpoint]) continue;
    seen[endpoint] = true;
    subs.push({ endpoint, keys: { p256dh: String(row.p256dh), auth: String(row.auth) } });
  }

  if (!subs.length) return { sent: 0, failed: 0, subscriptions: 0 };

  const payload = {
    notification: {
      title: String(note.title || 'TPFX Workspace').slice(0, 90),
      body: String(note.body || '').slice(0, 180),
      url: String(note.url || './index.html').slice(0, 300),
      tag: String(note.tag || 'tpfx').slice(0, 60),
    },
    subs: subs.slice(0, 100),
  };

  let response: Response;
  try {
    response = await fetch(origin + '/api/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-push-secret': secret },
      body: JSON.stringify(payload),
    });
  } catch (e) {
    console.error('Relay push tidak dapat dihubungi:', e);
    return { sent: 0, failed: subs.length, subscriptions: subs.length };
  }

  let result: { sent?: number; failed?: number; gone?: unknown } = {};
  try {
    result = await response.json();
  } catch {
    result = {};
  }

  if (Array.isArray(result.gone) && result.gone.length) {
    await removePushEndpoints(result.gone);
  }

  return {
    sent: Number(result.sent) || 0,
    failed: Number(result.failed) || 0,
    subscriptions: subs.length,
  };
}

// Kirim push tanpa menahan respons; kegagalan hanya dicatat.
export function pushQuiet(fn: () => Promise<unknown>): void {
  const task = fn().catch((e) => console.error('Notifikasi push gagal:', e));
  try {
    const runtime = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
    if (runtime?.waitUntil) runtime.waitUntil(task);
  } catch {
    // diabaikan
  }
}

export async function testPush(t: string) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };

  const result = await pushToUsers([ctx.username], {
    title: 'TPFX Workspace',
    body: 'Notifikasi HP aktif. Pesan baru akan muncul di sini.',
    url: './index.html#chat=global',
    tag: 'tpfx-test',
  });

  return {
    ok: 1,
    sent: result.sent,
    failed: result.failed,
    subscriptions: result.subscriptions,
  };
}

export { PUSH_SECRET_PROP, PUSH_ORIGIN_PROP, PUSH_CONTACT_PROP, delProp };
