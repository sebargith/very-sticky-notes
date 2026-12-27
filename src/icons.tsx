import type { ReactNode } from "react";
import type { Sky } from "./weather";

/**
 * Íconos propios de la app: trazo de 1,5 en una cuadrícula de 16, puntas redondeadas y un
 * relleno tenue (dos tonos) en las formas principales, como tinta sobre papel.
 * Algunas piezas llevan clase (`lid`, `shackle`, `arrow`…) para animarse en `motion.css`.
 */
const stroke = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

/** Relleno tenue de las formas (segundo tono). */
const tone = { fill: "currentColor", fillOpacity: 0.16, stroke: "none" } as const;

const svg = (name: string, children: ReactNode, cls = "") => (
  <svg className={`ico ico-${name}${cls ? ` ${cls}` : ""}`} viewBox="0 0 16 16" aria-hidden focusable="false" {...stroke}>
    {children}
  </svg>
);

const NOTE = "M3 2.5h10v7.25L9.75 13.5H3z";
const PIN_BODY = "M6.25 2.75h3.5v3.5l1.75 2.5h-7l1.75-2.5z";
const BELL = "M4.25 11V7.5a3.75 3.75 0 017.5 0V11l1.25 1.5H3z";
const TRASH_BODY = "M3.75 4.75l.7 8a1 1 0 001 .9h5.1a1 1 0 001-.9l.7-8";

const CLOUD = "M4.75 11.5a2.5 2.5 0 01-.3-4.98 3.6 3.6 0 016.95-.62 2.8 2.8 0 01-.15 5.6z";

/** Nube subida un poco, con lo que cae debajo. */
const falling = (name: string, drops: ReactNode) =>
  svg(
    name,
    <>
      <g transform="translate(0 -1.75)">
        <path d={CLOUD} {...tone} />
        <path d={CLOUD} />
      </g>
      {drops}
    </>,
  );

/** Estado del cielo. */
export const SkyIcon: Record<Sky, ReactNode> = {
  sun: svg(
    "sun",
    <>
      <circle cx="8" cy="8" r="2.9" {...tone} />
      <circle cx="8" cy="8" r="2.9" />
      <path d="M8 1.75v1.1M8 13.15v1.1M1.75 8h1.1M13.15 8h1.1M3.6 3.6l.75.75M11.65 11.65l.75.75M3.6 12.4l.75-.75M11.65 4.35l.75-.75" />
    </>,
  ),
  moon: svg(
    "moon",
    <>
      <path d="M13 9.6A5.4 5.4 0 016.4 3a5.4 5.4 0 106.6 6.6z" {...tone} />
      <path d="M13 9.6A5.4 5.4 0 016.4 3a5.4 5.4 0 106.6 6.6z" />
    </>,
  ),
  partly: svg(
    "partly",
    <>
      <path d="M8.6 4.4a2.6 2.6 0 014.5 2.3M10.9 1.5v.9M14.6 3.1l-.65.6M15 6.6h-.6M7.2 3l.65.6" />
      <g transform="translate(-1.25 2)">
        <path d={CLOUD} {...tone} />
        <path d={CLOUD} />
      </g>
    </>,
  ),
  cloud: svg(
    "cloud",
    <>
      <path d={CLOUD} {...tone} />
      <path d={CLOUD} />
    </>,
  ),
  fog: falling("fog", <path d="M3.5 12h9M5.25 14.25h5.5" />),
  rain: falling("rain", <path d="M5.5 11.75l-.75 2M8.4 11.75l-.75 2M11.3 11.75l-.75 2" />),
  snow: falling("snow", <path d="M5 12.25v.01M8 13.75v.01M11 12.25v.01" strokeWidth={2} />),
  storm: falling("storm", <path d="M8.75 9.75l-1.75 2.5h2.25l-1.5 2.25" />),
};

