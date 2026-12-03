"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { announce } from "@/components/cookbook/CookbookAnnouncer";

export interface ShareButtonProps {
  /** Absolute link to the page being shared. */
  url: string;
  /** Title for the share sheet. */
  title: string;
  /** Same-origin path of the 1080x1920 story PNG, e.g. /recipes/<slug>/story. */
  storyUrl: string;
  /**
   * When to fetch the story PNG (only where the browser can share files): "mount" for a single
   * recipe or remix page, "intent" (pointer over or focus on Share) for lists of cards.
   */
  preload?: "mount" | "intent";
  /**
   * Where "Link copied" is said: its own status region (default), or the page's one
   * (CookbookAnnouncer) where the page already has one next to the button, e.g. the owner's cards.
   */
  liveRegion?: "own" | "page";
}

const pill =
  "press inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-4 py-2 font-bold shadow-soft focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-cocoa";

/** "masala-chai-story.png" for /recipes/masala-chai/story. */
function storyFileName(storyUrl: string): string {
  const parts = storyUrl.split("/").filter(Boolean);
  return `${parts.at(-2) ?? "shefmeetschef"}-story.png`;
}

const isAbort = (e: unknown) => e instanceof DOMException && e.name === "AbortError";

/**
 * Shares the story image (where the browser can share files), else the link, else copies the
 * link. Always offers the story image as a download too.
 *
 * Safari only allows navigator.share inside the tap itself, so the story file is fetched before
 * the tap and nothing is awaited between the tap and navigator.share().
 */
export default function ShareButton({ url, title, storyUrl, preload = "mount", liveRegion = "own" }: ShareButtonProps) {
  const [message, setOwnMessage] = useState("");
  const setMessage = useCallback(
    (text: string) => (liveRegion === "page" ? text && announce(text) : setOwnMessage(text)),
    [liveRegion],
  );
  const [showLink, setShowLink] = useState(false);
  const story = useRef<File | null>(null);
  const started = useRef(false);

  const preloadStory = useCallback(() => {
    if (started.current || typeof navigator.canShare !== "function") return;
    started.current = true;
    fetch(storyUrl)
      .then(async (res) => {
        if (res.ok) story.current = new File([await res.blob()], storyFileName(storyUrl), { type: "image/png" });
      })
      .catch(() => {
        // No story file: the link is shared instead.
      });
  }, [storyUrl]);

  useEffect(() => {
    if (preload === "mount") preloadStory();
  }, [preload, preloadStory]);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url);
      setMessage("Link copied");
    } catch {
      setMessage("Could not copy the link. Copy it from here:");
      setShowLink(true);
    }
  }

  function share() {
    setMessage("");
    setShowLink(false);
    if (typeof navigator.share !== "function") {
      void copyLink();
      return;
    }
    const file = story.current;
    const files = file && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] }) ? [file] : null;
    // Called straight away, inside the tap. Closing the share sheet is not an error.
    navigator.share(files ? { files, title, url } : { title, url }).catch((e: unknown) => {
      if (!isAbort(e)) void copyLink();
    });
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={share}
        onPointerEnter={preloadStory}
        onFocus={preloadStory}
        className={`${pill} bg-copper text-white hover:bg-copper-dark`}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 3v12M7 8l5-5 5 5M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" />
        </svg>
        Share<span className="sr-only"> {title}</span>
      </button>
      <a href={storyUrl} download={storyFileName(storyUrl)} className={`${pill} bg-white text-copper-ink ring-2 ring-copper hover:bg-blush-light`}>
        Download story image<span className="sr-only"> for {title}</span>
      </a>
      {liveRegion === "own" && (
        <p role="status" className="w-full font-sans font-semibold text-herb">
          {message}
        </p>
      )}
      {showLink && <p className="w-full font-sans break-all text-cocoa select-all">{url}</p>}
    </div>
  );
}
