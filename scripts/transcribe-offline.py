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
    (r"(?<!\S)می\s+(شه|شد|شدم|شدی|شدیم|شدین|شدن|خوام|خوای|خواد|خوایم|خواین|خوان|خواستم|خواستی|خواست|تونم|تونی|تونه|تونیم|تونین|تونن|تونستم|تونستی|تونست|دونم|دونی|دونه|دونیم|دونین|دونن|دونستم|کنم|کنی|کنه|کنیم|کنین|کنن|کردم|کردی|کرد|کردیم|کردین|کردن|ره|رم|ری|ریم|رین|رن|رفتم|رفتی|رفت|گم|گی|گه|گیم|گین|گن|گفتم|گفتی|گفت|ده|دم|دی|دیم|دین|دن|دادم|دادی|داد|گیرم|گیری|گیره|گیریم|گیرین|گیرن|ارم|اره|اریم|ارن|بیام|بیای|بیاد|آره|زنم|زنی|زنه|زنیم|زنن|مونم|مونه|مونیم|مونن|فرستم|فرستی|فرسته|فرستیم|فرستن)(?!\S)", "می\u200c\\1"),
    (r"(?<!\S)نمی\s+(شه|شد|شدم|شدی|شدیم|شدین|شدن|خوام|خوای|خواد|خوایم|خواین|خوان|خواستم|خواستی|خواست|تونم|تونی|تونه|تونیم|تونین|تونن|تونستم|تونستی|تونست|دونم|دونی|دونه|دونیم|دونین|دونن|دونستم|کنم|کنی|کنه|کنیم|کنین|کنن|کردم|کردی|کرد|کردیم|کردین|کردن|ره|رم|ری|ریم|رین|رن|رفتم|رفتی|رفت|گم|گی|گه|گیم|گین|گن|گفتم|گفتی|گفت|ده|دم|دی|دیم|دین|دن|دادم|دادی|داد|گیرم|گیری|گیره|گیریم|گیرین|گیرن|ارم|اره|اریم|ارن|مونم|مونه|مونیم|مونن|فرستم|فرستی|فرسته|فرستیم|فرستن)(?!\S)", "نمی\u200c\\1"),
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
    # Remove spaces before common Persian punctuation
    s = re.sub(r"\s+([،؛؟.!,:])", r"\1", s)
    return s.strip()


def emit(payload: dict) -> None:
    print(json.dumps(payload, ensure_ascii=False))


def transcribe_vosk(audio_path: str, model_dir: str) -> str:
    from vosk import Model, KaldiRecognizer, SetLogLevel

    SetLogLevel(-1)
    model = Model(model_dir)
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
    from faster_whisper import WhisperModel

    model_source = model_dir if os.path.isdir(model_dir) else "small"
    model = WhisperModel(model_source, device="cpu", compute_type="int8")
    kwargs = {
        "language": language or "fa",
        "beam_size": 5,
        "best_of": 5,
        "temperature": 0.0,
        "vad_filter": True,
        "vad_parameters": {"min_silence_duration_ms": 400},
        "condition_on_previous_text": True,
    }
    if initial_prompt:
        kwargs["initial_prompt"] = initial_prompt
    segments, _ = model.transcribe(audio_path, **kwargs)
    raw = " ".join((seg.text or "").strip() for seg in segments if (seg.text or "").strip()).strip()
    return normalize_persian_transcript(raw)


def transcribe_whisper(audio_path: str, model_dir: str, language: str, initial_prompt: str = "") -> str:
    import whisper

    model_name = "small"
    if model_dir and os.path.isfile(model_dir):
        model_name = model_dir
    model = whisper.load_model(model_name, download_root=model_dir if os.path.isdir(model_dir) else None)
    kwargs = {
        "language": language or "fa",
        "fp16": False,
        "beam_size": 5,
        "best_of": 5,
        "temperature": 0.0,
        "condition_on_previous_text": True,
    }
    if initial_prompt:
        kwargs["initial_prompt"] = initial_prompt
    result = model.transcribe(audio_path, **kwargs)
    return normalize_persian_transcript((result.get("text") or "").strip())


def main() -> int:
    parser = argparse.ArgumentParser(description="Offline STT transcription runner")
    parser.add_argument("--audio", required=True, help="Path to mono 16kHz PCM WAV file")
    parser.add_argument("--model-dir", required=True, help="Path to local downloaded model directory")
    parser.add_argument("--engine", default="vosk", choices=["vosk", "faster-whisper", "whisper"])
    parser.add_argument("--language", default="fa", help="Language code (default: fa)")
    parser.add_argument("--initial-prompt", default="", help="Optional domain vocabulary hint for Whisper engines")
    args = parser.parse_args()

    if not os.path.isfile(args.audio):
        emit({"success": False, "error": "فایل صوتی موقت برای پردازش یافت نشد."})
        return 1

    try:
        if args.engine == "vosk":
            if not os.path.isdir(args.model_dir):
                emit({"success": False, "needsModel": True, "error": "پوشه مدل آفلاین فارسی (Vosk) در سرور یافت نشد."})
                return 2
            text = transcribe_vosk(args.audio, args.model_dir)
            emit({"success": True, "text": text, "engine": "vosk"})
            return 0
        elif args.engine == "faster-whisper":
            text = transcribe_faster_whisper(args.audio, args.model_dir, args.language, args.initial_prompt)
            emit({"success": True, "text": text, "engine": "faster-whisper"})
            return 0
        elif args.engine == "whisper":
            text = transcribe_whisper(args.audio, args.model_dir, args.language, args.initial_prompt)
            emit({"success": True, "text": text, "engine": "whisper"})
            return 0
        else:
            emit({"success": False, "error": "موتور تبدیل گفتار به متن پشتیبانی نمی‌شود."})
            return 1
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
