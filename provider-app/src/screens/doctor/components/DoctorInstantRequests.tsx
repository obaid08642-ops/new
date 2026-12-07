import React from 'react';
import { View, Text, StyleSheet, FlatList } from 'react-native';
import { useTheme, useLang } from '../../../context';
import { NCard, NBtn, NBadge } from '../../../components/ui';
import { SP, FS, FW } from '../../../constants';

// A2-6: the open instant-consult broadcasts of the doctor's specialty (GET /doctors/instant-requests —
// the patient broadcast reads doctor_instant_availability, which the auth context now keeps in step with
// the online switch). The backend view carries no patient identity before an accept: specialty, mode and
// the seconds left on the broadcast are all the doctor is shown. Accept claims the request atomically on
// the server (a second doctor's accept is answered "taken"); decline removes it from this doctor's list.
export interface InstantRequest {
  id: string;
  specialty?: string;
  mode?: string;
  seconds_left?: number;
  status?: string;
}

interface DoctorInstantRequestsProps {
  requests: InstantRequest[];
  onAccept: (request: InstantRequest) => void;
  onDecline: (request: InstantRequest) => void;
}

export function DoctorInstantRequests({ requests, onAccept, onDecline }: DoctorInstantRequestsProps) {
  const { theme } = useTheme();
  const { lang, t: tt } = useLang();
  const AR = lang === 'ar';

  if (!requests || requests.length === 0) return null;

  return (
    <View style={styles.container}>
      <View style={[styles.headerRow, { flexDirection: AR ? 'row-reverse' : 'row' }]}>
        <Text style={[styles.title, { color: theme.danger }]}>
          {tt('instant.requestsTitle')}
        </Text>
        <NBadge label={String(requests.length)} variant="danger" />
      </View>

      <FlatList
        data={requests}
        keyExtractor={item => item.id}
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: SP.md }}
        renderItem={({ item }) => (
          <NCard style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.danger }]}>
            <View style={{ alignItems: AR ? 'flex-end' : 'flex-start' }}>
              <Text style={[styles.specialty, { color: theme.text }]}>{item.specialty || ''}</Text>
              <Text style={[styles.meta, { color: theme.textSub }]} numberOfLines={1}>
                {item.mode === 'audio' ? tt('instant.audio') : tt('instant.video')}
                {typeof item.seconds_left === 'number' ? ` · ${tt('instant.secondsLeft', { n: item.seconds_left })}` : ''}
              </Text>
            </View>

            <View style={[styles.actionRow, { flexDirection: AR ? 'row-reverse' : 'row' }]}>
              <NBtn
                label={tt('common.accept')}
                onPress={() => onAccept(item)}
                size="sm"
                variant="primary"
                style={{ flex: 1 }}
              />
              <NBtn
                label={tt('incomingCall.decline')}
                onPress={() => onDecline(item)}
                size="sm"
                variant="outline"
                style={{ flex: 1 }}
              />
            </View>
          </NCard>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingVertical: SP.sm,
  },
  headerRow: {
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: SP.sm,
  },
  title: {
    fontSize: FS.md,
    fontWeight: FW.bold,
  },
  card: {
    width: 260,
    padding: SP.md,
    gap: SP.md,
  },
  specialty: {
    fontSize: FS.md,
    fontWeight: FW.bold,
  },
  meta: {
    fontSize: FS.sm,
    marginTop: 2,
  },
  actionRow: {
    gap: SP.sm,
  },
});
