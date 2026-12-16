// Feed sosial: postingan, like, sematkan, komentar, dan aktivitas 30 hari.

import { callerContext, parseState, svc, teamKey, teamUserKeys, teamOf, findUser, isRootOrKepalaCabang } from './core.ts';
import { validImageUrl } from './accounts.ts';
import { pushQuiet, pushToUsers } from './push.ts';

type Profile = { nama: string; role: string; photoUrl: string; bio: string; wa: string };

export async function socialUsers(team: string | null): Promise<Record<string, Profile>> {
  const wanted = team == null ? null : teamKey(team);
  const { data, error } = await svc()
    .from('users')
    .select('username,nama,aktif,role,photo_url,team,bio,wa')
    .eq('aktif', 'Y');
  if (error) throw new Error(error.message);

  const users: Record<string, Profile> = {};
  for (const r of data ?? []) {
    const key = String(r.username || '').toLowerCase();
    if (!key) continue;
    if (wanted && teamKey(r.team) !== wanted) continue;
    users[key] = {
      nama: String(r.nama || r.username),
      role: String(r.role || 'BDO').toUpperCase(),
      photoUrl: String(r.photo_url || ''),
      bio: String(r.bio || ''),
      wa: String(r.wa || ''),
    };
  }
  return users;
}

type PostRow = {
  id: string;
  username: string;
  nama: string;
  body: string;
  ts: number;
  image_url: string;
};

function toPost(r: PostRow) {
  return {
    id: String(r.id),
    username: String(r.username),
    nama: String(r.nama || ''),
    text: String(r.body || ''),
    ts: Number(r.ts) || 0,
    imageUrl: String(r.image_url || ''),
    kind: 'post',
  };
}

export async function postData(
  limit?: number,
  allowed?: Record<string, true> | null,
): Promise<ReturnType<typeof toPost>[]> {
  const s = svc();
  let query = s.from('posts').select('id,username,nama,body,ts,image_url').order('ts', { ascending: false });
  if (limit) query = query.limit(limit);
  const { data, error } = await query;
  if (error) throw new Error(error.message);

  let rows = (data ?? []) as PostRow[];

  if (limit) {
    // Postingan yang disematkan selalu ikut walau sudah lewat batas terbaru.
    const ids = new Set(rows.map((r) => String(r.id)));
    const { data: pins } = await s.from('post_pins').select('post_id');
    const missing = (pins ?? [])
      .map((p) => String(p.post_id))
      .filter((id) => !ids.has(id));
    if (missing.length) {
      const { data: pinned } = await s
        .from('posts')
        .select('id,username,nama,body,ts,image_url')
        .in('id', missing);
      rows = rows.concat((pinned ?? []) as PostRow[]);
    }
  }

  return rows
    .filter((r) => String(r.body || '').trim() || String(r.image_url || '').trim())
    .filter((r) => !allowed || allowed[String(r.username).toLowerCase()])
    .map(toPost);
}

export async function enrichPosts(rows: ReturnType<typeof toPost>[], viewer: string, team: string) {
  const s = svc();
  const [{ data: likesRows }, { data: pinRows }, { data: commentRows }] = await Promise.all([
    s.from('post_likes').select('post_id,username'),
    s.from('post_pins').select('post_id'),
    s.from('post_comments').select('post_id'),
  ]);

  const likes: Record<string, number> = {};
  const liked: Record<string, true> = {};
  for (const r of likesRows ?? []) {
    const id = String(r.post_id || '');
    if (!id) continue;
    likes[id] = (likes[id] || 0) + 1;
    if (String(r.username || '').toLowerCase() === String(viewer).toLowerCase()) liked[id] = true;
  }

  const pins: Record<string, true> = {};
  for (const r of pinRows ?? []) if (r.post_id) pins[String(r.post_id)] = true;

  const comments: Record<string, number> = {};
  for (const r of commentRows ?? []) {
    const id = String(r.post_id || '');
    if (id) comments[id] = (comments[id] || 0) + 1;
  }

  const profiles = await socialUsers(team);
  return rows.map((post) => {
    const profile = profiles[String(post.username).toLowerCase()] || ({} as Profile);
    return Object.assign({}, post, {
      nama: post.nama || profile.nama || post.username,
      role: profile.role || '',
      profilePhoto: profile.photoUrl || '',
      likes: likes[post.id] || 0,
      liked: !!liked[post.id],
      pinned: !!pins[post.id],
      commentsCount: comments[post.id] || 0,
    });
  }).sort((a, b) => Number(b.pinned) - Number(a.pinned) || Number(b.ts) - Number(a.ts));
}

