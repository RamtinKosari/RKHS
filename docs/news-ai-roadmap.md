# News AI roadmap

These are proposed optional modules. The current News alerts, model watches,
Research Radar and paper links use deterministic matching and public metadata.
They do not require an AI model or send private reading activity to a model API.

## Goals and constraints

Focus on useful discovery for local and low-spec models, speech recognition and
synthesis, computer vision, tool calling, astrophysics, space exploration and
Minecraft. Support English, Persian and German where practical. Keep the existing
feed reader and alerts usable with AI disabled. Local inference should be opt-in,
with explicit model downloads, clear storage estimates and a way to remove models.
Never execute code or follow instructions found in articles or model cards.

## Phase 1 — Evaluation and local runtime

- [ ] Define a small labeled evaluation set of relevant and irrelevant articles,
  model cards and cross-language queries from the existing News library.
- [ ] Compare compact multilingual embedding models, including multilingual
  MiniLM and multilingual E5 variants. Check licenses, CPU speed, memory,
  retrieval quality and model-specific input requirements.
- [ ] Measure cold start, indexing throughput, query latency and disk use on the
  host. Publish measured results and select a default only after evaluation.
- [ ] Design an optional local inference adapter with bounded batches,
  cancellation, timeouts, versioned model settings and graceful failure.
- [ ] Decide whether existing dependencies suffice or an isolated optional
  runtime is needed. Keep model assets outside the repository.

## Phase 2 — Semantic search

- [ ] Index article titles and summaries locally with versioned embeddings.
- [ ] Add meaning-based search alongside keyword search and explain which
  fields matched. Preserve filters for sources, dates and categories.
- [ ] Add incremental indexing, progress, rebuild and removal controls.
- [ ] Evaluate retrieval against the labeled set and test Persian and German
  queries, empty results and offline operation.

## Phase 3 — Related stories and paper clusters

- [ ] Suggest groups of related coverage using embeddings plus date and
  source constraints. Let the reader merge, split or dismiss suggestions.
- [ ] Show the original links and publication timestamps for each cluster.
- [ ] Keep paper citation links separate from semantic similarity and explain
  that similar papers may disagree.
- [ ] Test duplicate stories, distinct model versions and false merges.

## Phase 4 — Personalized ranking and smarter alerts

- [ ] Offer opt-in ranking based on explicit interests and saved or dismissed
  items. Show why an item was suggested and allow resetting the profile.
- [ ] Add semantic conditions to Advanced Alerts with an explicit threshold,
  preview and a keyword-only fallback.
- [ ] Evaluate precision and recall before enabling notifications. Limit repeated
  alerts for the same story and retain the user's chosen sound.
- [ ] Add controls to pause learning and delete local preference data.

## Phase 5 — Research summaries and briefings

- [ ] Evaluate small local instruction models on the host for factual accuracy,
  latency, memory and multilingual output before offering one.
- [ ] Generate optional short summaries with links to the source passages.
  Label generated text and surface uncertainty or missing full text.
- [ ] Add a daily or weekly briefing with topic filters and source citations.
  Require explicit scheduling and keep the original articles accessible.
- [ ] Treat article content as untrusted input. Test prompt injection,
  hallucinated citations, unavailable sources and inference failures.

## Release checks

- [ ] Verify all features work with AI disabled and without network access after
  any explicitly approved model download.
- [ ] Test resource limits, concurrent requests, restart recovery, model changes
  and removal of cached embeddings.
- [ ] Document model licenses, hardware measurements, privacy behavior and
  configuration. Release each usable phase with focused tests and notes.
