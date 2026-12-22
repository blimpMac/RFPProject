import { post } from '../../lib/api';
import { supabase } from '../../lib/supabase';
import {
  chatUploadMimeType,
  safeChatFileName,
  STAFF_CHAT_BUCKET as CHAT_BUCKET,
} from '../../../shared/chat-attachment-policy';
import type { ChatMessage } from './chat-types';

type AttachmentInput = {
  storagePath: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
};

export type Outgoing = {
  message: ChatMessage;
  fileNames: string[];
  deliver: () => Promise<ChatMessage>;
  error?: string;
};

async function uploadFiles(userId: string, files: File[]) {
  const attachments: AttachmentInput[] = [];
  try {
    // Limit concurrent uploads and wait for the entire batch before cleaning up.
    for (let i = 0; i < files.length; i += 3) {
      const results = await Promise.allSettled(
        files.slice(i, i + 3).map(async (file) => {
          const name = safeChatFileName(file.name);
          const mimeType = chatUploadMimeType(file.name, file.type);
          const path = userId + '/' + crypto.randomUUID() + '/' + name;
          const uploaded = await supabase.storage.from(CHAT_BUCKET).upload(path, file, {
            cacheControl: '3600',
            upsert: false,
            contentType: mimeType,
          });
          if (uploaded.error) throw uploaded.error;
          return { storagePath: path, fileName: name, mimeType, sizeBytes: file.size };
        }),
      );
      for (const result of results)
        if (result.status === 'fulfilled') attachments.push(result.value);
      const failed = results.find((result) => result.status === 'rejected');
      if (failed) throw failed.reason;
    }
    return attachments;
  } catch (cause) {
    if (attachments.length)
      await supabase.storage
        .from(CHAT_BUCKET)
        .remove(attachments.map((file) => file.storagePath))
        .catch(() => undefined);
    throw cause;
  }
}

export function prepareDelivery(optimistic: ChatMessage, files: File[], userId: string): Outgoing {
  // Keep the same ID and uploaded paths if a response gets lost after commit.
  let attachments: AttachmentInput[] | undefined;
  return {
    message: optimistic,
    fileNames: files.map((file) => file.name),
    async deliver() {
      attachments ??= files.length ? await uploadFiles(userId, files) : [];
      const submit = () =>
        post<{ messageId: string; createdAt: string }>(
          'chat/conversations/' + optimistic.conversationId + '/messages',
          {
            clientMessageId: optimistic.id,
            body: optimistic.body,
            messageType: optimistic.messageType,
            codeLanguage: optimistic.codeLanguage ?? undefined,
            attachments,
          },
        );
      // Text/code use a single authenticated transaction. Never send storage
      // references through this route or retry a rejected permission check.
      if (!attachments.length) {
        const { data, error, status } = await supabase.rpc('deliver_staff_chat_text', {
          p_conversation_id: optimistic.conversationId,
          p_message_id: optimistic.id,
          p_expected_user: userId,
          p_body: optimistic.body,
          p_kind: optimistic.messageType,
          p_language: optimistic.codeLanguage,
        });
        if (!error) {
          if (data?.messageId !== optimistic.id || !data.createdAt)
            throw new Error('Could not confirm delivery.');
          return { ...optimistic, createdAt: data.createdAt };
        }
        // The existing API is a safe fallback for connection and deployment
        // failures. It uses the same message ID if the first delivery committed.
        if (status && status < 500 && error.code !== 'PGRST202') {
          if (error.code === '42501')
            throw new Error('Chat access unavailable. Check your session.');
          throw new Error('Message not accepted. Check your message and try again.');
        }
      }
      const response = await submit().catch((cause: unknown) => {
        if (cause instanceof TypeError && navigator.onLine) return submit();
        throw cause;
      });
      return { ...optimistic, id: response.messageId, createdAt: response.createdAt };
    },
  };
}
