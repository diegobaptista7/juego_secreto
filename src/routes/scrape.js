const express = require('express');
const router = express.Router();
const { navigateTo, scrapeResults } = require('../session');
const { randomDelay, smoothScroll, waitForContent, retryAction } = require('../anti-block');
const { v4: uuidv4 } = require('uuid');
const crypto = require('crypto');

// ─── In-memory scrape sessions ────────────────────────────────────────────────
// Map<scrapeId, { status, rows, fields, events, clients }>
const scrapeSessions = new Map();

function pushEvent(id, data) {
  const session = scrapeSessions.get(id);
  if (!session) return;
  const msg = `data: ${JSON.stringify(data)}\n\n`;
  session.events.push(msg);
  session.clients.forEach(res => { try { res.write(msg); } catch (_) {} });
}

// ─── Wait helper that respects pause/stop ─────────────────────────────────────
async function waitRespecting(session, ms) {
  const step = 200;
  let waited = 0;
  while (waited < ms) {
    if (session.status === 'stopped') throw new Error('STOPPED');
    if (session.status === 'paused') {
      await new Promise(r => setTimeout(r, 500));
      continue;
    }
    await new Promise(r => setTimeout(r, Math.min(step, ms - waited)));
    waited += step;
  }
}

// ─── Extract fields from all container items ──────────────────────────────────
async function extractFields(page, fields, parentSelector) {
  return await page.evaluate(({ fields, parentSelector }) => {
    const results = [];
    let items;
    try {
      items = parentSelector
        ? Array.from(document.querySelectorAll(parentSelector))
        : [document.body];
    } catch (e) { return []; }

    for (const item of items) {
      const row = {};
      for (const field of fields) {
        try {
          let el = null;
          if (field.selector === ':scope') {
              el = item;
          } else if (field.selector) {
              try { el = item.querySelector(field.selector); } catch(e) {}
              if (!el && field.fieldAbsSelector) {
                  try { el = document.querySelector(field.fieldAbsSelector); } catch(e) {}
              }
          }
          if (!el && field.tag) el = item.querySelector(field.tag);
          if (!el) el = item;

          let value = '';
          const tag = el.tagName ? el.tagName.toUpperCase() : '';
          if (tag === 'IMG') value = el.src || el.alt || '';
          else if (tag === 'A') value = el.innerText?.trim() || el.href || '';
          else if (tag === 'INPUT' || tag === 'SELECT') value = el.value || '';
          else value = el.innerText?.trim() || el.textContent?.trim() || el.src || el.href || '';
          
          row[field.name] = value.substring(0, 500);
        } catch (e) { row[field.name] = ''; }
      }
      results.push(row);
    }
    return results;
  }, { fields, parentSelector });
}

// Helper to hash an array of objects to detect duplicates
function hashRows(rows) {
    return crypto.createHash('md5').update(JSON.stringify(rows)).digest('hex');
}

// ─── Navigate to next page (next-button type) ─────────────────────────────────
async function goToNextPage(page, paginationSelector) {
  try {
    let nextEl = null;
    if (paginationSelector) {
      nextEl = await page.$(paginationSelector);
    } else {
      // Auto-detect common next button patterns
      nextEl = await page.$('a:text("Next"), a:text("›"), a:text("»"), a:text("next"), button:text("Next"), .next a, [aria-label="Next page"], [rel="next"]');
    }
    if (!nextEl) return false;
    
    // Strict disabled check
    const isDisabled = await nextEl.evaluate(el =>
      el.classList.contains('disabled') || 
      el.hasAttribute('disabled') ||
      el.getAttribute('aria-disabled') === 'true' ||
      window.getComputedStyle(el).pointerEvents === 'none'
    ).catch(() => false);
    
    if (isDisabled) return false;

    await nextEl.scrollIntoViewIfNeeded().catch(() => {});
    await randomDelay(200, 400);
    
    // Click and wait for ANY sort of navigation or DOM change
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 8000 }).catch(() => {}),
      nextEl.click()
    ]);
    
    await waitForContent(page);
    await randomDelay(1000, 2000); // Give SPA routers time
    return true;
  } catch (err) {
    console.warn('[Pagination] Next click failed:', err.message);
    return false;
  }
}

