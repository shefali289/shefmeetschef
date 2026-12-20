"use server";

import * as Sentry from "@sentry/nextjs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { adminSignInPath } from "@/lib/auth/admin-sign-in";
import { NotSignedInError } from "@/lib/auth/require-admin";
import { requireAdminClient } from "@/lib/auth/session";
import { parseDraftForm, type DraftFormState } from "@/lib/draft-form";
import { copyCoverToStorage } from "@/lib/import/copy-cover";
import { parseCaption } from "@/lib/import/gemini-parser";
import { geminiFetch } from "@/lib/monitoring/gemini-usage";
import { serverOptions } from "@/lib/monitoring/sentry-options";
import { fetchInstagramMedia } from "@/lib/import/instagram";
import { getInstagramAccessToken } from "@/lib/cron/instagram-token-store";
import { importStore, INSTAGRAM_IMPORT_LIMIT } from "@/lib/import/import-store";
import { importKey, parseImportKeys, runImport } from "@/lib/import/run-import";
import { fetchYouTubeUploads } from "@/lib/import/youtube";
import { supabaseConfig } from "@/lib/supabase/config";
import type { ImportBatchResult } from "./ImportAllButton";
import type { SentryTestState } from "./SentryTestButton";
import { writeLastImportCookie, type LastImportInput } from "./last-import";

function revalidateRecipes() {
  revalidatePath("/");
  revalidatePath("/recipes");
  revalidatePath("/recipes/[slug]", "page");
  revalidatePath("/admin", "layout");
}

/** The admin's own client (RLS applies). Signed-out visitors go to sign-in; others get an error. */
async function adminClientOr(returnTo: string): Promise<SupabaseClient> {
  try {
    return (await requireAdminClient()).supabase;
  } catch (e) {
    if (e instanceof NotSignedInError && supabaseConfig()) redirect(adminSignInPath(returnTo));
    throw e;
  }
}

/** One import run with the admin's client (RLS applies); never throws. Saves the result cookie. */
async function runAdminImport(supabase: SupabaseClient, tryLast: string[] = []): Promise<LastImportInput> {
  const at = new Date().toISOString();
  let result: LastImportInput;
  try {
    const geminiKey = process.env.GEMINI_API_KEY;
    // The stored (refreshed) token, else INSTAGRAM_ACCESS_TOKEN.
    const igToken = await getInstagramAccessToken();
    const ytKey = process.env.YOUTUBE_API_KEY;
    const ytChannel = process.env.YOUTUBE_CHANNEL_ID;
    if (!geminiKey) throw new Error("GEMINI_API_KEY is not set");
    if (!igToken && !(ytKey && ytChannel)) throw new Error("No Instagram or YouTube keys are set");

    const summary = await runImport({
      fetchInstagram: igToken
        ? () =>
            fetchInstagramMedia({
              accessToken: igToken,
              igUserId: process.env.INSTAGRAM_USER_ID?.trim() || undefined,
              fetch,
              limit: INSTAGRAM_IMPORT_LIMIT,
            })
        : async () => [],
      fetchYouTube:
        ytKey && ytChannel
          ? () => fetchYouTubeUploads({ apiKey: ytKey, channelId: ytChannel, fetch })
          : undefined,
      parseCaption: (caption) => parseCaption(caption, { apiKey: geminiKey, fetch: geminiFetch }),
      ...importStore(supabase),
      tryLast,
    });
    result = { at, ...summary };
  } catch (e) {
    result = {
      at,
      imported: 0,
      skipped: 0,
      noRecipe: [],
      failed: [],
      error: e instanceof Error ? e.message : "Import failed",
    };
  }

  writeLastImportCookie(await cookies(), result);
  revalidateRecipes();
  return result;
}

/** Imports new Instagram and YouTube posts as drafts. Uses the admin's session, so RLS applies. */
export async function importNow(): Promise<void> {
  const supabase = await adminClientOr("/admin");
  await runAdminImport(supabase);
}

/**
 * One batch for the /admin "Import all" button, which calls it until nothing is waiting. Admins
 * only, checked first. Returns counts and the keys of failed posts ("instagram:<id>"), which the
 * button sends back as tryLast so later batches parse them after the others.
 */
