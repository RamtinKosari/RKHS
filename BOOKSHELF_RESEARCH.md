# Bookshelf PDF research tools

Open a PDF in Bookshelf to use the reader. The toolbar includes browser fullscreen, zoom, fit width, page navigation, notes, article review and translation. Select text on one page to show a popup above the cursor. Choose a color to save the highlight immediately, or use the comment or translate button. Notes also support comments attached to a page without selecting text. Use the notes panel to jump to a page, edit a comment or color, or delete an annotation.

The review panel stores a citation, summary, findings, limitations and questions. Save the review explicitly. Annotations and reviews are stored in the server's `.bookshelf_state.json` alongside reading state. Moving a book through Bookshelf moves its state. Back up this file with the library. Highlights are overlays in RKHS and do not modify the PDF or appear in an external PDF reader.

Text selection requires a PDF text layer. Scanned pages need OCR from another tool first. Selection across pages is not supported. The reader uses the first page's dimensions for virtual scrolling, so documents with mixed page sizes can have less precise navigation.

## Annotations, shelves and reading time

Use the reader's undo and redo buttons or Ctrl/Command+Z and Ctrl/Command+Shift+Z to reverse annotation creation, edits and deletion. Ctrl+Y also redoes an action. Each PDF retains up to 100 changes. Making a new change clears its redo history.

In Library, create a shelf with **New shelf**, or open a book and choose **Change shelf** to move it to an existing or newly created shelf. Drop PDFs or EPUBs into the library upload area to add them to the current shelf. The book overview also has a separate cover artwork drop area.

The Stats tab shows reading time by day, week, month and year. Time is counted while the PDF reader is visible and focused, and pauses after five minutes without activity. Weeks start on Monday and dates follow the browser's local time. Reading time is recorded from the time this feature is used onward. Back up `.bookshelf_reading_time.json` alongside the library and `.bookshelf_state.json`.

## Optional offline translation

Translation is disabled until the server has Argos Translate and at least one language direction installed. The browser sends the selected text to the RKHS server. Inference uses the installed Argos model files and CTranslate2 locally. The server does not download models on demand. Initial installation and model downloads require internet access or files transferred from another machine.

The current checkout has local English ↔ Persian and English ↔ German models installed. The runtime and models live in `.local/translation/`, which Git ignores. The backend detects this directory automatically. Restart the backend if it was running before installation. On another checkout, install from the repository root with

```bash
mkdir -p .local/translation/python .local/translation/packages
python3 -m pip install --target .local/translation/python -r Backend/requirements-translation.txt requests
python3 -m pip install --target .local/translation/python --no-deps argostranslate==1.11.0
python3 Backend/install_translation_model.py --download en fa
python3 Backend/install_translation_model.py --download fa en
python3 Backend/install_translation_model.py --download en de
python3 Backend/install_translation_model.py --download de en
```

These commands install separate models for each direction. Check the [Argos package index](https://github.com/argosopentech/argospm-index) for other available directions. The lightweight installation uses Argos package metadata and tokenizers without installing its optional NLP stack. Alternatively, install dependencies in the backend's Python environment and models in Argos's default directory. Explicit `ARGOS_PACKAGES_DIR` settings take precedence over the project directory.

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

The official index lists Persian directions at package version 1.5 and German directions at 1.3. On the local AMD Ryzen 7 8845HS, the four installed directions took 0.13–0.30 seconds on first use and about 0.07 seconds on repeat for one short sentence each. Run `python3 Backend/benchmark_translation.py` to see sample outputs and timings on your hardware. These smoke tests do not establish translation quality across technical subjects. The four unpacked models occupy about 574 MiB in total.

Machine translation can misread technical terminology, equations and citations. Verify important passages against the original. No OCR, automatic translation of entire PDFs or external translation service is enabled.
