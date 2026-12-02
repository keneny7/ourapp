import React, { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

const AVATAR_COLORS = [
  '#E11D48',
  '#D97706',
  '#0284C7',
  '#059669',
  '#7C3AED',
  '#DB2777',
];

interface LobbyScreenProps {
  connected: boolean;
  initialRoomCode: string;
  onCreateRoom: (profile: { name: string; avatarColor: string }) => Promise<string | null>;
  onJoinRoom: (
    code: string,
    profile: { name: string; avatarColor: string }
  ) => Promise<string | null>;
}

export const LobbyScreen: React.FC<LobbyScreenProps> = ({
  connected,
  initialRoomCode,
  onCreateRoom,
  onJoinRoom,
}) => {
  const [name, setName] = useState('');
  const [avatarColor, setAvatarColor] = useState(AVATAR_COLORS[0]);
  const [mode, setMode] = useState<'create' | 'join'>(initialRoomCode ? 'join' : 'create');
  const [roomCode, setRoomCode] = useState(initialRoomCode);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async () => {
    setError(null);
    const cleanName = name.trim();
    if (!cleanName) {
      setError('Enter a display name to continue.');
      return;
    }

    setLoading(true);
    let err: string | null = null;
    if (mode === 'create') {
      err = await onCreateRoom({ name: cleanName, avatarColor });
    } else {
      if (roomCode.trim().length < 4) {
        setLoading(false);
        setError('Enter the 6-character room code.');
        return;
      }
      err = await onJoinRoom(roomCode.trim().toUpperCase(), { name: cleanName, avatarColor });
    }
    setLoading(false);
    if (err) setError(err);
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
          <View style={styles.header}>
            <View style={styles.brandRow}>
              <Ionicons name="film" size={22} color="#E11D48" />
              <Text style={styles.brandText}>KinoRoom</Text>
            </View>
            <View style={styles.statusRow}>
              <View
                style={[
                  styles.statusDot,
                  { backgroundColor: connected ? '#34D399' : '#FBBF24' },
                ]}
              />
              <Text style={styles.statusText}>
                {connected ? 'Socket Ready' : 'Connecting...'}
              </Text>
            </View>
          </View>

          <View style={styles.heroBlock}>
            <Text style={styles.heroKicker}>Private Screening Room</Text>
            <Text style={styles.heroTitle}>Watch together, frame for frame.</Text>
            <Text style={styles.heroSubtitle}>
              One-tap rooms for YouTube, in-app web streams, and live synced controls.
            </Text>
          </View>

          <View style={styles.card}>
            <View style={styles.segmented}>
              <Pressable
                style={[styles.segmentBtn, mode === 'create' && styles.segmentBtnActive]}
                onPress={() => {
                  setMode('create');
                  setError(null);
                }}
              >
                <Text
                  style={[
                    styles.segmentLabel,
                    mode === 'create' && styles.segmentLabelActive,
                  ]}
                >
                  Create Room
                </Text>
              </Pressable>
              <Pressable
                style={[styles.segmentBtn, mode === 'join' && styles.segmentBtnActive]}
                onPress={() => {
                  setMode('join');
                  setError(null);
                }}
              >
                <Text
                  style={[
                    styles.segmentLabel,
                    mode === 'join' && styles.segmentLabelActive,
                  ]}
                >
                  Join Code
                </Text>
              </Pressable>
            </View>

            <Text style={styles.inputLabel}>Display Name</Text>
            <TextInput
              value={name}
              onChangeText={setName}
              placeholder="e.g. Alex"
              placeholderTextColor="#71717A"
              maxLength={28}
              style={styles.input}
            />

            <View style={styles.colorRow}>
              {AVATAR_COLORS.map((c) => (
                <Pressable
                  key={c}
                  onPress={() => setAvatarColor(c)}
                  style={[
                    styles.colorSwatch,
                    { backgroundColor: c },
                    avatarColor === c && styles.colorSwatchSelected,
                  ]}
                />
              ))}
            </View>

            {mode === 'join' && (
              <>
                <Text style={styles.inputLabel}>Room Code</Text>
                <TextInput
                  value={roomCode}
                  onChangeText={(t) => setRoomCode(t.toUpperCase())}
                  placeholder="K7X9M2"
                  placeholderTextColor="#52525B"
                  maxLength={6}
                  autoCapitalize="characters"
                  style={[styles.input, styles.codeInput]}
                />
              </>
            )}

            {error && <Text style={styles.errorText}>{error}</Text>}

            <Pressable
              style={[styles.primaryBtn, (!connected || loading) && styles.primaryBtnDisabled]}
              disabled={!connected || loading}
              onPress={handleSubmit}
            >
              {loading ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.primaryBtnText}>
                  {mode === 'create' ? 'Start Watch Party' : 'Join Screening Room'}
                </Text>
              )}
            </Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#070709' },
  flex: { flex: 1 },
  scrollContent: { padding: 20, paddingBottom: 40 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 28,
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  brandText: { color: '#FFFFFF', fontSize: 20, fontWeight: '700' },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  statusDot: { width: 7, height: 7, borderRadius: 4 },
  statusText: { color: '#A1A1AA', fontSize: 12 },
  heroBlock: { marginBottom: 24 },
  heroKicker: { color: '#FB7185', fontSize: 12, fontWeight: '600', marginBottom: 6 },
  heroTitle: { color: '#FFFFFF', fontSize: 30, fontWeight: '700', lineHeight: 35 },
  heroSubtitle: { color: '#A1A1AA', fontSize: 14, lineHeight: 20, marginTop: 8 },
  card: {
    backgroundColor: '#101016',
    borderRadius: 24,
    padding: 20,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  segmented: {
    flexDirection: 'row',
    backgroundColor: '#070709',
    borderRadius: 12,
    padding: 4,
    marginBottom: 20,
  },
  segmentBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentBtnActive: { backgroundColor: '#1A1A24' },
  segmentLabel: { color: '#A1A1AA', fontSize: 14, fontWeight: '600' },
  segmentLabelActive: { color: '#FFFFFF' },
  inputLabel: { color: '#D4D4D8', fontSize: 12, fontWeight: '600', marginBottom: 8 },
  input: {
    backgroundColor: '#070709',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    borderRadius: 14,
    minHeight: 48,
    paddingHorizontal: 14,
    color: '#FFFFFF',
    fontSize: 15,
    marginBottom: 14,
  },
  codeInput: {
    letterSpacing: 6,
    fontSize: 18,
    fontWeight: '700',
  },
  colorRow: { flexDirection: 'row', gap: 12, marginBottom: 18 },
  colorSwatch: { width: 28, height: 28, borderRadius: 14 },
  colorSwatchSelected: { borderWidth: 2.5, borderColor: '#FFFFFF' },
  errorText: {
    color: '#FDA4AF',
    backgroundColor: 'rgba(225,29,72,0.12)',
    padding: 12,
    borderRadius: 12,
    fontSize: 12,
    marginBottom: 14,
  },
  primaryBtn: {
    backgroundColor: '#E11D48',
    minHeight: 50,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  primaryBtnDisabled: { opacity: 0.5 },
  primaryBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
});
