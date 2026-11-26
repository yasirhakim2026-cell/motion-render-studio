const express = require('express');
const cors = require('cors');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { spawnSync } = require('child_process');
const AdmZip = require('adm-zip');
const { bundle } = require('@remotion/bundler');
const { renderMedia, selectComposition, getCompositions } = require('@remotion/renderer');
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

app.get('/api/outputs', (req, res) => {
  if (!fs.existsSync(OUTPUT_DIR)) return res.json([]);
  const files = fs.readdirSync(OUTPUT_DIR)
    .filter(f => f.endsWith('.mp4'))
    .map(f => {
      const stat = fs.statSync(path.join(OUTPUT_DIR, f));
      return {
        name: f,
        size: (stat.size / (1024 * 1024)).toFixed(2) + ' MB',
        date: stat.mtime,
        url: `/out/${encodeURIComponent(f)}`,
      };
    })
    .sort((a, b) => b.date - a.date);
  res.json(files);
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

// Helper: Run mix.py if present to synthesize full SFX + BGM + Voice
function synthesizeProceduralAudio(targetDir) {
  let mixPy = null;
  let libraryDir = null;

  function scan(dir) {
    const files = fs.readdirSync(dir);
    for (const f of files) {
      const full = path.join(dir, f);
      if (fs.statSync(full).isDirectory() && f !== 'node_modules') {
        if (f === 'library') libraryDir = full;
        scan(full);
      } else {
        if (f === 'mix.py') mixPy = full;
      }
    }
  }
  scan(targetDir);

  if (!mixPy) return null;

  const episodeDir = path.dirname(mixPy);
  const outDir = path.join(episodeDir, 'out');
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
  const mixWavOut = path.join(outDir, 'mix.wav');

  // If library.json is needed by mix.py
  if (libraryDir) {
    const libJsonPath = path.join(episodeDir, 'library.json');
    fs.writeFileSync(libJsonPath, JSON.stringify({ LIB: libraryDir.replace(/\\/g, '/') }));
  }

  console.log(`[Audio Synthesizer] Menemukan ${mixPy}. Menjalankan Python untuk membuat BGM + SFX...`);
  try {
    const pyBin = process.platform === 'win32' ? 'python' : 'python3';
    let py = spawnSync(pyBin, [mixPy, mixWavOut], {
      cwd: episodeDir,
      windowsHide: true,
      encoding: 'utf8',
    });
    if (py.error && pyBin === 'python3') {
      py = spawnSync('python', [mixPy, mixWavOut], {
        cwd: episodeDir,
        windowsHide: true,
        encoding: 'utf8',
      });
    }
    if (py.status === 0 && fs.existsSync(mixWavOut)) {
      console.log(`[Audio Synthesizer] Berhasil membuat trek audio master lengkap: ${mixWavOut}`);
      return mixWavOut;
    } else {
      console.log('[Audio Synthesizer Warning]:', py.stderr || py.stdout);
    }
  } catch (err) {
    console.error('[Audio Synthesizer Error]:', err.message);
  }
  return null;
}

// Smart Upload Endpoint: Auto Detects Remotion vs HTML/Canvas + Audio Synthesis
app.post('/api/upload', upload.single('zipFile'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Tidak ada file diunggah' });

  const zipPath = req.file.path;
  const projectId = 'proj-' + Date.now();
  const targetDir = path.join(PROJECTS_DIR, projectId);

  try {
    const zip = new AdmZip(zipPath);
    zip.extractAllTo(targetDir, true);

    // 1. Synthesize procedural SFX/BGM if mix.py exists
    let synthesizedAudio = synthesizeProceduralAudio(targetDir);

    // 2. Scan for audio files in the ZIP if no procedural audio synthesized
    let detectedAudio = synthesizedAudio;
    if (!detectedAudio) {
      function findAudio(dir) {
        const files = fs.readdirSync(dir);
        for (const file of files) {
          const full = path.join(dir, file);
          if (fs.statSync(full).isDirectory() && file !== 'node_modules') {
            findAudio(full);
          } else if (/\.(mp3|wav|m4a|aac|ogg)$/i.test(file)) {
            detectedAudio = full;
            return;
          }
        }
      }
      findAudio(targetDir);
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
      let detectedEndFrame = 1784;
      let detectedFps = 30;
      let detectedWidth = 1080;
      let detectedHeight = 1920;

      const htmlDir = path.dirname(foundHtml);
      const mainJs = path.join(htmlDir, 'main.js');
      if (fs.existsSync(mainJs)) {
        const content = fs.readFileSync(mainJs, 'utf8');
        const durMatch = content.match(/DUR\s*=\s*([^,;]+)/);
        if (durMatch) {
          const evalDur = parseFloat(durMatch[1]);
          if (!isNaN(evalDur) && evalDur > 0) {
            detectedEndFrame = Math.round(evalDur * detectedFps);
          }
        }
      }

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

// Add to Render Queue
app.post('/api/render', (req, res) => {
  const {
    engine = 'remotion',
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

  const job = {
    id: 'job-' + Date.now(),
    engine,
    serveUrl,
    compositionId: compositionId || 'HTML_Scene',
    projectDir,
    httpUrl,
    startFrame: Number(startFrame) || 0,
    endFrame: Number(endFrame) || 1784,
    fps: Number(fps) || 30,
    width: Number(width) || 1080,
    height: Number(height) || 1920,
    outputName: (outputName || 'video_final').replace(/[^\w-]/g, '_') + '.mp4',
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

// Process Queue
async function processQueue() {
  if (isRendering || renderQueue.length === 0) return;

  isRendering = true;
  activeJob = renderQueue.shift();
  activeJob.status = 'rendering';
  broadcast('job_started', activeJob);

  try {
    const outPath = path.join(OUTPUT_DIR, activeJob.outputName);

    if (activeJob.engine === 'html_canvas') {
      await renderHtmlCanvasProject({
        projectDir: activeJob.projectDir,
        outputDir: OUTPUT_DIR,
        outputName: activeJob.outputName,
        startFrame: activeJob.startFrame,
        endFrame: activeJob.endFrame,
        fps: activeJob.fps,
        width: activeJob.width,
        height: activeJob.height,
        crf: activeJob.crf,
        audioPath: activeJob.audioPath,
        httpUrl: activeJob.httpUrl,
        onProgress: (p) => {
          activeJob.progress = p.progress || 0;
          activeJob.renderedFrames = p.renderedFrames || 0;
          activeJob.totalFrames = p.totalFrames || (activeJob.endFrame - activeJob.startFrame + 1);
          broadcast('job_progress', activeJob);
        },
      });
    } else {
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
        onProgress: ({ renderedFrames }) => {
          const pct = Math.round((renderedFrames / composition.durationInFrames) * 100);
          activeJob.progress = pct;
          activeJob.renderedFrames = renderedFrames;
          activeJob.totalFrames = composition.durationInFrames;
          broadcast('job_progress', activeJob);
        },
      });
    }

    activeJob.status = 'done';
    activeJob.outputPath = outPath;
    broadcast('job_completed', activeJob);
  } catch (err) {
    console.error('Render failed:', err);
    activeJob.status = 'failed';
    activeJob.error = err.message;
    broadcast('job_failed', activeJob);
  } finally {
    isRendering = false;
    activeJob = null;
    broadcast('queue', { queue: renderQueue, activeJob });
    processQueue();
  }
}

// Built-in Demo Endpoint
app.post('/api/render-sample', async (req, res) => {
  const { sampleId = 'Sample2D' } = req.body;
  const sampleEntry = path.join(BASE_DIR, 'src', 'Root.tsx');

  try {
    const serveUrl = await bundle({ entryPoint: sampleEntry });
    const job = {
      id: 'job-sample-' + Date.now(),
      engine: 'remotion',
      serveUrl,
      compositionId: sampleId,
      outputName: `${sampleId}_demo.mp4`,
      crf: 18,
      status: 'queued',
      progress: 0,
      created: new Date(),
    };
    renderQueue.push(job);
    broadcast('queue', { queue: renderQueue, activeJob });
    processQueue();
    res.json({ success: true, message: `Sample ${sampleId} dimasukkan ke antrean render!` });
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
