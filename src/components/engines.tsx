import { type Ref, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { boxAspect } from '../utils/shape';
import { fetchVideoInfo } from '../utils/youtube';

export type PlayerStatus = 'loading' | 'ready' | 'playing' | 'paused' | 'buffering' | 'ended' | 'error';

export interface EngineHandle {
  play(): void;
  pause(): void;
  seek(seconds: number): void;
  setVolume(volume: number, muted: boolean): void;
  setRate(rate: number): void;
}

export interface EngineProps {
  ref: Ref<EngineHandle>;
  startAt: number;
  volume: number;
  muted: boolean;
  rate: number;
  onStatus(status: PlayerStatus, error?: string): void;
  onTime(time: number, duration: number): void;
  /** The picture's width over height, once known. Must keep the same identity. */
  onAspect(aspect: number): void;
}

let apiPromise: Promise<void> | null = null;

function loadYouTubeApi(): Promise<void> {
  apiPromise ??= new Promise((resolve, reject) => {
    (window as Window & { onYouTubeIframeAPIReady?: () => void }).onYouTubeIframeAPIReady = () => resolve();
    const script = document.createElement('script');
    script.src = '/api/youtube-iframe-api.js';
    script.onerror = () => {
      apiPromise = null;
      script.remove();
      reject(new Error('blocked'));
    };
    document.head.append(script);
  });
  return apiPromise;
}

const YT_ERRORS: Record<number, string> = {
  2: 'This video ID is not valid.',
  5: 'This video cannot be played in this browser.',
  100: 'This video was removed or is private.',
  101: 'The owner does not allow this video to be embedded.',
  150: 'The owner does not allow this video to be embedded.',
};

export function YouTubeEngine(props: EngineProps & { videoId: string; signedIn: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const player = useRef<YT.Player | null>(null);
  const ready = useRef(false);
  const latest = useRef(props);
  latest.current = props;

  const call = (fn: (p: YT.Player) => void) => {
    if (ready.current && player.current) fn(player.current);
  };

  useImperativeHandle(props.ref, () => ({
    play: () => call((p) => p.playVideo()),
    pause: () => call((p) => p.pauseVideo()),
    seek: (s) => call((p) => p.seekTo(s, true)),
    setVolume: (volume, muted) =>
      call((p) => {
        p.setVolume(volume * 100);
        if (muted) p.mute();
        else p.unMute();
      }),
    setRate: (rate) => call((p) => p.setPlaybackRate(rate)),
  }));

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const mount = document.createElement('div');
    host.current!.append(mount);

    loadYouTubeApi().then(
      () => {
        if (cancelled) return;
        player.current = new YT.Player(mount, {
          videoId: props.videoId,
          width: '100%',
          height: '100%',
          host: props.signedIn ? 'https://www.youtube.com' : 'https://www.youtube-nocookie.com',
          playerVars: {
            controls: 0,
            disablekb: 1,
            fs: 0,
            rel: 0,
            iv_load_policy: 3,
            playsinline: 1,
            start: Math.floor(latest.current.startAt),
            origin: window.location.origin,
          },
          events: {
            onReady: ({ target }) => {
              if (cancelled) return;
              ready.current = true;
              const { volume, muted, rate, onStatus, onTime } = latest.current;
              target.getIframe().tabIndex = -1;
              target.setVolume(volume * 100);
              if (muted) target.mute();
              else target.unMute();
              target.setPlaybackRate(rate);
              onStatus('ready');
              onTime(latest.current.startAt, target.getDuration());
              timer = window.setInterval(() => {
                if (target.getPlayerState() === 1) {
                  latest.current.onTime(target.getCurrentTime(), target.getDuration());
                }
              }, 250);
            },
            onStateChange: ({ data }) => {
              const map: Record<number, PlayerStatus> = { 0: 'ended', 1: 'playing', 2: 'paused', 3: 'buffering' };
              if (map[data]) latest.current.onStatus(map[data]);
            },
            onError: ({ data }) => latest.current.onStatus('error', YT_ERRORS[data] ?? 'This video cannot be played.'),
          },
        });
      },
      () => latest.current.onStatus('error', 'Could not load the video service. Check the internet connection.'),
    );

    return () => {
      cancelled = true;
      ready.current = false;
      window.clearInterval(timer);
      player.current?.destroy();
      player.current = null;
      host.current?.replaceChildren();
    };
  }, [props.videoId, props.signedIn]);

  // YouTube fits the picture to the frame's width, so a video narrower than 16:9
  // needs a narrower frame or its top and bottom would be cut off.
  const [aspect, setAspect] = useState(16 / 9);
  const { onAspect } = props;
  useEffect(() => {
    let cancelled = false;
    setAspect(16 / 9);
    fetchVideoInfo(props.videoId).then(
      (info) => {
        if (cancelled || !info.aspect) return;
        setAspect(info.aspect);
        onAspect(info.aspect);
      },
      () => {}, // keep the widescreen frame
    );
    return () => {
      cancelled = true;
    };
  }, [props.videoId, onAspect]);
  const width = `${Math.min(1, aspect / boxAspect(aspect)) * 100}%`;

  // Three times the box height, centred: the picture stays put while YouTube's
  // title bar, logo and suggestion shelf land outside the visible area.
  return <div ref={host} style={{ width }} className="pointer-events-auto absolute inset-x-0 -top-full mx-auto h-[300%] [&>iframe]:h-full [&>iframe]:w-full" />;
}

export function FileEngine(props: EngineProps & { src: string }) {
  const video = useRef<HTMLVideoElement>(null);

  useImperativeHandle(props.ref, () => ({
    play: () => void video.current?.play().catch(() => props.onStatus('paused')),
    pause: () => video.current?.pause(),
    seek: (s) => {
      if (video.current) video.current.currentTime = s;
    },
    setVolume: (volume, muted) => {
      if (video.current) Object.assign(video.current, { volume, muted });
    },
    setRate: (rate) => {
      if (video.current) video.current.playbackRate = rate;
    },
  }));

  const report = () => props.onTime(video.current!.currentTime, video.current!.duration);

  return (
    <video
      ref={video}
      src={props.src}
      className="absolute inset-0 h-full w-full bg-black"
      playsInline
      preload="metadata"
      disablePictureInPicture
      onLoadedMetadata={(e) => {
        const v = e.currentTarget;
        if (v.videoWidth && v.videoHeight) props.onAspect(v.videoWidth / v.videoHeight);
        Object.assign(v, { volume: props.volume, muted: props.muted, playbackRate: props.rate });
        v.currentTime = props.startAt;
        props.onStatus('ready');
        report();
      }}
      onPlaying={() => props.onStatus('playing')}
      onPause={(e) => !e.currentTarget.ended && props.onStatus('paused')}
      onWaiting={() => props.onStatus('buffering')}
      onEnded={() => props.onStatus('ended')}
      onTimeUpdate={report}
      onError={() => props.onStatus('error', 'This file is missing or the browser cannot play its format.')}
    />
  );
}
