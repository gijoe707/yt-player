// Search and listing through YouTube's own web API: no key, no cookies, metadata only.
// Nothing here uses www.youtube.com or m.youtube.com, which some networks block.

export const HOST = 'https://www.youtube-nocookie.com';
// The nocookie host does not serve the player loader; this one does.
export const LOADER_URL = 'https://youtube.googleapis.com/iframe_api';

// YouTube's own result filters.
const FILTERS = { video: 'EgIQAQ==', playlist: 'EgIQAw==', channel: 'EgIQAg==' };
export const SEARCH_TYPES = Object.keys(FILTERS);

const PLAYLIST_ID = /^(PL|UU|OL|FL)[\w-]{10,64}$/;
const CHANNEL_ID = /^UC[\w-]{22}$/;
const VIDEO_ID = /^[\w-]{11}$/;
export const isListId = (id) => PLAYLIST_ID.test(id) || CHANNEL_ID.test(id);

/** Every value stored under `key`, at any depth, in document order. */
function find(node, key, found = []) {
  if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (k === key) found.push(v);
      else find(v, key, found);
    }
  }
  return found;
}

const text = (t) => t?.simpleText ?? t?.content ?? t?.runs?.map((r) => r.text).join('') ?? '';
const absolute = (url = '') => (url.startsWith('//') ? `https:${url}` : url);
const smallest = (images) => absolute(images?.[0]?.url);

function videoRenderer(v) {
  return {
    kind: 'video',
    id: v.videoId,
    title: text(v.title),
    author: text(v.ownerText ?? v.longBylineText),
    thumbnail: smallest(v.thumbnail?.thumbnails),
    detail: text(v.lengthText),
  };
}

function channelRenderer(c) {
  return {
    kind: 'channel',
    id: c.channelId,
    title: text(c.title),
    author: '',
    thumbnail: smallest(c.thumbnail?.thumbnails),
    // YouTube puts the subscriber count in "videoCountText".
    detail: text(c.videoCountText),
  };
}

/** The newer result shape, used for playlists and for the videos inside one. */
function lockup(l) {
  const meta = l.metadata?.lockupMetadataViewModel;
  const image = find(l.contentImage, 'thumbnailViewModel')[0]?.image?.sources;
  const badge = find(l.contentImage, 'thumbnailBadgeViewModel')[0]?.text ?? '';
  const kind = l.contentType === 'LOCKUP_CONTENT_TYPE_PLAYLIST' || PLAYLIST_ID.test(l.contentId) ? 'playlist' : 'video';
  return {
    kind,
    id: l.contentId,
    title: meta?.title?.content ?? '',
    author: find(meta?.metadata, 'metadataParts')[0]?.[0]?.text?.content ?? '',
    thumbnail: smallest(image),
    detail: badge,
  };
}

const usable = (item) =>
  item.title &&
  !/^\[(private|deleted) video\]$/i.test(item.title) &&
  (item.kind === 'video' ? VIDEO_ID.test(item.id) : isListId(item.id));

/** Width over height of a JPEG, read from its frame header. */
export function jpegAspect(bytes) {
  for (let i = 2; i + 9 < bytes.length; i += 2 + bytes.readUInt16BE(i + 2)) {
    // 0xC0 to 0xC3 start the frame, which holds the height and then the width.
    if (bytes[i + 1] >= 0xc0 && bytes[i + 1] <= 0xc3) {
      const height = bytes.readUInt16BE(i + 5);
      const width = bytes.readUInt16BE(i + 7);
      return width && height ? width / height : null;
    }
  }
  return null;
}

/**
 * The shape of the picture itself, from its first frame. oEmbed calls Shorts 16:9,
 * so it cannot be trusted for vertical videos.
 */
export async function frameAspect(videoId, fetchImpl = fetch) {
  try {
    const res = await fetchImpl(`https://i.ytimg.com/vi/${videoId}/frame0.jpg`, { signal: AbortSignal.timeout(8000) });
    return res.ok ? jpegAspect(Buffer.from(await res.arrayBuffer())) : null;
  } catch {
    return null;
  }
}

/** Results in the order YouTube gave them, whichever shape each one has. */
function items(node, found = []) {
  if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (k === 'videoRenderer' || k === 'playlistVideoRenderer') found.push(videoRenderer(v));
      else if (k === 'channelRenderer') found.push(channelRenderer(v));
      else if (k === 'lockupViewModel') found.push(lockup(v));
      else items(v, found);
    }
  }
  return found;
}

function nextToken(json) {
  const more = [...find(json, 'continuationItemRenderer'), ...find(json, 'continuationItemViewModel')];
  return find(more.at(-1), 'token')[0] ?? null;
}

async function call(fetchImpl, endpoint, body) {
  const send = () =>
    fetchImpl(`${HOST}/youtubei/v1/${endpoint}?prettyPrint=false`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        context: {
          client: { clientName: 'WEB', clientVersion: '2.20260101.00.00', hl: 'en' },
          // Restricted Mode, since the results are for children.
          user: { enableSafetyMode: true },
        },
        ...body,
      }),
      signal: AbortSignal.timeout(10_000),
    });
  // These requests only read, so a dropped or slow one is safe to send once more.
  const res = await send().catch(send);
  if (!res.ok) throw new Error(`YouTube answered ${res.status}`);
  return res.json();
}

/** One page of results. `next` is passed back as `page` for the following one. */
export async function search(query, type, page, fetchImpl = fetch) {
  const json = await call(fetchImpl, 'search', page ? { continuation: page } : { query, params: FILTERS[type] });
  return { items: items(json).filter((i) => i.kind === type && usable(i)), next: nextToken(json) };
}

/** One page of the videos in a playlist, or of a channel's uploads (newest first). */
export async function listVideos(id, page, fetchImpl = fetch) {
  // A channel's uploads are the playlist with the same ID, starting UU instead of UC.
  const playlist = CHANNEL_ID.test(id) ? `UU${id.slice(2)}` : id;
  const json = await call(fetchImpl, 'browse', page ? { continuation: page } : { browseId: `VL${playlist}` });
  const error = find(json, 'alertRenderer').find((a) => a.type === 'ERROR');
  if (error) throw Object.assign(new Error(text(error.text) || 'Not found'), { notFound: true });
  return { items: items(json).filter((i) => i.kind === 'video' && usable(i)), next: nextToken(json) };
}
