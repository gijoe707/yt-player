export interface VideoNode {
  type: 'video';
  id: string;
  title: string;
  /** Exactly one of youtubeId / src is set. */
  youtubeId?: string;
  src?: string;
  description?: string;
  duration?: number;
  /** Seconds into the video where the lesson starts and stops. */
  trimStart?: number;
  trimEnd?: number;
  completed: boolean;
  /** When `completed` last changed (ms), so a merge can keep the newer one. */
  completedAt?: number;
  /** Last watched position, for resume and the "in progress" marker. */
  position?: number;
}

export interface GroupNode {
  type: 'folder' | 'playlist';
  id: string;
  title: string;
  children: CurriculumNode[];
}

export type CurriculumNode = GroupNode | VideoNode;

export interface Settings {
  pin: string;
  /** Use youtube.com instead of youtube-nocookie.com so a signed-in Premium account applies. */
  signedInYouTube: boolean;
  hideWhenPaused: boolean;
}

export interface AppData {
  version: 1;
  nodes: CurriculumNode[];
  settings: Settings;
}

export const defaultSettings: Settings = { pin: '1234', signedInYouTube: false, hideWhenPaused: false };

export const newId = (): string =>
  // crypto.randomUUID only exists on HTTPS or localhost; a VPS may be plain HTTP.
  Date.now().toString(36) + Math.random().toString(36).slice(2, 9);

export const isGroup = (n: CurriculumNode): n is GroupNode => n.type !== 'video';

/** Nodes from the top level down to the node with this id, or [] if absent. */
export function findPath(nodes: CurriculumNode[], id: string): CurriculumNode[] {
  for (const n of nodes) {
    if (n.id === id) return [n];
    if (isGroup(n)) {
      const rest = findPath(n.children, id);
      if (rest.length) return [n, ...rest];
    }
  }
  return [];
}

export function listVideos(nodes: CurriculumNode[]): VideoNode[] {
  return nodes.flatMap((n) => (isGroup(n) ? listVideos(n.children) : [n]));
}

/** Replaces the node with this id; returning null removes it. */
export function updateNode(
  nodes: CurriculumNode[],
  id: string,
  change: (n: CurriculumNode) => CurriculumNode | null,
): CurriculumNode[] {
  return nodes.flatMap((n) => {
    if (n.id === id) {
      const next = change(n);
      return next ? [next] : [];
    }
    return [isGroup(n) ? { ...n, children: updateNode(n.children, id, change) } : n];
  });
}

/** parentId null adds at the top level. */
export function addNodes(
  nodes: CurriculumNode[],
  parentId: string | null,
  added: CurriculumNode[],
): CurriculumNode[] {
  if (parentId === null) return [...nodes, ...added];
  return updateNode(nodes, parentId, (n) => (isGroup(n) ? { ...n, children: [...n.children, ...added] } : n));
}

export function moveNode(nodes: CurriculumNode[], id: string, step: -1 | 1): CurriculumNode[] {
  const i = nodes.findIndex((n) => n.id === id);
  if (i >= 0) {
    const j = i + step;
    if (j < 0 || j >= nodes.length) return nodes;
    const copy = [...nodes];
    [copy[i], copy[j]] = [copy[j], copy[i]];
    return copy;
  }
  return nodes.map((n) => (isGroup(n) ? { ...n, children: moveNode(n.children, id, step) } : n));
}

/** Previous and next video within the same list as this one. */
export function neighbours(nodes: CurriculumNode[], id: string): { prev?: VideoNode; next?: VideoNode } {
  const path = findPath(nodes, id);
  const parent = path.at(-2);
  const siblings = (parent && isGroup(parent) ? parent.children : nodes).filter(
    (n): n is VideoNode => n.type === 'video',
  );
  const i = siblings.findIndex((n) => n.id === id);
  return i < 0 ? {} : { prev: siblings[i - 1], next: siblings[i + 1] };
}

/** Fields for marking a lesson done or not done. */
export const setCompleted = (v: VideoNode, completed: boolean): Partial<VideoNode> => ({
  completed,
  completedAt: v.completed === completed ? v.completedAt : Date.now(),
  position: undefined,
});

