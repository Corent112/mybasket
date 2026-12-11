"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import styles from "./PlayerScouting.module.css";

type Recipient = { recipient_id: string; recipient_email: string };

export default function ScoutingShare({ ownerId, playerId }: { ownerId: string; playerId: string }) {
  const supabase = useMemo(() => createClient(), []);
  const [recipients, setRecipients] = useState<Recipient[]>([]);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    return supabase.from("scouting_player_shares").select("recipient_id, recipient_email")
      .eq("owner_id", ownerId).eq("player_id", playerId).order("recipient_email");
  }, [supabase, ownerId, playerId]);

  useEffect(() => {
    let active = true;
    async function refresh() {
      const { data, error } = await load();
      if (!active) return;
      if (error) setNotice("Impossible de charger les accès.");
      else setRecipients(data as Recipient[]);
    }
    void refresh();
    return () => { active = false; };
  }, [load]);

  async function share(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !email.trim()) return;
    setBusy(true);
    setNotice("");
    try {
      const { data, error } = await supabase.rpc("share_scouting_player", { p_player_id: playerId, p_email: email.trim() });
      if (error) setNotice("Impossible de partager cette fiche.");
      else if (!data) setNotice("Vérifie que l’adresse correspond à un autre compte MyBasket confirmé.");
      else {
        setEmail("");
        const result = await load();
        if (result.data) setRecipients(result.data);
        setNotice(result.error ? "Fiche partagée. Recharge le profil pour actualiser les accès." : "Fiche partagée en lecture seule.");
      }
    } finally { setBusy(false); }
  }

  async function revoke(recipientId: string) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      const { error } = await supabase.from("scouting_player_shares").delete()
        .eq("owner_id", ownerId).eq("player_id", playerId).eq("recipient_id", recipientId);
      if (error) setNotice("Impossible de retirer l’accès.");
      else {
        setRecipients(current => current.filter(row => row.recipient_id !== recipientId));
        setNotice("Accès retiré.");
      }
    } finally { setBusy(false); }
  }

  return <details>
    <summary>Partager la fiche</summary>
    <form className={styles.actions} onSubmit={share}>
      <label>E-mail du compte MyBasket<input type="email" required maxLength={254} value={email}
        onChange={event => setEmail(event.target.value)} /></label>
      <button type="submit" disabled={busy}>Partager</button>
    </form>
    {recipients.map(row => <div key={row.recipient_id} className={styles.actions}>
      <span>{row.recipient_email}</span>
      <button type="button" disabled={busy} onClick={() => void revoke(row.recipient_id)}>Retirer l’accès</button>
    </div>)}
    {notice && <p role="status">{notice}</p>}
  </details>;
}
