import type { Metadata } from "next";
import LegalPage, { LegalLink, LegalList, LegalSection } from "@/components/legal/LegalPage";

export const metadata: Metadata = {
  title: "Data deletion",
  description: "How to delete your ShefMeetsChef account and everything in it.",
  alternates: { canonical: "/data-deletion" },
};

export default function DataDeletionPage() {
  return (
    <LegalPage
      title="Data deletion"
      intro={<p>You can delete your account and everything in it whenever you like.</p>}
    >
      <LegalSection title="How to delete your data">
        <LegalList>
          <li>
            Signed in? Open <LegalLink href="/settings">Settings</LegalLink> and choose Delete my account.
          </li>
          <li>
            Or <LegalLink href="/contact">contact me</LegalLink> and tell me the email you sign in with, by email or
            message, and I&rsquo;ll delete it for you within 5 working days.
          </li>
        </LegalList>
      </LegalSection>

      <LegalSection title="What is removed">
        <p>
          Your profile, saves, folders, outside reels, remixes and their photos, likes, reports and usage counts
          are all deleted, and then your sign-in. Encrypted database backups are kept for 30 days and then
          removed.
        </p>
      </LegalSection>

      <LegalSection title="About Instagram">
        <p>
          Visitors never sign in with Instagram. The site&rsquo;s Instagram connection only reads Shef&rsquo;s own
          posts to turn them into recipes, so it holds no data about you.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
