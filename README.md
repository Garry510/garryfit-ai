# GarryFit AI — Offline-Ready Mobile PWA Exercise Counter

<p align="center">
  <img src="./icons/logo-full.svg" alt="GarryFit AI Logo" width="280" />
</p>

A lightweight, installable **Progressive Web App (PWA)** that tracks **7 simple exercises live via phone or laptop camera**, supports **Temp / Guest profiles** with isolated daily progress, works **offline**, and generates instant **calorie & form reports**.

## Key Features
- **7 Exercises:** Push-Ups, Squats, Jumping Jacks, Lunges, Bicep Curls, High Knees, Shoulder Press.
- **Custom Targets:** Set `10`, `15`, `20`, or any rep goal per exercise.
- **Fresh Temp / Personal Profiles (Per Phone, No Login):**
  - First time anyone opens the app on their phone, a quick welcome setup lets them save **their own name, weight & daily goal** right on their phone (or tap **Continue as Guest**).
  - Every new or Temp profile starts **100% clean from today's date onward** (`0` old/past records).
  - Tap the **profile chip** (top-right) or open **Profile** to create/switch profiles — each device and profile keeps its own private daily targets, reps, calories & streak offline.
- **True Offline PWA:**
  - App shell (`HTML`, `CSS`, `JS`, icons) is precached by `sw.js` — loads instantly even in Airplane Mode.
  - Demo Mode, Manual `+1 Rep`, Temp Profiles, Reports & Day-Wise Log work **100% offline**.
  - Inside **Profile → Offline AI**, tap **Save AI for Offline** once on Wi-Fi to cache the MediaPipe Pose model locally so **live AI webcam tracking also works offline**.
- **Mobile Optimized:** Bottom tab bar, `3:4` portrait camera framing, Front/Back camera flip, Screen Wake Lock, haptic vibration, Lite Mobile Mode, and instant system fonts.

---

## Step 1: Push to GitHub

1. Create a new empty repository on [github.com/new](https://github.com/new) (name it `garryfit-ai`). **Do not** add README or `.gitignore`.
2. Open PowerShell inside this folder and run:
   ```powershell
   cd C:\Users\staya\.gemini\antigravity\scratch\fitcount-ai
   git branch -M main
   git remote add origin https://github.com/<YOUR-USERNAME>/garryfit-ai.git
   git push -u origin main
   ```
*(Replace `<YOUR-USERNAME>` with your GitHub username.)*

---

## Step 2: Deploy to Netlify (Free HTTPS for Mobile Camera + PWA)

### Option A — Netlify Connected to GitHub (Recommended: Auto-updates on push)
1. Sign in at [app.netlify.com](https://app.netlify.com).
2. Click **Add new site → Import an existing project → GitHub**.
3. Pick your `garryfit-ai` repository.
4. Leave Build Command **blank** (Publish directory is already set to `.` via `netlify.toml`).
5. Click **Deploy site** → you get a live `https://your-site.netlify.app` link!

### Option B — Netlify Drop (Drag & Drop)
1. Go to [app.netlify.com/drop](https://app.netlify.com/drop).
2. Drag and drop the `fitcount-ai` folder.
3. Done — instant `https://` link with `netlify.toml` headers applied!

---

## Step 3: Install on Mobile
- **Android (Chrome):** Open your Netlify `https://` link → tap **Install** banner (or `⋮` → **Install app**).
- **iPhone (Safari):** Open your Netlify `https://` link → tap **Share (`↑`) → Add to Home Screen**.
- **Cache AI for Offline:** On Wi-Fi, open **Profile → Save AI for Offline** once (or simply start live camera once).

---

## Running Locally on Windows
Double-click `start.bat` or run:
```powershell
cd C:\Users\staya\.gemini\antigravity\scratch\fitcount-ai
node server.js
```
Open `http://localhost:8080`.

## Folder Structure
```text
fitcount-ai/
├── index.html              # Mobile-first PWA UI & Temp Profile controls
├── styles.css              # Bottom-nav mobile layout & profile/offline styles
├── manifest.webmanifest    # Installable PWA manifest
├── sw.js                   # Offline-first Service Worker (+ AI model caching)
├── netlify.toml            # Netlify headers, MIME types & SPA config
├── .gitignore              # Keeps repo clean for GitHub
├── icons/
│   ├── icon.svg
│   ├── icon-maskable.svg
│   └── logo-full.svg       # GarryFit AI horizontal brand logo
├── js/
│   ├── exercises.js        # 7 exercises & MET calorie formulas
│   ├── pose.js             # MediaPipe Pose Landmarker + offline preloader + demo pose
│   ├── counter.js          # Rep counter state machine & form scorer
│   ├── storage.js          # Multi-user Temp Profiles & day-wise localStorage
│   ├── report.js           # Post-workout report & SVG tempo chart
│   └── app.js              # Controller, Wake Lock, haptics, offline & PWA hooks
├── server.js               # Zero-dependency local static server
├── start.bat               # Windows launcher
└── README.md               # This guide
```