export async function socialFeed(t: string) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };

  const allowed = await teamUserKeys(ctx.team);
  const feed = await enrichPosts(await postData(100, allowed), ctx.username, ctx.team);
  const activeUsers = await socialUsers(ctx.team);

  const labels: Record<string, string> = {
    call: 'Mencatat panggilan',
    wa: 'Menghubungi calon nasabah',
    meet: 'Melakukan pertemuan',
    post: 'Mencatat aktivitas promosi',
    shot: 'Mengunggah bukti aktivitas',
  };
  const since = Date.now() - 30 * 864e5;

  for (const key of Object.keys(activeUsers)) {
    let state: Record<string, unknown>;
    try {
      state = await parseState(key);
    } catch {
      continue;
    }
    const acts = Array.isArray(state.acts) ? state.acts as Record<string, unknown>[] : [];
    for (const activity of acts) {
      const ts = Number(activity.ts) || 0;
      if (!ts || ts < since) continue;
      const profile = activeUsers[key];
      feed.push({
        id: 'activity-' + key + '-' + String(activity.id || ts),
        username: key,
        nama: profile.nama,
        role: profile.role,
        profilePhoto: profile.photoUrl,
        text: labels[String(activity.type)] || 'Mencatat aktivitas penjualan',
        ts,
        kind: 'activity',
      } as never);
    }
  }

  feed.sort((a, b) => Number(b.pinned) - Number(a.pinned) || Number(b.ts) - Number(a.ts));
  return { rows: feed.slice(0, 100) };
}

export async function recentPosts(t: string) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };
  return { rows: await enrichPosts(await postData(100, await teamUserKeys(ctx.team)), ctx.username, ctx.team) };
}

async function postInTeam(postId: string, allowedKeys: Record<string, true>): Promise<boolean> {
  const { data, error } = await svc()
    .from('posts')
    .select('username')
    .eq('id', String(postId))
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return false;
  return !!allowedKeys[String(data.username).toLowerCase()];
}

export async function createPost(t: string, text: unknown, imageUrl: unknown) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };

  const body = String(text || '').trim();
  const image = String(imageUrl || '').trim();
  if (!body && !image) return { err: 'Isi postingan atau foto wajib diisi' };
  if (body.length > 500) return { err: 'Postingan maksimal 500 karakter' };
  if (image && !validImageUrl(image)) return { err: 'URL foto postingan tidak valid' };

  const { error } = await svc().from('posts').insert({
    id: crypto.randomUUID(),
    username: ctx.username,
    nama: String(ctx.account.nama || ''),
    body,
    ts: Date.now(),
    image_url: image,
  });
  if (error) throw new Error(error.message);

  // Postingan BM/DM/Kepala Cabang adalah pengumuman: kirim push ke seluruh akun satu tim.
  if (ctx.role === 'BM' || ctx.role === 'DM' || (await isRootOrKepalaCabang(ctx.username))) {
    const { data } = await svc()
      .from('users')
      .select('username')
      .eq('aktif', 'Y');
    const recipients = (data ?? [])
      .map((r) => String(r.username))
      .filter((name) => name.toLowerCase() !== ctx.username.toLowerCase() && !!name);
    const teamRecipients = recipients.filter((name) => name);
    pushQuiet(() => pushToUsers(teamRecipients, {
      title: String(ctx.account.nama || 'Manajemen') + ' · Pengumuman',
      body: body || 'Postingan baru dengan foto',
      url: './index.html#feed',
      tag: 'tpfx-feed-' + ctx.username.toLowerCase(),
    }));
  }

  return { ok: 1 };
}

export async function deletePost(t: string, postId: unknown) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };
  const id = String(postId || '').trim();
  if (!id) return { err: 'ID postingan tidak valid' };

  const { data, error } = await svc()
    .from('posts')
    .select('id,username')
    .eq('id', id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return { err: 'Postingan tidak ditemukan' };
  if (String(data.username).toLowerCase() !== ctx.username.toLowerCase()) {
    return { err: 'Anda hanya dapat menghapus postingan sendiri' };
  }

  const s = svc();
  await s.from('posts').delete().eq('id', id);
  await s.from('post_likes').delete().eq('post_id', id);
  await s.from('post_pins').delete().eq('post_id', id);
  await s.from('post_comments').delete().eq('post_id', id);

  return { ok: 1 };
}

export async function togglePostLike(t: string, postId: unknown) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };
  const id = String(postId || '').trim();
  if (!(await postInTeam(id, await teamUserKeys(ctx.team)))) {
    return { err: 'Postingan tidak ditemukan' };
  }

  const s = svc();
  const { data: existing } = await s
    .from('post_likes')
    .select('post_id')
    .eq('post_id', id)
    .ilike('username', ctx.username)
    .maybeSingle();

  if (existing) {
    await s.from('post_likes').delete().eq('post_id', id).ilike('username', ctx.username);
    return { ok: 1, liked: false };
  }

  const { error } = await s.from('post_likes').insert({
    post_id: id,
    username: ctx.username,
    ts: Date.now(),
  });
  if (error) throw new Error(error.message);
  return { ok: 1, liked: true };
}

