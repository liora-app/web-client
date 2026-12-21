// Batch mono samples on the audio thread. No output is routed to the speakers.
class MicInput extends AudioWorkletProcessor {
  buffer = new Float32Array(2048)
  offset = 0
  process(inputs) {
    const mono = inputs[0]?.[0]
    if (!mono) return true
    for (const sample of mono) {
      this.buffer[this.offset++] = sample
      if (this.offset === this.buffer.length) {
        this.port.postMessage(this.buffer, [this.buffer.buffer])
        this.buffer = new Float32Array(2048)
        this.offset = 0
      }
    }
    return true
  }
}
registerProcessor('liora-mic', MicInput)
