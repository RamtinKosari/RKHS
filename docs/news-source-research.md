# Vision and local model news sources

## Feed coverage sample

On January 1, 2027, we inspected the public RSS and Atom responses available to the RKHS fetcher. We counted entries dated within the preceding 30 days whose titles or summaries contained terms such as OCR, YOLO, pose estimation, segmentation, object detection, vision, function calling, tool calling, local LLM, Qwen, Gemma, GGUF, DETR or PaddleOCR. The table shows matching entries over dated entries in the sample. This is a narrow keyword sample, not a measure of total coverage or editorial quality. Feed lengths differ, entries can overlap across sources, and publishers may omit older articles.

| Source | Matches / recent entries | Useful for |
| --- | ---: | --- |
| [Roboflow](https://blog.roboflow.com/rss/) | 26 / 50 | Detection, segmentation and applied vision |
| [Simon Willison](https://simonwillison.net/atom/everything/) | 3 / 30 | LLM tools and practical local workflows |
| [TestingCatalog](https://www.testingcatalog.com/rss/) | 3 / 95 | Product and model announcements |
| [Hugging Face Blog](https://huggingface.co/blog/feed.xml) | 2 / 25 | Model and library releases |
| [MarkTechPost](https://www.marktechpost.com/feed/) | 2 / 10 | Research and model announcements |
| [Ahead of AI](https://magazine.sebastianraschka.com/feed) | 2 / 5 | Technical model explanations |
| [Latent Space](https://www.latent.space/feed) | 1 / 20 | AI engineering |
| [Interconnects](https://interconnects.ai/feed) | 1 / 7 | Open model research |
| [Mistral AI](https://mistral.ai/news/rss) | 0 / 3 | First-party model announcements |

The official [Google AI](https://blog.google/technology/ai/rss/) and [NVIDIA Developer](https://developer.nvidia.com/blog/feed/) feeds and [AMD ROCm](https://rocm.blogs.amd.com/blog/atom.xml) are also useful for first-party announcements. They cover much more than the selected topics. Use the existing topic filters to narrow them down.

For running models locally, the [llama.cpp](https://github.com/ggml-org/llama.cpp/releases.atom), [Ollama](https://github.com/ollama/ollama/releases.atom) and [vLLM](https://github.com/vllm-project/vllm/releases.atom) release feeds provide direct software updates. The sampled feeds had 9/10, 5/10 and 3/8 keyword matches respectively. Release notes are technical and can be noisy. [Ultralytics](https://github.com/ultralytics/ultralytics/releases.atom) and [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR/releases.atom) releases cover vision and OCR tooling. Research feeds include [arXiv computer vision](https://rss.arxiv.org/rss/cs.CV) and [arXiv AI](https://rss.arxiv.org/rss/cs.AI). They contain many papers outside the selected topics.

## Model cards and access

Examples worth exploring include [PaddleOCR](https://huggingface.co/PaddlePaddle/PP-OCRv6_medium_rec_safetensors) for OCR, [RF-DETR segmentation](https://huggingface.co/Roboflow/rf-detr-segmentation) for segmentation, [Sapiens](https://huggingface.co/facebook/sapiens) for pose and segmentation, [xLAM](https://huggingface.co/Salesforce/xLAM-2-3b-fc-r) for function calling, and [FunctionGemma](https://huggingface.co/google/functiongemma-270m-it) for lightweight function calling. [GPT-OSS 20B](https://huggingface.co/openai/gpt-oss-20b) is an OpenAI open-weight model with function calling support. [AMD-Llama-135m](https://huggingface.co/amd/AMD-Llama-135m) is a small draft model for speculative decoding.

Licenses vary. FunctionGemma requires accepting Google’s terms, and Sapiens has noncommercial terms. Check the original model card, hardware requirements and runtime support before downloading. RKHS indexes public card metadata and does not download weights or accept terms. Gated cards are labeled in their summaries. Model listings include community uploads and do not imply a quality endorsement.

The RKHS fetcher could not reach the Hugging Face API in the development environment because its DNS resolved to a private address. The public-address guard intentionally blocks that route. Model API parsing and subscriptions were tested with fixtures. The API needs a publicly reachable endpoint on the RKHS server to sync successfully.
