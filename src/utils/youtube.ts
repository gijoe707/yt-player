const ID = /^[\w-]{11}$/;
const HOSTS = /^(?:www\.|m\.|music\.)?(?:youtube\.com|youtube-nocookie\.com)$/;

/** Accepts watch, youtu.be, embed, shorts and live links, or a bare 11 character ID. */
export function parseYouTubeId(input: string): string | null {
  const text = input.trim();
  if (ID.test(text)) return text;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  const parts = url.pathname.split('/').filter(Boolean);
  let id: string | null | undefined = null;
  if (url.hostname === 'youtu.be') id = parts[0];
  else if (HOSTS.test(url.hostname)) {
    if (parts[0] === 'watch') id = url.searchParams.get('v');
    else if (['embed', 'shorts', 'live', 'v'].includes(parts[0])) id = parts[1];
  }
  return id && ID.test(id) ? id : null;
}

export interface VideoInfo {
  title: string;
  author: string;
  thumbnail: string;
  aspect: number | null;
}

export async function fetchVideoInfo(youtubeId: string): Promise<VideoInfo> {
  const res = await fetch(`/api/info/${youtubeId}`);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Lookup failed (${res.status})`);
  return body;
}

/** A playlist link or ID, or a channel ID or /channel/ link. Mixes ("RD…") have no fixed list. */
export function parseListId(input: string): string | null {
  const LIST = /^(?:(?:PL|UU|OL|FL)[\w-]{10,64}|UC[\w-]{22})$/;
  const text = input.trim();
  if (LIST.test(text)) return text;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (!HOSTS.test(url.hostname)) return null;
  const parts = url.pathname.split('/');
  const id = parts[1] === 'channel' ? parts[2] : url.searchParams.get('list');
  return id && LIST.test(id) ? id : null;
}

export type ResultKind = 'video' | 'playlist' | 'channel';

export interface Result {
  kind: ResultKind;
  id: string;
  title: string;
  author: string;
  thumbnail: string;
  /** Length of a video, size of a playlist, or subscribers of a channel. */
  detail: string;
}

export interface Page {
  items: Result[];
  next: string | null;
}

async function getPage(url: string): Promise<Page> {
  const res = await fetch(url);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Search failed (${res.status})`);
  return body;
}

const pageParam = (page?: string | null) => (page ? `&page=${encodeURIComponent(page)}` : '');

export const searchYouTube = (q: string, type: ResultKind, page?: string | null) =>
  getPage(`/api/youtube/search?type=${type}&q=${encodeURIComponent(q)}${pageParam(page)}`);

export const listYouTube = (id: string, page?: string | null) => getPage(`/api/youtube/list/${id}?${pageParam(page)}`);

/** The most videos taken from one playlist or channel at a time. */
export const LIST_LIMIT = 200;

/** Every video of a playlist or channel, up to the limit. */
export async function listAll(id: string): Promise<{ videos: Result[]; cut: boolean }> {
  const videos: Result[] = [];
  let page: string | null = null;
  do {
    const next: Page = await listYouTube(id, page);
    videos.push(...next.items);
    // A page with nothing new would otherwise loop for ever.
    page = next.items.length ? next.next : null;
  } while (page && videos.length < LIST_LIMIT);
  return { videos: videos.slice(0, LIST_LIMIT), cut: !!page || videos.length > LIST_LIMIT };
}

export function formatTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
