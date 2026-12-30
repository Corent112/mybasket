import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isSameOriginMutation } from "@/lib/security/request-origin";

export async function POST(request: Request) {
  if (!isSameOriginMutation(request)) {
    return NextResponse.json({ error: "Origine invalide." }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (!email || email.length > 254 || !password || password.length > 1024) {
    return NextResponse.json({ error: "Renseigne ton adresse e-mail et ton mot de passe." }, { status: 400 });
  }

  try {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error?.code === "email_not_confirmed") {
      return NextResponse.json({
        code: "EMAIL_NOT_CONFIRMED",
        error: "Ton e-mail n’est pas encore confirmé. Tu peux renvoyer le lien ci-dessous.",
      }, { status: 403 });
    }
    if (error?.status === 429) {
      return NextResponse.json({ error: "Trop de tentatives. Attends un instant puis réessaie." }, { status: 429 });
    }
    if (error && (error.status ?? 500) >= 500) {
      return NextResponse.json({ error: "Connexion indisponible. Réessaie dans quelques instants." }, { status: 503 });
    }
    if (error || !data.session) {
      return NextResponse.json({ error: "Identifiants incorrects ou compte non confirmé." }, { status: 401 });
    }

    return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Connexion indisponible. Réessaie dans quelques instants." }, { status: 503 });
  }
}
