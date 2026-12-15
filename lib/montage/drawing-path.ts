type Endpoints = { x1: number; y1: number; x2: number; y2: number };

export function tacticalDrawingPath(kind: string, { x1, y1, x2, y2 }: Endpoints) {
  const x = x2-x1, y = y2-y1, length = Math.hypot(x,y);
  if (kind === "curve") return `M ${x1} ${y1} Q ${(x1+x2)/2-y/3} ${(y1+y2)/2+x/3} ${x2} ${y2}`;
  if (kind !== "dribble" || length < 8) return `M ${x1} ${y1} L ${x2} ${y2}`;
  const count = Math.max(2,Math.round(length/15));
  const points = Array.from({length:count-1},(_,index) => {
    const t = (index+1)/count, amplitude = index%2 ? -7 : 7;
    return `L ${x1+x*t-y/length*amplitude} ${y1+y*t+x/length*amplitude}`;
  });
  return `M ${x1} ${y1} ${points.join(" ")} L ${x2} ${y2}`;
}