// ─── Navigate to numbered page ────────────────────────────────────────────────
async function goToNumberedPage(page, pageNum, paginationSelector) {
  // Strategy 1: click a link inside the pagination area that contains the page number strictly
  try {
    const clicked = await page.evaluate(({ sel, num }) => {
      const candidates = sel
        ? Array.from(document.querySelectorAll(sel + ' a, ' + sel))
        : Array.from(document.querySelectorAll('a[href]'));
      const target = candidates.find(a => {
        const text = (a.innerText || a.textContent || '').trim();
        return text === String(num)
          || (a.href && (a.href.includes(`page=${num}`) || a.href.includes(`page/${num}`) || a.href.includes(`p=${num}`)));
      });
      if (target) { 
          target.click(); 
          return true; 
      }
      return false;
    }, { sel: paginationSelector, num: pageNum });

    if (clicked) {
      await Promise.race([
          page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 8000 }).catch(() => {}),
          page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {})
      ]);
      await waitForContent(page);
      await randomDelay(1000, 2000);
      return true;
    }
  } catch (_) {}

  // Strategy 2: URL pattern manipulation
  try {
    const url = new URL(page.url());
    let mutated = false;
    if (url.searchParams.has('page')) {
      url.searchParams.set('page', pageNum);
      mutated = true;
    } else if (url.searchParams.has('p')) {
        url.searchParams.set('p', pageNum);
        mutated = true;
    }
    
    const pagePathMatch = url.pathname.match(/\/page\/\d+/);
    if (!mutated && pagePathMatch) {
      url.pathname = url.pathname.replace(/\/page\/\d+/, `/page/${pageNum}`);
      mutated = true;
    }
    
    if (mutated) {
      await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 20000 });
      await waitForContent(page);
      await randomDelay(1000, 2000);
      return true;
    }
  } catch (_) {}

  return false;
}

