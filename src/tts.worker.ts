// Runs the Kokoro neural voice off the main thread, so speaking never freezes the Flagman panels.
import { KokoroTTS } from "kokoro-js";

type Tts = { generate: (text: string, o: { voice: string }) => Promise<{ audio: Float32Array; sampling_rate: number }> };
let tts: Tts | null = null;
const post = (m: unknown, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);

self.onmessage = async (ev: MessageEvent) => {
  const d = ev.data as { t: string; model?: string; id?: number; text?: string; voice?: string };
  if (d.t === "load") {
    try {
      tts = (await KokoroTTS.from_pretrained(d.model!, { dtype: "q8", device: "wasm", progress_callback: (e: unknown) => post({ t: "progress", e }) })) as unknown as Tts;
      post({ t: "ready" });
    } catch {
      post({ t: "failed" });
    }
  } else if (d.t === "generate") {
    try {
      const a = await tts!.generate(d.text!, { voice: d.voice! });
      post({ t: "audio", id: d.id, audio: a.audio, rate: a.sampling_rate }, [a.audio.buffer]);
    } catch {
      post({ t: "error", id: d.id });
    }
  }
};
