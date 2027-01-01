import { ArrowDown, ArrowUp, Download, Folder, ListVideo, Pencil, Plus, RotateCcw, Trash2, Upload, Video, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  addNodes,
  type AppData,
  type CurriculumNode,
  findPath,
  type GroupNode,
  isGroup,
  isSafeSrc,
  listVideos,
  moveNode,
  newId,
  parseAppData,
  resetProgress,
  updateNode,
  type VideoNode,
} from '../types/curriculum';
import type { Cloud } from '../useCloud';
import { fetchVideoInfo, parseYouTubeId } from '../utils/youtube';
import AccountPanel from './AccountPanel';

interface Props {
  data: AppData;
  setData(change: (d: AppData) => AppData): void;
  cloud: Cloud;
  onClose(): void;
}

export default function ParentModal({ data, setData, cloud, onClose }: Props) {
  const [unlocked, setUnlocked] = useState(false);

  return (
    <div role="dialog" aria-modal="true" aria-label="Parent Mode" className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 p-2 sm:p-6">
      <div className="mx-auto max-w-3xl rounded-2xl bg-page p-4 shadow-2xl sm:p-6">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-xl font-bold">Parent Mode</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close Parent Mode">
            <X />
          </button>
        </div>
        {unlocked ? <Dashboard data={data} setData={setData} cloud={cloud} /> : <PinGate pin={data.settings.pin} onUnlock={() => setUnlocked(true)} />}
      </div>
    </div>
  );
}

function PinGate({ pin, onUnlock }: { pin: string; onUnlock(): void }) {
  const [entry, setEntry] = useState('');
  const [wrong, setWrong] = useState(false);
  return (
    <form
      className="mx-auto flex max-w-xs flex-col gap-3 py-6"
      onSubmit={(e) => {
        e.preventDefault();
        if (entry === pin) return onUnlock();
        setWrong(true);
        setEntry('');
      }}
    >
      <label className="text-sm font-semibold" htmlFor="pin">
        Enter PIN
      </label>
      <input
        id="pin"
        type="password"
        inputMode="numeric"
        autoComplete="off"
        autoFocus
        className="field text-center text-2xl tracking-widest"
        value={entry}
        onChange={(e) => {
          setEntry(e.target.value);
          setWrong(false);
        }}
      />
      {wrong && <p role="alert" className="text-sm text-red-600">Wrong PIN</p>}
      <button className="btn btn-primary">Unlock</button>
    </form>
  );
}

