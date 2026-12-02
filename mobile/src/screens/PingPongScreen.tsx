import React, { useRef, useState } from 'react';
import {
  Image,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Circle, Line, Rect } from 'react-native-svg';
import * as Haptics from 'expo-haptics';
import type { PongMatchState, PongThemeId, UserProfile } from '../types/watchparty';

const THEME_MAP: Record<
  PongThemeId,
  { label: string; bg: string; border: string; net: string; p1: string; p2: string }
> = {
  obsidian: {
    label: 'Obsidian',
    bg: '#101018',
    border: '#E11D48',
    net: '#06B6D4',
    p1: '#E11D48',
    p2: '#06B6D4',
  },
  emerald: {
    label: 'Emerald',
    bg: '#08291E',
    border: '#34D399',
    net: '#A7F3D0',
    p1: '#34D399',
    p2: '#FBBF24',
  },
  gold: {
    label: 'Royal Gold',
    bg: '#161320',
    border: '#F59E0B',
    net: '#FDE68A',
    p1: '#F59E0B',
    p2: '#E2E8F0',
  },
  cyber: {
    label: 'Cyber',
    bg: '#0C142B',
    border: '#38BDF8',
    net: '#EC4899',
    p1: '#EC4899',
    p2: '#38BDF8',
  },
};

interface PingPongScreenProps {
  profile: UserProfile;
  activeMatch: PongMatchState | null;
  onStartPractice: (theme: PongThemeId) => void;
  onMovePaddle: (matchId: string, x: number) => void;
  onChangeTheme: (matchId: string, theme: PongThemeId) => void;
  onRematch: (matchId: string) => void;
  onLeave: (matchId: string) => void;
}

