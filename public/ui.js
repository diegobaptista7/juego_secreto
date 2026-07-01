/**
 * ui.js — Visual components, toasts, datatables, progress controls, accordion logic
 */

const UI = (() => {

  function initTabs() {
    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
        btn.classList.add('active');
        document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
      });
    });

    // Init Accordions
    document.querySelectorAll('.accordion-header').forEach(header => {
        header.addEventListener('click', e => {
            const item = e.currentTarget.parentElement;
            if (item.classList.contains('disabled')) return;
            
            // Toggle active state manually if we're not selecting elements
            if (!document.getElementById('modeSelectBtn').classList.contains('active')) {
                document.querySelectorAll('.accordion-item').forEach(acc => acc.classList.remove('active-acc'));
                item.classList.add('active-acc');
            }
        });
    });
  }

  function toast(message, type = 'info', duration = 3000) {
    const container = document.getElementById('toastContainer');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.innerHTML = `<span>${message}</span>`;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(10px)';
      setTimeout(() => el.remove(), 300);
    }, duration);
  }

  function setStatus(text, state = 'idle') {
    document.getElementById('statusText').textContent = text;
    document.getElementById('statusDot').className = `status-dot ${state}`;
  }

  function openAccordion(section) {
      document.querySelectorAll('.accordion-item').forEach(acc => {
          if (acc.dataset.key === section) {
              acc.classList.add('active-acc');
          } else {
              acc.classList.remove('active-acc');
          }
      });
  }

  function updateSectionActive(mode, section) {
    if (mode === 'navigate') {
      document.querySelectorAll('.mode-btn').forEach(b => b.classList.remove('active'));
      document.getElementById('modeNavigateBtn').classList.add('active');
      const selBtn = document.getElementById('modeSelectBtn');
      selBtn.textContent = '🔍 Select Mode (OFF)';
      document.getElementById('selectionHint').classList.add('hidden');
      document.getElementById('iframeContainer').style.cursor = 'default';
      return;
    }

    // Select mode
    document.querySelectorAll('.mode-btn').forEach(b => b.classList.remove('active'));
    const selBtn = document.getElementById('modeSelectBtn');
    selBtn.classList.add('active');

    const names = { container: 'Item Container', field: 'Data Field', pagination: 'Pagination', action: 'Action Link' };
    selBtn.textContent = `🎯 Selecting: ${names[section] || 'Element'}`;
    
    document.getElementById('selectionHint').classList.remove('hidden');
    document.getElementById('hintSectionName').textContent = names[section];
    document.getElementById('iframeContainer').style.cursor = 'crosshair';

    // Highlight active card & colors
    const cols = { container: '#3b82f6', field: '#10b981', pagination: '#a855f7', action: '#eab308' };
    document.getElementById('hintModeColor').style.background = cols[section] || '#00d4ff';
    openAccordion(section);
  }

  // ── Field rendering ──────────────────────────────────────────────
  let fields = [];
  function getFields() { return fields; }
  function clearFields() { fields = []; renderFields(); }
  function addField(f) { fields.push(f); renderFields(); }
  function removeField(name) { fields = fields.filter(f => f.name !== name); renderFields(); }

  function renderFields() {
    const list = document.getElementById('fieldsList');
    list.innerHTML = '';
    document.getElementById('fieldCount').textContent = `${fields.length}/10`;
    
    fields.forEach(f => {
      const item = document.createElement('div');
      item.className = 'field-item border-green-500 bg-green-900 mt-2';
      item.innerHTML = `
        <div class="field-info text-sm">
          <div class="field-name font-bold text-green-100">${f.name}</div>
          <div class="field-selector text-xs text-green-400 mt-1 truncate" title="${f.selector || f.fieldAbsSelector || ''}">${f.selector || f.fieldAbsSelector || 'No selector'}</div>
        </div>
        <button class="field-remove text-gray-400 hover:text-white" data-name="${f.name}" title="Remove">×</button>
      `;
      list.appendChild(item);
    });

    list.querySelectorAll('.field-remove').forEach(b => {
      b.addEventListener('click', e => {
        removeField(e.currentTarget.dataset.name);
        window.dispatchEvent(new Event('fields_updated'));
      });
    });

    // Enable/disable run
    const runBtn = document.getElementById('runScrapeBtn');
    if (fields.length > 0 && document.getElementById('parentStatus').classList.contains('hidden') === false) {
      runBtn.disabled = false;
    } else {
      runBtn.disabled = true;
    }
  }

  // ── Live Preview Logic ──────────────────────────────────────────
  function renderLivePreview(rows) {
      document.getElementById('previewStatus').textContent = `Showing 1 row (Live)`;
      
      const thead = document.getElementById('livePreviewHead');
      const tbody = document.getElementById('livePreviewBody');
      
      if (!fields || fields.length === 0) {
          thead.innerHTML = `<tr><th class="px-3 py-2 font-medium text-gray-500 italic">No fields selected...</th></tr>`;
          tbody.innerHTML = '';
          return;
      }
      
      const headers = fields.map(f => f.name);
      thead.innerHTML = `<tr>${headers.map(h => `<th class="px-3 py-2 font-medium border-b border-gray-700">${h}</th>`).join('')}</tr>`;

      if (!rows || rows.length === 0) {
          tbody.innerHTML = `<tr><td colspan="${headers.length}" class="text-center py-4 italic text-gray-500">No matching items found in container.</td></tr>`;
          return;
      }
      
      document.getElementById('previewStatus').textContent = `Showing ${rows.length} rows (Live)`;

      tbody.innerHTML = rows.map(row => 
          `<tr>${headers.map(h => {
             const val = row[h] || '';
             return `<td title="${val.replace(/"/g,'&quot;')}">${val ? val : '<span class="text-gray-600">--</span>'}</td>`;
          }).join('')}</tr>`
      ).join('');
  }

  // ── Results table (End Screen) ──────────────────────────────────
  let lastSessionId = null;
  function setSessionId(id) { lastSessionId = id; }
  function getSessionId() { return lastSessionId; }

  function renderResults(rows, fieldDefs) {
    if (!fieldDefs || fieldDefs.length === 0) fieldDefs = fields;
    
    document.getElementById('rowCount').textContent = rows.length;
    const empty = document.getElementById('resultsEmpty');
    const wrap = document.getElementById('tableScrollWrapper');
    
    if (rows.length === 0) {
      empty.classList.remove('hidden');
      wrap.classList.add('hidden');
      document.getElementById('exportCsvBtn').disabled = true;
      document.getElementById('exportXlsxBtn').disabled = true;
      return;
    }

    empty.classList.add('hidden');
    wrap.classList.remove('hidden');
    document.getElementById('exportCsvBtn').disabled = false;
    document.getElementById('exportXlsxBtn').disabled = false;

    const thead = document.getElementById('resultsTableHead');
    const tbody = document.getElementById('resultsTableBody');

    const headers = fieldDefs.map(f => f.name);
    thead.innerHTML = `<tr>${headers.map(h => `<th>${h}</th>`).join('')}</tr>`;

    const display = rows.slice(0, 200);
    tbody.innerHTML = display.map(row => 
      `<tr>${headers.map(h => `<td title="${(row[h]||'').replace(/"/g,'&quot;')}">${row[h]||''}</td>`).join('')}</tr>`
    ).join('');
  }

  // ── Progress overlay (SSE) ───────────────────────────────────────
  const progOverlay = document.getElementById('progressOverlay');
  const progTitle = document.getElementById('progressTitle');
  const pgPage = document.getElementById('pgPageCount');
  const pgItems = document.getElementById('pgItemCount');
  const progBar = document.getElementById('progressBar');
  const progLog = document.getElementById('progressLog');
  
  function showProgress() {
    progOverlay.classList.remove('hidden');
    progTitle.textContent = 'Scraping Starting...';
    pgPage.textContent = '--';
    pgItems.textContent = '0';
    progBar.style.width = '0%';
    progBar.className = 'progress-bar custom-bg-gradient'; // reset color
    progLog.textContent = 'Connecting...';
    
    document.getElementById('ctrlPauseBtn').classList.remove('hidden');
    document.getElementById('ctrlResumeBtn').classList.add('hidden');
    document.getElementById('ctrlStopBtn').disabled = false;
  }

  function hideProgress() {
    progOverlay.classList.add('hidden');
  }

  function handleProgressEvent(data) {
    if (data.type === 'started') {
      progTitle.textContent = 'Extracting Data';
      progLog.textContent = `Target reached. Scraper engaging pages...`;
    } 
    else if (data.type === 'page') {
      pgPage.textContent = `${data.pageNum} / ${data.maxPages > 900 ? '∞' : data.maxPages}`;
      progLog.textContent = `Processing page ${data.pageNum}...`;
      if (data.maxPages < 900 && data.maxPages > 0) {
        progBar.style.width = `${Math.min(100, Math.round((data.pageNum / data.maxPages)*100))}%`;
      } else {
        progBar.style.width = '100%';
      }
    } 
    else if (data.type === 'extracted') {
      pgItems.textContent = data.rowsSoFar;
      progLog.textContent = `Found ${data.count} items on page ${data.pageNum}.`;
    }
    else if (data.type === 'detail_start') {
      progLog.textContent = `Navigating to item details...`;
    }
    else if (data.type === 'detail_item') {
      progLog.textContent = `Reading detail page ${data.item} of ${data.total}...`;
    }
    else if (data.type === 'paused') {
      progTitle.textContent = 'Scraping Paused';
      progLog.textContent = 'Scrape paused by user. Idle waiting...';
      progBar.classList.add('bg-warning');
      document.getElementById('ctrlPauseBtn').classList.add('hidden');
      document.getElementById('ctrlResumeBtn').classList.remove('hidden');
    }
    else if (data.type === 'resumed') {
      progTitle.textContent = 'Extracting Data';
      progLog.textContent = 'Resumed scrape sequence.';
      progBar.classList.remove('bg-warning');
      document.getElementById('ctrlPauseBtn').classList.remove('hidden');
      document.getElementById('ctrlResumeBtn').classList.add('hidden');
    }
    else if (data.type === 'stopped') {
      progTitle.textContent = 'Safe Stop Triggered';
      progLog.textContent = 'Current processes wrapping up. Data secured.';
      progBar.style.width = '100%';
      progBar.classList.add('bg-warning');
      setTimeout(hideProgress, 2000);
    }
    else if (data.type === 'done') {
      progTitle.textContent = 'Success!';
      progLog.textContent = `Completed! Saved ${data.totalRows} rows.`;
      progBar.style.width = '100%';
      progBar.classList.add('bg-success');
      setTimeout(hideProgress, 2000);
    }
    else if (data.type === 'error') {
      progTitle.textContent = 'Extraction Error';
      progLog.textContent = data.message;
      progBar.classList.add('bg-danger');
      setTimeout(hideProgress, 4000);
    }
  }

  function setLoadBtnLoading(isLoading) {
    const btn = document.getElementById('loadBtn');
    btn.disabled = isLoading;
    btn.querySelector('.btn-text').textContent = isLoading ? 'Loading...' : 'Load Page';
    btn.querySelector('.btn-spinner').classList.toggle('hidden', !isLoading);
  }

  return {
    initTabs, toast, setStatus, updateSectionActive, openAccordion,
    getFields, addField, removeField, clearFields,
    setSessionId, getSessionId, renderResults, renderLivePreview,
    showProgress, hideProgress, handleProgressEvent, setLoadBtnLoading
  };
})();
