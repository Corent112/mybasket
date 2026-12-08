/**
 * lib/import/local-exercise-scanner.ts
 * ---------------------------------------------------------------------------
 * Numérisation d'une fiche d'exercice (photo ou vidéo), 100 % dans le
 * navigateur, sans API payante.
 *
 * Chaîne de traitement :
 *   fichier → image(s)
 *          → OCR de repérage (structure seulement)
 *          → détection des zones du document + rejet du chrome du site
 *          → OCR CIBLÉ de chaque zone utile
 *          → détection de la ou des zones Graphic
 *          → isolation du terrain, masquage de ses lignes
 *          → reconstruction des éléments en objets Plaquette natifs
 *
 * Règle absolue : on n'invente RIEN. Une zone absente du document laisse le
 * champ correspondant vide. Seules exceptions assumées et SIGNALÉES à
 * l'utilisateur : `type` et `niveau`, que le formulaire exige non nuls — un
 * avertissement dit explicitement qu'il s'agit de valeurs par défaut.
 */

import type {
  AiExerciseDiagram,
  AiExerciseImport,
  AiPoint,
  AiRect,
} from "./types";
import { createImportDebug, type ImportDebugCollector } from "./debug";
import { ocrCanvas, ocrRegion, releaseOcr, type OcrResult } from "./ocr";
import {
  cleanZoneText,
  detectLayout,
  isChromeLine,
  parseCategory,
  parseDuration,
  parseEquipment,
  parsePlayers,
  toLines,
  type DetectedZone,
  type DocumentLayout,
  type ZoneKey,
} from "./document-layout";
import {
  classifyCourt,
  detectCourtCandidates,
  detectCourtRect,
  courtToCanonical,
  detectPlayingArea,
  regionSignature,
  signatureDistance,
} from "./court-geometry";
import { readAlignedTerminalRoutes } from "./terminal-reader";
import { readColoredCourtDiagram } from "./colored-court-diagram";
import { registerMarkedCourt } from "./marked-court";
import { readSketchDiagram } from "./sketch-diagram";
import { traceLandmarkArrows } from "./landmark-arrows";
import { readLandmarkPlayers } from "./landmark-players";
import { isolateLandmarkInk, locateFilledLandmarkCourt, registerLandmarkCourt } from "./landmark-court";
import { recoverReferenceInk } from "./reference-ink";
import { recoverRedArrows } from "./reference-arrows";
import { supplementReferenceSymbols } from "./reference-symbols";
import { analyseGraphic } from "./diagram-vision";
import { courtMarkingScore, quadBounds, rectifyCourt, type Rectified } from "./court-rectify";
import type { CourtGeometry } from "./court-geometry";
import type { Point } from "./homography";
import type { GraphicAnalysis } from "./diagram-vision";

/** Une tentative d'analyse d'une région, par l'un des deux moteurs. */
type Attempt = {
  path: "redressé" | "classique";
  geometry: CourtGeometry;
  analysis: GraphicAnalysis;
  score: number;
};

/**
 * Richesse d'un résultat : ce qu'il apporte réellement à l'utilisateur, pondéré
 * par la confiance. Sert d'arbitre entre l'ancien et le nouveau moteur — on ne
 * compare pas « qui est le plus malin », on compare ce qui est utilisable.
 */
export function richness(analysis: GraphicAnalysis): number {
  const players = analysis.players.reduce((sum, player) => sum + (player.confidence ?? 0.5), 0);
  const actions = analysis.actions.reduce((sum, action) => sum + (action.confidence ?? 0.5), 0);
  const objects = analysis.objects.reduce((sum, object) => sum + (object.confidence ?? 0.5), 0);
  return players * 1 + actions * 0.6 + objects * 0.3;
}

const MAX_SIDE = 2400;
/**
 * En dessous de cette taille, les dossards font une dizaine de pixels et l'OCR
 * décroche. Une capture d'écran de 876 px de large était traitée telle quelle.
 */
const MIN_SIDE = 1500;
const MAX_UPSCALE = 2.5;
const MAX_GRAPHICS = 8;

const ALLOWED_THEMES = [
  "Fondamentaux individuel",
  "Fondamentaux pré collectif",
  "Collectif",
  "Défense",
  "Surnombre",
  "Jeu rapide",
  "Repli",
  "Rebond",
  "Physique",
  "Adresse",
];

const normalize = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Présence en tant que MOT : « collectif » ne doit pas matcher dans un autre mot. */
const containsWord = (haystack: string, needle: string): boolean =>
  new RegExp(`(^|[^a-z0-9])${escapeRegExp(needle)}([^a-z0-9]|$)`).test(haystack);

/* -------------------------------------------------------------------------- */
/* Entrées : image et vidéo                                                   */
/* -------------------------------------------------------------------------- */

function drawToCanvas(source: CanvasImageSource, width: number, height: number, upscale = true): HTMLCanvasElement {
  const longest = Math.max(width, height, 1);
  let scale = 1;
  if (longest > MAX_SIDE) scale = MAX_SIDE / longest;
  else if (upscale && longest < MIN_SIDE) scale = Math.min(MAX_UPSCALE, MIN_SIDE / longest);

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas indisponible");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

async function fileToCanvas(file: File): Promise<HTMLCanvasElement> {
  // createImageBitmap gère davantage de formats que <img> et décode hors du
  // thread principal. On garde <img> en repli pour les navigateurs anciens.
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      const canvas = drawToCanvas(bitmap, bitmap.width, bitmap.height, false);
      bitmap.close?.();
      return canvas;
    } catch {
      // on retombe sur <img>
    }
  }

  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () =>
        reject(
          new Error(
            "Image illisible par le navigateur. Les photos HEIC d'iPhone ne sont pas lues hors de Safari : exporte-la en JPEG ou PNG."
          )
        );
      element.src = url;
    });
    return drawToCanvas(image, image.naturalWidth, image.naturalHeight, false);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Plus grande bande de l'image qui ne recouvre aucun terrain déjà retenu.
 *
 * On découpe l'image en quatre bandes autour de l'emprise des terrains connus
 * (au-dessus, en dessous, à gauche, à droite) et on garde la plus grande. C'est
 * volontairement simple : sur une page, les dessins sont empilés ou côte à
 * côte, et une bande suffit à isoler le suivant.
 */
function residualRegion(canvas: HTMLCanvasElement, quads: Point[][]): AiRect | null {
  let x0 = canvas.width;
  let y0 = canvas.height;
  let x1 = 0;
  let y1 = 0;
  for (const quad of quads) {
    for (const point of quad) {
      if (point.x < x0) x0 = point.x;
      if (point.x > x1) x1 = point.x;
      if (point.y < y0) y0 = point.y;
      if (point.y > y1) y1 = point.y;
    }
  }
  if (x1 <= x0 || y1 <= y0) return null;

  const bands: AiRect[] = [
    { x0: 0, y0: 0, x1: canvas.width, y1: Math.max(0, y0 - 2) },
    { x0: 0, y0: Math.min(canvas.height, y1 + 2), x1: canvas.width, y1: canvas.height },
    { x0: 0, y0: 0, x1: Math.max(0, x0 - 2), y1: canvas.height },
    { x0: Math.min(canvas.width, x1 + 2), y0: 0, x1: canvas.width, y1: canvas.height },
  ];
  let best: AiRect | null = null;
  let bestArea = 0;
  for (const band of bands) {
    const w = band.x1 - band.x0;
    const h = band.y1 - band.y0;
    if (w < 80 || h < 80) continue;
    const area = w * h;
    if (area > bestArea) {
      bestArea = area;
      best = band;
    }
  }
  // Une bande minuscule ne contient pas un terrain : autant s'arrêter.
  if (!best || bestArea < canvas.width * canvas.height * 0.08) return null;
  return best;
}

function frameSignature(canvas: HTMLCanvasElement): string {
  return regionSignature(canvas, { x0: 0, y0: 0, x1: canvas.width, y1: canvas.height });
}

