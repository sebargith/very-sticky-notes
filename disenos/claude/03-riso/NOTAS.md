# 03 — Riso

**Idea:** un fanzine o afiche impreso en risógrafo. Tintas planas que se superponen (fucsia, amarillo, azul…), papel con grano, tramas de puntos y un leve error de registro: cada bloque de color tiene su contorno corrido un par de píxeles.

- **Notas** = bloques de tinta con trama de puntos; las **fijadas** van en tinta sólida y se agrupan arriba con el rótulo "Fijadas".
- **Primera línea** de cada nota en mayúsculas condensadas como titular; el resto en texto normal.
- **Secciones** = índice numerado tipo revista (00 Todas, 01 Trabajo…), con la activa resaltada en amarillo.
- **Bordes** de 3 px en tinta azul-negra; nada redondeado, nada de sombras.
- **Pestaña del borde** = una tira amarilla con el número grande y su "sombra" fucsia corrida; desplegada es una página de fanzine.
- **Tipografía:** Bahnschrift Condensed (Windows) para titulares e índice; Bahnschrift normal para el texto. Alternativa libre a empaquetar: Space Grotesk o Archivo Narrow (OFL).
- **Paleta:** papel #f2ede2, tinta #1d1b3a y las 6 tintas risográficas (amarillo #ffe100, fucsia #ff48b0, azul #3a8de0, verde #00a95c, naranja #ff6c2f, morado #765ba7). Las superposiciones usan `mix-blend-mode: multiply`.
- **Tema oscuro:** papel negro azulado, tintas al 80% y fusión en `screen` en vez de `multiply`.
- **Riesgo:** es la más llamativa; puede cansar en uso diario. Se puede bajar el volumen usando tramas más finas y titulares en caja baja.
