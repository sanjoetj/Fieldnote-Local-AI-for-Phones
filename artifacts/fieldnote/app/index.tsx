import React from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { Redirect } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { ActionButton, BodyText, Card, Screen, SectionTitle } from '@/components/FieldnoteUi';
import { useColors } from '@/hooks/useColors';
import { useFieldnote } from '@/src/FieldnoteContext';

export default function WelcomeScreen() {
  const colors = useColors();
  const { settingsLoaded, settings, finishOnboarding } = useFieldnote();

  if (!settingsLoaded) {
    return (
      <View style={[styles.loading, { backgroundColor: colors.background }]}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }
  if (settings.hasOnboarded) return <Redirect href="/(tabs)" />;

  return (
    <Screen
      title="AI on your device. Apps under your control."
      subtitle="An on-device model, a device-protected credential vault, and reusable computer workflows for most apps you can access through a browser or desktop."
    >
      <View style={[styles.hero, { backgroundColor: colors.secondary }]}>
        <View style={[styles.heroIcon, { backgroundColor: colors.card }]}>
          <Feather name="feather" size={27} color={colors.primary} />
        </View>
        <Text style={[styles.heroWord, { color: colors.secondaryForeground }]}>FIELDNOTE</Text>
        <Text style={[styles.heroCaption, { color: colors.mutedForeground }]}>
          ON-DEVICE AI · SECURE VAULT · COMPUTER USE
        </Text>
      </View>

      <Card>
        <SectionTitle>Built around your control</SectionTitle>
        <BodyText>
          Chat uses the on-device model when its native runtime is ready. Approved Studio runs use on-device vision by default; the configured cloud model is used only when you choose it or approve a handoff.
        </BodyText>
        <View style={styles.featureRow}>
          <Feather name="smartphone" size={16} color={colors.primary} />
          <Text style={[styles.featureText, { color: colors.foreground }]}>
            On-device model, with a clear status for every reply
          </Text>
        </View>
        <View style={styles.featureRow}>
          <Feather name="lock" size={16} color={colors.primary} />
          <Text style={[styles.featureText, { color: colors.foreground }]}>
            Credential vault keeps secret values out of workflow prompts
          </Text>
        </View>
        <View style={styles.featureRow}>
          <Feather name="monitor" size={16} color={colors.primary} />
          <Text style={[styles.featureText, { color: colors.foreground }]}>
            Reusable templates for computer-use tasks, without an app-specific integration
          </Text>
        </View>
        <View style={styles.featureRow}>
          <Feather name="check-circle" size={16} color={colors.primary} />
          <Text style={[styles.featureText, { color: colors.foreground }]}>
            Review every run; approve consequential changes
          </Text>
        </View>
      </Card>

      <ActionButton label="Get started" onPress={() => void finishOnboarding()} />
      <Text style={[styles.footnote, { color: colors.mutedForeground }]}>
        Computer use is for apps accessible in a browser or desktop session; mobile-only apps or apps that block remote input may not work. Real on-device inference needs a native build; the preview uses a local mock.
      </Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  hero: {
    minHeight: 188,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  heroIcon: {
    height: 58,
    width: 58,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  heroWord: { fontSize: 11, letterSpacing: 3.2, fontWeight: '800' },
  heroCaption: { fontSize: 13 },
  featureRow: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingTop: 1 },
  featureText: { fontSize: 13, fontWeight: '500', flex: 1 },
  footnote: { fontSize: 12, lineHeight: 18, textAlign: 'center', paddingHorizontal: 10 },
});