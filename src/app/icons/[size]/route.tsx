import { ImageResponse } from "next/og";
import { COCOA, CREAM } from "@/lib/pwa/brand";

const SIZES = ["192", "512"];

export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return SIZES.map((size) => ({ size }));
}

/**
 * App icon: a cream "S" and heart monogram on cocoa. Full bleed, with the mark inside the central
 * safe zone, so the 512 also works as a maskable icon.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ size: string }> }): Promise<Response> {
  const { size } = await params;
  if (!SIZES.includes(size)) return new Response("Not found", { status: 404 });
  const px = Number(size);
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: COCOA,
        }}
      >
        <svg width={px * 0.6} height={px * 0.6} viewBox="0 0 100 100">
          {/* The S */}
          <path
            d="M62 22 C54 14 26 12 22 30 C18 46 62 46 62 66 C62 86 32 88 20 76"
            fill="none"
            stroke={CREAM}
            strokeWidth="13"
            strokeLinecap="round"
          />
          {/* The heart */}
          <path d="M85 64 C85 56 97 56 97 64 C97 72 85 78 85 84 C85 78 73 72 73 64 C73 56 85 56 85 64 Z" fill={CREAM} />
        </svg>
      </div>
    ),
    { width: px, height: px },
  );
}
