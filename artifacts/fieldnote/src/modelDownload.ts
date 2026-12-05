import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import { File } from 'expo-file-system';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex } from '@noble/hashes/utils';
import tokenizerConfig from '../assets/model/gemma-tokenizer-config.json';

export const GEMMA_TOKENIZER_URL =
  'https://huggingface.co/software-mansion/react-native-executorch-gemma-4/resolve/v0.9.0/e2b/tokenizer.json';
export const GEMMA_TOKENIZER_SHA256 =
  '23f2c12a98a259a87ba6b24df2750aa238f8f688935a9a89e1ce1e86ef7f095a';

export interface DownloadProgress {
  progress: number;
  asset: string;
  receivedBytes: number;
  totalBytes: number;
}

let activeDownload: FileSystem.DownloadResumable | null = null;
let pauseRequested = false;
const documentDirectory = FileSystem.documentDirectory;

export function getModelPaths() {
  if (!documentDirectory) throw new Error('The app document folder is unavailable.');
  const root = `${documentDirectory}fieldnote-model/`;
  return {
    directory: root,
    model: `${root}gemma4-e2b.pte`,
    tokenizer: `${root}tokenizer.json`,
    tokenizerConfig: `${root}tokenizer_config.json`,
  };
}

export async function downloadModelAssets(
  modelUrl: string,
  modelSha256: string,
  onProgress: (progress: DownloadProgress) => void,
): Promise<{ modelPath: string; tokenizerPath: string; tokenizerConfigPath: string }> {
  if (!modelUrl.trim()) throw new Error('The model download link is empty.');
  if (!/^[a-f0-9]{64}$/i.test(modelSha256.trim())) {
    throw new Error('A valid SHA-256 checksum is required before downloading.');
  }
  pauseRequested = false;
  const paths = getModelPaths();
  await FileSystem.makeDirectoryAsync(paths.directory, { intermediates: true });
  await FileSystem.writeAsStringAsync(
    paths.tokenizerConfig,
    JSON.stringify(tokenizerConfig),
  );
  const assets = [
    {
      name: 'Language model',
      url: modelUrl.trim(),
      target: paths.model,
      checksum: modelSha256.trim().toLowerCase(),
    },
    {
      name: 'Tokenizer',
      url: GEMMA_TOKENIZER_URL,
      target: paths.tokenizer,
      checksum: GEMMA_TOKENIZER_SHA256,
    },
  ];

  for (let index = 0; index < assets.length; index += 1) {
    if (pauseRequested) throw new Error('Download paused.');
    const asset = assets[index];
    const resumeKey = `fieldnote-model-resume-${index}`;
    const resumeData = await AsyncStorage.getItem(resumeKey);
    const existing = await FileSystem.getInfoAsync(asset.target);
    if (existing.exists && existing.size && existing.size > 0 && !resumeData) {
      if (asset.checksum && (await hashFile(asset.target)) !== asset.checksum) {
        await FileSystem.deleteAsync(asset.target, { idempotent: true });
      } else {
        onProgress({
          progress: ((index + 1) / assets.length) * 100,
          asset: asset.name,
          receivedBytes: existing.size ?? 0,
          totalBytes: existing.size ?? 0,
        });
        continue;
      }
    }
    activeDownload = FileSystem.createDownloadResumable(
      asset.url,
      asset.target,
      { sessionType: FileSystem.FileSystemSessionType.BACKGROUND },
      (state) => {
        const fraction =
          state.totalBytesExpectedToWrite > 0
            ? state.totalBytesWritten / state.totalBytesExpectedToWrite
            : 0;
        onProgress({
          progress: ((index + fraction) / assets.length) * 100,
          asset: asset.name,
          receivedBytes: state.totalBytesWritten,
          totalBytes: state.totalBytesExpectedToWrite,
        });
      },
      resumeData ?? undefined,
    );
    try {
      const result = await activeDownload.downloadAsync();
      if (pauseRequested || !result) {
        const savedResumeData = activeDownload.savable().resumeData;
        if (savedResumeData) await AsyncStorage.setItem(resumeKey, savedResumeData);
        activeDownload = null;
        throw new Error('Download paused.');
      }
      if (result.status < 200 || result.status >= 300) {
        throw new Error(`${asset.name} download failed with HTTP ${result.status}.`);
      }
      if (asset.checksum && (await hashFile(asset.target)) !== asset.checksum) {
        await FileSystem.deleteAsync(asset.target, { idempotent: true });
        throw new Error(`${asset.name} failed its SHA-256 check. The file was removed.`);
      }
      await AsyncStorage.removeItem(resumeKey);
    } catch (error) {
      if (activeDownload) {
        try {
          const saved = activeDownload.savable();
          if (saved.resumeData) await AsyncStorage.setItem(resumeKey, saved.resumeData);
        } catch {
          // An incomplete transfer can still be restarted if the platform cannot resume it.
        }
      }
      activeDownload = null;
      throw error;
    }
    activeDownload = null;
  }
  return {
    modelPath: paths.model,
    tokenizerPath: paths.tokenizer,
    tokenizerConfigPath: paths.tokenizerConfig,
  };
}

export async function pauseModelDownload(): Promise<void> {
  pauseRequested = true;
  if (!activeDownload) return;
  const paused = await activeDownload.pauseAsync();
  const resumeKey = activeDownload.fileUri.endsWith('gemma4-e2b.pte')
    ? 'fieldnote-model-resume-0'
    : activeDownload.fileUri.endsWith('tokenizer.json')
      ? 'fieldnote-model-resume-1'
      : 'fieldnote-model-resume-2';
  if (paused.resumeData) await AsyncStorage.setItem(resumeKey, paused.resumeData);
}

export async function modelFilesExist(): Promise<boolean> {
  const paths = getModelPaths();
  const [model, tokenizer, config] = await Promise.all([
    FileSystem.getInfoAsync(paths.model),
    FileSystem.getInfoAsync(paths.tokenizer),
    FileSystem.getInfoAsync(paths.tokenizerConfig),
  ]);
  return (
    model.exists &&
    (model.size ?? 0) > 0 &&
    tokenizer.exists &&
    (tokenizer.size ?? 0) > 0 &&
    config.exists &&
    (config.size ?? 0) > 0
  );
}

async function hashFile(uri: string): Promise<string> {
  const file = new File(uri);
  const handle = file.open();
  const hash = sha256.create();
  try {
    let chunksRead = 0;
    while ((handle.offset ?? 0) < (handle.size ?? 0)) {
      const chunk = handle.readBytes(4 * 1024 * 1024);
      if (!chunk.length) break;
      hash.update(chunk);
      chunksRead += 1;
      if (chunksRead % 8 === 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    }
    return bytesToHex(hash.digest());
  } finally {
    handle.close();
  }
}