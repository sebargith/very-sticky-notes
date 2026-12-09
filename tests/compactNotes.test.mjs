import assert from "node:assert/strict";
import test from "node:test";
import { loadTs } from "./loadTs.mjs";

const { notesForCompactTab } = await loadTs("compactNotes", "dates");

const fixture = (id, updatedAt, extra = {}) => ({
  id, sectionId: null, color: "yellow", pinned: false,
  text: "Ejemplo inventado", checklist: [], createdAt: 1, updatedAt, deletedAt: null,
  date: null, time: null, repeat: null, ...extra,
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

test("Agenda muestra lo que viene en orden de fecha y hora, sin lo pasado", () => {
  const today = "2026-12-08";
  const notes = [
    fixture("sin-fecha", 9),
    fixture("pasada", 8, { date: "2026-12-01" }),
    fixture("viernes", 7, { date: "2026-12-11" }),
    fixture("hoy-tarde", 6, { date: today, time: "18:00" }),
    fixture("hoy-temprano", 5, { date: today, time: "08:00" }),
    fixture("semanal", 4, { date: "2026-11-30", repeat: "weekly" }), // lunes: el próximo es el 14
  ];
  assert.deepEqual(notesForCompactTab(notes, "agenda", today).map(n => n.id), ["hoy-temprano", "hoy-tarde", "viernes", "semanal"]);
});