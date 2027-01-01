import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type CurriculumNode, listVideos, mergeNodes, type VideoNode } from './types/curriculum';
import { ApiError, type CloudCopy } from './utils/cloudApi';
import { canonical, CloudSync, type SyncMeta, type SyncState } from './utils/sync';

const video = (id: string, extra: Partial<VideoNode> = {}): VideoNode => ({ type: 'video', id, title: id, youtubeId: 'dQw4w9WgXcQ', completed: false, ...extra });
const folder = (id: string, ...children: CurriculumNode[]): CurriculumNode => ({ type: 'folder', id, title: id, children });
const starter = [video('starter')];
const ids = (nodes: CurriculumNode[]) => listVideos(nodes).map((v) => v.id);

describe('mergeNodes', () => {
  it('adds by id in the right folder, once', () => {
    const local = [folder('a', video('1')), folder('moved-here', video('2'))];
    const cloud = [folder('a', video('1'), video('2'), video('3')), folder('b', video('4'), folder('c', video('5')))];
    const merged = mergeNodes(local, cloud);
    expect(ids(merged).sort()).toEqual(['1', '2', '3', '4', '5']);
    expect(ids([merged[0]])).toEqual(['1', '3']);
  });
  it('keeps the newer completed flag', () => {
    const done = (completed: boolean, completedAt?: number) => [video('1', { completed, completedAt })];
    const flag = (a: CurriculumNode[], b: CurriculumNode[]) => listVideos(mergeNodes(a, b))[0].completed;
    expect(flag(done(true, 1), done(false, 2))).toBe(false);
    expect(flag(done(true, 3), done(false, 2))).toBe(true);
    expect(flag(done(false, 1), done(true, 2))).toBe(true);
    expect(flag(done(false), done(true))).toBe(true);
  });
});

class Cloud {
  version = 0;
  nodes: string | null = null;
  fail: ApiError | null = null;
  loseReply = false;
  saves = 0;
  copy = (): CloudCopy => ({ version: this.version, nodes: this.nodes && JSON.parse(this.nodes) });
  load = async () => {
    if (this.fail) throw this.fail;
    return this.copy();
  };
  save = async (nodes: string, baseVersion: number) => {
    this.saves++;
    if (this.fail) throw this.fail;
    if (baseVersion !== this.version) return { conflict: this.copy() };
    this.nodes = nodes;
    this.version++;
    if (this.loseReply) {
      this.loseReply = false;
      throw new ApiError(0, 'lost');
    }
    return { version: this.version };
  };
}

function device(cloud: Cloud, nodes: CurriculumNode[], accountId = 'me') {
  const d = {
    nodes,
    meta: null as SyncMeta | null,
    state: { status: 'idle' } as SyncState,
    denied: 0,
    sync: null as unknown as CloudSync,
    edit(next: CurriculumNode[]) {
      d.nodes = next;
      d.sync.changed();
    },
    /** As after reloading the page. */
    async restart() {
      d.sync?.stop();
      let queue: Promise<unknown> = Promise.resolve();
      d.sync = new CloudSync({
        accountId,
        blank: canonical(starter),
        api: cloud,
        getNodes: () => d.nodes,
        setNodes: (n) => {
          d.nodes = n;
          d.sync.changed();
        },
        readMeta: () => d.meta,
        writeMeta: (m) => (d.meta = m),
        onState: (s) => (d.state = s),
        onDenied: () => d.denied++,
        lock: (job) => {
          const run = queue.then(job);
          queue = run.catch(() => {});
          return run;
        },
      });
      await d.sync.start();
    },
  };
  return d;
}