export async function importBatch(tryLast?: unknown): Promise<ImportBatchResult> {
  const supabase = await adminClientOr("/admin");
  const r = await runAdminImport(supabase, parseImportKeys(tryLast));
  return {
    imported: r.imported,
    noRecipe: r.noRecipe.length,
    failed: r.failed.length,
    failedKeys: r.failed.map(importKey),
    remaining: r.remaining ?? 0,
    ...(r.error ? { error: r.error } : {}),
  };
}

/**
 * useActionState action for the /admin "Send a test error" button: proves Sentry receives server
 * events. Admins only, checked here on the server first. "off" when SENTRY_DSN is not set. The
 * event names no person, and nothing touches the database.
 */
export async function sendSentryTest(_prev?: SentryTestState, _formData?: FormData): Promise<"sent" | "off"> {
  await adminClientOr("/admin");
  if (!serverOptions()) return "off";
  Sentry.captureMessage("Sentry test from /admin (not a real error)", "info");
  // A serverless function may stop as soon as the action returns, so send the event first.
  await Sentry.flush(2000);
  return "sent";
}

function onSupabaseStorage(url: string): boolean {
  const config = supabaseConfig();
  if (!config) return false;
  try {
    return new URL(url).host === new URL(config.url).host;
  } catch {
    return false;
  }
}

/** Copies an outside cover into recipe-images with the admin's client; null if that fails. */
async function storedCover(supabase: SupabaseClient, url: string, slug: string): Promise<string | null> {
  return copyCoverToStorage({
    url,
    slug,
    fetch,
    upload: async ({ bucket, path, body, contentType }) => {
      const storage = supabase.storage.from(bucket);
      const { error } = await storage.upload(path, body, { contentType, upsert: true });
      if (error) throw new Error(error.message);
      return storage.getPublicUrl(path).data.publicUrl;
    },
  });
}

/**
 * useActionState action for DraftForm. Saves the edited fields; with intent "publish" it also
 * copies the cover into Storage and goes live (keeping published_at if it is already live).
 * Bad input returns {errors}; success redirects.
 */
export async function updateDraft(_prev: DraftFormState, formData: FormData): Promise<DraftFormState> {
  const rawId = formData.get("id");
  const supabase = await adminClientOr(`/admin/recipes/${typeof rawId === "string" ? rawId : ""}`);

  const parsed = parseDraftForm(formData);
  if (!parsed.success) return { errors: parsed.errors };
  const { id, intent, ...fields } = parsed.data;

  const { data: current, error: readError } = await supabase
    .from("recipes")
    .select("slug, status, published_at, cover_image_url")
    .eq("id", id)
    .maybeSingle<{ slug: string; status: string; published_at: string | null; cover_image_url: string | null }>();
  if (readError) return { errors: { form: `Could not load the recipe: ${readError.message}` } };
  if (!current) return { errors: { form: "This recipe no longer exists." } };

  const update: Record<string, unknown> = { ...fields };
  let coverLost = false;
  if (intent === "publish" && current.cover_image_url && !onSupabaseStorage(current.cover_image_url)) {
    // Social CDN links expire, so publish with a copy in Storage (or no cover rather than a broken one).
    update.cover_image_url = await storedCover(supabase, current.cover_image_url, current.slug);
    coverLost = update.cover_image_url === null;
  }

  const { error } = await supabase.from("recipes").update(update).eq("id", id);
  if (error) return { errors: { form: `Could not save: ${error.message}` } };

  if (intent === "publish" && current.status !== "live") {
    // Only a draft gets a new published_at; the status filter keeps a racing publish from moving it.
    const { error: publishError } = await supabase
      .from("recipes")
      .update({ status: "live", published_at: new Date().toISOString() })
      .eq("id", id)
      .eq("status", "draft");
    if (publishError) return { errors: { form: `Could not publish: ${publishError.message}` } };
  }

  revalidateRecipes();
  if (intent !== "publish") redirect(`/admin/recipes/${id}?saved=1`);
  redirect(coverLost ? "/admin?published=1&cover=0" : "/admin?published=1");
}
