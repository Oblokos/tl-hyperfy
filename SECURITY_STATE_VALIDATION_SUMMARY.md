# Hyperfy - Security State Validation Summary

## Resumen ejecutivo

Esta validacion confirma que Hyperfy mejoro de forma material respecto del estado previo, pero no quedo "cerrado" desde el punto de vista de seguridad. Las remediaciones mas claras y efectivas son:

- Se corrigio la posibilidad de controlar a otros usuarios por WebSocket en `playerTeleport`, `playerPush` y `playerSessionAvatar`, porque ahora el destino sale del socket del servidor y ya no del `networkId` enviado por cliente.
- Se redujo fuertemente el riesgo de XSS persistente en metadata HTML: `title`, `desc`, `image` y `url` ahora se escapan antes de interpolarse en el HTML inicial.
- Se redujo el riesgo SSRF del backend: las URLs remotas ahora estan deshabilitadas por default y, si se habilitan, pasan por validaciones de esquema y bloqueo de hosts internos.
- Uploads y multipart mejoraron bastante: hoy requieren JWT, tienen limites y usan `uploadPath(...)` desde archivo temporal, no `arrayBuffer()` completo en memoria en el handler HTTP.
- El fallback inseguro de `ADMIN_CODE` ya no existe en produccion: el server falla al arrancar si falta.
- `/status` ahora queda correctamente bifurcado por entorno: en produccion sigue siendo publico y minimo; en no-produccion recupera diagnostico local util.
- No encontre la API key hardcodeada previa ni nuevos secretos hardcodeados trackeados en el repo.

Lo que sigue abierto o parcial:

- La remediacion de URLs remotas es parcial: el backend quedo mas estricto, pero el cliente sigue aceptando y cargando URLs remotas libremente, y el servidor no valida las URLs al guardar blueprints/settings.
- `customAvatars` sigue siendo un control mayormente visual/UI: el servidor sigue aceptando `avatar` en handshake y `sessionAvatar`/`avatar` en self-modify sin verificar esa setting.
- El sandbox SES mejoro, pero no puede considerarse cerrado: sigue `__hardenTaming__: 'unsafe'` y los scripts conservan APIs potentes (`fetch`, `setTimeout`, `URL.createObjectURL`).
- Uploads quedaron mitigados, no completamente resueltos: hay auth y limites, pero no streaming application-level, no hay rate limiting y no hay validacion de tipo/contenido.
- Queda deuda real de supply chain en runtime, sobre todo `@aws-sdk/client-s3` -> `@aws-sdk/core` -> `fast-xml-parser`, y `lodash-es`.

## Estado general del proyecto

Estado actual: **mejorado pero todavia no endurecido de forma consistente end-to-end**.

La calidad de las remediaciones es desigual:

- Alta en WebSocket authz puntual.
- Alta en metadata HTML/XSS.
- Media en uploads y `ADMIN_CODE`.
- Media-baja en SSRF/remoto por inconsistencia backend/cliente.
- Media-baja en sandbox.

## Reconocimiento del estado actual

- Package manager: `npm`
- Lockfile: `package-lock.json`
- Runtime esperado: Node `22.11.0`, npm `>=10.0.0`
- Docker actual: `Dockerfile` multi-stage con `node:22.11.0-alpine`
- CI actual: `.github/workflows/docker.yml` construye y publica imagen Docker
- Scripts utiles:
  - `npm run build`
  - `npm run start`
  - `npm run lint`
  - `npm run check`
  - `npm run client:build`
  - `npm run viewer:build`

### Arquitectura relevante hoy

- HTTP/WS:
  - Fastify sirve `/`, estaticos, `/api/upload`, `/api/upload-check`, `/health`, `/status` y `/ws`.
  - WebSocket entra por `/ws` y despacha a `ServerNetwork`.
- Auth/session:
  - Se crean y validan JWTs en `src/core/utils-server.js`.
  - El socket puede iniciar con `authToken` por query string.
  - Uploads ahora exigen `Authorization: Bearer <JWT>`.
- Asset loaders:
  - `ServerLoader` resuelve `asset://...` localmente y solo acepta `http(s)` remoto si `ALLOW_REMOTE_ASSET_URLS=true`.
  - `ClientLoader` sigue resolviendo y cargando URLs remotas directamente desde navegador.
- Sandbox/scripts:
  - SES + `lockdown(...)` se ejecuta en server y client.
  - `Scripts` usa `Compartment`.
  - Las apps ejecutan scripts y les exponen `fetch`, `setTimeout`, `props`, `world`, `app`.
