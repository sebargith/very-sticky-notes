import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, matchesQuery, noteTitle, sortNotes, splitText, type Color, type DayMark, type Note, type Section } from "./api";
import { Bands } from "./Bands";
import { Calendar } from "./Calendar";
import { todayKey } from "./dates";
import { buildIcs } from "./ics";
import { upcomingReminders } from "./reminders";
import { invoke } from "@tauri-apps/api/core";
import { Icon } from "./icons";
import { useIndicator } from "./motion";
import { copyForDay } from "./noteCopy";
import { NoteEditor } from "./NoteEditor";
import { plain } from "./richText";
import { RecentNotes } from "./RecentNotes";
import { SharedInbox } from "./SharedInbox";
import { useSettings } from "./settings";
import { useWeather } from "./useWeather";
import { SettingsPanel } from "./SettingsPanel";
import { Sidebar, type SecFilter } from "./Sidebar";
import { Trash } from "./Trash";
import { notifyChanged, onChanged, onEvent } from "./sync";
import { isAndroid, UpdateBanner } from "./UpdateBanner";

type Tab = "notas" | "calendario" | "papelera" | "envios";
type View = "foco" | "bandas" | "recientes";

const inSection = (n: Note, f: SecFilter) =>
  f.kind === "all" ? true : f.kind === "none" ? n.sectionId === null : n.sectionId === f.id;

