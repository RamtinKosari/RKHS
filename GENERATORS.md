# Utilities: Generators

Open **Utilities → Generators**. Categorized view groups generators into
Passwords and tokens, Random data, and Content and design. Select a tool inside
each group. **Show all tools** displays individual cards. Favorites and recents
remain available for individual generators.

## Passwords and tokens

- Passwords use browser cryptographic randomness and can require lowercase,
  uppercase, digits and symbols. Optionally exclude ambiguous characters.
- Passphrases draw independently from a local 128-word list, providing 7 bits
  of randomness per word. The default 16 words provide 112 bits.
- Tokens use 16–128 random bytes and support hexadecimal or Base64url output
  with an optional prefix. These strings are not registered credentials.

Generated secrets remain in the current browser view. Copying or downloading
places them in your clipboard or on disk. RKHS does not save them automatically.

## Random data

Generate strings from a custom alphabet, inclusive integer ranges, UUID v4
values, random choices and dice rolls. Integer and choice generators support
sampling without repeats. UUIDs reuse the existing developer generator.

## Content and design

Generate QR codes from text or URLs and export SVG or PNG. QR input is limited
to 1,000 UTF-8 bytes. Generate placeholder words, sentences or paragraphs, and
create random, analogous, complementary, triadic or monochromatic palettes.
Palettes export as hex values, CSS variables or JSON.

All generation runs in the browser. The QR tool encodes the supplied text
without opening URLs or sending it to a server.

## Verification

```bash
cd Frontend
node --experimental-strip-types tests/generators.test.mjs
npx tsc --noEmit
```

The test command uses Node 22 or newer.
