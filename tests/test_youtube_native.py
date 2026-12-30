import json
import unittest
from unittest.mock import Mock, patch
from fastapi.testclient import TestClient
from backend.config.settings import Settings
from backend.audio.youtube import MediaDownloadError
from backend.audio.youtube_analysis import canonical_youtube_url, process_youtube_url
from backend.main import app


REPORT = {
    'accessible': True, 'reason': '', 'title': 'Launch review',
    'summary': 'The team approved the launch.', 'key_decisions': 'Approve launch.',
    'action_items': '', 'questions': '', 'transcript': 'We approve the launch.',
}


def response(report=REPORT, status=200, finish='STOP'):
    result = Mock(status_code=status, ok=status == 200)
    result.json.return_value = {'candidates': [{'finishReason': finish, 'content': {'parts': [{'text': json.dumps(report)}]}}]}
    return result


class NativeYouTubeTests(unittest.TestCase):
    def setUp(self):
        # Keep real YouTube metadata out of the provider tests.
        self.enterContext(patch('backend.audio.youtube_analysis.fetch_youtube_public_metadata', return_value={}))

    def test_canonical_urls_and_rejection_of_other_hosts(self):
        for url in ['https://youtu.be/1aA1WGON49E?t=5', 'https://www.youtube.com/shorts/1aA1WGON49E', 'https://www.youtube.com/watch?v=1aA1WGON49E&list=extra']:
            self.assertEqual(canonical_youtube_url(url), 'https://www.youtube.com/watch?v=1aA1WGON49E')
        for url in ['https://youtube.com.evil.test/watch?v=1aA1WGON49E', 'file:///tmp/a', 'https://youtube.com/watch?v=bad']:
            with self.assertRaises(MediaDownloadError):
                canonical_youtube_url(url)

    def test_native_video_request_never_downloads_audio(self):
        events = []
        with patch.object(Settings, 'GEMINI_API_KEY', 'test-key'), patch('backend.audio.youtube_analysis.requests.post', return_value=response()) as post, patch('backend.audio.youtube_analysis.download_youtube_audio') as download:
            result = process_youtube_url('https://youtu.be/1aA1WGON49E', on_progress=lambda stage, *args: events.append(stage))
            download.assert_not_called()
            self.assertEqual(result['transcript'], REPORT['transcript'])
            self.assertEqual(result['analysis']['data']['action_items']['status'], 'EMPTY')
            self.assertEqual(events, ['understanding', 'generating_report'])
            args = post.call_args.kwargs
            self.assertEqual(args['json']['contents'][0]['parts'][0]['fileData']['fileUri'], 'https://www.youtube.com/watch?v=1aA1WGON49E')
            self.assertLessEqual(args['json']['generationConfig']['maxOutputTokens'], 6144)
            self.assertEqual(args['json']['generationConfig']['mediaResolution'], 'MEDIA_RESOLUTION_LOW')
            self.assertEqual(args['json']['generationConfig']['thinkingConfig'], {'thinkingLevel': 'low'})
            fields = list(args['json']['generationConfig']['responseSchema']['properties'])
            self.assertLess(fields.index('transcript'), fields.index('summary'))
            self.assertLess(fields.index('transcript'), fields.index('questions'))
            self.assertNotIn('test-key', post.call_args.args[0])
            self.assertNotIn('duration_seconds', result['metadata'])

    def test_negative_placeholders_normalize_to_empty_while_real_sections_stay(self):
        report = {
            **REPORT,
            'action_items': 'Task: Try the example project\nOwner: Not specified',
            'questions': 'No open questions found.',
            'key_decisions': 'None.',
        }
        with patch.object(Settings, 'GEMINI_API_KEY', 'test-key'), patch('backend.audio.youtube_analysis.requests.post', return_value=response(report)):
            result = process_youtube_url('https://youtu.be/1aA1WGON49E')
            data = result['analysis']['data']
            self.assertEqual(data['action_items']['status'], 'SUCCESS')
            self.assertEqual(data['questions']['status'], 'EMPTY')
            self.assertEqual(data['key_decisions']['status'], 'EMPTY')

    def test_free_quota_error_does_not_retry_through_downloader(self):
        with patch.object(Settings, 'GEMINI_API_KEY', 'test-key'), patch('backend.audio.youtube_analysis.requests.post', return_value=response(status=429)), patch('backend.audio.youtube_analysis.download_youtube_audio') as download:
            with self.assertRaisesRegex(MediaDownloadError, 'free video analysis limit'):
                process_youtube_url('https://youtu.be/1aA1WGON49E')
            download.assert_not_called()

    def test_inaccessible_or_incomplete_video_is_not_reported_as_success(self):
        for report, finish in [({**REPORT, 'accessible': False}, 'STOP'), (REPORT, 'MAX_TOKENS'), ({**REPORT, 'transcript': ''}, 'STOP')]:
            with patch.object(Settings, 'GEMINI_API_KEY', 'test-key'), patch('backend.audio.youtube_analysis.requests.post', return_value=response(report, finish=finish)):
                with self.assertRaises(MediaDownloadError):
                    process_youtube_url('https://youtu.be/1aA1WGON49E')

    def test_streaming_endpoint_uses_native_provider_and_reports_actual_stages(self):
        with patch.object(Settings, 'GEMINI_API_KEY', 'test-key'), patch.object(Settings, 'GROQ_API_KEY', 'test-groq'), patch('backend.audio.youtube_analysis.requests.post', return_value=response()), patch('backend.audio.youtube_analysis.download_youtube_audio') as download, TestClient(app) as client:
            result = client.post('/analyze-url/stream', json={'url': 'https://youtu.be/1aA1WGON49E'})
            self.assertIn('event: result', result.text)
            self.assertIn('Analyzing the YouTube video', result.text)
            self.assertNotIn('Downloading media content', result.text)
            self.assertIn('Launch review', result.text)
            download.assert_not_called()


    def test_outdated_or_unavailable_gemini_model_is_shown_clearly(self):
        err_resp = Mock(status_code=404, ok=False)
        err_resp.json.return_value = {'error': {'message': 'models/gemini-old is not found for API version v1beta'}}
        with patch.object(Settings, 'GEMINI_API_KEY', 'test-key'), patch.object(Settings, 'GEMINI_YOUTUBE_MODEL', 'gemini-old'), patch('backend.audio.youtube_analysis.requests.post', return_value=err_resp):
            with self.assertRaisesRegex(MediaDownloadError, 'gemini-old.*outdated'):
                process_youtube_url('https://youtu.be/1aA1WGON49E')

        bad_model_resp = Mock(status_code=400, ok=False)
        bad_model_resp.json.return_value = {'error': {'message': 'This model is deprecated and no longer supported.'}}
        with patch.object(Settings, 'GEMINI_API_KEY', 'test-key'), patch.object(Settings, 'GEMINI_YOUTUBE_MODEL', 'gemini-legacy'), patch('backend.audio.youtube_analysis.requests.post', return_value=bad_model_resp):
            with self.assertRaisesRegex(MediaDownloadError, 'gemini-legacy.*outdated'):
                process_youtube_url('https://youtu.be/1aA1WGON49E')


    def test_public_metadata_duration_and_language_are_emitted_in_progress_and_result(self):
        events = []
        report = {**REPORT, 'detected_language': 'English'}
        meta = {'title': 'Real Video Title', 'duration_seconds': 272, 'channelName': 'Voxa Channel'}
        with patch.object(Settings, 'GEMINI_API_KEY', 'test-key'), patch('backend.audio.youtube_analysis.fetch_youtube_public_metadata', return_value=meta), patch('backend.audio.youtube_analysis.requests.post', return_value=response(report)):
            result = process_youtube_url('https://youtu.be/1aA1WGON49E', on_progress=lambda *args: events.append(args))
            self.assertEqual(events[0][0], 'understanding')
            self.assertEqual(events[0][3]['duration_seconds'], 272)
            self.assertEqual(result['metadata']['duration_seconds'], 272)
            self.assertEqual(result['metadata']['detected_language'], 'English')


    def test_high_demand_503_falls_back_to_backup_gemini_model_and_reports_overload(self):
        busy_resp = Mock(status_code=503, ok=False)
        busy_resp.json.return_value = {'error': {'message': 'This model is currently experiencing high demand.'}}
        events = []
        with patch.object(Settings, 'GEMINI_API_KEY', 'test-key'), patch.object(Settings, 'GEMINI_YOUTUBE_MODEL', 'gemini-3.8-flash'), patch.object(Settings, 'GEMINI_YOUTUBE_FALLBACK_MODELS', ['gemini-3.6-flash']), patch('backend.audio.youtube_analysis.time.sleep'), patch('backend.audio.youtube_analysis.requests.post', side_effect=[busy_resp, response()]) as post:
            result = process_youtube_url('https://youtu.be/1aA1WGON49E', on_progress=lambda stage, *args: events.append(stage))
            self.assertEqual(post.call_count, 2)
            self.assertIn('gemini-3.6-flash', post.call_args_list[1].args[0])
            self.assertEqual(result['metadata']['transcription_engine'], 'Gemini video analysis (gemini-3.6-flash)')

        with patch.object(Settings, 'GEMINI_API_KEY', 'test-key'), patch.object(Settings, 'GEMINI_YOUTUBE_FALLBACK_MODELS', ['gemini-3.6-flash']), patch('backend.audio.youtube_analysis.time.sleep'), patch('backend.audio.youtube_analysis.requests.post', return_value=busy_resp):
            with self.assertRaisesRegex(MediaDownloadError, 'temporarily overloaded'):
                process_youtube_url('https://youtu.be/1aA1WGON49E')


    def test_public_metadata_parses_iso_duration_language_and_gemini_duration_fallback(self):
        from backend.audio.youtube_metadata import fetch_youtube_public_metadata

        oembed_ok = Mock(ok=True)
        oembed_ok.json.return_value = {'title': 'Trailer', 'author_name': 'IndiaMarvel'}
        watch_html = Mock(
            ok=True,
            text='<meta itemprop="duration" content="PT2M15S"> "defaultAudioLanguage":"hi-IN"',
        )
        with patch('backend.audio.youtube_metadata.requests.get', side_effect=[oembed_ok, watch_html]):
            meta = fetch_youtube_public_metadata('https://www.youtube.com/watch?v=1aA1WGON49E')
            self.assertEqual(meta['duration_seconds'], 135)
            self.assertEqual(meta['detected_language'], 'Hindi')

        blocked_watch = Mock(ok=True, text='<html>Sign in to confirm you are not a bot</html>')
        embed_html = Mock(ok=True, text='"lengthSeconds":"184","captionTracks":[{"languageCode":"en"}]')
        with patch('backend.audio.youtube_metadata.requests.get', side_effect=[oembed_ok, blocked_watch, embed_html]):
            meta = fetch_youtube_public_metadata('https://www.youtube.com/watch?v=1aA1WGON49E')
            self.assertEqual(meta['duration_seconds'], 184)
            self.assertEqual(meta['detected_language'], 'English')

        report = {**REPORT, 'detected_language': 'Hindi', 'duration_seconds': 142}
        with patch.object(Settings, 'GEMINI_API_KEY', 'test-key'), patch('backend.audio.youtube_analysis.fetch_youtube_public_metadata', return_value={}), patch('backend.audio.youtube_analysis.requests.post', return_value=response(report)):
            result = process_youtube_url('https://youtu.be/1aA1WGON49E')
            self.assertEqual(result['metadata']['duration_seconds'], 142)
            self.assertEqual(result['metadata']['detected_language'], 'Hindi')


if __name__ == '__main__':
    unittest.main()
