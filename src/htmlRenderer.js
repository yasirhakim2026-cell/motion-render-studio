const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { chromium } = require('playwright-chromium');

/**
 * Universal Renderer for Vanilla HTML/Canvas/Three.js projects (The_Bodi, eps6, etc.)
 * Serves via local HTTP server to bypass CORS and load node_modules/Three.js properly.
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
  onProgress,
}) {
  const finalMp4Name = (outputName || 'html_render').replace(/[^\w-]/g, '_') + '.mp4';
  const outMp4Path = path.join(outputDir, finalMp4Name);
  const framesDir = path.join(projectDir, '_rendered_frames');
  if (!fs.existsSync(framesDir)) fs.mkdirSync(framesDir, { recursive: true });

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

  if (onProgress) onProgress({ status: 'launching_browser', message: 'Membuka headless browser...' });

  const launchArgs = [
    '--disable-gpu-vsync',
    '--force-device-scale-factor=1',
    '--allow-file-access-from-files',
    '--disable-web-security',
  ];
  if (process.platform === 'win32') {
    launchArgs.push('--use-gl=angle', '--use-angle=d3d11');
  }

  // Fallback to system-installed Chrome/Edge/Brave (essential for older macOS 10.15 Catalina)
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

  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      args: launchArgs,
    });
  } catch (launchErr) {
    const sysBrowser = findSystemBrowser();
    if (!sysBrowser) throw launchErr;
    console.log(`[HTML Engine] Menggunakan browser sistem: ${sysBrowser}`);
    browser = await chromium.launch({
      headless: true,
      executablePath: sysBrowser,
      args: launchArgs,
    });
  }

  const page = await browser.newPage({
    viewport: { width, height },
  });

  page.on('console', m => {
    if (m.type() === 'error') console.log('[Browser Console Error]:', m.text());
  });
  page.on('pageerror', err => console.log('[HTML Page Error]:', err.message));

  // Use HTTP URL if provided, otherwise file:// fallback
  const targetUrl = httpUrl || ('file:///' + path.resolve(projectDir, 'index.html').replace(/\\/g, '/'));
  await page.goto(targetUrl, { waitUntil: 'networkidle', timeout: 30000 }).catch(async () => {
    // Fallback to domcontentloaded if networkidle times out (e.g. streaming font/audio)
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });
  });

  // Wait for fonts or READY flag if available
  await page.evaluate(async () => {
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready;
    }
  });

  // Detect which frame stepping function the page exposes
  const mode = await page.evaluate(() => {
    if (typeof window.frameJPEG === 'function') return 'frameJPEG';
    if (typeof window.render === 'function') return 'render_time';
    if (typeof window.renderFrame === 'function') return 'renderFrame';
    return 'screenshot_only';
  });

  console.log(`[HTML Engine] Detected rendering mode: ${mode}`);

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

  // Render Frame by Frame
  for (let f = startFrame; f <= endFrame; f++) {
    const framePath = path.join(framesDir, `f_${String(f).padStart(6, '0')}.jpg`);

    if (mode === 'frameJPEG') {
      const dataUrl = await page.evaluate(async ([frameNum]) => {
        return await window.frameJPEG(frameNum, 0.95);
      }, [f]);

      if (dataUrl && dataUrl.startsWith('data:')) {
        const base64Data = dataUrl.split(',')[1];
        fs.writeFileSync(framePath, Buffer.from(base64Data, 'base64'));
      } else {
        await page.screenshot({ path: framePath, type: 'jpeg', quality: 95 });
      }
    } else if (mode === 'render_time') {
      // Calls window.render(seconds)
      const sec = f / fps;
      await page.evaluate(t => {
        window.render(t);
      }, sec);
      await page.screenshot({ path: framePath, type: 'jpeg', quality: 95 });
    } else if (mode === 'renderFrame') {
      await page.evaluate(frameNum => {
        window.renderFrame(frameNum);
      }, f);
      await page.screenshot({ path: framePath, type: 'jpeg', quality: 95 });
    } else {
      // Fallback
      await page.screenshot({ path: framePath, type: 'jpeg', quality: 95 });
    }

    renderedCount++;

    if (renderedCount % 15 === 0 || renderedCount === totalFrames) {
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

  await browser.close();

  // Mux frames + audio with FFmpeg
  if (onProgress) {
    const msg = resolvedAudio
      ? `Menggabungkan frame + audio (${path.basename(resolvedAudio)}) ke MP4...`
      : 'Meng-encode ke MP4 (tanpa audio)...';
    onProgress({ status: 'encoding_video', message: msg });
  }

  await new Promise((resolve, reject) => {
    const ffmpegArgs = [
      '-y',
      '-framerate', String(fps),
      '-i', path.join(framesDir, 'f_%06d.jpg'),
    ];

    if (resolvedAudio && fs.existsSync(resolvedAudio)) {
      ffmpegArgs.push('-i', resolvedAudio);
      ffmpegArgs.push('-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', String(crf));
      ffmpegArgs.push('-c:a', 'aac', '-b:a', '192k', '-shortest');
    } else {
      ffmpegArgs.push('-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', String(crf));
    }

    ffmpegArgs.push(outMp4Path);

    const proc = spawn('ffmpeg', ffmpegArgs, { windowsHide: true });
    proc.on('close', code => {
      if (code === 0) resolve();
      else reject(new Error(`FFmpeg muxing exited with code ${code}`));
    });
    proc.on('error', reject);
  });

  return {
    outputPath: outMp4Path,
    filename: finalMp4Name,
    hasAudio: Boolean(resolvedAudio && fs.existsSync(resolvedAudio)),
  };
}

module.exports = { renderHtmlCanvasProject };
