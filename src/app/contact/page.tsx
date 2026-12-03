import type { Metadata } from "next";
import LegalPage, { LegalSection } from "@/components/legal/LegalPage";
import { contactEmail } from "@/lib/legal";
import { INSTAGRAM_URL } from "@/lib/social";

export const metadata: Metadata = {
  title: "Contact and takedowns",
  description: "How to reach Shef about takedowns, privacy requests and anything else.",
  alternates: { canonical: "/contact" },
};

const linkClass =
  "inline-flex min-h-11 items-center font-bold text-copper underline underline-offset-2 hover:text-copper-dark focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-copper";

export default function ContactPage() {
  const email = contactEmail();
  return (
    <LegalPage
      title="Contact and takedowns"
      intro={<p>Questions, takedown requests or privacy requests: I read every one.</p>}
    >
      <LegalSection title="How to reach me">
        {email ? (
          <p>
            Email{" "}
            <a href={`mailto:${email}`} className={linkClass}>
              {email}
            </a>{" "}
            for takedowns and privacy requests.
          </p>
        ) : (
          <p>
            For takedowns and privacy requests, message @shefmeetschef on{" "}
            <a href={INSTAGRAM_URL} target="_blank" rel="noopener noreferrer" className={linkClass}>
              Instagram (opens in new tab)
            </a>
            .
          </p>
        )}
      </LegalSection>

      <LegalSection title="Takedowns">
        <p>
          Tell me the page link and what is wrong. I hide the content straight away while I look into it, and
          reply within 5 working days.
        </p>
      </LegalSection>

      <LegalSection title="Privacy requests">
        <p>
          You can download or delete your own data any time in Settings. For anything else, such as correcting
          your details, get in touch the same way and I&rsquo;ll reply within 5 working days.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
