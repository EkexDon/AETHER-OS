import { useEffect, useRef, useState } from "react";
import type { FileEntry } from "../../types";
import { mediaUrl } from "../../lib/ipc";
import { FileIcon } from "./FileIcon";

/** Larger pictures keep their icon: loading them would stall the list. */
const MAX_BYTES = 40_000_000;

/** A picture as its own icon; read once it comes into view. */
export function Thumb({ entry, size, fill }: { entry: FileEntry; size?: number; fill?: boolean }) {
  const box = useRef<HTMLSpanElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el || entry.size > MAX_BYTES) return;
    let alive = true;
    const load = () => void mediaUrl(entry.path).then((u) => alive && setUrl(u)).catch(() => undefined);
    if (typeof IntersectionObserver === "undefined") {
      load();
      return () => {
        alive = false;
      };
    }
    const observer = new IntersectionObserver(
      (hits) => {
        if (!hits.some((h) => h.isIntersecting)) return;
        observer.disconnect();
        load();
      },
      { rootMargin: "300px" }
    );
    observer.observe(el);
    return () => {
      alive = false;
      observer.disconnect();
    };
  }, [entry.path, entry.size]);
  return (
    <span ref={box} className={fill ? "thumb is-filling" : "thumb"} style={size ? { width: size, height: size } : undefined}>
      {url ? <img src={url} alt="" loading="lazy" decoding="async" onError={() => setUrl(null)} /> : <FileIcon kind={entry.kind} name={entry.name} size={size ?? 56} />}
    </span>
  );
}
