FROM python:3.11-slim

LABEL maintainer="poroelasticidade-3d"
LABEL description="Streamlit BI Dashboard for Poroelasticidade-3D simulation analysis"

# System deps for PyVista (off-screen rendering)
RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1-mesa-dri \
    libegl1 \
    libglib2.0-0 \
    libsm6 \
    libxrender1 \
    libxext6 \
    xvfb \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

EXPOSE 8501

HEALTHCHECK --interval=30s --timeout=10s --retries=3 \
    CMD curl -f http://localhost:8501/_stcore/health || exit 1

ENTRYPOINT ["streamlit", "run", "app.py", \
    "--server.port=8501", \
    "--server.address=0.0.0.0", \
    "--server.headless=true"]
