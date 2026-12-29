#!/usr/bin/env python3
"""
Strictly offline ONNX runner for Delkam TinyOCR.
Supports:
  1. rec_digits_hoda.onnx     — Sayadi 6-zone printed/handwritten digit extractor (0-9)
  2. det_craft.onnx           — Optional neural CRAFT text detector (replaces OpenCV dilation)
  3. rec_handwritten.onnx     — Full Persian text & handwriting CRNN (Hezar crnn-base-fa-v2)
  4. trocr_encoder/decoder    — Optional Transformer Persian handwriting model (Hezar trocr-base-fa-v2/v1)

Visual zones FIRST — never touches QR code.

CLI contract (invoked by backend/offline-ocr-service.js):
  python scripts/tinyocr-runner.py --image <path> --model-dir models/ocr/tinyocr --mode sayadi_cheque|receipt|invoice|document

Outputs a single JSON line to stdout:
  { "success": true, "fields": {...}, "confidences": {...}, "rawText": "..." }
"""
import argparse
import json
import os
import sys

# Matches SAYADI_CHEQUE_ZONES in backend/offline-ocr-service.js
ZONES = {
    "serial": (0.14, 0.12, 0.23, 0.12),
    "sayadiId": (0.14, 0.23, 0.26, 0.11),
    "date": (0.59, 0.11, 0.28, 0.15),
    "amount": (0.02, 0.61, 0.43, 0.19),
    "iban": (0.12, 0.80, 0.46, 0.14),
    "signature": (0.60, 0.49, 0.34, 0.33),
    "bankHeader": (0.34, 0.03, 0.28, 0.18),
    "bodyWords": (0.05, 0.30, 0.90, 0.30),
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
        if bh_c < min_h or bh_c > max_h:
            continue
        if bw_c < 3 or bw_c > int(ch * 1.15):
            continue
        if bw_c * bh_c < 35:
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


def load_text_crnn(model_dir, ort):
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

    sess = ort.InferenceSession(model_path, providers=["CPUExecutionProvider"])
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

    # Preserve aspect ratio while fitting inside (in_h, in_w) with light padding
    scale = min(float(in_h) / max(h, 1), float(in_w) / max(w, 1))
    nh = max(1, min(in_h, int(h * scale)))
    nw = max(1, min(in_w, int(w * scale)))
    resized = cv2.resize(gray_line, (nw, nh), interpolation=cv2.INTER_AREA if scale < 1 else cv2.INTER_CUBIC)
    bg_val = int(np.percentile(gray_line, 88))
    canvas = np.full((in_h, in_w), bg_val, dtype=np.uint8)
    # Right-align Persian text lines slightly when shorter than canvas
    oy = (in_h - nh) // 2
    ox = in_w - nw
    canvas[oy : oy + nh, ox : ox + nw] = resized

    arr = canvas.astype(np.float32) / 255.0
    if in_ch == 1:
        inp = arr.reshape(1, 1, in_h, in_w)
    else:
        inp = np.repeat(arr[None, :, :], in_ch, axis=0)[None, ...]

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
    return text


def load_craft_detector(model_dir, ort):
    model_path = os.path.join(model_dir, "det_craft.onnx")
    if not os.path.exists(model_path):
        return None
    cfg_path = os.path.join(model_dir, "det_craft_config.json")
    cfg = {}
    if os.path.exists(cfg_path):
        with open(cfg_path, "r", encoding="utf-8") as cf:
            cfg = json.load(cf)
    sess = ort.InferenceSession(model_path, providers=["CPUExecutionProvider"])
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
        text_map = score_map[0]
        link_map = score_map[1]
    elif score_map.ndim == 3 and score_map.shape[-1] >= 2:
        text_map = score_map[:, :, 0]
        link_map = score_map[:, :, 1]
    else:
        return []

    comb = np.clip(text_map + link_map, 0, 1)
    mask = (comb > 0.42).astype(np.uint8) * 255
    # Merge adjacent characters/words horizontally into reading lines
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
        x0 = max(0, int(x * sx) - 4)
        y0 = max(0, int(y * sy) - 4)
        x1 = min(orig_w, int((x + cw) * sx) + 4)
        y1 = min(orig_h, int((y + ch) * sy) + 4)
        if (y1 - y0) < 10 or (x1 - x0) < 20:
            continue
        boxes.append((y0, x0, x1 - x0, y1 - y0))

    boxes.sort(key=lambda b: b[0])
    return [gray[y : y + h, x : x + w] for (y, x, w, h) in boxes[:max_lines]]


def load_trocr_model(model_dir, ort):
    enc_path = os.path.join(model_dir, "trocr_encoder.onnx")
    dec_path = os.path.join(model_dir, "trocr_decoder.onnx")
    vocab_path = os.path.join(model_dir, "trocr_vocab.json")
    if not (os.path.exists(enc_path) and os.path.exists(dec_path) and os.path.exists(vocab_path)):
        return None
    with open(vocab_path, "r", encoding="utf-8") as vf:
        meta = json.load(vf)
    enc_sess = ort.InferenceSession(enc_path, providers=["CPUExecutionProvider"])
    dec_sess = ort.InferenceSession(dec_path, providers=["CPUExecutionProvider"])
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
        feed = {}
        for name in dec_inputs:
            if "enc" in name.lower():
                feed[name] = enc_hidden
            else:
                feed[name] = dec_ids
        logits = trocr["dec_sess"].run(None, feed)[0]
        next_id = int(np.argmax(logits[0, -1, :]))
        if next_id == eos_id:
            break
        ids.append(next_id)

    toks = []
    for tid in ids[1:]:
        if tid in special_ids or tid == eos_id or tid == trocr["pad_id"]:
            continue
        t = id2token.get(str(tid), "")
        if t:
            toks.append(t)
    return detokenize_trocr_tokens(toks)


def segment_text_lines(gray, max_lines=24):
    import cv2
    import numpy as np

    h, w = gray.shape[:2]
    if h < 16 or w < 16:
        return []
    bw = cv2.adaptiveThreshold(
        gray, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, 29, 14
    )
    # Dilate horizontally so Persian words merge into single line strips
    kx = max(18, w // 22)
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (kx, 3))
    dilated = cv2.dilate(bw, kernel, iterations=1)
    contours, _ = cv2.findContours(dilated, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)

    line_boxes = []
    for cnt in contours:
        x, y, cw, ch = cv2.boundingRect(cnt)
        if ch < 12 or ch > int(h * 0.45):
            continue
        if cw < max(28, int(w * 0.12)):
            continue
        line_boxes.append((y, x, cw, ch))

    line_boxes.sort(key=lambda b: b[0])
    crops = []
    for (y, x, cw, ch) in line_boxes[:max_lines]:
        pad = 4
        y0, y1 = max(0, y - pad), min(h, y + ch + pad)
        x0, x1 = max(0, x - pad), min(w, x + cw + pad)
        crops.append(gray[y0:y1, x0:x1])
    return crops


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--image", required=True)
    parser.add_argument("--model-dir", required=True)
    parser.add_argument("--mode", default="sayadi_cheque")
    args = parser.parse_args()

    try:
        import cv2
        import numpy as np
        import onnxruntime as ort
    except Exception as exc:
        print(json.dumps({
            "success": False,
            "error": f"Python OCR deps missing (install opencv-python-headless onnxruntime numpy): {exc}"
        }))
        return 0

    digits_path = os.path.join(args.model_dir, "rec_digits_hoda.onnx")
    craft_det = load_craft_detector(args.model_dir, ort)
    text_crnn = load_text_crnn(args.model_dir, ort)
    trocr_model = load_trocr_model(args.model_dir, ort)
    if not os.path.exists(digits_path) and text_crnn is None and trocr_model is None:
        print(json.dumps({
            "success": False,
            "error": "No ONNX models found in model dir"
        }))
        return 0

    bgr = cv2.imread(args.image)
    if bgr is None:
        print(json.dumps({"success": False, "error": "Could not read image file"}))
        return 0

    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)

    def get_text_lines(sub_bgr, sub_gray, max_lines=28):
        if craft_det is not None:
            detected = detect_lines_with_craft(sub_bgr, craft_det, max_lines=max_lines)
            if detected:
                return detected
        return segment_text_lines(sub_gray, max_lines=max_lines)

    # Full-page text mode for receipts, invoices, and handwritten slips/documents
    if args.mode in ("receipt", "invoice", "document", "pos_thermal", "handwritten_slip"):
        lines_out = []
        prefer_trocr = args.mode == "handwritten_slip" or text_crnn is None
        strips = get_text_lines(bgr, gray, max_lines=16 if (prefer_trocr and trocr_model) else 30)
        for strip in strips:
            t = ""
            if prefer_trocr and trocr_model is not None:
                t = recognize_line_trocr(strip, trocr_model)
            if not t and text_crnn is not None:
                t = recognize_text_line(strip, text_crnn)
            if not t and trocr_model is not None and not prefer_trocr:
                t = recognize_line_trocr(strip, trocr_model)
            if t:
                lines_out.append(t)
        eng = (
            "tinyocr-craft-trocr" if (craft_det and trocr_model and prefer_trocr)
            else "tinyocr-trocr" if (trocr_model and prefer_trocr)
            else "tinyocr-craft-crnn" if (craft_det and text_crnn)
            else "tinyocr-crnn" if text_crnn
            else "tinyocr-digits"
        )
        print(json.dumps({
            "success": True,
            "engine": eng,
            "fields": {},
            "confidences": {},
            "rawText": "\n".join(lines_out),
        }, ensure_ascii=False))
        return 0

    # Sayadi purple cheque mode (auto-crop + auto-orient 0/90/180/270 + 6 visual numeric zones)
    applied_rotation_deg = 0
    try:
        # 1) Detect purple Sayadi cheque bounds via HSV mask and crop margins if clear
        hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV)
        purple_mask = cv2.inRange(hsv, (120, 18, 100), (170, 255, 255))
        purple_ratio = float(np.count_nonzero(purple_mask)) / max(float(purple_mask.size), 1.0)
        if purple_ratio > 0.08:
            ys, xs = np.where(purple_mask > 0)
            if ys.size > 100:
                x0, x1 = int(np.percentile(xs, 1)), int(np.percentile(xs, 99))
                y0, y1 = int(np.percentile(ys, 1)), int(np.percentile(ys, 99))
                bw_c, bh_c = x1 - x0, y1 - y0
                area_ratio = (bw_c * bh_c) / max(float(bgr.shape[0] * bgr.shape[1]), 1.0)
                if 0.18 <= area_ratio <= 0.90:
                    pad_x, pad_y = int(bw_c * 0.03), int(bh_c * 0.04)
                    cx0, cy0 = max(0, x0 - pad_x), max(0, y0 - pad_y)
                    cx1, cy1 = min(bgr.shape[1], x1 + pad_x), min(bgr.shape[0], y1 + pad_y)
                    bgr = bgr[cy0:cy1, cx0:cx1]
        # 2) Portrait phone shot -> rotate 90° landscape candidate first
        if bgr.shape[0] > bgr.shape[1] * 1.05:
            bgr = cv2.rotate(bgr, cv2.ROTATE_90_CLOCKWISE)
            applied_rotation_deg = 90
        gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    except Exception:
        pass

    def _enhance_for_purple_cheque(bgr_img):
        # On purple Sayadi paper, Red-weighted grayscale makes lavender background bright
        # while keeping blue handwritten ink and black printed digits dark and crisp.
        b_ch, g_ch, r_ch = cv2.split(bgr_img)
        weighted = np.clip(
            r_ch.astype(np.float32) * 0.62 + g_ch.astype(np.float32) * 0.30 + b_ch.astype(np.float32) * 0.08,
            0, 255
        ).astype(np.uint8)
        p_lo, p_hi = np.percentile(weighted, (2, 98))
        if p_hi - p_lo > 20:
            stretched = np.clip((weighted.astype(np.float32) - p_lo) * (255.0 / (p_hi - p_lo)), 0, 255).astype(np.uint8)
            return stretched
        return weighted

    def _sayadi_upright_score(g_img):
        gh, gw = g_img.shape[:2]
        if gh < 20 or gw < 20:
            return 0.0
        def _dark_ratio(rx0, ry0, rx1, ry1):
            sub = g_img[int(ry0 * gh):max(1, int(ry1 * gh)), int(rx0 * gw):max(1, int(rx1 * gw))]
            return float(np.mean(sub < 115)) if sub.size else 0.0
        # Upright Sayadi: QR + serial + Sayadi ID block sits at top-left, bank emblem top-center
        return (_dark_ratio(0.02, 0.06, 0.18, 0.36) - _dark_ratio(0.02, 0.64, 0.18, 0.94)) * 6.0 + (
            _dark_ratio(0.32, 0.02, 0.68, 0.20) - _dark_ratio(0.32, 0.80, 0.68, 0.98)
        ) * 2.0

    # Pick upright between 0° and 180° using anchor geometry (and digit confidence when model is loaded)
    fields = {
        "serial": "",
        "sayadiId": "",
        "dueDate": "",
        "amountRial": 0,
        "iban": "",
        "accountNo": "",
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

    # Check upright vs 180° upside-down first
    score_geom_0 = _sayadi_upright_score(gray)
    gray_180 = cv2.rotate(gray, cv2.ROTATE_180)
    score_geom_180 = _sayadi_upright_score(gray_180)

    digits_zone_result = None
    if os.path.exists(digits_path):
        d_sess = ort.InferenceSession(digits_path, providers=["CPUExecutionProvider"])
        d_in = d_sess.get_inputs()[0].name

        def _extract_zones(g_cand):
            sr, sr_c = read_digits_in_zone(crop_zone(g_cand, ZONES["serial"]), d_sess, d_in, max_digits=14)
            sy, sy_c = read_digits_in_zone(crop_zone(g_cand, ZONES["sayadiId"]), d_sess, d_in, max_digits=16)
            dt, dt_c = read_digits_in_zone(crop_zone(g_cand, ZONES["date"]), d_sess, d_in, max_digits=8)
            am, am_c = read_digits_in_zone(crop_zone(g_cand, ZONES["amount"]), d_sess, d_in, max_digits=15)
            ib, ib_c = read_digits_in_zone(crop_zone(g_cand, ZONES["iban"]), d_sess, d_in, max_digits=26)
            score = (
                (sy_c * 3.0 if len(sy) >= 14 else sy_c)
                + (dt_c * 2.0 if len(dt) == 8 and dt.startswith(("13", "14")) else dt_c * 0.5)
                + sr_c + am_c + ib_c
                + _sayadi_upright_score(g_cand)
            )
            return (sr, sr_c, sy, sy_c, dt, dt_c, am, am_c, ib, ib_c), score

        cand0, score0 = _extract_zones(gray)
        cand180, score180 = _extract_zones(gray_180)
        if score180 > score0 + 0.15:
            bgr = cv2.rotate(bgr, cv2.ROTATE_180)
            gray = gray_180
            applied_rotation_deg = (applied_rotation_deg + 180) % 360
            digits_zone_result = cand180
        else:
            digits_zone_result = cand0
    elif score_geom_180 > score_geom_0 + 0.15:
        bgr = cv2.rotate(bgr, cv2.ROTATE_180)
        gray = gray_180
        applied_rotation_deg = (applied_rotation_deg + 180) % 360

    # PRIORITY 1: FULL-IMAGE text line detection & recognition across the ENTIRE upright cheque
    enhanced_gray = _enhance_for_purple_cheque(bgr)
    full_image_lines = []
    if text_crnn is not None or trocr_model is not None:
        strips = get_text_lines(bgr, enhanced_gray, max_lines=32)
        seen_lines = set()
        for strip in strips:
            txt = ""
            if trocr_model is not None:
                txt = recognize_line_trocr(strip, trocr_model)
            if not txt and text_crnn is not None:
                txt = recognize_text_line(strip, text_crnn)
            txt = (txt or "").strip()
            if txt and txt not in seen_lines:
                seen_lines.add(txt)
                full_image_lines.append(txt)

    # PRIORITY 2 (supplement only): approximate 6-zone digit crops to fill missing fields
    if digits_zone_result is not None:
        serial_digits, serial_conf, sayadi_digits, sayadi_conf, date_digits, date_conf, amount_digits, amount_conf, iban_digits, iban_conf = digits_zone_result
        due_date = f"{date_digits[:4]}/{date_digits[4:6]}/{date_digits[6:8]}" if len(date_digits) == 8 and date_digits.startswith(("13", "14")) else ""
        serial_formatted = f"{serial_digits[:-6]}/{serial_digits[-6:]}" if len(serial_digits) >= 8 else serial_digits
        amount_rial = int(amount_digits) if amount_digits.isdigit() and len(amount_digits) >= 5 else 0
        iban_str = f"IR{iban_digits[-24:]}" if len(iban_digits) >= 24 else ""
        account_str = iban_digits if 6 <= len(iban_digits) < 18 else ""

        fields.update({
            "serial": serial_formatted,
            "sayadiId": sayadi_digits[:16] if len(sayadi_digits) == 16 else "",
            "dueDate": due_date,
            "amountRial": amount_rial,
            "iban": iban_str,
            "accountNo": account_str,
        })
        confidences.update({
            "serial": serial_conf if serial_formatted else 0.0,
            "sayadiId": sayadi_conf if len(sayadi_digits) == 16 else 0.0,
            "dueDate": date_conf if due_date else 0.0,
            "amountRial": amount_conf if amount_rial > 0 else 0.0,
            "iban": iban_conf if iban_str else 0.0,
        })

    sig_present, sig_conf = check_signature_present(crop_zone(enhanced_gray, ZONES["signature"]))
    fields["signaturePresent"] = sig_present
    confidences["signature"] = sig_conf

    # Put full-image lines FIRST so backend full-image regex parser always sees the entire cheque
    raw_lines = [
        *full_image_lines,
        fields["serial"],
        fields["sayadiId"],
        fields["dueDate"],
        f"مبلغ {fields['amountRial']} ریال" if fields["amountRial"] > 0 else "",
        fields["iban"],
    ]
    eng_parts = ["tinyocr"]
    if craft_det is not None:
        eng_parts.append("craft")
    if trocr_model is not None:
        eng_parts.append("trocr")
    elif text_crnn is not None:
        eng_parts.append("crnn")
    else:
        eng_parts.append("digits")
    print(json.dumps({
        "success": True,
        "engine": "-".join(eng_parts),
        "scanStrategy": "full-image-first",
        "appliedRotationDeg": applied_rotation_deg,
        "fields": fields,
        "confidences": confidences,
        "rawText": "\n".join([x for x in raw_lines if x]),
    }, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
