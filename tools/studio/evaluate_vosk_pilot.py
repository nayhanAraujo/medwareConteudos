"""Audit a Vosk model and evaluate explicit local WAV files without uploading audio."""
import argparse
import json
from pathlib import Path
import re
import time
import unicodedata
import wave


def contains_wake_phrase(text):
    normalized = "".join(
        char for char in unicodedata.normalize("NFD", text.lower())
        if unicodedata.category(char) != "Mn"
    )
    normalized = re.sub(r"[^a-z0-9]+", " ", normalized).strip()
    return re.search(r"(?:^| )ola assistente(?: |$)", normalized) is not None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", required=True, type=Path)
    parser.add_argument("--cases", type=Path, help="JSON array of {file, speaker, expectedActivations}")
    args = parser.parse_args()
    import vosk
    vosk.SetLogLevel(-1)
    model = vosk.Model(str(args.model))
    audit = {word: model.vosk_model_find_word(word) for word in ["olá", "ola", "assistente"]}
    print(json.dumps({"vocabulary": audit}))
    if not args.cases:
        return
    for case in json.loads(args.cases.read_text(encoding="utf8-sig")):
        path = args.cases.parent / case["file"]
        recognizer = vosk.KaldiRecognizer(model, 16000)
        found = False
        activations = 0
        detected_at = []
        started = time.perf_counter()
        with wave.open(str(path), "rb") as audio:
            if (audio.getnchannels(), audio.getsampwidth(), audio.getframerate()) != (1, 2, 16000):
                raise ValueError(f"{path.name}: expected 16 kHz mono PCM16 WAV")
            samples = 0
            while chunk := audio.readframes(640):
                samples += len(chunk) // 2
                final = recognizer.AcceptWaveform(chunk)
                result = json.loads(recognizer.Result() if final else recognizer.PartialResult())
                text = result.get("text", result.get("partial", ""))
                if not found and contains_wake_phrase(text):
                    found = True
                    activations += 1
                    detected_at.append(round(samples / 16000, 3))
                if final:
                    found = False
            tail = json.loads(recognizer.FinalResult()).get("text", "")
            if not found and contains_wake_phrase(tail):
                activations += 1
                detected_at.append(round(samples / 16000, 3))
        print(json.dumps({
            "file": case["file"], "speaker": case["speaker"],
            "expected": case["expectedActivations"], "actual": activations,
            "detectedAtAudioSeconds": detected_at,
            "processingSeconds": round(time.perf_counter() - started, 3),
        }))


if __name__ == "__main__":
    main()
