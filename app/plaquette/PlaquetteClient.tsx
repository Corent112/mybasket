'use client';
import { ActionKindDialog } from '@/components/import/ActionKindDialog';
import { linkImportedDrawingPhases } from '@/lib/import/link-drawing-phases';
import { sampleImportedArc } from '@/lib/import/curve-handle';
import { COURT_FLOOR_PATTERNS, courtFloorProjection, floorPatternShade, isInsideThreePointArc, type CourtFloorPattern } from '@/lib/court-floor-pattern';
import { resolveSystemDrawingPreview } from "@/lib/system-drawing-preview";
import {drawingSessionStorage} from '@/lib/drawing-session-storage';

/**
 * app/plaquette/page.tsx
 * MyBasket.fr — PLAQUETTE (clone VISUEL exact du fichier mybasket-app_24.html)
 * --------------------------------------------------------------------------
 * - Mêmes structure DOM, mêmes classes CSS, mêmes couleurs/dimensions que l'original.
 * - Le terrain est affiché depuis TES 2 images (demi + complet), comme dans l'original
 *   (drawImage sur le canvas). Colle leurs URLs ci-dessous (URL http(s) ou data:base64).
 *   Tant qu'elles sont vides, le canvas se remplit en bordeaux #6B1A2C (fallback d'origine).
 * - Interactivité limitée aux ÉTATS VISUELS (onglets, sélection action/outil, demi/complet).
 *   Le moteur fonctionnel (phases, animation, dessin, exports) sera ajouté ensuite.
 *
 * NB : le CSS utilise les classes globales d'origine (.header, .ed-toolbar, …) et règle
 * html{font-size:15px}. Si tu préfères, déplace le bloc CSS dans app/globals.css.
 */

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import type { AiExerciseImport } from '@/lib/import/types';
import { drawingActionStrokeRatio } from "@/lib/drawing-action-style";
import { addDrawingOption, drawingOptions, drawingPath, drawingPlaybackGroups, drawingRecordingSegments, removeDrawingOption, type DrawingOptionPhase } from '@/lib/drawing-options';
import { machineBallCount, machineReserves, collectorForBasket, drawShootingMachine } from '@/lib/drawing-shooting-machine';
import { createClient } from '@/lib/supabase/client';
import type { Exercise } from '@/types/exercise';
import { exerciseDrawingEntries, replaceExerciseDrawingGroup } from '@/lib/drawing-exercise-library';
import { getExercise, updateExercise } from "@/lib/exercises";
import { getSystem, updateSystem } from "@/lib/systems";
import { uploadSchemaImage } from "@/lib/supabase/upload-schema";
import ContentNavigator from "@/components/content-navigator/ContentNavigator";
import type { ScoutingDrawingInput, ScoutingDrawing } from "@/lib/scouting-drawing-transfer";
import { appendShootingGridSchemas, shootingGridImages, shootingGridSchemaForImage } from "@/lib/shooting-grid-media";
import { parseShootingGridDrawing, shootingGridDrawingTable, shootingGridReturnUrl } from "@/lib/shooting-grid-drawing-context";
import { getPlaquetteTransfer, setPlaquetteTransfer, removePlaquetteTransfer } from "@/lib/plaquette-transfer";
import { listPrivatePlaybooks, listPlaybookSeries, listPersonalSystemTags, ensureDefaultPersonalSystemTags, createPlaybookSeries, createPersonalSystemTag, savePendingPlaybookSelection, clearPendingPlaybookSelection, type PlaybookSeries, type PersonalSystemTag } from '@/lib/playbook-series';
import { createPlaybook, type Playbook } from '@/lib/playbook';
import { listDrawingTeams, ensureDrawingSeasons, createDrawingSeason, type DrawingTeam, type DrawingSeason } from '@/lib/drawing-workspace';


const VideoDrawingImport = dynamic(() => import("@/components/ai/VideoDrawingImport"), { ssr: false });
const ExercisePhotoImport = dynamic(() => import("@/components/ai/ExercisePhotoImport"), { ssr: false });

type CourtStyle = {
  artwork?: keyof typeof COURT_ARTWORKS;
  floorPattern?: CourtFloorPattern;
  floorColor: string;
  paintColor: string;
  lineColor: string;
  borderColor: string;
  brandingColor: string;
};

type CourtColorField = Exclude<keyof CourtStyle, 'artwork' | 'floorPattern'>;

type CourtBranding = {
  text: string;
  logoDataUrl: string | null;
  logoAtCenter: boolean;
  useCustomBranding: boolean;
  showLogo: boolean;
  showText: boolean;
  logoScale: number;
  textScale: number;
  offsetX: number;
  offsetY: number;
  fontFamily: string;
  customFontName: string;
  customFontDataUrl: string | null;
};

type PlayerBaseColors = { attacker: string; defender: string };

type SavedCourtPreset = {
  id: string;
  name: string;
  style: CourtStyle;
  branding: CourtBranding;
  playerColors: PlayerBaseColors;
  courtType?: 'half' | 'full';
  preview?: string;
  createdAt: number;
};


const BUILTIN_COURT_FONTS = [
  { id: 'Basketball-Regular', label: 'Basketball-Regular', family: 'MyBasketCourtFont1', url: '/fonts/Basketball-Regular.otf' },
  { id: 'Basketball', label: 'Basketball', family: 'MyBasketCourtFont2', url: '/fonts/Basketball.otf' },
  { id: 'BigStar', label: 'BigStar', family: 'MyBasketCourtFont3', url: '/fonts/BigStar.otf' },
  { id: 'Brush Script', label: 'Brush Script', family: 'MyBasketCourtFont4', url: '/fonts/Brush%20Script.ttf' },
  { id: 'Long_Shot', label: 'Long_Shot', family: 'MyBasketCourtFont5', url: '/fonts/Long_Shot.ttf' },
  { id: 'OLD_SPORT_01', label: 'OLD_SPORT_01', family: 'MyBasketCourtFont6', url: '/fonts/OLD_SPORT_01.ttf' },
  { id: 'OLD_SPORT_02', label: 'OLD_SPORT_02', family: 'MyBasketCourtFont7', url: '/fonts/OLD_SPORT_02.ttf' },
  { id: 'Retrofunk', label: 'Retrofunk', family: 'MyBasketCourtFont8', url: '/fonts/Retrofunk%20.otf' },
  { id: 'Ristella', label: 'Ristella', family: 'MyBasketCourtFont9', url: '/fonts/Ristella.ttf' },
  { id: 'Romana Bold', label: 'Romana Bold', family: 'MyBasketCourtFont10', url: '/fonts/Romana%20Bold.otf' },
  { id: 'SfBigBold', label: 'SfBigBold', family: 'MyBasketCourtFont11', url: '/fonts/SfBigBold.ttf' },
  { id: 'SfBigCondensed', label: 'SfBigCondensed', family: 'MyBasketCourtFont12', url: '/fonts/SfBigCondensed.ttf' },
  { id: 'SfBigGras', label: 'SfBigGras', family: 'MyBasketCourtFont13', url: '/fonts/SfBigGras.ttf' },
  { id: 'SfBigScBold', label: 'SfBigScBold', family: 'MyBasketCourtFont14', url: '/fonts/SfBigScBold.ttf' },
  { id: 'Source', label: 'Source', family: 'MyBasketCourtFont15', url: '/fonts/Source.otf' },
  { id: 'Calibri', label: 'Calibri', family: 'Calibri', url: null },
  { id: 'Arial', label: 'Arial', family: 'Arial', url: null },
  { id: 'Times New Roman', label: 'Times New Roman', family: 'Times New Roman', url: null },
  { id: 'Verdana', label: 'Verdana', family: 'Verdana', url: null },
] as const;

const getCourtFontFamily = (fontId: string) => BUILTIN_COURT_FONTS.find((font) => font.id === fontId)?.family || fontId || 'Arial';

const DEFAULT_COURT_BRANDING: CourtBranding = {
  text: 'MYBASKET.FR',
  logoDataUrl: null,
  logoAtCenter: false,
  useCustomBranding: false,
  showLogo: true,
  showText: true,
  logoScale: 1,
  textScale: 1,
  offsetX: 0,
  offsetY: 0,
  fontFamily: 'Arial',
  customFontName: '',
  customFontDataUrl: null,
};

const BALL_ICON_URL = '/images/ballon-spalding-tf1000.jpg';
let BALL_ICON_IMAGE: HTMLImageElement | null = null;
const getBallIconImage = () => {
  if (typeof window === 'undefined') return null;
  if (!BALL_ICON_IMAGE) {
    BALL_ICON_IMAGE = new Image();
    BALL_ICON_IMAGE.src = BALL_ICON_URL;
  }
  return BALL_ICON_IMAGE;
};

const DEFAULT_COURT_STYLE: CourtStyle = {
  floorColor: '#F2B55F',
  paintColor: '#6B1A2C',
  lineColor: '#FFFFFF',
  borderColor: '#6B1A2C',
  brandingColor: '#FFFFFF',
};

const COURT_ARTWORKS = {
  monochrome: {
    half: '/plaquette/court-monochrome-half.webp',
    full: '/plaquette/court-monochrome-full-v2.webp',
  },
  rose: {
    half: '/plaquette/court-rose-half.webp',
    full: '/plaquette/court-rose-full.webp',
  },
  blue: {
    half: '/plaquette/court-blue-half.webp',
    full: '/plaquette/court-blue-full.webp',
  },
  red: {
    half: '/plaquette/court-red-half.webp',
    full: '/plaquette/court-red-full.webp',
  },
  gray: {
    half: '/plaquette/court-gray-half.webp',
    full: '/plaquette/court-gray-full.webp',
  },
} as const;

const COURT_STYLE_PRESETS: { id: string; label: string; style: CourtStyle }[] = [
  { id: 'original', label: 'Original', style: DEFAULT_COURT_STYLE },
  {
    id: 'monochrome',
    label: 'Noir et blanc',
    style: {
      artwork: 'monochrome',
      floorColor: '#FFFFFF',
      paintColor: '#FFFFFF',
      lineColor: '#111111',
      borderColor: '#FFFFFF',
      brandingColor: '#111111',
    },
  },
  {
    id: 'rose',
    label: 'Rose',
    style: {
      artwork: 'rose',
      floorColor: '#F3D7A7',
      paintColor: '#DB648C',
      lineColor: '#FFFFFF',
      borderColor: '#F3CDD8',
      brandingColor: '#573039',
    },
  },
  ...([
    { id: 'blue', label: 'Bleu', color: '#12568E' },
    { id: 'red', label: 'Rouge', color: '#741D2C' },
    { id: 'gray', label: 'Gris', color: '#474858' },
  ] as const).map(({ id, label, color }) => ({
    id,
    label,
    style: {
      ...DEFAULT_COURT_STYLE,
      artwork: id,
      floorColor: '#F3D7B0',
      paintColor: color,
      borderColor: color,
    },
  })),
];

const normalizeCourtStyle = (value: unknown): CourtStyle => {
  const v = (value && typeof value === 'object' ? value : {}) as Partial<CourtStyle>;
  const safeHex = (candidate: unknown, fallback: string) =>
    typeof candidate === 'string' && /^#[0-9a-f]{6}$/i.test(candidate)
      ? candidate.toUpperCase()
      : fallback;

  return {
    ...((value as { floorPattern?: string } | null)?.floorPattern === 'diamonds'
      ? { floorPattern: 'milwaukee' as const }
      : {}),
    ...(COURT_FLOOR_PATTERNS.some((pattern) => pattern.id === v.floorPattern)
      ? { floorPattern: v.floorPattern }
      : {}),
    ...((v.artwork && Object.hasOwn(COURT_ARTWORKS, v.artwork)) ? { artwork: v.artwork } : {}),
    floorColor: safeHex(v.floorColor, DEFAULT_COURT_STYLE.floorColor),
    paintColor: safeHex(v.paintColor, DEFAULT_COURT_STYLE.paintColor),
    lineColor: safeHex(v.lineColor, DEFAULT_COURT_STYLE.lineColor),
    borderColor: safeHex(v.borderColor, DEFAULT_COURT_STYLE.borderColor),
    brandingColor: safeHex(v.brandingColor, DEFAULT_COURT_STYLE.brandingColor),
  };
};

const normalizeCourtBranding = (value: unknown): CourtBranding => {
  const v = (value && typeof value === 'object' ? value : {}) as Partial<CourtBranding>;
  const clampNumber = (candidate: unknown, fallback: number, min: number, max: number) => {
    const n = typeof candidate === 'number' ? candidate : Number(candidate);
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
  };
  return {
    text: typeof v.text === 'string' ? v.text.slice(0, 40) : DEFAULT_COURT_BRANDING.text,
    logoDataUrl: typeof v.logoDataUrl === 'string' && v.logoDataUrl.startsWith('data:image/') ? v.logoDataUrl : null,
    logoAtCenter: v.logoAtCenter === true,
    useCustomBranding: v.useCustomBranding === true,
    showLogo: v.showLogo !== false,
    showText: v.showText !== false,
    logoScale: clampNumber(v.logoScale, 1, 0.45, 2.2),
    textScale: clampNumber(v.textScale, 1, 0.55, 1.8),
    offsetX: clampNumber(v.offsetX, 0, -0.3, 0.3),
    offsetY: clampNumber(v.offsetY, 0, -0.3, 0.3),
    fontFamily: typeof v.fontFamily === 'string' && v.fontFamily.trim() ? v.fontFamily.slice(0, 80) : DEFAULT_COURT_BRANDING.fontFamily,
    customFontName: typeof v.customFontName === 'string' ? v.customFontName.slice(0, 120) : '',
    customFontDataUrl: typeof v.customFontDataUrl === 'string' && /^data:(font\/|application\/(x-font-|font-|octet-stream)|application\/vnd\.ms-fontobject)/i.test(v.customFontDataUrl) ? v.customFontDataUrl : null,
  };
};

const isDefaultCourtStyle = (style: CourtStyle) =>
  (Object.keys(DEFAULT_COURT_STYLE) as CourtColorField[]).every(
    (key) => style[key].toUpperCase() === DEFAULT_COURT_STYLE[key].toUpperCase()
  );

// ⬇️  COLLE ICI TES 2 IMAGES DE TERRAIN
const MYBASKET_DEMI_URL = "data:image/jpeg;base64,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"; // demi-terrain  (ratio ~900x704)
const MYBASKET_FULL_URL = "data:image/jpeg;base64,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zzgggssssAwwwwziwxzjjnvvvquPvvvvvvPvvvvvvvjjjDDjjjiggggksssssssvO8stv/8A/wDOHGDDD3LjNOCOCCOKKDNzyyyyyyyyy2+OOPPcsPPLDDDDDDDDDDTzyFyz3/8A/wD88tUb8oMM4cr3M88888888+4844444888444444gQ/wD/ALzzy888889zzljzzzzzzzzz3Uj9iwx3qoQkssssssssol4QgggggggggggggIAggggggggggggka8sss9/888sssR8z+w2pgzfrjiggsssssstyjjjvvvvvvvvvrDDgggggggggggl0wggssogjhigghWrjgw006qQwwwww888889zyjDywwwwwww08tOMsssssss8tvuTjjjjjgggggggggI6jgw+7qqTzzzzzzzzz3/8AvPn/AO/vPPPPPPPcsPPPPPPf/wD/AL7n7777777777777705OMNOKOInPPP/AP8A/wD/APvzzzyid++++yyyyyywwyyyyyyiCCCQLCCCCCCCCCGOPPOvXCeDDDyqFPPPJRz7wzz7CCCCLCCCCyyyy2+IEOOOOOOO+++Du+++6zzw0ww4zzz1i6bDTKSru/8A/wDL7r/r/oMJLLLLIIIIIIIJ2Ywxqk88NPPPLIoIIIJsYMoMoIIMMN48NsMOq6O/PPMJOPOOdMdPzf8AoU//AM8888kmFlXI4jwwxzzyDDjknUQl0s0sgs88/wC98YMfqKv4MIMMoMM4MNYMMwMO4889/wDslVpVU/8AmKBwwww1gw2ogwg0zgwxsgwg/nsig02z6vgwww9ww4gwx8st8ss8sggggufXVVFA9lvvvvvrvvnfviww0gw6gwww/i/oAxx7y/gwwwwy1qgw0v8A+6sMoIIIIKFMxtGWMC4XOMPPPbPOEIKsMNaoesMMMP6dMoMNHeL4MMMM8MMsMMIIJMIKY8888+oAMygIT0FI888+948+08+MMMcMM4MMMP49u4NPbOv4McNOoMMYMMf71f77b777LqV66ygJeA9nLLIIIMIJQkKMMNoMMY4MIP44J8MNLers576o44444oYtc44wc4444461dSgZJp3LLLLLKNDLIDU8c44445b647eZ7cMMtYL/ACyyjTzyzyjhy+++6vPPPPPPfeSwQi+vP/8A/wD/AP8A9v8A/wDvxDCDCDDTCCC/3HODHWOrbxxxDzx1/wDPHf8A/wD/AGv/AP8A/wD/AP8A/wD/ANyy888888888+Y9/tPIEEoY498wABCtcMMOrOK0MMMMMMMMMM8888iw9/8A/wDvvvvvrHPrjjjghiggk6QggggggggggggggMtrgx8r6yUssgjjjjjnnjjjhSggwwwwwzzzzTTzzzzzzz3/AP8AE/8A/wD/AP8A/wD/AP8A/wD/AP8A6msyAw8sgoQggggksssssogjAggggwggwggwwQQwwwwwwwwww1gTzzzzzzzzzzzzyA6www98g7Tzzzzzzz3/AP8A/wDPfywggggggggghCAgghjjjjjjnjjMc888888888884Gopw1l/lscsssssstvvvuFvvvvvvvvssssokMMssssssgggggggiAgssssggwwwwIn4wysj8iYggggggggghYc88888888888889eYwwwwwwwwwww8w4SAwwx3+sssssW86gw20wuc888889/8AtU2888888888888sIIAAIIIL77777777777z3688ccMMMIA5aoMMOcN7764444tMEMMM88808888888889yw88888888893/AP7/AP77Wgggggggh0wgwwwww8coggggggggkssogkggggggggghmJDjjjjjjjusussssssgww8888884Awwwwwww28888888oggss8884M8wwwwwwww0IgwwwwwwwwwwAwww088888888885Awwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwww//aAAwDAQACAAMAAAAQBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBKAAAEMMMMMMMMMMMPMMMMMAAAAMLHMIAAAMMMMMPMMMMMMMMMMMMMMMOBBBBBBBBwzzzzzz3/wD/APsMcc9gsPe/+vLJb7ygIIAJJLLLKZHLLLLLb77/ADzzHO+5BBBBBPJJMNd9tNBBK2zzzDDDXDDTzzzzzDDGKCCOOKCCCGa4yyyyyiKnMMIBBBBhBIBBUDzrMOCOCCOKKR0wyyyyyyjDDHP/AP8A7qVnLLbzzz333HHPKIIR3HLb608/3lVRKgFA5OP3I4444445743H/wD/AP8A/wC++/8A/wD/AP8A+5TvrXbTSccfffeQBGQggAQQQwggFX68zVGsq9Prjzjjjiww001M888888888888808wwwwwwwwww886Mjvvv+8//wD777AoavFGpONw574oILLKMMMPdj//APDDLDDTTzznKDPPLPb/AP8APPOdkc9/84577Msc88weucET9gO00001/wDOSyyy2ObGOKCCCCCGOe/71/8A/wD/AP8A/wD7/vPeY77777KLKIJLIIEfI4FR/sq2IILLKIY77KIIZ7UIMJLLLLLLLKFHLLLLLKIIIMPH/wD/AP8A/wDzzzzzzzzUyKeBUynpe6yy++++8+uyy2/4IDPf/wAssstvuttssoggk9+96X/++84ww849/wD779xk+8FRqcMk000RDLb320LPOP8AbvPPP/8A/wD/ALzAADCCSyyyCCC7SCCCHe+/59+y+++6L3OBUnPC2MMMLMJMJMNTCSyj+P8A/wD/AP8A/wAPbOBDP7LL6457/wDOPPPPjJABABAHAAAaDPKBE/bCWAAADCSCSDyjbiKCXhCCOOKCX4wSjG979x+6y2t2/wD+DJE7owIwwwAAGkl9gRG7i1gQcMgQQTYQQvvc/vmcssoggt1YwQgestuvvvvPfwwYgfgQTAQQC8oQahgwwRDuy1gQQQcgQYQQQ/vrvvrTjv8A/fBUFQELwGKD/vPPOTPNjPN8EEEEGsEEEGqItwEXuapYEEEFQlWEEFIz6ioIHPf/ADzJZ/uQ9rCpROe+OOR++NPPfBBFJFCBBBBqbXiBU46KWBBBBeBBABBGLDfDzF+e+++iYB9WC5BsWyyyyS1yyUyyXBBEBBjBBBBqi76BBOLDWBANWgBBgBBH/wDz/wD/AEPPPDLF62JWCDaXYyy2OOPOKVCSeBBYBBEnCBBqDPiBUH6DXAAwEAAAAjEQOzDDBFOOOOOOHxkfGOAJyyyyyylRyyRwRJSAAAAYAgAvaifBQWiDXxxxzyhxxxRgDPPLSSyyyywwiDcAwsTOO++888+f+++uuRABABCyAAArfH+BQGKj/wDccYEI9rDDH/f7/Y/vP/8A+0089+99/wB99999999D/vLjRGOGYBH/ADwhiQvlwUA4YLQwccQRTTDnssssp2sojjjzzz+87Xf7zzjghiggkYwggggggggggggjiU0hgUJnizrzjvsssssoosstqOss89//AP8AzyyyyyyyyyyyyiCC9CCCCCCCCCCCCCCQnTVBF/LhwzzzzzjCCCSyiCOjCCCDCCHCCPDP/wD/AP8A/wD/AP8A/wD/AP8Aq3yyyyyzzzzzzzzh/F6BBTLhtdd999999tNNc7t+KDDDzzz/AP8A77rb777rLLLLb6740MMMc888884444mIL8ES4uuQ7457444oIIICgIIIIIIII4445644444888Pf/wD/AP8A+z3/ADCKSyCDT/8A6RhtwRSs+3H/AP8A/wD7zzzz3HPusvvvjjjjjjjjihHvvssMMss88wcQVYAQRSpiwwww0IonwQL8qLfssssMtvuRTLjDjjjjDDDDDCgwxyww89wggggggggggtEB3/8AffPPPKGNpoEEE8EGEVXnGER70000EAIUAIII45777y13777777LLLKEIIYIJJGrHHHHHGECFCEEEEEGANf8A/wDzzz//AO845/ODv/vPPPPPPetf/wD/AP8A/wD/APywyAwwsuvjz/zjjjjjiQQQQQQQQWscYQQQQEMMAAQUcY8cQQQQQQQQUYwQQQQQQQQQQgQQQUccccccccccZQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQf/EADgRAAECAgMNBwQDAQEAAAAAAAECAwAEETBSBRITFBUhMTIzcZGhsRAgIkFRYYEjQELB0eHwYoD/2gAIAQIBAT8A/wDIi3UI1yBGMs2xxjGWbY4xjLNscYxlm2OMYyzbHGMZZtjjGMs2xxjGWbY4xjLNscYxlm2OMYyzbHGMZZtjjGMs2xxjGWbY4xjLNscYS+0o0JUCYxlm2OMYyzbHGMZZtjjGMs2xxjGWbY4xjLNscYxlm2OMYyzbHGMZZtjjGMs2xxgTDRNAUOMGYaBoKhGMs2xxjGWbY4xjLNscYxlm2OMYyzbHGMZZtjjGMs2xxjGWbY4xjLNscYxlm2OMKfaSaFKAMYyzbHGMZZtjjGMs2xxjGWbY4xjLNscYxlm2OMYyzbHGMZZtjjGMs2xxjGWbY4xjLNscYxlm2OMYyzbHGMZZtjjGMs2xxhDqF6hBqbq66d32Ejtx89KuX2yN46xMbZe89aue25+Og+wuVrq3VN0AyVJwhI3Reyto8BF7K2jwEXsraVwEXsraPAReyto8BF7K2jwEXsraPAQGpdeZC6D7w7LuNaw/jvyRAeBPv0q5fbI3jrExtl7z1q50gvkj26d9qXcd1R/EFmXRmWuk+0XsraPAReyto8BF7K2jwEXsraPAReyto8BF7K2jwEXsraPARc8MhSsGSd9TdXXTuqWphxrMDm9PKLxl/U8KvTyO6FtqbVeqFB+wl9sjeOsTG2XvPX7BCFOKvUikxeMsa/iV6eQ3w7MuO5ic3p5VNytdW6purrp3VbcyFDBvZx6+Yh5gt+IZ0nQa+X2yN46xMbZe89a9mXLniOZI0mHJgJTg2cw9fM1dytdW6purrp3VjD5b8JFKTpEPsBIC0GlJ/wBQa6X2yN46xMbZe89a5hgLBWvMkf6gQ++XPCBQkaBWXK11bu9T2GLq66d1bLv4MlKs6TpETDODNINKToNbL7ZG8dYmNsveetbLs4U0nMkaTD7+EN6nMkaBW3K11bqm6uundXS60rGAc0HR7GFoKFFKtIrJfbI3jrExtl7z1rEIK1BKdJiYWlAwDegafc11ytdW7v09l1dZO6vc+uzhPyTmO7yNZL7ZG8dYmNsveetY39BnCfkrMN3ma+5Q8Sj7QKi6qjfJHlXyzobc8Wg5juh9otOFB8quX2yN46xMbZW89athouuBA84mXQ454dAzDdX3KUaVJpzVBi6TLjiklApzRir1g8IxV6weEYq9YPCMTevb69MKk3kmi9JgSjxNF6YMo8DRemEybxNF6YxV6wYxV6wYW0tvXFHde+owlzzGY/qrCSdAgpI0irZ+mwpzzOYfvutsrc1BTGKP2DGKP2DCpJ5JovaYTJvEgXpgybwNF6YRJPKNF7RGJPXt9exij9gxij9gxij9gxc1lxtSisUZqg1l1fw+f13ZTxhbXqOYqZaQW74lZhCJRhkU0fJgzjCc19AnGFZr6FyrDwpo+REzILa8Sc4qZvwBDXoOZ7tydC/j91tHeNZdJ1SL299/1GGQrM4n5Gb+oWzQm/QaR039suu8dSr3iYReOqT79+Qk7/6rmjyh+avFYNvOowmTvzfPmk8ofZbQyq9SNEMMtrZTfJBzQqSvTfMG9PKGJq/Vg3MyhE/J3n1G9Hn35dF+6lPqYmF37qle/a2xSm/WaE9d0YZCMzaRvOc/xFzXVOBV97fusH2d1fw+f12NuFtVIh5CRQtGqeXt2zudwL9QDy70uzhXAiJh3AtgI0nMIEinBUHW00+8SrxcTQrWGYxM7FW4xK7FO4RNPFtFCdY5hBkRgqBraafeJd3DN0L0jMYmGcC4Ud6SzOFXoCeXaw2k0rXqjn7Q66pxV8rsuToX8fusHfNZdX8Pn9drXibUj5Hx/XbNZ0Nn/np3rlIzqX8RRhJvPoSOfYoYObBGhQ5xM7FW4xK7FO4QPqTZJ0JHPsH05ugaFDnF1UZ0r+O9K5kOH/nr2veBtDY3n5/rtuVoX8fv7+634fP67ZbafB6HtmNk1uPXvXL2R3/oQhTwfcwYpjCTdgcYfXMFxF8kU05oeXNFtV8kUUQw5MhtISkUUQwqYwiylIppzxfzdgcYWXi+3hABF1NkN/8APel9k7uHXtm9p8DoO25Ohfx+6wfZ3V/D5/Xaz4UrX7UfJ/qntmcyGx7d65S8ykfMJ+nNkH8h2L+pNJSPxFP+5RM7FW4xLbFO6G/pzSkn8hT/ALn2K+pNgD8RF1V5ko+e9LZ0OD27X/ElDntR8j+qO25Ohfx+6wfZ3V/D5/XYhBWoJTph5QADSdA5n/aO2dzLCfQAd6UewLoUdHnE20VpC0aRnECcRgcJy94k2lJSXF6yomdircYltindE22ogOI1kwZxGBwvL3iVaKEla9ZWcxNvYZ0qGjy70lnWU+oI7WFJUC0vQdHsYWhSFFKtPZcrQv4/dYO+ay6ba13l6KdP6jFlDO4b3fp4aYU6lIvGvk+Z/gdrCL9xKfUxMrv3lK9+/ITYIDSzn8oflPHhWhn9PWGp1tXhX4T7xMkFhVHoYliAymn0hycQnwo8R9ol5Tx4V0Z/T0ifmwBgkafPvyy7x5KveH0Xjik+h7UvJWkId+D5j+RBlVHO2Qoe2nhFzG1oC74UaP3WDvU96nv3VUReUH1/Xdk/CVO2RzOYVMtdEp8LucesfQmB5GDc9ryJHzAue15kn5j6EuPIRM3RKvC1mHrUzniKXbQ5jMe7ctRIXSfT99+nuion5lxlSQg6YyjMevKMozHryjKMx68hGUXr2inPCrovE0pNEC6L9Oc8oVdF8k0GE3ReBzmmMozHryjKMx68oemXHqL86O6v6UulHmrP8eVUCRnECaeToUYM08rSowTTnNU39SXUjzTn+PPuszLjNN4dMZRf9eUZRf8AXlCrpPE+HNCbpPAik5oN0n6cx5Qi6TwNKs4jKT17R5xlF/15RlF/15RlF/15RITTjylBZ0QKi6uundXy7WFcCfLz3RMO4VwqGjy3VbABdSD6iHwA6oD1NXLu4JwKOjz3RMNYJwp8vLdX3K11bqgxdVRpSnyrz9Bij8l8h/dZL7ZG8dYmNsreetYPrsUfkjmP6r7lKNKk05oEUd+6uundXSzSTS45qjn7Q66p1ZWrzrJfbI3jrExtlbz1rGnVNLC0+UTLSRQ43qnl7V1ytdW7vU9t1ddO6tYZU6qgaPM+kTDwVQ23qj/U1svtkbx1iY2y9561su8E0tuap/1MPslpVB0eR9a25WurdAiiKO9dXXTurGWVOqoT8n0h55ITgmtXzPrXS+2RvHWJjbL3nrXMvJKcE7q+R9IeYU0qg/B9ay5WurdU3V107qtmXKxfrNCfX+IemAU4NsUJ676+X2yN46xMbZe89a9mYATg3BSnpuh6WKBfoNKfX+au5Wurd2Ud+6uundUttLcNCBTF4yxr+JXp5fMOvrdNKvsJfbI3jrExtl7z1+wafW0aUxeMv6nhV6eXxDjS2zQsUVNytdW6BUXQS0VJwiqPimMHLWzwjBy1s8IwctbPCMHLWzwjBy1s8IwctbPCMHLWzwgCVRnpKvbRDk0tQvU+Eeg78mhK3glQpGfpVy+2RvHWJjbL3nrVziEoeKUigZunfbmlpF6rxD0MHFV56SnnGDlrZ4Rg5a2eEYOWtnhGDlrZ4Rg5a2eEYOWtnhGDlrZ4Rc9LQUrBqp+KKm6uund9hI7cfPSrl9sjeOsTG2XvPWrntufjoPsLla6t1S9LNvEFY0Rk+Xs8zGT5ezzMZPl7PMxk+Xs8zGT5ezzMZPl7PMxk+Xs8zGT5ezzMZPl7PMxk+Xs8zGT5ezzMZPl7PMxk+Xs8zGT5ezzMZPl7PMw3JstqvkjPGT5ezzMZPl7PMxk+Xs8zGT5ezzMZPl7PMxk+Xs8zGT5ezzMZPl7PMxk+Xs8zGT5ezzMJkWEqCgM494VIsKUVEZz7xk+Xs8zGT5ezzMZPl7PMxk+Xs8zGT5ezzMZPl7PMxk+Xs8zGT5ezzMZPl7PMxk+Xs8zDkmy4q+UM8ZPl7PMxk+Xs8zGT5ezzMZPl7PMxk+Xs8zGT5ezzMZPl7PMxk+Xs8zGT5ezzMZPl7PMxk+Xs8zGT5ezzMZPl7PMxk+Xs8zGT5ezzMMyzbJJQNP8A6F//xAA2EQACAQMBBQYFBAICAwEAAAAAAQIDERIhBBNRUpEQMUFhcaEUIiMygSAzscEw8NHhJEKA8f/aAAgBAwEBPwD/AORN7q0ot2N5LlfQ3kuV9DeS5H0M5cj6GcuR9DOXI+hnLkfQzlyPoZy5H0M5cj6GcuR9DOXI+hnLkfQzlyPoZy5H0JVXFXcWZy5H0M5cj6GcuR9DOXI+hnLkfQ3kuR9DeS5H0N5LkfQ3kuV9DeS5X0HVaV3Fiqtq6izeS5X0N5LlfQ3kuV9DeS5X0N5LkfQzlyPoZy5H0M5cj6GcuR9DOXI+hGq5K6izOXI+hnLkfQzlyPoZy5H0M5cj6GcuR9DOXI+hnLkfQzlyPoZy5H0M5cj6GcuR9DOXI+hnLkfQzlyPobzVJxav/h2Z2lP1MzMzMzMzMzIyMjIyMjIyNrlek/x/JkZGRkZGRkZGRkVn9OXoyi/px9EXLoui6Lo0NDQ0NDZP2l+f5/XcuXLly5cuXNp+6Hr+p16adriqwcXJMp1FNXRRdRSngl3+JltHBdTLaOC6mW0cF1Mto4LqZbRwXUvtHBF9o4IdStHWUbryKdWNT7WWZZlvIt5FvIt5G1Juk7Lh/JbyLeRbyLLgWXAsuBZcCyLIsislu5ejKKW7j6IsiyLI0NP1bLpSV/P+e25cuXKlaFP7mKrVlrGNl5mVfgurMq/BdWZV+C6szr8F1ZnX4LqZ1+C6mVfgurKrqOUc0u/sU03b9FKNOV83YjFN99kbPjj8ps33T9TU1NTU1NTU1KlGM+9a8TKpR+75lx8SE1NXj+vU1NTU1NTU1NSt+3L0ZR/bj6I1NTU1NTU1LMsyxYsWLFicowWUtEXqVvs+WPHxKezwhqlrxMUYoxRZFkWRZFjavuh6k3ZEW3Zvw/8AxkZZa+HbCnTbs5D2ReDKNN042ZsyTlP1MUYoxRijFGKMUYoxRiieztPOk7P2ZSqKpo9GvAwMDAwMTExMTExMTEwMStH6cvRlGP04+iMTEsWLFv0XLly7Lsq18NErt+BCjKTzq6v2Rdl2ampqampqamptV8oepKpF3S1ZdSXzPvFK8bvvItp27KLgneRRr4xeT1KNTeRubM7Sn6ly5cuXLly6Loui6KtNT1WjXiUq2Xyz0ki6MkXRdF0XRdF0XRdF0XRdFZrdy9GUWt3H0RdFy5cuXLly5kZGRkVa7j8sdZMpU1DVu7fezIyL+Zdl2ZMyZky5cubS7yh6lZ2fcYtu/BkYvoRj4vsjskV3sls1NJs2ZRUXi7mzL5p+pYt/jrUs1daNdxRqqa1Vmu80NDQ0NDQsiyLIsiyLIrJbuXoyilu4+iLIxMTExMTExMTExMStPdrTVvuKNHBXlq33mKMUYoxMTEsWLFixY2lfND1KtVU7XXeOrRl3ir001GPj2xlUl3S9yU4W1ZRwx+TuNl+6fqXLmhoaGhoWRZFkWRYsV6bi97DvXf5og1OKknozExMTFmLLMsyzLMsyzKye7l6Mop7uPoizLMsyzLMsyzLMsyzNSclCLk+4owlJ72Xe+7yRZlmWZZlixYsWLFixY2n7oepXpKau33E3D/1RR2Zu0m+2Ki/udh7I7aM2enKEbSNlvlO3Euy7Lvh23Lly5f8ATD6VTDwfd/x/g1NTU1K193L0ZRvu4+iNTU1NTU1NTXt/JP6tTDwXf/wX8y/mX8y5cuX8/wDBtP3Q9TapyjazJ5z1cfYpucJpd3bB05SSx9yptCgljqUam8jexsyTlN+ZZFkWRiYmPmW8yz4lnxLMsyzLMsyvSc4ad61RSnvIKSNeBrwNeB+D8H4Pwfg04GhWtu5ejKNt3H0RdF0X8i/kfg/BfyL+RfyL+RVq7uDlYoQcIa971Zdl2XZky7Lsuy7Lsuy7Lsuy7NpXzQfmVJwj9xOvCHiOvKdReHbTq4X0uQqYxcbd5sn2P1KFSMZTydtTf0+Y39PmN/T5j4mne2RHaabV8h7RTSvkLaYNXyJbTBL7j4iHMj4iHMiFVT+13LsuzJmTKbdOrKHg9V/ZkzJmTMmZGRkZGRkZmZmZmRkZGRkZGRkyo3OrGHgtf+DJmTMmZMnWUPudj4mnzI+Jp8yI7VBq+Q9qppXyFtVNr7iW1QSvkfFQvbI+Jp8x8TT5j4mnzFarGcoJO+ptNOU7Yk9mnHVaka7ckrLt2epBuzVirVpxTS1ZsrvB6FP75epYsWKlWFP7iElJZIbSV2WG0rXLF1exR/cl+P7Lly5c2h4uNTg/ZlzIyMjIyMjIlUS7hybLMsxSaI1E+8v+qxZGzpScqnF+yLIsjFGKK6W8j6P+i6viWQmnexZEWpK6JyUI5Mp1YVHaJZFkWRVXzR9SvWdO1j4uPAlVjOonbtvBrusym4K+SubM04OysQhGU5XNzDgbmHA3MOA6FN96NzBeBuYcDcw4G5hwMIOVkh0YFGjBzkn5cfM3Tj9kuuv/AGQqJvGSs/8Ae40NCtBSpyRRkpU4yNDQ0NCyLIqS8EJF+AnqVak41ZWfiU9sktJ6iaksl3FOV9GWRZGhoaGhWmo03IoxUKcYl0aE6uuMFd/73m6nLWbf40KtGCnFW4+PoKhDgYQUrSRuIcDcw4G4hwNxDgKhTXcjcw4G5hwNzDgTpxjONuJtn/qVZU5WwVhyhKpHBW7ae6btZ6lR0YtxsbPjh8pS++Xr2SV1Y3S4vqYyjrF38mRkpK67cllj20P3Jfj+zUnBTVmUpyd4y71/tzXs2XSGPBtFy5cuXJSsrnmx7XLeZeBo9ULvK/7svU2elvJ69yLj0ZGV1cuXL9u1awUeLS7as2rQj3v/AG5TgoKyLlf9yPo/67cllj2zmoq7FCUtZO3kjdLi+pGOKt2Vfuj6m1SskmrkJbPwE6EZK3f205xim2tfAjGKjlPx7jZPsfqUvvl6/pl8slLjp2qKV3x7aP7kvx/Zdl2VG4zjP8df+y7LsoNqU15l2XZdl2XfAqPwNqljStx7NknlTtwF3lf92XqbLHGlfj2d6KT8DQ0NDQ0K9nKC8zQ0KXzTlP8AHT/vtrfuR9H/AF2uKbT4dsfmm5Pw0X6av3R9TaHT0zLwyd+4hbNW49ttnlqVatFq1r2NlacHZWKX3y9f01fs7Jfa7EPtV+2glvJfj+yyLIrpYflfyiyMSivqT9V/BiYlixZlTvKtGNRLJnwdPiynShRTdyO0UpSSTJ7LCUnJslOnRiotnxNHiU6kJp4lLvNTU1NTUrX3lP1f8FmWZs6eH5f8lmWZWX1I+j/rtnpF2IXxV+yj9n6av3R9Takna7IRo452FUozktNe2Nr6i3efkbPhj8hS++Xr+mfzSUfz2pp93bRdqkvx/ZkZFV5OMfO/QyMig/nm/MyLly5cq8Tw7NpljSfmUP3I+o+82yN6alw7NkjanfiUuJcuXL9lfSUH59lyi8ZSh536ly5X/cj6P+u1tLv7YfLJw/P6av3R9TbPAk1JqFPuGoKpFQ7c6EdCe4fcbNFKGjuUvvl69jkoq7N7DiOpfSGv8EIY+vao2lku2j+5L8f32Skoq7ZSTbdSXe/47dl1i5cW/wBU1dCZbU2qrnKy7kUP3I+o+8aUk4vuYtmnvMCySSXciKsv1bTpFS4NdtWLTVSK1X8EZKSyRYrfuR9H/Xa4Xlk+2cMvUVW2k9P4N9T4kZKSuuyr90fU2lxSSkinKhB3TFus1jd9tNQaeX4IKng8nqbJ9j9SnJKcrvxM48TOPEzhxM48TOPEzjxM48TOPEySldS0HUgvEpVIqcnkvD+zfX+zX/eIqUpPKp0LMsyrJwg5FCDjTijU1NTU1NScX3j+aLiypss4arVFFWqx9R94kN+CIR8S7Lsuy7LsuyvFypyRSm5QUi7LscJReVN/jwFtCX36f7xKtWDqRd+P9CqQfiZJyu5KxvIcTeQ4m8hxN5DibyHEzhxRvIcTeQ4lSSc42fibUo6ZMqYX+Qhu3JW07aNKE9Lj2SHgyjT3cbXKcU5yvxMI8DCPAwjwKuzxm+BClGMbEqcWrWMI8B04u2hhHgbuN72KMVvJacP7Lsuy7Ls2luSVPiz5j5j5j5j5j5j5j5iVJ+A00XMmJORGm13l3wLvgXfAu+Bd8C74F3wLvgbM3FOnwfsXfAv5F/Iv5FeMd5HTj/Ruo5XsYR4CpRV9DCPAjSjFWsTpRlGxS2eMHfvMI8DCPAwjwKkUpxsvE2pJ2u7EFRh3NE4094nF9u5SV8kR2maVjZpylFuRRpRnKbfE+Gh59WfDQ8+rPhoefVnwsb3u7erI7LFLVvqx7LC2jfVi2WFtW+pLZYtaN9T4WHn1Z8LDz6shRjC7RiYmJiQW8rOXhHT8+JiYoxMTEsiyLFixu4m7iW/wampP6dZS8JafnwNSzLM1KlFVGnLwPhY+fVnwsfPqyOyJLVvqx7KraX6sWyq2t+rJbKmtG+p8Kr31t6nw0fPqz4aPn1Z8NHz6sq0lCUbcTbPAnTUWkne44KFRJO/bS2fN6sVOEVaxBQS+Q2X7p+v+O5cuXK1TdwcijDdwS8fEv/iqtqnJrgyk26cW+C/xaFannBpd5RmqkFI0NDQ0NDT/AA7T90PUq0d5bUhTjSjrqRVPJWft2yhOHeQg5rRmzQlCLUjZknKb8yxYsWLFixYsWLFi3Z+7V8o/z/0aGhp+q5fsrfty9GUX9OPoi5fsuX/X+1Vv4S/n/v8Az7QlnB+ZtNSULYse1NqzRFpzVlbtqbRKei0RDBayKNTeRvY2Z/NP1Loui6Loui6Loui6Loui6NCvUt8kO9/7cpwjCKijQ0NDQ0NC6Loui6LorW3cvRlG27j6I0NDQ0NDQ0NDQ0NCpCM4uLKNRv5J96/2/Zoafr0NDQ0No+6HqV3TVsyUfldlqKFWU05Ltjs9OI6FN+BTpqmrI2X7p+vZYsWLFkWRZGKMUYoxRVnGnG77/Ao0Wvmn9z/2xijFGKMUYoxRijFGKMTExK0fpy9GUY/Tj6IxMTExMTExMTEsWLFak3aUPuX+2KVRVFdFi3+PaPuh6m0yirXVz4uHA+KvJJLslJ9yJyi2m9RSVrRKTk+96GzfdP1Lly5cuXLly5cuVK0aauynBuW8qd/8Fy5cuXLly5cuXLlys/py9GUX9OPoi5cyLmRkZGRkZGRkZIqwalvKff8AyU60aiujIyMi5cuXLly/ZtH3Q9StR3ltSrQ+ZYLQbg6iwVuyWjdyaslxMUnZashStZ3NmV5T9THzMfMx8zHzLeZbzLeZbzLFirWxeMdZcCnQaec3eX8ehYsWLMsyzLMsyzLMsyzLM1K193L0ZRvu4+iNTU1NTXs1Nf1aFWjd503aX8+pSrqTxlpLgaGhoXRofKfKXiXiXibTbKFuJtFWVO1j4zyFUi5q0exq5KF9F3Cdu7u/7syCaikzZksp34lkYoxRijFGKMUYonKFNXk7F6lb7PlXHxKdCFNWRijFGKMUYoxRijFGKMUYoxRijExK0fpy9GUY/Tj6IxMTExMTExMTExMTExMSxUoxqK0i9Sl92q4+JCUZq8WWLFiyLFkWLG0/dD1NpcUlkrmXzKTQ5xnUi4q36MNfLspSqKUsFfUz2jkXUz2jlXUz2jlXUz2jlXUz2jlXU3m0cq6me0cq6n/kS00j7kNnUXlLV8WampqamprwNplKNNtad38mvA14GvA14H4Pwfg/B+D8Fb9uWngyj+3HTwR+D8H4PwacDTgfg04GnA04GzScqab8/wCSxYt2aGhPZ4SeS0fFCdeOllL2M6/IupnX5F1N5X5F1N5W5F1N5W5F1N5W5F1N5W5F1K0qjlHONteJOnGf3EoRl3oVKEXdL9WzN5TtxLyLyMmZMyZkZGRkXRdFy5cubW/pP8fyXLly5cuXLly5Wf05ejKL+nH0RcuXLly5cuXLmyP6S/P8ly5cuXLl/wDDtH3Q9f8ACoTi24ytfyPrc/sfW5/Y+tz+xetz+xetz+xetz+xetz+xetz+xetz+xetzexetzexetzex9bm9j63N7H1ub2JwqTWLl7H1ub2Prc3sfW5vY+tzex9bm9i1bm9i1bm9i1bm9i1bm9i1bm9hxqtWcvYjGrFWUvYtW5vYtW5vYtW5vYtW5vYtW5vYtW5vYtW5vYtW5vYtW5vY+tzexCFSCspexatzexatzex9bm9j63N7H1ub2Prc3sfW5vY+tzex9bm9j63N7H1ub2Prc/sfW5/Y+tz+x9bn9hwnJpyle3/wBC/wD/xABFEAABAwIBBgkJBwQCAwEBAQABAAIDBBESBRMUITFRECAyMzRAQVJTFSIwVGFxcoGRIzVCYpKhsVBzgsEkY0NkoqDR4f/aAAgBAQABPwL/APMRkykgnp3vlbezloND3FoND3FoVD3FoVD3FoVD3FoVD3FoVD3FoVD3FoVD4a0Kh8NaFQ+GtCofDWhUPhrQqHw1oVD4a0Kh8NaFQ+GtCofDWhUPhrQqHw1oVD4a0Kh8NaFQ+GtCofDWhUPhrQqHw1oVD4a0Kh8NaFQ+GtCofDWhUPhrQqHw03J9E69o1oVD4a0Kh8NaFQ+GtCofDWhUPhrQqHw1oVD4a0Kh8NaFQ+GtCoe4tCoe4tCoe4tCoe4tCoe4tCoe4tCoe4tCoe4tBoe4tBoe4tBoe4tBofDQoKImwjRoKIGxjWg0PhrQaHw1oND4a0Gh8NaDQ+GtBofDWhUPhrQqHw1oVD4a0Kh8NaFQ+GtCofDWhUPhrQqHw1oVD4a0Kh8NaFQ+GtCofDWhUPhrQqHw1oVD4adk+iba8a0Kh8NaFQ+GtCofDWhUPhrQqHw1oVD4a0Kh8NaFQ+GtCofDWhUPhrQqHw1oVD4a0Kh8NaFQ+GtCofDWhUPhrQqHw1oVD4a0Kh8NaFQ+GtCofDWhUPcWhUPcWhUPhrQqHw1oVD4a0Kh8NaFQ+GtCofDWhUPhrQqHw1oVD4aynSQQU7HxNtd3Ucj9Cm+L+gw8l/VoudCl509Wm5LP6DljocPxdRyP0OX4v6DDyXdWi5wKXnD1abks/oOWOhw/F1HI/Q5fiWB3dKwO7pWB3dKwO7pWB24rA7cVgduKwO3FYHbisDtxWB24rA7cVgduKwO3FYHbisDtx9LdXV1dQ8lyurq6urq6urq6urq6urq6urq6vwxc4FLzh6tNyW9RwHulYD3SsB7pWA90rA7ulYHd0rAe6VgPdKwHulYD3SsDu6Vgd3SsDu6Vgd3SsDu6Vgd3SssdDi+L0bmRxWz0uFx/CBcrFS+O79CayOW+ZlxOH4SLKGIHz5BaIDWdijfDOyXDEWljb8r28GRtVJL8Szz1nnrPPWees89Z56zz1nnrPPWees89Z56zz1nnrPPWees41/KCMXaw3RuNo4t1fgurq6vwxOAa6/VoucCl5w9WlNw2x9MATsQh7XFY2M5IWees89Z56zz1nnrPOWecs85Z5yzzlnnLPOWecs85Z5yzzllnXSRfFwbVha7JWKwxxya1WQthkbg5DmBw4zeUPepo3VGVJIwdbpCNa0KP1pv6SntfRVWp3nMsQU589ZJ2vO4KKHRo5c48Y3tw4R2a+DI/Q5vi6kHObsQlDtTwnRdrNa1/0KLnQpedP9DbF2v1IytbqYEXF21XV1dXV1dX4Lq6ur8bLHQ4fi4KZ+aqIpOwOUtLirqmMOthBeBvVR9pk6lk7t2FNa53JBPbxW8tvvQe2PLbnPNmiU61m4/WYvqqp0clePOvH5oJHuWOBpLRNE2EX81h1lRvhnZLhjc0tbi5Xt4Mj9Dm+LqjXluxYmS6jqKfGWe7+gxc4FLzh/oLI3P9yxMi1DWU55dt6pljoUPxcEX2mSp29sbg5GVra2lqXHzZI7OP7JrnPhfSRsx3fiaQi0UNLI0uaaiTVYfhHFby2+9TwvmylKxo1ukNl5Pl78X615Pl78X615Pm7DGfc5UQIbUav/H/ALHBkfoc3xK6urq6urq/p2S21HWE6MEYmf0CLnApecP9AbEAMT0+W+puodWyx0OH4uCnlczOMazFnG4bKKgvmm1cuAbGx9qhrM3WtpmRNjixYDvKzMNPL9vd2Jx+SaZNJbE+OLD8OqywxVF803BJ3N/COUFJVNjlcx1VLiabHzUGwvie+J7jgttHA1xY7E02KdUSuaWl5seDI/Qpvi6u15YdSIbMLjU5EEGx69FzoUvOnrw1mwVmwi51uTnlx19Sur8F1dZY6HD8SpsmGops8ZQ0KBrqKGpdb7Vjmj5Kpp5X5QdIwXPKaSdXYn0rgc/PLG1znfhWUGRPu5ziBe7SBvH/APihbLFTSFhbM3Y0bfetJMTrthYxw9iq2htU+2zbwN5bfepIs/lWSK9sUh1qCOGJroxIXmQtGy3amvikqZYcyBhxWN9yALjYC5RikaLljgPdwZH6HN8XWASDcIETDXyk4FpsR12LnQpedPXWtLjYLVCLDW5G5NyrKysrKysrKysrKysrKysrKysrKysrKyyx0OH4lnHhhYHHDuXPX/76b9wraS2jcS7CW2Nt6lYyaEF0RuAbPcLWsqoiKjhvaVpGA2O7YpWMOCGNxjkaL4TvKhkkkkzcwDmjlYxsU0mdme/eeBvLb706UQZYfI7Y2Ups9I14deXUb7FDUMbWvldfA7Fs9qjqaWJ2NplvY21Kkke5lQHPcfs+0+0cGR+hzfF1oEStsdqLS02PXIucCl5w9cDS42CJETbDb1rLHQ4fiVDo+k/8nkWURZIYXUwuyKUt+RV3ChmjjJOal2DcsRmoppnF5kYRyj2KJ2cybNfWY5A9ZyN73SStcXE31FT1T5tVg1u4dvC3lt96loZpsoSXaWsc8+ctEp/WHfoWi0/rDv0JtDDIcLJzi7PNVNTywx1BkYWjN9vvHBkfoc3xdavZAiZv5kbg2PFurq6urq6urq6urq6urq6urq6vxIucCl5w9bGs2CJELfzK9+tZY6HD8XAyR8d8Dy2+5RTSQvxxusUMqVFrHAfe1S10kkRjwRsDtuEbeNc7+GBgfMA69rE6kx8M7JcAkBY2+s8GR+hzfF1sGxuEQJWXHK63FzgUvOHrYGaZiPKRJJuet5Y6HD8S7VNVthr3RmGPNNdbk67LOUffl/Ss5R9+X9KZPRseHXkdbsLVBUaQJWuijFmX1DiDW4e9T1EUU8kYpx5riOUoKiKWojjNOBidblJ2pxULxHKHEXGsJuYiZII2Pu8W1ngyP0Ob4uuMdgddStv5461FzgUvOHrUTbee5PdjdfrmWOhw/EhtVRQyz5SfqtG5/KWiU5NhNIT8CloqaBl31JDu5h1radSpoHwMlfL5mJlgDtPEby2+9YWPyy5snJMpvdMjzbw9tNDcG485GnkJv5v6gmUxxfaEBlrmzgmGCZkmbzgLG318GR+hzfF12F/4TsKkZgd7Osxc6FLzp4Lq6urq6urq6vw3V+C6v6CNuNylf+EbB13LHQ4fi4IGtkks9+EKonmg8xkWZG/tPzVNHHNNaaXAN6cNF5qLCPE2k/NElxuTc8RvLb71VNL8oTNaLkyHUFolR4L/AKLRKjwX/RaLUAXzL/oqLk1H9v8A2ODI/Q5vi69zsX5gtfWIudCl509Z5qP8x69ljocPxcD5KWOtMDoiGh1i7EmvY0YdJiczuu2Kano3MxRVDGv7vYoqmWDU13m907Ex8VS15DM3I0YtWw8RvLb706UQZXfKRcNlKingmmZGDOMRttRc4EjEfqo5nxvxXv7Cs60Mc1kLG4hYkcGR+hTfErq6ur9aY7A66mbrxDYesRc4FLzhV1dXV1dX6lC3XiOwJ5xOv6C3VssdDh+JDaqqnkmypIxrT5z7XstA/wDYh+q0D/2Ifqhk5zjZs0RO66omObn7tI+zPZxBqIUkUEsrpDDPdxuo46eCRsuam8031lHWSVm39x30RY4bWn6cGSADQzA7L/6TQGNDWjUPRauqR+fGWFax1eLnApecPV9ZUnmRhg68W4gQRcFZXFqKEe3/AFwaRN4rvrw08ZxiR12xja7YmVTalkrftBZl9b78RvLb71VVM4rJmtlfyzquqZ00tPOJC48m1/ejTPGLWy42jEq6aobVvDXyBurZ7lSzSyMqA+Rzhm+0+0cGR+hzfF166Y7C66mGvFvV1dXV1dXV1dX9NFzgUvOHq8I14tyc7E6/X8sdDh+LgzdOKrR86/Hiw8laNJ+IBje84p1RBDzYzr97uSrVVc69nP8A4Cods/8AaPEby2+9R/fp/ulNNS6RgdnC3EOxQC+U5wP+xQuqC+z8eHC7aPYqLk1H9v8A2ODI/Q5vi41lZWVlZWVlZWVlZWVlZWVlZW9C3z4cPaP6e7zIcPaeGysrKysrKysrKysrKysrKysrKysrKysrKysrKysssdDh+JDaq+5yjNbbjTmSgec19vaFRupBfPA4+wnkq1U97TG4EfhLNgTtIMb/ALRpbbXYjiN5bfeqq4yhNhvfOHYsdT3pf3QEodiAeDvRfU21ult81Rcmo/t/7HBkbXRy/Es0fZ9Vmj7Pqs0fZ9Vmj7Pqs0fZ9Vmj7Pqs0fZ9UIjfXb6p0fnarW96dHstb261mzvH1WbO8fVCM31kW96dH5xta3vWbO8fVZs7x9UI/NN7X7Nazbt4+qzbt4+qzbt4+qzbvZ9Vmnez6+iidZ/vUgwvPVSQNpCz0Q/8jfqs9F4jfqgQdh6rGLvClN3+70Wad7FmnexZp3sWad7FmnexOi1C1r9qzTvYs072JsXna7WRiN9VrLNO9izTvYmxbb2TYvO12sjEb6rLNO9izTvYs072LNO9izTvYs072LNO9iyzqpIvi4M/FpOkZj7S+LlIVMoPLJ9h1p0VPP8A9L//AJToqikNxcDvNOoqh2z/ANo8QcoIR2qs6KYZ29+c7VpE3iuWkTeK5QTTOmDcWK99RKzbGQy5pkfJ12kvqvwZO+66r5/wsTu8fqsTu8Vid3isTu8Vid3isTu8Vid3isTu8fqsTu8fqsTu8fqsTu8Vid3isTu8fqsTu8fqsTu8Vid3isTu8fqsTu8Vid3isTu8Vid3iskEmvGs8k+jl85jXdSc4MF3GwUuUmt1RjF7U+tnf+K3uRcTtJPCHEbCQmVs7PxX96iyk12qQYfamuDxdpuOpReaxz1f0F1dZYc4V2px5IWN/fd9Vjf33fVY39931WN/fd9Vjf33fVY39931WN/fd9Vjf33fVY39931WN/fd9Vjf33fVY39931WN/fd9Vjf33fVY39931WN/fd9Vjf33fVY39931WN/fd9Vjf33fVY39931WUfuul+X8cGiz+GeGleRKGa3NdtYO1NpW08crmtlN22124jeW33qaV0OU5ZG7WyFYWzszkH+TO1qMTYxed4Z+X8SfWhoLadmG+rEdqouTUf2/9jgyf91VXz/j0ELQ+djDsLrLyNS/n+qylSR0kjGx31jt4aSnFTI5uK1ml3Ekpwyjinxc4SLcMEeenZHe2I2VRHmah8V74TZZH6ePhPo2edCW9Rqa1kHmt856lmfM67zwMhkk5LCU3J8p2kBeTf8As/ZeTf8As/ZOyfKNhBT4ZI+U0jgimfC67CqasZN5rvNf1F/mwhvo8s9O/wAQqaIT1LIibYiqiPM1D4wb4TbhipRJQzVGLWw7OJW0opZWtDr3bfhyZSRVb5BJfzR2LyPS/n+qnYI6iRg2Ndb0GUPuql+X8IbVVyviypI9p1tfcLyhL3Iv0LyhL3Iv0IZRmGxsYPsaqEm8/wDaPEHKCNPCaozujnddxcWlqkhMX/IpXOw9o7WqnpnVRccYAbrcSoWUrH4RE6W/af8AQQhZTxS4WTec23nDgyW7Bk6oda9js+S8pM9ThXlJnqcK8pM9ThXlJnqcK8pM9ThXlJnqcK8pM9ThQym0G4pIrry5J4TU/K2c5dNG73rykz1OFeUmepwpuVcBu2liHuXlJnqcK8pM9ThXlJnqcKOVbtDTSxYRsC8pM9ThXlFtr6HFb3IZTDTcUkQK8pwuGJ9I0vKoKxk1XgbTsZqOsLOt7WBXiO8Ix9rTi411dQHz7J+p5Curq6urq6ur8esrcH2cZ87tPBFC+Z1mhMpIYBilN/epMoMbqjbdOrpndtvcqOWR9SA55OpQMa6LWEYGHssn0p7NanoGO2DA5SwvhdZw4KOtx/ZyHzuw+nZreApz59t3H+SEXa6wV4m+1Z1vYwKvrWQVOB1Ox+raV5VgaMTKUB6OVWuNzSRkryk219CjtvXlRnqkS8rgNLRSx4T2Lyoz1SJeVGeqRLyoz1SJOyuH8qljPvXlRnqkS8qM9UiTcr4ORTMb7l5cf4LfqjlVpNzSR3XlRnqkS8qM9UiXlRnqkS8qM9UiXlRnqkS8qM9UiXlRnqcSyo7Hk+nda1ze3yQ2qRjZMuFjhdpl1rHHfo0X0WZj8tZrAM3i5PyUGallDDTxWO5UO2f+0eI3lt96mqpYcpSPDicMh1E6kzKObdibTx/us8Wz52P7M+xDKJBxCGMP3hUkj3sqA57j9n2n2jgyf91VXz/jqVLSxujM88mGIdnaVU1oljzMUYZCOzt4ckdPHwnhGrYVia/U/bvTmFvGZqeCpx9p6atqcyzC3ln9uCmpjO7c3tKle2kg8xiklfK67zw0HSh7lT81wuYHixCqIG8h2sKppjA7e3sPBRVOeZhdyx+/poR56freTxNXAxmP3LG2PUz6ouvt4cs9O/xHDS1wijzE0YfCqukjbFpFPIHRHs7R1LKH3VS/L+ENqq5HQ5VkkG1r7hac31aP91pMulaXhF8XyQyhh1sgja7eqH/zn/r4jeUPenUsT650r5ozEXk2uv8Ajer/AP0v+N6v/wDSYyle7C6LBf8AFi2KKEU8cxMzHYmWAHv4Mn/dVV8/44tPJTMac/E55vqsVn8n+rP/AFLP5P8AVn/qQ8nT+bZ8J7yqaGSnGMefH32+lyR08fCeKx4thdyU9mA8abW1p9LI/Nxl7tgUkhlkL3bSoIjNIGj5qmpxYACzAqiAWOq7CqiAwSW7OzhoOlD3Kn5rhkfm237VW1eb1A/aH9lBK2rhLH8rtU8RhkLT8lHIYpA9u0KN4kjDxsPpYdTXHjMZjPsT3/hbyeLlnp3+I4l9VvQ02T5agYz5kfeKPk2DzbOmO9Z/Jvqzvqs/k31Z31VTLSvYBTwlh7b8XKH3VS/L+OB1OZbNnhxPGq4fYrN0nhSfrWfbm8zmW5nu/wC7q1L6uf1oyAR5uNgYzt9vEHKCqat0NVLGIorNdYeaoptIp5sUbAW2thCJbTwCVzQ57uQ0/wArT3+FD+lMkbUxPdgDJGa/N2EcGT/uqq+f8ehpa2SmNuVGdrCqqmjdFpVNzZ5Te7xqOn0moDPw7XH2KpMRqH5kWj7OLkjp4+E8Zn2jcB29nGdrpx6XKUvJiHvPBQ0+GMd56a0NbYIjELFVtPjY5n4hrHDQdKHuVPzXDV1AaHPOwbE9xe4udtKjkMUge3sVQwVNLnG7RrHBk2XlRH3j0rdVOeM/7NmAbe3jZZ6d/iOLSGIVTM827O1V1NotSWfhOtvGpKWNkWl1XNjkt7yq66SqNuTH2NHocofdVL8v4Q2qskdFlSR7eU19wtNY7nadvvZqQfSv2SOYfzhRUwe8faMLO0tcmaPK1+bMmJrcWviDWbJ4FRlnNvHmh2D6KMscHMEbI2HW9w3BTSOq6nzW7fNY1Ckp8Rh84vDT54Oq9lRcmo/t/wCxwZP+6qr5/wAeioqnR5vO1xO1PCrafRqgtHIOtp9nFhqWw0UrG3zsmq/s42SOnj4SrKysrKyGo3UrfOxDtVlZWVkOjFWVlZW9DUyZyoe72qmjztQ1vZ2qmbtdw1LfNDtyrI83UHcdfBQdKHuVPzXBM7DEVlGS7xHu1nhydJyoj7wqmPNVDm9nYqZ+bqGO9vpT0YcWEa8R7ETc342Wenf4jjT1TJ6CJjr55nb7OLQU2k1IB5DdblX1WkzWbzTNTR6LKH3VS/L+OB2iPqzO7OG7rltlWtjzUMjIwwuxXspaGBrsAnLXauU1eTp7F0eGQDulUO2f+0eI3lj3qWU0+VZJLXLZCbKWrDoTHHHgDj52u91SszEOkHlu1R/7KnnjpZ3sZF5wFsRdvCo8OjVFucsPpfgyf91VXz/j0b/+Rkdr/wAcDrfL0eSOnj4Tx9sHuPFZzLvSSuwQvduHBk1vnPf8lELRN4XjEwhZSb5rHfLgoOlD3Kn5rgqjraFM/HM93t4aV2CpYfbZZSb5zHfLgiOOFjt44behk5lvF5NP7+Plnp3+I9HH/wAbIzn/AI5jb5ejyh91Uvy/hdqlqIYa50ToG5trrE9tlVzRSMijixEMvrPtT8pPJuIowd9rrPVlRsMhH5VQ7Z/7R4rzDPrmY7H3mnas1SdyU/5KR+cde1hsAHYnsgqp8WCXG7sBWYbBFKWRya22JJGrXwZP+6qr5/x6Og86mrI/+u/Ep4xLUxxnY51lVRtiqpI28lptxskdPHwlXV+Kzm38WLm3+krdVHJ7uDJw+wd8SzsduUFnWd4LOs7wWdj7wVbGZISGi5utFn8MqjgkZUAuYQLKB7Wx2JWdZ3gql2JxLdepaLP4ZWiz+GVos/hlCmnDgc2VlHmGn83BRa6SP3ce3Fl5pnFk5tg4+Wenf4jjUkbZquON/JcVVRiGqkjGxp4mUvMpaOP8l/R5Q+6qX5fwhtVTSyzZUe0McA5/KtqWj0rNrpJD7NSEkbObgYPadabVyteHF1wPw9iEkbGuzcAaXC178QayAhHTGq0fOSY8WHYsxh5ySNnvKMlIz8b5D+UWWnYb5mFrdVrnWVRcmo/t/wCxwZP+6qr5/wAejydqjq3bouJRuDayEnZiVaQa2Yg3GLjZI6ePhPHj5uT3cWLmn+krehycGTujn4l5RdfmwvKTvDC8pO8MLyk7wwoW5wgHVqWijvFSQBjL3VRWGGXAGgryk7wwqaXPxhxFta0Ud4rRR3itFHeK0Yd4rKPMD4uCi6HH6SXmmcWTm4+Plnp3+I41BYV8JJsLquIdXTEbMXEypripH74/R5Q+6qX5fxwVFVHBO+K0xwm3OJjoZ4pSxjmlgB1u9qDWNiM0t8GwAfiK0qm8B/60M1NE58NwW8pruI3lt96qWuflGVrAS4yG1l5PlHOuZH8RT6ONtPI9s2JzLdmpU8dO2mifLHix4rncmNghZLgkc4vbbWPbwZP+6qr5/wAejZ9hkaR3bM6w93o8kdPHwnjjVAfaeLHzL/SVDcVPIPZwZNdqe35qduCd49vDG3HI1u8qlHnE8FRzSr+lfLgyc77JzdxTTdoPDIbRuKyk7VG358FO3DTxj2ekk5lnFOunHs4+Wenf4j0b/t8iRu/FC6x9HlD7qpfl/HBVME+VhDs1hjnb1DHCM5FDju/Vd2wBVc2elDY+bZ5rAm0EOIQvc/PW122Aqh2z/wBo8RvLb71U4/KM2C+LOG1lptSzVJ53se1PrccD48y1pf2hU89No8bJibsxarbVFLHOyX7ENLW3Bv7eDJ/3VVfP+PRU8Dqidsbe1ZRma6VsMfNwjCOK2mc6ldUAjC02I42SOnj4TxrKTUGs3cVvRz6WVmblczcVRPwVI3HUsox2kEm/hoI8U+Lsaqdto77+Co5pV/SvlwUD8NRh7yp3Xjtu4al3mhu9Vr8dSdw1KJmcla3efSu6OOLFrDmb+Plnp3+I4zqVzaNtQSLONgOLkyZrZXQSc3KLKpgdTTujd2bPb6LKH3VS/L+ENqqZczld8tr4ZLqSrjzT2Qsc0v2lx7FRMwA1Tvw6mDe5F8FJUXfI50gF7Yd4VC37Gokvrw2t8+INRuhPGKjPiAZy974lpMmxxDx+YXR0d/Lgw+1hWhRS6oZTitfC4KjY5rKjE0j7PtHtHBk/7qqvn/HoY43zPDGNu4qRzMnQGGM3qH8t3d42T52xzGKTmpRhcqiE09Q6I9nFyR08fCeNGLeedgRJJvwa1r4DqpvS5SitKJO9waqyj/N/tEWNjt4KKnwMaz8R1lbBwVHNKv6V8uAEtII2hUk4IbJ2Hbw1lRha6T6cGTYrymTsb6Ua6fig2N1KL+eNh42Wenf4ji0sBqahsW/aspTtkmEUfNRahxo3MynTiGQ2qWcl29SxPhkLJG2PocofdVL8v44JmRVTs4ZM3IeVcaitCi7apv6VK9pwsj1RsFmqphiqJzJpAFwNWH2KGKOBspz4diZawHFfmIDhmc8ydrW9iz1J/wB37KTR4AC95kxa2hm5Cqpmm7WSg/EjLn4HPjleQOUxx2cGT/uqq+f8cWno5KlpczDq1ayvJVRvj/UvJVRvj/UhkzB51RMxjPen1sdOwxUTbb5DtK2m54+3bxckdPHwnisYXH2KR1/NbyRxdal1RtHo9a1qohz8JZ9EQQbHaqSfMya+QdqrabF9sz5qhptedePhCgjwNudp4ajmlX9K+XDRVGafgdyXKnl/AfkqiX8I2dqq589Jq5A2IAk2G1U8WYhDPr6WLXG4caN/4Xckp7Sw+zi5Z6d/iOKCQbg2PHBINxqKjr4qhgirW33SBOyVj86nmY9ntK8kVHej/UvJFR3o/wBSqaKSla0vLde48XKH3VS/L+ENqmrXQ5Rc0tbmmv2YexZ6j3zfQLPUe+b6BR1NJG8P+1NuwgKnqZJxM1+G2bvyeI3lj3qWLSMrSR3tikOtNooJHYGTOxHZdqpoBMX434WsbdCihfcMmdisSLtVFyan+3/scGT/ALqqvn/HFurneVc7z6Oljpp4jE85ua/mv7FPSy0zrSN+fZw5I6ePhPEbHfWdQTnasLdnGaLuCn5XpsoUv/mZ/lwUlXh+zk5PYVAWB/nfLiVHNKv6V8uHaqUSNh+1+SrKvH9nHs7TwZPpf/M//HhsrKysrKysrKysrKDlJws4qysrKysmP1YXawnRW1jWFZWVllnp3+I4aeklqXWjbq73YquOlp4cyw45r63eiuRsKxO7x+qxO7x+quTtPFyh91Uvy/hDaqihlnyk/VaNz+UtCifcRTEv7A4WuoIGPnzU7zEfaF5Phzuazrw/2tVNTSwiZ0jMIzfEby2+9ZxsOWXyP5IlN1FNSxSh+ecbfkVJLGzPCRxaHtte3tUc1LE7FnidR1YfYqLk1H9v/Y4MmguyZUtAuTf+FoFV4D1oFV4D1oFV4D1oFV4D1oFV4D1oFV4D1oFV4D1oFV4D1oNV4D1oFV4D1oFV4D1oFV4D1oFV4D1oFV4D1oFV4D1oFV4D1oFV4D1oFV4D0YsoOgzLo3li0Cq8B6bkurczFm/kVk2jngrQ6SMgWOtZp+5Zq3KcAsUbNnnFOeXbTx4dcikN5D6bUVWUmaONnI/jgp6x0PmnzmKnqwR5jrjcm1DDt1IEHYVUc0q/pXyQY52xpKjoJX8rzQgyCjFydf7qorHTeaPNZwUdJnjjfyP5WoemjNnhTC0nHa8t2FXjft1FZq/JcCs0/csp0c89ZijjuMI1o5KqmsxYPkF5Pq/Acmx5RbT5hsbgz2LyfV+C5eT6vwHLyfV+A5eT6vwHLyfV+A5eT6vwHLyfV+A5eT6vwHLyfV+A5eT6vwXLyfV+A5eT6vwHLyfV+A5eT6vwHLyfV+A5eT6vwHLyfV+A5eT6vwHLKTS3JtM06iLfxwSS00VaYXRHAHWLsSdVwxcwzGe8/wD/AIsFTXSl9i9x2uUNQGuzNaw+ZsPaPYopo6gSjMhpay978RvLb71NRzTZRkaGEB0h84jUtCZ6zH9CtCZ6zH9Cm5PxmzJ2OdusqWGSNlQXxuaM32j2jgyaS3JlSRqIv/C0yp8d/wBVplT4z/qtMqfGf9VplT4z/qtMqfGf9VplT4z/AKrTKnxn/VQVk+kR4pnWxC+taRD4rPqsrVThLHmZtVteErTKnxn/AFWmVPjP+qoa5zZXZ+Z2HAbX3rTKnxn/AFWmVPjP+q0yp8Z/1Utc7QIA2Z2ducS0yp8Z/wBVplT4z/qqetmFTGZJnYL69aqa2U1Uhjmdgvq1rJdRNJWhr5HOGE7Vd2/gsrKysrKysrKLzWOdwWVlZW9Ha41qpyeR58X6VsQJabg2Kjr5W8qzkzKMfaHNWnxEc4jU0pNzYn3I18TeQ0lSV8ruTZqJLjcm5W1U1AT5836Vaw1dQm85jXeiD3bysq1M0VZhZI5owjYqWul0qPOzuwX13VTXTaTJmp3YL6rLTqrx3/VadVeO/wCqir3eT58c5z1/NWnVXjv+q06q8d/1WnVXjv8Aqq+vcZWaPOcOHXbetOqvHf8AVadVeO/6rJNU975M9N2asRWei8Rn1VRW1AqZQ2Z2HFqsVp1V47/qtOqvHf8AVadVeO/6rTqrx3/VadVeO/6rTqrx3/VadVeO/wCqykS7JlMTrJt/CG1VcTpcqSMaNbn2CENPBt+2f/8AKfM+TUTZvdGxYRWARP523mP/ANFUTHtz5LSPsztHEbyh70aqMVpge0tYHFuLGU+J8e0at42cAJBuEXvIsXE/Pgyf91VXz/jq2SOnj4T6N/mQhvBdXV1dXV1dXV1dXV1dXV1dTUsc+0WO8KXJ8rOT5wRaW7QRxQ0u2AlRZPlfyvNChpYoNgud5V1dXV1dXV1dXV1dXV1dX4WefCW+jyz07/EdWyh91Uvy/jgNSxtZmDPKHYsOLUtHfvZ+sLRn72frCigIlBdI1o3hwQnZUMkDZZtTb+ds4jeW33qohklyjKxjTcyGyD6miOEggd1w1FNlp5/+l/8A8plMcX2hAZtJBCbmJWSGPOXY2/ncGSAHUUwdrGLX9FolF4P7rRKLwf3WiUXg/utEovB/daJReD+60Si8H91olF4P7oUdETbM/unUdG11sz+6dRUbbfY7fatEovB/daJReD+6FHRE2zP7p1HRNdbM/utEovB/daJReD+6FFRlpOZ2e1aJReB+60Si8D91olF4H7rRKLwP3UUVNA/HHFZ3ooxieFM67/d1RzGu5QBTqKnd+C3uXk6De5eToN7k2ip2/gv701jW8kAdUhNn+9SNs88NlZW4ssdPO/HJDictFo/V1otH6utFo/V1otH6unUVGADmBrWi0fq60Wj9XTaOjc62YRpKMG2YWi0fq60Wj9XTaKjdf7Aak2jo3OtmEaSjBtmFotH6utFo/V1otH6utFo/V1otH6utFo/V1otH6usrgCihDRYYtSG1VrXPynK1ou4v1BaBVeEUyGSSTNtaS7ctAqfCKods/wDaPEG1f8kyZvSW49lsWtAuhb/yJGhncdr/AGVS6F8v/HjLW7itHntfNPt7lRcmo/t/7HBkfoc3xf0CLzIy/wDp8vnRh/p7q6urq6urq6urq6ur8XLHQ4fiQ2pxDcvXJsM6ooHidr7tIDxezr9qgBFbUGx5L1BE6KdrpHNaAO13sVDtn/tHiN5bfeqpzm5QmLTY5w7Eyjkf58zs23e7aU10UHMM19921MqJGyYiS72ErOMax4ZC1uIWJ4Mj9Dm+Lr4FzZTGwDB1eMXeAVILPIHV4jcFhR1G3X8sdDh+JDaqyjmkrJXsALS7V5wVPBLTQzufZtwLa/ajUTOBBkOtVlJLNVF7AC0gfi9ipqaWATOkAAzdtvEbyh71o7BWGbNuzmIuw4xtTnFxu43PAxjpH4W6yjTyBpdqsNtjwZH6FN8XX4Ra7ynHE6/V4ucCl5w9XacLrqYXs8dfyx0OL4uJA1rpPPvYNJ1e5aVTeC/9ajfBOJMMb2lrcXK4jeW33qokdFlKV7DZwkNl5Qn3t/SF5Qn3t/SF5QqLHW39KouTUf2/9jgyQMVDMDv/ANJrQxoaNg66Bc2UpwtDB1iLnApecPWIjiaWFEWNuukBzSDsKyuLUUI/N/rgzVPpWj552PFh5K0abw3KKKaN9zC4ixFkyiic6zqZ7RvxKh2z/wBo8TYVJHBUuL75qV2s90p0M9K4Pw6u9tCjyhHILSMZE7vBmpYnN1vYySE9rGhN0eJkmbzl3ttr4Mj9Dm+Lr0YwNxlHWb9Yi5wKXnD1gGxupBjbjHXssdDi+JDaq6/lGa23GsFR3Zf3WCo7sv7rBUd2RUO2f+0eKyF7xcCze8di0qKl1McZnbvwJsUlVISyPbu2BU8YpX3D3SSdxmxSMku55jLR7uDI/Q5vi67G3G72KV9zYbB1mLnApecPWYn2NjsKkbhd7Ou5Y6HD8XBnodJ0jMfaXxcpaRN4jvqoZJJH2MzwLE3TK2FjsRqJneyyods/9o8RvKHvVfK91VKwu81riANyY4NcCWh3sKOUy5oZo8YaOwIZQwG7II2u3qkke9lQHPcfs+0+0cGR+hzfF1wC5snfZswjb1qLnApecPWmnOMwnaiLG3XMsdDi+Lg/42n6Lm38vDfEu1QuayS774S0jV7QtHpPEl+ijbTwtkwOkLnNw6xxBqcPenQ0z6x0z5gWFxdhwq8HqzPqVeD1Zn1KZoznWfA1oPaL6lFFHAyW0weXNsBb28GR+hzfF1G6urq6urq6urq/ALRMxHai65urq6urq/VYucCl5w9aBsbojOsuNvXMsdDi+Lgwt0vSdFmx4sS7eAAuNgLlGGRouY3Ae7jYXWvhP04uR+hTfF1uNmAY3J78br9bi50KXnT1tj8JuntxDG3reWOhw/EhtVVUyw5Ukc1x81+y+pad/wCvEtO/9eJNyiWHE2CIHeqOR7s+HPcfsztPEZG+TkNJTonsdYt17VWVk0FRaJ1oy0FosquqkZMMMUb43NDrFqFLCa4HD9m+LONb/peThVPY+G0bHsxe4qRhikcw7WmyyP0Ob4utRsAGNyfJjPs65FzgUvOnrkb8B9ikjBGNvWssdDi+JDapaJ8uVS5zPsXSazfsUbaZ8zWaONbrcoqnijNZI1zbtaHG3uUMdNLKGaPa/wCZUO2f+0eGCLPS4fwjWfchVAkxOGGA6rDs9qbTvZBK9n2mLzWlv7rNMkp6Z0pLX83b5o0kYbYxBt763u1jcs6Doc9gML82be1T44qPzHFroZSzVuK2lZH6HN8XWWMsMT09+P3ddi5wKXnD11j8HuT4wRiZ1nLHQ4fi4Y3YJWO3G6GjxySyNdIXOB1Eb1UVWi1JZHDHqA1/JUO2f+0eGncWw1BabOsP5Wee4faw4xvtrUzY/MiZKYywbDvKwZ2mIc8DDhfi+VkamnbTNhfLJK78Wq6xMfQzxxttg+0H1U0kWkyxTnCydrXX3FZQFIHM0b/KyyP0OX4ur2ugxsYxO2p78Z69FzgUvOHrzHlhTmCQYmbVs9HdXV1dXV1dXV1dXV1ljocPxcGiPx4MUePZbErHcrHcriplF6ZjnntKwhscmbjg5OvC+5tw082YmDto2EJmf0hrs650O3ENyxaa8hzbSnkuHb71TD7PRX846Nwtu7QsnNkkfIHA5ssILj2JksFCHMi+3mfqJ7FO+SSZzpeX28GR+hzfF1ZrHPOpebCNWtyLi43PX4udCl509faS03C82Ya9Tk5hadfpLKysrKysrK3DljocPxIbVWuLMpSuabOD9RWn1XjFafVeMVp9V4xVDtn/ALR4jJXxchxCNVMRy/omNioCyWUudPbEGDs96L6itnELzmgRiDQgxoyeyZo+0jl1lZSH/Nc4bHgO4Mj9Dm+JXV1dXV1dXV1dXV1dXV1dXV1dX4Gxdr9SdN2MV1dXV1dXV1dXV1dXV1dXV1dXV1dXV1dXV/QRc4FLzh/oLZex6dF2s19Vyx0OH4uACCaszwilc7Fiw9immZHG9sro3PLSAxjRq+aoThp6h9hcYdoVPMZJgxzWWN/w+xUO2f8AtHisdhe11r2OxTzGeZ0rtrlnMOgVX+DvkmYXtr4WG7eW35KWZ0wZi/A3CODI/Q5vi6m2FzvYFiZFydZTnl+3+hRc6FLzp/oTXluxXZLytRToi3ZrC+XUssdDh+Jdqrp5GzyU7PMjabWaosnzSC5sy/JDtrlDUPp8QABDtocF5QkHJZE07w1UI1Tu7M3bjtOcyQ9vbFJf6qT/AIckckPJki7f34cj9Dl+JYTuWE7lhO5YTuWE7lhO5YTuWE7isJ3FYTuKwncVhO4rCdxWE7isJ3FYTuKbCTt1K8cezWU6RzvTRsDgfZ1aLnQpedPVpG4Q32+mbKWq8cm3UU6EjZrVjuKsdysdysdysdysdysdysdysdysdysdysdysdys7cVZ24qztxWWOhw/FwF9MavScMmLFitqsi9xfjLji3ozNebvgic7fZY4/Vok6UuZgDWsZ3W+gdI57WtcdTNnDkY2pJT+ZaQdyz53LPncs+dyz53BZ87gs+fYs+fYs+fYs+fYs+fYs+72LPu9iz7vYtIduC0h24IyOdtPGurq6urq6urq6uoeS5XV1dXV1dX9PFzgUvOHq03JZ1Bry3YVn3bgs+dwWfO4LPncFnzuCz53BZ87gs+dyz53LPncs+dyz7tyz7tyz7tyz7tyz7twWWddJEfzdRyP0Ob4lZWVlZWVutw8l/VoudCl509Wm5LP6DljocXxdRyP0Ob4v6DDyXdWi5wKXnD1abkt/oOWOhw/F1HI1tElF/xLNDvhZod8LNDvhZod8LNDvhZod8LNDvhZod8LNDvhZod8LMjvhZkd8LMjvhZkd8LMjvhZkd8LMjvhZkd8LNDvhZr/ALAs1/2BZr/sCzX5ws1+cLNf9gWa/OFmvzhZr84Wa/OFmvzhZr84Wa/OEwBoPnDWs1+cLNfnCzX5ws1+cLNDvhZod8LNDvhZod8LNDvhZod8LNDvhZod8LNDvhZod8LNDvhZod8LNDvhZod8LNDvhZod8LNDvhNYGuvjCcwOdfGFmh3ws0O+Fmh3ws0O+Fmh3ws0O+Fmh3ws0O+Fmh3ws0O+Fmh3ws0O+Fmh3ws0O+Fmh3ws0O+Fmh3ws0O+Fmh3ws0O+Fmh3wngOA84almh3ws0O+Fmh3ws0O+Fmh3ws0O+Fmh3ws0O+Fmh3ws0O+FmvzhZr84Wa/OFmvzhZr84Wa/OFmvzhZr84Wa/OFmvzhZr84WaHfCzQ74WaHfCzQ74WaHfCzQ74WaHfCzQ74WaHfCzQ74WaHfCyzbRIhf8XUbkdqxHeViO8rEd5WI7ysR3lYjvKxHeViO8rEd5WI7ysR3lYjvKxHeViO8rEd5WI7ysR3lYjvKxHeViO8rEd5WI7ysR3lYjvKxHeViO8rEd5WI7ysR3lYjvKxHeViO8rEd5WI7ysR3lYjvKxHeViO8rEd5WI7ysR3lYjvKxHeViO8rEd5WI7ysR3lYjvKxHeViO8rEd5WI7ysR3lYjvKxHeViO8rEd5WI7ysR3lYjvKxHeViO8rEd5WI7ysR3lYjvKxHeViO8rEd5WI7ysR3lYjvKxHeViO8rEd5WI7ysR3lYjvKxHeViO8rEd5WI7ysR3lYjvKxHeViO8rEd5WI7ysR3lYjvKxHeViO8rEd5WI7ysR3lYjvKxHeViO8rEd5WI7ysR3lYjvKxHeViO8rEd5WI7ysR3lYjvKxHeViO8q5Pb/APmJ/8QAKxAAAgIABAYBBAMBAQAAAAAAAAERITFRYYEQIEFxkfHwMEChwbHR4VCg/9oACAEBAAE/If8AzETK8Uz0g+Ns+Ns+ds+ds+ds+ds+ds1/lmu8s13lmu8s13lmu8s13lmu8s13lmu8s13lmu8s13lmu8s13lmu8s13lmu8s13lmu8s13lmu8s13lmu8s13liVsDG2a7yzXeWa7yzXeWa7yzXeWa7yzXeWa7yzX+Wa/yzX+Wa/yz52z52z52z52z42z42z42z4mxesPVj9YWrNR5ZqPLNR5ZqPLNR5ZqPLNZ5ZrvLNd5ZrvLNd5ZrvLNd5ZrvLNd5ZrvLNd5ZrvLNd5ZrvLNV5YlbEwtmu8s13lmu8s13lmu8s13lmu8s13lmu8s13lmu8s13lmu8s13lmu8s13lmu8s13lmu8s13lmu8s1/lmv8s13lmu8s13lmu8s13lmu8s13lmu8s13lkyvFM9I+x+Bp9zBBHN+J9/bZLJZLJZLJZJJJJJJJ+IToToToToTobGxWRWRWRWRWRsbGxsbGxsbGxsbGxsbEaGxsbGxsfM0+x+dp/wfwfqUUUQiEQiEQiEQhEao4RCzIWZCzI1I1I1I1I1I1I1I1I1NyNTfhZZZZ+IWWWWWWWWWWWWWWWWWWWWWWWWX9D5mn2KylfEHrD1h6zkzu9UeqPWHrD1h6w9YesPWHrCGsS8y8y8y8y8yyyWSyWS+UH8P2gAACUShjY5RKJRKJRKJRKKKKKKKKKKKKKKIbJRRRRRRRRRRRRRRRCeCPSHpD0h6TiAekPSHpD0h6A9AeiPRHoj0RVPxX00VOTRFrlwYiSKTZNaZjlvNm12qlPcqI7duhfvgzbWK/U7fg7fg7fg7fg7fg7fg7fg7fg7fg7fg7fg7fg7fg7fg7fg7XgVaN5k6gJkI+IGSyWSyeJPKE6E6EwkidCdCVkSsiVkSsiVkSsiVkSsiiiiiiiiiiiiJxOEQiEQsyFmQsyFmRqRqbm5ubm5ubm/Dc3LzFQxwXmWWWWWWWWWWWWN4sRKmh1Jnmai8GovBqLwai8GovBqrwaq8HZ8HZ8HZOydk7J2TsnZHlPr+vBJtCTbfRE8iILdWmi29oPPmsvQLMJUfRfBBBibEuDlShcTyi6Wx0cafLod+OHzNCNTcvMvMvMvMvMsssssssssscS0CiF3GxJDIaRw0WWWWWWWXkXkXkXkXkXkXkXkbGxsbGxsbGxsbGxsbGxsbGxsZUypsbGxsbGxsbfW8nk8nklEolEkokkkVuEm2UyQyEvkDyWb+gAnlCSSWSSz4mnBkJTlj/wCboCDMr/bIatQilCwXL+IEBZi3S2e1DKjlShImLGDYlkyygl5uXQv3w+ZoeTyeTzwnlkkkkkkkkkZ22EhCOpZifpSSSSSToToToToToToSSSSSSSSSSTx/lkslkslkskklkslkslkslkslkslkslkslkslkkkkkkkmgZhoQ6ozltvtPgacIdEr2dEDpZjtL9Dva5ICHop2zm8v4gqj3LDFnoB6ATTKpNwluiQ2XbwvmafQASiUSiUSiUSiUSiUSiUSiVwSSIlZGBKJRJJJJKJXLXJRX126KKKKKyKyKyKyKyKyNvs4kmTCyH/bR+Jpw+G3JHNLjtdX8CJyBOxLY1FxFLoicS8xBRPbauW20+w5uIlqUpdNeKyhOLRP4ByXEY5bFHi44L7ScGhmJjLPh8DT7eaeHBKQoh/9a2SSSSSSRXjDEAk6bYkkkkkkkkkkkkkkkkniTxPiaFxucSssx+Unryfqu5PUGo1BL+wupTah+Sl15oo627DCohf+DHD+RLerqcryIFYZpVlKn98PxB083otkAsJ0kERiorzi/oWGmYJIcExi3wfE0Nzc3Ny8y8yyyyyyyyyy8i8i8jY2NjY2MFDILROCxsbGxsbGxsVkVkVkVkVkVkVkVkVkVkVkVkVkVkUUUUUUVxtor6Oxsbcm3NBBBBBBCAbxoDYof3AAAAPmaCQDbFHTH+aNOgyzuhHH5ocQ/j02pFLCqYpCGOFZTsic8DqY3sVY2VbCqWS6cPxAiZty0scWTe4IREa70Vv7JUyqkitpoV4eiThfM0+lRRXGiiEQQQQQQQKU5TcmAtevCBGpGpGpGpGpGpGpGpGpBBBBBDIZBDIZZZBBD0LLL4t2WWWWWWWWWWWWWWWWWXmXmXmXmXmXmXmbka8IGIt+o5bltyRqQQQQQR9SCCCCEQj5mg6JmInCdRlWBF0V/AnnD3LbnjsxpiWaY1LQrFRXmnTMor6RKyLH+Q+vH8QSkF5Upd8UYmMum0cZaUjIognm4XzNPoWWWWWWWWXw2NjY2NuEkiZpTckBdII1Q0SSSSSJfZAAAkkkY2OSSSSUSiUSiUSiUSiUSSSSSSSSSSSSSI1ItkBVsNmlzJJJJP0rLLLLLLLLLLLPmacMmEcokkZz8xNoN4pFiXwLD8zUeeONkjqpNmdSzp2l++HzNCiiOTc3N+Nlll/Uaplo6S3DweDweDZGxsbGxsbGxsbGxsbGxsbGxsbGxsZcy5sbGy4SSSSSSSSSSSSSSSSSyWSyWWWKx1ug1YjLLLLLLLL5bLLLJZLJZLJZLJZLJZLPiaCwDMeSgF36h6oOhkUhjJYlXG05XIsF4NENY0pba4YvLKdpqkSAsE2NTQMSeagZAl2tpWn+uHxNOeSSSSSSSSSeMkkk8zYGHUSnTePCvtY5W4III+x8nnkSnQWA2Rh0RBH15JJJJJ4SSSSfM0MDuMieRYSzFpsCGWdfhgilW8hFSRr+yV05PxBFxO5IWLIG04z+RshZyF6pMyRSGWnQnDtL98PiaFFFcaKKzNyNSNSNSCCCCCGQQyCOeBmMh2fUkkkkkkkkklkslkscXGWSJEuCRLiSJZJIkSyRIlkslkslkkjYOnUU2ZJJJJJJJKJRKJRKJRKJRKJRKJRKJRKJRJJJJJ8zThh3s44vInpn3/FkWP8A1qZGLC3YN4mAeGmdXyfiB0iM4js9vPbxuGSkpd+P3xNCGQQRwsssvhsbGxsUUUUUVmbm5ubm5eZeZZYsBhGQsvIvI2NjY2NjY2NjY2NisuNFFFFFEeDaKKKKKKIRRRRBHcjuR3I7kdyO5HcjRkaEaEaEaDw0EaEaEaEaEaEaEEEdiCOxHYgggggggggggghEIhZkLMhHzNBW0XIj3SzHt3/TbD5nVlt2Y/cvqsbYc4kysr9cn4geqYWljix1CXNrUmHTcBJkq02OHKgWLQwTEz+uHwNOUJJWRKJRRXLvxgjsR2II0I0I0I0I7kdyCCJlXUhQiNSNSNSHmQyGWWWWWWWSyWSyWSyWSyWSyWOb8uEiRLJZLJZLJZLJZLLLLLLLIZDJSD39HQh5kPMh5kPMjUjUjU7iNSNSNSNSNSNSNSFmQsyFmQsyFmQsyFmQsyFmQsyFmVmVmQj5mhgdzCgszQT/ANJL/STvvBGlksXYzh1XI8rJyLFG3h57EBlrSCP4H1RyewCKU1m+BCks6aEdDCRKJRKJRKJRRRXBRRCIRCIRBGpGpGpDzIZDIZZZZZY3WCwGmNNWiy8i8i8i8iXkS8iXkS8iXkS8iXkS8iXkS8iXkS8iXkS8iXkS8iXkN0xumS8iXkS8iXkS8iXkSyWSyWSyWSyWSyWSyWWWWWJMSWLG6weJZZZZZDIZDIZDIZDIZDIZDIZDIZDIZDIZDIZDIZDIYrqsEKTKEqrlamXLuXJ0Yhqc7CHa6cn4gVQJLSai27qucRyRLaEbrGhHoUTOMAl8JRJwviaFFFG/2kkslkslkskNT5ESph9IAJRKJRKJRKJRRRRRRRA4HRRRRRRRRRRRKJRKJRJJJJJJJK7YCZEkkkkkkkkkkkkkkkk9iSSSSdSdSSSdSdSdSdSdT5mgrcDnfWEIkjbahigkirhtJOy6lIWWSj9QjUif+i5PxB8XqK7kTTaMRyRLagl2Y6dXsLHx++ZoQiEQiEQiBD7EAAIIIIIIIILfYEMhkcYI+62LyLLLLLLLLIZDIZDKfcEMh/fAAAAA+ZoYHcRCjbNEErWzMgQ7tqd0rIG27K/yHnl0lecbcn4gdyyVerE96NHIk5JDUJfF8kHP9DVLVLVLVLVLVDVCAlCbD5TyBTPg3OOMRuIWG2cji1rH3JEpS1ikwmJJJJJJJJJIldKEa6OySSSSeavpYMO7HiBJ2AsGH2f2se6KyfXSn0vkZreRreRreRreRJ54NbyNbyGJO8scfsLNbyNbyIllqsck7yyZlDpZreRreRreRreRreRreRreQsPL9RU5OieqlEkkgPGk9izx+qtv6JtP0p24fIZrkmmLGVA1lzx/Qe9Pek+CojjpqHIm25B5qg6d44U4RL3J7k9ye5PcnueSUpe5Pc8ZS9ye54S9ye5PcnuRMNy6jIRBBBBBBBAqcpixJBBBBDIZDIZZZZZZZZZZHbmNklJZsDKfKoznuj4s57IzLfK5BMtkwI7cxMsssssv6MkklkLOSSSSSSUSiArIhSC6TPcD3A9wPcD3A9wPcD3A9wPcD3A9wPcD3A9wPcD3A9wPcD3A9wGbc7fAui/LjD6aVjBkMyTa4K1fJ+IIm5tThiUk/L2M0QLu5thIFUle6/X07oYKqaO5rE6yL25a8XtxcSy5LXnQMI4ob0cshKrqbPgiEQiEQQQRya6X1I4QQQTEGR0XcklenRcPIRB/aWKtk8hf0lnkMjhJKtOjI2DI6PsQiEQiEUUUVmVmVmUUUUUURz4oooooooooUSuDNEJFK6C48Xn14soySSzYcjt0eb41AkNSg0xxu4k/RhgdyJcU9aPUhvOdEyhiRt/2LkeGZNCDZQK56E4kXAfn01IPgkZcduohQo08bAHRNuxpWn+uCGSqxywY9AegPQHoD0B6A9AISNLTSPbsa6bpYYj0B6AU5pahvIegPQHoBDUdkR6A2DSF1aWmlgTjXW+glWe65ILItGxCTQdOGoJJJJ4m6ITSn9EAkkkkkkufxiNtuXbLB830RGay64DoO9cEYUq6BbKlTYgNLcs/XBAc0uTHjm/CUD5PoxNpyqY+H84kslkslkkkkkkkkk6E6CVWLJdAToToToToToToKW4UmMiVOpkm5AxYDDfWIFKusIHl6YtmtqKVwJIUYnQ+QiJgm5SibcSKe3JY4OFGZi2Lf0CIiIgWlVVQYIYHcoJGj6qRrZdXN/Z/WA6iHsl2jnBnyGa5PxAlzQXJWykR4Y2JRKklLChjfCauWKiRdh6GP7SgrM3EHbkTDZKhbV8mI1I1GbzAxK0roUe3h0ZGpGpGpGpA/fiGWaIIIIIIIIIII43n+kYuWdTJBCsWC/0vV06Lj+QMPu+N0Rfgf5R1M0MHKLT/AEuSCCCO5HchakIhEIhC3PJDLWiEUVwUNaq6mOsS+oY8tLJQmpXI05GdqLQvPFEnZ9nDA7iG1jbyWT+f+x/AhijDwSaIaVqqBXpJ5e65Gh7wSDNYlGlpkZPmRk+ZHyiPFtFfkfIpJuYP9c8FW02QQuLGN2tM5W5TB+Fi+jLiOnLiiiijqG34KGZXRlFFFFZ8J1mVmVmRqRqRqRqRqRqXmWWJdKJMaQMHrqyR+7Qi2QLWQ443t9OP5Aw+74r8IhiOd1QmNUpnqYPXVmjGkBmtMkEEEEMhlllllllzLIZBBA+HBMWVYafkgggStcrSxHGMfRmCl4/rH7/1dcbWmECzdOeDVSnFJuSZ8B/Rgmp4z/Ie4Dq+nKJy+58kbMJUk0PJOnoNbk20LtjUQxgY6twzB5abMowzv6cIG2EZjv7w/M99S9gHNbQn75sSiUUUUMm4S3MHDkoooos8iiiiCCCCCCCCCOV8a4OVjrPQUsJC24DKU6rx/IGH3fHKC0zG9SyWY0gVrUf2LhPKw/1IRCIRBGpGpGpGpGpubkalnmRqb8UpcIaHGWxHIla5mek24l01GIruM1zYZNwHQr0X0oYHcYfG5BY0akzY/SryhLdaTSlGRoVJUPkSHM4LuKpdVT9C1rXlWEgdZIdFgkdXKMCSwy6fV+hXdRuDWZjpXrm5UbI5N0r6nAK6YoVDAWeUElGXKEMhkMsssssyNouyJC6p7EY72XGdHGjKGuj4fkDD7vhXMXSITdeRxlTHwsgLqnsZk7R9meTyeTyeTyeTyeTyeTyU1DyeTyeSzgLI97TZ5PPFYrnaSc+F0crVneh00oWHf6cFTQrbsKkPQpIkmGmoGdGKWBanFDmlFLfSPkM1yfghU1kZ1siTY2uhguxJ1TKyXxQ1O4z8A3LuVBzhVO8x9WDzVyL1fF9ljzctdfPJJJJJrgvhLkkkI5pPHXZHZ7bcPyBh93w/KTWxuOSTk3Ic2m3C8MFkakancRqRqRqRqRqRqRqRqUWRqRqRqRqaluRqRqRqRqQsxJSr+ozR9Q7+O/1ILAUR9LYPAsKYmRQ/0m81KOo0GshJC/B8hmuVgo4ocLcJLnsGn9D6hS6Mi6DPK6T6L/BLxXTJIPp2+rC84P8ADyTKwGgkVop+jgnQlZEolDpr0klEoorgt+aOEEEDSez88LjMJCLku6oq0rSXA5MwWxNTTl8OQ2ZMchmeGBciTkP04M2uz8kMhkMhkMhkiGQyGQxKPmBDIZDIZTTSQyCCNTcWKvnaWag4JRaqnkoOC/T9SGB3I9A0zw1Fg8ZEp4n2f5H2OwN4FTJnK65E1RwMa2EmsSh/h23wjFeyD8jW5W0p2UO8f6uhf8GLzyMbSRZbFMmM011+rijOV8nbmssvkt2F/PD8kNbLB1PantT2p18JOOCOSu7IuSE5bPakWkoNLkREr4jTXYf8kkkm5ub83ydieTGaEkkkkidrnZ0CRNtvQaEmzQ1yUrCH+PqQWKOqyTqFXeDkmUQ7mB9W0D4D+jqS1qazT5PxAn8WmJ2Te6q3wMuKNCjZwTYUWLSlCK2KVCsD/X1YLI0v2nx/YY34W+lyQVKCCCCCCCCCNCNBsTi/DeaGm78WJOgjs5Rwx+6Mbt4TdVKakLj2YPIeCjcFNjY2NjY2NjY2NjYuw2NjY2LXObcqxX1GWJvZHyPqQxMXF54UmxVS6ZqgOW/wIWnFqNe7ZcCTooTB8hmuT8QfyX2ZJc25CYLCTe+jnAjAyulPCyD4LjvoX7+pBCdvbyWYxPpDq+r5WeGbC158QQQQQKTiCodF9yCCNCNBI1SNCNCCCCCCCCO5HcalQ5GNuoi2vqiDlSw+643XBnc1s88MfujG7eF8wWNzXvHH1gpr6IYn6CEoUWeTyeTyeTyeTyeTyeSz8jyVqVqUOnHRQ1DhzJRRRQolc7J3phxfL1Udno+h1Slsmf04YHc0MPmYaQTj0ISuqHlfCsRwkyJieZuIUa0XPhpfbkaDI5GZFLcxYodAFBOuNF+GTHbiYuFOKGym64Pp0HkukQhCtCOjJc2cKDpkx4ic6ea6c2ILLLLL2iasc2xZfEskjNlllllllllllljFKpIfcTaaaxRopLwgxyISmhKXCxGwgqSQlguGP3RjdvB5UMlCVYMJlwbSUvBGZ2CjbbbeLJpVELuSSSSSSSSSSSSWdCSSSR60xQiGuE8ixXMyTOE1sl1IxoK+r68ycal3SNyLz+nCm/KEjM0KTAaOIEnADxeberExXuGqEQjD7FdVyuWKiCUVtbfUT3FNQkHTgHc8uwtqTBpCoK1dZHqueDfVTSrPVT1UfR7KTZfR0EbbGNt4t87baWbeb5sQyGQyGQbDqZQ/sCyyy+CYdlllllllll8SZscW1GNUI4aK9+jo1IsMvpXXUa0qfBnpK44/dGN28bE/UyVJvcJhupiK9+jq1ENUs4SM9sW1LLLLLLLLLLLL4DvjeReQhT/QGeehk6E6E6CdquZkppGDXOhtaLTRQ3ViEYhzQa4wg7NTwruaGB3HrsZqshycAARxNlEA6EsujJCK5XJ+KGYDPRbFmzOhkZrJI0peKX7JtsYgVKfobQTLBtHvD3g23i2/pOjskx20JrUui4t+TEEEELdWL6f+ZBBBBBCM2NKrJEEEEEEEEEEEEakanSuz98KrtR0EB4PAmVK44/dGN28Um0JS30FdNDW5LUtO/mcOldn7II+oACjrNEIyfMBHro+zqriKy5Gm4zNgFRpclulp9JYwXZ8ZSeMH3fNDA7jI1lUJZjQycm0SPOGSfUyYmZVJR3Hcm0LKW1jK5PxA3AaawWrMa8uOqirYJJXB/oYFbjVMyy4/TokiS6j0h6Q9IekPSHpD0h6Q9QekPSHpD0h6Q9IekPSHpCLzuUmsD0hAEbxIZFF9IleMkE6C8xjf8BOpOpOpOpOpOosDyUkpnqTqTqTqTqTqTqSsydSdSdTc3NxwNO0xr0y/BBdk6olS870M5dTBBmP3Rjdo7jtCIhx1sSOzW8RJdk6vg1KYUJISVJFZm5ubm5ubm5ubm5ubiH56kg87Nzc3Nzc3HPQyOk6yP7kImJdowV0bnGl8Jt4zdL+zuJmYmYKZmZmZUzKRrIK2hI9amYzHMeF9guoKCl5F96qYOozRMWhUd3K5PxBZ4xEFLvjRQiixtK1wpHWBCYOE0dsMmun0EjGMYxmU9XFIk9FJUlLq54mMy6Qk2chjGZi7Vdx04mNEBlvSCbX4dIJ0JIYbsX8kP6IAsqQyRIkSIZDIZDIZDIZDIZDHMSSn0JhMrr/QabQ1DXRk4WYilROuI1jGhTN4yZMLMBdGyQUqJ0xJwsxiTaEpb6IjEQun9hIhJCXT7Ci/RwEGv5izMkMLuzlVA8/MdUcQAVVQLu4rDkAAGFQbeIAEnMkgPVSImN0EfQAAAAAA8OQzb6jA7nV/EwOtFbJ+2LFAMEwmwsGBsxwtwhDsaDquRJTmg3QEepYSXl3C5t+EiGmuqIUbJ/coYssssslkslkslj5k8SfsQAAuvOxIvb4jqHmq5XUPNEQL3+JcedvsAABKJQ+ZIlEolEolEolEolCiV9w0FiiIKSOoJ5jmfDFF6HbnlQ49ddlK1yfiBrktpqx9a+MgqhuXo7b+jDQpsrBTRPxMJKHaX74Lulgma+goiIiJA6rDZfATPaE8REo9Vho6f0BE3AAAYRFEySiiUSiiiUSiUJSjUQ1dhKJRKJRKJRKJRKJRKJRKKKKKKKEcJNUf4gG7BO4lYt3P9QCOOyIrMrMrMrMrMhZkakakakakakakakakakEEEFH0oQ7piiCCRIkQyGQyHJhxES2abyabyabyabySOO403k03kQIVOo9w1qabyabyIHghOIgRqdRhhrU03k03k03k03k03k03k03kiwMEyUGB3HroJHVkzhTd0OaZmezE9uj5DNckmqWM0QyjZuHGyInkPm/0JPmYmWRdLTM8OP3xNCNTc3KzK+7ST2G5cv8A5qcOUJF7/QkklkslkslkiXBIl9AhAlEolEo+ZoYHcjGQrbfSySV2FCUH0UsWO41DBtJm8h8hmuT8QMXJheLEWXy/4JYlJ5/s6I66qm1DlQJ4/FG3Uz+uHxNCiiiiiiiiiiiiiiiiiiiiiiiiijyeTyVqR6TLEYeWJ5PJHcjuR3I7kdyO5HcjuR3I7kdyO5HcjuR3PJ5PJ5PImcQxM4hHk8nk8nk8nk8nk88ZJJJJJJJJJF9cYCztiiSSSUSiUSiUSiUSiiiiiiiiiiiiiiiiiiij5mhgdx2mTbEJhCnVuYseRpIanEin4uGQaQDJV3K5KNxoJKvsDfAZ3WdW+CguXBDnJ0zBccPgafRggggggggg8nk8nk8nk8nk8nk8nk8iUwCwGsebPJ5NmbM2ZszZmzNmbGxsbGxsbGxsbGxsbcf9jY2NjYoooooo2NmbM25PJ54widBKYB4/T88kEEcsEEc0HztORqSM5pobhmfHf0KtxUbl1XJ+IJNh23fHbZxEUpqkWPH5OBm6YUS+hL+9etOojcX/AEW0bCHvbp96sOcSxS7BArcDVLtTI5/1E7qdwU1BT7nL4aPkM1yJwNdHI5zuWWz+UNajTBFOI2VKbd0KhoabzFZ9BU83ScK0/wBcPiaFllllllllkMhkMhkMhkMhkMhkMgggggggggW/F6DNzYsgggggggggggj/AIrbFJihCdz7752hgdxWUrckRieuHrg4rj7M+QzXLQgYthNxT+oGD/Qi9aXGP6hW+Ft5jDuHLwpcPiaHk8nnh5PP0a4bGxsbGxsbE6E6E6E6E6D7FTHhcS8iXkS8iXkS8i8i8i8i8i8i8i8i8iyyyyyyyyyyyXDdll/bWcHdmH3vzNBU5OvNlkbH++QXt1HNJSLqKk71ddz5DNcll6BnLLmieQpursM6RFTJfyOogaSTKlRmLtPQx8L5mhBBBBGpGpGpGpGpGpGpGpGpGpGpGpGpGpGpGpGpGpGpGpGpGpGo1SYsdT9sWRqRqQQQQQQQQQQQQQQQQQQQQQQiEIaHCIIIRCIIIIIIIIII+mrpbAa5la+8+doK2hpMR/1sB0yHiwPqsR6mMRyUSksVyPJeCRjSLyaWn040UU05qZpRX5KPTx10P9cPiaG5ubm5ubm5ubkvMl5kslkslksl9IAToL1T6DHNi+JDiSSSSSSSSSSSSSSSST9+2xSYoV0L0+8+doLFEmgSanwO24LLzMEh1WmLfMyhzDTWK5Pgafdo8OhkjZfUggjXjub88k8bZJJJJJJJJJJJJJJJ1J1J1J1J1J1J1J1J1J1NxkZ11Qud7o3Nzc3Nzc3Nzc3Nzc3N/q/M0MDuOS707CP+b/sj/m/7EFJ4InX5I8HCY+q5G8dlR0DlFdCopC7iIITQmYVoQKbE3FwHA0LJ3ZEIjPkNB8zQllkslkslkslkvIvIvIvIl5EvInQnQnQnQnQ2NjY2NjYhDCWCHYFMEbGxWRWRWRWRWRWRWRRRRRRRRRRRRRRRRRRRE4jRRRRRRRRRRRRRRRRRRRRRRRRRRR3ZijECnikUUUUUUUQiEQiFmQsyFmRqRqRqRqRqRqQRy/O0MDuSapECA0USpaxCu6lGgYlIHaaqZ8hmuMY0pDelgg0Srm8upkbNNxWLfrcgtynC6/CjBwu+xYkJhCr04ISh3k+c21F+htsbct4s+ZoWWX9snCtB7ZdC+/boooooooooooooohEIhEIhEIhEIhEIhEIhEIc2rFGKrNEEIhEIhEIhEEIhEIhEIhEIhEIhEEEEEEHzNOEvNi2tpbbMjGHSECMLWdObWf5PkM1xZ2RG1jEJMLu1+SEVOMeDiYos34hK6l90OhBJspO09BvSd1LjCp+CSF75JC2dOsSVofO054II4UUUQiEUUQiEQiihSQk2zaSQyzDoiEQiEQiEQiEQiEQiEQiEQiEQiEQiEQiEQiEQtSFqQtSO5C1I7impx3I7kdyO5HcjuR3I7kdyO5HcgggjuQQQQQQQRz0i11RJjUhptDp8k8JJJJZP1QAPmacNXGDmcjWeDUeBISrSkamF/gnVRuDxEuMwqXuky4XbsqFw8mJFbPaHh/YrMVC+RriQwjRCbpZWRF/A6kr0nRqI04fE0IZZZZZZZZZZZZZZZZZZZZZEPIbgAmgWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWTGY2WWWWWWWWWWWWWWWWWWWWWWWQQQQQRwcTEBHk3IIIIZBGhGhBBBH0QCEQj5mhgdx/wCkkdGfBR6FFDWLXQ+QzXI6mVxh4kMmuxIcleALZiboaaE6lCCqgZ3VC1gXd1w+Zp9oAAATlwkQKaGQpKKFmW4IEPpACBAgQIECBAgQIECSSSSSSRjY5JJJJJJJ+4wENRSsyRTQyHTh/Qkkkkkkkkkkkk+ZoKmmSWuSSfoNcCASfViKnxE0OJYz1VJRzHyGa5UPFVDl1MTwmMtBzudJSd0fwIhDrV1kJmOILLh8TQgj7G4e4QoTVHVtvvJJJJJJY4uMslkslkslkslk6m5ubm5ubm5ubs3Z5PJ5PJ5PJ5PJszY2NjY2Hf8AASkIN8nY4NjY2LyLyRehehehehenDc3Nzc3Nz5mgrQezSqp75mA0NsQzJIr6hTiovUhrEodXrI9W1HOhk6C9qFLTgr4qOL52hqzUmrNWas1Zq+VmZvTHpj0x6Y9MW1R0ItPWSIII+mx3ypJJJJJJ4SSSSSSSSSOLjJJJJJJJJJJJJJJJJJLJZLJYl5NidSdSdSdSdSdSdSe5PcnuT3JJNbWT4VWVfDtSanwanwavwavwavwavwavwavwavwarwarwegPQHoD5mgqaZJT+o2E7CUydkwyxezPXv8AsWEg5ghTzy4ammT3VQuS46SfqaI0xpjTcczTGmNMaY0xpDSGlxAH8UEslkslkskS+iAP4eYHYdhOhJKJRKyJRKJRKJRKJRKJRE4nKKKKKKKKKKKKKKKKKKKKKPxCiiiiiiiiiuFcmTGX0AzMxE0RojTGiNAaE0BoeBPKdf1+x+ZpyhIkQyGQyGQyGQyCCCCyWWWWWWXkXkbGxsbGxsfiGxsbGxWRWRWRWRWRRRRRRRRRRRRREYjRRRRRRRRRRRRRRRRRWRWRWRWR+IVkVkbGxsbGxtw8Hg8Hg8F8LLL+t87T7H5mhKJRKJRKJRKJJ+yssvjfA2WXx2NjY2NjY2NjY2NjY2NjY2MmZM2NjY2NjY2NjY2NjY2NjY2NjY2NjYyPQ2NjY2NjY242WWWWWWX9KCCONHzNPsZGEU9b0Pdnuz3fJM77096e9PentT2p7c9uezPZnsz2Z7sj/qR/1I/6kf8Acj/uR/1IHA4HA4HA4GtW/uIf7kP9yH+5D/c9mezPZnsT2J7E9iexPYnsT2J7E9iexPYnsT2IozY1HGLOp7E9iexPYnsT2J7E9iexPYnsT2J7E9iexPYnsT2J7E9iexE7H3HsT2J7E9iexPYnsT2Z7M9mQ/3If7kP9yH+5D/cgcDgcDgcD92e7PdHuj3R7o96e9PenvT3pQEcdL0+xWAZdme2PbHtj2x7Y9se2PbHtj2x7Y9se2PbHtj2x7Y9se2PbHtj2x7Y9se2PbHtj2x7Y9se2PbHtj2x7Y9se2PbHtj2x7Y9se2PbHtj2x7Y9se2PbHtj2x7Y9se2PbHtj2x7Y9se2PbHtj2x7Y9se2PbHtj2x7Y9se2PbHtj2x7Y9se2PbHtj2x7Y9se2PbHtj2x7Y9se2PbHtj2x7Y9se2PbHtj2x7Y9se2PbHtj2x7Y9se2PbDxDPu/8AzE//xAArEAACAQMCBgICAwEBAQAAAAAAAREhUWExcUGBkaHw8RCxIMEw0eFAUKD/2gAIAQEAAT8Q/wDmIpyUSKIHwMksks0s0s8s8s//AKppJJJJJJJJJJJJJJJJJJJJJJJJlNquX80kkkkkkkkk0001nlnlnlmlklklklkEzo9BEzqtRf8ANZZNNOOeWWSAAAAIJJJJJZMppVw/8GSSSSSSSSSSSSSSSSSSSSSaaSSSSSSSSSqSUSOZHx/4e8fUhxoQ/wDkghkOxKxKzJWIdiHZkOxGGRhnmYZGGRhnU6lMlChQoUuUuUuczmRkjJBBBBAvVf0L1F9EMhlSuSuSuSXdk3MyMyMyMyMzGYmTJ4J46ErLobEbEPFJeiNghYQsIWELCVYSvYkJDcNw3ClxS4pcUuKXFLilxS4hXEK4hXEK4jIjI3CBAhCEIQ7L9/8Ah739f54d+xDuit0Vuit0VwVwVKlSpU5HI5HIjBGC18JkYOX4cililiFYhWIVuxFnYiwiwwGAwfiAKROsv6GJnWn0ZPwkkBAQEDsGwbBKwlYQ7CVhDsId0RciLkRciMCVKPRHIchyHIchNiJwJxJxJtJMmTJkyZMmfLJ8M5OpsXU5OpyHIVuit0c0cylylymDsP3/AOFyY226SW38BCF6E9Geh/j1ohCEIRjG9DNOzRAQGwbBsG5E3IyI2DYNolYlglglZDHj/RkrErErGw2Gw2Gw2ELELELELECGSGSBDJDPzS2rL+hSU7r6+LN+cAE4dCcScScScTlOU5TlOU5TlOU1vxC/L8GPz/7WbWJiGN2S/H3ve9Wer/j57nKUAAAFbZNNKmnwr/jTaFiuMlKceJVg9x/sT5eO4mq3PgVYICAMTJmhtW4Klxtqo/G3RNRb4a5Qa3j/AMDEzMRERFVVSW6pwq28VB+Qg/2MLFhoxGIxE7ErErE7ErGw2GwiIhENWqJvWjIiP8KSAJKbSbSbTb+HgwYvIvEonWX9CVTrK+jKZTL+KAEBAQIECGIYhiH6EP0Id+xD9CH6EWOgnmCVisURFjoRcuhFy6EXLoRcuhFy6EXLoRcuhFy6EXLoRcuhFy6EXLoQAbYRQlaX9iSHcDmonH5lCEJWs5Zyz9Jn6TP0mfpM/SZ+kz9I3UyG+v4WXghIls0DSCKWnZ/Qpq68zorXdP8AJU2Upoa5oc2BqiJuyS7DRPBJBrw1wIdD4NOqJ+rbfCUSK2KWrIm6oqaM/HcfqSuIYgI9BHoI9BARcRcRcRcjeiL0RejejlOUqBuxyPTQchW3V5DNAa1TNqNqNqJtRNqJtRNqJtG0bBITYJsGybJW0raVtK2lfx/Bgx8+Myl5CuIVxcNX9ENQ6r6KXFLilxS4pcUuKXEK4hWZCsyFZlLMpZlLMpZlLMpZlLMpZlLMpZkqwpYShKGBm51MD6kM9Tc6kc9SNn1I2fUkpoaJCFz1fZGPTiVCUI3oQsyFmQsyFmQsyFmQsRsbDYbCRMn8Uylqds+/wwrSLFSJqujY8QkD0ilS2bFg6pi0P6JGCF6JoNW8L8fF3Q6QHpEgljZPncjUkrnJip8mJQg0ZknCCW246j5UaG26JqPh3X6k0EiRInfobn0JyycsnLJ3Nz+G43G43G7sbuxu7EhjXFlRiwlwHp0Yyl4EX2Sv2Jd10JeCXgl4JeCXgl4JeCXZdSVl1JWXUlbuSt3JW7kvYmJCdxvG8bWbWbWbWcxzHN0OboSz0JXfQld9BnrPV8MDOk3w4YMj6GR9DJ2MnYydjITuTuZjMZjMZjMZjMZjMZjIZDIZDIZCVyVyVyVyVyRK48TWd19D8lx/7Mr1rgmiJZLJZLJZJJP8UjdDtH3+EgabPiuo+hQjTSSmkEcaJNwVOjSRPjEq1kbXF6Er8PF3Q009AEr3yecla+rAkbcLjRMaaribL4Wh2f1IWIZIZIEMkMkM/jVZjMZjMZjMZDIZDINXG11RGkyrT9DaZp0a1TMiMiIXRC6IXRC6MiMiJV0SrolXRKuicCVglXRKuicDkJWCVdEq6JV0SrolXRKuiVdEq6JV0Srkq5HqfRGpj6OQ5PjNpNpJSU+wn2E+wn2Er2JViVYpb+SCCCBMySUt6JEayKp/2InaqKrIyQR5BHkEEbkbkbkbkbkbkbkbnUjcjDIwyMMjDIwyMM7Z9/hc4dzqm3VykS4opUQc62kcDZQyOUuc8xgg9MWrlOO0w4XAeGZqzQXIoOskxGkY9ddUi4ceHy6SDUnZzqM2KmEjacOdyXbRarWkckKxPtfilKh9hDdIjSSTNYV18d4+pDjRkOxDsQyP+KYNOLaMZnJKqn+xyYRqn/3d6/o71fX8/InBOCcInYnboT5BO3Q3djd2N3Y3djd2N/Y39hOQ2aJIkomaJfokQjgmiN7I3ZvZznOc5zk8k8k8k8k8/PMmT+SfwkVuw+4xOdCTJJoluFRJnGOZib2HES4qh9lHxh9g8PpyOdYvjEcBwzE9JZymscBc0GCpKatKjQmkHAOlVliVBGRcFlH4eLuhqZKvKdRMcivRXqJFus2YsCTlo1ZOHQcbtzN8jVrw6S3fx3z6lRLFRUSGwbkbkcpym1GxE2ImxGxGwTY6E2OhLs6EuzoS7ehL9ScRSoGjRB9LUf8AQ0RGuPBk4koShKEoShKEhIT7CfYT7CQkJCQn2E+wn2E+wn2E2dybO5NncmzuTZ3Js7k2dxlQV/oZaHFfRNncmzuSrdyVbuSrdyVbuSrdyVbuSrEqxK+RyORyKititiHYh27EOzJWZKzJWZKzJWZOzENht8eCIOpKrY5sbNW3+AhkhdkLshdkLshdkLshdkLshdkLshkhkhkhkhkhkhkhchcoVj9x3B5apmURgq4kz++hWvrUnUXw1ST1gch2QM1aT4FCkE6WHMRPUlxSbRoaihdOlMRhW0ExDt35mlp8ErwRrLHaKJ0S+PF3Rqw+VKCnUXNzjhhpxrgSVwWkTUqLWlAwoeyKCOU6RMi0RVplE9Sr+O4/U5HI5HIpbsUt2IVuxS3Ypb8BTBTBGBGHwRz1I3ZG7I3ZG76m59Tc+pBpEqmmTQhUT7Q9yJrubhuG4SuJXEhL0JehL0JX7Er9iV+xK66ErroZF0Mi6ErroZF0NjoRh0Iw6EsdCWOh4ERh0Iw6EYdBXWjV/QrpRqvojAjAjAjAjAjAjAjAjAjAi5EXIi5EXIi5EXIi5EXEBAR6CPQR6CPQQEP0JBbY232J6JKrcMjNNmq2yVxuZuZuZuZuZuZG5CIRCIRCIRCIRCIViFiFiFiFjAO0UbH7jFRPSLx0cNSJx9pdXcZPsMZLqoSSRuTgZFDCKVi1kiSgz6MJG1O4n8UVJVPDSaCBbimrV0kk9ZqfNDH5NErJx0myzi0g9i/s9y/sptpuMEUzSYgT21EKZELkn8dx+pT8K3IdyHci4j5Gz4bOxsXQ2LoVsithWwlivsSxLs+pKzJZFlQlU0M7kvR+cBTDYhoncncncn8GwSwSwSwSJWRKyJWRKxKxKxsNhsNhsNnw5TlOUmVTV/REqnD6N6I3RG5G5mMxmMxmMxmMxmIXIXIXIELkCBAgQIZIZ6Ec9BxBshKBEjVq/OA8zGq2zYzYzYzYycMn8alcFcHIchyHIchyHIchyHIbkbkdh+/xpqlXgyU8vDR6LNcRAiOIlujUepCWSicpPE/l7l8sjRJTDKMT5DCTVWnSRpLwvjuv1IhoQIZIWSMsjLOYhiorcl3JuJwJE2Il2JdicE+STv1J3JyycsnJOexOexFwwCgpJMNfoaacNJNYIYh2EOwh2EMIdhDsIdhDtIdpDtIxIxIMHlIZqampqa2lbStpDtJaRVf0I9I6r6IdhDsKg3HBGxGxGxErI2IngngngkSJkiRK5K5K5kMhkZkZNzE3cKW2OSINLMDuG2VOY5jmOY5vhF3ci7uQ79yvjKlcE4EicCcDYNj+EAAO2fcVND0bRGfO1Caw51gbmaUm9P8AY8K/YhOSdcYcJ10mBZpivBCrOX+C9VA2bJ7rRaMUvoTOSS0ZKUJ0cS2TFoXExtPaHzF1IuuFZCSr8O+fUpkpdnNk5JdyXcldkrkrkrkiR4oeKHJ0NyJyidupydTk6nip4qSiVYlFLFLdhYqNRLoTYXXh9lCBCIXjIV+5Cv3IV+5GX1Iy+pGX1IyyMsjLId2Q7sh3ZDu+hDu+hDv2Id+xDv2Id+xK/Yh3XQh3XQVqsuP0Lxlw4YJXXQ3Lobl0Ny6EZXQjK6EZXQjK6EZXQjK6EZXQjK6EZXQjPYjPYjPYjL6EZfQjL6EO76EZEMQ8kPPUh56jzSryfcdKCUk0QriGSFYhWIViFYpYpY5EqxKsSrEolErBKwQwQwQIECBK+ECBA7D9zsxrzpmzLy0FpsOFLbeFI8sBaZtuk+4T1JuEiW+SIyYiHGKNcUdX+Hi7oa3qlkFxHwqQgOqUI5TLLTMbNzKyjWIMaSrq2kuYqJRZuikpX4d8+p4qRl1IyIWSFnoRc+hF3YgIQhYQsNg3LqSuupLHUlgkYCVjASsyVmQ7Mh2IdiPlL61JTwYxVyq+PiXcl3JdyXcl3JdyXcl3JdyXclclclclclcmTJkzMZvmmtG/0NSNvr8INglj5CWCWDY+Kf8AGEFASJX7iDXGrp8BJYlScPVnmpDxkSJEiR/hqgDyg8o/OqqJEjciRKtj9/hOemo6ItFbopux+9WhJTXvXIItTW3me08JuyA5IaSF0UcipUhvlvn+Hi7oTDqUlk6JfOmjodmOBJVb+ae+fUxErEiRDIyOY5ifCJduxLs6E4EoShNnc2M5jmNzNwpcU+OprabJsG5GLQ80XDd/Y0NpomtURYiLBsEO0hmpgx8fOUvKXFLilxuEKzIVmRYyLGRkRkRkRkJQTq/oRVJ4fRGXQjLoRc+hFzIy6EZdCMuhudCMuhGXQjLoQz0IehD0IehD0IWELCFhAIXELiF3UU2knbeikild3zB4SeEmx1NjqbBOwnZE7InYSsiQkJ4OU5TejcuhuXQhdEbojdEbohdELoyGT5kyHZfuLCejaRM7pZOJCB2GKsZbNUeUayNN3LiVsyYEOFOfag+lVnCNJwnVq5X4eLuh5iW4ZQU6igpB0maJE8enylwe5GsphyGMnWzYzXpmVBCrunw8M0hvqKSTUNXRKxsNhG3xMRgJEiVfuSr9yl31KXZS4jPYjK6HJ0+DYNi6mx1PCTc6m4QsIW6CGehC76GyIl0LaLsX+CVhKw8DMpl7kGPnyZtJzMJh7GHsYuxi7GLsYvixGIa1O7+hqVlfRKxKxKxKxsGwYvyqrwg8YN3oT5ROZznP8YOXuZR7H2ZuS4jQll+IkkxMTEvxVURER/kQAAAJKCgpJhs7L9zs32LdWxKLL1bjQaG05FTwR5B+hWU5t+gTcKmtBlDelJvv8KKzDC8MW5pUQm0uLKiTRIozTlJijETQ3YmpNMT0a/qG9T6sJLn8ZXxgmhBEkIrCMRiMRiMPYw9ibexJnE5CMSDl7mXuZu5mI3ZvG8T+AyIyIyIjAjwyPDIz6nOThoVO3AiKMh0NvY8IPCCfQT/xAAAkkkkkAc8x/Q5RcS+vzAAAwIwIwI2jaNo2vxoN0nMnMnMnMUU2yETvlFWOJGZGRGRGRGRgZgZgZgMBgMBgMBiMRiMRiMRiMRiMRiMRiMRiEVUoZxWohklSOCkaHu46uX8WyNXhoTOLcKlxYLDphEOFdfw8XdD/ADZuiTwkhuXbBcSjSShBc9ScBzSGJNvCCLgC2AUaRPU+O+fU5jcyLmQvQhXIyiNiP5JJdyXcl3JXMhkMxm+Y4K0+gp3a6vJKyJWNhsNhCxCxCxD8arIZDITcibkbu5yHJ8IGSlV8cEjJTquODk6kYdTkOQjA5DkOUnEnEnAyIyIzGYjcjkhnoQz0IWfQ2PobGKVYXSbj4tw3TY2M2M2Gw2dzZ3Nnc5OpydTk6nJ1OTqbl1Ny6m5G5G4bkbkbkbkbBsG5G5Gx0NjobBsGx0Oy/cSC5wRxYHdCs41nQU0AwTXmRvhabHV5htkDbSgCUwlo0HwkuIvw/F3QsqiXRUTWS73NMQrl04DEKwhLb4JNDjKyhQzK2+aatz9fyqrc+CGSGSGSGSF2QuyF2QuyFyFzcbjcbjcNiZMlZkrMlYlYmTFb6v8AuX9GIxErEOxDfAlYlYh2IdiP4IZDIIdiHYh5IeSHYh2ZDsyHZkOxDsQ7EOxD9CPQRZ2Is7EWEGMyDBjy/gzd/klaqn+5/wBfNSJXRK5K6JXJXJXNxuNxuNxuIXIXIXIXIXZC7IXZC7IXZC7IXZC7IXZC7IXZC7EhWP3OzfYksAiy28Dgo9UidSaM7pu+gVIbhqT4KlE6oSEmXya4VRMfh4u6EwjNZwc9Ir8NVva3CyetRpbDJpIEcZ+aWoYlqUuOE9ZPWT1k9ZPST0s9PFdN2joNPXnREU4u1wg9bPWhJ7MGhoMsTnRDQ9cPXCBLTxKFLnqR6kepHqwmoZlkjNyNy6nJ1OTqeKmzubDYbCWKVH6IAT0HMhkgQIECUSiVclYJWCcCmCmCmCmCmChQlfCWUuBDyEOUcw48KJZT4H/yywpqORCD4D9/wqrSGtw2jyfQz0M9DPQyBwoqo1Z6Gehj5Z5URHm6s6I6HoZ6Gai29mxtu/AiNtRduEdD0M9DPQz0M9DPQz0MaxiUJxvGgscjcrQV4M1mBteeS4T4NqNDxorBbeVryyiL0WzJOmij2f4o3Qso5LuaCHuWgbTS3r4S6Dm+DFqJdOSsfCFL5CMhrr0ieQnP4ZtptNUNbRRr7B7ye8nvJ7ye8nvJ7we8HvB7ye8nvB7we8nvJ7we8nvJ7ye8miCGxrQcj01IkSJEiRIkbiNEBpyhdlQ+f+m8ndErrqSv3Mnc8JPCTwkjwyBAgQIECBAa0trCQ8ZIw/2Y9abt4Afmx8WP5XmxcWIdpJ08APGQy/2Qlt7SUjd3N3c3dzd3N3c3dyt+5W/c59zp1J26krHUlY6krHUhghghgjANIXL/AEchmpblkbojcjfsRuRv+FCuNqVBtQ9LjY8i/Z5F+zyL9nkX7PIv2eRfs8i/Z5F+zyL9nkX7PIv2eRfs8i/Z5F+zyL9nkX7PIv2eRfs8i/Z5F+xxvwuY5Bsk23LdYlLhHL7onpI6Np6olC4UsyFtxUla8h2I40luohzw/Dxd0ToE0stXRqwm7yOPIfHia9Hw0Yl6lJOkXTnAx62o4oanSSb0+efKxE1CqiVdEq6JV0SrolXRKuh2jrqrDROByP6v9DlSue5UKEq6JV0PfrUBNFO5KuiVdEq6FndyPRW48dCVdEq6IAJiqly4jXKsR1DhxgZavrHI/kIEL9yF+5C76kK/cjPcjJqKZY+0RkgggghWRCsiFZEKyIVkQrI2IjCNhsRCyECFjfVfoaG3ho2F8O0lVlHUVpr7Ny7GRYFPjZCttfZOXcdtLrqOvwkNvHVuIT5BvxYNzoZH0Mj6GR9CLn0IuZFzIvEXiLxFzIuZFzIvZF7IuZWuHGftm5m5m5m5m9m9m9nMcxdtUP58ky1tUuhv9DdrRFQ8iVclXEBdKlE+J8yVclXFE6ikuxSk022o7Eq5KuIHfiKm2nIpPJ2JhaipcJwpJVyVclXJVyVclXG1DqeVmdm+x5tvJVJpyqDY23M/iaoCZpKpE04ezFIk0G5/Dpe3KhcYYjaYWsbk9YrqKpUlrbRqGr8OodaeKZSSoeVU/wCNlKKJp1rOhDFR1E6xtcnP4eUl8NSjwKBfbPYz2M9jPYz2M9jGXtTAmmtGvj5R3YabJYPYz2MaCYoabbVbHsZ7GexjXgNtTlesLgexkrJEcpom0jLFyxNrom7q1JSs23WRyvcAphacxtNNLFBUbbcdUN7xVegzcwy1TX4/sNhC7aO6ooTqRsbDYbDYbDYbDYbTabTnI5OcfCuBXasjExsctt1YitXNNxizUc2wrwuIjfAibsoZvFv2DwDe6CYIqepaqS8M13I0w6rqxr2FFfL+hlasa7DEJjQ5TTqiAhaHdryZjN81PBPBPHQnZE7InZG1G1G0bRQlCJ2IWEruM2jaNo2jaNogpRokhdbNtUdEk3HgJYkq6sT3nTtDmmhGj5u0iXaaUpjBBzVNvLgaFeTBqnaY1PT/AODkAStwzKip6f8Aw9P/AIen/wAImhDJJWqj0/8Ah6f/AAW4ZYZ3LeEe0jC+yhLbu6Hp/wDD0/8Ah6f/AA9P/h6f/D0/+Dhf0/4IcQuOs4WDs32IAqNKYkoWSNMuYIXpjcdGhtIyCotEkOTVbr8Yfi7odqWakQQ1OkEXB7aokeqamGsGuu/vKlPDDK+HtSbGRTCdWKFlWkSdSr+PKxFov+FrLcVE4FwFBHiCNq0Zf58vYaS6CFguvq4picjAHUW5Jvo6MhYbRGwjYRuioCokmwZ/o3o3m881PNfjtZOzNjNj6HN0I36EZKHY6NdTew22MbbctviS1yejrhZJE5IEqJ3YfmH4aNhfPn7Hmr/LOknB8VsMUeyk/BMlqk9HTDyJtDGmnKa4FLsdW+pvf5jYljqSsbGbBD4DcNw3DKRHxn+icmrfDBj5rDBI1dEKGtotU9CZ7MYTQXFHj7/KszZwZ3q0+IlQZk5XDP2v+F6M8rMaGvRIREmUspxCcmN7NI3JEidjz18IUyrENu5tJJuNGzQDi+Am1rr+CHKGDeE0KZi+Om0tNdCt8HHFJ2mapEmrUCwHnJtclZvjysRaL8Jq7IdBp1+XOdVbecJrK9pDNv4eIOqYmk/h5ew1J66kXMi5kXMWqqSur3Q+Wza8Joi5kXMi5kXMoqmlCqd1UTupICAgICAhYbBsdSVnUj2EXdyL+5FsabNkP+mVFlwSJW01Yd5iUGcU4v7uKpqhLDmzVnjZuvnz9jzV/l5aG1LzEYKx6oX3sPHEhbcEJW2lYdpjmolRdcUxStopi6NyJXXUlddSWOp4SeEkeGR5ZGfUg85GYr4aULkpIer+/gkSJGShaQvT0jaYljqbl1Ny6nElqjx9/wAMpdSk3j+HXcahTWD13G81nDJY4Hnv7PPf2Kwec9MKJVv+D0Z5WYlLi4ngRHhaCXLSoqSNLac6dghmKVmb7pbNqHgH6EwhPDa0k1S4LT8PQ8mokKRiG4vK0FE9FlRddh9H1UVdFxU0SvNj1X+yIkbRplGdiNN0/jysRaL+CbKpKlfGLMSJXr+xt+TXmq7a1rnTmRmytTKVHsbr+Pl7DkdO5gfUmx9SbH1JsfUaRRkfQ4YhGnDTJyJyJuZNzITOtfcG5kXdiLuxC/YhddCF0chynL1NvcnbuTsxyahS+n7+Kb7k98HBclUS9CI3yImlcND2Etxe1QaabTUNar48/Y81f40GHSnKaLqyqZYGAQ6Y4NcUxCui+seHT4iMvEn7NzoZH0Mj6EL9iHoQ9CHoQEBAj4C1zW684ICEIV+xCv2GqkbbhKBDjThfRzdCN+hG/QjfoM0nquB4+/4okQs1JUTYTJSUp/F4TjT8nvi5+vApxU6LiNE9C/CLhN3/AAPRnlZnZvsRvZualJHKoPqk9XdyKoi5daXhYS5/LQQZ6ofAjqrKKOJpRTf8OHUXU4Io+DJptJfFvUxS5lTPXPWaLLReoQ46L95bY9JaiirOlCqNcVdfmnysRaL+F8bB1BmlF0Jfmo1y0FcafjHfqGQk769fy8vYaS9SGSF2QuyF2M39yyhn9lnEhchc3G4rTqf3JuJXJXJX/CiBGZFrOclLjJqWboi+haFP2QLpvOvzDKpyH/oteKPm695+PP2PNX+HMtHfv8G0O4Ltp0X38vkBKm+z6YtCj7IGzUInRH9k46icCfkSJEiWJfoS/Qlim1ll9lRLEsVCXPccuVvjSVFRXPUrnqS42q4nj7/klhzi1aavaOn4qlaVwKS8Jy6dRrG23QVKM/X8L0Z5WY8qzTF1OSu8znQUZFk84jJN0ox5AaqmmjgVsPs+KnSatpw/xRuk1uEnPqhRYZRSSpzTJ94IyHEPSVYvA+hSy10vsTLdh/hLk1MLbhmKrZ4ZoPIXhXx5WItF/EhzyWelPXo/j8vYbUupS/cpfuUuczmOm50XJ+ytyHcrcqTsE/RXBLwS7LqS7dycE4NjNjNj6EM9CAtM6pt4oTNXqIYLWG9X9Iua5N3X5Q34sb8BDRVWrDUr6fx5+x5q/wATSaJN/oc/cqNsqLsvmvscgUfsUlWstqr7ZMVWpxvON4r81ITExMTExITEglXt9fgLsiSbohzjxEDAQEPgNxEePv8Axoec+kjapyXV/E9GeVmKmh6NpCoqRCiatV1GEjZPKh0S4KCTazgYJVRorEfntt1K40SI/JG2YUVWVKE1aabhJTxEahcJT3aE5JfSGhJ5VkKOqUKbSnErSJDj8uoUCKtUXP48rEWi/i4+LKsu/wDBafLAEnFDhusDW3ba8uFGv5eXsOp0RCxH4TEYDhLSfJZvJu7kGpO/0U9il+5GWRlkZIybiMm4lfsSHKOKdSfCFxLk+SRpoElqe8PeHsBzvUSNS/0eoF9GlopLRPR9DPeCUEIXnD/ZNVyvB6g9QKUtr0WYtpqju3xYc2qzGLueUnlJ5T81sG0YkYkYkOgRwG0bRsdDY6CNM1qYyLoSuuhK/Yl6EP0Ee8R4+/5cdCfD0ej3RUjGdLjhPy9GcBn2WWv7P+J6M8rM7N9k64sCG1U40HjTshpxe7lmrstGurR2GFEeqI0001C41ZZVpM03Cbjh+FfIjlaXAokSHFctZ0lDklAtU33jJhIXBD+dXYToigskjaHRJw3wGEtnk/h8rEWi/ifTU1zKPoWi+WBVWISU6sZf+OUjjR/l5ew1V7kfjiEEcyMojKIyinmiMordFcFblTd8JuK3JdyXcVoWd2fDKFaqToh2ZWa1HtR7Ue1ElHs44mD0iHdJIoauPyOmBOp7UNby9xKUOD0yPSI9IhrZ6SnRDpK4tI6P4gubuJXJXRK6JYliWJyTknJOScjVcIbmTlk5ZKyOnUxNfRDJDJDJDJDIjjao8ff8qInZkobVkqtISmoS+XozjgpPKX9v4nozysxZU3EtDTySrVHGIEnToLIE1CuKdZMpaxpnokqt5SPUgrkVpEZO4japNpNcJ/Dxd0aslRidEKq1wOPJLHZXD7EnW68RBBl+22sSRKbTqLdHVFWqbn4eViLRfxaKWL1bavt1fx+XsOJdTmcyMkCMoWUalCbIjKIyiMoldCSKVn6JYJEiROxKxKxKxKxISCCNMLdKf18JlOqRXZ/oZGwmFs6r7+UjS+uOpQiotOb/AM+PHXPK2+K6USrDX9piV+i384MeN3QUlHVti7L9/EoNMrdqf2RkRkRkRkRkRkRkRkRmQYOhJiPoqYYhiGFokuFkOwh2RDsiHZHJFktUePv/ABrrEFLVO4+m3L+J6M8rMSbJLV0QqUpgq0qB4bYEIU4yt2OCTGjKhVSautx0XAgdOMknZ+LiEnmfxh+LuhGg3S1ukVk4cFGk/dSK8nKihOo2tUaHs5m6tIVVUhBrfWRRQ8N8eViLRfwu2cIU4zbIVU1ip/aKOX4ppYXczcStVfl5ew0l0RCyIWRCyIWRAJJtwkRiTU24QsiFkQEAh+NT+0iPsR9iNu5G3cjZ9SNn1I2fUhZ9SFn1NnwEsQyahi1IazaadhacCXztO6Q3UDdv8Pr5a1VRLKi/bKqUdA0Xx4655W3xViHeVVfsVKdSOT0+YNdSXsv9FpyJXK17tilpbzaa9pEISCShHMUuKXFLilxS4pcUuKXFLilxGadS+2ilxuG4bmMqcTSuhD4COGjmOY5jmLlqjx9/yf0/QK2quqP8XnLVKkLTc5joL3epDRuifwvRnlZnZvsYuXXLihpwKwO1xEpcSpLicKB4FGGjlR5S1ZgeG5Rk6lV1icJZW5HwiN2vwamUtSLZyNLXQlTS45jGKPerqOaLNW/uIXEYU8hkqEwmM+eCYScnx5WItF/A2tkJPd2RO76cq5X9muv4uQTjGhn+xxzNJS65kq3T8fL2G0uvci4i4i8i8mafoBm9SWReRcRd8YDxV9/h5MmbSbSbSbexNvYm3sTb2HuK5jRf7X0MaaZKa4MVDKeDZ/Y/862NU0MUhtnCS4spPMlt6VBYcIhLHx4655W3xEWBlmh7MZycejE00mnKejHNySJbfAW3aoncXov7GNNslt8WMfVUxq/9L7PNDxQ8UPFDxQ8UPFDxQ3djd2N3YhfsNDvf2bux4oeKHig1+pOgkrE8GjPFCfIJ8gnyButY8ff8VKppr0atvA5tIc9EUbtHL8U2mmm01VNcCMRmgxO+VzHIPqko1dPiv4Hozys/ijqByoSUyqm4qnxEUd1muMFxzayuUV6LgLHYtq2YKVlDdDmJsxVe34rGAIEkpVgRKWgmMluxozBX+h6bJeqZWw0yPPa5wOcPSUhvUVJKYcfHlYi0X4U4JweYmk/Omjl6jGvGSGw1WGnasPwtLEtu7/N/ddWyW/x8vYcrr3MvcymUqtBXhpHBCisrkXkXkXkXkXCJ2tJ5L/SLyLyLzlOU5TlOU5TajYjYiByTrATQeqdMapo4pFZHASNFp1MLBihJqLV3L6KQwrR8Fvnx1zytvlLobtXpwnsxCylaj1Vh5PVSelOBxSLyOIeqVIatsjdJqshtSbETYibETYibEbF1Ni6mxdTYupsXU2LqbF1JuFXhzX+E2LqS7LqS7dyfYT7CJU0HPFchESVvokJCYbvEePv+LukSzDXM1cv8nrRkoad0IoxQMZ3/AIPdVbppwGevHrw0KusE0pr+D0Z5WYkpdhXSIdI6pONYG2cEuY/0PDP2SwXNzpJTXSWmTrhakkDTSy/wRNL0f3IqzXrKYa3RDsFSKhMibq5poV2HN0qpLcMkIkGTMm5pRMehh8PlYi0X4I4SYcHuh7oQ9Mu5/iZhJsJew5cEZKbr5eXsNZZHJHI+aj1oTsNwGvV8dxHJHJHJHJHImu0EKn/9yN2RuyN2b2b2b2b2b2b2b2b2bxvDE2y9EpdP7fC1ranbXggmilJaGJEMTT0a+fHXPK2+Vl5iEilsRYqZPmBqJnC+1Y+GNplapy6/0N7N7NzNzNzNzNzNzNzNzNzNzNzHr9PrKvuojczczczczcJw5dHxCGu6qo0bmbjiXFHj7/KdWtLCcsSJZv7/AMfxK2kb1kR7we8CtJOtJH+D0Z5WZ2YnGrsxl5CYh0x1cEqO06le76RWZETcnV7KIlRqXwONcjayHqTQKj/Dxd0PgGkjSg05lVZIVlUyiZyRCieopVrZhB+zTIgrNKv5pbK1BzNISFAv+KlKUpSl6UpSlKUpVFWMzcNEnrGPgvEcFFo8YsIht6CJaohaAZdBKSrtMsWkxtkwdHBFRG50Nw3DcIXELiqDad+ghQ0ULlQhcQuIXELiFxC4yCFxC4hcSriVcSrhaFiGno0P+Py0qt7PHxGF3D6L/Qh8dG15NUJUnfRdRHKLDk8dc8rYUGp32MEG9dfQT1I8N7C4EYXYPqv9fD7j8pOjeywRFpQktEifYSvYlexK9iV7FPYp7FPYp7FPYp7FPYp7GgVQ63oLkGkq/Qp7FPYp7EL2IXsQvYk2QzlMevnbI4pU9RA1NTwYjUHppKVMqo6OuRQWzxg9Av7EadQkJp1UzoVJ7S/s9Cv7PQI9Aj0CPQr+z0CPQI9Cv7PVr+z0C/s9Aj0CPQI9Aj0CPQIcD+hf2O9sn1ZNKFhPRtIronlTjhfAysrdF0O6P2Nc6KAk8FLQlYn2A1LaTjiyxlcBRGg/JEaNxx/Dxd0RibK0CTjSDyj9HlH6GqvPrMgqa0FVoo2jehX4cRIaGySGhQL7J7qe6nup7qe6nuo4ndVmJnEDnfncxGvLqhcCY4we6nupPJJDa0UZ1PdT3U91J8pJq1qnx4Hup7qSq9TndknBi5ysQhlOVVUpUY6ab5hucty8krkrkrksEsEsEiRx6RC5f6NzberNg2DY/EqxGIxGIxGIxClKlDZSmhy71eIvHAeXmoaIaE9aaMhiBLHikdSILKKl2K7uuFlO/wASmxqYuEIohbx41dTG96asliy81CRLY1c6vEfjgLSpQkUJIh2ZDsQ7EOxDsR/Cm05WqEVvQ+f+/wAKbaU2nhiISlKHBPMilzLItDto9ecE1CbamnyAExT51n2+QAUiA4oJdMqnM50+QAaqe46ScuYkUvldRSOrWglSMfmAAAAA4mBv/VHM2ls7N9juk91Em0lLsPpmVZl7b+lCKn0oiCWWliVMg8CFCeqGsH6Qm+1+CHuiDjLKH27EbRlOERMvV0XCUfwkaNmQ1zHhu6sNPl8eViLRfwR/L5ew3J6E4E4E4E4GwbBsGJGJDqNT/Zk8EsEsErIlZErIlZErIlZErIlZErIlZErIlZErErCt2TQ5rjpJK009A/rLVOX4r7y0TmOkk7XX0ClXTU5LGw2Gw2Gw2Gw2ELELELELELELELMxGIVsCu6MRiMXYwdjCYTxg8YNnoNw2qPH3/5XozysxZVMS1Uc16ofSSesGrirrqdzwj9jZ+uGtM6V14cx+WzvEpEOHn8PF3QjIuNkm7zocMiHDZ0e6F6uMtvD155Q1OnuMYmqswlzHWOkYJSU+EhNpMSJKKH955XPK55XPK55XM3rFOi0KW4/UjxKcfBaND0M3rM3rEqg1KW4wUm8SnMnrMnrFbioyp1kyOsyOsyOsyOsRn0Ms7o9RtZPzWTPxcJh7GkknKnBGqlJ1cTD2MBgMBgMHYwGA8INw8INw3CbmTcybmTczczczBwlsZtuR8WYfdA/yPuof5GaakXFmIMGy0R6CAgICPgEBCwhYQsIWELCFhsGwb0b0b0Tuh62aglvwHKoTPkMngng2DYNg2jEjEhIRwqMgoga5C0R7H/Z7H/Z7D/Z7D/YzCiykmp3PYf7PYf7ETeaJb07jLvbRKevc9h/s9h/sVysEtXuK01xN6dx+ntmpT/2ew/2ew/2ew/2ew/2ew/2ew/2ew/2RvGsR4R2b7GpU6wzRIShizhJSN9SjGY6q5tA425ITbhjhKXx/FGrFh0W6aClS8VbLMwjXUlMyqktjVulDY46VK4lwWKjeOlZGiUJnTSPmnvn1ICEIXoR6CLuxCuQr9il2OG5bbY3OrbKZKZOo3Lly/mXES4/nUi1ajYv9GOZLbl/+axVBpyhSrVKNj/38JJdyXdku7JXZK7MjMhmMxmG9JNylobBLAlOVRjc5dWSsbBMtJU6wxRcpNPDHNy05IWZDJufFmMxkOw/c7N9jK18cJIVbFKaIaIkm0ndo18WzJacQjJBmibGqayuv4w/F3Q5p+9COeggLa8t9xbspIhSFb6f6iFPE7CWMnWzFJlsdQgpd0+O+fU3M3M3M3M3M3M3M3M3M3M3M3M3M3M3M3M3M3M3M3MjIjIjIjIjIjIhCEIQgGK8iESUQJw7EKwhWELCFhCwhYQsIWELCFhCwhYQsIWELCFhCwhCBAgQEYNJK5CMEghcvyBIkSJ8Inwid+hO/Q2PobH0Nj6ELPoQs+hCz6EM9CGehDPQhZ9DS2SZdxqO5IdCFn0IW7ELdjwg8IPCDwgwdjB2PCDwgnwiROBOByHIchyHIchyHIchFqItRFiItRGJGJwFv3KG4CWrlgR8dRJqKdkWih8Ikfe81oPVMjnH6Zhb1d0xg30nNoEknPD8GaRSTEr10KRHyEpbXFR8MDWHVnNkq5VWmolopdXhMkSkG6SlMJ3a+O8fUScEMghkEEEeQeKHN0Oboc3Q5uhzdDm6HN0IZ6EL0IXoQIQgQrCByHIchSw5DkJy0lqXdiBJNOxyHIUCgU/0KBQKBQKXdSlxS4pcUu6lLupS4pcUuKXFLiVcSrhlpPV/Qy0nqvolXEq4lXEq4lXGxk2Mmxk2MmxmxlLiEEIIVxSzKWZSzKWFLCFZkKzGIzlpJQmlKHYhWZCsyFZkKzIVmQskLJCyQskLJCELJCyQskMkMkMkLJCyQskZZuZuZuZGWRlkZZGSMknpL5FGz+/4aHQqAlPhoejBRR5ytpENRn8PF3RTLNkw7R4p+jxT9DKM3W+hGnVKzfzSixtcJw4aC8xUIxvqytitjkcjkcjkcjkcjkcitjkcu5y7nLuVsVsVscjkcititipXB0EZqWgjBhKR0OhXB0Oh0OhzR0OhzROUc0c0c0c0c0RsQQQQRkTufQnY+iMkZIyRkjJGSMkZIyRkjJGSMkZIyRkjJGSMkZIyRkjI0GjTYkTloIyc2c2c2c2c2czmczmc/wDickQhEy4zqqiCWlkk3NJCQXOCBjBJ6ums6CLJOhxIYeO4Rtq8KMUGO9pEWabpdL8Yb9TITdMe4iyTly3le6HMSldzdVyYn/FC33KlboYJWPg0xJpFUm06xoKSXJvErKfDhrvqaeJzkZkZkZkZkZkZkZ9Td6m71N08ZPGfjzdzJ3MncydzIupK66krrqSuupK6JXRK6NyJ3RyiTqlRj/R3abJZynL0OU5ehy9Dk6HJ0OToeKHinw8UIIII/g7h/R3C+v8AoeTDJQk+qVGP8/7u1/c7N9jtFQquTxHzFEg7RRVmOPyRuymiDeNQWuio+8Tr2i6ZN7jXROY7WOI54f6pDue1Jpb0Vl8d8+pOROROROWSJ8MnfqTv1J36k7krJTJSzKWZsZSzKXFLiVcSriVd0Jy6E5fDK8leSuJXCCmKs36GwHCpxf5AACQkJCQkJCbRNo2om1dTauptRtRtRtRsRyHIchrEav6J0I1X0chyHIVwVwVuiXdEu6Jd0S7onKJyiXdE5ROUTlE5ROUTlE5ROUTlEq6JV0LgGlXgx7ouN+iVdEq6JV0SrolXRKuiVdEq6JV0SrolXRKuiVdEq6JV0SrolXRKuiconKJyiconKJyiconKJyiVdHYfuNBY5GxXhLKVGukaDA45cwDO9Klk28Ka6CGAMqqySe5/jDVNlKaGr1Q1jR9w4JJJTRDKBS3NbkVH0SI6vpVPceJI/rRmroYmC1aTE9Sr+O4/UlclfsSuSuSEhISEhISEhK4lcSuJXEriVxK4lcSuJXEriVxK43DcJ6WygmUlk3Nw3Dczc+pufU3PqQu+pG76kbvqRu+pG76kc9SOepHJHJAhkjkiRIECJiMQpUL/AEKdC30YCFiFjAYCFiFiFiFiFiFiFkQsiFkQsiFYhWIViFYhWIViFZEKyIVkQrDIylV+yJkwhWIViFYhWIViFYhWIViFYhWIX/BB2v7iwrtIQaklHxcUBYDRNor8A1TRSKm0nn/7EadACWS2nj8F6qBsmQmlksG1Lmjwb9ng37Fk5s6SJRNdAy0DrMqpeG+O+fUoKfIkSxLEsS/kBkMhmNo2jYJYJWRKyJWJWJWNhsNgptJM29EhpRThfoTktkshZkLM3CBAiRIkSBAhkgQyQIECBAgQIErJKySsj9R/Q/UX0TuSSSTuSskrJKz0J36E79CcMnDJwycMnDJwycMnDJwycMnBOGTgnBOCelMlCsuF1/Qcpw00zkcjkcjkcjkcv+Ptf3Gh0TDTGoaMlbTrpwDyGoltx8MhXCctvCEwDlqkll/knojH0RofM1AW6j8O8fUh2IdiHYh2I/5tKMKXcP8AR2orSwvnmcyMojKIyiMojKIyiMo3I3I2CMojKIwIwIyjmiconKJyico3I3IbicX9DRU4r6JXJXJXJXJXJ3J3J3J3J3J3ZO7J3ZO7N7N43jeIXELiFxC4heQvIXkoocnRcRX0lSjj/pJn8fVFRDEMQxDEO4h3EO5DuQ7kO5DuyHdkO5DuQ7sh3ZDuyHdnYfudm+yWaE6Iao1Og3NtzNz8JkrmTrFmmpXMVgDQSbbf4PLGtXMlu9EKTzSdyoVbpsTfqGI60VLyRbGhbuCrMyO3vDoTJysmmSJle0qHE1Q2tn20ptOKHBX/AFMJNph7GHsYexhMBg+BISE/IBIS9SXqS+LJkyZRlGUYQqpn2zWZe4JRlGRm6TcJuE3CbhNw2s2sm1m1m1m1m1nOc5znOc5znOc5znOb2aE61+jUHWn0ReyL2ReReReyL2ReyL2ReyL2ReyL2ReyL2ReyLmRcyLmRcyLmRczczczczczmNzG6rfuC4lfYRuZFzIuZFzIuZFzIuMhkMncyOp4GeBkLupC7qQu6kLupuG4bmbmRlkZZGWRlnY/udmGEVCKmdqXM2ExTmkiTRT3G235vKDg2q8BIjrbbJydcr8Ic0Zic0JcK/BZZEJAXETmS5rOssY9C1edyFqnCUAtH8XvBNXqX2IkVHxURNcVaTwaT3E33E9yN0GBzVMB4Zptjlt3O4/UWw5DkK4K4K4K4K4K4K4K2XUr4yv8lPCKqb9kNVHwf4Srkq5KuSrkooUKFChQoUKFMFMFMFMFMFMFMFMFMFMELBDgav6I8DVfRGBGBGBGBGBGBGBGBGBGBGBGBGBFiMCMCMCMCMBgMBgMBgMRiMRiI3r5CIsJHVH6I2MRiMRiMRiI2MRiMRiMRiMRiMRiI2IECBAgdh+/x7gUm0+WrSH+hEWtiRo9Wnwka/BR2m40zrV+CNhV5uE0TsQDh9WaLa+yau23oHT4yTSquA4P0lJrbRJfUuxJISaZVVZaNHxHS5V3ODJcGoIZRAYqpG07SlBUV2o4Gp8dZO5/UjBCsQiEQiEQsQsQsQrEWEWEWGAwEWMixmBmBmBkWMixkS2NEkLDk9xBPppdDgYGYGYGYGYGYGYGYGYGYGYGYGYGYGYGYGYGYGYGbhuG4bn4ACHwEAha2r+hD1uH0Q9CHoQ9CHoQ9CHoQ9CHoQt0ELdBC3QbH0Nj6Gx9DZ0Gx9DY+hsfQ2M2MlZkrMlZjUaydTqdSdyck/aXV4jOout/0dVtGqZLuS7sl3ZK7Jd2SuyVyV2ZCV2KHA2Gw2GwlYlYlYlYlYlYlYaXYfcSbaS1dDz9ehcaW05U41HuQ2yB0EZdYVAyumhgS0pfGPmmqnAT4rXiqNZSEhTOVHS2RgiHce2qEk+sW1F1ECpanS0lIskqMilKi2erKUNynGVNaJxqgjJRawqlHCNI+O+fU3CMiMiMiMiMiMiMiMiMiMiMiMiMjmOY5jmOY5jmIANLi2iNWmqvzQd2m3w4I5icicicicicicicicicicicicicicicicicicicicicicicicicicicicichqiYl/Q1BMSvonInInInInInInInInInInInInInInInInI5jmOY5jmOYhuDJWZKzJWZKzJWJWElrT7MUGRqj81JMGuCaMlZkrMlZmAlYlcbhsZCzI2ZHJAhkhkhkhkhkhkhn5pIRj9zs32M+p1hDo0er/oeSfobKDRtCSjUPh+KN9b9CluWjH6JdG3r5pSIpkbwipyHoUI7k6VBazcgbr2qPU2aSEF1HvHPf4aHZ/U2Gw2Gw2GwhYhYhZkLMhZkLMhYhYhYhYhZkLMhZkAw29EkKohrJw+ZQ06QX0OZty2+LIZNw3CGSBAgQyQyQyQyQz/KAAABEjkjkjkjkjkjZimqvH6FJEPVfRGz6EbM2PobH0Nj6Gxmxmxk4f8Azptk04a4ojYfT/QuANu+hGxENapkq5KuSrkq6JV0SrolXRC6IXRC5C5C5C5C5AgQyQz0Nj6HYfuNhHI7LUQaPWHTuG2pIiEJBQo1hVF0i+tNTiRBlyLmprF1+UNzYToRcwxXqVCaJokwkKRSbsVqObsLjg3MqppyfY0DuohtXSbuvx3z6krIlZEOyK2JwicInCJwTg5HIpYpYpb8NXCIhObV0G2Q5zuS2nwTRf8AZK5K5K5K5K5kGNDfF/QxIT4r6MhkMhkMhkMhkFkJM5kq8lXkq4lXEq4lXEoJQSriVcUuKCgoKWFLCgUuKXFLznOck00uLaMTEb3+kwje1EPAh2kO0h2EWCAbBs+BuG4VuithWwrYVFRW/odh+4qQejaQk2wV0VcqtuVxcIyJtausRLH6+JHm0qnBpiWZpQWU6abTmjhsTaZP8DBpu69PzUAiVusUu4yVSFtkG4jr8q2lKW3pynqmeuZ6tnq2erZ6s9SeoPUHqD1H4whCCe4QE0iz6kLTeOvcmU2ZKxKzJWZDsyHZkOzIdmQ7FVw7Eu3Yl27Eu3Yl27D12mkqNmS7LoS7LoS7LoThGxGxGxGxGxGxGxE4RsRsRsRsRsRsRsRsRsRJQWr+iCgtV9GxGxGxGxdDauhtXQlZdCVl0JWXQnZdCeCeCeCeCeCeCf41T8xpLnZHhB4QbnQ3OhudDcIXELiFxC4hcQz1IZ6kMk3fBUyy8ZjuJOguo0OHNsz17Pfj3492Pdj2Q9kPaz2o9qPbvh3sh7Ae4CNIahxmd42EclDq3ZzI5jTQdqCbDRzSo864vTbuGlOfhdrDCWXPi3v+aUgy1EnR7jLDl7jOWuvyxUpbH2/L7609aesPWHrmeuZ65nrmevZ6Nno2eW/lkc1YsojN+VUbBLBLBLBKyJWRKyJWNhJT0/Rmw2Gw2GwgICIjYxGL4mIxGIxGIxmHsYTCM0SrX6GqlWn0YSbSbSbSbSbSbSbSbSbSbSbSbSbSbSbSbSbSbSbSbRlWXhIm0m0mwmwm0mwmwmwmwmwpY2FLFLEKwzqZHK+YTxGeIz0jPWM9Yz1rPXs9Oz156v8AGb3GqkNDaW//AIUlWX1JXRK5LBL8AsRiMRiMBgJWZKzJWZKzE0ovo8IJEibETYibF0JsdCbHQl2dCXb0JdvQkziSbaP8MlGUJQlCQn2E+wn2E3OpNj6k2sm1k2smxk2Mm1k2s2s2s2s2s0CZl/RqEzK+ibWTaybWTaybWTaybWTaybWTaybWTazazazaybWTaybxuG4bhCsp/wAL5CnsSvYlWdSVZ1JVnUpZ1JwupyE4E4EhTYRYiHgjAi5dCLl0/m7X9/8Aho3P1+azGYzGQyIhdELolXQ4fEhX7kK/cjL6kZfUjLIyyHdkO7IdyHch37EO/Yh37EO66EO6NyOQ5CHgh4IwJ1bfpmxGxGxFbLqVsithUVFRX+AnoKGEYRjwlX9EeMqvopeQryFeUvKXlLyl5S8peUvKXkK8hGEYRhGEaGhhfHmv8L48nwrYVsK2FbCtkVsjYjkOQ5DkNyNyNy6EO5Dv2IdyHch3Id2RlkZZGWbmcxAhEIjA7D9/+F2H4lAuE9YPSD0g9+j26Pdo9W/s9WPVj1Y9EPRD0A9APSD0w9EPRD1Q9YPWD0g9EPRj0I92j3aPdo92j3aPco96v7IeohNJSjPWj0o9KPSj0I9CPQj0Y9GPTD0w9MPTD0w9MPTD0w9MPTD0w9MH6Q4IC9IcED0w9MPTD0w9MPTD0w9MPTD0w9MPTD0w9MPTD0w9MPTD0w9MPTBaYCNFT0w9MPTD0w9MPRD0Y9CPQj0I9KPSj0o9aPWj3qPfo9+v7Pfo98j3yPRD0Q9GPTj0o9KPRP7PVP7PRP7PRj0IdGfioPj/AOFZCrIj289vPbz289vPbz289vPbz289vPbz289vPbz289vPbz289vPbz289vPbz289vPbz289vPbz289vPbz289vPbz289vPbz289vPbz289vPbz289vPbz289vPbz289vPbz289vPbz289vPbz289vPbz289vPbz289vPbz289vPbz289vPbz289vPbz289vPbz289vPbz289vPbz289vPbz289vPbz289vPbz289vPbz289vPbz289vPbz289vPbz289vFkKsj/8AmJ///gADAP/Z"; // terrain complet (ratio ~1100x704)
const MYBASKET_LOGO_URL = "data:image/jpeg;base64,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";
async function uploadBase64Image(base64: string, folder = "schemas") {
  if (!base64.startsWith("data:image")) return base64;

  const supabase = createClient();

  const res = await fetch(base64);
  const blob = await res.blob();

  const fileName = `${folder}/${Date.now()}-${Math.random()
    .toString(36)
    .slice(2)}.png`;
const {
  data: { user },
} = await supabase.auth.getUser();

console.log("USER =", user);

  const { error } = await supabase.storage
  .from("exercise-schemas")
  .upload(fileName, blob, {
    contentType: "image/png",
    upsert: false,
  });

  if (error) throw error;

  const { data } = supabase.storage
    .from("exercise-schemas")
    .getPublicUrl(fileName);

  return data.publicUrl;
}
export default function PlaquetteClient() {
  const supabase = createClient();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const trajectoryLayerRef = useRef<HTMLCanvasElement | null>(null);
  const demiImgRef = useRef<HTMLImageElement | null>(null);
  const fullImgRef = useRef<HTMLImageElement | null>(null);
  const RETURN_KEY = "mb_plaquette_return_to";
const RESULT_KEY = "mybasket_plaquette_result";
const EDIT_INDEX_KEY = "mybasket_edit_schema_index";
const EDIT_EXERCISE_ID_KEY = "mybasket_edit_exercise_id";

  const readyRef = useRef({
    demi: false,
    full: false,
  });

  // ----------------------- Modèle -----------------------
  type Pt = { x: number; y: number };
  type Player = { id: string; x: number; y: number; label: string; team: 'att' | 'def'; shape: 'circle' | 'square'; coach?: boolean; rotation?: number; name?: string; color?: string; size?: number; photo?: string; hasBall?: boolean; ballCount?: number; linkedPlayerId?: string; linkedPlayerName?: string; linkedTeamId?: string; linkedTeamName?: string };
  type Obj = { id: string; x: number; y: number; kind: string; ballCount?: number; infiniteBalls?: boolean; collectsShots?: boolean; text?: string; rotation?: number; size?: number; scaleX?: number; scaleY?: number; points?: Pt[]; color?: string; sourcePlayerId?: string; targetPlayerId?: string };
  type Line = { returnPlayerId?: string; sourceMachineId?: string; targetMachineId?: string; returnMachineId?: string; id: string; action: string; from: Pt; to: Pt; ctrls?: Pt[]; ctrl?: Pt; points?: Pt[]; rotation?: number; color?: string; target?: 'basket'; targetBasketId?: string; sourcePlayerId?: string; targetPlayerId?: string; order?: number; startMode?: 'withPrevious' | 'afterPrevious'; duration?: number; targetMode?: 'player' | 'playerCurrentPoint'; createdTargetPoint?: Pt };
  type ActSched = { line: Line; start: number; dur: number; end: number };
  type Sched = { idx: number; start: number; span: number; end: number; actSched: ActSched[] };
  type Phase = DrawingOptionPhase & { photoImported?: boolean; players: Player[]; objects: Obj[]; lines: Line[]; notes: string; duration?: number; startMode?: 'withPrevious' | 'afterPrevious' };
  type Tool =
    | { kind: 'none' }
    | { kind: 'player'; label: string; team: 'att' | 'def'; shape: 'circle' | 'square'; coach?: boolean }
    | { kind: 'action'; action: string }
    | { kind: 'object'; obj: string };
  type Sel = { type: 'player' | 'object' | 'line'; id: string } | null;
  type SelItem = { type: 'player' | 'object' | 'line'; id: string };
  type BallEvent = { returnPlayerId?:string; src:string|null; target:string|null; shoot:boolean; wStart:number; wEnd:number; from?:Pt; to?:Pt; tMode?:'player'|'playerCurrentPoint'; createdPt?:Pt; basketPt?:Pt; machineFrom?:Pt; machineTarget?:Pt; returnMachineId?:string; returnPt?:Pt };
  type TeamPlayer = { id: string; name: string; number?: string; photo?: string; position?: string; teamId: string; teamName: string; color?: string };

  // Données mockées — remplacer ensuite par un fetch Supabase (voir loadTeamPlayers)
  const MOCK_TEAM_PLAYERS: TeamPlayer[] = [];

  const emptyPhase = (): Phase => ({ players: [], objects: [], lines: [], notes: '', duration: 1.5, startMode: 'afterPrevious' });
const resetPlaquette = () => {
  drawingSessionStorage.removeItem("mybasket_plaquette_load");
  localStorage.removeItem("mybasket_plaquette_result");
  localStorage.removeItem("mybasket_plaquette_mode");
  localStorage.removeItem("mybasket_plaquette_return");
  drawingSessionStorage.removeItem("mb_plaquette_return_to");
  drawingSessionStorage.removeItem("mybasket_edit_exercise_id");
  drawingSessionStorage.removeItem("mybasket_edit_schema_index");
  drawingSessionStorage.removeItem("mybasket_scouting_pending");

  setActiveOptionId(null); activeOptionRef.current = null; setOptionFormOpen(false);
  ++drawingLoadTokenRef.current;
  setOpenedLibraryExercise(null);
  setOpenedLibrarySystemId(null);
  setLibrarySchemaImage(null);
  setTitle("Nouveau play");
  setPhases([emptyPhase()]);
  setCurrent(0);
  setCourtType("half");
  setCourtStyle(DEFAULT_COURT_STYLE);
  courtStyleRef.current = DEFAULT_COURT_STYLE;
  courtTextureRef.current = { half: null, full: null };
  setSelection([]);
  setPast([]);
  setFuture([]);
};
  const [scoutingEditor, setScoutingEditor] = useState(false);
  const [scoutingReady, setScoutingReady] = useState(false);
  const [scoutingSaving, setScoutingSaving] = useState(false);
  const scoutingTransferId = useRef("");
  const scoutingBackground = useRef<HTMLImageElement | null>(null);
  const scoutingBackgroundUrl = useRef<string | undefined>(undefined);
  const [phases, setPhases] = useState<Phase[]>([emptyPhase()]);
  const [current, setCurrent] = useState(0);
  const [activeOptionId, setActiveOptionId] = useState<string | null>(null);
  const activeOptionRef = useRef<string | null>(null);
  const drawingLoadTokenRef = useRef(0);
  const playbackQueueRef = useRef<number[][]>([]);
  const playbackModeRef = useRef<'all' | 'option' | null>(null);
  const [optionName, setOptionName] = useState('');
  const [drawingLibraryOpen, setDrawingLibraryOpen] = useState(true);
  const [optionFormOpen, setOptionFormOpen] = useState(false);
  const [videoOptionsMode, setVideoOptionsMode] = useState<'selected' | 'all'>('all');
  const recordingOptionLabel = useRef('');
  const options = drawingOptions(phases);
  const selectedOption = options.find(option => option.id === (phases[current]?.option?.id || activeOptionId)) || options[0];
  const visiblePhaseIndices = drawingPath(phases, selectedOption?.id);
  const visiblePhaseNumber = Math.max(1, visiblePhaseIndices.indexOf(current) + 1);

  const [courtType, setCourtType] = useState<'half' | 'full'>('half');
  const [editorMode, setEditorMode] = useState<'draw' | 'animate'>('draw');
  const [notesOpen, setNotesOpen] = useState(false);
  const [draggedActionId, setDraggedActionId] = useState<string | null>(null);
  const [courtStyle, setCourtStyle] = useState<CourtStyle>(DEFAULT_COURT_STYLE);
  const [courtStyleOpen, setCourtStyleOpen] = useState(false);
  const [phaseCourtThumbnailUrl, setPhaseCourtThumbnailUrl] = useState(MYBASKET_DEMI_URL);
  const [courtBranding, setCourtBranding] = useState<CourtBranding>(DEFAULT_COURT_BRANDING);
  const [courtBrandingOpen, setCourtBrandingOpen] = useState(false);
  const [savedCourtPresets, setSavedCourtPresets] = useState<SavedCourtPreset[]>([]);
  const [savedCourtPresetsLoading, setSavedCourtPresetsLoading] = useState(false);
  const [selectedCourtPresetId, setSelectedCourtPresetId] = useState<string | null>(null);
  const courtPresetOwner = useRef<string | null>(null);
  const [courtPresetSaving, setCourtPresetSaving] = useState(false);
  const [courtPresetStatus, setCourtPresetStatus] = useState('');
  const [playerBaseColors, setPlayerBaseColors] = useState<PlayerBaseColors>({ attacker: '#D4A24C', defender: '#D62828' });
  const playerBaseColorsRef = useRef<PlayerBaseColors>({ attacker: '#D4A24C', defender: '#D62828' });
  const courtBrandingRef = useRef<CourtBranding>(DEFAULT_COURT_BRANDING);
  const courtBrandingLogoRef = useRef<HTMLImageElement | null>(null);
  const courtStyleRef = useRef<CourtStyle>(DEFAULT_COURT_STYLE);
  const courtFloorImages = useRef(new Map<CourtFloorPattern, HTMLImageElement>());
  const courtArtworkImages = useRef(new Map<string, HTMLImageElement>());
  const courtTextureRef = useRef<Record<'half' | 'full', { key: string; canvas: CanvasImageSource } | null>>({
    half: null,
    full: null,
  });

  useEffect(() => {
    try {
      const raw = localStorage.getItem('mybasket_player_base_colors');
      if (raw) {
        const parsed = JSON.parse(raw);
        const next = {
          attacker: typeof parsed?.attacker === 'string' ? parsed.attacker : '#D4A24C',
          defender: typeof parsed?.defender === 'string' ? parsed.defender : '#D62828',
        };
        playerBaseColorsRef.current = next;
        setPlayerBaseColors(next);
      }
    } catch {}
  }, []);

  const updatePlayerBaseColors = (next: PlayerBaseColors, applyExisting = false) => {
    playerBaseColorsRef.current = next;
    setPlayerBaseColors(next);
    try { localStorage.setItem('mybasket_player_base_colors', JSON.stringify(next)); } catch {}
    if (applyExisting) {
      pushHistory();
      setPhases((items) => items.map((ph) => ({
        ...ph,
        players: ph.players.map((pl) => pl.coach ? pl : { ...pl, color: pl.team === 'def' ? next.defender : next.attacker }),
      })));
    }
  };

  const readSavedCourtPreset = (item: {
    id: unknown; name?: string; style?: unknown; branding?: unknown;
    player_colors?: Partial<PlayerBaseColors>; created_at?: string;
  }): SavedCourtPreset => {
    const storedStyle = item.style as { courtType?: unknown; preview?: unknown } | null | undefined;
    return {
      id: String(item.id),
      name: item.name?.trim().slice(0, 40) || 'Terrain personnalisé',
      style: normalizeCourtStyle(storedStyle),
      branding: normalizeCourtBranding(item.branding),
      playerColors: {
        attacker: item.player_colors?.attacker || '#D4A24C',
        defender: item.player_colors?.defender || '#D62828',
      },
      courtType: storedStyle?.courtType === 'half' || storedStyle?.courtType === 'full' ? storedStyle.courtType : undefined,
      preview: typeof storedStyle?.preview === 'string' && /^data:image\/(webp|png);base64,/.test(storedStyle.preview)
        ? storedStyle.preview : undefined,
      createdAt: item.created_at ? new Date(item.created_at).getTime() : Date.now(),
    };
  };

  useEffect(() => {
    let loadTimer: number | undefined;
    let request: AbortController | undefined;

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event: string, session: { user: { id: string } } | null) => {
      const owner = session?.user.id ?? null;
      if (owner === courtPresetOwner.current) return;
      courtPresetOwner.current = owner;
      window.clearTimeout(loadTimer);
      request?.abort();
      setSavedCourtPresets([]);
      setSelectedCourtPresetId(null);
      setCourtPresetStatus('');
      setSavedCourtPresetsLoading(Boolean(owner));
      if (!owner) return;

      const controller = new AbortController();
      request = controller;
      // Run the database request after the auth callback releases its lock.
      loadTimer = window.setTimeout(async () => {
        try {
          const { data, error } = await supabase
            .from('plaquette_court_presets')
            .select('id, name, style, branding, player_colors, created_at')
            .eq('user_id', owner)
            .order('created_at', { ascending: false })
            .abortSignal(controller.signal);
          if (controller.signal.aborted) return;
          if (error) throw error;
          const presets = (Array.isArray(data) ? data : []).map(readSavedCourtPreset);
          setSavedCourtPresets(current => [
            ...current,
            ...presets.filter(preset => !current.some(item => item.id === preset.id)),
          ]);
        } catch (error) {
          if (!controller.signal.aborted) {
            console.warn('Chargement des terrains personnels impossible :', error);
            setCourtPresetStatus('Impossible de charger tes terrains. Recharge la page pour réessayer.');
          }
        } finally {
          if (!controller.signal.aborted) setSavedCourtPresetsLoading(false);
        }
      }, 0);
    });
    return () => {
      window.clearTimeout(loadTimer);
      request?.abort();
      courtPresetOwner.current = null;
      subscription.unsubscribe();
    };
  }, [supabase]);

  const saveCurrentCourtPreset = async (existing?: SavedCourtPreset) => {
    if (courtPresetSaving) return;
    const ownerAtStart = courtPresetOwner.current;
    const proposed = window.prompt(existing ? 'Nom du terrain à mettre à jour' : 'Nom du terrain à sauvegarder',
      existing?.name ?? `Mon terrain ${savedCourtPresets.length + 1}`);
    const name = proposed?.trim();
    if (!name) return;

    const format = courtRef.current;
    const style = normalizeCourtStyle(courtStyleRef.current);
    const branding = normalizeCourtBranding(courtBrandingRef.current);
    const playerColors = { ...playerBaseColorsRef.current };
    const preview = captureCourtPresetPreview(format);

    setCourtPresetSaving(true);
    setCourtPresetStatus('');
    const slowSave = window.setTimeout(() => {
      if (courtPresetOwner.current === ownerAtStart) {
        setCourtPresetStatus('L’enregistrement sur ton compte prend plus de temps que prévu…');
      }
    }, 5000);
    try {
      const { data: { session }, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      const user = session?.user;
      if (!user) {
        setCourtPresetStatus('Connecte-toi à MyBasket pour sauvegarder ton terrain.');
        return;
      }

      if (courtPresetOwner.current !== ownerAtStart || (existing && user.id !== ownerAtStart)) return;
      const row = {
        user_id: user.id,
        name: name.slice(0, 40),
        style: { ...style, courtType: format, preview },
        branding,
        player_colors: playerColors,
      };
      const table = supabase.from('plaquette_court_presets');
      const write = existing
        ? table.update({ name: row.name, style: row.style, branding: row.branding, player_colors: row.player_colors })
          .eq('id', existing.id).eq('user_id', user.id)
        : table.insert(row);
      const { data, error } = await write.select('id, created_at').single();

      if (error) throw error;
      if (courtPresetOwner.current !== ownerAtStart) return;
      const preset = readSavedCourtPreset({ ...row, ...data });
      setSavedCourtPresets(items => existing
        ? items.map(item => item.id === preset.id ? preset : item)
        : [preset, ...items.filter(item => item.id !== preset.id)]);
      setSelectedCourtPresetId(preset.id);
      setCourtPresetStatus(existing ? `« ${preset.name} » mis à jour.` : `« ${preset.name} » sauvegardé.`);
    } catch (error) {
      console.warn('Sauvegarde du terrain en base impossible :', error);
      if (courtPresetOwner.current === ownerAtStart) {
        setCourtPresetStatus(existing ? 'Impossible de mettre à jour ce terrain.' : 'Impossible de sauvegarder ce terrain sur ton compte.');
      }
    } finally {
      window.clearTimeout(slowSave);
      setCourtPresetSaving(false);
    }
  };

  const applyCourtBranding = (value: unknown) => {
    const next = normalizeCourtBranding(value);
    courtBrandingRef.current = next;
    courtTextureRef.current = { half: null, full: null };
    setCourtBranding(next);
    if (next.logoDataUrl) {
      const logo = new Image();
      courtBrandingLogoRef.current = logo;
      logo.onload = () => {
        if (courtBrandingLogoRef.current !== logo) return;
        courtTextureRef.current = { half: null, full: null };
        refreshPhaseCourtThumbnail();
        render();
      };
      logo.src = next.logoDataUrl;
    } else {
      courtBrandingLogoRef.current = null;
    }
  };

  useEffect(() => {
    if (typeof FontFace === 'undefined') return;
    let cancelled = false;
    Promise.allSettled(BUILTIN_COURT_FONTS.map(async (font) => {
      if (!font.url) return;
      const face = new FontFace(font.family, `url("${font.url}")`);
      const loaded = await face.load();
      if (!cancelled) document.fonts.add(loaded);
    })).then(() => {
      if (cancelled) return;
      courtTextureRef.current = { half: null, full: null };
      render();
      refreshPhaseCourtThumbnail();
    });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    const dataUrl = courtBranding.customFontDataUrl;
    if (!dataUrl || typeof FontFace === 'undefined') return;
    let cancelled = false;
    const face = new FontFace('MyBasketCourtCustomFont', `url(${dataUrl})`);
    face.load().then((loaded) => {
      if (cancelled) return;
      document.fonts.add(loaded);
      courtTextureRef.current = { half: null, full: null };
      render();
      refreshPhaseCourtThumbnail();
    }).catch((error) => console.warn('Police locale terrain non chargée :', error));
    return () => { cancelled = true; document.fonts.delete(face); };
  }, [courtBranding.customFontDataUrl]);

  const applyCourtStyle = (value: unknown) => {
    const next = normalizeCourtStyle(value);
    courtStyleRef.current = next;
    courtTextureRef.current = { half: null, full: null };
    setCourtStyle(next);
  };

  const loadSavedCourtPreset = (preset: SavedCourtPreset) => {
    if (preset.courtType) {
      courtRef.current = preset.courtType;
      setCourtType(preset.courtType);
    }
    applyCourtStyle(preset.style);
    applyCourtBranding(preset.branding);
    updatePlayerBaseColors(preset.playerColors);
    setSelectedCourtPresetId(preset.id);
    setCourtPresetStatus(`« ${preset.name} » chargé.`);
  };

  const deleteSavedCourtPreset = async (id: string) => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const { error } = await supabase
        .from('plaquette_court_presets')
        .delete()
        .eq('id', id)
        .eq('user_id', user.id);
      if (error) throw error;
      setSavedCourtPresets((currentItems) => currentItems.filter((preset) => preset.id !== id));
      setSelectedCourtPresetId(selected => selected === id ? null : selected);
    } catch (error) {
      console.warn('Suppression du terrain personnel impossible :', error);
      alert('Impossible de supprimer ce terrain pour le moment.');
    }
  };

  const resetCourtAppearance = () => {
    setSelectedCourtPresetId(null);
    applyCourtStyle(DEFAULT_COURT_STYLE);
    applyCourtBranding(DEFAULT_COURT_BRANDING);
  };

  const setCourtStyleField = (key: CourtColorField, value: string) => {
    const next = normalizeCourtStyle({ ...courtStyleRef.current, artwork: undefined, [key]: value });
    courtStyleRef.current = next;
    courtTextureRef.current = { half: null, full: null };
    setCourtStyle(next);
  };

  const pickCourtColor = async (key: CourtColorField) => {
    try {
      const EyeDropperCtor = (window as any).EyeDropper;
      if (EyeDropperCtor) {
        const picker = new EyeDropperCtor();
        const result = await picker.open();
        if (result?.sRGBHex) setCourtStyleField(key, result.sRGBHex);
        return;
      }

      // Repli Safari / navigateurs sans EyeDropper API :
      // on ouvre le sélecteur de couleur natif lié au même réglage.
      const input = document.getElementById(`court-color-${key}`) as HTMLInputElement | null;
      if (!input) return;
      if (typeof (input as any).showPicker === 'function') (input as any).showPicker();
      else input.click();
    } catch (error) {
      // L'utilisateur peut fermer la pipette avec Echap : ce n'est pas une erreur.
      if ((error as any)?.name !== 'AbortError') {
        console.warn('Pipette couleur indisponible :', error);
      }
    }
  };


useEffect(() => {
  const loadFromSource = async (previewSystemId?: string, previewSystem?: Awaited<ReturnType<typeof getSystem>>, playbookOnly=false) => {
    const loadToken = ++drawingLoadTokenRef.current;
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.has("scoutingEditor")) return;
      if (parseShootingGridDrawing(params) && !previewSystemId && !previewSystem) return;
      const explicitExerciseReturn=params.get("return")==="exercise";
      const explicitSystemReturn=params.get("return")==="systeme";
      setExoInsertMode(explicitExerciseReturn||explicitSystemReturn||!!drawingSessionStorage.getItem(RETURN_KEY));
      setShootingGridPending(!explicitExerciseReturn&&!explicitSystemReturn&&!!drawingSessionStorage.getItem("mybasket_shooting_grid_pending"));
      setScoutingPending(!explicitExerciseReturn&&!explicitSystemReturn&&!!drawingSessionStorage.getItem("mybasket_scouting_pending"));

      const plaquetteType = params.get("type") || "exercise";

      const editIndexRaw = drawingSessionStorage.getItem(EDIT_INDEX_KEY);
      const parsedEditIndex =
        editIndexRaw !== null && editIndexRaw !== ""
          ? Number(editIndexRaw)
          : null;
      const editIndex =
        parsedEditIndex !== null && Number.isFinite(parsedEditIndex)
          ? parsedEditIndex
          : null;

      let schemaData: any = null;

      if (plaquetteType === "systeme" || previewSystemId) {
        const systemeId =
          previewSystemId || drawingSessionStorage.getItem("mybasket_edit_systeme_id");

        if (systemeId) {
          const systeme = previewSystem ?? await getSystem(systemeId);
          if (loadToken !== drawingLoadTokenRef.current) return;
          const sourceIndex = previewSystemId ? 0 : editIndex ?? 0;
          const preview = systeme ? resolveSystemDrawingPreview(systeme, sourceIndex) : null;
          schemaData = preview?.schema ?? null;
          if (!schemaData && previewSystemId) {
            if (preview?.image) {
              setTitle(systeme?.title || "Système");
              setLibrarySchemaImage(preview.image);
            } else {
              showHint('Ce système ne contient aucun schéma.');
            }
            return;
          }

          if (schemaData && previewSystemId) {
            // Depuis la bibliothèque, on charge le système dans l’éditeur courant
            // sans navigation vers la fiche /systemes/creer.
            // On conserve son id afin de pouvoir enregistrer directement les modifications.
            stopAnim();
            activeOptionRef.current = null;
            setActiveOptionId(null);
            setOptionFormOpen(false);
            setEditorMode('draw');
            if (!playbookOnly) setOpenedLibrarySystemId(systemeId);
            schemaData = {
              ...schemaData,
              title: (systeme as any)?.title || schemaData.title,
              current: 0,
            };
          }
        }
      } else {
        // L'édition d'un schéma d'exercice conserve son comportement historique :
        // elle nécessite un index explicite.
        if (editIndex === null) return;

        const exerciseId = drawingSessionStorage.getItem(EDIT_EXERCISE_ID_KEY);

        if (exerciseId) {
          const exercise = await getExercise(exerciseId);
          schemaData = (exercise as any)?.schemaDataList?.[editIndex];
        }
      }

      if (!schemaData || loadToken !== drawingLoadTokenRef.current) {
        return;
      }

      // Un système ouvert depuis la bibliothèque remplace réellement le contenu
      // courant de Dessin : aucune sélection / pile undo de l'ancien play ne fuit.
      setSelection([]);
      selectionRef.current = [];
      setPast([]);
      setFuture([]);

      if (schemaData.title) {
        setTitle(schemaData.title);
      }

      if (schemaData.phases) {
        const linked = linkImportedDrawingPhases(schemaData.phases as Phase[]);
        setPhases(linked);
        phasesRef.current = linked;
      }

      if (schemaData.sheet) {
        setSheet(schemaData.sheet);
      }

      if (schemaData.courtStyle) {
        applyCourtStyle(schemaData.courtStyle);
      }
      if (schemaData.courtBranding) {
        applyCourtBranding(schemaData.courtBranding);
      }

      if (typeof schemaData.current === "number") {
        setCurrent(schemaData.current);
        currentRef.current = schemaData.current;
      }

      if (
        schemaData.courtType === "half" ||
        schemaData.courtType === "full"
      ) {
        setCourtType(schemaData.courtType);
        courtRef.current = schemaData.courtType;
      }

      window.requestAnimationFrame(() => {
        if (loadToken === drawingLoadTokenRef.current) render();
      });
    } catch (error) {
      console.error("Erreur chargement schéma :", error);
      if (previewSystemId) showHint('Impossible de charger ce système.');
    }
  };

  void loadFromSource();
  const handlePreviewSystem=(event:Event)=>{
    setOpenedLibraryExercise(null);
    const detail=(event as CustomEvent<{systemId?:string;system?:Awaited<ReturnType<typeof getSystem>>;playbookOnly?:boolean}>).detail;
    if(detail?.systemId){
      setOpenedLibrarySystemId(null);
      setLibrarySchemaImage(null);
      void loadFromSource(detail.systemId, detail.system, detail.playbookOnly);
    }
  };
  window.addEventListener('mybasket:preview-system',handlePreviewSystem);
  const handleSaveLibrarySystem=(event:Event)=>{
    const systemId=(event as CustomEvent<{systemId?:string}>).detail?.systemId;
    if(systemId){
      setOpenedLibrarySystemId(systemId);
      void saveOpenedLibrarySystem(systemId);
    }
  };
  window.addEventListener('mybasket:save-library-system',handleSaveLibrarySystem);
  return()=>{
    window.removeEventListener('mybasket:preview-system',handlePreviewSystem);
    window.removeEventListener('mybasket:save-library-system',handleSaveLibrarySystem);
  };
}, []);

  const [title, setTitle] = useState('Nouveau play');
  const [tool, setTool] = useState<Tool>({ kind: 'none' });
  const [placeMode, setPlaceMode] = useState<'att' | 'def' | null>(null);
  const [placeIdx, setPlaceIdx] = useState(0);
  const [selection, setSelection] = useState<SelItem[]>([]);
  const [past, setPast] = useState<{ phases: Phase[]; current: number }[]>([]);
  const [future, setFuture] = useState<{ phases: Phase[]; current: number }[]>([]);
  const [editingLine, setEditingLine] = useState<{ id: string; phase: number } | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkQuery, setLinkQuery] = useState('');
  const [teamPlayers, setTeamPlayers] = useState<TeamPlayer[]>([]);
  const [saveMsg, setSaveMsg] = useState(false);
  const [exoInsertMode, setExoInsertMode] = useState(false);
  const shootingSchemaLoaded = useRef(false);
  const [shootingGridPending, setShootingGridPending] = useState(false);
  const [scoutingPending, setScoutingPending] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  // Système actuellement ouvert directement depuis la Bibliothèque.
  // Cet id permet à "Enregistrer" de mettre à jour ce même système sans créer de copie.
  const [openedLibrarySystemId, setOpenedLibrarySystemId] = useState<string | null>(null);
  const [librarySchemaImage, setLibrarySchemaImage] = useState<string | null>(null);
  const [openedLibraryExercise, setOpenedLibraryExercise] = useState<{id:string; index:number; groupId?:string} | null>(null);
  useEffect(() => {
    const renamed = (event: Event) => {
      const detail = (event as CustomEvent<{id:string;title:string}>).detail;
      if (detail?.id === openedLibraryExercise?.id) setTitle(detail.title);
    };
    window.addEventListener('mybasket:library-exercise-renamed', renamed);
    return () => window.removeEventListener('mybasket:library-exercise-renamed', renamed);
  }, [openedLibraryExercise?.id]);


  const openSaveModal = () => {
    if (scoutingEditor) { void insertScoutingDrawing(); return; }
    if (!librarySchemaImage) setSaveOpen(true);
  };
  const [terrainPanelOpen, setTerrainPanelOpen] = useState(true);
  const [selectionPanelOpen, setSelectionPanelOpen] = useState(true);
  const [exportOpen, setExportOpen] = useState(false);
  const [photoImportOpen, setPhotoImportOpen] = useState(false);
  const [videoImportOpen, setVideoImportOpen] = useState(false);

  useEffect(()=>{const query=new URLSearchParams(window.location.search);if(query.get("scan")==="1"){setPhotoImportOpen(true)}},[]);
  const [saving, setSaving] = useState<null | 'systeme' | 'exercice' | 'library-system' | 'library-exercise'>(null);
  const insertionPending = useRef(false);
  const [insertionStatus, setInsertionStatus] = useState('');
  const [insertionError, setInsertionError] = useState('');
  const [savePlaybooks,setSavePlaybooks]=useState<Playbook[]>([]);
  const [savePlaybookId,setSavePlaybookId]=useState('');
  const [saveSeries,setSaveSeries]=useState<PlaybookSeries[]>([]);
  const [saveSeriesId,setSaveSeriesId]=useState('');
  const [saveTags,setSaveTags]=useState<PersonalSystemTag[]>([]);
  const [saveSelectedTags,setSaveSelectedTags]=useState<string[]>([]);
  const [saveTeams,setSaveTeams]=useState<DrawingTeam[]>([]);
  const [saveTeamId,setSaveTeamId]=useState('');
  const [saveSeasons,setSaveSeasons]=useState<DrawingSeason[]>([]);
  const [saveSeason,setSaveSeason]=useState('2026-2027');

useEffect(()=>{ if(!saveOpen)return; (async()=>{ try{ const [pbs,tags,teams,seasons]=await Promise.all([listPrivatePlaybooks(),ensureDefaultPersonalSystemTags(),listDrawingTeams(),ensureDrawingSeasons()]); setSavePlaybooks(pbs); setSaveTags(tags); setSaveTeams(teams); setSaveSeasons(seasons); const pid=savePlaybookId||''; setSaveSeries(pid?await listPlaybookSeries(pid):[]); }catch(e){console.warn('Playbook save options',e)} })(); },[saveOpen]);
useEffect(()=>{ if(!savePlaybookId){setSaveSeries([]);return;} listPlaybookSeries(savePlaybookId).then(setSaveSeries).catch(console.warn); },[savePlaybookId]);

const prepareSystemPlaybookSave=()=>{ savePendingPlaybookSelection({playbookId:savePlaybookId||null,seriesId:savePlaybookId?(saveSeriesId||null):null,tags:saveSelectedTags}); };
const addPlaybookFromDrawing=async()=>{ const name=prompt('Nom du nouveau Playbook ?'); if(!name?.trim())return; try{ const pb=await createPlaybook({title:name.trim(),team_id:saveTeamId||null,season:saveSeason||null}); const pbs=await listPrivatePlaybooks(); setSavePlaybooks(pbs); setSavePlaybookId(pb.id); setSaveSeries([]); setSaveSeriesId(''); showHint('Playbook créé'); }catch(e){console.error(e);showHint('Impossible de créer le Playbook');} };
const addSeasonFromDrawing=async()=>{ const label=prompt('Nouvelle saison (ex. 2027-2028) ?'); if(!label?.trim())return; try{const row=await createDrawingSeason(label);setSaveSeasons(await ensureDrawingSeasons());setSaveSeason(row.label);}catch(e:any){showHint(e?.message||'Impossible de créer la saison');} };
const addSeriesFromDrawing=async()=>{ if(!savePlaybookId){showHint('Choisis d’abord un Playbook');return;} const name=prompt('Nom de la nouvelle série ?'); if(!name?.trim())return; const row=await createPlaybookSeries(savePlaybookId,name,saveSelectedTags); setSaveSeries(await listPlaybookSeries(savePlaybookId)); setSaveSeriesId(row.id); };
const addTagFromDrawing=async()=>{ const name=prompt('Nom du tag ? (ex. Pick top, Spanish, Post up…)'); if(!name?.trim())return; await createPersonalSystemTag(name); setSaveTags(await listPersonalSystemTags()); setSaveSelectedTags(v=>Array.from(new Set([...v,name.trim()]))); };

const [hint, setHint] = useState('');
const hintTimer = useRef<number | null>(null);

const showHint = (msg: string) => {
  setHint(msg);

  if (hintTimer.current) {
    window.clearTimeout(hintTimer.current);
  }

  hintTimer.current = window.setTimeout(
    () => setHint(''),
    1800
  );
};

const phasesRef = useRef(phases);
const currentRef = useRef(current);
  const courtRef = useRef(courtType);
  const selectionRef = useRef<SelItem[]>([]);
  const dragRef = useRef<Line | null>(null);
  const drawingRef = useRef(false);
  const rotatingRef = useRef(false);
  const rotCenterRef = useRef<Pt | null>(null);
  const resizingRef = useRef(false);
  const resizeStartRef = useRef<{
    id: string;
    mode: 'vertex' | 'box';
    vertexIndex?: number;
    center?: Pt;
    rotation?: number;
    baseRadius?: number;
  } | null>(null);
  const movingRef = useRef(false);
  const moveStartRef = useRef<{ start: Pt; orig: Map<string, Player | Obj | Line> } | null>(null);
  const lineDragRef = useRef<{ id: string; which: 'from' | 'to' | 'ctrl'; index?: number } | null>(null);
  const pressRef = useRef<{ lineId: string; startN: Pt; startPx: Pt; moved: boolean; longFired: boolean } | null>(null);
  const pressTimerRef = useRef<number | null>(null);
  const histPushedRef = useRef(false);
  // ----- Animation / timeline -----
  const animPosRef = useRef<{
  players: Record<string, Pt>;
  balls: Pt[];
  machineBalls?: Record<string,number>;
} | null>(null);
  const rafRef = useRef<number | null>(null);
  const playingRef = useRef(false);
  const speedRef = useRef(1);
  const tlBarRef = useRef<HTMLDivElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  // horloge globale + planning des phases (timing parallèle)
  const clockRef = useRef(0);
  const lastNowRef = useRef(0);
  const scheduleRef = useRef<Sched[]>([]);
  const totalMsRef = useRef(0);
  const ballEventsRef = useRef<BallEvent[]>([]);
  const carrier0Ref = useRef<string | null>(null);
  const rosterRef = useRef<Player[]>([]);
  const onAnimEndRef = useRef<(() => void) | null>(null); // callback fin d'animation (utilisé par l'export vidéo)
  const [videoOpen, setVideoOpen] = useState(false);
  const [recording, setRecording] = useState(false);
  const [vidQuality, setVidQuality] = useState<'std' | 'hd' | 'fhd'>('hd');
  const [vidFps, setVidFps] = useState<24 | 30 | 60>(30);
  const [vidFormat, setVidFormat] = useState<'mp4' | 'gif'>('mp4');
  // Fiche coach / export PDF
  const [pdfOpen, setPdfOpen] = useState(false);
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const [sheet, setSheet] = useState({ category: '', level: '', theme: '', duration: '', material: '', objectives: '', instructions: '', variants: '', coaching: '' });
  const setSheetField = (k: keyof typeof sheet, v: string) => setSheet((s) => ({ ...s, [k]: v }));
  const photoCache = useRef<Map<string, HTMLImageElement>>(new Map());

  const uid = () => Math.random().toString(36).slice(2, 9);
  const toggleCourt = () => setCourtType((c) => (c === 'half' ? 'full' : 'half'));
  const pick = (t: Tool) => { setPlaceMode(null); setSelection([]); setTool(t); };

  // ----------------------- Historique (undo/redo) -----------------------
  const snap = () => ({ phases: JSON.parse(JSON.stringify(phases)) as Phase[], current });
  const pushHistory = () => { setPast((p) => [...p.slice(-49), snap()]); setFuture([]); };
  const insertPhotoDrawing = async (result: AiExerciseImport) => {
    const { importToPlaquetteSchema } = await import('@/lib/import/plaquette-converter');
    const existing = phasesRef.current;
    const hasContent = existing.some(p => p.players.length || p.objects.length || p.lines.length || p.notes.trim());
    const finalPlayers = hasContent ? computePhaseFinalState(existing.length - 1).players : [];
    const drawing = importToPlaquetteSchema(result, finalPlayers.map(player => ({ ...player, key: player.id })));
    if (!drawing) throw new Error("Aucun schéma reconnu sur cette image.");
    if (hasContent && drawing.courtType !== courtRef.current) {
      throw new Error("Cette photo utilise un autre format de terrain. Ouvre une nouvelle plaquette pour l’ajouter sans modifier ton dessin actuel.");
    }
    const next = hasContent ? [...existing, ...drawing.phases] : drawing.phases;
    const index = hasContent ? existing.length : 0;
    stopAnim();
    pushHistory();
    phasesRef.current = next;
    currentRef.current = index;
    courtRef.current = drawing.courtType;
    setCourtType(drawing.courtType);
    setPhases(next);
    setCurrent(index);
    activeOptionRef.current = null;
    setActiveOptionId(null);
    setSelection([]);
    setTool({ kind: 'action', action: 'select' });
    setPhotoImportOpen(false);
    showHint(`${drawing.phases.length} phase(s) importée(s) · modifiables sur le terrain`);
  };
  const undo = () => {
    setPast((p) => {
      if (!p.length) return p;
      const prev = p[p.length - 1];
      setFuture((f) => [{ phases: JSON.parse(JSON.stringify(phases)) as Phase[], current }, ...f]);
      setPhases(prev.phases); setCurrent(prev.current); setSelection([]);
      return p.slice(0, -1);
    });
  };
  const redo = () => {
    setFuture((f) => {
      if (!f.length) return f;
      const nxt = f[0];
      setPast((p) => [...p, { phases: JSON.parse(JSON.stringify(phases)) as Phase[], current }]);
      setPhases(nxt.phases); setCurrent(nxt.current); setSelection([]);
      return f.slice(1);
    });
  };

  // ----------------------- Dessin : flèche pleine -----------------------
  // Pointe pleine, orientée par la tangente (tan = point amont, tip = extrémité). Plus grosse (~1,7x).
  const arrowHead = (ctx: CanvasRenderingContext2D, tan: Pt, tip: Pt, w: number) => {
    const ang = Math.atan2(tip.y - tan.y, tip.x - tan.x);
    const len = Math.max(16, w * 7);
    const half = len * 0.5;
    ctx.save();
    ctx.translate(tip.x, tip.y);
    ctx.rotate(ang);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-len, -half);
    ctx.lineTo(-len * 0.7, 0);
    ctx.lineTo(-len, half);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };

  const hexToRgb = (hex: string) => {
    const raw = hex.replace('#', '');
    return {
      r: parseInt(raw.slice(0, 2), 16),
      g: parseInt(raw.slice(2, 4), 16),
      b: parseInt(raw.slice(4, 6), 16),
    };
  };

  const buildStyledCourtCanvas = (
    img: HTMLImageElement,
    ct: 'half' | 'full',
    style: CourtStyle
  ): HTMLCanvasElement => {
    const out = document.createElement('canvas');
    out.width = img.naturalWidth;
    out.height = img.naturalHeight;
    const ox = out.getContext('2d', { willReadFrequently: true });
    if (!ox) return out;

    ox.drawImage(img, 0, 0);
    const image = ox.getImageData(0, 0, out.width, out.height);
    const px = image.data;

    const floor = hexToRgb(style.floorColor);
    const paint = hexToRgb(style.paintColor);
    const lines = hexToRgb(style.lineColor);
    const border = hexToRgb(style.borderColor);
    const brand = hexToRgb(style.brandingColor);

    const applySolid = (idx: number, color: { r: number; g: number; b: number }) => {
      px[idx] = color.r;
      px[idx + 1] = color.g;
      px[idx + 2] = color.b;
    };

    for (let y = 0; y < out.height; y += 1) {
      const v = y / out.height;

      for (let x = 0; x < out.width; x += 1) {
        const u = x / out.width;
        const idx = (y * out.width + x) * 4;
        const r = px[idx];
        const g = px[idx + 1];
        const b = px[idx + 2];

        const burgundy =
          r >= 55 && r <= 155 &&
          g <= 95 && b <= 115 &&
          r > g * 1.25;

        const white =
          r >= 170 && g >= 170 && b >= 170 &&
          Math.max(r, g, b) - Math.min(r, g, b) < 55;

        let inCourt = false;
        let inPaint = false;
        let inCenter = false;
        let inBrandArea = false;

        if (ct === 'full') {
          inCourt = u >= 0.064 && u <= 0.936 && v >= 0.135 && v <= 0.865;
          // Bornes calées sur les bords réels des deux raquettes dans l'image
          // source 1024×658. On reste volontairement à l'intérieur du trait pour
          // qu'aucune couleur de raquette ne déborde sur le parquet.
          inPaint =
            (u >= 71 / 1024 && u <= 244 / 1024 && v >= 256 / 658 && v <= 401 / 658) ||
            (u >= 779 / 1024 && u <= 952 / 1024 && v >= 256 / 658 && v <= 401 / 658);
          inCenter =
            u >= 0.423 && u <= 0.577 &&
            v >= 0.382 && v <= 0.618;
          inBrandArea = !inCourt && (u < 0.075 || u > 0.925);
        } else {
          inCourt = u >= 0.133 && u <= 0.867 && v >= 0.128;
          // Demi-terrain source 746×584 : mêmes bornes précises que le
          // rectangle de raquette visible. Cela évite les fines bandes de couleur
          // qui pouvaient apparaître à gauche, à droite ou sous la raquette.
          inPaint =
            u >= 291 / 746 && u <= 456 / 746 &&
            v >= 80 / 584 && v <= 277 / 584;
          // Le rond central reste sur le parquet : seule sa ligne change de couleur.
          inCenter =
            u >= 0.37 && u <= 0.63 &&
            v >= 0.835;
          inBrandArea = !inCourt && v < 0.14;
        }

        // MYBASKET : on ne recolore que les pixels clairs du lettrage.
        // Le contour noir du logo original est conservé.
        if (inBrandArea && white) {
          applySolid(idx, brand);
          continue;
        }

        // Bord / entourage bordeaux du terrain.
        if (!inCourt && burgundy) {
          applySolid(idx, border);
          continue;
        }

        // Zone de raquette : on applique la couleur sur TOUTE la surface géométrique
        // de la raquette, pas uniquement sur les pixels bordeaux du JPEG d'origine.
        // Les lignes restent indépendantes grâce au test `white` juste après.
        // C'est volontairement calé sur les zones simples des terrains de référence
        // (photo 4 / photo 5) pour éviter les bandes orange ou les trous de couleur.
        if (inPaint && !white) {
          applySolid(idx, paint);
          continue;
        }

        // Toutes les lignes blanches du terrain (y compris dans la raquette et le rond central).
        if (inCourt && white) {
          applySolid(idx, lines);
          continue;
        }

        // Parquet : teinte la texture sans la transformer en aplat.
        // On conserve les variations de luminosité du bois d'origine.
        // Tout l’intérieur du terrain hors raquette est du parquet.
        // On ne dépend plus uniquement de la couleur du JPEG d’origine : cela
        // couvre aussi les zones du logo/rond central qui restaient orange/blanches.
        const floorPixel =
          inCourt &&
          !inPaint &&
          !white;

        if (floorPixel) {
          const lum = (r * 0.299 + g * 0.587 + b * 0.114) / 255;
          const factor = Math.max(0.72, Math.min(1.24, lum / 0.72));
          px[idx] = Math.min(255, Math.round(floor.r * factor));
          px[idx + 1] = Math.min(255, Math.round(floor.g * factor));
          px[idx + 2] = Math.min(255, Math.round(floor.b * factor));
        }
      }
    }

    ox.putImageData(image, 0, 0);

    // Le rond central est traité comme une vraie zone géométrique, comme sur les
    // terrains de référence bleu/blanc : intérieur = parquet, contour = couleur des lignes.
    // On nettoie toute la boîte du rond avant de le redessiner afin qu'aucun ancien
    // halo, logo ou pixel du JPEG ne puisse rester visible.
    const paintParquetRect = (left: number, top: number, width: number, height: number, sampleY: number) => {
      const safeTop = Math.max(0, Math.round(top));
      const safeLeft = Math.max(0, Math.round(left));
      const safeWidth = Math.max(1, Math.min(out.width - safeLeft, Math.round(width)));
      const safeHeight = Math.max(1, Math.min(out.height - safeTop, Math.round(height)));
      const sampleRow = Math.max(0, Math.min(out.height - 1, Math.round(sampleY)));
      const sourceData = ox.getImageData(0, sampleRow, out.width, 1).data;
      const patch = ox.createImageData(safeWidth, safeHeight);
      for (let py = 0; py < safeHeight; py += 1) {
        for (let pxX = 0; pxX < safeWidth; pxX += 1) {
          const sourceX = Math.max(0, Math.min(out.width - 1, safeLeft + pxX));
          const si = sourceX * 4;
          const i = (py * safeWidth + pxX) * 4;
          patch.data.set(sourceData.subarray(si, si + 4), i);
        }
      }
      ox.putImageData(patch, safeLeft, safeTop);
    };

    const branding = courtBrandingRef.current;
    if (ct === 'half') {
      paintParquetRect(out.width * .34, out.height * .79, out.width * .32, out.height * .21, out.height * .74);
    } else {
      paintParquetRect(out.width * .395, out.height * .34, out.width * .21, out.height * .32, out.height * .29);
    }
    drawCourtCenterMark(ox, out.width, out.height, ct, style.lineColor);

    if (branding.useCustomBranding) {
      const drawBrand = (cx: number, cy: number, maxW: number, maxH: number, rotateForFull = false, flip180 = false) => {
        ox.save();
        // On nettoie d'abord la zone de branding dans son orientation réelle.
        ox.fillStyle = style.borderColor;
        ox.fillRect(cx - maxW / 2, cy - maxH / 2, maxW, maxH);

        // Le terrain complet est stocké horizontalement puis tourné à l'écran.
        // Son branding doit donc être dessiné verticalement dans la source pour
        // apparaître horizontal, net et à la bonne taille après rotation.
        ox.translate(cx, cy);
        // Le bord gauche de l'image source devient le HAUT du terrain après la
        // rotation +90° appliquée à l'affichage. Pour que le branding du haut
        // reste lisible, on le pré-tourne donc à -90° dans la source.
        if (rotateForFull) ox.rotate(flip180 ? Math.PI / 2 : -Math.PI / 2);

        const contentW = rotateForFull ? maxH : maxW;
        const contentH = rotateForFull ? maxW : maxH;
        const bx = branding.offsetX * contentW;
        const by = branding.offsetY * contentH;

        const logo = courtBrandingLogoRef.current;
        const hasLogo = branding.showLogo && !!(logo && logo.complete && logo.naturalWidth > 0);
        const text = branding.showText ? branding.text.trim() : '';

        const baseLogoH = contentH * 0.72 * branding.logoScale;
        const logoH = Math.min(contentH * 0.92, baseLogoH);
        const logoW = hasLogo && logo
          ? Math.min(contentW * 0.28, logoH * (logo.naturalWidth / logo.naturalHeight))
          : 0;

        const selectedFont = branding.fontFamily === 'custom' && branding.customFontDataUrl
          ? '"MyBasketCourtCustomFont"'
          : `"${getCourtFontFamily(branding.fontFamily)}"`;
        // Sur le terrain complet, la bande de branding est visuellement plus fine
        // après rotation : on augmente la taille de base pour retrouver la présence
        // du MYBASKET.FR historique. Le curseur utilisateur reste ensuite multiplicatif.
        const baseTextRatio = rotateForFull ? 0.72 : 0.46;
        let fontSize = Math.max(12, Math.round(contentH * baseTextRatio * branding.textScale));
        const gap = hasLogo && text ? contentW * 0.026 : 0;
        // Le TEXTE est centré sur l'axe du terrain. Le logo vit à sa gauche et ne
        // participe jamais au calcul du centrage du texte.
        const maxTextW = Math.max(1, contentW * (rotateForFull ? 0.82 : 0.86));
        ox.font = `900 ${fontSize}px ${selectedFont}, Arial, sans-serif`;
        if (text) {
          while (fontSize > 9 && ox.measureText(text).width > maxTextW) {
            fontSize -= 1;
            ox.font = `900 ${fontSize}px ${selectedFont}, Arial, sans-serif`;
          }
        }
        const textW = text ? ox.measureText(text).width : 0;
        const textCenterX = bx;
        const textLeft = textCenterX - textW / 2;

        ox.imageSmoothingEnabled = true;
        ox.imageSmoothingQuality = 'high';
        if (hasLogo && logo) {
          const logoX = text
            ? textLeft - gap - logoW
            : bx - logoW / 2;
          ox.drawImage(logo, logoX, by - logoH / 2, logoW, logoH);
        }
        if (text) {
          ox.fillStyle = style.brandingColor;
          ox.textBaseline = 'middle';
          ox.textAlign = 'center';
          ox.fillText(text, textCenterX, by);
        }
        ox.restore();
      };
      if (ct === 'half') {
        // Efface complètement l'ancien branding source jusque sur le bord haut.
        // Cela supprime le petit reliquat blanc qui pouvait rester au centre au-dessus du logo.
        ox.save();
        ox.fillStyle = style.borderColor;
        ox.fillRect(out.width * 0.1, 0, out.width * 0.8, out.height * 0.126);
        ox.restore();
        drawBrand(out.width * 0.5, out.height * 0.067, out.width * 0.72, out.height * 0.115);
      } else {
        // Nettoie entièrement les deux bandes extérieures du terrain complet.
        // Cela supprime tout reliquat blanc de l'ancien logo/texte sans toucher
        // aux lignes ni à la géométrie du terrain (qui commencent après la bande).
        ox.save();
        ox.fillStyle = style.borderColor;
        ox.fillRect(0, 0, out.width * 0.064, out.height);
        ox.fillRect(out.width * 0.936, 0, out.width * 0.064, out.height);
        ox.restore();

        // Bord gauche de la source = branding du HAUT à l'écran.
        drawBrand(out.width * 0.035, out.height * 0.5, out.width * 0.06, out.height * 0.64, true, false);

        // Bord opposé : on conserve l'orientation qui est déjà correcte en bas.
        ox.save();
        ox.translate(out.width, out.height);
        ox.rotate(Math.PI);
        drawBrand(out.width * 0.035, out.height * 0.5, out.width * 0.06, out.height * 0.64, true, true);
        ox.restore();
      }
    }
    return out;
  };

  const drawCourtCenterMark = (
    ctx: CanvasRenderingContext2D, width: number, height: number, ct: 'half' | 'full', color: string,
  ) => {
    const cx = width / 2, cy = height * (ct === 'half' ? 1.005 : .5);
    const radius = width * (ct === 'half' ? .105 : .0835);
    const logo = courtBrandingRef.current.logoAtCenter ? courtBrandingLogoRef.current : null;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(3, width * .0052);
    if (ct === 'full') {
      ctx.beginPath();
      ctx.moveTo(cx, height * .34);
      ctx.lineTo(cx, height * .66);
      ctx.stroke();
    }
    if (logo?.complete && logo.naturalWidth) {
      const scale = radius * 1.9 / Math.max(logo.naturalWidth, logo.naturalHeight);
      const w = logo.naturalWidth * scale, h = logo.naturalHeight * scale;
      ctx.translate(cx, cy);
      if (ct === 'full') ctx.rotate(-Math.PI / 2);
      ctx.drawImage(logo, -w / 2, -h / 2, w, h);
    } else {
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  };

  const applyFloorPattern = (
    base: CanvasImageSource,
    reference: HTMLImageElement,
    ct: 'half' | 'full',
    monochrome: boolean,
    pattern: CourtFloorPattern,
  ) => {
    const out = document.createElement('canvas');
    out.width = reference.naturalWidth;
    out.height = reference.naturalHeight;
    const ctx = out.getContext('2d', { willReadFrequently: true });
    if (!ctx) return base;
    const { width, height } = out;
    ctx.drawImage(reference, 0, 0);
    const mask = ctx.getImageData(0, 0, width, height).data;
    ctx.drawImage(base, 0, 0);
    const image = ctx.getImageData(0, 0, width, height);
    const pixels = image.data;
    const textureImage = courtFloorImages.current.get(pattern);
    const option = COURT_FLOOR_PATTERNS.find(item => item.id === pattern);
    const tones = option && 'tones' in option ? option.tones : undefined;
    let texture: ImageData | undefined;
    if (textureImage?.complete && textureImage.naturalWidth) {
      ctx.clearRect(0, 0, width, height);
      const projection = courtFloorProjection(ct, width, height);
      const [columns, rows] = option && 'repeats' in option ? option.repeats : [1, 1];
      const tileWidth = projection.length / columns;
      const tileHeight = projection.breadth / rows;
      ctx.save();
      ctx.translate(projection.x, projection.y);
      ctx.rotate(projection.angle);
      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < columns; col++) {
          ctx.save();
          // Boston's source has four columns and three rows. Mirror the
          // alternate bands so perpendicular panels continue across seams.
          const flipX = pattern === 'boston' ? row % 2 === 1 : col % 2 === 1;
          const flipY = pattern === 'brooklyn' && row % 2 === 1;
          ctx.translate((col + Number(flipX)) * tileWidth, (row + Number(flipY)) * tileHeight);
          ctx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
          ctx.drawImage(textureImage, 0, 0, tileWidth, tileHeight);
          ctx.restore();
        }
      }
      ctx.restore();
      texture = ctx.getImageData(0, 0, width, height);
      if (tones) for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const index = (y * width + x) * 4;
          if (!texture.data[index + 3]) continue;
          const tone = isInsideThreePointArc(ct, x / width, y / height) ? tones.inside : tones.outside;
          for (let channel = 0; channel < 3; channel++) {
            texture.data[index + channel] += tone[channel];
          }
        }
      }
    }

    for (let y = 0; y < height; y++) {
      const v = y / height;
      for (let x = 0; x < width; x++) {
        const u = x / width;
        const inside = ct === 'full'
          ? u > .072 && u < .928 && v > .147 && v < .853
          : u > .14 && u < .86 && v > .138 && v < .988;
        if (!inside) continue;

        // The central patch uses the same texture coordinates as the rest of the floor.
        const centerPatch = ct === 'full'
          ? u >= .395 && u <= .605 && v >= .34 && v <= .66
          : u >= .34 && u <= .66 && v >= .79;
        const index = (y * width + x) * 4;
        if (centerPatch && texture?.data[index + 3]) {
          pixels.set(texture.data.subarray(index, index + 3), index);
          continue;
        }

        // Preserve court markings outside the repainted center.
        const protectedArea = ct === 'full'
          ? (v > .378 && v < .623 && (u < .246 || u > .754)) ||
            ((u - .5) / .081) ** 2 + ((v - .5) / .127) ** 2 < 1
          : (u > .38 && u < .62 && v < .48) ||
            ((u - .5) / .122) ** 2 + ((v - 1.005) / .17) ** 2 < 1;
        if (protectedArea) continue;

        const [r, g, b] = [mask[index], mask[index + 1], mask[index + 2]];
        const isWood = monochrome
          ? Math.min(r, g, b) > 228 && mask[index + 3] === 255
          : r > 175 && g > 100 && r - g > 22 && g - b > 28;
        if (!isWood) continue;
        if (texture?.data[index + 3]) {
          pixels.set(texture.data.subarray(index, index + 3), index);
          continue;
        }

        const shade = ct === 'full'
          ? floorPatternShade(pattern, u, v * .64)
          : floorPatternShade(pattern, v * .5, (1 - u) * .64);
        for (let channel = 0; channel < 3; channel++) {
          pixels[index + channel] = pixels[index + channel] * (1 + shade / 115) + shade * .32;
        }
      }
    }
    ctx.putImageData(image, 0, 0);
    if (texture) drawCourtCenterMark(ctx, width, height, ct, courtStyleRef.current.lineColor);
    return out;
  };

  const getStyledCourtSource = (
    img: HTMLImageElement,
    ct: 'half' | 'full'
  ): CanvasImageSource => {
    const style = courtStyleRef.current;
    const artwork = style.artwork ? courtArtworkImages.current.get(COURT_ARTWORKS[style.artwork][ct]) : undefined;
    const useArtwork = !courtBrandingRef.current.useCustomBranding
      && artwork?.complete && artwork.naturalWidth;
    const useOriginal = isDefaultCourtStyle(style) && !courtBrandingRef.current.useCustomBranding;
    const pattern = style.floorPattern ?? 'original';
    if (pattern === 'original') {
      if (useArtwork) return artwork;
      if (useOriginal) return img;
    }

    const key = [
      pattern,
      useArtwork ? style.artwork : "original",
      style.floorColor,
      style.paintColor,
      style.lineColor,
      style.borderColor,
      style.brandingColor,
      img.naturalWidth,
      img.naturalHeight,
      courtBrandingRef.current.useCustomBranding ? 'custom' : 'original',
      courtBrandingRef.current.text,
      courtBrandingRef.current.logoDataUrl || '',
      courtBrandingRef.current.showLogo ? 'logo1' : 'logo0',
      courtBrandingRef.current.logoAtCenter,
      courtBrandingRef.current.showText ? 'text1' : 'text0',
      courtBrandingRef.current.logoScale,
      courtBrandingRef.current.textScale,
      courtBrandingRef.current.offsetX,
      courtBrandingRef.current.offsetY,
      courtBrandingRef.current.fontFamily,
      courtBrandingRef.current.customFontName,
      courtBrandingRef.current.customFontDataUrl || '',
    ].join('|');

    const cached = courtTextureRef.current[ct];
    if (cached?.key === key) return cached.canvas;

    const reference = useArtwork ? artwork : img;
    const base = useArtwork || useOriginal ? reference : buildStyledCourtCanvas(img, ct, style);
    const styled = pattern === 'original' ? base : applyFloorPattern(base, reference, ct, Boolean(useArtwork && style.artwork === 'monochrome'), pattern);
    courtTextureRef.current[ct] = { key, canvas: styled };
    return styled;
  };

  const refreshPhaseCourtThumbnail = () => {
    const img = demiImgRef.current;

    // Les miniatures historiques utilisent le demi-terrain. On conserve exactement
    // cette géométrie, mais on leur applique la même texture colorée que le canvas.
    if (!img || !readyRef.current.demi || (isDefaultCourtStyle(courtStyleRef.current) && (!courtStyleRef.current.floorPattern || courtStyleRef.current.floorPattern === 'original') && !courtBrandingRef.current.useCustomBranding)) {
      setPhaseCourtThumbnailUrl(MYBASKET_DEMI_URL);
      return;
    }

    const source = getStyledCourtSource(img, 'half');
    if (source instanceof HTMLImageElement) {
      setPhaseCourtThumbnailUrl(source.src);
      return;
    }
    if (source instanceof HTMLCanvasElement) {
      try {
        setPhaseCourtThumbnailUrl(source.toDataURL('image/png'));
        return;
      } catch {
        // En cas de restriction navigateur, on garde au minimum le terrain original.
      }
    }

    setPhaseCourtThumbnailUrl(MYBASKET_DEMI_URL);
  };

  const captureCourtPresetPreview = (format: 'half' | 'full') => {
    const imageReady = format === 'half' ? readyRef.current.demi : readyRef.current.full;
    const logo = courtBrandingLogoRef.current;
    if (!imageReady || (logo && !logo.complete)) return undefined;
    const preview = document.createElement('canvas');
    preview.width = format === 'half' ? 320 : 205;
    preview.height = format === 'half' ? 250 : 320;
    const context = preview.getContext('2d');
    if (!context) return undefined;
    try {
      drawBackground(context, preview);
      return preview.toDataURL('image/webp', .76);
    } catch {
      return undefined;
    }
  };

  const drawBackground = (ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement) => {
    const ct = courtRef.current;
    const img = ct === 'half' ? demiImgRef.current : fullImgRef.current;
    const ready = ct === 'half' ? readyRef.current.demi : readyRef.current.full;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (img && ready) {
      const source = getStyledCourtSource(img, ct);

      if (ct === 'full') {
        // IMPORTANT : dimensions et mise en page identiques au terrain original.
        // Seule la texture/couleur de l'image source est modifiée.
        ctx.save();
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate(Math.PI / 2);
        const spaceW = canvas.height, spaceH = canvas.width;
        const r = img.naturalWidth / img.naturalHeight, sr = spaceW / spaceH;
        let dw: number, dh: number;
        if (r > sr) { dw = spaceW; dh = dw / r; } else { dh = spaceH; dw = dh * r; }
        ctx.drawImage(source, -dw / 2, -dh / 2, dw, dh);
        ctx.restore();
      } else {
        ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
      }
    } else {
      ctx.fillStyle = courtStyleRef.current.borderColor;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
  };

  // ----- Tir : position des paniers en repère CANONIQUE (plein terrain) — ajuste si besoin -----
  // Demi-terrain : le panier (haut) s'affiche vers v≈0.2 ; en canonique c'est 0.2 * 0.5 = 0.1.
  const HALF_BASKET: Pt = { x: 0.5, y: 0.1 };
  // Terrain complet VERTICAL → panier en haut (v≈0.09) et en bas (v≈0.91), médiane au centre (v=0.5).
  const FULL_BASKET_TOP: Pt = { x: 0.5, y: 0.09 };
  const FULL_BASKET_BOT: Pt = { x: 0.5, y: 0.91 };
  const basketFor = (ct: 'half' | 'full', from: Pt): Pt =>
    ct === 'half' ? HALF_BASKET : (from.y < 0.5 ? FULL_BASKET_TOP : FULL_BASKET_BOT);

  const machineBasketPosition = (phase: Phase, point: Pt): Pt => {
    const baskets = [...(courtRef.current==='half'?[HALF_BASKET]:[FULL_BASKET_TOP,FULL_BASKET_BOT]), ...phase.objects.filter(o=>o.kind==='lateralBasket').map(o=>({x:o.x,y:o.y}))];
    return baskets.reduce((nearest,basket)=>Math.hypot(basket.x-point.x,basket.y-point.y)<Math.hypot(nearest.x-point.x,nearest.y-point.y)?basket:nearest);
  };

  useEffect(() => {
    setPhases(previous=>{
      let changed=false;
      const next=previous.map(phase=>({...phase,objects:phase.objects.map(object=>{
        if(object.kind!=='shootingMachine')return object;
        const point=machineBasketPosition(phase,object);
        if(point.x===object.x&&point.y===object.y)return object;
        changed=true;return {...object,...point};
      })}));
      return changed?next:previous;
    });
  }, [phases,courtType]);

  // Panier latéral : objet libre. Un tir peut le viser sans modifier la logique historique
  // du panier principal. Si aucun targetBasketId n'est défini, basketFor() reste la référence.
  const lateralBasketPoint = (phase: Phase | undefined, basketId?: string): Pt | null => {
    if (!phase || !basketId) return null;
    const basket = phase.objects.find((o) => o.id === basketId && o.kind === 'lateralBasket');
    return basket ? { x: basket.x, y: basket.y } : null;
  };


  // ----- Rectangle RÉEL de l'image du terrain dans le canvas (avec marges/centrage) -----
  // Les positions sont stockées relativement au terrain affiché (0..1, centre = 0.5), pas au canvas brut.
  // On convertit vers pixels uniquement au rendu, en tenant compte du rectangle réel du terrain.
  const getCourtDrawRect = (canvas: HTMLCanvasElement): { x: number; y: number; w: number; h: number } => {
    const W = canvas.width, H = canvas.height;
    if (courtRef.current !== 'full') return { x: 0, y: 0, w: W, h: H }; // demi : l'image remplit le canvas
    const img = fullImgRef.current;
    if (!img || !img.naturalWidth) return { x: 0, y: 0, w: W, h: H };
    // mêmes calculs que drawBackground (image pivotée 90° puis ajustée "contain")
    const spaceW = H, spaceH = W;
    const r = img.naturalWidth / img.naturalHeight, sr = spaceW / spaceH;
    let dw: number, dh: number;
    if (r > sr) { dw = spaceW; dh = dw / r; } else { dh = spaceH; dw = dh * r; }
    // après rotation : largeur affichée = dh, hauteur affichée = dw, centré dans le canvas
    const wDisp = dh, hDisp = dw;
    return { x: (W - wDisp) / 2, y: (H - hDisp) / 2, w: wDisp, h: hDisp };
  };
  // Le demi-terrain représente la MOITIÉ HAUTE du plein terrain.
  // On stocke tout en repère CANONIQUE "plein terrain" (u,v ∈ 0..1, centre = 0.5, v=0.5 = ligne médiane).
  //  - en plein terrain : affichage = canonique
  //  - en demi-terrain  : on n'affiche que [0, 0.5] du canonique → displayV = canonV / 0.5 ; canonV = displayV * 0.5
  const HALF_SPAN = 0.5;
  const canonToDisp = (n: Pt): Pt => (courtRef.current === 'full' ? n : { x: n.x, y: n.y / HALF_SPAN });
  const dispToCanon = (n: Pt): Pt => (courtRef.current === 'full' ? n : { x: n.x, y: n.y * HALF_SPAN });
  // terrainToCanvas : coordonnée terrain canonique (u,v) → pixels du canvas, via le rectangle réel de l'image
  const toPx = (canvas: HTMLCanvasElement, n: Pt): Pt => { const r = getCourtDrawRect(canvas); const d = canonToDisp(n); return { x: r.x + d.x * r.w, y: r.y + d.y * r.h }; };
  // canvasToTerrain : pixels → coordonnée terrain canonique (u,v)
  const toNc = (canvas: HTMLCanvasElement, px: Pt): Pt => { const r = getCourtDrawRect(canvas); const d = { x: (px.x - r.x) / r.w, y: (px.y - r.y) / r.h }; return dispToCanon(d); };
  const cs = (canvas: HTMLCanvasElement): number => getCourtDrawRect(canvas).w; // échelle (rayons/épaisseurs) basée sur la largeur du terrain
  // ----- Logique d'ancrage des actions aux joueurs -----
  const MOVE_ACTIONS = ['cut', 'dribble', 'screen']; // actions qui déplacent réellement le joueur source
  // position logique normalisée d'un joueur = fin de sa dernière action de déplacement, sinon son jeton
  const playerLogicalPosN = (ph: Phase, playerId?: string): Pt | null => {
    if (!playerId) return null;
    const pl = ph.players.find((p) => p.id === playerId); if (!pl) return null;
    for (let i = ph.lines.length - 1; i >= 0; i--) { const z = ph.lines[i]; if (z.sourcePlayerId === playerId && MOVE_ACTIONS.includes(z.action)) return z.to; }
    return { x: pl.x, y: pl.y };
  };
  // position de départ d'une trajectoire = fin de la dernière action de déplacement du source AVANT cette ligne
  const lineStartN = (ph: Phase, l: Line): Pt => {
    if (!l.sourcePlayerId) return l.from;
    const pl = ph.players.find((p) => p.id === l.sourcePlayerId); if (!pl) return l.from;
    const ordered = orderedActions(ph);
    const idx = ordered.findIndex((z) => z.id === l.id);
    const upto = idx < 0 ? ordered.length : idx;
    for (let i = upto - 1; i >= 0; i--) { const z = ordered[i]; if (z.sourcePlayerId === l.sourcePlayerId && MOVE_ACTIONS.includes(z.action)) return z.to; }
    return { x: pl.x, y: pl.y };
  };
  // joueur le plus proche d'un point (jeton OU fin logique), pour le snap de la passe
  const SNAP_N = 0.05;
  const findPlayerAt = (ph: Phase, Pn: Pt, excludeId?: string): string | null => {
    let best: string | null = null, bestD = SNAP_N;
    for (const pl of ph.players) {
      if (pl.id === excludeId) continue;
      const cand = [{ x: pl.x, y: pl.y }, playerLogicalPosN(ph, pl.id) || { x: pl.x, y: pl.y }];
      for (const q of cand) { const d = Math.hypot(Pn.x - q.x, Pn.y - q.y); if (d < bestD) { bestD = d; best = pl.id; } }
    }
    return best;
  };
  // ----- Possession du ballon & simulation de phase -----
  const ACTION_KINDS = ['cut', 'dribble', 'screen', 'pass', 'shoot'];

  // Ballons attachés à un joueur.
  // Compatibilité : les anciens schémas utilisent hasBall=true.
  // Nouveau : ballCount permet 0, 1 ou 2 ballons sur le même joueur.
  const playerBallCount = (player?: Player | null): number => {
    if (!player) return 0;
    const raw = player.ballCount ?? (player.hasBall ? 1 : 0);
    const n = Number(raw);
    return Math.max(0, Math.min(2, Number.isFinite(n) ? Math.round(n) : 0));
  };

  const ballPatch = (count: number): Partial<Player> => {
    const next = Math.max(0, Math.min(2, Math.round(count || 0)));
    return { hasBall: next > 0, ballCount: next };
  };

  const offsetBallPoint = (pt: Pt, index: number, count: number): Pt => {
    // Le ballon porté reste collé au joueur mais ne masque jamais son numéro.
    // Les coordonnées sont normalisées sur la largeur du terrain.
    if (count <= 1) return { x: pt.x + 0.020, y: pt.y - 0.020 };
    return {
      x: pt.x + (index === 0 ? -0.020 : 0.020),
      y: pt.y - 0.020,
    };
  };

  const addOwnerBall = (owners: Map<string, number>, id: string, amount = 1) => {
    const machine = phasesRef.current.flatMap(ph=>ph.objects).find(o=>o.id===id&&o.kind==='shootingMachine');
    owners.set(id, Math.min(machine?.infiniteBalls ? Infinity : machine ? 999 : 2, (owners.get(id) || 0) + amount));
  };

  const removeOwnerBall = (owners: Map<string, number>, id: string, amount = 1) => {
    const next = (owners.get(id) || 0) - amount;
    if (next > 0) owners.set(id, next);
    else owners.delete(id);
  };
  // actions ordonnées d'une phase (par order de création, sinon ordre du tableau)
  const orderedActionsCache = useRef(new WeakMap<Line[], Line[]>());
  const orderedActions = (ph: Phase): Line[] => {
    const cached = orderedActionsCache.current.get(ph.lines);
    if (cached) return cached;
    const ordered = ph.lines
      .map((l, i) => ({ l, i }))
      .filter((x) => ACTION_KINDS.includes(x.l.action))
      .sort((a, b) => ((a.l.order ?? a.i) - (b.l.order ?? b.i)) || (a.i - b.i))
      .map((x) => x.l);
    orderedActionsCache.current.set(ph.lines, ordered);
    return ordered;
  };
  // simule la phase action par action : positions des joueurs, porteur et position du ballon
  // (s'arrête AVANT l'action uptoId si fournie)
  const simulatePhase = (ph: Phase, uptoId?: string): { pos: Record<string, Pt>; owner: string | null; ballPt: Pt | null } => {
    const pos: Record<string, Pt> = {};
    ph.players.forEach((p) => { pos[p.id] = { x: p.x, y: p.y }; });
    let owner: string | null = ph.players.find((p) => playerBallCount(p) > 0)?.id ?? null;
    let ballPt: Pt | null = owner && pos[owner] ? { ...pos[owner] } : null;
    for (const l of orderedActions(ph)) {
      if (uptoId && l.id === uptoId) break;
      const sp = l.sourcePlayerId;
      if (l.action === 'cut' || l.action === 'screen') {
        if (sp && pos[sp]) pos[sp] = { ...l.to }; // le joueur bouge, le ballon non
      } else if (l.action === 'dribble') {
        if (sp && pos[sp]) { pos[sp] = { ...l.to }; if (owner === sp) ballPt = { ...l.to }; }
      } else if (l.action === 'pass') {
        const tp = l.targetPlayerId;
        if (tp) { owner = tp; ballPt = pos[tp] ? { ...pos[tp] } : (l.to ? { ...l.to } : ballPt); }
      } else if (l.action === 'shoot') {
        const fromPt = sp && pos[sp] ? pos[sp] : (ballPt || l.from);
        owner = null; ballPt = basketFor(courtRef.current, fromPt);
      }
    }
    return { pos, owner, ballPt };
  };
  // position logique actuelle du joueur (après toutes les actions de la phase courante)
  const getPlayerCurrentPoint = (playerId: string): Pt | null => {
    const ph = phasesRef.current[currentRef.current]; if (!ph) return null;
    const { pos } = simulatePhase(ph);
    return pos[playerId] || null;
  };
  // porteur du ballon à la fin de la phase courante
  const getBallCurrentOwner = (): string | null => {
    const ph = phasesRef.current[currentRef.current]; return ph ? simulatePhase(ph).owner : null;
  };
  // position actuelle du ballon (repère canonique)
  const getBallCurrentPoint = (): Pt | null => {
    const ph = phasesRef.current[currentRef.current]; return ph ? simulatePhase(ph).ballPt : null;
  };

  // Porteurs de balle disponibles pour créer la prochaine action.
  // Règle MyBasket conservée : plusieurs ballons peuvent exister.
  // - Tout joueur avec `hasBall` est porteur, même si un tir existe déjà dans la phase
  //   (cas rebond : tu réassocies un ballon et le joueur peut rejouer).
  // - Une passe transfère le ballon du joueur source vers le receveur.
  // - Un tir enlève le ballon simulé du tireur, mais ne bloque pas un ballon réassocié ensuite.
  const getBallCurrentOwners = (): Set<string> => {
    const ph = phasesRef.current[currentRef.current];
    const owners = new Set<string>();

    if (!ph) return owners;

    const associatedOwners = new Set<string>();

    ph.players.forEach((player) => {
      if (playerBallCount(player) > 0) {
        owners.add(player.id);
        associatedOwners.add(player.id);
      }
    });

    orderedActions(ph).forEach((line) => {
      const sourceId = line.sourcePlayerId || null;

      if (line.action === 'pass') {
        if (sourceId) owners.delete(sourceId);
        if (line.targetPlayerId) owners.add(line.targetPlayerId);
      }

      if (line.action === 'shoot') {
        if (sourceId) owners.delete(sourceId);
      }
    });

    // Le bouton / panneau qui associe un ballon à un joueur doit toujours primer :
    // si un joueur porte visuellement un ballon, il peut dribbler, passer ou tirer.
    associatedOwners.forEach((id) => owners.add(id));

    return owners;
  };

  // Le joueur peut démarrer une action avec ballon s'il est porteur simulé
  // OU si un ballon lui est explicitement associé sur la phase.
  const playerHasBallAtActionStart = (playerId: string): boolean => {
    const ph = phasesRef.current[currentRef.current];
    const hasAssociatedBall = Boolean(
      ph?.players.some((player) => player.id === playerId && playerBallCount(player) > 0)
    );

    return hasAssociatedBall || getBallCurrentOwners().has(playerId);
  };
  // point de départ effectif d'une trajectoire (suit le joueur source / la fin de sa dernière action)
  const resolveFrom = (l: Line): Pt => {
    if (l.sourceMachineId) { const machine = phasesRef.current[currentRef.current]?.objects.find(o=>o.id===l.sourceMachineId&&o.kind==='shootingMachine'); if(machine) return {x:machine.x,y:machine.y}; }
    if (l.sourcePlayerId) { const ph = phasesRef.current[currentRef.current]; const pos = ph ? lineStartN(ph, l) : null; if (pos) return pos; }
    return l.from;
  };
  // position d'un joueur cible à l'instant local (ms) dans une phase (timing-aware, action par action)
  const getPlayerPositionAtTime = (phaseIdx: number, playerId: string, timeMs: number): Pt | null => {
    const actSched = buildPhaseActionSched(phaseIdx);
    const span = phaseSpanMs(phaseIdx, actSched);
    return phasePlayerPosAt({ idx: phaseIdx, start: 0, span, end: span, actSched }, playerId, timeMs);
  };
  // cible effective d'une passe (canonique) — respecte targetMode et NE saute jamais vers une action future
  const passTargetPointN = (l: Line): Pt => {
    if (l.action !== 'pass' || !l.targetPlayerId) return l.to;
    if (l.targetMode === 'playerCurrentPoint') {
      // position du joueur cible AU MOMENT D'ARRIVÉE de la passe (fin de la passe), selon le timing
      const idx = currentRef.current;
      const actSched = buildPhaseActionSched(idx);
      const found = actSched.find((a) => a.line.id === l.id);
      if (found) { const pos = getPlayerPositionAtTime(idx, l.targetPlayerId, found.end); if (pos) return pos; }
    }
    // défaut "player" : la position figée de la cible au moment de la création de la passe
    return l.createdTargetPoint || l.to;
  };
  // point d'arrivée effectif : tir → panier ; passe → cible explicite ; sinon point libre
  const resolveTo = (l: Line): Pt => {
    if (l.action === 'shoot' && l.target === 'basket') {
      const phase = phasesRef.current[currentRef.current];
      return lateralBasketPoint(phase, l.targetBasketId) || basketFor(courtRef.current, resolveFrom(l));
    }
    if(l.action==='pass'&&l.targetMachineId){const m=phasesRef.current[currentRef.current]?.objects.find(o=>o.id===l.targetMachineId&&o.kind==='shootingMachine');if(m)return{x:m.x,y:m.y};}
    if (l.action === 'pass' && l.targetPlayerId) return passTargetPointN(l);
    return l.to;
  };
  // cible / viseur au bout du tir
  const drawTarget = (ctx: CanvasRenderingContext2D, t: Pt, w: number) => {
    const R = Math.max(7, w * 3);
    ctx.lineWidth = w; ctx.strokeStyle = '#0F0F12'; ctx.fillStyle = '#0F0F12';
    ctx.beginPath(); ctx.arc(t.x, t.y, R, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(t.x - R * 1.5, t.y); ctx.lineTo(t.x + R * 1.5, t.y);
    ctx.moveTo(t.x, t.y - R * 1.5); ctx.lineTo(t.x, t.y + R * 1.5);
    ctx.stroke();
    ctx.beginPath(); ctx.arc(t.x, t.y, R * 0.28, 0, Math.PI * 2); ctx.fill();
  };

  // Liste ordonnée des points de contrôle d'une trajectoire (compat. ancien champ `ctrl`).
  const lineCtrls = (l: Line): Pt[] => l.ctrls ?? (l.ctrl ? [l.ctrl] : []);
  // Géométrie en px : f (départ), t (arrivée), ctrls (points de contrôle ordonnés). Rotation appliquée.
  const lineGeom = (canvas: HTMLCanvasElement, l: Line) => {
    const fromN = resolveFrom(l);
    const toN = resolveTo(l);
    // IMPORTANT : on passe par toPx (même mapping canonique → affichage que les joueurs/objets),
    // sinon le départ de la trajectoire ne coïncide plus avec le joueur (surtout en demi-terrain).
    let f = toPx(canvas, fromN);
    let t = toPx(canvas, toN);
    let ctrls = lineCtrls(l).map((c) => toPx(canvas, c));
    const rot = ((l.rotation || 0) * Math.PI) / 180;
    if (rot && !(l.action === 'shoot' && l.target === 'basket')) {
      const mx = (f.x + t.x) / 2, my = (f.y + t.y) / 2;
      const rp = (p: Pt) => { const dx = p.x - mx, dy = p.y - my; return { x: mx + dx * Math.cos(rot) - dy * Math.sin(rot), y: my + dx * Math.sin(rot) + dy * Math.cos(rot) }; };
      f = rp(f); t = rp(t); ctrls = ctrls.map(rp);
    }
    return { f, t, ctrls };
  };
  // Spline Catmull-Rom passant PAR chaque point [f, ...ctrls, t] → polyligne échantillonnée (px).
  const catmullRom = (pts: Pt[], perSeg = 20): Pt[] => {
    if (pts.length <= 1) return pts.slice();
    if (pts.length === 2) {
      const out: Pt[] = []; const a = pts[0], b = pts[1];
      for (let i = 0; i <= perSeg; i++) { const u = i / perSeg; out.push({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u }); }
      return out;
    }
    const P = pts; const out: Pt[] = [];
    for (let i = 0; i < P.length - 1; i++) {
      const p0 = P[i - 1] || P[i], p1 = P[i], p2 = P[i + 1], p3 = P[i + 2] || P[i + 1];
      for (let j = 0; j <= perSeg; j++) {
        if (i > 0 && j === 0) continue; // évite les doublons aux jonctions
        const u = j / perSeg, u2 = u * u, u3 = u2 * u;
        out.push({
          x: 0.5 * (2 * p1.x + (-p0.x + p2.x) * u + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * u2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * u3),
          y: 0.5 * (2 * p1.y + (-p0.y + p2.y) * u + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * u2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * u3),
        });
      }
    }
    return out;
  };
  const anchoredScannedPath = (l: Line, from: Pt, to: Pt): Pt[] | undefined => {
    const points = l.points;
    if (!points || points.length < 2) return undefined;
    const first = points[0], last = points[points.length - 1];
    return points.map((point, i) => {
      const t = i / (points.length - 1);
      return {
        x: point.x + (1 - t) * (from.x - first.x) + t * (to.x - last.x),
        y: point.y + (1 - t) * (from.y - first.y) + t * (to.y - last.y),
      };
    });
  };
  // polyligne échantillonnée d'une trajectoire (du départ à l'arrivée, en passant par les points)
  const linePoly = (canvas: HTMLCanvasElement, l: Line): Pt[] => {
    // Vision import : `points` contient la géométrie réellement scannée.
    // On la restitue telle quelle au lieu de la remplacer par une spline.
    if (l.action !== 'freedraw' && l.points?.length) {
      const scanned = anchoredScannedPath(l, resolveFrom(l), resolveTo(l));
      if (scanned) return scanned.map((point) => toPx(canvas, point));
    }
    const g = lineGeom(canvas, l);
    if ('importSource' in l && g.ctrls.length <= 1) return sampleImportedArc(g.f, g.t, g.ctrls[0]);
    return catmullRom([g.f, ...g.ctrls, g.t]);
  };
  // longueurs cumulées d'une polyligne
  const arcLengths = (poly: Pt[]): number[] => {
    const L = [0];
    for (let i = 1; i < poly.length; i++) L.push(L[i - 1] + Math.hypot(poly[i].x - poly[i - 1].x, poly[i].y - poly[i - 1].y));
    return L;
  };
  // point + tangente à une abscisse curviligne s le long de la polyligne
  const pointAtLength = (poly: Pt[], L: number[], s: number): { pt: Pt; tan: Pt } => {
    const total = L[L.length - 1] || 1; s = Math.max(0, Math.min(total, s));
    let i = 1; while (i < L.length && L[i] < s) i++;
    const a = poly[i - 1], b = poly[i] || poly[i - 1];
    const segLen = (L[i] || L[i - 1]) - L[i - 1] || 1;
    const u = (s - L[i - 1]) / segLen;
    return { pt: { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u }, tan: { x: b.x - a.x, y: b.y - a.y } };
  };

  const drawLine = (ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement, l: Line) => {
    const w = Math.max(2, cs(canvas) * drawingActionStrokeRatio);
    const actionColor = l.color || '#0F0F12';
    ctx.lineWidth = w; ctx.strokeStyle = actionColor; ctx.fillStyle = actionColor; ctx.setLineDash([]);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (l.action === 'freedraw' && l.points) {
      ctx.beginPath();
      l.points.forEach((p, i) => { const q = toPx(canvas, p); if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); });
      ctx.stroke();
      return;
    }
    if (l.action === 'straightLine' || l.action === 'straightArrow') {
      const f = toPx(canvas, l.from);
      const t = toPx(canvas, l.to);
      ctx.beginPath(); ctx.moveTo(f.x, f.y); ctx.lineTo(t.x, t.y); ctx.stroke();
      if (l.action === 'straightArrow') arrowHead(ctx, f, t, w);
      return;
    }
    const { f, t } = lineGeom(canvas, l);
    const poly = linePoly(canvas, l);
    const L = arcLengths(poly);
    const total = L[L.length - 1] || 1;
    const endTanPt = poly.findLast(p => Math.hypot(p.x - t.x, p.y - t.y) >= 2) ?? f;

    if (l.action === 'dribble') {
      // Un dribble importé par Vision est déjà un zigzag réel : ne pas générer
      // une seconde ondulation artificielle par-dessus.
      if (Array.isArray(l.points) && l.points.length >= 2) {
        ctx.beginPath();
        poly.forEach((p, i) => { if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); });
        ctx.stroke();
        arrowHead(ctx, endTanPt, t, w);
        return;
      }
      const amp = w * 2.2;
      const waves = Math.max(3, Math.round(total / 18));
      const tipBack = Math.min(total * 0.14, 16); // garde la place de la pointe
      const reach = Math.max(1, total - tipBack);
      const M = Math.max(60, waves * 10);
      ctx.beginPath();
      for (let k = 0; k <= M; k++) {
        const s = (k / M) * reach;
        const { pt, tan } = pointAtLength(poly, L, s);
        const dl = Math.hypot(tan.x, tan.y) || 1; const nx = -tan.y / dl, ny = tan.x / dl;
        const off = Math.sin((s / reach) * Math.PI * waves) * amp * (1 - (s / reach) * 0.15);
        const px = pt.x + nx * off, py = pt.y + ny * off;
        if (k) ctx.lineTo(px, py); else ctx.moveTo(px, py);
      }
      ctx.stroke();
      const endBase = pointAtLength(poly, L, reach).pt;
      arrowHead(ctx, endBase, t, w);
      return;
    }

    // tracé de la courbe (lisse) — polyligne Catmull-Rom
    ctx.beginPath();
    if (l.action === 'pass') ctx.setLineDash([w * 3, w * 2.4]);
    poly.forEach((p, i) => { if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); });
    ctx.stroke();
    ctx.setLineDash([]);

    if (l.action === 'screen') {
      const ang = Math.atan2(t.y - endTanPt.y, t.x - endTanPt.x) + Math.PI / 2; const br = w * 4;
      ctx.beginPath();
      ctx.moveTo(t.x - Math.cos(ang) * br, t.y - Math.sin(ang) * br);
      ctx.lineTo(t.x + Math.cos(ang) * br, t.y + Math.sin(ang) * br);
      ctx.stroke();
    } else if (l.action === 'giveball') {
      const m = pointAtLength(poly, L, total / 2).pt;
      ctx.fillStyle = '#E8743C'; ctx.beginPath(); ctx.arc(m.x, m.y, w * 2.4, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#0F0F12'; arrowHead(ctx, endTanPt, t, w);
    } else if (l.action === 'shoot') {
      drawTarget(ctx, t, w); // cible fixée au panier ; seuls les points intermédiaires plient la courbe
    } else {
      arrowHead(ctx, endTanPt, t, w); // cut : pointe orientée par la tangente d'arrivée
    }
  };

  const objectPolygonPointsPx = (
    canvas: HTMLCanvasElement,
    o: Obj
  ): Pt[] | null => {
    if (!['triangle', 'square'].includes(o.kind)) return null;

    if (Array.isArray(o.points) && o.points.length >= 3) {
      return o.points.map((point) => toPx(canvas, point));
    }

    const center = toPx(canvas, { x: o.x, y: o.y });
    const s = cs(canvas) * 0.018 * (o.size || 1);
    const scaleX = o.scaleX || 1;
    const scaleY = o.scaleY || 1;
    const rotation = ((o.rotation || 0) * Math.PI) / 180;

    const local =
      o.kind === 'triangle'
        ? [
            { x: 0, y: -s * 1.2 },
            { x: s, y: s },
            { x: -s, y: s },
          ]
        : [
            { x: -s, y: -s },
            { x: s, y: -s },
            { x: s, y: s },
            { x: -s, y: s },
          ];

    return local.map((point) => {
      const sx = point.x * scaleX;
      const sy = point.y * scaleY;
      return {
        x: center.x + sx * Math.cos(rotation) - sy * Math.sin(rotation),
        y: center.y + sx * Math.sin(rotation) + sy * Math.cos(rotation),
      };
    });
  };

  const drawObject = (ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement, o: Obj) => {
    const polygonPoints = objectPolygonPointsPx(canvas, o);

    if (polygonPoints && Array.isArray(o.points)) {
      const shapeColor = o.color || '#0F0F12';
      ctx.save();
      ctx.strokeStyle = shapeColor;
      ctx.fillStyle = shapeColor;
      ctx.lineWidth = Math.max(2, cs(canvas) * 0.003);
      ctx.beginPath();
      polygonPoints.forEach((point, index) => {
        if (index === 0) ctx.moveTo(point.x, point.y);
        else ctx.lineTo(point.x, point.y);
      });
      ctx.closePath();
      ctx.save();
      ctx.globalAlpha = 0.22;
      ctx.fill();
      ctx.restore();
      ctx.stroke();
      ctx.restore();
      return;
    }

    const pos = toPx(canvas, { x: o.x, y: o.y }); const x = pos.x, y = pos.y;
    const s = cs(canvas) * 0.018 * (o.size || 1);
    const scaleX = o.scaleX || 1;
    const scaleY = o.scaleY || 1;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(((o.rotation || 0) * Math.PI) / 180);
    ctx.scale(scaleX, scaleY);
    ctx.lineWidth = Math.max(2, cs(canvas) * 0.003) / Math.max(scaleX, scaleY);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    switch (o.kind) {
      case 'shootingMachine': {
        drawShootingMachine(ctx,s,o.infiniteBalls ? Infinity : animPosRef.current?.machineBalls?.[o.id] ?? machineBallCount(o),o.color || '#6B1A2C');
        break;
      }
      case 'ball': {
        const ballImage = getBallIconImage();
        ctx.save();
        ctx.beginPath();
        ctx.arc(0, 0, s, 0, Math.PI * 2);
        ctx.clip();

        if (ballImage?.complete && ballImage.naturalWidth > 0) {
          ctx.drawImage(ballImage, -s, -s, s * 2, s * 2);
        } else {
          ctx.fillStyle = o.color || '#E8743C';
          ctx.fillRect(-s, -s, s * 2, s * 2);
        }

        ctx.restore();
        ctx.strokeStyle = '#111';
        ctx.lineWidth = Math.max(1.2, s * 0.09);
        ctx.beginPath();
        ctx.arc(0, 0, s, 0, Math.PI * 2);
        ctx.stroke();
        break;
      }
      case 'cone': {
        // Plot d'entraînement : silhouette de cône orange avec bandes blanches.
        const orange = o.color || '#F05A16';
        ctx.fillStyle = orange; ctx.strokeStyle = '#C9470E';
        ctx.beginPath(); ctx.roundRect(-s * 1.05, s * 0.82, s * 2.1, s * 0.38, s * 0.12); ctx.fill(); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, -s * 1.45); ctx.lineTo(s * 0.72, s * 0.86); ctx.lineTo(-s * 0.72, s * 0.86); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath(); ctx.moveTo(-s * 0.25, -s * 0.62); ctx.lineTo(s * 0.25, -s * 0.62); ctx.lineTo(s * 0.38, -s * 0.20); ctx.lineTo(-s * 0.38, -s * 0.20); ctx.closePath(); ctx.fill();
        ctx.beginPath(); ctx.moveTo(-s * 0.50, s * 0.20); ctx.lineTo(s * 0.50, s * 0.20); ctx.lineTo(s * 0.62, s * 0.58); ctx.lineTo(-s * 0.62, s * 0.58); ctx.closePath(); ctx.fill();
        break;
      }
      case 'lateralBasket': {
        // Vue du dessus : panneau (trait) + cercle. La rotation de l'objet est déjà appliquée.
        ctx.strokeStyle = o.color || '#111111';
        ctx.fillStyle = '#FFFFFF';
        ctx.lineWidth = Math.max(2.2, s * 0.18);
        ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(-s * 1.65, -s * 0.28); ctx.lineTo(s * 1.65, -s * 0.28); ctx.stroke();
        ctx.beginPath(); ctx.arc(0, s * 0.18, s * 0.62, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        break;
      }
      case 'triangle': {
        const shapeColor = o.color || '#0F0F12';
        ctx.strokeStyle = shapeColor;
        ctx.fillStyle = shapeColor;
        ctx.beginPath();
        ctx.moveTo(0, -s * 1.2);
        ctx.lineTo(s, s);
        ctx.lineTo(-s, s);
        ctx.closePath();
        ctx.save();
        ctx.globalAlpha = 0.22;
        ctx.fill();
        ctx.restore();
        ctx.stroke();
        break;
      }
      case 'square': {
        const shapeColor = o.color || '#0F0F12';
        ctx.strokeStyle = shapeColor;
        ctx.fillStyle = shapeColor;
        ctx.save();
        ctx.globalAlpha = 0.22;
        ctx.fillRect(-s, -s, 2 * s, 2 * s);
        ctx.restore();
        ctx.strokeRect(-s, -s, 2 * s, 2 * s);
        break;
      }
      case 'circle': {
        const shapeColor = o.color || '#0F0F12';
        ctx.strokeStyle = shapeColor;
        ctx.fillStyle = shapeColor;
        ctx.beginPath();
        ctx.arc(0, 0, s, 0, Math.PI * 2);
        ctx.save();
        ctx.globalAlpha = 0.22;
        ctx.fill();
        ctx.restore();
        ctx.stroke();
        break;
      }
      case 'handoff': {
        const handoffColor = o.color || '#0F0F12';
        // La zone de déclenchement reste volontairement invisible : seul le H est affiché.
        ctx.fillStyle = handoffColor;
        ctx.font = '700 ' + Math.round(s * 1.9) + "px Arial, sans-serif";
        ctx.fillText('H', 0, 0);
        break;
      }
      case 'text':
        ctx.fillStyle = o.color || '#0F0F12';
        ctx.font = '700 ' + Math.round(cs(canvas) * 0.024 * (o.size || 1)) + "px 'Roboto', sans-serif";
        ctx.fillText(o.text || '', 0, 0);
        break;
    }
    ctx.restore();
  };

  // Défenseur — figure rouge MyBasket : tête, corps blanc cerclé rouge, bras (arcs), label
  const getPhoto = (src: string) => {
    let img = photoCache.current.get(src);
    if (!img) { img = new Image(); img.onload = () => render(); img.src = src; photoCache.current.set(src, img); }
    return img;
  };
  const drawActionNumber = (ctx: CanvasRenderingContext2D, x: number, y: number, num: number) => {
    const r = 9;
    ctx.save();
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = '#D4A24C'; ctx.fill();
    ctx.lineWidth = 2; ctx.strokeStyle = '#6B1A2C'; ctx.stroke();
    ctx.fillStyle = '#0F0F12'; ctx.font = '700 11px system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(String(num), x, y + 0.5);
    ctx.restore();
  };
  const drawBall = (ctx: CanvasRenderingContext2D, bx: number, by: number, br: number) => {
    const ballImage = getBallIconImage();
    ctx.save();
    ctx.beginPath();
    ctx.arc(bx, by, br, 0, Math.PI * 2);
    ctx.clip();
    if (ballImage?.complete && ballImage.naturalWidth > 0) {
      ctx.drawImage(ballImage, bx - br, by - br, br * 2, br * 2);
    } else {
      ctx.fillStyle = '#E8743C';
      ctx.fillRect(bx - br, by - br, br * 2, br * 2);
    }
    ctx.restore();
    ctx.save();
    ctx.strokeStyle = '#111';
    ctx.lineWidth = Math.max(1, br * 0.10);
    ctx.beginPath();
    ctx.arc(bx, by, br, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  };
  const drawPhotoToken = (ctx: CanvasRenderingContext2D, p: Player, r: number) => {
    const img = getPhoto(p.photo as string);
    const ring = p.color || (p.team === 'def' ? '#D62828' : p.shape === 'square' ? '#0F0F12' : '#D4A24C');
    ctx.save();
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.closePath(); ctx.clip();
    if (img.complete && img.naturalWidth) {
      const s = Math.max((2 * r) / img.naturalWidth, (2 * r) / img.naturalHeight);
      const dw = img.naturalWidth * s, dh = img.naturalHeight * s;
      ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
    } else { ctx.fillStyle = '#cfcfcf'; ctx.fillRect(-r, -r, 2 * r, 2 * r); }
    ctx.restore();
    ctx.lineWidth = Math.max(2, r * 0.13); ctx.strokeStyle = ring;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke();
  };
  const drawDefenderShape = (ctx: CanvasRenderingContext2D, p: Player, r: number) => {
    // Défenseur 100% Canvas : corps rond + numéro, tête, et deux bras courbés larges/ouverts.
    // Dessiné en coordonnées locales (le translate/rotate/scale est géré par drawPlayer),
    // donc toute la silhouette tourne d'un bloc.
    const red = p.color || '#6B1A2C';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // --- BRAS (deux courbes épaisses, longues et ouvertes) — dessinés d'abord (sous le corps) ---
    const armW = Math.max(3, r * 0.52);
    ctx.strokeStyle = red;
    ctx.lineWidth = armW;
    // bras gauche : de l'épaule, sweep large vers l'extérieur puis remontée, main relevée
    ctx.beginPath();
    ctx.moveTo(-r * 0.45, r * 0.05);
    ctx.bezierCurveTo(-r * 1.35, r * 0.55, -r * 2.45, r * 0.15, -r * 2.55, -r * 1.05);
    ctx.stroke();
    // bras droit (miroir)
    ctx.beginPath();
    ctx.moveTo(r * 0.45, r * 0.05);
    ctx.bezierCurveTo(r * 1.35, r * 0.55, r * 2.45, r * 0.15, r * 2.55, -r * 1.05);
    ctx.stroke();
    // petites mains (extrémités arrondies marquées)
    ctx.fillStyle = red;
    ctx.beginPath(); ctx.arc(-r * 2.55, -r * 1.05, armW * 0.5, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(r * 2.55, -r * 1.05, armW * 0.5, 0, Math.PI * 2); ctx.fill();

    // --- COU + TÊTE ---
    ctx.strokeStyle = red;
    ctx.lineWidth = Math.max(2, r * 0.22);
    ctx.beginPath(); ctx.moveTo(0, -r * 0.55); ctx.lineTo(0, -r * 1.18); ctx.stroke();
    ctx.fillStyle = red;
    ctx.beginPath(); ctx.arc(0, -r * 1.42, r * 0.42, 0, Math.PI * 2); ctx.fill();

    // --- CORPS (cercle plein bordeaux) ---
    ctx.fillStyle = red;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
    // anneau blanc intérieur (comme la capture)
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = Math.max(1.5, r * 0.1);
    ctx.beginPath(); ctx.arc(0, 0, r * 0.78, 0, Math.PI * 2); ctx.stroke();

    // --- NUMÉRO blanc centré ---
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 ' + Math.round(r * (p.label.length > 1 ? 0.82 : 1.0)) + "px 'Roboto', sans-serif";
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(p.label, 0, 1);
  };
  const drawAttackerShape = (ctx: CanvasRenderingContext2D, p: Player, r: number) => {
    let fill = '#6B1A2C', stroke = '#D4A24C', textColor = '#D4A24C';
    if (p.coach) { fill = '#FFFFFF'; stroke = '#0F0F12'; textColor = '#0F0F12'; }
    else if (p.shape === 'square') { fill = '#D4A24C'; stroke = '#0F0F12'; textColor = '#0F0F12'; }
    if (p.color) { fill = p.color; stroke = '#0F0F12'; textColor = '#FFFFFF'; }
    ctx.lineWidth = Math.max(2, r * 0.16); ctx.fillStyle = fill; ctx.strokeStyle = stroke;
    ctx.beginPath();
    if (p.shape === 'square') ctx.rect(-r, -r, 2 * r, 2 * r); else ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = textColor; ctx.font = '700 ' + Math.round(r * (p.label.length > 1 ? 0.9 : 1.1)) + "px 'Roboto', sans-serif";
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(p.label, 0, 1);
  };
  const drawPlayer = (ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement, p: Player) => {
    const pos = toPx(canvas, { x: p.x, y: p.y }); const x = pos.x, y = pos.y;
    const r = cs(canvas) * 0.024 * (p.size || 1);
    ctx.save(); ctx.translate(x, y); ctx.rotate(((p.rotation || 0) * Math.PI) / 180);
    if (p.photo) drawPhotoToken(ctx, p, r);
    else if (p.team === 'def') drawDefenderShape(ctx, p, r);
    else drawAttackerShape(ctx, p, r);
    ctx.restore();
    if (p.name) {
      ctx.save(); ctx.fillStyle = '#0F0F12';
      ctx.font = '600 ' + Math.round(cs(canvas) * 0.024 * 0.7) + "px 'Roboto', sans-serif";
      ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      ctx.fillText(p.name, x, y + r + 2); ctx.restore();
    }
    const attachedBallCount = playerBallCount(p);

    if (attachedBallCount >= 1) {
      // 1er ballon : position historique MyBasket.
      // Ne pas modifier : il reste collé au joueur comme avant.
      drawBall(ctx, x + r * 0.78, y - r * 0.78, Math.max(5, r * 0.42));
    }

    if (attachedBallCount >= 2) {
      // 2e ballon : même hauteur, symétrique à gauche du joueur.
      drawBall(ctx, x - r * 0.78, y - r * 0.78, Math.max(5, r * 0.42));
    }
  };

  // géométrie d'un élément (centre + rayon de contour)
  const itemGeom = (canvas: HTMLCanvasElement, item: SelItem) => {
    const ph = phasesRef.current[currentRef.current]; if (!ph) return null;
    const scale = cs(canvas);
    if (item.type === 'player') { const p = ph.players.find((z) => z.id === item.id); if (!p) return null; const base = scale * 0.024 * (p.size || 1); const c = toPx(canvas, { x: p.x, y: p.y }); return { cx: c.x, cy: c.y, ringR: base * (p.team === 'def' ? 2.85 : 1.55), rotDeg: p.rotation || 0 }; }
    if (item.type === 'object') {
      const o = ph.objects.find((z) => z.id === item.id);
      if (!o) return null;
      const c = toPx(canvas, { x: o.x, y: o.y });
      const base = scale * 0.018 * (o.size || 1);
      const objectFactorX = o.kind === 'shootingMachine' ? 1.5 : o.kind === 'lateralBasket' ? 1.9 : 1.25;
      const objectFactorY = o.kind === 'shootingMachine' ? 2.0 : o.kind === 'lateralBasket' ? 1.05 : 1.25;
      const halfW = base * (o.scaleX || 1) * objectFactorX;
      const halfH = base * (o.scaleY || 1) * objectFactorY;
      return {
        cx: c.x,
        cy: c.y,
        ringR: Math.max(halfW, halfH) * 1.45,
        halfW,
        halfH,
        baseRadius: base,
        scaleX: o.scaleX || 1,
        scaleY: o.scaleY || 1,
        rotDeg: o.rotation || 0,
      };
    }
    const l = ph.lines.find((z) => z.id === item.id); if (!l) return null; const poly = linePoly(canvas, l); const m = poly[Math.floor(poly.length / 2)] || poly[0]; return { cx: m.x, cy: m.y, ringR: 26, rotDeg: l.rotation || 0 };
  };
  // poignée de rotation : uniquement si UNE seule sélection joueur/objet (les lignes utilisent leurs poignées de courbe)
  const getSelGeom = (canvas: HTMLCanvasElement) => {
    const sel = selectionRef.current; if (sel.length !== 1 || sel[0].type === 'line') return null;
    const g = itemGeom(canvas, sel[0]); if (!g) return null;
    const rad = (g.rotDeg * Math.PI) / 180; const hr = g.ringR + 18;
    return { cx: g.cx, cy: g.cy, hx: g.cx + Math.sin(rad) * hr, hy: g.cy - Math.cos(rad) * hr, ringR: g.ringR, rad };
  };
  // vrais sommets indépendants pour le triangle et le carré
  const getResizeHandles = (canvas: HTMLCanvasElement) => {
    const sel = selectionRef.current;
    if (sel.length !== 1 || sel[0].type !== 'object') return null;

    const ph = phasesRef.current[currentRef.current];
    if (!ph) return null;

    const object = ph.objects.find((item) => item.id === sel[0].id);
    if (!object) return null;

    if (object.kind === 'triangle' || object.kind === 'square') {
      const points = objectPolygonPointsPx(canvas, object);
      if (!points) return null;

      return {
        id: object.id,
        mode: 'vertex' as const,
        points,
      };
    }

    // Les autres formes conservent leur redimensionnement classique.
    if (!['circle', 'cone'].includes(object.kind)) return null;

    const geom = itemGeom(canvas, sel[0]) as any;
    if (!geom) return null;

    const rotation = ((object.rotation || 0) * Math.PI) / 180;
    const rotate = (lx: number, ly: number) => ({
      x: geom.cx + lx * Math.cos(rotation) - ly * Math.sin(rotation),
      y: geom.cy + lx * Math.sin(rotation) + ly * Math.cos(rotation),
    });

    const pad = 10;
    const halfW = geom.halfW + pad;
    const halfH = geom.halfH + pad;

    return {
      id: object.id,
      mode: 'box' as const,
      cx: geom.cx,
      cy: geom.cy,
      rotation,
      baseRadius: geom.baseRadius,
      points: [
        rotate(-halfW, -halfH),
        rotate(halfW, -halfH),
        rotate(halfW, halfH),
        rotate(-halfW, halfH),
      ],
    };
  };

  // poignées d'édition d'une trajectoire (départ / arrivée / points de contrôle) si une seule ligne est sélectionnée
  const lineHandles = (canvas: HTMLCanvasElement) => {
    const sel = selectionRef.current; if (sel.length !== 1 || sel[0].type !== 'line') return null;
    const ph = phasesRef.current[currentRef.current]; if (!ph) return null;
    const l = ph.lines.find((z) => z.id === sel[0].id); if (!l || l.action === 'freedraw') return null;
    const g = lineGeom(canvas, l);
    const isShoot = l.action === 'shoot' && l.target === 'basket';
    const indexes = g.ctrls.map((_, index) => index);
    const imported = 'importSource' in l || (Array.isArray(l.points) && l.points.length >= 2);
    const controlIndexes = imported && indexes.length > 1
      ? [Math.floor(indexes.length / 2)]
      : indexes;
    return { id: l.id, f: g.f, t: g.t, ctrls: controlIndexes.map(index => g.ctrls[index]), controlIndexes, isShoot };
  };

  // Lignes visibles à l'écran.
  // En mode édition : on affiche tout.
  // En animation : on affiche uniquement l'action en cours.
  // Pour un déplacement joueur (cut / dribble / screen), la portion déjà parcourue
  // disparaît exactement au passage du rond : visible devant, effacée derrière.
  const lineRenderEntries = (
    ph: Phase
  ): { line: Line; opacity: number; eraseProgress: number; eraseAt: Pt | null }[] => {
    const anim = animPosRef.current;

    if (!anim) {
      return ph.lines.map((line) => ({
        line,
        opacity: 1,
        eraseProgress: 0,
        eraseAt: null,
      }));
    }

    const sched = scheduleRef.current;
    const clock = clockRef.current;
    const phaseIdx = currentRef.current;

    let activePhase: Sched | null = null;

    for (const s of sched) {
      if (s.idx !== phaseIdx) continue;
      if (clock < s.start || clock > s.end) continue;

      if (!activePhase || s.start >= activePhase.start) {
        activePhase = s;
      }
    }

    if (!activePhase) return [];

    const local = clock - activePhase.start;

    return activePhase.actSched
      .filter((a) => local >= a.start && local <= a.end)
      .map((a) => {
        const progress = Math.max(
          0,
          Math.min(1, (local - a.start) / Math.max(1, a.dur))
        );

        const isPlayerMove = MOVE_KINDS.includes(a.line.action);
        const eraseProgress = isPlayerMove
          ? Math.max(0, Math.min(1, ease(progress)))
          : 0;

        // SOURCE DE VÉRITÉ VISUELLE : la position réellement affichée du rond.
        // On ne devine plus l'endroit à effacer uniquement avec le temps :
        // le masque avance exactement là où se trouve le joueur à cette frame.
        const eraseAt =
          isPlayerMove && a.line.sourcePlayerId
            ? (anim.players[a.line.sourcePlayerId] || null)
            : null;

        return {
          line: a.line,
          opacity: 1,
          eraseProgress,
          eraseAt,
        };
      });
  };

  // Pendant l'animation on conserve TOUJOURS la géométrie originale de la
  // trajectoire. On la dessine sur un calque temporaire puis on masque uniquement
  // la portion déjà parcourue. Aucun point de contrôle n'est recalculé : la ligne
  // ne peut donc ni se raccourcir artificiellement, ni se déformer.
  const drawLineProgressiveErase = (
    ctx: CanvasRenderingContext2D,
    canvas: HTMLCanvasElement,
    line: Line,
    eraseProgress: number,
    eraseAt: Pt | null
  ) => {
    if (eraseProgress <= 0) {
      drawLine(ctx, canvas, line);
      return;
    }

    // Action terminée : la trajectoire du joueur a été entièrement consommée.
    if (eraseProgress >= 0.9999) return;

    let layer = trajectoryLayerRef.current;
    if (!layer) {
      layer = document.createElement('canvas');
      trajectoryLayerRef.current = layer;
    }

    if (layer.width !== canvas.width || layer.height !== canvas.height) {
      layer.width = canvas.width;
      layer.height = canvas.height;
    }

    const layerCtx = layer.getContext('2d');
    if (!layerCtx) {
      drawLine(ctx, canvas, line);
      return;
    }

    layerCtx.clearRect(0, 0, layer.width, layer.height);

    // Dessin de la trajectoire ORIGINALE.
    // from / to / ctrl / ctrls / points ne sont jamais modifiés.
    layerCtx.save();
    drawLine(layerCtx, canvas, line);
    layerCtx.restore();

    const poly = linePoly(canvas, line);
    if (poly.length < 2) {
      ctx.drawImage(layer, 0, 0);
      return;
    }

    const lengths = arcLengths(poly);
    const total = lengths[lengths.length - 1] || 0;
    if (total <= 0) {
      ctx.drawImage(layer, 0, 0);
      return;
    }

    // Par défaut on garde la progression temporelle comme filet de sécurité.
    let eraseDistance = total * Math.max(0, Math.min(1, eraseProgress));

    // Si on connaît la position exacte du rond, on la projette sur LA trajectoire
    // originale et on efface jusque-là. Ainsi le trait disparaît précisément au
    // moment où le joueur passe dessus, même si le timing/easing évolue ensuite.
    if (eraseAt) {
      const playerPx = toPx(canvas, eraseAt);
      let bestDistance = Number.POSITIVE_INFINITY;
      let bestArc = eraseDistance;

      for (let i = 1; i < poly.length; i += 1) {
        const a = poly[i - 1];
        const b = poly[i];
        const vx = b.x - a.x;
        const vy = b.y - a.y;
        const segLen2 = vx * vx + vy * vy;

        const u = segLen2 > 0
          ? Math.max(0, Math.min(1, ((playerPx.x - a.x) * vx + (playerPx.y - a.y) * vy) / segLen2))
          : 0;

        const qx = a.x + vx * u;
        const qy = a.y + vy * u;
        const d = Math.hypot(playerPx.x - qx, playerPx.y - qy);

        if (d < bestDistance) {
          bestDistance = d;
          bestArc = lengths[i - 1] + (lengths[i] - lengths[i - 1]) * u;
        }
      }

      eraseDistance = Math.max(0, Math.min(total, bestArc));
    }

    // On gomme seulement le trajet déjà réalisé sur le calque.
    layerCtx.save();
    layerCtx.globalCompositeOperation = 'destination-out';

    const baseWidth = Math.max(2, cs(canvas) * drawingActionStrokeRatio);
    // Largeur assez importante pour supprimer aussi l'ondulation du dribble et
    // éviter qu'un morceau du trait reste visible sous le cercle du joueur.
    const eraseWidth = baseWidth * 9;
    layerCtx.lineWidth = eraseWidth;
    layerCtx.lineCap = 'round';
    layerCtx.lineJoin = 'round';
    layerCtx.beginPath();

    let started = false;

    for (let i = 1; i < poly.length; i += 1) {
      const previousLength = lengths[i - 1];
      const currentLength = lengths[i];

      if (previousLength >= eraseDistance) break;

      const a = poly[i - 1];
      const b = poly[i];

      if (!started) {
        layerCtx.moveTo(a.x, a.y);
        started = true;
      }

      if (currentLength <= eraseDistance) {
        layerCtx.lineTo(b.x, b.y);
        continue;
      }

      const segmentLength = currentLength - previousLength;
      const ratio = segmentLength > 0
        ? (eraseDistance - previousLength) / segmentLength
        : 0;

      layerCtx.lineTo(
        a.x + (b.x - a.x) * ratio,
        a.y + (b.y - a.y) * ratio
      );
      break;
    }

    if (started) layerCtx.stroke();

    // Efface exactement sous le joueur pour qu'aucun bout de ligne ne traverse
    // visuellement son cercle pendant le déplacement.
    const currentPoint = pointAtLength(poly, lengths, eraseDistance).pt;
    layerCtx.beginPath();
    layerCtx.arc(currentPoint.x, currentPoint.y, eraseWidth / 2, 0, Math.PI * 2);
    layerCtx.fill();

    layerCtx.restore();
    ctx.drawImage(layer, 0, 0);
  };



  // render() — redessine tout
  const render = ({ editingGuides = true }: { editingGuides?: boolean } = {}) => {
    const canvas = canvasRef.current; if (!canvas) return;
    const ctx = canvas.getContext('2d'); if (!ctx) return;
    drawBackground(ctx, canvas);
    const background = scoutingBackground.current;
    if (background) {
      const fit = Math.min(canvas.width / background.naturalWidth, canvas.height / background.naturalHeight);
      const width = background.naturalWidth * fit, height = background.naturalHeight * fit;
      ctx.drawImage(background, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
    }
    const ph = phasesRef.current[currentRef.current]; if (!ph) return;
    const anim = animPosRef.current;

    const lineEntries = lineRenderEntries(ph);
    lineEntries.forEach(({ line, opacity, eraseProgress, eraseAt }) => {
      ctx.save();
      ctx.globalAlpha = opacity;
      drawLineProgressiveErase(ctx, canvas, line, eraseProgress, eraseAt);
      ctx.restore();
    });

    if (editingGuides && !anim && dragRef.current) drawLine(ctx, canvas, dragRef.current);

    // numéros d'actions (rond doré au milieu de la trajectoire)
    // En animation, on numérote uniquement l'action visible.
    const visibleLineIds = new Set(lineEntries.map((entry) => entry.line.id));
    const acts = orderedActions(ph);
    acts.forEach((l, i) => {
      if (anim && !visibleLineIds.has(l.id)) return;
      const poly = linePoly(canvas, l); if (!poly.length) return;
      const lengths = arcLengths(poly);
      const m = pointAtLength(poly, lengths, lengths[lengths.length - 1] / 2).pt;
      drawActionNumber(ctx, m.x, m.y, i + 1);
    });

    ph.objects.forEach(object => drawObject(ctx, canvas, object));
    const roster = anim ? rosterRef.current : ph.players;
    roster.forEach((p) => {
  const ap = anim ? anim.players[p.id] : null;
  if (anim && !ap) return;

  drawPlayer(ctx, canvas, {
  ...p,
  hasBall: anim ? false : playerBallCount(p) > 0,
  ballCount: anim ? 0 : playerBallCount(p),
  ...(ap ? { x: ap.x, y: ap.y } : {}),
});
});

// En animation, on garde le ballon animé uniquement pour les passes / tirs.
// Hors animation, les ballons sont directement attachés aux joueurs via hasBall.
if (anim && anim.balls) {
  anim.balls.forEach((ballPt) => {
    const bp = toPx(canvas, ballPt);

    drawBall(
      ctx,
      bp.x,
      bp.y,
      Math.max(6, cs(canvas) * 0.024 * 0.5)
    );
  });
}
    if (anim || !editingGuides) return;
    // Les joueurs et le coach ont leur poignée de rotation sans contour pointillé.
    selectionRef.current.forEach((item) => {
      if (item.type === 'player') return;
      const g = itemGeom(canvas, item); if (!g) return;
      ctx.save(); ctx.setLineDash([5, 4]); ctx.lineWidth = 2; ctx.strokeStyle = '#1B5E9C';
      ctx.beginPath(); ctx.arc(g.cx, g.cy, g.ringR, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
    });
    // poignée de rotation (sélection unique joueur/objet)
    const g = getSelGeom(canvas);
    if (g) {
      ctx.save();
      ctx.beginPath(); ctx.moveTo(g.cx, g.cy); ctx.lineTo(g.hx, g.hy); ctx.lineWidth = 2; ctx.strokeStyle = '#1B5E9C'; ctx.stroke();
      ctx.fillStyle = '#D4A24C'; ctx.strokeStyle = '#0F0F12'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(g.hx, g.hy, 7, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.restore();
    }

    // poignées placées directement sur chaque sommet réel
    const resizeHandles = getResizeHandles(canvas);
    if (resizeHandles) {
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = '#1B5E9C';
      ctx.lineWidth = 2;
      ctx.beginPath();
      resizeHandles.points.forEach((point, index) => {
        if (index === 0) ctx.moveTo(point.x, point.y);
        else ctx.lineTo(point.x, point.y);
      });
      ctx.closePath();
      ctx.stroke();
      ctx.setLineDash([]);

      resizeHandles.points.forEach((handle) => {
        ctx.fillStyle = '#1B5E9C';
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(handle.x, handle.y, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      });
      ctx.restore();
    }

    // poignées d'édition de courbe (une seule trajectoire sélectionnée)
    const lh = lineHandles(canvas);
    if (lh) {
      ctx.save();
      // guide pointillé : départ → points de contrôle → arrivée
      ctx.setLineDash([4, 4]); ctx.lineWidth = 1.5; ctx.strokeStyle = 'rgba(27,94,156,0.7)';
      ctx.beginPath(); ctx.moveTo(lh.f.x, lh.f.y);
      lh.ctrls.forEach((c) => ctx.lineTo(c.x, c.y));
      ctx.lineTo(lh.t.x, lh.t.y); ctx.stroke();
      ctx.setLineDash([]);
      const dot = (x: number, y: number, fill: string, rr = 9) => { ctx.beginPath(); ctx.arc(x, y, rr, 0, Math.PI * 2); ctx.fillStyle = fill; ctx.fill(); ctx.lineWidth = 2.5; ctx.strokeStyle = '#FFFFFF'; ctx.stroke(); };
      // extrémités (arrivée masquée pour le tir, fixée au panier)
      dot(lh.f.x, lh.f.y, '#0F0F12', 8);
      if (!lh.isShoot) { ctx.beginPath(); ctx.arc(lh.t.x, lh.t.y, 8, 0, Math.PI * 2); ctx.lineWidth = 2; ctx.strokeStyle = '#FFFFFF'; ctx.stroke(); }
      // points de contrôle (courbure) — gros cercles bleus faciles à attraper (tablette)
      lh.ctrls.forEach((c) => dot(c.x, c.y, '#1B5E9C', 11));
      ctx.restore();
    }
  };

  // ----------------------- Moteur d'animation (multi-phase, timing parallèle) -----------------------
  const ANIM_DEFAULT_SEC = 1.5;     // durée par défaut d'une phase (secondes)
  const MOVE_KINDS = ['cut', 'dribble', 'screen'];
  const BALL_KINDS = ['pass', 'shoot', 'giveball'];
  const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

  const phaseDuration = (ph: Phase) => (typeof ph.duration === 'number' && ph.duration > 0 ? ph.duration : ANIM_DEFAULT_SEC);
  const phaseStartMode = (ph: Phase): 'withPrevious' | 'afterPrevious' => (ph.startMode === 'withPrevious' ? 'withPrevious' : 'afterPrevious');

  // point (canonique) à la fraction t le long de la trajectoire d'une action (courbe respectée)
  const actionPointN = (startN: Pt, line: Line, t: number): Pt => {
    const controls = lineCtrls(line);
    const poly = anchoredScannedPath(line, startN, line.to)
      ?? ('importSource' in line && controls.length <= 1
        ? sampleImportedArc(startN, line.to, controls[0])
        : catmullRom([startN, ...controls, line.to], 24));
    if (poly.length < 2) return poly[0] || startN;
    let total = 0; const seg: number[] = [];
    for (let i = 1; i < poly.length; i++) { const d = Math.hypot(poly[i].x - poly[i - 1].x, poly[i].y - poly[i - 1].y); seg.push(d); total += d; }
    if (total === 0) return poly[0];
    let target = t * total;
    for (let i = 0; i < seg.length; i++) {
      if (target <= seg[i] || i === seg.length - 1) { const f = seg[i] ? target / seg[i] : 0; return { x: poly[i].x + (poly[i + 1].x - poly[i].x) * f, y: poly[i].y + (poly[i + 1].y - poly[i].y) * f }; }
      target -= seg[i];
    }
    return poly[poly.length - 1];
  };

  const actionDurationMs = (l: Line) => (typeof l.duration === 'number' && l.duration > 0 ? l.duration : 1) * 1000;

  // Planning des actions d'une phase (relatif au début de la phase).
  // "withPrevious" conserve les simultanéités. Ensuite, tout le planning est
  // étiré/réduit proportionnellement pour respecter EXACTEMENT ph.duration.
  const buildPhaseActionSched = (phaseIdx: number): ActSched[] => {
    const ph = phasesRef.current[phaseIdx]; if (!ph) return [];

    const raw: ActSched[] = [];
    let prevStart = 0;
    let prevDur = 0;

    orderedActions(ph).forEach((l, j) => {
      const dur = actionDurationMs(l);
      const start =
        j === 0
          ? 0
          : l.startMode === 'withPrevious'
          ? prevStart
          : prevStart + prevDur;

      raw.push({ line: l, start, dur, end: start + dur });
      prevStart = start;
      prevDur = dur;
    });

    if (!raw.length) return raw;

    const rawSpan = raw.reduce(
      (maxEnd, action) => Math.max(maxEnd, action.end),
      0
    );
    const targetSpan = phaseDuration(ph) * 1000;

    if (rawSpan <= 0 || targetSpan <= 0) return raw;

    const scale = targetSpan / rawSpan;

    return raw.map((action) => {
      const start = action.start * scale;
      const dur = action.dur * scale;

      return {
        ...action,
        start,
        dur,
        end: start + dur,
      };
    });
  };
  const phaseSpanMs = (phaseIdx: number, actSched: ActSched[]): number =>
    (actSched.length ? actSched.reduce((mx, a) => Math.max(mx, a.end), 0) : phaseDuration(phasesRef.current[phaseIdx]) * 1000);

  // Planning global (ms, à 1x) depuis startPhase : phases enchaînées, actions séquencées dans chaque phase.
  const buildSchedule = (startPhase: number, phaseIndices?: number[]): Sched[] => {
    const phs = phasesRef.current;
    const sched: Sched[] = [];
    let prevStart = 0, prevSpan = 0;
    const availableOptions = drawingOptions(phs);
    const optionId = phs[startPhase]?.option?.id || availableOptions.find(option => option.id === activeOptionRef.current)?.id || availableOptions[0]?.id;
    const path = phaseIndices || drawingPath(phs, optionId);
    const startIndex = Math.max(0, path.indexOf(startPhase));
    for (const [pathIndex, i] of path.slice(startIndex).entries()) {
      const actSched = buildPhaseActionSched(i);
      const span = phaseSpanMs(i, actSched);
      const start = pathIndex === 0 ? 0 : (phaseStartMode(phs[i]) === 'withPrevious' ? prevStart : prevStart + prevSpan);
      sched.push({ idx: i, start, span, end: start + span, actSched });
      prevStart = start; prevSpan = span;
    }
    return sched;
  };

  // position d'un joueur DANS une phase à l'instant local (ms) — chaîne ses déplacements action par action.
  // Chaque action part de la position du joueur AU DÉBUT de cette action (jamais sa position finale globale).
  const reboundSpotForShot = (phase:Phase,line:Line):Pt => {
    const hoop=lateralBasketPoint(phase,line.targetBasketId)||basketFor(courtRef.current,line.from);
    // Move inside the court from the actual hoop (top, bottom or lateral).
    const dx=.5-hoop.x,dy=.5-hoop.y,d=Math.hypot(dx,dy)||1;
    return {x:Math.max(.03,Math.min(.97,hoop.x+dx/d*.055)),y:Math.max(.03,Math.min(.97,hoop.y+dy/d*.055))};
  };
  const phasePlayerPosAt = (s: Sched, playerId: string, local: number): Pt | null => {
    const ph = phasesRef.current[s.idx]; if (!ph) return null;
    const pl = ph.players.find((p) => p.id === playerId);
    let pos: Pt | null = pl ? { x: pl.x, y: pl.y } : null;
    const moves = s.actSched.filter((a) => MOVE_KINDS.includes(a.line.action) && a.line.sourcePlayerId === playerId);
    const rebounds=pl&&!pl.coach?s.actSched.filter(a=>a.line.action==='shoot'&&a.line.returnPlayerId===playerId):[];
    if(!rebounds.length){
      for (const a of moves) {
        if (local >= a.end) { pos = { ...a.line.to }; continue; }
        if (local >= a.start) return actionPointN(pos || a.line.from, a.line, ease((local - a.start) / a.dur));
        break;
      }
      return pos;
    }
    const recoveryMoves=rebounds.map(a=>{
      const start=a.start+a.dur*.55,end=a.start+a.dur*.95;
      return {start,end,dur:Math.max(1,end-start),line:{...a.line,action:'cut',from:pos||a.line.from,to:reboundSpotForShot(ph,a.line),ctrl:undefined,ctrls:undefined,points:undefined}};
    });
    const motions=[...moves,...recoveryMoves].sort((a,b)=>a.start-b.start);
    let previous:{from:Pt;line:Line;start:number;end:number;dur:number}|null=null;
    const at=(motion:NonNullable<typeof previous>,time:number):Pt=>time>=motion.end?{...motion.line.to}:actionPointN(motion.from,motion.line,ease(Math.max(0,Math.min(1,(time-motion.start)/Math.max(1,motion.dur)))));
    for(const motion of motions){
      if(local<motion.start)break;
      const from:Pt=previous?at(previous,motion.start):pos||motion.line.from;
      previous={...motion,from};pos=at(previous,local);
    }
    return pos;
  };

  // joueurs (dédupliqués par id) présents dans les phases planifiées
  const buildRoster = (sched: Sched[]): Player[] => {
    const seen: Record<string, Player> = {};
    sched.forEach((s) => phasesRef.current[s.idx].players.forEach((p) => { if (!seen[p.id]) seen[p.id] = p; }));
    return Object.values(seen);
  };

  // dernière phase démarrée à l'instant clock (pour l'affichage trajectoires/objets + vignette)
  const currentScheduledIdx = (sched: Sched[], clock: number): number => {
    let best = sched.length ? sched[0].idx : currentRef.current; let bestStart = -1;
    sched.forEach((s) => { if (s.start <= clock && s.start >= bestStart) { bestStart = s.start; best = s.idx; } });
    return best;
  };

  // position globale d'un joueur à l'instant clock
  const playerPosAtClock = (sched: Sched[], playerId: string, clock: number): Pt | null => {
    let chosen: Sched | null = null; let chosenStart = -1;
    for (const s of sched) {
      if (!phasesRef.current[s.idx].players.some((p) => p.id === playerId)) continue;
      if (s.start <= clock && s.start >= chosenStart) { chosenStart = s.start; chosen = s; }
    }
    if (!chosen) return null;
    return phasePlayerPosAt(chosen, playerId, clock - chosen.start);
  };

  // évènements ballon (passe/tir/main à main) sur la timeline globale.
  // Le main à main transfère réellement la possession au moment où les 2 attaquants
  // entrent dans la zone logique (invisible) du H.
  const buildBallEvents = (sched: Sched[]) => {
    const evs: BallEvent[] = [];

    sched.forEach((s) =>
      s.actSched.forEach((a) => {
        if (a.line.action !== 'pass' && a.line.action !== 'shoot') return;

        const phase=phasesRef.current[s.idx];
        const rebounder=a.line.action==='shoot'?phase.players.find(p=>p.id===a.line.returnPlayerId&&!p.coach):undefined;
        const collector=!rebounder&&a.line.action==='shoot'?phase.objects.find(o=>o.id===a.line.returnMachineId&&o.kind==='shootingMachine'):undefined;
        evs.push({
          src: a.line.sourcePlayerId || a.line.sourceMachineId || null,
          target: a.line.action==='shoot' ? rebounder?.id || collector?.id || null : a.line.targetPlayerId || a.line.targetMachineId || null,
          machineFrom: a.line.sourceMachineId ? phasesRef.current[s.idx].objects.find(o=>o.id===a.line.sourceMachineId) : undefined,
          machineTarget: a.line.targetMachineId ? phasesRef.current[s.idx].objects.find(o=>o.id===a.line.targetMachineId) : undefined,
          returnPlayerId: rebounder?.id,
          returnMachineId: collector?.id,
          returnPt: rebounder || collector,
          shoot: a.line.action === 'shoot',
          wStart: s.start + a.start,
          wEnd: s.start + a.end,
          from: a.line.from,
          to: a.line.to,
          tMode: a.line.targetMode,
          createdPt: a.line.createdTargetPoint,
          basketPt: a.line.action === 'shoot'
            ? lateralBasketPoint(phasesRef.current[s.idx], a.line.targetBasketId) || undefined
            : undefined,
        });
      })
    );

    // Zone logique invisible autour du H.
    // On échantillonne la position RÉELLE animée de chaque attaquant pendant toute
    // la phase. Les deux joueurs qui entrent dans cette zone jouent le main-à-main.
    const HANDOFF_NEAR_N = 0.16;
    const handoffCandidates: { time: number; pair: [string, string] }[] = [];

    const handoffApproach = (s: Sched, playerId: string, o: Obj) => {
      const steps = 240;
      let bestLocal = 0;
      let bestDistance = Number.POSITIVE_INFINITY;
      let firstInside: number | null = null;

      for (let step = 0; step <= steps; step += 1) {
        const local = s.span * (step / steps);
        const pos = phasePlayerPosAt(s, playerId, local);
        if (!pos) continue;
        const distance = Math.hypot(pos.x - o.x, pos.y - o.y);
        if (distance <= HANDOFF_NEAR_N && firstInside === null) firstInside = local;
        if (distance < bestDistance) {
          bestDistance = distance;
          bestLocal = local;
        }
      }
      return { distance: bestDistance, closestTime: bestLocal, firstInside };
    };

    const linkedHandoffPlayers = (s: Sched, o: Obj) => {
      const ph = phasesRef.current[s.idx];
      if (!ph) return [];
      return ph.players
        .filter((p) => p.team === 'att' && !p.coach)
        .map((player) => ({ id: player.id, ...handoffApproach(s, player.id, o) }))
        .filter((entry) => entry.firstInside !== null)
        .sort((x, y) => x.distance - y.distance)
        .slice(0, 2);
    };

    sched.forEach((s) => {
      const ph = phasesRef.current[s.idx];
      if (!ph) return;

      ph.objects
        .filter((o) => o.kind === 'handoff')
        .forEach((o) => {
          const linked = linkedHandoffPlayers(s, o);
          if (linked.length < 2) return;

          const [a, b] = linked;
          // Le H identifie les deux trajectoires concernées. Le transfert réel
          // se fait au moment où les joueurs se rencontrent dans la zone du H.
          const steps = 300;
          let bestLocal = Math.max(a.firstInside ?? a.closestTime, b.firstInside ?? b.closestTime);
          let bestScore = Number.POSITIVE_INFINITY;
          for (let step = 0; step <= steps; step += 1) {
            const local = s.span * (step / steps);
            const pa = phasePlayerPosAt(s, a.id, local);
            const pb = phasePlayerPosAt(s, b.id, local);
            if (!pa || !pb) continue;
            const da = Math.hypot(pa.x - o.x, pa.y - o.y);
            const db = Math.hypot(pb.x - o.x, pb.y - o.y);
            if (da > HANDOFF_NEAR_N || db > HANDOFF_NEAR_N) continue;
            const between = Math.hypot(pa.x - pb.x, pa.y - pb.y);
            const score = da + db + between * 1.8;
            if (score < bestScore) { bestScore = score; bestLocal = local; }
          }
          handoffCandidates.push({ time: s.start + bestLocal, pair: [a.id, b.id] });
        });
    });

    evs.sort((a, b) => a.wStart - b.wStart || a.wEnd - b.wEnd);
    handoffCandidates.sort((a, b) => a.time - b.time);

    // Porteurs au démarrage de la lecture. Ensuite on rejoue les passes/tirs déjà terminés
    // et les main-à-main déjà déclenchés pour savoir QUI possède vraiment le ballon
    // au moment de chaque rencontre autour du H.
    const ownersAtStart = new Map<string, number>();
    if (sched.length) {
      const firstStart = Math.min(...sched.map((s) => s.start));
      sched.forEach((s) => {
        if (s.start !== firstStart) return;
        phasesRef.current[s.idx].players.forEach((p) => {
          const count = playerBallCount(p);
          if (count > 0) ownersAtStart.set(p.id, Math.min(2, Math.max(ownersAtStart.get(p.id) || 0, count)));
        });
      });
    }

    const handoffEvents: typeof evs = [];

    handoffCandidates.forEach((candidate) => {
      const owners = new Map(ownersAtStart);

      evs.forEach((e) => {
        if (e.wEnd <= candidate.time) {
          if (e.src) removeOwnerBall(owners, e.src);
          if ((!e.shoot || e.returnMachineId || e.returnPlayerId) && e.target) addOwnerBall(owners, e.target);
        } else if (e.wStart <= candidate.time && candidate.time < e.wEnd) {
          if (e.src) removeOwnerBall(owners, e.src);
        }
      });

      handoffEvents.forEach((e) => {
        if (e.wEnd <= candidate.time) {
          if (e.src) removeOwnerBall(owners, e.src);
          if (e.target) addOwnerBall(owners, e.target);
        }
      });

      const [a, b] = candidate.pair;
      const src = (owners.get(a) || 0) > 0 ? a : (owners.get(b) || 0) > 0 ? b : null;
      if (!src) return;
      const target = src === a ? b : a;

      // Evènement instantané : dès la rencontre, le ballon quitte l'ancien porteur
      // et apparaît uniquement sur le nouveau. Aucun ancien porteur ne le conserve.
      handoffEvents.push({
        src,
        target,
        shoot: false,
        wStart: candidate.time,
        wEnd: candidate.time,
      });
    });

    evs.push(...handoffEvents);
    evs.sort((a, b) => a.wStart - b.wStart || a.wEnd - b.wEnd);
    return evs;
  };

  const initialCarrier = (sched: Sched[]): string | null => {
    const firstStart = sched.length ? Math.min(...sched.map((s) => s.start)) : 0;

    for (const s of sched) {
      if (s.start !== firstStart) continue;
      const c = phasesRef.current[s.idx].players.find((p) => playerBallCount(p) > 0);
      if (c) return c.id;
    }

    return null;
  };

  const initialBallOwners = (sched: Sched[]): Map<string, number> => {
    const owners = new Map<string, number>();
    if (!sched.length) return owners;

    const firstStart = Math.min(...sched.map((s) => s.start));

    sched.forEach((s) => {
      if (s.start !== firstStart) return;
      phasesRef.current[s.idx].players.forEach((p) => {
        const count = playerBallCount(p);
        if (count > 0) owners.set(p.id, Math.min(2, Math.max(owners.get(p.id) || 0, count)));
      });
    });

    [...sched].sort((a,b)=>a.start-b.start).forEach(s=>phasesRef.current[s.idx].objects.filter(o=>o.kind==='shootingMachine').forEach(o=>{if(!owners.has(o.id))owners.set(o.id,o.infiniteBalls?Infinity:machineBallCount(o));}));
    return owners;
  };

  const ownersAtClock = (sched:Sched[],evs:BallEvent[],clock:number) => {
    const owners=initialBallOwners(sched);
    const activeEvents = evs.filter((e) => clock >= e.wStart && clock < e.wEnd);
    const endedEvents = evs.filter((e) => e.wEnd <= clock);

    // Applique tous les transferts terminés avant l'instant courant.
    endedEvents.forEach((e) => {
      if (e.src) removeOwnerBall(owners, e.src);

      if ((!e.shoot || e.returnMachineId || e.returnPlayerId) && e.target) {
        addOwnerBall(owners, e.target);
      }
    });

    // Dès qu'une passe/tir démarre, le porteur n'a plus le ballon sur lui.
    activeEvents.forEach((e) => {
      if (e.src) removeOwnerBall(owners, e.src);
    });

    return owners;
  };

  // Position des ballons à l'instant clock.
  // Règle importante :
  // - un joueur qui FAIT une passe perd son ballon dès le départ de la passe ;
  // - le receveur ne récupère le ballon qu'à la fin de la passe ;
  // - on ne se base pas sur `p.hasBall` des phases suivantes, sinon le receveur
  //   affiche déjà un ballon avant de l'avoir reçu.
  const ballsPosAtClock = (
    sched: Sched[],
    evs: typeof ballEventsRef.current,
    clock: number
  ): Pt[] => {
    const balls: Pt[] = [];
    const owners = ownersAtClock(sched,evs,clock);
    const activeEvents=evs.filter(e=>clock>=e.wStart&&clock<e.wEnd);

    // Ballons attachés aux joueurs réellement porteurs à cet instant.
    owners.forEach((count, ownerId) => {
      const pos = playerPosAtClock(sched, ownerId, clock);
      if (!pos) return;
      for (let i = 0; i < count; i += 1) {
        balls.push(offsetBallPoint(pos, i, count));
      }
    });

    // Ballons en vol : passe ou tir actif.
    activeEvents.forEach((active) => {
      const from = active.machineFrom || (active.src
        ? playerPosAtClock(sched, active.src, active.shoot?active.wStart:clock)
        : active.from || null);

      if (!from) return;

      let target: Pt;

      if (active.shoot) {
        target = active.basketPt || basketFor(courtRef.current, from);
      } else if (active.target) {
        target = active.tMode === 'playerCurrentPoint'
          ? playerPosAtClock(sched, active.target, active.wEnd) || active.to || from
          : active.machineTarget || active.createdPt ||
            playerPosAtClock(sched, active.target, clock) || active.to || from;
      } else {
        target = active.to || from;
      }

      const duration = Math.max(1, active.wEnd - active.wStart);
      const progress = Math.min(1, Math.max(0, (clock - active.wStart) / duration));
      const recoveryPoint=active.returnPlayerId ? playerPosAtClock(sched,active.returnPlayerId,clock)||active.returnPt : active.returnPt;
      if(active.shoot && recoveryPoint && progress >= .75) {
        const t=ease((progress-.75)/.25);
        balls.push({x:target.x+(recoveryPoint.x-target.x)*t,y:target.y+(recoveryPoint.y-target.y)*t});
      } else {
        const te=ease(active.shoot && recoveryPoint ? progress/.75 : progress);
        const arc = Math.sin(te * Math.PI) * 0.05;
        balls.push({x:from.x+(target.x-from.x)*te,y:from.y+(target.y-from.y)*te-arc});
      }
    });

    return balls;
  };

  const renderAnimFrame = (clock: number) => {
    const sched = scheduleRef.current;
    const players: Record<string, Pt> = {};
    rosterRef.current.forEach((p) => { const pos = playerPosAtClock(sched, p.id, clock); if (pos) players[p.id] = pos; });
    const balls = ballsPosAtClock(sched, ballEventsRef.current, clock);
const owners=ownersAtClock(sched,ballEventsRef.current,clock);
    const machineBalls=Object.fromEntries(sched.flatMap(s=>phasesRef.current[s.idx].objects.filter(o=>o.kind==='shootingMachine').map(o=>[o.id,owners.get(o.id)||0])));
    animPosRef.current = { players, balls, machineBalls };
    const ci = currentScheduledIdx(sched, clock);
    if (currentRef.current !== ci) setCurrent(ci);
    render();
  };

  const finishAnim = () => {
    playingRef.current = false; setIsPlaying(false);
    if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = null; }
    renderAnimFrame(totalMsRef.current); // fige les positions finales
    animPosRef.current = null;
    setCurrent(scheduleRef.current.at(-1)?.idx ?? currentRef.current);
    if (tlBarRef.current) tlBarRef.current.style.width = '100%';
    render();
    const cb = onAnimEndRef.current; onAnimEndRef.current = null; if (cb) cb();
  };

  const tick = (now: number) => {
    if (!playingRef.current) return;
    const dt = now - lastNowRef.current; lastNowRef.current = now;
    clockRef.current += dt * speedRef.current;
    const clock = clockRef.current;
    if (clock >= totalMsRef.current) { finishAnim(); return; }
    renderAnimFrame(clock);
    if (tlBarRef.current) tlBarRef.current.style.width = (totalMsRef.current ? (clock / totalMsRef.current) * 100 : 0) + '%';
    rafRef.current = requestAnimationFrame(tick);
  };

  const playAnim = (phaseIndices?: number[]) => {
    const phs = linkImportedDrawingPhases(phasesRef.current);
    if (!phs.length) return;
    if (phs !== phasesRef.current) {
      phasesRef.current = phs;
      setPhases(phs);
    }
    const availableOptions = drawingOptions(phs);
    const path = phaseIndices || drawingPath(phs, phs[currentRef.current]?.option?.id || availableOptions.find(option => option.id === activeOptionRef.current)?.id || availableOptions[0]?.id);
    const hasAction = path.some((index) => { const p = phs[index]; return p.lines.some((l) => MOVE_KINDS.includes(l.action) || BALL_KINDS.includes(l.action)); });
    if (!hasAction && path.length < 2 && !phaseIndices) { showHint('Crée des actions ou des phases pour animer'); return; }
    const start = phaseIndices ? (path[0] ?? 0) : currentRef.current === path.at(-1) ? (path[0] ?? 0) : currentRef.current;
    const sched = buildSchedule(start, path);
    if (!sched.length) { showHint('Rien à animer'); return; }
    currentRef.current = sched[0].idx; setCurrent(sched[0].idx);
    scheduleRef.current = sched;
    totalMsRef.current = sched.reduce((mx, s) => Math.max(mx, s.end), 0);
    rosterRef.current = buildRoster(sched);
    ballEventsRef.current = buildBallEvents(sched);
    carrier0Ref.current = initialCarrier(sched);
    clockRef.current = 0; lastNowRef.current = performance.now();
    setSelection([]); setEditingId(null);
    playingRef.current = true; setIsPlaying(true);
    rafRef.current = requestAnimationFrame(tick);
  };
  const pauseAnim = () => {
    playingRef.current = false; setIsPlaying(false);
    if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = null; }
  };
  const resumeAnim = () => {
    if (!scheduleRef.current.length || clockRef.current >= totalMsRef.current) { playAnim(); return; }
    lastNowRef.current = performance.now();
    playingRef.current = true; setIsPlaying(true);
    rafRef.current = requestAnimationFrame(tick);
  };
  const playNextSystemGroup = () => {
    const indices = playbackQueueRef.current.shift();
    if (!indices?.length) { onAnimEndRef.current = null; playbackModeRef.current = null; return; }
    // Each branch starts a fresh animation segment, resetting possession and positions.
    onAnimEndRef.current = playNextSystemGroup;
    playAnim(indices);
  };
  const togglePlay = () => {
    if (playbackModeRef.current === 'all' && playingRef.current) { pauseAnim(); return; }
    if (playbackModeRef.current === 'all' && animPosRef.current) { resumeAnim(); return; }
    stopAnim(); playbackModeRef.current = 'all';
    playbackQueueRef.current = drawingPlaybackGroups(phasesRef.current);
    playNextSystemGroup();
  };
  const stopAnim = () => {
    playbackQueueRef.current = []; playbackModeRef.current = null; onAnimEndRef.current = null;
    playingRef.current = false; setIsPlaying(false);
    if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = null; }
    animPosRef.current = null; clockRef.current = 0;
    if (tlBarRef.current) tlBarRef.current.style.width = '0%';
    render();
  };
  const seekPhaseTL = (i: number) => {
    stopAnim();
    setCurrent(Math.max(0, Math.min(phasesRef.current.length - 1, i)));
    setSelection([]);
  };
  // nettoyage de la boucle d'animation
  useEffect(() => () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); }, []);

  // ----------------------- Effets : chargement des images de terrain -----------------------
  useEffect(() => {
    const w = window as unknown as { MYBASKET_DEMI_URL?: string; MYBASKET_FULL_URL?: string };
    const demiUrl = MYBASKET_DEMI_URL || w.MYBASKET_DEMI_URL || '';
    const fullUrl = MYBASKET_FULL_URL || w.MYBASKET_FULL_URL || '';
    const demi = new Image();
    demi.onload = () => { readyRef.current.demi = true; refreshPhaseCourtThumbnail(); render(); };
    demi.src = demiUrl; demiImgRef.current = demi;
    const full = new Image();
    full.onload = () => { readyRef.current.full = true; render(); };
    full.src = fullUrl; fullImgRef.current = full;
    const artworkImages = Object.entries(COURT_ARTWORKS).flatMap(([artwork, urls]) =>
      Object.values(urls).map((url) => {
        const image = new Image();
        courtArtworkImages.current.set(url, image);
        image.onload = () => {
          if (courtStyleRef.current.artwork !== artwork) return;
          refreshPhaseCourtThumbnail();
          render();
        };
        image.src = url;
        return image;
      }),
    );
    const floorImages = COURT_FLOOR_PATTERNS.flatMap(pattern => {
      if (!('url' in pattern)) return [];
      const image = new Image();
      courtFloorImages.current.set(pattern.id, image);
      image.onload = () => {
        if (courtStyleRef.current.floorPattern !== pattern.id) return;
        courtTextureRef.current = { half: null, full: null };
        refreshPhaseCourtThumbnail();
        render();
      };
      image.src = pattern.url;
      return [image];
    });
    render();
    return () => {
      floorImages.forEach(image => { image.onload = null; });
      demi.onload = null;
      full.onload = null;
      artworkImages.forEach((image) => { image.onload = null; });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    phasesRef.current = phases;
    currentRef.current = current;
    courtRef.current = courtType;
    selectionRef.current = selection;
    courtStyleRef.current = courtStyle;
    courtBrandingRef.current = courtBranding;
    render();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phases, current, courtType, selection, courtStyle, courtBranding]);

  useEffect(() => {
    refreshPhaseCourtThumbnail();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [courtStyle, courtBranding]);

  // Raccourcis clavier : Undo/Redo, suppression, rotation (r / Shift+r), z-order ( [ ] et Shift pour 1er/arrière-plan )
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (photoImportOpen || videoImportOpen || e.defaultPrevented) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
      else if (e.key === 'Delete' || e.key === 'Backspace') { if (selectionRef.current.length) { e.preventDefault(); deleteSelected(); } }
      else if (selectionRef.current.length && e.key.toLowerCase() === 'r') { e.preventDefault(); rotateSelected(e.shiftKey ? -15 : 15); }
      else if (selectionRef.current.length && e.key === ']') { e.preventDefault(); reorder(e.shiftKey ? 'front' : 'fwd'); }
      else if (selectionRef.current.length && e.key === '[') { e.preventDefault(); reorder(e.shiftKey ? 'back' : 'bwd'); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phases, current, selection, past, future, photoImportOpen, videoImportOpen]);

  // ----------------------- Pointeur -----------------------
  const getN = (e: React.PointerEvent): Pt => {
    const c = canvasRef.current!; const rect = c.getBoundingClientRect();
    const px = { x: ((e.clientX - rect.left) / rect.width) * c.width, y: ((e.clientY - rect.top) / rect.height) * c.height };
    return toNc(c, px); // coordonnée relative au terrain affiché (0..1, centre = 0.5)
  };
  const getPx = (e: React.PointerEvent): Pt => {
    const c = canvasRef.current!; const rect = c.getBoundingClientRect();
    return { x: ((e.clientX - rect.left) / rect.width) * c.width, y: ((e.clientY - rect.top) / rect.height) * c.height };
  };
  const updatePhase = (mut: (ph: Phase) => Phase) =>
    setPhases((prev) => prev.map((ph, i) => (i === current ? mut(ph) : ph)));

  // ---- édition joueur (modale) ----
  const editingPlayer = editingId ? (phases[current]?.players.find((z) => z.id === editingId) || null) : null;
  const updatePlayer = (id: string, patch: Partial<Player>) =>
    updatePhase((ph) => ({ ...ph, players: ph.players.map((z) => (z.id === id ? { ...z, ...patch } : z)) }));
  const giveBall = (id: string) => {
    pushHistory();

    updatePhase((ph) => ({
      ...ph,
      players: ph.players.map((z) => {
        if (z.id !== id) return z;

        // Cycle au clic : 0 ballon → 1 ballon → 2 ballons → 0 ballon.
        const nextCount = (playerBallCount(z) + 1) % 3;
        return { ...z, ...ballPatch(nextCount) };
      }),
    }));
  };
  const removeBall = (id: string) => { pushHistory(); updatePlayer(id, ballPatch(0)); };
  const deletePlayerById = (id: string) => {
    pushHistory();
    updatePhase((ph) => ({ ...ph, players: ph.players.filter((z) => z.id !== id) }));
    setEditingId(null); setSelection([]);
  };
  const duplicatePlayerById = (id: string) => {
    pushHistory();
    updatePhase((ph) => {
      const o = ph.players.find((z) => z.id === id); if (!o) return ph;
      return { ...ph, players: [...ph.players, { ...o, id: uid(), x: Math.min(0.97, o.x + 0.04), y: Math.min(0.97, o.y + 0.04), hasBall: false, ballCount: 0 }] };
    });
  };
  const onPhotoFile = (id: string, file?: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => { pushHistory(); updatePlayer(id, { photo: String(reader.result) }); };
    reader.readAsDataURL(file);
  };
  const openPlayerAt = (canvas: HTMLCanvasElement, P: Pt) => {
    const ph = phases[current]; if (!ph) return;
    const thr = cs(canvas) * 0.024;
    for (let i = ph.players.length - 1; i >= 0; i--) {
      const p = ph.players[i]; const c = toPx(canvas, { x: p.x, y: p.y });
      if (Math.hypot(P.x - c.x, P.y - c.y) < thr * (p.size || 1) * 1.3) {
        setSelection([{ type: 'player', id: p.id }]); setEditingId(p.id); setLinkOpen(false); return;
      }
    }
  };
  const onDoubleClick = (e: React.MouseEvent) => {
    if (placeMode || animPosRef.current || e.shiftKey) return;
    const canvas = canvasRef.current; if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const P = { x: ((e.clientX - rect.left) / rect.width) * canvas.width, y: ((e.clientY - rect.top) / rect.height) * canvas.height };
    const hit = hitTest(canvas, P);
    const lh = lineHandles(canvas);
    const onControl = lh?.ctrls.some(point => Math.hypot(P.x - point.x, P.y - point.y) < 12);
    const selected = selectionRef.current.length === 1 ? selectionRef.current[0] : null;
    if (!e.altKey && !onControl && tool.kind === 'action' && tool.action === 'select' &&
        hit?.type === 'line' && selected?.type === 'line' && selected.id === hit.id) {
      const phase = currentRef.current;
      const line = phasesRef.current[phase]?.lines.find(item => item.id === hit.id);
      if (line && ACTION_KINDS.includes(line.action)) {
        setEditingLine({ id: line.id, phase });
        return;
      }
    }
    if (e.altKey && lh) {
      for (let k = 0; k < lh.ctrls.length; k++) {
        if (Math.hypot(P.x - lh.ctrls[k].x, P.y - lh.ctrls[k].y) < 16) {
          pushHistory();
          setPhases((prev) => prev.map((p, i) => {
            if (i !== currentRef.current) return p;
            return { ...p, lines: p.lines.map((z) => { if (z.id !== lh.id) return z; const cur = (z.ctrls ?? (z.ctrl ? [z.ctrl] : [])).slice(); cur.splice(lh.controlIndexes[k], 1); return { ...z, ctrls: cur.length ? cur : undefined, ctrl: undefined, points: undefined }; }) };
          }));
          return;
        }
      }
    }
    openPlayerAt(canvas, P);
  };

  // ---- Association à un joueur réel des équipes ----
  // TODO Supabase : remplacer le corps par un fetch des joueurs des équipes de l'utilisateur.
  const getTeamPlayers = (): TeamPlayer[] => {
  try {
    const raw = localStorage.getItem("mybasket_teams");
    if (!raw) return [];

    const data = JSON.parse(raw);
    const teams = Array.isArray(data) ? data : data.teams || data.equipes || [];

    const out: TeamPlayer[] = [];

    for (const tm of teams) {
      const teamId = String(tm.id ?? tm.teamId ?? "");
      const teamName = String(tm.name ?? tm.teamName ?? tm.nom ?? "Équipe");
      const players = tm.players ?? tm.joueurs ?? [];

      for (const pl of players) {
        if (pl.archived || pl.deleted || pl.isDeleted) continue;

        out.push({
          id: String(pl.id ?? `${teamId}-${pl.name ?? pl.nom}`),
          name: String(pl.name ?? pl.nom ?? ""),
          number:
            pl.number != null
              ? String(pl.number)
              : pl.numero != null
                ? String(pl.numero)
                : undefined,
          photo: pl.photo ?? pl.avatar ?? undefined,
          position: pl.position ?? pl.poste ?? undefined,
          teamId,
          teamName,
          color: pl.color ?? tm.color ?? undefined,
        });
      }
    }

    return out.filter((p) => p.name.trim() !== "");
  } catch {
    return [];
  }
};
  const openLinkPanel = () => {
  setTeamPlayers(getTeamPlayers());
  setLinkQuery("");
  setLinkOpen(true);
};
  const applyLink = (tp: TeamPlayer) => {
    if (!editingId) return;
    pushHistory();
    updatePlayer(editingId, {
      name: tp.name || undefined,
      label: tp.number || (editingPlayer ? editingPlayer.label : ''),
      photo: tp.photo || (editingPlayer ? editingPlayer.photo : undefined),
      color: tp.color || (editingPlayer ? editingPlayer.color : undefined),
      linkedPlayerId: tp.id,
      linkedPlayerName: tp.name,
      linkedTeamId: tp.teamId,
      linkedTeamName: tp.teamName,
    });
    setLinkOpen(false);
  };
  const unlinkPlayer = (id: string) => {
    pushHistory();
    updatePlayer(id, { linkedPlayerId: undefined, linkedPlayerName: undefined, linkedTeamId: undefined, linkedTeamName: undefined });
  };


  const hitTest = (canvas: HTMLCanvasElement, P: Pt): Sel => {
    const ph = phasesRef.current[currentRef.current]; if (!ph) return null;
    const scale = cs(canvas);
    const distSeg = (p: Pt, a: Pt, b: Pt) => { const dx = b.x - a.x, dy = b.y - a.y; const L = dx * dx + dy * dy || 1; let tt = ((p.x - a.x) * dx + (p.y - a.y) * dy) / L; tt = Math.max(0, Math.min(1, tt)); return Math.hypot(p.x - (a.x + tt * dx), p.y - (a.y + tt * dy)); };
    for (let i = ph.players.length - 1; i >= 0; i--) { const p = ph.players[i]; const c = toPx(canvas, { x: p.x, y: p.y }); if (Math.hypot(P.x - c.x, P.y - c.y) < scale * 0.024 * 1.25) return { type: 'player', id: p.id }; }
    for (let i = ph.objects.length - 1; i >= 0; i--) {
      const o = ph.objects[i];

      if (
        (o.kind === 'triangle' || o.kind === 'square') &&
        Array.isArray(o.points)
      ) {
        const polygon = o.points.map((point) => toPx(canvas, point));
        let inside = false;

        for (
          let a = 0, b = polygon.length - 1;
          a < polygon.length;
          b = a++
        ) {
          const pa = polygon[a];
          const pb = polygon[b];
          const intersects =
            pa.y > P.y !== pb.y > P.y &&
            P.x <
              ((pb.x - pa.x) * (P.y - pa.y)) /
                ((pb.y - pa.y) || 0.00001) +
                pa.x;
          if (intersects) inside = !inside;
        }

        if (inside) return { type: 'object', id: o.id };

        for (let a = 0; a < polygon.length; a++) {
          const b = (a + 1) % polygon.length;
          if (distSeg(P, polygon[a], polygon[b]) < 12) {
            return { type: 'object', id: o.id };
          }
        }

        continue;
      }

      const c = toPx(canvas, { x: o.x, y: o.y });
      const rotation = -((o.rotation || 0) * Math.PI) / 180;
      const dx = P.x - c.x;
      const dy = P.y - c.y;
      const localX = dx * Math.cos(rotation) - dy * Math.sin(rotation);
      const localY = dx * Math.sin(rotation) + dy * Math.cos(rotation);
      const base = scale * 0.018 * (o.size || 1);
      const halfW = base * (o.scaleX || 1) * (o.kind === 'shootingMachine' ? 1.7 : o.kind === 'lateralBasket' ? 2.15 : 1.55);
      const halfH = base * (o.scaleY || 1) * (o.kind === 'shootingMachine' ? 2.15 : o.kind === 'lateralBasket' ? 1.35 : 1.55);
      if (Math.abs(localX) <= halfW && Math.abs(localY) <= halfH) {
        return { type: 'object', id: o.id };
      }
    }
    for (let i = ph.lines.length - 1; i >= 0; i--) {
      const l = ph.lines[i];
      if (l.action === 'freedraw' && l.points) { for (const q of l.points) { const c = toPx(canvas, q); if (Math.hypot(P.x - c.x, P.y - c.y) < 9) return { type: 'line', id: l.id }; } continue; }
      const poly = linePoly(canvas, l);
      for (let k = 1; k < poly.length; k++) { if (distSeg(P, poly[k - 1], poly[k]) < 9) return { type: 'line', id: l.id }; }
    }
    return null;
  };

  const startMove = (n: Pt, sel: SelItem[]) => {
    const ph = phases[current]; if (!ph) return;
    const orig = new Map<string, Player | Obj | Line>();
    sel.forEach((s) => {
      const arr = s.type === 'player' ? ph.players : s.type === 'object' ? ph.objects : ph.lines;
      const el = (arr as { id: string }[]).find((z) => z.id === s.id);
      if (el) orig.set(s.id, JSON.parse(JSON.stringify(el)));
    });
    if (!orig.size) return;
    moveStartRef.current = { start: n, orig }; movingRef.current = true; histPushedRef.current = false;
  };

  // appui long → ajout d'un point de contrôle (ms ajustable ; >600 pour éviter les ajouts accidentels)
  const LONGPRESS_MS = 700;
  const MOVE_TOL_PX = 10;
  const fireLongPress = () => {
    const pr = pressRef.current; if (!pr || pr.moved || pr.longFired) return;
    const canvas = canvasRef.current; if (!canvas) return;
    const ph = phasesRef.current[currentRef.current]; if (!ph) return;
    const l = ph.lines.find((z) => z.id === pr.lineId); if (!l || l.action === 'freedraw') return;
    const rot = ((l.rotation || 0) * Math.PI) / 180;
    const useRot = !!rot && !(l.action === 'shoot' && l.target === 'basket');
    // index du segment cliqué (sur la chaîne de waypoints affichée, donc en repère pivoté)
    const g = lineGeom(canvas, l);
    const way = [g.f, ...g.ctrls, g.t];
    const mid = { x: (g.f.x + g.t.x) / 2, y: (g.f.y + g.t.y) / 2 };
    const distSeg = (p: Pt, a: Pt, b: Pt) => { const dx = b.x - a.x, dy = b.y - a.y; const Lsq = dx * dx + dy * dy || 1; let tt = ((p.x - a.x) * dx + (p.y - a.y) * dy) / Lsq; tt = Math.max(0, Math.min(1, tt)); return Math.hypot(p.x - (a.x + tt * dx), p.y - (a.y + tt * dy)); };
    let k = 0, best = Infinity;
    for (let i = 0; i < way.length - 1; i++) { const d = distSeg(pr.startPx, way[i], way[i + 1]); if (d < best) { best = d; k = i; } }
    // position du nouveau point en repère NON pivoté (la rotation est ré-appliquée au dessin), puis normalisée au terrain
    const unrot = (p: Pt) => { if (!useRot) return p; const dx = p.x - mid.x, dy = p.y - mid.y; return { x: mid.x + dx * Math.cos(-rot) - dy * Math.sin(-rot), y: mid.y + dx * Math.sin(-rot) + dy * Math.cos(-rot) }; };
    const cN = toNc(canvas, unrot(pr.startPx));
    pushHistory();
    setPhases((prev) => prev.map((p, i) => {
      if (i !== currentRef.current) return p;
      return { ...p, lines: p.lines.map((z) => { if (z.id !== l.id) return z; const cur = z.ctrls ?? (z.ctrl ? [z.ctrl] : []); const next = cur.slice(); next.splice(k, 0, cN); return { ...z, ctrls: next, ctrl: undefined, points: undefined }; }) };
    }));
    setSelection([{ type: 'line', id: l.id }]);
    lineDragRef.current = { id: l.id, which: 'ctrl', index: k };
    pr.longFired = true; histPushedRef.current = true; // historique déjà empilé
  };

  const onPointerDown = (e: React.PointerEvent) => {
    const canvas = canvasRef.current; if (!canvas) return;
    (e.target as Element).setPointerCapture?.(e.pointerId);
    const n = getN(e);

    // mode placement séquentiel
    if (placeMode) {
      pushHistory();
      const num = (placeIdx % 5) + 1;
      const pl: Player = placeMode === 'att'
        ? { id: uid(), x: n.x, y: n.y, label: String(num), team: 'att', shape: 'circle', rotation: 0, size: 1, color: playerBaseColorsRef.current.attacker }
        : { id: uid(), x: n.x, y: n.y, label: 'X' + num, team: 'def', shape: 'circle', rotation: 0, size: 0.72, color: playerBaseColorsRef.current.defender };
      updatePhase((ph) => ({ ...ph, players: [...ph.players, pl] }));
      setPlaceIdx((i) => i + 1);
      return;
    }

    // outil Sélection → poignées de courbe / rotation / sélection / multi / déplacement / appui long
    if (tool.kind === 'action' && tool.action === 'select') {
      const P = getPx(e);
      // 1) poignées d'édition de la trajectoire sélectionnée (contrôle indexé / départ / arrivée)
      const lh = lineHandles(canvas);
      if (lh) {
        const near = (pt: Pt) => Math.hypot(P.x - pt.x, P.y - pt.y) < 16;
        for (let k = 0; k < lh.ctrls.length; k++) { if (near(lh.ctrls[k])) { lineDragRef.current = { id: lh.id, which: 'ctrl', index: lh.controlIndexes[k] }; histPushedRef.current = false; return; } }
        if (!lh.isShoot && near(lh.t)) { lineDragRef.current = { id: lh.id, which: 'to' }; histPushedRef.current = false; return; }
        if (near(lh.f)) { lineDragRef.current = { id: lh.id, which: 'from' }; histPushedRef.current = false; return; }
      }
      // 2) poignées placées sur les vrais sommets
      const resizeHandles = getResizeHandles(canvas);
      if (resizeHandles) {
        const vertexIndex = resizeHandles.points.findIndex(
          (handle) => Math.hypot(P.x - handle.x, P.y - handle.y) < 18
        );

        if (vertexIndex >= 0) {
          resizingRef.current = true;
          resizeStartRef.current = {
            id: resizeHandles.id,
            mode: resizeHandles.mode,
            vertexIndex,
            center:
              resizeHandles.mode === 'box'
                ? { x: resizeHandles.cx, y: resizeHandles.cy }
                : undefined,
            rotation:
              resizeHandles.mode === 'box'
                ? resizeHandles.rotation
                : undefined,
            baseRadius:
              resizeHandles.mode === 'box'
                ? Math.max(1, resizeHandles.baseRadius)
                : undefined,
          };
          histPushedRef.current = false;
          return;
        }
      }

      // 3) poignée de rotation (joueur / objet)
      const g = getSelGeom(canvas);
      if (g && Math.hypot(P.x - g.hx, P.y - g.hy) < 13) { rotatingRef.current = true; rotCenterRef.current = { x: g.cx, y: g.cy }; histPushedRef.current = false; return; }
      const hit = hitTest(canvas, P);
      if (e.shiftKey) {
        if (hit) setSelection((prev) => (prev.some((s) => s.type === hit.type && s.id === hit.id) ? prev.filter((s) => !(s.type === hit.type && s.id === hit.id)) : [...prev, hit]));
        return;
      }
      if (hit && hit.type === 'line') {
        // sélection immédiate + armement appui long (ajout d'un point de contrôle)
        if (!selection.some((s) => s.type === 'line' && s.id === hit.id)) setSelection([hit]);
        pressRef.current = { lineId: hit.id, startN: n, startPx: P, moved: false, longFired: false };
        if (pressTimerRef.current) window.clearTimeout(pressTimerRef.current);
        pressTimerRef.current = window.setTimeout(fireLongPress, LONGPRESS_MS);
        return;
      }
      if (hit) {
        const already = selection.some((s) => s.type === hit.type && s.id === hit.id);
        const sel = already ? selection : [hit];
        if (!already) setSelection(sel);
        startMove(n, sel);
        return;
      }
      setSelection([]);
      return;
    }

    if (tool.kind === 'player') {
      pushHistory();
      updatePhase((ph) => ({ ...ph, players: [...ph.players, { id: uid(), x: n.x, y: n.y, label: tool.label, team: tool.team, shape: tool.shape, coach: tool.coach, rotation: 0, size: tool.team === 'def' ? 0.72 : 1, color: tool.coach ? undefined : (tool.team === 'def' ? playerBaseColorsRef.current.defender : playerBaseColorsRef.current.attacker) }] }));
      return;
    }
    if (tool.kind === 'object') {
      if (tool.obj === 'text') {
        const v = window.prompt('Texte à afficher :', '');
        if (v && v.trim()) { pushHistory(); updatePhase((ph) => ({ ...ph, objects: [...ph.objects, { id: uid(), x: n.x, y: n.y, kind: 'text', text: v.trim(), rotation: 0 }] })); }
        return;
      }
      if (tool.obj === 'freedraw') {
        dragRef.current = { id: uid(), action: 'freedraw', from: n, to: n, points: [n], rotation: 0 };
        drawingRef.current = true; histPushedRef.current = false; render(); return;
      }
      if (tool.obj === 'straightLine' || tool.obj === 'straightArrow') {
        dragRef.current = { id: uid(), action: tool.obj, from: n, to: n, rotation: 0, color: '#0F0F12' };
        drawingRef.current = true; histPushedRef.current = false; render(); return;
      }
      pushHistory();
      updatePhase((ph) => {
        if (tool.obj !== 'handoff') {
          const defaultObjectColor = tool.obj === 'ball' ? '#E8743C' : tool.obj === 'cone' ? '#F05A16' : '#0F0F12';
          return { ...ph, objects: [...ph.objects, { id: uid(), ...(tool.obj==='shootingMachine'?machineBasketPosition(ph,n):{x:n.x,y:n.y}), kind: tool.obj, ...(tool.obj==='shootingMachine'?{ballCount:10,infiniteBalls:true,collectsShots:true}:{}), rotation: 0, size: tool.obj==='shootingMachine'?1.35:1, color: tool.obj==='shootingMachine'?'#6B1A2C':defaultObjectColor }] };
        }

        // Le H ne fige plus les joueurs au moment où on le pose.
        // La zone circulaire autour du H déterminera au moment du Next quels sont
        // les 2 attaquants réellement arrivés au main à main.
        showHint('Main à main : fais arriver les 2 attaquants concernés dans le cercle du H');

        return {
          ...ph,
          objects: [...ph.objects, { id: uid(), x: n.x, y: n.y, kind: 'handoff', rotation: 0, size: 1, color: '#0F0F12' }],
        };
      });
      return;
    }
    // « Donner ballon » : cliquer sur un joueur → associe/retire un ballon à ce joueur (multi-ballons)
    if (tool.kind === 'action' && tool.action === 'giveball') {
      const hit = hitTest(canvas, getPx(e));
      if (hit && hit.type === 'player') { giveBall(hit.id); setSelection([hit]); }
      else showHint('Clique sur un joueur pour lui donner le ballon');
      return;
    }
    if (tool.kind === 'action' && tool.action !== 'select') {
      const ph = phases[current]; if (!ph) return;
      // joueur source = joueur sélectionné (unique) sinon joueur sous le curseur
      let sourceId = (selection.length === 1 && selection[0].type === 'player') ? selection[0].id : null;
      if (!sourceId) { const h = hitTest(canvas, getPx(e)); if (h && h.type === 'player') { sourceId = h.id; setSelection([h]); } }
      const objectHit=selection.length===1&&selection[0].type==='object'?selection[0]:hitTest(canvas,getPx(e));
      const sourceMachine=tool.action==='pass'&&objectHit?.type==='object'?ph.objects.find(o=>o.id===objectHit.id&&o.kind==='shootingMachine'):undefined;
      if(sourceMachine)sourceId=null;
      if (!sourceId && !sourceMachine) { showHint('Sélectionne un joueur ou la machine pour une passe'); return; }
      if(sourceMachine && !sourceMachine.infiniteBalls && (machineReserves(ph.objects,orderedActions(ph))[sourceMachine.id]||0)<=0){showHint('La réserve de la machine est vide : ajoute des ballons ou un tir avec retour');return;}
      // logique ballon : dribble / passe / tir exigent le ballon ; cut / écran exigent de NE PAS l'avoir
      if ((tool.action === 'dribble' || tool.action === 'pass' || tool.action === 'shoot') && sourceId && !playerHasBallAtActionStart(sourceId)) {
        showHint('Ce joueur n’a pas le ballon'); return;
      }
      // départ ancré au joueur (sa position OU la fin de sa dernière action), jamais le point cliqué
      const startN = sourceMachine ? {x:sourceMachine.x,y:sourceMachine.y} : getPlayerCurrentPoint(sourceId!) || n;
      const isShoot = tool.action === 'shoot';
      const existingActions = orderedActions(ph);
      const hasBallAtPhaseStart = ph.players.some((p) => p.id === sourceId && playerBallCount(p) > 0);
      const isBallAction = tool.action === 'dribble' || tool.action === 'pass' || tool.action === 'shoot';
      // Si le joueur vient de recevoir le ballon dans cette même phase, son action doit s'enchaîner
      // après la passe précédente, sinon elle partirait en même temps que la passe.
      const shouldStartWithPrevious = !sourceMachine && existingActions.length > 0 && !(isBallAction && !hasBallAtPhaseStart);

      dragRef.current = {
        id: uid(),
        action: tool.action,
        sourcePlayerId: sourceId || undefined,
        sourceMachineId: sourceMachine?.id,
        from: startN,
        to: isShoot ? basketFor(courtType, startN) : n,
        rotation: 0,
        target: isShoot ? 'basket' : undefined,
        order: Date.now(),
        startMode: shouldStartWithPrevious ? 'withPrevious' : 'afterPrevious',
        duration: 1,
      };

      drawingRef.current = true; render();
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    // appui long en attente : si le doigt/souris bouge assez, on annule l'ajout et on passe en déplacement de la trajectoire
    const pr = pressRef.current;
    if (pr && !pr.longFired) {
      const P = getPx(e);
      if (Math.hypot(P.x - pr.startPx.x, P.y - pr.startPx.y) > MOVE_TOL_PX) {
        pr.moved = true;
        if (pressTimerRef.current) { window.clearTimeout(pressTimerRef.current); pressTimerRef.current = null; }
        pressRef.current = null;
        startMove(pr.startN, [{ type: 'line', id: pr.lineId }]);
        // on continue vers le bloc de déplacement ci-dessous (movingRef vient d'être armé)
      } else {
        return; // maintenu en place : on attend l'appui long, aucun déplacement
      }
    }
    // édition d'une poignée de trajectoire (départ / arrivée / point de contrôle indexé)
    if (lineDragRef.current) {
      if (!histPushedRef.current) { pushHistory(); histPushedRef.current = true; }
      const n = getN(e); const { id, which, index } = lineDragRef.current;
      setPhases((prev) => prev.map((p, i) => {
        if (i !== currentRef.current) return p;
        return { ...p, lines: p.lines.map((z) => {
          if (z.id !== id) return z;
          if (which === 'from') return { ...z, from: n, points: anchoredScannedPath(z, n, z.to) };
          if (which === 'to') return z.action === 'pass' && z.targetPlayerId
            ? { ...z, to: n, points: anchoredScannedPath(z, z.from, n), targetMode: 'player' as const, createdTargetPoint: n }
            : { ...z, to: n, points: anchoredScannedPath(z, z.from, n) };
          const cur = z.ctrls ?? (z.ctrl ? [z.ctrl] : []);
          const next = cur.slice();
          if (index != null && index < next.length) next[index] = n; else next.push(n);
          const anchor = index === undefined ? undefined : cur[index];
          const points = z.points && z.points.length > 2 && anchor
            ? z.points.map((point, j, path) => {
                const t = j / (path.length - 1);
                const weight = 1 - Math.abs(2 * t - 1);
                return { x: point.x + (n.x - anchor.x) * weight, y: point.y + (n.y - anchor.y) * weight };
              })
            : undefined;
          return { ...z, ctrls: next, ctrl: undefined, points };
        }) };
      }));
      return;
    }
    // déplacement libre d'un sommet du triangle/carré
    if (resizingRef.current && resizeStartRef.current) {
      if (!histPushedRef.current) {
        pushHistory();
        histPushedRef.current = true;
      }

      const start = resizeStartRef.current;
      const pointerN = getN(e);

      setPhases((prev) =>
        prev.map((phase, index) => {
          if (index !== currentRef.current) return phase;

          return {
            ...phase,
            objects: phase.objects.map((object) => {
              if (object.id !== start.id) return object;

              if (
                start.mode === 'vertex' &&
                start.vertexIndex != null &&
                (object.kind === 'triangle' || object.kind === 'square')
              ) {
                const canvas = canvasRef.current;
                if (!canvas) return object;

                const existing =
                  Array.isArray(object.points) && object.points.length >= 3
                    ? object.points.map((point) => ({ ...point }))
                    : (objectPolygonPointsPx(canvas, object) || []).map((point) =>
                        toNc(canvas, point)
                      );

                if (!existing[start.vertexIndex]) return object;

                existing[start.vertexIndex] = {
                  x: Math.max(0, Math.min(1, pointerN.x)),
                  y: Math.max(0, Math.min(1, pointerN.y)),
                };

                const center = existing.reduce(
                  (acc, point) => ({
                    x: acc.x + point.x / existing.length,
                    y: acc.y + point.y / existing.length,
                  }),
                  { x: 0, y: 0 }
                );

                return {
                  ...object,
                  x: center.x,
                  y: center.y,
                  points: existing,
                  rotation: 0,
                  scaleX: 1,
                  scaleY: 1,
                };
              }

              if (
                start.mode === 'box' &&
                start.center &&
                start.rotation != null &&
                start.baseRadius
              ) {
                const P = getPx(e);
                const dx = P.x - start.center.x;
                const dy = P.y - start.center.y;
                const localX =
                  dx * Math.cos(-start.rotation) -
                  dy * Math.sin(-start.rotation);
                const localY =
                  dx * Math.sin(-start.rotation) +
                  dy * Math.cos(-start.rotation);

                return {
                  ...object,
                  scaleX: Math.max(0.02, Math.abs(localX) / start.baseRadius),
                  scaleY: Math.max(0.02, Math.abs(localY) / start.baseRadius),
                };
              }

              return object;
            }),
          };
        })
      );
      return;
    }

    // rotation (sélection unique)
    if (rotatingRef.current && rotCenterRef.current && selectionRef.current.length === 1) {
      if (!histPushedRef.current) { pushHistory(); histPushedRef.current = true; }
      const P = getPx(e); const c = rotCenterRef.current;
      const deg = (Math.atan2(P.y - c.y, P.x - c.x) * 180) / Math.PI + 90;
      const sel = selectionRef.current[0];
      setPhases((prev) => prev.map((p, i) => {
        if (i !== currentRef.current) return p;
        if (sel.type === 'player') return { ...p, players: p.players.map((z) => (z.id === sel.id ? { ...z, rotation: deg } : z)) };
        if (sel.type === 'object') return { ...p, objects: p.objects.map((z) => (z.id === sel.id ? { ...z, rotation: deg } : z)) };
        return { ...p, lines: p.lines.map((z) => (z.id === sel.id ? { ...z, rotation: deg } : z)) };
      }));
      return;
    }
    // déplacement (groupé)
    if (movingRef.current && moveStartRef.current) {
      if (!histPushedRef.current) { pushHistory(); histPushedRef.current = true; }
      const n = getN(e); const { start, orig } = moveStartRef.current; const dx = n.x - start.x, dy = n.y - start.y;
      setPhases((prev) => prev.map((p, i) => {
        if (i !== currentRef.current) return p;
        const mvP = (el: Player | Obj) => {
          const o = orig.get(el.id) as Player | Obj | undefined;
          if (!o) return el;

          const moved = {
            ...el,
            x: Math.max(0, Math.min(1, o.x + dx)),
            y: Math.max(0, Math.min(1, o.y + dy)),
          };

          if ('points' in o && Array.isArray(o.points)) {
            return {
              ...moved,
              points: o.points.map((point) => ({
                x: Math.max(0, Math.min(1, point.x + dx)),
                y: Math.max(0, Math.min(1, point.y + dy)),
              })),
            };
          }

          return 'kind' in moved && moved.kind==='shootingMachine' ? {...moved,...machineBasketPosition(p,moved)} : moved;
        };
        const mvL = (el: Line) => {
          const o = orig.get(el.id) as Line | undefined; if (!o) return el;
          const oc = o.ctrls ?? (o.ctrl ? [o.ctrl] : []);
          return { ...el, from: { x: o.from.x + dx, y: o.from.y + dy }, to: { x: o.to.x + dx, y: o.to.y + dy }, ctrls: oc.length ? oc.map((c) => ({ x: c.x + dx, y: c.y + dy })) : undefined, ctrl: undefined, points: o.points ? o.points.map((q) => ({ x: q.x + dx, y: q.y + dy })) : undefined };
        };
        return { ...p, players: p.players.map(mvP) as Player[], objects: p.objects.map(mvP) as Obj[], lines: p.lines.map(mvL) };
      }));
      return;
    }
    // tracé en cours
    if (!drawingRef.current || !dragRef.current) return;
    const n = getN(e); const d = dragRef.current;
    if (d.action === 'freedraw' && d.points) d.points.push(n); else d.to = n;
    render();
  };

  const onPointerUp = (e?: React.PointerEvent) => {
    if (pressTimerRef.current) { window.clearTimeout(pressTimerRef.current); pressTimerRef.current = null; }
    pressRef.current = null;
    if (lineDragRef.current) { lineDragRef.current = null; return; }
    if (resizingRef.current) {
      resizingRef.current = false;
      resizeStartRef.current = null;
      return;
    }
    if (rotatingRef.current) { rotatingRef.current = false; rotCenterRef.current = null; return; }
    if (movingRef.current) { movingRef.current = false; moveStartRef.current = null; return; }
    if (drawingRef.current && dragRef.current) {
      const d = dragRef.current;
      const ph = phases[current];
      if (d.action === 'pass') {
        // la passe doit arriver sur un joueur (jeton ou fin de sa dernière action existante), sinon elle n'est pas créée
        const targetId = ph ? findPlayerAt(ph, d.to, d.sourcePlayerId) : null;
        const hit=canvasRef.current&&e?hitTest(canvasRef.current,getPx(e)):null;
        const machine=hit?.type==='object'?ph?.objects.find(o=>o.id===hit.id&&o.kind==='shootingMachine'&&o.id!==d.sourceMachineId):null;
        if(machine){pushHistory();updatePhase(p=>({...p,lines:[...p.lines,{...d,to:{x:machine.x,y:machine.y},targetMachineId:machine.id}]}));}
        else if (!targetId) { showHint('La passe doit arriver sur un joueur ou une autre machine'); }
        else if (ph) {
          pushHistory();
          // cible figée = position du joueur cible au moment de la création (ses actions futures ne déplaceront pas la passe)
          const tgt = getPlayerCurrentPoint(targetId) || playerLogicalPosN(ph, targetId) || d.to;
          updatePhase((p) => ({ ...p, lines: [...p.lines, { ...d, to: tgt, targetPlayerId: targetId, targetMode: 'player', createdTargetPoint: tgt }] }));
        }
      } else {
        if (d.action === 'shoot' && ph) {
          // Si le geste est relâché sur un panier latéral, ce panier devient uniquement la cible
          // de CE tir. Sinon le comportement historique vers le panier du terrain est conservé.
          const canvas = canvasRef.current;
          const releaseHit = canvas && e ? hitTest(canvas, getPx(e)) : null;
          const targetObject = releaseHit?.type === 'object'
            ? ph.objects.find((o) => o.id === releaseHit.id && o.kind === 'lateralBasket')
            : null;
          const shot = targetObject
            ? { ...d, target: 'basket' as const, targetBasketId: targetObject.id, to: { x: targetObject.x, y: targetObject.y } }
            : { ...d, target: 'basket' as const, targetBasketId: undefined, to: basketFor(courtType, d.from) };
          const machine=collectorForBasket(ph.objects,shot.to);
          const returningShot={...shot,returnMachineId:machine?.id};
          pushHistory();
          updatePhase((p) => ({ ...p, lines: [...p.lines, returningShot] }));
          if (targetObject) showHint('Tir dirigé vers le panier latéral');
        } else {
          const ok = d.action === 'freedraw' ? (d.points!.length > 1) : (Math.hypot(d.to.x - d.from.x, d.to.y - d.from.y) > 0.01);
          if (ok) { pushHistory(); updatePhase((p) => ({ ...p, lines: [...p.lines, d] })); }
        }
      }
    }
    drawingRef.current = false; dragRef.current = null; render();
  };

  // ----------------------- Sélection : rotation / suppr / dup / z-order -----------------------
  const rotateSelected = (delta: number) => {
    if (!selection.length) return;
    pushHistory();
    const has = (t: string, id: string) => selection.some((s) => s.type === t && s.id === id);
    setPhases((prev) => prev.map((p, i) => {
      if (i !== current) return p;
      return {
        ...p,
        players: p.players.map((z) => (has('player', z.id) ? { ...z, rotation: (z.rotation || 0) + delta } : z)),
        objects: p.objects.map((z) => (has('object', z.id) ? { ...z, rotation: (z.rotation || 0) + delta } : z)),
        lines: p.lines.map((z) => (has('line', z.id) ? { ...z, rotation: (z.rotation || 0) + delta } : z)),
      };
    }));
  };
  const deleteSelected = () => {
    if (!selection.length) return;
    pushHistory();
    const has = (t: string, id: string) => selection.some((s) => s.type === t && s.id === id);
    setPhases((prev) => prev.map((p, i) => {
      if (i !== current) return p;
      return {
        ...p,
        players: p.players.filter((z) => !has('player', z.id)),
        objects: p.objects.filter((z) => !has('object', z.id)),
        lines: p.lines.filter((z) => !has('line', z.id) && !(z.sourceMachineId && has('object',z.sourceMachineId)) && !(z.targetMachineId && has('object',z.targetMachineId))).map(z=>({...z,...(z.returnMachineId&&has('object',z.returnMachineId)?{returnMachineId:undefined}:{}),...(z.returnPlayerId&&has('player',z.returnPlayerId)?{returnPlayerId:undefined}:{})})),
      };
    }));
    setSelection([]); setEditingId(null);
  };
  const duplicateSelected = () => {
    if (!selection.length) return;
    pushHistory();
    const has = (t: string, id: string) => selection.some((s) => s.type === t && s.id === id);
    const newSel: SelItem[] = [];
    setPhases((prev) => prev.map((p, i) => {
      if (i !== current) return p;
      const np = [...p.players], no = [...p.objects], nl = [...p.lines];
      p.players.forEach((o) => { if (has('player', o.id)) { const id = uid(); np.push({ ...o, id, x: Math.min(0.97, o.x + 0.04), y: Math.min(0.97, o.y + 0.04), hasBall: false, ballCount: 0 }); newSel.push({ type: 'player', id }); } });
      p.objects.forEach((o) => { if (has('object', o.id)) { const id = uid(); no.push({ ...o, id, ...(o.kind==='shootingMachine'?machineBasketPosition(p,o):{x:Math.min(0.97,o.x+0.04),y:Math.min(0.97,o.y+0.04)}) }); newSel.push({ type: 'object', id }); } });
      p.lines.forEach((o) => { if (has('line', o.id)) { const id = uid(); const oc = o.ctrls ?? (o.ctrl ? [o.ctrl] : []); nl.push({ ...o, id, from: { x: o.from.x + 0.04, y: o.from.y + 0.04 }, to: { x: o.to.x + 0.04, y: o.to.y + 0.04 }, ctrls: oc.length ? oc.map((c) => ({ x: c.x + 0.04, y: c.y + 0.04 })) : undefined, ctrl: undefined, points: o.points ? o.points.map((q) => ({ x: q.x + 0.04, y: q.y + 0.04 })) : undefined }); newSel.push({ type: 'line', id }); } });
      return { ...p, players: np, objects: no, lines: nl };
    }));
    setSelection(newSel);
  };
  // z-order : réordonne chaque élément sélectionné dans son tableau (front/back/avant/arrière)
  const reorder = (mode: 'front' | 'back' | 'fwd' | 'bwd') => {
    if (!selection.length) return;
    pushHistory();
    const has = (t: string, id: string) => selection.some((s) => s.type === t && s.id === id);
    const reArr = <T extends { id: string }>(arr: T[], t: string): T[] => {
      let a = [...arr];
      const idxs = a.map((el, i) => (has(t, el.id) ? i : -1)).filter((i) => i >= 0);
      if (!idxs.length) return a;
      if (mode === 'front') { const sel = idxs.map((i) => a[i]); a = a.filter((_, i) => !idxs.includes(i)); a = [...a, ...sel]; }
      else if (mode === 'back') { const sel = idxs.map((i) => a[i]); a = a.filter((_, i) => !idxs.includes(i)); a = [...sel, ...a]; }
      else if (mode === 'fwd') { for (let k = idxs.length - 1; k >= 0; k--) { const i = idxs[k]; if (i < a.length - 1) { [a[i], a[i + 1]] = [a[i + 1], a[i]]; } } }
      else { for (let k = 0; k < idxs.length; k++) { const i = idxs[k]; if (i > 0) { [a[i], a[i - 1]] = [a[i - 1], a[i]]; } } }
      return a;
    };
    setPhases((prev) => prev.map((p, i) => (i === current ? { ...p, players: reArr(p.players, 'player'), objects: reArr(p.objects, 'object'), lines: reArr(p.lines, 'line') } : p)));
  };

// ----------------------- Toolbar -----------------------
const clearTerrain = () => {
  pushHistory();
  updatePhase((ph) => ({ ...ph, players: [], objects: [], lines: [] }));
  setSelection([]);
};
const captureAllPhaseImages = async () => {
  const canvas = canvasRef.current;
  if (!canvas) throw new Error("Le terrain n’est pas prêt. Réessaie dans un instant.");
  const previous = currentRef.current;
  const phaseCount = phasesRef.current.length;
  const images: string[] = [];
  // Capture statique de toutes les phases, même pendant la lecture d’une option.
  // Aucun setCurrent/RAF entre deux captures : React et l’animation ne peuvent
  // ni remplacer la phase courante ni suspendre l’insertion en arrière-plan.
  stopAnim();
  try {
    for (let i = 0; i < phaseCount; i++) {
      currentRef.current = i;
      render({ editingGuides: false });
      const image = canvas.toDataURL("image/png");
      if (!image.startsWith("data:image/png")) throw new Error(`La phase ${i + 1} n’a pas pu être capturée.`);
      images.push(image);
    }
    return images;
  } catch (error) {
    throw new Error(`Impossible de préparer tous les schémas. Aucun dessin n’a été retiré. ${error instanceof Error ? error.message : ''}`);
  } finally {
    currentRef.current = previous;
    render();
  }
};

useEffect(() => {
  const id = new URLSearchParams(window.location.search).get("scoutingEditor");
  if (!id || !window.opener) return;
  setScoutingEditor(true);
  scoutingTransferId.current = id;
  let alive = true;
  const receive = async (event: MessageEvent) => {
    if (event.origin !== window.location.origin || event.source !== window.opener || event.data?.id !== id) return;
    if (event.data.type === "mybasket:scouting-drawing:ack") {
      setScoutingSaving(false);
      if (event.data.accepted) window.close();
      else showHint("Le play n’est plus disponible dans le scouting ouvert.");
      return;
    }
    if (event.data.type !== "mybasket:scouting-drawing:input") return;
    const input = event.data.input as ScoutingDrawingInput;
    const schema = input.schema;
    const sourcePhases = Array.isArray(schema?.phases) ? schema.phases as Phase[] : [];
    const sourceIndex = typeof schema?.current === "number" ? schema.current : 0;
    const phase = sourcePhases[sourceIndex];
    const background = input.background || (!phase ? input.image : "");
    const court = schema?.courtType === "full" ? "full" : "half";
    if (background) {
      try {
        const image = new Image();
        image.crossOrigin = "anonymous";
        image.src = background;
        await image.decode();
        if (!alive) return;
        scoutingBackground.current = image;
        scoutingBackgroundUrl.current = background;
      } catch {
        showHint("Impossible de charger le schéma d’origine.");
        return;
      }
    }
    if (!alive) return;
    const courtType = !phase && scoutingBackground.current && scoutingBackground.current.naturalHeight > scoutingBackground.current.naturalWidth ? "full" : court;
    const loaded: Phase[] = [phase ? structuredClone(phase) : emptyPhase()];
    setTitle(input.title);
    setCourtType(courtType); courtRef.current = courtType;
    if (schema?.courtStyle) applyCourtStyle(schema.courtStyle as Parameters<typeof applyCourtStyle>[0]);
    if (schema?.courtBranding) applyCourtBranding(schema.courtBranding as Parameters<typeof applyCourtBranding>[0]);
    phasesRef.current = loaded; currentRef.current = 0;
    setPhases(loaded); setCurrent(0); setSelection([]); setPast([]); setFuture([]);
    setScoutingReady(true);
  };
  window.addEventListener("message", receive);
  window.opener.postMessage({ type: "mybasket:scouting-drawing:ready", id }, window.location.origin);
  return () => { alive = false; window.removeEventListener("message", receive); };
  // This mode loads a single transfer for the lifetime of the window.
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, []);

const insertScoutingDrawing = async () => {
  if (!scoutingReady || scoutingSaving || !window.opener || window.opener.closed) {
    showHint("Garde le scouting ouvert pour y insérer le dessin.");
    return;
  }
  setScoutingSaving(true);
  try {
    const images = await captureAllPhaseImages();
    const phaseIndex = currentRef.current;
    const image = await uploadSchemaImage(images[phaseIndex], "exercices/scouting-drawings");
    const result: ScoutingDrawing = { image, background: scoutingBackgroundUrl.current, schema: {
      phases: [structuredClone(phasesRef.current[phaseIndex])], current: 0, courtType: courtRef.current,
      courtStyle: courtStyleRef.current, courtBranding: courtBrandingRef.current,
    } };
    window.opener.postMessage({ type: "mybasket:scouting-drawing:result", id: scoutingTransferId.current, result }, window.location.origin);
    window.setTimeout(() => setScoutingSaving(false), 5000);
  } catch {
    setScoutingSaving(false);
    showHint("Impossible d’insérer le dessin. Réessaie avant de fermer cette fenêtre.");
  }
};

const uploadPhaseImages = async (images: string[], folder: string) => {
  const urls: string[] = [];
  // Each phase has its own file. Keep the saved order while limiting simultaneous uploads.
  for (let start = 0; start < images.length; start += 3) {
    const batch = images.slice(start, start + 3);
    const uploaded = await Promise.allSettled(batch.map((image, offset) =>
      uploadSchemaImage(image, folder, `phase-${start + offset + 1}.png`)
    ));
    for (const result of uploaded) {
      if (result.status === 'rejected') throw result.reason;
      urls.push(result.value);
    }
  }
  return urls;
};

const captureDiagramPng = (canvas: HTMLCanvasElement) => {
  try {
    render({ editingGuides: false });
    return canvas.toDataURL("image/png");
  } finally {
    render();
  }
};

const exportPng = () => {
  const c = canvasRef.current;
  if (!c) return;

  const a = document.createElement("a");
  a.download = `${title || "play"}.png`;
  a.href = captureDiagramPng(c);
  a.click();
};

// ----------------------- Mode "exercice" : Plaquette → fiche exercice -----------------------
const LOAD_KEY = "mybasket_plaquette_load";
const GAMEPLAN_PENDING_KEY = "mybasket_gameplan_pending_system";
const GAMEPLAN_RETURN_URL = "/mon-compte?tab=management&module=gameplan";
const SCOUTING_RETURN_URL = "/mon-compte?tab=management&module=gameplan&gamePlanTab=scout";

const markManagementGamePlanReturn = () => {
  try {
    localStorage.setItem("mybasket_account_tab", "management");
    localStorage.setItem("mybasket_mon_compte_tab", "management");
    localStorage.setItem("mybasket_management_tab", "gameplan");
    localStorage.setItem("mybasket_management_module", "gameplan");
    sessionStorage.setItem("mybasket_account_tab", "management");
    sessionStorage.setItem("mybasket_management_module", "gameplan");
  } catch {}
};

const isScoutingReturnContext = () => {
  if (typeof window === "undefined") return false;
  const params = new URLSearchParams(window.location.search);
  if (["exercise", "systeme"].includes(params.get("return") || "")) return false;
  return params.get("scouting") === "1" || !!drawingSessionStorage.getItem("mybasket_scouting_pending");
};

const isGamePlanReturnContext = () => {
  if (typeof window === "undefined") return false;
  const params = new URLSearchParams(window.location.search);
  if (["exercise", "systeme"].includes(params.get("return") || "")) return false;
  return (
    params.get("return") === "game-plan" ||
    params.get("target") === "gameplan" ||
    !!localStorage.getItem(GAMEPLAN_PENDING_KEY)
  );
};

useEffect(() => {
  let alive = true;

  const loadFromTransfer = async () => {
    const params = new URLSearchParams(window.location.search);
    if (params.has("scoutingEditor")) return;
    const explicitExerciseReturn = params.get("return") === "exercise";
    const explicitSystemReturn = params.get("return") === "systeme";
    const shootingGrid = parseShootingGridDrawing(params);
    let loadShootingSchema = async (): Promise<any> => null;
    if (shootingGrid) {
      setExoInsertMode(true);
      setShootingGridPending(true);
      setScoutingPending(false);
      if (shootingGrid.imageIndex == null) return;
      loadShootingSchema = async () => {
        const { data: grid, error } = await createClient().from(shootingGridDrawingTable(shootingGrid.scope))
          .select("court_schema_url,court_schema_data").eq("id",shootingGrid.id).single();
        if (error || !grid) throw new Error("Impossible de charger le schéma de cette grille.");
        const image = shootingGridImages(grid)[shootingGrid.imageIndex!];
        const schema = image && shootingGridSchemaForImage(grid,image);
        if (!schema) throw new Error("Ce schéma ne contient pas de dessin modifiable.");
        return schema;
      };
    }
    const hasReturnPath = !!drawingSessionStorage.getItem(RETURN_KEY);
    const hasExerciseTarget =
      !!drawingSessionStorage.getItem("mybasket_current_exercise_id") ||
      !!drawingSessionStorage.getItem("mybasket_edit_exercise_id");

    // Le bouton Insérer dépend du contexte de retour, jamais de la réussite
    // du chargement d'un ancien payload de schéma.
    if (alive && !shootingGrid) setExoInsertMode(hasReturnPath || explicitExerciseReturn || explicitSystemReturn || hasExerciseTarget);
    if (alive && !shootingGrid) setShootingGridPending(!explicitExerciseReturn&&!explicitSystemReturn&&!!drawingSessionStorage.getItem("mybasket_shooting_grid_pending"));
    if (alive && !shootingGrid) setScoutingPending(!explicitExerciseReturn&&!explicitSystemReturn&&!!drawingSessionStorage.getItem("mybasket_scouting_pending"));

    try {
      const loadToken = drawingLoadTokenRef.current;
      const data = shootingGrid ? await loadShootingSchema() : await getPlaquetteTransfer<any>(LOAD_KEY);
      if (!data || !alive || loadToken !== drawingLoadTokenRef.current) return;

      const loadedPhases = Array.isArray(data.phases) ? linkImportedDrawingPhases(data.phases as Phase[]) : [];
      const loadedCurrent =
        typeof data.current === "number"
          ? data.current
          : typeof data.phaseIndex === "number"
          ? data.phaseIndex
          : 0;

      const safeCurrent =
        loadedPhases.length > 0
          ? Math.min(Math.max(loadedCurrent, 0), loadedPhases.length - 1)
          : 0;

      if (data.title) setTitle(data.title);
      if (data.courtType === "half" || data.courtType === "full") {
        setCourtType(data.courtType);
        courtRef.current = data.courtType;
      }
      if (data.sheet) setSheet(data.sheet);
      if (data.courtStyle) applyCourtStyle(data.courtStyle);
      if (data.courtBranding) applyCourtBranding(data.courtBranding);
      if (loadedPhases.length > 0) {
        phasesRef.current = loadedPhases;
        setPhases(loadedPhases);
      }

      currentRef.current = safeCurrent;
      setCurrent(safeCurrent);
      setSelection([]);
      selectionRef.current = [];
      setPast([]);
      setFuture([]);

      window.setTimeout(() => {
        // A late initial repaint must not restore an earlier phase over a new option/edit.
        if (!alive || phasesRef.current !== loadedPhases || currentRef.current !== safeCurrent) return;
        phasesRef.current = loadedPhases;
        currentRef.current = safeCurrent;
        if (data.courtType === "half" || data.courtType === "full") {
          courtRef.current = data.courtType;
        }
        render();
      }, 200);

      if (shootingGrid) shootingSchemaLoaded.current = loadedPhases.length > 0;
      else await removePlaquetteTransfer(LOAD_KEY);
    } catch (error) {
      console.error("Erreur chargement plaquette :", error);
      if (shootingGrid && alive) setInsertionError(error instanceof Error ? error.message : "Impossible de charger le schéma.");
      // Ne surtout pas masquer le bouton Insérer ici.
    }
  };

  void loadFromTransfer();
  return () => { alive = false; };
}, []);

// Capture toutes les phases, les upload dans le bucket Storage et construit
// le payload commun à tous les flux : insertion retour + création directe.
// La plaquette ne sauvegarde plus un play isolé : elle alimente toujours
// une fiche Exercice ou une fiche Système.
const buildPlaquetteResult = async (opts: {
  isSysteme: boolean;
  targetId: string;
  schemaGroupId: string;
  editIndex: number | null;
  captureVideo?: boolean;
  transfer?: boolean;
}) => {
  const { isSysteme, targetId, schemaGroupId, editIndex, captureVideo = false } = opts;

  const fullPhases = structuredClone(phasesRef.current);
  const phaseImagesBase64 = await captureAllPhaseImages();
  if (phaseImagesBase64.length !== fullPhases.length) throw new Error("Toutes les phases doivent être capturées avant l’insertion.");
  if (phaseImagesBase64.length === 0) throw new Error("Aucune phase capturée");

  const folder = isSysteme
    ? `exercices/systemes-${targetId}/schemas/${schemaGroupId}`
    : `exercices/${targetId}/schemas/${schemaGroupId}`;

  // La fiche exercice sait déjà envoyer ses images au clic Sauvegarder.
  // Insérer reste donc un transfert local, sans attendre le réseau/Supabase.
  const localFormInsert = ["exercise", "systeme"].includes(new URLSearchParams(window.location.search).get("return") || "");
  const uploadedUrls = localFormInsert ? phaseImagesBase64 : await uploadPhaseImages(phaseImagesBase64, folder);

  let schemaVideo: string | null = null;
  if (isSysteme && captureVideo) {
    try {
      const canvas = canvasRef.current;
      if (canvas && typeof MediaRecorder !== 'undefined' && typeof canvas.captureStream === 'function') {
        const supported = ['video/mp4;codecs=avc1.42E01E','video/mp4','video/webm;codecs=vp9','video/webm;codecs=vp8','video/webm'].find(t=>MediaRecorder.isTypeSupported(t));
        if (supported) {
          const stream = canvas.captureStream(30);
          const recorder = new MediaRecorder(stream,{mimeType:supported,videoBitsPerSecond:6_000_000});
          const chunks:BlobPart[]=[];
          recorder.ondataavailable=e=>{if(e.data?.size)chunks.push(e.data)};
          const stopped=new Promise<void>(resolve=>{recorder.onstop=()=>resolve()});
          recorder.start();
          await playWholeForRecording();
          await new Promise(r=>setTimeout(r,300));
          recorder.stop(); await stopped;
          const blob=new Blob(chunks,{type:supported});
          if(blob.size){
            const supabase=createClient(); const {data:{user}}=await supabase.auth.getUser();
            if(user){
              const ext=supported.startsWith('video/mp4')?'mp4':'webm';
              const path=`${user.id}/systemes/${targetId}/animations/${schemaGroupId}.${ext}`;
              const up=await supabase.storage.from('exercise-videos').upload(path,blob,{contentType:supported,upsert:true});
              if(!up.error){schemaVideo=supabase.storage.from('exercise-videos').getPublicUrl(path).data.publicUrl;}
              else console.warn('Upload animation système impossible',up.error);
            }
          }
        }
      }
    } catch (e) { console.warn('Capture automatique animation système impossible',e); }
  }


  const schemaDataList = uploadedUrls.map((url, phaseIndex) => ({
    title: `${title || "Schéma"} - Phase ${phaseIndex + 1}`,
    schemaGroupId,
    phaseIndex,
    courtType: courtRef.current,
    courtStyle: courtStyleRef.current,
    courtBranding: courtBrandingRef.current,
    phases: fullPhases,
    sheet,
    current: phaseIndex,
    imageData: url,
    phaseImages: uploadedUrls,
    editable: true,
  }));

  const result = {
    targetType: isSysteme ? "systeme" : "exercise",
    targetId,
    editIndex,
    schemaGroupId,
    title: title || "",
    courtType: courtRef.current,
    courtStyle: courtStyleRef.current,
    courtBranding: courtBrandingRef.current,
    schemaImages: uploadedUrls,
    schemaDataList,
    schemaVideo,
  };

  if (opts.transfer !== false) await setPlaquetteTransfer(RESULT_KEY, result);
  return { uploadedUrls, schemaDataList, result };
};

// Flux RETOUR : ouvert depuis /exercices/creer ou /systemes/creer.
// On réutilise l'ID / le type existants puis on revient sur la page de création.
const saveAndInsertToExo = async () => {
  if (insertionPending.current || saving) return;
  const canvas = canvasRef.current;
  if (!canvas) {
    alert("Canvas introuvable");
    return;
  }

  const previousCurrent = currentRef.current;
  insertionPending.current = true;
  setInsertionError('');
  setInsertionStatus(`Insertion des ${phasesRef.current.length} schémas…`);
  // Laisser le navigateur afficher le retour visuel avant la capture synchrone.
  await new Promise(resolve => window.setTimeout(resolve, 0));
  try {
    const params = new URLSearchParams(window.location.search);
    const shootingGrid = parseShootingGridDrawing(params);
    if (shootingGrid) {
      if (shootingGrid.imageIndex != null && !shootingSchemaLoaded.current) throw new Error("Le schéma d’origine doit être chargé avant de l’insérer.");
      const db = createClient();
      const table = shootingGridDrawingTable(shootingGrid.scope);
      const { data: grid, error } = await db.from(table).select("court_schema_url,court_schema_data,updated_at").eq("id",shootingGrid.id).single();
      if (error || !grid) throw new Error("Cette grille de tir est indisponible.");
      const image = shootingGrid.imageIndex == null ? undefined : shootingGridImages(grid)[shootingGrid.imageIndex];
      const schema = image ? shootingGridSchemaForImage(grid,image) : undefined;
      if (shootingGrid.imageIndex != null && !schema) throw new Error("Le schéma d’origine a changé. Rouvre la grille avant de le modifier.");
      const schemaGroupId = typeof schema?.schemaGroupId === "string" ? schema.schemaGroupId : crypto.randomUUID();
      const { result } = await buildPlaquetteResult({ isSysteme:false, targetId:shootingGrid.id, schemaGroupId, editIndex:null, transfer:false });
      const merged = appendShootingGridSchemas(grid,result, image && !schema?.schemaGroupId ? image : undefined);
      const update = db.from(table).update({
        court_schema_url:merged.schemaImages[0],
        court_schema_data:merged,
        updated_at:new Date().toISOString(),
      }).eq("id",shootingGrid.id);
      const { data: saved, error: saveError } = await (grid.updated_at ? update.eq("updated_at",grid.updated_at) : update.is("updated_at",null)).select("id").maybeSingle();
      if (saveError || !saved) throw new Error("Impossible d’enregistrer le schéma sur cette grille.");
      const returnUrl = new URL(shootingGridReturnUrl(shootingGrid),window.location.origin);
      returnUrl.searchParams.set("schemaInserted","1");
      window.location.assign(returnUrl.href);
      return;
    }
    const explicitForm = new URLSearchParams(window.location.search).get("return");
    const roomRaw = drawingSessionStorage.getItem(explicitForm === "systeme"
      ? "mybasket_system_schema_room" : "mybasket_exercise_schema_room");
    const room = roomRaw === null ? 50 : Number(roomRaw);
    if ((explicitForm === "exercise" || explicitForm === "systeme") && Number.isFinite(room) && phasesRef.current.length > room) {
      throw new Error(`La fiche peut encore recevoir ${room} phases (50 maximum). Tes ${phasesRef.current.length} phases sont conservées ici ; aucune insertion partielle n’a été faite.`);
    }
    const returnPath = drawingSessionStorage.getItem(RETURN_KEY) || "";
    const fromGamePlan = isGamePlanReturnContext();
    const fromScouting = isScoutingReturnContext();

    const isSysteme = explicitForm !== "exercise" && (explicitForm === "systeme" ||
      fromGamePlan || fromScouting ||
      returnPath.includes("/systemes") ||
      !!drawingSessionStorage.getItem("mybasket_current_system_id") ||
      !!drawingSessionStorage.getItem("mybasket_edit_system_id") ||
      !!drawingSessionStorage.getItem("mybasket_edit_systeme_id"));

    const targetId = isSysteme
      ? drawingSessionStorage.getItem("mybasket_current_system_id") ||
        drawingSessionStorage.getItem("mybasket_edit_system_id") ||
        drawingSessionStorage.getItem("mybasket_edit_systeme_id") ||
        crypto.randomUUID()
      : drawingSessionStorage.getItem("mybasket_current_exercise_id") ||
        drawingSessionStorage.getItem("mybasket_edit_exercise_id") ||
        crypto.randomUUID();

    const editIndexRaw = drawingSessionStorage.getItem(EDIT_INDEX_KEY);
    const editIndex =
      editIndexRaw !== null && editIndexRaw !== ""
        ? Number(editIndexRaw)
        : null;

    const schemaGroupId =
      drawingSessionStorage.getItem("mybasket_edit_schema_group_id") ||
      crypto.randomUUID();

    await buildPlaquetteResult({ isSysteme, targetId, schemaGroupId, editIndex });

    // RETURN_KEY reste présent jusqu'au chargement de la fiche cible.
    drawingSessionStorage.removeItem("mybasket_edit_exercise_id");
    drawingSessionStorage.removeItem("mybasket_edit_system_id");
    drawingSessionStorage.removeItem("mybasket_edit_systeme_id");
    drawingSessionStorage.removeItem("mybasket_plaquette_load");
    drawingSessionStorage.removeItem("mybasket_edit_schema_group_id");
    if (!fromScouting) drawingSessionStorage.removeItem("mybasket_scouting_pending");

    currentRef.current = previousCurrent;

    if (fromGamePlan) {
      markManagementGamePlanReturn();
      // Retour Game Plan : on force l'URL exacte du module.
      // Ne jamais utiliser returnPath ici, car il peut ramener seulement sur /mon-compte
      // sans rouvrir le bon module Game Plan.
      window.location.href = GAMEPLAN_RETURN_URL;
      return;
    }

    if (fromScouting) {
      markManagementGamePlanReturn();
      window.location.href = returnPath || SCOUTING_RETURN_URL;
      return;
    }

    window.location.href =
      returnPath ||
      (isSysteme
        ? `/systemes/creer?id=${targetId}`
        : `/exercices/creer?id=${targetId}`);
  } catch (error: any) {
    console.error("ERREUR saveAndInsertToExo", error);
    setInsertionError(error?.message || "L’insertion a échoué. Tes dessins sont conservés ; tu peux réessayer.");
  } finally {
    insertionPending.current = false;
    setInsertionStatus('');
  }
};

// Flux CRÉATION DIRECTE : la plaquette crée un nouvel exercice ou système,
// stocke mybasket_plaquette_result, puis ouvre la page de création concernée.
const saveAndGoCreate = async (kind: "systeme" | "exercice") => {
  if (saving) return;

  const canvas = canvasRef.current;
  if (!canvas) {
    alert("Canvas introuvable");
    return;
  }

  const previousCurrent = currentRef.current;
  setSaving(kind);

  try {
    const fromGamePlan = isGamePlanReturnContext();
    const fromScouting = isScoutingReturnContext();
    const returnPath = drawingSessionStorage.getItem(RETURN_KEY) || "";
    const isSysteme = fromGamePlan || fromScouting || kind === "systeme";

    // IMPORTANT : ici on est en CRÉATION DIRECTE depuis la plaquette.
    // On génère seulement un id temporaire pour ranger les images dans Supabase Storage.
    // On ne doit PAS envoyer cet id dans l'URL de création, sinon les pages /creer
    // croient qu'elles modifient un exercice/système existant et la sauvegarde bloque.
    const storageTargetId = crypto.randomUUID();
    const schemaGroupId = crypto.randomUUID();

    await buildPlaquetteResult({
      isSysteme,
      targetId: storageTargetId,
      schemaGroupId,
      editIndex: null,
      captureVideo: isSysteme,
    });

    if (!fromGamePlan && !fromScouting) drawingSessionStorage.removeItem(RETURN_KEY);
    drawingSessionStorage.removeItem("mybasket_plaquette_load");
    drawingSessionStorage.removeItem("mybasket_edit_schema_index");
    drawingSessionStorage.removeItem("mybasket_edit_schema_group_id");
    drawingSessionStorage.removeItem("mybasket_edit_exercise_id");
    drawingSessionStorage.removeItem("mybasket_current_exercise_id");
    drawingSessionStorage.removeItem("mybasket_edit_system_id");
    drawingSessionStorage.removeItem("mybasket_edit_systeme_id");
    drawingSessionStorage.removeItem("mybasket_current_system_id");
    if (!fromScouting) drawingSessionStorage.removeItem("mybasket_scouting_pending");

    currentRef.current = previousCurrent;
    setSaveOpen(false);
    setSaveMsg(true);
    window.setTimeout(() => setSaveMsg(false), 1500);

    if (fromGamePlan) {
      markManagementGamePlanReturn();
      // Retour Game Plan : ne pas aller vers /systemes/creer.
      // On garde mybasket_gameplan_pending_system pour que GamePlanModule sache
      // dans quelle section ajouter le dessin.
      window.location.href = GAMEPLAN_RETURN_URL;
      return;
    }

    if (fromScouting) {
      markManagementGamePlanReturn();
      window.location.href = returnPath || SCOUTING_RETURN_URL;
      return;
    }

    // Création = pas de ?id=. Les pages de création lisent mybasket_plaquette_result
    // puis Supabase génère l'id au moment du bouton sauvegarder.
    window.location.href = isSysteme ? "/systemes/creer" : "/exercices/creer";
  } catch (error: any) {
    console.error("ERREUR saveAndGoCreate", error);
    alert(error?.message || JSON.stringify(error));
  } finally {
    setSaving(null);
  }
};

// Sauvegarde directe d'un système ouvert depuis la Bibliothèque.
// Aucun nouveau système n'est créé : le système ouvert est mis à jour.
const saveOpenedLibrarySystem = async (resolvedSystemId?: string | null) => {
  const targetSystemId = resolvedSystemId || openedLibrarySystemId;
  if (!targetSystemId) {
    alert("Aucun système sélectionné.");
    return;
  }
  if (saving) return;

  const previousCurrent = currentRef.current;
  setSaving('library-system');

  try {
    // La source de vérité est l'état ACTUEL de la plaquette.
    // On le fige avant les captures, qui changent temporairement currentRef.
    const fullPhases = JSON.parse(JSON.stringify(phasesRef.current || []));
    if (!fullPhases.length) throw new Error("Aucune phase à sauvegarder.");

    // Figer toutes les données du système au moment exact du clic.
    // Les captures parcourent temporairement les phases : la sauvegarde ne doit
    // plus relire l'état vivant une fois la capture commencée.
    const savedSheet = JSON.parse(JSON.stringify(sheet));
    const savedCourtType = courtRef.current;
    const savedCourtStyle = JSON.parse(JSON.stringify(courtStyleRef.current));
    const savedCourtBranding = JSON.parse(JSON.stringify(courtBrandingRef.current));
    const savedTitleAtClick = title;

    const existingSystem = await getSystem(targetSystemId);
    if (!existingSystem) throw new Error("Système introuvable ou non modifiable.");

    const phaseImagesBase64 = await captureAllPhaseImages();
    if (!phaseImagesBase64.length) throw new Error("Aucune phase capturée.");

    const schemaGroupId = crypto.randomUUID();
    const folder = `exercices/systemes-${targetSystemId}/schemas/${schemaGroupId}`;
    const uploadedUrls = await uploadPhaseImages(phaseImagesBase64, folder);

    const savedTitle = savedTitleAtClick || existingSystem.title || "Système";
    const schemaDataList = uploadedUrls.map((url, phaseIndex) => ({
      title: `${savedTitle} - Phase ${phaseIndex + 1}`,
      schemaGroupId,
      phaseIndex,
      courtType: savedCourtType,
      courtStyle: savedCourtStyle,
      courtBranding: savedCourtBranding,
      phases: fullPhases,
      sheet: savedSheet,
      current: phaseIndex,
      imageData: url,
      phaseImages: uploadedUrls,
      editable: true,
    }));

    // updateSystem est le chemin officiel de sauvegarde de la fiche Systèmes.
    // Même ID = la fiche Bibliothèque est mise à jour, aucune copie n'est créée.
    const updated = await updateSystem(targetSystemId, {
      title: savedTitle,
      schemaImage: uploadedUrls[0] || existingSystem.schemaImage || "",
      schemaImages: uploadedUrls,
      schemaData: schemaDataList[0] || null,
      schemaDataList,
      schemaVideo: existingSystem.schemaVideo || "",
    });

    if (!updated) throw new Error("La fiche système n'a pas été mise à jour.");

    // Les fiches déjà placées dans des Playbooks stockent aussi une copie des schémas.
    // On les synchronise pour qu'elles affichent immédiatement la même version.
    const { data: { user } } = await supabase.auth.getUser();
    if (user) {
      const { error: syncError } = await supabase
        .from("playbook_systems")
        .update({
          schema_images: uploadedUrls,
          schema_data_list: schemaDataList,
          schema_video: existingSystem.schemaVideo || "",
          updated_at: new Date().toISOString(),
        })
        .eq("system_id", targetSystemId)
        .eq("owner_id", user.id);
      if (syncError) console.warn("Synchronisation Playbook impossible :", syncError);
    }

    // Relire la fiche réellement enregistrée avant d'annoncer le succès.
    const verifiedSystem = await getSystem(targetSystemId);
    const verifiedList = Array.isArray((verifiedSystem as any)?.schemaDataList)
      ? (verifiedSystem as any).schemaDataList
      : [];
    if (!verifiedList.some((item: any) => item?.schemaGroupId === schemaGroupId)) {
      throw new Error("La nouvelle version n'a pas été conservée.");
    }

    // Le système reste désormais en mode édition directe, jamais en mode copie.
    try {
      drawingSessionStorage.setItem('mybasket_edit_systeme_id', targetSystemId);
      localStorage.setItem('mybasket_edit_system_id', targetSystemId);
      localStorage.setItem('mybasket_current_system_id', targetSystemId);
      localStorage.setItem('mybasket_drawing_source_system_id', targetSystemId);
      localStorage.setItem('mybasket_drawing_flow', 'library-system-edit');
      localStorage.setItem('mybasket_edit_schema_index', '0');
    } catch {}

    setOpenedLibrarySystemId(targetSystemId);
    setSaveOpen(false);
    setSaveMsg(true);
    window.setTimeout(() => setSaveMsg(false), 1500);
    showHint("✓ Modifications enregistrées");

    window.dispatchEvent(new CustomEvent("mybasket:library-system-saved", {
      detail: { systemId: targetSystemId, schemaGroupId }
    }));
  } catch (error: any) {
    console.error("ERREUR saveOpenedLibrarySystem", error);
    alert(`Échec de la sauvegarde : ${error?.message || "erreur inconnue"}`);
  } finally {
    currentRef.current = previousCurrent;
    setCurrent(previousCurrent);
    setSaving(null);
  }
};

const exportJson = () => {
  const data = JSON.stringify({ title, courtType, courtStyle: courtStyleRef.current, courtBranding: courtBrandingRef.current, phases, sheet }, null, 2);
  const blob = new Blob([data], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.download = (title || 'play') + '.json';
  a.href = url;
  a.click();
  URL.revokeObjectURL(url);
};

  // ----------------------- Export PDF / fiche coach -----------------------
  const loadJsPDF = (): Promise<any> => new Promise((resolve, reject) => {
    const w = window as any;
    if (w.jspdf && w.jspdf.jsPDF) { resolve(w.jspdf.jsPDF); return; }
    const ex = document.getElementById('jspdf-cdn') as HTMLScriptElement | null;
    if (ex) { ex.addEventListener('load', () => resolve((window as any).jspdf.jsPDF)); ex.addEventListener('error', () => reject(new Error('load'))); return; }
    const s = document.createElement('script');
    s.id = 'jspdf-cdn';
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js';
    s.onload = () => resolve((window as any).jspdf.jsPDF);
    s.onerror = () => reject(new Error('load'));
    document.head.appendChild(s);
  });
  // capture une image PNG par phase en réutilisant render() (pointeur de phase temporaire)
  const capturePhaseImages = (): string[] => {
    const imgs: string[] = [];
    const c = canvasRef.current; if (!c) return imgs;
    const saved = currentRef.current;
    stopAnim();
    try {
      for (let i = 0; i < phasesRef.current.length; i++) {
        currentRef.current = i;
        render({ editingGuides: false });
        try { imgs.push(c.toDataURL('image/png')); } catch { imgs.push(''); }
      }
    } finally {
      currentRef.current = saved;
      render();
    }
    return imgs;
  };
  const genPdf = async () => {
    setGeneratingPdf(true);
    try {
      const JsPDF = await loadJsPDF();
      const images = capturePhaseImages();
      const doc = new JsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const PW = 210, PH = 297, M = 14, CW = PW - 2 * M;
      const bord = [107, 26, 44], gold = [212, 162, 76];
      let y = M; const pageBottom = PH - M;
      const ensure = (h: number) => { if (y + h > pageBottom) { doc.addPage(); y = M; } };
      // En-tête bordeaux + logo
      doc.setFillColor(bord[0], bord[1], bord[2]); doc.rect(0, 0, PW, 26, 'F');
      try { doc.addImage(MYBASKET_LOGO_URL, 'JPEG', M, 5, 16, 16); } catch { /* logo */ }
      doc.setTextColor(255, 255, 255); doc.setFont(undefined, 'bold'); doc.setFontSize(16);
      doc.text('FICHE EXERCICE', M + 20, 13);
      doc.setFontSize(9); doc.setFont(undefined, 'normal'); doc.text('MYBASKET.FR', M + 20, 19);
      doc.text(new Date().toLocaleDateString('fr-FR'), PW - M, 13, { align: 'right' });
      y = 32;
      // Titre
      doc.setTextColor(bord[0], bord[1], bord[2]); doc.setFont(undefined, 'bold'); doc.setFontSize(15);
      doc.text(title || 'Sans titre', M, y); y += 7;
      doc.setDrawColor(gold[0], gold[1], gold[2]); doc.setLineWidth(0.8); doc.line(M, y, PW - M, y); y += 7;
      // Méta
      doc.setFontSize(10);
      ([['Catégorie', sheet.category], ['Niveau', sheet.level], ['Thème', sheet.theme], ['Durée', sheet.duration], ['Matériel', sheet.material]] as [string, string][]).forEach(([k, v]) => {
        if (!v || !v.trim()) return; ensure(6);
        doc.setTextColor(bord[0], bord[1], bord[2]); doc.setFont(undefined, 'bold'); doc.text(k + ' :', M, y);
        doc.setTextColor(40, 40, 40); doc.setFont(undefined, 'normal');
        const ls = doc.splitTextToSize(v, CW - 30); doc.text(ls, M + 28, y); y += Math.max(6, ls.length * 5);
      });
      y += 2;
      const section = (label: string, txt: string) => {
        if (!txt || !txt.trim()) return;
        const ls = doc.splitTextToSize(txt, CW); ensure(8 + ls.length * 5);
        doc.setTextColor(bord[0], bord[1], bord[2]); doc.setFont(undefined, 'bold'); doc.setFontSize(11); doc.text(label, M, y); y += 5;
        doc.setTextColor(40, 40, 40); doc.setFont(undefined, 'normal'); doc.setFontSize(10); doc.text(ls, M, y); y += ls.length * 5 + 3;
      };
      section('Objectifs', sheet.objectives);
      section('Consignes', sheet.instructions);
      section('Variantes', sheet.variants);
      section('Coaching points', sheet.coaching);
      // Phases
      const nameOf = (a: string) => (a === 'pass' ? 'Passe' : a === 'dribble' ? 'Dribble' : a === 'cut' ? 'Cut' : a === 'screen' ? 'Écran' : a === 'shoot' ? 'Tir' : a);
      const labOf = (ph: Phase, id?: string) => { const p = id ? ph.players.find((z) => z.id === id) : null; return p ? p.label : ph.objects.some(o=>o.id===id&&o.kind==='shootingMachine')?'Machine':'?'; };
      const aspect = courtType === 'full' ? (1100 / 704) : (704 / 900);
      phasesRef.current.forEach((ph, i) => {
        const acts = orderedActions(ph);
        let imgW = courtType === 'full' ? 96 : 130; let imgH = imgW * aspect;
        if (imgH > 120) { imgH = 120; imgW = imgH / aspect; }
        const sim = i > 0 && phaseStartMode(ph) === 'withPrevious';
        ensure(8 + imgH + 6 + acts.length * 5 + 10);
        doc.setTextColor(bord[0], bord[1], bord[2]); doc.setFont(undefined, 'bold'); doc.setFontSize(12);
        doc.text(`${ph.option?.name || (drawingOptions(phasesRef.current).length ? 'Début commun' : '')} · Phase ${i + 1}  •  ${phaseDuration(ph)}s${sim ? '  •  simultanée' : ''}`, M, y); y += 5;
        const imgX = M + (CW - imgW) / 2;
        if (images[i]) { try { doc.addImage(images[i], 'PNG', imgX, y, imgW, imgH); } catch { /* img */ } }
        doc.setDrawColor(gold[0], gold[1], gold[2]); doc.setLineWidth(0.4); doc.rect(imgX, y, imgW, imgH);
        y += imgH + 5;
        doc.setTextColor(40, 40, 40); doc.setFontSize(9);
        if (acts.length === 0) { doc.setFont(undefined, 'italic'); doc.text('Aucune action.', M, y); y += 5; doc.setFont(undefined, 'normal'); }
        acts.forEach((l, j) => {
          ensure(5);
          const who = l.action === 'pass' ? `${labOf(ph, l.sourcePlayerId || l.sourceMachineId)}\u2192${labOf(ph, l.targetPlayerId || l.targetMachineId)}` : labOf(ph, l.sourcePlayerId || l.sourceMachineId);
          const simA = j > 0 && l.startMode === 'withPrevious' ? '  (simultanée)' : '';
          doc.setFont(undefined, 'bold'); doc.text(`${j + 1}.`, M, y);
          doc.setFont(undefined, 'normal'); doc.text(`${nameOf(l.action)}  ${who}${simA}`, M + 6, y); y += 5;
        });
        if (ph.notes && ph.notes.trim()) {
          const nl = doc.splitTextToSize('Notes : ' + ph.notes, CW); ensure(nl.length * 5 + 2);
          doc.setTextColor(90, 90, 90); doc.setFont(undefined, 'italic'); doc.text(nl, M, y); y += nl.length * 5;
          doc.setFont(undefined, 'normal');
        }
        y += 6;
      });
      doc.save((title || 'fiche') + '.pdf');
      setPdfOpen(false);
    } catch { showHint('Échec de l’export PDF (connexion requise au 1er export)'); }
    finally { setGeneratingPdf(false); }
  };

  // ----------------------- Vers fiche exercice (handoff Plaquette → /exercices/creer) -----------------------
  const toExerciseDraft = () => {
    const c = canvasRef.current; if (!c) return;
    let imageUrl = '';
    try { imageUrl = captureDiagramPng(c); } catch { /* tainted/quota */ }
    const diagram = {
      id: 'dg_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      title: title || 'Schéma',
      imageUrl,
      playData: JSON.stringify({ title, courtType, courtStyle: courtStyleRef.current, courtBranding: courtBrandingRef.current, phases, sheet }),
      phases: JSON.parse(JSON.stringify(phases)),
      courtType,
      courtStyle: courtStyleRef.current,
      courtBranding: courtBrandingRef.current,
      notes: (phases[current] && phases[current].notes) || '',
      createdAt: Date.now(),
    };
    const draft = { title: title || '', diagram };
    try { sessionStorage.setItem('exerciseDraftFromPlaybook', JSON.stringify(draft)); } catch { /* quota */ }
    window.location.assign('/exercices/creer?from=plaquette');
  };

  // ----------------------- Export vidéo (MP4 / WebM) -----------------------
  // joue toute l'animation depuis la 1ʳᵉ phase et résout la promesse à la fin
  const playWholeForRecording = (indices?: number[]) => new Promise<void>((resolve) => {
    playbackQueueRef.current = []; playbackModeRef.current = null;
    if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = null; }
    playingRef.current = false; animPosRef.current = null;
    currentRef.current = 0; setCurrent(0);
    onAnimEndRef.current = resolve;
    playAnim(indices);
    if (playingRef.current) renderAnimFrame(0);
    else { onAnimEndRef.current = null; resolve(); } // rien à animer
  });
  const recordVideo = async () => {
    const canvas = canvasRef.current;
    if (!canvas || recording) return;
    const previousOption = selectedOption?.id || null;
    const previousPhase = current;
    const segments = drawingRecordingSegments(phasesRef.current, videoOptionsMode, previousOption);
    if (!segments.length) { showHint('Aucune phase à exporter.'); return; }
    if (typeof MediaRecorder === 'undefined' || typeof canvas.captureStream !== 'function') {
      showHint('Export vidéo indisponible. Essayez Chrome ou Safari à jour.'); return;
    }
    const supported = (type: string) => { try { return MediaRecorder.isTypeSupported(type); } catch { return false; } };
    // Prefer explicit AVC over the browser's default MP4 codec (which can be HEVC).
    const mime = ['video/mp4;codecs=avc1.42001f', 'video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=avc1.4d0028',
      'video/mp4', 'video/webm;codecs=vp8', 'video/webm'].find(supported);
    if (!mime) { showHint('Aucun encodeur vidéo disponible dans ce navigateur.'); return; }
    setVideoOpen(false); setRecording(true);
    let stream: MediaStream | undefined;
    let rec: MediaRecorder | undefined;
    let copyFrame = 0;
    try {
      const { drawingExportSize, finalizeDrawingMp4 } = await import('@/lib/drawing-video-export');
      const size = drawingExportSize(canvas.width, canvas.height, vidQuality);
      const capture = document.createElement('canvas');
      capture.width = size.width; capture.height = size.height;
      const context = capture.getContext('2d', { alpha: false });
      if (!context) throw new Error('Impossible de préparer la vidéo.');
      const draw = () => {
        context.fillStyle = '#ffffff'; context.fillRect(0, 0, capture.width, capture.height);
        context.drawImage(canvas, 0, 0, capture.width, capture.height);
        if (recordingOptionLabel.current) {
          context.font = `600 ${Math.max(12, Math.round(capture.width / 45))}px sans-serif`;
          const label = recordingOptionLabel.current;
          const width = Math.min(capture.width - 16, context.measureText(label).width + 20);
          context.fillStyle = 'rgba(107,26,44,.94)'; context.fillRect(8, 8, width, 32);
          context.fillStyle = '#fff'; context.fillText(label, 18, 30, width - 20);
        }
        copyFrame = requestAnimationFrame(draw);
      };
      draw();
      stream = capture.captureStream(vidFps);
      rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: vidQuality === 'fhd' ? 6_000_000 : vidQuality === 'hd' ? 3_000_000 : 1_500_000 });
      const chunks: BlobPart[] = [];
      rec.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      const stopped = new Promise<void>((resolve, reject) => {
        rec!.onstop = () => resolve();
        rec!.onerror = () => reject(new Error('L’enregistrement vidéo a échoué.'));
      });
      rec.start(1000);
      for (const segment of segments) {
        recordingOptionLabel.current = segment.label;
        await Promise.race([playWholeForRecording(segment.indices), stopped]);
        if (rec.state === 'inactive') throw new Error('L’enregistrement s’est arrêté avant la fin de la vidéo.');
      }
      await new Promise(resolve => setTimeout(resolve, 350));
      if (rec.state !== 'inactive') rec.stop();
      await stopped;
      cancelAnimationFrame(copyFrame);
      stream.getTracks().forEach(track => track.stop());
      // Rebuild the MP4 index and duration. A MediaRecorder blob is often fragmented,
      // which can play in the browser but be rejected by messaging applications.
      const blob = await finalizeDrawingMp4(new Blob(chunks, { type: rec.mimeType || mime }));
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.download = (title || 'play').replace(/[\\/:*?"<>|]/g, '-') + '.mp4';
      anchor.href = url; document.body.appendChild(anchor); anchor.click(); anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      showHint('MP4 H.264 téléchargé. Vous pouvez joindre ce nouveau fichier à votre message.');
    } catch (error) {
      showHint(error instanceof Error ? error.message : 'Échec de l’export MP4. Essayez Chrome ou Safari à jour.');
    } finally {
      stopAnim();
      activeOptionRef.current = previousOption; setActiveOptionId(previousOption);
      currentRef.current = previousPhase; setCurrent(previousPhase);
      recordingOptionLabel.current = '';
      cancelAnimationFrame(copyFrame);
      if (rec && rec.state !== 'inactive') rec.stop();
      stream?.getTracks().forEach(track => track.stop());
      setRecording(false);
    }
  };

  // ----------------------- Phases -----------------------
  // état final temporel d'une phase : positions finales des joueurs + porteur + position du ballon
  const computePhaseFinalState = (
  phaseIdx: number
): { players: Player[]; ballOwnerIds: string[]; ballPositions: Pt[]; machineBalls: Record<string,number> } => {
  const ph = phasesRef.current[phaseIdx];

  if (!ph) {
    return { players: [], ballOwnerIds: [], ballPositions: [], machineBalls:{} };
  }

  const actSched = buildPhaseActionSched(phaseIdx);
  const span = phaseSpanMs(phaseIdx, actSched);
  const s: Sched = { idx: phaseIdx, start: 0, span, end: span, actSched };

  const owners = new Map<string, number>();
  ph.objects.filter(o=>o.kind==='shootingMachine').forEach(o=>owners.set(o.id,o.infiniteBalls?Infinity:machineBallCount(o)));

  ph.players.forEach((p) => {
    const count = playerBallCount(p);
    if (count > 0) owners.set(p.id, count);
  });

  const evs = buildBallEvents([s]).slice().sort((a, b) => a.wEnd - b.wEnd);

  for (const e of evs) {
    if (e.src) removeOwnerBall(owners, e.src);

    if ((!e.shoot || e.returnMachineId || e.returnPlayerId) && e.target) {
      addOwnerBall(owners, e.target);
    }
  }

  // buildBallEvents a déjà appliqué le main-à-main.
  // Ne surtout pas rejouer le H ici : sinon le transfert est inversé une seconde fois
  // et le ballon revient au donneur dans le schéma suivant.

  const players = ph.players.map((p) => {
    const pos = phasePlayerPosAt(s, p.id, span) || { x: p.x, y: p.y };

    return {
      ...p,
      x: pos.x,
      y: pos.y,
      hasBall: (owners.get(p.id) || 0) > 0,
      ballCount: owners.get(p.id) || 0,
    };
  });

  const ballOwnerIds = Array.from(owners.keys());

  const ballPositions = ballOwnerIds.flatMap((id) => {
    const pos = phasePlayerPosAt(s, id, span);
    const count = owners.get(id) || 0;
    if (!pos || count <= 0) return [];
    return Array.from({ length: count }, (_, index) => offsetBallPoint(pos, index, count));
  });

  return { players, ballOwnerIds, ballPositions, machineBalls:machineReserves(ph.objects,orderedActions(ph)) };
};
  // Next : nouvelle phase repartant de l'état FINAL de la phase courante (joueurs replacés, bon porteur, actions vides)
  const nextPhase = () => {
    stopAnim();
    const here = phasesRef.current[currentRef.current];
    if (here && options.some(option => option.fromPhaseId === here.phaseId)) {
      chooseOption(selectedOption?.id || options[0].id); return;
    }
    pushHistory();
    const idx = currentRef.current;
    const cur = phasesRef.current[idx];
    const fin = cur ? computePhaseFinalState(idx) : null;
    const lastActorId = cur && [...orderedActions(cur)].reverse().find(line => line.sourcePlayerId)?.sourcePlayerId;
    const shooter = fin?.players.find(player => player.id === lastActorId && player.team === "att" && !player.coach)
      ?? fin?.players.find(player => player.team === "att" && !player.coach);
    const newPhase: Phase = fin
      ? {
          phaseId: uid(), option: cur?.option ? { ...cur.option } : undefined,
          players: shootingGridPending ? (shooter ? [shooter] : []) : fin.players,
          // Le H et les textes sont propres au schéma courant : ils ne sont jamais
          // recopiés automatiquement dans le schéma suivant.
          objects: cur!.objects
            .filter((o) => o.kind !== 'handoff' && o.kind !== 'text')
            .map((o) => o.kind==='shootingMachine'?{...o,ballCount:fin.machineBalls[o.id]??machineBallCount(o)}:{...o}),
          lines: [],
          notes: '',
          duration: 1.5,
          startMode: 'afterPrevious',
        }
      : emptyPhase();
    setPhases((prev) => { const np = [...prev]; np.splice(idx + 1, 0, newPhase); return np; });
    setCurrent((c) => c + 1); setSelection([]); setEditingId(null);
  };
  const clonePhase = () => {
    pushHistory(); stopAnim();
    const original = phases[current];
    const copy = JSON.parse(JSON.stringify(original)) as Phase; copy.phaseId = uid();
    const next = [...phases]; next.splice(current + 1, 0, copy);
    // Cloning the fork phase extends the common path, never creates a hidden phase.
    const linked = next.map(phase => phase.option && original.phaseId && phase.option.fromPhaseId === original.phaseId
      ? { ...phase, option: { ...phase.option, fromPhaseId: copy.phaseId! } } : phase);
    setPhases(linked); setCurrent(current + 1); setSelection([]);
  };
  const emptyPhaseBtn = () => { stopAnim(); pushHistory(); updatePhase(phase => ({ ...emptyPhase(), phaseId: phase.phaseId, option: phase.option })); setSelection([]); };
  const delPhase = () => {
    const phase = phases[current];
    if (options.some(option => option.fromPhaseId === phase?.phaseId)) {
      showHint('Cette phase est le départ des options. Supprime les options avant de la retirer.'); return;
    }
    pushHistory(); setSelection([]); stopAnim();
    const next = phases.filter((_, index) => index !== current);
    const valid = next.length ? next : [emptyPhase()];
    const nextPath = drawingPath(valid, selectedOption?.id);
    setPhases(valid); setCurrent(nextPath.at(-1) ?? 0);
  };

  const chooseOption = (id: string) => {
    stopAnim(); activeOptionRef.current = id; setActiveOptionId(id);
    const first = phases.findIndex(phase => phase.option?.id === id);
    if (first >= 0) { currentRef.current = first; setCurrent(first); }
    setSelection([]); setOptionFormOpen(false);
  };
  const createOption = () => {
    const existing = drawingOptions(phases);
    const anchorIndex = existing.length ? phases.findIndex(phase => phase.phaseId === existing[0].fromPhaseId) : current;
    if (anchorIndex < 0) { showHint('Phase source introuvable.'); return; }
    const final = computePhaseFinalState(anchorIndex);
    const source = phases[anchorIndex];
    const continuation: Phase = {
      players: final.players,
      objects: source.objects.filter(object => object.kind !== 'handoff' && object.kind !== 'text')
        .map(object => object.kind === 'shootingMachine' ? { ...object, ballCount: final.machineBalls[object.id] ?? machineBallCount(object) } : { ...object }),
      lines: [], notes: '', duration: 1.5, startMode: 'afterPrevious',
    };
    const result = addDrawingOption(phases, anchorIndex, continuation, optionName, uid);
    stopAnim(); pushHistory(); setPhases(result.phases); setCurrent(result.current);
    currentRef.current = result.current; phasesRef.current = result.phases;
    activeOptionRef.current = result.optionId; setActiveOptionId(result.optionId);
    setOptionName(''); setOptionFormOpen(false); setSelection([]);
  };
  const renameOption = (name: string) => {
    if (!selectedOption || !name.trim()) return;
    pushHistory(); setPhases(previous => previous.map(phase => phase.option?.id === selectedOption.id
      ? { ...phase, option: { ...phase.option, name: name.trim() } } : phase));
  };
  const deleteOption = () => {
    if (!selectedOption || !window.confirm(`Supprimer « ${selectedOption.name} » et ses phases ? Tu peux annuler avec ↶.`)) return;
    stopAnim(); pushHistory();
    const next = removeDrawingOption(phases, selectedOption.id);
    setPhases(next); setCurrent(0); setSelection([]);
    activeOptionRef.current = drawingOptions(next)[0]?.id || null;
    setActiveOptionId(activeOptionRef.current);
  };
  const previewLibraryExercise = (exercise: Exercise, index: number) => {
    drawingLoadTokenRef.current++;
    const data = exerciseDrawingEntries(exercise)[index];
    if (!Array.isArray(data?.phases) || !data.phases.length) { showHint('Ce schéma est une image seule, sans données modifiables.'); return; }
    stopAnim(); setOpenedLibrarySystemId(null); setLibrarySchemaImage(null);
    setOpenedLibraryExercise({id:exercise.id,index,groupId:data.schemaGroupId});
    for (const key of ['mybasket_drawing_source_system_id','mybasket_current_system_id','mybasket_edit_systeme_id','mybasket_edit_system_id']) localStorage.removeItem(key);
    drawingSessionStorage.setItem(EDIT_EXERCISE_ID_KEY, exercise.id);
    drawingSessionStorage.setItem(EDIT_INDEX_KEY, String(index));
    const loaded = linkImportedDrawingPhases(data.phases as Phase[]);
    phasesRef.current = loaded; currentRef.current = 0; setPhases(loaded); setCurrent(0);
    activeOptionRef.current = null; setActiveOptionId(null); setOptionFormOpen(false);
    setTitle(exercise.title); setSelection([]); selectionRef.current = []; setPast([]); setFuture([]);
    setSheet({ category:'',level:'',theme:'',duration:'',material:'',objectives:'',instructions:'',variants:'',coaching:'', ...data.sheet });
    const court = data.courtType === 'full' ? 'full' : 'half'; setCourtType(court); courtRef.current = court;
    applyCourtStyle(data.courtStyle || DEFAULT_COURT_STYLE);
    applyCourtBranding(data.courtBranding || DEFAULT_COURT_BRANDING);
    setEditorMode('draw');
  };
  const saveOpenedLibraryExercise = async () => {
    if (!openedLibraryExercise || saving) return;
    const source = openedLibraryExercise;
    const savedPhases = JSON.parse(JSON.stringify(phasesRef.current)) as Phase[];
    const savedTitle = title;
    const savedCourt = courtRef.current;
    const savedStyle = JSON.parse(JSON.stringify(courtStyleRef.current));
    const savedBranding = JSON.parse(JSON.stringify(courtBrandingRef.current));
    const savedSheet = JSON.parse(JSON.stringify(sheet));
    setSaving('library-exercise');
    try {
      const existing = await getExercise(source.id);
      if (!existing) throw new Error('Exercice introuvable.');
      const original = exerciseDrawingEntries(existing)[source.index];
      if (!original || (source.groupId && original.schemaGroupId !== source.groupId)) throw new Error('Les schémas ont changé. Rouvre l’exercice avant de sauvegarder.');
      const images = await captureAllPhaseImages();
      if (images.length !== savedPhases.length) throw new Error('La capture des phases est incomplète.');
      const groupId = crypto.randomUUID();
      const urls = await uploadPhaseImages(images, `exercices/${source.id}/schemas/${groupId}`);
      const replacement = urls.map((url, index) => ({title:`${savedTitle} - Phase ${index + 1}`,schemaGroupId:groupId,phaseIndex:index,current:index,
        courtType:savedCourt,courtStyle:savedStyle,courtBranding:savedBranding,sheet:savedSheet,phases:savedPhases,imageData:url,phaseImages:urls,editable:true}));
      const updated = await updateExercise(source.id, {title:savedTitle,...replaceExerciseDrawingGroup(existing,source.index,replacement)});
      if (!updated) throw new Error('Les modifications de l’exercice n’ont pas été enregistrées.');
      const verified = await getExercise(source.id);
      if (!verified || !exerciseDrawingEntries(verified).some(entry => entry?.schemaGroupId === groupId)) throw new Error('La nouvelle version n’a pas été conservée.');
      setOpenedLibraryExercise({...source,groupId}); setSaveOpen(false); setSaveMsg(true);
      window.setTimeout(() => setSaveMsg(false), 1800);
      window.dispatchEvent(new CustomEvent('mybasket:library-exercise-saved',{detail:{exerciseId:source.id}}));
      showHint('Modifications enregistrées dans le même exercice.');
    } catch (error) { alert(error instanceof Error ? error.message : 'Sauvegarde impossible.'); }
    finally { setSaving(null); }
  };

  const readSelectedOption = () => {
    if (playbackModeRef.current === 'option' && playingRef.current) { pauseAnim(); return; }
    if (playbackModeRef.current === 'option' && animPosRef.current) { resumeAnim(); return; }
    stopAnim(); activeOptionRef.current = selectedOption?.id || null;
    const indices = selectedOption
      ? phasesRef.current.flatMap((phase, index) => phase.option?.id === selectedOption.id ? [index] : [])
      : drawingPath(phasesRef.current);
    playbackModeRef.current = 'option'; setEditorMode('animate'); playAnim(indices);
  };


  // ----------------------- Helpers UI -----------------------
  const isPlayer = (label: string, team: 'att' | 'def', shape: 'circle' | 'square', coach = false) =>
    tool.kind === 'player' && tool.label === label && tool.team === team && tool.shape === shape && !!tool.coach === !!coach;
  const isAction = (a: string) => tool.kind === 'action' && tool.action === a;
  const isObj = (o: string) => tool.kind === 'object' && tool.obj === o;

  const ph = phases[current];
  // actions ordonnées + helpers d'affichage du panneau « Timing Actions »
  const acts = ph ? orderedActions(ph) : [];
  const playerLabelById = (id?: string) => { if (!id || !ph) return '?'; const p = ph.players.find((z) => z.id === id); return p ? p.label : ph.objects.some(o=>o.id===id&&o.kind==='shootingMachine')?'Machine':'?'; };
  const actionIcon = (a: string) => (a === 'pass' ? '→' : a === 'dribble' ? '~' : a === 'cut' ? '↗' : a === 'screen' ? '⊥' : a === 'shoot' ? '◎' : '•');
  const actionName = (a: string) => (a === 'pass' ? 'Passe' : a === 'dribble' ? 'Dribble' : a === 'cut' ? 'Cut' : a === 'screen' ? 'Écran' : a === 'shoot' ? 'Tir' : a);
  const editedPhase = editingLine ? phases[editingLine.phase] : undefined;
  const editedAction = editedPhase?.lines.find(line => line.id === editingLine?.id);
  const editedReceiver = editedAction?.targetPlayerId
    ?? (editedAction?.targetMachineId ? `machine:${editedAction.targetMachineId}` : '');
  const applyActionEdit = (action: string, receiver: string) => {
    setEditingLine(null);
    if (!editingLine || !editedPhase || !editedAction) return;
    const changingKind = action !== editedAction.action;
    const changingReceiver = action === 'pass' && receiver !== editedReceiver;
    if (!changingKind && !changingReceiver) return;
    const playerId = action === 'pass' && receiver && !receiver.startsWith('machine:') ? receiver : undefined;
    const machineId = action === 'pass' && receiver.startsWith('machine:') ? receiver.slice(8) : undefined;
    const updateEndpoint = changingReceiver || (changingKind && editedAction.action === 'pass');
    const oldTo = updateEndpoint ? resolveTo(editedAction) : editedAction.to;
    const arrival = changingReceiver && playerId
      ? buildPhaseActionSched(editingLine.phase).find(entry => entry.line.id === editedAction.id)?.end
      : undefined;
    const to = changingReceiver && playerId
      ? (arrival !== undefined ? getPlayerPositionAtTime(editingLine.phase, playerId, arrival) : null)
        ?? simulatePhase(editedPhase, editedAction.id).pos[playerId] ?? oldTo
      : oldTo;
    const shift = (point: Pt, weight: number) => ({
      x: point.x + (to.x - editedAction.to.x) * weight,
      y: point.y + (to.y - editedAction.to.y) * weight,
    });
    pushHistory();
    setPhases(previous => previous.map((phase, index) => index !== editingLine.phase ? phase : {
      ...phase,
      lines: phase.lines.map(line => {
        if (line.id !== editedAction.id) return line;
        const moving = ['cut', 'dribble', 'screen'].includes(action);
        return {
          ...line, action,
          ...(updateEndpoint ? {
            to,
            ctrls: line.ctrls?.map((point, i, controls) => shift(point, (i + 1) / (controls.length + 1))),
            ctrl: line.ctrl ? shift(line.ctrl, .5) : undefined,
          } : {}),
          points: changingKind && (line.action === 'dribble' || action === 'dribble') ? undefined
            : updateEndpoint ? line.points?.map((point, i, points) => shift(point, i / Math.max(1, points.length - 1)))
            : line.points,
          target: action === 'shoot' ? 'basket' as const : undefined,
          targetBasketId: changingKind ? undefined : line.targetBasketId,
          targetPlayerId: playerId,
          targetMode: playerId ? changingReceiver ? 'playerCurrentPoint' as const : line.targetMode : undefined,
          createdTargetPoint: playerId ? changingReceiver ? to : line.createdTargetPoint : undefined,
          targetMachineId: machineId,
          sourceMachineId: moving ? undefined : line.sourceMachineId,
          returnPlayerId: changingKind ? undefined : line.returnPlayerId,
          returnMachineId: changingKind ? undefined : line.returnMachineId,
        };
      }),
    }));
  };

  const actionWho = (l: Line) => (l.action === 'pass' ? `${playerLabelById(l.sourcePlayerId || l.sourceMachineId)}→${playerLabelById(l.targetPlayerId || l.targetMachineId)}` : playerLabelById(l.sourcePlayerId));
  const toggleActionWith = (lineId: string) => { pushHistory(); updatePhase((p) => ({ ...p, lines: p.lines.map((l) => (l.id === lineId ? { ...l, startMode: l.startMode === 'withPrevious' ? 'afterPrevious' : 'withPrevious' } : l)) })); };

  // Réordonne les actions de la phase sans toucher aux autres éléments du terrain.
  // Tout le moteur (simulation, timing, animation) passe déjà par orderedActions(),
  // donc changer `order` suffit pour que le nouvel ordre soit utilisé partout.
  const setActionOrder = (orderedIds: string[]) => {
    if (!ph || orderedIds.length < 2) return;
    pushHistory();
    const orderById = new Map(orderedIds.map((id, index) => [id, index + 1]));
    updatePhase((p) => ({
      ...p,
      lines: p.lines.map((line) =>
        ACTION_KINDS.includes(line.action) && orderById.has(line.id)
          ? { ...line, order: orderById.get(line.id) }
          : line
      ),
    }));
  };

  const moveAction = (lineId: string, direction: -1 | 1) => {
    const ids = acts.map((action) => action.id);
    const from = ids.indexOf(lineId);
    const to = from + direction;
    if (from < 0 || to < 0 || to >= ids.length) return;
    [ids[from], ids[to]] = [ids[to], ids[from]];
    setActionOrder(ids);
  };

  const moveActionTo = (draggedId: string, targetId: string) => {
    if (draggedId === targetId) return;
    const ids = acts.map((action) => action.id);
    const from = ids.indexOf(draggedId);
    const to = ids.indexOf(targetId);
    if (from < 0 || to < 0) return;
    const [moved] = ids.splice(from, 1);
    ids.splice(to, 0, moved);
    setActionOrder(ids);
  };
  // Terrain complet en VERTICAL (portrait) ; demi-terrain conserve son format. Les coordonnées
  // sont normalisées 0..1 avec le CENTRE (0.5,0.5) comme référence commune : le rendu ancre le
  // centre au centre du canvas, donc gauche/droite et haut/bas restent cohérents d'un terrain à l'autre.
  const cw = courtType === 'full' ? 704 : 900;
  const chh = courtType === 'full' ? 1100 : 704;

  const selectedItem = selection.length === 1 ? selection[0] : null;

  const selectedMachine = selectedItem?.type==='object' ? ph?.objects.find(o=>o.id===selectedItem.id&&o.kind==='shootingMachine') : undefined;
  const selectedShot = selectedItem?.type==='line' ? ph?.lines.find(l=>l.id===selectedItem.id&&l.action==='shoot') : undefined;
  const updateMachine = (patch: Partial<Obj>) => { if(!selectedMachine)return; pushHistory(); setPhases(prev=>prev.map((phase,i)=>i===current?{...phase,objects:phase.objects.map(o=>o.id===selectedMachine.id?{...o,...patch}:o)}:phase)); };

  const selectedItemColor = (() => {
    if (!selectedItem) return '#0F0F12';
    const phase = phases[current];
    if (!phase) return '#0F0F12';
    if (selectedItem.type === 'player') {
      const color = phase.players.find((item) => item.id === selectedItem.id)?.color;
      return typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color) ? color : '#6B1A2C';
    }
    if (selectedItem.type === 'object') {
      const item = phase.objects.find((object) => object.id === selectedItem.id);
      if (!item) return '#0F0F12';
      const color = item.color;
      if (typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color)) return color;
      return item.kind === 'ball' ? '#E8743C' : '#0F0F12';
    }
    const color = phase.lines.find((line) => line.id === selectedItem.id)?.color;
    return typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color) ? color : '#0F0F12';
  })();

  const hasResizableSelection = selection.some((item) => item.type === 'object' || item.type === 'player');

  const selectedCourtPreset = savedCourtPresets.find(preset => preset.id === selectedCourtPresetId);
  const courtPresetControls = (
    <div style={{ marginTop: '1rem', paddingTop: '.85rem', borderTop: '1px solid #ECECEC' }}>
      <button
        type="button"
        className="btn"
        onClick={() => void saveCurrentCourtPreset()}
        disabled={courtPresetSaving}
        style={{ width: '100%', background: 'var(--bordeaux, #6B1A2C)', color: '#fff', fontWeight: 900 }}
      >
        {courtPresetSaving ? 'Sauvegarde…' : 'Sauvegarder ce terrain'}
      </button>
      {selectedCourtPreset && (
        <button type="button" className="btn btn-outline"
          disabled={courtPresetSaving} onClick={() => void saveCurrentCourtPreset(selectedCourtPreset)}
          style={{ width: '100%', marginTop: '.45rem' }}>
          Mettre à jour « {selectedCourtPreset.name} »
        </button>
      )}
      <div style={{ fontSize: '.7rem', color: '#777', marginTop: '.35rem', lineHeight: 1.35 }}>
        Enregistre le format, les couleurs, le parquet, les logos, le texte et les couleurs de base des joueurs sur ton compte.
      </div>

      {courtPresetStatus && <p role="status" style={{ fontSize: '.76rem', margin: '.5rem 0 0' }}>{courtPresetStatus}</p>}
      {savedCourtPresetsLoading && (
        <div style={{ fontSize: '.7rem', color: '#777', marginTop: '.55rem' }}>Chargement de mes terrains…</div>
      )}

      {savedCourtPresets.length > 0 && (
        <div style={{ marginTop: '.8rem' }}>
          <div style={{ fontSize: '.72rem', fontWeight: 900, color: '#555', textTransform: 'uppercase', letterSpacing: '.04em', marginBottom: '.4rem' }}>
            Mes terrains
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0,1fr))', gap: '.55rem' }}>
            {savedCourtPresets.map((preset) => (
              <div key={preset.id} style={{ position: 'relative', border: `1px solid ${preset.id === selectedCourtPresetId ? '#6B1A2C' : '#DDD'}`, borderRadius: 10, background: '#fff', padding: '.45rem' }}>
                <button type="button" onClick={() => loadSavedCourtPreset(preset)} aria-pressed={preset.id === selectedCourtPresetId} style={{ width: '100%', border: 0, background: 'transparent', padding: 0, cursor: 'pointer', textAlign: 'left', fontWeight: 800, fontSize: '.76rem' }}>
                  {preset.preview ? (
                    <img src={preset.preview} alt="" style={{ display:'block', width:'100%', height:96, objectFit:'contain', borderRadius:7, marginBottom:'.4rem', background:'#F6F3EE' }} />
                  ) : <span aria-hidden="true" style={{ display: 'block', position: 'relative', height: 78, overflow: 'hidden', borderRadius: 7, marginBottom: '.4rem', background: preset.style.floorColor, border: `5px solid ${preset.style.borderColor}` }}>
                    <span style={{ position: 'absolute', left: '27%', right: '27%', top: 0, height: '45%', background: preset.style.paintColor, border: `2px solid ${preset.style.lineColor}`, borderTop: 0 }} />
                    <span style={{ position: 'absolute', left: '50%', bottom: -28, width: 56, height: 56, transform: 'translateX(-50%)', border: `2px solid ${preset.style.lineColor}`, borderRadius: '50%' }} />
                    <span style={{ position: 'absolute', left: '8%', right: '8%', top: '70%', borderTop: `2px solid ${preset.style.lineColor}` }} />
                  </span>}
                  {preset.name}
                  {preset.courtType && <small style={{ display:'block', fontWeight:500 }}>{preset.courtType === 'full' ? 'Terrain entier' : 'Demi-terrain'}</small>}
                </button>
                <button type="button" onClick={() => deleteSavedCourtPreset(preset.id)} disabled={courtPresetSaving || savedCourtPresetsLoading} title={`Supprimer ${preset.name}`} aria-label={`Supprimer ${preset.name}`} style={{ position: 'absolute', right: 7, top: 7, width: 25, height: 25, border: '1px solid #E5C6CB', borderRadius: 7, background: '#fff', color: '#9F1F37', cursor: 'pointer', fontWeight: 900 }}>×</button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="mb-screen">
      <style>{CSS}</style>
      <main>
   {/* ===================== PLAQUETTE ===================== */}
<section className="page editor-page active" data-page="plaquette">
  {insertionStatus && <div role="status" aria-live="polite" style={{position:'fixed',inset:0,zIndex:5000,background:'rgba(255,255,255,.85)',display:'grid',placeItems:'center',color:'#6B1A2C',fontWeight:800}}>{insertionStatus}</div>}
  {insertionError && <div role="alert" style={{padding:'12px 16px',background:'#fff0f0',color:'#8a152b',fontWeight:700}}>{insertionError}</div>}
  <div className="ed-toolbar">
    <div className="toolbar-left">
      {exoInsertMode && (
        <button
          type="button"
          className="ed-tool"
          onClick={saveAndInsertToExo}
          disabled={!!insertionStatus || !!saving}
          title="Insérer toutes les phases dans la fiche"
          style={{ background: '#D9A441', color: '#1a1208', border: 'none' }}
        >
          <span className="icn">💾</span>
          <span>{shootingGridPending ? 'Insérer dans la grille de tir' : scoutingPending ? 'Insérer au scouting' : `Insérer les ${phases.length} schémas`}</span>
        </button>
      )}

      <Link
        href="/"
        className="ed-tool"
        onClick={() => {
          localStorage.removeItem('mybasket_plaquette_return');
          localStorage.removeItem('mybasket_plaquette_load');
          drawingSessionStorage.removeItem(RETURN_KEY);
        }}
      >
        <span className="icn">✕</span>
        <span>Fermer</span>
      </Link>

      <button type="button" className="drawing-library-toggle" aria-expanded={drawingLibraryOpen} aria-controls="drawing-library-panel" onClick={() => setDrawingLibraryOpen(value => !value)}>
        {drawingLibraryOpen ? '☷ Bibliothèque' : '☷ Ouvrir la bibliothèque'}
      </button>
      <div
        className={'ed-tool' + (editorMode === 'draw' ? ' active' : '')}
        onClick={() => setEditorMode('draw')}
      >
        <span className="icn">✏️</span>
        <span>Dessin</span>
      </div>

      <div
        className={'ed-tool' + (editorMode === 'animate' ? ' active' : '')}
        id="edAnimateBtn"
        title="Lire tout le système : début commun et toutes les options"
        onClick={() => {
          setEditorMode('animate');
          togglePlay();
        }}
      >
        <span className="icn">▶</span>
        <span>Animation</span>
      </div>

      <div
        className={'ed-tool' + (notesOpen ? ' active' : '')}
        id="edNotesBtn"
        onClick={() => setNotesOpen((o) => !o)}
      >
        <span className="icn">📝</span>
        <span>Notes</span>
      </div>
    </div>

    <div className="toolbar-center">
      <input
        type="text"
        className="ed-title"
        id="edTitle"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
    </div>

    <div className="toolbar-right">
      <div
        className="ed-icn-btn"
        id="edUndoBtn"
        title="Annuler"
        onClick={undo}
        style={{ opacity: past.length ? 1 : 0.4 }}
      >
        ↶
      </div>

      <div
        className="ed-icn-btn"
        id="edRedoBtn"
        title="Refaire"
        onClick={redo}
        style={{ opacity: future.length ? 1 : 0.4 }}
      >
        ↷
      </div>

      <div
        className="ed-icn-btn"
        id="edCourtTypeBtn"
        title="Demi/Complet"
        onClick={toggleCourt}
      >
        ⇄
      </div>

      <div
        className="ed-icn-btn"
        id="edClearBtn"
        title="Vider le terrain"
        onClick={clearTerrain}
      >
        🗑
      </div>

      <button type="button" className="ed-tool" onClick={() => setPhotoImportOpen(true)} title="Importer un dessin depuis une image" aria-label="Importer une photo">
        <span className="icn">📷</span><span className="toolbar-label-full">Importer une photo</span><span className="toolbar-label-compact" aria-hidden="true">Photo</span>
      </button>

      <button type="button" className="ed-tool" onClick={() => setVideoImportOpen(true)} title="Importer un lien vidéo" aria-label="Importer un lien vidéo">
        <span className="icn">🎬</span><span className="toolbar-label-full">Importer un lien vidéo</span><span className="toolbar-label-compact" aria-hidden="true">Vidéo</span>
      </button>

      <div style={{ position: 'relative' }}>
        <div className="ed-tool" onClick={() => setExportOpen((v) => !v)}>
          <span className="icn">📤</span>
          <span>Exporter</span>
        </div>
        {exportOpen && (
          <div style={{ position: 'absolute', right: 0, top: 'calc(100% + 8px)', zIndex: 30, width: 170, background: '#fff', border: '1px solid var(--gris-med, #ddd)', borderRadius: 10, boxShadow: '0 12px 30px rgba(0,0,0,.18)', overflow: 'hidden' }}>
            <button type="button" onClick={() => { setExportOpen(false); exportPng(); }} style={{ width: '100%', padding: '.6rem .75rem', background: '#fff', border: 'none', textAlign: 'left', cursor: 'pointer', fontWeight: 700 }}>📤 PNG</button>
            <button type="button" onClick={() => { setExportOpen(false); setPdfOpen(true); }} style={{ width: '100%', padding: '.6rem .75rem', background: '#fff', border: 'none', textAlign: 'left', cursor: 'pointer', fontWeight: 700 }}>📄 PDF coach</button>
            <button type="button" onClick={() => { setExportOpen(false); setVideoOpen(true); }} style={{ width: '100%', padding: '.6rem .75rem', background: '#fff', border: 'none', textAlign: 'left', cursor: 'pointer', fontWeight: 700 }}>🎬 Vidéo</button>
            <button type="button" onClick={() => { setExportOpen(false); exportJson(); }} style={{ width: '100%', padding: '.6rem .75rem', background: '#fff', border: 'none', textAlign: 'left', cursor: 'pointer', fontWeight: 700 }}>📋 JSON</button>
          </div>
        )}
      </div>

      {scoutingEditor ? <button type="button" className="ed-save" disabled={!scoutingReady || scoutingSaving}
        onClick={() => void insertScoutingDrawing()}>{scoutingSaving ? "Insertion…" : "Insérer dans le scouting"}</button>
        : <div className="ed-save" id="edSaveBtn" onClick={openSaveModal}>{saveMsg ? '✓ Sauvegardé' : '💾 Enregistrer'}</div>}
    </div>
  </div>

  <div className={'ed-layout' + (!drawingLibraryOpen ? ' drawing-library-collapsed' : '')}>
            {!drawingLibraryOpen && (
              <button type="button" className="drawing-library-edge-tab"
                aria-label="Rouvrir le panneau Bibliothèque et Playbook"
                aria-controls="drawing-library-panel" aria-expanded={false}
                onClick={() => {
                  setDrawingLibraryOpen(true);
                  requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.drawing-library-close')?.focus());
                }}>
                <span aria-hidden="true">›</span> Bibliothèque
              </button>
            )}
            {/* -------- BIBLIOTHÈQUE / ORGANISATION -------- */}
            <div className="ed-library" id="drawing-library-panel">
              <button type="button" className="drawing-library-close" onClick={() => {
                setDrawingLibraryOpen(false);
                requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.drawing-library-edge-tab')?.focus());
              }}>← Replier le panneau</button>
              <ContentNavigator
          embedded
          initialKind="system"
          onPreviewExercise={previewLibraryExercise}
          onSaveExercise={saveOpenedLibraryExercise}
          onPreviewSystem={(system) => {
            setOpenedLibraryExercise(null);
            window.dispatchEvent(new CustomEvent('mybasket:preview-system', {
              detail: { systemId: system.id, system, playbookOnly: system.playbookOnly }
            }));
          }}
          onSaveSystem={(system) => {
            if (openedLibraryExercise) { showHint('Ouvre ce système avant de sauvegarder ses modifications.'); return; }
            if (openedLibrarySystemId !== system.id) { showHint('Ouvre ce système avant de sauvegarder ses modifications.'); return; }
            void saveOpenedLibrarySystem(system.id);
          }}
        />
            </div>

            {/* -------- PHASES — DOCK BAS -------- */}
            <aside className="ed-left" style={{ display: 'block', visibility: 'visible', opacity: 1 }}>
              <div className="ed-tabs">
                <div className="ed-tab active" data-tab="phases">Phases</div>
                
              </div>

              <div id="tabPhases">
                <div className="ph-counter" id="phCounter">PHASE {visiblePhaseNumber}/{visiblePhaseIndices.length}</div>
                <div className="ph-actions">
                  <div className="ph-act" id="phNext" onClick={nextPhase}><span className="ico">→</span><span>Next</span></div>
                  <div className="ph-act" id="phClone" onClick={clonePhase}><span className="ico">⎘</span><span>Clone</span></div>
                  <div className="ph-act" id="phEmpty" onClick={emptyPhaseBtn}><span className="ico">▢</span><span>Empty</span></div>
                  <div className="ph-act" id="phDel" onClick={delPhase}><span className="ico">🗑</span><span>Del</span></div>
                </div>
                <div className="drawing-options-panel">
                  <div className="option-panel-heading">{options.length ? 'OPTIONS DU SYSTÈME' : 'PLUSIEURS LECTURES ?'}</div>
                  {options.length > 0 && <>
                    <div className="option-common-label">Début commun · jusqu’à la phase {phases.findIndex(phase => phase.phaseId === options[0].fromPhaseId) + 1}</div>
                    <div className="drawing-options-list" role="group" aria-label="Options du système">
                      {options.map(option => <button type="button" key={option.id} aria-pressed={selectedOption?.id === option.id}
                        onClick={() => chooseOption(option.id)}><span>⑂ {option.name}</span><small>{phases.filter(phase => phase.option?.id === option.id).length} phases</small></button>)}
                    </div>
                    <details className="option-settings" key={selectedOption?.id}>
                      <summary>Renommer / supprimer l’option</summary>
                      <label>Nom de l’option<input key={selectedOption?.name} defaultValue={selectedOption?.name || ''} maxLength={60} onBlur={event => { if (event.target.value.trim() !== selectedOption?.name) renameOption(event.target.value); }} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} /></label>
                      <button type="button" className="option-delete" onClick={deleteOption}>Supprimer cette option</button>
                    </details>
                  </>}
                  {!optionFormOpen ? <button type="button" className="option-add" onClick={() => { setOptionName(''); setOptionFormOpen(true); }}>+ {options.length ? 'Ajouter une option' : 'Créer des options ici'}</button>
                    : <form onSubmit={event => { event.preventDefault(); createOption(); }} className="option-create-form">
                      <label>Nom de la nouvelle option<input autoFocus maxLength={60} placeholder="Ex. Backdoor" value={optionName} onChange={event => setOptionName(event.target.value)} /></label>
                      <small>À partir de la fin de la phase {options.length ? phases.findIndex(phase => phase.phaseId === options[0].fromPhaseId) + 1 : current + 1}. Les positions et ballons sont repris.</small>
                      <div><button type="button" onClick={() => setOptionFormOpen(false)}>Annuler</button><button type="submit">Créer l’option</button></div>
                    </form>}
                </div>
                <div className="phases-list" id="phasesList">
                  {visiblePhaseIndices.map((i, pathIndex) => { const p = phases[i]; return (
                    <div
                      key={p.phaseId || i}
                      role="button" tabIndex={0} aria-label={`Phase ${pathIndex + 1}${p.option ? ' · ' + p.option.name : ' · Début commun'}`}
                      onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); stopAnim(); setCurrent(i); setSelection([]); } }}
                      className={'ph-thumb' + (i === current ? ' active' : '')}
                      onClick={() => { stopAnim(); setCurrent(i); currentRef.current = i; setSelection([]); }}
                      style={phaseCourtThumbnailUrl ? { backgroundImage: `url(${phaseCourtThumbnailUrl})` } : undefined}
                    >
                      {p.players.map((pl) => (
                        <span key={pl.id} style={{ position: 'absolute', left: `${pl.x * 100}%`, top: `${(pl.y / 0.5) * 100}%`, width: 7, height: 7, marginLeft: -3.5, marginTop: -3.5, borderRadius: pl.shape === 'square' ? 1 : '50%', background: pl.team === 'def' ? '#D62828' : '#D4A24C', border: '1px solid #0F0F12' }} />
                      ))}
                      {p.objects.map((o) => (
                        o.kind === 'ball' ? (
                          <img key={o.id} src={BALL_ICON_URL} alt="" style={{ position: 'absolute', left: `${o.x * 100}%`, top: `${(o.y / 0.5) * 100}%`, width: 7, height: 7, marginLeft: -3.5, marginTop: -3.5, borderRadius: '50%', objectFit: 'cover' }} />
                        ) : (
                          <span key={o.id} style={{ position: 'absolute', left: `${o.x * 100}%`, top: `${(o.y / 0.5) * 100}%`, width: 4, height: 4, marginLeft: -2, marginTop: -2, borderRadius: '50%', background: '#0F0F12' }} />
                        )
                      ))}
                      <span className="pnum">{pathIndex + 1}</span>
                      <span className="option-phase-label">{p.option?.name || (options.length ? 'Début commun' : '')}</span>
                      <span style={{ position: 'absolute', bottom: 1, right: 2, fontSize: 8, fontWeight: 700, color: '#0F0F12', background: 'rgba(255,255,255,0.78)', borderRadius: 3, padding: '0 2px', lineHeight: 1.3 }}>{p.duration ?? 1.5}s</span>
                      {i > 0 && p.startMode === 'withPrevious' && (
                        <span title="Démarre en même temps que la précédente" style={{ position: 'absolute', top: 1, left: 2, fontSize: 9, fontWeight: 700, color: '#fff', background: 'var(--or, #D4A24C)', borderRadius: 3, padding: '0 2px', lineHeight: 1.3 }}>⇉</span>
                      )}
                    </div>
                  ); })}
                </div>

                {notesOpen && (
                  <div style={{ marginTop: '.7rem' }}>
                    <div className="sec-lab" style={{ marginBottom: '.3rem' }}>NOTES</div>
                    <textarea
                      value={ph ? ph.notes : ''}
                      onFocus={pushHistory}
                      onChange={(e) => { const v = e.target.value; updatePhase((p) => ({ ...p, notes: v })); }}
                      placeholder="Notes de la phase…"
                      style={{ width: '100%', minHeight: 90, resize: 'vertical', border: '1px solid var(--gris-med)', borderRadius: 6, padding: '.5rem', fontSize: '.8rem', fontFamily: 'inherit' }}
                    />
                  </div>
                )}

                <div id="timingPanel" style={{ marginTop: '.85rem', paddingTop: '.85rem', borderTop: '1px solid var(--gris-med)' }}>
                  <div className="sec-lab" style={{ marginBottom: '.45rem' }}>TIMING — PHASE {visiblePhaseNumber}</div>
                  <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '.8rem', marginBottom: '.5rem' }}>
                    Durée (s)
                    <input
                      type="number" min={0.1} step={0.1}
                      value={ph?.duration ?? 1.5}
                      onFocus={pushHistory}
                      onChange={(e) => { const v = Math.max(0.1, Number(e.target.value) || 1.5); updatePhase((p) => ({ ...p, duration: v })); }}
                      style={{ width: 64, padding: '.25rem .35rem', border: '1px solid var(--gris-med)', borderRadius: 6, fontSize: '.8rem' }}
                    />
                  </label>
                  <select
                    value={current === 0 ? 'afterPrevious' : (ph?.startMode ?? 'afterPrevious')}
                    disabled={current === 0}
                    onChange={(e) => { pushHistory(); const v = e.target.value as 'withPrevious' | 'afterPrevious'; updatePhase((p) => ({ ...p, startMode: v })); }}
                    style={{ width: '100%', padding: '.3rem .35rem', border: '1px solid var(--gris-med)', borderRadius: 6, fontSize: '.8rem', background: '#fff' }}
                  >
                    <option value="afterPrevious">Après la précédente</option>
                    <option value="withPrevious">En même temps que la précédente</option>
                  </select>
                  {current === 0 && <div style={{ marginTop: '.4rem', fontSize: '.72rem', color: 'var(--gris-text, #6b6b6b)' }}>La 1ʳᵉ phase démarre toujours au début.</div>}
                  {current > 0 && (ph?.startMode === 'withPrevious') && <div style={{ marginTop: '.4rem', fontSize: '.72rem', color: 'var(--or, #D4A24C)', fontWeight: 600 }}>⇉ démarre en même temps que la phase {current}</div>}

                  {/* ----- TIMING ACTIONS ----- */}
                  <div style={{ marginTop: '.85rem', paddingTop: '.7rem', borderTop: '1px solid var(--gris-med)' }}>
                    <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: '.2rem' }}>
                      <div className="sec-lab">⏱ TIMING ACTIONS</div>
                      <div style={{ fontSize: '.72rem', color: '#6b6b6b' }}>{acts.length} étape(s)</div>
                    </div>
                    <div style={{ fontSize: '.72rem', color: '#6b6b6b', marginBottom: '.5rem', lineHeight: 1.35 }}>Glisse une action ou utilise ↑ ↓ pour changer son ordre. Clique ↔ pour la faire démarrer en même temps que la précédente.</div>
                    {acts.length === 0 && <div style={{ fontSize: '.75rem', color: '#9a9a9a', fontStyle: 'italic' }}>Aucune action sur cette phase.</div>}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      {acts.map((l, i) => {
                        const sel = selection.some((s) => s.type === 'line' && s.id === l.id);
                        const withPrev = i > 0 && l.startMode === 'withPrevious';
                        return (
                          <div
                            key={l.id}
                            draggable
                            onDragStart={(e) => {
                              setDraggedActionId(l.id);
                              e.dataTransfer.effectAllowed = 'move';
                              e.dataTransfer.setData('text/plain', l.id);
                            }}
                            onDragEnd={() => setDraggedActionId(null)}
                            onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }}
                            onDrop={(e) => {
                              e.preventDefault();
                              const draggedId = draggedActionId || e.dataTransfer.getData('text/plain');
                              if (draggedId) moveActionTo(draggedId, l.id);
                              setDraggedActionId(null);
                            }}
                            style={{
                              display: 'flex', alignItems: 'center', gap: 5,
                              border: '1px solid ' + (sel ? 'var(--or, #D4A24C)' : 'var(--gris-med)'),
                              background: draggedActionId === l.id ? 'rgba(107,26,44,.08)' : (sel ? 'rgba(212,162,76,0.12)' : '#fff'),
                              borderRadius: 6, padding: '.28rem .32rem', cursor: 'grab',
                              opacity: draggedActionId === l.id ? .6 : 1,
                            }}
                          >
                            <span title="Cliquer-déplacer pour changer l'ordre" style={{ color: '#999', fontSize: 13, lineHeight: 1, cursor: 'grab', userSelect: 'none' }}>⋮⋮</span>
                            <span
                              onClick={(e) => { e.stopPropagation(); if (i > 0) toggleActionWith(l.id); }}
                              title={i === 0 ? 'La 1ʳᵉ action démarre toujours en premier' : 'En même temps que la précédente'}
                              style={{ flex: '0 0 auto', width: 20, height: 20, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 4, fontSize: 11, fontWeight: 700, border: '1px solid ' + (withPrev ? 'var(--or, #D4A24C)' : 'var(--gris-med)'), background: withPrev ? 'var(--or, #D4A24C)' : '#fff', color: withPrev ? '#fff' : (i === 0 ? '#cfcfcf' : '#6b6b6b'), cursor: i === 0 ? 'default' : 'pointer' }}
                            >↔</span>
                            <span onClick={() => setSelection([{ type: 'line', id: l.id }])} style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 }}>
                              <span style={{ flex: '0 0 auto', fontWeight: 800, fontSize: '.8rem', minWidth: 14 }}>{i + 1}</span>
                              <span style={{ flex: '0 0 auto', width: 16, textAlign: 'center', fontWeight: 700 }}>{actionIcon(l.action)}</span>
                              <span style={{ flex: 1, minWidth: 0, fontSize: '.8rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{actionName(l.action)}</span>
                              <span style={{ flex: '0 0 auto', fontSize: '.75rem', color: '#6b6b6b', fontWeight: 600 }}>{actionWho(l)}</span>
                            </span>
                            <button
                              type="button"
                              disabled={i === 0}
                              title="Monter cette action"
                              onClick={(e) => { e.stopPropagation(); moveAction(l.id, -1); }}
                              style={{ width: 22, height: 22, border: '1px solid var(--gris-med)', borderRadius: 4, background: '#fff', cursor: i === 0 ? 'default' : 'pointer', opacity: i === 0 ? .3 : 1, lineHeight: 1, padding: 0 }}
                            >↑</button>
                            <button
                              type="button"
                              disabled={i === acts.length - 1}
                              title="Descendre cette action"
                              onClick={(e) => { e.stopPropagation(); moveAction(l.id, 1); }}
                              style={{ width: 22, height: 22, border: '1px solid var(--gris-med)', borderRadius: 4, background: '#fff', cursor: i === acts.length - 1 ? 'default' : 'pointer', opacity: i === acts.length - 1 ? .3 : 1, lineHeight: 1, padding: 0 }}
                            >↓</button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

              </div>
            </aside>

            {/* -------- TERRAIN -------- */}
            <div className="ed-canvas-wrap" style={{ position: 'relative' }}>
              <div className="drawing-option-context">
                <span>{selectedOption ? `Début commun › ${selectedOption.name}` : 'Système · déroulé des phases'}</span>
                <span>Phase {visiblePhaseNumber} / {visiblePhaseIndices.length}</span>
              </div>
              <div className="court-view-switch">
                <button type="button" className="court-view-switch-btn" id="courtToggleBtn" onClick={toggleCourt}>
                  🏟 Terrain : {courtType === 'half' ? 'Demi' : 'Complet'}
                </button>
              </div>
              {hint && (
                <div style={{ position: 'absolute', top: 10, left: '50%', transform: 'translateX(-50%)', zIndex: 5, background: 'rgba(15,15,18,0.92)', color: '#fff', padding: '.5rem .85rem', borderRadius: 8, fontSize: '.82rem', fontWeight: 600, pointerEvents: 'none', whiteSpace: 'nowrap' }}>{hint}</div>
              )}
              {librarySchemaImage && (
                <figure style={{ margin: 0, width: '100%', textAlign: 'center' }}>
                  <img src={librarySchemaImage} alt={title} style={{ maxWidth: '100%', maxHeight: '65vh', objectFit: 'contain' }} />
                  <figcaption>Schéma en lecture seule</figcaption>
                </figure>
              )}
              <canvas
                hidden={!!librarySchemaImage}
                id="playCanvas"
                ref={canvasRef}
                width={cw}
                height={chh}
                data-court={courtType}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerLeave={onPointerUp}
                onDoubleClick={onDoubleClick}
              ></canvas>
              {!librarySchemaImage && <div className="drawing-option-reader">
                <button type="button" onClick={readSelectedOption}>{isPlaying && playbackModeRef.current === 'option' ? 'Ⅱ Pause' : `▶ Lire ${selectedOption ? 'cette option' : 'le système'}`}</button>
                <button type="button" onClick={stopAnim}>■ Arrêter</button>
              </div>}
              {!librarySchemaImage && options.length > 0 && <details className="drawing-option-overview">
                <summary>Vue des options · {options.length} lectures</summary>
                <div className="option-tree-common">Début commun · {drawingPath(phases).length} phases</div>
                {options.map(option => <div key={option.id} className="option-tree-row">
                  <button type="button" aria-pressed={selectedOption?.id === option.id} onClick={() => chooseOption(option.id)}>⑂ {option.name}</button>
                  <div>{drawingPath(phases, option.id).filter(index => phases[index].option).map((index, position) => <button type="button" key={phases[index].phaseId || index} onClick={() => { chooseOption(option.id); setCurrent(index); currentRef.current = index; }}><span className="option-mini-court" style={{ backgroundImage: `url(${phaseCourtThumbnailUrl})` }}>{phases[index].players.map(player => <i key={player.id} style={{ left: `${player.x * 100}%`, top: `${player.y / (courtType === 'full' ? 1.25 : .5) * 100}%`, background: player.team === 'def' ? '#D62828' : '#6B1A2C' }}>{player.label}</i>)}</span><span>Phase {position + 1}</span></button>)}</div>
                </div>)}
              </details>}
            </div>

            {/* -------- DROITE -------- */}
            <aside className="ed-right">
              <div className="right-card right-card-players">
                <div className="right-card-title"><span>👤</span> Joueurs</div>

                <div className="players-row players-row-main" id="row-circle">
                  {[1, 2, 3, 4, 5].map((i) => (
                    <div key={i} className={'pl-btn s-circle' + (isPlayer(String(i), 'att', 'circle') ? ' active' : '')} onClick={() => pick({ kind: 'player', label: String(i), team: 'att', shape: 'circle' })}>{i}</div>
                  ))}
                </div>
                <div className="players-row players-row-main" id="row-square">
                  {[1, 2, 3, 4, 5].map((i) => (
                    <div key={i} className={'pl-btn s-square' + (isPlayer(String(i), 'att', 'square') ? ' active' : '')} onClick={() => pick({ kind: 'player', label: String(i), team: 'att', shape: 'square' })}>{i}</div>
                  ))}
                </div>
                <div className="players-row players-row-main" id="row-defense">
                  {[1, 2, 3, 4, 5].map((i) => (
                    <div key={i} className={'pl-btn s-defense' + (isPlayer('X' + i, 'def', 'circle') ? ' active' : '')} onClick={() => pick({ kind: 'player', label: 'X' + i, team: 'def', shape: 'circle' })}>X{i}</div>
                  ))}
                </div>

                <div className="player-mode-row">
                  <button className={'player-role-btn' + (placeMode === 'att' ? ' mode-on' : '')} id="placeAttBtn" onClick={() => { setTool({ kind: 'none' }); setSelection([]); setPlaceIdx(0); setPlaceMode((m) => (m === 'att' ? null : 'att')); }}>
                    <span className="player-role-icon player-role-att">●</span><span>Attaquant</span>
                  </button>
                  <button className={'player-role-btn' + (placeMode === 'def' ? ' mode-on' : '')} id="placeDefBtn" onClick={() => { setTool({ kind: 'none' }); setSelection([]); setPlaceIdx(0); setPlaceMode((m) => (m === 'def' ? null : 'def')); }}>
                    <span className="player-role-icon player-role-def">○</span><span>Défenseur</span>
                  </button>
                  <button className={'player-role-btn coach-role-btn' + (isPlayer('C', 'att', 'circle', true) ? ' active' : '')} title="Coach" onClick={() => pick({ kind: 'player', label: 'C', team: 'att', shape: 'circle', coach: true })}>
                    <span className="coach-avatar" aria-hidden="true"><span className="coach-cap">▰</span><span className="coach-head">●</span></span><span>Coach</span>
                  </button>
                </div>
              </div>

              <div className="right-card">
                <div className="right-card-title"><span>⚡</span> Actions</div>
                <div className="actions-grid actions-grid-large">
                  <div className={'act-btn' + (isAction('select') ? ' active' : '')} data-action="select" onClick={() => pick({ kind: 'action', action: 'select' })}><span className="icn">↖</span><span>Sélection</span></div>
                  <div className={'act-btn' + (isAction('dribble') ? ' active' : '')} data-action="dribble" onClick={() => pick({ kind: 'action', action: 'dribble' })}><span className="icn">∿</span><span>Dribble</span></div>
                  <div className={'act-btn' + (isAction('pass') ? ' active' : '')} data-action="pass" onClick={() => pick({ kind: 'action', action: 'pass' })}><span className="icn">{'-->'}</span><span>Passe</span></div>
                  <div className={'act-btn' + (isAction('cut') ? ' active' : '')} data-action="cut" onClick={() => pick({ kind: 'action', action: 'cut' })}><span className="icn">→</span><span>Cut</span></div>
                  <div className={'act-btn' + (isAction('screen') ? ' active' : '')} data-action="screen" onClick={() => pick({ kind: 'action', action: 'screen' })}><span className="icn">⊺</span><span>Écran</span></div>
                  <div className={'act-btn' + (isAction('shoot') ? ' active' : '')} data-action="shoot" onClick={() => pick({ kind: 'action', action: 'shoot' })}><span className="icn">⊕</span><span>Tir</span></div>
                  <div className={'act-btn' + (isAction('giveball') ? ' active' : '')} data-action="giveball" onClick={() => pick({ kind: 'action', action: 'giveball' })}><span className="icn">🏀</span><span>Donner ballon</span></div>
                </div>
              </div>

              <div className="right-card">
                <div className="right-card-title"><span>🧰</span> Outils</div>
                <div className="misc-grid misc-grid-large">
                  <div className={'misc-btn' + (isObj('ball') ? ' active' : '')} id="addBallBtn" title="Ballon" onClick={() => pick({ kind: 'object', obj: 'ball' })}>🏀</div>
                  <div className={'misc-btn' + (isObj('cone') ? ' active' : '')} data-misc="cone" title="Plot" onClick={() => pick({ kind: 'object', obj: 'cone' })}><img src="/plaquette/plot.svg" alt="Plot" style={{ width: 30, height: 30, objectFit: 'contain' }} /></div>
                  <div className={'misc-btn' + (isObj('lateralBasket') ? ' active' : '')} data-misc="lateralBasket" title="Panier latéral" onClick={() => pick({ kind: 'object', obj: 'lateralBasket' })}><img src="/plaquette/panier-lateral.svg" alt="Panier latéral" style={{ width: 36, height: 30, objectFit: 'contain' }} /></div>
                  <button type="button" className={'misc-btn'+(isObj('shootingMachine')?' active':'')} title="Machine à ballons — passes et récupération des tirs" onClick={()=>pick({kind:'object',obj:'shootingMachine'})}><img src="/plaquette/shooting-machine.svg" alt="Machine à ballons" style={{width:32,height:36}}/></button>
                  <div className={'misc-btn' + (isObj('triangle') ? ' active' : '')} data-misc="triangle" title="Triangle" onClick={() => pick({ kind: 'object', obj: 'triangle' })}>△</div>
                  <div className={'misc-btn' + (isObj('square') ? ' active' : '')} data-misc="square" title="Carré" onClick={() => pick({ kind: 'object', obj: 'square' })}>■</div>
                  <div className={'misc-btn' + (isObj('circle') ? ' active' : '')} data-misc="circle" title="Rond" onClick={() => pick({ kind: 'object', obj: 'circle' })}>●</div>
                  <div className={'misc-btn' + (isObj('text') ? ' active' : '')} data-misc="text" title="Texte" onClick={() => pick({ kind: 'object', obj: 'text' })}>T</div>
                  <div className={'misc-btn' + (isObj('handoff') ? ' active' : '')} data-misc="handoff" title="Main à main : le changement de porteur s’applique au schéma suivant" style={{ fontFamily: 'Arial,sans-serif', fontWeight: 900 }} onClick={() => pick({ kind: 'object', obj: 'handoff' })}>H</div>
                  <div className={'misc-btn' + (isObj('straightLine') ? ' active' : '')} data-misc="straightLine" title="Trait droit libre — non rattaché à un joueur" onClick={() => pick({ kind: 'object', obj: 'straightLine' })}>━</div>
                  <div className={'misc-btn' + (isObj('straightArrow') ? ' active' : '')} data-misc="straightArrow" title="Flèche droite libre — non rattachée à un joueur" onClick={() => pick({ kind: 'object', obj: 'straightArrow' })}>→</div>
                  <div className={'misc-btn' + (isObj('freedraw') ? ' active' : '')} data-misc="freedraw" title="Dessin libre" onClick={() => pick({ kind: 'object', obj: 'freedraw' })}>✎</div>
                </div>
              </div>

              <div className="right-card right-card-settings">
                <button type="button" className="right-card-title right-card-toggle" onClick={() => setTerrainPanelOpen((open) => !open)}>
                  <span><span>🏟</span> Terrain</span><span className="panel-chevron">{terrainPanelOpen ? '⌃' : '⌄'}</span>
                </button>
                {terrainPanelOpen && (
                  <div className="right-settings-stack">
                    <button className="btn btn-outline btn-block btn-small" id="courtColorsBtn" onClick={() => setCourtStyleOpen(true)}>🎨 Couleurs du terrain</button>
                    <button className="btn btn-outline btn-block btn-small" id="courtBrandingBtn" onClick={() => setCourtBrandingOpen(true)}>✨ Personnaliser le terrain</button>
                    <button type="button" className="btn btn-outline btn-block btn-small" id="courtResetBtn" onClick={resetCourtAppearance} title="Restaurer les couleurs, le logo et le texte d'origine du terrain">↺ Réinitialiser le terrain</button>
                  </div>
                )}
              </div>

              <div className={'right-card right-card-settings' + (selection.length ? ' has-selection' : '')}>
                <button type="button" className="right-card-title right-card-toggle" onClick={() => setSelectionPanelOpen((open) => !open)}>
                  <span><span>🎯</span> Sélection</span><span className="panel-chevron">{selectionPanelOpen ? '⌃' : '⌄'}</span>
                </button>
                {selectionPanelOpen && (
                  <div className="right-settings-stack">
                    {!selection.length ? (
                      <div className="selection-empty-hint">Sélectionne un joueur, une forme ou une action pour modifier ses propriétés.</div>
                    ) : (
                      <>
                        <label className="settings-label">Couleur de la sélection</label>
                        <input
                          key={`selection-color-${current}-${selectedItem?.type || 'none'}-${selectedItem?.id || 'none'}-${selectedItemColor}`}
                          type="color"
                          id="colorPicker"
                          value={selectedItemColor}
                          onChange={(e) => {
                            const c = e.target.value;
                            if (!selection.length) return;
                            pushHistory();
                            const has = (t: string, id: string) => selection.some((item) => item.type === t && item.id === id);
                            setPhases((prev) => prev.map((phase, i) => (i === current ? {
                              ...phase,
                              players: phase.players.map((item) => (has('player', item.id) ? { ...item, color: c } : item)),
                              objects: phase.objects.map((item) => (has('object', item.id) ? { ...item, color: c } : item)),
                              lines: phase.lines.map((item) => (has('line', item.id) ? { ...item, color: c } : item)),
                            } : phase)));
                          }}
                          style={{ width: '100%', height: 40, cursor: 'pointer' }}
                        />

                        {selectedMachine && <div style={{display:'grid',gap:8}}>
                          <b>Machine à ballons</b>
                          <label><input type="checkbox" checked={!!selectedMachine.infiniteBalls} onChange={e=>updateMachine({infiniteBalls:e.target.checked})}/> Réserve illimitée</label>
                          <label>Ballons en réserve <input type="number" min={0} max={999} disabled={!!selectedMachine.infiniteBalls} value={machineBallCount(selectedMachine)} onChange={e=>updateMachine({ballCount:Math.max(0,Math.min(999,Number(e.target.value)||0))})}/></label>
                          <label><input type="checkbox" checked={selectedMachine.collectsShots!==false} onChange={e=>updateMachine({collectsShots:e.target.checked})}/> Récupérer les prochains tirs près du panier</label>
                          <small>Le tir conserve sa cible sur le panier. Le ballon revient ensuite dans la machine.</small>
                        </div>}
                        {selectedShot && <label className="settings-label">Rebond / récupération après le tir
                          <select aria-label="Joueur ou machine qui récupère le ballon après le tir" value={selectedShot.returnPlayerId?`player:${selectedShot.returnPlayerId}`:selectedShot.returnMachineId?`machine:${selectedShot.returnMachineId}`:''} onChange={e=>{pushHistory();const value=e.target.value;const returnPlayerId=value.startsWith('player:')?value.slice(7):undefined;const returnMachineId=value.startsWith('machine:')?value.slice(8):undefined;setPhases(prev=>prev.map((phase,i)=>i===current?{...phase,lines:phase.lines.map(l=>l.id===selectedShot.id?{...l,returnPlayerId,returnMachineId}:l)}:phase));}}>
                            <option value="">Sans récupération</option>
                            <optgroup label="Joueurs · rebond">
                              {ph?.players.filter(p=>!p.coach).map(p=><option key={p.id} value={`player:${p.id}`}>Joueur {p.label}{p.name?` · ${p.name}`:''}{p.id===selectedShot.sourcePlayerId?' · propre rebond':''}</option>)}
                            </optgroup>
                            {!!ph?.objects.some(o=>o.kind==='shootingMachine')&&<optgroup label="Machines à ballons">{ph.objects.filter(o=>o.kind==='shootingMachine').map((o,i)=><option key={o.id} value={`machine:${o.id}`}>Machine {i+1}</option>)}</optgroup>}
                          </select>
                          <small>Le tir reste dirigé vers le panier. Le joueur choisi va au rebond sous ce panier, y récupère le ballon et y termine la phase.</small>
                        </label>}

                        <label className="settings-label">Taille</label>
                        <input
                          type="range"
                          min="0.4"
                          max="3"
                          step="0.05"
                          defaultValue="1"
                          disabled={!hasResizableSelection}
                          onChange={(e) => {
                            const size = Number(e.target.value);
                            if (!hasResizableSelection) return;
                            const has = (t: string, id: string) => selection.some((item) => item.type === t && item.id === id);
                            setPhases((prev) => prev.map((phase, i) => (i === current ? {
                              ...phase,
                              players: phase.players.map((item) => (has('player', item.id) ? { ...item, size } : item)),
                              objects: phase.objects.map((item) => (has('object', item.id) ? { ...item, size } : item)),
                            } : phase)));
                          }}
                          onPointerDown={() => pushHistory()}
                          style={{ width: '100%', cursor: hasResizableSelection ? 'pointer' : 'not-allowed', opacity: hasResizableSelection ? 1 : 0.45 }}
                        />

                        <div className="selection-actions-row">
                          <button className="btn btn-outline btn-small" onClick={() => rotateSelected(-15)}>↺ -15°</button>
                          <button className="btn btn-outline btn-small" onClick={() => rotateSelected(15)}>↻ +15°</button>
                        </div>
                        <div className="selection-actions-row">
                          <button className="btn btn-red btn-small" id="delSelectedBtn" onClick={deleteSelected}>🗑 Supprimer</button>
                          <button className="btn btn-outline btn-small" id="dupSelectedBtn" onClick={duplicateSelected}>⎘ Dupliquer</button>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            </aside>
          </div>

        </section>
        {/* ===================== MODALE ENREGISTRER / INSÉRER ===================== */}
        {saveOpen && (
          <div
            onClick={() => !saving && setSaveOpen(false)}
            style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 4200, padding: '1rem' }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{ background: '#fff', borderRadius: 12, padding: '1.2rem 1.3rem', width: 390, maxWidth: '92vw', boxShadow: '0 14px 50px rgba(0,0,0,.35)', borderTop: '4px solid var(--bordeaux, #6B1A2C)' }}
            >
              <div style={{ fontWeight: 800, fontSize: '1.05rem', color: 'var(--bordeaux, #6B1A2C)', marginBottom: '.25rem' }}>💾 Envoyer vers MyBasket</div>
              <div style={{ fontSize: '.8rem', color: '#6b6b6b', marginBottom: '1rem', lineHeight: 1.45 }}>
                La plaquette sera capturée phase par phase, uploadée dans Supabase, puis envoyée dans la page de création choisie.
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '.55rem' }}>
                {(openedLibrarySystemId || openedLibraryExercise) && <button
                  disabled={!!saving}
                  onClick={async () => {
                    if (openedLibraryExercise) { await saveOpenedLibraryExercise(); return; }
                    if (openedLibrarySystemId) await saveOpenedLibrarySystem(openedLibrarySystemId);
                  }}
                  style={{ padding: '.75rem', borderRadius: 9, border: 'none', background: 'var(--or, #D4A24C)', color: '#0F0F12', fontWeight: 900, fontSize: '.9rem', cursor: saving ? 'wait' : 'pointer' }}
                >
                  {saving === 'library-system' || saving === 'library-exercise' ? 'Enregistrement…' : openedLibraryExercise ? '💾 Enregistrer les modifications de l’exercice' : '💾 Enregistrer les modifications'}
                </button>}

                {exoInsertMode && (
                  <button
                    disabled={!!saving}
                    onClick={saveAndInsertToExo}
                    style={{ padding: '.7rem', borderRadius: 9, border: 'none', background: 'var(--or, #D4A24C)', color: '#0F0F12', fontWeight: 800, fontSize: '.9rem', cursor: saving ? 'wait' : 'pointer' }}
                  >
                    {shootingGridPending ? '💾 Insérer dans la grille de tir' : scoutingPending ? '💾 Insérer au scouting' : '💾 Insérer dans la fiche en cours'}
                  </button>
                )}

                <button
                  disabled={!!saving}
                  onClick={() => saveAndGoCreate('systeme')}
                  style={{ padding: '.7rem', borderRadius: 9, border: 'none', background: 'var(--bordeaux, #6B1A2C)', color: '#fff', fontWeight: 700, fontSize: '.9rem', cursor: saving ? 'wait' : 'pointer', opacity: saving && saving !== 'systeme' ? 0.5 : 1 }}
                >
                  {saving === 'systeme' ? 'Envoi…' : '🗂 Créer un système'}
                </button>

                <button
                  disabled={!!saving}
                  onClick={() => saveAndGoCreate('exercice')}
                  style={{ padding: '.7rem', borderRadius: 9, border: 'none', background: '#F3E3B4', color: '#0F0F12', fontWeight: 800, fontSize: '.9rem', cursor: saving ? 'wait' : 'pointer', opacity: saving && saving !== 'exercice' ? 0.5 : 1 }}
                >
                  {saving === 'exercice' ? 'Envoi…' : '📋 Créer un exercice'}
                </button>

                <button
                  disabled={!!saving}
                  onClick={() => setSaveOpen(false)}
                  style={{ marginTop: '.2rem', padding: '.55rem', borderRadius: 9, border: '1px solid var(--gris-med, #ddd)', background: '#fff', fontWeight: 600, fontSize: '.85rem', cursor: saving ? 'not-allowed' : 'pointer' }}
                >
                  Annuler
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ===================== MODALE JOUEUR ===================== */}
        {editingPlayer && (
          <div
            onClick={() => setEditingId(null)}
            style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{ width: 340, maxWidth: '92vw', maxHeight: '88vh', overflowY: 'auto', background: '#fff', borderRadius: 12, boxShadow: '0 18px 50px rgba(0,0,0,.35)', borderTop: '4px solid var(--bordeaux)' }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '.7rem 1rem', borderBottom: '1px solid var(--gris-med)' }}>
                <b style={{ fontFamily: 'var(--varsity)', color: 'var(--bordeaux)', fontSize: '.95rem' }}>Joueur {editingPlayer.label}</b>
                <span onClick={() => setEditingId(null)} style={{ cursor: 'pointer', fontSize: '1.2rem', lineHeight: 1, color: 'var(--gris-text)' }}>✕</span>
              </div>

              <div style={{ padding: '1rem', display: 'flex', flexDirection: 'column', gap: '.7rem' }}>
                <label style={{ fontSize: '.78rem', fontWeight: 600 }}>Nom
                  <input type="text" value={editingPlayer.name || ''} onFocus={pushHistory} onChange={(e) => updatePlayer(editingPlayer.id, { name: e.target.value })}
                    placeholder="Nom du joueur" style={{ width: '100%', marginTop: 4, padding: '.45rem .6rem', border: '1px solid var(--gris-med)', borderRadius: 6, fontFamily: 'inherit', fontSize: '.85rem' }} />
                </label>

                <label style={{ fontSize: '.78rem', fontWeight: 600 }}>Numéro / texte
                  <input type="text" value={editingPlayer.label} onFocus={pushHistory} onChange={(e) => updatePlayer(editingPlayer.id, { label: e.target.value })}
                    style={{ width: '100%', marginTop: 4, padding: '.45rem .6rem', border: '1px solid var(--gris-med)', borderRadius: 6, fontFamily: 'inherit', fontSize: '.85rem' }} />
                </label>

                <div style={{ display: 'flex', gap: '.7rem' }}>
                  <label style={{ fontSize: '.78rem', fontWeight: 600, flex: '0 0 auto' }}>Couleur
                    <input type="color" value={editingPlayer.color || (editingPlayer.team === 'def' ? '#D62828' : '#6B1A2C')} onFocus={pushHistory} onChange={(e) => updatePlayer(editingPlayer.id, { color: e.target.value })}
                      style={{ display: 'block', marginTop: 4, width: 56, height: 32, cursor: 'pointer', border: '1px solid var(--gris-med)', borderRadius: 6 }} />
                  </label>
                  <label style={{ fontSize: '.78rem', fontWeight: 600, flex: 1 }}>Taille
                    <input type="range" min={0.6} max={1.8} step={0.05} value={editingPlayer.size || 1} onPointerDown={pushHistory} onChange={(e) => updatePlayer(editingPlayer.id, { size: parseFloat(e.target.value) })}
                      style={{ width: '100%', marginTop: 10 }} />
                  </label>
                </div>

                <div>
                  <div style={{ fontSize: '.78rem', fontWeight: 600, marginBottom: 4 }}>Photo</div>
                  <div style={{ display: 'flex', gap: '.4rem', flexWrap: 'wrap' }}>
                    <label className="btn btn-outline btn-small" style={{ cursor: 'pointer' }}>
                      {editingPlayer.photo ? 'Changer' : 'Ajouter'}
                      <input type="file" accept="image/*" style={{ display: 'none' }} onChange={(e) => onPhotoFile(editingPlayer.id, e.target.files && e.target.files[0])} />
                    </label>
                    {editingPlayer.photo && (
                      <button className="btn btn-outline btn-small" onClick={() => updatePlayer(editingPlayer.id, { photo: undefined })}>Supprimer photo</button>
                    )}
                  </div>
                </div>

                {/* Association à un joueur réel des équipes */}
                <div>
                  <button className="btn btn-outline btn-small btn-block" style={{ fontWeight: 600 }} onClick={() => (linkOpen ? setLinkOpen(false) : openLinkPanel())}>
                    🔗 Associer à un joueur de mes équipes
                  </button>
                  {editingPlayer.linkedPlayerId && (
                    <div style={{ marginTop: 6, fontSize: '.75rem', display: 'flex', flexDirection: 'column', gap: 6, background: 'var(--gris-bg)', padding: '.4rem .55rem', borderRadius: 6 }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <span>Lié à <b>{editingPlayer.linkedPlayerName}</b> · {editingPlayer.linkedTeamName}</span>
                        <span onClick={() => unlinkPlayer(editingPlayer.id)} style={{ cursor: 'pointer', color: 'var(--rouge)', fontWeight: 600 }}>Dissocier</span>
                      </div>
                      <button className="btn btn-outline btn-small btn-block" onClick={() => (playerBallCount(editingPlayer) >= 2 ? removeBall(editingPlayer.id) : giveBall(editingPlayer.id))}>
                        {playerBallCount(editingPlayer) >= 2 ? '🏀 Enlever les ballons' : playerBallCount(editingPlayer) === 1 ? '🏀 Ajouter un 2e ballon' : '🏀 Donner le ballon à ce joueur'}
                      </button>
                    </div>
                  )}
                  {linkOpen && (
                    <div style={{ marginTop: 6, border: '1px solid var(--gris-med)', borderRadius: 8, overflow: 'hidden' }}>
                      <input type="text" value={linkQuery} onChange={(e) => setLinkQuery(e.target.value)} placeholder="Rechercher (nom, équipe, n°)…"
                        style={{ width: '100%', padding: '.45rem .6rem', border: 'none', borderBottom: '1px solid var(--gris-med)', fontSize: '.82rem', fontFamily: 'inherit', outline: 'none' }} />
                      <div style={{ maxHeight: 200, overflowY: 'auto' }}>
                        {teamPlayers
                          .filter((tp) => { const q = linkQuery.trim().toLowerCase(); if (!q) return true; return (tp.name + ' ' + tp.teamName + ' ' + (tp.number || '') + ' ' + (tp.position || '')).toLowerCase().includes(q); })
                          .map((tp) => (
                            <div key={tp.id} onClick={() => applyLink(tp)}
                              style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '.45rem .6rem', cursor: 'pointer', borderBottom: '1px solid #eee' }}>
                              <span style={{ width: 30, height: 30, borderRadius: '50%', flex: '0 0 auto', background: tp.color || 'var(--bordeaux)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '.7rem', fontWeight: 700, overflow: 'hidden' }}>
                                {tp.photo ? <img src={tp.photo} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : (tp.number || tp.name.slice(0, 1))}
                              </span>
                              <span style={{ flex: 1, minWidth: 0 }}>
                                <span style={{ display: 'block', fontSize: '.82rem', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{tp.name}</span>
                                <span style={{ display: 'block', fontSize: '.7rem', color: 'var(--gris-text)' }}>{tp.teamName}{tp.position ? ' · ' + tp.position : ''}{tp.number ? ' · #' + tp.number : ''}</span>
                              </span>
                            </div>
                          ))}
                        {teamPlayers.length === 0 && <div style={{ padding: '.6rem', fontSize: '.8rem', color: 'var(--gris-text)' }}>Aucun joueur trouvé.</div>}
                      </div>
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', gap: '.4rem' }}>
                  {playerBallCount(editingPlayer) >= 2
                    ? <button className="btn btn-outline btn-small btn-block" onClick={() => removeBall(editingPlayer.id)}>🏀 Enlever les ballons</button>
                    : <button className="btn btn-outline btn-small btn-block" onClick={() => giveBall(editingPlayer.id)}>
                        {playerBallCount(editingPlayer) === 1 ? '🏀 Ajouter un 2e ballon' : '🏀 Donner le ballon'}
                      </button>}
                </div>

                <div style={{ display: 'flex', gap: '.4rem' }}>
                  <button className="btn btn-outline btn-small" style={{ flex: 1 }} onClick={() => duplicatePlayerById(editingPlayer.id)}>⎘ Dupliquer</button>
                  <button className="btn btn-red btn-small" style={{ flex: 1 }} onClick={() => deletePlayerById(editingPlayer.id)}>🗑 Supprimer</button>
                </div>

<>

  <button
    className="btn btn-outline btn-small btn-block"
    style={{ fontWeight: 600 }}
    onClick={() => setEditingId(null)}
  >
    Fermer
  </button>
</>              </div>
            </div>
          </div>
        )}



        {editedAction && editedPhase && (
          <ActionKindDialog
            current={editedAction.action}
            choices={[
              { value: 'cut', label: 'Déplacement' }, { value: 'dribble', label: 'Dribble' },
              { value: 'pass', label: 'Passe' }, { value: 'screen', label: 'Écran' },
              { value: 'shoot', label: 'Tir' },
            ]}
            receiver={editedReceiver}
            receivers={[
              ...editedPhase.players.filter(player => player.id !== editedAction.sourcePlayerId)
                .map(player => ({ value: player.id, label: player.label || 'Sans numéro' })),
              ...(editedAction.targetMachineId ? [{value: `machine:${editedAction.targetMachineId}`, label: 'Machine à tirs'}] : []),
            ]}
            onClose={() => setEditingLine(null)}
            onChange={applyActionEdit}
          />
        )}

        {courtBrandingOpen && (
          <div onClick={() => setCourtBrandingOpen(false)} style={{ position:'fixed', inset:0, background:'rgba(15,15,18,.56)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:4200, padding:'1rem' }}>
            <div onClick={(e) => e.stopPropagation()} style={{ width:520, maxWidth:'96vw', maxHeight:'90dvh', overflowY:'auto', background:'#fff', borderRadius:14, boxShadow:'0 18px 60px rgba(0,0,0,.36)', padding:'1rem 1.1rem 1.1rem' }}>
              <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', gap:'.8rem', marginBottom:'.8rem' }}>
                <div style={{ fontWeight:900, fontSize:'1.05rem', color:'#1f1f1f' }}>✨ Personnaliser le terrain</div>
                <button type="button" onClick={() => setCourtBrandingOpen(false)} style={{ border:0, background:'transparent', fontSize:'1.35rem', cursor:'pointer' }}>×</button>
              </div>
              <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:'.6rem', marginBottom:'.7rem' }}>
                <label style={{ display:'flex', alignItems:'center', gap:'.45rem', fontSize:'.78rem', fontWeight:800 }}><input type="checkbox" checked={courtBranding.showText} onChange={(e) => applyCourtBranding({ ...courtBrandingRef.current, showText:e.target.checked, useCustomBranding:true })} /> Afficher le texte</label>
              </div>
              <label style={{ display:'block', fontSize:'.78rem', fontWeight:800, marginBottom:'.35rem' }}>Texte affiché sur le terrain</label>
              <input value={courtBranding.text} maxLength={40} onChange={(e) => applyCourtBranding({ ...courtBrandingRef.current, text:e.target.value, useCustomBranding:true })} placeholder="MYBASKET.FR" style={{ width:'100%', boxSizing:'border-box', height:38, border:'1px solid #D9D9D9', borderRadius:8, padding:'0 .7rem', marginBottom:'.7rem' }} />
              <label style={{ display:'block', fontSize:'.78rem', fontWeight:800, marginBottom:'.35rem' }}>Police du texte</label>
              <select value={courtBranding.fontFamily} onChange={(e) => applyCourtBranding({ ...courtBrandingRef.current, fontFamily:e.target.value, useCustomBranding:true })} style={{ width:'100%', boxSizing:'border-box', height:38, border:'1px solid #D9D9D9', borderRadius:8, padding:'0 .65rem', background:'#fff', marginBottom:'.5rem' }}>
                <option value="Arial">Arial</option>
                <option value="Times New Roman">Times New Roman</option>
                <option value="Calibri">Calibri</option>
                <option value="Georgia">Georgia</option>
                <option value="Verdana">Verdana</option>
                <option value="Trebuchet MS">Trebuchet MS</option>
                {BUILTIN_COURT_FONTS.map((font) => <option key={font.id} value={font.id}>{font.label}</option>)}
                {courtBranding.customFontDataUrl && <option value="custom">{courtBranding.customFontName || 'Police locale importée'}</option>}
              </select>
              <div style={{ fontSize:'.7rem', color:'#777', marginBottom:'.35rem' }}>Tu peux aussi importer directement une police locale TTF, OTF, WOFF ou WOFF2. Elle sera utilisée dans le terrain et conservée avec la personnalisation.</div>
              <input type="file" accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2" onChange={(e) => {
                const file=e.target.files?.[0]; if(!file) return;
                if(file.size > 1024 * 1024){ alert('Police trop lourde : maximum 1 Mo.'); e.currentTarget.value=''; return; }
                const reader=new FileReader();
                reader.onload=()=>{
                  const dataUrl=String(reader.result||'');
                  applyCourtBranding({ ...courtBrandingRef.current, fontFamily:'custom', customFontName:file.name.replace(/\.(ttf|otf|woff2?)$/i,''), customFontDataUrl:dataUrl, useCustomBranding:true });
                };
                reader.readAsDataURL(file);
                e.currentTarget.value='';
              }} style={{ width:'100%', marginBottom:'.75rem' }} />
              <label style={{ display:'block', fontSize:'.78rem', fontWeight:800, marginBottom:'.35rem' }}>Logo du club</label>
              <label style={{ display:'flex', alignItems:'center', gap:'.45rem', fontSize:'.78rem', fontWeight:800 }}><input type="checkbox" checked={courtBranding.showLogo} onChange={(e) => applyCourtBranding({ ...courtBrandingRef.current, showLogo:e.target.checked, useCustomBranding:true })} /> À la place du logo MyBasket</label>
              <label style={{ display:'flex', alignItems:'center', gap:'.45rem', fontSize:'.78rem', marginBottom:'.5rem' }}>
                <input type="checkbox" checked={courtBranding.logoAtCenter} onChange={event => applyCourtBranding({
                  ...courtBrandingRef.current, logoAtCenter: event.target.checked, useCustomBranding: true,
                })} />
                À la place du rond central
              </label>
              <div style={{ fontSize:'.7rem', color:'#777', marginBottom:'.45rem' }}>PNG/JPG/WebP : fond blanc relié aux bords supprimé et recadrage automatique. SVG conseillé pour une qualité parfaite.</div>
              <input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml,.svg" onChange={(e) => {
                const file=e.target.files?.[0]; if(!file) return;
                const reader=new FileReader();
                reader.onload=()=>{
                  const src=String(reader.result||'');
                  // Un SVG reste vectoriel : on le conserve tel quel pour un rendu net
                  // quelle que soit la taille d'affichage sur le terrain.
                  if (file.type === 'image/svg+xml' || /\.svg$/i.test(file.name)) {
                    applyCourtBranding({ ...courtBrandingRef.current, logoDataUrl:src, useCustomBranding:true });
                    return;
                  }
                  const img=new Image();
                  img.onload=()=>{
                    const max=1800;
                    const scale=Math.min(1,max/Math.max(img.naturalWidth,img.naturalHeight));
                    const work=document.createElement('canvas');
                    work.width=Math.max(1,Math.round(img.naturalWidth*scale));
                    work.height=Math.max(1,Math.round(img.naturalHeight*scale));
                    const wctx=work.getContext('2d',{ willReadFrequently:true });
                    if(!wctx) return;
                    wctx.imageSmoothingEnabled = true;
                    wctx.imageSmoothingQuality = 'high';
                    wctx.drawImage(img,0,0,work.width,work.height);
                    const imageData=wctx.getImageData(0,0,work.width,work.height);
                    const data=imageData.data;
                    const W=work.width,H=work.height;
                    const seen=new Uint8Array(W*H);
                    const queue=new Int32Array(W*H);
                    let head=0,tail=0;
                    const isNearWhite=(pos:number)=>{
                      const i=pos*4;
                      const r=data[i],g=data[i+1],b=data[i+2],a=data[i+3];
                      return a>0 && r>=238 && g>=238 && b>=238 && Math.max(r,g,b)-Math.min(r,g,b)<=18;
                    };
                    const push=(pos:number)=>{ if(pos<0||pos>=W*H||seen[pos]||!isNearWhite(pos)) return; seen[pos]=1; queue[tail++]=pos; };
                    for(let x=0;x<W;x++){ push(x); push((H-1)*W+x); }
                    for(let y=0;y<H;y++){ push(y*W); push(y*W+W-1); }
                    while(head<tail){
                      const pos=queue[head++];
                      const x=pos%W,y=Math.floor(pos/W);
                      if(x>0) push(pos-1); if(x<W-1) push(pos+1);
                      if(y>0) push(pos-W); if(y<H-1) push(pos+W);
                    }
                    for(let pos=0;pos<W*H;pos++){ if(seen[pos]) data[pos*4+3]=0; }
                    wctx.putImageData(imageData,0,0);
                    let minX=W,minY=H,maxX=-1,maxY=-1;
                    const cleaned=wctx.getImageData(0,0,W,H).data;
                    for(let y=0;y<H;y++){
                      for(let x=0;x<W;x++){
                        const a=cleaned[(y*W+x)*4+3];
                        if(a>8){ if(x<minX)minX=x; if(x>maxX)maxX=x; if(y<minY)minY=y; if(y>maxY)maxY=y; }
                      }
                    }
                    if(maxX<minX||maxY<minY) return;
                    const pad=Math.max(2,Math.round(Math.max(W,H)*0.015));
                    minX=Math.max(0,minX-pad); minY=Math.max(0,minY-pad);
                    maxX=Math.min(W-1,maxX+pad); maxY=Math.min(H-1,maxY+pad);
                    const out=document.createElement('canvas');
                    out.width=maxX-minX+1; out.height=maxY-minY+1;
                    const octx=out.getContext('2d');
                    if(!octx) return;
                    octx.drawImage(work,minX,minY,out.width,out.height,0,0,out.width,out.height);
                    applyCourtBranding({ ...courtBrandingRef.current, logoDataUrl:out.toDataURL('image/png'), useCustomBranding:true });
                  };
                  img.src=src;
                };
                reader.readAsDataURL(file);
              }} style={{ width:'100%', marginBottom:'.65rem' }} />
              {courtBranding.logoDataUrl && <div style={{ display:'flex', alignItems:'center', gap:'.7rem', marginBottom:'.75rem' }}><img src={courtBranding.logoDataUrl} alt="Logo personnalisé" style={{ width:64, height:64, objectFit:'contain', border:'1px solid #eee', borderRadius:8 }} /><button type="button" className="btn btn-outline btn-small" onClick={() => applyCourtBranding({ ...courtBrandingRef.current, logoDataUrl:null, showLogo:false, useCustomBranding:true })}>Retirer le logo</button></div>}
              <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:'.7rem', marginTop:'.4rem' }}>
                <label style={{ fontSize:'.74rem', fontWeight:800 }}>Taille logo <input type="range" min="0.45" max="2.2" step="0.05" value={courtBranding.logoScale} onChange={(e) => applyCourtBranding({ ...courtBrandingRef.current, logoScale:Number(e.target.value), useCustomBranding:true })} style={{ width:'100%' }} /></label>
                <label style={{ fontSize:'.74rem', fontWeight:800 }}>Taille texte <input type="range" min="0.55" max="1.8" step="0.05" value={courtBranding.textScale} onChange={(e) => applyCourtBranding({ ...courtBrandingRef.current, textScale:Number(e.target.value), useCustomBranding:true })} style={{ width:'100%' }} /></label>
                <label style={{ fontSize:'.74rem', fontWeight:800 }}>Position horizontale <input type="range" min="-0.3" max="0.3" step="0.01" value={courtBranding.offsetX} onChange={(e) => applyCourtBranding({ ...courtBrandingRef.current, offsetX:Number(e.target.value), useCustomBranding:true })} style={{ width:'100%' }} /></label>
                <label style={{ fontSize:'.74rem', fontWeight:800 }}>Position verticale <input type="range" min="-0.3" max="0.3" step="0.01" value={courtBranding.offsetY} onChange={(e) => applyCourtBranding({ ...courtBrandingRef.current, offsetY:Number(e.target.value), useCustomBranding:true })} style={{ width:'100%' }} /></label>
              </div>
              {courtPresetControls}
              <div style={{ display:'flex', gap:'.55rem', marginTop:'.7rem' }}>
                <button type="button" className="btn btn-outline" style={{ flex:1 }} onClick={() => applyCourtBranding(DEFAULT_COURT_BRANDING)}>↺ Logo / texte original</button>
                <button type="button" className="btn" style={{ flex:1, background:'var(--or, #D4A24C)', color:'#20160A', fontWeight:800 }} onClick={() => setCourtBrandingOpen(false)}>Fermer</button>
              </div>
            </div>
          </div>
        )}

        {/* ----- Personnalisation des couleurs du terrain ----- */}
        {courtStyleOpen && (
          <div
            onClick={() => setCourtStyleOpen(false)}
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(15,15,18,.56)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 4100,
              padding: '1rem',
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                width: 520,
                maxWidth: '96vw',
                maxHeight: '92vh',
                overflowY: 'auto',
                background: '#FFFFFF',
                borderRadius: 14,
                boxShadow: '0 18px 60px rgba(0,0,0,.36)',
                padding: '1rem 1.1rem 1.1rem',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '.8rem', marginBottom: '.25rem' }}>
                <div style={{ fontWeight: 900, fontSize: '1.05rem', color: '#1f1f1f' }}>🎨 Couleurs du terrain</div>
                <button
                  type="button"
                  aria-label="Fermer"
                  onClick={() => setCourtStyleOpen(false)}
                  style={{ border: 0, background: 'transparent', fontSize: '1.35rem', cursor: 'pointer', lineHeight: 1 }}
                >
                  ×
                </button>
              </div>

              <div style={{ fontSize: '.76rem', color: '#6b6b6b', marginBottom: '.9rem', lineHeight: 1.35 }}>
                La taille, le cadrage et les repères du terrain restent strictement identiques. Le rond central reprend la couleur des lignes, sauf si tu le remplaces par le logo du club.
              </div>

              {([
                ['floorColor', 'Parquet'],
                ['paintColor', 'Raquette'],
                ['lineColor', 'Lignes'],
                ['borderColor', 'Contour du terrain'],
                ['brandingColor', 'Texte MYBASKET'],
              ] as [CourtColorField, string][]).map(([key, label]) => (
                <div
                  key={key}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr 42px 112px 42px',
                    gap: '.5rem',
                    alignItems: 'center',
                    padding: '.42rem 0',
                    borderBottom: '1px solid #F0F0F0',
                  }}
                >
                  <label htmlFor={`court-color-${key}`} style={{ fontSize: '.82rem', fontWeight: 700, color: '#333' }}>
                    {label}
                  </label>

                  <input
                    id={`court-color-${key}`}
                    type="color"
                    value={courtStyle[key]}
                    onChange={(e) => setCourtStyleField(key, e.target.value)}
                    title={`Choisir la couleur : ${label}`}
                    style={{
                      width: 42,
                      height: 34,
                      padding: 2,
                      border: '1px solid #D9D9D9',
                      borderRadius: 7,
                      background: '#fff',
                      cursor: 'pointer',
                    }}
                  />

                  <input
                    value={courtStyle[key]}
                    onChange={(e) => {
                      const next = e.target.value.trim();
                      if (/^#[0-9a-f]{6}$/i.test(next)) setCourtStyleField(key, next);
                    }}
                    onBlur={(e) => {
                      if (!/^#[0-9a-f]{6}$/i.test(e.target.value.trim())) {
                        e.currentTarget.value = courtStyleRef.current[key];
                      }
                    }}
                    aria-label={`Code couleur ${label}`}
                    style={{
                      width: '100%',
                      boxSizing: 'border-box',
                      height: 34,
                      border: '1px solid #D9D9D9',
                      borderRadius: 7,
                      padding: '0 .55rem',
                      fontSize: '.78rem',
                      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                      textTransform: 'uppercase',
                    }}
                  />

                  <button
                    type="button"
                    onClick={() => void pickCourtColor(key)}
                    title={`Pipette : prélever la couleur pour ${label}`}
                    aria-label={`Pipette ${label}`}
                    style={{
                      height: 34,
                      border: '1px solid #D9D9D9',
                      borderRadius: 7,
                      background: '#fff',
                      cursor: 'pointer',
                      fontSize: '1rem',
                    }}
                  >
                    💧
                  </button>
                </div>
              ))}

              <div style={{ marginTop: '1rem', paddingTop: '.85rem', borderTop: '1px solid #ECECEC' }}>
                <div style={{ fontSize: '.72rem', fontWeight: 800, color: '#555', textTransform: 'uppercase', letterSpacing: '.04em', marginBottom: '.35rem' }}>
                  Couleurs des joueurs
                </div>
                {([
                  ['attacker', 'Attaquants'],
                  ['defender', 'Défenseurs'],
                ] as [keyof PlayerBaseColors, string][]).map(([key, label]) => (
                  <div key={key} style={{ display: 'grid', gridTemplateColumns: '1fr 42px 112px', gap: '.5rem', alignItems: 'center', padding: '.42rem 0', borderBottom: '1px solid #F0F0F0' }}>
                    <label htmlFor={`player-base-color-${key}`} style={{ fontSize: '.82rem', fontWeight: 700, color: '#333' }}>{label}</label>
                    <input
                      id={`player-base-color-${key}`}
                      type="color"
                      value={playerBaseColors[key]}
                      onChange={(e) => updatePlayerBaseColors({ ...playerBaseColors, [key]: e.target.value })}
                      title={`Choisir la couleur : ${label}`}
                      style={{ width: 42, height: 34, padding: 2, border: '1px solid #D9D9D9', borderRadius: 7, background: '#fff', cursor: 'pointer' }}
                    />
                    <input
                      value={playerBaseColors[key]}
                      onChange={(e) => {
                        const next = e.target.value.trim();
                        if (/^#[0-9a-f]{6}$/i.test(next)) updatePlayerBaseColors({ ...playerBaseColors, [key]: next });
                      }}
                      onBlur={(e) => {
                        if (!/^#[0-9a-f]{6}$/i.test(e.target.value.trim())) e.currentTarget.value = playerBaseColorsRef.current[key];
                      }}
                      aria-label={`Code couleur ${label}`}
                      style={{ width: '100%', boxSizing: 'border-box', height: 34, border: '1px solid #D9D9D9', borderRadius: 7, padding: '0 .55rem', fontSize: '.78rem', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', textTransform: 'uppercase' }}
                    />
                  </div>
                ))}
                <button type="button" onClick={() => updatePlayerBaseColors(playerBaseColors, true)} style={{ width: '100%', marginTop: '.55rem', border: '1px solid #D9D9D9', background: '#fff', borderRadius: 7, padding: '.5rem', fontSize: '.76rem', fontWeight: 800, cursor: 'pointer' }}>
                  Appliquer aux joueurs déjà placés
                </button>
              </div>

              <div style={{ marginTop: '1rem' }}>
                <div style={{ fontSize: '.72rem', fontWeight: 900, color: '#555', textTransform: 'uppercase', letterSpacing: '.04em', marginBottom: '.45rem' }}>
                  Terrains par défaut
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0,1fr))', gap: '.5rem' }}>
                  {COURT_STYLE_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        applyCourtStyle(preset.style);
                        if (preset.style.artwork) applyCourtBranding(DEFAULT_COURT_BRANDING);
                      }}
                      style={{ border: '1px solid #DDD', borderRadius: 10, background: '#fff', padding: '.38rem', cursor: 'pointer', fontSize: '.7rem', fontWeight: 800, boxShadow: '0 1px 4px rgba(0,0,0,.05)' }}
                    >
                      <span aria-hidden="true" style={{ display: 'block', padding: '4px', borderRadius: 7, marginBottom: '.3rem', background: '#F7F5F2' }}>
                        <img
                          src={preset.style.artwork
                            ? COURT_ARTWORKS[preset.style.artwork][courtType]
                            : `/plaquette/${courtType === 'half' ? 'half' : 'full'}-court.jpg`}
                          alt=""
                          style={{ display: 'block', width: '100%', height: 54, objectFit: 'contain', background: '#fff', borderRadius: 5 }}
                        />
                      </span>
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div role="group" aria-label="Motif du parquet" style={{ marginTop: '1rem' }}>
                <div style={{ marginBottom: '.4rem', fontSize: '.78rem', fontWeight: 800 }}>Motif du parquet</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(100px, 1fr))', gap: '.45rem' }}>
                  {COURT_FLOOR_PATTERNS.map(pattern => {
                    const selected = (courtStyle.floorPattern ?? 'original') === pattern.id;
                    return (
                      <button
                        key={pattern.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => applyCourtStyle({ ...courtStyleRef.current, floorPattern: pattern.id })}
                        style={{
                          display: 'grid', alignContent: 'start', gap: '.3rem', borderRadius: 10,
                          border: selected ? '2px solid #6B1A2C' : '2px solid #E1DAD3',
                          background: selected ? '#F8F0F2' : '#fff', padding: '.3rem',
                          color: '#33262A', cursor: 'pointer', fontSize: '.72rem', fontWeight: 800,
                        }}
                      >
                        <img
                          src={'preview' in pattern ? pattern.preview : pattern.url}
                          alt=""
                          style={{ display: 'block', width: '100%', height: 48, objectFit: 'cover', borderRadius: 5 }}
                        />
                        {pattern.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {courtPresetControls}

              <div style={{ display: 'flex', gap: '.55rem', marginTop: '1rem' }}>
                <button
                  type="button"
                  className="btn btn-outline"
                  style={{ flex: 1 }}
                  onClick={() => applyCourtStyle(DEFAULT_COURT_STYLE)}
                >
                  ↺ Terrain original
                </button>
                <button
                  type="button"
                  className="btn"
                  style={{ flex: 1, background: 'var(--or, #D4A24C)', color: '#20160A', fontWeight: 800 }}
                  onClick={() => setCourtStyleOpen(false)}
                >
                  Fermer
                </button>
              </div>
            </div>
          </div>
        )}

        {photoImportOpen && (
          <div style={{ position: 'fixed', inset: 0, zIndex: 4000, background: '#0009', display: 'grid', placeItems: 'center', padding: '1rem' }}>
            <section role="dialog" aria-modal="true" aria-label="Importer une photo sur la Plaquette" className="plaquette-photo-import"
              style={{ background: '#fff', color: '#17151c', borderRadius: 16, maxHeight: '84dvh', overflow: 'auto', padding: '1rem', boxSizing: 'border-box' }}>
              <style>{`
                .plaquette-photo-import { width: min(600px, 100%); }
                .plaquette-photo-import:has(.ce-ai-import-review) { width: min(1020px, 100%); }
              `}</style>
              <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 12 }}>
                <div>
                  <strong style={{ color: '#6b1a2c', fontSize: 18 }}>Importer des schémas</strong>
                  <p style={{margin: '4px 0 0', fontSize: 13}}>Choisis tes images. Tu pourras réordonner les phases avant l’import.</p>
                </div>
                <button type="button" className="btn btn-outline btn-small" onClick={() => setPhotoImportOpen(false)}>Fermer</button>
              </header>
              <ExercisePhotoImport drawingOnly onImported={insertPhotoDrawing} />
            </section>
          </div>
        )}

        {videoImportOpen && (
          <div style={{ position: 'fixed', inset: 0, zIndex: 4000, background: '#0009', display: 'grid', placeItems: 'center', padding: '1rem' }}>
            <section role="dialog" aria-modal="true" aria-label="Importer un système depuis une vidéo"
              style={{ background: '#fff', color: '#17151c', borderRadius: 16, width: 'min(640px, 100%)', maxHeight: '94dvh', overflow: 'auto', padding: '1rem' }}>
              <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                <h2>Importer un système vidéo</h2>
                <button type="button" className="btn btn-outline btn-small" onClick={() => setVideoImportOpen(false)}>Fermer</button>
              </header>
              <VideoDrawingImport onImported={async result => {
                const empty = !phasesRef.current.some(phase => phase.players.length || phase.objects.length || phase.lines.length || phase.notes.trim());
                await insertPhotoDrawing(result);
                if (empty && result.title) setTitle(result.title);
                setVideoImportOpen(false);
              }} />
            </section>
          </div>
        )}

        {/* ----- Modale Export PDF / fiche coach ----- */}
        {pdfOpen && (
          <div onClick={() => !generatingPdf && setPdfOpen(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 4000, padding: '1rem' }}>
            <div onClick={(e) => e.stopPropagation()} style={{ background: '#fff', borderRadius: 12, padding: '1.1rem 1.2rem', width: 460, maxWidth: '95vw', maxHeight: '90vh', overflowY: 'auto', boxShadow: '0 14px 50px rgba(0,0,0,.35)' }}>
              <div style={{ fontWeight: 800, fontSize: '1.05rem', color: 'var(--bordeaux, #6B1A2C)', marginBottom: '.2rem' }}>📄 Fiche exercice (PDF)</div>
              <div style={{ fontSize: '.78rem', color: '#6b6b6b', marginBottom: '.9rem' }}>Génère une fiche A4 (logo, infos, schémas de chaque phase, actions, notes).</div>
              {([
                ['title', 'Titre', false], ['category', 'Catégorie', false], ['level', 'Niveau', false], ['theme', 'Thème', false],
                ['duration', 'Durée', false], ['material', 'Matériel', true], ['objectives', 'Objectifs', true],
                ['instructions', 'Consignes', true], ['variants', 'Variantes', true], ['coaching', 'Coaching points', true],
              ] as [string, string, boolean][]).map(([k, lab, area]) => (
                <div key={k} style={{ marginBottom: '.55rem' }}>
                  <label style={{ display: 'block', fontSize: '.74rem', fontWeight: 700, color: '#444', marginBottom: 2 }}>{lab}</label>
                  {area
                    ? <textarea value={k === 'title' ? title : (sheet as any)[k]} onChange={(e) => k === 'title' ? setTitle(e.target.value) : setSheetField(k as keyof typeof sheet, e.target.value)} rows={2} style={{ width: '100%', resize: 'vertical', padding: '.4rem .5rem', border: '1px solid var(--gris-med, #ddd)', borderRadius: 6, fontSize: '.82rem', fontFamily: 'inherit', boxSizing: 'border-box' }} />
                    : <input value={k === 'title' ? title : (sheet as any)[k]} onChange={(e) => k === 'title' ? setTitle(e.target.value) : setSheetField(k as keyof typeof sheet, e.target.value)} style={{ width: '100%', padding: '.4rem .5rem', border: '1px solid var(--gris-med, #ddd)', borderRadius: 6, fontSize: '.82rem', boxSizing: 'border-box' }} />}
                </div>
              ))}
              <div style={{ display: 'flex', gap: '.5rem', marginTop: '.6rem' }}>
                <button disabled={generatingPdf} onClick={() => setPdfOpen(false)} style={{ flex: 1, padding: '.55rem', borderRadius: 8, border: '1px solid var(--gris-med, #ddd)', background: '#fff', fontWeight: 600, cursor: generatingPdf ? 'not-allowed' : 'pointer' }}>Annuler</button>
                <button disabled={generatingPdf} onClick={genPdf} style={{ flex: 1, padding: '.55rem', borderRadius: 8, border: 'none', background: 'var(--or, #D4A24C)', color: '#0F0F12', fontWeight: 800, cursor: generatingPdf ? 'wait' : 'pointer' }}>{generatingPdf ? 'Génération…' : 'Générer PDF'}</button>
              </div>
            </div>
          </div>
        )}

        {/* ----- Modale Export vidéo ----- */}
        {videoOpen && (
          <div onClick={() => setVideoOpen(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 4000 }}>
            <div onClick={(e) => e.stopPropagation()} style={{ background: '#fff', borderRadius: 12, padding: '1.1rem 1.2rem', width: 320, maxWidth: '92vw', boxShadow: '0 14px 50px rgba(0,0,0,.35)' }}>
              <div style={{ fontWeight: 800, fontSize: '1.05rem', color: 'var(--bordeaux, #6B1A2C)', marginBottom: '.2rem' }}>🎬 Export vidéo</div>
              <div style={{ fontSize: '.78rem', color: '#6b6b6b', marginBottom: '.9rem' }}>Toutes les phases sont rejouées et enregistrées (joueurs, ballon, passes, dribbles, cuts, écrans, tirs, objets).</div>

              {options.length > 0 && <label className="drawing-video-route">Parcours à exporter
                <select value={videoOptionsMode} onChange={event => setVideoOptionsMode(event.target.value as 'selected' | 'all')}>
                  <option value="selected">{selectedOption?.name} · avec le début commun</option>
                  <option value="all">Toutes les options à la suite ({options.length})</option>
                </select>
                {videoOptionsMode === 'all' && <small>Un seul MP4 : le début commun est rejoué avant chaque option, avec son nom à l’écran.</small>}
              </label>}
              <div style={{ fontSize: '.78rem', fontWeight: 700, marginBottom: '.3rem' }}>Qualité</div>
              <div style={{ display: 'flex', gap: 6, marginBottom: '.8rem' }}>
                {([['std', 'Compact'], ['hd', 'HD · partage'], ['fhd', 'Full HD']] as const).map(([v, lab]) => (
                  <button key={v} onClick={() => setVidQuality(v)} style={{ flex: 1, padding: '.4rem .2rem', fontSize: '.78rem', fontWeight: 600, borderRadius: 7, cursor: 'pointer', border: '1px solid ' + (vidQuality === v ? 'var(--bordeaux, #6B1A2C)' : 'var(--gris-med, #ddd)'), background: vidQuality === v ? 'var(--bordeaux, #6B1A2C)' : '#fff', color: vidQuality === v ? '#fff' : '#333' }}>{lab}</button>
                ))}
              </div>

              <div style={{ fontSize: '.78rem', fontWeight: 700, marginBottom: '.3rem' }}>Images/seconde</div>
              <div style={{ display: 'flex', gap: 6, marginBottom: '.8rem' }}>
                {([24, 30, 60] as const).map((v) => (
                  <button key={v} onClick={() => setVidFps(v)} style={{ flex: 1, padding: '.4rem .2rem', fontSize: '.78rem', fontWeight: 600, borderRadius: 7, cursor: 'pointer', border: '1px solid ' + (vidFps === v ? 'var(--bordeaux, #6B1A2C)' : 'var(--gris-med, #ddd)'), background: vidFps === v ? 'var(--bordeaux, #6B1A2C)' : '#fff', color: vidFps === v ? '#fff' : '#333' }}>{v} fps</button>
                ))}
              </div>

              <div style={{ fontSize: '.78rem', fontWeight: 700, marginBottom: '.3rem' }}>Format</div>
              <div style={{ display: 'flex', gap: 6, marginBottom: '1rem' }}>
                <button onClick={() => setVidFormat('mp4')} style={{ flex: 1, padding: '.4rem .2rem', fontSize: '.78rem', fontWeight: 600, borderRadius: 7, cursor: 'pointer', border: '1px solid ' + (vidFormat === 'mp4' ? 'var(--bordeaux, #6B1A2C)' : 'var(--gris-med, #ddd)'), background: vidFormat === 'mp4' ? 'var(--bordeaux, #6B1A2C)' : '#fff', color: vidFormat === 'mp4' ? '#fff' : '#333' }}>MP4 · H.264</button>
                <button disabled title="Bientôt disponible" style={{ flex: 1, padding: '.4rem .2rem', fontSize: '.78rem', fontWeight: 600, borderRadius: 7, border: '1px solid var(--gris-med, #ddd)', background: '#f3f3f3', color: '#bbb', cursor: 'not-allowed' }}>GIF (bientôt)</button>
              </div>

              <div style={{ display: 'flex', gap: '.5rem' }}>
                <button onClick={() => setVideoOpen(false)} style={{ flex: 1, padding: '.55rem', borderRadius: 8, border: '1px solid var(--gris-med, #ddd)', background: '#fff', fontWeight: 600, cursor: 'pointer' }}>Annuler</button>
                <button onClick={recordVideo} style={{ flex: 1, padding: '.55rem', borderRadius: 8, border: 'none', background: 'var(--or, #D4A24C)', color: '#0F0F12', fontWeight: 800, cursor: 'pointer' }}>Exporter</button>
              </div>
            </div>
          </div>
        )}

        {/* ----- Overlay pendant l'enregistrement ----- */}
        {recording && (
          <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 4100 }}>
            <div style={{ background: '#fff', borderRadius: 12, padding: '1.1rem 1.4rem', textAlign: 'center', boxShadow: '0 14px 50px rgba(0,0,0,.35)' }}>
              <div style={{ fontSize: '1.6rem', marginBottom: '.3rem' }}>🎥</div>
              <div style={{ fontWeight: 800, color: 'var(--bordeaux, #6B1A2C)' }}>Enregistrement en cours…</div>
              <div style={{ fontSize: '.78rem', color: '#6b6b6b', marginTop: '.3rem' }}>L'animation est rejouée et capturée. Le téléchargement démarre à la fin.</div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}



const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Roboto:wght@400;500;700;900&display=swap');

:root{
  --bordeaux:#6B1A2C; --bordeaux-d:#4A0F1E; --bordeaux-l:#8B2A3C;
  --or:#D4A24C; --or-d:#B8842C; --or-l:#E8C078;
  --parquet:#E8B96B;
  --noir:#0F0F12;
  --blanc:#FFFFFF;
  --gris-bg:#F5F5F5; --gris-med:#C8C8C8; --gris-text:#6B6B6B;
  --rouge:#E63946;
  --bleu:#1B5E9C;
  --varsity:var(--font-roboto, Arial), sans-serif;
  --body:'Roboto',sans-serif;
  --maxw:1200px;
}
html{font-size:15px}
@media (max-width:1100px){ html{font-size:14px} }

.mb-screen *{margin:0;padding:0;box-sizing:border-box}
.mb-screen{font-family:var(--body);color:var(--noir);background:var(--blanc);line-height:1.45;-webkit-font-smoothing:antialiased;display:flex;flex-direction:column;min-height:100vh;font-size:1rem}
.mb-screen a{text-decoration:none;color:inherit}
.mb-screen img{display:block;max-width:100%}
.mb-screen ul,.mb-screen ol{list-style:none}
.mb-screen button{font-family:inherit}
.mb-screen main{flex:1;width:100%}

/* ---------- PAGES ---------- */
.page{display:none !important;visibility:hidden !important}
.page.active{display:block !important;visibility:visible !important}

/* ---------- BOUTONS GÉNÉRIQUES ---------- */
.btn{display:inline-flex;align-items:center;justify-content:center;gap:.45rem;padding:.6rem 1.25rem;border-radius:999px;font-family:var(--body);font-weight:500;font-size:.92rem;transition:.15s;cursor:pointer;border:none;background:none;color:inherit}
.btn-outline{background:transparent;border:1.5px solid var(--noir);color:var(--noir)}
.btn-outline:hover{background:var(--noir);color:var(--blanc)}
.btn-red{background:var(--rouge);color:var(--blanc)}
.btn-red:hover{background:#B91C2C}
.btn-small{padding:.35rem .85rem;font-size:.82rem}
.btn-block{width:100%}

/* ---------- ÉDITEUR / PLAQUETTE ---------- */
.editor-page{background:#F0EBE3}
.ed-toolbar{background:var(--bordeaux);color:var(--blanc);display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:.4rem;padding:.5rem 1rem;border-bottom:2px solid var(--or)}
.toolbar-left{display:flex;align-items:center;gap:.4rem;flex-wrap:wrap;justify-content:flex-start;min-width:0}
.toolbar-center{display:flex;justify-content:center;align-items:center;min-width:0}
.toolbar-right{display:flex;align-items:center;gap:.4rem;flex-wrap:wrap;justify-content:flex-end;min-width:0}
.ed-tool{display:flex;flex-direction:column;align-items:center;gap:.15rem;padding:.35rem .75rem;border-radius:4px;cursor:pointer;transition:.15s;color:var(--blanc);font-size:.72rem;font-weight:500}
.ed-tool:hover{background:rgba(255,255,255,.1)}
.ed-tool.active{background:rgba(212,162,76,.3);color:var(--or)}
.ed-tool .icn{font-size:1.15rem}
.ed-title{width:100%;max-width:300px;min-width:160px;text-align:center;background:var(--bordeaux-d);padding:.45rem 1rem;border-radius:4px;color:var(--blanc);border:none;font-weight:500;font-size:.95rem}
.ed-icn-btn{width:34px;height:34px;display:flex;align-items:center;justify-content:center;border-radius:4px;color:var(--blanc);transition:.15s;font-size:1.05rem;cursor:pointer}
.ed-icn-btn:hover{background:rgba(255,255,255,.1)}
.ed-save{background:var(--or);color:var(--bordeaux-d);padding:.45rem 1.1rem;border-radius:6px;font-weight:700;font-size:.85rem;display:flex;align-items:center;gap:.4rem;cursor:pointer}
.ed-save:hover{background:var(--or-l)}
.ed-layout{display:grid;grid-template-columns:minmax(230px,260px) minmax(220px,260px) minmax(0,1fr) minmax(300px,330px);grid-template-areas:"library phases canvas right";grid-template-rows:minmax(0,1fr);height:calc(100vh - 180px);min-height:620px;gap:0;position:relative;overflow:hidden}
.ed-library{grid-area:library;position:relative;min-width:0;background:#101a22;border-right:1px solid #293b48;overflow:hidden}
.ed-library .content-nav.embedded{position:absolute!important;inset:0!important;top:0!important;bottom:0!important;width:100%!important;height:100%!important;box-shadow:none!important;border-right:0!important;z-index:4}
.ed-library .content-nav.compact{width:68px!important}
.ed-library .cn-open{position:absolute!important;left:10px!important;top:10px!important}
.ed-left,.ed-right{background:#f8f5f0;padding:.8rem;min-width:0}
.ed-left{grid-area:phases!important;display:block!important;visibility:visible!important;opacity:1!important;border-top:0;border-right:1px solid var(--gris-med);max-height:none;height:100%;overflow-y:auto;overflow-x:hidden;background:#f8f5f0;position:relative;z-index:2}
.ed-right{grid-area:right;border-left:1px solid #e4ddd5;display:flex;flex-direction:column;gap:.75rem;overflow-y:auto;max-height:calc(100vh - 180px)}
.ed-canvas-wrap{grid-area:canvas}
.ed-left .ed-tabs{display:flex!important;visibility:visible!important;margin-bottom:.45rem}
.ed-left #tabPhases{display:flex!important;visibility:visible!important;opacity:1!important;flex-direction:column;min-width:0}
.ed-left #phCounter{order:1}
.ed-left .ph-actions{order:2;margin-bottom:.7rem}
.ed-left .phases-list{order:3;display:flex;flex-direction:column;gap:.45rem;max-height:250px;overflow-y:auto;overflow-x:hidden;padding:0 .2rem .35rem 0}
.ed-left .ph-thumb{flex:0 0 auto;width:100%;aspect-ratio:16/9}
.ed-left #tabPhases>div[style*="margin-top: .7rem"]{order:4}
.ed-left #timingPanel{order:5;margin-top:.85rem!important;padding-top:.85rem!important;border-top:1px solid var(--gris-med)!important;max-height:none;overflow:visible;padding-right:0}

.ed-tabs{display:flex;border-bottom:2px solid var(--gris-med);margin-bottom:.7rem}
.ed-tab{padding:.4rem .7rem;font-weight:700;font-size:.82rem;color:var(--gris-text);cursor:pointer;border-bottom:3px solid transparent;margin-bottom:-2px}
.ed-tab.active{color:var(--bordeaux);border-bottom-color:var(--bordeaux)}
.ph-counter{font-weight:700;margin-bottom:.5rem;color:var(--noir);font-size:.85rem}
.ph-actions{display:grid;grid-template-columns:repeat(4,1fr);gap:.15rem;margin-bottom:.7rem}
.ph-act{display:flex;flex-direction:column;align-items:center;gap:.1rem;padding:.35rem .15rem;background:var(--blanc);border:1px solid var(--gris-med);border-radius:4px;font-size:.6rem;cursor:pointer;transition:.15s}
.ph-act:hover{border-color:var(--bordeaux);background:rgba(107,26,44,.05)}
.ph-act .ico{font-size:.8rem}
.phases-list{display:flex;flex-direction:column;gap:.4rem;max-height:calc(100vh - 380px);overflow-y:auto;padding-right:.2rem}
.ph-thumb{aspect-ratio:16/12;background:#6B1A2C;background-size:cover;background-position:center;background-repeat:no-repeat;border:2px solid #C8C8C8;border-radius:5px;cursor:pointer;position:relative;transition:.15s;overflow:hidden}
.ph-thumb:hover{border-color:var(--or);transform:scale(1.02)}
.ph-thumb.active{border-color:var(--or);box-shadow:0 0 0 3px rgba(212,162,76,.35)}
.ph-thumb .pnum{position:absolute;bottom:3px;left:3px;background:rgba(0,0,0,.85);color:var(--or);padding:.1rem .35rem;border-radius:3px;font-size:.65rem;font-weight:700;font-family:var(--varsity);letter-spacing:.05em}
.ed-canvas-wrap{display:flex;flex-direction:column;align-items:center;justify-content:flex-start;padding:1rem;background:#F0EBE3;position:relative;min-width:0;overflow:hidden}
#playCanvas{width:100%;max-width:680px;height:auto;border-radius:6px;box-shadow:0 4px 20px rgba(0,0,0,.15);cursor:crosshair;display:block;touch-action:none;background:transparent;aspect-ratio:900/704}
#playCanvas[data-court="full"]{aspect-ratio:704/1100;max-width:480px}
.sec-lab{font-weight:700;font-size:.78rem;margin-bottom:.45rem;letter-spacing:.04em;display:flex;align-items:center;gap:.35rem}
.sec-lab .help{width:13px;height:13px;border:1.5px solid var(--gris-text);color:var(--gris-text);border-radius:50%;font-size:.6rem;display:inline-flex;align-items:center;justify-content:center;cursor:help}
.actions-grid{display:grid;grid-template-columns:1fr 1fr;gap:.3rem;margin-bottom:.9rem}
.act-btn{display:flex;align-items:center;gap:.3rem;padding:.4rem .55rem;background:var(--noir);color:var(--blanc);border-radius:5px;font-size:.72rem;cursor:pointer;transition:.15s}
.act-btn:hover{background:var(--bordeaux)}
.act-btn.active{background:var(--or);color:var(--noir);box-shadow:0 0 0 2px var(--or-d)}
.act-btn .icn{font-family:monospace;font-size:.75rem;color:var(--or)}
.act-btn.active .icn{color:var(--bordeaux-d)}
.players-row{display:grid;grid-template-columns:repeat(6,1fr);gap:.15rem;margin-bottom:.3rem}
.pl-btn{aspect-ratio:1;display:flex;align-items:center;justify-content:center;cursor:pointer;border-radius:4px;font-weight:700;font-size:.72rem;transition:.15s;border:1.5px solid var(--gris-med);background:var(--blanc);color:var(--noir)}
.pl-btn:hover{border-color:var(--bordeaux);transform:translateY(-1px)}
.pl-btn.active{box-shadow:0 0 0 2px var(--noir)}
.pl-btn.active.s-defense{box-shadow:0 0 0 2px var(--bordeaux)}
.pl-btn.s-circle{border-radius:50%;background:var(--bordeaux);color:var(--or);border-color:var(--or)}
.pl-btn.s-square{background:var(--or);color:var(--noir);border-color:var(--noir)}
.pl-btn.s-defense{background:var(--blanc);color:var(--noir);font-size:.62rem}
.pl-btn.s-ball{background:var(--bordeaux);color:var(--or);border-radius:50%;border-color:var(--or);position:relative}
.pl-btn.s-ball::after{content:'';position:absolute;bottom:-2px;right:-2px;width:7px;height:7px;background:#E8743C;border-radius:50%;border:1px solid var(--noir)}
.misc-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:.25rem}
.misc-btn{aspect-ratio:1;display:flex;align-items:center;justify-content:center;cursor:pointer;border-radius:4px;font-size:.9rem;transition:.15s;border:1.5px solid var(--gris-med);background:var(--blanc)}
.misc-btn:hover{border-color:var(--bordeaux)}
.misc-btn.active{background:var(--or);border-color:var(--or-d)}
.mode-on{background:var(--bordeaux)!important;color:#fff!important;border-color:var(--bordeaux)!important}
.timeline{background:var(--noir);color:var(--blanc);padding:.65rem .85rem;display:flex;align-items:center;gap:.6rem;flex-wrap:wrap}
.tl-controls{display:flex;gap:.2rem;align-items:center}
.tl-btn{width:34px;height:34px;background:rgba(255,255,255,.1);color:var(--blanc);border-radius:4px;display:flex;align-items:center;justify-content:center;cursor:pointer;transition:.15s;font-size:.95rem}
.tl-btn:hover{background:var(--or);color:var(--noir)}
.tl-speed{background:rgba(255,255,255,.1);color:var(--blanc);padding:.35rem .55rem;border-radius:4px;font-size:.78rem;border:none}
.tl-progress{flex:1;height:7px;background:rgba(255,255,255,.15);border-radius:4px;cursor:pointer;position:relative;min-width:120px}
.tl-progress-bar{height:100%;background:var(--or);border-radius:4px;width:0;transition:width .1s linear}
.tl-status{font-size:.78rem;opacity:.85;font-family:monospace;min-width:90px;text-align:right}
.ed-hint{font-size:.7rem;color:var(--gris-text);margin-bottom:.85rem;padding:.4rem .55rem;background:var(--gris-bg);border-radius:4px;line-height:1.4}


/* ---------- Refonte visuelle intérieure Plaquette ---------- */
.right-card{background:#fff;border:1px solid #e7e0d8;border-radius:14px;padding:.75rem;box-shadow:0 4px 14px rgba(15,15,18,.055)}
.right-card-title{display:flex;align-items:center;gap:.45rem;font-weight:900;font-size:.9rem;margin-bottom:.7rem;color:#191919}
.right-card-title>span{font-size:1rem}
.players-row-main{grid-template-columns:repeat(5,1fr);gap:.45rem;margin-bottom:.45rem}
.players-row-main .pl-btn{min-height:43px;font-size:.82rem;border-width:1.5px}
.player-mode-row{display:grid;grid-template-columns:1fr 1fr 1fr;gap:.4rem;margin-top:.65rem}
.player-role-btn{min-height:54px;border:1.5px solid #ddd7d0;background:#fff;border-radius:10px;display:flex;align-items:center;justify-content:center;gap:.35rem;flex-direction:column;font-size:.72rem;font-weight:800;cursor:pointer;transition:.15s;color:#222}
.player-role-btn:hover{border-color:var(--bordeaux);transform:translateY(-1px)}
.player-role-btn.active{border-color:var(--or);box-shadow:0 0 0 2px rgba(212,162,76,.28)}
.player-role-icon{font-size:1.45rem;line-height:1}
.player-role-att{color:var(--bordeaux)}
.player-role-def{color:#148aac;font-size:1.6rem}
.coach-avatar{position:relative;width:28px;height:28px;display:inline-flex;align-items:flex-end;justify-content:center;color:#111}
.coach-head{font-size:1.35rem;line-height:1;position:absolute;bottom:0}
.coach-cap{font-size:1rem;line-height:1;position:absolute;top:-1px;right:1px;transform:rotate(-8deg);z-index:2}
.actions-grid-large{grid-template-columns:repeat(3,1fr);gap:.45rem;margin-bottom:0}
.actions-grid-large .act-btn{min-height:64px;border:1.5px solid #ded8d2;background:#fff!important;color:#161616;border-radius:10px;padding:.45rem;display:flex;flex-direction:column;justify-content:center;gap:.25rem;font-size:.7rem;font-weight:700;text-align:center}
.actions-grid-large .act-btn:hover{border-color:var(--bordeaux);background:rgba(107,26,44,.04)!important}
.actions-grid-large .act-btn.active{background:rgba(212,162,76,.18)!important;border-color:var(--or);color:#161616;box-shadow:0 0 0 2px rgba(212,162,76,.22)}
.actions-grid-large .act-btn .icn{font-size:1.35rem;color:#111;line-height:1.05}
.misc-grid-large{grid-template-columns:repeat(4,1fr);gap:.45rem}
.misc-grid-large .misc-btn{min-height:58px;aspect-ratio:auto;border-radius:10px;font-size:1.25rem;background:#fff;border-color:#ded8d2}
.misc-grid-large .misc-btn:hover{border-color:var(--bordeaux);transform:translateY(-1px)}
.misc-grid-large .misc-btn.active{background:rgba(212,162,76,.18);border-color:var(--or);box-shadow:0 0 0 2px rgba(212,162,76,.18)}
.ball-tool-icon{width:22px;height:22px;display:block;object-fit:cover;border-radius:50%}
.actions-grid-large .act-btn .icn .ball-tool-icon{width:22px;height:22px}
.misc-grid-large .misc-btn .ball-tool-icon{width:22px;height:22px}
.right-settings-stack{display:flex;flex-direction:column;gap:.45rem}
.right-settings-stack .btn{min-height:40px;border-radius:10px;font-weight:700;font-size:.76rem}
.selection-actions-row{display:grid;grid-template-columns:1fr 1fr;gap:.4rem}
.settings-label{font-size:.7rem;color:var(--gris-text);text-transform:uppercase;letter-spacing:.04em;margin-top:.15rem;font-weight:700}
.ed-canvas-wrap{padding:1rem 1.25rem;background:#f2eee8}
#playCanvas[data-court="full"]{max-width:500px}

.court-view-switch{width:100%;display:flex;justify-content:center;margin-bottom:.65rem}
.court-view-switch-btn{border:1.5px solid #d8d1ca;background:#fff;color:#1d1d1d;border-radius:999px;padding:.48rem 1rem;font-size:.78rem;font-weight:800;cursor:pointer;box-shadow:0 2px 8px rgba(15,15,18,.05)}
.court-view-switch-btn:hover{border-color:var(--bordeaux);color:var(--bordeaux)}
.right-card-toggle{width:100%;border:0;background:transparent;padding:0;cursor:pointer;justify-content:space-between;text-align:left;margin-bottom:0}
.right-card-toggle>span:first-child{display:flex;align-items:center;gap:.45rem}
.panel-chevron{font-size:1rem;color:#686868;line-height:1}
.right-card-toggle + .right-settings-stack{margin-top:.7rem}
.selection-empty-hint{font-size:.73rem;line-height:1.4;color:#7a7470;background:#f7f4f0;border:1px dashed #ddd4ca;border-radius:9px;padding:.65rem}
.right-card.has-selection{border-color:rgba(107,26,44,.3)}
.players-row-main{justify-content:start}
.players-row-main .pl-btn{min-height:32px;max-width:34px;font-size:.7rem;border-width:1.5px}
.player-mode-row{gap:.35rem;margin-top:.5rem}
.player-role-btn{min-height:44px;font-size:.66rem;border-radius:9px;flex-direction:row;gap:.3rem;padding:.25rem .35rem}
.player-role-icon{font-size:1.05rem}
.player-role-def{font-size:1.15rem}
.coach-avatar{width:22px;height:22px}
.coach-head{font-size:1rem}
.coach-cap{font-size:.76rem;top:0;right:2px}

.player-default-colors{display:grid;grid-template-columns:1fr auto auto auto;align-items:center;gap:5px;margin:0 0 8px;padding:6px 7px;border:1px solid var(--gris-med,#ddd);border-radius:8px;background:#faf8f4}.player-default-colors>span{font-size:9px;font-weight:900;color:#6b6b6b;text-transform:uppercase}.player-default-colors label{display:flex;align-items:center;gap:3px;font-size:8px}.player-default-colors input{width:22px;height:22px;border:0;padding:0;background:transparent}.player-default-colors button{border:1px solid #ddd;background:#fff;border-radius:6px;padding:5px 6px;font-size:8px;font-weight:800;cursor:pointer}
/* ---------- Bloc Joueurs compact ---------- */
.right-card-players{padding:.62rem .68rem}
.right-card-players .right-card-title{margin-bottom:.48rem}
.right-card-players .players-row-main{
  display:grid;
  grid-template-columns:repeat(5,32px);
  gap:6px;
  justify-content:start;
  margin-bottom:6px;
}
.right-card-players .players-row-main .pl-btn{
  width:32px;
  height:32px;
  min-height:32px;
  max-width:32px;
  font-size:.68rem;
  border-width:1.5px;
}
.right-card-players #row-defense .pl-btn{font-size:.64rem}
.right-card-players .player-mode-row{
  display:grid;
  grid-template-columns:repeat(3,minmax(0,1fr));
  gap:6px;
  margin-top:8px;
}
.right-card-players .player-role-btn{
  min-height:34px;
  padding:.2rem .3rem;
  border-radius:8px;
  flex-direction:row;
  gap:.24rem;
  font-size:.62rem;
  white-space:nowrap;
}
.right-card-players .player-role-icon{font-size:.92rem}
.right-card-players .player-role-def{font-size:1rem}
.right-card-players .coach-avatar{width:18px;height:18px}
.right-card-players .coach-head{font-size:.86rem}
.right-card-players .coach-cap{font-size:.64rem;top:0;right:1px}

@media (min-width:1400px){
  .ed-layout{grid-template-columns:250px 250px minmax(0,1fr) 330px;grid-template-areas:"library phases canvas right"}
  #playCanvas[data-court="full"]{max-width:540px}
}

@media (max-width:900px){
  .ed-layout{grid-template-columns:1fr;grid-template-areas:"library" "phases" "canvas" "right";grid-template-rows:auto auto auto auto;height:auto;min-height:0;overflow:visible}
  .ed-left,.ed-right{border:none;border-top:1px solid var(--gris-med);max-height:none;height:auto}
}

/* DESSIN — disposition desktop définitive : bibliothèque | phases/timing | terrain | outils */
@media (min-width:901px){
  .ed-layout{grid-template-columns:250px 250px minmax(0,1fr) 330px!important;grid-template-areas:"library phases canvas right"!important;grid-template-rows:minmax(0,1fr)!important}
  .ed-left{grid-column:2!important;grid-row:1!important;display:block!important}
  .ed-canvas-wrap{grid-column:3!important;grid-row:1!important}
  .ed-right{grid-column:4!important;grid-row:1!important}
}
@media (min-width:901px) and (max-width:1050px){.ed-layout{grid-template-columns:210px 220px minmax(0,1fr) 280px!important;grid-template-areas:"library phases canvas right"!important}}

/* Plaquette : terrain complet visible + jusqu'à 4 phases dans la colonne.
   L'animation reste disponible via l'onglet Animation du bandeau supérieur,
   sans dupliquer un bloc noir dans la colonne des phases. */
@media (min-width:901px){
  .ed-layout{height:calc(100vh - 74px)!important;min-height:0!important}
  .ed-left{height:100%!important;min-height:0!important;overflow-y:auto!important}
  .ed-left .phases-list{height:352px!important;min-height:0!important;max-height:352px!important;gap:7px!important}
  .ed-left .ph-thumb{height:82px!important;min-height:82px!important;flex:0 0 82px!important;aspect-ratio:auto!important;background-size:contain!important;background-position:center!important;background-color:#6B1A2C!important}
  .ed-canvas-wrap{height:100%!important;min-height:0!important;padding:.65rem 1rem!important;justify-content:flex-start!important}
  #playCanvas[data-court="full"]{width:auto!important;height:auto!important;max-width:100%!important;max-height:calc(100vh - 145px)!important;object-fit:contain!important}
}
/* Options de système : metadata only, existing linear editor remains available. */
.drawing-options-panel{order:2;margin:.2rem 0 .8rem;padding:.7rem;border:1px solid #e4d8cb;border-radius:10px;background:#fff}
.option-panel-heading{font-size:.64rem;font-weight:900;letter-spacing:.06em;color:#6B1A2C;margin-bottom:.45rem}
.option-common-label,.option-create-form small{font-size:.67rem;line-height:1.45;color:#73685f;display:block;margin:.3rem 0}
.drawing-options-list{display:grid;gap:5px}
.drawing-options-list button,.option-add,.option-create-form button,.option-tree-row button,.drawing-option-reader button{font:inherit;font-size:.72rem;border:1px solid #e3d9d2;background:#fff;border-radius:7px;cursor:pointer;padding:.45rem .5rem;color:#4b2630}
.drawing-options-list button{display:flex;justify-content:space-between;gap:5px;text-align:left;align-items:center;overflow-wrap:anywhere}
.drawing-options-list button small{font-size:.6rem;white-space:nowrap}
.drawing-options-list button[aria-pressed=true],.option-tree-row button[aria-pressed=true]{background:#6B1A2C;color:#fff;border-color:#6B1A2C}
.option-add{width:100%;margin-top:.5rem;border-color:#D4A24C;font-weight:700}
.option-create-form label,.option-settings label,.drawing-video-route{font-size:.7rem;font-weight:700;display:grid;gap:5px}
.option-create-form input,.option-settings input,.drawing-video-route select{width:100%;min-width:0;border:1px solid #d9ccc7;border-radius:6px;padding:.4rem;font:inherit;background:#fff;color:#38262c}
.option-create-form>div{display:flex;gap:5px;margin-top:.4rem;justify-content:flex-end}
.option-create-form button[type=submit]{background:#6B1A2C;color:white}
.option-settings{font-size:.66rem;margin-top:.5rem}.option-settings summary{cursor:pointer;color:#766a65}.option-settings label{margin-top:.4rem}
.option-delete{background:none;border:0;color:#a2293d;font:inherit;padding:.5rem 0;cursor:pointer}
.option-phase-label{position:absolute;top:3px;right:3px;max-width:80%;font-size:9px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;background:#ffffffeb;color:#6B1A2C;padding:2px 4px;border-radius:3px}
.drawing-option-context{width:100%;display:flex;justify-content:space-between;gap:8px;color:#6B1A2C;font-size:.7rem;font-weight:700;padding:0 0 .4rem;flex-shrink:0}
.drawing-option-reader{width:100%;display:flex;gap:6px;justify-content:center;flex-wrap:wrap;margin-top:.5rem;flex-shrink:0}
.drawing-option-reader button:first-child{background:#6B1A2C;color:#fff}
.drawing-option-overview{width:100%;margin-top:.6rem;flex-shrink:0;border:1px solid #e4d8cb;border-radius:8px;background:#fff;padding:.55rem;font-size:.7rem;max-height:200px;overflow:auto}
.drawing-option-overview summary{cursor:pointer;font-weight:700;color:#6B1A2C}.option-tree-common{padding:.5rem;color:#786956;border-bottom:1px solid #eee}
.option-tree-row{display:flex;gap:8px;align-items:center;padding:.35rem 0;border-bottom:1px solid #f2ece7}.option-tree-row>button{min-width:100px;max-width:45%;overflow-wrap:anywhere}.option-tree-row>div{display:flex;flex-wrap:wrap;gap:4px}.option-tree-row button{font-size:.65rem}
.drawing-video-route{margin-bottom:.8rem}
.ed-left .phases-list{height:auto!important;max-height:280px!important;flex-shrink:0}
@media(min-width:901px){.ed-canvas-wrap{overflow-y:auto!important}#playCanvas{flex-shrink:0;width:auto!important;height:auto!important;max-width:100%!important;max-height:calc(100vh - 290px)!important;object-fit:contain}}
@media(max-width:900px){.drawing-option-context{padding-top:.5rem}.drawing-options-list{grid-template-columns:repeat(auto-fit,minmax(130px,1fr))}}

.drawing-library-toggle{background:transparent;border:1px solid #ffffff55;color:#fff;font:inherit;font-size:.72rem;padding:.45rem .55rem;border-radius:6px;cursor:pointer}
.option-mini-court{display:block;position:relative;width:76px;height:55px;background-size:100% 100%;background-position:center;background-color:#d5b97d;border-radius:4px;margin-bottom:3px}
.option-mini-court i{font-style:normal;position:absolute;width:9px;height:9px;font-size:6px;line-height:9px;border-radius:50%;color:white;transform:translate(-50%,-50%)}
.drawing-library-collapsed .ed-library{display:none!important}
@media(min-width:901px){
 .ed-layout.drawing-library-collapsed{grid-template-columns:230px minmax(0,1fr) 270px!important;grid-template-areas:"phases canvas right"!important}
 .drawing-library-collapsed .ed-left{grid-column:1!important}.drawing-library-collapsed .ed-canvas-wrap{grid-column:2!important}.drawing-library-collapsed .ed-right{grid-column:3!important}
}
@media(min-width:901px) and (max-width:1100px){.ed-layout.drawing-library-collapsed{grid-template-columns:210px minmax(0,1fr) 220px!important}}
@media(max-width:900px){.ed-layout.drawing-library-collapsed{grid-template-areas:"phases" "canvas" "right";grid-template-rows:auto auto auto}.drawing-library-toggle{font-size:.65rem}}

.toolbar-label-compact{display:none}
.ed-library .content-nav.embedded{top:36px!important;height:calc(100% - 36px)!important}
.ed-library .cn-open{top:44px!important}
.drawing-library-close{display:block;height:36px;box-sizing:border-box;width:100%;padding:4px 10px;border:0;border-bottom:1px solid #293b48;background:#101a22;color:#e5edf2;font:inherit;font-size:.75rem;text-align:right;cursor:pointer}
@media(min-width:901px) and (max-width:1366px){
 .ed-toolbar{grid-template-columns:auto minmax(88px,1fr) auto;gap:6px;padding:4px 8px}
 .toolbar-left,.toolbar-right{gap:3px;flex-wrap:nowrap}
 .ed-toolbar .ed-tool{min-height:40px;min-width:40px;box-sizing:border-box;justify-content:center;padding:3px 4px;gap:1px;font-size:.64rem;white-space:nowrap}
 .ed-toolbar .ed-tool .icn{font-size:.95rem;line-height:1.15}
 .ed-toolbar .ed-icn-btn{width:36px;height:40px;flex:0 0 36px}
 .ed-toolbar .ed-save{min-height:40px;box-sizing:border-box;justify-content:center;padding:4px 8px;font-size:.74rem;white-space:nowrap}
 .ed-toolbar .ed-title{min-width:0;max-width:180px;padding:6px;font-size:.78rem}
 .ed-toolbar .drawing-library-toggle{min-height:40px;max-width:108px;padding:4px 6px;font-size:.66rem;line-height:1.2}
 .toolbar-label-full{display:none}
 .toolbar-label-compact{display:inline}
 .ed-layout{grid-template-columns:clamp(150px,18vw,220px) clamp(150px,18vw,220px) minmax(0,1fr) clamp(205px,23vw,300px)!important}
 .ed-layout.drawing-library-collapsed{grid-template-columns:clamp(150px,18vw,220px) minmax(0,1fr) clamp(205px,23vw,300px)!important}
 .ed-canvas-wrap{padding:.5rem!important}
 #playCanvas,#playCanvas[data-court="full"]{max-height:calc(100dvh - 220px)!important}
}
@media(min-width:901px) and (max-width:1366px){
 .ed-toolbar:has(.toolbar-left button[title="Insérer toutes les phases dans la fiche"]){grid-template-columns:1fr minmax(88px,auto) 1fr}
 .ed-toolbar:has(.toolbar-left button[title="Insérer toutes les phases dans la fiche"]) :is(.toolbar-left,.toolbar-right){flex-wrap:wrap}
}

.drawing-library-collapsed{position:relative}
.drawing-library-edge-tab{position:absolute;inset:26px auto auto 0;z-index:5;min-width:40px;min-height:44px;padding:8px 7px;border:1px solid #293b48;border-left:0;border-radius:0 8px 8px 0;background:#101a22;color:#e5edf2;font:inherit;font-size:.7rem;font-weight:700;writing-mode:vertical-rl;display:flex;align-items:center;gap:4px;cursor:pointer}
.drawing-library-edge-tab span{font-size:1.15rem;line-height:1;writing-mode:horizontal-tb}
.drawing-library-edge-tab:focus-visible{outline:2px solid #D4A24C;outline-offset:2px}
.drawing-library-collapsed .ed-left{padding-inline-start:44px}
@media(max-width:900px){.drawing-library-edge-tab{top:12px}}

`;
