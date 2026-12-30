# Utilities: Developer Tools

Open **Utilities → Developer Tools** to find individual tools. Search, favorite
and recent views also work for these tools. **Text toolkit** in Text & Documents
includes word and character counts, case conversion, duplicate removal and a
comparison view.

Use **Categorized** for grouped encoder, transform, cipher and formatter
workspaces. Select a tool inside each workspace to keep working with the same
input. **Show all tools** displays individual tool cards. The layout preference
is saved in the browser. Favorites and recent views always show individual tools.

## Tools

- ASCII, binary, hexadecimal, octal, Base32, Base64, URL, HTML entities,
  Unicode code points and NATO phonetic conversion.
- Reverse, uppercase, lowercase, random case, upside down, superscript and
  subscript transforms.
- Caesar, Atbash, ROT13 and adjustable ROT N ciphers.
- JSON, YAML and XML formatting and validation. JSON and XML also support
  compact output.
- JWT inspection, Unix timestamp conversion, line and word diff, regex
  testing, UUID v4 generation, and text or file hashes.
- HTTP request testing against explicitly configured origins.

Byte encodings use UTF-8 except ASCII, which accepts values 0–127. NATO
decoding returns uppercase letters. Unsupported script characters remain
unchanged. JWT decoding does not verify signatures. Regex tests run in a
worker with a 1.5-second limit. Hashes include SHA-256, SHA-512, SHA-1, MD5
and CRC32. MD5, SHA-1 and CRC32 are unsuitable for security verification.
Hash inputs are sent to the RKHS backend and are limited to 40 MB.

## HTTP tester

The tester is disabled until the backend operator configures exact origins.
For example, set this environment variable when starting the backend.

```bash
export RKHS_HTTP_ALLOWED_ORIGINS='http://192.168.1.20:8080,https://api.example.com'
```

Restart the backend after changing the variable. Use only origins you trust.
An origin consists of the scheme, host and optional port, with no path.
The tester allows requests only to listed origins, pins the resolved address
for the connection, verifies HTTPS certificates and does not follow redirects.
Link-local, multicast and unspecified addresses are blocked. Explicitly
allowlisted LAN and loopback origins are supported. Request bodies are limited
to 64 KB and responses to 512 KB. Avoid sending credentials to untrusted
destinations. RKHS is intended for trusted local networks.

## Verification

```bash
python3 -m unittest discover -s Backend/tests -q
cd Frontend
node --experimental-strip-types tests/developer-tools.test.mjs
npx tsc --noEmit
```

The frontend test command uses Node 22 or newer.
