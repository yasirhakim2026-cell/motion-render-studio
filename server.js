const express = require('express');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { spawnSync } = require('child_process');
const AdmZip = require('adm-zip');
const { bundle } = require('@remotion/bundler');
const { renderMedia, selectComposition, getCompositions, makeCancelSignal } = require('@remotion/renderer');
const { renderHtmlCanvasProject } = require('./src/htmlRenderer');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Folders (100% portable — works from any drive/directory)
const BASE_DIR = __dirname;
const UPLOADS_DIR = path.join(BASE_DIR, 'uploads');
const PROJECTS_DIR = path.join(BASE_DIR, 'projects');
let OUTPUT_DIR = path.join(BASE_DIR, 'out');

[UPLOADS_DIR, PROJECTS_DIR, OUTPUT_DIR].forEach(dir => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

app.use('/out', express.static(OUTPUT_DIR));
app.use('/projects', express.static(PROJECTS_DIR));
app.use('/node_modules', express.static(path.join(BASE_DIR, 'node_modules')));

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOADS_DIR),
  filename: (req, file, cb) => {
    const unique = Date.now() + '-' + Math.round(Math.random() * 1e9);
    cb(null, unique + '-' + file.originalname.replace(/\s+/g, '_'));
  },
});
const upload = multer({ storage });

// Sequential Job Queue
const renderQueue = [];
let isRendering = false;
let activeJob = null;
let activeCancelFn = null;
const clients = [];

function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  clients.forEach(c => c.res.write(payload));
}

app.get('/api/events', (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
  });
  res.write('\n');
  const clientId = Date.now();
  clients.push({ id: clientId, res });

  res.write(`event: queue\ndata: ${JSON.stringify({ queue: renderQueue, activeJob, outputDir: OUTPUT_DIR })}\n\n`);

  req.on('close', () => {
    const idx = clients.findIndex(c => c.id === clientId);
    if (idx !== -1) clients.splice(idx, 1);
  });
});

app.get('/api/settings', (req, res) => {
  res.json({ outputDir: OUTPUT_DIR });
});

app.post('/api/settings', (req, res) => {
  const { outputDir } = req.body;
  if (outputDir && fs.existsSync(outputDir)) {
    OUTPUT_DIR = outputDir;
    broadcast('settings', { outputDir: OUTPUT_DIR });
    return res.json({ success: true, outputDir: OUTPUT_DIR });
  }
  res.status(400).json({ error: 'Folder tidak ditemukan' });
});

