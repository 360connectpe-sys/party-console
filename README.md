# Party Console · Fase 0

Diagnóstico web para el Samsung Crystal UHD TU8000 (UN50TU8000GXPE, firmware objetivo 2743.0). El televisor ejecuta el diagnóstico y el benchmark. Android y iOS pueden abrir la misma página para participar en las pruebas de red. Tizen 5.5 y Chromium 69 son hipótesis hasta leer el User Agent del televisor.

## En el televisor

1. Abre el sitio en el navegador Samsung. Usa las flechas para recorrer los controles y OK para activarlos. En el selector, arriba y abajo cambian la resolución. En los campos de texto, izquierda y derecha conservan el movimiento del cursor.
2. En **Dispositivo**, ejecuta el tono, comprueba que se oye, intenta entrar en pantalla completa y activa el registro del mando. Pulsa las cuatro flechas y OK. Anota cualquier tecla que capture el navegador.
3. Ejecuta la prueba progresiva en primer plano. En **Informe**, consulta la resolución y calidad propuestas. Selecciona esa resolución y ejecuta la prueba de cinco minutos. Durante la prueba se mantiene disponible **Cancelar prueba**.
4. Fotografía el informe y, si puedes, descarga el JSON. El texto JSON queda visible para copiar si el navegador no acepta la descarga. Los resultados de cada navegador duran lo que dure la sesión de la página.

## Compatibilidad y gráficos

El sitio usa HTML, CSS y JavaScript ES5, sin dependencias de ejecución ni recursos de terceros. El capturador de errores se carga antes que los scripts diferidos. El diagnóstico crea los contextos Canvas 2D, WebGL 1 y WebGL 2 de forma escalonada. Canvas 2D dibuja y lee un píxel. WebGL informa la versión que devuelve cada contexto. El audio requiere un gesto. La ejecución del tono se registra en la página y la audición se comprueba en el dispositivo. La memoria, cuando la API la expone, indica RAM aproximada o métricas del heap JavaScript. El navegador no suele exponer la RAM libre del sistema.

El benchmark cruza cinco resoluciones internas (426 × 240, 640 × 360, 854 × 480, 1280 × 720 y 1920 × 1080) con cuatro cargas (10, 80, 240 y 500 sprites). Ocho sprites reciben entradas simuladas. Las explosiones añaden hasta 48 partículas. El atlas se genera localmente y se reutiliza para dibujar sprites animados y tiles con Canvas 2D. La escena incluye cámara móvil y colisiones con límites y un obstáculo. El tamaño del canvas se controla por separado del tamaño CSS y del DPR.

Cada etapa descarta 650 ms de calentamiento y mide aprox. 3,5 segundos de intervalos de `requestAnimationFrame`. El FPS promedio divide la cantidad de intervalos por el tiempo medido. Los percentiles son de rango más cercano. El peor bloque FPS proviene de bloques consecutivos de aproximadamente un segundo. Se cuentan los intervalos mayores de 33,3 y 50 ms. La prueba prolongada mide cinco minutos con la carga recomendada para la resolución seleccionada o 240 sprites si no hay recomendación para esa resolución.

Cada callback procesa un fotograma con cantidades acotadas, luego devuelve el control al navegador. Las etapas ceden tiempo entre sí. Un watchdog detiene etapas vencidas y la prueba también se interrumpe al ocultar la pestaña, ante seis fotogramas consecutivos de más de 180 ms o un intervalo mayor de 1,5 s. Estas protecciones dependen de que el navegador vuelva a procesar eventos.

La recomendación exige al menos 55 FPS promedio, p95 de hasta 22 ms y un peor bloque de al menos 50 FPS. Prioriza capacidad hasta 240 sprites y después resolución. Los umbrales 10, 80 y 240 corresponden a calidad mínima, reducida y normal. La recomendación se confirma cuando la misma resolución y carga superan la prueba de cinco minutos con esos criterios. Si ninguna etapa cumple, queda sin recomendación.

## Conectividad

- **WebSocket, eco.** Introduce un servidor con TLS de confianza (`wss://`) que devuelva el texto al mismo cliente y deja la sala vacía. El resultado mide el RTT entre cliente y servidor.
- **WebSocket, relay.** Usa un servidor WSS que reenvíe texto a los otros clientes conectados al endpoint. En ambos dispositivos abre la misma sala. Cada navegador identifica sus sondas y responde a las del otro. Los ACK del otro navegador permiten medir RTT por el intermediario. El nombre de sala filtra mensajes en el navegador y no proporciona autenticación.
- **WebRTC.** Conecta el TV y el celular a la misma Wi-Fi. Intercambia oferta y respuesta mediante los cuadros SDP. Los candidatos ICE son locales y se utiliza un canal de datos con envíos desordenados y sin retransmisiones. El aislamiento Wi-Fi y la resolución de candidatos mDNS pueden impedir la conexión. Una falla definitiva requiere un nuevo intercambio SDP. El diagnóstico no usa STUN, TURN ni señalización alojada.
- **Métricas.** El jitter es la media de las diferencias absolutas entre RTT sucesivos dentro de una conexión. Se registran expiraciones, desconexiones y recuperaciones. WSS reintenta automáticamente con espera de 1 a 15 s. WebRTC puede recuperarse automáticamente de una interrupción ICE transitoria.

GitHub Pages aloja archivos estáticos. La fase incluye un relay TLS para pruebas locales automatizadas. La validación entre TV y teléfonos requiere un endpoint operativo y dispositivos físicos. El tráfico del diagnóstico consiste en sondas breves, a una por segundo como máximo.

## Publicación y pruebas

El workflow de GitHub Actions empaqueta `site/` como artefacto de Pages y se ejecuta en pushes a `main` o `master`, o manualmente. Un administrador del repositorio debe seleccionar **Settings → Pages → Build and deployment → Source → GitHub Actions** si el token del workflow no puede habilitar Pages. Después puede reejecutar el workflow desde **Actions**. Cuando se publica, la URL efectiva figura en la ejecución y en el entorno `github-pages`.

Para una vista local, sirve `site/` con cualquier servidor estático, por ejemplo `python3 -m http.server 3000 --directory site`. Para ejecutar la automatización se usan Node 24, Playwright, Chromium, Python con `websockets` y OpenSSL. Las herramientas de prueba son independientes del sitio. Ejecuta `node --expose-internals tests/browser.cjs` con Playwright en la ruta de módulos y, si corresponde, `CHROMIUM_BIN` apuntando al binario. La suite usa un certificado local temporal, comprueba ES5, realiza la prueba progresiva y valida el flujo de cinco minutos con un reloj acelerado. Si Chromium no entrega candidatos locales, informa que el canal WebRTC queda pendiente. Ejecuta con `REQUIRE_RTC=1` para exigir que esa conexión se complete.

## Fase 1

La consola y el servidor WSS están en la rama `phase-1/multiplayer-console`. El artefacto de Pages conserva el diagnóstico en la raíz e incluye la consola en `play/`. Consulta [cómo ejecutar, desplegar y medir la sala 2D](docs/phase-1.md).
