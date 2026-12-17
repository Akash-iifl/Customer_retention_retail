import React, { useCallback, useEffect, useRef, useState } from 'react';
import { adminRequest, uploadDataFile } from '../admin';
import './Admin.css';

const POLL_MS = 5000;

function formatSize(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatTime(seconds) {
  return new Date(seconds * 1000).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

function Messages({ kind, items }) {
  if (!items || !items.length) return null;
  return (
    <div className={`admin-alert ${kind}`}>
      <ul>{items.map((m) => <li key={m}>{m}</li>)}</ul>
    </div>
  );
}

function FileCard({ slot, upload, onChoose, onDiscard }) {
  const inputRef = useRef(null);
  const busy = upload && upload.progress !== undefined;
  const { current, last_upload: last, pending } = slot;

  return (
    <div className="upload-card">
      <div className="upload-card-head">
        <div>
          <div className="upload-name">{slot.label}</div>
          <div className="upload-meta">
            {slot.file_name} · config.toml: {slot.config_keys.join(', ')}
          </div>
        </div>
        <input
          ref={inputRef}
          type="file"
          accept={slot.extension}
          hidden
          onChange={(e) => {
            const file = e.target.files[0];
            e.target.value = '';
            if (file) onChoose(slot, file);
          }}
        />
        <button className="admin-btn" disabled={busy} onClick={() => inputRef.current.click()}>
          Choose {slot.extension} file
        </button>
      </div>

      <div className="upload-meta">
        {current
          ? `Live file: ${formatSize(current.size)}, saved ${formatTime(current.modified)}`
          : 'No live file yet'}
        {last && ` · last upload: ${last.original_name} (${last.rows.toLocaleString('en-IN')} rows)`}
      </div>

      <details className="upload-meta">
        <summary>Required columns{slot.sheet ? ` (sheet "${slot.sheet}", first in workbook)` : ''}</summary>
        {slot.required_columns.join(', ')}
      </details>

      {busy && (
        <div className="upload-progress">
          <div className="upload-bar"><div style={{ width: `${upload.progress}%` }} /></div>
          <span>
            {upload.progress < 100
              ? `Uploading ${upload.name}… ${upload.progress}%`
              : `Validating ${upload.name}… large files take a while`}
          </span>
        </div>
      )}

      {upload && upload.errors && (
        <>
          <div className="upload-rejected">
            Rejected: {upload.name}. The live file was not changed.
          </div>
          <Messages kind="bad" items={upload.errors} />
        </>
      )}

      {pending && (
        <div className="upload-pending">
          <div className="upload-pending-head">
            <span>
              ✓ Validated: <strong>{pending.original_name}</strong> —{' '}
              {pending.rows.toLocaleString('en-IN')} rows, waiting to be published
            </span>
            <button className="admin-btn secondary" disabled={busy} onClick={() => onDiscard(slot)}>
              Discard
            </button>
          </div>
          <Messages kind="warn" items={pending.warnings} />
        </div>
      )}
    </div>
  );
}

// Upload options whose columns and backend handling are not defined yet. A file
// can be picked, but it stays in the browser: nothing is sent or published. To
// connect one, add a Slot in services/data_upload.py (it then shows up as a
// FileCard by itself) and delete its line here.
const PLANNED_FILES = [
  { id: 'omni', label: 'Omni Login' },
  { id: 'diy', label: 'DIY Login' },
  { id: 'ubl_login', label: 'UBL Login' },
  { id: 'perdix_login', label: 'Perdix Login' },
];

function PlannedFileCard({ label }) {
  const inputRef = useRef(null);
  const [file, setFile] = useState(null);

  return (
    <div className="upload-card">
      <div className="upload-card-head">
        <div>
          <div className="upload-name">{label}</div>
          <div className="upload-meta">Not connected yet: required columns to be defined</div>
        </div>
        <input
          ref={inputRef}
          type="file"
          accept=".xlsx,.xls,.csv"
          aria-label={label}
          hidden
          onChange={(e) => {
            const chosen = e.target.files[0];
            e.target.value = '';
            if (chosen) setFile(chosen);
          }}
        />
        <button className="admin-btn" onClick={() => inputRef.current.click()}>
          Choose file
        </button>
      </div>

      {file && (
        <div className="upload-pending">
          <div className="upload-pending-head">
            <span>
              Selected: <strong>{file.name}</strong> ({formatSize(file.size)}). Not uploaded,
              because this option is not connected yet.
            </span>
            <button className="admin-btn secondary" onClick={() => setFile(null)}>
              Remove
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function DataUpload({ token, onSessionExpired }) {
  const [files, setFiles] = useState(null);
  const [refresh, setRefresh] = useState(null);
  const [uploads, setUploads] = useState({});
  const [error, setError] = useState('');
  const [offline, setOffline] = useState('');
  const [keepPrevious, setKeepPrevious] = useState(false);
  const [publishing, setPublishing] = useState(false);

  const handleError = useCallback((err) => {
    if (err.status === 401) onSessionExpired();
    else setError(err.message);
  }, [onSessionExpired]);

  const load = useCallback(async () => {
    try {
      const body = await adminRequest(token, '/api/admin/files');
      setFiles(body.files);
      setRefresh(body.refresh);
      setOffline('');
    } catch (err) {
      if (err.status === 401) onSessionExpired();
      else setOffline(err.message);
    }
  }, [token, onSessionExpired]);

  useEffect(() => {
    let stopped = false;
    let timer;
    const poll = async () => {
      await load();
      if (!stopped) timer = setTimeout(poll, POLL_MS);
    };
    poll();
    return () => { stopped = true; clearTimeout(timer); };
  }, [load]);

  const setUpload = (id, value) => setUploads((u) => ({ ...u, [id]: value }));

  async function handleChoose(slot, file) {
    setError('');
    setUpload(slot.id, { name: file.name, progress: 0 });
    try {
      const report = await uploadDataFile(token, slot.id, file,
        (progress) => setUpload(slot.id, { name: file.name, progress }));
      await load();
      setUpload(slot.id, report.accepted ? undefined : { name: file.name, errors: report.errors });
    } catch (err) {
      setUpload(slot.id, { name: file.name, errors: [err.message] });
      if (err.status === 401) onSessionExpired();
    }
  }

  async function handleDiscard(slot) {
    setError('');
    try {
      await adminRequest(token, `/api/admin/files/${slot.id}/pending`, { method: 'DELETE' });
      await load();
    } catch (err) {
      handleError(err);
    }
  }

  if (!files) {
    return <div className="upload-meta">{offline || 'Loading data files…'}</div>;
  }

  const pending = files.filter((f) => f.pending);
  const uploading = Object.values(uploads).some((u) => u && u.progress !== undefined);
  const running = refresh && (refresh.state === 'running' || refresh.reload_in_progress);
  const canRollOver = pending.some((f) => f.id === 'preapproved')
    && files.some((f) => f.id === 'preapproved_previous_month' && !f.pending);

  async function handlePublish() {
    const warnings = pending.flatMap((f) => f.pending.warnings.map((w) => `${f.label}: ${w}`));
    const question = [
      `Replace the live data for: ${pending.map((f) => f.label).join(', ')}?`,
      warnings.length ? `\nWarnings:\n- ${warnings.join('\n- ')}` : '',
      '\nThe dashboard keeps showing the current data until the refresh finishes.',
    ].join('\n');
    if (!window.confirm(question)) return;
    setPublishing(true);
    setError('');
    try {
      setRefresh(await adminRequest(token, '/api/admin/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keep_previous_preapproved: canRollOver && keepPrevious }),
      }));
      setKeepPrevious(false);
      await load();
    } catch (err) {
      handleError(err);
    } finally {
      setPublishing(false);
    }
  }

  return (
    <div className="upload-page">
      <div>
        <div className="admin-title">Data Upload</div>
        <div className="admin-sub">
          Upload the files, check the results, then publish. A file is only accepted if it
          passes validation.
        </div>
      </div>

      {offline && (
        <div className="admin-alert warn">
          The server is not responding (it can be busy during a refresh). Retrying… {offline}
        </div>
      )}
      {running && (
        <div className="admin-alert info">
          Refreshing dashboard data{refresh.files.length ? ` (${refresh.files.join(', ')})` : ''}…
          This can take several minutes. You can leave this page.
        </div>
      )}
      {!running && refresh && refresh.state === 'success' && (
        <div className="admin-alert good">{refresh.message} ({formatTime(refresh.finished_at)}).</div>
      )}
      {!running && refresh && refresh.state === 'failed' && (
        <div className="admin-alert bad">{refresh.message}</div>
      )}
      {error && <div className="admin-alert bad">{error}</div>}

      {files.map((slot) => (
        <FileCard
          key={slot.id}
          slot={slot}
          upload={uploads[slot.id]}
          onChoose={handleChoose}
          onDiscard={handleDiscard}
        />
      ))}

      {PLANNED_FILES.map((f) => <PlannedFileCard key={f.id} label={f.label} />)}

      <div className="upload-publish">
        <div>
          <strong>
            {pending.length
              ? `${pending.length} validated file${pending.length > 1 ? 's' : ''} ready`
              : 'No files waiting'}
          </strong>
          {canRollOver && (
            <label className="upload-rollover">
              <input
                type="checkbox"
                checked={keepPrevious}
                onChange={(e) => setKeepPrevious(e.target.checked)}
              />
              This is a new month: keep the current pre-approved list as last month's.
              Leave unticked for a correction to this month's list.
            </label>
          )}
        </div>
        <button
          className="admin-btn"
          disabled={!pending.length || running || uploading || publishing}
          onClick={handlePublish}
        >
          Publish and refresh data
        </button>
      </div>
    </div>
  );
}
