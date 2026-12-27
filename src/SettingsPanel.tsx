import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useState, type ReactNode } from "react";
import { Icon } from "./icons";
import type { Settings, SettingsControl } from "./settings";
import { isAndroid, UpdateBanner } from "./UpdateBanner";
import type { WeatherControl } from "./useWeather";
import { WeatherPlace } from "./WeatherSettings";

function Row({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="set-row">
      <span className="set-txt">
        <b>{title}</b>
        {hint && <small>{hint}</small>}
      </span>
      {children}
    </div>
  );
}

function Switch({ label, on, disabled, onChange }: { label: string; on: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <button className="switch" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}>
      <i />
    </button>
  );
}

function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <span className="choice" role="radiogroup" aria-label={label}>
      {options.map(([key, name]) => (
        <button key={key} role="radio" aria-checked={key === value} className={key === value ? "on" : undefined} onClick={() => onChange(key)}>
          {name}
        </button>
      ))}
    </span>
  );
}

/** Ajustes: el mismo contenido en la ventana grande y dentro de la pestaña del borde. */
export function SettingsPanel({ control, weather }: { control: SettingsControl; weather: WeatherControl }) {
  const { settings: s, autostart, error, update, setAutostart } = control;
  const [version, setVersion] = useState("");
  useEffect(() => {
    getVersion().then(setVersion, () => {});
  }, []);

  const flag = (key: { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings], label: string) => (
    <Switch label={label} on={s[key]} onChange={(on) => update({ [key]: on })} />
  );

  return (
    <div className="settings">
      {error && <p className="set-error" role="alert">{error}</p>}

      {!isAndroid && (
        <section>
          <h4>Inicio</h4>
          <Row
            title="Iniciar con Windows"
            hint={autostart === null ? "No disponible en la versión de desarrollo" : "Arranca minimizada, solo con la pestaña"}
          >
            <Switch label="Iniciar con Windows" on={!!autostart} disabled={autostart === null} onChange={setAutostart} />
          </Row>
          <Row title="Abrir siempre minimizada" hint="Al abrirla tú, muestra solo la pestaña">
            {flag("startInTab", "Abrir siempre minimizada")}
          </Row>
        </section>
      )}

      {!isAndroid && (
        <section>
          <h4>Pestaña</h4>
          <Row title="Posición">
            <Choice
              label="Posición"
              value={s.edgePosition}
              options={[["left", "Izquierda"], ["center", "Centro"], ["right", "Derecha"]]}
              onChange={(edgePosition) => update({ edgePosition })}
            />
          </Row>
          <Row title="Tamaño del panel">
            <Choice
              label="Tamaño del panel"
              value={s.edgeSize}
              options={[["normal", "Normal"], ["large", "Grande"]]}
              onChange={(edgeSize) => update({ edgeSize })}
            />
          </Row>
          <Row title="Se despliega">
            <Choice
              label="Se despliega"
              value={s.edgeOpen}
              options={[["hover", "Al pasar el mouse"], ["click", "Con un clic"]]}
              onChange={(edgeOpen) => update({ edgeOpen })}
            />
          </Row>
          <Row title="Al abrir muestra">
            <Choice
              label="Al abrir muestra"
              value={s.edgeStart}
              options={[["recent", "Recientes"], ["agenda", "Agenda"], ["pinned", "Fijadas"], ["last", "La última"]]}
              onChange={(edgeStart) => update({ edgeStart })}
            />
          </Row>
          <Row title="Número en la pestaña">
            <Choice
              label="Número en la pestaña"
              value={s.edgeBadge}
              options={[["pinned", "Fijadas"], ["today", "Para hoy"], ["none", "Ninguno"]]}
              onChange={(edgeBadge) => update({ edgeBadge })}
            />
          </Row>
          <Row title="Ocultar en pantalla completa" hint="Juegos, videos y presentaciones">
            {flag("hideFullscreen", "Ocultar en pantalla completa")}
          </Row>
        </section>
      )}

      <section>
        <h4>Apariencia</h4>
        <Row title="Tema">
          <Choice
            label="Tema"
            value={s.theme}
            options={[["light", "Claro"], ["dark", "Oscuro"], ["system", "Del sistema"]]}
            onChange={(theme) => update({ theme })}
          />
        </Row>
      </section>

      <section>
        <h4>Clima</h4>
        <Row title="Mostrar el clima" hint={isAndroid ? "En el calendario. Usa internet" : "En la pestaña y el calendario. Usa internet"}>
          {flag("weather", "Mostrar el clima")}
        </Row>
        {s.weather && <WeatherPlace control={weather} place={s.weatherPlace} onPick={(weatherPlace) => update({ weatherPlace })} />}
      </section>

      <section>
        <h4>Avisos y atajos</h4>
        <Row title="Avisos de las notas con hora" hint="Notificación del sistema en este dispositivo">
          {flag("reminders", "Avisos de las notas con hora")}
        </Row>
        {!isAndroid && (
          <Row title="Atajos globales" hint="Ctrl + Shift + Espacio para anotar. Ctrl + Alt + Enter para enviar el texto seleccionado al celular en programas compatibles.">
            {flag("shortcut", "Atajos globales")}
          </Row>
        )}
      </section>

      {isAndroid && <UpdateBanner manual />}
      <TransferSettings />
      <p className="set-foot">
        {Icon.lock(true)}
        Tus notas se quedan en tus dispositivos.{version && ` Versión ${version}`}
      </p>
    </div>
  );
}

