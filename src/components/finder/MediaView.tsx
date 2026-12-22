import { useEffect, useMemo, useState } from "react";
import { Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { create } from "zustand";
import type { FileEntry, MediaKind } from "../../types";
import { fileSize, stem } from "../../lib/finder/format";
import { currentTrack, usePlayerStore } from "../../lib/finder/player";
import { useFinderStore, useQuickLook } from "../../lib/finder/store";
import { relativeTime } from "../../lib/home/format";
import { collectMedia } from "../../lib/ipc";
import { EmptyState, IconButton, SearchField, SegmentedControl, Spinner, ViewHeader, cx } from "../../ui";
import { useNow } from "../home/hooks";
import { FileIcon } from "./FileIcon";
import { FilesGate } from "./FilesView";
import { Thumb } from "./Thumb";

const TABS: { value: MediaKind; label: string }[] = [
  { value: "image", label: "Photos" },
  { value: "video", label: "Films" },
  { value: "audio", label: "Music" },
  { value: "pdf", label: "PDFs" },
];
/** Pictures drawn at first and per "more". */
const PAGE = 120;

/** The shelf that is open; remembered while the app runs. */
export const useMediaShelf = create<{ shelf: MediaKind }>(() => ({ shelf: "image" }));

/** `m:ss` */
export const clock = (seconds: number): string => {
  const s = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** Media — photos, films, music and PDFs from the usual folders, without the folders. */
export function MediaView() {
  const shelf = useMediaShelf((s) => s.shelf);
  const enabled = useFinderStore((s) => s.enabled);
  const { init, allow } = useFinderStore.getState();
  const [items, setItems] = useState<FileEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    void init();
  }, [init]);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    setItems(null);
    setError(null);
    collectMedia(shelf)
      .then((list) => alive && setItems(list))
      .catch((e) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [shelf, enabled]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? (items ?? []).filter((e) => e.name.toLowerCase().includes(q)) : (items ?? []);
  }, [items, query]);

  if (enabled === null) return <div className="view" />;
  if (!enabled) return <FilesGate onAllow={() => void allow()} />;
  return (
    <div className="view is-column media">
      <ViewHeader
        title={TABS.find((t) => t.value === shelf)?.label}
        actions={
          <>
            <SearchField size="sm" value={query} onChange={setQuery} placeholder="Find" />
            <SegmentedControl<MediaKind> aria-label="Shelf" size="sm" value={shelf} onChange={(next) => useMediaShelf.setState({ shelf: next })} options={TABS} />
          </>
        }
      />
      <div className="view-body">
        {error ? (
          <p className="ui-notice ui-notice-danger" role="alert">
            {error}
          </p>
        ) : items === null ? (
          <Spinner size={18} label="Looking through your folders" />
        ) : shown.length === 0 ? (
          <EmptyState title={query ? `Nothing named “${query}”` : "Nothing here yet"} description={query ? undefined : "This shelf fills itself from Pictures, Movies, Music, Documents, Desktop and Downloads."} />
        ) : shelf === "audio" ? (
          <Music tracks={shown} />
        ) : shelf === "image" ? (
          <Photos photos={shown} />
        ) : (
          <Sheets items={shown} />
        )}
      </div>
    </div>
  );
}

const month = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric" });

function Photos({ photos }: { photos: FileEntry[] }) {
  const [count, setCount] = useState(PAGE);
  const months = useMemo(() => {
    const groups = new Map<string, FileEntry[]>();
    for (const photo of photos.slice(0, count)) {
      const key = month.format(new Date(photo.modified * 1000));
      groups.set(key, [...(groups.get(key) ?? []), photo]);
    }
    return [...groups];
  }, [photos, count]);
  return (
    <>
      {months.map(([label, group]) => (
        <section key={label} className="media-month">
          <h2>{label}</h2>
          <div className="media-photos">
            {group.map((photo) => (
              <button key={photo.path} type="button" aria-label={stem(photo.name)} title={photo.name} onClick={() => useQuickLook.getState().show(photo, photos)}>
                <Thumb entry={photo} fill />
              </button>
            ))}
          </div>
        </section>
      ))}
      {photos.length > count && (
        <button type="button" className="today-more" onClick={() => setCount(count + PAGE)}>
          Show more
        </button>
      )}
    </>
  );
}

function Sheets({ items }: { items: FileEntry[] }) {
  const now = useNow(60_000);
  return (
    <div className="media-sheets">
      {items.map((item) => (
        <button key={item.path} type="button" onClick={() => useQuickLook.getState().show(item, items)} title={item.path}>
          <FileIcon kind={item.kind} name={item.name} size={64} />
          <strong>{stem(item.name)}</strong>
          <small>
            {relativeTime(item.modified * 1000, now)} · {fileSize(item.size)}
          </small>
        </button>
      ))}
    </div>
  );
}

function Music({ tracks }: { tracks: FileEntry[] }) {
  const current = usePlayerStore(currentTrack);
  const playing = usePlayerStore((s) => s.playing);
  const { play, toggle } = usePlayerStore.getState();
  return (
    <>
      {current && <NowPlaying track={current} />}
      <ol className="media-tracks">
        {tracks.map((track, i) => {
          const active = track.path === current?.path;
          return (
            <li key={track.path}>
              <button
                type="button"
                className={cx(active && "is-active")}
                aria-label={active && playing ? `Pause ${stem(track.name)}` : `Play ${stem(track.name)}`}
                onClick={() => (active ? toggle() : play(track, tracks))}
              >
                <span className="media-track-number">{active ? playing ? <Pause size={14} /> : <Play size={14} /> : i + 1}</span>
                <span className="media-track-name">{stem(track.name)}</span>
                <span className="media-track-folder">{track.path.split(/[\\/]/).slice(-2, -1)[0]}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </>
  );
}

function NowPlaying({ track }: { track: FileEntry }) {
  const { playing, time, duration, index, queue } = usePlayerStore();
  const { toggle, next, previous, seekTo } = usePlayerStore.getState();
  return (
    <section className={cx("now-playing", playing && "is-playing")} aria-label="Now playing">
      <span className="now-playing-disc" aria-hidden="true" />
      <div>
        <strong>{stem(track.name)}</strong>
        <label>
          <span>{clock(time)}</span>
          <input
            type="range"
            className="ui-range"
            aria-label="Position"
            min={0}
            max={Math.max(1, duration)}
            step={1}
            value={Math.min(time, duration || time)}
            style={{ "--done": `${duration > 0 ? (time / duration) * 100 : 0}%` } as React.CSSProperties}
            onChange={(e) => seekTo(Number(e.target.value))}
          />
          <span>{clock(duration)}</span>
        </label>
      </div>
      <IconButton label="Back" icon={<SkipBack size={16} />} onClick={previous} />
      <button type="button" className="now-playing-main" aria-label={playing ? "Pause" : "Play"} onClick={toggle}>
        {playing ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" />}
      </button>
      <IconButton label="Next" icon={<SkipForward size={16} />} disabled={index >= queue.length - 1} onClick={next} />
    </section>
  );
}
