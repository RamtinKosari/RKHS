import json
import tempfile
import unittest
from pathlib import Path
from Backend.news import News
from Backend.news_network import build_network, resolve_paper, network_node, paper_link


class NetworkTests(unittest.TestCase):
    def test_graph_and_cache(self):
        with tempfile.TemporaryDirectory() as temp:
            news = News(Path(temp) / "news.db")
            with news.connect() as db:
                db.execute("""INSERT INTO articles(id,source,title,url,summary,published,added,category)
                    VALUES ('p','Test','Center','https://example.org/p','',1,1,'paper')""")
            calls = []
            center = {"id": "https://openalex.org/W1", "display_name": "Center",
                      "referenced_works": ["https://openalex.org/W2"]}
            def fetch(url):
                calls.append(url)
                if "/works/W1" in url:
                    data = center
                elif "cites" in url:
                    data = {"results": [{"id": "https://openalex.org/W3", "display_name": "Citing"}]}
                elif "openalex%3A" in url:
                    data = {"results": [{"id": "https://openalex.org/W2", "display_name": "Reference"}]}
                else:
                    data = {"results": [center]}
                return json.dumps(data).encode(), "application/json", "", url
            self.assertEqual(resolve_paper(news, fetch, "p"), "W1")
            graph = build_network(news, fetch, "W1")
            self.assertEqual(graph["references"], ["W2"])
            self.assertEqual(graph["citing"], ["W3"])
            self.assertIn(["W1", "W2"], graph["edges"])
            self.assertIn(["W3", "W1"], graph["edges"])
            count = len(calls)
            self.assertEqual(build_network(news, fetch, "W1"), graph)
            self.assertEqual(len(calls), count)
            with self.assertRaises(ValueError):
                build_network(news, fetch, "../../bad")

    def test_paper_links(self):
        node = network_node({"id": "https://openalex.org/W1", "display_name": "Paper",
                             "doi": "https://doi.org/10.1234/example",
                             "primary_location": {"landing_page_url": "javascript:alert(1)"},
                             "best_oa_location": {"pdf_url": "https://example.org/paper.pdf"}})
        self.assertEqual(node["paper_url"], "https://doi.org/10.1234/example")
        self.assertEqual(node["pdf_url"], "https://example.org/paper.pdf")
        self.assertEqual(paper_link("https://user:pass@example.org"), "")
