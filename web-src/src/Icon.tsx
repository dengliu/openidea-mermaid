/** Compact inline SVG icon set matching the icons used by `MermaidVisualEditor`. */
export type IconName =
  | "arrow-down"
  | "arrow-up"
  | "close"
  | "copy"
  | "edit"
  | "fullscreen"
  | "layers"
  | "md-code-block"
  | "plus"
  | "swap-panels"
  | "trash"
  | "zoom-in"
  | "zoom-out"
  | (string & {});

interface IconProps {
  name: IconName;
  size?: number;
  className?: string;
}

const PATHS: Record<string, string> = {
  "arrow-down": "M8 3v10M4.5 9.5 8 13l3.5-3.5",
  "arrow-up": "M8 13V3M4.5 6.5 8 3l3.5 3.5",
  close: "M4 4l8 8M12 4l-8 8",
  copy: "M5.5 5.5h7v8h-7zM3.5 10.5V3.5h7",
  edit: "M11.2 2.8a1.4 1.4 0 0 1 2 2L6 12l-3 .8.8-3 7.4-7z",
  fullscreen: "M3 6V3h3M13 6V3h-3M3 10v3h3M13 10v3h-3",
  layers: "M8 2.5 2.5 5.5 8 8.5l5.5-3L8 2.5zM2.5 8.5 8 11.5l5.5-3M2.5 11.5 8 14l5.5-2.5",
  "md-code-block": "M5.5 4.5 2.5 8l3 3.5M10.5 4.5l3 3.5-3 3.5M9 3.5l-2 9",
  plus: "M8 3v10M3 8h10",
  "swap-panels": "M3 5.5h10M10.5 3 13 5.5 10.5 8M13 10.5H3M5.5 8 3 10.5 5.5 13",
  trash: "M3.5 4.5h9M6 4.5V3h4v1.5M5 4.5l.6 8.5h4.8l.6-8.5",
  "zoom-in": "M7 11.5a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9zM10.5 10.5 13.5 13.5M7 5v4M5 7h4",
  "zoom-out": "M7 11.5a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9zM10.5 10.5 13.5 13.5M5 7h4",
};

export function Icon({ name, size = 14, className }: IconProps) {
  const d = PATHS[name] ?? PATHS.edit;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      style={{ flexShrink: 0 }}
    >
      <path d={d} />
    </svg>
  );
}
