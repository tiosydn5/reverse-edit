# GEMINI.md — Project Blueprint \& Strict Agent Rules

## 1\. Project Overview \& Core Mission

You are building a **Hybrid Millisecond Mograph Studio \& Bi-Directional Project Transpiler** that bridges **CapCut Desktop** (`draft\_content.json`) and **Alight Motion** (`.xml` / `.amproj`).

* **Core Goal:** Enable sub-frame millisecond (`ms`) timeline editing, custom Cubic-Bezier velocity graphs, multi-effect shader stacking, Kinetic Typography, and Alight Motion XML preset injection directly into local CapCut Desktop drafts—evolving modularly into a standalone 2D WebGL/Canvas mograph editor.
* **Target Environment:** Windows 10/11 (`%LOCALAPPDATA%\\CapCut\\...`), lightweight desktop hardware.
* **Performance Mandate:** Ultra-lightweight execution. Zero Electron bloat, zero heavy bundler overhead, minimal RAM footprint.

\---

## 2\. Tech Stack \& Modular Architecture (Zero-Build Mandate)

Do NOT initialize React, Next.js, Vite, Webpack, or heavy `node\_modules` trees unless explicitly requested. Use a fast, zero-build architecture:

1. **Local Bridge Backend (`server.js`):**

   * Pure Vanilla Node.js using built-in modules (`http`, `fs`, `path`, `crypto`, `url`).
   * Serves the static frontend studio and exposes local REST endpoints (`/api/drafts`, `/api/draft/:id`, `/api/inject`, `/api/backup`, `/api/restore`).
   * Reads and writes directly to the local Windows CapCut Drafts directory.
2. **Frontend Studio (`/public`):**

   * **Markup \& Styling:** Semantic HTML5 + Tailwind CSS (via local CLI or lightweight CDN for rapid prototyping) + custom CSS variables.
   * **Logic:** Modular Vanilla JavaScript (ES6 Modules: `app.js`, `timeline.js`, `bezier-editor.js`, `capcut-parser.js`, `am-xml-parser.js`, `canvas-preview.js`).
   * **Rendering \& Graphs:** HTML5 2D `<canvas>` and interactive `<svg>` for the Cubic-Bezier Graph Editor, Audio Waveform, and 60fps Mograph Preview.

\~\~\~text
project-root/
├── GEMINI.md                  # Architecture \& schema source of truth
├── server.js                  # Node.js Local File System Bridge (Port 3300)
└── public/
    ├── index.html             # Full-viewport Studio Shell
    ├── css/
    │   └── studio.css         # Tactile dark theme \& custom scrollbars/handles
    └── js/
        ├── app.js             # State controller \& API bridge client
        ├── capcut-parser.js   # CapCut draft\_content.json reader/injector
        ├── am-xml-parser.js   # Alight Motion XML to CapCut JSON transpiler
        ├── bezier-editor.js   # Interactive Cubic-Bezier graph canvas
        ├── timeline-ms.js     # Millisecond (ms) \& microsecond (us) timeline
        └── canvas-stage.js    # Interactive 2D Mograph \& Typography preview
\~\~\~

\---

## 3\. File System Paths \& Mandatory Backup Safety Protocol

* **Default CapCut Drafts Root Path:**
`C:\\Users\\<username>\\AppData\\Local\\CapCut\\User Data\\Projects\\com.lveditor.draft\\`
* **Target Files per Project Folder:**

  * `draft\_meta\_info.json` (Read project name, cover, modification timestamp)
  * `draft\_content.json` (Primary target for tracks, materials, and keyframes)

### CRITICAL SAFETY RULES (NEVER VIOLATE):

1. **Mandatory Pre-Write Backup:** Before modifying ANY `draft\_content.json`, the backend MUST check if `draft\_content.json.orig\_bak` exists. If not, create it immediately as an untouched golden backup. Additionally, create a rolling backup `draft\_content.json.last\_bak` before every injection.
2. **Strict JSON Validation:** Never write a string to `draft\_content.json` without first verifying it passes `JSON.parse()` and preserves top-level keys (`canvas\_config`, `duration`, `materials`, `tracks`).
3. **UUID Format:** All generated IDs for CapCut segments or keyframes MUST use uppercase UUID v4 (`crypto.randomUUID().toUpperCase()`).
4. **1-Click Restore:** Always provide a visible **"Restore Original Backup"** button in the UI that overwrites `draft\_content.json` with `draft\_content.json.orig\_bak`.

