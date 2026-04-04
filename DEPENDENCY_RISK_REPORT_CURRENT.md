# Dependency Risk Report Current

## Metodo

Validacion ejecutada en contenedor Docker con Node `22.11.0`, no usando el Node del host.

Comandos relevantes:

- `docker run --rm -v d:/my/tl-hyperfy:/work -w /work node:22.11.0 bash -lc "npm audit --omit=dev --json"`
- `docker run --rm -v d:/my/tl-hyperfy:/work -w /work node:22.11.0 bash -lc "npm ls --omit=dev @fastify/multipart fastify ses lodash-es jsonwebtoken @aws-sdk/client-s3 fast-xml-parser jws lodash esbuild glob minimatch tar-fs ajv"`
- `docker run --rm -v d:/my/tl-hyperfy:/work -w /work node:22.11.0 bash -lc "npm run build"`

## Estado actual del audit

`npm audit --omit=dev` reporto:

- 1 critical
- 23 high
- 3 moderate
- 1 low

Triage manual:

- parte importante del ruido no es prioridad runtime real,
- el bloque mas relevante hoy para runtime es:
  - `@aws-sdk/client-s3@3.859.0` -> `@aws-sdk/core@3.858.0` -> `fast-xml-parser@5.2.5`
  - `lodash-es@4.17.21`
  - `jsonwebtoken@9.0.2` por arbol con `jws@3.2.2`

## Diferencias relevantes respecto del analisis previo

Mejoras confirmadas:

- `@fastify/multipart` ya esta en `9.4.0`
- `fastify` ya esta en `5.8.4`
- `ses` ya esta en `1.15.0`
- build en Docker actual: **ok**

Eso hace que esos paquetes ya no sean el centro del riesgo actual.

## Dependencias corregidas o claramente mejoradas

### `@fastify/multipart`

- Estado: Corregido
- Version actual: `9.4.0`
- Comentario: no aparece como hallazgo directo en audit runtime actual

### `fastify`

- Estado: Corregido
- Version actual: `5.8.4`
- Comentario: no aparece como hallazgo directo en audit runtime actual

### `ses`

- Estado: Corregido en version
- Version actual: `1.15.0`
- Comentario: la deuda de dependencia bajo, pero la configuracion de uso sigue parcial

## Dependencias pendientes

### `@aws-sdk/client-s3`

- Estado: Sigue vulnerable
- Version actual: `3.859.0`
- Severidad audit: High
- Cadena relevante:
  - `@aws-sdk/client-s3@3.859.0`
  - `@aws-sdk/core@3.858.0`
  - `fast-xml-parser@5.2.5`
- Alcance real: runtime si se usa backend S3
- Prioridad: Alta

### `fast-xml-parser`

- Estado: Sigue vulnerable
- Version actual observada: `5.2.5`
- Severidad audit: Critical/High segun advisory chain
- Alcance real: transitivo via AWS SDK
- Prioridad: Alta

### `lodash-es`

- Estado: Sigue vulnerable
- Version actual: `4.17.21`
- Severidad audit: High
- Alcance real: runtime directo
- Prioridad: Alta

### `jsonwebtoken` / `jws`

- Estado: Sigue vulnerable
- Version actual:
  - `jsonwebtoken@9.0.2`
  - `jws@3.2.2`
- Severidad audit: High en `jws`
- Alcance real: runtime directo en auth (`createJWT`/`readJWT`)
- Prioridad: Alta

## Vulnerables pero no claramente alcanzables

### `glob` / `minimatch`

- Via: `@fastify/static@8.0.3`
- Comentario: el advisory mas severo de `glob` es CLI-oriented; no vi uso directo del CLI
- Prioridad: Baja

### `ajv`

- Via: fastify compiler/stringify chain
- Comentario: audit habla de `$data`; no verifique uso efectivo de esa opcion
- Prioridad: Baja-Media

### `tar-fs`

- Via: `better-sqlite3` -> `prebuild-install`
- Comentario: parece mas install-time que runtime
- Prioridad: Baja

### `esbuild`

- Via: tooling/build
- Comentario: relevante para dev server/tooling, no para runtime principal
- Prioridad: Baja

## Siguiente lote sugerido

1. Actualizar `@aws-sdk/client-s3` y confirmar eliminacion del arbol vulnerable de `fast-xml-parser`.
2. Actualizar `lodash-es`.
3. Revisar remediacion viable para `jsonwebtoken`/`jws` sin romper compatibilidad de tokens.
4. Dejar `glob/minimatch`, `tar-fs`, `esbuild` para un lote posterior salvo que el threat model incluya toolchain local/CI como prioridad alta.