- Uploads:
  - Fastify multipart con limites.
  - `/api/upload` usa `req.saveRequestFiles()` y luego `assets.uploadPath(...)`.
- World settings:
  - Cambios de settings via `settingsModified`.
  - Persisten `title`, `desc`, `image`, `avatar`, `customAvatars`, `voice`, `rank`, `playerLimit`, `ao`.

### Areas aparentemente tocadas por remediaciones recientes

- `src/core/systems/ServerNetwork.js`
- `src/server/index.js`
- `src/core/systems/ServerLoader.js`
- `src/core/utils-server.js`
- `src/core/lockdown.js`
- `src/core/systems/ClientNetwork.js`
- `src/server/AssetsLocal.js`
- `src/server/AssetsS3.js`
- `package.json`
- `package-lock.json`
- `.env.example`

## Que mejoro de verdad

- WebSocket authz puntual: **corregido de forma efectiva** para los metodos pedidos.
- XSS persistente en metadata HTML: **corregido de forma efectiva** en los contextos revisados.
- `/status`: **corregido de forma efectiva en produccion**; la exposicion ampliada en no-produccion ahora es intencional para debugging local.
- API key hardcodeada previa: **sin evidencia actual**.
- Dependencias previamente señaladas:
  - `@fastify/multipart`: actualizada a `9.4.0`
  - `fastify`: actualizado a `5.8.4`
  - `ses`: actualizado a `1.15.0`

## Que sigue abierto o parcial

- Politica de assets/scripts remotos: **parcial**
- Sandbox/SES: **parcial**
- Uploads/DoS: **parcial**
- Defaults inseguros (`ADMIN_CODE` dev y `JWT_SECRET` de ejemplo): **parcial**
- Dependencias runtime: **siguen abiertas**
- Bypass de `customAvatars`: **abierto**

## Top 10 riesgos actuales

1. Politica remota inconsistente: cliente sigue cargando y ejecutando assets/scripts remotos aunque el backend ahora los restringe por default.
2. Bypass de `customAvatars`: el servidor acepta `avatar`/`sessionAvatar` sin verificar la setting.
3. Sandbox SES aun relajado (`__hardenTaming__: 'unsafe'`) con scripts no confiables ejecutandose en compartimentos.
4. Riesgo supply-chain runtime por `@aws-sdk/client-s3` / `@aws-sdk/core` / `fast-xml-parser`.
5. `lodash-es@4.17.21` sigue auditado como vulnerable.
6. `jsonwebtoken` no aparece como directo vulnerable, pero `jws@3.2.2` queda auditado y la app usa `jwt.verify(...)` en auth real.
7. Uploads autenticados pero sin controles de abuso mas finos: sin rate limiting, sin cuotas, sin validacion de tipo/contenido.
8. Si `ALLOW_REMOTE_ASSET_URLS=true`, la allowlist sigue siendo opcional; sin `ALLOWED_REMOTE_ASSET_HOSTS` queda abierto a cualquier host publico no bloqueado.
9. `JWT_SECRET=hyper` en `.env.example` sigue siendo un default debil.
10. Defaults de desarrollo/local siguen siendo una fuente de riesgo operativo si se despliegan sin endurecimiento.

## Quick wins actuales

- Validar en servidor `blueprint.model`, `blueprint.script`, `settings.avatar`, `settings.image`, `sessionAvatar` y `avatar` contra una politica unica de URLs.
- Hacer cumplir `customAvatars` del lado servidor para handshake y self-modify.
- Endurecer `lockdown` removiendo `__hardenTaming__: 'unsafe'` cuando el editor/Monaco no dependa de ello.
- Separar uploads por tipo permitido y agregar rate limiting/cuotas.
- Actualizar `@aws-sdk/client-s3` y revisar el arbol que trae `fast-xml-parser`.
- Actualizar `lodash-es`.
- Revisar reemplazo o parche para el riesgo transitivo asociado a `jws`.

## Regresiones o dudas relevantes

- Regresion funcional/de seguridad: el fix de SSRF backend no fue acompañado por una validacion de persistencia ni por una politica equivalente en el cliente.
- Riesgo de "seguridad visual": `customAvatars` se aplica en cliente para drag-and-drop, pero no en servidor.
- No verificado:
  - explotacion practica exacta de advisories transitivos de `jws`, `glob`, `minimatch`, `tar-fs`, `ajv`
  - comportamiento de despliegues reales fuera del Dockerfile/CI presente
  - configuraciones productivas externas al repo
