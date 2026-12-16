// Story 24 jam: teks, foto, video + daftar penonton.

import { callerContext, svc, teamKey, teamRecipients } from './core.ts';
import { CHAT_FILE_MAX_BYTES, attachmentUrls, isStorageId, removeStorageFile } from './media.ts';
import { pushQuiet, pushToUsers } from './push.ts';
import { socialUsers } from './social.ts';

const STORY_TTL_MS = 24 * 60 * 60 * 1000;
const STORY_PER_USER_LIMIT = 10;
const STORY_TEXT_MAX = 200;
const STORY_CAPTION_MAX = 200;

type StoryRow = {
  id: string;
  username: string;
  nama: string;
  kind: string;
  body: string;
  file_id: string;
  file_name: string;
  mime_type: string;
  size: number;
  ts: number;
  expires: number;
  viewers: string[];
};

function viewerList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const list: string[] = [];
  for (const item of value) {
    const key = String(item || '').trim().toLowerCase();
    if (key && list.indexOf(key) < 0) list.push(key);
    if (list.length >= 200) break;
  }
  return list;
}

function storyFileAllowed(kind: string, mime: string): boolean {
  const value = String(mime || '').toLowerCase().split(';')[0].trim();
  if (kind === 'image') return /^image\/(?:jpeg|png|webp|gif)$/.test(value);
  if (kind === 'video') return /^video\/(?:mp4|webm|quicktime|x-m4v|3gpp)$/.test(value);
  return false;
}

function storyFileInput(value: unknown, kind: string) {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const id = String(raw.id || '').trim();
  if (!isStorageId(id) && !/^[A-Za-z0-9_-]{10,}$/.test(id)) return null;
  const mime = String(raw.mime || '').toLowerCase().split(';')[0].trim();
  if (!storyFileAllowed(kind, mime)) return null;
  return {
    id,
    mime: mime.slice(0, 120),
    name: String(raw.name || 'Story').replace(/[\r\n\t]+/g, ' ').slice(0, 120) || 'Story',
    size: Math.max(0, Math.min(CHAT_FILE_MAX_BYTES, Number(raw.size) || 0)),
  };
}

function storyFileFromRow(row: StoryRow) {
  const id = String(row.file_id || '').trim();
  if (!id) return null;
  if (!isStorageId(id) && !/^[A-Za-z0-9_-]{10,}$/.test(id)) return null;
  const kind = String(row.kind || 'image');
  const urls = attachmentUrls(id, kind === 'video' ? 'file' : 'image');
  if (!urls) return null;
  return {
    kind,
    id,
    name: String(row.file_name || 'Story'),
    mime: String(row.mime_type || ''),
    size: Number(row.size) || 0,
    url: urls.url,
  };
}

// Story terbaru yang terlihat pemanggil (untuk notifikasi dalam aplikasi).
export async function latestTeamStory(ctx: { username: string; team: string; root: boolean }) {
  const now = Date.now();
  const { data, error } = await svc()
    .from('stories')
    .select('id,username,nama,ts,expires')
    .gt('expires', now)
    .order('ts', { ascending: false })
    .limit(40);
  if (error) throw new Error(error.message);

  const visible = await socialUsers(ctx.root ? null : ctx.team);
  const me = String(ctx.username || '').toLowerCase();

  let newest: { id: string; username: string; nama: string; ts: number } | null = null;
  for (const row of data ?? []) {
    const author = String(row.username || '').toLowerCase();
    if (!author || author === me || !visible[author]) continue;
    if (!newest || Number(row.ts) > newest.ts) {
      newest = {
        id: String(row.id),
        username: String(row.username),
        nama: String(row.nama || author),
        ts: Number(row.ts) || 0,
      };
    }
  }
  return newest;
}

export async function viewStory(t: string, id: unknown) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };

  const storyId = String(id || '').trim();
  if (!storyId) return { err: 'Story tidak ditemukan' };

  const { data, error } = await svc().from('stories').select('*').eq('id', storyId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return { err: 'Story tidak ditemukan' };

  const story = data as StoryRow;
  const viewer = ctx.username.toLowerCase();
  const author = String(story.username || '').toLowerCase();

  // Story teks tidak punya statistik penonton, sama seperti WhatsApp.
  if (String(story.kind || 'text') === 'text' || author === viewer) {
    return { ok: 1, views: viewerList(story.viewers).length };
  }

  const viewers = viewerList(story.viewers);
  if (viewers.indexOf(viewer) < 0) {
    viewers.push(viewer);
    const { error: updateError } = await svc()
      .from('stories')
      .update({ viewers })
      .eq('id', storyId);
    if (updateError) throw new Error(updateError.message);
  }

  return { ok: 1, views: viewers.length };
}

