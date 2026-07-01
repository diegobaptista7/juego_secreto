const express = require('express');
const cors = require('cors');
const path = require('path');
require('express-async-errors');

const navigateRouter = require('./src/routes/navigate');
const inspectRouter = require('./src/routes/inspect');
const scrapeRouter = require('./src/routes/scrape');
const exportRouter = require('./src/routes/export');
const clickRouter = require('./src/routes/click');
const { router: proxyRouter } = require('./src/routes/proxy');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// API Routes
app.use('/api/navigate', navigateRouter);
app.use('/api/inspect', inspectRouter);
app.use('/api/scrape', scrapeRouter);
app.use('/api/export', exportRouter);
app.use('/api/click', clickRouter);
app.use('/proxy', proxyRouter);

// Fallback: serve frontend
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Global error handler
app.use((err, req, res, next) => {
  console.error('[Error]', err.message);
  res.status(500).json({ error: err.message || 'Internal server error' });
});

app.listen(PORT, () => {
  console.log(`\n🚀 Visual Web Scraper running at: http://localhost:${PORT}\n`);
});
