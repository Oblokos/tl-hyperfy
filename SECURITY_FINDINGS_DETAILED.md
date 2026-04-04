# Hyperfy Security Findings Detailed

## HFY-001 - Reenvío WebSocket a otros jugadores sin autorización

- Severidad: High
- Confianza: High
- Estado: Confirmado
- Alcance: backend, shared
- Tipo: authz / realtime integrity
- Explotabilidad práctica: alta
- Evidencia:
  - `src/core/systems/ServerNetwork.js:545-554`
  - `src/core/extras/createPlayerProxy.js:60-86`
  - `src/core/extras/createPlayerProxy.js:147-159`

### Explicación técnica

El servidor recibe paquetes `playerTeleport`, `playerPush` y `playerSessionAvatar` y reenvía el contenido al `networkId` indicado por el cliente sin validar si el emisor está autorizado a controlar al objetivo. El cliente expone además proxies que envían exactamente esos mensajes cuando el jugador destino no es local.

### Precondición de ataque

El atacante necesita una conexión válida al WebSocket y conocer o inferir el `networkId`/owner del jugador objetivo, información que es observable en el snapshot y en el estado sincronizado.

### Impacto real

- forzar teleports de otros jugadores,
- aplicar pushes no solicitados,
- alterar el `sessionAvatar` de la víctima,
- romper integridad de gameplay y confianza entre clientes.

### Reproducción local segura

1. Levantar dos clientes contra un mundo local.
2. Desde uno de ellos, interceptar o emitir manualmente un paquete `playerTeleport` o `playerPush` con `networkId` del otro jugador.
3. Observar que el servidor reenvía la acción al socket objetivo.

### Mitigación sugerida

Resolver autorización en servidor por actor y recurso: sólo el dueño del player, o un rol explícito de moderación, debería poder enviar acciones dirigidas a ese `networkId`.

## HFY-002 - Modificación arbitraria de entidades de jugador vía `entityModified`

- Severidad: High
- Confianza: High
- Estado: Confirmado
- Alcance: backend, shared
- Tipo: authz / integrity
- Explotabilidad práctica: alta
- Evidencia:
  - `src/core/systems/ServerNetwork.js:466-489`
  - `src/core/systems/ServerNetwork.js:262-276`

### Explicación técnica

`onEntityModified` toma `data.id`, busca la entidad y aplica `entity.modify(data)` sin validar que el socket emisor sea dueño de la entidad o tenga permisos suficientes. Para entidades `player`, además persiste cambios de `name` y `avatar` a la tabla `users`, con lo que el impacto no es sólo transient.

### Precondición de ataque

Conectarse al WebSocket y conocer el `id` de otro jugador, visible en el snapshot/estado compartido.

### Impacto real

- Cambio no autorizado de nombre/avatar de otros usuarios.
- Corrupción de integridad del estado sincronizado.
- Persistencia no autorizada de atributos de perfil.

### Reproducción local segura

1. Con dos clientes locales, obtener el `id` de la otra entidad `player`.
2. Emitir un paquete `entityModified` con `{ id: <victima>, name: "..." }`.
3. Verificar que el cambio se replica y además se persiste en base de datos.

### Mitigación sugerida

Añadir control de ownership y listas de campos permitidos por tipo de entidad. Para `player`, aceptar sólo campos autorreferidos y validar el actor.

## HFY-003 - XSS persistente en metadata HTML del mundo

- Severidad: High
- Confianza: High
- Estado: Confirmado
- Alcance: backend, frontend
- Tipo: XSS
- Explotabilidad práctica: media
- Evidencia:
  - `src/server/index.js:96-107`
  - `src/core/systems/ServerNetwork.js:507-511`
  - `src/client/public/index.html:5-18`
  - `src/core/systems/Settings.js:73-87`

### Explicación técnica

El servidor lee `title`, `desc` e `image` desde `world.settings` y los inserta en la plantilla HTML usando `replaceAll` sin escaping. Los placeholders se usan dentro de `<title>` y atributos `content="..."` de meta tags. Un valor malicioso puede romper el contexto HTML/atributo e inyectar markup o script.

