import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import RecipePlaceholder from "@/components/recipe/RecipePlaceholder";
import ShareButton from "@/components/share/ShareButton";
import { loadPublicRemix } from "@/lib/remix/feed";
import { REMIX_NOT_CONFIGURED } from "@/lib/remix/status";
import { siteUrl } from "@/lib/site";
import { createPublicSupabaseClient } from "@/lib/supabase/public";

type Props = { params: Promise<{ id: string }> };

// Remix pages are shareable but never indexed (and never in the sitemap).
const NOINDEX = { index: false, follow: true } as const;

/**
 * One approved remix, read with the cookie-free public client so a remix that is not public is a
 * 404 for everyone, its author included. Undefined when Supabase is not set up.
 */
const loadRemix = cache(async (id: string) => {
  const supabase = createPublicSupabaseClient();
  if (!supabase) return undefined;
  return loadPublicRemix(supabase, id);
});

const remixTitle = (r: { authorName: string; recipeTitle: string }) => `${r.authorName}'s remix of ${r.recipeTitle}`;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const remix = await loadRemix((await params).id);
  return { title: remix ? remixTitle(remix) : "Remix", robots: NOINDEX };
}

export default async function RemixPage({ params }: Props) {
  const { id } = await params;
  const remix = await loadRemix(id);
  if (remix === null) notFound();

  if (!remix) {
    return (
      <main id="main" className="mx-auto max-w-3xl px-4 pt-8 pb-16">
        <h1 className="text-4xl font-extrabold text-cocoa">
          <span className="brush">Remix</span>
        </h1>
        <p className="mt-6 rounded-2xl bg-white p-5 font-semibold ring-1 ring-cocoa/10">{REMIX_NOT_CONFIGURED}</p>
      </main>
    );
  }

  const title = remixTitle(remix);
  return (
    <main id="main" className="mx-auto max-w-3xl px-4 pt-8 pb-16">
      <article className="animate-fade-up overflow-hidden rounded-[1.75rem] bg-white shadow-soft ring-1 ring-cocoa/10">
        {remix.photoUrl ? (
          // Short-lived signed URL: a plain img, so it is not cached by the image optimiser.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={remix.photoUrl} alt={title} className="aspect-square w-full object-cover" />
        ) : (
          <RecipePlaceholder className="aspect-square w-full" />
        )}
        <div className="space-y-4 p-5 sm:p-8">
          <p className="font-hand text-2xl text-herb">made in a home kitchen</p>
          <h1 className="text-3xl font-extrabold break-words text-cocoa">
            {remix.authorName}&rsquo;s remix of{" "}
            <Link
              href={`/recipes/${remix.recipeSlug}`}
              className="font-script text-4xl font-normal text-copper-ink underline underline-offset-4 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-copper"
            >
              {remix.recipeTitle}
            </Link>
          </h1>
          <p className="leading-relaxed break-words whitespace-pre-line text-cocoa">{remix.changes}</p>
          <ShareButton url={`${siteUrl()}/remixes/${remix.id}`} title={title} storyUrl={`/remixes/${remix.id}/story`} />
          <p>
            <Link
              href={`/remixes?recipe=${remix.recipeSlug}`}
              className="press inline-flex min-h-11 items-center font-bold text-copper-ink underline underline-offset-4 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-copper"
            >
              More remixes of {remix.recipeTitle}
            </Link>
          </p>
        </div>
      </article>
    </main>
  );
}
