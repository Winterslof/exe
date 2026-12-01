# Transcription Studio (Windows)

A local, private transcription app for Windows 11. Install it, open it, choose a recording: it transcribes on your own computer, adds word timings, writes subtitle files (SRT, VTT, ASS, TXT, JSON), saves a project, and lets you correct it in a waveform editor. No accounts, no uploads, no telemetry.

## Install
1. Open the **Releases** page of this repository and download `Transcription-Studio-Setup-<version>.exe` from the newest build.
2. Run it. Windows SmartScreen will say **Unknown publisher** because the installer is not code-signed: choose **More info → Run anyway**.
3. Click Install, then Finish. The app opens and sets itself up the first time (needs internet once, a few hundred MB, resumable). After that it works offline.
4. Drop an audio or video file onto the window.

Everything is stored in `Documents\TranscriptionProjects\` (projects, models, exports, logs). Uninstalling does not delete that folder.

## What it does
- Audio and video input (FFmpeg decodes almost anything), audio-track choice.
- whisper.cpp speech recognition with a model chosen for your RAM (8 GB → `large-v3-turbo` quantised; smaller models on weaker machines), voice-activity filtering, language detection on the most speech-dense part, chunking with checkpoints so a cancel or crash resumes.
- Memory guard for 8 GB machines: sequential processing, retry with fewer threads, clear stop message instead of freezing.
- Optional GPU (NVIDIA CUDA) engine downloaded at first run, verified with a real test transcription, automatic fallback to the processor.
- Word timings from the engine's token timestamps (not forced alignment; confidence is the engine's token probability and is uncalibrated).
- Editor: waveform, word dragging, split/merge, undo, tap-timing, video preview, exports with ASS styling and karaoke.
- Correction memory with scopes, used as find-and-replace and as a decoding hint (no model training).
- Project autosave with rolling backups and recovery.

## Not implemented (honest list)
Speaker diarization · backing-vocal / overlapping-speech separation · local translation models · model fine-tuning · spectrogram view · in-app updates and rollback (updates are new installers) · per-chunk language switching (language is detected once per recording) · code signing.

## Verification status
See `docs/TEST_REPORT.md`. In short: unit tests, a real whisper.cpp transcription with SHA-256-verified model download, installer build, silent install and an installed-app self-check all run on a Windows CI runner; the interface is tested in headless Chrome against a mocked backend. **Nothing has been run on a physical Dell G3 3590**, GPU/CUDA has not been exercised at all (CI has no GPU), and the interface has not been clicked through inside the packaged Electron app.

## Build
`npm ci && node scripts/fetch-vendor.js && npm run dist` (Windows). CI does this on every push to `main` and publishes the installer to Releases. Third-party licences: `THIRD_PARTY_NOTICES.md`.
