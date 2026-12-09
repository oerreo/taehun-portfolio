#!/usr/bin/env python3
"""Import public Velog posts and owner-uploaded images; does not publish."""
import argparse
import concurrent.futures as cf
import hashlib
import html
import json
import pathlib
import re
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.parse import quote, unquote, urlsplit
from urllib.request import Request, urlopen

API = "https://v2.velog.io/graphql"
QUERY = """
query PublicPosts($username: String!, $cursor: ID, $limit: Int!) {
  posts(username: $username, cursor: $cursor, limit: $limit) {
    id title url_slug released_at is_private is_temp is_markdown body
    thumbnail tags series { name }
  }
}
"""
ROOT = pathlib.Path(__file__).resolve().parents[1]
CONTENT = ROOT / "_blog_content"
MEDIA = ROOT / "blog" / "media"
OWN_HOSTS = {"velog.velcdn.com", "images.velog.io"}
ASSET_URL = re.compile(
    r"""https://(?:velog\.velcdn\.com|images\.velog\.io)/images/[^\s<>"'\x60)\]]+""",
    re.I,
)
IMAGE_TYPES = {
    "image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif",
    "image/webp": ".webp", "image/avif": ".avif", "image/svg+xml": ".svg",
    "image/bmp": ".bmp", "image/x-icon": ".ico", "image/vnd.microsoft.icon": ".ico",
}
# Leave larger media at its source instead of committing a huge object by default.
MAX_ASSET = 20 * 1024 * 1024


def request(url, payload=None, *, max_size=None):
    headers = {"User-Agent": "PortfolioBlogPublicArchive/1.0"}
    if payload is not None:
        headers["Content-Type"] = "application/json"
    for attempt in range(3):
        try:
            with urlopen(Request(url, data=payload, headers=headers), timeout=16) as response:
                size_header = response.headers.get("Content-Length", "0")
                if max_size and size_header.isdigit() and int(size_header) > max_size:
                    raise ValueError("asset exceeds size limit")
                body = response.read(max_size + 1) if max_size else response.read()
                if max_size and len(body) > max_size:
                    raise ValueError("asset exceeds size limit")
                return body, response.headers.get_content_type()
        except HTTPError as err:
            if err.code not in (500, 502, 503, 504) or attempt == 2:
                raise
        except (TimeoutError, URLError):
            if attempt == 2:
                raise
        time.sleep(2**attempt)


def enumerate_posts(user):
    cursor, seen = None, set()
    while True:
        payload = json.dumps({"query": QUERY, "variables": {
            "username": user, "cursor": cursor, "limit": 30,
        }}).encode()
        page, _ = request(API, payload)
        data = json.loads(page)
        if data.get("errors"):
            raise ValueError(data["errors"])
        posts = data["data"]["posts"]
        if not posts:
            return
        if not posts[-1]["id"] or posts[-1]["id"] == cursor:
            raise ValueError("pagination cursor stopped advancing")
        cursor = posts[-1]["id"]
        for p in posts:
            uuid = p["id"]
            if not uuid or uuid in seen:
                continue
            seen.add(uuid)
            if p.get("is_private") is not False or p.get("is_temp") is not False:
                continue
            yield p
        print(f"Loaded up to {len(seen)} public listing entries.", flush=True)


def write_json(path, obj):
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    tmp.replace(path)


def asset_urls(body, user):
    for match in ASSET_URL.finditer(body):
        raw = match.group(0)
        clean = html.unescape(raw)
        target = urlsplit(clean)
        segments = unquote(target.path).split("/")
        if target.hostname in OWN_HOSTS and len(segments) >= 5 and segments[:3] == ["", "images", user]:
            yield raw, clean


def mime_from_content(raw, content_type):
    # PNG, JPEG, GIF, WebP and AVIF use distinctive initial headers.
    if raw.startswith(b"\x89PNG\r\n\x1a\n"): return "image/png"
    if raw.startswith(b"\xff\xd8\xff"): return "image/jpeg"
    if raw[:6] in (b"GIF87a", b"GIF89a"): return "image/gif"
    if raw.startswith(b"RIFF") and raw[8:12] == b"WEBP": return "image/webp"
    if raw[4:12] in (b"ftypavif", b"ftypavis"): return "image/avif"
    if content_type in IMAGE_TYPES:
        return content_type
    raise ValueError("response is not a supported image")


