# Scalable

The top tech and business stories, all in one place. A headline aggregator in the spirit of Alltop, built on the same design as [Electable](https://github.com/pilkingtone/electable).

- **Stories** (home and each topic page): headlines from different outlets about the same event are grouped into one story, ranked by how many outlets cover it and how recently. Each card shows the lead outlet, how many sources, a HOT badge for widely covered breaking stories, a summary, "Why it matters", the other outlets, and related follow-up stories. Below the top stories, "More in <topic>" groups the rest by sub-topic (AI, Funding, Security, Deals, Earnings, ...).
- **Columns**: a box per source with its latest headlines (hover for the publisher's summary).
- **List**: every headline in the topic, newest first.
- **Category chips** (AI, Big Tech, Startups & Venture, Gadgets & Hardware, Security & Privacy, ... TechCrunch's topics, consolidated) filter any page and view; the list and their keyword patterns live in `config/feeds.json` under `categories`.
- **Search** covers every section as you type (press `/` to jump to it, Esc to clear): matching stories first, then other matching headlines, with the search words highlighted. Search addresses (`#search?q=nvidia`) can be shared.
- **Share** on each story copies a link to it (or opens the phone's share sheet). The link keeps working while the story is on the site, even if its lead headline changes.
- **Choose sources**: in the Sources list at the bottom, readers can untick outlets to hide their headlines. The choice is saved in their browser only.
- **Light / Dark** switch in the header.
- **Quiet feeds**: the pipeline remembers when each source's feed last worked (`data/health.json`). Sources whose feed fails or comes back empty for 48 hours are marked "quiet" in the Sources list, and the workflow keeps one GitHub issue titled "Quiet feeds" listing them; it closes itself when they recover.
- **Data files**: `web/data/feeds.json` (stories, loaded by every page) and `web/data/sources.json` (each source's latest headlines, loaded only for Columns, List and search).

AI notes (optional): if the `ANTHROPIC_API_KEY` repository secret is set, each run asks Claude to write a one-sentence summary, a "Why it matters" line and a short label for the stories on screen, using only the outlets' headlines and feed summaries. Notes are cached in `data/ai_cache.json`, so each story is written once. Without the key, cards show the publisher's own feed summary and no "Why it matters".

Sources and topics live in `config/feeds.json` (name, topic, homepage, RSS feed; `urls` gives fallbacks). Scalable uses only what publishers syndicate in their RSS feeds (headline, link, time, short summary) and always links to the original article. Feeds are parsed with `defusedxml`.

```bash
pip install -r requirements.txt
python -m scalable                    # fetch feeds -> web/data/feeds.json
python -m http.server -d web 8000     # open http://localhost:8000
python -m pytest -q
```

`.github/workflows/update.yml` refreshes the headlines hourly and publishes `web/` to GitHub Pages. A feed that fails is skipped and logged; its box disappears until it works again.
