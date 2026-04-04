# Security Findings Current Detailed

## HYP-VAL-001 - Remote asset/script policy remains inconsistent and partially bypassable

- Estado actual: Regresion
- Severidad actual: High
- Confianza: High
- Explotabilidad practica actual: Media
- Alcance: backend / frontend / shared

### Evidencia

- `src/core/systems/ServerLoader.js:94-118`
- `src/core/utils-server.js:85-98`
- `src/core/systems/ClientLoader.js:101-110`
- `src/core/entities/App.js:95-99`
- `src/core/World.js:209-234`

### Explicacion tecnica

El backend ya no acepta de forma libre cualquier URL remota: requiere `ALLOW_REMOTE_ASSET_URLS=true`, valida esquema `http(s)` y bloquea hosts internos/localhost.

Pero esa politica no se aplica de manera consistente:

- El cliente sigue resolviendo y haciendo `fetch(url)` para cualquier URL que `world.resolveURL(...)` devuelva.
- Los blueprints siguen pudiendo referenciar `script`/`model` remotos porque en `onBlueprintAdded/onBlueprintModified` no hay validacion de URLs.
- Resultado actual: un mismo blueprint puede quedar bloqueado del lado servidor y seguir cargando/ejecutando contenido remoto del lado cliente.

### Impacto actual

- Riesgo residual de ejecucion de scripts remotos en clientes.
- Inconsistencia backend/cliente que rompe el supuesto de seguridad del fix SSRF.
- Si se habilita `ALLOW_REMOTE_ASSET_URLS=true` sin `ALLOWED_REMOTE_ASSET_HOSTS`, el backend vuelve a aceptar cualquier host publico no interno.

### Recomendacion siguiente

Aplicar una unica politica de URLs al momento de persistir blueprints/settings y reutilizarla en server/client para evitar bypasses e inconsistencias.

## HYP-VAL-002 - `customAvatars` is not enforced server-side

- Estado actual: Sigue abierto
- Severidad actual: High
- Confianza: High
- Explotabilidad practica actual: Alta
- Alcance: backend / frontend / shared

### Evidencia

- `src/core/systems/ClientBuilder.js:1019-1022`
- `src/core/systems/ServerNetwork.js:224-275`
- `src/core/systems/ServerNetwork.js:468-514`
- `src/core/entities/PlayerLocal.js:1222-1228`
- `src/core/entities/PlayerRemote.js:96-108`
- `src/core/entities/PlayerRemote.js:224-237`

### Explicacion tecnica

La restriccion de `customAvatars` se verifica en el cliente para el flujo de upload de `.vrm`, pero el servidor:

- acepta `avatar` en el handshake del socket y lo guarda en `sessionAvatar`,
- permite `sessionAvatar` y `avatar` en la allowlist de self-modify para jugadores,
- no verifica `world.settings.customAvatars` antes de aceptar esos cambios.

En la practica, un usuario puede usar el socket o el cliente actual para establecer un avatar custom o remoto aunque la setting este deshabilitada.

### Impacto actual

- Bypass directo de una politica de mundo.
- Carga remota de avatares en otros clientes.
- Seguridad de UI en lugar de seguridad de servidor.

### Recomendacion siguiente

Enforcement en servidor para handshake, `playerSessionAvatar` y `entityModified` sobre `avatar/sessionAvatar`, con excepciones explicitas solo para roles autorizados.

## HYP-VAL-003 - SES/lockdown hardening improved but remains relaxed

- Estado actual: Parcialmente corregido
- Severidad actual: High
- Confianza: High
- Explotabilidad practica actual: Media
- Alcance: shared

### Evidencia

- `src/core/lockdown.js:3-22`
- `src/core/systems/Scripts.js:24-41`
- `src/core/systems/Scripts.js:65-70`
- `src/core/entities/App.js:395-409`

### Explicacion tecnica

La version de `ses` subio a `1.15.0` y `errorTaming` paso a `safe`, lo cual es una mejora real.

Sin embargo:

- sigue activo `__hardenTaming__: 'unsafe'`,
- los scripts siguen ejecutandose en `Compartment`,
- el runtime expuesto al script incluye `fetch`, timers, `console`, objetos 3D y `URL.createObjectURL`.

No observo un escape confirmado desde el compartimento con la evidencia actual, pero el modelo de aislamiento sigue priorizando compatibilidad por encima de dureza maxima.

### Impacto actual

- El riesgo bajo scripts no confiables bajo control de builders sigue siendo significativo.
- La mejora es real, pero no alcanza para considerar la sandbox cerrada.

