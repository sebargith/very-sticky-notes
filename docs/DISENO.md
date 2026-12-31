# Diseño — Very Sticky Notes

Documento de referencia con las decisiones de producto y arquitectura. `HANDOFF.md` resume el estado y apunta aquí.

## 1. Qué es

App de notas adhesivas, recordatorios y planes, organizada por **secciones / temas / proyectos**, siempre a mano en el PC (Windows) y en el celular (Android), con sincronización automática entre los dispositivos del usuario.

## 2. Principios (no negociables)

- **Privacidad:** los servicios externos se evalúan por los datos que reciben, independientemente del proveedor. Las notas, recordatorios, archivos personales, respaldos, identificadores privados y secretos permanecen en los dispositivos del usuario. Sin telemetría, analítica ni informes de fallos externos.
- **Distribución pública:** se permite usar GitHub Releases para ofrecer instaladores y manifiestos firmados. Al descargar por HTTPS el proveedor recibe la IP y los metadatos normales de la petición. La app no incluye credenciales de GitHub ni adjunta datos del usuario. La firma se genera localmente.
- **Clima opcional:** apagado de fábrica. Consulta Open-Meteo con una ciudad elegida a mano y coordenadas redondeadas a ~1 km. Nunca usa la ubicación del dispositivo ni envía nada de las notas.
- **Tampoco los agentes de IA** que desarrollan la app pueden leer el contenido del usuario: no abren la base real, no capturan la app de uso real y prueban con datos inventados en una base de desarrollo separada.
- **Sin servidor de datos personales:** sincronización y transferencia de archivos directas entre los dispositivos del usuario.
- **Local-first:** cada dispositivo tiene todos los datos y funciona 100% sin conexión.
- **Cifrado de extremo a extremo:** en tránsito y en disco.
- **Open source (GPL-3.0-or-later):** el repo solo contiene código; nunca notas, llaves ni bases de datos (ver `.gitignore`).
- **Captura en menos de 3 segundos** desde que se le ocurre algo al usuario.

Límites aceptados: el sistema operativo (Windows y Android) ve las notas descifradas en pantalla. En Windows, Tauri usa WebView2 (componente local de Windows; la app no le envía datos a nadie).

## 3. Acceso rápido

### PC (Windows)

**Actualizar la copia local de Windows** con `npm run ejecutable`. Este comando compila el ejecutable autónomo con el perfil de datos local habitual, verifica la copia y sustituye `Very Sticky Notes.exe`. Si la app estaba abierta, le pide salir y la vuelve a iniciar en la bandeja. Si estaba cerrada, la deja cerrada. Conserva el binario anterior en `Very Sticky Notes.previous.exe` para recuperarse de un fallo de arranque.

Desde la 0.1.15 cada ventana comunica si tiene trabajo pendiente mediante un contador y un indicador, sin enviar texto. La app espera hasta dos minutos para que termine el guardado, no haya ventanas activas ni transferencias en curso y pueda salir. Si sigue ocupada, la publicación se cancela y conserva la versión en uso. Para versiones anteriores se solicita el cierre normal del proceso mediante el Administrador de reinicio de Windows. El publicador no fuerza el cierre ni modifica los datos de la app.
- **Pestaña en el borde:** ventana sin bordes, transparente, siempre encima, fuera de la barra de tareas.
  - Plegada: pestaña de 92 × 28 px arriba, a la izquierda, al centro o a la derecha, con un número a elegir (fijadas, para hoy o ninguno) y un punto si algo vence hoy.
  - Desplegada: fecha y cuántas hay para hoy, buscador en todas las notas, secciones, ajustes y captura. Desde cada ficha se fija, se manda a la papelera (con «Deshacer») y se marcan los ítems de la lista sin abrirla. Esc retrocede un paso a la vez.
  - Se despliega al pasar el mouse (después de ~150 ms) y se pliega al salir (después de ~400 ms). Botón de chincheta para fijarla abierta.
  - Pasar el mouse no roba el foco; solo toma el teclado al hacer clic. Al plegarse devuelve el foco a la app anterior.
  - Se arrastra por el borde y queda pegada al lado o esquina que se elija. Evitar la esquina inferior derecha ("mostrar escritorio").
  - **Se oculta en pantalla completa:** `SHQueryUserNotificationState` y, como respaldo, comparar el rectángulo de la ventana activa (`GetForegroundWindow`) con el monitor. Con varios monitores, solo se oculta si la pantalla completa está en el monitor de la pestaña. Vuelve a aparecer al salir.
