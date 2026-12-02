/** Integer-phase box-filter resampler: one output sample spans `inputRate`
 * ticks, each input sample spans 16,000. Phase survives render quanta and
 * frame boundaries (including the fractional 44.1 kHz ratio). */
export class PcmResampler {
  static readonly outputRate = 16_000;
  static readonly samplesPerFrame = 1_600;
  #view = new DataView(new ArrayBuffer(PcmResampler.samplesPerFrame * 2));
  #samples = 0;
  #phase = 0;
  #sum = 0;

  constructor(private readonly inputRate: number, private readonly emit: (frame: ArrayBuffer) => void) {
    if (!Number.isSafeInteger(inputRate) || inputRate <= 0) throw new RangeError("Invalid audio sample rate");
  }
  push(channels: readonly Float32Array[]) {
    if (!channels.length) return;
    for (let i = 0; i < channels[0]!.length; i++) {
      let mono = 0;
      for (const channel of channels) mono += channel[i] ?? 0;
      mono /= channels.length;
      let left = PcmResampler.outputRate;
      while (left > 0) {
        const used = Math.min(left, this.inputRate - this.#phase);
        this.#sum += mono * used;
        this.#phase += used;
        left -= used;
        if (this.#phase !== this.inputRate) continue;
        const value = Math.max(-1, Math.min(1, this.#sum / this.inputRate));
        this.#view.setInt16(this.#samples++ * 2, Math.round(value * (value < 0 ? 32768 : 32767)), true);
        this.#phase = this.#sum = 0;
        if (this.#samples === PcmResampler.samplesPerFrame) this.flush();
      }
    }
  }
  flush() {
    if (!this.#samples) return;
    const frame = this.#samples === PcmResampler.samplesPerFrame ? this.#view.buffer : this.#view.buffer.slice(0, this.#samples * 2);
    this.#view = new DataView(new ArrayBuffer(PcmResampler.samplesPerFrame * 2));
    this.#samples = 0;
    this.emit(frame);
  }
}

declare const sampleRate: number;
declare const AudioWorkletProcessor: { new (): { port: MessagePort } };
declare function registerProcessor(name: string, processor: new () => { process(inputs: Float32Array[][]): boolean }): void;

if (typeof registerProcessor === "function") {
  class PcmProcessor extends AudioWorkletProcessor {
    #done = false;
    #pcm = new PcmResampler(sampleRate, frame => this.port.postMessage(frame, [frame]));
    constructor() {
      super();
      this.port.onmessage = (event: MessageEvent) => {
        if (event.data !== "flush" || this.#done) return;
        this.#done = true;
        this.#pcm.flush();
        this.port.postMessage("flushed");
      };
    }
    process(inputs: Float32Array[][]) {
      if (!this.#done) this.#pcm.push(inputs[0] ?? []);
      return !this.#done; // Outputs are left silent; the mic is never monitored through speakers.
    }
  }
  registerProcessor("answer-pcm", PcmProcessor);
}
