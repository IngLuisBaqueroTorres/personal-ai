# Personal AI Desktop

The desktop app uses React and TypeScript for its interface and Rust commands for
native window operations. The workspace keeps its original principal view and
adds molecular and chat views. The selected view, window transparency, and
molecular color, and electron density are stored in the existing SQLite
settings database. The molecular submenu opens a separate window with metallic
presets, a custom color picker, and an electron-density control. Changes apply
to the molecular view immediately, and workspace windows are excluded from the
taskbar.

## Development

- `pnpm install` installs frontend dependencies.
- `pnpm tauri dev` starts the desktop application.
- `pnpm build` checks TypeScript and creates the frontend production build.

Window controls and transparency are implemented in `src-tauri/src/window_commands.rs`.
UI preferences are stored through `src-tauri/src/ui_preferences.rs`.

The main interface is composed in `src/App.tsx`. Its sidebar, main panel,
settings hook, and individual section views live under `src/features/app/`.

## Local Whisper transcription

The `Voz` section accepts an audio file and sends it to the local Faster-Whisper
service. It uses the existing Tauri command and Rust-to-Python subprocess
architecture. Python dependencies are declared in
`../../services/python/requirements.txt`.

The default model is `large-v3-turbo`. CUDA is used when available; otherwise the
service can use CPU with `int8` computation. Configure the default model, device,
or language with `PERSONAL_AI_WHISPER_MODEL`,
`PERSONAL_AI_WHISPER_DEVICE`, and `PERSONAL_AI_WHISPER_LANGUAGE`.

To validate a file:

1. Start the app and open `Voz`.
2. Select a WAV, MP3, M4A, AAC, FLAC, OGG, OPUS, or WEBM file.
3. Choose `small`, the language, and the preferred execution mode.
4. Select `Transcribir archivo`.

## Live microphone transcription

The `Voz` section also lists the browser-visible audio input devices. Selecting
`Comenzar a escuchar` captures only the selected microphone, performs bounded
PCM buffering and RMS silence detection, and sends overlapping 16 kHz WAV chunks
to a persistent Python Whisper worker.

Use `Detener` to disconnect the microphone and stop the worker. `Limpiar`
clears only the live transcription text.

## Local CUDA environment

Create the project-local environment and install its pinned CUDA runtime
dependencies with:

```powershell
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r services/python/requirements.txt
```

The requirements include CTranslate2-compatible CUDA 12 cuBLAS, cuDNN, runtime,
and NVRTC wheels. Tauri selects `.venv\Scripts\python.exe` automatically for
development. The Whisper worker registers the NVIDIA wheel DLL directories before
importing CTranslate2.
