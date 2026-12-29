#!/usr/bin/env python3
"""
Strictly offline ONNX runner for Delkam TinyOCR (Sayadi 6-zone purple cheque scanner).
Reads the 6 visual printed/handwritten zones FIRST — never touches QR code.

CLI contract (invoked by backend/offline-ocr-service.js):
  python scripts/tinyocr-runner.py --image <path> --model-dir models/ocr/tinyocr --mode sayadi_cheque

Outputs a single JSON line to stdout:
  { "success": true, "fields": {...}, "confidences": {...}, "rawText": "..." }
"""
import argparse
import json
import os
import sys

# Matches SAYADI_CHEQUE_ZONES in backend/offline-ocr-service.js
ZONES = {
    "serial": (0.13, 0.05, 0.21, 0.16),
    "sayadiId": (0.13, 0.20, 0.21, 0.11),
    "date": (0.62, 0.09, 0.22, 0.15),
    "amount": (0.03, 0.61, 0.41, 0.19),
    "iban": (0.56, 0.80, 0.34, 0.15),
    "signature": (0.60, 0.48, 0.32, 0.31),
}


def crop_zone(gray, box):
    h, w = gray.shape[:2]
    x = max(0, min(w - 1, int(box[0] * w)))
    y = max(0, min(h - 1, int(box[1] * h)))
    cw = max(1, min(w - x, int(box[2] * w)))
    ch = max(1, min(h - y, int(box[3] * h)))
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

    # Upscale small crops for cleaner box-grid segmentation
    ch, cw = crop.shape[:2]
    if ch < 80:
        scale = 80.0 / max(ch, 1)
        crop = cv2.resize(crop, (int(cw * scale), int(ch * scale)), interpolation=cv2.INTER_CUBIC)
        ch, cw = crop.shape[:2]

    # Adaptive threshold removes purple guilloche pattern & shadows
    bw = cv2.adaptiveThreshold(
        crop, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, 25, 14
    )

    # Remove long horizontal/vertical cheque box grid lines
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
        if bh_c < min_h or bh_c > max_h:
            continue
        if bw_c < 3 or bw_c > int(ch * 1.15):
            continue
        if bw_c * bh_c < 35:
            continue
        boxes.append((x, y, bw_c, bh_c))

    if not boxes:
        return "", 0.0

    # Keep largest plausible row band and sort strictly left-to-right
    boxes.sort(key=lambda b: b[0])
    # Deduplicate overlapping boxes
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
        # Pad symmetrically to square 32x32 matching TinyPersianDigitCNN training shape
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


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--image", required=True)
    parser.add_argument("--model-dir", required=True)
    parser.add_argument("--mode", default="sayadi_cheque")
    args = parser.parse_args()

    try:
        import cv2
        import onnxruntime as ort
    except Exception as exc:
        print(json.dumps({
            "success": False,
            "error": f"Python OCR deps missing (install opencv-python-headless onnxruntime): {exc}"
        }))
        return 0

    model_path = os.path.join(args.model_dir, "rec_digits_hoda.onnx")
    if not os.path.exists(model_path):
        print(json.dumps({
            "success": False,
            "error": "rec_digits_hoda.onnx not found in model dir"
        }))
        return 0

    bgr = cv2.imread(args.image)
    if bgr is None:
        print(json.dumps({"success": False, "error": "Could not read image file"}))
        return 0

    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    session = ort.InferenceSession(model_path, providers=["CPUExecutionProvider"])
    input_name = session.get_inputs()[0].name

    serial_digits, serial_conf = read_digits_in_zone(crop_zone(gray, ZONES["serial"]), session, input_name, max_digits=14)
    sayadi_digits, sayadi_conf = read_digits_in_zone(crop_zone(gray, ZONES["sayadiId"]), session, input_name, max_digits=16)
    date_digits, date_conf = read_digits_in_zone(crop_zone(gray, ZONES["date"]), session, input_name, max_digits=8)
    amount_digits, amount_conf = read_digits_in_zone(crop_zone(gray, ZONES["amount"]), session, input_name, max_digits=15)
    iban_digits, iban_conf = read_digits_in_zone(crop_zone(gray, ZONES["iban"]), session, input_name, max_digits=26)
    sig_present, sig_conf = check_signature_present(crop_zone(gray, ZONES["signature"]))

    # Format 8-digit Jalali date YYYYMMDD -> YYYY/MM/DD when plausible
    due_date = ""
    if len(date_digits) == 8 and date_digits.startswith(("13", "14")):
        due_date = f"{date_digits[:4]}/{date_digits[4:6]}/{date_digits[6:8]}"
    else:
        due_date = date_digits

    # Format serial (last 6 digits as serial, prefix as series if > 6 digits)
    serial_formatted = serial_digits
    if len(serial_digits) >= 8:
        serial_formatted = f"{serial_digits[:-6]}/{serial_digits[-6:]}"

    amount_rial = int(amount_digits) if amount_digits.isdigit() and len(amount_digits) >= 4 else 0
    iban_str = f"IR{iban_digits[-24:]}" if len(iban_digits) >= 24 else ""
    account_str = iban_digits if len(iban_digits) < 24 else ""

    fields = {
        "serial": serial_formatted,
        "sayadiId": sayadi_digits[:16] if len(sayadi_digits) >= 14 else sayadi_digits,
        "dueDate": due_date,
        "amountRial": amount_rial,
        "iban": iban_str,
        "accountNo": account_str,
        "signaturePresent": sig_present,
    }
    confidences = {
        "serial": serial_conf,
        "sayadiId": sayadi_conf,
        "dueDate": date_conf,
        "amountRial": amount_conf,
        "iban": iban_conf,
        "signature": sig_conf,
    }
    raw_lines = [
        serial_formatted,
        fields["sayadiId"],
        due_date,
        f"مبلغ {amount_rial} ریال" if amount_rial > 0 else "",
        iban_str,
    ]
    print(json.dumps({
        "success": True,
        "fields": fields,
        "confidences": confidences,
        "rawText": "\n".join([x for x in raw_lines if x]),
    }, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
