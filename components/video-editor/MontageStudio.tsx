"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type SetStateAction } from "react";
import { loadMontageLibrary, matchMontageSync, hasMontageBounds, synchronizeMontageAction, type MontageAction, type MontageMatch } from "@/lib/montage/multi-match-data";
import { fingerprintVideo } from "@/lib/local-match-project";
import { MONTAGE_INCOMING_EVENT, incomingMontageKey, readIncomingClips, markIncomingReceived, type IncomingMontageClip } from "@/lib/montage/incoming-clips";
import { enforceTimelineSequence, montageItemDuration, montageTrack } from "@/lib/montage/timeline-sequence";
import tacticalStyles from "./TacticalMontage.module.css";
import { montageTransitions, transitionProgress, type MontageTransition } from "@/lib/montage/transition";
import { tacticalDrawingPath } from "@/lib/montage/drawing-path";
import MontageComparison from "./MontageComparison";
import { rollMontageCut, slipMontageClip } from "@/lib/montage/tactical-edit";
import ClipThumbnail from "@/components/video-editor/ClipThumbnail";
import { saveReceivedClipReference, RECEIVED_PLAYLIST_NAME } from "@/lib/montage/received-playlist";
import { montageDraftKey, readMontageDraft, writeMontageDraft, discardMontageDraft, type MontageDraft } from "@/lib/montage/draft-store";
import { saveMontageAtomically } from "@/lib/montage/save-timeline";
import { useLivestatTags } from "@/lib/livestat-tags";
import { getLocalMatchVideo, getLocalMatchVideoUrl, setLocalMatchVideo } from "@/lib/local-video-registry";
import useLocalMatchVideoVersion from "@/hooks/useLocalMatchVideoVersion";
import { exportTimelineLocally, downloadLocalExport, shareLocalExport, type LocalExportResult, type LocalExportOverlay, type LocalExportSource } from "@/lib/local-montage-export";
import LocalMatchVideoButton from "@/components/video/LocalMatchVideoButton";
import { requestVideoFromOpenTabs } from "@/lib/video/local-video-bridge";
import { restoreMatchVideoForClip } from "@/lib/video/match-video-resolver";
import { createClient } from "@/lib/supabase/client";

type TeamRow = { id: string; name: string };

type MatchRow = MontageMatch;

type ActionRow = MontageAction;

type MontageRow = {
  id: string;
  team_id: string | null;
  player_id: string | null;
  match_id: string | null;
  title: string | null;
  type: string | null;
  coach_note?: string | null;
  description?: string | null;
  project_clips?: ProjectClip[] | null;
  status?: string | null;
  export_url?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
};

type Drawing = {
  id: string;
  kind: "arrow" | "line" | "circle" | "zone" | "freehand" | "text" | "tracker" | "curve" | "pass" | "dribble" | "halo";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  width: number;
  text?: string;
  points?: Array<{ x: number; y: number }>;
  fillOpacity?: number;
  start: number;
  end: number;
};

type MontageItemType = "clip" | "title" | "text" | "image" | "freeze" | "audio";

type MontageItem = {
  id?: string;
  montage_id?: string;
  action_id: string;
  sort_order: number;
  item_type: MontageItemType;
  title: string;
  note: string;
  clip_start: number;
  clip_end: number;
  duration?: number;
  image_url?: string;
  freeze_time: number | null;
  freeze_duration: number | null;
  annotations: Drawing[];
  saved_editor_state?: Record<string, unknown>;
  action?: ActionRow;
  track?: "video" | "overlay" | "audio";
  timeline_start?: number;
  asset_url?: string;
  volume?: number;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  rotation?: number;
  opacity?: number;
  fontSize?: number;
  fontFamily?: string;
  fontWeight?: number;
  textAlign?: "left" | "center" | "right";
  background?: string;
  locked?: boolean;
  hidden?: boolean;
  playbackRate?: number;
  repeatCount?: number;
  transition?: MontageTransition;
  transitionDuration?: number;
  instanceId?: string;
  linkedClipId?: string;
  linkedOffset?: number;
  color?: string;
  fadeIn?: number;
  fadeOut?: number;
  voice?: boolean;
  waveform?: number[];
};

type ProjectClip = { actionId: string; title: string; start: number; end: number; sourceName?: string };
type DraftSnapshot = { projectClips?: ProjectClip[]; items: Omit<MontageItem, 'action'>[]; title: string; note: string; playerId: string };

type Props = {
  initialTeamId?: string;
  initialPlayerId?: string;
  initialMontageId?: string;
  onClose?: () => void;
  embedded?: boolean;
};

type LibraryView = "project" | "received" | "all" | "favorites" | "playlists" | "players" | "systems";
type ClipTheme = { id: string; name: string; actionIds: string[] };
type PlayerRow = { id: string; name: string | null; first_name?: string | null; last_name?: string | null; jersey_number?: number | null };



const TF_LABELS: Record<string, string> = {
  "fast-break": "Fast Break",
  transition: "Transition",
  "jeu-place": "Jeu placé",
  "pick-side": "Pick Side",
  "pick-top": "Pick Top",
  "pick_non_porteur": "Écran non porteur",
  "pick-non-porteur": "Écran non porteur",
  "hand-off": "Hand Off",
  "one_vs_one": "1v1",
  "1v1": "1v1",
  "drive-kick": "Drive & Kick",
  "jeu-sans-ballon": "Jeu sans ballon",
  "off-rebound": "Rebond offensif",
};

const numberValue = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

const uid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

function tfLabel(value: string | null) {
  const key = String(value || "");
  return TF_LABELS[key] || key.replace(/[-_]+/g, " ") || "Action";
}

function actionLabel(action: ActionRow, label = tfLabel) {
  const result =
    action.action_type === "tir"
      ? action.shot_result === "made"
        ? "Tir marqué"
        : "Tir manqué"
      : action.action_type || "Action";

  return [action.temps_fort ? label(action.temps_fort) : "", action.action_type === "tir" ? result : label(result)].filter(Boolean).join(" · ");
}

function actionSub(action: ActionRow, matches: Map<string, MatchRow>) {
  const match = matches.get(String(action.match_id || ""));
  const period =
    action.quarter == null
      ? ""
      : action.quarter <= 4
        ? `Q${action.quarter}`
        : `OT${action.quarter - 4}`;

  return [
    match?.opponent ? `vs ${match.opponent}` : "",
    period,
    action.clock || "",
    action.context || "",
  ]
    .filter(Boolean)
    .join(" · ");
}

function actionVideoUrl(action: ActionRow | undefined, matches: Map<string, MatchRow>) {
  if (!action) return "";
  const matchId = String(action.match_id || "");
  const local = matchId ? getLocalMatchVideoUrl(matchId) : null;
  if (local) return local;
  const match = matches.get(matchId);
  const source = String(match?.video_url || match?.youtube_url || "");
  return /(?:youtube\.com|youtu\.be)\//i.test(source) ? "" : source;
}

function formatClipTime(value: number) {
  const safe = Math.max(0, Number.isFinite(value) ? value : 0);
  const minutes = Math.floor(safe / 60);
  const seconds = safe - minutes * 60;
  return `${String(minutes).padStart(2, "0")}:${seconds.toFixed(1).padStart(4, "0")}`;
}

// Older clip references could store coding-clock bounds instead of media positions.
function resolveStoredClipBounds(action: ActionRow, start?: number | null, end?: number | null) {
  const rawStart = action.clip_start ?? action.video_time;
  const rawEnd = action.clip_end;
  const matchesRawBounds = start != null && end != null && rawStart != null && rawEnd != null
    && Math.abs(start - rawStart) < 0.001 && Math.abs(end - rawEnd) < 0.001;
  if (matchesRawBounds && hasMontageBounds(action)) {
    return { resolved_clip_start: action.resolved_clip_start, resolved_clip_end: action.resolved_clip_end };
  }
  return {
    resolved_clip_start: start ?? action.resolved_clip_start,
    resolved_clip_end: end ?? action.resolved_clip_end,
  };
}

function clipStart(action: ActionRow) {
  return numberValue(
    action.resolved_clip_start ?? action.edited_clip_start ?? action.clip_start ?? action.video_time ?? 0,
  );
}

function clipEnd(action: ActionRow) {
  const start = clipStart(action);
  const raw = numberValue(action.resolved_clip_end ?? action.edited_clip_end ?? action.clip_end);
  return raw > start ? raw : start;
}

function draftFingerprint(items: MontageItem[], title: string, note: string, playerId: string, projectClips: ProjectClip[] = []) {
  return JSON.stringify({ items: items.map(({ action, ...item }) => item), title, note, playerId, ...(projectClips.length ? { projectClips } : {}) });
}

