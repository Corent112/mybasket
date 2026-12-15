import type { SequenceItem } from "./timeline-sequence";

function sourceRate(item: SequenceItem) {
  return Math.min(4, Math.max(.25, item.playbackRate ?? 1)) / Math.max(1, Math.round(item.repeatCount ?? 1));
}

export function rollMontageCut(left: SequenceItem, right: SequenceItem, seconds: number, leftSourceEnd: number) {
  const leftRate = sourceRate(left), rightRate = sourceRate(right);
  const lower = Math.max((left.clip_start + .1 - left.clip_end) / leftRate, -right.clip_start / rightRate);
  const upper = Math.min(Math.max(0, leftSourceEnd - left.clip_end) / leftRate, (right.clip_end - .1 - right.clip_start) / rightRate);
  const offset = lower <= upper ? Math.min(upper, Math.max(lower, seconds)) : 0;
  return { leftEnd: left.clip_end + offset * leftRate, rightStart: right.clip_start + offset * rightRate };
}

export function slipMontageClip(item: SequenceItem, seconds: number, sourceEnd: number) {
  const offset = Math.min(Math.max(0, sourceEnd - item.clip_end), Math.max(-item.clip_start, seconds));
  return { clip_start: item.clip_start + offset, clip_end: item.clip_end + offset };
}
