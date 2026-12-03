import { NextResponse, type NextRequest } from "next/server";
import { buildDataExport } from "@/lib/account/export";
import { nzToday } from "@/lib/challenges/dates";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const PRIVATE = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

/** GET only: downloads the signed-in user's own data as a JSON file. */
export async function GET(request: NextRequest): Promise<Response> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return new NextResponse("Not found", { status: 404, headers: PRIVATE });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.redirect(new URL("/sign-in?next=%2Fsettings", request.nextUrl.origin), { status: 303, headers: PRIVATE });
  }

  try {
    const data = await buildDataExport({ supabase, user: { id: user.id, email: user.email ?? null } });
    return new NextResponse(JSON.stringify(data, null, 2), {
      status: 200,
      headers: {
        ...PRIVATE,
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="shefmeetschef-data-${nzToday()}.json"`,
      },
    });
  } catch {
    return new NextResponse("Sorry, we couldn't build your download. Please try again.", { status: 500, headers: PRIVATE });
  }
}