/**
 * Extrait des vues utiles d'une vidéo en éliminant les images quasi
 * identiques : une vidéo qui filme une seule fiche ne doit pas produire
 * vingt fois le même schéma.
 */
async function videoFrames(file: File, onStatus?: (message: string) => void): Promise<HTMLCanvasElement[]> {
  const url = URL.createObjectURL(file);
  try {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "metadata";
    video.src = url;

    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error("Vidéo illisible"));
    });

    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
    const sampleCount = duration < 4 ? 4 : duration < 20 ? 8 : 12;
    const frames: HTMLCanvasElement[] = [];
    const signatures: string[] = [];

    for (let i = 0; i < sampleCount; i += 1) {
      const ratio = (i + 0.5) / sampleCount;
      onStatus?.(`Extraction des vues utiles… ${i + 1}/${sampleCount}`);
      video.currentTime = Math.min(Math.max(0, duration * ratio), Math.max(0, duration - 0.05));
      await new Promise<void>((resolve) => {
        const done = () => resolve();
        video.addEventListener("seeked", done, { once: true });
        window.setTimeout(done, 1400);
      });

      const frame = drawToCanvas(video, video.videoWidth || 1280, video.videoHeight || 720);
      const signature = frameSignature(frame);
      if (signatures.some((previous) => signatureDistance(previous, signature) < 10)) continue;
      signatures.push(signature);
      frames.push(frame);
      if (frames.length >= 5) break;
    }

    if (frames.length) return frames;
    return [drawToCanvas(video, video.videoWidth || 1280, video.videoHeight || 720)];
  } finally {
    URL.revokeObjectURL(url);
  }
}

/* -------------------------------------------------------------------------- */
/* Zones Graphic                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Rectangle réel d'un graphique : la zone descend jusqu'au libellé Graphic
 * suivant de la même colonne, ou jusqu'au bas de la page (pas de plafond de
 * hauteur, contrairement aux zones de texte).
 */
function graphicRegions(layout: DocumentLayout, width: number, height: number): AiRect[] {
  const labels = layout.zones.filter((zone) => zone.key === "graphic");
  if (!labels.length) return [];

  return labels.map((label, index) => {
    const column = layout.columns[label.column] || { x0: 0, x1: width };
    const next = labels
      .slice(index + 1)
      .find((other) => other.column === label.column && other.labelRect.y0 > label.labelRect.y0);
    return {
      x0: Math.max(0, column.x0 - width * 0.01),
      y0: Math.min(height - 4, label.labelRect.y1 + height * 0.004),
      x1: Math.min(width, column.x1 + width * 0.01),
      y1: next ? Math.max(label.labelRect.y1 + 40, next.labelRect.y0 - 4) : height,
    };
  });
}

/**
 * Repli VISUEL : aucune étiquette « Graphic » n'a été lue (photo, capture
 * recadrée, fiche sans libellé). On ne dépend donc pas de l'OCR pour trouver le
 * dessin : detectCourtCandidates() propose des régions par analyse d'image.
 */
function fallbackGraphicRegions(canvas: HTMLCanvasElement, debug: ImportDebugCollector): AiRect[] {
  const candidates = detectCourtCandidates(canvas);
  for (const candidate of candidates) {
    debug.reject({
      stage: "zone Graphic",
      what: `candidat visuel (${candidate.from})`,
      why: `ratio ${candidate.ratio.toFixed(2)} · remplissage ${candidate.fill.toFixed(2)} — proposé, validé ou non par la détection d'éléments`,
    });
  }
  return candidates.map((candidate) => candidate.rect);
}

/* -------------------------------------------------------------------------- */
/* Lecture des zones                                                          */
/* -------------------------------------------------------------------------- */

type ZoneTexts = Partial<Record<ZoneKey, string>>;

async function readZones(
  canvas: HTMLCanvasElement,
  layout: DocumentLayout,
  debug: ImportDebugCollector
): Promise<ZoneTexts> {
  const texts: ZoneTexts = {};
  const wanted: ZoneKey[] = [
    "title",
    "organisation",
    "description",
    "goals",
    "variations",
    "tips",
    "equipment",
    "players",
    "agegroup",
  ];

  for (const zone of layout.zones as DetectedZone[]) {
    if (!wanted.includes(zone.key)) continue;
    if (texts[zone.key]) continue;

    let value = zone.inline;
    let confidence = 1;

    if (!value || value.length < 3) {
      const result = await ocrRegion(canvas, zone.rect);
      confidence = result.confidence;
      // On n'invente pas de texte : sous 0,45 de confiance, la relecture ciblée
      // produit surtout du bruit de forme « | T | 0) au, E | FE », pire qu'un
      // champ vide que l'utilisateur remplira en dix secondes.
      if (confidence >= 0.45) {
        value = [zone.inline, result.text].filter(Boolean).join("\n");
      } else {
        value = zone.inline;
        debug.note(
          `zone « ${zone.label} » ignorée : confiance OCR ${(confidence * 100).toFixed(0)} % (< 45 %)`
        );
      }
    }

    const cleaned = cleanZoneText(value || "", zone.label);
    texts[zone.key] = cleaned;

    debug.addZone({
      key: zone.key,
      label: zone.label,
      rect: zone.rect,
      text: cleaned,
      confidence,
    });
  }

  return texts;
}

/**
 * Un titre doit RESSEMBLER à du texte. Sans ce garde-fou, une photo sans aucun
 * texte produit un titre fait de bruit OCR (« | T | 0) au, E | FE »), ce qui
 * est pire qu'un champ vide.
 */
