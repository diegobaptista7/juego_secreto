const express = require('express');
const router = express.Router();

// In-memory session state
let currentTarget = null;
function setProxyTarget(url) { currentTarget = url; }
function getProxyTarget() { return currentTarget; }

// ─── Inject script: advanced selection overlay ────────────────────────────────
function buildOverlayScript() {
  return `<script>
(function() {
  'use strict';

  // ── Config ──────────────────────────────────────────────────────────────────
  var SECTION_COLORS = {
    container: { border: '#3b82f6', bg: 'rgba(59,130,246,0.15)', label: '#3b82f6' }, // Blue
    field:     { border: '#10b981', bg: 'rgba(16,185,129,0.15)', label: '#10b981' }, // Green
    pagination:{ border: '#a855f7', bg: 'rgba(168,85,247,0.15)', label: '#a855f7' }, // Purple
    action:    { border: '#eab308', bg: 'rgba(234,179,8,0.15)',  label: '#eab308' }  // Yellow
  };
  var DEFAULT_COLOR = { border: '#3b82f6', bg: 'rgba(59,130,246,0.10)', label: '#3b82f6' };

  // ── State ───────────────────────────────────────────────────────────────────
  var selectionMode = false;
  var activeSection = null;        // 'container' | 'field' | 'pagination' | 'action'
  var containerSelector = null;    // set once user selects a container

  // ── DOM Elements ────────────────────────────────────────────────────────────
  var hoverBox = null;
  var selectedBox = null;
  var labelEl = null;
  var persistHighlights = [];      // [{el, box}] for locked highlights

  function getColor() {
    return SECTION_COLORS[activeSection] || DEFAULT_COLOR;
  }

  function makeBox(border, bg, z) {
    var box = document.createElement('div');
    box.style.cssText = [
      'position:fixed',
      'pointer-events:none',
      'z-index:' + (z || 2147483646),
      'transition:all 0.05s linear',
      'box-sizing:border-box',
      'border-radius:4px'
    ].join(';');
    box.style.border = border;
    box.style.background = bg;
    document.body.appendChild(box);
    return box;
  }

  function makeLabel() {
    var lbl = document.createElement('div');
    lbl.style.cssText = [
      'position:fixed',
      'pointer-events:none',
      'z-index:2147483647',
      'font:bold 12px/1 monospace',
      'padding:4px 8px',
      'border-radius:4px 4px 4px 0',
      'white-space:nowrap',
      'max-width:300px',
      'overflow:hidden',
      'text-overflow:ellipsis',
      'display:none',
      'box-shadow: 0 4px 12px rgba(0,0,0,0.3)'
    ].join(';');
    document.body.appendChild(lbl);
    return lbl;
  }

  function positionBox(box, el) {
    if (!el) return;
    var r = el.getBoundingClientRect();
    box.style.left   = r.left   + 'px';
    box.style.top    = r.top    + 'px';
    box.style.width  = r.width  + 'px';
    box.style.height = r.height + 'px';
    box.style.display = 'block';
  }

  function hide(box) { if (box) box.style.display = 'none'; }

  // ── Build CSS selector for element ──────────────────────────────────────────
  function buildSelector(el) {
    if (!el) return '';
    var tag = el.tagName.toLowerCase();
    // Do not rely on ID if it looks dynamic or purely numeric
    if (el.id && !el.id.match(/^ember/i) && !el.id.match(/\d{3,}/)) {
        return tag + '#' + el.id;
    }
    
    var classes = Array.from(el.classList)
      .filter(function(c) {
        return !c.match(/^(active|selected|hover|focus|open|visible|hidden|disabled|__scraper)/i)
            && !c.match(/^[a-zA-Z0-9]{8,12}$/); // Attempt to blacklist raw hashes
      })
      .slice(0, 3);
      
    if (classes.length) return tag + '.' + classes.join('.');
    
    // Fallback: child index positioning
    let siblingIdx = 1;
    let prev = el.previousElementSibling;
    while (prev) {
      if (prev.tagName.toLowerCase() === tag) siblingIdx++;
      prev = prev.previousElementSibling;
    }
    if (siblingIdx > 1) return tag + ':nth-of-type(' + siblingIdx + ')';
    
    return tag;
  }

  // Build a relative selector from ancestor to descendant
  function buildRelativeSelector(ancestor, descendant) {
    if (ancestor === descendant) return ':scope'; // means "this element itself"
    var parts = [];
    var current = descendant;
    while (current && current !== ancestor && current !== document.body) {
      parts.unshift(buildSelector(current));
      current = current.parentElement;
    }
    // If we reached the top without hitting ancestor, return null (meaning outside bounds)
    if (current !== ancestor) return null; 
    return ':scope > ' + parts.join(' > ');
  }

  // Find the container ancestor of el
  function findContainerAncestor(el, sel) {
    if (!sel) return null;
    try {
      var walker = el;
      while (walker && walker !== document.body) {
        if (walker.matches(sel)) return walker;
        walker = walker.parentElement;
      }
    } catch (_) {}
    return null;
  }

  // ── Highlight all matching elements persistently ───────────────────────────
  function clearPersistentHighlights() {
    persistHighlights.forEach(function(item) {
      if (item.box && item.box.parentElement) item.box.parentElement.removeChild(item.box);
    });
    persistHighlights = [];
  }

  function highlightAll(selector, colorConfig) {
    clearPersistentHighlights();
    if (!selector) return;
    var color = colorConfig || getColor();
    try {
      var els = Array.from(document.querySelectorAll(selector)).slice(0, 100);
      els.forEach(function(el) {
        var box = makeBox('2px dashed ' + color.border, color.bg, 2147483640);
        positionBox(box, el);
        var r = el.getBoundingClientRect();
        box.style.position = 'absolute';
        box.style.left   = (r.left + window.scrollX) + 'px';
        box.style.top    = (r.top  + window.scrollY) + 'px';
        box.style.width  = r.width  + 'px';
        box.style.height = r.height + 'px';
        persistHighlights.push({ el: el, box: box });
      });
    } catch (_) {}
  }

  // ── Scroll depth adjustment (Shift+Scroll) ──────────────────────────────────
  var depthOffset = 0;
  document.addEventListener('wheel', function(e) {
    if (!selectionMode || !e.shiftKey) return;
    e.preventDefault();
    depthOffset += e.deltaY > 0 ? 1 : -1;
    depthOffset = Math.max(-5, Math.min(5, depthOffset));
  }, { passive: false, capture: true });

  function getElementAtDepth(x, y) {
    var oldHover = hoverBox.style.display;
    var oldSel = selectedBox.style.display;
    var oldLbl = labelEl.style.display;
    hide(hoverBox); hide(selectedBox); hide(labelEl);

    var el = document.elementFromPoint(x, y);
    
    hoverBox.style.display = oldHover;
    selectedBox.style.display = oldSel;
    labelEl.style.display = oldLbl;
    if (!el) return null;

    // Reject internal scraper UI explicitly
    if (el.tagName.toLowerCase() === 'div' && el.style.position === 'fixed' && el.style.pointerEvents === 'none') return null;

    var depth = depthOffset;
    while (depth > 0 && el.parentElement && el.parentElement !== document.body) {
      el = el.parentElement;
      depth--;
    }
    while (depth < 0) {
      var child = el.children[0];
      if (!child) break;
      el = child;
      depth++;
    }
    return el;
  }

  // ── Live Preview Extractor ───────────────────────────────────────────────────
  function gatherLivePreview(parentSel, fieldsArray) {
      if (!parentSel || !fieldsArray) return [];
      try {
          var items = Array.from(document.querySelectorAll(parentSel)).slice(0, 50); // limit 50
          var rows = items.map(function(item) {
              var rowData = {};
              fieldsArray.forEach(function(f) {
                  var target = null;
                  if (f.selector === ':scope') {
                      target = item;
                  } else if (f.selector && f.selector.startsWith(':scope >')) {
                      // native :scope querySelector support
                      try { target = item.querySelector(f.selector); } catch(e) {}
                  } else if (f.selector) {
                      try { target = item.querySelector(f.selector); } catch(e) {}
                  }
                  
                  if (!target && f.fieldAbsSelector) {
                      try { target = document.querySelector(f.fieldAbsSelector); } catch(e) {}
                  }
                  if (!target) target = item;

                  var txt = '';
                  var tag = target.tagName.toLowerCase();
                  if (tag === 'img') txt = target.src || target.alt || '';
                  else if (tag === 'a') txt = target.innerText || target.href || '';
                  else if (tag === 'input' || tag === 'select') txt = target.value || '';
                  else txt = target.innerText || target.textContent || target.src || target.href || '';
                  
                  rowData[f.name] = txt.trim().substring(0, 500);
              });
              return rowData;
          });
          return rows;
      } catch (err) {
          return [{ error: err.message }];
      }
  }

  // ── Init ─────────────────────────────────────────────────────────────────────
  function init() {
    hoverBox    = makeBox('2px solid', '', 2147483645);
    selectedBox = makeBox('3px solid', '', 2147483646);
    labelEl     = makeLabel();
    hide(hoverBox);
    hide(selectedBox);

    // ── Hover highlight ───────────────────────────────────────────────────────
    document.addEventListener('mousemove', function(e) {
      if (!selectionMode) return;
      var el = getElementAtDepth(e.clientX, e.clientY);
      if (!el) { hide(hoverBox); hide(labelEl); return; }

      // Validate context bounds for Field/Action modes
      var isOutsideContainer = false;
      if ((activeSection === 'field' || activeSection === 'action') && containerSelector) {
          var containerTest = findContainerAncestor(el, containerSelector);
          if (!containerTest) {
              isOutsideContainer = true;
          }
      }

      var color = getColor();
      if (isOutsideContainer) {
          hoverBox.style.border = '2px dashed red';
          hoverBox.style.background = 'rgba(255,0,0,0.1)';
          labelEl.textContent = '⛔ OUTSIDE CONTAINER ⛔';
          labelEl.style.background = 'red';
          labelEl.style.color = 'white';
      } else {
          hoverBox.style.border = '2px solid ' + color.border;
          hoverBox.style.background = color.bg;
          
          var tag = el.tagName.toLowerCase();
          var cls = Array.from(el.classList).filter(function(c){ return !c.match(/^__scraper/i); }).slice(0, 2).join('.');
          labelEl.textContent = '<' + tag + (cls ? '.' + cls : '') + '>';
          labelEl.style.background = color.label;
          labelEl.style.color = '#fff';
      }
      
      hoverBox.style.display = 'block';
      positionBox(hoverBox, el);

      var r = el.getBoundingClientRect();
      labelEl.style.left = r.left + 'px';
      labelEl.style.top  = Math.max(0, r.top - 24) + 'px';
      labelEl.style.display = 'block';
    }, true);

    // ── Click: select element ─────────────────────────────────────────────────
    document.addEventListener('click', function(e) {
      if (!selectionMode) return;
      e.preventDefault();
      e.stopPropagation();

      var el = getElementAtDepth(e.clientX, e.clientY);
      if (!el) return;

      // Restrict clicking outside container if in field/action mode
      if ((activeSection === 'field' || activeSection === 'action') && containerSelector) {
          var containerTest = findContainerAncestor(el, containerSelector);
          if (!containerTest) {
              window.parent.postMessage({ type: 'OUT_OF_BOUNDS_WARNING' }, '*');
              return;
          }
      }

      var color = getColor();
      selectedBox.style.border = '3px solid ' + color.border;
      selectedBox.style.background = color.bg;
      positionBox(selectedBox, el);
      selectedBox.style.display = 'block';

      var selector = buildSelector(el);
      var tag = el.tagName.toLowerCase();
      var text = (el.innerText || el.getAttribute('src') || el.getAttribute('href') || '').trim().slice(0, 200);
      var r = el.getBoundingClientRect();

      var siblingCount = el.parentElement
        ? Array.from(el.parentElement.children).filter(function(s){ return s.tagName === el.tagName; }).length
        : 1;

      var allMatches = [];
      try {
        allMatches = Array.from(document.querySelectorAll(selector)).slice(0, 50).map(function(s) {
          var sr = s.getBoundingClientRect();
          return {
            text: (s.innerText || '').trim().slice(0, 150),
            rect: { x: sr.left + window.scrollX, y: sr.top + window.scrollY, width: sr.width, height: sr.height }
          };
        });
      } catch (_) {}

      // RelSelector compute
      var relSelector = null;
      var hasValidRelSelector = false;

      if ((activeSection === 'field' || activeSection === 'action') && containerSelector) {
        var containerEl = findContainerAncestor(el, containerSelector);
        if (containerEl) {
          relSelector = buildRelativeSelector(containerEl, el);
          hasValidRelSelector = true;
          // Apply strict highlight
          var strictFieldQuery = relSelector === ':scope' ? containerSelector : (containerSelector + ' > ' + relSelector.replace(':scope > ', ''));
          setTimeout(function() {
              highlightAll(strictFieldQuery, SECTION_COLORS.field);
          }, 50);
        }
      }

      var containerSel = selector;
      if (activeSection === 'container') {
        var parent = el.parentElement;
        if (parent && parent !== document.body) {
          containerSel = buildSelector(parent) + ' > ' + selector;
        }
        setTimeout(function() {
          highlightAll(containerSel, SECTION_COLORS.container);
        }, 50);
      }

      window.parent.postMessage({
        type: 'SCRAPER_CLICK',
        section: activeSection,
        selector: containerSel,
        relSelector: relSelector,
        hasValidRelSelector: hasValidRelSelector,
        tag: tag,
        text: text,
        repeatingCount: siblingCount,
        allMatches: allMatches,
        rect: { x: r.left + window.scrollX, y: r.top + window.scrollY, width: r.width, height: r.height }
      }, '*');

    }, true);

    // ── Message handlers from parent ──────────────────────────────────────────
    window.addEventListener('message', function(e) {
      var d = e.data;
      if (!d || !d.type) return;

      if (d.type === 'SET_SELECTION_MODE') {
        selectionMode = !!d.active;
        activeSection = d.section || null;
        depthOffset = 0;
        if (!selectionMode) {
          hide(hoverBox);
          hide(selectedBox);
          hide(labelEl);
        }
      }
      if (d.type === 'SET_CONTAINER_SELECTOR') {
        containerSelector = d.selector || null;
      }
      if (d.type === 'HIGHLIGHT_ALL') {
        var col = d.section ? SECTION_COLORS[d.section] : null;
        highlightAll(d.selector, col);
      }
      if (d.type === 'CLEAR_HIGHLIGHTS') {
        clearPersistentHighlights();
      }
      if (d.type === 'CLEAR_SELECTION') {
        hide(selectedBox);
      }
      if (d.type === 'REQUEST_PREVIEW') {
        var rows = gatherLivePreview(d.parentSelector, d.fields);
        window.parent.postMessage({ type: 'PREVIEW_DATA', rows: rows }, '*');
      }
    });

    window.parent.postMessage({ type: 'IFRAME_READY', url: window.location.href, title: document.title }, '*');

    var lastUrl = window.location.href;
    setInterval(function() {
      if (window.location.href !== lastUrl) {
        lastUrl = window.location.href;
        window.parent.postMessage({ type: 'CURRENT_URL', url: lastUrl, title: document.title }, '*');
      }
    }, 500);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
</script>`;
}

