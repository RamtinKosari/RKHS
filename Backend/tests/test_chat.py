import io
import base64
import tempfile
import unittest
from pathlib import Path

from flask import Flask
from Backend.chat import make_blueprint


class ChatTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.app = Flask(__name__)
        self.app.register_blueprint(make_blueprint(self.temp.name))
        self.client = self.app.test_client()
        self.base = "/api/chat"
        self.alice = self.user("Alice")
        self.bob = self.user("Bob")

    def tearDown(self):
        self.temp.cleanup()

    def user(self, name):
        r = self.client.post(self.base + "/identity", json={"name": name})
        self.assertEqual(r.status_code, 201)
        return {"X-Chat-Identity": r.json["token"]}

    def group(self):
        r = self.client.post(self.base + "/groups", headers=self.alice, json={"name": "Private", "password": "secret-password"})
        self.assertEqual(r.status_code, 201)
        room = r.json["room"]
        headers = {**self.alice, "X-Chat-Token": r.json["token"]}
        return room, headers

    def send(self, room, headers, body="", **fields):
        return self.client.post(self.base + "/rooms/" + room + "/messages", headers=headers, data={"body": body, **fields})

    def test_public_read_write_edit_react_delete(self):
        self.assertEqual(self.client.get(self.base + "/rooms/public/messages").json["messages"], [])
        self.assertEqual(self.send("public", {}, "hello").status_code, 401)
        r = self.send("public", self.alice, "hello")
        mid = r.json["message"]["id"]
        path = self.base + f"/rooms/public/messages/{mid}"
        self.assertEqual(self.client.patch(path, headers=self.bob, json={"body": "bad"}).status_code, 403)
        self.assertEqual(self.client.patch(path, headers=self.alice, json={"body": "edited"}).json["message"]["body"], "edited")
        self.assertEqual(self.client.post(path + "/reaction", headers=self.bob, json={"emoji": "👍"}).json["message"]["reactions"][0]["count"], 1)
        self.assertEqual(self.client.post(path + "/reaction", headers=self.bob, json={"emoji": "👍"}).json["message"]["reactions"], [])
        self.assertEqual(self.client.delete(path, headers=self.bob).status_code, 403)
        self.assertEqual(self.client.delete(path, headers=self.alice).json["deletedId"], mid)
        self.assertEqual(self.client.get(self.base + "/rooms/public/messages").json["messages"], [])

    def test_private_group_access_and_revocation(self):
        room, alice = self.group()
        path = self.base + "/rooms/" + room["id"]
        self.assertEqual(self.client.get(path).status_code, 403)
        self.assertEqual(self.client.get(path + "/messages", headers=self.bob).status_code, 403)
        self.assertEqual(self.send(room["id"], self.bob, "no").status_code, 403)
        self.assertEqual(self.client.post(self.base + "/groups/join", headers=self.bob, json={"invite": room["invite"], "password": "incorrect"}).status_code, 403)
        joined = self.client.post(self.base + "/groups/join", headers=self.bob, json={"invite": room["invite"], "password": "secret-password"})
        bob = {**self.bob, "X-Chat-Token": joined.json["token"]}
        self.assertEqual(self.send(room["id"], alice, "private text").status_code, 201)
        self.assertEqual(self.client.get(path + "/messages", headers=bob).json["messages"][0]["body"], "private text")
        self.assertEqual(self.client.post(path + "/leave", headers=bob).status_code, 200)
        self.assertEqual(self.client.get(path + "/messages", headers=bob).status_code, 403)
        self.assertEqual(self.client.get(self.base + "/rooms/public/messages").json["messages"], [])

    def test_public_groups_are_discoverable_without_a_password(self):
        private, _ = self.group()
        response = self.client.post(self.base + "/groups", headers=self.alice,
            json={"name": "Community", "visibility": "public"})
        self.assertEqual(response.status_code, 201)
        room = response.json["room"]
        self.assertFalse(room["private"])
        self.assertIsNone(room["invite"])
        self.assertIsNone(room["crypto"])
        listing = self.client.get(self.base + "/groups/public", headers=self.bob).json["rooms"]
        self.assertEqual([r["id"] for r in listing], [room["id"]])
        self.assertNotIn(private["id"], [r["id"] for r in listing])
        self.assertEqual(self.client.post(self.base + "/groups/join-public", headers=self.bob,
            json={"id": private["id"]}).status_code, 404)
        joined = self.client.post(self.base + "/groups/join-public", headers=self.bob, json={"id": room["id"]})
        bob = {**self.bob, "X-Chat-Token": joined.json["token"]}
        path = self.base + "/rooms/" + room["id"]
        self.assertEqual(self.send(room["id"], bob, "Hello everyone").status_code, 201)
        self.assertEqual(self.client.patch(path + "/profile", headers=bob,
            json={"name": "Changed", "description": ""}).status_code, 403)
        self.assertEqual(self.client.post(path + "/password", headers={**self.alice, "X-Chat-Token": response.json["token"]},
            json={"password": "new-password"}).status_code, 400)
        self.assertEqual(self.client.post(self.base + "/groups", headers=self.alice,
            json={"name": "Invalid", "visibility": "invalid"}).status_code, 400)

    def test_group_profile_members_and_permissions(self):
        room, alice = self.group()
        path = self.base + "/rooms/" + room["id"]
        joined = self.client.post(self.base + "/groups/join", headers=self.bob,
            json={"invite": room["invite"], "password": "secret-password"})
        bob = {**self.bob, "X-Chat-Token": joined.json["token"]}
        self.assertEqual(self.client.patch(path + "/profile", headers=bob,
            json={"name": "Bad", "description": ""}).status_code, 403)
        updated = self.client.patch(path + "/profile", headers=alice,
            json={"name": "Renamed", "description": "A discussion group"})
        self.assertEqual(updated.json["room"]["name"], "Renamed")
        self.assertEqual(self.client.get(path, headers=bob).json["description"], "A discussion group")
        image = b"\x89PNG\r\n\x1a\n" + b"test"
        self.assertEqual(self.client.post(path + "/avatar", headers=bob,
            data={"file": (io.BytesIO(image), "group.png")}).status_code, 403)
        upload = self.client.post(path + "/avatar", headers=alice,
            data={"file": (io.BytesIO(image), "group.png")})
        self.assertTrue(upload.json["avatarVersion"])
        self.assertEqual(self.client.get(path + "/avatar").status_code, 403)
        response = self.client.get(path + "/avatar", headers=bob)
        self.assertEqual(response.data, image)
        response.close()
        self.assertEqual(self.client.post(path + "/avatar", headers=alice,
            data={"file": (io.BytesIO(b"<svg/>"), "bad.svg")}).status_code, 400)
        members = self.client.get(path + "/members", headers=bob).json["members"]
        self.assertEqual({m["name"] for m in members}, {"Alice", "Bob"})
        self.assertTrue(next(m for m in members if m["name"] == "Alice")["owner"])
        self.assertEqual(self.client.get(path, headers={**self.bob, "X-Chat-Token": alice["X-Chat-Token"]}).status_code, 403)
        self.assertEqual(self.client.delete(path + "/avatar", headers=alice).status_code, 200)
        self.assertEqual(self.client.get(path + "/avatar", headers=bob).status_code, 404)
        self.client.post(path + "/leave", headers=bob)
        members = self.client.get(path + "/members", headers=alice).json["members"]
        self.assertEqual([m["name"] for m in members], ["Alice"])

    def test_encrypted_room_rejects_plaintext(self):
        config = {"version": 1, "salt": base64.b64encode(b"s" * 16).decode(),
                  "envelope": base64.b64encode(b"e" * 48).decode()}
        r = self.client.post(self.base + "/groups", headers=self.alice,
            json={"name": "Encrypted", "password": "derived-proof", "crypto": config})
        self.assertEqual(r.status_code, 201)
        room = r.json["room"]
        headers = {**self.alice, "X-Chat-Token": r.json["token"]}
        challenge = self.client.post(self.base + "/groups/challenge", json={"invite": room["invite"]})
        self.assertEqual(challenge.json, {"encrypted": True, "salt": config["salt"]})
        self.assertEqual(self.send(room["id"], headers, "plaintext").status_code, 400)
        wire = "enc1:" + "a" * 32 + ":" + base64.b64encode(b"x" * 40).decode()
        self.assertEqual(self.send(room["id"], headers, wire).status_code, 201)
        self.assertEqual(self.client.get(self.base + "/rooms/" + room["id"] + "/messages?q=secret", headers=headers).status_code, 400)
        self.assertEqual(self.client.patch(self.base + "/rooms/" + room["id"] + "/messages/1",
            headers=headers, json={"body": "plaintext"}).status_code, 400)

    def test_profile_avatar(self):
        image = b"\x89PNG\r\n\x1a\n" + b"test"
        r = self.client.post(self.base + "/identity/avatar", headers=self.alice, data={"file": (io.BytesIO(image), "avatar.png")})
        self.assertEqual(r.status_code, 200)
        avatar = r.json["avatar"]
        response = self.client.get(avatar)
        self.assertEqual(response.data, image)
        response.close()
        self.send("public", self.alice, "hello")
        self.assertEqual(self.client.get(self.base + "/rooms/public/messages").json["messages"][0]["avatar"], avatar)
        self.assertEqual(self.client.post(self.base + "/identity/avatar", headers=self.alice,
            data={"file": (io.BytesIO(b"<svg/>"), "bad.svg")}).status_code, 400)
        self.client.delete(self.base + "/identity/avatar", headers=self.alice)
        self.assertEqual(self.client.get(avatar).status_code, 404)

    def test_clear_history_and_remove_reply_previews(self):
        first = self.send("public", self.alice, "secret text").json["message"]["id"]
        self.send("public", self.bob, "reply", replyTo=str(first))
        self.client.delete(self.base + f"/rooms/public/messages/{first}", headers=self.alice)
        data = self.client.get(self.base + f"/rooms/public/messages?known={first}").json
        self.assertEqual(data["removed"], [first])
        self.assertIsNone(data["messages"][0]["reply"])
        self.assertEqual(self.client.delete(self.base + "/rooms/public/history").status_code, 403)
        token = (Path(self.temp.name) / "admin-token").read_text().strip()
        self.assertEqual(self.client.delete(self.base + "/rooms/public/history", headers={"X-Chat-Admin": token}).status_code, 200)
        self.assertEqual(self.client.get(self.base + "/rooms/public/messages").json["messages"], [])
        room, alice = self.group()
        self.send(room["id"], alice, "private")
        self.assertEqual(self.client.delete(self.base + "/rooms/" + room["id"] + "/history", headers=alice).status_code, 200)

    def test_upgrade_legacy_group(self):
        room, alice = self.group()
        self.send(room["id"], alice, "old plaintext")
        config = {"version": 1, "salt": base64.b64encode(b"s" * 16).decode(),
                  "envelope": base64.b64encode(b"e" * 48).decode()}
        r = self.client.post(self.base + "/rooms/" + room["id"] + "/password", headers=alice,
                             json={"password": "new-proof", "crypto": config})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json["room"]["crypto"], config)
        self.assertEqual(self.send(room["id"], alice, "new plaintext").status_code, 400)
        self.assertEqual(self.client.get(self.base + "/rooms/" + room["id"] + "/messages", headers=alice).json["messages"][0]["body"], "old plaintext")

    def test_owner_can_rotate_password_and_revoke_other_sessions(self):
        room, alice = self.group()
        joined = self.client.post(self.base + "/groups/join", headers=self.bob,
            json={"invite": room["invite"], "password": "secret-password"})
        bob = {**self.bob, "X-Chat-Token": joined.json["token"]}
        path = self.base + "/rooms/" + room["id"]
        self.assertEqual(self.client.post(path + "/password", headers=bob, json={"password": "new-password"}).status_code, 403)
        changed = self.client.post(path + "/password", headers=alice, json={"password": "new-password"})
        self.assertEqual(changed.status_code, 200)
        self.assertNotEqual(changed.json["room"]["invite"], room["invite"])
        self.assertEqual(self.client.get(path, headers=bob).status_code, 403)
        self.assertEqual(self.client.get(path, headers=alice).status_code, 200)
        self.assertEqual(self.client.post(self.base + "/groups/join", headers=self.bob,
            json={"invite": room["invite"], "password": "secret-password"}).status_code, 403)

    def test_attachment_access_and_safe_download(self):
        room, alice = self.group()
        r = self.send(room["id"], alice, files=(io.BytesIO(b"<script>alert(1)</script>"), "page.html"))
        attachment = r.json["message"]["attachments"][0]
        self.assertEqual(attachment["mime"], "application/octet-stream")
        path = self.base + f"/rooms/{room['id']}/files/{attachment['id']}"
        self.assertEqual(self.client.get(path).status_code, 403)
        response = self.client.get(path + "?inline=1", headers=alice)
        self.assertIn("attachment", response.headers["Content-Disposition"])
        self.assertEqual(response.headers["X-Content-Type-Options"], "nosniff")
        self.assertEqual(response.data, b"<script>alert(1)</script>")
        response.close()
        self.assertEqual(self.client.get(self.base + f"/rooms/public/files/{attachment['id']}").status_code, 404)
        mid = r.json["message"]["id"]
        self.client.delete(self.base + f"/rooms/{room['id']}/messages/{mid}", headers=alice)
        self.assertEqual(self.client.get(path, headers=alice).status_code, 404)
        self.assertEqual(list((Path(self.temp.name) / "files").iterdir()), [])

    def test_reply_search_and_validation(self):
        first = self.send("public", self.alice, "Searchable phrase").json["message"]["id"]
        second = self.send("public", self.bob, "reply", replyTo=str(first)).json["message"]
        self.assertEqual(second["reply"]["id"], first)
        self.assertEqual(len(self.client.get(self.base + "/rooms/public/messages?q=phrase").json["messages"]), 1)
        self.assertEqual(self.client.get(self.base + "/rooms/public/messages?after=9999999999999999999999999").status_code, 400)
        self.assertEqual(self.client.post(self.base + "/identity", json=[]).status_code, 400)
        self.assertEqual(self.send("public", self.alice).status_code, 400)
        self.assertEqual(self.client.post(self.base + "/groups", headers=self.alice, json={"name": "x", "password": "short"}).status_code, 400)


if __name__ == "__main__":
    unittest.main()
