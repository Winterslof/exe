# Third-party notices

Transcription Studio bundles or downloads the following. All are free to use; none requires an account, subscription or paid service.

| Component | Role | Licence | Source |
|---|---|---|---|
| Electron / Chromium / Node.js | Application runtime | MIT and component licences (see Electron's `LICENSES.chromium.html` shipped in the install folder) | https://www.electronjs.org |
| whisper.cpp | Local speech recognition engine (bundled CPU build; optional CUDA build downloaded on NVIDIA machines) | MIT | https://github.com/ggml-org/whisper.cpp |
| NVIDIA CUDA runtime libraries (inside the optional GPU build) | GPU acceleration | NVIDIA CUDA EULA (redistribution permitted for these runtime libraries) | https://developer.nvidia.com/cuda-toolkit |
| OpenAI Whisper model weights (ggml conversions) | Speech recognition models, downloaded on first run | MIT | https://huggingface.co/ggerganov/whisper.cpp |
| Silero VAD (ggml conversion) | Voice-activity detection, downloaded on first run | MIT | https://huggingface.co/ggml-org/whisper-vad |
| FFmpeg (LGPL build by BtbN) | Media decoding / audio extraction | LGPL-2.1-or-later. FFmpeg is dynamically separate (own executable). Source: https://ffmpeg.org/ | https://github.com/BtbN/FFmpeg-Builds |
| JFK "ask not" sample (self-test recording) | Verifies the engine works | Public domain (US government work) | whisper.cpp `samples/jfk.wav` |

The exact versions, checksums and sources of what is installed on a given computer are listed in the app under Diagnostics and in `Documents/TranscriptionProjects/Settings/registry.json`.
Licences can change; the application has no paid dependency and each resource can be replaced independently.
