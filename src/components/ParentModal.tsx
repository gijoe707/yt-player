import { X } from 'lucide-react';
import { useState } from 'react';
import { addNodes, type AppData, type CurriculumNode, findPath, type GroupNode, isGroup, newId } from '../types/curriculum';
import type { Cloud } from '../useCloud';
import AccountPanel from './AccountPanel';
import AddPanel from './AddPanel';
import CurriculumTree from './CurriculumTree';
import SettingsPanel from './SettingsPanel';

interface Props {
  data: AppData;
  setData(change: (d: AppData) => AppData): void;
  cloud: Cloud;
  onClose(): void;
}

type Tab = 'lessons' | 'settings';

export default function ParentModal({ data, setData, cloud, onClose }: Props) {
  const [unlocked, setUnlocked] = useState(false);
  const [tab, setTab] = useState<Tab>('lessons');
  const tabs: { id: Tab; label: string }[] = [
    { id: 'lessons', label: 'Lessons' },
    { id: 'settings', label: 'Settings & account' },
  ];

  return (
    <div role="dialog" aria-modal="true" aria-label="Parent Mode" className="fixed inset-0 z-50 flex justify-center bg-slate-900/60 p-2 sm:p-6">
      <div className={`flex w-full flex-col rounded-2xl bg-page p-3 shadow-2xl sm:p-4 ${unlocked ? 'h-full max-w-6xl' : 'max-w-md self-start'}`}>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h2 className="text-xl font-bold">Parent Mode</h2>
          {unlocked && (
            <div role="tablist" aria-label="Parent Mode sections" className="flex gap-1 max-sm:order-last max-sm:w-full sm:ml-4">
              {tabs.map((t) => (
                <button key={t.id} role="tab" aria-selected={tab === t.id} className={`tab ${tab === t.id ? 'tab-on' : ''}`} onClick={() => setTab(t.id)}>
                  {t.label}
                  {t.id === 'settings' && cloud.sync.conflict && <span className="ml-1 text-amber-700">(needs attention)</span>}
                </button>
              ))}
            </div>
          )}
          <button className="icon-btn ml-auto" onClick={onClose} aria-label="Close Parent Mode">
            <X />
          </button>
        </div>
        {!unlocked ? (
          <PinGate pin={data.settings.pin} onUnlock={() => setUnlocked(true)} />
        ) : (
          <>
            {/* Hidden rather than removed, so a search is still there after a visit to Settings. */}
            <div className={`min-h-0 flex-1 flex-col ${tab === 'lessons' ? 'flex' : 'hidden'}`}>
              <Lessons data={data} setData={setData} ownFiles={cloud.info?.ownFiles ?? true} />
            </div>
            {tab === 'settings' && (
              <div className="mx-auto flex min-h-0 w-full max-w-2xl flex-1 flex-col gap-4 overflow-y-auto">
                <AccountPanel cloud={cloud} nodes={data.nodes} />
                <SettingsPanel data={data} setData={setData} />
              </div>
            )}
          </>
        )}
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

/** The curriculum beside the tools that fill it. Narrow screens show one of the two. */
function Lessons({ data, setData, ownFiles }: Pick<Props, 'data' | 'setData'> & { ownFiles: boolean }) {
  const [targetId, setTargetId] = useState<string | null>(() => data.nodes.find(isGroup)?.id ?? null);
  const [view, setView] = useState<'tree' | 'add'>('tree');
  const setNodes = (change: (n: CurriculumNode[]) => CurriculumNode[]) => setData((d) => ({ ...d, nodes: change(d.nodes) }));

  const last = targetId ? findPath(data.nodes, targetId).at(-1) : undefined;
  const target: GroupNode | null = last && isGroup(last) ? last : null;

  function addTo(id: string) {
    setTargetId(id);
    setView('add');
  }

  function newGroup(type: GroupNode['type'], parentId: string | null) {
    const node: GroupNode = { type, id: newId(), title: type === 'folder' ? 'New course' : 'New playlist', children: [] };
    setNodes((n) => addNodes(n, parentId, [node]));
    setTargetId(node.id);
  }

  const pane = 'min-h-0 overflow-y-auto rounded-xl bg-white p-3 shadow-sm max-md:flex-1';
  return (
    <>
      <div className="mb-2 flex gap-2 md:hidden">
        <button className={`btn flex-1 ${view === 'tree' ? 'border-accent text-accent' : ''}`} aria-pressed={view === 'tree'} onClick={() => setView('tree')}>
          Curriculum
        </button>
        <button className={`btn flex-1 ${view === 'add' ? 'border-accent text-accent' : ''}`} aria-pressed={view === 'add'} onClick={() => setView('add')}>
          Add videos
        </button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col md:grid md:grid-cols-[2fr_3fr] md:grid-rows-1 md:gap-3">
        <section aria-label="Curriculum" className={`${pane} ${view === 'tree' ? '' : 'max-md:hidden'}`}>
          <CurriculumTree nodes={data.nodes} setNodes={setNodes} targetId={targetId} onAddTo={addTo} onNewGroup={newGroup} />
        </section>
        <section aria-label="Add videos" className={`${pane} ${view === 'add' ? '' : 'max-md:hidden'}`}>
          <AddPanel nodes={data.nodes} setNodes={setNodes} target={target} onTarget={setTargetId} ownFiles={ownFiles} />
        </section>
      </div>
    </>
  );
}
