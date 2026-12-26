// Runs on the browser's audio thread: passes each block of microphone samples to app.js.
// (The modern replacement for ScriptProcessorNode, which is deprecated.)
class CaptureProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (channel) this.port.postMessage(channel.slice(0));  // copy: the browser reuses the buffer
    return true;                                           // keep running
  }
}
registerProcessor("capture", CaptureProcessor);
