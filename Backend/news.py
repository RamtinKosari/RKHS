"""Local news subscriptions, reading library and topic matching."""
import contextlib
from concurrent.futures import ThreadPoolExecutor, as_completed
import hashlib
import zlib
import http.client
import ssl
import ipaddress
import json
import logging
import os
import re
import socket
import sqlite3
import threading
import time
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import parse_qs, urljoin, urlsplit, urlunsplit
from urllib.request import getproxies, proxy_bypass
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from flask import Blueprint, Response, jsonify, request

if __package__:
    from .utilities_developer import PinnedConnection
    from .news_radar import register_radar, refresh_due_watches
    from .news_models import register_models
    from .news_network import register_network
    from .news_trends import register_trends
    from .news_health import timed_fetch, record_health, register_health
    from .news_alerts import ensure_alerts, register_alerts, record_alerts, store_model_facts
    from .news_models import model_metadata
    from .news_model_updates import register_model_updates, refresh_due_models
    from .news_experiments import register_experiments
    from .news_collections import register_collections
else:
    from utilities_developer import PinnedConnection
    from news_radar import register_radar, refresh_due_watches
    from news_models import register_models
    from news_network import register_network
    from news_trends import register_trends
    from news_health import timed_fetch, record_health, register_health
    from news_alerts import ensure_alerts, register_alerts, record_alerts, store_model_facts
    from news_models import model_metadata
    from news_model_updates import register_model_updates, refresh_due_models
    from news_experiments import register_experiments
    from news_collections import register_collections

log = logging.getLogger(__name__)
MAX_RESPONSE = 4 * 1024 * 1024
FEEDS = [
    ("Hugging Face Daily Papers", "https://huggingface.co/api/daily_papers", "hf_papers"),
    ("arXiv · Computation and Language", "https://rss.arxiv.org/rss/cs.CL", "rss"),
    ("arXiv · Sound", "https://rss.arxiv.org/rss/cs.SD", "rss"),
    ("arXiv · Machine Learning", "https://rss.arxiv.org/rss/cs.LG", "rss"),
    ("arXiv · Astrophysics", "https://rss.arxiv.org/rss/astro-ph", "rss"),
    ("NASA", "https://www.nasa.gov/feed/", "rss"),
    ("Spaceflight Now", "https://spaceflightnow.com/feed/", "rss"),
    ("Minecraft", "https://www.minecraft.net/en-us/feeds/community-content/rss", "rss"),
]
# Added once to existing libraries as well as to new installations.
TECH_FEEDS = [
    ("Hugging Face Blog", "https://huggingface.co/blog/feed.xml", "rss"),
    ("OpenAI News", "https://openai.com/news/rss.xml", "rss"),
    ("Google DeepMind", "https://deepmind.google/blog/rss.xml", "rss"),
    ("Google AI", "https://blog.google/innovation-and-ai/technology/ai/rss/", "rss"),
    ("Google Research", "https://research.google/blog/rss/", "rss"),
    ("Microsoft Research", "https://www.microsoft.com/en-us/research/blog/feed/", "rss"),
    ("ElevenLabs", "https://elevenlabs.io/blog/rss.xml", "rss"),
    ("MIT AI", "https://news.mit.edu/topic/mitartificial-intelligence2-rss.xml", "rss"),
    ("The Verge · AI", "https://www.theverge.com/rss/ai-artificial-intelligence/index.xml", "rss"),
    ("IEEE Spectrum", "https://spectrum.ieee.org/feeds/feed.rss", "rss"),
    ("Ars Technica · Technology Lab", "https://feeds.arstechnica.com/arstechnica/technology-lab", "rss"),
    ("NASA Spaceflight", "https://www.nasaspaceflight.com/feed/", "rss"),
    ("ESA Space Science", "https://www.esa.int/rss/science.rss", "rss"),
    ("Universe Today", "https://www.universetoday.com/rss.xml", "rss"),
    ("Phys.org · Space", "https://phys.org/rss-feed/space-news/", "rss"),
    ("Modrinth News", "https://modrinth.com/news/feed/rss.xml", "rss"),
]
GENERAL_TECH_FEEDS = [
    ("The Verge", "https://www.theverge.com/rss/index.xml", "rss"),
    ("Ars Technica", "https://feeds.arstechnica.com/arstechnica/index", "rss"),
    ("TechCrunch", "https://techcrunch.com/feed/", "rss"),
    ("Tom's Hardware", "https://www.tomshardware.com/feeds/all", "rss"),
    ("Engadget", "https://www.engadget.com/rss.xml", "rss"),
    ("Phoronix", "https://www.phoronix.com/rss.php", "rss"),
    ("InfoQ", "https://www.infoq.com/feed/", "rss"),
]
SPEECH_NEWS_FEEDS = [
    ("TestingCatalog", "https://www.testingcatalog.com/rss/", "rss"),
    ("Durov’s Code", "https://durovscode.com/rss", "rss"),
    ("MarkTechPost", "https://www.marktechpost.com/feed/", "rss"),
]
MODEL_NEWS_FEEDS = [
    ("NVIDIA Developer", "https://developer.nvidia.com/blog/feed/", "rss"),
    ("NVIDIA Blog", "https://blogs.nvidia.com/feed/", "rss"),
    ("AMD ROCm Blog", "https://rocm.blogs.amd.com/blog/atom.xml", "rss"),
    ("AMD ROCm Releases", "https://github.com/ROCm/ROCm/releases.atom", "rss"),
    ("NVIDIA NeMo Releases", "https://github.com/NVIDIA/NeMo/releases.atom", "rss"),
    ("Qwen Blog", "https://qwenlm.github.io/blog/index.xml", "rss"),
]
HF_MODEL_AUTHORS = ("Qwen", "nvidia", "amd", "HuggingFace", "TelegramMessenger")


def model_feed_url(author):
    return f"https://huggingface.co/api/models?author={author}&sort=createdAt&direction=-1&limit=30&full=true"


