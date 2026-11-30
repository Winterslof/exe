'use strict';
// Runs the real provisioning + pipeline under plain Node (no Electron) against ./vendor. Used by CI before packaging.
const path = require('path'), fs = require('fs');
const R = require('../main/resources'), { Projects } = require('../main/projects'), { JsonStore } = require('../main/jsonstore'), { Setup } = require('../main/setup'), { runSmoke } = require('../main/smoke');
const root = process.env.TS_DATA_DIR || path.join(require('os').tmpdir(), 'ts-ci'); fs.mkdirSync(root, { recursive: true }); R.ensureDirs(root);
const resDir = path.join(__dirname, '..', 'vendor');
const ctx = { root, asciiRoot: R.asciiRoot(root), resDir, manifest: R.loadManifest(resDir), registry: new R.Registry(path.join(root, 'Settings', 'registry.json')), projects: new Projects(root), store: new JsonStore(path.join(root, 'Settings')) };
ctx.setup = new Setup(ctx);
runSmoke(ctx, process.env.TS_SMOKE_OUT || path.join(root, 'engine-check.json')).then((r) => { console.log(JSON.stringify(r, null, 2)); process.exit(r.ok ? 0 : 1); });
