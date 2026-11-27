const path = require('path');
const fs = require('fs');
const { spawn, spawnSync } = require('child_process');
const { chromium } = require('playwright-chromium');

// Detect once whether NVIDIA NVENC hardware encoder actually works on this machine
let nvencAvailable = null;
function hasNvenc() {
  if (nvencAvailable !== null) return nvencAvailable;
  try {
    const probe = spawnSync(
      'ffmpeg',
      ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=256x256:d=0.1', '-c:v', 'h264_nvenc', '-f', 'null', '-'],
      { windowsHide: true, timeout: 5000 }
    );
    nvencAvailable = probe.status === 0;
  } catch {
    nvencAvailable = false;
  }
  console.log(`[HTML Engine] Hardware Video Encoder: ${nvencAvailable ? 'NVIDIA NVENC (GPU)' : 'libx264 (CPU fallback)'}`);
  return nvencAvailable;
}

/**
 * Universal Renderer for Vanilla HTML/Canvas/Three.js projects (The_Bodi, eps6, etc.)
 * Optimizations:
 * - Forces High-Performance Dedicated GPU (NVIDIA RTX / AMD) in Chromium via ANGLE D3D11
 * - Pipes JPEG buffers directly to FFmpeg stdin (image2pipe — zero temp PNG/JPG disk bloat)
 * - Uses NVIDIA h264_nvenc hardware encoding when available, with clean libx264 fallback
 */
