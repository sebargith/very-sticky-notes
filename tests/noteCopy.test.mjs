import assert from "node:assert/strict";
import test from "node:test";
import { loadTs } from "./loadTs.mjs";

const { copyForDay } = await loadTs("noteCopy");

const source = {
  id: "a",
  sectionId: "s1",
  text: "Regar plantas\nlas del balcón",
  color: "salvia",
  pinned: true,
  checklist: [
    { id: "i1", text: "Romero", done: true },
    { id: "i2", text: "Albahaca", done: false },
  ],
  date: "2026-12-10",
  time: "08:30",
  repeat: "weekly",
};

test("la copia lleva texto, color, sección y hora, en el día nuevo", () => {
  let k = 0;
  const c = copyForDay(source, "2026-12-15", () => `n${++k}`);
  assert.equal(c.text, source.text);
  assert.equal(c.color, "salvia");
  assert.equal(c.sectionId, "s1");
  assert.equal(c.date, "2026-12-15");
  assert.equal(c.time, "08:30");
});

test("la copia no se repite, no sale fijada y su lista empieza sin marcar con ids nuevos", () => {
  let k = 0;
  const c = copyForDay(source, "2026-12-15", () => `n${++k}`);
  assert.equal(c.repeat, null);
  assert.equal(c.pinned, false);
  assert.deepEqual(c.checklist, [
    { id: "n1", text: "Romero", done: false },
    { id: "n2", text: "Albahaca", done: false },
  ]);
  assert.equal(source.checklist[0].done, true, "no toca la original");
});