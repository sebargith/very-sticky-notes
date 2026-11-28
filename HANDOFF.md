# Relevo — Very Sticky Notes
Actualizado: 2026-11-27 por Claude
Referencia: rama `main`, último commit en origin/main (ver `git log`); sin commit: ninguno

## Objetivo actual
App de sticky notes privada, sin servidor, con sincronización P2P entre el PC (Windows) y el celular (Android). Fase actual: MVP local en el PC (hecho lo básico); siguiente, la pestaña en el borde.

## Estado comprobado
- Tauri 2 + React 19 + TypeScript + Vite; identificador `dev.sebargith.verystickynotes`.
- **MVP local funcionando:**
  - Rust: `src-tauri/src/model.rs` (Note, Section, ChecklistItem, Scope), `store.rs` (rusqlite `bundled`, migraciones con `user_version`, papelera de 30 días que se purga al iniciar), `lib.rs` (10 comandos Tauri).
  - UI: `src/api.ts` (tipos + invoke), `src/App.tsx` (barra lateral de secciones, búsqueda, Ctrl+N / Ctrl+K), `src/NoteCard.tsx` (guardado automático a 400 ms, checklist, colores, fijar, mover, papelera).
  - Base real en `%APPDATA%\dev.sebargith.verystickynotes\notes.db` (sin cifrar por ahora).
- `cargo test --lib`: 8 pruebas OK. `npm run build` OK. `npm run tauri dev` abre la ventana y crea la base.
- Interfaz probada en el navegador con backend simulado (crear sección/nota, checklist, color, fijar, buscar con ñ/acentos, papelera, restaurar).
- No está instalado `clippy` ni `gh`.

## Decisiones vigentes
- **Ningún agente accede al contenido del usuario** (regla absoluta en `AGENTS.md`): no abrir la base real, no capturar la app de uso real, probar solo con datos inventados. `npm run tauri dev` usa `…\dev.sebargith.verystickynotes\dev\notes.db`; release usa `notes.db`. `.claude/settings.json` bloquea a Claude la lectura de esos directorios y de `*.db`.
- **Privacidad es el pilar:** nada de Google ni Microsoft, sin servidor, sin telemetría, cifrado de extremo a extremo. El repo nunca contiene notas, llaves ni bases de datos.
- **Commits progresivos y pequeños, con push a GitHub** (pedido del usuario 2026-11-27). Autoría solo del usuario; **nunca** `Co-Authored-By` ni atribución a una IA.
- MVP usa `rusqlite` sin cifrar; SQLCipher y CRDT llegan después y solo afectan a `store.rs`.
- Orden de notas: fijadas primero y luego por creación (no por edición, para que no salten al escribir). Búsqueda filtrada en Rust con `to_lowercase` (FTS5 más adelante).
- El usuario descartó la documentación de arquitectura estilo ingeniería de software; no rehacerla salvo que la pida.
- Diseño completo: `docs/DISENO.md`.

## Incompleto / problemas / validaciones pendientes
- [por verificar] Uso real en la ventana de Tauri por el usuario (solo se probó la UI con mock y el arranque real).
- Por decidir: Loro vs Automerge.
- [por verificar] Android: no se ha corrido `tauri android init`.
- `.ai/` está en `.gitignore`.

## Próxima acción
**Rediseño visual:** al usuario no le gusta el diseño actual (muy genérico, "de IA"). Se creó `disenos/` con un brief común (`README.md`), un prompt para ChatGPT y Gemini (`PROMPT.md`) y 3 propuestas de Claude (corcho, libreta, riso). Esperar a que el usuario reúna propuestas de las otras IA y elija; luego aplicar el diseño a `src/`.
Después, Fase 2: pestaña en el borde (ventana sin bordes, siempre encima, hover, chincheta, ocultar en pantalla completa), atajo global y bandeja del sistema.

## Archivos relevantes
`docs/DISENO.md`, `AGENTS.md`, `src-tauri/src/{lib,model,store}.rs`, `src/{App,NoteCard}.tsx`, `src/api.ts`, `src/App.css`, `src-tauri/tauri.conf.json`.
Registro de chats: `D:\very-sticky-notes\.ai\chats\INDEX.md`
