# GamePanel para Cloudflare Workers + Agente Oracle Cloud

## 1. Subir a GitHub y desplegar en Cloudflare Workers
1. Edita `wrangler.toml` y cambia `name = "gamepanel"` por el nombre exacto de tu Worker en Cloudflare.
2. Sube todo el contenido de `gamepanel-cloudflare/` a tu repositorio de GitHub (NO subas `.env` ni `.dev.vars`).
3. En Cloudflare Dashboard -> **Workers & Pages** -> conecta tu repositorio de GitHub con:
   - **Build command:** `npm run build`
   - **Deploy command:** `npx wrangler deploy`
   - **Root directory:** `/`
4. En **Settings -> Variables and Secrets** del Worker agrega como **Secret**:
   - `PANEL_PASSWORD` (contrasena del panel web)
   - `AGENT_TOKEN` (token largo aleatorio para `oracle-agent`)
   - `SESSION_SECRET` (otra cadena aleatoria)

## 2. Conectar Oracle Cloud (`oracle-agent/.env`)
Copia `oracle-agent/` a tu VM (sin `node_modules`), crea `oracle-agent/.env` a partir de `.env.example` y ejecuta:

~~~bash
cd oracle-agent
npm install --omit=dev
node agent.js
~~~

(Si usas `MODE=docker` con permisos restringidos, usa `sudo node agent.js`).

## 3. Probar en local (opcional)
1. Copia `.dev.vars.example` como `.dev.vars`.
2. Ejecuta `npm install && npm run build && npx wrangler dev`.
3. Abre `http://127.0.0.1:8787`.
