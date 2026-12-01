# Renderer test in headless Chrome with a mocked window.api (the real backend is covered by backend tests and the Windows CI run).
import sys, json, pathlib
from playwright.sync_api import sync_playwright
root = pathlib.Path(__file__).resolve().parents[2]
MOCK = r"""
(() => {
  const listeners = []; let ready = false; const store = { datasets: [], corrections: [{id:'c1',from:'Ladybog',to:'Ladybug',lang:'en',ts:Date.now()},{id:'c2',from:'Ladybog',to:'Ladybug',lang:'en',ts:Date.now()}], log: [], models: [] };
  const words = (t,s)=>t.split(' ').map((x,i)=>({t:x,s:s+i*0.4,e:s+i*0.4+0.35,p:0.9}));
  const proj = { id:'p1', name:'Demo', kind:'audio', lang:'en', duration:6, status:'ready', updatedAt:Date.now(), createdAt:Date.now(), translate:{on:false,target:'en',tone:'natural',note:''},
    lines:[{id:'l1',start:0.2,end:2,words:words('Hello there friend',0.2),tr:''},{id:'l2',start:2.4,end:4,words:words('Ask not what',2.4),tr:''}], processing:{exports:{dir:'C:/x'}} };
  const emit = (m) => listeners.forEach(f => f(m));
  window.__calls = []; window.__emit = emit;
  const L = (n, v) => (...a) => { window.__calls.push(n); return Promise.resolve(typeof v === 'function' ? v(...a) : v); };
  window.api = {
    getState: L('getState', () => ({ version:'0.1.0', root:'C:/TP', setup:{ ready, state:{} } })),
    startSetup: L('startSetup', async () => { const steps=['Detecting your computer','Downloading the speech model','Testing transcription on a sample'];
      for (let i=0;i<steps.length;i++){ emit({type:'setup',step:i,steps,detail:'step '+i,pct:i*30}); await new Promise(r=>setTimeout(r,60)); }
      ready = true; emit({type:'setup',step:3,steps,detail:'Ready',pct:100,done:true}); return {ok:true}; }),
    pickFile: L('pickFile', 'C:\\media\\clip.mp4'),
    pathForFile: L('pathForFile', 'C:\\media\\clip.mp4'),
    probe: L('probe', { durationSec: 6, video: true, audio: [{ordinal:0,lang:'eng',channels:2,codec:'aac'},{ordinal:1,lang:'fra',channels:2,codec:'aac'}], sizeBytes: 5e6 }),
    startPipeline: L('startPipeline', async (req) => { window.__req = req; for (const [s,p] of [['Extracting audio',10],['Transcribing',60],['Writing subtitle files',96]]) { emit({type:'pipeline',id:req.id,stage:s,pct:p,detail:'working'}); await new Promise(r=>setTimeout(r,60)); }
      emit({type:'pipeline',id:req.id,stage:'Done',pct:100,done:true}); return { id:'p1' }; }),
    cancelPipeline: L('cancel', true),
    projects: { list: L('list', () => [{ id:'p1', name:'Demo', lang:'en', duration:6, updatedAt:Date.now(), lines:2, status:'ready' }]),
      open: L('open', () => ({ project: JSON.parse(JSON.stringify(proj)), recovered:false, wavUrl:'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=', originalUrl:null })),
      save: L('save', true), remove: L('remove', true),
      peaks: L('peaks', () => ({ peaks: new Uint8Array(new Int16Array(2400).map((_,i)=>i%2?8000:-8000).buffer), env: new Uint8Array(new Float32Array(600).fill(0.1).buffer) })), proxy: L('proxy', null) },
    store: { all: L('storeAll', (n) => store[n] || []), put: L('storePut', (n, r) => { const a = (store[n] = store[n] || []); const i = a.findIndex(x => x.id === r.id); if (i >= 0) a[i] = r; else a.push(r); }), del: L('storeDel', (n, id) => { store[n] = (store[n]||[]).filter(x => x.id !== id); }), clear: L('storeClear', (n) => { store[n] = []; }) },
    dataset: { saveFromProject: L('dsSave', (id, m) => ({ id:'d1', name:m.name, verified:!!m.verified, project:{duration:6,lines:[]}, lang:'en' })), exportTraining: L('dsExp', null) },
    saveText: L('saveText', 'C:/out.txt'), saveZip: L('saveZip', 'C:/out.zip'), revealPath: L('reveal', true),
    diagnostics: L('diag', { root:'C:/TP', hw:{cpu:{model:'Intel i5-9300H',physicalCores:4,logicalThreads:8},ram:{totalMB:8000},gpus:[{name:'GTX 1650'}],disk:{freeGB:120},os:{caption:'Windows 11'}}, setup:{done:true,engine:{model:'large-v3-turbo-q5_0',backend:'cpu',modelPath:'C:/TP/Models/ggml.bin'},profile:{threads:4}}, registry:{}, manifest:{}, logTail:'line1\nline2', freeMB:3000, totalMB:8000, licensesDir:'C:/lic' }),
    checkResources: L('chk', {ok:true}), onEvent: (cb) => { listeners.push(cb); return () => {}; },
  };
})();
"""
errors = []
def check(c, msg):
    if not c: errors.append(msg); print('FAIL', msg)
    else: print('ok  ', msg)
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--allow-file-access-from-files'])
    pg = b.new_page(viewport={'width': 1300, 'height': 800}); logs = []
    pg.on('pageerror', lambda e: logs.append('pageerror: ' + str(e))); pg.on('console', lambda m: logs.append(m.text) if m.type == 'error' else None)
    pg.add_init_script(MOCK); pg.goto('file://' + str(root / 'renderer' / 'index.html'))
    pg.wait_for_selector('.setupwrap, .drop', timeout=8000)
    pg.wait_for_selector('.drop', timeout=8000); check(True, 'first-run setup completes and Home appears')
    check('startSetup' in pg.evaluate('window.__calls'), 'setup started automatically when not ready')
    pg.click('.drop'); pg.wait_for_selector('#iName'); check(pg.locator('#iTrack option').count() == 2, 'multi-track file offers audio track choice')
    pg.select_option('#iTrack', '1'); pg.select_option('#iLang', 'en'); pg.click('[data-act=startTranscribe]')
    pg.wait_for_selector('text=Open in editor', timeout=8000); req = pg.evaluate('window.__req')
    check(req['audioOrdinal'] == 1 and req['lang'] == 'en' and req['srcPath'].endswith('clip.mp4'), 'request carries path, track and language')
    pg.click('text=Open in editor'); pg.wait_for_selector('.w', timeout=8000); check(pg.locator('.w').count() >= 6, 'editor shows aligned words')
    pg.screenshot(path='/tmp/ui_studio.png')
    for v, txt in [('memory', 'Correction memory'), ('resources', 'Resources'), ('diagnostics', 'Diagnostics'), ('history', 'history'), ('datasets', 'Datasets')]:
        pg.click(f'.nav[data-v={v}]'); pg.wait_for_selector(f'h1:has-text("{txt}")', timeout=5000); pg.wait_for_timeout(150)
    pg.click('.nav[data-v=resources]'); pg.wait_for_selector('text=Intel i5-9300H'); check(True, 'resources view shows hardware')
    pg.click('.nav[data-v=memory]'); pg.wait_for_selector('text=Ladybog'); pg.select_option('[data-corrscope=c1]', 'disabled'); check(True, 'memory view lists and re-scopes corrections')
    pg.screenshot(path='/tmp/ui_memory.png')
    pg.click('.nav[data-v=dashboard]'); pg.wait_for_selector('text=Demo'); check(True, 'project listed on Home')
    b.close()
real = [l for l in logs if 'Content Security' not in l]
check(not real, 'no console/page errors: ' + '; '.join(real)[:300])
sys.exit(1 if errors else 0)
