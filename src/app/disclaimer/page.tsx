import type { Metadata } from "next";
import LegalPage, { LegalList, LegalSection } from "@/components/legal/LegalPage";

export const metadata: Metadata = {
  title: "Food and health disclaimer",
  description: "Allergies, health and AI answers: please cook with care.",
  alternates: { canonical: "/disclaimer" },
};

export default function DisclaimerPage() {
  return (
    <LegalPage
      title="Food and health disclaimer"
      intro={<p>I love sharing my recipes, and I want you to cook them safely.</p>}
    >
      <LegalSection title="Allergies">
        <p>
          Allergen tags and diet labels are a helpful guide, not a promise. Always check the labels on every
          ingredient you buy, because brands change what goes into their food.
        </p>
      </LegalSection>

      <LegalSection title="Health">
        <p>
          I&rsquo;m a home cook, not a doctor or dietitian. Nothing here is medical advice. If you have a health
          condition, are pregnant or are cooking for someone with special needs, please ask a health
          professional.
        </p>
      </LegalSection>

      <LegalSection title="AI answers">
        <LegalList>
          <li>Ask Shef answers, reel recipes and photo checks are made by AI (Google Gemini).</li>
          <li>AI answers can be wrong, so use your own judgement, especially with allergies.</li>
        </LegalList>
      </LegalSection>
    </LegalPage>
  );
}
