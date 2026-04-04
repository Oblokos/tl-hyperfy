# Analysis Commands Log

## Nota

Todos los comandos relacionados con Node/npm se ejecutaron dentro de Docker. El host local no se usó como runtime Node por restricción operativa del análisis.

## Reconocimiento del repositorio

```powershell
Get-ChildItem -Force
rg --files
git ls-files .env .env.example .nvmrc package-lock.json package.json src/server/index.js src/core/systems/ServerNetwork.js src/core/World.js src/core/systems/ServerLoader.js src/core/systems/Scripts.js src/core/extras/createPlayerProxy.js src/core/systems/Settings.js src/core/systems/ServerAI.js src/core/utils-server.js src/server/public/index.html
git status --short -- .env .env.example
```

## Lectura puntual de archivos y rangos

Se usaron varias variantes de este patrón para extraer líneas concretas sin editar archivos:

```powershell
$p='src/server/index.js'; $i=1; Get-Content $p | ForEach-Object { if ($i -ge 1 -and $i -le 260) { '{0,5}: {1}' -f $i, $_ }; $i++ }
```

Archivos inspeccionados de esta forma:

- `package.json`
- `Dockerfile`
- `.github/workflows/docker.yml`
- `.nvmrc`
- `.env`
- `.env.example`
- `src/server/index.js`
- `src/core/systems/ServerNetwork.js`
- `src/core/World.js`
- `src/core/systems/ServerLoader.js`
- `src/core/systems/Scripts.js`
- `src/core/extras/createPlayerProxy.js`
- `src/core/systems/Settings.js`
- `src/core/entities/App.js`
- `src/core/entities/PlayerRemote.js`
- `src/core/entities/PlayerLocal.js`
- `src/core/lockdown.js`
- `src/core/utils-server.js`
- `src/client/public/index.html`

## Búsquedas estáticas con `rg`

```powershell
rg -n "dangerouslySetInnerHTML|innerHTML|replaceAll\(|api/upload|upload-check|register\(cors\)|ADMIN_CODE|all users will have admin permissions|fetch\(|new Compartment|entity\.modify\(|playerTeleport|playerPush|playerSessionAvatar|JWT_SECRET|jsonwebtoken|new Function|eval\(|child_process|exec\(|spawn\(|vm\." src
rg --files | rg "index\.html$|public"
rg -n "\{title\}|\{desc\}|\{image\}|\{url\}" .
rg -n "effectiveRank|isBuilder\(|isAdmin\(|hasAdminCode|rank >=|rank >" src/core src/server
rg -n "set\(data\.key, data\.value\)|world\.settings\.title|world\.settings\.desc|world\.settings\.image" src
```

## Validación de Docker disponible

```powershell
docker --version
docker compose version
docker run --rm -v d:/my/tl-hyperfy:/work -w /work node:22.11.0-alpine node -v
```

## Instalación reproducible en contenedor

```powershell
docker run --rm -v d:/my/tl-hyperfy:/src:ro node:22.11.0 bash -lc "rm -rf /tmp/audit && mkdir -p /tmp/audit && tar -C /src --exclude=node_modules --exclude=.git -cf - . | tar -C /tmp/audit -xf - && cd /tmp/audit && npm ci --no-fund --no-audit"
```

Resultado:

- instalación completada en copia efímera del repo
- `695 packages` instalados

## Auditoría de dependencias

```powershell
docker run --rm -v d:/my/tl-hyperfy:/work -w /work node:22.11.0 bash -lc "npm audit --json"
docker run --rm -v d:/my/tl-hyperfy:/work -w /work node:22.11.0 bash -lc "npm audit --omit=dev --json"
docker run --rm -v d:/my/tl-hyperfy:/work -w /work node:22.11.0 bash -lc "npm ls --depth=0 --json"
docker run --rm -v d:/my/tl-hyperfy:/work -w /work node:22.11.0 bash -lc "npm outdated --json"
```

Parseo puntual del audit para paquetes críticos:

```powershell
$json = docker run --rm -v d:/my/tl-hyperfy:/work -w /work node:22.11.0 bash -lc 'npm audit --omit=dev --json'; $audit = $json | ConvertFrom-Json; $pkgs = '@fastify/multipart','fastify','ses','lodash-es','jsonwebtoken','esbuild'; $summary = [ordered]@{metadata=$audit.metadata.vulnerabilities; packages=[ordered]@{}}; foreach ($name in $pkgs) { $v = $audit.vulnerabilities.$name; if ($null -ne $v) { $via = @(); foreach ($x in $v.via) { if ($x -is [string]) { $via += $x } else { $via += ([ordered]@{source=$x.source; title=$x.title; severity=$x.severity; range=$x.range}) } }; $summary.packages[$name] = [ordered]@{severity=$v.severity; isDirect=$v.isDirect; via=$via} } }; $summary | ConvertTo-Json -Depth 10
```

## Build y lint

```powershell
docker run --rm -v d:/my/tl-hyperfy:/work -w /work node:22.11.0 bash -lc "npm run lint"
docker run --rm -v d:/my/tl-hyperfy:/work -w /work node:22.11.0 bash -lc "npm run build"
```

Resultado:

- `npm run lint`: falló con ruido existente del repo, poco útil como fuente primaria
- `npm run build`: completó correctamente

## Análisis estático automatizado

Archivo temporal agregado:

```text
.audit/semgrep-rules.yml
```

Ejecución:

```powershell
docker run --rm -v d:/my/tl-hyperfy:/src -w /src semgrep/semgrep semgrep --config .audit/semgrep-rules.yml --json
```

Resultado:

- semgrep ejecutó 4 reglas sobre 137 archivos analizados
- 26 matches totales
- los hallazgos finales usados en el reporte fueron triageados manualmente para reducir ruido

## Comandos fallidos o de señal baja

Intentos de parseo inline con quoting complejo para `node -e` dentro de Docker fallaron por comillas, por lo que se reemplazaron por parseo desde PowerShell:

```powershell
docker run --rm -v d:/my/tl-hyperfy:/work -w /work node:22.11.0 bash -lc "node -e '...'"
docker run --rm -v d:/my/tl-hyperfy:/work -w /work node:22.11.0 bash -lc "npm audit --omit=dev --json > /tmp/audit.json && node -e '...'"
```

## Observación metodológica

Se realizaron además lecturas puntuales repetidas con `Get-Content` y búsquedas `rg` para fijar evidencia de línea exacta en:

- auth/JWT
- WebSocket handlers
- loaders remotos
- sandbox SES
- settings del mundo
- endpoints HTTP

No se modificó el código de aplicación salvo la incorporación del archivo temporal `.audit/semgrep-rules.yml` y los reportes markdown.
