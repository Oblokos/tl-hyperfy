# Hyperfy Security Review Summary

Fecha del análisis: 2026-04-04

## Resumen ejecutivo

Se auditó el repositorio `hyperfy` como aplicación JavaScript/TypeScript de tiempo real con foco defensivo en backend, WebSocket, carga de assets remotos y cadena de dependencias. El proyecto es un único paquete `npm` con `package-lock.json`, sin workspaces, y con runtime esperado `Node 22.11.0` (`.nvmrc` y `package.json`).

El riesgo principal no estuvo en un único bug aislado sino en la combinación de tres decisiones de diseño:

- el servidor confía en exceso en mensajes WebSocket del cliente,
- el backend puede cargar recursos remotos arbitrarios para modelos/scripts,
- el aislamiento de scripts depende de `ses`, pero la versión fijada y la configuración observada reducen el margen de seguridad.

No encontré evidencia de `child_process`, `vm`, `eval` o deserialización peligrosa clásica fuera del sandbox SES. Tampoco encontré secretos hardcodeados masivos en el árbol, pero sí un API key embebido en una clase y un `.env` local con valores no placeholder que no está versionado.

## Arquitectura observada

- Tipo de repo: single-package `npm`, sin monorepo ni workspaces.
- Lockfile: `package-lock.json`.
- Runtime esperado: `Node 22.11.0`, `npm >=10`.
- Contenedores existentes: `Dockerfile` multi-stage con `node:22.11.0-alpine`.
- CI/CD observado: `.github/workflows/docker.yml` construye y publica imagen Docker.
- Entradas principales:
  - servidor HTTP/WebSocket: `src/server/index.js`
  - cliente web: `src/client/index.js`
  - mundos: `src/core/createServerWorld.js`, `src/core/createClientWorld.js`, `src/core/createNodeClientWorld.js`, `src/core/createViewerWorld.js`
- Stack backend:
  - `fastify`, `@fastify/websocket`, `@fastify/cors`, `@fastify/static`, `@fastify/multipart`
  - persistencia en `better-sqlite3` por defecto y `pg`/`knex` opcional
  - assets locales o S3
- Auth/session:
  - JWT en `src/core/utils-server.js`
  - el token viaja en query string al WebSocket
  - si no hay token válido, el servidor crea usuario anónimo y emite nuevo JWT
- Superficies sensibles:
  - `/ws`
  - `/api/upload`
  - `/api/upload-check`
  - render inicial `/`
  - carga de modelos/scripts remotos
  - ejecución de scripts de mundo en SES

## Metodología

- Reconocimiento manual del repo, scripts, Dockerfile, CI y superficies expuestas.
- Instalación reproducible de dependencias dentro de Docker, sin depender de Node del host.
- `npm audit` y revisión manual de dependencias directas/runtime.
- `npm outdated` para debt útil de actualización.
- `npm run build` dentro de Docker.
- `npm run lint` dentro de Docker para medir señal/noise.
- análisis estático con `rg` focalizado y `semgrep` con reglas temporales específicas del repo.
- revisión manual de flujos de auth, WebSocket, settings, uploads, loaders y sandbox de scripts.

## Limitaciones

- El entorno local de Node del host no se utilizó; todo lo relacionado con Node se ejecutó en Docker.
- No hay script de tests en `package.json`, por lo que no se ejecutó una suite automatizada de tests.
- `npm run lint` produce mucho ruido existente y no fue una fuente primaria de hallazgos.
- No se intentó explotación ofensiva contra terceros ni contra infraestructura externa.
- Los hallazgos marcados como `no verificado` o `probable` no pudieron cerrarse completamente sin levantar un entorno de prueba más controlado o sin instrumentación adicional.

## Top 10 hallazgos priorizados

1. `HFY-001` `High` `High confidence`
   Reenvío WebSocket sin autorización para `playerTeleport`, `playerPush` y `playerSessionAvatar`.

2. `HFY-002` `High` `High confidence`
   Modificación arbitraria de entidades de jugador vía `entityModified` sin validar ownership/permisos.

3. `HFY-003` `High` `High confidence`
   XSS persistente en metadata HTML (`title`, `desc`, `image`) servida por `/`.

4. `HFY-004` `High` `High confidence`
   SSRF por carga remota de `model`/`script` en el servidor; además ejecuta scripts remotos dentro del sandbox de Hyperfy.

5. `HFY-005` `High` `High confidence`
   DoS alcanzable en uploads por `@fastify/multipart` vulnerable + endpoint sin auth + buffering completo en memoria.

6. `HFY-006` `High` `Medium confidence`
   Aislamiento de scripts debilitado por `ses@1.10.0` vulnerable y `lockdown` relajado.

7. `HFY-007` `Medium` `High confidence`
   Si `ADMIN_CODE` falta, todos los usuarios heredan permisos efectivos de admin/builder.

8. `HFY-008` `Medium` `High confidence`
   Endpoint `/status` expone IDs, nombres y posiciones de usuarios conectados sin autenticación.

9. `HFY-009` `Medium` `High confidence`
   API key hardcodeada en `ServerAI`.

10. `HFY-010` `Medium` `Medium confidence`
    Riesgo de supply chain por `fastify` y `ses` directamente expuestos a rutas/features usadas en producción; `lodash-es` y `esbuild` aparecen con menor alcanzabilidad práctica.

## Quick wins

- Bloquear en servidor cualquier acción WebSocket dirigida a otro `networkId` salvo chequeo explícito de autorización.
- En `onEntityModified`, verificar ownership y tipo de entidad antes de aplicar cambios.
- Escapar HTML/atributos antes de interpolar metadata del mundo en `index.html`.
- Deshabilitar o restringir por allowlist la carga remota de `model` y `script` desde el servidor.
- Subir como mínimo `@fastify/multipart`, `fastify` y `ses`.
- Exigir `ADMIN_CODE` en producción y fallar el arranque si está ausente.
- Cerrar `/status` y `/api/upload*` detrás de auth/rate limiting.

## Riesgos que requieren revisión manual posterior

- Qué actores pueden crear/modificar blueprints en despliegues reales y si hay flujos indirectos de import/export que permitan inyectar URLs remotas sin ser builder.
- Si el advisory de `ses` puede degradar el sandbox lo suficiente como para afectar integridad del servidor más allá del ámbito previsto por la app.
- Si `fastify` se despliega detrás de proxies que vuelvan relevante el advisory de spoofing de `request.host`/`request.protocol`.
- Si los settings del mundo (`title`, `desc`, `image`) son editables por builders no confiables en instancias multi-tenant.
- Si el `.env` local observado existe también en ramas/deployments externos o fue sólo un artefacto local no versionado.
