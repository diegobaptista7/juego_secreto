const express = require('express');
const router = express.Router();
const { navigateTo } = require('../session');
const { smoothScroll, waitForContent } = require('../anti-block');

router.post('/', async (req, res) => {
  const { url, viewportWidth, viewportHeight } = req.body;
  if (!url) return res.status(400).json({ error: 'url is required' });

  let normalizedUrl = url.trim();
  if (!/^https?:\/\//i.test(normalizedUrl)) {
    normalizedUrl = 'https://' + normalizedUrl;
  }

  console.log(`[Navigate] Loading: ${normalizedUrl}`);
  const vw = viewportWidth || 1280;
  const vh = viewportHeight || 900;
  const page = await navigateTo(normalizedUrl, vw, vh);
  await waitForContent(page);

  // Gentle scroll to trigger lazy loading
  await smoothScroll(page, 600);
  await page.evaluate(() => window.scrollTo(0, 0));

  // Grab title
  const title = await page.title();

  // Destroy scroll limitations so fullPage snapshot renders internal scroll-blocks
  await page.evaluate(() => {
    const style = document.createElement('style');
    style.innerHTML = `
      html, body {
        height: auto !important;
        min-height: 100% !important;
        overflow: visible !important;
      }
    `;
    document.head.appendChild(style);
    window.scrollTo(0, 0);
  });

  // Take screenshot Full page so we can scroll natively on frontend
  const screenshotBuffer = await page.screenshot({ fullPage: true, type: 'png' });
  const screenshotB64 = screenshotBuffer.toString('base64');

  // Get page dimensions
  const dimensions = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    height: document.documentElement.scrollHeight,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight
  }));

  const interactiveElements = await page.evaluate(() => {
    return Array.from(document.querySelectorAll('a, button, input, h1, h2, h3, h4, h5, h6, p, span, div, li, td, th, img, article, section, header, footer'))
      .filter(el => {
        const r = el.getBoundingClientRect();
        return r.width > 5 && r.height > 5 && r.left >= 0 && r.top >= 0;
      })
      .map(el => {
        const r = el.getBoundingClientRect();
        return {
          tag: el.tagName,
          x: Math.round(r.left + window.scrollX),
          y: Math.round(r.top + window.scrollY),
          w: Math.round(r.width),
          h: Math.round(r.height)
        };
      });
  });

  const finalUrl = page.url();

  res.json({
    success: true,
    url: finalUrl,
    title,
    screenshot: `data:image/png;base64,${screenshotB64}`,
    dimensions,
    interactiveElements
  });
});

module.exports = router;