def valid_model_feed(url):
    p = urlsplit(url)
    query = parse_qs(p.query)
    selectors = [key for key in ("author", "search", "pipeline_tag") if key in query]
    return (p.scheme == "https" and p.netloc == "huggingface.co" and p.path == "/api/models"
            and bool(selectors) and all(len(query[key]) == 1 and
            re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,99}", query[key][0]) for key in selectors))



VISION_NEWS_FEEDS = [
    ("Roboflow Blog", "https://blog.roboflow.com/rss/", "rss"),
    ("Simon Willison", "https://simonwillison.net/atom/everything/", "rss"),
    ("Latent Space", "https://www.latent.space/feed", "rss"),
    ("Interconnects", "https://interconnects.ai/feed", "rss"),
    ("Ahead of AI", "https://magazine.sebastianraschka.com/feed", "rss"),
    ("Mistral AI", "https://mistral.ai/news/rss", "rss"),
    ("llama.cpp Releases", "https://github.com/ggml-org/llama.cpp/releases.atom", "rss"),
    ("Ollama Releases", "https://github.com/ollama/ollama/releases.atom", "rss"),
    ("vLLM Releases", "https://github.com/vllm-project/vllm/releases.atom", "rss"),
    ("Ultralytics Releases", "https://github.com/ultralytics/ultralytics/releases.atom", "rss"),
    ("PaddleOCR Releases", "https://github.com/PaddlePaddle/PaddleOCR/releases.atom", "rss"),
]
VISION_PAPERS = [
    ("arXiv · Computer Vision", "https://rss.arxiv.org/rss/cs.CV", "rss"),
    ("arXiv · Artificial Intelligence", "https://rss.arxiv.org/rss/cs.AI", "rss"),
]
DISCOVERY_AUTHORS = (
    "google", "openai", "microsoft", "PaddlePaddle", "Ultralytics", "Roboflow", "facebook",
    "PekingU", "Salesforce", "deepseek-ai", "mistralai", "allenai", "HuggingFaceTB", "unsloth", "ggml-org",
)
DISCOVERY_QUERIES = (
    ("Object detection", "pipeline_tag", "object-detection"),
    ("Image segmentation", "pipeline_tag", "image-segmentation"),
    ("Keypoint detection", "pipeline_tag", "keypoint-detection"),
    ("Zero-shot detection", "pipeline_tag", "zero-shot-object-detection"),
    ("Image classification", "pipeline_tag", "image-classification"),
    ("OCR", "search", "ocr"),
    ("Pose", "search", "pose"),
    ("Function calling", "search", "function-calling"),
    ("Tool calling", "search", "tool-calling"),
)


def discovery_url(key, value):
    return f"https://huggingface.co/api/models?{key}={value}&sort=createdAt&direction=-1&limit=30&full=true"


VISION_TOPICS = [
    ("Vision · Detection", "#0ea5e9", ["object detection", "object-detection", "YOLO", "YOLOv8", "YOLOv9", "YOLOv10", "YOLOv11", "YOLO26", "DETR", "RT-DETR", "RF-DETR", "grounding dino", "bounding box"]),
    ("Vision · OCR", "#06b6d4", ["OCR", "PaddleOCR", "text recognition", "text-recognition", "document parsing", "document understanding", "Docling"]),
    ("Vision · Recognition", "#22c55e", ["image recognition", "visual recognition", "image classification", "face recognition", "visual grounding", "vision language", "vision-language", "VLM"]),
    ("LLM · Local inference", "#64748b", ["local LLM", "local language model", "llama.cpp", "Ollama", "GGUF", "MLX", "quantized", "on-device", "CPU inference"]),
    ("Vision · Pose", "#8b5cf6", ["pose estimation", "pose-estimation", "pose detection", "keypoint detection", "keypoints", "human pose"]),
    ("Vision · Segmentation", "#ec4899", ["image segmentation", "image-segmentation", "instance segmentation", "semantic segmentation", "segment anything", "SAM 2", "SAM 3"]),
    ("LLM · Tool calling", "#f97316", ["tool calling", "tool-calling", "function calling", "function-calling", "tool use", "tool-use", "FunctionGemma", "xLAM"]),
]
NOTIFICATION_SOUNDS = ("chime", "bell", "pulse", "digital", "silent")
TOPICS = [
    ("Language models", "#6366f1", ["language model", "language models", "large language", "LLM", "LLMs", "transformer", "transformers", "generative AI"]),
    ("Small & local models", "#0ea5e9", ["small language model", "small language models", "SLM", "quantization", "quantisation", "on-device", "edge AI", "low-resource", "GGUF", "distillation", "efficient language"]),
    ("Speech · STT & TTS", "#14b8a6", ["speech recognition", "speech synthesis", "text-to-speech", "speech-to-text", "ASR", "STT", "TTS", "TinyASR", "voice activity", "VAD"]),
    ("Astrophysics", "#a855f7", ["astrophysics", "cosmology", "black hole", "black holes", "exoplanet", "exoplanets", "neutron star", "neutron stars", "galaxy", "galaxies", "gravitational wave", "gravitational waves", "dark matter"]),
    ("Space & SpaceX", "#f59e0b", ["SpaceX", "Starship", "Falcon 9", "NASA", "space exploration", "spaceflight", "lunar", "Mars mission", "rocket launch"]),
    ("Minecraft", "#22c55e", ["Minecraft", "Mojang", "Minecraft snapshot", "Fabric mod", "NeoForge"]),
]


def canonical_url(value):
    if not isinstance(value, str) or len(value) > 2048 or any(ord(c) < 32 for c in value):
        raise ValueError("Enter a valid public HTTP or HTTPS URL.")
    try:
        p = urlsplit(value.strip())
        port = p.port
        if p.scheme.lower() not in ("http", "https") or not p.hostname or p.username or p.password or port not in (None, 80, 443):
            raise ValueError()
        host = p.hostname.encode("idna").decode("ascii").lower()
        if host == "localhost" or host.endswith(".localhost"):
            raise ValueError()
        try:
            address = ipaddress.ip_address(host)
        except ValueError:
            address = None
        if address and (not address.is_global or address.is_multicast):
            raise ValueError()
        if ":" in host:
            host = "[" + host + "]"
        if port and port != (443 if p.scheme.lower() == "https" else 80):
            host += ":" + str(port)
        return urlunsplit((p.scheme.lower(), host, p.path or "/", p.query, ""))
    except (ValueError, UnicodeError):
        raise ValueError("Enter a valid public HTTP or HTTPS URL.") from None


class NewsConnection(PinnedConnection):
    """Use a configured HTTP CONNECT proxy while keeping the destination IP pinned."""
    def connect(self):
        proxies = getproxies()
        proxy = proxies.get("https" if self.secure else "http")
        if not proxy or proxy_bypass(self.host):
            return super().connect()
        p = urlsplit(proxy if "://" in proxy else "http://" + proxy)
        if p.scheme != "http" or not p.hostname or p.username or p.password:
            raise ValueError("News requires an HTTP CONNECT proxy without credentials.")
        tunnel = http.client.HTTPConnection(p.hostname, p.port or 80, timeout=self.timeout)
        tunnel.set_tunnel(self.address, self.port)
        try:
            tunnel.connect()
            self.sock, tunnel.sock = tunnel.sock, None
            if self.secure:
                self.sock = ssl.create_default_context().wrap_socket(self.sock, server_hostname=self.host)
        finally:
            tunnel.close()


def public_fetch(url):
    """Pin each connection to a validated public IP, including every redirect."""
    for _ in range(5):
        url = canonical_url(url)
        p = urlsplit(url)
        port = p.port or (443 if p.scheme == "https" else 80)
        addresses = list(dict.fromkeys(r[4][0] for r in socket.getaddrinfo(p.hostname, port, type=socket.SOCK_STREAM)))
        if not addresses:
            raise ValueError("The host could not be resolved.")
        for address in addresses:
            ip = ipaddress.ip_address(address)
            if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
                ip = ip.ipv4_mapped
            if not ip.is_global or ip.is_multicast:
                raise ValueError("Only public internet addresses are allowed.")
        conn = NewsConnection(p.hostname, port, addresses[0], p.scheme == "https")
        try:
            conn.request("GET", (p.path or "/") + ("?" + p.query if p.query else ""),
                         headers={"User-Agent": "RKHS-News/1.0", "Accept-Encoding": "identity",
                                  "Accept": "application/rss+xml, application/atom+xml, application/json, text/html, */*;q=0.5"})
            res = conn.getresponse()
            if res.status in (301, 302, 303, 307, 308):
                location = res.getheader("Location")
                if not location:
                    raise ValueError("Redirect without a destination.")
                url = urljoin(url, location)
                continue
            if not 200 <= res.status < 300:
                raise ValueError(f"Source returned HTTP {res.status}.")
            encoding = res.getheader("Content-Encoding", "identity").lower().strip()
            data = res.read(MAX_RESPONSE + 1)
            if len(data) > MAX_RESPONSE:
                raise ValueError("Source exceeds the 4 MB limit.")
            if encoding in ("gzip", "deflate"):
                try:
                    decoder = zlib.decompressobj(16 + zlib.MAX_WBITS if encoding == "gzip" else zlib.MAX_WBITS)
                    data = decoder.decompress(data, MAX_RESPONSE + 1)
                    if len(data) > MAX_RESPONSE or not decoder.eof or decoder.unused_data:
                        raise ValueError("Compressed response exceeds the limit or is incomplete.")
                except zlib.error as exc:
                    raise ValueError("Invalid compressed response.") from exc
            elif encoding != "identity":
                raise ValueError("Unsupported response encoding.")
            return data, res.getheader("Content-Type", ""), res.getheader("Cache-Control", ""), url
        finally:
            conn.close()
    raise ValueError("Too many redirects.")


class PlainText(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts, self.skip = [], 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style", "noscript", "nav", "footer", "header"):
            self.skip += 1
        if not self.skip and tag in ("p", "br", "div", "li", "h1", "h2", "h3", "blockquote"):
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if tag in ("script", "style", "noscript", "nav", "footer", "header") and self.skip:
            self.skip -= 1
        if not self.skip and tag in ("p", "li", "div", "h1", "h2", "h3"):
            self.parts.append("\n")

    def handle_data(self, data):
        if not self.skip:
            self.parts.append(data)


def plain(value):
    parser = PlainText()
    parser.feed(str(value or ""))
    return re.sub(r"\n[ \t]*\n(?:[ \t]*\n)+", "\n\n",
                  "\n".join(line.strip() for line in "".join(parser.parts).splitlines())).strip()[:100000]


def date_stamp(value):
    if value:
        for parse in (lambda s: datetime.fromisoformat(s.replace("Z", "+00:00")), parsedate_to_datetime):
            try:
                dt = parse(str(value))
                return (dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)).timestamp()
            except (ValueError, TypeError, OverflowError):
                pass
    return None


def date_is_day_only(value):
    return isinstance(value, str) and bool(re.fullmatch(r"\d{4}-\d{2}-\d{2}", value.strip())) and date_stamp(value) is not None


def safe_xml(data):
    # Some publishers, including Minecraft, serve UTF-16 RSS.
    if b"\x00" in data:
        if data.startswith((b"\xff\xfe", b"\xfe\xff")):
            data = data.decode("utf-16")
        elif data.startswith(b"<\x00"):
            data = data.decode("utf-16-le")
        elif data.startswith(b"\x00<"):
            data = data.decode("utf-16-be")
        else:
            raise ValueError("Unsupported XML encoding.")
    pattern = r"<!\s*(DOCTYPE|ENTITY)" if isinstance(data, str) else br"<!\s*(DOCTYPE|ENTITY)"
    if re.search(pattern, data, re.I):
        raise ValueError("XML declarations with entities are not supported.")
    return ET.fromstring(data)


def local(tag):
    return tag.rsplit("}", 1)[-1].lower()


class ImageLink(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.url = ""

    def handle_starttag(self, tag, attrs):
        if tag == "img" and not self.url:
            data = dict(attrs)
            self.url = data.get("src") or data.get("data-src") or ""


class PageImage(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.candidates = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "meta" and (attrs.get("property") or attrs.get("name") or "").lower() in (
                "og:image:secure_url", "og:image", "twitter:image", "twitter:image:src"):
            self.candidates.append(attrs.get("content") or "")
        if tag == "link" and "image_src" in (attrs.get("rel") or "").lower().split():
            self.candidates.append(attrs.get("href") or "")


def image_link(value, base):
    if not value:
        return ""
    try:
        return canonical_url(urljoin(base, str(value)))
    except ValueError:
        return ""


def feed_image(entry, fields, base):
    candidates = []
    for node in entry.iter():
        tag = local(node.tag)
        mime = node.get("type", "").lower()
        if tag == "thumbnail" or tag == "imageurl" or tag == "img" or (tag in ("content", "enclosure") and
                (mime.startswith("image/") or node.get("medium") == "image")):
            candidates.append(node.get("url") or node.get("href") or node.get("src") or node.get("data-src") or node.text or "")
    for key in ("description", "summary", "encoded", "content"):
        parser = ImageLink()
        parser.feed(fields.get(key) or "")
        candidates.append(parser.url)
    return next((url for value in candidates if (url := image_link(value, base))), "")


def parse_feed(data, kind, base):
    if kind == "hf_models":
        rows = json.loads(data)
        if not isinstance(rows, list):
            raise ValueError("Invalid Hugging Face model response.")
        result = []
        for row in rows[:100]:
            if not isinstance(row, dict) or row.get("private") or row.get("disabled"):
                continue
            ident = row.get("id") or row.get("modelId")
            if not isinstance(ident, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*/[A-Za-z0-9][A-Za-z0-9_.-]*", ident):
                continue
            raw_date = row.get("createdAt") or row.get("lastModified")
            created = date_stamp(raw_date)
            task = row.get("pipeline_tag") or "Not specified"
            tags = row.get("tags") or []
            if not isinstance(tags, list):
                tags = []
            license_name = next((t[8:] for t in tags if isinstance(t, str) and t.startswith("license:")), "")
            summary = "Hugging Face model card · Task: " + str(task)
            if license_name:
                summary += " · License: " + license_name[:100]
            if row.get("gated"):
                summary += " · Access: gated, accept publisher terms on Hugging Face"
            relevant = []
            for tag in [str(task), *tags]:
                if not isinstance(tag, str) or len(tag) > 80:
                    continue
                if re.search(r"ocr|pose|keypoint|segment|detection|vision|function.call|tool.call|tool.use|gguf|onnx", tag, re.I):
                    readable = tag.replace("-", " ").replace("_", " ")
                    if readable not in relevant:
                        relevant.append(readable)
            # Some model families omit task tags in their Hub metadata.
            for pattern, label in ((r"paddleocr|pp[-_]?ocr|\bocr", "OCR"), (r"yolo", "YOLO"),
                                   (r"r[f-t]*[-_]?detr", "DETR"), (r"functiongemma|xlam", "function calling")):
                if re.search(pattern, ident, re.I) and label not in relevant:
                    relevant.append(label)
            if relevant:
                summary += " · Tags: " + ", ".join(relevant[:12])
            facts = model_metadata(row)
            facts["gated"] = row.get("gated")
            result.append(dict(title=ident, url="https://huggingface.co/" + ident,
                               summary=summary, published=created or time.time(), score=None, image_url="",
                               venue="", authors=ident.split("/")[0], date_inferred=created is None,
                               date_only=date_is_day_only(raw_date), model_facts=facts))
        return result
    if kind == "hf_papers":
        rows = json.loads(data)
        if not isinstance(rows, list):
            raise ValueError("Invalid daily papers response.")
        result = []
        for row in rows[:500]:
            paper = row.get("paper") or {}
            ident = paper.get("id")
            if not isinstance(ident, str) or not re.fullmatch(r"(?:\d{4}\.\d{4,5}|[a-zA-Z.-]+/\d{7})", ident):
                continue
            raw_date = row.get("publishedAt") or paper.get("publishedAt")
            result.append(dict(title=plain(row.get("title") or paper.get("title")),
                               url="https://huggingface.co/papers/" + str(ident),
                               summary=plain(row.get("summary") or paper.get("summary")),
                               published=date_stamp(row.get("publishedAt") or paper.get("publishedAt")) or time.time(),
                               score=max(0, int(paper.get("upvotes") or 0)),
                               image_url=image_link(row.get("thumbnail"), base), venue="arXiv",
                               authors=", ".join(str(a.get("name", "")) for a in paper.get("authors", []) if isinstance(a, dict) and a.get("name"))[:1000],
                               date_inferred=date_stamp(raw_date) is None, date_only=date_is_day_only(raw_date)))
        return result
    root = safe_xml(data)
    result = []
    for entry in root.iter():
        if local(entry.tag) not in ("item", "entry"):
            continue
        fields = {}
        for child in entry:
            key = local(child.tag)
            if key == "link":
                if child.get("rel", "alternate") == "alternate":
                    fields["link"] = child.get("href") or (child.text or "").strip()
            elif key not in fields:
                fields[key] = "".join(child.itertext()).strip()
        try:
            url = canonical_url(urljoin(base, fields.get("link", "")))
        except ValueError:
            continue
        if not fields.get("link") or not fields.get("title"):
            continue
        raw_date = fields.get("pubdate") or fields.get("published") or fields.get("date") or fields.get("updated")
        result.append(dict(title=plain(fields["title"])[:500], url=url,
                           summary=plain(fields.get("description") or fields.get("summary") or fields.get("encoded") or fields.get("content"))[:30000],
                           published=date_stamp(raw_date) or time.time(),
                           score=None, image_url=feed_image(entry, fields, base),
                           venue=(fields.get("journal_ref") or fields.get("publicationname") or
                                  ("arXiv" if "arxiv.org" in (urlsplit(base).hostname or "") else ""))[:200],
                           authors=(fields.get("creator") or fields.get("author") or "")[:1000],
                           date_inferred=date_stamp(raw_date) is None, date_only=date_is_day_only(raw_date)))
        if len(result) >= 500:
            break
    return result


def matches(text, keywords, exclude):
    def found(term):
        term = str(term).strip().casefold()
        if not term:
            return False
        return bool(re.search(r"(?<!\w)" + re.escape(term) + r"(?!\w)", text.casefold()))
    return any(found(k) for k in keywords) and not any(found(k) for k in exclude)


STOP_WORDS = set("about after also and are been being could from have into more news papers research that their them then these this through using want what when where which with would looking interested show find read recent latest studies study".split())


def topic_matches(text, topic, venue):
    venues = json.loads(topic["venues"])
    if venues and not any(v.casefold() in venue.casefold() for v in venues):
        return False
    if any(matches(text, [term], []) for term in json.loads(topic["exclude"])):
        return False
    keywords = json.loads(topic["keywords"])
    hits = [matches(text, [term], []) for term in keywords]
    explicit = bool(hits) and (all(hits) if topic["match_mode"] == "all" else any(hits))
    if explicit:
        return True
    # Plain-language interests use a transparent local word match.
    words = list(dict.fromkeys(w.casefold() for w in re.findall(r"[^\W\d_]{4,}", topic["description"]) if w.casefold() not in STOP_WORDS))[:20]
    if words and sum(matches(text, [w], []) for w in words) >= min(2, len(words)):
        return True
    return bool(venues) and not keywords and not words


def image_mime(data):
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if data.startswith(b"RIFF") and data[8:12] == b"WEBP":
        return "image/webp"
    raise ValueError("Unsupported image format.")


class News:
    def __init__(self, path=None, on_match=None, on_notice=None):
        self.path = Path(path or os.environ.get("RKHS_NEWS_DB") or Path(__file__).resolve().parents[1] / ".local/news/news.sqlite3")
        self.on_match = on_match
        self.on_notice = on_notice
        self.lock = threading.Lock()
        self.start_lock = threading.Lock()
        self.worker = None
        self.wake = threading.Event()
        self.image_slots = threading.BoundedSemaphore(4)
        self.search_index_supported = None

    @contextlib.contextmanager
    def connect(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        db = sqlite3.connect(self.path, timeout=20)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        try:
            db.executescript("""
            CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS feeds(id INTEGER PRIMARY KEY, name TEXT NOT NULL, url TEXT UNIQUE NOT NULL,
                kind TEXT NOT NULL, enabled INTEGER NOT NULL, interval INTEGER NOT NULL, last_fetch REAL,
                last_success REAL, error TEXT);
            CREATE TABLE IF NOT EXISTS topics(id INTEGER PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL,
                keywords TEXT NOT NULL, exclude TEXT NOT NULL, enabled INTEGER NOT NULL, alert INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS articles(id TEXT PRIMARY KEY, feed_id INTEGER REFERENCES feeds(id) ON DELETE SET NULL,
                source TEXT NOT NULL, title TEXT NOT NULL, url TEXT UNIQUE NOT NULL, summary TEXT NOT NULL,
                published REAL NOT NULL, score INTEGER, added REAL NOT NULL, body TEXT NOT NULL DEFAULT '',
                saved INTEGER NOT NULL DEFAULT 0, favorite INTEGER NOT NULL DEFAULT 0, is_read INTEGER NOT NULL DEFAULT 0,
                note TEXT NOT NULL DEFAULT '', highlights TEXT NOT NULL DEFAULT '[]');
            CREATE INDEX IF NOT EXISTS news_published ON articles(published DESC);
            CREATE INDEX IF NOT EXISTS news_feed_published ON articles(feed_id,published DESC);
            CREATE TABLE IF NOT EXISTS article_topics(article_id TEXT REFERENCES articles(id) ON DELETE CASCADE,
                topic_id INTEGER REFERENCES topics(id) ON DELETE CASCADE, PRIMARY KEY(article_id, topic_id));
            CREATE TABLE IF NOT EXISTS collections(id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL);
            CREATE TABLE IF NOT EXISTS collection_items(collection_id INTEGER REFERENCES collections(id) ON DELETE CASCADE,
                article_id TEXT REFERENCES articles(id) ON DELETE CASCADE, PRIMARY KEY(collection_id, article_id));
            CREATE INDEX IF NOT EXISTS news_collection_article ON collection_items(article_id);
            CREATE TABLE IF NOT EXISTS news_images(article_id TEXT PRIMARY KEY REFERENCES articles(id) ON DELETE CASCADE,
                mime TEXT, data BLOB, attempted REAL NOT NULL);
            CREATE TABLE IF NOT EXISTS reading(id INTEGER PRIMARY KEY, article_id TEXT REFERENCES articles(id) ON DELETE CASCADE,
                started REAL NOT NULL, seconds INTEGER NOT NULL);
            """)
            # Add columns in place for libraries created by v9.0.
            additions = {
                "feeds": {"category": "TEXT NOT NULL DEFAULT 'technology'", "default_venue": "TEXT NOT NULL DEFAULT ''"},
                "articles": {"category": "TEXT NOT NULL DEFAULT 'technology'", "image_url": "TEXT NOT NULL DEFAULT ''",
                             "venue": "TEXT NOT NULL DEFAULT ''", "authors": "TEXT NOT NULL DEFAULT ''",
                             "date_inferred": "INTEGER NOT NULL DEFAULT 0", "venue_edited": "INTEGER NOT NULL DEFAULT 0",
                             "manual": "INTEGER NOT NULL DEFAULT 0", "date_only": "INTEGER NOT NULL DEFAULT 0"},
                "topics": {"scope": "TEXT NOT NULL DEFAULT 'all'", "description": "TEXT NOT NULL DEFAULT ''",
                           "match_mode": "TEXT NOT NULL DEFAULT 'any'", "venues": "TEXT NOT NULL DEFAULT '[]'",
                           "sound": "TEXT NOT NULL DEFAULT 'chime'"},
            }
            if any(set(columns) - {r["name"] for r in db.execute(f"PRAGMA table_info({table})")}
                   for table, columns in additions.items()):
                db.execute("BEGIN IMMEDIATE")
            for table, columns in additions.items():
                existing = {r["name"] for r in db.execute(f"PRAGMA table_info({table})")}
                for name, definition in columns.items():
                    if name not in existing:
                        db.execute(f"ALTER TABLE {table} ADD COLUMN {name} {definition}")
                        if table == "feeds" and name == "category":
                            db.execute("UPDATE feeds SET category='paper' WHERE kind='hf_papers' OR url LIKE '%arxiv.org/%'")
                        if table == "articles" and name == "category":
                            db.execute("UPDATE articles SET category=coalesce((SELECT category FROM feeds WHERE feeds.id=articles.feed_id),'technology')")
                        if table == "articles" and name == "venue":
                            db.execute("""UPDATE articles SET venue='arXiv' WHERE feed_id IN
                                (SELECT id FROM feeds WHERE kind='hf_papers' OR url LIKE '%arxiv.org/%')""")
            if not db.execute("SELECT 1 FROM meta WHERE key='seeded'").fetchone() and db.execute(
                    "INSERT OR IGNORE INTO meta VALUES ('seeded','1')").rowcount:
                for name, url, kind in FEEDS:
                    category = "paper" if kind == "hf_papers" or "arxiv.org/" in url else "technology"
                    db.execute("INSERT OR IGNORE INTO feeds(name,url,kind,enabled,interval,category) VALUES (?,?,?,1,60,?)", (name, url, kind, category))
                for name, color, keywords in TOPICS:
                    db.execute("INSERT INTO topics(name,color,keywords,exclude,enabled,alert) VALUES (?,?,?,?,1,0)",
                               (name, color, json.dumps(keywords), "[]"))
            if not db.execute("SELECT 1 FROM meta WHERE key='technology_sources_v1'").fetchone():
                if db.execute("INSERT OR IGNORE INTO meta VALUES ('technology_sources_v1','1')").rowcount:
                    for name, url, kind in TECH_FEEDS:
                        db.execute("INSERT OR IGNORE INTO feeds(name,url,kind,enabled,interval,category) VALUES (?,?,?,1,60,'technology')",
                                   (name, url, kind))
            if not db.execute("SELECT 1 FROM meta WHERE key='general_technology_sources_v1'").fetchone():
                if db.execute("INSERT OR IGNORE INTO meta VALUES ('general_technology_sources_v1','1')").rowcount:
                    for name, url, kind in GENERAL_TECH_FEEDS:
                        db.execute("INSERT OR IGNORE INTO feeds(name,url,kind,enabled,interval,category) VALUES (?,?,?,1,60,'technology')",
                                   (name, url, kind))
            if not db.execute("SELECT 1 FROM meta WHERE key='speech_news_sources_v1'").fetchone():
                if db.execute("INSERT OR IGNORE INTO meta VALUES ('speech_news_sources_v1','1')").rowcount:
                    for name, url, kind in SPEECH_NEWS_FEEDS:
                        db.execute("INSERT OR IGNORE INTO feeds(name,url,kind,enabled,interval,category) VALUES (?,?,?,1,60,'technology')",
                                   (name, url, kind))
            if not db.execute("SELECT 1 FROM meta WHERE key='model_news_sources_v1'").fetchone():
                if db.execute("INSERT OR IGNORE INTO meta VALUES ('model_news_sources_v1','1')").rowcount:
                    sources = MODEL_NEWS_FEEDS + [(f"Hugging Face · {author}", model_feed_url(author), "hf_models")
                                                  for author in HF_MODEL_AUTHORS]
                    for name, url, kind in sources:
                        db.execute("INSERT OR IGNORE INTO feeds(name,url,kind,enabled,interval,category) VALUES (?,?,?,1,60,'technology')",
                                   (name, url, kind))
            if not db.execute("SELECT 1 FROM meta WHERE key='vision_model_discovery_v1'").fetchone():
                if db.execute("INSERT OR IGNORE INTO meta VALUES ('vision_model_discovery_v1','1')").rowcount:
                    sources = VISION_NEWS_FEEDS + VISION_PAPERS
                    sources += [(f"Hugging Face · {author}", model_feed_url(author), "hf_models") for author in DISCOVERY_AUTHORS]
                    sources += [(f"Hugging Face · {label}", discovery_url(key, value), "hf_models")
                                for label, key, value in DISCOVERY_QUERIES]
                    for name, url, kind in sources:
                        category = "paper" if "arxiv.org/" in url else "technology"
                        db.execute("INSERT OR IGNORE INTO feeds(name,url,kind,enabled,interval,category) VALUES (?,?,?,1,60,?)",
                                   (name, url, kind, category))
                    added_topics = []
                    for name, color, keywords in VISION_TOPICS:
                        if not db.execute("SELECT 1 FROM topics WHERE name=?", (name,)).fetchone():
                            ident = db.execute("INSERT INTO topics(name,color,keywords,exclude,enabled,alert) VALUES (?,?,?,?,1,0)",
                                               (name, color, json.dumps(keywords), "[]")).lastrowid
                            added_topics.append(db.execute("SELECT * FROM topics WHERE id=?", (ident,)).fetchone())
                    if added_topics:
                        for article in db.execute("SELECT id,title,summary,category,venue FROM articles").fetchall():
                            self.match_article(db, article["id"], article["title"] + " " + article["summary"],
                                               added_topics, article["category"], article["venue"])
            self.ensure_search_index(db)
            yield db
            db.commit()
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()

    def ensure_search_index(self, db):
        """Install an external-content trigram index when SQLite supports it."""
        if self.search_index_supported is False:
            return
        if db.execute("SELECT 1 FROM meta WHERE key='search_trigram_v1'").fetchone():
            return
        if not db.in_transaction:
            db.execute("BEGIN IMMEDIATE")
        if db.execute("SELECT 1 FROM meta WHERE key='search_trigram_v1'").fetchone():
            return
        try:
            db.execute("""CREATE VIRTUAL TABLE IF NOT EXISTS news_search USING fts5(
                title, summary, source, content='articles', content_rowid='rowid', tokenize='trigram')""")
        except sqlite3.OperationalError as exc:
            if "no such module" in str(exc) or "no such tokenizer" in str(exc):
                self.search_index_supported = False
                return
            raise
        for statement in (
            """CREATE TRIGGER IF NOT EXISTS news_search_insert AFTER INSERT ON articles BEGIN
                INSERT INTO news_search(rowid,title,summary,source) VALUES(new.rowid,new.title,new.summary,new.source); END""",
            """CREATE TRIGGER IF NOT EXISTS news_search_delete AFTER DELETE ON articles BEGIN
                INSERT INTO news_search(news_search,rowid,title,summary,source)
                VALUES('delete',old.rowid,old.title,old.summary,old.source); END""",
            """CREATE TRIGGER IF NOT EXISTS news_search_update AFTER UPDATE OF title,summary,source ON articles BEGIN
                INSERT INTO news_search(news_search,rowid,title,summary,source)
                VALUES('delete',old.rowid,old.title,old.summary,old.source);
                INSERT INTO news_search(rowid,title,summary,source) VALUES(new.rowid,new.title,new.summary,new.source); END""",
        ):
            db.execute(statement)
        db.execute("INSERT INTO news_search(news_search) VALUES('rebuild')")
        db.execute("INSERT INTO meta VALUES ('search_trigram_v1','1')")

    def rebuild_topics(self, db):
        db.execute("DELETE FROM article_topics")
        topics = list(db.execute("SELECT * FROM topics WHERE enabled=1"))
        for a in db.execute("SELECT id,title,summary,category,venue FROM articles").fetchall():
            self.match_article(db, a["id"], a["title"] + " " + a["summary"], topics, a["category"], a["venue"])

    @staticmethod
    def match_article(db, ident, text, topics, category, venue):
        result = []
        for topic in topics:
            if topic["scope"] not in ("all", category):
                continue
            if topic_matches(text, topic, venue):
                db.execute("INSERT OR IGNORE INTO article_topics VALUES (?,?)", (ident, topic["id"]))
                result.append(topic)
        return result

    def refresh(self, feed_id=None, due_only=False):
        if not self.lock.acquire(blocking=False):
            return False
        try:
            with self.connect() as db:
                feeds = list(db.execute("SELECT * FROM feeds" + (" WHERE id=?" if feed_id else ""),
                                        (feed_id,) if feed_id else ()))
            now = time.time()
            due = [f for f in feeds if not due_only or (f["enabled"] and
                   (not f["last_fetch"] or now - f["last_fetch"] >= f["interval"] * 60))]
            with ThreadPoolExecutor(max_workers=4, thread_name_prefix="rkhs-feed") as pool:
                pending = {pool.submit(timed_fetch, public_fetch, feed["url"]): feed for feed in due}
                for future in as_completed(pending):
                    feed = pending[future]
                    now = time.time()
                    elapsed, response, fetch_error = future.result()
                    try:
                        if fetch_error:
                            raise fetch_error
                        data, _, _, final = response
                        items = parse_feed(data, feed["kind"], final)
                        notifications = []
                        alert_notices = []
                        with self.connect() as db:
                            ensure_alerts(db)
                            topics = list(db.execute("SELECT * FROM topics WHERE enabled=1"))
                            for item in items:
                                ident = hashlib.sha256(item["url"].encode()).hexdigest()[:32]
                                facts = item.get("model_facts")
                                exists = db.execute("SELECT venue FROM articles WHERE id=?", (ident,)).fetchone()
                                if exists:
                                    if facts is not None:
                                        store_model_facts(db, ident, facts)
                                    if feed["kind"] == "hf_models":
                                        db.execute("UPDATE articles SET summary=? WHERE id=? AND summary<>?",
                                                   (item["summary"], ident, item["summary"]))
                                    db.execute("""UPDATE articles SET score=coalesce(?,score),
                                        image_url=CASE WHEN image_url='' THEN ? ELSE image_url END,
                                        venue=CASE WHEN venue='' AND venue_edited=0 THEN ? ELSE venue END,
                                        authors=CASE WHEN authors='' THEN ? ELSE authors END,
                                        date_inferred=?, date_only=CASE WHEN published=? THEN ? ELSE date_only END
                                        WHERE id=?""", (item["score"], item["image_url"], item["venue"] or feed["default_venue"],
                                                          item["authors"], int(item["date_inferred"]), item["published"],
                                                          int(item.get("date_only", False)), ident))
                                    if not exists["venue"]:
                                        updated = db.execute("SELECT title,summary,category,venue FROM articles WHERE id=?", (ident,)).fetchone()
                                        db.execute("DELETE FROM article_topics WHERE article_id=?", (ident,))
                                        self.match_article(db, ident, updated["title"] + " " + updated["summary"], topics,
                                                           updated["category"], updated["venue"])
                                    continue
                                db.execute("""INSERT OR IGNORE INTO articles(id,feed_id,source,title,url,summary,published,score,added,
                                              category,image_url,venue,authors,date_inferred,date_only)
                                              VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                                           (ident, feed["id"], feed["name"], item["title"][:500], item["url"],
                                            item["summary"][:30000], item["published"], item["score"], now, feed["category"],
                                            item["image_url"], item["venue"] or feed["default_venue"], item["authors"], int(item["date_inferred"]), int(item.get("date_only", False))))
                                if facts is not None:
                                    store_model_facts(db, ident, facts)
                                if feed["last_success"]:
                                    alert_notices.extend(record_alerts(db, ident, dict(item, category=feed["category"], source=feed["name"]), facts))
                                matched = self.match_article(db, ident, item["title"] + " " + item["summary"], topics, feed["category"], item["venue"] or feed["default_venue"])
                                if feed["last_success"]:
                                    for topic in matched:
                                        notifications.append(dict(id=ident, title=item["title"], source=feed["name"],
                                                                  url=item["url"], summary=item["summary"][:3000], category=topic["name"], kind=topic["name"],
                                                                  sound=topic["sound"], alert=bool(topic["alert"])))
                            db.execute("UPDATE feeds SET last_fetch=?,last_success=?,error=NULL WHERE id=?", (now, now, feed["id"]))
                            record_health(db, feed["id"], elapsed)
                        if self.on_notice:
                            for key, message, sound, url, topic in alert_notices:
                                try:
                                    self.on_notice(key, message, sound, url, topic)
                                except Exception:
                                    log.exception("Could not deliver advanced alert")
                        if self.on_match:
                            for event in notifications:
                                try:
                                    self.on_match(event)
                                except Exception:
                                    log.exception("Could not deliver news match")
                    except Exception as exc:
                        log.warning("News feed %s failed: %s", feed["name"], exc)
                        with self.connect() as db:
                            db.execute("UPDATE feeds SET last_fetch=?,error=? WHERE id=?", (now, str(exc)[:300], feed["id"]))
                            record_health(db, feed["id"], elapsed, exc)
            self.prune()
            return True
        finally:
            self.lock.release()

    def prune(self):
        with self.connect() as db:
            row = db.execute("SELECT value FROM meta WHERE key='retention_days'").fetchone()
            days = int(row[0]) if row else 0
            if days:
                from_radar = db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='research_watches'").fetchone()
                protected = " AND id NOT IN (SELECT article_id FROM research_watches)" if from_radar else ""
                from_collections = db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='research_collection_items'").fetchone()
                if from_collections:
                    protected += " AND id NOT IN (SELECT ref FROM research_collection_items WHERE kind='article')"
                db.execute("""DELETE FROM articles WHERE added < ? AND saved=0 AND favorite=0 AND note=''
                           AND highlights='[]' AND body='' AND id NOT IN (SELECT article_id FROM collection_items)
                           AND id NOT IN (SELECT article_id FROM reading)""" + protected, (time.time() - days * 86400,))

    def digest(self):
        """Generate a local digest from the last seven days of indexed articles."""
        since = time.time() - 7 * 86400
        with self.connect() as db:
            rows = db.execute("""SELECT title,url,source,score,published FROM articles
                WHERE published>=? AND id IN (SELECT article_id FROM article_topics)
                ORDER BY coalesce(score,-1) DESC,published DESC LIMIT 50""", (since,)).fetchall()
        lines = ["# Weekly news digest", "", "Topic matches from the last seven days.", ""]
        for row in rows:
            title = re.sub(r"[\r\n\[\]\\]", " ", row["title"])
            source = re.sub(r"[\r\n]", " ", row["source"])
            url = row["url"].replace("(", "%28").replace(")", "%29")
            score = f" · {row['score']} votes" if row["score"] is not None else ""
            lines.append(f"- [{title}]({url}) — {source}{score}")
        if not rows:
            lines.append("No matching articles found.")
        return "\n".join(lines) + "\n"

    def start_worker(self):
        if os.environ.get("RKHS_NEWS_WORKER", "1") == "0":
            return
        with self.start_lock:
            if self.worker and self.worker.is_alive():
                return
            def loop():
                while True:
                    try:
                        self.refresh(due_only=True)
                        refresh_due_watches(self, public_fetch)
                        refresh_due_models(self, public_fetch)
                    except Exception:
                        log.exception("News worker failed")
                    self.wake.wait(60)
                    self.wake.clear()
            self.worker = threading.Thread(target=loop, name="rkhs-news", daemon=True)
            self.worker.start()


def text_field(value, label, limit, required=True):
    if not isinstance(value, str) or len(value) > limit or (required and not value.strip()):
        raise ValueError(f"{label} must be {'nonempty ' if required else ''}text of at most {limit} characters.")
    return value.strip()


def terms(value):
    if not isinstance(value, list) or len(value) > 100:
        raise ValueError("Provide up to 100 keywords.")
    return list(dict.fromkeys(text_field(v, "Keyword", 100) for v in value))


def as_bool(value):
    if not isinstance(value, bool):
        raise ValueError("Expected a boolean.")
    return int(value)


def topic_json(row):
    d = dict(row)
    for k in ("keywords", "exclude", "venues"):
        d[k] = json.loads(d[k])
    for k in ("enabled", "alert"):
        d[k] = bool(d[k])
    return d


def article_json(db, row, detail=False, relations=None):
    d = dict(row)
    d["read"] = bool(d.pop("is_read"))
    for k in ("saved", "favorite", "date_only"):
        d[k] = bool(d[k])
    if relations is None:
        d["topic_ids"] = [r[0] for r in db.execute("SELECT topic_id FROM article_topics WHERE article_id=?", (d["id"],))]
        d["collection_ids"] = [r[0] for r in db.execute("SELECT collection_id FROM collection_items WHERE article_id=?", (d["id"],))]
    else:
        d["topic_ids"] = relations[0].get(d["id"], [])
        d["collection_ids"] = relations[1].get(d["id"], [])
    d["cached"] = bool(d.get("cached", d.get("body", "")))
    if detail:
        d["highlights"] = json.loads(d["highlights"])
    else:
        for key in ("body", "note", "highlights"):
            d.pop(key, None)
    return d


class ArticleText(PlainText):
    def __init__(self):
        super().__init__()
        self.depth = 0
        self.scoped = []
        self.fallback = []

    def handle_starttag(self, tag, attrs):
        if tag in ("article", "main"):
            self.depth += 1
        super().handle_starttag(tag, attrs)

    def handle_endtag(self, tag):
        super().handle_endtag(tag)
        if tag in ("article", "main") and self.depth:
            self.depth -= 1

    def handle_data(self, data):
        if not self.skip:
            (self.scoped if self.depth else self.fallback).append(data)

    def content(self):
        return plain(" ".join(self.scoped or self.fallback))


def make_blueprint(news):
    bp = Blueprint("news", __name__, url_prefix="/api/news")

    @bp.errorhandler(ValueError)
    def invalid(exc):
        return jsonify(error=str(exc)), 400

    def body():
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            raise ValueError("Expected a JSON object.")
        return data

    def row_or_404(db, table, ident):
        row = db.execute(f"SELECT * FROM {table} WHERE id=?", (ident,)).fetchone()
        if row is None:
            from flask import abort
            abort(404)
        return row

    @bp.get("")
    def overview():
        with news.connect() as db:
            recent = {r["feed_id"]: (r["total"], r["recent"]) for r in db.execute(
                "SELECT feed_id,count(*) AS total,sum(published>=?) AS recent FROM articles GROUP BY feed_id",
                (time.time() - 7 * 86400,))}
            feeds = [dict(r, enabled=bool(r["enabled"]), total_count=recent.get(r["id"], (0, 0))[0],
                          recent_count=recent.get(r["id"], (0, 0))[1]) for r in db.execute("SELECT * FROM feeds ORDER BY name")]
            topics = [topic_json(r) for r in db.execute("SELECT * FROM topics ORDER BY id")]
            collections = [dict(r) for r in db.execute("""SELECT c.*, count(i.article_id) AS count FROM collections c
                LEFT JOIN collection_items i ON i.collection_id=c.id GROUP BY c.id ORDER BY c.name""")]
            counts = dict(db.execute("""SELECT count(*) AS total, coalesce(sum(is_read=0),0) AS unread,
                coalesce(sum(saved),0) AS saved, coalesce(sum(favorite),0) AS favorites,
                coalesce(sum(body<>''),0) AS cached FROM articles""").fetchone())
            settings = db.execute("SELECT value FROM meta WHERE key='retention_days'").fetchone()
            venues = [r[0] for r in db.execute("SELECT DISTINCT venue FROM articles WHERE category='paper' AND venue<>'' ORDER BY venue")]
            images = db.execute("SELECT value FROM meta WHERE key='show_images'").fetchone()
            return jsonify(feeds=feeds, topics=topics, collections=collections, counts=counts, venues=venues,
                           show_images=not images or images[0] != "0", retention_days=int(settings[0]) if settings else 0)

    @bp.get("/articles")
    def articles():
        q = request.args.get("q", "")[:300].strip()
        view = request.args.get("view", "all")
        conditions, args = [], []
        if view == "unread":
            conditions.append("a.is_read=0")
        elif view == "saved":
            conditions.append("a.saved=1")
        elif view == "favorites":
            conditions.append("a.favorite=1")
        elif view == "offline":
            conditions.append("a.body<>''")
        elif view != "all":
            raise ValueError("Unknown article view.")
        category = request.args.get("category", "all")
        if category not in ("all", "paper", "technology"):
            raise ValueError("Invalid news category.")
        if category != "all":
            conditions.append("a.category=?")
            args.append(category)
        venue = request.args.get("venue", "")
        if venue:
            conditions.append("a.venue=?")
            args.append(venue[:200])
        if request.args.get("since"):
            try:
                since = float(request.args["since"])
                if not 0 <= since <= time.time() + 86400:
                    raise ValueError()
            except ValueError:
                raise ValueError("Invalid start time.")
            conditions.append("a.published>=?")
            args.append(since)
        for key, clause in (("topic", "EXISTS(SELECT 1 FROM article_topics t WHERE t.article_id=a.id AND t.topic_id=?)"),
                            ("feed", "a.feed_id=?"),
                            ("collection", "EXISTS(SELECT 1 FROM collection_items c WHERE c.article_id=a.id AND c.collection_id=?)")):
            if request.args.get(key):
                try:
                    ident = int(request.args[key])
                except ValueError:
                    raise ValueError("Invalid filter.")
                conditions.append(clause)
                args.append(ident)
        try:
            offset = max(0, int(request.args.get("offset", 0)))
        except ValueError:
            raise ValueError("Invalid offset.")
        if request.args.get("days"):
            try:
                days = int(request.args["days"])
                if not 1 <= days <= 3650:
                    raise ValueError()
            except ValueError:
                raise ValueError("Invalid date range.")
            conditions.append("a.published>=?")
            args.append(time.time() - days * 86400)
        order = {"latest": "a.published DESC", "oldest": "a.published ASC",
                 "top": "coalesce(a.score,-1) DESC, a.published DESC"}.get(request.args.get("sort", "latest"))
        if not order:
            raise ValueError("Unknown sort.")
        if request.args.get("sort") == "top":
            conditions.append("a.score IS NOT NULL")
        with news.connect() as db:
            if q:
                indexed = len(q) >= 3 and "\x00" not in q and bool(
                    db.execute("SELECT 1 FROM meta WHERE key='search_trigram_v1'").fetchone())
                if indexed:
                    conditions.append("a.rowid IN (SELECT rowid FROM news_search WHERE news_search MATCH ?)")
                    args.append('"' + q.replace('"', '""') + '"')
                else:
                    conditions.append("(instr(lower(a.title),lower(?)) OR instr(lower(a.summary),lower(?)) OR instr(lower(a.source),lower(?)))")
                    args.extend([q] * 3)
            where = " WHERE " + " AND ".join(conditions) if conditions else ""
            total = db.execute("SELECT count(*) FROM articles a" + where, args).fetchone()[0]
            rows = db.execute("""SELECT a.id,a.feed_id,a.source,a.title,a.url,substr(a.summary,1,600) AS summary,a.published,a.score,
                a.category,a.image_url,a.venue,a.authors,a.date_inferred,a.date_only,a.manual,a.saved,a.favorite,a.is_read,
                (a.body<>'') AS cached FROM articles a""" + where + " ORDER BY " + order + ",a.id LIMIT 40 OFFSET ?", [*args, offset]).fetchall()
            ids = [r["id"] for r in rows]
            relations = ({}, {})
            if ids:
                placeholders = ",".join("?" for _ in ids)
                for table, column, mapping in (("article_topics", "topic_id", relations[0]),
                                               ("collection_items", "collection_id", relations[1])):
                    for ident, value in db.execute(f"SELECT article_id,{column} FROM {table} WHERE article_id IN ({placeholders})", ids):
                        mapping.setdefault(ident, []).append(value)
            return jsonify(items=[article_json(db, r, relations=relations) for r in rows], total=total)

    @bp.post("/links")
    def add_link():
        data = body()
        url = canonical_url(data.get("url"))
        host = urlsplit(url).hostname or ""
        if urlsplit(url).scheme != "https" or not (host == "linkedin.com" or host.endswith(".linkedin.com") or host == "lnkd.in"):
            raise ValueError("Enter an HTTPS LinkedIn post or article link.")
        title = text_field(data.get("title"), "Title", 500)
        summary = text_field(data.get("summary", ""), "Post excerpt", 30000, False)
        author = text_field(data.get("author", ""), "Author", 200, False)
        category = data.get("category", "technology")
        if category not in ("technology", "paper"):
            raise ValueError("Invalid news category.")
        ident = hashlib.sha256(url.encode()).hexdigest()[:32]
        with news.connect() as db:
            if db.execute("SELECT 1 FROM articles WHERE id=?", (ident,)).fetchone():
                raise ValueError("This link is already in your News library.")
            now = time.time()
            db.execute("""INSERT INTO articles(id,source,title,url,summary,published,added,category,authors,manual,date_inferred,saved)
                VALUES (?,'LinkedIn',?,?,?,?,?,?,?,1,1,1)""", (ident, title, url, summary, now, now, category, author))
            topics = list(db.execute("SELECT * FROM topics WHERE enabled=1"))
            news.match_article(db, ident, title + " " + summary, topics, category, "")
            return jsonify(article=article_json(db, row_or_404(db, "articles", ident), True)), 201

    @bp.delete("/links/<ident>")
    def delete_link(ident):
        with news.connect() as db:
            row = row_or_404(db, "articles", ident)
            if not row["manual"]:
                raise ValueError("Only manually added links can be removed here.")
            db.execute("DELETE FROM articles WHERE id=?", (ident,))
            return jsonify(ok=True)

    @bp.get("/articles/<ident>")
    def get_article(ident):
        with news.connect() as db:
            return jsonify(article=article_json(db, row_or_404(db, "articles", ident), True))

    @bp.patch("/articles/<ident>")
    def update_article(ident):
        data = body()
        updates = {}
        for key in ("saved", "favorite", "read"):
            if key in data:
                updates["is_read" if key == "read" else key] = as_bool(data[key])
        if "venue" in data:
            updates["venue"] = text_field(data["venue"], "Journal or venue", 200, False)
            updates["venue_edited"] = 1
        if "note" in data:
            updates["note"] = text_field(data["note"], "Note", 30000, False)
        if "highlights" in data:
            value = data["highlights"]
            if not isinstance(value, list) or len(value) > 200:
                raise ValueError("Provide up to 200 highlights.")
            clean = []
            for h in value:
                if not isinstance(h, dict) or h.get("color") not in ("yellow", "green", "blue", "pink"):
                    raise ValueError("Invalid highlight.")
                start, end = h.get("start"), h.get("end")
                if type(start) is not int or type(end) is not int or not 0 <= start < end <= 100000:
                    raise ValueError("Invalid highlight range.")
                clean.append(dict(start=start, end=end, color=h["color"], comment=text_field(h.get("comment", ""), "Comment", 2000, False)))
            updates["highlights"] = json.dumps(clean)
        with news.connect() as db:
            row = row_or_404(db, "articles", ident)
            if "highlights" in updates:
                content = row["body"] or row["summary"]
                highlights = sorted(json.loads(updates["highlights"]), key=lambda h: h["start"])
                if any(h["end"] > len(content) for h in highlights):
                    raise ValueError("Highlight extends beyond the article.")
                if any(a["end"] > b["start"] for a, b in zip(highlights, highlights[1:])):
                    raise ValueError("Highlights cannot overlap.")
            if updates:
                db.execute("UPDATE articles SET " + ",".join(k + "=?" for k in updates) + " WHERE id=?", [*updates.values(), ident])
            if "venue" in updates:
                current = row_or_404(db, "articles", ident)
                db.execute("DELETE FROM article_topics WHERE article_id=?", (ident,))
                topics = list(db.execute("SELECT * FROM topics WHERE enabled=1"))
                news.match_article(db, ident, current["title"] + " " + current["summary"], topics, current["category"], current["venue"])
            return jsonify(article=article_json(db, row_or_404(db, "articles", ident), True))

    @bp.get("/articles/<ident>/image")
    def article_image(ident):
        with news.connect() as db:
            row = row_or_404(db, "articles", ident)
            if row["manual"]:
                return jsonify(error="No image is fetched for manually added links."), 404
            enabled = db.execute("SELECT value FROM meta WHERE key='show_images'").fetchone()
            if enabled and enabled[0] == "0":
                return jsonify(error="Images are disabled."), 404
            url, page = row["image_url"], row["url"] if row["category"] == "technology" else ""
            cached = db.execute("SELECT * FROM news_images WHERE article_id=?", (ident,)).fetchone()
            if cached and cached["data"]:
                return Response(cached["data"], mimetype=cached["mime"], headers={
                    "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff"})
            if (not url and not page) or (cached and time.time() - cached["attempted"] < 3600):
                return jsonify(error="Image unavailable."), 404
        try:
            with news.image_slots:
                if not url:
                    html, content_type, _, final = public_fetch(page)
                    if "html" not in content_type.lower():
                        raise ValueError("No article page.")
                    parser = PageImage()
                    parser.feed(html.decode("utf-8", errors="replace"))
                    url = next((u for candidate in parser.candidates if (u := image_link(candidate, final))), "")
                    if not url:
                        raise ValueError("No publisher image.")
                data, _, control, _ = public_fetch(url)
                mime = image_mime(data)
            if "no-store" not in control.lower():
                with news.connect() as db:
                    db.execute("UPDATE articles SET image_url=? WHERE id=? AND image_url=''", (url, ident))
                    db.execute("INSERT OR REPLACE INTO news_images VALUES (?,?,?,?)", (ident, mime, data, time.time()))
            return Response(data, mimetype=mime, headers={"Cache-Control": "private, max-age=86400",
                                                          "X-Content-Type-Options": "nosniff"})
        except (OSError, ValueError, TimeoutError, http.client.HTTPException):
            with news.connect() as db:
                db.execute("INSERT OR REPLACE INTO news_images VALUES (?,NULL,NULL,?)", (ident, time.time()))
            return jsonify(error="Image unavailable."), 404

    @bp.post("/articles/<ident>/cache")
    def cache_article(ident):
        with news.connect() as db:
            row = row_or_404(db, "articles", ident)
            url = row["url"]
            if row["manual"]:
                raise ValueError("Manually added links are not fetched. Paste the excerpt when adding the link.")
            if row["body"]:
                return jsonify(article=article_json(db, row, True))
            if json.loads(row["highlights"]):
                raise ValueError("Remove summary highlights before caching the full article.")
        try:
            data, content_type, cache_control, _ = public_fetch(url)
            if "no-store" in cache_control.lower():
                raise ValueError("This publisher does not permit offline storage.")
            if "html" not in content_type.lower():
                raise ValueError("This link does not return an HTML article.")
            parser = ArticleText()
            parser.feed(data.decode("utf-8", errors="replace"))
            content = parser.content()
            if len(content) < 100:
                raise ValueError("No readable article text was found. Open the publisher's page instead.")
        except (OSError, ValueError, TimeoutError) as exc:
            raise ValueError("Could not cache article: " + str(exc)) from exc
        with news.connect() as db:
            current = row_or_404(db, "articles", ident)
            if json.loads(current["highlights"]):
                raise ValueError("Remove summary highlights before caching the full article.")
            db.execute("UPDATE articles SET body=? WHERE id=? AND body=''", (content, ident))
            return jsonify(article=article_json(db, row_or_404(db, "articles", ident), True))

    @bp.route("/feeds", methods=["POST"])
    @bp.route("/feeds/<int:ident>", methods=["PUT", "DELETE"])
    def feed(ident=None):
        with news.connect() as db:
            old_feed = row_or_404(db, "feeds", ident) if ident is not None else None
            if request.method == "DELETE":
                db.execute("DELETE FROM feeds WHERE id=?", (ident,))
                return jsonify(ok=True)
            data = body()
            name = text_field(data.get("name"), "Feed name", 150)
            url = canonical_url(data.get("url"))
            kind = data.get("kind", "rss")
            if kind not in ("rss", "hf_papers", "hf_models"):
                raise ValueError("Unsupported feed type.")
            if kind == "hf_papers" and url != "https://huggingface.co/api/daily_papers":
                raise ValueError("Daily Papers requires the Hugging Face API URL.")
            if kind == "hf_models" and not valid_model_feed(url):
                raise ValueError("Model feeds require a Hugging Face models API URL with an author, search or pipeline_tag.")
            category = data.get("category", "paper" if kind == "hf_papers" or "arxiv.org/" in url else "technology")
            if category not in ("paper", "technology"):
                raise ValueError("Invalid news category.")
            default_venue = text_field(data.get("default_venue", ""), "Default venue", 200, False)
            enabled = as_bool(data.get("enabled", True))
            interval = data.get("interval", 60)
            if type(interval) is not int or not 15 <= interval <= 10080:
                raise ValueError("Refresh interval must be 15 to 10080 minutes.")
            try:
                if ident is None:
                    ident = db.execute("INSERT INTO feeds(name,url,kind,enabled,interval,category,default_venue) VALUES (?,?,?,?,?,?,?)",
                                       (name, url, kind, enabled, interval, category, default_venue)).lastrowid
                else:
                    db.execute("""UPDATE feeds SET name=?,url=?,kind=?,enabled=?,interval=?,category=?,default_venue=?,
                               last_fetch=CASE WHEN url<>? THEN NULL ELSE last_fetch END,
                               last_success=CASE WHEN url<>? THEN NULL ELSE last_success END,error=NULL WHERE id=?""",
                               (name, url, kind, enabled, interval, category, default_venue, url, url, ident))
                    db.execute("""UPDATE articles SET venue=? WHERE feed_id=? AND venue_edited=0 AND
                        (venue='' OR venue=?)""", (default_venue, ident, old_feed["default_venue"]))
                    db.execute("UPDATE articles SET category=? WHERE feed_id=?", (category, ident))
                    news.rebuild_topics(db)
            except sqlite3.IntegrityError:
                raise ValueError("This feed URL is already subscribed.")
        news.wake.set()
        return jsonify(id=ident)

    @bp.post("/refresh")
    @bp.post("/feeds/<int:ident>/refresh")
    def refresh(ident=None):
        if ident is not None:
            with news.connect() as db:
                row_or_404(db, "feeds", ident)
        if news.lock.locked():
            return jsonify(queued=False, message="A refresh is already running."), 202
        threading.Thread(target=news.refresh, args=(ident,), daemon=True, name="rkhs-news-refresh").start()
        return jsonify(queued=True), 202

    @bp.get("/topics")
    def list_topics():
        with news.connect() as db:
            return jsonify(topics=[topic_json(r) for r in db.execute("SELECT * FROM topics ORDER BY name")])

    @bp.route("/topics", methods=["POST"])
    @bp.route("/topics/<int:ident>", methods=["PUT", "DELETE"])
    def topic(ident=None):
        with news.connect() as db:
            if ident is not None:
                row_or_404(db, "topics", ident)
            if request.method == "DELETE":
                db.execute("DELETE FROM topics WHERE id=?", (ident,))
                return jsonify(ok=True)
            data = body()
            name = text_field(data.get("name"), "Topic name", 100)
            color = data.get("color", "#6366f1")
            if not isinstance(color, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", color):
                raise ValueError("Invalid color.")
            keywords, exclude = terms(data.get("keywords", [])), terms(data.get("exclude", []))
            venues = terms(data.get("venues", []))
            description = text_field(data.get("description", ""), "Interest description", 2000, False)
            scope, mode = data.get("scope", "all"), data.get("match_mode", "any")
            if scope not in ("all", "paper", "technology") or mode not in ("any", "all"):
                raise ValueError("Invalid topic scope or match mode.")
            if not keywords and not description and not venues:
                raise ValueError("Add a keyword, an interest description or a venue.")
            sound = data.get("sound", "chime")
            if sound not in NOTIFICATION_SOUNDS:
                raise ValueError("Invalid notification sound.")
            values = (name, color, json.dumps(keywords), json.dumps(exclude),
                      as_bool(data.get("enabled", True)), as_bool(data.get("alert", False)), scope, description, mode, json.dumps(venues), sound)
            if ident is None:
                ident = db.execute("INSERT INTO topics(name,color,keywords,exclude,enabled,alert,scope,description,match_mode,venues,sound) VALUES (?,?,?,?,?,?,?,?,?,?,?)", values).lastrowid
            else:
                db.execute("UPDATE topics SET name=?,color=?,keywords=?,exclude=?,enabled=?,alert=?,scope=?,description=?,match_mode=?,venues=?,sound=? WHERE id=?", (*values, ident))
            news.rebuild_topics(db)
        return jsonify(id=ident)

    @bp.route("/collections", methods=["POST"])
    @bp.route("/collections/<int:ident>", methods=["PUT", "DELETE"])
    def collection(ident=None):
        with news.connect() as db:
            if ident is not None:
                row_or_404(db, "collections", ident)
            if request.method == "DELETE":
                db.execute("DELETE FROM collections WHERE id=?", (ident,))
                return jsonify(ok=True)
            name = text_field(body().get("name"), "Collection name", 100)
            try:
                if ident is None:
                    ident = db.execute("INSERT INTO collections(name) VALUES (?)", (name,)).lastrowid
                else:
                    db.execute("UPDATE collections SET name=? WHERE id=?", (name, ident))
            except sqlite3.IntegrityError:
                raise ValueError("A collection with this name already exists.")
            return jsonify(id=ident)

    @bp.put("/collections/<int:ident>/articles/<article_id>")
    @bp.delete("/collections/<int:ident>/articles/<article_id>")
    def membership(ident, article_id):
        with news.connect() as db:
            row_or_404(db, "collections", ident)
            row_or_404(db, "articles", article_id)
            if request.method == "PUT":
                db.execute("INSERT OR IGNORE INTO collection_items VALUES (?,?)", (ident, article_id))
            else:
                db.execute("DELETE FROM collection_items WHERE collection_id=? AND article_id=?", (ident, article_id))
        return jsonify(ok=True)

    @bp.post("/reading")
    def reading():
        data = body()
        seconds = data.get("seconds")
        if type(seconds) is not int or not 1 <= seconds <= 300:
            raise ValueError("Reading duration must be 1 to 300 seconds.")
        with news.connect() as db:
            row_or_404(db, "articles", data.get("article_id"))
            db.execute("INSERT INTO reading(article_id,started,seconds) VALUES (?,?,?)",
                       (data["article_id"], time.time() - seconds, seconds))
        return jsonify(ok=True)

    @bp.get("/stats")
    def stats():
        try:
            zone = ZoneInfo(request.args.get("timezone", "UTC"))
        except (ZoneInfoNotFoundError, ValueError):
            raise ValueError("Unknown timezone.")
        daily = {}
        with news.connect() as db:
            for row in db.execute("SELECT started,seconds FROM reading ORDER BY started"):
                day = datetime.fromtimestamp(row["started"], zone).date().isoformat()
                daily[day] = daily.get(day, 0) + row["seconds"]
            sources = [dict(r) for r in db.execute("SELECT source, count(*) AS count FROM articles WHERE is_read=1 GROUP BY source ORDER BY count DESC LIMIT 10")]
            return jsonify(daily=daily, sources=sources)

    @bp.put("/settings")
    def settings():
        data = body()
        days = data.get("retention_days")
        if days is not None and (type(days) is not int or not 0 <= days <= 3650):
            raise ValueError("Retention must be 0 to 3650 days.")
        images = as_bool(data["show_images"]) if "show_images" in data else None
        with news.connect() as db:
            if days is not None:
                db.execute("INSERT OR REPLACE INTO meta VALUES ('retention_days',?)", (str(days),))
            if images is not None:
                db.execute("INSERT OR REPLACE INTO meta VALUES ('show_images',?)", (str(images),))
        return jsonify(ok=True)

    @bp.get("/subscriptions.opml")
    def export_opml():
        root = ET.Element("opml", version="2.0")
        ET.SubElement(ET.SubElement(root, "head"), "title").text = "RKHS News subscriptions"
        out = ET.SubElement(root, "body")
        with news.connect() as db:
            for row in db.execute("SELECT name,url FROM feeds WHERE kind='rss' ORDER BY name"):
                ET.SubElement(out, "outline", text=row["name"], title=row["name"], type="rss", xmlUrl=row["url"])
        return Response(ET.tostring(root, encoding="utf-8", xml_declaration=True), mimetype="text/x-opml",
                        headers={"Content-Disposition": 'attachment; filename="rkhs-news.opml"'})

    @bp.post("/subscriptions.opml")
    def import_opml():
        value = text_field(body().get("opml"), "OPML", 1000000)
        try:
            root = safe_xml(value.encode())
        except ET.ParseError:
            raise ValueError("Invalid OPML XML.")
        if local(root.tag) != "opml":
            raise ValueError("Expected an OPML document.")
        entries = []
        for node in root.iter():
            if node.get("xmlUrl"):
                url = canonical_url(node.get("xmlUrl"))
                name = text_field(node.get("title") or node.get("text") or url, "Feed name", 150)
                entries.append((name, url))
                if len(entries) > 500:
                    raise ValueError("OPML contains more than 500 feeds.")
        count = 0
        with news.connect() as db:
            for name, url in entries:
                category = "paper" if "arxiv.org/" in url else "technology"
                count += db.execute("INSERT OR IGNORE INTO feeds(name,url,kind,enabled,interval,category) VALUES (?,?,'rss',1,60,?)",
                                    (name, url, category)).rowcount
        news.wake.set()
        return jsonify(imported=count)

    register_collections(bp, news, canonical_url, text_field)
    register_experiments(bp, news, canonical_url, text_field)
    register_model_updates(bp, news, public_fetch)
    register_alerts(bp, news)
    register_health(bp, news)
    register_trends(bp, news)
    register_network(bp, news, public_fetch)
    register_models(bp, news, public_fetch)
    register_radar(bp, news, public_fetch)
    return bp
