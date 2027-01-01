import { Cloud as CloudIcon, Copy, Download, KeyRound, LogOut, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { type CurriculumNode, listVideos } from '../types/curriculum';
import { type Cloud, forgetSync } from '../useCloud';
import { api, type Device } from '../utils/cloudApi';
import { openCheckout } from '../utils/razorpay';

const rupees = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

export default function AccountPanel({ cloud, nodes }: { cloud: Cloud; nodes: CurriculumNode[] }) {
  const [passkey, setPasskey] = useState('');
  const [entry, setEntry] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const { info, sync } = cloud;
  const [devices, setDevices] = useState<Device[]>([]);
  const accountId = info?.account?.id;
  useEffect(() => {
    setDevices([]);
    if (accountId) api.devices().then(setDevices, () => {});
  }, [accountId]);
  if (!info?.enabled) return null;
  const { account } = info;

  /** Runs one action at a time and shows what went wrong. */
  const act = (job: () => Promise<string | void>) => async () => {
    setBusy(true);
    setMessage('');
    try {
      setMessage((await job()) || '');
    } catch (e) {
      setMessage((e as Error).message);
    }
    setBusy(false);
  };

  const create = act(async () => {
    setPasskey((await api.createPasskey()).passkey);
  });

  const login = act(async () => {
    await api.login(entry);
    setEntry('');
    const next = await cloud.reload();
    if (next && !next.account) return 'This browser did not keep the login. Accounts need HTTPS and cookies.';
  });

  const logout = act(async () => {
    if (cloud.unsaved && !confirm('Some changes are not saved to the cloud yet. They stay on this device. Log out anyway?')) return;
    await api.logout();
    forgetSync();
    await cloud.reload();
  });

  const rotate = act(async () => {
    if (!confirm('Make a new passkey? The old one stops working and every other device is logged out.')) return;
    setPasskey((await api.rotate()).passkey);
    setDevices([]); // A new passkey signs every app device out.
  });

  const remove = act(async () => {
    const warning =
      'Delete this account and its cloud curriculum for good? This cannot be undone. Payment records are kept for legal tax purposes. The curriculum on this device stays.';
    if (!confirm(warning)) return;
    const { message: done } = await api.deleteAccount();
    forgetSync();
    await cloud.reload();
    return done;
  });

  const cancel = act(async () => {
    if (!confirm('Cancel the monthly subscription? You will not be charged again. Premium lasts until the end of the time already paid for.')) return;
    await api.cancelSubscription();
    await cloud.reload();
    return 'Subscription cancelled.';
  });

  const removeDevice = (d: Device) =>
    act(async () => {
      if (!confirm(`Sign out "${d.label}"? It keeps its lessons but stops syncing.`)) return;
      await api.removeDevice(d.id);
      setDevices(await api.devices());
    })();

  const subscribe = act(async () => {
    const result = await openCheckout(await api.createSubscription());
    if (!result) return 'Payment cancelled.';
    try {
      await api.verifyPayment(result);
    } catch {
      await cloud.reload();
      return 'The payment was sent but is not confirmed yet. Come back to this page in a few minutes; do not pay again.';
    }
    await cloud.reload();
    return 'Premium is active.';
  });

  const syncText = {
    idle: 'Connecting…',
    saved: 'Saved to cloud.',
    pending: `Not saved to cloud yet.${sync.message ? ` ${sync.message}. Trying again soon.` : ''}`,
    blocked: `Not saved to cloud: ${sync.message}`,
    conflict: '',
  }[sync.status];

  return (
    <section aria-label="Account" className="flex flex-col gap-3 rounded-xl bg-white p-3 shadow-sm">
      <h3 className="flex items-center gap-2 font-bold">
        <CloudIcon size={18} /> Account and cloud sync
      </h3>

      {!account && (
        <>
          {cloud.expired && <p className="text-sm text-amber-700">This device was logged out. Log in again to keep saving to the cloud.</p>}
          <p className="text-sm text-slate-600">
            Optional. Keeps the curriculum and progress the same on all your devices. You get a passkey instead of giving an email or a
            password.
          </p>
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void login();
            }}
          >
            <input
              aria-label="Passkey"
              type="password"
              autoComplete="current-password"
              placeholder="Your passkey"
              className="field min-w-48 flex-1"
              value={entry}
              onChange={(e) => setEntry(e.target.value)}
            />
            <button className="btn btn-primary" disabled={busy || !entry.trim()}>
              Log in
            </button>
            <button type="button" className="btn" disabled={busy} onClick={create}>
              <KeyRound size={14} /> Create a passkey
            </button>
          </form>
        </>
      )}

      {account && account.premium_status !== 'active' && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg bg-page p-3 text-sm">
          <p className="min-w-48 flex-1">
            {account.premium_status === 'revoked' ? 'Premium ended after a refund or dispute. ' : 'Premium is not active. '}
            Lessons are saved on this device only.
          </p>
          {info.payments && (
            <button className="btn btn-primary" disabled={busy} onClick={subscribe}>
              {info.pricePaise === null ? 'Subscribe monthly' : `Turn on cloud sync for ${rupees(info.pricePaise)} a month`}
            </button>
          )}
        </div>
      )}

      {account && account.role === 'customer' && (account.renews || (account.premium_status === 'active' && account.expiresAt)) && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <p className="min-w-48 flex-1">
            {!account.renews
              ? `Premium until ${day(account.expiresAt!)}. It will not renew.`
              : account.premium_status === 'active'
                ? `Monthly subscription${info.pricePaise === null ? '' : `, ${rupees(info.pricePaise)} a month`}. Paid up to ${day(account.expiresAt!)}, including any days allowed for a late payment.`
                : 'The monthly subscription is still open and may charge you.'}
          </p>
          {account.renews && (
            <button className="btn" disabled={busy} onClick={cancel}>
              Cancel subscription
            </button>
          )}
        </div>
      )}

      {account?.premium_status === 'active' && syncText && (
        <p role="status" className={`text-sm ${sync.status === 'saved' ? 'text-done' : 'text-amber-700'}`}>
          {syncText}
        </p>
      )}

      {sync.conflict?.nodes && (
        <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">
          <p className="font-semibold">This device and the cloud have different lessons. Which should be kept?</p>
          <ul className="mt-2 flex flex-col gap-2">
            <li>
              <button className="btn" onClick={() => cloud.resolve('merge')}>
                Merge
              </button>{' '}
              Keeps the lessons from both and the latest progress. If a name or note differs, this device's is kept.
            </li>
            <li>
              <button className="btn" onClick={() => cloud.resolve('device')}>
                Keep this device's copy
              </button>{' '}
              {summary(nodes)}. Replaces the cloud copy.
            </li>
            <li>
              <button className="btn" onClick={() => cloud.resolve('cloud')}>
                Use the cloud copy
              </button>{' '}
              {summary(sync.conflict.nodes)}. Replaces this device's copy.
            </li>
          </ul>
        </div>
      )}

      {devices.length > 0 && (
        <div className="text-sm">
          <h4 className="font-semibold">Signed-in app devices</h4>
          <ul className="mt-1 flex flex-col gap-1">
            {devices.map((d) => (
              <li key={d.id} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate">
                  {d.label} <span className="text-slate-500">· last used {day(d.lastUsedAt)}</span>
                </span>
                <button className="btn" aria-label={`Sign out ${d.label}`} disabled={busy} onClick={() => removeDevice(d)}>
                  Sign out
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {account && (
        <div className="flex flex-wrap gap-2">
          <button className="btn" disabled={busy} onClick={logout}>
            <LogOut size={14} /> Log out
          </button>
          {account.role === 'customer' && (
            <button className="btn" disabled={busy} onClick={rotate}>
              <KeyRound size={14} /> New passkey
            </button>
          )}
          <button className="btn text-red-600" disabled={busy} onClick={remove}>
            <Trash2 size={14} /> Delete account
          </button>
        </div>
      )}
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}

      {passkey && (
        <SavePasskey
          passkey={passkey}
          onDone={() => {
            setPasskey('');
            void cloud.reload();
          }}
        />
      )}
    </section>
  );
}

function summary(nodes: CurriculumNode[]): string {
  const videos = listVideos(nodes);
  return `${videos.length} lesson${videos.length === 1 ? '' : 's'}, ${videos.filter((v) => v.completed).length} completed`;
}

/** Shown once. The passkey cannot be read again, so there is no way out except Continue. */
function SavePasskey({ passkey, onDone }: { passkey: string; onDone(): void }) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState('');

  function download() {
    const text = `Learning Room passkey\n\n${passkey}\n\nKeep this safe. It cannot be recovered.\n`;
    const href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    Object.assign(document.createElement('a'), { href, download: 'learning-room-passkey.txt' }).click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="save-passkey" className="fixed inset-0 z-60 flex overflow-y-auto bg-page p-4">
      <div className="m-auto flex w-full max-w-xl flex-col gap-4 rounded-2xl bg-white p-6 shadow-sm">
        <h2 id="save-passkey" className="text-2xl font-bold">
          Save this passkey
        </h2>
        <p data-testid="passkey" className="rounded-lg bg-page p-4 text-center font-mono text-xl leading-relaxed font-bold select-all">
          {passkey.split('-').map((group, i) => (
            <span key={i}>
              {i > 0 && '-'}
              <wbr />
              {group}
            </span>
          ))}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <button
            className="btn"
            onClick={() => navigator.clipboard.writeText(passkey).then(() => setCopied('Copied'), () => setCopied('Could not copy. Select the text instead.'))}
          >
            <Copy size={14} /> Copy
          </button>
          <button className="btn" onClick={download}>
            <Download size={14} /> Download .txt
          </button>
          <span role="status" className="text-sm text-slate-600">
            {copied}
          </span>
        </div>
        <p className="text-sm text-amber-800">
          This is the only way into your account. If you lose it, you lose access to the saved curriculum. Nobody can recover it for you. A
          monthly subscription would then have to be cancelled through Razorpay, or your UPI app or bank.
        </p>
        <label className="flex gap-2 text-sm font-semibold">
          <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} /> I have saved my passkey
        </label>
        <button className="btn btn-primary" disabled={!saved} onClick={onDone}>
          Continue
        </button>
      </div>
    </div>
  );
}
