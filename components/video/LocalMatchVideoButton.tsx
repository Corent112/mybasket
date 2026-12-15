"use client";

import { useEffect, useState } from "react";
import type { MatchProjectFingerprint } from "@/lib/local-match-project";
import {
  getLocalMatchVideo,
} from "@/lib/local-video-registry";
import useLocalMatchVideoVersion from "@/hooks/useLocalMatchVideoVersion";
import {
  relinkMatchVideo,
  restoreMatchVideoForClip,
} from "@/lib/video/match-video-resolver";

type Props = {
  matchId: string;
  teamId: string;
  compact?: boolean;
  /** Libellé explicite quand aucune vidéo n'est disponible pour ce match. */
  emptyLabel?: string;
  directSelection?: boolean;
  sessionOnly?: boolean;
  onPersistenceWarning?: () => void;
  onConnected?: (url: string) => void;
};

export default function LocalMatchVideoButton({
  matchId,
  teamId,
  compact = false,
  emptyLabel,
  directSelection = false,
  sessionOnly = false,
  onPersistenceWarning,
  onConnected,
}: Props) {
  useLocalMatchVideoVersion();

  const [expected, setExpected] = useState<MatchProjectFingerprint | null>(null);
  const [busy, setBusy] = useState(false);
  const [autoTried, setAutoTried] = useState(false);
  const [message, setMessage] = useState("");
  const connected = getLocalMatchVideo(matchId);

  useEffect(() => {
    let active = true;

    (async () => {
      if (!matchId || getLocalMatchVideo(matchId)) {
        setAutoTried(true);
        return;
      }

      try {
        const result = await restoreMatchVideoForClip(matchId, teamId);
        if (!active) return;

        setExpected(result.expected);
        if (result.video) onConnected?.(result.video.url);
      } catch {
        // Aucun popup d'erreur ici : si le fichier a bougé, le bouton de
        // relocalisation reste disponible.
      } finally {
        if (active) setAutoTried(true);
      }
    })();

    return () => {
      active = false;
    };
  }, [matchId, teamId, onConnected]);

  const connect = async (replaceFile = false) => {
    setBusy(true);
    setMessage("");
    try {
      // Depuis un clic utilisateur, on tente d'abord de réutiliser le handle
      // déjà mémorisé dans IndexedDB. Chrome peut alors redemander uniquement
      // l'autorisation, sans obliger le coach à retrouver le fichier.
      const restored = replaceFile || directSelection ? { video: null, expected: connected?.fingerprint ?? expected } : await restoreMatchVideoForClip(matchId, teamId, {
        interactive: true,
      });
      if (restored.video) {
        setExpected(restored.video.fingerprint);
        onConnected?.(restored.video.url);
        return;
      }

      // Le picker n'est plus qu'un dernier recours : handle absent, fichier
      // déplacé/supprimé ou permission définitivement refusée.
      const result = await relinkMatchVideo(
        matchId,
        teamId,
        restored.expected ?? expected,
        directSelection ? { sessionOnly, onPersistenceWarning } : undefined,
      );
      if (!result) return;
      setExpected(result.fingerprint);
      onConnected?.(result.url);
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      const reason = error instanceof Error ? error.message : "Impossible de reconnecter la vidéo.";
      if (directSelection) setMessage(reason);
      else window.alert(reason);
    } finally {
      setBusy(false);
    }
  };

  if (directSelection) {
    const fileName = connected?.file.name ?? expected?.name;
    return (
      <div className="local-video-selection">
        <button type="button" className="local-video-picker" onClick={() => void connect()} disabled={busy}>
          {busy ? "Vérification du fichier…" : connected ? "Choisir un autre fichier" : (emptyLabel ?? "Choisir la vidéo du match")}
        </button>
        {fileName && <small>{connected ? "Fichier relié" : "Fichier attendu"} · {fileName}</small>}
        {message && <small role="alert">{message}</small>}
      </div>
    );
  }

  if (connected) {
    return (
      <button
        type="button"
        onClick={() => void connect(true)}
        title={`Relier un autre fichier local · ${connected.file.name}`}
        disabled={busy}
        className="local-video-connected"
      >
        ✓ {compact ? "Vidéo" : connected.file.name}
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={() => void connect()}
      disabled={busy || !autoTried}
      className="local-video-reconnect"
    >
      🎥{" "}
      {busy
        ? "Relocalisation…"
        : !autoTried
          ? "Recherche de la vidéo…"
          : expected
            ? `Resélectionner ${expected.name}`
            : (emptyLabel ?? "Relier la vidéo du match")}
    </button>
  );
}
