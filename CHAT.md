# Chat

Open **Chat** in the top navigation. Public chat is visible to anyone with server access. Guest identities are stored in the browser. Select your name to change your display name or upload or remove a profile image.

## Messaging

- Send text, files, images, video, audio and voice recordings. Drop files onto the composer.
- Click an image to expand it. Use Preview for video and audio. Voice messages have waveform playback and seeking.
- Reply, react, search, edit or delete your messages. Fenced code blocks using three backticks are displayed as code with a copy button.
- Translate messages using the installed Argos language pairs from the Bookshelf setup. Select Translate in the message actions.
- A message supports up to five files totaling 50 MB. Profile images are limited to 2 MB.

## Private groups and encryption

New private groups encrypt message text, attachment contents and attachment names in the browser with AES-GCM. A password-derived key wraps the room keyring. Passwords and unwrapped room keys are never sent to the server for encrypted groups. The server receives a separate password-derived authentication proof. Use a long, unique password to resist offline guessing.

Share the invite code and password with members through a trusted channel. On a new browser session, select the room and enter its password to unlock it. Keys live in memory and are discarded when the Chat component closes. The browser retains a scoped room session token and anonymous identity in local storage.

The creator can rotate the password in Group info. This creates a new invite and encryption key, preserves access to prior encrypted history for members with the new password, and revokes other sessions. Existing legacy groups can enable encryption in Group info. Their old messages and attachments remain server-readable and are labeled as legacy history. Delete that history if it is no longer needed.

Encryption requires a secure browser context, such as HTTPS or localhost. Set up HTTPS for LAN access. The server still sees room names, membership/session metadata, display names, profile images, timestamps, message relationships and approximate attachment sizes. Members can read and copy messages. This design does not verify identities or protect against a server that delivers malicious JavaScript, compromised devices, or weak passwords. Use a trusted HTTPS deployment.

Server-side search is unavailable for encrypted rooms. Their search covers messages currently loaded in the browser. Server transcription and translation are disabled for encrypted rooms so their contents stay private.

## Voice and speech recognition

Voice recording and live dictation require microphone permission and HTTPS or localhost. Dictation streams 16 kHz mono samples to the RKHS server. Public and legacy-room audio can be transcribed on demand with word timestamps. Select a word to seek to it. Audio is limited to 120 seconds and 20 MB for transcription.

The bundled A.R.I.A TinyASR SDK is in `Backend/vendor/aria-tinyasr/`. It uses the native CPU library and bundled English, Persian and German models. No pip packages or TTS components are installed. The native bundle requires Linux x86_64, glibc 2.34 or newer and compatible system libraries. The backend reuses a worker and closes it on shutdown. Install the system `ffmpeg` command for WebM, Ogg, MP3 and MP4 conversion. PCM16 WAV works directly.

Verify the bundle with `python3 Backend/vendor/aria-tinyasr/verify.py`. The bundle includes its integration guide, manifest and licenses. Check backend logs if native loading fails.

## Deletion and storage

Deleting a message removes its stored text, attachments and reactions and clears reply previews. The creator can clear a private room. Clearing public history requires the server chat admin token and typing CLEAR. The token is stored in `.local/chat/admin-token`, or set `RKHS_CHAT_ADMIN_TOKEN` before starting the backend. Treat it as a secret.

Chat data lives in `.local/chat/`, ignored by Git. Set `RKHS_CHAT_DIR` to an absolute path to change it. Back up the entire directory while the backend is stopped, or use SQLite backup facilities and include the files and avatars. Deletion cannot remove copies already downloaded, cached elsewhere, or included in backups.

## Verification

Run `python3 -m unittest Backend.tests.test_chat Backend.tests.test_chat_speech -v` from the repository root.
