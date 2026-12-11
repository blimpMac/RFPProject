import { z } from 'zod';
import { requireStaff } from '../lib/auth.js';
import { ensureMethod, HttpError, json, readJson } from '../lib/http.js';
import type { DatabaseClient, RouteHandler } from './context.js';
import {
  chatRoleLabel, classifyChatAttachment, directConversationKey, isStaffChatEligible,
  safeChatFileName, STAFF_CHAT_BUCKET, STAFF_CHAT_MAX_FILE_BYTES,
  STAFF_CHAT_MAX_FILES_PER_MESSAGE, STAFF_CHAT_MAX_TOTAL_BYTES, STAFF_CHAT_ROLES,
} from '../services/staff-chat.js';

const chatApiRoles = [...STAFF_CHAT_ROLES, 'it_administrator'];
const signedUrlTtlSeconds = 600;
type ChatPerson = { id: string; fullName: string; department: string | null; roles: string[]; roleLabel: string };
type ChatAttachmentInput = { storagePath: string; fileName: string; mimeType: string; sizeBytes: number };

async function requireChatStaff(event: Parameters<RouteHandler>[0]['event']) {
  const staff = await requireStaff(event, chatApiRoles);
  if (!isStaffChatEligible(staff.roles, staff.roles.includes('it_administrator'))) {
    throw new HttpError(403, 'Staff Chat is available only to Finance, Department Heads and IT.');
  }
  return staff;
}

async function getChatDirectory(db: DatabaseClient) {
  const [profiles, roleRows, itRows] = await Promise.all([
    db.from('profiles').select('id,full_name,department,active').eq('active', true).order('full_name'),
    db.from('user_roles').select('user_id,role').in('role', [...STAFF_CHAT_ROLES]),
    db.from('it_administrators').select('user_id').eq('active', true),
  ]);
  for (const result of [profiles, roleRows, itRows]) if (result.error) throw result.error;
  const rolesByUser = new Map<string, string[]>();
  for (const row of roleRows.data || []) rolesByUser.set(row.user_id, [...(rolesByUser.get(row.user_id) || []), String(row.role)]);
  const itIds = new Set((itRows.data || []).map((row) => row.user_id));
  const people: ChatPerson[] = (profiles.data || []).filter((profile) => isStaffChatEligible(rolesByUser.get(profile.id) || [], itIds.has(profile.id))).map((profile) => {
    const roles = rolesByUser.get(profile.id) || [];
    const isIT = itIds.has(profile.id);
    return { id: profile.id, fullName: profile.full_name?.trim() || 'Staff account', department: profile.department || null, roles: isIT ? ['it_administrator'] : roles, roleLabel: chatRoleLabel(roles, isIT) };
  });
  return { people, byId: new Map(people.map((person) => [person.id, person])) };
}

async function assertConversationMember(db: DatabaseClient, conversationId: string, userId: string) {
  const result = await db.from('chat_participants').select('conversation_id,last_read_at').eq('conversation_id', conversationId).eq('user_id', userId).maybeSingle();
  if (result.error) throw result.error;
  if (!result.data) throw new HttpError(404, 'Conversation not found.');
  return result.data as { conversation_id: string; last_read_at: string };
}

export const handleChatRoutes: RouteHandler = async ({ event, route, db }) => {
  if (!route.startsWith('chat/')) return undefined;
  const staff = await requireChatStaff(event);
  if (route === 'chat/people') {
    ensureMethod(event, 'GET');
    const directory = await getChatDirectory(db);
    return json(200, { ok: true, people: directory.people.filter((person) => person.id !== staff.user.id) });
  }
  if (route === 'chat/online') {
    ensureMethod(event, 'GET');
    const directory = await getChatDirectory(db);
    const recentAfter = new Date(Date.now() - 180000).toISOString();
    const presence = await db.from('staff_presence').select('user_id,last_seen_at').is('signed_out_at', null).gte('last_seen_at', recentAfter);
    if (presence.error) throw presence.error;
    const eligibleIds = new Set(directory.people.map((person) => person.id));
    const onlineUserIds = [...new Set((presence.data || []).map((row) => row.user_id).filter((id) => eligibleIds.has(id)))];
    return json(200, { ok: true, onlineUserIds, onlineCount: onlineUserIds.length });
  }
  throw new HttpError(404, 'Staff Chat route not found.');
};
