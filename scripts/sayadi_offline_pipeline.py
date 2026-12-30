#!/usr/bin/env python3
"""
Standalone, strictly offline, low-RAM/low-CPU 3-stage Iranian Sayadi cheque pipeline
with built-in Human-in-the-Loop Active Learning (feedback_dataset/).

Architecture:
  Stage 1 — Field Detection: YOLOv8n ONNX (det_layout_sayadi.onnx) -> crops:
            sayad_id, shaba, serial, amount_digit, date
            (graceful fallback to calibrated sayadi_layout_anchors.json when ONNX is absent)
  Stage 2 — Printed Persian/Numeric Fields: OpenCV purple-background suppression + CLAHE +
            native Persian CRNN ONNX (rec_printed_fa.onnx / rec_handwritten.onnx)
            + strict post-processing (16-digit Sayadi ID, 26-char IR... Mod-97 IBAN, serial)
  Stage 3 — Handwritten Digits (amount_digit, date): OpenCV rule removal & digit segmentation +
            compact 1x32x32 Hoda CNN ONNX (rec_digits_hoda.onnx) + Jalali date validation
  Feedback — Saves user-confirmed corrections + cropped field images inside feedback_dataset/
             for incremental fine-tuning in Google Colab (zero API keys required!).

Usage:
  # 1. Offline cheque inference (prints confirmation JSON to stdout):
  python scripts/sayadi_offline_pipeline.py --image cheque.jpg --models-dir models/ocr/tinyocr

  # 2. Record one user-corrected field into feedback_dataset/:
  python scripts/sayadi_offline_pipeline.py --feedback-json '{"field":"amount_digit","predicted_value":"3622000000","corrected_value":"3622080000","crop_base64":"..."}'

  # 3. Show feedback counts & retrain readiness:
  python scripts/sayadi_offline_pipeline.py --feedback-stats

  # 4. Export feedback_dataset/ as feedback_bundle.zip for Google Colab:
  python scripts/sayadi_offline_pipeline.py --export-feedback feedback_bundle.zip

  # 5. Optional lightweight stdlib HTTP server (zero Flask/FastAPI RAM overhead):
  python scripts/sayadi_offline_pipeline.py --serve --host 127.0.0.1 --port 8765
     GET  /health
     POST /predict
     POST /feedback
     GET  /feedback/stats
     GET  /feedback/export
"""
import argparse
import base64
import datetime
import json
import os
import re
import sys
import uuid
import zipfile
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

CHEQUE_FIELDS = ("sayad_id", "shaba", "serial", "amount_digit", "date")
RECEIPT_FIELDS = ("receipt_amount", "receipt_tracking", "receipt_date", "receipt_card_or_account")
VALID_FIELDS = CHEQUE_FIELDS + RECEIPT_FIELDS
VALID_DOC_TYPES = ("cheque", "receipt")
DEFAULT_RETRAIN_THRESHOLD = 100
MAX_CROP_BYTES = 5 * 1024 * 1024
MAX_IMAGE_BYTES = 15 * 1024 * 1024

DEFAULT_SAYADI_ANCHORS = {
    "sayad_id": (0.16, 0.23, 0.26, 0.11),
    "shaba": (0.10, 0.80, 0.80, 0.15),
    "serial": (0.16, 0.13, 0.24, 0.11),
    "amount_digit": (0.03, 0.64, 0.44, 0.17),
    "date": (0.65, 0.13, 0.23, 0.13),
}

DEFAULT_RECEIPT_ANCHORS = {
    "receipt_date": (0.06, 0.08, 0.88, 0.16),
    "receipt_amount": (0.06, 0.26, 0.88, 0.22),
    "receipt_tracking": (0.06, 0.50, 0.88, 0.20),
    "receipt_card_or_account": (0.06, 0.72, 0.88, 0.22),
}

_PERSIAN_ARABIC_DIGITS = str.maketrans("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩", "01234567890123456789")
_PERSIAN_CHAR_MAP = str.maketrans({
    "ي": "ی", "ى": "ی", "ئ": "ی", "ك": "ک", "ة": "ه", "ؤ": "و",
    "إ": "ا", "أ": "ا", "ٱ": "ا", "\u200c": " ", "،": ",", "٬": ",",
    "٫": ".", "–": "-", "—": "-", "−": "-", "：": ":", "|": "/",
})


def normalize_persian(text):
    if not text:
        return ""
    s = str(text).translate(_PERSIAN_CHAR_MAP)
    return re.sub(r"\s+", " ", s).strip()


def to_ascii_digits(text):
    return normalize_persian(text).translate(_PERSIAN_ARABIC_DIGITS)


def validate_sayadi_id(raw_text):
    """Extract & validate Iranian 16-digit Sayadi cheque identifier."""
    t = to_ascii_digits(raw_text)
    candidates = [
        re.sub(r"\D", "", m.group(0))
        for m in re.finditer(r"(?<!\d)(?:\d{16}|\d{6}[ \t\-/]+\d{10}|\d{4}[ \t\-/]+\d{4}[ \t\-/]+\d{4}[ \t\-/]+\d{4})(?!\d)", t)
    ]
    for cand in candidates:
        if len(cand) == 16 and not cand.startswith(("13", "14")):
            return {"valid": True, "value": cand, "reason": "ok"}
    digits = re.sub(r"\D", "", t)
    if len(digits) == 16:
        return {"valid": True, "value": digits, "reason": "ok_digits"}
    return {"valid": False, "value": digits[:16], "reason": f"expected_16_digits_got_{len(digits)}"}