async function renderHtmlCanvasProject({
  projectDir,
  outputDir,
  outputName,
  startFrame = 0,
  endFrame = 1784,
  fps = 30,
  width = 1080,
  height = 1920,
  crf = 18,
  audioPath = null,
  httpUrl = null,
  abortSignal = null,
  onProgress,
}) {
  const finalMp4Name = outputName.endsWith('.mp4')
    ? outputName
    : (outputName || 'html_render').replace(/[^\w-]/g, '_') + '.mp4';
  const outMp4Path = path.join(outputDir, finalMp4Name);

  // Auto-detect audio if not explicitly provided
  let resolvedAudio = audioPath;
  if (!resolvedAudio || !fs.existsSync(resolvedAudio)) {
    function findAudio(dir) {
      const entries = fs.readdirSync(dir);
      for (const entry of entries) {
        const full = path.join(dir, entry);
        if (fs.statSync(full).isDirectory() && entry !== 'node_modules' && entry !== '_rendered_frames') {
          const res = findAudio(full);
          if (res) return res;
        } else if (/\.(mp3|wav|m4a|aac|ogg)$/i.test(entry)) {
          return full;
        }
      }
      return null;
    }
    resolvedAudio = findAudio(projectDir);
  }

  if (onProgress) onProgress({ status: 'launching_browser', message: 'Membuka headless browser (GPU)...' });

  const launchArgs = [
    '--disable-gpu-vsync',
    '--force-device-scale-factor=1',
    '--allow-file-access-from-files',
    '--disable-web-security',
    '--ignore-gpu-blocklist',
    '--enable-webgl',
  ];
  if (process.platform === 'win32') {
    launchArgs.push(
      '--use-gl=angle',
      '--use-angle=d3d11',
      '--gpu-preference=high-performance'
    );
  }

  function findSystemBrowser() {
    const candidates = process.platform === 'darwin'
      ? [
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
          '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
          '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
          '/Applications/Chromium.app/Contents/MacOS/Chromium',
        ]
      : [
          'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        ];
    return candidates.find(p => fs.existsSync(p)) || null;
  }

  // Env hint for NVIDIA Optimus / Windows hybrid GPU laptops
  const gpuEnv = {
    ...process.env,
    SHIM_MCCOMPAT: '0x800000001',
    __NV_PRIME_RENDER_OFFLOAD: '1',
  };

  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      args: launchArgs,
      env: gpuEnv,
    });
  } catch (launchErr) {
    const sysBrowser = findSystemBrowser();
    if (!sysBrowser) throw launchErr;
    console.log(`[HTML Engine] Menggunakan browser sistem: ${sysBrowser}`);
    browser = await chromium.launch({
      headless: true,
      executablePath: sysBrowser,
      args: launchArgs,
      env: gpuEnv,
    });
  }

  const page = await browser.newPage({
    viewport: { width, height },
  });

  page.on('console', m => {
    if (m.type() === 'error') console.log('[Browser Console Error]:', m.text());
  });
  page.on('pageerror', err => console.log('[HTML Page Error]:', err.message));

  const targetUrl = httpUrl || ('file:///' + path.resolve(projectDir, 'index.html').replace(/\\/g, '/'));
  await page.goto(targetUrl, { waitUntil: 'networkidle', timeout: 30000 }).catch(async () => {
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
  });

  await page.evaluate(async () => {
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready;
    }
  });

  // Log active WebGL renderer for diagnostics
  const glInfo = await page.evaluate(() => {
    try {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2') || c.getContext('webgl');
      if (!gl) return 'none';
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    } catch {
      return 'unknown';
    }
  });

  const mode = await page.evaluate(() => {
    if (typeof window.frameJPEG === 'function') return 'frameJPEG';
    if (typeof window.render === 'function') return 'render_time';
    if (typeof window.renderFrame === 'function') return 'renderFrame';
    return 'screenshot_only';
  });

  const useNvenc = hasNvenc();
  console.log(`[HTML Engine] Mode: ${mode} | WebGL: ${glInfo} | Encoder: ${useNvenc ? 'h264_nvenc (RTX GPU)' : 'libx264 (CPU)'}`);

  // Spawn FFmpeg with image2pipe stdin (zero temporary JPEG files on disk!)
  const ffmpegArgs = [
    '-y',
    '-loglevel', 'error',
    '-f', 'image2pipe',
    '-vcodec', 'mjpeg',
    '-framerate', String(fps),
    '-i', 'pipe:0',
  ];

  const hasAudioFile = Boolean(resolvedAudio && fs.existsSync(resolvedAudio));
  if (hasAudioFile) {
    ffmpegArgs.push('-i', resolvedAudio);
  }

  if (useNvenc) {
    ffmpegArgs.push(
      '-c:v', 'h264_nvenc',
      '-preset', 'p5',
      '-rc', 'vbr',
      '-cq', String(crf),
      '-b:v', '0',
      '-pix_fmt', 'yuv420p'
    );
  } else {
    ffmpegArgs.push(
      '-c:v', 'libx264',
      '-preset', 'medium',
      '-crf', String(crf),
      '-pix_fmt', 'yuv420p'
    );
  }

  if (hasAudioFile) {
    ffmpegArgs.push('-c:a', 'aac', '-b:a', '192k', '-shortest');
  }

  ffmpegArgs.push('-movflags', '+faststart', outMp4Path);

  const ff = spawn('ffmpeg', ffmpegArgs, {
    windowsHide: true,
    stdio: ['pipe', 'ignore', 'pipe'],
  });

  let ffErr = '';
  let cancelled = false;
  ff.stderr.on('data', d => { ffErr += d.toString(); });
  const ffDone = new Promise((resolve, reject) => {
    ff.on('close', code => {
      if (code === 0 || cancelled) resolve();
      else reject(new Error(`FFmpeg exited (${code}): ${ffErr.trim()}`));
    });
    ff.on('error', err => {
      if (cancelled) resolve();
      else reject(err);
    });
  });
  ffDone.catch(() => {}); // Prevent unhandled rejection on abrupt abort

  const totalFrames = endFrame - startFrame + 1;
  let renderedCount = 0;

  if (onProgress) {
    onProgress({
      status: 'rendering_frames',
      totalFrames,
      renderedFrames: 0,
      progress: 0,
    });
  }

  try {
    for (let f = startFrame; f <= endFrame; f++) {
      if (abortSignal && abortSignal.aborted) {
        cancelled = true;
        break;
      }
      let frameBuf;

      if (mode === 'frameJPEG') {
        const dataUrl = await page.evaluate(async ([frameNum]) => {
          return await window.frameJPEG(frameNum, 0.95);
        }, [f]);

        if (dataUrl && dataUrl.startsWith('data:')) {
          frameBuf = Buffer.from(dataUrl.split(',')[1], 'base64');
        } else {
          frameBuf = await page.screenshot({ type: 'jpeg', quality: 95 });
        }
      } else if (mode === 'render_time') {
        const sec = f / fps;
        await page.evaluate(t => { window.render(t); }, sec);
        frameBuf = await page.screenshot({ type: 'jpeg', quality: 95 });
      } else if (mode === 'renderFrame') {
        await page.evaluate(frameNum => { window.renderFrame(frameNum); }, f);
        frameBuf = await page.screenshot({ type: 'jpeg', quality: 95 });
      } else {
        frameBuf = await page.screenshot({ type: 'jpeg', quality: 95 });
      }

      if (!ff.stdin.write(frameBuf)) {
        await new Promise(resolve => ff.stdin.once('drain', resolve));
      }

      renderedCount++;

      if (renderedCount % 10 === 0 || renderedCount === totalFrames) {
        const progress = Math.round((renderedCount / totalFrames) * 100);
        if (onProgress) {
          onProgress({
            status: 'rendering_frames',
            totalFrames,
            renderedFrames: renderedCount,
            progress,
          });
        }
      }
    }
  } finally {
    if (cancelled) {
      try { ff.kill('SIGKILL'); } catch {}
    } else {
      ff.stdin.end();
    }
    await browser.close().catch(() => {});
  }

  if (cancelled) {
    try { if (fs.existsSync(outMp4Path)) fs.unlinkSync(outMp4Path); } catch {}
    const err = new Error('RENDER_CANCELLED');
    err.isCancelled = true;
    throw err;
  }

  if (onProgress) {
    onProgress({ status: 'encoding_video', message: 'Menyelesaikan file MP4...' });
  }
  await ffDone;

  return {
    outputPath: outMp4Path,
    filename: finalMp4Name,
    hasAudio: hasAudioFile,
    encoder: useNvenc ? 'h264_nvenc' : 'libx264',
    webglRenderer: glInfo,
  };
}

module.exports = { renderHtmlCanvasProject };
