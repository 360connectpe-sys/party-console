# Party Console · Fase 1

La TV crea la sala y ejecuta el escenario a través de `/play/`. Hasta ocho celulares se unen con el QR o con el código de seis caracteres. Las flechas del mando mueven el personaje y el botón A permite correr. Se pueden mantener dos direcciones y A al mismo tiempo. También funcionan las flechas y la barra espaciadora en un teclado. La raíz `/` conserva el diagnóstico de fase 0.

## Decisiones

En la Samsung TU8000 con Tizen 5.5, el benchmark real de fase 0 midió 35,4 FPS a 640 × 360 con 80 objetos y 26,8 FPS con 240 objetos durante cinco minutos. El patio arranca a **426 × 240** y apunta a **30 FPS**. El TV puede cambiar entre 240p (426 × 240), 360p (640 × 360) y 480p (854 × 480) en la misma sala. El selector cambia el tamaño real de Canvas 2D, conserva el escenario y reinicia la ventana de métricas. Canvas 2D reutiliza un fondo prerenderizado y solo dibuja hasta ocho personajes por fotograma. La simulación usa pasos de 33,3 ms y admite hasta tres pasos de recuperación por callback. Al ocultar la pestaña se pausa la simulación. La resolución interna no depende del DPR ni del tamaño de la pantalla. Los scripts del navegador usan sintaxis ES5 y no cargan recursos externos.

El servidor WSS reenvía estados de botones. La TV simula el movimiento y las colisiones con las paredes y los obstáculos. Los mandos no descargan el estado gráfico. Mientras se mantiene una pulsación, el mando la renueva cada 350 ms. El servidor la neutraliza si no recibe renovación en 1,2 s. Al perder una conexión, se neutralizan las entradas y se reserva el identificador durante dos minutos. La reanudación usa un token aleatorio guardado en `sessionStorage` y reintentos con espera creciente de hasta unos cinco segundos. Para recuperar la sala tras recargar la página del TV, pulsa **Recuperar sala** en la misma pestaña. **Cerrar sala** libera sus plazas inmediatamente. El estado de sala es volátil. Un reinicio del proceso requiere crear una sala nueva.

### Interpretación de métricas

| Métrica | Interpretación |
| --- | --- |
| FPS, p95 y fotogramas de más de 50 ms | Intervalos entre los últimos 300 fotogramas dibujados, unos diez segundos si se mantienen 30 FPS. Se actualizan cada segundo y no incluyen el tiempo en segundo plano. |
| RTT a servidor | Ida y vuelta por WebSocket entre ese navegador y el relay. |
| RTT celular ↔ TV | Sonda que viaja del celular al relay y al TV, y vuelve por la misma ruta. No mide el tiempo desde el toque hasta que cambia el píxel. |
| Jitter | Promedio de las diferencias absolutas entre RTT consecutivos en las últimas 30 muestras. |
| WebRTC directo | Sondas por DataChannel desordenado y sin retransmisiones. Usa WSS para señalización, solo candidatos ICE locales y hasta 15 s para negociar. El movimiento sigue por WSS durante toda la prueba. |
| Caídas y reconexiones | Contadores por sesión de navegador. La ventana de RTT al relay se reinicia tras recuperar la conexión. |

La prueba WebRTC puede fallar aunque ambos equipos estén en la misma Wi-Fi, por ejemplo si el navegador no ofrece candidatos, si el punto de acceso aísla clientes o si falla la resolución mDNS. Esta fase no requiere STUN/TURN y no prueba conectividad directa entre redes distintas. Una conexión directa se considera verificada cuando se reciben respuestas por DataChannel.

## Ejecutar en local

Requiere Node.js 22 o posterior. Solo el servidor instala dependencias.

```sh
npm ci
npm start
```