describe('CloudSync', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const settle = () => vi.advanceTimersByTimeAsync(3000);

  it('uploads to an empty cloud and downloads to a new device', async () => {
    const cloud = new Cloud();
    const a = device(cloud, [video('1')]);
    await a.restart();
    expect(a.state.status).toBe('saved');
    const b = device(cloud, starter);
    await b.restart();
    expect(ids(b.nodes)).toEqual(['1']);
    expect(cloud.version).toBe(1);
  });

  it('asks when both have data, and changes nothing until answered', async () => {
    const cloud = new Cloud();
    await device(cloud, [video('1')]).restart();
    const b = device(cloud, [video('2')]);
    await b.restart();
    expect(b.state.status).toBe('conflict');
    b.edit([video('2'), video('3')]);
    await settle();
    expect([cloud.version, ids(b.nodes)]).toEqual([1, ['2', '3']]);
    await b.sync.resolve('merge');
    expect(ids(b.nodes)).toEqual(['2', '3', '1']);
    expect([b.state.status, cloud.nodes]).toEqual(['saved', canonical(b.nodes)]);
  });

  it.each(['device', 'cloud'] as const)('keeps the chosen copy: %s', async (choice) => {
    const cloud = new Cloud();
    await device(cloud, [video('1')]).restart();
    const b = device(cloud, [video('2')]);
    await b.restart();
    await b.sync.resolve(choice);
    const expected = choice === 'device' ? ['2'] : ['1'];
    expect([ids(b.nodes), ids(cloud.copy().nodes!)]).toEqual([expected, expected]);
    expect(b.state.status).toBe('saved');
  });

  it('saves once, 3 seconds after the last change', async () => {
    const cloud = new Cloud();
    const a = device(cloud, [video('1')]);
    await a.restart();
    a.edit([video('1'), video('2')]);
    await vi.advanceTimersByTimeAsync(2000);
    a.edit([video('1'), video('2'), video('3')]);
    await vi.advanceTimersByTimeAsync(2000);
    expect([cloud.version, a.state.status]).toEqual([1, 'pending']);
    await vi.advanceTimersByTimeAsync(1000);
    expect([cloud.version, a.state.status]).toEqual([2, 'saved']);
  });

  it('two devices editing at once: the second is asked, nothing is lost', async () => {
    const cloud = new Cloud();
    const a = device(cloud, [video('1')]);
    await a.restart();
    const b = device(cloud, starter);
    await b.restart();
    a.edit([video('1'), video('a')]);
    b.edit([video('1'), video('b')]);
    await a.sync.flush();
    await b.sync.flush();
    expect(b.state.status).toBe('conflict');
    expect([ids(b.nodes), ids(cloud.copy().nodes!)]).toEqual([['1', 'b'], ['1', 'a']]);
  });

  it('a device without changes just takes the newer copy', async () => {
    const cloud = new Cloud();
    const a = device(cloud, [video('1')]);
    await a.restart();
    const b = device(cloud, starter);
    await b.restart();
    a.edit([]);
    await settle();
    await b.sync.refresh();
    expect([b.state.status, b.nodes]).toEqual(['saved', []]);
  });

  it('keeps changes made offline, across a reload, and retries', async () => {
    const cloud = new Cloud();
    const a = device(cloud, [video('1')]);
    await a.restart();
    cloud.fail = new ApiError(0, 'offline');
    a.edit([video('1'), video('2')]);
    await settle();
    expect(a.state.status).toBe('pending');
    await a.restart();
    expect(a.state.status).toBe('pending');
    cloud.fail = null;
    await vi.advanceTimersByTimeAsync(5000);
    expect([a.state.status, ids(cloud.copy().nodes!)]).toEqual(['saved', ['1', '2']]);
  });

  it('a save whose answer got lost is not a conflict', async () => {
    const cloud = new Cloud();
    const a = device(cloud, [video('1')]);
    await a.restart();
    cloud.loseReply = true;
    a.edit([video('1'), video('2')]);
    await settle();
    a.edit([video('1'), video('2'), video('3')]);
    await vi.advanceTimersByTimeAsync(5000);
    expect([a.state.status, ids(cloud.copy().nodes!)]).toEqual(['saved', ['1', '2', '3']]);
  });

  it('does not resend a refused copy, but saves the corrected one', async () => {
    const cloud = new Cloud();
    const a = device(cloud, [video('1')]);
    await a.restart();
    cloud.fail = new ApiError(422, 'own file');
    a.edit([video('1'), video('2')]);
    await settle();
    expect(a.state).toMatchObject({ status: 'blocked', message: 'own file' });
    const before = cloud.saves;
    await vi.advanceTimersByTimeAsync(600_000);
    expect(cloud.saves).toBe(before);
    cloud.fail = null;
    a.edit([video('1'), video('3')]);
    await settle();
    expect(a.state.status).toBe('saved');
  });

  it('another account on this device starts from the first-sync rules', async () => {
    const a = device(new Cloud(), [video('1')]);
    await a.restart();
    const other = new Cloud();
    other.nodes = canonical([video('x')]);
    other.version = 1;
    const b = device(other, a.nodes, 'someone-else');
    b.meta = a.meta;
    await b.restart();
    expect(b.state.status).toBe('conflict');
  });

  it('stops when premium ends', async () => {
    const cloud = new Cloud();
    const a = device(cloud, [video('1')]);
    await a.restart();
    cloud.fail = new ApiError(402, 'no');
    a.edit([]);
    await settle();
    expect(a.denied).toBe(1);
  });
});
