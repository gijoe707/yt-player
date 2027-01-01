import { type CurriculumNode, mergeNodes, parseAppData } from '../types/curriculum';
import { ApiError, type CloudCopy } from './cloudApi';

/** One text for equal curricula, whatever the order of their fields. */
export const canonical = (nodes: CurriculumNode[]): string => JSON.stringify(parseAppData({ version: 1, nodes }).nodes);

/** What this device knows about the cloud copy. Kept in localStorage. */
export interface SyncMeta {
  accountId: string;
  version: number;
  /** The curriculum as of `version`. */
  synced: string;
  /** Sent, but with no answer yet: the server may or may not have it. */
  sent?: string;
}

export interface SyncState {
  status: 'idle' | 'saved' | 'pending' | 'blocked' | 'conflict';
  /** Why it is not saved. */
  message?: string;
  conflict?: CloudCopy;
}

export type Choice = 'device' | 'cloud' | 'merge';
type Decision = 'same' | 'upload' | 'download' | 'conflict';

/** What to do with this device's copy and the cloud's. Never picks a winner when both have changes. */
export function decide(local: string, meta: SyncMeta | null, cloud: CloudCopy, blank: string): Decision {
  const remote = cloud.nodes && canonical(cloud.nodes);
  if (remote === local) return 'same';
  if (meta) {
    if (remote === null) return 'upload';
    const cloudChanged = cloud.version !== meta.version && remote !== meta.sent;
    const localChanged = local !== (remote === meta.sent ? meta.sent : meta.synced);
    return !cloudChanged ? (localChanged ? 'upload' : 'same') : localChanged ? 'conflict' : 'download';
  }
  const localEmpty = local === '[]' || local === blank;
  if (remote === null || remote === '[]') return localEmpty ? 'same' : 'upload';
  return localEmpty ? 'download' : 'conflict';
}

interface Options {
  accountId: string;
  /** The untouched starter curriculum, which counts as "no data". */
  blank: string;
  api: {
    load(): Promise<CloudCopy>;
    save(nodes: string, baseVersion: number): Promise<{ version: number } | { conflict: CloudCopy }>;
  };
  getNodes(): CurriculumNode[];
  setNodes(nodes: CurriculumNode[]): void;
  readMeta(): SyncMeta | null;
  writeMeta(meta: SyncMeta): void;
  onState(state: SyncState): void;
  /** The session or premium is gone. */
  onDenied(): void;
  /** Runs one job at a time across tabs. */
  lock<T>(job: () => Promise<T>): Promise<T>;
  saveDelay?: number;
}

const MAX_RETRY = 5 * 60_000;

export class CloudSync {
  private o: Options;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private failures = 0;
  private stopped = false;
  private state: SyncState = { status: 'idle' };
  /** A copy the server refused; sending it again cannot help. */
  private refused: string | null = null;

  constructor(options: Options) {
    this.o = options;
  }

  start() {
    return this.sync();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  private local = () => canonical(this.o.getNodes());

  private meta() {
    const m = this.o.readMeta();
    return m?.accountId === this.o.accountId ? m : null;
  }

  private remember(version: number, synced: string, sent?: string) {
    this.o.writeMeta({ accountId: this.o.accountId, version, synced, sent });
  }

  private set(state: SyncState) {
    this.state = state;
    if (state.status !== 'pending') this.failures = 0;
    if (!this.stopped) this.o.onState(state);
  }

  private later(ms: number, job: () => void) {
    clearTimeout(this.timer);
    if (!this.stopped) this.timer = setTimeout(job, ms);
  }

  /** Call after every change of the curriculum. */
  changed() {
    if (this.stopped || this.state.status === 'conflict' || this.state.status === 'idle') return;
    const local = this.local();
    if (local === this.refused || local === this.meta()?.synced) return;
    this.set({ status: 'pending' });
    // While the server is failing, edits must not cut the back-off short.
    if (!this.failures) this.later(this.o.saveDelay ?? 3000, () => void this.push());
  }

  /** Save now if anything is waiting, e.g. when the tab is hidden. */
  flush() {
    if (this.state.status === 'pending') return this.push();
  }

  /** Looks for changes made on other devices. */
  refresh() {
    if (this.state.status === 'saved' || this.state.status === 'pending' || this.state.status === 'idle') return this.sync();
  }

  private sync() {
    return this.run(async () => this.reconcile(await this.o.api.load()));
  }

  private push() {
    return this.run(async () => {
      const meta = this.meta();
      if (!meta) return this.reconcile(await this.o.api.load());
      if (this.local() === meta.synced) return this.saved();
      await this.upload(meta.version);
    });
  }

  private saved() {
    this.set({ status: 'saved' });
  }

  private async upload(baseVersion: number) {
    const sending = this.local();
    const meta = this.meta();
    // An empty `synced` never equals a real copy, so an unanswered first upload still counts as unsaved.
    this.remember(meta?.version ?? baseVersion, meta?.synced ?? '', sending);
    this.set({ status: 'pending' });
    let result;
    try {
      result = await this.o.api.save(sending, baseVersion);
    } catch (e) {
      if (e instanceof ApiError && [400, 413, 422].includes(e.status)) this.refused = sending;
      throw e;
    }
    if (this.stopped) return;
    if ('conflict' in result) return this.reconcile(result.conflict);
    this.refused = null;
    this.remember(result.version, sending);
    this.saved();
    this.changed();
  }

  private async reconcile(cloud: CloudCopy): Promise<void> {
    if (this.stopped) return;
    const local = this.local();
    const meta = this.meta();
    const remote = cloud.nodes && canonical(cloud.nodes);
    switch (decide(local, meta, cloud, this.o.blank)) {
      case 'same':
        this.remember(cloud.version, local);
        return this.saved();
      case 'download':
        this.remember(cloud.version, remote!);
        this.o.setNodes(cloud.nodes!);
        return this.saved();
      case 'upload':
        this.remember(cloud.version, remote ?? '');
        return this.upload(cloud.version);
      case 'conflict':
        return this.set({ status: 'conflict', conflict: cloud, message: 'This device and the cloud have different changes' });
    }
  }

  /** The parent's answer to a conflict. */
  resolve(choice: Choice) {
    const cloud = this.state.conflict;
    if (!cloud?.nodes) return;
    const remote = cloud.nodes;
    return this.run(async () => {
      this.remember(cloud.version, canonical(remote));
      if (choice === 'cloud') {
        this.o.setNodes(remote);
        return this.saved();
      }
      if (choice === 'merge') this.o.setNodes(mergeNodes(this.o.getNodes(), remote));
      if (this.local() === canonical(remote)) return this.saved();
      await this.upload(cloud.version);
    });
  }

  private async run(job: () => Promise<void>) {
    if (this.stopped) return;
    clearTimeout(this.timer);
    try {
      await this.o.lock(async () => {
        if (!this.stopped) await job();
      });
    } catch (e) {
      if (!this.stopped) this.failed(e);
    }
  }

  private failed(e: unknown) {
    const status = e instanceof ApiError ? e.status : -1;
    const message = e instanceof Error ? e.message : 'Could not save';
    if (status === 401 || status === 402) {
      this.stop();
      return this.o.onDenied();
    }
    if (status === 400 || status === 413 || status === 422) return this.set({ status: 'blocked', message });
    this.set({ status: 'pending', message });
    this.later(Math.min(MAX_RETRY, 5000 * 2 ** this.failures), () => void this.sync());
    this.failures += 1;
  }
}
