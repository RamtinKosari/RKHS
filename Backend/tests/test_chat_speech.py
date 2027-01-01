import io
import math
import struct
import unittest
import wave
from unittest.mock import patch

from Backend import chat_speech as speech


def wav_bytes():
    buf = io.BytesIO()
    with wave.open(buf, "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(16000)
        out.writeframes(b"".join(struct.pack("<h", int(1000 * math.sin(i / 10))) for i in range(1600)))
    return buf.getvalue()


class SpeechTests(unittest.TestCase):
    def tearDown(self):
        speech.close()

    def test_validation(self):
        self.assertEqual(speech.capabilities()["languages"], ["en", "fa", "de"])
        with self.assertRaises(speech.SpeechError):
            speech.transcribe(b"not audio", "en")
        with self.assertRaises(speech.SpeechError):
            speech.transcribe(wav_bytes(), "fr")

    def test_reuses_engine_and_owns_streams(self):
        class FakeEngine:
            def __init__(self):
                self.calls = []
            def call(self, op, backend, **kwargs):
                self.calls.append((op, backend, kwargs))
                return {"stream_id": 1} if op == "stream_open" else {"events": []}
            def transcribe(self, path, **kwargs):
                return {"text": "test", "words": []}
            def close(self):
                pass
        fake = FakeEngine()
        with patch.object(speech, "_get_engine", return_value=fake):
            self.assertEqual(speech.transcribe(wav_bytes(), "de")["text"], "test")
            sid = speech.stream_open("alice", "fa")["stream"]
            with self.assertRaises(speech.SpeechError):
                speech.stream_action("bob", sid, "push", [0.1])
            with self.assertRaises(speech.SpeechError):
                speech.stream_action("alice", sid, "push", [float("nan")])
            speech.stream_action("alice", sid, "push", [0.1] * 100)
            speech.stream_action("alice", sid, "finish")
            with self.assertRaises(speech.SpeechError):
                speech.stream_action("alice", sid, "push", [0.1])
        self.assertEqual([x[0] for x in fake.calls], ["stream_open", "stream_push", "stream_finish"])


if __name__ == "__main__":
    unittest.main()
