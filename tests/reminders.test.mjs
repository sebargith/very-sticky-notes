import assert from "node:assert/strict";
import test from "node:test";
import { loadTs } from "./loadTs.mjs";

const { upcomingReminders, instantOf } = await loadTs("reminders", "dates");
const { buildIcs, fold, rrule, escapeText } = await loadTs("ics", "dates");

const n = (id, date, time, extra = {}) => ({ id, date, time, repeat: null, checklist: [], ...extra });
const describe = (x) => ({ title: `Nota ${x.id}`, body: "" });
const now = new Date(2026, 11, 9, 12, 0).getTime(); // 9 dic 2026, 12:00 local

test("avisa solo de las notas con hora, desde ahora y en orden", () => {
  const notes = [
    n("tarde", "2026-12-09", "18:00"),
    n("manana", "2026-12-10", "08:00"),
    n("ya-paso", "2026-12-09", "09:00"),
    n("sin-hora", "2026-12-09", null),
    n("lista-hecha", "2026-12-11", "10:00", { checklist: [{ done: true }] }),
  ];
  const out = upcomingReminders(notes, now, describe);
  assert.deepEqual(out.map((r) => r.noteId), ["tarde", "manana"]);
  assert.equal(out[0].at, instantOf("2026-12-09", "18:00"));
  assert.equal(out[0].title, "Nota tarde");
});

test("las repetidas avisan cada vez y el total tiene límite", () => {
  const weekly = n("semanal", "2026-12-02", "10:00", { repeat: "weekly" });
  const out = upcomingReminders([weekly], now, describe, 30);
  assert.deepEqual(out.map((r) => new Date(r.at).getDate()), [16, 23, 30, 6]);
  const daily = Array.from({ length: 10 }, (_, i) => n(`n${i}`, "2026-12-10", "09:00", { repeat: "weekly" }));
  assert.equal(upcomingReminders(daily, now, describe, 60, 64).length, 64);
});

test("el .ics usa hora flotante, todo el día y reglas de repetición", () => {
  const ics = buildIcs(
    [n("a", "2026-12-24", "20:30", { repeat: "yearly" }), n("b", "2026-01-31", null, { repeat: "monthly" })],
    [{ date: "2026-12-25", label: "Feriado" }],
    (x) => ({ title: x.id === "a" ? "Cena, familia; y amigos" : "Pagar", body: "línea 1\nlínea 2" }),
    Date.UTC(2026, 11, 9, 15, 0, 0),
  );
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /DTSTART:20261224T203000\r\nDURATION:PT30M\r\nRRULE:FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=24\r\n/);
  assert.match(ics, /SUMMARY:Cena\\, familia\\; y amigos\r\n/);
  assert.match(ics, /DTSTART;VALUE=DATE:20260131\r\nDTEND;VALUE=DATE:20260201\r\nRRULE:FREQ=MONTHLY;BYMONTHDAY=31,-1;BYSETPOS=1/);
  assert.match(ics, /DESCRIPTION:línea 1\\nlínea 2/);
  assert.match(ics, /SUMMARY:Feriado/);
  assert.match(ics, /DTSTAMP:20261209T150000Z/);
  assert.match(ics, /END:VCALENDAR\r\n$/);
});

test("las líneas largas se cortan a 75 bytes sin partir letras", () => {
  const long = "SUMMARY:" + "ñ".repeat(100);
  const parts = fold(long).split("\r\n");
  assert.ok(parts.length > 1);
  for (const p of parts) assert.ok(new TextEncoder().encode(p).length <= 75);
  assert.equal(parts.map((p, i) => (i ? p.slice(1) : p)).join(""), long);
  assert.equal(escapeText("a\\b"), "a\\\\b");
  assert.equal(rrule(n("x", "2026-01-10", null)), null);
});