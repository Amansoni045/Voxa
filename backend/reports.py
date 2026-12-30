"""Create downloads in memory from the report shown in the browser."""

from io import BytesIO
from typing import Literal
from xml.sax.saxutils import escape

from fastapi import APIRouter, Response
from pydantic import BaseModel, Field

router = APIRouter()


class Report(BaseModel):
    title: str = Field(max_length=1000)
    summary: str = Field(max_length=50000)
    key_decisions: str = Field(max_length=50000)
    action_items: str = Field(max_length=50000)
    questions: str = Field(max_length=50000)

    def sections(self):
        return [
            ("Summary", self.summary),
            ("Key decisions", self.key_decisions),
            ("Action items", self.action_items),
            ("Open questions", self.questions),
        ]


def pdf(report: Report) -> bytes:
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.platypus import Paragraph, SimpleDocTemplate

    buffer = BytesIO()
    styles = getSampleStyleSheet()
    story = [Paragraph(escape(report.title), styles["Title"])]
    for heading, text in report.sections():
        story.append(Paragraph(heading, styles["Heading2"]))
        story.append(Paragraph(escape(text).replace("\n", "<br/>"), styles["BodyText"]))
    SimpleDocTemplate(buffer).build(story)
    return buffer.getvalue()


def word(report: Report) -> bytes:
    from docx import Document

    buffer = BytesIO()
    doc = Document()
    doc.add_heading(report.title, level=0)
    for heading, text in report.sections():
        doc.add_heading(heading, level=1)
        doc.add_paragraph(text)
    doc.save(buffer)
    return buffer.getvalue()


@router.post("/export/{format}")
def export_report(format: Literal["pdf", "docx", "md"], report: Report):
    if format == "pdf":
        body = pdf(report)
        media_type = "application/pdf"
    elif format == "docx":
        body = word(report)
        media_type = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    else:
        body = f"# {report.title}\n" + "".join(
            f"\n## {heading}\n\n{text}\n" for heading, text in report.sections()
        )
        media_type = "text/markdown"
    return Response(
        body,
        media_type=media_type,
        headers={
            "Content-Disposition": f'attachment; filename="voxa-report.{format}"',
            "Cache-Control": "no-store",
        },
    )
