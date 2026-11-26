const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const STUDIO_DIR = __dirname;
const URL = 'http://localhost:3000';
const PROFILE_DIR = path.join(STUDIO_DIR, '.app-profile');

function isServerUp() {
  return new Promise((resolve) => {
    const req = http.get(`${URL}/api/settings`, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.setTimeout(800, () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function waitForServer(maxMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    if (await isServerUp()) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

function findBrowser() {
  const candidates = process.platform === 'darwin'
    ? [
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
        '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
      ]
    : [
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

(async () => {
  let spawnedServer = null;

  if (!(await isServerUp())) {
    spawnedServer = spawn(process.execPath, [path.join(STUDIO_DIR, 'server.js')], {
      cwd: STUDIO_DIR,
      windowsHide: true,
      stdio: 'ignore',
    });
    const ready = await waitForServer(15000);
    if (!ready) {
      if (spawnedServer) spawnedServer.kill();
      process.exit(1);
    }
  }

  const browser = findBrowser();
  if (!browser) {
    if (process.platform === 'darwin') {
      spawn('open', [URL], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('cmd.exe', ['/c', 'start', '', URL], { windowsHide: true, detached: true }).unref();
    }
    return;
  }

  if (!fs.existsSync(PROFILE_DIR)) {
    fs.mkdirSync(PROFILE_DIR, { recursive: true });
  }

  const appProc = spawn(
    browser,
    [
      `--app=${URL}`,
      `--user-data-dir=${PROFILE_DIR}`,
      '--window-size=1120,820',
      '--no-first-run',
      '--no-default-browser-check',
    ],
    {
      windowsHide: false,
      stdio: 'ignore',
    }
  );

  // When the user closes the Motion Studio app window, cleanly stop the server we started
  appProc.on('exit', () => {
    if (spawnedServer && !spawnedServer.killed) {
      spawnedServer.kill();
    }
    process.exit(0);
  });
})();
