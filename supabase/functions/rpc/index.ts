// Endpoint RPC TPFX di Supabase Edge Functions.
// Kontraknya sama dengan Apps Script lama: POST { fn, args } -> { result } / { error }.

import * as accounts from './accounts.ts';
import * as contacts from './contacts.ts';
import * as chat from './chat.ts';
import * as social from './social.ts';
import * as stories from './stories.ts';
import * as push from './push.ts';
import * as signals from './signals.ts';
import * as media from './media.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type, x-supabase-api-version',
  'Access-Control-Max-Age': '86400',
};

type Handler = (...args: never[]) => Promise<unknown>;

const routes: Record<string, Handler> = {
  // akun & sesi
  login: accounts.login,
  logout: accounts.logout,
  ubahPassword: accounts.ubahPassword,
  checkSession: accounts.checkSession,
  loadState: accounts.loadState,
  saveState: accounts.saveState,
  dashboardDM: accounts.dashboardDM,

  // profil & lokasi
  updateProfile: accounts.updateProfile,
  updateProfilePhoto: accounts.updateProfilePhoto,
  updateContactDetails: accounts.updateContactDetails,
  shareLocation: accounts.shareLocation,
  clearLocation: accounts.clearLocation,
  teamLocations: accounts.teamLocations,

  // unggah media
  uploadImg: media.uploadImg,
  uploadChatFile: media.uploadChatFile,

  // manajemen akun
  listUsers: accounts.listUsers,
  createUser: accounts.createUser,
  resetBDOPassword: accounts.resetBDOPassword,
  updateBDOTarget: accounts.updateBDOTarget,
  deleteUser: accounts.deleteUser,

  // status penyimpanan
  storageReport: accounts.storageReport,
  storageCleanup: accounts.storageCleanup,

  // database calon nasabah
  databaseData: contacts.databaseData,
  importContacts: contacts.importContacts,
  importPhoneContacts: contacts.importPhoneContacts,
  setContactStatus: contacts.setContactStatus,
  addContactToPipeline: contacts.addContactToPipeline,

  // ringkasan & prospek
  teamLeads: social.teamLeads,

  // feed sosial
  socialFeed: social.socialFeed,
  recentPosts: social.recentPosts,
  createPost: social.createPost,
  deletePost: social.deletePost,
  togglePostLike: social.togglePostLike,
  togglePostPin: social.togglePostPin,
  postComments: social.postComments,
  addPostComment: social.addPostComment,

  // chat
  chatNotificationSummary: chat.chatNotificationSummary,
  chatContacts: chat.chatContacts,
  chatHistory: chat.chatHistory,
  chatSync: chat.chatSync,
  chatSearch: chat.chatSearch,
  sendChat: chat.sendChat,
  chatGroups: chat.chatGroups,
  createChatGroup: chat.createChatGroup,
  deleteChatGroup: chat.deleteChatGroup,
  groupHistory: chat.groupHistory,
  sendGroupChat: chat.sendGroupChat,
  globalChatHistory: chat.globalChatHistory,
  sendGlobalChat: chat.sendGlobalChat,

  // story
  addStory: stories.addStory,
  listStories: stories.listStories,
  deleteStory: stories.deleteStory,
  viewStory: stories.viewStory,

  // notifikasi push
  pushConfig: push.pushConfig,
  setPushConfig: push.setPushConfig,
  subscribePush: push.subscribePush,
  unsubscribePush: push.unsubscribePush,
  testPush: push.testPush,

  // panggilan
  sendSignal: signals.sendSignal,
  pullSignals: signals.pullSignals,
  callConfig: signals.callConfig,
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Gunakan POST' }, 405);

  let payload: { fn?: string; args?: unknown[] };
  try {
    payload = await req.json();
  } catch {
    return json({ error: 'Body bukan JSON valid' });
  }

  const fn = String(payload?.fn || '');
  const args = Array.isArray(payload?.args) ? payload.args : [];
  const handler = routes[fn];
  if (!handler) {
    return json({ error: 'Fungsi tidak dikenal: ' + fn });
  }

  try {
    const result = await (handler as unknown as (...a: unknown[]) => Promise<unknown>)(...args);
    return json({ result: result === undefined ? { ok: 1 } : result });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`rpc ${fn} gagal:`, message);
    return json({ error: message });
  }
});
