import Link from "next/link";
import { requireAdmin } from "@/lib/admin/guard";
import { createAdminClient } from "@/lib/supabase/admin-server";

export const dynamic = "force-dynamic";

const pageSize = 30;
const money = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });
const date = new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Paris" });
const statuses: Record<string, string> = {
  pending: "En attente", paid: "Payée", succeeded: "Payée", completed: "Terminée",
  failed: "Échouée", canceled: "Annulée", refunded: "Remboursée",
};

function amount(row: { amount_cents?: number | null; amount?: number | null }) {
  return row.amount_cents ?? Math.round(Number(row.amount ?? 0) * 100);
}

export default async function AdminOrdersPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  await requireAdmin();
  const db = createAdminClient({ noStore: true });
  const requested = Number((await searchParams).page);
  const page = Number.isSafeInteger(requested) && requested > 0 && requested <= 100000 ? requested : 1;
  const start = (page - 1) * pageSize;
  let revenue = 0;
  let revenueUnavailable = false;
  const orders = db?.from("orders").select(
    "id,status,total,payment_provider,created_at", { count: "exact" },
  ).order("created_at", { ascending: false }).order("id", { ascending: false })
    .range(start, start + pageSize - 1);

  if (db) {
    for (let offset = 0; ; offset += 500) {
      const result = await db.from("payments").select("*")
        .in("status", ["paid", "succeeded"])
        .order("id").range(offset, offset + 499);
      if (result.error) {
        revenueUnavailable = true;
        break;
      }
      for (const payment of result.data) revenue += amount(payment);
      if (result.data.length < 500) break;
    }
  }

  const result = await orders;
  const rows = result?.data ?? [];
  const count = result?.count ?? 0;
  const payments = rows.length && db
    ? await db.from("payments").select("id,order_id,status,provider_session_id")
        .in("order_id", rows.map((row) => row.id))
    : null;
  const byOrder = new Map<string, NonNullable<NonNullable<typeof payments>["data"]>>();
  for (const payment of payments?.data ?? []) {
    const current = byOrder.get(payment.order_id) ?? [];
    current.push(payment);
    byOrder.set(payment.order_id, current);
  }

  return (
    <main style={{ maxWidth: 1200, padding: "24px", margin: "auto" }}>
      <nav aria-label="Administration">
        <Link href="/admin">Administration</Link>{" · "}
        <Link href="/admin/paiements">Paiements</Link>{" · "}
        <a href="https://dashboard.stripe.com/payouts">Virements Stripe ↗</a>
      </nav>
      <h1>Commandes</h1>
      <p><strong>Paiements confirmés enregistrés dans MyBasket</strong>{" · "}
        {db && !revenueUnavailable ? money.format(revenue / 100) : "Total indisponible"}
      </p>
      <p>Montant enregistré avant frais Stripe. Les virements bancaires se consultent dans Stripe.</p>
      {!result || result.error ? <p role="alert">Impossible de charger les commandes.</p> : (
        <>
          <p>{count} commande{count === 1 ? "" : "s"}</p>
          {payments?.error && <p role="alert">Le détail des transactions est indisponible.</p>}
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", textAlign: "left", borderSpacing: "0 12px" }}>
              <thead><tr>{["Commande", "Date", "État", "Total", "Transactions"].map((label) => (
                <th scope="col" key={label}>{label}</th>
              ))}</tr></thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td title={row.id}>{row.id.slice(0, 8).toUpperCase()}</td>
                    <td>{date.format(new Date(row.created_at))}</td>
                    <td>{statuses[row.status] ?? row.status}</td>
                    <td>{money.format(Number(row.total ?? 0))}</td>
                    <td>{(byOrder.get(row.id) ?? []).map((payment) => (
                      <div key={payment.id} title={payment.provider_session_id ?? payment.id}>
                        {statuses[payment.status] ?? payment.status} · {(payment.provider_session_id ?? payment.id).slice(-12)}
                      </div>
                    ))}{!byOrder.has(row.id) && "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length === 0 && <p>Aucune commande sur cette page.</p>}
          <nav aria-label="Pages de commandes">
            {page > 1 && <Link href={`?page=${page - 1}`}>← Précédente</Link>}
            {" · Page "}{page}{" · "}
            {start + pageSize < count && <Link href={`?page=${page + 1}`}>Suivante →</Link>}
          </nav>
        </>
      )}
    </main>
  );
}
