import React, { useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { ActionButton, BodyText, Card, FieldInput, Screen, SectionTitle } from '@/components/FieldnoteUi';
import { useColors } from '@/hooks/useColors';
import { useFieldnote } from '@/src/FieldnoteContext';

export default function MemoryScreen() {
  const colors = useColors();
  const { memories, addMemory, editMemory, deleteMemory } = useFieldnote();
  const [draft, setDraft] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');

  const saveMemory = async () => {
    if (!draft.trim()) return;
    await addMemory(draft);
    setDraft('');
  };

  return (
    <Screen
      title="Your memory"
      subtitle="Only facts you choose to save live here. They stay on this phone and can be edited or removed anytime."
    >
      <Card>
        <SectionTitle>Add a memory</SectionTitle>
        <FieldInput
          value={draft}
          onChangeText={setDraft}
          placeholder="For example: I prefer quiet cafés."
          multiline
          maxLength={500}
        />
        <ActionButton label="Save memory" onPress={() => void saveMemory()} disabled={!draft.trim()} />
      </Card>

      <View style={styles.listHeading}>
        <SectionTitle>Saved facts</SectionTitle>
        <Text style={[styles.count, { color: colors.mutedForeground }]}>
          {memories.length} {memories.length === 1 ? 'fact' : 'facts'}
        </Text>
      </View>
      {memories.length === 0 ? (
        <Card>
          <BodyText>No memories saved. You can add one here or say “remember …” in chat.</BodyText>
        </Card>
      ) : (
        memories.map((memory) => (
          <Card key={memory.id} style={styles.memoryCard}>
            {editingId === memory.id ? (
              <>
                <FieldInput
                  value={editDraft}
                  onChangeText={setEditDraft}
                  multiline
                  maxLength={500}
                  accessibilityLabel="Edit memory"
                />
                <View style={styles.actions}>
                  <ActionButton
                    label="Save changes"
                    onPress={() => {
                      void editMemory(memory.id, editDraft);
                      setEditingId(null);
                    }}
                  />
                  <ActionButton label="Cancel" secondary onPress={() => setEditingId(null)} />
                </View>
              </>
            ) : (
              <>
                <Text style={[styles.fact, { color: colors.foreground }]}>{memory.fact}</Text>
                <View style={styles.memoryFooter}>
                  <Text style={[styles.date, { color: colors.mutedForeground }]}>
                    Saved {new Date(memory.createdAt).toLocaleDateString()}
                  </Text>
                  <View style={styles.iconActions}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Edit memory"
                      onPress={() => {
                        setEditingId(memory.id);
                        setEditDraft(memory.fact);
                      }}
                      style={styles.iconButton}
                    >
                      <Feather name="edit-2" size={15} color={colors.primary} />
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Delete memory"
                      onPress={() =>
                        Alert.alert('Forget this memory?', 'This removes it from this phone.', [
                          { text: 'Cancel', style: 'cancel' },
                          {
                            text: 'Forget',
                            style: 'destructive',
                            onPress: () => void deleteMemory(memory.id),
                          },
                        ])
                      }
                      style={styles.iconButton}
                    >
                      <Feather name="trash-2" size={15} color={colors.destructive} />
                    </Pressable>
                  </View>
                </View>
              </>
            )}
          </Card>
        ))
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  listHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  count: { fontSize: 12 },
  memoryCard: { paddingVertical: 14 },
  fact: { fontSize: 15, lineHeight: 22 },
  memoryFooter: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  date: { fontSize: 11 },
  iconActions: { flexDirection: 'row', gap: 3 },
  iconButton: { padding: 7 },
  actions: { flexDirection: 'row', gap: 8 },
});