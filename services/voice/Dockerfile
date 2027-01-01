FROM nvidia/cuda:12.8.1-devel-ubuntu24.04@sha256:520292dbb4f755fd360766059e62956e9379485d9e073bbd2f6e3c20c270ed66

ENV DEBIAN_FRONTEND=noninteractive PIP_NO_CACHE_DIR=1 PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 \
    PATH=/opt/venv/bin:$PATH HF_HOME=/data/models AUDIOSEAL_CACHE_DIR=/opt/marks

RUN apt-get update \
 && apt-get install -y --no-install-recommends build-essential ca-certificates ffmpeg libsndfile1 ninja-build python3-dev python3-venv \
 && rm -rf /var/lib/apt/lists/* \
 && python3 -m venv /opt/venv \
 && useradd --uid 10001 --create-home voice \
 && install -d -o voice -g voice -m 700 /data

ADD --chmod=644 --checksum=sha256:f5eb3076c1748940578993edd18ecd4fbdbc387fe7613a77f420af921d83eb74 https://huggingface.co/facebook/audioseal/resolve/3c19eba53390776cf2cc9ed5f6c9ac67ce72ecba/generator_streaming.pth /opt/marks/audioseal/6f6ad9ccffc94f0322021221
ADD --chmod=644 --checksum=sha256:b78b017411b661d77b1e37402b00af6ce5319bfba9a69590489c8bcd0e657e4c https://huggingface.co/facebook/audioseal/resolve/3c19eba53390776cf2cc9ed5f6c9ac67ce72ecba/detector_streaming.pth /opt/marks/audioseal/b5050f435ed872c797b2097f

WORKDIR /app
COPY requirements.txt requirements-cuda.txt ./
RUN pip install torch==2.9.1 numpy==2.3.5 setuptools wheel packaging psutil ninja einops==0.8.2 \
 && pip install --no-build-isolation -r requirements-cuda.txt

COPY audio.py engines.py mark.py server.py store.py ./

USER voice
VOLUME /data
ENV BLUEBOX_VOICE_ENGINE=voxcpm BLUEBOX_VOICE_HOST=0.0.0.0 BLUEBOX_VOICE_PORT=4295 BLUEBOX_VOICE_DATA=/data
EXPOSE 4295
HEALTHCHECK --interval=30s --timeout=10s --start-period=20m CMD ["python", "-c", "import os,urllib.request as u;u.urlopen(u.Request('http://127.0.0.1:4295/health',headers={'Authorization':'Bearer '+os.environ['BLUEBOX_VOICE_KEY']}),timeout=8)"]
CMD ["python", "server.py"]
