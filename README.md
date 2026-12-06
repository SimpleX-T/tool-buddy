# Tool Buddy

Camera-powered spatial workshop memory assistant. Tool Buddy watches you while you work, maps your room before you start, tracks every tool you pick up or set down, and answers *"Where did I put my tweezers?"* with exact landmark descriptions and visual snapshot proof.

## Features

- **Pre-Work Workspace Scanner**: Capture 2–6 angles of your room before starting so the model learns furniture and landmarks (*"brown table beside the door"*, *"soldering mat"*, *"pegboard"*).
- **Multi-Camera Coverage**: Connect multiple USB/built-in webcams simultaneously, plus phone/IP camera streams or photo feeds, each with independent motion-settle tracking and custom angle labels.
- **Git-Style Workspace Diff**: Automatic interval checkpoints (`#hash` commits) with an interactive Wipe Slider, Pixel Change Heatmap, Side-by-Side split, `+ / ~ / -` tool movement changelog, and AI visual cleanup checklist.
- **Interactive App Walkthrough**: First-visit and on-demand 5-step guided tour explaining every workflow clearly.
- **Interactive Workspace Zones**: Draw custom polygon zones directly over your room scan so both online VLMs and local models know exact named locations.
- **4 Vision & Recall Modes**:
  1. **Hybrid (Recommended)**: Local motion-settle detection isolates where you put something down, then calls Hugging Face VLM once to identify the tool and location.
  2. **Hugging Face Online VLM**: Uses your `HF_TOKEN` via Hugging Face Inference Router (`Qwen/Qwen2.5-VL-7B-Instruct`, `Llama-3.2-11B-Vision-Instruct`, etc.).
  3. **Local Trained Model (100% Offline)**: Train a real TensorFlow.js transfer-learning neural classifier (MobileNetV2 + custom dense head, or air-gapped Patch-HOG fallback) right inside the browser on your own tools and workspace landmarks.
  4. **Local Ollama / llama.cpp**: Connect to local vision models like `qwen2.5vl:3b` or `moondream`.
- **Instant Recall Command Bar**: Type or speak questions (*"Where are my tweezers?"*) and get direct answers + highlighted snapshot proof.
- **Render + PostgreSQL Ready**: Automatically uses PostgreSQL (including DB-backed snapshot & model weight storage) whenever `DATABASE_URL` is set, and falls back to local SQLite for zero-config development.

## Local Quickstart

```bash
bun install
bun run dev
```

Open `http://localhost:5173`.

1. Go to **Settings** → paste your Hugging Face token (or pick **Local Trained Model**).
2. Go to **Workspace Scan** → capture 2–4 angles of your workspace and click **Build Spatial Context**.
3. Go to **Watch Bench** → click **Enable Camera** → **Start Auto-Watch**.
4. Whenever you forget where a tool is, ask in the top recall bar.

## Deploy on Render

This repo includes [render.yaml](./render.yaml) and [Dockerfile](./Dockerfile):

1. In Render, click **New → Blueprint** and connect the `tool-buddy` GitHub repo.
2. Render provisions the `tool-buddy-db` PostgreSQL database and links `DATABASE_URL` automatically.
3. Add your `HF_TOKEN` in Render's environment prompt (or later inside the app's Settings page).
4. Open your Render HTTPS URL — browser camera access works automatically over HTTPS.
