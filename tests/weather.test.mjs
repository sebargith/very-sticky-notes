import assert from "node:assert/strict";
import test from "node:test";
import { loadTs } from "./loadTs.mjs";

const { daySummary, describe, freshness, parseForecast } = await loadTs("weather");

const raw = {
  current: { temperature_2m: 7.5, weather_code: 0, is_day: 0 },
  daily: {
    time: ["2026-12-22", "2026-12-23", "2026-12-24"],
    weather_code: [61, 3, null],
    temperature_2m_max: [11.7, 11, 9],
    temperature_2m_min: [6.5, -4.4, 1],
    precipitation_probability_max: [80, null, 0],
  },
};

test("convierte el pronóstico y omite los días incompletos", () => {
  const w = parseForecast(raw, "1,2", 1000);
  assert.deepEqual(w.now, { sky: "moon", text: "Despejado", temp: 8 });
  assert.deepEqual(Object.keys(w.days), ["2026-12-22", "2026-12-23"]);
  assert.equal(daySummary(w.days["2026-12-22"]), "Lluvia · 7° / 12° · lluvia 80 %");
  assert.equal(daySummary(w.days["2026-12-23"]), "Nublado · -4° / 11°");
});

test("rechaza una respuesta que no es un pronóstico", () => {
  for (const bad of [null, {}, { error: true, reason: "x" }, { current: raw.current }])
    assert.throws(() => parseForecast(bad, "1,2", 0));
});

test("cada código del cielo tiene su dibujo", () => {
  assert.deepEqual([0, 2, 3, 48, 55, 65, 75, 81, 86, 95].map((c) => describe(c).sky),
    ["sun", "partly", "cloud", "fog", "rain", "rain", "snow", "rain", "snow", "storm"]);
});

test("lo viejo se marca y lo muy viejo se descarta", () => {
  const w = parseForecast(raw, "1,2", 0);
  const hour = 3600 * 1000;
  assert.equal(freshness(w, hour), "fresh");
  assert.equal(freshness(w, 3 * hour), "stale");
  assert.equal(freshness(w, 25 * hour), "expired");
});
