/**
 * Professional Persian Official Letter Formatter & Sanitizer
 * Ensures clean typography, proper half-spaces (نیم‌فاصله), continuous justified paragraphs,
 * merged accidental line breaks, clean closing/signature alignment, and 1:1 WYSIWYG parity
 * across Editor, Saved Preview, Browser Print, PDF, and Word (.docx) exports.
 */

export interface SmartFormatOptions {
  lineHeight?: string;
  paragraphGap?: string;
  justifyBody?: boolean;
  fixPersianTypography?: boolean;
  mergeBrokenLines?: boolean;
  alignClosingLeft?: boolean;
}

const UNSAFE_BLOCK_STYLE_RE =
  /\b(?:width|min-width|max-width|padding(?:-(?:top|right|bottom|left))?|margin-(?:left|right)|white-space|word-break|overflow-wrap|float|position|left|right|top|bottom)\s*:[^;]+;?/gi;

const WHITE_BG_STYLE_RE =
  /\bbackground(?:-color)?\s*:\s*(?:#fff(?:fff)?|white|rgb\(\s*255\s*,\s*255\s*,\s*255\s*\)|rgba\(\s*255\s*,\s*255\s*,\s*255\s*,[^)]+\)|transparent)\s*;?/gi;

const HEADER_OR_SALUTATION_START_RE =
  /^(?:بسمه\s*تعالی|باسمه\s*تعالی|به\s*نام\s*خدا|ریاست\s*محترم|مدیریت\s*محترم|مدیر\s*عامل\s*محترم|معاونت\s*محترم|سرپرست\s*محترم|جناب\s*آقای|سرکار\s*خانم|همکاران\s*محترم|اعضای\s*محترم|شرکت\s*محترم|بانک\s*محترم|اداره\s*محترم|سازمان\s*محترم|موضوع\s*:?|پیرو\s*:?|عطف\s*:?|بازگشت\s*به\s*:?|به\s*:|از\s*:|شماره\s*:|تاریخ\s*:|پیوست\s*:|با\s*سلام|سلام\s*علیکم|باسلام|با\s*احترام|احتراماً|احتراما)/i;

const CLOSING_START_RE =
  /^(?:با\s*سپاس|با\s*تشکر|با\s*احترام|با\s*تقدیم\s*احترام|با\s*تجدید\s*احترام|با\s*کمال\s*احترام|با\s*سپاس\s*فراوان|با\s*تشکر\s*فراوان|با\s*ارادت|ارادتمند|و\s*من\s*الله\s*التوفیق|ومن\s*الله\s*التوفیق|موفق\s*و\s*موید\s*باشید|سپاسگزارم|متشکرم)/i;

const SENTENCE_END_RE = /[.؟?!:؛…]$/;
const LIST_ITEM_START_RE = /^(?:[\d۰-۹]+[\.\-\)‌\s]|[-•*▪●]\s|[الفبپتثجچحخدذرزژسشصضطظعغفقکگلمنوهی][\)\-]\s)/;
const PARAGRAPH_STARTER_RE =
  /^(?:احتراماً|احتراما|بدین\s*‌?وسیله|بدینوسیله|بدیهی\s*است|پیشاپیش|خواهشمند\s*است|لذا|بنابراین|شایان\s*ذکر\s*است|خاطرنشان\s*می‌?گردد|لازم\s*به\s*ذکر\s*است|مراتب\s*جهت|در\s*پایان|در\s*خاتمه|ضمن\s*تقدیر|مزید\s*امتنان|با\s*عنایت\s*به|با\s*توجه\s*به|پیرو\s*مذاکرات|عطف\s*به|بازگشت\s*به)/;

/**
 * Normalize Arabic characters to standard Persian, fix Persian half-spaces (نیم‌فاصله),
 * and normalize punctuation spacing without breaking numbers, decimals, dates, or URLs.
 */
