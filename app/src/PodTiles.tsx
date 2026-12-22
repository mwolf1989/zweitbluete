import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

import { t } from './i18n';
import { PLANT_IMAGE } from './plants/images';
import { PodView } from './plants/pods';
import { Theme } from './theme';

type Props = {
  theme: Theme;
  pods: { number: number; view: PodView }[];
  onPress: (slot: number) => void;
};

function detail(view: PodView): string {
  if (view.kind === 'empty') {
    return '';
  }
  if (view.kind === 'bed') {
    return t('pod_as_bed');
  }
  return t(view.hasNote ? 'pod_week_note' : 'pod_week', { week: view.week + 1 });
}

export function PodTiles({ theme, pods, onPress }: Props) {
  return (
    <View style={styles.row}>
      {pods.map(({ number, view }, slot) => {
        const name = view.kind === 'empty' ? t('pod_empty') : view.name;
        return (
          <Pressable
            key={slot}
            accessibilityRole="button"
            accessibilityLabel={[t('pod', { number }), name, detail(view)].filter(Boolean).join(', ')}
            onPress={() => onPress(slot)}
            style={({ pressed }) => [
              styles.tile,
              view.kind === 'empty' ? styles.empty : null,
              {
                borderColor: view.kind === 'plant' ? theme.accent : theme.border,
                opacity: pressed ? 0.7 : 1,
              },
            ]}
          >
            <Text style={[styles.detail, { color: theme.muted }]}>{number}</Text>
            {view.kind === 'empty' ? (
              <View style={styles.image} />
            ) : (
              <Image
                source={PLANT_IMAGE[view.image]}
                style={styles.image}
                accessibilityIgnoresInvertColors
              />
            )}
            <Text
              numberOfLines={2}
              style={[styles.name, { color: view.kind === 'empty' ? theme.muted : theme.text }]}
            >
              {name}
            </Text>
            <Text style={[styles.detail, { color: theme.muted }]}>{detail(view)}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 10 },
  tile: {
    flex: 1,
    alignItems: 'center',
    gap: 4,
    paddingVertical: 10,
    paddingHorizontal: 6,
    borderRadius: 14,
    borderWidth: 1.5,
  },
  empty: { borderStyle: 'dashed' },
  image: { width: 44, height: 44 },
  name: { fontSize: 14, fontWeight: '600', textAlign: 'center' },
  detail: { fontSize: 12, textAlign: 'center' },
});