- **Atajo global** (por ejemplo `Ctrl+Shift+Space`) para captura rápida o para desplegar la pestaña.
- Ícono en la bandeja del sistema, inicio automático con Windows y buscador `Ctrl+K`.
- **Inicio con Windows:** la versión instalada se activa sola la primera vez y se puede quitar desde la bandeja («Iniciar con Windows») o desde Ajustes; si se quita, no vuelve a activarse. Al iniciar con la sesión arranca discreta: solo la bandeja y la pestaña del borde, sin abrir la ventana. Una sola instancia: abrirla de nuevo muestra la ventana que ya está corriendo.
- **Ajustes** (engranaje, `Ctrl+,` o bandeja): inicio con Windows, abrir siempre minimizada, posición, tamaño, forma de desplegar, vista inicial y número de la pestaña, ocultar en pantalla completa, tema claro, oscuro o del sistema, avisos y atajo global. Son de cada dispositivo: se guardan en `ajustes.json`, no se sincronizan y no contienen notas. En Android solo aparecen tema y avisos.
- **Notas sueltas en el escritorio:** cualquier nota se puede sacar del panel a su propia ventana, siempre encima, que se mueve por la franja de color y cambia de tamaño. Las herramientas solo aparecen al usarla. Al reiniciar vuelven a su sitio: `flotantes.json` guarda identificadores y posiciones, nunca contenido. Se esconden con la pantalla completa de su monitor. Cerrarla no borra la nota.
- **Clima** (si se activa en Ajustes): temperatura actual junto a la fecha en la pestaña y, en el calendario, el pronóstico de 7 días. Una consulta por hora entre las dos ventanas; sin internet muestra el último dato con su hora y, pasadas 24 h, lo oculta de la pestaña.
- Plugins de Tauri útiles: `global-shortcut`, `autostart`, `positioner`, `window-state`. Llamadas a Win32 con el crate `windows`.

### Android
- **Burbuja flotante** en el borde (permiso "mostrar sobre otras apps" o API de Bubbles): **a probar**. Si al usuario no le gusta, queda como opción en ajustes. Se oculta en pantalla completa.
- Botón en ajustes rápidos (Quick Settings tile), widget en la pantalla de inicio, accesos directos del ícono y compartir con la app.
- **Captura sin desbloquear:** se puede agregar una nota sin PIN, pero para verlas hay que desbloquear (PIN o huella, con tiempo de bloqueo configurable).
- Los widgets y el botón de ajustes rápidos requieren código nativo pequeño en Kotlin (plugin de Tauri).

## 4. Sincronización P2P

### Identidad y emparejamiento
- Cada dispositivo genera un par de llaves Ed25519 (su identidad; en Iroh es el NodeId).
- El primer dispositivo genera la **llave de la bóveda** (256 bits aleatorios) que cifra todas las notas.
- Para emparejar: el PC muestra un QR con su NodeId y un secreto de un solo uso. El celular lo escanea, ambos muestran un **código de 6 dígitos** para comparar, y el PC entrega la llave de la bóveda y la lista de dispositivos de confianza.
- Solo se aceptan conexiones de dispositivos de esa lista.
- **Revocar un dispositivo** = quitarlo de la lista y rotar la llave de la bóveda (la nueva solo llega a los que quedan).

### Transporte (Iroh)
1. Red local: descubrimiento por mDNS y conexión directa.
2. Internet: descubrimiento por DHT (pkarr sobre Mainline) y conexión directa atravesando los routers (hole punching).
3. Último recurso: relay público, que solo ve QUIC cifrado. Más adelante se puede autoalojar uno (opcional).

