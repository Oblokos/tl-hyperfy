# Security Findings Status Matrix

| Hallazgo / Area | Estado actual | Evidencia | Severidad actual | Comentario |
| --- | --- | --- | --- | --- |
| WS authz: `playerTeleport` | Corregido | `src/core/systems/ServerNetwork.js:571-572` usa `socket.id` y ya no el `networkId` del cliente | Medium | El cliente aun manda `networkId`, pero el servidor lo ignora |
| WS authz: `playerPush` | Corregido | `src/core/systems/ServerNetwork.js:575-576` usa `socket.id` | Medium | Misma mejora que `playerTeleport` |
| WS authz: `playerSessionAvatar` control de terceros | Corregido | `src/core/systems/ServerNetwork.js:579-580` usa `socket.id` | Medium | Ya no permite apuntar a otro usuario |
| `entityModified` sobre otro jugador | Corregido | `src/core/systems/ServerNetwork.js:480-490` rechaza si `entity.data.id !== socket.player.data.id` | High | Se cerró el caso critico de modificar a otros jugadores |
| `entityModified` self allowlist | Parcialmente corregido | `src/core/systems/ServerNetwork.js:16`, `468-477` | Medium | Hay allowlist real, pero amplia y sin validacion de shape/tipos |
| Bypass de `customAvatars` por handshake/self-modify | Sigue abierto | `src/core/systems/ServerNetwork.js:224-275`, `468-514`; `src/core/entities/PlayerLocal.js:1222-1228` | High | La restriccion existe en UI, no en control de servidor |
| XSS persistente en metadata HTML | Corregido | `src/server/index.js:30-40`, `124-135`; `src/client/public/index.html:5-18` | Medium | El escape cubre `<title>`, meta tags y atributos revisados |
| SSRF backend por carga remota arbitraria | Parcialmente corregido | `src/core/systems/ServerLoader.js:94-118`; `src/core/utils-server.js:85-98` | High | Disabled-by-default y bloqueo de hosts internos, pero si se habilita sin allowlist queda abierto a internet publico |
| Scripts remotos del lado cliente | Sigue abierto | `src/core/systems/ClientLoader.js:101-110`, `193-199`; `src/core/entities/App.js:95-99` | High | El cliente sigue cargando y ejecutando scripts remotos |
| Politica inconsistente backend/cliente para URLs remotas | Regresion | `src/core/systems/ServerLoader.js:94-118` vs `src/core/systems/ClientLoader.js:101-110` | High | Fix backend sin enforcement equivalente en cliente ni en persistencia |
| Uploads sin auth | Corregido | `src/server/index.js:186-198`, `201-224`; `src/core/systems/ClientNetwork.js:48-68` | Medium | Ahora exigen JWT |
| Uploads multipart / DoS | Parcialmente corregido | `src/server/index.js:159-165`, `201-215`; `src/server/AssetsLocal.js:32-38`; `src/server/AssetsS3.js:192-207` | Medium | Limites y archivo temporal ayudan, pero falta hardening de abuso/contenido |
| Buffering completo en memoria en `/api/upload` | Corregido | El handler usa `req.saveRequestFiles()` + `uploadPath(...)`; ya no hace `arrayBuffer()` ahi | Medium | Sigue habiendo costo en disco/temp, no stream app-level |
| Sandbox SES / lockdown relajado | Parcialmente corregido | `src/core/lockdown.js:3-22`; `src/core/systems/Scripts.js:24-41` | High | Mejoro `errorTaming`, pero sigue `__hardenTaming__: 'unsafe'` |
| Fallback inseguro de `ADMIN_CODE` en produccion | Corregido | `src/server/index.js:57-60` | High | Si falta en produccion, el server falla |
| Fallback inseguro de `ADMIN_CODE` en dev/local | Parcialmente corregido | `src/server/index.js:57-61`; `.env.example:10-12`; `src/core/systems/Settings.js:26-27` | Medium | Sigue el modo inseguro en dev y el ejemplo lo normaliza |
| Exposicion de `/status` | Corregido | `src/server/index.js` bifurca por entorno: produccion minimalista, no-produccion diagnostico ampliado | Low | En produccion no expone nombres/ids/posiciones; en no-produccion la exposicion extra es intencional para debugging |
| API key hardcodeada previa | Corregido | Busqueda sin hallazgo en codigo trackeado | High | No aparece clave hardcodeada actual |
| Nuevos secretos hardcodeados en repo | No verificado parcialmente / sin evidencia | `.env` local no trackeado; `.env.example` sin secretos reales | Medium | No encontre secretos trackeados, pero no revisa secretos externos al repo |
| `@fastify/multipart` | Corregido | `package.json`, `package-lock.json`, audit Docker sin hallazgo directo | Medium | Ya no es prioridad principal |
| `fastify` | Corregido | `package.json`, `package-lock.json`, audit Docker sin hallazgo directo | Medium | Ya no es prioridad principal |
| `ses` | Corregido en dependencia / parcial en uso | `package.json`, `package-lock.json`, `src/core/lockdown.js` | Medium | Version mejorada, configuracion aun parcial |
| `lodash-es` | Sigue abierto | `package-lock.json`; `npm audit --omit=dev` | Medium | Runtime directo vulnerable segun audit |
| `jsonwebtoken` / `jws` | Sigue abierto | `src/core/utils-server.js:125-128`; `npm audit --omit=dev`; `npm ls --omit=dev` | High | El arbol de auth real sigue auditado por `jws` |
| `@aws-sdk/client-s3` / `fast-xml-parser` | Sigue abierto | `npm audit --omit=dev`; `npm ls --omit=dev` | High | Relevante si se usa backend S3 |
| `glob` / `minimatch` via `@fastify/static` | Vulnerable pero no claramente alcanzable | `npm audit --omit=dev`; `npm ls --omit=dev` | Low | El advisory de `glob` es CLI-focused; no vi uso directo del CLI |
| `tar-fs` via `prebuild-install` | Vulnerable pero no claramente alcanzable | `npm audit --omit=dev`; `npm ls --omit=dev` | Low | Impacto mayormente install-time, no runtime |
| `esbuild` | Vulnerable pero no claramente alcanzable | `npm audit --omit=dev`; `npm ls --omit=dev` | Low | Afecta tooling/dev server, no runtime principal |
