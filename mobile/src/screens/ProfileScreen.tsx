import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import * as Haptics from 'expo-haptics';
import type { RoomPrivacy, UserProfile } from '../types/watchparty';

interface ProfileScreenProps {
  profile: UserProfile;
  onUpdatePhoto: (uri: string) => void;
  onTogglePrivacy: (privacy: RoomPrivacy) => void;
  onSignOut: () => void;
}

export const ProfileScreen: React.FC<ProfileScreenProps> = ({
  profile,
  onUpdatePhoto,
  onTogglePrivacy,
  onSignOut,
}) => {
  const handlePickPhoto = async () => {
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.6,
      base64: true,
    });
    if (!res.canceled && res.assets[0]) {
      const asset = res.assets[0];
      const dataUrl = asset.base64
        ? `data:image/jpeg;base64,${asset.base64}`
        : asset.uri;
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      onUpdatePhoto(dataUrl);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.container}>
        <Text style={styles.title}>Profile &amp; Privacy</Text>

        <View style={styles.card}>
          <View style={styles.avatarRow}>
            {profile.photoUrl ? (
              <Image source={{ uri: profile.photoUrl }} style={styles.avatar} />
            ) : (
              <View style={[styles.avatar, { backgroundColor: profile.avatarColor }]} />
            )}
            <View>
              <Text style={styles.name}>{profile.displayName}</Text>
              <Text style={styles.handle}>@{profile.username}</Text>
              <Pressable style={styles.uploadBtn} onPress={handlePickPhoto}>
                <Text style={styles.uploadText}>Change Photo</Text>
              </Pressable>
            </View>
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionLabel}>Room Join Permission</Text>
          <View style={styles.privacyRow}>
            <Pressable
              style={[
                styles.privacyBtn,
                profile.roomPrivacy === 'ask' && styles.privacyBtnActive,
              ]}
              onPress={() => onTogglePrivacy('ask')}
            >
              <Text style={styles.privacyText}>Ask to Join</Text>
            </Pressable>
            <Pressable
              style={[
                styles.privacyBtn,
                profile.roomPrivacy === 'open' && styles.privacyBtnOpen,
              ]}
              onPress={() => onTogglePrivacy('open')}
            >
              <Text style={styles.privacyText}>Open to All Friends</Text>
            </Pressable>
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionLabel}>1v1 Ping-Pong Record</Text>
          <Text style={styles.recordText}>
            {profile.pingPongWins} Wins · {profile.pingPongLosses} Losses
          </Text>
        </View>

        <Pressable style={styles.signOutBtn} onPress={onSignOut}>
          <Text style={styles.signOutText}>Sign Out</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#09090B' },
  container: { flex: 1, padding: 16, gap: 14 },
  title: { color: '#FFFFFF', fontSize: 24, fontWeight: '700' },
  card: {
    backgroundColor: '#121216',
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  avatarRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  avatar: { width: 68, height: 68, borderRadius: 34 },
  name: { color: '#FFFFFF', fontSize: 18, fontWeight: '700' },
  handle: { color: '#A1A1AA', fontSize: 13, marginBottom: 8 },
  uploadBtn: {
    backgroundColor: 'rgba(255,255,255,0.09)',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    alignSelf: 'flex-start',
  },
  uploadText: { color: '#FFFFFF', fontSize: 12, fontWeight: '600' },
  sectionLabel: { color: '#D4D4D8', fontSize: 13, fontWeight: '600', marginBottom: 10 },
  privacyRow: { flexDirection: 'row', gap: 8 },
  privacyBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 12,
    backgroundColor: '#09090B',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  privacyBtnActive: { borderColor: '#E11D48', backgroundColor: 'rgba(225,29,72,0.15)' },
  privacyBtnOpen: { borderColor: '#10B981', backgroundColor: 'rgba(16,185,129,0.15)' },
  privacyText: { color: '#FFFFFF', fontSize: 12, fontWeight: '600' },
  recordText: { color: '#22D3EE', fontSize: 18, fontWeight: '700' },
  signOutBtn: {
    minHeight: 46,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.07)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  signOutText: { color: '#FDA4AF', fontWeight: '600', fontSize: 14 },
});