function Dashboard({ data, setData, cloud }: Omit<Props, 'onClose'>) {
  const [targetId, setTargetId] = useState<string | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const setNodes = (change: (n: CurriculumNode[]) => CurriculumNode[]) => setData((d) => ({ ...d, nodes: change(d.nodes) }));

  const path = targetId ? findPath(data.nodes, targetId) : [];
  const last = path.at(-1);
  const target: GroupNode | null = last && isGroup(last) ? last : null;

  function addGroup(type: 'folder' | 'playlist', parentId: string | null) {
    const node: GroupNode = { type, id: newId(), title: type === 'folder' ? 'New course' : 'New playlist', children: [] };
    setNodes((n) => addNodes(n, parentId, [node]));
    setTargetId(node.id);
  }

  function rows(nodes: CurriculumNode[], depth: number): React.ReactNode {
    return nodes.map((node, i) => {
      const Kind = node.type === 'video' ? Video : node.type === 'playlist' ? ListVideo : Folder;
      return (
        <li key={node.id}>
          <div
            className={`flex flex-wrap items-center gap-1 rounded-lg py-1 pr-1 ${node.id === targetId ? 'bg-blue-100' : ''}`}
            style={{ paddingLeft: `${depth * 1.25}rem` }}
          >
            <Kind size={16} className="shrink-0 text-slate-500" />
            <input
              aria-label={`Name of ${node.type}`}
              className="min-w-40 flex-1 rounded border border-transparent bg-transparent px-2 py-1 text-sm hover:border-slate-300 focus:border-accent focus:bg-white"
              value={node.title}
              onChange={(e) => setNodes((all) => updateNode(all, node.id, (n) => ({ ...n, title: e.target.value })))}
            />
            {isGroup(node) ? (
              <>
                <button className="icon-btn text-accent" title="Add items here" aria-label={`Add to ${node.title}`} onClick={() => setTargetId(node.id)}>
                  <Plus size={16} />
                </button>
                <button
                  className="icon-btn"
                  title="Reset progress"
                  aria-label={`Reset progress of ${node.title}`}
                  onClick={() =>
                    confirm(`Reset progress for "${node.title}"?`) &&
                    setNodes((all) => updateNode(all, node.id, (n) => resetProgress([n])[0]))
                  }
                >
                  <RotateCcw size={16} />
                </button>
              </>
            ) : (
              <button className="icon-btn" title="Edit details" aria-label={`Edit ${node.title}`} onClick={() => setEditId(editId === node.id ? null : node.id)}>
                <Pencil size={16} />
              </button>
            )}
            <button className="icon-btn" aria-label={`Move ${node.title} up`} disabled={i === 0} onClick={() => setNodes((all) => moveNode(all, node.id, -1))}>
              <ArrowUp size={16} />
            </button>
            <button className="icon-btn" aria-label={`Move ${node.title} down`} disabled={i === nodes.length - 1} onClick={() => setNodes((all) => moveNode(all, node.id, 1))}>
              <ArrowDown size={16} />
            </button>
            <button
              className="icon-btn text-red-600"
              aria-label={`Delete ${node.title}`}
              onClick={() => {
                const count = isGroup(node) ? ` and the ${listVideos([node]).length} videos inside it` : '';
                if (confirm(`Delete "${node.title}"${count}?`)) setNodes((all) => updateNode(all, node.id, () => null));
              }}
            >
              <Trash2 size={16} />
            </button>
          </div>
          {node.type === 'video' && editId === node.id && (
            <VideoDetails video={node} onChange={(patch) => setNodes((all) => updateNode(all, node.id, (n) => ({ ...n, ...patch }) as CurriculumNode))} />
          )}
          {isGroup(node) && <ul>{rows(node.children, depth + 1)}</ul>}
        </li>
      );
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <section className="rounded-xl bg-white p-3 shadow-sm">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-bold">Curriculum</h3>
          <div className="flex gap-2">
            <button className="btn" onClick={() => addGroup('folder', null)}>
              <Plus size={14} /> Course
            </button>
            <button className="btn" onClick={() => addGroup('playlist', null)}>
              <Plus size={14} /> Playlist
            </button>
          </div>
        </div>
        <ul>{rows(data.nodes, 0)}</ul>
        {!data.nodes.length && <p className="text-sm text-slate-500">Nothing here yet. Add a course.</p>}
      </section>

      {target ? (
        <AddPanel
          key={target.id}
          target={target}
          ownFiles={cloud.info?.ownFiles ?? true}
          onAddGroup={(type) => addGroup(type, target.id)}
          onAdd={(videos) => setNodes((n) => addNodes(n, target.id, videos))}
          onClose={() => setTargetId(null)}
        />
      ) : (
        <p className="text-sm text-slate-500">
          Press <Plus size={14} className="inline text-accent" /> on a course or playlist to add videos to it.
        </p>
      )}

      <AccountPanel cloud={cloud} nodes={data.nodes} />
      <SettingsPanel data={data} setData={setData} />
    </div>
  );
}

function VideoDetails({ video, onChange }: { video: VideoNode; onChange(patch: Partial<VideoNode>): void }) {
  const seconds = (v: string) => (Number(v) > 0 ? Number(v) : undefined);
  return (
    <div className="my-2 grid gap-2 rounded-lg border border-slate-200 bg-page p-3 sm:grid-cols-2">
      <label className="text-xs font-semibold sm:col-span-2">
        Notes shown under the video
        <textarea className="field mt-1 w-full" rows={3} value={video.description ?? ''} onChange={(e) => onChange({ description: e.target.value || undefined })} />
      </label>
      <label className="text-xs font-semibold">
        Start at (seconds)
        <input type="number" min={0} className="field mt-1 w-full" value={video.trimStart ?? ''} onChange={(e) => onChange({ trimStart: seconds(e.target.value) })} />
      </label>
      <label className="text-xs font-semibold">
        Stop at (seconds), to cut end-screen cards
        <input type="number" min={0} className="field mt-1 w-full" value={video.trimEnd ?? ''} onChange={(e) => onChange({ trimEnd: seconds(e.target.value) })} />
      </label>
      <p className="truncate text-xs text-slate-500 sm:col-span-2">Source: {video.youtubeId ? `YouTube ${video.youtubeId}` : video.src}</p>
    </div>
  );
}

interface AddProps {
  target: GroupNode;
  /** False where the server keeps video files and direct links for its owner. */
  ownFiles: boolean;
  onAddGroup(type: 'folder' | 'playlist'): void;
  onAdd(videos: VideoNode[]): void;
  onClose(): void;
}

function AddPanel({ target, ownFiles, onAddGroup, onAdd, onClose }: AddProps) {
  const [links, setLinks] = useState('');
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<string[]>([]);
  const [files, setFiles] = useState<{ name: string; url: string }[]>([]);
  const [url, setUrl] = useState('');

  useEffect(() => {
    if (!ownFiles) return;
    fetch('/api/media')
      .then((r) => (r.ok ? r.json() : []))
      .then(setFiles, () => setFiles([]));
  }, [ownFiles]);

  async function addLinks() {
    setBusy(true);
    const problems: string[] = [];
    const videos: VideoNode[] = [];
    const failed: string[] = [];
    // One at a time keeps the order and is gentle on YouTube.
    for (const line of links.split('\n').map((l) => l.trim()).filter(Boolean)) {
      const youtubeId = parseYouTubeId(line);
      if (!youtubeId) {
        problems.push(`Not a YouTube link: ${line}`);
        failed.push(line);
        continue;
      }
      try {
        const info = await fetchVideoInfo(youtubeId);
        videos.push({ type: 'video', id: newId(), youtubeId, title: info.title, completed: false });
      } catch (e) {
        problems.push(`${line}: ${(e as Error).message}`);
        failed.push(line);
      }
    }
    if (videos.length) onAdd(videos);
    setLinks(failed.join('\n'));
    setReport([`Added ${videos.length} video${videos.length === 1 ? '' : 's'}.`, ...problems]);
    setBusy(false);
  }

  function addFile(src: string) {
    const name = decodeURIComponent(src.split('?')[0].split('/').pop() || 'Video').replace(/\.\w+$/, '');
    onAdd([{ type: 'video', id: newId(), src, title: name, completed: false }]);
    setReport([`Added "${name}".`]);
  }

  return (
    <section className="rounded-xl border-2 border-accent bg-white p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold">Add to “{target.title}”</h3>
        <div className="flex gap-2">
          {target.type === 'folder' && (
            <>
              <button className="btn" onClick={() => onAddGroup('folder')}>
                <Plus size={14} /> Folder
              </button>
              <button className="btn" onClick={() => onAddGroup('playlist')}>
                <Plus size={14} /> Playlist
              </button>
            </>
          )}
          <button className="icon-btn" onClick={onClose} aria-label="Close add panel">
            <X size={16} />
          </button>
        </div>
      </div>

      <label className="text-sm font-semibold" htmlFor="links">
        YouTube links or video IDs, one per line
      </label>
      <textarea id="links" className="field mt-1 w-full" rows={4} value={links} onChange={(e) => setLinks(e.target.value)} />
      <button className="btn btn-primary mt-1" disabled={busy || !links.trim()} onClick={addLinks}>
        {busy ? 'Looking up…' : 'Add videos'}
      </button>

      {ownFiles && (
        <>
          <p className="mt-3 text-sm font-semibold">Your own video files (no YouTube, no ads)</p>
          {files.length ? (
            <select aria-label="File from media folder" className="field mt-1 w-full" value="" onChange={(e) => e.target.value && addFile(e.target.value)}>
              <option value="">Pick a file from the server's media folder…</option>
              {files.map((f) => (
                <option key={f.url} value={f.url}>
                  {f.name}
                </option>
              ))}
            </select>
          ) : (
            <p className="text-xs text-slate-500">The server's media folder is empty. Copy .mp4 files into it to list them here.</p>
          )}
          <form
            className="mt-2 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!isSafeSrc(url.trim())) return setReport(['Enter a link that starts with http://, https:// or /media/']);
              addFile(url.trim());
              setUrl('');
            }}
          >
            <input aria-label="Direct video file link" placeholder="or a direct link to a video file" className="field flex-1" value={url} onChange={(e) => setUrl(e.target.value)} />
            <button className="btn" disabled={!url.trim()}>
              Add
            </button>
          </form>
        </>
      )}

      {report.length > 0 && (
        <ul role="status" className="mt-2 text-sm text-slate-600">
          {report.map((r, i) => (
            <li key={i} className="break-all">
              {r}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function SettingsPanel({ data, setData }: Pick<Props, 'data' | 'setData'>) {
  const [pin, setPin] = useState('');
  const [message, setMessage] = useState('');
  const set = (patch: Partial<AppData['settings']>) => setData((d) => ({ ...d, settings: { ...d.settings, ...patch } }));

  function exportJson() {
    const href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = Object.assign(document.createElement('a'), { href, download: `learning-room-${new Date().toISOString().slice(0, 10)}.json` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }

  async function importJson(file: File) {
    try {
      const next = parseAppData(JSON.parse(await file.text()));
      if (!confirm('Replace the current curriculum, settings and progress with this backup?')) return;
      setData(() => next);
      setMessage('Backup restored.');
    } catch (e) {
      setMessage(`Could not import: ${(e as Error).message}`);
    }
  }

  return (
    <section className="flex flex-col gap-3 rounded-xl bg-white p-3 shadow-sm">
      <h3 className="font-bold">Settings and backup</h3>
      <div className="flex flex-wrap gap-2">
        <button className="btn" onClick={exportJson}>
          <Download size={14} /> Export backup
        </button>
        <label className="btn cursor-pointer">
          <Upload size={14} /> Import backup
          <input
            type="file"
            accept="application/json,.json"
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) importJson(file);
            }}
          />
        </label>
        <button className="btn text-red-600" onClick={() => confirm('Reset progress for every lesson?') && setData((d) => ({ ...d, nodes: resetProgress(d.nodes) }))}>
          <RotateCcw size={14} /> Reset all progress
        </button>
      </div>
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!/^\d{4,8}$/.test(pin)) return setMessage('The PIN must be 4 to 8 digits.');
          set({ pin });
          setPin('');
          setMessage('PIN changed.');
        }}
      >
        <input aria-label="New PIN" type="password" inputMode="numeric" autoComplete="new-password" placeholder="New PIN" className="field" value={pin} onChange={(e) => setPin(e.target.value)} />
        <button className="btn">Change PIN</button>
      </form>
      {data.settings.pin === '1234' && <p className="text-sm text-amber-700">The PIN is still the default, 1234.</p>}
      <label className="flex gap-2 text-sm">
        <input type="checkbox" checked={data.settings.hideWhenPaused} onChange={(e) => set({ hideWhenPaused: e.target.checked })} />
        Hide the picture while a YouTube lesson is paused
      </label>
      <label className="flex gap-2 text-sm">
        <input type="checkbox" checked={data.settings.signedInYouTube} onChange={(e) => set({ signedInYouTube: e.target.checked })} />
        Use this browser's YouTube sign-in (Premium accounts get no ads; watching is recorded in that account)
      </label>
      {message && <p role="status" className="text-sm">{message}</p>}
    </section>
  );
}
