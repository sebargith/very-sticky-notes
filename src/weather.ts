/**
 * Clima (opcional, apagado de fábrica). Solo sale del dispositivo el nombre de la ciudad al
 * buscarla y sus coordenadas redondeadas; nunca nada de las notas.
 */

export interface Place {
  name: string;
  lat: number;
  lon: number;
}

export type Sky = "sun" | "moon" | "partly" | "cloud" | "fog" | "rain" | "snow" | "storm";

export interface DayWeather {
  sky: Sky;
  text: string;
  max: number;
  min: number;
  /** Probabilidad de lluvia en %, si el servicio la da. */
  rain: number | null;
}

export interface Weather {
  /** Lugar consultado: si cambia la ciudad, lo guardado ya no sirve. */
  place: string;
  /** Cuándo se consultó (ms). */
  at: number;
  now: { sky: Sky; text: string; temp: number };
  days: Record<string, DayWeather>;
}

const MINUTE = 60 * 1000;
export const REFRESH_MS = 60 * MINUTE;
/** Pasado este tiempo sin poder actualizar, la temperatura se muestra con su hora. */
const STALE_MS = 2 * 60 * MINUTE;
/** Y pasado este, la temperatura "de ahora" ya no dice nada. */
const EXPIRED_MS = 24 * 60 * MINUTE;
const TIMEOUT_MS = 15 * 1000;

export const placeKey = (p: Place) => `${p.lat},${p.lon}`;

/** Unos 1 km de precisión: de sobra para el clima. */
const approx = (n: number) => Math.round(n * 100) / 100;

/** Código meteorológico WMO → dibujo y descripción. */
export function describe(code: number, night = false): { sky: Sky; text: string } {
  if (code === 0) return { sky: night ? "moon" : "sun", text: "Despejado" };
  if (code === 1) return { sky: night ? "moon" : "sun", text: "Casi despejado" };
  if (code === 2) return { sky: night ? "cloud" : "partly", text: "Parcialmente nublado" };
  if (code === 45 || code === 48) return { sky: "fog", text: "Niebla" };
  if (code >= 51 && code <= 57) return { sky: "rain", text: "Llovizna" };
  if (code >= 61 && code <= 67) return { sky: "rain", text: "Lluvia" };
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return { sky: "snow", text: "Nieve" };
  if (code >= 80 && code <= 82) return { sky: "rain", text: "Chubascos" };
  if (code >= 95) return { sky: "storm", text: "Tormenta" };
  return { sky: "cloud", text: "Nublado" };
}

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Convierte la respuesta del servicio; lanza un error si no trae lo esperado. */
export function parseForecast(raw: any, place: string, at: number): Weather {
  const c = raw?.current;
  const d = raw?.daily;
  if (!num(c?.temperature_2m) || !num(c?.weather_code) || !Array.isArray(d?.time)) throw new Error("respuesta inesperada");
  const days: Record<string, DayWeather> = {};
  d.time.forEach((key: string, i: number) => {
    const code = d.weather_code?.[i];
    const max = d.temperature_2m_max?.[i];
    const min = d.temperature_2m_min?.[i];
    if (!num(code) || !num(max) || !num(min)) return;
    const rain = d.precipitation_probability_max?.[i];
    days[key] = { ...describe(code), max: Math.round(max), min: Math.round(min), rain: num(rain) ? rain : null };
  });
  return { place, at, now: { ...describe(c.weather_code, c.is_day === 0), temp: Math.round(c.temperature_2m) }, days };
}

/** Qué tan al día está la temperatura de ahora. */
export function freshness(w: Weather, now: number): "fresh" | "stale" | "expired" {
  const age = now - w.at;
  return age > EXPIRED_MS ? "expired" : age > STALE_MS ? "stale" : "fresh";
}

export const daySummary = (d: DayWeather) =>
  `${d.text} · ${d.min}° / ${d.max}°${d.rain === null ? "" : ` · lluvia ${d.rain} %`}`;

async function getJson(url: string, params: Record<string, string>): Promise<any> {
  const res = await fetch(`${url}?${new URLSearchParams(params)}`, {
    credentials: "omit",
    referrerPolicy: "no-referrer",
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function fetchWeather(p: Place): Promise<Weather> {
  const raw = await getJson("https://api.open-meteo.com/v1/forecast", {
    latitude: String(p.lat),
    longitude: String(p.lon),
    current: "temperature_2m,weather_code,is_day",
    daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
    timezone: "auto",
    forecast_days: "7",
  });
  return parseForecast(raw, placeKey(p), Date.now());
}

/** Ciudad encontrada, con región y país para distinguir las que se llaman igual. */
export interface Found {
  place: Place;
  detail: string;
}

export async function searchPlaces(name: string): Promise<Found[]> {
  const raw = await getJson("https://geocoding-api.open-meteo.com/v1/search", { name, count: "5", language: "es", format: "json" });
  const results: any[] = Array.isArray(raw?.results) ? raw.results : [];
  return results
    .filter((r) => typeof r?.name === "string" && num(r.latitude) && num(r.longitude))
    .map((r) => ({
      place: { name: r.name, lat: approx(r.latitude), lon: approx(r.longitude) },
      detail: [r.admin1, r.country].filter((x) => x && x !== r.name).join(", "),
    }));
}
