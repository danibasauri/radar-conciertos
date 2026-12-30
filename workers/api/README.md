# Radar Conciertos API (Cloudflare Workers)

Backend mínimo y escalable para la app móvil de **Radar Conciertos**:

* **Fase 1 (MVP activo hoy)**:
  * `GET /health` — estado del servicio y features habilitadas.
  * `POST /v1/tuner/batch` — proxy autenticado hacia Gemini (`gemini-3.5-flash-lite`) con Structured Outputs, construcción del prompt en servidor (evita abusos de la clave), límite de tamaño de body (`48 KB`) y verificación en tiempo constante de `X-Radar-App-Token`.
* **Fase 2 (esquema y rutas ya preparadas)**:
  * `workers/api/migrations/0001_init.sql` — esquema **Cloudflare D1 (SQLite)** listo para backup de gustos en la nube (`users`, `profile_snapshots`), radares compartidos entre amigos (`shared_radars`, `friendships`) y planes de conciertos (`event_plans`).
  * Rutas versionadas `/v1/profile/*` y `/v1/social/*` ya registradas.

---

## Puesta en marcha (cuando crees tu cuenta gratuita de Cloudflare)

### 1. Instalar la CLI oficial `cf` e iniciar sesión

```bash
npm install --global cf
cf auth login
cf auth whoami
```

### 2. Preparar secretos locales (para probar en `cf dev`)

Crea un archivo `.dev.vars` (está en `.gitignore`, **nunca se sube a git**) dentro de `workers/api/`:

```env
GEMINI_API_KEY=tu_clave_de_google_ai_studio
APP_CLIENT_TOKEN=genera_un_token_aleatorio_largo
```

Puedes generar un `APP_CLIENT_TOKEN` seguro con:

```bash
node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"
```

### 3. Probar en local y desplegar a producción

```bash
cd workers/api

# Desarrollo local (http://localhost:8787/health)
cf dev

# Validación previa sin subir cambios
cf deploy --dry-run

# Despliegue real en tu subdominio *.workers.dev
cf deploy
```

### 4. Subir los secretos cifrados al Worker desplegado

```bash
npx wrangler secret put GEMINI_API_KEY --name radar-conciertos-api
npx wrangler secret put APP_CLIENT_TOKEN --name radar-conciertos-api
```

*(O bien pasa `--secrets-file` a `cf deploy` según prefieras).*

### 5. Conectar la app móvil

Añade la URL pública del Worker y el token en tu `.env.local` (desarrollo) y en `eas.json` (`preview` / `production`):

```json
"env": {
  "EXPO_PUBLIC_EVENTS_FEED_URL": "https://danibasauri.github.io/radar-conciertos/events.json",
  "EXPO_PUBLIC_TUNER_PROXY_URL": "https://radar-conciertos-api.dani-candelas.workers.dev",
  "EXPO_PUBLIC_TUNER_PROXY_TOKEN": "<el-mismo-APP_CLIENT_TOKEN>"
}
```

> **Nota de seguridad**: `GEMINI_API_KEY` nunca sale de Cloudflare. Si alguna vez quieres rotar el acceso o cortar una APK antigua, basta con rotar `APP_CLIENT_TOKEN` en el Worker.
