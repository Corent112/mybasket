"use client";

import { useState, type FormEvent } from "react";
import styles from "./PlayerScouting.module.css";

export default function PlayerReport({ playerId, filename, senderId }: { playerId: string; filename: string; senderId?: string }) {
  const [emailOpen, setEmailOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  async function exportReport(action: "download" | "email") {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      const response = await fetch("/api/scouting/report", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ playerId, senderId, action, email: action === "email" ? email : undefined }),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        throw new Error(result?.error || "Impossible d’exporter le rapport.");
      }
      if (action === "email") {
        setNotice("PDF envoyé en pièce jointe.");
        setEmail("");
        setEmailOpen(false);
      } else {
        const url = URL.createObjectURL(await response.blob());
        const link = document.createElement("a");
        link.href = url;
        link.download = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") || "")?.[1]
          || `MyBasket-Scouting-${filename}.pdf`;
        document.body.append(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 30000);
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Impossible d’exporter le rapport.");
    } finally { setBusy(false); }
  }

  function submitEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void exportReport("email");
  }

  return <div className={styles.reportActions}>
    <div className={styles.actions}>
      <button type="button" className={styles.primary} disabled={busy} onClick={() => void exportReport("download")}>Télécharger le PDF</button>
      <button type="button" aria-expanded={emailOpen} disabled={busy}
        onClick={() => setEmailOpen(current => !current)}>Envoyer par e-mail</button>
    </div>
    {emailOpen && <form className={styles.actions} onSubmit={submitEmail}>
      <label>E-mail du destinataire<input type="email" required maxLength={254} value={email}
        onChange={event => setEmail(event.target.value)} /></label>
      <button type="submit" disabled={busy}>Envoyer le PDF</button>
    </form>}
    {busy && <p role="status">Préparation du rapport…</p>}
    {notice && <p role="status">{notice}</p>}
  </div>;
}
