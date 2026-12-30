#!/usr/bin/env python3
"""
Strictly offline, low-RAM/low-CPU, 100% NATIVE PERSIAN (Farsi) multi-engine ensemble ONNX runner for Delkam OCR.

Cooperative Persian-native offline engines (each optional — only selected engines are loaded into RAM):
  1. bina-printed   — Reza2kn/Bina-0.4-Rizeh-ONNX-INT4 (printed Persian cheques, bank names, receipts, invoices)
  2. bina-numeric   — Reza2kn/Bina-0.4-Rizeh-ONNX-INT4 (numeric_math: serials, Sayadi 16-digit ID, IBAN, dates, amounts)
  3. bina-body      — Reza2kn/Bina-0.4-Rizeh-ONNX-INT4 (body/body95k: Persian body text & handwriting)
  4. bina-degraded  — Reza2kn/Bina-0.4-Rizeh-ONNX-INT4 (degraded: noisy/faded/purple Sayadi scans)
  5. ketab-ocr      — iw4p/ketab-ocr (5.6M-param pure ONNX Persian printed text & RTL line specialist)
  6. crnn           — User's Colab-tuned Persian text & handwriting CRNN (hezarai/crnn-base-fa-v2 + MR3z4)
  7. craft          — Optional neural CRAFT text-line detector (det_craft.onnx)
  8. trocr          — Optional Transformer Persian handwriting model (invoked selectively to stay low-RAM)
  9. digits-hoda    — Sayadi 6-zone printed/handwritten digit extractor (rec_digits_hoda.onnx)

Design guarantees:
  - 100% NATIVE PERSIAN (zero Arabic-only models).
  - 100% OFFLINE (HF_HUB_OFFLINE=1, zero cloud/API calls).
  - Strictly bounded CPU threads (TINYOCR_MAX_THREADS / --max-threads, default <= 2).
  - Low-RAM ONNXRuntime options (ORT_SEQUENTIAL, enable_cpu_mem_arena=False).
  - Selective loading via --engines (unselected models are NEVER loaded into RAM).
  - Visual full-image-first scanning — never touches QR code.
  - Ensemble voting + Iranian Mod-97 IBAN, 16-digit Sayadi ID & Jalali date validation.

CLI contract (invoked by backend/offline-ocr-service.js):
  python scripts/tinyocr-runner.py --image <path> --model-dir models/ocr/tinyocr --mode sayadi_cheque|receipt|invoice|document [--engines ...] [--max-threads 2] [--probe-helpers]

Outputs a single JSON line to stdout.
"""
import argparse
import importlib.util
import json
import os
import re
import sys

# Recalibrated coordinates (x, y, w, h in [0..1]) aligned with the real purple Sayadi cheque sheet
# Matches SAYADI_CHEQUE_ZONES in backend/offline-ocr-service.js and DEFAULT_ZONES in SayadiChequeScanModal.tsx
# Note: "qr" is used ONLY as a physical geometric anchor landmark — NEVER decoded as primary data!
ZONES = {
    "qr": (0.04, 0.13, 0.12, 0.23),
    "serial": (0.16, 0.13, 0.24, 0.11),
    "sayadiId": (0.16, 0.23, 0.26, 0.11),
    "bankHeader": (0.38, 0.05, 0.26, 0.19),
    "date": (0.65, 0.13, 0.23, 0.13),
    "bodyWords": (0.05, 0.33, 0.90, 0.30),
    "amount": (0.03, 0.64, 0.44, 0.17),
    "signature": (0.60, 0.50, 0.36, 0.36),
    "iban": (0.10, 0.80, 0.80, 0.15),
}

CANONICAL_CHEQUE_W = 1600
CANONICAL_CHEQUE_H = 760
LAYOUT_ZONE_KEYS = ("qr", "serial", "sayadiId", "bankHeader", "date", "bodyWords", "amount", "signature", "iban")

_PERSIAN_ARABIC_DIGITS = str.maketrans("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩", "01234567890123456789")
_PERSIAN_CHAR_MAP = str.maketrans({
    "ي": "ی",
    "ى": "ی",
    "ئ": "ی",
    "ك": "ک",
    "ة": "ه",
    "ؤ": "و",
    "إ": "ا",
    "أ": "ا",
    "ٱ": "ا",
    "\u200c": " ",
    "،": ",",
    "٬": ",",
    "٫": ".",
    "–": "-",
    "—": "-",
    "−": "-",
    "：": ":",
    "|": "/",
})
_PERSIAN_SPECIFIC_LETTERS = set("پچژگیک")

BINA_ROLE_CANDIDATES = {
    "bina-printed": ("printed",),
    "bina-numeric": ("numeric_math", "numeric"),
    "bina-body": ("body95k", "body"),
    "bina-degraded": ("degraded",),
}

ALLOWED_ENGINES = {
    "bina-printed",
    "bina-numeric",
    "bina-body",
    "bina-degraded",
    "ketab-ocr",
    "crnn",
    "trocr",
    "craft",
    "digits-hoda",
}


def get_default_max_threads(requested=None):
    """Cap CPU threads strictly so low-core production servers stay responsive."""
    env_val = os.environ.get("TINYOCR_MAX_THREADS", "").strip()
    if requested is not None:
        raw = requested
    elif env_val.isdigit():
        raw = int(env_val)
    else:
        raw = 2
    cpu = os.cpu_count() or 1
    return max(1, min(int(raw), cpu, 4))


def apply_low_cpu_env(max_threads):
    """Bound BLAS/OMP thread pools and enforce strictly offline HuggingFace cache."""
    t_str = str(max_threads)
    os.environ.setdefault("OMP_NUM_THREADS", t_str)
    os.environ.setdefault("OPENBLAS_NUM_THREADS", t_str)
    os.environ.setdefault("MKL_NUM_THREADS", t_str)
    os.environ.setdefault("VECLIB_MAXIMUM_THREADS", t_str)
    os.environ.setdefault("NUMEXPR_NUM_THREADS", t_str)
    os.environ.setdefault("HF_HUB_OFFLINE", "1")
    os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")


def make_low_ram_session_options(ort, max_threads):
    """Build low-RAM, thread-bounded ONNX Runtime SessionOptions."""
    so = ort.SessionOptions()
    so.intra_op_num_threads = int(max_threads)
    so.inter_op_num_threads = 1
    if hasattr(ort, "ExecutionMode") and hasattr(ort.ExecutionMode, "ORT_SEQUENTIAL"):
        so.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
    so.enable_cpu_mem_arena = False
    so.enable_mem_pattern = True
    if hasattr(ort, "GraphOptimizationLevel") and hasattr(ort.GraphOptimizationLevel, "ORT_ENABLE_ALL"):
        so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    return so


def create_ort_session(ort, model_path, max_threads):
    so = make_low_ram_session_options(ort, max_threads)
    return ort.InferenceSession(model_path, sess_options=so, providers=["CPUExecutionProvider"])


def _get_bina_dir(model_dir):
    return os.path.join(os.path.dirname(os.path.abspath(model_dir)), "bina_rizeh_int4") if model_dir else ""


def _find_bina_component_files(bina_dir, engine_id):
    """Locate quantized ONNX model and vocab.json for a Bina-0.4-Rizeh component."""
    if not bina_dir or not os.path.isdir(bina_dir):
        return None
    comp_root = os.path.join(bina_dir, "components")
    if not os.path.isdir(comp_root):
        return None
    for folder_name in BINA_ROLE_CANDIDATES.get(engine_id, ()):
        base = os.path.join(comp_root, folder_name)
        if not os.path.isdir(base):
            continue
        onnx_file = ""
        vocab_file = ""
        for root, _, files in os.walk(base):
            for fn in sorted(files):
                full = os.path.join(root, fn)
                if not onnx_file and fn == "recognizer-w4-block16.onnx":
                    onnx_file = full
                elif not onnx_file and fn.endswith(".onnx"):
                    onnx_file = full
                if not vocab_file and fn == "vocab.json":
                    vocab_file = full
        if onnx_file and vocab_file:
            return {"onnx": onnx_file, "vocab": vocab_file, "role": folder_name}
    return None


def probe_helpers(model_dir=""):
    """Fast, zero-allocation probe of installed native Persian offline helper engines & layout detector."""
    has_ketab = importlib.util.find_spec("ketab_ocr") is not None
    has_ort = importlib.util.find_spec("onnxruntime") is not None
    has_cv2 = importlib.util.find_spec("cv2") is not None
    ketab_cache_dir = os.path.join(os.path.dirname(os.path.abspath(model_dir)), "ketab_ocr_cache") if model_dir else ""
    bina_dir = _get_bina_dir(model_dir)
    bina_roles = {}
    for eng_id in BINA_ROLE_CANDIDATES:
        bina_roles[eng_id] = _find_bina_component_files(bina_dir, eng_id) is not None
    layout_anchors_path = os.path.join(model_dir, "sayadi_layout_anchors.json") if model_dir else ""
    layout_model_path = os.path.join(model_dir, "det_layout_sayadi.onnx") if model_dir else ""
    has_layout_anchors = bool(layout_anchors_path and os.path.isfile(layout_anchors_path))
    has_layout_model = bool(layout_model_path and os.path.isfile(layout_model_path))
    return {
        "onnxruntime": has_ort,
        "opencv": has_cv2,
        "ketabOcr": has_ketab,
        "ketabCachePresent": bool(ketab_cache_dir and os.path.isdir(ketab_cache_dir)),
        "binaDirPresent": bool(bina_dir and os.path.isdir(bina_dir)),
        "binaPrinted": bina_roles["bina-printed"],
        "binaNumeric": bina_roles["bina-numeric"],
        "binaBody": bina_roles["bina-body"],
        "binaDegraded": bina_roles["bina-degraded"],
        "binaReady": any(bina_roles.values()),
        "layoutAnchorsPresent": has_layout_anchors,
        "layoutModelPresent": has_layout_model,
        "layoutDetectorReady": bool(has_cv2 or (has_ort and has_layout_model)),
        "lowRamMode": True,
    }


