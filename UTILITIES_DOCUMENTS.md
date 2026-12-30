# Utilities: Text & Documents

Open **Utilities** in the RKHS navigation bar. The first collection includes
the Markdown editor, PDF tools, OCR, text toolkit, document converter and
offline translator. Search tools, mark favorites and revisit recent tools
from the Utilities home page.

## Setup

From the repository root, install the optional Python dependencies into the
project's ignored local directory.

```bash
python3 -m pip install --target .local/utilities/python -r Backend/requirements-utilities.txt
cd Frontend
npm install
```

Restart the RKHS backend and frontend after installing dependencies. Use the
same Python version for installation and the backend. Dependencies can also
be installed in the backend's virtual environment.

OCR requires Tesseract and the desired language data on the server. PDF OCR
also requires Poppler's `pdftoppm`. On Debian or Ubuntu, for example, install
`tesseract-ocr`, `tesseract-ocr-eng` and `poppler-utils` through the system
package manager. Install additional Tesseract language packages as needed.
The OCR language menu lists the installed languages. The translator uses the
existing Bookshelf Argos installation and its installed language models.

## Using the tools

- **Markdown editor** offers live preview, a browser-local draft, import,
  Markdown and HTML downloads, and printing to PDF.
- **PDF tools** merge, split, extract, reorder and rotate pages, or extract
  embedded text. Enter one-based ranges such as `1,3-5,2`. Separate split
  groups with semicolons, such as `1-3;4-6`.
- **OCR** extracts text from supported images and scanned PDFs. Select up to
  ten PDF pages per request. Image OCR uses the first image frame.
- **Text toolkit** counts and transforms text. **Document converter** converts
  plain text, Markdown and HTML. **Offline translator** uses installed Argos
  models, including available pivot routes.

Document processing runs on the RKHS server. Choose local files, drag and drop
them, or select files from Storage. Processing does not replace source files.
Requests are limited to 40 MB of input and PDFs to 200 pages. Password-protected
PDFs must be unlocked first. PDF edits can invalidate digital signatures.
Scans need OCR to produce searchable text.

## Tests

From the repository root, run `python3 -m unittest discover -s Backend/tests -q`.
OCR integration tests require the corresponding system tools and language data.
