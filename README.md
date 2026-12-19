# GarryFit AI — Live Exercise Counter & Daily Workout Tracker (PWA)

<p align="center">
  <img src="./icons/logo-full.svg" alt="GarryFit AI Logo" width="280" />
</p>

<p align="center">
  <strong>Live Demo:</strong>
  <a href="https://garryfit-ai.netlify.app">https://garryfit-ai.netlify.app</a>
</p>

A lightweight, mobile-first, offline-ready **Progressive Web App (PWA)** that tracks **7 bodyweight & strength exercises live via your phone or laptop camera**, counts reps in real time using MediaPipe Pose Landmarker (100% in the browser — no video is uploaded), saves day-wise progress privately per device, and generates instant workout reports.

---

## Live App
Try it directly in your browser or install it on your phone:
**[https://garryfit-ai.netlify.app](https://garryfit-ai.netlify.app)**

> *(Replace the link above with your exact Netlify URL if you use a different site name.)*

### Install on Mobile
- **Android (Chrome):** Open the live link → tap **Install** (or menu `⋮` → **Install app / Add to Home screen**).
- **iPhone (Safari):** Open the live link → tap **Share (`↑`)** → **Add to Home Screen**.
- **Use AI Offline:** While on Wi-Fi, open **Profile → Save AI for Offline** once so live camera tracking works even without internet.

---

## Features
- **7 Supported Exercises:** Push-Ups, Squats, Jumping Jacks, Lunges, Bicep Curls, High Knees, and Shoulder Press.
- **Target Goal & Free Count (`∞`):** Set custom goals (`10`, `15`, `20`, etc.) or switch to **Free Count** to do unlimited reps until you tap **Stop & Report**.
- **Quick Start Demo Overlay:** Shows a short animated form guide over the open camera right before each exercise begins (with a **Skip & Start Now** button).
- **Uncropped Wide Camera View:** Defaults to full sensor FOV (`contain`) with aligned skeleton overlay, auto-minimum optical zoom, and **Front / Back** camera flip.
- **Instant Workout Reports:** Calories burned (MET formula scaled by weight), active time, average pace, fastest/slowest rep, form quality score, estimated heart-rate zone, brisk-walk equivalent, and a rep-by-rep tempo chart.
- **Personal & Temp Profiles (No Login):** Each phone/browser gets its own fresh profile starting from today's date onward, with support for multiple local profiles, streaks, day-wise charts, and CSV export.
- **Offline-First PWA:** App shell, profiles, logs, reports, and manual `+1 Rep` counting work offline via Service Worker (`sw.js`), with optional cached AI model for offline camera tracking.
- **Mobile Friendly:** Bottom tab navigation, portrait camera framing, 2×2 thumb-friendly controls, Screen Wake Lock, voice coaching, audio chimes, haptic vibration, and zero external font downloads.

---

## Installation Guide (Run Locally)

### Prerequisites
- [Node.js](https://nodejs.org/) (v18 or newer) — only used for the zero-dependency local static server (`server.js`). No `npm install` needed!

### Steps
1. **Clone this repository:**
   ```bash
   git clone https://github.com/Garry510/garryfit-ai.git
   cd garryfit-ai
   ```
2. **Start the local server:**
   - **Windows (one-click):** Double-click `start.bat`
   - **Any OS (terminal):**
     ```bash
     node server.js
     ```
3. **Open in your browser:**
   Visit `http://localhost:8080` in Chrome or Edge.

> A local server is required because modern browsers restrict webcam access (`getUserMedia`), Service Workers, and ES module imports over `file://` URLs.

---

## Deploy Your Own Copy on Netlify
1. Fork or push this repository to your GitHub account.
2. Sign in at [app.netlify.com](https://app.netlify.com) and click **Add new site → Import an existing project → GitHub**.
3. Select the repository — `netlify.toml` automatically sets:
   - **Publish directory:** `.`
   - **Build command:** *(none required)*
   - Required PWA headers for `sw.js` and `manifest.webmanifest`.
4. Click **Deploy site** to get your own free `https://` URL (required for mobile camera access and PWA install).

*(You can also drag and drop the repository folder directly at [app.netlify.com/drop](https://app.netlify.com/drop).)*

---

## Project Structure
```text
garryfit-ai/
├── index.html              # Mobile-first PWA UI
├── styles.css              # Responsive layout, bottom nav & camera HUD
├── manifest.webmanifest    # Installable PWA metadata
├── sw.js                   # Offline-first Service Worker (+ AI model caching)
├── netlify.toml            # Netlify headers & SPA config
├── icons/
│   ├── icon.svg            # App icon
│   ├── icon-maskable.svg   # Android maskable icon
│   └── logo-full.svg       # Horizontal GarryFit AI logo
├── js/
│   ├── exercises.js        # 7 exercises & MET calorie formulas
│   ├── pose.js             # MediaPipe Pose Landmarker, draw rects & offline cache
│   ├── counter.js          # Rep counter state machine & form quality scorer
│   ├── storage.js          # Multi-profile & day-wise localStorage manager
│   ├── report.js           # Post-workout report & SVG tempo chart
│   └── app.js              # Controller, Wake Lock, haptics & PWA install
├── server.js               # Zero-dependency local static server
├── start.bat               # Windows one-click launcher
└── README.md               # This file
```

## License
Free to use, fork, and customize for personal or educational projects.
