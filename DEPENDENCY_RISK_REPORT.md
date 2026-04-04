# Hyperfy Dependency Risk Report

## Base del análisis

- Package manager: `npm`
- Lockfile: `package-lock.json`
- Runtime esperado: `node 22.11.0`, `npm >=10`
- Instalación reproducible usada en auditoría: `npm ci` dentro de Docker `node:22.11.0`

## Resumen interpretado de `npm audit`

Resultado de `npm audit --omit=dev --json`:

- Total: `31`
- Critical: `1`
- High: `26`
- Moderate: `3`
- Low: `1`

El número bruto es alto, pero no todas las entradas tienen el mismo valor para priorización defensiva. En Hyperfy las dependencias más relevantes no son las que tienen más CVEs, sino las que caen justo sobre superficies reales del código:

- `@fastify/multipart`
- `fastify`
- `ses`

## Dependencias críticas por contexto

### 1. `@fastify/multipart@9.0.1`

- Estado: directa, runtime
- Advisory: `1101550`
- Título: `Unlimited consumption of resources in @fastify/multipart`
- Rango afectado: `>=9.0.0 <9.0.3`
- Alcanzabilidad: alta

Justificación:

- El proyecto registra `multipart` en `src/server/index.js`.
- `/api/upload` es accesible sin auth en el código revisado.
- La ruta concatena el archivo completo en memoria.

Conclusión:

No es sólo “sale en audit”; está directamente acoplado a una ruta expuesta y a una implementación que amplifica el riesgo.

### 2. `fastify@5.2.0`

- Estado: directa, runtime
- Advisories relevantes:
  - `1105120` invalid content-type parsing / validation bypass
  - `1112877` content-type header tab character validation bypass
  - `1115367` spoofing de `request.protocol`/`request.host`
  - `1112876` DoS por `sendWebStream`
- Alcanzabilidad: media

Justificación:

- Hyperfy usa Fastify como core HTTP/WS.
- No encontré una dependencia fuerte de validación de schemas que vuelva inmediatamente críticos los bypasses de parsing.
- El advisory de spoofing sería más importante detrás de reverse proxy y si el código confiara en host/protocol de request.

Conclusión:

Es deuda real de runtime, pero por debajo de `multipart` y `ses` en urgencia contextual.

### 3. `ses@1.10.0`

- Estado: directa, runtime
- Advisory: `1103932`
- Título: `ses's global contour bindings leak into Compartment lexical scope`
- Rango afectado: `<1.12.0`
- Alcanzabilidad: media-alta

Justificación:

- Hyperfy usa `Compartment` para ejecutar scripts del mundo.
- El sandbox es una frontera de seguridad central del producto.

Conclusión:

Aunque no se verificó un escape concreto, esta dependencia es especialmente sensible por la función que cumple.

## Dependencias con riesgo presente pero menor alcanzabilidad práctica

### `lodash-es@4.17.21`

- Advisories reportados:
  - prototype pollution en `_.unset` y `_.omit`
  - code injection vía `_.template`
- Alcanzabilidad observada: baja a media

Interpretación:

- Durante la revisión no apareció una ruta concreta usando `_.template`.
- Tampoco se confirmó una ruta exploitable por pollution ligada a `_.omit`/`_.unset` con input de atacante.

Conclusión:

Actualizar sí, pero no lo priorizaría por encima de `multipart`, `fastify` y `ses`.

### `esbuild@0.24.0`

- Advisory: dev server permitía requests arbitrarias y lectura de respuestas
- Alcance: dev-only
- Alcanzabilidad observada: baja para producción

Conclusión:

Importa para entornos de desarrollo y estaciones de trabajo, no como riesgo principal del runtime productivo.

## Dependencias directas stale que conviene mover aunque no aparezcan como hallazgo principal

`npm outdated --json` mostró deuda significativa. Las más útiles para un lote inicial:

- `@aws-sdk/client-s3` `3.859.0 -> 3.1024.0`
- `@fastify/multipart` `9.0.1 -> 9.4.0`
- `fastify` `5.2.0 -> 5.8.4`
- `lodash-es` `4.17.21 -> 4.18.1`
- `ses` `1.10.0 -> 1.15.0`
- `esbuild` `0.24.0 -> 0.24.2` o más nuevo tras validación de build

## Scripts y supply chain hygiene

Observaciones:

- No se observó `postinstall` sospechoso en `package.json`.
- No se detectó monorepo ni combinaciones complejas de lockfiles.
- El `Dockerfile` ya fija una base razonable (`node:22.11.0-alpine`), útil para reproducibilidad.
- El CI visible sólo construye imagen; no se observan escaneos de dependencias o SCA en workflow.

## Riesgos alcanzables vs no alcanzables

### Alcanzables / relevantes ya mismo

- `@fastify/multipart`
- `ses`
- parte del riesgo de `fastify`

### Presentes pero no demostrados como explotables en este contexto

- `lodash-es`
- parte del advisory de `fastify` ligada a proxy trust o schema validation no usada de forma evidente
- `esbuild` fuera de producción

## Propuesta de actualización por lotes

### Lote 1 - Hot patch de seguridad runtime

- `@fastify/multipart`
- `fastify`
- `ses`

Objetivo:

Cerrar los advisories directamente conectados con uploads, parsing HTTP y sandbox.

### Lote 2 - Hardening de runtime y libs muy usadas

- `lodash-es`
- `jsonwebtoken`
- `@aws-sdk/client-s3`

Objetivo:

Reducir deuda de librerías transversales antes de que se acumulen incompatibilidades mayores.

### Lote 3 - Tooling / build

- `esbuild`
- `eslint` y plugins
- resto del ecosistema de build

Objetivo:

Mejorar seguridad de developer tooling sin mezclarlo con fixes urgentes del runtime.

## Recomendación final

Priorizar dependencia por dependencia según exposición real del código, no por severidad bruta del audit. En Hyperfy, los upgrades con mejor retorno inmediato son `@fastify/multipart`, `fastify` y `ses`.
