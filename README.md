# Trylic

A floating lyrics window for **Apple Music and Spotify on Windows**.

I built Trylic because I wanted to sing along while working without switching back to my music player every few seconds. It started as a Spotify overlay. When I moved to Apple Music, I wanted to keep the same little window. Now it works with both desktop players.

**[Download Trylic for Windows x64](https://github.com/ava0002/Trylic/releases/latest/download/Trylic-Setup-x64.exe)** · [Release notes and checksums](https://github.com/ava0002/Trylic/releases/latest) · [Report a problem](https://github.com/ava0002/Trylic/issues)

![Trylic showing the previous, current and next lines over a dark desktop](docs/preview.png)

*Preview with fictional song details and sample lyrics.*

## Get started

1. Install the **Windows desktop app** for Apple Music or Spotify and sign in there.
2. Download and run **Trylic-Setup-x64.exe** from Releases. The installer includes its own runtime and creates desktop and Start menu shortcuts. No terminal, developer key or Node.js installation is needed.
3. Play a song. Trylic starts in Apple Music mode. For Spotify, open the gear and choose **Music Source → Spotify**. Your choice is saved.
4. Drag the header to move the overlay. Use the gear to adjust it or right-click the waveform icon in the Windows system tray. Closing the window hides it. Choose **Quit** to exit.

Built for 64-bit Windows 10 and 11 on Intel or AMD processors. The installer is unsigned, so Windows may show an unknown publisher warning. Check the release page for the SHA-256 checksum. The green **Code** button downloads source files, not the installer.

## Make it yours

- Show just the active line or include the previous and next lines. Choose from four themes and adjust opacity and scale.
- Skip, pause or resume from the header when the player supports those controls.
- Turn on click-through to work underneath the lyrics. Previous, play/pause, next and the settings gear stay clickable.
- Click a lyric as the singer starts it to adjust timing. This changes the saved offset for all songs. **Sync Offset** offers 100 ms and 500 ms steps. The default is 1,850 ms early, tuned for my setup.
- Click outside settings to dismiss the menu. The back arrow returns to the main list.

| Shortcut | Action |
| --- | --- |
| Ctrl + Shift + ↑ / ↓ | Enlarge or shrink the whole overlay |
| Ctrl + Shift + → / ← | Show lyrics 100 ms earlier or later |
| Ctrl + Shift + M | Switch lyric layout |
| Ctrl + Shift + I | Toggle click-through |

## If something feels off

**No song showing?** Check the selected player and play locally on this PC. Trylic reads Windows media sessions. Browser tabs, phone playback and remote Spotify Connect devices are unsupported. Windows PowerShell and media session access must be available. On managed computers, local policies may restrict them.

**Lyrics missing or late?** Timed lyrics vary by recording. Trylic checks [LRCLIB](https://lrclib.net/) first. If an exact match fails, it searches alternate releases and tries several formats.

| Source | Role |
| --- | --- |
| LRCLIB | Community LRC timestamps and album-specific matches |
| [LRC Mux](https://lrcmux.dev/) | Aggregated timed lyrics across multiple catalogs |
| [Better Lyrics](https://docs.betterlyrics.org/) | Cached TTML timing, including lines built from individual words |
| QQ Music via Better Lyrics | QRC timing from a separate music catalog |
| [lyrics.ovh](https://github.com/NTag/lyrics.ovh) | Plain text when no usable timestamps are available |

Better Lyrics and QQ Music share a gateway. Their availability is linked, and catalog coverage can overlap. No API keys are required. When only plain lyrics are available you can scroll them. Disable click-through to scroll or tap a line. Some songs have no match.

**Window disappeared?** Click the waveform icon under Windows hidden icons, or launch Trylic again. If auto-hide is enabled the window can disappear when music pauses.

## Privacy

The app reads track metadata and playback position locally using Windows media controls. It sends song title, artist, album and duration to lyric services over HTTPS. Those services can see your IP address. Trylic does not need your streaming passwords or developer tokens. Preferences stay in the Windows user profile. This independent project is unaffiliated with Apple and Spotify.

## Build from source

On Windows with Node.js 22.16 or newer and npm, clone this repo and run the following in the project folder.

~~~powershell
npm ci
npm test
npm start
~~~

Run **npm run dist** to build the x64 installer in **dist/**. The first build downloads Electron and NSIS packaging tools. The renderer uses [Manrope](src/renderer/manrope/LICENSE) under the SIL Open Font License.

When reporting a bug, include your Windows version, desktop player, Trylic version and the song title if timing is involved. Please leave out account details and credentials.
