# Party Console · Fase 1

La TV crea la sala y ejecuta el escenario a través de `/play/`. Hasta ocho celulares se unen con el QR o con el código de seis caracteres. Las flechas del mando mueven el personaje y el botón A permite correr. Se pueden mantener dos direcciones y A al mismo tiempo. También funcionan las flechas y la barra espaciadora en un teclado. La raíz `/` conserva el diagnóstico de fase 0.

## Decisiones

En la Samsung TU8000 con Tizen 5.5, el benchmark real de fase 0 midió 35,4 FPS a 640 × 360 con 80 objetos y 26,8 FPS con 240 objetos durante cinco minutos. El patio parte de **426 × 240 y 30 FPS**. Canvas 2D reutiliza un fondo prerenderizado y solo dibuja hasta ocho personajes por fotograma. La simulación usa pasos de 33,3 ms y admite hasta tres pasos de recuperación por callback. Al ocultar la pestaña se pausa la simulación. La resolución interna no depende del DPR ni del tamaño de la pantalla. Los scripts del navegador usan sintaxis ES5 y no cargan recursos externos.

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

## Desplegar con HTTPS y WSS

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

Configura el proceso con un supervisor para reiniciarlo si falla. Si prefieres TLS directo en Node, configura `TLS_CERT` con la cadena PEM y `TLS_KEY` con su clave, además de `HOST`, `PORT` y `PUBLIC_ORIGIN`. El servidor requiere TLS 1.2 o superior. El origen público debe coincidir exactamente con el del navegador y no llevar barra final. Tras un despliegue autorizado, verifica `/healthz`, abre `/play/`, crea una sala y comprueba el QR desde un segundo dispositivo. El relay y la memoria de salas deben residir en un solo proceso para esta fase. El workflow de Pages empaqueta únicamente el diagnóstico estático. El servidor Node aloja la fase 1.

## Verificación

- `npm test` usa OpenSSL para crear un certificado de prueba y ejecuta casos de WSS, QR, capacidad de ocho mandos, reconexión, expiración de plazas y aislamiento entre orígenes.
- `npm run test:phase1-browser` usa Node 24, Playwright y Chromium. Si Playwright no está disponible en tu entorno, instálalo con `npm install --no-save --package-lock=false playwright`. Configura `CHROMIUM_BIN` si el binario no está en `/usr/bin/chromium`. Comprueba sintaxis ES5, creación de sala, QR, movimiento multitáctil, RTT, FPS, reconexión y la prueba opcional WebRTC. El certificado temporal solo se acepta en los clientes del banco de pruebas.
- En el TU8000, abre la sala desde el navegador Samsung y mantén el patio en primer plano cinco minutos. Une celulares Android e iPhone, idealmente hasta ocho, y mantén direcciones y A mientras los demás se mueven. Observa FPS, p95 y fotogramas lentos. Interrumpe y restaura brevemente la Wi-Fi de un mando y luego del TV. Comprueba la recuperación del identificador y que el personaje quede quieto durante la caída. Desde cada teléfono compara RTT y jitter de WSS y, si se abre el canal directo, WebRTC.
