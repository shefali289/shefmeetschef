import { getRecipeBySlug } from "@/lib/recipes";
import { recipeStoryText } from "@/lib/share/story";
import { storyImageResponse, storyPhoto, withoutQuery } from "@/lib/share/story-card";

/**
 * The 1080x1920 story image for a live Shef recipe. Read with the cookie-free public loader, so it
 * is the same for everyone and can be cached publicly. Anything else is 404.
 */
export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }): Promise<Response> {
  const redirect = withoutQuery(request);
  if (redirect) return redirect;
  const recipe = await getRecipeBySlug((await params).slug);
  if (!recipe || recipe.source !== "shef" || recipe.status !== "live") {
    return new Response("Not found", { status: 404 });
  }
  return storyImageResponse(
    recipeStoryText(recipe),
    await storyPhoto(recipe.cover_image_url),
    "public, max-age=0, s-maxage=3600, stale-while-revalidate=3600",
  );
}