def normalize_persian_ocr(text):
    if not text:
        return ""
    s = str(text).translate(_PERSIAN_CHAR_MAP)
    s = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", " ", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def to_ascii_digits(text):
    return normalize_persian_ocr(text).translate(_PERSIAN_ARABIC_DIGITS)


def iban_mod97_valid(iban_str):
    """Validate Iranian Sheba (IR + 24 digits) using ISO-13616 Mod-97 checksum."""
    compact = re.sub(r"[^A-Z0-9]", "", to_ascii_digits(iban_str).upper())
    if not re.fullmatch(r"IR\d{24}", compact):
        return False
    rearranged = compact[4:] + compact[:4]
    numeric = rearranged.replace("I", "18").replace("R", "27")
    try:
        return int(numeric) % 97 == 1
    except ValueError:
        return False


def extract_valid_iban(text):
    compact = re.sub(r"[\s\-]", "", to_ascii_digits(text).upper())
    for m in re.finditer(r"IR\d{24}", compact):
        cand = m.group(0)
        if iban_mod97_valid(cand):
            return cand
    return ""


def extract_sayadi_id(text):
    # Scan line-by-line so separators never cross newlines into dates/amounts
    for line in str(text or "").splitlines():
        t = to_ascii_digits(line)
        for m in re.finditer(r"(?<!\d)(?<!IR)(\d{16})(?!\d)", t):
            cand = m.group(1)
            if not cand.startswith(("13", "14")):
                return cand
        for m in re.finditer(r"(?<!\d)(\d{6})[ \t\-/]+(\d{10})(?!\d)", t):
            joined = m.group(1) + m.group(2)
            if not joined.startswith(("13", "14")):
                return joined
        for m in re.finditer(r"(?<!\d)(\d{4})[ \t\-/]+(\d{4})[ \t\-/]+(\d{4})[ \t\-/]+(\d{4})(?!\d)", t):
            joined = "".join(m.groups())
            if not joined.startswith(("13", "14")):
                return joined
        for m in re.finditer(r"(?<!\d)(\d{4})[ \t\-/]+(\d{12})(?!\d)", t):
            joined = m.group(1) + m.group(2)
            if not joined.startswith(("13", "14")):
                return joined
        lbl = re.search(r"(?:صیادی|شناسه)[^\d\n]{0,18}([\d \t\-/]{16,24})", t)
        if lbl:
            d = re.sub(r"\D", "", lbl.group(1))
            if len(d) == 16:
                return d
    return ""


def extract_jalali_date(text):
    t = to_ascii_digits(text)
    for m in re.finditer(r"(?<!\d)(1[34]\d{2})\s*[/\-.]\s*(\d{1,2})\s*[/\-.]\s*(\d{1,2})(?!\d)", t):
        yy, mm, dd = int(m.group(1)), int(m.group(2)), int(m.group(3))
        if 1380 <= yy <= 1420 and 1 <= mm <= 12 and 1 <= dd <= 31:
            if mm > 6 and dd > 30:
                continue
            return f"{yy}/{mm:02d}/{dd:02d}"
    return ""


def extract_serial(text, sayadi_id=""):
    t = to_ascii_digits(text)
    for m in re.finditer(r"(?<![\d/])(\d{3,7})\s*[/\\]\s*(\d{4,8})(?![\d/])", t):
        left, right = m.group(1), m.group(2)
        if len(left) == 4 and re.fullmatch(r"1[34]\d{2}", left) and len(right) <= 4:
            continue
        if sayadi_id and (left + right) == sayadi_id:
            continue
        if len(left) == 3 and len(right) == 3:
            continue
        return f"{left}/{right}"
    lbl = re.search(r"(?:سریال|سری)[^\d]{0,14}(\d{3,7})\s*[/\\\-\s]\s*(\d{4,8})", t)
    if lbl:
        return f"{lbl.group(1)}/{lbl.group(2)}"
    return ""


def extract_amount_rial(text, sayadi_id="", iban=""):
    t = to_ascii_digits(text)
    iban_digits = re.sub(r"\D", "", iban or "")

    def _parse(raw_num, is_toman=False):
        cleaned = re.sub(r"\D", "", str(raw_num or ""))
        if len(cleaned) < 5 or len(cleaned) > 15:
            return 0
        if sayadi_id and cleaned == sayadi_id:
            return 0
        if iban_digits and len(cleaned) >= 8 and cleaned in iban_digits:
            return 0
        val = int(cleaned)
        if val < 10000:
            return 0
        return val * 10 if is_toman else val

    cands = []
    for m in re.finditer(r"مبلغ[^\d#*]{0,20}([\d,.\s/]{5,22})", t):
        v = _parse(m.group(1))
        if v >= 100000:
            cands.append((3.2, v))
    for m in re.finditer(r"([\d,.\s/]{5,22})\s*(ریال|تومان|تومن)", t):
        v = _parse(m.group(1), is_toman=m.group(2) != "ریال")
        if v >= 100000:
            cands.append((3.0, v))
    for m in re.finditer(r"[#*]\s*([\d,./ ]{6,22})\s*[#*]?", t):
        v = _parse(m.group(1))
        if v >= 100000:
            cands.append((2.6, v))
    for m in re.finditer(r"(?<!\d)(\d{1,3}(?:[,./]\d{3}){2,4})(?!\d)", t):
        v = _parse(m.group(1))
        if v >= 100000:
            cands.append((2.2, v))
    for m in re.finditer(r"(?<!\d)(\d{1,3}(?:,\d{3}){1,4})(?!\d)", t):
        v = _parse(m.group(1))
        if v >= 1000000:
            cands.append((1.6, v))
    if not cands:
        return 0
    cands.sort(key=lambda x: (x[0], x[1]), reverse=True)
    return cands[0][1]


def derive_account_from_iban(iban_str):
    if not iban_mod97_valid(iban_str):
        return ""
    bban_acc = iban_str[8:]
    m = re.match(r"^[01]0{4,}([1-9]\d{4,13})$", bban_acc)
    derived = m.group(1) if m else bban_acc.lstrip("0")
    return derived if 5 <= len(derived) <= 16 else ""


