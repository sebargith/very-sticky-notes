import assert from "node:assert/strict";
import test from "node:test";
import { loadTs } from "./loadTs.mjs";

const cal = await loadTs("dates");
const n = (date, extra = {}) => ({ date, time: null, repeat: null, ...extra });

test("una nota sin repetición cae solo en su día", () => {
  assert.ok(cal.occursOn(n("2026-12-08"), "2026-12-08"));
  assert.ok(!cal.occursOn(n("2026-12-08"), "2026-12-09"));
  assert.ok(!cal.occursOn(n(null), "2026-12-08"));
});

test("semanal, mensual y anual empiezan en su fecha", () => {
  const semanal = n("2026-12-08", { repeat: "weekly" });
  assert.ok(cal.occursOn(semanal, "2026-12-15"));
  assert.ok(!cal.occursOn(semanal, "2026-12-01"), "no antes de empezar");
  assert.ok(!cal.occursOn(semanal, "2026-12-16"));

  const mensual = n("2026-01-31", { repeat: "monthly" });
  assert.ok(cal.occursOn(mensual, "2026-02-28"), "el 31 cae el último día de febrero");
  assert.ok(cal.occursOn(mensual, "2026-04-30"));
  assert.ok(!cal.occursOn(mensual, "2026-04-29"));

  const anual = n("2024-02-29", { repeat: "yearly" });
  assert.ok(cal.occursOn(anual, "2025-02-28"));
  assert.ok(cal.occursOn(anual, "2028-02-29"));
  assert.ok(!cal.occursOn(anual, "2028-02-28"));
});

test("el mes se muestra en 6 semanas que empiezan en lunes", () => {
  const grid = cal.monthGrid(2026, 11); // diciembre de 2026 empieza en martes
  assert.equal(grid.length, 42);
  assert.equal(grid[0], "2026-11-30");
  assert.equal(grid[1], "2026-12-01");
  assert.equal(grid.at(-1), "2027-01-10");
});

test("sumar días cruza meses y años", () => {
  assert.equal(cal.addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(cal.addDays("2028-03-01", -1), "2028-02-29");
});

test("próxima vez y etiquetas cortas", () => {
  assert.equal(cal.nextOccurrence(n("2026-12-01"), "2026-12-08"), null);
  assert.equal(cal.nextOccurrence(n("2026-12-01", { repeat: "weekly" }), "2026-12-08"), "2026-12-08");
  assert.equal(cal.nextOccurrence(n("2026-03-10", { repeat: "yearly" }), "2026-12-08"), "2027-03-10");
  assert.equal(cal.dayLabel("2026-12-08", "2026-12-08"), "Hoy");
  assert.equal(cal.dayLabel("2026-12-09", "2026-12-08"), "Mañana");
  assert.equal(cal.whenLabel(n("2026-12-09", { time: "09:30" }), "2026-12-08"), "Mañana · 09:30");
});

test("las notas de cada día salen ordenadas por hora", () => {
  const notes = [n("2026-12-08", { time: "18:00", id: "b" }), n("2026-12-08", { id: "a" }), n("2026-12-08", { time: "07:00", id: "c" })];
  const map = cal.notesByDay(notes, ["2026-12-08", "2026-12-09"]);
  assert.deepEqual(map.get("2026-12-08").map(x => x.id), ["a", "c", "b"]);
  assert.ok(!map.has("2026-12-09"));
});