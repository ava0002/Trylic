# Spotify Floating Lyrics Overlay

Transparent, resizable, always-on-top lyric overlay for Spotify on Windows.

## What it does
- Frameless floating overlay with no standard app chrome/buttons
- Adjustable size and lyric scaling
- Transparent glass look so your workspace stays visible
- Animated lyric transitions
- Karaoke-style word-by-word highlight on the active line
- Two lyric modes:
  - `Current Line Only`
  - `Prev + Current + Next` (current line emphasized)
- Instrumental gap detection (shows `♪` instead of stale lyric)
- Optional auto-hide while Spotify is paused
- Click-through mode so overlay doesn't block your mouse
- Theme presets (`Sleek Glass`, `Neon Pulse`, `Mono Ink`, `Paper Soft`)
- Tray controls for mode, opacity, scale, theme, and behavior toggles

## Requirements
- Windows 10/11
- Node.js 20+
- Spotify account and desktop app
- A Spotify Developer app (free)

## 1) Create Spotify Developer App
1. Go to: https://developer.spotify.com/dashboard
2. Create an app.
3. In app settings, add this Redirect URI exactly:
   - `http://127.0.0.1:9753/callback`
4. Save settings.
5. Copy your `Client ID`.

## 2) Set environment variable (PowerShell)
Optional (only for development). End users can set Client ID inside the app UI.

```powershell
$env:SPOTIFY_CLIENT_ID="YOUR_CLIENT_ID_HERE"
```

To persist for future terminals:

```powershell
setx SPOTIFY_CLIENT_ID "YOUR_CLIENT_ID_HERE"
```

## 3) Install and run
```powershell
npm install
npm start
```

Alternative launch (no terminal command):
- Double-click `Launch Spotify Overlay.cmd`

## Share with others (no npm/node required)
Build a shareable Windows app folder:

```powershell
npm run package:win
```

Output:
- `release/Spotify-Floating-Lyrics-win32-x64/Spotify-Floating-Lyrics.exe`

Share this whole folder (or zip it first). Users just run the `.exe`.
On first run they paste Spotify Client ID in the in-app setup card, then use tray -> `Sign In to Spotify`.

## Usage
- App runs as a tray utility (system tray icon).
- Right-click tray icon:
  - `Sign In to Spotify`
  - choose lyric mode
  - adjust opacity
  - switch theme
  - toggle click-through
  - toggle auto-hide on pause
  - `Scale +` / `Scale -`
- Overlay can be dragged and edge-resized.
- Gesture shortcuts on overlay:
  - Triple-click => toggle click-through
  - 4 clicks => hide overlay to tray

## Keyboard shortcuts
- `Ctrl + Shift + Up` => increase lyric scale
- `Ctrl + Shift + Down` => decrease lyric scale
- `Ctrl + Shift + M` => toggle lyric mode
- `Ctrl + Shift + I` => toggle click-through
- `Ctrl + Shift + Right` => delay lyrics (+250ms)
- `Ctrl + Shift + Left` => advance lyrics (-250ms)

## Notes
- Spotify Web API does not provide synced lyrics directly.
- This app fetches synchronized lyric timing from LRCLIB when available.
- If synced lyrics are missing for a song, the overlay keeps running and shows a status message.
