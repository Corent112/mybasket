import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin-server";
import { signupDigestWindow, summarizeSignups, signupDigestEmail } from "@/lib/admin/signup-digest";
import { sendTransactionalEmail } from "@/lib/server-notifications";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Non autorisé." }, { status: 401 });
  }
  const window = signupDigestWindow(new Date());
  if (!window.eligible) return NextResponse.json({ ok: true, skipped: true, reason: "outside_signup_digest_window" });
  const to = process.env.MYBASKET_SIGNUP_DIGEST_EMAIL?.trim();
  // Never send signup information to a fallback or user-supplied recipient.
  if (!to || !/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(to)) {
    return NextResponse.json({ error: "Destinataire du bilan non configuré." }, { status: 503 });
  }
  const admin = createAdminClient({ noStore: true });
  if (!admin) return NextResponse.json({ error: "Serveur indisponible." }, { status: 500 });

  try {
    const users = [];
    for (let page = 1; ; page++) {
      const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
      if (error) throw new Error("Lecture des inscriptions impossible.");
      users.push(...data.users);
      if (data.users.length < 200) break;
    }
    const counts = summarizeSignups(users, window.start, window.end);
    if (!counts.newAccounts) {
      return NextResponse.json({ ok: true, sent: false, date: window.date, reason: "no_new_signups" });
    }
    const result = await sendTransactionalEmail({
      to, ...signupDigestEmail(window, counts),
      idempotencyKey: `mybasket-signup-digest/${window.date}`,
    });
    if (!result.sent) throw new Error("Email non envoyé.");
    return NextResponse.json({ ok: true, sent: true, date: window.date, newAccounts: counts.newAccounts });
  } catch (error) {
    console.error("Échec du bilan des inscriptions MyBasket", error instanceof Error ? error.message : "Erreur inconnue");
    return NextResponse.json({ error: "Bilan des inscriptions indisponible." }, { status: 500 });
  }
}
