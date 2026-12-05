import React, { useEffect, useState } from 'react';
import { Alert, Platform, StyleSheet, Text, View } from 'react-native';
import { ActionButton, BodyText, Card, FieldInput, Screen, SectionTitle, ToggleRow } from '@/components/FieldnoteUi';
import { useColors } from '@/hooks/useColors';
import { useFieldnote } from '@/src/FieldnoteContext';

export default function SettingsScreen() {
  const colors = useColors();
  const {
    settings,
    updateSettings,
    hasCloudKey,
    hasSandboxKey,
    setCloudApiKey,
    setSandboxApiKey,
    modelDownload,
    runtimeStatus,
    runtimeError,
    stats,
    startModelDownload,
    pauseDownload,
  } = useFieldnote();
  const [endpoint, setEndpoint] = useState(settings.cloudEndpoint);
  const [model, setModel] = useState(settings.cloudModel);
  const [apiKey, setApiKey] = useState('');
  const [e2bKeyDraft, setE2bKeyDraft] = useState('');
  const [modelUrl, setModelUrl] = useState(settings.modelUrl);
  const [checksum, setChecksum] = useState(settings.modelSha256);
  const [notice, setNotice] = useState('');
  const [e2bNotice, setE2bNotice] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setEndpoint(settings.cloudEndpoint);
    setModel(settings.cloudModel);
    setModelUrl(settings.modelUrl);
    setChecksum(settings.modelSha256);
  }, [settings]);

  const saveCloud = async () => {
    setSaving(true);
    try {
      await updateSettings({ cloudEndpoint: endpoint.trim(), cloudModel: model.trim() });
      if (apiKey.trim()) {
        await setCloudApiKey(apiKey);
        setNotice('Cloud settings saved. The key is kept in the native app’s secure storage.');
      } else {
        setNotice('Cloud settings saved.');
      }
      setApiKey('');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not save cloud settings.');
    } finally {
      setSaving(false);
    }
  };

  const saveE2bKey = async () => {
    setSaving(true);
    try {
      await setSandboxApiKey(e2bKeyDraft);
      setE2bKeyDraft('');
      setE2bNotice('E2B key saved in this phone’s SecureStore.');
    } catch (error) {
      setE2bNotice(error instanceof Error ? error.message : 'Could not save the E2B key.');
    } finally {
      setSaving(false);
    }
  };

  const saveModelSource = async () => {
    try {
      await updateSettings({ modelUrl: modelUrl.trim(), modelSha256: checksum.trim() });
      setNotice('Model source saved. The existing model will be checked against the new checksum.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not save model settings.');
    }
  };

  const handleModelAction = () => {
    if (modelDownload.status === 'downloading') {
      void pauseDownload();
      return;
    }
    void startModelDownload();
  };

  const forgetKey = () => {
    Alert.alert('Remove saved cloud key?', 'The key will be deleted from this phone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove key',
        style: 'destructive',
        onPress: () => {
          void setCloudApiKey('');
          setNotice('Saved cloud key removed.');
        },
      },
    ]);
  };

  const forgetE2bKey = () => {
    Alert.alert('Remove saved E2B key?', 'The key will be deleted from this phone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove key',
        style: 'destructive',
        onPress: () => {
          void setSandboxApiKey('');
          setE2bNotice('Saved E2B key removed.');
        },
      },
    ]);
  };

  return (
    <Screen
      title="Settings"
      subtitle="Manage the on-device assistant, optional cloud routing, and computer-use setup."
    >
      <Card>
        <SectionTitle>On-device model</SectionTitle>
        <View style={styles.statusLine}>
          <View
            style={[
              styles.statusDot,
              {
                backgroundColor:
                  runtimeStatus === 'ready'
                    ? colors.primary
                    : runtimeStatus === 'error'
                      ? colors.destructive
                      : colors.accent,
              },
            ]}
          />
          <Text style={[styles.statusText, { color: colors.foreground }]}>
            {modelDownload.status === 'ready'
              ? runtimeStatus === 'ready'
                ? 'Model loaded and ready'
                : runtimeStatus === 'error'
                  ? 'Model downloaded; native runtime unavailable'
                  : 'Loading model into memory…'
              : modelDownload.status === 'downloading'
                ? 'Downloading model files'
                : modelDownload.status === 'paused'
                  ? 'Download paused'
                  : 'No model installed'}
          </Text>
        </View>
        <BodyText>
          Gemma 4 E2B, 4-bit. The model file is about 2.5 GiB; allow around 3 GB free and use Wi-Fi.
          The download is resumable and its SHA-256 is checked before use.
        </BodyText>
        {modelDownload.status === 'downloading' ? (
          <View style={[styles.progressTrack, { backgroundColor: colors.muted }]}>
            <View
              style={[
                styles.progressFill,
                { backgroundColor: colors.primary, width: `${Math.max(2, modelDownload.progress)}%` },
              ]}
            />
          </View>
        ) : null}
        {modelDownload.status === 'downloading' ? (
          <Text style={[styles.progressText, { color: colors.mutedForeground }]}>
            {Math.round(modelDownload.progress)}% · Current file may be several gigabytes
          </Text>
        ) : null}
        {modelDownload.error ? (
          <Text style={[styles.error, { color: colors.destructive }]}>{modelDownload.error}</Text>
        ) : null}
        {runtimeError ? (
          <Text style={[styles.error, { color: colors.destructive }]}>
            {runtimeError}. The app remains usable with the clearly labeled local preview.
          </Text>
        ) : null}
        <ActionButton
          label={
            modelDownload.status === 'ready'
              ? 'Model downloaded'
              : modelDownload.status === 'downloading'
                ? 'Pause download'
                : modelDownload.status === 'paused'
                  ? 'Resume download'
                  : modelDownload.status === 'error'
                    ? 'Retry download'
                    : 'Download on-device model'
          }
          onPress={handleModelAction}
          disabled={modelDownload.status === 'ready'}
        />
        <Text style={[styles.hint, { color: colors.mutedForeground }]}>
          A native development build is required for actual inference. Expo Go and the web preview
          use the local mock until the native module is present.
        </Text>
      </Card>

      <Card>
        <SectionTitle>Model source</SectionTitle>
        <BodyText>
          Optional advanced settings. The tokenizer vocabulary is fetched from the published Gemma profile; its configuration ships with the app.
        </BodyText>
        <FieldInput
          value={modelUrl}
          onChangeText={setModelUrl}
          placeholder="HTTPS URL to a compatible .pte file"
          autoCapitalize="none"
          autoCorrect={false}
        />
        {Platform.OS === 'web' ? (
          <BodyText>Browser preview cannot save API keys. Use the native app to store one securely.</BodyText>
        ) : null}
        <FieldInput
          value={checksum}
          onChangeText={setChecksum}
          placeholder="64-character SHA-256"
          autoCapitalize="none"
          autoCorrect={false}
        />
        <ActionButton label="Save model source" secondary onPress={() => void saveModelSource()} />
      </Card>

      <Card>
        <SectionTitle>Optional cloud endpoint</SectionTitle>
        <BodyText>
          Cloud requests can include up to 12 chat messages, a saved memory summary capped at 3,000
          characters, and results from tools you enabled. Computer mode sends only the current
          message, with no earlier chat or saved memories.
        </BodyText>
        <FieldInput
          value={endpoint}
          onChangeText={setEndpoint}
          placeholder="https://your-host.example/v1"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
        />
        <FieldInput
          value={model}
          onChangeText={setModel}
          placeholder="CLOUD_MODEL"
          autoCapitalize="none"
          autoCorrect={false}
        />
        <FieldInput
          value={apiKey}
          onChangeText={setApiKey}
          placeholder={hasCloudKey ? 'Key saved securely — enter to replace' : 'API key (optional)'}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
        />
        <ActionButton
          label={saving ? 'Saving…' : 'Save cloud settings'}
          onPress={() => void saveCloud()}
          loading={saving}
        />
        {hasCloudKey ? (
          <ActionButton label="Remove saved key" secondary onPress={forgetKey} />
        ) : null}
        {notice ? <Text style={[styles.notice, { color: colors.primary }]}>{notice}</Text> : null}
      </Card>

      <Card>
        <SectionTitle>Remote computer · E2B</SectionTitle>
        <BodyText>
          When you approve Computer for a message, the cloud model may run one command in a fresh
          temporary Linux sandbox. Internet access is disabled. Only the current message is sent;
          saved memories, earlier chat, calendar, and phone files are not included. Returned text
          files appear in the reply for review. Your E2B key stays in this phone’s SecureStore and
          is sent over HTTPS with a sandbox request; the API server does not save it. E2B usage is
          billed to your E2B account.
        </BodyText>
        {Platform.OS === 'web' ? (
          <BodyText>Enter and store an E2B key in the native app. Browser preview cannot use SecureStore.</BodyText>
        ) : (
          <>
            <FieldInput
              value={e2bKeyDraft}
              onChangeText={setE2bKeyDraft}
              placeholder={hasSandboxKey ? 'E2B key saved — enter to replace' : 'E2B API key'}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
            />
            <ActionButton
              label={saving ? 'Saving…' : 'Save E2B key'}
              onPress={() => void saveE2bKey()}
              loading={saving}
              disabled={!e2bKeyDraft.trim()}
            />
            {hasSandboxKey ? (
              <ActionButton label="Remove saved E2B key" secondary onPress={forgetE2bKey} />
            ) : null}
          </>
        )}
        {e2bNotice ? <Text style={[styles.notice, { color: colors.primary }]}>{e2bNotice}</Text> : null}
      </Card>

      <Card>
        <SectionTitle>Routing and privacy</SectionTitle>
        <ToggleRow
          title="Force local"
          detail="Never send a request to the cloud, including explicit cloud requests."
          value={settings.forceLocal}
          onChange={(forceLocal) => void updateSettings({ forceLocal })}
        />
        <View style={[styles.stats, { borderTopColor: colors.border }]}>
          <View style={styles.stat}>
            <Text style={[styles.statNumber, { color: colors.primary }]}>{stats.local}</Text>
            <Text style={[styles.statLabel, { color: colors.mutedForeground }]}>local turns</Text>
          </View>
          <View style={styles.stat}>
            <Text style={[styles.statNumber, { color: colors.accent }]}>{stats.cloud}</Text>
            <Text style={[styles.statLabel, { color: colors.mutedForeground }]}>cloud turns</Text>
          </View>
          <View style={styles.stat}>
            <Text style={[styles.statNumber, { color: colors.primary }]}>{stats.sandbox}</Text>
            <Text style={[styles.statLabel, { color: colors.mutedForeground }]}>computer runs</Text>
          </View>
          <View style={styles.stat}>
            <Text style={[styles.statNumber, { color: colors.foreground }]}>{stats.totalTokens}</Text>
            <Text style={[styles.statLabel, { color: colors.mutedForeground }]}>estimated tokens</Text>
          </View>
        </View>
      </Card>

      <Text style={[styles.footer, { color: colors.mutedForeground }]}>
        Chat, memories, notes, and reminders are stored in Fieldnote’s local SQLite database.
        Calendar access is read-only. Computer tasks use temporary sandboxes and require per-message approval.
      </Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  statusLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  statusText: { fontSize: 14, fontWeight: '700', flex: 1 },
  progressTrack: { height: 7, borderRadius: 4, overflow: 'hidden' },
  progressFill: { height: 7, borderRadius: 4 },
  progressText: { fontSize: 11 },
  error: { fontSize: 12, lineHeight: 18 },
  hint: { fontSize: 11, lineHeight: 17 },
  notice: { fontSize: 12, lineHeight: 17 },
  stats: { flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 13 },
  stat: { flex: 1, alignItems: 'center', gap: 2 },
  statNumber: { fontSize: 17, fontWeight: '700' },
  statLabel: { fontSize: 10 },
  footer: { fontSize: 11, lineHeight: 16, paddingHorizontal: 4, paddingBottom: 10 },
});