def iban_mod97_valid(raw_iban):
    """ISO-13616 Mod-97 checksum validator for Iranian Sheba (IR + 24 digits)."""
    compact = re.sub(r"[^A-Z0-9]", "", to_ascii_digits(raw_iban).upper())
    if not re.fullmatch(r"IR\d{24}", compact):
        return False
    rearranged = compact[4:] + compact[:4]
    numeric = rearranged.replace("I", "18").replace("R", "27")
    try:
        return int(numeric) % 97 == 1
    except ValueError:
        return False


def validate_iran_iban(raw_text):
    compact = re.sub(r"[\s\-]", "", to_ascii_digits(raw_text).upper())
    for m in re.finditer(r"IR\d{24}", compact):
        cand = m.group(0)
        if iban_mod97_valid(cand):
            return {"valid": True, "value": cand, "reason": "mod97_ok"}
    m_any = re.search(r"IR\d{24}", compact)
    if m_any:
        return {"valid": False, "value": m_any.group(0), "reason": "mod97_failed"}
    digits = re.sub(r"\D", "", compact)
    if len(digits) == 24:
        cand = f"IR{digits}"
        if iban_mod97_valid(cand):
            return {"valid": True, "value": cand, "reason": "mod97_ok_inferred_ir"}
    return {"valid": False, "value": "", "reason": "iban_not_found"}


def validate_serial(raw_text):
    t = to_ascii_digits(raw_text)
    m = re.search(r"(\d{3,7})\s*[/\\\-]\s*(\d{4,8})", t)
    if m:
        return {"valid": True, "value": f"{m.group(1)}/{m.group(2)}", "reason": "ok"}
    digits = re.sub(r"\D", "", t)
    if len(digits) >= 8:
        return {"valid": True, "value": f"{digits[:-6]}/{digits[-6:]}", "reason": "formatted_digits"}
    return {"valid": False, "value": t.strip(), "reason": "serial_incomplete"}


def validate_jalali_date(raw_text):
    t = to_ascii_digits(raw_text)
    m = re.search(r"(1[34]\d{2})\s*[/\-.]\s*(\d{1,2})\s*[/\-.]\s*(\d{1,2})", t)
    if m:
        yy, mm, dd = int(m.group(1)), int(m.group(2)), int(m.group(3))
        if 1380 <= yy <= 1420 and 1 <= mm <= 12 and 1 <= dd <= (31 if mm <= 6 else 30):
            return {"valid": True, "value": f"{yy}/{mm:02d}/{dd:02d}", "reason": "ok"}
    digits = re.sub(r"\D", "", t)
    if len(digits) == 8 and digits.startswith(("13", "14")):
        yy, mm, dd = int(digits[:4]), int(digits[4:6]), int(digits[6:8])
        if 1380 <= yy <= 1420 and 1 <= mm <= 12 and 1 <= dd <= (31 if mm <= 6 else 30):
            return {"valid": True, "value": f"{yy}/{mm:02d}/{dd:02d}", "reason": "ok_digits"}
    return {"valid": False, "value": digits[:8], "reason": "invalid_jalali_date"}


def validate_amount_digit(raw_text):
    digits = re.sub(r"\D", "", to_ascii_digits(raw_text))
    if not digits:
        return {"valid": False, "value": "", "amount_int": 0, "reason": "empty"}
    val = int(digits)
    if val < 10000 or len(digits) > 15:
        return {"valid": False, "value": digits, "amount_int": val, "reason": "out_of_range"}
    return {"valid": True, "value": digits, "amount_int": val, "reason": "ok"}


def validate_receipt_amount(raw_text):
    t = to_ascii_digits(raw_text)
    is_toman = ("تومان" in t) or ("تومن" in t)
    digits = re.sub(r"\D", "", t)
    if not digits:
        return {"valid": False, "value": "", "amount_int": 0, "reason": "empty"}
    val = int(digits)
    if is_toman:
        val *= 10
    if val < 1000 or len(str(val)) > 15:
        return {"valid": False, "value": str(val), "amount_int": val, "reason": "out_of_range"}
    return {"valid": True, "value": str(val), "amount_int": val, "reason": "ok_toman_to_rial" if is_toman else "ok"}


def validate_receipt_tracking(raw_text):
    t = to_ascii_digits(raw_text)
    lbl = re.search(r"(?:پیگیری|مرجع|ارجاع|رسید|شماره\s*تراکنش)[^\d]{0,16}(\d{6,20})", t)
    if lbl:
        return {"valid": True, "value": lbl.group(1), "reason": "ok_labeled"}
    m = re.search(r"\b(\d{6,20})\b", t)
    if m:
        return {"valid": True, "value": m.group(1), "reason": "ok"}
    digits = re.sub(r"\D", "", t)
    return {"valid": len(digits) >= 6, "value": digits[:20], "reason": "ok_digits" if len(digits) >= 6 else "tracking_too_short"}