export function resetProgress(nodes: CurriculumNode[]): CurriculumNode[] {
  return nodes.map((n) =>
    isGroup(n) ? { ...n, children: resetProgress(n.children) } : { ...n, ...setCompleted(n, false) },
  );
}

/**
 * Keeps everything in `local` and adds what only `cloud` has, matched by id.
 * For a video in both, the more recent `completed` wins; with equal or no dates, "completed" wins.
 */
export function mergeNodes(local: CurriculumNode[], cloud: CurriculumNode[]): CurriculumNode[] {
  const index = (nodes: CurriculumNode[], map = new Map<string, CurriculumNode>()) => {
    for (const n of nodes) {
      map.set(n.id, n);
      if (isGroup(n)) index(n.children, map);
    }
    return map;
  };
  const inLocal = index(local);
  const inCloud = index(cloud);

  const onlyCloud = (nodes: CurriculumNode[]): CurriculumNode[] =>
    nodes
      .filter((n) => !inLocal.has(n.id))
      .map((n) => (isGroup(n) ? { ...n, children: onlyCloud(n.children) } : n));

  const merge = (nodes: CurriculumNode[]): CurriculumNode[] =>
    nodes.map((n) => {
      const other = inCloud.get(n.id);
      if (isGroup(n)) return { ...n, children: [...merge(n.children), ...(other && isGroup(other) ? onlyCloud(other.children) : [])] };
      if (other?.type !== 'video') return n;
      const mine = n.completedAt ?? 0;
      const theirs = other.completedAt ?? 0;
      const winner = theirs > mine || (theirs === mine && other.completed) ? other : n;
      return { ...n, completed: winner.completed, completedAt: winner.completedAt, position: winner.completed ? undefined : n.position };
    });

  return [...merge(local), ...onlyCloud(cloud)];
}

export const isSafeSrc = (src: string): boolean => /^(\/media\/|https?:\/\/)/i.test(src);

const optionalNumber = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);

function parseNode(raw: unknown, seen: Set<string>): CurriculumNode {
  const r = raw as Record<string, unknown>;
  if (!r || typeof r !== 'object' || typeof r.title !== 'string') throw new Error('An item has no title');
  let id = typeof r.id === 'string' && r.id ? r.id : newId();
  if (seen.has(id)) id = newId();
  seen.add(id);

  if (r.type === 'folder' || r.type === 'playlist') {
    if (!Array.isArray(r.children)) throw new Error(`"${r.title}" has no list of items`);
    return { type: r.type, id, title: r.title, children: r.children.map((c) => parseNode(c, seen)) };
  }
  if (r.type !== 'video') throw new Error(`"${r.title}" has an unknown type`);

  const youtubeId = typeof r.youtubeId === 'string' && /^[\w-]{11}$/.test(r.youtubeId) ? r.youtubeId : undefined;
  const src = !youtubeId && typeof r.src === 'string' && isSafeSrc(r.src) ? r.src : undefined;
  if (!youtubeId && !src) throw new Error(`"${r.title}" has no usable video source`);
  return {
    type: 'video',
    id,
    title: r.title,
    youtubeId,
    src,
    description: typeof r.description === 'string' ? r.description : undefined,
    duration: optionalNumber(r.duration),
    trimStart: optionalNumber(r.trimStart),
    trimEnd: optionalNumber(r.trimEnd),
    position: optionalNumber(r.position),
    completed: r.completed === true,
    completedAt: optionalNumber(r.completedAt),
  };
}

/** Validates stored or imported data; throws with a readable message. */
export function parseAppData(raw: unknown): AppData {
  const r = raw as Partial<AppData> | null;
  if (!r || r.version !== 1 || !Array.isArray(r.nodes)) throw new Error('This is not a Learning Room backup');
  const s = (r.settings ?? {}) as Partial<Settings>;
  const seen = new Set<string>();
  return {
    version: 1,
    nodes: r.nodes.map((n) => parseNode(n, seen)),
    settings: {
      pin: typeof s.pin === 'string' && /^\d{4,8}$/.test(s.pin) ? s.pin : defaultSettings.pin,
      signedInYouTube: s.signedInYouTube === true,
      hideWhenPaused: s.hideWhenPaused === true,
    },
  };
}
