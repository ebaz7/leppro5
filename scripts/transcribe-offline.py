#!/usr/bin/env python3
"""
Offline Persian/multilingual speech-to-text runner.
Strictly local: makes ZERO network calls and prints a single JSON object to stdout.
Supported engines (auto-selected or specified via --engine):
  - vosk (primary for Persian offline: vosk-model-small-fa-0.42)
  - faster-whisper
  - whisper
"""
import argparse
import json
import os
import re
import sys
import wave

# Ensure UTF-8 stdout on all platforms (Windows/Linux)
try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass

# Automatically expose project-local Python packages (models/stt/pydeps)
# so Windows Services (LocalSystem) and portable Python can import vosk cleanly.
_PYDEPS_DIR = os.path.abspath(
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "models", "stt", "pydeps")
)
_DLL_DIR_HANDLES = []
if os.path.isdir(_PYDEPS_DIR):
    if _PYDEPS_DIR not in sys.path:
        sys.path.insert(0, _PYDEPS_DIR)
    if os.name == "nt":
        _VOSK_DLL_DIR = os.path.join(_PYDEPS_DIR, "vosk")
        if os.path.isdir(_VOSK_DLL_DIR):
            os.environ["PATH"] = _VOSK_DLL_DIR + os.pathsep + os.environ.get("PATH", "")
            if hasattr(os, "add_dll_directory"):
                try:
                    _DLL_DIR_HANDLES.append(os.add_dll_directory(_VOSK_DLL_DIR))
                except Exception:
                    pass

_PERSIAN_CHAR_MAP = str.maketrans({
    "\u064a": "\u06cc",  # Arabic yeh -> Persian yeh
    "\u0649": "\u06cc",  # Alef maksura -> Persian yeh
    "\u0643": "\u06a9",  # Arabic kaf -> Persian kaf
    "\u0629": "\u0647",  # Teh marbuta -> Heh
})

