/**
 * Hand-written inline SVG icons (Lucide-style: 24×24 viewBox, stroke =
 * currentColor, strokeWidth 1.8, round caps/joins). No icon library is
 * bundled — the renderer stays dependency-free and fully offline. Every
 * icon is decorative: aria-hidden, with meaning carried by adjacent text
 * or the control's aria-label.
 */

export interface IconProps {
  size?: number;
  className?: string;
}

function base(size: number, className?: string) {
  return {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
    focusable: false,
    ...(className ? { className } : {}),
  };
}

function makeIcon(paths: React.ReactNode) {
  return function Icon({ size = 16, className }: IconProps) {
    return <svg {...base(size, className)}>{paths}</svg>;
  };
}

/**
 * The ForgeAgent mark: a hexagon (nut / forge die) around a bold F,
 * stroked and filled with the ember gradient. Used in the header and on
 * empty states; build/icon.svg is the same artwork for the app icon.
 */
export function LogoMark({ size = 28, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      aria-hidden
      focusable={false}
      {...(className ? { className } : {})}
    >
      <defs>
        <linearGradient
          id="forge-ember"
          x1="6"
          y1="3"
          x2="42"
          y2="45"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0" stopColor="#F97316" />
          <stop offset="1" stopColor="#F59E0B" />
        </linearGradient>
      </defs>
      <path
        d="M24 3.5 42 13.8v20.4L24 44.5 6 34.2V13.8Z"
        stroke="url(#forge-ember)"
        strokeWidth="3.4"
        strokeLinejoin="round"
      />
      <path d="M18 15h13v4.4h-8.4v3.4h6.8v4.4h-6.8V33H18Z" fill="url(#forge-ember)" />
    </svg>
  );
}

export const IconFolder = makeIcon(
  <path d="M3 7a2 2 0 0 1 2-2h3.6a2 2 0 0 1 1.6.8L12 8h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />,
);

export const IconFolderOpen = makeIcon(
  <>
    <path d="M3 7a2 2 0 0 1 2-2h3.6a2 2 0 0 1 1.6.8L12 8h7a2 2 0 0 1 2 2v1.5H3Z" />
    <path d="M3.6 12.5h16.8l-1.7 5.7a2 2 0 0 1-1.9 1.4H6.4a2 2 0 0 1-1.9-1.4Z" />
  </>,
);

export const IconChevronRight = makeIcon(<path d="m9 5 7 7-7 7" />);
export const IconChevronDown = makeIcon(<path d="m5 9 7 7 7-7" />);

export const IconFile = makeIcon(
  <>
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" />
    <path d="M14 3v5h5" />
  </>,
);

export const IconFileCode = makeIcon(
  <>
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" />
    <path d="M14 3v5h5" />
    <path d="m10.3 13.2-1.9 1.9 1.9 1.9" />
    <path d="m13.7 13.2 1.9 1.9-1.9 1.9" />
  </>,
);

export const IconFileJson = makeIcon(
  <>
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" />
    <path d="M14 3v5h5" />
    <path d="M10.2 10.2c-1 0-1.5.6-1.5 1.6v.7c0 .7-.3 1.1-1 1.3.7.2 1 .6 1 1.3v.7c0 1 .5 1.6 1.5 1.6" />
    <g transform="translate(24 0) scale(-1 1)">
      <path d="M10.2 10.2c-1 0-1.5.6-1.5 1.6v.7c0 .7-.3 1.1-1 1.3.7.2 1 .6 1 1.3v.7c0 1 .5 1.6 1.5 1.6" />
    </g>
  </>,
);

export const IconFileText = makeIcon(
  <>
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" />
    <path d="M14 3v5h5" />
    <path d="M8.5 13h7" />
    <path d="M8.5 16.5h7" />
  </>,
);

export const IconRefresh = makeIcon(
  <>
    <path d="M21 12a9 9 0 1 1-2.64-6.36" />
    <path d="M21 3v6h-6" />
  </>,
);

export const IconSearch = makeIcon(
  <>
    <circle cx="11" cy="11" r="7" />
    <path d="m21 21-4.3-4.3" />
  </>,
);

export const IconSend = makeIcon(
  <>
    <path d="M22 2 11 13" />
    <path d="M22 2 15 22l-4-9-9-4Z" />
  </>,
);

export const IconStop = makeIcon(<rect x="6" y="6" width="12" height="12" rx="2" />);