### Datos y fusión (CRDT)
- Un documento CRDT por nota (**Loro o Automerge, por decidir**). Secciones también como documentos.
- Texto: fusión letra a letra. Propiedades (color, sección, fijada, recordatorio): el último cambio gana, propiedad por propiedad.
- Checklists como lista movible (agregar, marcar y reordenar en ambos lados).
- Editar le gana a borrar (si hay conflicto, la nota se recupera). Papelera de 30 días con marcas de borrado.
- Historial de versiones por nota (sale de los CRDT).
- IDs con UUIDv7.

### Protocolo
1. Al conectar: se verifica que el par esté en la lista de confianza.
2. Se intercambian vectores de versión y se envían solo los cambios faltantes.
3. Modo en vivo: la conexión queda abierta y cada cambio local se envía en menos de 1 s (agrupando pulsaciones de ~300 ms).
4. Doble cifrado: QUIC/TLS de Iroh más cada cambio cifrado con la llave de la bóveda (XChaCha20-Poly1305, libsodium o equivalente auditado).

### Almacenamiento local
- SQLite + SQLCipher con los documentos CRDT y una tabla derivada con FTS5 para la búsqueda.
- La llave se guarda en Android Keystore o en el almacén seguro de Windows y se desbloquea con PIN o huella.

### Android en segundo plano
- Modo **"siempre sincronizado"** (por defecto): servicio en primer plano con notificación fija, que también puede mostrar las tareas del día. Pedir la exclusión de la optimización de batería.
- Modo **"ahorro"**: sincroniza al abrir la app y cada ~15 min (WorkManager).
- El PC, siempre en la bandeja del sistema, actúa como punto de encuentro natural.

### Actualizaciones Android (desde 0.1.12)

Al abrir la app o volver a ella tras una hora, Android busca un manifiesto firmado en la red local. Si el PC no ofrece una versión nueva, consulta el manifiesto público de la última versión de GitHub Releases. En Ajustes se puede buscar manualmente o activar «Usar solo mi PC» para excluir las consultas externas. La descarga del APK empieza al tocar «Actualizar». El instalador del sistema puede solicitar confirmación.

Para publicar, ejecutar `node scripts/publicar-android.mjs x.y.z` con las llaves locales y la app del PC abierta. Después de registrar y subir esa versión a main, ejecutar `node scripts/publicar-release.mjs`. El script obtiene solo el manifiesto y el APK del servidor local, verifica la firma y el SHA-256, y publica los dos archivos en la etiqueta `android-vx.y.z`. Comprobar la descarga pública con `node scripts/publicar-release.mjs --verificar-publicacion`. GitHub recibe únicamente artefactos públicos. La autenticación del publicador se gestiona en el PC. La app solo usa descargas públicas HTTPS y comprueba versión, firma, tamaño y SHA-256 antes de instalar.

### Transferencias de archivos por red local (0.1.11)