_SAFE_TOKEN_REPLACEMENTS = (
    (r"(?<!\S)می\s+(شه|شد|شدم|شدی|شدیم|شدین|شدن|شود|شوم|شوی|شویم|شوید|شوند|خوام|خوای|خواد|خوایم|خواین|خوان|خواستم|خواستی|خواست|خواهم|خواهی|خواهد|خواهیم|خواهید|خواهند|تونم|تونی|تونه|تونیم|تونین|تونن|تونستم|تونستی|تونست|توانم|توانی|تواند|توانیم|توانید|توانند|دونم|دونی|دونه|دونیم|دونین|دونن|دونستم|دانم|داند|دانیم|دانند|کنم|کنی|کنه|کنیم|کنین|کنن|کنید|کند|کردم|کردی|کرد|کردیم|کردین|کردن|ره|رم|ری|ریم|رین|رن|روم|روی|رود|رویم|روید|روند|رفتم|رفتی|رفت|گم|گی|گه|گیم|گین|گن|گویم|گوید|گوییم|گویند|گفتم|گفتی|گفت|ده|دم|دی|دیم|دین|دن|دهم|دهد|دهیم|دهید|دهند|دادم|دادی|داد|گیرم|گیری|گیره|گیریم|گیرین|گیرن|گیرید|گیرد|گیرند|ارم|اره|اریم|ارن|آیم|آیی|آید|آییم|آیید|آیند|آورم|آورد|آوریم|آورند|بیام|بیای|بیاد|آره|زنم|زنی|زنه|زنیم|زنن|زند|زنند|مونم|مونه|مونیم|مونن|مانم|ماند|فرستم|فرستی|فرسته|فرستیم|فرستن|فرستد|فرستند|دارم|داری|دارد|داریم|دارید|دارند|باشم|باشی|باشد|باشیم|باشید|باشند|بینم|بینی|بیند|بینیم|بینید|بینند)(?!\S)", "می\u200c\\1"),
    (r"(?<!\S)نمی\s+(شه|شد|شدم|شدی|شدیم|شدین|شدن|شود|شوم|شوی|شویم|شوید|شوند|خوام|خوای|خواد|خوایم|خواین|خوان|خواستم|خواستی|خواست|خواهم|خواهی|خواهد|خواهیم|خواهید|خواهند|تونم|تونی|تونه|تونیم|تونین|تونن|تونستم|تونستی|تونست|توانم|توانی|تواند|توانیم|توانید|توانند|دونم|دونی|دونه|دونیم|دونین|دونن|دونستم|دانم|داند|دانیم|دانند|کنم|کنی|کنه|کنیم|کنین|کنن|کنید|کند|کردم|کردی|کرد|کردیم|کردین|کردن|ره|رم|ری|ریم|رین|رن|روم|روی|رود|رویم|روید|روند|رفتم|رفتی|رفت|گم|گی|گه|گیم|گین|گن|گویم|گوید|گوییم|گویند|گفتم|گفتی|گفت|ده|دم|دی|دیم|دین|دن|دهم|دهد|دهیم|دهید|دهند|دادم|دادی|داد|گیرم|گیری|گیره|گیریم|گیرین|گیرن|گیرید|گیرد|گیرند|ارم|اره|اریم|ارن|آیم|آیی|آید|آییم|آیید|آیند|آورم|آورد|آوریم|آورند|مونم|مونه|مونیم|مونن|مانم|ماند|فرستم|فرستی|فرسته|فرستیم|فرستن|فرستد|فرستند|دارم|داری|دارد|داریم|دارید|دارند|باشم|باشی|باشد|باشیم|باشید|باشند|بینم|بینی|بیند|بینیم|بینید|بینند)(?!\S)", "نمی\u200c\\1"),
    (r"(?<!\S)می\s+یاد(?!\S)", "میاد"),
    (r"(?<!\S)نمی\s+یاد(?!\S)", "نمیاد"),
    (r"(?<!\S)این\s+جا(?!\S)", "اینجا"),
    (r"(?<!\S)اون\s+جا(?!\S)", "اونجا"),
    (r"(?<!\S)همین\s+جا(?!\S)", "همینجا"),
    (r"(?<!\S)آن\s+جا(?!\S)", "آنجا"),
    (r"(?<!\S)همه\s+چیز(?!\S)", "همه‌چیز"),
    (r"(?<!\S)هیچ\s+کس(?!\S)", "هیچ‌کس"),
    (r"(?<!\S)بی\s+زحمت(?!\S)", "بی‌زحمت"),
    (r"(?<!\S)ان\s+شا\s*الله(?!\S)", "انشاءالله"),
    (r"(?<!\S)انشا\s+الله(?!\S)", "انشاءالله"),
)


def _collapse_repeated_phrases(text: str) -> str:
    # Remove accidental Whisper loop repetitions like "سلام سلام سلام" or "بیست میلیون بیست میلیون بیست میلیون"
    words = text.split()
    if len(words) < 4:
        return text
    out = []
    repeat_run = 0
    for w in words:
        if out and w == out[-1]:
            repeat_run += 1
            if repeat_run >= 2:
                continue
        else:
            repeat_run = 0
        out.append(w)
    for n in (3, 2):
        cleaned = []
        i = 0
        while i < len(out):
            if i + 2 * n <= len(out) and out[i:i + n] == out[i + n:i + 2 * n]:
                phrase = out[i:i + n]
                cleaned.extend(phrase)
                i += n
                while i + n <= len(out) and out[i:i + n] == phrase:
                    i += n
            else:
                cleaned.append(out[i])
                i += 1
        out = cleaned
    return " ".join(out)


def normalize_persian_transcript(text: str) -> str:
    if not text:
        return ""
    s = str(text).translate(_PERSIAN_CHAR_MAP)
    # Remove stray ZWJ and control characters (keep ZWNJ \u200c and whitespace)
    s = re.sub(r"[\u200d\u200e\u200f\ufeff\x00-\x08\x0b\x0c\x0e-\x1f]", "", s)
    # Collapse repeated whitespace and stray repeated ZWNJs
    s = re.sub(r"\u200c{2,}", "\u200c", s)
    s = re.sub(r"\s+", " ", s).strip()
    for pattern, repl in _SAFE_TOKEN_REPLACEMENTS:
        s = re.sub(pattern, repl, s)
    # Clean ellipsis/quote/dash noise sometimes emitted by Whisper on short clips
    s = re.sub(r"\.{3,}", "…", s)
    s = re.sub(r"^[\-\–\—\.\,\،\s]+|[\-\–\—\s]+$", "", s)
    # Remove spaces before common Persian punctuation
    s = re.sub(r"\s+([،؛؟.!,:])", r"\1", s)
    s = _collapse_repeated_phrases(s)
    return s.strip()


