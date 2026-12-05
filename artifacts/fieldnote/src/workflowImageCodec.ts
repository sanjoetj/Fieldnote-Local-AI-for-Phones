import jpeg from 'jpeg-js';
import UPNG from 'upng-js';
import type { WorkflowImageForModel, WorkflowVisionFrame } from './workflowTypes';

const FRAME_SIZE = 512;
const MAX_INPUT_PIXELS = 10_000_000;
const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

interface RgbaImage {
  data: Uint8Array;
  width: number;
  height: number;
}

export function normalizeWorkflowReferenceImage(
  image: WorkflowImageForModel,
): WorkflowVisionFrame {
  const bytes = decodeBase64(image.base64);
  const decoded = decodeImage(bytes, image.mimeType);
  if (
    decoded.width < 1 ||
    decoded.height < 1 ||
    decoded.width * decoded.height > MAX_INPUT_PIXELS ||
    decoded.data.length !== decoded.width * decoded.height * 4
  ) {
    throw new Error('The image reference has invalid dimensions or is too large to process on this device.');
  }

  return {
    rgbData: fitImageToRgbFrame(decoded),
    width: FRAME_SIZE,
    height: FRAME_SIZE,
    format: 'rgb',
  };
}

function decodeImage(bytes: Uint8Array, mimeType: string): RgbaImage {
  if (mimeType === 'image/jpeg') {
    const decoded = jpeg.decode(bytes, { useTArray: true });
    return {
      data: decoded.data,
      width: decoded.width,
      height: decoded.height,
    };
  }

  if (mimeType === 'image/png') {
    const buffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer;
    const decoded = UPNG.decode(buffer);
    const frames = UPNG.toRGBA8(decoded);
    if (!frames.length) throw new Error('The PNG reference could not be decoded.');
    return {
      data: new Uint8Array(frames[0]),
      width: decoded.width,
      height: decoded.height,
    };
  }

  if (mimeType === 'image/webp') {
    throw new Error('On-device image drafts support JPEG and PNG references. Convert this WebP image and add it again.');
  }
  throw new Error('On-device image drafts support JPEG and PNG references.');
}

function fitImageToRgbFrame(image: RgbaImage): Uint8Array {
  const scale = Math.min(FRAME_SIZE / image.width, FRAME_SIZE / image.height);
  const targetWidth = Math.max(1, Math.round(image.width * scale));
  const targetHeight = Math.max(1, Math.round(image.height * scale));
  const offsetX = Math.floor((FRAME_SIZE - targetWidth) / 2);
  const offsetY = Math.floor((FRAME_SIZE - targetHeight) / 2);
  const output = new Uint8Array(FRAME_SIZE * FRAME_SIZE * 3);
  output.fill(255);

  for (let y = 0; y < targetHeight; y += 1) {
    const sourceY = Math.max(0, (y + 0.5) * image.height / targetHeight - 0.5);
    const y0 = Math.floor(sourceY);
    const y1 = Math.min(image.height - 1, y0 + 1);
    const fy = sourceY - y0;
    for (let x = 0; x < targetWidth; x += 1) {
      const sourceX = Math.max(0, (x + 0.5) * image.width / targetWidth - 0.5);
      const x0 = Math.floor(sourceX);
      const x1 = Math.min(image.width - 1, x0 + 1);
      const fx = sourceX - x0;
      const targetIndex = ((offsetY + y) * FRAME_SIZE + offsetX + x) * 3;
      const topLeft = (y0 * image.width + x0) * 4;
      const topRight = (y0 * image.width + x1) * 4;
      const bottomLeft = (y1 * image.width + x0) * 4;
      const bottomRight = (y1 * image.width + x1) * 4;

      for (let channel = 0; channel < 3; channel += 1) {
        const upper = lerp(
          compositeOnWhite(image.data, topLeft, channel),
          compositeOnWhite(image.data, topRight, channel),
          fx,
        );
        const lower = lerp(
          compositeOnWhite(image.data, bottomLeft, channel),
          compositeOnWhite(image.data, bottomRight, channel),
          fx,
        );
        output[targetIndex + channel] = Math.round(lerp(upper, lower, fy));
      }
    }
  }
  return output;
}

function compositeOnWhite(data: Uint8Array, pixelIndex: number, channel: number): number {
  const alpha = data[pixelIndex + 3] / 255;
  return data[pixelIndex + channel] * alpha + 255 * (1 - alpha);
}

function lerp(start: number, end: number, amount: number): number {
  return start + (end - start) * amount;
}

function decodeBase64(value: string): Uint8Array {
  if (
    !value ||
    value.length > 1_600_000 ||
    value.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(value)
  ) {
    throw new Error('The image reference is not valid base64 or exceeds 1.2 MB.');
  }

  const output = new Uint8Array((value.length / 4) * 3 - (value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0));
  let buffer = 0;
  let bits = 0;
  let offset = 0;
  for (const character of value.replace(/=+$/, '')) {
    const digit = BASE64_CHARS.indexOf(character);
    if (digit < 0) throw new Error('The image reference is not valid base64.');
    buffer = (buffer << 6) | digit;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      output[offset] = (buffer >> bits) & 0xff;
      offset += 1;
    }
  }
  return output.subarray(0, offset);
}