Los settings se modifican desde `onSettingsModified` y quedan persistidos. Por diseño, builders pueden cambiar settings del mundo.

### Precondición de ataque

Ser builder o conseguir modificar settings del mundo por otra vía legítima. En despliegues donde builders no sean plenamente confiables, el vector es práctico.

### Impacto real

- XSS persistente en la página raíz del mundo.
- Robo de tokens de sesión del navegador o acciones en nombre del visitante, según el contexto final del cliente.
- Defacement y phishing dentro del mismo origin.

### Reproducción local segura

1. En un mundo local, establecer `title` a una cadena de prueba que cierre el contexto HTML, por ejemplo una secuencia inocua que permita observar el break-out en el HTML devuelto.
2. Solicitar `/`.
3. Inspeccionar la respuesta HTML y verificar la inyección sin necesidad de ejecutar payloads ofensivos.

### Mitigación sugerida

Escapar por contexto (`<title>`, atributo HTML, URL) o usar un render/template engine que preserve escaping por defecto.

## HFY-004 - SSRF por carga remota de modelos/scripts y ejecución de script remoto en servidor

- Severidad: High
- Confianza: High
- Estado: Confirmado para SSRF; no verificado para escape del sandbox
- Alcance: backend, shared
- Tipo: SSRF / remote content execution
- Explotabilidad práctica: media
- Evidencia:
  - `src/core/World.js:209-235`
  - `src/core/systems/ServerLoader.js:64-82`
  - `src/core/systems/ServerLoader.js:89-178`
  - `src/core/entities/App.js:84-99`
  - `src/core/entities/App.js:139-142`
  - `src/core/systems/Scripts.js:24-69`

### Explicación técnica

`resolveURL()` acepta `http://`, `https://`, `//`, rutas relativas y hasta strings desnudos que convierte en `https://...`. El `ServerLoader` usa `fetch()` para cargar `model` y `script` remotos en el backend. Si el blueprint referencia un `script`, el código descargado pasa por `this.world.scripts.evaluate(...)` y luego se ejecuta con `script.exec(...)`.

Esto confirma dos propiedades:

- el servidor puede ser inducido a hacer requests HTTP(S) arbitrarios,
- el servidor ejecuta lógica remota dentro del sandbox de Hyperfy.

### Precondición de ataque

Poder introducir o modificar un blueprint con URL remota en `model` o `script`. En el estado revisado eso parece plausible para builders y posiblemente para importaciones de contenido si existen flujos que persisten blueprints externos.

### Impacto real

- SSRF hacia servicios internos o metadata endpoints si el deployment lo permite.
- Carga de contenido/script remoto no versionado ni confiable.
- Riesgo ampliado si el sandbox SES falla o queda debilitado por dependencias/configuración.

### Reproducción local segura

1. Servir localmente un `.glb` o script benigno desde un servidor HTTP de prueba.
2. Crear o modificar un blueprint local para que apunte a esa URL.
3. Observar en logs del servidor de prueba que Hyperfy realiza la descarga desde backend.

### Mitigación sugerida

Deshabilitar por defecto URLs remotas en servidor o permitir sólo `asset://`/allowlists explícitas. Separar claramente fetch de cliente y fetch de servidor.

## HFY-005 - DoS de uploads alcanzable por endpoint abierto y buffering completo en memoria

- Severidad: High
- Confianza: High
- Estado: Confirmado
- Alcance: backend, dependency
- Tipo: DoS
- Explotabilidad práctica: alta
- Evidencia:
  - `src/server/index.js:131-167`
  - `src/server/index.js:170-172`
  - `package.json:41`
  - `npm audit`: `@fastify/multipart` advisory `1101550`

### Explicación técnica

El servidor registra `@fastify/multipart@9.0.1`, versión afectada por `Unlimited consumption of resources in @fastify/multipart` (`>=9.0.0 <9.0.3`). Además, `/api/upload`:

- no exige autenticación,
- acepta hasta 200 MB por archivo,
- acumula todos los chunks en `chunks[]`,
- hace `Buffer.concat(chunks)` antes de subir.

La implementación amplifica el advisory del paquete porque cada request puede disparar asignaciones grandes en memoria del proceso.

