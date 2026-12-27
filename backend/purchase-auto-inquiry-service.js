/**
 * Autonomous AI Purchase Inquiry & Real Website Phone Extraction Service
 *
 * Responsibilities:
 * 1. When a Purchase Request is created (or retried manually), discovers REAL B2B / specialized
 *    Iranian suppliers (excluding generic consumer marketplaces like Digikala/Torob/Emalls by default).
 * 2. Actively crawls each discovered supplier's real website + contact page (with strict SSRF
 *    protection and tight timeouts) to extract verified mobile / WhatsApp / landline numbers.
 * 3. Automatically queues personalized RFQ messages through the isolated Purchasing WhatsApp line
 *    (strictly respecting anti-ban delays, quotas, Kill Switch, Dry-Run, Allowlist, business hours).
 * 4. National Internet ("نت ملی") Circuit Breaker & Zero-Crash Isolation:
 *    If international internet (Gemini API / WhatsApp) is unreachable, trips a temporary circuit
 *    breaker and degrades gracefully so the ERP never crashes, blocks, or throws errors.
 */

import dns from 'dns';
import net from 'net';
import crypto from 'crypto';

const dnsPromises = dns.promises;

// Generic consumer aggregators / social platforms excluded when prioritizing real direct suppliers
const AGGREGATOR_AND_SOCIAL_DOMAINS = new Set([
    'digikala.com',
    'torob.com',
    'emalls.ir',
    'basalam.com',
    'divar.ir',
    'sheypoor.com',
    'snappshop.ir',
    'snapp.ir',
    'technolife.ir',
    'timcheh.com',
    'esam.ir',
    'khanoumi.com',
    'banimode.com',
    'okala.com',
    'aparat.com',
    'namasha.com',
    'wikipedia.org',
    'wikimedia.org',
    'instagram.com',
    'facebook.com',
    'twitter.com',
    'x.com',
    'linkedin.com',
    'youtube.com',
    'youtu.be',
    't.me',
    'telegram.me',
    'pinterest.com',
    'reddit.com',
    'quora.com',
    'google.com',
    'google.ir',
    'bing.com',
    'yahoo.com',
    'amazon.com',
    'alibaba.com',
    'aliexpress.com'
]);

// --- National Internet Circuit Breaker State ---
const CIRCUIT_BREAKER_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes cooldown after international net failure
const MAX_CONCURRENT_AUTO_INQUIRIES = 2;
const HARD_INQUIRY_TIMEOUT_MS = 50000;
const GEMINI_SEARCH_TIMEOUT_MS = 18000;
const WEBSITE_FETCH_TIMEOUT_MS = 6000;
const MAX_HTML_BYTES = 500 * 1024;
const MAX_CRAWL_SITES = 8;
const MAX_CONCURRENT_CRAWLS = 3;

const networkCircuit = {
    openUntil: 0,
    consecutiveFailures: 0,
    lastFailureAt: null,
    lastFailureReason: '',
    lastSuccessAt: null
};

const activeInquiryRequestIds = new Set();

function toEnglishDigits(str) {
    if (!str) return '';
    return String(str)
        .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
        .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
}

export function isNetworkOrNationalInternetError(err) {
    if (!err) return false;
    const parts = [
        err.code,
        err.name,
        err.message,
        err.cause?.code,
        err.cause?.message,
        String(err)
    ]
        .filter(Boolean)
        .join(' ')
        .toUpperCase();

    return (
        parts.includes('AI_NETWORK_TIMEOUT') ||
        parts.includes('ETIMEDOUT') ||
        parts.includes('ECONNREFUSED') ||
        parts.includes('ECONNRESET') ||
        parts.includes('ENOTFOUND') ||
        parts.includes('EAI_AGAIN') ||
        parts.includes('EHOSTUNREACH') ||
        parts.includes('ENETUNREACH') ||
        parts.includes('EPIPE') ||
        parts.includes('UND_ERR_CONNECT_TIMEOUT') ||
        parts.includes('UND_ERR_SOCKET') ||
        parts.includes('UND_ERR_HEADERS_TIMEOUT') ||
        parts.includes('FETCH FAILED') ||
        parts.includes('SOCKET HANG UP') ||
        parts.includes('ABORT_ERR') ||
        parts.includes('ABORTERROR') ||
        parts.includes('NETWORK_ERROR') ||
        parts.includes('TLS') ||
        parts.includes('CERT_') ||
        parts.includes('ERR_PROXY_CONNECTION_FAILED') ||
        parts.includes('ERR_TUNNEL_CONNECTION_FAILED')
    );
}

export function getNationalInternetGuardStatus() {
    const now = Date.now();
    const isCircuitOpen = networkCircuit.openUntil > now;
    return {
        nationalInternetMode: isCircuitOpen,
        circuitOpen: isCircuitOpen,
        retryAfterSec: isCircuitOpen ? Math.ceil((networkCircuit.openUntil - now) / 1000) : 0,
        consecutiveFailures: networkCircuit.consecutiveFailures,
        lastFailureAt: networkCircuit.lastFailureAt,
        lastFailureReason: networkCircuit.lastFailureReason || null,
        lastSuccessAt: networkCircuit.lastSuccessAt,
        activeJobs: activeInquiryRequestIds.size
    };
}

function recordNetworkSuccess() {
    networkCircuit.openUntil = 0;
    networkCircuit.consecutiveFailures = 0;
    networkCircuit.lastFailureReason = '';
    networkCircuit.lastSuccessAt = new Date().toISOString();
}

function recordNetworkFailure(reason) {
    networkCircuit.consecutiveFailures += 1;
    networkCircuit.lastFailureAt = new Date().toISOString();
    networkCircuit.lastFailureReason = String(reason || 'عدم دسترسی به اینترنت بین‌الملل').slice(0, 240);
    networkCircuit.openUntil = Date.now() + CIRCUIT_BREAKER_COOLDOWN_MS;
}

export function resetNationalInternetCircuit() {
    networkCircuit.openUntil = 0;
    networkCircuit.consecutiveFailures = 0;
    networkCircuit.lastFailureReason = '';
}

// --- SSRF Protection Helpers ---
function isPrivateOrReservedIp(ip) {
    if (!ip || typeof ip !== 'string') return true;
    const cleanIp = ip.trim().toLowerCase();

    // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1
    if (cleanIp.startsWith('::ffff:')) {
        return isPrivateOrReservedIp(cleanIp.slice(7));
    }

    if (net.isIPv4(cleanIp)) {
        const octets = cleanIp.split('.').map((n) => parseInt(n, 10));
        if (octets.length !== 4 || octets.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
        const [a, b] = octets;
        if (a === 0) return true; // 0.0.0.0/8
        if (a === 10) return true; // 10.0.0.0/8
        if (a === 127) return true; // 127.0.0.0/8 loopback
        if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
        if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
        if (a === 192 && b === 168) return true; // 192.168.0.0/16
        if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
        if (a >= 224) return true; // Multicast & reserved
        return false;
    }

    if (net.isIPv6(cleanIp)) {
        if (cleanIp === '::1' || cleanIp === '::') return true;
        if (/^(fc|fd|fe8|fe9|fea|feb|ff)/i.test(cleanIp)) return true; // ULA, link-local, multicast
        return false;
    }

    return true;
}

async function assertSafePublicHttpUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') {
        throw new Error('INVALID_URL');
    }
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('UNSUPPORTED_SCHEME');
    }
    if (parsed.username || parsed.password) {
        throw new Error('CREDENTIALS_NOT_ALLOWED');
    }
    const host = parsed.hostname.toLowerCase();
    if (
        !host ||
        host === 'localhost' ||
        host.endsWith('.local') ||
        host.endsWith('.internal') ||
        host.endsWith('.localhost') ||
        !host.includes('.')
    ) {
        throw new Error('DISALLOWED_HOST');
    }

    if (net.isIP(host)) {
        if (isPrivateOrReservedIp(host)) throw new Error('PRIVATE_IP_BLOCKED');
        return parsed.toString();
    }

    const records = await Promise.race([
        dnsPromises.lookup(host, { all: true }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('DNS_TIMEOUT')), 3000))
    ]);

    if (!Array.isArray(records) || records.length === 0) {
        throw new Error('DNS_EMPTY');
    }
    for (const rec of records) {
        if (isPrivateOrReservedIp(rec.address)) {
            throw new Error('RESOLVED_PRIVATE_IP_BLOCKED');
        }
    }
    return parsed.toString();
}

export function extractBaseDomain(rawUrl) {
    try {
        const u = new URL(String(rawUrl || '').trim());
        const host = u.hostname.toLowerCase().replace(/^www\./, '');
        return host;
    } catch {
        return '';
    }
}

