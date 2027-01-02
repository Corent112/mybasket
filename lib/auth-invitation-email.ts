import type { createAdminClient } from "@/lib/supabase/admin-server";
import { sendTransactionalEmail } from "@/lib/server-notifications";
import { renderMyBasketEmail, emailButton, emailFallbackLink, emailNote } from "@/lib/email-design";

/** Generate the same Supabase invite link, but send it via MyBasket's styled mailer. */
export async function inviteUserWithMyBasketEmail(
  admin: NonNullable<ReturnType<typeof createAdminClient>>,
  email: string,
  options: { redirectTo: string; data?: Record<string, unknown> },
) {
  // Avoid creating an unconfirmed user if the mailer is not configured at all.
  if (!process.env.RESEND_API_KEY || !process.env.RESEND_FROM) {
    throw new Error("Configuration e-mail MyBasket indisponible.");
  }
  const { data, error } = await admin.auth.admin.generateLink({ type: "invite", email, options });
  if (error || !data?.user || !data.properties?.action_link) {
    throw new Error(error?.message || "Invitation utilisateur impossible.");
  }
  // Keep the provider's original verification URL and intended redirect, rather than inventing a new token.
  const url = data.properties.action_link;
  const subject = "Invitation à rejoindre MyBasket";
  const delivery = await sendTransactionalEmail({
    to: email, subject,
    text: `Tu es invité à rejoindre MyBasket. Accepte ton invitation avec ce lien personnel :\n${url}\nSi tu n’attendais pas ce message, ignore-le.`,
    html: renderMyBasketEmail({ category: "Invitation", title: "Bienvenue sur MyBasket", bodyHtml: `<p>Tu es invité à rejoindre MyBasket. Clique sur le bouton ci-dessous pour activer ton accès.</p>${emailButton("Accepter l’invitation", url)}${emailFallbackLink(url)}${emailNote("Si tu n’attendais pas cette invitation, ignore cet e-mail.")}` }),
  });
  if (!delivery.sent) throw new Error("L’invitation a été créée mais l’e-mail n’a pas pu être envoyé.");
  return data.user;
}
