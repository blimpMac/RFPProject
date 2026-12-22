# Staff Chat

Staff Chat is a Messenger-style internal messaging tool inside the authenticated RFP workspace.

## Who can use it

Only active accounts with one of these access paths can use chat:

- Finance Head: `super_administrator` or `finance_head`
- Finance Member: `finance_reviewer`
- Department Head: `department_approver`
- IT Administrator: an active row in `public.it_administrators`

The legacy generic `administrator` role, requestors, inactive accounts and unauthenticated users are not eligible.

The server checks eligibility for every chat API request. Conversation creation validates every selected participant. Conversation membership is checked before messages are read or written.

## Features

- Floating launcher opens on hover; clicking or selecting a chat pins it open.
- Up to two independent conversation windows with separate drafts, typing and search; all panels use uniform 400 × 520 px dimensions, constrained by the viewport.
- Narrow screens display one conversation at a time; the other window retains its draft.
- Read cursors advance only for visible conversations after history is loaded; hidden chats retain unread counts.
- Authenticated Realtime INSERT events render messages directly. Outgoing messages appear immediately with a Sending status and a shared client/server message ID; private message-ready signals refresh authorized attachment URLs after files are committed. Reconnect and focus refresh history; incoming messages merge by ID. During a disconnect, visible chats check for recent messages every 900 ms, alongside the three-second inbox refresh.
- Sent and seen states use the existing server-side participant read cursors.
- One-to-one direct messages and multi-person group chats.
- Select up to 100 of your own sent messages and choose Unsend for everyone. The server verifies ownership and replaces the body with a permanent, synchronized removal notice. New attachment preview/download requests are blocked for removed messages; previously issued links can remain valid until expiration and private historical backups remain retained.
- Incoming messages show clickable top-right notifications naming the sender. Only the newest three are visible, each expires after seven seconds, and the sender does not receive a notification for their own message.
- Unread counts and per-conversation read cursors.
- Live message updates and typing indicators through Supabase Realtime.
- Online indicators based on the existing staff heartbeat (`staff_presence`); online means a heartbeat in the last three minutes.
- Text, code snippets, images and file attachments.
- Every chat attachment opens an in-site modal with filename, file size, an upper-right Download button and a Close button. Images, PDFs and text/source files up to 1 MB have inline previews; Office files and archives show file details with download. Links are freshly signed and conversation membership is checked each time a preview or download is requested.

## File handling

The browser and server share the attachment policy in `shared/chat-attachment-policy.ts`. The server still verifies every uploaded object and conversation membership.

- Up to 10 attachments per message.
- Maximum 20 MB per file and 50 MB combined per message.
- Supported images: JPG, PNG, WebP and GIF.
- Documents: PDF, Word, Excel, PowerPoint, text, Markdown, CSV and ZIP.
- Source files: JavaScript, TypeScript, Python, SQL, HTML, CSS, shell, YAML, XML, Java, C/C++, Go, Rust, PHP, Ruby, Swift, Kotlin and Dart.
- Executables and unknown file types are rejected.

Files are uploaded into a private `staff-chat-files` bucket under the sender's own user-ID folder. Browser users cannot list or download the bucket directly. The server verifies each uploaded object and issues short-lived signed download URLs only to conversation participants.

## Database and Realtime

Migration: `20261211000200_staff_messenger_chat.sql`

- Conversation, participant and attachment metadata is server-only.
- Authenticated browser clients receive SELECT-only access to `chat_messages` for Realtime and missed-message recovery. RLS checks active chat eligibility and conversation membership.
- Text and code use the authenticated `deliver_staff_chat_text` RPC. It verifies the current session, active staff privileges and membership, derives the sender from the session, and calls the existing transactional writer. File sends and transport fallback use the server API with the same client message ID. Private broadcasts carry only a message ID as a refresh hint. Recipients render verified database rows.
- The chat message table is added to the `supabase_realtime` publication.
- Typing uses private Broadcast channels with RLS policies that allow only conversation members to send or receive typing events.
- In Supabase Dashboard → Realtime Settings, disable **Allow public access** so private-channel authorization is enforced.
- Online state reuses the authenticated one-minute staff heartbeat and is returned only to eligible chat users.

## Monthly private backups

- Supabase checks daily at 08:10 Manila time and creates one immutable snapshot per calendar
  month of conversations, participants, messages and attachment metadata. The first
  snapshot is created when the backup migration is applied.
- Vercel calls the authenticated `/api/cron/backup-staff-chat` job daily (09:20 Manila
  time, within the Hobby scheduling window). It copies actual attachment files to the
  private `staff-chat-backups` bucket, once per attachment ID, and retries incomplete
  work on subsequent days. An interrupted claim is eligible again after ten minutes.
- Backup metadata is in the non-exposed `private.staff_chat_backup_runs`,
  `private.staff_chat_backup_rows`, and `private.staff_chat_backup_objects` tables.
  Ordinary staff and anonymous clients cannot access these records or the backup bucket.
- A monthly snapshot is marked complete only when its attachment copies exist and
  their byte sizes match the source attachment metadata. No live messages or prior
  backups are deleted. Monitor incomplete runs, failed cron jobs and storage quota.
- For recovery, an authorized database operator can inspect the selected monthly
  snapshot, restore the four tables in dependency order to a separate recovery
  environment, and copy the archived attachment objects back to their original paths
  from the captured metadata. Verify restored data before modifying production.
- These are in-project logical backups, not off-site disaster recovery. A separate
  protected external archive is required to survive deletion of the entire Supabase project.

## Release checklist

- [ ] Apply all repository migrations through `20261211000200_staff_messenger_chat.sql` to the intended Supabase project.
- [ ] Run `supabase test db` and verify `supabase/tests/staff_chat.sql`.
- [ ] Confirm the private `staff-chat-files` bucket and own-folder upload policy exist.
- [ ] Confirm `chat_messages` is in `supabase_realtime` and authenticated SELECT is filtered by membership.
- [ ] Confirm private typing Broadcast policies restrict send/receive to conversation members.
- [ ] Sign in as each eligible role and test direct messages across role boundaries.
- [ ] Test group chats with Finance, Department Head and IT participants.
- [ ] Test image preview, PDF/Office downloads, source-code snippets and code-file attachments.
- [ ] Verify an ineligible account receives HTTP 403 and cannot upload or subscribe to messages.
- [ ] Verify online indicators change after heartbeat timeout/sign-out.
- [ ] Confirm no production deployment or migration is made until the release is approved.

No chat messages, files, bucket or schema migration are created in production by the repository PR itself.

After approval, apply the migration and test the chat with one account from each eligible role before enabling the feature for the wider staff group.
