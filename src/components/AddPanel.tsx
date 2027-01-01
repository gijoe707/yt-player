import { useEffect, useState } from 'react';
import { addNodes, type CurriculumNode, type GroupNode, isGroup, isSafeSrc, listVideos, newId, type VideoNode } from '../types/curriculum';
import { fetchVideoInfo, LIST_LIMIT, listAll, parseListId, parseYouTubeId, type Result } from '../utils/youtube';
import SearchPanel from './SearchPanel';

interface Props {
  nodes: CurriculumNode[];
  setNodes(change: (n: CurriculumNode[]) => CurriculumNode[]): void;
  target: GroupNode | null;
  onTarget(id: string): void;
  /** False where the server keeps video files and direct links for its owner. */
  ownFiles: boolean;
}

type Tab = 'search' | 'links' | 'files';

/** Every course and playlist, named by its full path. */
function groups(nodes: CurriculumNode[], prefix = ''): { id: string; label: string }[] {
  return nodes.filter(isGroup).flatMap((g) => [{ id: g.id, label: prefix + g.title }, ...groups(g.children, `${prefix}${g.title} › `)]);
}

const video = (youtubeId: string, title: string): VideoNode => ({ type: 'video', id: newId(), youtubeId, title: title.slice(0, 200), completed: false });
const count = (n: number) => `${n} video${n === 1 ? '' : 's'}`;

export default function AddPanel({ nodes, setNodes, target, onTarget, ownFiles }: Props) {
  const [tab, setTab] = useState<Tab>('search');
  const [report, setReport] = useState<string[]>([]);
  const added = new Set(target ? listVideos([target]).flatMap((v) => v.youtubeId ?? []) : []);
  const tabs: { id: Tab; label: string }[] = [
    { id: 'search', label: 'Search' },
    { id: 'links', label: 'Paste links' },
    ...(ownFiles ? [{ id: 'files' as const, label: 'My files' }] : []),
  ];

  /**
   * Takes all videos of a playlist or channel. A course gets them as a new playlist;
   * a playlist gets them at its end, without the ones it already has.
   */
  async function addList(into: GroupNode, id: string, title: string): Promise<string> {
    const { videos, cut } = await listAll(id);
    const skip = new Set(into.type === 'playlist' ? listVideos([into]).map((v) => v.youtubeId) : []);
    const fresh = videos.filter((v) => !skip.has(v.id)).map((v) => video(v.id, v.title));
    if (!fresh.length) return videos.length ? 'Those videos are already there.' : 'No videos found there.';
    const added: CurriculumNode[] = into.type === 'playlist' ? fresh : [{ type: 'playlist', id: newId(), title: title.slice(0, 200), children: fresh }];
    setNodes((all) => addNodes(all, into.id, added));
    return `Added ${count(fresh.length)}.${cut ? ` Only the first ${LIST_LIMIT} are taken.` : ''}`;
  }

  async function addResult(result: Result) {
    if (!target) return;
    setReport([]);
    try {
      if (result.kind === 'video') {
        setNodes((all) => addNodes(all, target.id, [video(result.id, result.title)]));
        setReport([`Added "${result.title}".`]);
      } else {
        setReport([await addList(target, result.id, result.title)]);
      }
    } catch (e) {
      setReport([(e as Error).message]);
    }
  }

  return (
    <>
      <label className="mb-2 flex items-center gap-2 text-sm font-semibold">
        <span className="shrink-0">Add to</span>
        <select className="field min-w-0 flex-1" value={target?.id ?? ''} onChange={(e) => onTarget(e.target.value)}>
          <option value="" disabled>
            Choose a course or playlist…
          </option>
          {groups(nodes).map((g) => (
            <option key={g.id} value={g.id}>
              {g.label}
            </option>
          ))}
        </select>
      </label>
      {!target && <p className="mb-2 text-sm text-amber-700">Choose where the videos should go, or make a new course or playlist.</p>}

      <div role="tablist" aria-label="Ways to add" className="mb-3 flex gap-1 border-b border-slate-200">
        {tabs.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} className={`tab ${tab === t.id ? 'tab-on' : ''}`} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>

      {report.length > 0 && (
        <ul role="status" className="mb-2 rounded-lg bg-page p-2 text-sm text-slate-600">
          {report.map((r, i) => (
            <li key={i} className="break-all">
              {r}
            </li>
          ))}
        </ul>
      )}

      {/* Hidden rather than removed, so results and typed links survive a change of tab. */}
      <div hidden={tab !== 'search'}>
        <SearchPanel canAdd={!!target} added={added} onAdd={addResult} />
      </div>
      <div hidden={tab !== 'links'}>
        <LinksForm target={target} setNodes={setNodes} addList={addList} onReport={setReport} />
      </div>
      {tab === 'files' && ownFiles && <FilesForm target={target} setNodes={setNodes} onReport={setReport} />}
    </>
  );
}

