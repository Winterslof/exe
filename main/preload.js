'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');
const inv = (ch, ...a) => ipcRenderer.invoke(ch, ...a);
contextBridge.exposeInMainWorld('api', {
  getState: () => inv('state:get'),
  startSetup: () => inv('setup:start'),
  pickFile: () => inv('dialog:open'),
  pathForFile: (f) => webUtils.getPathForFile(f),
  startPipeline: (req) => inv('pipeline:start', req),
  probe: (p) => inv('media:probe', p),
  cancelPipeline: () => inv('pipeline:cancel'),
  projects: { list: () => inv('projects:list'), open: (id) => inv('projects:open', id), save: (p) => inv('projects:save', p), remove: (id) => inv('projects:remove', id), peaks: (id) => inv('projects:peaks', id), proxy: (id) => inv('projects:proxy', id), writeExports: (id, opts) => inv('projects:exports', id, opts), mediaUrl: (id, kind) => inv('projects:mediaUrl', id, kind) },
  store: { all: (n) => inv('store:all', n), put: (n, r) => inv('store:put', n, r), del: (n, id) => inv('store:del', n, id), clear: (n) => inv('store:clear', n) },
  dataset: { saveFromProject: (id, meta) => inv('dataset:save', id, meta), exportTraining: () => inv('dataset:export') },
  saveText: (name, text) => inv('file:saveText', name, text),
  saveZip: (name, files) => inv('file:saveZip', name, files),
  revealPath: (p) => inv('shell:reveal', p),
  diagnostics: () => inv('diagnostics:get'),
  checkResources: () => inv('resources:check'),
  onEvent: (cb) => { const h = (_e, m) => cb(m); ipcRenderer.on('ts:event', h); return () => ipcRenderer.removeListener('ts:event', h); },
});