- En Windows 11 x64, «Enviar a mi celular» se integra en el menú principal del Explorador mediante `IExplorerCommand`. Si Windows agrupa el comando, se puede fijar en «Personalizar menú → Extensiones de aplicaciones → Very Sticky Notes» en las versiones que ofrecen ese ajuste. El ejecutable también registra la opción clásica en «Mostrar más opciones».
- La extensión entrega las rutas de los archivos y carpetas seleccionados a `Very Sticky Notes.exe --send-phone` sin pasar por un intérprete de comandos. La app se ocupa de la cola y de la transferencia. Si ya está abierta, la segunda instancia entrega los argumentos a la primera.
- Para registrar la extensión local, generar primero el ejecutable y ejecutar `npm run menu:windows` con las herramientas de C++ de Visual Studio, el SDK de Windows y el modo de desarrollador ya habilitado. El registro es por usuario. `npm run ejecutable` mantiene la extensión si está instalada en esta copia. Al cambiar el código de la extensión, incrementar `Identity.Version` en `windows-menu/AppxManifest.xml` para instalar los binarios en otra carpeta bajo `.vsn-menu`. Para quitar el registro moderno, ejecutar `npm run menu:windows -- -Remove`.
- La pestaña acepta texto, URL, imágenes y archivos desde el WebView. Los archivos comunes soltados como nota se copian a Adjuntos en el PC y la nota conserva su ruta local.
- En Android, la recepción empieza al vincular el PC y se habilita también al actualizar si ya hay un vínculo. En Ajustes → Transferencias locales se puede pausar, reanudar o elegir la carpeta de destino. «Enviar a mi PC» acepta los URI de Compartir. Para un árbol entero usar «Elegir carpeta» en Ajustes. Las autorizaciones de Compartir son temporales, por eso el servicio copia primero a almacenamiento privado. Debe haber espacio para la copia y para la exportación. Desde Android 10 se usa Descargas por defecto, en versiones anteriores la carpeta de descargas de la app.
- El servicio connectedDevice comprueba el vínculo en Rust y se intenta iniciar al vincular, al volver al primer plano, al arrancar el sistema y al actualizar la app. Respeta la pausa explícita, incluso de versiones anteriores. Mantiene una notificación de servicio. El permiso para mostrar avisos es opcional. En Android 17 y posteriores se requiere acceso a la red local. Puede recibir con pantalla apagada si el sistema mantiene el servicio y la red disponibles. La detención forzada, el ahorro de energía y la falta de permisos pueden aplazar las copias. No requiere root. Este servicio transporta archivos independientemente de los ciclos de sincronización de notas.
- Se reutilizan el descubrimiento UDP, TCP 47822 y el vínculo de la bóveda. VSN1F negocia sesiones independientes con HKDF y XChaCha20-Poly1305. Cada oferta tiene un UUID, ruta relativa, tamaño de 64 bits y tipo. Ambos extremos verifican el archivo completo con SHA-256, incluidos los bytes recuperados. La cola conserva trabajos hasta recibir el acuse de almacenamiento verificado. En Android la exportación desde el buzón privado a la carpeta elegida se reintenta por separado.
- Los bloques son de 512 KiB. No se carga el archivo completo en memoria. En el Explorador se conserva la referencia al original mientras hay trabajo pendiente, por lo que debe seguir accesible y sin cambios. Se excluyen enlaces y rutas inseguras. La recepción evita sobrescribir archivos existentes. Un destino SAF debe permitir escritura y creación de subcarpetas para conservar la estructura.

### Envíos entre dispositivos (0.1.16)

«Envíos» está junto a «Recientes» en el panel del borde y en Android. La ventana grande y el menú de la bandeja de Windows también tienen acceso directo. Cada selección crea una entrada con fecha, dirección y estado. Se puede buscar, copiar el texto, ampliar imágenes y guardar adjuntos en la carpeta de transferencias. El borrado se limita al dispositivo actual. Los adjuntos se exportan solo al pulsar «Guardar». Los archivos enviados sin texto desde el Explorador o Compartir de Android siguen el flujo habitual.

- **Android.** Seleccionar texto → «Enviar a mi PC» o Compartir → «Enviar a mi PC». La actividad recibe `PROCESS_TEXT`, `SEND` y `SEND_MULTIPLE`. No sustituye la selección en el editor original. La notificación de entrada abre Envíos y oculta el contenido.
- **Windows.** En la app se puede seleccionar texto y usar el menú contextual. También se puede arrastrar texto a «Enviar a mi celular» en la pestaña del borde o pulsar Ctrl + Alt + Enter en programas compatibles. El atajo consulta únicamente la selección del control activo, comprueba que mantenga el foco y que descarte ser un campo de contraseña. Se desactiva en Ajustes → Atajos globales.
- **Navegadores en Windows.** Ejecutar `npm run menu:texto` para registrar el ejecutable local como receptor de mensajes nativos. En la página de extensiones de Brave, Chrome o Edge, activar el modo de desarrollador y cargar la carpeta `windows-text/extension` como extensión descomprimida. En Firefox se puede probar temporalmente con `windows-text/build/firefox/manifest.json`. Al elegir «Enviar a mi celular» se transmite al ejecutable únicamente la selección. La marca ✓ indica que quedó en cola. Para retirar el receptor, ejecutar `npm run menu:texto -- -Remove` y quitar la extensión del navegador.

