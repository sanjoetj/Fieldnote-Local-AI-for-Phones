import React, { useEffect, useRef, useState } from 'react';
import {
  FlatList,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useFieldnote } from '@/src/FieldnoteContext';
import type { AgentMessage } from '@/src/types';

export default function ChatScreen() {
  const colors = useColors();
  const {
    messages,
    sendMessage,
    busy,
    runtimeStatus,
    settings,
    hasSandboxKey,
  } = useFieldnote();
  const [draft, setDraft] = useState('');
  const [computerMode, setComputerMode] = useState(false);
  const listRef = useRef<FlatList<AgentMessage>>(null);
  const computerReady =
    settings.tools.sandbox &&
    hasSandboxKey &&
    Platform.OS !== 'web' &&
    !settings.forceLocal;

  useEffect(() => {
    if (!computerReady) setComputerMode(false);
  }, [computerReady]);

  useEffect(() => {
    const timer = setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 80);
    return () => clearTimeout(timer);
  }, [messages.length, busy]);

  const submit = async () => {
    const text = draft.trim();
    if (!text || busy) return;
    setDraft('');
    const approvedComputer = computerMode;
    setComputerMode(false);
    await sendMessage(text, approvedComputer);
  };

  return (
    <SafeAreaView
      edges={['top']}
      style={[styles.safe, { backgroundColor: colors.background }]}
    >
      <View style={styles.topbar}>
        <View>
          <Text style={[styles.eyebrow, { color: colors.primary }]}>FIELDNOTE</Text>
              <Text style={[styles.title, { color: colors.foreground }]}>AI that starts on your device.</Text>
        </View>
        <View style={[styles.status, { backgroundColor: colors.secondary }]}>
          <View
            style={[
              styles.dot,
              { backgroundColor: runtimeStatus === 'ready' ? colors.primary : colors.accent },
            ]}
          />
          <Text style={[styles.statusText, { color: colors.secondaryForeground }]}>
            {runtimeStatus === 'ready'
              ? 'On-device ready'
              : runtimeStatus === 'loading'
                ? 'Loading model'
                : runtimeStatus === 'error'
                  ? 'Model unavailable'
                  : 'Preview only'}
          </Text>
        </View>
      </View>

      <KeyboardAvoidingView
        style={styles.fill}
        behavior="padding"
        keyboardVerticalOffset={0}
      >
        <FlatList
          ref={listRef}
          data={messages}
          keyExtractor={(item) => item.id}
          contentContainerStyle={[
            styles.messageList,
            messages.length === 0 ? styles.emptyList : null,
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          keyboardDismissMode="interactive"
          ListEmptyComponent={
            <View style={styles.welcome}>
              <View style={[styles.welcomeMark, { backgroundColor: colors.secondary }]}>
                <Feather name="feather" size={25} color={colors.primary} />
              </View>
              <Text style={[styles.welcomeTitle, { color: colors.foreground }]}>
                Your model. Your device.
              </Text>
              <Text style={[styles.welcomeText, { color: colors.mutedForeground }]}>
                When the on-device model is ready, it can handle requests locally. Replies show whether they ran here or through your optional cloud model.
              </Text>
            </View>
          }
          renderItem={({ item }) => (
            <MessageBubble message={item} colors={colors} />
          )}
          onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: true })}
          ListFooterComponent={
            busy ? (
              <View style={styles.thinking}>
                <View style={[styles.thinkingDot, { backgroundColor: colors.primary }]} />
                <Text style={[styles.thinkingText, { color: colors.mutedForeground }]}>
                  Thinking…
                </Text>
              </View>
            ) : null
          }
        />

        <View style={[styles.composerWrap, { borderTopColor: colors.border }]}>
          <View style={styles.computerRow}>
            <Pressable
              accessibilityRole="switch"
              accessibilityState={{ checked: computerMode, disabled: !computerReady || busy }}
              accessibilityLabel="Approve Computer mode for one message"
              testID="computer-mode-approval"
              disabled={!computerReady || busy}
              onPress={() => setComputerMode((current) => !current)}
              style={({ pressed }) => [
                styles.computerButton,
                {
                  backgroundColor: computerMode ? colors.primary : colors.secondary,
                  opacity: !computerReady || busy ? 0.5 : pressed ? 0.8 : 1,
                },
              ]}
            >
              <Feather
                name="terminal"
                size={13}
                color={computerMode ? colors.primaryForeground : colors.secondaryForeground}
              />
              <Text
                style={[
                  styles.computerButtonText,
                  { color: computerMode ? colors.primaryForeground : colors.secondaryForeground },
                ]}
              >
                {computerMode ? 'Computer approved' : 'Computer'}
              </Text>
            </Pressable>
            <Text style={[styles.computerHint, { color: colors.mutedForeground }]}>
              {computerMode
                ? 'This message only goes to the cloud; no chat history or saved memories.'
                : computerReady
                  ? 'Off by default. Tap to approve a remote task for this message.'
                  : settings.forceLocal
                    ? 'Force local is on.'
                    : Platform.OS === 'web'
                      ? 'Use the native app to configure SecureStore.'
                      : 'Enable Remote computer in Tools and add an E2B key in Settings.'}
            </Text>
          </View>
          <View
            style={[
              styles.composer,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}
          >
            <TextInput
              accessibilityLabel="Message Fieldnote"
              value={draft}
              onChangeText={setDraft}
              placeholder="Write a thought or ask for help…"
              placeholderTextColor={colors.mutedForeground}
              multiline
              maxLength={8000}
              returnKeyType="default"
              style={[styles.input, { color: colors.foreground }]}
              onSubmitEditing={() => void submit()}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Send message"
              disabled={!draft.trim() || busy}
              onPress={() => void submit()}
              style={({ pressed }) => [
                styles.sendButton,
                {
                  backgroundColor: colors.primary,
                  opacity: !draft.trim() || busy ? 0.45 : pressed ? 0.82 : 1,
                },
              ]}
            >
              <Feather name="arrow-up" size={19} color={colors.primaryForeground} />
            </Pressable>
          </View>
          <Text style={[styles.privacyLine, { color: colors.mutedForeground }]}>
            Local by default · Computer requires one-message approval
          </Text>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function MessageBubble({
  message,
  colors,
}: {
  message: AgentMessage;
  colors: ReturnType<typeof useColors>;
}) {
  const user = message.role === 'user';
  return (
    <View style={[styles.messageRow, user ? styles.userRow : null]}>
      <View
        style={[
          styles.bubble,
          user
            ? { backgroundColor: colors.primary, borderColor: colors.primary }
            : { backgroundColor: colors.card, borderColor: colors.border },
        ]}
      >
        <Text
          selectable
          style={[
            styles.messageText,
            { color: user ? colors.primaryForeground : colors.foreground },
          ]}
        >
          {message.content}
        </Text>
        {!user && message.route ? (
          <View style={[styles.routeChip, { backgroundColor: colors.secondary }]}>
            <Feather
              name={
                message.route === 'local'
                  ? 'smartphone'
                  : message.route === 'sandbox'
                    ? 'terminal'
                    : 'cloud'
              }
              size={11}
              color={colors.primary}
            />
            <Text style={[styles.routeText, { color: colors.secondaryForeground }]}>
              {message.route === 'local'
                ? 'On device'
                : message.route === 'sandbox'
                  ? 'Computer'
                  : 'Cloud'}
            </Text>
            {message.reason ? (
              <Text style={[styles.routeReason, { color: colors.mutedForeground }]}>
                · {message.reason}
              </Text>
            ) : null}
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  fill: { flex: 1 },
  topbar: {
    paddingHorizontal: 22,
    paddingTop: 12,
    paddingBottom: 14,
    alignItems: 'flex-start',
    gap: 8,
  },
  eyebrow: { fontSize: 9, fontWeight: '800', letterSpacing: 2 },
  title: { marginTop: 4, fontSize: 22, fontWeight: '700', letterSpacing: -0.5 },
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 7,
    paddingHorizontal: 9,
    borderRadius: 20,
  },
  dot: { width: 6, height: 6, borderRadius: 3 },
  statusText: { fontSize: 10, fontWeight: '600' },
  messageList: { paddingHorizontal: 18, paddingTop: 12, paddingBottom: 20, gap: 12 },
  emptyList: { flexGrow: 1, justifyContent: 'center' },
  welcome: { alignItems: 'center', paddingHorizontal: 22, gap: 12 },
  welcomeMark: {
    width: 58,
    height: 58,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 3,
  },
  welcomeTitle: { fontSize: 20, fontWeight: '700', textAlign: 'center' },
  welcomeText: { fontSize: 14, lineHeight: 21, textAlign: 'center', maxWidth: 290 },
  messageRow: { alignItems: 'flex-start' },
  userRow: { alignItems: 'flex-end' },
  bubble: {
    maxWidth: '90%',
    borderWidth: 1,
    borderRadius: 19,
    paddingHorizontal: 15,
    paddingVertical: 12,
    gap: 10,
  },
  messageText: { fontSize: 15, lineHeight: 22 },
  routeChip: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 5,
    borderRadius: 20,
    paddingHorizontal: 8,
    paddingVertical: 5,
    maxWidth: '100%',
  },
  routeText: { fontSize: 10, fontWeight: '700' },
  routeReason: { fontSize: 10, flexShrink: 1 },
  thinking: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 12 },
  thinkingDot: { width: 7, height: 7, borderRadius: 4 },
  thinkingText: { fontSize: 12 },
  composerWrap: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8, borderTopWidth: 1 },
  computerRow: { flexDirection: 'row', alignItems: 'center', gap: 9, marginBottom: 9 },
  computerButton: {
    minHeight: 32,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 12,
    paddingHorizontal: 10,
  },
  computerButtonText: { fontSize: 11, fontWeight: '700' },
  computerHint: { flex: 1, fontSize: 10, lineHeight: 14 },
  composer: {
    borderWidth: 1,
    borderRadius: 20,
    minHeight: 52,
    maxHeight: 150,
    flexDirection: 'row',
    alignItems: 'flex-end',
    padding: 5,
    gap: 8,
  },
  input: { flex: 1, minHeight: 40, maxHeight: 138, paddingHorizontal: 11, paddingTop: 10, fontSize: 15 },
  sendButton: {
    width: 40,
    height: 40,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 1,
  },
  privacyLine: { textAlign: 'center', marginTop: 7, fontSize: 10 },
});