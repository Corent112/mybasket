import { renderMyBasketEmail, emailButton, emailFallbackLink, emailNote } from "@/lib/email-design";
import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin-server";
import { sendTransactionalEmail } from "@/lib/server-notifications";
import { getAuthSiteUrl, safeInternalPath } from "@/lib/site-url";

function escapeHtml(value: unknown) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const email = String(body?.email || "").trim().toLowerCase();
  const next = safeInternalPath(body?.next, "/mon-compte");

  if (!email || !email.includes("@")) {
    return NextResponse.json(
      { error: "Adresse e-mail invalide." },
      { status: 400 },
    );
  }

  const admin = createAdminClient();
  if (!admin) {
    return NextResponse.json(
      { error: "Configuration serveur Supabase incomplète." },
      { status: 500 },
    );
  }

  // Réponse volontairement générique : ne révèle pas si une adresse est inscrite.
  const genericSuccess = {
    ok: true,
    message:
      "Si ce compte est en attente de confirmation, un nouvel e-mail vient d’être envoyé.",
  };

  let existingUser = null;
  let page = 1;
  const perPage = 200;

  while (page <= 100) {
    const { data, error } = await admin.auth.admin.listUsers({
      page,
      perPage,
    });

    if (error) {
      console.error("Recherche utilisateur pour renvoi impossible :", error);
      return NextResponse.json(genericSuccess);
    }

    existingUser =
      (data?.users || []).find(
        (candidate) =>
          candidate.email?.trim().toLowerCase() === email,
      ) || null;

    if (existingUser || (data?.users || []).length < perPage) break;
    page += 1;
  }

  if (
    !existingUser ||
    existingUser.email_confirmed_at ||
    existingUser.confirmed_at
  ) {
    return NextResponse.json(genericSuccess);
  }

  const siteUrl = getAuthSiteUrl(request);
  const redirectTo =
    `${siteUrl}/auth/callback?next=${encodeURIComponent(next)}`;

  const generated =
    await admin.auth.admin.generateLink({
      type: "magiclink",
      email,
      options: {
        redirectTo,
      },
    });

  const hashedToken =
    generated.data?.properties?.hashed_token;

  if (generated.error || !hashedToken) {
    console.error(
      "Génération renvoi confirmation impossible :",
      generated.error,
    );
    return NextResponse.json(genericSuccess);
  }

  const confirmUrl =
    `${siteUrl}/auth/callback?token_hash=${encodeURIComponent(
      hashedToken,
    )}&type=magiclink&next=${encodeURIComponent(next)}`;

  const safeEmail = escapeHtml(email);

  const html = renderMyBasketEmail({
    category: "Confirmation d’inscription",
    title: "Nouveau lien de confirmation",
    preheader: "Active ton compte MyBasket avec ce nouveau lien.",
    bodyHtml: `<p>Le compte <strong>${safeEmail}</strong> est toujours en attente de confirmation.</p>
      <p>Utilise le nouveau lien ci-dessous pour activer ton compte.</p>
      ${emailButton("Confirmer mon inscription", confirmUrl)}
      ${emailFallbackLink(confirmUrl)}
      ${emailNote("Si tu n’as pas demandé ce lien, ignore cet e-mail.")}`,
  });

  const text = [
    "MyBasket — nouveau lien de confirmation",
    "",
    `Compte : ${email}`,
    "",
    "Confirmer mon inscription :",
    confirmUrl,
  ].join("\n");

  try {
    await sendTransactionalEmail({
      to: email,
      subject: "Nouveau lien de confirmation MyBasket",
      html,
      text,
    });
  } catch (error) {
    console.error("Renvoi confirmation MyBasket impossible :", error);
  }

  return NextResponse.json(genericSuccess);
}
