import { invoke } from "@tauri-apps/api/core";
import { holdUpdate, useHoldUpdate } from "./desktopUpdate";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, matchesQuery, noteTitle, sortNotes, type Note, type Section } from "./api";
import { longDay, todayKey } from "./dates";
import { CompactNoteGrid } from "./CompactNoteGrid";
import { noteInCompactTab, notesForCompactTab, pendingToday } from "./compactNotes";
import { EdgeEditor } from "./EdgeEditor";
import { shouldCollapse } from "./edgeInteraction";
import { dropped, saveDrop } from "./drop";
import { Icon, SkyIcon } from "./icons";
import { importImage, useImageInput } from "./images";
import { afterExit, EXIT_MS, useIndicator, useScrollStrip } from "./motion";
import { useSettings } from "./settings";
import { SettingsPanel } from "./SettingsPanel";
import { SharedInbox } from "./SharedInbox";
import { sendShared } from "./shared";
import { notifyChanged, onChanged, onEvent } from "./sync";
import { useWeather } from "./useWeather";
import { daySummary, freshness } from "./weather";

const OPEN_DELAY_MS = 150;
const ACTIVITY_INTERVAL_MS = 100;
const UNDO_MS = 6000;
/** Tras mover o agrandar el panel desde los ajustes, tiempo para que el mouse lo alcance. */
const MOVED_GRACE_MS = 3000;

interface EdgeActivity {
  pointerNear: boolean;
  focused: boolean;
  outsideClick: boolean;
}

