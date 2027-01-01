import { Download, RotateCcw, Upload } from 'lucide-react';
import { useState } from 'react';
import { type AppData, parseAppData, resetProgress } from '../types/curriculum';

interface Props {
  data: AppData;
  setData(change: (d: AppData) => AppData): void;
}

export default function SettingsPanel({ data, setData }: Props) {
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
