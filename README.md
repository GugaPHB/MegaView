<div align="center">
  <img src="src-tauri/icons/128x128.png" width="96" height="96" alt="MegaView" />
  <h1>MegaView</h1>
  <p><strong>Lightweight native desktop viewer for 2D textures (RGBA / ORM) and 3D PBR assets with native quad topology and synchronized UV inspection.</strong></p>

  <p><strong>English</strong> · <a href="README.pt-BR.md">Português (BR)</a></p>

  <p>
    <a href="https://github.com/GugaPHB/MegaView/releases/latest">
      <img src="https://img.shields.io/github/v/release/GugaPHB/MegaView?include_prereleases&style=flat-square&color=38BDF8&label=Download" alt="Release" />
    </a>
    <img src="https://img.shields.io/badge/Tauri-v2-FFC131?style=flat-square&logo=tauri&logoColor=black" alt="Tauri v2" />
    <img src="https://img.shields.io/badge/Rust-Backend-DEA584?style=flat-square&logo=rust&logoColor=black" alt="Rust" />
    <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React 19" />
    <img src="https://img.shields.io/badge/Three.js-WebGL2-white?style=flat-square&logo=threedotjs&logoColor=black" alt="Three.js & WebGL2" />
    <a href="LICENSE">
      <img src="https://img.shields.io/badge/License-MIT-10B981?style=flat-square" alt="MIT License" />
    </a>
  </p>
</div>

---

## Overview

**MegaView** is built for 3D artists, technical artists, and game developers who need to **open and inspect both 2D texture maps and 3D PBR assets inside a single fast, native app** — without launching heavy DCC tools like Blender, Unreal Engine, or Substance Painter just to check packed channels, normals, UVs, or apply quick edits.

Opening a supported image launches the **2D RGBA Viewer & Quick Editor**; opening a 3D model automatically switches to the **3D PBR + UV Inspector**. Your window position, size, and maximized state are preserved across sessions.

---

## Download (Windows & Linux)

