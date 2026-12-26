const { spawn } = require('node:child_process');
const { existsSync } = require('node:fs');
const path = require('node:path');
const dotenv = require('dotenv');

const root = path.resolve(__dirname, '..');
dotenv.config({ path: path.join(root, '.env') });

const serviceUrl = new URL(
  (process.env.NTES_SERVICE_URL || 'http://127.0.0.1:5001').replace(/\/$/, ''),
);
const localHosts = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const startsLocalAdapter = localHosts.has(serviceUrl.hostname);
const children = [];
let shuttingDown = false;

function stop(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  process.exitCode = code;

  children.forEach(child => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
  });
}

function startChild(name, command, args, env = process.env) {
  const child = spawn(command, args, {
    cwd: root,
    env,
    stdio: 'inherit',
    windowsHide: true,
  });
  children.push(child);

  child.on('error', error => {
    console.error(`${name} failed to start: ${error.message}`);
    stop(1);
  });
  child.on('exit', (code, signal) => {
    if (shuttingDown) return;
    console.error(`${name} exited unexpectedly (${signal || `code ${code}`}).`);
    stop(code || 1);
  });

  return child;
}

function pythonExecutable() {
  if (process.env.PYTHON) return process.env.PYTHON;

  const venvPython = process.platform === 'win32'
    ? path.join(root, 'ntes_service', 'venv', 'Scripts', 'python.exe')
    : path.join(root, 'ntes_service', 'venv', 'bin', 'python');
  if (existsSync(venvPython)) return venvPython;

  return process.platform === 'win32' ? 'python' : 'python3';
}

// The adapter needs Flask and ntes-client in the Python it runs under. Check
// before spawning so a missing dependency fails fast with clear guidance.
async function pythonHasDeps(python) {
  return new Promise(resolve => {
    const child = spawn(python, ['-c', 'import flask, ntes'], { cwd: root, stdio: 'ignore', windowsHide: true });
    child.on('error', () => resolve(false));
    child.on('exit', code => resolve(code === 0));
  });
}

async function isHealthy(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1000);
  try {
    const response = await fetch(url, { signal: controller.signal });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function waitForAdapter(url) {
  const deadline = Date.now() + 20000;
  while (!shuttingDown && Date.now() < deadline) {
    if (await isHealthy(url)) return true;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  return false;
}

async function main() {
  if (startsLocalAdapter) {
    const healthUrl = new URL('/health', serviceUrl);
    if (await isHealthy(healthUrl)) {
      console.log('Using the existing local NTES adapter.');
    } else {
      const python = pythonExecutable();
      if (!await pythonHasDeps(python)) {
        console.error(
          `The NTES adapter Python ("${python}") is missing Flask or ntes-client.\n` +
          `Create a virtual environment and install the adapter dependencies:\n` +
          `  python3 -m venv ntes_service/venv\n` +
          `  ntes_service/venv/bin/pip install -r ntes_service/requirements.txt\n` +
          `Or set PYTHON to a Python with the dependencies installed.`
        );
        stop(1);
        return;
      }
      const adapterEnv = {
        ...process.env,
        NTES_PORT: serviceUrl.port || (serviceUrl.protocol === 'https:' ? '443' : '80'),
        PYTHONUNBUFFERED: '1',
      };
      startChild('NTES adapter', pythonExecutable(), ['ntes_service/app.py'], adapterEnv);
      if (!await waitForAdapter(healthUrl) && !shuttingDown) {
        console.error('The local NTES adapter did not become healthy within 20 seconds.');
        stop(1);
        return;
      }
    }
  } else {
    console.log('Using the configured external NTES adapter.');
  }

  if (!shuttingDown) startChild('PNR website', process.execPath, ['--watch', 'server.js']);
}

process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

main().catch(error => {
  console.error(`Development startup failed: ${error.message}`);
  stop(1);
});