export function isAggregatorOrSocialUrl(rawUrl) {
    const host = extractBaseDomain(rawUrl);
    if (!host) return false;
    for (const blocked of AGGREGATOR_AND_SOCIAL_DOMAINS) {
        if (host === blocked || host.endsWith(`.${blocked}`)) {
            return true;
        }
    }
    return false;
}

// --- Safe Bounded HTTP Fetch with Manual SSRF-Validated Redirects ---
async function safeFetchPublicPage(startUrl, timeoutMs = WEBSITE_FETCH_TIMEOUT_MS) {
    let currentUrl = startUrl;
    const maxRedirects = 4;

    for (let hop = 0; hop <= maxRedirects; hop++) {
        const safeUrl = await assertSafePublicHttpUrl(currentUrl);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);

        try {
            const resp = await fetch(safeUrl, {
                method: 'GET',
                redirect: 'manual',
                signal: controller.signal,
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
                    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                    'Accept-Language': 'fa-IR,fa;q=0.9,en-US;q=0.7,en;q=0.6'
                }
            });

            // Follow redirect safely
            if (resp.status >= 300 && resp.status < 400) {
                const loc = resp.headers.get('location');
                try { resp.body?.cancel?.(); } catch {}
                if (!loc) return null;
                currentUrl = new URL(loc, safeUrl).toString();
                continue;
            }

            if (!resp.ok) {
                try { resp.body?.cancel?.(); } catch {}
                return null;
            }

            const contentType = String(resp.headers.get('content-type') || '').toLowerCase();
            if (contentType && !contentType.includes('text/html') && !contentType.includes('application/xhtml') && !contentType.includes('text/plain')) {
                try { resp.body?.cancel?.(); } catch {}
                return null;
            }

            // Read bounded bytes to protect memory
            const reader = resp.body?.getReader?.();
            if (!reader) {
                const txt = await resp.text();
                return { finalUrl: safeUrl, html: txt.slice(0, MAX_HTML_BYTES) };
            }

            const chunks = [];
            let totalBytes = 0;
            while (totalBytes < MAX_HTML_BYTES) {
                const { done, value } = await reader.read();
                if (done) break;
                if (value) {
                    chunks.push(value);
                    totalBytes += value.byteLength;
                }
            }
            try { await reader.cancel(); } catch {}

            const html = Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
            return { finalUrl: safeUrl, html };
        } finally {
            clearTimeout(timer);
        }
    }
    return null;
}

// --- Real Iranian Phone / WhatsApp / Contact Page Extraction ---
function normalizeIranianMobile(raw) {
    const digits = toEnglishDigits(raw).replace(/\D/g, '');
    if (/^00989\d{9}$/.test(digits)) return '0' + digits.slice(4);
    if (/^989\d{9}$/.test(digits)) return '0' + digits.slice(2);
    if (/^09\d{9}$/.test(digits)) return digits;
    if (/^9\d{9}$/.test(digits)) return '0' + digits;
    return null;
}

function normalizeIranianLandline(raw) {
    const digits = toEnglishDigits(raw).replace(/\D/g, '');
    let d = digits;
    if (d.startsWith('0098') && d.length >= 13 && d.length <= 14) d = '0' + d.slice(4);
    else if (d.startsWith('98') && d.length >= 11 && d.length <= 12) d = '0' + d.slice(2);
    if (/^0(?:21|26|31|24|51|71|41|13|86|34|61|77|54|87|81|83|66|58|45|28|44|17|25|38|74|11|23|35|56|66|76|84)\d{7,8}$/.test(d)) {
        return d;
    }
    return null;
}

function isFakeOrSequentialNumber(num) {
    const digits = toEnglishDigits(num).replace(/\D/g, '');
    if (digits.length < 10) return true;
    const tail = digits.slice(-9);
    if (/^(\d)\1{6,}$/.test(tail)) return true;
    if (/1234567|7654321|9876543|0000000|1111111|2222222|3333333|4444444|5555555|6666666|7777777|8888888|9999999/.test(digits)) {
        return true;
    }
    return false;
}

function decodeBasicHtmlEntities(str) {
    return String(str || '')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&zwnj;/gi, '\u200c')
        .replace(/&#(\d+);/g, (_, code) => {
            const n = Number(code);
            return Number.isFinite(n) ? String.fromCharCode(n) : '';
        })
        .replace(/\s+/g, ' ')
        .trim();
}

