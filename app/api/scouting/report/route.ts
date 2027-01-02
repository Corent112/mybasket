import { renderMyBasketEmail, emailParagraph } from "@/lib/email-design";
import { createClient } from "@/lib/supabase/server";
import { rateLimit } from "@/lib/security/rate-limit";
import type { Player } from "@/lib/scouting-player";
import { buildScoutingReport } from "@/lib/scouting-report-pdf";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return Response.json({ error: "Requête invalide." }, { status: 415 });
  }
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return Response.json({ error: "Connecte-toi pour exporter un rapport." }, { status: 401 });
  const body = await request.json().catch(() => null);
  const playerId = body?.playerId;
  const senderId = body?.senderId;
  const action = body?.action;
  if (typeof playerId !== "string" || !playerId || playerId.length > 150
    || (senderId !== undefined && (typeof senderId !== "string" || senderId.length > 64))
    || !["download", "email"].includes(action)) {
    return Response.json({ error: "Fiche ou action invalide." }, { status: 400 });
  }
  const email = typeof body.email === "string" ? body.email.trim() : "";
  if (action === "email" && (email.length > 254 || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email))) {
    return Response.json({ error: "Indique une seule adresse e-mail valide." }, { status: 400 });
  }
  if (!rateLimit(`scouting-report:${action}:${user.id}`, action === "email" ? 6 : 24).allowed) {
    return Response.json({ error: "Trop de demandes. Réessaie dans une minute." }, { status: 429 });
  }

  let player: Player | undefined;
  if (senderId) {
    const { data, error } = await supabase.rpc("incoming_scouting_cards");
    if (error) return Response.json({ error: "Impossible de vérifier le partage." }, { status: 500 });
    const shares = data?.shares as { sender_id: string; player: Player }[] | undefined;
    player = shares?.find(row => row.sender_id === senderId && row.player.id === playerId)?.player;
  } else {
    const { data, error } = await supabase.from("player_scouting_workspaces").select("players")
      .eq("owner_id", user.id).maybeSingle();
    if (error) return Response.json({ error: "Impossible de charger la fiche." }, { status: 500 });
    player = (data?.players as Player[] | undefined)?.find(row => row.id === playerId);
  }
  if (!player) return Response.json({ error: "Cette fiche est introuvable ou son accès a été retiré." }, { status: 404 });

  try {
    const { bytes, filename } = buildScoutingReport(player);
    if (action === "download") {
      return new Response(bytes, { headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "private, no-store",
      } });
    }
    const apiKey = process.env.RESEND_API_KEY;
    const from = process.env.RESEND_FROM;
    if (!apiKey || !from) return Response.json({ error: "L’envoi par e-mail est indisponible." }, { status: 503 });
    const sent = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from, to: [email], subject: "MyBasket · Rapport de scouting",
        text: "Bonjour,\n\nVoici le rapport de scouting MyBasket en pièce jointe.",
        html: renderMyBasketEmail({category:"Scouting",title:"Rapport de scouting",bodyHtml:emailParagraph("Bonjour,\n\nVoici le rapport de scouting MyBasket en pièce jointe.")}),
        attachments: [{ filename, content: Buffer.from(bytes).toString("base64") }],
      }),
    });
    if (!sent.ok) return Response.json({ error: "Le service e-mail a refusé l’envoi." }, { status: 502 });
    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Le rapport n’a pas pu être exporté." }, { status: 500 });
  }
}
