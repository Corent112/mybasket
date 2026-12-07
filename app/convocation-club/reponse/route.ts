import {NextRequest} from "next/server";
import {createAdminClient} from "@/lib/supabase/admin-server";
import {verifyConvocationToken} from "@/lib/club-convocation-response-server";

function page(title:string,body:string,status=200) {
  return new Response(`<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>body{font:16px/1.5 system-ui;background:#faf5f2;color:#341a23;margin:0;padding:24px}main{max-width:560px;margin:40px auto;background:#fff;border:1px solid #e8dadc;border-radius:16px;padding:24px}h1{color:#6b1a2c}fieldset{margin:0 0 16px;border:1px solid #d5c6ca;border-radius:8px}label{display:block;margin:8px 0}button{background:#6b1a2c;color:#fff;border:0;border-radius:8px;padding:10px 15px;font:inherit}</style><main><h1>${title}</h1>${body}</main></html>`,{
    status,headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","Referrer-Policy":"no-referrer","X-Robots-Tag":"noindex"},
  });
}
const invalid = () => page("Lien indisponible","<p>Ce lien est invalide ou a expiré. Contactez votre club.</p>",400);

export async function GET(request:NextRequest) {
  const token=request.nextUrl.searchParams.get("t") || "";
  const data=verifyConvocationToken(token);
  if (!data) return invalid();
  return page("Répondre à la convocation",`<form method="post" action="/convocation-club/reponse">
    <input type="hidden" name="token" value="${token}">
    <fieldset><legend>Votre enfant est-il disponible ?</legend>
      <label><input required type="radio" name="response" value="present"> Disponible</label>
      <label><input required type="radio" name="response" value="absent"> Non disponible</label>
    </fieldset>
    ${data.transport ? `<fieldset><legend>Transport si votre enfant est disponible</legend>
      ${data.direct ? '<label><input type="radio" name="transport" value="direct"> Nous allons directement au gymnase</label>' : ""}
      <label><input type="radio" name="transport" value="offer"> Je peux emmener d’autres joueurs</label>
      <label>Places disponibles <input type="number" name="seats" min="1" max="8"></label>
      <label><input type="radio" name="transport" value="need"> Mon enfant a besoin d’être emmené</label>
      <label><input type="radio" name="transport" value="group"> Mon enfant rejoint le groupe</label>
    </fieldset>` : ""}
    <button type="submit">Enregistrer ma réponse</button></form>`);
}

export async function POST(request:NextRequest) {
  const form=await request.formData().catch(()=>null);
  const token=verifyConvocationToken(String(form?.get("token") || ""));
  if (!form || !token) return invalid();
  const response=form.get("response");
  if (response!=="present" && response!=="absent") return invalid();
  const choice=response==="present" && token.transport ? String(form.get("transport") || "") : "";
  if (choice && (!["offer","need","group","direct"].includes(choice) || (choice==="direct" && !token.direct))) return invalid();
  const seats=choice==="offer" ? Number(form.get("seats")) : null;
  if (seats!==null && (!Number.isInteger(seats) || seats<1 || seats>8))
    return page("Nombre de places requis","<p>Revenez au formulaire et indiquez entre 1 et 8 places disponibles.</p>",400);
  const db=createAdminClient();
  if (!db) return page("Réponse indisponible","<p>Réessayez plus tard.</p>",503);
  const {data,error}=await db.from("club_event_recipients").update({
    response,response_at:new Date().toISOString(),transport_response:choice || null,transport_seats:seats,
  }).eq("id",token.id).eq("recipient_type","player").not("sent_at","is",null).select("id").maybeSingle();
  if (error) return page("Réponse indisponible","<p>Réessayez plus tard.</p>",503);
  if (!data) return invalid();
  return page("Réponse enregistrée","<p>Merci, le club pourra consulter votre réponse.</p>");
}
