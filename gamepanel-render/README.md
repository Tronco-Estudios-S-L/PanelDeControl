# GamePanel para Render + Agente Oracle Cloud

## 1. Subir a GitHub y desplegar en Render
1. Crea un repositorio privado o publico en GitHub y sube toda la carpeta `gamepanel-render/`.
2. En Render (`[https://dashboard.render.com](https://dashboard.render.com)`), pulsa **New + -> Blueprint** y elige tu repositorio.
3. Render leera `render.yaml`, generara `AGENT_TOKEN` y `SESSION_SECRET` automaticamente, y te pedira introducir `PANEL_PASSWORD`.
4. Pulsa **Apply**. Cuando termine, copia:
   - La URL publica del servicio (ej. `[https://gamepanel-xxxx.onrender.com](https://gamepanel-xxxx.onrender.com)`).
   - El valor de `AGENT_TOKEN` desde **Environment** en Render.

## 2. Conectar tu VM de Oracle Cloud
Copia solo la carpeta `oracle-agent/` a tu VM y ejecuta:

~~~bash
cd oracle-agent
npm install --omit=dev

# Opcion A: Minecraft directo con Java
PANEL_URL="[https://TU-PANEL.onrender.com](https://TU-PANEL.onrender.com)" \
AGENT_TOKEN="TU_AGENT_TOKEN_DE_RENDER" \
MODE="java" \
SERVER_DIR="/home/ubuntu/minecraft" \
JAR_FILE="server.jar" \
JAVA_MEM_MAX="4G" \
node agent.js

# Opcion B: Minecraft en Docker
PANEL_URL="[https://TU-PANEL.onrender.com](https://TU-PANEL.onrender.com)" \
AGENT_TOKEN="TU_AGENT_TOKEN_DE_RENDER" \
MODE="docker" \
CONTAINER_NAME="mc-survival" \
SERVER_DIR="/srv/games/mc-survival" \
sudo -E node agent.js
~~~

Para dejarlo corriendo en segundo plano, lanzalo dentro de `screen`, `tmux` o un servicio `systemd`.

## 3. Probar en local (opcional)
- Terminal 1 (backend): `npm install` y luego `PANEL_PASSWORD=test AGENT_TOKEN=secret npm start`
- Terminal 2 (frontend): `cd frontend && npm install && npm run dev`
- Abre `http://localhost:5173` y entra con la contrasena `test`.