def download(url):
    url_parts = urlsplit(url)
    if url_parts.netloc not in OWN_HOSTS or url_parts.scheme != "https":
        raise ValueError("unexpected image host")
    # Encode non-ASCII filenames without normalizing existing escapes.
    url = url_parts._replace(path=quote(url_parts.path, safe="/:@%")).geturl()
    raw, content_type = request(url, max_size=MAX_ASSET)
    mime = mime_from_content(raw, content_type)
    # SVG can contain executable HTML or scripts when opened directly. Keep it
    # external by default, so a new copy is not served under the portfolio origin.
    if mime == "image/svg+xml":
        raise ValueError("SVG kept at the origin")
    name = hashlib.sha256(raw).hexdigest()[:24] + IMAGE_TYPES[mime]
    target = MEDIA / name
    if not target.exists():
        import tempfile
        with tempfile.NamedTemporaryFile(dir=MEDIA, delete=False) as out:
            out.write(raw)
            tmp = pathlib.Path(out.name)
        tmp.replace(target)
    return f"media/{name}"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--user", default="oerreo")
    parser.add_argument("--expect", type=int, help="Fail if this many posts cannot be verified")
    parser.add_argument("--posts-only", action="store_true", help="Reuse any existing image manifest")
    parser.add_argument("--workers", type=int, default=8)
    args = parser.parse_args()
    if not re.fullmatch(r"[a-zA-Z0-9_-]+", args.user):
        parser.error("unexpected username")
    if not 1 <= args.workers <= 12:
        parser.error("workers must be 1–12")
    results = list(enumerate_posts(args.user))
    if args.expect is not None and args.expect != len(results):
        raise SystemExit(f"Expected {args.expect} public posts, found {len(results)}.")
    if not results:
        raise SystemExit("No public posts: existing archive was left unchanged.")
    urls, slugs, records = {}, set(), []
    for p in results:
        body = p.get("body")
        if body is None or not p.get("released_at") or not p.get("url_slug"):
            raise SystemExit(f"Missing body, release date, or URL slug: {p['id']}")
        slug = p["url_slug"]
        if "/" in slug or slug in ("", ".", "..") or slug in slugs:
            raise SystemExit(f"Ambiguous slug: {slug!r}")
        slugs.add(slug)
        thumb = p.get("thumbnail") or ""
        urls.update(asset_urls(body, args.user))
        urls.update(asset_urls(thumb, args.user))
        date = p["released_at"]
        rec = {"slug": slug, "title": p["title"], "date": date,
               "originalUrl": f"https://velog.io/@{args.user}/{quote(slug, safe='')}",
               "series": (p.get("series") or {}).get("name") or "",
               "tags": p.get("tags") or [], "thumbnail": thumb,
               "markdown": body if p.get("is_markdown") is not False else "",
               "html": body if p.get("is_markdown") is False else ""}
        records.append((p["id"], rec))
    posts_dir = CONTENT / "posts"
    posts_dir.mkdir(parents=True, exist_ok=True)
    for uuid, rec in records:
        write_json(posts_dir / f"{uuid}.json", rec)
    print(f"Wrote {len(records)} public posts, {len(urls)} owner asset URL forms.", flush=True)
    if args.posts_only:
        return
    MEDIA.mkdir(parents=True, exist_ok=True)
    manifest = CONTENT / "media.json"
    old = json.loads(manifest.read_text(encoding="utf-8")) if manifest.exists() else {}
    mapping = {raw: old[raw] for raw in urls
               if raw in old and (ROOT / "blog" / old[raw]).is_file()}
    failures = {}
    todo = {u for raw, u in urls.items() if raw not in mapping}
    fetched = {}
    def safe_download(u):
        try:
            return download(u)
        except (HTTPError, URLError, TimeoutError, ValueError) as err:
            failures[u] = str(err)
            return None
    with cf.ThreadPoolExecutor(args.workers) as ex:
        for ix, (u, name) in enumerate(zip(sorted(todo), ex.map(safe_download, sorted(todo))), 1):
            fetched[u] = name
            if ix % 20 == 0:
                print(f"Checked {ix}/{len(todo)} unmapped assets.", flush=True)
    mapping.update({raw: fetched[u] for raw, u in urls.items() if fetched.get(u)})
    write_json(manifest, dict(sorted(mapping.items())))
    write_json(CONTENT / "import-report.json", {
        "postCount": len(records), "ownerAssetUrls": len(urls),
        "copiedAssetUrls": len(mapping), "uniqueFiles": len(set(mapping.values())),
        "unmappedAssets": dict(sorted(failures.items())),
    })
    print(f"Localized {len(mapping)} owner asset URLs; {len(failures)} remain at source.", flush=True)
    if failures:
        for u, reason in sorted(failures.items()):
            print(f"{u}: {reason}", file=sys.stderr)


if __name__ == "__main__":
    main()
