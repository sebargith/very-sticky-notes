# Prompt para pedir propuestas a otra IA

Copia el bloque de abajo en ChatGPT, Gemini u otra IA.

- **Si la IA tiene acceso a este repositorio** (Codex, Gemini CLI, etc.), basta con el bloque; ella leerá `disenos/README.md`.
- **Si es un chat web sin acceso al repo**, pega también el contenido completo de `disenos/README.md` debajo del bloque, y guarda tú los archivos que te devuelva en `disenos/<autor>/<nn>-<nombre>/`.

Cambia `<autor>` por `chatgpt` o `gemini`.

---

```text
Eres diseñador/a de interfaces. Te pido 2 o 3 propuestas visuales, muy distintas entre sí,
para "Very Sticky Notes", una app de notas adhesivas privada (Windows y Android, hecha con
Tauri + React, sin servidor y sin nube).

Todo el contexto, las reglas y el contenido de ejemplo están en `disenos/README.md`
(si no puedes leerlo, va pegado al final de este mensaje). Léelo completo antes de empezar.

Lo más importante:
- El diseño actual se ve genérico, "hecho por IA". Queremos personalidad: cada propuesta
  debe partir de una idea clara (un material, una época, una tradición gráfica, una metáfora),
  no de "limpio y moderno".
- Mira las propuestas que ya existen en `disenos/claude/` (si tienes acceso) y NO repitas
  sus ideas (corcho, cuaderno rayado, risografía).
- Entrega por cada propuesta una carpeta `disenos/<autor>/<nn>-<nombre-corto>/` con:
    - `index.html`: maqueta estática en un solo archivo, CSS dentro, sin recursos externos
      (sin Google Fonts, CDNs ni imágenes remotas), sin emojis, textos en español.
      Debe mostrar la ventana principal (~1100×700) con el contenido de ejemplo y la pestaña
      del borde plegada y desplegada.
    - `NOTAS.md`: el concepto en 5–15 líneas (idea, paleta, tipografía, qué la hace distinta,
      cómo sería en tema oscuro).
- Agrega una fila por propuesta en la tabla "Propuestas actuales" de `disenos/README.md`.
- No modifiques nada fuera de `disenos/`.
```