export function looksLikeRealText(value: string, minWords = 1): boolean {
  const text = value.trim();
  if (text.length < 4 || text.length > 120) return false;

  // Proportion de caractères « propres » (lettres, chiffres, ponctuation utile).
  const clean = text.replace(/[^\p{L}\p{N}\s'’\-/().,:]/gu, "");
  if (clean.length / text.length < 0.75) return false;

  // Au moins un mot alphabétique de 3 lettres, et assez de mots crédibles.
  const words = clean.split(/[\s/.,:()\-]+/u).filter(Boolean);
  const realWords = words.filter((word) => /^[\p{L}][\p{L}'’]{2,}$/u.test(word));
  if (!realWords.length) return false;
  if (realWords.length + words.filter((w) => /^\d{1,3}$/.test(w)).length < minWords) return false;

  // Le bruit OCR est saturé de séparateurs isolés.
  const isolated = words.filter((word) => word.length === 1).length;
  if (isolated > words.length * 0.5) return false;

  return true;
}

/**
 * Titre de repli quand le document ne porte pas de libellé « Title ».
 * On prend la ligne la PLUS GRANDE du haut de page, en excluant le chrome du
 * site, les en-têtes de section, et tout ce qui ne ressemble pas à du texte.
 */
function fallbackTitle(ocr: OcrResult, layout: DocumentLayout, height: number): string {
  const labelTexts = new Set(layout.zones.map((zone) => zone.label.toLowerCase()));
  const chrome = new Set(layout.ignoredChrome.map((line) => line.toLowerCase()));

  const candidates = ocr.lines
    .filter((line) => line.y0 < height * 0.4)
    .filter((line) => line.confidence >= 0.6)
    .map((line) => ({ line, text: line.text.trim() }))
    .filter(({ text }) => !chrome.has(text.toLowerCase()))
    .filter(({ text }) => !labelTexts.has(text.toLowerCase()))
    .filter(({ text }) => !isChromeLine(text))
    .filter(({ text }) => looksLikeRealText(text, 2))
    .sort((a, b) => b.line.y1 - b.line.y0 - (a.line.y1 - a.line.y0));

  return candidates[0]?.text || "";
}

/**
 * Empreinte du CONTENU d'un schéma (et non de ses pixels).
 *
 * L'empreinte pixel 12×12 rejetait comme « quasi identique » deux phases d'un
 * même système : elles ne diffèrent que par quelques pastilles sur un fond
 * commun. Le contenu, lui, diffère toujours.
 */
export function diagramContentSignature(diagram: AiExerciseDiagram): string {
  const q = (value: number) => Math.round(value * 40);
  const players = diagram.players
    .map((player) => `${player.team}:${q(player.x)},${q(player.y)}`)
    .sort()
    .join("|");
  const actions = diagram.actions
    .map((action) => `${action.action}:${q(action.to.x)},${q(action.to.y)}`)
    .sort()
    .join("|");
  const objects = diagram.objects
    .map((object) => `${object.kind}:${q(object.x)},${q(object.y)}`)
    .sort()
    .join("|");
  return `${diagram.courtType}#${players}#${actions}#${objects}`;
}


/* -------------------------------------------------------------------------- */
/* Analyse d'une région : les deux moteurs, et l'arbitrage entre eux           */
/* -------------------------------------------------------------------------- */

export type RegionOutcome = {
  chosen: Attempt;
  attempts: Attempt[];
  rectified: Rectified | null;
  courtRect: AiRect;
  rectifySteps: string[];
};

/**
 * RÉGRESSION CONTRÔLÉE.
 *
 * Le redressement est une NOUVELLE méthode. Elle ne remplace l'ancienne que si
 * elle fait au moins aussi bien : on mesure la richesse du résultat (éléments
 * trouvés, pondérés par leur confiance) et on garde le meilleur des deux. Une
 * homographie plausible mais fausse ne peut donc jamais dégrader un cas qui
 * fonctionnait avant.
 *
 * Exportée pour que la batterie de tests exerce EXACTEMENT le chemin de
 * production, et non une copie qui dériverait.
 */
export async function analyseRegion(
  canvas: HTMLCanvasElement,
  region: AiRect,
  keyPrefix: string,
  frameIndex: number,
  debug: ImportDebugCollector,
  preRectified?: Rectified | null
): Promise<RegionOutcome | null> {
  let rectified: Rectified | null = preRectified ?? null;
  let rectifySteps: string[] = preRectified ? preRectified.reasons : [];
  if (preRectified === undefined) {
    try {
      rectified = rectifyCourt(canvas, region, (steps) => {
        rectifySteps = steps;
      });
    } catch (error) {
      // On ne masque rien : un plantage du redressement doit se voir.
      rectified = null;
      rectifySteps = [`exception : ${error instanceof Error ? error.message : String(error)}`];
    }
  }

  debug.addRectify({
    frame: frameIndex,
    regionRect: region,
    steps: rectifySteps,
    linesFound: rectified?.linesFound,
    quadsTested: rectified?.quadsTested,
    quad: rectified?.quad,
    score: rectified?.score,
    coverage: rectified?.coverage,
    spread: rectified?.spread,
    kind: rectified?.kind,
    matrix: rectified ? [...rectified.matrix] : undefined,
    outcome: rectified ? rectified.level : "échec",
  });

  const courtRect = rectified ? region : detectCourtRect(canvas, region);

  /*
   * Le moteur CLASSIQUE doit chercher son terrain lui-même.
   *
   * Quand un redressement existe, `courtRect` est le cadre redressé. Le lui
   * donner enfermait l'ancien moteur dans l'erreur du nouveau : sur le cas 01,
   * dont le terrain est coupé en bas, le redressement proposait un cadre
   * décalé, l'ancien moteur était confiné dedans, et son excellente détection
   * (0,026 m d'erreur sur les touches, 4 côtés sur 4) devenait impossible —
   * l'erreur montait à 1,9 m quand bien même l'arbitrage le désignait vainqueur.
   *
   * Les deux candidats doivent être comparables : chacun part donc de sa propre
   * lecture de l'image.
   */
  const classicRect = detectCourtRect(canvas, region);
  const attempts: Attempt[] = [];

  if (rectified) {
    const geometry: CourtGeometry = {
      rect: { x0: 0, y0: 0, x1: rectified.canvas.width, y1: rectified.canvas.height },
      play: rectified.play,
      playDetected: true,
      kind: rectified.kind,
      orientation: "identity",
      confidence: rectified.score,
      reasons: rectified.reasons,
    };
    try {
      const analysis = await debug.time(`vision-redressee-${keyPrefix}`, () =>
        analyseGraphic(rectified!.canvas, geometry, keyPrefix)
      );
      attempts.push({ path: "redressé", geometry, analysis, score: richness(analysis) });
    } catch (error) {
      debug.note(`moteur redressé en échec : ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // On ne relance l'ancien moteur que lorsqu'il peut apporter quelque chose :
  // pas de redressement, confiance moyenne, ou résultat vide.
  const first = attempts[0];
  const needsClassic = !rectified || rectified.level === "moyenne" || !first || first.score <= 0;
  if (needsClassic) {
    try {
      const geometry = classifyCourt(canvas, classicRect);
      const analysis = await debug.time(`vision-classique-${keyPrefix}`, () =>
        analyseGraphic(canvas, geometry, keyPrefix)
      );
      attempts.push({ path: "classique", geometry, analysis, score: richness(analysis) });
    } catch (error) {
      debug.note(`moteur classique en échec : ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  if (!attempts.length) {
    debug.reject({ stage: "schéma", what: "graphique", why: "aucun moteur n'a pu analyser la région" });
    return null;
  }

  /* ------------------------------------------------------------------------ */
  /* ARBITRAGE GÉOMÉTRIQUE                                                     */
  /* ------------------------------------------------------------------------ */
  /**
   * Une solution RAFFINÉE ne doit jamais remplacer une solution classique déjà
   * forte et géométriquement cohérente.
   *
   * Comparer les deux sur la seule RICHESSE — le nombre d'éléments trouvés — a
   * un défaut mesuré : un cadre faux trouve souvent PLUS d'éléments qu'un cadre
   * juste, parce qu'il ramasse aussi ce qui est en dehors du terrain. Et depuis
   * que le redressement sait affiner son hypothèse, il peut faire monter sa note
   * de marquages sans que sa géométrie s'améliore.
   *
   * On regarde donc d'abord si le candidat CLASSIQUE est FORT, sur des critères
   * qui ne dépendent d'aucune vérité terrain :
   *
   *   - ses quatre côtés ont été réellement détectés (pas un repli sur le bord
   *     de l'image) ;
   *   - sa confiance de classification est haute ;
   *   - ses proportions sont celles d'un terrain : la profondeur constatée
   *     correspond à celle qu'on déduit de la largeur.
   *
   * Relevé sur les trois situations réelles, et la séparation est franche :
   *
   *   situation              côtés   aplatissement   écart de longueur   confiance
   *   ---------------------------------------------------------------------------
   *   cas 01, classique       4/4        1,000             0,0 %           0,850
   *   cas 02 nº 1, classique  0/4        1,429            40,0 %           0,609
   *
   * Face à un classique fort, le redressement doit démontrer un gain sur
   * PLUSIEURS critères communs, pas sur un seul score : plus riche ET nettement
   * meilleur en marquages. Sinon, le classique est conservé.
   *
   * RÉSULTAT MESURÉ — la règle n'est PAS retenue (ARBITRATION_ENABLED = false).
   *
   *   telle quelle                     : 12 régressions synthétiques. Sur ces
   *     scènes le classique est fort AUSSI, donc la règle se déclenche partout
   *     et écarte un redressement qui, lui, est exact.
   *   + critère de désaccord des cadres : toujours 12 régressions. L'écart entre
   *     le cadre classique et le cadre redressé dépasse 5 % de la largeur même
   *     sur les scènes synthétiques propres — l'hypothèse « quand les deux
   *     moteurs voient le même terrain, ils s'accordent au pixel » est fausse,
   *     et c'était mon hypothèse, pas une mesure.
   *
   * Ce qu'il faudrait pour aboutir : un critère qui sépare « cadre redressé
   * FAUX » de « cadre redressé simplement DIFFÉRENT », et aucun des critères
   * calculables sans vérité terrain ne l'a fait jusqu'ici. Le relevé manuel des
   * positions du cas 02 donnerait cette vérité.
   */
  /*
   * ARBITRAGE — implémenté, mesuré, NON RETENU. Voir le bilan chiffré plus bas.
   * `node tests/debug-arbitrage.cjs` affiche les critères communs des deux
   * candidats sur les cas réels.
   */
  const ARBITRATION_ENABLED = false;
  const classicAttempt = attempts.find((item) => item.path === "classique");
  const rectifiedAttempt = attempts.find((item) => item.path === "redressé");
  let arbitration: string | null = null;

  if (ARBITRATION_ENABLED && classicAttempt && rectifiedAttempt && rectified) {
    const geometry = classicAttempt.geometry;
    const play = geometry.play ?? geometry.rect;
    const width = Math.max(1, play.x1 - play.x0);
    const depth = play.y1 - play.y0;
    const expectedDepth = (width / 15) * (geometry.kind === "full" ? 28 : 14);
    const lengthGap = Math.abs(depth - expectedDepth) / width;

    const classicStrong =
      (geometry.playSides ?? 0) >= 4 &&
      geometry.confidence >= 0.8 &&
      lengthGap <= 0.1;

    /*
     * DÉSACCORD entre les deux cadres.
     *
     * Quand les deux moteurs voient le même terrain, peu importe lequel gagne :
     * arbitrer là n'apporte rien et casse tout — mesuré, arbitrer sans ce
     * critère faisait régresser douze scènes synthétiques, où le redressement
     * est exact et doit l'emporter.
     *
     * L'arbitrage ne se justifie que lorsque les deux solutions décrivent des
     * terrains DIFFÉRENTS. On mesure l'écart des bords, rapporté à la largeur du
     * terrain classique.
     */
    const bounds = quadBounds(rectified.quad);
    const disagreement =
      Math.max(
        Math.abs(bounds.x0 - play.x0),
        Math.abs(bounds.x1 - play.x1),
        Math.abs(bounds.y0 - play.y0)
      ) / width;

    if (classicStrong && disagreement > 0.05) {
      // Gain EXIGÉ, sur deux critères à la fois.
      const richer = rectifiedAttempt.score > classicAttempt.score;
      const betterMarkings = rectified.markings >= courtMarkingScore(canvas, play, geometry.kind) + 0.1;
      if (!richer || !betterMarkings) {
        arbitration =
          `classique conservé : ${geometry.playSides}/4 côtés, confiance ` +
          `${geometry.confidence.toFixed(2)}, écart de longueur ${(lengthGap * 100).toFixed(1)} %, ` +
          `désaccord des cadres ${(disagreement * 100).toFixed(0)} % — ` +
          `le redressement n'apporte pas de gain démontré ` +
          `(richesse ${rectifiedAttempt.score.toFixed(2)} vs ${classicAttempt.score.toFixed(2)}, ` +
          `marquages ${(rectified.markings * 100).toFixed(0)} %)`;
      }
    }
  }

  /* ------------------------------------------------------------------------ */
  /* RECEVABILITÉ — la richesse ne départage que des candidats comparables     */
  /* ------------------------------------------------------------------------ */
  /**
   * La richesse compte les éléments trouvés. C'est un bon départage entre deux
   * lectures PLAUSIBLES du même dessin ; ça n'en est pas un entre une lecture
   * plausible et une lecture qui n'a pas de terrain du tout.
   *
   * Un candidat est RECEVABLE quand il repose sur une aire de jeu réellement
   * détectée. Mesuré sur le second terrain du cas 02 :
   *
   *   redressé   aire de jeu détectée (quadrilatère à 4 côtés) · richesse 8,75
   *   classique  AUCUNE aire de jeu · 0/4 côtés                · richesse 9,02
   *
   * Le classique l'emportait pour 0,27 point de richesse, puis le schéma était
   * rejeté quelques lignes plus bas faute de terrain validé — le second schéma
   * de la page était donc perdu au profit d'un candidat qui ne menait à rien.
   *
   * La règle est SYMÉTRIQUE et structurelle : elle ne dit pas que le
   * redressement gagne, ni qu'une note élevée gagne. Elle dit qu'un candidat
   * sans aire de jeu ne peut pas arbitrer contre un candidat qui en a une, quel
   * que soit le chemin de l'un ou de l'autre.
   */
  const recevable = (attempt: Attempt): boolean => {
    const geometry = attempt.geometry;
    if (geometry.playDetected !== true) return false;
    // Un quadrilatère redressé a ses quatre côtés par construction : la
    // détection de côtés ne s'applique qu'au chemin classique, qui les compte.
    return (geometry.playSides ?? 4) >= 3;
  };

  const recevables = attempts.filter(recevable);
  if (recevables.length && recevables.length < attempts.length) {
    const ecartes = attempts.filter((item) => !recevable(item));
    debug.note(
      `région ${Math.round(region.x0)},${Math.round(region.y0)} — ` +
        ecartes
          .map(
            (item) =>
              `${item.path} écarté de l'arbitrage : ${
                item.geometry.playDetected === true
                  ? `${item.geometry.playSides ?? 0}/4 côtés`
                  : "aucune aire de jeu"
              }`
          )
          .join(" · ")
    );
    attempts.length = 0;
    attempts.push(...recevables);
  }

  // À égalité, on privilégie le redressement : ses coordonnées sont métriques,
  // donc plus fiables même à nombre d'éléments égal.
  attempts.sort((a, b) => b.score - a.score || (a.path === "redressé" ? -1 : 1));
  const chosen = arbitration && classicAttempt ? classicAttempt : attempts[0];
  if (arbitration) debug.note(arbitration);
  if (attempts.length > 1) {
    debug.note(
      `région ${Math.round(region.x0)},${Math.round(region.y0)} — ` +
        attempts.map((item) => `${item.path} ${item.score.toFixed(2)}`).join(" vs ") +
        ` → ${chosen.path}`
    );
  }
  if (rectified && chosen.path === "classique") {
    debug.note("redressement écarté : l'ancien moteur donne un résultat plus riche");
  }

  return { chosen, attempts, rectified, courtRect, rectifySteps };
}


/* -------------------------------------------------------------------------- */
/* Accumulation des schémas                                                   */
/* -------------------------------------------------------------------------- */

/** État partagé pendant la collecte : ce qui a déjà été retenu, et pourquoi. */
export type DiagramCollector = {
  diagrams: AiExerciseDiagram[];
  /** Empreintes pixel des régions déjà analysées (vidéo figée). */
  signatures: string[];
  /** Empreintes de CONTENU des schémas déjà retenus. */
  contentSignatures: Set<string>;
  /** Régions déjà retenues : deux schémas ne peuvent pas se superposer. */
  accepted: AiRect[];
  rectifiedImage?: string;
  referenceFallback?: AiExerciseDiagram;
  flatReference?: ReturnType<typeof flatCourtReference>;
  mediumConfidence: boolean;
};

export const createDiagramCollector = (): DiagramCollector => ({
  diagrams: [],
  signatures: [],
  contentSignatures: new Set<string>(),
  accepted: [],
  mediumConfidence: false,
});

function makeCourtReference(source: HTMLCanvasElement, play: AiRect): AiExerciseDiagram["courtReference"] {
  try {
    const scale = Math.min(1, 900 / Math.max(source.width, source.height));
    const preview = document.createElement("canvas");
    preview.width = Math.max(1, Math.round(source.width * scale));
    preview.height = Math.max(1, Math.round(source.height * scale));
    const ctx = preview.getContext("2d");
    if (ctx && source.width && source.height && play.x1 > play.x0 && play.y1 > play.y0) {
      ctx.drawImage(source, 0, 0, preview.width, preview.height);
      return {
        url: preview.toDataURL("image/jpeg", 0.85),
        play: { x0: play.x0 / source.width, x1: play.x1 / source.width,
          y0: play.y0 / source.height, y1: play.y1 / source.height },
      };
    }
  } catch { /* La numérisation reste utilisable sans calque de référence. */ }
}

/**
 * A screen capture with four intact, straight edges does not need a perspective
 * transform. The independently recognized court supplies the kind/orientation
 * and bounds the search, so an unrelated page border cannot replace the court.
 */
function flatCourtReference(canvas: HTMLCanvasElement, rectified: Rectified) {
  const [tl, tr, , bl] = rectified.quad;
  if (tr.x <= tl.x || bl.y <= tl.y) return null;
  const bounds = quadBounds(rectified.quad);
  const width = bounds.x1 - bounds.x0, height = bounds.y1 - bounds.y0;
  const pad = Math.ceil(Math.min(width, height) * 0.12);
  const search = {
    x0: Math.max(0, Math.floor(bounds.x0) - pad), y0: Math.max(0, Math.floor(bounds.y0) - pad),
    x1: Math.min(canvas.width, Math.ceil(bounds.x1) + pad), y1: Math.min(canvas.height, Math.ceil(bounds.y1) + pad),
  };
  const area = detectPlayingArea(canvas, search);
  if (area.sides !== 4) return null;
  const { x0, x1, y0, y1 } = area.rect;
  const w = x1 - x0, h = y1 - y0;
  const aspect = rectified.kind === "half" ? 15 / 14 : 15 / 28;
  if (Math.abs(w / h / aspect - 1) > 0.06) return null;
  const corners = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  if (rectified.quad.some((point, i) => Math.hypot(point.x - corners[i].x, point.y - corners[i].y) > pad)) return null;

  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const pixels = ctx.getImageData(x0, y0, w, h).data;
  const dark = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    return pixels[i] + pixels[i + 1] + pixels[i + 2] < 330;
  };
  const straight = (size: number, test: (i: number) => boolean) => {
    let hits = 0;
    for (let i = 0; i < size; i++) if (test(i)) hits++;
    return hits / size >= 0.93;
  };
  if (![straight(w, x => dark(x, 0) || dark(x, 1)),
        straight(w, x => dark(x, h - 1) || dark(x, h - 2)),
        straight(h, y => dark(0, y) || dark(1, y)),
        straight(h, y => dark(w - 1, y) || dark(w - 2, y))].every(Boolean)) return null;

  const crop = document.createElement("canvas");
  const margin = Math.round(Math.min(w, h) * 0.03);
  crop.width = w + margin * 2;
  crop.height = h + margin * 2;
  const cropCtx = crop.getContext("2d");
  if (!cropCtx) return null;
  cropCtx.fillStyle = "#fff";
  cropCtx.fillRect(0, 0, crop.width, crop.height);
  cropCtx.drawImage(canvas, margin - x0, margin - y0);
  return { canvas: crop, play: { x0: margin, y0: margin, x1: margin + w, y1: margin + h }, kind: rectified.kind };
}

/** Intersection sur union de deux rectangles. */
function overlapRatio(a: AiRect, b: AiRect): number {
  const ix = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0));
  const iy = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
  const inter = ix * iy;
  if (inter <= 0) return 0;
  const union = (a.x1 - a.x0) * (a.y1 - a.y0) + (b.x1 - b.x0) * (b.y1 - b.y0) - inter;
  return union > 0 ? inter / union : 0;
}

/**
 * Analyse une région et décide si elle mérite d'entrer dans le résultat.
 *
 * C'est ici que se joue la qualité perçue. Une région candidate qui n'est PAS
 * un terrain finit malgré tout par produire des « joueurs » : le moteur y voit
 * des ronds dans les marquages. Trois portes, dans cet ordre :
 *   1. recouvrement — deux schémas ne peuvent pas occuper la même surface ;
 *   2. qualité minimale — une poignée d'éléments peu sûrs ne fait pas un schéma ;
 *   3. contenu déjà vu — même dessin sous un autre cadrage.
 *
 * Exportée pour que la batterie de tests exerce ce chemin exact.
 */
export async function collectFromRegion(
  canvas: HTMLCanvasElement,
  region: AiRect,
  labelled: boolean,
  frameIndex: number,
  debug: ImportDebugCollector,
  state: DiagramCollector,
  preRectified?: Rectified | null
): Promise<void> {
  const already = state.accepted.find((rect) => overlapRatio(rect, region) > 0.3);
  if (already) {
    debug.reject({
      stage: "schéma",
      what: "région",
      why: "recouvre une région déjà retenue : deux schémas ne peuvent pas se superposer",
    });
    return;
  }

  const outcome = await analyseRegion(
    canvas,
    region,
    `s${state.diagrams.length + 1}`,
    frameIndex,
    debug,
    preRectified
  );
  if (!outcome) return;

  const { chosen, rectified, courtRect } = outcome;

  if (rectified && !state.rectifiedImage) {
    try {
      state.rectifiedImage = rectified.canvas.toDataURL("image/jpeg", 0.82);
    } catch {
      state.rectifiedImage = undefined;
    }
  }

  const signature = regionSignature(canvas, courtRect);
  if (state.signatures.some((previous) => signatureDistance(previous, signature) < 3)) {
    debug.reject({ stage: "schéma", what: "graphique", why: "image strictement identique à une vue déjà analysée" });
    return;
  }
  state.signatures.push(signature);

  const geometry = chosen.geometry;
  const analysis = chosen.analysis;
  const usedRectified = chosen.path === "redressé" && rectified !== null;

  const lineKinds: Record<string, number> = {};
  for (const action of analysis.actions) lineKinds[action.action] = (lineKinds[action.action] || 0) + 1;
  const countRejected = (prefix: string) =>
    analysis.rejections
      .filter((item) => item.what.includes(prefix))
      .reduce((sum, item) => sum + (item.count || 1), 0);

  debug.addGraphic({
    index: state.diagrams.length,
    frame: frameIndex,
    regionRect: region,
    courtRect,
    courtKind: geometry.kind,
    orientation: `${geometry.orientation} (${geometry.reasons.join(" · ")})`,
    players: analysis.players.length,
    objects: analysis.objects.length,
    lines: analysis.actions.length,
    lineKinds,
    rejections: analysis.rejections,
    path: chosen.path,
    score: usedRectified && rectified ? rectified.score : geometry.confidence,
    playRect: analysis.playRect,
    playersRejected: countRejected("jeton"),
    linesRejected: countRejected("trajectoire"),
  });

  const elements = analysis.players.length + analysis.actions.length;
  if (!elements) {
    debug.reject({ stage: "schéma", what: "graphique", why: "aucun joueur ni tracé exploitable après masquage du terrain" });
    return;
  }

  // Porte de QUALITÉ. Un terrain redressé avec une note haute s'est déjà prouvé
  // géométriquement ; on lui demande peu. Un résultat du moteur classique, lui,
  // n'a rien prouvé du tout : on exige des éléments nombreux ET sûrs, sinon on
  // préfère ne rien proposer plutôt que d'inventer un schéma dans une zone qui
  // n'est pas un terrain.
  // ---- PORTE N° 0 : PAS DE TERRAIN VALIDÉ, PAS D'ÉLÉMENTS ----------------
  // Règle absolue de la V3 : aucun joueur, aucun plot, aucune trajectoire ne
  // peut naître d'une zone dont on n'a pas d'abord établi que c'est un terrain.
  // Sans cette porte, une page de texte, un bandeau de site ou un cadre
  // quelconque produisait des « joueurs » à partir de n'importe quel rond.
  // Sans redressement, on exige des PREUVES : l'aire de jeu retrouvée sur au
  // moins trois de ses quatre côtés, et une classification qui tient. Une page
  // de texte aligne assez de traits pour en faire deviner deux — jamais trois.
  let markings = 1;
  if (!usedRectified) {
    try {
      markings = courtMarkingScore(canvas, geometry.play ?? geometry.rect, geometry.kind);
    } catch {
      markings = 0;
    }
  }
  const courtValidated = usedRectified
    ? true
    : geometry.playDetected === true &&
      (geometry.playSides ?? 0) >= 3 &&
      (geometry.confidence ?? 0) >= 0.5 &&
      markings >= 0.35;
  if (!courtValidated) {
    debug.reject({
      stage: "schéma",
      what: "région",
      why:
        "aucun terrain validé sur cette zone " +
        `(aire de jeu ${geometry.playDetected ? "détectée" : "non détectée"}, ` +
        `${geometry.playSides ?? 0}/4 côtés, ` +
        `marquages ${(markings * 100).toFixed(0)} %, ` +
        `confiance ${((geometry.confidence ?? 0) * 100).toFixed(0)} %) — ` +
        "aucun élément n'en est extrait",
    });
    return;
  }

  // Un terrain PROUVÉ a déjà été trouvé dans cette image. Une autre région où le
  // redressement échoue n'est donc, presque toujours, pas un second terrain :
  // c'est une portion du même, ou du décor. Le moteur classique, lui, y trouvera
  // toujours des « ronds » dans les marquages — c'est ainsi qu'un import propre
  // se retrouvait pollué par six joueurs fantômes.
  const provenCourtExists = state.diagrams.some(
    (diagram) => diagram.rectified && (diagram.rectifyScore ?? 0) >= 0.6
  );
  if (provenCourtExists && !usedRectified) {
    debug.reject({
      stage: "schéma",
      what: "graphique",
      why: "un terrain a déjà été prouvé sur cette image et cette région n'a pas pu être redressée",
    });
    return;
  }

  const minimum = usedRectified && rectified && rectified.level === "haute" ? 0.8 : 2.2;
  if (chosen.score < minimum) {
    if (rectified && rectified.score > (state.referenceFallback?.rectifyScore ?? 0)) {
      const flat = flatCourtReference(canvas, rectified);
      const reference = flat ?? rectified;
      const courtReference = makeCourtReference(reference.canvas, reference.play);
      if (courtReference) {
        state.flatReference = flat;
        state.referenceFallback = {
          detected: true, courtType: rectified.kind, players: [], objects: [],
          actions: recoverRedArrows(reference), notes: "", rectified: !flat,
          rectifyScore: rectified.score, courtReference,
        };
      }
    }
    debug.reject({
      stage: "schéma",
      what: "graphique",
      why:
        `éléments trop peu nombreux ou trop incertains (${chosen.score.toFixed(2)} < ${minimum}) ` +
        `sur une région ${usedRectified ? "redressée" : "non redressée"}`,
    });
    return;
  }

  const candidate: AiExerciseDiagram = {
    detected: true,
    courtType: geometry.kind,
    players: analysis.players,
    objects: analysis.objects,
    actions: analysis.actions,
    notes: "",
    sourceLabel: labelled ? `Graphic ${state.diagrams.length + 1}` : undefined,
    signature,
    confidence: geometry.confidence,
    rectified: usedRectified,
    rectifyScore: usedRectified && rectified ? rectified.score : undefined,
  };

  if (rectified) {
    const flat = flatCourtReference(canvas, rectified);
    if (flat && flat.kind === candidate.courtType) await supplementReferenceSymbols(candidate, flat);
  }
  const content = diagramContentSignature(candidate);
  if (state.contentSignatures.has(content)) {
    debug.reject({ stage: "schéma", what: "graphique", why: "mêmes joueurs et mêmes tracés qu'un schéma déjà importé" });
    return;
  }

  if (usedRectified && rectified && rectified.level === "moyenne") state.mediumConfidence = true;
  candidate.courtReference = makeCourtReference(analysis.workCanvas, analysis.playRect);
  state.contentSignatures.add(content);
  state.accepted.push(region);
  state.diagrams.push(candidate);
}

/* -------------------------------------------------------------------------- */
/* Orchestration                                                              */
/* -------------------------------------------------------------------------- */

export async function scanExerciseLocally(
  file: File,
  onStatus?: (message: string) => void,
  options?: { drawingOnly?: boolean },
): Promise<AiExerciseImport> {
  const debug = createImportDebug();
  const warnings: string[] = [];

  const isVideo = file.type.startsWith("video/");
  onStatus?.(isVideo ? "Extraction des vues utiles de la vidéo…" : "Préparation de la photo…");

  const photo = isVideo ? null : await fileToCanvas(file);
  const canvases = photo
    ? [Math.max(photo.width, photo.height) < MIN_SIDE ? drawToCanvas(photo, photo.width, photo.height) : photo]
    : await videoFrames(file, onStatus);
  debug.setFrames(canvases.length);
  for (const frame of canvases) debug.addImageSize({ w: frame.width, h: frame.height });
  debug.note(`${canvases.length} image(s) à analyser, ${canvases.map((c) => `${c.width}×${c.height}`).join(", ")}`);

  try {
    const state = createDiagramCollector();
    const diagrams = state.diagrams;
    let bestZones: ZoneTexts = {};
    let bestScore = -1;
    let bestOcrConfidence = 0;

    for (let frameIndex = 0; frameIndex < canvases.length; frameIndex += 1) {
      const canvas = canvases[frameIndex];
      const suffix = canvases.length > 1 ? ` — vue ${frameIndex + 1}/${canvases.length}` : "";

      onStatus?.(`Analyse de la structure du document${suffix}…`);
      const scout = await debug.time(`ocr-structure-${frameIndex}`, () => ocrCanvas(canvas));
      const layout = detectLayout(scout, canvas.width, canvas.height);
      debug.addIgnoredChrome(layout.ignoredChrome);

      if (frameIndex === 0) debug.setRawOcr(scout.text, scout.confidence);

      onStatus?.(`Lecture ciblée des zones utiles${suffix}…`);
      const zones = await debug.time(`ocr-zones-${frameIndex}`, () => readZones(canvas, layout, debug));

      if (!zones.title) {
        const fallback = fallbackTitle(scout, layout, canvas.height);
        if (fallback) zones.title = fallback;
      }

      const score =
        (zones.title ? 30 : 0) +
        (zones.description?.length || 0) +
        (zones.variations?.length || 0) * 0.5 +
        (zones.tips?.length || 0) * 0.5;

      if (score > bestScore) {
        bestScore = score;
        bestZones = zones;
        bestOcrConfidence = scout.confidence;
      }

      onStatus?.(`Reconstruction des schémas dans Plaquette${suffix}…`);
      // In the Plaquette we import one photograph. OCR text that happens to
      // resemble a diagram caption must not select a different part of it.
      const labelled = options?.drawingOnly ? [] : graphicRegions(layout, canvas.width, canvas.height);
      // Single upright paper diagrams: calibrate the basketball markings before
      // looking for strokes. Keep these proposals in the review rather than
      // allowing a high stroke count to promote a false court.
      if (photo && !labelled.length) {
        // Upscaling for OCR and shrinking again can join strokes to player
        // rings, blunt arrowheads and hide the oscillations of a dribble.
        const digital = await debug.time("schéma-couleur", () => readColoredCourtDiagram(photo)).catch(() => null);
        if (digital) {
          const courtReference = makeCourtReference(digital.canvas, digital.play);
          state.rectifiedImage = courtReference?.url;
          state.referenceFallback = { detected: true, courtType: "half", players: digital.players,
            objects: digital.objects, actions: digital.actions, scanAudit: digital.scanAudit, notes: "", courtReference };
          continue;
        }
        const marked = registerMarkedCourt(canvas);
        const sketch = !marked && !isVideo
          ? await debug.time("croquis-papier", () => readSketchDiagram(photo)).catch(() => null)
          : null;
        if (sketch && sketch.actions.length) {
          const courtReference = makeCourtReference(sketch.canvas, sketch.play);
          debug.note("Croquis calé sur ses quatre coins et son arc à trois points.");
          state.rectifiedImage = courtReference?.url;
          diagrams.push({ detected: true, courtType: "half", players: sketch.players,
            objects: [], actions: sketch.actions, notes: "", courtReference, rectified: true, confidence: .73 });
          continue;
        }
        const direct = marked ? null : registerLandmarkCourt(canvas);
        const cropped = !marked && (!direct?.anchors.painted || !direct.anchors.corners)
          ? locateFilledLandmarkCourt(canvas) : null;
        const match = cropped ?? (direct ? { source: canvas, registered: direct } : null);
        const registered = marked ?? match?.registered;
        if (registered) {
          const source = marked?.source ?? match?.source ?? canvas;
          const { canvas: aligned, play } = registered;
          const painted = marked ? true : Boolean(match?.registered.anchors.painted);
          const landmarks = marked?.markers.map(point => courtToCanonical(point, "half")) ?? [];
          const courtReference = makeCourtReference(aligned, play);
          if (courtReference) {
            debug.note(marked ? `Calage sur ${landmarks.length} points de repère visibles.`
              : `${cropped ? "Photo recadrée sur la raquette. " : ""}Calage sur ligne de fond, coins de raquette et arc à 3 points.`);
            state.rectifiedImage = courtReference.url;
            const geometry: CourtGeometry = {
              rect: play, play, playDetected: true, kind: "half", orientation: "identity",
              confidence: .65, reasons: ["Repères de raquette et de ligne à trois points"],
            };
            const clean = marked?.analysisCanvas ?? aligned;
            const ink = isolateLandmarkInk(clean);
            const traced = traceLandmarkArrows(source, registered.toCourt, painted);
            const analysis = !marked && !traced.length
              ? await debug.time("vision-reperes-terrain", () => analyseGraphic(ink, geometry, "reperes")).catch(() => null)
              : null;
            const numbered = await debug.time("numeros-sur-photo", () => readLandmarkPlayers(clean, ink, landmarks, traced));
            const players = [...numbered, ...(analysis?.players ?? []).filter(player => player.label && player.labelConfident !== false
              && !landmarks.some(point => Math.hypot(point.x-player.x, point.y-player.y) < .055)
              && !numbered.some(point => Math.hypot(point.x-player.x, point.y-player.y) < .05))];
            const keys = new Set(players.map(player => player.key));
            const keyTop = courtToCanonical({ x: 5.05 / 15, y: 0 }, "half");
            const keyEnd = courtToCanonical({ x: 9.95 / 15, y: 5.8 / 14 }, "half");
            const inPaint = (point: AiPoint) => point.x > keyTop.x - .015 && point.x < keyEnd.x + .015
              && point.y < keyEnd.y + .02;
            const fallbackActions = (analysis?.actions ?? []).filter(action => action.action !== "screen"
              && (action.confidence ?? 0) >= .65
              // On the printed key, inner lane lines can survive the outer
              // contour mask. Do not promote isolated fragments of those lines.
              && !(painted && action.from && inPaint(action.from) && inPaint(action.to)))
              .map(action => ({
                ...action, fromPlayer: keys.has(action.fromPlayer ?? "") ? action.fromPlayer : undefined,
                toPlayer: keys.has(action.toPlayer ?? "") ? action.toPlayer : undefined, confidence: .45,
                source: "Tracé analysé après calage sur les lignes du terrain : à vérifier",
              }));
            const nearby = (point: AiPoint, exclude?: string) => {
              const matches = players.filter(player => player.key !== exclude)
                .map(player => ({ player, distance: Math.hypot(player.x-point.x, 1.6*(player.y-point.y)) }))
                .sort((a,b) => a.distance-b.distance);
              const first = matches[0];
              return first && first.distance < .065 && (!matches[1] || matches[1].distance-first.distance > .024)
                ? first.player.key : undefined;
            };
            const actions = traced.length ? traced.map((action, index) => {
              const fromPlayer = action.from ? nearby(action.from) : undefined;
              return { ...action, fromPlayer, order: index + 1,
                toPlayer: action.action === "pass" ? nearby(action.to, fromPlayer) : undefined };
            }) : marked ? [] : fallbackActions;
            const verified=await debug.time("terminaisons-encre",()=>readAlignedTerminalRoutes(ink,play,players,actions)).catch(()=>({actions,scanAudit:undefined}));
            state.referenceFallback = {
              detected: true, courtType: "half", players, objects: [], actions: verified.actions, scanAudit: verified.scanAudit, notes: "", rectified: true,
              courtReference, landmarkAligned: true, landmarkMarkerCount: marked?.markers.length,
            };
            continue;
          }
        }
      }
      const regions = labelled.length ? labelled : fallbackGraphicRegions(canvas, debug);

      if (!regions.length) {
        debug.reject({ stage: "schéma", what: "zone Graphic", why: "aucune zone graphique identifiée sur cette vue" });
      }

      // ---- PLUSIEURS DESSINS SUR UNE MÊME PAGE --------------------------
      // On cherche un terrain, on le retient, puis on l'EFFACE de la carte des
      // lignes et on recommence. Chaque terrain est ainsi trouvé pour lui-même,
      // au lieu d'espérer qu'un découpage en régions tombe juste. Une page à
      // deux schémas donne deux AiExerciseDiagram distincts.
      const excluded: Point[][] = [];
      const before = state.diagrams.length;
      for (let pass = 0; pass < MAX_GRAPHICS; pass += 1) {
        if (state.diagrams.length >= MAX_GRAPHICS) break;
        let steps: string[] = [];
        let found: Rectified | null = null;
        /*
         * RECONSTRUCTION INDÉPENDANTE DU SCHÉMA SUIVANT.
         *
         * Effacer les lignes du terrain déjà retenu ne suffit pas : la carte des
         * lignes reste calculée sur la page entière, la transformée de Hough n'y
         * garde qu'un nombre limité de droites, et celles du second dessin —
         * plus courtes, plus loin du centre — n'y figurent plus. Mesuré : le
         * second demi-terrain d'une page sortait à 37 % pour 42 % requis, avec
         * un quadrilatère de travers.
         *
         * On repart donc de la BANDE RESTANTE : la plus grande zone de l'image
         * qui ne recouvre pas les terrains déjà retenus. La carte des lignes y
         * est reconstruite entièrement, les droites y sont redétectées, et le
         * second terrain y est cherché pour lui-même — sans réutiliser aucune
         * droite du premier.
         */
        const searchRegion = excluded.length ? residualRegion(canvas, excluded) : undefined;
        if (excluded.length && !searchRegion) {
          debug.note(`passage ${pass + 1} : plus de zone libre exploitable`);
          break;
        }
        try {
          found = rectifyCourt(canvas, searchRegion ?? undefined, (reasons) => {
            steps = reasons;
          }, excluded.length ? excluded : undefined);
        } catch (error) {
          steps = [`exception : ${error instanceof Error ? error.message : String(error)}`];
          found = null;
        }
        if (!found) {
          debug.note(
            `passage ${pass + 1} : plus de terrain redressable${steps.length ? ` — ${steps[steps.length - 1]}` : ""}`
          );
          break;
        }
        excluded.push(found.quad);
        const bounds = quadBounds(found.quad);
        debug.addRegion({ frame: frameIndex, rect: bounds, from: `redressement, passage ${pass + 1}` });
        await collectFromRegion(canvas, bounds, Boolean(labelled.length), frameIndex, debug, state, found);
      }

      // Aucun terrain redressé : on garde intégralement l'ancien chemin.
      if (state.diagrams.length === before) {
        debug.note("aucun redressement exploitable → détection classique par régions");
        for (const region of regions) {
          if (state.diagrams.length >= MAX_GRAPHICS) break;
          debug.addRegion({
            frame: frameIndex,
            rect: region,
            from: labelled.length ? "libellé Graphic" : "détection visuelle",
          });
          await collectFromRegion(canvas, region, Boolean(labelled.length), frameIndex, debug, state);
        }
      }
    }

    const referenceFallback = !isVideo && diagrams.length === 0 ? state.referenceFallback : undefined;
    if (referenceFallback && state.flatReference) {
      onStatus?.("Recherche des joueurs et des tracés noirs…");
      try {
        const recovered = await recoverReferenceInk(state.flatReference, referenceFallback.actions);
        referenceFallback.players = recovered.players;
        const colored = referenceFallback.actions.map(action => {
          const from = action.from;
          const nearby = from ? recovered.players.filter(player =>
            player.team === "def" && Math.hypot(player.x - from.x, player.y - from.y) < .04) : [];
          return nearby.length === 1 ? { ...action, fromPlayer: nearby[0].key } : action;
        });
        referenceFallback.actions = [...recovered.actions, ...colored]
          .map((action, index) => ({ ...action, order: index + 1 }));
        await supplementReferenceSymbols(referenceFallback, state.flatReference);
      } catch (error) {
        debug.note(`Reconnaissance des tracés noirs indisponible : ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    /* ------------------------------------------------------------ champs */

    const titleRaw = (bestZones.title || "").split("\n")[0].trim();
    const title = looksLikeRealText(titleRaw, 1) ? titleRaw : "";
    const deroulement = toLines(bestZones.description || "");
    const consignes = toLines(bestZones.tips || "");
    const organisation = (bestZones.organisation || "").trim();

    // Goals / Purpose / Skills → Évolution / Variantes (choix produit validé).
    const variantesParts = [bestZones.variations || "", bestZones.goals || ""].map((part) => part.trim()).filter(Boolean);
    const variantes = toLines(variantesParts.join("\n"));

    const equipment = parseEquipment(bestZones.equipment || "");
    const readPlayers = parsePlayers(bestZones.players || "");
    const categorieRaw = parseCategory(bestZones.agegroup || "");
    const temps = parseDuration([bestZones.description, bestZones.tips, bestZones.organisation].filter(Boolean).join("\n"));

    // Le nombre de joueurs et le schéma reconstruit ne doivent pas se
    // contredire à l'écran : à défaut de valeur lue, on prend ce qui a été posé.
    const drawnPlayers = diagrams.reduce((max, diagram) => Math.max(max, diagram.players.length), 0);
    const joueurs = readPlayers ?? (drawnPlayers > 0 ? Math.min(30, drawnPlayers) : null);

    // Thèmes : correspondance par MOT, et le libellé le plus long gagne, sinon
    // « Collectif » se déclenchait à l'intérieur de « fondamentaux pré collectif ».
    const themeSource = normalize(
      [bestZones.title, bestZones.description, bestZones.variations, bestZones.tips].filter(Boolean).join(" ")
    );
    const matched: string[] = [];
    let remaining = themeSource;
    for (const theme of [...ALLOWED_THEMES].sort((a, b) => b.length - a.length)) {
      const needle = normalize(theme);
      if (!containsWord(remaining, needle)) continue;
      matched.push(theme);
      remaining = remaining.split(needle).join(" ");
    }
    const themes = matched
      .sort((a, b) => ALLOWED_THEMES.indexOf(a) - ALLOWED_THEMES.indexOf(b))
      .slice(0, 5);

    if (!title) warnings.push("Aucun titre n'a pu être lu : renseigne-le avant de créer l'exercice.");
    if (!deroulement.length) warnings.push("Aucune zone Description / Déroulement n'a été trouvée : le champ reste vide.");
    if (!diagrams.length) {
      warnings.push(
        !isVideo && state.referenceFallback
          ? "Reconstruction partielle : vérifie le calque et complète les éléments manquants."
          : "Aucun schéma exploitable n'a été reconnu : tu peux le dessiner dans Plaquette."
      );
    }
    else {
      const unsure = diagrams.reduce(
        (count, diagram) => count + diagram.players.filter((player) => player.labelConfident === false).length,
        0
      );
      const plural = diagrams.length > 1;
      warnings.push(
        `${diagrams.length} schéma${plural ? "s" : ""} reconstruit${plural ? "s" : ""} dans Plaquette : vérifie les positions avant de créer l'exercice.`
      );
      if (unsure > 0) {
        warnings.push(
          unsure > 1
            ? `${unsure} numéros de joueur n'ont pas pu être lus avec certitude : des numéros provisoires ont été posés.`
            : "1 numéro de joueur n'a pas pu être lu avec certitude : un numéro provisoire a été posé."
        );
      }
      if (readPlayers === null && drawnPlayers > 0) {
        warnings.push(`Nombre de joueurs déduit du schéma (${drawnPlayers}) : ajuste-le si besoin.`);
      }
    }
    warnings.push("Type et niveau ne sont pas lus sur le document : valeurs par défaut (Collectif / Intermédiaire).");
    if (state.mediumConfidence) {
      warnings.push(
        "Le terrain a été redressé avec une confiance moyenne : vérifie les positions de près avant de sauvegarder."
      );
    }
    const lowConfidencePlayers = diagrams.reduce(
      (count, diagram) =>
        count + diagram.players.filter((player) => (player.typeConfidence ?? 1) < 0.5 || player.type === "unknown").length,
      0
    );
    if (lowConfidencePlayers > 0) {
      warnings.push(
        `${lowConfidencePlayers} joueur${lowConfidencePlayers > 1 ? "s" : ""} attend${lowConfidencePlayers > 1 ? "ent" : ""} une confirmation attaquant / défenseur.`
      );
    }

    /* ------------------------------------------------- confiance globale */
    // Trois sources, pondérées : la géométrie (a-t-on le bon terrain ?), les
    // éléments (sont-ils sûrs ?) et le texte. Aucune détection n'est réputée
    // certaine : à défaut de mesure, on retient 0.5, jamais 1.
    const allPlayers = diagrams.flatMap((diagram) => diagram.players);
    const allActions = diagrams.flatMap((diagram) => diagram.actions);
    const mean = (values: number[]): number =>
      values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
    const geometryConfidence = mean(diagrams.map((diagram) => diagram.confidence ?? 0.4));
    const elementConfidence = mean([
      ...allPlayers.map((player) => (player.confidence ?? 0.5) * 0.6 + (player.typeConfidence ?? 0.5) * 0.4),
      ...allActions.map((action) => action.confidence ?? 0.5),
    ]);
    const importConfidence = diagrams.length
      ? Number((geometryConfidence * 0.45 + elementConfidence * 0.4 + bestOcrConfidence * 0.15).toFixed(3))
      : Number((bestOcrConfidence * 0.4).toFixed(3));
    debug.setConfidence(importConfidence);
    debug.note(
      `confiance globale ${(importConfidence * 100).toFixed(0)} % ` +
        `(géométrie ${(geometryConfidence * 100).toFixed(0)} %, ` +
        `éléments ${(elementConfidence * 100).toFixed(0)} %, ` +
        `texte ${(bestOcrConfidence * 100).toFixed(0)} %)`
    );

    const emptyDiagram: AiExerciseDiagram = {
      detected: false,
      courtType: "half",
      players: [],
      objects: [],
      actions: [],
      notes: "",
    };

    return {
      title,
      organisation,
      deroulement,
      consignes,
      variantes,
      plots: equipment.plots,
      ballons: equipment.ballons,
      paniers: equipment.paniers,
      joueurs,
      categorie: (categorieRaw || "— Choisir —") as AiExerciseImport["categorie"],
      type: "Collectif",
      niveau: "Intermédiaire",
      temps,
      themes,
      diagram: diagrams[0] || emptyDiagram,
      diagrams,
      source: "local",
      rectifiedImage: state.rectifiedImage,
      referenceFallback,
      importConfidence,
      confidence: {
        text: bestOcrConfidence,
        diagram: diagrams.length
          ? diagrams.reduce((sum, item) => sum + (item.confidence || 0.5), 0) / diagrams.length
          : 0,
      },
      warnings,
      debug: debug.snapshot(),
    };
  } finally {
    await releaseOcr();
  }
}