export default function App() {
  const [sections, setSections] = useState<Section[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [trash, setTrash] = useState<Note[]>([]);
  const [marks, setMarks] = useState<DayMark[]>([]);
  const [calDay, setCalDay] = useState(todayKey);
  const [tab, setTab] = useState<Tab>("notas");
  const [view, setView] = useState<View>(isAndroid ? "recientes" : "foco");
  const [recentTab, setRecentTab] = useState("recent");
  const [recentText, setRecentText] = useState("");
  const [secFilter, setSecFilter] = useState<SecFilter>({ kind: "all" });
  const [colorFilter, setColorFilter] = useState<Color | null>(null);
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [focusNew, setFocusNew] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** En pantallas estrechas (celular) la barra lateral es un panel que se abre con ☰. */
  const [drawer, setDrawer] = useState(false);
  const settings = useSettings();
  const weatherControl = useWeather(settings.settings, settings.ready);
  const [showSettings, setShowSettings] = useState(false);
  const settingsRef = useRef<HTMLDialogElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [searching, setSearching] = useState(false);
  useEffect(() => {
    if (searching) searchRef.current?.focus();
  }, [searching]);
  useEffect(() => {
    if (!isAndroid) return;
    const resume = () => {
      if (!document.hidden) void invoke("sync_now").catch(() => {});
    };
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    return () => {
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
    };
  }, []);
  const tabsRef = useRef<HTMLElement>(null);
  const segRef = useRef<HTMLSpanElement>(null);
  useIndicator(tabsRef, `${tab}|${isAndroid ? view : ""}`);
  useIndicator(segRef, `${tab}|${view}`);

  const onError = useCallback((e: unknown) => setError(String(e)), []);

  const reload = useCallback(async () => {
    try {
      const [s, n, t, m] = await Promise.all([
        api.listSections(),
        api.listNotes({ kind: "all" }, ""),
        api.listNotes({ kind: "trash" }, ""),
        api.listDayMarks(),
      ]);
      setSections(s);
      setNotes(n);
      setTrash(t);
      setMarks(m);
    } catch (e) {
      onError(e);
    }
  }, [onError]);

  useEffect(() => void reload(), [reload]);

  // Cambios hechos en la pestaña del borde, y notas que la pestaña pide abrir.
  useEffect(() => onChanged("main", () => void reload()), [reload]);
  useEffect(
    () =>
      onEvent<string>("open-note", (id) => {
        setSecFilter({ kind: "all" });
        setColorFilter(null);
        setQuery("");
        setSelectedId(id);
        setTab("notas");
        setView("foco");
      }),
    [],
  );

  useEffect(() => onEvent("open-settings", () => setShowSettings(true)), []);
  const openInbox = useCallback(() => {
    setShowSettings(false);
    setSearching(false);
    setDrawer(false);
    if (isAndroid) {
      setTab("notas");
      setView("recientes");
      setRecentTab("shared");
      setSecFilter({ kind: "all" });
    } else setTab("envios");
  }, []);
  useEffect(() => onEvent("open-inbox", openInbox), [openInbox]);
  useEffect(() => {
    if (!isAndroid) return;
    const check = () => {
      if (document.hidden) return;
      void invoke<{ openInbox: boolean }>("transfer_settings", { action: "takeInboxRequest" })
        .then(reply => { if (reply.openInbox) openInbox(); }).catch(() => {});
    };
    check();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [openInbox]);
  // El diálogo nativo se encarga del foco, de Esc y de dejar lo demás inactivo.
  useEffect(() => {
    const d = settingsRef.current;
    if (showSettings) d?.showModal();
    else d?.close();
  }, [showSettings]);

  const reloadAndNotify = useCallback(async () => {
    await reload();
    notifyChanged("main");
  }, [reload]);

  const q = query.trim();
  const bySection = useMemo(
    () => notes.filter((n) => matchesQuery(n, q) && (!colorFilter || n.color === colorFilter)),
    [notes, q, colorFilter],
  );
  const byColor = useMemo(() => notes.filter((n) => matchesQuery(n, q) && inSection(n, secFilter)), [notes, q, secFilter]);
  const visible = useMemo(() => bySection.filter((n) => inSection(n, secFilter)), [bySection, secFilter]);

  const selected = visible.find((n) => n.id === selectedId) ?? visible[0] ?? null;
  const position = selected ? visible.indexOf(selected) + 1 : 0;

  const onSaved = useCallback((n: Note) => {
    setNotes((ns) => sortNotes(ns.map((x) => (x.id === n.id ? n : x))));
    notifyChanged("main");
    // Si la nota abierta cambia de sección o de color, los filtros la siguen para que no desaparezca.
    setSecFilter((f) => (inSection(n, f) ? f : n.sectionId ? { kind: "section", id: n.sectionId } : { kind: "none" }));
    setColorFilter((c) => (c && c !== n.color ? null : c));
  }, []);

  const onTrashed = useCallback(
    (id: string) => {
      setNotes((ns) => ns.filter((x) => x.id !== id));
      if (isAndroid) {
        setView("recientes");
        setSelectedId(null);
      }
      notifyChanged("main");
      void api.listNotes({ kind: "trash" }, "").then(setTrash, onError);
    },
    [onError],
  );

  const openNote = (id: string) => {
    if (isAndroid) {
      setSearching(false);
      setQuery("");
    }
    setSelectedId(id);
    setTab("notas");
    setView("foco");
  };

  const newNote = useCallback(
    async (sectionId?: string | null, pinned = false, date: string | null = null) => {
      try {
        const sec = sectionId !== undefined ? sectionId : secFilter.kind === "section" ? secFilter.id : null;
        let n = await api.createNote(sec, colorFilter ?? undefined);
        if (pinned || date) n = await api.saveNote({ ...n, pinned, date });
        setNotes((ns) => sortNotes([n, ...ns]));
        notifyChanged("main");
        setQuery("");
        if (sec === null && secFilter.kind === "section") setSecFilter({ kind: "all" });
        if (sec !== null && secFilter.kind !== "all" && !(secFilter.kind === "section" && secFilter.id === sec))
          setSecFilter({ kind: "section", id: sec });
        setFocusNew(n.id);
        openNote(n.id);
      } catch (e) {
        onError(e);
      }
    },
    [secFilter, colorFilter, onError],
  );

  const showRecents = () => {
    setTab("notas");
    setView("recientes");
    setRecentTab("recent");
    setSecFilter({ kind: "all" });
    setSelectedId(null);
    setFocusNew(null);
  };

  const captureRecent = async (text: string, sectionId: string | null, pinned: boolean, date: string | null = null) => {
    try {
      const created = await api.createNote(sectionId, colorFilter ?? undefined);
      const note = await api.saveNote({ ...created, text, pinned, date });
      setNotes((ns) => sortNotes([note, ...ns.filter((item) => item.id !== note.id)]));
      notifyChanged("main");
      return true;
    } catch (e) {
      onError(e);
      return false;
    }
  };

  // ---------- Calendario ----------

  const createOn = async (date: string, text: string) => {
    const sec = secFilter.kind === "section" ? secFilter.id : null;
    if (!text) {
      await newNote(sec, false, date);
      return true;
    }
    return captureRecent(text, sec, false, date);
  };

  const moveNote = async (id: string, date: string) => {
    const n = notes.find((x) => x.id === id);
    if (!n || n.date === date) return;
    try {
      const saved = await api.saveNote({ ...n, date });
      setNotes((ns) => sortNotes(ns.map((x) => (x.id === id ? saved : x))));
      notifyChanged("main");
    } catch (e) {
      onError(e);
    }
  };

  /** Nota copiada en el calendario, para pegarla en otros días. Solo vive en la app: no pasa por el portapapeles del sistema. */
  const [calClip, setCalClip] = useState<string | null>(null);

  const copyNote = async (id: string, date: string) => {
    const n = notes.find((x) => x.id === id);
    if (!n) return;
    try {
      const created = await api.createNote(n.sectionId, n.color);
      const saved = await api.saveNote({ ...created, ...copyForDay(n, date) });
      setNotes((ns) => sortNotes([saved, ...ns.filter((x) => x.id !== saved.id)]));
      notifyChanged("main");
    } catch (e) {
      onError(e);
    }
  };

  const markDay = async (date: string, color: Color | null, label: string) => {
    try {
      if (color) {
        const m = await api.setDayMark(date, color, label);
        setMarks((ms) => [...ms.filter((x) => x.date !== date), m].sort((a, b) => a.date.localeCompare(b.date)));
      } else {
        await api.clearDayMark(date);
        setMarks((ms) => ms.filter((x) => x.date !== date));
      }
      notifyChanged("main");
    } catch (e) {
      onError(e);
    }
  };

  // ---------- Avisos ----------

  // Cada cambio en las notas (y cada hora, para avanzar la ventana) recalcula los próximos avisos.
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setClock(Date.now()), 60 * 60 * 1000);
    return () => window.clearInterval(t);
  }, []);
  const remind = settings.settings.reminders;
  useEffect(() => {
    if (!settings.ready) return;
    const t = window.setTimeout(() => {
      const sectionName = (id: string | null) => sections.find((s) => s.id === id)?.name;
      const items = !remind ? [] : upcomingReminders(notes, Date.now(), (n) => ({
        title: noteTitle(n),
        body: [n.time, sectionName(n.sectionId)].filter(Boolean).join(" · "),
      }));
      invoke("set_reminders", { items }).catch(() => {});
    }, 800);
    return () => window.clearTimeout(t);
  }, [notes, sections, clock, remind, settings.ready]);

  const exportCalendar = async () => {
    try {
      const content = buildIcs(notes, marks, (n) => {
        const [, body] = splitText(n.text);
        const items = n.checklist.map((i) => `${i.done ? "[x]" : "[ ]"} ${i.text}`);
        return { title: noteTitle(n), body: [plain(body).trim(), ...items].filter(Boolean).join("\n") };
      });
      return await invoke<string>("export_calendar", { content });
    } catch (e) {
      onError(e);
      return null;
    }
  };

  // Atajos: Ctrl+N nueva nota, Ctrl+K buscar, Alt+J / Alt+K siguiente y anterior.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (e.ctrlKey && k === ",") {
        e.preventDefault();
        setShowSettings(true);
        return;
      }
      // Con los ajustes abiertos, los atajos no actúan sobre las notas de atrás.
      if (document.querySelector("dialog[open]")) return;
      if (e.ctrlKey && !e.altKey && !e.shiftKey && k === "n") {
        e.preventDefault();
        void newNote();
      } else if (e.ctrlKey && !e.altKey && !e.shiftKey && k === "k") {
        e.preventDefault();
        if (tab === "envios") {
          document.querySelector<HTMLInputElement>(".shared-inbox input[type=search]")?.focus();
          return;
        }
        if (isAndroid) setSearching(true);
        searchRef.current?.focus();
        searchRef.current?.select();
      } else if (e.altKey && !e.ctrlKey && (k === "j" || k === "k") && visible.length > 0 && selected) {
        e.preventDefault();
        const i = visible.indexOf(selected) + (k === "j" ? 1 : -1);
        const next = visible[(i + visible.length) % visible.length];
        setSelectedId(next.id);
        setTab("notas");
        setView("foco");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [newNote, visible, selected, tab]);

  return (
    <div className={`app${isAndroid ? " mobile" : ""}${drawer ? " drawer" : ""}`}>
      <header className={searching ? "tabs searching" : "tabs"}>
        <button
          className="menu cs"
          onClick={() => setDrawer(!drawer)}
          title="Secciones y colores"
          aria-label="Menú"
          aria-expanded={drawer}
        >
          {Icon.menu(drawer)}
        </button>
        <span className="brand">
          {Icon.note}
          Very Sticky Notes
        </span>
        <nav className="tabset" ref={tabsRef} aria-label="Vistas">
          <button className={`tab cs${tab === "notas" ? " on" : ""}`} aria-label={isAndroid ? "Volver a Recientes" : "Notas"}
            onClick={() => (isAndroid ? showRecents() : setTab("notas"))}>
            {isAndroid && view === "foco" && tab === "notas" ? Icon.back : Icon.notes}
            <span className="notes-label">{isAndroid && view === "foco" && tab === "notas" ? "Volver" : "Notas"}</span> <b key={notes.length}>{notes.length}</b>
          </button>
          {!isAndroid && <button className={`tab cs icon-tab${tab === "envios" ? " on" : ""}`}
            onClick={openInbox} title="Envíos entre dispositivos" aria-label="Envíos">
            {Icon.send}<span className="lbl">Envíos</span>
          </button>}
          <button
            className={`tab cs icon-tab${tab === "calendario" ? " on" : ""}`}
            onClick={() => setTab("calendario")}
            title="Calendario"
            aria-label="Calendario"
          >
            {Icon.calendar}
            <span className="lbl">Calendario</span>
          </button>
          <button
            className={`tab cs icon-tab${tab === "papelera" ? " on" : ""}`}
            onClick={() => setTab("papelera")}
            title="Papelera"
            aria-label="Papelera"
          >
            {Icon.trash}
            <span className="lbl">Papelera</span> <b key={trash.length}>{trash.length}</b>
          </button>
        </nav>
        <span className="sp" />
        {tab === "notas" && (
          <span className="seg cs" ref={segRef}>
            <button className={`cs${view === "foco" ? " on" : ""}`} onClick={() => setView("foco")}>
              Foco
            </button>
            <button className={`cs${view === "bandas" ? " on" : ""}`} onClick={() => setView("bandas")}>
              Bandas
            </button>
          </span>
        )}
        {isAndroid && <button className="phone-search" aria-label={searching ? "Cerrar búsqueda" : "Buscar notas"}
          onClick={() => {
            if (searching) setQuery("");
            else if (tab !== "notas" || view !== "recientes" || recentTab === "shared") showRecents();
            setDrawer(false);
            setSearching(!searching);
          }}>{searching ? Icon.back : Icon.search}</button>}
        {tab !== "envios" && <label className="search cs">
          {Icon.search}
          <input
            ref={searchRef}
            type="search"
            placeholder={isAndroid ? "Buscar notas" : "Buscar   Ctrl K"}
            aria-label="Buscar notas"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>}
        <button className="gear cs" onClick={() => setShowSettings(true)} title="Ajustes (Ctrl+,)" aria-label="Ajustes">
          {Icon.gear}
        </button>
        <button className="new cs" onClick={() => void newNote()} title="Nota nueva (Ctrl+N)" aria-label="Nueva nota">
          {Icon.plus}
          <span className="lbl">Nota</span>
        </button>
      </header>

      <Sidebar
        sections={sections}
        bySection={bySection}
        byColor={byColor}
        secFilter={secFilter}
        colorFilter={colorFilter}
        selectedId={view === "recientes" ? null : selected?.id ?? null}
        onSecFilter={(f) => {
          setSecFilter(f);
          setTab("notas");
          if (isAndroid) {
            setRecentTab(f.kind === "section" ? f.id : f.kind === "none" ? "none" : "all");
            setView("recientes");
            setDrawer(false);
          }
        }}
        onColor={(color) => {
          setColorFilter(color);
          if (isAndroid) {
            setView("recientes");
            setDrawer(false);
          }
        }}
        onOpenNote={(id) => {
          openNote(id);
          setDrawer(false);
        }}
        onSectionsChanged={reloadAndNotify}
        onError={onError}
      />
      <div className="scrim" onClick={() => setDrawer(false)} aria-hidden />

      <dialog
        className="set-dialog"
        ref={settingsRef}
        aria-label="Ajustes"
        onClose={() => setShowSettings(false)}
        onClick={(e) => e.target === e.currentTarget && setShowSettings(false)}
      >
        {showSettings && (
          <div className="set-box">
            <header>
              {Icon.gear}
              <h2>Ajustes</h2>
              <button onClick={() => setShowSettings(false)} title="Cerrar" aria-label="Cerrar">
                {Icon.close}
              </button>
            </header>
            <SettingsPanel control={settings} weather={weatherControl} />
          </div>
        )}
      </dialog>

      <main className="main">
        <UpdateBanner />
        {error && (
          <div className="error" role="alert">
            {error}
            <button onClick={() => setError(null)} title="Cerrar" aria-label="Cerrar">
              {Icon.close}
            </button>
          </div>
        )}

        <div className="view" key={tab === "notas" ? `notas-${view}` : tab}>
        {tab === "envios" ? (
          <section className="recent-view"><div className="page"><SharedInbox /></div></section>
        ) : tab === "papelera" ? (
          <Trash notes={trash} onChanged={reloadAndNotify} onError={onError} />
        ) : tab === "calendario" ? (
          <Calendar
            day={calDay}
            onDay={setCalDay}
            notes={bySection.filter((n) => inSection(n, secFilter))}
            sections={sections}
            marks={marks}
            weather={weatherControl.weather}
            onOpenNote={openNote}
            onCreate={createOn}
            onMove={(id, date) => void moveNote(id, date)}
            onCopy={copyNote}
            clip={notes.some((n) => n.id === calClip) ? calClip : null}
            onClip={setCalClip}
            onMark={markDay}
            onExport={isAndroid ? undefined : exportCalendar}
          />
        ) : view === "recientes" ? (
          <RecentNotes
            notes={bySection}
            sections={sections}
            tab={recentTab}
            text={recentText}
            onText={setRecentText}
            onTab={(key) => {
              setRecentTab(key);
              setSecFilter(sections.some((section) => section.id === key) ? { kind: "section", id: key } : key === "none" ? { kind: "none" } : { kind: "all" });
            }}
            onOpenNote={openNote}
            onNewNote={newNote}
            onCapture={captureRecent}
          />
        ) : view === "bandas" ? (
          <Bands sections={sections} notes={bySection} onOpenNote={openNote} onNewIn={(s) => void newNote(s)} />
        ) : selected ? (
          <NoteEditor
            key={selected.id}
            note={selected}
            notes={notes}
            onOpenNote={(id) => {
              // La nota enlazada puede estar fuera de los filtros actuales.
              setSecFilter({ kind: "all" });
              setColorFilter(null);
              setQuery("");
              openNote(id);
            }}
            sections={sections}
            position={position}
            total={visible.length}
            autoFocus={selected.id === focusNew}
            onSaved={onSaved}
            onTrashed={onTrashed}
            onError={onError}
          />
        ) : (
          <p className="empty">
            {q || colorFilter
              ? "Ninguna nota coincide con el filtro."
              : "No hay notas aquí todavía. Crea una con Ctrl+N o con el botón + Nota."}
          </p>
        )}
        </div>
      </main>
    </div>
  );
}