export async function addStory(t: string, kind: unknown, text: unknown, file: unknown) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };

  const storyKind = String(kind || '').toLowerCase();
  if (['image', 'video', 'text'].indexOf(storyKind) < 0) {
    return { err: 'Jenis story tidak dikenal' };
  }

  const body = String(text || '').replace(/[\r\n\t]{2,}/g, ' ').trim();
  const limit = storyKind === 'text' ? STORY_TEXT_MAX : STORY_CAPTION_MAX;
  if (body.length > limit) return { err: 'Teks story maksimal ' + limit + ' karakter' };
  if (storyKind === 'text' && !body) return { err: 'Teks story tidak boleh kosong' };

  let input: ReturnType<typeof storyFileInput> = null;
  if (storyKind !== 'text') {
    input = storyFileInput(file, storyKind);
    if (!input) return { err: 'File story tidak valid atau formatnya tidak didukung' };
  }

  const now = Date.now();
  const s = svc();

  const { data: mine, error: mineError } = await s
    .from('stories')
    .select('id')
    .eq('username', ctx.username)
    .gt('expires', now);
  if (mineError) throw new Error(mineError.message);
  if ((mine ?? []).length >= STORY_PER_USER_LIMIT) {
    return { err: 'Maksimal ' + STORY_PER_USER_LIMIT + ' story aktif. Hapus story lama dulu.' };
  }

  const id = crypto.randomUUID();
  const { error } = await s.from('stories').insert({
    id,
    username: ctx.username,
    nama: String(ctx.account.nama || ctx.username),
    kind: storyKind,
    body,
    file_id: input ? input.id : '',
    file_name: input ? input.name : '',
    mime_type: input ? input.mime : '',
    size: input ? input.size : 0,
    ts: now,
    expires: now + STORY_TTL_MS,
    viewers: [],
  });
  if (error) throw new Error(error.message);

  const storyText = body || (storyKind === 'text' ? '' : (storyKind === 'video' ? 'Video baru' : 'Foto baru'));
  const recipients = (await teamRecipients(ctx.team))
    .filter((name) => name && name.toLowerCase() !== ctx.username.toLowerCase());
  pushQuiet(() => pushToUsers(recipients, {
    title: String(ctx.account.nama || ctx.username) + ' menambahkan story',
    body: storyText,
    url: './index.html#story=' + encodeURIComponent(ctx.username),
    tag: 'tpfx-story-' + id,
  }));

  return {
    ok: 1,
    story: {
      id,
      username: ctx.username,
      nama: String(ctx.account.nama || ctx.username),
      kind: storyKind,
      text: body,
      file: input ? Object.assign({}, input, { type: storyKind }) : null,
      ts: now,
      expires: now + STORY_TTL_MS,
    },
  };
}

export async function listStories(t: string) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };

  const now = Date.now();
  const s = svc();
  const { data, error } = await s
    .from('stories')
    .select('*')
    .order('ts', { ascending: true })
    .limit(2000);
  if (error) throw new Error(error.message);

  const profiles = await socialUsers(ctx.root ? null : ctx.team);
  const expired: StoryRow[] = [];
  const stories = [];

  for (const row of (data ?? []) as StoryRow[]) {
    const author = String(row.username || '').toLowerCase();
    if (!author) continue;
    if ((Number(row.expires) || 0) <= now) {
      expired.push(row);
      continue;
    }
    if (!ctx.root && !profiles[author]) continue;

    const profile = profiles[author] || ({} as { nama?: string; photoUrl?: string });
    const story: Record<string, unknown> = {
      id: String(row.id),
      username: String(row.username),
      nama: String(row.nama || profile.nama || row.username),
      photoUrl: String(profile.photoUrl || ''),
      kind: String(row.kind || 'text'),
      text: String(row.body || ''),
      file: storyFileFromRow(row),
      ts: Number(row.ts) || 0,
      expires: Number(row.expires) || 0,
    };
    if (author === ctx.username.toLowerCase()) story.viewers = viewerList(row.viewers);
    stories.push(story);
  }

  if (expired.length) {
    const ids = expired.map((row) => String(row.id));
    await s.from('stories').delete().in('id', ids);
    for (const row of expired) {
      if (row.file_id) removeStorageFile(String(row.file_id));
    }
  }

  return { rows: stories };
}

export async function deleteStory(t: string, id: unknown) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };

  const storyId = String(id || '').trim();
  if (!storyId) return { err: 'Story tidak ditemukan' };

  const { data, error } = await svc().from('stories').select('*').eq('id', storyId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return { err: 'Story tidak ditemukan' };

  const story = data as StoryRow;
  const isMine = String(story.username || '').toLowerCase() === ctx.username.toLowerCase();
  if (!isMine && !ctx.root) {
    return { err: 'Hanya pembuatnya yang dapat menghapus story ini' };
  }

  const { error: deleteError } = await svc().from('stories').delete().eq('id', storyId);
  if (deleteError) throw new Error(deleteError.message);
  if (story.file_id) removeStorageFile(String(story.file_id));

  return { ok: 1 };
}

export { teamKey };
