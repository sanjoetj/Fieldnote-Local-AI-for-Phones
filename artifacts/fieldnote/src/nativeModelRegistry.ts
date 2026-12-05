export interface NativeGeneratorOptions {
  maxNewTokens?: number;
  temperature?: number;
}

export type NativeGenerator = (
  prompt: string,
  options?: NativeGeneratorOptions,
) => Promise<string>;

let generator: NativeGenerator | null = null;

export function registerNativeGenerator(next: NativeGenerator | null): void {
  generator = next;
}

export function getNativeGenerator(): NativeGenerator | null {
  return generator;
}