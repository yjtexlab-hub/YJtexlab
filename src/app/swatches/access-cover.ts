async function unpackCatalog(payload: { catalogGzip?: unknown }) {
  if (typeof payload?.catalogGzip !== "string") return;
  try {
    const bytes = Uint8Array.from(atob(payload.catalogGzip), char => char.charCodeAt(0));
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    return await new Response(stream).json();
  } catch { /* Keep the accepted session. The client can read the regular catalog. */ }
}

// The login is successful as soon as the bounded metadata line arrives.
export async function readAccessCover(response: Response, metadataLimit = 2048) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Missing access response");
  let buffer: Uint8Array = new Uint8Array(0);
  async function line(limit: number) {
    const decoder = new TextDecoder();
    let text = "";
    let bytes = 0;
    for (;;) {
      const end = buffer.indexOf(10);
      const part = end < 0 ? buffer : buffer.subarray(0, end);
      bytes += part.length;
      if (bytes > limit) throw new Error("Invalid access frame");
      text += decoder.decode(part, { stream: end < 0 });
      if (end >= 0) {
        buffer = buffer.subarray(end + 1);
        return text;
      }
      const chunk = await reader!.read();
      if (chunk.done) throw new Error("Short access frame");
      buffer = chunk.value;
    }
  }
  try {
    const earlyRow = response.headers.get("X-Swatches-Cover-Version") === "2";
    const result = JSON.parse(await line(earlyRow ? 2048 : metadataLimit));
    const catalogRecord = earlyRow ? line(512 * 1024).then(text => JSON.parse(text)) : undefined;
    const catalog = catalogRecord?.then(unpackCatalog).catch(() => undefined);
    const image = (async (): Promise<Blob | undefined> => {
      try {
        if (catalogRecord) await catalogRecord;
        const size = Number(await line(8));
        if (!Number.isSafeInteger(size) || size < 1 || size > 768 * 1024) return;
        const bytes = new Uint8Array(size);
        let used = buffer.length;
        if (used > size) return;
        bytes.set(buffer);
        while (used < size) {
          const part = await reader.read();
          if (part.done || used + part.value.length > size) return;
          bytes.set(part.value, used);
          used += part.value.length;
        }
        // Read the closing frame too. Canceling immediately after the last
        // image byte makes Chrome report a successfully delivered login as aborted.
        const end = await reader.read();
        return end.done ? new Blob([bytes]) : undefined;
      } catch { return; }
      finally { await reader.cancel().catch(() => undefined); }
    })();
    if (!earlyRow && typeof result.catalogGzip === "string") {
      result.catalog = await unpackCatalog(result);
      delete result.catalogGzip;
    }
    const cancel = () => { void reader.cancel().catch(() => undefined); };
    // An image timeout or a resize must not discard the pending inventory line.
    const discardImage = catalogRecord ? () => { void catalogRecord.then(cancel, cancel); } : cancel;
    return { result, catalog, image, cancel, discardImage };
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  }
}