def emit(payload: dict) -> None:
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


_MODEL_CACHE = {}


def _get_vosk_model(model_dir: str):
    key = ("vosk", os.path.abspath(model_dir))
    if key not in _MODEL_CACHE:
        from vosk import Model, SetLogLevel
        SetLogLevel(-1)
        _MODEL_CACHE.clear()
        _MODEL_CACHE[key] = Model(model_dir)
    return _MODEL_CACHE[key]


def _get_faster_whisper_model(model_dir: str):
    model_source = model_dir if os.path.isdir(model_dir) else "small"
    key = ("faster-whisper", os.path.abspath(model_source))
    if key not in _MODEL_CACHE:
        from faster_whisper import WhisperModel
        _MODEL_CACHE.clear()
        cpu_threads = max(2, min(8, os.cpu_count() or 4))
        _MODEL_CACHE[key] = WhisperModel(
            model_source,
            device="cpu",
            compute_type="int8",
            cpu_threads=cpu_threads,
            num_workers=1,
        )
    return _MODEL_CACHE[key]


def _get_whisper_model(model_dir: str):
    model_name = model_dir if (model_dir and os.path.isfile(model_dir)) else "small"
    key = ("whisper", os.path.abspath(model_name) if os.path.isfile(model_name) else model_name)
    if key not in _MODEL_CACHE:
        import whisper
        _MODEL_CACHE.clear()
        _MODEL_CACHE[key] = whisper.load_model(
            model_name,
            download_root=model_dir if os.path.isdir(model_dir) else None,
        )
    return _MODEL_CACHE[key]


def transcribe_vosk(audio_path: str, model_dir: str) -> str:
    from vosk import KaldiRecognizer

    model = _get_vosk_model(model_dir)
    with wave.open(audio_path, "rb") as wf:
        if wf.getnchannels() != 1 or wf.getsampwidth() != 2:
            raise ValueError("WAV input must be mono 16-bit PCM")
        rec = KaldiRecognizer(model, wf.getframerate())
        rec.SetWords(False)
        parts = []
        while True:
            data = wf.readframes(8000)
            if len(data) == 0:
                break
            if rec.AcceptWaveform(data):
                chunk = json.loads(rec.Result() or "{}")
                txt = (chunk.get("text") or "").strip()
                if txt:
                    parts.append(txt)
        final_chunk = json.loads(rec.FinalResult() or "{}")
        final_txt = (final_chunk.get("text") or "").strip()
        if final_txt:
            parts.append(final_txt)
        return normalize_persian_transcript(" ".join(parts).strip())


def transcribe_faster_whisper(audio_path: str, model_dir: str, language: str, initial_prompt: str = "") -> str:
    model = _get_faster_whisper_model(model_dir)
    kwargs = {
        "language": language or "fa",
        "beam_size": 5,
        "best_of": 5,
        "patience": 1.0,
        "temperature": [0.0, 0.2, 0.4],
        "compression_ratio_threshold": 2.4,
        "no_speech_threshold": 0.5,
        "vad_filter": True,
        "vad_parameters": {"min_silence_duration_ms": 350, "speech_pad_ms": 250},
        "condition_on_previous_text": True,
    }
    if initial_prompt:
        kwargs["initial_prompt"] = initial_prompt
    segments, _ = model.transcribe(audio_path, **kwargs)
    raw = " ".join((seg.text or "").strip() for seg in segments if (seg.text or "").strip()).strip()
    return normalize_persian_transcript(raw)


