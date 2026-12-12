/**
 * Centralized Print, PDF & Snapshot Isolation Utilities
 * Ensures printable sheets, hidden iframe prints, html2canvas/html-to-image captures,
 * and chat/WhatsApp/Telegram/Bale exports are completely insulated from active UI themes,
 * Dark Mode, custom backgrounds, and glassmorphism overlays.
 */

export const ALL_THEME_CLASSES = [
  'dark',
  'theme-light-aurora',
  'theme-bento',
  'theme-claymorphism',
  'theme-skeuomorphism',
  'theme-minimalism',
  'theme-maximalism',
  'theme-gold-noir',
  'theme-frosted-lime',
] as const;

const GLASS_AND_BLUR_CLASSES = [
  'glass-panel',
  'glass-modal',
  'glass-sidebar',
  'print:glass-panel',
  'backdrop-blur',
  'backdrop-blur-xs',
  'backdrop-blur-sm',
  'backdrop-blur-md',
  'backdrop-blur-lg',
  'backdrop-blur-xl',
  'backdrop-blur-2xl',
  'backdrop-blur-3xl',
];

const PRINT_ISOLATION_STYLE_ID = 'dlkam-print-isolation-style';

const PRINT_ISOLATION_CSS = `
  :root, html, body {
    color-scheme: light !important;
  }
  [data-print-sheet="true"],
  .printable-content {
    background-color: #ffffff !important;
    background-image: none !important;
    color: #0f172a !important;
    backdrop-filter: none !important;
    -webkit-backdrop-filter: none !important;
  }
  [data-print-sheet="true"] .glass-panel,
  [data-print-sheet="true"] .glass-modal,
  [data-print-sheet="true"] .glass-sidebar,
  .printable-content .glass-panel {
    background: #ffffff !important;
    background-color: #ffffff !important;
    background-image: none !important;
    backdrop-filter: none !important;
    -webkit-backdrop-filter: none !important;
  }
  .no-print, .no-export, .dlkam-print-toolbar {
    display: none !important;
  }
`;

/**
 * Strips theme/glassmorphism/backdrop-blur classes from an element and all descendants
 * so captured snapshots never inherit translucent or dark surfaces.
 */
export const stripGlassAndBlurClasses = (root: HTMLElement | null | undefined): void => {
  if (!root) return;
  const targets: Element[] = [root, ...Array.from(root.querySelectorAll('*'))];
  for (const el of targets) {
    for (const cls of GLASS_AND_BLUR_CLASSES) {
      el.classList?.remove(cls);
    }
    const htmlEl = el as HTMLElement;
    if (htmlEl.style) {
      htmlEl.style.removeProperty('backdrop-filter');
      htmlEl.style.removeProperty('-webkit-backdrop-filter');
    }
  }
};

/**
 * Removes all theme and dark-mode classes from an isolated Document (e.g., iframe or html2canvas onclone Doc)
 * and injects light-paper isolation CSS.
 */
export const stripThemeClassesFromDocument = (doc: Document | null | undefined): void => {
  if (!doc) return;
  try {
    for (const cls of ALL_THEME_CLASSES) {
      doc.documentElement?.classList?.remove(cls);
      doc.body?.classList?.remove(cls);
    }
    if (doc.documentElement?.style) {
      doc.documentElement.style.colorScheme = 'light';
      doc.documentElement.style.removeProperty('--app-bg');
      doc.documentElement.style.removeProperty('--app-surface');
    }
    if (doc.body?.style) {
      doc.body.style.backgroundColor = '#ffffff';
      doc.body.style.backgroundImage = 'none';
      doc.body.style.color = '#0f172a';
    }
    if (doc.head && !doc.getElementById(PRINT_ISOLATION_STYLE_ID)) {
      const style = doc.createElement('style');
      style.id = PRINT_ISOLATION_STYLE_ID;
      style.textContent = PRINT_ISOLATION_CSS;
      doc.head.appendChild(style);
    }
  } catch {
    // ignore cross-origin or detached doc errors
  }
};

/**
 * Sanitizes an html2canvas cloned document (`onclone` callback) so reports, cheques, vouchers,
 * exit permits, bijaks, faxes, and Sayan sheets render strictly on clean light paper.
 */
