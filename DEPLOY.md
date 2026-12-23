# Deploying CineVault Online (GitHub Pages + Render / Railway)

Because **GitHub Pages** only hosts static websites (HTML/CSS/JS), CineVault deploys in two clean parts:
- **Frontend (`webapp/`)** → **GitHub Pages** (`https://elangob180.github.io/movie-vault/`)
- **Backend (`server/`)** → **Render** or **Railway** (Node.js + Express + WebSockets + FFmpeg + SQLite)

---

## Step 1: Deploy Backend on Render (Free Tier)
1. Go to https://dashboard.render.com/ and click **New + → Blueprint** (or **Web Service**).
2. Connect your GitHub repository `elangob180/movie-vault`.
3. Render automatically reads [render.yaml](render.yaml) (`rootDir: server`, `CLOUD_MODE=true`).
4. Click **Apply** and wait ~2 minutes. Copy your live backend URL (for example: `https://cinevault-backend.onrender.com`).

*(Alternative — Railway)*: Go to https://railway.app/ → **New Project → Deploy from GitHub Repo** → select `elangob180/movie-vault`. Railway uses [railway.json](railway.json) automatically.

---

## Step 2: Enable GitHub Pages for Frontend
1. Open your GitHub repo: https://github.com/elangob180/movie-vault
2. If you are on a free GitHub plan, go to **Settings → General → Danger Zone → Change visibility → Make Public** (GitHub Pages requires a Public repo on free plans, or GitHub Pro for Private repos).
3. Go to **Settings → Secrets and variables → Actions → Variables** → click **New repository variable**:
   - **Name**: `VITE_API_URL`
   - **Value**: your Render/Railway backend URL (e.g. `https://cinevault-backend.onrender.com`)
4. Go to **Settings → Pages**:
   - Under **Build and deployment → Source**, choose **GitHub Actions**.
5. Go to **Actions → Deploy CineVault Frontend to GitHub Pages → Run workflow** (or push any commit to `main`).
6. In ~1 minute, your live website will be online at:
   `https://elangob180.github.io/movie-vault/`

---

## Tip: Switching Backend URL Anytime in the UI
Even without rebuilding, you can open **Settings → Backend API URL** inside CineVault (or set `localStorage.setItem('cinevault_api_url', 'https://your-backend.onrender.com')`) to switch between your cloud backend and `http://127.0.0.1:3001`.
