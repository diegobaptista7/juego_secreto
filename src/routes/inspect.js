const express = require('express');
const router = express.Router();
const { getCurrentPage } = require('../session');
const { INSPECTOR_SCRIPT } = require('../selector-engine');

router.post('/', async (req, res) => {
  const { x, y, type, parentSelector } = req.body;
  if (x === undefined || y === undefined) {
    return res.status(400).json({ error: 'x and y coordinates are required' });
  }

  const page = await getCurrentPage();
  if (!page || page.isClosed()) {
    return res.status(400).json({ error: 'No page loaded. Please navigate to a URL first.' });
  }

  const px = Number(x);
  const py = Number(y);

  // Playwright page.evaluate only accepts ONE serializable argument.
  // We use evaluateHandle with a string expression to bypass this.
  const evalString = `(${INSPECTOR_SCRIPT})(${px}, ${py}, ${parentSelector ? `'${parentSelector}'` : 'null'}, '${type || ''}')`;
  const result = await page.evaluate(evalString);

  if (!result) {
    return res.status(200).json({ error: 'No element found at coordinates' });
  }

  console.log(`[Inspect] Mode: ${type} | Found: ${result.clickedTag} | highlight: ${result.highlightSelector}`);

  // Highlight matching elements
  await page.evaluate(({ selector }) => {
    document.querySelectorAll('.__scraper_highlight__').forEach(el => {
      el.classList.remove('__scraper_highlight__');
      el.style.outline = '';
      el.style.outlineOffset = '';
    });
    try {
      if (selector) {
        document.querySelectorAll(selector).forEach(el => {
          el.classList.add('__scraper_highlight__');
          el.style.outline = '3px solid #00d4ff';
          el.style.outlineOffset = '2px';
        });
      }
    } catch (e) {}
  }, { selector: result.highlightSelector });

  const screenshotBuffer = await page.screenshot({ fullPage: true, type: 'png' });
  const screenshotB64 = screenshotBuffer.toString('base64');

  // Remove highlights
  await page.evaluate(() => {
    document.querySelectorAll('.__scraper_highlight__').forEach(el => {
      el.classList.remove('__scraper_highlight__');
      el.style.outline = '';
      el.style.outlineOffset = '';
    });
  });

  res.json({
    success: true,
    ...result,
    screenshot: `data:image/png;base64,${screenshotB64}`
  });
});

module.exports = router;
