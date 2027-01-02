import { NextRequest, NextResponse } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { getAuthCallbackRedirect, safeInternalPath } from "@/lib/site-url";

function redirectOnSite(
  request: NextRequest,
  path: string,
) {
  return NextResponse.redirect(
    new URL(path, request.nextUrl.origin),
  );
}

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const tokenHash =
    request.nextUrl.searchParams.get("token_hash");
  const type =
    request.nextUrl.searchParams.get("type") as
      | EmailOtpType
      | null;

  const next = type === "recovery" ? "/auth/reset-password" : safeInternalPath(
    request.nextUrl.searchParams.get("next"),
    "/mon-compte",
  );

  // Consommer les tokens sur le domaine public canonique, jamais sur un domaine
  // qui redirige ensuite vers lui. Conserver intégralement les anciens liens.
  const canonicalDestination = getAuthCallbackRedirect(request.url);
  if (canonicalDestination) {
    return NextResponse.redirect(canonicalDestination, {
      headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
    });
  }

  const supabase = await createClient();

  if (code) {
    const { error } =
      await supabase.auth.exchangeCodeForSession(code);

    if (!error) {
      return redirectOnSite(request, next);
    }

    console.error(
      "Échange code auth impossible :",
      error.message,
    );
  }

  if (tokenHash && type) {
    const { error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type,
    });

    if (!error) {
      return redirectOnSite(request, next);
    }

    console.error(
      "Vérification token auth impossible :",
      error.message,
    );
  }

  const sourceMessage =
    request.nextUrl.searchParams.get("error_description") ||
    request.nextUrl.searchParams.get("error") ||
    "Lien invalide ou expiré.";

  // Pour une récupération de mot de passe, renvoyer l'erreur sur la page
  // dédiée afin que l'utilisateur puisse demander immédiatement un nouveau lien.
  const errorPath = next === "/auth/reset-password"
    ? "/auth/reset-password"
    : "/connexion";
  const destination = new URL(
    errorPath,
    request.nextUrl.origin,
  );
  destination.searchParams.set("error", sourceMessage);

  return NextResponse.redirect(destination);
}

