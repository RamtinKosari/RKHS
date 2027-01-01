# News

Open **News** to use the local reading desk. The server fetches public feeds and keeps the index in SQLite. No account or API key is needed for the included sources.

## Getting started

The first request starts the news worker. Initial synchronization runs in the background and can take time. Open **Feeds** to see each source's last successful refresh and any errors. Use **Refresh feeds** to request another sync. Individual subscriptions can be paused, edited or refreshed.

The included paper subscriptions are Hugging Face Daily Papers and arXiv computation and language, sound, machine learning and astrophysics. Technology subscriptions include NASA, Spaceflight Now, Minecraft, Hugging Face Blog, OpenAI, Google DeepMind, Google AI, Google Research, Microsoft Research, ElevenLabs, MIT AI, The Verge AI, IEEE Spectrum, The Verge, Ars Technica, TechCrunch, Tom’s Hardware, Engadget, Phoronix, InfoQ, NASA Spaceflight, ESA, Universe Today, Phys.org Space and Modrinth.

The expanded technology sources are added once to existing libraries on backend startup or the next database connection. You can pause, edit or remove any source afterward. Feeds shows the number of stored articles and those published in the last seven days, along with errors and the last successful refresh. Publishers control how many recent posts their feeds return. A feed may have no posts within the selected date range even after a successful refresh.

Additional technology feeds cover TestingCatalog, Durov’s Code, MarkTechPost, NVIDIA, AMD ROCm and Qwen. Vision and local-model sources include Roboflow, Simon Willison, Latent Space, Interconnects, Ahead of AI, Mistral and releases from llama.cpp, Ollama, vLLM, Ultralytics and PaddleOCR. The Papers view also includes arXiv computer vision and AI.

Hugging Face subscriptions track public model cards from Qwen, NVIDIA, AMD, Google, OpenAI, Microsoft, PaddlePaddle, Ultralytics, Roboflow and other publishers. Task and search subscriptions also discover detection, segmentation, keypoint detection, image classification, OCR, pose and tool-calling models. Each subscription requests up to 30 recently created cards. Summaries show available task tags, license and gated access. RKHS never downloads weights or accepts publisher terms. Listings can include community uploads and are not quality recommendations. Check the original model card for license and hardware requirements.

New editable topics cover vision detection, OCR, recognition, pose, segmentation, local inference and tool calling. Existing articles are matched against the new topics during migration. Alerts remain off until enabled. See the [source research](docs/news-source-research.md) for a sample of feed coverage, model examples and access limitations.

Search matches literal text in titles, summaries and source names within the selected filters. Searches of at least three characters use a local SQLite trigram index when supported. The first run builds the index from the existing library. Shorter searches and older SQLite builds use substring matching. The browser cancels obsolete requests as you type.

You can add RSS or Atom URLs and import or export RSS subscriptions as OPML. Hugging Face API subscriptions are configured separately and are excluded from OPML. Model subscriptions accept an author, search or pipeline_tag selector on the Hugging Face models API. Model feeds use the public Hugging Face API. Network restrictions that resolve its host to a private address will block requests under the public-address guard.

The dashboard shows unread counts, followed topics, recent articles and top community papers. The top-vote view uses the votes reported by Hugging Face for papers already indexed locally during the last 30 days. It does not rank every arXiv paper or establish peer review. Hugging Face Daily Papers supplies the current daily list, so the local ranking grows over time.

## Technology and papers

**Technology** shows news articles and **Papers** shows individual research papers. **All articles** combines both. Each feed has a category that can be changed under **Feeds**. New RSS subscriptions default to Technology unless recognized as arXiv. Select Papers for a research journal feed and optionally set its default journal or venue.

Paper cards show available authors and venue information. Open a paper to read its abstract, save notes, visit the publisher or open an arXiv PDF when available. Edit an individual paper's journal in **Notes**. Journal information is only as complete as the feed metadata or your edits. The Papers view can filter by journal or venue.

