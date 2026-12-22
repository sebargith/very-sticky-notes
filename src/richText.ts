/**
 * Formato ligero sobre texto plano: `**negrita**`, `*cursiva*`, viñetas con `- `, direcciones web
 * y enlaces a otras notas `[[Título|id]]`. La nota se guarda tal como se escribe; esto solo
 * decide cómo se ve. Cada pieza recuerda dónde empieza en el original, para poner ahí el cursor.
 */

export interface Token {
  text: string;
  /** Posición en el texto original. */
  at: number;
  bold?: boolean;
  italic?: boolean;
  url?: string;
  /** Enlace a otra nota: final de su id (`null` si se escribió a mano) y el título al enlazarla. */
  note?: { ref: string | null; title: string };
}

const MARK =
  /\[\[([^[\]\n|]{1,200})(?:\|([0-9a-f]{8}))?\]\]|\*\*(?=\S)([^\n]+?)(?<=\S)\*\*(?!\*)|(?<![\p{L}\p{N}*])\*(?=[^\s*])([^*\n]+?)(?<=[^\s*])\*(?![\p{L}\p{N}*])|(?<![\p{L}\p{N}])(?:https?:\/\/|www\.)[^\s<>"]+/giu;

/** Quita la puntuación final que no es parte de la dirección (el cierre de un paréntesis, por ejemplo). */
function trimUrl(url: string): string {
  let u = url;
  for (;;) {
    const last = u[u.length - 1];
    if (/[.,;:!?'*\]]/.test(last)) u = u.slice(0, -1);
    else if (last === ")" && u.split(")").length > u.split("(").length) u = u.slice(0, -1);
    else return u;
  }
}

type Style = Pick<Token, "bold" | "italic">;

function scan(text: string, base: number, style: Style, out: Token[]) {
  const push = (from: number, to: number) => {
    if (to > from) out.push({ ...style, text: text.slice(from, to), at: base + from });
  };
  const re = new RegExp(MARK);
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const [whole, title, ref, bold, italic] = m;
    push(last, m.index);
    last = m.index + whole.length;
    if (title !== undefined) {
      out.push({ ...style, text: title, at: base + m.index + 2, note: { ref: ref ?? null, title: title.trim() } });
    } else if (bold !== undefined) {
      scan(bold, base + m.index + 2, { ...style, bold: true }, out);
    } else if (italic !== undefined) {
      scan(italic, base + m.index + 1, { ...style, italic: true }, out);
    } else {
      const shown = trimUrl(whole);
      if (!/[\p{L}\p{N}]/u.test(shown.replace(/^(https?:\/\/|www\.)/i, ""))) {
        push(m.index, last);
        continue;
      }
      out.push({ ...style, text: shown, at: base + m.index, url: /^www\./i.test(shown) ? `https://${shown}` : shown });
      last = m.index + shown.length;
      re.lastIndex = last;
    }
  }
  push(last, text.length);
}

export function parse(text: string): Token[] {
  const out: Token[] = [];
  // La viñeta ocupa lo mismo que el guion, así las posiciones no cambian.
  scan(text.replace(/^( *)- (?=\S)/gm, "$1• "), 0, {}, out);
  return out;
}

/** ¿Hay algo que se vea distinto de como está escrito? */
export const hasFormat = (text: string) =>
  /^ *- \S/m.test(text) || parse(text).some((t) => t.bold || t.italic || t.url || t.note);

/** El texto sin marcas, para títulos, fichas y avisos. */
export const plain = (text: string) => parse(text).map((t) => t.text).join("");

/** Final del id que lleva un enlace (la parte al azar del UUID v7). */
export const refOf = (id: string) => id.slice(-8);

export const linkTo = (id: string, title: string) =>
  `[[${title.replace(/[[\]|\n]/g, " ").trim().slice(0, 80) || "Nota"}|${refOf(id)}]]`;

/** Nota a la que apunta un enlace: por su id o, si se escribió a mano, por el título. */
export function findLinked<T extends { id: string }>(link: NonNullable<Token["note"]>, notes: T[], titleOf: (n: T) => string): T | undefined {
  if (link.ref) return notes.find((n) => refOf(n.id) === link.ref);
  const wanted = link.title.toLowerCase();
  return notes.find((n) => titleOf(n).toLowerCase() === wanted);
}

/** Lo escrito tras `[[` justo antes del cursor, o `null` si no se está enlazando. */
export function linkQuery(text: string, caret: number): string | null {
  return /\[\[([^[\]\n|]{0,80})$/.exec(text.slice(0, caret))?.[1] ?? null;
}