// Sanitize workspace folder name (strictly alphanumeric, dash, underscore)
function sanitizeWorkspace(raw) {
  const clean = String(raw || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  return clean || 'umum';
}

// Resolve safe file path inside OUTPUT_DIR (prevents path traversal)
function resolveOutputFile(workspace, filename) {
  const ws = sanitizeWorkspace(workspace);
  const safeName = path.basename(String(filename || ''));
  if (!safeName || !safeName.toLowerCase().endsWith('.mp4')) return null;
  const dir = ws === 'umum' ? OUTPUT_DIR : path.join(OUTPUT_DIR, ws);
  const full = path.resolve(dir, safeName);
  const rootResolved = path.resolve(OUTPUT_DIR);
  if (!full.startsWith(rootResolved + path.sep) && full !== rootResolved) return null;
  return { ws, dir, safeName, full };
}

// Auto-cleanup temp uploads & extracted projects older than 24 hours
function cleanupTempFolders() {
  const MAX_AGE_MS = 24 * 60 * 60 * 1000;
  const now = Date.now();
  const activeDirs = new Set(
    [activeJob, ...renderQueue]
      .filter(Boolean)
      .map(j => j.projectDir)
      .filter(Boolean)
      .map(p => path.resolve(p))
  );

  for (const base of [UPLOADS_DIR, PROJECTS_DIR]) {
    if (!fs.existsSync(base)) continue;
    for (const entry of fs.readdirSync(base)) {
      const full = path.resolve(base, entry);
      try {
        const stat = fs.statSync(full);
        if (now - stat.mtimeMs < MAX_AGE_MS) continue;
        // Skip if currently used by an active/queued job
        const inUse = [...activeDirs].some(ad => ad === full || ad.startsWith(full + path.sep));
        if (inUse) continue;
        fs.rmSync(full, { recursive: true, force: true });
      } catch {}
    }
  }
}
cleanupTempFolders();
setInterval(cleanupTempFolders, 6 * 60 * 60 * 1000).unref();

app.get('/api/outputs', (req, res) => {
  if (!fs.existsSync(OUTPUT_DIR)) return res.json({ workspaces: ['umum'], files: [] });
  const filterWs = req.query.workspace ? sanitizeWorkspace(req.query.workspace) : null;
  const workspaces = new Set(['umum']);
  const files = [];

  function collectMp4(dir, wsName) {
    if (!fs.existsSync(dir)) return;
    for (const f of fs.readdirSync(dir)) {
      const full = path.join(dir, f);
      const stat = fs.statSync(full);
      if (stat.isDirectory()) continue;
      if (!f.toLowerCase().endsWith('.mp4')) continue;
      files.push({
        name: f,
        workspace: wsName,
        size: (stat.size / (1024 * 1024)).toFixed(2) + ' MB',
        sizeBytes: stat.size,
        date: stat.mtime,
        url: wsName === 'umum'
          ? `/out/${encodeURIComponent(f)}`
          : `/out/${encodeURIComponent(wsName)}/${encodeURIComponent(f)}`,
      });
    }
  }

  // Root files belong to 'umum'
  collectMp4(OUTPUT_DIR, 'umum');

  // Subfolders are individual workspaces
  for (const entry of fs.readdirSync(OUTPUT_DIR)) {
    const full = path.join(OUTPUT_DIR, entry);
    try {
      if (fs.statSync(full).isDirectory()) {
        const ws = sanitizeWorkspace(entry);
        workspaces.add(ws);
        collectMp4(full, ws);
      }
    } catch {}
  }

  const filtered = filterWs && filterWs !== 'semua'
    ? files.filter(f => f.workspace === filterWs)
    : files;
  filtered.sort((a, b) => new Date(b.date) - new Date(a.date));

  res.json({
    workspaces: Array.from(workspaces),
    files: filtered,
  });
});

// Rename an MP4 file inside a workspace
app.post('/api/outputs/rename', (req, res) => {
  const { workspace = 'umum', oldName, newName } = req.body;
  const src = resolveOutputFile(workspace, oldName);
  if (!src || !fs.existsSync(src.full)) {
    return res.status(404).json({ error: 'File video tidak ditemukan' });
  }
  const cleanNew = String(newName || '').trim().replace(/\.mp4$/i, '').replace(/[^\w-]/g, '_') + '.mp4';
  const dst = resolveOutputFile(workspace, cleanNew);
  if (!dst) return res.status(400).json({ error: 'Nama file baru tidak valid' });
  if (fs.existsSync(dst.full) && dst.full !== src.full) {
    return res.status(409).json({ error: 'Nama file tersebut sudah ada di workspace ini' });
  }
  try {
    fs.renameSync(src.full, dst.full);
    broadcast('outputs_changed', { action: 'rename', workspace: src.ws, name: dst.safeName });
    res.json({ success: true, name: dst.safeName });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Delete an MP4 file inside a workspace
app.delete('/api/outputs', (req, res) => {
  const { workspace = 'umum', name } = req.body;
  const target = resolveOutputFile(workspace, name);
  if (!target || !fs.existsSync(target.full)) {
    return res.status(404).json({ error: 'File video tidak ditemukan' });
  }
  try {
    fs.unlinkSync(target.full);
    broadcast('outputs_changed', { action: 'delete', workspace: target.ws, name: target.safeName });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Upload Voiceover / Music
app.post('/api/upload-audio', upload.single('audioFile'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Tidak ada audio diunggah' });
  res.json({
    success: true,
    audioPath: req.file.path,
    filename: req.file.originalname,
  });
});

// Helper: Run mix.py if present to synthesize full SFX + BGM + Voice (skip if pre-built mix.mp3/mix.wav already exists!)
function synthesizeProceduralAudio(targetDir) {
  let mixPy = null;
  let prebuiltMix = null;
  let libraryDir = null;

  function scan(dir) {
    const files = fs.readdirSync(dir);
    for (const f of files) {
      const full = path.join(dir, f);
      if (fs.statSync(full).isDirectory() && f !== 'node_modules') {
        if (f.toLowerCase() === 'library') libraryDir = full;
        scan(full);
      } else {
        const lower = f.toLowerCase();
        if (lower === 'mix.py') mixPy = full;
        if (lower === 'mix.mp3' || lower === 'mix.wav') prebuiltMix = full;
      }
    }
  }
  scan(targetDir);

  // If ZIP already ships a pre-built mix.mp3 or mix.wav, use it immediately without blocking on Python!
  if (prebuiltMix && fs.existsSync(prebuiltMix)) {
    console.log(`[Audio] Menggunakan audio mix siap pakai dari ZIP: ${prebuiltMix}`);
    return { audioPath: prebuiltMix, mixPyFound: Boolean(mixPy), error: null };
  }

  if (!mixPy) return { audioPath: null, mixPyFound: false, error: null };

  const episodeDir = path.dirname(mixPy);
  const outDir = path.join(episodeDir, 'out');
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
  const mixWavOut = path.join(outDir, 'mix.wav');
  const mixWavLocal = path.join(episodeDir, 'mix.wav');

  // Fallback for libraryDir if not bundled inside the uploaded episode ZIP
  if (!libraryDir) {
    const candidates = [
      path.join(BASE_DIR, 'library'),
      'D:\\Codex\\LocalData\\ChatGPTWorkspaces\\MOTION\\lemo-opuscar-crayon-kit',
      'D:\\antigravity-customizations\\skills\\cartoon-3d-animated-shorts',
    ];
    for (const cand of candidates) {
      if (fs.existsSync(cand) && (
        fs.existsSync(path.join(cand, 'core', 'audio', 'sfx.py')) ||
        fs.existsSync(path.join(cand, 'audio', 'sfx.py')) ||
        fs.existsSync(path.join(cand, 'templates', 'audio', 'sfx.py'))
      )) {
        libraryDir = cand;
        break;
      }
    }
  }

  if (libraryDir) {
    const libJsonPath = path.join(episodeDir, 'library.json');
    try {
      fs.writeFileSync(libJsonPath, JSON.stringify({ LIB: libraryDir.replace(/\\/g, '/') }));
      console.log(`[Audio Synthesizer] library.json dibuat -> LIB: ${libraryDir}`);
    } catch (e) {
      console.error('[Audio Synthesizer] Gagal menulis library.json:', e.message);
    }
  }

  // Check if mix.wav was already generated previously
  if (fs.existsSync(mixWavOut)) {
    console.log(`[Audio Synthesizer] Menggunakan mix.wav yang sudah tersedia: ${mixWavOut}`);
    return { audioPath: mixWavOut, mixPyFound: true, error: null };
  }
  if (fs.existsSync(mixWavLocal)) {
    console.log(`[Audio Synthesizer] Menggunakan mix.wav yang sudah tersedia: ${mixWavLocal}`);
    return { audioPath: mixWavLocal, mixPyFound: true, error: null };
  }

  console.log(`[Audio Synthesizer] Menemukan ${mixPy}. Menjalankan Python audio synthesis (timeout 60s)...`);
  let lastErr = null;
  const pyBins = process.platform === 'win32' ? ['python', 'py', 'python3'] : ['python3', 'python'];

  for (const pyBin of pyBins) {
    try {
      const py = spawnSync(pyBin, [mixPy, mixWavOut], {
        cwd: episodeDir,
        windowsHide: true,
        encoding: 'utf8',
        timeout: 60000,
      });

      if (py.status === 0 && fs.existsSync(mixWavOut)) {
        console.log(`[Audio Synthesizer] Berhasil membuat trek audio master: ${mixWavOut}`);
        return { audioPath: mixWavOut, mixPyFound: true, error: null };
      }
      if (py.status === 0 && fs.existsSync(mixWavLocal)) {
        console.log(`[Audio Synthesizer] Berhasil membuat trek audio master: ${mixWavLocal}`);
        return { audioPath: mixWavLocal, mixPyFound: true, error: null };
      }

      lastErr = py.stderr || py.stdout || (py.error && py.error.message);
      if (lastErr) console.warn(`[Audio Synthesizer ${pyBin} Output]:`, lastErr);
    } catch (err) {
      lastErr = err.message;
    }
  }

  console.error('[Audio Synthesizer Failed]: mix.py gagal menghasilkan mix.wav. Detail:', lastErr);
  return { audioPath: null, mixPyFound: true, error: lastErr };
}

// Helper: Auto-detect duration, total frames, fps, and resolution for HTML Canvas projects
function detectHtmlProjectMeta(htmlDir, foundHtml, foundRenderScript, detectedAudio) {
  let fps = 30;
  let width = 1080;
  let height = 1920;
  let endFrame = null;

  // Read candidate source files for static analysis (project files prioritized before generic library scripts)
  const candidateFiles = [
    foundHtml,
    path.join(htmlDir, 'main.js'),
    path.join(htmlDir, 'core.js'),
    path.join(htmlDir, 'shots.js'),
    path.join(path.dirname(htmlDir), 'build.py'),
    path.join(htmlDir, 'README.md'),
    path.join(htmlDir, 'README.txt'),
    path.join(path.dirname(htmlDir), 'README.md'),
    path.join(path.dirname(htmlDir), 'README.txt'),
    foundRenderScript,
  ].filter(f => f && fs.existsSync(f));

  const seen = new Set();
  const texts = [];
  for (const f of candidateFiles) {
    const resolved = path.resolve(f);
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    texts.push({
      name: path.basename(f).toLowerCase(),
      isLib: resolved.toLowerCase().includes(`${path.sep}library${path.sep}`),
      content: fs.readFileSync(f, 'utf8'),
    });
  }

  // 1. Detect FPS (prefer explicit FPS constant, default 30)
  for (const { name, content } of texts) {
    if (name === 'main.js' || name === 'core.js' || name === 'index.html') {
      const fpsMatch = content.match(/\b(?:const|let|var|window\.)\s*FPS\s*=\s*(\d+(?:\.\d+)?)/);
      if (fpsMatch) {
        const v = Number(fpsMatch[1]);
        if (v >= 12 && v <= 120) { fps = v; break; }
      }
    }
  }

  // 2. Detect Viewport / Dimensions (ignore generic library docs, prefer full-res project declaration)
  let bestPixels = 0;
  for (const { isLib, content } of texts) {
    if (isLib) continue;
    const vpMatch = content.match(/viewport\s*:\s*\{\s*width\s*:\s*(\d+)\s*,\s*height\s*:\s*(\d+)/);
    if (vpMatch) {
      const w = parseInt(vpMatch[1], 10);
      const h = parseInt(vpMatch[2], 10);
      if (w * h > bestPixels) { width = w; height = h; bestPixels = w * h; }
    }
    const sizeRegex = /(?:--size['",\s]+['"]?|vertical\s+|landscape\s+)(\d{3,4})x(\d{3,4})/gi;
    let sm;
    while ((sm = sizeRegex.exec(content)) !== null) {
      const w = parseInt(sm[1], 10);
      const h = parseInt(sm[2], 10);
      if (w * h > bestPixels) { width = w; height = h; bestPixels = w * h; }
    }
  }

  // 3. Detect explicit total/end frames (e.g. TOTAL_FRAMES = 900, or render.mjs/README "0 1784")
  for (const { name, content } of texts) {
    const tfMatch = content.match(/\b(?:TOTAL_FRAMES|FRAME_COUNT|END_FRAME|MAX_FRAME)\s*=\s*(\d+)/i);
    if (tfMatch) {
      const v = parseInt(tfMatch[1], 10);
      if (v > 0) { endFrame = v; break; }
    }
    if (name === 'render.mjs' || name === 'render.js' || name === 'readme.md') {
      const cliRange = content.match(/render\.m?js\s+\S+\s+0\s+(\d{2,6})/);
      if (cliRange) {
        endFrame = parseInt(cliRange[1], 10);
        break;
      }
    }
  }

  // 4. Detect duration in seconds (supports both `DUR = 45.5` and `VOEND = 43.55, DUR = VOEND + 2.0`)
  if (!endFrame) {
    for (const { name, content } of texts) {
      if (name === 'main.js' || name === 'core.js' || name === 'index.html' || name === 'mix.py') {
        // Collect simple numeric constants like VOEND = 43.55
        const vars = {};
        const varRegex = /\b([A-Z][A-Z0-9_]{1,15})\s*=\s*(\d+(?:\.\d+)?)\b/g;
        let m;
        while ((m = varRegex.exec(content)) !== null) {
          vars[m[1]] = parseFloat(m[2]);
        }
        const durMatch = content.match(/\b(?:window\.)?(?:DUR|DURATION)\s*=\s*([A-Z0-9_.\s+\-*/()]+)/);
        if (durMatch) {
          let expr = durMatch[1].trim();
          for (const [k, val] of Object.entries(vars)) {
            expr = expr.replace(new RegExp(`\\b${k}\\b`, 'g'), String(val));
          }
          if (/^[\d.\s+\-*/()]+$/.test(expr)) {
            try {
              const sec = Function(`"use strict"; return (${expr});`)();
              if (typeof sec === 'number' && isFinite(sec) && sec > 0) {
                endFrame = Math.round(sec * fps);
                break;
              }
            } catch {}
          }
        }
      }
    }
  }

  // 5. Fallback: probe detected audio duration with ffprobe
  if (!endFrame && detectedAudio && fs.existsSync(detectedAudio)) {
    try {
      const pr = spawnSync(
        'ffprobe',
        ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', detectedAudio],
        { windowsHide: true, encoding: 'utf8', timeout: 5000 }
      );
      const sec = parseFloat((pr.stdout || '').trim());
      if (!isNaN(sec) && sec > 0) {
        endFrame = Math.ceil(sec * fps);
      }
    } catch {}
  }

  // Final safe fallback if nothing was declared anywhere
  if (!endFrame || endFrame < 1) {
    endFrame = 300; // 10s @ 30fps default
  }

  return { endFrame, fps, width, height };
}

// Smart Upload Endpoint: Auto Detects Remotion vs HTML/Canvas + Audio Synthesis
app.post('/api/upload', upload.single('zipFile'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Tidak ada file diunggah' });

  const zipPath = req.file.path;
  const projectId = 'proj-' + Date.now();
  const targetDir = path.join(PROJECTS_DIR, projectId);

  try {
    let zip;
    try {
      zip = new AdmZip(zipPath);
      zip.extractAllTo(targetDir, true);
    } catch {
      try { fs.unlinkSync(zipPath); } catch {}
      return res.status(400).json({ error: 'Invalid or corrupted ZIP file.' });
    }

    // 1. Synthesize procedural SFX/BGM if mix.py exists
    const synthResult = synthesizeProceduralAudio(targetDir);
    let detectedAudio = synthResult.audioPath;
    let audioSynthesisWarning = null;
    if (synthResult.mixPyFound && !synthResult.audioPath) {
      audioSynthesisWarning = `mix.py terdeteksi namun gagal diproses. Video menggunakan fallback audio. Error: ${synthResult.error || 'unknown'}`;
      console.warn('[Audio Upload Warning]', audioSynthesisWarning);
    }

    // 2. Scan for audio files in the ZIP if no procedural audio synthesized
    if (!detectedAudio) {
      const candidates = [];
      function findAudio(dir) {
        const files = fs.readdirSync(dir);
        for (const file of files) {
          const full = path.join(dir, file);
          if (fs.statSync(full).isDirectory() && file !== 'node_modules') {
            findAudio(full);
          } else if (/\.(mp3|wav|m4a|aac|ogg)$/i.test(file)) {
            candidates.push(full);
          }
        }
      }
      findAudio(targetDir);

      if (candidates.length > 0) {
        // Prioritize full mix / master audio over raw voiceover
        candidates.sort((a, b) => {
          const nameA = path.basename(a).toLowerCase();
          const nameB = path.basename(b).toLowerCase();
          const score = (name) => {
            if (name.includes('mix') || name.includes('master') || name.includes('full')) return 3;
            if (name.includes('bgm') || name.includes('music')) return 2;
            if (name.includes('voice') || name.includes('vo')) return 1;
            return 0;
          };
          return score(nameB) - score(nameA);
        });
        detectedAudio = candidates[0];
      }
    }

    // 3. Detect HTML / Canvas
    let foundHtml = null;
    let foundRenderScript = null;

    function scanFiles(dir) {
      const files = fs.readdirSync(dir);
      for (const file of files) {
        const full = path.join(dir, file);
        if (fs.statSync(full).isDirectory() && file !== 'node_modules') {
          scanFiles(full);
        } else {
          if (file.toLowerCase() === 'index.html') foundHtml = full;
          if (file === 'render.mjs' || file === 'render.js' || file === 'video.mjs') foundRenderScript = full;
        }
      }
    }
    scanFiles(targetDir);

    // 4. Detect Remotion
    let entryPoint = null;
    function findRemotionEntry(dir) {
      const files = fs.readdirSync(dir);
      for (const file of files) {
        const full = path.join(dir, file);
        if (fs.statSync(full).isDirectory() && file !== 'node_modules') {
          findRemotionEntry(full);
        } else if (file === 'Root.tsx' || file === 'Root.jsx' || file === 'Root.ts' || file === 'Root.js') {
          entryPoint = full;
          return;
        }
      }
    }
    findRemotionEntry(targetDir);

    // --- CASE A: HTML / Canvas Engine ---
    if (foundHtml && !entryPoint) {
      const htmlDir = path.dirname(foundHtml);
      const {
        endFrame: detectedEndFrame,
        fps: detectedFps,
        width: detectedWidth,
        height: detectedHeight,
      } = detectHtmlProjectMeta(htmlDir, foundHtml, foundRenderScript, detectedAudio);

      const relativeHtmlPath = path.relative(PROJECTS_DIR, foundHtml).replace(/\\/g, '/');
      const httpUrl = `http://localhost:${PORT}/projects/${relativeHtmlPath}`;

      return res.json({
        success: true,
        projectId,
        engine: 'html_canvas',
        projectDir: htmlDir,
        indexHtml: foundHtml,
        httpUrl,
        endFrame: detectedEndFrame,
        fps: detectedFps,
        width: detectedWidth,
        height: detectedHeight,
        durationInSec: (detectedEndFrame / detectedFps).toFixed(1),
        detectedAudio: detectedAudio ? path.basename(detectedAudio) : null,
        detectedAudioPath: detectedAudio,
        audioWarning: audioSynthesisWarning,
      });
    }

    // --- CASE B: Remotion Engine ---
    if (!entryPoint) {
      if (fs.existsSync(path.join(targetDir, 'src', 'Root.tsx'))) {
        entryPoint = path.join(targetDir, 'src', 'Root.tsx');
      } else {
        return res.status(400).json({ error: 'Format proyek tidak dikenali: tidak ada Root.tsx atau index.html' });
      }
    }

    const localModules = path.join(targetDir, 'node_modules');
    const baseModules = path.join(BASE_DIR, 'node_modules');
    if (!fs.existsSync(localModules)) {
      try {
        fs.symlinkSync(baseModules, localModules, process.platform === 'win32' ? 'junction' : 'dir');
      } catch (e) {}
    }

    const serveUrl = await bundle({
      entryPoint,
      webpackOverride: (config) => ({
        ...config,
        resolve: {
          ...config.resolve,
          modules: [path.join(BASE_DIR, 'node_modules'), 'node_modules'],
        },
      }),
    });

    const comps = await getCompositions(serveUrl);

    res.json({
      success: true,
      projectId,
      engine: 'remotion',
      serveUrl,
      entryPoint,
      detectedAudio: detectedAudio ? path.basename(detectedAudio) : null,
      detectedAudioPath: detectedAudio,
      audioWarning: audioSynthesisWarning,
      compositions: comps.map(c => ({
        id: c.id,
        durationInFrames: c.durationInFrames,
        fps: c.fps,
        width: c.width,
        height: c.height,
        durationInSec: (c.durationInFrames / c.fps).toFixed(1),
      })),
    });
  } catch (err) {
    console.error('Upload Error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Prevent filename collision when multiple users render at the same time
function getUniqueMp4Name(targetDir, rawName, ws) {
  const cleanBase = (rawName || 'video_final').replace(/\.mp4$/i, '').replace(/[^\w-]/g, '_');
  let candidate = `${cleanBase}.mp4`;
  let counter = 2;
  const queuedNames = new Set([
    ...renderQueue.filter(j => j.workspace === ws).map(j => j.outputName),
    ...(activeJob && activeJob.workspace === ws ? [activeJob.outputName] : []),
  ]);
  while (fs.existsSync(path.join(targetDir, candidate)) || queuedNames.has(candidate)) {
    candidate = `${cleanBase}_${counter}.mp4`;
    counter++;
  }
  return candidate;
}

// Add to Render Queue
app.post('/api/render', (req, res) => {
  const {
    engine = 'remotion',
    workspace = 'umum',
    serveUrl,
    compositionId,
    projectDir,
    httpUrl,
    outputName,
    startFrame,
    endFrame,
    fps,
    width,
    height,
    crf = 18,
    audioPath = null,
  } = req.body;

  const ws = sanitizeWorkspace(workspace);
  const jobOutputDir = ws === 'umum' ? OUTPUT_DIR : path.join(OUTPUT_DIR, ws);
  if (!fs.existsSync(jobOutputDir)) fs.mkdirSync(jobOutputDir, { recursive: true });

  const job = {
    id: 'job-' + Date.now(),
    engine,
    workspace: ws,
    outputDir: jobOutputDir,
    serveUrl,
    compositionId: compositionId || 'HTML_Scene',
    projectDir,
    httpUrl,
    startFrame: Number(startFrame) || 0,
    endFrame: Number(endFrame) || 1784,
    fps: Number(fps) || 30,
    width: Number(width) || 1080,
    height: Number(height) || 1920,
    outputName: getUniqueMp4Name(jobOutputDir, outputName, ws),
    crf: Number(crf) || 18,
    audioPath,
    status: 'queued',
    progress: 0,
    created: new Date(),
  };

  renderQueue.push(job);
  broadcast('queue', { queue: renderQueue, activeJob });
  processQueue();

  res.json({ success: true, job });
});

// Cancel a queued or active render job
app.post('/api/render/cancel', (req, res) => {
  const { jobId } = req.body;
  if (!jobId) return res.status(400).json({ error: 'jobId diperlukan' });

  // 1. Check if in waiting queue
  const idx = renderQueue.findIndex(j => j.id === jobId);
  if (idx !== -1) {
    const [removed] = renderQueue.splice(idx, 1);
    broadcast('queue', { queue: renderQueue, activeJob });
    broadcast('job_cancelled', removed);
    return res.json({ success: true, message: `Removed ${removed.outputName} from queue.` });
  }

  // 2. Check if currently active
  if (activeJob && activeJob.id === jobId) {
    if (typeof activeCancelFn === 'function') {
      activeCancelFn();
      return res.json({ success: true, message: `Cancelling ${activeJob.outputName}...` });
    }
  }

  res.status(404).json({ error: 'Job not found.' });
});

// Process Queue
async function processQueue() {
  if (isRendering || renderQueue.length === 0) return;

  isRendering = true;
  activeJob = renderQueue.shift();
  activeJob.status = 'rendering';
  activeJob.startedAt = Date.now();
  activeJob.etaSeconds = null;
  activeCancelFn = null;
  broadcast('job_started', activeJob);

  const computeEta = (rendered, total) => {
    if (!rendered || rendered < 2 || !total || rendered >= total) return null;
    const elapsedSec = (Date.now() - activeJob.startedAt) / 1000;
    const rate = elapsedSec / rendered;
    return Math.max(1, Math.round(rate * (total - rendered)));
  };

  try {
    const jobOutDir = activeJob.outputDir || OUTPUT_DIR;
    if (!fs.existsSync(jobOutDir)) fs.mkdirSync(jobOutDir, { recursive: true });
    const outPath = path.join(jobOutDir, activeJob.outputName);

    if (activeJob.engine === 'html_canvas') {
      const abortCtrl = new AbortController();
      activeCancelFn = () => abortCtrl.abort();

      await renderHtmlCanvasProject({
        projectDir: activeJob.projectDir,
        outputDir: jobOutDir,
        outputName: activeJob.outputName,
        startFrame: activeJob.startFrame,
        endFrame: activeJob.endFrame,
        fps: activeJob.fps,
        width: activeJob.width,
        height: activeJob.height,
        crf: activeJob.crf,
        audioPath: activeJob.audioPath,
        httpUrl: activeJob.httpUrl,
        abortSignal: abortCtrl.signal,
        onProgress: (p) => {
          activeJob.progress = p.progress || 0;
          activeJob.renderedFrames = p.renderedFrames || 0;
          activeJob.totalFrames = p.totalFrames || (activeJob.endFrame - activeJob.startFrame + 1);
          activeJob.etaSeconds = computeEta(activeJob.renderedFrames, activeJob.totalFrames);
          broadcast('job_progress', activeJob);
        },
      });
    } else {
      const { cancelSignal, cancel } = makeCancelSignal();
      activeCancelFn = () => cancel();

      const composition = await selectComposition({
        serveUrl: activeJob.serveUrl,
        id: activeJob.compositionId,
      });

      await renderMedia({
        composition,
        serveUrl: activeJob.serveUrl,
        codec: 'h264',
        outputLocation: outPath,
        crf: activeJob.crf,
        scale: 1,
        cancelSignal,
        hardwareAcceleration: 'if-possible',
        chromiumOptions: {
          gl: process.platform === 'win32' ? 'angle' : 'swangle',
        },
        onProgress: ({ renderedFrames }) => {
          const pct = Math.round((renderedFrames / composition.durationInFrames) * 100);
          activeJob.progress = pct;
          activeJob.renderedFrames = renderedFrames;
          activeJob.totalFrames = composition.durationInFrames;
          activeJob.etaSeconds = computeEta(renderedFrames, composition.durationInFrames);
          broadcast('job_progress', activeJob);
        },
      });
    }

    activeJob.status = 'done';
    activeJob.outputPath = outPath;
    broadcast('job_completed', activeJob);
  } catch (err) {
    const isCancel = err && (err.isCancelled || /cancel/i.test(String(err.message || '')));
    if (isCancel) {
      activeJob.status = 'cancelled';
      broadcast('job_cancelled', activeJob);
    } else {
      console.error('Render failed:', err);
      activeJob.status = 'failed';
      activeJob.error = err.message;
      broadcast('job_failed', activeJob);
    }
  } finally {
    isRendering = false;
    activeJob = null;
    activeCancelFn = null;
    broadcast('queue', { queue: renderQueue, activeJob });
    processQueue();
  }
}

// Built-in Demo Endpoint
app.post('/api/render-sample', async (req, res) => {
  const { sampleId = 'Sample2D', workspace = 'umum' } = req.body;
  const sampleEntry = path.join(BASE_DIR, 'src', 'Root.tsx');
  const ws = sanitizeWorkspace(workspace);
  const jobOutputDir = ws === 'umum' ? OUTPUT_DIR : path.join(OUTPUT_DIR, ws);
  if (!fs.existsSync(jobOutputDir)) fs.mkdirSync(jobOutputDir, { recursive: true });

  try {
    const serveUrl = await bundle({ entryPoint: sampleEntry });
    const job = {
      id: 'job-sample-' + Date.now(),
      engine: 'remotion',
      workspace: ws,
      outputDir: jobOutputDir,
      serveUrl,
      compositionId: sampleId,
      outputName: getUniqueMp4Name(jobOutputDir, `${sampleId}_demo`, ws),
      crf: 18,
      status: 'queued',
      progress: 0,
      created: new Date(),
    };
    renderQueue.push(job);
    broadcast('queue', { queue: renderQueue, activeJob });
    processQueue();
    res.json({ success: true, message: `Sample ${sampleId} dimasukkan ke antrean (${ws})!` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`\n======================================================`);
  console.log(`🎬 Motion Render Studio (Auto Procedural SFX/BGM) aktif!`);
  console.log(`🌐 Buka di browser: http://localhost:${PORT}`);
  console.log(`📁 Output Folder: ${OUTPUT_DIR}`);
  console.log(`🎵 Audio Engine: Auto-synthesize mix.py SFX/BGM + Voiceover`);
  console.log(`======================================================\n`);
});