def _canonical_vote_key(text):
    t = to_ascii_digits(text).lower()
    digits = re.sub(r"\D", "", t)
    if len(digits) >= 5 and len(digits) >= max(4, len(re.sub(r"\s+", "", t)) // 2):
        return "d:" + digits
    return "t:" + re.sub(r"[^a-z\u0600-\u06ff0-9]", "", t)


def score_line_candidate(text, engine_name, mode="sayadi_cheque", agreement_count=1, raw_conf=0.0):
    """Domain-aware ensemble scoring across 100% native Persian engines + Iranian cheque validation."""
    norm = normalize_persian_ocr(text)
    if not norm:
        return -10.0

    score = float(raw_conf or 0.0) * 1.5
    digits = re.sub(r"\D", "", to_ascii_digits(norm))
    persian_chars = sum(1 for c in norm if "\u0600" <= c <= "\u06ff")
    has_fa_specific = any(c in _PERSIAN_SPECIFIC_LETTERS for c in norm)
    is_mostly_numeric = len(digits) >= 4 and len(digits) >= persian_chars

    eng = (engine_name or "").lower()
    if mode == "handwritten_slip":
        if "bina-body" in eng:
            score += 1.85
        elif "trocr" in eng:
            score += 1.75
        elif "crnn" in eng:
            score += 1.65
        elif "bina-degraded" in eng:
            score += 1.25
        elif "ketab" in eng:
            score += 0.65
    elif mode == "sayadi_cheque":
        if is_mostly_numeric:
            if "bina-numeric" in eng:
                score += 1.5
            elif "bina-degraded" in eng:
                score += 1.2
            elif "bina-printed" in eng:
                score += 1.1
            elif "digits" in eng:
                score += 1.05
            elif "crnn" in eng:
                score += 0.95
            elif "ketab" in eng:
                score += 0.8
        else:
            if "bina-printed" in eng:
                score += 1.45
            elif "ketab" in eng:
                score += 1.35
            elif "bina-body" in eng:
                score += 1.3
            elif "crnn" in eng:
                score += 1.25
            elif "bina-degraded" in eng:
                score += 1.15
            elif "trocr" in eng:
                score += 1.1
    else:
        if is_mostly_numeric:
            if "bina-numeric" in eng:
                score += 1.5
            elif "bina-printed" in eng:
                score += 1.25
            elif "ketab" in eng:
                score += 1.0
            elif "crnn" in eng:
                score += 0.85
        else:
            if "bina-printed" in eng:
                score += 1.45
            elif "ketab" in eng:
                score += 1.4
            elif "bina-body" in eng:
                score += 1.2
            elif "crnn" in eng:
                score += 1.1

    # Strong structural validation boosts for Iranian financial documents
    if extract_valid_iban(norm):
        score += 4.5
    if extract_sayadi_id(norm):
        score += 4.0
    if extract_jalali_date(norm):
        score += 3.0
    if extract_serial(norm):
        score += 2.2
    if extract_amount_rial(norm) >= 100000:
        score += 2.4

    # Consensus bonus when 2+ independent native Persian engines agree
    if agreement_count > 1:
        score += 1.25 * (agreement_count - 1)

    if persian_chars >= 3 and has_fa_specific:
        score += 0.4

    if len(norm) == 1:
        score -= 1.0
    return round(score, 4)


def select_ensemble_line(candidates, mode="sayadi_cheque"):
    """Choose the highest-scoring reading across multiple simultaneous native Persian engines."""
    valid = []
    for c in candidates or []:
        txt = normalize_persian_ocr(c.get("text", ""))
        if not txt:
            continue
        valid.append({
            "engine": c.get("engine", "unknown"),
            "text": txt,
            "conf": float(c.get("conf", 0.0) or 0.0),
            "key": _canonical_vote_key(txt),
        })
    if not valid:
        return "", "", 0.0, 0

    key_engines = {}
    for item in valid:
        key_engines.setdefault(item["key"], set()).add(item["engine"])

    best = None
    best_score = -999.0
    best_agree = 1
    for item in valid:
        agree = len(key_engines.get(item["key"], ()))
        sc = score_line_candidate(
            item["text"],
            item["engine"],
            mode=mode,
            agreement_count=agree,
            raw_conf=item["conf"],
        )
        if sc > best_score:
            best = item
            best_score = sc
            best_agree = agree
    return best["text"], best["engine"], round(best_score, 4), best_agree


def merge_cheque_fields(base_fields, base_confs, all_text_lines, digit_boost=0.0):
    """Full-image-first Sayadi cheque extractor merging consensus lines with 6-zone digit outputs."""
    fields = dict(base_fields or {})
    confs = dict(base_confs or {})
    joined = "\n".join(normalize_persian_ocr(x) for x in (all_text_lines or []) if x)
    if not joined:
        return fields, confs

    if not iban_mod97_valid(fields.get("iban", "")):
        ib = extract_valid_iban(joined)
        if ib:
            fields["iban"] = ib
            confs["iban"] = max(float(confs.get("iban", 0.0)), round(min(0.96, 0.90 + digit_boost), 3))

    if len(re.sub(r"\D", "", str(fields.get("sayadiId", "")))) != 16:
        sy = extract_sayadi_id(joined)
        if sy:
            fields["sayadiId"] = sy
            confs["sayadiId"] = max(float(confs.get("sayadiId", 0.0)), round(min(0.95, 0.84 + digit_boost), 3))

    if not extract_jalali_date(fields.get("dueDate", "")):
        dt = extract_jalali_date(joined)
        if dt:
            fields["dueDate"] = dt
            confs["dueDate"] = max(float(confs.get("dueDate", 0.0)), round(min(0.94, 0.82 + digit_boost), 3))

    if not fields.get("serial"):
        sr = extract_serial(joined, sayadi_id=fields.get("sayadiId", ""))
        if sr:
            fields["serial"] = sr
            confs["serial"] = max(float(confs.get("serial", 0.0)), round(min(0.92, 0.78 + digit_boost), 3))

    if not fields.get("amountRial") or int(fields.get("amountRial") or 0) < 10000:
        am = extract_amount_rial(joined, sayadi_id=fields.get("sayadiId", ""), iban=fields.get("iban", ""))
        if am >= 100000:
            fields["amountRial"] = am
            confs["amountRial"] = max(float(confs.get("amountRial", 0.0)), round(min(0.92, 0.78 + digit_boost), 3))

    if not fields.get("accountNo"):
        m_acc = re.search(r"(?:شماره\s*حساب|حساب\s*(?:جاری)?)\s*[:#\-]?\s*(\d[\d\-]{5,18})", to_ascii_digits(joined))
        if m_acc:
            acc = re.sub(r"\D", "", m_acc.group(1))
            if 6 <= len(acc) <= 18 and acc != fields.get("sayadiId", ""):
                fields["accountNo"] = acc
        if not fields.get("accountNo") and fields.get("iban"):
            derived = derive_account_from_iban(fields["iban"])
            if derived:
                fields["accountNo"] = derived

    return fields, confs


def clamp_zone(box):
    """Clamp normalized (x, y, w, h) safely inside [0..1] with non-degenerate dimensions."""
    x, y, w, h = [float(v) for v in box]
    x = max(0.0, min(0.95, x))
    y = max(0.0, min(0.95, y))
    w = max(0.03, min(1.0 - x, w))
    h = max(0.03, min(1.0 - y, h))
    return (round(x, 4), round(y, 4), round(w, 4), round(h, 4))


def zones_to_dict(zones):
    out = {}
    for k, box in (zones or {}).items():
        if len(box) != 4:
            continue
        x, y, w, h = clamp_zone(box)
        out[str(k)] = {"x": x, "y": y, "w": w, "h": h}
    return out


def order_quad_points(pts):
    """Order 4 quadrilateral vertices clockwise as (top-left, top-right, bottom-right, bottom-left)."""
    if len(pts) != 4:
        return None
    norm = [(float(p[0]), float(p[1])) for p in pts]
    sums = [p[0] + p[1] for p in norm]
    diffs = [p[0] - p[1] for p in norm]
    tl = norm[sums.index(min(sums))]
    br = norm[sums.index(max(sums))]
    tr = norm[diffs.index(max(diffs))]
    bl = norm[diffs.index(min(diffs))]
    if len({tl, tr, br, bl}) < 4:
        return None
    return [tl, tr, br, bl]


def load_layout_anchors(model_dir=""):
    """Load optional models/ocr/tinyocr/sayadi_layout_anchors.json overriding default ZONES."""
    merged = {k: tuple(v) for k, v in ZONES.items()}
    if not model_dir:
        return merged, False
    anchors_path = os.path.join(model_dir, "sayadi_layout_anchors.json")
    if not os.path.isfile(anchors_path):
        return merged, False
    try:
        with open(anchors_path, "r", encoding="utf-8") as af:
            data = json.load(af)
        raw_zones = data.get("zones", {}) if isinstance(data, dict) else {}
        loaded_any = False
        for key, val in raw_zones.items():
            if isinstance(val, (list, tuple)) and len(val) == 4:
                merged[key] = clamp_zone(val)
                loaded_any = True
            elif isinstance(val, dict) and all(c in val for c in ("x", "y", "w", "h")):
                merged[key] = clamp_zone((val["x"], val["y"], val["w"], val["h"]))
                loaded_any = True
        return merged, loaded_any
    except Exception:
        return merged, False


def align_zones_from_qr_anchor(base_zones, qr_box_norm):
    """
    Adaptively shift Sayadi field zones relative to the detected physical QR code position.
    QR is used STRICTLY as a geometric landmark (position/scale only), NEVER decoded for data!
    """
    aligned = {k: clamp_zone(v) for k, v in base_zones.items()}
    if not qr_box_norm or len(qr_box_norm) != 4:
        return aligned, False
    ref = aligned.get("qr", ZONES["qr"])
    rx, ry, rw, rh = ref
    qx, qy, qw, qh = [float(v) for v in qr_box_norm]

    # Sanity gate: reject wild false detections outside the upper-left Sayadi QR area
    if not (0.00 <= qx <= 0.28 and 0.02 <= qy <= 0.42 and 0.05 <= qw <= 0.24 and 0.09 <= qh <= 0.42):
        return aligned, False

    ref_cx, ref_cy = rx + rw * 0.5, ry + rh * 0.5
    det_cx, det_cy = qx + qw * 0.5, qy + qh * 0.5
    dx = max(-0.10, min(0.10, det_cx - ref_cx))
    dy = max(-0.10, min(0.10, det_cy - ref_cy))
    scale_x = max(0.84, min(1.18, qw / max(rw, 1e-4)))
    scale_y = max(0.84, min(1.18, qh / max(rh, 1e-4)))

    # Keep mild proportional damping so a slightly cropped QR never pushes bottom IBAN off-sheet
    eff_sx = 1.0 + (scale_x - 1.0) * 0.45
    eff_sy = 1.0 + (scale_y - 1.0) * 0.45

    out = {}
    for k, (bx, by, bw, bh) in aligned.items():
        if k == "qr":
            out[k] = clamp_zone((qx, qy, qw, qh))
            continue
        nx = ref_cx + (bx - ref_cx) * eff_sx + dx
        ny = ref_cy + (by - ref_cy) * eff_sy + dy
        nw = bw * eff_sx
        nh = bh * eff_sy
        if k == "iban":
            # Always keep wide bottom safety coverage so both accountNo & IR... IBAN stay inside
            nx = min(nx, 0.10)
            nw = max(nw, 0.80)
        out[k] = clamp_zone((nx, ny, nw, nh))
    return out, True


def _run_optional_layout_onnx(bgr, model_dir, ort, max_threads=2):
    """Optional learned tiny ONNX layout detector (det_layout_sayadi.onnx -> normalized [x,y,w,h] per zone)."""
    if ort is None or not model_dir or bgr is None or bgr.size == 0:
        return None
    model_path = os.path.join(model_dir, "det_layout_sayadi.onnx")
    if not os.path.isfile(model_path):
        return None
    cfg_path = os.path.join(model_dir, "det_layout_sayadi_config.json")
    try:
        import cv2
        import numpy as np

        cfg = {}
        if os.path.isfile(cfg_path):
            with open(cfg_path, "r", encoding="utf-8") as cf:
                cfg = json.load(cf)
        labels = cfg.get("labels") or list(LAYOUT_ZONE_KEYS)
        in_w = int(cfg.get("inputWidth", 320))
        in_h = int(cfg.get("inputHeight", 160))
        sess = create_ort_session(ort, model_path, max_threads)
        rgb = cv2.cvtColor(cv2.resize(bgr, (in_w, in_h), interpolation=cv2.INTER_LINEAR), cv2.COLOR_BGR2RGB)
        arr = (rgb.astype(np.float32) / 255.0).transpose(2, 0, 1)[None, ...]
        out = np.asarray(sess.run(None, {sess.get_inputs()[0].name: arr})[0]).reshape(-1)
        if out.size < len(labels) * 4:
            return None
        zones = {}
        for idx, name in enumerate(labels):
            vals = out[idx * 4 : idx * 4 + 4]
            if vals[2] > 0.03 and vals[3] > 0.03:
                zones[str(name)] = clamp_zone(vals)
        return zones if len(zones) >= 4 else None
    except Exception:
        return None


def _warp_purple_sayadi_quad(bgr):
    """Flatten tilted/desk-surrounded purple Sayadi cheques into canonical upright sheet (1600x760)."""
    import cv2
    import numpy as np

    h, w = bgr.shape[:2]
    warped = False
    rot_deg = 0
    try:
        hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV)
        purple_mask = cv2.inRange(hsv, (118, 18, 95), (172, 255, 255))
        purple_ratio = float(np.count_nonzero(purple_mask)) / max(float(purple_mask.size), 1.0)
        if purple_ratio > 0.07:
            k_close = cv2.getStructuringElement(cv2.MORPH_RECT, (max(7, w // 90), max(7, h // 90)))
            closed = cv2.morphologyEx(purple_mask, cv2.MORPH_CLOSE, k_close)
            contours, _ = cv2.findContours(closed, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
            if contours:
                largest = max(contours, key=cv2.contourArea)
                img_area = float(h * w)
                cnt_area = float(cv2.contourArea(largest))
                if 0.16 * img_area <= cnt_area <= 0.98 * img_area:
                    peri = cv2.arcLength(largest, True)
                    approx = cv2.approxPolyDP(largest, 0.025 * peri, True)
                    quad_pts = None
                    if len(approx) == 4:
                        quad_pts = order_quad_points(approx.reshape(4, 2))
                    else:
                        rect = cv2.minAreaRect(largest)
                        box = cv2.boxPoints(rect)
                        quad_pts = order_quad_points(box)
                    if quad_pts is not None:
                        tl, tr, br, bl = quad_pts
                        top_w = float(np.hypot(tr[0] - tl[0], tr[1] - tl[1]))
                        bot_w = float(np.hypot(br[0] - bl[0], br[1] - bl[1]))
                        left_h = float(np.hypot(bl[0] - tl[0], bl[1] - tl[1]))
                        right_h = float(np.hypot(br[0] - tr[0], br[1] - tr[1]))
                        est_w = max(top_w, bot_w)
                        est_h = max(left_h, right_h)
                        if est_w > 120 and est_h > 60:
                            is_portrait = est_h > est_w * 1.05
                            dst_w = CANONICAL_CHEQUE_H if is_portrait else CANONICAL_CHEQUE_W
                            dst_h = CANONICAL_CHEQUE_W if is_portrait else CANONICAL_CHEQUE_H
                            src_arr = np.array(quad_pts, dtype=np.float32)
                            dst_arr = np.array([[0, 0], [dst_w - 1, 0], [dst_w - 1, dst_h - 1], [0, dst_h - 1]], dtype=np.float32)
                            m_persp = cv2.getPerspectiveTransform(src_arr, dst_arr)
                            bgr = cv2.warpPerspective(bgr, m_persp, (dst_w, dst_h), flags=cv2.INTER_CUBIC)
                            warped = True
            if not warped:
                ys, xs = np.where(purple_mask > 0)
                if ys.size > 100:
                    x0, x1 = int(np.percentile(xs, 1)), int(np.percentile(xs, 99))
                    y0, y1 = int(np.percentile(ys, 1)), int(np.percentile(ys, 99))
                    bw_c, bh_c = x1 - x0, y1 - y0
                    area_ratio = (bw_c * bh_c) / max(float(h * w), 1.0)
                    if 0.16 <= area_ratio <= 0.92:
                        pad_x, pad_y = int(bw_c * 0.02), int(bh_c * 0.03)
                        bgr = bgr[max(0, y0 - pad_y):min(h, y1 + pad_y), max(0, x0 - pad_x):min(w, x1 + pad_x)]
        if bgr.shape[0] > bgr.shape[1] * 1.05:
            bgr = cv2.rotate(bgr, cv2.ROTATE_90_CLOCKWISE)
            rot_deg = 90
    except Exception:
        pass
    return bgr, warped, rot_deg


def _detect_qr_anchor_box(gray_img):
    """
    Locate QR code bounding box strictly as a physical geometric anchor!
    Uses QRCodeDetector().detect() (NEVER .decode()!) with a dark-square density fallback.
    """
    import cv2
    import numpy as np

    gh, gw = gray_img.shape[:2]
    if gh < 60 or gw < 100:
        return None
    # 1) OpenCV geometric QR quad detector (no data decoding!)
    try:
        detector = cv2.QRCodeDetector()
        ok, pts = detector.detect(gray_img)
        if ok and pts is not None and len(pts) > 0:
            p = np.asarray(pts[0], dtype=np.float32).reshape(-1, 2)
            x0, y0 = float(np.min(p[:, 0])), float(np.min(p[:, 1]))
            x1, y1 = float(np.max(p[:, 0])), float(np.max(p[:, 1]))
            box = (x0 / gw, y0 / gh, (x1 - x0) / gw, (y1 - y0) / gh)
            if 0.00 <= box[0] <= 0.28 and 0.02 <= box[1] <= 0.42 and 0.05 <= box[2] <= 0.24:
                return clamp_zone(box)
    except Exception:
        pass

    # 2) Fallback: dense square finder cluster inside the upper-left third
    try:
        roi_w, roi_h = int(gw * 0.26), int(gh * 0.48)
        sub = gray_img[:roi_h, :roi_w]
        bw = cv2.adaptiveThreshold(sub, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, 21, 10)
        k_close = cv2.getStructuringElement(cv2.MORPH_RECT, (max(5, roi_w // 28), max(5, roi_h // 28)))
        closed = cv2.morphologyEx(bw, cv2.MORPH_CLOSE, k_close)
        contours, _ = cv2.findContours(closed, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        best_box = None
        best_score = 0.0
        for cnt in contours:
            x, y, cw, ch = cv2.boundingRect(cnt)
            if cw < int(gw * 0.055) or ch < int(gh * 0.11):
                continue
            aspect = float(cw) / max(float(ch), 1.0)
            if not (0.55 <= aspect <= 1.65):
                continue
            fill = float(np.count_nonzero(bw[y:y + ch, x:x + cw])) / max(float(cw * ch), 1.0)
            if not (0.20 <= fill <= 0.80):
                continue
            sc = (cw * ch) * (1.0 - abs(1.0 - aspect) * 0.4)
            if sc > best_score:
                best_score = sc
                best_box = (x / gw, y / gh, cw / gw, ch / gh)
        return clamp_zone(best_box) if best_box is not None else None
    except Exception:
        return None


def _refine_zone_with_ink(enhanced_gray, box, expand_y=0.025):
    """Gently recenter a text/number zone vertically onto its densest ink band."""
    import numpy as np

    gh, gw = enhanced_gray.shape[:2]
    x, y, w, h = clamp_zone(box)
    py0 = max(0, int((y - expand_y) * gh))
    py1 = min(gh, int((y + h + expand_y) * gh))
    px0 = max(0, int(x * gw))
    px1 = min(gw, int((x + w) * gw))
    band = enhanced_gray[py0:py1, px0:px1]
    if band.size == 0 or band.shape[0] < 16:
        return (x, y, w, h)
    # Dark ink projection along rows
    ink_mask = band < max(90, int(np.percentile(band, 25)))
    row_sum = np.sum(ink_mask, axis=1)
    active = np.where(row_sum > max(2, int(band.shape[1] * 0.015)))[0]
    if active.size < 6:
        return (x, y, w, h)
    ry0 = py0 + int(np.percentile(active, 5))
    ry1 = py0 + int(np.percentile(active, 95))
    pad = max(4, int((ry1 - ry0) * 0.22))
    ny0 = max(py0, ry0 - pad)
    ny1 = min(py1, ry1 + pad)
    if (ny1 - ny0) < int(gh * 0.055):
        return (x, y, w, h)
    return clamp_zone((x, ny0 / gh, w, (ny1 - ny0) / gh))


def detect_sayadi_layout(bgr, enhanced_gray, ort=None, model_dir="", max_threads=2):
    """
    Hybrid strictly-offline Sayadi cheque layout detector:
      Stage A: Optional learned det_layout_sayadi.onnx model (low-RAM CPU).
      Stage B: Calibrated anchors (sayadi_layout_anchors.json) + QR geometric landmark shift + gentle ink snap.
    """
    base_zones, loaded_custom = load_layout_anchors(model_dir)
    onnx_zones = _run_optional_layout_onnx(bgr, model_dir, ort, max_threads=max_threads)
    qr_box = _detect_qr_anchor_box(enhanced_gray)
    qr_found = False

    if onnx_zones is not None:
        final_zones = {**base_zones, **onnx_zones}
        method = "onnx-layout"
        qr_found = qr_box is not None
    elif qr_box is not None:
        final_zones, qr_found = align_zones_from_qr_anchor(base_zones, qr_box)
        method = "cv-anchor-qr" if qr_found else ("anchors-json" if loaded_custom else "cv-anchor")
    else:
        final_zones = dict(base_zones)
        method = "anchors-json" if loaded_custom else "cv-anchor"

    # Light ink refinement only on narrow horizontal single-field zones (never shrink wide iban strip!)
    if onnx_zones is None:
        for zkey in ("serial", "sayadiId", "date", "amount"):
            if zkey in final_zones:
                final_zones[zkey] = _refine_zone_with_ink(enhanced_gray, final_zones[zkey], expand_y=0.02)

    return final_zones, {
        "method": method,
        "qrAnchorFound": bool(qr_found),
        "qrBox": {"x": qr_box[0], "y": qr_box[1], "w": qr_box[2], "h": qr_box[3]} if qr_box is not None else None,
        "zones": zones_to_dict(final_zones),
    }


def crop_zone(gray, box):
    h, w = gray.shape[:2]
    bx, by, bw, bh = clamp_zone(box)
    x = max(0, min(w - 1, int(bx * w)))
    y = max(0, min(h - 1, int(by * h)))
    cw = max(1, min(w - x, int(bw * w)))
    ch = max(1, min(h - y, int(bh * h)))
    return gray[y : y + ch, x : x + cw]


def softmax(logits):
    import numpy as np
    z = logits - np.max(logits)
    e = np.exp(z)
    return e / np.sum(e)


def read_digits_in_zone(crop, session, input_name, max_digits=26):
    import cv2
    import numpy as np

    if crop.size == 0:
        return "", 0.0

    ch, cw = crop.shape[:2]
    if ch < 80:
        scale = 80.0 / max(ch, 1)
        crop = cv2.resize(crop, (int(cw * scale), int(ch * scale)), interpolation=cv2.INTER_CUBIC)
        ch, cw = crop.shape[:2]

    bw = cv2.adaptiveThreshold(
        crop, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, 25, 14
    )
    h_kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (max(12, cw // 8), 1))
    v_kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (1, max(12, ch // 3)))
    h_lines = cv2.morphologyEx(bw, cv2.MORPH_OPEN, h_kernel)
    v_lines = cv2.morphologyEx(bw, cv2.MORPH_OPEN, v_kernel)
    cleaned = cv2.subtract(bw, cv2.bitwise_or(h_lines, v_lines))
    cleaned = cv2.morphologyEx(cleaned, cv2.MORPH_OPEN, np.ones((2, 2), np.uint8))

    contours, _ = cv2.findContours(cleaned, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    boxes = []
    min_h = max(8, int(ch * 0.14))
    max_h = int(ch * 0.92)
    for cnt in contours:
        x, y, bw_c, bh_c = cv2.boundingRect(cnt)
        if bh_c < min_h or bh_c > max_h or bw_c < 3 or bw_c > int(ch * 1.15) or bw_c * bh_c < 35:
            continue
        boxes.append((x, y, bw_c, bh_c))

    if not boxes:
        return "", 0.0

    boxes.sort(key=lambda b: b[0])
    dedup = []
    for b in boxes:
        if dedup and abs(b[0] - dedup[-1][0]) < max(4, min(b[2], dedup[-1][2]) // 2):
            if b[2] * b[3] > dedup[-1][2] * dedup[-1][3]:
                dedup[-1] = b
            continue
        dedup.append(b)
    dedup = dedup[:max_digits]

    digits = []
    confs = []
    for (x, y, bw_c, bh_c) in dedup:
        roi = crop[max(0, y - 2) : min(ch, y + bh_c + 2), max(0, x - 2) : min(cw, x + bw_c + 2)]
        if roi.size == 0:
            continue
        rh, rw = roi.shape[:2]
        side = max(rh, rw) + 6
        bg_val = int(np.percentile(roi, 85))
        canvas = np.full((side, side), bg_val, dtype=np.uint8)
        oy = (side - rh) // 2
        ox = (side - rw) // 2
        canvas[oy : oy + rh, ox : ox + rw] = roi
        resized = cv2.resize(canvas, (32, 32), interpolation=cv2.INTER_AREA).astype(np.float32) / 255.0
        inp = resized.reshape(1, 1, 32, 32)
        logits = session.run(None, {input_name: inp})[0][0]
        probs = softmax(logits)
        cls_id = int(np.argmax(probs))
        digits.append(str(cls_id))
        confs.append(float(probs[cls_id]))

    if not digits:
        return "", 0.0
    return "".join(digits), round(sum(confs) / len(confs), 3)


def check_signature_present(crop):
    import cv2
    import numpy as np

    if crop.size == 0:
        return None, 0.0
    bw = cv2.adaptiveThreshold(
        crop, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, 25, 14
    )
    bw = cv2.morphologyEx(bw, cv2.MORPH_OPEN, np.ones((2, 2), np.uint8))
    ink_ratio = float(np.count_nonzero(bw)) / float(bw.size)
    present = ink_ratio > 0.022
    conf = min(0.95, max(0.35, ink_ratio * 12.0)) if present else 0.55
    return present, round(conf, 3)


def _load_bina_vocab(vocab_path):
    """Support dict or list vocab.json formats used by Bina-0.4-Rizeh-ONNX-INT4 (0 = CTC blank)."""
    with open(vocab_path, "r", encoding="utf-8") as vf:
        raw = json.load(vf)
    id2ch = {}
    if isinstance(raw, list):
        for idx, tok in enumerate(raw):
            id2ch[idx + 1] = str(tok)
    elif isinstance(raw, dict):
        if "id2label" in raw and isinstance(raw["id2label"], dict):
            for k, v in raw["id2label"].items():
                id2ch[int(k)] = str(v)
        elif "tokens" in raw and isinstance(raw["tokens"], list):
            for idx, tok in enumerate(raw["tokens"]):
                id2ch[idx + 1] = str(tok)
        elif "alphabet" in raw and isinstance(raw["alphabet"], list):
            for idx, tok in enumerate(raw["alphabet"]):
                id2ch[idx + 1] = str(tok)
        elif "chars" in raw and isinstance(raw["chars"], list):
            for idx, tok in enumerate(raw["chars"]):
                id2ch[idx + 1] = str(tok)
        else:
            for k, v in raw.items():
                try:
                    id2ch[int(k)] = str(v)
                except ValueError:
                    pass
    return id2ch


def load_bina_reader(model_dir, engine_id, ort, max_threads=2):
    """Load one quantized INT4 ONNX reader component from Reza2kn/Bina-0.4-Rizeh-ONNX-INT4."""
    bina_dir = _get_bina_dir(model_dir)
    comp = _find_bina_component_files(bina_dir, engine_id)
    if comp is None:
        return None
    try:
        sess = create_ort_session(ort, comp["onnx"], max_threads)
        id2ch = _load_bina_vocab(comp["vocab"])
        inputs = sess.get_inputs()
        input_names = [inp.name for inp in inputs]
        return {
            "engine_id": engine_id,
            "role": comp["role"],
            "session": sess,
            "input_names": input_names,
            "id2ch": id2ch,
        }
    except Exception:
        return None


def _prepare_bina_ink_map(gray_line, target_h=64, pad_x=8, pad_y=4):
    """
    Convert grayscale line crop into Bina-0.4-Rizeh float32 ink map [1, 1, 64, W]
    where black ink = 1.0, white paper background = 0.0, preserving aspect ratio.
    """
    import cv2
    import numpy as np

    h, w = gray_line.shape[:2]
    inner_h = max(8, target_h - 2 * pad_y)
    scale = float(inner_h) / max(float(h), 1.0)
    nw = max(8, min(1536, int(round(w * scale))))
    resized = cv2.resize(
        gray_line,
        (nw, inner_h),
        interpolation=cv2.INTER_AREA if scale < 1.0 else cv2.INTER_CUBIC,
    )
    # Normalize background to white (255) and invert so ink = 1.0, paper = 0.0
    p_lo, p_hi = np.percentile(resized, (2, 95))
    if p_hi - p_lo > 12:
        norm = np.clip((resized.astype(np.float32) - p_lo) / (p_hi - p_lo), 0.0, 1.0)
    else:
        norm = resized.astype(np.float32) / 255.0
    ink = 1.0 - norm
    true_w = nw + 2 * pad_x
    # Pad width up to multiple of 16 for clean CNN stride alignment
    bucket_w = ((true_w + 15) // 16) * 16
    canvas = np.zeros((target_h, bucket_w), dtype=np.float32)
    canvas[pad_y : pad_y + inner_h, pad_x : pad_x + nw] = ink
    return canvas[None, None, :, :], np.array([true_w], dtype=np.int64)


def recognize_line_bina(gray_line, bina_reader):
    import numpy as np

    if bina_reader is None or gray_line is None or gray_line.size == 0:
        return "", 0.0
    try:
        ink_map, widths = _prepare_bina_ink_map(gray_line)
        feed = {}
        for name in bina_reader["input_names"]:
            nl = name.lower()
            if "width" in nl or "len" in nl:
                feed[name] = widths
            else:
                feed[name] = ink_map
        outs = bina_reader["session"].run(None, feed)
        logits = outs[0]
        seq_len = None
        if len(outs) > 1 and np.asarray(outs[1]).size >= 1:
            try:
                seq_len = int(np.asarray(outs[1]).reshape(-1)[0])
            except Exception:
                seq_len = None

        arr = np.asarray(logits)
        if arr.ndim == 3:
            # Handle (B, T, C) or (T, B, C)
            seq = arr[0, :, :] if arr.shape[0] == 1 else arr[:, 0, :]
        elif arr.ndim == 2:
            seq = arr
        else:
            return "", 0.0

        if seq_len is not None and 0 < seq_len <= seq.shape[0]:
            seq = seq[:seq_len]

        # Compute softmax-like confidence on non-blank argmax steps
        ids = np.argmax(seq, axis=-1)
        id2ch = bina_reader["id2ch"]
        chars = []
        confs = []
        prev = -1
        for t_idx, raw_id in enumerate(ids):
            tid = int(raw_id)
            if tid != 0 and tid != prev:
                ch = id2ch.get(tid, "")
                if ch:
                    chars.append(ch)
                    row = seq[t_idx]
                    e = np.exp(row - np.max(row))
                    p = float(e[tid] / max(np.sum(e), 1e-9))
                    confs.append(p)
            prev = tid
        text = normalize_persian_ocr("".join(chars))
        avg_conf = round(sum(confs) / len(confs), 3) if confs else 0.0
        return text, avg_conf
    except Exception:
        return "", 0.0


def load_text_crnn(model_dir, ort, max_threads=2):
    model_path = os.path.join(model_dir, "rec_handwritten.onnx")
    vocab_path = os.path.join(model_dir, "rec_handwritten_vocab.json")
    cfg_path = os.path.join(model_dir, "rec_handwritten_config.json")
    if not (os.path.exists(model_path) and os.path.exists(vocab_path)):
        return None

    with open(vocab_path, "r", encoding="utf-8") as vf:
        vocab_data = json.load(vf)
    cfg_data = {}
    if os.path.exists(cfg_path):
        with open(cfg_path, "r", encoding="utf-8") as cf:
            cfg_data = json.load(cf)

    sess = create_ort_session(ort, model_path, max_threads)
    return {
        "session": sess,
        "input_name": sess.get_inputs()[0].name,
        "id2label": vocab_data.get("id2label", {}),
        "blank_id": int(cfg_data.get("blankId", vocab_data.get("blankId", 0))),
        "input_h": int(cfg_data.get("inputHeight", 32)),
        "input_w": int(cfg_data.get("inputWidth", 384)),
        "channels": int(cfg_data.get("channels", 1)),
        "time_axis": int(cfg_data.get("timeAxis", 0)),
        "reverse_output": bool(cfg_data.get("reverseOutput", False)),
    }


def recognize_text_line(gray_line, text_crnn):
    import cv2
    import numpy as np

    if gray_line.size == 0:
        return ""
    h, w = gray_line.shape[:2]
    in_h = text_crnn["input_h"]
    in_w = text_crnn["input_w"]
    in_ch = text_crnn["channels"]

    scale = min(float(in_h) / max(h, 1), float(in_w) / max(w, 1))
    nh = max(1, min(in_h, int(h * scale)))
    nw = max(1, min(in_w, int(w * scale)))
    resized = cv2.resize(gray_line, (nw, nh), interpolation=cv2.INTER_AREA if scale < 1 else cv2.INTER_CUBIC)
    bg_val = int(np.percentile(gray_line, 88))
    canvas = np.full((in_h, in_w), bg_val, dtype=np.uint8)
    oy = (in_h - nh) // 2
    ox = in_w - nw
    canvas[oy : oy + nh, ox : ox + nw] = resized

    arr = canvas.astype(np.float32) / 255.0
    inp = arr.reshape(1, 1, in_h, in_w) if in_ch == 1 else np.repeat(arr[None, :, :], in_ch, axis=0)[None, ...]

    logits = text_crnn["session"].run(None, {text_crnn["input_name"]: inp})[0]
    seq = logits[:, 0, :] if text_crnn["time_axis"] == 0 else logits[0, :, :]
    ids = np.argmax(seq, axis=-1)

    chars = []
    prev_id = -1
    blank_id = text_crnn["blank_id"]
    id2label = text_crnn["id2label"]
    for tid in ids:
        tid = int(tid)
        if tid != blank_id and tid != prev_id:
            ch = id2label.get(str(tid), "")
            if ch:
                chars.append(ch)
        prev_id = tid

    text = "".join(chars).strip()
    if text_crnn["reverse_output"]:
        text = text[::-1]
    return normalize_persian_ocr(text)


def load_craft_detector(model_dir, ort, max_threads=2):
    model_path = os.path.join(model_dir, "det_craft.onnx")
    if not os.path.exists(model_path):
        return None
    cfg_path = os.path.join(model_dir, "det_craft_config.json")
    cfg = {}
    if os.path.exists(cfg_path):
        with open(cfg_path, "r", encoding="utf-8") as cf:
            cfg = json.load(cf)
    sess = create_ort_session(ort, model_path, max_threads)
    return {
        "session": sess,
        "input_name": sess.get_inputs()[0].name,
        "channel_first": bool(cfg.get("channelFirst", False)),
        "max_side": int(cfg.get("maxSide", 768)),
    }


def detect_lines_with_craft(bgr, craft, max_lines=28):
    import cv2
    import numpy as np

    if bgr is None or bgr.size == 0:
        return []
    orig_h, orig_w = bgr.shape[:2]
    max_side = craft["max_side"]
    scale = min(1.0, float(max_side) / max(orig_h, orig_w, 1))
    tw = max(32, int(round((orig_w * scale) / 32.0)) * 32)
    th = max(32, int(round((orig_h * scale) / 32.0)) * 32)

    rgb = cv2.cvtColor(cv2.resize(bgr, (tw, th), interpolation=cv2.INTER_LINEAR), cv2.COLOR_BGR2RGB)
    arr = rgb.astype(np.float32) / 255.0
    mean = np.array([0.485, 0.456, 0.406], dtype=np.float32)
    std = np.array([0.229, 0.224, 0.225], dtype=np.float32)
    inp = ((arr - mean) / std).transpose(2, 0, 1)[None, ...]

    out = craft["session"].run(None, {craft["input_name"]: inp})[0]
    score_map = out[0]
    if craft["channel_first"] and score_map.ndim == 3 and score_map.shape[0] >= 2:
        text_map, link_map = score_map[0], score_map[1]
    elif score_map.ndim == 3 and score_map.shape[-1] >= 2:
        text_map, link_map = score_map[:, :, 0], score_map[:, :, 1]
    else:
        return []

    comb = np.clip(text_map + link_map, 0, 1)
    mask = (comb > 0.42).astype(np.uint8) * 255
    kx = max(6, mask.shape[1] // 32)
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (kx, 2))
    merged = cv2.dilate(mask, kernel, iterations=1)
    contours, _ = cv2.findContours(merged, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)

    sx = float(orig_w) / float(mask.shape[1])
    sy = float(orig_h) / float(mask.shape[0])
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    boxes = []
    for cnt in contours:
        x, y, cw, ch = cv2.boundingRect(cnt)
        if cw < 12 or ch < 5:
            continue
        x0, y0 = max(0, int(x * sx) - 4), max(0, int(y * sy) - 4)
        x1, y1 = min(orig_w, int((x + cw) * sx) + 4), min(orig_h, int((y + ch) * sy) + 4)
        if (y1 - y0) >= 10 and (x1 - x0) >= 20:
            boxes.append((y0, x0, x1 - x0, y1 - y0))

    boxes.sort(key=lambda b: b[0])
    return [gray[y : y + h, x : x + w] for (y, x, w, h) in boxes[:max_lines]]


def load_trocr_model(model_dir, ort, max_threads=2):
    enc_path = os.path.join(model_dir, "trocr_encoder.onnx")
    dec_path = os.path.join(model_dir, "trocr_decoder.onnx")
    vocab_path = os.path.join(model_dir, "trocr_vocab.json")
    if not (os.path.exists(enc_path) and os.path.exists(dec_path) and os.path.exists(vocab_path)):
        return None
    with open(vocab_path, "r", encoding="utf-8") as vf:
        meta = json.load(vf)
    enc_sess = create_ort_session(ort, enc_path, max_threads)
    dec_sess = create_ort_session(ort, dec_path, max_threads)
    return {
        "enc_sess": enc_sess,
        "dec_sess": dec_sess,
        "enc_input": enc_sess.get_inputs()[0].name,
        "dec_inputs": [i.name for i in dec_sess.get_inputs()],
        "id2token": meta.get("id2token", {}),
        "decoder_start_id": int(meta.get("decoderStartTokenId", 0)),
        "eos_id": int(meta.get("eosTokenId", 2)),
        "pad_id": int(meta.get("padTokenId", 1)),
        "special_ids": set(int(x) for x in meta.get("specialIds", [])),
        "input_h": int(meta.get("inputHeight", 384)),
        "input_w": int(meta.get("inputWidth", 384)),
        "mean": meta.get("mean", [0.5, 0.5, 0.5]),
        "std": meta.get("std", [0.5, 0.5, 0.5]),
        "max_new_tokens": int(meta.get("maxNewTokens", 48)),
    }


def detokenize_trocr_tokens(tokens):
    if not tokens:
        return ""
    text = ""
    for tok in tokens:
        if tok.startswith("##"):
            text += tok[2:]
        elif tok.startswith("▁") or tok.startswith("Ġ"):
            text += (" " if text else "") + tok[1:]
        else:
            text += tok
    return " ".join(text.split()).strip()


def recognize_line_trocr(gray_line, trocr):
    import cv2
    import numpy as np

    if gray_line is None or gray_line.size == 0:
        return ""
    rgb = cv2.cvtColor(gray_line, cv2.COLOR_GRAY2RGB)
    resized = cv2.resize(rgb, (trocr["input_w"], trocr["input_h"]), interpolation=cv2.INTER_CUBIC)
    arr = resized.astype(np.float32) / 255.0
    mean = np.array(trocr["mean"], dtype=np.float32).reshape(1, 1, 3)
    std = np.array(trocr["std"], dtype=np.float32).reshape(1, 1, 3)
    pixel_values = ((arr - mean) / std).transpose(2, 0, 1)[None, ...]

    enc_hidden = trocr["enc_sess"].run(None, {trocr["enc_input"]: pixel_values})[0]
    ids = [trocr["decoder_start_id"]]
    dec_inputs = trocr["dec_inputs"]
    id2token = trocr["id2token"]
    special_ids = trocr["special_ids"]
    eos_id = trocr["eos_id"]

    for _ in range(trocr["max_new_tokens"]):
        dec_ids = np.array([ids], dtype=np.int64)
        feed = {name: (enc_hidden if "enc" in name.lower() else dec_ids) for name in dec_inputs}
        logits = trocr["dec_sess"].run(None, feed)[0]
        next_id = int(np.argmax(logits[0, -1, :]))
        if next_id == eos_id:
            break
        ids.append(next_id)

    toks = [id2token.get(str(tid), "") for tid in ids[1:] if tid not in special_ids and tid != eos_id and tid != trocr["pad_id"]]
    return normalize_persian_ocr(detokenize_trocr_tokens([t for t in toks if t]))


def load_ketab_ocr(model_dir):
    """Load optional iw4p/ketab-ocr (5.6M-param pure ONNX native Persian printed specialist), strictly offline."""
    try:
        cache_dir = os.path.join(os.path.dirname(os.path.abspath(model_dir)), "ketab_ocr_cache")
        if os.path.isdir(cache_dir):
            os.environ["HF_HUB_CACHE"] = cache_dir
        os.environ["HF_HUB_OFFLINE"] = "1"
        from ketab_ocr import KetabOCR
        reader = KetabOCR.from_hub()
        return {"engine": reader, "name": "ketab-ocr"}
    except Exception:
        return None


def recognize_line_ketab(gray_line, ketab):
    if ketab is None or gray_line is None or gray_line.size == 0:
        return ""
    try:
        out = ketab["engine"].read(gray_line)
        return normalize_persian_ocr(out if isinstance(out, str) else "")
    except Exception:
        return ""


def segment_text_lines(gray, max_lines=24):
    import cv2
    import numpy as np

    h, w = gray.shape[:2]
    if h < 16 or w < 16:
        return []
    bw = cv2.adaptiveThreshold(
        gray, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, 29, 14
    )
    kx = max(18, w // 22)
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (kx, 3))
    dilated = cv2.dilate(bw, kernel, iterations=1)
    contours, _ = cv2.findContours(dilated, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)

    line_boxes = []
    for cnt in contours:
        x, y, cw, ch = cv2.boundingRect(cnt)
        if ch < 12 or ch > int(h * 0.45) or cw < max(28, int(w * 0.12)):
            continue
        line_boxes.append((y, x, cw, ch))

    line_boxes.sort(key=lambda b: b[0])
    crops = []
    for (y, x, cw, ch) in line_boxes[:max_lines]:
        pad = 4
        crops.append(gray[max(0, y - pad) : min(h, y + ch + pad), max(0, x - pad) : min(w, x + cw + pad)])
    return crops


def parse_selected_engines(raw_engines):
    """Return allowed Persian engine ID set, or None meaning all available engines."""
    if not raw_engines:
        return None
    aliases = {
        "ketab": "ketab-ocr",
        "digits": "digits-hoda",
        "hoda": "digits-hoda",
        "printed": "bina-printed",
        "numeric": "bina-numeric",
        "body": "bina-body",
        "degraded": "bina-degraded",
    }
    chosen = set()
    for part in str(raw_engines).split(","):
        k = aliases.get(part.strip().lower(), part.strip().lower())
        if k in ALLOWED_ENGINES:
            chosen.add(k)
    return chosen if chosen else None


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--image", default="")
    parser.add_argument("--model-dir", default="")
    parser.add_argument("--mode", default="sayadi_cheque")
    parser.add_argument("--engines", default="", help="Comma-separated Persian engines to load into RAM")
    parser.add_argument("--max-threads", type=int, default=None)
    parser.add_argument("--probe-helpers", action="store_true")
    args = parser.parse_args()

    if args.probe_helpers:
        print(json.dumps({"success": True, **probe_helpers(args.model_dir)}, ensure_ascii=False))
        return 0

    if not args.image or not args.model_dir:
        print(json.dumps({"success": False, "error": "Missing --image or --model-dir"}))
        return 0

    selected_engines = parse_selected_engines(args.engines)

    def _want(name):
        return selected_engines is None or name in selected_engines

    max_threads = get_default_max_threads(args.max_threads)
    apply_low_cpu_env(max_threads)

    try:
        import cv2
        import numpy as np
        import onnxruntime as ort
    except Exception as exc:
        print(json.dumps({
            "success": False,
            "error": f"Python OCR deps missing (install opencv-python-headless onnxruntime numpy pillow): {exc}",
        }))
        return 0

    # Selective loading: unselected engines are NEVER loaded into RAM!
    bina_readers = {}
    for bina_id in ("bina-printed", "bina-numeric", "bina-body", "bina-degraded"):
        if _want(bina_id):
            loaded = load_bina_reader(args.model_dir, bina_id, ort, max_threads=max_threads)
            if loaded is not None:
                bina_readers[bina_id] = loaded

    digits_path = os.path.join(args.model_dir, "rec_digits_hoda.onnx")
    has_digits_file = _want("digits-hoda") and os.path.exists(digits_path)
    craft_det = load_craft_detector(args.model_dir, ort, max_threads=max_threads) if _want("craft") else None
    text_crnn = load_text_crnn(args.model_dir, ort, max_threads=max_threads) if _want("crnn") else None
    trocr_model = load_trocr_model(args.model_dir, ort, max_threads=max_threads) if _want("trocr") else None
    ketab_ocr = load_ketab_ocr(args.model_dir) if _want("ketab-ocr") else None

    if not bina_readers and not has_digits_file and text_crnn is None and trocr_model is None and ketab_ocr is None:
        print(json.dumps({
            "success": False,
            "selectedEngines": sorted(selected_engines) if selected_engines else [],
            "error": "No selected native Persian ONNX models or helpers are installed",
        }))
        return 0

    bgr = cv2.imread(args.image)
    if bgr is None:
        print(json.dumps({"success": False, "error": "Could not read image file"}))
        return 0

    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)

    used_helpers = {
        "binaPrinted": "bina-printed" in bina_readers,
        "binaNumeric": "bina-numeric" in bina_readers,
        "binaBody": "bina-body" in bina_readers,
        "binaDegraded": "bina-degraded" in bina_readers,
        "ketabOcr": ketab_ocr is not None,
        "craft": craft_det is not None,
        "crnn": text_crnn is not None,
        "trocr": trocr_model is not None,
        "digitsHoda": has_digits_file,
    }
    ensemble_engines = [
        *[k for k in ("bina-printed", "bina-numeric", "bina-body", "bina-degraded") if k in bina_readers],
        *(["ketab-ocr"] if ketab_ocr is not None else []),
        *(["craft"] if craft_det is not None else []),
        *(["crnn"] if text_crnn is not None else []),
        *(["trocr"] if trocr_model is not None else []),
        *(["digits-hoda"] if has_digits_file else []),
    ]

    def get_text_lines(sub_bgr, sub_gray, max_lines=28):
        if craft_det is not None:
            detected = detect_lines_with_craft(sub_bgr, craft_det, max_lines=max_lines)
            if detected:
                return detected
        return segment_text_lines(sub_gray, max_lines=max_lines)

    def run_ensemble_on_strip(strip, mode_name):
        cands = []
        for bina_id, reader in bina_readers.items():
            # Skip mismatched specialists in handwritten mode only if user has handwriting model active
            if mode_name == "handwritten_slip" and bina_id == "bina-printed" and "bina-body" in bina_readers:
                continue
            b_txt, b_conf = recognize_line_bina(strip, reader)
            if b_txt:
                cands.append({"engine": bina_id, "text": b_txt, "conf": b_conf})

        if ketab_ocr is not None and mode_name != "handwritten_slip":
            k_txt = recognize_line_ketab(strip, ketab_ocr)
            if k_txt:
                cands.append({"engine": "ketab-ocr", "text": k_txt, "conf": 0.78})

        if text_crnn is not None:
            c_txt = recognize_text_line(strip, text_crnn)
            if c_txt:
                cands.append({"engine": "crnn", "text": c_txt, "conf": 0.76})

        need_trocr = trocr_model is not None and (mode_name == "handwritten_slip" or len(cands) == 0)
        if need_trocr:
            t_txt = recognize_line_trocr(strip, trocr_model)
            if t_txt:
                cands.append({"engine": "trocr", "text": t_txt, "conf": 0.80})

        best_txt, _, _, agree = select_ensemble_line(cands, mode=mode_name)
        extras = [c["text"] for c in cands if c["text"] and c["text"] != best_txt]
        return best_txt, extras, agree

    # Full-page text mode for receipts, invoices, and handwritten slips/documents
    if args.mode in ("receipt", "invoice", "document", "pos_thermal", "handwritten_slip"):
        lines_out = []
        seen_out = set()
        agreement_lines = 0
        strips = get_text_lines(bgr, gray, max_lines=16 if (args.mode == "handwritten_slip" and trocr_model) else 32)
        for strip in strips:
            best_txt, _, agree = run_ensemble_on_strip(strip, args.mode)
            if agree > 1:
                agreement_lines += 1
            if best_txt and best_txt not in seen_out:
                seen_out.add(best_txt)
                lines_out.append(best_txt)

        eng_label = "persian-ensemble-" + "-".join(ensemble_engines) if len(ensemble_engines) > 1 else (
            f"persian-{ensemble_engines[0]}" if ensemble_engines else "persian-offline"
        )
        print(json.dumps({
            "success": True,
            "engine": eng_label,
            "ensembleEngines": ensemble_engines,
            "usedHelpers": used_helpers,
            "lowRamMode": True,
            "maxThreads": max_threads,
            "agreementCount": agreement_lines,
            "fields": {},
            "confidences": {},
            "rawText": "\n".join(lines_out),
        }, ensure_ascii=False))
        return 0

    # Sayadi purple cheque mode:
    # 1) 4-corner purple perspective warp into canonical 1600x760 sheet + 0/90/180 orientation
    # 2) Hybrid offline layout detector (det_layout_sayadi.onnx OR sayadi_layout_anchors.json + QR landmark)
    # 3) Targeted zone-first specialist Persian OCR + full-image cooperative sweep as backup
    bgr, perspective_warped, applied_rotation_deg = _warp_purple_sayadi_quad(bgr)
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)

    def _enhance_for_purple_cheque(bgr_img):
        b_ch, g_ch, r_ch = cv2.split(bgr_img)
        weighted = np.clip(
            r_ch.astype(np.float32) * 0.62 + g_ch.astype(np.float32) * 0.30 + b_ch.astype(np.float32) * 0.08,
            0, 255
        ).astype(np.uint8)
        p_lo, p_hi = np.percentile(weighted, (2, 98))
        if p_hi - p_lo > 20:
            return np.clip((weighted.astype(np.float32) - p_lo) * (255.0 / (p_hi - p_lo)), 0, 255).astype(np.uint8)
        return weighted

    def _sayadi_upright_score(g_img):
        gh, gw = g_img.shape[:2]
        if gh < 20 or gw < 20:
            return 0.0

        def _dark_ratio(rx0, ry0, rx1, ry1):
            sub = g_img[int(ry0 * gh):max(1, int(ry1 * gh)), int(rx0 * gw):max(1, int(rx1 * gw))]
            return float(np.mean(sub < 115)) if sub.size else 0.0

        return (_dark_ratio(0.02, 0.06, 0.18, 0.36) - _dark_ratio(0.02, 0.64, 0.18, 0.94)) * 6.0 + (
            _dark_ratio(0.32, 0.02, 0.68, 0.20) - _dark_ratio(0.32, 0.80, 0.68, 0.98)
        ) * 2.0

    fields = {
        "serial": "",
        "sayadiId": "",
        "dueDate": "",
        "amountRial": 0,
        "iban": "",
        "accountNo": "",
        "bankName": "",
        "signaturePresent": None,
    }
    confidences = {
        "serial": 0.0,
        "sayadiId": 0.0,
        "dueDate": 0.0,
        "amountRial": 0.0,
        "iban": 0.0,
        "signature": 0.0,
    }

    score_geom_0 = _sayadi_upright_score(gray)
    gray_180 = cv2.rotate(gray, cv2.ROTATE_180)
    score_geom_180 = _sayadi_upright_score(gray_180)
    if score_geom_180 > score_geom_0 + 0.15:
        bgr = cv2.rotate(bgr, cv2.ROTATE_180)
        gray = gray_180
        applied_rotation_deg = (applied_rotation_deg + 180) % 360

    enhanced_gray = _enhance_for_purple_cheque(bgr)
    active_zones, layout_meta = detect_sayadi_layout(
        bgr, enhanced_gray, ort=ort, model_dir=args.model_dir, max_threads=max_threads
    )
    layout_meta["perspectiveWarped"] = bool(perspective_warped)

    # Optional Hoda digit extractor evaluated on localized calibrated zones
    digits_zone_result = None
    if has_digits_file:
        d_sess = create_ort_session(ort, digits_path, max_threads)
        d_in = d_sess.get_inputs()[0].name
        sr, sr_c = read_digits_in_zone(crop_zone(enhanced_gray, active_zones["serial"]), d_sess, d_in, max_digits=14)
        sy, sy_c = read_digits_in_zone(crop_zone(enhanced_gray, active_zones["sayadiId"]), d_sess, d_in, max_digits=16)
        dt, dt_c = read_digits_in_zone(crop_zone(enhanced_gray, active_zones["date"]), d_sess, d_in, max_digits=8)
        am, am_c = read_digits_in_zone(crop_zone(enhanced_gray, active_zones["amount"]), d_sess, d_in, max_digits=15)
        ib, ib_c = read_digits_in_zone(crop_zone(enhanced_gray, active_zones["iban"]), d_sess, d_in, max_digits=26)
        digits_zone_result = (sr, sr_c, sy, sy_c, dt, dt_c, am, am_c, ib, ib_c)

    full_image_lines = []
    extra_evidence_lines = []
    seen_lines = set()
    agreement_lines = 0

    def _push_line(txt, is_extra=False):
        t = normalize_persian_ocr(txt)
        if not t or t in seen_lines:
            return
        seen_lines.add(t)
        if is_extra:
            extra_evidence_lines.append(t)
        else:
            full_image_lines.append(t)

    def _run_zone_specialist(zone_key, max_zone_lines=4, numeric_priority=False):
        nonlocal agreement_lines
        box = active_zones.get(zone_key)
        if not box:
            return ""
        zcrop = crop_zone(enhanced_gray, box)
        if zcrop.size == 0:
            return ""
        z_strips = segment_text_lines(zcrop, max_lines=max_zone_lines)
        if not z_strips:
            z_strips = [zcrop]
        zone_best = []
        for zs in z_strips:
            cands = []
            for bina_id, reader in bina_readers.items():
                if numeric_priority and bina_id == "bina-body" and "bina-numeric" in bina_readers:
                    continue
                b_txt, b_conf = recognize_line_bina(zs, reader)
                if b_txt:
                    cands.append({"engine": bina_id, "text": b_txt, "conf": b_conf})
            if ketab_ocr is not None and not (zone_key == "bodyWords" and "bina-body" in bina_readers):
                k_txt = recognize_line_ketab(zs, ketab_ocr)
                if k_txt:
                    cands.append({"engine": "ketab-ocr", "text": k_txt, "conf": 0.78})
            if text_crnn is not None:
                c_txt = recognize_text_line(zs, text_crnn)
                if c_txt:
                    cands.append({"engine": "crnn", "text": c_txt, "conf": 0.76})
            if trocr_model is not None and zone_key in ("amount", "bodyWords") and len(cands) == 0:
                t_txt = recognize_line_trocr(zs, trocr_model)
                if t_txt:
                    cands.append({"engine": "trocr", "text": t_txt, "conf": 0.80})
            best_txt, _, _, agree = select_ensemble_line(cands, mode="sayadi_cheque")
            if agree > 1:
                agreement_lines += 1
            if best_txt:
                _push_line(best_txt)
                zone_best.append(best_txt)
            for c in cands:
                if c["text"] and c["text"] != best_txt:
                    _push_line(c["text"], is_extra=True)
        return " ".join(zone_best).strip()

    # PRIORITY 1: Targeted zone-first specialist reading using localized layout coordinates
    if bina_readers or text_crnn is not None or trocr_model is not None or ketab_ocr is not None:
        zone_texts = {
            "serial": _run_zone_specialist("serial", max_zone_lines=2, numeric_priority=True),
            "sayadiId": _run_zone_specialist("sayadiId", max_zone_lines=2, numeric_priority=True),
            "date": _run_zone_specialist("date", max_zone_lines=2, numeric_priority=True),
            "amount": _run_zone_specialist("amount", max_zone_lines=3, numeric_priority=True),
            "iban": _run_zone_specialist("iban", max_zone_lines=3, numeric_priority=True),
            "bankHeader": _run_zone_specialist("bankHeader", max_zone_lines=2, numeric_priority=False),
            "bodyWords": _run_zone_specialist("bodyWords", max_zone_lines=4, numeric_priority=False),
        }
        # Populate localized direct hits first (only when structurally valid!)
        if zone_texts["sayadiId"]:
            sy_z = extract_sayadi_id(zone_texts["sayadiId"])
            if sy_z:
                fields["sayadiId"] = sy_z
                confidences["sayadiId"] = 0.90
        if zone_texts["serial"]:
            sr_z = extract_serial(zone_texts["serial"], sayadi_id=fields["sayadiId"])
            if sr_z:
                fields["serial"] = sr_z
                confidences["serial"] = 0.87
        if zone_texts["date"]:
            dt_z = extract_jalali_date(zone_texts["date"])
            if dt_z:
                fields["dueDate"] = dt_z
                confidences["dueDate"] = 0.89
        if zone_texts["amount"]:
            am_z = extract_amount_rial(zone_texts["amount"], sayadi_id=fields["sayadiId"], iban=fields["iban"])
            if am_z >= 100000:
                fields["amountRial"] = am_z
                confidences["amountRial"] = 0.88
        if zone_texts["iban"]:
            ib_z = extract_valid_iban(zone_texts["iban"])
            if ib_z:
                fields["iban"] = ib_z
                confidences["iban"] = 0.94
        if zone_texts["bankHeader"] and not fields["bankName"]:
            bh = normalize_persian_ocr(zone_texts["bankHeader"])
            if "بانک" in bh or len(bh) >= 4:
                fields["bankName"] = bh[:60]

        # PRIORITY 2: Full-image cooperative sweep as backup so nothing outside zones is ever missed
        need_full_sweep = (
            not fields["sayadiId"]
            or not fields["serial"]
            or not fields["dueDate"]
            or not fields["amountRial"]
            or not fields["iban"]
        )
        if need_full_sweep:
            strips = get_text_lines(bgr, enhanced_gray, max_lines=24)
            for strip in strips:
                best_txt, extras, agree = run_ensemble_on_strip(strip, "sayadi_cheque")
                if agree > 1:
                    agreement_lines += 1
                _push_line(best_txt)
                for ex in extras:
                    _push_line(ex, is_extra=True)

    # PRIORITY 3 (supplement): Hoda digit zone crops fill any remaining gaps
    if digits_zone_result is not None:
        serial_digits, serial_conf, sayadi_digits, sayadi_conf, date_digits, date_conf, amount_digits, amount_conf, iban_digits, iban_conf = digits_zone_result
        due_date = f"{date_digits[:4]}/{date_digits[4:6]}/{date_digits[6:8]}" if len(date_digits) == 8 and date_digits.startswith(("13", "14")) else ""
        serial_formatted = f"{serial_digits[:-6]}/{serial_digits[-6:]}" if len(serial_digits) >= 8 else serial_digits
        amount_rial = int(amount_digits) if amount_digits.isdigit() and len(amount_digits) >= 5 else 0
        iban_cand = f"IR{iban_digits[-24:]}" if len(iban_digits) >= 24 else ""
        iban_str = iban_cand if iban_mod97_valid(iban_cand) else ""
        account_str = iban_digits if 6 <= len(iban_digits) < 18 else ""

        if not fields["serial"] and serial_formatted:
            fields["serial"] = serial_formatted
            confidences["serial"] = serial_conf
        if not fields["sayadiId"] and len(sayadi_digits) == 16:
            fields["sayadiId"] = sayadi_digits[:16]
            confidences["sayadiId"] = sayadi_conf
        if not fields["dueDate"] and due_date:
            fields["dueDate"] = due_date
            confidences["dueDate"] = date_conf
        if not fields["amountRial"] and amount_rial > 0:
            fields["amountRial"] = amount_rial
            confidences["amountRial"] = amount_conf
        if not fields["iban"] and iban_str:
            fields["iban"] = iban_str
            confidences["iban"] = iban_conf
        if not fields["accountNo"] and account_str:
            fields["accountNo"] = account_str

    # PRIORITY 4: Merge zone consensus + full-image evidence lines with Iranian Mod-97/Sayadi/Jalali validation
    all_evidence_lines = [*full_image_lines, *extra_evidence_lines]
    digit_boost = min(0.08, agreement_lines * 0.02)
    fields, confidences = merge_cheque_fields(fields, confidences, all_evidence_lines, digit_boost=digit_boost)

    sig_present, sig_conf = check_signature_present(crop_zone(enhanced_gray, active_zones["signature"]))
    fields["signaturePresent"] = sig_present
    confidences["signature"] = sig_conf

    raw_lines = [
        *full_image_lines,
        fields["serial"],
        fields["sayadiId"],
        fields["dueDate"],
        f"مبلغ {fields['amountRial']} ریال" if fields["amountRial"] > 0 else "",
        fields["iban"],
        *extra_evidence_lines[:10],
    ]
    eng_label = "persian-ensemble-" + "-".join(ensemble_engines) if len(ensemble_engines) > 1 else (
        f"persian-{ensemble_engines[0]}" if ensemble_engines else "persian-offline"
    )
    print(json.dumps({
        "success": True,
        "engine": eng_label,
        "scanStrategy": "zone-first-plus-full-ensemble",
        "ensembleEngines": ensemble_engines,
        "usedHelpers": used_helpers,
        "detectedLayout": layout_meta,
        "lowRamMode": True,
        "maxThreads": max_threads,
        "agreementCount": agreement_lines,
        "appliedRotationDeg": applied_rotation_deg,
        "fields": fields,
        "confidences": confidences,
        "rawText": "\n".join([x for x in raw_lines if x]),
    }, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
