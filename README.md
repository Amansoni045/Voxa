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
- New reports and transcripts are saved in browser history and can be restored after refresh. Older entries containing only metadata show an unavailable-content warning, rather than pretending no decisions or action items were found. Browser storage is device-specific and limited; download important reports. Durable shared history needs a database and object storage.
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

## Honest processing status

Opening the home page automatically sends a `/ready` request to trigger startup on hosts that wake sleeping services when traffic arrives. It retries for up to about 90 seconds, displays the startup/response wait, and confirms readiness only after a successful response. The home page checks again every 30 seconds without overlapping wake-up attempts, and shows the check time. A browser request cannot restart a crashed or manually stopped process; that requires the host’s restart policy. This confirms server reachability and configuration, not provider credentials or model uptime. If the check fails, the UI says the backend may be starting, offline, or unreachable; it never assumes a cold start.

Before sending an analysis request, the frontend waits up to about 90 seconds for readiness. The processing screen displays the status text emitted by the real worker, including audio preparation, transcription, and each analysis section. Unknown duration and language are shown as “Not reported.” Steps advance on actual callbacks, rather than elapsed time. Stream heartbeats update the last-response timestamp without advancing the work.

After 45 seconds without a new step/status message, a notice says no new progress was reported. After 45 seconds without stream data, the frontend reports an interrupted or stalled connection. Requests have a ten-minute total limit; reaching that limit means completion could not be confirmed, not proof that the backend stopped. Cancel aborts the browser request and ignores late results; an already-running provider call may finish on the backend while files are safely cleaned up.

## Current public deployment

Frontend: https://voxa-two-jade.vercel.app/

Backend: https://voxa-api-pldo.onrender.com/

The public frontend inspected on December 11, 2026 still contained an unset `NEXT_PUBLIC_API_URL` with a `http://localhost:8000` fallback and did not include the latest wake-up UI. It needs a new deployment with the actual public backend URL. The updated frontend rejects missing, local-only, or non-HTTPS API URLs when accessed from a public hostname and explains how to fix the configuration.

The Render blueprint now checks `/ready` before routing traffic to a deployment and permits this Vercel frontend origin through CORS. The blueprint remains on the free plan until you explicitly choose another plan; it cannot guarantee an always-running instance.

After deploying the backend and setting `NEXT_PUBLIC_API_URL` in Vercel **before rebuilding**, check the connection with:

```sh
python3 scripts/check_deployment.py https://voxa-two-jade.vercel.app https://voxa-api-pldo.onrender.com
```

This verifies reachability, readiness, and CORS preflight without consuming model quota. Then upload a short recording through the public frontend to confirm actual inference. A successful local test does not verify the hosted deployment.

## Free keep-alive checks

`.github/workflows/backend-keepalive.yml` requests the hosted backend's `/ready` endpoint every five minutes and after changes to that workflow. It uses a standard Ubuntu runner only in the public `Amansoni045/Voxa` repository, needs no secrets, and makes no model calls. Run it manually from GitHub Actions using **Run workflow**. Disable it from the same Actions page to stop keep-alive traffic.

This is best effort. GitHub scheduled jobs can be delayed or dropped and are disabled after 60 days without repository activity. Render still has 750 free instance hours shared by the entire workspace each month; keeping one service running continuously uses roughly 720–744 hours. Other services share the remaining hours. Exhausting that quota suspends all free web services in the workspace for the rest of the month. This setup reduces idle cold starts, but cannot guarantee uninterrupted free hosting.

References: https://render.com/docs/free and https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule.

## YouTube download support

The Docker backend installs Node.js and `yt-dlp[default]`, including the EJS scripts required for current YouTube support. The downloader explicitly enables Node, downloads audio once, and lets the audio pipeline handle conversion. Technical download traces stay in backend logs; visitors see plain-language explanations and a file-upload alternative.

Some videos require sign-in, have regional/age restrictions, or reject cloud-server downloads. These can still fail even while the backend is healthy. A periodic keep-alive request does not solve a YouTube download restriction.

The runtime is pinned to the official Node.js 22 Docker image because yt-dlp's EJS integration requires Node 22 or later. Build logs print the runtime version. YouTube HTTP 429/403 responses are captured from downloader warnings and shown as a server-download refusal with a file-upload alternative; they are not treated as an LLM failure or fixed by keep-alive.

## Native YouTube URL analysis with Gemini

Set `GEMINI_API_KEY` as a backend-only secret to enable Google's native YouTube video input. `GEMINI_YOUTUBE_MODEL` defaults to `gemini-3.8-flash`, currently listed on Google's free tier. Use an AI Studio project without paid billing to keep usage restricted to the free allowance. The API key is never needed by visitors and must not be set as a `NEXT_PUBLIC_*` variable.

With the key configured, YouTube links are sent directly to Gemini as video input. Render does not fetch the video using yt-dlp. One model request produces the transcript and report, with schema validation and clear quota/access errors. Only public YouTube URLs are accepted; URLs are normalized before sending them to the provider. Video duration is left unknown instead of estimated. File uploads continue using the existing Groq pipeline. Without the new key, the existing downloader remains the fallback until setup is complete.

This path is not live-model verified until a Google key is configured and an actual hosted request succeeds. Google currently documents the YouTube URL feature as a free preview, with a free-tier limit of eight hours of YouTube input per day plus model/account quotas. Availability and pricing can change; review the account's limits. Free-tier inputs may be used to improve Google's products.

References: https://ai.google.dev/gemini-api/docs/video-understanding#youtube and https://ai.google.dev/gemini-api/docs/pricing.
