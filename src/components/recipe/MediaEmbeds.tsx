"use client";

import { useEffect, useRef, useState } from "react";
import { instagramEmbedUrl, youtubeEmbedId } from "@/lib/embed";

export interface MediaEmbedsProps {
  title: string;
  reelUrl: string | null;
  youtubeUrl: string | null;
}

// No allow-top-navigation: embeds cannot redirect the page.
const SANDBOX =
  "allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-presentation";

const INSTAGRAM_BOX = "mx-auto h-[620px] w-full max-w-[400px] rounded-xl";
const YOUTUBE_BOX = "aspect-video w-full rounded-xl";

interface EmbedProps {
  /** Shown as "Play the <label>: <title>" on the button and "<Label>: <title>" on the iframe. */
  label: "Instagram reel" | "YouTube video";
  site: "Instagram" | "YouTube";
  title: string;
  src: string;
  box: string;
  frameClass: string;
  allow?: string;
}

/**
 * Click-to-load embed: nothing from the third party loads until the visitor presses play.
 * The placeholder keeps the iframe's size, and focus moves to the iframe once it appears.
 */
function ClickToLoadEmbed({ label, site, title, src, box, frameClass, allow }: EmbedProps) {
  const [playing, setPlaying] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    if (playing) frame.current?.focus();
  }, [playing]);

  if (playing) {
    return (
      <iframe
        ref={frame}
        src={src}
        title={`${label}: ${title}`}
        allow={allow}
        sandbox={SANDBOX}
        referrerPolicy="strict-origin-when-cross-origin"
        allowFullScreen
        className={`${box} ${frameClass}`}
      />
    );
  }

  return (
    <div
      className={`${box} flex flex-col items-center justify-center gap-3 bg-peach-light p-6 text-center ring-1 ring-cocoa/10`}
    >
      <button
        type="button"
        onClick={() => setPlaying(true)}
        className="inline-flex min-h-11 items-center gap-2 rounded-full bg-copper px-6 py-2 font-semibold text-white shadow-soft hover:bg-copper-dark focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-copper"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="h-5 w-5" fill="currentColor">
          <path d="M8 5v14l11-7z" />
        </svg>
        <span>{`Play the ${label}: ${title}`}</span>
      </button>
      <p className="max-w-xs text-sm text-cocoa">
        Playing loads content from {site}, which may set cookies.
      </p>
    </div>
  );
}

/** Instagram and YouTube players, built only from parsed, allow-listed ids, loaded on click. */
export default function MediaEmbeds({ title, reelUrl, youtubeUrl }: MediaEmbedsProps) {
  const instagram = reelUrl ? instagramEmbedUrl(reelUrl) : null;
  const youtubeId = youtubeUrl ? youtubeEmbedId(youtubeUrl) : null;
  if (!instagram && !youtubeId) return null;

  return (
    <div className="grid gap-4 md:grid-cols-2">
      {instagram && (
        <ClickToLoadEmbed
          label="Instagram reel"
          site="Instagram"
          title={title}
          src={instagram}
          box={INSTAGRAM_BOX}
          frameClass="border border-cocoa/10 bg-white"
        />
      )}
      {youtubeId && (
        <ClickToLoadEmbed
          label="YouTube video"
          site="YouTube"
          title={title}
          src={`https://www.youtube-nocookie.com/embed/${youtubeId}`}
          box={YOUTUBE_BOX}
          frameClass="bg-cocoa"
          allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
        />
      )}
    </div>
  );
}
