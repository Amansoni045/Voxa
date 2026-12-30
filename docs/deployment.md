# Deploy Voxa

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
- Q&A uses the current transcript and configured LLM (with Gemini fallback when configured), selecting relevant transcript excerpts up to 7,500 characters so questions about any part of a recording can be answered.
- Reports are held only in the active session; download any report you need to keep.
- YouTube may block data-center IPs or require authentication. File upload is the more predictable demonstration path.
- Startup cleanup removes files older than 30 minutes from Voxa's downloads directory.
- Use an external monitor on `/ready` and enable host failure alerts. Also run an occasional short recording test: health endpoints alone cannot prove that model calls work.

To change the analysis model later, update `LLM_MODEL` to a model ID available in your Groq account and redeploy: https://console.groq.com/docs/models.

## Check the deployed services

The repository lists [Vercel](https://voxa-two-jade.vercel.app/) and [Render](https://voxa-api-pldo.onrender.com/) as the public deployments. Replace these URLs if you use your own hosts.

After deploying the backend and setting `NEXT_PUBLIC_API_URL` in Vercel **before rebuilding**, check the connection with:

```sh
python3 scripts/check_deployment.py https://voxa-two-jade.vercel.app https://voxa-api-pldo.onrender.com
```

This verifies reachability, readiness, and CORS preflight without consuming model quota. Then upload a short recording through the public frontend to confirm actual inference. A successful local test does not verify the hosted deployment.

## Free keep-alive checks

`.github/workflows/backend-keepalive.yml` requests the hosted backend's `/ready` endpoint every five minutes and after changes to that workflow. It uses a standard Ubuntu runner only in the public `Amansoni045/Voxa` repository, needs no secrets, and makes no model calls. Run it manually from GitHub Actions using **Run workflow**. Disable it from the same Actions page to stop keep-alive traffic.

This is best effort. GitHub scheduled jobs can be delayed or dropped and are disabled after 60 days without repository activity. Render still has 750 free instance hours shared by the entire workspace each month; keeping one service running continuously uses roughly 720–744 hours. Other services share the remaining hours. Exhausting that quota suspends all free web services in the workspace for the rest of the month. This setup reduces idle cold starts, but cannot guarantee uninterrupted free hosting.

References: https://render.com/docs/free and https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule.

## YouTube access

With `GEMINI_API_KEY` set, Voxa sends a public YouTube link to the configured Gemini model. Check [video input support](https://ai.google.dev/gemini-api/docs/video-understanding#youtube) and [pricing](https://ai.google.dev/gemini-api/docs/pricing) before deploying. Confirm model access with a public test video. Voxa uses available public metadata or the model response for duration and language.

Without that key, Voxa downloads audio with yt-dlp. The Docker image includes Node.js 22 and the yt-dlp JavaScript support packages. Some videos require authentication or block cloud hosts. In that case, upload a file you have permission to process.
