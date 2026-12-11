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

async function conversationSummary(db: DatabaseClient, conversationId: string, userId: string, directory: Awaited<ReturnType<typeof getChatDirectory>>) {
  const [conversation, participants, recentMessage] = await Promise.all([
    db.from('chat_conversations').select('id,kind,title,created_at,last_message_at').eq('id', conversationId).single(),
    db.from('chat_participants').select('user_id,last_read_at').eq('conversation_id', conversationId),
    db.from('chat_messages').select('id,sender_id,body,message_type,created_at').eq('conversation_id', conversationId).order('created_at', { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (conversation.error || !conversation.data) throw conversation.error || new HttpError(404, 'Conversation not found.');
  if (participants.error) throw participants.error;
  if (recentMessage.error) throw recentMessage.error;
  const participantRows = participants.data || [];
  const otherPeople = participantRows.filter((participant) => participant.user_id !== userId).map((participant) => directory.byId.get(participant.user_id)).filter((person): person is ChatPerson => Boolean(person));
  const myMembership = participantRows.find((participant) => participant.user_id === userId);
  const lastReadAt = myMembership?.last_read_at || new Date(0).toISOString();
  const unread = await db.from('chat_messages').select('id', { count: 'exact', head: true }).eq('conversation_id', conversationId).neq('sender_id', userId).gt('created_at', lastReadAt);
  if (unread.error) throw unread.error;
  const preview = recentMessage.data ? (recentMessage.data.message_type === 'code' ? 'Code snippet' : recentMessage.data.body?.trim() || 'Attachment') : 'Start a conversation';
  const title = conversation.data.kind === 'direct' ? (otherPeople[0]?.fullName || 'Direct message') : (conversation.data.title?.trim() || otherPeople.map((person) => person.fullName).join(', '));
  return { id: conversation.data.id, kind: conversation.data.kind as 'direct' | 'group', title, createdAt: conversation.data.created_at, lastMessageAt: conversation.data.last_message_at, lastMessage: preview.slice(0, 120), lastMessageSenderId: recentMessage.data?.sender_id || null, unreadCount: unread.count || 0, participants: otherPeople };
}

async function verifyUploadedAttachment(db: DatabaseClient, userId: string, input: ChatAttachmentInput) {
  const fileName = safeChatFileName(input.fileName);
  const parts = input.storagePath.split('/');
  if (parts.length !== 3 || parts[0] !== userId || !z.uuid().safeParse(parts[1]).success || parts[2] !== fileName || input.storagePath.length > 600) {
    throw new HttpError(400, 'An uploaded chat file has an invalid storage path.');
  }
  const kind = classifyChatAttachment(fileName, input.mimeType, input.sizeBytes);
  if (!kind || input.sizeBytes > STAFF_CHAT_MAX_FILE_BYTES) {
    throw new HttpError(400, 'One of the selected chat files is not an allowed type or size.');
  }
  const listed = await db.storage.from(STAFF_CHAT_BUCKET).list(parts[0] + '/' + parts[1], { limit: 20 });
  if (listed.error) throw listed.error;
  const stored = (listed.data || []).find((file) => file.name === fileName);
  const metadata = stored?.metadata as { size?: number; mimetype?: string } | null | undefined;
  if (!stored || (metadata?.size !== undefined && Number(metadata.size) !== input.sizeBytes)) {
    throw new HttpError(400, 'A chat attachment could not be verified. Please upload it again.');
  }
  if (metadata?.mimetype && metadata.mimetype !== input.mimeType) {
    throw new HttpError(400, 'A chat attachment MIME type does not match its uploaded file.');
  }
  return { storage_path: input.storagePath, file_name: fileName, mime_type: input.mimeType, size_bytes: input.sizeBytes, kind };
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
