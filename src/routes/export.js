const express = require('express');
const router = express.Router();
const { scrapeResults } = require('../session');
const XLSX = require('xlsx');

/**
 * GET /api/export/:format/:sessionId
 * format: 'csv' | 'xlsx'
 */
router.get('/:format/:sessionId', async (req, res) => {
  const { format, sessionId } = req.params;

  let rows, fields;

  if (sessionId && scrapeResults.has(sessionId)) {
    const stored = scrapeResults.get(sessionId);
    rows = stored.rows;
    fields = stored.fields;
  } else {
    const entries = Array.from(scrapeResults.entries());
    if (entries.length === 0) {
      return res.status(404).json({ error: 'No scrape results found. Run a scrape first.' });
    }
    const latest = entries[entries.length - 1][1];
    rows = latest.rows;
    fields = latest.fields;
  }

  if (!rows || rows.length === 0) {
    return res.status(404).json({ error: 'No data to export.' });
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').substring(0, 19);

  if (format === 'xlsx') {
    const wsData = [
      fields.map(f => f.name),
      ...rows.map(row => fields.map(f => row[f.name] || ''))
    ];
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(wsData);
    XLSX.utils.book_append_sheet(wb, ws, 'Scraped Data');
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

    res.setHeader('Content-Disposition', `attachment; filename="scrape_${timestamp}.xlsx"`);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.send(buf);
  } else {
    // CSV (default)
    const headers = fields.map(f => f.name);
    const csvRows = [
      headers.map(h => `"${h}"`).join(','),
      ...rows.map(row =>
        headers.map(h => {
          const val = (row[h] || '').toString().replace(/"/g, '""').replace(/\n/g, ' ').trim();
          return `"${val}"`;
        }).join(',')
      )
    ];
    const csv = csvRows.join('\n');
    res.setHeader('Content-Disposition', `attachment; filename="scrape_${timestamp}.csv"`);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.send('\uFEFF' + csv);
  }
});

// Fallback: GET /api/export?format=csv&sessionId=xxx (backward compat)
router.get('/', async (req, res) => {
  const { format, sessionId } = req.query;
  req.params = { format: format || 'csv', sessionId: sessionId || '' };
  // Re-route to handler above via redirect
  res.redirect(`/api/export/${format || 'csv'}/${sessionId || ''}`);
});

module.exports = router;
