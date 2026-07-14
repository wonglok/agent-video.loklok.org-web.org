// Backup worker — sends tick messages every 20 seconds
// The main thread listens and performs the actual file I/O

const INTERVAL_MS = 20_000;

let intervalId: number | null = null;

self.onmessage = (e: MessageEvent) => {
  const { type } = e.data;

  if (type === "start") {
    if (intervalId) return;

    // Tick immediately on start
    self.postMessage({ type: "tick" });

    intervalId = self.setInterval(() => {
      self.postMessage({ type: "tick" });
    }, INTERVAL_MS);
  }

  if (type === "stop") {
    if (intervalId !== null) {
      self.clearInterval(intervalId);
      intervalId = null;
    }
  }
};
