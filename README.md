# Voxa

Voxa turns recordings and YouTube audio into transcripts, summaries, decisions, action items, and answers grounded in the transcript. The default backend uses hosted inference so it can run without downloading Torch or loading speech models into server memory.

## Start locally

Use Python 3.13, Node.js 22, and FFmpeg (the Python dependencies also include a bundled FFmpeg fallback).

1. Create a free Groq API key at https://console.groq.com/keys.
2. From the repository root:

   ```sh
   cp .env.example .env
   python3.13 -m venv .venv
   .venv/bin/python -m pip install -r requirements.txt
   ```

3. Set `GROQ_API_KEY` in `.env`. Keep this key on the backend only. Defaults are `openai/gpt-oss-20b` for analysis and `whisper-large-v3-turbo` for multilingual transcription. Both currently have free-plan quotas: https://console.groq.com/docs/rate-limits. Review your account limits; free does not mean unlimited.
4. Start the backend from the repository root:

   ```sh
   .venv/bin/python -m uvicorn backend.main:app --host 0.0.0.0 --port 8000
   ```

5. In another terminal:

   ```sh
   cd frontend
   cp .env.example .env.local
   npm ci
   npm run dev
   ```

Open http://localhost:3000. Check http://localhost:8000/ready: it should return `ready`. `/health` only verifies that the server is running; `/ready` checks configuration and FFmpeg, without spending API quota. It does not validate your key or model access with the provider. Test a short recording after configuring your key.

## Deploy for visitors

The backend must run on a server independently of your laptop. The frontend alone cannot process audio.

### Backend on Render

The included `render.yaml` creates a Docker web service using the root `Dockerfile`.

1. Push this project to your GitHub repository and create a Render Blueprint from that repository.
2. Set `GROQ_API_KEY` in Render's secret environment settings.
3. Set `CORS_ORIGINS` to the exact HTTPS frontend origin, such as `https://your-voxa.vercel.app` (no trailing slash). Multiple origins are comma separated.
4. Deploy and check `https://YOUR-BACKEND.onrender.com/ready`.

The blueprint defaults to the free plan. Render free services sleep after 15 idle minutes and typically need about one minute to wake: https://render.com/docs/free. The frontend waits for the backend for up to about 90 seconds before uploading, and shows a connection message. Streaming responses send heartbeat comments during processing.

For visitors to get a server that is already running, select a paid, non-sleeping instance in Render. Paid Render compute does not sleep: https://render.com/docs/faq. Free Groq inference can still be used on a paid host, subject to quotas. An uptime checker cannot guarantee availability or remove provider limits.

### Frontend on Vercel

Import the repository, choose `frontend` as the root directory, and set:

```text
NEXT_PUBLIC_API_URL=https://YOUR-BACKEND.onrender.com
NEXT_PUBLIC_DEMO_MODE=false
```

Deploy, then confirm that the backend's `CORS_ORIGINS` matches the new frontend URL. `NEXT_PUBLIC_*` values are embedded during the build: redeploy the frontend after changing them. Never put `GROQ_API_KEY` in a frontend variable.

### Docker on your own server

After creating `.env` and setting its key and frontend origin:

```sh
docker compose up -d --build
```

The container restarts after process exits and Docker/host restarts (`restart: unless-stopped`). Keep Docker enabled on boot; use an HTTPS reverse proxy for a public server. The Docker health check detects an unresponsive process; plain Compose does not automatically restart a container just because it becomes unhealthy. Use hosting health management or a supervisor for that behavior.

## Reliability and limits

- The API starts even when keys are missing; analysis returns a clear 503 until configured. `/ready` identifies missing configuration. Provider outages, invalid keys, removed model IDs, or exhausted quota still require action.
- Audio jobs are limited to one at a time per server process. A second visitor gets a retryable busy response. Run one Uvicorn worker on small instances. Public traffic beyond a small demo needs a job queue and shared storage.
- Uploads are capped at 100 MB. Audio is converted to 16 kHz mono and sent in ten-minute chunks (about 19.2 MB each, below Groq's 25 MB free upload limit). FFmpeg decodes and splits recordings incrementally to keep memory use bounded; long recordings still require temporary disk space and API quota.
- Transcription errors now fail the job instead of producing a silently incomplete transcript. Failed report sections can be retried from the existing transcript.
- Q&A uses the current transcript and configured LLM. It no longer returns a placeholder answer. Q&A includes the first 12,000 transcript characters; questions about later material may not be answerable.
- History currently stores report metadata in the browser. Full reports/transcripts are not restored after refresh; download reports you need to keep. Durable shared history needs a database and object storage.
- YouTube may block data-center IPs or require authentication. File upload is the more predictable demonstration path.
- Startup cleanup only touches Voxa's downloads directory, rather than deleting old files throughout the operating system's temporary directory.
- Use an external monitor on `/ready` and enable host failure alerts. Also run an occasional short recording test: health endpoints alone cannot prove that model calls work.

To change the analysis model later, update `LLM_MODEL` to a model ID available in your Groq account and redeploy: https://console.groq.com/docs/models.

## Optional legacy providers

Install `requirements-local.txt` only if needed. `LLM_PROVIDER=mistral` requires `MISTRAL_API_KEY` and a compatible `LLM_MODEL`. `TRANSCRIPTION_PROVIDER=local` loads local Whisper (`WHISPER_MODEL=base` by default) and needs substantially more memory. Local language detection uses Sarvam only when its key is configured; otherwise Whisper handles multilingual speech.

## Verification

```sh
.venv/bin/python -m pip install httpx
.venv/bin/python -m unittest discover -s tests -v
cd frontend
npm test
npx tsc --noEmit
npm run build
```

Backend tests use mocked inference; they do not consume provider quota. Frontend tests cover fragmented SSE messages, UTF-8, error propagation, and disconnected streams.
