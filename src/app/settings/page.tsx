import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getUserAndProfile } from "@/lib/auth/session";
import { accountDeletionConfigured } from "@/lib/supabase/service-account";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { primaryButton } from "@/components/cookbook/styles";
import DeleteAccountForm from "./DeleteAccountForm";

export const metadata: Metadata = { title: "Settings", robots: { index: false } };

const card = "rounded-[1.5rem] bg-white p-5 shadow-soft ring-1 ring-cocoa/10";
const textLink =
  "font-bold text-copper underline underline-offset-2 hover:text-copper-dark focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-copper";

/** Download or delete everything about you. Signed in only. */
export default async function SettingsPage() {
  const supabase = await createSupabaseServerClient();

  let content: React.ReactNode;
  if (!supabase) {
    content = <p className={`${card} font-semibold`}>Sorry, accounts are not set up yet, so there is nothing to manage here.</p>;
  } else {
    const found = await getUserAndProfile(supabase);
    if (!found) redirect("/sign-in?next=%2Fsettings");
    const isAdmin = found.profile?.is_admin === true;

    let deletion: React.ReactNode;
    if (isAdmin) {
      deletion = (
        <p>
          Admins can&rsquo;t delete their account here, so the site always has someone looking after it. Please{" "}
          <Link href="/contact" className={textLink}>
            get in touch
          </Link>{" "}
          if you need it deleted.
        </p>
      );
    } else if (!accountDeletionConfigured()) {
      deletion = (
        <p>
          Account deletion is not set up yet. Please{" "}
          <Link href="/contact" className={textLink}>
            get in touch
          </Link>{" "}
          and I&rsquo;ll delete it for you.
        </p>
      );
    } else {
      deletion = <DeleteAccountForm />;
    }

    content = (
      <div className="space-y-6">
        <section aria-labelledby="download-heading" className={card}>
          <h2 id="download-heading" className="text-2xl font-extrabold">
            Your data
          </h2>
          <p className="mt-2">
            Download everything kept about you as a JSON file: your profile, saves, folders, outside reels,
            remixes, likes, reports and usage. Photo links in it work for one hour.
          </p>
          <a href="/settings/export" className={`${primaryButton} mt-4`}>
            Download my data
          </a>
        </section>
        <section aria-labelledby="delete-heading" className={card}>
          <h2 id="delete-heading" className="text-2xl font-extrabold">
            Delete your account
          </h2>
          <div className="mt-2 space-y-3">
            <p>This removes your account, saves, folders, outside reels, remixes and photos for good.</p>
            {deletion}
          </div>
        </section>
      </div>
    );
  }

  return (
    <main id="main" className="mx-auto max-w-2xl px-4 pt-8 pb-16 text-cocoa">
      <p className="font-hand text-2xl text-herb">your kitchen, your data</p>
      <h1 className="mt-1 mb-6 text-4xl font-extrabold">
        <span className="brush">Settings</span>
      </h1>
      {content}
    </main>
  );
}
