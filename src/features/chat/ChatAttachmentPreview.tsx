import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, FileText, LoaderCircle, X } from 'lucide-react';
import { get } from '../../lib/api';
import type { ChatAttachmentPreviewKind } from '../../../shared/chat-behavior';

type Attachment = {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
};

type PreviewResponse = {
  previewKind: ChatAttachmentPreviewKind;
  url: string | null;
};

export function ChatAttachmentPreview({
  conversationId,
  attachment,
  onClose,
}: {
  conversationId: string;
  attachment: Attachment;
  onClose: () => void;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const mountedRef = useRef(false);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [downloadError, setDownloadError] = useState('');
  const [retry, setRetry] = useState(0);
  const path = 'chat/conversations/' + conversationId + '/attachments/' + attachment.id;
  const size =
    attachment.sizeBytes < 1024 * 1024
      ? Math.max(1, Math.round(attachment.sizeBytes / 1024)) + ' KB'
      : (attachment.sizeBytes / (1024 * 1024)).toFixed(1) + ' MB';

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    mountedRef.current = true;
    if (!dialog.open) dialog.showModal();
    return () => {
      mountedRef.current = false;
      if (dialog.open) dialog.close();
    };
  }, []);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setLoading(true);
    setPreview(null);
    setPreviewError('');
    setText('');
    void get<PreviewResponse>(path + '?mode=preview')
      .then(async (result) => {
        if (!active) return;
        if (result.previewKind === 'text' && result.url) {
          const response = await fetch(result.url, {
            signal: controller.signal,
            credentials: 'omit',
            referrerPolicy: 'no-referrer',
            cache: 'no-store',
          });
          if (!response.ok) throw new Error('Could not load the file preview.');
          const body = await response.blob();
          if (body.size > 1024 * 1024) throw new Error('This file is too large to preview.');
          const content = await body.text();
          if (!active) return;
          setText(content);
        }
        setPreview(result);
      })
      .catch((cause) => {
        if (active)
          setPreviewError(cause instanceof Error ? cause.message : 'Could not load the preview.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [path, retry]);

  const downloadFile = async () => {
    if (downloading) return;
    setDownloading(true);
    setDownloadError('');
    try {
      // Refresh the authorized download link on every click, even for old messages.
      const result = await get<PreviewResponse>(path + '?mode=download');
      if (!result.url) throw new Error('Download link unavailable.');
      if (!mountedRef.current) return;
      // Storage sets Content-Disposition: attachment. No new tab is opened.
      const link = document.createElement('a');
      link.href = result.url;
      link.download = attachment.fileName;
      link.referrerPolicy = 'no-referrer';
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (cause) {
      if (mountedRef.current)
        setDownloadError(cause instanceof Error ? cause.message : 'Could not download the file.');
    } finally {
      if (mountedRef.current) setDownloading(false);
    }
  };

  return createPortal(
    <dialog
      ref={dialogRef}
      className="staff-chat-preview fixed inset-0 m-auto h-[min(86dvh,900px)] w-[min(94vw,1120px)] max-h-none max-w-none overflow-hidden rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-black/75 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
      aria-labelledby={titleId}
      aria-modal="true"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="staff-chat-preview-content flex h-full min-h-0 flex-col">
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <div className="flex min-w-0 items-center gap-3">
            <FileText size={20} className="shrink-0 text-slate-500" />
            <div className="min-w-0">
              <h2 id={titleId} className="truncate text-sm font-bold" title={attachment.fileName}>
                {attachment.fileName}
              </h2>
              <p className="truncate text-xs text-slate-500">
                {size} · {attachment.mimeType}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              className="btn btn-primary !min-h-9 !px-3"
              onClick={() => void downloadFile()}
              disabled={downloading}
              aria-label={'Download ' + attachment.fileName}
              title="Download attachment"
            >
              {downloading ? (
                <LoaderCircle size={16} className="animate-spin" />
              ) : (
                <Download size={16} />
              )}
              <span className="hidden sm:inline">Download</span>
            </button>
            <button
              type="button"
              className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              onClick={onClose}
              aria-label="Close attachment preview"
              title="Close preview"
            >
              <X size={22} />
            </button>
          </div>
        </header>
        {downloadError && (
          <p role="alert" className="shrink-0 bg-red-50 px-4 py-2 text-sm text-red-700">
            {downloadError}
          </p>
        )}
        <section
          className="min-h-0 flex-1 overflow-auto bg-slate-100 dark:bg-slate-900"
          aria-busy={loading}
          aria-label="Attachment contents"
        >
          {loading ? (
            <div className="grid h-full place-items-center">
              <p className="flex items-center gap-2 text-sm text-slate-500">
                <LoaderCircle size={19} className="animate-spin" /> Loading preview…
              </p>
            </div>
          ) : previewError ? (
            <div className="grid h-full place-items-center p-6 text-center">
              <div className="space-y-3">
                <p role="alert" className="text-sm text-slate-600 dark:text-slate-300">
                  {previewError}
                </p>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setRetry((value) => value + 1)}
                >
                  Retry preview
                </button>
              </div>
            </div>
          ) : preview?.previewKind === 'image' && preview.url ? (
            <div className="grid h-full place-items-center overflow-auto p-4">
              <img
                src={preview.url}
                alt={attachment.fileName}
                className="max-h-full max-w-full object-contain"
                referrerPolicy="no-referrer"
                onError={() =>
                  setPreviewError('Image preview is unavailable. You can still download it.')
                }
              />
            </div>
          ) : preview?.previewKind === 'pdf' && preview.url ? (
            <iframe
              src={preview.url}
              title={'Preview ' + attachment.fileName}
              className="h-full min-h-0 w-full border-0"
              referrerPolicy="no-referrer"
            />
          ) : preview?.previewKind === 'text' ? (
            <pre className="min-h-full whitespace-pre-wrap break-words bg-white p-5 text-xs leading-6 dark:bg-slate-950">
              {text}
            </pre>
          ) : (
            <div className="grid h-full place-items-center p-6 text-center">
              <div className="max-w-sm space-y-3">
                <FileText size={54} className="mx-auto text-slate-400" />
                <h3 className="break-words font-semibold">{attachment.fileName}</h3>
                <p className="text-sm text-slate-500">
                  This file type cannot be previewed in the browser. Use Download in the upper-right
                  corner to save the original file.
                </p>
              </div>
            </div>
          )}
        </section>
      </div>
    </dialog>,
    document.body,
  );
}
