'use strict';
// Hardware discovery. Everything here is read from the machine at runtime; nothing is assumed.
const os = require('os');
const fs = require('fs');
const { execFile } = require('child_process');

function run(cmd, args, timeout = 10000) {
  return new Promise((resolve) => {
    try {
      execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => resolve(err ? null : String(stdout)));
    } catch { resolve(null); }
  });
}
const ps = (script) => run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script]);
const asArray = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
function parseJson(s) { try { return s ? JSON.parse(s) : null; } catch { return null; } }

async function detect(dataDir) {
  const cpus = os.cpus() || [];
  const hw = {
    detectedAt: new Date().toISOString(),
    cpu: { model: (cpus[0] && cpus[0].model || 'unknown').trim(), logicalThreads: cpus.length || 1, physicalCores: null },
    ram: { totalMB: Math.round(os.totalmem() / 1048576), freeMB: Math.round(os.freemem() / 1048576) },
    os: { platform: process.platform, release: os.release(), arch: process.arch, caption: null, build: null },
    gpus: [], nvidia: null, disk: null, storageType: null,
  };
  if (process.platform === 'win32') {
    const [cpuJ, gpuJ, osJ, diskJ] = await Promise.all([
      ps('Get-CimInstance Win32_Processor | Select-Object Name,NumberOfCores,NumberOfLogicalProcessors | ConvertTo-Json -Compress'),
      ps('Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM,DriverVersion | ConvertTo-Json -Compress'),
      ps('Get-CimInstance Win32_OperatingSystem | Select-Object Caption,BuildNumber,Version | ConvertTo-Json -Compress'),
      ps('Get-PhysicalDisk | Select-Object FriendlyName,MediaType,Size | ConvertTo-Json -Compress'),
    ]);
    const cpu = asArray(parseJson(cpuJ));
    if (cpu.length) {
      hw.cpu.model = String(cpu[0].Name || hw.cpu.model).trim();
      hw.cpu.physicalCores = cpu.reduce((a, c) => a + (c.NumberOfCores || 0), 0) || null;
      hw.cpu.logicalThreads = cpu.reduce((a, c) => a + (c.NumberOfLogicalProcessors || 0), 0) || hw.cpu.logicalThreads;
    }
    hw.gpus = asArray(parseJson(gpuJ)).map((g) => ({ name: g.Name, driver: g.DriverVersion, adapterRamMB: g.AdapterRAM ? Math.round(g.AdapterRAM / 1048576) : null }));
    const o = parseJson(osJ); if (o) { hw.os.caption = o.Caption; hw.os.build = o.BuildNumber; }
    hw.storageType = asArray(parseJson(diskJ)).map((d) => ({ name: d.FriendlyName, type: d.MediaType, sizeGB: d.Size ? Math.round(d.Size / 1e9) : null }));
  }
  // NVIDIA: nvidia-smi gives real dedicated VRAM (WMI AdapterRAM caps at 4 GB and is unreliable).
  const smi = await run('nvidia-smi', ['--query-gpu=name,memory.total,memory.free,driver_version', '--format=csv,noheader,nounits']);
  if (smi) {
    const row = smi.trim().split(/\r?\n/)[0].split(',').map((s) => s.trim());
    if (row.length >= 4) hw.nvidia = { name: row[0], vramTotalMB: +row[1], vramFreeMB: +row[2], driver: row[3] };
  }
  try { const s = fs.statfsSync(dataDir); hw.disk = { freeGB: +(s.bavail * s.bsize / 1e9).toFixed(1), totalGB: +(s.blocks * s.bsize / 1e9).toFixed(1) }; } catch { }
  if (!hw.cpu.physicalCores) hw.cpu.physicalCores = Math.max(1, Math.round(hw.cpu.logicalThreads / 2));
  return hw;
}

// Picks a processing profile from the detected hardware. Memory is the binding constraint.
function chooseProfile(hw, installedModels = []) {
  const total = hw.ram.totalMB;
  let model;
  if (total >= 6500) model = 'large-v3-turbo-q5_0';       // ~1.6 GB resident: comfortable on 8 GB
  else if (total >= 3500) model = 'small-q5_1';
  else model = 'base-q5_1';
  const threads = Math.max(2, Math.min(hw.cpu.physicalCores || 4, 6));
  const gpuCandidate = !!(hw.nvidia && hw.nvidia.vramTotalMB >= 3000);
  return { model, threads, gpuCandidate, minFreeMBToStart: model.startsWith('large') ? 2300 : 1200, installedModels };
}
module.exports = { detect, chooseProfile, run };
