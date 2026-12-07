'use client';

// MYBASKET LIVESTAT V11.0 — live individuel / technique / touche / shot chart

/**
 * Prise de stats LIVE — wizard une-étape-à-la-fois (Sportscode / FIBA LiveStats)
 * Intégré au Management ("Stats Live"). Choix de l'équipe depuis les vraies équipes Supabase.
 * Joueurs + photos issus de la table players.
 *
 * Étapes : Création du match (date / adversaire / équipe / 5 majeur) puis saisie :
 *  - 1 seul choix attaque/défense au début de chaque quart-temps, ensuite bascule auto
 *  - chrono live, scores par quart-temps, changements
 *  - aucune validation (auto-enregistrement), shot chart au clic
 *  - box-score consultable + analyses (temps forts/joueur, lineups, stops, possessions)
 */

import ClearVideoPlayer from "@/components/prise-stats-pro/ClearVideoPlayer";
import { isPickCoverage, matchCompetitionType, orderOffensiveSystems } from "@/lib/live-system-layout";
import { createPortal } from "react-dom";
import { type MouseEvent, useEffect, useRef, useState } from 'react';
import { CODING_MODES, type CodingMode, isPostLikeCodingMode } from '@/components/prise-stats-pro/coding-modes';
import { createClient } from "@/lib/supabase/client";
import { openMontageDestination } from "@/lib/montage/incoming-clips";
import { sendActionToMontageLibrary } from "@/lib/montage/favorite-source";
import { getTeams, saveTeam } from "@/lib/equipes-store";
import { emptyTeam } from "@/types/player";
import {
  saveLiveMatch,
  ensureLiveMatch,
  persistLiveAction,
  deleteLiveAction,
  upsertLiveMatchAggregates,
  finalizeLiveMatch,
  saveProjectState,
  listProjects,
  loadProject,
  deleteProject,
  type LiveProjectSummary,
  type LiveMatchAction,
} from "@/lib/stats-supabase";
import { listPlaybooks, listPlaybookSystems, type Playbook, type PlaybookSystem } from "@/lib/playbook";
import { fetchTeamTags, makeTagResolver, useLivestatTags } from "@/lib/livestat-tags";
import ActionClipsModal, { type ClipAction } from "@/components/prise-stats-pro/ActionClipsModal";
import GoogleDriveVideoPicker from "@/components/video/GoogleDriveVideoPicker";
import type { GoogleDrivePickedVideo } from "@/lib/google-drive/client";
import {
  googleDriveFileStreamUrl,
  linkGoogleDriveFileToMatch,
} from "@/lib/google-drive/client";
import VideoSyncModal from "@/components/prise-stats-pro/VideoSyncModal";
import { readCodingProfiles, writeCodingProfiles, normalizeCodingProfileHighlights } from "@/lib/live-coding-profile-store";
import { highlightLabel, versionedHighlightKey, highlightBaseKey } from "@/lib/livestat-labels";
import LiveCodingSettingsModal, { DEFAULT_WORKFLOW_PREFS, type LiveWorkflowPrefs, type LiveCodingProfile, type CodingButtonGroup } from "@/components/prise-stats-pro/LiveCodingSettingsModal";
import LivePlayerAssociationModal, { type AssociableLiveAction } from "@/components/prise-stats-pro/LivePlayerAssociationModal";
import MatchReviewBuilder, { MatchReviewWindowPicker, type MatchReviewEvent, type MatchReviewLayout } from "@/components/prise-stats-pro/MatchReviewBuilder";
import ShotChart, { SHOT_ZONES, zoneById, resolveShotZone } from "@/components/prise-stats-pro/ShotChart";
import {
  type VideoSyncState,
  NATIVE_SYNC,
  normalizeSync,
  resolveActionClipBounds,
  resolveSyncedVideoTime,
  syncToProjectState,
  formatOffset,
} from "@/lib/video-sync";
import PickQuickTagger from '@/components/prise-stats-pro/PickQuickTagger';
import { queueSharedMarker, flushSharedMarkers } from '@/lib/live-marker-queue';
import { sharedMatchFollower, sharedSessionKey } from '@/lib/live-match-authority';
import { createSharedLiveSession, joinSharedLiveSession, openSharedPossession, savePickEvent, subscribeSharedLive, updateSharedLiveState, type SharedLiveState } from '@/lib/live-mutualization';
import {
  attachMatchVideoFile,
  relinkMatchVideo,
  restoreMatchVideoForClip,
} from "@/lib/video/match-video-resolver";

/* Safari/WebKit peut exposer un TimeRanges vide sous le nom interne
 * `EmptyRanges`. Certaines opérations vidéo détachées peuvent alors tenter
 * de résoudre ce symbole global. Ce petit fallback évite le ReferenceError
 * sans modifier la logique vidéo ni les données du match. */
class MyBasketEmptyRanges {
  readonly length = 0;
  start(_index: number): number { throw new DOMException('IndexSizeError', 'IndexSizeError'); }
  end(_index: number): number { throw new DOMException('IndexSizeError', 'IndexSizeError'); }
}

if (typeof globalThis !== 'undefined' && !(globalThis as any).EmptyRanges) {
  (globalThis as any).EmptyRanges = MyBasketEmptyRanges;
}

/* ============================ Types ============================ */
interface Player { id: string; num: number; name: string; pos: string; photo?: string }
type Ctx = '' | 'attaque' | 'defense';

interface Draft {
  context: Ctx; systemeJeu: string; inbound: string; tempsFort: string; coverage: string;
  playerId: string | null; actionType: string;
  shotType: string; shotResult: string; shotRange?: 'interior' | 'exterior' | 'three' | null; specialCase: string;
  ftAttempts: number; ftMade: number; ftResults: string[];
  zone: string; courtX: number | null; courtY: number | null;
  reboundType: string; reboundPlayerId: string | null;
  // Joueur impliqué dans une faute au rebond, sans écraser le tireur.
  reboundFoulPlayerId?: string | null;
  assist: boolean | null; assistPlayerId: string | null;
  foulOutcome: string;
  // AJOUT §2 · playbook, système mappé, bornes de possession, joueur adverse
  playbookId?: string | null;
  systemeSlot?: string | null;
  systemeId?: string | null;
  systemeName?: string | null;
  possessionStart?: number | null;
  possessionEnd?: number | null;
  opponentPlayerId?: string | null;
  opponentPlayerName?: string | null;
  opponentPlayerNumber?: string | null;
  // Clip court commun Temps fort / Joueur / Tir.
  eventClipStart?: number | null;
  // Qualification coach facultative. Un seul clic + ou - est autorisé pendant l'action.
  evaluation?: 'positive' | 'negative' | null;
  // Pick : acteurs liés à la même action / possession.
  pickHandlerId?: string | null;
  pickRollerId?: string | null;
  pickCoverageSkipped?: boolean;
}
interface StatA extends Draft {
  id: string;
  clock: string;
  q: number;
  lineup: string[];
  videoTime?: number | null;
  clipStart?: number | null;
  clipEnd?: number | null;
  syncStatus?: string | null;
}

/* ============================ Données "Mes équipes" ============================ */
const TEAMS_KEY = 'mybasket_equipes';
const SESSION_KEY = (id: string) => `mybasket_prise_stats_session_${id}`;

const DEFAULT_TEAMS = [
  {
    id: 'demo-roanne', name: 'ROANNE',
    players: [
      { id: 'p4', num: 4, name: 'S. Dupont', pos: 'G' }, { id: 'p5', num: 5, name: 'N. Potin', pos: 'G' },
      { id: 'p7', num: 7, name: 'J. Diallo', pos: 'G' }, { id: 'p14', num: 14, name: 'D. Benomar', pos: 'C' },
      { id: 'p9', num: 9, name: 'M. Kaba', pos: 'G' }, { id: 'p11', num: 11, name: 'T. Maleme', pos: 'F' },
      { id: 'p8', num: 8, name: 'L. Mendy', pos: 'F' },
    ],
  },
];

function normalizePlayer(p: any): Player {
  const num = Number(p.num ?? p.numero ?? p.number ?? p.number_jersey ?? p.maillot ?? 0) || 0;

  const name =
    p.name ||
    [p.first_name, p.last_name].filter(Boolean).join(' ').trim() ||
    [p.prenom, p.nom].filter(Boolean).join(' ').trim() ||
    p.nom ||
    p.fullName ||
    p.displayName ||
    (num ? `Joueur ${num}` : 'Joueur');

  const pos = p.pos || p.poste || p.postePrincipal || p.position || '';
  const photo = p.photo_url || p.photo || p.avatar || p.image || p.photoUrl || p.url || '';
  const id = String(p.id ?? p.playerId ?? `${num}-${name}`);

  return { id, num, name, pos, photo };
}

function readTeamsFromLocalStorage(): { id: string; name: string; players: Player[] }[] {
  if (typeof window === 'undefined') return DEFAULT_TEAMS as any;

  try {
    const raw = window.localStorage.getItem(TEAMS_KEY);
    if (!raw) return DEFAULT_TEAMS as any;

    const data = JSON.parse(raw);
    const list: any[] = Array.isArray(data) ? data : data?.teams || data?.equipes || [];

    const mapped = list
      .map((t) => ({
        id: String(t.id ?? ''),
        name: String(t.nom || t.name || t.teamName || 'Équipe').toUpperCase(),
        players: (t.players || t.joueurs || t.effectif || t.roster || [])
          .map(normalizePlayer)
          .filter((p: Player) => p.id),
      }))
      .filter((t) => t.id && t.players.length);

    return mapped.length ? mapped : (DEFAULT_TEAMS as any);
  } catch {
    return DEFAULT_TEAMS as any;
  }
}

async function readTeams(): Promise<{ id: string; name: string; clubName?: string; category?: string; players: Player[]; teamType?: string; isScoutTeam?: boolean; primaryColor?: string; secondaryColor?: string; logo?: string }[]> {
  if (typeof window === 'undefined') return [];

  try {
    const loadedTeams = await getTeams();

    return (loadedTeams ?? [])
      .filter(
        (team: any) =>
          team?.isShared !== true ||
          team?.collaborationPermissions?.livestats === true,
      )
      .map((team: any) => ({
        id: String(team.id || ''),
        name: String(team.name || team.clubName || team.club_name || 'Équipe').toUpperCase(),
        clubName: String(team.clubName || team.club_name || team.name || '').trim(),
        category: String(team.category || team.cat || '').trim(),
        teamType: String(team.teamType ?? team.team_type ?? ((team.isScoutTeam || team.scout) ? 'scout' : 'coached')),
        isScoutTeam: Boolean(team.isScoutTeam || team.scout || String(team.teamType ?? team.team_type ?? '').toLowerCase() === 'scout'),
        primaryColor: team.primaryColor || team.primary_color || team.color || team.couleur || team.color1 || team.couleur1 || '',
        secondaryColor: team.secondaryColor || team.secondary_color || team.color2 || team.couleur2 || '',
        logo: team.logo || team.logo_url || team.club_logo_url || '',
        players: (team.players || [])
          .map((player: any) =>
            normalizePlayer({
              id: player.id,
              num: player.num ?? player.number ?? player.jersey_number ?? 0,
              first_name: player.firstName ?? player.first_name,
              last_name: player.lastName ?? player.last_name,
              // Certaines anciennes fiches joueurs ont le prénom/nom dans metadata
              // alors que les colonnes normalisées peuvent être vides. getTeams() expose
              // déjà ces valeurs via firstName/lastName ; on garde aussi les variantes
              // historiques pour éviter qu'un UUID apparaisse dans le rapport.
              name:
                [
                  player.firstName ?? player.first_name ?? player.prenom ?? player.first_name_player ?? player.metadata?.firstName ?? player.metadata?.first_name ?? player.metadata?.prenom,
                  player.lastName ?? player.last_name ?? player.nom ?? player.last_name_player ?? player.metadata?.lastName ?? player.metadata?.last_name ?? player.metadata?.nom,
                ]
                  .filter((value: any) => String(value ?? '').trim())
                  .map((value: any) => String(value).trim())
                  .join(' ')
                  .trim() ||
                String(player.name ?? player.fullName ?? player.displayName ?? player.metadata?.name ?? player.metadata?.fullName ?? '').trim(),
              pos: player.postePrincipal ?? player.position_primary ?? player.position ?? '',
              photo_url: player.photo ?? player.photo_url ?? player.avatar_url ?? '',
            }),
          )
          .filter((player: Player) => player.id)
          .sort((a: Player, b: Player) => a.num - b.num),
      }))
      .filter(
        (team: { id: string; players: Player[]; teamType?: string; isScoutTeam?: boolean }) =>
          team.id &&
          /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(team.id) &&
          (team.players.length > 0 || team.isScoutTeam === true || String(team.teamType || '').toLowerCase() === 'scout'),
      );
  } catch (error) {
    console.error('Erreur chargement équipes MyBasket prise stats :', error);
    return [];
  }
}

/* ============================ Constantes wizard ============================ */
const SYSTEMES_JEU = [
  { id: 'contre-attaque', label: 'Contre attaque', ic: '⚡' },
  { id: 'libre', label: 'Libre', ic: '◌' },
  { id: 'transition', label: 'Transition 1', ic: '🏃' },
  { id: 'transition-2', label: 'Transition 2', ic: '🏃' },
  { id: 'systeme-1', label: 'Système 1', ic: '①' },
  { id: 'systeme-2', label: 'Système 2', ic: '②' },
  { id: 'systeme-3', label: 'Système 3', ic: '③' },
  { id: 'systeme-4', label: 'Système 4', ic: '④' },
  { id: 'systeme-5', label: 'Système 5', ic: '⑤' },
  { id: 'systeme-6', label: 'Système 6', ic: '⑥' },
  { id: 'systeme-7', label: 'Système 7', ic: '⑦' },
  { id: 'systeme-8', label: 'Système 8', ic: '⑧' },
  // AJOUT §3 · remises en jeu
  { id: 'slob-1', label: 'SLOB 1', ic: '🅢' },
  { id: 'slob-2', label: 'SLOB 2', ic: '🅢' },
  { id: 'blob-1', label: 'BLOB 1', ic: '🅑' },
  { id: 'blob-2', label: 'BLOB 2', ic: '🅑' },
];

const TEMPS = [
  {
    id: "pick_side",
    label: "Pick Side",
    icon: "🏃",
  },
  {
    id: "pick_top",
    label: "Pick Top",
    icon: "🏃",
  },
  {
    id: "pick_non_porteur",
    label: "Pick non porteur",
    icon: "🏃",
  },
  {
    id: "one_vs_one",
    label: "1v1",
    icon: "🏀",
  },
  {
    id: "hand_off",
    label: "Hand Off",
    icon: "🤝",
  },
  {
    id: "drive_kick",
    label: "Drive & Kick",
    icon: "🎯",
  },
  {
    id: "jeu_sans_ballon",
    label: "Jeu sans ballon",
    icon: "✂️",
  },
  {
    id: "passing",
    label: "Passing",
    icon: "🔁",
  },
  {
    id: "rebond_offensif",
    label: "Rebond offensif",
    icon: "🔄",
  },
  {
    id: "autres",
    label: "Autres",
    icon: "＋",
  },
];
const COVERAGES = [
  { id: 'step-out', label: 'Step out' }, { id: 'switch', label: 'Switch' }, { id: 'under', label: 'Under' },
  { id: 'protect', label: 'Protect' }, { id: 'ice', label: 'ICE' },
];
const ATT_ACTIONS = [
  { id: 'tir', label: 'Tir', ic: '🏀' }, { id: 'faute-provoquee', label: 'Faute provoquée', ic: '🔔' },
  { id: 'touche', label: 'Touche / Sortie', ic: '⤵' }, { id: 'perte', label: 'Perte de balle', ic: '✖' },
  { id: 'contre', label: 'Contre', ic: '🛑' },
  { id: 'faute-commise', label: 'Faute commise', ic: '🟨' },
];
const DEF_ACTIONS = [
  { id: 'tir', label: 'Tir adverse', ic: '🏀' },
  { id: 'interception', label: 'Interception / récupération', ic: '🖐' },
  { id: 'perte-adverse', label: 'BP adverse', ic: '✖' },
  { id: 'contre', label: 'Contre', ic: '🛑' },
  { id: 'touche', label: 'Touche', ic: '⤵' },
  { id: 'faute-provoquee', label: 'Faute provoquée', ic: '🔔' },
  { id: 'faute-commise', label: 'Faute commise', ic: '🟨' },
];
const NEEDS_PLAYER_DEF = ["contre"];
const CAN_TAG_PLAYER_DEF = ["interception", "perte-adverse"];

/* ============================================================================
 * V6 · Boutons de codification configurables (préparation Management)
 * ----------------------------------------------------------------------------
 * Les temps forts continuent d'utiliser livestat_tags. Les AUTRES boutons
 * (actions attaque/défense, coverages, résultats, rebonds, fautes) pourront
 * plus tard venir de la table `livestat_coding_buttons`. Ici on ne BRANCHE
 * rien qui puisse casser : on définit seulement le TYPE de config + un
 * resolver à FALLBACK sur les constantes actuelles. La `key` reste stable
 * (matrices/fiches restent reliées) ; on n'affiche jamais la key brute.
 * ========================================================================== */
type CodingButtonCfg = {
  key: string;            // clé stable (= id historique) — jamais affichée telle quelle
  label: string;         // libellé affiché
  emoji?: string;        // emoji/icône
  category?: string;     // 'att-action' | 'def-action' | 'coverage' | 'result' | 'rebound' | 'foul'
  stage?: string;        // étape wizard concernée
  color?: string | null;
  shortcut_key?: string | null;
  shortcut_modifier?: string | null;
  sort_order?: number;
  is_active?: boolean;
  clip_mode?: string | null;
  pre_roll?: number | null;
  post_roll?: number | null;
};

// Fallback = constantes actuelles, converties une seule fois au shape config.
const CODING_FALLBACK: Record<string, CodingButtonCfg[]> = {
  'system': SYSTEMES_JEU.map((o, i) => ({ key: o.id, label: o.label, emoji: o.ic, category: 'system', stage: 'systeme', sort_order: i, is_active: true })),
  'att-action': ATT_ACTIONS.map((o, i) => ({ key: o.id, label: o.label, emoji: o.ic, category: 'att-action', stage: 'action', sort_order: i, is_active: true })),
  'def-action': DEF_ACTIONS.map((o, i) => ({ key: o.id, label: o.label, emoji: o.ic, category: 'def-action', stage: 'action', sort_order: i, is_active: true })),
  'coverage': COVERAGES.map((o, i) => ({ key: o.id, label: o.label, category: 'coverage', stage: 'coverage', sort_order: i, is_active: true })),
  'result': [
    { key:'2-made', label:'2PTS marqué', emoji:'✓', category:'result', stage:'result', sort_order:0, is_active:true },
    { key:'2-missed', label:'2PTS raté', emoji:'✕', category:'result', stage:'result', sort_order:1, is_active:true },
    { key:'3-made', label:'3PTS marqué', emoji:'✓', category:'result', stage:'result', sort_order:2, is_active:true },
    { key:'3-missed', label:'3PTS raté', emoji:'✕', category:'result', stage:'result', sort_order:3, is_active:true },
  ],
  'foul': [
    { key:'touche', label:'Touche', category:'foul', stage:'faute', sort_order:0, is_active:true },
    { key:'lf2', label:'2 LF', category:'foul', stage:'faute', sort_order:1, is_active:true },
    { key:'2plus1', label:'2pts + 1LF', category:'foul', stage:'faute', sort_order:2, is_active:true },
    { key:'lf3', label:'3 LF', category:'foul', stage:'faute', sort_order:3, is_active:true },
    { key:'3plus1', label:'3pts + 1LF', category:'foul', stage:'faute', sort_order:4, is_active:true },
  ],
  'rebound': [
    { key:'off', label:'Rebond offensif', emoji:'🔄', category:'rebound', stage:'rebound', sort_order:0, is_active:true },
    { key:'def', label:'Rebond défensif', emoji:'🧲', category:'rebound', stage:'rebound', sort_order:1, is_active:true },
    { key:'touche-pour', label:'Touche / sortie pour moi', emoji:'↪', category:'rebound', stage:'rebound', sort_order:2, is_active:true },
    { key:'touche-contre', label:'Touche / sortie contre moi', emoji:'↩', category:'rebound', stage:'rebound', sort_order:3, is_active:true },
  ],
};

/**
 * Resolver de boutons de codification. En V6 il renvoie toujours le fallback
 * (constantes). Quand Management écrira dans livestat_coding_buttons, il
 * suffira d'alimenter `db` : les boutons actifs de la catégorie priment, triés
 * par sort_order ; sinon fallback constantes. AUCUNE key n'est inventée.
 */
function resolveCodingButtons(
  category: string,
  db?: CodingButtonCfg[] | null
): CodingButtonCfg[] {
  if (db && db.length) {
    const categoryRows = db.filter((b) => b.category === category);
    if (categoryRows.length) {
      return categoryRows
        .filter((b) => b.is_active !== false)
        .slice()
        .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
    }
  }
  return CODING_FALLBACK[category] ?? [];
}

const NAV = ['Contexte', 'Système de jeu', 'Temps fort', 'Joueur', "Type d'action", 'Résultat', 'Où ?', 'Conséquence'];
const STAGE_NAV: Record<string, number> = {
  context: 0, inbound: 1, systeme: 1, temps: 2, coverage: 2, player: 3, action: 4, faute: 4, 'technical-foul-target': 4, result: 5, ft: 5, zone: 6, rebound: 7, assist: 7,
};
const emptyDraft = (): Draft => ({
  context: '', systemeJeu: '', inbound: '', tempsFort: '', coverage: '', playerId: null, actionType: '',
  shotType: '', shotResult: '', shotRange: null, specialCase: 'aucun', ftAttempts: 0, ftMade: 0, ftResults: [],
  zone: '', courtX: null, courtY: null, reboundType: '', reboundPlayerId: null, reboundFoulPlayerId: null, assist: null, assistPlayerId: null, foulOutcome: '',
  // AJOUT §2
  playbookId: null, systemeSlot: null, systemeId: null, systemeName: null,
  possessionStart: null, possessionEnd: null, eventClipStart: null,
  opponentPlayerId: null, opponentPlayerName: null, opponentPlayerNumber: null,
  evaluation: null, pickHandlerId: null, pickRollerId: null, pickCoverageSkipped: false,
});

/* ============================ Calculs ============================ */
const POSS = (c: Ctx): Ctx => (c === 'attaque' ? 'defense' : c === 'defense' ? 'attaque' : '');
const isMyRebound = (c: Ctx, t: string) => (c === 'attaque' && t === 'off') || (c === 'defense' && t === 'def');
const reboundNext = (c: Ctx, t: string): Ctx =>
  t === 'off' ? (c === 'attaque' ? 'attaque' : 'defense')
    : t === 'def' ? (c === 'attaque' ? 'defense' : 'attaque')
      : t === 'touche-pour' ? 'attaque' : t === 'touche-contre' ? 'defense' : POSS(c);

function isAndOneBasket(specialCase: string) {
  return ['2pts+1lf', '3pts+1lf', 'unsportsmanlike-2pts+1lf', 'unsportsmanlike-3pts+1lf', 'unsportsmanlike-committed-2pts+1lf', 'unsportsmanlike-committed-3pts+1lf'].includes(specialCase);
}

const isDefensiveShotFoulDrawn = (action: Pick<Draft, 'context' | 'actionType' | 'shotType' | 'shotResult' | 'foulOutcome'>) =>
  action.context === 'defense' && action.actionType === 'tir' &&
  (action.shotType === '2PTS' || action.shotType === '3PTS') &&
  action.shotResult === 'missed' && action.foulOutcome === 'rebound-foul-drawn';

const reboundContext = (action: Draft): Ctx =>
  isDefensiveShotFoulDrawn(action) && action.ftAttempts > 0 ? 'attaque' : action.context;

function ptsOf(a: Draft) {
  if (isDefensiveShotFoulDrawn(a)) return a.ftMade || 0;
  if (a.actionType === 'faute-technique' && a.foulOutcome === 'technical-for') return a.ftMade || 0;
  // Une antisportive provoquée donne sa réparation à notre équipe, quel que soit
  // le contexte depuis lequel elle a été saisie (attaque ou défense).
  if (a.actionType === 'faute-provoquee' && (a.specialCase === 'unsportsmanlike' || a.specialCase === 'unsportsmanlike-2pts+1lf' || a.specialCase === 'unsportsmanlike-3pts+1lf')) {
    let p = a.ftMade || 0;
    if (a.specialCase === 'unsportsmanlike-2pts+1lf') p += 2;
    else if (a.specialCase === 'unsportsmanlike-3pts+1lf') p += 3;
    return p;
  }
  if (a.context === 'defense') return 0;

  // Faute provoquée sur panier marqué :
  // 2+1 = 2 points déjà marqués + 1 LF éventuel
  // 3+1 = 3 points déjà marqués + 1 LF éventuel
  if (a.actionType === 'faute-provoquee') {
    if (a.specialCase === '2pts+1lf') return 2 + (a.ftMade || 0);
    if (a.specialCase === '3pts+1lf') return 3 + (a.ftMade || 0);
    if (a.specialCase === 'unsportsmanlike-2pts+1lf') return 2 + (a.ftMade || 0);
    if (a.specialCase === 'unsportsmanlike-3pts+1lf') return 3 + (a.ftMade || 0);
  }

  let p = 0;
  if (a.shotType === 'LF') p += a.ftMade || 0;
  else if (a.actionType === 'tir' && a.shotResult === 'made') { if (a.shotType === '2PTS') p = 2; else if (a.shotType === '3PTS') p = 3; }
  if (a.actionType === 'tir' && a.shotType !== 'LF' && a.shotResult === 'made' && a.specialCase !== 'aucun') p += a.ftMade || 0;
  return p;
}
function themPtsOf(a: Draft) {
  if (a.actionType === 'faute-technique' && a.foulOutcome === 'technical-against') return a.ftMade || 0;
  if (a.actionType === 'faute-commise' && (a.specialCase === 'unsportsmanlike-committed' || a.specialCase === 'unsportsmanlike-committed-2pts+1lf' || a.specialCase === 'unsportsmanlike-committed-3pts+1lf')) {
    let p = a.ftMade || 0;
    if (a.specialCase === 'unsportsmanlike-committed-2pts+1lf') p += 2;
    else if (a.specialCase === 'unsportsmanlike-committed-3pts+1lf') p += 3;
    return p;
  }
  if (a.context === 'defense' && a.actionType === 'tir' && a.shotResult === 'made')
    return a.shotType === '3PTS' ? 3 : a.shotType === 'LF' ? 1 : 2;
  if (a.context === 'defense' && a.actionType === 'faute-commise') {
    let p = a.ftMade || 0;
    if (a.specialCase === '2pts+1lf') p += 2; else if (a.specialCase === '3pts+1lf') p += 3;
    return p;
  }
  return 0;
}
const fmt = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
const periodLabel = (period: number) => (period <= 4 ? `Q${period}` : `OT${period - 4}`);
const periodDuration = (period: number) => (period <= 4 ? 600 : 300);
const uid = () => Math.random().toString(36).slice(2, 9);
const isSupabaseUuid = (value: string | null | undefined) =>
  !!value &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value
  );

const isReviewTag = (a: StatA) => a.actionType === 'marqueur' && a.tempsFort?.startsWith('cw1:mon-mode-');
const clipEditKey = (a: StatA) => isReviewTag(a) && a.clipStart != null && a.clipEnd != null
  ? `mon-mode:${a.q}:${a.context}:${a.clipStart}:${a.clipEnd}` : a.id;

function describe(a: StatA, find: (id: string | null) => Player | undefined) {
  if (isReviewTag(a)) return { b: "TAG", c: "b-neutral", t: highlightLabel(a.tempsFort) };
  if (a.actionType === 'tir') {
    if (a.context === 'defense') {
      const made = a.shotResult === 'made';
      return {
        b: 'ADV',
        c: made ? 'b-neutral' : 'b-def',
        t: made
          ? `Panier adverse (${a.shotType === '3PTS' ? 3 : a.shotType === 'LF' ? 1 : 2})`
          : isDefensiveShotFoulDrawn(a) && a.ftAttempts > 0
            ? `Tir adverse manqué · faute provoquée · ${a.ftMade}/${a.ftAttempts} LF pour nous`
            : 'Tir adverse manqué',
      };
    }

    if (a.shotType === 'LF') {
      return {
        b: 'LF',
        c: a.ftMade > 0 ? 'b-ft' : 'b-miss',
        t: `${a.ftMade || 0}/${a.ftAttempts || 0} LF`,
      };
    }

    const made = a.shotResult === 'made';

    return {
      b: a.shotType,
      c: made ? 'b-made' : 'b-miss',
      t: made
        ? `${a.shotType === '3PTS' ? 3 : 2} pts marqués`
        : `${a.shotType === '3PTS' ? 3 : 2} pts raté`,
    };
  }

  if (a.actionType === 'perte-adverse') {
    return { b: 'BP ADV', c: 'b-stl', t: 'Balle perdue adverse' };
  }

  if (a.actionType === 'interception' && a.context === 'defense') {
    return { b: 'INT', c: 'b-stl', t: 'Interception / récupération' };
  }

  if (a.actionType === 'passe') return { b: 'AST', c: 'b-ast', t: 'Passe décisive' };
  if (a.actionType === 'rebond-def') return { b: 'DEF REB', c: 'b-def', t: 'Rebond défensif' };
  if (a.actionType === 'interception') return { b: 'STL', c: 'b-stl', t: 'Interception' };
  if (a.actionType === 'contre') return { b: 'BLK', c: 'b-def', t: 'Contre' };
  if (a.actionType === 'perte') return { b: 'TO', c: 'b-to', t: 'Perte de balle' };

  if (a.actionType === 'touche') {
    return {
      b: 'IN',
      c: 'b-neutral',
      t: `Remise en jeu${a.inbound ? ' (' + a.inbound.toUpperCase() + ')' : ''}`,
    };
  }

  if (a.actionType === 'faute-provoquee') {
    return {
      b: 'FP',
      c: 'b-foul',
      t: `Faute provoquée${
        a.foulOutcome === 'touche'
          ? ' · touche'
          : a.shotType === 'LF'
            ? ` · ${a.ftMade}/${a.ftAttempts} LF`
            : ''
      }`,
    };
  }

  if (a.actionType === 'faute-commise') {
    let t = 'Faute commise';

    if (a.foulOutcome === 'touche') t += ' · touche';
    else if (a.specialCase === '2pts+1lf') t += ` · 2 +1 (LF ${a.ftMade ? '✓' : '✗'})`;
    else if (a.specialCase === '3pts+1lf') t += ` · 3 +1 (LF ${a.ftMade ? '✓' : '✗'})`;
    else if (a.shotType === 'LF') t += ` · ${a.ftMade || 0}/${a.ftAttempts || 0} LF adv.`;

    return { b: 'FC', c: 'b-foul', t };
  }

  return { b: '•', c: 'b-neutral', t: a.actionType };
}

function computeBox(actions: StatA[], roster: Player[]) {
  const blank = (p: Player) => ({
    p,
    p2m: 0,
    p2a: 0,
    p3m: 0,
    p3a: 0,
    ftm: 0,
    fta: 0,
    offReb: 0,
    defReb: 0,
    ast: 0,
    stl: 0,
    blk: 0,
    to: 0,
    pf: 0,
    fd: 0, // fautes provoquées
  });

  const map: Record<string, ReturnType<typeof blank>> = {};

  roster.forEach((p) => {
    map[p.id] = blank(p);
  });

  const ens = (id: string | null) => {
    if (id && !map[id]) {
      const p =
        roster.find((x) => x.id === id) || {
          id,
          num: 0,
          name: id,
          pos: "",
        };

      map[id] = blank(p as Player);
    }

    return id ? map[id] : null;
  };

  actions.forEach((a) => {
    const L = ens(a.playerId);

    // Faute commise au rebond : +1 faute personnelle au joueur choisi.
    if (a.foulOutcome === "rebound-foul-committed" && a.reboundFoulPlayerId) {
      const foulPlayer = ens(a.reboundFoulPlayerId);
      if (foulPlayer) foulPlayer.pf++;
    }

    // Faute provoquée au rebond.
    if (a.foulOutcome === "rebound-foul-drawn" && a.reboundFoulPlayerId) {
      const drawnBy = ens(a.reboundFoulPlayerId);
      if (drawnBy) {
        drawnBy.fd++;
        if (isDefensiveShotFoulDrawn(a)) {
          drawnBy.fta += a.ftAttempts || 0;
          drawnBy.ftm += a.ftMade || 0;
        }
      }
    }

    if (a.actionType === "tir" && L && a.context !== "defense") {
      if (a.shotType === "2PTS") {
        L.p2a++;
        if (a.shotResult === "made") L.p2m++;
      } else if (a.shotType === "3PTS") {
        L.p3a++;
        if (a.shotResult === "made") L.p3m++;
      } else if (a.shotType === "LF") {
        L.fta += a.ftAttempts;
        L.ftm += a.ftMade;
      }

      if (
        a.shotType !== "LF" &&
        a.shotResult === "made" &&
        a.specialCase !== "aucun"
      ) {
        L.fta += a.ftAttempts;
        L.ftm += a.ftMade;
      }
    } else if ((a.actionType === "interception" || a.actionType === "perte-adverse") && L) {
      // BP adverse attribuée à un joueur = interception joueur.
      // Sans playerId, la statistique reste uniquement sur la ligne ÉQUIPE.
      L.stl++;
    } else if (a.actionType === "contre" && L) {
      L.blk++;
    } else if (a.actionType === "perte" && L) {
      L.to++;
    } else if (a.actionType === "rebond-off" && L) {
      L.offReb++;
    } else if (a.actionType === "rebond-def" && L) {
      L.defReb++;
    } else if (a.actionType === "passe-decisive" && L) {
      L.ast++;
    } else if (a.actionType === "faute-technique" && a.foulOutcome === "technical-against" && a.specialCase === "technical-player" && L) {
      L.pf++;
    } else if (a.actionType === "faute-commise" && L) {
      L.pf++;
      // Faute commise alors que nous sommes en attaque = faute offensive :
      // elle compte aussi comme perte de balle pour le joueur.
      if (a.context === "attaque") L.to++;
    } else if (a.actionType === "faute-provoquee" && L) {
      L.fd++;
      // Faute provoquée classique : uniquement les LF.
      // And-one : le panier marqué compte aussi dans les tirs du joueur.
      if (a.specialCase === "2pts+1lf") {
        L.p2a++;
        L.p2m++;
        L.fta += 1;
        L.ftm += a.ftMade || 0;
      } else if (a.specialCase === "3pts+1lf") {
        L.p3a++;
        L.p3m++;
        L.fta += 1;
        L.ftm += a.ftMade || 0;
      } else {
        L.fta += a.ftAttempts;
        L.ftm += a.ftMade;
      }
    }

    if (a.assist && a.assistPlayerId) {
      const x = ens(a.assistPlayerId);
      if (x) x.ast++;
    }

    if (a.reboundPlayerId) {
      const x = ens(a.reboundPlayerId);

      if (x) {
        if (a.reboundType === "off") {
          x.offReb++;
        }

        if (a.reboundType === "def") {
          x.defReb++;
        }
      }
    }
  });

  return Object.values(map)
    .filter(
      (l) =>
        l.p2a +
          l.p3a +
          l.fta +
          l.offReb +
          l.defReb +
          l.ast +
          l.stl +
          l.blk +
          l.to +
          l.pf +
          l.fd >
        0
    )
    .sort((a, b) => a.p.num - b.p.num);
}
function computeAnalytics(actions: StatA[], roster: Player[]) {
  // Une possession peut contenir plusieurs attaques (RO / touche conservée).
  // On compte donc les possessions par ancre de début et non par nombre d'actions.
  const offKeys = new Set<string>();
  const defKeys = new Set<string>();
  const defSeq: boolean[] = [];
  actions.forEach((a) => {
    if (isReviewTag(a)) return;
    const key = `${a.context}:${a.possessionStart ?? a.id}`;
    if (a.context === 'attaque') offKeys.add(key);
    else if (a.context === 'defense') defKeys.add(key);
  });
  const offPoss = offKeys.size;
  const defPoss = defKeys.size;
  Array.from(defKeys).forEach((key) => {
    const list = actions.filter((a) => !isReviewTag(a) && `${a.context}:${a.possessionStart ?? a.id}` === key);
    defSeq.push(list.reduce((sum, a) => sum + themPtsOf(a), 0) === 0);
  });
  let maxStreak = 0, cur = 0; defSeq.forEach((stop) => { if (stop) { cur++; maxStreak = Math.max(maxStreak, cur); } else cur = 0; });
  const highlightKeys=Array.from(new Set(actions.map(a=>a.tempsFort).filter(Boolean)));
  const tfUsed=highlightKeys.map(id=>TEMPS.find(t=>t.id===id)??{id,label:highlightLabel(id),icon:'⚡'});
  const tfMatrix: Record<string, Record<string, number>> = {};
  actions.forEach((a) => { if (a.playerId && a.tempsFort) { tfMatrix[a.playerId] = tfMatrix[a.playerId] || {}; tfMatrix[a.playerId][a.tempsFort] = (tfMatrix[a.playerId][a.tempsFort] || 0) + ptsOf(a); } });
  const lu: Record<string, any> = {};
  actions.forEach((a) => { const sig = (a.lineup || []).slice().sort().join(','); if (!sig) return; lu[sig] = lu[sig] || { ids: a.lineup.slice(), us: 0, them: 0, n: 0 }; lu[sig].n++; lu[sig].us += ptsOf(a); lu[sig].them += themPtsOf(a); });
  return { offPoss, defPoss, maxStreak, curStreak: cur, tfUsed, tfMatrix, lineups: Object.values(lu) };
}

/* ============================ Avatar ============================ */
function Av({ p, cls }: { p?: Player; cls?: string }) {
  if (!p) return <span className={`av none ${cls || ''}`}>∅</span>;
  if (p.photo) return <img className={`av ${cls || ''}`} src={p.photo} alt="" />;
  const ini = (p.name || '').split(/[\s.\-]+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  return <span className={`av ${cls || ''}`}>{ini || '?'}</span>;
}

/* ============================ Composant ============================ */

/* ============================================================================
 * Accès persistant à la vidéo locale
 * ----------------------------------------------------------------------------
 * Quand le navigateur supporte File System Access API, on conserve le handle
 * du fichier dans IndexedDB. À la reprise du projet, MyBasket tente donc de
 * rouvrir EXACTEMENT le même fichier. Si le fichier a été déplacé/supprimé ou
 * si l'autorisation a expiré, on revient au bouton « Retrouver la vidéo ».
 * ========================================================================== */
type MyBasketLocalVideoHandle = {
  name?: string;
  getFile: () => Promise<File>;
  queryPermission?: (options?: { mode?: 'read' | 'readwrite' }) => Promise<string>;
  requestPermission?: (options?: { mode?: 'read' | 'readwrite' }) => Promise<string>;
};

const LOCAL_VIDEO_DB = 'mybasket-local-video-handles';
const LOCAL_VIDEO_STORE = 'handles';

function localVideoHandleKey(teamId: string, filename: string) {
  return `team:${String(teamId || 'unknown')}::${String(filename || '').trim().toLowerCase()}`;
}

function openLocalVideoHandleDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }

    const req = indexedDB.open(LOCAL_VIDEO_DB, 1);

    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(LOCAL_VIDEO_STORE)) {
        db.createObjectStore(LOCAL_VIDEO_STORE);
      }
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

async function saveLocalVideoHandle(key: string, handle: MyBasketLocalVideoHandle) {
  const db = await openLocalVideoHandleDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(LOCAL_VIDEO_STORE, 'readwrite');
      tx.objectStore(LOCAL_VIDEO_STORE).put(handle, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });

  db.close();
}

async function readLocalVideoHandle(key: string): Promise<MyBasketLocalVideoHandle | null> {
  const db = await openLocalVideoHandleDb();
  if (!db) return null;

  const value = await new Promise<MyBasketLocalVideoHandle | null>((resolve) => {
    try {
      const tx = db.transaction(LOCAL_VIDEO_STORE, 'readonly');
      const req = tx.objectStore(LOCAL_VIDEO_STORE).get(key);
      req.onsuccess = () =>
        resolve((req.result as MyBasketLocalVideoHandle | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  db.close();
  return value;
}

const safeName = (s: string) => (s || 'match').replace(/[^a-z0-9_-]+/gi, '_');

type TeamClipKind = 'all'|'pts'|'2pts'|'3pts'|'lf'|'oreb'|'dreb'|'reb'|'ast'|'stl'|'blk'|'tov'|'pf'|'fd';

const uniqActions = (items: StatA[]) => {
  const seen = new Set<string>();
  return items.filter((a) => {
    const key = String(a.id);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

function getOpponentBoxClips(actions: StatA[], kind: TeamClipKind): StatA[] {
  const defense = actions.filter((a) => a.context === 'defense');
  switch (kind) {
    case 'all': return uniqActions(defense);
    case 'pts': return uniqActions(defense.filter((a) => themPtsOf(a) > 0));
    case '2pts': return defense.filter((a) => a.actionType === 'tir' && a.shotType === '2PTS');
    case '3pts': return defense.filter((a) => a.actionType === 'tir' && a.shotType === '3PTS');
    case 'lf': return defense.filter((a) => !isDefensiveShotFoulDrawn(a) && (a.shotType === 'LF' || (a.ftAttempts || 0) > 0));
    case 'oreb': return defense.filter((a) => reboundContext(a) === 'defense' && a.reboundType === 'off');
    case 'dreb': return actions.filter((a) => reboundContext(a) === 'attaque' && a.reboundType === 'def');
    case 'reb': return uniqActions([...getOpponentBoxClips(actions, 'oreb'), ...getOpponentBoxClips(actions, 'dreb')]);
    case 'tov': return defense.filter((a) => a.actionType === 'perte-adverse');
    case 'pf': return defense.filter((a) => a.actionType === 'faute-provoquee');
    case 'fd': return uniqActions(defense.filter((a) => a.actionType === 'faute-commise' || a.foulOutcome === 'rebound-foul-committed'));
    default: return [];
  }
}

type LiveMatchPdfData = {
  actions: StatA[];
  roster: Player[];
  activeTeam?: Awaited<ReturnType<typeof readTeams>>[number];
  us: number;
  them: number;
  perQ: Record<number, { us: number; them: number }>;
  opponent: string;
  teamName: string;
  date: string;
  home: boolean;
  matchType: string;
  codingMode: string;
  minutesByPlayer: Record<string, number>;
  reportAnalysis?: string;
  reportPlayerAnalysisText?: string;
  labelHighlight?: (key: string) => string;
};

async function renderLiveMatchReport({
  actions, roster, activeTeam, us, them, perQ, opponent, teamName, date, home, matchType, codingMode,
  minutesByPlayer, reportAnalysis = '', reportPlayerAnalysisText = '', labelHighlight = highlightLabel,
}: LiveMatchPdfData) {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ orientation:'landscape', unit:'mm', format:'a4' });
  const W=297, ink:[number,number,number]=[25,35,48], muted:[number,number,number]=[105,112,122], soft:[number,number,number]=[247,248,250], green:[number,number,number]=[20,145,72], red:[number,number,number]=[190,45,55], gold:[number,number,number]=[212,162,76];
  const hexRgb=(value?:string,fallback:[number,number,number]=[107,26,44]):[number,number,number]=>{const h=String(value||'').trim().replace('#','');if(!/^[0-9a-f]{6}$/i.test(h))return fallback;return [parseInt(h.slice(0,2),16),parseInt(h.slice(2,4),16),parseInt(h.slice(4,6),16)];};
  const burg=hexRgb(activeTeam?.primaryColor,[107,26,44]);
  const navy=hexRgb(activeTeam?.secondaryColor,[21,48,72]);
  const box=computeBox(actions,roster) as any[], analytics=computeAnalytics(actions,roster);
  const pts=(l:any)=>(l.p2m||0)*2+(l.p3m||0)*3+(l.ftm||0), pct=(m:number,a:number)=>a?Math.round(m*100/a):0;
  const totals=box.reduce((a:any,l:any)=>({p2m:a.p2m+l.p2m,p2a:a.p2a+l.p2a,p3m:a.p3m+l.p3m,p3a:a.p3a+l.p3a,ftm:a.ftm+l.ftm,fta:a.fta+l.fta,reb:a.reb+(l.offReb||0)+(l.defReb||0),ast:a.ast+(l.ast||0),stl:a.stl+(l.stl||0),blk:a.blk+(l.blk||0),to:a.to+(l.to||0),pf:a.pf+(l.pf||0)}),{p2m:0,p2a:0,p3m:0,p3a:0,ftm:0,fta:0,reb:0,ast:0,stl:0,blk:0,to:0,pf:0});
  const txt=(s:any,x:number,y:number,size=6,bold=false,color=ink,align:'left'|'center'|'right'='left')=>{pdf.setTextColor(...color);pdf.setFont('helvetica',bold?'bold':'normal');pdf.setFontSize(size);pdf.text(String(s),x,y,{align});};
  const card=(x:number,y:number,w:number,h:number,fill:[number,number,number]=[255,255,255])=>{pdf.setFillColor(...fill);pdf.setDrawColor(229,232,236);pdf.roundedRect(x,y,w,h,2,2,'FD');};
  const barTitle=(s:string,x:number,y:number,w:number,color=navy)=>{pdf.setFillColor(...color);pdf.roundedRect(x,y,w,7,1.5,1.5,'F');txt(s,x+3,y+4.8,6.3,true,[255,255,255]);};
  const playerById=(id:string)=>roster.find(p=>p.id===id);
  const loadImageData=async(src:string,circle=false):Promise<string|null>=>{if(!src)return null;try{const res=await fetch(src);if(!res.ok)return null;const blob=await res.blob();const url=URL.createObjectURL(blob);const img=await new Promise<HTMLImageElement>((resolve,reject)=>{const el=new Image();el.onload=()=>resolve(el);el.onerror=reject;el.src=url;});const size=circle?240:Math.max(240,img.width);const canvas=document.createElement('canvas');if(circle){canvas.width=240;canvas.height=240;const ctx=canvas.getContext('2d');if(!ctx){URL.revokeObjectURL(url);return null;}ctx.beginPath();ctx.arc(120,120,120,0,Math.PI*2);ctx.clip();const scale=Math.max(240/img.width,240/img.height),w=img.width*scale,h=img.height*scale;ctx.drawImage(img,(240-w)/2,(240-h)/2,w,h);}else{canvas.width=img.width;canvas.height=img.height;canvas.getContext('2d')?.drawImage(img,0,0);}URL.revokeObjectURL(url);return canvas.toDataURL('image/png');}catch{return null;}};
  const photoEntries=await Promise.all(roster.map(async p=>[p.id,await loadImageData(p.photo||'',true)] as const));
  const photoMap=new Map(photoEntries);
  const courtImage=await loadImageData('/shot-chart-clean.webp');
  const teamLogo=await loadImageData(activeTeam?.logo || '');
  const avatar=(id:string,x:number,y:number,r=4)=>{const p=playerById(id),photo=photoMap.get(id);if(photo){pdf.addImage(photo,'PNG',x-r,y-r,r*2,r*2);pdf.setDrawColor(255,255,255);pdf.setLineWidth(.7);pdf.circle(x,y,r,'S');}else{pdf.setFillColor(238,232,226);pdf.circle(x,y,r,'F');txt(p?.num||'•',x,y+1.5,5,true,burg,'center');}};
  // En-tête fidèle à la maquette validée.
  pdf.setFillColor(...burg);pdf.rect(0,0,116,20,'F');pdf.setFillColor(...navy);pdf.rect(116,0,181,20,'F');
  if(teamLogo) pdf.addImage(teamLogo,'PNG',7,3,14,14);
  const clubLabel=String(activeTeam?.clubName||activeTeam?.name||teamName||'MON ÉQUIPE').trim();
  const categoryLabel=String(activeTeam?.category||'').trim();
  const reportTeamLabel=categoryLabel&&clubLabel.toLowerCase().indexOf(categoryLabel.toLowerCase())<0?`${clubLabel} ${categoryLabel}`:clubLabel;
  // Nom du club + catégorie : centré et très visible dans la partie équipe.
  txt(reportTeamLabel,58,11.5,12.5,true,[255,255,255],'center');
  // Adversaire : même traitement visuel que notre équipe, centré dans sa moitié du bandeau.
  txt(opponent||'ADVERSAIRE',245,11.5,12.5,true,[255,255,255],'center');
  txt(String(us),130,13,18,true,[255,255,255],'center');txt('-',148.5,13,12,true,[255,255,255],'center');txt(String(them),167,13,18,true,[255,255,255],'center');
  txt(`${date} · ${home?'Domicile':'Extérieur'} · ${matchType==='league'?'Championnat':matchType==='cup'?'Coupe':'Amical'}`,148.5,18,5.5,false,[235,238,242],'center');
  const qs=Object.keys(perQ).map(Number).sort((a,b)=>a-b).slice(0,4);qs.forEach((k,i)=>{const x=4+i*73.25,v=perQ[k],d=v.us-v.them;card(x,23,69,10);txt(periodLabel(k),x+7,29,5.5,true,ink);txt(`${v.us} - ${v.them}`,x+34.5,29,8,true,ink,'center');txt(`${d>=0?'+':''}${d}`,x+63,29,6,true,d>=0?green:red,'right');});
  const metrics:any[]=[['2 PTS',`${pct(totals.p2m,totals.p2a)}%`,`${totals.p2m}/${totals.p2a}`],['3 PTS',`${pct(totals.p3m,totals.p3a)}%`,`${totals.p3m}/${totals.p3a}`],['LF',`${pct(totals.ftm,totals.fta)}%`,`${totals.ftm}/${totals.fta}`],['REBONDS',totals.reb,''],['REB. OFF',box.reduce((s:any,l:any)=>s+(l.offReb||0),0),''],['PASSES DÉCISIVES',totals.ast,''],['PERTES DE BALLE',totals.to,''],['POSSESSIONS',analytics.offPoss,'']];
  card(4,36,289,17);metrics.forEach((m,i)=>{const x=4+i*36.125;if(i){pdf.setDrawColor(225,228,232);pdf.line(x,39,x,50);}txt(m[0],x+18.05,42.2,5.8,true,navy,'center');txt(m[1],x+18.05,47.6,10.8,true,ink,'center');if(m[2])txt(m[2],x+18.05,51,5.3,true,muted,'center');});
  const reportHighlightCounts=new Map<string,number>();
  actions.forEach(action=>{if(action.tempsFort)reportHighlightCounts.set(action.tempsFort,(reportHighlightCounts.get(action.tempsFort)||0)+1);});
  const reportTopHighlight=[...reportHighlightCounts].sort((a,b)=>b[1]-a[1])[0];
  if(reportTopHighlight)txt(`TEMPS FORT LE PLUS JOUÉ : ${labelHighlight(reportTopHighlight[0])} · ${reportTopHighlight[1]} actions`,6,55.6,4.5,true,burg);
  // Lineups + tops.
  const lus=(analytics.lineups as any[]).map((l:any)=>({...l,diff:(l.us||0)-(l.them||0)})), mostUsed=[...lus].sort((a,b)=>(b.n||0)-(a.n||0))[0], mostProfitable=[...lus].sort((a,b)=>b.diff-a.diff)[0];
  const lineupCard=(l:any,x:number,label:string,accent:[number,number,number])=>{card(x,57,108,35);barTitle(label,x,57,45,accent);if(!l){txt('Aucune donnée',x+4,76,6,false,muted);return;}(l.ids||[]).slice(0,5).forEach((id:string,i:number)=>avatar(id,x+12+i*14,72,5));txt(`${l.diff>=0?'+':''}${l.diff}`,x+101,72,13,true,l.diff>=0?green:red,'right');txt('+/-',x+101,77,4.5,true,muted,'right');const ns=(l.ids||[]).slice(0,5).map((id:string)=>playerById(id)?.name||'Joueur');ns.forEach((n:string,i:number)=>txt(n.split(' ').slice(-1)[0].slice(0,9),x+12+i*14,83,3.7,true,muted,'center'));txt(`${l.us||0} pts marqués`,x+76,88,4.3,true,green);txt(`${l.them||0} pts encaissés`,x+104,88,4.3,true,red,'right');};
  lineupCard(mostUsed,4,'LINEUP LE PLUS UTILISÉ',navy);lineupCard(mostProfitable,115,'LINEUP LE PLUS RENTABLE',navy);
  card(226,57,67,35);barTitle('TOP PERFORMANCES',226,57,35,burg);box.slice().sort((a:any,b:any)=>pts(b)-pts(a)).slice(0,3).forEach((l:any,i:number)=>{const x=237+i*20;avatar(l.p.id,x,71,5);txt(String(l.p.name).split(' ').slice(-1)[0].slice(0,8),x,80,3.7,true,ink,'center');txt(`${pts(l)} PTS`,x,85,5.2,true,burg,'center');txt(`${(l.offReb||0)+(l.defReb||0)} REB`,x,89,3.8,true,muted,'center');});
  const reportEval=(l:any)=>{const missed2=Math.max(0,(l.p2a||0)-(l.p2m||0)),missed3=Math.max(0,(l.p3a||0)-(l.p3m||0)),missedFt=Math.max(0,(l.fta||0)-(l.ftm||0)),reb=(l.offReb||0)+(l.defReb||0);return pts(l)+reb+(l.ast||0)+(l.stl||0)+(l.blk||0)-missed2-missed3-missedFt-(l.to||0)-(l.pf||0);};
  const reportPlusMinus=(playerId:string)=>actions.reduce((sum,a)=>Array.isArray(a.lineup)&&a.lineup.includes(playerId)?sum+ptsOf(a)-themPtsOf(a):sum,0);
  // Boxscore complet : largeur resserrée pour afficher toutes les statistiques jusqu'à ÉVAL et +/-.
  card(4,96,188,72);barTitle('BOXSCORE COMPLET',4,96,188,navy);
  const cols:any[]=[['#',6],['JOUEUR',10],['MIN',43],['PTS',53],['2P M/T',60],['%',70],['3P M/T',77],['%',87],['LF M/T',94],['%',104],['RO',111],['RD',117],['RT',123],['PD',129],['INT',135],['CTR',142],['BP',149],['FD',156],['F',163],['ÉVAL',172],['+/-',184]];
  cols.forEach(([h,x])=>txt(h,x,107,h==='%'?4.8:4.05,true,h==='%'?burg:muted));
  const boxRows=box.slice().sort((a:any,b:any)=>pts(b)-pts(a));
  const rowH=Math.min(4.7,49/Math.max(1,boxRows.length));let yy=112;
  boxRows.forEach((l:any,i:number)=>{if(i%2){pdf.setFillColor(249,250,251);pdf.rect(5,yy-3.7,186,rowH,'F');}const pm=reportPlusMinus(l.p.id);const vals=[l.p.num,String(l.p.name).slice(0,18),fmt(minutesByPlayer[l.p.id]||0),pts(l),`${l.p2m}/${l.p2a}`,`${pct(l.p2m,l.p2a)}%`,`${l.p3m}/${l.p3a}`,`${pct(l.p3m,l.p3a)}%`,`${l.ftm}/${l.fta}`,`${pct(l.ftm,l.fta)}%`,l.offReb||0,l.defReb||0,(l.offReb||0)+(l.defReb||0),l.ast||0,l.stl||0,l.blk||0,l.to||0,l.fd||0,l.pf||0,reportEval(l),pm>0?`+${pm}`:pm];vals.forEach((v,j)=>txt(v,cols[j][1],yy,j===1?5.7:(j===5||j===7||j===9?4.65:4.25),j===1||j===3||j===5||j===7||j===9||j===19||j===20,j===20?(pm>=0?green:red):(j===5||j===7||j===9?burg:ink)));yy+=rowH;});
  pdf.setFillColor(...navy);pdf.rect(5,162.5,186,5.5,'F');txt('TOTAL',10,166.4,5.2,true,[255,255,255]);txt(us,53,166.4,4.8,true,[255,255,255]);txt(`${totals.p2m}/${totals.p2a}`,60,166.4,3.9,true,[255,255,255]);txt(`${pct(totals.p2m,totals.p2a)}%`,70,166.4,4.5,true,gold);txt(`${totals.p3m}/${totals.p3a}`,77,166.4,3.9,true,[255,255,255]);txt(`${pct(totals.p3m,totals.p3a)}%`,87,166.4,4.5,true,gold);txt(`${totals.ftm}/${totals.fta}`,94,166.4,3.9,true,[255,255,255]);txt(`${pct(totals.ftm,totals.fta)}%`,104,166.4,4.5,true,gold);txt(box.reduce((s:any,l:any)=>s+(l.offReb||0),0),111,166.4,4.4,true,[255,255,255]);txt(box.reduce((s:any,l:any)=>s+(l.defReb||0),0),117,166.4,4.4,true,[255,255,255]);txt(totals.reb,123,166.4,4.4,true,[255,255,255]);txt(totals.ast,129,166.4,4.4,true,[255,255,255]);txt(totals.stl,135,166.4,4.4,true,[255,255,255]);txt(totals.blk,142,166.4,4.4,true,[255,255,255]);txt(totals.to,149,166.4,4.4,true,[255,255,255]);txt(box.reduce((s:any,l:any)=>s+(l.fd||0),0),156,166.4,4.4,true,[255,255,255]);txt(totals.pf,163,166.4,4.4,true,[255,255,255]);txt(box.reduce((s:any,l:any)=>s+reportEval(l),0),172,166.4,4.4,true,[255,255,255]);
  // Shot chart : répartition globale en tête du bloc, puis détail directement dans chaque zone.
  card(195,96,98,72);barTitle('SHOT CHART · TIRS PAR ZONE',195,96,98,navy);
  const shotSummary=[
    ['2 PTS',totals.p2m,totals.p2a],
    ['3 PTS',totals.p3m,totals.p3a],
    ['LF',totals.ftm,totals.fta],
  ] as const;
  shotSummary.forEach(([label,made,attempts],i)=>{const x=200+i*29.5;pdf.setFillColor(247,248,250);pdf.roundedRect(x,104.2,26.5,9.1,1.5,1.5,'F');txt(label,x+13.25,107.2,4.4,true,navy,'center');txt(`${attempts} TIRS`,x+13.25,110.4,6.1,true,ink,'center');txt(`${made}/${attempts} · ${pct(made,attempts)}%`,x+13.25,112.5,3.7,true,burg,'center');});
  if(courtImage) pdf.addImage(courtImage,'PNG',201,114.7,86,44.8);
  else {pdf.setFillColor(247,242,232);pdf.rect(201,114.7,86,44.8,'F');}
  const paintZoneIds=new Set(['z1','z2']); // ShotChart.tsx : z1 = Cercle, z2 = Raquette
  const paintPoints=actions.filter(a=>a.context==='attaque'&&a.actionType==='tir'&&a.shotType==='2PTS'&&paintZoneIds.has(a.zone||'')&&a.shotResult==='made').length*2;
  const zoneStats=new Map<string,{m:number,a:number}>();
  actions.filter(a=>a.context==='attaque'&&a.actionType==='tir'&&a.shotType!=='LF'&&a.zone).forEach(a=>{const v=zoneStats.get(a.zone)||{m:0,a:0};v.a++;if(a.shotResult==='made')v.m++;zoneStats.set(a.zone,v);});
  SHOT_ZONES.forEach(z=>{const v=zoneStats.get(z.id);if(!v?.a)return;const x=201+(z.cx/100)*86,y=114.7+(z.cy/100)*44.8,zonePct=pct(v.m,v.a);pdf.setFillColor(255,255,255);pdf.setDrawColor(...navy);pdf.circle(x,y,5.6,'FD');txt(`${v.m}/${v.a}`,x,y-.45,5.5,true,navy,'center');txt(`${zonePct}%`,x,y+3.0,4.5,true,burg,'center');});
  // Pas de bandeau sur le terrain : la shot chart reste entièrement lisible.
  txt(`PTS RAQUETTE  ${paintPoints}`,244,166,5.8,true,burg,'center');
  // Bas du rapport : lineup le plus rentable + analyses équipe / adverse.
  const rankedProfitable=[...lus].sort((a,b)=>b.diff-a.diff);
  const bestProfitable=rankedProfitable[0];
  const profitableLineup=(l:any,x:number,w:number)=>{card(x,172,w,34);barTitle('LINEUP LE PLUS RENTABLE',x,172,w,navy);if(!l){txt('Aucune donnée',x+3,187,5,false,muted);return;}const ids=(l.ids||[]).slice(0,5);ids.forEach((id:string,j:number)=>avatar(id,x+7+j*7.1,187,3.3));txt(`${l.diff>=0?'+':''}${l.diff}`,x+w-3,188.5,11,true,l.diff>=0?green:red,'right');txt('+/-',x+w-3,193,4.2,true,muted,'right');txt(`${l.us||0} pts pour · ${l.them||0} pts contre`,x+3,201,4.6,true,ink);};
  profitableLineup(bestProfitable,4,48);
  const analysisBlock=(x:number,w:number,label:string,value:string)=>{card(x,172,w,34);barTitle(label,x,172,w,navy);if(value){const maxW=w-7,maxH=24;let fs=5.4,lines=pdf.splitTextToSize(value,maxW);while(fs>3.2&&lines.length*(fs*.43)>maxH){fs-=.2;pdf.setFontSize(fs);lines=pdf.splitTextToSize(value,maxW);}const step=Math.min(4.3,maxH/Math.max(1,lines.length));lines.forEach((line:string,i:number)=>txt(line,x+3,182.5+i*step,fs,false,ink));}else txt('Aucune analyse renseignée',x+3,186,5,false,muted);};
  analysisBlock(55,58,'ANALYSE JOUEUR',reportPlayerAnalysisText);
  analysisBlock(116,72,'ANALYSE ÉQUIPE',reportAnalysis);
  const oppPaintPoints=actions.filter(a=>a.context==='defense'&&a.actionType==='tir'&&a.shotType==='2PTS'&&paintZoneIds.has(a.zone||'')&&a.shotResult==='made').length*2;
  const oppOffReb=actions.filter(a=>a.context==='defense'&&(a.reboundType==='off'||a.actionType==='rebond-off')).length;
  card(191,172,72,34);barTitle('ANALYSE ÉQUIPE ADVERSE',191,172,72,burg);
  txt('PTS DANS LA RAQUETTE',195,186,5.2,true,muted);txt(oppPaintPoints,258,186,10.5,true,burg,'right');
  txt('REBONDS OFFENSIFS',195,197,5.2,true,muted);txt(oppOffReb,258,197,10.5,true,burg,'right');
  card(266,172,27,34);barTitle('MODE',266,172,27,navy);txt(codingMode==='live-individual'?'Indiv.':codingMode==='live'?'Coll.':codingMode==='match-review'?'Perso':'Post',269,185,4.2,true,burg);txt(`${actions.length} act.`,269,193,4.1,true,ink);txt(`${analytics.offPoss} poss.`,269,201,4,false,muted);
  pdf.save(`rapport_${safeName(teamName)}_vs_${safeName(opponent||'Adversaire')}_${date}.pdf`);
}

type LiveBoxLine = Omit<NonNullable<ReturnType<typeof computeBox>[number]>, 'p'>;

function boxLinePoints(line: LiveBoxLine) {
  return 2 * line.p2m + 3 * line.p3m + line.ftm;
}

function boxLineEvaluation(line: LiveBoxLine) {
  return boxLinePoints(line) + line.offReb + line.defReb + line.ast + line.stl + line.blk
    - Math.max(0, line.p2a - line.p2m) - Math.max(0, line.p3a - line.p3m)
    - Math.max(0, line.fta - line.ftm) - line.to - line.pf;
}

function boxPlusMinus(actions: StatA[], playerId: string) {
  return actions.reduce((sum, action) =>
    action.lineup?.includes(playerId) ? sum + ptsOf(action) - themPtsOf(action) : sum, 0);
}

async function renderLiveBoxscore(data: LiveMatchPdfData) {
  const { exportMatchBoxscorePdf } = await import('@/lib/analytics/export-match-boxscore-pdf');
  const box = computeBox(data.actions, data.roster);
  const fields = ['p2m', 'p2a', 'p3m', 'p3a', 'ftm', 'fta', 'offReb', 'defReb', 'ast', 'stl', 'blk', 'to', 'fd', 'pf'] as const;
  const total = Object.fromEntries(fields.map(key => [key, box.reduce((sum, line) => sum + (line[key] || 0), 0)])) as LiveBoxLine;
  const values = (line: LiveBoxLine) => [
    boxLinePoints(line), `${line.p2m}/${line.p2a}`, `${line.p3m}/${line.p3a}`, `${line.ftm}/${line.fta}`,
    line.offReb, line.defReb, line.offReb + line.defReb, line.ast, line.stl, line.blk, line.to, line.fd, line.pf,
  ];
  const rows = box.map(line => {
    const pm = boxPlusMinus(data.actions, line.p.id);
    return { cells: [`#${line.p.num} ${line.p.name}`, fmt(data.minutesByPlayer[line.p.id] || 0),
      ...values(line), boxLineEvaluation(line), pm > 0 ? `+${pm}` : pm] };
  });
  const teamOnlyStl = data.actions.filter(a => a.context === 'defense' && a.actionType === 'perte-adverse' && !a.playerId).length;
  total.stl += teamOnlyStl;
  const clips = (kind: TeamClipKind) => getOpponentBoxClips(data.actions, kind);
  const twos = clips('2pts');
  const threes = clips('3pts');
  const ft = clips('lf');
  const ftMade = ft.reduce((sum, a) => sum + (a.ftMade || (a.shotType === 'LF' && a.shotResult === 'made' ? 1 : 0)), 0);
  const ftAttempts = ft.reduce((sum, a) => sum + (a.ftAttempts || (a.shotType === 'LF' ? 1 : 0)), 0);
  const offReb = clips('oreb').length;
  const defReb = clips('dreb').length;
  const opponentPts = clips('pts').reduce((sum, action) => sum + themPtsOf(action), 0);

  await exportMatchBoxscorePdf({
    team: data.teamName, opponent: data.opponent, date: data.date, us: data.us, them: data.them,
    rows: [
      ...rows,
      { summary: 'team', cells: ['ÉQUIPE', '—', ...values(total), box.reduce((sum, line) => sum + boxLineEvaluation(line), teamOnlyStl), '—'] },
      { summary: 'opponent', cells: [
        'ÉQUIPE ADVERSE', '—', opponentPts,
        `${twos.filter(a => a.shotResult === 'made').length}/${twos.length}`,
        `${threes.filter(a => a.shotResult === 'made').length}/${threes.length}`, `${ftMade}/${ftAttempts}`,
        offReb, defReb, offReb + defReb, '—', '—', '—', clips('tov').length, clips('fd').length, clips('pf').length, '—', '—',
      ] },
    ],
  });
}

export async function downloadSavedLiveMatchPdf({
  matchId, teamId, us, them, kind, players,
}: {
  matchId: string; teamId: string; us: number; them: number; kind: 'boxscore' | 'report';
  players: { id: string; name: string; num?: number | string | null; seconds?: number | null }[];
}) {
  const loaded = await loadProject(matchId);
  if (!loaded.ok) throw new Error('Impossible de charger le projet du match.');
  const state = loaded.state as Partial<LiveMatchPdfData> & {
    teamId?: string;
    matchRoster?: Player[];
    matchPlayerIds?: string[];
    starters?: string[];
    onCourt?: string[];
    matchJerseyNumbers?: Record<string, number>;
  };
  if (String(state.teamId) !== teamId) throw new Error('Ce match est rattaché à une autre équipe.');
  const actions = (state.actions ?? []) as StatA[];
  if (!actions.length) return false;

  const [teams, teamTags] = await Promise.all([
    readTeams(), kind === 'report' ? fetchTeamTags(teamId) : [],
  ]);
  const activeTeam = teams.find(team => team.id === teamId);
  const currentPlayers = new Map(activeTeam?.players.map(player => [player.id, player]));
  const savedRoster = Array.isArray(state.matchRoster) ? state.matchRoster.map(normalizePlayer) : [];
  const savedPlayers = new Map(savedRoster.map(player => [player.id, player]));
  for (const player of players) {
    if (!savedPlayers.has(player.id)) savedPlayers.set(player.id, currentPlayers.get(player.id) ?? normalizePlayer(player));
  }
  const ids = new Set([
    ...(state.matchPlayerIds ?? []), ...(state.starters ?? []), ...(state.onCourt ?? []),
    ...savedPlayers.keys(), ...Object.keys(state.minutesByPlayer ?? {}),
    ...actions.flatMap(action => [action.playerId, action.assistPlayerId, action.reboundPlayerId, action.reboundFoulPlayerId, ...(action.lineup ?? [])]),
  ]);
  const roster = [...ids].flatMap(id => {
    const player = id && (savedPlayers.get(id) ?? currentPlayers.get(id));
    return player ? [{ ...player, num: Number(state.matchJerseyNumbers?.[player.id] ?? player.num) }] : [];
  }).sort((a, b) => a.num - b.num);

  const data: LiveMatchPdfData = {
    actions, roster, activeTeam, us, them,
    perQ: state.perQ ?? {}, opponent: state.opponent ?? '', teamName: state.teamName || activeTeam?.name || 'Équipe',
    date: state.date ?? '', home: state.home !== false, matchType: state.matchType ?? 'league',
    codingMode: state.codingMode ?? 'live',
    minutesByPlayer: { ...Object.fromEntries(players.map(player => [player.id, player.seconds ?? 0])), ...state.minutesByPlayer },
    labelHighlight: makeTagResolver(teamTags).label,
  };
  if (kind === 'report') await renderLiveMatchReport(data);
  else await renderLiveBoxscore(data);
  return true;
}

export default function PriseStatsProPage() {
  const [teams, setTeams] = useState<{ id: string; name: string; clubName?: string; category?: string; players: Player[]; teamType?: string; isScoutTeam?: boolean; primaryColor?: string; secondaryColor?: string; logo?: string }[]>([]);
  const [analysisScope, setAnalysisScope] = useState<'coached' | 'scout'>('coached');
  const quickCreateScoutTeam = async () => {
    const name = window.prompt("Nom de l'équipe scoutée (ex : AS Monaco)")?.trim();
    if (!name) return;
    const category = window.prompt("Catégorie / niveau (optionnel)", "Senior")?.trim() || "SCOUT";
    try {
      const base = emptyTeam();
      const created = await saveTeam({ ...base, id: '', name, cat: category, categorieLabel: category, teamType: 'scout', isScoutTeam: true, scout: true, players: [] } as any);
      const loaded = await readTeams();
      setTeams(loaded);
      setAnalysisScope('scout');
      selectSetupTeam(created.id);
      setStarters([]);
      flash("Équipe scoutée créée. Ajoute maintenant son effectif dans Mes équipes.");
    } catch (error) {
      console.error('Création équipe scoutée LiveStats :', error);
      flash("Création de l'équipe scoutée impossible");
    }
  };
  const [screen, setScreen] = useState<'setup' | 'live' | 'box'>('setup');
  // Deux usages volontairement séparés :
  // - live : codage ultra rapide pendant le match ;
  // - post : codage vidéo détaillé historique (inchangé).
  const [codingMode, setCodingMode] = useState<CodingMode>('post');
  const [mutualizedLive, setMutualizedLive] = useState(false);
  const [joinLiveCode, setJoinLiveCode] = useState('');
  const [sharedRole, setSharedRole] = useState<'individual'|'collective'>(codingMode === 'live-individual' ? 'individual' : 'collective');
  const [sharedLive, setSharedLive] = useState<SharedLiveState | null>(null);
  const [showPickQuick, setShowPickQuick] = useState(false);
  const sharedFollowerRef = useRef(false);
  sharedFollowerRef.current = sharedMatchFollower(sharedLive, codingMode);
  const sharedFollower = sharedFollowerRef.current;
  const sharedClientIdRef = useRef(`web_${typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : uid()}`);
  const sharedLiveRef = useRef<SharedLiveState | null>(null);
  useEffect(() => { sharedLiveRef.current = sharedLive; }, [sharedLive]);
  useEffect(() => sharedLive ? subscribeSharedLive(sharedLive.id, setSharedLive) : undefined, [sharedLive?.id]);
  useEffect(() => {
    if (!sharedLive?.id) return;
    const flush = () => { void flushSharedMarkers(sharedLive.id); };
    flush(); window.addEventListener('online', flush);
    const timer = window.setInterval(flush, 5000);
    return () => { window.removeEventListener('online', flush); window.clearInterval(timer); };
  }, [sharedLive?.id]);
  const [importedLiveSource, setImportedLiveSource] = useState<Record<string, any> | null>(null);
  const [teamId, setTeamId] = useState('');
  const [activeTeamId, setActiveTeamId] = useState('');
  const [opponent, setOpponent] = useState('');
  /* ══════════════ AJOUT §12 · Effectif adverse temporaire ══════════════
     Optionnel. Permet de nommer les joueurs adverses (numéro + nom) pour
     leur attribuer les tirs concédés en défense, sans créer d'équipe en base.
     Persisté dans project_state (aucune table supplémentaire). */
  const [oppRoster, setOppRoster] = useState<{ id: string; num: string; name: string }[]>([]);
  const [oppNumInput, setOppNumInput] = useState('');
  const [oppNameInput, setOppNameInput] = useState('');
  const addOppPlayer = () => {
    const num = oppNumInput.trim();
    if (!num) return;
    if (oppRoster.some((p) => p.num === num)) { flash('Numéro déjà présent'); return; }
    setOppRoster((r) => [...r, { id: 'opp_' + num, num, name: oppNameInput.trim() || ('Adv. #' + num) }]);
    setOppNumInput(''); setOppNameInput('');
  };
  const removeOppPlayer = (id: string) => setOppRoster((r) => r.filter((p) => p.id !== id));
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [matchType, setMatchType] = useState<'friendly' | 'league' | 'cup'>('friendly');
  const [home, setHome] = useState(true);

  // Effectif officiel du match : de 5 à 12 joueurs choisis parmi l'effectif de l'équipe.
  // Seuls ces joueurs sont ensuite proposés dans tout le codage et les statistiques.
  const [matchPlayerIds, setMatchPlayerIds] = useState<string[]>([]);
  const [starters, setStarters] = useState<string[]>([]);

  // Numéro de maillot propre au match du jour. Ne modifie jamais la fiche joueur Supabase.
  // playerId -> numéro porté pour CE match (utile aujourd'hui pour le codage, demain pour l'IA vidéo).
  const [matchJerseyNumbers, setMatchJerseyNumbers] = useState<Record<string, number>>({});

  const selectSetupTeam = (nextTeamId: string) => {
    if (nextTeamId === teamId) return;
    setTeamId(nextTeamId);
    setMatchPlayerIds([]);
    setStarters([]);
    setMatchJerseyNumbers({});
  };

  const [roster, setRoster] = useState<Player[]>([]);
  const [teamName, setTeamName] = useState('');
  const [onCourt, setOnCourt] = useState<string[]>([]);
  const [stage, setStage] = useState('context');
  // Navigation du wizard : mémorise le dernier bloc réellement visité.
  // La flèche ← remonte donc le chemin parcouru, au lieu de recalculer un ordre théorique.
  const [stageHistory, setStageHistory] = useState<string[]>([]);
  const previousStageRef = useRef('context');
  const backNavigationRef = useRef(false);

  useEffect(() => {
    const previous = previousStageRef.current;
    if (stage === previous) return;

    if (backNavigationRef.current) {
      backNavigationRef.current = false;
    } else {
      setStageHistory((current) => [...current.slice(-39), previous]);
    }

    previousStageRef.current = stage;
  }, [stage]);

  const [draft, setDraft] = useState<Draft>(emptyDraft());

  // Correction depuis l'historique : on garde l'action d'origine pour pouvoir
  // la remplacer sans créer de doublon et sans perdre son clip / horloge.
  const editingActionRef = useRef<StatA | null>(null);
  const [historyCorrectionAction, setHistoryCorrectionAction] = useState<StatA | null>(null);

  const [actions, setActions] = useState<StatA[]>([]);
  const [q, setQ] = useState(1);
  const [secs, setSecs] = useState(600);

  // Temps de jeu automatique : stocke le nombre de secondes jouées par joueur.
  // Dès que le chrono tourne, les joueurs présents dans `onCourt` prennent +1 seconde.
  const [minutesByPlayer, setMinutesByPlayer] = useState<Record<string, number>>({});

  const [running, setRunning] = useState(false);
  // Le listener clavier est installé une seule fois par configuration vidéo et peut
  // sinon conserver une ancienne valeur de `running`. Cette ref donne toujours
  // l'état réel du chrono à ESPACE / B sans réinstaller le listener à chaque tick.
  const runningRef = useRef(false);
  useEffect(() => { runningRef.current = running; }, [running]);
  const [perQ, setPerQ] = useState<Record<number, { us: number; them: number }>>({ 1: { us: 0, them: 0 } });
  const [subSel, setSubSel] = useState<string | null>(null);

  // LF technique en interruption : on mémorise le codage courant, on saisit le LF,
  // puis on revient exactement au bloc où l'on était sans changer la possession.
  const technicalFtReturnRef = useRef<{ stage: string; draft: Draft; history: string[]; wasRunning: boolean } | null>(null);
  const [showTechnicalFtChoice, setShowTechnicalFtChoice] = useState(false);

  /* V6→final · boutons de codification configurables (Management).
     Chargés depuis livestat_coding_buttons pour l'équipe active ; si vide ou
     erreur → null → resolveCodingButtons retombe sur les constantes. Un
     changement dans Management se répercute ici (label/emoji/couleur/ordre). */
  const [baseCodingDb, setCodingDb] = useState<CodingButtonCfg[] | null>(null);
  const [codingDbNonce, setCodingDbNonce] = useState(0);
  const [showCodingSettings, setShowCodingSettings] = useState(false);
  const [showMatchReviewBuilder, setShowMatchReviewBuilder] = useState(false);
  const [matchReviewLayout, setMatchReviewLayout] = useState<MatchReviewLayout>({ columns: 2, compact: false, showPlayerPanel: true, showVideo: true, showHistory: true });
  const [codingSettingsTab, setCodingSettingsTab] = useState<'workflow' | 'buttons'>('workflow');
  const [workflowPrefs, setWorkflowPrefs] = useState<LiveWorkflowPrefs>({ ...DEFAULT_WORKFLOW_PREFS });
  const [isOffline, setIsOffline] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncOnlineState = () => setIsOffline(!window.navigator.onLine);
    syncOnlineState();
    window.addEventListener('online', syncOnlineState);
    window.addEventListener('offline', syncOnlineState);
    return () => {
      window.removeEventListener('online', syncOnlineState);
      window.removeEventListener('offline', syncOnlineState);
    };
  }, []);
  const [codingProfileOwner,setCodingProfileOwner]=useState('');
  useEffect(() => {
    const client = createClient();
    let alive = true;
    const { data: { subscription } } = client.auth.onAuthStateChange((event: string, session: {user: {id: string}} | null) => {
      if (alive && event !== 'INITIAL_SESSION') setCodingProfileOwner(session?.user.id ?? '');
    });
    void client.auth.getUser().then(({ data }: {data: {user: {id: string} | null}}) => { if (alive) setCodingProfileOwner(data.user?.id ?? ''); });
    return () => { alive = false; subscription.unsubscribe(); };
  }, []);
  const [codingProfiles, setCodingProfiles] = useState<LiveCodingProfile[]>([]);
  const [selectedCodingProfileId, setSelectedCodingProfileId] = useState('');
  const [profileConfig,setProfileConfig] = useState<LiveCodingProfile | null>(null);
  const [defaultCodingWindow,setDefaultCodingWindow] = useState(false);
  const codingDb: CodingButtonCfg[] | null = profileConfig?.buttons ? profileConfig.buttons.filter(r=>r.category!=='temps').map(r=>({...r,emoji:r.emoji||undefined})) : defaultCodingWindow ? null : baseCodingDb;
  const [profileButtonKeys, setProfileButtonKeys] = useState<LiveCodingProfile['activeButtonKeys'] | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [showReportExport, setShowReportExport] = useState(false);
  const [reportComment, setReportComment] = useState('');
  const [reportPlayerAnalysis, setReportPlayerAnalysis] = useState('');


  const loadCodingProfiles = (tId:string) => {
    if(typeof window==='undefined')return [] as LiveCodingProfile[];
    return readCodingProfiles(window.localStorage,codingProfileOwner,tId);
  };
  const persistCodingProfiles = (tId:string,list:LiveCodingProfile[]) => {
    writeCodingProfiles(window.localStorage,codingProfileOwner,tId,list);
    setCodingProfiles(list);
  };
  const applyCodingProfile = (profile: LiveCodingProfile) => {
    setSelectedCodingProfileId(profile.id);
    const normalized=normalizeCodingProfileHighlights(profile);
    setProfileConfig({...normalized,teamId:activeTeamId||teamId});
    setDefaultCodingWindow(false);
    setWorkflowPrefs({ ...profile.workflow });
    setProfileButtonKeys(normalized.activeButtonKeys || null);
  };
  const resetCodingWindow = () => { setSelectedCodingProfileId('');setProfileConfig(null);setProfileButtonKeys(null);setDefaultCodingWindow(true);setWorkflowPrefs({...DEFAULT_WORKFLOW_PREFS}); };
  const selectCodingWindow = (id:string) => { if(!id){resetCodingWindow();return;}const p=codingProfiles.find(p=>p.id===id);if(p)applyCodingProfile(p); };
  const saveCodingProfile = (profile: LiveCodingProfile, removedIds: string[] = []) => {
    const tId = activeTeamId || teamId;
    const list = loadCodingProfiles(tId).filter(p=>!removedIds.includes(p.id));
    const next = list.some((p) => p.id === profile.id)
      ? list.map((p) => p.id === profile.id ? profile : p)
      : [...list, profile];
    persistCodingProfiles(tId, next);
    applyCodingProfile(profile);
  };
  const deleteCodingProfile = (profileId: string) => {
    const tId = activeTeamId || teamId;
    const next = loadCodingProfiles(tId).filter((p) => p.id !== profileId);
    persistCodingProfiles(tId, next);
    if (selectedCodingProfileId === profileId) {
      resetCodingWindow();
    }
  };
  useEffect(() => {
    const tId = activeTeamId || teamId;
    if (!tId) { setCodingProfiles([]); return; }
    try {setCodingProfiles(loadCodingProfiles(tId));}catch{setCodingProfiles([]);setToast('Lecture des fenêtres impossible. Les données locales ont été conservées.');}
    if(profileConfig?.teamId!==tId){setProfileConfig(null);setProfileButtonKeys(null);setSelectedCodingProfileId('');setDefaultCodingWindow(false);}
  }, [activeTeamId, teamId, codingProfileOwner]);

  /* -------- V5 · choix vidéo à la création du match (structure + UI) --------
     Aucun upload serveur / ffmpeg ici : on ne prépare que la donnée et l'UI. */
  const [videoMode, setVideoMode] = useState<'later' | 'file' | 'drive' | 'youtube'>('later');
  const [videoFile, setVideoFile] = useState<File | null>(null);
  // Handle durable du fichier choisi : il sera enregistré sous le matchId
  // dès que le projet Supabase est créé.
  const pendingLocalFileHandleRef = useRef<FileSystemFileHandle | null>(null);
  const [pendingDriveFile, setPendingDriveFile] = useState<GoogleDrivePickedVideo | null>(null);
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [videoStatus, setVideoStatus] = useState('pending');   // pending | ready | linked
  const [videoProvider, setVideoProvider] = useState('none');  // none | local | google_drive | youtube
  const [videoUrl, setVideoUrl] = useState('');                // objectURL local ou lien YouTube
  const [videoFilename, setVideoFilename] = useState('');
  // Le bloc vidéo est optionnel en Live individuel/collectif. Le masquer ne supprime pas la vidéo.
  const [showVideoPanel, setShowVideoPanel] = useState(false);

  /* -------- Synchro vidéo ajoutée APRÈS le codage (offset/dérive au niveau match) --------
     On ne modifie JAMAIS les temps bruts des actions : cette synchro convertit,
     à la lecture, un temps de codage (source) en position réelle dans la vidéo. */
  const [videoSync, setVideoSyncState] = useState<VideoSyncState>(NATIVE_SYNC);
  const videoSyncRef = useRef<VideoSyncState>(NATIVE_SYNC);
  const setVideoSync = (s: VideoSyncState) => { videoSyncRef.current = s; setVideoSyncState(s); };
  const [showVideoSync, setShowVideoSync] = useState(false);
  const openVideoSyncAfterStartRef = useRef(false);

  const requestInitialVideoSync = () => {
    const alreadyValidated =
      videoSyncRef.current.validated ??
      videoSyncRef.current.mode !== 'native';

    if (alreadyValidated) return;

    if (screen === 'live') {
      window.setTimeout(() => setShowVideoSync(true), 80);
    } else {
      openVideoSyncAfterStartRef.current = true;
    }
  };

  // Accès synchrone dans commit() (le state est async) + base de temps vidéo.
  const videoProviderRef = useRef('none');
  const matchStartAtRef = useRef<number | null>(null);
  // Sans vidéo uniquement : ESPACE lance une horloge murale continue qui ne s'arrête plus.
  // B reste réservé au chrono officiel 4x10 et ne tourne que pendant le jeu effectif.
  const [noVideoMatchClockStarted, setNoVideoMatchClockStarted] = useState(false);
  const [noVideoElapsedDisplay, setNoVideoElapsedDisplay] = useState(0);
  const VIDEO_PRE_ROLL = 6;   // s avant l'action (préparation du clip)
  const VIDEO_POST_ROLL = 4;  // s après l'action

  // Rattache une vidéo locale sans jamais modifier les actions ou les clips.
  const attachLocalVideoFile = (file: File, restored = false) => {
    setVideoFile(file);
    setPendingDriveFile(null);
    setVideoFilename(file.name);
    try { setVideoUrl(URL.createObjectURL(file)); } catch { setVideoUrl(''); }
    setVideoProvider('local');
    videoProviderRef.current = 'local';
    setVideoStatus('ready');
    setShowVideoPanel(true);
    restoredVideoRef.current = { provider: 'local', filename: file.name };

    // À la reprise, la synchro du projet existe déjà.
    if (!restored) requestInitialVideoSync();
  };

  // Fallback classique : utile pour les navigateurs ne permettant pas
  // de conserver un FileSystemFileHandle.
  const onPickVideoFile = (file: File | null) => {
    if (!file) return;
    attachLocalVideoFile(file, false);
  };

  // Sélection intelligente : si le navigateur le permet, on mémorise le handle
  // du fichier afin de rouvrir automatiquement EXACTEMENT ce fichier plus tard.
  const pickLocalVideoSmart = async () => {
    const picker = (window as any).showOpenFilePicker as
      | ((options?: any) => Promise<MyBasketLocalVideoHandle[]>)
      | undefined;

    if (picker) {
      try {
        const [handle] = await picker({
          multiple: false,
          types: [
            {
              description: 'Vidéo du match',
              accept: { 'video/*': ['.mp4', '.mov', '.m4v', '.webm'] },
            },
          ],
        });

        if (!handle) return;

        const file = await handle.getFile();
        const tId = String(selTeam?.id || activeTeamId || teamId || 'setup');

        pendingLocalFileHandleRef.current = handle as FileSystemFileHandle;
        // Ancien registre conservé en compatibilité.
        await saveLocalVideoHandle(localVideoHandleKey(tId, file.name), handle);
        attachLocalVideoFile(file, false);
        const currentMatchId = String(liveMatchIdRef.current || '');
        if (currentMatchId && !currentMatchId.startsWith('local_')) {
          await registerLocalVideoForMatch(currentMatchId, tId, file, handle as FileSystemFileHandle);
          flash('Nouveau fichier vidéo lié au projet ✓');
        }
        return;
      } catch (error: any) {
        if (error?.name === 'AbortError') return;
      }
    }

    // Safari / navigateur sans showOpenFilePicker : le navigateur impose
    // une nouvelle sélection manuelle après un rechargement de page.
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'video/*';
    input.onchange = () => {
      pendingLocalFileHandleRef.current = null;
      const file = input.files?.[0] ?? null;
      onPickVideoFile(file);
      const currentMatchId = String(liveMatchIdRef.current || '');
      const tId = String(selTeam?.id || activeTeamId || teamId || 'setup');
      if (file && currentMatchId && !currentMatchId.startsWith('local_')) {
        void registerLocalVideoForMatch(currentMatchId, tId, file, null).then(() => {
          flash('Nouveau fichier vidéo lié au projet ✓');
        });
      }
    };
    input.click();
  };

  const tryRestoreLocalVideo = async (
    tId: string,
    filename: string,
    askPermission = false,
  ) => {
    if (!filename) return false;

    const handle = await readLocalVideoHandle(localVideoHandleKey(tId, filename));
    if (!handle) return false;

    try {
      let permission = handle.queryPermission
        ? await handle.queryPermission({ mode: 'read' })
        : 'granted';

      if (
        permission !== 'granted' &&
        askPermission &&
        handle.requestPermission
      ) {
        permission = await handle.requestPermission({ mode: 'read' });
      }

      if (permission !== 'granted') return false;

      const file = await handle.getFile();

      // Si le fichier a été supprimé/déplacé, getFile() échoue et on tombera
      // naturellement sur « Retrouver la vidéo ».
      attachLocalVideoFile(file, true);
      return true;
    } catch {
      return false;
    }
  };

  const reconnectLocalVideo = async () => {
    const tId = String(selTeam?.id || activeTeamId || teamId || 'setup');
    const currentMatchId = String(liveMatchIdRef.current || '');

    // On tente d'abord de retrouver le fichier déjà associé au projet.
    // S'il n'existe plus / n'est plus accessible, on NE reste jamais bloqué :
    // on ouvre immédiatement le choix d'un nouveau fichier vidéo.
    if (currentMatchId && !currentMatchId.startsWith('local_')) {
      try {
        const relinked = await relinkMatchVideo(currentMatchId, tId, null);
        if (relinked?.file) {
          attachLocalVideoFile(relinked.file, true);
          flash('Vidéo locale reconnectée au projet ✓');
          return;
        }
      } catch (error: any) {
        if (error?.name === 'AbortError') return;
        console.error('Reconnexion vidéo locale:', error);
      }

      flash('Vidéo introuvable · choisis à nouveau le fichier vidéo.');
    }

    // Nouveau choix manuel : le fichier choisi remplace simplement la source
    // vidéo du projet, sans modifier les actions, clips ou statistiques.
    await pickLocalVideoSmart();
  };


  const registerLocalVideoForMatch = async (
    matchId: string,
    tId: string,
    file: File,
    handle: FileSystemFileHandle | null = pendingLocalFileHandleRef.current,
  ) => {
    try {
      await attachMatchVideoFile(matchId, tId, file, handle);
    } catch (error) {
      // Non bloquant pour le codage : la vidéo reste utilisable dans LiveStat.
      console.warn('Enregistrement vidéo locale du projet :', error);
    }
  };

  const onPickGoogleDriveVideo = (file: GoogleDrivePickedVideo) => {
    const selectedTeamId = String(
      selTeam?.id || activeTeamId || teamId || '',
    ).trim();

    if (!isSupabaseUuid(selectedTeamId)) {
      flash("Choisis d'abord une équipe valide.");
      return;
    }

    setPendingDriveFile(file);
    setVideoFile(null);
    setYoutubeUrl('');
    setVideoFilename(file.name);
    setVideoUrl(googleDriveFileStreamUrl(selectedTeamId, file.id));
    setVideoProvider('google_drive');
    videoProviderRef.current = 'google_drive';
    setVideoStatus('linked');
    setShowVideoPanel(true);
    requestInitialVideoSync();
  };

  // Saisie d'un lien YouTube.
  const onSetYoutube = (url: string) => {
    setPendingDriveFile(null);
    setYoutubeUrl(url);
    const ok = /youtu\.?be/i.test(url) && url.trim().length > 0;
    setVideoUrl(url.trim());
    setVideoProvider(ok ? 'youtube' : 'none');
    setVideoStatus(ok ? 'linked' : 'pending');
    if (ok) setShowVideoPanel(true);
  };

  // Bascule entre les modes vidéo sans toucher aux actions déjà codées.
  const chooseVideoMode = (mode: 'later' | 'file' | 'drive' | 'youtube') => {
    setVideoMode(mode);

    if (mode === 'later') {
      setVideoFile(null);
      setPendingDriveFile(null);
      setVideoFilename('');
      setYoutubeUrl('');
      setVideoUrl('');
      setVideoProvider('none');
      videoProviderRef.current = 'none';
      setVideoStatus('pending');
      return;
    }

    if (mode === 'file') {
      setPendingDriveFile(null);
      setYoutubeUrl('');
      setVideoProvider(videoFile ? 'local' : 'none');
      videoProviderRef.current = videoFile ? 'local' : 'none';
      setVideoStatus(videoFile ? 'ready' : 'pending');
      return;
    }

    if (mode === 'drive') {
      setVideoFile(null);
      setYoutubeUrl('');
      if (pendingDriveFile) {
        const selectedTeamId = String(
          selTeam?.id || activeTeamId || teamId || '',
        ).trim();
        if (isSupabaseUuid(selectedTeamId)) {
          setVideoUrl(
            googleDriveFileStreamUrl(
              selectedTeamId,
              pendingDriveFile.id,
            ),
          );
          setVideoProvider('google_drive');
          videoProviderRef.current = 'google_drive';
          setVideoStatus('linked');
        }
      } else {
        setVideoUrl('');
        setVideoProvider('none');
        videoProviderRef.current = 'none';
        setVideoStatus('pending');
      }
      return;
    }

    setVideoFile(null);
    setPendingDriveFile(null);
    setVideoFilename('');
    const ok =
      /youtu\.?be/i.test(youtubeUrl) &&
      youtubeUrl.trim().length > 0;
    setVideoProvider(ok ? 'youtube' : 'none');
    videoProviderRef.current = ok ? 'youtube' : 'none';
    setVideoStatus(ok ? 'linked' : 'pending');
  };

  // Prépare video_time / clip_start / clip_end au moment d'un commit.
  //
  // IMPORTANT · ce sont des temps SOURCE du codage (pas encore des temps média).
  // Même SANS vidéo, chaque action reçoit une chronologie source exploitable :
  //   - vidéo présente → position réelle du lecteur ;
  //   - aucune vidéo   → temps écoulé depuis le début du codage.
  // La conversion en temps média (offset/dérive) se fait UNIQUEMENT à la lecture,
  // via resolveActionClipBounds. On n'applique donc jamais videoSyncOffset ici.
  const stampVideo = (): { videoTime: number | null; clipStart: number | null; clipEnd: number | null; syncStatus: string | null } => {
    // Horloge source commune (jamais décalée par la synchro).
    const t = getRawCodingTime();
    if (t == null) {
      // Le codage n'a pas encore démarré (pas de coup d'envoi) → aucun repère.
      return { videoTime: null, clipStart: null, clipEnd: null, syncStatus: 'pending' };
    }

    // IMPORTANT · on NE met PAS la vidéo en pause. Chaque action ne fait que
    // RELEVER la borne de fin de possession (possessionEnd = t) : le clip
    // [possessionStart, possessionEnd] reste découpé et retrouvable ensuite.
    // Repli sur le pré-roll/post-roll si aucune possession n'a été ouverte.
    const start = possessionStartRef.current;
    const requestedEnd = possessionEndOverrideRef.current;
    const end = requestedEnd != null ? requestedEnd : t;
    return {
      videoTime: t,
      clipStart: start != null ? Math.max(0, start) : Math.max(0, t - VIDEO_PRE_ROLL),
      clipEnd: start != null ? Math.max(end, start) : end + VIDEO_POST_ROLL,
      // Sans vidéo, les temps existent mais devront être synchronisés plus tard.
      syncStatus: videoProviderRef.current === 'none' ? 'awaiting-video' : 'prepared',
    };
  };

  /* -------- Persistance TEMPS RÉEL (match_actions = source unique) -------- */
  // matchId Supabase du match en cours + realTeamId résolu, gardés en state ET
  // en ref pour un accès synchrone dans commit()/suppression explicite sans attendre un render.
  const [liveMatchId, setLiveMatchId] = useState<string | null>(null);
  const liveMatchIdRef = useRef<string | null>(null);
  const liveTeamIdRef = useRef<string | null>(null);
  const ensuringRef = useRef(false); // évite les doubles créations concurrentes

  const setLiveMatch = (matchId: string | null, teamId: string | null) => {
    liveMatchIdRef.current = matchId;
    liveTeamIdRef.current = teamId;
    setLiveMatchId(matchId);
  };

  // Le poste individuel pilote l’état commun. Les autres écrans
  // reçoivent ces changements par Supabase Realtime.
  useEffect(() => {
    const shared = sharedLiveRef.current;
    if (screen !== 'live' || projectBusy || !shared || codingMode !== 'live-individual' || shared.controllerClientId !== sharedClientIdRef.current) return;
    const us = Object.values(perQ).reduce((n:any,row:any)=>n+Number(row?.us||0),0);
    const them = Object.values(perQ).reduce((n:any,row:any)=>n+Number(row?.them||0),0);
    void updateSharedLiveState(shared.id,{current_period:q,current_clock:fmt(secs),current_lineup:onCourt.slice(),score_us:us,score_them:them}).catch(()=>{});
  }, [q, secs, onCourt, perQ, sharedLive?.id, sharedLive?.controllerClientId, codingMode, screen]);

  // Le collectif suit l’état reçu, sans relancer son propre chrono.
  useEffect(() => {
    if (!sharedFollower || !sharedLive) return;
    setRunning(false);
    setQ(sharedLive.currentPeriod);
    const [minutes, seconds] = sharedLive.currentClock.split(':').map(Number);
    if (Number.isFinite(minutes) && Number.isFinite(seconds)) setSecs(minutes * 60 + seconds);
    setOnCourt(sharedLive.currentLineup.slice());
  }, [sharedFollower, sharedLive]);

  useEffect(() => {
    if (!sharedFollower || !sharedLive?.currentOffense) return;
    const context = sharedLive.currentOffense === 'us' ? 'attaque' : 'defense';
    setDraft({...emptyDraft(), context}); setStage('context');
  }, [sharedFollower, sharedLive?.currentPossessionId, sharedLive?.currentOffense]);

  // Recalcule les lignes boxscore (mapping identique à finishMatch) à partir
  // de l'état courant, pour l'upsert live de match_player_stats.
  const buildLiveLines = (arr: StatA[], court: string[]) => {
    const playedIds = new Set<string>();
    arr.forEach((action) => (action.lineup || []).forEach((id) => playedIds.add(id)));
    court.forEach((id) => playedIds.add(id));

    const box = computeBox(arr, roster);
    const byId: Record<string, any> = {};
    box.forEach((line: any) => { byId[line.p.id] = line; });

    return roster.map((player) => {
      const line = byId[player.id] || {};
      return {
        playerId: player.id,
        present: playedIds.has(player.id),
        p2m: line.p2m || 0, p2a: line.p2a || 0,
        p3m: line.p3m || 0, p3a: line.p3a || 0,
        ftm: line.ftm || 0, fta: line.fta || 0,
        offReb: line.offReb || 0, defReb: line.defReb || 0,
        ast: line.ast || 0, stl: line.stl || 0, blk: line.blk || 0,
        to: line.to || 0, pf: line.pf || 0,
      };
    });
  };

  // Écrit le boxscore + le score live à partir d'un jeu d'actions donné.
  // Non bloquant : toute erreur est avalée (le live continue en local).
  const syncLiveAggregates = (arr: StatA[], court: string[], perQuarters: typeof perQ) => {
    const matchId = liveMatchIdRef.current;
    const teamId = liveTeamIdRef.current;
    if (!matchId || !teamId || sharedFollowerRef.current) return;
    const us = Object.values(perQuarters).reduce((s, q) => s + (q?.us || 0), 0);
    const them = Object.values(perQuarters).reduce((s, q) => s + (q?.them || 0), 0);
    upsertLiveMatchAggregates({
      matchId, teamId,
      lines: buildLiveLines(arr, court),
      us, them, perQ: perQuarters,
    }).catch(() => {});
  };

  useEffect(() => {
    document.body.classList.add('prise-stats-fullscreen');

    return () => {
      document.body.classList.remove('prise-stats-fullscreen');
    };
  }, []);

  const find = (id: string | null) => roster.find((p) => p.id === id);
  const profileAllowsButton = (category: string, key: string) => {
    const allowed = (profileButtonKeys as Partial<Record<string, string[]>> | null)?.[category];
    if (category === 'system' && key === 'transition-2' && allowed?.includes('transition')
      && !codingDb?.some(row=>row.category==='system'&&row.key===key)) return true;
    return !allowed || allowed.includes(key);
  };
  const codingButtonsFor = (category: string) => {
    const resolved = resolveCodingButtons(category, codingDb)
      .filter((b) => profileAllowsButton(category, b.key) && (category !== "coverage" || isPickCoverage(b)));

    // Compatibilité : les configurations déjà enregistrées avant l'ajout de
    // "Contre" en ATTAQUE n'ont forcément aucune ligne correspondante.
    // Dans ce seul cas, on ajoute le nouveau bouton sans réactiver les autres
    // boutons que l'utilisateur aurait volontairement désactivés.
    if (
      category === 'att-action' &&
      !codingDb?.some((b) => b.category === 'att-action' && b.key === 'contre') &&
      !resolved.some((b) => b.key === 'contre')
    ) {
      const blockButton = CODING_FALLBACK['att-action']?.find((b) => b.key === 'contre');
      if (blockButton) resolved.push(blockButton);
    }

    // Même compatibilité pour le nouveau bouton TOUCHE en défense.
    if (
      category === 'def-action' &&
      !codingDb?.some((b) => b.category === 'def-action' && b.key === 'touche') &&
      !resolved.some((b) => b.key === 'touche')
    ) {
      const touchButton = CODING_FALLBACK['def-action']?.find((b) => b.key === 'touche');
      if (touchButton) resolved.push(touchButton);
    }

    return resolved;
  };
  const codingLabel = (category: string, key: string, fallback: string) => codingButtonsFor(category).find((b) => b.key === key)?.label || fallback;
  const codingButtonEnabled = (category: string, key: string) => codingButtonsFor(category).some((b) => b.key === key);
  const floor = roster.filter((p) => onCourt.includes(p.id));
  const bench = roster.filter((p) => !onCourt.includes(p.id));

  // Résolution d'affichage des temps forts (label/emoji/color) pour l'écran live.
  const tags = useLivestatTags(activeTeamId || teamId);

  // Boutons "temps fort" du wizard, dérivés de la config dynamique par équipe
  // (livestat_tags via useLivestatTags). key = id stable ; label/emoji renommables
  // depuis Management > Codification sans casser les stats. Fallback constantes
  // intégré dans useLivestatTags → jamais vide, jamais de key brute affichée.
  // Temps forts : dès qu'une équipe possède sa configuration Supabase, elle
  // pilote le wizard. Sinon on conserve exactement la liste historique actuelle.
  const tempsFortsButtons = (profileConfig?.buttons ? profileConfig.buttons.filter(r=>r.category==='temps'&&r.is_active!==false).sort((a,b)=>(a.sort_order??0)-(b.sort_order??0)).map(r=>({id:r.key,label:r.label,ic:r.emoji||'⚡',is_active:true,sort_order:r.sort_order??0})) : !defaultCodingWindow && tags.source === 'supabase'
    ? tags.active.map((t) => ({ id: t.key, label: t.label, ic: t.emoji || '⚡', is_active: t.is_active, sort_order: t.sort_order }))
    : TEMPS.map((t, i) => ({ id: t.id, label: t.label, ic: t.icon, is_active: true, sort_order: i })))
    .filter((t) => profileAllowsButton('temps', t.id));

  /* ---------------- V7 · ergonomie vidéo + workspace à onglets ---------------- */
  // Onglet de travail visible dans l'écran live (desktop + mobile).
  const [workTab, setWorkTab] = useState<'coding' | 'center' | 'analysis'>('coding');
  const liveWorkspaceRef = useRef<HTMLDivElement | null>(null);
  const [videoPanePct, setVideoPanePct] = useState(48);
  const [rightPanePx, setRightPanePx] = useState(305);
  const [videoMaximized, setVideoMaximized] = useState(false);

  // Lecteur vidéo local + saut réglable + Tab+flèches.
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const clipVideoRef = useRef<HTMLVideoElement | null>(null); // vidéo du popup "revoir séquence"
  // Position conservée pendant la consultation Boxscore / Historique.
  const inspectionVideoTimeRef = useRef<number | null>(null);
  const detachedVideoWindowRef = useRef<Window | null>(null);
  const detachedVideoChannelRef = useRef<BroadcastChannel | null>(null);
  const [videoStepSeconds, setVideoStepSeconds] = useState(5);
  const scrubAccumRef = useRef(0);
  const scrubRafRef = useRef<number | null>(null);
  const scrubResumeTimerRef = useRef<number | null>(null);
  const scrubWasPlayingRef = useRef(false);

  const handleTrackpadScrub = (e: any) => {
    if (!(videoProvider === 'local' || videoProvider === 'google_drive') || !videoUrl) return;

    // Mac trackpad : un geste horizontal vers la DROITE produit généralement
    // deltaX négatif dans WheelEvent. On inverse donc volontairement le signe
    // pour respecter le geste utilisateur demandé : droite = avance, gauche = recul.
    if (Math.abs(e.deltaX) < Math.abs(e.deltaY) * 0.65) return;
    const gestureSeconds = -e.deltaX * 0.010;
    if (!gestureSeconds) return;

    e.preventDefault();
    const v = videoRef.current;
    if (!v) return;

    if (scrubRafRef.current == null) {
      scrubWasPlayingRef.current = !v.paused;
      if (!v.paused) v.pause();
    }

    // On accumule les micro-mouvements du trackpad et on ne touche au timecode
    // qu'une fois par frame. Pas de fastSeek : il ferait des bonds entre keyframes.
    scrubAccumRef.current += gestureSeconds;

    if (scrubRafRef.current == null) {
      scrubRafRef.current = window.requestAnimationFrame(() => {
        scrubRafRef.current = null;
        const delta = Math.max(-0.85, Math.min(0.85, scrubAccumRef.current));
        scrubAccumRef.current -= delta;
        const max = Number.isFinite(v.duration) ? v.duration : Infinity;
        const target = Math.max(0, Math.min(max, v.currentTime + delta));
        try { v.currentTime = target; } catch { /* noop */ }

        // S'il reste de l'inertie accumulée, la frame suivante continue le scrub.
        if (Math.abs(scrubAccumRef.current) > 0.002) {
          scrubRafRef.current = window.requestAnimationFrame(() => {
            scrubRafRef.current = null;
            const rest = Math.max(-0.85, Math.min(0.85, scrubAccumRef.current));
            scrubAccumRef.current -= rest;
            try {
              const m = Number.isFinite(v.duration) ? v.duration : Infinity;
              v.currentTime = Math.max(0, Math.min(m, v.currentTime + rest));
            } catch { /* noop */ }
          });
        }
      });
    }

    if (scrubResumeTimerRef.current) window.clearTimeout(scrubResumeTimerRef.current);
    scrubResumeTimerRef.current = window.setTimeout(() => {
      if (scrubWasPlayingRef.current) v.play().catch(() => {});
      scrubWasPlayingRef.current = false;
    }, 160);
  };
  const [videoStepCustom, setVideoStepCustom] = useState(false);
  const tabHeldRef = useRef(false);

  const workflowKey = `mybasket-livestat-workflow:${activeTeamId || teamId || 'default'}`;
  const layoutKey = `mybasket-livestat-layout:${activeTeamId || teamId || 'default'}`;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const raw = window.localStorage.getItem(workflowKey);
      setWorkflowPrefs(raw ? { ...DEFAULT_WORKFLOW_PREFS, ...JSON.parse(raw) } : { ...DEFAULT_WORKFLOW_PREFS });
    } catch {
      setWorkflowPrefs({ ...DEFAULT_WORKFLOW_PREFS });
    }
  }, [workflowKey]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try { window.localStorage.setItem(workflowKey, JSON.stringify(workflowPrefs)); } catch { /* noop */ }
  }, [workflowKey, workflowPrefs]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const raw = window.localStorage.getItem(layoutKey);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (Number.isFinite(saved.videoPanePct)) setVideoPanePct(Math.max(25, Math.min(72, Number(saved.videoPanePct))));
      if (Number.isFinite(saved.rightPanePx)) setRightPanePx(Math.max(210, Math.min(520, Number(saved.rightPanePx))));
    } catch { /* noop */ }
  }, [layoutKey]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try { window.localStorage.setItem(layoutKey, JSON.stringify({ videoPanePct, rightPanePx })); } catch { /* noop */ }
  }, [layoutKey, videoPanePct, rightPanePx]);

  const openCodingSettings = (tab: 'workflow' | 'buttons') => {
    setCodingSettingsTab(tab);
    setShowCodingSettings(true);
  };

  const startPanelResize = (kind: 'video' | 'right', e: any) => {
    e.preventDefault();
    const host = liveWorkspaceRef.current;
    if (!host) return;
    const rect = host.getBoundingClientRect();
    const move = (ev: PointerEvent) => {
      if (kind === 'video') {
        const pct = ((ev.clientX - rect.left) / Math.max(1, rect.width)) * 100;
        setVideoPanePct(Math.max(25, Math.min(72, pct)));
      } else {
        const px = rect.right - ev.clientX;
        setRightPanePx(Math.max(210, Math.min(520, px)));
      }
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const setLayoutPreset = (preset: 'video' | 'balanced' | 'coding') => {
    setVideoMaximized(false);
    if (preset === 'video') { setShowVideoPanel(true); setVideoPanePct(64); setRightPanePx(230); return; }
    if (preset === 'balanced') { setLayoutMode('balanced'); setVideoPanePct(48); setRightPanePx(305); return; }
    setLayoutMode('coding'); setVideoPanePct(32); setRightPanePx(260);
  };

  /* ══════════════════ AJOUT · Vidéo détachée : horloge partagée ══════════════════
     Une seule source de vérité pour le timecode : le lecteur détaché quand il est
     ouvert, sinon le lecteur principal. Le moteur de codage lit toujours cette
     horloge, donc les clips restent corrects quelle que soit la fenêtre utilisée. */
  const [videoDetached, setVideoDetached] = useState(false);
  const detachedTimeRef = useRef(0);
  const detachedPlayingRef = useRef(false);
  const [playbackRate, setPlaybackRateState] = useState(1);
  // Début de possession (timecode vidéo), posé à l'ouverture de l'étape Système.
  const possessionStartRef = useRef<number | null>(null);
  const possessionEndOverrideRef = useRef<number | null>(null);
  // Nettoyage de l'arrêt automatique d'un clip en cours.
  const clipStopRef = useRef<(() => void) | null>(null);

  /* ══════════════ AJOUT · PROJET RÉOUVRABLE (brouillon Supabase) ══════════════
     L'état complet du match est sauvegardé dans match_stats.project_state.
     Tant qu'on n'a pas cliqué « Terminer », le match reste 'draft' et
     n'alimente pas les statistiques officielles de la fiche équipe. */
  /* ══════════════ AJOUT · PLAYBOOK & MAPPING DES SYSTÈMES (§8) ══════════════
     Chaque bouton "Système N" du wizard est un SLOT à id stable (systeme-1…).
     À la création du match on associe un playbook, puis chaque slot est mappé
     sur un vrai système du playbook. Le codage enregistre le slot (id stable)
     ET le système réel (id + nom), donc renommer un système ne casse rien. */
  const [playbooks, setPlaybooks] = useState<Playbook[]>([]);
  const [playbookId, setPlaybookId] = useState<string>('');
  const [playbookSystems, setPlaybookSystems] = useState<PlaybookSystem[]>([]);
  // slot ('systeme-1') → id du système du playbook
  const [systemMapping, setSystemMapping] = useState<Record<string, string>>({});

  const systemForSlot = (slot: string): PlaybookSystem | undefined => {
    const sid = systemMapping[slot];
    return sid ? playbookSystems.find((s) => s.id === sid) : undefined;
  };

  // Boutons du wizard : si l'utilisateur a configuré ses systèmes, cette liste
  // devient la source d'affichage. Sinon on conserve les slots/playbooks historiques.
  const configuredSystemRows = (codingDb ?? [])
    .filter((row) => row.category === 'system')
    .map(row=>row.key==='transition'&&row.label.trim().toLowerCase()==='transition'?{...row,label:'Transition 1'}:row)
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  // Older saved windows have one transition. Add the second slot only if
  // the old transition was active and the new slot was never configured.
  if(configuredSystemRows.some(row=>row.key==='transition'&&row.is_active!==false)
    && !configuredSystemRows.some(row=>row.key==='transition-2')){
    const transition=CODING_FALLBACK.system.find(row=>row.key==='transition-2');
    if(transition)configuredSystemRows.push(transition);
  }
  const activeConfiguredSystems = configuredSystemRows.filter((row) => row.is_active !== false);
  // Les noms du playbook ne concernent que l'attaque. En défense, on ne
  // réutilise jamais les systèmes offensifs du playbook.
  const systemeButtons = (playbookId && draft.context !== 'defense'
    ? SYSTEMES_JEU.map((s) => {
        const mapped = systemForSlot(s.id);
        return { id: s.id, label: mapped ? mapped.title : s.label, ic: s.ic };
      })
    : configuredSystemRows.length
      ? activeConfiguredSystems.map((row) => ({ id: row.key, label: row.label, ic: row.emoji || '🏀' }))
      : SYSTEMES_JEU.map((s) => ({ id: s.id, label: s.label, ic: s.ic })))
    .filter((s) => profileAllowsButton('system', s.id) && (draft.context!=='defense'||s.id!=='transition-2'));


  const allCodingRowsFor = (category: string): CodingButtonCfg[] => {
    const configured = (codingDb ?? []).filter((row) => row.category === category);
    return (configured.length ? configured : (CODING_FALLBACK[category] ?? []))
      .filter(row=>category!=='coverage'||isPickCoverage(row))
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  };
  const codingSettingsGroups: CodingButtonGroup[] = [
    { key:'system', title:'Système de jeu', icon:'🏀', stage:'systeme', allowAdd:true, rows:(configuredSystemRows.length ? configuredSystemRows : (CODING_FALLBACK.system ?? [])).map((r,i)=>({ key:r.key,label:r.label,emoji:r.emoji,is_active:r.is_active!==false,sort_order:r.sort_order??i })) },
    { key:'temps', title:'Temps fort', icon:'⚡', stage:'temps', allowAdd:true, rows:(profileConfig?.buttons ? profileConfig.buttons.filter(r=>r.category==='temps') : !defaultCodingWindow && tags.source === 'supabase' ? tags.all.map((x,i)=>({key:x.key,label:x.label,emoji:x.emoji,is_active:x.is_active!==false,sort_order:x.sort_order??i})) : TEMPS.map((x,i)=>({key:x.id,label:x.label,emoji:x.icon,is_active:true,sort_order:i}))) },
    { key:'att-action', title:'Actions attaque', icon:'🔵', stage:'action', allowAdd:true, rows:allCodingRowsFor('att-action').map((r,i)=>({key:r.key,label:r.label,emoji:r.emoji,is_active:r.is_active!==false,sort_order:r.sort_order??i})) },
    { key:'def-action', title:'Actions défense', icon:'🔴', stage:'action', allowAdd:true, rows:allCodingRowsFor('def-action').map((r,i)=>({key:r.key,label:r.label,emoji:r.emoji,is_active:r.is_active!==false,sort_order:r.sort_order??i})) },
    { key:'coverage', title:'Défense sur écran', icon:'🛡️', stage:'coverage', allowAdd:true, rows:allCodingRowsFor('coverage').map((r,i)=>({key:r.key,label:r.label,emoji:r.emoji,is_active:r.is_active!==false,sort_order:r.sort_order??i})) },
    { key:'result', title:'Résultats tirs', icon:'🎯', stage:'result', allowAdd:false, rows:allCodingRowsFor('result').map((r,i)=>({key:r.key,label:r.label,emoji:r.emoji,is_active:r.is_active!==false,sort_order:r.sort_order??i})) },
    { key:'foul', title:'Suites de faute', icon:'🟨', stage:'faute', allowAdd:false, rows:allCodingRowsFor('foul').map((r,i)=>({key:r.key,label:r.label,emoji:r.emoji,is_active:r.is_active!==false,sort_order:r.sort_order??i})) },
    { key:'rebound', title:'Rebonds / possession', icon:'🔄', stage:'rebound', allowAdd:false, rows:allCodingRowsFor('rebound').map((r,i)=>({key:r.key,label:r.label,emoji:r.emoji,is_active:r.is_active!==false,sort_order:r.sort_order??i})) },
  ].map(g=>({...g,title:profileConfig?.blockTitles?.[g.key as keyof NonNullable<LiveCodingProfile['blockTitles']>]||g.title})) as CodingButtonGroup[];

  const [projects, setProjects] = useState<LiveProjectSummary[]>([]);
  const [projectBusy, setProjectBusy] = useState(false);
  const [showProjectMenu, setShowProjectMenu] = useState(false);
  const [projectMenuTop, setProjectMenuTop] = useState(64);
  const projectMenuTrigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!showProjectMenu) return;
    const position = () => setProjectMenuTop(Math.max(8, Math.min(window.innerHeight - 140, (projectMenuTrigger.current?.getBoundingClientRect().bottom ?? 56) + 8)));
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Element && !event.target.closest('#live-project-menu,.menuDots')) setShowProjectMenu(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setShowProjectMenu(false); projectMenuTrigger.current?.focus(); }
    };
    position();
    document.querySelector<HTMLButtonElement>('#live-project-menu button')?.focus({ preventScroll: true });
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', escape);
    };
  }, [showProjectMenu]);
  const [showMatchInfo, setShowMatchInfo] = useState(false);
  const [layoutMode, setLayoutMode] = useState<'balanced' | 'coding'>('balanced');
  const [showPlayerAssociation, setShowPlayerAssociation] = useState(false);
  const [linkedCollectiveProjectId, setLinkedCollectiveProjectId] = useState('');
  const projectSaveRef = useRef<number | null>(null);
  /* Vidéo présente dans le projet enregistré mais non rattachable au
     rechargement (fichier local). Sert uniquement à ne pas écraser
     l'information en base lors de l'auto-sauvegarde. */
  const restoredVideoRef = useRef<{ provider: string; filename: string } | null>(null);
  // Dernière position de lecture persistée dans le projet. Elle permet de fermer
  // complètement LiveStat puis de reprendre exactement au même timecode.
  const lastProjectVideoTimeRef = useRef<number | null>(null);

  const buildProjectState = () => ({
    v: 1,
    teamId: activeTeamId || teamId,
    teamName,
    opponent,
    analysisScope,
    date,
    matchType,
    home,
    codingMode,
    workflowPrefs,
    selectedCodingProfileId,
    profileButtonKeys,
    codingWindow: profileConfig,
    defaultCodingWindow,
    workspaceLayout: { videoPanePct, rightPanePx, mode: layoutMode },
    linkedCollectiveProjectId: linkedCollectiveProjectId || null,
    matchPlayerIds,
    matchRoster: roster,
    starters,
    matchJerseyNumbers,
    q,
    secs,
    perQ,
    onCourt,
    minutesByPlayer,
    actions,
    stage,
    draft,
    videoMode,
    // Une vidéo locale restaurée mais non resélectionnée ne doit pas repasser
    // le projet en "aucune vidéo" de façon définitive.
    videoProvider:
      videoProvider === 'none' && restoredVideoRef.current
        ? restoredVideoRef.current.provider
        : videoProvider,
    driveFileId: pendingDriveFile?.id ?? null,
    driveFileName: pendingDriveFile?.name ?? null,
    videoUrl,
    videoFilename:
      videoFilename || (videoProvider === 'none' ? (restoredVideoRef.current?.filename ?? '') : ''),
    youtubeUrl,
    playbookId,        // AJOUT §8
    playbookName: playbooks.find((pb) => pb.id === playbookId)?.title ?? null, // Bloc C
    systemMapping,     // AJOUT §8
    oppRoster,         // AJOUT §12
    clipEdits,         // §25 · notes / rognage / dessins par action (persistés)
    montageItems,      // Bloc C · montage restauré à la reprise
    montageTitle,
    montageNote,
    // AJOUT · synchro vidéo (offset/dérive) pour rouvrir le brouillon au bon décalage
    ...syncToProjectState(videoSyncRef.current),
    // AJOUT · horloge SOURCE du codage : temps écoulé depuis le coup d'envoi.
    // Permet de reprendre un brouillon codé SANS vidéo sans remettre l'horloge à
    // zéro (les nouvelles actions gardent une chronologie cohérente).
    codingElapsed: matchStartAtRef.current == null ? 0 : (Date.now() - matchStartAtRef.current) / 1000,
    codingClockStarted: matchStartAtRef.current != null,
    lastVideoTime: hasVideoLoaded() ? getCurrentVideoTime() : lastProjectVideoTimeRef.current,
    projectFormat: 'mybasket-livestat-project',
    projectVersion: 2,
    savedAt: new Date().toISOString(),
  });

  // Les informations structurantes du projet doivent rester identiques à celles
  // choisies dans LiveStat. Les tableaux de stats lisent match_stats, pas seulement
  // le JSON du projet.
  useEffect(() => {
    const matchId = String(liveMatchIdRef.current || '');
    if (!matchId || matchId.startsWith('local_') || sharedFollowerRef.current) return;
    const timer = window.setTimeout(() => {
      if (sharedFollowerRef.current) return;
      const supabase = createClient();
      void supabase
        .from('match_stats')
        .update({
          opponent: opponent || 'Adversaire',
          match_date: date,
          home,
          match_category: matchType === 'league' ? 'championship' : matchType,
        })
        .eq('id', matchId);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [opponent, date, home, matchType]);

  const projectWriteRef = useRef<Promise<Awaited<ReturnType<typeof saveProjectState>>> | null>(null);
  const [projectSaveNotice, setProjectSaveNotice] = useState<{ message: string; failed: boolean } | null>(null);

  const persistProjectState = () => {
    const matchId = liveMatchIdRef.current;
    if (!matchId || sharedFollowerRef.current) return;
    const args = {
      matchId,
      state: buildProjectState(),
      playbookId: playbookId || null,
      systemMapping,
      videoSync: videoSyncRef.current,
    };
    const previous = projectWriteRef.current;
    const write = previous ? previous.then(() => saveProjectState(args)) : saveProjectState(args);
    projectWriteRef.current = write;
    void write.finally(() => {
      if (projectWriteRef.current === write) projectWriteRef.current = null;
    });
    return write;
  };

  const saveProjectNow = async (closeAfter = false, minutesOnly = false) => {
    if (sharedFollowerRef.current) { flash('Marqueurs conservés séparément · le projet est piloté par LiveStats individuel'); if (closeAfter) { setSharedLive(null); sharedLiveRef.current = null; setLiveMatch(null,null); setScreen('setup'); } return; }
    if (projectBusy) return;
    const matchId = liveMatchIdRef.current;
    if (!matchId || matchId.startsWith('local_')) {
      setProjectSaveNotice({ failed: true, message: 'Ce projet est local. Télécharge une copie pour conserver ta saisie.' });
      return;
    }
    setProjectSaveNotice({ failed: false, message: 'Enregistrement en cours…' });
    setProjectBusy(true);
    try {
      if (projectSaveRef.current) window.clearTimeout(projectSaveRef.current);
      pauseVideo();
      setRunning(false);
      const currentVideoTime = hasVideoLoaded() ? getCurrentVideoTime() : lastProjectVideoTimeRef.current;
      if (currentVideoTime != null) lastProjectVideoTimeRef.current = currentVideoTime;
      const result = await persistProjectState();
      if (!result?.ok) {
        const reason = result?.error === 'Le match est inaccessible en écriture.' ? result.error : 'Le serveur n’a pas confirmé la sauvegarde.';
        setProjectSaveNotice({ failed: true, message: reason + ' Tes modifications restent ouvertes.' });
        return;
      }
      const message = minutesOnly ? 'Temps de jeu enregistrés ✓' : closeAfter ? 'Projet enregistré et fermé ✓' : 'Projet enregistré ✓';
      setProjectSaveNotice(closeAfter ? null : { failed: false, message });
      flash(message);
      if (closeAfter) {
        const tid = liveTeamIdRef.current || activeTeamId || teamId;
        setLiveMatch(null, null);
        setScreen('setup');
        try { window.history.replaceState({}, '', window.location.pathname); } catch { /* noop */ }
        if (tid) refreshProjects(tid);
      }
    } finally {
      setProjectBusy(false);
    }
  };

  // Référence toujours à jour vers la dernière version de persistProjectState :
  // permet de débrancher `secs` des dépendances de l'auto-sauvegarde tout en
  // enregistrant malgré tout la valeur courante du chrono.
  const persistProjectStateRef = useRef(persistProjectState);
  useEffect(() => {
    persistProjectStateRef.current = persistProjectState;
  });

  const refreshProjects = async (tId: string) => {
    if (!isSupabaseUuid(tId)) { setProjects([]); return; }
    const list = await listProjects({ teamId: tId, status: 'draft' });
    setProjects(list);
  };

  const resumeProject = async (matchId: string, mode: 'resume' | 'analysis' | 'montage' | 'sync' | 'associate' = 'resume') => {
    setProjectSaveNotice(null);
    setProjectBusy(true);
    try {
      const res = await loadProject(matchId);
      if (!res.ok) { flash('Projet illisible : ' + res.error); return; }
      const s = res.state as Record<string, any>;
      const tId = String(s.teamId || teamId);
      const team = teams.find((t) => t.id === tId)
        || (s.teamName ? teams.find((t) => String(t.name || '').trim().toLowerCase() === String(s.teamName || '').trim().toLowerCase()) : undefined);
      if (!team) {
        flash('Équipe du projet introuvable — recharge la page Historique puis réessaie.');
        return;
      }

      setActiveTeamId(team.id);
      setTeamId(team.id);
      const restoredMatchNumbers = (s.matchJerseyNumbers && typeof s.matchJerseyNumbers === 'object')
        ? s.matchJerseyNumbers as Record<string, number>
        : {};
      setMatchJerseyNumbers(restoredMatchNumbers);

      const recordedActions: StatA[] = Array.isArray(s.actions) ? s.actions : [];
      const recordedIds = recordedActions.flatMap(action => [
        action.playerId, action.assistPlayerId, action.reboundPlayerId, action.reboundFoulPlayerId,
        ...(Array.isArray(action.lineup) ? action.lineup : []),
      ]);
      const teamPlayerIds = new Set(team.players.map(player => player.id));
      const restoredMatchPlayerIds = [...new Set([
        ...(Array.isArray(s.matchPlayerIds) ? s.matchPlayerIds : []),
        ...(Array.isArray(s.onCourt) ? s.onCourt : []),
        ...(Array.isArray(s.starters) ? s.starters : []),
        ...Object.keys(s.minutesByPlayer || {}),
        ...recordedIds,
      ].filter(Boolean).map(String))].filter(id => teamPlayerIds.has(id));
      const effectiveMatchPlayerIds = restoredMatchPlayerIds.length >= 5
        ? restoredMatchPlayerIds
        : [...new Set([...restoredMatchPlayerIds, ...team.players.map(player => player.id)])].slice(0, 12);

      const restoredStarters = Array.isArray(s.starters)
        ? s.starters
            .map(String)
            .filter((id: string) => effectiveMatchPlayerIds.includes(id))
            .slice(0, 5)
        : (Array.isArray(s.onCourt)
            ? s.onCourt
                .map(String)
                .filter((id: string) => effectiveMatchPlayerIds.includes(id))
                .slice(0, 5)
            : []);

      setMatchPlayerIds(effectiveMatchPlayerIds);
      setStarters(restoredStarters);
      setRoster(
        team.players
          .filter((player) => effectiveMatchPlayerIds.includes(player.id))
          .map((player) => ({
            ...player,
            num: Number(restoredMatchNumbers[player.id] ?? player.num),
          })),
      );
      setTeamName(String(s.teamName || team.name));
      setAnalysisScope(s.analysisScope === 'scout' || team.isScoutTeam || String(team.teamType || '').toLowerCase() === 'scout' ? 'scout' : 'coached');
      setOpponent(String(s.opponent || ''));
      setDate(String(s.date || date));
      setMatchType(matchCompetitionType(s.matchType) ?? 'friendly');
      setHome(s.home ?? true);
      setCodingMode(s.codingMode === 'match-review' ? 'match-review' : s.codingMode === 'live-individual' ? 'live-individual' : s.codingMode === 'live' ? 'live' : 'post');
      if (s.workflowPrefs && typeof s.workflowPrefs === 'object') {
        setWorkflowPrefs({ ...DEFAULT_WORKFLOW_PREFS, ...s.workflowPrefs });
      }
      setSelectedCodingProfileId(String(s.selectedCodingProfileId || ''));
      setProfileConfig(s.codingWindow && typeof s.codingWindow==='object'?{...normalizeCodingProfileHighlights(s.codingWindow),teamId:s.teamId||activeTeamId||teamId}:null);
      setDefaultCodingWindow(!!s.defaultCodingWindow);
      setProfileButtonKeys(s.codingWindow ? normalizeCodingProfileHighlights(s.codingWindow).activeButtonKeys : s.profileButtonKeys && typeof s.profileButtonKeys === 'object' ? s.profileButtonKeys : null);
      if (s.workspaceLayout && typeof s.workspaceLayout === 'object') {
        if (Number.isFinite(Number(s.workspaceLayout.videoPanePct))) setVideoPanePct(Math.max(25, Math.min(72, Number(s.workspaceLayout.videoPanePct))));
        if (Number.isFinite(Number(s.workspaceLayout.rightPanePx))) setRightPanePx(Math.max(210, Math.min(520, Number(s.workspaceLayout.rightPanePx))));
        if (s.workspaceLayout.mode === 'coding' || s.workspaceLayout.mode === 'balanced') setLayoutMode(s.workspaceLayout.mode);
      }
      setLinkedCollectiveProjectId(String(s.linkedCollectiveProjectId || ''));
      setQ(Number(s.q || 1));
      setSecs(Number(s.secs ?? 600));
      setPerQ(s.perQ || { 1: { us: 0, them: 0 } });
      setOnCourt(Array.isArray(s.onCourt) ? s.onCourt : []);
      setMinutesByPlayer(s.minutesByPlayer || {});
      setActions(Array.isArray(s.actions) ? s.actions : []);
      setStage(String(s.stage || 'context'));
      setDraft(s.draft || emptyDraft());
      setRunning(false);

      // AJOUT §8 · restauration du playbook et du mapping des systèmes
      setPlaybookId(res.playbookId || String(s.playbookId || ''));
      const mapping = (Object.keys(res.systemMapping || {}).length
        ? res.systemMapping
        : (s.systemMapping || {})) as Record<string, string>;
      setSystemMapping(mapping);
      setOppRoster(Array.isArray(s.oppRoster) ? s.oppRoster : []); // AJOUT §12
      setClipEdits((s.clipEdits && typeof s.clipEdits === 'object') ? s.clipEdits : {}); // §25 · annotations

      // Restauration vidéo. Local : le blob doit être resélectionné après
      // rechargement. Google Drive : le fileId durable permet de recréer
      // immédiatement une URL de lecture sécurisée.
      const provider = String(s.videoProvider || 'none');
      setVideoMode(String(s.videoMode || 'later') as any);
      setVideoFilename(String(s.videoFilename || ''));
      setYoutubeUrl(String(s.youtubeUrl || ''));

      setVideoSync(normalizeSync(res.videoSync ?? s));
      lastProjectVideoTimeRef.current = s.lastVideoTime == null ? null : Number(s.lastVideoTime);

      if (provider === 'google_drive' && s.driveFileId) {
        const driveFile = {
          id: String(s.driveFileId),
          name: String(s.driveFileName || s.videoFilename || 'Vidéo Google Drive'),
        };
        setPendingDriveFile(driveFile);
        setVideoProvider('google_drive');
        videoProviderRef.current = 'google_drive';
        setVideoUrl(googleDriveFileStreamUrl(team.id, driveFile.id));
      } else if (provider === 'youtube' && s.youtubeUrl) {
        setPendingDriveFile(null);
        setVideoProvider('youtube');
        setVideoUrl(String(s.videoUrl || s.youtubeUrl));
        videoProviderRef.current = 'youtube';
      } else {
        setPendingDriveFile(null);
        setVideoProvider('none');
        setVideoUrl('');
        videoProviderRef.current = 'none';
        if (provider === 'local') {
          const restoredFilename = String(s.videoFilename || '');

          restoredVideoRef.current = {
            provider: 'local',
            filename: restoredFilename,
          };

          // La vidéo locale fait partie de l'ouverture du projet : on attend sa
          // résolution AVANT d'afficher l'espace de travail. Si ce navigateur a
          // encore accès au fichier, le lecteur arrive donc déjà alimenté.
          try {
            const restored = await restoreMatchVideoForClip(matchId, team.id);

            if (restored.video) {
              attachLocalVideoFile(restored.video.file, true);
              flash('Projet restauré · vidéo locale retrouvée automatiquement ✓');
            } else {
              // Compatibilité stricte avec les très anciens projets.
              const foundLegacy = await tryRestoreLocalVideo(team.id, restoredFilename, false);
              if (foundLegacy) {
                flash('Projet restauré · vidéo locale retrouvée automatiquement ✓');
              } else {
                flash('Projet restauré · fichier vidéo à reconnecter sur cet ordinateur.');
              }
            }
          } catch {
            flash('Projet restauré · fichier vidéo à reconnecter sur cet ordinateur.');
          }
        }
      }

      // Bloc C · restauration du montage.
      if (Array.isArray(s.montageItems)) setMontageItems(s.montageItems);
      if (s.montageTitle) setMontageTitle(String(s.montageTitle));
      if (s.montageNote != null) setMontageNote(String(s.montageNote));

      setLiveMatch(matchId, team.id);
      try {
        const station = JSON.parse(window.sessionStorage.getItem(`mybasket:shared-post:${matchId}`) || 'null');
        if (station?.joinCode && !sharedLiveRef.current) {
          const session = await joinSharedLiveSession(station.joinCode);
          if (session.matchId === matchId) {
            if (station.clientId) sharedClientIdRef.current = station.clientId;
            setSharedLive(session); sharedLiveRef.current = session; setMutualizedLive(true);
            setSharedRole(station.role === 'individual' ? 'individual' : 'collective');
            setCodingMode(station.role === 'individual' ? 'live-individual' : 'live');
          }
        }
      } catch { /* La reprise du projet reste disponible en cas d'erreur réseau. */ }
      // AJOUT · on NE remet PAS l'horloge source à zéro : on la recale sur le
      // temps de codage déjà écoulé (codingElapsed), pour poursuivre un brouillon
      // codé sans vidéo avec une chronologie source continue.
      if (s.codingClockStarted || Number(s.codingElapsed ?? 0) > 0) {
        matchStartAtRef.current = Date.now() - Number(s.codingElapsed ?? 0) * 1000;
        setNoVideoMatchClockStarted(provider === 'none');
      } else {
        matchStartAtRef.current = provider === 'none' ? null : Date.now();
        setNoVideoMatchClockStarted(false);
      }
      possessionStartRef.current = null;

      // Mode d'ouverture demandé depuis l'Historique.
      if (mode === 'analysis') { setScreen('box'); flash('Projet ouvert en analyse'); }
      else if (mode === 'montage') { setScreen('box'); setShowMontagePanel(true); flash('Montage ouvert'); }
      else if (mode === 'sync') { setScreen('live'); setTimeout(() => setShowVideoSync(true), 120); flash('Projet ouvert — ajoute ou recale la vidéo'); }
      else if (mode === 'associate') { setScreen('live'); setTimeout(() => setShowPlayerAssociation(true), 140); flash('Projet ouvert — associe les joueurs aux actions'); }
      else { setScreen('live'); flash('Projet rouvert — reprends le codage'); }
    } finally {
      setProjectBusy(false);
    }
  };

  // Bloc C · ouverture depuis Management → Historique via ?project=<id>&mode=<...>.
  // Attend que les équipes soient chargées, puis déclenche une seule fois.
  const urlProjectHandled = useRef(false);
  useEffect(() => {
    if (urlProjectHandled.current) return;
    if (typeof window === 'undefined') return;
    if (!teams.length) return;
    const params = new URLSearchParams(window.location.search);
    const pid = params.get('project');
    if (!pid) return;
    const mode = (params.get('mode') || 'resume') as 'resume' | 'analysis' | 'montage' | 'sync' | 'associate';
    const tab = params.get('tab'); // 'history' | 'players' | null
    if (tab === 'players') setInitialBoxTab('box');
    else if (tab === 'history') setInitialBoxTab('team');
    urlProjectHandled.current = true;
    resumeProject(pid, mode);
    // Nettoie l'URL des paramètres d'ouverture MAIS conserve ?project=<id> :
    // sans lui, un F5 ou un redeploy Vercel repartait sur l'écran de création
    // au lieu de rouvrir le match en cours.
    try {
      const kept = new URLSearchParams();
      kept.set('project', pid);
      window.history.replaceState({}, '', `${window.location.pathname}?${kept.toString()}`);
    } catch { /* noop */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teams]);

  const joinMutualizedLive = async () => {
    if (!joinLiveCode.trim()) return;
    setProjectBusy(true);
    try {
      const session = await joinSharedLiveSession(joinLiveCode);
      if (sharedRole === 'individual') {
        await updateSharedLiveState(session.id, {controller_client_id: sharedClientIdRef.current});
        session.controllerClientId = sharedClientIdRef.current;
      }
      setSharedLive(session); sharedLiveRef.current = session; setMutualizedLive(true);
      setCodingMode(sharedRole === 'individual' ? 'live-individual' : 'live');
      await resumeProject(session.matchId, 'resume');
      setCodingMode(sharedRole === 'individual' ? 'live-individual' : 'live');
      try { window.sessionStorage.setItem(`mybasket:shared-post:${session.matchId}`, JSON.stringify({joinCode:session.joinCode, role:sharedRole, clientId:sharedClientIdRef.current})); } catch {}
      flash(`Session ${session.joinCode} rejointe · poste ${sharedRole === 'individual' ? 'individuel' : 'collectif'}`);
    } catch (e:any) {
      console.error('Rejoindre Live mutualisé:', e); flash('Code de session introuvable ou accès non autorisé');
    } finally { setProjectBusy(false); }
  };

  const removeProject = async (matchId: string) => {
    if (sharedFollowerRef.current) { flash('Projet piloté par LiveStats individuel'); return; }
    if (!window.confirm('Supprimer définitivement ce brouillon ?')) return;
    setProjectBusy(true);
    const res = await deleteProject(matchId);
    setProjectBusy(false);
    if (res.ok) { flash('Brouillon supprimé'); refreshProjects(activeTeamId || teamId); }
    else flash('Suppression impossible');
  };

  const postVideo = (msg: Record<string, unknown>) => {
    try { detachedVideoChannelRef.current?.postMessage(msg); } catch { /* noop */ }
  };
  const hasVideoLoaded = () => videoProvider !== 'none' && !!videoUrl;
  const getCurrentVideoTime = (): number => {
    if (videoDetached) return detachedTimeRef.current;
    const v = clipVideoRef.current || videoRef.current;
    return v ? v.currentTime || 0 : 0;
  };

  // HORLOGE SOURCE COMMUNE du codage (temps BRUT, jamais décalé par la synchro).
  //   - vidéo présente (locale/détachée/popup) → position réelle du lecteur ;
  //   - aucune vidéo → temps réel écoulé depuis le coup d'envoi du codage.
  // Renvoie null uniquement si le codage n'a pas encore démarré.
  const getRawCodingTime = (): number | null => {
    const hasVideoPlayer =
      videoDetached ||
      Boolean(clipVideoRef.current) ||
      ((videoProviderRef.current === 'local' || videoProviderRef.current === 'google_drive') && Boolean(videoRef.current));
    if (hasVideoPlayer) {
      const mediaTime = Math.max(0, getCurrentVideoTime());
      const sync = videoSyncRef.current;
      const marker = sync.periodMarkers?.[String(q)];
      const rate = Number.isFinite(sync.rate) && sync.rate > 0 ? sync.rate : 1;
      // Une vidéo ajoutée après le live travaille sur l'échelle MEDIA. Pour
      // continuer à coder sans casser les anciens événements, on reconvertit
      // la tête de lecture vers l'échelle SOURCE LiveStat avant d'enregistrer.
      if (marker?.start != null && marker?.sourceStart != null) {
        return Math.max(0, Number(marker.sourceStart) + (mediaTime - Number(marker.start)) / rate);
      }
      if (sync.mode !== 'native') {
        return Math.max(0, (mediaTime - (Number.isFinite(sync.offset) ? sync.offset : 0)) / rate);
      }
      return mediaTime;
    }
    if (matchStartAtRef.current == null) return null;
    return Math.max(0, (Date.now() - matchStartAtRef.current) / 1000);
  };

  // Ancre SOURCE de début de quart-temps. En direct sans vidéo, elle est posée
  // au premier démarrage du chrono de la période. Plus tard le coach associe
  // cette ancre au curseur vidéo Q1/Q2/Q3/Q4 dans VideoSyncModal.
  const markPeriodSourceStart = (period: number, explicitTime?: number) => {
    const key = String(period);
    const prev = videoSyncRef.current;
    if (prev.periodMarkers?.[key]?.sourceStart != null) return;
    const raw = explicitTime ?? getRawCodingTime();
    if (raw == null || !Number.isFinite(raw)) return;
    const next: VideoSyncState = {
      ...prev,
      periodMarkers: {
        ...(prev.periodMarkers ?? {}),
        [key]: { ...(prev.periodMarkers?.[key] ?? {}), sourceStart: Math.max(0, raw) },
      },
    };
    setVideoSync(next);
  };

  const markPeriodSourceEnd = (period: number) => {
    const raw = getRawCodingTime();
    if (raw == null || !Number.isFinite(raw)) return;
    const key = String(period);
    const prev = videoSyncRef.current;
    setVideoSync({
      ...prev,
      periodMarkers: {
        ...(prev.periodMarkers ?? {}),
        [key]: { ...(prev.periodMarkers?.[key] ?? {}), sourceEnd: Math.max(0, raw) },
      },
    });
    persistProjectStateRef.current?.();
    flash(`Fin ${periodLabel(period)} repérée`);
  };

  const markClipStartBefore = (secondsBefore: number) => {
    const now = getRawCodingTime();
    if (now == null) return;
    const candidate = Math.max(0, now - secondsBefore);
    possessionStartRef.current =
      possessionStartRef.current == null
        ? candidate
        : Math.min(possessionStartRef.current, candidate);
  };

  const markClipEndNow = () => {
    const now = getRawCodingTime();
    if (now != null) possessionEndOverrideRef.current = now;
  };
  const isVideoPlaying = (): boolean => {
    if (videoDetached) return detachedPlayingRef.current;
    const v = videoRef.current;
    return !!v && !v.paused && !v.ended;
  };
  const seekVideo = (t: number) => {
    const time = Math.max(0, t);
    if (videoDetached) { detachedTimeRef.current = time; postVideo({ type: 'seek', time }); return; }
    const v = clipVideoRef.current || videoRef.current;
    if (v) { try { v.currentTime = time; } catch { /* noop */ } }
  };
  const playVideo = () => {
    if (videoDetached) { detachedPlayingRef.current = true; postVideo({ type: 'cmd-play' }); return; }
    const v = clipVideoRef.current || videoRef.current;
    v?.play().catch(() => {});
  };
  const pauseVideo = () => {
    if (videoDetached) { detachedPlayingRef.current = false; postVideo({ type: 'cmd-pause' }); return; }
    const v = clipVideoRef.current || videoRef.current;
    v?.pause();
  };
  const setPlaybackRate = (r: number) => {
    setPlaybackRateState(r);
    if (videoRef.current) videoRef.current.playbackRate = r;
    postVideo({ type: 'rate', rate: r });
  };
  // Image dans l'image (fallback explicite si le navigateur refuse).
  const togglePiP = async () => {
    const v = videoRef.current;
    if (!v || typeof document === 'undefined' || !document.pictureInPictureEnabled) {
      flash("Image dans l'image non supportée par ce navigateur.");
      return;
    }
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await v.requestPictureInPicture();
    } catch { flash("Image dans l'image refusée par le navigateur."); }
  };

  /* AJOUT · Lecture d'un clip borné : démarre à clipStart, s'arrête à clipEnd.
     Fonctionne sur le lecteur principal, le lecteur détaché et la popup clip. */
  const playActionClip = (a: StatA) => {
    // Bornes DÉJÀ synchronisées (source → position réelle dans la vidéo). On ne
    // lit jamais clipStart/clipEnd bruts sans passer par la synchronisation.
    const bounds = resolveActionClipBounds(a, videoSyncRef.current);
    playVideoBounds(bounds.start, bounds.end);
  };
  // Custom windows already capture absolute media positions.
  const playVideoBounds = (start: number | null, end: number | null) => {
    if (!hasVideoLoaded() || start == null) { flash('Clip à synchroniser'); return; }
    if (videoProvider === 'youtube') { flash('YouTube lié — repère à ' + fmt(Math.round(start))); return; }

    clipStopRef.current?.();
    clipStopRef.current = null;

    if (videoDetached) {
      detachedTimeRef.current = start;
      detachedPlayingRef.current = true;
      postVideo({ type: 'clip', start, end });
    } else {
      const v = clipVideoRef.current || videoRef.current;
      if (!v) { flash('Clip à synchroniser'); return; }
      try { v.currentTime = start; } catch { /* noop */ }
      v.play().catch(() => {});
      if (end != null) {
        const onTick = () => {
          if (v.currentTime >= end) {
            v.pause();
            v.removeEventListener('timeupdate', onTick);
            clipStopRef.current = null;
          }
        };
        v.addEventListener('timeupdate', onTick);
        clipStopRef.current = () => v.removeEventListener('timeupdate', onTick);
      }
    }
    flash('Clip ' + fmt(Math.round(start)) + (end != null ? ' → ' + fmt(Math.round(end)) : ''));
  };

  const recordReviewEvent = (event: MatchReviewEvent) => {
    if (event.clipRole === 'start') return;
    const pending = Boolean(event.clipOpenedBy && event.clipRole !== 'end');
    const bounds = event.clipStart != null && event.clipEnd != null
      ? { start: event.clipStart, end: event.clipEnd }
      : event.createClip && event.videoTime != null
        ? { start: Math.max(0, event.videoTime - event.preRoll), end: event.videoTime + event.postRoll }
        : null;
    const entries = [...(event.clipTags ?? []), ...(!event.boundaryOnly ? [event] : [])];
    if (!entries.length && bounds) entries.push(event);
    const period = event.quarter ?? q;
    const sync = videoSyncRef.current;
    const anchor = sync.periodMarkers?.[String(period)];
    const rate = Number.isFinite(sync.rate) && sync.rate > 0 ? sync.rate : 1;
    const toSource = (time: number) => anchor?.start != null && anchor.sourceStart != null
      ? anchor.sourceStart + (time - anchor.start) / rate
      : sync.mode === 'native' ? time : (time - sync.offset) / rate;
    const markers = entries.map((tag): StatA => ({
      ...emptyDraft(), id: tag.id, q: period, clock: fmt(secs), lineup: [],
      context: tag.context ?? event.context ?? '', playerId: tag.playerId,
      actionType: 'marqueur',
      tempsFort: versionedHighlightKey(`mon-mode-${tag.controlId}`, tag.controlLabel),
      zone: tag.shotZoneId ?? '', courtX: tag.shotPosition?.x ?? null, courtY: tag.shotPosition?.y ?? null,
      syncStatus: bounds ? 'prepared' : null,
      videoTime: tag.videoTime == null ? null : toSource(tag.videoTime),
      clipStart: bounds ? toSource(bounds.start) : null, clipEnd: bounds ? toSource(bounds.end) : null,
    }));
    setActions((previous) => [...previous.filter((a) => !markers.some((marker) => marker.id === a.id)), ...markers]);
    const matchId = liveMatchIdRef.current, teamId = liveTeamIdRef.current;
    if (matchId && teamId && !pending) {
      void (async () => {
        for (const marker of markers) {
          const result = await persistLiveAction({ matchId, teamId, action: { ...marker, codingSource: 'post' } });
          if (!result.ok) flash('Saisie conservée dans le projet · synchronisation non terminée');
        }
      })();
    }
  };

  const hasLocalVideo = () => ((videoProvider === 'local' || videoProvider === 'google_drive') && !!videoRef.current) || !!clipVideoRef.current;
  const nudgeVideo = (dir: -1 | 1) => {
    // Priorité à la vidéo du popup clip si elle est ouverte, sinon la vidéo centrale.
    const v = clipVideoRef.current || ((videoProvider === 'local' || videoProvider === 'google_drive') ? videoRef.current : null);
    if (!v) return;
    const dur = Number.isFinite(v.duration) ? v.duration : Infinity;
    v.currentTime = Math.max(0, Math.min(dur, v.currentTime + dir * videoStepSeconds));
  };

  // Revoir un clip : place la vidéo locale à clip_start (ou videoTime) ; sinon message.
  // Conservé pour compat : délègue à la lecture bornée clipStart → clipEnd.
  const playClip = (a: StatA) => playActionClip(a);

  // Filtres matrice (agissent sur les actions LOCALES pendant le match).
  const [mxPlayer, setMxPlayer] = useState('all');
  const [mxPeriod, setMxPeriod] = useState('all');
  const [mxSide, setMxSide] = useState<'all' | 'attaque' | 'defense'>('all');
  const [mxShotRes, setMxShotRes] = useState<'all' | 'made' | 'missed'>('all');
  const [mxShotType, setMxShotType] = useState<'all' | '2PTS' | '3PTS' | 'LF'>('all');
  const [mxCell, setMxCell] = useState<{ tf: string; cat: string } | null>(null);
  // V7.1 · sous-onglet de la colonne analyse (droite) + zone shot chart sélectionnée
  const [analysisTab, setAnalysisTab] = useState<'history' | 'timeline' | 'matrix' | 'montage'>('history');
  const [zoneSel, setZoneSel] = useState<string | null>(null);
  const [showTimelinePanel, setShowTimelinePanel] = useState(false);
  const [analysisHeight, setAnalysisHeight] = useState(() => {
    if (typeof window === 'undefined') return 210;
    const saved = Number(window.localStorage.getItem('mybasket:analysis-height'));
    return Number.isFinite(saved) ? Math.max(120, Math.min(520, saved)) : 210;
  });
  const [showHistoryPanel, setShowHistoryPanel] = useState(false);
  const [showMontagePanel, setShowMontagePanel] = useState(false);
  const [montageFull, setMontageFull] = useState(false); // AJOUT §5 · montage plein écran (second écran)
  const [zoneFilter, setZoneFilter] = useState<'all' | 'made' | 'missed'>('all');
  // V8 · timeline Sportscode : événement sélectionné (popup revoir/modifier)
  const [evtSel, setEvtSel] = useState<string | null>(null);
  // §25 · popup clips commune (Historique + Timeline). BoxView a la sienne branchée
  // sur la même modale pour Matrice/Boxscore/Shot chart.
  const [clipModal, setClipModal] = useState<{ title: string; items: StatA[]; index: number } | null>(null);
  const [clipShortcutThemes, setClipShortcutThemes] = useState<Array<{ key: string; name: string }>>([
    { key: 'a', name: 'Thème 1' },
    { key: 'z', name: 'Thème 2' },
    { key: 'e', name: 'Thème 3' },
    { key: 'r', name: 'Thème 4' },
  ]);
  const [clipThemeAssignments, setClipThemeAssignments] = useState<Record<string, string[]>>({});
  const [historySearch, setHistorySearch] = useState('');
  const [historyScope, setHistoryScope] = useState<'all' | 'attaque' | 'defense' | 'made' | 'missed'>('all');
  const [analysisView, setAnalysisView] = useState<'timeline' | 'history'>('timeline');
  const [historyFiltersOpen, setHistoryFiltersOpen] = useState(false);
  const [historyExpanded, setHistoryExpanded] = useState<Record<string, boolean>>({});
  const [favoriteClips, setFavoriteClips] = useState<Record<string, boolean>>({});
  const toggleFavoriteClip = (clipId: string) =>
    setFavoriteClips((current) => ({ ...current, [clipId]: !current[clipId] }));
  const [historyAdvancedFilters, setHistoryAdvancedFilters] = useState<{
    contexts: string[];
    systems: string[];
    tempsForts: string[];
    actions: string[];
    shotTypes: string[];
    results: string[];
    zones: string[];
    players: string[];
    rebounds: string[];
  }>({
    contexts: [],
    systems: [],
    tempsForts: [],
    actions: [],
    shotTypes: [],
    results: [],
    zones: [],
    players: [],
    rebounds: [],
  });
  useEffect(() => {
    if (showTimelinePanel && analysisView === 'history') {
      inspectionVideoTimeRef.current = getCurrentVideoTime();
      pauseVideo();
      setRunning(false);
    }
  }, [showTimelinePanel, analysisView]);

  const [timelineCompact, setTimelineCompact] = useState(false);
  const [timelineHiddenRows, setTimelineHiddenRows] = useState<Record<string, boolean>>({});
  // Timeline type Sportscode / LongoMatch : zoom horizontal du canevas.
  const [timelineZoom, setTimelineZoom] = useState<1 | 2 | 4 | 8>(1);

  const toggleHistoryFilter = (
    key: keyof typeof historyAdvancedFilters,
    value: string,
  ) => {
    setHistoryAdvancedFilters((current) => {
      const values = current[key];
      const nextValues = values.includes(value)
        ? values.filter((item) => item !== value)
        : [...values, value];
      return { ...current, [key]: nextValues };
    });
  };

  const resetHistoryAdvancedFilters = () => {
    setHistoryAdvancedFilters({
      contexts: [],
      systems: [],
      tempsForts: [],
      actions: [],
      shotTypes: [],
      results: [],
      zones: [],
      players: [],
      rebounds: [],
    });
  };

  const historyAdvancedFilterCount = Object.values(historyAdvancedFilters)
    .reduce((sum, values) => sum + values.length, 0);

  const assignClipTheme = (action: ClipAction, themeName: string) => {
    if (!action.id) return;
    setClipThemeAssignments((current) => ({
      ...current,
      [action.id!]: Array.from(new Set([...(current[action.id!] || []), themeName])),
    }));
    flash(`Clip classé dans ${themeName}`);
  };

  // Bloc C · onglet Boxscore à ouvrir quand on arrive depuis l'Historique (tab=).
  const [initialBoxTab, setInitialBoxTab] = useState<'box' | 'team' | null>(null);
  const openClipModal = (title: string, items: StatA[], index = 0) => {
    if (!items.length) return;
    setClipModal({ title, items, index });
  };



  // V8 · édition de clip locale (hors match_actions) : rognage / note coach / dessins.
  // Clé = id d'action ; stockée séparément, jamais persistée dans match_actions.
  type ClipDraw = { id: string; tool: 'arrow' | 'circle' | 'rect' | 'text'; x1: number; y1: number; x2: number; y2: number; text?: string };
  type ClipEdit = { trimStart: number | null; trimEnd: number | null; note: string; draws: ClipDraw[] };
  const [clipEdits, setClipEdits] = useState<Record<string, ClipEdit>>({});
  const [drawTool, setDrawTool] = useState<'arrow' | 'circle' | 'rect' | 'text' | null>(null);
  const drawStartRef = useRef<{ x: number; y: number } | null>(null);

  const resolveClipEditKey = (id: string) => { const action = actions.find((a) => a.id === id); return action ? clipEditKey(action) : id; };
  const getClipEdit = (id: string): ClipEdit => clipEdits[resolveClipEditKey(id)] || { trimStart: null, trimEnd: null, note: '', draws: [] };
  const setClipEdit = (id: string, upd: Partial<ClipEdit>) =>
    setClipEdits((prev) => {
      const key = resolveClipEditKey(id);
      return { ...prev, [key]: { ...(prev[key] ?? { trimStart: null, trimEnd: null, note: '', draws: [] }), ...upd } };
    });

  // Navigation précédent / suivant dans la liste chronologique des actions.
  const gotoEvt = (dir: -1 | 1) => {
    if (!evtSel) return;
    const idx = actions.findIndex((x) => x.id === evtSel);
    const j = idx + dir;
    if (idx < 0 || j < 0 || j >= actions.length) return;
    setEvtSel(actions[j].id);
    setDrawTool(null);
  };

  // Montage en cours (reçoit des actions LOCALES pendant le match).
  const [montageTitle, setMontageTitle] = useState('Nouveau montage');
  const [montageNote, setMontageNote] = useState('');
  const [montageItems, setMontageItems] = useState<{ caid: string; label: string; sub: string; note: string; clipStart: number | null; clipEnd: number | null }[]>([]);
  const [montageSaving, setMontageSaving] = useState(false);
  // V8 · rechargement d'un montage existant depuis Supabase.
  const [montageId, setMontageId] = useState<string | null>(null);      // montage en cours d'édition (null = nouveau)
  const [savedMontages, setSavedMontages] = useState<{ id: string; title: string; coach_note: string | null }[]>([]);
  const [montageLoading, setMontageLoading] = useState(false);

  useEffect(() => {
    const sendVideo = (event: MessageEvent) => {
      const data = event.data;
      if (event.origin !== window.location.origin || data?.type !== "mybasket:montage-video-request" || !event.source || !videoFile) return;
      const currentTeam = String(liveTeamIdRef.current || activeTeamId || teamId || '');
      if (data.teamId !== currentTeam || data.matchId !== liveMatchIdRef.current) return;
      (event.source as Window).postMessage({ type: "mybasket:montage-video", teamId: currentTeam, matchId: data.matchId, file: videoFile }, window.location.origin);
    };
    window.addEventListener('message', sendVideo);
    return () => window.removeEventListener('message', sendVideo);
  }, [videoFile, activeTeamId, teamId]);

  const addToMontage = async (a: StatA) => {
    const p = find(a.playerId);
    const label = `${tags.label(a.tempsFort) || '—'} · ${describe(a, find).t}`;
    const sub = [periodLabel(a.q), a.clock, p ? `#${p.num} ${p.name}` : null].filter(Boolean).join(' · ');
    // Reprend le rognage + la note saisis dans la popup clip (édition locale),
    // sinon retombe sur les repères auto de l'action.
    const ce = clipEdits[clipEditKey(a)];
    const cs = (ce?.trimStart ?? a.clipStart) ?? null;
    const cEnd = (ce?.trimEnd ?? a.clipEnd) ?? null;
    const note = ce?.note || '';
    openMontageDestination(String(liveTeamIdRef.current || activeTeamId || teamId || ''));
    flash('Envoi du clip vers Montage…');
    setMontageItems((prev) => {
      const existing = prev.find((x) => x.caid === a.id);
      if (existing) {
        return prev.map((x) => (x.caid === a.id ? { ...x, label, sub, clipStart: cs, clipEnd: cEnd, note: note || x.note } : x));
      }
      return [...prev, { caid: a.id, label, sub, note, clipStart: cs, clipEnd: cEnd }];
    });
    try {
      const bounds = resolveActionClipBounds(a, videoSyncRef.current);
      await sendActionToMontageLibrary(
        createClient(), String(liveTeamIdRef.current || activeTeamId || teamId || ''),
        String(a.id), liveMatchIdRef.current,
        { clipStart: ce?.trimStart ?? bounds.start, clipEnd: ce?.trimEnd ?? bounds.end, title: label, note },
      );
      setFavoriteClips(current => ({ ...current, [a.id]: true }));
      flash('✓ Clip reçu dans la playlist Montage');
    } catch (error) {
      flash(error instanceof Error ? error.message : 'Impossible d’envoyer ce clip dans Montage.');
    }
  };
  const sendSelectedToMontage = async (selection: StatA[]) => {
    const destinationTeam = String(liveTeamIdRef.current || activeTeamId || teamId || '');
    openMontageDestination(destinationTeam);
    const client = createClient();
    let sent = 0;
    const failed: string[] = [];
    for (const action of selection) {
      try {
        const edit = clipEdits[clipEditKey(action)];
        const bounds = resolveActionClipBounds(action, videoSyncRef.current);
        const start = edit?.trimStart ?? bounds.start, end = edit?.trimEnd ?? bounds.end;
        if (start == null || end == null || end <= start) throw Error('Bornes vidéo manquantes.');
        const tag = tags.label(action.tempsFort) || tags.label(action.actionType) || 'Autres actions';
        const player = find(action.playerId)?.name;
        await sendActionToMontageLibrary(client, destinationTeam, action.id, liveMatchIdRef.current,
          { clipStart: start, clipEnd: end, title: [player, tag].filter(Boolean).join(' · '), note: edit?.note },
          tag);
        sent++;
      } catch (error) { failed.push(error instanceof Error ? error.message : 'Envoi impossible.'); }
    }
    return failed.length ? `${sent} reçu(s), ${failed.length} non confirmé(s) · ${failed[0]}` : `${sent} clip(s) reçus et classés par tag dans Montage`;
  };
  const removeMontageItem = (caid: string) => setMontageItems((prev) => prev.filter((x) => x.caid !== caid));
  const moveMontageItem = (idx: number, dir: -1 | 1) => {
    const j = idx + dir;
    setMontageItems((prev) => {
      if (j < 0 || j >= prev.length) return prev;
      const next = prev.slice();
      [next[idx], next[j]] = [next[j], next[idx]];
      return next;
    });
  };
  const setMontageItemNote = (caid: string, note: string) =>
    setMontageItems((prev) => prev.map((x) => (x.caid === caid ? { ...x, note } : x)));

  // Bloc 6 · élément sélectionné dans le storyboard (pour le panneau Propriétés).
  const [montageSel, setMontageSel] = useState<string | null>(null);
  // Mise à jour générique d'un item du montage (titre/note/rognage).
  const updateMontageItem = (caid: string, patch: Partial<{ label: string; note: string; clipStart: number | null; clipEnd: number | null }>) =>
    setMontageItems((prev) => prev.map((x) => (x.caid === caid ? { ...x, ...patch } : x)));
  // Ajoute un élément non-vidéo (diapo couleur / image / texte). Persiste dans le
  // schéma EXISTANT : client_action_id synthétique + titre/note. Pas de colonne
  // supplémentaire → aucune migration Supabase requise. Le texte est conservé.
  const addMontageElement = (kind: 'slide' | 'image' | 'text') => {
    const caid = `${kind}_${uid()}`;
    const label = kind === 'slide' ? '🟥 Diapo couleur' : kind === 'image' ? '🖼 Image' : '✎ Texte';
    setMontageItems((prev) => [...prev, { caid, label, sub: 'Élément', note: '', clipStart: null, clipEnd: null }]);
    setMontageSel(caid);
    flash(kind === 'slide' ? 'Diapo ajoutée' : kind === 'image' ? 'Image ajoutée' : 'Texte ajouté');
  };

  const openMontageWindow = () => {
    // Le montage n'est plus un éditeur HTML parallèle généré depuis LiveStat.
    // Tous les accès ouvrent désormais le vrai MontageStudio MyBasket.
    // On transmet l'équipe courante pour retrouver immédiatement ses matchs/clips.
    const params = new URLSearchParams();
    if (teamId) params.set('teamId', teamId);
    const matchId = liveMatchIdRef.current;
    if (matchId) params.set('matchId', matchId);

    // Sauvegarde l'état courant avant d'ouvrir le studio afin que les dernières
    // actions codées soient disponibles côté MontageStudio/Supabase.
    try { persistProjectStateRef.current?.(); } catch { /* noop */ }

    const popup = openMontageDestination(String(liveTeamIdRef.current || activeTeamId || teamId || ''));
    if (!popup) window.location.assign(`/montages?${params}`);
  };

  const saveMontage = async () => {
    const tId = activeTeamId || teamId;
    if (!montageItems.length) { flash('Ajoute au moins un clip.'); return; }
    if (!isSupabaseUuid(tId)) { flash('Équipe non Supabase — montage gardé en local.'); return; }
    setMontageSaving(true);
    try {
      const supabase = createClient();
      let mId = montageId;

      if (mId) {
        // Mise à jour d'un montage existant : titre/note + on remplace ses items.
        const { error: upErr } = await supabase
          .from('livestat_montages')
          .update({ title: montageTitle, coach_note: montageNote || null })
          .eq('id', mId);
        if (upErr) { flash('Maj impossible : ' + upErr.message); setMontageSaving(false); return; }
        await supabase.from('livestat_montage_items').delete().eq('montage_id', mId);
      } else {
        const { data, error } = await supabase
          .from('livestat_montages')
          .insert({ team_id: tId, match_id: liveMatchIdRef.current, title: montageTitle, coach_note: montageNote || null, status: 'draft' })
          .select('id').single();
        if (error || !data) { flash('Montage non enregistré : ' + (error?.message || '')); setMontageSaving(false); return; }
        mId = data.id;
        setMontageId(mId);
      }

      const payload = montageItems.map((it, i) => ({
        montage_id: mId, match_id: liveMatchIdRef.current, client_action_id: it.caid,
        sort_order: i, title: it.label, note: it.note || null, clip_start: it.clipStart, clip_end: it.clipEnd,
      }));
      const { error: itErr } = await supabase.from('livestat_montage_items').insert(payload);
      if (itErr) { flash('Clips non enregistrés : ' + itErr.message); }
      else { flash(montageId ? 'Montage mis à jour ✓' : 'Montage enregistré ✓'); loadMontageList(); }
    } catch (e: any) {
      flash('Erreur : ' + (e?.message || 'montage'));
    } finally {
      setMontageSaving(false);
    }
  };

  // Liste des montages sauvegardés de l'équipe (pour le sélecteur).
  const loadMontageList = async () => {
    const tId = activeTeamId || teamId;
    if (!isSupabaseUuid(tId)) return;
    try {
      const supabase = createClient();
      const { data } = await supabase
        .from('livestat_montages')
        .select('id,title,coach_note')
        .eq('team_id', tId)
        .order('created_at', { ascending: false });
      setSavedMontages((data ?? []) as { id: string; title: string; coach_note: string | null }[]);
    } catch { /* noop */ }
  };

  // Charge un montage existant + ses items dans l'éditeur.
  const loadMontage = async (id: string) => {
    if (!id) return;
    setMontageLoading(true);
    try {
      const supabase = createClient();
      const { data: m } = await supabase.from('livestat_montages').select('id,title,coach_note').eq('id', id).single();
      const { data: items } = await supabase
        .from('livestat_montage_items')
        .select('client_action_id,sort_order,title,note,clip_start,clip_end')
        .eq('montage_id', id)
        .order('sort_order', { ascending: true });
      if (m) {
        setMontageId(m.id);
        setMontageTitle(m.title || 'Montage');
        setMontageNote(m.coach_note || '');
      }
      setMontageItems((items ?? []).map((it: any) => ({
        caid: it.client_action_id || uid(),
        label: it.title || 'Clip',
        sub: '',
        note: it.note || '',
        clipStart: it.clip_start ?? null,
        clipEnd: it.clip_end ?? null,
      })));
      flash('Montage chargé');
    } catch (e: any) {
      flash('Chargement impossible : ' + (e?.message || ''));
    } finally {
      setMontageLoading(false);
    }
  };

  // Nouveau montage vierge (repart de zéro sans toucher aux montages sauvegardés).
  const newMontage = () => {
    setMontageId(null);
    setMontageTitle('Nouveau montage');
    setMontageNote('');
    setMontageItems([]);
    flash('Nouveau montage');
  };

  useEffect(() => {
    let active = true;

    async function loadTeams() {
      const loadedTeams = await readTeams();
      if (active) setTeams(loadedTeams);
    }

    loadTeams();

    return () => {
      active = false;
    };
  }, []);
  const coachedTeams = teams.filter((team) => !team.isScoutTeam && String(team.teamType || '').toLowerCase() !== 'scout');
  const scoutTeams = teams.filter((team) => team.isScoutTeam || String(team.teamType || '').toLowerCase() === 'scout');
  const setupTeams = analysisScope === 'scout' ? scoutTeams : coachedTeams;

  useEffect(() => {
    if (screen !== 'setup' || !teams.length) return;
    const params = new URLSearchParams(window.location.search);
    const requestedScout = params.get('scoutTeamId');
    if (requestedScout && scoutTeams.some((team) => team.id === requestedScout)) {
      setAnalysisScope('scout');
      selectSetupTeam(requestedScout);
      return;
    }

    const currentStillExists = setupTeams.some((team) => team.id === teamId);
    if (!teamId || !currentStillExists) {
      selectSetupTeam(setupTeams[0]?.id || '');
    }
  }, [teams, teamId, analysisScope, screen]);

  // V10 · Raccourcis clavier : ESPACE = play/pause vidéo, B = chrono start/stop,
  // SHIFT + flèche = reculer/avancer la vidéo. (Compat V7 : Tab+flèche marche aussi.)
  // On n'intercepte pas quand on tape dans un champ (input/textarea/select).
  const toggleVideo = () => {
    const v = clipVideoRef.current || videoRef.current;
    if (!v) return;

    if (v.paused) {
      // ESPACE démarre uniquement la vidéo. Le chrono reste dans son état actuel.
      v.play().catch(() => {});
      return;
    }

    // ESPACE met la vidéo en pause et coupe aussi le chrono du match.
    v.pause();
    setRunning(false);
  };

  // AJOUT · Touche B / bouton chrono. Le chrono du match doit pouvoir tourner
  // MÊME SANS vidéo : c'est ce qui permet de coder un match en direct et de caler
  // la vidéo après coup. Avec une vidéo, on garde la synchro lecture/pause.
  const toggleClockAndVideo = () => {
    if (sharedFollowerRef.current) { flash('Chrono piloté par LiveStats individuel'); return; }
    const clockRunning = runningRef.current;
    if (!hasVideoLoaded()) {
      // Sans vidéo : au premier PLAY du quart-temps, on mémorise son début sur
      // l'horloge source continue. Ce repère sera associé à la vidéo après coup.
      if (!clockRunning) {
        if (matchStartAtRef.current == null) {
          matchStartAtRef.current = Date.now();
          setNoVideoMatchClockStarted(true);
          setNoVideoElapsedDisplay(0);
        }
        markPeriodSourceStart(q, q === 1 && !videoSyncRef.current.periodMarkers?.['1']?.sourceStart ? 0 : undefined);
      }
      const nextRunning = !clockRunning;
      runningRef.current = nextRunning;
      setRunning(nextRunning);
      return;
    }
    if (clockRunning || isVideoPlaying()) {
      pauseVideo();
      runningRef.current = false;
      setRunning(false);
      return;
    }
    playVideo();
    runningRef.current = true;
    setRunning(true);
  };


  const beginTechnicalFtInterruption = (side: 'us' | 'them') => {
    if (!technicalFtReturnRef.current) {
      technicalFtReturnRef.current = {
        stage,
        draft: { ...draft, ftResults: [...(draft.ftResults || [])] },
        history: [...stageHistory],
        wasRunning: running,
      };
    }
    pauseVideo();
    setRunning(false);
    setShowTechnicalFtChoice(false);
    const technicalDraft = emptyDraft();
    technicalDraft.context = draft.context || 'attaque';
    technicalDraft.actionType = 'faute-technique';
    technicalDraft.foulOutcome = side === 'us' ? 'technical-for' : 'technical-against';
    technicalDraft.shotType = 'LF';
    technicalDraft.shotResult = '';
    technicalDraft.specialCase = 'technical';
    technicalDraft.ftAttempts = 1;
    technicalDraft.ftMade = 0;
    technicalDraft.ftResults = [];
    setDraft(technicalDraft);
    setStage('technical-foul-target');
  };

  const cancelTechnicalFtInterruption = () => {
    const snap = technicalFtReturnRef.current;
    technicalFtReturnRef.current = null;
    setShowTechnicalFtChoice(false);
    if (!snap) return;
    setDraft(snap.draft);
    setStageHistory(snap.history);
    setStage(snap.stage);
    if (snap.wasRunning) {
      if (hasVideoLoaded()) playVideo();
      setRunning(true);
    }
  };

  // ESPACE. Sans vidéo : démarre UNE SEULE FOIS le temps réel continu du match.
  // Cette horloge ne s'arrête plus jusqu'à la fin et inclut tous les arrêts de jeu.
  // Avec vidéo : comportement historique lecture/pause de la vidéo.
  const toggleVideoOnly = () => {
    if (!hasVideoLoaded()) {
      if (matchStartAtRef.current == null) {
        matchStartAtRef.current = Date.now();
        setNoVideoMatchClockStarted(true);
        setNoVideoElapsedDisplay(0);
        markPeriodSourceStart(q, q === 1 ? 0 : undefined);
        flash(`🏁 Début ${periodLabel(q)} — temps réel lancé`);
      }
      return;
    }
    if (isVideoPlaying()) { pauseVideo(); setRunning(false); }
    else playVideo();
  };

  const detachVideo = () => {
    if (videoProvider === 'youtube' && videoUrl) {
      window.open(videoUrl, 'mybasket-detached-video', 'width=1100,height=720,noopener,noreferrer');
      return;
    }

    const sourceVideo = videoRef.current;
    if ((videoProvider !== 'local' && videoProvider !== 'google_drive') || !videoUrl || !sourceVideo) {
      flash('Ajoute une vidéo locale ou Google Drive avant de la détacher.');
      return;
    }

    const currentTime = sourceVideo.currentTime || 0;
    const wasPlaying = !sourceVideo.paused;
    sourceVideo.pause();

    const channelName = `mybasket-video-${Date.now()}`;
    detachedVideoChannelRef.current?.close();
    const channel = new BroadcastChannel(channelName);
    detachedVideoChannelRef.current = channel;

    channel.onmessage = (event) => {
      const data = event.data || {};
      // AJOUT · le parent garde en mémoire le timecode + l'état du lecteur détaché :
      // c'est cette horloge que le moteur de codage lit pour borner les clips.
      if (data.type === 'time') {
        detachedTimeRef.current = Number(data.time || 0);
        detachedPlayingRef.current = !!data.playing;
      }
      if (data.type === 'time' && videoRef.current) {
        const v = videoRef.current;
        if (Math.abs((v.currentTime || 0) - Number(data.time || 0)) > 0.35) {
          v.currentTime = Number(data.time || 0);
        }
      }
      if (data.type === 'play') {
        detachedPlayingRef.current = true;
        videoRef.current?.play().catch(() => {});
      }
      if (data.type === 'pause') {
        detachedPlayingRef.current = false;
        videoRef.current?.pause();
        setRunning(false); // sécurité chrono depuis la fenêtre détachée
      }
      if (data.type === 'closed') {
        const returnTime = Number.isFinite(Number(data.time))
          ? Number(data.time)
          : detachedTimeRef.current || 0;
        const returnPlaying =
          typeof data.playing === 'boolean'
            ? data.playing
            : detachedPlayingRef.current;

        detachedTimeRef.current = returnTime;
        detachedPlayingRef.current = returnPlaying;

        const mainVideo = videoRef.current;
        if (mainVideo) {
          try { mainVideo.currentTime = Math.max(0, returnTime); } catch { /* noop */ }
          if (returnPlaying) {
            mainVideo.play().catch(() => {});
          } else {
            mainVideo.pause();
          }
        }

        detachedVideoWindowRef.current = null;
        detachedVideoChannelRef.current?.close();
        detachedVideoChannelRef.current = null;
        setVideoDetached(false); // le lecteur principal reprend exactement au même point
      }
    };

    const w = window.open('', 'mybasket-detached-video', 'width=1100,height=720');
    if (!w) {
      channel.close();
      detachedVideoChannelRef.current = null;
      flash('Popup bloquée par le navigateur.');
      return;
    }
    detachedVideoWindowRef.current = w;
    // AJOUT · on bascule l'horloge de référence sur la fenêtre détachée.
    detachedTimeRef.current = currentTime;
    detachedPlayingRef.current = wasPlaying;
    setVideoDetached(true);

    const safeUrl = JSON.stringify(videoUrl);
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>MyBasket · Vidéo détachée</title><style>
      html,body{margin:0;height:100%;background:#050813;color:#fff;font-family:system-ui;overflow:hidden}
      .bar{height:48px;display:flex;align-items:center;justify-content:space-between;padding:0 16px;background:#111827;border-bottom:1px solid #263044;font-weight:900}
      .hint{font-size:12px;color:#aab3c5} video{width:100%;height:calc(100% - 48px);background:#000;object-fit:contain}
    </style></head><body><div class="bar"><span>🎥 Vidéo MyBasket</span><span class="hint">ESPACE : lecture/pause · fenêtre synchronisée</span></div><video id="v" src=${safeUrl} controls></video><script>
      if (typeof window.EmptyRanges === 'undefined') {
        window.EmptyRanges = class EmptyRanges {
          constructor(){ this.length = 0; }
          start(){ throw new DOMException('IndexSizeError', 'IndexSizeError'); }
          end(){ throw new DOMException('IndexSizeError', 'IndexSizeError'); }
        };
      }
      const channel = new BroadcastChannel(${JSON.stringify(channelName)});
      const v = document.getElementById('v');
      const initialTime = ${currentTime};
      const initialPlaying = ${wasPlaying ? "true" : "false"};
      let lastSent = 0;
      let clipEnd = null;

      // Le navigateur peut ignorer currentTime tant que les métadonnées ne sont
      // pas chargées. On applique donc le point de départ seulement quand la vidéo
      // est réellement seekable, puis on restaure lecture/pause.
      const restoreInitialState = () => {
        const target = Math.max(0, initialTime);
        try { v.currentTime = target; } catch {}

        const finishRestore = () => {
          if (initialPlaying) v.play().catch(()=>{});
          else v.pause();

          channel.postMessage({
            type:'time',
            time:Number.isFinite(v.currentTime) ? v.currentTime : target,
            playing:initialPlaying
          });
        };

        if (Math.abs((v.currentTime || 0) - target) < 0.15) {
          finishRestore();
        } else {
          v.addEventListener('seeked', finishRestore, { once: true });
        }
      };

      if (v.readyState >= 1) restoreInitialState();
      else v.addEventListener('loadedmetadata', restoreInitialState, { once: true });
      v.playbackRate = ${playbackRate};
      const sendTime = () => { const now = Date.now(); if(now-lastSent>250){ channel.postMessage({type:'time',time:v.currentTime,playing:!v.paused}); lastSent=now; } };
      // Commandes venues de la fenêtre principale (verrou : on n'y répond pas en boucle).
      channel.onmessage = (ev) => {
        const d = ev.data || {};
        if (d.type === 'seek') { v.currentTime = Math.max(0, Number(d.time||0)); }
        if (d.type === 'cmd-play') { v.play().catch(()=>{}); }
        if (d.type === 'cmd-pause') { v.pause(); }
        if (d.type === 'rate') { v.playbackRate = Number(d.rate||1); }
        if (d.type === 'clip') { clipEnd = (d.end == null ? null : Number(d.end)); v.currentTime = Math.max(0, Number(d.start||0)); v.play().catch(()=>{}); }
      };
      // Arrêt automatique à la fin du clip (jamais de débordement sur la suite).
      v.addEventListener('timeupdate', () => { if (clipEnd != null && v.currentTime >= clipEnd) { v.pause(); clipEnd = null; } });
      v.addEventListener('timeupdate', sendTime);
      v.addEventListener('play', ()=>channel.postMessage({type:'play',time:v.currentTime}));
      v.addEventListener('pause', ()=>channel.postMessage({type:'pause',time:v.currentTime}));
      window.addEventListener('keydown', (e)=>{ if(e.code==='Space'){ e.preventDefault(); if(v.paused){v.play()}else{v.pause()} } });
      let closingSent = false;
      const sendClosedState = () => {
        if (closingSent) return;
        closingSent = true;
        try {
          channel.postMessage({
            type:'closed',
            time:Number.isFinite(v.currentTime) ? v.currentTime : initialTime,
            playing:!v.paused
          });
        } catch {}
      };
      window.addEventListener('pagehide', sendClosedState);
      window.addEventListener('beforeunload', sendClosedState);
      window.addEventListener('unload', sendClosedState);
    <\/script></body></html>`);
    w.document.close();

    // Fallback navigateur : certains navigateurs ne laissent pas le message
    // beforeunload/pagehide partir quand la popup est fermée via la croix.
    // Le parent surveille donc aussi la fermeture et restaure le dernier timecode
    // reçu ainsi que l'état lecture/pause.
    const detachedCloseWatcher = window.setInterval(() => {
      if (!w.closed) return;
      window.clearInterval(detachedCloseWatcher);

      if (detachedVideoWindowRef.current !== w) return;

      const returnTime = detachedTimeRef.current || currentTime;
      const returnPlaying = detachedPlayingRef.current;
      const mainVideo = videoRef.current;

      if (mainVideo) {
        try { mainVideo.currentTime = Math.max(0, returnTime); } catch { /* noop */ }
        if (returnPlaying) {
          mainVideo.play().catch(() => {});
        } else {
          mainVideo.pause();
        }
      }

      detachedVideoWindowRef.current = null;
      detachedVideoChannelRef.current?.close();
      detachedVideoChannelRef.current = null;
      setVideoDetached(false);
    }, 250);

    flash('Vidéo détachée au même timecode');
  };
  useEffect(() => {
    if (videoProvider !== 'none' || !noVideoMatchClockStarted) return;
    const update = () => {
      const start = matchStartAtRef.current;
      setNoVideoElapsedDisplay(start == null ? 0 : Math.max(0, (Date.now() - start) / 1000));
    };
    update();
    const id = window.setInterval(update, 250);
    return () => window.clearInterval(id);
  }, [videoProvider, noVideoMatchClockStarted]);

  useEffect(() => {
    const typing = (t: EventTarget | null) => {
      const el = t as HTMLElement | null;
      if (!el) return false;
      const tag = el.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.getElementById('live-project-menu')) return;
      // ÉCHAP doit fonctionner partout, même si un champ / select a encore le focus.
      // On le traite donc avant le filtre "typing".
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        resetDraft();
        return;
      }

      if (typing(e.target)) return;

      // LIVE : ESPACE = START / STOP du chrono match. Si une vidéo est chargée,
      // elle suit le même état pour rester synchronisée avec le chrono.
      if (e.key === ' ' || e.code === 'Space') { e.preventDefault(); toggleClockAndVideo(); return; }
      // B reste disponible comme raccourci secondaire / compatibilité.
      if (e.key === 'b' || e.key === 'B') { e.preventDefault(); toggleClockAndVideo(); return; }

      // SHIFT + flèche = seek vidéo (ou Tab maintenu + flèche, compat V7)
      if (e.key === 'Tab') { if (hasLocalVideo()) { tabHeldRef.current = true; e.preventDefault(); } return; }
      if (e.key === 'ArrowRight' && (e.shiftKey || tabHeldRef.current)) { e.preventDefault(); nudgeVideo(1); return; }
      if (e.key === 'ArrowLeft' && (e.shiftKey || tabHeldRef.current)) { e.preventDefault(); nudgeVideo(-1); return; }
    };
    const onKeyUp = (e: KeyboardEvent) => { if (e.key === 'Tab') tabHeldRef.current = false; };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoProvider, videoStepSeconds]);

  // Charge les boutons de codification configurés pour l'équipe active.
  // Non bloquant : en cas d'absence/erreur, on garde null (fallback constantes).
  useEffect(() => {
    let active = true;
    const tId = activeTeamId || teamId;
    if (!tId || !isSupabaseUuid(tId)) { setCodingDb(null); return; }

    (async () => {
      try {
        const supabase = createClient();
        const { data, error } = await supabase
          .from('livestat_coding_buttons')
          .select('key,label,emoji,category,stage,color,shortcut_key,shortcut_modifier,sort_order,is_active,clip_mode,pre_roll,post_roll')
          .eq('team_id', tId);
        if (!active) return;
        if (error || !data || !data.length) { setCodingDb(null); return; }
        setCodingDb(data as CodingButtonCfg[]);
      } catch {
        if (active) setCodingDb(null);
      }
    })();

    return () => { active = false; };
  }, [activeTeamId, teamId, codingDbNonce]);

  // Charge la liste des montages sauvegardés quand on ouvre l'onglet Montage.
  useEffect(() => {
    if (analysisTab === 'montage') loadMontageList();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analysisTab, activeTeamId, teamId]);

  /* AJOUT · Sécurité chrono : dès que la vidéo principale se met en pause, se
     termine ou tombe en erreur, le chrono du match s'arrête. Le lecteur détaché
     envoie déjà 'pause' sur le canal, qui coupe également le chrono. */
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const stop = () => setRunning(false);
    v.addEventListener('pause', stop);
    v.addEventListener('ended', stop);
    v.addEventListener('error', stop);
    return () => {
      v.removeEventListener('pause', stop);
      v.removeEventListener('ended', stop);
      v.removeEventListener('error', stop);
    };
  }, [videoUrl, videoProvider]);

  /* AJOUT · Auto-sauvegarde du projet (debounce 1,5 s) dès qu'une action, le
     score, le chrono ou la rotation changent. Non bloquant : une erreur réseau
     n'interrompt pas la saisie (localStorage reste le filet). */
  useEffect(() => {
    if (screen !== 'live') return;
    if (!liveMatchIdRef.current) return;
    if (projectSaveRef.current) window.clearTimeout(projectSaveRef.current);
    projectSaveRef.current = window.setTimeout(() => { persistProjectStateRef.current(); }, 1500);
    return () => { if (projectSaveRef.current) window.clearTimeout(projectSaveRef.current); };
    // `secs` et `minutesByPlayer` sont volontairement HORS dépendances : ils
    // changent toutes les secondes (chrono) et relançaient le debounce de
    // 1,5 s en permanence — la sauvegarde ne partait donc jamais tant que le
    // chrono tournait. Leur valeur courante est tout de même enregistrée via
    // persistProjectStateRef.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actions, perQ, q, onCourt, screen, playbookId, systemMapping, oppRoster, clipEdits]);

  /* Filet de sécurité : sauvegarde immédiate au démontage du composant
     (navigation vers une autre page) pour ne pas perdre les 1,5 dernières
     secondes de modifications. */
  useEffect(() => {
    return () => {
      if (projectSaveRef.current) {
        window.clearTimeout(projectSaveRef.current);
        projectSaveRef.current = null;
      }
      if (liveMatchIdRef.current) persistProjectStateRef.current();
    };
  }, []);

  /* AJOUT · Playbooks disponibles (écran de création). Non bloquant. */
  useEffect(() => {
    if (screen !== 'setup') return;
    listPlaybooks().then(setPlaybooks).catch(() => setPlaybooks([]));
  }, [screen]);

  /* AJOUT · Systèmes du playbook sélectionné + pré-mapping des slots dans l'ordre. */
  useEffect(() => {
    if (!playbookId) { setPlaybookSystems([]); setSystemMapping({}); return; }
    let alive = true;
    listPlaybookSystems(playbookId)
      .then((list: PlaybookSystem[]) => {
        if (!alive) return;
        setPlaybookSystems(list);
        // AJOUT §7 · pré-remplissage catégorisé : les slots SLOB reçoivent les
        // systèmes SLOB, BLOB les BLOB, et les Système N le reste (demi-terrain).
        const auto: Record<string, string> = {};
        const byCat = (pred: (c: string) => boolean) => list.filter((s) => pred((s.category || '').toUpperCase()));
        const slob = byCat((c) => c.includes('SLOB'));
        const blob = byCat((c) => c.includes('BLOB'));
        const transition = list.filter(isTransitionSystem);
        const half = byCat((c) => !c.includes('SLOB') && !c.includes('BLOB')).filter(s=>!isTransitionSystem(s));
        ['transition','transition-2'].forEach((slot,i)=>{if(transition[i])auto[slot]=transition[i].id;});
        ['systeme-1','systeme-2','systeme-3','systeme-4','systeme-5','systeme-6','systeme-7','systeme-8']
          .forEach((slot, i) => { if (half[i]) auto[slot] = half[i].id; });
        ['slob-1','slob-2'].forEach((slot, i) => { if (slob[i]) auto[slot] = slob[i].id; });
        ['blob-1','blob-2'].forEach((slot, i) => { if (blob[i]) auto[slot] = blob[i].id; });
        // Le pré-remplissage automatique ne doit PAS écraser un mapping déjà
        // restauré depuis le projet enregistré (reprise de brouillon).
        setSystemMapping((prev) => (prev && Object.keys(prev).length > 0 ? prev : auto));
      })
      .catch(() => { if (alive) { setPlaybookSystems([]); setSystemMapping({}); } });
    return () => { alive = false; };
  }, [playbookId]);

  function isTransitionSystem(system: PlaybookSystem) {
    return !/SLOB|BLOB/i.test(system.category||'') && (/^transition(?:\b|[-_])/i.test(system.title.trim())
      || /transition/i.test(system.category||'') || (system.tags||[]).some(tag=>tag.trim().toLowerCase()==='transition'));
  }

  /* AJOUT §7 · systèmes du playbook proposés pour un slot donné, filtrés par type. */
  const systemsForSlot = (slotId: string): PlaybookSystem[] => {
    const cat = (s: PlaybookSystem) => (s.category || '').toUpperCase();
    if (slotId.startsWith('slob-')) return playbookSystems.filter((s) => cat(s).includes('SLOB'));
    if (slotId.startsWith('blob-')) return playbookSystems.filter((s) => cat(s).includes('BLOB'));
    if (slotId==='transition'||slotId==='transition-2') return playbookSystems.filter(s=>!cat(s).includes('SLOB')&&!cat(s).includes('BLOB'));
    return playbookSystems.filter((s) => !cat(s).includes('SLOB') && !cat(s).includes('BLOB'));
  };

  /* AJOUT · Liste des brouillons de l'équipe sélectionnée (écran de création). */
  useEffect(() => {
    if (screen !== 'setup') return;
    const tId = teamId;
    if (!tId) return;
    refreshProjects(tId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen, teamId]);

  // chrono + calcul automatique du temps de jeu
  useEffect(() => {
    if (!running || sharedFollowerRef.current) return;

    const t = setInterval(() => {
      // +1 seconde pour chaque joueur actuellement sur le terrain.
      // Si un joueur sort, il arrête de cumuler. Si un remplaçant entre, il commence à cumuler.
      setMinutesByPlayer((prev) => {
        const next = { ...prev };

        onCourt.forEach((playerId) => {
          next[playerId] = (next[playerId] || 0) + 1;
        });

        return next;
      });

      setSecs((s) => {
        if (s > 1) return s - 1;

        setRunning(false);

        const us = sumPerQ('us');
        const them = sumPerQ('them');

        // Fin du Q4 ou d'une prolongation : si égalité, on lance automatiquement une OT de 5 min.
        if (q >= 4 && us === them) {
          const nextPeriod = q + 1;

          setQ(nextPeriod);
          setPerQ((p) =>
            p[nextPeriod] ? p : { ...p, [nextPeriod]: { us: 0, them: 0 } }
          );
          setDraft(emptyDraft());
          setStage('context');
          flash(`${periodLabel(nextPeriod)} lancé · 5 minutes`);

          return periodDuration(nextPeriod);
        }

        return 0;
      });
    }, 1000);

    return () => clearInterval(t);
  }, [running, q, perQ, onCourt]);

  // persistance par équipe
  useEffect(() => {
    if (screen === 'setup' || !teamId) return;
    try { window.localStorage.setItem(sharedSessionKey(teamId, liveMatchIdRef.current, sharedLiveRef.current?.id, codingMode), JSON.stringify({ actions, perQ, q, onCourt, opponent, teamName, home, minutesByPlayer })); } catch { /* noop */ }
  }, [actions, perQ, q, onCourt, screen, teamId, opponent, teamName, home, minutesByPlayer, codingMode, sharedLive?.id]);

  const flash = (m: string) => { setToast(m); window.clearTimeout((flash as any)._t); (flash as any)._t = window.setTimeout(() => setToast(null), 1500); };

  const sumPerQ = (key: 'us' | 'them') =>
    sharedFollower && sharedLive ? (key === 'us' ? sharedLive.scoreUs : sharedLive.scoreThem) : Object.values(perQ).reduce((total, item) => total + item[key], 0);

  /* -------- création du match -------- */
  const selTeam = setupTeams.find((t) => t.id === teamId);
  const setupRoster = selTeam?.players || [];
  const selectedMatchRoster = setupRoster.filter((player) => matchPlayerIds.includes(player.id));
  const matchNumberOf = (player: Player) => Number(matchJerseyNumbers[player.id] ?? player.num);
  const matchNumbers = selectedMatchRoster.map(matchNumberOf).filter((n) => Number.isFinite(n));
  const hasDuplicateMatchNumbers = new Set(matchNumbers).size !== matchNumbers.length;
  const hasInvalidMatchNumbers = matchNumbers.some((n) => n < 0 || n > 99 || !Number.isInteger(n));
  const hasValidMatchSquad = matchPlayerIds.length >= 5 && matchPlayerIds.length <= 12;
  const canStart =
    !!date &&
    !!teamId &&
    !!selTeam &&
    !!opponent.trim() &&
    hasValidMatchSquad &&
    starters.length === 5 &&
    starters.every((id) => matchPlayerIds.includes(id)) &&
    !hasDuplicateMatchNumbers &&
    !hasInvalidMatchNumbers;

  const toggleMatchPlayer = (id: string) => {
    setMatchPlayerIds((current) => {
      if (current.includes(id)) {
        setStarters((selected) => selected.filter((playerId) => playerId !== id));
        return current.filter((playerId) => playerId !== id);
      }
      if (current.length >= 12) {
        flash('Maximum 12 joueurs pour un match');
        return current;
      }
      return [...current, id];
    });
  };

  const toggleStarter = (id: string) => {
    if (!matchPlayerIds.includes(id)) {
      flash("Sélectionne d'abord ce joueur dans l'effectif du match");
      return;
    }
    setStarters((current) =>
      current.includes(id)
        ? current.filter((playerId) => playerId !== id)
        : current.length < 5
          ? [...current, id]
          : current,
    );
  };
  const setMatchNumber = (playerId: string, raw: string) => {
    const cleaned = raw.replace(/\D/g, '').slice(0, 2);
    if (cleaned === '') {
      setMatchJerseyNumbers((current) => {
        const next = { ...current };
        delete next[playerId];
        return next;
      });
      return;
    }
    const value = Math.max(0, Math.min(99, Number(cleaned)));
    setMatchJerseyNumbers((current) => ({ ...current, [playerId]: value }));
  };
  const startMatch = async () => {
    if (mutualizedLive && codingMode !== 'live-individual') { flash('Crée le match depuis LiveStats individuel, puis rejoins son code en collectif'); return; }
    if (!selTeam || hasDuplicateMatchNumbers || hasInvalidMatchNumbers || projectBusy) return;
    setProjectBusy(true);

    const matchRoster = selTeam.players
      .filter((player) => matchPlayerIds.includes(player.id))
      .map((player) => ({
        ...player,
        num: matchNumberOf(player),
      }));
    const source = importedLiveSource;

    setActiveTeamId(selTeam.id);
    setTeamId(selTeam.id);
    setRoster(matchRoster);
    setTeamName(selTeam.name);

    if (source) {
      const sourceActions = Array.isArray(source.actions) ? source.actions : [];
      const sourcePerQ = source.perQ && typeof source.perQ === 'object' ? source.perQ : { 1: { us: 0, them: 0 } };
      const sourceCourt = Array.isArray(source.onCourt) && source.onCourt.length ? source.onCourt : starters.slice();
      setOnCourt(sourceCourt);
      setActions(sourceActions);
      setMinutesByPlayer(source.minutesByPlayer || {});
      setPerQ(sourcePerQ);
      setQ(Number(source.q || 1));
      setSecs(Number(source.secs ?? 600));
      const restoredSync = normalizeSync(source.videoSync ?? source);
      setVideoSync(restoredSync);
      lastProjectVideoTimeRef.current = source.lastVideoTime == null ? null : Number(source.lastVideoTime);
    } else {
      setOnCourt(starters.slice());
      setActions([]);
      setMinutesByPlayer({});
      setPerQ({ 1: { us: 0, them: 0 } });
      setQ(1);
      setSecs(600);
      setVideoSync(NATIVE_SYNC);
      lastProjectVideoTimeRef.current = null;
    }

    setRunning(false);
    setDraft(emptyDraft());
    setStage('context');
    videoProviderRef.current = videoProvider;
    matchStartAtRef.current = source ? null : (videoProvider === 'none' ? null : Date.now());
    setNoVideoMatchClockStarted(false);
    setNoVideoElapsedDisplay(0);
    ensuringRef.current = false;

    // Un match devient immédiatement un PROJET Supabase en statut draft.
    // Il est donc sauvegardable/rouvrable, mais n'alimente AUCUNE stat officielle
    // avant le clic explicite sur « Terminer ».
    try {
      const ensured = await ensureLiveMatch({
        teamId: selTeam.id,
        opponent: opponent || 'Adversaire',
        date,
        home,
        matchCategory: matchType === 'league' ? 'championship' : matchType,
        playerIds: matchRoster.map((player) => player.id),
        videoMode,
        videoStatus,
        videoProvider,
        videoUrl,
        videoFilename,
        youtubeUrl,
      });
      if (ensured.ok) {
        if (ensured.existing) {
          await resumeProject(ensured.matchId);
          return;
        }
        setLiveMatch(ensured.matchId, ensured.teamId);

        if (mutualizedLive && !String(ensured.matchId).startsWith('local_')) {
          try {
            const clientId = sharedClientIdRef.current;
            const session = await createSharedLiveSession(String(ensured.matchId), String(ensured.teamId), clientId, starters.slice());
            const firstPossession = await openSharedPossession(session, 1, '10:00', starters.slice(), 'us');
            const ready = { ...session, currentPossessionId: String(firstPossession.id), currentOffense: 'us' as const };
            setSharedLive(ready);
            sharedLiveRef.current = ready;
            setSharedRole('individual');
            try { window.sessionStorage.setItem(`mybasket:shared-post:${ensured.matchId}`, JSON.stringify({joinCode:ready.joinCode, role:'individual', clientId:sharedClientIdRef.current})); } catch {}
          } catch (e) {
            console.error('Live mutualisé:', e);
            flash('Match créé, mais la session mutualisée n’a pas pu démarrer');
          }
        }

        // Le fichier local sélectionné AVANT la création du projet reçoit
        // maintenant sa clé durable matchId. La fiche joueur retrouvera donc
        // exactement la même vidéo sans nouvelle sélection.
        if (videoProviderRef.current === 'local' && videoFile) {
          void registerLocalVideoForMatch(
            String(ensured.matchId),
            String(ensured.teamId),
            videoFile,
          );
        }
      } else {
        setLiveMatch(null, null);
        flash('Le match démarre, mais la sauvegarde projet Supabase est indisponible : ' + ensured.error);
      }
    } catch (error) {
      console.error('Création projet LiveStat:', error);
      setLiveMatch(null, null);
      flash('Le match démarre en local — sauvegarde projet à vérifier');
    } finally {
      setProjectBusy(false);
    }

    setScreen('live');

    const mustOpenInitialSync =
      openVideoSyncAfterStartRef.current ||
      (
        videoProvider !== 'none' &&
        !(videoSyncRef.current.validated ?? videoSyncRef.current.mode !== 'native')
      );

    if (mustOpenInitialSync) {
      openVideoSyncAfterStartRef.current = false;
      window.setTimeout(() => setShowVideoSync(true), 140);
    }
  };

  /* -------- horloge / quart-temps -------- */
  const changeQ = (d: number) => {
    if (sharedFollowerRef.current) { flash('Période pilotée par LiveStats individuel'); return; }
    const nq = Math.max(1, q + d);
    if (codingMode === 'live' && d > 0) {
      const raw = getRawCodingTime();
      if (raw != null) {
        const prev = videoSyncRef.current;
        setVideoSync({
          ...prev,
          periodMarkers: {
            ...(prev.periodMarkers ?? {}),
            [String(q)]: { ...(prev.periodMarkers?.[String(q)] ?? {}), sourceEnd: raw },
            [String(nq)]: { ...(prev.periodMarkers?.[String(nq)] ?? {}), sourceStart: raw },
          },
        });
      }
    }
    setQ(nq); setPerQ((p) => (p[nq] ? p : { ...p, [nq]: { us: 0, them: 0 } }));
    setSecs(periodDuration(nq)); setRunning(false); setDraft(emptyDraft()); setStage('context');
  };

  /* -------- enregistrement (auto, sans validation) -------- */
  const commit = (d: Draft) => {
    if (sharedFollowerRef.current) {
      const shared = sharedLiveRef.current;
      if (!shared || !shared.currentPossessionId) { flash('Attends une possession ouverte par LiveStats individuel'); return; }
      if (!d.tempsFort && !d.systemeJeu && !d.coverage) { flash('Choisis un système ou un temps fort à marquer'); return; }
      const stamp = stampVideo();
      const marker = { ...emptyDraft(), context: shared.currentOffense === 'us' ? 'attaque' : shared.currentOffense === 'them' ? 'defense' : d.context, systemeJeu: d.systemeJeu,
        tempsFort: d.tempsFort, coverage: d.coverage, actionType: 'marqueur',
        id: `marker_${sharedClientIdRef.current}_${typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : uid()}`,
        q: shared.currentPeriod, clock: shared.currentClock, lineup: shared.currentLineup.slice(), ...stamp,
        liveSessionId: shared.id, possessionId: shared.currentPossessionId, codingSource: 'collective' as const,
        systemeSlot: d.systemeJeu || null, systemeId: (systemMapping[d.systemeJeu] as string | undefined) ?? null,
        systemeName: systemForSlot(d.systemeJeu)?.title ?? null, playbookId: playbookId || null,
      };
      try { queueSharedMarker({matchId: shared.matchId, teamId: shared.teamId, action: marker}); }
      catch { flash('Stockage local indisponible : marqueur non enregistré, réessaie'); return; }
      setActions(arr => [...arr, marker as StatA]);
      void flushSharedMarkers(shared.id);
      setDraft({...emptyDraft(), context: d.context}); setStage(stageAfterContext(d.context));
      flash(window.navigator.onLine ? 'Marqueur ajouté' : 'Marqueur gardé sur cet appareil · en attente du réseau');
      return;
    }
    const vstamp = stampVideo();
    // Filet : si le début de période n'a pas été posé via le chrono, on utilise
    // le premier événement de cette période comme ancre source approximative.
    if (videoSyncRef.current.periodMarkers?.[String(q)]?.sourceStart == null && vstamp.videoTime != null) {
      markPeriodSourceStart(q, q === 1 ? 0 : vstamp.videoTime);
    }
    possessionEndOverrideRef.current = null;
    // AJOUT §2/§6/§7 · on fige sur l'action les infos système + possession + playbook,
    // pour qu'elles soient identiques partout (state, Supabase, exports, project_state).
    const mappedSys = systemForSlot(d.systemeJeu);
    const configuredSys = (codingDb ?? []).find((row) => row.category === 'system' && row.key === d.systemeJeu);
    const enrich: Partial<StatA> = {
      playbookId: playbookId || null,
      systemeSlot: d.systemeJeu || null,
      systemeId: (systemMapping[d.systemeJeu] as string | undefined) ?? null,
      systemeName: mappedSys?.title
        ?? configuredSys?.label
        ?? (SYSTEMES_JEU.find((s) => s.id === d.systemeJeu)?.label ?? null),
      possessionStart: possessionStartRef.current ?? vstamp.clipStart ?? null,
      possessionEnd: vstamp.clipEnd ?? null,
    };
    const editingOriginal = editingActionRef.current;
    const a: StatA = editingOriginal
      ? {
          ...editingOriginal,
          ...d,
          ...enrich,
          // Une correction change les tags/statistiques, jamais l'identité ni
          // les bornes du clip déjà décodé.
          id: editingOriginal.id,
          clock: editingOriginal.clock,
          q: editingOriginal.q,
          lineup: editingOriginal.lineup,
          videoTime: editingOriginal.videoTime ?? null,
          clipStart: editingOriginal.clipStart ?? null,
          clipEnd: editingOriginal.clipEnd ?? null,
          possessionStart: editingOriginal.possessionStart ?? editingOriginal.clipStart ?? null,
          possessionEnd: editingOriginal.possessionEnd ?? editingOriginal.clipEnd ?? null,
          syncStatus: editingOriginal.syncStatus ?? null,
        }
      : {
          ...d,
          ...enrich,
          id: uid(),
          clock: fmt(secs),
          q,
          lineup: onCourt.slice(),
          ...vstamp,
          // clipStart/clipEnd = clip court commun Temps fort/Joueur/Tir.
          // possessionStart/possessionEnd restent la possession entière (Système).
          clipStart: d.eventClipStart ?? vstamp.clipStart ?? null,
          clipEnd: vstamp.clipEnd ?? null,
        };

    if (editingOriginal) {
      setActions((arr) => arr.map((item) => item.id === a.id ? a : item));
    } else {
      setActions((arr) => [...arr, a]);
    }

    setPerQ((p) => {
      const cur = p[a.q] || { us: 0, them: 0 };
      return { ...p, [a.q]: { us: cur.us + ptsOf(a), them: cur.them + themPtsOf(a) } };
    });
    flash((editingOriginal ? 'Corrigé : ' : 'Enregistré : ') + describe(a, find).t);

    /* --- Écriture TEMPS RÉEL (non bloquante) : match_actions + boxscore ---
       Le state React se met à jour de façon asynchrone : on calcule donc
       localement le prochain jeu d'actions et le prochain perQ pour écrire des
       valeurs à jour, sans attendre le render. En cas d'erreur Supabase, le
       live continue en local (localStorage + export CSV/JSON restent le filet). */
    const matchId = liveMatchIdRef.current;
    const teamId = liveTeamIdRef.current;
    if (matchId && teamId) {
      persistLiveAction({
        matchId, teamId,
        action: {
          id: a.id, q: a.q, clock: a.clock, lineup: a.lineup,
          liveSessionId: sharedLiveRef.current?.id ?? null,
          possessionId: sharedLiveRef.current?.currentPossessionId ?? null,
          codingSource: codingMode === 'live-individual' ? 'individual' : codingMode === 'live' ? 'collective' : 'post',
          context: a.context, inbound: a.inbound, tempsFort: a.tempsFort,
          coverage: a.coverage, playerId: a.playerId,
          // AJOUT · système joué (valeurs figées au commit, cohérentes partout)
          systemeSlot: a.systemeSlot ?? null,
          systemeId: a.systemeId ?? null,
          systemeName: a.systemeName ?? null,
          playbookId: a.playbookId ?? null,
          possessionStart: a.possessionStart ?? a.clipStart ?? null,
          possessionEnd: a.possessionEnd ?? a.clipEnd ?? null,
          // AJOUT §12 · joueur adverse (tir concédé)
          opponentPlayerId: a.opponentPlayerId ?? null,
          opponentPlayerName: a.opponentPlayerName ?? null,
          opponentPlayerNumber: a.opponentPlayerNumber ?? null,
          evaluation: a.evaluation ?? null,
          actionType: a.actionType, shotType: a.shotType, shotResult: a.shotResult,
          specialCase: a.specialCase, ftAttempts: a.ftAttempts, ftMade: a.ftMade,
          ftResults: a.ftResults, reboundType: a.reboundType,
          reboundPlayerId: a.reboundPlayerId, assist: a.assist,
          assistPlayerId: a.assistPlayerId, foulOutcome: a.foulOutcome,
          zone: a.zone ?? null,
          courtX: a.courtX ?? null, courtY: a.courtY ?? null,
          videoTime: a.videoTime ?? null, clipStart: a.clipStart ?? null,
          clipEnd: a.clipEnd ?? null, syncStatus: a.syncStatus ?? null,
        },
      }).catch(() => {});

      const nextActions = editingOriginal
        ? actions.map((item) => item.id === a.id ? a : item)
        : [...actions, a];
      const cur = perQ[a.q] || { us: 0, them: 0 };
      const nextPerQ = { ...perQ, [a.q]: { us: cur.us + ptsOf(a), them: cur.them + themPtsOf(a) } };
      syncLiveAggregates(nextActions, onCourt, nextPerQ);
    }

    // LF technique saisi depuis le panneau Live : c'est une interruption du codage
    // courant, pas une nouvelle possession. Après l'enregistrement du LF, on restaure
    // exactement le draft, l'étape et l'historique précédents.
    if (!editingOriginal && a.actionType === 'faute-technique' && technicalFtReturnRef.current) {
      const snap = technicalFtReturnRef.current;
      technicalFtReturnRef.current = null;
      setShowTechnicalFtChoice(false);
      setDraft(snap.draft);
      setStageHistory(snap.history);
      setStage(snap.stage);
      if (snap.wasRunning) {
        if (hasVideoLoaded()) playVideo();
        setRunning(true);
      }
      return;
    }

    // Une correction historique ne doit jamais modifier la possession LIVE
    // courante. On enregistre la nouvelle version puis on revient au choix
    // Attaque / Défense.
    if (editingOriginal) {
      editingActionRef.current = null;
      setDraft(emptyDraft());
      setStageHistory([]);
      setStage('context');
      return;
    }

    const defensiveUnsportsmanlike =
      a.specialCase === 'unsportsmanlike-committed' ||
      a.specialCase === 'unsportsmanlike-committed-2pts+1lf' ||
      a.specialCase === 'unsportsmanlike-committed-3pts+1lf';
    let next: Ctx, inbound = false;
    if (a.specialCase === 'unsportsmanlike' || a.specialCase === 'unsportsmanlike-2pts+1lf' || a.specialCase === 'unsportsmanlike-3pts+1lf') {
      // Faute antisportive provoquée : réparation pour nous + possession pour nous.
      next = 'attaque';
      inbound = true;
    }
    else if (defensiveUnsportsmanlike) {
      // Faute antisportive commise : réparation adverse + possession adverse.
      next = 'defense';
      inbound = false;
    }
    else if (a.actionType === 'faute-technique') {
      // FIBA : le LF technique ne change pas à lui seul la possession en cours.
      next = a.context;
    }
    else if (a.actionType === 'touche' && a.reboundType) {
      next = reboundNext(a.context, a.reboundType);
      inbound = a.reboundType === 'touche-pour';
    }
    else if (a.actionType === 'touche') {
      // Touche en ATTAQUE : ballon pour nous.
      // Touche en DÉFENSE : l'adversaire garde la balle, on repart au Temps fort.
      next = a.context === 'defense' ? 'defense' : 'attaque';
    }
    else if (a.reboundType === 'touche-pour') { next = 'attaque'; inbound = true; }
    else if (a.reboundType) next = reboundNext(reboundContext(a), a.reboundType);
    // Faute au rebond après un tir manqué.
    // La faute reste une conséquence du tir afin de conserver le tir raté dans
    // l'action codée, mais elle décide explicitement de la possession suivante.
    else if (a.foulOutcome === 'rebound-foul-committed') {
      // Attaque + faute commise -> Défense
      // Défense + faute commise -> reste Défense
      next = 'defense';
    }
    else if (a.foulOutcome === 'rebound-foul-drawn') {
      // Attaque + faute provoquée -> reste Attaque
      // Après les LF pour nous, un dernier lancer marqué donne la balle à l’adversaire.
      if (isDefensiveShotFoulDrawn(a) && a.ftAttempts > 0) next = 'defense';
      else { next = 'attaque'; inbound = isDefensiveShotFoulDrawn(a); }
    }
    // Une faute offensive donne la balle à l’adversaire, y compris via « Touche ».
    else if (a.actionType === 'faute-commise' && a.context === 'attaque') next = 'defense';
    else if (a.foulOutcome === 'touche') { if (a.context === 'defense') next = 'defense'; else { next = 'attaque'; inbound = true; } }
    else if (a.actionType === 'faute-commise' && a.context === 'defense') next = 'attaque';
    else next = POSS(a.context);
    const fresh = emptyDraft(); fresh.context = next;
    // Live collectif : RO / touche conservée = nouvelle ATTAQUE mais même POSSESSION.
    const samePossession = codingMode === 'live' && (
      (a.context === 'attaque' && (a.reboundType === 'off' || a.reboundType === 'touche-pour')) ||
      (a.context === 'defense' && !isDefensiveShotFoulDrawn(a) && (a.reboundType === 'off' || a.reboundType === 'touche-contre')) ||
      (a.context === next && (
        a.foulOutcome === 'touche' ||
        a.foulOutcome === 'rebound-foul-committed' ||
        (a.foulOutcome === 'rebound-foul-drawn' && !isDefensiveShotFoulDrawn(a)) ||
        a.specialCase === 'unsportsmanlike' ||
        a.specialCase === 'unsportsmanlike-2pts+1lf' ||
        a.specialCase === 'unsportsmanlike-3pts+1lf' ||
        a.specialCase === 'unsportsmanlike-committed' ||
        a.specialCase === 'unsportsmanlike-committed-2pts+1lf' ||
        a.specialCase === 'unsportsmanlike-committed-3pts+1lf'
      ))
    );
    if (!samePossession) {
      possessionStartRef.current = getRawCodingTime();
      const shared = sharedLiveRef.current;
      if (shared && codingMode === 'live-individual') {
        void openSharedPossession(shared, q, fmt(secs), onCourt.slice(), next === 'attaque' ? 'us' : 'them')
          .then((pos:any) => {
            const updated = { ...sharedLiveRef.current!, currentPossessionId: String(pos.id), currentPeriod: q, currentClock: fmt(secs), currentLineup: onCourt.slice() };
            sharedLiveRef.current = updated; setSharedLive(updated);
          })
          .catch((e:any)=>console.warn('Nouvelle possession mutualisée:',e));
      }
    }
    setDraft(fresh);

    // Routage verrouillé après lancers francs adverses :
    // si le dernier LF est marqué en DÉFENSE, la possession bascule en ATTAQUE
    // et on repart TOUJOURS par SYSTÈME (Live collectif + Après match/vidéo).
    // Le Live individuel conserve son propre chemin joueur/résultat.
    const defensiveFtFinishedMade =
      a.context === 'defense' &&
      a.shotType === 'LF' &&
      (a.ftResults?.length || 0) > 0 &&
      a.ftResults[a.ftResults.length - 1] === 'made';

    if (defensiveUnsportsmanlike && a.context === 'defense') {
      setStage('temps');
    } else if (codingMode === 'live-individual') {
      setStage(next === 'attaque' ? 'player' : 'result');
    } else if (defensiveFtFinishedMade) {
      setStage('systeme');
    } else {
      setStage(codingMode === 'live'
        ? (next === 'defense' ? 'temps' : 'systeme')
        : (inbound ? 'inbound' : (next === 'defense' ? 'temps' : 'systeme')));
    }
  };

  /* -------- routages LF / passe décisive -------- */
  const afterFT = (d: Draft) => {
    const anyMade = d.ftMade > 0;
    const lastMiss = d.ftResults[d.ftResults.length - 1] === 'miss';
    const isAndOne = isAndOneBasket(d.specialCase);
    if (isDefensiveShotFoulDrawn(d)) {
      if (lastMiss && workflowOn('rebound')) { setDraft(d); setStage('rebound'); }
      else commit(d);
      return;
    }

    if (d.specialCase === 'unsportsmanlike' || d.specialCase === 'unsportsmanlike-2pts+1lf' || d.specialCase === 'unsportsmanlike-3pts+1lf' || d.specialCase === 'unsportsmanlike-committed' || d.specialCase === 'unsportsmanlike-committed-2pts+1lf' || d.specialCase === 'unsportsmanlike-committed-3pts+1lf') {
      commit({ ...d, shotResult: d.specialCase.includes('pts+1lf') ? 'made' : (anyMade ? 'made' : 'missed') });
      return;
    }

    if (d.actionType === 'faute-technique') {
      commit({ ...d, shotResult: anyMade ? 'made' : 'missed' });
      return;
    }

    // Sur un 2+1 / 3+1, le panier est acquis AVANT le LF.
    // Un LF raté ne doit donc jamais transformer le panier en tir raté.
    if (isAndOne) {
      const nd = { ...d, shotResult: 'made' };
      if (lastMiss && workflowOn('rebound')) {
        setDraft(nd);
        setStage('rebound');
      } else {
        commit(nd);
      }
      return;
    }

    if (codingMode === 'live-individual') {
      const nd = { ...d, shotResult: anyMade ? 'made' : 'missed' };
      if (lastMiss && workflowOn('rebound')) { setDraft(nd); setStage('rebound'); }
      else commit(nd);
      return;
    }
    if (codingMode === 'live') {
      const nd = { ...d, shotResult: anyMade ? 'made' : 'missed' };
      if (lastMiss) { setDraft(nd); setStage('rebound'); }
      else commit(nd);
      return;
    }

    const nd = { ...d, shotResult: anyMade ? 'made' : 'missed' };

    if (d.actionType === 'faute-commise') {
      if (lastMiss && workflowOn('rebound')) { setDraft(nd); setStage('rebound'); return; }
      commit(nd);
      return;
    }

    if (d.actionType === 'faute-provoquee') {
      if (anyMade && workflowOn('assist')) { setDraft(nd); setStage('assist'); return; }
      if (lastMiss && workflowOn('rebound')) { setDraft(nd); setStage('rebound'); return; }
      commit(nd);
      return;
    }

    if (lastMiss && workflowOn('rebound')) { setDraft(nd); setStage('rebound'); }
    else commit(nd);
  };

  const afterPD = (d: Draft) => {
    if (isAndOneBasket(d.specialCase)) { setDraft({ ...d, ftAttempts: 1, ftMade: 0, ftResults: [] }); setStage('ft'); return; }
    if (d.actionType === 'faute-provoquee') { const lastMiss = d.ftResults[d.ftResults.length - 1] === 'miss'; if (lastMiss) { setDraft(d); setStage('rebound'); return; } commit(d); return; }
    commit(d);
  };

  /* -------- navigation dynamique du workflow -------- */
  const workflowOn = (key: keyof LiveWorkflowPrefs) => {
    if (isPostLikeCodingMode(codingMode)) return workflowPrefs[key];
    if (codingMode === 'live') {
      if (key === 'system' || key === 'temps' || key === 'zone') return workflowPrefs[key];
      return true;
    }
    if (codingMode === 'live-individual') {
      if (key === 'zone' || key === 'rebound' || key === 'assist') return workflowPrefs[key];
      if (key === 'player') return true;
      return false;
    }
    return true;
  };

  const stageAfterContext = (c: Ctx): string => {
    if (codingMode === 'live-individual') return c === 'defense' ? 'result' : 'player';
    if (c === 'defense') {
      // DÉFENSE : aucun joueur avant de connaître le résultat.
      // Chemin attendu : Temps fort → Résultat → Joueur/Équipe seulement si nécessaire.
      if (workflowOn('temps')) return 'temps';
      return 'result';
    }
    if (workflowOn('system')) return 'systeme';
    if (workflowOn('temps')) return 'temps';
    if (codingMode === 'live') return 'result';
    return workflowOn('player') ? 'player' : 'action';
  };

  const stageAfterSystem = (): string => {
    if (workflowOn('temps')) return 'temps';
    if (codingMode === 'live') return 'result';
    return workflowOn('player') ? 'player' : 'action';
  };

  const stageAfterTemps = (d: Draft): string => {
    // En défense, le temps fort débouche directement sur le résultat.
    if (d.context === 'defense') return 'result';
    if (codingMode === 'live') return 'result';
    if (highlightBaseKey(d.tempsFort) === 'pick_side' || highlightBaseKey(d.tempsFort) === 'pick_top') return 'pick-details';
    return workflowOn('player') ? 'player' : 'action';
  };

  const routePostShot = (d: Draft) => {
    // Post-match et hors ligne : localisation obligatoire.
    // Live : localisation seulement si la Shot chart est activée.
    // Après-match : localisation toujours obligatoire. En LIVE (même hors-ligne),
    // la Shot Chart reste un choix utilisateur via workflowPrefs.zone.
    const forceShotChart = isPostLikeCodingMode(codingMode);
    const wantsLiveShotChart = !isPostLikeCodingMode(codingMode) && workflowOn('zone');
    if (d.shotType !== 'LF' && (forceShotChart || wantsLiveShotChart)) {
      setDraft(d);
      setStage('zone');
      return;
    }
    if (d.shotResult === 'missed' && workflowOn('rebound')) { setDraft(d); setStage('rebound'); return; }
    if (d.context !== 'defense' && d.shotResult === 'made' && workflowOn('assist')) { setDraft(d); setStage('assist'); return; }
    commit(d);
  };

  /* -------- handlers -------- */
  const ctxPick = (c: Ctx) => {
    if (sharedFollowerRef.current && sharedLiveRef.current?.currentOffense && c !== (sharedLiveRef.current.currentOffense === 'us' ? 'attaque' : 'defense')) { flash('La possession est pilotée par LiveStats individuel'); return; }
    if (c === 'defense') markClipEndNow();
    possessionStartRef.current = getRawCodingTime(); // AJOUT · début de possession (temps source)
    setDraft({
      ...draft, context: c, systemeJeu: '', tempsFort: '', coverage: '',
      ...(draft.context !== c ? { playerId: null, pickHandlerId: null, pickRollerId: null, pickCoverageSkipped: false } : {}),
    });
    setStage(stageAfterContext(c));
  };
  const inboundPick = (t: string) => {
    const d = { ...draft, inbound: t };
    if (d.actionType === 'touche') commit(d);
    else { possessionStartRef.current = getRawCodingTime(); setDraft(d); setStage(stageAfterContext(d.context)); } // AJOUT
  };
  const systemePick = (id: string) => {
    // Verrou Live individuel : Système et Temps fort n'appartiennent jamais
    // au parcours individuel, même si une ancienne configuration tente d'y router.
    if (codingMode === 'live-individual') {
      setStage(draft.context === 'defense' ? 'result' : (draft.playerId ? 'result' : 'player'));
      return;
    }
    if (id === 'libre') markClipStartBefore(3);
    setDraft({ ...draft, systemeJeu: id, tempsFort: '', coverage: '' });
    setStage(stageAfterSystem());
  };
  const tempsPick = (id: string) => {
    if (sharedFollowerRef.current) { commit({...draft, tempsFort: id}); return; }
    if (codingMode === 'live-individual') {
      setStage(draft.context === 'defense' ? 'result' : (draft.playerId ? 'result' : 'player'));
      return;
    }
    const now = getRawCodingTime();
    const possessionStart = possessionStartRef.current ?? 0;
    // Convention LiveStats MyBasket :
    // clic utilisateur = événement observé 2 s plus tôt ;
    // clip court = encore 4 s avant cet événement.
    // => début commun = clic - 6 s, borné au début de possession.
    const commonEventStart =
      draft.eventClipStart ??
      (now == null ? null : Math.max(possessionStart, now - 6));
    const d = { ...draft, tempsFort: id, coverage: '', eventClipStart: commonEventStart };
    setDraft(d);
    setStage(stageAfterTemps(d));
  };
  const covPick = (id: string) => {
    const d = { ...draft, coverage: id };
    setDraft(d);
    setStage(d.context === 'defense' ? 'result' : (workflowOn('player') ? 'player' : 'action'));
  };
  const pickHandlerPick = (id: string) => setDraft((current) => ({ ...current, pickHandlerId: id }));
  const pickRollerPick = (id: string) => setDraft((current) => ({ ...current, pickRollerId: id }));
  const pickCoveragePick = (id: string) => setDraft((current) => ({ ...current, coverage: current.coverage === id ? '' : id, pickCoverageSkipped: false }));
  const pickActorPick = (id: string) => {
    const d = { ...draft, playerId: id };
    setDraft(d);
    const shared = sharedLiveRef.current;
    if (shared?.currentPossessionId) {
      void savePickEvent(shared, shared.currentPossessionId, {
        pickType: highlightBaseKey(d.tempsFort),
        handlerId: d.pickHandlerId ?? null,
        rollerId: d.pickRollerId ?? null,
        coverage: d.coverage || null,
        actionPlayerId: id,
      } as any).catch((error:any) => console.warn('Pick mutualisé:', error));
    }
    setStage('result');
  };
  const actionPick = (id: string) => {
  let d = { ...draft, actionType: id };

  if (codingMode === 'live-individual') {
    d = { ...d, context: draft.context || 'attaque' };
    if (id === 'tir') { setDraft(d); setStage('result'); return; }

    // Faute offensive : faute personnelle + balle perdue, puis on passe en défense.
    if (id === 'faute-commise' && d.context === 'attaque') {
      const offensiveFoul = { ...d, foulOutcome: 'offensive' };
      if (!offensiveFoul.playerId) { setDraft(offensiveFoul); setStage('player'); return; }
      commit(offensiveFoul);
      return;
    }

    if (id === 'faute-commise' && d.context === 'defense') { setDraft(d); setStage('player'); return; }

    // En défense, la faute provoquée appartient à un de nos joueurs :
    // on demande donc le joueur avant la suite de faute.
    if (id === 'faute-provoquee' && d.context === 'defense') { setDraft(d); setStage('player'); return; }

    if (id === 'contre') {
      if (d.context === 'attaque') {
        // Contre subi : le joueur offensif est déjà connu. On demande
        // directement ce que devient le ballon sans transformer l'action
        // en contre défensif de notre équipe.
        setDraft(d);
        setStage('rebound');
        return;
      }
      setDraft({ ...d, context: 'defense' });
      setStage('player');
      return;
    }
    if (id === 'interception') { setDraft({ ...d, context:'defense' }); setStage('player'); return; }
    if (id === 'faute-provoquee') { setDraft(d); setStage('faute'); return; }

    // La faute technique est volontairement une action d'équipe :
    // l'écran suivant demande uniquement qui bénéficie du LF.
    if (id === 'faute-technique') { setDraft(d); setStage('faute'); return; }

    commit(d);
    return;
  }

  if (id === 'faute-technique') {
    setDraft(d);
    setStage('faute');
    return;
  }

  if (d.context === "defense") {
    if (id === "tir") {
      setDraft(d);
      setStage("result");
      return;
    }

    if (id === "faute-commise") {
      setDraft(d);
      // Si l’acteur est déjà connu (ex. Pick Handler/Roller), on ouvre directement
      // toutes les réparations de faute. Sinon on demande d’abord le joueur.
      setStage(d.playerId ? "faute" : "player");
      return;
    }

    if (id === "touche") {
      commit(d);
      return;
    }

    if (NEEDS_PLAYER_DEF.includes(id) || CAN_TAG_PLAYER_DEF.includes(id)) {
      setDraft(d);
      setStage("player");
      return;
    }

    commit(d);
    return;
  }

  if (id === "tir") {
    setDraft(d);
    setStage("result");
  } else if (id === "faute-provoquee" || id === "faute-commise") {
    setDraft(d);
    // Les deux types de faute ouvrent toujours le bloc complet : touche, 2/3 LF,
    // 2+1 / 3+1 et antisportive quand elle est proposée.
    setStage(d.playerId ? "faute" : "player");
  } else if (id === "touche") {
    setDraft(d);
    setStage("inbound");
  } else if (id === "contre") {
    // CONTRE subi en attaque : la possession ne bascule pas encore.
    // La conséquence décide : touche = on garde la balle,
    // récupération adverse = passage en défense.
    setDraft(d);
    setStage("rebound");
  } else {
    commit(d);
  }
};
  const playerPick = (id: string) => {
  if (codingMode === 'live-individual') {
    if (draft.actionType) {
      const d = { ...draft, playerId: id };
      // Faute offensive : dès que le joueur est choisi, on valide PF + BP
      // et la possession bascule automatiquement en défense.
      if (draft.actionType === 'faute-commise' && draft.context === 'attaque') {
        commit({ ...d, foulOutcome: 'offensive' });
        return;
      }
      if (draft.actionType === 'faute-commise' || draft.actionType === 'faute-provoquee') { setDraft(d); setStage('faute'); return; }
      if (draft.actionType === 'contre') { setDraft(d); setStage('rebound'); return; }
      commit(d);
      return;
    }
    setDraft({ ...emptyDraft(), playerId: id, context: 'attaque' });
    setStage('result');
    return;
  }
  if (draft.actionType === "faute-commise" || draft.actionType === "faute-provoquee") {
    setDraft({ ...draft, playerId: id });
    setStage("faute");
    return;
  }

  if (
    draft.context === "defense" &&
    (NEEDS_PLAYER_DEF.includes(draft.actionType) ||
      CAN_TAG_PLAYER_DEF.includes(draft.actionType))
  ) {
    const d = { ...draft, playerId: id };

    // CONTRE : on ne valide pas immédiatement.
    // On demande la conséquence : touche = l'adversaire conserve,
    // récupération de notre équipe = passage en attaque.
    if (draft.actionType === "contre") {
      setDraft(d);
      setStage("rebound");
      return;
    }

    commit(d);
    return;
  }

  setDraft({ ...draft, playerId: id });
  setStage("action");
};
  const foulPick = (o: string) => {
    if (o === 'technical-for' || o === 'technical-against') {
      const technicalDraft: Draft = {
        ...draft,
        foulOutcome: o,
        shotType: 'LF',
        shotResult: '',
        specialCase: 'technical',
        ftAttempts: 1,
        ftMade: 0,
        ftResults: [],
        opponentPlayerId: null,
        opponentPlayerName: null,
        opponentPlayerNumber: null,
      };
      setDraft(technicalDraft);
      // Si le LF est pour nous, on attribue d'abord la faute technique
      // à un joueur adverse ou à l'équipe. Si le LF est adverse, cette
      // attribution n'est pas nécessaire.
      setStage('technical-foul-target');
      return;
    }
    if (o === 'us-2plus1' || o === 'us-3plus1' || o === 'us-lf2' || o === 'us-lf3') {
      const andOne = o === 'us-2plus1' || o === 'us-3plus1';
      const isThree = o === 'us-3plus1' || o === 'us-lf3';
      setDraft({ ...draft, foulOutcome:'unsportsmanlike', specialCase:andOne?(isThree?'unsportsmanlike-3pts+1lf':'unsportsmanlike-2pts+1lf'):'unsportsmanlike', shotType:andOne?(isThree?'3PTS':'2PTS'):'LF', shotResult:andOne?'made':'', ftAttempts:andOne?1:(isThree?3:2), ftMade:0, ftResults:[], ...(andOne ? { zone:'', courtX:null, courtY:null, shotRange:isThree?'three' as const:null, assist:null, assistPlayerId:null } : {}) });
      setStage(andOne ? 'zone' : 'ft'); return;
    }
    if (o === 'usc-2plus1' || o === 'usc-3plus1' || o === 'usc-lf2' || o === 'usc-lf3') {
      const andOne = o === 'usc-2plus1' || o === 'usc-3plus1';
      const isThree = o === 'usc-3plus1' || o === 'usc-lf3';
      setDraft({ ...draft, foulOutcome:'unsportsmanlike-committed', specialCase:andOne?(isThree?'unsportsmanlike-committed-3pts+1lf':'unsportsmanlike-committed-2pts+1lf'):'unsportsmanlike-committed', shotType:andOne?(isThree?'3PTS':'2PTS'):'LF', shotResult:andOne?'made':'', ftAttempts:andOne?1:(isThree?3:2), ftMade:0, ftResults:[], ...(andOne ? { zone:'', courtX:null, courtY:null, shotRange:isThree?'three' as const:null, assist:null, assistPlayerId:null } : {}) });
      setStage(andOne ? 'zone' : 'ft'); return;
    }
    if (o === 'touche') { commit({ ...draft, foulOutcome: 'touche' }); return; }
    if (o === '2plus1' || o === '3plus1') {
      const isTwoPlusOne = o === '2plus1';
      setDraft({
        ...draft,
        foulOutcome: 'and-one',
        specialCase: isTwoPlusOne ? '2pts+1lf' : '3pts+1lf',
        // Le panier est DÉJÀ marqué. Le LF qui suit vaut au maximum +1.
        shotType: isTwoPlusOne ? '2PTS' : '3PTS',
        shotResult: 'made',
        ftAttempts: 1,
        ftMade: 0,
        ftResults: [],
        zone: '', courtX: null, courtY: null, shotRange: isTwoPlusOne ? null : 'three',
        assist: null, assistPlayerId: null,
      });
      // Le panier marqué est localisé avant la passe éventuelle et le LF bonus.
      setStage('zone');
      return;
    }
    setDraft({ ...draft, foulOutcome: 'lf', shotType: 'LF', ftAttempts: o === 'lf2' ? 2 : 3, ftResults: [] }); setStage('ft');
  };
  const shotPick = (t: string) => { const d = { ...draft, shotType: t, actionType: 'tir' }; if (t === 'LF') { d.ftAttempts = d.ftAttempts || 2; d.ftResults = []; } setDraft(d); };
  const ftn = (n: number) => setDraft({ ...draft, ftAttempts: n, ftResults: [] });
  const ftSet = (made: boolean) => {
    const res = [...(draft.ftResults || [])]; if (res.length >= draft.ftAttempts) return;
    res.push(made ? 'made' : 'miss');
    const d = { ...draft, ftResults: res };
    if (res.length >= draft.ftAttempts) { d.ftMade = res.filter((r) => r === 'made').length; afterFT(d); } else setDraft(d);
  };
  const quickShotResult = (
    shotType: '2PTS' | '3PTS',
    shotResult: 'made' | 'missed',
    shotRange: 'interior' | 'exterior' | 'three' | null,
  ) => {
    // En attaque Live individuel, aucun tir ne peut être enregistré sans joueur.
    if (codingMode === 'live-individual' && draft.context === 'attaque' && !draft.playerId) {
      setStage('player');
      flash('Choisis d’abord le joueur qui réalise l’action');
      return;
    }
    markClipStartBefore(5);
    const d: Draft = {
      ...draft,
      actionType: 'tir',
      shotType,
      shotResult,
      shotRange,
      zone: '',
      courtX: null,
      courtY: null,
    };
    routePostShot(d);
  };

  const resultPick = (r: string) => {
    if (codingMode === 'live-individual' && draft.context === 'attaque' && !draft.playerId) {
      setStage('player');
      flash('Choisis d’abord le joueur qui réalise l’action');
      return;
    }
    markClipStartBefore(5);
    const d = { ...draft, shotResult: r, actionType: 'tir' };

    if (d.shotType === 'LF') {
      if (r === 'missed' && workflowOn('rebound')) { setDraft(d); setStage('rebound'); }
      else commit(d);
      return;
    }
    routePostShot(d);
  };
  const special = (s: string) => {
    markClipStartBefore(5);
    const d = { ...draft, actionType: 'tir', specialCase: s === '2pts1lf' ? '2pts+1lf' : '3pts+1lf', shotType: s === '2pts1lf' ? '2PTS' : '3PTS', shotResult: 'made', ftAttempts: 1, ftMade: 0, ftResults: [] };
    setDraft({ ...d, zone: '', courtX: null, courtY: null, shotRange: s === '2pts1lf' ? null : 'three', assist: null, assistPlayerId: null });
    setStage('zone');
  };
  const courtClick = (e: MouseEvent<HTMLDivElement>) => {
    if (stage !== 'zone') return;
    const r = (e.currentTarget as HTMLDivElement).getBoundingClientRect();
    const d = { ...draft, courtX: (e.clientX - r.left) / r.width, courtY: (e.clientY - r.top) / r.height };
    if (isAndOneBasket(d.specialCase)) {
      setDraft(d);
      setStage(d.context === 'attaque' ? 'assist' : 'ft');
      return;
    }
    if (d.shotResult === 'missed' && workflowOn('rebound')) { setDraft(d); setStage('rebound'); }
    else if (d.context !== 'defense' && d.shotResult === 'made' && workflowOn('assist')) { setDraft(d); setStage('assist'); }
    else commit(d);
  };

  // V10.8 · sélection par CLIC EXACT sur la shot chart. Écrit shot_zone_id
  // (draft.zone) + court_x/court_y = point réellement cliqué (repère 0..1).
  // Le point alimente ensuite les agrégats de sa zone (tirs pris / réussis / %).
  // Transition INCHANGÉE.
  const zonePick = (zone: { id: string; cx: number; cy: number }, point?: { x: number; y: number }) => {
    if (stage !== 'zone') return;
    const px = point ? point.x : zone.cx;
    const py = point ? point.y : zone.cy;
    const inferredRange: Draft['shotRange'] = draft.shotType === '3PTS'
      ? 'three'
      : ['z1', 'z2', 'z3', 'z4'].includes(zone.id)
        ? 'interior'
        : 'exterior';
    const d = { ...draft, zone: zone.id, courtX: px / 100, courtY: py / 100, shotRange: inferredRange };
    if (isAndOneBasket(d.specialCase)) {
      setDraft(d);
      setStage(d.context === 'attaque' ? 'assist' : 'ft');
      return;
    }
    if (d.context === 'defense') {
      if (d.shotResult === 'missed' && workflowOn('rebound')) { setDraft(d); setStage('rebound'); }
      else commit(d);
      return;
    }
    if (d.shotResult === 'missed' && workflowOn('rebound')) { setDraft(d); setStage('rebound'); }
    else if (d.shotResult === 'made' && workflowOn('assist')) { setDraft(d); setStage('assist'); }
    else commit(d);
  };
  const rebPick = (id: string) => {
    markClipEndNow();
    const d = { ...draft, reboundType: id, reboundPlayerId: null };

    // Après un contre, la conséquence choisie décide seule de la possession :
    // ATTAQUE  + touche               -> reste ATTAQUE
    // ATTAQUE  + récupération adverse -> passe DÉFENSE
    // DÉFENSE  + touche               -> reste DÉFENSE
    // DÉFENSE  + récupération de nous -> passe ATTAQUE
    if (d.actionType === 'contre') {
      commit(d);
      return;
    }

    if (isMyRebound(reboundContext(d), id)) setDraft(d);
    else commit(d);
  };
  const reboundFoulPick = (kind: 'committed' | 'drawn') => {
    markClipEndNow();
    setDraft({
      ...draft,
      reboundType: '',
      reboundPlayerId: null,
      reboundFoulPlayerId: null,
      ...(isDefensiveShotFoulDrawn(draft) ? { ftAttempts: 0, ftMade: 0, ftResults: [] } : {}),
      foulOutcome: kind === 'committed'
        ? 'rebound-foul-committed'
        : 'rebound-foul-drawn',
    });
    setStage('rebound-foul-player');
  };
  const reboundFoulPlayerPick = (id: string) => {
    const next = { ...draft, reboundFoulPlayerId: id };
    if (isDefensiveShotFoulDrawn(next)) { setDraft(next); setStage('rebound-foul-repair'); }
    else commit(next);
  };
  const reboundFoulRepair = (attempts: 0 | 1 | 2 | 3) => {
    const next = { ...draft, ftAttempts: attempts, ftMade: 0, ftResults: [], reboundType: '', reboundPlayerId: null };
    if (!attempts) commit(next);
    else { setDraft(next); setStage('ft'); }
  };
  const rebWho = (id: string) => commit({ ...draft, reboundPlayerId: id });
  const passer = (id: string) => {
    // Filet de sécurité : le marqueur ne peut jamais être crédité de sa propre PD.
    if (id && id === draft.playerId) {
      flash('La passe décisive doit être attribuée à un autre joueur');
      return;
    }
    if (id) afterPD({ ...draft, assist: true, assistPlayerId: id });
    else afterPD({ ...draft, assist: false, assistPlayerId: null });
  };
  const usBtn = (d: number) => { if (sharedFollowerRef.current) return; setPerQ((p) => { const cur = p[q] || { us: 0, them: 0 }; return { ...p, [q]: { ...cur, us: Math.max(0, cur.us + d) } }; }); };
  const themBtn = (d: number) => { if (sharedFollowerRef.current) return; setPerQ((p) => { const cur = p[q] || { us: 0, them: 0 }; return { ...p, [q]: { ...cur, them: Math.max(0, cur.them + d) } }; }); };

  const patchActionPlayers = (actionId: string, patch: { playerId?: string | null; assist?: boolean | null; assistPlayerId?: string | null; reboundPlayerId?: string | null; reboundFoulPlayerId?: string | null }) => {
    if (sharedFollowerRef.current) { flash('Attribution des joueurs pilotée par LiveStats individuel'); return; }
    const current = actions.find((a) => a.id === actionId);
    if (!current) return;
    const updated: StatA = { ...current, ...patch };
    setActions((list) => list.map((a) => a.id === actionId ? updated : a));
    const matchId = liveMatchIdRef.current;
    const tId = liveTeamIdRef.current;
    if (matchId && tId) {
      persistLiveAction({ matchId, teamId: tId, action: updated }).catch(() => {});
      const next = actions.map((a) => a.id === actionId ? updated : a);
      syncLiveAggregates(next, onCourt, perQ);
    }
  };

  const stageForCorrection = (a: Draft) => {
    if (a.foulOutcome === 'rebound-foul-committed' || a.foulOutcome === 'rebound-foul-drawn') return 'rebound-foul-player';
    if (!a.context) return 'context';
    if (a.actionType === 'tir') return a.shotType ? 'result' : 'action';
    if (a.actionType === 'faute-commise' || a.actionType === 'faute-provoquee' || a.actionType === 'faute-technique') return 'faute';
    if (a.actionType === 'touche') return 'inbound';
    if (a.actionType) return 'action';
    if (a.playerId) return 'action';
    if (a.tempsFort) return a.context === 'defense' ? 'result' : 'player';
    return 'temps';
  };

  const historyCorrectionSteps = (a: StatA) => {
    const steps: Array<{ stage: string; label: string; detail: string }> = [
      { stage: 'context', label: 'Attaque / Défense', detail: 'Reprendre depuis le contexte' },
      { stage: 'systeme', label: 'Système de jeu', detail: 'Modifier le système puis continuer' },
      { stage: 'temps', label: 'Temps fort', detail: 'Modifier le temps fort puis continuer' },
      { stage: 'player', label: 'Joueur', detail: 'Modifier le joueur concerné puis continuer' },
      { stage: 'action', label: "Type d’action", detail: "Modifier l’action puis continuer" },
    ];
    if (a.actionType === 'tir') {
      steps.push(
        { stage: 'result', label: 'Résultat du tir', detail: 'Marqué / raté / type de tir' },
        { stage: 'zone', label: 'Zone du tir', detail: 'Modifier la localisation puis terminer' },
        { stage: 'rebound', label: 'Conséquence / rebond', detail: 'Modifier uniquement la fin de l’action' },
      );
    } else if (a.actionType === 'faute-commise' || a.actionType === 'faute-provoquee' || a.actionType === 'faute-technique') {
      steps.push({ stage: 'faute', label: 'Faute / lancers', detail: 'Modifier la suite de la faute puis terminer' });
    } else if (a.actionType === 'touche') {
      steps.push({ stage: 'inbound', label: 'Remise en jeu', detail: 'Modifier la remise en jeu puis terminer' });
    }
    if (a.foulOutcome === 'rebound-foul-committed' || a.foulOutcome === 'rebound-foul-drawn') {
      steps.push({ stage: 'rebound-foul-player', label: 'Joueur sur la faute', detail: 'Modifier le joueur concerné' });
      if (isDefensiveShotFoulDrawn(a)) steps.push({ stage: 'rebound-foul-repair', label: 'Réparation', detail: 'Touche ou lancers francs pour nous' });
    }
    return steps.filter((step, index, all) => all.findIndex((x) => x.stage === step.stage) === index);
  };

  const openHistoryCorrection = (a: StatA) => setHistoryCorrectionAction(a);

  const chooseHistoryCorrectionStart = (stageName: string) => {
    const action = historyCorrectionAction;
    if (!action) return;
    setHistoryCorrectionAction(null);
    beginHistoryCorrection(action, stageName);
  };

  const restoreDraftFromAction = (a: StatA) => {
    setDraft({
      context: a.context,
      systemeJeu: a.systemeJeu || '',
      inbound: a.inbound,
      tempsFort: a.tempsFort,
      coverage: a.coverage,
      playerId: a.playerId,
      actionType: a.actionType,
      shotType: a.shotType,
      shotResult: a.shotResult,
      specialCase: a.specialCase,
      ftAttempts: a.ftAttempts,
      ftMade: a.ftMade,
      ftResults: a.ftResults,
      zone: a.zone,
      courtX: a.courtX,
      courtY: a.courtY,
      reboundType: a.reboundType,
      reboundPlayerId: a.reboundPlayerId,
      reboundFoulPlayerId: a.reboundFoulPlayerId ?? null,
      assist: a.assist,
      assistPlayerId: a.assistPlayerId,
      foulOutcome: a.foulOutcome,
    });

    setStage(stageForCorrection(a));
  };

  const subtractActionFromScore = (a: StatA) => {
    setPerQ((p) => {
      const cur = p[a.q] || { us: 0, them: 0 };

      return {
        ...p,
        [a.q]: {
          us: Math.max(0, cur.us - ptsOf(a)),
          them: Math.max(0, cur.them - themPtsOf(a)),
        },
      };
    });
  };


  const removeAction = (id: string) => {
    if (sharedFollowerRef.current) { flash('Les actions du match se corrigent dans LiveStats individuel'); return; }
    const a = actions.find((x) => x.id === id);
    if (!a) return;

    setActions((arr) => arr.filter((x) => x.id !== id));
    subtractActionFromScore(a);
    flash('Action supprimée de l’historique');

    // Correction TEMPS RÉEL (non bloquante) : retire la ligne + resync boxscore.
    const matchId = liveMatchIdRef.current;
    const teamId = liveTeamIdRef.current;
    if (matchId && teamId) {
      deleteLiveAction({ matchId, clientActionId: a.id }).catch(() => {});
      const nextActions = actions.filter((x) => x.id !== id);
      const cur = perQ[a.q] || { us: 0, them: 0 };
      const nextPerQ = { ...perQ, [a.q]: { us: cur.us - ptsOf(a), them: cur.them - themPtsOf(a) } };
      syncLiveAggregates(nextActions, onCourt, nextPerQ);
    }
  };
  const beginHistoryCorrection = (a: StatA, targetStage: string) => {
    if (sharedFollowerRef.current) { flash('Les actions du match se corrigent dans LiveStats individuel'); return; }
    // Si une autre correction était ouverte, on restitue d'abord son score.
    const previous = editingActionRef.current;
    if (previous && previous.id !== a.id) {
      setPerQ((p) => {
        const cur = p[previous.q] || { us: 0, them: 0 };
        return {
          ...p,
          [previous.q]: {
            us: cur.us + ptsOf(previous),
            them: cur.them + themPtsOf(previous),
          },
        };
      });
    }

    editingActionRef.current = a;
    subtractActionFromScore(a);
    restoreDraftFromAction(a);
    setStageHistory([]);
    setStage(targetStage);
    setEvtSel(null);
    setShowHistoryPanel(false);
    setShowTimelinePanel(false);
    setWorkTab('coding');
    flash('Correction ouverte · reclique le bon choix');
  };

  const resetDraft = () => {
    // ÉCHAP pendant une correction = annuler la correction et restituer le score
    // d'origine, puisque l'action historique n'a pas encore été remplacée.
    const editingOriginal = editingActionRef.current;
    if (editingOriginal) {
      setPerQ((p) => {
        const cur = p[editingOriginal.q] || { us: 0, them: 0 };
        return {
          ...p,
          [editingOriginal.q]: {
            us: cur.us + ptsOf(editingOriginal),
            them: cur.them + themPtsOf(editingOriginal),
          },
        };
      });
      editingActionRef.current = null;
    }

    setDraft(emptyDraft());
    setStageHistory([]);

    // Reset complet de la navigation : Échap = toujours écran initial
    // ATTAQUE / DÉFENSE, sans possibilité qu'un ancien stage soit réinjecté.
    previousStageRef.current = 'context';
    backNavigationRef.current = true;
    setStage('context');

    setEvtSel(null);
    setShowHistoryPanel(false);
    setShowTimelinePanel(false);
    setWorkTab('coding');

    // Retire également le focus d'un champ/bouton qui aurait consommé Échap.
    if (typeof document !== 'undefined') {
      (document.activeElement as HTMLElement | null)?.blur?.();
    }
  };

  const swap = (outId: string) => {
    if (sharedFollowerRef.current) { flash('Changements pilotés par LiveStats individuel'); return; }
    if (!subSel) {
      flash('Choisis un remplaçant');
      return;
    }

    setOnCourt((arr) => arr.map((x) => (x === outId ? subSel : x)));
    setSubSel(null);
    flash('Changement effectué');
  };

  const finishMatch = async () => {
    if (sharedFollowerRef.current) { flash('Fin de match pilotée par LiveStats individuel'); return; }
    if (!actions.length) {
      flash('Aucune action à enregistrer');
      return;
    }

    if (saving) return;

    const selectedTeam =
      teams.find((team) => team.id === activeTeamId) ||
      teams.find((team) => team.id === teamId) ||
      teams.find((team) => team.name === teamName);

    const realTeamId = String(selectedTeam?.id || activeTeamId || teamId || '').trim();

    console.log('DEBUG TEAMS =', teams);
    console.log('DEBUG ACTIVE TEAM ID =', activeTeamId);
    console.log('DEBUG TEAM ID STATE =', teamId);
    console.log('DEBUG TEAM NAME STATE =', teamName);
    console.log('DEBUG SELECTED TEAM =', selectedTeam);
    console.log('DEBUG REAL TEAM ID =', realTeamId);
    console.log('DEBUG IS UUID =', isSupabaseUuid(realTeamId));

    if (!isSupabaseUuid(realTeamId)) {
      flash(
        "Impossible d’enregistrer : choisis une vraie équipe Supabase avant de terminer le match."
      );
      setScreen('box');
      return;
    }

    const ok = window.confirm(
      "Terminer le match et l'enregistrer dans les stats de l'équipe ?"
    );

    if (!ok) return;

    setSaving(true);

    try {
      const playedIds = new Set<string>();

      actions.forEach((action) => {
        (action.lineup || []).forEach((id) => playedIds.add(id));
      });

      onCourt.forEach((id) => playedIds.add(id));

      const box = computeBox(actions, roster);
      const byId: Record<string, any> = {};

      box.forEach((line: any) => {
        byId[line.p.id] = line;
      });

      const lines = roster.map((player) => {
        const line = byId[player.id] || {};

        return {
          playerId: player.id,
          present: playedIds.has(player.id),
          minutesSeconds: minutesByPlayer[player.id] || 0,
          p2m: line.p2m || 0,
          p2a: line.p2a || 0,
          p3m: line.p3m || 0,
          p3a: line.p3a || 0,
          ftm: line.ftm || 0,
          fta: line.fta || 0,
          offReb: line.offReb || 0,
          defReb: line.defReb || 0,
          ast: line.ast || 0,
          stl: line.stl || 0,
          blk: line.blk || 0,
          to: line.to || 0,
          pf: line.pf || 0,
        };
      });

      const us = sumPerQ('us');
      const them = sumPerQ('them');
      const result: 'V' | 'N' | 'D' = us > them ? 'V' : us < them ? 'D' : 'N';

      console.log('TEAM ID ENVOYÉ =', realTeamId);
      console.log('TEAM NAME =', selectedTeam?.name || teamName);
      console.log('ROSTER =', roster);
      console.log('LINES =', lines);
      console.log('ACTIONS =', actions);

      const payload = {
        teamId: realTeamId,
        opponent: opponent || 'Adversaire',
        date,
        us,
        them,
        result,
        perQ,
        lines,
        actions,
        projectState: buildProjectState(),
        home,
        matchCategory: matchType === 'league' ? 'championship' : matchType,
      } as any;

      // Le match a été alimenté en TEMPS RÉEL : finishMatch FINALISE (score
      // final + statut 'finished' + boxscore), il ne recrée pas tout. Si aucun
      // match live n'a pu être créé au démarrage (ex. ensureLiveMatch échoué),
      // on retombe sur saveLiveMatch (filet : écriture complète en une fois).
      const activeMatchId = liveMatchIdRef.current;
      const activeTeamForWrite = liveTeamIdRef.current || realTeamId;

      if (projectSaveRef.current) window.clearTimeout(projectSaveRef.current);
      await projectWriteRef.current;
      const res = activeMatchId && !activeMatchId.startsWith('local_')
        ? await finalizeLiveMatch({ matchId: activeMatchId, teamId: activeTeamForWrite, payload })
        : await saveLiveMatch(payload);

      console.log('SAVE RESULT =', res);

      if (res.ok && !String(res.matchId).startsWith('local_')) {
        if (
          pendingDriveFile &&
          !String(res.matchId).startsWith('local_')
        ) {
          try {
            await linkGoogleDriveFileToMatch({
              matchId: String(res.matchId),
              teamId: activeTeamForWrite,
              fileId: pendingDriveFile.id,
            });
          } catch (driveError) {
            console.error('Vidéo Google Drive non liée au match :', driveError);
            flash('Match enregistré, liaison Google Drive à vérifier');
          }
        }

        flash('Match enregistré ✓');
        setLiveMatch(String(res.matchId), activeTeamForWrite);
        setProjectSaveNotice({ failed: false, message: 'Match terminé et enregistré dans l’historique.' });
        setScreen('box');
      } else {
        console.error('finalize/saveLiveMatch a renvoyé une erreur:', res.ok ? res.warning : res.error);
        setProjectSaveNotice({ failed: true, message: res.ok ? 'Le match reste ouvert. L’historique n’a pas confirmé sa sauvegarde.' : res.error });
        flash('Enregistrement échoué — utilise ⬇ CSV / JSON pour exporter');
        setScreen('box');
      }
    } catch (error: any) {
      const msg =
        error?.message ||
        error?.error_description ||
        error?.details ||
        error?.hint ||
        error?.code ||
        (typeof error === 'string' ? error : JSON.stringify(error));

      console.error('Erreur finishMatch:', msg, error);
      flash('Erreur : ' + (msg || 'enregistrement') + ' — exporte via ⬇ CSV / JSON');
      setScreen('box');
    } finally {
      setSaving(false);
    }
  };

  /* -------- export du match (CSV + JSON, indépendant de Supabase) -------- */
  const triggerDownload = (filename: string, content: string, mime: string) => {
    try {
      const blob = new Blob([content], { type: mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      console.error('Export download error:', e);
      flash('Export impossible sur ce navigateur');
    }
  };


  const exportMatchCSV = () => {
    if (!actions.length) { flash('Aucune action à exporter'); return; }
    const box = computeBox(actions, roster);
    const ptsOfLine = (l: any) => l.p2m * 2 + l.p3m * 3 + l.ftm;
    const us = sumPerQ('us');
    const them = sumPerQ('them');

    const lines: string[] = [];
    lines.push(`Équipe;${teamName}`);
    lines.push(`Adversaire;${opponent || 'Adversaire'}`);
    lines.push(`Date;${date}`);
    lines.push(`Lieu;${home ? 'Domicile' : 'Extérieur'}`);
    lines.push(`Score;${us}-${them}`);
    Object.keys(perQ).forEach((k) => lines.push(`${periodLabel(+k)};${perQ[+k].us}-${perQ[+k].them}`));
    lines.push('');
    lines.push(['Num', 'Joueur', 'MIN', 'PTS', '2PTM', '2PTA', '3PTM', '3PTA', 'LFM', 'LFA', 'RO', 'RD', 'RT', 'PD', 'INT', 'CT', 'BP', 'F'].join(';'));
    box.forEach((l: any) => {
      lines.push([
        l.p.num, l.p.name, fmt(minutesByPlayer[l.p.id] || 0), ptsOfLine(l), l.p2m, l.p2a, l.p3m, l.p3a, l.ftm, l.fta,
        l.offReb || 0, l.defReb || 0, (l.offReb || 0) + (l.defReb || 0),
        l.ast, l.stl, l.blk, l.to, l.pf,
      ].join(';'));
    });

    triggerDownload(
      `stats_${safeName(teamName)}_vs_${safeName(opponent)}_${date}.csv`,
      '\uFEFF' + lines.join('\r\n') + '\r\n\r\n' + actionsCSV(),
      'text/csv;charset=utf-8;',
    );
    flash('Export CSV téléchargé ✓');
  };

  // AJOUT §2 · feuille détaillée des actions (système, temps fort, zone, adversaire).
  const actionsCSV = (): string => {
    const rows: string[] = [];
    rows.push(['QT', 'Chrono', 'Contexte', 'Système', 'SystèmeSlot', 'TempsFort', 'Joueur',
      'Action', 'TypeTir', 'Résultat', 'Zone', 'CourtX', 'CourtY',
      'JoueurAdverse', 'NumAdverse', 'PossStart', 'PossEnd', 'ClipStart', 'ClipEnd'].join(';'));
    actions.forEach((a) => {
      const p = find(a.playerId);
      rows.push([
        periodLabel(a.q), a.clock, a.context,
        a.systemeName || a.systemeSlot || a.systemeJeu || '', a.systemeSlot || a.systemeJeu || '',
        tags.label(a.tempsFort) || a.tempsFort || '',
        p ? `#${p.num} ${p.name}` : '',
        a.actionType || '', a.shotType || '', a.shotResult || '', a.zone || '',
        a.courtX ?? '', a.courtY ?? '',
        a.opponentPlayerName || '', a.opponentPlayerNumber || '',
        a.possessionStart ?? '', a.possessionEnd ?? '', a.clipStart ?? '', a.clipEnd ?? '',
      ].join(';'));
    });
    return rows.join('\r\n');
  };

  const exportMatchJSON = () => {
    if (!actions.length) { flash('Aucune action à exporter'); return; }
    const us = sumPerQ('us');
    const them = sumPerQ('them');
    const payload = {
      format: 'mybasket-livestat-project',
      version: 2,
      codingMode,
      sourceClock: { type: 'match-elapsed-seconds', matchStart: 0 },
      teamId: activeTeamId || teamId,
      teamName,
      opponent: opponent || 'Adversaire',
      date,
      matchType,
      home,
      q,
      secs,
      onCourt,
      matchPlayerIds,
      starters,
      matchJerseyNumbers,
      score: { us, them },
      perQ,
      minutesByPlayer,
      box: computeBox(actions, roster),
      actions,
      videoSync: videoSyncRef.current,
      lastVideoTime: hasVideoLoaded() ? getCurrentVideoTime() : lastProjectVideoTimeRef.current,
      projectState: buildProjectState(),
      exportedAt: new Date().toISOString(),
    };
    triggerDownload(
      `${safeName(teamName)}_vs_${safeName(opponent || 'Adversaire')}_${date}.mybasket`,
      JSON.stringify(payload, null, 2),
      'application/json',
    );
    flash('Projet MyBasket exporté ✓');
  };

  const currentMatchPdfData = (): LiveMatchPdfData => ({
    actions, roster, activeTeam: teams.find(team => team.id === (activeTeamId || teamId)),
    us: sumPerQ('us'), them: sumPerQ('them'), perQ, opponent, teamName, date, home, matchType,
    codingMode, minutesByPlayer, labelHighlight: tags.label,
  });

  const exportMatchBoxscore = async () => {
    try {
      await renderLiveBoxscore(currentMatchPdfData());
    } catch (error) {
      console.error('Box-score PDF:', error);
      flash('Impossible de générer le box-score PDF');
    }
  };

  const exportMatchReportPDF = async (analysisInput = '', playerAnalysisInput = '') => {
    if (!actions.length) { flash('Aucune donnée pour générer le rapport'); return; }
    try {
      await renderLiveMatchReport({
        ...currentMatchPdfData(), reportAnalysis: analysisInput.trim(),
        reportPlayerAnalysisText: playerAnalysisInput.trim(),
      });
      flash('Rapport PDF téléchargé ✓');
    } catch (error) {
      console.error('Rapport PDF:', error);
      flash('Impossible de générer le rapport PDF');
    }
  };

  const importLiveSourceFile = async (file: File | null) => {
    if (!file) return;
    try {
      const raw = await file.text();
      const data = JSON.parse(raw);
      if (!['mybasket-livestat-source', 'mybasket-livestat-project'].includes(String(data?.format || '')) || !Array.isArray(data?.actions)) {
        flash('Fichier projet LiveStat MyBasket non reconnu');
        return;
      }
      const sourceTeamId = String(data.teamId || '');
      if (sourceTeamId && teams.some((t) => t.id === sourceTeamId)) {
        setTeamId(sourceTeamId);
        setActiveTeamId(sourceTeamId);
      }
      setOpponent(String(data.opponent || ''));
      if (data.date) setDate(String(data.date));
      setMatchType(matchCompetitionType(data.matchType) ?? 'friendly');
      setHome(data.home ?? true);
      if (data.matchJerseyNumbers && typeof data.matchJerseyNumbers === 'object') {
        setMatchJerseyNumbers(data.matchJerseyNumbers);
      }

      const importedMatchPlayerIds = Array.isArray(data.matchPlayerIds)
        ? data.matchPlayerIds.map(String).slice(0, 12)
        : Array.from(new Set([
            ...(Array.isArray(data.playerIds) ? data.playerIds : []),
            ...(Array.isArray(data.onCourt) ? data.onCourt : []),
            ...(Array.isArray(data.actions)
              ? data.actions.flatMap((action: any) => [
                  action.playerId,
                  action.assistPlayerId,
                  ...(Array.isArray(action.lineup) ? action.lineup : []),
                ])
              : []),
          ].filter(Boolean)))
            .map(String)
            .slice(0, 12);

      setMatchPlayerIds(importedMatchPlayerIds);

      if (Array.isArray(data.starters)) {
        setStarters(
          data.starters
            .map(String)
            .filter((id: string) => importedMatchPlayerIds.includes(id))
            .slice(0, 5),
        );
      } else if (Array.isArray(data.onCourt)) {
        setStarters(
          data.onCourt
            .map(String)
            .filter((id: string) => importedMatchPlayerIds.includes(id))
            .slice(0, 5),
        );
      }

      setImportedLiveSource(data);
      setCodingMode('post');
      setVideoSync(normalizeSync(data.videoSync ?? data.projectState ?? data));
      flash(`Source LiveStat importée · ${data.actions.length} actions`);
    } catch (error) {
      console.error('Import LiveStat source:', error);
      flash('Impossible de lire ce fichier source');
    }
  };

  const scoreUs = sumPerQ('us');
  const scoreThem = sumPerQ('them');

  /* ============================ Rendu ============================ */
  if (screen === 'setup') {
    const startersList = starters
      .map((id) => selectedMatchRoster.find((player) => player.id === id))
      .filter((player): player is Player => !!player);
    const videoLabel = videoMode === 'file' ? '📁 Fichier vidéo' : videoMode === 'drive' ? '☁️ Google Drive' : videoMode === 'youtube' ? '▶️ Lien YouTube' : '🏟 Aucune sélection';
    return (
      <div className="ps-root">
        <div id="create-match">
          <header className="cm-head">
            <div className="cm-brand"><div className="cm-logo">📊</div><div><div className="cm-t">PRISE DE STATS</div><div className="cm-s">LIVE STATS PRO</div></div></div>
            <div className="cm-head-r">
              <button className="cm-ghost" type="button" onClick={() => openCodingSettings('workflow')}>⚙ Codification</button>
              <button className="cm-ghost" type="button" onClick={() => { window.location.href = '/management/historique'; }}>↺ Historique des matchs</button>
            </div>
          </header>

          <div className="cm-body">
            {/* Colonne gauche */}
            <div className="cm-left">
              <div className="cm-hero">
                <div className="cm-hero-ic">🏀</div>
                <div>
                  <div className="cm-eyebrow">NOUVEAU MATCH</div>
                  <h1 className="cm-h1">Créer le match</h1>
                  <p className="cm-sub">Configurez les informations du match et sélectionnez votre 5 majeur.</p>
                </div>
              </div>

              <section className="cm-card cm-purpose-card">
                <div className="cm-card-t">🎯 QUE VEUX-TU CODER ?</div>
                <div className="cm-purpose">
                  <button type="button" className={analysisScope === 'coached' ? 'on' : ''} onClick={() => { setAnalysisScope('coached'); selectSetupTeam(coachedTeams[0]?.id || ''); setOpponent(''); }}>
                    <span>🏀</span><b>Mon équipe</b><small>Coder un match de ton équipe.</small>
                  </button>
                  <button type="button" className={analysisScope === 'scout' ? 'on scout' : ''} onClick={() => { setAnalysisScope('scout'); selectSetupTeam(scoutTeams[0]?.id || ''); setOpponent(''); }}>
                    <span>👁️</span><b>Scouting adverse</b><small>Observer une équipe pour préparer un futur match.</small>
                  </button>
                </div>
                {analysisScope === 'scout' && (
                  <div className="cm-scout-empty">{!scoutTeams.length && <>Aucune équipe scoutée. <button type="button" onClick={quickCreateScoutTeam}>＋ Créer ici</button></>}<button type="button" onClick={() => { window.location.href='/mon-compte?tab=equipes&createScout=1'; }}>＋ Importer une équipe LNB</button><button type="button" onClick={() => { window.location.href='/mon-compte?tab=equipes&teamType=scout'; }}>Gérer les équipes scoutées</button></div>
                )}
              </section>

              <section className="cm-card">
                <div className="cm-card-t">⚡ MODE DE CODAGE</div>
                <div className="cm-video">
                  {CODING_MODES.map((mode) => (
                    <div
                      key={mode.id}
                      className={`cm-vid ${codingMode === mode.id ? 'on' : ''}`}
                      onClick={() => { setCodingMode(mode.id); if (mode.id !== 'post' && mode.id !== 'match-review') setImportedLiveSource(null); }}
                    >
                      {codingMode === mode.id && <div className="cm-vid-ck">✓</div>}
                      <div className="cm-vid-ic">{mode.icon}</div>
                      <div className="cm-vid-t">{mode.label}</div>
                      <div className="cm-vid-d">{mode.description}</div>
                      {mode.id === 'match-review' && <div className="cm-vid-note">100 % personnalisable · blocs · boutons · ordre · logique</div>}
                    </div>
                  ))}
                </div>
                {codingMode === 'live-individual' && (
                  <div className="individualLinkBox">
                    <label>Rattacher cette fiche individuelle à un projet collectif (optionnel)</label>
                    <select value={linkedCollectiveProjectId} onChange={(e) => setLinkedCollectiveProjectId(e.target.value)}>
                      <option value="">Aucun projet — fiche autonome</option>
                      {projects.map((pr) => <option key={pr.id} value={pr.id}>vs {pr.opponent} · {pr.date}</option>)}
                    </select>
                  </div>
                )}
                {(codingMode === 'live' || codingMode === 'live-individual') && (
                  <div className="individualLinkBox" style={{marginTop:10}}>
                    <label style={{display:'flex',alignItems:'center',gap:10,fontWeight:800}}>
                      <input type="checkbox" checked={mutualizedLive} onChange={(e)=>setMutualizedLive(e.target.checked)} />
                      MODE MUTUALISÉ · Individuel maître + marqueurs collectifs
                    </label>
                  </div>
                )}
                {(codingMode === 'live' || codingMode === 'live-individual') && (
                  <div className="individualLinkBox" style={{marginTop:8}}>
                    <label>Rejoindre le même match depuis un 2e ordinateur</label>
                    <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
                      <input value={joinLiveCode} onChange={(e)=>setJoinLiveCode(e.target.value.toUpperCase())} placeholder="MB-4821" style={{minWidth:130}} />
                      <select value={sharedRole} onChange={(e)=>setSharedRole(e.target.value as any)}><option value="individual">🏀 Individuel · pilote le match</option><option value="collective">⚡ Collectif · ajoute des marqueurs</option></select>
                      <button type="button" disabled={!joinLiveCode.trim() || projectBusy} onClick={joinMutualizedLive}>↔ Rejoindre</button>
                    </div>
                  </div>
                )}
                {codingMode === 'match-review' ? (
                  <div className="matchReviewConstructorCard">
                    <div className="matchReviewConstructorTop">
                      <div className="matchReviewConstructorIcon">🧱</div>
                      <div>
                        <b>CONSTRUCTEUR · MON MODE</b>
                        <small>Pars d'une page vide et construis exactement ta logique de retour de match.</small>
                      </div>
                      <button type="button" onClick={() => setShowMatchReviewBuilder(true)}>Créer / modifier</button>
                    </div>

                    {codingProfileOwner && <MatchReviewWindowPicker ownerId={codingProfileOwner} />}
                    <div className="matchReviewConstructorGrid">
                      <div><strong>01</strong><b>Blocs</b><span>Place et redimensionne tes blocs : joueurs, shot chart ou blocs personnels.</span></div>
                      <div><strong>02</strong><b>Boutons</b><span>Bouton simple, + / −, compteur, note, choix multiple ou texte.</span></div>
                      <div><strong>03</strong><b>Ordre</b><span>Déplace les blocs sur le tableau et choisis leur taille et leurs colonnes.</span></div>
                      <div><strong>04</strong><b>Logique</b><span>Définis le contenu des boutons, leurs raccourcis et leurs bornes vidéo.</span></div>
                    </div>

                    <p className="matchReviewConstructorNote">Tableau libre sans codage guidé. Sélectionne tes boutons, le joueur et la position de tir, puis enregistre l’action.</p>
                  </div>
                ) : (
                <div className="codingLogicSetup">
                  <div className="codingLogicSetupHead">
                    <div><b>🧩 LOGIQUE DE CODAGE</b><small>Sélectionne une logique déjà enregistrée ou construis-la avant de démarrer.</small></div>
                    <button type="button" onClick={() => openCodingSettings('buttons')}>Gérer mes boutons</button>
                  </div>
                  <div className="codingLogicSetupRow">
                    <select
                      aria-label="Fenêtre de codification"
                      value={selectedCodingProfileId}
                      onChange={e=>selectCodingWindow(e.target.value)}
                    >
                      <option value="">Fenêtre par défaut MyBasket</option>
                      {codingProfiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
                    </select>
                    <button type="button" onClick={() => openCodingSettings('workflow')}>⚙ Modifier le chemin</button>
                  </div>
                  <div className="codingLogicPath">
                    {codingMode === 'live-individual' ? (
                      <>
                        <span>Attaque : Joueur</span><i>→</i><span>Résultat</span>{workflowPrefs.zone && <><i>→</i><span>Shot chart</span></>}{workflowPrefs.rebound && <><i>→</i><span>Rebond si raté</span></>}{workflowPrefs.assist && <><i>→</i><span>PD / Skip si panier</span></>}
                        <em>Défense : Résultat → joueur si faute/INT/contre → conséquence</em>
                      </>
                    ) : (
                      <>
                        <span>Contexte</span>{workflowPrefs.system && <><i>→</i><span>Système</span></>}{workflowPrefs.temps && <><i>→</i><span>Temps fort</span></>}<i>→</i><span>Résultat</span>{isPostLikeCodingMode(codingMode) && <><i>→</i><span>Shot chart obligatoire</span></>}
                      </>
                    )}
                  </div>
                </div>
                )}
                <div className="vid-input" style={{marginTop:10}}>
                  <label className="vid-file">
                    <input type="file" accept="application/json,.json,.mybasket" onChange={(e) => { void importLiveSourceFile(e.target.files?.[0] ?? null); e.currentTarget.value = ''; }} />
                    <span className="vf-btn">⬆ Importer un projet LiveStat</span>
                    <span className="vf-name">{importedLiveSource ? `✓ ${importedLiveSource.actions?.length || 0} actions prêtes à recaler sur la vidéo` : 'Rouvrir un fichier .mybasket ou JSON'}</span>
                  </label>
                </div>
              </section>

              {/* AJOUT · Reprise d'un match en cours (projet brouillon Supabase) */}
              {projects.length > 0 && (
                <section className="cm-card">
                  <div className="cm-card-t">⏸ MATCHS EN COURS <span className="cm-opt">NON TERMINÉS — NON COMPTÉS DANS LES STATS</span></div>
                  <div className="prj-list">
                    {projects.map((pr) => (
                      <div className="prj-row" key={pr.id}>
                        <div className="prj-tx">
                          <b>vs {pr.opponent}</b>
                          <small>{pr.date} · {pr.home ? 'Domicile' : 'Extérieur'} · {pr.us}-{pr.them}</small>
                        </div>
                        <button className="prj-open" disabled={projectBusy} onClick={() => resumeProject(pr.id)}>▶ Continuer le codage</button>
                        <button className="prj-del" disabled={projectBusy} onClick={() => removeProject(pr.id)} title="Supprimer le brouillon">🗑</button>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              <section className="cm-card">
                <div className="cm-card-t">📋 INFORMATIONS DU MATCH</div>
                <div className="cm-form">
                  <label className="cm-field">Date du match
                    <div className="cm-input"><span>📅</span><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div></label>
                  <label className="cm-field">{analysisScope === 'scout' ? 'Équipe observée' : 'Équipe Supabase'}
                    <div className="cm-input"><span>🅧</span>
                      <select value={teamId} onChange={(e) => selectSetupTeam(e.target.value)}>
                        {setupTeams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                      </select>
                    </div>
                    <span className="cm-auto">↳ depuis <b>{analysisScope === 'scout' ? 'Équipes scoutées' : 'Mes équipes'}</b> : joueurs, numéros, postes et photos récupérés automatiquement</span>
                  </label>
                  <label className="cm-field">{analysisScope === 'scout' ? 'Adversaire du match observé' : 'Adversaire'}
                    <div className="cm-input"><input placeholder={analysisScope === 'scout' ? "Équipe affrontée par l'adversaire scouté" : "Nom de l'adversaire"} value={opponent} onChange={(e) => setOpponent(e.target.value)} /></div></label>
                  <label className="cm-field">Type de match
                    <div className="cm-input"><span>🏆</span>
                      <select value={matchType} onChange={(e) => setMatchType(e.target.value as 'friendly' | 'league' | 'cup')}>
                        <option value="friendly">Amical</option>
                        <option value="league">Championnat</option>
                        <option value="cup">Coupe</option>
                      </select>
                    </div>
                  </label>
                  <div className="cm-field">Lieu du match
                    <div className="cm-venue"><button type="button" className={`cm-v ${home ? 'on' : ''}`} onClick={() => setHome(true)}>🏠 DOMICILE</button><button type="button" className={`cm-v ${!home ? 'on' : ''}`} onClick={() => setHome(false)}>🏟 EXTÉRIEUR</button></div></div>
                </div>
              </section>

              {/* L'effectif adverse manuel n'est plus créé ici.
                  En mode scouting, les joueurs proviennent de l'équipe scoutée.
                  oppRoster reste conservé dans l'état pour la compatibilité des anciens projets. */}

              {/* AJOUT · Playbook associé au match + mapping des slots système (§8) */}
              <section className="cm-card">
                <div className="cm-card-t">📕 PLAYBOOK DU MATCH <span className="cm-opt">OPTIONNEL — DONNE LEURS VRAIS NOMS AUX SYSTÈMES</span></div>
                <label className="cm-field">Playbook
                  <div className="cm-input"><span>📕</span>
                    <select value={playbookId} onChange={(e) => setPlaybookId(e.target.value)}>
                      <option value="">Aucun playbook (Système 1…8)</option>
                      {playbooks.map((pb) => <option key={pb.id} value={pb.id}>{pb.title}</option>)}
                    </select>
                  </div>
                </label>

                {playbookId && (
                  playbookSystems.length === 0
                    ? <div className="tip">Ce playbook ne contient aucun système.</div>
                    : (
                      <div className="pbmap">
                        {SYSTEMES_JEU.map((slot) => (
                          <label className="pbmap-row" key={slot.id}>
                            <span className="pbmap-slot">{slot.ic} {slot.label}</span>
                            <select
                              value={systemMapping[slot.id] ?? ''}
                              onChange={(e) => setSystemMapping((m) => ({ ...m, [slot.id]: e.target.value }))}
                            >
                              <option value="">— non utilisé —</option>
                              {systemsForSlot(slot.id).map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
                            </select>
                          </label>
                        ))}
                      </div>
                    )
                )}
              </section>

              <section className="cm-card">
                <div className="cm-card-t">🎥 VIDÉO DU MATCH <span className="cm-opt">OPTIONNEL, MODIFIABLE APRÈS LE MATCH</span></div>
                <div className="cm-video">
                  <div className={`cm-vid ${videoMode === 'later' ? 'on' : ''}`} onClick={() => chooseVideoMode('later')}>{videoMode === 'later' && <div className="cm-vid-ck">✓</div>}<div className="cm-vid-ic">🎥</div><div className="cm-vid-t">Sans vidéo / plus tard</div><div className="cm-vid-d">Coder maintenant, ajouter la vidéo ensuite.</div></div>
                  <div className={`cm-vid ${videoMode === 'file' ? 'on' : ''}`} onClick={() => chooseVideoMode('file')}>{videoMode === 'file' && <div className="cm-vid-ck">✓</div>}<div className="cm-vid-ic">▶</div><div className="cm-vid-t">Fichier vidéo maintenant</div><div className="cm-vid-d">Sélectionner un fichier vidéo sur votre appareil.</div></div>
                  <div className={`cm-vid ${videoMode === 'drive' ? 'on' : ''}`} onClick={() => chooseVideoMode('drive')}>{videoMode === 'drive' && <div className="cm-vid-ck">✓</div>}<div className="cm-vid-ic">☁️</div><div className="cm-vid-t">Google Drive</div><div className="cm-vid-d">Recommandé staff : le match reste accessible aux coachs autorisés.</div></div>
                  <div className={`cm-vid ${videoMode === 'youtube' ? 'on' : ''}`} onClick={() => chooseVideoMode('youtube')}>{videoMode === 'youtube' && <div className="cm-vid-ck">✓</div>}<div className="cm-vid-ic">▶</div><div className="cm-vid-t">Lien YouTube</div><div className="cm-vid-d">Coller l'URL d'une vidéo YouTube.</div></div>
                </div>
                {videoMode === 'file' && (
                  <div className="vid-input">
                    <div className="vid-file">
                      <button type="button" className="vf-btn" onClick={() => void pickLocalVideoSmart()}>
                        📁 Choisir un fichier vidéo
                      </button>
                      <span className="vf-name">{videoFilename || 'Aucun fichier sélectionné'}</span>
                    </div>
                  </div>
                )}
                {videoMode === 'drive' && (
                  <div className="vid-input">
                    <GoogleDriveVideoPicker
                      teamId={String(selTeam?.id || teamId || '')}
                      selectedName={pendingDriveFile?.name || null}
                      className="drive-picker-main-btn"
                      label={pendingDriveFile?.name ? `✓ ${pendingDriveFile.name} · Changer` : "Choisir une vidéo dans Google Drive"}
                      onPicked={onPickGoogleDriveVideo}
                    />
                  </div>
                )}
                {videoMode === 'youtube' && (
                  <div className="vid-input">
                    <input className="vid-yt" placeholder="https://www.youtube.com/watch?v=…" value={youtubeUrl} onChange={(e) => onSetYoutube(e.target.value)} />
                  </div>
                )}
              </section>
            </div>

            {/* Colonne droite : effectif du match + 5 majeur */}
            <div className="cm-right">
              <div className="cm-right-head">
                <div className="cm-5t">
                  🏀 <b>EFFECTIF DU MATCH</b>
                  <span className={`cm-5c ${matchPlayerIds.length >= 5 ? 'ok' : ''}`}>
                    {matchPlayerIds.length} / 12 MAX
                  </span>
                </div>
                <button
                  className="cm-clear-roster"
                  type="button"
                  onClick={() => {
                    setMatchPlayerIds([]);
                    setStarters([]);
                  }}
                  aria-label="Vider l’effectif du match"
                  title="Vider l’effectif du match"
                >
                  🗑
                </button>
              </div>

              <div className="cm-roster-help">
                Coche les joueurs présents sur la feuille de match (12 maximum).
                Les joueurs cochés apparaissent juste dessous, puis tu choisis le 5 majeur parmi eux.
              </div>

              <div className="cm-roster-checklist">
                {setupRoster.map((p) => {
                  const selected = matchPlayerIds.includes(p.id);
                  return (
                    <label key={p.id} className={`cm-roster-line ${selected ? 'on' : ''}`}>
                      <input
                        type="checkbox"
                        checked={selected}
                        onChange={() => toggleMatchPlayer(p.id)}
                      />
                      <span className="cm-roster-line-num">#{matchNumberOf(p)}</span>
                      <span className="cm-roster-line-name">{p.name}</span>
                      <span className="cm-roster-line-pos">{p.pos || '—'}</span>
                    </label>
                  );
                })}
                {setupRoster.length === 0 && (
                  <div className="cm-no-roster">
                    <span className="cnt">Aucun joueur dans cette équipe.</span>
                    {analysisScope === 'scout' && (
                      <button
                        type="button"
                        onClick={() => { window.location.href='/mon-compte?tab=equipes&teamType=scout'; }}
                      >
                        ＋ Ajouter l'effectif scout
                      </button>
                    )}
                  </div>
                )}
              </div>

              {selectedMatchRoster.length > 0 && (
                <div className="cm-selected-roster">
                  <div className="cm-selected-roster-title">
                    <b>Effectif du match</b>
                    <span>{selectedMatchRoster.length} / 12</span>
                  </div>
                  <div className="cm-selected-roster-cards">
                    {selectedMatchRoster.map((p) => {
                      const starter = starters.includes(p.id);
                      return (
                        <article
                          key={p.id}
                          className={`cm-selected-player ${starter ? 'starter' : ''}`}
                          role="button"
                          tabIndex={0}
                          onClick={() => toggleStarter(p.id)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault();
                              toggleStarter(p.id);
                            }
                          }}
                          aria-label={starter ? `Retirer ${p.name} du 5 majeur` : `Ajouter ${p.name} au 5 majeur`}
                          title={starter ? 'Cliquer pour retirer du 5 majeur' : starters.length >= 5 ? 'Le 5 majeur est complet' : 'Cliquer pour ajouter au 5 majeur'}
                        >
                          <span className={`cm-selected-star ${starter ? 'on' : ''}`} aria-hidden="true">
                            {starter ? '★' : ''}
                          </span>
                          <Av p={{ ...p, num: matchNumberOf(p) }} />
                          <div>
                            <b>#{matchNumberOf(p)} {p.name}</b>
                            <small>{starter ? '★ 5 MAJEUR' : (p.pos || 'Banc')}</small>
                          </div>
                          <label className="cm-selected-number" onClick={(event) => event.stopPropagation()}>
                            <span>N°</span>
                            <input
                              type="text"
                              inputMode="numeric"
                              maxLength={2}
                              value={String(matchNumberOf(p))}
                              onChange={(event) => setMatchNumber(p.id, event.target.value)}
                              onFocus={(event) => event.currentTarget.select()}
                              aria-label={`Numéro de maillot du jour de ${p.name}`}
                            />
                          </label>
                          <button
                            type="button"
                            className="cm-selected-remove"
                            onClick={(event) => {
                              event.stopPropagation();
                              toggleMatchPlayer(p.id);
                            }}
                            aria-label={`Retirer ${p.name} du match`}
                            title="Retirer du match"
                          >
                            🗑
                          </button>
                        </article>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="cm-starters-head">
                <div className="cm-5t">
                  ⭐ <b>5 MAJEUR</b>
                  <span className={`cm-5c ${starters.length === 5 ? 'ok' : ''}`}>
                    {starters.length} / 5
                  </span>
                </div>
                <button className="cm-ghost sm" type="button" onClick={() => setStarters([])}>
                  Vider le 5
                </button>
              </div>

              <div className="cm-starting-five-only">
                {startersList.map((p) => (
                  <button
                    type="button"
                    key={p.id}
                    className="cm-five-player"
                    onClick={() => toggleStarter(p.id)}
                    title="Cliquer pour retirer du 5 majeur"
                  >
                    <Av p={{ ...p, num: matchNumberOf(p) }} />
                    <b>#{matchNumberOf(p)}</b>
                    <span>{p.name}</span>
                    <small>★ TITULAIRE</small>
                  </button>
                ))}
                {starters.length === 0 && (
                  <div className="cm-five-empty">Clique directement sur les joueurs de l'effectif du match pour choisir ton 5 majeur.</div>
                )}
                {starters.length > 0 && starters.length < 5 && (
                  <div className="cm-five-empty compact">Encore {5 - starters.length} joueur{5 - starters.length > 1 ? 's' : ''} à choisir.</div>
                )}
              </div>

              <div className={`cm-warn ${canStart ? 'ok' : ''}`}>
                {matchPlayerIds.length < 5
                  ? <><span>⚠</span> Sélectionne au moins 5 joueurs pour ce match.</>
                  : hasDuplicateMatchNumbers
                    ? <><span>⚠</span> Deux joueurs du match ne peuvent pas porter le même numéro.</>
                    : hasInvalidMatchNumbers
                      ? <><span>⚠</span> Les numéros de maillot doivent être compris entre 0 et 99.</>
                      : starters.length === 5
                        ? <><span>✓</span> Effectif prêt : {matchPlayerIds.length} joueurs, dont 5 titulaires.</>
                        : <><span>⚠</span> Choisis maintenant les 5 joueurs qui commencent.</>}
              </div>
            </div>
          </div>

          {/* Résumé + démarrer */}
          <footer className="cm-foot">
            <div className="cm-summary">
              <div className="cm-sum-t">📋 RÉSUMÉ DU MATCH</div>
              <div className="cm-sum-grid">
                <div className="cm-sum"><span className="cm-sum-l">DATE</span><span className="cm-sum-v">{date || '-'}</span></div>
                <div className="cm-sum"><span className="cm-sum-l">ÉQUIPE</span><span className="cm-sum-v">{selTeam?.name || '-'}</span></div>
                <div className="cm-sum"><span className="cm-sum-l">ADVERSAIRE</span><span className="cm-sum-v">{opponent.trim() || '-'}</span></div>
                <div className="cm-sum"><span className="cm-sum-l">LIEU</span><span className="cm-sum-v">{home ? '🏠 DOMICILE' : '🏟 EXTÉRIEUR'}</span></div>
                <div className="cm-sum"><span className="cm-sum-l">VIDÉO</span><span className="cm-sum-v">{videoLabel}</span></div>
                <div className="cm-sum"><span className="cm-sum-l">EFFECTIF MATCH</span><span className="cm-sum-v"><b className="gold">{matchPlayerIds.length} / 12</b> joueurs</span></div>
                <div className="cm-sum"><span className="cm-sum-l">5 MAJEUR</span><span className="cm-sum-v"><b className="gold">{starters.length} / 5</b> sélectionnés</span></div>
              </div>
            </div>
            <div className="cm-start-wrap">
              <button className="cm-start" disabled={!canStart} onClick={startMatch}>▶ Démarrer la saisie</button>
              <div className="cm-start-hint">
                {canStart
                  ? 'Tout est prêt — lancez la saisie'
                  : matchPlayerIds.length < 5
                    ? 'Sélectionne au moins 5 joueurs pour le match'
                    : hasDuplicateMatchNumbers
                      ? 'Corrige les numéros de maillot en double'
                      : starters.length < 5
                        ? 'Complète ton 5 majeur'
                        : 'Renseigne date, équipe et adversaire'}
              </div>
            </div>
            <div className="cm-start-fixed">
              <button className="cm-start cm-start-main" disabled={!canStart} onClick={startMatch}>▶ DÉMARRER LE MATCH</button>
            </div>
          </footer>
        </div>

        {/* Bouton fixe hors footer : toujours visible sur l’écran de création */}
        {!showCodingSettings && !showMatchReviewBuilder && <button
          type="button"
          className="cm-start-fixed-only"
          disabled={!canStart}
          onClick={startMatch}
        >
          ▶ DÉMARRER LE MATCH
        </button>}

        <LiveCodingSettingsModal
          open={showCodingSettings}
          teamId={activeTeamId || teamId}
          initialTab={codingSettingsTab}
          workflow={workflowPrefs}
          onWorkflowChange={setWorkflowPrefs}
          groups={codingSettingsGroups}
          profiles={codingProfiles}
          selectedProfileId={selectedCodingProfileId}
          onSaveProfile={saveCodingProfile}
          onDeleteProfile={deleteCodingProfile}
          onApplyProfile={applyCodingProfile}
          onChanged={() => { setCodingDbNonce((n) => n + 1); tags.reload(); }}
          onClose={() => setShowCodingSettings(false)}
        />
        {showMatchReviewBuilder && codingProfileOwner && (
          <MatchReviewBuilder
                  key={codingProfileOwner}
                  ownerId={codingProfileOwner}
            players={setupRoster.map((player) => ({ id: player.id, name: player.name, num: player.num }))}
            initialEditorOpen
            onSaved={() => { setCodingMode('match-review'); setShowMatchReviewBuilder(false); flash('Fenêtre de Mon mode enregistrée et sélectionnée ✓'); }}
            onLayoutChange={setMatchReviewLayout}
            onClose={() => setShowMatchReviewBuilder(false)}
          />
        )}
        <Style />
      </div>
    );
  }

  const liveCourt = stage === 'zone';
  const navIdx = codingMode === 'live-individual' ? ({ context:0, player:3, result:5, faute:4, ft:5, zone:6, rebound:7, assist:7 } as Record<string, number>)[stage] ?? 0 : STAGE_NAV[stage] ?? 0;

  const activeStageOrder = codingMode === 'live-individual'
    ? ['context', 'player', 'result', 'faute', 'ft', ...(workflowPrefs.zone ? ['zone'] : []), ...(workflowPrefs.rebound ? ['rebound'] : []), ...(workflowPrefs.assist ? ['assist'] : [])]
    : codingMode === 'live'
      ? ['context', ...(workflowPrefs.system ? ['systeme'] : []), ...(workflowPrefs.temps ? ['temps'] : []), 'result', 'ft', 'rebound']
      : ['context', ...(workflowPrefs.system ? ['systeme'] : []), ...(workflowPrefs.temps ? ['temps'] : []), ...(workflowPrefs.coverage ? ['coverage'] : []), ...(workflowPrefs.player ? ['player'] : []), 'action', 'faute', 'result', 'ft', ...(workflowPrefs.zone ? ['zone'] : []), ...(workflowPrefs.rebound ? ['rebound'] : []), ...(workflowPrefs.assist ? ['assist'] : [])];

  const isDefensivePossession = draft.context === 'defense';
  const activeCrumbs = codingMode === 'live-individual'
    ? ['Contexte', isDefensivePossession ? (stage === 'player' ? 'Joueur en défense' : 'Résultat') : 'Joueur / Résultat', ...(workflowPrefs.zone ? ['Shot chart'] : []), ...(workflowPrefs.rebound ? ['Rebond'] : []), ...(!isDefensivePossession && workflowPrefs.assist ? ['PD'] : [])]
    : codingMode === 'live'
      ? ['Contexte', ...(workflowPrefs.system ? ['Système'] : []), ...(workflowPrefs.temps ? ['Temps fort'] : []), 'Résultat']
      : ['Contexte', ...(workflowPrefs.system ? ['Système'] : []), ...(workflowPrefs.temps ? ['Temps fort'] : []), ...(isDefensivePossession ? (stage === 'player' ? ['Joueur en défense'] : []) : (workflowPrefs.player ? ['Joueur'] : [])), ...(!isDefensivePossession || stage === 'action' || stage === 'faute' ? ['Action'] : []), 'Résultat', ...(workflowPrefs.zone ? ['Shot chart'] : []), ...(workflowPrefs.rebound ? ['Rebond'] : []), ...(!isDefensivePossession && workflowPrefs.assist ? ['PD'] : [])];

  const currentCrumbLabel = codingMode === 'live-individual'
    ? (stage === 'context' ? 'Contexte'
      : stage === 'zone' ? 'Shot chart'
        : stage === 'rebound' ? 'Rebond'
          : stage === 'assist' ? 'PD'
            : isDefensivePossession ? (stage === 'player' ? 'Joueur en défense' : 'Résultat') : 'Joueur / Résultat')
    : (stage === 'context' ? 'Contexte'
      : stage === 'systeme' || stage === 'inbound' ? 'Système'
      : stage === 'temps' || stage === 'coverage' ? 'Temps fort'
      : stage === 'player' ? (isDefensivePossession ? 'Joueur en défense' : 'Joueur')
      : stage === 'action' || stage === 'faute' ? 'Action'
      : stage === 'result' || stage === 'ft' ? 'Résultat'
      : stage === 'zone' ? 'Shot chart'
      : stage === 'rebound' ? 'Rebond'
      : stage === 'assist' ? 'PD'
      : activeCrumbs[0]);
  const activeCrumbIndex = Math.max(0, activeCrumbs.indexOf(currentCrumbLabel));

  const goBackStage = () => {
    const previous = stageHistory[stageHistory.length - 1];
    if (!previous) return;
    setStageHistory((current) => current.slice(0, -1));
    backNavigationRef.current = true;
    setStage(previous);
  };

  // Stats live pour les cartes joueurs de la colonne droite
  const liveBox = computeBox(actions, roster) as any[];
  const liveBoxById = new Map<string, any>(liveBox.map((line: any) => [line.p.id, line]));
  const liveLine = (playerId: string) => liveBoxById.get(playerId) || {};
  const livePts = (playerId: string) => {
    const line = liveLine(playerId);
    return (line.p2m || 0) * 2 + (line.p3m || 0) * 3 + (line.ftm || 0);
  };
  const liveAst = (playerId: string) => liveLine(playerId).ast || 0;
  const livePf = (playerId: string) => liveLine(playerId).pf || 0;
  const foulDots = (playerId: string) => (
    <span className="fdots" title={`Fautes : ${livePf(playerId)}/5`}>
      {Array.from({ length: 5 }).map((_, i) => (
        <i key={i} className={i < livePf(playerId) ? 'on' : ''} />
      ))}
    </span>
  );
  const usTeamFouls = actions.filter((a) => a.q === q && a.actionType === 'faute-commise' && a.context === 'defense').length;
  const themTeamFouls = actions.filter((a) => a.q === q && a.actionType === 'faute-provoquee').length;

  // Bloc C · bandeau de resélection de la vidéo locale d'un projet rouvert.
  // Une URL blob: locale ne survit pas au rechargement : si le projet attend une
  // vidéo locale (nom connu) mais que l'URL est vide, on propose de la recharger.
  const needsLocalVideo = !!videoFilename && !videoUrl && videoProvider !== 'youtube';
  const VideoReselectBanner = () => needsLocalVideo ? (
    <div className="vid-reselect">
      <span>🎥 Vidéo requise : <b>{videoFilename}</b></span>
      <button
        type="button"
        className="vid-reselect-btn"
        onClick={() => void reconnectLocalVideo()}
      >
        Retrouver la vidéo
      </button>
    </div>
  ) : null;

  return (
    <div className="ps-root">
      <header className="h">
        <div className="h-l"><div className="h-ic">📊</div><div><div className="h-tt">PRISE DE STATS LIVE</div><div className="h-sub">{screen === 'box' ? 'Box-score' : NAV[navIdx]}</div></div>
          {screen !== 'box' && (
            <div className={`vid-badge ${(videoProvider === 'local' || videoProvider === 'google_drive') ? 'is-local' : videoProvider === 'youtube' ? 'is-yt' : 'is-later'}`}>
              {videoProvider === 'local' ? '🎥 Vidéo locale prête'
                : videoProvider === 'google_drive' ? '☁️ Google Drive lié'
                : videoProvider === 'youtube' ? '▶️ YouTube lié'
                : '⏳ Vidéo à ajouter après match'}
            </div>
          )}
          {screen !== 'box' && videoProvider === 'none' && (
            <div className={`vid-badge ${noVideoMatchClockStarted ? 'is-local' : 'is-later'}`}>
              {noVideoMatchClockStarted
                ? `⏱ Temps réel ${fmt(Math.floor(noVideoElapsedDisplay))}`
                : 'ESPACE = début réel du match'}
            </div>
          )}
        </div>
        <div className={`h-c compactScore ${codingMode === 'live-individual' || codingMode === 'live' ? 'compactOnly' : ''}`}>
          <div className="team"><div className="logo">{teamName.slice(0, 2)}</div><span>{teamName}</span></div>
          <div className="score us">{scoreUs}</div>
          <div className="clockbox">
            <div className="qtag">{periodLabel(q)}</div><div className="clk">{fmt(secs)}</div>
            <div className="clk-ctrl">
              <button className="mini" onClick={() => changeQ(-1)}>◀</button>
              <button className="mini play" onClick={toggleClockAndVideo}>{running ? '⏸' : '▶'}</button>
              <button className="mini" onClick={() => changeQ(1)}>▶</button>
            </div>
          </div>
          <div className="score them"><button className="mini" onClick={() => themBtn(-1)}>–</button><span>{scoreThem}</span><button className="mini" onClick={() => themBtn(1)}>+</button></div>
          <div className="team"><span>{opponent || 'ADVERSAIRE'}</span><div className="logo">{(opponent || 'AD').slice(0, 2).toUpperCase()}</div></div>
        </div>
        <div className="h-r">
          <button
            className={`ghost ${showHistoryPanel ? 'on' : ''}`}
            onClick={() => setShowHistoryPanel((v) => { const opening = !v; if (opening) { inspectionVideoTimeRef.current = getCurrentVideoTime(); pauseVideo(); setRunning(false); } return opening; })}
          >📚 Historique</button>
          <button className={`ghost ${screen === 'box' ? 'on' : ''}`} onClick={() => { if (screen === 'box') { setScreen('live'); return; } inspectionVideoTimeRef.current = getCurrentVideoTime(); pauseVideo(); setRunning(false); setScreen('box'); }}>📊 Box-score</button>
          {screen === 'box' && <button className="ghost on" onClick={() => setShowReportExport(true)}>📄 Rapport PDF</button>}
          <div className="projectMenuWrap">
            <button ref={projectMenuTrigger} aria-expanded={showProjectMenu} aria-controls="live-project-menu" className={`ghost menuDots ${showProjectMenu ? 'on' : ''}`} onClick={() => setShowProjectMenu((v) => !v)} aria-label="Menu projet">•••</button>
            {showProjectMenu && createPortal(
              <div id="live-project-menu" className="projectMenu" style={{ top: projectMenuTop, maxHeight: `calc(100dvh - ${projectMenuTop + 12}px)` }}>
                <button onClick={() => { setShowProjectMenu(false); void saveProjectNow(false); }}>💾 Enregistrer</button>
                <button onClick={() => { setShowProjectMenu(false); void saveProjectNow(true); }}>💾 Enregistrer et fermer</button>
                <div className="projectMenuSep" />
                <button onClick={() => { setShowProjectMenu(false); setVideoMaximized(false); setShowVideoPanel(true); setWorkTab('center'); }}>🎥 Ajouter une vidéo</button>
                {showVideoPanel && <button onClick={() => { setShowProjectMenu(false); setVideoMaximized(false); setShowVideoPanel(false); if (workTab === 'center') setWorkTab('coding'); }}>✕ Masquer la vidéo</button>}
                {showVideoPanel && videoProvider === 'local' && videoUrl && <button onClick={() => { setShowProjectMenu(false); void pickLocalVideoSmart(); }}>📁 Changer la vidéo locale</button>}
                {codingMode === 'live-individual' && (
                  <button onClick={() => { setShowProjectMenu(false); setWorkflowPrefs((current) => ({ ...current, zone: !current.zone })); }}>
                    {workflowPrefs.zone ? '✓ Shot chart Live individuel : activée' : '○ Shot chart Live individuel : désactivée'}
                  </button>
                )}
                {codingMode === 'match-review' && <button onClick={() => { setShowProjectMenu(false); setShowMatchReviewBuilder(true); }}>🧱 Configurer Mon mode</button>}
                {codingMode !== 'match-review' && <button onClick={() => { setShowProjectMenu(false); openCodingSettings('workflow'); }}>⚙ Configurer mon codage</button>}
                <button onClick={() => { setShowProjectMenu(false); setShowMatchInfo(true); }}>ℹ Informations du match</button>
                {codingMode !== 'match-review' && <button onClick={() => { setShowProjectMenu(false); openCodingSettings('buttons'); }}>🧩 Gérer mes boutons</button>}
                <button onClick={() => { setShowProjectMenu(false); setLayoutPreset('video'); }}>🎥 Disposition : vidéo grande</button>
                <div className="layoutToggleRow">
                  <span className={layoutMode === 'balanced' ? 'on' : ''}>Équilibré</span>
                  <button
                    type="button"
                    className={`layoutToggle ${layoutMode === 'coding' ? 'coding' : ''}`}
                    onClick={() => setLayoutPreset(layoutMode === 'balanced' ? 'coding' : 'balanced')}
                    aria-label="Basculer entre disposition équilibrée et codage grand"
                  >
                    <i />
                  </button>
                  <span className={layoutMode === 'coding' ? 'on' : ''}>Codage grand</span>
                </div>
                {codingMode === 'live' && <button onClick={() => { setShowProjectMenu(false); setShowPlayerAssociation(true); }}>👥 Associer les joueurs</button>}
                {(videoProvider === 'local' || videoProvider === 'google_drive') && videoUrl && <button onClick={() => { setShowProjectMenu(false); setShowVideoSync(true); }}>🎯 Recaler la vidéo</button>}
                {codingMode === 'live' && <button onClick={() => { markPeriodSourceStart(q); flash(`Début ${periodLabel(q)} repéré`); }}>▶ Repérer début {periodLabel(q)}</button>}
                {codingMode === 'live' && <button onClick={() => markPeriodSourceEnd(q)}>⏹ Repérer fin {periodLabel(q)}</button>}
                <button onClick={() => { setShowProjectMenu(false); exportMatchJSON(); }}>⬇ Exporter projet .mybasket</button>
                <button onClick={() => { setShowProjectMenu(false); openMontageWindow(); }}>🎬 Montage</button>
                <div className="projectMenuSep" />
                <button className="danger" onClick={() => { setShowProjectMenu(false); void finishMatch(); }}>🏁 Terminer le match</button>
              </div>, document.body
            )}
          </div>
        </div>
      </header>

      {<div className="qstrip" aria-label="Scores par quart-temps">
        {Object.keys(perQ).map((k) => <span key={k} className={`qbox ${+k === q ? 'cur' : ''}`}>{periodLabel(+k)} <b>{perQ[+k].us}-{perQ[+k].them}</b></span>)}
        <span className="foulbox usf">Fautes équipe {teamName || 'Nous'} <b>{usTeamFouls}</b></span>
        <span className="foulbox themf">Fautes adv. <b>{themTeamFouls}</b></span>
      </div>}

      {projectSaveNotice && <div role={projectSaveNotice.failed ? "alert" : "status"} style={{ padding: '10px 16px', display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <span>{projectSaveNotice.message}</span>
        {projectSaveNotice.failed && <button type="button" className="ghost on" onClick={exportMatchJSON}>Télécharger une copie .mybasket</button>}
      </div>}
      {screen === 'box' ? (
        <>
          <VideoReselectBanner />
          <BoxView actions={actions} roster={roster} teamId={activeTeamId || teamId} minutesByPlayer={minutesByPlayer} onChangeMinutes={(playerId, seconds) => setMinutesByPlayer((current) => ({ ...current, [playerId]: Math.max(0, Math.round(seconds)) }))} onSaveMinutes={() => { void saveProjectNow(false, true); }} savingMinutes={projectBusy} onExportPdf={exportMatchBoxscore} videoProvider={videoProvider} videoUrl={videoUrl} sync={videoSync} oppRoster={oppRoster} onAddToMontage={addToMontage} onSendSelection={sendSelectedToMontage} onSaveNote={(id, note) => setClipEdit(id, { note })} onTrim={(id, cs, ce) => setClipEdit(id, { trimStart: cs, trimEnd: ce })} getEdit={(id) => getClipEdit(id)} initialTab={initialBoxTab} />
        </>
      ) : (
        <>
          <VideoReselectBanner />
          <nav className="liveCompactNav" aria-label="Zones de travail LiveStats">
            <button type="button" aria-pressed={workTab === 'coding'} onClick={() => { setVideoMaximized(false); setWorkTab('coding'); }}>Codage</button>
            {(codingMode !== 'match-review' || matchReviewLayout.showVideo) && (
              <button type="button" aria-pressed={workTab === 'center'} onClick={() => setWorkTab('center')}>Vidéo / match</button>
            )}
            {codingMode !== 'match-review' && (
              <button type="button" aria-pressed={workTab === 'analysis'} onClick={() => { setVideoMaximized(false); setWorkTab('analysis'); }}>Terrain / joueurs</button>
            )}
          </nav>
          <div
            ref={liveWorkspaceRef}
            className={`live3 ${videoMaximized ? 'videoMaximized' : 'resizableLive3'} ${showVideoPanel ? '' : 'videoPanelHidden'}`}
            style={videoMaximized ? undefined : {
              gridTemplateColumns: codingMode === 'match-review'
                ? (matchReviewLayout.showVideo ? `min(${videoPanePct}%, calc(100% - 399px)) 7px minmax(360px,1fr) 0px 0px` : '0px 0px minmax(0,1fr) 0px 0px')
                : `min(${videoPanePct}%, calc(100% - min(${rightPanePx}px, 28%) - 366px)) 7px minmax(320px,1fr) 7px min(${rightPanePx}px, 28%)`,
            }}
          >
            {/* ============ GAUCHE · PILOTAGE LIVE / VIDÉO OPTIONNELLE ============ */}
            <>
            <section className={`lc lc-video liveControlPane ${workTab === 'center' ? 'mshow' : ''}`}>
              {showVideoPanel && <div className="videoSlot big">
                {(videoProvider === 'local' || videoProvider === 'google_drive') && videoUrl ? (
                  <ClearVideoPlayer key={videoUrl} videoRef={videoRef} src={videoUrl} playbackRate={playbackRate} onWheel={handleTrackpadScrub} title="Trackpad : glisse horizontalement pour avancer/reculer avec précision" onLoadedMetadata={(e) => {
                    const savedTime = inspectionVideoTimeRef.current ?? lastProjectVideoTimeRef.current;
                    if (savedTime == null) return;
                    try {
                      const max = Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : savedTime;
                      e.currentTarget.currentTime = Math.max(0, Math.min(max, savedTime));
                    } catch { /* noop */ }
                    inspectionVideoTimeRef.current = null;
                  }} />
                ) : videoProvider === 'youtube' && videoUrl ? (
                  <div className="vyt">
                    <div className="vyt-ic">▶️</div>
                    <div className="vyt-tx">YouTube lié</div>
                    <a className="vyt-open" href={videoUrl} target="_blank" rel="noreferrer">Ouvrir</a>
                  </div>
                ) : (
                  <div className="vempty">
                    <div className="vempty-tt">Ajouter une vidéo</div>
                    <div className="vempty-sub">Le codage fonctionne sans vidéo — synchronisable après le match.</div>
                    <div className="vempty-btns">
                      <button type="button" className="vbtn" onClick={() => void pickLocalVideoSmart()}>📁 Fichier</button>
                      {isSupabaseUuid(String(selTeam?.id || activeTeamId || teamId || '').trim()) && (
                        <GoogleDriveVideoPicker
                          teamId={String(selTeam?.id || activeTeamId || teamId || '').trim()}
                          className="vbtn"
                          label="Google Drive"
                          onPicked={onPickGoogleDriveVideo}
                        />
                      )}
                      <button className="vbtn" onClick={() => { const u = window.prompt('Lien YouTube :', youtubeUrl); if (u != null) onSetYoutube(u); }}>▶️ YouTube</button>
                      <button className="vbtn ghosty" onClick={() => flash('Vidéo à ajouter après le match')}>⏳ Plus tard</button>
                    </div>
                  </div>
                )}
              </div>}

              <div className={`actionEvaluation underVideo ${draft.evaluation ? 'locked' : ''}`} aria-label="Qualifier l'action en cours">
                <div className="actionEvaluationLabel"><strong>Qualifier l’action</strong><span>{draft.evaluation === 'positive' ? 'Action marquée +' : draft.evaluation === 'negative' ? 'Action marquée −' : 'Facultatif'}</span></div>
                <div className="actionEvaluationButtons">
                  <button type="button" className={`actionEvaluationBtn negative ${draft.evaluation === 'negative' ? 'selected' : ''}`} disabled={draft.evaluation != null} onClick={() => setDraft((current) => current.evaluation ? current : { ...current, evaluation: 'negative' })}>−</button>
                  <button type="button" className={`actionEvaluationBtn positive ${draft.evaluation === 'positive' ? 'selected' : ''}`} disabled={draft.evaluation != null} onClick={() => setDraft((current) => current.evaluation ? current : { ...current, evaluation: 'positive' })}>+</button>
                </div>
              </div>

              {(
                <div className="technicalUnderQualification">
                  <button type="button" className={`technicalQuickBtn ${showTechnicalFtChoice ? 'on' : ''}`} onClick={() => setShowTechnicalFtChoice((v) => !v)}>
                    <span className="technicalQuickIcon">T</span><span><b>Faute technique</b><small>Interruption · 1 LF puis reprise de l’action</small></span>
                  </button>
                  {showTechnicalFtChoice && (
                    <div className="technicalQuickChoices">
                      <button type="button" onClick={() => beginTechnicalFtInterruption('us')}>1 LF POUR NOUS</button>
                      <button type="button" onClick={() => beginTechnicalFtInterruption('them')}>1 LF ADVERSE</button>
                      <button type="button" className="ghosty" onClick={cancelTechnicalFtInterruption}>Annuler</button>
                    </div>
                  )}
                </div>
              )}

              {(codingMode === 'live-individual' || codingMode === 'live') && (
                <div className={`videoMatchControl ${showVideoPanel ? 'withVideo' : 'withoutVideo'}`}>
                  {!showVideoPanel && <div className="vmcPanelTitle">PILOTAGE DU MATCH</div>}
                  <div className="vmcTop">
                    <div className="vmcTeam"><b>{teamName || 'NOUS'}</b><strong>{scoreUs}</strong><small>Fautes {usTeamFouls}</small></div>
                    <div className="vmcClock">
                      <span>{periodLabel(q)}</span>
                      <b>{fmt(secs)}</b>
                      <button className={`vmcStart ${running ? 'running' : ''}`} onClick={toggleClockAndVideo}>{running ? '⏸ STOP' : '▶ START'}</button>
                    </div>
                    <div className="vmcTeam opponent"><b>{opponent || 'ADVERSAIRE'}</b><strong>{scoreThem}</strong><small>Fautes {themTeamFouls}</small></div>
                  </div>
                  <div className="vmcScoreAdjust">
                    <button disabled={sharedFollower} onClick={() => setPerQ((p) => { const cur = p[q] || { us: 0, them: 0 }; return { ...p, [q]: { ...cur, us: Math.max(0, cur.us - 1) } }; })}>− NOUS</button>
                    <button disabled={sharedFollower} onClick={() => setPerQ((p) => { const cur = p[q] || { us: 0, them: 0 }; return { ...p, [q]: { ...cur, us: cur.us + 1 } }; })}>+ NOUS</button>
                    <button disabled={sharedFollower} onClick={() => setPerQ((p) => { const cur = p[q] || { us: 0, them: 0 }; return { ...p, [q]: { ...cur, them: Math.max(0, cur.them - 1) } }; })}>− ADV</button>
                    <button disabled={sharedFollower} onClick={() => setPerQ((p) => { const cur = p[q] || { us: 0, them: 0 }; return { ...p, [q]: { ...cur, them: cur.them + 1 } }; })}>+ ADV</button>
                  </div>
                  <button className="vmcNextQuarter" onClick={() => changeQ(1)}>
                    QT SUIVANT <span>➜</span>
                  </button>
                </div>
              )}

              {showVideoPanel && <div className="detacherRow">
                <button type="button" className="detachBtn videoReloadBtn" onClick={() => void pickLocalVideoSmart()} title={videoUrl ? "Choisir une autre vidéo" : "Ajouter ou recharger la vidéo"}>
                  🎥 {videoUrl ? "Changer la vidéo" : "Ajouter une vidéo"}
                </button>
                {(videoProvider === 'local' || videoProvider === 'google_drive') && videoUrl && <span className="trackpadHint">↔ 2 doigts : droite = avancer · gauche = reculer</span>}
                <button className="detachBtn compactVideoBtn" onClick={() => nudgeVideo(-1)} title={`Reculer de ${videoStepSeconds}s`}>↶ −{videoStepSeconds}s</button>
                <button className="detachBtn compactVideoBtn" onClick={() => nudgeVideo(1)} title={`Avancer de ${videoStepSeconds}s`}>↷ +{videoStepSeconds}s</button>
                <button className="detachBtn compactVideoBtn" onClick={() => setVideoPanePct((v) => Math.max(25, v - 8))} title="Réduire la vidéo">−</button>
                <button className="detachBtn compactVideoBtn" onClick={() => setVideoPanePct((v) => Math.min(72, v + 8))} title="Agrandir la vidéo">＋</button>
                <button className="detachBtn compactVideoBtn" onClick={() => setVideoMaximized((v) => !v)} title="Plein écran vidéo / restaurer">{videoMaximized ? '▦' : '⛶'}</button>
                <button className="detachBtn compactVideoBtn" onClick={detachVideo} title="Détacher la vidéo">↗</button>
                <button className="detachBtn compactVideoBtn" onClick={togglePiP} title="Image dans l’image">⧉</button>
                <button className="detachBtn compactVideoBtn" onClick={() => { setVideoMaximized(false); setShowVideoPanel(false); setWorkTab('coding'); }} title="Masquer la vidéo">✕</button>
                <label className="rateBox">
                  Vitesse
                  <select value={playbackRate} onChange={(e) => setPlaybackRate(Number(e.target.value))}>
                    {[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2].map((r) => <option key={r} value={r}>{r}×</option>)}
                  </select>
                </label>
                {(videoProvider === 'local' || videoProvider === 'google_drive') && videoUrl && (
                  <button className="detachBtn" onClick={() => setShowVideoSync(true)} title="Ajuster la correspondance vidéo ↔ codage">
                    🎯 Recalibrer la vidéo
                  </button>
                )}
                {videoSync.mode !== 'native' && (
                  <span className="syncBadge" title="Décalage vidéo appliqué à la lecture des clips">
                    Décalage {formatOffset(videoSync.offset)}{videoSync.mode === 'calibrated' ? ` · ${videoSync.rate.toFixed(3)}×` : ''}
                  </span>
                )}
                {videoDetached && <span className="detachState">🎥 Vidéo ouverte dans une fenêtre détachée</span>}
              </div>}

              {showVideoPanel && (videoProvider === 'local' || videoProvider === 'google_drive') && videoUrl && (
                <div className="vbar">
                  
                  <div className="vstep">
                    <span>Saut</span>
                    {[3, 5, 10].map((s) => (
                      <button key={s} className={!videoStepCustom && videoStepSeconds === s ? 'on' : ''} onClick={() => { setVideoStepCustom(false); setVideoStepSeconds(s); }}>{s}s</button>
                    ))}
                    <button className={videoStepCustom ? 'on' : ''} onClick={() => setVideoStepCustom(true)}>Perso</button>
                    {videoStepCustom && <input type="number" min={1} max={60} value={videoStepSeconds} onChange={(e) => setVideoStepSeconds(Math.max(1, Number(e.target.value) || 1))} />}
                  </div>
                  
                </div>
              )}
            </section>

            {!videoMaximized && (codingMode !== 'match-review' || matchReviewLayout.showVideo) && (
              <div className="panelResizeHandle" onPointerDown={(e) => startPanelResize('video', e)} title="Glisser pour redimensionner panneau Live / codage">
                <span>⋮</span>
              </div>
            )}
            </>

            {/* ============ CENTRE · CODAGE (wizard) ============ */}
            <aside className={`lc lc-code ${workTab === 'coding' ? 'mshow' : ''}`}>
              {codingMode === 'match-review' ? (!codingProfileOwner ? <p>Connexion requise pour ouvrir tes fenêtres de codage.</p> : (
                <MatchReviewBuilder
                  key={codingProfileOwner}
                  ownerId={codingProfileOwner}
                  embedded
                  projectId={String(liveMatchId || `draft_${teamId}_${date}`)}
                  players={roster.map((player) => ({ id: player.id, name: player.name, num: player.num }))}
                  getVideoTime={() => hasVideoLoaded() ? getCurrentVideoTime() : null}
                  onSeek={seekVideo}
                  onPlayClip={playVideoBounds}
                  onLayoutChange={setMatchReviewLayout}
                  quarter={q}
                  onRecord={recordReviewEvent}
                  onEditClip={(event) => {
                    const ids = new Set([event.id, ...(event.clipTags ?? []).map((tag) => tag.id)]);
                    const marker = actions.find((a) => isReviewTag(a) && ids.has(a.id));
                    if (marker) openClipModal('Clip · Mon mode', [marker]);
                    else if (event.clipStart != null && event.clipEnd != null) playVideoBounds(event.clipStart, event.clipEnd);
                  }}
                />
              )) : (
                <>
                  <div className="lc-head codeTop">
                    <button className="headBack" disabled={stage === 'context' || stageHistory.length === 0} onClick={goBackStage}>←</button>
                    <div className="crumb-mini">
                      {activeCrumbs.map((c, i) => {
                        const state = activeCrumbIndex === i ? 'cur' : activeCrumbIndex > i ? 'done' : '';
                        return <span key={`${c}-${i}`} className={`cm ${state}`} title={c}>{c}</span>;
                      })}
                    </div>
                  </div>
                  <div className="lc-body codeDense">
                    {stage !== 'context' && (
                      draft.context ? (
                        <div
                          style={{
                            width: '100%',
                            minHeight: 58,
                            borderRadius: 8,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            background: draft.context === 'attaque' ? '#1565D8' : '#D62839',
                            color: '#FFFFFF',
                            fontSize: 20,
                            fontWeight: 900,
                            letterSpacing: '0.06em',
                            textTransform: 'uppercase',
                            marginBottom: 10,
                          }}
                        >
                          {draft.context === 'attaque' ? 'ATTAQUE' : 'DÉFENSE'}
                        </div>
                      ) : (
                        <button className="backBtn sm" onClick={goBackStage}>← Retour</button>
                      )
                    )}
                    {sharedFollower && <div className="tip">Marqueurs uniquement · chrono, score et changements pilotés par LiveStats individuel{isOffline ? ' · hors ligne : dernier état reçu' : ''}</div>}
                    {renderStage()}
                  </div>
                  <div className="lc-foot">
                    <button className="qbtn sm" onClick={resetDraft}>🗑 Reset</button>
                  </div>
                </>
              )}
            </aside>

            {!videoMaximized && codingMode !== 'match-review' && (
              <div className="panelResizeHandle" onPointerDown={(e) => startPanelResize('right', e)} title="Glisser pour redimensionner codage / joueurs">
                <span>⋮</span>
              </div>
            )}

            {/* ============ DROITE · SHOT CHART + JOUEURS / BANC ============ */}
            {codingMode !== 'match-review' && (
            <aside className={`lc lc-right ${workTab === 'analysis' || (liveCourt && workTab === 'coding') ? 'mshow' : ''} ${liveCourt && workTab === 'coding' ? 'courtPickFirst' : ''}`}>
              {/* Shot chart PAR ZONES pro — pick à l'étape zone, analyse sinon */}
              <div className="scZone">
                {liveCourt ? (
                  <div className="scZone-live">
                    <div className="courtSlotHead">
                      <span>🎯 Choisis la zone · {draft.shotRange === 'interior' ? '2 PTS intérieur' : draft.shotRange === 'exterior' ? '2 PTS extérieur' : draft.shotType || 'Tir'}</span>
                      {draft.context === 'defense' && !isAndOneBasket(draft.specialCase) && !isPostLikeCodingMode(codingMode) && (
                        <button type="button" className="chip" onClick={() => {
                          const d: Draft = { ...draft, zone: '', courtX: null, courtY: null };
                          if (d.shotResult === 'missed' && workflowOn('rebound')) { setDraft(d); setStage('rebound'); }
                          else commit(d);
                        }}>Passer la zone</button>
                      )}
                    </div>
                    <ShotChart
                      mode="pick"
                      size="sm"
                      shotType={draft.shotType === '3PTS' ? '3PTS' : '2PTS'}
                      allowedZoneIds={
                        draft.shotRange === 'interior' ? ['z1','z2','z3','z4']
                        : draft.shotRange === 'exterior' ? ['z5','z6','z7','z8','z9']
                        : draft.shotRange === 'three' ? ['z10','z11','z12','z13','z14','z15','z16']
                        : undefined
                      }
                      selectedZone={draft.zone || null}
                      shotResult={draft.shotResult === 'made' ? 'made' : draft.shotResult === 'missed' ? 'missed' : null}
                      pendingPoint={draft.courtX != null && draft.courtY != null ? { x: draft.courtX * 100, y: draft.courtY * 100 } : null}
                      showLabels={false}
                      onPick={(z, pt) => zonePick(z, pt)}
                    />
                  </div>
                ) : (
                  <ShotChart
                    mode="analysis"
                    size="sm"
                    showStats={false}
                    showLabels={false}
                    shots={[]}
                    onZoneClick={(zid) => { setZoneSel(zid); setZoneFilter('all'); }}
                  />
                )}
              </div>

              {/* Joueurs sur le terrain + banc (remplacements) */}
              <div className="lc-players compactPlayerTable">
                <div className="playerTableSection">
                  <div className="playerTableTitle">🏀 5 sur le terrain</div>
                  <div className="playerTableHead">
                    <span>N°</span>
                    <span>Joueur</span>
                    <span>PTS</span>
                    <span>Fautes</span>
                  </div>
                  {floor.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className={`playerTableRow ${draft.playerId === p.id ? 'active' : ''} ${subSel !== null ? 'swap' : ''}`}
                      onClick={subSel !== null ? () => swap(p.id) : undefined}
                    >
                      <span className="ptNum">{p.num}</span>
                      <span className="ptName">{p.name}</span>
                      <span className="ptPts">{livePts(p.id)}</span>
                      <span className="ptFouls">{foulDots(p.id)}</span>
                    </button>
                  ))}
                </div>

                <div className="playerTableSection benchSection">
                  <div className="playerTableTitle benchTitle">
                    <span>🪑 Joueurs sur le banc</span>
                    <button
                      type="button"
                      className={`pbtoggle tableSwap ${subSel !== null ? 'on' : ''}`}
                      disabled={sharedFollower} onClick={() => setSubSel((s) => (s === null ? '' : null))}
                    >
                      ⇄
                    </button>
                  </div>
                  <div className="playerTableHead">
                    <span>N°</span>
                    <span>Joueur</span>
                    <span>PTS</span>
                    <span>Fautes</span>
                  </div>
                  {bench.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className={`playerTableRow bench ${subSel === p.id ? 'sel' : ''}`}
                      disabled={sharedFollower} onClick={() => setSubSel(p.id)}
                    >
                      <span className="ptNum">{p.num}</span>
                      <span className="ptName">{p.name}</span>
                      <span className="ptPts">{livePts(p.id)}</span>
                      <span className="ptFouls">{foulDots(p.id)}</span>
                    </button>
                  ))}
                </div>
              </div>
            </aside>
            )}
          </div>

          {/* ============ BAS · TIMELINE REPLIABLE ============ */}
          <button className={`timelinePull ${showTimelinePanel ? 'open' : ''}`} style={showTimelinePanel ? { bottom: analysisHeight + 24 } : undefined} onClick={() => setShowTimelinePanel((v) => !v)}>
            {showTimelinePanel ? '⌄ Fermer analyse' : '⌃ Analyse'}
          </button>
          {showTimelinePanel && (
            <div className="live-strip timelineOnly" style={{ height: analysisHeight }}>
              <div className="analysisResizeRow" aria-label="Taille du panneau analyse">
                <span>Analyse</span>
                <input
                  type="range"
                  min="120"
                  max="520"
                  step="10"
                  value={analysisHeight}
                  onChange={(event) => {
                    const next = Number(event.target.value);
                    setAnalysisHeight(next);
                    try { window.localStorage.setItem('mybasket:analysis-height', String(next)); } catch {}
                  }}
                  aria-label="Ajuster la hauteur du panneau analyse"
                />
                <span>{analysisHeight}px</span>
              </div>
              <div className="analysisSwitchBar">
                <button type="button" className={analysisView === 'timeline' ? 'on' : ''} onClick={() => setAnalysisView('timeline')}>Timeline</button>
                <button type="button" className={analysisView === 'history' ? 'on' : ''} onClick={() => setAnalysisView('history')}>Historique</button>
              </div>
              <div className="an-body">
                {analysisView === 'timeline' ? renderTimeline() : renderHistoryList()}
              </div>
            </div>
          )}

          {showHistoryPanel && (
            <div className="floatingPanel historyPanel">
              <div className="floatingHead"><b>📚 Historique des actions</b><button onClick={() => setShowHistoryPanel(false)}>×</button></div>
              <div className="floatingBody">{renderHistoryList()}</div>
            </div>
          )}

          {showMontagePanel && (
            <div className={`floatingPanel montagePanel ${montageFull ? 'montageFull' : ''}`}>
              <div className="floatingHead">
                <b>🎬 Montage vidéo</b>
                <div className="floatingHeadBtns">
                  {/* AJOUT §5 · plein écran pour travailler le montage sur un second écran */}
                  <button className="montageExpand" onClick={() => setMontageFull((v) => !v)} title={montageFull ? 'Réduire' : 'Agrandir (plein écran)'}>
                    {montageFull ? '🗗 Réduire' : '⛶ Plein écran'}
                  </button>
                  <button onClick={() => { setMontageFull(false); setShowMontagePanel(false); }}>×</button>
                </div>
              </div>
              <div className="floatingBody"><VideoReselectBanner />{renderMontage()}</div>
            </div>
          )}
        </>
      )}

      {evtSel && (() => {
        const a = actions.find((x) => x.id === evtSel);
        if (!a) return null;
        const p = find(a.playerId);
        const hasClip = a.videoTime != null || a.clipStart != null;
        const isShot = a.actionType === 'tir' && a.shotType !== 'LF';
        const ce = getClipEdit(a.id);
        // Le rognage (trimStart) est déjà en temps média ; sinon on synchronise
        // la borne de début issue de l'action (source → média).
        const baseStart = (ce.trimStart ?? resolveActionClipBounds(a, videoSync).start) as number | null;
        const idx = actions.findIndex((x) => x.id === a.id);
        const patch = (upd: Partial<StatA>) => {
          setActions((arr) => arr.map((x) => (x.id === a.id ? { ...x, ...upd } as StatA : x)));
          flash('Séquence modifiée');
        };
        const seek = (t: number | null) => { const v = clipVideoRef.current; if (v && t != null) { try { v.currentTime = Math.max(0, t); v.play().catch(() => {}); } catch { /* noop */ } } };
        const curTime = () => { const v = clipVideoRef.current; return v ? Math.round(v.currentTime) : null; };

        // Dessin : conversion coordonnées écran → repère 0..100 du calque.
        const rel = (e: MouseEvent) => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          return { x: ((e.clientX - r.left) / r.width) * 100, y: ((e.clientY - r.top) / r.height) * 100 };
        };
        const onDrawDown = (e: MouseEvent) => { if (!drawTool) return; drawStartRef.current = rel(e); };
        const onDrawUp = (e: MouseEvent) => {
          if (!drawTool || !drawStartRef.current) return;
          const s = drawStartRef.current; const en = rel(e);
          drawStartRef.current = null;
          let text: string | undefined;
          if (drawTool === 'text') { const t = window.prompt('Texte :', ''); if (t == null || !t.trim()) return; text = t.trim(); }
          const d: ClipDraw = { id: uid(), tool: drawTool, x1: s.x, y1: s.y, x2: en.x, y2: en.y, text };
          setClipEdit(a.id, { draws: [...ce.draws, d] });
        };

        return (
          <div className="zpop" onClick={() => { setEvtSel(null); setDrawTool(null); }}>
            <div className="zpop-card clip" onClick={(e) => e.stopPropagation()}>
              <div className="zpop-head">
                <b>{periodLabel(a.q)} {a.clock} · {tags.label(a.tempsFort)}</b>
                <div className="clip-nav">
                  <button disabled={idx <= 0} onClick={() => gotoEvt(-1)} title="Précédent">‹ Préc.</button>
                  <button disabled={idx >= actions.length - 1} onClick={() => gotoEvt(1)} title="Suivant">Suiv. ›</button>
                  <button title="Ouvrir le lecteur de clips" onClick={() => { const list = actions.slice(); openClipModal('Timeline', list, list.findIndex((x) => x.id === a.id)); }}>🎬</button>
                  <button onClick={() => { setEvtSel(null); setDrawTool(null); }}>×</button>
                </div>
              </div>

              {/* Vidéo + calque de dessin */}
              <div className="clip-stage">
                {(videoProvider === 'local' || videoProvider === 'google_drive') && videoUrl && hasClip ? (
                  <video
                    className="evt-vplayer"
                    src={videoUrl}
                    controls
                    ref={(el) => { clipVideoRef.current = el; if (el && baseStart != null && el.dataset.seeded !== a.id) { try { el.currentTime = baseStart; el.dataset.seeded = a.id; } catch { /* noop */ } } }}
                  />
                ) : (
                  <div className="evt-noclip">{hasClip ? '▶️ YouTube lié — repère ' + fmt(Math.round((resolveActionClipBounds(a, videoSync).start ?? 0))) : 'Clip à synchroniser (ajoute une vidéo locale)'}</div>
                )}

                {/* Calque d'annotations (SVG 0..100) */}
                <svg className={`clip-draw ${drawTool ? 'active' : ''}`} viewBox="0 0 100 100" preserveAspectRatio="none"
                  onMouseDown={onDrawDown} onMouseUp={onDrawUp}>
                  <defs>
                    <marker id="arrowhead" markerWidth="4" markerHeight="4" refX="3" refY="2" orient="auto">
                      <path d="M0,0 L4,2 L0,4 Z" fill="var(--gold)" />
                    </marker>
                  </defs>
                  {ce.draws.map((d) => {
                    if (d.tool === 'arrow') return <line key={d.id} x1={d.x1} y1={d.y1} x2={d.x2} y2={d.y2} stroke="var(--gold)" strokeWidth="0.8" markerEnd="url(#arrowhead)" />;
                    if (d.tool === 'circle') { const rx = Math.abs(d.x2 - d.x1) / 2, ry = Math.abs(d.y2 - d.y1) / 2; return <ellipse key={d.id} cx={(d.x1 + d.x2) / 2} cy={(d.y1 + d.y2) / 2} rx={rx} ry={ry} fill="none" stroke="var(--gold)" strokeWidth="0.8" />; }
                    if (d.tool === 'rect') return <rect key={d.id} x={Math.min(d.x1, d.x2)} y={Math.min(d.y1, d.y2)} width={Math.abs(d.x2 - d.x1)} height={Math.abs(d.y2 - d.y1)} fill="none" stroke="var(--gold)" strokeWidth="0.8" />;
                    if (d.tool === 'text') return <text key={d.id} x={d.x1} y={d.y1} fill="var(--gold)" fontSize="5" fontWeight="800">{d.text}</text>;
                    return null;
                  })}
                </svg>
              </div>

              {/* Barre d'outils dessin */}
              <div className="clip-draws">
                {([['arrow', '↗ Flèche'], ['circle', '◯ Cercle'], ['rect', '▭ Rectangle'], ['text', 'T Texte']] as const).map(([t, l]) => (
                  <button key={t} className={drawTool === t ? 'on' : ''} onClick={() => setDrawTool(drawTool === t ? null : t)}>{l}</button>
                ))}
                <button className="danger" disabled={!ce.draws.length} onClick={() => setClipEdit(a.id, { draws: [] })}>🧹 Effacer</button>
              </div>

              {/* Rognage */}
              <div className="clip-trim">
                <span className="clip-trim-lbl">Rognage</span>
                <button onClick={() => { const t = curTime(); if (t != null) { setClipEdit(a.id, { trimStart: t }); flash('Début → ' + fmt(t)); } }}>⇤ Début ici</button>
                <span className="clip-trim-val">{ce.trimStart != null ? fmt(ce.trimStart) : (a.clipStart != null ? fmt(a.clipStart) + ' (auto)' : '—')}</span>
                <button onClick={() => { const t = curTime(); if (t != null) { setClipEdit(a.id, { trimEnd: t }); flash('Fin → ' + fmt(t)); } }}>⇥ Fin ici</button>
                <span className="clip-trim-val">{ce.trimEnd != null ? fmt(ce.trimEnd) : (a.clipEnd != null ? fmt(a.clipEnd) + ' (auto)' : '—')}</span>
                <button onClick={() => seek(baseStart)}>▶ Revoir début</button>
              </div>

              <div className="evt-info">
                <span>{p ? `#${p.num} ${p.name}` : 'Sans joueur'}</span>
                <span>{describe(a, find).t}</span>
              </div>

              {/* Correction rapide + montage */}
              <div className="evt-tools">
                {isShot && (
                  <>
                    <button className={a.shotResult === 'made' ? 'on' : ''} onClick={() => patch({ shotResult: 'made' })}>✓ Marqué</button>
                    <button className={a.shotResult === 'missed' ? 'on' : ''} onClick={() => patch({ shotResult: 'missed' })}>✕ Raté</button>
                  </>
                )}
                <select value={a.playerId ?? ''} onChange={(e) => patch({ playerId: e.target.value || null })}>
                  <option value="">Joueur…</option>
                  {roster.map((pl) => <option key={pl.id} value={pl.id}>#{pl.num} {pl.name}</option>)}
                </select>
                <button onClick={() => addToMontage(a)}>⭐ Montage</button>
                <button className="danger" onClick={() => { removeAction(a.id); setEvtSel(null); }}>🗑 Supprimer</button>
              </div>

              {/* Note coach */}
              <textarea className="clip-note" placeholder="Note coach sur ce clip…" value={ce.note}
                onChange={(e) => setClipEdit(a.id, { note: e.target.value })} />

              <div className="evt-note">Rognage, note et dessins sont stockés en local (hors match_actions). La correction Marqué/Raté/joueur modifie l'action ; pour un recalcul de score immédiat, préfère ↩ dans l'historique.</div>
            </div>
          </div>
        );
      })()}

      {zoneSel && (() => {
        const z = zoneById(zoneSel);
        const shotsAll = actions.filter((a) => a.actionType === 'tir' && a.shotType !== 'LF' && resolveShotZone(a) === zoneSel);
        const shots = shotsAll.filter((a) => zoneFilter === 'all' ? true : zoneFilter === 'made' ? a.shotResult === 'made' : a.shotResult !== 'made');
        const made = shotsAll.filter((a) => a.shotResult === 'made').length;
        return (
          <div className="zpop" onClick={() => setZoneSel(null)}>
            <div className="zpop-card" onClick={(e) => e.stopPropagation()}>
              <div className="zpop-head">
                <b>{z?.label} · {z?.type} — {made}/{shotsAll.length}{shotsAll.length ? ` (${Math.round((made / shotsAll.length) * 100)}%)` : ''}</b>
                <button onClick={() => setZoneSel(null)}>×</button>
              </div>
              <div className="zpop-filters">
                {([['all', 'Tous'], ['made', 'Marqués'], ['missed', 'Ratés']] as const).map(([k, l]) => (
                  <button key={k} className={zoneFilter === k ? 'on' : ''} onClick={() => setZoneFilter(k)}>{l}</button>
                ))}
              </div>
              {shots.length > 0 && (
                <button className="zoneReviewAll" onClick={() => openClipModal(`Zone ${z?.label || ''}`, shots, 0)}>
                  ▶ Revoir les {shots.length} séquences de cette zone
                </button>
              )}
              <div className="zpop-list">
                {shots.length === 0 ? <div className="hist-empty">Aucun tir.</div> : shots.map((a) => {
                  const p = find(a.playerId);
                  const hasClip = a.videoTime != null || a.clipStart != null;
                  return (
                    <div className="mx-arow" key={a.id}>
                      <span className="htime">{periodLabel(a.q)} {a.clock}</span>
                      <span className="hbody"><b>{p ? `#${p.num} ${p.name}` : '—'}</b><em>{tags.label(a.tempsFort)} · {describe(a, find).t}</em></span>
                      <button className={`hplay ${hasClip ? 'has' : ''}`} title={hasClip ? 'Revoir le clip' : 'Clip à synchroniser'} onClick={() => { const list = actions.slice().reverse(); openClipModal('Historique des actions', list, list.findIndex((x) => x.id === a.id)); }}>▶</button>
                      <button
                      type="button"
                      className={`hadd ${favoriteClips[`${a.id}::possession`] ? 'favorite' : ''}`}
                      onClick={() => toggleFavoriteClip(`${a.id}::possession`)}
                      title="Favori"
                    >
                      {favoriteClips[`${a.id}::possession`] ? '★' : '☆'}
                    </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })()}

      {showMatchInfo && (
        <div className="matchInfoOverlay" onClick={() => setShowMatchInfo(false)}>
          <div className="matchInfoCard" onClick={(e) => e.stopPropagation()}>
            <div className="matchInfoHead"><b>ℹ Informations du match</b><button onClick={() => setShowMatchInfo(false)}>×</button></div>
            <div className="matchInfoGrid">
              <label>Date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
              <label>Adversaire<input value={opponent} onChange={(e) => setOpponent(e.target.value)} placeholder="Nom de l’adversaire" /></label>
              <label>Type de match
                <select value={matchType} onChange={(e) => setMatchType(e.target.value as typeof matchType)}>
                  <option value="friendly">Amical</option>
                  <option value="league">Championnat</option>
                  <option value="cup">Coupe</option>
                </select>
              </label>
              <label>Lieu
                <select value={home ? 'home' : 'away'} onChange={(e) => setHome(e.target.value === 'home')}>
                  <option value="home">Domicile</option>
                  <option value="away">Extérieur</option>
                </select>
              </label>
            </div>
            <div className="matchInfoFoot">
              <button className="ghost" onClick={() => setShowMatchInfo(false)}>Annuler</button>
              <button className="matchInfoSave" onClick={() => { persistProjectState(); setShowMatchInfo(false); flash('Informations du match mises à jour ✓'); }}>Enregistrer</button>
            </div>
          </div>
        </div>
      )}

      {toast && <div className="toast show">{toast}</div>}

      {showPlayerAssociation && (
        <LivePlayerAssociationModal
          open={showPlayerAssociation}
          actions={actions as unknown as AssociableLiveAction[]}
          roster={roster}
          videoUrl={(videoProvider === 'local' || videoProvider === 'google_drive') ? videoUrl : ''}
          sync={videoSync}
          onPatch={patchActionPlayers}
          onClose={() => setShowPlayerAssociation(false)}
        />
      )}

      <LiveCodingSettingsModal
        open={showCodingSettings}
        teamId={activeTeamId || teamId}
        initialTab={codingSettingsTab}
        workflow={workflowPrefs}
        onWorkflowChange={setWorkflowPrefs}
        groups={codingSettingsGroups}
        profiles={codingProfiles}
        selectedProfileId={selectedCodingProfileId}
        onSaveProfile={saveCodingProfile}
        onDeleteProfile={deleteCodingProfile}
        onApplyProfile={applyCodingProfile}
        onChanged={() => { setCodingDbNonce((n) => n + 1); tags.reload(); }}
        onClose={() => setShowCodingSettings(false)}
      />

      {showMatchReviewBuilder && codingProfileOwner && (
        <MatchReviewBuilder
                  key={codingProfileOwner}
                  ownerId={codingProfileOwner}
          projectId={String(liveMatchId || `draft_${teamId}_${date}`)}
          players={roster.map((player) => ({ id: player.id, name: player.name, num: player.num }))}
          getVideoTime={() => hasVideoLoaded() ? getCurrentVideoTime() : null}
          onLayoutChange={setMatchReviewLayout}
          initialEditorOpen
          onSaved={() => { setShowMatchReviewBuilder(false); flash('Fenêtre de Mon mode enregistrée et sélectionnée ✓'); }}
          onClose={() => setShowMatchReviewBuilder(false)}
          onRecord={(event: MatchReviewEvent) => {
            const who = event.playerName ? ` · ${event.playerName}` : '';
            flash(`${event.controlLabel}${who} enregistré ✓`);
          }}
        />
      )}

      {/* §3–§6 · Synchronisation d'une vidéo ajoutée APRÈS le codage */}
      <VideoSyncModal
        open={showVideoSync}
        videoUrl={(videoProvider === 'local' || videoProvider === 'google_drive') ? videoUrl : null}
        actions={actions as unknown as LiveMatchAction[]}
        sync={videoSync}
        expectedFilename={videoFilename || null}
        onChange={(s) => setVideoSync(s)}
        onPickVideoFile={(f) => onPickVideoFile(f)}
        onValidate={(mediaTime) => {
          const validated: VideoSyncState = { ...videoSyncRef.current, validated: true };
          const marker=validated.periodMarkers?.[String(q)];
          // Le lecteur de calage est distinct du lecteur de codage : transmettre
          // le repère de la période active, pas le dernier curseur de prévisualisation.
          const start=marker?.start ?? validated.periodMarkers?.['1']?.start ?? mediaTime;
          const target=Math.max(0,Number(start));
          pauseVideo();
          runningRef.current=false;
          setRunning(false);
          setVideoSync(validated);
          inspectionVideoTimeRef.current=target;
          lastProjectVideoTimeRef.current=target;
          seekVideo(target);
          if(actions.length===0){
            possessionStartRef.current=marker?.sourceStart ?? 0;
            possessionEndOverrideRef.current=null;
          }
          persistProjectState();
          setShowVideoSync(false);
          flash('Synchronisation vidéo validée ✓');
        }}
        onClose={() => setShowVideoSync(false)}
      />

      {/* §25 · popup clips COMMUNE — Historique & Timeline */}
      {screen === 'live' && sharedLive && (
        <div style={{position:'fixed',right:18,bottom:18,zIndex:9000,display:'flex',gap:8,alignItems:'center',background:'#111',color:'#fff',padding:'9px 12px',borderRadius:14,boxShadow:'0 8px 30px #0004'}}>
          <span style={{fontSize:12}}><b>● MUTUALISÉ</b> · {codingMode === 'live-individual' ? '🏀 INDIV · maître' : '⚡ MARQUEURS · suit l’individuel'} · {sharedLive.joinCode} · Q{sharedLive.currentPeriod} · {sharedLive.currentClock}</span>
          {codingMode === 'live' && <button type="button" onClick={()=>setShowPickQuick(true)} style={{padding:'7px 10px',borderRadius:9,fontWeight:900}}>PICK</button>}
          <button type="button" onClick={()=>window.open(`/management/live-mutualise?session=${sharedLive.id}`,'mybasket-coach-live','popup=yes,width=1500,height=950')} style={{padding:'7px 10px',borderRadius:9,fontWeight:900}}>📊 Voir la mutualisation ↗</button>
        </div>
      )}
      {showPickQuick && sharedLive && sharedLive.currentPossessionId && (
        <PickQuickTagger players={roster.filter(p=>onCourt.includes(p.id))} onClose={()=>setShowPickQuick(false)} onSave={async (pick)=>{
          await savePickEvent(sharedLive, sharedLive.currentPossessionId!, pick);
          setShowPickQuick(false); flash('Pick mutualisé enregistré ✓');
        }} />
      )}
      {historyCorrectionAction && (
        <div className="historyCorrectionBackdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setHistoryCorrectionAction(null);
        }}>
          <div className="historyCorrectionModal" role="dialog" aria-modal="true">
            <div className="historyCorrectionHead">
              <div><strong>Modifier l’action</strong><span>Choisis le premier tag qui n’est pas bon.</span></div>
              <button type="button" onClick={() => setHistoryCorrectionAction(null)}>×</button>
            </div>
            <div className="historyCorrectionInfo">
              <b>{periodLabel(historyCorrectionAction.q)} · {historyCorrectionAction.clock}</b>
              <span>{historyCorrectionAction.context === 'defense' ? 'Défense' : 'Attaque'}{historyCorrectionAction.actionType ? ` · ${String(historyCorrectionAction.actionType).replaceAll('-', ' ')}` : ''}</span>
            </div>
            <p className="historyCorrectionHint">
              Tout ce qui est avant reste inchangé. MyBasket te replace à l’étape choisie, puis tu continues normalement.
              À la validation, l’ancienne action est remplacée automatiquement.
            </p>
            <div className="historyCorrectionSteps">
              {historyCorrectionSteps(historyCorrectionAction).map((step, index) => (
                <button key={step.stage} type="button" onClick={() => chooseHistoryCorrectionStart(step.stage)}>
                  <span className="historyCorrectionStepNo">{index + 1}</span>
                  <span><b>{step.label}</b><small>{step.detail}</small></span>
                  <em>Reprendre ici →</em>
                </button>
              ))}
            </div>
            <div className="historyCorrectionFoot"><button type="button" onClick={() => setHistoryCorrectionAction(null)}>Annuler</button></div>
          </div>
        </div>
      )}

      <ActionClipsModal
        open={!!clipModal}
        actions={(clipModal?.items ?? []) as unknown as ClipAction[]}
        startIndex={clipModal?.index ?? 0}
        title={clipModal?.title ?? ''}
        videoUrl={(videoProvider === 'local' || videoProvider === 'google_drive') ? videoUrl : ''}
        sync={videoSync}
        onClose={() => setClipModal(null)}
        onAddToMontage={(a: ClipAction) => addToMontage(a as unknown as StatA)}
        onSendSelection={(rows) => sendSelectedToMontage(rows as unknown as StatA[])}
        onSaveNote={(a: ClipAction, note: string) => { if (a.id) { setClipEdit(a.id, { note }); flash('Note enregistrée'); } }}
        onTrim={(a: ClipAction, cs: number, ce: number) => { if (a.id) { setClipEdit(a.id, { trimStart: cs, trimEnd: ce }); flash('Rognage enregistré'); } }}
        getEdit={(a: ClipAction) => a.id ? getClipEdit(a.id) : undefined}
        describe={(a: ClipAction) => describe(a as unknown as StatA, find).t}
        playerName={(id: string | null | undefined) => { const p = find(id ?? null); return p ? `#${p.num} ${p.name}` : undefined; }}
        tempsFortLabel={(id: string | null | undefined) => tags.label(id ?? '')}
      />
      {showReportExport && (
        <div role="dialog" aria-modal="true" aria-label="Exporter le rapport PDF" style={{position:'fixed',inset:0,zIndex:10000,background:'rgba(5,10,18,.72)',display:'grid',placeItems:'center',padding:20}}>
          <div style={{width:'min(760px,96vw)',maxHeight:'92vh',overflowY:'auto',background:'#111a2a',border:'1px solid rgba(212,162,76,.4)',borderRadius:16,padding:18,boxShadow:'0 24px 70px rgba(0,0,0,.45)'}}>
            <div style={{fontSize:18,fontWeight:900,color:'#fff',marginBottom:12}}>Analyses du rapport</div>
            <div style={{fontSize:13,fontWeight:800,color:'#fff',marginBottom:6}}>Analyse match / équipe</div>
            <textarea autoFocus value={reportComment} onChange={(e)=>setReportComment(e.target.value)} placeholder={'• Point collectif\n• Point de vigilance\n• Axe de travail'} rows={5} style={{width:'100%',boxSizing:'border-box',resize:'vertical',minHeight:105,borderRadius:11,border:'1px solid #344159',background:'#0b1422',color:'#fff',padding:12,font:'inherit',lineHeight:1.5,outline:'none'}} />
            <div style={{fontSize:13,fontWeight:800,color:'#fff',margin:'14px 0 6px'}}>Analyse joueur</div>
            <textarea value={reportPlayerAnalysis} onChange={(e)=>setReportPlayerAnalysis(e.target.value)} placeholder={'• Joueur : point fort / point à travailler\n• Autre observation individuelle'} rows={5} style={{width:'100%',boxSizing:'border-box',resize:'vertical',minHeight:105,borderRadius:11,border:'1px solid #344159',background:'#0b1422',color:'#fff',padding:12,font:'inherit',lineHeight:1.5,outline:'none'}} />
            <div style={{display:'flex',justifyContent:'flex-end',gap:8,flexWrap:'wrap',marginTop:14}}>
              <button className="ghost" onClick={()=>setShowReportExport(false)}>Annuler</button>
              <button className="ghost" onClick={()=>{setShowReportExport(false);void exportMatchReportPDF('','');}}>Exporter sans analyse</button>
              <button className="ghost on" onClick={()=>{const matchAnalysis=reportComment,playerAnalysis=reportPlayerAnalysis;setShowReportExport(false);void exportMatchReportPDF(matchAnalysis,playerAnalysis);}}>Exporter le rapport</button>
            </div>
          </div>
        </div>
      )}
      <Style />
    </div>
  );

  /* ---------- rendu d'une étape ---------- */
  function head(t: string, s?: string) {
    const titleKeys:Record<string,string>={'Système de jeu':'system','Temps fort':'temps',"Défense sur l'écran":'coverage',"Type d'action":draft.context==='defense'?'def-action':'att-action',"Action du joueur":draft.context==='defense'?'def-action':'att-action','Conséquence':'rebound','Faute commise':'foul','Faute provoquée':'foul'};
    const stageKeys:Record<string,string>={systeme:'system',temps:'temps',action:draft.context==='defense'?'def-action':'att-action',coverage:'coverage',result:'result',rebound:'rebound'};
    const customTitle=profileConfig?.blockTitles?.[(stageKeys[stage]||titleKeys[t]) as keyof NonNullable<LiveCodingProfile['blockTitles']>];
    return <div className="wzhead"><div className="wzstep">{NAV[navIdx].toUpperCase()}</div><div className="wztitle">{customTitle||t}</div>{s && <div className="wzsub">{s}</div>}</div>; }
  function tileGrid(arr: { id: string; label: string; ic?: string }[], sel: string, fn: (id: string) => void) {
    return <div className="grid c3">{arr.map((o) => { const labelSize = o.label.length > 24 ? 'xs' : o.label.length > 16 ? 'sm' : o.label.length > 11 ? 'md' : ''; return <button key={o.id} className={`bt ${sel === o.id ? 'active' : ''}`} onClick={() => fn(o.id)}><span className="ic">{o.ic || '•'}</span><span className="lbl" data-label-size={labelSize}>{o.label}</span></button>; })}</div>;
  }
  function players3(sel: string | null, fn: (id: string) => void) {
    return <div className="grid c3">{floor.map((p) => <button key={p.id} className={`pl ${sel === p.id ? 'active' : ''}`} onClick={() => fn(p.id)}><Av p={p} /><span className="num">{p.num}</span><span className="nm">{p.name}</span></button>)}</div>;
  }
  function ftSeq() {
    const done = draft.ftResults || [];
    return (<>
      <div className="sublbl">Clique chaque lancer dans l'ordre : marqué / loupé</div>
      <div className="seg">{Array.from({ length: draft.ftAttempts }).map((_, i) => { const r = done[i]; const cur = i === done.length; return <button key={i} className={`segb ${r === 'made' ? 'active' : ''}`} disabled style={{ outline: cur ? '2px solid var(--gold)' : 'none', opacity: r === 'miss' ? 0.55 : 1 }}>LF{i + 1}{r ? (r === 'made' ? ' ✓' : ' ✗') : ''}</button>; })}</div>
      {done.length < draft.ftAttempts && <><button className="res made" onClick={() => ftSet(true)}>✓ LF{done.length + 1} marqué</button><button className="res miss" onClick={() => ftSet(false)}>✕ LF{done.length + 1} loupé</button></>}
    </>);
  }

  /* ============ V7 · onglets de travail (historique / matrice / montage / joueurs) ============ */
  function mxCat(a: StatA): string {
    const at = a.actionType;
    if (at === 'tir') return a.shotResult === 'made' ? 'made' : 'missed';
    if (at === 'faute-provoquee') return 'foul';
    if (at === 'perte' || at === 'perte-adverse') return 'to';
    if (at === 'interception') return 'stl';
    return 'other';
  }
  const MX_COLS: { id: string; label: string }[] = [
    { id: 'made', label: 'Marqué' }, { id: 'missed', label: 'Manqué' },
    { id: 'foul', label: 'Faute prov.' }, { id: 'to', label: 'Perte' }, { id: 'stl', label: 'Interc.' },
  ];
  function mxFiltered(): StatA[] {
    return actions.filter((a) => {
      if (mxPlayer !== 'all' && a.playerId !== mxPlayer) return false;
      if (mxPeriod !== 'all' && String(a.q) !== mxPeriod) return false;
      if (mxSide !== 'all' && a.context !== mxSide) return false;
      if (mxShotRes !== 'all') { if (a.actionType !== 'tir' || a.shotResult !== mxShotRes) return false; }
      if (mxShotType !== 'all') { if (a.shotType !== mxShotType) return false; }
      return true;
    });
  }

  function renderHistoryList() {
    const base = mxFiltered();
    const unique = <T,>(values: T[]) => Array.from(new Set(values));

    const systemValueOf = (a: StatA) =>
      String(a.systemeName || a.systemeJeu || a.systemeSlot || '');
    const resultValueOf = (a: StatA) => String(a.shotResult || '');
    const zoneValueOf = (a: StatA) => String(a.zone || '');
    const reboundValueOf = (a: StatA) => String(a.reboundType || '');

    const filterOptions = {
      contexts: unique(base.map((a) => a.context).filter(Boolean) as string[]),
      systems: unique(base.map((a) => systemValueOf(a)).filter(Boolean)),
      tempsForts: unique(base.map((a) => a.tempsFort).filter(Boolean) as string[]),
      actions: unique(base.map((a) => a.actionType).filter(Boolean) as string[]),
      shotTypes: unique(base.map((a) => a.shotType).filter(Boolean) as string[]),
      results: unique(base.map((a) => resultValueOf(a)).filter(Boolean)),
      zones: unique(base.map((a) => zoneValueOf(a)).filter(Boolean)),
      players: unique(base.map((a) => a.playerId).filter(Boolean) as string[]),
      rebounds: unique(base.map((a) => reboundValueOf(a)).filter(Boolean)),
    };

    const passesAdvanced = (a: StatA) => {
      if (historyAdvancedFilters.contexts.length && !historyAdvancedFilters.contexts.includes(String(a.context || ''))) return false;
      if (historyAdvancedFilters.systems.length && !historyAdvancedFilters.systems.includes(systemValueOf(a))) return false;
      if (historyAdvancedFilters.tempsForts.length && !historyAdvancedFilters.tempsForts.includes(String(a.tempsFort || ''))) return false;
      if (historyAdvancedFilters.actions.length && !historyAdvancedFilters.actions.includes(String(a.actionType || ''))) return false;
      if (historyAdvancedFilters.shotTypes.length && !historyAdvancedFilters.shotTypes.includes(String(a.shotType || ''))) return false;
      if (historyAdvancedFilters.results.length && !historyAdvancedFilters.results.includes(resultValueOf(a))) return false;
      if (historyAdvancedFilters.zones.length && !historyAdvancedFilters.zones.includes(zoneValueOf(a))) return false;
      if (historyAdvancedFilters.players.length && !historyAdvancedFilters.players.includes(String(a.playerId || ''))) return false;
      if (historyAdvancedFilters.rebounds.length && !historyAdvancedFilters.rebounds.includes(reboundValueOf(a))) return false;
      return true;
    };

    const search = historySearch.trim().toLowerCase();

    const filtered = base.filter((a) => {
      if (!passesAdvanced(a)) return false;
      if (historyScope === 'attaque' && a.context !== 'attaque') return false;
      if (historyScope === 'defense' && a.context !== 'defense') return false;
      if (historyScope === 'made' && a.shotResult !== 'made') return false;
      if (historyScope === 'missed' && a.shotResult !== 'missed') return false;
      if (!search) return true;

      const p = find(a.playerId);
      const haystack = [
        periodLabel(a.q),
        a.clock,
        a.context,
        p?.name,
        p?.num,
        systemValueOf(a),
        a.tempsFort ? tags.label(a.tempsFort) : '',
        a.actionType,
        a.shotType,
        a.shotResult,
        a.zone ? zoneById(a.zone)?.shortLabel || a.zone : '',
        a.reboundType,
        describe(a, find).t,
      ].filter(Boolean).join(' ').toLowerCase();

      return haystack.includes(search);
    });

    const renderFilterGroup = (
      title: string,
      key: keyof typeof historyAdvancedFilters,
      values: string[],
      labelOf: (value: string) => string = (value) => value.replaceAll('-', ' '),
    ) => {
      if (!values.length) return null;
      return (
        <div className="historyFilterGroup">
          <b>{title}</b>
          <div className="historyFilterChecks">
            {values.map((value) => {
              const checked = historyAdvancedFilters[key].includes(value);
              return (
                <label key={`${key}:${value}`} className={`historyCheck ${checked ? 'on' : ''}`}>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleHistoryFilter(key, value)}
                  />
                  <span>{labelOf(value)}</span>
                </label>
              );
            })}
          </div>
        </div>
      );
    };

    const visible = filtered.slice().reverse();

    return (
      <div className="historyWritten">
        <div className="historyToolbar">
          <div className="historySearchWrap">
            <span>⌕</span>
            <input
              value={historySearch}
              onChange={(e) => setHistorySearch(e.target.value)}
              placeholder="Rechercher joueur, système, action, zone..."
            />
          </div>

          <div className="historyScopes">
            {[
              ['all', 'Tous'],
              ['attaque', 'Attaque'],
              ['defense', 'Défense'],
              ['made', 'Marqués'],
              ['missed', 'Ratés'],
            ].map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={historyScope === value ? 'on' : ''}
                onClick={() => setHistoryScope(value as typeof historyScope)}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            className={`historyFilterBtn ${historyFiltersOpen ? 'on' : ''}`}
            onClick={() => setHistoryFiltersOpen((value) => !value)}
          >
            ⚲ Filtres
            {historyAdvancedFilterCount > 0 && <b>{historyAdvancedFilterCount}</b>}
          </button>

          <span className="historyCount">{visible.length} clip{visible.length > 1 ? 's' : ''}</span>
        </div>

        {historyFiltersOpen && (
          <div className="historyFilterPanel">
            <div className="historyFilterPanelHead">
              <div>
                <b>Filtrer les clips</b>
                <span>Les familles cochées se combinent entre elles.</span>
              </div>
              <button
                type="button"
                onClick={resetHistoryAdvancedFilters}
                disabled={historyAdvancedFilterCount === 0}
              >
                Réinitialiser
              </button>
            </div>

            <div className="historyFilterGrid">
              {renderFilterGroup('Contexte', 'contexts', filterOptions.contexts, (value) =>
                value === 'attaque' ? 'Attaque' : value === 'defense' ? 'Défense' : value
              )}
              {renderFilterGroup('Systèmes', 'systems', filterOptions.systems, (value) =>
                SYSTEMES_JEU.find((item) => item.id === value)?.label ||
                systemForSlot(value)?.title ||
                value
              )}
              {renderFilterGroup('Temps forts', 'tempsForts', filterOptions.tempsForts, (value) =>
                tags.label(value)
              )}
              {renderFilterGroup('Actions', 'actions', filterOptions.actions)}
              {renderFilterGroup('Type de tir', 'shotTypes', filterOptions.shotTypes)}
              {renderFilterGroup('Résultat', 'results', filterOptions.results, (value) =>
                value === 'made' ? 'Marqué' : value === 'missed' ? 'Raté' : value
              )}
              {renderFilterGroup('Zones', 'zones', filterOptions.zones, (value) =>
                zoneById(value)?.shortLabel || value
              )}
              {renderFilterGroup('Joueurs', 'players', filterOptions.players, (value) => {
                const p = find(value);
                return p ? `#${p.num} ${p.name}` : value;
              })}
              {renderFilterGroup('Rebonds', 'rebounds', filterOptions.rebounds, (value) =>
                value === 'off' ? 'Offensif' : value === 'def' ? 'Défensif' : value
              )}
            </div>
          </div>
        )}

        <div className="historyWrittenList">
          {visible.length === 0 && <div className="hist-empty">Aucun clip ne correspond à ces filtres.</div>}

          {visible.map((a) => {
            const d = describe(a, find);
            const p = find(a.playerId);
            const hasClip = a.videoTime != null || a.clipStart != null;
            const possessionStart = Number(a.possessionStart ?? a.clipStart ?? a.videoTime ?? 0);
            const possessionEnd = Math.max(possessionStart, Number(a.possessionEnd ?? a.clipEnd ?? possessionStart));
            const possessionDuration = Math.max(0, possessionEnd - possessionStart);
            const expanded = Boolean(historyExpanded[a.id]);

            const systemName =
              a.systemeName ||
              SYSTEMES_JEU.find((item) => item.id === (a.systemeJeu || a.systemeSlot))?.label ||
              a.systemeSlot;

            const commonShortStart = Math.max(
              possessionStart,
              Number(a.clipStart ?? a.possessionStart ?? possessionStart),
            );
            const commonShortEnd = possessionEnd;

            const eventClips = [
              systemName ? { key: 'system', label: `Système · ${systemName}`, kind: 'system' as const } : null,
              a.tempsFort ? { key: 'tempo', label: `Temps fort · ${tags.label(a.tempsFort)}`, kind: 'short' as const } : null,
              a.playerId ? { key: 'player', label: `Joueur · ${p ? `#${p.num} ${p.name}` : a.playerId}`, kind: 'short' as const } : null,
              (a.actionType === 'tir' || a.shotType) ? { key: 'shot', label: `Tir · ${a.shotType || 'Tir'}`, kind: 'short' as const } : null,
              a.shotResult ? {
                key: 'result',
                label: `Résultat · ${a.shotType || 'Tir'} ${a.shotResult === 'made' ? 'marqué' : a.shotResult === 'missed' ? 'raté' : a.shotResult}`,
                kind: 'short' as const,
              } : null,
              a.assist && a.assistPlayerId ? {
                key: 'assist',
                label: `Passe décisive · ${find(a.assistPlayerId) ? `#${find(a.assistPlayerId)!.num} ${find(a.assistPlayerId)!.name}` : a.assistPlayerId}`,
                kind: 'short' as const,
              } : null,
              a.reboundType ? {
                key: 'rebound',
                label: `Rebond · ${a.reboundType === 'off' ? 'offensif' : a.reboundType === 'def' ? 'défensif' : a.reboundType}`,
                kind: 'short' as const,
              } : null,
            ].filter(Boolean) as Array<{ key: string; label: string; kind: 'system' | 'short' }>;

            return (
              <div className="historyPossessionBlock" key={a.id}>
                <div className="historyPossessionRow">
                  <button
                    type="button"
                    className={`historyExpand ${expanded ? 'open' : ''}`}
                    onClick={() => setHistoryExpanded((current) => ({ ...current, [a.id]: !current[a.id] }))}
                    disabled={eventClips.length === 0}
                  >
                    {expanded ? '⌄' : '›'}
                  </button>

                  <div className="historyActionTime">
                    <b>{periodLabel(a.q)} · {a.clock}</b>
                    <span>{a.context === 'defense' ? 'DÉFENSE' : 'ATTAQUE'}</span>
                  </div>

                  <div className="historyActionContent">
                    <div className="historyActionHeadline">
                      <strong>{p ? `#${p.num} ${p.name}` : a.opponentPlayerName || 'Possession collective'}</strong>
                      <em>{d.t}</em>
                    </div>
                    <div className="historyTags">
                      <button type="button" className={`historyTag historyTagEdit ${a.context || ''}`} onClick={() => beginHistoryCorrection(a, 'context')} title="Changer Attaque / Défense">
                        {a.context === 'defense' ? 'Défense' : 'Attaque'}
                      </button>
                      {a.evaluation && (
                        <span className={`historyTag evaluation-${a.evaluation}`}>
                          {a.context === 'defense' ? 'Défense' : 'Attaque'} {a.evaluation === 'positive' ? '+' : '−'}
                        </span>
                      )}
                      {systemName && <button type="button" className="historyTag historyTagEdit system" onClick={() => beginHistoryCorrection(a, 'systeme')} title="Changer le système">{systemName}</button>}
                      {a.tempsFort && <button type="button" className="historyTag historyTagEdit tempo" onClick={() => beginHistoryCorrection(a, 'temps')} title="Changer le temps fort">{tags.label(a.tempsFort)}</button>}
                      {a.actionType && <button type="button" className="historyTag historyTagEdit action" onClick={() => beginHistoryCorrection(a, 'action')} title="Changer l'action">{String(a.actionType).replaceAll('-', ' ')}</button>}
                      {a.shotType && <button type="button" className="historyTag historyTagEdit shot" onClick={() => beginHistoryCorrection(a, 'result')} title="Changer le tir">{a.shotType}</button>}
                      {a.shotResult && (
                        <button type="button" className={`historyTag historyTagEdit ${a.shotResult}`} onClick={() => beginHistoryCorrection(a, 'result')} title="Changer le résultat">
                          {a.shotResult === 'made' ? 'Marqué' : a.shotResult === 'missed' ? 'Raté' : a.shotResult}
                        </button>
                      )}
                      {a.zone && <button type="button" className="historyTag historyTagEdit zone" onClick={() => beginHistoryCorrection(a, 'zone')} title="Changer la zone">{zoneById(a.zone)?.shortLabel || a.zone}</button>}
                      {a.reboundFoulPlayerId && (
                        <button type="button" className="historyTag historyTagEdit action" onClick={() => beginHistoryCorrection(a, 'rebound-foul-player')}>
                          {a.foulOutcome === 'rebound-foul-committed' ? '🟨 ' : '🔔 '}
                          {find(a.reboundFoulPlayerId)?.name || 'Joueur'}
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="historyActionButtons">
                    <button
                      type="button"
                      className={`hplay ${hasClip ? 'has' : ''}`}
                      onClick={() => {
                        const list = visible;
                        openClipModal('Possessions', list, list.findIndex((item) => item.id === a.id));
                      }}
                    >
                      ▶ <span>{possessionDuration.toFixed(1)}s</span>
                    </button>
                    <button className="hadd" onClick={() => addToMontage(a)}>⭐</button>
                    <button
                      type="button"
                      className="historyEditBtn"
                      onClick={() => openHistoryCorrection(a)}
                      title="Choisir à partir de quel tag reprendre la correction"
                    >
                      Modifier
                    </button>
                    <button
                      type="button"
                      className="historyDeleteBtn"
                      onClick={() => removeAction(a.id)}
                      title="Supprimer cette action"
                    >
                      Supprimer
                    </button>
                  </div>
                </div>

                {expanded && eventClips.length > 0 && (
                  <div className="historyMiniClips">
                    <div className="historyMiniClipsHead">
                      <span>Clips de la possession</span>
                      <b>{eventClips.length}</b>
                    </div>

                    {eventClips.map((clip) => {
                      const miniStart = clip.kind === 'system' ? possessionStart : commonShortStart;
                      const miniEnd = Math.max(miniStart + 0.25, commonShortEnd);
                      const duration = Math.max(0.25, miniEnd - miniStart);
                      const clipId = `${a.id}::${clip.key}`;

                      const miniAction: StatA = {
                        ...a,
                        id: clipId,
                        videoTime: miniStart,
                        clipStart: miniStart,
                        clipEnd: miniEnd,
                        possessionStart: miniStart,
                        possessionEnd: miniEnd,
                      };

                      return (
                        <div className={`historyMiniClip clip-${clip.key}`} key={clip.key}>
                          <div className="historyMiniClipInfo">
                            <b>{clip.label}</b>
                            <small>{fmt(Math.round(miniStart))} → {fmt(Math.round(miniEnd))}</small>
                          </div>
                          <span className="historyMiniClipDuration">{duration.toFixed(1)}s</span>
                          <button type="button" className="miniPlay" onClick={() => openClipModal(clip.label, [miniAction], 0)}>▶</button>
                          <button
                            type="button"
                            className={`miniFavorite ${favoriteClips[clipId] ? 'favorite' : ''}`}
                            onClick={() => toggleFavoriteClip(clipId)}
                            title="Favori"
                          >
                            {favoriteClips[clipId] ? '★' : '☆'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  function renderTimeline() {
    const list = mxFiltered();

    const clipStartOf = (a: StatA) =>
      Math.max(0, Number(a.possessionStart ?? a.clipStart ?? a.videoTime ?? 0) || 0);

    const clipEndOf = (a: StatA) => {
      const startValue = clipStartOf(a);
      const raw = Number(a.possessionEnd ?? a.clipEnd ?? startValue + 2);
      return Math.max(startValue + 0.35, Number.isFinite(raw) ? raw : startValue + 2);
    };

    const clipDurationOf = (a: StatA) => Math.max(0.35, clipEndOf(a) - clipStartOf(a));

    // La timeline utilise la durée TOTALE de la vidéo comme référence.
    // Si aucune vidéo locale n'est disponible/chargée, on garde la durée
    // calculée depuis les clips comme fallback.
    const codedEndSeconds = Math.max(
      1,
      ...list.map((a) => clipEndOf(a)),
    );

    const loadedVideoDuration =
      videoProvider === 'local' &&
      videoRef.current &&
      Number.isFinite(videoRef.current.duration) &&
      videoRef.current.duration > 0
        ? videoRef.current.duration
        : 0;

    const totalSeconds = Math.max(
      1,
      loadedVideoDuration || codedEndSeconds,
    );

    const unique = <T,>(values: T[]) => Array.from(new Set(values));
    const systemValues = unique(
      list.map((a) => a.systemeName || a.systemeJeu || a.systemeSlot).filter(Boolean) as string[],
    );
    const tfValues = unique(list.map((a) => a.tempsFort).filter(Boolean) as string[]);
    const actionValues = unique(list.map((a) => a.actionType).filter(Boolean) as string[]);
    const customValues = unique(Object.values(clipThemeAssignments).flat()) as string[];

    type TimelineRow = {
      key: string;
      label: string;
      group: string;
      color: string;
      test: (a: StatA) => boolean;
    };

    const rows: TimelineRow[] = [
      // Piste maîtresse : tous les clips, exactement comme un outil de tagging vidéo.
      { key: 'all:clips', label: 'Tous les clips', group: 'Clips', color: '#d4a24c', test: () => true },
      { key: 'ctx:attaque', label: 'Attaque', group: 'Contexte', color: '#ff7a18', test: (a: StatA) => a.context === 'attaque' },
      { key: 'ctx:defense', label: 'Défense', group: 'Contexte', color: '#168ad4', test: (a: StatA) => a.context === 'defense' },
      ...systemValues.map((value) => ({
        key: `sys:${value}`,
        label: value,
        group: 'Systèmes',
        color: '#7c5cff',
        test: (a: StatA) => (a.systemeName || a.systemeJeu || a.systemeSlot) === value,
      })),
      ...tfValues.map((value) => ({
        key: `tf:${value}`,
        label: tags.label(value),
        group: 'Temps forts',
        color: tags.color(value) || '#d4a24c',
        test: (a: StatA) => a.tempsFort === value,
      })),
      ...actionValues.map((value) => ({
        key: `act:${value}`,
        label: String(value).replace(/-/g, ' '),
        group: 'Actions',
        color: '#d94b71',
        test: (a: StatA) => a.actionType === value,
      })),
      { key: 'res:made', label: 'Tirs marqués', group: 'Résultats', color: '#22c55e', test: (a: StatA) => a.shotResult === 'made' },
      { key: 'res:missed', label: 'Tirs ratés', group: 'Résultats', color: '#ef4444', test: (a: StatA) => a.shotResult === 'missed' },
      { key: 'reb:off', label: 'Rebond offensif', group: 'Conséquences', color: '#f59e0b', test: (a: StatA) => a.reboundType === 'off' },
      { key: 'reb:def', label: 'Rebond défensif', group: 'Conséquences', color: '#06b6d4', test: (a: StatA) => a.reboundType === 'def' },
      ...customValues.map((value) => ({
        key: `custom:${value}`,
        label: value,
        group: 'Collections',
        color: '#d4a24c',
        test: (a: StatA) => (clipThemeAssignments[a.id] || []).includes(value),
      })),
    ].filter((row) => list.some(row.test));

    const visibleRows = rows.filter((row) => !timelineHiddenRows[row.key]);
    const grouped = unique(rows.map((row) => row.group));

    const openRowClips = (row: TimelineRow) => {
      const clips = list.filter(row.test);
      if (clips.length) openClipModal(row.label, clips, 0);
    };

    const fmtDuration = (seconds: number) =>
      seconds < 10 ? `${seconds.toFixed(1)}s` : `${Math.round(seconds)}s`;

    const eventLabel = (a: StatA) => {
      const p = find(a.playerId);
      if (a.actionType === 'tir') {
        const result = a.shotResult === 'made' ? '✓' : a.shotResult === 'missed' ? '✕' : '';
        return `${p ? `#${p.num} ` : ''}${a.shotType || 'Tir'} ${result}`.trim();
      }
      if (a.actionType) return `${p ? `#${p.num} ` : ''}${String(a.actionType).replace(/-/g, ' ')}`.trim();
      return p ? `#${p.num} ${p.name}` : periodLabel(a.q);
    };

    const rulerTicks = Math.max(7, timelineZoom * 6 + 1);

    return (
      <div className={`proTimeline ${timelineCompact ? 'compact' : ''}`}>
        <div className="proTimelineToolbar">
          <div>
            <b>Timeline vidéo</b>
            <span>
              {visibleRows.length} pistes · {list.length} clips · vidéo {fmt(Math.round(totalSeconds))}
            </span>
          </div>

          <div className="proTimelineTools">
            <div className="timelineZoomTools" aria-label="Zoom timeline">
              <button
                onClick={() => setTimelineZoom((z) => (z === 8 ? 4 : z === 4 ? 2 : 1))}
                disabled={timelineZoom === 1}
                title="Dézoomer"
              >−</button>
              <span>{timelineZoom}×</span>
              <button
                onClick={() => setTimelineZoom((z) => (z === 1 ? 2 : z === 2 ? 4 : 8))}
                disabled={timelineZoom === 8}
                title="Zoomer"
              >＋</button>
            </div>
            <button className={timelineCompact ? 'on' : ''} onClick={() => setTimelineCompact((value) => !value)}>
              Vue compacte
            </button>
            <button onClick={() => setTimelineHiddenRows({})}>Tout afficher</button>
          </div>
        </div>

        <div className="timelineHorizontalScroll">
          <div className="timelineCanvas" style={{ width: `${timelineZoom * 100}%` }}>
            <div className="timelineRuler">
              <div className="timelineRulerLabel">Temps vidéo</div>
              <div className="timelineRulerTrack">
                {Array.from({ length: rulerTicks }).map((_, index) => {
                  const value = (totalSeconds * index) / Math.max(1, rulerTicks - 1);
                  return (
                    <span key={index} style={{ left: `${(index / Math.max(1, rulerTicks - 1)) * 100}%` }}>
                      {fmt(Math.round(value))}
                    </span>
                  );
                })}
              </div>
            </div>

            <div className="timelineMatrix">
              {grouped.map((group) => (
                <div className="timelineGroup" key={group}>
                  <div className="timelineGroupTitle">{group}</div>

                  {rows.filter((row) => row.group === group).map((row) => {
                    const hidden = Boolean(timelineHiddenRows[row.key]);
                    const events = list.filter(row.test);

                    return (
                      <div className={`timelineLane ${hidden ? 'hidden' : ''}`} key={row.key}>
                        <button
                          className="timelineLaneLabel"
                          onDoubleClick={() => openRowClips(row)}
                          onClick={() =>
                            setTimelineHiddenRows((current) => ({
                              ...current,
                              [row.key]: !current[row.key],
                            }))
                          }
                          title="Cliquer pour masquer/afficher · double-clic pour revoir toute la piste"
                        >
                          <i style={{ background: row.color }} />
                          <span>{row.label}</span>
                          <b>{events.length}</b>
                        </button>

                        {!hidden && (
                          <div className="timelineLaneTrack">
                            {events.map((a) => {
                              const startValue = clipStartOf(a);
                              const endValue = clipEndOf(a);
                              const duration = clipDurationOf(a);

                              const left = Math.max(0, Math.min(99.8, (startValue / totalSeconds) * 100));
                              // La largeur représente RÉELLEMENT la durée. Le min-width CSS
                              // garantit seulement que les clips très courts restent cliquables.
                              const width = Math.max(0.08, ((endValue - startValue) / totalSeconds) * 100);
                              const p = find(a.playerId);
                              const listIndex = events.findIndex((item) => item.id === a.id);

                              return (
                                <button
                                  key={`${row.key}:${a.id}`}
                                  className={`timelineEventBlock ${a.context === 'attaque' ? 'attack' : a.context === 'defense' ? 'defense' : ''}`}
                                  style={{
                                    left: `${left}%`,
                                    width: `${width}%`,
                                    background: row.color,
                                  }}
                                  onClick={() => openClipModal(row.label, events, listIndex)}
                                  title={`${periodLabel(a.q)} ${a.clock} · ${p ? `#${p.num} ${p.name}` : 'Action'} · ${describe(a, find).t} · Clip ${fmtDuration(duration)}`}
                                >
                                  <span className="timelineEventText">{eventLabel(a)}</span>
                                  <span className="timelineDurationPill">{fmtDuration(duration)}</span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}

              {rows.length === 0 && <div className="hist-empty">Aucun clip à afficher.</div>}
            </div>
          </div>
        </div>
      </div>
    );
  }

  function renderMatrix() {
    const list = mxFiltered();
    const tfKeys = (tags.active && tags.active.length ? tags.active.map((t: any) => t.key) : TEMPS.map((t) => t.id));
    const cellActions = mxCell ? list.filter((a) => a.tempsFort === mxCell.tf && mxCat(a) === mxCell.cat) : [];
    return (
      <div className="mx-wrap">
        <div className="mx-filters">
          <select value={mxPlayer} onChange={(e) => { setMxPlayer(e.target.value); setMxCell(null); }}>
            <option value="all">Tous les joueurs</option>
            {roster.map((p) => <option key={p.id} value={p.id}>#{p.num} {p.name}</option>)}
          </select>
          <select value={mxPeriod} onChange={(e) => { setMxPeriod(e.target.value); setMxCell(null); }}>
            <option value="all">Toutes périodes</option>
            {Object.keys(perQ).map((k) => <option key={k} value={k}>{periodLabel(+k)}</option>)}
          </select>
          <select value={mxSide} onChange={(e) => { setMxSide(e.target.value as any); setMxCell(null); }}>
            <option value="all">Attaque + Défense</option>
            <option value="attaque">Attaque</option>
            <option value="defense">Défense</option>
          </select>
          <select value={mxShotRes} onChange={(e) => { setMxShotRes(e.target.value as any); setMxCell(null); }}>
            <option value="all">Tirs : tous</option>
            <option value="made">Marqués</option>
            <option value="missed">Ratés</option>
          </select>
          <select value={mxShotType} onChange={(e) => { setMxShotType(e.target.value as any); setMxCell(null); }}>
            <option value="all">Type : tous</option>
            <option value="2PTS">2 PTS</option>
            <option value="3PTS">3 PTS</option>
            <option value="LF">LF</option>
          </select>
        </div>
        <div className="mx-scroll">
          <table className="mx-table">
            <thead>
              <tr><th className="mx-corner">Temps fort</th>{MX_COLS.map((c) => <th key={c.id}>{c.label}</th>)}<th>Pts</th><th>Pts/Act</th></tr>
            </thead>
            <tbody>
              {tfKeys.map((tf: string) => {
                const rows = list.filter((a) => a.tempsFort === tf);
                if (!rows.length) return null;
                const pts = rows.reduce((s, a) => s + ptsOf(a), 0);
                const ppa = rows.length ? pts / rows.length : 0;
                return (
                  <tr key={tf}>
                    <th className="mx-row" style={{ color: tags.color(tf) }}>{tags.emoji(tf)} {tags.label(tf)}</th>
                    {MX_COLS.map((c) => {
                      const n = rows.filter((a) => mxCat(a) === c.id).length;
                      const on = mxCell && mxCell.tf === tf && mxCell.cat === c.id;
                      return <td key={c.id} className={`mx-cell ${n ? 'has' : ''} ${on ? 'on' : ''}`} onClick={() => n && setMxCell(on ? null : { tf, cat: c.id })}>{n || ''}</td>;
                    })}
                    <td className="mx-pts">{pts}</td>
                    <td className={`mx-ppa ${ppa >= 1.1 ? 'good' : ppa > 0 && ppa < 0.85 ? 'bad' : ''}`}>{ppa ? ppa.toFixed(2) : '—'}</td>
                  </tr>
                );
              })}
              {list.length === 0 && <tr><td className="mx-empty" colSpan={MX_COLS.length + 3}>Aucune action (avec ces filtres).</td></tr>}
            </tbody>
          </table>
        </div>
        {mxCell && (
          <div className="mx-pop" onClick={() => setMxCell(null)}>
            <div className="mx-pop-card" onClick={(e) => e.stopPropagation()}>
              <div className="mx-detail-head">
                <b>{tags.emoji(mxCell.tf)} {tags.label(mxCell.tf)} · {MX_COLS.find((c) => c.id === mxCell.cat)?.label}</b>
                <button onClick={() => setMxCell(null)}>×</button>
              </div>
              <div className="mx-pop-list">
                {cellActions.length === 0 ? <div className="hist-empty">Aucune action.</div> : cellActions.map((a) => {
                  const p = find(a.playerId);
                  const hasClip = a.videoTime != null || a.clipStart != null;
                  return (
                    <div className="mx-arow" key={a.id}>
                      <span className="htime">{periodLabel(a.q)} {a.clock}</span>
                      <span className="hbody"><b>{p ? `#${p.num} ${p.name}` : '—'}</b><em>{describe(a, find).t}</em></span>
                      <button className={`hplay ${hasClip ? 'has' : ''}`} title={hasClip ? 'Revoir le clip' : 'Clip à synchroniser'} onClick={() => playClip(a)}>▶</button>
                      <button className="hadd" title="Ajouter au montage" onClick={() => addToMontage(a)}>⭐</button>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  function renderMontage() {
    const sel = montageItems.find((x) => x.caid === montageSel) || null;
    const inMontage = new Set(montageItems.map((x) => x.caid));
    // Bibliothèque : actions codées disponibles (clip vidéo prioritaire), non déjà ajoutées.
    const library = actions.filter((a) => !inMontage.has(a.id));
    return (
      <div className="mo3">
        {/* ---------- GAUCHE · Bibliothèque de clips ---------- */}
        <div className="mo-col">
          <div className="mo-col-h">Bibliothèque · {library.length} clip{library.length > 1 ? 's' : ''}</div>
          <div className="mo-col-b">
            {library.length === 0
              ? <div className="hist-empty">Toutes les actions codées sont déjà dans le montage.</div>
              : library.slice().reverse().map((a) => {
                const p = find(a.playerId);
                return (
                  <div className="mo-lib" key={a.id}>
                    <div className="mo-lib-tx">
                      <b>{tags.emoji(a.tempsFort)} {tags.label(a.tempsFort)}</b>
                      <small>{periodLabel(a.q)} {a.clock}{p ? ` · #${p.num}` : ''} · {describe(a, find).t}</small>
                    </div>
                    <button className="mo-lib-add" onClick={() => addToMontage(a)} title="Ajouter au montage">＋</button>
                  </div>
                );
              })}
          </div>
        </div>

        {/* ---------- CENTRE · Storyboard (montage final) ---------- */}
        <div className="mo-col">
          <div className="mo-col-h">
            <select className="mo-pick" value={montageId ?? ''} onChange={(e) => { const v = e.target.value; if (v) loadMontage(v); else newMontage(); }}>
              <option value="">➕ Nouveau montage</option>
              {savedMontages.map((m) => <option key={m.id} value={m.id}>{m.title || 'Montage'}</option>)}
            </select>
            <button className="mo-new" onClick={newMontage} title="Repartir d'un montage vierge">Nouveau</button>
            {montageLoading && <span className="mo-badge">⏳</span>}
          </div>
          <div className="mo-col-b">
            {montageItems.length === 0
              ? <div className="hist-empty">Ajoute des clips depuis la bibliothèque (＋), la popup clip (⭐), l'Historique ou la Matrice.</div>
              : montageItems.map((it, idx) => (
                <div className={`mo-item ${montageSel === it.caid ? 'sel' : ''}`} key={it.caid} onClick={() => setMontageSel(it.caid)}>
                  <span className="mo-num">{idx + 1}</span>
                  <div className="mo-body"><b>{it.label}</b><small>{it.sub}</small></div>
                  <div className="mo-ctrl">
                    <button disabled={idx === 0} onClick={(e) => { e.stopPropagation(); moveMontageItem(idx, -1); }}>▲</button>
                    <button disabled={idx === montageItems.length - 1} onClick={(e) => { e.stopPropagation(); moveMontageItem(idx, 1); }}>▼</button>
                    <button className="rm" onClick={(e) => { e.stopPropagation(); removeMontageItem(it.caid); if (montageSel === it.caid) setMontageSel(null); }}>✕</button>
                  </div>
                </div>
              ))}
          </div>
          <div className="mo-add">
            <button onClick={() => addMontageElement('image')}>🖼 Image</button>
            <button onClick={() => addMontageElement('slide')}>🟥 Diapo</button>
            <button onClick={() => addMontageElement('text')}>✎ Texte</button>
          </div>
        </div>

        {/* ---------- DROITE · Propriétés ---------- */}
        <div className="mo-col mo-props">
          <div className="mo-col-h">Propriétés</div>
          <div className="mo-col-b">
            {/* Propriétés du montage */}
            <label className="mo-f">Titre du montage
              <input value={montageTitle} onChange={(e) => setMontageTitle(e.target.value)} placeholder="Thème, joueur, temps fort…" />
            </label>
            <label className="mo-f">Note coach (montage)
              <textarea value={montageNote} onChange={(e) => setMontageNote(e.target.value)} placeholder="Note coach…" />
            </label>
            <div className="mo-sep" />
            {/* Propriétés de l'élément sélectionné */}
            {sel ? (
              <>
                <div className="mo-f-h">Élément sélectionné</div>
                <label className="mo-f">Titre
                  <input value={sel.label} onChange={(e) => updateMontageItem(sel.caid, { label: e.target.value })} />
                </label>
                <label className="mo-f">Note
                  <textarea value={sel.note} onChange={(e) => updateMontageItem(sel.caid, { note: e.target.value })} placeholder="Note sur cet élément…" />
                </label>
                <div className="mo-frow">
                  <label className="mo-f">Début (s)
                    <input type="number" value={sel.clipStart ?? ''} onChange={(e) => updateMontageItem(sel.caid, { clipStart: e.target.value === '' ? null : Number(e.target.value) })} />
                  </label>
                  <label className="mo-f">Fin (s)
                    <input type="number" value={sel.clipEnd ?? ''} onChange={(e) => updateMontageItem(sel.caid, { clipEnd: e.target.value === '' ? null : Number(e.target.value) })} />
                  </label>
                </div>
              </>
            ) : <div className="tip">Sélectionne un élément du storyboard pour éditer ses propriétés.</div>}
          </div>
          <div className="mo-foot">
            <span className="mo-badge">🎬 {montageItems.length} clip{montageItems.length > 1 ? 's' : ''}</span>
            <button className="mo-save" disabled={montageSaving || !montageItems.length} onClick={saveMontage}>{montageSaving ? '⏳ …' : (montageId ? '💾 Enregistrer les modifs' : '💾 Enregistrer')}</button>
            <button className="mo-export" disabled title="Bientôt disponible">⬇ Export vidéo (à venir)</button>
          </div>
        </div>
      </div>
    );
  }

  function renderStage() {
    if (sharedFollower && !['context','systeme','inbound','temps','coverage'].includes(stage)) {
      return <div className="tip"><p>Le résultat est codé dans LiveStats individuel.</p><button className="qbtn" onClick={() => commit(draft)}>✓ Ajouter ce marqueur</button><button className="qbtn" onClick={() => setStage('temps')}>Choisir un temps fort</button></div>;
    }
    const displayedStage = draft.context === 'defense' && (stage === 'pick-details' || stage === 'assist') ? 'result' : stage;
    switch (displayedStage) {
      case 'context':
        return <>{head(codingMode === 'live-individual' ? 'Phase individuelle' : 'Contexte de possession', codingMode === 'live-individual' ? 'Attaque : choisis d’abord le joueur · Défense : choisis d’abord le résultat' : 'Choix uniquement au début du quart-temps')}<div className="grid c2 big">
          <button className={`bt ${draft.context === 'attaque' ? 'active' : ''}`} onClick={() => ctxPick('attaque')}><span className="ic">↗</span><span className="lbl">ATTAQUE</span></button>
          <button className={`bt def ${draft.context === 'defense' ? 'active' : ''}`} onClick={() => ctxPick('defense')}><span className="ic">🛡</span><span className="lbl">DÉFENSE</span></button>
        </div></>;
      case 'inbound':
        return <>{head('Remise en jeu', 'Sortie / touche → choisis uniquement le type de remise en jeu')}<div className="grid c3 big">
          <button className={`bt ${draft.inbound === 'slob' ? 'active' : ''}`} onClick={() => inboundPick('slob')}><span className="ic">↔</span><span className="lbl">SLOB<br /><small className="mut">Côté</small></span></button>
          <button className={`bt ${draft.inbound === 'blob' ? 'active' : ''}`} onClick={() => inboundPick('blob')}><span className="ic">⎯</span><span className="lbl">BLOB<br /><small className="mut">Ligne de fond</small></span></button>
          <button className={`bt ${draft.inbound === 'premiere-moitie' ? 'active' : ''}`} onClick={() => inboundPick('premiere-moitie')}><span className="ic">◐</span><span className="lbl">PREMIÈRE MOITIÉ DE TERRAIN<br /><small className="mut">Aucun système associé</small></span></button>
        </div></>;
      case 'systeme': {
        const offensive = draft.context !== 'defense';
        const ordered = offensive ? orderOffensiveSystems(systemeButtons) : systemeButtons;
        return <><div className="stageHeadWithConfig">{head('Système de jeu', playbookId ? 'Systèmes du playbook associé' : 'Organisation de la possession')}<button className="stageConfigBtn" onClick={() => openCodingSettings('buttons')} title="Créer, renommer ou masquer des systèmes">⚙</button></div>
          <div className={`systemChoiceLayout ${offensive ? "offensiveSystemGrid" : ""}`}>
            {tileGrid(ordered, draft.systemeJeu, systemePick)}
          </div>
        </>;
      }
      case 'temps':
        return <><div className="stageHeadWithConfig">{head('Temps fort', 'Type de jeu')}<button className="stageConfigBtn" onClick={() => openCodingSettings('buttons')} title="Créer, renommer ou masquer des temps forts">⚙</button></div>{tileGrid(tempsFortsButtons, draft.tempsFort, tempsPick)}</>;
      case 'pick-details': {
        const pickPlayers = floor;
        const miniPlayers = (selected: string | null | undefined, onPick: (id:string)=>void, disabledId?: string | null) => (
          <div className="pickMiniPlayers">{pickPlayers.map((p) => (
            <button key={p.id} type="button" className={`pickMiniPlayer ${selected === p.id ? 'active' : ''}`} disabled={disabledId === p.id} onClick={() => onPick(p.id)} title={`#${p.num} ${p.name}`}>
              <Av p={p} cls="pickMiniAvatar" />
            </button>
          ))}</div>
        );
        const readyForActor = !!draft.pickHandlerId && !!draft.pickRollerId;
        return <>
          {head(tags.label(draft.tempsFort), 'Handler · Roller · Défense facultative · Qui réalise l’action')}
          <div className="pickLinkedBlock">
            <div className="pickLinkedRow"><div className="pickLinkedLabel"><b>Ball Handler</b><span>Utilise l’écran</span></div>{miniPlayers(draft.pickHandlerId, pickHandlerPick, draft.pickRollerId)}</div>
            <div className="pickLinkedRow"><div className="pickLinkedLabel"><b>Roller</b><span>Pose l’écran</span></div>{miniPlayers(draft.pickRollerId, pickRollerPick, draft.pickHandlerId)}</div>
            <div className="pickLinkedRow pickCoverageRow"><div className="pickLinkedLabel"><b>Défense</b><span>Facultatif</span></div><div className="pickCoverageChoices">{codingButtonsFor('coverage').map((c) => <button key={c.key} type="button" className={`pickCompactChoice ${draft.coverage === c.key ? 'active' : ''}`} onClick={() => pickCoveragePick(c.key)}>{c.label}</button>)}</div></div>
            <div className={`pickLinkedRow pickActorRow ${readyForActor ? '' : 'disabled'}`}><div className="pickLinkedLabel"><b>Qui réalise l’action ?</b><span>{readyForActor ? 'Choisis le joueur' : 'Renseigne Handler et Roller'}</span></div>{miniPlayers(draft.playerId, readyForActor ? pickActorPick : ()=>{})}</div>
          </div>
        </>;
      }
      case 'coverage':
        return <>{head("Défense sur l'écran", 'Comment défend-on le pick ?')}<div className="grid c3">{codingButtonsFor('coverage').map((c) => <button key={c.key} className={`chip ${draft.coverage === c.key ? 'active' : ''}`} onClick={() => covPick(c.key)}>{c.emoji ? c.emoji + ' ' : ''}{c.label}</button>)}</div></>;
      case "player": {
  if (codingMode === 'live-individual') {
    const title = draft.context === 'defense'
      ? draft.actionType === 'faute-commise' ? 'Qui commet la faute ?'
        : draft.actionType === 'interception' ? 'Qui réalise l’interception ?'
          : draft.actionType === 'contre' ? 'Qui réalise le contre ?'
            : 'Qui réalise l’action défensive ?'
      : 'Qui réalise l’action ?';
    return (
      <>
        {head('Joueur', title)}
        {players3(draft.playerId, playerPick)}
        {codingMode === 'live-individual' &&
          draft.context === 'attaque' &&
          draft.actionType === 'perte' && (
            <button
              className="chip"
              onClick={() => commit({ ...draft, playerId: null, actionType: 'perte' })}
            >
              👥 ÉQUIPE · balle perdue
            </button>
          )}
        {draft.context === 'defense' &&
          (draft.actionType === 'perte-adverse' || draft.actionType === 'interception') && (
          <button
            className="chip"
            style={{ marginTop: 10, width: "100%" }}
            onClick={() => commit({ ...draft, playerId: null })}
          >
            {draft.actionType === 'interception'
              ? '🏀 ÉQUIPE'
              : '🏀 ÉQUIPE · BP adverse sans interception'}
          </button>
        )}
      </>
    );
  }
  const canSkip =
    draft.context === "defense" &&
    CAN_TAG_PLAYER_DEF.includes(draft.actionType);

  return (
    <>
      {head(
        "Joueur",
        draft.actionType === "faute-commise"
          ? "Qui a commis la faute ?"
          : draft.context === "defense"
            ? "Qui réalise l'action défensive ?"
            : "Qui réalise l'action ?"
      )}

      {players3(draft.playerId, playerPick)}

      {canSkip && (
        <button
          className="chip"
          style={{ marginTop: 10, width: "100%" }}
          onClick={() => commit({ ...draft, playerId: null })}
        >
          {draft.actionType === "perte-adverse"
            ? "🏀 ÉQUIPE · BP adverse sans interception"
            : "🏀 ÉQUIPE"}
        </button>
      )}
    </>
  );
}
      case 'action': {
        if (codingMode === 'live-individual') {
          const opts = [
            { id:'tir', label:'Tir', ic:'🏀' },
            { id:'passe-decisive', label:'Passe décisive', ic:'🎯' },
            { id:'rebond-off', label:'Rebond offensif', ic:'🔄' },
            { id:'rebond-def', label:'Rebond défensif', ic:'🧲' },
            { id:'interception', label:'Interception', ic:'🖐' },
            { id:'perte', label:'Perte de balle', ic:'✖' },
            { id:'contre', label:'Contre', ic:'🛑' },
            { id:'faute-provoquee', label:'Faute provoquée', ic:'🔔' },
            { id:'faute-commise', label:'Faute commise', ic:'🟨' },
          ];
          return <>{head("Action du joueur", 'Pas de système ni de temps fort')}{tileGrid(opts, draft.actionType, actionPick)}</>;
        }
        const cfg = codingButtonsFor(draft.context === 'defense' ? 'def-action' : 'att-action');
        const opts = cfg.map((b) => ({ id: b.key, label: b.label, ic: b.emoji }));
        // Sécurité métier : ces fautes doivent rester accessibles dans TOUS les modes,
        // même si une personnalisation de boutons les a masquées ou oubliées.
        const mandatory = [
          { id:'faute-provoquee', label:'Faute provoquée', ic:'🔔' },
          { id:'faute-commise', label:'Faute commise', ic:'🟨' },
        ];
        mandatory.forEach((item) => { if (!opts.some((o) => o.id === item.id)) opts.push(item); });
        return <>{head("Type d'action", draft.context === 'defense' ? 'Action défensive' : 'Action offensive')}{tileGrid(opts, draft.actionType, actionPick)}</>;
      }
      case 'faute': {
        const fl = (key: string, fallback: string) => codingLabel('foul', key, fallback);

        if (draft.actionType === 'faute-technique') {
          return (
            <>
              {head('Faute technique', '1 LF pour l’équipe qui n’a pas pris la faute technique')}
              <div className="foulOutcomeGrid">
                <button className="chip" onClick={() => foulPick('technical-for')}>🟢 1 LF POUR MOI</button>
                <button className="chip" onClick={() => foulPick('technical-against')}>🔴 1 LF ADVERSE</button>
              </div>
            </>
          );
        }

        return draft.actionType === 'faute-commise'
          ? (
              <>
                {head('Faute commise', draft.foulOutcome === 'unsportsmanlike-committed-pending' ? 'Faute antisportive : choisis la réparation adverse. La possession reste à l’adversaire après les LF.' : (codingMode === 'live-individual' && draft.context === 'defense' ? 'Choisis maintenant la suite de la faute' : 'LF concédés, and-one, touche ou faute antisportive ?'))}
                {draft.foulOutcome === 'unsportsmanlike-committed-pending' ? (
                  <div className="foulOutcomeGrid">
                    <button className="chip" onClick={() => foulPick('usc-2plus1')}>2 + 1</button>
                    <button className="chip" onClick={() => foulPick('usc-3plus1')}>3 + 1</button>
                    <button className="chip" onClick={() => foulPick('usc-lf2')}>2 LF</button>
                    <button className="chip" onClick={() => foulPick('usc-lf3')}>3 LF</button>
                  </div>
                ) : <div className="foulOutcomeGrid">
                  <button className="chip foulTouch" onClick={() => { setDraft({...draft, foulOutcome:'unsportsmanlike-committed-pending'}); }}>🚨 Faute antisportive</button>
                  <button className="chip foulTouch" style={!codingButtonEnabled('foul','touche') ? {display:'none'} : undefined} onClick={() => foulPick('touche')}>{fl('touche','Touche')}</button>
                  <button className="chip" style={!codingButtonEnabled('foul','lf2') ? {display:'none'} : undefined} onClick={() => foulPick('lf2')}>{fl('lf2','2 LF')}</button>
                  <button className="chip" style={!codingButtonEnabled('foul','2plus1') ? {display:'none'} : undefined} onClick={() => foulPick('2plus1')}>{fl('2plus1','2pts + 1LF')}</button>
                  <button className="chip" style={!codingButtonEnabled('foul','lf3') ? {display:'none'} : undefined} onClick={() => foulPick('lf3')}>{fl('lf3','3 LF')}</button>
                  <button className="chip" style={!codingButtonEnabled('foul','3plus1') ? {display:'none'} : undefined} onClick={() => foulPick('3plus1')}>{fl('3plus1','3pts + 1LF')}</button>
                </div>}
              </>
            )
          : (
              <>
                {head('Faute provoquée', draft.foulOutcome === 'unsportsmanlike-pending' ? 'Faute antisportive : choisis la réparation. La possession reste à nous après les LF.' : 'Touche, lancers francs, and-one ou faute antisportive ?')}
                {draft.foulOutcome === 'unsportsmanlike-pending' ? (
                  <div className="foulOutcomeGrid">
                    <button className="chip" onClick={() => foulPick('us-2plus1')}>2 + 1</button>
                    <button className="chip" onClick={() => foulPick('us-3plus1')}>3 + 1</button>
                    <button className="chip" onClick={() => foulPick('us-lf2')}>2 LF</button>
                    <button className="chip" onClick={() => foulPick('us-lf3')}>3 LF</button>
                  </div>
                ) : <div className="foulOutcomeGrid">
                  <button className="chip foulTouch" onClick={() => { setDraft({...draft, foulOutcome:'unsportsmanlike-pending'}); }}>🚨 Faute antisportive</button>
                  <button className="chip foulTouch" style={!codingButtonEnabled('foul','touche') ? {display:'none'} : undefined} onClick={() => foulPick('touche')}>{fl('touche','Touche')}</button>
                  <button className="chip" style={!codingButtonEnabled('foul','lf2') ? {display:'none'} : undefined} onClick={() => foulPick('lf2')}>{fl('lf2','2 LF')}</button>
                  <button className="chip" style={!codingButtonEnabled('foul','2plus1') ? {display:'none'} : undefined} onClick={() => foulPick('2plus1')}>{fl('2plus1','2pts + 1LF')}</button>
                  <button className="chip" style={!codingButtonEnabled('foul','lf3') ? {display:'none'} : undefined} onClick={() => foulPick('lf3')}>{fl('lf3','3 LF')}</button>
                  <button className="chip" style={!codingButtonEnabled('foul','3plus1') ? {display:'none'} : undefined} onClick={() => foulPick('3plus1')}>{fl('3plus1','3pts + 1LF')}</button>
                </div>}
              </>
            );
      }
      case 'technical-foul-target': {
        const technicalForUs = draft.foulOutcome === 'technical-for';
        return (
          <>
            {head(
              technicalForUs ? 'Qui tire le lancer franc ?' : 'Qui prend la faute technique ?',
              technicalForUs
                ? 'Choisis le joueur de ton équipe qui tire le LF, puis saisis le résultat.'
                : 'Choisis le joueur sanctionné, le coach ou le banc, puis saisis le résultat du LF adverse.'
            )}
            {technicalForUs ? (
              <div className="grid c3">
                {roster.map((p) => (
                  <button key={p.id} className="pl" onClick={() => { setDraft({ ...draft, playerId:p.id, specialCase:'technical' }); setStage('ft'); }}>
                    <Av p={p}/><span className="num">#{p.num}</span><span className="nm">{p.name}</span>
                  </button>
                ))}
              </div>
            ) : (
              <>
                <div className="grid c2">
                  <button className="chip" onClick={() => { setDraft({ ...draft, playerId:null, specialCase:'technical-coach' }); setStage('ft'); }}>🧑‍🏫 Coach</button>
                  <button className="chip" onClick={() => { setDraft({ ...draft, playerId:null, specialCase:'technical-bench' }); setStage('ft'); }}>🪑 Banc</button>
                </div>
                <div className="sublbl">Ou choisir le joueur sanctionné</div>
                <div className="grid c3">
                  {roster.map((p) => (
                    <button key={p.id} className="pl" onClick={() => { setDraft({ ...draft, playerId:p.id, specialCase:'technical-player' }); setStage('ft'); }}>
                      <Av p={p}/><span className="num">#{p.num}</span><span className="nm">{p.name}</span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </>
        );
      }
      case 'result': {
        const isDefense = draft.context === 'defense';

        const startFreeThrows = (attempts: number) => {
          setDraft({
            ...draft,
            actionType: 'tir',
            shotType: 'LF',
            shotResult: '',
            specialCase: 'aucun',
            ftAttempts: attempts,
            ftMade: 0,
            ftResults: [],
          });
          setStage('ft');
        };

        return (
          <div className="resultStage">
            {head(
              'Résultat',
              !isPostLikeCodingMode(codingMode)
                ? (codingMode === 'live-individual' ? (isDefense ? 'Résultat défensif — le joueur sera demandé seulement si nécessaire' : 'Résultat du joueur sélectionné') : (isDefense ? 'Choisis le résultat défensif' : 'Choisis le résultat offensif'))
                : (isDefense ? 'Choisis le résultat défensif' : 'Choisis directement le résultat du tir')
            )}

            {(highlightBaseKey(draft.tempsFort) === 'pick_side' || highlightBaseKey(draft.tempsFort) === 'pick_top') && (
              <>
                <div className="sublbl resultSectionLabel">RÉSULTAT DE L’ACTION</div>
                <div className="pickResultActions">
                  <button className="chip resultActionBtn" onClick={() => actionPick('faute-provoquee')}>🔔 Faute provoquée</button>
                  <button className="chip resultActionBtn" onClick={() => actionPick('faute-commise')}>🟨 Faute commise</button>
                  {draft.context !== 'defense' && <button className="chip resultActionBtn" onClick={() => actionPick('perte')}>✖ Perte de balle</button>}
                  {draft.context === 'defense' && <button className="chip resultActionBtn" onClick={() => actionPick('interception')}>🖐 Interception</button>}
                  <button className="chip resultActionBtn" onClick={() => actionPick('touche')}>⤵ Touche / sortie</button>
                  <button className="chip resultActionBtn" onClick={() => actionPick('contre')}>🛑 Contre</button>
                </div>
                <div className="pickResultDivider"><span>TIR</span></div>
              </>
            )}

            {isPostLikeCodingMode(codingMode) && isDefense && oppRoster.length > 0 && (
              <>
                <div className="sublbl">Joueur adverse (tir concédé)</div>
                <div className="grid c3">
                  {oppRoster.map((op) => (
                    <button
                      key={op.id}
                      className={`bt ${draft.playerId === op.id ? 'active' : ''}`}
                      onClick={() => setDraft({ ...draft, playerId: draft.playerId === op.id ? null : op.id })}
                    >
                      <span className="ic">#{op.num}</span>
                      <span className="lbl">{op.name}</span>
                    </button>
                  ))}
                </div>
              </>
            )}

            {isPostLikeCodingMode(codingMode) ? (
              <>
                <div className="sublbl resultSectionLabel">2 PTS</div>
                <div className="grid c2 resultMainGrid">
                  <button className="res made" style={!codingButtonEnabled('result','2-made') ? {display:'none'} : undefined} onClick={() => quickShotResult('2PTS', 'made', null)}>✓ Marqué</button>
                  <button className="res miss" style={!codingButtonEnabled('result','2-missed') ? {display:'none'} : undefined} onClick={() => quickShotResult('2PTS', 'missed', null)}>✕ Loupé</button>
                </div>
              </>
            ) : (
              <>
                <div className="sublbl resultSectionLabel">2 PTS · INTÉRIEUR</div>
                <div className="grid c2 resultMainGrid">
                  <button className="res made" style={!codingButtonEnabled('result','2-made') ? {display:'none'} : undefined} onClick={() => quickShotResult('2PTS', 'made', 'interior')}>✓ Marqué</button>
                  <button className="res miss" style={!codingButtonEnabled('result','2-missed') ? {display:'none'} : undefined} onClick={() => quickShotResult('2PTS', 'missed', 'interior')}>✕ Loupé</button>
                </div>
                <div className="sublbl resultSectionLabel">2 PTS · EXTÉRIEUR</div>
                <div className="grid c2 resultMainGrid">
                  <button className="res made" style={!codingButtonEnabled('result','2-made') ? {display:'none'} : undefined} onClick={() => quickShotResult('2PTS', 'made', 'exterior')}>✓ Marqué</button>
                  <button className="res miss" style={!codingButtonEnabled('result','2-missed') ? {display:'none'} : undefined} onClick={() => quickShotResult('2PTS', 'missed', 'exterior')}>✕ Loupé</button>
                </div>
              </>
            )}
            <div className="sublbl resultSectionLabel">3 PTS</div>
            <div className="grid c2 resultMainGrid">
              <button className="res made" style={!codingButtonEnabled('result','3-made') ? {display:'none'} : undefined} onClick={() => quickShotResult('3PTS', 'made', 'three')}>✓ Marqué</button>
              <button className="res miss" style={!codingButtonEnabled('result','3-missed') ? {display:'none'} : undefined} onClick={() => quickShotResult('3PTS', 'missed', 'three')}>✕ Loupé</button>
            </div>

            {!isPostLikeCodingMode(codingMode) ? (
              (highlightBaseKey(draft.tempsFort) === 'pick_side' || highlightBaseKey(draft.tempsFort) === 'pick_top') ? null : (
              <>
                {codingMode === 'live-individual' ? (
                  <>
                    {!isDefense && (
                      <>
                        <div className="sublbl resultSectionLabel">Autres résultats joueur</div>
                        <div className="resultAllActionsGrid">
                          <button className="chip resultActionBtn" style={!codingButtonEnabled('att-action','faute-provoquee') ? {display:'none'} : undefined} onClick={() => actionPick('faute-provoquee')}>🔔 {codingLabel('att-action','faute-provoquee','Faute provoquée')}</button>
                          <button className="chip resultActionBtn" style={!codingButtonEnabled('att-action','faute-commise') ? {display:'none'} : undefined} onClick={() => actionPick('faute-commise')}>🟨 {codingLabel('att-action','faute-commise','Faute commise')}</button>
                          <button className="chip resultActionBtn" style={!codingButtonEnabled('att-action','perte') ? {display:'none'} : undefined} onClick={() => actionPick('perte')}>✖ {codingLabel('att-action','perte','BP · Perte de balle')}</button>
                          <button className="chip resultActionBtn" style={!codingButtonEnabled('att-action','contre') ? {display:'none'} : undefined} onClick={() => actionPick('contre')}>🛑 Contré</button>
                        </div>
                      </>
                    )}
                    {isDefense && (
                      <>
                        <div className="sublbl resultSectionLabel">Autres résultats défense</div>
                        <div className="resultAllActionsGrid">
                          <button className="chip resultActionBtn" style={!codingButtonEnabled('def-action','faute-commise') ? {display:'none'} : undefined} onClick={() => actionPick('faute-commise')}>🟨 {codingLabel('def-action','faute-commise','Faute commise')}</button>
                          <button className="chip resultActionBtn" style={!codingButtonEnabled('def-action','interception') ? {display:'none'} : undefined} onClick={() => actionPick('interception')}>🖐 {codingLabel('def-action','interception','INT · Interception')}</button>
                          <button className="chip resultActionBtn" style={!codingButtonEnabled('def-action','contre') ? {display:'none'} : undefined} onClick={() => actionPick('contre')}>🛑 {codingLabel('def-action','contre','Contre')}</button>
                        </div>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    <div className="sublbl resultSectionLabel">Autres résultats</div>
                    <div className="resultAllActionsGrid">
                      {codingButtonsFor(isDefense ? 'def-action' : 'att-action')
                        .filter((button) => button.key !== 'tir')
                        .map((button) => (
                          <button key={button.key} className="chip resultActionBtn" onClick={() => actionPick(button.key)}>
                            {button.emoji ? `${button.emoji} ` : ''}{button.label}
                          </button>
                        ))}
                    </div>
                  </>
                )}
              </>
              )
            ) : (
              <>
                <div className="sublbl">Lancers francs</div>
                <div className="seg">
                  {[1, 2, 3].map((n) => (
                    <button
                      key={n}
                      className={`segb ${draft.shotType === 'LF' && draft.ftAttempts === n ? 'active' : ''}`}
                      onClick={() => {
                        shotPick('LF');
                        ftn(n);
                      }}
                    >
                      {n} LF
                    </button>
                  ))}
                </div>
                {draft.shotType === 'LF' && draft.ftAttempts > 0 && ftSeq()}

                {draft.context === 'defense' && highlightBaseKey(draft.tempsFort) !== 'pick_side' && highlightBaseKey(draft.tempsFort) !== 'pick_top' && (
                  <>
                    <div className="sublbl resultSectionLabel">Autres résultats défense</div>
                    <div className="resultAllActionsGrid">
                      {codingButtonsFor('def-action')
                        .filter((button) => button.key !== 'tir')
                        .map((button) => (
                          <button
                            key={button.key}
                            className="chip resultActionBtn"
                            onClick={() => actionPick(button.key)}
                          >
                            {button.emoji ? `${button.emoji} ` : ''}{button.label}
                          </button>
                        ))}
                    </div>
                  </>
                )}

                {draft.context !== 'defense' && (
                  <>
                    <div className="sublbl">Situations spéciales</div>
                    <div className="grid c2">
                      <button className="chip" style={!codingButtonEnabled('result','2plus1') ? {display:'none'} : undefined} onClick={() => special('2pts1lf')}>2 PTS + 1 LF</button>
                      <button className="chip" style={!codingButtonEnabled('result','3plus1') ? {display:'none'} : undefined} onClick={() => special('3pts1lf')}>3 PTS + 1 LF</button>
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        );
      }
      case 'ft':
        return <>{head(
          'Lancers francs',
          draft.actionType === 'faute-technique'
            ? (draft.foulOutcome === 'technical-for' ? '1 LF technique pour nous' : '1 LF technique adverse')
            : (draft.specialCase === '2pts+1lf' || draft.specialCase === '3pts+1lf')
              ? 'Lancer franc bonus (and-one)'
              : draft.actionType === 'faute-commise'
                ? `${draft.ftAttempts} LF adverses — dans l'ordre`
                : `${draft.ftAttempts} LF — dans l'ordre`
        )}{ftSeq()}</>;
      case 'zone':
        return <>{head('Où ?', 'Cliquez directement sur le terrain (shot chart)')}<div className="tip">Pas d'étiquette de zone : cliquez l'emplacement exact du tir sur le terrain à droite.</div></>;
      case 'rebound': {
        // CONTRE : conséquence spécifique selon le contexte.
        // On réutilise uniquement les ids stables déjà compris par reboundNext()
        // afin de ne changer ni le schéma Supabase ni les statistiques existantes.
        //
        // En ATTAQUE :
        // - touche-pour = ballon pour nous -> reste ATTAQUE
        // - def         = récupération adverse -> passe DÉFENSE
        //
        // En DÉFENSE :
        // - touche-contre = ballon pour l'adversaire -> reste DÉFENSE
        // - def           = récupération de notre équipe -> passe ATTAQUE
        if (draft.actionType === 'contre') {
          // Après CHAQUE contre, quel que soit le mode LiveStats ou le contexte,
          // on propose toujours les 4 issues possibles. Les ids historiques sont
          // conservés afin de ne pas modifier les stats ni la logique de possession.
          const blockConsequences = [
            { id: draft.context === 'defense' ? 'def' : 'off', label: '🟢 Récupération de balle' },
            { id: draft.context === 'defense' ? 'off' : 'def', label: '🔴 Récupération adverse' },
            { id: 'touche-pour', label: '↪ Touche pour moi' },
            { id: 'touche-contre', label: '↩ Touche pour l’adversaire' },
          ];

          return (
            <>
              {head('Conséquence du contre', 'Que devient le ballon après le contre ?')}
              <div className="grid c2">
                {blockConsequences.map((item) => (
                  <button
                    key={item.id}
                    className={`chip ${draft.reboundType === item.id ? 'active' : ''}`}
                    onClick={() => rebPick(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </>
          );
        }

        // Rebonds : ids STABLES (off/def/touche-pour/touche-contre) utilisés par le
        // moteur (isMyRebound/reboundNext) — jamais modifiés. Seuls les LIBELLÉS sont
        // configurables via livestat_coding_buttons (catégorie 'rebound') : la config
        // par équipe écrase le label par key, sinon on garde les libellés par défaut.
        if (isDefensiveShotFoulDrawn(draft) && draft.ftAttempts > 0) {
          return <>{head('Conséquence du dernier lancer franc', 'Qui récupère après le lancer raté ?')}
            <div className="grid c2">
              <button className="chip" onClick={() => rebPick('off')}>Rebond offensif pour nous</button>
              <button className="chip" onClick={() => rebPick('def')}>Rebond défensif adverse</button>
              <button className="chip" onClick={() => rebPick('touche-pour')}>Touche pour nous</button>
              <button className="chip" onClick={() => rebPick('touche-contre')}>Touche adverse</button>
            </div>
            {draft.reboundType === 'off' && <><div className="sublbl">Qui prend le rebond ?</div>
              {players3(draft.reboundPlayerId, rebWho)}
              <button type="button" className="chip" onClick={() => commit({ ...draft, reboundPlayerId: null })}>Équipe</button>
            </>}
          </>;
        }
        const rebDefaults: Record<string, string> = { 'off': 'Rebond offensif', 'def': 'Rebond défensif', 'touche-pour': 'Touche / sortie pour moi', 'touche-contre': 'Touche / sortie contre moi' };
        const rebCfg = codingButtonsFor('rebound');
        const rebLabelOf = (id: string) => rebCfg.find((c) => c.key === id)?.label ?? rebDefaults[id];
        const reb: string[] = ['off', 'def', 'touche-pour', 'touche-contre'];
        return <>{head('Conséquence', codingMode === 'live-individual' ? (draft.context === 'defense' ? 'Tir adverse raté : RO adverse ou RD pour nous' : 'Tir raté : RO ou RD') : 'Rebond sur tir manqué')}<div className="grid c2">{reb.map((id) => <button key={id} className={`chip ${draft.reboundType === id ? 'active' : ''}`} onClick={() => rebPick(id)}>{rebLabelOf(id)}</button>)}</div>
          <div className="sublbl">Faute au rebond</div>
          <div className="grid c2">
            <button className="chip" onClick={() => reboundFoulPick('drawn')}>🔔 Faute provoquée</button>
            <button className="chip" onClick={() => reboundFoulPick('committed')}>🟨 Faute commise</button>
          </div>
          {draft.reboundType && isMyRebound(draft.context, draft.reboundType) && <><div className="sublbl">Qui prend le rebond ?</div>{players3(draft.reboundPlayerId, rebWho)}<button type="button" className="chip" style={{ marginTop: 8 }} onClick={() => commit({ ...draft, reboundPlayerId: null })}>Équipe</button></>}
        </>;
      }
      case 'rebound-foul-repair':
        return <>{head('Réparation', 'Faute provoquée sur le tir adverse raté')}
          <div className="foulOutcomeGrid">
            <button type="button" className="chip foulTouch" onClick={() => reboundFoulRepair(0)}>Touche pour nous</button>
            {([1, 2, 3] as const).map(number => <button type="button" key={number} className="chip" onClick={() => reboundFoulRepair(number)}>
              {number} {number === 1 ? 'lancer franc' : 'lancers francs'} pour nous
            </button>)}
          </div></>;
      case 'rebound-foul-player': {
        const committed = draft.foulOutcome === 'rebound-foul-committed';
        return <>
          {head(
            committed ? 'Faute commise au rebond' : 'Faute provoquée au rebond',
            committed ? 'Qui a commis la faute ?' : 'Qui a provoqué la faute ?'
          )}
          {players3(draft.reboundFoulPlayerId ?? null, reboundFoulPlayerPick)}
        </>;
      }
      case 'assist': {
        const others = floor.filter((p) => p.id !== draft.playerId);
        return <>{head('Passe décisive', isAndOneBasket(draft.specialCase) ? 'Panier marqué — ensuite le lancer franc bonus' : draft.actionType === 'faute-provoquee' ? 'Action ayant amené la faute' : 'Panier marqué')}<div className="sublbl">Qui a fait la passe décisive ?</div>
          <div className="grid c3">{others.map((p) => <button key={p.id} className="pl sm" onClick={() => passer(p.id)}><Av p={p} /><span className="num">{p.num}</span><span className="nm">{p.name}</span></button>)}
            <button className="pl sm" onClick={() => passer('')}><Av /><span className="num">—</span><span className="nm">Skip / aucune</span></button></div></>;
      }
      default: return null;
    }
  }
}

/* ============================ Box-score ============================ */
function BoxView({ actions, roster, teamId, minutesByPlayer = {}, onChangeMinutes, onSaveMinutes, savingMinutes, onExportPdf, videoProvider = 'none', videoUrl = '', sync = NATIVE_SYNC, oppRoster = [], onAddToMontage, onSendSelection, onSaveNote, onTrim, getEdit, initialTab }: { actions: StatA[]; roster: Player[]; teamId?: string; minutesByPlayer?: Record<string, number>; onChangeMinutes?: (playerId: string, seconds: number) => void; onSaveMinutes?: () => void; savingMinutes?: boolean; onExportPdf: () => Promise<void>; videoProvider?: string; videoUrl?: string; sync?: VideoSyncState; oppRoster?: { id: string; num: string; name: string }[]; onAddToMontage?: (a: StatA) => void; onSendSelection?: (rows: StatA[]) => Promise<string>; onSaveNote?: (id: string, note: string) => void; onTrim?: (id: string, cs: number, ce: number) => void; getEdit?: (id: string) => { note?: string; trimStart?: number | null; trimEnd?: number | null } | undefined; initialTab?: 'box' | 'team' | null }) {
  const tags = useLivestatTags(teamId);
  // AJOUT §12 · find reconnaît aussi les joueurs adverses (préfixe opp_).
  const find = (id: string | null) => roster.find((p) => p.id === id)
    || (id ? oppRoster.filter((o) => o.id === id).map((o) => ({ id: o.id, num: Number(o.num) || 0, name: o.name, pos: 'ADV' } as Player))[0] : undefined);
  const box = computeBox(actions, roster);
  const teamOnlyStl = actions.filter(
    (a) => a.context === 'defense' && a.actionType === 'perte-adverse' && !a.playerId
  ).length;
  const A = computeAnalytics(actions, roster);
  const pts = boxLinePoints;
  const [boxTab, setBoxTab] = useState<'box' | 'box-advanced' | 'team' | 'matrix' | 'systems' | 'search' | 'lineups' | 'shot' | 'video'>('box');
  // Bloc C · onglet initial demandé depuis l'Historique (tab=history → Collectif, tab=players → Boxscore).
  useEffect(() => { if (initialTab) setBoxTab(initialTab); }, [initialTab]);
  const reviewTags = new Map<string, { label: string; side: string; items: StatA[] }>();
  for (const action of actions.filter(isReviewTag)) {
    const key = `${action.context}:${action.tempsFort}`;
    const row = reviewTags.get(key) ?? { label: tags.label(action.tempsFort), side: action.context, items: [] };
    row.items.push(action);
    reviewTags.set(key, row);
  }
  const [boxSide, setBoxSide] = useState<'attaque' | 'defense'>('attaque');
  const [matrixSide, setMatrixSide] = useState<'attaque' | 'defense'>('attaque');
  const [sysSide, setSysSide] = useState<'attaque' | 'defense'>('attaque');
  const [clipAction, setClipAction] = useState<StatA | null>(null);
  const [clipList, setClipList] = useState<{ title: string; items: StatA[] } | null>(null);
  // La lecture vidéo bornée est désormais gérée par ActionClipsModal (§25).

  const tot: any = box.reduce((t: any, l: any) => {
    ['p2m', 'p2a', 'p3m', 'p3a', 'ftm', 'fta', 'offReb', 'defReb', 'ast', 'stl', 'blk', 'to', 'pf', 'fd'].forEach((k) => { t[k] = (t[k] || 0) + (l[k] || 0); });
    t.pts = (t.pts || 0) + pts(l);
    return t;
  }, {});

  // Évaluation FIBA simplifiée et +/- réel basé sur les points marqués/concédés
  // pendant que le joueur figure dans le lineup de l'action.
  const evalOf = boxLineEvaluation;
  const plusMinusOf = (playerId: string) => boxPlusMinus(actions, playerId);
  const teamEval = box.reduce((sum: number, line: any) => sum + evalOf(line), 0);

  // --- KPIs collectifs (calculés sur les vraies actions) ---
  const teamPts = tot.pts || 0;
  const fga = (tot.p2a || 0) + (tot.p3a || 0);
  const fgm = (tot.p2m || 0) + (tot.p3m || 0);
  const efg = fga ? ((fgm + 0.5 * (tot.p3m || 0)) / fga) * 100 : 0;
  const ts = (fga || tot.fta) ? (teamPts / (2 * (fga + 0.44 * (tot.fta || 0)))) * 100 : 0;
  const ppp = A.offPoss ? teamPts / A.offPoss : 0;
  const astTo = (tot.to || 0) ? (tot.ast || 0) / (tot.to || 0) : (tot.ast || 0);

  // --- Matrice temps forts × résultats ---
  const tfRows = A.tfUsed.map((t) => {
    const list = actions.filter((a) => a.tempsFort === t.id);
    const made = list.filter((a) => a.actionType === 'tir' && a.shotResult === 'made').length;
    const missed = list.filter((a) => a.actionType === 'tir' && a.shotResult === 'missed').length;
    const lost = list.filter((a) => a.actionType === 'perte').length;
    const points = list.reduce((s, a) => s + ptsOf(a), 0);
    const poss = list.length;
    const shots = made + missed;
    return { t, made, missed, lost, points, poss, pct: shots ? Math.round((made / shots) * 100) : 0, ppp: poss ? points / poss : 0 };
  });

  // --- Recherche avancée : filtres cumulables ---
  const [fPlayer, setFPlayer] = useState('all');
  const [fQ, setFQ] = useState('all');
  const [fTf, setFTf] = useState('all');
  const [fAct, setFAct] = useState('all');
  const [fRes, setFRes] = useState('all');
  const [fSide, setFSide] = useState<'all' | 'attaque' | 'defense'>('all');
  // Filtre joueur de l'onglet Shot chart (tirs réussis / manqués de ce joueur).
  const [shotPlayer, setShotPlayer] = useState('all');
  const filtered = actions.filter((a) =>
    (fPlayer === 'all' || a.playerId === fPlayer) &&
    (fQ === 'all' || String(a.q) === fQ) &&
    (fTf === 'all' || a.tempsFort === fTf) &&
    (fAct === 'all' || a.actionType === fAct) &&
    (fRes === 'all' || a.shotResult === fRes) &&
    (fSide === 'all' || a.context === fSide)
  );

  const videoClips = actions.filter((a) => a.videoTime != null || a.clipStart != null);

  const sideActions = (side: 'attaque' | 'defense') => actions.filter((a) => a.context === side && !isReviewTag(a));
  const tfRowsFor = (side: 'attaque' | 'defense') => A.tfUsed.map((t) => {
    const list = actions.filter((a) => a.context === side && a.tempsFort === t.id && !isReviewTag(a));
    const made = list.filter((a) => a.actionType === 'tir' && a.shotResult === 'made').length;
    const missed = list.filter((a) => a.actionType === 'tir' && a.shotResult === 'missed').length;
    const lost = list.filter((a) => side === 'attaque' ? a.actionType === 'perte' : a.actionType === 'perte-adverse').length;
    const points = list.reduce((sum, a) => sum + (side === 'attaque' ? ptsOf(a) : themPtsOf(a)), 0);
    const poss = list.length;
    const shots = made + missed;
    return { t, list, made, missed, lost, points, poss, pct: shots ? Math.round((made / shots) * 100) : 0, ppp: poss ? points / poss : 0 };
  }).filter((r) => r.poss > 0);

  /* AJOUT §11 · Rentabilité par SYSTÈME de jeu. Regroupe les actions par système
     réellement joué : d'abord le nom du playbook (systemeName) s'il existe, sinon
     le slot brut (systemeJeu : 'systeme-1'…). Points par possession, réussite et
     volume, côté attaque comme défense. Chaque ligne ouvre la liste des clips. */
  const sysRowsFor = (side: 'attaque' | 'defense') => {
    const groups = new Map<string, { key: string; label: string; list: StatA[] }>();
    actions.forEach((a) => {
      if (a.context !== side) return;
      const slot = (a as any).systemeJeu || '';
      if (!slot) return;
      const name = (a as any).systemeName as string | undefined;
      const sys = SYSTEMES_JEU.find((s) => s.id === slot);
      const key = slot;
      const label = name || (sys ? sys.label : slot);
      if (!groups.has(key)) groups.set(key, { key, label, list: [] });
      groups.get(key)!.list.push(a);
    });
    return Array.from(groups.values()).map((g) => {
      const made = g.list.filter((a) => a.actionType === 'tir' && a.shotResult === 'made').length;
      const missed = g.list.filter((a) => a.actionType === 'tir' && a.shotResult === 'missed').length;
      const lost = g.list.filter((a) => side === 'attaque' ? a.actionType === 'perte' : a.actionType === 'perte-adverse').length;
      const points = g.list.reduce((sum, a) => sum + (side === 'attaque' ? ptsOf(a) : themPtsOf(a)), 0);
      const poss = g.list.length;
      const shots = made + missed;
      return { ...g, made, missed, lost, points, poss, pct: shots ? Math.round((made / shots) * 100) : 0, ppp: poss ? points / poss : 0 };
    }).filter((r) => r.poss > 0).sort((a, b) => b.ppp - a.ppp);
  };

  const openList = (title: string, items: StatA[]) => {
    setClipList({ title, items });
    if (items.length === 1) setClipAction(items[0]);
  };

  /* ===== BOXVIEW · chaque statistique joueur ouvre uniquement ses actions ===== */
  type BoxClipKind = 'all'|'pts'|'2pts'|'3pts'|'lf'|'oreb'|'dreb'|'reb'|'ast'|'stl'|'blk'|'tov'|'pf'|'fd';

  const playerBoxClips = (playerId: string, kind: BoxClipKind): StatA[] => {
    const ownShot = (a: StatA, shotType?: string) =>
      a.context !== 'defense' &&
      a.playerId === playerId &&
      a.actionType === 'tir' &&
      (!shotType || a.shotType === shotType);

    switch (kind) {
      case 'all':
        return uniqActions(actions.filter((a) =>
          a.playerId === playerId ||
          a.assistPlayerId === playerId ||
          a.reboundPlayerId === playerId ||
          a.reboundFoulPlayerId === playerId
        ));
      case 'pts':
        return uniqActions(actions.filter((a) =>
          (ownShot(a) && (
            (a.shotType !== 'LF' && a.shotResult === 'made') ||
            (a.shotType === 'LF' && (a.ftMade || 0) > 0)
          )) ||
          (
            a.context !== 'defense' &&
            a.playerId === playerId &&
            a.actionType === 'faute-provoquee' &&
            a.shotType === 'LF' &&
            (a.ftMade || 0) > 0
          )
        ));
      case '2pts':
        return actions.filter((a) => ownShot(a, '2PTS'));
      case '3pts':
        return actions.filter((a) => ownShot(a, '3PTS'));
      case 'lf':
        return uniqActions(actions.filter((a) =>
          (
            a.context !== 'defense' &&
            a.playerId === playerId &&
            a.actionType === 'tir' &&
            (
              a.shotType === 'LF' ||
              (a.shotResult === 'made' && a.specialCase !== 'aucun' && (a.ftAttempts || 0) > 0)
            )
          ) ||
          (
            a.context !== 'defense' &&
            a.playerId === playerId &&
            a.actionType === 'faute-provoquee' &&
            a.shotType === 'LF'
          )
        ));
      case 'oreb':
        return actions.filter((a) => a.reboundPlayerId === playerId && a.reboundType === 'off');
      case 'dreb':
        return uniqActions(actions.filter((a) =>
          (a.actionType === 'rebond-def' && a.playerId === playerId) ||
          (a.reboundPlayerId === playerId && a.reboundType === 'def')
        ));
      case 'reb':
        return uniqActions([
          ...playerBoxClips(playerId, 'oreb'),
          ...playerBoxClips(playerId, 'dreb'),
        ]);
      case 'ast':
        // Une passe décisive a besoin d'un peu plus de contexte que le tir.
        // On avance UNIQUEMENT la lecture du clip PD de 3 secondes, sans
        // modifier l'action source ni le clip du marqueur associé au même panier.
        return actions
          .filter((a) => a.assist === true && a.assistPlayerId === playerId)
          .map((a) => ({
            ...a,
            clipStart: a.clipStart != null ? Math.max(0, a.clipStart - 3) : a.clipStart,
          }));
      case 'stl':
        return actions.filter((a) => a.actionType === 'interception' && a.playerId === playerId);
      case 'blk':
        return actions.filter((a) => a.actionType === 'contre' && a.playerId === playerId);
      case 'tov':
        return actions.filter((a) => a.actionType === 'perte' && a.playerId === playerId);
      case 'pf':
        return actions.filter((a) => a.actionType === 'faute-commise' && a.playerId === playerId);
      case 'fd':
        return uniqActions(actions.filter((a) => (a.actionType === 'faute-provoquee' && a.playerId === playerId) || (a.foulOutcome === 'rebound-foul-drawn' && a.reboundFoulPlayerId === playerId)));
      default:
        return [];
    }
  };

  const openPlayerBoxClips = (player: Player, kind: BoxClipKind, label: string) => {
    const items = playerBoxClips(player.id, kind);
    if (!items.length) return;
    openList(`#${player.num} ${player.name} · ${label}`, items);
  };

  const teamBoxClips = (kind: TeamClipKind): StatA[] => {
    const attack = actions.filter((a) => a.context !== 'defense');
    switch (kind) {
      case 'all': return uniqActions(attack);
      case 'pts': return uniqActions(actions.filter((a) => ptsOf(a) > 0));
      case '2pts': return attack.filter((a) => a.actionType === 'tir' && a.shotType === '2PTS');
      case '3pts': return attack.filter((a) => a.actionType === 'tir' && a.shotType === '3PTS');
      case 'lf': return actions.filter((a) => (a.context !== 'defense' || isDefensiveShotFoulDrawn(a)) && (a.shotType === 'LF' || (a.ftAttempts || 0) > 0));
      case 'oreb': return actions.filter((a) => reboundContext(a) === 'attaque' && a.reboundType === 'off');
      case 'dreb': return actions.filter((a) => reboundContext(a) === 'defense' && a.reboundType === 'def');
      case 'reb': return uniqActions([...teamBoxClips('oreb'), ...teamBoxClips('dreb')]);
      case 'ast': return attack.filter((a) => a.assist === true || a.actionType === 'passe-decisive');
      case 'stl': return actions.filter((a) => a.context === 'defense' && (a.actionType === 'interception' || a.actionType === 'perte-adverse'));
      case 'blk': return actions.filter((a) => a.context === 'defense' && a.actionType === 'contre');
      case 'tov': return attack.filter((a) => a.actionType === 'perte' || (a.actionType === 'faute-commise' && a.context === 'attaque'));
      case 'pf': return actions.filter((a) => a.actionType === 'faute-commise' && a.context !== 'defense');
      case 'fd': return uniqActions(actions.filter((a) => a.context !== 'defense' && (a.actionType === 'faute-provoquee' || a.foulOutcome === 'rebound-foul-drawn')));
      default: return [];
    }
  };
  const opponentBoxClips = (kind: TeamClipKind) => getOpponentBoxClips(actions, kind);
  const openTeamBoxClips = (side: 'team'|'opponent', kind: TeamClipKind, label: string) => {
    const items = side === 'team' ? teamBoxClips(kind) : opponentBoxClips(kind);
    if (!items.length) return;
    openList(`${side === 'team' ? 'Équipe' : 'Équipe adverse'} · ${label}`, items);
  };
  const oppShots2 = opponentBoxClips('2pts');
  const oppShots3 = opponentBoxClips('3pts');
  const oppLf = opponentBoxClips('lf');
  const oppPts = opponentBoxClips('pts').reduce((sum, a) => sum + themPtsOf(a), 0);
  const opp2m = oppShots2.filter((a) => a.shotResult === 'made').length;
  const opp3m = oppShots3.filter((a) => a.shotResult === 'made').length;
  const oppFtm = oppLf.reduce((sum, a) => sum + (a.ftMade || (a.shotType === 'LF' && a.shotResult === 'made' ? 1 : 0)), 0);
  const oppFta = oppLf.reduce((sum, a) => sum + (a.ftAttempts || (a.shotType === 'LF' ? 1 : 0)), 0);
  const oppOreb = opponentBoxClips('oreb').length;
  const oppDreb = opponentBoxClips('dreb').length;
  const oppTov = opponentBoxClips('tov').length;
  const oppPf = opponentBoxClips('pf').length;
  const oppFd = opponentBoxClips('fd').length;

  const stopCell = (event: MouseEvent<HTMLElement>) => event.stopPropagation();

  const openShotZoneClips = (
    clicked: StatA,
    pool: StatA[],
    titlePrefix: string,
  ) => {
    const zoneId =
      clicked.zone ||
      resolveShotZone({
        zone: clicked.zone,
        courtX: clicked.courtX,
        courtY: clicked.courtY,
      } as any);

    const clips = pool.filter((action) => {
      if (action.actionType !== 'tir' || action.shotType === 'LF') return false;

      const actionZone =
        action.zone ||
        resolveShotZone({
          zone: action.zone,
          courtX: action.courtX,
          courtY: action.courtY,
        } as any);

      return zoneId ? actionZone === zoneId : action.id === clicked.id;
    });

    const zoneLabel = zoneId
      ? (zoneById(zoneId)?.shortLabel || zoneId)
      : 'zone';

    setClipList({
      title: `${titlePrefix} · ${zoneLabel} · ${clips.length || 1} tir${(clips.length || 1) > 1 ? 's' : ''}`,
      items: clips.length ? clips : [clicked],
    });

    setClipAction(null);
  };

  const actionTitle = (a: StatA) => {
    const p = find(a.playerId);
    return `${periodLabel(a.q)} ${a.clock} · ${p ? `#${p.num} ${p.name}` : a.context === 'defense' ? 'Adversaire' : '—'} · ${tags.label(a.tempsFort)} · ${describe(a, find).t}`;
  };

  const SideSwitch = ({ value, onChange }: { value: 'attaque' | 'defense'; onChange: (v: 'attaque' | 'defense') => void }) => (
    <div className="sideSwitch">
      <button className={value === 'attaque' ? 'on' : ''} onClick={() => onChange('attaque')}>↗ Attaque</button>
      <button className={value === 'defense' ? 'on' : ''} onClick={() => onChange('defense')}>🛡 Défense</button>
    </div>
  );

  const Sec = ({ t }: { t: string }) => <div className="boxsec">{t}</div>;
  const Card = ({ t, v, c, onClick }: { t: string; v: any; c?: string; onClick?: () => void }) => (
    onClick
      ? <button type="button" className="boxcard clickable" onClick={onClick}><div className="bt-lbl2">{t}</div><div className="bt-val" style={{ color: c || 'var(--txt)' }}>{v}</div></button>
      : <div className="boxcard"><div className="bt-lbl2">{t}</div><div className="bt-val" style={{ color: c || 'var(--txt)' }}>{v}</div></div>
  );

  const evaluationGroups = (['attaque', 'defense'] as const).flatMap((context) =>
    (['negative', 'positive'] as const).map((evaluation) => ({
      label: `${context === 'attaque' ? 'Attaque' : 'Défense'} ${evaluation === 'positive' ? '+' : '−'}`,
      evaluation,
      items: actions.filter((action) => action.context === context && action.evaluation === evaluation),
    }))
  );

  const TABS: [typeof boxTab, string][] = [
    ['box', 'Boxscore joueurs'], ['box-advanced', 'Boxscore joueur avancé'], ['team', 'Collectif'], ['matrix', 'Matrice'],
    ['systems', 'Systèmes'],
    ['search', 'Recherche avancée'], ['lineups', 'Lineups'], ['shot', 'Shot chart'], ['video', 'Vidéo'],
  ];

  return (
    <div className="box">
      <div className="box-tabs">
        {TABS.map(([k, l]) => (
          <button key={k} className={`box-tab ${boxTab === k ? 'on' : ''}`} onClick={() => setBoxTab(k)}>{l}</button>
        ))}
      </div>

      {(boxTab === 'box' || boxTab === 'box-advanced' || boxTab === 'team') && (
        <div className="box-evaluation-groups" aria-label="Revoir les actions qualifiées">
          {evaluationGroups.map(({ label, evaluation, items }) => (
            <button key={label} type="button" className={`historyTag evaluation-${evaluation}`}
              disabled={items.length === 0} onClick={() => openList(label, items)}>
              {label} · {items.length}
            </button>
          ))}
        </div>
      )}

      {(boxTab === 'box' || boxTab === 'team') && reviewTags.size > 0 && (
        <div className="cardrow" aria-label="Tags de Mon mode">
          {Array.from(reviewTags, ([key, row]) => (
            <Card key={key} t={`${row.side === 'attaque' ? 'Attaque · ' : row.side === 'defense' ? 'Défense · ' : ''}${row.label}`}
              v={row.items.length} onClick={() => openList(row.label, row.items)} />
          ))}
        </div>
      )}

      {/* ===== Boxscore joueurs ===== */}
      {boxTab === 'box' && <div style={{display:'flex',justifyContent:'flex-end',gap:6,margin:'0 0 10px'}}><button type="button" className="ghost" onClick={() => void onExportPdf()}>Télécharger le box-score PDF</button><button type="button" className="ghost on" disabled={savingMinutes} onClick={() => onSaveMinutes?.()}>{savingMinutes ? "Enregistrement…" : "💾 Enregistrer les temps de jeu"}</button></div>}
      {boxTab === 'box' && (
        <table className="boxscoreClipTable">
          <thead><tr><th className="l">Joueur</th><th>TEMPS</th><th>PTS</th><th>2PTS</th><th>3PTS</th><th>LF</th><th>RO</th><th>RD</th><th>RT</th><th>PD</th><th>INT</th><th>CT</th><th>BP</th><th>FPRO</th><th>FPER</th><th>ÉVAL</th><th>+/-</th></tr></thead>
          <tbody>
            {box.map((l: any) => (
              <tr key={l.p.id} className="clickRow" onClick={() => openPlayerBoxClips(l.p, 'all', 'Toutes les actions')}>
                <td className="l"><button type="button" className="boxStatBtn player" onClick={(e) => { stopCell(e); openPlayerBoxClips(l.p, 'all', 'Toutes les actions'); }}>#{l.p.num} {l.p.name}</button></td><td onClick={stopCell}><div style={{display:'inline-flex',alignItems:'center',gap:3}}><input type="number" min="0" max="99" step="1" value={Math.floor((minutesByPlayer[l.p.id] || 0) / 60)} onChange={(e) => { const total=minutesByPlayer[l.p.id] || 0; onChangeMinutes?.(l.p.id, Math.max(0, Number(e.target.value) || 0) * 60 + (total % 60)); }} title="Minutes" style={{width:38,border:'1px solid #d8dde5',borderRadius:7,padding:'6px 3px',textAlign:'center',fontWeight:800}} /><b>:</b><input type="number" min="0" max="59" step="1" value={(minutesByPlayer[l.p.id] || 0) % 60} onChange={(e) => { const total=minutesByPlayer[l.p.id] || 0; onChangeMinutes?.(l.p.id, Math.floor(total/60)*60 + Math.max(0,Math.min(59,Number(e.target.value)||0))); }} title="Secondes" style={{width:38,border:'1px solid #d8dde5',borderRadius:7,padding:'6px 3px',textAlign:'center',fontWeight:800}} /></div></td>
                <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openPlayerBoxClips(l.p, 'pts', 'Points marqués'); }}><b>{pts(l)}</b></button></td>
                <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openPlayerBoxClips(l.p, '2pts', `2PTS ${l.p2m}/${l.p2a}`); }}>{l.p2m}/{l.p2a}</button></td>
                <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openPlayerBoxClips(l.p, '3pts', `3PTS ${l.p3m}/${l.p3a}`); }}>{l.p3m}/{l.p3a}</button></td>
                <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openPlayerBoxClips(l.p, 'lf', `LF ${l.ftm}/${l.fta}`); }}>{l.ftm}/{l.fta}</button></td>
                <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openPlayerBoxClips(l.p, 'oreb', 'Rebonds offensifs'); }}>{l.offReb || 0}</button></td>
                <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openPlayerBoxClips(l.p, 'dreb', 'Rebonds défensifs'); }}>{l.defReb || 0}</button></td>
                <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openPlayerBoxClips(l.p, 'reb', 'Tous les rebonds'); }}>{(l.offReb || 0) + (l.defReb || 0)}</button></td>
                <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openPlayerBoxClips(l.p, 'ast', 'Passes décisives'); }}>{l.ast}</button></td>
                <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openPlayerBoxClips(l.p, 'stl', 'Interceptions'); }}>{l.stl}</button></td>
                <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openPlayerBoxClips(l.p, 'blk', 'Contres'); }}>{l.blk}</button></td>
                <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openPlayerBoxClips(l.p, 'tov', 'Pertes de balle'); }}>{l.to}</button></td>
                <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openPlayerBoxClips(l.p, 'fd', 'Fautes provoquées'); }}>{l.fd || 0}</button></td>
                <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openPlayerBoxClips(l.p, 'pf', 'Fautes commises'); }}>{l.pf}</button></td>
                <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openPlayerBoxClips(l.p, 'all', 'Actions utilisées pour l’évaluation'); }}><b>{evalOf(l)}</b></button></td><td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openList(`#${l.p.num} ${l.p.name} · Actions du +/-`, actions.filter((a) => Array.isArray(a.lineup) && a.lineup.includes(l.p.id))); }}><b style={{ color: plusMinusOf(l.p.id) >= 0 ? 'var(--green)' : 'var(--red)' }}>{plusMinusOf(l.p.id) > 0 ? `+${plusMinusOf(l.p.id)}` : plusMinusOf(l.p.id)}</b></button></td>
              </tr>
            ))}
            <tr className="team-stat-row">
              <td className="l"><button type="button" className="boxStatBtn player" onClick={(e) => { stopCell(e); openTeamBoxClips('team', 'all', 'Toutes les actions'); }}><b>ÉQUIPE</b></button></td><td>—</td>
              <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openTeamBoxClips('team', 'pts', 'Points marqués'); }}><b>{tot.pts || 0}</b></button></td>
              <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openTeamBoxClips('team', '2pts', '2PTS'); }}>{tot.p2m || 0}/{tot.p2a || 0}</button></td>
              <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openTeamBoxClips('team', '3pts', '3PTS'); }}>{tot.p3m || 0}/{tot.p3a || 0}</button></td>
              <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openTeamBoxClips('team', 'lf', 'Lancers francs'); }}>{tot.ftm || 0}/{tot.fta || 0}</button></td>
              <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openTeamBoxClips('team', 'oreb', 'Rebonds offensifs'); }}>{tot.offReb || 0}</button></td>
              <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openTeamBoxClips('team', 'dreb', 'Rebonds défensifs'); }}>{tot.defReb || 0}</button></td>
              <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openTeamBoxClips('team', 'reb', 'Tous les rebonds'); }}>{(tot.offReb || 0) + (tot.defReb || 0)}</button></td>
              <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openTeamBoxClips('team', 'ast', 'Passes décisives'); }}>{tot.ast || 0}</button></td>
              <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openTeamBoxClips('team', 'stl', 'Interceptions'); }}>{(tot.stl || 0) + teamOnlyStl}</button></td>
              <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openTeamBoxClips('team', 'blk', 'Contres'); }}>{tot.blk || 0}</button></td>
              <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openTeamBoxClips('team', 'tov', 'Pertes de balle'); }}>{tot.to || 0}</button></td>
              <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openTeamBoxClips('team', 'fd', 'Fautes provoquées'); }}>{tot.fd || 0}</button></td>
              <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openTeamBoxClips('team', 'pf', 'Fautes'); }}>{tot.pf || 0}</button></td>
              <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openTeamBoxClips('team', 'all', 'Évaluation collective'); }}>{teamEval + teamOnlyStl}</button></td><td>—</td>
            </tr>
            <tr className="team-stat-row opponent-stat-row">
              <td className="l"><button type="button" className="boxStatBtn player" onClick={(e) => { stopCell(e); openTeamBoxClips('opponent', 'all', 'Toutes les actions'); }}><b>ÉQUIPE ADVERSE</b></button></td><td>—</td>
              <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openTeamBoxClips('opponent', 'pts', 'Points'); }}><b>{oppPts}</b></button></td>
              <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openTeamBoxClips('opponent', '2pts', '2PTS'); }}>{opp2m}/{oppShots2.length}</button></td>
              <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openTeamBoxClips('opponent', '3pts', '3PTS'); }}>{opp3m}/{oppShots3.length}</button></td>
              <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openTeamBoxClips('opponent', 'lf', 'Lancers francs'); }}>{oppFtm}/{oppFta}</button></td>
              <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openTeamBoxClips('opponent', 'oreb', 'Rebonds offensifs'); }}>{oppOreb}</button></td>
              <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openTeamBoxClips('opponent', 'dreb', 'Rebonds défensifs'); }}>{oppDreb}</button></td>
              <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openTeamBoxClips('opponent', 'reb', 'Tous les rebonds'); }}>{oppOreb + oppDreb}</button></td>
              <td>—</td><td>—</td><td>—</td>
              <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openTeamBoxClips('opponent', 'tov', 'Pertes de balle'); }}>{oppTov}</button></td>
              <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openTeamBoxClips('opponent', 'fd', 'Fautes provoquées'); }}>{oppFd}</button></td>
              <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openTeamBoxClips('opponent', 'pf', 'Fautes'); }}>{oppPf}</button></td><td>—</td><td>—</td>
            </tr>
            {box.length === 0 && teamOnlyStl === 0 && <tr><td className="l" colSpan={16}>Aucune stat pour le moment.</td></tr>}
          </tbody>
        </table>
      )}

      {/* ===== Boxscore joueur avancé : 2PTS intérieur / extérieur via Shot Chart ===== */}
      {boxTab === 'box-advanced' && (
        <table className="boxscoreClipTable advancedBoxscoreTable">
          <thead>
            <tr>
              <th className="l">Joueur</th><th>PTS</th><th>2PTS INT</th><th>2PTS EXT</th><th>3PTS</th><th>LF</th>
              <th>RO</th><th>RD</th><th>RT</th><th>PD</th><th>INT</th><th>CT</th><th>BP</th><th>FPRO</th><th>FPER</th><th>ÉVAL</th><th>+/-</th>
            </tr>
          </thead>
          <tbody>
            {box.map((l: any) => {
              const twoShots = actions.filter((a) => a.context !== 'defense' && a.playerId === l.p.id && a.actionType === 'tir' && a.shotType === '2PTS');
              const rangeOf = (a: StatA) => a.shotRange || (['z1','z2','z3','z4'].includes(String(a.zone || '')) ? 'interior' : 'exterior');
              const inside = twoShots.filter((a) => rangeOf(a) === 'interior');
              const outside = twoShots.filter((a) => rangeOf(a) === 'exterior');
              const inMade = inside.filter((a) => a.shotResult === 'made').length;
              const outMade = outside.filter((a) => a.shotResult === 'made').length;
              return (
                <tr key={`advanced:${l.p.id}`} className="clickRow" onClick={() => openPlayerBoxClips(l.p, 'all', 'Toutes les actions')}>
                  <td className="l"><button type="button" className="boxStatBtn player" onClick={(e) => { stopCell(e); openPlayerBoxClips(l.p, 'all', 'Toutes les actions'); }}>#{l.p.num} {l.p.name}</button></td>
                  <td><b>{pts(l)}</b></td>
                  <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openList(`#${l.p.num} ${l.p.name} · 2PTS intérieur`, inside); }}>{inMade}/{inside.length}</button></td>
                  <td><button type="button" className="boxStatBtn" onClick={(e) => { stopCell(e); openList(`#${l.p.num} ${l.p.name} · 2PTS extérieur`, outside); }}>{outMade}/{outside.length}</button></td>
                  <td>{l.p3m}/{l.p3a}</td><td>{l.ftm}/{l.fta}</td><td>{l.offReb || 0}</td><td>{l.defReb || 0}</td><td>{(l.offReb || 0) + (l.defReb || 0)}</td>
                  <td>{l.ast}</td><td>{l.stl}</td><td>{l.blk}</td><td>{l.to}</td><td>{l.fd || 0}</td><td>{l.pf}</td><td><b>{evalOf(l)}</b></td>
                  <td><b style={{ color: plusMinusOf(l.p.id) >= 0 ? 'var(--green)' : 'var(--red)' }}>{plusMinusOf(l.p.id) > 0 ? `+${plusMinusOf(l.p.id)}` : plusMinusOf(l.p.id)}</b></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {/* ===== Collectif ===== */}
      {boxTab === 'team' && (() => {
        const rows = tfRowsFor(boxSide);
        const list = sideActions(boxSide);
        const sidePts = list.reduce((sum, a) => sum + (boxSide === 'attaque' ? ptsOf(a) : themPtsOf(a)), 0);
        const sideShots = list.filter((a) => a.actionType === 'tir' && a.shotType !== 'LF');
        const sideMade = sideShots.filter((a) => a.shotResult === 'made').length;
        const sidePct = sideShots.length ? Math.round((sideMade / sideShots.length) * 100) : 0;
        return (
          <>
            <SideSwitch value={boxSide} onChange={setBoxSide} />
            <div className="cardrow">
              <button className="boxcard clickable" onClick={() => openList(boxSide === 'attaque' ? 'Toutes les actions attaque' : 'Toutes les actions défense', list)}><div className="bt-lbl2">Actions</div><div className="bt-val">{list.length}</div></button>
              <button className="boxcard clickable" onClick={() => openList('Tirs ' + boxSide, sideShots)}><div className="bt-lbl2">Tirs</div><div className="bt-val">{sideMade}/{sideShots.length}</div></button>
              <Card t={boxSide === 'attaque' ? 'Points marqués' : 'Points concédés'} v={sidePts} c="var(--gold)" onClick={() => openList(boxSide === 'attaque' ? 'Actions ayant marqué des points' : 'Actions ayant concédé des points', list.filter((a) => boxSide === 'attaque' ? ptsOf(a) > 0 : themPtsOf(a) > 0))} />
              <Card t="Réussite" v={sidePct + '%'} onClick={() => openList(`Tirs ${boxSide}`, sideShots)} />
              <Card t="Temps forts" v={rows.length} onClick={() => openList(`Actions avec temps fort · ${boxSide}`, list.filter((a) => Boolean(a.tempsFort)))} />
              <Card t="Fautes provoquées" v={(boxSide === 'attaque' ? teamBoxClips('fd') : opponentBoxClips('fd')).length} onClick={() => openList(`Fautes provoquées · ${boxSide}`, boxSide === 'attaque' ? teamBoxClips('fd') : opponentBoxClips('fd'))} />
              <Card t="PPP" v={list.length ? (sidePts / list.length).toFixed(2) : '0.00'} onClick={() => openList(`Possessions · ${boxSide}`, list)} />
            </div>
            <Sec t={boxSide === 'attaque' ? 'Temps forts offensifs' : 'Temps forts défensifs'} />
            {rows.length ? (
              <table>
                <thead><tr><th className="l">Temps fort</th><th>Poss.</th><th>Points</th><th>PPP</th><th>Réussite</th></tr></thead>
                <tbody>{rows.map((r) => (
                  <tr key={r.t.id} className="clickRow" onClick={() => openList(`${boxSide === 'attaque' ? 'Attaque' : 'Défense'} · ${tags.label(r.t.id)}`, r.list)}>
                    <td className="l">{tags.emoji(r.t.id)} {tags.label(r.t.id)}</td><td>{r.poss}</td><td>{r.points}</td><td>{r.ppp.toFixed(2)}</td><td>{r.pct}%</td>
                  </tr>
                ))}</tbody>
              </table>
            ) : <div className="tip">Aucune action {boxSide === 'attaque' ? 'offensive' : 'défensive'} rattachée à un temps fort.</div>}
          </>
        );
      })()}

      {/* ===== Matrice temps forts × résultats ===== */}
      {boxTab === 'matrix' && (() => {
        const rows = tfRowsFor(matrixSide);
        return rows.length ? (
          <>
            <SideSwitch value={matrixSide} onChange={setMatrixSide} />
            <table className="matrixClick">
              <thead><tr><th className="l">Temps fort</th><th>Marqué</th><th>Raté</th><th>Perte</th><th>%</th><th>Points</th><th>PPP</th></tr></thead>
              <tbody>{rows.map((r) => {
                const madeList = r.list.filter((a) => a.actionType === 'tir' && a.shotResult === 'made');
                const missedList = r.list.filter((a) => a.actionType === 'tir' && a.shotResult === 'missed');
                const lostList = r.list.filter((a) => matrixSide === 'attaque' ? a.actionType === 'perte' : a.actionType === 'perte-adverse');
                return (
                  <tr key={r.t.id}>
                    <td className="l clickCell" onClick={() => openList(`${matrixSide} · ${tags.label(r.t.id)}`, r.list)}>{tags.emoji(r.t.id)} {tags.label(r.t.id)}</td>
                    <td><button className="cellBtn ok" onClick={() => openList(`${tags.label(r.t.id)} · paniers marqués`, madeList)}>{r.made}</button></td>
                    <td><button className="cellBtn ko" onClick={() => openList(`${tags.label(r.t.id)} · tirs ratés`, missedList)}>{r.missed}</button></td>
                    <td><button className="cellBtn" onClick={() => openList(`${tags.label(r.t.id)} · pertes`, lostList)}>{r.lost}</button></td>
                    <td>{r.pct}%</td><td>{r.points}</td><td>{r.ppp.toFixed(2)}</td>
                  </tr>
                );
              })}</tbody>
            </table>
          </>
        ) : <><SideSwitch value={matrixSide} onChange={setMatrixSide} /><div className="tip">Aucune action {matrixSide === 'attaque' ? 'offensive' : 'défensive'} rattachée à un temps fort.</div></>;
      })()}

      {/* ===== AJOUT §11 · Rentabilité par système (attaque / défense) ===== */}
      {boxTab === 'systems' && (() => {
        const rows = sysRowsFor(sysSide);
        return rows.length ? (
          <>
            <SideSwitch value={sysSide} onChange={setSysSide} />
            <div className="tip" style={{ marginBottom: 8 }}>
              {sysSide === 'attaque' ? 'Rentabilité de tes systèmes offensifs' : 'Rendement concédé sur les systèmes adverses'} · PPP = points par possession · clique une cellule pour revoir les clips.
            </div>
            <table className="matrixClick">
              <thead><tr><th className="l">Système</th><th>Poss.</th><th>Marqué</th><th>Raté</th><th>Perte</th><th>%</th><th>Points</th><th>PPP</th></tr></thead>
              <tbody>{rows.map((r) => {
                const madeList = r.list.filter((a) => a.actionType === 'tir' && a.shotResult === 'made');
                const missedList = r.list.filter((a) => a.actionType === 'tir' && a.shotResult === 'missed');
                const lostList = r.list.filter((a) => sysSide === 'attaque' ? a.actionType === 'perte' : a.actionType === 'perte-adverse');
                return (
                  <tr key={r.key}>
                    <td className="l clickCell" onClick={() => openList(`${sysSide} · ${r.label}`, r.list)}>{r.label}</td>
                    <td>{r.poss}</td>
                    <td><button className="cellBtn ok" onClick={() => openList(`${r.label} · paniers marqués`, madeList)}>{r.made}</button></td>
                    <td><button className="cellBtn ko" onClick={() => openList(`${r.label} · tirs ratés`, missedList)}>{r.missed}</button></td>
                    <td><button className="cellBtn" onClick={() => openList(`${r.label} · pertes`, lostList)}>{r.lost}</button></td>
                    <td>{r.pct}%</td><td>{r.points}</td>
                    <td><b style={{ color: r.ppp >= 1 ? 'var(--green)' : r.ppp >= 0.8 ? 'var(--gold)' : 'var(--red)' }}>{r.ppp.toFixed(2)}</b></td>
                  </tr>
                );
              })}</tbody>
            </table>
          </>
        ) : (
          <>
            <SideSwitch value={sysSide} onChange={setSysSide} />
            <div className="tip">Aucun système {sysSide === 'attaque' ? 'offensif' : 'défensif'} codé. Associe un playbook à la création du match, ou code l'étape « Système de jeu » pendant la saisie.</div>
          </>
        );
      })()}

      {/* ===== Recherche avancée : filtres cumulables ===== */}
      {boxTab === 'search' && (
        <>
          <div className="srch-filters">
            <select value={fPlayer} onChange={(e) => setFPlayer(e.target.value)}><option value="all">Joueur : tous</option>{roster.map((p) => <option key={p.id} value={p.id}>#{p.num} {p.name}</option>)}</select>
            <select value={fQ} onChange={(e) => setFQ(e.target.value)}><option value="all">QT : tous</option>{[1, 2, 3, 4].map((n) => <option key={n} value={String(n)}>{periodLabel(n)}</option>)}</select>
            <select value={fTf} onChange={(e) => setFTf(e.target.value)}><option value="all">Temps fort : tous</option>{A.tfUsed.map((t) => <option key={t.id} value={t.id}>{tags.label(t.id)}</option>)}</select>
            <select value={fAct} onChange={(e) => setFAct(e.target.value)}><option value="all">Action : toutes</option><option value="tir">Tir</option><option value="perte">Perte</option><option value="faute-provoquee">Faute provoquée</option><option value="interception">Interception</option><option value="contre">Contre</option></select>
            <select value={fRes} onChange={(e) => setFRes(e.target.value)}><option value="all">Résultat : tous</option><option value="made">Marqué</option><option value="missed">Raté</option></select>
            <select value={fSide} onChange={(e) => setFSide(e.target.value as 'all' | 'attaque' | 'defense')}><option value="all">Att./Déf. : tout</option><option value="attaque">Attaque</option><option value="defense">Défense</option></select>
            <button className="srch-reset" onClick={() => { setFPlayer('all'); setFQ('all'); setFTf('all'); setFAct('all'); setFRes('all'); setFSide('all'); }}>↺ Réinitialiser</button>
          </div>
          <div className="srch-count"><b>{filtered.length}</b> action{filtered.length > 1 ? 's' : ''} trouvée{filtered.length > 1 ? 's' : ''}</div>
          <div className="srch-list">
            {filtered.slice(0, 200).map((a) => {
              const p = find(a.playerId);
              return <button key={a.id} className="srch-row clickRowBtn" onClick={() => setClipAction(a)}><span className="sr-t">{periodLabel(a.q)} {a.clock}</span><span className="sr-p">{p ? `#${p.num} ${p.name}` : a.context === 'defense' ? 'Adversaire' : '—'}</span><span className="sr-d">{a.context === 'defense' ? 'Défense' : 'Attaque'} · {tags.label(a.tempsFort)} · {describe(a, find).t}</span></button>;
            })}
            {filtered.length === 0 && <div className="tip">Aucune action ne correspond à ces filtres.</div>}
          </div>
        </>
      )}

      {/* ===== Lineups ===== */}
      {boxTab === 'lineups' && (
        A.lineups.length ? (
          <table>
            <thead><tr><th className="l">5 sur le terrain</th><th>Actions</th><th>Pts pour</th><th>Pts contre</th><th>+/-</th><th>OffRtg</th><th>DefRtg</th><th>NetRtg</th></tr></thead>
            <tbody>
              {A.lineups.slice().sort((a: any, b: any) => (b.us - b.them) - (a.us - a.them)).map((L: any, i: number) => {
                const names = L.ids.map((id: string) => { const p = roster.find((x) => x.id === id); return p ? '#' + p.num : '?'; }).join(' ');
                const diff = L.us - L.them;
                const off = L.n ? Math.round((L.us / L.n) * 100) : 0;
                const def = L.n ? Math.round((L.them / L.n) * 100) : 0;
                return (
                  <tr key={i}><td className="l">{names}</td><td>{L.n}</td><td>{L.us}</td><td>{L.them}</td>
                    <td><b style={{ color: diff >= 0 ? 'var(--green)' : 'var(--red)' }}>{diff >= 0 ? '+' : ''}{diff}</b></td>
                    <td>{off}</td><td>{def}</td><td><b style={{ color: off - def >= 0 ? 'var(--green)' : 'var(--red)' }}>{off - def >= 0 ? '+' : ''}{off - def}</b></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : <div className="tip">Pas encore de données de lineup.</div>
      )}

      {/* ===== Shot chart ===== */}
      {boxTab === 'shot' && (() => {
        const attackShotsAll = actions.filter((a) => a.context === 'attaque' && a.actionType === 'tir' && a.shotType !== 'LF');
        const attackShots = shotPlayer === 'all' ? attackShotsAll : attackShotsAll.filter((a) => a.playerId === shotPlayer);
        const defenseShots = actions.filter((a) => a.context === 'defense' && a.actionType === 'tir' && a.shotType !== 'LF');
        const summary = (arr: StatA[]) => {
          const att = arr.length;
          const made = arr.filter((a) => a.shotResult === 'made').length;
          return { att, made, pct: att ? Math.round((made / att) * 100) : 0 };
        };
        const Ashot = summary(attackShots);
        const Dshot = summary(defenseShots);
        return (
          <div className="box-shot dualShot">
            <div className="shot-head">
              <select value={shotPlayer} onChange={(e) => setShotPlayer(e.target.value)}>
                <option value="all">Tous les joueurs en attaque</option>
                {roster.map((p) => <option key={p.id} value={p.id}>#{p.num} {p.name}</option>)}
              </select>
              <div className="shot-tot">
                <span>Attaque <b>{Ashot.made}/{Ashot.att}</b> <b className="gold">{Ashot.pct}%</b></span>
                <span>Défense concédée <b>{Dshot.made}/{Dshot.att}</b> <b className="gold">{Dshot.pct}%</b></span>
              </div>
            </div>
            <div className="shotPair">
              <div className="shotPanel">
                <div className="boxsec">Shot chart attaque</div>
                {Ashot.att === 0 ? <div className="tip">Aucun tir attaque.</div> : <ShotChart
                  mode="analysis"
                  size="lg"
                  showPoints
                  showDots
                  showLabels={false}
                  shots={attackShots}
                  onZoneClick={(zoneId) => {
                    const zoneShots = attackShots.filter((a) => {
                      const actionZone = a.zone || resolveShotZone({ zone: a.zone, courtX: a.courtX, courtY: a.courtY } as any);
                      return actionZone === zoneId;
                    });
                    if (zoneShots.length) openList(`${shotPlayer === 'all' ? 'Tirs équipe' : `Tirs ${find(shotPlayer)?.name || 'joueur'}`} · ${zoneById(zoneId)?.shortLabel || zoneId}`, zoneShots);
                  }}
                  onShotClick={(a) => {
                    const shot = a as unknown as StatA;
                    openList(`${shotPlayer === 'all' ? 'Tir équipe' : `Tir ${find(shotPlayer)?.name || 'joueur'}`} · ${periodLabel(shot.q)} ${shot.clock}`, [shot]);
                  }}
                />}
              </div>
              <div className="shotPanel">
                <div className="boxsec">Shot chart défense — tirs concédés</div>
                {Dshot.att === 0 ? <div className="tip">Aucun tir concédé localisé.</div> : <ShotChart
                  mode="analysis"
                  size="lg"
                  showPoints
                  showDots
                  showLabels={false}
                  shots={defenseShots}
                  onZoneClick={(zoneId) => {
                    const zoneShots = defenseShots.filter((a) => {
                      const actionZone = a.zone || resolveShotZone({ zone: a.zone, courtX: a.courtX, courtY: a.courtY } as any);
                      return actionZone === zoneId;
                    });
                    if (zoneShots.length) openList(`Tirs concédés · ${zoneById(zoneId)?.shortLabel || zoneId}`, zoneShots);
                  }}
                  onShotClick={(a) => {
                    const shot = a as unknown as StatA;
                    openList(`Tir concédé · ${periodLabel(shot.q)} ${shot.clock}`, [shot]);
                  }}
                />}
              </div>
            </div>
          </div>
        );
      })()}

      {/* ===== Vidéo ===== */}
      {boxTab === 'video' && (
        videoClips.length ? (
          <div className="srch-list">
            {videoClips.map((a) => {
              const p = find(a.playerId);
              return <button key={a.id} className="srch-row clickRowBtn" onClick={() => setClipAction(a)}><span className="sr-t">{periodLabel(a.q)} {a.clock}</span><span className="sr-p">{p ? `#${p.num} ${p.name}` : a.context === 'defense' ? 'Adversaire' : '—'}</span><span className="sr-d">{a.context === 'defense' ? 'Défense' : 'Attaque'} · {tags.label(a.tempsFort)} · {describe(a, find).t}</span></button>;
            })}
          </div>
        ) : <div className="tip">Aucun clip vidéo synchronisé pour le moment.</div>
      )}

      {/* §25 · popup clips COMMUNE — Boxscore / Matrice / Systèmes / Shot chart */}
      <ActionClipsModal
        open={!!clipList || !!clipAction}
        actions={(clipList ? clipList.items : clipAction ? [clipAction] : []) as unknown as ClipAction[]}
        title={clipList ? clipList.title : clipAction ? 'Séquence codée' : ''}
        videoUrl={(videoProvider === 'local' || videoProvider === 'google_drive') ? videoUrl : ''}
        sync={sync}
        onClose={() => { setClipList(null); setClipAction(null); }}
        onSendSelection={onSendSelection ? (rows) => onSendSelection(rows as unknown as StatA[]) : undefined}
        onAddToMontage={onAddToMontage ? (a: ClipAction) => onAddToMontage(a as unknown as StatA) : undefined}
        onSaveNote={onSaveNote ? (a: ClipAction, note: string) => { if (a.id) onSaveNote(a.id, note); } : undefined}
        onTrim={onTrim ? (a: ClipAction, cs: number, ce: number) => { if (a.id) onTrim(a.id, cs, ce); } : undefined}
        getEdit={getEdit ? (a: ClipAction) => a.id ? getEdit(a.id) : undefined : undefined}
        describe={(a: ClipAction) => actionTitle(a as unknown as StatA)}
        playerName={(id: string | null | undefined) => { const p = find(id ?? null); return p ? `#${p.num} ${p.name}` : undefined; }}
        tempsFortLabel={(id: string | null | undefined) => tags.label(id ?? '')}
      />
    </div>
  );
}

/* ============================ Terrain ============================ */
function Court() {
  return (
    <svg
      viewBox="0 0 400 280"
      preserveAspectRatio="xMidYMid meet"
      className="courtSvg"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="wood" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#caa06a" />
          <stop offset="1" stopColor="#b07f3e" />
        </linearGradient>
      </defs>
      <rect width="400" height="280" fill="url(#wood)" />
      <g stroke="#fff" strokeWidth="2" fill="none" opacity=".92">
        <rect x="8" y="8" width="384" height="264" rx="4" />
        <rect x="150" y="8" width="100" height="104" fill="rgba(158,27,50,.40)" />
        <circle cx="200" cy="112" r="36" />
        <path d="M40 8 L40 64 A170 170 0 0 0 360 64 L360 8" />
        <circle cx="200" cy="34" r="9" stroke="#ff5a3c" strokeWidth="3" />
        <line x1="172" y1="20" x2="228" y2="20" strokeWidth="3" />
        <circle cx="200" cy="272" r="30" />
      </g>
    </svg>
  );
}

/* ============================ Styles ============================ */
function Style() {
  return (
    <style jsx global>{`
        .matchReviewConstructorCard{margin-top:12px;border:1px solid rgba(212,162,76,.42);border-radius:16px;background:linear-gradient(180deg,rgba(212,162,76,.08),rgba(107,26,44,.05));padding:14px;display:grid;gap:12px;box-shadow:inset 0 1px 0 rgba(255,255,255,.025)}
        .matchReviewConstructorTop{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:11px;align-items:center}
        .matchReviewConstructorIcon{width:42px;height:42px;border-radius:12px;display:grid;place-items:center;background:rgba(212,162,76,.12);border:1px solid rgba(212,162,76,.28);font-size:20px}
        .matchReviewConstructorTop>div:nth-child(2){display:grid;gap:3px}.matchReviewConstructorTop b{font-size:11px;color:#d4a24c;letter-spacing:.04em}.matchReviewConstructorTop small{font-size:9px;color:#9eacc0;line-height:1.45}
        .matchReviewConstructorTop>button{border:1px solid #d4a24c;border-radius:9px;background:#6b1a2c;color:#fff;padding:9px 12px;font-weight:900;cursor:pointer;white-space:nowrap}
        .matchReviewConstructorGrid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
        .matchReviewConstructorGrid>div{min-height:92px;border:1px solid #2a3850;border-radius:11px;background:#0f1929;padding:10px;display:grid;align-content:start;gap:4px}
        .matchReviewConstructorGrid strong{font-size:9px;color:#d4a24c}.matchReviewConstructorGrid b{font-size:10px;color:#fff}.matchReviewConstructorGrid span{font-size:8px;line-height:1.45;color:#8f9db2}
        .matchReviewConstructorFlow{display:flex;align-items:center;gap:5px;flex-wrap:wrap;padding:8px 10px;border:1px dashed #33415a;border-radius:10px;background:#0b1422}.matchReviewConstructorFlow>span{font-size:8px;color:#78869b;margin-right:3px}.matchReviewConstructorFlow b{font-size:8px;color:#fff;border:1px solid #344159;border-radius:999px;padding:4px 7px;background:#111c2e}.matchReviewConstructorFlow i{font-style:normal;color:#d4a24c;font-size:9px}.matchReviewConstructorNote{margin:0;font-size:8px;color:#7f8ca0}

        @media(max-width:900px){.matchReviewConstructorGrid{grid-template-columns:1fr 1fr}.matchReviewConstructorTop{grid-template-columns:auto 1fr}.matchReviewConstructorTop>button{grid-column:1/-1;width:100%}}
        @media(max-width:560px){.matchReviewConstructorGrid{grid-template-columns:1fr}}

      html,
      body,
      body > div:first-child {
        height: 100%;
      }

      body.prise-stats-fullscreen {
        overflow: hidden !important;
      }

      body.prise-stats-fullscreen > header,
      body.prise-stats-fullscreen > footer,
      body.prise-stats-fullscreen .site-header,
      body.prise-stats-fullscreen .site-footer,
      body.prise-stats-fullscreen .main-header,
      body.prise-stats-fullscreen .main-footer,
      body.prise-stats-fullscreen header:not(.h),
      body.prise-stats-fullscreen footer {
        display: none !important;
      }

      .ps-root {
        --bg: #0a0e1a;
        --panel: #10131f;
        --panel2: #171b29;
        --card: #1b2030;
        --border: #2a3142;
        --txt: #eef1f7;
        --mute: #8a93a8;
        --bordeaux: #9e1b32;
        --bordeaux2: #c12a44;
        --gold: #d9a441;
        --green: #36b37e;
        --red: #e5484d;
        --blue: #3f7bd1;
        --orange: #d9772f;

        position: fixed;
        inset: 0;
        z-index: 9999;
        height: 100dvh;
        width: 100vw;
        overflow: hidden;
        background: radial-gradient(1000px 520px at 50% -10%, #141a2b 0%, var(--bg) 62%);
        color: var(--txt);
        font-family: "Roboto", "Segoe UI", system-ui, sans-serif;
        display: flex;
        flex-direction: column;
      }

      .ps-root * {
        box-sizing: border-box;
      }

      .ps-root button {
        font: inherit;
        cursor: pointer;
      }

      .ps-root h1,
      .ps-root h2,
      .ps-root h3,
      .wztitle,
      .num,
      .clk,
      .qtag {
        font-size: 13px;
        line-height: 1;
        color: var(--gold);
        font-weight: 900;
      }

      /* ===== ÉCRAN CRÉER LE MATCH (design V10.8) ===== */
      #create-match { position: fixed; inset: 0; z-index: 40; overflow: auto; display: flex; flex-direction: column;
        background: radial-gradient(1200px 600px at 50% -5%, #141a2b 0%, var(--bg) 60%); }
      .cm-head { flex: 0 0 auto; display: flex; align-items: center; justify-content: space-between; padding: 16px 26px; border-bottom: 1px solid var(--border); }
      .cm-brand { display: flex; align-items: center; gap: 11px; }
      .cm-logo { width: 34px; height: 34px; border-radius: 9px; background: var(--panel2); display: grid; place-items: center; color: var(--gold); font-size: 17px; }
      .cm-t { font-size: 13px; font-weight: 900; letter-spacing: .03em; } .cm-s { font-size: 9px; color: var(--mute); font-weight: 800; letter-spacing: .12em; }
      .cm-head-r { display: flex; gap: 10px; align-items: center; }

      .projectMenuWrap{position:relative}.menuDots{min-width:44px;justify-content:center;font-size:16px;letter-spacing:2px}.projectMenu{position:fixed;right:12px;z-index:12000;width:min(280px,calc(100vw - 24px));overflow:auto;overscroll-behavior:contain;box-sizing:border-box;padding:8px;border:1px solid var(--border);border-radius:12px;background:#0d1626;box-shadow:0 18px 50px rgba(0,0,0,.45);display:grid;gap:4px}.projectMenu{--border:#34415a;--gold:#d4a24c}.projectMenu button{width:100%;border:0;border-radius:8px;background:transparent;color:#eef3fb;text-align:left;padding:9px 10px;font-size:11px;font-weight:850;cursor:pointer}.projectMenu button:hover{background:rgba(255,255,255,.07)}.projectMenu .danger{color:#ff8792}.layoutToggleRow{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:8px;padding:8px 10px;border-radius:8px;background:rgba(255,255,255,.04);color:#8f9bb0;font-size:10px;font-weight:850}.layoutToggleRow span:last-child{text-align:right}.layoutToggleRow span.on{color:#fff}.layoutToggle{position:relative!important;width:42px!important;height:22px!important;padding:0!important;border:1px solid var(--gold)!important;border-radius:999px!important;background:#111b2d!important}.layoutToggle i{position:absolute;top:3px;left:3px;width:14px;height:14px;border-radius:50%;background:var(--gold);transition:transform .18s ease}.layoutToggle.coding i{transform:translateX(20px)}.projectMenuSep{height:1px;background:var(--border);margin:4px 2px}.trackpadHint{font-size:10px;color:#9eabc0;border:1px solid var(--border);border-radius:999px;padding:5px 9px}.stageHeadWithConfig{position:relative}.stageHeadWithConfig .stageConfigBtn{position:absolute;right:0;top:0;width:30px;height:30px;border:1px solid var(--border);border-radius:8px;background:rgba(212,162,76,.10);color:var(--gold);font-weight:900;cursor:pointer}.panelResizeHandle{min-width:7px;border-radius:999px;background:linear-gradient(180deg,transparent 8%,rgba(212,162,76,.28) 24%,rgba(212,162,76,.58) 50%,rgba(212,162,76,.28) 76%,transparent 92%);cursor:col-resize;display:flex;align-items:center;justify-content:center;touch-action:none;user-select:none}.panelResizeHandle span{font-size:14px;color:#d4a24c;opacity:.8;writing-mode:vertical-rl}.videoMaximized{grid-template-columns:1fr!important}.videoMaximized>.panelResizeHandle,.videoMaximized>.lc-code,.videoMaximized>.lc-right{display:none!important}.videoMaximized>.lc-video{grid-column:1!important;width:100%;min-width:0}.videoMaximized .videoSlot.big{min-height:0;height:100%}.videoMaximized .vplayer{height:100%;max-height:none}.codingLogicSetup{margin-top:10px;border:1px solid var(--border);border-radius:11px;background:var(--panel);padding:10px;display:grid;gap:8px}.codingLogicSetupHead{display:flex;align-items:center;justify-content:space-between;gap:10px}.codingLogicSetupHead>div{display:grid;gap:2px}.codingLogicSetupHead b{font-size:10px;color:var(--gold)}.codingLogicSetupHead small{font-size:9px;color:var(--mute)}.codingLogicSetupHead button,.codingLogicSetupRow button{border:1px solid var(--gold);border-radius:8px;background:rgba(212,162,76,.1);color:var(--gold);padding:7px 9px;font-size:9px;font-weight:900;cursor:pointer}.codingLogicSetupRow{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:7px}.codingLogicSetupRow select{min-width:0;border:1px solid var(--border);border-radius:8px;background:var(--card);color:var(--txt);padding:8px;font-size:10px}.codingLogicPath{display:flex;align-items:center;gap:4px;flex-wrap:wrap}.codingLogicPath span{border:1px solid #35415a;border-radius:999px;background:#111b2d;color:#c4cedd;padding:4px 7px;font-size:8px;font-weight:850}.codingLogicPath i{font-style:normal;color:#65738b;font-size:8px}.codingLogicPath em{flex-basis:100%;font-style:normal;color:#8794aa;font-size:8px;margin-top:2px}.foulOutcomeGrid{display:grid;grid-template-columns:1fr 1fr;gap:8px}.foulOutcomeGrid .foulTouch{grid-column:1/-1}.foulOutcomeGrid .chip{min-height:44px}.individualDefenseHint{border:1px solid #39465d;border-radius:9px;background:#101a2b;padding:7px 9px;color:#9eabc0;font-size:9px}.individualLinkBox{margin-top:10px;border:1px solid var(--border);background:var(--panel);border-radius:10px;padding:10px}.individualLinkBox label{display:block;color:var(--mute);font-size:10px;font-weight:850;margin-bottom:6px}.individualLinkBox select{width:100%;border:1px solid var(--border);border-radius:8px;background:var(--card);color:var(--txt);padding:8px}.cm-video{grid-template-columns:repeat(4,minmax(0,1fr)) !important}.cm-vid-note{margin-top:6px;font-size:8px;font-weight:850;color:var(--gold)}
      @media(max-width:900px){.cm-video{grid-template-columns:1fr !important}.projectMenu{position:fixed;right:12px;top:72px;width:min(300px,calc(100vw - 24px))}.panelResizeHandle{display:none!important}.videoMaximized>.lc-code,.videoMaximized>.lc-right{display:none!important}}
      .cm-ghost { display: flex; align-items: center; gap: 7px; background: var(--panel2); border: 1px solid var(--border); border-radius: 10px; padding: 9px 14px; font-size: 12px; font-weight: 800; color: var(--txt); cursor: pointer; }
      .cm-ghost.sm { padding: 6px 11px; font-size: 11px; }
      .cm-body { flex: 1; display: grid; grid-template-columns: 1fr 1fr; gap: 22px; padding: 24px 26px; align-items: start; }
      .cm-hero { display: flex; gap: 18px; align-items: center; margin-bottom: 20px; }
      .cm-hero-ic { width: 92px; height: 92px; border-radius: 50%; background: radial-gradient(circle at 40% 30%, #6d1626, #45101c); display: grid; place-items: center; font-size: 38px; flex: 0 0 auto; border: 1px solid #7c2136; }
      .cm-eyebrow { font-size: 11px; font-weight: 900; color: var(--gold); letter-spacing: .14em; }
      .cm-h1 { font-size: 44px; font-weight: 900; line-height: 1.02; margin: 2px 0 6px; }
      .cm-sub { font-size: 13px; color: var(--mute); }
      .cm-card { background: rgba(16,19,31,.7); border: 1px solid var(--border); border-radius: 16px; padding: 18px 20px; margin-bottom: 16px; }
      .cm-card-t { font-size: 12px; font-weight: 900; color: var(--gold); letter-spacing: .08em; margin-bottom: 14px; }
      .cm-opt { color: var(--mute); font-weight: 700; letter-spacing: .04em; font-size: 10px; margin-left: 6px; }
      .cm-form { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
      .cm-field { display: flex; flex-direction: column; gap: 6px; font-size: 11px; font-weight: 800; color: var(--mute); }
      .cm-auto { font-size: 10px; font-weight: 600; color: var(--mute); font-style: italic; }
      .cm-auto b { color: var(--gold); font-style: normal; }
      .cm-input { display: flex; align-items: center; gap: 8px; border: 1px solid var(--border); border-radius: 10px; background: var(--panel); padding: 0 11px; height: 44px; }
      .cm-input span { color: var(--mute); font-size: 13px; }
      .cm-input input, .cm-input select { flex: 1; border: 0; background: transparent; color: var(--txt); font: inherit; font-size: 13px; font-weight: 700; outline: none; height: 100%; }
      .cm-input input::placeholder { color: #5a6070; font-weight: 600; }
      .cm-venue { display: grid; grid-template-columns: 1fr 1fr; border: 1px solid var(--border); border-radius: 10px; overflow: hidden; height: 44px; }
      .cm-v { background: var(--panel); font-size: 12px; font-weight: 900; display: flex; align-items: center; justify-content: center; gap: 6px; color: var(--txt); cursor: pointer; border: 0; }
      .cm-v.on { background: var(--gold); color: #201b19; }
      .cm-video { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 12px; }
      .cm-vid { position: relative; border: 1px solid var(--border); border-radius: 14px; background: var(--card); padding: 16px 14px; cursor: pointer; min-height: 120px; }
      .cm-vid.on { border-color: var(--gold); }
      .cm-vid-ck { position: absolute; top: 10px; right: 10px; width: 22px; height: 22px; border-radius: 50%; background: var(--gold); color: #201b19; display: grid; place-items: center; font-size: 12px; font-weight: 900; }
      .cm-vid-ic { font-size: 22px; color: var(--gold); margin-bottom: 8px; }
      .cm-vid-t { font-size: 13px; font-weight: 800; margin-bottom: 4px; } .cm-vid-d { font-size: 11px; color: var(--mute); line-height: 1.35; }
      .cm-right { background: rgba(16,19,31,.55); border: 1px solid var(--border); border-radius: 16px; padding: 16px; }
      .cm-right-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; }
      .cm-5t { font-size: 13px; } .cm-5t b { color: var(--gold); } .cm-5c { color: var(--mute); font-size: 11px; font-weight: 800; margin-left: 6px; }
      .cm-players { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 11px; }
      .cm-p { position: relative; border: 1px solid var(--border); border-radius: 13px; background: var(--card); padding: 12px 10px 10px; text-align: center; cursor: pointer; transition: border-color .12s; }
      .cm-p:hover { border-color: #3a4256; }
      .cm-p.on { border-color: var(--gold); box-shadow: 0 0 0 1px var(--gold) inset; }
      .cm-p-num { position: absolute; top: 9px; left: 11px; font-size: 17px; font-weight: 900; }
      .cm-p-ck { position: absolute; top: 9px; right: 11px; color: var(--mute); font-size: 15px; }
      .cm-p.on .cm-p-ck { color: var(--gold); }
      .cm-p-av { width: 56px; height: 56px; border-radius: 50%; overflow: hidden; margin: 6px auto 8px; display: grid; place-items: center; }
      .cm-p-av .av { width: 56px; height: 56px; border-radius: 50%; font-size: 18px; }
      .cm-p-nm { font-size: 12px; font-weight: 800; }
      .cm-p-jersey { margin-top: 7px; display: flex; align-items: center; justify-content: center; gap: 6px; cursor: default; }
      .cm-p-jersey span { font-size: 8px; font-weight: 900; letter-spacing: .7px; color: rgba(255,255,255,.5); white-space: nowrap; }
      .cm-p-jersey input { width: 42px; height: 28px; border: 1px solid rgba(212,162,76,.45); border-radius: 8px; background: rgba(5,8,15,.72); color: var(--gold); text-align: center; font-size: 14px; font-weight: 950; outline: none; }
      .cm-p-jersey input:focus { border-color: var(--gold); box-shadow: 0 0 0 2px rgba(212,162,76,.14); }
      .cm-p-pos { font-size: 9.5px; font-weight: 800; margin-top: 3px; color: var(--blue); }
.cm-no-roster{grid-column:1/-1;display:flex;align-items:center;justify-content:center;gap:8px;padding:12px}.cm-no-roster button{border:1px solid #D4A24C;background:transparent;color:#D4A24C;border-radius:7px;padding:6px 8px;font-weight:900;cursor:pointer}
            .cm-purpose{display:grid;grid-template-columns:1fr 1fr;gap:9px}.cm-purpose>button{position:relative;display:grid;grid-template-columns:34px 1fr;column-gap:9px;align-items:center;text-align:left;border:1px solid #2b3850;background:#101827;color:#fff;border-radius:12px;padding:11px;cursor:pointer}.cm-purpose>button>span{grid-row:1/3;font-size:22px}.cm-purpose>button>b{font-size:11px}.cm-purpose>button>small{color:#8190a7;font-size:8px}.cm-purpose>button.on{border-color:#D4A24C;background:rgba(212,162,76,.10)}.cm-purpose>button.scout.on{border-color:#8c5bd9;background:rgba(140,91,217,.10)}.cm-scout-empty{margin-top:9px;padding:10px;border:1px dashed #46536a;border-radius:10px;color:#96a2b4;font-size:9px}.cm-scout-empty button{margin-left:7px;border:0;background:#D4A24C;color:#111827;border-radius:7px;padding:6px 8px;font-weight:900;cursor:pointer}@media(max-width:760px){.cm-purpose{grid-template-columns:1fr}}
      .cm-roster-help { margin: 8px 0 10px; padding: 9px 11px; border: 1px solid rgba(212,162,76,.22); border-radius: 10px; background: rgba(212,162,76,.06); font-size: 10px; line-height: 1.45; color: #aab5c7; }
      .cm-match-roster { max-height: 310px; overflow: auto; padding-right: 3px; }
      .cm-p.squad { border-color: rgba(212,162,76,.58); background: rgba(212,162,76,.08); }
      .cm-squad-toggle { position: absolute; top: 8px; right: 8px; z-index: 2; width: 28px; height: 28px; border-radius: 8px; border: 1px solid #34435e; background: #121d30; color: #cbd5e1; font-weight: 950; cursor: pointer; }
      .cm-squad-toggle.selected { border-color: var(--gold); background: var(--gold); color: #10131a; }
      .cm-starters-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 16px; padding-top: 14px; border-top: 1px solid var(--border); }
      .cm-starter-picker { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 7px; margin-top: 10px; }
      .cm-starter-card { min-width: 0; border: 1px solid #2b3850; border-radius: 11px; background: #101827; color: #fff; padding: 8px; display: grid; grid-template-columns: 30px 30px 1fr; align-items: center; gap: 6px; text-align: left; cursor: pointer; }
      .cm-starter-card.on { border-color: var(--gold); background: rgba(212,162,76,.12); }
      .cm-starter-card .av { width: 28px !important; height: 28px !important; }
      .cm-starter-card > b { color: var(--gold); font-size: 11px; }
      .cm-starter-card > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 10px; font-weight: 850; }
      .cm-starter-card > small { grid-column: 2 / 4; font-size: 8px; color: #7f8da4; font-weight: 900; }
      .cm-starter-card.on > small { color: var(--gold); }
      .cm-starter-empty { grid-column: 1 / -1; padding: 16px; border: 1px dashed #34435e; border-radius: 10px; color: #8290a5; text-align: center; font-size: 10px; }
      .cm-5c.ok { color: var(--gold); }
      .cm-slot { display: flex; flex-direction: column; gap: 5px; }
      .cm-slot-l { font-size: 9px; font-weight: 800; color: var(--mute); letter-spacing: .04em; text-align: center; }
      .cm-slot-e { border: 1px dashed var(--border); border-radius: 10px; min-height: 54px; display: grid; place-items: center; font-size: 11px; font-weight: 800; color: var(--mute); text-align: center; padding: 4px; }
      .cm-slot-f { border: 1px solid var(--gold); border-radius: 10px; min-height: 54px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; background: rgba(212,162,76,.1); font-size: 11px; font-weight: 800; padding: 4px; position: relative; }
      .cm-slot-f .rm { position: absolute; top: 3px; right: 5px; color: var(--mute); font-size: 11px; cursor: pointer; }
      .cm-warn { margin-top: 14px; display: flex; align-items: center; gap: 9px; background: rgba(212,162,76,.1); border: 1px solid rgba(212,162,76,.4); border-radius: 10px; padding: 11px 14px; font-size: 12px; font-weight: 700; color: var(--gold); }
      .cm-warn.ok { background: rgba(54,179,126,.12); border-color: rgba(54,179,126,.4); color: var(--green); }
      .cm-foot { flex: 0 0 auto; display: grid; grid-template-columns: 1fr auto; gap: 22px; align-items: center; padding: 18px 26px; margin: 0 26px 22px; background: rgba(16,19,31,.8); border: 1px solid var(--border); border-radius: 16px; }
      .cm-sum-t { font-size: 12px; font-weight: 900; color: var(--gold); letter-spacing: .08em; margin-bottom: 12px; }
      .cm-sum-grid { display: grid; grid-template-columns: repeat(6,auto); gap: 26px; }
      .cm-sum { display: flex; flex-direction: column; gap: 4px; }
      .cm-sum-l { font-size: 9px; font-weight: 800; color: var(--mute); letter-spacing: .08em; }
      .cm-sum-v { font-size: 13px; font-weight: 800; } .cm-sum-v .gold { color: var(--gold); }
      .cm-start-wrap { text-align: center; }
      .cm-start { background: linear-gradient(180deg,#c12a44,#8a1428); border: 1px solid #c12a44; border-radius: 12px; padding: 18px 34px; font-size: 17px; font-weight: 900; color: #fff; white-space: nowrap; }
      .cm-start:disabled { background: #2a2030; border-color: #3a2f3a; color: #7a6a72; cursor: not-allowed; opacity: .7; }
      .cm-start:not(:disabled) { box-shadow: 0 10px 30px -10px #c12a44; cursor: pointer; }
      .cm-start-hint { font-size: 11px; color: var(--mute); margin-top: 8px; }
      .cm-start-fixed { position: fixed; right: 42px; bottom: 34px; z-index: 9999; display: flex; align-items: center; gap: 10px; }
      .cm-start-main { min-width: 250px; border-radius: 16px; background: linear-gradient(135deg,#d4a24c,#f3c75b); border-color: #f3c75b; color: #0b0f1e; box-shadow: 0 14px 34px rgba(212,162,76,.35); text-transform: uppercase; letter-spacing: .04em; }
      .cm-start-main:disabled { background: #2a2030; border-color: #3a2f3a; color: #7a6a72; box-shadow: none; }
      .cm-start-fixed-only {
        position: fixed;
        right: 42px;
        bottom: 34px;
        z-index: 2147483647;
        height: 56px;
        min-width: 265px;
        padding: 0 42px;
        border-radius: 18px;
        border: 2px solid #f3c75b;
        background: linear-gradient(135deg,#d4a24c,#f3c75b);
        color: #080b17;
        font-size: 16px;
        font-weight: 950;
        letter-spacing: .04em;
        text-transform: uppercase;
        box-shadow: 0 16px 38px rgba(212,162,76,.42);
        cursor: pointer;
      }
      .cm-start-fixed-only:hover:not(:disabled) { transform: translateY(-2px); }
      .cm-start-fixed-only:disabled {
        opacity: .38;
        cursor: not-allowed;
        filter: grayscale(.4);
        box-shadow: none;
      }

      .cm-left .vid-input { margin-top: 12px; }
      /* AJOUT §12 · effectif adverse */
      .opp-add { display: grid; grid-template-columns: 70px 1fr auto; gap: 6px; }
      .opp-add input { border: 1px solid var(--border); background: var(--card); color: var(--txt); border-radius: 8px; padding: 8px 9px; font: inherit; font-size: 12.5px; }
      .opp-addbtn { border: 1px solid var(--gold); background: rgba(212,162,76,.12); color: var(--gold); border-radius: 8px; padding: 8px 12px; font-size: 12px; font-weight: 900; cursor: pointer; white-space: nowrap; }
      .opp-list { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 9px; }
      .opp-chip { display: inline-flex; align-items: center; gap: 6px; border: 1px solid var(--border); background: var(--card); border-radius: 999px; padding: 5px 6px 5px 11px; font-size: 12px; font-weight: 700; }
      .opp-chip button { border: none; background: rgba(229,72,77,.15); color: var(--red); border-radius: 50%; width: 18px; height: 18px; cursor: pointer; font-size: 10px; }

      /* AJOUT · mapping playbook */
      .pbmap { display: grid; grid-template-columns: 1fr 1fr; gap: 7px; margin-top: 12px; }
      .pbmap-row { display: grid; grid-template-columns: minmax(0,1fr) minmax(0,1.2fr); align-items: center; gap: 6px; font-size: 11px; font-weight: 800; color: var(--mute); }
      .pbmap-slot { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .pbmap-row select { border: 1px solid var(--border); background: var(--card); color: var(--txt); border-radius: 7px; padding: 6px 7px; font: inherit; font-size: 11.5px; font-weight: 700; min-width: 0; }
      @media (max-width: 700px) { .pbmap { grid-template-columns: 1fr; } }

      /* AJOUT · projets brouillons */
      .prj-list { display: flex; flex-direction: column; gap: 8px; }
      .prj-row { display: grid; grid-template-columns: minmax(0,1fr) auto auto; align-items: center; gap: 8px; border: 1px solid var(--border); border-radius: 10px; padding: 9px 11px; background: var(--card); }
      .prj-tx { min-width: 0; display: grid; gap: 2px; }
      .prj-tx b { font-size: 13px; } .prj-tx small { font-size: 11px; color: var(--mute); }
      .prj-open { border: 1px solid var(--gold); background: rgba(212,162,76,.12); color: var(--gold); border-radius: 8px; padding: 7px 12px; font-size: 12px; font-weight: 900; cursor: pointer; white-space: nowrap; }
      .prj-del { border: 1px solid var(--border); background: var(--panel); color: var(--red); border-radius: 8px; padding: 7px 10px; font-size: 12px; cursor: pointer; }
      .prj-open:disabled, .prj-del:disabled { opacity: .5; cursor: not-allowed; }
      /* 2026-08-24 · sélection compacte de l'effectif du match */
      .cm-roster-checklist{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;max-height:230px;overflow:auto;padding:2px}
      .cm-roster-line{display:grid;grid-template-columns:22px 48px minmax(0,1fr) 72px;align-items:center;gap:7px;border:1px solid #29364d;background:#101827;border-radius:9px;padding:7px 9px;cursor:pointer;min-width:0}
      .cm-roster-line:hover{border-color:#465570}.cm-roster-line.on{border-color:rgba(212,162,76,.65);background:rgba(212,162,76,.09)}
      .cm-roster-line input{width:16px;height:16px;accent-color:var(--gold)}
      .cm-roster-line-num{color:var(--gold);font-size:10px;font-weight:950}.cm-roster-line-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:10px;font-weight:850}.cm-roster-line-pos{text-align:right;color:#7e8ca3;font-size:9px}
      .cm-selected-roster{margin-top:12px;border-top:1px solid var(--border);padding-top:12px}.cm-selected-roster-title{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px}.cm-selected-roster-title b{font-size:11px;color:var(--gold);text-transform:uppercase}.cm-selected-roster-title span{font-size:9px;color:#8794a8;font-weight:900}
      .cm-selected-roster-cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px}.cm-selected-player{position:relative;display:grid;grid-template-columns:34px minmax(0,1fr) 46px;align-items:center;gap:7px;border:1px solid #2b3850;background:#101827;border-radius:10px;padding:8px;min-width:0}.cm-selected-player>.av{width:32px!important;height:32px!important}.cm-selected-player b,.cm-selected-player small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.cm-selected-player b{font-size:9.5px}.cm-selected-player small{font-size:8px;color:#77869d;margin-top:2px}.cm-selected-number{display:grid;grid-template-columns:auto 1fr;align-items:center;gap:3px}.cm-selected-number span{font-size:7px;color:#7f8da4;font-weight:900}.cm-selected-number input{width:31px;height:28px;border:1px solid rgba(212,162,76,.45);border-radius:7px;background:#080d17;color:var(--gold);text-align:center;font-weight:950}.cm-selected-remove{position:absolute;top:4px;right:4px;width:24px;height:24px;border:1px solid rgba(239,68,68,.18);border-radius:7px;background:rgba(239,68,68,.05);color:#94a3b8;font-size:11px;display:grid;place-items:center;cursor:pointer}.cm-selected-remove:hover{background:rgba(239,68,68,.14);border-color:rgba(239,68,68,.4);color:#f87171}.cm-clear-roster{width:30px;height:30px;padding:0;border:1px solid rgba(239,68,68,.22);border-radius:8px;background:rgba(239,68,68,.06);color:#cbd5e1;display:grid;place-items:center;font-size:12px;cursor:pointer}.cm-clear-roster:hover{background:rgba(239,68,68,.14);border-color:rgba(239,68,68,.45);color:#f87171}
      @media(max-width:760px){.cm-roster-checklist{grid-template-columns:1fr}.cm-selected-roster-cards{grid-template-columns:1fr 1fr}}


      /* 2026-08-24 · effectif unique + sélection directe du 5 majeur */
      .cm-selected-player{padding-right:30px}.cm-selected-player{cursor:pointer}.cm-selected-player.starter{border-color:var(--gold);background:rgba(212,162,76,.10);box-shadow:0 0 0 1px rgba(212,162,76,.20) inset}
      .cm-selected-star{position:absolute;top:5px;right:5px;width:23px;height:23px;border:1px solid #40506a;border-radius:7px;background:#121d30;color:#8593a8;font-size:14px;line-height:1;display:grid;place-items:center;cursor:pointer;z-index:2}.cm-selected-star.on{border-color:var(--gold);background:var(--gold);color:#17130d}.cm-selected-star:hover{border-color:var(--gold);color:var(--gold)}.cm-selected-star.on:hover{color:#17130d}
      .cm-selected-remove{top:auto!important;bottom:4px!important;right:6px!important}
      .cm-starting-five-only{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:7px;margin-top:10px}.cm-five-player{min-width:0;border:1px solid var(--gold);border-radius:10px;background:rgba(212,162,76,.10);color:#fff;padding:8px 6px;display:grid;grid-template-columns:28px 30px minmax(0,1fr);align-items:center;gap:5px;text-align:left;cursor:pointer}.cm-five-player .av{width:27px!important;height:27px!important}.cm-five-player>b{color:var(--gold);font-size:9px}.cm-five-player>span{font-size:9px;font-weight:850;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.cm-five-player>small{grid-column:2/4;font-size:7px;color:var(--gold);font-weight:950}.cm-five-empty{grid-column:1/-1;padding:13px;border:1px dashed #34435e;border-radius:9px;color:#8290a5;text-align:center;font-size:9px}.cm-five-empty.compact{padding:7px}
      @media(max-width:900px){.cm-starting-five-only{grid-template-columns:repeat(3,minmax(0,1fr))}}
      @media(max-width:600px){.cm-starting-five-only{grid-template-columns:1fr 1fr}}

      @media (max-width: 1000px) {
        .cm-body { grid-template-columns: 1fr; }
        .cm-h1 { font-size: 34px; }
        .cm-sum-grid { grid-template-columns: 1fr 1fr 1fr; gap: 14px; }
        .cm-foot { grid-template-columns: 1fr; gap: 14px; }
      }
      @media (max-width: 600px) {
        .cm-form { grid-template-columns: 1fr; } .cm-video { grid-template-columns: 1fr; }
        .cm-players { grid-template-columns: 1fr 1fr; }
        .cm-hero-ic { width: 64px; height: 64px; font-size: 26px; } .cm-h1 { font-size: 26px; }
        .cm-sum-grid { grid-template-columns: 1fr 1fr; } .cm-start { width: 100%; }
      }

      .setup {
        flex: 1;
        display: grid;
        place-items: center;
        padding: 20px;
        overflow: hidden;
      }

      .setup-card {
        width: min(820px, 100%);
        max-height: calc(100dvh - 40px);
        overflow: auto;
        background: linear-gradient(180deg, #0e1730, #0a1224);
        border: 1px solid var(--border);
        border-radius: 16px;
        box-shadow: 0 30px 80px -20px #000;
      }

      .setup-head {
        padding: 16px 20px;
        border-bottom: 1px solid var(--border);
        background: linear-gradient(90deg, rgba(158, 27, 50, 0.25), transparent);
      }

      .kicker {
        font-size: 13px;
        letter-spacing: 0.16em;
        color: var(--gold);
        font-weight: 700;
      }

      .setup-head h1 {
        font-size: 22px;
        margin: 4px 0 0;
      }

      .setup-body {
        padding: 18px 20px;
        display: flex;
        flex-direction: column;
        gap: 16px;
      }

      .row {
        display: grid;
        grid-template-columns: repeat(4, 1fr);
        gap: 10px;
      }

      .fld {
        display: flex;
        flex-direction: column;
        gap: 6px;
        font-size: 12px;
        color: var(--mute);
      }

      .fld input,
      .fld select {
        background: #0a1224;
        border: 1px solid var(--border);
        border-radius: 9px;
        color: var(--txt);
        padding: 9px 10px;
        font-size: 13px;
      }

      .venue-switch {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 6px;
        background: #0a1224;
        border: 1px solid var(--border);
        border-radius: 9px;
        padding: 4px;
      }

      .venue-switch button {
        border: 0;
        border-radius: 7px;
        background: transparent;
        color: var(--mute);
        padding: 7px 8px;
        font-weight: 900;
        cursor: pointer;
      }

      .venue-switch button.on {
        background: var(--gold);
        color: #1a0f05;
      }

      /* --- V5 vidéo : choix à la création --- */
      .vid-modes {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 10px;
        margin-top: 8px;
      }
      .vmode {
        display: grid;
        gap: 3px;
        text-align: left;
        border: 1px solid rgba(255, 255, 255, 0.1);
        background: rgba(255, 255, 255, 0.03);
        border-radius: 12px;
        padding: 12px;
        cursor: pointer;
        color: var(--ink, #f4efe8);
      }
      .vmode:hover { border-color: rgba(212, 162, 76, 0.5); }
      .vmode.on { border-color: var(--gold); background: rgba(212, 162, 76, 0.12); }
      .vmode .vm-ic { font-size: 20px; }
      .vmode .vm-tt { font-weight: 900; font-size: 13px; }
      .vmode .vm-sub { font-size: 11px; color: var(--mute); }
      .vid-input { margin-top: 10px; display: grid; gap: 6px; }
      .drive-picker-main-btn {
        width: 100%;
        min-height: 48px;
        border: 1px solid var(--gold);
        border-radius: 10px;
        background: var(--gold);
        color: #11131d;
        padding: 12px 18px;
        font: inherit;
        font-size: 13px;
        font-weight: 950;
        letter-spacing: .01em;
        cursor: pointer;
        box-shadow: 0 10px 26px rgba(212,162,76,.24);
        transition: transform .15s ease, box-shadow .15s ease, opacity .15s ease;
      }
      .drive-picker-main-btn:hover:not(:disabled) { transform: translateY(-1px); box-shadow: 0 13px 30px rgba(212,162,76,.34); }
      .drive-picker-main-btn:disabled { opacity: .55; cursor: wait; }
      .vid-file { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; cursor: pointer; }
      .vid-file input[type="file"] { display: none; }
      .vf-btn {
        border: 1px solid var(--gold);
        color: var(--gold);
        border-radius: 8px;
        padding: 8px 12px;
        font-weight: 900;
        font-size: 12px;
        white-space: nowrap;
      }
      .vf-name { font-size: 12px; color: var(--mute); }
      .vid-yt {
        width: 100%;
        background: rgba(0, 0, 0, 0.25);
        border: 1px solid rgba(255, 255, 255, 0.14);
        border-radius: 8px;
        padding: 9px 11px;
        color: var(--ink, #f4efe8);
        font: inherit;
        font-size: 13px;
      }
      .vid-ok { font-size: 12px; color: #46c17f; font-weight: 800; margin: 0; }
      .vid-warn { font-size: 12px; color: #e0a13a; font-weight: 800; margin: 0; }
      .vid-note { font-size: 11px; color: var(--mute); margin: 0; }
      .vid-reselect { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; margin: 10px 12px; padding: 11px 14px; background: rgba(212,162,76,.12); border: 1px solid rgba(212,162,76,.5); border-radius: 12px; color: #6B1A2C; font-size: 13px; font-weight: 700; }
      .vid-reselect b { color: #2b2b2b; }
      .vid-reselect-btn { background: #6B1A2C; color: #fff; border-radius: 9px; padding: 8px 14px; font-size: 12.5px; font-weight: 900; cursor: pointer; }
      .vid-reselect-btn input[type="file"] { display: none; }
      .videoReloadBtn { border-color: var(--gold) !important; color: var(--gold) !important; font-weight: 950 !important; white-space: nowrap; }
      .vid-badge {
        margin-left: 10px;
        align-self: center;
        border-radius: 999px;
        padding: 5px 11px;
        font-size: 11px;
        font-weight: 900;
        white-space: nowrap;
        border: 1px solid transparent;
      }
      .vid-badge.is-local { background: rgba(70, 193, 127, 0.16); color: #46c17f; border-color: rgba(70, 193, 127, 0.4); }
      .vid-badge.is-yt { background: rgba(224, 63, 63, 0.16); color: #f07171; border-color: rgba(224, 63, 63, 0.4); }
      .vid-badge.is-later { background: rgba(212, 162, 76, 0.14); color: var(--gold); border-color: rgba(212, 162, 76, 0.4); }

      .sub-h {
        font-size: 12px;
        text-transform: uppercase;
        letter-spacing: 0.06em;
        color: var(--gold);
        margin: 0 0 8px;
      }

      .cnt,
      .hist-empty {
        font-size: 11px;
        color: var(--mute);
      }

      .starters {
        display: flex;
        gap: 8px;
        flex-wrap: wrap;
      }

      .scard {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 8px 10px;
        background: var(--card);
        border: 1px solid var(--border);
        border-radius: 10px;
        color: var(--txt);
      }

      .scard.on {
        background: #1f7a44;
        border-color: #25a05a;
      }

      .scard .n {
        font-weight: 700;
        font-size: 16px;
        width: 20px;
        text-align: center;
      }

      .scard small,
      .pl .pos,
      .fc .pos {
        color: var(--gold);
      }

      .setup-foot {
        display: flex;
        justify-content: flex-end;
        padding: 14px 20px;
        border-top: 1px solid var(--border);
        background: #0e1730;
      }

      .btn,
      .ghost,
      .backBtn,
      .chip,
      .segb,
      .res,
      .qbtn,
      .bchip,
      .mini,
      .bt,
      .pl,
      .fc {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 2px;
        padding: 7px 9px;
        background: var(--card);
        border: 1px solid var(--border);
        border-radius: 9px;
        min-width: 0;
        max-width: none;
      }

      .btn {
        padding: 10px 16px;
        border-radius: 10px;
        background: var(--panel2);
        color: var(--txt);
      }

      .btn.primary {
        background: var(--bordeaux);
        border-color: var(--bordeaux2);
        font-weight: 700;
      }

      .btn.primary:disabled {
        opacity: 0.45;
        cursor: not-allowed;
      }

      .setup .btn.primary {
        min-width: 190px;
        max-width: none;
        min-height: 44px;
        font-size: 14px;
      }

      .h {
        flex: 0 0 82px;
        min-height: 82px;
        display: grid;
        grid-template-columns: 190px minmax(0, 1fr) auto;
        align-items: center;
        gap: 10px;
        padding: 8px 14px;
        border-bottom: 1px solid var(--border);
        background: #0c1020;
      }

      .h-l,
      .h-c,
      .h-r,
      .team,
      .clockbox,
      .clk-ctrl,
      .quick,
      .playersHead {
        display: flex;
        align-items: center;
      }

      .h-l {
        gap: 9px;
        min-width: 0;
      }

      .h-ic {
        width: 28px;
        height: 28px;
        border-radius: 8px;
        background: var(--panel2);
        display: grid;
        place-items: center;
        color: var(--gold);
        flex: 0 0 auto;
      }

      .h-tt {
        font-size: 13px;
        font-weight: 800;
        white-space: nowrap;
      }

      .h-sub {
        font-size: 9px;
        color: var(--mute);
        white-space: nowrap;
      }

      .h-c {
        display: grid;
        grid-template-columns: minmax(110px, 1fr) 76px 132px 96px minmax(110px, 1fr);
        align-items: center;
        justify-content: center;
        gap: 8px;
        min-width: 0;
      }

      .team {
        display: flex;
        align-items: center;
        gap: 6px;
        font-weight: 800;
        font-size: 10.5px;
        min-width: 0;
        overflow: hidden;
      }

      .logo {
        width: 20px;
        height: 20px;
        border-radius: 50%;
        background: var(--panel2);
        display: grid;
        place-items: center;
        font-size: 11px;
        color: var(--gold);
        flex: 0 0 auto;
      }

      .score {
        font-weight: 900;
        font-size: 25px;
        line-height: 1;
        min-width: 58px;
        text-align: center;
        border-radius: 10px;
        padding: 7px 0;
      }

      .score.us {
        background: var(--bordeaux);
        color: #fff;
      }

      .score.them {
        background: #141a2b;
        border: 1px solid var(--border);
        display: flex;
        align-items: center;
        gap: 5px;
        justify-content: center;
      }

      .clockbox {
        width: 132px;
        min-width: 132px;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 3px;
        padding: 7px 10px;
        border-radius: 13px;
        background: rgba(23, 27, 41, 0.72);
        border: 1px solid rgba(42, 49, 66, 0.75);
      }

      .clk {
        font-size: 25px;
        line-height: 1;
        font-weight: 900;
      }

      .qtag {
        font-size: 18px;
        color: var(--gold);
        line-height: 1;
      }

      .clk-ctrl {
        display: flex;
        gap: 3px;
        align-items: center;
        justify-content: center;
      }

      .mini {
        width: 34px;
        height: 30px;
        border-radius: 8px;
        border: 1px solid var(--border);
        background: #222a3a;
        color: var(--txt);
        font-size: 14px;
        line-height: 1;
        padding: 0;
      }

      .mini.play {
        background: var(--bordeaux);
        border-color: var(--bordeaux2);
      }

      .h-r {
        display: flex;
        justify-content: flex-end;
        flex-wrap: wrap;
        gap: 6px;
        min-width: 0;
        overflow: visible;
      }

      .ghost {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 7px;
        background: var(--panel2);
        border: 1px solid var(--border);
        color: var(--txt);
        border-radius: 11px;
        padding: 11px 14px;
        font-size: 13px;
        font-weight: 800;
        line-height: 1;
        white-space: nowrap;
      }

      .ghost.on {
        border-color: var(--gold);
        color: var(--gold);
      }


      .liveControlPane { padding: 10px; }
      .videoMatchControl { margin: 10px 0 8px; padding: 12px; border: 1px solid rgba(255,255,255,.13); border-radius: 14px; background: rgba(10,10,12,.72); }
      .videoMatchControl.withoutVideo { margin: 0; min-height: calc(100% - 2px); display:flex; flex-direction:column; justify-content:center; }
      .vmcPanelTitle { text-align:center; font-size:12px; font-weight:950; letter-spacing:.12em; opacity:.72; margin-bottom:12px; }
      .vmcTop { display:grid; grid-template-columns:1fr 150px 1fr; gap:10px; align-items:stretch; }
      .vmcTeam { display:flex; flex-direction:column; align-items:center; justify-content:center; gap:3px; min-width:0; }
      .vmcTeam b { max-width:100%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:12px; }
      .vmcTeam strong { font-size:34px; line-height:1; }
      .vmcTeam small { opacity:.72; font-size:11px; }
      .vmcClock { display:flex; flex-direction:column; align-items:center; justify-content:center; gap:4px; padding:8px; border-radius:12px; background:rgba(255,255,255,.06); }
      .vmcClock span { font-size:12px; font-weight:900; letter-spacing:.06em; }
      .vmcClock b { font-size:28px; font-variant-numeric:tabular-nums; line-height:1; }
      .vmcStart { width:100%; border:0; border-radius:9px; padding:8px 10px; font-weight:900; cursor:pointer; }
      .vmcScoreAdjust { display:grid; grid-template-columns:repeat(4,1fr); gap:6px; margin-top:8px; }
      .vmcScoreAdjust button { border:1px solid rgba(255,255,255,.14); border-radius:8px; padding:7px 5px; background:rgba(255,255,255,.05); color:inherit; font-weight:800; cursor:pointer; }
      .vmcInterruptRow { position:relative; margin-top:8px; }
      .vmcFtInterrupt { width:100%; border:1px solid rgba(255,255,255,.16); border-radius:9px; padding:9px 10px; background:rgba(255,255,255,.06); color:inherit; font-weight:950; cursor:pointer; }
      .vmcFtInterrupt.on { border-color:var(--gold); color:var(--gold); }
      .vmcFtChoice { display:grid; grid-template-columns:1fr 1fr; gap:6px; margin-top:6px; }
      .vmcFtChoice button { border:1px solid rgba(255,255,255,.14); border-radius:8px; padding:8px 6px; background:rgba(255,255,255,.05); color:inherit; font-size:11px; font-weight:900; cursor:pointer; }
      .vmcFtChoice .ghosty { grid-column:1 / -1; opacity:.75; }
      .vmcNextQuarter { width:100%; margin-top:9px; border:0; border-radius:11px; padding:11px 14px; font-size:15px; font-weight:950; cursor:pointer; display:flex; justify-content:center; align-items:center; gap:12px; }
      .vmcNextQuarter span { font-size:28px; line-height:.7; }
      .qstrip {
        flex: 0 0 38px;
        min-height: 38px;
        display: flex;
        gap: 10px;
        justify-content: center;
        align-items: center;
        padding: 4px 10px;
        background: #0b0f1d;
        border-bottom: 1px solid var(--border);
        overflow: hidden;
      }

      .qbox {
        font-size: 13px;
        color: var(--mute);
        background: var(--card);
        border: 1px solid var(--border);
        border-radius: 12px;
        padding: 6px 16px;
        line-height: 1.1;
        font-weight: 800;
      }

      .qbox b {
        color: var(--txt);
        font-size: 14px;
      }

      .foulbox {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        padding: 6px 12px;
        border-radius: 999px;
        border: 1px solid var(--border);
        background: rgba(23, 27, 41, .75);
        color: var(--mute);
        font-size: 12px;
        font-weight: 900;
        white-space: nowrap;
      }
      .foulbox b { color: var(--gold); font-size: 14px; }

      .qbox.cur {
        border-color: var(--gold);
      }

      /* ===================== V6 · Studio layout ===================== */
      .mtabs { display: none; }

      /* ===================== V7 · Workspace à onglets ===================== */
      .wtabs { display: none !important; }
      .wtab { flex: 0 0 auto; border: 1px solid var(--border); background: transparent; color: var(--mute); border-radius: 9px; padding: 7px 12px; font-size: 12.5px; font-weight: 800; cursor: pointer; white-space: nowrap; }
      .wtab.on { background: var(--bordeaux); color: #fff; border-color: var(--bordeaux); }

      /* ===================== V10.8 · Layout live (vidéo / codage / chart+joueurs / strip) ===================== */
      .live3 { flex: 1; min-height: 0; display: grid; grid-template-columns: 46% minmax(0, 1fr) 300px; gap: 8px; padding: 8px 10px 4px; overflow: hidden; }
      .lc { background: var(--panel); border: 1px solid var(--border); border-radius: 12px; display: flex; flex-direction: column; min-height: 0; overflow: hidden; }
      /* Vidéo = élément principal, occupe toute la colonne gauche */
      .lc-video { padding: 0; }
      .lc-video .videoSlot { flex: 1; min-height: 0; }
      /* Colonne droite : shot chart en haut + joueurs/banc en bas, scrollable */
      .lc-right { overflow-y: auto; }
      .lc-right .scZone { flex: 0 0 auto; }
      /* Bandeau bas : timeline / historique / matrice / montage */
      .live-strip { flex: 0 0 auto; height: 210px; margin: 0 10px 8px; background: var(--panel); border: 1px solid var(--border); border-radius: 12px; display: flex; flex-direction: column; min-height: 0; overflow: hidden; }
      .live-strip .an-tabs { flex: 0 0 auto; }
      .live-strip .an-body { flex: 1; min-height: 0; overflow-y: auto; }

      /* -- Gauche : codage compact/dense -- */
      .lc-head { flex: 0 0 auto; padding: 7px 8px; border-bottom: 1px solid var(--border); }
      .crumb-mini { display: flex; flex-wrap: wrap; gap: 3px; }
      .cm { font-size: 9px; font-weight: 800; text-transform: uppercase; letter-spacing: .02em; color: var(--mute); opacity: .5; white-space: nowrap; }
      .cm::after { content: '›'; margin-left: 3px; opacity: .5; }
      .cm:last-child::after { content: ''; }
      .cm.done { color: var(--gold); opacity: .9; } .cm.cur { color: #fff; opacity: 1; }
      .lc-body { flex: 1; min-height: 0; overflow-y: auto; padding: 8px; display: flex; flex-direction: column; gap: 6px; }

      .actionEvaluation { flex:0 0 auto; display:flex; align-items:center; justify-content:space-between; gap:12px; padding:10px 12px; border-top:1px solid var(--border); background:rgba(8,13,28,.72); }
      .actionEvaluationLabel { min-width:0; display:flex; flex-direction:column; gap:2px; color:#f5f7fb; }
      .actionEvaluationLabel strong { font-size:13px; font-weight:900; }
      .actionEvaluationLabel span { font-size:11px; color:var(--mut); white-space:nowrap; }
      .actionEvaluationButtons { display:flex; gap:10px; flex:0 0 auto; }
      .actionEvaluationBtn { width:72px; height:54px; border-radius:12px; border:1px solid #3b465f; background:#171e31; color:#fff; font-size:34px; line-height:1; font-weight:950; cursor:pointer; transition:.15s ease; }
      .actionEvaluationBtn:hover:not(:disabled) { transform:translateY(-1px); border-color:#d9a93a; }
      .actionEvaluationBtn.positive { border-color:rgba(34,197,94,.48); }
      .actionEvaluationBtn.negative { border-color:rgba(239,68,68,.48); }
      .actionEvaluationBtn.positive.selected { background:#159447; border-color:#35d36f; box-shadow:0 0 0 2px rgba(53,211,111,.15); }
      .actionEvaluationBtn.negative.selected { background:#c93642; border-color:#ef5964; box-shadow:0 0 0 2px rgba(239,89,100,.15); }
      .actionEvaluationBtn:disabled { cursor:default; opacity:.32; }
      .actionEvaluationBtn.selected:disabled { opacity:1; }

      .lc-foot { flex: 0 0 auto; display: grid; grid-template-columns: 1fr 1fr; gap: 5px; padding: 6px 8px; border-top: 1px solid var(--border); }
      .backBtn.sm { align-self: flex-start; font-size: 11px; padding: 4px 8px; }
      .qbtn.sm { padding: 6px 4px; font-size: 11px; min-height: 0; }

      /* Codage DENSE : boutons petits, façon scouting pro */
      .codeDense .grid { gap: 5px; }
      .codeDense .grid.c2, .codeDense .grid.c3 { grid-template-columns: repeat(2, 1fr); }
      .codeDense .bt { min-height: 0 !important; height: auto !important; flex-direction: row; justify-content: flex-start; gap: 10px; padding: 12px 14px !important; border-radius: 11px; }
      .codeDense .bt .ic { font-size: 20px !important; }
      .codeDense .bt .lbl { font-size: 14px !important; font-weight: 900; text-align: left; }
      .codeDense .grid.big { grid-template-columns: 1fr 1fr; }
      .codeDense .grid.big .bt { min-height: 0 !important; height: auto !important; padding: 12px 10px !important; }
      .codeDense .chip { padding: 7px 9px; font-size: 12px; }
      .codeDense .seg { gap: 4px; }
      .codeDense .segb { padding: 7px 6px; font-size: 12px; }
      .codeDense .res { padding: 9px 10px; font-size: 13px; }
      .codeDense .pl { min-height: 0 !important; height: auto !important; flex-direction: row; justify-content: flex-start; gap: 6px; padding: 6px 8px !important; }
      .codeDense .pl { color: #fff !important; }
      .codeDense .pl .nm { font-size: 12px; color: #fff !important; }
      .codeDense .pl .num { color: #fff !important; }
      .codeDense .wztitle { font-size: 15px; }
      .codeDense .wzsub { font-size: 11px; }
      .codeDense .wzstep { font-size: 9px; }

      /* Joueurs compacts dans la colonne codage */
      .lc-players { flex: 1 1 auto; border-top: 1px solid var(--border); padding: 8px; display: grid; gap: 8px; min-height: 0; overflow-y: auto; }
      .lcp-row { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 7px; overflow: visible; }
      .lcp-row.bench { grid-template-columns: 28px repeat(2, minmax(0, 1fr)); align-items: stretch; }
      .pchip.xs { min-width: 0; display: grid; grid-template-columns: auto 1fr; grid-template-rows: auto auto auto; column-gap: 7px; row-gap: 1px; align-items: center; padding: 8px 9px; border-radius: 12px; border: 1px solid var(--border); background: var(--card); color: var(--ink); cursor: pointer; font-size: 11px; text-align: left; }
      .pchip.xs .num { grid-row: 1 / 4; font-weight: 950; font-size: 15px; color: var(--gold); }
      .pchip.xs .nm { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 900; }
      .pchip.xs .pstat { color: var(--txt); font-size: 10px; font-weight: 800; }
      .pchip.xs .pstat b { color: #fff; font-size: 12px; }
      .pchip.xs .pstat em { color: var(--gold); font-style: normal; }
      .fdots { display: inline-flex; gap: 3px; align-items: center; }
      .fdots i { width: 5px; height: 5px; border-radius: 50%; border: 1px solid rgba(255,255,255,.24); background: transparent; }
      .fdots i.on { background: var(--red); border-color: var(--red); }
      .pchip.xs.active { border-color: var(--gold); background: rgba(212,162,76,.16); }
      .pchip.xs.swap { outline: 1px dashed var(--gold); }
      .pchip.xs.bench { opacity: .86; }
      .pchip.xs.bench.sel { opacity: 1; border-color: var(--gold); background: rgba(212,162,76,.16); }
      .pbtoggle.xs { width: 28px; min-height: 48px; border-radius: 12px; border: 1px solid var(--border); background: var(--card); color: var(--mute); cursor: pointer; }
      .pbtoggle.xs.on { border-color: var(--gold); color: var(--gold); }

      /* -- Centre : vidéo prioritaire + contrôles + shot chart zones -- */
      .lc-center { padding: 8px; gap: 8px; }
      .videoSlot.big { flex: 1 1 auto; min-height: 200px; }
      .vbar { flex: 0 0 auto; display: flex; align-items: center; gap: 8px; justify-content: center; padding: 4px 0; flex-wrap: wrap; }
      .vbar .vnav { border: 1px solid var(--border); background: var(--card); color: var(--ink); border-radius: 8px; padding: 7px 12px; font-weight: 800; font-size: 12px; cursor: pointer; }
      .vbar .vstep { display: flex; align-items: center; gap: 4px; }
      .vbar .vstep > span { font-size: 10px; color: var(--mute); font-weight: 800; text-transform: uppercase; }
      .vbar .vstep button { border: 1px solid var(--border); background: var(--card); color: var(--ink); border-radius: 6px; padding: 4px 8px; font-size: 11px; font-weight: 800; cursor: pointer; }
      .vbar .vstep button.on { background: var(--gold); color: #201b19; border-color: var(--gold); }
      .vbar .vstep input { width: 46px; border-radius: 6px; border: 1px solid var(--border); background: var(--card); color: var(--ink); padding: 3px 5px; font: inherit; font-size: 11px; }

      .scZone { flex: 0 0 auto; }
      .scZone-live .courtSlotHead { font-size: 11px; color: var(--gold); text-transform: uppercase; margin-bottom: 3px; }

      /* Popup zone (clic sur une zone du shot chart) */
      .zpop { position: fixed; inset: 0; background: rgba(0,0,0,.5); display: grid; place-items: center; z-index: 60; padding: 20px; }
      .zpop-card { width: min(460px, 92vw); max-height: 80vh; background: var(--panel); border: 1px solid var(--border); border-radius: 14px; padding: 12px; display: flex; flex-direction: column; gap: 8px; }
      .zpop-head { display: flex; align-items: center; justify-content: space-between; font-size: 13px; }
      .zpop-head button { border: 0; background: transparent; color: var(--mute); font-size: 18px; cursor: pointer; }
      .zpop-filters { display: flex; gap: 4px; flex-wrap: wrap; }
      .zpop-filters button { border: 1px solid var(--border); background: var(--card); color: var(--mute); border-radius: 999px; padding: 4px 12px; font-size: 12px; font-weight: 800; cursor: pointer; }
      .zpop-filters button.on { background: var(--bordeaux); color: #fff; border-color: var(--bordeaux); }
      .zpop-list { overflow: auto; display: flex; flex-direction: column; gap: 4px; }

      /* -- Droite : analyse (sous-onglets) -- */
      .lc-analysis { padding: 0; }
      .an-tabs { flex: 0 0 auto; display: flex; gap: 4px; padding: 6px; border-bottom: 1px solid var(--border); }
      .an-tab { flex: 1; border: 1px solid var(--border); background: transparent; color: var(--mute); border-radius: 8px; padding: 6px 4px; font-size: 12px; font-weight: 800; cursor: pointer; }
      .an-tab.on { background: var(--bordeaux); color: #fff; border-color: var(--bordeaux); }
      .an-body { flex: 1; min-height: 0; overflow: hidden; display: flex; flex-direction: column; }
      .an-body .hist { padding: 6px; overflow-y: auto; }

      /* V8 · Timeline Sportscode */
      .tl-wrap { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; padding: 8px; gap: 6px; }
      .tl-legend { flex: 0 0 auto; display: flex; flex-wrap: wrap; gap: 10px; font-size: 10px; color: var(--mute); }
      .tl-legend span { display: inline-flex; align-items: center; gap: 4px; }
      .tl-legend i { width: 9px; height: 9px; border-radius: 2px; display: inline-block; }
      .tl-grid { flex: 1; min-height: 0; overflow: auto; display: flex; flex-direction: column; gap: 3px; }
      .tl-row { display: grid; grid-template-columns: 84px 1fr; align-items: center; gap: 6px; min-height: 24px; }
      .tl-label { font-size: 11px; font-weight: 800; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .tl-track { position: relative; height: 22px; background: var(--card); border: 1px solid var(--border); border-radius: 6px; overflow: hidden; }
      .tl-qsep { position: absolute; top: 0; bottom: 0; width: 1px; background: rgba(255,255,255,.18); }
      .tl-evt { position: absolute; top: 3px; width: 10px; height: 16px; transform: translateX(-50%); border: 1px solid rgba(0,0,0,.4); border-radius: 3px; cursor: pointer; padding: 0; }
      .tl-evt:hover { outline: 2px solid var(--gold); z-index: 2; }
      .tl-axis { flex: 0 0 auto; display: flex; padding-left: 90px; }
      .tl-axis span { font-size: 10px; color: var(--mute); text-align: center; border-left: 1px solid var(--border); }


        .historyCorrectionBackdrop{position:fixed;inset:0;z-index:12050;background:rgba(20,12,15,.58);display:grid;place-items:center;padding:18px}
        .historyCorrectionModal{width:min(620px,96vw);max-height:88vh;overflow:auto;background:#fff;border-radius:18px;box-shadow:0 24px 80px rgba(0,0,0,.3);color:#24171b}
        .historyCorrectionHead{display:flex;align-items:flex-start;gap:12px;padding:18px 20px;border-bottom:1px solid #eee}.historyCorrectionHead>div{flex:1;display:flex;flex-direction:column;gap:3px}.historyCorrectionHead strong{font-size:20px}.historyCorrectionHead span{font-size:13px;color:#786a6f}.historyCorrectionHead>button{border:0;background:transparent;font-size:26px;cursor:pointer}
        .historyCorrectionInfo{margin:16px 20px 0;padding:11px 13px;border-radius:11px;background:#f7f3f4;display:flex;justify-content:space-between;gap:10px;font-size:12px}.historyCorrectionHint{margin:12px 20px;color:#66585d;font-size:13px;line-height:1.45}
        .historyCorrectionSteps{display:grid;gap:8px;padding:4px 20px 18px}.historyCorrectionSteps>button{display:grid;grid-template-columns:34px 1fr auto;align-items:center;gap:10px;text-align:left;border:1px solid #e5dadd;background:#fff;border-radius:12px;padding:11px;cursor:pointer}.historyCorrectionSteps>button:hover{border-color:#6B1A2C;background:#fff9fa}
        .historyCorrectionStepNo{width:30px;height:30px;border-radius:50%;display:grid;place-items:center;background:#6B1A2C;color:#fff;font-weight:800}.historyCorrectionSteps b,.historyCorrectionSteps small{display:block}.historyCorrectionSteps small{margin-top:2px;color:#817278}.historyCorrectionSteps em{font-style:normal;font-size:11px;font-weight:800;color:#6B1A2C}
        .historyCorrectionFoot{padding:12px 20px 18px;border-top:1px solid #eee;display:flex;justify-content:flex-end}.historyCorrectionFoot button{border:1px solid #ddd;background:#fff;border-radius:9px;padding:8px 12px;font-weight:700}
        @media(max-width:620px){.historyCorrectionInfo{flex-direction:column}.historyCorrectionSteps>button{grid-template-columns:32px 1fr}.historyCorrectionSteps em{grid-column:2}}


      /* V8 · Popup événement (revoir + modifier) */
      .zpop-card.evt { width: min(560px, 94vw); gap: 10px; }
      .evt-video { background: #05070e; border-radius: 10px; overflow: hidden; aspect-ratio: 16/9; display: grid; place-items: center; }
      .evt-vplayer { width: 100%; height: 100%; object-fit: contain; background: #000; }
      .evt-noclip { color: var(--mute); font-size: 13px; }
      .evt-info { display: flex; justify-content: space-between; gap: 8px; font-size: 13px; font-weight: 700; }
      .evt-tools { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
      .evt-tools button, .evt-tools select { border: 1px solid var(--border); background: var(--card); color: var(--txt); border-radius: 8px; padding: 6px 10px; font-size: 12px; font-weight: 800; cursor: pointer; }
      .evt-tools button.on { background: var(--gold); color: #201b19; border-color: var(--gold); }
      .evt-tools button.danger { color: var(--red); border-color: #e6b9b9; }
      .evt-note { font-size: 10.5px; color: var(--mute); }

      /* V8 · Popup clip complète (rognage / note / dessin / préc-suiv) */
      .zpop-card.clip { width: min(680px, 96vw); gap: 9px; }
      .clip-nav { display: flex; align-items: center; gap: 6px; }
      .clip-nav button { border: 1px solid var(--border); background: var(--card); color: var(--txt); border-radius: 8px; padding: 4px 9px; font-size: 12px; font-weight: 800; cursor: pointer; }
      .clip-nav button:last-child { border: 0; background: transparent; color: var(--mute); font-size: 18px; padding: 0 4px; }
      .clip-nav button:disabled { opacity: .4; cursor: not-allowed; }
      .clip-stage { position: relative; background: #05070e; border-radius: 10px; overflow: hidden; aspect-ratio: 16/9; display: grid; place-items: center; }
      .clip-draw { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
      .clip-draw.active { pointer-events: auto; cursor: crosshair; }
      .clip-draws { display: flex; flex-wrap: wrap; gap: 6px; }
      .clip-draws button { border: 1px solid var(--border); background: var(--card); color: var(--txt); border-radius: 8px; padding: 6px 10px; font-size: 12px; font-weight: 800; cursor: pointer; }
      .clip-draws button.on { background: var(--gold); color: #201b19; border-color: var(--gold); }
      .clip-draws button.danger { color: var(--red); border-color: #e6b9b9; }
      .clip-draws button:disabled { opacity: .4; cursor: not-allowed; }
      .clip-trim { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
      .clip-trim-lbl { font-size: 10px; font-weight: 800; text-transform: uppercase; letter-spacing: .04em; color: var(--mute); }
      .clip-trim button { border: 1px solid var(--border); background: var(--card); color: var(--txt); border-radius: 8px; padding: 5px 9px; font-size: 12px; font-weight: 800; cursor: pointer; }
      .clip-trim-val { font-size: 11px; color: var(--gold); font-weight: 800; font-variant-numeric: tabular-nums; }
      .clip-note { border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; font: inherit; font-size: 13px; min-height: 46px; resize: vertical; background: var(--card); color: var(--txt); }

      /* Popup matrice */
      .mx-pop { position: fixed; inset: 0; background: rgba(0,0,0,.5); display: grid; place-items: center; z-index: 60; padding: 20px; }
      .mx-pop-card { width: min(460px, 92vw); max-height: 80vh; background: var(--panel); border: 1px solid var(--border); border-radius: 14px; padding: 12px; display: flex; flex-direction: column; }
      .mx-pop-list { overflow: auto; }
      .mx-ppa { font-weight: 900; }
      .mx-ppa.good { color: var(--green); } .mx-ppa.bad { color: var(--red); }

      .studio2 { flex: 1; min-height: 0; display: grid; grid-template-columns: 46% 54%; gap: 8px; padding: 8px 10px; overflow: hidden; }
      .colWork { background: var(--panel); border: 1px solid var(--border); border-radius: 12px; display: flex; flex-direction: column; min-height: 0; overflow: hidden; }

      /* Contrôles de saut vidéo + navigation */
      .vctrls { position: absolute; left: 0; right: 0; bottom: 0; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 6px 10px; background: linear-gradient(transparent, rgba(0,0,0,0.72)); }
      .vstep { display: flex; align-items: center; gap: 4px; }
      .vstep > span { font-size: 10px; color: #cdd6e6; font-weight: 800; text-transform: uppercase; }
      .vstep button { border: 1px solid rgba(255,255,255,.22); background: rgba(255,255,255,.08); color: #eaf0ff; border-radius: 6px; padding: 3px 7px; font-size: 11px; font-weight: 800; cursor: pointer; }
      .vstep button.on { background: var(--gold); color: #201b19; border-color: var(--gold); }
      .vstep input { width: 48px; border-radius: 6px; border: 1px solid rgba(255,255,255,.22); background: #12151f; color: #fff; padding: 2px 5px; font: inherit; font-size: 11px; }
      .vnudge { display: flex; gap: 4px; margin-left: auto; }
      .vnudge button { border: 1px solid rgba(255,255,255,.22); background: rgba(255,255,255,.08); color: #eaf0ff; border-radius: 6px; padding: 3px 9px; font-size: 11px; font-weight: 800; cursor: pointer; }

      /* Historique enrichi (chrono + temps vidéo + temps fort + joueur + action) */
      .hrow2 { display: grid; grid-template-columns: 40px 58px 20px minmax(0,1fr) 24px 24px 24px 24px; align-items: center; gap: 6px; padding: 6px 8px; background: var(--card); border: 1px solid var(--border); border-radius: 9px; margin-bottom: 5px; }
      .hvtime { font-size: 10px; color: var(--gold); font-weight: 800; white-space: nowrap; }
      .htf { font-size: 15px; text-align: center; }
      .htf-l { font-weight: 800; }
      .hadd { width: 24px; height: 24px; border-radius: 6px; border: 1px solid var(--gold); background: transparent; color: var(--gold); cursor: pointer; font-size: 13px; font-weight: 900; }
      .hplay.has { color: var(--gold); border-color: var(--gold); }

      /* Matrice */
      .mx-wrap { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; padding: 8px; gap: 8px; }
      .mx-filters { display: flex; flex-wrap: wrap; gap: 6px; }
      .mx-filters select { border: 1px solid var(--border); border-radius: 8px; padding: 6px 8px; font: inherit; font-size: 12px; background: var(--card); color: var(--ink); }
      .mx-scroll { flex: 1; min-height: 0; overflow: auto; border: 1px solid var(--border); border-radius: 10px; }
      .mx-table { width: 100%; border-collapse: collapse; font-size: 12px; }
      .mx-table th, .mx-table td { border-bottom: 1px solid var(--border); padding: 7px 8px; text-align: center; }
      .mx-table thead th { position: sticky; top: 0; background: #0c1020; color: var(--mute); font-size: 10.5px; text-transform: uppercase; letter-spacing: .03em; z-index: 1; }
      .mx-corner, .mx-row { text-align: left !important; white-space: nowrap; }
      .mx-row { font-weight: 800; }
      .mx-cell { cursor: default; color: var(--mute); }
      .mx-cell.has { cursor: pointer; color: var(--ink); font-weight: 800; }
      .mx-cell.has:hover { background: rgba(212,162,76,.14); }
      .mx-cell.on { background: var(--gold); color: #201b19; }
      .mx-tot { font-weight: 800; }
      .mx-pts { font-weight: 900; color: var(--gold); }
      .mx-empty { color: var(--mute); padding: 20px; }
      .mx-detail { flex: 0 0 auto; max-height: 210px; overflow: auto; border: 1px solid var(--border); border-radius: 10px; padding: 8px; background: var(--card); }
      .mx-detail-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; font-size: 12.5px; }
      .mx-detail-head button { border: 0; background: transparent; color: var(--mute); font-size: 16px; cursor: pointer; }
      .mx-arow { display: grid; grid-template-columns: 84px minmax(0,1fr) 24px 24px; align-items: center; gap: 6px; padding: 5px 4px; border-top: 1px dashed var(--border); }

      /* Montage (in-live) */
      .mo-wrap { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; padding: 8px; gap: 8px; }
      .mo-picker { display: flex; align-items: center; gap: 6px; }
      .mo-picker select { flex: 1; min-width: 0; border: 1px solid var(--border); border-radius: 8px; padding: 7px 9px; font: inherit; font-size: 13px; background: var(--card); color: var(--txt); }
      .mo-new { border: 1px solid var(--border); background: var(--card); color: var(--txt); border-radius: 8px; padding: 7px 10px; font-size: 12px; font-weight: 800; cursor: pointer; white-space: nowrap; }
      .mo-meta { display: grid; gap: 6px; }
      .mo-title { border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; font: inherit; font-size: 14px; font-weight: 700; background: var(--card); color: var(--ink); }
      .mo-note { border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; font: inherit; font-size: 13px; min-height: 46px; resize: vertical; background: var(--card); color: var(--ink); }
      .mo-status { display: flex; align-items: center; gap: 6px; }
      .mo-badge { font-size: 11.5px; font-weight: 800; border-radius: 999px; padding: 4px 10px; background: rgba(212,162,76,.14); color: var(--gold); }
      .mo-badge.pending { background: rgba(255,255,255,.06); color: var(--mute); }
      .mo-save { margin-left: auto; border: 1px solid var(--gold); background: var(--gold); color: #201b19; border-radius: 8px; padding: 7px 12px; font-weight: 800; font-size: 12.5px; cursor: pointer; }
      .mo-save:disabled { opacity: .5; cursor: not-allowed; }
      .mo-list { flex: 1; min-height: 0; overflow: auto; display: flex; flex-direction: column; gap: 6px; }
      .mo-item { display: grid; grid-template-columns: 24px minmax(0,1fr) auto; align-items: center; gap: 8px; border: 1px solid var(--border); border-radius: 9px; padding: 7px 9px; background: var(--card); }
      .mo-num { width: 22px; height: 22px; border-radius: 50%; background: var(--bordeaux); color: #fff; font-size: 11px; font-weight: 900; display: grid; place-items: center; }
      .mo-body { min-width: 0; display: grid; gap: 3px; }
      .mo-body b { font-size: 12.5px; }
      .mo-body small { font-size: 11px; color: var(--mute); }
      .mo-inote { border: 1px solid var(--border); border-radius: 6px; padding: 4px 7px; font: inherit; font-size: 11.5px; background: var(--panel); color: var(--ink); }
      .mo-ctrl { display: flex; gap: 4px; }
      .mo-ctrl button { border: 1px solid var(--border); background: var(--panel); border-radius: 6px; cursor: pointer; font-size: 11px; width: 24px; height: 24px; }
      .mo-ctrl button:disabled { opacity: .35; cursor: not-allowed; }
      .mo-ctrl .rm { color: var(--red); border-color: #e6b9b9; }

      /* Bloc 6 · Montage 3 colonnes (bibliothèque / storyboard / propriétés) */
      .mo3 { flex: 1; min-height: 0; display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 8px; padding: 8px; overflow: hidden; }
      .mo-col { min-height: 0; display: flex; flex-direction: column; border: 1px solid var(--border); border-radius: 10px; background: var(--panel); overflow: hidden; }
      .mo-col-h { flex: 0 0 auto; display: flex; align-items: center; gap: 6px; padding: 7px 9px; border-bottom: 1px solid var(--border); font-size: 11.5px; font-weight: 800; color: var(--mute); }
      .mo-col-b { flex: 1; min-height: 0; overflow-y: auto; padding: 7px; display: flex; flex-direction: column; gap: 6px; }
      .mo-lib { display: grid; grid-template-columns: minmax(0,1fr) 30px; align-items: center; gap: 6px; border: 1px solid var(--border); border-radius: 8px; padding: 6px 8px; background: var(--card); }
      .mo-lib-tx { min-width: 0; display: grid; gap: 2px; }
      .mo-lib-tx b { font-size: 12px; } .mo-lib-tx small { font-size: 10.5px; color: var(--mute); }
      .mo-lib-add { width: 28px; height: 28px; border-radius: 7px; border: 1px solid var(--gold); background: rgba(212,162,76,.14); color: var(--gold); font-size: 16px; font-weight: 900; cursor: pointer; }
      .mo-pick { flex: 1; min-width: 0; border: 1px solid var(--border); border-radius: 8px; padding: 6px 8px; font: inherit; font-size: 12px; background: var(--card); color: var(--txt); }
      .mo-item { cursor: pointer; }
      .mo-item.sel { border-color: var(--gold); box-shadow: 0 0 0 1px var(--gold) inset; }
      .mo-add { flex: 0 0 auto; display: flex; gap: 5px; padding: 7px; border-top: 1px solid var(--border); }
      .mo-add button { flex: 1; border: 1px solid var(--border); background: var(--card); color: var(--txt); border-radius: 7px; padding: 7px 4px; font-size: 11.5px; font-weight: 800; cursor: pointer; }
      .mo-props .mo-col-b { gap: 8px; }
      .mo-f { display: flex; flex-direction: column; gap: 4px; font-size: 10.5px; font-weight: 800; color: var(--mute); }
      .mo-f input, .mo-f textarea { border: 1px solid var(--border); border-radius: 7px; padding: 6px 8px; font: inherit; font-size: 12.5px; font-weight: 600; background: var(--card); color: var(--txt); }
      .mo-f textarea { min-height: 44px; resize: vertical; }
      .mo-f-h { font-size: 11px; font-weight: 800; color: var(--gold); text-transform: uppercase; letter-spacing: .04em; }
      .mo-frow { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
      .mo-sep { height: 1px; background: var(--border); margin: 2px 0; }
      .mo-foot { flex: 0 0 auto; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding: 7px; border-top: 1px solid var(--border); }
      .mo-export { border: 1px solid var(--border); background: var(--panel); color: var(--mute); border-radius: 8px; padding: 7px 10px; font-size: 11.5px; font-weight: 800; opacity: .55; cursor: not-allowed; }
      @media (max-width: 900px) { .mo3 { grid-template-columns: 1fr; overflow-y: auto; } .mo-col { min-height: 160px; } }

      /* Joueurs (onglet) */
      .pl-wrap { flex: 1; min-height: 0; overflow: auto; padding: 10px; display: flex; flex-direction: column; gap: 12px; }
      .pl-sec .miniTitle { display: flex; align-items: center; justify-content: space-between; }
      .pl-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }

      .studio {
        flex: 1;
        min-height: 0;
        display: grid;
        grid-template-columns: 22% 48% 30%;
        gap: 8px;
        padding: 8px 10px 6px;
        overflow: hidden;
      }

      .col {
        background: var(--panel);
        border: 1px solid var(--border);
        border-radius: 12px;
        display: flex;
        flex-direction: column;
        min-height: 0;
        overflow: hidden;
      }

      .colHead {
        flex: 0 0 auto;
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 8px 10px;
        border-bottom: 1px solid var(--border);
      }
      .colHead h3 {
        margin: 0;
        font-size: 11px;
        text-transform: uppercase;
        letter-spacing: 0.05em;
        color: var(--mute);
      }
      .colCount {
        font-size: 11px;
        font-weight: 800;
        color: var(--gold);
        background: rgba(212, 162, 76, 0.12);
        border-radius: 999px;
        padding: 1px 8px;
      }

      /* ---------- Historique compact ---------- */
      .hist {
        flex: 1;
        min-height: 0;
        overflow-y: auto;
        display: flex;
        flex-direction: column;
        gap: 4px;
        padding: 6px;
      }
      .hrow {
        display: grid;
        grid-template-columns: 34px 8px minmax(0, 1fr) 22px 22px 22px;
        align-items: center;
        gap: 6px;
        max-height: 52px;
        padding: 6px 7px;
        background: var(--card);
        border: 1px solid var(--border);
        border-radius: 8px;
      }
      .htime { font-size: 11px; color: var(--mute); font-variant-numeric: tabular-nums; }
      .hdot { width: 8px; height: 8px; border-radius: 50%; background: var(--mute); }
      .hdot.b-made, .hdot.b-ft { background: var(--green); }
      .hdot.b-miss, .hdot.b-to, .hdot.b-foul { background: var(--red); }
      .hdot.b-ast { background: var(--gold); }
      .hdot.b-stl, .hdot.b-def { background: #4a90d9; }
      .hdot.b-neutral { background: var(--mute); }
      .hbody { min-width: 0; display: flex; flex-direction: column; line-height: 1.15; }
      .hbody b { font-size: 12px; color: var(--ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .hbody em { font-size: 10.5px; font-style: normal; color: var(--mute); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .hplay, .hedit, .hdel {
        width: 22px; height: 22px; border-radius: 6px; border: 1px solid var(--border);
        background: transparent; color: var(--mute); cursor: pointer; font-size: 11px;
        display: grid; place-items: center;
      }
      .hplay { color: var(--gold); }
      .hplay:disabled { opacity: 0.35; cursor: not-allowed; }
      .hedit:hover, .hplay:hover:not(:disabled) { border-color: var(--gold); color: var(--gold); }
      .hdel:hover { border-color: var(--red); color: var(--red); }
      .hist-empty { color: var(--mute); font-size: 12px; padding: 10px; text-align: center; }

      /* ---------- Centre : vidéo + terrain ---------- */
      .colCenter { gap: 8px; padding: 8px; }
      .videoSlot {
        flex: 0 0 auto;
        height: 300px;
        max-height: 46vh;
        border-radius: 10px;
        overflow: hidden;
        background: #05070e;
        border: 1px solid var(--border);
        display: flex;
        flex-direction: column;
        position: relative;
      }
      .vplayer { width: 100%; height: 100%; object-fit: contain; background: #000; opacity:1!important; filter:none!important; mix-blend-mode:normal!important; }
      .vctrls { position: absolute; left: 0; right: 0; bottom: 0; display: flex; align-items: center; gap: 8px; padding: 6px 10px; background: linear-gradient(transparent, rgba(0,0,0,0.6)); }
      .vname { font-size: 11px; color: #dfe6f5; font-weight: 700; }
      .vyt { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; color: #dfe6f5; }
      .vyt-ic { font-size: 34px; }
      .vyt-tx { font-weight: 800; }
      .vyt-open { font-size: 12px; color: var(--gold); text-decoration: none; border: 1px solid var(--gold); border-radius: 8px; padding: 5px 12px; }
      .vempty { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 16px; text-align: center; }
      .vempty-tt { font-size: 16px; font-weight: 900; color: #eaf0ff; }
      .vempty-sub { font-size: 12px; color: var(--mute); max-width: 340px; }
      .vempty-btns { display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; margin-top: 4px; }
      .vbtn {
        border: 1px solid var(--gold); color: var(--gold); background: transparent;
        border-radius: 9px; padding: 8px 14px; font-weight: 800; font-size: 13px; cursor: pointer;
        display: inline-flex; align-items: center; gap: 6px;
      }
      .vbtn input[type="file"] { display: none; }
      .vbtn.ghosty { border-color: var(--border); color: var(--mute); }
      .vbtn:hover { filter: brightness(1.1); }

      .courtSlot {
        flex: 1;
        min-height: 0;
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
      .courtSlotHead { flex: 0 0 auto; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--mute); }
      .courtSlotHead span { color: var(--gold); }

      /* ---------- Droite : codification progressive ---------- */
      .colCoding { padding: 0; }
      .crumbBar {
        flex: 0 0 auto;
        display: flex;
        flex-wrap: wrap;
        gap: 4px;
        padding: 8px 10px;
        border-bottom: 1px solid var(--border);
      }
      .crumb {
        font-size: 10px;
        font-weight: 800;
        text-transform: uppercase;
        letter-spacing: 0.03em;
        color: var(--mute);
        opacity: 0.55;
        white-space: nowrap;
      }
      .crumb::after { content: '›'; margin-left: 4px; opacity: 0.5; }
      .crumb:last-child::after { content: ''; }
      .crumb.done { color: var(--gold); opacity: 0.9; }
      .crumb.cur { color: #fff; opacity: 1; }

      .codingBody {
        flex: 1;
        min-height: 0;
        overflow-y: auto;
        padding: 12px;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .codingFoot {
        flex: 0 0 auto;
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 6px;
        padding: 8px 10px;
        border-top: 1px solid var(--border);
      }

      /* ---------- Bas : joueurs en chips compactes ---------- */
      .playersBar {
        flex: 0 0 auto;
        display: grid;
        grid-template-columns: 1fr auto;
        gap: 8px;
        padding: 0 10px 8px;
      }
      .pbSection {
        background: var(--panel);
        border: 1px solid var(--border);
        border-radius: 10px;
        padding: 6px 8px;
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
        overflow: hidden;
      }
      .pbSection.bench { background: #0c1020; }
      .pbLabel { flex: 0 0 auto; font-size: 9.5px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--mute); writing-mode: vertical-rl; transform: rotate(180deg); }
      .pbChips { display: flex; gap: 6px; overflow-x: auto; padding: 2px; min-width: 0; }
      .pchip {
        flex: 0 0 auto;
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 5px 10px 5px 5px;
        border-radius: 999px;
        border: 1px solid var(--border);
        background: var(--card);
        color: var(--ink);
        cursor: pointer;
        white-space: nowrap;
      }
      .pchip .num { font-weight: 900; font-size: 12px; }
      .pchip .nm { font-size: 12px; }
      .pchip.active { border-color: var(--gold); background: rgba(212, 162, 76, 0.16); }
      .pchip.swap { outline: 1px dashed var(--gold); }
      .pchip.bench { opacity: 0.82; }
      .pchip.bench.sel { opacity: 1; border-color: var(--gold); background: rgba(212, 162, 76, 0.16); }
      .pbtoggle { flex: 0 0 auto; width: 30px; height: 30px; border-radius: 999px; border: 1px solid var(--border); background: var(--card); color: var(--mute); cursor: pointer; font-size: 14px; }
      .pbtoggle.on { border-color: var(--gold); color: var(--gold); }

      .wzhead {
        text-align: center;
        flex: 0 0 auto;
      }

      .wzstep {
        font-size: 9px;
        letter-spacing: 0.14em;
        color: var(--bordeaux2);
        font-weight: 800;
      }

      .wztitle {
        font-size: 24px;
        font-weight: 800;
        margin: 2px 0;
        line-height: 1.05;
      }

      .wzsub {
        color: var(--mute);
        font-size: 13px;
        margin: 2px 0;
      }

      .grid {
        display: grid;
        gap: 12px;
        width: 100%;
        min-height: 0;
        align-content: start;
        grid-auto-rows: auto;
      }

      .c2 {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }

      .c3 {
        grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
      }

      .historyTags { display:flex; flex-wrap:wrap; gap:4px; margin:4px 0; }
      .historyTags i { display:inline-flex; padding:3px 6px; border:1px solid rgba(212,162,76,.35); border-radius:999px; background:rgba(212,162,76,.08); color:#f2c76f; font-size:9px; font-style:normal; font-weight:800; }
      .zoneReviewAll { width:calc(100% - 24px); margin:10px 12px; padding:10px; border:1px solid var(--gold); border-radius:10px; background:rgba(212,162,76,.1); color:var(--gold); font-weight:900; cursor:pointer; }
      .bt {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 12px;
        width: 100%;
        min-width: 0;
        max-width: none;
        min-height: 120px;
        height: 120px;
        padding: 18px 16px;
        background: var(--card);
        border-radius: 18px;
        color: var(--txt);
        transition: 0.12s;
        overflow: hidden;
        cursor: pointer;
        text-align: center;
      }

      .bt:hover,
      .chip:hover,
      .pl:hover,
      .qbtn:hover {
        border-color: var(--gold);
      }

      .bt .ic {
        font-size: 34px;
        color: var(--gold);
        line-height: 1;
        flex: 0 0 auto;
      }

      .bt .lbl {
        font-size: clamp(12px, 1.05vw, 17px);
        font-weight: 900;
        text-align: center;
        line-height: 1.08;
        white-space: normal;
        overflow-wrap: normal;
        word-break: normal;
        hyphens: none;
        max-width: 100%;
      }

      .bt .mut {
        color: var(--mute);
        font-size: 13px;
      }

      .bt.active,
      .chip.active,
      .segb.active,
      .pl.active,
      .fc.active {
        background: linear-gradient(180deg, var(--bordeaux2), var(--bordeaux));
        border-color: var(--bordeaux2);
        color: #fff;
      }

      .bt.active .ic,
      .pl.active .pos,
      .fc.active .pos {
        color: #fff;
      }

      .grid.big {
        align-content: center;
      }

      .grid.big .bt {
        min-height: 140px;
        height: 140px;
        padding: 20px 22px;
      }

      .grid.big .bt .ic {
        font-size: 46px;
      }

      .bt.def.active {
        background: linear-gradient(180deg, #3f7bd1, #27518c);
        border-color: #3f7bd1;
      }

      .pl {
        display: grid;
        grid-template-columns: 36px 48px minmax(0, 1fr) 34px;
        align-items: center;
        column-gap: 10px;
        width: 100%;
        min-width: 0;
        max-width: none;
        min-height: 78px;
        height: 78px;
        padding: 10px 12px;
        background: var(--card);
        border-radius: 14px;
        color: var(--txt);
        overflow: hidden;
        cursor: pointer;
      }

      .pl .num {
        font-weight: 900;
        font-size: 22px;
        line-height: 1;
        text-align: center;
      }

      .pl .nm {
        font-size: 15px;
        line-height: 1.1;
        text-align: left;
        font-weight: 800;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .pl .pos {
        font-size: 12px;
        font-weight: 800;
        text-align: center;
      }

      .pl.sm {
        min-height: 72px;
        height: 72px;
        padding: 9px 12px;
      }

      .pl.sm .num {
        font-size: 20px;
      }

      .av {
        width: 30px;
        height: 30px;
        border-radius: 50%;
        background: #2a3142;
        display: inline-grid;
        place-items: center;
        font-size: 11px;
        font-weight: 800;
        color: var(--gold);
        object-fit: cover;
        margin-bottom: 1px;
        flex: 0 0 auto;
      }

      .av.none {
        color: var(--mute);
        background: #1b2030;
      }

      .bchip .av {
        width: 24px;
        height: 24px;
        margin: 0 3px 0 0;
        vertical-align: middle;
      }

      .fc .av {
        width: 40px;
        height: 40px;
        grid-column: 1;
        grid-row: 1;
      }

      .scard .av {
        width: 28px;
        height: 28px;
        margin: 0;
      }

      .chip,
      .segb,
      .res {
        background: var(--card);
        border-radius: 9px;
        color: var(--txt);
        font-weight: 700;
      }

      .chip {
        width: 100%;
        min-width: 0;
        max-width: none;
        min-height: 74px;
        padding: 16px 14px;
        font-size: 16px;
        border-radius: 16px;
        cursor: pointer;
      }

      .seg {
        display: flex;
        gap: 12px;
      }

      .segb {
        flex: 1;
        min-height: 58px;
        padding: 14px;
        font-size: 16px;
        border-radius: 14px;
        cursor: pointer;
      }

      .res {
        display: block;
        width: 100%;
        min-height: 68px;
        padding: 16px;
        font-size: 18px;
        margin-bottom: 10px;
        border-radius: 16px;
        cursor: pointer;
      }

      .res.made:hover {
        background: #1f7a44;
        border-color: #25a05a;
        color: #fff;
      }

      .res.miss:hover {
        background: var(--bordeaux);
        border-color: var(--bordeaux2);
        color: #fff;
      }
      .resultMainGrid { gap: 7px !important; }
      .resultMainGrid .res { min-height: 50px !important; padding: 8px 10px !important; font-size: 13px !important; }
      .resultSectionLabel { margin-top: 7px !important; margin-bottom: 4px !important; }
      .resultShotsGrid { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:7px; }
      .resultShotsGrid .chip { min-height:40px !important; padding:6px 7px !important; text-align:center; }
      .resultShotsGrid .chip:nth-child(4),
      .resultShotsGrid .chip:nth-child(5) { grid-column:span 1; }
      .resultAllActionsGrid { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 7px; }
      .resultActionBtn { min-height: 43px !important; padding: 7px 8px !important; display:flex !important; align-items:center; justify-content:center; gap:6px; text-align:center !important; line-height:1.1; }
      @media (max-height: 820px) {
        .resultMainGrid .res { min-height: 43px !important; padding: 6px 8px !important; }
        .resultActionBtn { min-height: 36px !important; padding: 5px 6px !important; font-size: 10.5px !important; }
        .resultSectionLabel { margin-top: 4px !important; margin-bottom: 3px !important; }
      }

      .sublbl {
        color: var(--mute);
        font-size: 11px;
        margin: 5px 0 2px;
        text-align: center;
      }

      .tip {
        background: var(--card);
        border: 1px solid var(--border);
        border-radius: 9px;
        padding: 8px 10px;
        color: var(--mute);
        font-size: 10.5px;
      }

      .backBtn {
        align-self: flex-start;
        background: var(--panel2);
        color: var(--txt);
        border-radius: 8px;
        padding: 6px 10px;
        font-size: 11px;
        margin-bottom: 5px;
      }

      .courtPane {
        overflow: hidden;
      }

      .courtbox {
        position: relative;
        flex: 1;
        min-height: 0;
        width: 100%;
        border-radius: 10px;
        overflow: hidden;
        border: 1px solid var(--border);
        background: #0b0f1d;
        display: flex;
        align-items: center;
        justify-content: center;
      }

      .courtSvg,
      .courtbox img,
      .courtbox canvas {
        width: 100%;
        height: 100%;
        max-width: 100%;
        max-height: 100%;
        object-fit: contain;
        display: block;
      }

      .courtbox.live {
        box-shadow: 0 0 0 2px var(--gold);
        cursor: crosshair;
      }

      .courtbox:not(.live) {
        opacity: 0.95;
      }

      .mark {
        position: absolute;
        width: 13px;
        height: 13px;
        transform: translate(-50%, -50%);
        border-radius: 50%;
        border: 2px solid #fff;
        pointer-events: none;
      }

      .mark.made { background: var(--green); }
      .mark.miss { background: var(--red); }

      .shotdot {
        position: absolute;
        width: 8px;
        height: 8px;
        border-radius: 50%;
        transform: translate(-50%, -50%);
        border: 1px solid rgba(0, 0, 0, 0.4);
        pointer-events: none;
      }

      .courthint {
        flex: 0 0 auto;
        color: var(--mute);
        font-size: 9.5px;
        margin: 5px 0 0;
        text-align: center;
        line-height: 1.1;
      }

      .bottom {
        min-height: 0;
        display: grid;
        grid-template-columns: minmax(0, 1fr) 240px;
        gap: 8px;
        overflow: hidden;
      }

      .playersPane,
      .quickPane {
        padding: 7px;
      }

      .playersHead {
        justify-content: space-between;
        gap: 8px;
        flex: 0 0 20px;
        min-height: 20px;
        margin-bottom: 4px;
      }

      .playersHead h3 {
        margin: 0;
      }

      .playersHead .ghost {
        padding: 4px 7px;
        font-size: 11px;
      }

      .playersGrid {
        flex: 1;
        min-height: 0;
        display: grid;
        grid-template-columns: 48% 52%;
        gap: 10px;
        overflow: hidden;
      }

      .floor,
      .bench {
        display: flex;
        gap: 8px;
        flex-wrap: wrap;
        align-content: flex-start;
        min-height: 0;
        overflow-y: auto;
        padding-right: 2px;
      }

      .miniTitle {
        width: 100%;
        color: var(--gold);
        font-size: 9px;
        font-weight: 800;
        text-transform: uppercase;
        letter-spacing: 0.05em;
        line-height: 1;
      }

      .fc {
        display: grid;
        grid-template-columns: 40px minmax(0, 1fr);
        grid-template-rows: auto auto;
        align-items: center;
        column-gap: 9px;
        row-gap: 3px;
        padding: 10px 12px;
        background: var(--card);
        border: 1px solid var(--border);
        border-radius: 12px;
        min-width: 126px;
        max-width: 156px;
        min-height: 86px;
        color: var(--txt);
      }

      .fc.swap {
        cursor: pointer;
        border-color: var(--gold);
      }

      .fc .num {
        font-weight: 900;
        font-size: 23px;
        line-height: 1;
        grid-column: 2;
        grid-row: 1;
      }

      .fc .nm {
        font-size: 13px;
        line-height: 1.1;
        max-width: 96px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        font-weight: 800;
        grid-column: 2;
        grid-row: 2;
      }

      .fc .pos {
        font-size: 10px;
        line-height: 1;
        font-weight: 800;
        grid-column: 1;
        grid-row: 2;
        text-align: center;
      }

      .bchip {
        min-height: 52px;
        padding: 12px 16px;
        border-radius: 13px;
        border: 1px solid var(--border);
        background: var(--panel2);
        color: var(--txt);
        font-size: 14px;
        font-weight: 800;
        line-height: 1;
        white-space: nowrap;
        cursor: pointer;
      }

      .bchip.sel {
        border-color: var(--gold);
        color: var(--gold);
      }

      .quick {
        flex: 1;
        min-height: 0;
        display: grid;
        grid-template-rows: 1fr 1fr;
        gap: 10px;
      }

      .qbtn {
        min-width: 0;
        min-height: 0;
        display: flex;
        flex-direction: column;
        gap: 5px;
        align-items: flex-start;
        justify-content: center;
        padding: 12px 14px;
        background: var(--card);
        border-radius: 14px;
        color: var(--txt);
        font-size: 15px;
        font-weight: 900;
        cursor: pointer;
        overflow: hidden;
      }

      .qbtn small {
        font-weight: 600;
        color: var(--mute);
        font-size: 12px;
      }

      .box {
        flex: 1;
        min-height: 0;
        padding: 12px;
        overflow: auto;
      }

      /* Onglets de l'analyse (7 vues) */
      .box-tabs { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 12px; position: sticky; top: 0; background: var(--bg); padding-bottom: 4px; z-index: 2; }
      .box-tab { border: 1px solid var(--border); background: transparent; color: var(--mute); border-radius: 9px; padding: 8px 14px; font-size: 12.5px; font-weight: 800; cursor: pointer; white-space: nowrap; }
      .box-tab.on { background: var(--card); color: var(--txt); border-color: var(--gold); }
      /* Recherche avancée */
      .srch-filters { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
      .srch-filters select { border: 1px solid var(--border); background: var(--card); color: #fff; border-radius: 8px; padding: 7px 9px; font: inherit; font-size: 12px; }
      .srch-filters select option,.srch-row,.srch-row *,.srch-count{color:#fff!important}
      .srch-reset { border: 1px solid var(--border); background: var(--panel); color: var(--txt); border-radius: 8px; padding: 7px 11px; font-size: 12px; font-weight: 800; cursor: pointer; }
      .srch-count { font-size: 14px; margin: 6px 0 10px; } .srch-count b { color: var(--gold); font-size: 18px; }
      .srch-list { display: flex; flex-direction: column; gap: 5px; }
      .srch-row { display: grid; grid-template-columns: 90px 130px 1fr; align-items: center; gap: 8px; border: 1px solid var(--border); border-radius: 8px; padding: 7px 10px; background: var(--card); font-size: 12.5px; }
      .srch-row .sr-t { color: var(--mute); font-variant-numeric: tabular-nums; }
      .srch-row .sr-p { font-weight: 800; }
      .box-shot { max-width: 680px; margin: 0 auto; }
      .shot-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 8px; }
      .shot-head select { border: 1px solid var(--border); background: var(--card); color: var(--txt); border-radius: 8px; padding: 7px 9px; font: inherit; font-size: 12.5px; font-weight: 700; }
      .shot-tot { display: flex; gap: 14px; margin-left: auto; font-size: 12.5px; color: var(--mute); }
      .shot-tot b { color: var(--txt); font-size: 16px; }
      .shot-tot b.ok { color: var(--green); } .shot-tot b.gold { color: var(--gold); }
      .shot-sub { font-size: 11.5px; color: var(--mute); margin-bottom: 8px; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
      .shot-sub b { color: var(--txt); }
      .shot-lg { margin-left: auto; display: flex; align-items: center; gap: 5px; }
      .shot-lg .dot { width: 9px; height: 9px; border-radius: 50%; display: inline-block; }
      .shot-lg .dot.ok { background: var(--green); } .shot-lg .dot.ko { background: var(--red); }

      .box table {
        width: 100%;
        border-collapse: collapse;
        font-size: 12px;
      }

      .box th,
      .box td {
        padding: 7px 8px;
        text-align: center;
        border-bottom: 1px solid #20273a;
      }

      .box th {
        color: var(--gold);
        font-weight: 700;
        text-transform: uppercase;
        font-size: 11px;
      }

      .box td.l,
      .box th.l {
        text-align: left;
      }

      .box tr.tot td {
        border-top: 2px solid var(--border);
        font-weight: 800;
        background: #0e1424;
      }

      .boxsec {
        color: var(--gold);
        text-transform: uppercase;
        font-size: 12px;
        letter-spacing: 0.05em;
        margin: 16px 0 8px;
        font-weight: 800;
      }

      .cardrow {
        display: flex;
        gap: 8px;
        flex-wrap: wrap;
      }

      .boxcard {
        background: var(--card);
        border: 1px solid var(--border);
        border-radius: 10px;
        padding: 8px 10px;
        min-width: 130px;
      }

      .bt-lbl2 {
        color: var(--mute);
        font-size: 11px;
      }

      .bt-val {
        font-size: 19px;
        font-weight: 800;
      }

      .matchInfoOverlay{position:fixed;inset:0;z-index:3200;background:rgba(0,0,0,.68);display:grid;place-items:center;padding:18px}.matchInfoCard{width:min(620px,96vw);background:#101827;border:1px solid var(--border);border-radius:16px;box-shadow:0 30px 100px rgba(0,0,0,.5);overflow:hidden}.matchInfoHead{display:flex;align-items:center;justify-content:space-between;padding:14px 16px;border-bottom:1px solid var(--border);color:#fff}.matchInfoHead button{border:0;background:transparent;color:#fff;font-size:22px;cursor:pointer}.matchInfoGrid{display:grid;grid-template-columns:1fr 1fr;gap:12px;padding:16px}.matchInfoGrid label{display:grid;gap:6px;color:#fff;font-size:11px;font-weight:850}.matchInfoGrid input,.matchInfoGrid select{border:1px solid var(--border);border-radius:9px;background:var(--card);color:#fff;padding:10px;font:inherit}.matchInfoFoot{display:flex;justify-content:flex-end;gap:8px;padding:0 16px 16px}.matchInfoSave{border:1px solid var(--gold);border-radius:9px;background:var(--gold);color:#10131f;padding:9px 14px;font-weight:950;cursor:pointer}

      .toast {
        position: fixed;
        bottom: 14px;
        left: 50%;
        transform: translateX(-50%);
        background: #000;
        border: 1px solid var(--gold);
        color: var(--gold);
        padding: 9px 16px;
        border-radius: 10px;
        font-size: 12px;
        z-index: 10000;
      }
      .courtbox { max-height: 220px; }

      /* ===================== V6/V7.1 · Responsive ===================== */

      .boxscoreClipTable .boxStatBtn {
        width:100%; min-width:34px; border:0; background:transparent; color:inherit;
        font:inherit; font-weight:inherit; padding:7px 5px; border-radius:7px;
        cursor:pointer; transition:background .15s ease,color .15s ease,transform .15s ease;
      }
      .boxscoreClipTable .boxStatBtn:hover { background:rgba(212,162,76,.14); color:var(--gold); }
      .boxscoreClipTable .boxStatBtn:active { transform:scale(.96); }
      .boxscoreClipTable .boxStatBtn.player { text-align:left; font-weight:850; }
      .boxscoreClipTable .team-stat-row td{background:rgba(212,162,76,.08);border-top:2px solid rgba(212,162,76,.5)}
      .boxscoreClipTable .opponent-stat-row td { background:rgba(107,26,44,.24);border-top:3px solid var(--wine);border-bottom:2px solid rgba(107,26,44,.7) }
      .boxscoreClipTable .opponent-stat-row .boxStatBtn { color:#fff; }
      .advancedBoxscoreTable{min-width:1250px}

      /* PATCH Boxscore cliquable / joueurs droite propres */
      .clickRow { cursor: pointer; }
      .clickRow:hover, .clickCell:hover { background: rgba(212,162,76,.10); }
      .clickRowBtn { width: 100%; text-align: left; border: 0; cursor: pointer; }
      .clickRowBtn:hover, .clipItem:hover { background: rgba(212,162,76,.12); }
      .sideSwitch { display: inline-flex; gap: 8px; padding: 4px; border: 1px solid var(--border); border-radius: 12px; background: rgba(255,255,255,.04); margin: 0 0 10px; }
      .sideSwitch button { border: 0; border-radius: 9px; padding: 8px 14px; background: transparent; color: var(--mute); font-weight: 900; cursor: pointer; }
      .sideSwitch button.on { background: var(--gold); color: #080b17; }
      .boxcard.clickable { border: 1px solid var(--border); cursor: pointer; text-align: left; color:#fff; }
      .boxcard.clickable .bt-lbl2,.boxcard.clickable .bt-val{color:#fff!important}
      .cellBtn { min-width: 54px; height: 32px; border-radius: 9px; border: 1px solid var(--border); background: rgba(255,255,255,.05); color: #fff; font-weight: 950; cursor: pointer; }
      .cellBtn.ok { color: var(--green); }
      .cellBtn.ko { color: var(--red); }
      .shotPair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; align-items: stretch; width: 100%; }
      .shotPanel { border: 1px solid var(--border); border-radius: 14px; padding: 14px; background: rgba(255,255,255,.03); min-width: 0; }
      .dualShot { width: 100%; max-width: none; }
      .dualShot .shotPanel > div:not(.boxsec),
      .dualShot .shotPanel svg { width: 100% !important; max-width: none !important; }
      .dualShot .shotPanel { min-height: 560px; }
      .clipModal { position: fixed; inset: 0; z-index: 1300; background: rgba(0,0,0,.55); display: grid; place-items: center; padding: 18px; }
      .clipCard { width: min(900px, 96vw); max-height: 90vh; background: #10131f; border: 1px solid var(--border); border-radius: 16px; box-shadow: 0 26px 90px rgba(0,0,0,.55); overflow: hidden; display: flex; flex-direction: column; }
      .clipListCard { width: min(720px, 94vw); }
      .clipHead { height: 48px; padding: 0 14px; display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid var(--border); }
      .clipHead button { width: 30px; height: 30px; border-radius: 9px; border: 1px solid var(--border); background: rgba(255,255,255,.06); color: #fff; cursor: pointer; }
      .clipBody { padding: 12px; overflow: auto; display: grid; gap: 10px; }
      .clipTitle { font-weight: 900; color: #fff; }
      .clipVideo { width: 100%; max-height: 58vh; background: #000; border-radius: 12px; }
      .clipNoVideo { min-height: 160px; display: grid; place-items: center; color: var(--mute); border: 1px dashed var(--border); border-radius: 12px; }
      .clipTools { display: flex; gap: 8px; flex-wrap: wrap; }
      .clipTools button { border: 1px solid rgba(212,162,76,.45); background: rgba(212,162,76,.12); color: var(--gold); border-radius: 10px; padding: 8px 12px; font-weight: 900; cursor: pointer; }
      .clipNote { width: 100%; min-height: 78px; border-radius: 12px; border: 1px solid var(--border); background: rgba(255,255,255,.05); color: #fff; padding: 10px; }
      .clipItem { width: 100%; text-align: left; border: 1px solid var(--border); background: rgba(255,255,255,.04); color: #fff; border-radius: 10px; padding: 10px 12px; cursor: pointer; }
      .pchip.xs { grid-template-columns: 34px minmax(0, 1fr) !important; grid-template-rows: auto auto !important; min-height: 56px; }
      .pchip.xs .namePts { grid-column: 2; grid-row: 1; min-width: 0; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
      .pchip.xs .namePts .nm { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; color: #fff; }
      .pchip.xs .namePts b { white-space: nowrap; font-size: 12px; color: #fff; }
      .pchip.xs .fdots { grid-column: 2; grid-row: 2; margin-top: 4px; }
      @media (max-width: 980px) { .shotPair { grid-template-columns: 1fr; } }
      @media (max-width: 1200px) {
        .studio { grid-template-columns: 30% 70%; grid-template-rows: minmax(0, 1fr); }
        .studio2 { grid-template-columns: 40% 60%; }
        .live3 { grid-template-columns: 42% minmax(0, 1fr) 240px; }
        .colHistory { display: none; }
        .colCenter { order: 2; }
        .colCoding { order: 1; }
        .videoSlot { height: 240px; }
      }

      @media (max-width: 900px) {
        .mtabs { display: flex; }
        .wtabs { display: none !important; }
        .wtabs { gap: 4px; }
        .mtab {
          flex: 1;
          border: 1px solid var(--border);
          background: transparent;
          color: var(--mute);
          border-radius: 8px;
          padding: 7px 4px;
          font-size: 12px;
          font-weight: 800;
          cursor: pointer;
        }
        .mtab.on { background: var(--bordeaux); color: #fff; border-color: var(--bordeaux); }
        .wtab { flex: 1; text-align: center; }

        .studio { grid-template-columns: 1fr; }
        .studio2 { grid-template-columns: 1fr; grid-auto-rows: min-content; overflow-y: auto; }
        .hrow2 { grid-template-columns: 38px 20px minmax(0,1fr) 22px 22px 22px 22px; }
        .hvtime { display: none; }
        .colCenter, .colWork { min-height: 0; }
        .colHistory { display: none; }
        .playersBar { display: none; }
        .videoSlot { height: 200px; max-height: 40vh; }
        .courtbox { max-height: 180px; }

        /* live3 → une colonne, pilotée par les onglets .wtabs */
        .live3 { grid-template-columns: 1fr; }
        .lc { display: none; }
        .lc.mshow { display: flex; }
        .live-strip { display: none; height: 260px; }
        .live-strip.mshow { display: flex; }
        .codeDense .grid.c2, .codeDense .grid.c3 { grid-template-columns: repeat(3, 1fr); }
        .videoSlot.big { min-height: 210px; }
      }

      @media (max-width: 560px) {
        .h-r .ghost { padding: 6px 8px; font-size: 11px; }
        .vempty-tt { font-size: 14px; }
        .videoSlot { height: 170px; }
        .codeDense .grid.c2, .codeDense .grid.c3 { grid-template-columns: repeat(2, 1fr); }
      }

      /* ===================== PATCH UI LiveStat · timeline repliable / header / joueurs ===================== */
      .ps-root { overflow: hidden; }
      .h { min-height: 78px; padding: 8px 10px; gap: 8px; }
      .h-c.compactScore { transform: none; min-width: 460px; flex: 1 1 auto; display: grid; grid-template-columns: minmax(72px, 1fr) 70px 120px 88px minmax(80px, 1fr); align-items: center; gap: 8px; }
      .clockbox { min-width: 118px; height: 66px; padding: 4px 8px; overflow: visible; }
      .clockbox .clk { font-size: 24px; line-height: 24px; }
      .clockbox .qtag { font-size: 12px; line-height: 12px; }
      .score { min-width: 64px; height: 42px; font-size: 24px; }
      .h-r { gap: 7px; flex-wrap: nowrap; }
      .ghost { min-height: 40px; padding: 0 13px; white-space: nowrap; }
      .qstrip { height: 30px; padding: 3px 10px; gap: 8px; justify-content: center; }
      .foulbox { display: inline-flex; gap: 5px; align-items: center; }
      .foulbox::after { content: ''; display: inline-flex; width: 46px; height: 7px; border-radius: 999px; background: repeating-linear-gradient(90deg, rgba(212,162,76,.95) 0 7px, transparent 7px 9px); opacity: .35; }
      .detacherRow { flex: 0 0 auto; height: 34px; display: flex; align-items: center; justify-content: center; border-top: 1px solid var(--border); background: rgba(6,9,18,.35); }
      .detachBtn { border: 1px solid rgba(212,162,76,.65); background: rgba(212,162,76,.12); color: var(--gold); border-radius: 10px; padding: 7px 12px; font-size: 12px; font-weight: 900; cursor: pointer; }
      .detachBtn:hover { background: rgba(212,162,76,.22); }
      /* AJOUT §5 · Montage plein écran + en-tête à boutons */
      .floatingHeadBtns { display: inline-flex; align-items: center; gap: 8px; }
      .montageExpand { border: 1px solid rgba(212,162,76,.55); background: rgba(212,162,76,.12); color: var(--gold); border-radius: 8px; padding: 4px 10px; font-size: 11px; font-weight: 900; cursor: pointer; }
      .montageExpand:hover { background: rgba(212,162,76,.22); }
      .floatingPanel.montageFull { position: fixed; inset: 12px; width: auto; height: auto; max-width: none; max-height: none; z-index: 3000; }
      .floatingPanel.montageFull .floatingBody { height: calc(100% - 46px); max-height: none; }
      .detacherRow { gap: 8px; flex-wrap: wrap; height: auto; padding: 5px 8px; }
      .rateBox { display: inline-flex; align-items: center; gap: 5px; font-size: 11px; font-weight: 800; color: var(--mute); }
      .rateBox select { border: 1px solid var(--border); background: var(--card); color: var(--txt); border-radius: 7px; padding: 4px 6px; font: inherit; font-size: 11px; }
      .detachState { font-size: 11px; font-weight: 900; color: var(--gold); background: rgba(212,162,76,.12); border: 1px solid rgba(212,162,76,.4); border-radius: 999px; padding: 4px 10px; }
      .syncBadge { font-size: 11px; font-weight: 900; color: #6B1A2C; background: rgba(107,26,44,.08); border: 1px solid rgba(107,26,44,.35); border-radius: 999px; padding: 4px 10px; font-variant-numeric: tabular-nums; }
      .codeTop { display: grid; grid-template-columns: 30px 1fr; align-items: center; gap: 6px; }
      .headBack { width: 28px; height: 28px; border-radius: 9px; border: 1px solid var(--border); background: rgba(255,255,255,.05); color: #fff; font-size: 14px; font-weight: 950; cursor: pointer; }
      .headBack:disabled { opacity: .25; cursor: not-allowed; }
      .lc-foot { display: none !important; }
      .lc-body { padding: 10px; }
      .codeDense .grid.big, .codeDense .grid.c2, .codeDense .grid.c3 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .codeDense .bt { min-height: 54px !important; padding: 15px 18px !important; }
      .codeDense .bt .lbl { font-size: 15px !important; }
      .codeDense .wztitle { font-size: 22px !important; line-height: 1.05; margin-top: -4px; }
      .codeDense .wzsub { font-size: 12px !important; }
      .live3 { grid-template-columns: minmax(0, 48%) minmax(0, 1fr) 305px; padding-bottom: 8px; }
      .lc-right { overflow: hidden; display: grid; grid-template-rows: auto 1fr; }
      .lc-players { overflow: auto; padding: 8px; border-top: 1px solid var(--border); }
      .lcp-row { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
      .lcp-row.bench { grid-template-columns: 32px repeat(2, minmax(0, 1fr)); }
      .pchip.xs { min-height: 52px; grid-template-columns: 34px minmax(0, 1fr) auto; grid-template-rows: auto auto; padding: 9px 10px; align-items: center; }
      .pchip.xs .num { grid-row: 1 / 3; font-size: 18px; }
      .pchip.xs .nm { font-size: 12px; }
      .pchip.xs .pstat { grid-column: 3; grid-row: 1; font-size: 11px; color: #fff; white-space: nowrap; }
      .pchip.xs .pstat em, .pchip.xs .pstat::after { display: none; }
      .pchip.xs .pstat b { font-size: 13px; color: #fff; }
      .fdots { grid-column: 2 / 4; grid-row: 2; gap: 5px; }
      .fdots i { width: 8px; height: 8px; border-width: 1px; }
      .systemChoiceLayout { display:grid; gap:10px; }
      .historyToolbar { display:grid; grid-template-columns:minmax(220px,1fr) auto auto; gap:10px; align-items:center; margin-bottom:10px; }
      .historyToolbar input { height:36px; border:1px solid #2b354b; border-radius:9px; background:#0b1220; color:#fff; padding:0 11px; }
      .historyScopes { display:flex; gap:5px; flex-wrap:wrap; }
      .historyScopes button,.proTimelineTools button { border:1px solid #303b52; border-radius:8px; background:#131c2d; color:#aeb9ce; padding:7px 9px; font-size:10px; cursor:pointer; }
      .historyScopes button.on,.proTimelineTools button.on { border-color:var(--gold); color:var(--gold); background:rgba(212,162,76,.1); }
      .historyCount { color:#7f8ca3; font-size:10px; white-space:nowrap; }
      .historyActionCard { display:grid; grid-template-columns:105px minmax(0,1fr) auto; gap:12px; align-items:center; padding:12px; margin-bottom:8px; border:1px solid #29344a; border-radius:11px; background:linear-gradient(135deg,#121a2a,#0d1422); }
      .historyActionTime b,.historyActionTime span { display:block; }.historyActionTime b{font-size:12px;color:#fff}.historyActionTime span{font-size:10px;color:var(--gold);margin-top:5px}
      .historyActionHeadline { display:flex; gap:10px; align-items:baseline; margin-bottom:7px; }.historyActionHeadline strong{font-size:12px}.historyActionHeadline em{font-size:10px;color:#8490a7;font-style:normal}
      .historyTags { display:flex; flex-wrap:wrap; gap:5px; }.historyTagEdit{font:inherit;cursor:pointer;text-align:left}
.historyTag{font-style:normal;border:1px solid #35415a;border-radius:999px;padding:4px 7px;background:#172238;color:#d8dfec;font-size:9px;font-weight:850;text-transform:capitalize}.historyTag.attaque{background:rgba(255,122,24,.14);border-color:#ff7a18;color:#ffad67}.historyTag.defense{background:rgba(50,183,239,.13);border-color:#32b7ef;color:#79d5fa}.historyTag.system{border-color:#7c5cff}.historyTag.tempo{border-color:#d4a24c;color:#f4c665}.historyTag.made{border-color:#22c55e;color:#6ee7a0}.historyTag.missed{border-color:#ef4444;color:#fb8a8a}.historyTag.custom{border-color:#d4a24c;background:rgba(212,162,76,.12)}
      .historyActionButtons { display:flex; gap:5px; }.historyActionButtons button{width:32px;height:32px;border-radius:8px}
      .proTimeline {
        min-width: 760px;
        height: 100%;
        display: flex;
        flex-direction: column;
        overflow: hidden;
        background: #080e19;
      }
      .proTimelineToolbar {
        flex: 0 0 auto;
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 12px;
        padding: 9px 10px;
        border-bottom: 1px solid #222e42;
        background: linear-gradient(180deg,#101827,#0b1220);
      }
      .proTimelineToolbar b,.proTimelineToolbar span{display:block}
      .proTimelineToolbar b{color:#fff;font-size:12px}
      .proTimelineToolbar>div:first-child>span{font-size:9px;color:#7f8ca3;margin-top:3px}
      .proTimelineTools{display:flex;align-items:center;gap:6px}
      .proTimelineTools>button,.timelineZoomTools button{
        border:1px solid #303b52;
        border-radius:7px;
        background:#131c2d;
        color:#aeb9ce;
        padding:6px 9px;
        font-size:9px;
        font-weight:850;
        cursor:pointer;
      }
      .proTimelineTools>button.on{border-color:var(--gold);color:var(--gold);background:rgba(212,162,76,.1)}
      .proTimelineTools button:disabled{opacity:.35;cursor:not-allowed}
      .timelineZoomTools{
        height:29px;
        display:flex;
        align-items:center;
        border:1px solid #303b52;
        border-radius:8px;
        overflow:hidden;
        background:#0d1524;
      }
      .timelineZoomTools button{height:27px;min-width:30px;padding:0;border:0;border-radius:0;background:transparent}
      .timelineZoomTools button:hover:not(:disabled){background:#1a263c;color:#fff}
      .timelineZoomTools span{min-width:35px;text-align:center;color:var(--gold);font-size:9px;font-weight:950}

      .timelineHorizontalScroll{
        flex:1;
        min-height:0;
        overflow:auto;
        scrollbar-color:#3b4a65 #0a101c;
        scrollbar-width:thin;
      }
      .timelineCanvas{
        min-width:100%;
        transition:width .16s ease;
      }

      .timelineRuler{
        position:sticky;
        top:0;
        z-index:8;
        display:grid;
        grid-template-columns:142px minmax(0,1fr);
        height:28px;
        background:#0a111e;
        border-bottom:1px solid #2b3549;
      }
      .timelineRulerLabel{
        display:flex;
        align-items:center;
        padding:0 9px;
        border-right:1px solid #273247;
        font-size:8px;
        font-weight:850;
        color:#76839b;
        text-transform:uppercase;
        letter-spacing:.04em;
      }
      .timelineRulerTrack{
        position:relative;
        height:28px;
        background:
          repeating-linear-gradient(
            90deg,
            transparent 0,
            transparent calc(5% - 1px),
            rgba(255,255,255,.035) calc(5% - 1px),
            rgba(255,255,255,.035) 5%
          );
      }
      .timelineRulerTrack span{
        position:absolute;
        bottom:5px;
        transform:translateX(-50%);
        font-size:7px;
        color:#748198;
        font-variant-numeric:tabular-nums;
        white-space:nowrap;
      }

      .timelineMatrix{padding-bottom:8px}
      .timelineGroup{
        margin:0;
        border:0;
        border-bottom:1px solid #202b3f;
        border-radius:0;
        overflow:visible;
      }
      .timelineGroupTitle{
        position:sticky;
        left:0;
        z-index:6;
        width:142px;
        box-sizing:border-box;
        padding:4px 9px;
        border-right:1px solid #273247;
        background:#101827;
        color:#d4a24c;
        font-size:8px;
        font-weight:950;
        text-transform:uppercase;
        letter-spacing:.09em;
      }

      .timelineLane{
        display:grid;
        grid-template-columns:142px minmax(0,1fr);
        min-height:37px;
        border-top:1px solid #1e293b;
      }
      .timelineLane.hidden{min-height:27px;opacity:.5}
      .timelineLaneLabel{
        position:sticky;
        left:0;
        z-index:5;
        display:grid;
        grid-template-columns:8px minmax(0,1fr) auto;
        gap:7px;
        align-items:center;
        border:0;
        border-right:1px solid #273247;
        background:#0d1524;
        color:#dbe3ef;
        text-align:left;
        padding:0 9px;
        cursor:pointer;
      }
      .timelineLaneLabel:hover{background:#121d30}
      .timelineLaneLabel i{width:8px;height:8px;border-radius:2px}
      .timelineLaneLabel span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:9px;font-weight:800}
      .timelineLaneLabel b{font-size:8px;color:#71809a}

      .timelineLaneTrack{
        position:relative;
        min-height:37px;
        overflow:visible;
        background:
          repeating-linear-gradient(
            90deg,
            transparent 0,
            transparent calc(5% - 1px),
            rgba(255,255,255,.025) calc(5% - 1px),
            rgba(255,255,255,.025) 5%
          );
      }

      .timelineEventBlock{
        position:absolute;
        top:5px;
        height:27px;
        min-width:16px;
        max-width:none;
        border:1px solid rgba(255,255,255,.28);
        border-radius:4px;
        opacity:.96;
        cursor:pointer;
        padding:0 4px;
        box-shadow:0 1px 4px rgba(0,0,0,.42);
        overflow:visible;
        transition:filter .1s ease,transform .1s ease,outline .1s ease;
      }
      .timelineEventBlock:hover{
        filter:brightness(1.18);
        transform:translateY(-2px);
        outline:1px solid rgba(255,255,255,.5);
        z-index:12;
      }
      .timelineEventBlock.attack{box-shadow:inset 0 -2px 0 rgba(255,122,24,.8),0 1px 4px rgba(0,0,0,.42)}
      .timelineEventBlock.defense{box-shadow:inset 0 -2px 0 rgba(50,183,239,.9),0 1px 4px rgba(0,0,0,.42)}

      .timelineEventText{
        display:block;
        overflow:hidden;
        text-overflow:ellipsis;
        white-space:nowrap;
        color:#fff;
        font-size:7px;
        font-weight:900;
        text-shadow:0 1px 2px rgba(0,0,0,.9);
        text-align:left;
        line-height:25px;
      }
      .timelineDurationPill{
        position:absolute;
        top:-7px;
        right:-6px;
        min-width:26px;
        height:14px;
        display:grid;
        place-items:center;
        padding:0 4px;
        border:1px solid rgba(255,255,255,.28);
        border-radius:999px;
        background:#060b14;
        color:#fff;
        font-size:6.5px;
        font-weight:950;
        line-height:1;
        font-variant-numeric:tabular-nums;
        box-shadow:0 2px 4px rgba(0,0,0,.45);
        pointer-events:none;
      }

      .proTimeline.compact .timelineLane,.proTimeline.compact .timelineLaneTrack{min-height:27px}
      .proTimeline.compact .timelineEventBlock{top:4px;height:20px}
      .proTimeline.compact .timelineEventText{line-height:18px}
      .proTimeline.compact .timelineDurationPill{top:-6px}

      @media(max-width:900px){.historyToolbar{grid-template-columns:1fr}.historyActionCard{grid-template-columns:1fr}.historyActionButtons{justify-content:flex-end}}

      .analysisSwitchBar{flex:0 0 auto;height:38px;display:flex;align-items:flex-end;gap:3px;padding:0 10px;border-bottom:1px solid #273247;background:#0a111e}
      .analysisSwitchBar button{height:31px;min-width:105px;border:1px solid #303b52;border-bottom:0;border-radius:8px 8px 0 0;background:#111a2b;color:#8794aa;font-size:10px;font-weight:900;cursor:pointer}
      .analysisSwitchBar button.on{background:#172238;color:#f4c665;border-color:#d4a24c}
      .historyWritten{height:100%;display:flex;flex-direction:column;min-height:0;overflow:hidden;background:#080e19;padding:8px}
      .historyToolbar{flex:0 0 auto;display:grid;grid-template-columns:minmax(250px,1fr) auto auto auto;gap:7px;align-items:center;margin-bottom:7px}
      .historySearchWrap{height:34px;display:flex;align-items:center;gap:7px;border:1px solid #2b354b;border-radius:8px;background:#0b1220;padding:0 9px}
      .historySearchWrap input{width:100%;height:30px;border:0;outline:0;background:transparent;color:#fff;font:inherit;font-size:10px}
      .historyScopes{display:flex;gap:4px;flex-wrap:nowrap}
      .historyScopes button,.historyFilterBtn{height:32px;border:1px solid #303b52;border-radius:7px;background:#131c2d;color:#aeb9ce;padding:0 8px;font-size:9px;font-weight:850;cursor:pointer;white-space:nowrap}
      .historyScopes button.on,.historyFilterBtn.on{border-color:#d4a24c;color:#d4a24c;background:rgba(212,162,76,.09)}
      .historyFilterBtn{display:inline-flex;align-items:center;gap:5px}.historyFilterBtn b{min-width:16px;height:16px;display:grid;place-items:center;border-radius:999px;background:#d4a24c;color:#16100b;font-size:7px}
      .historyCount{color:#7f8ca3;font-size:9px;white-space:nowrap}
      .historyFilterPanel{flex:0 0 auto;max-height:185px;overflow:auto;margin-bottom:8px;border:1px solid #29344a;border-radius:9px;background:#0d1524;padding:8px}
      .historyFilterPanelHead{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:8px}.historyFilterPanelHead b,.historyFilterPanelHead span{display:block}.historyFilterPanelHead b{color:#fff;font-size:10px}.historyFilterPanelHead span{color:#7e8ba1;font-size:8px;margin-top:2px}
      .historyFilterPanelHead button{border:1px solid #35415a;border-radius:7px;background:#121d30;color:#aeb9ce;padding:5px 8px;font-size:8px;cursor:pointer}.historyFilterPanelHead button:disabled{opacity:.35}
      .historyFilterGrid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.historyFilterGroup{min-width:0;border-top:1px solid #202c40;padding-top:6px}.historyFilterGroup>b{display:block;color:#d4a24c;font-size:8px;margin-bottom:5px;text-transform:uppercase;letter-spacing:.05em}
      .historyFilterChecks{display:flex;flex-wrap:wrap;gap:4px}.historyCheck{display:inline-flex;align-items:center;gap:4px;border:1px solid #34415a;border-radius:999px;background:#101827;color:#aab5c8;padding:3px 6px;font-size:8px;cursor:pointer}.historyCheck.on{border-color:#d4a24c;background:rgba(212,162,76,.1);color:#f1c66c}.historyCheck input{width:11px;height:11px;margin:0}
      .historyWrittenList{flex:1;min-height:0;overflow:auto;padding-right:3px}.historyPossessionBlock{margin-bottom:6px;border:1px solid #29344a;border-radius:9px;overflow:hidden;background:#0c1422}.historyPossessionRow{display:grid;grid-template-columns:28px 95px minmax(0,1fr) auto;gap:8px;align-items:center;padding:8px}
      .historyExpand{width:24px;height:24px;border:1px solid #34415a;border-radius:6px;background:#111b2d;color:#d4a24c;font-size:16px;font-weight:900;cursor:pointer}.historyExpand.open{border-color:#d4a24c;background:rgba(212,162,76,.1)}.historyExpand:disabled{opacity:.25;cursor:default}
      .historyActionTime b,.historyActionTime span{display:block}.historyActionTime b{color:#fff;font-size:9px}.historyActionTime span{margin-top:3px;color:#d4a24c;font-size:7px;font-weight:900}
      .historyActionHeadline{display:flex;align-items:baseline;justify-content:center;gap:7px;margin-bottom:7px;text-align:center}.historyActionHeadline strong{font-size:10px}.historyActionHeadline em{color:#8692a8;font-size:8px;font-style:normal}
      .historyTags{display:flex;gap:7px;flex-wrap:wrap;justify-content:center;align-items:center}.historyTag{border:1px solid #35415a;border-radius:999px;padding:3px 6px;background:#172238;color:#d8dfec;font-size:9px;font-weight:900;text-transform:capitalize;padding:5px 9px}.historyTag.attaque{border-color:#ff7a18;color:#ffad67}.historyTag.defense{border-color:#32b7ef;color:#79d5fa}.historyTag.system{border-color:#7c5cff}.historyTag.tempo{border-color:#d4a24c;color:#f4c665}.historyTag.made{border-color:#22c55e;color:#6ee7a0}.historyTag.missed{border-color:#ef4444;color:#fb8a8a}
      .historyActionButtons{display:flex;gap:4px;align-items:center}.historyActionButtons button{height:29px;border-radius:7px}.historyActionButtons .hplay{width:auto;padding:0 8px;display:inline-flex;align-items:center;gap:4px}.historyActionButtons .hplay span{font-size:7px;font-weight:900}.historyActionButtons .historyEditBtn,.historyActionButtons .historyDeleteBtn{width:auto;padding:0 8px;font-size:8px;font-weight:900;white-space:nowrap}.historyActionButtons .historyEditBtn{border:1px solid #596278;background:#121b2a;color:#dce5f3}.historyActionButtons .historyDeleteBtn{border:1px solid rgba(239,68,68,.55);background:rgba(239,68,68,.08);color:#fca5a5}
      .historyMiniClips{border-top:1px solid #273247;background:#080f1b;padding:6px 9px 8px 37px}.historyMiniClipsHead{display:flex;align-items:center;justify-content:space-between;margin-bottom:3px;color:#7e8ba1;font-size:7px;text-transform:uppercase;letter-spacing:.05em}.historyMiniClipsHead b{color:#d4a24c}
      .historyMiniClip{display:grid;grid-template-columns:minmax(0,1fr) 45px 28px 28px;gap:6px;align-items:center;min-height:32px;border-top:1px solid #1d293c;padding:4px 5px}.historyMiniClip:first-of-type{border-top:0}.historyMiniClipInfo{min-width:0}.historyMiniClipInfo b{display:block;color:#dfe6f2;font-size:8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.historyMiniClipInfo small{display:block;margin-top:2px;color:#65738a;font-size:7px}
      .historyMiniClipDuration{justify-self:end;border:1px solid #36445e;border-radius:999px;padding:3px 5px;color:#f4c665;background:#101827;font-size:7px;font-weight:900}.historyMiniClip button{width:26px;height:26px;border:1px solid #d4a24c;border-radius:6px;background:rgba(212,162,76,.08);color:#d4a24c;cursor:pointer}.historyMiniClip .miniFavorite,.historyActionButtons .hadd{font-size:17px;line-height:1;background:transparent;color:#d4a24c;border:1px solid #596278}.historyMiniClip .miniFavorite.favorite,.historyActionButtons .hadd.favorite{border-color:#d4a24c;color:#d4a24c;background:rgba(212,162,76,.10)}

      .compactVideoBtn { min-width: 34px; height: 30px; padding: 0 8px !important; border-radius: 8px !important; font-size: 11px !important; }
      .detacherRow .trackpadHint { margin-right: 2px; }
      .analysisResizeRow { flex:0 0 auto; display:flex; align-items:center; justify-content:center; gap:9px; padding:6px 12px 2px; color:#9eabc0; font-size:9px; font-weight:900; }
      .analysisResizeRow input[type='range'] { width:min(320px,42vw); accent-color:var(--gold); cursor:ns-resize; }
      .analysisResizeRow span:last-child { min-width:42px; text-align:right; color:var(--gold); }

      .timelinePull { position: fixed; left: 50%; bottom: 12px; transform: translateX(-50%); z-index: 1001; border: 1px solid rgba(212,162,76,.65); background: rgba(10,13,25,.96); color: var(--gold); border-radius: 999px; height: 28px; padding: 0 16px; font-size: 12px; font-weight: 950; cursor: pointer; box-shadow: 0 8px 22px rgba(0,0,0,.35); }
      .timelinePull.open { bottom: 356px; }
      .live-strip.timelineOnly { position: fixed; left: 10px; right: 10px; bottom: 8px; z-index: 1000; height: 340px; margin: 0; box-shadow: 0 -18px 40px rgba(0,0,0,.35); animation: slideTimeline .18s ease-out; }
      @keyframes slideTimeline { from { transform: translateY(105%); opacity: .4; } to { transform: translateY(0); opacity: 1; } }
      .floatingPanel { position: fixed; z-index: 1200; right: 14px; top: 88px; width: min(620px, calc(100vw - 28px)); max-height: calc(100vh - 120px); background: rgba(13,17,31,.98); border: 1px solid var(--border); border-radius: 16px; box-shadow: 0 24px 70px rgba(0,0,0,.45); overflow: hidden; display: flex; flex-direction: column; }
      .historyPanel { width: min(840px, calc(100vw - 28px)); }
      .montagePanel { width: min(760px, calc(100vw - 28px)); }
      .historyShortcutEditor { margin: 0 0 12px; padding: 11px; border: 1px solid #29364d; border-radius: 11px; background: #0b1322; }
      .historyShortcutTitle { display:flex; justify-content:space-between; align-items:center; gap:12px; margin-bottom:9px; }
      .historyShortcutTitle b,.historyShortcutTitle span { display:block; }
      .historyShortcutTitle b { color:#fff; font-size:11px; }
      .historyShortcutTitle span { color:#7f8ca3; font-size:9px; margin-top:3px; }
      .historyShortcutTitle button { border:1px solid var(--gold); border-radius:8px; background:rgba(212,162,76,.1); color:var(--gold); padding:7px 10px; font-size:9px; font-weight:900; cursor:pointer; }
      .historyShortcutGrid { display:grid; grid-template-columns:repeat(auto-fill,minmax(180px,1fr)); gap:7px; }
      .historyShortcutItem { display:grid; grid-template-columns:38px minmax(0,1fr) 28px; gap:6px; align-items:center; }
      .historyShortcutItem input { height:34px; border:1px solid #303c54; border-radius:8px; background:#111b2d; color:#fff; padding:0 8px; font-size:10px; font-weight:800; }
      .historyShortcutItem .historyShortcutKey { padding:0; text-align:center; border-color:var(--gold); color:var(--gold); font-weight:950; text-transform:uppercase; }
      .historyShortcutItem button { width:28px; height:28px; border:0; border-radius:7px; background:var(--bordeaux); color:#fff; font-weight:950; cursor:pointer; }
      .floatingHead { height: 44px; padding: 0 14px; display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid var(--border); color: #fff; }
      .floatingHead button { border: 1px solid var(--border); background: rgba(255,255,255,.06); color: #fff; width: 28px; height: 28px; border-radius: 9px; cursor: pointer; }
      .floatingBody { flex: 1; min-height: 0; overflow: auto; padding: 10px; }
      @media (max-width: 1200px) {
        .live3 { grid-template-columns: 1fr; overflow: auto; }
        .h-c.compactScore { min-width: 360px; grid-template-columns: 70px 58px 100px 74px 70px; }
      }

      /* PATCH UNIQUE · joueurs sous shot chart en tableau compact */
      .compactPlayerTable {
        display: grid !important;
        gap: 10px !important;
        padding: 10px !important;
        border-radius: 16px !important;
        background: rgba(255,255,255,.045) !important;
        border: 1px solid rgba(255,255,255,.10) !important;
      }
      .playerTableSection {
        display: grid;
        gap: 5px;
        min-width: 0;
      }
      .playerTableTitle {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        color: var(--gold);
        font-size: 11px;
        font-weight: 950;
        text-transform: uppercase;
        letter-spacing: .06em;
      }
      .benchTitle { color: rgba(255,255,255,.78); }
      .playerTableHead,
      .playerTableRow {
        display: grid;
        grid-template-columns: 34px minmax(0, 1fr) 44px 78px;
        align-items: center;
        gap: 7px;
      }
      .playerTableHead {
        padding: 0 8px;
        color: rgba(255,255,255,.45);
        font-size: 9px;
        font-weight: 900;
        text-transform: uppercase;
        letter-spacing: .05em;
      }
      .playerTableRow {
        width: 100%;
        min-height: 32px;
        padding: 5px 8px;
        border-radius: 10px;
        border: 1px solid rgba(255,255,255,.09);
        background: rgba(6,10,22,.62);
        color: #fff;
        cursor: pointer;
        text-align: left;
      }
      .playerTableRow:hover,
      .playerTableRow.active,
      .playerTableRow.sel {
        border-color: rgba(212,162,76,.75);
        background: rgba(212,162,76,.14);
      }
      .playerTableRow.swap { outline: 1px dashed rgba(212,162,76,.8); }
      .playerTableRow.bench { opacity: .88; }
      .ptNum {
        color: var(--gold);
        font-size: 13px;
        font-weight: 950;
        text-align: center;
      }
      .ptName {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-size: 11px;
        font-weight: 850;
      }
      .ptPts {
        font-size: 12px;
        font-weight: 950;
        text-align: right;
      }
      .ptFouls .fdots {
        display: flex;
        justify-content: flex-end;
        gap: 3px;
        margin: 0;
      }
      .ptFouls .fdot,
      .ptFouls .dot {
        width: 9px;
        height: 9px;
        border-radius: 999px;
      }
      .tableSwap {
        width: 32px;
        height: 24px;
        border-radius: 9px;
        border: 1px solid rgba(212,162,76,.42);
        background: rgba(212,162,76,.10);
        color: var(--gold);
        font-weight: 950;
        cursor: pointer;
      }
      .tableSwap.on {
        background: rgba(212,162,76,.24);
        border-color: var(--gold);
      }

      /* Pick lié : compact, lisible, mêmes joueurs sur une seule carte. */
      .pickLinkedBlock{display:flex;flex-direction:column;gap:8px;margin-top:10px}
      .pickLinkedRow{display:grid;grid-template-columns:132px minmax(0,1fr);align-items:center;gap:10px;padding:10px 12px;border:1px solid rgba(255,255,255,.09);border-radius:12px;background:rgba(255,255,255,.035)}
      .pickLinkedLabel{display:flex;flex-direction:column;gap:2px}.pickLinkedLabel b{font-size:12px}.pickLinkedLabel span{font-size:10px;opacity:.58}
      .pickMiniPlayers{display:flex;align-items:center;gap:7px;flex-wrap:wrap}.pickMiniPlayer{width:38px;height:38px;padding:0;border:2px solid transparent;border-radius:50%;background:transparent;cursor:pointer;display:grid;place-items:center;transition:.15s ease}.pickMiniPlayer:hover{transform:translateY(-1px)}.pickMiniPlayer.active{border-color:var(--gold);box-shadow:0 0 0 2px rgba(212,162,76,.15)}.pickMiniPlayer:disabled{opacity:.22;cursor:not-allowed}.pickMiniPlayer .av.pickMiniAvatar{width:30px;height:30px;min-width:30px;border-radius:50%;font-size:10px;margin:0;object-fit:cover}
      .pickCoverageChoices{display:flex;gap:6px;flex-wrap:wrap}.pickCompactChoice{min-height:32px;padding:6px 10px;border:1px solid rgba(255,255,255,.12);border-radius:9px;background:rgba(255,255,255,.045);font-size:11px;font-weight:800;cursor:pointer}.pickCompactChoice:hover{border-color:rgba(212,162,76,.55)}.pickCompactChoice.active{background:var(--gold);color:#111;border-color:var(--gold)}.pickCompactChoice.skip{opacity:.72}.pickActorRow.disabled{opacity:.45;pointer-events:none}
      .actionEvaluation.underVideo{margin:8px 0 0;min-height:42px;padding:7px 9px;border-radius:10px;display:flex;align-items:center;justify-content:space-between;gap:8px}.actionEvaluation.underVideo .actionEvaluationLabel strong{font-size:11px}.actionEvaluation.underVideo .actionEvaluationLabel span{font-size:9px}.actionEvaluation.underVideo .actionEvaluationBtn{width:32px;height:30px;min-width:32px}

      /* V3 · commandes compactes et lisibles */
      .lc-body .grid.c3{gap:7px;grid-template-columns:repeat(2,minmax(0,1fr))}
      .lc-body .bt{min-height:58px;height:auto;padding:10px 12px;border:1px solid rgba(255,255,255,.10)!important;border-radius:11px!important;background:#171e31!important;color:#f5f7fb!important;box-shadow:none!important;flex-direction:row;justify-content:flex-start;gap:9px}
      .lc-body .bt:hover{background:#1d263b!important;border-color:rgba(212,162,76,.55)!important}
      .lc-body .bt.active{background:linear-gradient(180deg,var(--bordeaux2),var(--bordeaux))!important;border-color:var(--bordeaux2)!important;color:#fff!important}
      .lc-body .bt .ic{font-size:20px!important;min-width:24px}.lc-body .bt .lbl{font-size:13px!important;text-align:left!important}
      .technicalUnderQualification{margin:7px 0 2px;position:relative}
      .technicalQuickBtn{width:100%;display:flex;align-items:center;gap:9px;padding:8px 10px;border:1px solid rgba(174,107,255,.38);border-radius:10px;background:rgba(115,70,180,.10);color:#f5f7fb;cursor:pointer;text-align:left}
      .technicalQuickBtn:hover,.technicalQuickBtn.on{border-color:#b77cff;background:rgba(115,70,180,.18)}
      .technicalQuickIcon{width:26px;height:26px;border-radius:8px;display:grid;place-items:center;background:rgba(174,107,255,.20);color:#d9b8ff;font-weight:950}
      .technicalQuickBtn>span:last-child{display:flex;flex-direction:column;gap:1px}.technicalQuickBtn b{font-size:11px}.technicalQuickBtn small{font-size:9px;color:var(--mut)}
      .technicalQuickChoices{display:grid;grid-template-columns:1fr 1fr auto;gap:6px;margin-top:6px;padding:7px;border:1px solid rgba(174,107,255,.25);border-radius:10px;background:#101729}
      .technicalQuickChoices button{min-height:32px;padding:6px 8px;border:1px solid rgba(255,255,255,.12);border-radius:8px;background:#171e31;color:#fff;font-size:10px;font-weight:900;cursor:pointer}
      .technicalQuickChoices button:hover{border-color:#b77cff}

      /* V6 · aucun pavé blanc dans les boutons de codage */
      .lc-body .bt,.lc-body .bt *{color:inherit}
      .lc-body .bt .ic,.lc-body .bt .lbl,.lc-body .bt .lbl *{background:transparent!important;box-shadow:none!important}
      .lc-body .bt{appearance:none!important;-webkit-appearance:none!important}
      .lc-body .bt:focus,.lc-body .bt:focus-visible{outline:none!important;background:#1d263b!important}
      .lc-body .bt.active:focus,.lc-body .bt.active:focus-visible{background:linear-gradient(180deg,var(--bordeaux2),var(--bordeaux))!important}

      /* V6 · Pick lié responsive et plus propre */
      .pickLinkedBlock{width:100%;max-width:100%;gap:7px}
      .pickLinkedRow{grid-template-columns:minmax(92px,28%) minmax(0,1fr);padding:9px 10px;gap:8px}
      .pickMiniPlayers{gap:clamp(5px,1vw,9px);flex-wrap:nowrap;overflow-x:auto;padding:2px 0}
      .pickMiniPlayer{width:clamp(34px,3.2vw,42px);height:clamp(34px,3.2vw,42px);min-width:clamp(34px,3.2vw,42px)}
      .pickMiniPlayer .av.pickMiniAvatar{width:clamp(28px,2.7vw,34px);height:clamp(28px,2.7vw,34px);min-width:clamp(28px,2.7vw,34px)}
      .pickCompactChoice,.pickCompactChoice.skip{color:#fff!important;background:#171e31!important;border-color:#35415a!important;opacity:1}
      .pickCompactChoice:hover{background:#202a40!important;border-color:rgba(212,162,76,.65)!important}
      .pickCompactChoice.active{background:var(--bordeaux)!important;border-color:var(--bordeaux2)!important;color:#fff!important}
      .pickActorRow.disabled{opacity:.48}
      @media (max-width:1100px){.pickLinkedRow{grid-template-columns:1fr}.pickLinkedLabel{margin-bottom:2px}.pickCoverageChoices{gap:5px}.pickCompactChoice{padding:6px 8px}}

        .pickResultActions{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin:6px 0 12px}
        .pickResultActions .resultActionBtn{min-height:44px!important;padding:8px 10px!important;background:#171f31!important;color:#fff!important;border:1px solid #303b53!important;border-radius:10px!important;font-size:12px!important;font-weight:800!important;box-shadow:none!important}
        .pickResultActions .resultActionBtn:hover{background:#202a40!important;border-color:#d39a2c!important}
        .pickResultDivider{display:flex;align-items:center;gap:8px;margin:10px 0 6px;color:#8f99ad;font-size:10px;font-weight:900;letter-spacing:.12em}
        .pickResultDivider:before,.pickResultDivider:after{content:'';height:1px;background:#293247;flex:1}
        @media(max-width:1180px){.pickResultActions{grid-template-columns:repeat(2,minmax(0,1fr))}}

        /* Correctif ciblé panneau de codage : contenu fluide sans modifier les parcours. */
        .lc-body,
        .lc-body > *,
        .lc-body .grid,
        .lc-body .grid > *,
        .resultMainGrid,
        .resultMainGrid > *,
        .resultAllActionsGrid,
        .resultAllActionsGrid > *,
        .pickResultActions,
        .pickResultActions > *,
        .technicalUnderQualification,
        .technicalQuickChoices,
        .pickLinkedBlock,
        .pickLinkedRow,
        .pickLinkedRow > * { min-width:0; }

        .lc-body { height:auto; overflow-y:auto; overflow-x:hidden; }
        .lc-body .grid { width:100%; height:auto; }
        .lc-body .bt,
        .lc-body .chip,
        .lc-body .res,
        .resultActionBtn,
        .technicalQuickBtn,
        .technicalQuickChoices button,
        .pickCompactChoice { height:auto; max-width:100%; white-space:normal; line-height:1.25; overflow-wrap:anywhere; }
        .lc-body .bt .lbl,
        .technicalQuickBtn > span:last-child,
        .technicalQuickBtn b,
        .technicalQuickBtn small { min-width:0; white-space:normal; line-height:1.25; overflow-wrap:anywhere; }
        .resultAllActionsGrid,
        .pickResultActions { width:100%; align-items:stretch; }
        .technicalQuickChoices { grid-template-columns:repeat(2,minmax(0,1fr)); height:auto; }
        .technicalQuickChoices button:last-child { grid-column:1 / -1; }
        .actionEvaluation { flex-wrap:wrap; height:auto; }
        .actionEvaluationLabel span { white-space:normal; line-height:1.25; overflow-wrap:anywhere; }
        .actionEvaluationButtons { flex-wrap:wrap; }

        /* Même hauteur pour les choix de codage, adaptée à l’espace vertical. */
        .lc-body { --coding-choice-height: 58px; }
        @media (max-height: 900px) {
          .lc-body { --coding-choice-height: 52px; }
        }
        .lc-body .bt,
        .lc-body .chip,
        .lc-body .res,
        .lc-body .segb,
        .lc-body .resultActionBtn,
        .lc-body .foulOutcomeGrid .chip,
        .lc-body .pickResultActions .resultActionBtn,
        .lc-body .pickCompactChoice,
        .lc-body .technicalQuickBtn,
        .lc-body .technicalQuickChoices button {
          height:var(--coding-choice-height) !important;
          min-height:var(--coding-choice-height) !important;
          max-height:var(--coding-choice-height) !important;
          box-sizing:border-box;
          display:flex;
          align-items:center;
          justify-content:center;
          padding:8px 10px !important;
          line-height:1.15 !important;
        }
        .lc-body .bt { justify-content:flex-start; }
        .lc-body .bt .lbl,
        .lc-body .chip,
        .lc-body .res,
        .lc-body .resultActionBtn,
        .lc-body .pickCompactChoice,
        .lc-body .technicalQuickChoices button {
          overflow-wrap:normal;
          word-break:normal;
        }
        /* Les grilles de structure contiennent aussi des libellés/sections :
           on n'impose la hauteur qu'aux grilles composées uniquement de boutons. */
        .resultAllActionsGrid,
        .pickResultActions,
        .foulOutcomeGrid { align-items:stretch; grid-auto-rows:var(--coding-choice-height); }
        .lc-body .grid { align-items:stretch; }

        /* Let labels and their controls take their natural height in the scrollable panel. */
        .lc-body .resultStage {
          flex: 0 0 auto;
          min-width: 0;
          display: grid;
          gap: 7px;
          align-content: start;
        }
        .resultStage .sublbl,
        .resultStage .resultSectionLabel {
          margin: 6px 0 0 !important;
          line-height: 1.3;
          font-weight: 750;
          color: #b4bfd3;
        }
        .resultStage .resultAllActionsGrid,
        .resultStage .pickResultActions,
        .resultStage .foulOutcomeGrid { grid-auto-rows: auto; }
        .lc-body .resultStage :is(.chip, .res, .segb, .resultActionBtn) {
          height: var(--coding-choice-height) !important;
          min-height: var(--coding-choice-height) !important;
          max-height: var(--coding-choice-height) !important;
          margin-bottom: 0;
          text-align: center;
          white-space: normal;
          overflow-wrap: anywhere;
        }
        .lc-body .bt:has(> .ic + .lbl) {
          container-type: inline-size;
          display: grid;
          grid-template: minmax(0, 1fr) / min(15%, 22px) minmax(0, 1fr) min(15%, 22px);
          column-gap: 3px;
          place-items: center;
          justify-content: stretch;
        }
        .lc-body .bt:has(> .ic + .lbl) > .ic {
          grid-area: 1 / 1;
          min-width: 0;
          font-size: clamp(10px, 12cqi, 18px) !important;
        }
        .lc-body .bt:has(> .ic + .lbl) > .lbl {
          grid-area: 1 / 2;
          min-width: 0;
          font-size: clamp(10px, 10cqi, 14px) !important;
          text-align: center !important;
          color: inherit !important;
          overflow-wrap: anywhere;
        }
        .lc-body .bt:has(> .ic + .lbl) > .lbl:is([data-label-size="md"], [data-label-size="sm"]) {
          font-size: clamp(9px, 9cqi, 13px) !important;
        }
        .lc-body .bt:has(> .ic + .lbl) > .lbl[data-label-size="xs"] {
          font-size: clamp(9px, 8cqi, 12px) !important;
        }
        .box-evaluation-groups { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 12px; }
        .box-evaluation-groups button { padding: 6px 10px; cursor: pointer; }
        .box-evaluation-groups button:disabled { opacity: .55; cursor: default; }
        .historyTag.evaluation-positive { background: #123623; color: #abf5c5; border-color: #398b58; }
        .historyTag.evaluation-negative { background: #462027; color: #ffc2c8; border-color: #b45c65; }

        .live3 > .lc { min-width: 0; }
        .lc-code { container-type: inline-size; }
        @container (min-width: 430px) {
          .lc-body .systemChoiceLayout:not(.offensiveSystemGrid) .grid {
            grid-template-columns: repeat(3, minmax(0, 1fr));
          }
        }
        .lc-body .offensiveSystemGrid > .grid {
          grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
        }
        @media (max-height: 900px) {
          .lc-body .systemChoiceLayout { gap: 6px; }
          .lc-body .systemChoiceLayout .grid { gap: 5px; }
          .lc-body .systemChoiceLayout .bt {
            padding: 5px 7px !important;
          }
        }
        .lc-right .scZone .sc {
          margin-inline: auto;
          box-sizing: border-box;
          padding: 4px;
        }
        .lc-right .scZone .sc-svg { height: auto; max-width: 100%; }

        @media(max-width:760px){
          .resultAllActionsGrid,
          .pickResultActions,
          .resultMainGrid.grid.c2,
          .lc-body .grid.c2,
          .lc-body .grid.c3 { grid-template-columns:1fr; }
          .technicalQuickChoices { grid-template-columns:1fr; }
          .technicalQuickChoices button:last-child { grid-column:auto; }
        }
        .liveCompactNav, .h-c.compactScore.compactOnly { display: none; }
        @media (max-width: 1024px) {
          .ps-root > .h {
            display: flex;
            flex: 0 0 auto;
            flex-wrap: wrap;
            min-height: 0;
          }
          .ps-root > .h .h-l, .ps-root > .h .h-r { flex-wrap: wrap; }
          .ps-root > .h .h-l { flex: 1 1 180px; }
          .ps-root > .h .h-c.compactScore {
            min-width: 0;
            flex: 1 0 100%;
            order: 1;
            grid-template-columns: minmax(0, 1fr) auto auto auto minmax(0, 1fr);
            gap: 4px;
          }
          .ps-root > .h .h-c.compactScore.compactOnly { display: grid; }
          .compactScore .team { min-width: 0; }
          .compactScore .team span { overflow-wrap: anywhere; white-space: normal; font-size: 10px; }
          .compactScore .team .logo { display: none; }
          .compactScore .score { min-width: 30px; font-size: 18px; }
          .compactScore .clockbox { min-width: 94px; padding-inline: 3px; }
          .ps-root > .qstrip { flex: 0 0 auto; height: auto; flex-wrap: wrap; gap: 4px; }
          .ps-root > .qstrip .foulbox::after { display: none; }
          .liveCompactNav { display: flex; flex: 0 0 auto; gap: 6px; padding: 5px 10px; }
          .liveCompactNav button {
            flex: 1 1 0;
            min-width: 0;
            min-height: 44px;
            padding: 4px;
            border: 1px solid var(--border);
            border-radius: 8px;
            background: var(--panel);
            color: var(--txt);
            font-size: 12px;
            font-weight: 800;
          }
          .liveCompactNav button[aria-pressed="true"] { background: var(--bordeaux); border-color: var(--gold); color: #fff; }
          .ps-root > .live3 {
            display: flex;
            flex-direction: column;
            overflow: auto;
            padding-top: 3px;
          }
          .live3 > .panelResizeHandle, .live3 > .lc:not(.mshow) { display: none; }
          .live3 > .lc.mshow { display: flex; flex: 0 0 auto; min-width: 0; overflow: visible; }
          .live3 > .lc.courtPickFirst { order: -1; }
          .live3 .lc-body { overflow: visible; }
          .live3 .vmcTop { grid-template-columns: minmax(0, 1fr) minmax(80px, 35%) minmax(0, 1fr); gap: 5px; }
          .live3 .vmcTeam b { overflow-wrap: anywhere; }
          .live3 .videoSlot.big { min-height: 0; height: auto; aspect-ratio: 16 / 9; max-height: 56dvh; }
        }

    `}
</style>
  );
}