export default function MontageStudio({
  initialTeamId = "",
  initialPlayerId = "",
  initialMontageId = "",
  onClose,
  embedded = false,
}: Props) {
  const localVideoVersion = useLocalMatchVideoVersion();
  const supabase = useMemo(() => createClient(), []);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragOrigin = useRef<{ x: number; y: number } | null>(null);
  const freehandPointsRef = useRef<Array<{ x: number; y: number }>>([]);
  const dragIndex = useRef<number | null>(null);

  const [teams, setTeams] = useState<TeamRow[]>([]);
  const [teamId, setTeamId] = useState(initialTeamId);
  const [playerId, setPlayerId] = useState(initialPlayerId);
  const [assignedPlayerId, setAssignedPlayerId] = useState(initialPlayerId);
  const [matches, setMatches] = useState<MatchRow[]>([]);
  const [actions, setActions] = useState<ActionRow[]>([]);
  const [montages, setMontages] = useState<MontageRow[]>([]);
  const [montageId, setMontageId] = useState(initialMontageId);
  const [title, setTitle] = useState("Nouveau montage");
  const [coachNote, setCoachNote] = useState("");
  const [trimDraft, setTrimDraft] = useState<{ id: string; start: number; end: number } | null>(null);
  const [chosenClips, setChosenClips] = useState<ActionRow[]>([]);
  const [sourceTrims, setSourceTrims] = useState<Record<string, { resolved_clip_start: number; resolved_clip_end: number }>>({});
  const [projectClips, setProjectClips] = useState<ProjectClip[]>([]);
  useEffect(() => { setChosenClips([]); setSourceTrims({}); setChosenPreview(null); }, [teamId]);
  const [previewMode, setPreviewMode] = useState<"single" | "loop" | "continuous">("single");
  const [clipQuarter, setClipQuarter] = useState("");
  const matchFilters = useRef(new Map<string, { search: string; filter: typeof filter; quarter: string; action: string; player: string; system: string; context: string; position: number; limit: number }>());
  const restoredMatchView = useRef<{ position: number; limit: number } | null>(null);
  const clipList = useRef<HTMLDivElement>(null);
  const [items, setItemsState] = useState<MontageItem[]>([]);
  const setItems = useCallback((update: SetStateAction<MontageItem[]>) => {
    setItemsState(current => enforceTimelineSequence(typeof update === "function" ? update(current) : update));
    setSaveState("idle");
  }, []);
  const loadedKeyRef = useRef<string | null>(null);
  const montageVersionRef = useRef<string | null>(null);
  const newMontageIdRef = useRef<string | null>(null);
  const saveBusyRef = useRef(false);
  const savedFingerprintRef = useRef("");
  const failedFingerprintRef = useRef("");
  const [editorReady, setEditorReady] = useState(false);
  const [libraryError, setLibraryError] = useState("");
  const tags = useLivestatTags(teamId);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [filter, setFilter] = useState<"all" | "made" | "missed" | "video">("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [toast, setToast] = useState("");
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [failedVideos, setFailedVideos] = useState<string[]>([]);
  const [historyAvailability, setHistoryAvailability] = useState({ undo: false, redo: false });
  const [panelTab, setPanelTab] = useState<"clips" | "playlists" | "settings">("clips");
  const [advancedView, setAdvancedView] = useState(true);
  const [compactLayout, setCompactLayout] = useState(true);
  const studioRef = useRef<HTMLDivElement>(null);
  const [compactPanel, setCompactPanel] = useState<'player' | 'library'>('player');
  const [comparisonIndex, setComparisonIndex] = useState<number | null>(null);
  const [replaceIndex, setReplaceIndex] = useState<number | null>(null);
  const [freezeReplay, setFreezeReplay] = useState(false);
  const [loopProjection, setLoopProjection] = useState(false);
  const projectionLoop = useRef<number | null>(null);
  const voiceRecorder = useRef<MediaRecorder | null>(null);
  const [recordingVoice, setRecordingVoice] = useState(false);
  const transitionFrame = useRef<HTMLCanvasElement>(null);
  const sourceDurations = useRef(new Map<string, number>());
  const filmRef = useRef<HTMLDivElement>(null);
  const exportRef = useRef<HTMLButtonElement>(null);
  const [toolTab, setToolTab] = useState<"edit" | "draw" | "titles" | "transitions" | "audio">("edit");
  const [titleDraft, setTitleDraft] = useState("");
  const [titlePlacement, setTitlePlacement] = useState<"overlay" | "video">("overlay");
  const [titleTarget, setTitleTarget] = useState("");
  const [titleStyle, setTitleStyle] = useState<"center" | "lower-third" | "chapter" | "score" | "credits">("center");
  const [drawMode, setDrawMode] = useState<Drawing["kind"]>("arrow");
  const [drawColor, setDrawColor] = useState("#ffd34d");
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [recipient, setRecipient] = useState("");
  const [exportUrl, setExportUrl] = useState("");
  const [libraryView, setLibraryView] = useState<LibraryView>("all");
  const [favoriteActionIds, setFavoriteActionIds] = useState<string[]>([]);
  const [themes, setThemes] = useState<ClipTheme[]>([]);
  const [clipPreviewIndex, setPreviewIndex] = useState<number | null>(null);
  const [chosenPreview, setChosenPreview] = useState<ActionRow | null>(null);
  const hoverTimer = useRef<number | null>(null);
  const cancelClipHover = () => {
    if (hoverTimer.current !== null) window.clearTimeout(hoverTimer.current);
    hoverTimer.current = null;
  };
  useEffect(() => cancelClipHover, []);
  const setClipPreviewIndex = (index: SetStateAction<number | null>) => {
    cancelClipHover();
    setChosenPreview(null);
    setPreviewIndex(index);
  };
  const hoverClip = (event: React.PointerEvent, show: () => void) => {
    if (event.pointerType !== "mouse" || trimDraft) return;
    cancelClipHover();
    hoverTimer.current = window.setTimeout(() => {
      hoverTimer.current = null;
      show();
    }, 240);
  };
  const [clipPreviewPlaying, setClipPreviewPlaying] = useState(false);
  const [timelineZoom, setTimelineZoom] = useState(1);
  const [designUploading, setDesignUploading] = useState(false);
  const clipPreviewVideoRef = useRef<HTMLVideoElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const [players, setPlayers] = useState<PlayerRow[]>([]);
  const playerNames = useMemo(() => new Map(players.map((player) => [String(player.id), player.name])), [players]);
  const clipLabel = (action: ActionRow) => action.clip_title || [playerNames.get(String(action.player_id ?? "")), actionLabel(action, key => tags.label(key))].filter(Boolean).join(" · ");
  const [selectedPlayerFilter, setSelectedPlayerFilter] = useState(initialPlayerId || "");
  const [selectedSystemFilter, setSelectedSystemFilter] = useState("");
  const [selectedThemeId, setSelectedThemeId] = useState("");
  const [playhead, setPlayhead] = useState(0);
  const [audioUploading, setAudioUploading] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [renderJobId, setRenderJobId] = useState<string | null>(null);
  const [renderProgress, setRenderProgress] = useState(0);
  const [renderStatus, setRenderStatus] = useState("");
  const [renderOutputUrl, setRenderOutputUrl] = useState("");
  const [localExport, setLocalExport] = useState<LocalExportResult | null>(null);
  const [localExportProgress, setLocalExportProgress] = useState(0);
  const [montagePlaying, setMontagePlaying] = useState(false);
  const montageAudioRef = useRef<HTMLAudioElement | null>(null);
  const playheadRef = useRef(playhead);
  playheadRef.current = playhead;
  const hydratedRef = useRef(false);
  const historyRef = useRef<MontageItem[][]>([]);
  const historyIndexRef = useRef(-1);
  const historyApplyingRef = useRef(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [librarySelection, setLibrarySelection] = useState<string[]>([]);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [transferError, setTransferError] = useState("");
  const [selectedMatchFilter, setSelectedMatchFilter] = useState("");
  const [selectedActionFilter, setSelectedActionFilter] = useState("");
  const [receivedClips, setReceivedClips] = useState<IncomingMontageClip[]>([]);
  const [clipLimit, setClipLimit] = useState(48);
  const [selectedContextFilter, setSelectedContextFilter] = useState("");
  const [clipSort, setClipSort] = useState("received");
  const receiptTokensRef = useRef(new Set<string>());
  const manualReceiptQueueRef = useRef(Promise.resolve());
  const [draftScope, setDraftScope] = useState<{ teamId:string; montageId:string; key:string } | null>(null);
  const [recoveryDraft, setRecoveryDraft] = useState<MontageDraft<DraftSnapshot> | null>(null);
  const [localSavedFingerprint, setLocalSavedFingerprint] = useState('');
  const draftIsReady = draftScope?.teamId === teamId && draftScope?.montageId === montageId;

  const itemsRef = useRef(items);
  itemsRef.current = items;
  const incomingSourcesRef = useRef({ actions, matches, themes });
  incomingSourcesRef.current = { actions, matches, themes };


  const flash = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(""), 4500);
  }, []);


  useEffect(() => () => { if (toastTimerRef.current) clearTimeout(toastTimerRef.current); }, []);

  useEffect(() => {
    let active = true;

    (async () => {
      // ISOLATION · outil personnel : uniquement les équipes de l'utilisateur.
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const { data, error } = await supabase
        .from("teams")
        .select("id,name")
        .eq("user_id", user.id)
        .order("name");

      if (!active) return;
      if (error) {
        flash(`Équipes indisponibles : ${error.message}`);
        return;
      }

      const rows = (data ?? []) as TeamRow[];
      setTeams(rows);
      if (!teamId && rows.length) {
        if (initialMontageId) {
          const result = await supabase.from("livestat_montages").select("team_id").eq("id", initialMontageId).maybeSingle();
          if (!active) return;
          if (result.error || !result.data?.team_id) { flash("Montage inaccessible."); return; }
          setTeamId(String(result.data.team_id));
        } else setTeamId(rows[0].id);
      }
    })();

    return () => {
      active = false;
    };
  }, [flash, supabase, teamId, initialMontageId]);

  useEffect(() => {
    if (!teamId) return;
    let active = true;

    (async () => {
      const userResponse = await supabase.auth.getUser();
      const userId = userResponse.data.user?.id;
      if (!userId) return;

      const [favoritesResponse, themesResponse] = await Promise.all([
        supabase
          .from("livestat_clip_favorites")
          .select("action_id")
          .eq("user_id", userId)
          .eq("team_id", teamId),
        supabase
          .from("livestat_clip_themes")
          .select("id,name,livestat_clip_theme_items(action_id)")
          .eq("user_id", userId)
          .eq("team_id", teamId)
          .order("sort_order"),
      ]);

      if (!active) return;


      if (!favoritesResponse.error) {
        setFavoriteActionIds((favoritesResponse.data ?? []).map((row: any) => String(row.action_id)));
      }

      if (!themesResponse.error) {
        setThemes(
          (themesResponse.data ?? []).map((row: any) => ({
            id: String(row.id),
            name: String(row.name),
            actionIds: (row.livestat_clip_theme_items ?? []).map((item: any) => String(item.action_id)),
          })),
        );
      }
    })();

    return () => { active = false; };
  }, [supabase, teamId]);

  // Garde la rubrique Favoris de Montage synchronisée avec les étoiles ajoutées
  // depuis l'analyse vidéo / l'historique, même si Montage est déjà ouvert.
  useEffect(() => {
    if (!teamId) return;
    let active = true;

    const refreshFavorites = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!active || !user?.id) return;
      const { data, error } = await supabase
        .from("livestat_clip_favorites")
        .select("action_id")
        .eq("user_id", user.id)
        .eq("team_id", teamId);
      if (!active || error) return;
      setFavoriteActionIds((data ?? []).map((row: any) => String(row.action_id)));
    };

    const onFocus = () => { void refreshFavorites(); };
    window.addEventListener("focus", onFocus);

    const channel = supabase
      .channel(`montage-favorites-${teamId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "livestat_clip_favorites", filter: `team_id=eq.${teamId}` },
        () => { void refreshFavorites(); },
      )
      .subscribe();

    return () => {
      active = false;
      window.removeEventListener("focus", onFocus);
      void supabase.removeChannel(channel);
    };
  }, [supabase, teamId]);

  useEffect(() => {
    if (!teamId) return;
    let active = true;
    setLoading(true);
    setLibraryError("");
    setEditorReady(false);
    hydratedRef.current = false;
    void (async () => {
      try {
        const [library, montageResponse] = await Promise.all([
          loadMontageLibrary(supabase, teamId),
          supabase.from("livestat_montages").select("*").eq("team_id", teamId).order("updated_at", { ascending: false }),
        ]);
        if (!active) return;
        if (montageResponse.error) throw new Error(montageResponse.error.message);
        setMatches(library.matches);
        setActions(library.actions);
        setPlayers(library.players);
        setMontages((montageResponse.data ?? []) as MontageRow[]);
      } catch (error) {
        if (!active) return;
        const message = error instanceof Error ? error.message : "Bibliothèque indisponible.";
        setLibraryError(message);
        flash(message);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [flash, supabase, teamId]);

  useEffect(() => {
    if (loading || libraryError || !teamId) return;
    const key = `${teamId}:${montageId}`;
    if (loadedKeyRef.current === key) { setEditorReady(true); return; }
    setMontagePlaying(false);
    setClipPreviewIndex(null);
    setComparisonIndex(null);
    setReplaceIndex(null);
    setPlayhead(0);
    hydratedRef.current = false;
    setEditorReady(false);
    if (!montageId) {
      loadedKeyRef.current = key;
      montageVersionRef.current = null;
      newMontageIdRef.current = null;
      historyRef.current = [];
      historyIndexRef.current = -1;
      hydratedRef.current = true;
      setEditorReady(true);
      savedFingerprintRef.current = draftFingerprint([], playerId ? "Montage joueur" : "Nouveau montage", "", initialPlayerId || "");
      failedFingerprintRef.current = "";
      setTitle(playerId ? "Montage joueur" : "Nouveau montage");
      setCoachNote("");
      setItems([]);
      setProjectClips([]);
      setSelectedIndex(0);
      setExportUrl("");
      setAssignedPlayerId(initialPlayerId || "");
      return;
    }

    let active = true;

    (async () => {
      const [montageResponse, itemsResponse] = await Promise.all([
        supabase
          .from("livestat_montages")
          .select("*")
          .eq("id", montageId)
          .maybeSingle(),
        supabase
          .from("livestat_montage_items")
          .select("*")
          .eq("montage_id", montageId)
          .order("sort_order", { ascending: true }),
      ]);

      if (!active) return;

      if (montageResponse.error || !montageResponse.data) {
        flash(montageResponse.error?.message || "Montage inaccessible.");
        return;
      }
      const montage = montageResponse.data as MontageRow | null;
      if (montage?.team_id && montage.team_id !== teamId) { setTeamId(montage.team_id); return; }
      montageVersionRef.current = montage?.updated_at || null;
      if (montage) {
        setTitle(montage.title || "Montage");
        setCoachNote(montage.coach_note ?? montage.description ?? "");
        setExportUrl(montage.export_url || "");
        setAssignedPlayerId(String(montage.player_id || ""));
      }

      if (itemsResponse.error) {
        flash(`Clips indisponibles : ${itemsResponse.error.message}`);
        return;
      }

      const actionMap = new Map(
        actions.map((action) => [String(action.id), action]),
      );

      const restoredItems: MontageItem[] = ((itemsResponse.data ?? []) as any[]).map((item, index) => {
          const actionId = String(
            item.action_id || item.client_action_id || item.clip_id || "",
          );
          const action =
            actionMap.get(actionId) ||
            actions.find(
              (row) => String(row.client_action_id || "") === actionId,
            );

          const itemType = String(item.item_type || "clip") as MontageItemType;
          const bounds = itemType === "clip" && action
            ? resolveStoredClipBounds(action, item.clip_start, item.clip_end)
            : null;
          const startValue = numberValue(bounds?.resolved_clip_start ?? item.clip_start ?? (action ? clipStart(action) : 0));
          const endValue = numberValue(bounds?.resolved_clip_end ?? item.clip_end ?? (action ? clipEnd(action) : 0));
          const mediaShift = item.clip_start == null ? 0 : startValue - numberValue(item.clip_start);
          return {
            id: item.id,
            montage_id: montageId,
            action_id: actionId || `design:${item.id || index}`,
            sort_order: numberValue(item.sort_order ?? item.position ?? index),
            item_type: itemType,
            title:
              item.title ||
              item.clip_title ||
              (action ? clipLabel(action) : itemType === "image" ? "Image" : `Élément ${index + 1}`),
            note: item.note || item.text || "",
            clip_start: startValue,
            clip_end: endValue,
            duration: numberValue(item.duration ?? (endValue > startValue ? endValue - startValue : 4)),
            image_url: String(item.image_url || ""),
            freeze_time:
              item.freeze_time == null ? null : numberValue(item.freeze_time),
            freeze_duration:
              item.freeze_duration == null
                ? null
                : numberValue(item.freeze_duration),
            annotations: Array.isArray(item.annotations)
              ? item.annotations.map((annotation: MontageItem['annotations'][number]) => mediaShift
                ? { ...annotation, start: annotation.start + mediaShift, end: annotation.end + mediaShift }
                : annotation)
              : [],
            track: item.track || (item.item_type === "audio" ? "audio" : item.item_type === "clip" || item.item_type === "freeze" ? "video" : "overlay"),
            timeline_start: numberValue(item.timeline_start),
            asset_url: String(item.image_url || ""),
            volume: item.volume == null ? 1 : numberValue(item.volume),
            ...(item.editor_state && typeof item.editor_state === "object" ? item.editor_state : {}),
            saved_editor_state: item.editor_state ?? {},
            action,
          };
        });
      const sequenced = enforceTimelineSequence(restoredItems);
      setItems(sequenced);
      const restoredClips = Array.isArray(montage?.project_clips) ? montage.project_clips : [];
      setProjectClips(restoredClips);
      historyRef.current = [];
      historyIndexRef.current = -1;
      savedFingerprintRef.current = draftFingerprint(sequenced, montage?.title || "Montage", montage?.coach_note ?? montage?.description ?? "", String(montage?.player_id || ""), restoredClips);
      loadedKeyRef.current = key;
      setSelectedIndex(0);
      hydratedRef.current = true;
      setEditorReady(true);
      failedFingerprintRef.current = "";
      setSaveState("saved");
    })().catch(error => {
      if (active) flash(error instanceof Error ? error.message : "Montage inaccessible.");
    });

    return () => {
      active = false;
    };
  }, [actions, flash, montageId, supabase, teamId, loading, libraryError]);

  useEffect(() => {
    if (!editorReady || !teamId) return;
    let active = true;
    void (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user || !active) return;
      const key = montageDraftKey(user.id, teamId, montageId);
      const draft = await readMontageDraft<DraftSnapshot>(key);
      if (!active) return;
      setDraftScope({ teamId, montageId, key });
      setRecoveryDraft(draft && draft.fingerprint !== savedFingerprintRef.current ? draft : null);
    })().catch(() => { if (active) { setDraftScope({ teamId, montageId, key:'' }); flash('La copie locale est indisponible sur ce navigateur.'); } });
    return () => { active = false; };
  }, [editorReady, teamId, montageId, supabase, flash]);

  useEffect(() => {
    if (!editorReady || !draftIsReady || !draftScope?.key || recoveryDraft) return;
    const fingerprint = draftFingerprint(items, title, coachNote, assignedPlayerId, projectClips);
    if (fingerprint === savedFingerprintRef.current) return;
    const timer = window.setTimeout(() => {
      const snapshot: DraftSnapshot = { items:items.map(({ action: _action, ...item }) => item), title, note:coachNote, playerId:assignedPlayerId, projectClips };
      void writeMontageDraft(draftScope.key, { version:1, fingerprint, savedAt:Date.now(), snapshot }).then(() => setLocalSavedFingerprint(fingerprint)).catch(() => flash('Copie locale impossible : garde cet onglet ouvert et réessaie l’enregistrement.'));
    }, 450);
    return () => window.clearTimeout(timer);
  }, [items, projectClips, title, coachNote, assignedPlayerId, editorReady, draftIsReady, draftScope, recoveryDraft, flash]);

  const currentFingerprint = draftFingerprint(items, title, coachNote, assignedPlayerId, projectClips);
  useEffect(() => {
    const protect = (event:BeforeUnloadEvent) => {
      if (editorReady && currentFingerprint !== savedFingerprintRef.current && currentFingerprint !== localSavedFingerprint) { event.preventDefault(); event.returnValue=''; }
    };
    window.addEventListener('beforeunload', protect);
    return () => window.removeEventListener('beforeunload', protect);
  }, [currentFingerprint, localSavedFingerprint, editorReady]);

  const restoreDraft = () => {
    if (!recoveryDraft) return;
    const snapshot = recoveryDraft.snapshot;
    if (!Array.isArray(snapshot.items)) { flash('Cette copie locale est illisible.'); return; }
    if (draftFingerprint(items, title, coachNote, assignedPlayerId, projectClips) !== savedFingerprintRef.current &&
      !window.confirm("Remplacer le montage affiché par la copie locale ?")) return;
    setTitle(snapshot.title || "Montage");
    setCoachNote(snapshot.note || "");
    setAssignedPlayerId(snapshot.playerId || "");
    setProjectClips(snapshot.projectClips ?? []);
    setMontagePlaying(false);
    setClipPreviewIndex(null);
    setSelectedIndex(0);
    setPlayhead(0);
    setItems(snapshot.items.map(item => ({ ...item, action: actions.find(action => String(action.id) === String(item.action_id)) })));
    setRecoveryDraft(null); setLocalSavedFingerprint(recoveryDraft.fingerprint); flash('Montage local restauré.');
  };

  // À la réouverture d'un montage, restaure UNE fois chaque source locale
  // nécessaire, par matchId. Un montage de 20 clips issus de 3 matchs ne doit
  // donc jamais demander 20 reconnexions. Les sources encore autorisées par
  // Chrome réapparaissent automatiquement ; les autres restent reconnectables
  // via le bouton du lecteur sans perdre le montage ni ses trims.
  useEffect(() => {
    if (!teamId || !items.length) return;
    const matchIds = Array.from(new Set(items
      .map((item) => String(item.action?.match_id || ""))
      .filter(Boolean)));
    if (!matchIds.length) return;
    let cancelled = false;
    void (async () => {
      let restored = 0;
      for (const matchId of matchIds) {
        if (cancelled || getLocalMatchVideoUrl(matchId)) continue;
        try {
          const result = await restoreMatchVideoForClip(matchId, teamId);
          if (result.video) restored += 1;
        } catch {
          // Pas de popup : le bouton de reconnexion du match reste disponible.
        }
      }
      if (!cancelled && restored > 0) flash(`${restored} source${restored > 1 ? "s" : ""} vidéo restaurée${restored > 1 ? "s" : ""} automatiquement ✓`);
    })();
    return () => { cancelled = true; };
  }, [items, teamId, flash]);

  const matchMap = useMemo(
    () => new Map(matches.map((match) => [String(match.id), match])),
    [matches],
  );

  useEffect(() => {
    if (!renderJobId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const poll = async () => {
      const { data, error } = await supabase.from("livestat_render_jobs")
        .select("id,status,progress,output_url,error_message").eq("id", renderJobId).single();
      if (cancelled) return;
      if (error) { setRenderStatus("failed"); flash(error.message); return; }
      const status = String(data?.status || "");
      setRenderStatus(status);
      setRenderProgress(Number(data?.progress || 0));
      setRenderOutputUrl(String(data?.output_url || ""));
      if (["done","completed","failed","error"].includes(status)) {
        if (["done","completed"].includes(status)) flash("Export MP4 terminé");
        else flash(String(data?.error_message || "Échec du rendu"));
        return;
      }
      timer = setTimeout(poll, 1500);
    };
    void poll();
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, [flash, renderJobId, supabase]);

  useEffect(() => {
    setSelectedIndex(index => clamp(index, 0, Math.max(0, items.length - 1)));
  }, [items.length]);

  const selected = items[selectedIndex];
  const selectedAction = selected?.action;
  const selectedVideo = actionVideoUrl(selectedAction, matchMap);
  const selectedDuration = Math.max(
    0.1,
    (selected?.clip_end || 0) - (selected?.clip_start || 0),
  );

  const receivedById = useMemo(() => new Map(receivedClips.map((clip, index) => [String(clip.actionId), { clip, index }])), [receivedClips]);
  const actionsById = useMemo(() => new Map(actions.map((action) => [String(action.id), action])), [actions]);
  const selectedLibraryIds = useMemo(() => new Set(librarySelection), [librarySelection]);

  const clipsPerMatch = useMemo(() => {
    const counts = new Map<string, number>();
    for (const action of actions) {
      if (action.match_id && hasMontageBounds(action)) {
        counts.set(action.match_id, (counts.get(action.match_id) ?? 0) + 1);
      }
    }
    return counts;
  }, [actions]);
  const libraryMatch = matchMap.get(selectedMatchFilter);

  const matchShortcuts = useMemo(() => {
    const byFixture = new Map<string, MatchRow>();
    for (const match of matches) {
      const fixture = `${match.opponent ?? match.id}:${match.match_date ?? match.id}`;
      const previous = byFixture.get(fixture);
      if (!previous || (!previous.project_state?.videoFilename && match.project_state?.videoFilename)) {
        byFixture.set(fixture, match);
      }
    }
    return [...byFixture.values()].slice(0, 3);
  }, [matches]);

  const showMatchClips = (matchId: string) => {
    if (libraryView === "all") {
      matchFilters.current.set(`${teamId}:${selectedMatchFilter}`, {
        search, filter, quarter: clipQuarter, action: selectedActionFilter, player: selectedPlayerFilter,
        system: selectedSystemFilter, context: selectedContextFilter, position: clipList.current?.scrollTop ?? 0, limit: clipLimit,
      });
    }
    const previous = matchFilters.current.get(`${teamId}:${matchId}`);
    restoredMatchView.current = previous ?? null;
    openClipCollection("all");
    setSelectedMatchFilter(matchId);
    setSearch(previous?.search ?? "");
    setFilter(previous?.filter ?? "all");
    setClipQuarter(previous?.quarter ?? "");
    setSelectedActionFilter(previous?.action ?? "");
    setSelectedPlayerFilter(previous?.player ?? "");
    setSelectedSystemFilter(previous?.system ?? "");
    setSelectedContextFilter(previous?.context ?? "");
  };

  const projectClipById = useMemo(() => new Map(projectClips.map(clip => [clip.actionId, clip])), [projectClips]);

  const keepProjectClips = (sources: ActionRow[]) => {
    const valid = sources.filter(hasMontageBounds);
    if (!valid.length) return;
    setProjectClips(current => {
      const known = new Set(current.map(clip => clip.actionId));
      const additions = valid.filter(action => {
        if (known.has(action.id)) return false;
        known.add(action.id);
        return true;
      }).map(action => ({
        actionId: action.id, title: action.clip_title || clipLabel(action),
        start: clipStart(action), end: clipEnd(action), sourceName: getLocalMatchVideo(action.match_id)?.file.name,
      }));
      return additions.length ? [...current, ...additions] : current;
    });
  };

  const withReceivedDetails = (action: ActionRow): ActionRow => {
    const incoming = receivedById.get(String(action.id))?.clip;
    return incoming ? { ...action, clip_title: incoming.title || action.clip_title, ...resolveStoredClipBounds(action, incoming.clipStart, incoming.clipEnd) } : action;
  };
  const filteredActions = useMemo(() => {
    const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
    const tokens = normalize(search.trim()).split(/\s+/).filter(Boolean);

    const themeIds = selectedThemeId ? themes.find((row) => row.id === selectedThemeId)?.actionIds : undefined;
    const allowedIds = themeIds ? new Set(themeIds) : null;
    return actions.map(withReceivedDetails).filter((action) => {
      if (filter === "made" && action.shot_result !== "made") return false;
      if (filter === "missed" && action.shot_result !== "missed") return false;
      if (
        filter === "video" &&
        !(
          action.video_time != null ||
          action.clip_start != null ||
          actionVideoUrl(action, matchMap)
        )
      ) {
        return false;
      }

      if (libraryView !== "project" && selectedMatchFilter && action.match_id !== selectedMatchFilter) return false;
      if (clipQuarter && String(action.quarter ?? "") !== clipQuarter) return false;
      if (selectedActionFilter && action.action_type !== selectedActionFilter) return false;
      if (selectedPlayerFilter && String(action.player_id || "") !== selectedPlayerFilter) return false;
      if (selectedContextFilter && action.context !== selectedContextFilter) return false;
      if (selectedSystemFilter && String(action.temps_fort || "") !== selectedSystemFilter) return false;
      if (allowedIds && !allowedIds.has(String(action.id))) return false;
      if (!tokens.length) return true;

      const playerName = playerNames.get(String(action.player_id || ""));
      const match = matchMap.get(String(action.match_id));
      const haystack = normalize(`${libraryView === "project" ? projectClipById.get(action.id)?.title ?? clipLabel(action) : clipLabel(action)} ${actionSub(action, matchMap)} ${playerName || ""} ${action.shot_type || ""} ${action.action_type || ""} ${action.temps_fort ? tags.label(action.temps_fort) : ""} ${match?.match_date || ""}`);
      return tokens.every(token=>haystack.includes(token));
    });
  }, [actions, receivedById, playerNames, filter, libraryView, projectClipById, clipQuarter, matchMap, search, selectedMatchFilter, selectedActionFilter, selectedPlayerFilter, selectedSystemFilter, selectedContextFilter, selectedThemeId, themes, players, tags]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !selected || montagePlaying) return;
    const frame = montageTrack(selected)==='overlay'
      ? items.find(item=>montageTrack(item)==='video' && playhead >= (item.timeline_start ?? 0) && playhead < (item.timeline_start ?? 0)+montageItemDuration(item))
      : selected;
    if(!frame || !['clip','freeze'].includes(frame.item_type)) return;
    const seek = () => {
      const rate=clamp(frame.playbackRate ?? 1,.25,4);
      const duration=Math.max(.1,frame.clip_end-frame.clip_start);
      const elapsed=Math.max(0,playhead-(frame.timeline_start ?? 0))*rate;
      const repeats=Math.max(1,Math.round(frame.repeatCount ?? 1));
      video.currentTime=frame.item_type==='freeze'?numberValue(frame.freeze_time ?? frame.clip_start):frame.clip_start+(elapsed>=duration*repeats?duration:elapsed%duration);
    };
    if (video.readyState >= 1) seek();
    else video.addEventListener('loadedmetadata', seek, { once: true });
    return()=>video.removeEventListener('loadedmetadata',seek);
  }, [selectedIndex, selected, items, playhead, montagePlaying, matchMap, localVideoVersion]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    (selected?.annotations || []).forEach((drawing) => {
      ctx.strokeStyle = drawing.color;
      ctx.fillStyle = drawing.color;
      ctx.lineWidth = drawing.width;

      if (drawing.kind === "circle") {
        const radius = Math.hypot(
          drawing.x2 - drawing.x1,
          drawing.y2 - drawing.y1,
        );
        ctx.beginPath();
        ctx.arc(drawing.x1, drawing.y1, radius, 0, Math.PI * 2);
        ctx.stroke();
        return;
      }

      if (drawing.kind === "zone") {
        ctx.save();
        ctx.globalAlpha = drawing.fillOpacity ?? 0.18;
        ctx.fillRect(drawing.x1, drawing.y1, drawing.x2 - drawing.x1, drawing.y2 - drawing.y1);
        ctx.restore();
        ctx.strokeRect(drawing.x1, drawing.y1, drawing.x2 - drawing.x1, drawing.y2 - drawing.y1);
        return;
      }

      if (drawing.kind === "freehand") {
        const points = drawing.points || [];
        if (points.length > 1) {
          ctx.beginPath();
          ctx.moveTo(points[0].x, points[0].y);
          points.slice(1).forEach((point) => ctx.lineTo(point.x, point.y));
          ctx.stroke();
        }
        return;
      }

      if (drawing.kind === "text") {
        ctx.font = "bold 27px Arial";
        ctx.fillText(drawing.text || "Texte", drawing.x1, drawing.y1);
        return;
      }

      if (drawing.kind === "tracker") {
        ctx.beginPath();
        ctx.arc(drawing.x1, drawing.y1, 40, 0, Math.PI * 2);
        ctx.stroke();
        return;
      }

      ctx.beginPath();
      ctx.moveTo(drawing.x1, drawing.y1);
      ctx.lineTo(drawing.x2, drawing.y2);
      ctx.stroke();

      if (drawing.kind === "arrow") {
        const angle = Math.atan2(
          drawing.y2 - drawing.y1,
          drawing.x2 - drawing.x1,
        );
        const size = 16;
        ctx.beginPath();
        ctx.moveTo(drawing.x2, drawing.y2);
        ctx.lineTo(
          drawing.x2 - size * Math.cos(angle - 0.48),
          drawing.y2 - size * Math.sin(angle - 0.48),
        );
        ctx.lineTo(
          drawing.x2 - size * Math.cos(angle + 0.48),
          drawing.y2 - size * Math.sin(angle + 0.48),
        );
        ctx.closePath();
        ctx.fill();
      }
    });
  }, [selected?.annotations, selectedIndex]);

  const updateSelected = (patch: Partial<MontageItem>) => {
    setItems((current) =>
      current.map((item, index) =>
        index === selectedIndex ? (() => {
          const next = { ...item, ...patch };
          if (next.item_type === "clip") {
            if (patch.clip_start != null) next.clip_start = clamp(Number.isFinite(patch.clip_start) ? patch.clip_start : item.clip_start, 0, Math.max(0, item.clip_end - .1));
            if (patch.clip_end != null) next.clip_end = Math.max(next.clip_start + .1, Number.isFinite(patch.clip_end) ? patch.clip_end : item.clip_end);
          }
          return next;
        })() : item,
      ),
    );
  };

  const duplicateSelected = () => {
    if (!selected) return;
    const copy: MontageItem = { ...selected, id: undefined, instanceId: undefined, action_id: selected.item_type === "clip" ? selected.action_id : `${selected.item_type}:${uid()}`, timeline_start: timelineStartOf(selected, selectedIndex) + 0.35, annotations: selected.annotations.map((a) => ({ ...a, id: uid() })) };
    setItems((current) => { const next=[...current]; next.splice(selectedIndex+1,0,copy); return next.map((row,index)=>({...row,sort_order:index})); });
    setSelectedIndex(selectedIndex+1);
  };

  const resetSelectedTrim = () => {
    if (!selected?.action || selected.item_type !== "clip") return;
    updateSelected({ clip_start: clipStart(selected.action), clip_end: clipEnd(selected.action) });
  };

  const splitSelectedClip = () => {
    if (!selected || selected.item_type !== "clip") return;
    if ((selected.repeatCount ?? 1) > 1) {
      flash("Ramène la répétition à 1 avant de scinder ce clip.");
      return;
    }
    const start = timelineStartOf(selected, selectedIndex);
    const rate = clamp(selected.playbackRate ?? 1, .25, 4);
    const current = selected.clip_start + (playhead - start) * rate;
    if (current <= selected.clip_start + .1 || current >= selected.clip_end - .1) {
      flash("Place la tête de lecture à l’intérieur du clip.");
      return;
    }
    const first = { ...selected, clip_end: current };
    const second: MontageItem = {
      ...selected, id: undefined, instanceId: undefined, clip_start: current, timeline_start: playhead,
      annotations: selected.annotations.map(annotation => ({ ...annotation, id: uid() })),
    };
    setItems(rows => {
      const next = [...rows];
      next.splice(selectedIndex, 1, first, second);
      return next;
    });
    setMontagePlaying(false);
    setClipPreviewIndex(null);
    setSelectedIndex(selectedIndex + 1);
    flash("Clip scindé ✓");
  };


  const sourceDurationOf = (item: MontageItem) => {
    const source = actionVideoUrl(item.action, matchMap);
    return sourceDurations.current.get(source) ?? getLocalMatchVideo(item.action?.match_id)?.fingerprint.duration ?? item.clip_end;
  };

  const rollCut = (leftIndex: number, rightIndex: number, delta: number) => {
    const left = items[leftIndex];
    const right = items[rightIndex];
    if (left?.item_type !== "clip" || right?.item_type !== "clip") return;
    const cut = rollMontageCut(left, right, delta, sourceDurationOf(left));
    setItems(rows => rows.map((row, i) => i === leftIndex ? { ...row, clip_end:cut.leftEnd }
      : i === rightIndex ? { ...row, clip_start:cut.rightStart } : row));
    setPlayhead(timelineStartOf(left, leftIndex) + itemDuration({ ...left, clip_end:cut.leftEnd }));
  };

  const beginSharedCut = (event: React.PointerEvent<HTMLButtonElement>, leftIndex: number, rightIndex: number) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    selectTimelineItem(leftIndex);
    const handle = event.currentTarget;
    const origin = event.clientX;
    handle.setPointerCapture(event.pointerId);
    const move = (drag: PointerEvent) => {
      const left = items[leftIndex], right = items[rightIndex];
      const cut = rollMontageCut(left, right, (drag.clientX - origin) / timelineScale, sourceDurationOf(left));
      const video = videoRef.current;
      if (video?.readyState && video.getAttribute("src") === actionVideoUrl(left.action, matchMap)) video.currentTime = cut.leftEnd;
    };
    const cleanup = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", commit);
      handle.removeEventListener("pointercancel", cleanup);
    };
    const commit = (drag: PointerEvent) => {
      cleanup();
      rollCut(leftIndex, rightIndex, (drag.clientX - origin) / timelineScale);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", commit, { once:true });
    handle.addEventListener("pointercancel", cleanup, { once:true });
  };

  const addReplay = () => {
    if (selected?.item_type !== "clip") return;
    const replay: MontageItem = {
      ...selected, id:undefined, instanceId:undefined, playbackRate:.5, repeatCount:1,
      title:`Replay · ${selected.title}`, annotations:selected.annotations.map(drawing => ({ ...drawing, id:uid() })),
    };
    const time = clamp(videoRef.current?.currentTime ?? selected.clip_start, selected.clip_start, selected.clip_end);
    const inserts: MontageItem[] = freezeReplay ? [{
      ...replay, item_type:"freeze", title:"Arrêt sur image", clip_start:time, clip_end:time,
      freeze_time:time, freeze_duration:2, duration:2,
    }, replay] : [replay];
    setItems(rows => [...rows.slice(0,selectedIndex+1), ...inserts, ...rows.slice(selectedIndex+1)]);
    setMontagePlaying(false);
    setClipPreviewIndex(null);
    setSelectedIndex(selectedIndex+1);
    setPlayhead(timelineStartOf(selected,selectedIndex)+itemDuration(selected));
  };

  const replaceWithAction = (action: ActionRow) => {
    if (replaceIndex === null || !hasMontageBounds(action)) return;
    const original = items[replaceIndex];
    if (original?.item_type !== "clip") return;
    const start = clipStart(action), end = clipEnd(action), offset = start-original.clip_start;
    keepProjectClips([action]);
    setItems(rows => rows.map((row,index) => index !== replaceIndex ? row : {
      ...row, action, action_id:action.id, title:clipLabel(action), clip_start:start, clip_end:end,
      annotations:row.annotations.map(drawing => ({ ...drawing,
        start:clamp(drawing.start+offset,start,end), end:clamp(drawing.end+offset,start,end),
      })),
    }));
    setReplaceIndex(null);
    selectTimelineItem(replaceIndex);
  };

  const linkSelectedTo = (target: string) => {
    if (!selected || montageTrack(selected) === "video") return;
    if (!target) { updateSelected({ linkedClipId:undefined, linkedOffset:undefined }); return; }
    const parentIndex = Number(target), parent = items[parentIndex];
    if (parent?.item_type !== "clip") return;
    const instanceId = parent.instanceId || uid();
    const offset = (selected.timeline_start ?? 0)-(parent.timeline_start ?? 0);
    setItems(rows => rows.map((row,index) => index === parentIndex ? { ...row,instanceId }
      : index === selectedIndex ? { ...row,linkedClipId:instanceId,linkedOffset:offset } : row));
  };

  const beginTimelineTrim = (event: React.PointerEvent<HTMLSpanElement>, index: number, edge: "start" | "end") => {
    const item = items[index];
    if (event.button !== 0 || item?.item_type !== "clip") return;
    event.preventDefault();
    event.stopPropagation();
    selectTimelineItem(index);

    const handle = event.currentTarget;
    const origin = event.clientX;
    const pointer = event.pointerId;
    const source = actionVideoUrl(item.action, matchMap);
    const rate = clamp(item.playbackRate ?? 1, .25, 4);
    const repetitions = Math.max(1, Math.round(item.repeatCount ?? 1));
    let value = edge === "start" ? item.clip_start : item.clip_end;
    handle.setPointerCapture(pointer);

    const move = (drag: PointerEvent) => {
      if (drag.pointerId !== pointer) return;
      const video = videoRef.current;
      const mediaReady = video && video.getAttribute("src") === source && Number.isFinite(video.duration);
      const maximum = mediaReady ? video.duration : sourceDurationOf(item);
      const delta = (drag.clientX - origin) / timelineScale * rate / repetitions;
      value = edge === "start"
        ? clamp(item.clip_start + delta, 0, Math.max(0, item.clip_end - .1))
        : clamp(item.clip_end + delta, item.clip_start + .1, Math.max(item.clip_start + .1, maximum));
      if (mediaReady) video.currentTime = value;
    };
    const cleanup = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", finish);
      handle.removeEventListener("lostpointercapture", cleanup);
    };
    const finish = (up: PointerEvent) => {
      if (up.pointerId !== pointer) return;
      cleanup();
      setItems(rows => rows.map((row, i) => i !== index || row !== item ? row : {
        ...row,
        ...(edge === "start" ? { clip_start: value } : { clip_end: value }),
      }));
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", finish);
    handle.addEventListener("lostpointercapture", cleanup);
  };

  const insertionIndex = () =>
    items.length === 0 ? 0 : clamp(selectedIndex + 1, 0, items.length);

  const addActions = (sources: ActionRow[], position?: number, registerReferences = true) => {
    const incoming = sources.map(action => {
      const trim = sourceTrims[action.id];
      return trim ? { ...action, ...trim } : action;
    });
    if (!incoming.length || incoming.some(action => !hasMontageBounds(action))) return false;
    const insertAt = position == null ? items.length : clamp(position, 0, items.length);
    const additions = incoming.map((action): MontageItem => ({
      action_id: String(action.id), item_type: "clip", sort_order: 0,
      title: action.clip_title || clipLabel(action),
      note: receivedById.get(String(action.id))?.clip.note || "",
      clip_start: clipStart(action), clip_end: clipEnd(action),
      freeze_time: null, freeze_duration: null, annotations: [], action,
      track: "video", timeline_start: playhead, volume: 1,
    }));
    setItems((current) => {
      const rows = [...current];
      rows.splice(position == null ? rows.length : Math.min(insertAt, rows.length), 0, ...additions);
      return enforceTimelineSequence(rows);
    });
    setSelectedIndex(insertAt);
    setClipPreviewIndex(null);
    setMontagePlaying(false);
    setPlayhead(items.slice(0, insertAt).reduce((time, item) => time + (montageTrack(item) === "video" ? montageItemDuration(item) : 0), 0));
    keepProjectClips(incoming);
    if (registerReferences) for (const action of incoming) registerAddedClip(action);
    return true;
  };

  const registerAddedClip = (action: ActionRow) => {
    if (!themes.some(theme=>theme.name===RECEIVED_PLAYLIST_NAME && theme.actionIds.includes(action.id))) {
      const sourceTeamId = teamId;
      manualReceiptQueueRef.current = manualReceiptQueueRef.current.then(async()=>{
        const {data:{user}} = await supabase.auth.getUser();
        if (!user) throw new Error("Utilisateur non connecté.");
        const playlist = await saveReceivedClipReference(supabase,user.id,sourceTeamId,action.id);
        if (incomingSourcesRef.current.actions.some(row=>row.id===action.id)) setThemes(current=>{
          const previous=current.find(row=>row.id===playlist.id);
          return [...current.filter(row=>row.id!==playlist.id),{...playlist,actionIds:Array.from(new Set([...(previous?.actionIds || []),action.id]))}];
        });
      }).catch(error=>flash(`Clip inséré. Sa référence dans Mes clips ajoutés n’a pas pu être enregistrée : ${error instanceof Error ? error.message : 'erreur réseau'}`));
    }
  };
  const addIncomingActionsRef = useRef(addActions);
  addIncomingActionsRef.current = addActions;

  const addAction = (action: ActionRow, position?: number) => {
    if (!addActions([action], position)) {
      flash("Cette action ne possède pas de bornes vidéo exploitables.");
      return false;
    }
    flash("Clip ajouté dans la timeline");
    return true;
  };

  // Confirm reception only once the source clip is available in the playlist.
  useEffect(() => {
    if (!teamId) return;
    let active = true;
    void (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user || !active) return;
      for (const clip of receivedClips) {
        if (actions.some(action => action.id === clip.actionId)) markIncomingReceived(user.id, teamId, clip.transferId);
      }
    })();
    return () => { active = false; };
  }, [receivedClips, actions, teamId, supabase]);

  useEffect(() => { setReceivedClips([]); receiptTokensRef.current.clear(); }, [teamId]);

  useEffect(() => {
    const receiveVideo = async (event: MessageEvent) => {
      const data = event.data;
      if (event.origin !== window.location.origin || event.source !== window.opener || data?.type !== "mybasket:montage-video" || data.teamId !== teamId || !(data.file instanceof File)) return;
      const fingerprint = await fingerprintVideo(data.file);
      setLocalMatchVideo({ matchId: data.matchId, file: data.file, url: URL.createObjectURL(data.file), fingerprint });
    };
    window.addEventListener("message", receiveVideo);
    return () => window.removeEventListener("message", receiveVideo);
  }, [teamId]);

  // Transfer from LiveStats works both in an already-open window and after
  // navigation. References remain available independently of inserted film segments.
  useEffect(() => {
    if (!teamId || !editorReady || !draftIsReady || recoveryDraft) return;
    let active = true;
    let processing = false;
    let requested = false;
    const receive = async () => {
      if (!active) return;
      if (processing) { requested = true; return; }
      processing = true;
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user || !active) return;
        const incoming = readIncomingClips(user.id, teamId);
        for (const clip of incoming) {
          if (!active) return;
          if (receiptTokensRef.current.has(clip.transferId)) continue;
          const newlyReceived = window.localStorage.getItem(`${incomingMontageKey(user.id,teamId)}:received:${clip.transferId}`) !== '1';
          let action = incomingSourcesRef.current.actions.find(row => row.id === clip.actionId);
          if (!action) {
            const result = await supabase.from("match_actions").select("*").eq("id", clip.actionId).eq("team_id", teamId).maybeSingle();
            if (result.error) throw new Error(result.error.message);
            if (!result.data) throw new Error("L’action envoyée dans Montage est introuvable.");
            action = result.data as ActionRow;
          }
          let source = incomingSourcesRef.current.matches.find(row => row.id === action!.match_id) as MontageMatch | undefined;
          if (!source && action.match_id) {
            const result = await supabase.from("match_stats").select("*").eq("id", action.match_id).eq("team_id", teamId).maybeSingle();
            if (result.error) throw new Error(result.error.message);
            if (!result.data) throw new Error("Le match source est introuvable.");
            source = result.data as MontageMatch;
          }
          if (action.match_id && !getLocalMatchVideoUrl(action.match_id)) {
            window.opener?.postMessage({ type: "mybasket:montage-video-request", teamId, matchId: action.match_id }, window.location.origin);
            void requestVideoFromOpenTabs(user.id, String(action.match_id));
          }
          const synced = synchronizeMontageAction(action, source);
          // Preserve source statistics and absolute edited bounds during timeline insertion.
          const receivedAction = { ...synced, clip_title: clip.title || synced.clip_title,
            ...resolveStoredClipBounds(synced, clip.clipStart, clip.clipEnd),
          };
          if (!active) return;
          if (newlyReceived && clip.destination !== 'library' && !addIncomingActionsRef.current([receivedAction], undefined, false)) {
            throw new Error('Le clip reçu n’a pas de bornes vidéo valides. Corrige son début et sa fin avant de l’insérer.');
          }
          setReceivedClips(current => [...current.filter(row => row.actionId !== clip.actionId), clip]);
          setActions(current => [...current.filter(row => row.id !== synced.id), receivedAction]);
          if (newlyReceived) {
          setPanelTab('clips');
          setLibraryView("received");
          setClipSort("received");
          setSelectedThemeId("");
          setSearch(""); setFilter("all"); setSelectedMatchFilter(""); setSelectedActionFilter(""); setSelectedPlayerFilter(""); setSelectedSystemFilter(""); setSelectedContextFilter("");
          setClipPreviewIndex(null);
          }
          receiptTokensRef.current.add(clip.transferId);
          // Reuse the existing playlist tables; local references remain a recovery copy.
          try {
            const playlist = incomingSourcesRef.current.themes.find(theme => theme.name === RECEIVED_PLAYLIST_NAME && theme.actionIds.includes(synced.id)) || await saveReceivedClipReference(supabase, user.id, teamId, synced.id);
            if (!active) return;
            setThemes(current => {
              let updated = current;
              for (const destination of [playlist, clip.playlist].filter((entry) => entry != null)) {
                const previous = updated.find(row => row.id === destination.id);
                const next = { ...destination, actionIds: Array.from(new Set([...(previous?.actionIds || []), synced.id])) };
                updated = [...updated.filter(row => row.id !== destination.id), next];
              }
              return updated;
            });
            setTransferError("");
          } catch (error) {
            if (active) setTransferError(`Clip reçu sur cet appareil. Playlist en ligne non enregistrée : ${error instanceof Error ? error.message : "erreur réseau"}`);

          }
          if (source) setMatches(current => current.some(row => row.id === source!.id) ? current : [...current, source!]);
          if (newlyReceived) flash(clip.destination === "library" ? "✓ Clip reçu dans Mes clips ajoutés" : "✓ Clip reçu et inséré dans la timeline");
        }
      } catch (error) {
        if (active) setTransferError(error instanceof Error ? error.message : "Transfert Montage impossible.");
      } finally {
        processing = false;
        if (requested && active) { requested = false; void receive(); }
      }
    };
    const onIncoming = () => { void receive(); };
    const onStorage = (event: StorageEvent) => {
      if (event.key?.startsWith("mybasket:montage-incoming:") && event.newValue !== event.oldValue) void receive();
    };
    void receive();
    const poll = window.setInterval(onIncoming, 1500);
    window.addEventListener(MONTAGE_INCOMING_EVENT, onIncoming);
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", onIncoming);
    return () => {
      active = false;
      window.clearInterval(poll);
      window.removeEventListener(MONTAGE_INCOMING_EVENT, onIncoming);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", onIncoming);
    };
  }, [editorReady, draftIsReady, recoveryDraft, teamId, supabase, flash, setItems]);

  const removeItem = (index: number) => {
    setItems((current) =>
      current
        .filter((_, currentIndex) => currentIndex !== index)
        .map((item, currentIndex) => ({
          ...item,
          sort_order: currentIndex,
        })),
    );
    setSelectedIndex((current) =>
      clamp(current > index ? current - 1 : current, 0, Math.max(0, items.length - 2)),
    );
  };

  const moveItem = (from: number, to: number) => {
    if (from === to || to < 0 || to >= items.length) return;

    setItems((current) => {
      const next = [...current];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next.map((item, index) => ({ ...item, sort_order: index }));
    });
    setSelectedIndex(to);
  };

  const exportMontageLocally = async () => {
    if (rendering) return;
    if (!items.length) { flash("Ajoute des clips à la timeline avant d’exporter."); return; }
    setRendering(true);
    setLocalExportProgress(0);
    try {
      const orderedVideoItems = items
        .filter((item) => (item.track || (item.item_type === "clip" || item.item_type === "freeze" ? "video" : item.item_type === "audio" ? "audio" : "overlay")) === "video")
        .sort((a, b) => Number(a.timeline_start || 0) - Number(b.timeline_start || 0));

      // Préflight : tente d'abord la restauration automatique de chaque match
      // nécessaire à l'export avant de déclarer une source manquante.
      const neededMatchIds = Array.from(new Set(orderedVideoItems.map((item) => String(item.action?.match_id || "")).filter(Boolean)));
      for (const matchId of neededMatchIds) {
        if (getLocalMatchVideoUrl(matchId)) continue;
        try { await restoreMatchVideoForClip(matchId, teamId); } catch {}
      }

      const designOverlay = (item: MontageItem): LocalExportOverlay => ({
        id:item.id || item.action_id,type:item.item_type as 'title'|'text'|'image',timelineStart:item.timeline_start ?? 0,duration:itemDuration(item),
        text:item.item_type==='title'?item.title:item.note,imageUrl:item.image_url || item.asset_url,
        x:item.x,y:item.y,width:item.width,height:item.height,rotation:item.rotation,opacity:item.opacity,fontSize:item.fontSize,fontFamily:item.fontFamily,fontWeight:item.fontWeight,textAlign:item.textAlign,background:item.background,hidden:item.hidden,color:item.color,
      });
      const sources: LocalExportSource[] = orderedVideoItems.map((item) => {
        if(['title','text','image'].includes(item.item_type)) return {type:'card',url:'',start:0,end:0,duration:itemDuration(item),card:designOverlay(item)};
        const matchId = String(item.action?.match_id || "");
        const url = actionVideoUrl(item.action, matchMap);
        if (!url) {
          const index = items.indexOf(item);
          if (index >= 0) selectTimelineItem(index);
          const opponent = matchMap.get(matchId)?.opponent;
          throw new Error(opponent
            ? `Choisis la vidéo du match contre ${opponent} dans l’aperçu, puis relance l’export.`
            : "Choisis la vidéo du clip sélectionné dans l’aperçu, puis relance l’export.");
        }
        return {
          id: item.id || item.action_id,
          type: item.item_type === "freeze" ? "freeze" : "clip",
          url,
          start: item.clip_start,
          end: item.clip_end,
          timelineStart: item.timeline_start ?? 0,
          duration: item.duration ?? item.freeze_duration ?? undefined,
          freezeTime: item.freeze_time,
          playbackRate: item.playbackRate ?? 1,
          repeatCount: item.repeatCount ?? 1,
          annotations: item.annotations,
          transition: item.transition ?? "none", transitionDuration:item.transitionDuration, volume:item.volume,
        };
      });

      const overlays: LocalExportOverlay[] = items
        .filter((item) => montageTrack(item)==='overlay' && ["title", "text", "image"].includes(item.item_type))
        .map((item, index) => ({
          id: item.id || item.action_id,
          type: item.item_type as "title" | "text" | "image",
          timelineStart: timelineStartOf(item, index),
          duration: itemDuration(item),
          text: item.item_type === "title" ? item.title : item.note,
          imageUrl: item.image_url || item.asset_url || undefined,
          x: item.x, y: item.y, width: item.width, height: item.height, rotation: item.rotation, opacity: item.opacity,
          fontSize: item.fontSize, fontFamily: item.fontFamily, fontWeight: item.fontWeight, textAlign: item.textAlign, background: item.background, hidden: item.hidden, color: item.color,
        }));

      const videoEnd = orderedVideoItems.reduce((sum,item)=>sum+itemDuration(item),0);
      const sounds = items.filter(item => montageTrack(item) === "audio" && (item.asset_url || item.image_url)).map(item => ({
        url:item.asset_url || item.image_url || "", start:item.timeline_start ?? 0, duration:itemDuration(item), volume:item.volume ?? 1,
        fadeIn:item.fadeIn, fadeOut:item.fadeOut, voice:item.voice,
      }));
      const overlayEnd = Math.max(0,...overlays.map(item=>item.timelineStart+item.duration), ...sounds.map(item => item.start + item.duration));
      if(overlayEnd>videoEnd) sources.push({type:'card',url:'',start:0,end:0,duration:overlayEnd-videoEnd});
      const result = await exportTimelineLocally(
        sources, overlays,
        (title || "montage-mybasket").replace(/[^a-zA-Z0-9_-]+/g, "-"),
        setLocalExportProgress,
        sounds,
      );
      setLocalExport(result);
      downloadLocalExport(result);
      flash(`Export ${result.extension.toUpperCase()} téléchargé avec annotations`);
    } catch (error) {
      flash(error instanceof Error ? error.message : "Export local impossible");
    } finally {
      setRendering(false);
    }
  };

  const saveMontage = async (keepRecovery = false) => {
    if (saveBusyRef.current) return;
    if (!teamId) { flash("Choisis une équipe avant d’enregistrer."); return; }
    if (!editorReady || loading || !draftIsReady) { flash("Le montage n’est pas encore chargé. Réessaie dans un instant."); return; }
    if (recoveryDraft && (!keepRecovery || montageId)) { flash("Choisis d’abord la version du montage à conserver."); return; }
    const snapshot = enforceTimelineSequence(items);
    const fingerprint = draftFingerprint(snapshot, title, coachNote, assignedPlayerId, projectClips);
    if (montageId && fingerprint === savedFingerprintRef.current) { flash("Toutes les modifications sont déjà enregistrées."); return; }
    saveBusyRef.current = true;
    setSaving(true);
    setSaveState("saving");
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error("Utilisateur non connecté.");
      if (!newMontageIdRef.current) newMontageIdRef.current = montageId || uid();
      const id = montageId || newMontageIdRef.current;
      const montagePayload = {
        team_id: teamId, player_id: assignedPlayerId || null,
        title: title.trim() || "Nouveau montage", coach_note: coachNote, project_clips: projectClips,
      };
      const payload = snapshot.map((item, index) => {
        const sourceActionId = item.action?.id || item.action_id || null;
        if (["clip", "freeze"].includes(item.item_type) && !sourceActionId) throw new Error("Une source vidéo est introuvable. Le montage précédent est conservé.");
        if (item.item_type === "clip" && (!Number.isFinite(item.clip_start) || !Number.isFinite(item.clip_end) || item.clip_start < 0 || item.clip_end <= item.clip_start)) throw new Error("Bornes du clip invalides.");
        return {
          item_type: item.item_type, action_id: ["clip", "freeze"].includes(item.item_type) ? sourceActionId : null,
          sort_order: index, title: item.title || null, text: item.note || null,
          image_url: item.image_url || item.asset_url || null,
          clip_start: ["clip", "freeze"].includes(item.item_type) ? item.clip_start : null,
          clip_end: ["clip", "freeze"].includes(item.item_type) ? item.clip_end : null,
          duration: montageItemDuration(item), track: montageTrack(item),
          timeline_start: item.timeline_start ?? 0, volume: item.volume ?? 1,
          freeze_time: item.freeze_time, freeze_duration: item.freeze_duration, annotations: item.annotations,
          editor_state: { ...item.saved_editor_state, x:item.x ?? 50, y:item.y ?? 50, width:item.width ?? (item.item_type === "image" ? 30 : 70), height:item.height ?? 20, rotation:item.rotation ?? 0, opacity:item.opacity ?? 1, fontSize:item.fontSize ?? (item.item_type === "title" ? 48 : 30), fontFamily:item.fontFamily ?? "Arial", fontWeight:item.fontWeight ?? 800, textAlign:item.textAlign ?? "center", background:item.background ?? "transparent", locked:item.locked ?? false, hidden:item.hidden ?? false, playbackRate:item.playbackRate ?? 1, repeatCount:item.repeatCount ?? 1, transition:item.transition ?? "none", instanceId:item.instanceId ?? null, linkedClipId:item.linkedClipId ?? null, linkedOffset:item.linkedOffset ?? null, color:item.color ?? "#ffffff", fadeIn:item.fadeIn ?? 0, fadeOut:item.fadeOut ?? 0, voice:item.voice ?? false, transitionDuration:item.transitionDuration ?? .25, waveform:item.waveform ?? [] },
        };
      });
      const result = await saveMontageAtomically(supabase, id, montagePayload, payload, montageVersionRef.current);
      // Playlist sources remain available after saving or deleting film segments.
      montageVersionRef.current = result.updated_at;
      savedFingerprintRef.current = fingerprint;
      if (draftScope?.key && !recoveryDraft) void discardMontageDraft(draftScope.key, fingerprint).catch(() => {});
      failedFingerprintRef.current = "";
      loadedKeyRef.current = `${teamId}:${result.id}`;
      setMontageId(result.id);
      setMontages(rows => [{ ...montagePayload, id: result.id, updated_at: result.updated_at } as MontageRow, ...rows.filter(row => row.id !== result.id)]);
      setSaveState("saved");
      flash("Montage enregistré ✓");
    } catch (error) {
      failedFingerprintRef.current = fingerprint;
      setSaveState("error");
      flash(error instanceof Error ? error.message : "Enregistrement impossible.");
    } finally {
      saveBusyRef.current = false;
      setSaving(false);
    }
  };
  const saveLatestRef = useRef(saveMontage);
  saveLatestRef.current = saveMontage;

  // Historique non destructif + autosave. Chaque mutation de timeline reste réversible.
  useEffect(() => {
    if (!hydratedRef.current) return;
    if (historyApplyingRef.current) { historyApplyingRef.current = false; return; }
    const snapshot = items.map((row) => ({ ...row, annotations: row.annotations.map((a)=>({...a})) }));
    const current = historyRef.current[historyIndexRef.current];
    if (current && JSON.stringify(current) === JSON.stringify(snapshot)) return;
    historyRef.current = historyRef.current.slice(0, historyIndexRef.current + 1);
    historyRef.current.push(snapshot);
    if (historyRef.current.length > 60) historyRef.current.shift();
    historyIndexRef.current = historyRef.current.length - 1;
    setHistoryAvailability({ undo: historyIndexRef.current > 0, redo: false });
  }, [items]);

  const undoEdit = useCallback(() => {
    if (historyIndexRef.current <= 0) return;
    historyIndexRef.current -= 1; historyApplyingRef.current = true;
    setHistoryAvailability({ undo: historyIndexRef.current > 0, redo: true });
    setMontagePlaying(false); setClipPreviewIndex(null);
    setItems(historyRef.current[historyIndexRef.current].map(row=>({...row,annotations:row.annotations.map(a=>({...a}))})));
  }, []);
  const redoEdit = useCallback(() => {
    if (historyIndexRef.current >= historyRef.current.length - 1) return;
    historyIndexRef.current += 1; historyApplyingRef.current = true;
    setHistoryAvailability({ undo: true, redo: historyIndexRef.current < historyRef.current.length - 1 });
    setMontagePlaying(false); setClipPreviewIndex(null);
    setItems(historyRef.current[historyIndexRef.current].map(row=>({...row,annotations:row.annotations.map(a=>({...a}))})));
  }, []);


  useEffect(() => {
    if (!hydratedRef.current || !teamId || !editorReady || !draftIsReady || recoveryDraft || saving) return;
    const fingerprint = draftFingerprint(items, title, coachNote, assignedPlayerId, projectClips);
    if (fingerprint === savedFingerprintRef.current || fingerprint === failedFingerprintRef.current) return;
    const timer=window.setTimeout(()=>{ void saveLatestRef.current(); }, 900);
    return()=>window.clearTimeout(timer);
    // autosave volontairement déclenché par l'état éditable du projet
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, projectClips, title, coachNote, assignedPlayerId, teamId, editorReady, draftIsReady, recoveryDraft, saving]);

  const renderMontage = async () => {
    if (!montageId) {
      flash("Enregistre d'abord le montage.");
      return;
    }

    setRendering(true);

    try {
      const response = await fetch("/api/montages/render", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ montageId, playbackRate }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Rendu impossible.");
      }

      flash("Rendu MP4 lancé.");
    } catch (error) {
      flash(error instanceof Error ? error.message : "Rendu impossible.");
    } finally {
      setRendering(false);
    }
  };

  const refreshExport = async () => {
    if (!montageId) {
      flash("Enregistre d'abord le montage.");
      return;
    }

    const { data, error } = await supabase
      .from("livestat_montages")
      .select("export_url")
      .eq("id", montageId)
      .maybeSingle();

    if (error) {
      flash(error.message);
      return;
    }

    setExportUrl(String(data?.export_url || ""));
    setShareOpen(true);
  };

  const share = async (kind: "mail" | "whatsapp" | "copy" | "native") => {
    if (!exportUrl) {
      flash("Le MP4 n'est pas encore disponible.");
      return;
    }

    const text = `${title} - ${exportUrl}`;

    if (kind === "mail") {
      window.location.href = `mailto:${encodeURIComponent(
        recipient,
      )}?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(text)}`;
    }

    if (kind === "whatsapp") {
      window.open(
        `https://wa.me/${recipient.replace(/\D/g, "")}?text=${encodeURIComponent(
          text,
        )}`,
        "_blank",
      );
    }

    if (kind === "copy") {
      await navigator.clipboard.writeText(exportUrl);
      flash("Lien copié.");
    }

    if (kind === "native" && navigator.share) {
      await navigator.share({ title, text: title, url: exportUrl });
    }
  };

  const pointer = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x:
        (event.clientX - rect.left) *
        (event.currentTarget.width / rect.width),
      y:
        (event.clientY - rect.top) *
        (event.currentTarget.height / rect.height),
    };
  };

  const itemDuration = montageItemDuration;

  const timelineStartOf = (item: MontageItem, index: number) =>
    item.timeline_start ?? items.slice(0, index).reduce((sum, row) => sum + itemDuration(row), 0);

  const timelineEntries = useMemo(() => items.map((item, index) => ({
    item, index, start: item.timeline_start ?? 0,
    end: (item.timeline_start ?? 0) + montageItemDuration(item),
  })), [items]);
  const totalDuration = useMemo(() => timelineEntries.reduce((end, entry) => Math.max(end, entry.end), 0), [timelineEntries]);

  const activeEntryAt = (track: "video" | "overlay" | "audio", time: number) =>
    timelineEntries.find(({ item, start, end }) => montageTrack(item) === track && time >= start && time < end);

  const activeVideoEntry = activeEntryAt("video", playhead);
  const activeOverlayEntries = timelineEntries.filter(({ item, start, end }) =>
    montageTrack(item) === "overlay" && playhead >= start && playhead < end);
  const activeAudioEntry = activeEntryAt("audio", playhead);
  const playingItem = activeVideoEntry?.item;
  const playingSource = actionVideoUrl(playingItem?.action, matchMap);
  const sourceDuration = playingItem ? Math.max(.1, playingItem.clip_end - playingItem.clip_start) : 0;
  const clipRate = clamp(playingItem?.playbackRate ?? 1, .25, 4);
  const passDuration = sourceDuration / clipRate;
  const repeatCount = Math.max(1, Math.round(playingItem?.repeatCount ?? 1));
  const pass = playingItem?.item_type === "clip" && activeVideoEntry
    ? Math.min(repeatCount - 1, Math.floor((playhead - activeVideoEntry.start + 1e-8) / passDuration))
    : 0;
  const nextVideoStart = timelineEntries.find(({ item, start }) =>
    montageTrack(item) === "video" && start > playhead)?.start ?? totalDuration;

  useEffect(() => {
    if (!montagePlaying) return;
    const entry = activeVideoEntry;
    const item = entry?.item;
    const video = videoRef.current;
    const needsVideo = item?.item_type === "clip" || item?.item_type === "freeze";
    if (entry && needsVideo && (!video || !playingSource || failedVideos.includes(playingSource))) {
      setSelectedIndex(entry.index);
      setPlayhead(entry.start);
      setMontagePlaying(false);
      flash("Vidéo indisponible pour ce clip. Reconnecte le fichier du match.");
      return;
    }

    const segmentStart = entry ? entry.start + pass * passDuration : playheadRef.current;
    const segmentEnd = entry
      ? item?.item_type === "clip" && pass < repeatCount - 1 ? segmentStart + passDuration : entry.end
      : nextVideoStart;
    let position = clamp(playheadRef.current, segmentStart, segmentEnd);
    let frame = 0;
    let lastFrame = 0;
    let lastPublished = 0;
    let stopped = false;
    let ready = !needsVideo;
    const freeze = item?.item_type === "freeze";

    const stop = (message: string) => {
      if (stopped) return;
      if (entry) setSelectedIndex(entry.index);
      setMontagePlaying(false);
      flash(message);
    };
    const prepareVideo = () => {
      if (!video || !item || stopped) return;
      const target = freeze
        ? numberValue(item.freeze_time ?? item.clip_start)
        : item.clip_start + (position - segmentStart) * clipRate;
      if (Number.isFinite(video.duration) && target >= video.duration) {
        stop("Le début de ce clip dépasse la durée de la vidéo.");
        return;
      }
      video.playbackRate = playbackRate * clipRate;
      if (Math.abs(video.currentTime - target) > .035) video.currentTime = target;
      ready = true;
      if (!freeze) void video.play().catch(error => {
        if (error?.name !== "AbortError") stop("La lecture n’a pas démarré. Appuie de nouveau sur Lire.");
      });
    };
    if (needsVideo && video) {
      video.pause();
      if (video.readyState >= 1 && video.currentSrc === video.src) prepareVideo();
      else video.addEventListener("loadedmetadata", prepareVideo, { once: true });
    }

    const tick = (now: number) => {
      const elapsed = lastFrame ? (now - lastFrame) / 1000 : 0;
      lastFrame = now;
      if (ready && (!needsVideo || (video && !video.seeking && video.readyState >= 2))) {
        if (needsVideo && video && item && !freeze) {
          if (video.ended && video.currentTime < item.clip_end - .08) {
            stop("La vidéo se termine avant la fin du clip.");
            return;
          }
          const passEnd = item.clip_start + (segmentEnd - segmentStart) * clipRate;
          position = video.ended || video.currentTime >= passEnd - .005
            ? segmentEnd
            : Math.max(position, segmentStart + (video.currentTime - item.clip_start) / clipRate);
        } else {
          position += Math.min(elapsed, .1) * playbackRate;
        }
        if (position >= segmentEnd) {
          if (entry && projectionLoop.current === entry.index && video && item?.item_type === "clip") {
            position = segmentStart;
            video.currentTime = item.clip_start;
            setPlayhead(segmentStart);
            frame = requestAnimationFrame(tick);
            return;
          }
          const canvas = transitionFrame.current;
          if (canvas && video?.videoWidth && video.readyState >= 2) {
            const context = canvas.getContext("2d");
            const width = Math.min(canvas.width,canvas.height*video.videoWidth/video.videoHeight);
            const height = width*video.videoHeight/video.videoWidth;
            if (context) {
              context.fillStyle = "#000";
              context.fillRect(0,0,canvas.width,canvas.height);
              context.drawImage(video,(canvas.width-width)/2,(canvas.height-height)/2,width,height);
            }
          }
          setPlayhead(segmentEnd);
          if (segmentEnd >= totalDuration) {
            if (entry) setSelectedIndex(entry.index);
            setMontagePlaying(false);
          }
          return;
        }
        if (now - lastPublished >= 80) {
          lastPublished = now;
          setPlayhead(position);
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      video?.removeEventListener("loadedmetadata", prepareVideo);
      video?.pause();
    };
  }, [montagePlaying, activeVideoEntry, nextVideoStart, playingSource, failedVideos, pass, passDuration, repeatCount, clipRate, playbackRate, totalDuration, flash]);

  useEffect(() => {
    const audio = montageAudioRef.current;
    if (!audio) return;
    if (!montagePlaying || !activeAudioEntry) {
      audio.pause();
      return;
    }
    const { item, start } = activeAudioEntry;
    const src = item.asset_url || item.image_url || "";
    if (!src) return;
    if (audio.src !== src) audio.src = src;
    const elapsed = playhead-start;
    audio.volume = clamp(item.volume ?? 1,0,1) * clamp(Math.min(
      item.fadeIn ? elapsed/item.fadeIn : 1,
      item.fadeOut ? (itemDuration(item)-elapsed)/item.fadeOut : 1,
    ),0,1);
    audio.playbackRate = playbackRate;
    const target = Math.max(0, playhead - start);
    if (!audio.seeking && Math.abs(audio.currentTime - target) > 0.7) audio.currentTime = target;
    if (audio.paused) void audio.play().catch(() => {});
  }, [montagePlaying, playhead, activeAudioEntry?.index, playbackRate]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.volume = clamp(playingItem?.volume ?? 1,0,1) * (activeAudioEntry?.item.voice ? .25 : 1);
  }, [playingItem?.volume, activeAudioEntry?.item.voice, playingSource]);

  const previewActions = useMemo(() => {
    let source = filteredActions;
    if (libraryView === "project") {
      const byId = new Map(source.map(action => [action.id, action]));
      return projectClips.flatMap(clip => {
        const action = byId.get(clip.actionId);
        return action ? [{ ...action, clip_title: clip.title, ...resolveStoredClipBounds(action, clip.start, clip.end) }] : [];
      });
    }
    if (libraryView === "favorites") {
      source = source.filter((action) => favoriteActionIds.includes(String(action.id)));
    }
    if (libraryView === "received") {
      const ids = new Set([...receivedClips.map(clip => clip.actionId), ...themes.filter(theme => theme.name === RECEIVED_PLAYLIST_NAME).flatMap(theme => theme.actionIds), ...items.filter(item=>item.item_type==="clip").map(item=>item.action_id)]);
      source = source.filter(action => ids.has(action.id));
    }
    return [...source].sort((a, b) => {
      if (clipSort === "received") { const rank = (action: ActionRow) => receivedById.get(String(action.id))?.index ?? -1; const delta = rank(b) - rank(a); if (delta) return delta; }
      if (clipSort === "player") return clipLabel(a).localeCompare(clipLabel(b), "fr");
      if (clipSort === "action") return String(a.action_type || "").localeCompare(String(b.action_type || ""), "fr");
      const date = (row: ActionRow) => String(matchMap.get(String(row.match_id))?.match_date || "");
      return clipSort === "oldest" ? date(a).localeCompare(date(b)) : date(b).localeCompare(date(a));
    });
  }, [filteredActions, projectClips, favoriteActionIds, libraryView, receivedClips, themes, items, clipSort, matchMap, receivedById, players, tags]);

  useEffect(() => {
    const restored = restoredMatchView.current;
    restoredMatchView.current = null;
    setClipLimit(restored?.limit ?? 48);
    setClipPreviewIndex(null);
    const frame = window.requestAnimationFrame(() => {
      if (clipList.current) clipList.current.scrollTop = restored?.position ?? 0;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [search, filter, clipQuarter, selectedMatchFilter, selectedActionFilter, selectedPlayerFilter, selectedSystemFilter, selectedContextFilter, selectedThemeId, libraryView, clipSort]);

  const previewSource = chosenPreview ?? (clipPreviewIndex == null ? null : previewActions[clipPreviewIndex] || null);
  const activeTrim = trimDraft && trimDraft.id === previewSource?.id ? trimDraft : null;
  useEffect(() => { setTrimDraft(null); }, [previewSource?.id]);
  const previewTrim = previewSource ? sourceTrims[previewSource.id] : undefined;
  const previewAction = useMemo(() => previewSource && previewTrim
    ? { ...previewSource, ...previewTrim }
    : previewSource, [previewSource, previewTrim]);

  useEffect(() => {
    setClipPreviewPlaying(false);
  }, [previewAction?.id]);

  useEffect(() => {
    if (!previewAction?.match_id || !teamId) return;
    void restoreMatchVideoForClip(String(previewAction.match_id), teamId).catch(() => {});
  }, [previewAction?.id, teamId]);

  const toggleFavorite = async (actionId: string) => {
    const userResponse = await supabase.auth.getUser();
    const userId = userResponse.data.user?.id;
    if (!userId || !teamId) return;

    const isFavorite = favoriteActionIds.includes(actionId);
    setFavoriteActionIds((current) =>
      isFavorite ? current.filter((id) => id !== actionId) : [...current, actionId],
    );

    if (isFavorite) {
      const { error } = await supabase
        .from("livestat_clip_favorites")
        .delete()
        .eq("user_id", userId)
        .eq("team_id", teamId)
        .eq("action_id", actionId);
      if (error) flash(error.message);
    } else {
      const { error } = await supabase
        .from("livestat_clip_favorites")
        .upsert(
          { user_id: userId, team_id: teamId, action_id: actionId },
          { onConflict: "user_id,team_id,action_id" },
        );
      if (error) flash(error.message);
    }
  };

  const createTheme = async () => {
    const name = window.prompt("Nom de la playlist");
    if (!name?.trim() || !teamId) return;

    const userResponse = await supabase.auth.getUser();
    const userId = userResponse.data.user?.id;
    if (!userId) return;

    const { data, error } = await supabase
      .from("livestat_clip_themes")
      .insert({
        user_id: userId,
        team_id: teamId,
        name: name.trim(),
        sort_order: themes.length,
      })
      .select("id,name")
      .single();

    if (error || !data) {
      flash(error?.message || "Création de la playlist impossible");
      return;
    }

    setThemes((current) => [...current, { id: String(data.id), name: String(data.name), actionIds: [] }]);
    setPanelTab("playlists");
  };

  const addActionToTheme = async (themeId: string, actionId: string) => {
    const userResponse = await supabase.auth.getUser();
    const userId = userResponse.data.user?.id;
    if (!userId) return;

    const { error } = await supabase
      .from("livestat_clip_theme_items")
      .upsert(
        { theme_id: themeId, user_id: userId, action_id: actionId },
        { onConflict: "theme_id,action_id" },
      );

    if (error) {
      flash(error.message);
      return;
    }

    setThemes((current) =>
      current.map((theme) =>
        theme.id === themeId && !theme.actionIds.includes(actionId)
          ? { ...theme, actionIds: [...theme.actionIds, actionId] }
          : theme,
      ),
    );
    flash("Clip ajouté à la playlist");
  };


  const renamePlaylist = async (playlist: ClipTheme) => {
    const name = window.prompt("Nouveau nom de la playlist", playlist.name);
    if (!name?.trim() || name.trim() === playlist.name) return;
    const { error } = await supabase.from("livestat_clip_themes").update({ name: name.trim() }).eq("id", playlist.id);
    if (error) { flash(error.message); return; }
    setThemes((rows) => rows.map((row) => row.id === playlist.id ? { ...row, name: name.trim() } : row));
    flash("Playlist renommée");
  };

  const deletePlaylist = async (playlist: ClipTheme) => {
    if (!window.confirm(`Supprimer la playlist « ${playlist.name} » ? Les clips resteront disponibles dans la bibliothèque.`)) return;
    const { error: itemError } = await supabase.from("livestat_clip_theme_items").delete().eq("theme_id", playlist.id);
    if (itemError) { flash(itemError.message); return; }
    const { error } = await supabase.from("livestat_clip_themes").delete().eq("id", playlist.id);
    if (error) { flash(error.message); return; }
    setThemes((rows) => rows.filter((row) => row.id !== playlist.id));
    if (selectedThemeId === playlist.id) setSelectedThemeId("");
    flash("Playlist supprimée");
  };

  const openClipCollection = (view: LibraryView) => { setPanelTab("clips"); setLibraryView(view); setSelectedThemeId(""); };

  const openPlaylist = (playlist: ClipTheme) => {
    setPanelTab("clips");
    setLibraryView("playlists");
    setSelectedThemeId(playlist.id);
    setSearch("");
    setFilter("all");
  };

  const removeActionFromPlaylist = async (playlistId: string, actionId: string) => {
    const { error } = await supabase.from("livestat_clip_theme_items").delete().eq("theme_id", playlistId).eq("action_id", actionId);
    if (error) { flash(error.message); return; }
    setThemes((rows) => rows.map((row) => row.id === playlistId ? { ...row, actionIds: row.actionIds.filter((id) => id !== actionId) } : row));
    flash("Clip retiré de la playlist");
  };

  const addPlaylistToMontage = (playlist: ClipTheme) => {
    const rows = actions.filter((action) => playlist.actionIds.includes(String(action.id)));
    if (!rows.length) { flash("Cette playlist est vide."); return; }
    const validRows = rows.filter(hasMontageBounds);
    if (validRows.length !== rows.length) { flash("Certains clips n’ont pas de bornes vidéo. Aucun ajout effectué."); return; }
    rows.forEach((action) => addAction(action));
    setSelectedIndex(items.length + rows.length - 1);
    flash(`${rows.length} clip${rows.length > 1 ? "s" : ""} ajouté${rows.length > 1 ? "s" : ""} au montage`);
  };

  const addDesignItem = (type: "title" | "text", value = type === "title" ? "Nouveau titre" : "Nouveau texte") => {
    if (!value?.trim()) return;
    setPanelTab("settings");
    setToolTab("titles");
    const placement = type === "title" ? titlePlacement : "overlay";
    const titleFormatting: Partial<MontageItem> = type !== "title" ? {} : {
      center: {},
      "lower-third": { x: 27, y: 82, width: 46, height: 15, fontSize: 32, background: "#301822" },
      chapter: { x: 50, y: 23, width: 76, height: 18, fontSize: 42, background: "#6B1A2C" },
      score: { x: 50, y: 50, width: 48, height: 24, fontSize: 52, color: "#D4A24C", background: "#6B1A2C" },
      credits: { x: 50, y: 68, width: 80, height: 20, fontSize: 32, color: "#D4A24C" },
    }[titleStyle];
    const requested = titleTarget === "" ? (selected?.item_type === "clip" ? selectedIndex : items.findIndex(item=>item.item_type==='clip')) : Number(titleTarget);
    const targetIndex = requested >= 0 && items[requested]?.item_type === 'clip' ? requested : -1;
    const insertAt = placement === 'video' ? (targetIndex >= 0 ? targetIndex : items.length) : insertionIndex();
    const titleStart = targetIndex >= 0 ? timelineStartOf(items[targetIndex],targetIndex) : placement==='video' ? items.filter(item=>montageTrack(item)==='video').reduce((sum,item)=>sum+itemDuration(item),0) : playhead;
    setItems((current) => {
      const next: MontageItem = {
        action_id: `design:${uid()}`,
        sort_order: insertAt,
        item_type: type,
        title: type === "title" ? value.trim() : "Texte",
        note: type === "text" ? value.trim() : "",
        clip_start: 0,
        clip_end: 0,
        duration: 4,
        image_url: "",
        freeze_time: null,
        freeze_duration: null,
        annotations: [],
        track: placement,
        timeline_start: titleStart,
        ...titleFormatting,
      };
      const rows = [...current];
      rows.splice(insertAt, 0, next);
      return rows.map((item, index) => ({ ...item, sort_order: index }));
    });
    setSelectedIndex(insertAt);
    setPlayhead(titleStart);
    setClipPreviewIndex(null);
    setMontagePlaying(false);
  };

  const uploadImageItem = async (file: File) => {
    setDesignUploading(true);
    try {
      const { data: authData, error: authError } = await supabase.auth.getUser();
      if (authError || !authData.user) throw authError || new Error("Utilisateur non connecté");
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "-");
      const objectPath = `${authData.user.id}/${teamId || "sans-equipe"}/editor/${Date.now()}-${safeName}`;
      const { error: uploadError } = await supabase.storage
        .from("livestat-montages")
        .upload(objectPath, file, { upsert: false, contentType: file.type || undefined });
      if (uploadError) throw uploadError;
      const { data } = supabase.storage.from("livestat-montages").getPublicUrl(objectPath);
      const imageUrl = data.publicUrl;
      const insertAt = insertionIndex();
      setItems((current) => {
        const next: MontageItem = {
          action_id: `image:${uid()}`,
          sort_order: insertAt,
          item_type: "image",
          title: file.name,
          note: "",
          clip_start: 0,
          clip_end: 0,
          duration: 4,
          image_url: imageUrl,
          freeze_time: null,
          freeze_duration: null,
          annotations: [],
          track: "overlay",
          timeline_start: playhead,
        };
        const rows = [...current];
        rows.splice(insertAt, 0, next);
        return rows.map((item, index) => ({ ...item, sort_order: index }));
      });
      setSelectedIndex(insertAt);
    setClipPreviewIndex(null);
    setMontagePlaying(false);
      flash("Image ajoutée au montage");
    } catch (error) {
      flash(error instanceof Error ? error.message : "Import image impossible.");
    } finally {
      setDesignUploading(false);
      if (imageInputRef.current) imageInputRef.current.value = "";
    }
  };

  const uploadAudioItem = async (file: File, voice = false) => {
    if (!teamId) return;
    setAudioUploading(true);
    try {
      const { data: authData, error: authError } = await supabase.auth.getUser();
      if (authError || !authData.user) throw authError || new Error("Utilisateur non connecté");

      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "-");
      const objectPath = `${authData.user.id}/${teamId}/editor/audio/${Date.now()}-${safeName}`;

      const { error: uploadError } = await supabase.storage
        .from("livestat-montages")
        .upload(objectPath, file, {
          upsert: false,
          contentType: file.type || "audio/mpeg",
        });
      if (uploadError) throw uploadError;

      const { data } = supabase.storage.from("livestat-montages").getPublicUrl(objectPath);
      const assetUrl = data.publicUrl;
      const waveform: number[] = [];
      const context = new AudioContext();
      try {
        const samples = (await context.decodeAudioData(await file.arrayBuffer())).getChannelData(0);
        const size = Math.max(1,Math.floor(samples.length/72));
        for (let index=0; index<72; index++) {
          let maximum = 0;
          for (let point=index*size;point<Math.min(samples.length,(index+1)*size);point+=6) maximum = Math.max(maximum,Math.abs(samples[point]));
          waveform.push(maximum);
        }
      } catch {
        // Playback may support codecs unavailable to the waveform decoder.
      } finally { await context.close(); }
      const audio = document.createElement("audio");
      audio.preload = "metadata";
      audio.src = assetUrl;
      const duration = await new Promise<number>((resolve) => {
        const done = () => resolve(Number.isFinite(audio.duration) ? audio.duration : 10);
        audio.addEventListener("loadedmetadata", done, { once: true });
        audio.addEventListener("error", () => resolve(10), { once: true });
      });

      const insertAt = insertionIndex();
      setItems((current) => {
        const next: MontageItem = {
          action_id: `audio:${uid()}`,
          sort_order: insertAt,
          item_type: "audio",
          title: file.name,
          note: "",
          clip_start: 0,
          clip_end: duration,
          duration,
          image_url: assetUrl,
          asset_url: assetUrl,
          freeze_time: null,
          freeze_duration: null,
          annotations: [],
          track: "audio",
          timeline_start: playhead,
          volume: 1, waveform, voice,
        };
        const rows = [...current];
        rows.splice(insertAt, 0, next);
        return rows.map((item, index) => ({ ...item, sort_order: index }));
      });
      setSelectedIndex(insertAt);
    setClipPreviewIndex(null);
    setMontagePlaying(false);
      flash("Audio ajouté au montage");
    } catch (error) {
      flash(error instanceof Error ? error.message : "Import audio impossible.");
    } finally {
      setAudioUploading(false);
      if (audioInputRef.current) audioInputRef.current.value = "";
    }
  };

  const addFreezeItem = () => {
    if (!selected || selected.item_type !== "clip") {
      flash("Sélectionne d'abord un clip.");
      return;
    }
    const current = numberValue(videoRef.current?.currentTime ?? selected.clip_start);
    const insertAt = insertionIndex();
    setItems((list) => {
      const next: MontageItem = {
        action_id: `freeze:${uid()}`,
        sort_order: insertAt,
        item_type: "freeze",
        title: "Arrêt sur image",
        note: "",
        clip_start: current,
        clip_end: current,
        duration: 2,
        image_url: "",
        freeze_time: current,
        freeze_duration: 2,
        annotations: selected.annotations,
        action: selected.action,
        track: "video",
        timeline_start: playhead,
      };
      const rows = [...list];
      rows.splice(insertAt, 0, next);
      return rows.map((item, index) => ({ ...item, sort_order: index }));
    });
    setSelectedIndex(insertAt);
    setClipPreviewIndex(null);
    setMontagePlaying(false);
  };

  const toggleVoiceRecording = async () => {
    if (voiceRecorder.current) {
      if (voiceRecorder.current.state !== "inactive") voiceRecorder.current.stop();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio:true });
      let recorder: MediaRecorder;
      try { recorder = new MediaRecorder(stream); }
      catch (error) { stream.getTracks().forEach(track => track.stop()); throw error; }
      const chunks: Blob[] = [];
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      recorder.onstop = () => {
        stream.getTracks().forEach(track => track.stop());
        voiceRecorder.current = null;
        setRecordingVoice(false);
        if (!chunks.length) return;
        const type = recorder.mimeType || chunks[0].type;
        void uploadAudioItem(new File(chunks,`Voix-off.${type.includes("mp4") ? "m4a" : "webm"}`,{type}),true);
      };
      voiceRecorder.current = recorder;
      recorder.start();
      setRecordingVoice(true);
    } catch { flash("Le microphone n’est pas accessible."); }
  };
  useEffect(() => () => {
    const recorder = voiceRecorder.current;
    if (recorder && recorder.state !== "inactive") {
      recorder.onstop = null;
      recorder.stop();
      recorder.stream.getTracks().forEach(track => track.stop());
    }
  }, []);

  useEffect(() => {
    if (!previewAction) return;
    videoRef.current?.pause();
    setMontagePlaying(false);
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;

      if (event.key === "Escape") {
        setClipPreviewIndex(null);
        return;
      }
      if (target?.closest("button, a, [contenteditable=true]")) return;
      if (event.key === "Enter" && previewAction) {
        event.preventDefault();
        addAction(previewAction);
        return;
      }
      if ((event.key === "f" || event.key === "F") && previewAction) {
        event.preventDefault();
        toggleFavorite(String(previewAction.id));
        return;
      }
      if (!chosenPreview && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
        event.preventDefault();
        setClipPreviewIndex(index => clamp((index ?? 0) + (event.key === "ArrowRight" ? 1 : -1), 0, previewActions.length - 1));
      }
      if (event.code === "Space") {
        event.preventDefault();
        const video = clipPreviewVideoRef.current;
        if (!video) return;
        if (video.paused) void video.play();
        else video.pause();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [clipPreviewIndex, previewAction, previewActions.length, flash]);

  const previewSourceUrl = actionVideoUrl(previewAction ?? undefined, matchMap);
  const previewVideo = failedVideos.includes(previewSourceUrl) ? "" : previewSourceUrl;

  useEffect(() => {
    const video = clipPreviewVideoRef.current;
    if (!video || !previewAction || !hasMontageBounds(previewAction) || activeTrim) return;
    const start = clipStart(previewAction);
    const end = clipEnd(previewAction);
    const seek = () => {
      video.currentTime = start;
      if (video.paused) void video.play().catch(error => {
        if (error?.name !== "NotAllowedError" || clipPreviewVideoRef.current !== video) return;
        video.muted = true;
        void video.play().catch(() => {});
      });
    };
    if (video.readyState >= 1 && video.currentSrc === video.src) seek();
    else video.addEventListener("loadedmetadata", seek, { once: true });
    let completed = false;
    const tick = () => {
      if (video.currentTime < end && !video.ended) { completed = false; return; }
      if (completed) return;
      completed = true;
      if (!chosenPreview && previewMode === "loop") {
        video.currentTime = start;
        if (video.paused) void video.play().catch(() => {});
        return;
      }
      video.pause();
      if (!chosenPreview && previewMode === "continuous" && clipPreviewIndex != null && clipPreviewIndex + 1 < previewActions.length) {
        setClipPreviewIndex(clipPreviewIndex + 1);
      } else {
        video.currentTime = Math.min(end, video.duration || end);
      }
    };
    video.addEventListener("timeupdate", tick);
    video.addEventListener("ended", tick);
    return () => {
      video.removeEventListener("loadedmetadata", seek);
      video.removeEventListener("timeupdate", tick);
      video.removeEventListener("ended", tick);
    };
  }, [previewAction, previewMode, clipPreviewIndex, previewActions.length, previewVideo, Boolean(activeTrim)]);

  const toggleLibrarySelection = (actionId: string) => {
    setLibrarySelection((current) =>
      current.includes(actionId) ? current.filter((id) => id !== actionId) : [...current, actionId],
    );
  };

  const addSelectedLibraryClips = () => {
    const selectedActions = librarySelection.flatMap(id => {
      const action = libraryView === "project" ? previewActions.find(row => row.id === id) : actionsById.get(id);
      return action ? [libraryView === "project" ? action : withReceivedDetails(action)] : [];
    });
    const playable = selectedActions.filter(hasMontageBounds);
    if (!addActions(playable)) {
      flash("Aucun clip sélectionné n’a de bornes vidéo exploitables.");
      return;
    }
    const added = new Set(playable.map(action => String(action.id)));
    const remaining = librarySelection.filter(id => !added.has(id));
    flash(`${playable.length} clip(s) ajouté(s)${remaining.length ? ` · ${remaining.length} conservé(s) dans la sélection, bornes indisponibles` : ""}`);
    setLibrarySelection(remaining);
  };

  const presentMontage = async () => {
    if (!items.length) {
      flash("Ajoute d'abord des éléments au montage.");
      return;
    }
    setClipPreviewIndex(null);
    projectionLoop.current = loopProjection && selected?.item_type === "clip" ? selectedIndex : null;
    setPlayhead(projectionLoop.current !== null && selected ? timelineStartOf(selected,selectedIndex) : 0);
    setMontagePlaying(true);
    const stage = document.querySelector<HTMLElement>(".mp-stage");
    if (stage?.requestFullscreen) {
      try { await stage.requestFullscreen(); } catch { /* plein écran facultatif */ }
    }
  };

  const selectedIsOverlay = selected && montageTrack(selected) === 'overlay';
  const stageEntry = montagePlaying || selectedIsOverlay ? activeVideoEntry : (selected ? { item: selected, index: selectedIndex, start: timelineStartOf(selected, selectedIndex) } : undefined);
  const visibleOverlayEntries = montagePlaying ? activeOverlayEntries : selectedIsOverlay ? [{item:selected,index:selectedIndex,start:timelineStartOf(selected,selectedIndex)}] : activeOverlayEntries;
  const stageItem = stageEntry?.item;
  const stageSourceUrl = actionVideoUrl(stageItem?.action, matchMap);
  const stageVideo = failedVideos.includes(stageSourceUrl) ? "" : stageSourceUrl;
  const failVideo = (url: string) => {
    setFailedVideos(current => current.includes(url) ? current : [...current, url]);
    setMontagePlaying(false);
    flash("Vidéo indisponible. Reconnecte le fichier du match pour continuer.");
  };
  const activateDrawing = (mode: Drawing["kind"]) => {
    setDrawMode(mode);
    setToolTab("draw");
    setMontagePlaying(false);
    setClipPreviewIndex(null);
  };
  const selectTimelineItem = (index: number) => {
    if (!items[index]) return;
    setMontagePlaying(false);
    setClipPreviewIndex(null);
    setSelectedIndex(index);
    setPlayhead(timelineStartOf(items[index], index));
  };
  const chooseClips = () => {
    setCompactPanel("library");
    setPanelTab("clips");
    if (!previewActions.length) openClipCollection("all");
    window.requestAnimationFrame(() => {
      document.querySelector<HTMLElement>(".mp-match-clips")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      document.querySelector<HTMLInputElement>(".mp-clips-search")?.focus({ preventScroll: true });
    });
  };
  const timelineScale = 16 * timelineZoom;
  const timelineWidth = Math.max(600,totalDuration * timelineScale + 64);
  const overlaySlots = new Map<number,number>();
  const slotEnds: number[] = [];
  items.map((item,index)=>({item,index})).filter(({item})=>montageTrack(item)==='overlay')
    .sort((a,b)=>(a.item.timeline_start ?? 0)-(b.item.timeline_start ?? 0)).forEach(({item,index})=>{
      const start=item.timeline_start ?? 0;
      let slot=slotEnds.findIndex(end=>end<=start);
      if(slot<0) slot=slotEnds.length;
      slotEnds[slot]=start+itemDuration(item);overlaySlots.set(index,slot);
    });
  const timelineTimeAt = (event: React.DragEvent<HTMLElement> | React.MouseEvent<HTMLElement>) => {
    const body=event.currentTarget.closest('.mp-lane-body') || event.currentTarget;
    return Math.max(0,Math.round(((event.clientX-body.getBoundingClientRect().left)/timelineScale)*10)/10);
  };
  const dropOnTrack = (event: React.DragEvent<HTMLElement>, track: 'video'|'overlay'|'audio', beforeIndex?: number) => {
    event.preventDefault();event.stopPropagation();setMontagePlaying(false);
    const raw=event.dataTransfer.getData('text/mybasket-story-index');
    const time=timelineTimeAt(event);
    if(raw==='') {
      if(track!=='video') {flash('Dépose les clips sur la piste Clips.');return;}
      const sourceId = event.dataTransfer.getData('text/mybasket-action');
      const action = previewActions.find(row => row.id === sourceId) ?? actionsById.get(sourceId);
      if(action) {
        const target=beforeIndex ?? items.findIndex((item,index)=>montageTrack(item)==='video' && timelineStartOf(item,index)+itemDuration(item)/2>time);
        addAction(action,target<0 ? items.length : target);
      }
      return;
    }
    const from=Number(raw), item=items[from];
    if(!Number.isInteger(from)||!item) return;
    const design=['title','text','image'].includes(item.item_type);
    if((track==='audio')!==(item.item_type==='audio') || (!design && item.item_type!=='audio' && track!=='video')) {flash('Cet élément ne peut pas être placé sur cette piste.');return;}
    if(track==='video') {
      const target=beforeIndex ?? items.findIndex((row,index)=>index!==from && montageTrack(row)==='video' && timelineStartOf(row,index)+itemDuration(row)/2>time);
      const at=target<0 ? items.length : target;
      const next=[...items];next.splice(from,1);
      const destination=Math.max(0,at-(from<at?1:0));
      next.splice(destination,0,{...item,track:'video'});const sequenced=enforceTimelineSequence(next);setItems(sequenced);setSelectedIndex(destination);setPlayhead(sequenced[destination]?.timeline_start ?? 0);
    } else {
      setItems(current=>current.map((row,index)=>index===from?{...row,track,timeline_start:time,linkedClipId:undefined,linkedOffset:undefined}:row));setSelectedIndex(from);setPlayhead(time);
    }
    setClipPreviewIndex(null);setToolTab('edit');
  };
  const overlayStyle = (item: MontageItem): React.CSSProperties => ({
    left:`${item.x ?? 50}%`,top:`${item.y ?? 50}%`,width:`${item.width ?? (item.item_type==='image'?30:70)}%`,
    transform:`translate(-50%,-50%) rotate(${item.rotation ?? 0}deg)`,opacity:item.hidden?0:item.opacity ?? 1,
    fontSize:`${(item.fontSize ?? (item.item_type==='title'?48:30))/9.6}cqw`,fontFamily:item.fontFamily ?? 'Arial',fontWeight:item.fontWeight ?? 800,
    textAlign:item.textAlign ?? 'center',color:item.color ?? "#fff",background:item.background ?? 'transparent',padding:0,
  });
  const dragOverlay = (event: React.PointerEvent<HTMLElement>, item: MontageItem, index: number) => {
    if(item.locked || montagePlaying) return;
    event.preventDefault();event.stopPropagation();setSelectedIndex(index);
    const box=event.currentTarget.closest('.mp-stage')!.getBoundingClientRect();
    const origin={x:event.clientX,y:event.clientY};
    const move=(e:PointerEvent)=>setItems(current=>current.map((row,i)=>i===index?{...row,x:clamp((item.x ?? 50)+(e.clientX-origin.x)/box.width*100,0,100),y:clamp((item.y ?? 50)+(e.clientY-origin.y)/box.height*100,0,100)}:row));
    const up=()=>{window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',up);};
    window.addEventListener('pointermove',move);window.addEventListener('pointerup',up,{once:true});
  };
  const confirmDraftExit = () => !editorReady || draftFingerprint(items, title, coachNote, assignedPlayerId || "", projectClips) === savedFingerprintRef.current || window.confirm("Ce montage contient des modifications non enregistrées. Quitter ce montage ?");

  const stageSourceTime = stageItem
    ? stageItem.item_type === "freeze"
      ? numberValue(stageItem.freeze_time ?? stageItem.clip_start)
      : (() => {
          const sourceDuration = Math.max(0.1, stageItem.clip_end - stageItem.clip_start);
          const rate = clamp(stageItem.playbackRate ?? 1, 0.25, 4);
          const elapsed = Math.max(0, playhead - (stageEntry?.start ?? 0));
          return stageItem.clip_start + ((elapsed * rate) % sourceDuration);
        })()
    : 0;

  const visibleStageDrawings = (stageItem?.annotations || []).filter((drawing) => {
    const start = numberValue(drawing.start);
    const end = Math.max(start, numberValue(drawing.end));
    return stageSourceTime >= start && stageSourceTime <= end;
  });

  const filmItems = items.map((item, index) => ({ item, index })).filter(({ item }) => montageTrack(item) === "video")
    .sort((a, b) => timelineStartOf(a.item, a.index) - timelineStartOf(b.item, b.index));
  const otherItemCount = items.length - filmItems.length;

  function moveFilmItem(from: number, to: number) {
    if (from === to || !items[from] || !items[to]) return;
    const next = [...items];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    const ordered = enforceTimelineSequence(next);
    setItems(ordered);
    setMontagePlaying(false);
    setSelectedIndex(to);
    setPlayhead(ordered[to].timeline_start ?? 0);
  }

  const clipClipboard = useRef<MontageItem | null>(null);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target;
      if (event.defaultPrevented || event.isComposing || event.altKey || shareOpen ||
        (target instanceof HTMLElement && (target.isContentEditable || target.closest("input,textarea,select,dialog")))) return;

      const key = event.key.toLowerCase();
      if (event.metaKey || event.ctrlKey) {
        if (event.repeat || (event.shiftKey && key !== "z")) return;
        if (key === "z") {
          event.preventDefault();
          event.shiftKey ? redoEdit() : undoEdit();
        } else if (clipPreviewIndex == null && key === "v" && clipClipboard.current) {
          event.preventDefault();
          const source = clipClipboard.current;
          const index = montageTrack(source) === "video"
            ? items.findIndex((item, i) => montageTrack(item) === "video" && timelineStartOf(item, i) >= playhead - .001)
            : -1;
          const destination = index < 0 ? items.length : index;
          const copy: MontageItem = {
            ...source,
            id: undefined,
            action_id: source.item_type === "clip" ? source.action_id : `${source.item_type}:${uid()}`,
            annotations: source.annotations.map(annotation => ({ ...annotation, id: uid() })),
            timeline_start: playhead,
          };
          const next = [...items];
          next.splice(destination, 0, copy);
          const ordered = enforceTimelineSequence(next);
          setItems(ordered);
          setSelectedIndex(destination);
          setPlayhead(ordered[destination].timeline_start ?? 0);
          setMontagePlaying(false);
        } else if (clipPreviewIndex == null && selected && ["b", "c", "d", "x"].includes(key)) {
          if (key === "b" && selected.item_type !== "clip") return;
          event.preventDefault();
          if (key === "b") splitSelectedClip();
          if (key === "d") duplicateSelected();
          if (key === "c" || key === "x") {
            clipClipboard.current = selected;
            if (key === "x") {
              setMontagePlaying(false);
              removeItem(selectedIndex);
            }
            flash(key === "x" ? "Élément coupé" : "Élément copié");
          }
        }
        return;
      }

      if (previewAction || !items.length ||
        (target instanceof HTMLElement && target.closest("button,a,video") && !target.closest(".mp-story-card"))) return;
      if (key === "a" && document.fullscreenElement?.classList.contains("mp-stage")) {
        const entry = activeEntryAt("video",playhead);
        if (entry && ["clip","freeze"].includes(entry.item.item_type)) {
          event.preventDefault();
          setSelectedIndex(entry.index);
          activateDrawing("arrow");
        }
        return;
      }
      if (event.code === "Space" && !event.repeat) {
        event.preventDefault();
        if (playhead >= totalDuration) setPlayhead(0);
        setMontagePlaying(!montagePlaying);
      } else if (key === "arrowleft" || key === "arrowright") {
        event.preventDefault();
        setMontagePlaying(false);
        const next = clamp(playhead + (key === "arrowleft" ? -1 : 1) / 30, 0, totalDuration);
        const entry = filmItems.find(({ item, index }) => next >= timelineStartOf(item, index) && next < timelineStartOf(item, index) + itemDuration(item));
        if (entry) setSelectedIndex(entry.index);
        setPlayhead(next);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div ref={studioRef} data-layout={compactLayout ? "compact" : "large"} className={`montage-pro ${embedded ? "embedded" : ""} ${tacticalStyles.workspace}`} data-montage-studio data-advanced={advancedView} data-compact-panel={compactPanel}>
      <header className="mp-header">
        <div className="mp-brand">
          <a className="mp-logo" href="/mon-compte" aria-label="Retour à Mon compte" title="Retour à Mon compte" onClick={event => { if (!confirmDraftExit()) event.preventDefault(); }}>←</a>
          <div>
            <strong>Montage vidéo</strong>

          </div>
        </div>

        <div className="mp-project-name">
          <input value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Titre du montage" />
          <span className={`mp-save-pill ${saveState}`}>
            {saveState === "saving" ? "Sauvegarde…" : saveState === "error" ? (currentFingerprint === localSavedFingerprint ? "Copie locale · synchronisation à reprendre" : "Non enregistré") : saveState === "saved" ? "Sauvegardé" : montageId ? "Modifications en cours" : "Non enregistré"}
          </span>
        </div>

        <div className="mp-header-actions">
          <button type="button" aria-pressed={loopProjection} onClick={() => {setLoopProjection(!loopProjection);if (loopProjection) projectionLoop.current = null;}}>Boucle</button>
          <button onClick={presentMontage} disabled={!items.length}>▶ Présenter</button>
          <button ref={exportRef} onClick={exportMontageLocally} disabled={rendering || !items.length} className="mp-export-main">⇩ {rendering ? "Rendu…" : "Exporter"}</button>
          <button onClick={() => void saveMontage()} disabled={saving || loading || !teamId || Boolean(recoveryDraft)}>Enregistrer</button>
        </div>
      </header>

      {recoveryDraft && draftIsReady && <div className="mp-recovery"><span role="status">Une version non synchronisée est disponible sur cet appareil.</span> <button onClick={restoreDraft}>Restaurer le montage local</button>{!montageId && items.length > 0 && <button disabled={saving} onClick={() => void saveMontage(true)}>Enregistrer le montage affiché séparément</button>} <button onClick={() => { if (draftScope?.key) void discardMontageDraft(draftScope.key).then(() => setRecoveryDraft(null)).catch(() => flash('La copie locale n’a pas pu être écartée.')); else setRecoveryDraft(null); }}>{montageId ? "Garder la version en ligne" : "Écarter la copie locale"}</button></div>}
      {transferError && <div role="alert" style={{ padding: 12, background: "#fff0f0", color: "#941b32" }}>Transfert Montage : {transferError} <button onClick={() => { receiptTokensRef.current.clear(); window.dispatchEvent(new Event(MONTAGE_INCOMING_EVENT)); }}>Réessayer</button></div>}
      <main className="mp-grid">
        <nav className="mp-workspace-nav" aria-label="Organisation du montage">
          <select className="mp-library-select" aria-label="Équipe des clips" disabled={saving} value={teamId || ""} onChange={event => { if (!confirmDraftExit()) return; setTeamId(event.target.value); setMontageId(""); setSelectedThemeId(""); setSelectedPlayerFilter(""); setSelectedMatchFilter(""); setLibrarySelection([]); }}>
            {teams.map(team => <option key={team.id} value={team.id}>{team.name}</option>)}
          </select>
          <div role="tablist" aria-label="Panneau de travail">
            {([['clips','Clips'],['playlists','Playlists'],['settings','Réglages']] as const).map(([id,label]) => <button key={id} id={`mp-tab-${id}`} role="tab" aria-selected={panelTab===id} aria-controls={`mp-panel-${id}`} onClick={()=>{setPanelTab(id);setCompactPanel("library");if(id==="clips")setClipPreviewIndex(null);}}>{label}</button>)}
          </div>
          <button type="button" className="mp-compact-player" aria-pressed={compactPanel === "player"} onClick={() => setCompactPanel("player")}>Lecteur</button>
          <button type="button" className="mp-layout-toggle" aria-pressed={compactLayout} onClick={() => {
            setCompactLayout(!compactLayout);
            requestAnimationFrame(() => studioRef.current?.scrollIntoView({ block: "start" }));
          }}>{compactLayout ? "Agrandir le lecteur" : "Vue compacte"}</button>
          <button type="button" className="mp-view-toggle" aria-pressed={advancedView} onClick={() => {
            setAdvancedView(current => !current);
            setToolTab("edit");
          }}>{advancedView ? "Vue simple" : "Vue détaillée"}</button>
        </nav>
        <aside className="mp-library" id="mp-panel-playlists" role="tabpanel" aria-labelledby="mp-tab-playlists" hidden={panelTab!=="playlists"}>
          <div className="mp-playlist-title">
            <div>
              <strong>Playlists</strong>
              <small>Organise tes clips par thème, joueur ou match.</small>
            </div>
            <button onClick={createTheme} title="Nouvelle playlist">＋</button>
          </div>

          <div className="mp-playlist-tabs">
            <button className={libraryView === "received" ? "on" : ""} onClick={() => openClipCollection("received")}>Clips reçus</button>
            <button className={libraryView === "all" ? "on" : ""} onClick={() => openClipCollection("all")}>Tous les clips</button>
          </div>

          <button className="mp-inbox-button" onClick={() => openClipCollection("received")}>
            ↓ Clips reçus <b>{new Set([...receivedClips.map(clip => clip.actionId), ...themes.filter(theme => theme.name === RECEIVED_PLAYLIST_NAME).flatMap(theme => theme.actionIds)]).size}</b>
            <small>Les clips envoyés depuis MyBasket arrivent ici.</small>
          </button>
          <div className="mp-playlist-list">
            {themes.length === 0 ? (
              <div className="mp-empty">Aucune playlist. Clique sur ＋ pour créer la première.</div>
            ) : themes.map((playlist) => (
              <div
                key={playlist.id}
                className={`mp-playlist-card ${selectedThemeId === playlist.id ? "on" : ""}`}
                onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; }}
                onDrop={(event) => {
                  event.preventDefault();
                  const actionId = event.dataTransfer.getData("text/mybasket-action");
                  if (actionId) addActionToTheme(playlist.id, actionId);
                }}
              >
                <button className="mp-playlist-open" onClick={() => openPlaylist(playlist)}>
                  <span className="mp-playlist-thumb">▶</span>
                  <span>
                    <strong>{playlist.name}</strong>
                    <small>{playlist.actionIds.length} clip{playlist.actionIds.length > 1 ? "s" : ""}</small>
                  </span>
                </button>
                <div className="mp-playlist-menu">
                  <button onClick={() => addPlaylistToMontage(playlist)} title="Ajouter au montage">＋</button>
                  <button onClick={() => renamePlaylist(playlist)} title="Renommer">✎</button>
                  <button onClick={() => deletePlaylist(playlist)} title="Supprimer">⋮</button>
                </div>
              </div>
            ))}
          </div>

          <label style={{ display: "block", marginTop: 12, fontSize: 11 }}>Film en cours
            <select className="mp-library-select" aria-label="Ouvrir un montage" disabled={saving} value={montageId || ""} onChange={event => { if (!confirmDraftExit()) return; setMontageId(event.target.value); setChosenClips([]); setSourceTrims({}); setClipPreviewIndex(null); }}>
              <option value="">Nouveau montage</option>
              {montages.map(montage => <option key={montage.id} value={montage.id}>{montage.title || "Montage"}</option>)}
            </select>
          </label>
          <div className="mp-playlist-drop" onDragOver={event => event.preventDefault()} onDrop={event => {
            event.preventDefault();
            const actionId = event.dataTransfer.getData("text/mybasket-action");
            if (actionId && selectedThemeId) void addActionToTheme(selectedThemeId, actionId);
            else flash("Crée ou ouvre une playlist, puis glisse le clip dessus.");
          }}>
            <span>＋</span>
            <strong>{selectedThemeId ? "Ajouter à la playlist ouverte" : "Glisse un clip sur une playlist"}</strong>
            <small>ou directement sur une playlist</small>
          </div>
        </aside>

        <aside ref={clipList} className="mp-match-clips" id="mp-panel-clips" role="tabpanel" aria-labelledby="mp-tab-clips" hidden={panelTab!=="clips"}>
          <h2 className="mp-block-title">Clips des matchs</h2>
          <div className="mp-clip-collections" role="tablist" aria-label="Bibliothèque de clips">
            {([["all", "Matchs"], ["project", "Clips du projet"], ["received", "Clips envoyés"]] as const).map(([view, label]) =>
              <button key={view} type="button" role="tab" aria-selected={libraryView === view} onClick={() => {
                if (view === "all") { showMatchClips(selectedMatchFilter); setLibrarySelection([]); return; }
                openClipCollection(view);
                setSearch(""); setFilter("all"); setClipQuarter(""); setSelectedActionFilter("");
                setSelectedPlayerFilter(""); setSelectedSystemFilter(""); setSelectedContextFilter("");
                setLibrarySelection([]);
                if (view === "received") setSelectedMatchFilter("");
              }}>{label}</button>)}

          </div>
          {replaceIndex !== null && <div className="mp-replace-banner">Choisis le clip de remplacement. <button onClick={() => setReplaceIndex(null)}>Annuler</button></div>}
          <div className="mp-match-clips-head">
            <div>
              <strong>{libraryView === "project" ? "Clips du projet" : libraryView === "received" ? "Clips envoyés" : selectedThemeId ? themes.find(theme => theme.id === selectedThemeId)?.name : libraryMatch?.opponent || "Tous les clips"}</strong>
              <span>{previewActions.length}</span>
            </div>

          </div>

          {libraryView === "all" && matches.length > 0 && <div className="mp-match-shortcuts" aria-label="Choisir rapidement un match">
            {matchShortcuts.map(match => <button key={match.id} type="button" aria-pressed={selectedMatchFilter === match.id}
              onClick={() => showMatchClips(match.id)}>{match.opponent || match.match_date || "Match"}</button>)}
          </div>}
          {libraryView !== "project" && <><label className="mp-match-source">
            <strong>Match source</strong>
            <select className="mp-library-select" value={selectedMatchFilter} onChange={event => showMatchClips(event.target.value)}>
              <option value="">Tous les matchs</option>
              {matches.map(match => {
                const count = clipsPerMatch.get(match.id) ?? 0;
                const sync = matchMontageSync(match);
                const start = sync.periodMarkers?.["1"]?.start ?? sync.offset;
                const sourceLabel = start > 0 ? ` · Début vidéo ${formatClipTime(start)}` : match.project_state?.videoFilename ? " · Vidéo de codage" : " · Sans vidéo de codage";
                return <option key={match.id} value={match.id}>
                  {match.opponent || "Adversaire"} · {match.match_date || "Date inconnue"} · {count} clip{count !== 1 ? "s" : ""}{sourceLabel}{getLocalMatchVideoUrl(match.id) ? " · Vidéo reliée" : ""}
                </option>;
              })}
            </select>
          </label>
          {libraryMatch && <div className="mp-match-source-status">
            <LocalMatchVideoButton
              key={libraryMatch.id}
              matchId={libraryMatch.id}
              teamId={teamId}
              directSelection
              sessionOnly
            />
            {getLocalMatchVideoUrl(libraryMatch.id) && <small>Disponible pour tous les clips de ce match tant que la page reste ouverte.</small>}
          </div>}
          </>}
          <input className="mp-clips-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Rechercher un clip…" />

          <details className="mp-advanced-filters"><summary>Plus de filtres et tri</summary>
          <select className="mp-library-select" aria-label="Filtrer par quart-temps" value={clipQuarter} onChange={event => setClipQuarter(event.target.value)}>
            <option value="">Tous les quarts-temps</option>
            {[...new Set(actions.map(action => action.quarter).filter(value => value != null))].sort((a,b) => a - b).map(quarter =>
              <option key={quarter} value={quarter}>{quarter <= 4 ? `Q${quarter}` : `Prolongation ${quarter - 4}`}</option>)}
          </select>
          <select className="mp-library-select" aria-label="Filtrer par action" value={selectedActionFilter} onChange={e => setSelectedActionFilter(e.target.value)}>
            <option value="">Toutes les actions</option>
            {Array.from(new Set(actions.map(action => action.action_type).filter(Boolean))).map(type => <option key={type!} value={type!}>{tags.label(type!)}</option>)}
          </select>
            <select aria-label="Filtrer par résultat" value={filter} onChange={(e) => setFilter(e.target.value as "all" | "made" | "missed" | "video")}>
              <option value="all">Tout</option>
              <option value="made">Marqués</option>
              <option value="missed">Ratés</option>
              <option value="video">Avec vidéo</option>
            </select>
          <div className="mp-quick-filters">
            <button className={libraryView === "all" ? "on" : ""} onClick={() => openClipCollection("all")}>Tous</button>
            <button className={libraryView === "players" ? "on" : ""} onClick={() => openClipCollection("players")}>Joueurs</button>
            <button className={libraryView === "systems" ? "on" : ""} onClick={() => openClipCollection("systems")}>Systèmes</button>
            <button className={libraryView === "favorites" ? "on" : ""} onClick={() => openClipCollection("favorites")}>Favoris</button>
          </div>

          {(
            <select className="mp-library-select" value={selectedPlayerFilter} onChange={(e) => setSelectedPlayerFilter(e.target.value)}>
              <option value="">Tous les joueurs</option>
              {players.map((player) => (
                <option key={player.id} value={player.id}>{player.name || `${player.first_name || ""} ${player.last_name || ""}`.trim() || player.id}</option>
              ))}
            </select>
          )}

          {(
            <select className="mp-library-select" value={selectedSystemFilter} onChange={(e) => setSelectedSystemFilter(e.target.value)}>
              <option value="">Tous les systèmes / temps forts</option>
              {Array.from(new Set(actions.map((action) => String(action.temps_fort || "")).filter(Boolean))).map((value) => (
                <option key={value} value={value}>{tags.label(value)}</option>
              ))}
            </select>
          )}

          <select className="mp-library-select" aria-label="Filtrer par contexte" value={selectedContextFilter} onChange={event => setSelectedContextFilter(event.target.value)}>
            <option value="">Tous les contextes</option>
            {Array.from(new Set(actions.map(action => action.context).filter(Boolean))).map(context => <option key={context!} value={context!}>{tags.label(context!)}</option>)}
          </select>
          <select className="mp-library-select" aria-label="Trier les clips" value={clipSort} onChange={event => setClipSort(event.target.value)}>
            <option value="received">Derniers clips reçus</option><option value="recent">Matchs les plus récents</option><option value="oldest">Matchs les plus anciens</option><option value="player">Joueur / titre</option><option value="action">Type d’action</option>
          </select>
          <button onClick={() => { setSearch(""); setFilter("all"); setClipQuarter(""); setSelectedActionFilter(""); setSelectedPlayerFilter(""); setSelectedSystemFilter(""); setSelectedContextFilter(""); }}>Réinitialiser les filtres</button>
            <button type="button" disabled={!previewActions.some(hasMontageBounds)} onClick={() =>
              setLibrarySelection(previewActions.filter(hasMontageBounds).map(action => action.id))}>Sélectionner les clips filtrés</button>
          </details>
          {librarySelection.length > 0 && <div className="mp-batch-selection">
            <strong>{librarySelection.length} actions sélectionnées · {new Set(actions.filter(action => selectedLibraryIds.has(String(action.id))).map(action => action.match_id)).size} matchs</strong>
            <button disabled={!librarySelection.length} onClick={addSelectedLibraryClips}>＋ Ajouter la sélection à la timeline</button>
            {libraryView !== "project" && <button type="button" onClick={() => { keepProjectClips(previewActions.filter(action => selectedLibraryIds.has(action.id))); setLibrarySelection([]); }}>Garder la sélection dans le projet</button>}
            {themes.length > 0 && <select className="mp-library-select" aria-label="Ajouter la sélection à une playlist" value="" onChange={event=>{const playlistId=event.target.value;if(playlistId) void (async()=>{for(const actionId of librarySelection) await addActionToTheme(playlistId,actionId);})();}}>
              <option value="">Ajouter à une playlist…</option>{themes.map(theme=><option key={theme.id} value={theme.id}>{theme.name}</option>)}
            </select>}
            <button onClick={() => setLibrarySelection([])}>Vider la sélection</button>
          </div>}
          <div className="mp-match-clip-list">
            {libraryError ? <div className="mp-empty">Bibliothèque indisponible : {libraryError}</div> : loading ? <div className="mp-empty">Chargement…</div> :
            previewActions.length === 0 ? <div className="mp-empty">Aucun clip ne correspond à cette vue. Ajuste les filtres ou ouvre un autre match.</div> :
            previewActions.slice(0, clipLimit).map((action, index) => {
              const id = String(action.id);
              const favorite = favoriteActionIds.includes(id);
              const hasBounds = hasMontageBounds(action);
              const duration = Math.max(.1, clipEnd(action) - clipStart(action));
              return (
                <div
                  className="mp-match-clip" data-active={previewAction?.id === action.id || (clipPreviewIndex == null && selected?.action_id === action.id)}
                  key={id}
                  draggable={hasBounds}
                  onDragStart={(event) => {
                    event.dataTransfer.setData("text/mybasket-action", id);
                    event.dataTransfer.effectAllowed = "copy";
                  }}
                >
                  <input type="checkbox" aria-label={`Sélectionner ${clipLabel(action)}`} disabled={!hasBounds} title={!hasBounds ? "Cette action ne possède pas de timecode vidéo." : "Sélectionner ce clip"} checked={selectedLibraryIds.has(id)} onChange={() => toggleLibrarySelection(id)} />
                  <button className="mp-match-clip-open" onClick={() => {setClipPreviewIndex(index);setCompactPanel("player");}}>
                    <span className="mp-match-thumb" onPointerEnter={event => {
                      if (hasBounds) hoverClip(event, () => {setMontagePlaying(false);setClipPreviewIndex(index);});
                    }} onPointerLeave={cancelClipHover}><ClipThumbnail paused={montagePlaying || clipPreviewPlaying} src={actionVideoUrl(action, matchMap)} time={clipStart(action)} /><small>{hasBounds ? `${duration.toFixed(1)} s` : "Sans timecode"}</small></span>
                    <span className="mp-match-copy">
                      <strong>{clipLabel(action)}</strong>
                      <small>{actionSub(action, matchMap)} · {matchMap.get(String(action.match_id))?.match_date || "Date inconnue"}</small>
                    </span>
                  </button>
                  <button className={`mp-mini-star ${favorite ? "on" : ""}`} onClick={() => toggleFavorite(id)}>{favorite ? "★" : "☆"}</button>
                  {libraryView === "project"
                    ? <button className="mp-mini-project" type="button" aria-label={`Retirer ${clipLabel(action)} du projet`} onClick={() => {
                      setClipPreviewIndex(null);
                      setLibrarySelection(current => current.filter(value => value !== id));
                      setProjectClips(current => current.filter(clip => clip.actionId !== id));
                    }}>×</button>
                    : null}
                  <button className="mp-mini-add" type="button" title="Ajouter aux clips choisis"
                    aria-label={`Ajouter ${clipLabel(action)} aux clips choisis`}
                    aria-pressed={chosenClips.some(clip => clip.id === id)}
                    onClick={() => {
                      setChosenClips(current => current.some(clip => clip.id === id) ? current : [...current, action]);
                      setMontagePlaying(false);
                      setClipPreviewIndex(index);
                      setCompactPanel("library");
                      flash("Clip disponible à droite dans « Clips choisis ».");
                    }}>{chosenClips.some(clip => clip.id === id) ? "✓" : "＋"}</button>
                </div>
              );
            })}
          </div>
          {previewActions.length > clipLimit && <button onClick={() => setClipLimit(limit => limit + 48)}>Afficher 48 clips de plus ({previewActions.length - clipLimit} restants)</button>}
        </aside>

        <section className="mp-center">
      {comparisonIndex !== null && items[comparisonIndex]?.action && (() => {
        const first = items[comparisonIndex];
        return <MontageComparison onClose={() => setComparisonIndex(null)}
          first={{id:first.action_id,label:first.title,url:actionVideoUrl(first.action,matchMap),start:first.clip_start,end:first.clip_end}}
          choices={actions.filter(action => action.id !== first.action_id && hasMontageBounds(action) && actionVideoUrl(action,matchMap)).map(action => ({
            id:action.id,label:`${clipLabel(action)} · ${actionSub(action,matchMap)}`,url:actionVideoUrl(action,matchMap),start:clipStart(action),end:clipEnd(action),
          }))} />;
      })()}
      {clipPreviewIndex!=null && previewAction && (
        <div className="mp-source-preview">
          <div className="mp-source-card" onClick={(e)=>e.stopPropagation()}>
            <header>
              <div>
                <small>{previewAction.quarter ? `Q${previewAction.quarter}` : ""} · {previewAction.clock || ""}</small>
                <h2>{clipLabel(previewAction)}</h2><small>{actionSub(previewAction, matchMap)} · {matchMap.get(String(previewAction.match_id))?.match_date || ""}</small>
              </div>
              <button aria-label="Fermer l’aperçu" onClick={()=>setClipPreviewIndex(null)}>×</button>
            </header>

            <div className="mp-modal-stage">
              {previewVideo ? (
                <video
                  ref={clipPreviewVideoRef}
                  src={previewVideo}
                  onLoadedMetadata={event => sourceDurations.current.set(previewVideo,event.currentTarget.duration)}
                  onError={() => failVideo(previewSourceUrl)}
                  controls
                  playsInline
                  onPlay={()=>setClipPreviewPlaying(true)}
                  onPause={()=>setClipPreviewPlaying(false)}
                />
              ) : (
                <div className="mp-stage-empty mp-stage-connect">
                  <strong>{previewSourceUrl ? "Lecture de la vidéo impossible" : "Vidéo du match à relier"}</strong>
                  {previewAction.match_id ? (
                    <>
                      <span>{projectClipById.get(previewAction.id)?.sourceName
                      ? `Reconnecte ${projectClipById.get(previewAction.id)?.sourceName}.`
                      : "Choisis le fichier original pour lire les clips de ce match."}</span>
                      <LocalMatchVideoButton
                        key={String(previewAction.match_id)}
                        matchId={String(previewAction.match_id)}
                        teamId={String(previewAction.team_id || teamId)}
                        directSelection
                        sessionOnly
                      />
                    </>
                  ) : <span>Ce clip n’est associé à aucun match.</span>}
                </div>
              )}
            </div>

            {activeTrim && <div className="mp-trim-markers" aria-label="Rognage du clip">
              <small>Déplace le curseur du lecteur sur l’image voulue, puis marque le début et la fin.</small>
              {(["start", "end"] as const).map(edge => <button key={edge} type="button" onClick={() => {
                const video = clipPreviewVideoRef.current;
                if (!video || video.readyState < 1 || !Number.isFinite(video.currentTime)) {
                  flash("Attends que la vidéo soit chargée.");
                  return;
                }
                video.pause();
                const time = video.currentTime;
                setTrimDraft(current => current ? { ...current, [edge]: time } : current);
              }}>{edge === "start" ? "Début ici" : "Fin ici"} · {formatClipTime(activeTrim[edge])}</button>)}
              <button type="button" className="gold" disabled={activeTrim.end <= activeTrim.start} onClick={() => {
                const duration = clipPreviewVideoRef.current?.duration;
                if (!duration || activeTrim.start < 0 || activeTrim.end <= activeTrim.start || activeTrim.end > duration) {
                  flash("Place le début avant la fin, dans la durée du fichier vidéo.");
                  return;
                }
                const bounds = { resolved_clip_start: activeTrim.start, resolved_clip_end: activeTrim.end };
                setSourceTrims(current => ({ ...current, [previewAction.id]: bounds }));
                keepProjectClips([{ ...previewAction, ...bounds }]);
                setProjectClips(current => current.map(clip => clip.actionId === previewAction.id
                  ? { ...clip, start: activeTrim.start, end: activeTrim.end } : clip));
                setTrimDraft(null);
                flash("Coupe enregistrée dans les clips du projet.");
              }}>Sauvegarder la coupe</button>
              <button type="button" onClick={() => setTrimDraft(null)}>Annuler</button>
              {activeTrim.end <= activeTrim.start && <small>La fin doit être après le début.</small>}
            </div>}
            {libraryView === "project" && <details className="mp-preview-details">
              <summary>Modifier la copie du projet</summary>
              <form key={previewAction.id} className="mp-copy-edit" onSubmit={event => {
                event.preventDefault();
                const data = new FormData(event.currentTarget);
                const nextTitle = String(data.get("clipTitle") || "").trim();
                const start = Number(data.get("clipStart"));
                const end = Number(data.get("clipEnd"));
                const sourceDuration = clipPreviewVideoRef.current?.duration;
                if (!nextTitle || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start ||
                    (sourceDuration != null && Number.isFinite(sourceDuration) && end > sourceDuration)) {
                  flash("Vérifie le titre et les bornes du clip.");
                  return;
                }
                setProjectClips(current => current.map(clip => clip.actionId === previewAction.id ? { ...clip, title: nextTitle, start, end } : clip));
                flash("Copie du projet modifiée.");
              }}>
                <label>Nom<input name="clipTitle" required defaultValue={clipLabel(previewAction)} maxLength={160} /></label>
                <label>Début (s)<input name="clipStart" required type="number" min="0" step="any" defaultValue={clipStart(previewAction)} /></label>
                <label>Fin (s)<input name="clipEnd" required type="number" min="0" step="any" defaultValue={clipEnd(previewAction)} /></label>
                <button type="submit">Enregistrer la copie</button>
              </form>
            </details>}
            {!hasMontageBounds(previewAction) && <p role="status">Cette action n’a pas de timecode vidéo exploitable. Le match doit être synchronisé avec sa vidéo dans LiveStats avant de pouvoir l’insérer.</p>}
            <details className="mp-preview-details"><summary>Détails du clip</summary><div className="mp-modal-tags">
              {previewAction.context && <i>{previewAction.context}</i>}
              {previewAction.temps_fort && <i>{tags.label(previewAction.temps_fort)}</i>}
              {previewAction.action_type && <i>{previewAction.action_type}</i>}
              {previewAction.shot_type && <i>{previewAction.shot_type}</i>}
              {previewAction.shot_result && <i>{previewAction.shot_result==="made"?"Marqué":"Raté"}</i>}
            </div>

            <div className="mp-modal-actions">
              <button onClick={()=>toggleFavorite(String(previewAction.id))}>{favoriteActionIds.includes(String(previewAction.id))?"★ Favori":"☆ Favori"}</button>
              <button onClick={() => setClipPreviewIndex(null)}>Revenir au film</button>
            </div>

            </details>
            <footer>
              <select aria-label="Mode de lecture des clips" value={previewMode} onChange={event => setPreviewMode(event.target.value as typeof previewMode)}>
                <option value="single">Clip seul</option><option value="loop">En boucle</option><option value="continuous">Lecture à la chaîne</option>
              </select>
              {libraryView !== "project" && <button type="button" disabled={!hasMontageBounds(previewAction) || projectClipById.has(previewAction.id)} onClick={() => keepProjectClips([previewAction])}>Ajouter au projet</button>}
              <button onClick={()=>setClipPreviewIndex(i=>Math.max(0,(i??0)-1))}>← Précédent <span aria-hidden="true">←</span></button>
              <button className="gold" disabled={!hasMontageBounds(previewAction)} onClick={()=>addAction(previewAction)}>＋ Ajouter à la timeline <kbd>Entrée</kbd></button>
              <button onClick={()=>setClipPreviewIndex(i=>Math.min(previewActions.length-1,(i??0)+1))}>Suivant <span aria-hidden="true">→</span> →</button>
            </footer>
          </div>
        </div>
      )}

          <div hidden={Boolean(previewAction)}>

          <div className="mp-stage" style={{backgroundColor:stageItem?.transition === "white" && montagePlaying ? "#fff" : "#090909"}}>
            <canvas ref={transitionFrame} className="mp-transition-frame" width={960} height={540}
              hidden={!montagePlaying || !stageEntry || stageEntry.start === 0 || !["dissolve","wipe","slide"].includes(stageItem?.transition ?? "")} />
            {stageItem?.item_type === "image" && stageItem.image_url ? (
              <div className="mp-editable-overlay" style={overlayStyle(stageItem)} onPointerDown={(event)=>dragOverlay(event,stageItem,stageEntry?.index ?? selectedIndex)}><img src={stageItem.image_url} alt={stageItem.title} /></div>
            ) : stageItem?.item_type === "title" || stageItem?.item_type === "text" ? (
              <div className="mp-design-preview mp-editable-overlay" style={overlayStyle(stageItem)} onPointerDown={(event)=>dragOverlay(event,stageItem,stageEntry?.index ?? selectedIndex)}><strong>{stageItem.item_type === "title" ? stageItem.title : stageItem.note}</strong></div>
            ) : stageVideo ? (
              <video
                ref={videoRef}
                src={stageVideo}
                onLoadedMetadata={event => sourceDurations.current.set(stageVideo,event.currentTarget.duration)}
                style={(() => {
                  if (!montagePlaying || !stageItem || !stageEntry) return undefined;
                  const elapsed = playhead-stageEntry.start, duration = itemDuration(stageItem);
                  const progress = transitionProgress(elapsed,duration,stageItem.transitionDuration);
                  if (stageItem.transition === "fade" || stageItem.transition === "white") return {
                    opacity:Math.min(progress,transitionProgress(duration-elapsed,duration,stageItem.transitionDuration)),
                  };
                  if (stageItem.transition === "dissolve" && stageEntry.start > 0) return {opacity:progress};
                  if (stageItem.transition === "wipe") return {clipPath:`inset(0 ${100-progress*100}% 0 0)`};
                  if (stageItem.transition === "slide") return {transform:`translateX(${100-progress*100}%)`};
                  return undefined;
                })()}
                onError={() => failVideo(stageSourceUrl)}
                playsInline
                onTimeUpdate={(event) => {
                  if (!montagePlaying && stageItem?.item_type === "clip" && event.currentTarget.currentTime >= stageItem.clip_end) event.currentTarget.pause();
                }}
              />
            ) : stageItem?.action?.match_id ? (
              <div className="mp-stage-empty mp-stage-connect">
                <strong>{stageSourceUrl ? "Lecture de la vidéo impossible" : "Vidéo du match à relier"}</strong>
                <span>{projectClipById.get(stageItem.action_id)?.sourceName
                  ? `Reconnecte ${projectClipById.get(stageItem.action_id)?.sourceName}.`
                  : "Choisis le fichier original pour lire les clips de ce match."}</span>
                <LocalMatchVideoButton
                  key={String(stageItem.action.match_id)}
                  matchId={String(stageItem.action.match_id)}
                  teamId={String(stageItem.action.team_id || teamId)}
                  directSelection
                  sessionOnly
                />
              </div>
            ) : (
              <div className="mp-stage-empty">{!visibleOverlayEntries.length && <div className="mp-stage-intro">
                <strong>{items.length ? "Choisis un élément du film" : "Ton film est vide"}</strong>
                {!items.length && <button type="button" onClick={chooseClips}>Choisir les clips</button>}
              </div>}</div>
            )}

            {stageVideo && selected && ['clip','freeze'].includes(selected.item_type) && (stageItem?.item_type === "clip" || stageItem?.item_type === "freeze") && !montagePlaying && <canvas
              ref={canvasRef}
              width={960}
              height={540}
              style={{pointerEvents: toolTab === 'draw' ? 'auto' : 'none', cursor: toolTab === 'draw' ? 'crosshair' : 'default', touchAction: toolTab === 'draw' ? 'none' : 'auto'}}
              onPointerDown={(event)=>{
                const point = pointer(event);
                dragOrigin.current=point;
                freehandPointsRef.current = drawMode === "freehand" ? [point] : [];
                event.currentTarget.setPointerCapture?.(event.pointerId);
              }}
              onPointerMove={(event)=>{
                if (drawMode !== "freehand" || !dragOrigin.current) return;
                freehandPointsRef.current = [...freehandPointsRef.current, pointer(event)];
              }}
              onPointerUp={(event)=>{
                if(!selected || !dragOrigin.current) return;
                const startPoint=dragOrigin.current;
                const endPoint=pointer(event);
                dragOrigin.current=null;
                const currentTime=stageItem?.item_type === "freeze"
                  ? numberValue(stageItem.freeze_time ?? stageItem.clip_start)
                  : numberValue(videoRef.current?.currentTime);
                const drawText=drawMode==="text" ? window.prompt("Texte à afficher") || "Texte" : undefined;
                const drawing: Drawing = {
                  id:uid(),kind:drawMode,x1:startPoint.x,y1:startPoint.y,x2:endPoint.x,y2:endPoint.y,
                  color:drawColor,width:5,text:drawText,start:currentTime,end:currentTime+3,
                  points: drawMode === "freehand" ? freehandPointsRef.current : undefined,
                  fillOpacity: drawMode === "zone" ? 0.18 : undefined,
                };
                freehandPointsRef.current = [];
                updateSelected({annotations:[...selected.annotations,drawing]});
                setSelectedDrawingId(drawing.id);
              }}
            />}

            {visibleStageDrawings.length > 0 && (
              <svg className="mp-live-drawings" viewBox="0 0 960 540" preserveAspectRatio="none">
                <defs>
                  <marker id="mp-arrow-head" markerWidth="10" markerHeight="10" refX="8" refY="3" orient="auto" markerUnits="strokeWidth">
                    <path d="M0,0 L0,6 L9,3 z" fill="context-stroke" />
                  </marker>
                </defs>
                {visibleStageDrawings.map((drawing) => {
                  if (drawing.kind === "circle" || drawing.kind === "halo") {
                    const radius = Math.hypot(drawing.x2 - drawing.x1, drawing.y2 - drawing.y1);
                    return (
                      <circle
                        key={drawing.id}
                        cx={drawing.x1}
                        cy={drawing.y1}
                        r={radius}
                        fill={drawing.kind === "halo" ? drawing.color : "none"}
                        fillOpacity={.25}
                        stroke={drawing.color}
                        strokeWidth={drawing.width}
                      />
                    );
                  }
                  if (drawing.kind === "zone") {
                    const x = Math.min(drawing.x1, drawing.x2);
                    const y = Math.min(drawing.y1, drawing.y2);
                    const width = Math.abs(drawing.x2 - drawing.x1);
                    const height = Math.abs(drawing.y2 - drawing.y1);
                    return (
                      <rect key={drawing.id} x={x} y={y} width={width} height={height}
                        fill={drawing.color} fillOpacity={drawing.fillOpacity ?? 0.18}
                        stroke={drawing.color} strokeWidth={drawing.width} rx="8" />
                    );
                  }
                  if (drawing.kind === "freehand") {
                    const points = drawing.points || [];
                    return points.length > 1 ? (
                      <polyline key={drawing.id} points={points.map((point) => `${point.x},${point.y}`).join(" ")}
                        fill="none" stroke={drawing.color} strokeWidth={drawing.width} strokeLinecap="round" strokeLinejoin="round" />
                    ) : null;
                  }
                  if (drawing.kind === "curve" || drawing.kind === "pass" || drawing.kind === "dribble") {
                    return <path key={drawing.id} d={tacticalDrawingPath(drawing.kind,drawing)} fill="none"
                      stroke={drawing.color} strokeWidth={drawing.width} strokeLinecap="round"
                      markerEnd={drawing.kind === "curve" ? "url(#mp-arrow-head)" : undefined}
                      strokeDasharray={drawing.kind === "pass" ? "10 6" : undefined} />;
                  }
                  if (drawing.kind === "tracker") {
                    const local = Math.max(0, playhead - Number(stageItem?.timeline_start ?? 0));
                    const span = Math.max(0.001, Number(drawing.end ?? 0) - Number(drawing.start ?? 0));
                    const t = Math.max(0, Math.min(1, (local - Number(drawing.start ?? 0)) / span));
                    const cx = drawing.x1 + (drawing.x2 - drawing.x1) * t;
                    const cy = drawing.y1 + (drawing.y2 - drawing.y1) * t;
                    return <circle key={drawing.id} cx={cx} cy={cy} r="42" fill="none" stroke={drawing.color} strokeWidth={drawing.width} />;
                  }
                  if (drawing.kind === "text") {
                    return (
                      <text
                        key={drawing.id}
                        x={drawing.x1}
                        y={drawing.y1}
                        fill={drawing.color}
                        fontSize="30"
                        fontWeight="900"
                      >
                        {drawing.text || "Texte"}
                      </text>
                    );
                  }
                  return (
                    <line
                      key={drawing.id}
                      x1={drawing.x1}
                      y1={drawing.y1}
                      x2={drawing.x2}
                      y2={drawing.y2}
                      stroke={drawing.color}
                      strokeWidth={drawing.width}
                      strokeLinecap="round"
                      markerEnd={drawing.kind === "arrow" ? "url(#mp-arrow-head)" : undefined}
                    />
                  );
                })}
              </svg>
            )}

            {visibleOverlayEntries.filter(({item})=>!item.hidden && (stageVideo || !stageItem?.action)).map(({item,index}) => (
              <div className={`mp-live-overlay type-${item.item_type}`} key={`${item.action_id}:${index}`} style={overlayStyle(item)} onPointerDown={event=>dragOverlay(event,item,index)}>
                {item.item_type==='image' && item.image_url ? <img src={item.image_url} alt={item.title} /> : <strong>{item.item_type==='title'?item.title:item.note || item.title}</strong>}
              </div>
            ))}
            <audio ref={montageAudioRef} hidden />
          </div>

          <div className="mp-player-bar">
            <button aria-label="Élément précédent" disabled={selectedIndex <= 0 || !items.length} onClick={()=>selectTimelineItem(selectedIndex-1)}>⏮</button>
            <button aria-label={montagePlaying ? "Mettre en pause le montage" : "Lire le montage"} disabled={!items.length} onClick={()=>{
              setClipPreviewIndex(null);
              if (montagePlaying && activeVideoEntry) setSelectedIndex(activeVideoEntry.index);
              if (playhead >= totalDuration) setPlayhead(0);
              setMontagePlaying((value) => !value);
            }}>{montagePlaying ? "❚❚" : "▶"}</button>
            <button aria-label="Élément suivant" disabled={selectedIndex >= items.length-1} onClick={()=>selectTimelineItem(selectedIndex+1)}>⏭</button>
            <div className="mp-time">
              <span>{`${String(Math.floor(playhead/60)).padStart(2,"0")}:${String(Math.floor(playhead%60)).padStart(2,"0")}`}</span>
              <input aria-label="Position dans le montage" type="range" min={0} max={Math.max(.1,totalDuration)} step={.1} value={Math.min(playhead,totalDuration)} disabled={!items.length} onChange={event => { setMontagePlaying(false); setClipPreviewIndex(null);
                const time = Number(event.target.value);
                const entry = activeEntryAt("video", time) || activeEntryAt("overlay", time);
                if (entry) setSelectedIndex(entry.index);
                setPlayhead(time); }} />
              <span>{`${String(Math.floor(totalDuration/60)).padStart(2,"0")}:${String(Math.floor(totalDuration%60)).padStart(2,"0")}`}</span>
            </div>
            <select value={playbackRate} onChange={(e) => setPlaybackRate(numberValue(e.target.value))}>
              <option value={0.5}>0.5x</option>
              <option value={0.75}>0.75x</option>
              <option value={1}>1x</option>
              <option value={1.25}>1.25x</option>
              <option value={1.5}>1.5x</option>
              <option value={2}>2x</option>
            </select>
          </div>

          <div hidden={!advancedView}>
          <div className="mp-tool-tabs" role="tablist" aria-label="Outils de montage">
            {([['edit','Montage'],['draw','Dessiner'],['titles','Titres'],['transitions','Transitions'],['audio','Audio']] as const).map(([id,label]) => <button key={id} id={`mp-tool-${id}`} role="tab" aria-selected={toolTab===id} aria-controls={`mp-tools-${id}`} onClick={()=>{setToolTab(id); if(id==='draw'){setMontagePlaying(false);setClipPreviewIndex(null);}}}>{label}</button>)}
          </div>
          <div className="mp-tools" id={`mp-tools-${toolTab}`} role="tabpanel" aria-labelledby={`mp-tool-${toolTab}`}>
            {toolTab==='edit' && <>
              <button aria-label="Annuler la dernière modification" disabled={!historyAvailability.undo} onClick={undoEdit}>↶ Annuler</button>
              <button aria-label="Rétablir la modification" disabled={!historyAvailability.redo} onClick={redoEdit}>↷ Rétablir</button>
              <button disabled={!selected} onClick={()=>setPanelTab('settings')}>Réglages du clip</button>
              <button onClick={()=>imageInputRef.current?.click()} disabled={designUploading}>Image</button>
              <button onClick={addFreezeItem}>Arrêt sur image</button>
              <button onClick={()=>setToolTab("audio")}>Audio</button>
            </>}
            {toolTab==='draw' && <>
              {([['arrow','Flèche'],['curve','Courbe'],['pass','Passe'],['dribble','Dribble'],['circle','Cercle'],['halo','Halo'],['zone','Zone'],['text','Texte'],['freehand','Libre']] as const).map(([mode,label]) => <button key={mode} aria-label={label} aria-pressed={drawMode===mode} disabled={!stageVideo || !selected || !['clip','freeze'].includes(selected.item_type)} className={drawMode===mode?'on':''} onClick={()=>activateDrawing(mode)}>{label}</button>)}
              <input aria-label="Couleur du dessin" type="color" value={drawColor} onChange={event=>setDrawColor(event.target.value)} />
              <button disabled={!selected?.annotations.length} onClick={()=>selected && updateSelected({annotations:selected.annotations.slice(0,-1)})}>Effacer le dernier</button>
              <small>{!stageVideo || !selected || !['clip','freeze'].includes(selected.item_type) ? 'Sélectionne un clip et reconnecte sa vidéo pour dessiner.' : 'Vidéo en pause : clique et glisse sur l’image. Tes dessins sont enregistrés dans ce montage.'}</small>
            </>}
            {toolTab==='titles' && <form className="mp-title-composer" onSubmit={event=>{event.preventDefault();addDesignItem('title',titleDraft.trim() || 'Nouveau titre');setTitleDraft('');}}>
              <div className="mp-title-gallery" role="group" aria-label="Modèles de titre">
                {([
                  ["center", "Ouverture", "Titre du montage", "video"],
                  ["lower-third", "Bandeau joueur", "Nom du joueur", "overlay"],
                  ["chapter", "Chapitre", "Défense du pick-and-roll", "video"],
                  ["score", "Score", libraryMatch?.opponent ? `Match contre ${libraryMatch.opponent}` : "Score du match", "video"],
                  ["credits", "Générique", "Crédits", "video"],
                ] as const).map(([style, label, sample, placement]) => <button key={style} type="button"
                  aria-pressed={titleStyle === style} onClick={() => {
                    setTitleStyle(style); setTitlePlacement(placement);
                    if (!titleDraft.trim()) setTitleDraft(sample);
                  }}>
                  <span data-title-style={style}>{titleDraft.trim() || sample}</span>{label}
                </button>)}
              </div>
              <input aria-label="Texte du nouveau titre" placeholder="Écris ton titre…" value={titleDraft} onChange={event=>setTitleDraft(event.target.value)} />
              <select aria-label="Placement du nouveau titre" value={titlePlacement} onChange={event=>setTitlePlacement(event.target.value as 'overlay'|'video')}><option value="overlay">Sur la vidéo</option><option value="video">Carton seul avant un clip</option></select>
              <select aria-label="Clip cible du titre" value={titleTarget} onChange={event=>setTitleTarget(event.target.value)}><option value="">{titlePlacement==='video'?'Avant le clip sélectionné / premier clip':'Au clip sélectionné / curseur'}</option>{items.map((item,index)=>item.item_type==='clip'?<option key={index} value={index}>{index+1} · {item.title}</option>:null)}</select>
              <button type="submit">＋ Ajouter le titre</button>
              <button type="button" onClick={()=>addDesignItem('text')}>＋ Texte</button>
              <small>Sur la vidéo : piste Titres. Carton seul : piste Clips, avant le clip choisi. Glisse ensuite le titre où tu veux.</small>
            </form>}
            {toolTab === "transitions" && <div className="mp-transition-gallery">
              <small>{selected && ["clip","freeze"].includes(selected.item_type) ? `Transition avant ${selected.title}` : "Sélectionne un clip dans la timeline pour choisir sa transition."}</small>
              {montageTransitions.map(([transition,label]) => <button key={transition} type="button"
                disabled={!selected || !["clip","freeze"].includes(selected.item_type)} aria-pressed={(selected?.transition ?? "none") === transition}
                onClick={() => updateSelected({transition})}><span data-transition={transition} aria-hidden="true"/>{label}</button>)}
              <label>Durée (s)<input type="number" min=".05" max="4" step=".05" value={selected?.transitionDuration ?? .25}
                onChange={event => updateSelected({transitionDuration:clamp(Number(event.target.value),.05,4)})}/></label>
              <button disabled={!selected} type="button" onClick={() => {
                if (!selected) return;
                setPlayhead(Math.max(0,timelineStartOf(selected,selectedIndex)-.5));
                setMontagePlaying(true);
              }}>Prévisualiser la transition</button>
            </div>}
            {toolTab === "audio" && <div className="mp-audio-library">
              <button type="button" disabled={audioUploading || !teamId} onClick={() => audioInputRef.current?.click()}>
                {audioUploading ? "Import de la piste…" : "Choisir un fichier musique"}
              </button>
              <button type="button" disabled={audioUploading} onClick={() => void toggleVoiceRecording()}>
                {recordingVoice ? "Arrêter la voix off" : "Enregistrer une voix off"}
              </button>
              <small>La piste est ajoutée au curseur sur la ligne Audio.</small>
              {items.map((item, index) => item.item_type === "audio" ? <button type="button" key={index}
                aria-pressed={selectedIndex === index} onClick={() => {
                  selectTimelineItem(index); setPanelTab("settings"); setCompactPanel("library");
                }}>{item.title}</button> : null)}
            </div>}
            <input ref={imageInputRef} type="file" accept="image/*" hidden onChange={(e)=>{const file=e.target.files?.[0]; if(file) void uploadImageItem(file)}} />
            <input ref={audioInputRef} type="file" accept="audio/*" hidden onChange={(e)=>{const file=e.target.files?.[0]; if(file) void uploadAudioItem(file)}} />
          </div>

          </div>
          {renderJobId && (
            <div className="mp-render-status">
              <div><strong>EXPORT MP4</strong><span>{renderStatus === "queued" ? "En attente…" : renderStatus === "rendering" ? "Rendu en cours…" : ["done","completed"].includes(renderStatus) ? "Terminé" : renderStatus}</span></div>
              <div className="mp-render-progress"><i style={{ width: `${Math.max(0, Math.min(100, renderProgress))}%` }} /></div>
              <b>{Math.round(renderProgress)}%</b>
              {renderOutputUrl && <a href={renderOutputUrl} target="_blank" rel="noreferrer">Ouvrir la vidéo</a>}
            </div>
          )}



          </div>
        </section>


        <aside className="mp-inspector" id="mp-panel-settings" role="tabpanel" aria-labelledby="mp-tab-settings" data-inspector-open={panelTab === "settings" || Boolean(previewAction)}>
          <section className="mp-inspector-block" aria-labelledby="mp-chosen-title">
          <h2 id="mp-chosen-title" className="mp-block-title">Clips choisis {chosenClips.length > 0 && <small>({chosenClips.length})</small>}</h2>
          {chosenClips.length > 0 && <ul className="mp-chosen-list">
            {chosenClips.map(source => {
              const clip = { ...source, ...sourceTrims[source.id] };
              const show = () => {
                setClipPreviewIndex(null);
                setChosenPreview(source);
                setMontagePlaying(false);
                setCompactPanel("player");
              };
              return <li key={clip.id}>
              <button type="button" className="mp-chosen-preview" aria-label={`Lire ${clipLabel(clip)}`}
                onClick={show} onPointerEnter={event => hoverClip(event, show)} onPointerLeave={cancelClipHover}>
                <ClipThumbnail paused={montagePlaying || clipPreviewPlaying} src={actionVideoUrl(clip, matchMap)} time={clipStart(clip)} />
              </button>
              <strong>{clipLabel(clip)}</strong>
              <small>{actionSub(clip, matchMap)}{items.some(item => item.item_type === "clip" && item.action_id === clip.id) ? " · Sur la timeline" : ""}</small>
              <div>
                <button type="button" disabled={!hasMontageBounds(clip)} onClick={() => replaceIndex !== null ? replaceWithAction(clip) : addAction(clip)}>
                  {replaceIndex !== null ? "Remplacer le clip" : "Ajouter à la timeline"}
                </button>
                <button type="button" aria-label={`Retirer ${clipLabel(clip)} des clips choisis`} onClick={() => {
                  setChosenClips(current => current.filter(item => item.id !== clip.id));
                  if (previewAction?.id === clip.id) setClipPreviewIndex(null);
                }}>×</button>
              </div>
            </li>;
            })}
          </ul>}
          {chosenClips.length === 0 && <p className="mp-inspector-hint">Utilise « + » pour garder un clip ici.</p>}
          </section>
          <section className="mp-inspector-block" aria-labelledby="mp-selected-title">
          <h2 id="mp-selected-title" className="mp-block-title">Clip sélectionné</h2>
          {previewAction ? <>
            <div className="mp-inspector-card">
              <span className="mp-inspector-thumb"><ClipThumbnail src={actionVideoUrl(previewAction, matchMap)}
                time={clipStart(previewAction)} paused={montagePlaying || clipPreviewPlaying} /></span>
              <div><strong>{clipLabel(previewAction)}</strong><small>{actionSub(previewAction, matchMap)}
                {hasMontageBounds(previewAction) ? ` · ${formatClipTime(clipEnd(previewAction) - clipStart(previewAction))}` : " · Timecode manquant"}</small></div>
            </div>
            {previewAction.match_id && teamId && <div className="mp-match-source-status">
              <strong>{matchMap.get(String(previewAction.match_id))?.opponent || "Match source"}</strong>
              <LocalMatchVideoButton key={String(previewAction.match_id)} matchId={String(previewAction.match_id)}
                teamId={teamId} directSelection sessionOnly emptyLabel="Lier la vidéo du match" />
            </div>}
            {hasMontageBounds(previewAction) && <button type="button" disabled={!previewVideo} onClick={() => {
              clipPreviewVideoRef.current?.pause();
              setTrimDraft({ id: previewAction.id, start: clipStart(previewAction), end: clipEnd(previewAction) });
              setCompactPanel("player");
            }}>Rogner dans le lecteur</button>}
            {!previewVideo && <small>Lie la vidéo pour choisir les points de coupe.</small>}
            <div className="mp-tactical-actions">
              {!chosenClips.some(clip => clip.id === previewAction.id) && <button type="button" className="mp-accent" disabled={!hasMontageBounds(previewAction)}
                onClick={() => replaceIndex !== null ? replaceWithAction(previewAction) : addAction(previewAction)}>
                {replaceIndex !== null ? "Remplacer le clip" : "Ajouter à la timeline"}
              </button>}
              <button type="button" disabled={!hasMontageBounds(previewAction) || projectClipById.has(String(previewAction.id))}
                onClick={() => keepProjectClips([previewAction])}>
                {projectClipById.has(String(previewAction.id)) ? "Dans les clips du projet" : "Garder dans les clips du projet"}
              </button>
              <button type="button" onClick={() => setClipPreviewIndex(null)}>Fermer la sélection</button>
            </div>
          </> : <>
          {selected && <div className="mp-inspector-card">
            {selected.action && <span className="mp-inspector-thumb"><ClipThumbnail src={actionVideoUrl(selected.action,matchMap)}
              time={selected.clip_start} paused={montagePlaying || clipPreviewPlaying} /></span>}
            <div><strong>{selected.title}</strong><small>{selected.action ? actionSub(selected.action,matchMap) : ""} · {formatClipTime(itemDuration(selected))}</small></div>
          </div>}
          {selected?.item_type === "clip" && <div className="mp-tactical-actions">
            <button type="button" onClick={() => { const settings = document.getElementById("mp-inspector-options"); if (settings instanceof HTMLDetailsElement) settings.open = true; document.getElementById("mp-trim-start")?.focus(); }}>Ajuster la coupe</button>
            <details><summary>Décaler le passage</summary><div>
              {[-1,1].map(delta => <button key={delta} type="button" onClick={() => {
                const bounds = slipMontageClip(selected,delta,sourceDurationOf(selected));
                setItems(rows => rows.map((row,index) => index === selectedIndex ? { ...row, ...bounds } : row));
              }}>{delta > 0 ? "+1 s" : "−1 s"}</button>)}
            </div></details>
            <button type="button" onClick={() => {setReplaceIndex(selectedIndex);setClipPreviewIndex(null);openClipCollection("all");}}>Remplacer le clip</button>
            <button type="button" className="mp-accent" onClick={addReplay}>Ajouter un replay · 0,5×</button>
            <label><input type="checkbox" checked={freezeReplay} onChange={event => setFreezeReplay(event.target.checked)} /> Arrêt sur image avant le replay</label>
            <button type="button" disabled={!actionVideoUrl(selected.action,matchMap)} onClick={() => {
              setMontagePlaying(false);setClipPreviewIndex(null);setComparisonIndex(selectedIndex);
            }}>Comparer deux actions</button>
          </div>}
          {!selected ? <div className="mp-empty">Ouvre un clip dans la liste ou clique sur un élément de la timeline.</div> : (
            <details id="mp-inspector-options" className="mp-inspector-options" key={selectedIndex} open={selected.item_type !== "clip"}>
              <summary>Réglages détaillés</summary>
            <div className="mp-inspector-form">
              <label>Titre<input value={selected.title} onChange={(e)=>updateSelected({title:e.target.value})}/></label>
              <label>Type<div className="mp-readonly">{selected.item_type}</div></label>
              {selected.item_type==='title' && <label>Affichage<select aria-label="Affichage du titre" value={montageTrack(selected)} onChange={event=>updateSelected({track:event.target.value as 'video'|'overlay'})}><option value="overlay">Sur la vidéo (piste Titres)</option><option value="video">Carton seul (piste Clips)</option></select></label>}
              {montageTrack(selected)!=='video' && <label>Position dans le montage (secondes)<input aria-label="Position de l’élément dans le montage" type="number" min="0" step="0.1" value={selected.timeline_start ?? 0} onChange={event=>updateSelected({timeline_start:Math.max(0,numberValue(event.target.value))})}/></label>}

              {selected.item_type==="clip" ? <>
                <div className="mp-clip-time-readable">
                  <span>Début <b>00:00.0</b></span>
                  <span>Fin <b>{formatClipTime(Math.max(0, selected.clip_end - selected.clip_start))}</b></span>
                  <span>Durée <b>{formatClipTime(itemDuration(selected))}</b></span>
                </div>
                <div className="mp-trim-panel">
                  <strong>ROGNER LE CLIP</strong>
                  <div className="mp-trim-labels"><span>Début<br/><b>00:00.0</b></span><span>Fin<br/><b>{formatClipTime(selected.clip_end - selected.clip_start)}</b></span></div>
                  <div className="mp-trim-range">
                    <input type="range" min={selected.action ? clipStart(selected.action) : selected.clip_start} max={Math.max(selected.clip_start, selected.clip_end - 0.1)} step="0.1" id="mp-trim-start" value={selected.clip_start} onChange={(e)=>updateSelected({clip_start:Math.min(numberValue(e.target.value), selected.clip_end - 0.1)})}/>
                    <input type="range" min={Math.min(selected.clip_end, selected.clip_start + 0.1)} max={selected.action ? clipEnd(selected.action) : selected.clip_end} step="0.1" value={selected.clip_end} onChange={(e)=>updateSelected({clip_end:Math.max(numberValue(e.target.value), selected.clip_start + 0.1)})}/>
                  </div>
                </div>
                <div className="mp-nudge">
                  <button onClick={()=>updateSelected({clip_start:Math.max(0,selected.clip_start-1)})}>−1 début</button>
                  <button onClick={()=>updateSelected({clip_start:selected.clip_start+1})}>+1 début</button>
                  <button onClick={()=>updateSelected({clip_end:Math.max(selected.clip_start+.1,selected.clip_end-1)})}>−1 fin</button>
                  <button onClick={()=>updateSelected({clip_end:selected.clip_end+1})}>+1 fin</button>
                </div>
                <div className="mp-two">
                  <label>Vitesse<select value={selected.playbackRate ?? 1} onChange={(e)=>updateSelected({playbackRate:numberValue(e.target.value)})}><option value={0.25}>0.25x</option><option value={0.5}>0.5x</option><option value={0.75}>0.75x</option><option value={1}>1x</option><option value={1.25}>1.25x</option><option value={1.5}>1.5x</option><option value={2}>2x</option></select></label>
                  <label>Répéter<select value={selected.repeatCount ?? 1} onChange={(e)=>updateSelected({repeatCount:Math.max(1,Math.round(numberValue(e.target.value)))})}><option value={1}>1 fois</option><option value={2}>2 fois</option><option value={3}>3 fois</option><option value={4}>4 fois</option></select></label><label>Transition<select value={selected.transition ?? "none"} onChange={event => updateSelected({transition:event.target.value as MontageTransition})}>
                    {montageTransitions.map(([value,label]) => <option key={value} value={value}>{label}</option>)}
                  </select></label>
                </div>
              </> : (
                <label>Durée<input type="number" min=".5" step=".5" value={selected.duration||4} onChange={(e)=>updateSelected({duration:numberValue(e.target.value)})}/></label>
              )}

              {montageTrack(selected) !== "video" && <label>Lier au clip<select value={items.findIndex(item => item.instanceId && item.instanceId === selected.linkedClipId) < 0 ? "" : items.findIndex(item => item.instanceId && item.instanceId === selected.linkedClipId)}
                onChange={event => linkSelectedTo(event.target.value)}><option value="">Aucun lien</option>
                {items.map((item,index) => item.item_type === "clip" ? <option key={index} value={index}>{item.title}</option> : null)}
              </select></label>}
              <label>Note / texte<textarea value={selected.note} onChange={(e)=>updateSelected({note:e.target.value})}/></label>

              {(selected.item_type==="clip" || selected.item_type==="freeze") && <>
                <div className="mp-inspector-tools mp-draw-tools">
                  <button className={drawMode==="arrow"?"on":""} onClick={()=>activateDrawing("arrow")}>➜ Flèche</button>
                  <button className={drawMode==="line"?"on":""} onClick={()=>activateDrawing("line")}>／ Ligne</button>
                  <button className={drawMode==="circle"?"on":""} onClick={()=>activateDrawing("circle")}>○ Cercle</button>
                  <button className={drawMode==="zone"?"on":""} onClick={()=>activateDrawing("zone")}>▭ Zone</button>
                  <button className={drawMode==="freehand"?"on":""} onClick={()=>activateDrawing("freehand")}>✎ Libre</button><button className={drawMode==="tracker"?"on":""} onClick={()=>activateDrawing("tracker" as any)}>◎ Suivi</button>
                  <button className={drawMode==="text"?"on":""} onClick={()=>activateDrawing("text")}>T Texte</button>
                  <input type="color" value={drawColor} onChange={(e)=>setDrawColor(e.target.value)}/>
                </div>
                <button onClick={()=>updateSelected({annotations:selected.annotations.slice(0,-1)})}>↶ Annuler le dernier dessin</button>
                {selected.annotations.length > 0 && <div className="mp-annotation-list">
                  <strong>Annotations temporelles</strong>
                  {selected.annotations.map((drawing, drawingIndex) => (
                    <div key={drawing.id} className={`mp-annotation-row ${selectedDrawingId===drawing.id?"on":""}`}>
                      <button className="mp-annotation-name" onClick={()=>setSelectedDrawingId(drawing.id)}>
                        {drawing.kind === "arrow" ? "Flèche" : drawing.kind === "circle" ? "Cercle" : drawing.kind === "line" ? "Ligne" : drawing.kind === "zone" ? "Zone" : drawing.kind === "freehand" ? "Dessin libre" : drawing.kind === "tracker" ? "Suivi joueur" : "Texte"}
                      </button>
                      <input type="number" step=".1" value={drawing.start} title="Apparition" onChange={(e)=>{ const value=numberValue(e.target.value); updateSelected({annotations:selected.annotations.map((row,i)=>i===drawingIndex?{...row,start:value,end:Math.max(value,row.end)}:row)}); }}/>
                      <span>→</span>
                      <input type="number" step=".1" value={drawing.end} title="Disparition" onChange={(e)=>{ const value=numberValue(e.target.value); updateSelected({annotations:selected.annotations.map((row,i)=>i===drawingIndex?{...row,end:Math.max(row.start,value)}:row)}); }}/>
                      <button className="danger mini" onClick={()=>updateSelected({annotations:selected.annotations.filter((_,i)=>i!==drawingIndex)})}>×</button>
                    </div>
                  ))}
                  {selectedDrawingId && <div className="mp-inspector-tools" aria-label="Déplacer le dessin sélectionné">
                    {([["←",-12,0],["→",12,0],["↑",0,-12],["↓",0,12]] as const).map(([label,x,y]) =>
                      <button key={label} type="button" onClick={() => updateSelected({annotations:selected.annotations.map(drawing => drawing.id !== selectedDrawingId ? drawing : {
                        ...drawing,x1:drawing.x1+x,y1:drawing.y1+y,x2:drawing.x2+x,y2:drawing.y2+y,
                        points:drawing.points?.map(point => ({x:point.x+x,y:point.y+y})),
                      })})}>{label}</button>)}
                  </div>}
                  <small>Début et fin sont exprimés dans le temps source du clip. Tu peux donc faire apparaître puis disparaître chaque annotation exactement au bon moment.</small>
                </div>}
              </>}

              {selected.item_type === "clip" && <div className="mp-inspector-tools"><button onClick={splitSelectedClip}>✂ Scinder ici</button><button onClick={resetSelectedTrim}>↺ Réinitialiser rognage</button></div>}
              <div className="mp-inspector-tools"><button onClick={duplicateSelected}>⧉ Dupliquer</button></div>
              {["title","text","image"].includes(selected.item_type) && <>
                <div className="mp-two"><label>X %<input type="number" value={selected.x ?? 50} onChange={e=>updateSelected({x:numberValue(e.target.value)})}/></label><label>Y %<input type="number" value={selected.y ?? 50} onChange={e=>updateSelected({y:numberValue(e.target.value)})}/></label></div>
                <div className="mp-two"><label>Largeur %<input type="number" min="5" max="100" value={selected.width ?? (selected.item_type === "image" ? 30 : 70)} onChange={e=>updateSelected({width:numberValue(e.target.value)})}/></label><label>Rotation°<input type="number" value={selected.rotation ?? 0} onChange={e=>updateSelected({rotation:numberValue(e.target.value)})}/></label></div>
                <label>Couleur du texte<input type="color" value={selected.color ?? "#ffffff"} onChange={event => updateSelected({color:event.target.value})}/></label><label>Opacité<input type="range" min="0" max="1" step=".05" value={selected.opacity ?? 1} onChange={e=>updateSelected({opacity:numberValue(e.target.value)})}/></label>
                {selected.item_type !== "image" && <><div className="mp-two"><label>Taille texte<input type="number" min="10" max="140" value={selected.fontSize ?? (selected.item_type === "title" ? 48 : 30)} onChange={e=>updateSelected({fontSize:numberValue(e.target.value)})}/></label><label>Police<select value={selected.fontFamily ?? "Arial"} onChange={e=>updateSelected({fontFamily:e.target.value})}><option>Arial</option><option>Roboto</option><option>Georgia</option><option>Impact</option></select></label></div><label>Alignement<select value={selected.textAlign ?? "center"} onChange={e=>updateSelected({textAlign:e.target.value as "left"|"center"|"right"})}><option value="left">Gauche</option><option value="center">Centre</option><option value="right">Droite</option></select></label></>}
                <label><input type="checkbox" checked={selected.locked ?? false} onChange={e=>updateSelected({locked:e.target.checked})}/> Verrouiller le calque</label>
              </>}
              <button disabled={selectedIndex === 0} onClick={() => moveItem(selectedIndex, selectedIndex - 1)}>← Déplacer avant</button>
              <button disabled={selectedIndex >= items.length - 1} onClick={() => moveItem(selectedIndex, selectedIndex + 1)}>Déplacer après →</button>
              <button className="danger" onClick={()=>removeItem(selectedIndex)}>🗑 Retirer de la timeline</button>
            </div>
            </details>
          )}

          {selected?.item_type === "freeze" && (
            <div className="mp-freeze-inspector">
              <strong>Arrêt sur image</strong>
              <label>
                Durée
                <input
                  type="number"
                  min="0.2"
                  step="0.1"
                  value={selected.duration ?? selected.freeze_duration ?? 2}
                  onChange={(e) => {
                    const duration = Math.max(0.2, numberValue(e.target.value));
                    updateSelected({ duration, freeze_duration: duration });
                  }}
                />
              </label>
              <small>Image figée à {`${String(Math.floor(numberValue(selected.freeze_time)/60)).padStart(2,"0")}:${String((numberValue(selected.freeze_time)%60).toFixed(1)).padStart(4,"0")}`}</small>
            </div>
          )}

          {selected?.item_type === "audio" && (
            <div className="mp-audio-inspector">
              <strong>Audio</strong>
              <label>Fondu d’entrée (s)<input type="number" min="0" step=".1" value={selected.fadeIn ?? 0} onChange={event => updateSelected({fadeIn:Math.max(0,Number(event.target.value))})}/></label>
              <label>Fondu de sortie (s)<input type="number" min="0" step=".1" value={selected.fadeOut ?? 0} onChange={event => updateSelected({fadeOut:Math.max(0,Number(event.target.value))})}/></label>
              <label><input type="checkbox" checked={selected.voice ?? false} onChange={event => updateSelected({voice:event.target.checked})}/> Atténuer le son du match</label>
              <label>
                Volume
                <input
                  type="range"
                  min="0"
                  max="1.5"
                  step="0.05"
                  value={selected.volume ?? 1}
                  onChange={(e) => updateSelected({ volume: Number(e.target.value) })}
                />
              </label>
              <small>{Math.round((selected.volume ?? 1) * 100)}%</small>
            </div>
          )}

          </>}
          </section>
          <details className="mp-inspector-options"><summary>Notes du projet</summary><textarea aria-label="Notes du projet" value={coachNote} onChange={(e)=>setCoachNote(e.target.value)}/></details>
        </aside>
          <div className="mp-storyboard" ref={filmRef} tabIndex={-1}>
          {!advancedView ? <section className="mp-film">
            <header><div><h2>Mon film</h2><small>{filmItems.length} élément{filmItems.length === 1 ? "" : "s"} · {formatClipTime(totalDuration)}</small></div>
              <div className="mp-film-actions">
                <button type="button" disabled={!historyAvailability.undo} onClick={undoEdit}>Annuler</button>
                <button type="button" disabled={!historyAvailability.redo} onClick={redoEdit}>Rétablir</button>
                <button type="button" onClick={chooseClips}>＋ Ajouter des clips</button>
                <button type="button" onClick={() => {setAdvancedView(true);setToolTab("titles");}}>Titres</button>
                <button type="button" disabled={!selected} onClick={() => {setAdvancedView(true);setToolTab("transitions");}}>Transitions</button>
              </div>
            </header>
            {otherItemCount > 0 && <button type="button" onClick={() => setAdvancedView(true)}>
              Voir les pistes titres, images et audio ({otherItemCount})
            </button>}
            {!filmItems.length && <p>Les clips ajoutés apparaissent ici dans l’ordre de lecture.</p>}
            {filmItems.length > 0 && <ol>{filmItems.map(({ item, index }, rank) => <li key={index}>
              <span className="mp-film-rank">{rank + 1}</span>
              <button type="button" className="mp-film-clip" aria-pressed={selectedIndex === index} onClick={() => selectTimelineItem(index)}>
                <span>{item.title || "Séquence"}</span><small>{formatClipTime(itemDuration(item))}</small>
              </button>
              <button type="button" disabled={rank === 0} aria-label="Monter dans le film"
                onClick={() => moveFilmItem(index, filmItems[rank - 1].index)}>↑</button>
              <button type="button" disabled={rank === filmItems.length - 1} aria-label="Descendre dans le film"
                onClick={() => moveFilmItem(index, filmItems[rank + 1].index)}>↓</button>
              <button type="button" aria-label="Retirer du film" onClick={() => removeItem(index)}>×</button>
            </li>)}</ol>}
          </section> : <>
          <div className="mp-timeline-head">
            <div>
              <strong>Timeline</strong>
              <small>{items.length} élément{items.length>1?"s":""} · {totalDuration.toFixed(1)}s</small>
            </div>
            <div>
              <button onClick={()=>setTimelineZoom(z=>Math.max(.5,z-.25))}>−</button>
              <span>{timelineZoom.toFixed(2)}×</span>
              <button onClick={()=>setTimelineZoom(z=>Math.min(8,z+.25))}>＋</button>
            </div>
          </div>

            <div className="mp-story-toolbar">
              <button type="button" disabled={selected?.item_type !== "clip"} onClick={splitSelectedClip}>✂ Scinder</button>
              <button onClick={() => {setClipPreviewIndex(null);chooseClips();}}>▣ Ajouter des clips</button>
              <button onClick={() => addDesignItem("title")}>T Titre</button>
              <button onClick={() => imageInputRef.current?.click()}>▧ Image</button>
              <button onClick={addFreezeItem}>❄ Arrêt sur image</button>
              <button onClick={() => addDesignItem("text")}>Ⅱ Pause / texte</button>
              <button onClick={() => {setToolTab("audio");setClipPreviewIndex(null);setCompactPanel("player");}}>♫ Audio</button>
              <button disabled={!selected} onClick={() => setToolTab('transitions')}>⌁ Transition</button>
              <div className="mp-zoom"><span>Zoom</span><input aria-label="Zoom de la timeline" type="range" min="0.5" max="8" step="0.25" value={timelineZoom} onChange={(e)=>setTimelineZoom(numberValue(e.target.value))}/></div>
            </div>
            <div className="mp-timeline-scroll">
              <div className="mp-timeline-content" style={{width:timelineWidth+78}}>
                <div className="mp-time-ruler" style={{width:timelineWidth}} onClick={event=>{const time=timelineTimeAt(event);setMontagePlaying(false);setPlayhead(Math.min(totalDuration,time));const entry=activeEntryAt('video',time);if(entry)setSelectedIndex(entry.index);}}>
                  {Array.from({length:Math.ceil(timelineWidth/timelineScale/5)},(_,index)=><span key={index} style={{left:index*5*timelineScale}}>{formatClipTime(index*5)}</span>)}
                </div>
                {([['overlay','Titres'],['video','Vidéo'],['drawing','Dessins'],['audio','Audio']] as const).map(([track,label]) => track === 'drawing' ? (
                <div key={track} className="mp-drawing-lane">
                  <strong>Dessins</strong>
                  {filmItems.flatMap(({item,index}) => item.annotations.map(drawing => {
                    const rate = item.playbackRate ?? 1;
                    const start = item.item_type === "freeze" ? 0 : Math.max(0,(drawing.start-item.clip_start)/rate);
                    const end = item.item_type === "freeze" ? itemDuration(item) : Math.min(itemDuration(item),(drawing.end-item.clip_start)/rate);
                    return end > start ? <button type="button" key={`${index}:${drawing.id}`}
                      style={{left:78+(timelineStartOf(item,index)+start)*timelineScale,width:Math.max(16,(end-start)*timelineScale)}}
                      onClick={() => {selectTimelineItem(index);setPlayhead(timelineStartOf(item,index)+start);setSelectedDrawingId(drawing.id);setPanelTab("settings");setCompactPanel("library");}}
                      title={`Dessin lié à ${item.title}`}>↳ {drawing.text || "Dessin"}</button> : null;
                  }))}
                </div>
                ) : (
                  <div key={track} className={`mp-timeline-lane track-${track}`} style={{height:track==='overlay'?Math.max(1,slotEnds.length)*34:track==='video'?66:32}}>
                    <strong className="mp-lane-label">{label}</strong>
                    <div className="mp-lane-body" data-track={track} onDragOver={event=>event.preventDefault()} onDrop={event=>dropOnTrack(event,track)}>
                      {items.map((item,index)=>montageTrack(item)===track && <button key={`${item.action_id}:${index}`} data-item-index={index} title={`${item.title} · ${formatClipTime(itemDuration(item))}${item.action?' · '+actionSub(item.action,matchMap):''}`} className={`mp-story-card type-${item.item_type} ${selectedIndex===index?'selected':''}`} style={{left:timelineStartOf(item,index)*timelineScale,width:Math.max(2,itemDuration(item)*timelineScale),top:track==='overlay'?(overlaySlots.get(index) || 0)*34+3:3}} onClick={()=>selectTimelineItem(index)} draggable onDragStart={event=>event.dataTransfer.setData('text/mybasket-story-index',String(index))} onDragOver={event=>event.preventDefault()} onDrop={event=>dropOnTrack(event,track,track==='video'?index:undefined)}>
                        {track==='video' && <div className="mp-story-visual">{item.item_type==='clip'?<ClipThumbnail paused={montagePlaying || clipPreviewPlaying} src={actionVideoUrl(item.action,matchMap)} time={item.clip_start}/>:<span>{item.title}</span>}</div>}
                        {item.waveform?.length ? <span className="mp-waveform" aria-hidden="true">{item.waveform.map((value,i) =>
                          <i key={i} style={{height:`${Math.max(8,value*100)}%`}} />)}</span> : null}
                        <strong className="mp-story-title">{item.linkedClipId ? "↳ " : ""}{item.title || item.item_type}</strong>
                        <small>{formatClipTime(itemDuration(item))}</small>
                        {item.item_type === "clip" && selectedIndex === index && (["start", "end"] as const).map(edge => (
                          <span key={edge} className={`mp-trim-handle edge-${edge}`} title={edge === "start" ? "Ajuster le début" : "Ajuster la fin"}
                            draggable={false} onDragStart={event => event.preventDefault()} onClick={event => event.stopPropagation()}
                            onPointerDown={event => beginTimelineTrim(event, index, edge)} />
                        ))}
                        <b onClick={event=>{event.stopPropagation();removeItem(index);}}>×</b>
                      </button>)}
                      {track === "video" && timelineEntries.filter(({ item }) => montageTrack(item) === "video").slice(1).map(({ item, index, start }) =>
                        (item.item_type === "clip" || item.item_type === "freeze") && <button key={`cut-${index}`} type="button" className="mp-cut-transition"
                          style={{ left: start * timelineScale }} aria-label={`Transition avant ${item.title}`}
                          onClick={() => { selectTimelineItem(index); setToolTab("transitions"); }}>◇</button>)}
                      {track === "video" && filmItems.slice(1).map(({ item,index },rank) => {
                        const previous = filmItems[rank];
                        return previous.item.item_type === "clip" && item.item_type === "clip" && <button type="button"
                          key={`roll-${index}`} className="mp-shared-cut" style={{left:timelineStartOf(item,index)*timelineScale}}
                          aria-label={`Ajuster la coupe entre ${previous.item.title} et ${item.title}`}
                          onPointerDown={event => beginSharedCut(event,previous.index,index)}
                          onKeyDown={event => {
                            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                            event.preventDefault();event.stopPropagation();
                            rollCut(previous.index,index,event.key === "ArrowRight" ? .1 : -.1);
                          }}>↔</button>;
                      })}
                      {!items.some(item=>montageTrack(item)===track) && <span className="mp-lane-hint">{track==='overlay'?'Glisse un titre ici pour le superposer à la vidéo':track==='video'?'Glisse tes clips ici · un carton placé ici apparaît seul':'Piste audio'}</span>}
                    </div>
                  </div>
                ))}
                <i className="mp-timeline-playhead" style={{left:78+playhead*timelineScale}} />
              </div>
            </div>

          </>}
          </div>
      </main>


      {shareOpen && (
        <div className="mp-modal-backdrop" onClick={()=>setShareOpen(false)}>
          <div className="mp-share" onClick={(e)=>e.stopPropagation()}>
            <h2>Partager le montage</h2>
            <input value={recipient} onChange={(e)=>setRecipient(e.target.value)} placeholder="E-mail ou téléphone"/>
            <div><button onClick={()=>void share("mail")}>E-mail</button><button onClick={()=>void share("whatsapp")}>WhatsApp</button><button onClick={()=>void share("copy")}>Copier</button><button onClick={()=>void share("native")}>Partager</button></div>
          </div>
        </div>
      )}

      {toast && <div role="status" aria-live="polite" className="mp-toast">{toast}</div>}

      <style jsx>{`
        .mp-guide{padding:10px 14px;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;background:#fbf6f7;border-bottom:1px solid #ecdce2}
        .mp-guide nav{display:flex;flex-wrap:wrap;gap:6px}.mp-guide button,.mp-film button,.mp-stage-intro button{border:1px solid #ded0d5;background:#fff;color:var(--wine);border-radius:8px;min-height:34px;padding:5px 9px;font-weight:720;cursor:pointer}
        .mp-guide button:disabled,.mp-film button:disabled{opacity:.45;cursor:default}.mp-guide button b{display:inline-grid;place-items:center;width:20px;height:20px;margin-right:4px;background:var(--wine);color:#fff;border-radius:50%;font-size:11px}
        .mp-guide .mp-view-toggle{background:#f4e8ec}.mp-film{padding:12px;border:1px solid #eadfe2;border-radius:12px;background:#fff}.mp-film header{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px}.mp-film h2{margin:0;color:var(--wine);font-size:17px}
        .mp-film ol{display:grid;gap:5px;max-height:300px;overflow:auto;list-style:none;padding:0;margin:10px 0 0}.mp-film li{display:flex;align-items:center;gap:4px}.mp-film-rank{min-width:24px;text-align:center;color:#6b555e;font-size:12px}
        .mp-film .mp-film-clip{flex:1;min-width:0;display:flex;justify-content:space-between;gap:7px;align-items:center;text-align:left}.mp-film-clip span{min-width:0;overflow-wrap:anywhere}.mp-film-clip small{white-space:nowrap}.mp-film .mp-film-clip[aria-pressed=true]{background:#f6e8ed}
        .mp-stage-intro{display:grid;gap:10px;text-align:center;justify-items:center;padding:8px}.mp-stage-intro strong{color:#fff}.mp-film-actions{display:flex;flex-wrap:wrap;gap:4px}
        .montage-pro{--wine:#7b1730;--wine2:#9d2344;--gold:#c9972f;--ink:#17181c;--muted:#6f737c;--line:#e6e8ec;--soft:#f5f6f8;min-height:100vh;background:#f5f6f8;color:var(--ink);font-family:Inter,Arial,sans-serif}
        .montage-pro button,.montage-pro input,.montage-pro select,.montage-pro textarea{font:inherit}
        .mp-header{height:78px;background:#fff;border-bottom:1px solid var(--line);display:grid;grid-template-columns:minmax(290px,1fr) minmax(260px,420px) auto;align-items:center;gap:18px;padding:0 24px;position:sticky;top:0;z-index:30}
        .mp-brand{display:flex;align-items:center;gap:12px}.mp-logo{width:40px;height:40px;border-radius:12px;background:#111;color:#fff;display:grid;place-items:center}.mp-brand>div{display:grid;gap:3px}.mp-brand strong{font-size:22px;line-height:1}.mp-brand em{font-style:normal;font-size:11px;color:#7d818a;font-weight:650}
        .mp-project-name{display:flex;align-items:center;gap:8px}.mp-project-name input{width:100%;border:1px solid #dddfe4;background:#fff;border-radius:10px;padding:10px 12px;font-weight:800}.mp-save-pill{font-size:10px;color:#747981;white-space:nowrap}.mp-save-pill.saving{color:#a87510}.mp-save-pill.error{color:#b72d3e}
        .mp-header-actions{display:flex;gap:8px;align-items:center}.mp-header-actions>button,.mp-add-menu-wrap>button{height:40px;border:1px solid #dfe2e7;background:#fff;color:#25272b;border-radius:10px;padding:0 14px;font-weight:850}.mp-header-actions .gold{background:var(--wine);border-color:var(--wine);color:#fff}.mp-more{width:42px;padding:0!important}.mp-add-menu{display:none}
        .mp-grid{display:grid;grid-template-columns:250px minmax(520px,1fr) 310px 280px;gap:12px;padding:12px;min-height:calc(100vh - 78px);align-items:start}
        .mp-library,.mp-match-clips,.mp-inspector,.mp-center{background:#fff;border:1px solid var(--line);border-radius:14px;box-shadow:0 4px 18px #16191d0a}
        .mp-library,.mp-match-clips,.mp-inspector{padding:14px;height:calc(100vh - 104px);overflow:auto;position:sticky;top:90px}
        .mp-playlist-title{display:flex;justify-content:space-between;gap:10px;align-items:flex-start}.mp-playlist-title strong{display:block;font-size:18px}.mp-playlist-title small{display:block;color:#858992;font-size:10px;margin-top:4px;line-height:1.35}.mp-playlist-title>button{width:34px;height:34px;border:0;border-radius:9px;background:var(--wine);color:#fff;font-size:20px}
        .mp-playlist-tabs{display:grid;grid-template-columns:1fr 1fr;gap:4px;margin:14px 0;background:#f3f4f6;border-radius:10px;padding:3px}.mp-playlist-tabs button{border:0;background:transparent;border-radius:8px;padding:8px;font-size:11px;font-weight:800;color:#6f737c}.mp-playlist-tabs button.on{background:var(--wine);color:#fff}
        .mp-playlist-list{display:grid;gap:8px}.mp-playlist-card{border:1px solid #e3e5e9;border-radius:11px;padding:7px;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:5px;align-items:center;background:#fff}.mp-playlist-card.on{background:#fff4f6;border-color:#bd7283}.mp-playlist-open{border:0;background:transparent;display:grid;grid-template-columns:46px minmax(0,1fr);gap:8px;align-items:center;text-align:left;min-width:0}.mp-playlist-thumb{height:42px;border-radius:8px;background:linear-gradient(135deg,#2b2024,#8a2039);color:#fff;display:grid;place-items:center}.mp-playlist-open>span:last-child{min-width:0}.mp-playlist-open strong,.mp-playlist-open small{display:block}.mp-playlist-open strong{font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.mp-playlist-open small{font-size:9px;color:#7d8189;margin-top:3px}.mp-playlist-menu{display:grid;gap:2px}.mp-playlist-menu button{border:0;background:transparent;color:#747881;width:25px;height:23px;border-radius:6px}.mp-playlist-menu button:hover{background:#f1f2f4}
        .mp-playlist-drop{margin-top:12px;border:1px dashed #d4d7dc;border-radius:11px;padding:14px;text-align:center;color:#7c8088}.mp-playlist-drop span{display:block;font-size:22px;color:var(--wine)}.mp-playlist-drop strong,.mp-playlist-drop small{display:block}.mp-playlist-drop strong{font-size:10px;margin-top:3px}.mp-playlist-drop small{font-size:9px;margin-top:2px}
        .mp-center{padding:12px;min-width:0}.mp-stage{position:relative;background:#090909;border-radius:12px;overflow:hidden;aspect-ratio:16/9;display:grid;place-items:center}.mp-stage video{width:100%;height:100%;object-fit:contain}.mp-stage canvas{position:absolute;inset:0;width:100%;height:100%}.mp-stage-empty{color:#9297a0;font-size:13px}.mp-editable-overlay{position:absolute;z-index:8}.mp-editable-overlay img{width:100%;display:block}.mp-design-preview{color:#fff;text-align:center;z-index:8}.mp-live-overlay{position:absolute;left:50%;top:12%;transform:translateX(-50%);background:#000a;color:#fff;padding:10px 16px;border-radius:8px;z-index:9}.mp-live-overlay img{max-width:220px}
        .mp-player-bar{display:grid;grid-template-columns:34px 42px 34px 1fr 72px;gap:6px;align-items:center;margin-top:8px}.mp-player-bar button,.mp-player-bar select{height:34px;border:1px solid #e0e2e6;background:#fff;border-radius:8px}.mp-player-bar button:nth-child(2){background:var(--wine);color:#fff;border-color:var(--wine)}.mp-time{display:grid;grid-template-columns:auto 1fr auto;gap:8px;align-items:center;font-size:9px;color:#777}.mp-time div{height:5px;background:#e5e6e9;border-radius:999px;overflow:hidden}.mp-time i{display:block;width:30%;height:100%;background:var(--wine)}
        .mp-tools{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;padding:8px;border:1px solid var(--line);border-radius:10px}.mp-tools button{border:0;background:#f5f6f8;border-radius:8px;padding:8px 10px;font-size:10px;font-weight:750}.mp-tools button.on{background:#f2dfe4;color:var(--wine)}
        .mp-render-status{margin-top:8px;padding:10px;border-radius:10px;background:#faf6ec;border:1px solid #ead9af;display:grid;grid-template-columns:1fr auto;gap:8px;font-size:10px}.mp-render-progress{grid-column:1/-1;height:5px;background:#eee;border-radius:99px;overflow:hidden}.mp-render-progress i{display:block;height:100%;background:var(--gold)}
        .mp-timeline-head{display:flex;justify-content:space-between;align-items:center;margin-top:12px;padding:8px 4px}.mp-timeline-head strong{font-size:14px}.mp-timeline-head small{margin-left:8px;color:#858992}.mp-timeline-head button{border:1px solid #ddd;background:#fff;border-radius:7px}.mp-timeline-head span{font-size:9px;margin:0 5px}
        .mp-storyboard{border:1px solid var(--line);border-radius:12px;overflow:hidden;background:#fafbfc}.mp-storyboard-ruler{height:30px;padding:0 12px;display:flex;justify-content:space-between;align-items:end;border-bottom:1px solid var(--line);color:#8a8e96;font-size:8px}.mp-storyboard-strip{min-height:118px;padding:10px;display:flex;gap:7px;overflow:auto;align-items:stretch}.mp-storyboard-empty{flex:1;border:1px dashed #cfd3d9;border-radius:9px;display:grid;place-items:center;color:#969aa2;font-size:11px}.mp-story-card{min-width:125px;max-width:160px;border:1px solid #dde0e5;background:#fff;border-radius:9px;padding:5px;text-align:left;position:relative}.mp-story-card.selected{border:2px solid var(--wine)}.mp-story-visual{height:58px;border-radius:6px;background:linear-gradient(135deg,#d7c0a1,#7b1730);display:grid;place-items:center;color:#fff}.mp-story-title{display:block;font-size:9px;margin-top:5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.mp-story-card small{font-size:8px;color:#888}.mp-story-card>b{position:absolute;right:5px;top:5px;background:#fff;border-radius:50%;width:18px;height:18px;display:grid;place-items:center}.mp-story-index{position:absolute;left:8px;top:8px;z-index:2;background:#111c;color:#fff;border-radius:5px;padding:2px 4px;font-size:7px}.mp-story-add{min-width:80px;border:1px dashed #cfd3d9;background:#fff;border-radius:9px;font-size:20px;color:var(--wine)}.mp-story-add small{display:block;font-size:8px;color:#777}.mp-story-toolbar{display:flex;gap:6px;align-items:center;border-top:1px solid var(--line);padding:8px;flex-wrap:wrap}.mp-story-toolbar button{border:0;background:#fff;border-radius:7px;padding:7px 9px;font-size:9px}.mp-zoom{margin-left:auto;display:flex;gap:6px;align-items:center;font-size:8px}
        .mp-match-source,.mp-match-source-status{display:grid;gap:5px;min-width:0}.mp-match-source strong{font-size:11px;color:var(--wine)}.mp-match-source-status{border:1px solid var(--line);border-radius:8px;background:#faf6f7;padding:7px;color:#5f3943}.mp-match-source-status small{display:block;font-size:10px;overflow-wrap:anywhere}.mp-match-source-status :global(.local-video-selection){display:grid;gap:4px;min-width:0}.mp-match-source-status :global(.local-video-picker){border:1px solid var(--wine);border-radius:6px;background:var(--wine);color:white;padding:6px;font-size:11px;cursor:pointer}
        .mp-match-clips-head{display:flex;justify-content:space-between;align-items:center}.mp-match-clips-head>div{display:flex;gap:7px;align-items:center}.mp-match-clips-head strong{font-size:16px}.mp-match-clips-head span{background:#f0e4e7;color:var(--wine);font-size:9px;font-weight:900;border-radius:99px;padding:3px 6px}.mp-match-clips-head select{border:1px solid #e0e2e6;background:#fff;border-radius:8px;padding:7px;font-size:9px}.mp-clips-search{width:100%;margin-top:10px;border:1px solid #e0e2e6;border-radius:9px;padding:9px 10px;font-size:10px}.mp-quick-filters{display:flex;gap:5px;margin:8px 0;overflow:auto}.mp-quick-filters button{border:0;background:#f0f1f3;color:#737780;border-radius:999px;padding:6px 8px;font-size:8px;white-space:nowrap}.mp-quick-filters button.on{background:var(--wine);color:#fff}.mp-library-select{width:100%;border:1px solid #e0e2e6;border-radius:8px;padding:8px;margin-bottom:8px;font-size:9px;background:#fff}
        .mp-match-clip-list{display:grid;gap:7px}.mp-match-clip{display:grid;grid-template-columns:18px minmax(0,1fr) 27px 30px;gap:4px;align-items:center;border-bottom:1px solid #eee;padding:5px 0}.mp-match-clip-open{border:0;background:transparent;display:grid;grid-template-columns:72px minmax(0,1fr);gap:7px;text-align:left;min-width:0}.mp-match-thumb{height:45px;border-radius:7px;background:linear-gradient(135deg,#3b2b27,#8b6346);color:#fff;display:grid;place-items:center;position:relative}.mp-match-thumb small{position:absolute;right:3px;bottom:3px;background:#000b;border-radius:4px;padding:2px 3px;font-size:7px}.mp-match-copy{min-width:0}.mp-match-copy strong,.mp-match-copy small{display:block}.mp-match-copy strong{font-size:9px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.mp-match-copy small{font-size:8px;color:#858992;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.mp-mini-star,.mp-mini-add{width:27px;height:27px;border:1px solid #ddd;background:#fff;border-radius:7px}.mp-mini-star.on{color:#c69222}.mp-mini-add{font-size:17px;color:var(--wine)}
        .mp-detail-title{border-bottom:1px solid var(--line);padding-bottom:10px;margin-bottom:10px}.mp-detail-title strong,.mp-detail-title small{display:block}.mp-detail-title strong{font-size:16px}.mp-detail-title small{font-size:9px;color:#8a8e96;margin-top:3px}.mp-inspector-form{display:grid;gap:10px}.mp-inspector-form label{font-size:9px;color:#6f737c;font-weight:800}.mp-inspector-form input,.mp-inspector-form textarea,.mp-inspector-form select{width:100%;margin-top:4px;border:1px solid #e0e2e6;background:#fff;border-radius:8px;padding:8px;color:#222}.mp-readonly{margin-top:4px;background:#f4f5f7;border-radius:8px;padding:8px}.mp-empty{border:1px dashed #d3d6db;border-radius:9px;padding:16px;text-align:center;color:#90949c;font-size:10px}.mp-clip-time-readable,.mp-trim-panel,.mp-nudge,.mp-design-controls,.mp-drawing-list,.mp-project-box{border:1px solid var(--line);border-radius:9px;padding:9px}.mp-clip-time-readable{display:grid;grid-template-columns:repeat(3,1fr);gap:5px;font-size:8px}.mp-clip-time-readable span,.mp-clip-time-readable b{display:block}.mp-trim-labels{display:flex;justify-content:space-between;font-size:8px}.mp-trim-range input{width:100%}.mp-nudge{display:flex;gap:5px;flex-wrap:wrap}.mp-nudge button,.mp-inspector-form button{border:1px solid #e0e2e6;background:#fff;border-radius:7px;padding:7px;font-size:9px}.mp-danger{color:#b62d40!important}.mp-share-modal,.mp-preview-modal{position:fixed;inset:0;background:#0009;z-index:80;display:grid;place-items:center;padding:20px}.mp-share,.mp-preview-card{background:#fff;color:#222;border-radius:14px;max-width:760px;width:min(94vw,760px);padding:18px}.mp-preview-card video{width:100%;background:#000;border-radius:10px}.mp-modal-tags{display:flex;gap:5px;flex-wrap:wrap}.mp-modal-tags i{font-style:normal;background:#f1f2f4;border-radius:99px;padding:4px 7px;font-size:8px}
        .mp-grid{grid-template-columns:180px minmax(280px,.85fr) minmax(340px,1.2fr) 220px;min-height:0;align-items:stretch}
        .mp-library,.mp-match-clips,.mp-inspector{position:static;height:min(66vh,720px);min-height:320px;overflow:auto;padding:12px}
        .mp-center{height:min(66vh,720px);min-height:320px;overflow:auto}
        .mp-storyboard{grid-column:1/-1;background:#fff;min-width:0}
        .mp-match-clip-list{grid-template-columns:repeat(auto-fill,minmax(125px,1fr));gap:9px}
        .mp-match-clip{position:relative;border:1px solid var(--line);border-radius:9px;padding:6px;grid-template-columns:18px 1fr 28px 28px;align-items:center}
        .mp-match-clip-open{grid-column:1/-1;grid-row:1;display:flex;flex-direction:column;gap:6px;width:100%;padding:0}
        .mp-match-thumb{width:100%;height:auto;aspect-ratio:16/9;overflow:hidden}
        .mp-match-copy strong{font-size:11px}.mp-match-copy small{font-size:10px;white-space:normal;line-height:1.4}.mp-match-copy{width:100%}
        .mp-match-clip input{grid-column:1;grid-row:2}.mp-mini-star{grid-column:3;grid-row:2}.mp-mini-add{grid-column:4;grid-row:2}
        .mp-inbox-button{border:1px solid var(--line);border-radius:10px;padding:12px;text-align:left;background:#fff4f6;width:100%;margin-bottom:12px;font-weight:800}.mp-inbox-button small{display:block;font-size:11px;font-weight:400;margin-top:5px}.mp-inbox-button b{float:right}
        .mp-source-card header{display:flex;justify-content:space-between;gap:10px;padding:8px 0}.mp-source-card h2{font-size:16px;margin:4px 0}.mp-source-card small{font-size:11px;color:var(--muted)}
        .mp-source-card button{border:1px solid var(--line);border-radius:8px;background:#fff;padding:8px;cursor:pointer}.mp-source-card footer,.mp-modal-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}.mp-source-card .gold{background:var(--wine);color:#fff}.mp-source-card video{width:100%;max-height:43vh;background:#090909;border-radius:10px}.mp-source-card kbd{font-size:9px}.mp-source-card .mp-stage-empty{background:#090909;padding:32px;display:grid;gap:12px;text-align:center}
        .mp-story-visual{overflow:hidden}.mp-match-clips-head strong{font-size:15px}.mp-library-select{font-size:11px}.mp-quick-filters button{font-size:10px}
        .mp-toast{position:fixed;bottom:22px;left:50%;transform:translateX(-50%);z-index:150;background:#29202b;color:#fff;border-radius:12px;padding:14px 20px;box-shadow:0 8px 28px #0003;max-width:min(640px,92vw);font-size:14px;line-height:1.4}
        .montage-pro button{cursor:pointer;min-height:32px}.montage-pro button:disabled{cursor:not-allowed;opacity:.45}.montage-pro :is(button,input,select,textarea,summary):focus-visible{outline:3px solid #c99b42;outline-offset:2px}
        .mp-playlist-card{grid-template-columns:minmax(0,1fr)}.mp-playlist-open{grid-template-columns:28px minmax(0,1fr);gap:5px}.mp-playlist-thumb{height:28px}.mp-playlist-menu{display:flex;justify-content:flex-end}
        .mp-advanced-filters{border:1px solid var(--line);border-radius:9px;margin:8px 0;padding:8px}.mp-advanced-filters summary{cursor:pointer;font-size:12px;font-weight:700}.mp-advanced-filters[open] summary{margin-bottom:10px}
        .mp-library,.mp-match-clips,.mp-inspector,.mp-center{height:clamp(320px,46vh,540px)}
        .mp-stage{width:min(100%,calc((clamp(320px,46vh,540px) - 170px) * 1.77778));margin-inline:auto}
        .mp-recovery{display:flex;align-items:center;gap:8px 12px;flex-wrap:wrap;padding:12px;background:#fff4dc;color:#603d0f}.mp-recovery button{background:#fff;border:1px solid #ae864f;border-radius:8px;padding:8px 12px;cursor:pointer}.mp-recovery button:first-of-type{background:#603d0f;color:#fff}
        .mp-stage-connect{min-width:0;max-width:100%;color:#e8e9ed}.mp-stage-connect strong{color:#fff;font-size:16px}.mp-stage-connect :global(.local-video-selection){display:grid;justify-items:center;gap:8px;min-width:0}.mp-stage-connect :global(.local-video-picker){padding:10px 16px;border:1px solid #fff;border-radius:8px;background:#fff;color:#6b1a2c;font-weight:700;cursor:pointer}.mp-stage-connect :global(.local-video-picker:disabled){opacity:.75;cursor:wait}.mp-stage-connect :global(small){color:#e8e9ed;overflow-wrap:anywhere}
        .mp-stage-connect{position:relative;z-index:2;display:grid;gap:12px;padding:24px;text-align:center}.mp-time input{width:100%;min-width:0;accent-color:var(--wine)}
        .mp-tools button{font-size:11px}.mp-story-toolbar button{font-size:11px}.mp-header-actions{flex-wrap:wrap}.mp-project-name{min-width:0}.mp-project-name input{min-width:0;width:100%}
        @media(max-width:1450px){.mp-grid{grid-template-columns:160px minmax(260px,.85fr) minmax(320px,1.2fr)}.mp-inspector{grid-column:1/-1;height:auto;min-height:0;max-height:260px;grid-row:3}.mp-brand em{display:none}.mp-storyboard{grid-row:2}}
        @media(max-width:1000px){.mp-stage{width:100%}.mp-header{height:auto;min-height:78px;padding:12px;grid-template-columns:1fr auto}.mp-project-name{grid-column:1/-1}.mp-grid{grid-template-columns:150px minmax(0,1fr)}.mp-library{grid-row:1/3;height:auto}.mp-match-clips{grid-column:2;grid-row:1;height:320px}.mp-center{grid-column:2;grid-row:2;height:auto;min-height:0}.mp-storyboard{grid-row:3}.mp-inspector{grid-row:4}}
        @media(max-width:650px){.mp-header{grid-template-columns:1fr}.mp-header-actions{flex-wrap:wrap}.mp-grid{grid-template-columns:minmax(0,1fr)}.mp-library,.mp-match-clips,.mp-center,.mp-inspector,.mp-storyboard{grid-column:1;grid-row:auto;min-height:0;height:auto;max-height:none}.mp-library{max-height:230px}.mp-match-clips{max-height:460px}.mp-storyboard-strip{min-height:130px}}

        .montage-pro [hidden]{display:none!important}
        .mp-header{min-height:60px;height:auto;padding:8px 14px;gap:12px}.mp-brand strong{font-size:17px}.mp-brand em{display:none}.mp-logo{width:32px;height:32px}.mp-header-actions button{padding:7px 10px;font-size:12px}
        .mp-grid{grid-template-columns:minmax(320px, .7fr) minmax(0,1.3fr);gap:8px;padding:8px}
        .mp-workspace-nav{grid-column:1/-1;grid-row:1;display:flex;align-items:center;gap:12px;min-width:0}.mp-workspace-nav>.mp-library-select{width:160px;margin:0;padding:7px;font-size:12px}.mp-workspace-nav small{margin-left:auto;font-size:11px;color:#777}
        .mp-workspace-nav [role=tablist],.mp-tool-tabs{display:flex;gap:3px;background:#eeeef1;border-radius:9px;padding:3px}
        .mp-workspace-nav [role=tab],.mp-tool-tabs button{border:0;background:transparent;border-radius:7px;padding:7px 12px;font-size:12px;font-weight:700;min-height:30px;cursor:pointer}.mp-workspace-nav [aria-selected=true],.mp-tool-tabs [aria-selected=true]{background:var(--wine);color:#fff}
        .mp-library,.mp-match-clips,.mp-inspector{grid-column:1;grid-row:2;height:clamp(300px,43vh,440px);max-height:none;min-height:0;padding:10px;position:static;overflow:auto}
        .mp-center{grid-column:2;grid-row:2;height:clamp(300px,43vh,440px);min-height:0;padding:10px;overflow:auto}
        .mp-stage{width:min(100%,calc((clamp(300px,43vh,440px) - 165px) * 1.77778));margin-inline:auto}
        .mp-tool-tabs{margin-top:7px;width:max-content;max-width:100%;overflow:auto}.mp-tools{margin-top:5px;padding:5px;gap:5px;min-height:38px}.mp-tools button{font-size:11px;padding:6px 9px;min-height:28px}.mp-tools small{font-size:10px;color:#777;flex-basis:100%;line-height:1.3}.mp-tools input[type=color]{width:32px;height:28px;padding:2px}.mp-tools label{font-size:12px}.mp-tools select{border:1px solid var(--line);border-radius:7px;padding:5px}
        .mp-title-composer{display:flex;flex-wrap:wrap;gap:6px;width:100%}.mp-title-composer input{flex:1;min-width:100px;border:1px solid var(--line);border-radius:7px;padding:6px 9px;font-size:12px}
        .mp-storyboard{grid-row:3;grid-column:1/-1}.mp-storyboard-strip{min-height:96px;padding:6px}.mp-story-visual{height:42px}.mp-story-card{min-width:112px;max-width:145px;padding:4px}.mp-storyboard-ruler{height:22px}.mp-story-toolbar{padding:5px;gap:4px}.mp-story-toolbar button{padding:5px 8px;min-height:28px}.mp-timeline-head{margin-top:2px;padding:4px}.mp-timeline-head strong{font-size:12px}
        @media(max-width:850px){.mp-grid{grid-template-columns:250px minmax(0,1fr)}.mp-workspace-nav{gap:6px;flex-wrap:wrap}.mp-workspace-nav [role=tab]{padding:6px 9px}.mp-workspace-nav small{display:none}.mp-stage{width:100%}.mp-center{height:auto;min-height:300px}.mp-tool-tabs button{padding:6px 8px;font-size:11px}}
        @media(max-width:600px){.mp-grid{grid-template-columns:minmax(0,1fr)}.mp-workspace-nav{grid-row:1}.mp-library,.mp-match-clips,.mp-inspector{grid-column:1;grid-row:2;height:250px;max-height:250px}.mp-center{grid-column:1;grid-row:3;min-height:0}.mp-storyboard{grid-row:4}.mp-stage{width:min(100%,420px)}.mp-header{grid-template-columns:1fr}.mp-header-actions{gap:4px}.mp-tool-tabs{width:100%;justify-content:space-between}}

        .mp-stage{container-type:inline-size}.mp-stage .mp-editable-overlay,.mp-stage .mp-live-overlay{line-height:1.15;white-space:pre-wrap;overflow-wrap:anywhere;max-height:100%;overflow:hidden;border-radius:0}.mp-stage .mp-live-overlay{cursor:move}.mp-stage .mp-live-overlay img{max-width:none;width:100%;display:block}
        .mp-clip-collections{display:flex;gap:3px;padding:3px;background:#f0f0f3;border-radius:8px;margin-bottom:8px}.mp-clip-collections button{flex:1;font-size:11px;padding:6px;border:0;border-radius:6px;background:transparent}.mp-clip-collections [aria-selected=true]{background:var(--wine);color:#fff}
        .mp-match-clip-list{display:grid;grid-template-columns:minmax(0,1fr);gap:4px}.mp-match-clip{display:grid;grid-template-columns:18px minmax(0,1fr) 28px 28px;padding:5px;gap:5px}.mp-match-clip-open{grid-column:2;grid-row:1;display:grid;grid-template-columns:62px minmax(0,1fr);align-items:center;gap:7px}.mp-match-clip input{grid-row:1;grid-column:1}.mp-mini-star{grid-row:1;grid-column:3}.mp-mini-add{grid-row:1;grid-column:4}.mp-match-thumb{height:38px;aspect-ratio:auto}.mp-match-copy strong{font-size:10px}.mp-match-copy small{font-size:9px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;line-height:1.3}.mp-preview-details{font-size:11px;margin-top:6px}.mp-preview-details summary{cursor:pointer}.mp-source-card footer button{font-size:11px}.mp-source-card h2{font-size:14px}
        .mp-match-clip{grid-template-columns:18px minmax(0,1fr) 28px 28px auto}.mp-mini-project{grid-row:1;grid-column:4;border:1px solid var(--line);border-radius:6px;background:#fff;color:var(--wine);min-height:26px}.mp-match-clip .mp-mini-add{grid-column:4}.mp-match-clip:has(.mp-mini-project) .mp-mini-add{grid-column:5}
        .mp-match-clip .mp-mini-add{width:auto;padding-inline:5px;white-space:nowrap;font-size:11px}
        .montage-pro[data-advanced=false] .mp-stage{width:min(100%,calc((clamp(300px,43vh,440px) - 100px) * 1.77778))}
        @media(max-width:600px){.montage-pro[data-advanced=false] .mp-stage{width:min(100%,420px)}}
        .mp-cut-transition{position:absolute;top:3px;transform:translateX(-50%);z-index:2;border:1px solid var(--line);border-radius:5px;background:#fff;color:var(--wine);font-size:10px;padding:1px 3px;cursor:pointer}
        .mp-copy-edit{display:flex;flex-wrap:wrap;gap:8px;align-items:end;margin-top:8px}.mp-copy-edit label{display:grid;gap:3px}.mp-copy-edit input[type=number]{width:88px}.mp-copy-edit input,.mp-copy-edit button{min-height:32px}
        .mp-title-composer select{max-width:240px;font-size:11px;min-width:0}
        .mp-timeline-scroll{overflow:auto;max-height:240px;border-top:1px solid var(--line)}.mp-timeline-content{position:relative;min-width:100%}.mp-time-ruler{height:24px;position:relative;margin-left:78px;font-size:9px;color:#777;cursor:crosshair}.mp-time-ruler span{position:absolute;top:5px;border-left:1px solid #ddd;padding-left:3px;height:19px}
        .mp-timeline-lane{position:relative;border-top:1px solid #ececf0;background:#fafafa;min-width:100%}.mp-lane-label{position:sticky;left:0;width:78px;height:100%;display:flex;align-items:center;padding:6px;background:#f4f4f6;border-right:1px solid #ddd;z-index:4;font-size:10px;line-height:1.3}.mp-lane-body{position:absolute;left:78px;right:0;top:0;bottom:0}.mp-lane-hint{position:absolute;top:8px;left:10px;font-size:10px;color:#999;pointer-events:none;white-space:nowrap}.mp-timeline-playhead{position:absolute;top:0;bottom:0;border-left:2px solid var(--wine);pointer-events:none;z-index:3}
        .mp-trim-handle{position:absolute;top:0;bottom:0;width:min(9px,35%);background:var(--wine);cursor:ew-resize;touch-action:none;z-index:2}
        .mp-trim-handle.edge-start{left:0}.mp-trim-handle.edge-end{right:0}
        .mp-timeline-lane .mp-story-card.selected.type-clip>b{right:10px}
        .mp-timeline-lane .mp-story-card{position:absolute;min-width:0!important;max-width:none!important;margin:0;padding:2px;border-radius:4px;height:28px;overflow:hidden;display:block}.mp-timeline-lane.track-video .mp-story-card{height:58px;background:#e5edf3}.mp-timeline-lane.track-overlay .mp-story-card{background:#eee2f5;border-color:#d4b8e3}.mp-timeline-lane.track-audio .mp-story-card{height:24px;background:#deefe5;border-color:#a4ceb8}.mp-timeline-lane .mp-story-visual{height:25px;border-radius:2px}.mp-timeline-lane .mp-story-title{font-size:9px;margin:1px 0 0;line-height:11px}.mp-timeline-lane small{font-size:8px;line-height:9px;display:block}.mp-timeline-lane .mp-story-card>b{display:none;width:14px;height:14px;right:1px;top:1px;font-size:11px}.mp-timeline-lane .mp-story-card:is(:hover,.selected)>b{display:grid}
        .mp-compact-player { display:none }
        .montage-pro.montage-pro {
          position:relative;
          min-height:100dvh;
          display:flex; flex-direction:column;
        }
        :global(body:has([data-montage-studio]) .site-header) { position:relative }
        .montage-pro.montage-pro > .mp-header { flex:none; position:relative }
        .montage-pro.montage-pro > .mp-grid {
          flex:1; min-height:0;
          grid-template-rows:auto auto auto;
          align-items:stretch;
        }
        .montage-pro.montage-pro .mp-grid > :is(.mp-library,.mp-match-clips,.mp-inspector,.mp-center) {
          height:auto; min-height:0; max-height:none; overflow:auto;
          overscroll-behavior:contain;
        }
        .montage-pro.montage-pro .mp-center { overflow:visible }
        .montage-pro.montage-pro .mp-grid > :is(.mp-library,.mp-match-clips,.mp-inspector) { max-height:72dvh }
        .montage-pro.montage-pro .mp-center .mp-stage {
          width:min(100%, 128dvh);
        }
        .montage-pro.montage-pro .mp-source-card video { display:block; width:100%; max-height:72dvh; object-fit:contain }
        .montage-pro.montage-pro .mp-storyboard {
          grid-row:3; min-height:0;
          display:flex; flex-direction:column;
        }
        .montage-pro.montage-pro .mp-timeline-scroll,
        .montage-pro.montage-pro .mp-film {
          min-height:0; max-height:none; overflow:auto; overscroll-behavior:contain;
        }
        .montage-pro.montage-pro .mp-timeline-scroll { flex:1 }
        .montage-pro.montage-pro :is(.mp-timeline-head,.mp-story-toolbar) { flex:none }
        .mp-brand a { text-decoration:none }
        @media(max-width:1050px) {
          .montage-pro.montage-pro .mp-grid > :is(.mp-library,.mp-match-clips,.mp-inspector) { grid-row:2; grid-column:1 }
          .montage-pro.montage-pro .mp-center { grid-row:2; grid-column:2 }
        }
        @media(max-width:650px) {
          .montage-pro.montage-pro > .mp-grid { grid-template-columns:minmax(0,1fr); grid-template-rows:auto auto auto }
          .montage-pro.montage-pro .mp-center { grid-column:1 }
          .montage-pro[data-compact-panel=player] .mp-grid > :is(.mp-library,.mp-match-clips,.mp-inspector),
          .montage-pro[data-compact-panel=library] .mp-center { display:none !important }
          .mp-compact-player { display:inline-block; padding:5px 8px; border:1px solid var(--line); border-radius:6px }
          .montage-pro.montage-pro .mp-header { padding:6px 8px; gap:5px; min-height:0 }
          .montage-pro.montage-pro .mp-story-toolbar { flex-wrap:nowrap; overflow-x:auto }
          .montage-pro.montage-pro .mp-story-toolbar button { flex:none }
        }
        .mp-inspector-block { padding:9px; margin-bottom:8px; border:1px solid var(--line); border-radius:7px }
        .mp-inspector-hint { color:var(--muted); font-size:11px; margin:4px 0 }
        .mp-trim-markers { display:flex; flex-wrap:wrap; align-items:center; gap:5px; margin-block:6px }
        .mp-trim-markers small { flex-basis:100% }
        .mp-layout-toggle { margin-left:auto; padding:5px 8px; border:1px solid var(--line); border-radius:6px; white-space:nowrap }
        .mp-chosen-list .mp-chosen-preview { display:block; width:70px; aspect-ratio:16/9; overflow:hidden; padding:0; background:#151418 }
        .mp-chosen-preview :global(img) { width:100%; height:100%; object-fit:cover }
        @media(min-width:1051px) {
          .montage-pro.montage-pro[data-layout=compact] .mp-grid { gap:6px; padding:6px }
          .montage-pro.montage-pro[data-layout=compact] .mp-grid > :is(.mp-library,.mp-match-clips,.mp-inspector) { max-height:56dvh; padding:8px }
          .montage-pro.montage-pro[data-layout=compact] .mp-center { padding:8px }
          .montage-pro.montage-pro[data-layout=compact] .mp-center .mp-stage { width:min(100%, 83dvh) }
          .montage-pro.montage-pro[data-layout=compact] .mp-source-card video { max-height:47dvh }
          .montage-pro.montage-pro[data-layout=compact] .mp-source-card header { padding-block:4px }
          .montage-pro.montage-pro[data-layout=compact] .mp-timeline-scroll { max-height:23dvh }
        }
        .mp-chosen-list { display:grid; gap:6px; padding:0; margin:0 0 12px; list-style:none }
        .mp-chosen-list li { display:grid; gap:4px; padding:8px; border:1px solid var(--line); border-radius:6px }
        .mp-chosen-list li div { display:flex; flex-wrap:wrap; gap:4px }
        .mp-chosen-list button { padding:5px 8px; border:1px solid var(--line); border-radius:5px }
        .mp-title-gallery { flex-basis:100%; display:grid; grid-template-columns:repeat(auto-fit,minmax(90px,1fr)); gap:6px }
        .mp-title-gallery button { display:grid; gap:5px; align-content:start; text-align:center }
        .mp-title-gallery span {
          display:grid; place-items:center; min-height:42px; padding:5px; border-radius:4px;
          color:white; background:#282226; overflow-wrap:anywhere; line-height:1.15;
        }
        .mp-title-gallery span[data-title-style=lower-third] { place-items:end start; border-bottom:4px solid #d4a24c }
        .mp-title-gallery span[data-title-style=chapter] { border-left:4px solid #d4a24c }
        .mp-title-gallery span[data-title-style=score] { background:#6b1a2c; font-weight:800 }
        .mp-title-gallery span[data-title-style=credits] { place-items:end center; font-weight:400 }
        .mp-audio-library { display:flex; flex-wrap:wrap; gap:6px; align-items:center }



      `}</style>
    </div>
  );
}
