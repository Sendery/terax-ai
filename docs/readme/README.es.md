<div align="center">
  <img src="../../public/logo.png" width="128" height="128" alt="Pi-Terax" />
  <h1>Pi-Terax</h1>

  <p><strong>Un espacio de trabajo en la terminal donde los agentes de código, los diagramas y tus herramientas comparten una ventana.</strong></p>

  <p>
    <a href="https://github.com/Sendery/terax-ai/releases">Versiones</a>
    ·
    <a href="../README.md">Documentación</a>
    ·
    <a href="../agent-control.md">Control por agentes</a>
  </p>
</div>

<p align="center">
  <a href="../../README.md">English</a> |
  <strong>Español</strong>
</p>

---

> El código y la documentación actuales están en la rama [`qa`](https://github.com/Sendery/terax-ai/tree/qa); `main` conserva la base antigua del fork.

Pi-Terax es una terminal de escritorio hecha con Tauri 2, Rust y React 19. Ejecuta tus shells sobre un PTY nativo con un motor de terminal por GPU y, alrededor, añade lo que hace falta cuando trabajan varios agentes de código a la vez: un chat de IA que maneja los agentes de línea de comandos que ya tienes, un mapa en vivo de lo que hace cada agente, ejecuciones programadas de agentes, diagramas y dibujos, un lector que habla y acceso remoto desde el móvil.

Todas las funciones y todos los comandos de la paleta están disponibles también para los agentes a través del servidor MCP (`terax --mcp`) y de la extensión Pi-Terax, de modo que un agente puede manejar la aplicación igual que tú.

Pi-Terax es un fork de [Terax](https://github.com/crynta/terax-ai), de crynta. Consulta [Créditos y licencia](#créditos-y-licencia).

![Pi-Terax con una terminal dividida, el explorador de archivos, las notas de la pestaña y la barra de entrada de la IA](images/overview.png)

## Contenido

- [Agentes en la terminal](#agentes-en-la-terminal)
- [Agent Flow y el monitor de agentes](#agent-flow-y-el-monitor-de-agentes)
- [Chat de IA](#chat-de-ia)
- [Control por agentes](#control-por-agentes)
- [Diagramas GraphX](#diagramas-graphx)
- [Mermaid y PlantUML](#mermaid-y-plantuml)
- [Dibujos](#dibujos)
- [Lector con lectura en voz alta](#lector-con-lectura-en-voz-alta)
- [Control de versiones y revisión de ramas](#control-de-versiones-y-revisión-de-ramas)
- [Tareas programadas y vigilancias](#tareas-programadas-y-vigilancias)
- [Espacios, pestañas enlazadas y notas](#espacios-pestañas-enlazadas-y-notas)
- [Acceso remoto y la app Android](#acceso-remoto-y-la-app-android)
- [También incluye](#también-incluye)
- [Instalación](#instalación)
- [Compilar desde el código](#compilar-desde-el-código)

## Agentes en la terminal

Ejecuta Claude Code, Codex, Pi, Copilot CLI o Antigravity (`agy`) en cualquier panel. Pi-Terax detecta qué agente corre en cada terminal y avisa cuando te necesita.

- **Notificaciones completas.** Las peticiones de permiso, las preguntas, los turnos terminados y los errores llegan a la campana y a las notificaciones de macOS, atribuidos al panel que los generó. Claude Code avisa mediante hooks que instala Pi-Terax; las demás CLI, con las alertas estándar de terminal. Los eventos de la pestaña que estás mirando no se repiten. Consulta [notificaciones de agentes](https://github.com/Sendery/terax-ai/blob/qa/docs/agent-notifications.md).
- **Terminales privadas.** Ningún agente lee, lista ni captura un panel privado.
- **Pestañas enlazadas.** Pon dos pestañas de un espacio una junto a otra, por ejemplo un archivo y la terminal donde un agente trabaja en él, y mantenlas juntas como una sola vista.

![Una pestaña de editor enlazada con una pestaña de terminal que ejecuta dos sesiones de Claude Code](images/agents-linked-tabs.png)

## Agent Flow y el monitor de agentes

**Agent Flow** dibuja cada sesión de agente como un mapa en vivo: agentes y subagentes, sus respuestas y peticiones en bocadillos, las llamadas a herramientas junto al agente que las hizo, y la delegación y el retorno a lo largo de sus enlaces. Las tareas programadas y las vigilancias aparecen en el mismo mapa. Una línea de tiempo en la parte inferior reproduce la sesión. Agent Flow se abre como pestaña o en su propia ventana. Consulta [Agent Flow](https://github.com/Sendery/terax-ai/blob/qa/docs/agent-flow.md).

El **monitor de agentes**, a su lado, lista los agentes que trabajan o esperan, con sus subagentes y su última notificación. El panel de **historial de sesión** muestra la transcripción del agente enfocado como un grafo al estilo de git, con los rebobinados como ramas. Consulta [historial de sesión](https://github.com/Sendery/terax-ai/blob/qa/docs/session-graph.md).

![Agent Flow con una sesión de Claude Code que delega en dos subagentes, junto al monitor de agentes](images/agent-flow.png)

## Chat de IA

El panel de chat flota, se acopla a la izquierda o a la derecha, o crece desde la barra de entrada en la parte inferior. Ve la terminal activa: su directorio, los comandos recientes y su salida.

- **Proveedores CLI sin clave de API.** Claude Code, Codex, Cursor Agent, OpenCode, Pi, Antigravity y GitHub Copilot funcionan como modelos del chat con su propio inicio de sesión. Consulta [compositor con CLI sin clave](https://github.com/Sendery/terax-ai/blob/qa/docs/keyless-cli-composer.md).
- **Modelos por API y locales.** OpenAI, Anthropic, Google, xAI, Groq, Cerebras, DeepSeek, Mistral, OpenRouter y cualquier endpoint compatible con OpenAI, además de LM Studio, MLX u Ollama para modelos locales. Las claves se guardan en el llavero del sistema.
- **Pi-Terax Agente.** Un agente integrado que organiza pestañas, las clasifica por color, gestiona notas y construye diagramas interactivos de un sistema. Consulta [Pi-Terax Agente y GraphX](https://github.com/Sendery/terax-ai/blob/qa/docs/pi-terax-agent-graphx.md).
- **Compositor.** `@` adjunta archivos, `#` inserta fragmentos y comandos, `!comando` ejecuta un comando de shell y muestra su salida al agente, `!!comando` lo ejecuta oculto para el agente. `/new` y `/compact` gestionan la conversación.
- **Dictado local.** Habla al compositor. La transcripción se hace en esta máquina con un modelo que instala Pi-Terax, o con OpenAI, Groq o un servidor Whisper.cpp. Consulta [dictado](https://github.com/Sendery/terax-ai/blob/qa/docs/dictation.md).

## Control por agentes

Todas las funciones y todos los comandos de la paleta están disponibles para los agentes a través del servidor MCP y de la extensión Pi-Terax:

- **`terax --mcp`** es el propio binario de Pi-Terax sirviendo MCP por stdio. Claude Code, Codex, Cursor, OpenCode y Antigravity se conectan a él, y el botón Pi-Terax junto al selector de agente del chat lo registra en cada CLI instalada con un clic.
- **La extensión Pi-Terax** da al agente Pi los mismos comandos, además de una skill de desarrollo para trabajar en el propio Pi-Terax.

Con ellos, un agente puede abrir y dividir terminales, leer y escribir en los paneles que no son privados, abrir archivos, diffs y diagramas, gestionar espacios, pestañas, notas, tareas y vigilancias, crear y convertir dibujos de Excalidraw, escribir GraphX en Mermaid o PlantUML, cambiar el tema, manejar el chat de IA y capturar un PNG de cualquier parte de la ventana sin permiso de grabación de pantalla. `palette.list` y `palette.run` llegan a todas las entradas de la paleta de comandos y a todos los atajos de teclado, y `terax_inspect action=guide` devuelve un manual de toda la aplicación generado a partir del catálogo de comandos, para que un agente sepa lo que Pi-Terax puede hacer antes de actuar. Ambos hablan con la aplicación en marcha por un puente local autenticado. Consulta [control por agentes](https://github.com/Sendery/terax-ai/blob/qa/docs/agent-control.md) y [Pi-Terax](https://github.com/Sendery/terax-ai/blob/qa/docs/pi-terax.md).

## Diagramas GraphX

Los documentos GraphX son diagramas interactivos que viven en una pestaña o en un panel acoplado junto a una terminal: nodos agrupados en carriles y marcos, aristas animadas, flujos de secuencia que se reproducen paso a paso, visitas guiadas, búsqueda y minimapa. Los agentes los crean y los actualizan con los mismos comandos, con control de revisión para que dos escritores nunca se pisen. El motor es [Sendery/graphx](https://github.com/Sendery/graphx), incluido y sin conexión. Consulta [motor GraphX](https://github.com/Sendery/terax-ai/blob/qa/docs/graphx-engine.md).

![Un diagrama GraphX de un servicio pequeño, con carriles, un almacén de datos y la ruta de una alerta](images/graphx.png)

## Mermaid y PlantUML

El código Mermaid se abre en un editor con vista previa en vivo al lado, dibujada por GraphX. Los diagramas de flujo y de secuencia tienen además un modo visual: arrastra nodos, reordena participantes y edítalos con formularios, mientras el código sigue siendo texto editable. Selecciona Mermaid en cualquier parte de Pi-Terax, haz clic derecho y ábrelo en el editor. Un documento GraphX también se puede escribir en Mermaid o PlantUML en lugar de JSON. Los archivos Markdown, HTML y `.graphx` ofrecen las mismas vistas Raw, Rendered y Side by side. Consulta [diagramas Mermaid](https://github.com/Sendery/terax-ai/blob/qa/docs/mermaid-diagrams.md) y [vistas renderizables](https://github.com/Sendery/terax-ai/blob/qa/docs/renderable-views.md).

![Un diagrama de secuencia Mermaid con el código a la izquierda y el diagrama a la derecha](images/mermaid.png)

## Dibujos

Una pestaña de dibujo es un lienzo de [Excalidraw](https://excalidraw.com): bocetos a mano alzada, cajas, flechas, marcos e imágenes. Se guarda sola mientras dibujas, exporta imágenes, importa Mermaid y GraphX como formas editables y abre un dibujo como pestaña Mermaid o GraphX. Consulta [dibujos](https://github.com/Sendery/terax-ai/blob/qa/docs/drawings.md).

![Un wireframe de una página de estado hecho en Excalidraw, en una pestaña de dibujo](images/drawing.png)

## Lector con lectura en voz alta

El Lector lee un texto en voz alta con una voz local y resalta cada palabra mientras la pronuncia. Se abre acoplado bajo la pestaña en la que trabajas, guarda la posición, los marcadores y las pausas de cada documento y exporta la lectura como un único archivo de audio. Ábrelo desde el menú contextual de cualquier terminal, editor o vista Markdown, o con `terax-read notas.md` en una terminal de Pi-Terax. La voz se sintetiza en tu máquina con el motor que decidas instalar, y no se envía nada a ningún sitio. Consulta [Lector](https://github.com/Sendery/terax-ai/blob/qa/docs/reader.md) y [texto a voz](https://github.com/Sendery/terax-ai/blob/qa/docs/tts.md).

![Un documento Markdown con el Lector acoplado debajo](images/reader.png)

## Control de versiones y revisión de ramas

El panel de control de versiones prepara cambios, hace commits y push, con grafo de commits y comparaciones entre dos revisiones cualesquiera. **Review branch** compara la rama actual con la rama en la que se fusionaría, desde la base común como hace una pull request, commit a commit o en conjunto, sin subir nada. Consulta [revisión de ramas](https://github.com/Sendery/terax-ai/blob/qa/docs/branch-review.md).

![El panel de control de versiones junto al diff de un cambio sin preparar](images/source-control.png)

![Una revisión de rama que compara una rama de funcionalidad con main, dos commits por delante](images/branch-review.png)

## Tareas programadas y vigilancias

Las **tareas programadas** despiertan a un agente con un prompt que escribiste una vez, según un horario o cuando lo pidas. Una tarea se ejecuta en segundo plano o en una pestaña de terminal que puedes tomar después, usa Pi, Claude Code o Codex, y mantiene una sesión para que el contexto se acumule o empieza de cero en cada ejecución. Consulta [tareas programadas](https://github.com/Sendery/terax-ai/blob/qa/docs/scheduled-tasks.md).

Una **vigilancia** ejecuta un comando de shell cada cierto tiempo y solo reacciona cuando cambia su salida: una notificación, un mensaje al chat de IA o un registro silencioso. Seguir una pull request o un despliegue no gasta turnos de agente mientras no pasa nada. Consulta [vigilancias](https://github.com/Sendery/terax-ai/blob/qa/docs/agent-control.md#watches).

![El panel de tareas programadas con tres tareas en pausa para Pi, Claude Code y Codex](images/scheduled-tasks.png)

## Espacios, pestañas enlazadas y notas

- Los **espacios** agrupan pestañas por proyecto, cada uno con su directorio raíz, y restauran pestañas, directorios de trabajo y divisiones entre arranques. Un Pi-Terax remoto emparejado aparece también como espacio.
- Las **notas** pertenecen a una pestaña: pega un enlace (GitHub, Jira, Notion, Figma, Obsidian) o escribe una nota. El panel se acopla o flota en su propia ventana.
- Las **pestañas enlazadas** mantienen dos pestañas de un espacio una junto a otra, como en la captura de [Agentes en la terminal](#agentes-en-la-terminal).

## Acceso remoto y la app Android

El acceso remoto permite que un móvil, u otro Pi-Terax, llegue a una instancia en marcha por un túnel WireGuard ([tailcat](https://github.com/tailscale/tailcat)) sin cuenta y sin abrir puertos. Está desactivado hasta que lo actives en Settings > Remote access.

- **App Android.** Lista las terminales del escritorio, léelas y escribe en ellas con una barra de teclas que envía las teclas como el teclado del escritorio, adjunta archivos, mira qué agentes trabajan, sigue Agent Flow y escucha el Lector con la pantalla apagada. El escritorio sirve la interfaz del móvil, así que siempre coincide con su versión. Consulta [acceso remoto](https://github.com/Sendery/terax-ai/blob/qa/docs/remote-access.md) y [interfaz de la app](https://github.com/Sendery/terax-ai/blob/qa/docs/remote-companion-ui.md).
- **Escritorios emparejados.** Empareja dos escritorios y uno muestra al otro como un espacio. Sus terminales se comportan como paneles locales, con su propio historial, selección y búsqueda. Consulta [escritorios remotos](https://github.com/Sendery/terax-ai/blob/qa/docs/remote-peers.md).

## También incluye

- Motor de terminal basado en libghostty-vt con renderizado WebGL2, bloques de comandos, imágenes en línea, enlaces OSC 8 e integración de shell para zsh, bash, fish y PowerShell.
- Editor CodeMirror 6 con diffs de edición de la IA que aceptas o rechazas bloque a bloque, servidores de lenguaje opcionales y modo Vim.
- Vista previa web de servidores de desarrollo locales en una pestaña.
- Temas, imágenes de fondo y temas de editor independientes.
- Un único permiso de Acceso total al disco en lugar de avisos de permisos repetidos en macOS. Consulta [permisos de macOS](https://github.com/Sendery/terax-ai/blob/qa/docs/macos-permissions.md).

## Instalación

Las compilaciones de desarrollo se publican como pre-releases en [Sendery/terax-ai releases](https://github.com/Sendery/terax-ai/releases). Cada versión trae:

| Archivo | Para |
| --- | --- |
| `Pi-Terax_<versión>_<commit>_apple_silicon.dmg` | macOS con Apple Silicon |
| `Pi-Terax_<versión>_<commit>_intel.dmg` | macOS con Intel |
| `Pi-Terax-Companion_<versión>.apk` | La app Android |
| `pi-terax-extension_<versión>.tgz` | La extensión Pi-Terax para el agente Pi |

Hasta 0.9.0-dev.35 un único DMG servía para las dos arquitecturas.

**macOS.** Abre el DMG y arrastra Pi-Terax a Aplicaciones. Las compilaciones están firmadas ad hoc y Apple no las ha notarizado, así que macOS bloquea el primer arranque: abre **Ajustes del Sistema > Privacidad y seguridad** y elige **Abrir igualmente**.

**Android.** Instala el APK, o escanea el código QR de **Settings > Remote access** en el escritorio, que apunta al APK de la misma versión. La app es una compilación de desarrollo firmada con una clave de depuración, así que hay que permitir instalaciones desde el navegador. Todavía no hay versión para iPhone.

**Extensión Pi-Terax.** El diálogo de actualización de la aplicación ofrece la extensión que corresponde a tu versión, con los comandos de instalación para tu sistema. Para instalarla a mano en macOS o Linux:

```bash
dest="$HOME/.pi/extensions/pi-terax-extension"
rm -rf "$dest" && mkdir -p "$dest"
tar -xzf pi-terax-extension_<versión>.tgz -C "$dest" --strip-components=1
(cd "$dest" && npm install --omit=dev)
pi install "$dest"
```

**MCP.** Pulsa el botón Pi-Terax junto al selector de agente del chat para registrar `terax --mcp` en todas las CLI instaladas, o regístralo tú, por ejemplo `claude mcp add terax -- /Applications/Pi-Terax.app/Contents/MacOS/terax --mcp`.

## Compilar desde el código

Requisitos: Rust (stable), Node 20 o posterior, [pnpm](https://pnpm.io) y los [requisitos de Tauri](https://tauri.app/start/prerequisites/) de tu plataforma.

```bash
pnpm install
pnpm tauri dev          # desarrollo
pnpm tauri build        # paquete de producción
pnpm build:sandbox      # una compilación sandbox que funciona junto a la app instalada
```

Comprobaciones:

```bash
pnpm lint
pnpm check-types
pnpm test
node scripts/with-zig.mjs --native-core -- cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --locked -- -D warnings
node scripts/with-zig.mjs --native-core -- cargo test --manifest-path src-tauri/Cargo.toml --locked
```

[TERAX.md](https://github.com/Sendery/terax-ai/blob/qa/TERAX.md) describe la arquitectura y las convenciones para los cambios. [Versiones locales](https://github.com/Sendery/terax-ai/blob/qa/docs/local-releases.md) explica la firma y la publicación.

## Créditos y licencia

Pi-Terax es un fork de [Terax](https://github.com/crynta/terax-ai), la terminal de código abierto de [crynta](https://github.com/crynta). El núcleo de la terminal, el editor, el explorador, el control de versiones y el panel lateral de IA vienen de Terax. Pi-Terax añade las funciones de agentes, diagramas, voz y acceso remoto que se describen aquí.

Con licencia Apache 2.0, como Terax. Consulta [LICENSE](../../LICENSE).
