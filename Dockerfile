FROM python:3.13-slim
WORKDIR /app
COPY server.py ./
COPY HTML/latam-artists ./HTML/latam-artists
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 REVIEW_DB_PATH=/data/reviews.db
CMD ["python", "server.py"]
