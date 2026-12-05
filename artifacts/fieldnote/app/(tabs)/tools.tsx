import React, { useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import {
  ActionButton,
  BodyText,
  Card,
  FieldInput,
  Screen,
  SectionTitle,
  ToggleRow,
} from '@/components/FieldnoteUi';
import { useColors } from '@/hooks/useColors';
import { useFieldnote } from '@/src/FieldnoteContext';

export default function ToolsScreen() {
  const colors = useColors();
  const {
    settings,
    updateSettings,
    hasSandboxKey,
    notes,
    reminders,
    createNote,
    deleteNote,
    completeReminder,
    deleteReminder,
  } = useFieldnote();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [formError, setFormError] = useState('');

  const saveNote = async () => {
    try {
      await createNote(title, body);
      setTitle('');
      setBody('');
      setFormError('');
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Could not save note.');
    }
  };

  return (
    <Screen
      title="Local tools"
      subtitle="Each tool is off until you enable it. Fieldnote asks for calendar or notification access only when needed."
    >
      <Card>
        <SectionTitle>Choose what Fieldnote can use</SectionTitle>
        <ToggleRow
          title="Notes"
          detail="Create and search notes stored on this phone."
          value={settings.tools.notes}
          onChange={(notes) => void updateSettings({ tools: { notes } })}
        />
        <ToggleRow
          title="Reminders"
          detail="Save reminders here and request notification access when scheduling."
          value={settings.tools.reminders}
          onChange={(reminders) => void updateSettings({ tools: { reminders } })}
        />
        <ToggleRow
          title="Calendar · read-only"
          detail="Read upcoming events. Fieldnote never writes to your calendar."
          value={settings.tools.calendar}
          onChange={(calendar) => void updateSettings({ tools: { calendar } })}
        />
        <ToggleRow
          title="Remote computer"
          detail="Allows the one-message Computer approval in chat. Requires an E2B key in Settings."
          value={settings.tools.sandbox}
          testID="remote-computer-permission"
          onChange={(sandbox) => {
            if (sandbox && !hasSandboxKey) {
              Alert.alert('Add an E2B key first', 'Save your E2B API key in Settings before enabling Remote computer.');
              return;
            }
            void updateSettings({ tools: { sandbox } });
          }}
        />
      </Card>

      <Card>
        <View style={styles.sectionHeader}>
          <SectionTitle>Notes on this phone</SectionTitle>
          <Text style={[styles.count, { color: colors.mutedForeground }]}>{notes.length}</Text>
        </View>
        {!settings.tools.notes ? (
          <BodyText>Turn on Notes above to add, search, and use notes in chat.</BodyText>
        ) : (
          <>
            <FieldInput value={title} onChangeText={setTitle} placeholder="Note title" maxLength={100} />
            <FieldInput
              value={body}
              onChangeText={setBody}
              placeholder="Write something to keep…"
              multiline
              maxLength={5000}
            />
            {formError ? <Text style={[styles.error, { color: colors.destructive }]}>{formError}</Text> : null}
            <ActionButton
              label="Save note"
              onPress={() => void saveNote()}
              disabled={!title.trim() || !body.trim()}
            />
            {notes.length === 0 ? (
              <BodyText>No saved notes yet.</BodyText>
            ) : (
              notes.map((note) => (
                <View key={note.id} style={[styles.listRow, { borderTopColor: colors.border }]}>
                  <View style={styles.rowCopy}>
                    <Text style={[styles.itemTitle, { color: colors.foreground }]}>{note.title}</Text>
                    <Text style={[styles.itemBody, { color: colors.mutedForeground }]} numberOfLines={3}>
                      {note.body}
                    </Text>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Delete note ${note.title}`}
                    onPress={() =>
                      Alert.alert('Delete this note?', 'This cannot be undone.', [
                        { text: 'Cancel', style: 'cancel' },
                        {
                          text: 'Delete',
                          style: 'destructive',
                          onPress: () => void deleteNote(note.id),
                        },
                      ])
                    }
                    style={styles.iconButton}
                  >
                    <Feather name="trash-2" size={15} color={colors.destructive} />
                  </Pressable>
                </View>
              ))
            )}
          </>
        )}
      </Card>

      <Card>
        <View style={styles.sectionHeader}>
          <SectionTitle>Reminders</SectionTitle>
          <Text style={[styles.count, { color: colors.mutedForeground }]}>{reminders.length}</Text>
        </View>
        {!settings.tools.reminders ? (
          <BodyText>Turn on Reminders to create them from chat.</BodyText>
        ) : reminders.length === 0 ? (
          <BodyText>Try “Remind me to stretch tomorrow at 3 pm” in chat.</BodyText>
        ) : (
          reminders.map((reminder) => (
            <View key={reminder.id} style={[styles.listRow, { borderTopColor: colors.border }]}>
              <View style={styles.rowCopy}>
                <Text
                  style={[
                    styles.itemTitle,
                    { color: reminder.done ? colors.mutedForeground : colors.foreground },
                  ]}
                >
                  {reminder.title}
                </Text>
                <Text style={[styles.itemBody, { color: colors.mutedForeground }]}>
                  {new Date(reminder.whenIso).toLocaleString()}
                  {reminder.done ? ' · Done' : ''}
                </Text>
              </View>
              <View style={styles.reminderActions}>
                {!reminder.done ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Mark reminder done"
                    onPress={() => void completeReminder(reminder.id)}
                    style={styles.iconButton}
                  >
                    <Feather name="check" size={17} color={colors.primary} />
                  </Pressable>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Delete reminder"
                  onPress={() => void deleteReminder(reminder.id)}
                  style={styles.iconButton}
                >
                  <Feather name="trash-2" size={15} color={colors.destructive} />
                </Pressable>
              </View>
            </View>
          ))
        )}
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  count: { fontSize: 12 },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  rowCopy: { flex: 1, gap: 4 },
  itemTitle: { fontSize: 14, fontWeight: '600' },
  itemBody: { fontSize: 12, lineHeight: 17 },
  iconButton: { padding: 8 },
  reminderActions: { flexDirection: 'row', alignItems: 'center' },
  error: { fontSize: 12 },
});