# Creative Studio

Open **Creative** to create drawings, moodboards, storyboards and draw.io diagrams.

## Canvas and assets

Use the pen, rectangle, ellipse, line, text and panel tools. Select an item to move it, change its size or edit its text. Upload PNG, JPEG or WebP images up to 10 MB and reuse them from the asset library. Select **Save** to persist changes. Export native documents as JSON and diagrams as draw.io XML.

Documents and assets live under `.local/creative/`. Set `RKHS_CREATIVE_DB` and `RKHS_CREATIVE_ASSETS` to override their paths. Back up the database and asset directory.

## Local draw.io

The official draw.io static editor can run through the RKHS backend on the same origin. Install it once from the repository root with GitHub CLI authenticated:

```bash
python3 scripts/install_drawio.py
```

The installer downloads the pinned v33.0.9 source archive and checks its SHA-256. It installs the editor and license under `.local/drawio/site`, which is excluded from Git. Internet access is needed for installation. An already downloaded matching archive can be supplied with `--archive /path/to/archive.tar.gz`. The installer refuses to overwrite an existing installation.

Restart the backend after installation. Choose **New document → draw.io diagram** to start editing. **Open diagram** imports a local .drawio or XML file. **Open from Storage** imports a file from RKHS Storage. Use the editor’s Save command or the RKHS Save control to store the document in Creative Studio. The original imported file remains unchanged.

The draw.io toolbar includes a light/dark toggle and **Fullscreen**. The theme preference is remembered in the current browser. In fullscreen, **Save diagram** saves the current diagram to Creative Studio, and **Exit fullscreen** returns to the workspace. Switching themes and entering fullscreen keep the editor open.

The editor runs in offline mode with cloud integrations disabled and an RKHS content security policy restricting external resources. External images and online integrations may be unavailable. A trusted separately hosted editor can be configured with `RKHS_DRAWIO_URL` before starting the backend. Its URL must be reachable by the browser and use HTTPS when RKHS uses HTTPS.

Official references

- [draw.io self-hosting guide](https://github.com/jgraph/drawio/wiki/Self-Hosting)
- [draw.io embedding guide](https://github.com/jgraph/drawio/wiki/Embedding)
- [draw.io security guidance](https://github.com/jgraph/drawio/wiki/Security)
- [draw.io embed protocol](https://www.drawio.com/docs/reference/embed-mode/)
