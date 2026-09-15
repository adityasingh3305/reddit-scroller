import type { SVGProps } from "react";

type P = SVGProps<SVGSVGElement>;

const base = (props: P) => ({
  width: 20,
  height: 20,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  ...props,
});

export const IconSearch = (p: P) => (
  <svg {...base(p)}>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.8-3.8" />
  </svg>
);

export const IconFlame = (p: P) => (
  <svg {...base(p)}>
    <path d="M12 3c.5 3-1.5 4.5-2.7 6C8 10.6 7 12.2 7 14a5 5 0 0 0 10 0c0-1.6-.6-3-1.5-4.2-.4 1-1 1.6-1.8 2C14 9 14.5 5.5 12 3Z" />
  </svg>
);

export const IconClock = (p: P) => (
  <svg {...base(p)}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </svg>
);

export const IconTrophy = (p: P) => (
  <svg {...base(p)}>
    <path d="M8 4h8v5a4 4 0 0 1-8 0V4Z" />
    <path d="M8 5H4.5v1A3.5 3.5 0 0 0 8 9.5M16 5h3.5v1A3.5 3.5 0 0 1 16 9.5" />
    <path d="M12 13v3M8.5 20h7M10 16h4v4h-4z" />
  </svg>
);

export const IconTrend = (p: P) => (
  <svg {...base(p)}>
    <path d="m3 17 6-6 4 4 8-8" />
    <path d="M15 7h6v6" />
  </svg>
);

export const IconFilter = (p: P) => (
  <svg {...base(p)}>
    <path d="M4 5h16l-6.2 7.4V19l-3.6-1.8v-4.8L4 5Z" />
  </svg>
);

export const IconX = (p: P) => (
  <svg {...base(p)}>
    <path d="m6 6 12 12M18 6 6 18" />
  </svg>
);

export const IconChevronDown = (p: P) => (
  <svg {...base(p)}>
    <path d="m6 9 6 6 6-6" />
  </svg>
);

export const IconChevronLeft = (p: P) => (
  <svg {...base(p)}>
    <path d="m14 6-6 6 6 6" />
  </svg>
);

export const IconChevronRight = (p: P) => (
  <svg {...base(p)}>
    <path d="m10 6 6 6-6 6" />
  </svg>
);

export const IconArrowUp = (p: P) => (
  <svg {...base(p)} fill="currentColor" stroke="none">
    <path d="M12 3.2 20 12h-4.6v6.4a1 1 0 0 1-1 1h-4.8a1 1 0 0 1-1-1V12H4l8-8.8Z" />
  </svg>
);

export const IconArrowDown = (p: P) => (
  <svg {...base(p)} fill="currentColor" stroke="none">
    <path d="M12 20.8 4 12h4.6V5.6a1 1 0 0 1 1-1h4.8a1 1 0 0 1 1 1V12H20l-8 8.8Z" />
  </svg>
);

export const IconComment = (p: P) => (
  <svg {...base(p)}>
    <path d="M21 12a8 8 0 0 1-8 8H4l2.2-2.9A8 8 0 1 1 21 12Z" />
  </svg>
);

export const IconLink = (p: P) => (
  <svg {...base(p)}>
    <path d="M10 14a4.5 4.5 0 0 0 6.4.4l3-3a4.5 4.5 0 0 0-6.4-6.4l-1.6 1.6" />
    <path d="M14 10a4.5 4.5 0 0 0-6.4-.4l-3 3a4.5 4.5 0 0 0 6.4 6.4l1.6-1.6" />
  </svg>
);

export const IconExternal = (p: P) => (
  <svg {...base(p)}>
    <path d="M14 4h6v6M20 4l-9 9" />
    <path d="M19 13.5V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h4.5" />
  </svg>
);

export const IconPlay = (p: P) => (
  <svg {...base(p)} fill="currentColor" stroke="none">
    <path d="M8 5.5v13l11-6.5-11-6.5Z" />
  </svg>
);

export const IconPause = (p: P) => (
  <svg {...base(p)} fill="currentColor" stroke="none">
    <rect x="6.5" y="5" width="3.6" height="14" rx="1" />
    <rect x="13.9" y="5" width="3.6" height="14" rx="1" />
  </svg>
);

export const IconVolume = (p: P) => (
  <svg {...base(p)}>
    <path d="M11 5.5 6.5 9H3v6h3.5L11 18.5v-13Z" />
    <path d="M15 9a4.2 4.2 0 0 1 0 6M17.7 6.5a8 8 0 0 1 0 11" />
  </svg>
);

export const IconVolumeOff = (p: P) => (
  <svg {...base(p)}>
    <path d="M11 5.5 6.5 9H3v6h3.5L11 18.5v-13Z" />
    <path d="m15.5 9.5 5 5M20.5 9.5l-5 5" />
  </svg>
);

export const IconDice = (p: P) => (
  <svg {...base(p)}>
    <rect x="4" y="4" width="16" height="16" rx="3.5" />
    <circle cx="9" cy="9" r="1.15" fill="currentColor" stroke="none" />
    <circle cx="15" cy="15" r="1.15" fill="currentColor" stroke="none" />
    <circle cx="15" cy="9" r="1.15" fill="currentColor" stroke="none" />
    <circle cx="9" cy="15" r="1.15" fill="currentColor" stroke="none" />
  </svg>
);

export const IconImages = (p: P) => (
  <svg {...base(p)}>
    <rect x="3" y="5" width="14" height="14" rx="2" />
    <path d="M7 3.5h12A1.5 1.5 0 0 1 20.5 5v12" />
    <circle cx="8" cy="10" r="1.4" />
    <path d="m3 17 4-4 3 3 3.5-3.5L17 16" />
  </svg>
);

export const IconAlert = (p: P) => (
  <svg {...base(p)}>
    <path d="M12 4 2.8 19.5h18.4L12 4Z" />
    <path d="M12 10v4.2M12 17.2v.1" />
  </svg>
);

export const IconSpinner = (p: P) => (
  <svg {...base(p)} className={`animate-spin ${p.className ?? ""}`}>
    <path d="M12 3a9 9 0 1 0 9 9" />
  </svg>
);

export const IconEyeOff = (p: P) => (
  <svg {...base(p)}>
    <path d="M4 4l16 16" />
    <path d="M9.9 5.2A9.6 9.6 0 0 1 12 5c5 0 8.6 3.6 10 7-.5 1.2-1.3 2.4-2.4 3.4M6 6.5C4 7.9 2.8 9.7 2 12c1.4 3.4 5 7 10 7 1.6 0 3-.3 4.3-.9" />
    <path d="M9.5 9.8a3 3 0 0 0 4.2 4.2" />
  </svg>
);

export const IconCheck = (p: P) => (
  <svg {...base(p)}>
    <path d="m4.5 12.5 5 5L19.5 7" />
  </svg>
);

/** Brand mark: stacked feed bars with an ember play notch. */
export const LogoMark = (p: P) => (
  <svg width={22} height={22} viewBox="0 0 24 24" fill="none" {...p}>
    <rect x="3.5" y="4" width="17" height="4.4" rx="2.2" fill="currentColor" opacity="0.45" />
    <rect x="3.5" y="10" width="11.5" height="4.4" rx="2.2" fill="currentColor" opacity="0.75" />
    <rect x="3.5" y="16" width="14.5" height="4.4" rx="2.2" fill="currentColor" />
    <path d="M17.8 10.2v4l3.4-2-3.4-2Z" fill="currentColor" />
  </svg>
);
