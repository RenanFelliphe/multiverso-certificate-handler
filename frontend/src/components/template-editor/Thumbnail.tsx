"use client";

// Thumbnails of uploaded images, for lists (the logo library): the small
// WEBP copy the API makes (≈10–20 KB, against the original's MB), fetched
// only once the picture comes near the screen, a few at a time. Each one is
// kept for the session (object URL), so going back to a group shows it at
// once. Pictures that leave the screen keep theirs: they are small.

import { useEffect, useRef, useState } from "react";
import { assetThumbnailBytes } from "@/lib/templates";
import { Spinner } from "@/components/ui";

/** Requests at the same time: the rest wait their turn. */
const PARALLEL = 6;
/** How far outside the scrolled area a picture starts loading (px). */
const AHEAD = "300px";

const cache = new Map<string, string>();
const pending = new Map<string, Promise<string>>();
const queue: (() => void)[] = [];
let running = 0;

function next() {
  while (running < PARALLEL && queue.length > 0) {
    running++;
    queue.shift()!();
  }
}

function load(id: string): Promise<string> {
  const known = pending.get(id);
  if (known) return known;
  const promise = new Promise<string>((resolve, reject) => {
    queue.push(() => {
      assetThumbnailBytes(id)
        .then((blob) => {
          const url = URL.createObjectURL(blob);
          cache.set(id, url);
          resolve(url);
        })
        .catch((err: Error) => {
          // a failure can be tried again (next time it shows up)
          pending.delete(id);
          reject(err);
        })
        .finally(() => {
          running--;
          next();
        });
    });
    next();
  });
  pending.set(id, promise);
  return promise;
}

export function Thumbnail({ assetId, alt, className }: { assetId: string; alt: string; className?: string }) {
  const [url, setUrl] = useState(() => cache.get(assetId) ?? null);
  const [failed, setFailed] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (cache.has(assetId)) return;
    const el = ref.current;
    if (!el) return;
    let alive = true;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        observer.disconnect();
        load(assetId).then(
          (u) => alive && setUrl(u),
          () => alive && setFailed(true)
        );
      },
      { rootMargin: AHEAD }
    );
    observer.observe(el);
    return () => {
      alive = false;
      observer.disconnect();
    };
  }, [assetId]);

  // the same card showing another image (a logo replaced): start over
  const [shownId, setShownId] = useState(assetId);
  if (shownId !== assetId) {
    setShownId(assetId);
    setUrl(cache.get(assetId) ?? null);
    setFailed(false);
  }

  if (url) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt={alt} draggable={false} className={className} />;
  }
  return (
    <span ref={ref} className="flex h-full w-full items-center justify-center" title={failed ? "Não foi possível carregar a miniatura" : undefined}>
      {failed ? <span className="text-[11px] text-ink-400">sem prévia</span> : <Spinner />}
    </span>
  );
}
