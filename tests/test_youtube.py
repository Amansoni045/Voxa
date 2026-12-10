import os
import tempfile
import unittest
from unittest.mock import patch
from backend.audio.youtube import download_youtube_audio, download_error_message, MediaDownloadError
from backend.shared.errors import public_processing_error


class YouTubeTests(unittest.TestCase):
    def test_extractor_trace_is_replaced_with_actionable_message(self):
        raw = RuntimeError('ERROR: [youtube] id: Failed to extract any player response; https://github.com/yt-dlp/yt-dlp/issues')
        message = download_error_message(raw)
        self.assertIn("couldn't download this YouTube video", message)
        self.assertIn('upload the video/audio file directly', message)
        self.assertNotIn('yt-dlp', message)
        self.assertNotIn('github.com', message)

    def test_server_rejection_is_reported_even_if_final_error_is_generic(self):
        error = RuntimeError('Failed to extract any player response')
        message = download_error_message(error, ['Unable to download webpage: HTTP Error 429: Too Many Requests'])
        self.assertIn('YouTube is refusing', message)
        self.assertIn('upload the video or audio file', message)
        self.assertNotIn('429', message)

    def test_private_video_and_timeout_have_specific_messages(self):
        self.assertIn('requires sign-in', download_error_message(RuntimeError('Private video')))
        self.assertIn('timed out', download_error_message(TimeoutError('Connection timed out')))

    def test_runtime_enabled_and_no_duplicate_download_on_failure(self):
        with tempfile.TemporaryDirectory() as directory, patch('backend.audio.youtube.DOWNLOAD_DIR', directory), patch('backend.audio.youtube.shutil.which', return_value='/usr/bin/node'), patch('backend.audio.youtube.yt_dlp.YoutubeDL') as factory:
            factory.return_value.__enter__.return_value.extract_info.side_effect = RuntimeError('Failed to extract any player response')
            with self.assertRaises(MediaDownloadError) as caught:
                download_youtube_audio('https://www.youtube.com/watch?v=example')
            self.assertEqual(factory.call_count, 1)
            self.assertEqual(factory.call_args.args[0]['js_runtimes']['node']['path'], '/usr/bin/node')
            self.assertEqual(os.listdir(directory), [])
            self.assertIn('Try another public video', str(caught.exception))

    def test_sensitive_provider_details_are_not_displayed(self):
        raw = RuntimeError('INTERNAL_TRACE_WITH_PRIVATE_DATA')
        self.assertNotIn('PRIVATE_DATA', public_processing_error(raw))
        raw.status_code = 429
        self.assertIn('usage limit', public_processing_error(raw))


if __name__ == '__main__':
    unittest.main()
