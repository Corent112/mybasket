"use client";

import { createBrowserClient } from "@supabase/ssr";
import {
  fingerprintVideo,
  fingerprintsMatch,
  pickVideoFile,
  restorePersistentVideo,
  savePersistentFileHandle,
  type LocalMatchVideo,
  type MatchProjectFingerprint,
} from "@/lib/local-match-project";
import {
  fingerprintFromRow,
  loadMatchLocalMedia,
  saveMatchLocalMedia,
} from "@/lib/local-match-project-supabase";
import {
  getLocalMatchVideo,
  setLocalMatchVideo,
} from "@/lib/local-video-registry";
import { rememberSessionVideos } from "@/lib/video/video-library";

type RestoreResult = {
  video: LocalMatchVideo | null;
  expected: MatchProjectFingerprint | null;
};

const restoreInFlight = new Map<string, Promise<RestoreResult>>();

/**
 * Id du compte connecté, mémorisé pour la session.
 * La bibliothèque de dossiers vidéo est cloisonnée par utilisateur : sur un
 * ordinateur partagé, chaque coach ne voit que ses propres dossiers.
 */
let ownerIdPromise: Promise<string | null> | null = null;

function currentOwnerId(): Promise<string | null> {
  if (!ownerIdPromise) {
    ownerIdPromise = supabaseClient()
      .auth.getUser()
      .then(({ data }) => data?.user?.id ?? null)
      .catch(() => null);
  }
  return ownerIdPromise;
}

const localNameKey = (ownerId: string, matchId: string) => `mybasket:local-video-name:${ownerId}:${matchId}`;

function localFileName(ownerId: string | null, matchId: string) {
  try { return ownerId ? localStorage.getItem(localNameKey(ownerId, matchId)) : null; } catch { return null; }
}

function rememberFileName(ownerId: string | null, matchId: string, name: string) {
  try { if (ownerId) localStorage.setItem(localNameKey(ownerId, matchId), name); } catch { /* Optional local hint. */ }
}

/** À appeler à la déconnexion pour ne pas garder l'id du compte précédent. */
export function resetVideoLibraryOwner() {
  ownerIdPromise = null;
}

function supabaseClient() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
  );
}

/**
 * Enregistre la copie locale de CE navigateur pour un match commun au staff.
 * Les métadonnées/fingerprint sont partagées via Supabase ; le FileSystemHandle
 * reste volontairement dans IndexedDB, donc propre à cet ordinateur.
 */
export async function attachMatchVideoFile(
  matchId: string,
  teamId: string,
  file: File,
  handle?: FileSystemFileHandle | null,
): Promise<LocalMatchVideo> {
  if (!matchId) throw new Error("matchId manquant pour rattacher la vidéo.");

  const fingerprint = await fingerprintVideo(file);
  const supabase = supabaseClient();

  await saveMatchLocalMedia(supabase, {
    matchId,
    teamId,
    fingerprint,
  });

  const ownerId = await currentOwnerId();
  rememberFileName(ownerId, matchId, file.name);
  if (handle) await savePersistentFileHandle(matchId, handle, ownerId);

  // Navigateurs sans handle persistant (Safari, Firefox) : la vidéo choisie
  // alimente la bibliothèque de session, donc les autres projets, la fiche
  // équipe et la fiche individuelle la retrouvent sans nouvelle sélection.
  rememberSessionVideos([file]);

  const video: LocalMatchVideo = {
    matchId,
    file,
    url: URL.createObjectURL(file),
    fingerprint,
  };

  setLocalMatchVideo(video);
  return video;
}

/**
 * Résolveur UNIQUE de la vidéo locale d'un match.
 *
 * Ordre :
 * 1. registre mémoire de la session (instantané),
 * 2. métadonnées communes Supabase,
 * 3. handle local IndexedDB de CET ordinateur,
 * 4. réinjection dans le registre mémoire.
 *
 * Les appels concurrents pour le même match sont dédupliqués afin qu'une fiche
 * joueur/équipe ne relise pas plusieurs fois le même gros fichier.
 */
