const special = { file: "special", width: 1254, height: 1254 };
const navigation = { file: "navigation", width: 1448, height: 1086 };

const icons = {
  presentation: [navigation, 63, 39, 220, 147],
  training: [navigation, 59, 211, 218, 138],
  attendance: [special, 467, 725, 344, 416],
  profiling: [navigation, 54, 523, 220, 132],
  "self-evaluations": [navigation, 55, 670, 224, 110],
  shooting: [navigation, 58, 798, 205, 132],
  load: [special, 38, 172, 373, 384],
  playbooks: [special, 473, 115, 313, 435],
  resources: [special, 843, 153, 383, 399],
  activity: [navigation, 725, 367, 216, 143],
  stats: [navigation, 735, 520, 214, 125],
  advanced: [navigation, 748, 661, 194, 129],
  rotation: [special, 36, 717, 369, 429],
  analysis: [navigation, 728, 938, 226, 139],
} as const;

export default function TeamNavIcon({ name }: { name: keyof typeof icons }) {
  const [sprite, left, top, width, height] = icons[name];
  const size = 22;
  const scale = size / Math.max(width, height);

  return <span aria-hidden="true" style={{
    display: "inline-flex", alignItems: "center", justifyContent: "center",
    flex: "0 0 26px", width: 26, height: 26, borderRadius: 5, background: "#fff",
  }}><span style={{
    display: "block", width: width * scale, height: height * scale,
    backgroundImage: `url(/team-icons/${sprite.file}.png)`,
    backgroundSize: `${sprite.width * scale}px ${sprite.height * scale}px`,
    backgroundPosition: `${-left * scale}px ${-top * scale}px`,
    backgroundRepeat: "no-repeat",
  }} /></span>;
}