function TransferSettings() {
  const [folder, setFolder] = useState("");
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [lastUpload, setLastUpload] = useState("");
  const [message, setMessage] = useState("");
  const mobile = async (action: string) => {
    try {
      const result = await invoke<{folder:string;enabled:boolean;lastUpload:string}>("transfer_settings", { action });
      setLastUpload(result.lastUpload);
      setFolder(result.folder);
      setEnabled(result.enabled);
    } catch { setMessage("No se pudo acceder a la configuración."); }
  };
  useEffect(() => {
    if (isAndroid) {
      const reload = () => void mobile("status");
      reload();
      window.addEventListener("focus", reload);
      document.addEventListener("visibilitychange", reload);
      const timer = window.setInterval(() => { if (!document.hidden) reload(); }, 3000);
      return () => {
        window.clearInterval(timer);
        window.removeEventListener("focus", reload);
        document.removeEventListener("visibilitychange", reload);
      };
    }
    void invoke<string>("transfer_folder").then(setFolder, () => {});
    const off = listen<string>("file-progress", e => setMessage(e.payload));
    return () => { void off.then(stop => stop()); };
  }, []);
  return <section className="transfer-settings">
    <h4>Transferencias locales</h4>
    {isAndroid ? <>
      <Row title="Recepción de archivos" hint={enabled === false ? "En pausa. Tus notas se siguen sincronizando." : "Automática al vincular tu PC, incluso con la pantalla bloqueada."}>
        {enabled !== null && <button className="link" onClick={() => void mobile(enabled ? "disable" : "enable")}>
          {enabled ? "Pausar" : "Reanudar"}
        </button>}
      </Row>
      <Row title="Guardar en" hint={folder}>
        <button className="link" onClick={() => void mobile("folder")}>Cambiar</button>
      </Row>
      <Row title="Enviar al PC" hint={lastUpload || "También puedes usar Compartir desde otras aplicaciones."}>
        <button className="link" onClick={() => void mobile("sendFolder")}>Elegir carpeta</button>
      </Row>
    </> : <>
      <Row title="Archivos del celular" hint="Para enviar archivos, usa «Enviar a mi celular» en el Explorador o suéltalos sobre la pestaña.">{null}</Row>
      <form onSubmit={e => {
        e.preventDefault();
        void invoke("set_transfer_folder", { folder }).then(() => setMessage("Carpeta guardada"), err => setMessage(String(err)));
      }}>
        <input aria-label="Carpeta de destino" value={folder} onChange={e => setFolder(e.target.value)} />
        <button className="link">Guardar</button>
      </form>
    </>}
    {message && <small role="status">{message}</small>}
  </section>;
}
