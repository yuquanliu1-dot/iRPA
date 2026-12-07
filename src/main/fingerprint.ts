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

/**
 * Runs in the page before any script of its own, on every navigation.
 *
 * The shapes below are the ones a real Chrome on this machine reports - the
 * `chrome` object is the one a fresh Chrome has (app, csi and loadTimes, and
 * no runtime: that only exists on extension pages), and the permission
 * states are the ones a profile that was just opened has.
 */
const PAGE_SCRIPT = `(() => {
  Object.defineProperty(Navigator.prototype, 'webdriver', {
    get: () => false,
    enumerable: true,
    configurable: true
  })

  Object.defineProperty(window, 'chrome', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: {
      app: {
        isInstalled: false,
        installState: 'not_installed',
        runningState: 'cannot_run',
        InstallState: {
          DISABLED: 'disabled',
          INSTALLED: 'installed',
          NOT_INSTALLED: 'not_installed'
        },
        RunningState: {
          CANNOT_RUN: 'cannot_run',
          READY_TO_RUN: 'ready_to_run',
          RUNNING: 'running'
        },
        getDetails: function () { return null },
        getIsInstalled: function () { return false }
      },
      csi: function () {
        return { startE: Date.now(), onloadT: Date.now(), pageT: 0, tran: 15 }
      },
      loadTimes: function () {
        const now = Date.now() / 1000
        return {
          requestTime: now,
          startLoadTime: now,
          commitLoadTime: now,
          finishDocumentLoadTime: now,
          finishLoadTime: now,
          firstPaintTime: 0,
          firstPaintAfterLoadTime: 0,
          navigationType: 'Other',
          wasFetchedViaSpdy: false,
          wasNpnNegotiated: false,
          npnNegotiatedProtocol: '',
          wasAlternateProtocolAvailable: false,
          connectionInfo: 'h2'
        }
      }
    }
  })

  // Electron grants every permission by default, a fresh Chrome asks for
  // them first. A site that sees "geolocation: granted" on a profile that
  // was just opened knows it is not a real browser.
  const asks = new Set([
    'camera',
    'clipboard-read',
    'geolocation',
    'microphone',
    'midi',
    'persistent-storage',
    'window-management'
  ])
  const allows = new Set(['background-sync', 'payment-handler'])
  const status = (name, state) => {
    const value = new EventTarget()
    Object.defineProperties(value, {
      name: { value: name, enumerable: true },
      state: { value: state, enumerable: true }
    })
    return value
  }
  const query = navigator.permissions.query.bind(navigator.permissions)
  navigator.permissions.query = (descriptor) => {
    const name = descriptor && descriptor.name
    if (name === 'notifications' || asks.has(name)) {
      return Promise.resolve(status(name, 'prompt'))
    }
    if (allows.has(name)) {
      return Promise.resolve(status(name, 'granted'))
    }
    return query(descriptor)
  }
  if (typeof Notification !== 'undefined') {
    Object.defineProperty(Notification, 'permission', {
      get: () => 'default',
      configurable: true
    })
    Notification.requestPermission = () => Promise.resolve('prompt')
  }
})()`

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
  // The page-level part runs before the page's own scripts, on every
  // navigation. It is a plain string: the main process has no DOM types.
  await page.addInitScript(PAGE_SCRIPT)
  applied.add(page)
}
