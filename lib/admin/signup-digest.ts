import { EMAIL_COLORS, emailButton, emailParagraph, renderMyBasketEmail } from "@/lib/email-design";

type SignupAccount = {
  id: string;
  created_at?: string | null;
  email_confirmed_at?: string | null;
  is_anonymous?: boolean;
};

const paris = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", hourCycle: "h23",
});

function parisParts(date: Date) {
  const values = Object.fromEntries(paris.formatToParts(date).map(p => [p.type, Number(p.value)]));
  return { year: values.year, month: values.month, day: values.day, hour: values.hour };
}

// 20h in Paris, including the independent UTC offsets on each side of a DST change.
function cutoff(year: number, month: number, day: number) {
  const utc = Date.UTC(year, month - 1, day, 20);
  const localHour = parisParts(new Date(utc)).hour;
  return new Date(utc - (localHour - 20) * 3600000);
}

export function signupDigestWindow(now: Date) {
  const { year, month, day, hour } = parisParts(now);
  const end = cutoff(year, month, day);
  const start = cutoff(year, month, day - 1);
  const date = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return { date, start, end, eligible: hour === 20 };
}

export function summarizeSignups(users: SignupAccount[], start: Date, end: Date) {
  const accounts = [...new Map(users.map(user => [user.id, user])).values()].filter(user =>
    !user.is_anonymous && Number.isFinite(Date.parse(user.created_at || "")) &&
    Date.parse(user.created_at || "") < end.getTime()
  );
  const recent = accounts.filter(user => Date.parse(user.created_at || "") >= start.getTime());
  const confirmed = (user: SignupAccount) => {
    const timestamp = Date.parse(user.email_confirmed_at || "");
    return Number.isFinite(timestamp) && timestamp < end.getTime();
  };
  return {
    newAccounts: recent.length,
    newConfirmed: recent.filter(confirmed).length,
    totalAccounts: accounts.length,
    totalConfirmed: accounts.filter(confirmed).length,
  };
}

export function signupDigestEmail(window: ReturnType<typeof signupDigestWindow>, counts: ReturnType<typeof summarizeSignups>) {
  const formatDate = (d: Date) => new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric",
  }).format(d);
  const period = `Du ${formatDate(window.start)} à 20 h au ${formatDate(window.end)} à 20 h (heure de Paris).`;
  const subject = `[MyBasket] ${counts.newAccounts} nouvelle${counts.newAccounts > 1 ? "s" : ""} inscription${counts.newAccounts > 1 ? "s" : ""} · ${formatDate(window.end)}`;
  const rows = [
    ["Nouvelles inscriptions", counts.newAccounts],
    ["Dont e-mails confirmés", counts.newConfirmed],
    ["Dont confirmations en attente", counts.newAccounts - counts.newConfirmed],
    ["Total de comptes créés", counts.totalAccounts],
    ["Total de comptes avec e-mail confirmé", counts.totalConfirmed],
  ] as const;
  const bodyHtml = emailParagraph(period) +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${EMAIL_COLORS.line};border-radius:12px;background:#FBF7F1">${rows.map(([label, count], i) => `<tr><td style="padding:13px 15px;border-bottom:1px solid ${EMAIL_COLORS.line};font-weight:${i === 0 ? 800 : 400}">${label}</td><td align="right" style="padding:13px 15px;border-bottom:1px solid ${EMAIL_COLORS.line};font-weight:800;font-size:${i === 0 ? 28 : 18}px;color:${EMAIL_COLORS.burgundy}">${count}</td></tr>`).join("")}</table>` +
    emailButton("Voir les utilisateurs", "https://www.mybasket.fr/admin/utilisateurs") +
    emailParagraph("Les inscriptions après 20 h seront incluses dans le prochain bilan.");
  return {
    subject,
    html: renderMyBasketEmail({ title: "Bilan des inscriptions", category: "Administration", bodyHtml, preheader: subject }),
    text: [period, ...rows.map(([label, count]) => `${label} : ${count}`), "Voir les utilisateurs : https://www.mybasket.fr/admin/utilisateurs"].join("\n"),
  };
}
