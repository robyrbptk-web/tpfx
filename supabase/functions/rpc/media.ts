// Upload media ke Supabase Storage dan pembentukan URL lampiran.
// ID lampiran baru berformat "sb:<bucket>/<path>"; ID lama (Google Drive)
// tetap dibaca supaya riwayat chat/story lama tidak hilang.

import { svc, storagePublicUrl, callerContext, touchSession } from './core.ts';

export const CHAT_FILE_MAX_BYTES = 8 * 1024 * 1024;

export type Attachment = {
  kind: 'image' | 'audio' | 'file';
  id: string;
  name: string;
  mime: string;
  size: number;
  url: string;
  openUrl: string;
};

export function chatFileKind(mime: string): 'image' | 'audio' | 'video' | 'file' {
  const value = String(mime || '').toLowerCase();
  if (value.indexOf('image/') === 0) return 'image';
  if (value.indexOf('audio/') === 0) return 'audio';
  if (value.indexOf('video/') === 0) return 'video';
  return 'file';
}

// Daftar jenis file yang diizinkan, sama dengan backend Apps Script lama.
export function chatFileAllowed(kind: string, mime: string): boolean {
  const value = String(mime || '').toLowerCase().split(';')[0].trim();
  if (kind === 'image') return /^image\/(?:jpeg|png|webp|gif)$/.test(value);
  if (kind === 'video') return /^video\/(?:mp4|webm|quicktime|x-m4v|3gpp)$/.test(value);
  if (kind === 'audio') {
    return /^audio\/(?:webm|ogg|mp4|mpeg|mp3|wav|x-m4a|m4a)$/.test(value);
  }
  return /^(?:application\/pdf|text\/plain|text\/csv|application\/msword|application\/vnd\.ms-excel|application\/vnd\.ms-powerpoint|application\/vnd\.openxmlformats-officedocument\.(?:wordprocessingml\.document|spreadsheetml\.sheet|presentationml\.presentation)|application\/zip|application\/x-zip-compressed|application\/vnd\.rar)$/
    .test(value);
}

export function isStorageId(id: string): boolean {
  return String(id || '').indexOf('sb:') === 0;
}

export function legacyDriveId(id: string): boolean {
  return /^[A-Za-z0-9_-]{10,}$/.test(String(id || ''));
}

export function attachmentUrls(id: string, kind: string): { url: string; openUrl: string } | null {
  const value = String(id || '').trim();
  if (!value) return null;
  if (isStorageId(value)) {
    const path = value.slice(3);
    const url = storagePublicUrl(path.split('/')[0], path.split('/').slice(1).join('/'));
    return { url, openUrl: url };
  }
  if (legacyDriveId(value)) {
    return {
      url: kind === 'image'
        ? 'https://drive.google.com/thumbnail?id=' + value + '&sz=w1600'
        : 'https://drive.google.com/uc?export=download&id=' + value,
      openUrl: 'https://drive.google.com/file/d/' + value + '/view',
    };
  }
  return null;
}

export function attachmentInput(value: unknown): Attachment | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const id = String(raw.id || '').trim();
  if (!id) return null;
  if (!isStorageId(id) && !legacyDriveId(id)) return null;
  if (isStorageId(id) && !/^sb:[A-Za-z0-9._/-]+$/.test(id)) return null;

  const rawKind = String(raw.kind || '').toLowerCase();
  const kind = (['image', 'audio', 'file'].indexOf(rawKind) >= 0 ? rawKind : 'file') as Attachment['kind'];
  const mime = String(raw.mime || '').toLowerCase().split(';')[0].trim().slice(0, 120);
  const name = String(raw.name || 'Lampiran').replace(/[\r\n\t]+/g, ' ').slice(0, 120) || 'Lampiran';
  const size = Math.max(0, Math.min(CHAT_FILE_MAX_BYTES, Number(raw.size) || 0));
  const urls = attachmentUrls(id, kind);
  if (!urls) return null;
  return { kind, id, mime, name, size, url: urls.url, openUrl: urls.openUrl };
}

export function attachmentFromMessage(row: {
  kind?: string | null;
  file_id?: string | null;
  file_name?: string | null;
  mime_type?: string | null;
  file_size?: number | string | null;
}): Attachment | null {
  const id = String(row.file_id || '').trim();
  if (!id) return null;
  if (!isStorageId(id) && !legacyDriveId(id)) return null;

  const rawKind = String(row.kind || '').toLowerCase();
  const kind = (['image', 'audio', 'file'].indexOf(rawKind) >= 0 ? rawKind : 'file') as Attachment['kind'];
  const urls = attachmentUrls(id, kind);
  if (!urls) return null;

  return {
    kind,
    id,
    name: String(row.file_name || 'Lampiran'),
    mime: String(row.mime_type || ''),
    size: Number(row.file_size) || 0,
    url: urls.url,
    openUrl: urls.openUrl,
  };
}

