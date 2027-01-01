import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Folder, ListVideo, Pencil, Plus, RotateCcw, Trash2, Video } from 'lucide-react';
import { useState } from 'react';
import {
  type CurriculumNode,
  findPath,
  type GroupNode,
  isGroup,
  listVideos,
  moveNode,
  resetProgress,
  updateNode,
} from '../types/curriculum';
import VideoDetails from './VideoDetails';

interface Props {
  nodes: CurriculumNode[];
  setNodes(change: (n: CurriculumNode[]) => CurriculumNode[]): void;
  /** The course or playlist that new videos go into. */
  targetId: string | null;
  onAddTo(id: string): void;
  onNewGroup(type: GroupNode['type'], parentId: string | null): void;
}

/** A compact tree: tools appear only on the row that was tapped. */
export default function CurriculumTree({ nodes, setNodes, targetId, onAddTo, onNewGroup }: Props) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [toggled, setToggled] = useState(() => new Map<string, boolean>());
  // Closed unless the parent opened it or it leads to where videos are being added.
  const leading = new Set(findPath(nodes, targetId ?? '').map((n) => n.id));
  const isOpen = (id: string) => toggled.get(id) ?? leading.has(id);
  const setOpen = (id: string, open: boolean) => setToggled((m) => new Map(m).set(id, open));

  function rows(list: CurriculumNode[], depth: number): React.ReactNode {
    return list.map((node, i) => {
      const Kind = node.type === 'video' ? Video : node.type === 'playlist' ? ListVideo : Folder;
      const selected = node.id === selectedId;
      const open = isGroup(node) && isOpen(node.id);
      return (
        <li key={node.id}>
          <div
            className={`flex items-center gap-1 rounded-lg pr-1 ${node.id === targetId ? 'bg-blue-100' : selected ? 'bg-slate-100' : ''}`}
            style={{ paddingLeft: `${depth}rem` }}
          >
            {isGroup(node) ? (
              <button className="icon-btn" aria-label={`${open ? 'Close' : 'Open'} ${node.title}`} aria-expanded={open} onClick={() => setOpen(node.id, !open)}>
                {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
              </button>
            ) : (
              <span className="w-7 shrink-0" />
            )}
            <button className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-left text-sm" aria-pressed={selected} onClick={() => setSelectedId(selected ? null : node.id)}>
              <Kind size={16} className="shrink-0 text-slate-500" />
              <span className="truncate">{node.title}</span>
              {isGroup(node) && <span className="shrink-0 text-xs text-slate-500">{listVideos([node]).length}</span>}
            </button>
            {isGroup(node) && (
              <button className="icon-btn text-accent" title="Add videos here" aria-label={`Add to ${node.title}`} onClick={() => onAddTo(node.id)}>
                <Plus size={16} />
              </button>
            )}
          </div>

          {selected && (
            <div className="my-1 flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 p-2" style={{ marginLeft: `${depth}rem` }}>
              <input
                aria-label={`Name of ${node.type}`}
                className="field w-full"
                value={node.title}
                onChange={(e) => setNodes((all) => updateNode(all, node.id, (n) => ({ ...n, title: e.target.value })))}
              />
              <button className="icon-btn" title="Move up" aria-label={`Move ${node.title} up`} disabled={i === 0} onClick={() => setNodes((all) => moveNode(all, node.id, -1))}>
                <ArrowUp size={16} />
              </button>
              <button className="icon-btn" title="Move down" aria-label={`Move ${node.title} down`} disabled={i === list.length - 1} onClick={() => setNodes((all) => moveNode(all, node.id, 1))}>
                <ArrowDown size={16} />
              </button>
              {isGroup(node) ? (
                <button
                  className="icon-btn"
                  title="Reset progress"
                  aria-label={`Reset progress of ${node.title}`}
                  onClick={() => confirm(`Reset progress for "${node.title}"?`) && setNodes((all) => updateNode(all, node.id, (n) => resetProgress([n])[0]))}
                >
                  <RotateCcw size={16} />
                </button>
              ) : (
                <button className="icon-btn" title="Edit details" aria-label={`Edit ${node.title}`} onClick={() => setEditId(editId === node.id ? null : node.id)}>
                  <Pencil size={16} />
                </button>
              )}
              <button
                className="icon-btn text-red-600"
                title="Delete"
                aria-label={`Delete ${node.title}`}
                onClick={() => {
                  const count = isGroup(node) ? ` and the ${listVideos([node]).length} videos inside it` : '';
                  if (confirm(`Delete "${node.title}"${count}?`)) setNodes((all) => updateNode(all, node.id, () => null));
                }}
              >
                <Trash2 size={16} />
              </button>
              {node.type === 'folder' && (
                <span className="ml-auto flex gap-1">
                  <button
                    className="btn"
                    onClick={() => {
                      setOpen(node.id, true);
                      onNewGroup('folder', node.id);
                    }}
                  >
                    <Plus size={14} /> Folder
                  </button>
                  <button
                    className="btn"
                    onClick={() => {
                      setOpen(node.id, true);
                      onNewGroup('playlist', node.id);
                    }}
                  >
                    <Plus size={14} /> Playlist
                  </button>
                </span>
              )}
              {node.type === 'video' && editId === node.id && (
                <div className="w-full">
                  <VideoDetails video={node} onChange={(patch) => setNodes((all) => updateNode(all, node.id, (n) => ({ ...n, ...patch }) as CurriculumNode))} />
                </div>
              )}
            </div>
          )}
          {open && isGroup(node) && <ul>{rows(node.children, depth + 1)}</ul>}
        </li>
      );
    });
  }

  return (
    <>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold">Curriculum</h3>
        <div className="flex gap-2">
          <button className="btn" onClick={() => onNewGroup('folder', null)}>
            <Plus size={14} /> Course
          </button>
          <button className="btn" onClick={() => onNewGroup('playlist', null)}>
            <Plus size={14} /> Playlist
          </button>
        </div>
      </div>
      <ul>{rows(nodes, 0)}</ul>
      {!nodes.length && <p className="text-sm text-slate-500">Nothing here yet. Add a course.</p>}
    </>
  );
}
