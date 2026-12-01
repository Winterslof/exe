# Test report

| Area | How tested | Result |
|---|---|---|
| Segmentation, exports, correction scopes, WER, zip | `npm test` (Node, Linux + Windows CI) | pass |
| Resumable download, SHA-256 check, safe zip, atomic project writes, pipeline with a fake engine | `test/backend.test.js` | pass |
| Real model download (574 MB, SHA-256) and real transcription of a recorded sample with whisper.cpp | Windows CI (`scripts/ci-engine-check.js`) | pass |
| NSIS installer build, silent install, uninstaller present | Windows CI | pass |
| Installed packaged app runs full pipeline on the sample (`--smoke-test`) | Windows CI | pass |
| Interface: setup, import, track choice, progress, editor, memory, resources, diagnostics | `test/ui/ui.py`, headless Chrome, mocked backend | pass |
| Interface inside the packaged Electron window | not tested | — |
| NVIDIA/CUDA engine | not tested (no GPU on CI) | — |
| Dell G3 3590 (speed, RAM behaviour, long recordings, non-ASCII profile paths) | not tested | — |
| Dubbed TV / overlapping speech accuracy | not measured; no benchmark run | — |
