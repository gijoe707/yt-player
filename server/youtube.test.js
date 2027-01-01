import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseListId } from '../src/utils/youtube.ts';
import { createApp } from './app.js';
import { listVideos, search } from './youtube.js';

const id = 'abcdefghijk';
const playlist = `PL${'x'.repeat(32)}`;
const channel = `UC${'y'.repeat(22)}`;

/** Answers with `json` and records where and what was asked. */
const stub = (json) => {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return Response.json(json);
  };
  return { fetch, calls };
};

const lockup = (contentId, title, badge, contentType) => ({
  lockupViewModel: {
    contentId,
    contentType,
    contentImage: { thumbnailViewModel: { image: { sources: [{ url: '//i.ytimg.com/a.jpg' }] }, overlays: [{ thumbnailBadgeViewModel: { text: badge } }] } },
    metadata: { lockupMetadataViewModel: { title: { content: title }, metadata: { rows: [{ metadataParts: [{ text: { content: 'Maker' } }] }] } } },
  },
});
const more = { continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: 'next%3D' } } } };

describe('youtube', () => {
  it('reads video results, asks for restricted mode and never uses a blocked host', async () => {
    const video = { videoId: id, title: { runs: [{ text: 'Halves' }] }, ownerText: { runs: [{ text: 'Maker' }] }, lengthText: { simpleText: '6:42' } };
    const { fetch, calls } = stub({ contents: [{ videoRenderer: video }, more] });
    const page = await search('fractions', 'video', undefined, fetch);
    expect(page).toEqual({ items: [{ kind: 'video', id, title: 'Halves', author: 'Maker', thumbnail: '', detail: '6:42' }], next: 'next%3D' });
    expect(calls[0].url).toMatch(/^https:\/\/www\.youtube-nocookie\.com\//);
    expect(calls[0].body.context.user.enableSafetyMode).toBe(true);
    expect(calls[0].body.query).toBe('fractions');
  });

  it('reads playlist and channel results', async () => {
    const lists = await search('q', 'playlist', undefined, stub([lockup(playlist, 'Course', '26 lessons', 'LOCKUP_CONTENT_TYPE_PLAYLIST')]).fetch);
    expect(lists.items[0]).toMatchObject({ kind: 'playlist', id: playlist, detail: '26 lessons', author: 'Maker', thumbnail: 'https://i.ytimg.com/a.jpg' });
    const channels = await search('q', 'channel', undefined, stub({ channelRenderer: { channelId: channel, title: { simpleText: 'Blocks' } } }).fetch);
    expect(channels.items[0]).toMatchObject({ kind: 'channel', id: channel, title: 'Blocks' });
  });

  it("lists a channel's uploads and leaves out private videos", async () => {
    const { fetch, calls } = stub([lockup(id, 'One', '1:00'), lockup('zzzzzzzzzzz', '[Private video]', '')]);
    const page = await listVideos(channel, undefined, fetch);
    expect(calls[0].body.browseId).toBe(`VLUU${'y'.repeat(22)}`);
    expect(page.items.map((i) => i.title)).toEqual(['One']);
    expect(page.next).toBeNull();
  });

  it('says when a playlist does not exist', async () => {
    const alert = { alerts: [{ alertRenderer: { type: 'ERROR', text: { simpleText: 'The playlist does not exist.' } } }] };
    await expect(listVideos(playlist, undefined, stub(alert).fetch)).rejects.toMatchObject({ notFound: true });
  });

  it('parses playlist and channel links', () => {
    expect(parseListId(`https://www.youtube.com/playlist?list=${playlist}`)).toBe(playlist);
    expect(parseListId(`m.youtube.com/channel/${channel}`)).toBe(channel);
    expect(parseListId('https://www.youtube.com/watch?list=RDabc')).toBeNull();
    expect(parseListId(`https://example.com/?list=${playlist}`)).toBeNull();
  });

  it('refuses bad requests before asking YouTube', async () => {
    const app = createApp({ mediaDir: path.join(tmpdir(), 'lr-yt'), distDir: path.join(tmpdir(), 'none') });
    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const status = async (url) => (await fetch(`http://127.0.0.1:${server.address().port}${url}`)).status;
    expect(await status('/api/youtube/search?q=')).toBe(400);
    expect(await status('/api/youtube/search?q=a&type=movie')).toBe(400);
    expect(await status('/api/youtube/list/nonsense')).toBe(400);
    server.close();
  });
});
