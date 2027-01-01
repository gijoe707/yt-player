import { CheckCircle2, CloudOff, ChevronRight, Circle, GraduationCap, Lock, PanelLeft } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import ParentModal from './components/ParentModal';
import Sidebar from './components/Sidebar';
import VideoPlayer from './components/VideoPlayer';
import { starterData } from './starter';
import { useCloud } from './useCloud';
import {
  type AppData,
  type CurriculumNode,
  findPath,
  isGroup,
  listVideos,
  neighbours,
  parseAppData,
  setCompleted,
  updateNode,
  type VideoNode,
} from './types/curriculum';

const KEY = 'learning-room';

function load(): AppData {
  const stored = localStorage.getItem(KEY);
  if (!stored) return starterData();
  try {
    return parseAppData(JSON.parse(stored));
  } catch {
    // Keep the unreadable copy so it can be recovered by hand.
    localStorage.setItem(`${KEY}-unreadable`, stored);
    return starterData();
  }
}

export default function App() {
  const [data, setData] = useState(load);
  const [selectedId, setSelectedId] = useState<string | null>(() => localStorage.getItem(`${KEY}-selected`));
  const [open, setOpen] = useState(() => new Set(findPath(data.nodes, selectedId ?? '').map((n) => n.id)));
  const [sidebar, setSidebar] = useState(() => window.innerWidth >= 1024);
  const [parent, setParent] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(data));
      setSaveFailed(false);
    } catch {
      setSaveFailed(true);
    }
  }, [data]);

  // Keep a second open tab from overwriting newer changes.
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (e.key === KEY && e.newValue && e.newValue !== JSON.stringify(data)) setData(load());
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [data]);

  const replaceNodes = useCallback((nodes: CurriculumNode[]) => setData((d) => ({ ...d, nodes })), []);
  const cloud = useCloud(data.nodes, replaceNodes);

  const path = selectedId ? findPath(data.nodes, selectedId) : [];
  const node = path.at(-1);
  const { prev, next } = node?.type === 'video' ? neighbours(data.nodes, node.id) : {};

  function select(id: string | null) {
    setSelectedId(id);
    localStorage.setItem(`${KEY}-selected`, id ?? '');
    if (id) setOpen((o) => new Set([...o, ...findPath(data.nodes, id).map((n) => n.id)]));
    if (window.innerWidth < 1024) setSidebar(false);
  }

  const patchVideo = useCallback((id: string, change: (v: VideoNode) => Partial<VideoNode>) => {
    setData((d) => ({ ...d, nodes: updateNode(d.nodes, id, (n) => (n.type === 'video' ? { ...n, ...change(n) } : n)) }));
  }, []);

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex items-center gap-2 border-b border-slate-200 bg-white px-3 py-2">
        <button className="icon-btn" onClick={() => setSidebar(!sidebar)} aria-label="Toggle course list" aria-expanded={sidebar}>
          <PanelLeft />
        </button>
        <button className="flex items-center gap-2 text-lg font-bold" onClick={() => select(null)}>
          <GraduationCap className="text-accent" /> Learning Room
        </button>
        <span className="flex-1" />
        {cloud.unsaved && (
          <span role="status" className="flex items-center gap-1 text-xs text-slate-500" title="Not saved to cloud yet">
            <CloudOff size={14} /> <span className="max-sm:sr-only">Not saved to cloud yet</span>
          </span>
        )}
        <button className="icon-btn gap-1 text-sm text-slate-500" onClick={() => setParent(true)}>
          <Lock size={16} /> Parent Mode
        </button>
      </header>

      {saveFailed && <p role="alert" className="bg-amber-100 px-4 py-1 text-sm">This browser could not save. Changes will be lost on reload.</p>}

      <div className="flex min-h-0 flex-1">
        {sidebar && (
          <aside className="w-72 shrink-0 border-r border-slate-200 bg-white max-md:absolute max-md:inset-y-0 max-md:top-12 max-md:z-40 max-md:shadow-xl">
            <Sidebar
              nodes={data.nodes}
              selectedId={selectedId}
              open={open}
              onSelect={select}
              onToggle={(id) =>
                setOpen((o) => {
                  const copy = new Set(o);
                  if (!copy.delete(id)) copy.add(id);
                  return copy;
                })
              }
            />
          </aside>
        )}

        <main className="min-w-0 flex-1 overflow-y-auto p-3 sm:p-6">
          <div className="mx-auto max-w-4xl">
            <nav aria-label="Breadcrumb" className="mb-3 flex flex-wrap items-center gap-1 text-sm text-slate-500">
              <button className="hover:text-accent" onClick={() => select(null)}>
                All Courses
              </button>
              {path.map((p) => (
                <span key={p.id} className="flex items-center gap-1">
                  <ChevronRight size={14} />
                  <button className="hover:text-accent" onClick={() => select(p.id)}>
                    {p.title}
                  </button>
                </span>
              ))}
            </nav>

            {node?.type === 'video' ? (
              <>
                {!parent && (
                  <VideoPlayer
                    video={node}
                    settings={data.settings}
                    hasNext={!!next}
                    onNext={() => next && select(next.id)}
                    onProgress={(id, position, duration) => patchVideo(id, () => ({ position, duration: duration || undefined }))}
                    onComplete={(id) => patchVideo(id, (v) => setCompleted(v, true))}
                  />
                )}
                <div className="mt-4 rounded-xl bg-white p-4 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h1 className="text-xl font-bold">{node.title}</h1>
                    <button
                      className={`btn ${node.completed ? 'border-done text-done' : ''}`}
                      aria-pressed={node.completed}
                      onClick={() => patchVideo(node.id, (v) => setCompleted(v, !v.completed))}
                    >
                      {node.completed ? <CheckCircle2 size={16} /> : <Circle size={16} />}
                      {node.completed ? 'Completed' : 'Mark as Completed'}
                    </button>
                  </div>
                  {node.description && <p className="mt-2 whitespace-pre-wrap text-slate-600">{node.description}</p>}
                  <div className="mt-4 flex justify-between">
                    <button className="btn" disabled={!prev} onClick={() => prev && select(prev.id)}>
                      ← Previous
                    </button>
                    <button className="btn btn-primary" disabled={!next} onClick={() => next && select(next.id)}>
                      Next →
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <Overview title={node?.title ?? 'All Courses'} nodes={node && isGroup(node) ? node.children : data.nodes} onSelect={select} />
            )}
          </div>
        </main>
      </div>

      {parent && <ParentModal data={data} setData={setData} cloud={cloud} onClose={() => setParent(false)} />}
    </div>
  );
}

function Overview({ title, nodes, onSelect }: { title: string; nodes: CurriculumNode[]; onSelect(id: string): void }) {
  return (
    <>
      <h1 className="mb-4 text-2xl font-bold">{title}</h1>
      {!nodes.length && <p className="text-slate-500">No lessons here yet. A parent can add some in Parent Mode.</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        {nodes.map((n) => {
          const videos = listVideos([n]);
          const done = videos.filter((v) => v.completed).length;
          return (
            <button key={n.id} onClick={() => onSelect(n.id)} className="rounded-xl border border-slate-200 bg-white p-4 text-left shadow-sm hover:border-accent">
              <span className="block font-bold">{n.title}</span>
              <span className={`text-sm ${videos.length && done === videos.length ? 'text-done' : 'text-slate-500'}`}>
                {isGroup(n) ? `${done} / ${videos.length} lessons completed` : n.completed ? 'Completed' : 'Lesson'}
              </span>
            </button>
          );
        })}
      </div>
    </>
  );
}
