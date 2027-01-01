"""Stamp share and search metadata into every page, and write the sitemap, robots file and feed.

  python3 seo.py <site_dir> <base_url> <site name> <author>

Safe to run again: everything it adds to a page sits between <!-- seo --> and <!-- /seo -->.
Change the base URL when the site moves to its own domain and run it again.
"""
import glob, html, json, os, re, sys



def first(pattern, text, default=""):
    m = re.search(pattern, text, re.S)
    return html.unescape(re.sub(r"<[^>]+>", "", m.group(1)).strip()) if m else default


def meta(prop, value, attr="property"):
    return f'<meta {attr}="{prop}" content="{html.escape(value, quote=True)}">'


def ld(obj):
    return '<script type="application/ld+json">' + json.dumps(obj, ensure_ascii=False).replace("</", "<\\/") + "</script>"


def main():
    site, base, NAME, author = sys.argv[1], sys.argv[2].rstrip("/"), sys.argv[3], sys.argv[4]
    order = re.findall(r'<li><a href="posts/([^"]+)\.html">', open(os.path.join(site, "index.html")).read())
    pages = []
    for path in sorted(glob.glob(os.path.join(site, "*.html")) + glob.glob(os.path.join(site, "posts", "*.html"))):
        rel = os.path.relpath(path, site)
        slug = os.path.basename(rel)[:-5]
        post = rel.startswith("posts" + os.sep)
        up = "../" if post else ""
        h = open(path).read()
        h = re.sub(r"<!-- seo -->.*?<!-- /seo -->\n?", "", h, flags=re.S)
        h = re.sub(r'<meta property="og:image"[^>]*>\n?', "", h)
        title = first(r"<title>(.*?)</title>", h)
        desc = html.unescape(first(r'<meta name="description" content="(.*?)"', h))
        head = first(r"<h1[^>]*>(.*?)</h1>", h, title)
        url = base + "/" + ("" if rel == "index.html" else ("posts/" + slug if post else slug))
        image = base + "/thumbs/" + (slug if post else "home") + ".jpg"
        about = base + "/about"
        tags = [f'<link rel="canonical" href="{url}">',
                f'<link rel="icon" href="{up}favicon.svg" type="image/svg+xml">',
                f'<link rel="alternate" type="application/rss+xml" title="{html.escape(NAME, quote=True)}" href="{base}/feed.xml">',
                meta("og:site_name", NAME), meta("og:type", "article" if post else "website"),
                meta("og:title", head if post else title), meta("og:description", desc), meta("og:url", url),
                meta("og:image", image), meta("og:image:width", "1200"), meta("og:image:height", "630"),
                meta("twitter:card", "summary_large_image", "name"), meta("twitter:title", head if post else title, "name"),
                meta("twitter:description", desc, "name"), meta("twitter:image", image, "name")]
        publisher = {"@type": "Organization", "name": NAME, "url": base + "/"}
        if post:
            tags.append(ld({"@context": "https://schema.org", "@type": "BlogPosting", "headline": head, "description": desc,
                            "image": image, "mainEntityOfPage": url,
                            "author": {"@type": "Person", "name": author, "url": about}, "publisher": publisher}))
            faq = re.search(r'<section class="faq">(.*?)</section>', h, re.S)
            qa = re.findall(r"<h3[^>]*>(.*?)</h3>\s*<p>(.*?)</p>", faq.group(1), re.S) if faq else []
            if qa:
                clean = lambda s: html.unescape(re.sub(r"<[^>]+>", "", s)).strip()
                tags.append(ld({"@context": "https://schema.org", "@type": "FAQPage", "mainEntity": [
                    {"@type": "Question", "name": clean(q), "acceptedAnswer": {"@type": "Answer", "text": clean(a)}} for q, a in qa]}))
            tags.append(ld({"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": [
                {"@type": "ListItem", "position": 1, "name": "Posts", "item": base + "/"},
                {"@type": "ListItem", "position": 2, "name": head, "item": url}]}))
        elif rel == "index.html":
            tags.append(ld({"@context": "https://schema.org", "@type": "Blog", "name": NAME, "url": base + "/", "description": desc,
                            "publisher": publisher}))
        block = "<!-- seo -->\n" + "\n".join(tags) + "\n<!-- /seo -->\n"
        h = h.replace('<link rel="stylesheet"', block + '<link rel="stylesheet"', 1)
        open(path, "w").write(h)
        pages.append((rel, slug, post, url, head, desc))
    rank = {s: i for i, s in enumerate(order)}
    posts = sorted([p for p in pages if p[2]], key=lambda p: rank.get(p[1], 999))
    urls = [p[3] for p in pages if not p[2]] + [p[3] for p in posts]
    open(os.path.join(site, "sitemap.xml"), "w").write(
        '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        + "".join(f"<url><loc>{u}</loc></url>\n" for u in urls) + "</urlset>\n")
    open(os.path.join(site, "robots.txt"), "w").write(f"User-agent: *\nAllow: /\n\nSitemap: {base}/sitemap.xml\n")
    items = "".join(f"<item><title>{html.escape(p[4])}</title><link>{p[3]}</link><guid>{p[3]}</guid>"
                    f"<description>{html.escape(p[5])}</description></item>\n" for p in posts)
    open(os.path.join(site, "feed.xml"), "w").write(
        f'<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>{html.escape(NAME)}</title>'
        f"<link>{base}/</link><description>AI tech for normal people.</description>\n{items}</channel></rss>\n")
    open(os.path.join(site, "favicon.svg"), "w").write(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#3557F5"/>'
        '<path d="M32 10l6 16 16 6-16 6-6 16-6-16-16-6 16-6z" fill="#FFD60A" stroke="#15161A" stroke-width="3" stroke-linejoin="round"/></svg>\n')
    print(len(pages), "pages,", len(posts), "posts")


if __name__ == "__main__":
    main()
