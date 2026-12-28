import { crc32, inflateRawSync } from "node:zlib";

/** Readers for the file types that carry character cards: PNG text chunks and zip archives. */

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function isPng(data: Buffer): boolean {
  return data.length > 8 && data.subarray(0, 8).equals(PNG_SIGNATURE);
}

export function isZip(data: Buffer): boolean {
  return data.length > 4 && data.readUInt32LE(0) === 0x04034b50;
}

/** Returns the PNG's `tEXt` chunks. Keywords are lower-cased; the first of each wins. */
export function readPngText(data: Buffer): Map<string, string> {
  const out = new Map<string, string>();
  let offset = 8;
  while (offset + 12 <= data.length) {
    const length = data.readUInt32BE(offset);
    const type = data.toString("latin1", offset + 4, offset + 8);
    const start = offset + 8;
    const end = start + length;
    if (end + 4 > data.length) break;
    if (type === "tEXt") {
      const split = data.indexOf(0, start);
      if (split > start && split < end) {
        const keyword = data.toString("latin1", start, split).toLowerCase();
        if (!out.has(keyword)) out.set(keyword, data.toString("latin1", split + 1, end));
      }
    }
    if (type === "IEND") break;
    offset = end + 4;
  }
  return out;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

/**
 * Returns the PNG with these `tEXt` chunks. Existing text and EXIF data is dropped: it can hold
 * an older card, or details such as a location that should not travel with a shared file.
 */
export function writePngText(data: Buffer, text: Record<string, string>): Buffer {
  const parts: Buffer[] = [PNG_SIGNATURE];
  let offset = 8;
  while (offset + 12 <= data.length) {
    const end = offset + 12 + data.readUInt32BE(offset);
    const type = data.toString("latin1", offset + 4, offset + 8);
    if (type === "IEND" || end > data.length) break;
    if (!["tEXt", "zTXt", "iTXt", "eXIf"].includes(type)) parts.push(data.subarray(offset, end));
    offset = end;
  }
  for (const [key, value] of Object.entries(text)) {
    parts.push(pngChunk("tEXt", Buffer.from(`${key}\0${value}`, "latin1")));
  }
  parts.push(pngChunk("IEND", Buffer.alloc(0)));
  return Buffer.concat(parts);
}

export type ZipReader = {
  names: string[];
  /** Returns null when the file is missing, unreadable, or larger than `maxBytes`. */
  read(name: string, maxBytes: number): Buffer | null;
};

/** Minimal zip reader: stored and deflated entries, no encryption or zip64. */
export function openZip(data: Buffer): ZipReader {
  // The end-of-directory record is within the last 64 KB plus its own 22 bytes.
  const earliest = Math.max(0, data.length - 65_557);
  let eocd = -1;
  for (let i = data.length - 22; i >= earliest; i--) {
    if (data.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("This archive is damaged or incomplete.");

  type Entry = { flags: number; method: number; packed: number; size: number; offset: number };
  const entries = new Map<string, Entry>();
  const count = data.readUInt16LE(eocd + 10);
  let p = data.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    if (p + 46 > data.length || data.readUInt32LE(p) !== 0x02014b50) break;
    const nameLength = data.readUInt16LE(p + 28);
    const name = data.toString("utf8", p + 46, p + 46 + nameLength).replace(/\\/g, "/");
    entries.set(name, {
      flags: data.readUInt16LE(p + 8),
      method: data.readUInt16LE(p + 10),
      packed: data.readUInt32LE(p + 20),
      size: data.readUInt32LE(p + 24),
      offset: data.readUInt32LE(p + 42),
    });
    p += 46 + nameLength + data.readUInt16LE(p + 30) + data.readUInt16LE(p + 32);
  }

  return {
    names: Array.from(entries.keys()),
    read(name, maxBytes) {
      const e = entries.get(name);
      if (!e || e.flags & 1 || e.size > maxBytes) return null;
      if (e.offset + 30 > data.length || data.readUInt32LE(e.offset) !== 0x04034b50) return null;
      const start =
        e.offset + 30 + data.readUInt16LE(e.offset + 26) + data.readUInt16LE(e.offset + 28);
      const packed = data.subarray(start, start + e.packed);
      if (packed.length !== e.packed) return null;
      try {
        if (e.method === 0) return Buffer.from(packed);
        // The declared size can lie, so the limit is enforced while inflating too.
        if (e.method === 8) return inflateRawSync(packed, { maxOutputLength: maxBytes });
      } catch {
        return null;
      }
      return null;
    },
  };
}

/** Identifies an image from its bytes; file names and declared types are not trusted. */
export function sniffImageType(data: Buffer): string | null {
  if (isPng(data)) return "image/png";
  if (data.length > 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return "image/jpeg";
  const head = data.toString("latin1", 0, 12);
  if (head.startsWith("RIFF") && head.slice(8) === "WEBP") return "image/webp";
  if (head.startsWith("GIF8")) return "image/gif";
  if (head.slice(4) === "ftypavif") return "image/avif";
  return null;
}
