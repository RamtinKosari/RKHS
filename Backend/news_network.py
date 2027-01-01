"""Explore a bounded citation neighborhood from OpenAlex."""
import json
import re
import time
from urllib.parse import urlsplit

from flask import jsonify, request

if __package__:
    from .news_radar import compact_work, normalized_title, openalex_get, work_id
else:
    from news_radar import compact_work, normalized_title, openalex_get, work_id


def ensure_network(db):
    db.execute("""CREATE TABLE IF NOT EXISTS paper_network_cache(
        work_id TEXT PRIMARY KEY, graph TEXT NOT NULL, fetched REAL NOT NULL)""")


def resolve_paper(news, fetch, ident):
    with news.connect() as db:
        row = db.execute("SELECT title,category FROM articles WHERE id=?", (ident,)).fetchone()
        if not row or row["category"] != "paper":
            raise ValueError("Choose a paper in News.")
        title = row["title"]
    results = openalex_get("works", {"search": title, "per_page": 10}, fetch).get("results", [])
    matches = [work_id(r.get("id")) for r in results if normalized_title(r.get("display_name") or r.get("title")) ==
               normalized_title(title) and work_id(r.get("id"))]
    if len(set(matches)) != 1:
        raise ValueError("Could not uniquely match this paper in OpenAlex.")
    return matches[0]


def paper_link(value):
    if not isinstance(value, str) or len(value) > 2048:
        return ""
    try:
        url = urlsplit(value)
        if url.scheme in ("https", "http") and url.hostname and not url.username and not url.password:
            return value
    except ValueError:
        pass
    return ""


def network_node(row):
    node = compact_work(row)
    if not node:
        return None
    primary = row.get("primary_location") or {}
    best = row.get("best_oa_location") or {}
    if not isinstance(primary, dict):
        primary = {}
    if not isinstance(best, dict):
        best = {}
    node["paper_url"] = (paper_link(primary.get("landing_page_url")) or paper_link(node["doi"]) or node["url"])
    node["pdf_url"] = paper_link(best.get("pdf_url"))
    return node


def build_network(news, fetch, wid, force=False):
    if not isinstance(wid, str) or not re.fullmatch(r"W[0-9]+", wid):
        raise ValueError("Invalid OpenAlex work ID.")
    with news.connect() as db:
        ensure_network(db)
        cached = db.execute("SELECT graph,fetched FROM paper_network_cache WHERE work_id=?", (wid,)).fetchone()
        if cached and not force and time.time() - cached["fetched"] < 86400:
            graph = json.loads(cached["graph"])
            if graph.get("version") == 2:
                return graph
    center = openalex_get("works/" + wid, {}, fetch)
    if work_id(center.get("id")) != wid:
        raise ValueError("OpenAlex returned a different work.")
    refs = list(dict.fromkeys(work_id(x) for x in (center.get("referenced_works") or []) if work_id(x)))[:8]
    references = openalex_get("works", {"filter": "openalex:" + "|".join(refs), "per_page": 8}, fetch).get("results", []) if refs else []
    citing = openalex_get("works", {"filter": "cites:" + wid, "sort": "publication_date:desc", "per_page": 8}, fetch).get("results", [])
    rows = [center] + references + citing
    nodes = {}
    for row in rows:
        item = network_node(row)
        if item:
            nodes[item["id"]] = item
    edges = []
    for row in rows:
        origin = work_id(row.get("id"))
        for ref in row.get("referenced_works") or []:
            target = work_id(ref)
            if origin in nodes and target in nodes and origin != target:
                edge = [origin, target]
                if edge not in edges:
                    edges.append(edge)
    # The citing query itself establishes these relationships even if references are omitted.
    for row in citing:
        origin = work_id(row.get("id"))
        if origin in nodes and [origin, wid] not in edges:
            edges.append([origin, wid])
    graph = dict(version=2, center=wid, nodes=list(nodes.values()), edges=edges,
                 references=[x for x in refs if x in nodes],
                 citing=list(dict.fromkeys(work_id(r.get("id")) for r in citing if work_id(r.get("id")) in nodes)))
    with news.connect() as db:
        ensure_network(db)
        db.execute("INSERT OR REPLACE INTO paper_network_cache VALUES (?,?,?)", (wid, json.dumps(graph), time.time()))
    return graph


def register_network(bp, news, fetch):
    @bp.post("/network")
    def network():
        data = request.get_json(silent=True) or {}
        wid = data.get("work_id")
        if not wid:
            ident = data.get("article_id")
            if not isinstance(ident, str):
                raise ValueError("Choose a paper.")
            wid = resolve_paper(news, fetch, ident)
        return jsonify(graph=build_network(news, fetch, wid, data.get("force") is True))
