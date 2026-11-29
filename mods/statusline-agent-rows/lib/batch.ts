import type { EngineInterface } from 'claude-code';

export const PROCESS_TIMEOUT_MS = 3000;
// Preserve the AgentRow one-shot transport's stdout limit when reading chunks.
const MAX_STDOUT_BYTES = 4 * 1024 * 1024;

export function startBatch($: EngineInterface, argv: readonly string[], input: string) {
  const stream = $.process.spawn({ argv, input });
  let closed = false;
  let interrupt!: () => void;
  const interrupted = new Promise<null>(resolve => { interrupt = () => resolve(null); });
  const cancel = () => {
    if (closed) return;
    closed = true;
    interrupt();
    void stream.return({ code: null, signal: null }).catch(() => {});
  };
  // Closing before the end rejects the stream's result.
  void stream.result.catch(() => {});
  const timeout = $.clock.after(PROCESS_TIMEOUT_MS, cancel);
  const read = async () => {
    const encoder = new TextEncoder(), chunks: string[] = [];
    let bytes = 0;
    for await (const chunk of stream) {
      if (chunk.stream !== 'stdout') continue;
      bytes += encoder.encode(chunk.text).length;
      if (bytes > MAX_STDOUT_BYTES) return null;
      chunks.push(chunk.text);
    }
    const result = await stream.result;
    closed = true;
    return result.code === 0 && result.signal === null ? chunks.join('') : null;
  };
  const output = Promise.race([read(), interrupted]).finally(() => {
    timeout.cancel();
    cancel();
  });
  return { output, cancel };
}
