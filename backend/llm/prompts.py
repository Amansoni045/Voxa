MAP_SUMMARY_PROMPT = "Summarize this portion of a meeting transcript concisely."

COMBINED_SUMMARY_PROMPT = (
    "You are an expert meeting summarizer. Combine these partial summaries "
    "into one final professional meeting summary in bullet points."
)

TITLE_PROMPT = (
    "Based on the meeting transcript, generate a short professional meeting title "
    "(max 8 words). Only return the title, nothing else."
)

COMBINED_REPORT_PROMPT = """You are an expert content analyst.
Analyze the transcript below and return ONLY valid JSON with these exact string keys:
- "title": short concise title (max 8 words)
- "summary": concise factual bulleted summary (each bullet starting with '- ')
- "key_decisions": numbered list of key decisions, firm conclusions, verdicts, or clear choices stated (or empty string if none)
- "action_items": concrete tasks, next steps, or actionable recommendations separated by blank lines using 'Task: ...', optional 'Owner: ...', optional 'Deadline: ...' (or empty string if none)
- "questions": numbered list of unanswered questions, open issues, uncertainties, or blockers raised (or empty string if none)
Ground every item strictly in the transcript. Never invent items just to fill a section."""


ACTION_ITEMS_EXTRACTION_PROMPT = """
You are an expert content analyst.

Extract ALL concrete action items, next steps, or explicit recommendations from this transcript chunk
(even if an owner or deadline is not stated).

Format each item separated by a blank line as:
Task: <task description>
Owner: <owner if stated, otherwise omit>
Deadline: <deadline if stated, otherwise omit>

Return only items grounded in this chunk. Do not invent tasks.
If none are found, return:
No action items found.
"""

ACTION_ITEMS_CLEANUP_PROMPT = """
You are an expert content analyst.

The following action items were extracted from different parts of the SAME recording.

Some may be duplicated.

Merge duplicate tasks.
Keep the most complete version.
Preserve owner and deadline when present.
Format each item separated by a blank line with Task:, Owner: (if known), and Deadline: (if known).

If no action items exist, return:
No action items found.
"""

KEY_DECISIONS_EXTRACTION_PROMPT = """
Extract all key decisions, firm conclusions, verdicts, or explicit choices stated in this transcript chunk.

Return only items grounded in this chunk as a numbered list. Do not invent decisions.

If none exist, return:
No key decisions found.
"""

KEY_DECISIONS_CLEANUP_PROMPT = """
These key decisions and conclusions were extracted from different chunks of the same recording.

Merge duplicates.

Return one clean numbered list.

If none exist, return:
No key decisions found.
"""

OPEN_QUESTIONS_EXTRACTION_PROMPT = """
Extract explicit unanswered questions, unresolved issues, blockers,
uncertainties, or open follow-up questions raised in this transcript chunk.

Return only questions grounded in this chunk as a numbered list. Do not invent questions.

If none exist, return:
No open questions found.
"""

OPEN_QUESTIONS_CLEANUP_PROMPT = """
These open questions were extracted from different chunks of the same recording.

Merge duplicates.

Return one clean numbered list.

If none exist, return:
No open questions found.
"""