def validate_receipt_date(raw_text):
    base = validate_jalali_date(raw_text)
    if not base["valid"]:
        return base
    t = to_ascii_digits(raw_text)
    tm = re.search(r"\b([01]?\d|2[0-3]):([0-5]\d)\b", t)
    if tm:
        return {"valid": True, "value": f"{base['value']} {int(tm.group(1)):02d}:{tm.group(2)}", "reason": "ok_with_time"}
    return base


def validate_receipt_card_or_account(raw_text):
    t = to_ascii_digits(raw_text).upper()
    compact = re.sub(r"[\s\-]", "", t)
    if "IR" in compact:
        ib = validate_iran_iban(compact)
        if ib["valid"]:
            return {"valid": True, "value": ib["value"], "reason": "iban_mod97_ok"}
    m_mask = re.search(r"(\d{4,6})[*×xX\-]{2,8}(\d{4})", compact)
    if m_mask:
        return {"valid": True, "value": f"{m_mask.group(1)}******{m_mask.group(2)}", "reason": "masked_card_ok"}
    m_card = re.search(r"(?<!\d)(\d{16})(?!\d)", compact)
    if m_card:
        return {"valid": True, "value": m_card.group(1), "reason": "card_16_ok"}
    digits = re.sub(r"\D", "", compact)
    if 6 <= len(digits) <= 18:
        return {"valid": True, "value": digits, "reason": "account_ok"}
    return {"valid": False, "value": compact[:26], "reason": "card_or_account_not_found"}


def validate_field(field_name, raw_value):
    if field_name == "sayad_id":
        return validate_sayadi_id(raw_value)
    if field_name == "shaba":
        return validate_iran_iban(raw_value)
    if field_name == "serial":
        return validate_serial(raw_value)
    if field_name == "date":
        return validate_jalali_date(raw_value)
    if field_name == "amount_digit":
        return validate_amount_digit(raw_value)
    if field_name == "receipt_amount":
        return validate_receipt_amount(raw_value)
    if field_name == "receipt_tracking":
        return validate_receipt_tracking(raw_value)
    if field_name == "receipt_date":
        return validate_receipt_date(raw_value)
    if field_name == "receipt_card_or_account":
        return validate_receipt_card_or_account(raw_value)
    return {"valid": False, "value": str(raw_value or ""), "reason": "unknown_field"}


def _decode_base64_bytes(raw_b64, max_bytes):
    s = str(raw_b64 or "").strip()
    if not s:
        return None, ".png"
    ext = ".png"
    m = re.match(r"^data:image/([a-zA-Z0-9+.-]+);base64,(.+)$", s, flags=re.S)
    if m:
        subtype = m.group(1).lower()
        ext = ".jpg" if subtype in ("jpeg", "jpg") else (".webp" if subtype == "webp" else ".png")
        s = m.group(2)
    raw = base64.b64decode(s)
    if len(raw) > max_bytes:
        raise ValueError("Image exceeds maximum allowed byte size")
    return raw, ext


