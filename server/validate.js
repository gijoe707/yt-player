import { parseAppData } from '../src/types/curriculum.ts';

export const LIMITS = { bytes: 512 * 1024, nodes: 2000, depth: 8, title: 200, description: 2000, id: 100 };

const GROUP_KEYS = new Set(['type', 'id', 'title', 'children']);
const VIDEO_KEYS = new Set([
  'type', 'id', 'title', 'youtubeId', 'src', 'description', 'duration', 'trimStart', 'trimEnd', 'completed', 'completedAt', 'position',
]);

export class InvalidCurriculum extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const fail = (message, status = 400) => {
  throw new InvalidCurriculum(status, message);
};
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const short = (title) => `"${title.slice(0, 60)}"`;

/**
 * Strict check in front of parseAppData, which silently drops what it does not know.
 * Returns the JSON text to store. Settings (and so the PIN) are not accepted.
 */
export function validateCurriculum(data, { allowFiles }) {
  if (!isObject(data)) fail('The curriculum is missing');
  if (Buffer.byteLength(JSON.stringify(data)) > LIMITS.bytes) fail('The curriculum is larger than 512 KB', 413);
  for (const key of Object.keys(data)) if (key !== 'version' && key !== 'nodes') fail(`Unknown field: ${key.slice(0, 40)}`);

  const ids = new Set();
  const check = (node, depth) => {
    if (depth > LIMITS.depth) fail(`Folders can be at most ${LIMITS.depth} levels deep`);
    if (!isObject(node) || typeof node.title !== 'string') fail('An item has no title');
    if (node.title.length > LIMITS.title) fail(`The title ${short(node.title)} is longer than ${LIMITS.title} characters`);
    if (typeof node.id !== 'string' || !node.id || node.id.length > LIMITS.id) fail(`${short(node.title)} has no valid id`);
    if (ids.has(node.id)) fail(`${short(node.title)} has the same id as another item`);
    ids.add(node.id);
    if (ids.size > LIMITS.nodes) fail(`A curriculum can hold at most ${LIMITS.nodes} items`);

    const keys = node.type === 'video' ? VIDEO_KEYS : GROUP_KEYS;
    for (const key of Object.keys(node)) if (!keys.has(key)) fail(`Unknown field: ${key.slice(0, 40)}`);
    if (node.type !== 'video') {
      if (!Array.isArray(node.children)) fail(`${short(node.title)} has no list of items`);
      node.children.forEach((c) => check(c, depth + 1));
      return;
    }
    if (node.src !== undefined && !allowFiles) {
      fail(`${short(node.title)} is a video file or direct link. Only YouTube lessons can be saved to the cloud.`, 422);
    }
    if (node.src !== undefined && node.youtubeId !== undefined) fail(`${short(node.title)} has two video sources`);
    if (node.description !== undefined && (typeof node.description !== 'string' || node.description.length > LIMITS.description)) {
      fail(`The notes of ${short(node.title)} are longer than ${LIMITS.description} characters`);
    }
  };
  if (!Array.isArray(data.nodes)) fail('The curriculum has no list of items');
  data.nodes.forEach((n) => check(n, 1));

  try {
    return JSON.stringify({ version: 1, nodes: parseAppData(data).nodes });
  } catch (e) {
    return fail(e.message);
  }
}