export const Icon = {
  send: svg("send", <path d="M14.5 1.5 10.3 14l-3-5.4L2 5.8zM7.3 8.6l7.2-7.1" />),
  pc: svg("pc", <>
    <rect x="1.5" y="2" width="13" height="9" rx="1.5" {...tone} />
    <rect x="1.5" y="2" width="13" height="9" rx="1.5" />
    <path d="M8 11v3m-3 0h6" />
  </>),
  /** Nota adhesiva con la esquina doblada (marca de la app). */
  note: svg(
    "note",
    <>
      <path d={NOTE} {...tone} />
      <path d={NOTE} />
      <path d="M13 9.75H9.75v3.75" />
      <path d="M5.5 5.75h5M5.5 8.25h3" />
    </>,
  ),
  /** Dos notas apiladas: la colección. */
  notes: svg(
    "notes",
    <>
      <path className="back" d="M5.25 4.5V2.75a.5.5 0 01.5-.5h7.5a.5.5 0 01.5.5v7.5a.5.5 0 01-.5.5h-1.5" />
      <path d="M2.5 5h9v6.5l-2.5 2.5H2.5z" {...tone} />
      <path d="M2.5 5h9v6.5l-2.5 2.5H2.5z" />
      <path d="M11.5 11.25H9v2.75" />
    </>,
  ),
  /** Chincheta inclinada; fijada se rellena. */
  pin: (on: boolean) =>
    svg(
      "pin",
      <g transform="rotate(38 8 8)">
        <g className="pin-g">
          <path d={PIN_BODY} fill="currentColor" fillOpacity={on ? 1 : 0.16} />
          <path d="M5.5 2.75h5" />
          <path d="M8 8.75v4.75" />
        </g>
      </g>,
      on ? "on" : "",
    ),
  open: svg(
    "open",
    <>
      <path d="M11.5 9.5v3a1 1 0 01-1 1h-7a1 1 0 01-1-1v-7a1 1 0 011-1h3" />
      <g className="arrow">
        <path d="M9.25 2.5h4.25v4.25" />
        <path d="M13.5 2.5L8 8" />
      </g>
    </>,
  ),
  /** Dos flechas hacia las esquinas: pasar a la ventana grande. */
  expand: svg(
    "expand",
    <>
      <g className="a1">
        <path d="M9.5 2.5h4v4" />
        <path d="M13.5 2.5L9.75 6.25" />
      </g>
      <g className="a2">
        <path d="M6.5 13.5h-4v-4" />
        <path d="M2.5 13.5l3.75-3.75" />
      </g>
    </>,
  ),
  trash: svg(
    "trash",
    <>
      <path d={`${TRASH_BODY}z`} {...tone} />
      <path d={TRASH_BODY} />
      <path d="M6.75 7.25v3.75M9.25 7.25v3.75" />
      <g className="lid">
        <path d="M2.5 4.75h11" />
        <path d="M6.25 4.75V3.25a.75.75 0 01.75-.75h2a.75.75 0 01.75.75v1.5" />
      </g>
    </>,
  ),
  /** Sacar de la papelera: flecha que vuelve. */
  restore: svg(
    "restore",
    <>
      <path d="M3.25 8.25a4.75 4.75 0 101.4-3.4L3 6.5" />
      <path className="arrow" d="M3 3.25V6.5h3.25" />
      <path d="M8 5.75V8.5l1.75 1" />
    </>,
  ),
  plus: svg(
    "plus",
    <g className="cross">
      <path d="M8 3v10M3 8h10" />
    </g>,
  ),
  back: svg("back", <path d="M10 3.5L5.5 8l4.5 4.5" strokeWidth={1.6} />),
  chevron: (dir: "left" | "right" | "down" | "up") =>
    svg(
      "chevron",
      <path
        d={
          dir === "left"
            ? "M10 3.5L5.5 8l4.5 4.5"
            : dir === "right"
              ? "M6 3.5L10.5 8 6 12.5"
              : dir === "down"
                ? "M3.5 6L8 10.5 12.5 6"
                : "M3.5 10L8 5.5l4.5 4.5"
        }
        strokeWidth={1.6}
      />,
      dir,
    ),
  /** Copiar: una nota encima de otra, corrida. */
  copy: svg(
    "copy",
    <>
      <path className="back" d="M3.5 10.5h-.25a.75.75 0 01-.75-.75v-7a.75.75 0 01.75-.75h7a.75.75 0 01.75.75v.25" />
      <g className="front">
        <rect x="5.25" y="5.25" width="8.25" height="8.25" rx="1" {...tone} />
        <rect x="5.25" y="5.25" width="8.25" height="8.25" rx="1" />
      </g>
    </>,
  ),
  /** Pegar: sujetapapeles con una nota. */
  paste: svg(
    "paste",
    <>
      <path d="M5.5 3H4.25a1 1 0 00-1 1v9a1 1 0 001 1h7.5a1 1 0 001-1V4a1 1 0 00-1-1H10.5" />
      <rect x="5.5" y="1.75" width="5" height="2.5" rx=".75" {...tone} />
      <rect x="5.5" y="1.75" width="5" height="2.5" rx=".75" />
      <path className="arrow" d="M8 6.75v4.5M6 9.25l2 2 2-2" />
    </>,
  ),
  /** Engranaje: ajustes. */
  gear: svg(
    "gear",
    <g className="turn">
      <path
        d="M6.9 1.75h2.2l.4 1.7 1.2.5 1.5-.9 1.55 1.55-.9 1.5.5 1.2 1.7.4v2.2l-1.7.4-.5 1.2.9 1.5-1.55 1.55-1.5-.9-1.2.5-.4 1.7H6.9l-.4-1.7-1.2-.5-1.5.9-1.55-1.55.9-1.5-.5-1.2-1.7-.4V7.7l1.7-.4.5-1.2-.9-1.5L3.8 3.05l1.5.9 1.2-.5z"
        transform="translate(0 -.8)"
        fill="currentColor"
        fillOpacity={0.16}
        strokeWidth={1.3}
      />
      <circle cx="8" cy="8" r="2.1" />
    </g>,
  ),
  close: svg("close", <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />),
  check: svg("check", <path d="M3.25 8.5l3 3 6.5-7" strokeWidth={1.8} />),
  /** Menú de tres líneas que se convierte en una equis al abrir. */
  menu: (open: boolean) =>
    svg(
      "menu",
      <>
        <path className="l1" d="M2.5 4.5h11" />
        <path className="l2" d="M2.5 8h11" />
        <path className="l3" d="M2.5 11.5h11" />
      </>,
      open ? "open" : "",
    ),
  search: svg(
    "search",
    <>
      <circle cx="7" cy="7" r="4.25" {...tone} />
      <circle cx="7" cy="7" r="4.25" />
      <path d="M10.25 10.25l3.25 3.25" />
    </>,
  ),
  /** Candado: la pestaña se queda abierta aunque salga el mouse. El arco se abre y se cierra. */
  lock: (on: boolean) =>
    svg(
      "lock",
      <>
        <path className="shackle" d="M5.5 7.25V5.25a2.5 2.5 0 015 0v2" />
        <rect x="3.5" y="7.25" width="9" height="6.25" rx="1.5" fill="currentColor" fillOpacity={on ? 1 : 0.16} />
        <rect x="3.5" y="7.25" width="9" height="6.25" rx="1.5" />
        <path className="hole" d="M8 9.75v1.25" />
      </>,
      on ? "on" : "",
    ),
  calendar: svg(
    "calendar",
    <>
      <path d="M2.5 4.25a1.5 1.5 0 011.5-1.5h8a1.5 1.5 0 011.5 1.5v2H2.5z" {...tone} />
      <rect x="2.5" y="2.75" width="11" height="10.75" rx="1.5" />
      <path d="M2.5 6.25h11M5.5 1.5v2.5M10.5 1.5v2.5" />
      <g className="days" fill="currentColor" stroke="none">
        <circle cx="5.5" cy="9" r=".8" />
        <circle cx="8" cy="9" r=".8" />
        <circle cx="10.5" cy="9" r=".8" />
        <circle cx="5.5" cy="11.25" r=".8" />
        <circle cx="8" cy="11.25" r=".8" />
      </g>
    </>,
  ),
  repeat: svg(
    "repeat",
    <g className="spin">
      <path d="M2.75 7.25V6.5a2 2 0 012-2h8.25" />
      <path d="M11 2.5l2 2-2 2" />
      <path d="M13.25 8.75v.75a2 2 0 01-2 2H3" />
      <path d="M5 13.5l-2-2 2-2" />
    </g>,
  ),
  bell: svg(
    "bell",
    <g className="swing">
      <path d={BELL} {...tone} />
      <path d={BELL} />
      <path d="M8 2.25v1.5" />
      <path className="clapper" d="M6.5 13.5a1.6 1.6 0 003 0" />
    </g>,
  ),
  download: svg(
    "download",
    <>
      <g className="arrow">
        <path d="M8 2.5v7.25" />
        <path d="M5 6.75l3 3 3-3" />
      </g>
      <path d="M2.75 11v1.5a1 1 0 001 1h8.5a1 1 0 001-1V11" />
    </>,
  ),
  /** Lista con casillas: insertar una checklist. */
  list: svg(
    "list",
    <>
      <path d="M2.5 4.25l1.1 1.1 1.9-2.1" />
      <rect x="2.6" y="7.25" width="2.8" height="2.8" rx=".6" {...tone} />
      <rect x="2.6" y="7.25" width="2.8" height="2.8" rx=".6" />
      <rect x="2.6" y="11.25" width="2.8" height="2.8" rx=".6" />
      <path d="M7.75 4.5h5.75M7.75 8.75h5.75M7.75 12.75h3.75" />
    </>,
  ),
  image: svg(
    "image",
    <>
      <rect x="2.5" y="3" width="11" height="10" rx="1.5" {...tone} />
      <rect x="2.5" y="3" width="11" height="10" rx="1.5" />
      <circle cx="6" cy="6.5" r="1.1" />
      <path d="M2.75 11.5l3.25-3 2.5 2.25 1.75-1.5 3 2.5" />
    </>,
  ),
  video: svg(
    "video",
    <>
      <rect x="2" y="3.5" width="12" height="9" rx="1.75" />
      <path d="M6.75 6.1v3.8L9.9 8z" fill="currentColor" fillOpacity={0.35} />
    </>,
  ),
  bold: svg("bold", <path d="M5 3h3.75a2.4 2.4 0 010 4.9H5zM5 7.9h4.4a2.55 2.55 0 010 5.1H5z" />),
  link: svg(
    "link",
    <>
      <path d="M6.75 9.25a2.6 2.6 0 003.7 0l2.2-2.2a2.6 2.6 0 00-3.7-3.7l-.9.9" />
      <path d="M9.25 6.75a2.6 2.6 0 00-3.7 0l-2.2 2.2a2.6 2.6 0 003.7 3.7l.9-.9" />
    </>,
  ),
  /** Una nota que sale de la ventana. */
  float: svg(
    "float",
    <>
      <path d="M7 3H3a.75.75 0 00-.75.75v8.5c0 .4.35.75.75.75h8.5c.4 0 .75-.35.75-.75V9.5" />
      <path d="M8.75 2.25h5v3.5l-1.5 1.5h-3.5z" {...tone} />
      <path d="M8.75 2.25h5v3.5l-1.5 1.5h-3.5z" />
    </>,
  ),
  /** Esquema: nodos unidos. */
  diagram: svg(
    "diagram",
    <>
      <rect x="5.75" y="2" width="4.5" height="3.25" rx=".8" {...tone} />
      <rect x="5.75" y="2" width="4.5" height="3.25" rx=".8" />
      <rect x="1.75" y="10.75" width="4.5" height="3.25" rx=".8" />
      <rect x="9.75" y="10.75" width="4.5" height="3.25" rx=".8" />
      <path d="M8 5.25v2.5M4 10.75V9a1 1 0 011-1h6a1 1 0 011 1v1.75" />
    </>,
  ),
  clip: svg(
    "clip",
    <path d="M12.75 7.5l-4.9 4.9a3 3 0 01-4.25-4.25l5.3-5.3a2 2 0 012.85 2.85l-5.3 5.3a1 1 0 01-1.4-1.4l4.9-4.9" />,
  ),
};