export const IconX = makeIcon(<path d="M18 6 6 18M6 6l12 12" />);
export const IconCheck = makeIcon(<path d="M20 6 9 17l-5-5" />);

export const IconShield = makeIcon(
  <path d="M12 3l7 2.8v5.4c0 4.4-2.9 8.1-7 9.8-4.1-1.7-7-5.4-7-9.8V5.8Z" />,
);

export const IconShieldCheck = makeIcon(
  <>
    <path d="M12 3l7 2.8v5.4c0 4.4-2.9 8.1-7 9.8-4.1-1.7-7-5.4-7-9.8V5.8Z" />
    <path d="m8.8 11.6 2.3 2.3 4.2-4.4" />
  </>,
);

export const IconShieldAlert = makeIcon(
  <>
    <path d="M12 3l7 2.8v5.4c0 4.4-2.9 8.1-7 9.8-4.1-1.7-7-5.4-7-9.8V5.8Z" />
    <path d="M12 8v4.2" />
    <path d="M12 15.6h.01" />
  </>,
);

export const IconZap = makeIcon(<path d="M13 2 4.5 13.5H11L9.8 22l8.7-11.5H12Z" />);

export const IconGitCompare = makeIcon(
  <>
    <circle cx="6" cy="6" r="2.5" />
    <circle cx="18" cy="18" r="2.5" />
    <path d="M6 8.5V15a3 3 0 0 0 3 3h1.6" />
    <path d="M18 15.5V9a3 3 0 0 0-3-3h-1.6" />
  </>,
);

export const IconGitBranch = makeIcon(
  <>
    <circle cx="6" cy="5.5" r="2.3" />
    <circle cx="6" cy="18.5" r="2.3" />
    <circle cx="18" cy="7.5" r="2.3" />
    <path d="M6 7.8v8.4" />
    <path d="M18 9.8c0 4.4-5.4 4-9.2 6" />
  </>,
);

export const IconClock = makeIcon(
  <>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </>,
);

export const IconSliders = makeIcon(
  <>
    <path d="M4 8h9.5" />
    <path d="M18.5 8H20" />
    <path d="M4 16h3.5" />
    <path d="M12.5 16H20" />
    <circle cx="16" cy="8" r="2.3" />
    <circle cx="10" cy="16" r="2.3" />
  </>,
);

export const IconSun = makeIcon(
  <>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2.5v2.4M12 19.1v2.4M2.5 12h2.4M19.1 12h2.4M5 5l1.7 1.7M17.3 17.3 19 19M19 5l-1.7 1.7M6.7 17.3 5 19" />
  </>,
);

export const IconMoon = makeIcon(<path d="M20 13.6A8.4 8.4 0 1 1 10.4 4 6.9 6.9 0 0 0 20 13.6Z" />);

export const IconAlert = makeIcon(
  <>
    <path d="M12 3.5 2.8 19.5h18.4Z" />
    <path d="M12 9.8v4" />
    <path d="M12 16.8h.01" />
  </>,
);

export const IconInfo = makeIcon(
  <>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 11v5" />
    <path d="M12 7.6h.01" />
  </>,
);

export const IconTerminal = makeIcon(
  <>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="m7 9 3 3-3 3" />
    <path d="M12.5 15H17" />
  </>,
);

export const IconWrench = makeIcon(
  <path d="M15.3 5.4a4.3 4.3 0 0 0-5.5 5.2L4 16.4V20h3.6l5.8-5.8a4.3 4.3 0 0 0 5.2-5.5l-2.8 2.8-2.3-.6-.6-2.3Z" />,
);

export const IconPen = makeIcon(
  <>
    <path d="M12 20h9" />
    <path d="M16.6 3.9a2.1 2.1 0 0 1 3 3L8 18.5l-4.2 1.1L4.9 15.4Z" />
  </>,
);

export const IconSnapshot = makeIcon(
  <>
    <path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1" />
    <path d="M3.6 3.8v4.8h4.8" />
    <path d="M12 8v4.2l2.8 1.8" />
  </>,
);

export const IconMessage = makeIcon(
  <path d="M21 11.5a8.5 8.5 0 0 1-12.4 7.5L3 20.5l1.6-4.9A8.5 8.5 0 1 1 21 11.5Z" />,
);

