"use client";
// The /admin "Import all" button: runs one import batch after another (each inside Netlify's
// 30 second limit) until nothing is waiting, with a polite progress line and a Stop button. Each
// batch revalidates /admin on the server, so the drafts list updates without a manual refresh.
import { useRef, useState } from "react";

export interface ImportBatchResult {
  imported: number;
  noRecipe: number;
  failed: number;
  /** New posts still waiting after this batch. */
  remaining: number;
  /** Posts that failed in this batch ("instagram:<id>"), sent back so later batches try them last. */
  failedKeys?: string[];
  error?: string;
}

/** Stop after this many batches in a row that import nothing and skip nothing. */
const MAX_STALLED = 3;
/** A safety cap: 47 posts take about 20 to 40 batches. */
const MAX_BATCHES = 80;

type Totals = { imported: number; noRecipe: number; failed: number; remaining: number | null };

function summary(t: Totals): string {
  return `${t.imported} imported, ${t.noRecipe} with no recipe, ${t.failed} failed`;
}

export default function ImportAllButton({
  action,
}: {
  action: (tryLast: string[]) => Promise<ImportBatchResult>;
}) {
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState("");
  const stopRef = useRef(false);

  async function run() {
    stopRef.current = false;
    setRunning(true);
    const t: Totals = { imported: 0, noRecipe: 0, failed: 0, remaining: null };
    let stalled = 0;
    const failedKeys = new Set<string>();
    let end = "";
    setMessage("Importing… keep this page open.");
    try {
      for (let i = 0; i < MAX_BATCHES; i++) {
        const r = await action([...failedKeys]);
        for (const k of r.failedKeys ?? []) failedKeys.add(k);
        t.imported += r.imported;
        t.noRecipe += r.noRecipe;
        t.failed += r.failed;
        t.remaining = r.remaining;
        if (r.error) {
          end = `Stopped: ${r.error}. ${summary(t)}.`;
          break;
        }
        if (r.remaining === 0) {
          end = `All done: ${summary(t)}.`;
          break;
        }
        if (stopRef.current) {
          end = `Stopped. ${summary(t)}, ${r.remaining} still waiting.`;
          break;
        }
        stalled = r.imported + r.noRecipe === 0 ? stalled + 1 : 0;
        if (stalled >= MAX_STALLED) {
          end = `Stopped: the same posts keep failing. ${summary(t)}, ${r.remaining} still waiting. Try again later.`;
          break;
        }
        setMessage(`Importing… ${summary(t)}, ${r.remaining} still waiting. Keep this page open.`);
      }
      if (!end) end = `Paused after many rounds: ${summary(t)}, ${t.remaining ?? 0} still waiting. Press Import all to go on.`;
    } catch {
      end = `Stopped: the import could not reach the site. ${summary(t)}. Reload the page and try again.`;
    }
    setMessage(end);
    setRunning(false);
  }

  return (
    <div className="mt-3">
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          onClick={run}
          disabled={running}
          className="inline-flex min-h-11 items-center rounded-full border-2 border-copper bg-white px-6 font-semibold text-cocoa hover:bg-blush-light focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-copper disabled:opacity-60"
        >
          Import all
        </button>
        {running ? (
          <button
            type="button"
            onClick={() => {
              stopRef.current = true;
              setMessage("Stopping after this batch…");
            }}
            className="inline-flex min-h-11 items-center rounded-full border-2 border-cocoa bg-white px-6 font-semibold text-cocoa focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-copper"
          >
            Stop
          </button>
        ) : null}
      </div>
      <p role="status" aria-live="polite" className="mt-2 min-h-6">
        {message}
      </p>
    </div>
  );
}
