import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';

export function Screen({
  title,
  subtitle,
  children,
  scroll = true,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  scroll?: boolean;
}) {
  const colors = useColors();
  const content = (
    <View style={styles.content}>
      <View style={styles.heading}>
        <Text style={[styles.eyebrow, { color: colors.primary }]}>FIELDNOTE</Text>
        <Text style={[styles.title, { color: colors.foreground }]}>{title}</Text>
        {subtitle ? (
          <Text style={[styles.subtitle, { color: colors.mutedForeground }]}>{subtitle}</Text>
        ) : null}
      </View>
      {children}
    </View>
  );
  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]} edges={['top']}>
      {scroll ? (
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {content}
        </ScrollView>
      ) : (
        content
      )}
    </SafeAreaView>
  );
}

export function Card({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const colors = useColors();
  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: colors.card,
          borderColor: colors.border,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function SectionTitle({ children }: { children: React.ReactNode }) {
  const colors = useColors();
  return <Text style={[styles.sectionTitle, { color: colors.foreground }]}>{children}</Text>;
}

export function BodyText({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: StyleProp<TextStyle>;
}) {
  const colors = useColors();
  return (
    <Text style={[styles.body, { color: colors.mutedForeground }, style]}>
      {children}
    </Text>
  );
}

export function FieldInput({
  multiline = false,
  style,
  ...props
}: TextInputProps) {
  const colors = useColors();
  return (
    <TextInput
      placeholderTextColor={colors.mutedForeground}
      multiline={multiline}
      style={[
        styles.input,
        {
          backgroundColor: colors.card,
          color: colors.foreground,
          borderColor: colors.border,
          minHeight: multiline ? 96 : 50,
          textAlignVertical: multiline ? 'top' : 'center',
        },
        style,
      ]}
      {...props}
    />
  );
}

export function ActionButton({
  label,
  onPress,
  secondary = false,
  disabled = false,
  loading = false,
  style,
}: {
  label: string;
  onPress: () => void;
  secondary?: boolean;
  disabled?: boolean;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const colors = useColors();
  const background = secondary ? colors.secondary : colors.primary;
  const foreground = secondary ? colors.secondaryForeground : colors.primaryForeground;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled, busy: loading }}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: background, opacity: disabled ? 0.48 : pressed ? 0.84 : 1 },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={foreground} />
      ) : (
        <Text style={[styles.buttonText, { color: foreground }]}>{label}</Text>
      )}
    </Pressable>
  );
}

export function ToggleRow({
  title,
  detail,
  value,
  onChange,
  testID,
}: {
  title: string;
  detail?: string;
  value: boolean;
  onChange: (value: boolean) => void;
  testID?: string;
}) {
  const colors = useColors();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      onPress={() => onChange(!value)}
      style={styles.toggleRow}
    >
      <View style={styles.toggleCopy}>
        <Text style={[styles.rowTitle, { color: colors.foreground }]}>{title}</Text>
        {detail ? (
          <Text style={[styles.small, { color: colors.mutedForeground }]}>{detail}</Text>
        ) : null}
      </View>
      <View
        style={[
          styles.switchTrack,
          { backgroundColor: value ? colors.primary : colors.muted, borderColor: colors.border },
        ]}
      >
        <View
          style={[
            styles.switchThumb,
            {
              backgroundColor: colors.card,
              transform: [{ translateX: value ? 19 : 0 }],
            },
          ]}
        />
      </View>
    </Pressable>
  );
}

export function SmallLabel({ children }: { children: React.ReactNode }) {
  const colors = useColors();
  return <Text style={[styles.smallLabel, { color: colors.mutedForeground }]}>{children}</Text>;
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  scroll: { paddingBottom: 36 },
  content: { paddingHorizontal: 22, paddingTop: 18, gap: 16 },
  heading: { gap: 5, marginBottom: 4 },
  eyebrow: { fontSize: 10, fontWeight: '800', letterSpacing: 2.2 },
  title: { fontSize: 30, lineHeight: 36, fontWeight: '700', letterSpacing: -0.6 },
  subtitle: { fontSize: 14, lineHeight: 21, maxWidth: 400 },
  card: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 17,
    gap: 11,
  },
  sectionTitle: { fontSize: 16, lineHeight: 22, fontWeight: '700' },
  body: { fontSize: 14, lineHeight: 21 },
  small: { fontSize: 12, lineHeight: 17 },
  smallLabel: { fontSize: 11, fontWeight: '600', letterSpacing: 0.4 },
  rowTitle: { fontSize: 15, fontWeight: '600' },
  input: {
    borderWidth: 1,
    borderRadius: 13,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
  },
  button: {
    minHeight: 48,
    paddingHorizontal: 18,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: { fontSize: 14, fontWeight: '700' },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 7 },
  toggleCopy: { flex: 1, gap: 3 },
  switchTrack: {
    width: 45,
    height: 27,
    borderRadius: 15,
    borderWidth: 1,
    padding: 3,
    justifyContent: 'center',
  },
  switchThumb: { height: 19, width: 19, borderRadius: 11, elevation: 1 },
});