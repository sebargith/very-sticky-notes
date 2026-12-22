import { useEffect, useState } from "react";
import type { Settings } from "./settings";
import { fetchWeather, placeKey, REFRESH_MS, type Weather } from "./weather";

const CACHE = "vsn-clima";
const TRIED = "vsn-clima-intento";
const CHECK_MS = 60 * 1000;
/** Si falló (sin internet, por ejemplo), cada cuánto se reintenta. */
const RETRY_MS = 10 * 60 * 1000;

function cached(place: string): Weather | null {
  try {
    const w = JSON.parse(localStorage.getItem(CACHE) ?? "null") as Weather | null;
    return w?.place === place ? w : null;
  } catch {
    return null;
  }
}

/**
 * Último clima conocido, o `null` si está apagado o aún no hay. Las dos ventanas comparten lo
 * guardado y se turnan con un candado, así que solo una consulta cada hora.
 */
export function useWeather({ weather: on, weatherPlace }: Settings, ready: boolean): Weather | null {
  const [weather, setWeather] = useState<Weather | null>(null);
  const place = on ? weatherPlace : null;
  const key = place ? placeKey(place) : null;

  useEffect(() => {
    if (!ready) return;
    if (!place || !key) {
      setWeather(null);
      localStorage.removeItem(CACHE);
      localStorage.removeItem(TRIED);
      return;
    }
    let off = false;
    const show = () => {
      const w = cached(key);
      if (!off) setWeather((old) => (old?.at === w?.at && old?.place === w?.place ? old : w));
    };
    const due = (retryNow: boolean) => {
      const now = Date.now();
      const w = cached(key);
      if (w && now - w.at < REFRESH_MS && now >= w.at) return false;
      const [triedKey, at] = (localStorage.getItem(TRIED) ?? "").split("|");
      return retryNow || triedKey !== key || now - Number(at) >= RETRY_MS || now < Number(at);
    };
    const check = async (retryNow = false) => {
      show();
      if (!due(retryNow)) return;
      await navigator.locks.request(CACHE, async () => {
        if (off || !due(retryNow)) return;
        localStorage.setItem(TRIED, `${key}|${Date.now()}`);
        try {
          const w = await fetchWeather(place);
          // Se pudo apagar o cambiar de ciudad mientras respondía.
          if (!off) localStorage.setItem(CACHE, JSON.stringify(w));
        } catch {
          // Sigue lo último que se supo; se reintenta más tarde.
        }
      });
      show();
    };
    void check();
    const timer = window.setInterval(() => void check(), CHECK_MS);
    const onOnline = () => void check(true);
    window.addEventListener("online", onOnline);
    window.addEventListener("storage", show);
    return () => {
      off = true;
      window.clearInterval(timer);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("storage", show);
    };
    // `key` identifica el lugar; el objeto cambia con cualquier otro ajuste.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, key]);

  return weather;
}