export function formatPersianOfficialText(input: string): string {
  if (!input) return "";
  let text = String(input);

  // Convert non-breaking spaces and tabs into normal single spaces
  text = text.replace(/[\u00a0\u2007\u202f\t]+/g, " ");

  // Convert Arabic Yeh, Kaf, and Teh Marbuta to standard Persian
  text = text
    .replace(/\u064a/g, "\u06cc") // ي -> ی
    .replace(/\u0643/g, "\u06a9") // ك -> ک
    .replace(/\u06c0/g, "\u0647\u200c\u06cc") // ۀ -> ه‌ی
    .replace(/\u0629/g, "\u0647"); // ة -> ه

  // Collapse repeated ZWNJ and stray spaces around ZWNJ
  text = text.replace(/\u200c{2,}/g, "\u200c");
  text = text.replace(/ +\u200c|\u200c +/g, "\u200c");

  // Fix common Persian half-spaces (می‌ / نمی‌ + verb, ...‌ها plural, ...‌تر / ...‌ترین)
  text = text.replace(/(^|[\s(«"'\u200c])(ن?می)\s+([\u0600-\u06FF]{2,})/g, "$1$2\u200c$3");
  text = text.replace(/([\u0600-\u06FF]{2,})\s+(ها(?:ی|یی|یم|یت|یش|یمان|یتان|یشان)?)(?=$|[\s،؛.؟!)\"»])/g, "$1\u200c$2");
  text = text.replace(/([\u0600-\u06FF]{2,})\s+(تر(?:ین)?)(?=$|[\s،؛.؟!)\"»])/g, "$1\u200c$2");

  // Common official letter spelling refinements
  text = text.replace(/(^|[\s])احتراما([،,\s]|$)/g, "$1احتراماً$2");

  // Normalize comma/semicolon/question/exclamation spacing (keep decimal points & URLs untouched)
  text = text
    .replace(/ +([،؛؟!])/g, "$1")
    .replace(/ +(\.)(?=$|[\s\u0600-\u06FF])/g, "$1")
    .replace(/([،؛؟!])([\u0600-\u06FFA-Za-z0-9۰-۹])/g, "$1 $2")
    .replace(/(\.)([\u0600-\u06FF])/g, "$1 $2")
    .replace(/ +(:)(?!\/\/)/g, "$1")
    .replace(/(:)(?!\/\/)([\u0600-\u06FF])/g, "$1 $2")
    .replace(/\(\s+/g, "(")
    .replace(/\s+\)/g, ")")
    .replace(/«\s+/g, "«")
    .replace(/\s+»/g, "»");

  // Collapse multiple spaces
  text = text.replace(/ {2,}/g, " ");
  return text;
}

/**
 * Convert plain text containing newlines into clean `<p>` blocks when no block HTML tags exist,
 * so plain-text templates and snippets never lose line breaks when loaded into Quill or View/Print.
 */
export function ensureHtmlBlocksFromContent(rawContent: string): string {
  if (!rawContent || typeof rawContent !== "string") return "";
  const trimmed = rawContent.trim();
  if (!trimmed) return "";
  if (/<(?:p|div|table|ul|ol|blockquote|h[1-6]|pre|article|section)\b/i.test(trimmed)) {
    return rawContent;
  }
  const normalizedBreaks = rawContent.replace(/<br\s*\/?>/gi, "\n");
  const lines = normalizedBreaks.split(/\r?\n/);
  return lines
    .map((line) => {
      const clean = line.trim();
      return clean ? `<p>${line.replace(/^\s+|\s+$/g, "")}</p>` : "<p><br /></p>";
    })
    .join("");
}

/**
 * Convert inline `font-weight: bold|bolder|600..900` on `<p>`, `<div>`, `<li>`, `<span>`, etc.
 * into explicit `<strong>` tags without corrupting nested `<span>` elements.
 */
export function promoteInlineFontWeightToStrong(html: string): string {
  if (!html || typeof html !== "string") return "";

  if (typeof DOMParser !== "undefined") {
    try {
      const doc = new DOMParser().parseFromString(`<div id="__sec_bold__">${html}</div>`, "text/html");
      const root = doc.getElementById("__sec_bold__");
      if (root) {
        const candidates = Array.from(root.querySelectorAll("span, p, div, li, h1, h2, h3, h4, h5, h6, td, th")).reverse() as HTMLElement[];
        for (const el of candidates) {
          const inlineWeight = String(el.style?.fontWeight || "").trim().toLowerCase();
          const numWeight = parseInt(inlineWeight, 10);
          const isBold =
            inlineWeight === "bold" ||
            inlineWeight === "bolder" ||
            (!Number.isNaN(numWeight) && numWeight >= 600);
          if (!isBold) continue;

          const plain = (el.textContent || "").trim();
          if (!plain) continue;

          // Keep font-weight cleaned on <span> once promoted to <strong> so Quill doesn't strip/duplicate
          if (el.tagName.toLowerCase() === "span") {
            el.style.removeProperty("font-weight");
            if (!el.getAttribute("style")?.trim()) {
              el.removeAttribute("style");
            }
          }

          if (el.closest("strong, b")) continue;

          const childEls = Array.from(el.childNodes).filter(
            (n) => !(n.nodeType === Node.TEXT_NODE && !(n.nodeValue || "").trim()),
          );
          if (
            childEls.length === 1 &&
            childEls[0].nodeType === Node.ELEMENT_NODE &&
            /^(?:STRONG|B)$/i.test((childEls[0] as HTMLElement).tagName)
          ) {
            continue;
          }

          const strong = doc.createElement("strong");
          while (el.firstChild) {
            strong.appendChild(el.firstChild);
          }
          el.appendChild(strong);
        }
        return root.innerHTML;
      }
    } catch {
      // Fallback to non-nested iterative regex below
    }
  }

  let out = html;
  for (let pass = 0; pass < 6; pass++) {
    const prev = out;
    out = out.replace(
      /<span\b([^>]*\bstyle=(["'])[^"']*?\bfont-weight\s*:\s*(?:bold|bolder|[6-9]00)\b[^"']*?\2[^>]*)>((?:(?!<span\b)[\s\S])*?)<\/span>/gi,
      (_full, attrs: string, _q: string, inner: string) => {
        const cleanedAttrs = attrs.replace(/\bstyle=(["'])([\s\S]*?)\1/i, (_m, sq, sVal: string) => {
          const nextStyle = sVal
            .replace(/\bfont-weight\s*:\s*[^;]+;?/gi, "")
            .replace(/;\s*;/g, ";")
            .replace(/^;\s*|;\s*$/g, "")
            .trim();
          return nextStyle ? `style=${sq}${nextStyle}${sq}` : "";
        });
        if (!inner || !inner.replace(/<[^>]*>/g, "").trim()) return `<span${cleanedAttrs}>${inner}</span>`;
        if (/^\s*<(?:strong|b)\b[\s\S]*<\/(?:strong|b)>\s*$/i.test(inner)) {
          return `<span${cleanedAttrs}>${inner}</span>`;
        }
        return `<span${cleanedAttrs}><strong>${inner}</strong></span>`;
      },
    );
    if (out === prev) break;
  }

  // Promote leaf <p> or <div> blocks with style="...font-weight: bold..."
  out = out.replace(
    /<(p|div)\b([^>]*\bstyle=(["'])[^"']*?\bfont-weight\s*:\s*(?:bold|bolder|[6-9]00)\b[^"']*?\3[^>]*)>((?:(?!<(?:p|div|table|ul|ol)\b)[\s\S])*)<\/\1>/gi,
    (_full, tag: string, attrs: string, _q: string, inner: string) => {
      const plain = inner.replace(/<[^>]*>/g, "").trim();
      if (!plain || /^<br\s*\/?>$/i.test(inner.trim())) return `<${tag}${attrs}>${inner}</${tag}>`;
      if (/^\s*<(?:strong|b)\b[\s\S]*<\/(?:strong|b)>\s*$/i.test(inner)) {
        return `<${tag}${attrs}>${inner}</${tag}>`;
      }
      return `<${tag}${attrs}><strong>${inner}</strong></${tag}>`;
    },
  );

  return out;
}

/**
 * Strip broken external inline layout styles (width, padding, margin-left/right, white-space,
 * text-indent, white background fills) from text blocks while preserving <img>, <table>,
 * highlight colors on <span>, and signature block classes.
 * Also promotes `.ql-align-{left,center,right,justify}` classes into inline `text-align` styles
 * so Quill's `attributors/style/align` never loses template/letter alignment.
 */
export function stripUnsafeBlockInlineStyles(html: string): string {
  if (!html || typeof html !== "string") return "";

  const withBlocks = ensureHtmlBlocksFromContent(html);
  const withStrong = promoteInlineFontWeightToStrong(withBlocks);

  return withStrong.replace(
    /<(p|div|li|h[1-6]|span|section|article|blockquote)\b([^>]*)>/gi,
    (_full, tag: string, rawAttrs: string) => {
      const isSignatureBlock =
        /\bql-signature-block\b/i.test(rawAttrs) ||
        /\bdata-signature-block\s*=\s*["']true["']/i.test(rawAttrs);

      let detectedAlignClass = "";
      const alignClassMatch = rawAttrs.match(/\bql-align-(left|center|right|justify)\b/i);
      if (alignClassMatch) {
        detectedAlignClass = alignClassMatch[1].toLowerCase();
      }

      // Remove Word/Office Mso classes while preserving ql-signature-block and Quill classes
      let nextAttrs = rawAttrs.replace(/\bclass=(["'])([\s\S]*?)\1/gi, (_m, q, cls: string) => {
        const classes = cls
          .split(/\s+/)
          .filter((c) => c && !/^Mso/i.test(c));
        if (detectedAlignClass === "left" && !classes.includes("ql-signature-block") && /^(?:p|div)$/i.test(tag)) {
          classes.push("ql-signature-block");
        }
        const cleanedCls = classes.join(" ").trim();
        return cleanedCls ? `class=${q}${cleanedCls}${q}` : "";
      });

      if (!isSignatureBlock) {
        nextAttrs = nextAttrs.replace(/\bstyle=(["'])([\s\S]*?)\1/gi, (_m, q, styleStr: string) => {
          const isSpan = tag.toLowerCase() === "span";
          let cleanedStyle = styleStr
            .replace(UNSAFE_BLOCK_STYLE_RE, "")
            .replace(/\btext-indent\s*:\s*-[^;]+;?/gi, "")
            .replace(WHITE_BG_STYLE_RE, "");
          if (!isSpan) {
            cleanedStyle = cleanedStyle.replace(/\bbackground(?:-color)?\s*:[^;]+;?/gi, "");
          }
          cleanedStyle = cleanedStyle
            .replace(/;\s*;/g, ";")
            .replace(/^;\s*|;\s*$/g, "")
            .trim();
          return cleanedStyle ? `style=${q}${cleanedStyle}${q}` : "";
        });
      }

      if (detectedAlignClass && /^(?:p|div|li|h[1-6])$/i.test(tag)) {
        const styleMatch = nextAttrs.match(/\bstyle=(["'])([\s\S]*?)\1/i);
        const existingStyle = styleMatch ? styleMatch[2] : "";
        if (!/text-align\s*:/i.test(existingStyle)) {
          const extra = `text-align: ${detectedAlignClass};`;
          if (styleMatch) {
            const merged = `${existingStyle.trim().replace(/;?$/, ";")} ${extra}`.trim();
            nextAttrs = nextAttrs.replace(/\bstyle=(["'])([\s\S]*?)\1/i, `style="${merged}"`);
          } else {
            nextAttrs = `${nextAttrs} style="${extra}"`;
          }
        }
      }

      return `<${tag}${nextAttrs}>`;
    },
  );
}

/**
 * Sanitize HTML pasted from Word, Telegram, WhatsApp, PDFs, or websites before entering Quill.
 */
export function cleanPastedHtmlForSecretariat(rawHtml: string): string {
  if (!rawHtml || typeof rawHtml !== "string") return "";

  let html = rawHtml
    // Remove Word comments / XML / style / meta blocks
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(?:style|script|meta|link|xml|o:p)[^>]*>[\s\S]*?<\/(?:style|script|xml|o:p)>/gi, "")
    .replace(/<\/?(?:o:p|w:[^>]+|m:[^>]+)>/gi, "")
    // Convert non-standard figure spaces to regular space while keeping intentional nbsp indents
    .replace(/[\u2007\u202f]/g, " ");

  html = stripUnsafeBlockInlineStyles(html);

  // Strip stray editor outlines on images
  html = html.replace(/<img\b([^>]*)>/gi, (_full, attrs: string) => {
    const cleanedAttrs = attrs.replace(/style=(["'])([\s\S]*?)\1/gi, (_m, q, styleStr: string) => {
      const cleanedStyle = styleStr
        .replace(/outline[^;]*;?/gi, "")
        .replace(/border[^;]*dashed[^;]*(?:#9333ea|rgb\(\s*147\s*,\s*51\s*,\s*234\s*\)|purple)[^;]*;?/gi, "")
        .trim();
      return cleanedStyle ? `style=${q}${cleanedStyle}${q}` : "";
    });
    return `<img${cleanedAttrs}>`;
  });

  return html;
}

const getCleanPlainText = (el: Node): string =>
  (el.textContent || "")
    .replace(/[\u00a0\u2007\u202f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const normalizeElementTextNodes = (el: HTMLElement, fixPersianTypography: boolean) => {
  const doc = el.ownerDocument;
  if (!doc) return;
  const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  let cur = walker.nextNode();
  while (cur) {
    nodes.push(cur as Text);
    cur = walker.nextNode();
  }
  nodes.forEach((tn, idx) => {
    const raw = tn.nodeValue || "";
    let leadIndent = "";
    let body = raw;
    if (idx === 0) {
      const m = raw.match(/^([ \u00a0]{2,})/);
      if (m) {
        leadIndent = "\u00a0".repeat(m[1].length);
        body = raw.slice(m[1].length);
      }
    }
    let val = fixPersianTypography
      ? formatPersianOfficialText(body)
      : body.replace(/[\u00a0\u2007\u202f]/g, " ").replace(/ {2,}/g, " ");
    if (idx === 0 && !leadIndent) val = val.replace(/^ +/, "");
    if (idx === nodes.length - 1) val = val.replace(/ +$/, "");
    tn.nodeValue = leadIndent + val;
  });
};

const isProtectedStructuralBlock = (el: HTMLElement): boolean => {
  const tag = el.tagName.toLowerCase();
  if (tag === "table" || tag === "ul" || tag === "ol" || tag === "hr" || tag === "blockquote") {
    return true;
  }
  if (/^h[1-6]$/.test(tag)) return true;
  if (el.querySelector("table, img, ul, ol, hr")) return true;
  return false;
};

const isHeaderOrSalutation = (plain: string): boolean => {
  if (!plain) return false;
  if (HEADER_OR_SALUTATION_START_RE.test(plain) && plain.length <= 110) return true;
  return false;
};

const isClosingLine = (plain: string): boolean => {
  if (!plain) return false;
  return CLOSING_START_RE.test(plain) && plain.length <= 70;
};

const isOrphanLeadInWord = (plain: string): boolean => {
  const words = plain.split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > 2) return false;
  if (SENTENCE_END_RE.test(plain)) return false;
  if (isHeaderOrSalutation(plain) || isClosingLine(plain)) return false;
  // Orphan lead-in words like "بدیهی", "پیشاپیش", "لذا", "بنابراین", "احتراماً", "با"
  return /^(?:بدیهی|پیشاپیش|لذا|بنابراین|احتراماً|احتراما|با|ضمن|خواهشمند|مراتب|لازم|شایان|در|از|به)$/i.test(
    words[0].replace(/[،,]/g, ""),
  );
};

interface BlockEntry {
  el: HTMLElement;
  plain: string;
  protected: boolean;
  isEmpty: boolean;
  isClosingZone: boolean;
}

/**
 * Full intelligent Persian Official Letter Formatter:
 * 1. Strips unsafe pasted layout styles (widths, paddings, margins, Mso classes)
 * 2. Splits or unwraps internal soft `<br>` breaks inside text paragraphs
 * 3. Merges accidentally broken mid-sentence lines and orphaned lead-in words
 *    (e.g. "بدیهی" + "است...", "پیشاپیش" + "از حسن توجه...", "با" + "سپاس")
 *    while preserving headers, salutations, lines below recipient header, lists, tables, and images
 * 4. Normalizes Persian half-spaces, Arabic chars, and punctuation spacing
 * 5. Detects closing/signature zone and stacks it centered with clean left-margin offset (`ql-signature-block`)
 * 6. Justifies official body paragraphs (text-align: justify) with uniform line-height & paragraph gap
 */
export function smartFormatLetterHtml(
  rawHtml: string,
  options: SmartFormatOptions = {},
): string {
  const {
    lineHeight = "1.9",
    paragraphGap = "10px",
    justifyBody = true,
    fixPersianTypography = true,
    mergeBrokenLines = true,
    alignClosingLeft = true,
  } = options;

  if (!rawHtml || !rawHtml.trim()) return "";

  const cleaned = cleanPastedHtmlForSecretariat(rawHtml);

  // Fallback for non-DOM environments
  if (typeof DOMParser === "undefined") {
    return cleaned;
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(`<div id="__sec_root__">${cleaned}</div>`, "text/html");
  const root = doc.getElementById("__sec_root__");
  if (!root) return cleaned;

  // Step 1: Flatten top-level wrapper divs that only contain block children
  const flattenWrappers = (container: HTMLElement) => {
    let changed = true;
    let guard = 0;
    while (changed && guard < 6) {
      changed = false;
      guard++;
      const children = Array.from(container.children) as HTMLElement[];
      for (const child of children) {
        const tag = child.tagName.toLowerCase();
        if (
          (tag === "div" || tag === "section" || tag === "article") &&
          !child.querySelector("table, img") &&
          Array.from(child.children).some((c) =>
            /^(?:p|div|h[1-6]|ul|ol|table|blockquote)$/i.test(c.tagName),
          )
        ) {
          while (child.firstChild) {
            container.insertBefore(child.firstChild, child);
          }
          child.remove();
          changed = true;
        }
      }
    }
  };
  flattenWrappers(root);

  // Wrap stray top-level text nodes into <p>
  Array.from(root.childNodes).forEach((node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const txt = (node.nodeValue || "").trim();
      if (txt) {
        const p = doc.createElement("p");
        p.textContent = txt;
        root.replaceChild(p, node);
      } else {
        root.removeChild(node);
      }
    }
  });

  // Step 2: Expand blocks containing <br> into separate candidate lines so mid-sentence <br> wraps can be analyzed cleanly
  const rawBlocks: HTMLElement[] = [];
  Array.from(root.children).forEach((child) => {
    const el = child as HTMLElement;
    if (isProtectedStructuralBlock(el)) {
      rawBlocks.push(el);
      return;
    }

    const isBoldBlock = /^(?:bold|bolder|[789]00)$/i.test((el.style?.fontWeight || "").trim());

    const brs = el.querySelectorAll("br");
    if (brs.length > 0 && getCleanPlainText(el).length > 0) {
      // Split innerHTML by <br> into individual <p> segments
      const parts = el.innerHTML.split(/<br\s*\/?>/gi);
      const nonEmptyParts = parts.filter((part) => part.replace(/<[^>]*>/g, "").trim().length > 0);
      if (nonEmptyParts.length > 1) {
        nonEmptyParts.forEach((partHtml) => {
          const p = doc.createElement("p");
          const trimmed = partHtml.trim();
          p.innerHTML = isBoldBlock && !/^<(?:strong|b)\b/i.test(trimmed) ? `<strong>${trimmed}</strong>` : trimmed;
          rawBlocks.push(p);
        });
        return;
      }
      // Single text segment with trailing <br>
      brs.forEach((b) => b.remove());
    }

    // Normalize plain <div> text blocks to <p> for consistent Quill & Word handling
    if (el.tagName.toLowerCase() === "div") {
      const p = doc.createElement("p");
      const trimmed = el.innerHTML.trim();
      p.innerHTML = isBoldBlock && !/^<(?:strong|b)\b/i.test(trimmed) ? `<strong>${trimmed}</strong>` : el.innerHTML;
      const existingAlign = el.style?.textAlign;
      if (existingAlign) p.style.textAlign = existingAlign;
      if (el.classList.contains("ql-signature-block")) p.classList.add("ql-signature-block");
      rawBlocks.push(p);
    } else {
      if (isBoldBlock && !/^\s*<(?:strong|b)\b[\s\S]*<\/(?:strong|b)>\s*$/i.test(el.innerHTML)) {
        el.innerHTML = `<strong>${el.innerHTML}</strong>`;
      }
      rawBlocks.push(el);
    }
  });

  // Step 3: Normalize text nodes inside each candidate block and build metadata
  const entries: BlockEntry[] = [];
  for (const el of rawBlocks) {
    const isProt = isProtectedStructuralBlock(el);
    if (!isProt) {
      normalizeElementTextNodes(el, fixPersianTypography);
    }
    const plain = getCleanPlainText(el);
    const isEmpty = !isProt && plain.length === 0;
    if (isEmpty) continue; // drop excessive empty spacer paragraphs; paragraphGap handles clean spacing
    const alreadySigBlock =
      el.classList.contains("ql-signature-block") ||
      el.getAttribute("data-signature-block") === "true";
    entries.push({
      el,
      plain,
      protected: isProt,
      isEmpty: false,
      isClosingZone: alreadySigBlock,
    });
  }

  if (entries.length === 0) return "";

  // Step 4: Merge broken closing fragments first (e.g., "با" + "سپاس" -> "با سپاس")
  const mergedStep1: BlockEntry[] = [];
  for (let i = 0; i < entries.length; i++) {
    const cur = entries[i];
    const next = entries[i + 1];
    if (
      mergeBrokenLines &&
      !cur.protected &&
      next &&
      !next.protected &&
      cur.plain === "با" &&
      /^(?:سپاس|تشکر|احترام|تقدیم|تجدید|کمال|ارادت)/.test(next.plain)
    ) {
      const combined = doc.createElement("p");
      combined.innerHTML = `${cur.el.innerHTML.trim()} ${next.el.innerHTML.trim()}`;
      normalizeElementTextNodes(combined, fixPersianTypography);
      mergedStep1.push({
        el: combined,
        plain: getCleanPlainText(combined),
        protected: false,
        isEmpty: false,
        isClosingZone: true,
      });
      i++; // consumed next
      continue;
    }
    mergedStep1.push(cur);
  }

  // Step 5: Identify closing/signature zone near the end of the letter
  let closingStartIdx = -1;
  const searchStart = Math.max(1, mergedStep1.length - 6);
  for (let i = searchStart; i < mergedStep1.length; i++) {
    if (!mergedStep1[i].protected && (mergedStep1[i].isClosingZone || isClosingLine(mergedStep1[i].plain))) {
      closingStartIdx = i;
      break;
    }
  }
  if (closingStartIdx !== -1) {
    for (let i = closingStartIdx; i < mergedStep1.length; i++) {
      // Only mark short trailing lines (<= 75 chars) as part of the closing/signature block
      if (!mergedStep1[i].protected && mergedStep1[i].plain.length <= 75) {
        mergedStep1[i].isClosingZone = true;
      } else {
        break;
      }
    }
  }

  // Step 6: Merge accidentally broken mid-sentence lines inside body paragraphs
  // NEVER merge top header/recipient/salutation lines (first 5 header/addressee lines before body) or short standalone lines
  let bodyHasStarted = false;
  const finalEntries: BlockEntry[] = [];
  for (let i = 0; i < mergedStep1.length; i++) {
    const cur = mergedStep1[i];
    if (
      !mergeBrokenLines ||
      finalEntries.length === 0 ||
      cur.protected ||
      cur.isClosingZone
    ) {
      if (cur.plain.length >= 90 || PARAGRAPH_STARTER_RE.test(cur.plain)) {
        bodyHasStarted = true;
      }
      finalEntries.push(cur);
      continue;
    }

    const prev = finalEntries[finalEntries.length - 1];
    const canMergeWithPrev = (() => {
      if (prev.protected || prev.isClosingZone) return false;
      if (isHeaderOrSalutation(prev.plain) || isHeaderOrSalutation(cur.plain)) return false;
      if (isClosingLine(prev.plain) || isClosingLine(cur.plain)) return false;
      if (LIST_ITEM_START_RE.test(prev.plain) || LIST_ITEM_START_RE.test(cur.plain)) return false;

      // Protect all short top header / recipient / sub-department lines before the main body paragraph begins
      if (!bodyHasStarted && finalEntries.length <= 5 && prev.plain.length < 95) return false;

      // Case A: Previous line is an orphaned lead-in word (e.g. "بدیهی", "پیشاپیش", "لذا")
      if (isOrphanLeadInWord(prev.plain)) return true;

      // Case B: Previous line is a long wrapped line (>= 75 chars) that clearly did NOT end a sentence
      // and current line does NOT start a new official paragraph opener
      if (
        prev.plain.length >= 75 &&
        !SENTENCE_END_RE.test(prev.plain) &&
        !PARAGRAPH_STARTER_RE.test(cur.plain)
      ) {
        return true;
      }

      return false;
    })();

    if (cur.plain.length >= 90 || PARAGRAPH_STARTER_RE.test(cur.plain)) {
      bodyHasStarted = true;
    }

    if (canMergeWithPrev) {
      const prevHtml = prev.el.innerHTML.trim();
      const curHtml = cur.el.innerHTML.trim();
      prev.el.innerHTML = `${prevHtml} ${curHtml}`;
      normalizeElementTextNodes(prev.el, fixPersianTypography);
      prev.plain = getCleanPlainText(prev.el);
    } else {
      finalEntries.push(cur);
    }
  }

  // Step 7: Apply clean, consistent official typography & alignment rules
  const outputHtmlParts: string[] = [];
  finalEntries.forEach((entry, idx) => {
    const { el, plain, protected: isProt, isClosingZone } = entry;

    if (isProt) {
      outputHtmlParts.push(el.outerHTML);
      return;
    }

    // Clear stale Quill alignment classes so inline style is the single canonical source of truth
    el.classList.remove("ql-align-justify", "ql-align-left", "ql-align-center", "ql-align-right");
    el.style.removeProperty("width");
    el.style.removeProperty("max-width");
    el.style.removeProperty("min-width");
    el.style.removeProperty("margin-left");
    el.style.removeProperty("margin-right");
    el.style.removeProperty("padding-left");
    el.style.removeProperty("padding-right");
    el.style.removeProperty("white-space");

    el.style.lineHeight = lineHeight;

    if (isClosingZone && alignClosingLeft) {
      el.classList.add("ql-signature-block");
      el.setAttribute("data-signature-block", "true");
      el.style.textAlign = "left";
      el.style.marginBottom = idx === finalEntries.length - 1 ? "0px" : "4px";
      const isFirstClosing = idx > 0 && !finalEntries[idx - 1].isClosingZone;
      if (isFirstClosing) {
        // Add clean visual breathing room before closing block
        outputHtmlParts.push(`<p style="line-height: ${lineHeight}; margin-bottom: 4px;"><br></p>`);
      }
      outputHtmlParts.push(el.outerHTML);
      return;
    }

    el.classList.remove("ql-signature-block");
    el.removeAttribute("data-signature-block");

    const isHeader = isHeaderOrSalutation(plain) || (idx <= 1 && plain.length <= 65 && !SENTENCE_END_RE.test(plain));

    if (isHeader) {
      // Keep salutations and addressee headers right-aligned with tidy spacing
      el.style.textAlign = "right";
      el.style.marginBottom = idx === 0 && finalEntries[1] && isHeaderOrSalutation(finalEntries[1].plain) ? "4px" : paragraphGap;
    } else if (justifyBody && plain.length > 24 && !LIST_ITEM_START_RE.test(plain)) {
      el.style.textAlign = "justify";
      (el.style as any).textJustify = "inter-word";
      el.style.textAlignLast = "right";
      el.style.marginBottom = paragraphGap;
    } else {
      el.style.textAlign = "right";
      el.style.marginBottom = paragraphGap;
    }

    outputHtmlParts.push(el.outerHTML);
  });

  return outputHtmlParts.join("");
}

/**
 * Generate a clean, stacked & left-offset official closing & signature block (no manual spacebar hacks).
 */
export function buildOfficialSignatureBlockHtml(
  companyName?: string,
  signerName?: string,
  signerTitle?: string,
  closingPhrase = "با سپاس و احترام",
): string {
  const safeClosing = closingPhrase.trim() || "با سپاس و احترام";
  const lines: string[] = [
    `<p class="ql-signature-block" data-signature-block="true" style="text-align: left; line-height: 1.9; margin-bottom: 4px;"><strong>${safeClosing}</strong></p>`,
  ];
  if (companyName && companyName.trim()) {
    lines.push(
      `<p class="ql-signature-block" data-signature-block="true" style="text-align: left; line-height: 1.9; margin-bottom: 4px;"><strong>${companyName.trim()}</strong></p>`,
    );
  }
  if (signerName && signerName.trim()) {
    lines.push(
      `<p class="ql-signature-block" data-signature-block="true" style="text-align: left; line-height: 1.9; margin-bottom: 4px;"><strong>${signerName.trim()}</strong></p>`,
    );
  }
  if (signerTitle && signerTitle.trim()) {
    lines.push(
      `<p class="ql-signature-block" data-signature-block="true" style="text-align: left; line-height: 1.9; margin-bottom: 0px;">${signerTitle.trim()}</p>`,
    );
  }
  return `<p style="line-height: 1.9; margin-bottom: 4px;"><br></p>${lines.join("")}`;
}
