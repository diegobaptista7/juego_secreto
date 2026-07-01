/**
 * app.js — Main controller for VisualScraper iframe-based architecture.
 */

const App = (() => {
  // ── State ──────────────────────────────────────────────────────────
  let pageLoaded = false;
  let currentUrl = null;
  let interactionMode = 'navigate'; // 'navigate' | 'select'
  let activeSection = null;         // 'container' | 'field' | 'pagination' | 'action'
  
  let globalParentSelector = null;
  let paginationSelector = null;
  let subSelectors = [];
  
  let pendingClickData = null;      // temporary storage for field popup
  let currentScrapeId  = null;      // SSE scrape ID

  // ── DOM refs ───────────────────────────────────────────────────────
  const frame    = () => document.getElementById('browserFrame');
  const urlInput = () => document.getElementById('urlInput');

  // ── Init ───────────────────────────────────────────────────────────
  function init() {
    UI.initTabs();
    bindHeader();
    bindSections();
    bindPopups();
    listenToFrame();
    bindControls();
    
    document.getElementById('refreshBtn').addEventListener('click', () => loadPage(true));
    
    // Auto-refresh live preview when fields are deleted
    window.addEventListener('fields_updated', () => {
        requestLivePreview();
    });
  }

  // ── Controls (Header & Modes) ──────────────────────────────────────
  function bindHeader() {
    document.getElementById('loadBtn').addEventListener('click', () => loadPage());
    urlInput().addEventListener('keydown', e => { if (e.key === 'Enter') loadPage(); });

    document.getElementById('modeNavigateBtn').addEventListener('click', () => {
      setMode('navigate', null);
    });
    
    document.getElementById('modeSelectBtn').addEventListener('click', () => {
      if (!pageLoaded) { UI.toast('Load a page first', 'warning'); return; }
      if (!globalParentSelector) {
        setMode('select', 'container');
      } else {
        setMode('select', 'field');
      }
    });

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        if (!document.getElementById('fieldPopupBackdrop').classList.contains('hidden')) {
          closeFieldPopup();
        } else if (!document.getElementById('boundsWarningBackdrop').classList.contains('hidden')) {
          document.getElementById('boundsWarningBackdrop').classList.add('hidden');
        } else if (interactionMode === 'select') {
          setMode('navigate', null);
        }
      }
    });
  }

  // ── Workflow Sections (Sidebar) ────────────────────────────────────
  function bindSections() {
    document.querySelectorAll('.sec-select-btn').forEach(btn => {
      btn.addEventListener('click', e => {
        if (!pageLoaded) { UI.toast('Load a page first to select elements', 'warning'); return; }
        const key = e.currentTarget.dataset.key;
        setMode('select', key);
      });
    });

    document.getElementById('parentRemoveBtn').addEventListener('click', () => {
      globalParentSelector = null;
      document.getElementById('parentStatus').classList.add('hidden');
      document.querySelector('.sec-select-btn[data-key="container"]').classList.remove('hidden');
      
      // Disable downstream accordions
      document.getElementById('acc-field').classList.add('disabled');
      document.getElementById('acc-pagination').classList.add('disabled');
      document.getElementById('acc-action').classList.add('disabled');
      
      UI.clearFields();
      UI.renderLivePreview([]); // Clear preview
      
      sendToFrame({ type: 'SET_CONTAINER_SELECTOR', selector: null });
      sendToFrame({ type: 'CLEAR_HIGHLIGHTS' });
      setMode('navigate', null);
      UI.openAccordion('container');
    });

    document.getElementById('paginationRemoveBtn').addEventListener('click', () => {
      paginationSelector = null;
      document.getElementById('paginationStatus').classList.add('hidden');
      document.querySelector('.sec-select-btn[data-key="pagination"]').classList.remove('hidden');
    });
  }

  // ── Popups ─────────────────────────────────────────────────────────
  function bindPopups() {
    document.getElementById('fieldPopupSave').addEventListener('click', saveField);
    document.getElementById('fieldPopupCancel').addEventListener('click', closeFieldPopup);
    document.getElementById('fieldPopupClose').addEventListener('click', closeFieldPopup);
    document.getElementById('fieldNameInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') saveField();
    });
    
    document.getElementById('boundsWarningClose').addEventListener('click', () => {
        document.getElementById('boundsWarningBackdrop').classList.add('hidden');
    });

    document.getElementById('detailPopupSkip').addEventListener('click', () => {
      saveDetailAction(null);
    });
    document.getElementById('detailPopupSave').addEventListener('click', () => {
      const sel = document.getElementById('detailFieldSelectorInput').value.trim();
      const nam = document.getElementById('detailFieldNameInput').value.trim() || 'Detail Field';
      if (!sel) {
        UI.toast('Please enter a selector or skip', 'warning');
        return;
      }
      saveDetailAction([{ name: nam, fieldAbsSelector: sel }]);
    });
  }

  // ── Progress & Export Controls ─────────────────────────────────────
  function bindControls() {
    document.getElementById('runScrapeBtn').addEventListener('click', startScrape);
    
    document.getElementById('ctrlPauseBtn').addEventListener('click', () => controlScrape('pause'));
    document.getElementById('ctrlResumeBtn').addEventListener('click', () => controlScrape('resume'));
    document.getElementById('ctrlStopBtn').addEventListener('click', () => controlScrape('stop'));

    document.getElementById('exportCsvBtn').addEventListener('click', () => exportData('csv'));
    document.getElementById('exportXlsxBtn').addEventListener('click', () => exportData('xlsx'));
  }

  // ── Iframe Communication ───────────────────────────────────────────
  function sendToFrame(msg) {
    try {
      const f = frame();
      if (f && f.contentWindow) f.contentWindow.postMessage(msg, '*');
    } catch (_) {}
  }

  function listenToFrame() {
    window.addEventListener('message', (e) => {
      const d = e.data;
      if (!d || !d.type) return;

      if (d.type === 'IFRAME_READY' || d.type === 'CURRENT_URL') {
        pageLoaded = true;
        currentUrl = d.url;
        document.getElementById('urlInput').value = d.url;
        if (d.title) document.getElementById('pageTitle').textContent = d.title;
        
        UI.setStatus('Page loaded', 'ready');
        document.getElementById('previewLoading').classList.add('hidden');
        document.getElementById('iframeContainer').classList.remove('hidden');
        document.getElementById('refreshBtn').disabled = false;
        UI.setLoadBtnLoading(false);
      }

      if (d.type === 'NAVIGATE_TO') {
        loadProxyUrl(d.url);
      }

      if (d.type === 'OUT_OF_BOUNDS_WARNING') {
          document.getElementById('boundsWarningBackdrop').classList.remove('hidden');
          UI.toast('Please select an element inside the blue container bounds.', 'error');
      }

      if (d.type === 'SCRAPER_CLICK') {
        handleElementClick(d);
      }
      
      if (d.type === 'PREVIEW_DATA') {
          UI.renderLivePreview(d.rows);
      }
    });
  }

  function requestLivePreview() {
      if (!globalParentSelector) return;
      const fields = UI.getFields();
      UI.renderLivePreview(null); // Triggers empty state while fetching
      // Request preview natively inside browser bounds
      sendToFrame({
          type: 'REQUEST_PREVIEW',
          parentSelector: globalParentSelector,
          fields: fields
      });
  }

  // ── Load URL Proxy ─────────────────────────────────────────────────
  async function loadPage(isRefresh = false) {
    let url = urlInput().value.trim();
    if (!url) { UI.toast('Please enter a URL', 'warning'); return; }
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
    urlInput().value = url;
    loadProxyUrl(url);
  }

  function loadProxyUrl(url) {
    currentUrl = url;
    pageLoaded = false;
    UI.setLoadBtnLoading(true);
    UI.setStatus('Loading site...', 'loading');

    document.getElementById('previewEmpty').classList.add('hidden');
    document.getElementById('iframeContainer').classList.add('hidden');
    document.getElementById('previewLoading').classList.remove('hidden');
    
    frame().src = `/proxy?url=${encodeURIComponent(url)}`;

    setTimeout(() => {
      if (!pageLoaded) {
        pageLoaded = true;
        document.getElementById('previewLoading').classList.add('hidden');
        document.getElementById('iframeContainer').classList.remove('hidden');
        UI.setLoadBtnLoading(false);
        UI.setStatus('Page loaded', 'ready');
      }
    }, 10000); // 10s fallback
  }

  // ── Mode Switcher ──────────────────────────────────────────────────
  function setMode(mode, section) {
    interactionMode = mode;
    activeSection = section;

    sendToFrame({
      type: 'SET_SELECTION_MODE',
      active: mode === 'select',
      section: section
    });

    UI.updateSectionActive(mode, section);
  }

  // ── Click Handlers ─────────────────────────────────────────────────
  function handleElementClick(data) {
    if (interactionMode !== 'select') return;

    if (activeSection === 'container') {
      globalParentSelector = data.selector;
      
      document.getElementById('parentSelectorLabel').textContent = data.selector;
      document.getElementById('parentStatus').classList.remove('hidden');
      document.querySelector('.sec-select-btn[data-key="container"]').classList.add('hidden');
      
      // Unlock inner workflows
      document.getElementById('acc-field').classList.remove('disabled');
      document.getElementById('acc-pagination').classList.remove('disabled');
      document.getElementById('acc-action').classList.remove('disabled');
      
      sendToFrame({ type: 'SET_CONTAINER_SELECTOR', selector: globalParentSelector });
      UI.toast(`Container mapping success!`, 'success');
      
      setMode('select', 'field');
      return;
    }

    if (activeSection === 'field') {
      if (UI.getFields().length >= 10) {
        UI.toast('Maximum 10 columns allowed in this demo', 'warning');
        sendToFrame({ type: 'CLEAR_SELECTION' });
        return;
      }
      // If we don't have a relSelector and we were told it strictly failed, abort (already handled by OUT_OF_BOUNDS_WARNING proxy-side usually)
      pendingClickData = data;
      openFieldPopup(data);
      return;
    }

    if (activeSection === 'pagination') {
      paginationSelector = data.selector;
      document.getElementById('paginationSelectorLabel').textContent = data.selector;
      document.getElementById('paginationStatus').classList.remove('hidden');
      document.querySelector('.sec-select-btn[data-key="pagination"]').classList.add('hidden');
      UI.toast(`Pagination target acquired!`, 'success');
      setMode('navigate', null);
      return;
    }

    if (activeSection === 'action') {
      pendingClickData = data;
      document.getElementById('detailPopupBackdrop').classList.remove('hidden');
      document.getElementById('detailFieldSelectorInput').value = '';
      document.getElementById('detailFieldNameInput').value = '';
      return;
    }
  }

  // ── Popups Logic ───────────────────────────────────────────────────
  function openFieldPopup(data) {
    document.getElementById('popupPreviewText').textContent = data.text || `<${data.tag}>`;
    
    // Explicit relative vs absolute logic for UI debug purely
    const selOutput = data.hasValidRelSelector 
        ? `(Relative Path) ${data.relSelector}` 
        : `(Fallback Full Path) ${data.selector}`;
    document.getElementById('popupSelector').textContent = selOutput;

    let suggested = 'Field Data';
    if (data.tag === 'img') suggested = 'Image Source';
    if (data.tag === 'a') suggested = 'Hyperlink URL';
    if (data.tag.match(/^h[1-6]$/)) suggested = 'Heading Title';
    
    const count = UI.getFields().length + 1;
    document.getElementById('fieldNameInput').value = `${suggested} ${count}`;
    
    document.getElementById('fieldPopupBackdrop').classList.remove('hidden');
    document.getElementById('fieldNameInput').focus();
    document.getElementById('fieldNameInput').select();
  }

  function closeFieldPopup() {
    document.getElementById('fieldPopupBackdrop').classList.add('hidden');
    pendingClickData = null;
    sendToFrame({ type: 'CLEAR_SELECTION' });
  }

  function saveField() {
    if (!pendingClickData) return;
    const name = document.getElementById('fieldNameInput').value.trim() || 'Data Column';

    // Core logic fix: If not valid rel selector (e.g. they selected the container itself), use absolute or fallback wrapper
    let finalizedSelector = pendingClickData.selector;
    if (pendingClickData.hasValidRelSelector && pendingClickData.relSelector) {
        finalizedSelector = pendingClickData.relSelector; // This uses the pristine `:scope > path` syntax
    }

    const field = {
      name: name,
      selector: finalizedSelector,
      fieldAbsSelector: pendingClickData.selector, // store just in case
      tag: pendingClickData.tag
    };

    UI.addField(field);
    closeFieldPopup();
    UI.toast(`Added ${name}! Updating live preview...`, 'success');
    
    // Trigger preview engine
    requestLivePreview();
  }

  function saveDetailAction(detailFields = []) {
    if (!pendingClickData) return;
    
    let finalizedSelector = pendingClickData.selector;
    if (pendingClickData.hasValidRelSelector && pendingClickData.relSelector) {
        finalizedSelector = pendingClickData.relSelector; 
    }
    
    subSelectors.push({ actionSelector: finalizedSelector, detailFields: detailFields || [] });
    
    const list = document.getElementById('subSelectorsList');
    const item = document.createElement('div');
    item.className = 'field-item border-yellow-500 bg-yellow-900 mt-2';
    item.innerHTML = `
      <div class="field-info w-full text-sm">
        <div class="font-bold text-yellow-100">⚡ Embedded Trigger Action</div>
        <div class="text-xs text-yellow-300 truncate mt-1">${finalizedSelector}</div>
        ${detailFields && detailFields.length ? `<div class="text-xs text-yellow-500 mt-1">↳ Extracting: ${detailFields.map(f=>f.name).join(', ')}</div>` : ''}
      </div>
    `;
    list.appendChild(item);

    document.getElementById('detailPopupBackdrop').classList.add('hidden');
    pendingClickData = null;
    sendToFrame({ type: 'CLEAR_SELECTION' });
    UI.toast('Detail action bound successfully!', 'success');
    setMode('navigate', null);
  }

  // ── Scraper API & SSE ──────────────────────────────────────────────
  let eventSource = null;

  async function startScrape() {
    const fields = UI.getFields();
    if (fields.length === 0) { UI.toast('Add at least one Data Field', 'warning'); return; }
    if (!globalParentSelector) { UI.toast('Set Item Container first', 'error'); return; }

    const maxPages = parseInt(document.getElementById('maxPages').value, 10);
    const speed = document.querySelector('input[name="speed"]:checked')?.value || 'normal';

    const payload = {
      url: currentUrl,
      fields: fields,
      parentSelector: globalParentSelector,
      subSelectors: subSelectors,
      pagination: {
        type: paginationSelector ? 'next' : (maxPages > 1 ? 'numbered' : 'none'),
        max: isNaN(maxPages) || maxPages <= 0 ? 'all' : maxPages,
        selector: paginationSelector
      },
      speed: speed
    };

    UI.showProgress();
    UI.setStatus('Scraping...', 'scraping');

    try {
      const resp = await fetch('/api/scrape', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error);

      currentScrapeId = data.scrapeId;
      connectSSE(currentScrapeId);
      
    } catch (err) {
      UI.toast(`Failed to start engine: ${err.message}`, 'error');
      UI.hideProgress();
      UI.setStatus('Error', 'error');
    }
  }

  function connectSSE(id) {
    if (eventSource) eventSource.close();
    eventSource = new EventSource(`/api/scrape/progress/${id}`);

    eventSource.onmessage = (e) => {
      try {
        const data = JSON.parse(e.data);
        UI.handleProgressEvent(data);

        if (data.type === 'done' || data.type === 'stopped') {
          eventSource.close();
          eventSource = null;
          fetchFinalResults(id);
        }
        if (data.type === 'error') {
          eventSource.close();
          eventSource = null;
          UI.setStatus('Engine Fault', 'error');
        }
      } catch (err) {
        console.error('SSE logic parse error', err);
      }
    };
    eventSource.onerror = () => {
      console.warn('SSE disconnected, retrying logic layer...');
    };
  }

  async function controlScrape(action) {
    if (!currentScrapeId) return;
    try {
      await fetch('/api/scrape/control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scrapeId: currentScrapeId, action })
      });
    } catch (e) {
      console.error('Failed to trigger UI control sequence', e);
    }
  }

  async function fetchFinalResults(id) {
    try {
      const resp = await fetch(`/api/scrape/result/${id}`);
      const data = await resp.json();
      
      UI.setSessionId(id);
      UI.renderResults(data.rows, data.fields);
      
      document.querySelector('.tab-btn[data-tab="results"]').click();
      UI.setStatus(`Task Complete. Secured ${data.totalRows} objects.`, 'ready');
      UI.toast(`Extraction completed. Download ready.`, 'success');
    } catch (e) {
      console.error('Failed to reconstruct result payload', e);
    }
  }

  function exportData(format) {
    const id = UI.getSessionId();
    if (!id) return;
    window.location.href = `/api/export/${format}/${id}`;
  }

  return { init };
})();

document.addEventListener('DOMContentLoaded', () => App.init());
