import type { Metadata } from "next";
import LegalPage, { LegalLink, LegalList, LegalSection } from "@/components/legal/LegalPage";

export const metadata: Metadata = {
  title: "Privacy policy",
  description: "What ShefMeetsChef keeps about you, where it lives, and how to download or delete it.",
  alternates: { canonical: "/privacy" },
};

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy policy"
      intro={
        <p>
          Kia ora! I&rsquo;m Shef, and this is how I look after your information on ShefMeetsChef. I keep as
          little as I can, only so the site works for you, and I never sell it.
        </p>
      }
    >
      <LegalSection title="What I keep, and why">
        <p>You can browse every recipe without an account. If you sign in, I keep:</p>
        <LegalList>
          <li>Your email address and name, so you can sign in and so your remixes show who made them.</li>
          <li>Your avatar and diet preferences, if you add them, to personalise the site for you.</li>
          <li>Your saved recipes and cookbook folders, so they are there next time.</li>
          <li>Outside reels you add, as the recipe facts and the link, so you can cook from them.</li>
          <li>Your remixes, their photos and any likes or reports you make, to run the remix gallery.</li>
          <li>Your Ask Shef questions count and other usage counts, to keep the free limits fair.</li>
        </LegalList>
        <p>I keep it until you delete your account.</p>
        <p>
          As the site admin, I (Shef) can see your outside reels, remixes and photos, including remixes waiting for a
          check, so I can keep the site safe.
        </p>
      </LegalSection>

      <LegalSection title="Where it lives">
        <LegalList>
          <li>
            <strong>Supabase</strong> stores the database, sign-in and photos, in Sydney, Australia.
          </li>
          <li>
            <strong>Google Gemini</strong> answers Ask Shef questions, reads reel captions and checks remix photos
            before they go live. It runs in the United States (US). The site uses Gemini&rsquo;s free tier, and on the free
            tier Google may use what is sent to it to improve its products, and people at Google may review it.
            Please don&rsquo;t put private details in questions or photos.
          </li>
          <li>
            <strong>Netlify</strong> hosts the website. Its servers run in the United States.
          </li>
          <li>
            <strong>Cloudflare</strong> counts visits to public pages (Web Analytics) and checks that you are not a
            bot (Turnstile).
          </li>
          <li>
            <strong>Sentry</strong> receives error reports so I can fix bugs. Emails and tokens are removed before
            they are sent.
          </li>
          <li>
            <strong>GitHub</strong> stores the encrypted database backups, in the United States (US).
          </li>
        </LegalList>
      </LegalSection>

      <LegalSection title="Cookies">
        <p>
          The analytics are cookieless, so there is no cookie banner. The only cookies I set are for signing
          in, to keep you signed in.
        </p>
        <p>
          Some recipes show my Instagram reels and YouTube videos, but nothing loads from Instagram or YouTube
          until you press play. When you play an embedded reel or video, it loads content from Instagram or
          YouTube, which may set their own cookies.
        </p>
      </LegalSection>

      <LegalSection title="Age">
        <p>You need to be 16 or over to sign in and post remixes.</p>
      </LegalSection>

      <LegalSection title="Download or delete your data">
        <p>
          In <LegalLink href="/settings">Settings</LegalLink> you can download everything I keep about you, or
          delete your account. Deleting removes your saves, folders, outside reels, remixes and photos straight
          away. Encrypted backups of the database are kept for 30 days, so a deleted account is fully gone from
          backups after 30 days.
        </p>
      </LegalSection>

      <LegalSection title="Your rights">
        <p>
          Under the New Zealand Privacy Act 2020 you can ask to see or correct what I hold about you. If you live
          in Europe or the UK, the GDPR also gives you the right to access, correct, delete or move your data, and
          to object. To ask, <LegalLink href="/contact">get in touch</LegalLink>. If you are not happy with my
          answer, you can complain to the NZ Privacy Commissioner (privacy.org.nz) or your local data
          protection authority.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
