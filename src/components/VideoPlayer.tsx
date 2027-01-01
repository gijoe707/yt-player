import { AlertCircle, CheckCircle2, Loader2, Maximize, Minimize, Pause, Play, RotateCcw, Volume2, VolumeX } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { boxAspect } from '../utils/shape';
import type { Settings, VideoNode } from '../types/curriculum';
import { formatTime } from '../utils/youtube';
import { type EngineHandle, FileEngine, type PlayerStatus, YouTubeEngine } from './engines';

interface Props {
  video: VideoNode;
  settings: Settings;
  hasNext: boolean;
  onNext(): void;
  onProgress(id: string, position: number | undefined, duration: number): void;
  onComplete(id: string): void;
}

const RATES = [0.75, 1, 1.25, 1.5];

function resumePoint(v: VideoNode): number {
  const start = v.trimStart ?? 0;
  const end = v.trimEnd ?? v.duration;
  const p = v.position ?? 0;
  return p > start + 5 && (!end || p < end - 10) ? p : start;
}

const freshState = (video: VideoNode) => ({
  id: video.id,
  status: 'loading' as PlayerStatus,
  time: resumePoint(video),
  duration: video.duration ?? 0,
  error: '',
  started: false,
  tapThrough: false,
  startAt: resumePoint(video),
  attempt: 0,
});