### Precondición de ataque

Acceso HTTP al servidor. No requiere credenciales según el código revisado.

### Impacto real

- agotamiento de memoria,
- degradación severa del proceso Node,
- caída del servicio bajo requests grandes o concurrentes.

### Reproducción local segura

Enviar un multipart de prueba de gran tamaño o varias subidas concurrentes contra un entorno local y observar crecimiento de memoria/latencia. Hacerlo sólo en laboratorio local.

### Mitigación sugerida

Actualizar `@fastify/multipart`, exigir auth/rate limiting, validar tamaño real desde configuración y procesar streams sin concatenar el archivo completo en memoria.

## HFY-006 - El sandbox de scripts depende de un `ses` vulnerable y de `lockdown` relajado

- Severidad: High
- Confianza: Medium
- Estado: Probable
- Alcance: backend, dependency
- Tipo: sandbox / supply chain
- Explotabilidad práctica: media
- Evidencia:
  - `package.json:72`
  - `src/core/systems/Scripts.js:24-69`
  - `src/core/lockdown.js:1-20`
  - `npm audit`: `ses` advisory `1103932`

### Explicación técnica

Hyperfy ejecuta scripts de mundo en `Compartment`. La app fija `ses@1.10.0`, afectado por el advisory `ses's global contour bindings leak into Compartment lexical scope` (`<1.12.0`). Además, `lockdown.js` habilita opciones relajadas como `errorTaming: 'unsafe'` y `__hardenTaming__: 'unsafe'`.

No confirmé un escape concreto del sandbox en este repositorio, pero el riesgo es material porque la feature afectada es central: aislamiento de scripts de usuario tanto en servidor como en cliente.

### Precondición de ataque

Poder conseguir que el servidor ejecute un script de mundo controlado por el atacante, algo que se cruza con `HFY-004`.

### Impacto real

- Reducción de garantías del sandbox.
- Mayor impacto de cualquier bug lógico en el runtime de scripts.
- Posible aumento del blast radius frente a scripts maliciosos o comprometidos.

### Reproducción local segura

No verificado a nivel exploit. La confirmación actual es contextual: el package vulnerable está instalado y el código usa exactamente la funcionalidad afectada.

### Mitigación sugerida

Actualizar `ses` y revisar la necesidad real de las opciones `unsafe` en producción. Revalidar el modelo de confianza de scripts después del upgrade.

## HFY-007 - Fallback inseguro: sin `ADMIN_CODE` todos los usuarios pasan a ser admin efectivos

- Severidad: Medium
- Confianza: High
- Estado: Confirmado
- Alcance: backend, shared
- Tipo: authz / insecure defaults
- Explotabilidad práctica: alta si hay misconfiguración
- Evidencia:
  - `src/server/index.js:35-37`
  - `src/core/systems/Settings.js:22-28`
  - `src/core/entities/PlayerRemote.js:123-130`
  - `src/core/entities/PlayerLocal.js:408-415`

### Explicación técnica

Si `ADMIN_CODE` no está definido, el servidor sólo emite un warning. `Settings.effectiveRank` devuelve `Ranks.ADMIN` cuando `hasAdminCode` es falso, y las verificaciones `isAdmin()`/`isBuilder()` elevan al jugador usando `Math.max(this.data.rank, this.world.settings.effectiveRank)`.

### Precondición de ataque

Deployment con `ADMIN_CODE` ausente o mal configurado.

### Impacto real

- Cualquier usuario puede operar como builder/admin.
- Se vuelven triviales cambios de settings, blueprints, entidades y otras acciones administrativas.

### Reproducción local segura

Iniciar el servidor local sin `ADMIN_CODE` y observar el warning; luego verificar que un usuario estándar puede ejecutar acciones reservadas.

### Mitigación sugerida

Fallar el arranque si `ADMIN_CODE` falta en producción o introducir un modo explícito `dev/insecure` separado.

## HFY-008 - `/status` expone datos de presencia sin autenticación

- Severidad: Medium
- Confianza: High
- Estado: Confirmado
- Alcance: backend
- Tipo: information disclosure
- Explotabilidad práctica: alta
- Evidencia:
  - `src/server/index.js:194-210`

