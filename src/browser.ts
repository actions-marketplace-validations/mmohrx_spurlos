import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

/**
 * Downloads the browser spurlos opens pages with, by the installer of the very Playwright spurlos comes with: each
 * version of it only starts the build made for it, and npx playwright may be another version. Resolves to whether it
 * worked; the installer itself says what it does, and what went wrong.
 */
export function installBrowser(): Promise<boolean> {
  const cli = join(dirname(createRequire(import.meta.url).resolve('playwright/package.json')), 'cli.js')
  return new Promise(resolve => {
    // by -e, so that its path is not in argv: run from the cache of npx, the installer would warn to run npm install first
    const child = spawn(process.execPath, ['-e', `require(${JSON.stringify(cli)})`, 'playwright', 'install', 'chromium-headless-shell'], { stdio: 'inherit' })
    child.on('error', () => resolve(false))
    child.on('close', code => resolve(code === 0))
  })
}
