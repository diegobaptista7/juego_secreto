/**
 * Smart CSS Selector Engine
 * Generalizes selectors from clicked elements and detects repeating list patterns.
 */

/**
 * Given an element's tag + class list, generate a simple selector string.
 */
function elementToSelector(tag, classList) {
  if (!classList || classList.length === 0) return tag;
  // Take up to 2 most specific classes
  const classes = classList.slice(0, 2).join('.');
  return `${tag}.${classes}`;
}

/**
 * Injected into page to find an element at (x,y) and analyze its context.
 * Returns information needed to:
 *  1. Build a field selector (relative to a container)
 *  2. Detect a repeating container pattern
 *  3. Find all matches
 */
const INSPECTOR_SCRIPT = `
(function(x, y, forcedParentSelector, type) {
  // Hide any overlays we might have injected
  const existingOverlay = document.getElementById('__scraper_overlay__');
  if (existingOverlay) existingOverlay.style.pointerEvents = 'none';

  // Find element at coordinates
  let el = document.elementFromPoint(x, y);
  if (!el) return null;

  function getSiblingCount(node) {
    if (!node.parentElement) return 1;
    const siblings = Array.from(node.parentElement.children).filter(
      s => s.tagName === node.tagName
    );
    return siblings.length;
  }

  function buildSelector(node) {
    const tag = node.tagName.toLowerCase();
    const classes = Array.from(node.classList)
      .filter(c => !c.match(/^(active|selected|hover|focus|open|visible|hidden|disabled|__scraper_.*)$/i))
      .slice(0, 3);
    if (classes.length > 0) return tag + '.' + classes.join('.');
    if (node.id) return tag + '#' + node.id;
    return tag;
  }

  function getRelativeSelector(rootEl, targetEl) {
    if (!rootEl || !targetEl || rootEl === targetEl) return '';
    const path = [];
    let current = targetEl;
    while (current && current !== rootEl && current !== document.body) {
      path.unshift(buildSelector(current));
      current = current.parentElement;
    }
    return path.join(' > ');
  }

  let containerEl = el;
  let containerSelector = null;
  let itemSelector = null;
  let repeatingCount = 1;

  if (type === 'select_parent' || !forcedParentSelector) {
    // Autodetect repeating container
    let walker = el;
    for (let depth = 0; depth < 8 && walker && walker !== document.body; depth++) {
       const count = getSiblingCount(walker);
       if (count >= 3) {
         repeatingCount = count;
         containerEl = walker;
         itemSelector = buildSelector(walker);
         const parent = walker.parentElement;
         if (parent) {
           containerSelector = buildSelector(parent) + ' > ' + itemSelector;
         } else {
           containerSelector = itemSelector;
         }
         break;
       }
       walker = walker.parentElement;
    }
    if (!containerSelector) {
      containerEl = el;
      itemSelector = buildSelector(el);
      containerSelector = itemSelector;
    }
  } else {
    // We already have a parent container. Find it!
    containerSelector = forcedParentSelector;
    let walker = el;
    while(walker && walker !== document.body) {
      if (walker.matches(forcedParentSelector)) {
        containerEl = walker;
        break;
      }
      walker = walker.parentElement;
    }
    if (!containerEl) {
       containerEl = el; 
    }
  }

  const fieldRelSelector = (containerEl !== el) 
    ? getRelativeSelector(containerEl, el)
    : '';

  const fieldAbsSelector = buildSelector(el);

  let highlightSelector = containerSelector;
  if (['select_child', 'select_action'].includes(type) && fieldRelSelector) {
     highlightSelector = containerSelector + ' > ' + fieldRelSelector;
  } else if (type === 'select_pagination') {
     highlightSelector = fieldAbsSelector;
  }

  let allItems = [];
  try {
    const items = document.querySelectorAll(highlightSelector);
    allItems = Array.from(items).slice(0, 50).map(item => {
      const rect = item.getBoundingClientRect();
      return {
        text: item.innerText ? item.innerText.trim().substring(0, 150) : '',
        href: item.href || (item.querySelector('a') ? item.querySelector('a').href : ''),
        src: item.src || (item.querySelector('img') ? item.querySelector('img').src : ''),
        rect: {
          x: rect.left + window.scrollX,
          y: rect.top + window.scrollY,
          width: rect.width,
          height: rect.height
        }
      };
    });
  } catch(e) {}

  const elRect = el.getBoundingClientRect();

  return {
    clickedText: el.innerText ? el.innerText.trim().substring(0, 200) : (el.src || el.href || el.alt || ''),
    clickedTag: el.tagName.toLowerCase(),
    clickedSelector: buildSelector(el),
    fieldRelSelector,
    fieldAbsSelector,
    containerSelector,
    itemSelector,
    repeatingCount,
    allMatches: allItems,
    highlightSelector,
    clickedRect: {
      x: elRect.left + window.scrollX,
      y: elRect.top + window.scrollY,
      width: elRect.width,
      height: elRect.height
    }
  };
})
`;

module.exports = { INSPECTOR_SCRIPT };
