import { ArrowLeft, Check, Loader2, Plus, Search } from 'lucide-react';
import { useRef, useState } from 'react';
import { type Page, type Result, type ResultKind, listYouTube, searchYouTube } from '../utils/youtube';

const TYPES: { id: ResultKind; label: string }[] = [
  { id: 'video', label: 'Videos' },
  { id: 'playlist', label: 'Playlists' },
  { id: 'channel', label: 'Channels' },
];

interface Props {
  /** False when no course or playlist is chosen yet. */
  canAdd: boolean;
  /** YouTube IDs already in the chosen place. */
  added: Set<string>;
  onAdd(result: Result): Promise<void>;
}

const empty: Page = { items: [], next: null };

/** A list of results that can grow, from a search or from one playlist or channel. */
function useResults() {
  const [page, setPage] = useState<Page>(empty);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Only the answer to the latest request counts.
  const latest = useRef(0);

  async function load(get: () => Promise<Page>, append = false) {
    const mine = ++latest.current;
    setBusy(true);
    setError('');
    if (!append) setPage(empty);
    try {
      const next = await get();
      if (mine !== latest.current) return;
      setPage((old) => {
        const seen = new Set(append ? old.items.map((i) => i.id) : []);
        const fresh = next.items.filter((i) => !seen.has(i.id));
        return { items: append ? [...old.items, ...fresh] : next.items, next: fresh.length ? next.next : null };
      });
    } catch (e) {
      if (mine !== latest.current) return;
      setError((e as Error).message);
    }
    setBusy(false);
  }

  return { ...page, busy, error, load };
}

export default function SearchPanel({ canAdd, added, onAdd }: Props) {
  const [query, setQuery] = useState('');
  const [type, setType] = useState<ResultKind>('video');
  const [searched, setSearched] = useState('');
  /** The playlist or channel being looked into, if any. */
  const [inside, setInside] = useState<Result | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const found = useResults();
  const within = useResults();
  const shown = inside ? within : found;

  function run(text: string, kind: ResultKind) {
    setInside(null);
    setSearched(text);
    if (text) void found.load(() => searchYouTube(text, kind));
  }

  function more() {
    const page = shown.next;
    void shown.load(() => (inside ? listYouTube(inside.id, page) : searchYouTube(searched, type, page)), true);
  }

  async function add(result: Result) {
    setAdding(result.id);
    await onAdd(result);
    setAdding(null);
  }

  return (
    <div className="flex flex-col gap-2">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          run(query.trim(), type);
        }}
      >
        <input type="search" aria-label="Search YouTube" placeholder="Search YouTube" className="field min-w-0 flex-1" maxLength={200} value={query} onChange={(e) => setQuery(e.target.value)} />
        <button className="btn btn-primary" disabled={!query.trim()}>
          <Search size={14} /> Search
        </button>
      </form>
      <div className="flex gap-1" role="group" aria-label="Kind of result">
        {TYPES.map((t) => (
          <button
            key={t.id}
            className={`btn py-1 ${type === t.id ? 'border-accent text-accent' : ''}`}
            aria-pressed={type === t.id}
            onClick={() => {
              setType(t.id);
              run(query.trim(), t.id);
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      {inside && (
        <div className="flex items-center gap-2 rounded-lg bg-page p-2">
          <button className="icon-btn" aria-label="Back to results" onClick={() => setInside(null)}>
            <ArrowLeft size={16} />
          </button>
          <span className="min-w-0 flex-1 truncate text-sm font-semibold">{inside.title}</span>
          <button className="btn" disabled={!canAdd || adding !== null} onClick={() => add(inside)}>
            <Plus size={14} /> Add all
          </button>
        </div>
      )}

      <ul className="flex flex-col divide-y divide-slate-100">
        {shown.items.map((r) => {
          const has = r.kind === 'video' && added.has(r.id);
          return (
            <li key={r.id} className="flex items-center gap-2 py-2">
              <img
                src={r.thumbnail}
                alt=""
                loading="lazy"
                referrerPolicy="no-referrer"
                className={r.kind === 'channel' ? 'mx-4 size-14 shrink-0 rounded-full object-cover' : 'aspect-video w-24 shrink-0 rounded-md bg-slate-200 object-cover sm:w-28'}
              />
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 text-sm font-semibold">{r.title}</p>
                <p className="truncate text-xs text-slate-500">{[r.author, r.detail].filter(Boolean).join(' · ')}</p>
                {r.kind !== 'video' && (
                  <button
                    className="text-xs font-semibold text-accent underline"
                    onClick={() => {
                      setInside(r);
                      void within.load(() => listYouTube(r.id));
                    }}
                  >
                    See videos
                  </button>
                )}
              </div>
              <button
                className={`btn shrink-0 px-2 ${has ? 'border-done text-done' : ''}`}
                disabled={!canAdd || has || adding !== null}
                aria-label={has ? `${r.title} is already added` : `Add ${r.title}`}
                onClick={() => add(r)}
              >
                {adding === r.id ? <Loader2 size={16} className="animate-spin" /> : has ? <Check size={16} /> : <Plus size={16} />}
              </button>
            </li>
          );
        })}
      </ul>

      {shown.busy && (
        <p role="status" className="flex items-center gap-2 text-sm text-slate-500">
          <Loader2 size={16} className="animate-spin" /> Looking…
        </p>
      )}
      {shown.error && (
        <p role="alert" className="text-sm text-red-600">
          {shown.error}
        </p>
      )}
      {!shown.busy && !shown.error && !shown.items.length && (inside || searched) && <p className="text-sm text-slate-500">Nothing found.</p>}
      {!shown.busy && shown.next && shown.items.length > 0 && (
        <button className="btn self-center" onClick={more}>
          More
        </button>
      )}
    </div>
  );
}
