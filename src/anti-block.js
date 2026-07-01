/**
 * Anti-blocking utilities for human-like browser behavior.
 */

function randomDelay(min = 800, max = 2500) {
  const ms = Math.floor(Math.random() * (max - min + 1)) + min;
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function smoothScroll(page, distance = null) {
  const totalHeight = distance || await page.evaluate(() => document.body.scrollHeight);
  const step = 120;
  let scrolled = 0;
  while (scrolled < totalHeight) {
    await page.evaluate((s) => window.scrollBy(0, s), step);
    scrolled += step;
    await new Promise(r => setTimeout(r, 60 + Math.random() * 80));
  }
}

async function waitForContent(page) {
  try {
    await page.waitForLoadState('networkidle', { timeout: 8000 });
  } catch (_) { /* ok */ }
  // Extra: wait for any visible loader/spinner to disappear
  try {
    await page.waitForFunction(() => {
      const spinners = document.querySelectorAll('[class*="load"],[class*="spin"],[class*="skeleton"]');
      return Array.from(spinners).every(el => {
        const style = window.getComputedStyle(el);
        return style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0';
      });
    }, { timeout: 5000 });
  } catch (_) { /* ok */ }
}

async function retryAction(fn, retries = 3, delayMs = 1500) {
  let lastErr;
  for (let i = 0; i < retries; i++) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      console.warn(`[Retry] Attempt ${i + 1} failed: ${e.message}`);
      await new Promise(r => setTimeout(r, delayMs));
    }
  }
  throw lastErr;
}

async function scrollToElement(page, selector) {
  try {
    await page.evaluate((sel) => {
      const el = document.querySelector(sel);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, selector);
    await new Promise(r => setTimeout(r, 400));
  } catch (_) { /* ok */ }
}

module.exports = { randomDelay, smoothScroll, waitForContent, retryAction, scrollToElement };