Abre `http://127.0.0.1:3000/play/` en dos ventanas. Para probar HTTP/WS en una red local de confianza, inicia con `HOST=0.0.0.0 npm start` y abre `http://IP_DEL_EQUIPO:3000/play/` en el TV. Escanea el QR que muestra el TV. El QR usa el origen HTTP desde el que se abrió la consola salvo que se configure `PUBLIC_ORIGIN`. Para la prueba física final y para despliegue usa HTTPS/WSS con un certificado de confianza.

## Publicación de pruebas físicas

La rama de publicación es `phase-1/multiplayer-console`. El workflow empaqueta el diagnóstico en la raíz y copia el cliente a `play/`. Pages aloja el frontend y Render ejecuta el relay WSS, de modo que el TV y los celulares se conectan sin que quede encendido el equipo de desarrollo.

### GitHub Pages

1. En el repositorio [abre Settings → Pages](https://github.com/360connectpe-sys/party-console/settings/pages). En **Build and deployment → Source**, selecciona **GitHub Actions**. Hace falta acceso de administrador. Si el entorno **github-pages** limita las ramas de despliegue, agrega `phase-1/multiplayer-console` en **Settings → Environments → github-pages**.
2. En [Actions](https://github.com/360connectpe-sys/party-console/actions), abre **Deploy Party Console to GitHub Pages** y vuelve a ejecutar el run de la rama de fase 1. La ejecución iniciada por el push tiene el workflow de esa rama.
3. Al terminar en verde, abre la URL que se muestra en el job **deploy**. Con el dominio de proyecto predeterminado, el diagnóstico estará en `https://360connectpe-sys.github.io/party-console/` y la consola en `https://360connectpe-sys.github.io/party-console/play/`. Una ejecución del workflow antiguo desde una rama que publique solo el diagnóstico volvería a sustituir el artefacto de Pages.
4. Opcionalmente, tras obtener el nombre real de servicio en Render, crea la variable de repositorio **PARTY_RELAY_ORIGIN** en **Settings → Secrets and variables → Actions → Variables** con el origen HTTPS sin barra final. Reejecuta el workflow. También se puede introducir el origen directamente en la pantalla de la consola.

### Render · relay WSS gratuito

1. Crea una cuenta en [Render](https://dashboard.render.com/register) con GitHub. En el panel, pulsa **New → Blueprint**, conecta el repositorio `360connectpe-sys/party-console` y autoriza el acceso de Render al repositorio si GitHub lo solicita.
2. Selecciona la rama `phase-1/multiplayer-console` y el archivo `render.yaml`. Revisa que el servicio sea **Free**, región **Virginia**, y confirma el despliegue. Virginia es el punto inicial en la costa este de EE. UU. La ruta y el RTT desde Perú dependen del operador y se deben comprobar en el TV y el celular.
3. Si usas **New → Web Service** en vez de Blueprint, configura el mismo repositorio y rama, **Runtime: Node**, **Region: Virginia**, **Instance Type: Free**, **Build Command: `npm ci --omit=dev`**, **Start Command: `npm start`**, **Health Check Path: `/healthz`** y las variables `HOST=0.0.0.0`, `NODE_VERSION=24.16.0` y `FRONTEND_URL=https://360connectpe-sys.github.io/party-console/play/`. Render asigna `PORT` y `RENDER_EXTERNAL_URL`.
4. Una vez que el servicio esté **Live**, copia el origen HTTPS exacto que muestra Render y abre `<origen-https>/healthz`. Debe responder `ok`. El WebSocket se abre en `wss://<host-asignado>/socket`. Si usas otro dominio para Pages, configura `FRONTEND_URL` con la URL HTTPS completa de la consola y su barra final. El servidor usa esa URL tanto para el origen permitido como para generar las invitaciones.
5. En el plan gratuito, el servicio puede suspenderse por inactividad. El primer acceso puede tardar cerca de un minuto. Una suspensión o reinicio pierde las salas en memoria. Si Render solicita verificación de cuenta, complétala en su panel y comprueba que la instancia siga marcada como **Free**. [Plan gratuito](https://render.com/docs/free) · [Regiones](https://render.com/docs/regions) · [WebSocket](https://render.com/docs/websocket)

### TV y celulares

1. Antes de abrir la consola en la TV, abre `<origen-https>/healthz` en el celular para despertar el relay. Espera `ok`.
2. En el navegador Samsung, abre la URL de Pages que acaba en `/party-console/play/`. Introduce el origen HTTPS de Render en **Servidor de la sala** si aparece vacío y pulsa **Crear sala**. El campo recuerda el origen en esa pestaña.
3. Desde Android o iPhone, escanea el QR con la cámara y abre el enlace en Chrome o Safari. El enlace incluye el código y el origen del relay. Para entrar manualmente, abre la URL de la consola, escribe el mismo origen HTTPS y el código del TV, y pulsa **Unirme como jugador**.
4. En el TV selecciona **240p**, **360p** y **480p** por turnos. Conserva el mismo número de mandos y repite una carga de movimiento comparable durante al menos 60 segundos en cada resolución. Fotografía FPS, p95, fotogramas de más de 50 ms y conectados. Anota el RTT celular ↔ TV y su jitter en el mando.
5. Interrumpe y restaura brevemente el Wi-Fi de un mando. Comprueba que mantenga el número de jugador. En la misma Wi-Fi, pulsa **Probar WebRTC** para intentar una medición directa. El movimiento sigue por WSS.

## Despliegue alternativo con proxy HTTPS

Usa un dominio que resuelva al servidor y un certificado cuyo nombre y cadena sean válidos para TV y celulares. Mantén el servidor de Node ligado a loopback cuando esté detrás de un proxy TLS.

```sh
npm ci --omit=dev
HOST=127.0.0.1 PORT=3000 PUBLIC_ORIGIN=https://consola.example.com npm start
```

Ejemplo de Caddyfile. Caddy gestiona HTTPS y reenvía el upgrade de WebSocket para `/socket`.

```caddyfile
consola.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

Configura el proceso con un supervisor para reiniciarlo si falla. Si prefieres TLS directo en Node, configura `TLS_CERT` con la cadena PEM y `TLS_KEY` con su clave, además de `HOST`, `PORT` y `PUBLIC_ORIGIN`. El servidor requiere TLS 1.2 o superior. El origen público debe coincidir exactamente con el del navegador y no llevar barra final. Tras un despliegue autorizado, verifica `/healthz`, abre `/play/`, crea una sala y comprueba el QR desde un segundo dispositivo. El relay y la memoria de salas deben residir en un solo proceso para esta fase. Opcionalmente se puede servir todo desde el proceso Node. Para Pages con proxy propio, configura además `FRONTEND_URL` tal como en Render.

## Verificación

- `npm test` usa OpenSSL para crear un certificado de prueba y ejecuta casos de WSS, QR, capacidad de ocho mandos, reconexión, expiración de plazas y aislamiento entre orígenes.
- `npm run test:phase1-browser` usa Node 24, Playwright y Chromium. Si Playwright no está disponible en tu entorno, instálalo con `npm install --no-save --package-lock=false playwright`. Configura `CHROMIUM_BIN` si el binario no está en `/usr/bin/chromium`. Comprueba sintaxis ES5, creación de sala, QR, movimiento multitáctil, RTT, FPS, reconexión y la prueba opcional WebRTC. El certificado temporal solo se acepta en los clientes del banco de pruebas.
- En el TU8000, abre la sala desde el navegador Samsung y mantén el patio en primer plano cinco minutos. Une celulares Android e iPhone, idealmente hasta ocho, y mantén direcciones y A mientras los demás se mueven. Observa FPS, p95 y fotogramas lentos. Interrumpe y restaura brevemente la Wi-Fi de un mando y luego del TV. Comprueba la recuperación del identificador y que el personaje quede quieto durante la caída. Desde cada teléfono compara RTT y jitter de WSS y, si se abre el canal directo, WebRTC.