## LinkedIn discoveries

Use **Add LinkedIn post** at the top of News to save a LinkedIn link. Paste a title, optional author and any excerpt you have permission to keep. Choose Technology or Papers. The entry is bookmarked, matched against your enabled topics and available for notes, highlights and translation. Its date is the time you saved it. Use **Remove link** in the reader to delete the entry and its notes.

RKHS does not sign in to LinkedIn, fetch the post or its images, or monitor your personal feed. Open the original link to see the full post. If a post links to a paper or a publisher’s announcement, you can also follow that publisher’s public feed for automatic updates.

LinkedIn’s [Posts API](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api) requires permissions and restricts organization access to eligible page roles. Access to member posts is restricted. The API does not provide general access to a personal home feed. LinkedIn’s [prohibited software guidance](https://www.linkedin.com/help/linkedin/answer/a1341387/prohibition-of-scraping-software?lang=en) prohibits unauthorized scraping and automation. An approved organization integration would require separate authorization and is not included here.

## Dates and images

The dashboard, Technology and Papers views start with the **last 7 days**. Use the date selector for Today, This week, Last 7/30/90 days or all stored dates. This week starts on Monday in the browser's local time zone. The rolling seven-day window includes the preceding seven 24-hour periods. Saved, favorite and offline lists start with all stored dates.

Dates come from the publisher's feed. If the feed has no usable date, RKHS records when it first saw the item and labels it **First seen**. The server stores only items delivered by each feed and does not automatically retrieve historical archives. The dashboard's top-community-papers panel uses the last 30 days of locally indexed Hugging Face papers.

Images come from feed thumbnails or, for technology articles without a thumbnail, the publisher page's Open Graph or Twitter image metadata. The server fetches and caches supported raster images on demand. Some publishers block access or provide no image. Disable **Load publisher images** in Settings to stop image requests. Image discovery can visit the publisher's page and image host from the server.

## Topics and reading

The editable presets cover language models, small and local models, speech recognition and synthesis, astrophysics, space exploration and SpaceX, and Minecraft. Each enabled topic can apply to papers, technology or both. Add comma-separated keywords and choose any or all keyword matching. Excluded terms take precedence. Matching uses word boundaries and is case-insensitive. An optional journal list restricts matches to those venues. A plain-language interest description can also match when at least two meaningful words appear in the title or summary, or one when the description contains only one meaningful word. This is local word matching. Editing a topic updates existing matches.

Search and filter the article list by source, topic or collection. Open a title to read its feed summary. You can bookmark, favorite, mark read, add notes and colored highlights, or place the article in a collection. Select text in the reader to highlight or translate it. Notes and highlights are stored on the server.

**Cache article** attempts to extract readable public HTML text for offline use. The original publisher link remains available. Some sites provide only summaries, require login, block extraction or disallow storage. RKHS does not bypass those restrictions. Remove summary highlights before caching a full article so their positions remain valid. Full-text caching is optional and should be used in accordance with the publisher's terms.

Translation uses the same locally installed Argos language packages as Bookshelf. Available pairs depend on the models installed on the server. See the Bookshelf translation setup guide for installation. Some pairs may use an intermediate language. The reader accepts up to 3,000 characters per translation.

Reading statistics count time while the reader is open in a visible browser tab. Daily, weekly, monthly and yearly totals use the browser's time zone. Cached articles, notes and summaries remain available without internet access while the RKHS server is reachable.

## Automation

Enable **Notify in Automation inbox** on a topic to receive an inbox notice for newly discovered matches. Choose a notification sound on the topic and use **Preview** to hear it. New messages use the prefix `[RKHS] (Checkout) :` and include up to three sentences from the publisher’s feed summary, the source and an article link. RKHS uses the available feed text and does not fetch the full article for notifications.

The Automation inbox can filter by an existing News topic. The News matches a topic workflow trigger also offers a topic selector. A direct topic alert and a workflow that sends an inbox notification can both fire, so enable one if you want to avoid duplicates.

Sound is enabled by default in each browser. Use **Automation → Inbox** to mute, enable or test it. Browsers may require a click before playing audio. The RKHS page must be open to hear alerts. The alert panel checks every 30 seconds and skips sounds for notifications already present when the page loads.

The initial fetch of each subscription does not generate alerts. A new match also emits **News matches a topic**, which can trigger a workflow. An optional topic-name filter is case-sensitive. Templates support {title}, {category}, {kind}, {summary}, {source} and {url}.

A scheduled workflow can use **Create weekly news digest** to write a Markdown report of the last seven days of matching articles to Storage under Reports/News. The report uses local data and does not fetch publishers again.

## Storage and operation

The default database is `.local/news/news.sqlite3`. Set `RKHS_NEWS_DB` to change the path. Set `RKHS_NEWS_WORKER=0` to disable automatic synchronization. Manual refresh remains available. The worker checks for due feeds each minute and respects each subscription's interval, which defaults to 60 minutes. Up to four feeds are fetched concurrently.

Settings can retain unprotected feed entries for a chosen number of days. Zero keeps all entries. Bookmarks, favorites, notes, highlights, collections, cached articles and entries with reading history are protected from automatic pruning. Back up the database while the backend is stopped or use SQLite's backup facility.

Feed requests accept public HTTP and HTTPS destinations on standard ports. DNS addresses are checked and pinned for each redirect. The fetcher honors configured HTTP CONNECT proxies without credentials and enforces a 4 MB response limit, including after gzip or deflate decompression. Local and private network URLs are blocked. Source errors appear in Feeds. Anyone with access to the existing RKHS server can manage this shared library, so use trusted network access controls.

## Future Telegram monitoring

Telegram monitoring is planned and is not connected in this release. A future opt-in integration could accept channel posts through the Bot API where the bot has been added to the channel. The bot receives channel messages only where it has access. A personal-account connector would require a separate authorization and security design.

A proposed pipeline would retain the channel and message identifiers, source link and timestamp, deduplicate edits, then compare the post with the user's topic keywords and an optional natural-language topic description. A local embedding or language model could score semantic matches, including posts that mention a new speech model without using the exact tracked name. Provide a review queue with the score and reason, configurable thresholds and per-channel consent. Approved matches could enter the same library with clear Telegram attribution.

Keep tokens server-side, provide disconnect and data-deletion controls, and avoid sending private channel text to external models without explicit permission. Bot API polling or webhooks would receive future updates. Historical backfill needs separate evaluation. No Telegram credentials or messages are collected by this release.

## References

- [Hugging Face Hub API](https://huggingface.co/docs/hub/api)
- [arXiv API and feed information](https://info.arxiv.org/help/api/index.html)
- [Minecraft RSS feed discussion](https://bugs.mojang.com/browse/WEB/issues/WEB-7444)
- [Telegram Bot API](https://core.telegram.org/bots/api)
- [Telegram bot message access](https://core.telegram.org/bots/faq#what-messages-will-my-bot-get)

## Verification

```bash
python3 -m unittest Backend.tests.test_news -v
```

## Research Radar

Open a paper and choose **Track in Radar**. Research Radar resolves its title against OpenAlex and checks up to 50 recent citing works daily while the News worker runs. Refresh, pause, mark updates read or remove a watch in Radar. The first successful check establishes a baseline. Later discoveries appear as new. Exact normalized title matching can fail or be ambiguous, and OpenAlex coverage may lag publication. Watches retain their source papers during automatic pruning. The public OpenAlex API has usage limits. Network failures appear on the watch.

## Model Explorer

Browse model cards already indexed from Hugging Face, or enter an organization/model ID. Refresh metadata on demand and compare up to three models. The explorer shows available tasks, licenses, access, parameter counts, languages and file formats. Format sizes sum files of that format in the repository and may include multiple quantizations. They are not measured RAM or VRAM requirements. Missing metadata stays unknown. No weights are downloaded. The Hugging Face API must be reachable through the server’s public-address guard.

## Paper Network

Open a paper and choose **Paper Network**, or select a recent paper in the network view. The graph shows up to eight matched references and eight recent citing papers from OpenAlex. Select a node to explore its neighborhood. The server caches each view for 24 hours and offers a manual refresh. Exact title matching can fail or be ambiguous. Unmatched references and papers outside OpenAlex are not shown.

## Trend Detection

Open **Trends** to compare enabled topics across the latest 7 or 30 UTC calendar days and the preceding equal period. The current day is partial. Charts show locally indexed publication counts and the number of sources in the current period. Select a topic to open its articles. Feed coverage, duplicates and topic changes affect the results.

## Experiment Queue

Queue a model from Model Explorer or create an experiment in **Experiment Queue**. Record a source URL, hardware, notes and results. Move experiments between queued, testing, paused and completed. Adding the same source URL again returns the existing experiment. The queue records your work and does not run models.

## Research Collections

Research Collections group News articles, Hugging Face models, experiments and external links by project. Use **Add to collection** in the reader, Model Explorer or Experiment Queue. Create, rename and delete collections in Research Collections. Removing a collection leaves the original items intact. Item titles and source links are saved as snapshots. Articles in collections are protected from automatic retention pruning. The existing article-only Collections view remains available.

## Exploring trend periods and paper links

Hover over a trend bar or focus it with the keyboard to preview matching headlines and sources. Use the arrow keys to move between bars. Select a bar to keep its details open. Use **Select period** or Shift-click two bars to inspect a range, then adjust the dates and open individual articles. The Trends date controls also support custom periods up to 366 days and compare the preceding equal period. Dates use UTC. Counts reflect indexed articles and cannot establish why an external event happened. Missing feeds and partial days can affect the chart.

In Paper Network, search the indexed paper library by title or source. Selecting a graph node shows its details. **Open paper** opens the publisher landing page or DOI in a new tab, falling back to OpenAlex. **Open PDF** appears when OpenAlex supplies an open-access PDF link. **Explore connections** recenters the graph on the selected paper.

## Timestamps

News displays publication and activity timestamps with the date, time including seconds, and the browser’s local time zone. Article cards, the dashboard, reader, trend details, feed refresh status and Radar checks use this format. When a newly indexed feed provides only an ISO calendar date, News shows that date and labels the time unavailable. Older records retain their stored timestamp until the feed supplies matching precision information. First-seen times are labeled as such.

## Source Health

Open **Source Health** to inspect paused, unverified, healthy, stale and failing feeds. The view shows last success, seven-day check and failure counts, mean request time and recent article counts. Refresh a source from its card. Check history starts with this release and is retained for 30 days. A feed is stale after three refresh intervals, with a minimum of one hour.

## Model Updates

Open **Model Updates** to follow a public Hugging Face repository or a publisher’s family search. You can also follow a model from Model Explorer. The first successful check establishes a baseline. Subsequent checks record revision and metadata changes or newly discovered family members. Active watches check daily and retry failures after an hour. Pause, refresh, remove, or choose a notification sound per watch. Family searches cover the 30 newest matching public cards. Revision changes may include documentation changes. No model weights are downloaded.

## Advanced Alerts

Open **Advanced Alerts** to edit the included interests or create a rule. Rules
combine keyword lists, required terms, exclusions, exact source names and content
types. Model rules can also filter by maximum parameter count, language,
license and ungated access. Missing required model metadata does not match.
Choose a sound, pause a rule, preview against up to 3,000 indexed articles, and
inspect recent matches. Alerts apply to newly indexed articles after each
feed's initial successful check. Existing topic notifications can also fire.
These rules use local matching and require no AI model.

The optional AI module plan is in [News AI roadmap](docs/news-ai-roadmap.md).
