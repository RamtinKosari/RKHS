# Utilities: Image Tools

Open **Utilities → Image Tools**. Choose or drop a single image to edit it, then use **Convert** to download the result. The editor keeps the source unchanged. **Batch** applies the current operations to up to 20 files and downloads a ZIP.

## Setup

Install the image dependencies in the Python environment used by the backend, then restart it.

```bash
python3 -m pip install -r Backend/requirements-images.txt
```

The existing Utilities environment also works. If using a local target directory, RKHS looks for packages in `.local/utilities/python`.

```bash
python3 -m pip install --target .local/utilities/python -r Backend/requirements-images.txt
```

## Editing

- **Editor** includes resize, canvas size, rotation, flips, rectangular crop and centered aspect-ratio presets. Drag on the preview to select a crop.
- Adjust brightness, contrast, exposure, highlights, shadows, saturation, tint, temperature and sharpness. Changes preview after a short delay. Apply or discard a draft before adding another edit.
- Grayscale, binary threshold, Sobel, edge detection, median denoise, levels and five-point curves are available. Add text or image watermarks with position and opacity controls.
- Undo, redo, reset, zoom, pan, fullscreen, side-by-side comparison and a before/after slider are available in the preview. The slider scales the original to the edited preview size when dimensions differ.
- **Colors** provides a pixel picker, an eight-color palette, an RGB histogram and selected source EXIF fields. Palette and histogram analysis use a downsampled image.
- **Privacy** applies blur or pixelation to a selected rectangle or the whole image. These effects may leave sensitive information recognizable. Inspect the exported image before sharing.
- **Convert** exports JPEG, PNG, WebP, BMP or TIFF. JPEG and BMP flatten transparency onto white. JPEG and WebP support quality and best-effort target size in KB. The export removes metadata by default. Turning off EXIF removal retains source EXIF where supported, which can include location data.
- **Batch** uses relative selection coordinates for each input. A resize with explicit dimensions applies the same dimensions to every file. Output target sizes are best effort and missed targets are reported.

The server accepts single-frame images up to 24 megapixels and 8192 pixels per side. Input files are limited to 100 MB total per request. Animated and multi-page images are rejected. Batch ZIP output is limited to 500 MB. Processing is in memory and source files are never saved to the library.

## Optional offline background removal

Install the optional CPU runtime in the same backend environment.

```bash
python3 -m pip install -r Backend/requirements-image-ai.txt
```

Choose a model directory and download a model once on a machine with internet access. Set the same environment variable when starting the backend.

```bash
export U2NET_HOME="$HOME/.local/share/rkhs/image-models"
python3 -c 'from rembg import new_session; new_session("u2netp")'
```

Other supported model names are `u2net` and `isnet-general-use`. Use the same command with the desired name. If the backend runs under another account, make the model directory readable by that account and set its `U2NET_HOME` accordingly. RKHS checks for an installed model before invoking it. After setup, inference runs locally. Check each model's license before use.

U²-Net small is a lightweight starting point. The full U²-Net and IS-Net models use more storage and memory and can give different edge quality. Results depend on the image. CPU inference can take time, and re-rendering an edit containing background removal runs inference again. Export PNG or WebP to retain transparency.

## Privacy and troubleshooting

Images are sent to the RKHS backend for processing. The endpoints are intended for a trusted local network. The server does not store the submitted images. Check the backend logs and Python environment if the capabilities panel reports missing dependencies. Restart both development servers after updating the application.

Run the image tests from the repository root with `python3 -m unittest Backend.tests.test_utilities_images -v`.