\---

## 4\. CapCut `draft\_content.json` Schema Reference

### 4.1 Time \& Coordinate Math

* **Time Unit:** Microseconds (`us`), stored as integers.

  * `1 second = 1,000,000 us`
  * `1 millisecond (1 ms) = 1,000 us`
  * Formula: `const msToUs = (ms) => Math.round(parseFloat(ms) \* 1000);`
* **Canvas Coordinates:** Normalized float range `\[-1.0, 1.0]`.

  * Center of screen: `{ x: 0.0, y: 0.0 }`
  * Default Scale: `{ x: 1.0, y: 1.0 }` (where `1.0` = 100%)
  * Rotation: Degrees in float (`0.0` to `360.0` or negative).

### 4.2 Core JSON Hierarchy (`materials` \& `tracks`)

\~\~\~json
{
  "canvas\_config": { "width": 1080, "height": 1920, "ratio": "9:16" },
  "duration": 5000000,
  "materials": {
    "videos": \[
      { "id": "MAT-VID-UUID", "path": "C:/path/to/video.mp4", "type": "video", "width": 1080, "height": 1920 }
    ],
    "texts": \[
      { "id": "MAT-TXT-UUID", "content": "{\\"text\\":\\"SAMPLE\\"}", "type": "text" }
    ]
  },
  "tracks": \[
    {
      "id": "TRACK-UUID",
      "type": "video",
      "segments": \[
        {
          "id": "SEG-UUID",
          "material\_id": "MAT-VID-UUID",
          "source\_timerange": { "start": 0, "duration": 3000000 },
          "target\_timerange": { "start": 0, "duration": 3000000 },
          "clip": {
            "alpha": 1.0,
            "rotation": 0.0,
            "scale": { "x": 1.0, "y": 1.0 },
            "transform": { "x": 0.0, "y": 0.0 }
          },
          "common\_keyframes": \[]
        }
      ]
    }
  ]
}
\~\~\~

### 4.3 `common\_keyframes` Injection Schema

Each element inside a segment's `common\_keyframes` array controls ONE specific property channel:

* **Supported `property\_type` Values:**

  * `KFTypePositionX` (Horizontal position: `-1.0` to `1.0`)
  * `KFTypePositionY` (Vertical position: `-1.0` to `1.0`)
  * `KFTypeScaleX` (Width scale: `1.0` = 100%)
  * `KFTypeScaleY` (Height scale: `1.0` = 100%)
  * `KFTypeRotation` (Rotation in degrees)
  * `KFTypeAlpha` (Opacity: `0.0` to `1.0`)
* **Keyframe Object Structure:**
Note that `time\_offset` is in microseconds (`us`) **relative to the start of the segment** (`0` = start of clip).

\~\~\~json
{
  "id": "GROUP-UUID",
  "property\_type": "KFTypeScaleX",
  "keyframe\_list": \[
    {
      "id": "KF-1-UUID",
      "time\_offset": 0,
      "values": \[0.25],
      "curveType": "CubicBezier",
      "graphID": "",
      "left\_control": { "x": 0.0, "y": 0.0 },
      "right\_control": { "x": 0.12, "y": 0.98 }
    },
    {
      "id": "KF-2-UUID",
      "time\_offset": 145500,
      "values": \[1.0],
      "curveType": "Line",
      "graphID": "",
      "left\_control": { "x": -0.15, "y": 0.0 },
      "right\_control": { "x": 0.0, "y": 0.0 }
    }
  ]
}
\~\~\~

\---

## 5\. Alight Motion XML Schema \& Transpiler Math

Alight Motion presets (`.xml`) use the following structure:

\~\~\~xml
<scene title="AM\_Preset" width="1080" height="1920" fps="60" totalTime="2000">
  <shape id="101" startTime="0" endTime="1500">
    <transform>
      <location value="540.0,960.0,0.0">
        <kf t="0.000000" v="540.0,960.0,0.0" />
        <kf t="0.452500" v="620.0,960.0,0.0" e="cubicBezier 0.0 0.95 0.15 1.0" />
      </location>
      <scale value="1.000000,1.000000">
        <kf t="0.000000" v="0.200000,0.200000" />
        <kf t="0.250000" v="1.000000,1.000000" e="cubicBezier 0.18 0.89 0.32 1.28" />
      </scale>
      <rotation value="0.000000">
        <kf t="0.000000" v="-15.000000" />
        <kf t="0.300000" v="0.000000" e="cubicBezier 0.0 0.8 0.2 1.0" />
      </rotation>
    </transform>
  </shape>
