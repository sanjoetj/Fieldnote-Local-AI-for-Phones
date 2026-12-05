import * as SecureStore from 'expo-secure-store';
import type { SQLiteDatabase } from 'expo-sqlite';
import { Platform } from 'react-native';
import type { WorkflowSecretField, WorkflowVaultAccount } from './workflowTypes';

const VAULT_PREFIX = 'fieldnote-workflow-vault-v1-';

interface VaultCredentials {
  username: string;
  password: string;
}

interface VaultRow {
  id: string;
  label: string;
  domain: string;
  require_biometrics: number;
  created_at: string;
  updated_at: string;
}

export async function readVaultAccounts(db: SQLiteDatabase): Promise<WorkflowVaultAccount[]> {
  const rows = await db.getAllAsync<VaultRow>(
    'SELECT id, label, domain, require_biometrics, created_at, updated_at FROM vault_accounts ORDER BY label COLLATE NOCASE',
  );
  return rows.map((row) => ({
    id: row.id,
    label: row.label,
    domain: row.domain,
    requireBiometrics: row.require_biometrics === 1,
  }));
}

export async function saveVaultAccount(
  db: SQLiteDatabase,
  input: {
    id: string | null;
    label: string;
    domain: string;
    username: string;
    password: string;
    requireBiometrics: boolean;
  },
): Promise<{ id: string; biometricProtectionEnabled: boolean }> {
  if (Platform.OS === 'web') {
    throw new Error('The encrypted app-account vault is available in the native Fieldnote app only.');
  }
  const label = input.label.trim().slice(0, 80);
  const domain = normalizeDomain(input.domain);
  if (!label || !domain) throw new Error('Add an account name and a valid website domain.');

  const existing = input.id
    ? await db.getFirstAsync<VaultRow>('SELECT * FROM vault_accounts WHERE id = ?', input.id)
    : null;
  if (input.id && !existing) throw new Error('This vault account could not be found.');

  const id = input.id ?? createVaultId();
  const oldBiometrics = existing?.require_biometrics === 1;
  const canRequireBiometrics = SecureStore.canUseBiometricAuthentication();
  const nextBiometrics = input.requireBiometrics && (canRequireBiometrics || oldBiometrics);
  const storageKey = `${VAULT_PREFIX}${id}`;
  let credentials: VaultCredentials;
  let shouldWriteSecret = !existing;

  if (!existing) {
    if (!input.username.trim() || !input.password) {
      throw new Error('Add both a username and a password for a new vault account.');
    }
    credentials = { username: input.username, password: input.password };
  } else if (input.username || input.password || nextBiometrics !== oldBiometrics) {
    const current = await readStoredCredentials(storageKey, oldBiometrics);
    credentials = {
      username: input.username ? input.username : current.username,
      password: input.password ? input.password : current.password,
    };
    shouldWriteSecret = true;
  } else {
    credentials = { username: '', password: '' };
  }

  try {
    if (shouldWriteSecret) {
      await SecureStore.setItemAsync(storageKey, JSON.stringify(credentials), {
        requireAuthentication: nextBiometrics,
        authenticationPrompt: 'Protect this app account in Fieldnote',
        keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      });
    }
    const now = new Date().toISOString();
    if (existing) {
      await db.runAsync(
        'UPDATE vault_accounts SET label = ?, domain = ?, require_biometrics = ?, updated_at = ? WHERE id = ?',
        label,
        domain,
        nextBiometrics ? 1 : 0,
        now,
        id,
      );
    } else {
      await db.runAsync(
        'INSERT INTO vault_accounts (id, label, domain, require_biometrics, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        id,
        label,
        domain,
        nextBiometrics ? 1 : 0,
        now,
        now,
      );
    }
  } catch {
    if (!existing) await SecureStore.deleteItemAsync(storageKey).catch(() => undefined);
    throw new Error('The vault account could not be saved securely. Check device lock settings and try again.');
  }
  return { id, biometricProtectionEnabled: nextBiometrics };
}

export async function readVaultCredentials(
  db: SQLiteDatabase,
  id: string,
): Promise<VaultCredentials> {
  if (Platform.OS === 'web') throw new Error('Open Fieldnote on your phone to unlock the app-account vault.');
  const row = await db.getFirstAsync<Pick<VaultRow, 'id' | 'require_biometrics'>>(
    'SELECT id, require_biometrics FROM vault_accounts WHERE id = ?',
    id,
  );
  if (!row) throw new Error('The linked vault account is no longer available.');
  return readStoredCredentials(`${VAULT_PREFIX}${row.id}`, row.require_biometrics === 1);
}

export async function getVaultField(
  db: SQLiteDatabase,
  id: string,
  field: WorkflowSecretField,
): Promise<string> {
  const credentials = await readVaultCredentials(db, id);
  return credentials[field];
}

export async function deleteVaultAccount(db: SQLiteDatabase, id: string): Promise<void> {
  if (Platform.OS === 'web') throw new Error('Open Fieldnote on your phone to manage the app-account vault.');
  await SecureStore.deleteItemAsync(`${VAULT_PREFIX}${id}`);
  await db.runAsync('UPDATE workflows SET vault_account_id = NULL WHERE vault_account_id = ?', id);
  await db.runAsync('DELETE FROM vault_accounts WHERE id = ?', id);
}

async function readStoredCredentials(key: string, requireAuthentication: boolean): Promise<VaultCredentials> {
  let stored: string | null;
  try {
    stored = await SecureStore.getItemAsync(key, {
      requireAuthentication,
      authenticationPrompt: 'Unlock this app account for the approved workflow',
    });
  } catch {
    throw new Error('Fieldnote could not unlock this vault account. Try again or update it in Vault.');
  }
  if (!stored) throw new Error('This vault account has no saved credentials. Update it in Vault.');
  try {
    const value = JSON.parse(stored) as Partial<VaultCredentials>;
    if (typeof value.username !== 'string' || typeof value.password !== 'string') throw new Error();
    return { username: value.username, password: value.password };
  } catch {
    throw new Error('This vault entry could not be read. Update it in Vault.');
  }
}

function normalizeDomain(value: string): string {
  const raw = value.trim().slice(0, 253);
  if (!raw) return '';
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return '';
    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    if (
      !host ||
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) return '';
    return host;
  } catch {
    return '';
  }
}

function createVaultId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}