// ─── Extract detail data by clicking action element in each item ───────────────
async function extractSubData(page, containerSelector, actionSelector, detailFields, onItemProgress) {
  const itemCount = await page.evaluate(sel => {
    return document.querySelectorAll(sel).length;
  }, containerSelector);

  const detailData = [];

  for (let i = 0; i < itemCount; i++) {
    if (onItemProgress) onItemProgress(i, itemCount);
    const detail = {};
    try {
      await page.evaluate(({ containerSel, idx }) => {
        const items = document.querySelectorAll(containerSel);
        const item = items[idx];
        if (item) item.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, { containerSel: containerSelector, idx: i });

      await randomDelay(300, 600);

      const actionHandle = await page.evaluateHandle(({ containerSel, actionSel, idx }) => {
        const items = document.querySelectorAll(containerSel);
        const item = items[idx];
        if (!item) return null;
        
        let target = null;
        if (actionSel === ':scope') target = item;
        else if (actionSel.startsWith(':scope >')) {
            try { target = item.querySelector(actionSel); } catch(e){}
        } else {
            try { target = item.querySelector(actionSel); } catch(e){}
        }
        return target || item;
      }, { containerSel: containerSelector, actionSel: actionSelector, idx: i });

      if (!actionHandle || actionHandle.asElement() === null) { detailData.push(detail); continue; }

      const pagesBefore = page.context().pages().length;
      await actionHandle.click().catch(() => {});
      await randomDelay(800, 1800);

      const pages = page.context().pages();
      if (pages.length > pagesBefore) {
        // New tab opened
        const newPage = pages[pages.length - 1];
        await waitForContent(newPage);
        for (const field of detailFields) {
          const sel = field.selector || field.fieldAbsSelector || '';
          const val = await newPage.evaluate(sel => {
            const el = document.querySelector(sel);
            return el ? (el.innerText || el.textContent || el.src || el.href || '').trim().substring(0, 500) : '';
          }, sel);
          detail[field.name] = val;
        }
        await newPage.close();
      } else {
        // Modal / DOM overwrite path
        const hasModal = await page.evaluate(() => {
          return Array.from(document.querySelectorAll('[class*="modal"],[role="dialog"],[class*="popup"],[class*="overlay"]'))
            .some(m => {
              const s = window.getComputedStyle(m);
              return s.display !== 'none' && s.visibility !== 'hidden' && s.opacity !== '0';
            });
        });

        if (hasModal) {
          for (const field of detailFields) {
            const sel = field.selector || field.fieldAbsSelector || '';
            const val = await page.evaluate(sel => {
              const modals = document.querySelectorAll('[class*="modal"],[role="dialog"],[class*="popup"],[class*="overlay"]');
              for (const modal of modals) {
                const el = modal.querySelector(sel);
                if (el) return (el.innerText || el.textContent || '').trim().substring(0, 500);
              }
              const el = document.querySelector(sel);
              return el ? (el.innerText || el.textContent || '').trim().substring(0, 500) : '';
            }, sel);
            detail[field.name] = val;
          }
          await page.keyboard.press('Escape');
          await randomDelay(400, 800);
        } else {
          // Standard full-page nav backwards
          await waitForContent(page);
          for (const field of detailFields) {
            const sel = field.selector || field.fieldAbsSelector || '';
            const val = await page.evaluate(sel => {
              const el = document.querySelector(sel);
              return el ? (el.innerText || el.textContent || el.src || el.href || '').trim().substring(0, 500) : '';
            }, sel);
            detail[field.name] = val;
          }
          await page.goBack({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {});
          await waitForContent(page);
          await randomDelay(600, 1200);
        }
      }
    } catch (e) {
      console.warn(`[SubSelector] Item ${i} block trace failed: ${e.message}`);
    }
    detailData.push(detail);
  }
  return detailData;
}

// ─── Main scrape job (async, pushes SSE events) ───────────────────────────────
async function runScrapeJob(scrapeId, { url, fields, parentSelector, subSelectors, pagination, speed }) {
  const session = scrapeSessions.get(scrapeId);
  const ranges = { fast: [300, 800], normal: [800, 2000], safe: [1500, 3500] };
  const [delayMin, delayMax] = ranges[speed || 'normal'] || ranges.normal;

  const maxPages = (pagination?.max === 'all' || pagination?.max === 0) ? 999 : (parseInt(pagination?.max) || 1);
  const paginationType = pagination?.type || 'none';
  const paginationSelector = pagination?.selector || null;

  let allRows = [];
  let lastPageHash = '';

  try {
    const page = await navigateTo(url);
    await waitForContent(page);
    await smoothScroll(page, 400);
    await page.evaluate(() => window.scrollTo(0, 0));

    pushEvent(scrapeId, { type: 'started', maxPages, paginationType });

    for (let pageNum = 1; pageNum <= maxPages; pageNum++) {
      if (session.status === 'stopped') break;

      while (session.status === 'paused') {
        if (session.status === 'stopped') break;
        await new Promise(r => setTimeout(r, 500));
      }
      if (session.status === 'stopped') break;

      pushEvent(scrapeId, { type: 'page', pageNum, maxPages, rowsSoFar: allRows.length });

      await waitForContent(page);
      await waitRespecting(session, delayMin + Math.random() * (delayMax - delayMin));

      let rows = await retryAction(() => extractFields(page, fields, parentSelector));
      
      // Strict Break condition: No rows found, or rows are perfectly identical to last page (pagination failed to navigate)
      if (rows.length === 0) {
          pushEvent(scrapeId, { type: 'error', message: `Page ${pageNum} returned 0 items. Stopping pagination loop.`, rowsSoFar: allRows.length });
          break;
      }
      const currentHash = hashRows(rows);
      if (pageNum > 1 && currentHash === lastPageHash) {
          pushEvent(scrapeId, { type: 'error', message: `Pagination loop failed to alter data stream on Page ${pageNum}. Terminating to prevent duplicates.`, rowsSoFar: allRows.length });
          break;
      }
      lastPageHash = currentHash;
      
      pushEvent(scrapeId, { type: 'extracted', pageNum, count: rows.length, rowsSoFar: allRows.length + rows.length });

      if (subSelectors && subSelectors.length > 0) {
        for (const sub of subSelectors) {
          if (!sub.actionSelector) continue;
          pushEvent(scrapeId, { type: 'detail_start', pageNum, action: sub.actionSelector });

          const detailData = await extractSubData(
            page,
            parentSelector || fields[0]?.selector,
            sub.actionSelector,
            sub.detailFields || [],
            (i, total) => {
              pushEvent(scrapeId, { type: 'detail_item', item: i + 1, total, pageNum });
            }
          );

          for (let i = 0; i < rows.length; i++) {
            if (detailData[i]) Object.assign(rows[i], detailData[i]);
          }
        }
      }

      allRows = allRows.concat(rows);
      session.rows = allRows;

      // Navigate to next page sequence
      if (pageNum < maxPages) {
        let moved = false;
        if (paginationType === 'next') {
          moved = await goToNextPage(page, paginationSelector);
        } else if (paginationType === 'numbered') {
          moved = await goToNumberedPage(page, pageNum + 1, paginationSelector);
        }
        if (!moved) {
          console.log(`[Scrape:${scrapeId}] Exhausted all pagination bounds.`);
          break;
        }
      }
    }

    scrapeResults.set(scrapeId, { rows: allRows, fields });
    setTimeout(() => scrapeResults.delete(scrapeId), 30 * 60 * 1000);

    session.status = 'done';
    session.rows = allRows;
    pushEvent(scrapeId, { type: 'done', scrapeId, totalRows: allRows.length });

  } catch (err) {
    if (err.message === 'STOPPED') {
      scrapeResults.set(scrapeId, { rows: allRows, fields });
      session.status = 'stopped';
      pushEvent(scrapeId, { type: 'stopped', scrapeId, totalRows: allRows.length });
    } else {
      console.error(`[Scrape:${scrapeId}] Engine Fault:`, err.message);
      session.status = 'error';
      pushEvent(scrapeId, { type: 'error', message: err.message, rowsSoFar: allRows.length });
    }
  }

  setTimeout(() => {
    session.clients.forEach(c => { try { c.end(); } catch (_) {} });
    session.clients = [];
  }, 2000);
}

// ─── POST /api/scrape — start a new scrape job ────────────────────────────────
router.post('/', async (req, res) => {
  const { url, fields, subSelectors, pagination, speed, parentSelector } = req.body;
  if (!url || !fields || fields.length === 0) {
    return res.status(400).json({ error: 'url and fields are required' });
  }

  const scrapeId = uuidv4();
  scrapeSessions.set(scrapeId, { status: 'running', rows: [], fields, events: [], clients: [] });

  runScrapeJob(scrapeId, { url, fields, parentSelector, subSelectors, pagination, speed })
    .catch(err => console.error('[ScrapeJob] Thread Death:', err.message));

  res.json({ scrapeId });
});

router.get('/progress/:id', (req, res) => {
  const session = scrapeSessions.get(req.params.id);
  if (!session) return res.status(404).json({ error: 'Session fault' });

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  session.events.forEach(e => res.write(e));

  if (['done', 'error', 'stopped'].includes(session.status)) {
    res.end();
    return;
  }

  session.clients.push(res);
  req.on('close', () => {
    session.clients = session.clients.filter(c => c !== res);
  });
});

router.post('/control', (req, res) => {
  const { scrapeId, action } = req.body;
  const session = scrapeSessions.get(scrapeId);
  if (!session) return res.status(404).json({ error: 'Session fault' });

  if (action === 'pause' && session.status === 'running') {
    session.status = 'paused';
    pushEvent(scrapeId, { type: 'paused', rowsSoFar: session.rows.length });
  } else if (action === 'resume' && session.status === 'paused') {
    session.status = 'running';
    pushEvent(scrapeId, { type: 'resumed', rowsSoFar: session.rows.length });
  } else if (action === 'stop') {
    session.status = 'stopped';
  }

  res.json({ ok: true, status: session.status });
});

router.get('/result/:id', (req, res) => {
  const stored = scrapeResults.get(req.params.id);
  if (stored) return res.json({ rows: stored.rows, fields: stored.fields, totalRows: stored.rows.length, status: 'done' });

  const session = scrapeSessions.get(req.params.id);
  if (session) return res.json({ rows: session.rows, fields: session.fields, totalRows: session.rows.length, status: session.status });

  res.status(404).json({ error: 'Result chunk discarded' });
});

module.exports = router;
