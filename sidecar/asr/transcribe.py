"""Chuyển lời trong một tệp audio/video thành chữ. In ra một dòng JSON: {"text": "..."}.

Cách chạy (app tự gọi): uv run --project sidecar/asr python sidecar/asr/transcribe.py <tệp>
Lần chạy đầu tải model từ Hugging Face (khoảng 1,6 GB với model mặc định).
"""

import json
import os
import sys

import mlx_whisper

MODEL = os.environ.get("ASR_MODEL", "mlx-community/whisper-large-v3-turbo")


def main() -> None:
    result = mlx_whisper.transcribe(
        sys.argv[1],
        path_or_hf_repo=MODEL,
        language="vi",
        # Không dùng đoạn trước làm ngữ cảnh: clip ngắn, và tránh việc model "nói tiếp" lời không có thật.
        condition_on_previous_text=False,
    )
    print(json.dumps({"text": result["text"].strip()}, ensure_ascii=False))


if __name__ == "__main__":
    main()
