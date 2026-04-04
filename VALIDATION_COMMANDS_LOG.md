# Validation Commands Log

## Nota

El trabajo fue diagnostico. No se aplicaron fixes de producto. Solo se ejecutaron lecturas, grep/rg, git y verificacion aislada en Docker.

Actualizacion posterior relevante:

- Se ajusto `/status` para mantener payload minimalista en produccion y exponer diagnostico ampliado solo en no-produccion. Los reportes de auditoria fueron actualizados en consecuencia.

## Comandos ejecutados

1. `Get-ChildItem -Force | Select-Object Name,Mode`
2. `rg --files -g "package.json" -g "package-lock.json" -g "pnpm-lock.yaml" -g "yarn.lock" -g "Dockerfile*" -g "docker-compose*" -g ".github/**"`
3. `git status --short`
4. `git log --oneline -n 12`
5. `Get-Content package.json`
6. `Get-Content .nvmrc`
7. `Get-Content Dockerfile`
8. `Get-ChildItem -Recurse .github | Select-Object FullName`
9. `Get-Content .github\workflows\docker.yml`
10. `rg -n "playerTeleport|playerPush|playerSessionAvatar|entityModified|ADMIN_CODE|/status|multipart|upload|lockdown|Compartment|ses|title|desc|image|fetch\(|http://|https://|new URL|websocket|jwt|session|avatar" src scripts build -g '!build/**'`
11. `Get-Content src\server\index.js`
12. `Get-Content src\core\systems\ServerNetwork.js`
13. `Get-Content src\core\systems\ServerLoader.js`
14. `Get-Content src\core\lockdown.js`
15. `Get-Content src\core\utils-server.js`
16. `Get-Content .env.example`
17. `Get-Content src\core\systems\Scripts.js`
18. `Get-Content src\core\extras\createPlayerProxy.js`
19. `Get-Content src\client\public\index.html`
20. `Get-Content src\server\assets.js`
21. `Get-Content src\server\AssetsLocal.js`
22. `Get-Content src\server\AssetsS3.js`
23. `rg -n "sk-|AIza|xai-|API_KEY|SECRET=|token\s*=|Bearer |comput3|openai|anthropic|xai|grok|gemini|jwt_secret|JWT_SECRET|LIVEKIT_API_SECRET|password|secret" src .env.example .env package.json`
24. `Get-Content src\core\systems\ServerAI.js`
25. `git show --stat --summary d549568`
26. `git show --stat --summary b3de5dc`
27. `Get-Content src\core\systems\ClientNetwork.js`
28. `Get-Content src\core\World.js`
29. `Get-Content src\core\systems\Settings.js`
30. `Get-Content src\core\entities\App.js`
31. `Get-Content src\core\systems\Client.js`
32. `Get-Content src\core\systems\ServerLiveKit.js`
33. `git ls-files .env .env.example package.json package-lock.json ...`
34. `rg -n "PUBLIC_API_URL|PUBLIC_WS_URL|ASSETS_BASE_URL|ALLOW_REMOTE_ASSET_URLS|ALLOWED_REMOTE_ASSET_HOSTS|ADMIN_CODE|JWT_SECRET|AI_API_KEY|COMPUT3_API_KEY" .env.example src package.json`
35. `rg -n "saveRequestFiles|fileSize|parts:|fields:|files:|throwFileSizeLimit|requireUploadAuth|upload-check|uploadPath|exists\(" src\server src\core`
36. `rg -n '"node_modules/@fastify/multipart"|"node_modules/fastify"|"node_modules/ses"|"node_modules/lodash-es"|"node_modules/jsonwebtoken"' package-lock.json`
37. `Get-Content package-lock.json` (excerpts de versiones concretas)
38. `Get-Content src\client\components\Sidebar.js` (excerpts settings UI)
39. `rg -n "customAvatars|sessionAvatar|avatar" src\core src\client src\server`
40. `Get-Content src\core\systems\ClientBuilder.js` (excerpts)
41. `Get-Content src\core\entities\PlayerRemote.js` (excerpts)
42. `Get-Content src\core\entities\PlayerLocal.js` (excerpts)
43. `docker run --rm -v d:/my/tl-hyperfy:/work -w /work node:22.11.0 bash -lc "npm audit --omit=dev --json"`  
    Primer intento: bloqueado por permisos de Docker del sandbox  
    Segundo intento: ejecutado con elevacion
44. `docker run --rm -v d:/my/tl-hyperfy:/work -w /work node:22.11.0 bash -lc "npm run build"`
45. `docker run --rm -v d:/my/tl-hyperfy:/work -w /work node:22.11.0 bash -lc "npm ls --omit=dev @fastify/multipart fastify ses lodash-es jsonwebtoken @aws-sdk/client-s3 fast-xml-parser jws lodash esbuild glob minimatch tar-fs ajv"`  
    Primer intento: bloqueado por permisos de Docker del sandbox  
    Segundo intento: ejecutado con elevacion

## Resultado resumido de comandos pesados

- `npm run build` en Docker: exitoso
- `npm audit --omit=dev --json` en Docker: vulnerabilidades actuales concentradas en AWS SDK transitivo, `fast-xml-parser`, `lodash-es`, `jws`, mas ruido de tooling/install-time
- `npm ls --omit=dev ...` en Docker: confirmo versiones y arboles relevantes a runtime