</scene>
\~\~\~

### Conversion Formulas (Alight Motion XML -> CapCut JSON):

1. **Time (`t` to `time\_offset`):**

   * In AM XML, `<kf t="...">` is normalized `\[0.0, 1.0]` across the element's duration (`endTime - startTime`) OR across the target CapCut segment's `target\_timerange.duration`.
   * `time\_offset = Math.round(parseFloat(kf.t) \* targetSegmentDurationUs)`
2. **Location (`v="x,y,z"` to `KFTypePositionX` / `KFTypePositionY`):**

   * AM center is `(width / 2, height / 2)`.
   * `capcutPosX = (amX - (sceneWidth / 2)) / (sceneWidth / 2)`
   * `capcutPosY = ((sceneHeight / 2) - amY) / (sceneHeight / 2)` (Invert Y axis if needed based on preview).
3. **Cubic-Bezier Easing (`e="cubicBezier x1 y1 x2 y2"`):**

   * For transition from `KF\[i]` to `KF\[i+1]`:

     * Set `KF\[i].curveType = "CubicBezier"`
     * Set `KF\[i].right\_control = { x: x1, y: y1 }`
     * Set `KF\[i+1].left\_control = { x: x2 - 1.0, y: y2 - 1.0 }` (or relative handle offset).

\---

#### 6\. UI/UX Visual Blueprint (Strict Reference Lock: Modern Pro NLE)

#### CRITICAL MANDATE: You must strictly replicate the layout proportions, surface styling, and component anatomy of the user's reference NLE interface. Zero hacker-terminal aesthetics, zero uppercase monospace spam, and zero floating text overlays on top of the preview stage.

#### 

\### 6.1 Color Tokens \& Surface Craft

\- `--bg-app`: `#121316` (Matte dark charcoal base)

\- `--bg-panel`: `#18191D` (Elevated studio panels \& timeline well)

\- `--bg-surface`: `#22242A` (Toolbar pills, inactive buttons, clip containers)

\- `--bg-hover`: `#2C2F36` (Subtle interactive hover)

\- `--border-subtle`: `#2A2C32` (`1px solid` crisp panel dividers)

\- `--text-primary`: `#F3F4F6` (Clean white sans-serif for active labels)

\- `--text-secondary`: `#9CA3AF` (Muted silver-gray for menus and metadata)

\- `--text-accent-yellow`: `#FACC15` (Warm yellow/gold for selected clip borders, trim handles, and active bottom tab indicator)

\- `--clip-effect-purple`: `#9333EA` / `#A855F7` (Purple pill bars for keyframe/mograph tracks)

\- `--clip-video-blue`: `#2563EB` / `#3B82F6` (Rich slate-blue for active video/text clips)

\- `--clip-audio-teal`: `#10B981` / `#14B8A6` (Teal/emerald with waveform fill for audio tracks)

\- \*\*Typography:\*\* Clean UI sans-serif (`Inter`, `-apple-system`, sans-serif) in normal Sentence Case across 95% of the interface. Use tabular monospace (`JetBrains Mono`) ONLY for the timecode readout (`00:03.118`) and numeric coordinate inputs.



\### 6.2 Exact 5-Row Vertical Architecture (`100vw x 100vh`, `overflow-hidden`)



1\. \*\*Row 1 — Top Window Menubar (`38px`):\*\*

&#x20;  - \*\*Left:\*\* Back/Folder icon button + Active Project Name (`Draft: 0927`) in clean sans-serif.

&#x20;  - \*\*Center:\*\* Clean horizontal menu items (`Project`, `Edit`, `Keyframes`, `AM XML`, `View`) separated by subtle vertical hairlines.

&#x20;  - \*\*Right:\*\* Backup protection status indicator (`ORIG\_BAK Cloud/Local icon`) + overflow menu icon.



2\. \*\*Row 2 — Upper Split Workspace (`flex: 1 1 52%`, min-height `0`):\*\*

&#x20;  - \*\*Left Pane (`64%` width) — Unobstructed Stage Viewer:\*\*

&#x20;    - \*\*Stage Sub-Header (`36px`):\*\* Aspect ratio icon on left; centered title (`Timeline 1 — Active Segment Name`) + muted resolution badge (`1080x1920 || 30 fps`); right-aligned quick canvas toggles.