export const PingPongScreen: React.FC<PingPongScreenProps> = ({
  profile,
  activeMatch,
  onStartPractice,
  onMovePaddle,
  onChangeTheme,
  onRematch,
  onLeave,
}) => {
  const { width } = useWindowDimensions();
  const [selectedTheme, setSelectedTheme] = useState<PongThemeId>('obsidian');
  const tableWidth = Math.min(width - 28, 460);
  const tableHeight = Math.round(tableWidth * 1.25);

  const activeMatchRef = useRef(activeMatch);
  activeMatchRef.current = activeMatch;

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (evt) => {
        const m = activeMatchRef.current;
        if (!m) return;
        const normX = Math.max(0.125, Math.min(0.875, evt.nativeEvent.locationX / tableWidth));
        onMovePaddle(m.matchId, normX);
      },
      onPanResponderMove: (evt) => {
        const m = activeMatchRef.current;
        if (!m) return;
        const normX = Math.max(0.125, Math.min(0.875, evt.nativeEvent.locationX / tableWidth));
        onMovePaddle(m.matchId, normX);
      },
    })
  ).current;

  if (!activeMatch) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.lobbyContainer}>
          <Text style={styles.kicker}>1v1 Multiplayer Arena</Text>
          <Text style={styles.title}>Neon Ping-Pong</Text>
          <Text style={styles.subtitle}>
            Challenge any online friend from the Friends Live tab or practice your touch-drag
            reflexes solo.
          </Text>

          <View style={styles.themeRow}>
            {(Object.keys(THEME_MAP) as PongThemeId[]).map((t) => (
              <Pressable
                key={t}
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  setSelectedTheme(t);
                }}
                style={[styles.themeChip, selectedTheme === t && styles.themeChipActive]}
              >
                <Text style={styles.themeChipText}>{THEME_MAP[t].label}</Text>
              </Pressable>
            ))}
          </View>

          <Pressable
            style={styles.playBtn}
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
              onStartPractice(selectedTheme);
            }}
          >
            <Text style={styles.playBtnText}>Quick Solo Practice Match</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  const isP2 = activeMatch.player2.uid === profile.uid;
  const myInfo = isP2 ? activeMatch.player2 : activeMatch.player1;
  const oppInfo = isP2 ? activeMatch.player1 : activeMatch.player2;
  const myScore = isP2 ? activeMatch.p2Score : activeMatch.p1Score;
  const oppScore = isP2 ? activeMatch.p1Score : activeMatch.p2Score;
  const palette = THEME_MAP[activeMatch.theme] || THEME_MAP.obsidian;

  const bottomX = (isP2 ? 1 - activeMatch.p2X : activeMatch.p1X) * tableWidth;
  const topX = (isP2 ? 1 - activeMatch.p1X : activeMatch.p2X) * tableWidth;
  const bx = (isP2 ? 1 - activeMatch.ballX : activeMatch.ballX) * tableWidth;
  const by = (isP2 ? 1 - activeMatch.ballY : activeMatch.ballY) * tableHeight;
  const paddleW = tableWidth * 0.25;

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.vsHeader}>
        <View style={styles.playerTag}>
          {myInfo.photoUrl ? (
            <Image source={{ uri: myInfo.photoUrl }} style={styles.avatarImg} />
          ) : (
            <View style={[styles.avatarFallback, { backgroundColor: myInfo.avatarColor }]} />
          )}
          <Text style={styles.playerName} numberOfLines={1}>
            {myInfo.name}
          </Text>
        </View>

        <View style={styles.scoreBox}>
          <Text style={styles.scoreNum}>{myScore}</Text>
          <Text style={styles.vsText}>VS</Text>
          <Text style={[styles.scoreNum, { color: '#22D3EE' }]}>{oppScore}</Text>
        </View>

        <View style={[styles.playerTag, { justifyContent: 'flex-end' }]}>
          <Text style={styles.playerName} numberOfLines={1}>
            {oppInfo.name}
          </Text>
          {oppInfo.photoUrl ? (
            <Image source={{ uri: oppInfo.photoUrl }} style={styles.avatarImg} />
          ) : (
            <View style={[styles.avatarFallback, { backgroundColor: oppInfo.avatarColor }]} />
          )}
        </View>
      </View>

      <View style={styles.themeBar}>
        {(Object.keys(THEME_MAP) as PongThemeId[]).map((t) => (
          <Pressable
            key={t}
            onPress={() => onChangeTheme(activeMatch.matchId, t)}
            style={[styles.themeChip, activeMatch.theme === t && styles.themeChipActive]}
          >
            <Text style={styles.themeChipText}>{THEME_MAP[t].label}</Text>
          </Pressable>
        ))}
        <Pressable style={styles.exitBtn} onPress={() => onLeave(activeMatch.matchId)}>
          <Text style={styles.exitBtnText}>Exit</Text>
        </Pressable>
      </View>

      <View style={styles.tableWrapper} {...panResponder.panHandlers}>
        <Svg width={tableWidth} height={tableHeight}>
          <Rect
            x={4}
            y={4}
            width={tableWidth - 8}
            height={tableHeight - 8}
            rx={18}
            fill={palette.bg}
            stroke={palette.border}
            strokeWidth={2}
          />
          <Line
            x1={8}
            y1={tableHeight / 2}
            x2={tableWidth - 8}
            y2={tableHeight / 2}
            stroke={palette.net}
            strokeWidth={2}
            strokeDasharray="8,6"
          />
          {/* Top Opponent Paddle */}
          <Rect
            x={topX - paddleW / 2}
            y={tableHeight * 0.065 - 6}
            width={paddleW}
            height={12}
            rx={6}
            fill={palette.p2}
          />
          {/* Bottom Player Paddle */}
          <Rect
            x={bottomX - paddleW / 2}
            y={tableHeight * 0.935 - 6}
            width={paddleW}
            height={12}
            rx={6}
            fill={palette.p1}
          />
          {/* Glowing Ball */}
          <Circle cx={bx} cy={by} r={8} fill="#FFFFFF" />
        </Svg>

        {activeMatch.status === 'finished' && (
          <View style={styles.finishOverlay}>
            <Text style={styles.finishTitle}>
              {activeMatch.winnerUid === profile.uid ? 'Victory!' : `${oppInfo.name} Wins`}
            </Text>
            <Pressable
              style={styles.playBtn}
              onPress={() => onRematch(activeMatch.matchId)}
            >
              <Text style={styles.playBtnText}>Instant Rematch</Text>
            </Pressable>
          </View>
        )}
      </View>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#09090B', padding: 14 },
  lobbyContainer: { flex: 1, justifyContent: 'center', gap: 14 },
  kicker: { color: '#22D3EE', fontSize: 12, fontWeight: '700' },
  title: { color: '#FFFFFF', fontSize: 30, fontWeight: '700' },
  subtitle: { color: '#A1A1AA', fontSize: 14, lineHeight: 20 },
  themeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  themeBar: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 10 },
  themeChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#121216',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  themeChipActive: { backgroundColor: '#E11D48', borderColor: '#E11D48' },
  themeChipText: { color: '#FFFFFF', fontSize: 11, fontWeight: '600' },
  exitBtn: {
    marginLeft: 'auto',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  exitBtnText: { color: '#D4D4D8', fontSize: 11, fontWeight: '600' },
  playBtn: {
    marginTop: 8,
    backgroundColor: '#E11D48',
    minHeight: 48,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  playBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  vsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#121216',
    padding: 12,
    borderRadius: 16,
    marginBottom: 10,
  },
  playerTag: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
  avatarImg: { width: 34, height: 34, borderRadius: 17 },
  avatarFallback: { width: 34, height: 34, borderRadius: 17 },
  playerName: { color: '#FFFFFF', fontSize: 12, fontWeight: '600', maxWidth: 85 },
  scoreBox: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8 },
  scoreNum: { color: '#FB7185', fontSize: 22, fontWeight: '700' },
  vsText: { color: '#71717A', fontSize: 11, fontWeight: '700' },
  tableWrapper: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  finishOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(9,9,11,0.85)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
  },
  finishTitle: { color: '#FFFFFF', fontSize: 24, fontWeight: '700' },
});