class FeedbackStore:
    """Human-in-the-Loop Active Learning storage inside feedback_dataset/."""

    def __init__(self, root_dir="feedback_dataset", retrain_threshold=DEFAULT_RETRAIN_THRESHOLD):
        self.root = Path(root_dir).resolve()
        self.images_dir = self.root / "images"
        self.meta_dir = self.root / "meta"
        self.labels_file = self.root / "labels.jsonl"
        self.stats_file = self.root / "stats.json"
        self.retrain_threshold = max(1, int(retrain_threshold))
        self.ensure_dirs()

    def ensure_dirs(self):
        self.images_dir.mkdir(parents=True, exist_ok=True)
        self.meta_dir.mkdir(parents=True, exist_ok=True)
        for fk in VALID_FIELDS:
            (self.images_dir / fk).mkdir(parents=True, exist_ok=True)

    def _safe_write_stats(self, stats):
        tmp = self.stats_file.with_suffix(".tmp")
        tmp.write_text(json.dumps(stats, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, self.stats_file)

    def get_stats(self):
        counts = {fk: 0 for fk in VALID_FIELDS}
        by_doc_type = {dt: 0 for dt in VALID_DOC_TYPES}
        total = 0
        if self.labels_file.exists():
            with self.labels_file.open("r", encoding="utf-8") as f:
                for line in f:
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        rec = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    total += 1
                    fk = str(rec.get("field", ""))
                    if fk in counts:
                        counts[fk] += 1
                    dt = str(rec.get("doc_type") or ("receipt" if fk in RECEIPT_FIELDS else "cheque"))
                    if dt in by_doc_type:
                        by_doc_type[dt] += 1
        stats = {
            "total": total,
            "by_field": counts,
            "by_doc_type": by_doc_type,
            "retrain_threshold": self.retrain_threshold,
            "ready_for_retrain": total >= self.retrain_threshold,
            "remaining_until_retrain": max(0, self.retrain_threshold - total),
            "dataset_dir": str(self.root),
            "updated_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        }
        self._safe_write_stats(stats)
        return stats

    def record_feedback(
        self,
        field,
        corrected_value,
        predicted_value="",
        crop_path="",
        crop_base64="",
        bbox_norm=None,
        cheque_id="",
        doc_type="",
        model_version="",
        reviewer="",
    ):
        fk = str(field or "").strip()
        if fk not in VALID_FIELDS:
            raise ValueError(f"Unsupported field '{fk}'. Expected one of {VALID_FIELDS}")
        clean_corrected = normalize_persian(corrected_value)
        if not clean_corrected:
            raise ValueError("corrected_value is required")

        inferred_doc = doc_type if doc_type in VALID_DOC_TYPES else ("receipt" if fk in RECEIPT_FIELDS else "cheque")
        sample_id = f"{fk}_{datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%S')}_{uuid.uuid4().hex[:8]}"
        saved_rel_crop = ""

        if crop_base64:
            raw, ext = _decode_base64_bytes(crop_base64, MAX_CROP_BYTES)
            dest = (self.images_dir / fk / f"{sample_id}{ext}").resolve()
            if self.images_dir not in dest.parents:
                raise ValueError("Unsafe crop output path")
            dest.write_bytes(raw)
            saved_rel_crop = f"images/{fk}/{sample_id}{ext}"
        elif crop_path and Path(crop_path).is_file():
            src = Path(crop_path)
            ext = src.suffix.lower() if src.suffix.lower() in (".png", ".jpg", ".jpeg", ".webp") else ".png"
            raw = src.read_bytes()
            if len(raw) <= MAX_CROP_BYTES:
                dest = (self.images_dir / fk / f"{sample_id}{ext}").resolve()
                dest.write_bytes(raw)
                saved_rel_crop = f"images/{fk}/{sample_id}{ext}"

        validation = validate_field(fk, clean_corrected)
        record = {
            "sample_id": sample_id,
            "created_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
            "doc_type": inferred_doc,
            "cheque_id": str(cheque_id or "")[:80],
            "field": fk,
            "predicted_value": normalize_persian(predicted_value)[:120],
            "corrected_value": validation["value"] or clean_corrected[:120],
            "raw_corrected_value": clean_corrected[:120],
            "validation_ok": bool(validation["valid"]),
            "bbox_norm": bbox_norm if (isinstance(bbox_norm, (list, tuple)) and len(bbox_norm) == 4) else None,
            "crop_path": saved_rel_crop,
            "model_version": str(model_version or "")[:64],
            "reviewer": str(reviewer or "")[:64],
        }

        with self.labels_file.open("a", encoding="utf-8") as lf:
            lf.write(json.dumps(record, ensure_ascii=False) + "\n")
        (self.meta_dir / f"{sample_id}.json").write_text(
            json.dumps(record, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        stats = self.get_stats()
        return {"ok": True, "record": record, "stats": stats}

    def export_zip(self, out_zip_path):
        dest = Path(out_zip_path).resolve()
        dest.parent.mkdir(parents=True, exist_ok=True)
        stats = self.get_stats()
        with zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED) as zf:
            if self.labels_file.exists():
                zf.write(self.labels_file, arcname="labels.jsonl")
            if self.stats_file.exists():
                zf.write(self.stats_file, arcname="stats.json")
            for p in sorted(self.images_dir.rglob("*")):
                if p.is_file():
                    zf.write(p, arcname=str(p.relative_to(self.root)).replace("\\", "/"))
        return {"ok": True, "zip_path": str(dest), "stats": stats}


def _make_ort_session(ort, onnx_path, max_threads=2):
    so = ort.SessionOptions()
    so.intra_op_num_threads = max(1, min(int(max_threads), os.cpu_count() or 1, 4))
    so.inter_op_num_threads = 1
    so.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
    so.enable_cpu_mem_arena = False
    so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    return ort.InferenceSession(str(onnx_path), sess_options=so, providers=["CPUExecutionProvider"])


def _nms_boxes(boxes_xyxy, scores, iou_thr=0.45):
    import numpy as np

    if len(boxes_xyxy) == 0:
        return []
    boxes = np.asarray(boxes_xyxy, dtype=np.float32)
    sc = np.asarray(scores, dtype=np.float32)
    order = sc.argsort()[::-1]
    keep = []
    areas = (boxes[:, 2] - boxes[:, 0]).clip(0) * (boxes[:, 3] - boxes[:, 1]).clip(0)
    while order.size > 0:
        i = int(order[0])
        keep.append(i)
        if order.size == 1:
            break
        rest = order[1:]
        xx1 = np.maximum(boxes[i, 0], boxes[rest, 0])
        yy1 = np.maximum(boxes[i, 1], boxes[rest, 1])
        xx2 = np.minimum(boxes[i, 2], boxes[rest, 2])
        yy2 = np.minimum(boxes[i, 3], boxes[rest, 3])
        inter = (xx2 - xx1).clip(0) * (yy2 - yy1).clip(0)
        iou = inter / np.maximum(areas[i] + areas[rest] - inter, 1e-6)
        order = rest[iou <= iou_thr]
    return keep


class SayadiOfflinePipeline:
    """3-stage CPU-only ONNX inference engine for Iranian Sayadi cheques."""

    def __init__(self, models_dir="models/ocr/tinyocr", feedback_dir="feedback_dataset", max_threads=2):
        self.models_dir = Path(models_dir).resolve()
        self.max_threads = max(1, min(int(max_threads), os.cpu_count() or 1, 4))
        self.feedback = FeedbackStore(feedback_dir)
        self.model_version = self._read_model_version()
        self._det_sess = None
        self._det_cfg = {}
        self._printed_sess = None
        self._printed_cfg = {}
        self._printed_vocab = {}
        self._digit_sess = None
        self._digit_cfg = {}
        self._anchors = self._load_anchors()
        self._initialized = False

    def _read_model_version(self):
        manifest = self.models_dir / "manifest.json"
        if manifest.is_file():
            try:
                return str(json.loads(manifest.read_text(encoding="utf-8")).get("version", "custom"))
            except Exception:
                pass
        return "anchors-fallback"

    def _load_anchors(self):
        anchors = {**DEFAULT_SAYADI_ANCHORS, **DEFAULT_RECEIPT_ANCHORS}
        p = self.models_dir / "sayadi_layout_anchors.json"
        if p.is_file():
            try:
                data = json.loads(p.read_text(encoding="utf-8"))
                zones = data.get("zones", {})
                aliases = {"sayadiId": "sayad_id", "iban": "shaba", "amount": "amount_digit"}
                for k, v in zones.items():
                    key = aliases.get(k, k)
                    if key in VALID_FIELDS and isinstance(v, (list, tuple)) and len(v) == 4:
                        anchors[key] = tuple(float(x) for x in v)
                for k, v in (data.get("receipt_zones", {}) or {}).items():
                    if k in RECEIPT_FIELDS and isinstance(v, (list, tuple)) and len(v) == 4:
                        anchors[k] = tuple(float(x) for x in v)
            except Exception:
                pass
        return anchors

    @staticmethod
    def _is_purple_sayadi_cheque(bgr):
        import cv2
        import numpy as np

        hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV)
        mask = cv2.inRange(hsv, (118, 18, 95), (172, 255, 255))
        return (float(np.count_nonzero(mask)) / max(float(mask.size), 1.0)) > 0.08

    def load_models(self):
        if self._initialized:
            return
        self._initialized = True
        import onnxruntime as ort

        det_onnx = self.models_dir / "det_layout_sayadi.onnx"
        if det_onnx.is_file():
            self._det_sess = _make_ort_session(ort, det_onnx, self.max_threads)
            cfg_p = self.models_dir / "det_layout_sayadi_config.json"
            self._det_cfg = json.loads(cfg_p.read_text(encoding="utf-8")) if cfg_p.is_file() else {}

        for rec_name, cfg_name, voc_name in (
            ("rec_printed_fa.onnx", "rec_printed_fa_config.json", "rec_printed_fa_vocab.json"),
            ("rec_handwritten.onnx", "rec_handwritten_config.json", "rec_handwritten_vocab.json"),
        ):
            rec_onnx = self.models_dir / rec_name
            voc_p = self.models_dir / voc_name
            if rec_onnx.is_file() and voc_p.is_file():
                self._printed_sess = _make_ort_session(ort, rec_onnx, self.max_threads)
                self._printed_vocab = json.loads(voc_p.read_text(encoding="utf-8")).get("id2label", {})
                cfg_p = self.models_dir / cfg_name
                self._printed_cfg = json.loads(cfg_p.read_text(encoding="utf-8")) if cfg_p.is_file() else {}
                break

        dig_onnx = self.models_dir / "rec_digits_hoda.onnx"
        if dig_onnx.is_file():
            self._digit_sess = _make_ort_session(ort, dig_onnx, self.max_threads)
            cfg_p = self.models_dir / "rec_digits_hoda_config.json"
            self._digit_cfg = json.loads(cfg_p.read_text(encoding="utf-8")) if cfg_p.is_file() else {}

    @staticmethod
    def preprocess_cheque_gray(bgr):
        import cv2
        import numpy as np

        b, g, r = cv2.split(bgr)
        w = np.clip(r.astype(np.float32) * 0.62 + g.astype(np.float32) * 0.30 + b.astype(np.float32) * 0.08, 0, 255).astype(np.uint8)
        lo, hi = np.percentile(w, (2, 98))
        if hi - lo > 18:
            w = np.clip((w.astype(np.float32) - lo) * (255.0 / (hi - lo)), 0, 255).astype(np.uint8)
        return cv2.createCLAHE(clipLimit=2.2, tileGridSize=(8, 8)).apply(w)

    def detect_field_boxes(self, bgr, doc_type="auto"):
        """Stage 1: YOLOv8n ONNX detector returning normalized [x, y, w, h] per field for cheques & receipts."""
        if self._det_sess is None:
            resolved = doc_type if doc_type in VALID_DOC_TYPES else ("cheque" if self._is_purple_sayadi_cheque(bgr) else "receipt")
            target_keys = CHEQUE_FIELDS if resolved == "cheque" else RECEIPT_FIELDS
            return resolved, {k: {"box": list(self._anchors[k]), "conf": 0.5, "source": "anchor"} for k in target_keys}

        import cv2
        import numpy as np

        in_w = int(self._det_cfg.get("inputWidth", 640))
        in_h = int(self._det_cfg.get("inputHeight", 640))
        labels = self._det_cfg.get("labels", list(VALID_FIELDS))
        conf_thr = float(self._det_cfg.get("confThreshold", 0.28))
        iou_thr = float(self._det_cfg.get("iouThreshold", 0.45))

        orig_h, orig_w = bgr.shape[:2]
        scale = min(in_w / max(orig_w, 1), in_h / max(orig_h, 1))
        nw, nh = int(round(orig_w * scale)), int(round(orig_h * scale))
        pad_x, pad_y = (in_w - nw) // 2, (in_h - nh) // 2
        canvas = np.full((in_h, in_w, 3), 114, dtype=np.uint8)
        canvas[pad_y:pad_y + nh, pad_x:pad_x + nw] = cv2.resize(bgr, (nw, nh), interpolation=cv2.INTER_LINEAR)
        inp = (cv2.cvtColor(canvas, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0).transpose(2, 0, 1)[None, ...]

        raw = np.asarray(self._det_sess.run(None, {self._det_sess.get_inputs()[0].name: inp})[0])
        if raw.ndim == 3:
            raw = raw[0]
        if raw.shape[0] < raw.shape[1] and raw.shape[0] == 4 + len(labels):
            preds = raw.T
        else:
            preds = raw

        boxes_xyxy, scores, cls_ids = [], [], []
        for row in preds:
            if row.size < 4 + len(labels):
                continue
            cls_scores = row[4:4 + len(labels)]
            cid = int(np.argmax(cls_scores))
            sc = float(cls_scores[cid])
            if sc < conf_thr:
                continue
            cx, cy, bw, bh = row[0], row[1], row[2], row[3]
            x1 = (cx - bw / 2 - pad_x) / scale
            y1 = (cy - bh / 2 - pad_y) / scale
            x2 = (cx + bw / 2 - pad_x) / scale
            y2 = (cy + bh / 2 - pad_y) / scale
            boxes_xyxy.append([max(0.0, x1), max(0.0, y1), min(float(orig_w), x2), min(float(orig_h), y2)])
            scores.append(sc)
            cls_ids.append(cid)

        keep = _nms_boxes(boxes_xyxy, scores, iou_thr=iou_thr)
        best = {}
        cheque_votes = 0.0
        receipt_votes = 0.0
        for idx in keep:
            name = labels[cls_ids[idx]]
            if name in CHEQUE_FIELDS:
                cheque_votes += scores[idx]
            elif name in RECEIPT_FIELDS:
                receipt_votes += scores[idx]
            if name not in best or scores[idx] > best[name]["conf"]:
                x1, y1, x2, y2 = boxes_xyxy[idx]
                best[name] = {
                    "box": [round(x1 / orig_w, 4), round(y1 / orig_h, 4), round((x2 - x1) / orig_w, 4), round((y2 - y1) / orig_h, 4)],
                    "conf": round(scores[idx], 3),
                    "source": "yolov8n-onnx",
                }
        if doc_type in VALID_DOC_TYPES:
            resolved = doc_type
        elif receipt_votes > cheque_votes:
            resolved = "receipt"
        elif cheque_votes > 0:
            resolved = "cheque"
        else:
            resolved = "cheque" if self._is_purple_sayadi_cheque(bgr) else "receipt"

        target_keys = CHEQUE_FIELDS if resolved == "cheque" else RECEIPT_FIELDS
        out = {}
        for fk in target_keys:
            out[fk] = best[fk] if fk in best else {"box": list(self._anchors[fk]), "conf": 0.4, "source": "anchor-fallback"}
        return resolved, out

    def read_printed_crop(self, gray_crop):
        """Stage 2: Native Persian CRNN ONNX CTC reader."""
        if self._printed_sess is None or gray_crop is None or gray_crop.size == 0:
            return "", 0.0
        import cv2
        import numpy as np

        in_h = int(self._printed_cfg.get("inputHeight", 32))
        in_w = int(self._printed_cfg.get("inputWidth", 384))
        in_ch = int(self._printed_cfg.get("channels", 1))
        blank_id = int(self._printed_cfg.get("blankId", 0))
        time_axis = int(self._printed_cfg.get("timeAxis", 0))

        resized = cv2.resize(gray_crop, (in_w, in_h), interpolation=cv2.INTER_CUBIC).astype(np.float32) / 255.0
        inp = resized.reshape(1, 1, in_h, in_w) if in_ch == 1 else np.repeat(resized[None, :, :], in_ch, axis=0)[None, ...]
        logits = self._printed_sess.run(None, {self._printed_sess.get_inputs()[0].name: inp})[0]
        seq = logits[:, 0, :] if time_axis == 0 else logits[0, :, :]
        ids = np.argmax(seq, axis=-1)

        chars, confs, prev = [], [], -1
        for t_idx, tid_raw in enumerate(ids):
            tid = int(tid_raw)
            if tid != blank_id and tid != prev:
                ch = self._printed_vocab.get(str(tid), "")
                if ch:
                    chars.append(ch)
                    row = seq[t_idx]
                    e = np.exp(row - np.max(row))
                    confs.append(float(e[tid] / max(float(np.sum(e)), 1e-9)))
            prev = tid
        return normalize_persian("".join(chars)), round(sum(confs) / max(len(confs), 1), 3) if confs else 0.0

    def read_handwritten_digits_crop(self, gray_crop, max_digits=15):
        """Stage 3: OpenCV line-removal + digit segmentation + Hoda CNN ONNX (1x32x32)."""
        if self._digit_sess is None or gray_crop is None or gray_crop.size == 0:
            return "", 0.0
        import cv2
        import numpy as np

        ch, cw = gray_crop.shape[:2]
        if ch < 72:
            sc = 72.0 / max(ch, 1)
            gray_crop = cv2.resize(gray_crop, (max(1, int(cw * sc)), max(1, int(ch * sc))), interpolation=cv2.INTER_CUBIC)
            ch, cw = gray_crop.shape[:2]
        bw = cv2.adaptiveThreshold(gray_crop, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, 25, 13)
        hk = cv2.getStructuringElement(cv2.MORPH_RECT, (max(12, cw // 7), 1))
        vk = cv2.getStructuringElement(cv2.MORPH_RECT, (1, max(12, ch // 3)))
        lines = cv2.bitwise_or(cv2.morphologyEx(bw, cv2.MORPH_OPEN, hk), cv2.morphologyEx(bw, cv2.MORPH_OPEN, vk))
        cleaned = cv2.morphologyEx(cv2.subtract(bw, lines), cv2.MORPH_OPEN, np.ones((2, 2), np.uint8))
        cnts, _ = cv2.findContours(cleaned, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)

        boxes = []
        for c in cnts:
            x, y, bw_c, bh_c = cv2.boundingRect(c)
            if bh_c < max(8, int(ch * 0.16)) or bh_c > int(ch * 0.94) or bw_c < 3 or bw_c > int(ch * 1.15) or bw_c * bh_c < 35:
                continue
            boxes.append((x, y, bw_c, bh_c))
        boxes.sort(key=lambda b: b[0])
        if not boxes:
            return "", 0.0

        input_name = self._digit_sess.get_inputs()[0].name
        digits, confs = [], []
        for (x, y, bw_c, bh_c) in boxes[:max_digits]:
            roi = gray_crop[max(0, y - 2):min(ch, y + bh_c + 2), max(0, x - 2):min(cw, x + bw_c + 2)]
            side = max(roi.shape[:2]) + 6
            bg = int(np.percentile(roi, 85))
            canvas = np.full((side, side), bg, dtype=np.uint8)
            oy, ox = (side - roi.shape[0]) // 2, (side - roi.shape[1]) // 2
            canvas[oy:oy + roi.shape[0], ox:ox + roi.shape[1]] = roi
            inp = (cv2.resize(canvas, (32, 32), interpolation=cv2.INTER_AREA).astype(np.float32) / 255.0).reshape(1, 1, 32, 32)
            logits = self._digit_sess.run(None, {input_name: inp})[0][0]
            e = np.exp(logits - np.max(logits))
            probs = e / np.sum(e)
            cid = int(np.argmax(probs))
            digits.append(str(cid))
            confs.append(float(probs[cid]))
        return "".join(digits), round(sum(confs) / max(len(confs), 1), 3)

    def predict_bgr(self, bgr, doc_type="auto", include_crop_base64=True):
        import cv2

        self.load_models()
        h, w = bgr.shape[:2]
        gray = self.preprocess_cheque_gray(bgr)
        resolved_doc_type, detected = self.detect_field_boxes(bgr, doc_type=doc_type)
        doc_id = uuid.uuid4().hex[:12]

        fields_out = {}
        needs_review = False
        target_keys = CHEQUE_FIELDS if resolved_doc_type == "cheque" else RECEIPT_FIELDS
        for fk in target_keys:
            meta = detected[fk]
            bx, by, bw, bh = meta["box"]
            x0, y0 = max(0, int(bx * w)), max(0, int(by * h))
            x1, y1 = min(w, int((bx + bw) * w)), min(h, int((by + bh) * h))
            crop = gray[y0:y1, x0:x1]

            if fk in ("sayad_id", "shaba", "serial"):
                raw_txt, rec_conf = self.read_printed_crop(crop)
            elif fk in ("amount_digit", "date"):
                max_d = 15 if fk == "amount_digit" else 8
                raw_txt, rec_conf = self.read_handwritten_digits_crop(crop, max_digits=max_d)
            else:
                # Receipts: read printed Persian CRNN first, fall back to Hoda handwritten digits on amount/date if weak
                raw_txt, rec_conf = self.read_printed_crop(crop)
                val_try = validate_field(fk, raw_txt)
                if fk in ("receipt_amount", "receipt_date") and (not val_try["valid"] or rec_conf < 0.65):
                    hw_txt, hw_conf = self.read_handwritten_digits_crop(crop, max_digits=15 if fk == "receipt_amount" else 8)
                    if hw_txt and validate_field(fk, hw_txt)["valid"]:
                        raw_txt, rec_conf = hw_txt, hw_conf

            val_info = validate_field(fk, raw_txt)
            if not val_info["valid"] or rec_conf < 0.78:
                needs_review = True

            crop_b64 = ""
            if include_crop_base64 and crop.size > 0:
                ok_enc, enc = cv2.imencode(".png", crop)
                if ok_enc:
                    crop_b64 = "data:image/png;base64," + base64.b64encode(enc.tobytes()).decode("ascii")

            fields_out[fk] = {
                "value": val_info["value"],
                "raw_text": raw_txt,
                "confidence": rec_conf,
                "det_confidence": meta["conf"],
                "det_source": meta["source"],
                "bbox_norm": meta["box"],
                "valid": bool(val_info["valid"]),
                "validation_reason": val_info["reason"],
                "crop_base64": crop_b64,
            }

        return {
            "success": True,
            "cheque_id": doc_id,
            "doc_type": resolved_doc_type,
            "model_version": self.model_version,
            "offline_only": True,
            "needs_review": needs_review,
            "fields": fields_out,
            "feedback_endpoint": "/feedback",
            "feedback_stats": self.feedback.get_stats(),
        }

    def predict_file(self, image_path, doc_type="auto", include_crop_base64=True):
        import cv2

        bgr = cv2.imread(str(image_path))
        if bgr is None:
            raise ValueError(f"Could not read image: {image_path}")
        return self.predict_bgr(bgr, doc_type=doc_type, include_crop_base64=include_crop_base64)


def run_http_server(pipeline, host="127.0.0.1", port=8765):
    """Lightweight stdlib HTTP server for offline CPU inference & Human-in-the-Loop feedback."""

    class Handler(BaseHTTPRequestHandler):
        def _send_json(self, code, payload):
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _read_json(self):
            ln = int(self.headers.get("Content-Length", "0") or "0")
            if ln <= 0 or ln > MAX_IMAGE_BYTES * 2:
                return {}
            return json.loads(self.rfile.read(ln).decode("utf-8"))

        def log_message(self, format, *args):  # keep stdout clean
            return

        def do_GET(self):
            if self.path == "/health":
                self._send_json(200, {"ok": True, "offline": True, "model_version": pipeline.model_version, "doc_types": list(VALID_DOC_TYPES)})
            elif self.path == "/feedback/stats":
                self._send_json(200, pipeline.feedback.get_stats())
            elif self.path == "/feedback/export":
                out_p = pipeline.feedback.root / "feedback_bundle.zip"
                pipeline.feedback.export_zip(out_p)
                data = out_p.read_bytes()
                self.send_response(200)
                self.send_header("Content-Type", "application/zip")
                self.send_header("Content-Disposition", 'attachment; filename="feedback_bundle.zip"')
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
            else:
                self._send_json(404, {"error": "not_found"})

        def do_POST(self):
            try:
                body = self._read_json()
                if self.path == "/predict":
                    doc_type = str(body.get("doc_type", "auto"))
                    if body.get("image_base64"):
                        import cv2
                        import numpy as np
                        raw, _ = _decode_base64_bytes(body["image_base64"], MAX_IMAGE_BYTES)
                        bgr = cv2.imdecode(np.frombuffer(raw, dtype=np.uint8), cv2.IMREAD_COLOR)
                        if bgr is None:
                            raise ValueError("Invalid image_base64 payload")
                        res = pipeline.predict_bgr(bgr, doc_type=doc_type, include_crop_base64=bool(body.get("include_crops", True)))
                    elif body.get("image_path"):
                        res = pipeline.predict_file(body["image_path"], doc_type=doc_type, include_crop_base64=bool(body.get("include_crops", True)))
                    else:
                        raise ValueError("Provide image_base64 or image_path")
                    self._send_json(200, res)
                elif self.path == "/feedback":
                    res = pipeline.feedback.record_feedback(
                        field=body.get("field", ""),
                        corrected_value=body.get("corrected_value", ""),
                        predicted_value=body.get("predicted_value", ""),
                        crop_path=body.get("crop_path", ""),
                        crop_base64=body.get("crop_base64", ""),
                        bbox_norm=body.get("bbox_norm"),
                        cheque_id=body.get("cheque_id", ""),
                        doc_type=body.get("doc_type", ""),
                        model_version=body.get("model_version", pipeline.model_version),
                        reviewer=body.get("reviewer", ""),
                    )
                    self._send_json(200, res)
                else:
                    self._send_json(404, {"error": "not_found"})
            except Exception as exc:
                self._send_json(400, {"ok": False, "error": str(exc)})

    server = HTTPServer((host, int(port)), Handler)
    print(f"[Sayadi+Receipt Offline] Serving on http://{host}:{port} (offline CPU ONNX + feedback_dataset/)", flush=True)
    server.serve_forever()


def main():
    parser = argparse.ArgumentParser(description="Offline 3-stage Sayadi cheque & receipt OCR + feedback loop")
    parser.add_argument("--models-dir", default="models/ocr/tinyocr")
    parser.add_argument("--feedback-dir", default="feedback_dataset")
    parser.add_argument("--max-threads", type=int, default=2)
    parser.add_argument("--image", default="")
    parser.add_argument("--doc-type", default="auto", choices=("auto", "cheque", "receipt"))
    parser.add_argument("--no-crops", action="store_true")
    parser.add_argument("--feedback-json", default="")
    parser.add_argument("--feedback-stats", action="store_true")
    parser.add_argument("--export-feedback", default="")
    parser.add_argument("--serve", action="store_true")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()

    pipeline = SayadiOfflinePipeline(args.models_dir, args.feedback_dir, args.max_threads)

    if args.serve:
        run_http_server(pipeline, host=args.host, port=args.port)
        return 0
    if args.feedback_stats:
        print(json.dumps(pipeline.feedback.get_stats(), ensure_ascii=False))
        return 0
    if args.export_feedback:
        print(json.dumps(pipeline.feedback.export_zip(args.export_feedback), ensure_ascii=False))
        return 0
    if args.feedback_json:
        payload = json.loads(args.feedback_json)
        res = pipeline.feedback.record_feedback(**payload)
        print(json.dumps(res, ensure_ascii=False))
        return 0
    if args.image:
        res = pipeline.predict_file(args.image, doc_type=args.doc_type, include_crop_base64=not args.no_crops)
        print(json.dumps(res, ensure_ascii=False))
        return 0

    parser.print_help()
    return 0


if __name__ == "__main__":
    sys.exit(main())
