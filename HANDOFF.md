# Relevo — Very Sticky Notes
Actualizado: 2026-11-28 por Claude
Referencia: rama `main`, **sin commits todavía**; sin commit: todo el proyecto base (ningún archivo commiteado)

## Objetivo actual
App de sticky notes privada, sin servidor, con sincronización P2P entre el PC (Windows) y el celular (Android). Siguiente fase: MVP local en el PC.

## Estado comprobado
- Proyecto base de Tauri 2 + React 19 + TypeScript + Vite (plantilla `react-ts`, npm), renombrado a `very-sticky-notes` (identificador `dev.sebargith.verystickynotes`, lib de Rust `very_sticky_notes_lib`).
- `npm install` sin vulnerabilidades, `npm run build` y `cargo build` correctos (2026-11-28).
- `git init` en `main` con el remoto `origin` = https://github.com/sebargith/very-sticky-notes (público, vacío). No se ha hecho push.
- Herramientas: git 2.47, Node 22.15, npm 10.9, Rust 1.95, VS Build Tools 2019. **No** está instalado `gh`.
- La interfaz todavía es la pantalla de ejemplo de la plantilla; no hay código propio.

## Cambios desde el último relevo
Primer relevo: proyecto creado desde cero, con LICENSE (GPL-3.0), `.gitignore` endurecido, README, `docs/DISENO.md` y `AGENTS.md`.

## Decisiones vigentes
- **Privacidad es el pilar:** nada de servicios de Google ni Microsoft, sin servidor, sin telemetría, cifrado de extremo a extremo. El repo es open source, pero nunca contiene notas, llaves ni bases de datos.
- **Commits solo cuando el usuario lo pida.** Autoría únicamente del usuario (`sebargith` con el email noreply de GitHub). **Nunca** agregar `Co-Authored-By` ni otra atribución a una IA en commits o PRs.
- El push lo hace el usuario o se hace después de que inicie sesión en GitHub (Git Credential Manager).
- Stack: Tauri 2 (Windows y Android) + núcleo Rust + Iroh (P2P) + CRDT + SQLite/SQLCipher.
- PC: pestaña en el borde, siempre encima, que se despliega con hover y se oculta en pantalla completa. Android: burbuja a probar (si no gusta, opción en ajustes).
- Detalle completo del diseño: `docs/DISENO.md`.

## Incompleto / problemas / validaciones pendientes
- Por decidir: Loro vs Automerge; persistencia con el plugin SQL de Tauri o `rusqlite` + SQLCipher en Rust.
- [por verificar] `npm run tauri dev` (abrir la ventana) no se ha probado; solo se compiló.
- [por verificar] Android: no se ha corrido `tauri android init` (faltaría Android SDK/NDK y JDK).
- `.ai/` está en `.gitignore`: el registro de chats no debe subirse al repo público.

## Próxima acción
Esperar a que el usuario pida el primer commit. Después, MVP local: modelo de nota/sección en Rust, persistencia e interfaz básica; luego la pestaña en el borde.

## Archivos relevantes
`docs/DISENO.md` (diseño completo), `AGENTS.md`, `README.md`, `src/App.tsx` (UI de plantilla), `src-tauri/src/lib.rs`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `.gitignore`.
Registro de chats: `D:\very-sticky-notes\.ai\chats\INDEX.md`
