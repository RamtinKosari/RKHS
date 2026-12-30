# Bookshelf PDF research tools

Open a PDF in Bookshelf to use the reader. The toolbar includes browser fullscreen, zoom, fit width, page navigation, notes, article review and translation. Select text on one page to highlight it in one of four colors, add a comment or translate it. Notes also support comments attached to a page without selecting text. Use the notes panel to jump to a page, edit a comment or color, or delete an annotation.

The review panel stores a citation, summary, findings, limitations and questions. Save the review explicitly. Annotations and reviews are stored in the server's `.bookshelf_state.json` alongside reading state. Moving a book through Bookshelf moves its state. Back up this file with the library. Highlights are overlays in RKHS and do not modify the PDF or appear in an external PDF reader.

Text selection requires a PDF text layer. Scanned pages need OCR from another tool first. Selection across pages is not supported. The reader uses the first page's dimensions for virtual scrolling, so documents with mixed page sizes can have less precise navigation.

## Optional offline translation

Translation is disabled until the server has Argos Translate and at least one language direction installed. The browser sends the selected text to the RKHS server. Inference uses the installed Argos model files and CTranslate2 locally. The server does not download models on demand. Initial installation and model downloads require internet access or files transferred from another machine.

Install into the same Python environment and OS account that runs the backend. From the repository root, for example

```bash
python -m pip install -r Backend/requirements-translation.txt
python -m pip install --no-deps argostranslate==1.11.0
python Backend/install_translation_model.py --download en es
python Backend/install_translation_model.py --download es en
```

These example directions translate English and Spanish. Check the [Argos package index](https://www.argosopentech.com/) for available directions. Install the reverse direction separately if needed. The lightweight installation uses Argos package metadata and tokenizers without installing its unrelated PyTorch and sentence-splitting dependencies.

For an air-gapped server, transfer trusted `.argosmodel` files and run

```bash
python Backend/install_translation_model.py --file /path/to/translate-en_es.argosmodel
```

The download command accesses the Argos index and stores the downloaded archive in the Argos cache. The file command works offline and refuses to overwrite an existing model. Open a PDF, select text and choose Translate. The language list shows the available directions, including paths through an intermediate language.

## Model choices and performance

| Option | Trade-offs |
| --- | --- |
| [Argos Translate](https://pypi.org/project/argostranslate/) with [CTranslate2](https://opennmt.net/CTranslate2/) | Integrated here. Language-specific models run on CPU and can use compatible CUDA hardware. Direct pairs generally avoid the extra latency and quality loss of pivoting. First use loads the model into memory. |
| [Marian](https://huggingface.co/docs/transformers/model_doc/marian) | An alternative family of translation models. Quality and memory depend on the pair and runtime. It would require a separate integration and model management. |
| [NLLB distilled 600M](https://huggingface.co/facebook/nllb-200-distilled-600M) | Broad multilingual coverage, with greater model and compute requirements. The model card lists a noncommercial license. It is not integrated here. |

Actual latency depends on the language pair, sentence length, CPU, available memory and whether a model is already loaded. The server serializes translation requests and caches up to two model instances. Start with a direct pair and compare warm and cold requests on your hardware. Optional environment settings include `ARGOS_DEVICE_TYPE` (default `cpu`), `ARGOS_COMPUTE_TYPE` (default `auto`) and `ARGOS_INTRA_THREADS` (default `0`). Supported compute types depend on the device and CTranslate2 build. See the [CTranslate2 performance guide](https://opennmt.net/CTranslate2/performance.html).

In a local smoke test on an AMD Ryzen 7 8845HS, the English-to-Spanish model occupied about 92 MB on disk. A short sentence took about 0.22 seconds on first use and 0.04 seconds when warm. These are sample measurements, not guaranteed performance.

Machine translation can misread technical terminology, equations and citations. Verify important passages against the original. No OCR, automatic translation of entire PDFs or external translation service is enabled.
