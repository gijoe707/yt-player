import { useCallback, useEffect, useRef, useState } from 'react';
import { starterData } from './starter';
import type { CurriculumNode } from './types/curriculum';
import { api, type CloudInfo } from './utils/cloudApi';
import { canonical, type Choice, CloudSync, type SyncMeta, type SyncState } from './utils/sync';

const META = 'learning-room-sync';

function readMeta(): SyncMeta | null {
  try {
    return JSON.parse(localStorage.getItem(META) ?? 'null');
  } catch {
    return null;
  }
}

const linked = () => localStorage.getItem(META) !== null;

/** Forget this device's link to the cloud copy, on logging out or deleting the account. */
export const forgetSync = () => localStorage.removeItem(META);

const withLock = <T,>(job: () => Promise<T>): Promise<T> =>
  // navigator.locks exists only on HTTPS and localhost, as do accounts.
  navigator.locks ? (navigator.locks.request('learning-room-sync', job) as Promise<T>) : job();

export interface Cloud {
  /** Null until the server answers; stays null when there is no server. */
  info: CloudInfo | null;
  sync: SyncState;
  unsaved: boolean;
  /** Logged out by the server (expired, or a new passkey was made elsewhere), not by the parent. */
  expired: boolean;
  /** Re-reads the account, after logging in, paying and so on. */
  reload(): Promise<CloudInfo | null>;
  resolve(choice: Choice): void;
}

export function useCloud(nodes: CurriculumNode[], setNodes: (n: CurriculumNode[]) => void): Cloud {
  const [info, setInfo] = useState<CloudInfo | null>(null);
  const [sync, setSync] = useState<SyncState>({ status: 'idle' });
  const engine = useRef<CloudSync>(null);
  const latest = useRef(nodes);

  const reload = useCallback(async () => {
    const next = await api.info().catch(() => null);
    if (next) setInfo(next);
    return next;
  }, []);

  useEffect(() => void reload(), [reload]);

  // A device that has synced before keeps trying to reach the server; the free mode asks only once.
  const waiting = !info && linked();
  const expired = !!info?.enabled && !info.account && linked();
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(reload, 30_000);
    window.addEventListener('online', reload);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', reload);
    };
  }, [waiting, reload]);

  const premiumId = info?.account?.premium_status === 'active' ? info.account.id : null;
  const accountId = info?.account?.id;

  useEffect(() => {
    if (!premiumId) return;
    const s = new CloudSync({
      accountId: premiumId,
      blank: canonical(starterData().nodes),
      api,
      getNodes: () => latest.current,
      setNodes: (n) => {
        latest.current = n;
        setNodes(n);
      },
      readMeta,
      writeMeta: (m) => localStorage.setItem(META, JSON.stringify(m)),
      onState: setSync,
      onDenied: () => void reload(),
      lock: withLock,
    });
    engine.current = s;
    void s.start();
    const online = () => void s.refresh();
    window.addEventListener('online', online);
    return () => {
      window.removeEventListener('online', online);
      s.stop();
      engine.current = null;
      setSync({ status: 'idle' });
    };
  }, [premiumId, setNodes, reload]);

  useEffect(() => {
    latest.current = nodes;
    engine.current?.changed();
  }, [nodes]);

  useEffect(() => {
    if (!accountId) return;
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') void engine.current?.flush();
      else if (engine.current) void engine.current.refresh();
      else void reload(); // A payment may have been confirmed meanwhile.
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [accountId, reload]);

  return {
    info,
    sync,
    expired,
    unsaved: waiting || expired || ['pending', 'blocked', 'conflict'].includes(sync.status),
    reload,
    resolve: (choice) => void engine.current?.resolve(choice),
  };
}
