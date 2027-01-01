// Convert the browser's mono input to 16 kHz for TinyASR.
class ChatPcmProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.input = []
    this.position = 0
    this.output = []
    this.port.onmessage = ({ data }) => {
      if (data === "flush") {
        if (this.output.length) this.port.postMessage({ samples: this.output.splice(0) })
        this.port.postMessage({ flushed: true })
      }
    }
  }
  process(inputs) {
    const channel = inputs[0] && inputs[0][0]
    if (!channel) return true
    for (const sample of channel) this.input.push(sample)
    const step = sampleRate / 16000
    while (this.position + 1 < this.input.length) {
      const i = Math.floor(this.position), f = this.position - i
      this.output.push(Math.max(-1, Math.min(1, this.input[i] * (1-f) + this.input[i+1] * f)))
      this.position += step
      if (this.output.length >= 8000) this.port.postMessage({ samples: this.output.splice(0, 8000) })
    }
    const consumed = Math.min(Math.floor(this.position), this.input.length)
    this.input.splice(0, consumed)
    this.position -= consumed
    return true
  }
}
registerProcessor("chat-pcm", ChatPcmProcessor)