export async function togglePostPin(t: string, postId: unknown) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };
  const rootOrKepala = await isRootOrKepalaCabang(ctx.username);
  if (ctx.role !== 'BM' && ctx.role !== 'DM' && !rootOrKepala) {
    return { err: 'Hanya BM/DM/Kepala Cabang yang dapat menyematkan postingan' };
  }
  const id = String(postId || '').trim();
  if (!(await postInTeam(id, await teamUserKeys(ctx.team)))) {
    return { err: 'Postingan tidak ditemukan' };
  }

  const s = svc();
  const { data: existing } = await s
    .from('post_pins')
    .select('post_id')
    .eq('post_id', id)
    .maybeSingle();

  if (existing) {
    await s.from('post_pins').delete().eq('post_id', id);
    return { ok: 1, pinned: false };
  }

  const { error } = await s.from('post_pins').insert({
    post_id: id,
    username: ctx.username,
    ts: Date.now(),
  });
  if (error) throw new Error(error.message);
  return { ok: 1, pinned: true };
}

export async function postComments(t: string, postId: unknown) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };
  const id = String(postId || '').trim();
  if (!(await postInTeam(id, await teamUserKeys(ctx.team)))) {
    return { err: 'Postingan tidak ditemukan' };
  }

  const { data, error } = await svc()
    .from('post_comments')
    .select('id,post_id,username,body,ts')
    .eq('post_id', id)
    .order('ts', { ascending: true });
  if (error) throw new Error(error.message);

  const profiles = await socialUsers(ctx.team);
  const rows = (data ?? []).slice(-100).map((r) => {
    const profile = profiles[String(r.username).toLowerCase()] || ({} as Profile);
    return {
      id: String(r.id),
      username: String(r.username),
      nama: profile.nama || String(r.username),
      role: profile.role || '',
      photoUrl: profile.photoUrl || '',
      text: String(r.body || ''),
      ts: Number(r.ts) || 0,
    };
  });

  return { rows };
}

export async function addPostComment(t: string, postId: unknown, text: unknown) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };
  const id = String(postId || '').trim();
  const body = String(text || '').trim();
  if (!body) return { err: 'Komentar tidak boleh kosong' };
  if (body.length > 500) return { err: 'Komentar maksimal 500 karakter' };
  if (!(await postInTeam(id, await teamUserKeys(ctx.team)))) {
    return { err: 'Postingan tidak ditemukan' };
  }

  const { error } = await svc().from('post_comments').insert({
    id: crypto.randomUUID(),
    post_id: id,
    username: ctx.username,
    body,
    ts: Date.now(),
  });
  if (error) throw new Error(error.message);

  return { ok: 1 };
}

// Daftar lead seluruh BDO/SALES satu tim (dipakai manajer).
export async function teamLeads(t: string) {
  const ctx = await callerContext(t);
  const rootOrKepala = await isRootOrKepalaCabang(ctx?.username || '');
  if (!ctx) return { err: 'AUTH' };
  if (ctx.role !== 'BDO' && ctx.role !== 'SALES' && !rootOrKepala) return { err: 'Akses ditolak' };

  const { data, error } = await svc()
    .from('users')
    .select('username,nama,role,team,aktif')
    .eq('aktif', 'Y');
  if (error) throw new Error(error.message);

  const owners: Record<string, string> = {};
  for (const r of data ?? []) {
    const role = String(r.role || '').toUpperCase();
    if (role !== 'BDO' && role !== 'SALES') continue;
    if (!rootOrKepala && teamKey(r.team) !== ctx.teamKey) continue;
    owners[String(r.username).toLowerCase()] = String(r.nama || r.username);
  }

  const rows: Record<string, unknown>[] = [];
  for (const key of Object.keys(owners)) {
    const state = await parseState(key);
    if (!state || !Array.isArray(state.leads)) {
      throw new Error('Format daftar lead tidak valid untuk akun ' + owners[key]);
    }
    for (const lead of state.leads as Record<string, unknown>[]) {
      if (!lead || typeof lead !== 'object') {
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
        owner: owners[key],
      });
    }
  }

  rows.sort((a, b) => String(b.c).localeCompare(String(a.c)));
  return { rows };
}

// Dipakai deleteUser di accounts.ts (dipisah agar tidak ada impor melingkar).
export async function purgeSocialData(username: string) {
  const key = String(username || '').toLowerCase();
  if (!key) return;
  const user = await findUser(username);
  if (user) return; // masih aktif: jangan hapus apa pun
  const s = svc();
  await s.from('posts').delete().eq('username', username);
  await s.from('messages').delete().eq('from_user', username);
  await s.from('messages').delete().eq('to_target', username);
}
