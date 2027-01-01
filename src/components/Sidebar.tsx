import { CheckCircle2, ChevronDown, ChevronRight, Circle, CirclePlay, Folder, ListVideo } from 'lucide-react';
import { type CurriculumNode, findPath, isGroup, listVideos } from '../types/curriculum';

interface Props {
  nodes: CurriculumNode[];
  selectedId: string | null;
  open: Set<string>;
  onToggle(id: string): void;
  onSelect(id: string): void;
}

export default function Sidebar({ nodes, selectedId, open, onToggle, onSelect }: Props) {
  const course = (selectedId ? findPath(nodes, selectedId)[0] : undefined) ?? undefined;
  const videos = listVideos(course ? [course] : nodes);
  const done = videos.filter((v) => v.completed).length;

  return (
    <nav aria-label="Curriculum" className="flex h-full flex-col">
      <div className="border-b border-slate-200 p-4">
        <p className="truncate font-bold">{course?.title ?? 'All Courses'}</p>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200">
          <div className="h-full bg-done transition-all" style={{ width: `${videos.length ? (100 * done) / videos.length : 0}%` }} />
        </div>
        <p className="mt-1 text-xs text-slate-500">
          {done} / {videos.length} lessons completed
        </p>
      </div>
      <ul className="flex-1 overflow-y-auto p-2">
        {nodes.map((n) => (
          <Item key={n.id} node={n} depth={0} {...{ selectedId, open, onToggle, onSelect }} />
        ))}
      </ul>
    </nav>
  );
}

function Item({ node, depth, ...rest }: Omit<Props, 'nodes'> & { node: CurriculumNode; depth: number }) {
  const { selectedId, open, onToggle, onSelect } = rest;
  const selected = node.id === selectedId;
  const expanded = isGroup(node) && open.has(node.id);
  const Kind = node.type === 'playlist' ? ListVideo : Folder;

  return (
    <li>
      <button
        onClick={() => (isGroup(node) ? onToggle(node.id) : onSelect(node.id))}
        aria-expanded={isGroup(node) ? expanded : undefined}
        aria-current={selected ? 'page' : undefined}
        style={{ paddingLeft: `${depth + 0.5}rem` }}
        className={`flex w-full items-center gap-2 rounded-lg py-2 pr-2 text-left text-sm ${selected ? 'bg-blue-50 font-semibold text-accent' : 'hover:bg-slate-100'}`}
      >
        {isGroup(node) ? (
          <>
            {expanded ? <ChevronDown size={16} className="shrink-0" /> : <ChevronRight size={16} className="shrink-0" />}
            <Kind size={16} className="shrink-0 text-slate-500" />
            <span className="font-semibold">{node.title}</span>
          </>
        ) : (
          <>
            {node.completed ? (
              <CheckCircle2 size={18} className="shrink-0 text-done" aria-label="Completed" />
            ) : node.position ? (
              <CirclePlay size={18} className="shrink-0 text-accent" aria-label="In progress" />
            ) : (
              <Circle size={18} className="shrink-0 text-slate-300" aria-label="Not started" />
            )}
            <span>{node.title}</span>
          </>
        )}
      </button>
      {expanded && (
        <ul>
          {node.children.map((c) => (
            <Item key={c.id} node={c} depth={depth + 1} {...rest} />
          ))}
        </ul>
      )}
    </li>
  );
}
