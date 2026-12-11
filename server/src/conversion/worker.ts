import { parentPort, workerData } from "node:worker_threads";
import {
  ConversionError,
  CanceledError,
  convertBook,
  type EngineProgress,
  type EngineRequest,
} from "./engine.js";

interface WorkerPayload {
  request: EngineRequest;
}

type ParentMessage = { type: "cancel" };

const port = parentPort;
if (!port) throw new Error("worker must run in a worker thread");
const channel = port;

const payload = workerData as WorkerPayload;
const request = payload.request;
let canceled = false;

channel.on("message", (message: ParentMessage) => {
  if (message?.type === "cancel") canceled = true;
});

function send(message: unknown): void {
  channel.postMessage(message);
}

async function main(): Promise<void> {
  try {
    const result = await convertBook(
      request,
      (progress: EngineProgress) => {
        send({ type: "progress", progress });
      },
      () => canceled,
    );
    send({ type: "done", result });
  } catch (err) {
    if (err instanceof CanceledError || canceled) {
      send({ type: "canceled" });
      return;
    }
    if (err instanceof ConversionError) {
      send({ type: "error", code: err.code, message: err.message });
      return;
    }
    const message = err instanceof Error ? err.message : "转换失败";
    send({ type: "error", code: "CONVERSION_FAILED", message: message.slice(0, 500) });
  }
}

void main();
