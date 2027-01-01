import { describe, expect, it } from 'vitest';
import { starterData } from './starter';
import { addNodes, findPath, listVideos, moveNode, neighbours, parseAppData, resetProgress, updateNode } from './types/curriculum';
import { formatTime, parseYouTubeId } from './utils/youtube';

const nodes = starterData().nodes;

describe('parseYouTubeId', () => {
  it.each([
    'dQw4w9WgXcQ',
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10s',
    'youtube.com/watch?v=dQw4w9WgXcQ',
    'https://m.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://youtu.be/dQw4w9WgXcQ?si=abc',
    'https://www.youtube.com/embed/dQw4w9WgXcQ',
    'https://www.youtube.com/shorts/dQw4w9WgXcQ',
    'https://www.youtube.com/live/dQw4w9WgXcQ',
  ])('reads %s', (input) => expect(parseYouTubeId(input)).toBe('dQw4w9WgXcQ'));

  it.each(['', 'hello', 'https://example.com/watch?v=dQw4w9WgXcQ', 'https://youtube.com/watch?v=short'])(
    'rejects %j',
    (input) => expect(parseYouTubeId(input)).toBeNull(),
  );
});

describe('tree helpers', () => {
  const second = 'starter-X2jVap1YgwI';

  it('finds the path', () => {
    expect(findPath(nodes, second).map((n) => n.title)).toEqual([
      'Math Basics',
      'First Steps in Algebra',
      'Growing by a Percentage',
    ]);
  });
  it('gets neighbours within one list only', () => {
    expect(neighbours(nodes, second).prev?.id).toBe('starter-NybHckSEQBI');
    expect(neighbours(nodes, second).next).toBeUndefined();
  });
  it('adds, moves, removes and resets', () => {
    const added = addNodes(nodes, 'starter-counting', [{ type: 'video', id: 'x', title: 'X', src: '/media/x.mp4', completed: true }]);
    expect(listVideos(added)).toHaveLength(listVideos(nodes).length + 1);
    expect(listVideos(moveNode(added, 'x', -1))[0].id).toBe('x');
    expect(listVideos(resetProgress(added)).some((v) => v.completed)).toBe(false);
    expect(listVideos(updateNode(added, 'x', () => null))).toHaveLength(listVideos(nodes).length);
  });
});

describe('parseAppData', () => {
  it('round trips the starter data', () => {
    expect(parseAppData(JSON.parse(JSON.stringify(starterData()))).nodes).toHaveLength(2);
  });
  it('rejects other files and unsafe sources', () => {
    expect(() => parseAppData({})).toThrow();
    expect(() =>
      parseAppData({ version: 1, nodes: [{ type: 'video', title: 'bad', src: 'javascript:alert(1)' }] }),
    ).toThrow(/source/);
  });
});

it('formats time', () => {
  expect(formatTime(75)).toBe('1:15');
  expect(formatTime(3723)).toBe('1:02:03');
});
