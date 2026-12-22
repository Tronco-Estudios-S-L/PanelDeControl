# Hola Mundo — Cloudflare Workers (Static Assets)

Sitio estático mínimo desplegado con Workers Static Assets y Workers Builds (Git).

## Estructura

```
.
├── public/
│   └── index.html      <- el sitio
├── wrangler.jsonc      <- configuración del Worker
├── package.json
└── .gitignore
```

No hay `main` en `wrangler.jsonc` porque es un sitio 100% estático: no se ejecuta
código de Worker, Cloudflare sirve los archivos de `public/` directamente.

## 1. Subir a GitHub

```bash
git init
git add .
git commit -m "Hola mundo en Cloudflare Workers"
git branch -M main
git remote add origin https://github.com/TU-USUARIO/TU-REPO.git
git push -u origin main
```

## 2. Probar en local (opcional)

```bash
npm install
npm run dev
```

Abre la URL que imprime Wrangler (normalmente http://localhost:8787).

## 3. Conectar el repositorio en Cloudflare

1. Ve a Workers & Pages → **Create application**.
2. Elige **GitHub** (o **Import a repository**).
3. Autoriza la app *Cloudflare Workers and Pages* si es la primera vez.
4. Selecciona este repositorio.
5. Configura el proyecto:

| Campo | Valor |
|---|---|
| Worker name | `hola-mundo` |
| Production branch | `main` |
| Build command | *(vacío)* |
| Deploy command | `npx wrangler deploy` |
| Root directory | `/` |

6. **Deploy**.

> El nombre del Worker en el dashboard **debe** ser idéntico al `name` de
> `wrangler.jsonc` (`hola-mundo`). Si no coincide, el build falla.

## 4. Acceder

```
https://hola-mundo.TU-SUBDOMINIO.workers.dev
```

Cada push a `main` reconstruye y despliega automáticamente.

## 5. Dominio propio (opcional)

Worker → **Settings** → **Domains & Routes** → **Add** → **Custom domain**.
El dominio debe estar en la misma cuenta de Cloudflare.