interface FormProps {
  target: GroupNode | null;
  setNodes: Props['setNodes'];
  onReport(lines: string[]): void;
}

function LinksForm({ target, setNodes, addList, onReport }: FormProps & { addList(into: GroupNode, id: string, title: string): Promise<string> }) {
  const [links, setLinks] = useState('');
  const [busy, setBusy] = useState(false);

  async function addLinks(into: GroupNode) {
    setBusy(true);
    onReport([]);
    const problems: string[] = [];
    const videos: VideoNode[] = [];
    const lists: string[] = [];
    const failed: string[] = [];
    // One at a time keeps the order and is gentle on YouTube.
    for (const line of links.split('\n').map((l) => l.trim()).filter(Boolean)) {
      const youtubeId = parseYouTubeId(line);
      const listId = youtubeId ? null : parseListId(line);
      try {
        if (youtubeId) videos.push(video(youtubeId, (await fetchVideoInfo(youtubeId)).title));
        else if (listId) lists.push(await addList(into, listId, 'Imported playlist'));
        else throw new Error('Not a YouTube video, playlist or channel link');
      } catch (e) {
        problems.push(`${line}: ${(e as Error).message}`);
        failed.push(line);
      }
    }
    if (videos.length) setNodes((all) => addNodes(all, into.id, videos));
    setLinks(failed.join('\n'));
    onReport([...(videos.length ? [`Added ${count(videos.length)}.`] : []), ...lists, ...problems]);
    setBusy(false);
  }

  return (
    <>
      <label className="text-sm font-semibold" htmlFor="links">
        Video, playlist or channel links, one per line
      </label>
      <textarea id="links" className="field mt-1 w-full" rows={6} value={links} onChange={(e) => setLinks(e.target.value)} />
      <button className="btn btn-primary mt-1" disabled={!target || busy || !links.trim()} onClick={() => target && addLinks(target)}>
        {busy ? 'Looking up…' : 'Add'}
      </button>
    </>
  );
}

function FilesForm({ target, setNodes, onReport }: FormProps) {
  const [files, setFiles] = useState<{ name: string; url: string }[]>([]);
  const [url, setUrl] = useState('');

  useEffect(() => {
    fetch('/api/media')
      .then((r) => (r.ok ? r.json() : []))
      .then(setFiles, () => setFiles([]));
  }, []);

  function addFile(src: string) {
    if (!target) return;
    const name = decodeURIComponent(src.split('?')[0].split('/').pop() || 'Video').replace(/\.\w+$/, '');
    setNodes((all) => addNodes(all, target.id, [{ type: 'video', id: newId(), src, title: name, completed: false }]));
    onReport([`Added "${name}".`]);
  }

  return (
    <>
      <p className="text-sm font-semibold">Your own video files (no YouTube, no ads)</p>
      {files.length ? (
        <select aria-label="File from media folder" className="field mt-1 w-full" value="" disabled={!target} onChange={(e) => e.target.value && addFile(e.target.value)}>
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
          if (!isSafeSrc(url.trim())) return onReport(['Enter a link that starts with http://, https:// or /media/']);
          addFile(url.trim());
          setUrl('');
        }}
      >
        <input aria-label="Direct video file link" placeholder="or a direct link to a video file" className="field min-w-0 flex-1" value={url} onChange={(e) => setUrl(e.target.value)} />
        <button className="btn" disabled={!target || !url.trim()}>
          Add
        </button>
      </form>
    </>
  );
}
