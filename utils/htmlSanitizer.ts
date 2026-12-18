const BLOCKED_TAGS = new Set([
  'script',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'meta',
  'link',
  'base',
  'form',
  'input',
  'textarea',
  'select',
  'button',
  'noscript'
]);

const BLOCKED_SVG_TAGS = new Set([
  ...BLOCKED_TAGS,
  'foreignobject',
  'style',
  'animate',
  'animatemotion',
  'animatetransform',
  'set'
]);

const URL_ATTRS = new Set([
  'href',
  'src',
  'xlink:href',
  'action',
  'formaction',
  'poster',
  'background'
]);

function isSafeUrl(raw: string, allowDataImage = false): boolean {
  const val = String(raw || '').trim();
  if (!val) return true;
  // Strip control chars and whitespace before checking protocol (prevents java\tscript: bypass)
  const compact = val.replace(/[\u0000-\u0020\u007f]+/g, '').toLowerCase();
  if (compact.startsWith('#') || compact.startsWith('/') || compact.startsWith('./') || compact.startsWith('../')) {
    return !compact.startsWith('//');
  }
  if (compact.startsWith('http://') || compact.startsWith('https://') || compact.startsWith('mailto:') || compact.startsWith('tel:')) {
    return true;
  }
  if (allowDataImage && /^data:image\/(png|jpe?g|gif|webp);base64,/i.test(compact)) {
    return true;
  }
  if (compact.startsWith('blob:')) {
    return true;
  }
  // Relative path without scheme (e.g. "uploads/file.png")
  if (!/^[a-z][a-z0-9+.-]*:/i.test(compact)) {
    return true;
  }
  return false;
}

function sanitizeInlineStyle(styleValue: string): string {
  const raw = String(styleValue || '');
  // Block CSS expression(), url(javascript:...), behavior:, and -moz-binding
  if (/expression\s*\(|javascript:|vbscript:|behavior\s*:|-moz-binding/i.test(raw)) {
    return raw
      .replace(/expression\s*\([^)]*\)/gi, '')
      .replace(/url\s*\(\s*['"]?\s*(javascript|vbscript|data:text\/html)[^)]*\)/gi, '')
      .replace(/behavior\s*:[^;]*/gi, '')
      .replace(/-moz-binding\s*:[^;]*/gi, '');
  }
  return raw;
}

function sanitizeElementTree(root: Element, blockedTags: Set<string>, allowStyleTag: boolean) {
  const all = Array.from(root.querySelectorAll('*'));
  for (const el of all) {
    const tag = el.tagName.toLowerCase();
    if (blockedTags.has(tag) || (!allowStyleTag && tag === 'style')) {
      el.remove();
      continue;
    }
    const attrs = Array.from(el.attributes);
    for (const attr of attrs) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on') || name === 'srcdoc' || name === 'formaction' || name === 'xmlns:xlink') {
        el.removeAttribute(attr.name);
        continue;
      }
      if (name === 'style') {
        el.setAttribute(attr.name, sanitizeInlineStyle(attr.value));
        continue;
      }
      if (URL_ATTRS.has(name)) {
        const allowImgData = tag === 'img' || tag === 'image';
        if (!isSafeUrl(attr.value, allowImgData)) {
          el.removeAttribute(attr.name);
        }
      }
    }
  }
}

function fallbackRegexStrip(html: string): string {
  return String(html || '')
    .replace(/<(script|iframe|object|embed|foreignobject|meta|link|base|form)[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|iframe|object|embed|foreignobject|meta|link|base|form)\b[^>]*\/?>/gi, '')
    .replace(/\s+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src|xlink:href)\s*=\s*(['"])\s*(?:javascript|vbscript|data:text\/html):[^'"]*\2/gi, '$1=$2#$2');
}

/**
 * Sanitizes rich letter/document HTML (preserving Quill formatting, RTL styles, tables, and safe images)
 * while stripping scripts, frames, forms, inline event handlers, and dangerous URL schemes.
 */
export function sanitizeRichHtml(html: string): string {
  if (!html || typeof html !== 'string') return '';
  if (typeof window === 'undefined' || typeof DOMParser === 'undefined') {
    return fallbackRegexStrip(html);
  }
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    sanitizeElementTree(doc.body, BLOCKED_TAGS, true);
    return doc.body.innerHTML;
  } catch {
    return fallbackRegexStrip(html);
  }
}

/**
 * Sanitizes SVG markup (for chat stickers and server-generated charts)
 * so untrusted markup cannot execute scripts inside Web, Android WebView, or Electron.
 */
export function sanitizeSvgPreview(svg: string): string {
  if (!svg || typeof svg !== 'string') return '';
  if (typeof window === 'undefined' || typeof DOMParser === 'undefined') {
    return fallbackRegexStrip(svg);
  }
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(svg, 'text/html');
    sanitizeElementTree(doc.body, BLOCKED_SVG_TAGS, false);
    return doc.body.innerHTML;
  } catch {
    return fallbackRegexStrip(svg);
  }
}
