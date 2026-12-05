declare module 'jpeg-js' {
  interface DecodedJpeg {
    data: Uint8Array;
    width: number;
    height: number;
  }

  const jpeg: {
    decode(input: Uint8Array, options?: { useTArray?: boolean }): DecodedJpeg;
  };
  export default jpeg;
}

declare module 'upng-js' {
  interface DecodedPng {
    width: number;
    height: number;
  }

  const UPNG: {
    decode(input: ArrayBuffer): DecodedPng;
    toRGBA8(input: DecodedPng): ArrayBuffer[];
  };
  export default UPNG;
}