export const IconGear = makeIcon(
  <>
    <circle cx="12" cy="12" r="3.2" />
    <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 9 19.4a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09c0 .68.4 1.3 1 1.51.61.22 1.3.1 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9c.22.61.83 1 1.51 1H21a2 2 0 1 1 0 4h-.09c-.68 0-1.29.4-1.51 1Z" />
  </>,
);

export const IconHome = makeIcon(
  <>
    <path d="m3 10.5 9-7 9 7V20a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
    <path d="M9 22v-8h6v8" />
  </>,
);

export const IconArrowLeft = makeIcon(
  <>
    <path d="M19 12H5" />
    <path d="m12 19-7-7 7-7" />
  </>,
);

export const IconPlus = makeIcon(<path d="M12 5v14M5 12h14" />);

export const IconTrash = makeIcon(
  <>
    <path d="M3 6h18" />
    <path d="M8 6V4a1.5 1.5 0 0 1 1.5-1.5h5A1.5 1.5 0 0 1 16 4v2" />
    <path d="M19 6l-1 14a2 2 0 0 1-2 1.8H8A2 2 0 0 1 6 20L5 6" />
    <path d="M10 11v6M14 11v6" />
  </>,
);

export const IconKeyboard = makeIcon(
  <>
    <rect x="2.5" y="6" width="19" height="12" rx="2" />
    <path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M6 14h.01M18 14h.01M9 14h6" />
  </>,
);

export const IconPalette = makeIcon(
  <>
    <path d="M12 3a9 9 0 1 0 0 18c1.4 0 2-.9 2-1.8 0-.8-.6-1.3-.6-2.2 0-.8.7-1.5 1.6-1.5H17a4.5 4.5 0 0 0 4.5-4.5C21.3 6.4 17.1 3 12 3Z" />
    <path d="M7.5 10.5h.01M10.5 7h.01M15.5 7.5h.01" />
  </>,
);

export const IconCpu = makeIcon(
  <>
    <rect x="5" y="5" width="14" height="14" rx="2" />
    <rect x="9.5" y="9.5" width="5" height="5" rx="1" />
    <path d="M9 2.5V5M15 2.5V5M9 19v2.5M15 19v2.5M2.5 9H5M2.5 15H5M19 9h2.5M19 15h2.5" />
  </>,
);

export const IconServer = makeIcon(
  <>
    <rect x="3" y="4" width="18" height="7" rx="2" />
    <rect x="3" y="13" width="18" height="7" rx="2" />
    <path d="M7 7.5h.01M7 16.5h.01" />
  </>,
);

export const IconBook = makeIcon(
  <>
    <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
    <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z" />
  </>,
);

export const IconMonitor = makeIcon(
  <>
    <rect x="3" y="4" width="18" height="12" rx="2" />
    <path d="M9 20h6M12 16v4" />
  </>,
);

/** File-type icon + tint class for a file name (extension groups). */
export function fileIcon(name: string): { Icon: (p: IconProps) => React.ReactNode; cls: string } {
  const ext = name.includes(".") ? (name.split(".").pop() ?? "").toLowerCase() : "";
  switch (ext) {
    case "ts":
    case "tsx":
    case "mts":
    case "cts":
      return { Icon: IconFileCode, cls: "fi-ts" };
    case "js":
    case "jsx":
    case "mjs":
    case "cjs":
      return { Icon: IconFileCode, cls: "fi-js" };
    case "json":
    case "jsonc":
      return { Icon: IconFileJson, cls: "fi-json" };
    case "md":
    case "txt":
    case "rst":
      return { Icon: IconFileText, cls: "fi-md" };
    case "css":
    case "scss":
    case "less":
      return { Icon: IconFileCode, cls: "fi-css" };
    case "html":
    case "htm":
      return { Icon: IconFileCode, cls: "fi-html" };
    default:
      return { Icon: IconFile, cls: "fi-generic" };
  }
}

export const IconPaperclip = makeIcon(
  <>
    <path d="m21.4 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />
  </>,
);
export const IconList = makeIcon(
  <>
    <path d="M8 6h13M8 12h13M8 18h13" />
    <path d="m3.5 6 .01 0M3.5 12 .01 0M3.5 18 .01 0" strokeWidth="3" />
  </>,
);
export const IconHelp = makeIcon(
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 2.6-3 4" />
    <path d="M12 17h.01" strokeWidth="3" />
  </>,
);
