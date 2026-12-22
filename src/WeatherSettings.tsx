import { openUrl } from "@tauri-apps/plugin-opener";
import { useState } from "react";
import { Icon, SkyIcon } from "./icons";
import type { Settings } from "./settings";
import type { WeatherControl } from "./useWeather";
import { searchPlaces, type Found } from "./weather";

/** Elegir la ciudad del clima. Solo se busca al pedirlo, no con cada letra. */
export function WeatherPlace({
  control,
  place,
  onPick,
}: {
  control: WeatherControl;
  place: Settings["weatherPlace"];
  onPick: (p: Settings["weatherPlace"]) => void;
}) {
  const { weather, status, retry } = control;
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<Found[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const search = async () => {
    const name = text.trim();
    if (busy || name.length < 2) return;
    setBusy(true);
    setError(null);
    setFound(null);
    try {
      setFound(await searchPlaces(name));
    } catch {
      setError("No se pudo buscar. Revisa la conexión a internet.");
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setEditing(false);
    setText("");
    setFound(null);
    setError(null);
  };

  return (
    <div className="set-place">
      {place && !editing ? (
        <div className="cur">
          <b>{place.name}</b>
          <span className="st" role="status">
            {status === "ok" && weather && (
              <>
                {SkyIcon[weather.now.sky]}
                {weather.now.temp}° · {weather.now.text}
              </>
            )}
            {status === "loading" && "Consultando…"}
            {status === "failed" && (
              <>
                No se pudo consultar.{" "}
                <button className="lnk" onClick={retry}>
                  Reintentar
                </button>
              </>
            )}
          </span>
          <button className="lnk" onClick={() => setEditing(true)}>
            Cambiar
          </button>
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void search();
          }}
        >
          <input autoFocus value={text} maxLength={80} placeholder="Escribe tu ciudad" aria-label="Ciudad" onChange={(e) => setText(e.target.value)} />
          <button type="submit" disabled={busy || text.trim().length < 2}>
            {Icon.search}
            {busy ? "Buscando…" : "Buscar"}
          </button>
          {place && (
            <button type="button" className="lnk" onClick={reset}>
              Cancelar
            </button>
          )}
        </form>
      )}
      {error && <p className="set-error" role="alert">{error}</p>}
      {found?.length === 0 && <p className="none" role="status">Ninguna ciudad con ese nombre.</p>}
      {!!found?.length && (
        <ul>
          {found.map(({ place: p, detail }) => (
            <li key={`${p.lat},${p.lon}`}>
              <button
                onClick={() => {
                  onPick(p);
                  reset();
                }}
              >
                <b>{p.name}</b>
                <small>{detail}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
      <small className="src">
        Datos de{" "}
        <button className="lnk" onClick={() => void openUrl("https://open-meteo.com/").catch(() => {})}>
          Open-Meteo.com
        </button>
        . Recibe la ciudad y tu IP, nada de tus notas.
      </small>
    </div>
  );
}
