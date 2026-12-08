import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import {
  importQuickTransferFiles,
  labelQuickTransferFile,
  loadQuickTransferFiles,
  removeQuickTransferFile,
  type QuickTransferFile,
} from '../lib/quickTransferFiles.web';
import './quickTransfer.web.css';

type Notice = { message: string; error?: boolean };

export default function QuickTransferFiles() {
  const picker = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<QuickTransferFile[]>([]);
  const [selectedId, setSelectedId] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const selected = files.find(file => file.id === selectedId) ?? files[0];

  useEffect(() => {
    let cancelled = false;
    loadQuickTransferFiles().then(saved => {
      if (!cancelled) setFiles(saved);
    }).catch(() => {
      if (!cancelled) setNotice({ message: 'Could not open saved files in this browser.', error: true });
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, []);

  async function importFiles(event: ChangeEvent<HTMLInputElement>) {
    const chosen = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    if (!chosen.length) return;

    setImporting(true);
    setNotice(undefined);
    try {
      const imported = await importQuickTransferFiles(chosen);
      setFiles(previous => [...imported, ...previous]);
      setSelectedId(imported[0].id);
      setNotice({ message: `${imported.length} ${imported.length === 1 ? 'file' : 'files'} imported.` });
    } catch (error) {
      const message = error instanceof DOMException && error.name === 'QuotaExceededError'
        ? 'Browser storage is full. Remove files to make room and try again.'
        : 'Could not save the chosen files in this browser.';
      setNotice({ message, error: true });
    } finally {
      setImporting(false);
    }
  }

  return (
    <section className="quick-transfer-web" aria-labelledby="qt-workspace-heading">
      <header className="qt-header">
        <div>
          <h2 id="qt-workspace-heading">Local files</h2>
          <p>Import and label files, or play supported audio here.</p>
        </div>
        <button type="button" className="qt-primary" disabled={loading || importing} onClick={() => picker.current?.click()}>
          {importing ? 'Importing…' : 'Choose files'}
        </button>
        <input ref={picker} type="file" multiple hidden onChange={importFiles} />
      </header>
      {notice && <p className="qt-notice" role={notice.error ? 'alert' : 'status'}>{notice.message}</p>}

      <div className="qt-grid">
        <section className="qt-panel" aria-labelledby="qt-files-heading">
          <h3 id="qt-files-heading">Imported files</h3>
          <p>Files are saved in this browser.</p>
          {loading && <p role="status">Loading files…</p>}
          {!loading && !files.length && <p>Choose a file to get started.</p>}
          <ul className="qt-files">
            {files.map(file => (
              <li key={file.id}>
                <button type="button" aria-pressed={selected?.id === file.id} onClick={() => setSelectedId(file.id)}>
                  <strong>{file.label}</strong>
                  <span>{file.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>

        {selected && (
          <FileDetails
            key={selected.id}
            record={selected}
            onLabeled={(id, label) => setFiles(previous => previous.map(file => file.id === id ? { ...file, label } : file))}
            onRemoved={id => setFiles(previous => previous.filter(file => file.id !== id))}
          />
        )}
      </div>
    </section>
  );
}

function FileDetails({ record, onLabeled, onRemoved }: {
  record: QuickTransferFile;
  onLabeled: (id: string, label: string) => void;
  onRemoved: (id: string) => void;
}) {
  const player = useRef<HTMLAudioElement>(null);
  const download = useRef<HTMLAnchorElement>(null);
  const [label, setLabel] = useState(record.label);
  const [playbackError, setPlaybackError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const trimmedLabel = label.trim();

  useEffect(() => {
    const audio = player.current;
    const link = download.current;
    if (!audio || !link) return;

    const objectUrl = URL.createObjectURL(record.file);
    audio.src = objectUrl;
    link.href = objectUrl;
    return () => {
      audio.removeAttribute('src');
      audio.load();
      link.removeAttribute('href');
      URL.revokeObjectURL(objectUrl);
    };
  }, [record.file]);

  async function saveLabel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !trimmedLabel || trimmedLabel === record.label) return;

    setBusy(true);
    setNotice(undefined);
    try {
      const saved = await labelQuickTransferFile(record.id, trimmedLabel);
      if (!saved) {
        onRemoved(record.id);
        return;
      }
      onLabeled(record.id, trimmedLabel);
      setLabel(trimmedLabel);
      setNotice({ message: 'Label saved.' });
    } catch {
      setNotice({ message: 'Could not save the label. Try again.', error: true });
    } finally {
      setBusy(false);
    }
  }

  async function removeFile() {
    setBusy(true);
    setNotice(undefined);
    try {
      await removeQuickTransferFile(record.id);
      onRemoved(record.id);
    } catch {
      setNotice({ message: 'Could not remove the file. Try again.', error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="qt-panel" aria-labelledby="qt-current-heading">
      <h3 id="qt-current-heading">{record.label}</h3>
      <p>{record.name}</p>
      <audio ref={player} aria-label={`Play ${record.label}`} controls hidden={playbackError} preload="metadata" onError={() => setPlaybackError(true)} />
      {playbackError && <p role="status">This file can be labeled and downloaded. Audio playback is unavailable for it in this browser.</p>}

      <form className="qt-label" onSubmit={saveLabel}>
        <label htmlFor="qt-file-label">File label</label>
        <div className="qt-actions">
          <input id="qt-file-label" type="text" value={label} disabled={busy} onChange={event => setLabel(event.target.value)} />
          <button type="submit" disabled={busy || !trimmedLabel || trimmedLabel === record.label}>Save label</button>
        </div>
      </form>
      <div className="qt-actions">
        <a ref={download} className="qt-button" download={record.name}>Download original</a>
        <button type="button" disabled={busy} onClick={removeFile}>Remove from QuickTransfer</button>
      </div>
      {notice && <p className="qt-notice" role={notice.error ? 'alert' : 'status'}>{notice.message}</p>}
    </section>
  );
}
