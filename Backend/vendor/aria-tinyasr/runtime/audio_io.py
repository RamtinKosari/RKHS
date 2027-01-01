"""Standard-library PCM16 WAV input and linear resampling."""
import array
import sys
import wave

def audio(req, rate=None):
    if req.get("samples") is not None:
        samples = req["samples"]
        sr = req.get("sample_rate")
        if not sr:
            raise ValueError("sample_rate required")
    else:
        with wave.open(req["audio_path"], "rb") as f:
            if f.getsampwidth() != 2 or f.getcomptype() != "NONE":
                raise ValueError("only PCM16 WAV is supported")
            sr, channels = f.getframerate(), f.getnchannels()
            raw = array.array("h", f.readframes(f.getnframes()))
        if sys.byteorder != "little":
            raw.byteswap()
        samples = [sum(raw[i:i + channels]) / (32768 * channels)
                   for i in range(0, len(raw), channels)]
    if not sr or sr < 0:
        raise ValueError("invalid sample rate")
    if rate and sr != rate and samples:
        samples = [samples[min(int(i * sr / rate), len(samples)-1)] *
                   (1 - (i * sr / rate) % 1) +
                   samples[min(int(i * sr / rate)+1, len(samples)-1)] *
                   ((i * sr / rate) % 1)
                   for i in range(int(len(samples) * rate / sr))]
        sr = rate
    return samples, sr
