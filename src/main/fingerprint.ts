import { execFileSync } from 'node:child_process'
import os from 'node:os'
import type { Page } from 'playwright-core'

// Makes the embedded browser look like the Chrome the user actually has.
//
// Electron is not Chrome: its UA carries "Electron/x", it sends no client hint
// headers on navigations, its accept-language is a bare "en-US", and
// navigator.webdriver turns true once a debugger is attached. Every one of
// those is a cheap signal for a bot-detection system. This module rewrites
// them to the values a real Chrome on this machine sends.

/** Chrome's reduced UA keeps only the major version; the rest rides in the hints. */
export function chromeUserAgent(chromeVersion: string): string {
  const major = chromeVersion.split('.')[0]
  return `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`
}

/** macOS product version, e.g. "26.4.1" - Chrome reports it in the hints. */
function macOsVersion(): string {
  try {
    return execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim()
  } catch {
    return os.release()
  }
}

let applied = new WeakSet<Page>()

/**
 * Point the page's UA, language, client hints and automation flag at a real
 * Chrome. Applied per page; navigations keep the settings.
 */
export async function applyChromeFingerprint(page: Page): Promise<void> {
  if (applied.has(page)) return
  const client = await page.context().newCDPSession(page)
  const chromeVersion = process.versions.chrome ?? '131.0.0.0'
  const major = chromeVersion.split('.')[0]
  // The same three brands Chrome reports, in the same order. The greased one
  // is this Chromium build's own.
  const brands = [
    { brand: 'Chromium', version: major },
    { brand: 'Not:A-Brand', version: '8' },
    { brand: 'Google Chrome', version: major }
  ]
  // Chrome sends its UI language and that language's base, not the raw list
  // the OS hands to Chromium ("en-US,en" on a stock macOS install).
  const system = (await page.evaluate('navigator.languages').catch(() => ['en-US'])) as string[]
  const primary = system[0] ?? 'en-US'
  const base = primary.split('-')[0]
  const acceptLanguage = base === primary ? primary : `${primary},${base}`

  await client.send('Emulation.setUserAgentOverride', {
    userAgent: chromeUserAgent(chromeVersion),
    acceptLanguage,
    userAgentMetadata: {
      brands,
      fullVersionList: [
        { brand: 'Chromium', version: chromeVersion },
        { brand: 'Not:A-Brand', version: '8.0.0.0' },
        { brand: 'Google Chrome', version: chromeVersion }
      ],
      platform: 'macOS',
      platformVersion: macOsVersion(),
      architecture: process.arch === 'arm64' ? 'arm' : 'x86',
      bitness: '64',
      model: '',
      mobile: false
    }
  })
  // Chromium leaves the client hints out of top-level navigations, Chrome
  // sends them on every request. Adding them back keeps the request headers
  // the same shape as the ones a real browser puts on the wire. The extra
  // headers only take effect while the Network domain is enabled.
  await client.send('Network.enable')
  await client.send('Network.setExtraHTTPHeaders', {
    headers: {
      'sec-ch-ua': brands.map((b) => `"${b.brand}";v="${b.version}"`).join(', '),
      'sec-ch-ua-mobile': '?0',
      'sec-ch-ua-platform': '"macOS"'
    }
  })
  // navigator.webdriver is true while a debugger is attached; Chrome's own
  // DevTools does not set it. Redefined at document start so every later
  // navigation is covered too.
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'webdriver', {
      get: () => false,
      enumerable: true,
      configurable: true
    })
  })
  applied.add(page)
}
