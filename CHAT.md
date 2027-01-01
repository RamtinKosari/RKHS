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

## Chat formatting and live dictation

Messages render Markdown (headings, lists, links, tables, quotes and fenced code). Use a language after the opening fence for syntax colors, such as `python` or `js`. Markdown attachments can be previewed up to 1 MB. Embedded Markdown images are shown as links to avoid automatic remote requests.

Select the waveform button beside the language selector to start live dictation. The listening panel shows provisional text as TinyASR revises it. Dictation stops on a native end-of-turn event where the model provides one. The native library uses Silero VAD internally. For models without a usable end-of-turn event, the client also uses a native commit plus microphone silence or a three-second silence timeout. Select Stop to finish manually. Final text is inserted into the composer for review before sending.

Dictation sends audio to the RKHS server and is unavailable in encrypted rooms. Microphone access requires HTTPS or localhost. Recognition latency depends on the server CPU and model.

## Chat layout and group profiles

Drag the divider between Chats and the conversation to resize the sidebar. Drag it toward the left edge to collapse it to avatars and initials. The sidebar can also be toggled with its header button. The divider supports keyboard resizing, and the browser remembers the last width.

Open a private group's profile from its header or the group info button. Members can view the description and member list. The creator can change the name, description and group image. Group images accept PNG, JPEG, WebP or GIF files up to 2 MB. Group profile metadata and images are stored on the server and are available to members with a valid room session. They are outside message encryption.

Existing group sessions are associated with their chat identities when those members next open the group. The member list fills in as they return. Leaving a group removes that session, and changing the group password revokes other sessions and removes their member entries until they rejoin.

## Public groups and chat display

Create group offers Public and Private. Public groups appear in the Chats sidebar for everyone with server access. Selecting one joins it without a password. Public group messages and files are server-readable. Private groups remain invite-only, password-protected and encrypted in the browser.

The chat uses a dedicated scroll area. Speech language selection uses the shadcn picker. Voice previews can be played before sending, and Enter in the message field still sends. Persian and mixed Persian/English messages use RTL paragraph direction with English timestamp runs kept in LTR order.
