import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { Card, Screen, SectionTitle } from '@/components/FieldnoteUi';
import { useColors } from '@/hooks/useColors';

export default function MoreScreen() {
  const colors = useColors();
  const router = useRouter();

  return (
    <Screen
      title="More"
      subtitle="Personal context and app controls."
    >
      <Card>
        <SectionTitle>Personal context</SectionTitle>
        <MenuRow
          icon="bookmark"
          title="Memory"
          detail="Review and edit facts Fieldnote can use."
          onPress={() => router.push('/memory')}
        />
        <MenuRow
          icon="tool"
          title="Notes, reminders & tools"
          detail="Manage local notes, reminders, calendar access, and computer permissions."
          onPress={() => router.push('/tools')}
        />
      </Card>

      <Card>
        <SectionTitle>App controls</SectionTitle>
        <MenuRow
          icon="settings"
          title="AI and app settings"
          detail="Check on-device model status, cloud options, and computer-use setup."
          onPress={() => router.push('/settings')}
        />
      </Card>

      <Text style={[styles.footer, { color: colors.mutedForeground }]}>
        Your model, vault, and computer workflows have separate controls.
      </Text>
    </Screen>
  );

  function MenuRow({
    icon,
    title,
    detail,
    onPress,
  }: {
    icon: React.ComponentProps<typeof Feather>['name'];
    title: string;
    detail: string;
    onPress: () => void;
  }) {
    return (
      <Pressable
        accessibilityRole="button"
        onPress={onPress}
        style={({ pressed }) => [
          styles.row,
          { borderTopColor: colors.border, opacity: pressed ? 0.72 : 1 },
        ]}
      >
        <View style={[styles.iconWrap, { backgroundColor: colors.secondary }]}>
          <Feather name={icon} size={17} color={colors.primary} />
        </View>
        <View style={styles.rowCopy}>
          <Text style={[styles.rowTitle, { color: colors.foreground }]}>{title}</Text>
          <Text style={[styles.rowDetail, { color: colors.mutedForeground }]}>{detail}</Text>
        </View>
        <Feather name="chevron-right" size={18} color={colors.mutedForeground} />
      </Pressable>
    );
  }
}

const styles = StyleSheet.create({
  row: {
    minHeight: 68,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  iconWrap: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowCopy: { flex: 1, gap: 3 },
  rowTitle: { fontSize: 14, fontWeight: '700' },
  rowDetail: { fontSize: 11, lineHeight: 16 },
  footer: { paddingHorizontal: 8, paddingBottom: 16, fontSize: 11, lineHeight: 16, textAlign: 'center' },
});
