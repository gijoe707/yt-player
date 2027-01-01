import { type AppData, type CurriculumNode, defaultSettings } from './types/curriculum';

const video = (youtubeId: string, title: string): CurriculumNode => ({
  type: 'video',
  id: `starter-${youtubeId}`,
  title,
  youtubeId,
  completed: false,
});

export const starterData = (): AppData => ({
  version: 1,
  settings: { ...defaultSettings },
  nodes: [
    {
      type: 'folder',
      id: 'starter-math',
      title: 'Math Basics',
      children: [
        {
          type: 'playlist',
          id: 'starter-counting',
          title: 'Counting',
          children: [video('D0Ajq682yrA', 'Counting Numbers 1 to 20')],
        },
        {
          type: 'playlist',
          id: 'starter-algebra',
          title: 'First Steps in Algebra',
          children: [
            video('NybHckSEQBI', 'What Is Algebra?'),
            video('X2jVap1YgwI', 'Growing by a Percentage'),
          ],
        },
      ],
    },
    {
      type: 'folder',
      id: 'starter-science',
      title: 'Science Explorers',
      children: [
        video('ncORPosDrjI', 'The Water Cycle'),
        video('UPBMG5EYydo', 'Photosynthesis'),
        video('libKVRa01L8', 'The Solar System'),
      ],
    },
  ],
});