La bandeja vive en el almacenamiento privado de la aplicación, separada de las notas y de la carpeta de descarga. Cada mensaje usa un solo trabajo reanudable de VSN1F. Los pares negocian esta capacidad antes del envío para que las versiones anteriores solo reciban archivos ordinarios. La app cifra el texto, los nombres y los adjuntos con RustCrypto STREAM y XChaCha20-Poly1305, con una clave por mensaje derivada de la bóveda mediante HKDF. Los adjuntos se preparan temporalmente en el área privada del dispositivo. Las vistas previas se limitan a imágenes PNG, JPEG, GIF o WebP reconocidas por su firma y de hasta 16 MiB. Los demás archivos conservan el nombre y el tamaño y se pueden guardar completos. La app no vigila el portapapeles.

### Confirmación y enlaces multimedia (0.1.17)

Android confirma «El PC recibió el envío» cuando Windows verifica y guarda el contenido y devuelve el acuse autenticado. Los archivos de un lote se agrupan en un único aviso. Si se corta la conexión, el aviso distingue lo que ya llegó de lo pendiente. La confirmación corresponde a la entrega, sin depender de que el navegador termine de cargar una página.

Con ambos equipos actualizados, usar **Compartir → Enviar a mi PC** en un reel de Instagram, un vídeo de YouTube, TikTok u otro servicio compatible. Windows abre el enlace recibido en el navegador predeterminado y conserva el mensaje original en Envíos. Si el PC estaba desconectado, se abre al entregar el envío pendiente. Los reintentos del mismo envío no vuelven a abrir la pestaña.

Solo se reconocen envíos individuales sin adjuntos con una única URL HTTPS de contenido compatible o con extensión multimedia admitida. Windows valida el destino tras autenticar el envío. La selección de texto, el compositor de Envíos, las notas, los pies de foto y los mensajes anteriores siguen sin abrir enlaces automáticamente. La aplicación no consulta servicios de previsualización. Al abrir la página, el navegador contacta con el sitio de destino y puede enviar la IP pública, la ruta, los parámetros de la URL y las cookies de esa sesión.

### Recordatorios
- Viajan como un dato de la nota. Cada dispositivo programa su notificación local; al marcar hecho en uno, el otro la cancela al sincronizar.
- Ajuste: que suenen en todos los dispositivos, solo en el celular o solo en el PC.

### Calendario
- Una nota puede tener **fecha** (`AAAA-MM-DD`, día local sin zona horaria), **hora** opcional (`HH:MM`) y **repetición** (cada semana, mes o año, desde su fecha). El 31 cae el último día en los meses cortos y el 29 de febrero, el 28 en años no bisiestos.
- **Días marcados**: un color y una etiqueta corta por día (feriado, viaje…), en la raíz `days` de la réplica; el último cambio gana.
- Vista mensual (lunes primero) con las notas de cada día, arrastrar una nota a otro día, captura por día, notas **atrasadas** (fecha pasada con ítems sin marcar) y **próximamente**. En el panel del borde y en el celular, pestaña **Agenda** con lo que viene; lo anotado ahí queda para hoy.
- Una versión anterior de la app ignora fecha, hora y repetición y no las borra al editar la nota.
- **Avisos:** cada nota con hora avisa a esa hora con una notificación del sistema (las repetidas, cada vez). La interfaz calcula los próximos (60 días, máximo 64) y el núcleo los entrega: en el PC un reloj los revisa cada 15 s mientras la app está en la bandeja; en Android se programan en el sistema y suenan aunque la app esté cerrada (se recalculan al abrirla y al sincronizar). Una nota sin repetición con su lista completa no avisa. Tocar el aviso abre la nota.
- **Copiar y pegar entre días:** el botón de copiar de una nota (o Ctrl+C sobre ella) la deja lista para pegarla en uno o varios días: botón «Pegar» en cada casilla, «Pegar en este día» en el panel o Ctrl+V; Esc suelta la copia. Arrastrar con Ctrl (o Alt) copia en vez de mover. La copia lleva texto, color, sección y hora, con la lista sin marcar y sin repetición. No pasa por el portapapeles del sistema, para que el texto no salga de la app (Windows puede sincronizar ese portapapeles en la nube).
- **Exportar .ics** (PC): las notas con fecha y los días marcados, con horas sin zona horaria y reglas de repetición equivalentes; se guarda en Descargas.

