# One image for both the MCP server and the web app: they share most dependencies,
# so building once is faster than building two images. docker-compose picks the command.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

# Run as a normal user, not root: if the app were ever compromised, it could do less.
RUN useradd --create-home app
WORKDIR /app
RUN chown app:app /app

# Dependencies first: this slow layer is reused as long as requirements.txt doesn't change.
COPY requirements.txt .
RUN --mount=type=cache,target=/root/.cache/pip pip install -r requirements.txt

USER app

# Download the embedding model (~80 MB) BEFORE copying the code: Docker reuses a cached layer
# only if everything before it is unchanged, so a code edit no longer means downloading it again.
RUN python -c "from chromadb.utils.embedding_functions import DefaultEmbeddingFunction; DefaultEmbeddingFunction()(['warm up'])"

# The code changes most often, so it comes last.
COPY --chown=app:app . .

# Build the policy index at build time, so the container starts quickly.
RUN python -c "from agent.rag import get_collection; get_collection()"

EXPOSE 7860 8001
CMD ["python", "app.py"]
