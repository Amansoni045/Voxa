"""Check public frontend, backend readiness, and browser CORS without model calls.

Usage: python3 scripts/check_deployment.py FRONTEND_URL BACKEND_URL
"""
import argparse
import json
import sys
import urllib.error
import urllib.parse
import urllib.request


def request(url, origin=None, preflight=False):
    headers = {'Origin': origin} if origin else {}
    if preflight:
        headers.update({'Access-Control-Request-Method': 'POST',
                        'Access-Control-Request-Headers': 'content-type'})
    req = urllib.request.Request(url, headers=headers, method='OPTIONS' if preflight else 'GET')
    with urllib.request.urlopen(req, timeout=90) as response:
        return response.headers, response.read()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('frontend_url')
    parser.add_argument('backend_url')
    args = parser.parse_args()
    front = urllib.parse.urlsplit(args.frontend_url)
    back = urllib.parse.urlsplit(args.backend_url)
    for value in (front, back):
        if value.scheme not in ('http', 'https') or not value.netloc or value.username or value.password:
            parser.error('Use complete HTTP(S) URLs without credentials')
    origin = f'{front.scheme}://{front.netloc}'
    base = args.backend_url.rstrip('/')
    try:
        request(args.frontend_url)
        print('PASS: frontend responds')
        headers, body = request(base + '/ready', origin)
        if json.loads(body).get('status') != 'ready':
            raise ValueError('backend is not ready')
        if headers.get('Access-Control-Allow-Origin') not in (origin, '*'):
            raise ValueError('CORS_ORIGINS does not allow the frontend origin')
        print('PASS: backend readiness and frontend origin')
        for path in ('/analyze/stream', '/analyze-url/stream'):
            headers, _ = request(base + path, origin, preflight=True)
            if headers.get('Access-Control-Allow-Origin') not in (origin, '*'):
                raise ValueError(f'CORS preflight blocked for {path}')
            if 'POST' not in headers.get('Access-Control-Allow-Methods', ''):
                raise ValueError(f'POST is not allowed for {path}')
        print('PASS: analysis request CORS preflight')
        print('Next: upload a short recording in the hosted frontend to verify actual inference.')
        return 0
    except (urllib.error.URLError, ValueError, TimeoutError) as error:
        print(f'FAIL: {error}', file=sys.stderr)
        return 1


if __name__ == '__main__':
    sys.exit(main())