Grab pre-built installers from [**GitHub Releases**](https://github.com/GugaPHB/MegaView/releases/latest):

| Platform | Package | Notes |
| :--- | :--- | :--- |
| **Windows (64-bit)** | `MegaView_x.x.x_x64-setup.exe` | NSIS installer (includes Explorer *"Open with..."* & file association integration) |
| **Linux (Portable)** | `.AppImage` | Run directly after `chmod +x` |
| **Linux (Debian / Ubuntu)** | `.deb` | Install via `sudo apt install ./MegaView_*.deb` |

---

## Screenshots

<table>
  <tr>
    <td width="50%">
      <strong>2D Viewer · RGBA Channels &amp; ORM Channel-Packing Presets</strong><br />
      <img src="docs/screenshots/2d-rgba-channels.png" alt="MegaView 2D RGBA & ORM" />
    </td>
    <td width="50%">
      <strong>2D Quick Edit · Interactive Corner &amp; Edge Crop Handles</strong><br />
      <img src="docs/screenshots/2d-crop-edit.png" alt="MegaView 2D Crop Handles" />
    </td>
  </tr>
  <tr>
    <td width="50%">
      <strong>3D Viewer · Full PBR Shader with Auto-Detected Unreal ORM</strong><br />
      <img src="docs/screenshots/3d-pbr-orm.png" alt="MegaView 3D PBR ORM" />
    </td>
    <td width="50%">
      <strong>Native Quad &amp; N-gon Wireframe (Zero Artificial Triangulation)</strong><br />
      <img src="docs/screenshots/3d-quad-wireframe.png" alt="MegaView Quad Wireframe" />
    </td>
  </tr>
  <tr>
    <td colspan="2" align="center">
      <strong>Synchronized Split View · 3D Viewport + WebGL2 UV Map Switcher &amp; Boundary Highlight</strong><br />
      <img src="docs/screenshots/3d-split-uv.png" alt="MegaView Split 3D + UV" width="85%" />
    </td>
  </tr>
</table>

---

## Key Features

### 2D — Texture Viewer & Quick Editor
- **Instant RGBA Channel Separation**: Toggle or solo individual `R`, `G`, `B`, `A` channels with live *Color* or *Grayscale* thumbnails and full-resolution GPU preview.
- **Engine Channel-Packing Presets**: Interpret multi-channel maps (`Standard RGBA`, `Unreal ORM`, `ARM`, `RMA`, `MRAO`, `Unity Mask`) with per-channel semantic labels (`AO`, `Roughness`, `Metalness`).
- **Technical Inspection Tools**: `Alpha Mode` (`Straight`, `Premult`, `Ignore`), backdrop switcher (`Checker`, `Black`, `Gray`, `White`), adaptive `Pixel Grid` (`1px` grid at high zoom), `Tile 2×2` seamless check, `Normal Green (DX ↔ GL)` flip, HDR exposure slider, live cursor RGBA/Hex pixel readout, and a **Right-Click Context Menu** to copy sampled pixel colors directly (`HEX`, `RGB/RGBA`, `HSV`, `HSL`, or full `RGBA+XY+Linear` parameters), send to the brush eyedropper, copy PNG, or save/fit quickly (while reserving Left/Middle drag for pan).
- **Fast Non-Destructive Editing**: Interactive **Crop** tool with 8 draggable corner/edge handles (`Free`, `1:1`, `16:9` aspect locks), brush, eraser, line, arrow, rectangle, circle, text overlay, rotate/flip/resize, `Undo/Redo` history, clipboard PNG copy, unsaved-changes confirmation dialog (overwrite or save a copy before closing/switching), and direct export (`PNG`, `TGA`, `WebP`, `JPEG`, `BMP`).

### 3D — Full PBR, Native Topology & UV Inspector
- **Complete PBR Shader + GPU Swizzle**: Native support for packed textures (**Unreal Engine `ORM`** — Occlusion/Roughness/Metalness, `ARM`, `RMA`, `MRAO`, `glTF Metallic-Roughness`, `Unity Mask Map`) and automatic **DirectX vs OpenGL** Normal Map detection.
- **Auto Texture Discovery & Manual Slot Assignment**: Scans model folders, nested subfolders (`Textures/`, `*.fbm/`), and parent sibling folders (`../Textures/`, `../Maps/`, `../Materials/`). Click any material slot directly to assign, replace, clear, or send a map straight into **2D** inspection.
- **True Native Wireframe Topology (Static & Rigged Meshes)**: On `.obj` and `.fbx` meshes, native quads and n-gons render cleanly without artificial triangulation diagonals in both the **3D viewport** and the **UV map**. Wireframe overlays directly on top of full PBR textures — including rigged `SkinnedMesh` characters — while keeping `Wireframe Only` optional.
- **Skeleton / Rig Viewer & Animation Player**: Auto-detects bones and animation clips on `.glb`/`.gltf`/`.fbx`/`.dae` assets. Toggle rig visibility (**Hidden** / **Show Rig** / **Isolate Rig**), reset to **Bind Pose (T-Pose)**, switch between multiple animation clips, **Play / Pause**, scrub the timeline, adjust playback speed (`0.25×`–`2×`), and toggle loop while keeping **0% GPU idle** when paused.
- **Shading & Lighting Controls**: `Full PBR`, `Unlit`, `Clay`, translucent textured `X-Ray`, `Wireframe` overlay or `Wireframe Only`, isolated channels in the top bar (`Normal`, `Roughness`, `Metalness`, `AO`, `UV Checker`, `Emissive`, `Opacity`; keys `1`–`8`), customizable environment presets (`Neutral` by default, `Studio`, `Outdoor`, `Rim`), soft sun shadows and real sky occlusion, extra anti-aliasing when the camera stops and interactive Sun azimuth/elevation sliders.
- **Hardware-Accelerated Split `3D | UV` View**: WebGL2 UV renderer supporting `UV0`/`UV1`, background **PBR Map Switcher** (`Albedo`, `Normal`, `ORM / Packed`, individual channels, `Roughness`, `Metalness`, `AO`, `Checker`, `Grid`), and synchronized island selection highlighted in yellow with a crisp **white outer boundary contour** where the UV island ends.

### Video — Player & Subtitles (Windows)
- **GPU-Accelerated Playback**: Powered by `libmpv` — `MKV`, `MP4`, `MOV`, HEVC 10-bit, AV1, AC3/DTS audio, multiple audio tracks and chapters. The engine is only loaded when a video is opened.
- **Subtitles**: `SRT`, `ASS`/`SSA`, `VTT` — picked from disk, **dropped onto the video**, auto-detected in the same folder, or embedded. Live delay correction, size and position; subtitles move up while the controls are visible.
- **Precise Navigation**: 1 / 5 / 30 s jumps, frame stepping, `0.25×`–`4×` speed, A-B loop, resume where you left off, volume boost up to **200%** with a limiter.
- **Clean Screen**: Controls and cursor disappear after 2 s; press `?` for a compact shortcut guide. Capture any frame as PNG and send it straight to the **2D** editor.

### Desktop Ergonomics
- **Window State Persistence**: Remembers exact window position, size, and maximized state across restarts.
- **Single-Instance CLI Integration & Windows File Associations**: Opening assets from Explorer reuses the active window; built-in Windows Registry settings let you set MegaView as your default viewer.

---

## Supported Formats

| Category | Extensions |
| :--- | :--- |
| **2D Images & Textures** | `PNG`, `JPG` / `JPEG`, `WebP`, `TGA`, `DDS`, `PSD`, `EXR`, `HDR`, `TIF` / `TIFF`, `KTX2`, `QOI`, `BMP`, `GIF`, `ICO` |
| **3D Assets** | `GLB`, `GLTF` (Draco, Meshopt, KTX2, SpecGloss), `FBX` (Binary & ASCII), `OBJ` (+ extended `MTL` `map_ORM`/`map_Pr`/`map_Pm`), `STL`, `PLY`, `DAE`, `3DS`, `USDZ` |
| **Video (Windows)** | `MKV`, `MP4`, `M4V`, `MOV`, `AVI`, `WebM`, `TS`, `M2TS`, `WMV`, `FLV`, `MPG` / `MPEG` |

---

## Keyboard Shortcuts

| Context | Shortcut | Action |
| :--- | :--- | :--- |
| **2D** | `1` / `2` / `3` / `4` · `0` | Solo R / G / B / A channel · Reset to composite |
| **2D** | `R` / `G` / `B` / `A` | Toggle individual channel visibility |
| **2D** | `E` | Toggle Quick Edit mode |
| **2D** | `Ctrl+S` · `Ctrl+Shift+S` | Save · Save As |
| **2D** | `Ctrl+Z` / `Ctrl+Y` · `Ctrl+C` | Undo / Redo · Copy PNG to clipboard |
| **2D / 3D** | `F` or Double Click | Fit image / Frame 3D model |
| **3D** | `1` to `8` · `W` / `X` | Full PBR or isolated channel · Wireframe / X-Ray |
| **3D** | `Space` · `B` / `Shift+B` | Play/Pause animation · Show/Hide or Isolate Rig |
| **3D** | Left / Right Drag / Wheel | Orbit / Pan / Zoom |
| **Video** | `Space` · `F` or Double Click · `?` | Play/Pause · Fullscreen · Shortcut guide |
| **Video** | `←` / `→` (`Shift` / `Ctrl`) · `,` / `.` | Seek 5 s (1 s / 30 s) · Frame step |
| **Video** | `↑` / `↓` or Wheel · `M` · `[` / `]` | Volume (up to 200%) · Mute · Speed |
| **Video** | `G` / `H` (`Shift`) · `L` · `S` | Subtitle delay ±50 ms (±500 ms) · A-B loop · Capture frame |
| **Video** | `PgUp` / `PgDn` | Previous / next video in folder |
| **2D / 3D** | `←` / `→` | Navigate previous / next asset in folder |

---

## Architecture & Local Development

- **Rust Backend (`src-tauri/`)**: Tauri v2 with custom `megaview://` URI protocol (`/raw` and `/decode`), native decoding for studio texture formats (`TGA`, `DDS`, `PSD`, `EXR`, `HDR`, `TIFF`), recursive texture tree discovery, edited image export, Windows shell integration, and window geometry persistence.
- **2D Engine (`src/engine2d/`)**: WebGL2 shader pipeline with RGBA8/RGBA32F accuracy, channel swizzling, adaptive pixel grid, and offscreen canvas editor.
- **3D Engine (`src/engine3d/`)**: Three.js with custom `onBeforeCompile` GLSL hooks (PBR channel-packing swizzle + single-pass barycentric quad/n-gon wireframe) and GPU-accelerated UV canvas.
- **Video Module (`src/modules/video/` + `src-tauri/src/video/`)**: Direct FFI to `libmpv` rendering in a native window underneath the transparent WebView. Self-contained: viewers register themselves in `src/lib/viewerRegistry.ts`.

### Prerequisites
- **Node.js 20+** & **npm**
- **Rust (stable)** via `rustup`
- Linux (Ubuntu/Debian) system packages: `libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf libgtk-3-dev libssl-dev`

### Commands

```bash
# 1. Install frontend dependencies
npm install

# 2. (Optional) Generate sample 2D & 3D test fixtures in test-assets/
node scripts/generate-test-assets.mjs

# 3. Run in development mode (Frontend + Rust/Tauri)
npm run tauri dev

# 4. Type-check & build production frontend bundle
npm run build

# 5. Run Rust backend unit tests
cd src-tauri && cargo test

# 6. Run the video end-to-end tests against a built app (Windows, requires ffmpeg and python)
node scripts/e2e/video.mjs src-tauri/target/release/megaview.exe <output-folder>

# 7. Build native installer (.exe on Windows / .deb & .AppImage on Linux)
npx tauri build
```

---

<div align="center">
  <sub>Released under the <a href="LICENSE">MIT License</a>. The Windows build bundles <a href="https://mpv.io">libmpv</a> (LGPL-2.1-or-later).</sub>
</div>
