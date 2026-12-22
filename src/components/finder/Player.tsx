import { useEffect, useRef, useState } from "react";
import { Pause, Play, SkipForward, X } from "lucide-react";
import { stem } from "../../lib/finder/format";
import { currentTrack, usePlayerStore } from "../../lib/finder/player";
import { playableUrl } from "../../lib/ipc";
import { useAetherStore } from "../../lib/store";
import { Tooltip, toast } from "../../ui";
import { useMediaShelf } from "./MediaView";

/** The one audio element behind the player; lives as long as the app. */
export function PlayerHost() {
  const track = usePlayerStore(currentTrack);
  const playing = usePlayerStore((s) => s.playing);
  const seek = usePlayerStore((s) => s.seek);
  const audio = useRef<HTMLAudioElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const path = track?.path ?? null;
  const size = track?.size ?? 0;

  useEffect(() => {
    setUrl(null);
    if (!path) return;
    let alive = true;
    let release: (() => void) | undefined;
    playableUrl(path, size)
      .then((ready) => {
        if (!alive) return ready.release();
        release = ready.release;
        setUrl(ready.url);
      })
      .catch((e) => {
        if (!alive) return;
        usePlayerStore.getState().setPlaying(false);
        toast.error("Could not play it", { description: e instanceof Error ? e.message : String(e) });
      });
    return () => {
      alive = false;
      release?.();
    };
  }, [path, size]);

  useEffect(() => {
    const el = audio.current;
    if (!el || !url) return;
    if (playing) void Promise.resolve(el.play()).catch(() => usePlayerStore.getState().setPlaying(false));
    else el.pause();
  }, [playing, url]);

  useEffect(() => {
    if (audio.current && seek) audio.current.currentTime = seek.to;
  }, [seek]);

  // The media keys of the keyboard and the system's own controls.
  useEffect(() => {
    const session = "mediaSession" in navigator ? navigator.mediaSession : null;
    if (!session || !track) return;
    if (typeof MediaMetadata !== "undefined") session.metadata = new MediaMetadata({ title: stem(track.name) });
    const { setPlaying, next, previous } = usePlayerStore.getState();
    session.setActionHandler("play", () => setPlaying(true));
    session.setActionHandler("pause", () => setPlaying(false));
    session.setActionHandler("nexttrack", next);
    session.setActionHandler("previoustrack", previous);
  }, [track]);

  if (!url) return null;
  const { progress, next, setPlaying } = usePlayerStore.getState();
  return (
    <audio
      ref={audio}
      src={url}
      onTimeUpdate={(e) => progress(e.currentTarget.currentTime, e.currentTarget.duration || 0)}
      onLoadedMetadata={(e) => progress(e.currentTarget.currentTime, e.currentTarget.duration || 0)}
      onEnded={next}
      onError={() => {
        setPlaying(false);
        toast.error("This file cannot be played", { description: track?.name });
      }}
    />
  );
}

/** What plays, in the toolbar; nothing while the queue is empty. */
export function PlayerChip() {
  const track = usePlayerStore(currentTrack);
  const playing = usePlayerStore((s) => s.playing);
  const more = usePlayerStore((s) => s.index < s.queue.length - 1);
  const { toggle, next, stop } = usePlayerStore.getState();
  if (!track) return null;
  const title = stem(track.name);
  return (
    <span className="player-chip" data-focus-keep="">
      <button type="button" aria-label={playing ? "Pause" : "Play"} onClick={toggle}>
        {playing ? <Pause size={13} fill="currentColor" /> : <Play size={13} fill="currentColor" />}
      </button>
      <Tooltip content="Open the player" placement="bottom">
        <button
          type="button"
          className="player-chip-title"
          onClick={() => {
            useMediaShelf.setState({ shelf: "audio" });
            useAetherStore.getState().setView("media");
          }}
        >
          {title}
        </button>
      </Tooltip>
      {more && (
        <button type="button" aria-label="Next song" onClick={next}>
          <SkipForward size={13} />
        </button>
      )}
      {!playing && (
        <button type="button" aria-label="Close the player" onClick={stop}>
          <X size={13} />
        </button>
      )}
    </span>
  );
}