// ── Navigation interceptor ───────────────────────────────────────────────────
const NAV_INTERCEPTOR = `<script>
(function() {
  document.addEventListener('click', function(e) {
    if (window.__scraperSelecting) return; // handled by overlay
    var a = e.target.closest('a[href]');
    if (!a) return;
    var href = a.getAttribute('href');
    if (!href || href.startsWith('#') || href.startsWith('javascript:')) return;
    e.preventDefault();
    e.stopPropagation();
    var abs;
    try { abs = new URL(href, document.baseURI).href; } catch (_) { return; }
    window.parent.postMessage({ type: 'NAVIGATE_TO', url: abs }, '*');
  }, true);
})();
</script>`;

// ── Rewrite HTML for proxy ───────────────────────────────────────────────────
function rewriteHtml(html, baseUrl) {
  let result = html;
  const overlayScript = buildOverlayScript();

  if (result.includes('</head>')) {
    result = result.replace('</head>', overlayScript + '</head>');
  } else if (result.includes('<body')) {
    result = result.replace('<body', overlayScript + '<body');
  } else {
    result = overlayScript + result;
  }

  if (/<head>/i.test(result)) {
    result = result.replace(/<head>/i, `<head><base href="${baseUrl}">`);
  } else if (/<head /i.test(result)) {
    result = result.replace(/<head /i, `<head><base href="${baseUrl}" `);
  }

  if (result.includes('</body>')) {
    result = result.replace('</body>', NAV_INTERCEPTOR + '</body>');
  } else {
    result += NAV_INTERCEPTOR;
  }

  return result;
}

