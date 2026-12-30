import asyncio
import io
import os
import sys
import tempfile
import unittest
import wave
import threading
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace
from unittest.mock import patch
from fastapi.testclient import TestClient
from starlette.datastructures import UploadFile
from backend.main import app, save_upload, with_heartbeats
from backend.config.settings import Settings
from backend.audio.transcription import transcribe_all


class BackendTests(unittest.TestCase):
    def test_audio_segments_preserve_duration_and_special_filenames(self):
        from backend.audio.chunking import prepare_audio

        with tempfile.TemporaryDirectory() as directory:
            source = os.path.join(directory, 'review [final] 100%.wav')
            with wave.open(source, 'wb') as audio:
                audio.setparams((1, 2, 16000, 0, 'NONE', 'NONE'))
                audio.writeframes(bytes(32000 * 61))
            with patch('backend.audio.chunking.AUDIO_CHUNK_MINUTES', 1):
                chunks, duration = prepare_audio(source, directory)
            self.assertEqual(len(chunks), 2)
            self.assertAlmostEqual(duration, 61)

    def test_long_report_fallback_retains_successful_sections(self):
        from backend.llm.analysis import process_transcript_api

        with patch('backend.llm.analysis.generate_summary', return_value='Summary'), \
             patch('backend.llm.analysis.extract_with_map_reduce', side_effect=['Publish notes', RuntimeError('failed'), 'None']), \
             patch('backend.llm.analysis.generate_title', return_value='Review'):
            report = process_transcript_api('Long transcript. ' * 800)['data']
        self.assertEqual(report['title'], 'Review')
        self.assertEqual(report['summary']['content'], 'Summary')
        self.assertEqual(report['action_items']['content'], 'Publish notes')
        self.assertEqual(report['key_decisions']['status'], 'FAILED')
        self.assertEqual(report['questions']['status'], 'EMPTY')


    def test_boot_without_keys(self):
        with patch.object(Settings, 'GROQ_API_KEY', ''), TestClient(app) as client:
            self.assertEqual(client.get('/health').status_code, 200)
            self.assertEqual(client.get('/ready').status_code, 503)
            self.assertEqual(client.post('/analyze-transcript', json={'transcript': 'hello'}).status_code, 503)
        self.assertNotIn('torch', sys.modules)
        self.assertNotIn('whisper', sys.modules)

    def test_stream_result_and_error(self):
        with patch.object(Settings, 'GROQ_API_KEY', 'test-key'), TestClient(app) as client:
            with patch('backend.main.process_meeting', return_value={'transcript': 'hello', 'analysis': {'data': {}}}):
                response = client.post('/analyze/stream', files={'file': ('audio.wav', b'audio', 'audio/wav')})
                self.assertIn('event: result', response.text)
            with patch('backend.main.process_meeting', side_effect=RuntimeError('transcription unavailable')):
                response = client.post('/analyze/stream', files={'file': ('audio.wav', b'audio', 'audio/wav')})
                self.assertIn('event: error', response.text)
                self.assertIn("We couldn't process this recording", response.text)
                self.assertNotIn('transcription unavailable', response.text)
            self.assertEqual(client.get('/health').status_code, 200)

    def test_upload_limit_and_filename(self):
        async def run():
            with tempfile.TemporaryDirectory() as directory:
                path = await save_upload(UploadFile(io.BytesIO(b'abc'), filename='../../escape.wav'), directory)
                self.assertEqual(os.path.dirname(path), directory)
            directory = tempfile.mkdtemp(prefix='voxa_test_')
            with patch.object(Settings, 'MAX_UPLOAD_MB', 0):
                with self.assertRaises(Exception) as ctx:
                    await save_upload(UploadFile(io.BytesIO(b'abc'), filename='a.wav'), directory)
                self.assertEqual(ctx.exception.status_code, 413)
                self.assertFalse(os.path.exists(directory))
        asyncio.run(run())

    def test_groq_bypasses_local_language_model_and_propagates_failure(self):
        with patch.object(Settings, 'TRANSCRIPTION_PROVIDER', 'groq'), patch('backend.audio.transcription.detect_audio_language') as detect:
            with patch('backend.audio.transcription.transcribe_chunk_groq', side_effect=['first', 'second']):
                self.assertEqual(transcribe_all(['one.wav', 'two.wav']), 'first second')
            detect.assert_not_called()
        with patch('backend.audio.transcription.transcribe_chunk', side_effect=['first', RuntimeError('quota')]):
            with self.assertRaisesRegex(RuntimeError, 'Transcription failed for chunk 2/2'):
                transcribe_all(['one.wav', 'two.wav'])

    def test_health_stays_responsive_and_busy_jobs_are_rejected(self):
        started, release = threading.Event(), threading.Event()
        def processing(*args):
            started.set()
            release.wait(timeout=10)
            return {'transcript': 'hello', 'analysis': {'data': {}}}
        with patch.object(Settings, 'GROQ_API_KEY', 'test-key'), patch('backend.main.process_meeting', side_effect=processing), TestClient(app) as client:
            with ThreadPoolExecutor(max_workers=1) as pool:
                request = pool.submit(client.post, '/analyze', files={'file': ('a.wav', b'audio')})
                try:
                    self.assertTrue(started.wait(timeout=5))
                    self.assertEqual(client.get('/health').status_code, 200)
                    busy = client.post('/analyze', files={'file': ('b.wav', b'audio')})
                    self.assertEqual(busy.status_code, 503)
                    self.assertEqual(busy.headers['retry-after'], '15')
                finally:
                    release.set()
                self.assertEqual(request.result(timeout=5).status_code, 200)

    def test_chat_uses_transcript_and_model(self):
        with patch.object(Settings, 'GROQ_API_KEY', 'test-key'), patch('backend.llm.client.get_llm_client') as factory, TestClient(app) as client:
            factory.return_value.invoke.return_value = SimpleNamespace(content='Maya owns the launch.')
            response = client.post('/chat', json={'question': 'Who owns the launch?', 'transcript': 'Maya owns the launch.'})
            self.assertEqual(response.json()['answer'], 'Maya owns the launch.')
            self.assertIn('Maya owns the launch.', factory.return_value.invoke.call_args.args[0][0][1])
            self.assertEqual(client.post('/chat', json={'question': 'Who?'}).status_code, 400)

    def test_real_audio_conversion_and_cleanup(self):
        from backend.audio.pipeline import process_meeting
        with tempfile.TemporaryDirectory() as directory:
            source = os.path.join(directory, 'sample.wav')
            with wave.open(source, 'wb') as audio:
                audio.setnchannels(1)
                audio.setsampwidth(2)
                audio.setframerate(16000)
                audio.writeframes(b'\0\0' * 16000)
            with patch('backend.audio.pipeline.transcribe_all', return_value='A real transcript'), patch('backend.audio.pipeline.process_transcript_api', return_value={'data': {}}):
                self.assertEqual(process_meeting(source)['transcript'], 'A real transcript')
            self.assertEqual(os.listdir(directory), ['sample.wav'])

    def test_processing_reports_actual_work_in_order(self):
        from backend.audio.pipeline import process_meeting
        updates = []
        def report(stage, message, detail):
            updates.append(stage)
        def transcribe(*args, **kwargs):
            self.assertEqual(updates[-1], 'transcribing')
            return 'Maya owns the launch.'
        def analyze(*args, **kwargs):
            self.assertEqual(updates[-1], 'understanding')
            return {'success': True, 'data': {}}
        with tempfile.TemporaryDirectory() as directory:
            source = os.path.join(directory, 'sample.wav')
            with wave.open(source, 'wb') as audio:
                audio.setnchannels(1)
                audio.setsampwidth(2)
                audio.setframerate(16000)
                audio.writeframes(b'\0\0' * 16000)
            with patch('backend.audio.pipeline.transcribe_all', side_effect=transcribe), patch('backend.audio.pipeline.process_transcript_api', side_effect=analyze):
                result = process_meeting(source, on_progress=report)
            self.assertEqual(updates, ['preparing', 'transcribing', 'understanding', 'generating_report'])
            self.assertEqual(result['metadata']['duration_seconds'], 1)
            self.assertEqual(os.listdir(directory), ['sample.wav'])

    def test_stream_transmits_callbacks_from_the_worker(self):
        def processing(source, language, report):
            report('preparing', 'Preparing audio', 'Converting audio')
            report('transcribing', 'Transcribing speech', 'Provider requested')
            report('understanding', 'Generating summary', 'Transcript is complete')
            return {'transcript': 'hello', 'analysis': {'data': {}}}
        with patch.object(Settings, 'GROQ_API_KEY', 'test-key'), patch('backend.main.process_meeting', side_effect=processing), TestClient(app) as client:
            response = client.post('/analyze/stream', files={'file': ('a.wav', b'audio')})
            body = response.text
            self.assertLess(body.index('Preparing audio'), body.index('Transcribing speech'))
            self.assertLess(body.index('Transcribing speech'), body.index('Generating summary'))
            self.assertLess(body.index('Generating summary'), body.index('event: result'))
            self.assertNotIn('loading_model', body)

    def test_provider_quota_failure_is_not_reported_as_complete(self):
        from backend.audio.pipeline import process_meeting
        updates = []
        failure = {'status': 'FAILED', 'developer_details': {'code': 429}}
        analysis = {'success': True, 'data': {key: failure for key in ['summary', 'key_decisions', 'action_items', 'questions']}}
        with tempfile.TemporaryDirectory() as directory:
            source = os.path.join(directory, 'sample.wav')
            with wave.open(source, 'wb') as audio:
                audio.setnchannels(1)
                audio.setsampwidth(2)
                audio.setframerate(16000)
                audio.writeframes(b'\0\0' * 16000)
            with patch('backend.audio.pipeline.transcribe_all', return_value='hello'), patch('backend.audio.pipeline.process_transcript_api', return_value=analysis):
                with self.assertRaisesRegex(RuntimeError, 'quota'):
                    process_meeting(source, on_progress=lambda stage, *args: updates.append(stage))
            self.assertNotIn('generating_report', updates)
            self.assertEqual(os.listdir(directory), ['sample.wav'])

    def test_stream_wrapper_preserves_events(self):
        async def run():
            async def events():
                yield 'event: result\ndata: {}\n\n'
            self.assertEqual([value async for value in with_heartbeats(events())], ['event: result\ndata: {}\n\n'])
        asyncio.run(run())

    def test_single_call_analysis_and_outdated_model_error_reporting(self):
        from backend.llm.analysis import process_transcript_api
        from backend.audio.pipeline import process_meeting

        sample_json = '{"title":"Launch sync","summary":"- Reviewed rollout","key_decisions":"1. Ship Friday","action_items":"Task: Tag release\\nOwner: Maya","questions":"1. Are docs ready?"}'
        with patch('backend.llm.analysis.build_extraction_chain') as chain_factory:
            chain_factory.return_value.invoke.return_value = sample_json
            res = process_transcript_api('Short transcript under chunk limit.')
            self.assertEqual(chain_factory.call_count, 1)
            self.assertEqual(res['data']['title'], 'Launch sync')
            self.assertEqual(res['data']['questions']['status'], 'SUCCESS')

        decommissioned = RuntimeError('The model `old-model` has been decommissioned and is no longer supported.')
        decommissioned.status_code = 400
        with patch.object(Settings, 'LLM_MODEL', 'old-model'), patch('backend.llm.analysis.build_extraction_chain') as chain_factory:
            chain_factory.return_value.invoke.side_effect = decommissioned
            res = process_transcript_api('Short transcript.')
            self.assertEqual(res['data']['summary']['status'], 'FAILED')
            self.assertIn('old-model', res['data']['summary']['reason'])
            self.assertIn('outdated', res['data']['summary']['reason'])

        with patch.object(Settings, 'GROQ_API_KEY', 'test-key'), patch.object(Settings, 'GEMINI_API_KEY', ''), patch.object(Settings, 'LLM_MODEL', 'old-model'), patch('backend.llm.client.get_llm_client') as factory, TestClient(app) as client:
            factory.return_value.invoke.side_effect = decommissioned
            chat_res = client.post('/chat', json={'question': 'What happened?', 'transcript': 'Hello world.'})
            self.assertEqual(chat_res.status_code, 503)
            self.assertIn('old-model', chat_res.json()['detail'])
            self.assertIn('outdated', chat_res.json()['detail'])

        long_transcript = ('Intro filler text. ' * 600) + 'At minute twenty, Priya confirmed the launch budget is twelve thousand dollars.'
        quota_err = RuntimeError('Rate limit reached')
        quota_err.status_code = 429
        gemini_ok = SimpleNamespace(ok=True, status_code=200, json=lambda: {'candidates': [{'content': {'parts': [{'text': 'The launch budget is $12,000, confirmed by Priya.'}]}}]})
        with patch.object(Settings, 'GROQ_API_KEY', 'test-key'), patch.object(Settings, 'GEMINI_API_KEY', 'gem-key'), patch('backend.llm.client.get_llm_client') as factory, patch('requests.post', return_value=gemini_ok) as gem_post, TestClient(app) as client:
            factory.return_value.invoke.side_effect = quota_err
            chat_res = client.post('/chat', json={'question': 'What is the launch budget according to Priya?', 'transcript': long_transcript})
            self.assertEqual(chat_res.status_code, 200)
            self.assertIn('12,000', chat_res.json()['answer'])
            self.assertIn('Priya confirmed', gem_post.call_args.kwargs['json']['systemInstruction']['parts'][0]['text'])

        with tempfile.TemporaryDirectory() as directory, patch.object(Settings, 'LLM_MODEL', 'old-model'):
            source = os.path.join(directory, 'sample.wav')
            with wave.open(source, 'wb') as audio:
                audio.setnchannels(1)
                audio.setsampwidth(2)
                audio.setframerate(16000)
                audio.writeframes(b'\0\0' * 16000)
            with patch('backend.audio.pipeline.transcribe_all', return_value='hello'), patch('backend.llm.analysis.build_extraction_chain') as chain_factory:
                chain_factory.return_value.invoke.side_effect = decommissioned
                with self.assertRaisesRegex(RuntimeError, 'old-model.*outdated'):
                    process_meeting(source)


if __name__ == '__main__':
    unittest.main()
