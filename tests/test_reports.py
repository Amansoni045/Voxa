import unittest
from io import BytesIO

from docx import Document
from fastapi.testclient import TestClient

from backend.main import app


class ReportTests(unittest.TestCase):
    def test_downloads_use_the_supplied_report(self):
        report = {
            "title": "Launch <review> & notes",
            "summary": "Schedule agreed.\nBudget < $100.",
            "key_decisions": "Ship Friday",
            "action_items": "Maya will publish notes",
            "questions": "None found",
        }
        with TestClient(app) as client:
            markdown = client.post("/export/md", json=report)
            for text in report.values():
                self.assertIn(text, markdown.text)

            word = client.post("/export/docx", json=report)
            paragraphs = [p.text for p in Document(BytesIO(word.content)).paragraphs]
            for text in report.values():
                self.assertIn(text, paragraphs)

            pdf = client.post("/export/pdf", json=report)
            self.assertTrue(pdf.content.startswith(b"%PDF-"))
            self.assertIn("voxa-report.pdf", pdf.headers["content-disposition"])
            self.assertEqual(client.post("/export/unknown", json=report).status_code, 422)