const fetch = require('node-fetch');

router.get('/', async (req, res) => {
  const targetUrl = req.query.url;
  if (!targetUrl) return res.status(400).send('url param required');

  try {
    const response = await fetch(targetUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        'Accept-Encoding': 'identity',
        'Cache-Control': 'no-cache',
      },
      redirect: 'follow',
      timeout: 10000
    });

    const finalUrl = response.url || targetUrl;
    setProxyTarget(finalUrl);

    const contentType = response.headers.get('content-type') || '';

    if (contentType.includes('text/html')) {
      let html = await response.text();
      html = rewriteHtml(html, finalUrl);
      res.set('Content-Type', 'text/html; charset=utf-8');
      res.set('X-Frame-Options', 'SAMEORIGIN');
      res.send(html);
    } else {
      const buffer = await response.buffer();
      res.set('Content-Type', contentType);
      res.send(buffer);
    }
  } catch (err) {
    console.error('[Proxy] Error:', err.message);
    res.status(500).send(`<html><body style="font-family:sans-serif;padding:40px;background:#111;color:#fff;text-align:center;">
      <h2 style="color:#facc15">⚠️ Proxy Connection Error</h2>
      <p style="margin-top:20px;font-size:16px;">${err.message}</p>
      <p style="margin-top:20px;color:#9ca3af;">The target website blocked the connection or took too long to respond. Try another URL.</p>
    </body></html>`);
  }
});

module.exports = { router, setProxyTarget, getProxyTarget };