export async function restoreMatchVideoForClip(
  matchId: string,
  teamId?: string | null,
  options?: { interactive?: boolean },
): Promise<RestoreResult> {
  if (!matchId) return { video: null, expected: null };

  const already = getLocalMatchVideo(matchId);
  if (already) return { video: already, expected: already.fingerprint };

  // Une tentative interactive ne doit jamais rester bloquée derrière une
  // restauration automatique : cette dernière n'a pas le droit d'appeler
  // requestPermission(). On sépare donc les deux vols.
  const restoreKey = `${matchId}:${options?.interactive === true ? "interactive" : "auto"}`;
  const running = restoreInFlight.get(restoreKey);
  if (running) return running;

  const task = (async (): Promise<RestoreResult> => {
    const supabase = supabaseClient();
    let expected: MatchProjectFingerprint | null = null;

    try {
      const row = await loadMatchLocalMedia(supabase, matchId);
      expected = fingerprintFromRow(row);
    } catch {
      // Ancien match : restorePersistentVideo sait encore migrer le registre
      // historique équipe + nom de fichier lorsqu'il dispose des métadonnées.
    }

    const ownerId = await currentOwnerId();
    const localName = localFileName(ownerId, matchId);
    if (expected && localName) expected = { ...expected, name: localName };
    const restored = await restorePersistentVideo(matchId, expected, teamId, {
      interactive: options?.interactive === true,
      ownerId,
    });
    if (!restored) return { video: null, expected };

    const linkedDuringRestore = getLocalMatchVideo(matchId);
    if (linkedDuringRestore) return { video: linkedDuringRestore, expected: linkedDuringRestore.fingerprint };

    setLocalMatchVideo(restored);
    return { video: restored, expected };
  })();

  restoreInFlight.set(restoreKey, task);
  try {
    return await task;
  } finally {
    restoreInFlight.delete(restoreKey);
  }
}

/**
 * Relocalisation manuelle. Le picker DOIT être la toute première opération
 * asynchrone appelée depuis le clic : Chrome exige encore l'activation utilisateur.
 */
export async function relinkMatchVideo(
  matchId: string,
  teamId: string,
  expected?: MatchProjectFingerprint | null,
  localPlayback?: { sessionOnly?: boolean; onPersistenceWarning?: () => void },
): Promise<LocalMatchVideo | null> {
  if (!matchId) return null;

  // IMPORTANT : aucun await IndexedDB/Supabase avant cette ligne.
  const picked = await pickVideoFile();

  let expectedFingerprint = expected ?? null;
  if (!expectedFingerprint) {
    try {
      const row = await loadMatchLocalMedia(supabaseClient(), matchId);
      expectedFingerprint = fingerprintFromRow(row);
    } catch {
      // Premier rattachement / ancien match sans métadonnées.
    }
  }

  const fingerprint = await fingerprintVideo(picked.file);
  if (expectedFingerprint && !fingerprintsMatch(expectedFingerprint, fingerprint)) {
    const ok = window.confirm(
      `Ce fichier ne semble pas être la vidéo liée à ce match.\n\n` +
      `Attendu : ${expectedFingerprint.name}\n` +
      `Sélectionné : ${fingerprint.name}\n\n` +
      `Utiliser quand même ce fichier ?`,
    );
    if (!ok) return null;
  }

  const persist = async () => {
    if (!expectedFingerprint || !fingerprintsMatch(expectedFingerprint, fingerprint)) {
      await saveMatchLocalMedia(supabaseClient(), { matchId, teamId, fingerprint });
    }
  };

  const rememberFile = async () => {
    const ownerId = await currentOwnerId();
    if (localPlayback && getLocalMatchVideo(matchId)?.file !== picked.file) return;
    rememberFileName(ownerId, matchId, picked.file.name);
    if (picked.handle) await savePersistentFileHandle(matchId, picked.handle, ownerId);
  };

  if (!localPlayback) {
    await persist();
    await rememberFile();
  }

  // Idem : une seule sélection manuelle suffit pour toute la session.
  rememberSessionVideos([picked.file]);

  const video: LocalMatchVideo = {
    matchId,
    file: picked.file,
    url: URL.createObjectURL(picked.file),
    fingerprint,
  };

  setLocalMatchVideo(video);
  if (localPlayback && !localPlayback.sessionOnly) {
    void persist().catch(() => localPlayback.onPersistenceWarning?.());
    void rememberFile().catch(() => localPlayback.onPersistenceWarning?.());
  }
  return video;
}
