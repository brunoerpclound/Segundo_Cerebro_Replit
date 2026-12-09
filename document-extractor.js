import { parentPort, workerData } from "node:worker_threads";
import { fileURLToPath } from "node:url";

const maxCharacters = 120_000;
const maxPages = 100;

async function extract({ extension, bytes, text }) {
  if (["jpg", "jpeg", "png"].includes(extension))
    return { outcome: "needs_ocr", text: "" };
  if (extension !== "pdf") {
    const content = (bytes ? new TextDecoder().decode(bytes) : text || "").replaceAll("\0", "");
    return {
      outcome: content.length > maxCharacters ? "partial" : "text",
      text: content.slice(0, maxCharacters),
    };
  }
  const { getDocument, InvalidPDFException, PasswordException } =
    await import("pdfjs-dist/legacy/build/pdf.mjs");
  const pdfModule = import.meta.resolve("pdfjs-dist/legacy/build/pdf.mjs");
  const resource = (directory) =>
    fileURLToPath(new URL("../../" + directory + "/", pdfModule)).replaceAll("\\", "/");
  const task = getDocument({
    data: bytes,
    standardFontDataUrl: resource("standard_fonts"),
    cMapUrl: resource("cmaps"),
    wasmUrl: resource("wasm"),
    disableFontFace: true,
    isOffscreenCanvasSupported: false,
    isImageDecoderSupported: false,
    stopAtErrors: true,
  });
  try {
    const pdf = await task.promise;
    let content = "";
    let truncated = pdf.numPages > maxPages;
    for (let number = 1; number <= Math.min(pdf.numPages, maxPages); number++) {
      const page = await pdf.getPage(number);
      const stream = page.streamTextContent().getReader();
      try {
        while (content.length <= maxCharacters) {
          const { done, value } = await stream.read();
          if (done) break;
          for (const part of value.items) {
            if (typeof part.str !== "string") continue;
            content += part.str.slice(0, maxCharacters + 1 - content.length);
            content += part.hasEOL ? "\n" : " ";
            if (content.length > maxCharacters) break;
          }
        }
        if (content.length > maxCharacters) {
          truncated = true;
          await stream.cancel();
          break;
        }
        content += "\n";
      } finally {
        stream.releaseLock();
        page.cleanup();
      }
    }
    const text = content.slice(0, maxCharacters).replaceAll("\0", "").trim();
    return { outcome: truncated ? "partial" : text ? "text" : "needs_ocr", text };
  } catch (error) {
    if (error instanceof PasswordException) return { error: "protected_pdf" };
    if (error instanceof InvalidPDFException || error instanceof Error && error.name === "FormatError")
      return { error: "invalid_pdf" };
    throw error;
  } finally {
    await task.destroy();
  }
}

try {
  parentPort.postMessage(await extract(workerData));
} catch {
  parentPort.postMessage({ error: "extraction_failed", retryable: true });
}
