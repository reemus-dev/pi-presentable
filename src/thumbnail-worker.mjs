/// <reference types="node" />
import {parentPort} from "node:worker_threads";
import photon from "@silvia-odwyer/photon-node";

// Let codec failures end this worker rather than reuse a trapped WASM instance.
parentPort?.on("message", compose);

/** @param {import("./thumbnails.js").ThumbnailStrip} strip */
function compose({width, height, tiles}) {
  const canvas = new Uint32Array(width * height);

  for (const tile of tiles) {
    const source = photon.PhotonImage.new_from_byteslice(
      Buffer.from(tile.data, "base64"),
    );

    const swap = tile.orientation >= 5;
    const image = photon.resize(
      source,
      swap ? tile.height : tile.width,
      swap ? tile.width : tile.height,
      photon.SamplingFilter.Lanczos3,
    );
    source.free();

    // Orient while placing the reduced pixels, which avoids a second full-size
    // copy.
    const pixels = new Uint32Array(image.get_raw_pixels().buffer);
    image.free();
    const flipX = [2, 3, 6, 7].includes(tile.orientation);
    const flipY = [3, 4, 7, 8].includes(tile.orientation);

    for (let y = 0; y < tile.height; y++) {
      const row = flipY ? tile.height - 1 - y : y;
      for (let x = 0; x < tile.width; x++) {
        const col = flipX ? tile.width - 1 - x : x;
        const from = swap ? col * tile.height + row : row * tile.width + col;
        canvas[y * width + tile.x + x] = pixels[from];
      }
    }
  }

  const strip = new photon.PhotonImage(
    new Uint8Array(canvas.buffer),
    width,
    height,
  );
  const png = strip.get_bytes();
  strip.free();
  parentPort?.postMessage(Buffer.from(png).toString("base64"), []);
}