export default function VideoPlayer({ video, settings, hasNext, onNext, onProgress, onComplete }: Props) {
  const engine = useRef<EngineHandle>(null);
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState(() => freshState(video));
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState(1);
  const [fullscreen, setFullscreen] = useState(false);
  const [shape, setShape] = useState({ id: '', aspect: 16 / 9 });
  const onAspect = useCallback((aspect: number) => setShape({ id: video.id, aspect }), [video.id]);
  const tapTimer = useRef<number>(undefined);
  const lastSaved = useRef(0);
  const status = useRef<PlayerStatus>('loading');

  // Reset before painting the next lesson, without remounting the fullscreen box.
  if (state.id !== video.id) setState(freshState(video));
  status.current = state.id === video.id ? state.status : 'loading';

  const start = video.trimStart ?? 0;
  const end = video.trimEnd && video.trimEnd > start ? Math.min(video.trimEnd, state.duration || video.trimEnd) : state.duration;
  const playing = state.status === 'playing' || (state.status === 'buffering' && state.started);
  const isYouTube = !!video.youtubeId;

  useEffect(() => {
    lastSaved.current = 0;
    return () => window.clearTimeout(tapTimer.current);
  }, [video.id]);

  useEffect(() => engine.current?.setVolume(volume, muted), [volume, muted]);
  useEffect(() => engine.current?.setRate(rate), [rate]);

  useEffect(() => {
    const sync = () => setFullscreen(document.fullscreenElement === box.current);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);

  function finish() {
    status.current = 'ended';
    setState((s) => ({ ...s, status: 'ended' }));
    onComplete(video.id);
  }

  function handleStatus(next: PlayerStatus, error = '') {
    if (next === 'ended') return finish();
    // Pausing at the trim point must not replace the end screen.
    if (status.current === 'ended' && next === 'paused') return;
    if (next === 'playing') window.clearTimeout(tapTimer.current);
    status.current = next;
    setState((s) => ({
      ...s,
      status: next,
      error,
      started: s.started || next === 'playing',
      tapThrough: next === 'playing' || next === 'error' ? false : s.tapThrough,
    }));
  }

  function handleTime(time: number, duration: number) {
    setState((s) => ({ ...s, time, duration: duration || s.duration }));
    if (status.current !== 'playing') return;
    if (video.trimEnd && video.trimEnd > start && time >= video.trimEnd) {
      engine.current?.pause();
      finish();
    } else if (Math.abs(time - lastSaved.current) >= 5) {
      lastSaved.current = time;
      onProgress(video.id, time, duration);
    }
  }

  function play() {
    if (state.status === 'loading' || state.status === 'error') return;
    engine.current?.play();
    window.clearTimeout(tapTimer.current);
    if (isYouTube) {
      // Some browsers (iOS) only start a YouTube video from a tap inside it.
      tapTimer.current = window.setTimeout(() => {
        if (status.current !== 'playing' && status.current !== 'buffering') {
          setState((s) => ({ ...s, tapThrough: true }));
        }
      }, 4000);
    }
  }

  function toggle() {
    if (state.status === 'ended') return replay();
    if (playing) {
      engine.current?.pause();
      onProgress(video.id, state.time, state.duration);
    } else play();
  }

  function seek(to: number) {
    engine.current?.seek(to);
    if (status.current === 'ended') handleStatus('ready');
    setState((s) => ({ ...s, time: to }));
  }

  function replay() {
    status.current = 'buffering';
    setState((s) => ({ ...s, status: 'buffering', time: start }));
    engine.current?.seek(start);
    engine.current?.play();
  }

  /** Reloads the player where it stopped. */
  function retry() {
    status.current = 'loading';
    setState((s) => ({ ...s, status: 'loading', error: '', started: false, startAt: s.time, attempt: s.attempt + 1 }));
  }

  function onKeyDown(e: React.KeyboardEvent) {
    const target = e.target as HTMLElement;
    if (target.tagName === 'INPUT' || target.tagName === 'SELECT') return;
    if (e.key === 'k' || (e.key === ' ' && target.tagName !== 'BUTTON')) toggle();
    else if (e.key === 'ArrowLeft') seek(Math.max(start, state.time - 5));
    else if (e.key === 'ArrowRight') seek(Math.min(end - 1, state.time + 5));
    else return;
    e.preventDefault();
  }

  const covered =
    !state.tapThrough &&
    (state.status === 'ended' ||
      state.status === 'error' ||
      // A YouTube frame that has not played yet shows its own title and buttons.
      (isYouTube && !state.started) ||
      (isYouTube && settings.hideWhenPaused && state.status === 'paused'));
  const busy = state.status === 'loading' || (state.status === 'buffering' && !state.tapThrough);

  const engineProps = { ref: engine, startAt: state.startAt, volume, muted, rate, onStatus: handleStatus, onTime: handleTime, onAspect };
  const shapeOfBox = boxAspect(shape.id === video.id ? shape.aspect : 16 / 9);
  // Never taller than the screen, less the controls in fullscreen.
  const maxWidth = `calc(${fullscreen ? '(100vh - 5.5rem)' : '70vh'} * ${shapeOfBox})`;

  return (
    <div
      ref={box}
      onKeyDown={onKeyDown}
      className="flex flex-col overflow-hidden rounded-xl bg-slate-900 text-white shadow-lg [&:fullscreen]:justify-center [&:fullscreen]:rounded-none"
    >
      <div className={`flex items-center justify-center ${fullscreen ? 'min-h-0 flex-1' : ''}`}>
        <div
          className="relative w-full overflow-hidden bg-black"
          style={{ aspectRatio: shapeOfBox, maxWidth: fullscreen || shapeOfBox <= 1 ? maxWidth : undefined }}
        >
          {state.id === video.id &&
            (video.youtubeId ? (
              <YouTubeEngine key={`${video.id}-${state.attempt}`} {...engineProps} videoId={video.youtubeId} signedIn={settings.signedInYouTube} />
            ) : (
              <FileEngine key={`${video.id}-${state.attempt}`} {...engineProps} src={video.src!} />
            ))}

          {/* The shield keeps every click and tap away from the YouTube frame. */}
          {!state.tapThrough && (
            <div data-testid="shield" className="absolute inset-0" onClick={toggle} onContextMenu={(e) => e.preventDefault()} />
          )}

          {covered && (
            <div data-testid="cover" className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-slate-900 p-4 text-center" onClick={state.status === 'ended' || state.status === 'error' ? undefined : toggle}>
              {state.status === 'ended' ? (
                <>
                  <CheckCircle2 className="h-14 w-14 text-done" />
                  <p className="text-2xl font-bold">Lesson Complete!</p>
                  <div className="flex flex-wrap justify-center gap-3">
                    <button className="btn text-ink" onClick={replay}>
                      <RotateCcw size={16} /> Replay Lesson
                    </button>
                    {hasNext && (
                      <button className="btn btn-primary" onClick={onNext}>
                        Next Lesson →
                      </button>
                    )}
                  </div>
                </>
              ) : state.status === 'error' ? (
                <>
                  <AlertCircle className="h-12 w-12 text-amber-400" />
                  <p className="max-w-md text-lg">{state.error}</p>
                  <button className="btn text-ink" onClick={retry}>
                    <RotateCcw size={16} /> Try again
                  </button>
                </>
              ) : (
                <>
                  <p className="max-w-lg text-xl font-semibold">{video.title}</p>
                  {!busy && (
                    <button className="rounded-full bg-accent p-5" aria-label="Play lesson" onClick={(e) => { e.stopPropagation(); play(); }}>
                      <Play className="h-8 w-8 fill-current" />
                    </button>
                  )}
                </>
              )}
              {busy && <Loader2 className="h-10 w-10 animate-spin" aria-label="Loading" />}
            </div>
          )}

          {!covered && busy && <Loader2 className="pointer-events-none absolute inset-0 m-auto h-10 w-10 animate-spin" aria-label="Loading" />}
          {state.tapThrough && (
            <p className="pointer-events-none absolute inset-x-0 bottom-2 text-center text-sm font-semibold drop-shadow">
              Tap the middle of the video to start
            </p>
          )}
        </div>
      </div>

      <div className="px-3 pb-2 pt-1">
        <input
          type="range"
          aria-label="Seek"
          className="w-full"
          min={start}
          max={end || start + 1}
          step="any"
          value={Math.min(Math.max(state.time, start), end || start + 1)}
          disabled={!end || state.status === 'error' || state.status === 'loading'}
          onChange={(e) => seek(Number(e.target.value))}
        />
        <div className="flex items-center gap-2">
          <button className="icon-btn" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'}>
            {playing ? <Pause size={22} /> : <Play size={22} />}
          </button>
          <span className="text-sm tabular-nums">
            {formatTime(state.time - start)} / {formatTime(end - start)}
          </span>
          <span className="flex-1" />
          <button className="icon-btn" onClick={() => setMuted(!muted)} aria-label={muted ? 'Unmute' : 'Mute'}>
            {muted || volume === 0 ? <VolumeX size={20} /> : <Volume2 size={20} />}
          </button>
          <input
            type="range"
            aria-label="Volume"
            className="hidden w-24 sm:block"
            min={0}
            max={1}
            step={0.05}
            value={muted ? 0 : volume}
            onChange={(e) => {
              setVolume(Number(e.target.value));
              setMuted(false);
            }}
          />
          <select aria-label="Playback speed" className="rounded bg-slate-800 px-1 py-1 text-sm" value={rate} onChange={(e) => setRate(Number(e.target.value))}>
            {RATES.map((r) => (
              <option key={r} value={r}>
                {r}x
              </option>
            ))}
          </select>
          {document.fullscreenEnabled && (
            <button
              className="icon-btn"
              aria-label="Fullscreen"
              onClick={() => (fullscreen ? document.exitFullscreen() : box.current?.requestFullscreen())}
            >
              {fullscreen ? <Minimize size={20} /> : <Maximize size={20} />}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
