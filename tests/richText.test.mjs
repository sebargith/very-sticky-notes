import assert from "node:assert/strict";
import test from "node:test";
import { loadTs } from "./loadTs.mjs";

const { findLinked, hasFormat, linkQuery, linkTo, parse, plain } = await loadTs("richText");

test("negrita, cursiva y combinadas", () => {
  const t = parse("a **b *c* d** e");
  assert.deepEqual(t.map((x) => [x.text, !!x.bold, !!x.italic]), [
    ["a ", false, false], ["b ", true, false], ["c", true, true], [" d", true, false], [" e", false, false],
  ]);
});

test("cada pieza sabe dónde empieza en el original", () => {
  const text = "- uno **dos** https://a.cl/x, [[Tres|0123abcd]] *fin*";
  for (const t of parse(text)) assert.equal(text.slice(t.at, t.at + t.text.length), t.text.replace("•", "-"));
});

test("no confunde cuentas ni asteriscos sueltos con formato", () => {
  for (const text of ["3*4*5", "2 * 3 * 4", "** nada **", "nota*", "a - b", "[[", "[[ ]", "https://", "www."])
    assert.equal(hasFormat(text), false, text);
});

test("las direcciones no se llevan la puntuación", () => {
  const url = (s) => parse(s).find((t) => t.url)?.url;
  assert.equal(url("mira https://a.cl/b."), "https://a.cl/b");
  assert.equal(url("(https://a.cl/b)"), "https://a.cl/b");
  assert.equal(url("https://es.org/Luna_(satélite)"), "https://es.org/Luna_(satélite)");
  assert.equal(url("www.ejemplo.cl"), "https://www.ejemplo.cl");
  assert.equal(url("**https://a.cl**"), "https://a.cl");
  assert.equal(plain("ver https://a.cl/b, ok"), "ver https://a.cl/b, ok");
});

test("solo se enlazan direcciones web", () => {
  assert.equal(hasFormat("javascript:alert(1) file:///c:/x"), false);
});

test("enlaces entre notas: por id aunque cambie el título, o por título", () => {
  const notes = [{ id: "x-11112222", t: "Compras" }, { id: "y-33334444", t: "Viaje nuevo" }];
  const link = (s) => findLinked(parse(s)[0].note, notes, (n) => n.t)?.id;
  assert.equal(link(linkTo("y-33334444", "Viaje [viejo]")), "y-33334444");
  assert.equal(link("[[compras]]"), "x-11112222");
  assert.equal(link("[[Compras|99999999]]"), undefined);
  assert.equal(plain("ver [[Viaje|33334444]] hoy"), "ver Viaje hoy");
});

test("detecta que se está escribiendo un enlace", () => {
  assert.equal(linkQuery("ver [[com", 9), "com");
  assert.equal(linkQuery("ver [[", 6), "");
  assert.equal(linkQuery("ver [[a]] b", 11), null);
});
