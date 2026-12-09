/** Íconos de trazo simples para la pestaña del borde. */
const stroke = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

const PIN = "M10 2.5l3.5 3.5-2.3 1.2-2.2 2.2.4 3-1.2 1.1-2.4-2.4L3 14l-.5-.5 2.9-2.8L3 8.3l1.1-1.2 3 .4 2.2-2.2z";

export const Icon = {
  pin: (on: boolean) => (
    <svg className="ico" viewBox="0 0 16 16" {...stroke} fill={on ? "currentColor" : "none"}>
      <path d={PIN} />
    </svg>
  ),
  open: (
    <svg className="ico" viewBox="0 0 16 16" {...stroke}>
      <path d="M9 3h4v4M13 3L7.5 8.5M11 9.5V13H3V5h3.5" />
    </svg>
  ),
  /** Dos flechas hacia las esquinas: pasar a la ventana grande. */
  expand: (
    <svg className="ico" viewBox="0 0 16 16" {...stroke}>
      <path d="M9.5 2.5h4v4M13.5 2.5L9 7M6.5 13.5h-4v-4M2.5 13.5L7 9" />
    </svg>
  ),
  trash: (
    <svg className="ico" viewBox="0 0 16 16" {...stroke}>
      <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" />
    </svg>
  ),
  plus: (
    <svg className="ico" viewBox="0 0 16 16" {...stroke} strokeWidth={1.8}>
      <path d="M8 3.5v9M3.5 8h9" />
    </svg>
  ),
  back: (
    <svg className="ico" viewBox="0 0 16 16" {...stroke} strokeWidth={1.6}>
      <path d="M10 3.5L5.5 8l4.5 4.5" />
    </svg>
  ),
  calendar: (
    <svg className="ico" viewBox="0 0 16 16" {...stroke}>
      <rect x="2.5" y="3.5" width="11" height="10" rx="1.5" />
      <path d="M2.5 6.5h11M5.5 2v3M10.5 2v3" />
    </svg>
  ),
  repeat: (
    <svg className="ico" viewBox="0 0 16 16" {...stroke}>
      <path d="M3 7V6a2 2 0 012-2h7.5M10.5 2l2 2-2 2M13 9v1a2 2 0 01-2 2H3.5M5.5 14l-2-2 2-2" />
    </svg>
  ),
  bell: (
    <svg className="ico" viewBox="0 0 16 16" {...stroke}>
      <path d="M4 11.5V7.5a4 4 0 018 0v4l1 1.5H3zM6.5 13.5a1.6 1.6 0 003 0" />
    </svg>
  ),
  download: (
    <svg className="ico" viewBox="0 0 16 16" {...stroke}>
      <path d="M8 2.5v7.5M4.8 7L8 10.2 11.2 7M3 12.5v1h10v-1" />
    </svg>
  ),
  chevron: (dir: "left" | "right") => (
    <svg className="ico" viewBox="0 0 16 16" {...stroke} strokeWidth={1.7}>
      <path d={dir === "left" ? "M10 3.5L5.5 8l4.5 4.5" : "M6 3.5L10.5 8 6 12.5"} />
    </svg>
  ),
  close: (
    <svg className="ico" viewBox="0 0 16 16" {...stroke}>
      <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
    </svg>
  ),
  /** Candado: la pestaña se queda abierta aunque salga el mouse. */
  lock: (on: boolean) => (
    <svg className="ico" viewBox="0 0 16 16" {...stroke}>
      <rect x="3.5" y="7" width="9" height="6.5" rx="1.5" fill={on ? "currentColor" : "none"} />
      <path d={on ? "M5.5 7V5a2.5 2.5 0 015 0v2" : "M5.5 7V5a2.5 2.5 0 014.8-1"} />
    </svg>
  ),
};