### Texto con formato y enlaces
- La nota se guarda como texto simple con marcas ligeras: `**negrita**`, `*cursiva*`, `- ` para viñetas y direcciones web. Se ve con formato al leer y con las marcas al editar, así la fusión letra a letra no cambia y una versión anterior muestra el mismo texto.
- **Enlaces entre notas:** al escribir `[[` aparece un buscador de notas. Se guarda `[[Título|final del identificador]]`, de modo que el enlace sigue funcionando si la otra nota cambia de título.

### Imágenes
- Se pegan (Ctrl+V), se arrastran o se eligen de un archivo. Antes de guardarse se reducen a 2000 px como máximo y se vuelven a codificar, lo que quita la ubicación y demás metadatos de la foto; los PNG pequeños y los GIF se guardan tal cual.
- Cada imagen se guarda una vez en SQLite, identificada por su SHA-256; la nota solo lleva la referencia, su tamaño y su orden. Las que ya no usa ninguna nota se borran al abrir la app, pasado un día.
- **Sincronización:** viajan después de las notas, por una conexión cifrada aparte y por tandas. Al recibirlas se comprueba su huella. Una versión anterior sigue sincronizando las notas y no pierde las referencias.

### Movimiento e íconos
- Lenguaje de papel: las fichas **se posan** una tras otra (una leve inclinación que se asienta), una nota que va a la papelera **se despega**, la raya de color del título **se dibuja** y el tachado de la lista corre sobre el texto.
- Las pestañas activas llevan una pastilla que **se desliza** entre ellas; el mes del calendario entra por el lado hacia el que se avanza; el panel del borde sube desde su esquina y baja antes de plegarse; en él, la nota entra desde la derecha y la lista vuelve desde la izquierda.
- Mismas curvas y duraciones en toda la app (`src/motion.css`). Con "reducir movimiento" del sistema, nada se anima y las salidas no esperan.
- Íconos propios (`src/icons.tsx`): trazo de 1,5 en cuadrícula de 16 con un relleno tenue; algunas piezas se mueven (la tapa de la papelera, el arco del candado, la campana, el menú que se vuelve equis).

### Interfaz de sincronización
- Indicador de estado ("Sincronizado con PC · hace 10 s" / "3 cambios esperando").
- Pantalla de dispositivos con la última conexión de cada uno y el botón para revocar.
- Exportar un respaldo cifrado.

### Limitación conocida
Sin servidor no hay un lugar donde los cambios esperen: dos dispositivos solo se sincronizan cuando están en línea al mismo tiempo.

## 5. Funcionalidades futuras (todas locales)
Notas de voz (whisper.cpp), OCR (Tesseract), IA local (Ollama) para clasificar en secciones, extraer tareas y resumir, vista kanban, importar .ics, aviso configurable antes de la hora, fechas en lenguaje natural ("mañana a las 9").

Descartado por privacidad: integración con Google Calendar, bot de Telegram, IA en la nube, compartir con otras personas.

## 6. Hoja de ruta
1. MVP local en el PC: modelo de notas y secciones, interfaz básica, persistencia.
2. Pestaña en el borde (hover, chincheta, ocultar en pantalla completa) + atajo global + bandeja del sistema.
3. Sincronización entre dos instancias en el mismo PC (probar los CRDT).
4. App Android (`npm run tauri android init`) + emparejamiento por QR + sincronización por WiFi.
5. Sincronización por internet, servicio en segundo plano y burbuja opcional.