### Explicación técnica

El endpoint `/status` devuelve `connectedUsers` con `id`, `position` y `name` de cada jugador conectado, además de `commitHash` y estado de protección. No se observa auth antes de responder.

### Precondición de ataque

Acceso HTTP al servicio.

### Impacto real

- Filtrado de presencia y telemetría básica de usuarios.
- Facilita enumeración y recon para abusos posteriores sobre la superficie WebSocket.

### Reproducción local segura

Solicitar `GET /status` en un entorno local con usuarios conectados y revisar la respuesta JSON.

### Mitigación sugerida

Restringir el endpoint a administración, minimizar el payload o exponer sólo health agregada sin datos de usuarios.

## HFY-009 - API key hardcodeada en `ServerAI`

- Severidad: Medium
- Confianza: High
- Estado: Confirmado para presencia; no verificado para uso en runtime
- Alcance: backend
- Tipo: secrets
- Explotabilidad práctica: baja a media
- Evidencia:
  - `src/core/systems/ServerAI.js:342-345`
  - `src/core/systems/ServerAI.js:349-357`

### Explicación técnica

La clase `Comput3Client` inicializa `this.apiKey` con un valor literal embebido en código. No encontré evidencia de instanciación actual de esa clase durante el análisis, así que el hallazgo principal es exposición de secreto en fuente y en historial, no abuso runtime confirmado.

### Precondición de ataque

Acceso al código fuente o a artefactos que lo contengan.

### Impacto real

- Reutilización del secreto por terceros.
- Coste, abuso de API o bloqueo de cuenta asociada.
- Señal de higiene débil de secretos en repositorio.

### Reproducción local segura

No requiere reproducción adicional: basta revisar el archivo.

### Mitigación sugerida

Revocar/rotar la credencial, moverla a variables de entorno y buscar exposición histórica en commits/artefactos.

## HFY-010 - Riesgo de supply chain relevante en `fastify` y deuda menor en otras dependencias

- Severidad: Medium
- Confianza: Medium
- Estado: Confirmado a nivel dependencia; alcanzabilidad parcial
- Alcance: dependency
- Tipo: supply chain
- Explotabilidad práctica: media a baja según paquete
- Evidencia:
  - `package.json:39-43`
  - `package.json:52`
  - `package.json:60`
  - `package.json:72`
  - `npm audit --omit=dev --json`

### Explicación técnica

El runtime reporta 31 vulnerabilidades (`1 critical`, `26 high`, `3 moderate`, `1 low`) sin contar dev dependencies. Las más relevantes por contexto real son:

- `@fastify/multipart`: alta y alcanzable por uso directo del upload.
- `fastify`: múltiples advisories de parsing/validation bypass y spoofing; no todos se probaron como explotables en este código.
- `ses`: alta y directamente relevante por uso de `Compartment`.

En cambio, `lodash-es` aparece con advisories de `_.template`, `_.omit` y `_.unset`, pero durante la revisión no encontré una ruta clara y concreta que convierta esos CVEs en explotación práctica inmediata en Hyperfy. `esbuild` es dev-only y el advisory afecta el dev server.

### Precondición de ataque

Depende del paquete y del flujo afectado.

### Impacto real

La deuda de dependencias no es sólo cosmética: parte de ella cae exactamente sobre superficies expuestas en producción.

### Reproducción local segura

Se verificó mediante `npm audit` en Docker y revisión manual del código que consume esas dependencias.

### Mitigación sugerida

Priorizar upgrades por lotes:

- lote 1: `@fastify/multipart`, `fastify`, `ses`
- lote 2: `lodash-es`, `@aws-sdk/client-s3`, `jsonwebtoken`
- lote 3: `esbuild` y resto de tooling de build/dev

## Observaciones adicionales

- No se observó `.env` versionado en git durante esta revisión, pero sí un `.env` local con valores no placeholder en el workspace. Se trató como observación operativa local, no como leak confirmado del repositorio.
- No encontré uso directo de `child_process`, `exec`, `spawn`, `vm` o `dangerouslySetInnerHTML` en la superficie principal revisada.