function extractContactsFromHtml(html, pageUrl) {
    const whatsappMobiles = new Set();
    const telMobiles = new Set();
    const textMobiles = new Set();
    const landlines = new Set();

    if (!html || typeof html !== 'string') {
        return { whatsappMobiles: [], telMobiles: [], textMobiles: [], landlines: [], siteTitle: '', contactLinks: [] };
    }

    // 1. Page title / og:site_name
    let siteTitle = '';
    const ogSiteMatch = html.match(/<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']{2,100})["']/i)
        || html.match(/<meta[^>]+content=["']([^"']{2,100})["'][^>]+property=["']og:site_name["']/i);
    if (ogSiteMatch?.[1]) {
        siteTitle = decodeBasicHtmlEntities(ogSiteMatch[1]);
    } else {
        const titleMatch = html.match(/<title[^>]*>([^<]{2,140})<\/title>/i);
        if (titleMatch?.[1]) {
            siteTitle = decodeBasicHtmlEntities(titleMatch[1]).split(/\s*[|\-–—]\s*/)[0]?.trim() || '';
        }
    }

    // 2. Direct WhatsApp links (HIGHEST confidence!)
    const waLinkRegex = /(?:https?:\/\/)?(?:api\.whatsapp\.com\/send\?[^"'\s<>]*phone=|wa\.me\/|whatsapp:\/\/send\?[^"'\s<>]*phone=)(\+?[\d\s-]{10,16})/gi;
    let m;
    while ((m = waLinkRegex.exec(html)) !== null) {
        const mob = normalizeIranianMobile(m[1]);
        if (mob && !isFakeOrSequentialNumber(mob)) {
            whatsappMobiles.add(mob);
        }
    }

    // 3. href="tel:..." links
    const telHrefRegex = /href=["']tel:([^"']{7,25})["']/gi;
    while ((m = telHrefRegex.exec(html)) !== null) {
        const raw = decodeURIComponent(m[1] || '').trim();
        const mob = normalizeIranianMobile(raw);
        if (mob && !isFakeOrSequentialNumber(mob)) {
            telMobiles.add(mob);
            continue;
        }
        const land = normalizeIranianLandline(raw);
        if (land && !isFakeOrSequentialNumber(land)) {
            landlines.add(land);
        }
    }

    // 4. JSON-LD schema.org telephone & organization name
    const ldJsonRegex = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
    while ((m = ldJsonRegex.exec(html)) !== null) {
        try {
            const blob = toEnglishDigits(m[1] || '');
            const phoneFieldRegex = /"telephone"\s*:\s*"([^"]{8,30})"/gi;
            let pm;
            while ((pm = phoneFieldRegex.exec(blob)) !== null) {
                const mob = normalizeIranianMobile(pm[1]);
                if (mob && !isFakeOrSequentialNumber(mob)) telMobiles.add(mob);
                const land = normalizeIranianLandline(pm[1]);
                if (land && !isFakeOrSequentialNumber(land)) landlines.add(land);
            }
        } catch {}
    }

    // 5. Contact / About links on the same domain (for step 2 crawling if needed)
    const contactLinks = [];
    try {
        const baseObj = new URL(pageUrl);
        const anchorRegex = /<a\s+[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
        const seenLinks = new Set();
        while ((m = anchorRegex.exec(html)) !== null) {
            const hrefRaw = m[1].trim();
            if (!hrefRaw || /^(mailto:|tel:|javascript:|data:)/i.test(hrefRaw)) continue;
            const anchorText = decodeBasicHtmlEntities(m[2].replace(/<[^>]+>/g, ' '));
            const combined = `${hrefRaw} ${anchorText}`.toLowerCase();
            if (
                /(contact|تماس|ارتباط|about|درباره|فروش|پشتیبانی|شعب|نمایندگی)/i.test(combined)
            ) {
                try {
                    const resolved = new URL(hrefRaw, baseObj).toString();
                    const resObj = new URL(resolved);
                    if (resObj.hostname === baseObj.hostname && resolved !== pageUrl && !seenLinks.has(resolved)) {
                        seenLinks.add(resolved);
                        // Prioritize "contact" / "تماس" over "about"
                        const score = /(contact|تماس|ارتباط)/i.test(combined) ? 2 : 1;
                        contactLinks.push({ url: resolved, score });
                    }
                } catch {}
            }
        }
        contactLinks.sort((a, b) => b.score - a.score);
    } catch {}

    // 6. Visible text scan (strip scripts, styles, svg, comments first so we NEVER match JS timestamps/IDs)
    const stripped = toEnglishDigits(
        html
            .replace(/<!--[\s\S]*?-->/g, ' ')
            .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
            .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
            .replace(/<svg\b[\s\S]*?<\/svg>/gi, ' ')
            .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, ' ')
            .replace(/<[^>]+>/g, ' ')
    );

    // Match Iranian mobile numbers with clean delimiters (supports spaces/dashes like 0912 345 6789 or +98 912-345-6789)
    const mobileTextRegex = /(?<!\d)(?:(?:\+98|0098|0)[\s\-()]*)?9\d{2}[\s\-()]*\d{3}[\s\-()]*\d{4}(?!\d)/g;
    while ((m = mobileTextRegex.exec(stripped)) !== null) {
        const mob = normalizeIranianMobile(m[0]);
        if (mob && !isFakeOrSequentialNumber(mob)) {
            textMobiles.add(mob);
        }
    }

    // Match Iranian landlines (e.g., 021-88776655, 021 8877 6655, 024-33445566)
    const landlineTextRegex = /(?<!\d)(?:(?:\+98|0098|0)[\s\-()]*)?(?:21|26|31|24|51|71|41|13|86|34|61|77|54|87|81|83|66|58|45|28|44|17|25|38|74)[\s\-()]*\d{3,4}[\s\-()]*\d{4}(?!\d)/g;
    while ((m = landlineTextRegex.exec(stripped)) !== null) {
        const land = normalizeIranianLandline(m[0]);
        if (land && !isFakeOrSequentialNumber(land)) {
            landlines.add(land);
        }
    }

    return {
        whatsappMobiles: Array.from(whatsappMobiles),
        telMobiles: Array.from(telMobiles),
        textMobiles: Array.from(textMobiles),
        landlines: Array.from(landlines),
        siteTitle,
        contactLinks: contactLinks.slice(0, 3).map((x) => x.url)
    };
}

/**
 * Actively visit a real supplier website (and its contact page if needed)
 * to extract verified Iranian mobile/WhatsApp & landline phone numbers.
 */
export async function crawlSupplierWebsiteForContacts(rawUrl, { excludeAggregators = true } = {}) {
    try {
        const firstPage = await safeFetchPublicPage(rawUrl, WEBSITE_FETCH_TIMEOUT_MS);
        if (!firstPage || !firstPage.html) {
            return { crawled: false, finalUrl: rawUrl, mobile: '', landline: '', phoneSource: '', siteTitle: '' };
        }

        const finalUrl = firstPage.finalUrl || rawUrl;
        if (excludeAggregators && isAggregatorOrSocialUrl(finalUrl)) {
            return {
                crawled: true,
                skippedAggregator: true,
                finalUrl,
                mobile: '',
                landline: '',
                phoneSource: '',
                siteTitle: ''
            };
        }

        const primary = extractContactsFromHtml(firstPage.html, finalUrl);
        let bestMobile = primary.whatsappMobiles[0] || primary.telMobiles[0] || primary.textMobiles[0] || '';
        let bestLandline = primary.landlines[0] || '';
        let phoneSource = primary.whatsappMobiles[0]
            ? 'website_whatsapp_link'
            : (bestMobile ? 'website_page' : '');
        let crawledContactUrl = finalUrl;

        // If no mobile found on the product/home page, crawl up to 2 contact pages on the same domain!
        if (!bestMobile) {
            const origin = new URL(finalUrl).origin;
            const fallbackPaths = [
                ...primary.contactLinks,
                `${origin}/contact-us`,
                `${origin}/contact`,
                `${origin}/${encodeURIComponent('تماس-با-ما')}`
            ];
            const uniqueCandidates = Array.from(new Set(fallbackPaths)).filter((u) => u !== finalUrl).slice(0, 2);

            for (const cUrl of uniqueCandidates) {
                try {
                    const cPage = await safeFetchPublicPage(cUrl, 5000);
                    if (!cPage?.html) continue;
                    const cExtracted = extractContactsFromHtml(cPage.html, cPage.finalUrl || cUrl);
                    const foundMob = cExtracted.whatsappMobiles[0] || cExtracted.telMobiles[0] || cExtracted.textMobiles[0] || '';
                    if (!bestLandline && cExtracted.landlines[0]) {
                        bestLandline = cExtracted.landlines[0];
                    }
                    if (foundMob) {
                        bestMobile = foundMob;
                        crawledContactUrl = cPage.finalUrl || cUrl;
                        phoneSource = cExtracted.whatsappMobiles[0] ? 'website_whatsapp_link' : 'website_contact_page';
                        break;
                    }
                } catch {
                    // Skip unreachable contact subpage silently
                }
            }
        }

        const allMobiles = Array.from(new Set([
            ...primary.whatsappMobiles,
            ...primary.telMobiles,
            ...primary.textMobiles,
            ...(bestMobile ? [bestMobile] : [])
        ])).slice(0, 4);

        return {
            crawled: true,
            finalUrl,
            crawledUrl: crawledContactUrl,
            mobile: bestMobile,
            allMobiles,
            landline: bestLandline,
            phoneSource,
            siteTitle: primary.siteTitle || '',
            verifiedFromWebsite: Boolean(bestMobile || bestLandline)
        };
    } catch {
        return { crawled: false, finalUrl: rawUrl, mobile: '', landline: '', phoneSource: '', siteTitle: '' };
    }
}

async function runWithConcurrency(items, limit, workerFn) {
    const results = new Array(items.length);
    let cursor = 0;

    const runWorker = async () => {
        while (cursor < items.length) {
            const idx = cursor++;
            try {
                results[idx] = await workerFn(items[idx], idx);
            } catch {
                results[idx] = null;
            }
        }
    };

    const workers = [];
    for (let i = 0; i < Math.min(limit, items.length); i++) {
        workers.push(runWorker());
    }
    await Promise.all(workers);
    return results;
}

/**
 * Call Gemini AI with Google Search Grounding (using Interactions API `ai.interactions.create`
 * with `gemini-helium`, plus clean timeout and proxy fallback) to find REAL specialized Iranian suppliers.
 */
async function callGeminiSupplierDiscovery({ ai, prompt, timeoutMs = GEMINI_SEARCH_TIMEOUT_MS }) {
    // Primary: modern Interactions API (`gemini-helium` + `google_search`)
    try {
        const interaction = await Promise.race([
            ai.interactions.create({
                model: 'gemini-helium',
                input: prompt,
                tools: [{ type: 'google_search' }],
                store: false
            }),
            new Promise((_, reject) =>
                setTimeout(() => reject(new Error('AI_NETWORK_TIMEOUT: مهلت پاسخ‌گویی هوش مصنوعی به پایان رسید (احتمال قطع اینترنت بین‌الملل)')), timeoutMs)
            )
        ]);

        const sources = [];
        for (const step of interaction.steps ?? []) {
            if (step.type === 'model_output') {
                for (const block of step.content ?? []) {
                    if (block.type === 'text') {
                        for (const ann of block.annotations ?? []) {
                            if (ann.type === 'url_citation' && ann.url) {
                                sources.push({ title: ann.title || 'وب‌سایت تامین‌کننده', uri: ann.url });
                            }
                        }
                    }
                }
            }
        }

        const text = String(interaction.output_text || '').trim();
        return { text, sources, engine: 'interactions:gemini-helium' };
    } catch (interErr) {
        // If it's a network / national-internet error, fail fast immediately!
        if (isNetworkOrNationalInternetError(interErr)) {
            throw interErr;
        }
        // Only if a custom reverse proxy doesn't implement /interactions yet, try generateContent with googleSearch
        console.warn('[AutoInquiry] Interactions API fallback to generateContent:', interErr?.message || interErr);
        const response = await Promise.race([
            ai.models.generateContent({
                model: 'gemini-2.5-flash',
                contents: prompt,
                config: {
                    tools: [{ googleSearch: {} }]
                }
            }),
            new Promise((_, reject) =>
                setTimeout(() => reject(new Error('AI_NETWORK_TIMEOUT: مهلت پاسخ‌گویی هوش مصنوعی به پایان رسید')), timeoutMs)
            )
        ]);

        const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
        const sources = chunks
            .map((c) => ({ title: c.web?.title || 'وب‌سایت تامین‌کننده', uri: c.web?.uri || '' }))
            .filter((s) => Boolean(s.uri));
        const text = String(response.text || '').trim();
        return { text, sources, engine: 'generateContent:gemini-2.5-flash' };
    }
}

function parseJsonFromAiText(text) {
    if (!text) return null;
    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const candidate = (fenced ? fenced[1] : text).trim();
    try {
        return JSON.parse(candidate);
    } catch {
        const firstBrace = candidate.indexOf('{');
        const lastBrace = candidate.lastIndexOf('}');
        if (firstBrace >= 0 && lastBrace > firstBrace) {
            try {
                return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
            } catch {}
        }
        return null;
    }
}

/**
 * Full Real Supplier Discovery Pipeline:
 * 1. Gemini AI Agent Search Grounding targeting REAL specialized B2B Iranian suppliers (excluding Digikala/Torob/Emalls)
 * 2. Active parallel website crawling of discovered supplier URLs + /contact pages to extract real mobile/WhatsApp numbers
 * 3. Merge with internal ERP past purchase requests (`db.purchaseRequests`) & contacts (`db.contacts`)
 */
export async function discoverRealSuppliersAndCrawl({
    aiService,
    getDb,
    item,
    items = [],
    additionalNotes = '',
    customKey = '',
    excludeSuppliers = [],
    isDeepSearch = false,
    customSearchQuery = '',
    crawlWebsites = true,
    excludeAggregators = true,
    bypassCircuitBreaker = false
}) {
    const targetItem = item || (Array.isArray(items) && items[0]) || {};
    const itemName = String(targetItem.itemName || targetItem.name || 'کالای صنعتی').trim();
    const specifications = String(targetItem.specifications || targetItem.specs || targetItem.dimensions || '').trim();
    const itemCode = String(targetItem.itemCode || targetItem.code || '').trim();
    const quantity = Number(targetItem.quantity) || 1;
    const unit = String(targetItem.unit || 'عدد').trim();
    const category = String(targetItem.category || '').trim();

    // Check National Internet circuit breaker first
    const guard = getNationalInternetGuardStatus();
    if (guard.circuitOpen && !bypassCircuitBreaker) {
        return {
            success: true,
            nationalInternetMode: true,
            warning: `ارتباط با اینترنت بین‌الملل موقتاً در دسترس نیست (حالت نت ملی). سامانه بدون خطا به کار خود ادامه می‌دهد و ${guard.retryAfterSec} ثانیه دیگر مجدداً بررسی می‌شود.`,
            crawledSitesCount: 0,
            suppliers: collectLocalErpSuppliers({ getDb, itemName, category, excludeSuppliers }),
            summary: `حالت آفلاین / نت ملی فعال است؛ فقط سوابق داخلی ERP بررسی شد.`,
            searchKeywords: [itemName, specifications].filter(Boolean),
            technicalTips: buildDefaultTechnicalTips(itemCode),
            rfqTemplate: buildDefaultRfqTemplate({ itemName, quantity, unit, specifications, itemCode }),
            generatedAt: new Date().toISOString()
        };
    }

    let itemsContext = `نام کالا / قطعه: ${itemName}\nتعداد/مقدار: ${quantity} ${unit}\nمشخصات فنی و ابعاد: ${specifications || 'ذکر نشده'}\nکد کالا: ${itemCode || 'ندارد'}\nدسته‌بندی: ${category || 'صنعتی / عمومی'}`;
    if (Array.isArray(items) && items.length > 1) {
        itemsContext += '\n\nسایر اقلام درخواست خرید:\n' + items.slice(0, 6).map((it, idx) =>
            `${idx + 1}. ${it.itemName || it.name} — مقدار: ${it.quantity || 1} ${it.unit || 'عدد'} (${it.specifications || '-'})`
        ).join('\n');
    }

    const exclusionPrompt = Array.isArray(excludeSuppliers) && excludeSuppliers.length > 0
        ? `\nتامین‌کنندگان زیر قبلاً بررسی شده‌اند و نباید تکرار شوند:\n${excludeSuppliers.map((s) => `- ${s}`).join('\n')}\n`
        : '';

    const aggregatorRule = excludeAggregators
        ? `۲. ممنوعیت مارکت‌پلیس‌های عمومی: اکیداً از معرفی دیجی‌کالا (digikala.com)، ترب (torob.com)، ایمالز (emalls.ir)، باسلام (basalam.com)، دیوار (divar.ir) و شیپور (sheypoor.com) خودداری کنید! فقط وب‌سایت‌های مستقل شرکت‌ها، واردکنندگان، بازرگانی‌ها، فروشگاه‌های تخصصی صنعتی، نمایندگی‌های فروش (مثل بازار لاله‌زار، شادآباد، حسن‌آباد، قزوین، زنجان، اصفهان و شرکت‌های تخصصی ایرانی با دامنه .ir یا .com مستقل) را جستجو و معرفی کنید.`
        : `۲. اولویت با وب‌سایت‌های مستقیم شرکت‌ها، واردکنندگان و فروشگاه‌های تخصصی صنعتی ایران است.`;

    const prompt = `
شما «ایجنت هوشمند تدارکات و منبع‌یابی واقعی (Autonomous B2B Procurement Agent)» گروه صنعتی و کارخانه نساجی لیان بافت هستید.

اطلاعات کالای مورد نیاز جهت استعلام قیمت واقعی:
${itemsContext}
توضیحات تکمیلی: ${additionalNotes || 'ندارد'}
${customSearchQuery ? `شرط جستجوی اختصاصی: ${customSearchQuery}` : ''}
${isDeepSearch ? 'هدف: یافتن تامین‌کنندگان جدید و تخصصی‌تر از نتایج قبلی.' : ''}
${exclusionPrompt}

⚠️ قوانین اکید و حیاتی:
۱. حتماً با جستجوی زنده در گوگل، حداقل ۵ تا ۸ وب‌سایت واقعی و فعال تامین‌کنندگان تخصصی این کالا در ایران را پیدا کنید (مثل فروشندگان تخصصی، واردکنندگان، نمایندگی‌ها یا فروشگاه‌های صنعتی مستقیم).
${aggregatorRule}
۳. ممنوعیت مطلق داده‌های ساختگی (Zero Hallucination):
   - فقط آدرس وب‌سایت واقعی (https://...) که در نتایج جستجوی زنده گوگل دیده‌اید درج کنید.
   - اگر شماره موبایل (09...) یا تلفن ثابت (021...) واقعی فروشنده را در نتایج وب دیدید، دقیقاً ثبت کنید؛ در غیر این صورت خالی ("") بگذارید تا ربات خزنده سیستم مستقیماً وارد سایت فروشنده شود و شماره واقعی را از صفحه «تماس با ما» استخراج کند. هرگز شماره رند یا ساختگی (مثل 09121234567) نسازید.
۴. پاسخ را صرفاً در قالب JSON معتبر زیر برگردانید:
{
  "summary": "تحلیل کوتاه فارسی از تامین‌کنندگان تخصصی و کانال واقعی خرید این کالا در ایران",
  "searchKeywords": ["کلیدواژه ۱", "کلیدواژه ۲"],
  "technicalTips": ["نکته فنی ۱", "نکته فنی ۲", "نکته فنی ۳"],
  "suppliers": [
    {
      "name": "نام شرکت یا فروشگاه تخصصی تامین‌کننده",
      "title": "عنوان صفحه محصول یا حوزه فعالیت",
      "website": "https://...",
      "mobile": "شماره همراه واقعی 09... در صورت مشاهده در وب، وگرنه خالی",
      "landline": "تلفن ثابت دفتر با پیش‌شماره شهر در صورت مشاهده",
      "city": "شهر / منطقه بازار (مثلاً تهران - لاله‌زار / شادآباد / زنجان)",
      "estimatedPrice": "حدود قیمت مشاهده‌شده یا استعلامی",
      "stockStatus": "موجود / استعلامی",
      "brand": "برند مرتبط",
      "description": "توضیح کوتاه تخصصی درباره این تامین‌کننده",
      "pros": "مزیت خرید مستقیم از این فروشنده"
    }
  ],
  "rfqTemplate": "متن رسمی و حرفه‌ای استعلام قیمت برای ارسال در واتساپ"
}
`;

    let aiParsed = null;
    let groundingSources = [];
    let aiWarning = null;
    let nationalInternetMode = false;

    try {
        const ai = aiService.getGeminiClient(customKey);
        const aiRes = await callGeminiSupplierDiscovery({ ai, prompt });
        recordNetworkSuccess();
        groundingSources = aiRes.sources || [];
        aiParsed = parseJsonFromAiText(aiRes.text) || {
            summary: aiRes.text.slice(0, 320),
            suppliers: []
        };
    } catch (err) {
        const errMsg = err?.message || String(err);
        if (isNetworkOrNationalInternetError(err)) {
            nationalInternetMode = true;
            recordNetworkFailure(errMsg);
            aiWarning = 'دسترسی به اینترنت بین‌الملل برقرار نیست (حالت نت ملی). ثبت درخواست و سایر بخش‌های سیستم بدون مشکل کار می‌کنند و فقط استعلام هوشمند آنلاین متوقف شده است.';
        } else {
            aiWarning = `استعلام آنلاین هوش مصنوعی انجام نشد: ${errMsg}`;
        }
    }

    const excludedCheck = (name, url = '') => {
        if (!Array.isArray(excludeSuppliers) || excludeSuppliers.length === 0) return false;
        const n = String(name || '').trim().toLowerCase();
        const u = String(url || '').trim().toLowerCase();
        return excludeSuppliers.some((ex) => {
            const e = String(ex || '').trim().toLowerCase();
            return (e && n && (n.includes(e) || e.includes(n))) || (e && u && u.includes(e));
        });
    };

    // Assemble candidate real supplier list from AI JSON + Grounding citations (deduped by domain/URL)
    const candidateMap = new Map();

    const addCandidate = (entry) => {
        if (!entry) return;
        const rawUrl = String(entry.website || '').trim();
        let cleanUrl = '';
        if (rawUrl && /^https?:\/\//i.test(rawUrl)) {
            if (!/(example\.com|domain\.com|test\.com|sitename\.|sample\.|fake\.|yourwebsite\.)/i.test(rawUrl)) {
                cleanUrl = rawUrl;
            }
        }
        if (cleanUrl && excludeAggregators && isAggregatorOrSocialUrl(cleanUrl)) {
            return; // Strictly filter out Digikala, Torob, Emalls, etc.
        }
        const name = String(entry.name || '').trim();
        if (excludedCheck(name, cleanUrl)) return;

        const domain = extractBaseDomain(cleanUrl);
        const key = domain || `name:${name.toLowerCase()}`;
        if (!key || key === 'name:') return;

        if (!candidateMap.has(key)) {
            candidateMap.set(key, {
                name: name || domain || 'تامین‌کننده تخصصی',
                title: String(entry.title || `تامین‌کننده «${itemName}»`),
                website: cleanUrl,
                mobile: normalizeIranianMobile(entry.mobile || entry.phone || '') || '',
                landline: normalizeIranianLandline(entry.landline || entry.phone || '') || '',
                city: String(entry.city || 'ایران / استعلام آنلاین'),
                estimatedPrice: String(entry.estimatedPrice || 'استعلامی'),
                stockStatus: String(entry.stockStatus || 'نیازمند استعلام'),
                brand: String(entry.brand || ''),
                description: String(entry.description || 'تامین‌کننده مستقیم شناسایی‌شده از وب'),
                pros: String(entry.pros || 'خرید مستقیم از فروشنده تخصصی بدون واسطه'),
                isLiveVerified: Boolean(entry.isLiveVerified),
                phoneSource: entry.mobile ? 'ai_search' : ''
            });
        } else {
            const existing = candidateMap.get(key);
            if (!existing.website && cleanUrl) existing.website = cleanUrl;
            if (!existing.mobile && entry.mobile) {
                const mob = normalizeIranianMobile(entry.mobile);
                if (mob && !isFakeOrSequentialNumber(mob)) existing.mobile = mob;
            }
            if (!existing.landline && entry.landline) {
                const land = normalizeIranianLandline(entry.landline);
                if (land && !isFakeOrSequentialNumber(land)) existing.landline = land;
            }
            if (entry.isLiveVerified) existing.isLiveVerified = true;
        }
    };

    // 1. Add AI structured suppliers first (they have richer names/descriptions)
    if (Array.isArray(aiParsed?.suppliers)) {
        for (const s of aiParsed.suppliers) {
            addCandidate(s);
        }
    }

    // 2. Add real Grounding URL citations (actual live URLs returned by Google Search)
    for (const src of groundingSources) {
        if (!src?.uri) continue;
        addCandidate({
            name: src.title || extractBaseDomain(src.uri) || 'تامین‌کننده وب',
            title: src.title || `صفحه محصول «${itemName}»`,
            website: src.uri,
            isLiveVerified: true
        });
    }

    const candidates = Array.from(candidateMap.values());

    // 3. Actively crawl real supplier websites to extract verified mobile/WhatsApp & landline numbers!
    let crawledSitesCount = 0;
    if (crawlWebsites && !nationalInternetMode && candidates.length > 0) {
        const crawlTargets = candidates
            .filter((c) => c.website && /^https?:\/\//i.test(c.website))
            .slice(0, MAX_CRAWL_SITES);

        const crawlResults = await runWithConcurrency(crawlTargets, MAX_CONCURRENT_CRAWLS, async (cand) => {
            return await crawlSupplierWebsiteForContacts(cand.website, { excludeAggregators });
        });

        for (let i = 0; i < crawlTargets.length; i++) {
            const cand = crawlTargets[i];
            const res = crawlResults[i];
            if (!res) continue;

            if (res.skippedAggregator) {
                cand._dropAggregator = true;
                continue;
            }

            if (res.crawled) {
                crawledSitesCount++;
                if (res.finalUrl && !res.finalUrl.includes('vertexaisearch.cloud.google.com')) {
                    cand.website = res.finalUrl;
                }
                if (res.crawledUrl) {
                    cand.crawledUrl = res.crawledUrl;
                }
                if (res.siteTitle && (!cand.name || cand.name.includes('vertexaisearch') || cand.name === 'وب‌سایت تامین‌کننده')) {
                    cand.name = res.siteTitle;
                }
                if (res.mobile && !isFakeOrSequentialNumber(res.mobile)) {
                    cand.mobile = res.mobile;
                    cand.phoneSource = res.phoneSource || 'website_page';
                    cand.verifiedFromWebsite = true;
                }
                if (res.landline && !isFakeOrSequentialNumber(res.landline)) {
                    cand.landline = cand.landline || res.landline;
                    if (!cand.verifiedFromWebsite) cand.verifiedFromWebsite = true;
                }
            }
        }
    }

    // Filter out redirected aggregators & unresolved google redirect links that yielded nothing
    const webSuppliers = candidates
        .filter((c) => !c._dropAggregator)
        .filter((c) => {
            if (excludeAggregators && c.website && isAggregatorOrSocialUrl(c.website)) return false;
            return true;
        });

    // 4. Merge local ERP historical suppliers (`db.purchaseRequests` & `db.contacts`)
    const localSuppliers = collectLocalErpSuppliers({ getDb, itemName, category, excludeSuppliers });

    // Merge & deduplicate (prioritize verified website mobiles first!)
    const finalSuppliers = [];
    const seenFinal = new Set();

    const pushUnique = (s) => {
        const mob = normalizeIranianMobile(s.mobile || s.whatsappPhone || '') || '';
        const cleanMob = mob && !isFakeOrSequentialNumber(mob) ? mob : '';
        const land = normalizeIranianLandline(s.landline || '') || '';
        const cleanLand = land && !isFakeOrSequentialNumber(land) ? land : '';
        const dom = extractBaseDomain(s.website || '');
        const dedupKey = cleanMob ? `m:${cleanMob}` : (dom ? `d:${dom}` : `n:${String(s.name || '').trim().toLowerCase()}`);
        if (!dedupKey || seenFinal.has(dedupKey)) return;
        seenFinal.add(dedupKey);

        finalSuppliers.push({
            ...s,
            mobile: cleanMob,
            landline: cleanLand,
            phone: cleanMob || cleanLand || '',
            whatsappPhone: cleanMob,
            whatsappAvailable: Boolean(cleanMob),
            verifiedFromWebsite: Boolean(s.verifiedFromWebsite),
            phoneSource: s.phoneSource || (cleanMob ? 'ai_search' : '')
        });
    };

    // Sort web suppliers so those with verified website WhatsApp/mobile come first
    webSuppliers.sort((a, b) => {
        const scoreA = (a.verifiedFromWebsite && a.mobile ? 4 : 0) + (a.mobile ? 2 : 0) + (a.landline ? 1 : 0);
        const scoreB = (b.verifiedFromWebsite && b.mobile ? 4 : 0) + (b.mobile ? 2 : 0) + (b.landline ? 1 : 0);
        return scoreB - scoreA;
    });

    for (const s of webSuppliers) pushUnique(s);
    for (const s of localSuppliers) pushUnique(s);

    const mobileCount = finalSuppliers.filter((s) => s.whatsappAvailable).length;

    return {
        success: true,
        nationalInternetMode,
        crawledSitesCount,
        mobileExtractedCount: mobileCount,
        item: { itemName, specifications, itemCode, quantity, unit, category },
        additionalNotes,
        warning: aiWarning,
        summary: aiParsed?.summary || (
            nationalInternetMode
                ? 'به دلیل محدودیت اینترنت بین‌الملل (نت ملی)، جستجوی آنلاین انجام نشد.'
                : `${finalSuppliers.length} تامین‌کننده واقعی بررسی شد (${crawledSitesCount} سایت خزیده شد و ${mobileCount} شماره همراه معتبر استخراج گردید).`
        ),
        searchKeywords: Array.isArray(aiParsed?.searchKeywords) && aiParsed.searchKeywords.length > 0
            ? aiParsed.searchKeywords
            : [itemName, specifications].filter(Boolean),
        technicalTips: Array.isArray(aiParsed?.technicalTips) && aiParsed.technicalTips.length > 0
            ? aiParsed.technicalTips
            : buildDefaultTechnicalTips(itemCode),
        suppliers: finalSuppliers,
        rfqTemplate: aiParsed?.rfqTemplate || buildDefaultRfqTemplate({ itemName, quantity, unit, specifications, itemCode }),
        generatedAt: new Date().toISOString()
    };
}

function collectLocalErpSuppliers({ getDb, itemName, category, excludeSuppliers = [] }) {
    const out = [];
    if (typeof getDb !== 'function') return out;
    try {
        const db = getDb();
        const pastPurchases = Array.isArray(db?.purchaseRequests)
            ? db.purchaseRequests
            : (Array.isArray(db?.purchases) ? db.purchases : []);
        const contacts = Array.isArray(db?.contacts) ? db.contacts : [];
        const itemKw = String(itemName || '').toLowerCase().trim();

        const isExcluded = (name) => {
            const n = String(name || '').trim().toLowerCase();
            return Array.isArray(excludeSuppliers) && excludeSuppliers.some((ex) => {
                const e = String(ex || '').trim().toLowerCase();
                return e && n && (n.includes(e) || e.includes(n));
            });
        };

        // 1. Matching ERP contacts
        if (itemKw.length >= 3) {
            for (const c of contacts) {
                const txt = `${c.name || ''} ${c.company || ''} ${c.notes || ''} ${c.category || ''}`.toLowerCase();
                if (!txt.includes(itemKw) || isExcluded(c.name)) continue;
                const mob = normalizeIranianMobile(c.mobile || c.phone || '') || '';
                const land = normalizeIranianLandline(c.phone || c.landline || '') || '';
                if (!mob && !land) continue;
                out.push({
                    name: c.company ? `${c.name} (${c.company})` : c.name,
                    title: 'تامین‌کننده ثبت‌شده در دفترچه تلفن ERP',
                    website: '',
                    mobile: mob && !isFakeOrSequentialNumber(mob) ? mob : '',
                    landline: land && !isFakeOrSequentialNumber(land) ? land : '',
                    city: c.city || 'دفترچه تلفن ERP',
                    estimatedPrice: 'سابقه در سیستم',
                    stockStatus: 'مخاطب سازمانی',
                    brand: '',
                    description: 'تامین‌کننده دارای سابقه در دفترچه تلفن سازمانی',
                    pros: 'تامین‌کننده تاییدشده سازمانی',
                    phoneSource: 'erp_contact',
                    verifiedFromWebsite: false
                });
                if (out.length >= 3) break;
            }
        }

        // 2. Past purchase request proformas
        for (const p of pastPurchases) {
            if (!Array.isArray(p?.proformas) || p.proformas.length === 0) continue;
            const pName = String(p.itemName || '').toLowerCase();
            const isMatch = (itemKw.length >= 3 && pName && (pName.includes(itemKw) || itemKw.includes(pName)))
                || (category && p.category && p.category === category);
            if (!isMatch) continue;

            for (const prof of p.proformas) {
                if (!prof?.vendorName || isExcluded(prof.vendorName)) continue;
                const mob = normalizeIranianMobile(prof.vendorPhone || '') || '';
                const land = normalizeIranianLandline(prof.vendorPhone || '') || '';
                out.push({
                    name: prof.vendorName,
                    title: `تامین‌کننده سابقه خرید #${p.requestNumber || ''}`,
                    website: '',
                    mobile: mob && !isFakeOrSequentialNumber(mob) ? mob : '',
                    landline: land && !isFakeOrSequentialNumber(land) ? land : '',
                    city: 'سابقه خرید ERP',
                    estimatedPrice: prof.totalAmount ? `${Number(prof.totalAmount).toLocaleString('fa-IR')} ریال` : 'استعلام جدید',
                    stockStatus: 'دارای سابقه معامله',
                    brand: '',
                    description: `پیش‌فاکتور قبلی ثبت‌شده در سامانه (${p.requestNumber || ''})`,
                    pros: 'سابقه همکاری مستقیم با شرکت',
                    phoneSource: 'erp_history',
                    verifiedFromWebsite: false
                });
            }
        }
    } catch (err) {
        console.warn('[AutoInquiry] Local ERP supplier lookup warning:', err?.message || err);
    }
    return out.slice(0, 6);
}

function buildDefaultTechnicalTips(itemCode) {
    return [
        `مطابقت دقیق کد کالا (${itemCode || 'شناسه فنی'}) و ابعاد و متریال با نمونه اصلی`,
        'دریافت پیش‌فاکتور رسمی دارای شناسه ملی و گواهی ارزش افزوده',
        'استعلام زمان تحویل، شرایط تسویه و گارانتی اصالت کالا پیش از خرید'
    ];
}

function buildDefaultRfqTemplate({ itemName, quantity, unit, specifications, itemCode }) {
    return `با سلام و احترام\nواحد تدارکات و بازرگانی گروه صنعتی لیان بافت جهت تأمین کالای زیر نیازمند استعلام قیمت و موجودی می‌باشد:\n\n• کالا: ${itemName}\n• مقدار: ${quantity} ${unit}\n• مشخصات فنی: ${specifications || 'مطابق استاندارد'}\n${itemCode ? `• کد قطعه: ${itemCode}\n` : ''}\nلطفاً قیمت همکاری، موجودی انبار و زمان تحویل را اعلام فرمایید. با سپاس`;
}

// --- Persist ONLY the aiAutoInquiry field cleanly without overwriting concurrent user edits ---
function saveInquiryStateToPurchaseRequest({ getDb, saveDb, requestId, inquiryPayload }) {
    try {
        const db = getDb();
        if (!Array.isArray(db?.purchaseRequests)) return;
        const idx = db.purchaseRequests.findIndex((r) => String(r.id) === String(requestId));
        if (idx < 0) return;

        db.purchaseRequests[idx] = {
            ...db.purchaseRequests[idx],
            aiAutoInquiry: inquiryPayload
        };
        saveDb(db);
    } catch (err) {
        console.error('[AutoInquiry] Failed to persist aiAutoInquiry snapshot:', err?.message || err);
    }
}

/**
 * Main Autonomous Background Trigger for Purchase Requests.
 * Safe to invoke inside `setImmediate()` on POST /api/purchase-requests OR from manual retry route.
 * NEVER throws unhandled rejections and NEVER disrupts core ERP functionality if national internet occurs.
 */
export async function runAutoInquiryForPurchaseRequest({
    requestId,
    getDb,
    saveDb,
    aiService,
    pwa,
    broadcastNotification = null,
    mode = 'auto_on_create', // 'auto_on_create' | 'manual_retry'
    actor = null,
    bypassCircuitBreaker = false,
    maxSuppliersOverride = null,
    lineIdOverride = null
}) {
    const reqKey = String(requestId || '').trim();
    if (!reqKey) return { ok: false, reason: 'missing_request_id' };

    // Prevent duplicate concurrent execution for the same purchase request
    if (activeInquiryRequestIds.has(reqKey)) {
        return { ok: false, reason: 'already_running' };
    }
    if (activeInquiryRequestIds.size >= MAX_CONCURRENT_AUTO_INQUIRIES && mode === 'auto_on_create') {
        const busyPayload = {
            status: 'deferred_busy',
            mode,
            triggeredAt: new Date().toISOString(),
            completedAt: new Date().toISOString(),
            message: 'در حال حاضر ۲ استعلام هوشمند دیگر در حال اجراست؛ می‌توانید با دکمه «اجرای مجدد استعلام» این درخواست را استعلام بگیرید.'
        };
        saveInquiryStateToPurchaseRequest({ getDb, saveDb, requestId: reqKey, inquiryPayload: busyPayload });
        return { ok: false, reason: 'concurrency_limit', inquiry: busyPayload };
    }

    const dbSnap = getDb();
    const pr = (dbSnap?.purchaseRequests || []).find((r) => String(r.id) === reqKey);
    if (!pr) return { ok: false, reason: 'request_not_found' };

    // Read Purchasing WhatsApp / Auto-Inquiry Config safely
    const autoCfg = typeof pwa?.getAutoInquiryConfig === 'function'
        ? pwa.getAutoInquiryConfig()
        : { enabledOnCreate: true, autoSendWhatsApp: true, maxSuppliers: 4, crawlWebsites: true, excludeAggregators: true };

    if (mode === 'auto_on_create' && (!autoCfg.enabledOnCreate || pr.skipAutoAiInquiry === true)) {
        return { ok: true, skipped: true, reason: 'disabled' };
    }

    // Check API key availability early
    const apiKey = aiService?.getActiveGeminiApiKey ? aiService.getActiveGeminiApiKey() : '';
    if (!apiKey) {
        const noKeyPayload = {
            status: 'offline_national_net',
            mode,
            triggeredAt: new Date().toISOString(),
            completedAt: new Date().toISOString(),
            nationalInternetMode: false,
            message: 'کلید هوش مصنوعی Gemini در تنظیمات سیستم تعریف نشده است؛ درخواست خرید بدون مشکل ثبت شد.'
        };
        saveInquiryStateToPurchaseRequest({ getDb, saveDb, requestId: reqKey, inquiryPayload: noKeyPayload });
        return { ok: false, reason: 'no_api_key', inquiry: noKeyPayload };
    }

    // Fast pre-flight check for National Internet circuit breaker
    if (bypassCircuitBreaker) {
        resetNationalInternetCircuit();
    }
    const guard = getNationalInternetGuardStatus();
    if (guard.circuitOpen && !bypassCircuitBreaker) {
        const offlinePayload = {
            status: 'offline_national_net',
            mode,
            triggeredAt: new Date().toISOString(),
            completedAt: new Date().toISOString(),
            nationalInternetMode: true,
            message: `اینترنت بین‌الملل موقتاً در دسترس نیست (وضعیت نت ملی). درخواست خرید با موفقیت ثبت شد و فقط استعلام هوشمند آنلاین غیرفعال است.`
        };
        saveInquiryStateToPurchaseRequest({ getDb, saveDb, requestId: reqKey, inquiryPayload: offlinePayload });
        return { ok: true, offline: true, inquiry: offlinePayload };
    }

    activeInquiryRequestIds.add(reqKey);
    const triggeredAt = new Date().toISOString();

    // Mark running immediately so UI shows real-time progress
    saveInquiryStateToPurchaseRequest({
        getDb,
        saveDb,
        requestId: reqKey,
        inquiryPayload: {
            status: 'running',
            mode,
            triggeredAt,
            message: 'ایجنت هوش مصنوعی در حال جستجوی وب‌سایت‌های واقعی تامین‌کنندگان و استخراج شماره تماس‌ها است...'
        }
    });

    const executePipeline = async () => {
        const itemsList = Array.isArray(pr.items) && pr.items.length > 0
            ? pr.items.filter((it) => it && String(it.itemName || '').trim())
            : (pr.itemName ? [{
                itemName: pr.itemName,
                quantity: pr.quantity || 1,
                unit: pr.unit || 'عدد',
                specifications: pr.specifications || pr.breakdownDescription || '',
                itemCode: pr.itemCodeAssigned || '',
                category: pr.category || ''
            }] : []);

        if (itemsList.length === 0) {
            const emptyPayload = {
                status: 'no_suppliers_found',
                mode,
                triggeredAt,
                completedAt: new Date().toISOString(),
                message: 'قلم کالایی برای استعلام هوشمند در این درخواست ثبت نشده است.'
            };
            saveInquiryStateToPurchaseRequest({ getDb, saveDb, requestId: reqKey, inquiryPayload: emptyPayload });
            return emptyPayload;
        }

        const limitedItems = itemsList.slice(0, 3); // Keep auto-inquiry fast & focused
        const additionalNotes = [
            pr.machinery ? `دستگاه: ${pr.machinery}` : '',
            pr.breakdownDescription ? `توضیح فنی: ${pr.breakdownDescription}` : '',
            pr.urgency ? `فوریت: ${pr.urgency}` : ''
        ].filter(Boolean).join(' | ');

        let totalCrawledSites = 0;
        let hitNationalNet = false;
        const collectedRaw = [];

        for (let i = 0; i < limitedItems.length; i++) {
            const it = limitedItems[i];
            const res = await discoverRealSuppliersAndCrawl({
                aiService,
                getDb,
                item: {
                    itemName: String(it.itemName || '').trim(),
                    specifications: String(it.specifications || '').trim(),
                    itemCode: String(it.itemCode || '').trim(),
                    quantity: Number(it.quantity) || 1,
                    unit: String(it.unit || 'عدد').trim(),
                    category: String(pr.category || '').trim()
                },
                items: limitedItems,
                additionalNotes,
                crawlWebsites: autoCfg.crawlWebsites !== false,
                excludeAggregators: autoCfg.excludeAggregators !== false,
                bypassCircuitBreaker: i === 0 ? bypassCircuitBreaker : false
            });

            totalCrawledSites += Number(res?.crawledSitesCount || 0);
            if (res?.nationalInternetMode) {
                hitNationalNet = true;
                break; // Immediately stop further items on national internet
            }
            if (Array.isArray(res?.suppliers)) {
                for (const s of res.suppliers) {
                    collectedRaw.push({ ...s, itemIndex: i, itemName: String(it.itemName || '').trim() });
                }
            }
        }

        // If international internet failed right away and zero web suppliers were found, degrade cleanly
        if (hitNationalNet && collectedRaw.length === 0) {
            const offlinePayload = {
                status: 'offline_national_net',
                mode,
                triggeredAt,
                completedAt: new Date().toISOString(),
                nationalInternetMode: true,
                crawledSitesCount: totalCrawledSites,
                suppliersFoundCount: 0,
                mobileExtractedCount: 0,
                whatsappQueuedCount: 0,
                whatsappDryRunCount: 0,
                whatsappBlockedCount: 0,
                suppliers: [],
                message: 'به دلیل قطع اینترنت بین‌الملل (نت ملی)، سرویس استعلام آنلاین هوش مصنوعی موقتاً متوقف شد. درخواست خرید با موفقیت ثبت شده و سیستم بدون خطا فعال است.'
            };
            saveInquiryStateToPurchaseRequest({ getDb, saveDb, requestId: reqKey, inquiryPayload: offlinePayload });
            return offlinePayload;
        }

        // Deduplicate across items
        const dedupSet = new Set();
        const uniqueSuppliers = [];
        for (const s of collectedRaw) {
            if (!s?.name) continue;
            const normMob = pwa?.normalizePhoneForWhatsApp ? pwa.normalizePhoneForWhatsApp(String(s.mobile || s.whatsappPhone || '')) : '';
            const dom = extractBaseDomain(s.website || '');
            const key = normMob ? `p:${normMob}` : (dom ? `d:${dom}` : `n:${String(s.name).trim().toLowerCase()}`);
            if (dedupSet.has(key)) continue;
            dedupSet.add(key);
            uniqueSuppliers.push(s);
        }

        // Prioritize verified website mobile numbers first
        uniqueSuppliers.sort((a, b) => {
            const sa = (a.verifiedFromWebsite && a.mobile ? 4 : 0) + (a.mobile ? 2 : 0) + (a.landline ? 1 : 0);
            const sb = (b.verifiedFromWebsite && b.mobile ? 4 : 0) + (b.mobile ? 2 : 0) + (b.landline ? 1 : 0);
            return sb - sa;
        });

        // Resolve target WhatsApp line (explicit override -> actor's assigned line -> preferredLineId -> first ready line)
        const lineRes = typeof pwa?.resolveTargetLineForSend === 'function'
            ? pwa.resolveTargetLineForSend({
                requestedLineId: lineIdOverride || '',
                userId: actor?.id || '',
                isAdmin: Boolean(actor?.isAdmin),
                preferReady: true
            })
            : { ok: true, lineId: 'line_1' };
        const targetLineId = lineRes.ok ? lineRes.lineId : 'line_1';

        // Check Purchasing WhatsApp state safely for the resolved line
        const waSnap = pwa?.getAgentStatusSnapshot
            ? pwa.getAgentStatusSnapshot(null, targetLineId)
            : { connected: false, paused: false, dryRunMode: false, lineId: targetLineId, lineLabel: 'خط واتساپ خرید ۱' };
        const waConnected = Boolean(waSnap.connected);
        const waPaused = Boolean(waSnap.paused);
        const waDryRun = Boolean(waSnap.dryRunMode);
        const targetLineLabel = waSnap.lineLabel || targetLineId;
        const maxSuppliers = Math.max(1, Math.min(30, Number(maxSuppliersOverride || autoCfg.maxSuppliers || 4)));
        const shouldSendWa = autoCfg.autoSendWhatsApp !== false;

        let mobileExtractedCount = 0;
        let whatsappQueuedCount = 0;
        let whatsappDryRunCount = 0;
        let whatsappBlockedCount = 0;
        let sentSlotCount = 0;

        const supplierReports = [];
        const sourceInfo = {
            source: 'auto_ai_agent',
            agentLabel: mode === 'manual_retry' ? `استعلام هوشمند دستی (${actor?.username || 'user'})` : 'ایجنت خودکار درخواست خرید',
            username: actor?.username || pr.requester || 'auto_agent',
            userId: actor?.id || 'system_auto_agent',
            isAdmin: Boolean(actor?.isAdmin),
            lineId: targetLineId,
            preferReady: true
        };

        for (const sup of uniqueSuppliers.slice(0, Math.max(15, maxSuppliers + 6))) {
            const rawMob = String(sup.mobile || sup.whatsappPhone || '').trim();
            const hasValidMob = Boolean(rawMob) && !(pwa?.isPlaceholderOrSequentialPhone ? pwa.isPlaceholderOrSequentialPhone(rawMob) : isFakeOrSequentialNumber(rawMob));

            const reportItem = {
                name: String(sup.name || '').slice(0, 100),
                website: String(sup.website || '').slice(0, 300),
                crawledUrl: String(sup.crawledUrl || '').slice(0, 300),
                mobile: hasValidMob ? rawMob : '',
                landline: String(sup.landline || '').slice(0, 30),
                city: String(sup.city || '').slice(0, 60),
                estimatedPrice: String(sup.estimatedPrice || '').slice(0, 60),
                verifiedFromWebsite: Boolean(sup.verifiedFromWebsite),
                phoneSource: String(sup.phoneSource || ''),
                itemName: String(sup.itemName || '').slice(0, 100),
                whatsappStatus: 'no_mobile',
                jobId: undefined,
                whatsappReason: ''
            };

            if (!hasValidMob) {
                reportItem.whatsappStatus = 'no_mobile';
                reportItem.whatsappReason = sup.landline ? 'فقط تلفن ثابت در سایت یافت شد (قابل تماس تلفنی)' : 'شماره موبایل در سایت یافت نشد';
                supplierReports.push(reportItem);
                continue;
            }

            mobileExtractedCount++;

            if (!shouldSendWa) {
                reportItem.whatsappStatus = 'found_only';
                reportItem.whatsappReason = 'ارسال خودکار واتساپ در تنظیمات غیرفعال است (آماده ارسال دستی)';
                supplierReports.push(reportItem);
                continue;
            }

            if (sentSlotCount >= maxSuppliers) {
                reportItem.whatsappStatus = 'skipped_limit';
                reportItem.whatsappReason = `سقف ارسال خودکار هر درخواست (${maxSuppliers} فروشنده) تکمیل شد`;
                supplierReports.push(reportItem);
                continue;
            }

            if (waPaused) {
                whatsappBlockedCount++;
                reportItem.whatsappStatus = 'paused';
                reportItem.whatsappReason = 'صف ارسال واتساپ خرید توسط مدیر متوقف شده است (Kill Switch)';
                supplierReports.push(reportItem);
                continue;
            }

            if (!waConnected && !waDryRun) {
                reportItem.whatsappStatus = 'wa_not_connected';
                reportItem.whatsappReason = 'واتساپ خرید متصل نیست (یا نت ملی فعال است) — شماره استخراج و ذخیره شد';
                supplierReports.push(reportItem);
                continue;
            }

            const targetItems = sup.itemName
                ? [{ ...(limitedItems[sup.itemIndex || 0] || {}), itemName: sup.itemName }]
                : limitedItems;

            const rfqText = pwa.buildPersonalizedSupplierRfq({
                supplierName: sup.name,
                requestNumber: pr.requestNumber || pr.id,
                items: targetItems,
                additionalNotes,
                variantIndex: sentSlotCount
            });

            const enq = pwa.enqueueOutboundMessage(
                {
                    phone: rawMob,
                    message: rfqText,
                    lineId: targetLineId,
                    supplierName: sup.name,
                    requestRef: pr.requestNumber || pr.id
                },
                sourceInfo
            );
            sentSlotCount++;

            if (enq.ok) {
                const isDry = enq.data?.status === 'dry_run';
                if (isDry) whatsappDryRunCount++;
                else whatsappQueuedCount++;
                reportItem.whatsappStatus = isDry ? 'dry_run' : 'queued';
                reportItem.jobId = enq.data?.jobId;
                reportItem.whatsappReason = isDry
                    ? 'حالت تست (Dry-Run) — در لاگ ثبت شد'
                    : 'با فاصله ضد بن در صف ارسال واتساپ قرار گرفت';
            } else {
                whatsappBlockedCount++;
                reportItem.whatsappStatus = 'blocked';
                reportItem.whatsappReason = enq.error || 'توسط قواعد ضد بن یا لیست مجاز محدود شد';
            }
            supplierReports.push(reportItem);
        }

        // Determine final status & user-friendly Persian summary
        let finalStatus = 'completed';
        let summaryMsg = '';

        if (hitNationalNet) {
            finalStatus = 'offline_national_net';
            summaryMsg = `وضعیت نت ملی تشخیص داده شد (${uniqueSuppliers.length} مورد از سوابق داخلی بررسی شد). سیستم بدون خطا فعال است.`;
        } else if (uniqueSuppliers.length === 0) {
            finalStatus = 'no_suppliers_found';
            summaryMsg = 'وب‌سایت تامین‌کننده مستقیمی برای مشخصات این کالا یافت نشد؛ می‌توانید با کلیدواژه دقیق‌تر مجدداً جستجو کنید.';
        } else if (whatsappQueuedCount > 0) {
            finalStatus = 'completed';
            summaryMsg = `${totalCrawledSites} سایت بررسی و ${uniqueSuppliers.length} تامین‌کننده واقعی شناسایی شد؛ ${whatsappQueuedCount} پیام استعلام قیمت در صف امن واتساپ خرید قرار گرفت.`;
        } else if (whatsappDryRunCount > 0) {
            finalStatus = 'completed';
            summaryMsg = `${totalCrawledSites} سایت بررسی شد و ${whatsappDryRunCount} پیام استعلام در حالت تست (Dry-Run) ثبت گردید.`;
        } else if (!waConnected && mobileExtractedCount > 0 && shouldSendWa) {
            finalStatus = 'found_wa_offline';
            summaryMsg = `${totalCrawledSites} سایت بررسی و ${mobileExtractedCount} شماره موبایل واقعی استخراج شد، اما خط واتساپ خرید متصل نیست (یا اینترنت بین‌الملل محدود است).`;
        } else if (waPaused && mobileExtractedCount > 0) {
            finalStatus = 'paused';
            summaryMsg = `${mobileExtractedCount} شماره موبایل واقعی استخراج شد اما صف ارسال واتساپ متوقف (Kill Switch) است.`;
        } else {
            finalStatus = 'completed';
            summaryMsg = `${totalCrawledSites} سایت بررسی و ${uniqueSuppliers.length} تامین‌کننده واقعی (${mobileExtractedCount} دارای موبایل) شناسایی شد.`;
        }

        const finalPayload = {
            id: crypto.randomBytes(6).toString('hex'),
            status: finalStatus,
            mode,
            lineId: targetLineId,
            lineLabel: targetLineLabel,
            triggeredAt,
            completedAt: new Date().toISOString(),
            nationalInternetMode: hitNationalNet,
            waConnected,
            dryRunMode: waDryRun,
            crawledSitesCount: totalCrawledSites,
            suppliersFoundCount: uniqueSuppliers.length,
            mobileExtractedCount,
            whatsappQueuedCount,
            whatsappDryRunCount,
            whatsappBlockedCount,
            suppliers: supplierReports,
            message: summaryMsg
        };

        saveInquiryStateToPurchaseRequest({ getDb, saveDb, requestId: reqKey, inquiryPayload: finalPayload });

        // Optionally send non-blocking ERP notification when real WhatsApp RFQs were queued
        if (typeof broadcastNotification === 'function' && (whatsappQueuedCount > 0 || mobileExtractedCount > 0)) {
            try {
                await broadcastNotification(
                    `🤖 استعلام هوشمند درخواست خرید #${pr.requestNumber || pr.id}`,
                    summaryMsg,
                    `/purchase?requestId=${encodeURIComponent(pr.id)}`,
                    ['admin', 'ceo', 'manager', 'commercial', 'purchasing']
                );
            } catch {}
        }

        return finalPayload;
    };

    try {
        const result = await Promise.race([
            executePipeline(),
            new Promise((_, reject) =>
                setTimeout(() => reject(new Error('AI_NETWORK_TIMEOUT: مهلت کلی استعلام هوشمند به پایان رسید')), HARD_INQUIRY_TIMEOUT_MS)
            )
        ]);
        return { ok: true, inquiry: result };
    } catch (err) {
        const isNetErr = isNetworkOrNationalInternetError(err);
        if (isNetErr) {
            recordNetworkFailure(err?.message || 'timeout');
        }
        const safePayload = {
            status: isNetErr ? 'offline_national_net' : 'error',
            mode,
            triggeredAt,
            completedAt: new Date().toISOString(),
            nationalInternetMode: isNetErr,
            message: isNetErr
                ? 'به دلیل محدودیت اینترنت بین‌الملل (نت ملی) یا تایم‌اوت شبکه، استعلام هوشمند متوقف شد. درخواست خرید با موفقیت ذخیره شده و سیستم بدون مشکل فعال است.'
                : `استعلام هوشمند تکمیل نشد (${String(err?.message || 'خطای غیرمنتظره').slice(0, 140)}). سایر بخش‌های سیستم بدون مشکل فعال هستند.`
        };
        saveInquiryStateToPurchaseRequest({ getDb, saveDb, requestId: reqKey, inquiryPayload: safePayload });
        return { ok: false, offline: isNetErr, inquiry: safePayload };
    } finally {
        activeInquiryRequestIds.delete(reqKey);
    }
}