&#x20;    - \*\*Main Stage Area (`flex-1`):\*\* Pure dark stage (`#0D0E11`) containing ONLY the centered `<canvas>` preview. NO text overlays covering the canvas.

&#x20;    - \*\*Stage Transport Footer (`40px`):\*\* Left: `<<` `\[ 00:03.118 ]` `>>` timecode pill. Center: `|<` `Stop` `Play` `>|` transport buttons. Right: `Fit to screen` dropdown + Fullscreen toggle.

&#x20;  - \*\*Right Pane (`36%` width) — Multi-View Studio Drawer (Drafts / Bezier Graph / Inspector):\*\*

&#x20;    - \*\*Drawer Header (`36px`):\*\* Clean pill tab switcher (`Drafts \& Clips` | `Velocity Curve` | `Inspector`) + search/filter icons on the right.

&#x20;    - \*\*Drawer Body (`flex-1`, scrollable or canvas):\*\*

&#x20;      - When `Drafts \& Clips` is active: Clean 2-column thumbnail/card grid of CapCut Drafts and Segment cards (showing clip title, duration badge `03.11s`, and keyframe badge).

&#x20;      - When `Velocity Curve` is active: Full-pane interactive Cubic-Bezier `<canvas>` graph editor (`P1`, `P2` handles) + clean numeric inputs and preset pills below.

&#x20;      - When `Inspector` is active: Clean property rows for Position X/Y, Scale X/Y, Rotation, Opacity, and raw JSON preview.

&#x20;    - \*\*Drawer Footer (`40px`):\*\* Left: `Markers / KF Count`. Center: `25 Segments || Backup Ready`. Right: `Restore Backup` action button.



3\. \*\*Row 3 — Mid-Screen Contextual Action Bar (`42px`):\*\*

&#x20;  - \*\*Left Group:\*\* Rounded pill selector (`Select Clip`) + mode pills with subtle icons (`Bezier Graph`, `Scale Pop-In`, `AM XML Import`, `Kinetic Text`).

&#x20;  - \*\*Right Group:\*\* Muted label `Actions with clip:` + sleek action buttons (`Backup Draft`, `Restore Orig`, and primary golden-amber CTA button `Inject Keyframes`).



4\. \*\*Row 4 — Precision Millisecond Timeline \& Meter (`240px`):\*\*

&#x20;  - \*\*Main Timeline Area (`flex-1`):\*\*

&#x20;    - \*\*Millisecond Ruler (`28px`):\*\* Clean time ticks (`0s`, `1s`, `2s` or `100ms`, `200ms` based on zoom) with purple active-range bars underneath.

&#x20;    - \*\*Playhead:\*\* Crisp `2px` white vertical line spanning all tracks, topped with a clean white rounded-rectangle scrubber head (`12px x 18px`).

&#x20;    - \*\*Track Lanes:\*\*

&#x20;      - \*\*Keyframe / Effect Track (Top):\*\* Slim purple pill bars (`#7E22CE`) displaying diamond keyframe icons (`◆`) and curve type label (e.g., `CubicBezier Pop-In`).

&#x20;      - \*\*Primary Video/Text Tracks (Middle):\*\* Rounded clip cards (`border-radius: 8px`, height `44px`). \*\*Selected Clip State:\*\* Must feature a prominent `2px solid #FACC15` (warm yellow) border with vertical yellow grab handles on the left and right edges, plus yellow keyframe dots inside the bottom edge of the clip!

&#x20;      - \*\*Audio Tracks (Bottom):\*\* Rounded teal/emerald clip blocks (`#0D9488`) featuring a decorative/procedural audio waveform silhouette along the bottom half.

&#x20;  - \*\*Right Velocity/Signal Meter (`36px` width):\*\*

&#x20;    - Vertical LED-style gradient meter bar (green-to-yellow-to-red segmented ticks from `0` to `50`) showing real-time curve velocity or audio/keyframe density.



5\. \*\*Row 5 — Bottom Workspace Mode Dock (`36px`):\*\*

&#x20;  - \*\*Left:\*\* Home icon + Settings gear icon.

&#x20;  - \*\*Center:\*\* Clean workspace mode tabs (`Cut \& Timeline`, `Velocity \& Mograph`, `AM XML Transpiler`, `Raw JSON`) where the active tab has a glowing `2px` yellow-green bottom underline bar.

&#x20;  - \*\*Right:\*\* `History` dropdown + Undo / Redo curved arrow buttons.

