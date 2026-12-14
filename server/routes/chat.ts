import { z } from 'zod';
import { chatAttachmentPreviewKind } from '../../shared/chat-behavior.js';
import { requireStaff } from '../lib/auth.js';
import { ensureMethod, HttpError, json, readJson } from '../lib/http.js';
import type { DatabaseClient, RouteHandler } from './context.js';
import {
  chatRoleLabel,
  classifyChatAttachment,
  directConversationKey,
  isStaffChatEligible,
  safeChatFileName,
  STAFF_CHAT_BUCKET,
  STAFF_CHAT_MAX_FILE_BYTES,
  STAFF_CHAT_MAX_FILES_PER_MESSAGE,
  STAFF_CHAT_MAX_TOTAL_BYTES,
  STAFF_CHAT_ROLES,
} from '../services/staff-chat.js';

const chatApiRoles = [...STAFF_CHAT_ROLES, 'it_administrator'];
const signedUrlTtlSeconds = 600;
type ChatPerson = {
  id: string;
  fullName: string;
  department: string | null;
  roles: string[];
  roleLabel: string;
};
type ChatAttachmentInput = {
  storagePath: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
};

async function requireChatStaff(event: Parameters<RouteHandler>[0]['event']) {
  const staff = await requireStaff(event, chatApiRoles);
  if (!isStaffChatEligible(staff.roles, staff.roles.includes('it_administrator'))) {
    throw new HttpError(403, 'Staff Chat is available only to Finance, Department Heads and IT.');
  }
  return staff;
}

async function getChatDirectory(db: DatabaseClient) {
  const [profiles, roleRows, itRows] = await Promise.all([
    db
      .from('profiles')
      .select('id,full_name,department,active')
      .eq('active', true)
      .order('full_name'),
    db
      .from('user_roles')
      .select('user_id,role')
      .in('role', [...STAFF_CHAT_ROLES]),
    db.from('it_administrators').select('user_id').eq('active', true),
  ]);
  for (const result of [profiles, roleRows, itRows]) if (result.error) throw result.error;
  const rolesByUser = new Map<string, string[]>();
  for (const row of roleRows.data || [])
    rolesByUser.set(row.user_id, [...(rolesByUser.get(row.user_id) || []), String(row.role)]);
  const itIds = new Set((itRows.data || []).map((row) => row.user_id));
  const people: ChatPerson[] = (profiles.data || [])
    .filter((profile) =>
      isStaffChatEligible(rolesByUser.get(profile.id) || [], itIds.has(profile.id)),
    )
    .map((profile) => {
      const roles = rolesByUser.get(profile.id) || [];
      const isIT = itIds.has(profile.id);
      return {
        id: profile.id,
        fullName: profile.full_name?.trim() || 'Staff account',
        department: profile.department || null,
        roles: isIT ? ['it_administrator'] : roles,
        roleLabel: chatRoleLabel(roles, isIT),
      };
    });
  return { people, byId: new Map(people.map((person) => [person.id, person])) };
}

async function assertConversationMember(
  db: DatabaseClient,
  conversationId: string,
  userId: string,
) {
  const result = await db
    .from('chat_participants')
    .select('conversation_id,last_read_at')
    .eq('conversation_id', conversationId)
    .eq('user_id', userId)
    .maybeSingle();
  if (result.error) throw result.error;
  if (!result.data) throw new HttpError(404, 'Conversation not found.');
  return result.data as { conversation_id: string; last_read_at: string };
}

