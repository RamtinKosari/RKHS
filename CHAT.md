# Chat

Open **Chat** in the top navigation. Anyone who can reach the RKHS server can read and post in Public chat. A guest identity is created on first use. Select your name to change the display name.

## Private groups

1. Select **Create private group**, enter a name and a password of 8 to 128 characters.
2. Open **Group info** and share the invite code and password with the intended members.
3. Other members select **Join a group** and enter both values.

Private groups do not appear in a public directory. The server checks a scoped session token for each room and file request. The creator can change the password in Group info. This creates a new invite and revokes other sessions, which must join again. Sessions expire after 90 days. Leaving a group revokes that browser session.

## Messages and files

- Send text, attach files or drop files onto the composer. Enter sends and Shift + Enter adds a line.
- Reply, react, search message text, and edit or delete your own messages.
- Images can preview in the conversation. Supported video and audio files can be previewed on request. Other files download as attachments.
- Each message supports up to five files totaling 50 MB. Text is limited to 8,000 characters.
- Load older messages with the button at the top of the conversation.

## Storage and privacy

The backend stores the SQLite database and attachments in `.local/chat/` at the repository root. This directory is ignored by Git. Set `RKHS_CHAT_DIR` to an absolute path before starting the backend to use another directory. Back up the entire directory while the backend is stopped, or use SQLite's backup facilities and include the attachment directory.

Browser storage holds the anonymous identity and private-room session tokens. Clearing it loses message ownership and creator controls for that identity. Display names are not verified and can be reused by other visitors. Server administrators can access stored messages and files. Private rooms are access-controlled, with no end-to-end encryption.

Use a trusted network and HTTPS when transporting passwords or session tokens over an untrusted connection. RKHS is a home-server application with other publicly accessible endpoints. Do not expose it directly to the internet without appropriate authentication and network protection.

## Verification

Run the chat API tests from the repository root.

```bash
python3 -m unittest Backend.tests.test_chat -v
```
