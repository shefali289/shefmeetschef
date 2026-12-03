import type { Metadata } from "next";
import LegalPage, { LegalLink, LegalList, LegalSection } from "@/components/legal/LegalPage";

export const metadata: Metadata = {
  title: "Terms of use",
  description: "The simple rules for using ShefMeetsChef and posting remixes.",
  alternates: { canonical: "/terms" },
};

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of use"
      intro={
        <p>
          ShefMeetsChef is my little recipe kitchen online. By using it you agree to these terms. They are short,
          I promise.
        </p>
      }
    >
      <LegalSection title="Who can sign in">
        <p>You need to be 16 or over to sign in. Please keep your sign-in to yourself.</p>
      </LegalSection>

      <LegalSection title="Your remixes">
        <p>
          Your remixes and photos stay yours. When you post a remix, you agree that I may feature it in a reel or
          share it on my Instagram and YouTube, always with credit to you. Only post photos you took yourself.
        </p>
        <p>
          If a reel has already featured your remix and you later delete your account, the reel stays up unless
          you ask: contact me and I&rsquo;ll take that reel down on request.
        </p>
      </LegalSection>

      <LegalSection title="Outside reels">
        <p>
          When you add a reel from another creator, the site keeps only the recipe facts (ingredients and steps)
          and the link to the original. It never stores or copies the video. Other cooks can&rsquo;t see these recipes: only you and Shef
          (as the site admin) can.
        </p>
      </LegalSection>

      <LegalSection title="Community rules">
        <LegalList>
          <li>Be kind. No hate, bullying or harassment.</li>
          <li>Post food you made, in photos you took.</li>
          <li>No spam, ads or links to sell things.</li>
          <li>Nothing rude, unsafe or illegal.</li>
          <li>Respect other people&rsquo;s privacy: no faces or personal details without their okay.</li>
        </LegalList>
        <p>
          I may hide a remix that breaks these rules, and ban an account that keeps breaking them.
        </p>
      </LegalSection>

      <LegalSection title="Takedowns">
        <p>
          If something on the site is yours and you want it taken down, or it breaks the rules,{" "}
          <LegalLink href="/contact">contact me</LegalLink> with the page link and what is wrong. I hide content
          straight away while I look into it, and reply within 5 working days.
        </p>
      </LegalSection>

      <LegalSection title="The recipes">
        <p>
          Recipes are shared for home cooking, with love, but without any promise. Please read the{" "}
          <LegalLink href="/disclaimer">food and health disclaimer</LegalLink>.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