async function conversationSummary(
  db: DatabaseClient,
  conversationId: string,
  userId: string,
  directory: Awaited<ReturnType<typeof getChatDirectory>>,
) {
  const [conversation, participants, recentMessage] = await Promise.all([
    db
      .from('chat_conversations')
      .select('id,kind,title,created_at,last_message_at')
      .eq('id', conversationId)
      .single(),
    db
      .from('chat_participants')
      .select('user_id,last_read_at')
      .eq('conversation_id', conversationId),
    db
      .from('chat_messages')
      .select('id,sender_id,body,message_type,created_at,unsent_at')
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  if (conversation.error || !conversation.data)
    throw conversation.error || new HttpError(404, 'Conversation not found.');
  if (participants.error) throw participants.error;
  if (recentMessage.error) throw recentMessage.error;
  const participantRows = participants.data || [];
  const otherPeople = participantRows
    .filter((participant) => participant.user_id !== userId)
    .map((participant) => directory.byId.get(participant.user_id))
    .filter((person): person is ChatPerson => Boolean(person));
  const myMembership = participantRows.find((participant) => participant.user_id === userId);
  const lastReadAt = myMembership?.last_read_at || new Date(0).toISOString();
  const unread = await db
    .from('chat_messages')
    .select('id', { count: 'exact', head: true })
    .eq('conversation_id', conversationId)
    .neq('sender_id', userId)
    .is('unsent_at', null)
    .gt('created_at', lastReadAt);
  if (unread.error) throw unread.error;
  const preview = recentMessage.data
    ? recentMessage.data.unsent_at
      ? (directory.byId.get(recentMessage.data.sender_id || '')?.fullName || 'Staff member') +
        ' has removed a message'
      : recentMessage.data.message_type === 'code'
        ? 'Code snippet'
        : recentMessage.data.body?.trim() || 'Attachment'
    : 'Start a conversation';
  const title =
    conversation.data.kind === 'direct'
      ? otherPeople[0]?.fullName || 'Direct message'
      : conversation.data.title?.trim() || otherPeople.map((person) => person.fullName).join(', ');
  return {
    id: conversation.data.id,
    kind: conversation.data.kind as 'direct' | 'group',
    title,
    createdAt: conversation.data.created_at,
    lastMessageAt: conversation.data.last_message_at,
    lastMessage: preview.slice(0, 120),
    lastMessageSenderId: recentMessage.data?.sender_id || null,
    unreadCount: unread.count || 0,
    participants: otherPeople,
    readReceipts: Object.fromEntries(
      participantRows
        .filter((participant) => participant.user_id !== userId)
        .map((participant) => [participant.user_id, participant.last_read_at]),
    ),
  };
}

async function verifyUploadedAttachment(
  db: DatabaseClient,
  userId: string,
  input: ChatAttachmentInput,
) {
  const fileName = safeChatFileName(input.fileName);
  const parts = input.storagePath.split('/');
  if (
    parts.length !== 3 ||
    parts[0] !== userId ||
    !z.uuid().safeParse(parts[1]).success ||
    parts[2] !== fileName ||
    input.storagePath.length > 600
  ) {
    throw new HttpError(400, 'An uploaded chat file has an invalid storage path.');
  }
  const kind = classifyChatAttachment(fileName, input.mimeType, input.sizeBytes);
  if (!kind || input.sizeBytes > STAFF_CHAT_MAX_FILE_BYTES) {
    throw new HttpError(400, 'One of the selected chat files is not an allowed type or size.');
  }
  const listed = await db.storage
    .from(STAFF_CHAT_BUCKET)
    .list(parts[0] + '/' + parts[1], { limit: 20 });
  if (listed.error) throw listed.error;
  const stored = (listed.data || []).find((file) => file.name === fileName);
  const metadata = stored?.metadata as { size?: number; mimetype?: string } | null | undefined;
  if (!stored || (metadata?.size !== undefined && Number(metadata.size) !== input.sizeBytes)) {
    throw new HttpError(400, 'A chat attachment could not be verified. Please upload it again.');
  }
  if (metadata?.mimetype && metadata.mimetype !== input.mimeType) {
    throw new HttpError(400, 'A chat attachment MIME type does not match its uploaded file.');
  }
  return {
    storage_path: input.storagePath,
    file_name: fileName,
    mime_type: input.mimeType,
    size_bytes: input.sizeBytes,
    kind,
  };
}
export const handleChatRoutes: RouteHandler = async ({ event, route, db }) => {
  if (!route.startsWith('chat/')) return undefined;
  const staff = await requireChatStaff(event);
  if (route === 'chat/people') {
    ensureMethod(event, 'GET');
    const directory = await getChatDirectory(db);
    return json(200, {
      ok: true,
      people: directory.people.filter((person) => person.id !== staff.user.id),
    });
  }
  if (route === 'chat/online') {
    ensureMethod(event, 'GET');
    const directory = await getChatDirectory(db);
    const recentAfter = new Date(Date.now() - 180000).toISOString();
    const presence = await db
      .from('staff_presence')
      .select('user_id,last_seen_at')
      .is('signed_out_at', null)
      .gte('last_seen_at', recentAfter);
    if (presence.error) throw presence.error;
    const eligibleIds = new Set(directory.people.map((person) => person.id));
    const onlineUserIds = [
      ...new Set(
        (presence.data || []).map((row) => row.user_id).filter((id) => eligibleIds.has(id)),
      ),
    ];
    return json(200, { ok: true, onlineUserIds, onlineCount: onlineUserIds.length });
  }
  if (route === 'chat/conversations' && event.httpMethod === 'GET') {
    ensureMethod(event, 'GET');
    const memberships = await db
      .from('chat_participants')
      .select('conversation_id')
      .eq('user_id', staff.user.id);
    if (memberships.error) throw memberships.error;
    const conversationIds = [
      ...new Set((memberships.data || []).map((row) => row.conversation_id)),
    ];
    if (!conversationIds.length) return json(200, { ok: true, conversations: [] });
    const directory = await getChatDirectory(db);
    const summaries = await Promise.all(
      conversationIds.map((id) => conversationSummary(db, id, staff.user.id, directory)),
    );
    summaries.sort(
      (left, right) =>
        new Date(right.lastMessageAt).getTime() - new Date(left.lastMessageAt).getTime(),
    );
    return json(200, { ok: true, conversations: summaries });
  }

  if (route === 'chat/conversations' && event.httpMethod === 'POST') {
    ensureMethod(event, 'POST');
    const input = z
      .object({
        participantIds: z.array(z.uuid()).min(1).max(19),
        title: z.string().trim().max(120).optional(),
      })
      .strict()
      .parse(readJson(event));
    const participantIds = [...new Set([staff.user.id, ...input.participantIds])];
    if (participantIds.length < 2)
      throw new HttpError(400, 'Choose at least one other staff member.');
    const directory = await getChatDirectory(db);
    if (participantIds.some((id) => !directory.byId.has(id))) {
      throw new HttpError(403, 'One or more selected accounts are not eligible for Staff Chat.');
    }
    const kind = participantIds.length === 2 ? 'direct' : 'group';
    const directKey = kind === 'direct' ? directConversationKey(participantIds) : null;
    if (directKey) {
      const existing = await db
        .from('chat_conversations')
        .select('id')
        .eq('direct_key', directKey)
        .maybeSingle();
      if (existing.error) throw existing.error;
      if (existing.data) {
        return json(200, {
          ok: true,
          conversation: await conversationSummary(db, existing.data.id, staff.user.id, directory),
          existing: true,
        });
      }
    }
    const created = await db
      .from('chat_conversations')
      .insert({
        kind,
        title: kind === 'group' ? input.title?.trim() || null : null,
        direct_key: directKey,
        created_by: staff.user.id,
      })
      .select('id')
      .single();
    if (created.error) {
      if (directKey && created.error.code === '23505') {
        const existing = await db
          .from('chat_conversations')
          .select('id')
          .eq('direct_key', directKey)
          .single();
        if (existing.error) throw existing.error;
        return json(200, {
          ok: true,
          conversation: await conversationSummary(db, existing.data.id, staff.user.id, directory),
          existing: true,
        });
      }
      throw created.error;
    }
    const now = new Date().toISOString();
    const inserted = await db.from('chat_participants').insert(
      participantIds.map((userId) => ({
        conversation_id: created.data.id,
        user_id: userId,
        last_read_at: now,
      })),
    );
    if (inserted.error) {
      await db.from('chat_conversations').delete().eq('id', created.data.id);
      throw inserted.error;
    }
    return json(201, {
      ok: true,
      conversation: await conversationSummary(db, created.data.id, staff.user.id, directory),
      existing: false,
    });
  }

  const segments = route.split('/');
  if (
    segments.length === 4 &&
    segments[0] === 'chat' &&
    segments[1] === 'conversations' &&
    segments[3] === 'unsend'
  ) {
    ensureMethod(event, 'POST');
    const conversationId = z.uuid().parse(segments[2]);
    await assertConversationMember(db, conversationId, staff.user.id);
    const input = z
      .object({ messageIds: z.array(z.uuid()).min(1).max(100) })
      .parse(readJson(event));
    const messageIds = [...new Set(input.messageIds)];
    const owned = await db
      .from('chat_messages')
      .select('id')
      .eq('conversation_id', conversationId)
      .eq('sender_id', staff.user.id)
      .in('id', messageIds);
    if (owned.error) throw owned.error;
    if (owned.data.length !== messageIds.length) {
      throw new HttpError(403, 'You can only remove messages you sent in this conversation.');
    }

    // One conditional UPDATE, scoped to the authenticated sender and conversation.
    // Keep a redacted tombstone instead of a DELETE so members receive a filtered live UPDATE.
    const unsentAt = new Date().toISOString();
    const result = await db
      .from('chat_messages')
      .update({ body: '', message_type: 'text', code_language: null, unsent_at: unsentAt })
      .eq('conversation_id', conversationId)
      .eq('sender_id', staff.user.id)
      .in('id', messageIds)
      .is('unsent_at', null);
    if (result.error) throw result.error;
    return json(200, { ok: true, messageIds, unsentAt });
  }

  if (
    segments.length === 5 &&
    segments[0] === 'chat' &&
    segments[1] === 'conversations' &&
    segments[3] === 'attachments'
  ) {
    ensureMethod(event, 'GET');
    const conversationId = z.uuid().parse(segments[2]);
    const attachmentId = z.uuid().parse(segments[4]);
    await assertConversationMember(db, conversationId, staff.user.id);
    const attachment = await db
      .from('chat_attachments')
      .select('id,message_id,storage_path,file_name,mime_type,size_bytes,kind')
      .eq('id', attachmentId)
      .maybeSingle();
    if (attachment.error) throw attachment.error;
    if (!attachment.data) throw new HttpError(404, 'Attachment not found in this conversation.');
    const item = attachment.data;
    // A valid attachment ID alone must never grant access to another conversation's file.
    const parent = await db
      .from('chat_messages')
      .select('id')
      .eq('id', item.message_id)
      .eq('conversation_id', conversationId)
      .is('unsent_at', null)
      .maybeSingle();
    if (parent.error) throw parent.error;
    if (!parent.data) throw new HttpError(404, 'Attachment not found in this conversation.');

    const mode = z
      .enum(['preview', 'download'])
      .default('preview')
      .parse(event.queryStringParameters?.mode);
    const previewKind = chatAttachmentPreviewKind({
      fileName: item.file_name,
      mimeType: item.mime_type,
      kind: item.kind,
      sizeBytes: item.size_bytes,
    });
    if (mode === 'download' || previewKind !== 'details') {
      // Never issue a navigable inline URL for HTML, source code, Office files or archives.
      const inline = mode === 'preview' && (previewKind === 'image' || previewKind === 'pdf');
      const signed = await db.storage
        .from(STAFF_CHAT_BUCKET)
        .createSignedUrl(
          item.storage_path,
          signedUrlTtlSeconds,
          inline ? undefined : { download: item.file_name },
        );
      if (signed.error) throw signed.error;
      return json(200, { ok: true, previewKind, url: signed.data.signedUrl });
    }
    return json(200, { ok: true, previewKind, url: null });
  }

  if (
    segments.length === 4 &&
    segments[0] === 'chat' &&
    segments[1] === 'conversations' &&
    segments[3] === 'messages'
  ) {
    const conversationId = z.uuid().parse(segments[2]);
    await assertConversationMember(db, conversationId, staff.user.id);
    if (event.httpMethod === 'GET') {
      const input = z
        .object({
          before: z.string().datetime().optional(),
          knownSince: z.string().datetime({ offset: true }).optional(),
          limit: z.coerce.number().int().min(1).max(100).default(50),
        })
        .parse(event.queryStringParameters || {});
      let query = db
        .from('chat_messages')
        .select(
          'id,conversation_id,sender_id,body,message_type,code_language,created_at,edited_at,unsent_at',
        )
        .eq('conversation_id', conversationId)
        .order('created_at', { ascending: false })
        .limit(input.limit);
      if (input.before) query = query.lt('created_at', input.before);
      const messages = await query;
      if (messages.error) throw messages.error;
      const messageRows = [...(messages.data || [])].reverse();
      const messageIds = messageRows
        .filter((message) => !message.unsent_at)
        .map((message) => message.id);
      const senderIds = [
        ...new Set(
          messageRows.map((message) => message.sender_id).filter((id): id is string => Boolean(id)),
        ),
      ];
      const attachmentResult = messageIds.length
        ? await db
            .from('chat_attachments')
            .select('id,message_id,storage_path,file_name,mime_type,size_bytes,kind')
            .in('message_id', messageIds)
        : { data: [], error: null };
      const profileResult = senderIds.length
        ? await db.from('profiles').select('id,full_name').in('id', senderIds)
        : { data: [], error: null };
      if (attachmentResult.error) throw attachmentResult.error;
      if (profileResult.error) throw profileResult.error;
      const profileById = new Map(
        (profileResult.data || []).map((profile) => [profile.id, profile]),
      );
      const attachmentRows = await Promise.all(
        (attachmentResult.data || []).map(async (attachment) => {
          const signed = await db.storage
            .from(STAFF_CHAT_BUCKET)
            .createSignedUrl(
              attachment.storage_path,
              signedUrlTtlSeconds,
              attachment.kind === 'image' ? undefined : { download: attachment.file_name },
            );
          if (signed.error) throw signed.error;
          return {
            id: attachment.id,
            messageId: attachment.message_id,
            fileName: attachment.file_name,
            mimeType: attachment.mime_type,
            sizeBytes: attachment.size_bytes,
            kind: attachment.kind,
            url: signed.data.signedUrl,
          };
        }),
      );
      const attachmentsByMessage = new Map<string, typeof attachmentRows>();
      for (const attachment of attachmentRows)
        attachmentsByMessage.set(attachment.messageId, [
          ...(attachmentsByMessage.get(attachment.messageId) || []),
          attachment,
        ]);
      // Reconcile older cached messages too when a browser reconnects after an unsend.
      const oldest = messageRows[0]?.created_at;
      const olderUnsent =
        input.knownSince && oldest && Date.parse(input.knownSince) < Date.parse(oldest)
          ? await db
              .from('chat_messages')
              .select('id,unsent_at')
              .eq('conversation_id', conversationId)
              .gte('created_at', input.knownSince)
              .lt('created_at', oldest)
              .not('unsent_at', 'is', null)
          : { data: [], error: null };
      if (olderUnsent.error) throw olderUnsent.error;
      return json(200, {
        ok: true,
        olderUnsent: (olderUnsent.data || []).map((message) => ({
          id: message.id,
          unsentAt: message.unsent_at,
        })),
        messages: messageRows.map((message) => ({
          id: message.id,
          conversationId: message.conversation_id,
          senderId: message.sender_id,
          senderName: message.sender_id
            ? profileById.get(message.sender_id)?.full_name || 'Former staff member'
            : 'Former staff member',
          body: message.body,
          messageType: message.message_type,
          codeLanguage: message.code_language,
          createdAt: message.created_at,
          editedAt: message.edited_at,
          unsentAt: message.unsent_at,
          attachments: message.unsent_at ? [] : attachmentsByMessage.get(message.id) || [],
        })),
      });
    }
    ensureMethod(event, 'POST');
    const input = z
      .object({
        clientMessageId: z.uuid().optional(),
        body: z.string().max(20000).default(''),
        messageType: z.enum(['text', 'code']).default('text'),
        codeLanguage: z.string().trim().max(40).optional(),
        attachments: z
          .array(
            z.object({
              storagePath: z.string().min(1).max(600),
              fileName: z.string().min(1).max(255),
              mimeType: z.string().min(1).max(160),
              sizeBytes: z.number().int().positive().max(STAFF_CHAT_MAX_FILE_BYTES),
            }),
          )
          .max(STAFF_CHAT_MAX_FILES_PER_MESSAGE)
          .default([]),
      })
      .strict()
      .parse(readJson(event));
    if (!input.body.trim() && !input.attachments.length)
      throw new HttpError(400, 'Write a message or attach a file before sending.');
    if (input.messageType === 'code' && !input.body.trim())
      throw new HttpError(400, 'Enter a code snippet before sending.');
    const totalBytes = input.attachments.reduce((sum, attachment) => sum + attachment.sizeBytes, 0);
    if (totalBytes > STAFF_CHAT_MAX_TOTAL_BYTES)
      throw new HttpError(400, 'The combined attachments exceed the 50 MB message limit.');
    const verifiedAttachments = await Promise.all(
      input.attachments.map((attachment) =>
        verifyUploadedAttachment(db, staff.user.id, attachment),
      ),
    );
    const insertedMessage = await db
      .from('chat_messages')
      .insert({
        ...(input.clientMessageId ? { id: input.clientMessageId } : {}),
        conversation_id: conversationId,
        sender_id: staff.user.id,
        body: input.body,
        message_type: input.messageType,
        code_language: input.messageType === 'code' ? input.codeLanguage || null : null,
      })
      .select('id,created_at')
      .single();
    if (insertedMessage.error) {
      if (verifiedAttachments.length)
        await db.storage
          .from(STAFF_CHAT_BUCKET)
          .remove(verifiedAttachments.map((attachment) => attachment.storage_path));
      throw insertedMessage.error;
    }
    if (verifiedAttachments.length) {
      const attachmentInsert = await db.from('chat_attachments').insert(
        verifiedAttachments.map((attachment) => ({
          ...attachment,
          message_id: insertedMessage.data.id,
          uploaded_by: staff.user.id,
        })),
      );
      if (attachmentInsert.error) {
        await db.from('chat_messages').delete().eq('id', insertedMessage.data.id);
        await db.storage
          .from(STAFF_CHAT_BUCKET)
          .remove(verifiedAttachments.map((attachment) => attachment.storage_path));
        throw attachmentInsert.error;
      }
    }
    const activity = await db
      .from('chat_conversations')
      .update({
        last_message_at: insertedMessage.data.created_at,
        updated_at: insertedMessage.data.created_at,
      })
      .eq('id', conversationId);
    if (activity.error) throw activity.error;
    return json(201, {
      ok: true,
      messageId: insertedMessage.data.id,
      createdAt: insertedMessage.data.created_at,
    });
  }

  if (
    segments.length === 4 &&
    segments[0] === 'chat' &&
    segments[1] === 'conversations' &&
    segments[3] === 'read'
  ) {
    ensureMethod(event, 'POST');
    const conversationId = z.uuid().parse(segments[2]);
    await assertConversationMember(db, conversationId, staff.user.id);
    const { throughMessageId } = z
      .object({ throughMessageId: z.uuid().optional() })
      .parse(readJson(event));
    let readAt = new Date().toISOString();
    if (throughMessageId) {
      const message = await db
        .from('chat_messages')
        .select('created_at')
        .eq('conversation_id', conversationId)
        .eq('id', throughMessageId)
        .maybeSingle();
      if (message.error) throw message.error;
      if (!message.data) throw new HttpError(404, 'Message not found in this conversation.');
      readAt = message.data.created_at;
    }
    // Never let a delayed browser request move the read cursor backwards.
    const result = await db
      .from('chat_participants')
      .update({ last_read_at: readAt })
      .eq('conversation_id', conversationId)
      .eq('user_id', staff.user.id)
      .lt('last_read_at', readAt);
    if (result.error) throw result.error;
    return json(200, { ok: true, readAt });
  }
  throw new HttpError(404, 'Staff Chat route not found.');
};
