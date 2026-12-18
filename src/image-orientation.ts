import type {ImageContent} from "@earendil-works/pi-ai";

/**
 * Reads the EXIF orientation.
 *
 * Pi can keep the original bytes when no resize was needed, and layout must use
 * the same axes as Pi's PNG conversion.
 */
function orientation(exif: Buffer) {
  const tiff =
    exif.toString("ascii", 0, 6) === "Exif\0\0" ? exif.subarray(6) : exif;
  if (tiff.length < 8) return 1;

  const little = tiff.readUInt16BE() === 0x4949;
  const word = (i: number) =>
    little ? tiff.readUInt16LE(i) : tiff.readUInt16BE(i);
  if (word(2) !== 42) return 1;

  const start = little ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
  if (start + 2 > tiff.length) return 1;
  const end = Math.min(tiff.length, start + 2 + 12 * word(start));

  for (let i = start + 2; i + 12 <= end; i += 12) {
    if (word(i) !== 0x112 || word(i + 2) !== 3) continue;
    const value = word(i + 8);
    if (value >= 1 && value <= 8) return value;
  }

  return 1;
}

/**
 * Decodes only the requested bytes.
 *
 * WebP metadata can follow the pixels, so this avoids decoding the whole
 * attachment.
 */
function read(data: string, offset: number, length: number) {
  const start = Math.floor(offset / 3) * 4;
  const end = Math.ceil((offset + length) / 3) * 4;
  return Buffer.from(data.slice(start, end), "base64").subarray(offset % 3);
}

export function imageOrientation({data, mimeType}: ImageContent) {
  if (mimeType === "image/jpeg") {
    const header = read(data, 0, 96 * 1024);
    let i = 2;
    while (i + 4 <= header.length && header[i] === 0xff) {
      const end = i + 2 + header.readUInt16BE(i + 2);
      if (
        header[i + 1] === 0xe1 &&
        header.toString("ascii", i + 4, i + 10) === "Exif\0\0"
      ) {
        return orientation(header.subarray(i + 4, end));
      }
      if (header[i + 1] === 0xda) break;
      i = end;
    }
  }

  if (mimeType === "image/webp") {
    let offset = 12;
    for (let i = 0; i < 64; i++) {
      const chunk = read(data, offset, 8);
      if (chunk.length < 8) break;
      const size = chunk.readUInt32LE(4);
      if (chunk.toString("ascii", 0, 4) === "EXIF") {
        return orientation(read(data, offset + 8, Math.min(size, 65536)));
      }
      offset += 8 + size + (size % 2);
    }
  }

  return 1;
}
