import React, { useEffect, useMemo } from 'react';
import { models, useLLMChatSession } from 'react-native-executorch';
import { getModelPaths } from '@/src/modelDownload';
import { registerNativeGenerator } from '@/src/nativeModelRegistry';
import { useFieldnote } from '@/src/FieldnoteContext';

export default function NativeModelBridge() {
  const { setRuntimeState } = useFieldnote();
  const paths = useMemo(() => getModelPaths(), []);
  const modelConfig = useMemo(
    () => ({
      ...models.llm.GEMMA4_E2B.XNNPACK_8DA4W,
      modelPath: paths.model,
      tokenizerPath: paths.tokenizer,
      tokenizerConfigPath: paths.tokenizerConfig,
    }),
    [paths],
  );
  const session = useLLMChatSession(modelConfig, {
    resetOnTurn: true,
    generationConfig: { maxNewTokens: 512, temperature: 0.6 },
  });

  useEffect(() => {
    if (session.error) {
      registerNativeGenerator(null);
      setRuntimeState('error', session.error.message);
      return;
    }
    if (!session.isReady || !session.sendMessage) {
      setRuntimeState('loading');
      return;
    }
    setRuntimeState('ready');
    registerNativeGenerator(async (prompt, options) => {
      const generationConfig = options
        ? {
            maxNewTokens: options.maxNewTokens,
            temperature: options.temperature,
          }
        : undefined;
      const result = await session.sendMessage!(prompt, undefined, generationConfig);
      const lastAssistant = [...result.messages]
        .reverse()
        .find((message) => message.role === 'assistant');
      const content = lastAssistant?.content;
      if (typeof content === 'string') return content;
      if (Array.isArray(content)) {
        return content.filter((part): part is string => typeof part === 'string').join('');
      }
      return '';
    });
    return () => registerNativeGenerator(null);
  }, [session.error, session.isReady, session.sendMessage, setRuntimeState]);

  return null;
}