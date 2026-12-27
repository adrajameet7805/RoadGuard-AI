# Hugging Face Spaces & standalone Docker image for RoadGuard AI backend (CPU-only)
# Build from backend/ (or with context=backend): docker build -t roadguard-backend backend/
FROM python:3.10-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=7860 \
    ROADGUARD_DATA_DIR=/app/data \
    ROADGUARD_DB_PATH=/app/data/roadguard.db

# System packages required by OpenCV and H.264 clip encoding
RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1 \
    libglib2.0-0 \
    ffmpeg \
    && rm -rf /var/lib/apt/lists/*

# Hugging Face Spaces runs containers as non-root UID 1000
RUN useradd -m -u 1000 user
WORKDIR /app

COPY requirements.txt /app/requirements.txt
# Install CPU-only PyTorch wheels first so ultralytics does not pull multi-GB CUDA packages
RUN pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu torch torchvision \
    && pip install --no-cache-dir -r /app/requirements.txt

COPY . /app
RUN mkdir -p /app/data/sample_videos /app/data/uploads /app/data/snapshots /app/data/clips /app/data/tracks /app/data/reports \
    && chown -R user:user /app

USER user

EXPOSE 7860

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD python -c "import os, urllib.request; port = os.getenv('PORT', '7860'); urllib.request.urlopen(f'http://127.0.0.1:{port}/api/health', timeout=4)"

CMD ["sh", "-c", "python -m app.db.migrate && exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-7860}"]