export function attachmentPreview(attachment: Attachment | null): string {
  if (!attachment) return '';
  if (attachment.kind === 'image') return '📷 Foto';
  if (attachment.kind === 'audio') return '🎤 Pesan suara';
  return '📎 ' + String(attachment.name || 'Lampiran');
}

// Hapus objek Storage untuk ID berformat "sb:<bucket>/<path>"; ID Drive lama
// dibiarkan (tidak bisa dihapus dari Supabase).
export function removeStorageFile(id: string): void {
  const value = String(id || '');
  if (!isStorageId(value)) return;
  const parts = value.slice(3).split('/');
  const bucket = parts[0];
  const path = parts.slice(1).join('/');
  if (!bucket || !path) return;
  svc().storage.from(bucket).remove([path]).catch((e) => {
    console.error('Gagal menghapus file Storage:', e);
  });
}

function decodeBase64(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function safeName(value: unknown, fallback: string): string {
  return String(value || '')
    .replace(/[^\w.\- ()\[\]]+/g, '_')
    .slice(-80) || fallback;
}

async function upload(
  bucket: string,
  path: string,
  bytes: Uint8Array,
  contentType: string,
): Promise<string> {
  const { error } = await svc().storage.from(bucket).upload(path, bytes, {
    contentType,
    upsert: false,
  });
  if (error) throw new Error('Gagal mengunggah file: ' + error.message);
  return 'sb:' + bucket + '/' + path;
}

// uploadImg: foto profil / bukti aktivitas / foto postingan (data URL gambar).
export async function uploadImg(t: string, dataUrl: string): Promise<string> {
  const ctx = await callerContext(t);
  if (!ctx) throw new Error('auth');
  await touchSession(t, ctx.username);

  const raw = String(dataUrl || '');
  if (raw.length > 8 * 1024 * 1024) throw new Error('Ukuran gambar terlalu besar');

  const match = raw.match(/^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/i);
  if (!match) throw new Error('Format gambar tidak valid');

  const bytes = decodeBase64(match[1]);
  const ext = (raw.match(/^data:image\/(jpeg|png|webp)/i)?.[1] || 'jpeg').replace('jpeg', 'jpg');
  const mime = 'image/' + (ext === 'jpg' ? 'jpeg' : ext);
  const path = ctx.username.toLowerCase() + '_' + Date.now() + '_' + crypto.randomUUID().slice(0, 8) + '.' + ext;
  const id = await upload('activity', path, bytes, mime);
  return attachmentUrls(id, 'image')!.url;
}

// uploadChatFile: lampiran chat / story. Mengembalikan objek file seperti GAS.
export async function uploadChatFile(
  t: string,
  dataUrl: string,
  name: unknown,
  mime: unknown,
  bucket = 'chat-files',
) {
  const ctx = await callerContext(t);
  if (!ctx) return { err: 'AUTH' };
  await touchSession(t, ctx.username);

  const raw = String(dataUrl || '');
  const match = raw.match(/^data:([^;,]+)(?:;[^,]*)?;base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!match) return { err: 'Format lampiran tidak valid' };

  let type = String(mime || match[1] || '').toLowerCase().split(';')[0].trim();
  if (!type) type = 'application/octet-stream';

  const kind = chatFileKind(type);
  if (!chatFileAllowed(kind, type)) return { err: 'Jenis lampiran tidak didukung' };

  let bytes: Uint8Array;
  try {
    bytes = decodeBase64(match[2]);
  } catch {
    return { err: 'Lampiran rusak atau tidak dapat dibaca' };
  }
  if (!bytes.length) return { err: 'Lampiran kosong' };
  if (bytes.length > CHAT_FILE_MAX_BYTES) return { err: 'Ukuran lampiran maksimal 8 MB' };

  const fileName = safeName(name, 'lampiran');
  const path = ctx.username.toLowerCase() + '_' + Date.now() + '_' +
    crypto.randomUUID().slice(0, 8) + '_' + fileName;
  const id = await upload(bucket, path, bytes, type);

  return {
    ok: 1,
    file: {
      id,
      name: fileName,
      mime: type,
      size: bytes.length,
      kind,
    },
  };
}
