# Voxa

Voxa turns a recording or public YouTube video into a transcript, summary, decisions, action items and open questions. You can ask questions about the transcript and download the report.

## Follow one recording through the code

| Step | Where to look | What happens |
| --- | --- | --- |
| 1. Choose a file | [Home page](frontend/app/page.tsx) | `startAnalysis` starts a request and opens the processing screen. |
| 2. Send it | [API client](frontend/lib/api.ts) | `analyzeContent` checks readiness, uploads the file and reads progress events. |
| 3. Accept it | [FastAPI routes](backend/main.py) | The server checks configuration, limits concurrent jobs and saves the upload temporarily. |
| 4. Transcribe it | [Recording pipeline](backend/audio/pipeline.py) | FFmpeg converts the audio into ten-minute mono WAV chunks. Voxa transcribes them in order and removes the chunks. |
| 5. Analyze it | [Transcript analysis](backend/llm/analysis.py) | Short transcripts normally need one model call. Long transcripts are split into overlapping text chunks and analyzed section by section. |
| 6. Show the report | [Results page](frontend/app/analysis/%5Bid%5D/page.tsx) | The page reads the report from the [Zustand store](frontend/stores/content-store.ts) and renders each section. |

For a YouTube link, [the video handler](backend/audio/youtube_analysis.py) validates the video ID. With a Gemini key it sends the link directly to Gemini. Otherwise yt-dlp downloads the audio and joins the recording flow at step 4.

## Explaining the design in an interview

**Why stream progress?** A recording can take minutes to process. [The streaming code](backend/streaming.py) runs blocking work in a worker thread. The worker sends progress through a queue. FastAPI sends those updates to the browser as server-sent events over the same HTTP response. Heartbeats tell the browser the connection is alive.

**What happens if a model call fails?** A transcription error stops the job so the report cannot silently skip a failed chunk. A partial report keeps successful sections. Retry sends the existing transcript to `/analyze-transcript`, which regenerates the report sections without uploading audio again.

**How does chat work?** [Chat](backend/llm/chat.py) uses the whole transcript when it fits. For longer transcripts, it ranks overlapping excerpts by keyword matches and restores their original order before sending up to 7,500 characters to the model. This is inexpensive, but it can miss answers phrased with different words.

**Where is the data stored?** The report and transcript live in browser memory until you reload or leave the session. Chat history and task checkmarks persist in browser storage. [Exports](backend/reports.py) take the title and four report sections and generate a PDF, Word or Markdown file in memory. Downloads require a running backend.

**What would you change for more users?** Each backend process accepts one media job at a time to limit memory and provider usage. A second job gets a busy response. A shared job queue and separate workers would let more users submit jobs while keeping concurrency bounded.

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

## Optional providers

Install `requirements-local.txt` only if needed. `LLM_PROVIDER=mistral` requires `MISTRAL_API_KEY` and a compatible `LLM_MODEL`. `TRANSCRIPTION_PROVIDER=local` loads local Whisper (`WHISPER_MODEL=base` by default) and needs substantially more memory. Local language detection uses Sarvam only when its key is configured; otherwise Whisper handles multilingual speech.

## Verification

```sh
.venv/bin/python -m pip install httpx
.venv/bin/python -m unittest discover -s tests -v
cd frontend
npm test
npm run lint
npx tsc --noEmit
npm run build
```

Backend tests use mocked inference; they do not consume provider quota. Frontend tests cover fragmented SSE messages, UTF-8, error propagation, and disconnected streams.

For Render, Vercel, Docker, service limits and public deployment checks, see [Deployment](docs/deployment.md).
