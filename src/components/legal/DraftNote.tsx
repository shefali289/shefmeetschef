import { LEGAL_REVIEWED, LEGAL_UPDATED } from "@/lib/legal";

/** "Draft, not yet reviewed" note, shown until Shefali sets LEGAL_REVIEWED. */
export default function DraftNote() {
  if (LEGAL_REVIEWED) {
    return <p className="mt-3 text-sm font-semibold text-cocoa-soft">Last updated {LEGAL_UPDATED}.</p>;
  }
  return (
    <p className="mt-4 rounded-2xl border-2 border-copper/40 bg-white p-3 text-sm font-semibold text-cocoa">
      Draft, not yet reviewed. Last updated {LEGAL_UPDATED}. This is written in plain words and is not legal
      advice.
    </p>
  );
}
