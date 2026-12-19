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
            data = wf.readframes(4000)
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
        return " ".join(parts).strip()


def transcribe_faster_whisper(audio_path: str, model_dir: str, language: str) -> str:
    from faster_whisper import WhisperModel

    model_source = model_dir if os.path.isdir(model_dir) else "small"
    model = WhisperModel(model_source, device="cpu", compute_type="int8")
    segments, _ = model.transcribe(audio_path, language=language or "fa", vad_filter=True)
    return " ".join((seg.text or "").strip() for seg in segments if (seg.text or "").strip()).strip()


def transcribe_whisper(audio_path: str, model_dir: str, language: str) -> str:
    import whisper

    model_name = "small"
    if model_dir and os.path.isfile(model_dir):
        model_name = model_dir
    model = whisper.load_model(model_name, download_root=model_dir if os.path.isdir(model_dir) else None)
    result = model.transcribe(audio_path, language=language or "fa", fp16=False)
    return (result.get("text") or "").strip()


def main() -> int:
    parser = argparse.ArgumentParser(description="Offline STT transcription runner")
    parser.add_argument("--audio", required=True, help="Path to mono 16kHz PCM WAV file")
    parser.add_argument("--model-dir", required=True, help="Path to local downloaded model directory")
    parser.add_argument("--engine", default="vosk", choices=["vosk", "faster-whisper", "whisper"])
    parser.add_argument("--language", default="fa", help="Language code (default: fa)")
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
            text = transcribe_faster_whisper(args.audio, args.model_dir, args.language)
            emit({"success": True, "text": text, "engine": "faster-whisper"})
            return 0
        elif args.engine == "whisper":
            text = transcribe_whisper(args.audio, args.model_dir, args.language)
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
