import React, { useEffect, useMemo } from 'react';
import { models, useLLMChatSession } from 'react-native-executorch';
import { useFieldnote } from '@/src/FieldnoteContext';
import { registerWorkflowVisionGenerator } from '@/src/nativeWorkflowVisionRegistry';

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export default function NativeWorkflowVisionBridge() {
  const { setWorkflowVisionState } = useFieldnote();
  const modelConfig = useMemo(
    () => models.llm.LFM2_5_VL_450M.XNNPACK_8DA4W,
    [],
  );
  const session = useLLMChatSession(modelConfig, {
    resetOnTurn: true,
    generationConfig: { maxNewTokens: 256, temperature: 0.1 },
  });

  useEffect(() => {
    if (session.error) {
      registerWorkflowVisionGenerator(null, session.error.message);
      setWorkflowVisionState('error', session.downloadProgress, session.error.message);
      return;
    }
    if (!session.isReady || !session.sendMessage) {
      setWorkflowVisionState('loading', session.downloadProgress);
      return;
    }

    setWorkflowVisionState('ready', 100);
    registerWorkflowVisionGenerator(async (request) => {
      const content: Array<
        string | {
          kind: 'image';
          image: {
            data: Uint8Array;
            width: number;
            height: number;
            format: 'rgb';
            layout: 'hwc';
          };
        }
      > = [request.prompt];

      for (const item of request.images) {
        const frame = item.frame;
        const pixels = frame.rgbData ?? decodeRgbBase64(frame.rgbBase64 ?? '');
        if (pixels.byteLength !== frame.width * frame.height * 3) {
          throw new Error('The local vision frame has an invalid pixel size.');
        }
        content.push(`Image: ${item.label}`);
        content.push({
          kind: 'image',
          image: {
            data: pixels,
            width: frame.width,
            height: frame.height,
            format: 'rgb',
            layout: 'hwc',
          },
        });
      }

      const generationConfig = request.maxNewTokens
        ? { maxNewTokens: request.maxNewTokens, temperature: 0.1 }
        : undefined;
      const result = await session.sendMessage!(content, undefined, generationConfig);
      const lastAssistant = [...result.messages]
        .reverse()
        .find((message) => message.role === 'assistant');
      const output = lastAssistant?.content;
      if (typeof output === 'string') return output;
      if (Array.isArray(output)) {
        return output.filter((part): part is string => typeof part === 'string').join('');
      }
      return '';
    });
    return () => registerWorkflowVisionGenerator(null);
  }, [
    session.downloadProgress,
    session.error,
    session.isReady,
    session.sendMessage,
    setWorkflowVisionState,
  ]);

  return null;
}

function decodeRgbBase64(value: string): Uint8Array {
  if (!value || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    throw new Error('The local vision frame is not valid base64.');
  }
  const base64 = value.replace(/=+$/, '');
  const output = new Uint8Array(Math.floor((base64.length * 3) / 4));
  let buffer = 0;
  let bits = 0;
  let offset = 0;
  for (const character of base64) {
    const digit = BASE64_CHARS.indexOf(character);
    if (digit < 0) throw new Error('The local vision frame is not valid base64.');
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
