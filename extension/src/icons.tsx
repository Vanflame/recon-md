import type { ReactNode } from "react";

// One custom set: 16px grid, 1.5 stroke, round caps. Colour comes from currentColor.
function Svg({ children, size = 16 }: { children: ReactNode; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor"
      strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

export const IconRecord = () => <Svg><circle cx="8" cy="8" r="5.25" /><circle cx="8" cy="8" r="1.75" fill="currentColor" stroke="none" /></Svg>;
export const IconCopy = () => <Svg><rect x="5.5" y="5.5" width="8" height="8" rx="2" /><path d="M10.5 3.5v-.25A1.25 1.25 0 0 0 9.25 2h-5.5A1.25 1.25 0 0 0 2.5 3.25v5.5A1.25 1.25 0 0 0 3.75 10H4" /></Svg>;
export const IconDownload = () => <Svg><path d="M8 2.5v7.5M5 7.25 8 10.25l3-3M3 13h10" /></Svg>;
export const IconClose = () => <Svg><path d="M4 4l8 8M12 4l-8 8" /></Svg>;
export const IconSearch = () => <Svg><circle cx="7" cy="7" r="4.25" /><path d="m10.25 10.25 3 3" /></Svg>;
export const IconShield = () => <Svg><path d="M8 2 3 3.75v3.9c0 3 2.1 5.1 5 6.35 2.9-1.25 5-3.35 5-6.35v-3.9L8 2Z" /><path d="m5.9 8 1.6 1.6 2.7-3.1" /></Svg>;
export const IconGlobe = () => <Svg><circle cx="8" cy="8" r="5.75" /><path d="M2.25 8h11.5M8 2.25c1.8 1.7 2.7 3.6 2.7 5.75S9.8 12.05 8 13.75C6.2 12.05 5.3 10.15 5.3 8S6.2 3.95 8 2.25Z" /></Svg>;
export const IconList = () => <Svg><path d="M5.5 4h8M5.5 8h8M5.5 12h8" /><circle cx="2.75" cy="4" r=".5" fill="currentColor" /><circle cx="2.75" cy="8" r=".5" fill="currentColor" /><circle cx="2.75" cy="12" r=".5" fill="currentColor" /></Svg>;
export const IconKey = () => <Svg><circle cx="5.25" cy="10.75" r="2.75" /><path d="m7.25 8.75 5.5-5.5M10.5 5.5l1.75 1.75" /></Svg>;
export const IconPulse = () => <Svg><path d="M1.75 8h2.5l1.75-4.5 3 9L10.75 8h3.5" /></Svg>;
export const IconRoute = () => <Svg><circle cx="3.5" cy="3.5" r="1.5" /><circle cx="12.5" cy="12.5" r="1.5" /><path d="M5 3.5h4a2.5 2.5 0 0 1 0 5H7a2.5 2.5 0 0 0 0 5h4" /></Svg>;
export const IconCheck = () => <Svg><path d="m3.5 8.5 3 3 6-7" /></Svg>;
export const IconArrow = () => <Svg><path d="M3 8h10M9 4l4 4-4 4" /></Svg>;
export const IconExternal = () => <Svg><path d="M6.5 3.5h7v7M13 4 8.5 8.5M5 6.5V13a.5.5 0 0 0 .5.5H12" /></Svg>;
export const IconTrash = () => <Svg><path d="M3 4.5h10M6.5 4.5v-.75A1.25 1.25 0 0 1 7.75 2.5h.5A1.25 1.25 0 0 1 9.5 3.75v.75M5 4.5l.55 8a1.5 1.5 0 0 0 1.5 1.4h1.9a1.5 1.5 0 0 0 1.5-1.4l.55-8M6.75 7.25v4M9.25 7.25v4" /></Svg>;
export const IconCamera = () => <Svg><path d="M2.25 5.5A1.25 1.25 0 0 1 3.5 4.25h2l1-1.5h3l1 1.5h2A1.25 1.25 0 0 1 13.75 5.5v6.5A1.25 1.25 0 0 1 12.5 13.25h-9A1.25 1.25 0 0 1 2.25 12V5.5Z"/><circle cx="8" cy="8.75" r="2.25"/></Svg>
export const IconChevron = () => <Svg><path d="M4 6l4 4 4-4" /></Svg>;

// Mark for the product: a request bracket with a cursor tick.
export function LogoMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="1.5" y="1.5" width="21" height="21" rx="6" fill="#111827" />
      <path d="M8.5 7.5 5 12l3.5 4.5M15.5 7.5 19 12l-3.5 4.5" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="12" cy="12" r="1.6" fill="#5AB1F7" />
    </svg>
  );
}

// Score ring. value 0-100.
export function ScoreRing({ value, size = 112, color }: { value: number | null; size?: number; color: string }) {
  const r = (size - 14) / 2, c = 2 * Math.PI * r, off = value == null ? c : c * (1 - value / 100);
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={value == null ? "No score yet" : `Score ${value} of 100`}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgb(17 24 39 / .08)" strokeWidth="7" />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth="7" strokeLinecap="round"
        strokeDasharray={c} strokeDashoffset={off} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      <text x="50%" y="50%" textAnchor="middle" dominantBaseline="central" fontSize={size * 0.3} fontWeight="600"
        fill={value == null ? "#9AA5B1" : "#111827"} fontFamily="Cascadia Code, Consolas, monospace">{value == null ? "–" : value}</text>
    </svg>
  );
}

// Empty state: a request leaving a browser frame toward a stack of records.
export function EmptyArt() {
  return (
    <svg width="220" height="120" viewBox="0 0 220 120" fill="none" aria-hidden="true">
      <rect x="8" y="14" width="96" height="76" rx="10" fill="#fff" stroke="rgb(17 24 39 / .14)" />
      <path d="M8 32h96" stroke="rgb(17 24 39 / .14)" />
      <circle cx="20" cy="23" r="2.5" fill="#D4D9E0" /><circle cx="29" cy="23" r="2.5" fill="#D4D9E0" /><circle cx="38" cy="23" r="2.5" fill="#D4D9E0" />
      <rect x="18" y="42" width="48" height="6" rx="3" fill="#ECEFF4" />
      <rect x="18" y="56" width="70" height="6" rx="3" fill="#ECEFF4" />
      <rect x="18" y="70" width="34" height="6" rx="3" fill="#ECEFF4" />
      <path d="M110 52h38" stroke="#1976D2" strokeWidth="1.5" strokeLinecap="round" strokeDasharray="2 5" />
      <path d="m144 47 6 5-6 5" stroke="#1976D2" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="156" y="22" width="56" height="16" rx="5" fill="#fff" stroke="rgb(17 24 39 / .14)" />
      <rect x="156" y="44" width="56" height="16" rx="5" fill="#fff" stroke="#1976D2" />
      <rect x="156" y="66" width="56" height="16" rx="5" fill="#fff" stroke="rgb(17 24 39 / .14)" />
      <rect x="162" y="28" width="20" height="4" rx="2" fill="#ECEFF4" />
      <rect x="162" y="50" width="30" height="4" rx="2" fill="#1976D2" opacity=".45" />
      <rect x="162" y="72" width="24" height="4" rx="2" fill="#ECEFF4" />
    </svg>
  );
}