/** Pestaña del borde: lengüeta plegada que se despliega al pasar el mouse. */
export function EdgeApp() {
  const [expanded, setExpanded] = useState(false);
  const [drag, setDrag] = useState<"files" | "text" | null>(null);
  const [dropMessage, setDropMessage] = useState("");
  const dragTimer = useRef<number>(0);
  const dropTimer = useRef<number>(0);
  const [pinned, setPinned] = useState(false);
  const [tab, setTab] = useState<string>("recent");
  const [notes, setNotes] = useState<Note[]>([]);
  const [sections, setSections] = useState<Section[]>([]);
  const control = useSettings();
  const { settings } = control;
  const weatherControl = useWeather(settings, control.ready);
  const { weather } = weatherControl;
  const settingsNow = useRef(settings);
  settingsNow.current = settings;
  const [showSettings, setShowSettings] = useState(false);
  /** Texto buscado; `null` si la búsqueda está cerrada. */
  const [query, setQuery] = useState<string | null>(null);
  const [trashed, setTrashed] = useState<Note | null>(null);
  const [today, setToday] = useState(todayKey);
  const [text, setText] = useState("");
  useHoldUpdate(text.length > 0);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [focusNew, setFocusNew] = useState<string | null>(null);
  /** El panel está bajando antes de plegarse. */
  const [closing, setClosing] = useState(false);
  /** La lista vuelve desde una nota (entra desde la izquierda). */
  const [back, setBack] = useState(false);
  const closeGen = useRef(0);
  const idxRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const timers = useRef<{ open?: number }>({});
  const lastNearAt = useRef(0);
  const lastInputAt = useRef(-Infinity);
  const pointerInside = useRef(false);
  /** Mientras se elige una imagen, el cuadro de Windows no cuenta como salir del panel. */
  const holding = useRef(false);
  const state = useRef({ expanded: false, pinned: false, capturing: false });
  state.current.pinned = pinned;

  const load = useCallback(async () => {
    try {
      const [s, n] = await Promise.all([api.listSections(), api.listNotes({ kind: "all" }, "")]);
      setSections(s);
      setNotes(n);
    } catch {
      // La pestaña no muestra errores; la ventana principal sí.
    }
  }, []);

  /** Vista con la que se abre, según los ajustes. */
  const resetView = useCallback(() => {
    const start = settingsNow.current.edgeStart;
    if (start !== "last") setTab(start);
    setEditingId(null);
    setFocusNew(null);
    setShowSettings(false);
    setQuery(null);
    setBack(false);
  }, []);

  const expand = useCallback(async () => {
    if (state.current.expanded) return;
    state.current.expanded = true;
    closeGen.current++;
    setClosing(false);
    // Cada apertura empieza en la lista, nunca en el editor anterior.
    resetView();
    lastNearAt.current = performance.now();
    lastInputAt.current = -Infinity;
    await invoke("edge_set_expanded", { expanded: true }).catch(() => {});
    if (!state.current.expanded) return;
    setExpanded(true);
    void load();
  }, [load, resetView]);

  const collapse = useCallback(async () => {
    if (!state.current.expanded) return;
    state.current.expanded = false;
    state.current.capturing = false;
    state.current.pinned = false;
    window.clearTimeout(timers.current.open);
    // Primero baja el panel; si mientras tanto se volvió a abrir, no se pliega.
    const gen = ++closeGen.current;
    setClosing(true);
    inputRef.current?.blur();
    await afterExit(EXIT_MS.panel);
    if (gen !== closeGen.current || state.current.expanded) return;
    setClosing(false);
    setPinned(false);
    setExpanded(false);
    setEditingId(null);
    setFocusNew(null);
    inputRef.current?.blur();
    await invoke("edge_set_expanded", { expanded: false }).catch(() => {});
  }, []);

  useEffect(() => {
    void load();
    const offChanged = onChanged("edge", () => void load());
    const offCapture = onEvent("edge-capture", () => {
      state.current.capturing = true;
      state.current.expanded = true; // Rust ya la desplegó.
      closeGen.current++;
      setClosing(false);
      resetView();
      lastNearAt.current = performance.now();
      lastInputAt.current = performance.now();
      setExpanded(true);
      void load();
      window.setTimeout(() => {
        if (state.current.expanded) inputRef.current?.focus();
      }, 50);
    });
    // Al pasar a otra aplicación (clic fuera), la pestaña se pliega salvo que esté fijada.
    const onBlur = () => {
      if (!state.current.pinned && !holding.current) void collapse();
    };
    window.addEventListener("blur", onBlur);
    return () => {
      offChanged();
      offCapture();
      window.removeEventListener("blur", onBlur);
    };
  }, [load, collapse, resetView]);

  // El día cambia aunque la app lleve días abierta.
  useEffect(() => {
    const t = window.setInterval(() => setToday(todayKey()), 60 * 1000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    lastNearAt.current = performance.now() + MOVED_GRACE_MS;
  }, [settings.edgePosition, settings.edgeSize]);

  useEffect(() => {
    if (!trashed) return;
    const t = window.setTimeout(() => setTrashed(null), UNDO_MS);
    return () => window.clearTimeout(t);
  }, [trashed]);

  useEffect(() => {
    if (!expanded) return;
    let cancelled = false;
    let busy = false;
    let primed = false;

    const check = async () => {
      if (busy) return;
      const rect = panelRef.current?.getBoundingClientRect();
      if (!rect) return;
      busy = true;
      let activity: EdgeActivity;
      try {
        activity = await invoke<EdgeActivity>("edge_activity", {
          bounds: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        });
      } catch {
        // Si falla la consulta nativa, salir del DOM todavía permite plegar el panel.
        activity = { pointerNear: pointerInside.current, focused: document.hasFocus(), outsideClick: false };
      } finally {
        busy = false;
      }
      if (cancelled || !state.current.expanded) return;
      const now = performance.now();
      if (holding.current) {
        lastNearAt.current = now + MOVED_GRACE_MS;
        return;
      }
      if (activity.pointerNear) lastNearAt.current = Math.max(lastNearAt.current, now);
      const active = document.activeElement;
      const editableFocused = !!active && !!panelRef.current?.contains(active) &&
        (active.matches("input, textarea, select") || (active instanceof HTMLElement && active.isContentEditable));
      const close = shouldCollapse({
        now, lastNearAt: lastNearAt.current, lastInputAt: lastInputAt.current,
        pointerNear: activity.pointerNear, windowFocused: activity.focused,
        editableFocused, outsideClick: primed && activity.outsideClick,
        pinned: state.current.pinned,
      });
      // Descarta el estado de botones previo a esta apertura.
      primed = true;
      if (close) void collapse();
    };

    void check();
    const timer = window.setInterval(() => void check(), ACTIVITY_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [expanded, collapse]);

  const onEnter = () => {
    pointerInside.current = true;
    lastNearAt.current = performance.now();
    window.clearTimeout(timers.current.open);
    if (!state.current.expanded && settingsNow.current.edgeOpen === "hover") timers.current.open = window.setTimeout(() => void expand(), OPEN_DELAY_MS);
  };

  const onLeave = () => {
    pointerInside.current = false;
    window.clearTimeout(timers.current.open);
  };

  const markInputActivity = () => { lastInputAt.current = performance.now(); };

  const tabs = [
    { key: "recent", label: "Recientes" },
    { key: "shared", label: "Envíos" },
    { key: "agenda", label: "Agenda" },
    { key: "pinned", label: "Fijadas" },
    ...sections.slice(0, 6).map((s) => ({ key: s.id, label: s.name })),
    { key: "none", label: "Sueltas" },
    { key: "all", label: "Todas" },
  ];

  const searching = query !== null && query.trim() !== "";
  const list = searching ? notes.filter((n) => matchesQuery(n, query.trim())) : notesForCompactTab(notes, tab, today);
  const current = tabs.find((t) => t.key === tab) ?? tabs[0];
  const pinnedCount = notes.filter((n) => n.pinned).length;
  const todayCount = pendingToday(notes, today).length;
  const badge = settings.edgeBadge === "none" ? null : settings.edgeBadge === "today" ? todayCount : pinnedCount;
  useIndicator(idxRef, `${expanded}|${showSettings}|${query === null}|${current.key}|${tabs.length}`);
  const strip = useScrollStrip(idxRef, `${expanded}|${showSettings}|${query === null}|${current.key}`);

  const capture = async () => {
    const t = text.trim();
    if (!t) return;
    try {
      const sectionId = sections.some((s) => s.id === tab) ? tab : null;
      const n = await api.createNote(sectionId);
      // En Agenda, lo anotado queda para hoy.
      await api.saveNote({ ...n, text: t, pinned: tab === "pinned", date: tab === "agenda" ? todayKey() : null });
      setText("");
      notifyChanged("edge");
      await load();
      if (state.current.capturing) void collapse();
    } catch {
      // Se reintenta con el siguiente Enter.
    }
  };

  /** Abre la ventana grande; con una nota, la deja abierta en ella. */
  const openBig = (id?: string) => {
    void invoke("show_main", { noteId: id ?? null, inbox: !id && inboxOpen }).catch(() => {});
    void collapse();
  };

  const setHolding = (open: boolean) => {
    if (holding.current && !open) lastNearAt.current = performance.now() + MOVED_GRACE_MS;
    holding.current = open;
  };

  /** Deja la nota en su propia ventana, siempre a la vista. */
  const float = (id: string) => void invoke("float_open", { id }).catch(() => {});

  const newNote = async (images: File[] = []) => {
    try {
      const sectionId = sections.some((s) => s.id === tab) ? tab : null;
      let n = await api.createNote(sectionId);
      if (tab === "pinned" || tab === "agenda")
        n = await api.saveNote({ ...n, pinned: tab === "pinned", date: tab === "agenda" ? todayKey() : null });
      if (images.length) {
        const refs = await Promise.all(images.map(importImage));
        n = await api.saveNote({ ...n, images: refs.filter((r, i) => refs.findIndex((x) => x.id === r.id) === i) });
      }
      setNotes((ns) => sortNotes([n, ...ns]));
      notifyChanged("edge");
      setFocusNew(n.id);
      setEditingId(n.id);
    } catch {
      // Se puede reintentar.
    }
  };

  /** Guarda un cambio hecho desde la ficha, sin abrir la nota. */
  const quickSave = async (id: string, change: (n: Note) => Note) => {
    const n = notes.find((x) => x.id === id);
    if (!n) return;
    const next = change(n);
    setNotes((ns) => sortNotes(ns.map((x) => (x.id === id ? next : x))));
    try {
      const saved = await api.saveNote(next);
      // Si mientras tanto hubo otro cambio en la ficha, ese es el que vale.
      setNotes((ns) => ns.map((x) => (x === next ? saved : x)));
      notifyChanged("edge");
    } catch {
      void load();
    }
  };

  const quickTrash = async (n: Note) => {
    try {
      await api.trashNote(n.id);
      setNotes((ns) => ns.filter((x) => x.id !== n.id));
      setTrashed(n);
      notifyChanged("edge");
    } catch {
      void load();
    }
  };

  const undoTrash = async () => {
    if (!trashed) return;
    try {
      await api.restoreNote(trashed.id);
      setTrashed(null);
      notifyChanged("edge");
      await load();
    } catch {
      // Sigue en la papelera; se puede restaurar desde la ventana grande.
    }
  };

  const editing = editingId ? notes.find((n) => n.id === editingId) : undefined;
  // En la lista, pegar o soltar una imagen crea una nota con ella.
  const inboxOpen = tab === "shared" && query === null && !editing && !showSettings;
  useImageInput((files) => void newNote(files), expanded && !showSettings && !editing && !inboxOpen);

  // Esc retrocede un paso cada vez; Ctrl+F busca, Ctrl+N crea y Ctrl+, abre los ajustes.
  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      // La imagen ampliada se cierra sola con Esc.
      if (document.querySelector("dialog[open]")) return;
      const k = e.key.toLowerCase();
      if (e.key === "Escape") {
        e.preventDefault();
        if (showSettings) setShowSettings(false);
        else if (editingId) {
          setBack(true);
          setEditingId(null);
        } else if (query !== null) setQuery(null);
        else void collapse();
      } else if (e.ctrlKey && (k === "f" || k === "k")) {
        e.preventDefault();
        setShowSettings(false);
        setEditingId(null);
        setQuery((q) => q ?? "");
      } else if (e.ctrlKey && k === "n") {
        e.preventDefault();
        setShowSettings(false);
        setQuery(null);
        void newNote();
      } else if (e.ctrlKey && k === ",") {
        e.preventDefault();
        setEditingId(null);
        setShowSettings(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const onDrop = async (e: React.DragEvent) => {
    if (editing && !drag) return;
    e.preventDefault();
    e.stopPropagation();
    const send = !!(e.target as Element).closest("[data-send-phone]");
    setDrag(null);
    window.clearTimeout(dragTimer.current);
    window.clearTimeout(dropTimer.current);
    setHolding(true);
    setDropMessage("Preparando…");
    const done = holdUpdate();
    try {
      const payload = dropped(e.dataTransfer);
      await expand();
      const { items, text: value } = await payload;
      if (send && value) {
        await sendShared(value, items.map(item => item.file));
        setShowSettings(false);
        setEditingId(null);
        setQuery(null);
        setTab("shared");
        setDropMessage("En cola para el celular");
      } else if (send && items.length) {
        for (const item of items) await saveDrop(item, true);
        setDropMessage("En cola para el celular");
      } else {
        const images = [];
        const lines = [];
        for (const item of items) {
          if (item.file.type.startsWith("image/")) images.push(await importImage(item.file));
          else lines.push(await saveDrop(item, false));
        }
        if (!items.length && !value) throw new Error();
        const section = sections.some(s => s.id === tab) ? tab : null;
        const note = await api.createNote(section);
        const saved = await api.saveNote({ ...note, images, text: items.length ? lines.join("\n") : value,
          pinned: tab === "pinned", date: tab === "agenda" ? todayKey() : null });
        notifyChanged("edge");
        setNotes(ns => sortNotes([saved, ...ns.filter(n => n.id !== saved.id)]));
        setQuery(null);
        setShowSettings(false);
        setEditingId(saved.id);
        setDropMessage(lines.length ? "Archivos guardados en este PC" : "");
      }
    } catch (error) {
      setDropMessage(typeof error === "string" ? error : "No se pudo completar. Vuelve a soltar el elemento.");
    } finally {
      done();
      setHolding(false);
      dropTimer.current = window.setTimeout(() => setDropMessage(""), 5000);
    }
  };

  const age = weather ? freshness(weather, Date.now()) : "expired";
  const weatherAt = weather ? new Date(weather.at).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }) : "";
  const weatherToday = weather?.days[today];

  const countOf = (key: string) => notes.filter((n) => noteInCompactTab(n, key)).length;

  return (
    <div
      className={`edge-root at-${settings.edgePosition}`}
      onDragOver={e => {
        if (editing || !e.dataTransfer.types.some(t => ["Files","text/plain","text/uri-list"].includes(t))) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "copy";
        lastNearAt.current = performance.now();
        setDrag(e.dataTransfer.types.includes("Files") ? "files" : "text");
        window.clearTimeout(dragTimer.current);
        dragTimer.current = window.setTimeout(() => setDrag(null), 650);
        void expand();
      }}
      onDrop={onDrop}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      onInputCapture={markInputActivity}
      onKeyDownCapture={markInputActivity}
      onFocusCapture={markInputActivity}
    >
      {!expanded ? (
        <div className="ctabw hs">
          <button
            className="ctab"
            title={`${pinnedCount} fijadas · ${todayCount} para hoy`}
            aria-label="Abrir las notas"
            onClick={() => {
              window.clearTimeout(timers.current.open);
              void expand();
            }}
          >
            {Icon.note}
            {badge !== null && (
              <span className="count" key={badge}>
                {badge}
              </span>
            )}
            {todayCount > 0 && settings.edgeBadge !== "today" && <i className="today-dot" />}
          </button>
        </div>
      ) : (
        <div className={`epw hs${closing ? " closing" : ""}`}>
          <div className="epanel" ref={panelRef}>
            {drag && <div className="drop-zones">
              <div><b>Crear nota</b><small>{drag === "files" ? "Imágenes en la nota · otros archivos en este PC" : "Texto o enlace"}</small></div>
              <div data-send-phone><b>Enviar a mi celular</b><small>{drag === "files" ? "Por la red local" : "Guardar en Envíos"}</small></div>
            </div>}
            {dropMessage && <div className="drop-message" role="status">{dropMessage}</div>}
            <header className="ehead">
              {query === null ? (
                <span className="edate">
                  <b>{longDay(today)}</b>
                  <small>
                    {weather && age !== "expired" && (
                      <span
                        className="sky"
                        title={[
                          `${settings.weatherPlace?.name}: ahora ${weather.now.text.toLowerCase()}, ${weather.now.temp}°`,
                          weatherToday && `Hoy: ${daySummary(weatherToday)}`,
                          `Actualizado a las ${weatherAt}`,
                        ].filter(Boolean).join("\n")}
                      >
                        {SkyIcon[weather.now.sky]}
                        <b>{weather.now.temp}°</b>
                        {age === "stale" && ` a las ${weatherAt}`}
                      </span>
                    )}
                    {(weatherControl.status === "no-place" || weatherControl.status === "failed") && (
                      <button
                        className="sky"
                        onClick={() => {
                          setEditingId(null);
                          setShowSettings(true);
                        }}
                      >
                        {SkyIcon.cloud}
                        {weatherControl.status === "failed" ? "Clima sin conexión" : "Elige tu ciudad"}
                      </button>
                    )}
                    {todayCount === 0 ? (weatherControl.status !== "off" ? "Nada para hoy" : "Nada pendiente para hoy") : `${todayCount} para hoy`}
                  </small>
                </span>
              ) : (
                <label className="esearch">
                  {Icon.search}
                  <input
                    autoFocus
                    value={query}
                    placeholder="Buscar en todas las notas"
                    aria-label="Buscar en todas las notas"
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setEditingId(null);
                      setShowSettings(false);
                    }}
                  />
                </label>
              )}
              <button
                className={`hbtn${query !== null ? " on" : ""}`}
                title={query === null ? "Buscar (Ctrl+F)" : "Cerrar la búsqueda"}
                aria-label={query === null ? "Buscar" : "Cerrar la búsqueda"}
                onClick={() => {
                  setShowSettings(false);
                  setEditingId(null);
                  setQuery(query === null ? "" : null);
                }}
              >
                {query === null ? Icon.search : Icon.close}
              </button>
              <button
                className={`hbtn keep${pinned ? " on" : ""}`}
                title={pinned ? "Se queda abierta. Clic para que se pliegue al salir" : "Dejar abierta"}
                aria-label="Dejar abierta"
                aria-pressed={pinned}
                onClick={() => setPinned(!pinned)}
              >
                {Icon.lock(pinned)}
              </button>
              <button
                className={`hbtn${showSettings ? " on" : ""}`}
                title="Ajustes (Ctrl+,)"
                aria-label="Ajustes"
                aria-pressed={showSettings}
                onClick={() => {
                  setEditingId(null);
                  setQuery(null);
                  setShowSettings(!showSettings);
                }}
              >
                {Icon.gear}
              </button>
              <button className="hbtn" title="Abrir la ventana grande" aria-label="Abrir la ventana grande" onClick={() => openBig(editing?.id)}>
                {Icon.expand}
              </button>
            </header>
            {!showSettings && query === null && (
              <div className="idxw">
                <nav className={`idx${strip.className}`} ref={idxRef} onWheel={strip.onWheel}>
                  {tabs.map((t) => (
                    <button
                      key={t.key}
                      className={t.key === current.key ? "on" : undefined}
                      onClick={() => {
                        setTab(t.key);
                        setEditingId(null);
                        setBack(false);
                      }}
                    >
                      {t.label}
                      {t.key !== "recent" && t.key !== "shared" && <small>{countOf(t.key)}</small>}
                    </button>
                  ))}
                </nav>
              </div>
            )}
            <div className="page">
              {showSettings ? (
                <div className="ee">
                  <div className="ee-bar">
                    <button className="back" onClick={() => setShowSettings(false)}>
                      {Icon.back}
                      Ajustes
                    </button>
                  </div>
                  <SettingsPanel control={control} weather={weatherControl} />
                </div>
              ) : inboxOpen ? (
                <SharedInbox onHolding={setHolding} />
              ) : editing ? (
                <EdgeEditor
                  key={editing.id}
                  note={editing}
                  notes={notes}
                  sections={sections}
                  origin="edge"
                  autoFocus={editing.id === focusNew}
                  onOpenNote={setEditingId}
                  onPicking={setHolding}
                  bar={({ note, flush, togglePin, trash }) => (
                    <div className="ee-bar">
                      <button
                        className="back"
                        title="Volver a la lista"
                        onClick={() =>
                          void flush().then(() => {
                            setBack(true);
                            setEditingId(null);
                          })
                        }
                      >
                        {Icon.back}
                        {query === null ? current.label : "Búsqueda"}
                      </button>
                      <span className="sp" />
                      <button className={`iconbtn${note.pinned ? " on" : ""}`} onClick={togglePin} title={note.pinned ? "Fijada. Clic para soltarla" : "Fijar arriba"}>
                        {Icon.pin(note.pinned)}
                      </button>
                      <button className="iconbtn" onClick={() => void flush().then(() => float(note.id))} title="Dejar en el escritorio, siempre a la vista" aria-label="Dejar en el escritorio">
                        {Icon.float}
                      </button>
                      <button className="iconbtn" onClick={() => void flush().then(() => openBig(note.id))} title="Abrir en la ventana grande" aria-label="Abrir en la ventana grande">
                        {Icon.open}
                      </button>
                      <button className="iconbtn danger" onClick={() => void trash()} title="Mandar a la papelera" aria-label="Mandar a la papelera">
                        {Icon.trash}
                      </button>
                    </div>
                  )}
                  onSaved={(n) => setNotes((ns) => sortNotes(ns.map((x) => (x.id === n.id ? n : x))))}
                  onTrashed={(id) => {
                    setTrashed(editing);
                    setNotes((ns) => ns.filter((x) => x.id !== id));
                    setBack(true);
                    setEditingId(null);
                  }}
                />
              ) : (
                <div className={`listpane${back ? " back" : ""}`}>
                  <CompactNoteGrid
                    key={query === null ? current.key : "search"}
                    notes={list}
                    sections={sections}
                    onOpenNote={setEditingId}
                    empty={searching ? "Ninguna nota coincide." : "No hay notas aquí."}
                    quick={{
                      onFloat: (n) => float(n.id),
                      onPin: (n) => void quickSave(n.id, (x) => ({ ...x, pinned: !x.pinned })),
                      onTrash: (n) => void quickTrash(n),
                      onToggleItem: (n, itemId) =>
                        void quickSave(n.id, (x) => ({
                          ...x,
                          checklist: x.checklist.map((i) => (i.id === itemId ? { ...i, done: !i.done } : i)),
                        })),
                    }}
                  />
                  <div className="cap">
                    <input
                      ref={inputRef}
                      value={text}
                      placeholder={current.key === "recent" ? "Anotar algo nuevo…" : current.key === "agenda" ? "Anotar para hoy…" : `Anotar en ${current.label}…`}
                      onChange={(e) => setText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void capture();
                      }}
                    />
                    <button
                      title={text.trim() ? "Guardar la nota" : "Nota nueva en esta pestaña"}
                      onClick={() => void (text.trim() ? capture() : newNote())}
                    >
                      {Icon.plus}
                    </button>
                  </div>
                </div>
              )}
              {trashed && (
                <div className="undo" role="status">
                  <span>
                    <b>{noteTitle(trashed)}</b> a la papelera
                  </span>
                  <button onClick={() => void undoTrash()}>
                    {Icon.restore}
                    Deshacer
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
