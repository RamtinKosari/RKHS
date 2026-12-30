import os
import json
import array
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from flask import Flask

from Backend import cinema


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "ffmpeg and ffprobe required")
class MkvPlaybackTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.movie_dir = os.path.join(self.temp.name, "Cinema", "Movies", "Test Movie")
        os.makedirs(self.movie_dir)
        app = Flask(__name__)
        app.register_blueprint(cinema.make_blueprint(lambda: self.temp.name, lambda: ["Cinema"]))
        self.client = app.test_client()
        self.path = "Cinema/Movies/Test Movie/movie.mkv"

    def make_video(self, codec, audio_codec="aac"):
        args = [
            "ffmpeg", "-v", "error", "-y",
            "-f", "lavfi", "-i", "testsrc2=size=160x90:rate=24",
            "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000",
            "-t", "9", "-c:v", codec, "-threads", "2",
        ]
        if codec == "libx265":
            args += ["-pix_fmt", "yuv420p10le", "-x265-params", "pools=none:frame-threads=1:log-level=error"]
        else:
            args += ["-g", "24", "-sc_threshold", "0"]
        args += ["-c:a", audio_codec, os.path.join(self.movie_dir, "movie.mkv")]
        subprocess.run(args, check=True, capture_output=True, timeout=60)

    def media_id(self):
        items = self.client.get("/api/cinema/library").get_json()["items"]
        return items[0]["id"]

    def assert_decodes(self, data):
        result = subprocess.run(
            ["ffmpeg", "-v", "error", "-i", "pipe:0", "-fps_mode", "passthrough",
             "-enc_time_base", "1:90000", "-f", "null", "-"],
            input=data, capture_output=True, timeout=60,
        )
        self.assertEqual(result.returncode, 0, result.stderr.decode(errors="replace"))
        self.assertEqual(result.stderr, b"")

    def packet_times(self, data):
        result = subprocess.run(
            ["ffprobe", "-v", "error", "-show_packets", "-show_entries",
             "packet=stream_index,pts_time,duration_time", "-of", "json", "pipe:0"],
            input=data, capture_output=True, check=True, timeout=30,
        )
        times = {}
        for packet in json.loads(result.stdout)["packets"]:
            if "pts_time" in packet:
                times.setdefault(packet["stream_index"], []).append(
                    (float(packet["pts_time"]), float(packet.get("duration_time", 0)))
                )
        return times

    def test_h264_mkv_stream_copy(self):
        self.make_video("libx264")
        media_id = self.media_id()
        play = self.client.get(f"/api/cinema/play/{media_id}", query_string={"file": self.path})
        self.assertEqual(play.get_json()["mode"], "copy")
        playlist = self.client.get(f"/api/cinema/copy-hls/{media_id}/index.m3u8", query_string={"file": self.path})
        self.assertEqual(playlist.status_code, 200)
        for index in (0, 1, 2):
            with self.client.get(f"/api/cinema/copy-hls/{media_id}/seg-{index:05d}.ts", query_string={"file": self.path}) as segment:
                self.assertEqual(segment.status_code, 200)
                self.assert_decodes(segment.data)

    def test_hevc_mkv_on_demand(self):
        self.make_video("libx265")
        media_id = self.media_id()
        # Older installations may already have a playlist file in the cache.
        cache = cinema._cache_manager(self.temp.name)
        _, cache_dir = cache.hls_dir(os.path.join(self.temp.name, self.path))
        os.makedirs(cache_dir, exist_ok=True)
        with open(os.path.join(cache_dir, "index.m3u8"), "w", encoding="utf-8") as playlist:
            playlist.write("#EXTM3U\n")
        play = self.client.get(f"/api/cinema/play/{media_id}", query_string={"file": self.path})
        self.assertEqual(play.status_code, 200)
        self.assertEqual(play.get_json()["kind"], "hls")
        self.assertEqual(self.client.get(f"/api/cinema/play/{media_id}", query_string={"file": self.path}).status_code, 200)
        url = f"/api/cinema/hls/{media_id}"
        playlist = self.client.get(url, query_string={"file": self.path})
        self.assertEqual(playlist.status_code, 200)
        self.assertNotIn("#EXT-X-DISCONTINUITY", playlist.get_data(as_text=True))
        with patch.object(cinema, "_queue_hls_prefetch"):
            for index in (0, 1, 2):
                with self.client.get(url, query_string={"file": self.path, "path": f"seg-{index:05d}.ts"}) as segment:
                    self.assertEqual(segment.status_code, 200)
                    self.assert_decodes(segment.data)
                    times = self.packet_times(segment.data)
                    self.assertEqual(len(times), 2)
                    for packets in times.values():
                        self.assertLess(abs(min(t for t, _ in packets) - (1 + index * 4)), 0.06)
        self.assertFalse(os.path.exists(os.path.join(self.movie_dir, "movie.mp4")))
        self.assertEqual(self.client.post(f"/api/cinema/convert/{media_id}", query_string={"file": self.path}).status_code, 404)

    def test_flash_and_audio_stay_synchronized(self):
        def run(args):
            return subprocess.run(args, capture_output=True, check=True, timeout=90).stdout

        def frames(path, stream, fields):
            data = run(["ffprobe", "-v", "error", "-select_streams", stream,
                        "-show_frames", "-show_entries", f"frame={fields}", "-of", "json", str(path)])
            return json.loads(data)["frames"]

        def starts(times):
            return [t for i, t in enumerate(times) if i == 0 or t - times[i - 1] > 0.12]

        for audio_codec in ("aac", "pcm_s16le"):
            with self.subTest(audio_codec=audio_codec):
                source = Path(self.temp.name) / f"sync-{audio_codec}.mkv"
                run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i",
                     "color=c=black:s=160x90:r=25,drawbox=x=0:y=0:w=iw:h=ih:color=white:t=fill:enable='between(mod(t,2),1,1.2)'",
                     "-f", "lavfi", "-i",
                     "aevalsrc=exprs='if(between(mod(t,2),1,1.2),0.6*sin(2*PI*440*t),0)':s=48000",
                     "-t", "18", "-c:v", "libx265", "-pix_fmt", "yuv420p10le",
                     "-x265-params", "pools=none:frame-threads=1:log-level=error", "-c:a", audio_codec, str(source)])
                cache = cinema.CacheManager(self.temp.name)
                for index in range(5):
                    self.assertIsNotNone(cinema._transcode_hls_segment(str(source), index, cache))
                _, playlist = cinema._hls_paths(str(source), cache)
                Path(playlist).write_text(cinema._generate_hls_playlist(str(source), source.name, cache))
                video_frames = frames(playlist, "v:0", "best_effort_timestamp_time")
                pixels = run(["ffmpeg", "-v", "error", "-i", playlist, "-map", "0:v:0",
                              "-vf", "scale=1:1,format=gray", "-fps_mode", "passthrough", "-f", "rawvideo", "pipe:1"])
                flashes = starts([float(f["best_effort_timestamp_time"]) for f, pixel in zip(video_frames, pixels) if pixel > 180])
                audio_frames = frames(playlist, "a:0", "pts_time,nb_samples")
                samples = array.array("f", run(["ffmpeg", "-v", "error", "-i", playlist, "-map", "0:a:0",
                                                "-ac", "1", "-ar", "48000", "-f", "f32le", "pipe:1"]))
                audible, position = [], 0
                for frame in audio_frames:
                    count, timestamp = frame["nb_samples"], float(frame["pts_time"])
                    audible.extend(timestamp + j / 48000 for j in range(0, count, 48)
                                   if position + j < len(samples) and abs(samples[position + j]) > 0.12)
                    position += count
                beeps = starts(audible)
                self.assertEqual(len(flashes), 9)
                self.assertEqual(len(beeps), 9)
                offsets = [min(beeps, key=lambda beep: abs(beep - flash)) - flash for flash in flashes]
                self.assertLess(max(abs(offset) for offset in offsets), 0.08)
                self.assertLess(max(offsets) - min(offsets), 0.04)


class PrefetchTests(unittest.TestCase):
    def test_prefetch_is_bounded_and_skips_stale_seeks(self):
        with tempfile.TemporaryDirectory() as tmp:
            cache = cinema.CacheManager(tmp)
            source = os.path.join(tmp, "movie.mkv")
            with patch.object(cinema, "_probe_video", return_value={"duration": 120}), \
                 patch.object(cinema, "_PREFETCH_EXECUTOR") as executor, \
                 patch.object(cinema, "_transcode_hls_segment") as transcode:
                cinema._queue_hls_prefetch(source, 0, cache)
                cinema._queue_hls_prefetch(source, 0, cache)
                executor.submit.assert_called_once()
                cinema._queue_hls_prefetch(source, 10, cache)
                cinema._prefetch_hls_segment(source, 1, cache)
                transcode.assert_not_called()
                cinema._prefetch_hls_segment(source, 11, cache)
                transcode.assert_called_once_with(source, 11, cache)


if __name__ == "__main__":
    unittest.main()
