import Link from "next/link";
import DraftNote from "./DraftNote";

/** Shared look for the legal pages: one h1, the draft note, then readable sections. */
export default function LegalPage({
  title,
  intro,
  children,
}: {
  title: string;
  intro: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <main id="main" className="mx-auto max-w-3xl px-4 pt-8 pb-16 text-cocoa">
      <p className="font-hand text-2xl text-herb">the small print, kept small</p>
      <h1 className="mt-1 text-4xl font-extrabold">
        <span className="brush">{title}</span>
      </h1>
      <DraftNote />
      <div className="mt-6 text-lg">{intro}</div>
      <div className="mt-8 space-y-8">{children}</div>
    </main>
  );
}

/** A titled section of a legal page. */
export function LegalSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-2xl font-extrabold">{title}</h2>
      {children}
    </section>
  );
}

/** Bulleted list with brand spacing. */
export function LegalList({ children }: { children: React.ReactNode }) {
  return <ul className="list-disc space-y-2 pl-6">{children}</ul>;
}

/** An underlined internal link inside legal text. */
export function LegalLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className="font-bold text-copper underline underline-offset-2 hover:text-copper-dark focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-copper"
    >
      {children}
    </Link>
  );
}
