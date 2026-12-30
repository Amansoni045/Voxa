"""Read optional video details without downloading audio."""

import re
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import parse_qs, urlparse

import requests

_LANG_NAMES = {
    "en": "English",
    "hi": "Hindi",
    "es": "Spanish",
    "fr": "French",
    "de": "German",
    "pt": "Portuguese",
    "ja": "Japanese",
    "ko": "Korean",
    "zh": "Chinese",
    "ar": "Arabic",
    "ru": "Russian",
    "it": "Italian",
    "ta": "Tamil",
    "te": "Telugu",
    "bn": "Bengali",
    "mr": "Marathi",
    "gu": "Gujarati",
    "pa": "Punjabi",
    "ur": "Urdu",
    "id": "Indonesian",
}


def _parse_iso_duration(text: str) -> int:
    match = re.search(
        r'<meta[^>]+itemprop=["\']duration["\'][^>]+content=["\']PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?["\']',
        text,
        re.IGNORECASE,
    )
    if not match:
        return 0
    hours, mins, secs = (int(g or 0) for g in match.groups())
    return hours * 3600 + mins * 60 + secs


def _extract_language_hint(text: str) -> str:
    match = re.search(r'"defaultAudioLanguage"\s*:\s*"([a-zA-Z-]+)"', text)
    if not match:
        match = re.search(r'"captionTracks"\s*:\s*\[[^\]]*"languageCode"\s*:\s*"([a-zA-Z-]+)"', text)
    if not match:
        return ""
    code = match.group(1).split("-")[0].lower()
    return _LANG_NAMES.get(code, code.upper() if len(code) <= 3 else code.title())


def fetch_youtube_public_metadata(url: str) -> dict:
    """Best-effort parallel fetch of public YouTube title, channel, duration, and language without downloading media."""
    meta = {}
    parsed = urlparse(url)
    video_id = parse_qs(parsed.query).get("v", [""])[0]
    browser_headers = {
        "Accept-Language": "en-US,en;q=0.9",
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        "Cookie": "CONSENT=YES+cb.20210328-17-p0.en+FX+417; SOCS=CAI",
    }

    def get_oembed():
        out = {}
        try:
            oembed = requests.get(
                "https://www.youtube.com/oembed", params={"url": url, "format": "json"}, timeout=2
            )
            if oembed.ok:
                data = oembed.json()
                if data.get("title"):
                    out["title"] = str(data["title"]).strip()
                if data.get("author_name"):
                    out["channelName"] = str(data["author_name"]).strip()
                if data.get("thumbnail_url"):
                    out["thumbnailUrl"] = str(data["thumbnail_url"]).strip()
        except requests.RequestException:
            pass
        return out

    def get_watch_or_embed():
        out = {}
        targets = [url] + ([f"https://www.youtube.com/embed/{video_id}"] if video_id else [])
        for target in targets:
            try:
                page = requests.get(target, headers=browser_headers, timeout=2)
                if not page.ok:
                    continue
                if "duration_seconds" not in out:
                    match = re.search(r'"(?:lengthSeconds|video_duration)"\s*:\s*"?(\d+)"?', page.text)
                    if match and int(match.group(1)) > 0:
                        out["duration_seconds"] = int(match.group(1))
                    else:
                        ms_match = re.search(r'"approxDurationMs"\s*:\s*"(\d+)"', page.text)
                        if ms_match and int(ms_match.group(1)) >= 1000:
                            out["duration_seconds"] = round(int(ms_match.group(1)) / 1000)
                        else:
                            iso_secs = _parse_iso_duration(page.text)
                            if iso_secs > 0:
                                out["duration_seconds"] = iso_secs
                if "detected_language" not in out:
                    lang = _extract_language_hint(page.text)
                    if lang:
                        out["detected_language"] = lang
                if "duration_seconds" in out and "detected_language" in out:
                    break
            except requests.RequestException:
                pass
        if "duration_seconds" not in out and video_id:
            clients = [
                {
                    "client": {
                        "clientName": "IOS",
                        "clientVersion": "19.29.1",
                        "deviceMake": "Apple",
                        "deviceModel": "iPhone16,2",
                    }
                },
                {
                    "client": {"clientName": "TVHTML5_SIMPLY_EMBEDDED_PLAYER", "clientVersion": "2.0"},
                    "thirdParty": {"embedUrl": "https://www.youtube.com/"},
                },
            ]
            try:
                with requests.Session() as session:
                    for client_ctx in clients:
                        player = session.post(
                            "https://www.youtube.com/youtubei/v1/player",
                            json={"videoId": video_id, "context": client_ctx},
                            headers={"Content-Type": "application/json", "Accept-Language": "en-US,en;q=0.9"},
                            timeout=2,
                        )
                        if player.ok:
                            details = (player.json() or {}).get("videoDetails") or {}
                            secs = int(details.get("lengthSeconds") or 0)
                            if secs > 0:
                                out["duration_seconds"] = secs
                                break
            except (requests.RequestException, ValueError, TypeError):
                pass
        return out

    with ThreadPoolExecutor(max_workers=2) as pool:
        oembed_fut = pool.submit(get_oembed)
        details_fut = pool.submit(get_watch_or_embed)
        meta.update(details_fut.result())
        meta.update(oembed_fut.result())
    return meta
