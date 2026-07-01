const express = require('express');
const router = express.Router();
const { getCurrentPage } = require('../session');

router.post('/', async (req, res) => {
  const { x, y, viewportWidth, viewportHeight } = req.body;
  if (x === undefined || y === undefined) {
    return res.status(400).json({ error: 'x and y coordinates are required' });
  }

  const page = await getCurrentPage();
  if (!page || page.isClosed()) {
    return res.status(400).json({ error: 'No page loaded. Please navigate to a URL first.' });
  }

  const px = Number(x);
  const py = Number(y);

  console.log(`[Click] Executing remote click at x:${px}, y:${py}`);
  
  const vw = viewportWidth || 1280;
  const vh = viewportHeight || 900;
  await page.setViewportSize({ width: vw, height: vh });

  // We scroll into view, and dispatch a native click
  // The y coordinate passed is the absolute page coordinate, because the frontend image is fullPage.
  await page.evaluate(async ({ px, py }) => {
    // Scroll the intended pixel to the center of the viewport
    window.scrollTo(0, Math.max(0, py - window.innerHeight / 2));
    
    // Give a brief moment for the scroll/paint to finish
    await new Promise(resolve => setTimeout(resolve, 150));
    
    // Calculate the coordinate relative to the current viewport
    const viewportX = px - window.scrollX;
    const viewportY = py - window.scrollY;
    
    const el = document.elementFromPoint(viewportX, viewportY);
    if (el) {
      // Simulate mousedown, mouseup, and click
      const eventConf = { bubbles: true, cancelable: true, view: window };
      el.dispatchEvent(new MouseEvent('mousedown', eventConf));
      el.dispatchEvent(new MouseEvent('mouseup', eventConf));
      el.click();
    }
  }, { px, py });

  // Wait to see if a navigation or network request occurs as a result of the click
  try {
    await page.waitForLoadState('networkidle', { timeout: 3000 });
  } catch (err) {
    // Timeout is perfectly okay, it means the page didn't navigate or have heavy network activity
  }

  // Get updated page information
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
  
  // Take a full page screenshot
  const screenshotBuffer = await page.screenshot({ fullPage: true, type: 'png' });
  const screenshotB64 = screenshotBuffer.toString('base64');
  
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