def transcribe_whisper(audio_path: str, model_dir: str, language: str, initial_prompt: str = "") -> str:
    model = _get_whisper_model(model_dir)
    kwargs = {
        "language": language or "fa",
        "fp16": False,
        "beam_size": 5,
        "best_of": 5,
        "temperature": [0.0, 0.2, 0.4],
        "condition_on_previous_text": True,
    }
    if initial_prompt:
        kwargs["initial_prompt"] = initial_prompt
    result = model.transcribe(audio_path, **kwargs)
    return normalize_persian_transcript((result.get("text") or "").strip())


def run_single_job(engine: str, audio_path: str, model_dir: str, language: str, initial_prompt: str = "") -> dict:
    if not audio_path or not os.path.isfile(audio_path):
        return {"success": False, "error": "فایل صوتی موقت برای پردازش یافت نشد."}
    if engine == "vosk":
        if not os.path.isdir(model_dir):
            return {"success": False, "needsModel": True, "error": "پوشه مدل آفلاین فارسی (Vosk) در سرور یافت نشد."}
        return {"success": True, "text": transcribe_vosk(audio_path, model_dir), "engine": "vosk"}
    if engine == "faster-whisper":
        return {"success": True, "text": transcribe_faster_whisper(audio_path, model_dir, language, initial_prompt), "engine": "faster-whisper"}
    if engine == "whisper":
        return {"success": True, "text": transcribe_whisper(audio_path, model_dir, language, initial_prompt), "engine": "whisper"}
    return {"success": False, "error": "موتور تبدیل گفتار به متن پشتیبانی نمی‌شود."}


def run_daemon() -> int:
    emit({"ready": True})
    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        req_id = None
        try:
            req = json.loads(line)
            req_id = req.get("id")
            if req.get("cmd") == "ping":
                emit({"id": req_id, "success": True, "pong": True})
                continue
            if req.get("cmd") == "quit":
                emit({"id": req_id, "success": True})
                return 0
            res = run_single_job(
                str(req.get("engine") or "vosk"),
                str(req.get("audio") or ""),
                str(req.get("modelDir") or ""),
                str(req.get("language") or "fa"),
                str(req.get("initialPrompt") or ""),
            )
            res["id"] = req_id
            emit(res)
        except ImportError as exc:
            emit({
                "id": req_id,
                "success": False,
                "needsEngine": True,
                "error": f"کتابخانه پایتون مورد نیاز ({exc.name}) روی سرور نصب نیست.",
            })
        except Exception as exc:
            emit({"id": req_id, "success": False, "error": f"خطا در پردازش آفلاین صدا: {str(exc)}"})
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Offline STT transcription runner")
    parser.add_argument("--daemon", action="store_true", help="Keep model warm in RAM and serve JSON lines from stdin")
    parser.add_argument("--audio", required=False, help="Path to mono 16kHz PCM WAV file")
    parser.add_argument("--model-dir", required=False, help="Path to local downloaded model directory")
    parser.add_argument("--engine", default="vosk", choices=["vosk", "faster-whisper", "whisper"])
    parser.add_argument("--language", default="fa", help="Language code (default: fa)")
    parser.add_argument("--initial-prompt", default="", help="Optional domain vocabulary hint for Whisper engines")
    args = parser.parse_args()

    if args.daemon:
        return run_daemon()

    if not args.audio or not args.model_dir:
        emit({"success": False, "error": "آرگومان‌های فایل صوتی یا مدل ارسال نشده‌اند."})
        return 1

    try:
        res = run_single_job(args.engine, args.audio, args.model_dir, args.language, args.initial_prompt)
        emit(res)
        return 0 if res.get("success") else (2 if res.get("needsModel") else 1)
    except ImportError as exc:
        emit({
            "success": False,
            "needsEngine": True,
            "error": f"کتابخانه پایتون مورد نیاز ({exc.name}) روی سرور نصب نیست.",
        })
        return 3
    except Exception as exc:
        emit({"success": False, "error": f"خطا در پردازش آفلاین صدا: {str(exc)}"})
        return 4


if __name__ == "__main__":
    raise SystemExit(main())
