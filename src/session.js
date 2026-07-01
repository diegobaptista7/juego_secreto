const { chromium } = require('playwright');

let browser = null;
let page = null;
let currentUrl = null;

async function getBrowser() {
  if (!browser || !browser.isConnected()) {
    browser = await chromium.launch({
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-blink-features=AutomationControlled',
        '--disable-web-security',
        '--disable-features=IsolateOrigins,site-per-process',
        '--user-agent=Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
      ]
    });
    console.log('[Session] Browser launched');
  }
  return browser;
}

async function getPage() {
  const br = await getBrowser();
  if (!page || page.isClosed()) {
    const context = await br.newContext({
      viewport: { width: 1280, height: 900 },
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
      locale: 'en-US',
      timezoneId: 'America/New_York',
      extraHTTPHeaders: {
        'Accept-Language': 'en-US,en;q=0.9'
      }
    });
    // Hide webdriver fingerprint
    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
    });
    page = await context.newPage();
    console.log('[Session] New page created');
  }
  return page;
}

async function navigateTo(url, width = 1280, height = 900) {
  const pg = await getPage();
  console.log(`[Session] Navigating to: ${url}`);
  await pg.setViewportSize({ width, height });
  await pg.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
  try {
    await pg.waitForLoadState('networkidle', { timeout: 8000 });
  } catch (_) { /* timeout ok */ }
  currentUrl = pg.url();
  return pg;
}

async function getCurrentPage() {
  return page;
}

async function closeBrowser() {
  if (browser) {
    await browser.close();
    browser = null;
    page = null;
  }
}

// Store scraped results in memory (keyed by session)
const scrapeResults = new Map();

module.exports = {
  getPage,
  getBrowser,
  navigateTo,
  getCurrentPage,
  closeBrowser,
  scrapeResults
};
