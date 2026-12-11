"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import styles from "./PlayerScouting.module.css";

type Recipient = { recipient_id: string; recipient_email: string; can_edit: boolean };
type CopyOffer = { id: string; recipient_email: string };
type Mode = "copy" | "read" | "edit";

export default function ScoutingShare({ ownerId, playerId }: { ownerId: string; playerId: string }) {
  const supabase = useMemo(() => createClient(), []);
  const [recipients, setRecipients] = useState<Recipient[]>([]);
  const [offers, setOffers] = useState<CopyOffer[]>([]);
  const [mode, setMode] = useState<Mode>("read");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    const [access, copies] = await Promise.all([
      supabase.from("scouting_player_shares").select("recipient_id, recipient_email, can_edit")
        .eq("owner_id", ownerId).eq("player_id", playerId).order("recipient_email"),
      supabase.from("scouting_copy_offers").select("id, recipient_email")
        .eq("owner_id", ownerId).eq("player_id", playerId).order("recipient_email"),
    ]);
    return { access, copies };

  }, [supabase, ownerId, playerId]);

  useEffect(() => {
    let active = true;
    async function refresh() {
      const { access, copies } = await load();
      if (!active) return;
      if (access.data) setRecipients(access.data as Recipient[]);
      if (copies.data) setOffers(copies.data as CopyOffer[]);
      if (access.error || copies.error) setNotice("Impossible de charger tous les partages.");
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
      const { data, error } = await supabase.rpc("offer_scouting_player", { p_player_id: playerId, p_email: email.trim(), p_mode: mode });
      if (error) setNotice("Impossible de partager cette fiche.");
      else if (!data) setNotice("Vérifie que l’adresse correspond à un autre compte MyBasket confirmé.");
      else {
        setEmail("");
        const { access, copies } = await load();
        if (access.data) setRecipients(access.data as Recipient[]);
        if (copies.data) setOffers(copies.data as CopyOffer[]);
        setNotice(mode === "copy" ? "Copie envoyée. Le destinataire peut l’accepter dans Joueurs." : "Accès enregistré.");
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

  async function cancelOffer(id: string) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      const { data, error } = await supabase.from("scouting_copy_offers").delete()
        .eq("owner_id", ownerId).eq("id", id).select("id").maybeSingle();
      if (!error) setOffers(current => current.filter(offer => offer.id !== id));
      setNotice(error ? "Impossible d’annuler l’envoi." : data ? "Envoi annulé." : "Cette invitation n’est plus en attente.");
    } finally { setBusy(false); }
  }

  return <details>
    <summary>Partager la fiche</summary>
    <form className={styles.actions} onSubmit={share}>
      <label>E-mail du compte MyBasket<input type="email" required maxLength={254} value={email}
        onChange={event => setEmail(event.target.value)} /></label>
      <label>Mode de partage<select value={mode} onChange={event => setMode(event.target.value as Mode)}>
        <option value="read">Lecture seule</option>
        <option value="edit">Collaboration</option>
        <option value="copy">Envoyer une copie</option>
      </select></label>
      <button type="submit" disabled={busy}>{mode === "copy" ? "Envoyer" : "Partager"}</button>
    </form>
    <p>{mode === "copy" ? "Après acceptation, la copie appartient au destinataire." : "Le destinataire accède à ta fiche tant que tu lui donnes accès."}</p>
    {recipients.map(row => <div key={row.recipient_id} className={styles.actions}>
      <span>{row.recipient_email} · {row.can_edit ? "Collaboration" : "Lecture seule"}</span>
      <button type="button" disabled={busy} onClick={() => void revoke(row.recipient_id)}>Retirer l’accès</button>
    </div>)}
    {offers.map(offer => <div key={offer.id} className={styles.actions}>
      <span>{offer.recipient_email} · Copie en attente</span>
      <button type="button" disabled={busy} onClick={() => void cancelOffer(offer.id)}>Annuler l’envoi</button>
    </div>)}
    {notice && <p role="status">{notice}</p>}
  </details>;
}
