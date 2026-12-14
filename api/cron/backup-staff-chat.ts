import { adminClient } from '../../server/lib/supabase.js';

type BackupFile = {
  attachment_id: string;
  source_path: string;
  backup_path: string;
  size_bytes: number;
};

function authorized(request: Request) {
  const secret = process.env.CRON_SECRET;
  return Boolean(secret && request.headers.get('authorization') === `Bearer ${secret}`);
}

export async function GET(request: Request): Promise<Response> {
  if (request.method !== 'GET') {
    return Response.json({ ok: false, error: 'Method not allowed.' }, { status: 405 });
  }
  if (!authorized(request)) {
    return Response.json({ ok: false, error: 'Unauthorized.' }, { status: 401 });
  }

  try {
    const db = adminClient();
    let copied = 0;
    let failed = 0;
    const deadline = Date.now() + 40_000;

    // Server-side copies avoid downloading private chat attachments to Vercel.
    // Claims expire, so an interrupted run is retried by the next daily cron.
    for (let batch = 0; batch < 10 && Date.now() < deadline; batch += 1) {
      const claimed = await db.rpc('staff_chat_backup_claim', { p_limit: 10 });
      if (claimed.error) throw new Error('Could not claim chat backup work.');
      const files = (claimed.data ?? []) as BackupFile[];
      if (!files.length) break;

      await Promise.all(
        files.map(async (file) => {
          try {
            await db.storage.from('staff-chat-files').copy(file.source_path, file.backup_path, {
              destinationBucket: 'staff-chat-backups',
            });

            // Even if copy returned a conflict, an earlier successful copy may
            // already exist. The database verifies the destination byte size.
            const verified = await db.rpc('staff_chat_backup_mark_copied', {
              p_attachment_id: file.attachment_id,
            });
            if (verified.error || verified.data !== true) {
              failed += 1;
            } else {
              copied += 1;
            }
          } catch {
            failed += 1;
          }
        }),
      );
    }

    if (failed) console.error('Staff chat attachment backup incomplete.', { failed });
    return Response.json(
      { ok: failed === 0, copied, failed },
      { status: failed ? 503 : 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch {
    console.error('Scheduled staff chat backup failed.');
    return Response.json(
      { ok: false, error: 'Scheduled chat backup failed.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
