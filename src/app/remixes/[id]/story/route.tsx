import { loadPublicRemix } from "@/lib/remix/feed";
import { remixStoryText } from "@/lib/share/story";
import { storyImageResponse, storyPhoto, withoutQuery } from "@/lib/share/story-card";
import { createPublicSupabaseClient } from "@/lib/supabase/public";

/**
 * The 1080x1920 story image for an approved remix. Read and signed with the cookie-free public
 * client (remix_feed and storage RLS show approved remixes only). Never the changes text.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const redirect = withoutQuery(request);
  if (redirect) return redirect;
  const supabase = createPublicSupabaseClient();
  const remix = supabase ? await loadPublicRemix(supabase, (await params).id) : null;
  if (!remix) return new Response("Not found", { status: 404 });
  return storyImageResponse(
    remixStoryText(remix),
    await storyPhoto(remix.photoUrl),
    "public, max-age=0, s-maxage=300, stale-while-revalidate=60",
  );
}
