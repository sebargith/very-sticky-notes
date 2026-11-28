# Propuestas de diseño — Very Sticky Notes

Carpeta para comparar direcciones visuales de la app. Aquí proponen diseños **Claude, ChatGPT y Gemini** (y el usuario). El usuario elige una dirección (o mezcla) y después se implementa en `src/`.

> Si eres una IA y te pidieron proponer diseños: lee este archivo completo antes de empezar.

## 1. Qué es la app

**Very Sticky Notes** es una app de notas adhesivas, recordatorios y listas, organizada por **secciones** (temas o proyectos). Corre en **Windows** y **Android** y se sincroniza entre los dispositivos del usuario **sin servidor** (P2P, cifrado de extremo a extremo). Privacidad total: sin cuentas, sin nube, sin Google ni Microsoft, sin telemetría.

Es una herramienta personal de uso diario: se abre decenas de veces al día, muchas veces solo para anotar algo en menos de 3 segundos.

Stack: Tauri 2 (ventana nativa con WebView) + React + TypeScript. El diseño final será HTML + CSS.

## 2. Qué existe hoy (MVP)

- Barra lateral: "Todas", "Sin sección", lista de secciones (crear, renombrar, borrar) y "Papelera".
- Barra superior: búsqueda (`Ctrl+K`) y botón "+ Nota" (`Ctrl+N`).
- Cuadrícula de notas. Cada nota tiene: **texto libre**, **checklist** opcional (ítems marcables), **color** (6: amarillo, rosa, azul, verde, naranja, morado), **fijada** (arriba de todo), **sección** y acción de mandar a la papelera.
- Papelera: restaurar o borrar para siempre; se vacía sola a los 30 días.
- Guardado automático (no hay botón "guardar").

**Problema:** el diseño actual se ve genérico, "hecho por IA" (tarjetas pastel redondeadas con sombra, barra lateral gris, emojis como íconos, tipografía de sistema). Queremos algo con **personalidad propia**.

## 3. Qué falta diseñar (además de la ventana principal)

- **Pestaña en el borde de la pantalla (PC).** Plegada: una franja de ~14 × 64 px pegada al borde, con el color de la nota y un número de pendientes del día. Al pasar el mouse se despliega un panel (~360 × 520 px) con las notas para leer o anotar algo rápido; se pliega al salir. Tiene una chincheta para dejarla abierta. Siempre encima de otras ventanas.
- **Captura rápida:** un atajo global abre un campo para escribir una nota y guardarla con Enter.
- **Android** (más adelante): lista de notas en pantalla de celular, burbuja flotante opcional, widget.

## 4. Qué entregar

Cada propuesta va en su propia carpeta:

```
disenos/<autor>/<nn>-<nombre-corto>/
    index.html     maqueta estática, autocontenida (abre con doble clic)
    NOTAS.md       la idea en 5–15 líneas: concepto, paleta, tipografía, qué la hace distinta
```

`<autor>` = `claude`, `chatgpt`, `gemini` o `usuario`. Ejemplo: `disenos/gemini/01-origami/index.html`.

Cada `index.html` debe mostrar, como mínimo:

1. **La ventana principal** (~1100 × 700 px) con las secciones, la búsqueda y las notas de ejemplo de la §6, incluyendo una nota fijada, una con checklist y una de cada color al menos una vez si el diseño usa colores.
2. **La pestaña del borde**, plegada y desplegada.
3. Si quieres, un **estado vacío**, la papelera o la versión de celular.

Reglas técnicas de la maqueta:

- **Un solo archivo HTML** con el CSS dentro (`<style>`). JavaScript solo si aporta (hover, marcar ítems); no hace falta que funcione de verdad.
- **Sin recursos externos**: nada de Google Fonts, CDNs, imágenes remotas ni analítica (la app final tampoco puede cargarlos). Usa fuentes del sistema Windows (lista abajo) o dibuja con CSS/SVG en línea. Si propones una fuente libre concreta (OFL), nómbrala en `NOTAS.md`: se empaquetaría dentro de la app.
- Íconos: SVG en línea o caracteres tipográficos. **No emojis.**
- Textos de la interfaz **en español**.

Fuentes disponibles en Windows 10/11: Segoe UI (Variable), Segoe UI Semibold/Light, Bahnschrift (con anchos condensados), Cascadia Mono / Cascadia Code, Consolas, Georgia, Cambria, Constantia, Corbel, Candara, Sitka (Text, Heading, Banner…), Palatino Linotype, Book Antiqua, Ink Free (manuscrita), Segoe Print, Segoe Script, Gabriola, Franklin Gothic Medium, Trebuchet MS, Verdana.

## 5. Qué buscamos y qué evitar

Buscamos:
- **Una idea clara** detrás del diseño (una metáfora, una época, un material, una tradición gráfica), no "limpio y moderno".
- Que se sienta como **un objeto personal**, cálido, algo que da gusto abrir.
- Rapidez de lectura: se ven muchas notas de un vistazo; escribir es inmediato.
- Que funcione en tema claro y oscuro (basta con proponer uno y comentar el otro en `NOTAS.md`).

Evitar (señales de "diseño genérico de IA"):
- Degradados morado-azul, glassmorphism, brillos, neón.
- Tarjetas blancas redondeadas con sombra difusa por todas partes.
- Inter / Segoe UI por defecto sin intención; títulos en negrita gigante sin motivo.
- Emojis como íconos.
- Dashboards con métricas, gráficos o "productividad" que la app no tiene.
- Copiar el aspecto de apps conocidas (Google Keep, Notion, Apple Notes, Microsoft Sticky Notes).

## 6. Contenido de ejemplo (usar el mismo en todas las propuestas)

Secciones: **Trabajo** (3 notas), **Casa** (2), **Ideas** (2) y 1 nota sin sección.

| # | Sección | Color | Fijada | Contenido |
|---|---|---|---|---|
| 1 | Trabajo | amarillo | sí | "Entregar informe trimestral el viernes" |
| 2 | Trabajo | azul | no | "Reunión con Ñandú" + checklist: [x] Preparar agenda · [ ] Enviar correo · [ ] Reservar sala |
| 3 | Trabajo | verde | no | "Preguntar a Marta por el presupuesto de diseño" |
| 4 | Casa | rosa | sí | "Comprar:" + checklist: [ ] Pan integral · [x] Leche · [ ] Café · [ ] Pilas AA |
| 5 | Casa | naranja | no | "Llamar al gasfíter — la llave del baño gotea" |
| 6 | Ideas | morado | no | "App para registrar plantas y cuándo regarlas. ¿Con fotos?" |
| 7 | Ideas | amarillo | no | "Leer: *El infinito en un junco*" |
| 8 | (sin sección) | azul | no | "Contraseña del wifi de la oficina está en el cajón" |

Pendientes del día para la pestaña del borde: **3**.

## 7. Propuestas actuales

| Autor | Propuesta | Idea |
|---|---|---|
| claude | [`01-corcho`](claude/01-corcho/index.html) | Tablero de corcho: papel, cinta adhesiva, manuscrita |
| claude | [`02-libreta`](claude/02-libreta/index.html) | Cuaderno rayado tipográfico, pensado para teclado |
| claude | [`03-riso`](claude/03-riso/index.html) | Impresión risográfica: tintas planas, sobreimpresión |

(Al agregar una propuesta, añade su fila aquí.)
