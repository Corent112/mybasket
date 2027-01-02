/** Shared, mail-client-friendly visual identity for MyBasket transactional mail. */
export const EMAIL_COLORS = {
  burgundy: "#6B1A2C", gold: "#D4A24C", lightGold: "#E8C681",
  background: "#F3EFEC", ink: "#241D1A", muted: "#756760", line: "#E9DFD9",
} as const;
const ORIGIN = "https://www.mybasket.fr";
const MARKER = 'data-mybasket-email="v1"';

export function escapeEmailHtml(value: unknown): string {
  return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

export function emailText(value: unknown): string {
  return escapeEmailHtml(value).replace(/\r?\n/g, "<br>");
}

export function emailParagraph(value: unknown): string {
  return `<p style="margin:0 0 16px;font-size:15px;line-height:24px;color:${EMAIL_COLORS.ink};overflow-wrap:anywhere">${emailText(value)}</p>`;
}

export function emailButton(label: string, href: string): string {
  return `<table role="presentation" align="center" cellspacing="0" cellpadding="0" border="0" style="margin:24px auto"><tr><td bgcolor="${EMAIL_COLORS.burgundy}" style="border-radius:11px;text-align:center;mso-padding-alt:14px 24px"><a href="${escapeEmailHtml(href)}" style="display:inline-block;padding:14px 24px;color:#FFF;background:${EMAIL_COLORS.burgundy};border-radius:11px;font-size:15px;font-weight:800;line-height:20px;text-decoration:none;mso-padding-alt:0">${escapeEmailHtml(label)}</a></td></tr></table>`;
}

export function emailNote(bodyHtml: string): string {
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:20px 0;background:#FBF7F1;border:1px solid #EADFD3;border-radius:12px"><tr><td style="padding:15px 17px;border-left:4px solid ${EMAIL_COLORS.gold};font-size:13px;line-height:21px;color:${EMAIL_COLORS.muted};overflow-wrap:anywhere">${bodyHtml}</td></tr></table>`;
}

export function emailFallbackLink(href: string): string {
  const url = escapeEmailHtml(href);
  return emailNote(`Si le bouton ne fonctionne pas, copie ce lien dans ton navigateur :<br><a href="${url}" style="color:${EMAIL_COLORS.burgundy};word-break:break-all;overflow-wrap:anywhere;text-decoration:underline">${url}</a>`);
}

type EmailDesign = { title: string; category?: string; bodyHtml: string; preheader?: string; footer?: string };
export function renderMyBasketEmail({ title, category = "Notification", bodyHtml, preheader, footer }: EmailDesign): string {
  const c = EMAIL_COLORS;
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeEmailHtml(title)}</title></head>
<body ${MARKER} style="margin:0;padding:0;background:${c.background};color:${c.ink};font-family:Arial,Helvetica,sans-serif;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%">
<div style="display:none!important;visibility:hidden;opacity:0;color:transparent;height:0;width:0;max-height:0;max-width:0;overflow:hidden;mso-hide:all">${escapeEmailHtml(preheader || title)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="${c.background}" style="background:${c.background}"><tr><td align="center" style="padding:24px 12px">
<!--[if mso]><table role="presentation" width="640" align="center" cellspacing="0" cellpadding="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#FFFFFF" style="max-width:640px;background:#FFFFFF;border:1px solid ${c.line};border-radius:19px;overflow:hidden">
<tr><td bgcolor="${c.burgundy}" style="padding:24px 24px 25px;background:${c.burgundy};color:#FFF;border-bottom:5px solid ${c.gold}">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td valign="middle" style="padding-right:12px;overflow-wrap:anywhere"><div style="font-size:12px;line-height:18px;font-weight:900;letter-spacing:1.6px;color:${c.lightGold}">MYBASKET · ${escapeEmailHtml(category.toUpperCase())}</div><h1 style="margin:9px 0 0;font-size:27px;line-height:33px;font-weight:800;color:#FFF">${escapeEmailHtml(title)}</h1></td><td width="72" align="right" valign="middle"><img src="${ORIGIN}/logo-mybasket-header.png" alt="MyBasket" width="64" style="display:block;width:64px;max-width:64px;height:auto;border:0;color:${c.lightGold};font-size:12px"></td></tr></table></td></tr>
<tr><td style="padding:25px 24px;font-size:15px;line-height:24px;overflow-wrap:anywhere;color:${c.ink}">${bodyHtml}</td></tr>
<tr><td align="center" bgcolor="#FBF8F6" style="padding:20px 24px;background:#FBF8F6;border-top:1px solid ${c.line}"><div style="font-size:13px;line-height:18px;font-weight:900;letter-spacing:1.3px;color:${c.burgundy}">MYBASKET</div><div style="margin:6px 0;font-size:12px;line-height:18px;color:${c.muted}">${escapeEmailHtml(footer || "Un site conçu par des coachs, pour les coachs.")}</div><a href="${ORIGIN}" style="font-size:12px;font-weight:700;color:${c.burgundy};text-decoration:underline">mybasket.fr</a></td></tr>
</table><!--[if mso]></td></tr></table><![endif]--></td></tr></table></body></html>`;
}

/** A fallback for plain/legacy messages; bespoke RPE layouts are deliberately preserved. */
export function brandEmailHtml(subject: string, html?: string | null, text?: string | null, preserveDesign = false): string {
  if (html && (preserveDesign || html.includes(MARKER))) return html;
  return renderMyBasketEmail({ title: subject || "Notification MyBasket", bodyHtml: html || emailParagraph(text || "") });
}