### Recomendacion siguiente

Planificar un lote dedicado de hardening de SES: eliminar `__hardenTaming__: 'unsafe'`, revisar dependencias del editor y reducir el API surface expuesto al compartimento.

## HYP-VAL-004 - Upload path is improved but still only partially hardened against abuse

- Estado actual: Parcialmente corregido
- Severidad actual: Medium
- Confianza: High
- Explotabilidad practica actual: Media
- Alcance: backend

### Evidencia

- `src/server/index.js:159-165`
- `src/server/index.js:186-224`
- `src/core/systems/ClientNetwork.js:48-68`
- `src/server/AssetsLocal.js:32-38`
- `src/server/AssetsS3.js:192-207`

### Explicacion tecnica

Mejoras efectivas observadas:

- JWT obligatorio para `/api/upload` y `/api/upload-check`
- limites multipart (`files`, `fields`, `parts`, `fileSize`)
- handler usa archivo temporal y `uploadPath(...)`

Pero el hardening sigue parcial:

- no hay rate limiting,
- no hay cuotas por usuario,
- no hay validacion de tipo real o contenido,
- el flujo sigue siendo basado en almacenamiento temporal del multipart, no streaming application-level con decision temprana por tipo.

### Impacto actual

El riesgo de DoS bajo uploads bajo autenticacion bajo mucho frente al estado previo, pero no esta totalmente resuelto frente a abuso repetido o almacenamiento transitorio.

### Recomendacion siguiente

Agregar controles de abuso y validacion de contenido. Si el objetivo es cerrar DoS de upload, el siguiente paso ya no es auth sino control de throughput y tipos permitidos.

## HYP-VAL-005 - Insecure defaults remain in dev/local mode

- Estado actual: Parcialmente corregido
- Severidad actual: Medium
- Confianza: High
- Explotabilidad practica actual: Alta en entornos mal desplegados
- Alcance: backend / infra

### Evidencia

- `src/server/index.js:57-61`
- `.env.example:7-12`
- `src/core/systems/Settings.js:26-27`

### Explicacion tecnica

El cambio principal es bueno: en produccion el server exige `ADMIN_CODE`.

Pero siguen defaults inseguros para entornos locales o despliegues descuidados:

- si falta `ADMIN_CODE` fuera de produccion, todos quedan efectivamente admin,
- `.env.example` sigue documentando ese comportamiento,
- `.env.example` sigue usando `JWT_SECRET=hyper`.

### Impacto actual

No es una falla critica del codigo productivo si el despliegue es correcto, pero sigue siendo una trampa operacional de alto riesgo para instalaciones informales.

### Recomendacion siguiente

Endurecer `.env.example`, diferenciar ejemplos de dev vs production y considerar un modo dev explicito en lugar de inferir inseguridad por ausencia de `ADMIN_CODE`.

## HYP-VAL-006 - Runtime dependency risk remains in auth and S3 paths

- Estado actual: Sigue abierto
- Severidad actual: High
- Confianza: Medium
- Explotabilidad practica actual: Media
- Alcance: dependency

### Evidencia

- `src/core/utils-server.js:114-128`
- `package-lock.json` muestra:
  - `@fastify/multipart@9.4.0`
  - `fastify@5.8.4`
  - `jsonwebtoken@9.0.2`
  - `lodash-es@4.17.21`
  - `ses@1.15.0`
- `npm audit --omit=dev --json` en Docker
- `npm ls --omit=dev ...` en Docker

### Explicacion tecnica

Estado actual de dependencias revisadas:

- `@fastify/multipart`: sin hallazgo directo actual
- `fastify`: sin hallazgo directo actual
- `ses`: sin hallazgo directo actual
- `lodash-es`: sigue vulnerable segun audit
- `jsonwebtoken`: el paquete no aparece directo, pero el arbol usado por auth trae `jws@3.2.2` auditado
- `@aws-sdk/client-s3`: sigue trayendo `@aws-sdk/core@3.858.0` y `fast-xml-parser@5.2.5`, ambos auditados

### Impacto actual

- Riesgo relevante en el camino de auth (`jwt.verify`) y en la rama S3 si se usa almacenamiento remoto.
- Parte del resto del ruido del audit parece ser tooling o install-time, no runtime central.

### Recomendacion siguiente

Priorizar actualizacion de `@aws-sdk/client-s3` y `lodash-es`, y revisar la remediacion mas segura para el arbol de `jsonwebtoken`/`jws`.
