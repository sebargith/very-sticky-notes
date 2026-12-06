import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const source = await readFile(new URL("../src/compactNotes.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext },
});
const { notesForCompactTab } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);

const fixture = (id, updatedAt, extra = {}) => ({
  id, sectionId: null, color: "yellow", pinned: false,
  text: "Ejemplo inventado", checklist: [], createdAt: 1, updatedAt, deletedAt: null, ...extra,
});

test("Recientes muestra primero la editada más recientemente, aunque otra esté fijada", () => {
  const notes = [fixture("a", 10, { pinned: true }), fixture("b", 30), fixture("c", 20)];
  assert.deepEqual(notesForCompactTab(notes, "recent").map(n => n.id), ["b", "c", "a"]);
  assert.deepEqual(notes.map(n => n.id), ["a", "b", "c"]);
});

test("Recientes limita a veinte y conserva la más nueva", () => {
  const notes = Array.from({ length: 25 }, (_, i) => fixture(String(i), i));
  const recent = notesForCompactTab(notes, "recent");
  assert.equal(recent.length, 20);
  assert.equal(recent[0].id, "24");
  assert.equal(recent.at(-1).id, "5");
});

test("Todas no pierde las notas más antiguas que el límite de Recientes", () => {
  const notes = Array.from({ length: 25 }, (_, i) => fixture(String(i), i));
  assert.equal(notesForCompactTab(notes, "all").length, 25);
});

test("las pestañas de sección, fijadas y sueltas filtran independientemente", () => {
  const notes = [fixture("a", 1, { pinned: true, sectionId: "trabajo" }), fixture("b", 2, { sectionId: "casa" }), fixture("c", 3)];
  assert.deepEqual(notesForCompactTab(notes, "trabajo").map(n => n.id), ["a"]);
  assert.deepEqual(notesForCompactTab(notes, "pinned").map(n => n.id), ["a"]);
  assert.deepEqual(notesForCompactTab(notes, "none").map(n => n.id), ["c"]);
});

test("una sección sin notas y una colección vacía se pueden mostrar", () => {
  assert.deepEqual(notesForCompactTab([], "recent"), []);
  assert.deepEqual(notesForCompactTab([fixture("a", 1)], "otra-seccion"), []);
});
