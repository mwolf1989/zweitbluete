import { useState } from 'react';
import {
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { PrimaryButton, TextButton } from '../components';
import { t } from '../i18n';
import { PLANT_IMAGE } from '../plants/images';
import { Plan, programIdOf, programImage } from '../plants/plans';
import { NAME_LENGTH, NOTE_LENGTH, Pod, PodPlant } from '../plants/pods';
import { StartDate } from '../StartDate';
import { useTheme } from '../theme';

type Props = {
  bedNumber: number;
  podNumber: number;
  pod: Pod | undefined;
  draft: PodPlant;
  // Built-in plans; here they only name the plant type.
  types: Plan[];
  onSave: (pod: Pod | null) => void;
  onBack: () => void;
};

export function PodScreen({ bedNumber, podNumber, pod, draft, types, onSave, onBack }: Props) {
  const theme = useTheme();
  const [plant, setPlant] = useState(draft);
  const change = (patch: Partial<PodPlant>) => setPlant({ ...plant, ...patch });

  const save = () =>
    onSave({ kind: 'plant', plant: { ...plant, name: plant.name.trim(), note: plant.note.trim() } });

  const inputColors = {
    color: theme.text,
    backgroundColor: theme.surface,
    borderColor: theme.border,
  };

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <View style={styles.header}>
          <TextButton theme={theme} label={t('cancel')} onPress={onBack} />
          {pod?.kind === 'empty' ? null : (
            <TextButton theme={theme} label={t('empty_pod')} danger onPress={() => onSave({ kind: 'empty' })} />
          )}
        </View>
        <Text style={[styles.title, { color: theme.text }]}>
          {t('pod_in_bed', { number: podNumber, bed: bedNumber })}
        </Text>

        <TextInput
          accessibilityLabel={t('pod_plant')}
          value={plant.name}
          onChangeText={(name) => change({ name })}
          placeholder={t('pod_plant_placeholder')}
          placeholderTextColor={theme.muted}
          maxLength={NAME_LENGTH}
          style={[styles.input, inputColors]}
        />

        <Text style={[styles.label, { color: theme.text }]}>{t('pod_type')}</Text>
        <View style={styles.types}>
          {types.map((type) => {
            const programId = programIdOf(type);
            const selected = programId === plant.programId;
            return (
              <Pressable
                key={type.key}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => change({ programId })}
                style={({ pressed }) => [
                  styles.type,
                  {
                    backgroundColor: selected ? theme.accentSoft : theme.surface,
                    borderColor: selected ? theme.accent : theme.border,
                    opacity: pressed ? 0.7 : 1,
                  },
                ]}
              >
                <Image
                  source={PLANT_IMAGE[programImage(type)]}
                  style={styles.typeImage}
                  accessibilityIgnoresInvertColors
                />
                <Text style={[styles.typeName, { color: theme.text }]}>{type.name}</Text>
              </Pressable>
            );
          })}
        </View>

        <StartDate
          theme={theme}
          label={t('planted_on')}
          value={new Date(plant.plantedAt)}
          onChange={(date) => change({ plantedAt: date.getTime() })}
        />

        <TextInput
          accessibilityLabel={t('pod_note')}
          value={plant.note}
          onChangeText={(note) => change({ note })}
          placeholder={t('pod_note')}
          placeholderTextColor={theme.muted}
          maxLength={NOTE_LENGTH}
          multiline
          style={[styles.input, styles.noteInput, inputColors]}
        />

        <Text style={[styles.note, { color: theme.muted }]}>{t('pod_hint')}</Text>
        <PrimaryButton theme={theme} label={t('save')} onPress={save} />
        {pod ? (
          <View style={styles.centered}>
            <TextButton theme={theme} label={t('pod_follow_bed')} onPress={() => onSave(null)} />
          </View>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  container: { padding: 20, gap: 14 },
  header: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 },
  title: { fontSize: 26, fontWeight: '700' },
  label: { fontSize: 16, fontWeight: '600' },
  note: { fontSize: 14, lineHeight: 20 },
  input: {
    minHeight: 50,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    fontSize: 17,
  },
  noteInput: { minHeight: 96, paddingVertical: 14, textAlignVertical: 'top' },
  types: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  type: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 48,
    paddingHorizontal: 12,
    borderRadius: 14,
    borderWidth: 1.5,
  },
  typeImage: { width: 30, height: 30 },
  typeName: { fontSize: 15 },
  centered: { alignItems: 'center' },
});
