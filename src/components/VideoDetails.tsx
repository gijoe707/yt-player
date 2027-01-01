import type { VideoNode } from '../types/curriculum';

export default function VideoDetails({ video, onChange }: { video: VideoNode; onChange(patch: Partial<VideoNode>): void }) {
  const seconds = (v: string) => (Number(v) > 0 ? Number(v) : undefined);
  return (
    <div className="my-2 grid gap-2 rounded-lg border border-slate-200 bg-page p-3 sm:grid-cols-2">
      <label className="text-xs font-semibold sm:col-span-2">
        Notes shown under the video
        <textarea className="field mt-1 w-full" rows={3} value={video.description ?? ''} onChange={(e) => onChange({ description: e.target.value || undefined })} />
      </label>
      <label className="text-xs font-semibold">
        Start at (seconds)
        <input type="number" min={0} className="field mt-1 w-full" value={video.trimStart ?? ''} onChange={(e) => onChange({ trimStart: seconds(e.target.value) })} />
      </label>
      <label className="text-xs font-semibold">
        Stop at (seconds), to cut end-screen cards
        <input type="number" min={0} className="field mt-1 w-full" value={video.trimEnd ?? ''} onChange={(e) => onChange({ trimEnd: seconds(e.target.value) })} />
      </label>
      <p className="truncate text-xs text-slate-500 sm:col-span-2">Source: {video.youtubeId ? `YouTube ${video.youtubeId}` : video.src}</p>
    </div>
  );
}
