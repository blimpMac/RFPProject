import { useRef, useState } from 'react';
import { Eye, FileText, Image, UploadCloud, X } from 'lucide-react';
import { Button } from './ui';

const accepted = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/gif'];
export function FileDropzone({
  files,
  onChange,
  maxFiles,
  maxSizeMb,
  onPreview,
}: {
  files: File[];
  onChange: (files: File[]) => void;
  maxFiles: number;
  maxSizeMb: number;
  onPreview?: (file: File) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const add = (incoming: File[]) => {
    setError('');
    const next = [...files];
    for (const file of incoming) {
      if (!accepted.includes(file.type)) {
        setError(`${file.name} is not a supported image or PDF.`);
        continue;
      }
      if (file.size > maxSizeMb * 1024 * 1024) {
        setError(`${file.name} exceeds ${maxSizeMb} MB.`);
        continue;
      }
      if (next.length >= maxFiles) {
        setError(`A maximum of ${maxFiles} files is allowed.`);
        break;
      }
      if (!next.some((x) => x.name === file.name && x.size === file.size)) next.push(file);
    }
    onChange(next);
  };
  return (
    <div className="field">
      <label htmlFor="supporting-documents">Supporting Documents</label>
      <div
        className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-5 text-center"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          add([...e.dataTransfer.files]);
        }}
      >
        <UploadCloud className="mx-auto mb-2 text-slate-500" />
        <p className="text-sm text-slate-600">Drag images or PDFs here</p>
        <Button
          type="button"
          variant="secondary"
          className="mt-3"
          disabled={maxFiles <= 0}
          onClick={() => input.current?.click()}
        >
          Choose files
        </Button>
        <input
          id="supporting-documents"
          ref={input}
          type="file"
          multiple
          accept={accepted.join(',')}
          hidden
          onChange={(e) => {
            add([...(e.target.files || [])]);
            e.currentTarget.value = '';
          }}
        />
      </div>
      {error && <p className="error">{error}</p>}
      <div className="grid gap-2 sm:grid-cols-2">
        {files.map((file, i) => (
          <div
            key={`${file.name}-${file.size}`}
            className="flex items-center gap-3 rounded-lg border bg-white p-3"
          >
            {file.type.startsWith('image/') ? <Image size={18} /> : <FileText size={18} />}
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{file.name}</p>
              <p className="text-xs text-slate-500">{(file.size / 1024 / 1024).toFixed(2)} MB</p>
            </div>
            {onPreview && (
              <button
                type="button"
                className="gr-preview"
                aria-label={'Preview ' + file.name}
                onClick={() => onPreview(file)}
              >
                <Eye size={18} />
              </button>
            )}
            <button
              type="button"
              className="grid min-h-11 min-w-11 place-items-center rounded-md text-slate-600 hover:bg-red-50 hover:text-red-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
              onClick={() => onChange(files.filter((_, n) => n !== i))}
              aria-label={`Remove ${file.name}`}
            >
              <X size={17} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