export const sanitizeClonedDocumentForPrint = (
  clonedDoc: Document,
  targetSelectorOrEl?: string | HTMLElement | null,
  options?: { preserveSurfaceBg?: boolean }
): void => {
  stripThemeClassesFromDocument(clonedDoc);

  let targetEl: HTMLElement | null = null;
  if (typeof targetSelectorOrEl === 'string' && targetSelectorOrEl.trim()) {
    const selector = targetSelectorOrEl.startsWith('#') || targetSelectorOrEl.startsWith('.') || targetSelectorOrEl.startsWith('[')
      ? targetSelectorOrEl
      : `#${targetSelectorOrEl}`;
    targetEl = clonedDoc.querySelector(selector) as HTMLElement | null;
  } else if (targetSelectorOrEl && typeof targetSelectorOrEl === 'object') {
    const id = (targetSelectorOrEl as HTMLElement).id;
    if (id) {
      targetEl = clonedDoc.getElementById(id);
    }
  }

  if (!targetEl) {
    targetEl = (clonedDoc.querySelector('[data-print-sheet="true"]') as HTMLElement | null) || clonedDoc.body;
  }

  if (!targetEl) return;

  targetEl.querySelectorAll('.no-print, .no-export, .dlkam-print-toolbar').forEach((n) => n.remove());
  stripGlassAndBlurClasses(targetEl);

  if (!options?.preserveSurfaceBg) {
    targetEl.setAttribute('data-print-sheet', 'true');
    targetEl.classList.add('printable-content');
    targetEl.style.backgroundColor = '#ffffff';
    targetEl.style.backgroundImage = 'none';
    targetEl.style.color = '#0f172a';
  }
};

/**
 * Clones a live DOM element into an isolated white-paper subtree for offscreen capture / PDF generation.
 * Preserves form values/selections, converts `<select>` to readable text spans, and strips dark/glass styles.
 */
export const prepareIsolatedPrintClone = (
  originalElement: HTMLElement,
  options?: {
    widthPx?: number;
    removeButtons?: boolean;
    enforceRtlFont?: boolean;
    paddingPx?: number;
  }
): {
  hostContainer: HTMLDivElement;
  clone: HTMLElement;
  cleanup: () => void;
} => {
  const hostContainer = document.createElement('div');
  hostContainer.setAttribute('dir', 'rtl');
  hostContainer.style.position = 'fixed';
  hostContainer.style.top = '-99999px';
  hostContainer.style.left = '-99999px';
  hostContainer.style.zIndex = '-9999';
  hostContainer.style.pointerEvents = 'none';
  hostContainer.style.opacity = '0';
  hostContainer.style.backgroundColor = '#ffffff';
  hostContainer.style.color = '#0f172a';
  hostContainer.style.colorScheme = 'light';

  const clone = originalElement.cloneNode(true) as HTMLElement;

  // Sync live form controls before stripping interactive wrappers
  const origInputs = originalElement.querySelectorAll('input, textarea, select');
  const cloneInputs = clone.querySelectorAll('input, textarea, select');
  origInputs.forEach((orig: any, idx) => {
    const cloned = cloneInputs[idx] as any;
    if (!cloned) return;
    if (orig.tagName === 'SELECT') {
      const selectedOption = orig.options?.[orig.selectedIndex];
      const span = document.createElement('span');
      span.innerText = selectedOption ? selectedOption.text : '';
      span.className = orig.className || '';
      span.style.display = 'inline-block';
      span.style.padding = '2px 4px';
      span.style.color = '#0f172a';
      if (cloned.parentNode) {
        cloned.parentNode.replaceChild(span, cloned);
      }
    } else if (orig.type === 'checkbox' || orig.type === 'radio') {
      cloned.checked = orig.checked;
      if (orig.checked) cloned.setAttribute('checked', 'checked');
      else cloned.removeAttribute('checked');
    } else {
      cloned.value = orig.value;
      cloned.setAttribute('value', orig.value);
    }
  });

  clone.querySelectorAll('.no-print, .no-export, .dlkam-print-toolbar').forEach((el) => el.remove());
  if (options?.removeButtons) {
    clone.querySelectorAll('button:not(.printable-button)').forEach((el) => el.remove());
  }

  stripGlassAndBlurClasses(clone);
  clone.setAttribute('data-print-sheet', 'true');
  clone.classList.add('printable-content');
  clone.style.transform = 'none';
  clone.style.margin = '0';
  clone.style.boxSizing = 'border-box';
  clone.style.backgroundColor = '#ffffff';
  clone.style.backgroundImage = 'none';
  clone.style.color = '#0f172a';

  if (options?.widthPx) {
    clone.style.width = `${options.widthPx}px`;
  }
  if (options?.paddingPx !== undefined) {
    clone.style.padding = `${options.paddingPx}px`;
  }

  if (options?.enforceRtlFont) {
    clone.style.fontFamily = "'Vazirmatn', sans-serif";
    clone.style.direction = 'rtl';
    clone.querySelectorAll('*').forEach((node) => {
      const htmlEl = node as HTMLElement;
      const cls = htmlEl.classList;
      const currentFont = htmlEl.style?.fontFamily || '';
      if (!currentFont.includes('monospace') && !cls?.contains('font-mono') && !cls?.contains('text-mono')) {
        htmlEl.style.fontFamily = "'Vazirmatn', sans-serif";
      }
      if (!cls?.contains('dir-ltr')) {
        htmlEl.style.direction = 'rtl';
      }
    });
  }

  hostContainer.appendChild(clone);
  document.body.appendChild(hostContainer);

  const cleanup = () => {
    if (hostContainer.parentNode) {
      hostContainer.parentNode.removeChild(hostContainer);
    }
  };

  return { hostContainer, clone, cleanup };
};
