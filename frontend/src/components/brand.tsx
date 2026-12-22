import Image from "next/image";

/** Rio Pomba Valley logo, cropped from the certificate template. */
export function Logo({ className = "", preload = false }: { className?: string; preload?: boolean }) {
  return (
    <Image
      src="/rio-pomba-valley-logo.png"
      alt="Rio Pomba Valley MG.BR"
      width={608}
      height={444}
      preload={preload}
      className={`h-auto ${className}`}
    />
  );
}

/** Only the mountains of the logo (about 48:17), for the sidebar's brand tile. */
export function LogoMark({ width = 48, className = "" }: { width?: number; className?: string }) {
  const k = width / 48;
  return (
    <span className={`block overflow-hidden ${className}`} style={{ width, height: Math.round(17 * k) }}>
      <Image
        src="/rio-pomba-valley-logo.png"
        alt=""
        width={608}
        height={444}
        style={{ width: 54 * k, height: "auto", maxWidth: "none", marginTop: -k, marginLeft: -3 * k }}
      />
    </span>
  );
}

/** Brand tile and name (sidebar, mobile header). `fade` hides the name in the collapsed sidebar. */
export function BrandLockup({ fade = "" }: { fade?: string }) {
  return (
    <>
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white shadow-sm ring-1 ring-ink-200/80">
        <LogoMark width={32} />
      </span>
      <span className={`min-w-0 leading-tight ${fade}`}>
        <span className="block text-[10px] font-semibold tracking-[0.16em] whitespace-nowrap text-brand-600 uppercase">
          Rio Pomba Valley
        </span>
        <span className="block font-serif text-[15px] whitespace-nowrap text-ink-900">Certificados</span>
      </span>
    </>
  );
}

type Point = [number, number];

// Low-poly mountain range in the style of the brand mark: green facets,
// white "network" edges and nodes, and the teal river cutting through.
const NODES: Record<string, Point> = {
  a: [0, 240],
  b: [110, 120],
  c: [190, 70],
  d: [255, 135],
  e: [330, 30],
  f: [400, 110],
  g: [470, 60],
  h: [560, 150],
  i: [640, 110],
  j: [640, 240],
  k: [150, 205],
  l: [300, 195],
  m: [430, 215],
  n: [540, 230],
};

const FACETS: { points: string[]; fill: string; opacity?: number }[] = [
  { points: ["a", "b", "k"], fill: "var(--color-leaf-300)" },
  { points: ["b", "c", "d"], fill: "var(--color-leaf-400)" },
  { points: ["b", "d", "k"], fill: "var(--color-leaf-200)" },
  { points: ["k", "d", "l"], fill: "var(--color-leaf-400)", opacity: 0.85 },
  { points: ["c", "e", "d"], fill: "var(--color-leaf-200)" },
  { points: ["d", "e", "f"], fill: "var(--color-leaf-400)" },
  { points: ["d", "f", "l"], fill: "var(--color-leaf-300)" },
  { points: ["l", "f", "m"], fill: "var(--color-leaf-200)" },
  { points: ["e", "g", "f"], fill: "var(--color-leaf-300)" },
  { points: ["f", "g", "h"], fill: "var(--color-leaf-200)" },
  { points: ["f", "h", "m"], fill: "var(--color-leaf-400)", opacity: 0.9 },
  { points: ["g", "i", "h"], fill: "var(--color-leaf-400)" },
  { points: ["h", "i", "j"], fill: "var(--color-leaf-200)" },
  { points: ["m", "h", "n"], fill: "var(--color-leaf-300)" },
  { points: ["n", "h", "j"], fill: "var(--color-leaf-400)", opacity: 0.85 },
  { points: ["a", "k", "l", "m", "n", "j"], fill: "var(--color-leaf-100)" },
];

const DOTS = ["b", "d", "f", "h", "l", "m"];

export function MountainArt({ className = "" }: { className?: string }) {
  const pt = (key: string) => NODES[key].join(",");
  return (
    <svg viewBox="0 0 640 240" className={className} aria-hidden preserveAspectRatio="xMidYMax slice">
      {FACETS.map((facet, i) => (
        <polygon
          key={i}
          points={facet.points.map(pt).join(" ")}
          fill={facet.fill}
          fillOpacity={facet.opacity ?? 1}
          stroke="white"
          strokeWidth={3}
          strokeLinejoin="round"
        />
      ))}
      {/* the river */}
      <path
        d="M405 112 C 470 140, 455 190, 520 240 L 600 240 C 545 205, 540 150, 470 118 Z"
        fill="var(--color-brand-400)"
        stroke="white"
        strokeWidth={3}
        strokeLinejoin="round"
      />
      {DOTS.map((key) => (
        <circle key={key} cx={NODES[key][0]} cy={NODES[key][1]} r={7} fill="white" />
      ))}
    </svg>
  );
}

export const PARTNERS = [
  { role: "Apresentação", name: "Grupo Energisa" },
  { role: "Realização", name: "Instituto Energisa" },
  { role: "Patrocínio", name: "Sicredi" },
  { role: "Parceiro pedagógico", name: "Microsoft" },
] as const;
