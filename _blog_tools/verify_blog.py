#!/usr/bin/env python3
"""Check built archive paths, linked files, and imported post coverage."""
import json
from collections import Counter
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
BLOG = ROOT / "blog"

class Check(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.ids, self.urls, self.languages = [], [], Counter()
        self.math, self.nightowl = 0, 0

    def handle_starttag(self, tag, attrs):
        names = [name for name, _ in attrs]
        assert names.count("id") <= 1, attrs
        attr = dict(attrs)
        if "id" in attr:
            self.ids.append(attr["id"])
        if tag in ("a", "img", "link", "script"):
            u = attr.get("href") or attr.get("src")
            if u:
                self.urls.append(u)
        if "katex" in attr.get("class", "").split():
            self.math += 1
        if tag == "pre" and "night-owl" in attr.get("class", "").split():
            self.nightowl += 1
            self.languages[attr.get("data-language", "")] += 1

def main():
    posts = [json.loads(f.read_text()) for f in (ROOT / "_blog_content/posts").glob("*.json")]
    assert posts and all(it["markdown"].strip() for it in posts)
    expected = {unquote(it["slug"]) for it in posts}
    built = {f.parent.name for f in (BLOG / "post").glob("*/index.html")}
    assert built == expected, (expected - built, built - expected)
    failures, languages, nmath, ncode = [], Counter(), 0, 0
    pages = [BLOG / "index.html", *(BLOG / "post").glob("*/index.html")]
    for file in pages:
        parser = Check()
        parser.feed(file.read_text())
        if len(set(parser.ids)) != len(parser.ids):
            failures.append((file.name, "duplicate ids"))
        languages.update(parser.languages)
        nmath += parser.math
        ncode += parser.nightowl
        for u in parser.urls:
            parts = urlsplit(u)
            if parts.scheme or parts.netloc or not parts.path:
                continue
            addressed = file.parent / unquote(parts.path)
            if addressed.is_dir():
                addressed /= "index.html"
            if not addressed.is_file():
                failures.append((str(file.relative_to(ROOT)), u))
    assert not failures, f"{len(failures)} broken links: {failures[:12]}"
    assert all(languages[x] for x in ("verilog", "systemverilog", "cpp", "python")), languages
    assert nmath and ncode
    print(f"{len(posts)} articles; {len(pages)} pages; {ncode} Night Owl blocks; {nmath} rendered formulas; local links valid")
    print({k: languages[k] for k in ("systemverilog", "verilog", "cpp", "python")})

if __name__ == "__main__":
    main()
