import React, { useState } from 'react';
import {
  FlatList,
  Image,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import type { FriendPresence, PongThemeId, UserProfile } from '../types/watchparty';

export interface MobileFriendItem {
  friendshipId: string;
  status: 'pending' | 'accepted';
  isIncomingRequest: boolean;
  profile: UserProfile;
}

interface FriendsLiveScreenProps {
  friends: MobileFriendItem[];
  presenceMap: Record<string, FriendPresence>;
  onSearchAndAdd: (username: string) => Promise<string | null>;
  onAcceptRequest: (friendshipId: string) => void;
  onJoinFriend: (targetUid: string) => void;
  onChallengePong: (targetUid: string, theme: PongThemeId) => void;
}

export const FriendsLiveScreen: React.FC<FriendsLiveScreenProps> = ({
  friends,
  presenceMap,
  onSearchAndAdd,
  onAcceptRequest,
  onJoinFriend,
  onChallengePong,
}) => {
  const [handleInput, setHandleInput] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const handleAdd = async () => {
    if (!handleInput.trim()) return;
    Haptics.selectionAsync().catch(() => {});
    const err = await onSearchAndAdd(handleInput.trim());
    setStatusMsg(err || `Request sent to @${handleInput.trim().toLowerCase()}`);
    if (!err) setHandleInput('');
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.container}>
        <Text style={styles.title}>Friends Live</Text>
        <Text style={styles.subtitle}>
          Add friends once by @username and tap Join when they are watching.
        </Text>

        <View style={styles.searchRow}>
          <TextInput
            value={handleInput}
            onChangeText={setHandleInput}
            placeholder="Add friend @username..."
            placeholderTextColor="#71717A"
            autoCapitalize="none"
            style={styles.input}
          />
          <Pressable style={styles.addBtn} onPress={handleAdd}>
            <Text style={styles.addBtnText}>Add</Text>
          </Pressable>
        </View>

        {statusMsg && <Text style={styles.statusText}>{statusMsg}</Text>}

        <FlatList
          data={friends}
          keyExtractor={(item) => item.friendshipId}
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={
            <Text style={styles.emptyText}>No permanent friends yet. Search an @username above.</Text>
          }
          renderItem={({ item }) => {
            const p = presenceMap[item.profile.uid];
            const isOnline = Boolean(p?.online);
            const isWatching = Boolean(p?.online && p?.roomCode);

            return (
              <View style={styles.card}>
                <View style={styles.leftRow}>
                  {item.profile.photoUrl ? (
                    <Image source={{ uri: item.profile.photoUrl }} style={styles.avatar} />
                  ) : (
                    <View
                      style={[
                        styles.avatar,
                        { backgroundColor: item.profile.avatarColor, alignItems: 'center', justifyContent: 'center' },
                      ]}
                    >
                      <Text style={styles.initials}>
                        {item.profile.displayName.slice(0, 2).toUpperCase()}
                      </Text>
                    </View>
                  )}

                  <View style={styles.info}>
                    <Text style={styles.name}>{item.profile.displayName}</Text>
                    <Text style={styles.handle}>@{item.profile.username}</Text>
                    <Text style={[styles.watching, isWatching && styles.watchingLive]}>
                      {item.status === 'pending'
                        ? item.isIncomingRequest
                          ? 'Wants to be your friend'
                          : 'Request pending'
                        : isWatching
                          ? `${p?.watchingSource === 'youtube' ? 'Watching on YouTube' : 'Watching a Movie'} · ${p?.watchingTitle}`
                          : isOnline
                            ? 'Online'
                            : 'Offline'}
                    </Text>
                  </View>
                </View>

                <View style={styles.actions}>
                  {item.status === 'pending' && item.isIncomingRequest ? (
                    <Pressable
                      style={styles.acceptBtn}
                      onPress={() => onAcceptRequest(item.friendshipId)}
                    >
                      <Text style={styles.actionTextDark}>Accept</Text>
                    </Pressable>
                  ) : item.status === 'accepted' ? (
                    <>
                      {isWatching && (
                        <Pressable
                          style={styles.joinBtn}
                          onPress={() => onJoinFriend(item.profile.uid)}
                        >
                          <Text style={styles.actionText}>Join</Text>
                        </Pressable>
                      )}
                      {isOnline && (
                        <Pressable
                          style={styles.pongBtn}
                          onPress={() => onChallengePong(item.profile.uid, 'obsidian')}
                        >
                          <Ionicons name="game-controller" size={16} color="#22D3EE" />
                        </Pressable>
                      )}
                    </>
                  ) : null}
                </View>
              </View>
            );
          }}
        />
      </View>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#09090B' },
  container: { flex: 1, padding: 16 },
  title: { color: '#FFFFFF', fontSize: 24, fontWeight: '700' },
  subtitle: { color: '#A1A1AA', fontSize: 13, marginTop: 4, marginBottom: 16 },
  searchRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  input: {
    flex: 1,
    minHeight: 46,
    borderRadius: 12,
    backgroundColor: '#121216',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    paddingHorizontal: 14,
    color: '#FFFFFF',
  },
  addBtn: {
    minHeight: 46,
    paddingHorizontal: 18,
    borderRadius: 12,
    backgroundColor: '#E11D48',
    alignItems: 'center',
    justifyContent: 'center',
  },
  addBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 13 },
  statusText: { color: '#34D399', fontSize: 12, marginBottom: 10 },
  listContent: { gap: 10, paddingBottom: 24 },
  emptyText: { color: '#71717A', textAlign: 'center', marginTop: 32, fontSize: 13 },
  card: {
    backgroundColor: '#121216',
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  leftRow: { flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1 },
  avatar: { width: 44, height: 44, borderRadius: 22 },
  initials: { color: '#FFFFFF', fontWeight: '700', fontSize: 13 },
  info: { flex: 1 },
  name: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  handle: { color: '#71717A', fontSize: 11 },
  watching: { color: '#71717A', fontSize: 12, marginTop: 2 },
  watchingLive: { color: '#FB7185' },
  actions: { flexDirection: 'row', gap: 8 },
  joinBtn: {
    backgroundColor: '#E11D48',
    paddingHorizontal: 14,
    minHeight: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  acceptBtn: {
    backgroundColor: '#34D399',
    paddingHorizontal: 14,
    minHeight: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pongBtn: {
    backgroundColor: 'rgba(255,255,255,0.08)',
    width: 38,
    height: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  actionTextDark: { color: '#09090B', fontSize: 12, fontWeight: '700' },
});
