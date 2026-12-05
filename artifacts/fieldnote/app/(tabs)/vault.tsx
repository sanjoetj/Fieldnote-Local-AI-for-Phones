import React, { useEffect, useState } from 'react';
import { Alert, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSQLiteContext } from 'expo-sqlite';
import * as SecureStore from 'expo-secure-store';
import { ActionButton, BodyText, Card, FieldInput, Screen, SectionTitle, SmallLabel, ToggleRow } from '@/components/FieldnoteUi';
import { useColors } from '@/hooks/useColors';
import { deleteVaultAccount, readVaultAccounts, saveVaultAccount } from '@/src/vaultStore';
import type { WorkflowVaultAccount } from '@/src/workflowTypes';

export default function VaultScreen() {
  const colors = useColors();
  const db = useSQLiteContext();
  const [accounts, setAccounts] = useState<WorkflowVaultAccount[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [domain, setDomain] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [protectWithBiometrics, setProtectWithBiometrics] = useState(false);
  const [biometricsAvailable, setBiometricsAvailable] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');

  const reload = async () => setAccounts(await readVaultAccounts(db));
  useEffect(() => {
    setBiometricsAvailable(Platform.OS !== 'web' && SecureStore.canUseBiometricAuthentication());
    void reload().catch(() => setNotice('Could not load the device-local vault.'));
  }, [db]);

  const resetForm = () => {
    setEditingId(null);
    setLabel('');
    setDomain('');
    setUsername('');
    setPassword('');
    setProtectWithBiometrics(false);
    setNotice('');
  };

  const editAccount = (account: WorkflowVaultAccount) => {
    setEditingId(account.id);
    setLabel(account.label);
    setDomain(account.domain);
    setUsername('');
    setPassword('');
    setProtectWithBiometrics(account.requireBiometrics);
    setNotice('Leave either credential blank to keep the saved value.');
  };

  const submit = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const result = await saveVaultAccount(db, {
        id: editingId,
        label,
        domain,
        username,
        password,
        requireBiometrics: protectWithBiometrics,
      });
      await reload();
      resetForm();
      setNotice(
        result.biometricProtectionEnabled
          ? 'Saved in device secure storage. Biometric confirmation is required to unlock it.'
          : 'Saved in device secure storage. Secret values are not stored in the app database.',
      );
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'The vault account could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = (account: WorkflowVaultAccount) => {
    Alert.alert(
      'Delete this vault account?',
      `This permanently removes the saved credentials for ${account.label} and unlinks it from workflows.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete account',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              try {
                await deleteVaultAccount(db, account.id);
                await reload();
                if (editingId === account.id) resetForm();
                setNotice('Vault account deleted and unlinked from saved workflows.');
              } catch (error) {
                setNotice(error instanceof Error ? error.message : 'The vault account could not be deleted.');
              }
            })();
          },
        },
      ],
    );
  };

  return (
    <Screen
      title="Credential vault"
      subtitle="Keep app logins separate from workflow instructions. Secret values stay in your phone’s secure storage and are only typed into a remote app when you approve a run."
    >
      <Card>
        <SectionTitle>{editingId ? 'Update account' : 'Add an app account'}</SectionTitle>
        <BodyText>
          Fieldnote keeps the name and website in its local database. Username and password values are encrypted by the device and are never included in workflow prompts.
        </BodyText>
        <SmallLabel>ACCOUNT NAME</SmallLabel>
        <FieldInput
          accessibilityLabel="Account name"
          value={label}
          onChangeText={setLabel}
          placeholder="Work calendar"
          maxLength={80}
          autoCapitalize="words"
        />
        <SmallLabel>WEBSITE</SmallLabel>
        <FieldInput
          accessibilityLabel="Account website"
          value={domain}
          onChangeText={setDomain}
          placeholder="calendar.example.com"
          maxLength={253}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
        />
        <SmallLabel>USERNAME OR EMAIL</SmallLabel>
        <FieldInput
          accessibilityLabel="Vault account username"
          value={username}
          onChangeText={setUsername}
          placeholder={editingId ? 'Leave blank to keep saved value' : 'name@example.com'}
          maxLength={500}
          autoCapitalize="none"
          autoCorrect={false}
          textContentType="username"
        />
        <SmallLabel>PASSWORD</SmallLabel>
        <FieldInput
          accessibilityLabel="Vault account password"
          value={password}
          onChangeText={setPassword}
          placeholder={editingId ? 'Leave blank to keep saved value' : 'Enter password'}
          maxLength={2_000}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          textContentType="newPassword"
        />
        <ToggleRow
          title="Require Face ID or device biometrics"
          detail={
            biometricsAvailable
              ? 'Ask the device to authenticate before using this account in a run.'
              : 'Biometric authentication is unavailable; the credentials remain encrypted in device secure storage.'
          }
          value={protectWithBiometrics}
          onChange={setProtectWithBiometrics}
        />
        {notice ? (
          <Text accessibilityLiveRegion="polite" style={[styles.notice, { color: colors.mutedForeground }]}>
            {notice}
          </Text>
        ) : null}
        <ActionButton
          label={saving ? 'Saving securely…' : editingId ? 'Save account changes' : 'Save app account'}
          onPress={() => void submit()}
          loading={saving}
        />
        {editingId ? (
          <ActionButton label="Cancel editing" secondary onPress={resetForm} />
        ) : null}
      </Card>

      <Card>
        <View style={styles.sectionHeader}>
          <SectionTitle>Saved accounts</SectionTitle>
          <Text style={[styles.count, { color: colors.mutedForeground }]}>{accounts.length}</Text>
        </View>
        {Platform.OS === 'web' ? (
          <BodyText>Open Fieldnote on your phone to create or unlock device-local accounts.</BodyText>
        ) : accounts.length ? (
          accounts.map((account) => (
            <View key={account.id} style={[styles.accountRow, { borderTopColor: colors.border }]}>
              <View style={styles.accountCopy}>
                <Text style={[styles.accountName, { color: colors.foreground }]}>{account.label}</Text>
                <Text style={[styles.accountDomain, { color: colors.mutedForeground }]}>{account.domain}</Text>
                <Text style={[styles.accountDomain, { color: colors.mutedForeground }]}>
                  {account.requireBiometrics ? 'Biometric unlock enabled' : 'Device secure storage'}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Edit ${account.label}`}
                onPress={() => editAccount(account)}
                style={styles.rowAction}
              >
                <Text style={[styles.rowActionText, { color: colors.primary }]}>Edit</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Delete ${account.label}`}
                onPress={() => confirmDelete(account)}
                style={styles.rowAction}
              >
                <Text style={[styles.rowActionText, { color: colors.primary }]}>Delete</Text>
              </Pressable>
            </View>
          ))
        ) : (
          <BodyText>No app accounts saved. Add one above to link it to a workflow.</BodyText>
        )}
      </Card>
      <View style={styles.footer}>
        <Text style={[styles.footerText, { color: colors.mutedForeground }]}>
          Studio uses on-device vision by default. Choose cloud for a run or approve a handoff to send its task, reference images, and screenshots to the configured cloud model. After the first vault field, no more screenshots or reference images are sent to a model. Vault values are typed into the temporary desktop and are never included in model prompts.
        </Text>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  count: { fontSize: 12, fontWeight: '700' },
  accountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 13,
    gap: 10,
  },
  accountCopy: { flex: 1, gap: 3 },
  accountName: { fontSize: 14, fontWeight: '700' },
  accountDomain: { fontSize: 11, lineHeight: 15 },
  rowAction: { padding: 7 },
  rowActionText: { fontSize: 12, fontWeight: '700' },
  notice: { fontSize: 12, lineHeight: 17 },
  footer: { paddingHorizontal: 5, paddingBottom: 14 },
  footerText: { fontSize: 11, lineHeight: 16, textAlign: 'center' },
});
