import React, { useEffect, useState, useRef, useMemo } from "react";
import {
  View, Text, Image, TouchableOpacity, TextInput, FlatList, ScrollView, ActivityIndicator,
  RefreshControl, Modal, Animated, Alert, StatusBar, AppState,
  KeyboardAvoidingView, Keyboard, Platform, Easing,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { createAudioPlayer, setAudioModeAsync, AudioPlayer } from "expo-audio";
import { auth, database, storage } from "../../firebase/firebase";
import {
  ref, onValue, remove, update, set, push, query, limitToLast, onDisconnect, serverTimestamp,
} from "firebase/database";
import { ref as storageRef, deleteObject } from "firebase/storage";
import { router } from "expo-router";

/* ── CHAT DATABASE SETTINGS ──────────────────────────────────────────────────
   Path: chats/{chatId}/messages/{messageId}
   "Delete for everyone" removes the whole chats/{chatId}

   ── STORY (MY DAY) INTERACTIONS ─────────────────────────────────────────────
   stories/{ownerUid}/{storyId}/replies/{replyId} = {
     userId, userName, userImage, text, kind: "message" | "reaction", createdAt
   }
   stories/{ownerUid}/{storyId}/reactions/{viewerUid} = "❤️"
   Every reply/reaction is ALSO sent as a normal chat message with an extra
   `storyReply` field so it shows up in the conversation.

   ── MUSIC (users/{uid}/music) ───────────────────────────────────────────────
   { id, title, artist, artwork, audioUrl, startSec, durationSec,
     selectedAt, musicExpiresAt }
   Music lasts 120 hours (5 days) from selectedAt, then it disappears.
──────────────────────────────────────────────────────────────────────────── */
const CHATS_PATH = "chats";
const MESSAGES_KEY = "messages";
const getChatId = (a: string, b: string) => [a, b].sort().join("_");

const MUSIC_DURATION_MS = 120 * 60 * 60 * 1000; // 120 hours

const REACTIONS = ["❤️", "😂", "😮", "😢", "🔥", "👏"];

// ── Types ────────────────────────────────────────────────────────────────────
type UserStatus = "online" | "idle" | "busy" | "invisible";

type Friend = {
  uid: string; name: string; profileImage?: string;
  status: UserStatus; offline: boolean; lastSeen: number;
  note?: string; music?: any;
};

type Conversation = {
  id: string; friendUid: string; friendName: string; friendImage?: string;
  lastMessage: string; lastMessageTime: number; lastFromMe: boolean;
  lastSeenByFriend: boolean; unreadCount: number; hasMessages: boolean;
  status: UserStatus; offline: boolean; lastSeen: number;
};

type ChatInfo = {
  lastMessage: string; lastMessageTime: number; lastFromMe: boolean;
  lastSeenByFriend: boolean; unreadCount: number; hasMessages: boolean;
};

type StoryReply = {
  id: string; userId: string; userName: string; userImage?: string;
  text: string; kind: "message" | "reaction"; createdAt: number;
};

type BurstParticle = {
  id: string;
  emoji: string;
  startX: number;
  driftX: number;
  riseY: number;
  peakScale: number;
  rotateDeg: number;
  delay: number;
};

type Story = {
  id: string; userId: string; userName: string; userImage?: string;
  imageUrl: string; storagePath?: string; text?: string; textColor?: string;
  textBgStyle?: "none" | "translucent" | "solid"; stickers?: any[]; filter?: string;
  createdAt: number; expiresAt: number; views?: Record<string, number>;
  replies?: Record<string, Omit<StoryReply, "id">>;
  reactions?: Record<string, string>;
};

type MapPin = { uid: string; name: string; image?: string };

type DiscOwner = {
  uid: string;
  name: string;
  image?: string;
  note?: string;
  music?: any;
  isMe?: boolean;
};

const FILTER_OVERLAYS: Record<string, string> = {
  normal: "transparent",
  warm: "rgba(251, 146, 60, 0.18)",
  cool: "rgba(59, 130, 246, 0.18)",
  sunset: "rgba(236, 72, 153, 0.22)",
  vintage: "rgba(180, 83, 9, 0.20)",
  noir: "rgba(0, 0, 0, 0.35)",
};

const EMPTY_INFO: ChatInfo = {
  lastMessage: "Say hi! 👋", lastMessageTime: 0, lastFromMe: false,
  lastSeenByFriend: false, unreadCount: 0, hasMessages: false,
};

// ── Helpers ──────────────────────────────────────────────────────────────────
const constructName = (data: any): string => {
  if (!data) return "Unknown";
  if (data.firstName || data.lastName) {
    const first = data.firstName || "";
    const middle = data.middleName ? ` ${data.middleName} ` : " ";
    const last = data.lastName || "";
    const built = `${first}${middle}${last}`.trim();
    if (built) return built;
  }
  return data.fullName || data.displayName || data.name || data.username || "Unknown";
};

const formatTime = (timestamp: number): string => {
  if (!timestamp) return "";
  const days = Math.floor((Date.now() - timestamp) / 86400000);
  const date = new Date(timestamp);
  if (days === 0) return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (days === 1) return "Yesterday";
  return date.toLocaleDateString(undefined, { day: "2-digit", month: "2-digit", year: "numeric" });
};

const formatStoryTime = (createdAt: number, expiresAt: number): string => {
  const now = Date.now();
  const elapsedMinutes = Math.floor((now - createdAt) / 60000);
  const remainingHours = Math.max(0, Math.ceil((expiresAt - now) / 3600000));
  let elapsedStr = "Just now";
  if (elapsedMinutes >= 60) elapsedStr = `${Math.floor(elapsedMinutes / 60)}h ago`;
  else if (elapsedMinutes > 0) elapsedStr = `${elapsedMinutes}m ago`;
  return `${elapsedStr} • ⏳ ${remainingHours}h left`;
};

// Notes are visible only until noteExpiresAt. Timestamps are stored in milliseconds.
const getActiveNote = (userData: any): string => {
  const note = typeof userData?.note === "string" ? userData.note.trim() : "";
  const expiresAt = Number(userData?.noteExpiresAt || 0);
  return note && expiresAt > Date.now() ? note : "";
};

// When does this user's music expire? (older saves have no musicExpiresAt → selectedAt + 120h)
const getMusicExpiry = (music: any): number => {
  if (!music || typeof music !== "object") return 0;
  const explicit = Number(music.musicExpiresAt || 0);
  if (explicit) return explicit;
  const selectedAt = Number(music.selectedAt || 0);
  return selectedAt ? selectedAt + MUSIC_DURATION_MS : 0;
};

// Returns the music object only while it is still within its 120 hours
const getActiveMusic = (userData: any): any | null => {
  const music = userData?.music;
  if (!music || typeof music !== "object" || !music.title) return null;
  const expiresAt = getMusicExpiry(music);
  if (expiresAt && expiresAt <= Date.now()) return null;
  return music;
};

const getMusicDetails = (userData: any): { title: string; artist: string } | null => {
  const music = getActiveMusic(userData);
  if (!music) return null;
  return {
    title: String(music.title),
    artist: music.artist ? String(music.artist) : "",
  };
};

// "5m", "3h", "2d"
const formatOfflineDuration = (lastSeen: number): string => {
  if (!lastSeen) return "Off";
  const mins = Math.max(1, Math.floor((Date.now() - lastSeen) / 60000));
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
};

const getPresence = (u: any): { offline: boolean; lastSeen: number } => {
  const status: UserStatus = u?.status || "online";
  const offline = status === "invisible" || u?.isOnline === false;
  const raw = u?.lastSeen;
  return { offline, lastSeen: typeof raw === "number" ? raw : 0 };
};

const fmtClock = (s: number) => {
  const total = Math.max(0, Math.floor(s));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
};

const normalizeMessage = (id: string, m: any, myUid: string) => {
  const sender = m.senderId ?? m.sender ?? m.from ?? m.uid ?? "";
  const ts = Number(m.timestamp ?? m.createdAt ?? m.time ?? 0);
  const deleted = !!(m.deleted || m.unsent || m.isDeleted);
  const deletedBy = m.deletedBy ?? sender;

  let text = "";
  if (deleted) text = deletedBy === myUid ? "You unsent a message" : "Message unsent";
  else if (m.text || m.message) text = String(m.text ?? m.message);
  else if (m.imageUrl || m.image) text = "📷 Photo";
  else if (m.audioUrl || m.audio) text = "🎤 Voice message";
  else text = "Sent an attachment";

  const seen =
    m.seen === true || m.read === true || m.isRead === true ||
    !!(m.seenBy && typeof m.seenBy === "object" && Object.keys(m.seenBy).some((k) => k !== sender));

  return { id, sender, ts, text, seen, deleted, fromMe: sender === myUid };
};

const buildChatInfo = (val: any, myUid: string): ChatInfo => {
  if (!val) return EMPTY_INFO;

  const msgs = Object.keys(val)
    .map((k) => normalizeMessage(k, val[k], myUid))
    .sort((a, b) => a.ts - b.ts);

  if (msgs.length === 0) return EMPTY_INFO;

  const last = msgs[msgs.length - 1];
  const unreadCount = msgs.filter((m) => !m.fromMe && !m.seen && !m.deleted).length;

  return {
    lastMessage: last.deleted ? last.text : last.fromMe ? `You: ${last.text}` : last.text,
    lastMessageTime: last.ts,
    lastFromMe: last.fromMe,
    lastSeenByFriend: last.fromMe && last.seen,
    unreadCount,
    hasMessages: true,
  };
};

// ── Status Badge ─────────────────────────────────────────────────────────────
const StatusBadge = ({ status, size = 14 }: { status: UserStatus; size?: number }) => {
  const badgeSize = size + 6;
  const containerStyle = {
    width: badgeSize, height: badgeSize, borderRadius: badgeSize / 2,
    borderWidth: 2.5, borderColor: "white",
    alignItems: "center" as const, justifyContent: "center" as const,
    position: "absolute" as const, bottom: -2, right: -2,
  };

  if (status === "busy") {
    return (
      <View style={[containerStyle, { backgroundColor: "#ef4444" }]}>
        <View style={{ width: size - 6, height: 2, backgroundColor: "white", borderRadius: 2 }} />
      </View>
    );
  }
  if (status === "idle") {
    return (
      <View style={[containerStyle, { backgroundColor: "#eab308" }]}>
        <Ionicons name="moon" size={size - 4} color="white" />
      </View>
    );
  }
  if (status === "invisible") return <View style={[containerStyle, { backgroundColor: "#9ca3af" }]} />;
  return <View style={[containerStyle, { backgroundColor: "#22c55e" }]} />;
};

// ── Offline Duration Badge ("3h") ────────────────────────────────────────────
const OfflineBadge = ({ lastSeen }: { lastSeen: number }) => (
  <View
    pointerEvents="none"
    style={{ position: "absolute", bottom: -7, left: 0, right: 0, alignItems: "center" }}
  >
    <View
      style={{
        backgroundColor: "#6b7280", paddingHorizontal: 6, paddingVertical: 1,
        borderRadius: 999, borderWidth: 2, borderColor: "white",
      }}
    >
      <Text style={{ color: "white", fontSize: 9, fontWeight: "800" }}>
        {formatOfflineDuration(lastSeen)}
      </Text>
    </View>
  </View>
);

// ── Note + Music badge: nakadikit sa taas ng avatar (Messenger-style) ────────
// Ang bubble ay nag-o-overlap sa avatar ng BADGE_OVERLAP px.
const BADGE_SLOT_HEIGHT = 50;
const BADGE_OVERLAP = 16;
const BADGE_NET_HEIGHT = BADGE_SLOT_HEIGHT - BADGE_OVERLAP; // layout space na kinukuha ng badge

const MusicNoteBadge = ({
  note,
  title,
  onPress,
  placeholder = false,
}: {
  note?: string;
  title?: string;
  onPress: () => void;
  placeholder?: boolean; // "+ Note" para sa sarili kapag wala pang laman
}) => {
  const hasNote = !!note;
  const hasMusic = !!title;

  // Walang ipapakita → spacer lang para pantay ang lahat ng avatar
  if (!hasNote && !hasMusic && !placeholder) {
    return <View style={{ height: BADGE_NET_HEIGHT }} />;
  }

  // "+ Note" bubble (sarili lang, kapag wala pang note/music)
  if (!hasNote && !hasMusic && placeholder) {
    return (
      <View
        pointerEvents="box-none"
        style={{
          height: BADGE_SLOT_HEIGHT,
          width: 88,
          alignItems: "center",
          justifyContent: "flex-end",
          marginBottom: -BADGE_OVERLAP,
          zIndex: 20,
          elevation: 20,
        }}
      >
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={onPress}
          style={{
            flexDirection: "row",
            alignItems: "center",
            paddingHorizontal: 10,
            paddingVertical: 5,
            borderRadius: 14,
            backgroundColor: "#ffffff",
            borderWidth: 1.5,
            borderColor: "#fda4af",
            borderStyle: "dashed",
            marginBottom: 2,
          }}
        >
          <Ionicons name="add" size={12} color="#e11d48" />
          <Text style={{ color: "#e11d48", fontSize: 10, fontWeight: "800", marginLeft: 2 }}>
            Note
          </Text>
        </TouchableOpacity>
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            bottom: -2,
            left: 30,
            width: 7,
            height: 7,
            borderRadius: 4,
            backgroundColor: "#ffffff",
            borderWidth: 1.5,
            borderColor: "#fda4af",
          }}
        />
      </View>
    );
  }

  return (
    <View
      pointerEvents="box-none"
      style={{
        height: BADGE_SLOT_HEIGHT,
        width: 88,
        alignItems: "center",
        justifyContent: "flex-end",
        marginBottom: -BADGE_OVERLAP, // humihila pababa → dumidikit/nag-o-overlap sa avatar
        zIndex: 20,
        elevation: 20,
      }}
    >
      <TouchableOpacity
        activeOpacity={0.88}
        onPress={onPress}
        style={{
          minWidth: 52,
          maxWidth: 88,
          borderRadius: 16,
          backgroundColor: "#ffffff",
          borderWidth: 1.5,
          borderColor: "#fecdd3",
          overflow: "hidden",
          shadowColor: "#be123c",
          shadowOpacity: 0.22,
          shadowRadius: 6,
          shadowOffset: { width: 0, height: 3 },
          elevation: 6,
        }}
      >
        {hasNote ? (
          <View style={{ paddingHorizontal: 8, paddingTop: 5, paddingBottom: hasMusic ? 4 : 5 }}>
            <Text
              numberOfLines={hasMusic ? 1 : 2}
              style={{
                color: "#9f1239",
                fontSize: 10,
                lineHeight: 12,
                fontWeight: "800",
                textAlign: "center",
              }}
            >
              {note}
            </Text>
          </View>
        ) : null}

        {hasMusic ? (
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              paddingHorizontal: 7,
              paddingVertical: 4,
              backgroundColor: "#f5f3ff",
              borderTopWidth: hasNote ? 1 : 0,
              borderTopColor: "#ede9fe",
            }}
          >
            <View
              style={{
                width: 14,
                height: 14,
                borderRadius: 7,
                backgroundColor: "#7c3aed",
                alignItems: "center",
                justifyContent: "center",
                marginRight: 4,
              }}
            >
              <Ionicons name="musical-note" size={8} color="white" />
            </View>
            <Text
              numberOfLines={1}
              style={{ color: "#6d28d9", fontSize: 9, fontWeight: "800", flexShrink: 1, maxWidth: 56 }}
            >
              {title}
            </Text>
          </View>
        ) : null}
      </TouchableOpacity>

      {/* thought-bubble tail na dumidikit sa avatar */}
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          bottom: -3,
          left: 30,
          width: 9,
          height: 9,
          borderRadius: 5,
          backgroundColor: "#ffffff",
          borderWidth: 1.5,
          borderColor: "#fecdd3",
        }}
      />
    </View>
  );
};

// ── Spinning Disc Player Modal ───────────────────────────────────────────────
const DISC_SIZE = 270;
const LABEL_SIZE = 150;

const DiscPlayerModal = ({
  owner,
  onClose,
}: {
  owner: DiscOwner | null;
  onClose: () => void;
}) => {
  const visible = !!owner;
  const music = owner?.music;
  const audioUrl: string = music?.audioUrl || "";
  const start = Number(music?.startSec || 0);
  const dur = Number(music?.durationSec || 20) || 20;

  const [spin] = useState(() => new Animated.Value(0));
  const [playing, setPlaying] = useState(false);
  const [elapsed, setElapsed] = useState(0);

  const playerRef = useRef<AudioPlayer | null>(null);
  const spinning = useRef(false);
  const spinVal = useRef(0);

  // ----- vinyl rotation (keeps its angle when paused) -----
  const runSpin = () => {
    spinning.current = true;
    const remaining = 1 - spinVal.current;
    Animated.timing(spin, {
      toValue: 1,
      duration: Math.max(60, 7000 * remaining),
      easing: Easing.linear,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished && spinning.current) {
        spin.setValue(0);
        spinVal.current = 0;
        runSpin();
      }
    });
  };

  const stopSpin = () => {
    spinning.current = false;
    spin.stopAnimation((v) => {
      spinVal.current = v;
    });
  };

  useEffect(() => {
    if (visible && playing) runSpin();
    else stopSpin();
    return () => {
      spinning.current = false;
    };
  }, [playing, visible]);

  // ----- audio: play only the saved clip, loop it -----
  useEffect(() => {
    if (!visible || !audioUrl) return;

    let cancelled = false;
    let looping = false;
    let player: AudioPlayer | null = null;
    let sub: any = null;

    setAudioModeAsync({ playsInSilentMode: true }).catch(() => {});

    try {
      player = createAudioPlayer({ uri: audioUrl });
      playerRef.current = player;
      let ready = start <= 0;

      const begin = () => {
        if (cancelled || !player) return;
        player.play();
        setPlaying(true);
      };

      sub = player.addListener("playbackStatusUpdate", (status: any) => {
        if (cancelled || !player) return;

        if (!ready && status.isLoaded) {
          ready = true;
          Promise.resolve(player.seekTo(start))
            .catch(() => {})
            .finally(begin);
          return;
        }
        if (!ready) return;

        const t = Number(status.currentTime || 0);
        setElapsed(Math.min(dur, Math.max(0, t - start)));

        if ((status.didJustFinish || t >= start + dur) && !looping) {
          looping = true;
          Promise.resolve(player.seekTo(start))
            .catch(() => {})
            .finally(() => {
              if (!cancelled && player) player.play();
              looping = false;
            });
        }
      });

      if (start <= 0) begin();
    } catch (error) {
      console.error("Disc playback error:", error);
    }

    return () => {
      cancelled = true;
      try {
        sub?.remove?.();
        player?.pause();
        player?.remove();
      } catch {}
      playerRef.current = null;
      setPlaying(false);
      setElapsed(0);
    };
  }, [visible, audioUrl, start, dur]);

  // Reset the disc angle every time it opens
  useEffect(() => {
    if (visible) {
      spin.setValue(0);
      spinVal.current = 0;
    }
  }, [visible, spin]);

  const togglePlay = () => {
    const p = playerRef.current;
    if (!p) return;
    try {
      if (playing) {
        p.pause();
        setPlaying(false);
      } else {
        p.play();
        setPlaying(true);
      }
    } catch {}
  };

  const rotate = spin.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });
  const progress = Math.min(1, Math.max(0, elapsed / dur));
  const hasMusic = !!music?.title;
  const firstName = (owner?.name || "").split(" ")[0] || "User";

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <StatusBar barStyle="light-content" />
      <View style={{ flex: 1, backgroundColor: "#0b0f1a" }}>
        {/* blurred profile backdrop */}
        {owner?.image ? (
          <Image
            source={{ uri: owner.image }}
            blurRadius={35}
            resizeMode="cover"
            style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, opacity: 0.4 }}
          />
        ) : null}
        <View
          style={{
            position: "absolute", top: 0, left: 0, right: 0, bottom: 0,
            backgroundColor: "rgba(5, 8, 20, 0.62)",
          }}
        />

        <SafeAreaView style={{ flex: 1 }}>
          {/* header */}
          <View className="flex-row items-center justify-between px-5 pt-2">
            <View className="flex-row items-center">
              <Ionicons name="musical-notes" size={18} color="#fca5a5" />
              <Text className="text-white font-extrabold text-base ml-2">
                {owner?.isMe ? "Your Vibe" : `${firstName}'s Vibe`}
              </Text>
            </View>
            <TouchableOpacity
              onPress={onClose}
              className="w-9 h-9 rounded-full bg-white/15 items-center justify-center"
            >
              <Ionicons name="close" size={22} color="white" />
            </TouchableOpacity>
          </View>

          <View style={{ flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 24 }}>
            {/* note bubble */}
            {owner?.note ? (
              <View style={{ alignItems: "center", marginBottom: 22, maxWidth: 300 }}>
                <View
                  style={{
                    backgroundColor: "#fff1f2",
                    borderWidth: 1,
                    borderColor: "#fda4af",
                    borderRadius: 20,
                    paddingHorizontal: 16,
                    paddingVertical: 10,
                  }}
                >
                  <Text
                    style={{ color: "#9f1239", fontSize: 10, fontWeight: "800", letterSpacing: 1, marginBottom: 2, textAlign: "center" }}
                  >
                    NOTE
                  </Text>
                  <Text style={{ color: "#881337", fontSize: 15, fontWeight: "700", textAlign: "center" }}>
                    {owner.note}
                  </Text>
                </View>
                <View
                  style={{
                    width: 12,
                    height: 12,
                    marginTop: -6,
                    backgroundColor: "#fff1f2",
                    borderRightWidth: 1,
                    borderBottomWidth: 1,
                    borderColor: "#fda4af",
                    transform: [{ rotate: "45deg" }],
                  }}
                />
              </View>
            ) : null}

            {/* spinning disc */}
            <View
              style={{
                shadowColor: "#000",
                shadowOpacity: 0.6,
                shadowRadius: 24,
                shadowOffset: { width: 0, height: 14 },
                elevation: 18,
              }}
            >
              <Animated.View
                style={{
                  width: DISC_SIZE,
                  height: DISC_SIZE,
                  borderRadius: DISC_SIZE / 2,
                  backgroundColor: "#0a0a0a",
                  borderWidth: 3,
                  borderColor: "#1f2937",
                  alignItems: "center",
                  justifyContent: "center",
                  transform: [{ rotate }],
                }}
              >
                {/* vinyl grooves */}
                {[0, 1, 2, 3, 4, 5].map((i) => {
                  const s = DISC_SIZE - 14 - i * 20;
                  return (
                    <View
                      key={i}
                      style={{
                        position: "absolute",
                        width: s,
                        height: s,
                        borderRadius: s / 2,
                        borderWidth: 1,
                        borderColor: i % 2 === 0 ? "rgba(255,255,255,0.09)" : "rgba(255,255,255,0.04)",
                      }}
                    />
                  );
                })}

                {/* light reflection (makes the rotation visible) */}
                <View
                  style={{
                    position: "absolute",
                    top: 18,
                    left: 40,
                    width: 70,
                    height: 8,
                    borderRadius: 4,
                    backgroundColor: "rgba(255,255,255,0.10)",
                    transform: [{ rotate: "-35deg" }],
                  }}
                />

                {/* profile picture label */}
                <View
                  style={{
                    width: LABEL_SIZE,
                    height: LABEL_SIZE,
                    borderRadius: LABEL_SIZE / 2,
                    borderWidth: 5,
                    borderColor: "#dc2626",
                    overflow: "hidden",
                    backgroundColor: "#374151",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  {owner?.image ? (
                    <Image source={{ uri: owner.image }} style={{ width: "100%", height: "100%" }} resizeMode="cover" />
                  ) : (
                    <Ionicons name="person" size={64} color="#9ca3af" />
                  )}
                </View>

                {/* center hole */}
                <View
                  style={{
                    position: "absolute",
                    width: 22,
                    height: 22,
                    borderRadius: 11,
                    backgroundColor: "#0b0f1a",
                    borderWidth: 3,
                    borderColor: "rgba(255,255,255,0.85)",
                  }}
                />
              </Animated.View>
            </View>

            {/* song info */}
            <View style={{ alignItems: "center", marginTop: 28, width: "100%" }}>
              {hasMusic ? (
                <>
                  <Text className="text-white text-xl font-extrabold text-center" numberOfLines={2}>
                    {music.title}
                  </Text>
                  <Text className="text-white/70 text-sm font-semibold mt-1 text-center" numberOfLines={1}>
                    {music.artist || "Unknown artist"}
                  </Text>

                  {/* progress */}
                  <View style={{ width: "100%", marginTop: 18 }}>
                    <View style={{ height: 4, borderRadius: 2, backgroundColor: "rgba(255,255,255,0.2)", overflow: "hidden" }}>
                      <View
                        style={{
                          width: `${progress * 100}%`,
                          height: "100%",
                          backgroundColor: "#ef4444",
                        }}
                      />
                    </View>
                    <View className="flex-row justify-between mt-1.5">
                      <Text style={{ color: "rgba(255,255,255,0.6)", fontSize: 11, fontWeight: "600" }}>
                        {fmtClock(elapsed)}
                      </Text>
                      <Text style={{ color: "rgba(255,255,255,0.6)", fontSize: 11, fontWeight: "600" }}>
                        {fmtClock(dur)}
                      </Text>
                    </View>
                  </View>

                  {/* play / pause */}
                  <TouchableOpacity
                    onPress={togglePlay}
                    activeOpacity={0.85}
                    style={{
                      marginTop: 14,
                      width: 66,
                      height: 66,
                      borderRadius: 33,
                      backgroundColor: "#dc2626",
                      alignItems: "center",
                      justifyContent: "center",
                      borderWidth: 2,
                      borderColor: "rgba(255,255,255,0.35)",
                    }}
                  >
                    <Ionicons name={playing ? "pause" : "play"} size={30} color="white" style={{ marginLeft: playing ? 0 : 3 }} />
                  </TouchableOpacity>
                </>
              ) : (
                <Text className="text-white/70 text-sm font-semibold text-center">
                  No music selected yet.
                </Text>
              )}
            </View>
          </View>
        </SafeAreaView>
      </View>
    </Modal>
  );
};

// ── Map Card (square, same size/style as the story squares) ──────────────────
// Mini map design: green park, blue water, white roads, and friend avatars pinned on it
const AVATAR_SLOTS = [
  { top: 6, left: 6 },
  { top: 12, left: 32 },
  { top: 33, left: 15 },
];

const MapPreviewCard = ({ pins, onPress }: { pins: MapPin[]; onPress: () => void }) => {
  const hasPins = pins.length > 0;
  const shown = pins.slice(0, AVATAR_SLOTS.length);

  return (
    <View className="mr-3.5 items-center">
      {/* kasing-taas ng space ng note badge para pantay lahat */}
      <View style={{ height: BADGE_NET_HEIGHT }} />
      <TouchableOpacity activeOpacity={0.8} onPress={onPress} className="relative">
        <View
          className="w-[68px] h-[68px] rounded-[22px] p-0.5 shadow-sm shadow-gray-200"
          style={{ borderWidth: hasPins ? 2.5 : 2, borderColor: hasPins ? "#ef4444" : "#e5e7eb" }}
        >
          <View
            className="w-full h-full rounded-[18px] overflow-hidden"
            style={{ backgroundColor: "#eef5e6" }}
          >
            {/* park */}
            <View
              style={{
                position: "absolute", top: -6, left: -6, width: 28, height: 24,
                borderRadius: 10, backgroundColor: "#c7e8b5",
              }}
            />
            {/* water */}
            <View
              style={{
                position: "absolute", bottom: -12, right: -10, width: 38, height: 38,
                borderRadius: 19, backgroundColor: "#bfdbfe",
              }}
            />
            {/* roads */}
            <View
              style={{
                position: "absolute", top: 28, left: -14, width: 96, height: 5,
                backgroundColor: "white", transform: [{ rotate: "-32deg" }],
              }}
            />
            <View
              style={{
                position: "absolute", top: 26, left: -14, width: 96, height: 4,
                backgroundColor: "white", transform: [{ rotate: "58deg" }],
              }}
            />
            <View
              style={{
                position: "absolute", top: 40, left: -10, width: 90, height: 3,
                backgroundColor: "#f8fafc", transform: [{ rotate: "8deg" }],
              }}
            />

            {/* pinned friends */}
            {hasPins ? (
              shown.map((p, i) => (
                <View
                  key={p.uid}
                  style={{
                    position: "absolute", ...AVATAR_SLOTS[i],
                    width: 22, height: 22, borderRadius: 11, borderWidth: 2,
                    borderColor: "#ef4444", backgroundColor: "#e5e7eb", overflow: "hidden",
                    alignItems: "center", justifyContent: "center",
                  }}
                >
                  {p.image ? (
                    <Image source={{ uri: p.image }} style={{ width: "100%", height: "100%" }} />
                  ) : (
                    <Ionicons name="person" size={11} color="#9ca3af" />
                  )}
                </View>
              ))
            ) : (
              <View style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center" }}>
                <Ionicons name="location" size={26} color="#ef4444" />
              </View>
            )}
          </View>
        </View>

        {/* corner badge: friend count or map icon */}
        <View
          className="absolute -bottom-1 -right-1 min-w-[20px] h-5 px-1 rounded-full bg-red-600 border-2 border-white items-center justify-center shadow-sm"
        >
          {hasPins ? (
            <Text style={{ color: "white", fontSize: 10, fontWeight: "800" }}>{pins.length}</Text>
          ) : (
            <Ionicons name="map" size={10} color="white" />
          )}
        </View>
      </TouchableOpacity>
      <Text className="text-[11px] text-gray-700 mt-2 font-bold w-[72px] text-center" numberOfLines={1}>
        Friends Map
      </Text>
    </View>
  );
};

// ── Floating Reaction Burst Particle (animated emoji fountain) ────────────────
const FloatingReactionParticle = ({
  particle,
  onComplete,
}: {
  particle: BurstParticle;
  onComplete: (id: string) => void;
}) => {
  const [anim] = useState(() => new Animated.Value(0));

  useEffect(() => {
    const animation = Animated.sequence([
      Animated.delay(particle.delay),
      Animated.timing(anim, {
        toValue: 1,
        duration: 1250,
        useNativeDriver: true,
      }),
    ]);
    animation.start(({ finished }) => {
      if (finished) onComplete(particle.id);
    });
    return () => animation.stop();
  }, [anim, onComplete, particle.delay, particle.id]);

  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: "absolute",
        bottom: 145,
        left: "50%",
        marginLeft: particle.startX - 24,
        zIndex: 60,
        opacity: anim.interpolate({
          inputRange: [0, 0.15, 0.72, 1],
          outputRange: [0, 1, 1, 0],
        }),
        transform: [
          {
            translateX: anim.interpolate({
              inputRange: [0, 0.5, 1],
              outputRange: [0, particle.driftX * 0.55, particle.driftX],
            }),
          },
          {
            translateY: anim.interpolate({
              inputRange: [0, 1],
              outputRange: [0, -particle.riseY],
            }),
          },
          {
            scale: anim.interpolate({
              inputRange: [0, 0.22, 0.65, 1],
              outputRange: [0.25, particle.peakScale, particle.peakScale * 0.9, 0.7],
            }),
          },
          {
            rotate: anim.interpolate({
              inputRange: [0, 1],
              outputRange: ["0deg", `${particle.rotateDeg}deg`],
            }),
          },
        ],
      }}
    >
      <Text
        style={{
          fontSize: 42,
          textShadowColor: "rgba(0,0,0,0.45)",
          textShadowOffset: { width: 0, height: 3 },
          textShadowRadius: 6,
        }}
      >
        {particle.emoji}
      </Text>
    </Animated.View>
  );
};

// ── Animated Quick Reaction Button ───────────────────────────────────────────
const ReactionDockButton = ({
  emoji,
  selected,
  onPress,
}: {
  emoji: string;
  selected: boolean;
  onPress: () => void;
}) => {
  const [scaleAnim] = useState(() => new Animated.Value(1));

  const handlePress = () => {
    scaleAnim.setValue(0.72);
    Animated.spring(scaleAnim, {
      toValue: 1,
      friction: 4,
      tension: 180,
      useNativeDriver: true,
    }).start();
    onPress();
  };

  return (
    <TouchableOpacity activeOpacity={0.75} onPress={handlePress}>
      <Animated.View
        style={{
          width: 44,
          height: 44,
          borderRadius: 22,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: selected
            ? "rgba(220, 38, 38, 0.35)"
            : "rgba(255, 255, 255, 0.10)",
          borderWidth: selected ? 1.5 : 1,
          borderColor: selected ? "#f87171" : "rgba(255, 255, 255, 0.14)",
          transform: [{ scale: scaleAnim }],
        }}
      >
        <Text style={{ fontSize: 23 }}>{emoji}</Text>
      </Animated.View>
    </TouchableOpacity>
  );
};

// ══════════════════════════════════════════════════════════════════════════════
const Message = () => {
  const currentUser = auth.currentUser;

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [searchText, setSearchText] = useState("");
  const [activeTab, setActiveTab] = useState<"All" | "Unread" | "Groups">("All");

  const [currentUserData, setCurrentUserData] = useState<any>(null);
  const [statusModalVisible, setStatusModalVisible] = useState(false);

  const [friendUids, setFriendUids] = useState<string[]>([]);
  const [friendUsers, setFriendUsers] = useState<Record<string, any>>({});
  const [chatInfos, setChatInfos] = useState<Record<string, ChatInfo>>({});
  const [tick, setTick] = useState(0);

  // Disc player (music + note)
  const [discOwner, setDiscOwner] = useState<DiscOwner | null>(null);

  // Stories
  const [storiesByUserId, setStoriesByUserId] = useState<Record<string, Story[]>>({});
  const [activeStoryGroup, setActiveStoryGroup] = useState<Story[] | null>(null);
  const [currentStoryIndex, setCurrentStoryIndex] = useState(0);
  const [isViewerPaused, setIsViewerPaused] = useState(false);
  const [storyProgressAnim] = useState(() => new Animated.Value(0));

  // Story reply / reaction
  const [replyText, setReplyText] = useState("");
  const [replyFocused, setReplyFocused] = useState(false);
  const [sendingReply, setSendingReply] = useState(false);
  const [floatingEmoji, setFloatingEmoji] = useState<string | null>(null);
  const [reactionBursts, setReactionBursts] = useState<BurstParticle[]>([]);
  const [reactionAnim] = useState(() => new Animated.Value(0));
  const storyRepliesScrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const burstSeqRef = useRef(0);

  // ── PRESENCE ───────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!currentUser) return;
    const myRef = ref(database, `users/${currentUser.uid}`);
    const connectedRef = ref(database, ".info/connected");

    const unsubConnected = onValue(connectedRef, async (snap) => {
      if (snap.val() !== true) return;
      try {
        await onDisconnect(myRef).update({ isOnline: false, lastSeen: serverTimestamp() });
        await update(myRef, { isOnline: true, lastSeen: serverTimestamp() });
      } catch (err) {
        console.error("Presence error:", err);
      }
    });

    const appStateSub = AppState.addEventListener("change", (state) => {
      update(myRef, {
        isOnline: state === "active",
        lastSeen: serverTimestamp(),
      }).catch(() => {});
    });

    return () => {
      unsubConnected();
      appStateSub.remove();
    };
  }, [currentUser]);

  // Refresh offline labels (and expiry checks) every minute
  useEffect(() => {
    const t = setInterval(() => setTick((v) => v + 1), 60000);
    return () => clearInterval(t);
  }, []);

  // Remove this user's expired note from Firebase. Other users' expired notes
  // are hidden locally and are cleaned up by their own app when they open it.
  useEffect(() => {
    if (!currentUser || !currentUserData?.note) return;
    const expiresAt = Number(currentUserData?.noteExpiresAt || 0);
    if (expiresAt > 0 && expiresAt <= Date.now()) {
      remove(ref(database, `users/${currentUser.uid}/note`)).catch((err) =>
        console.warn("Could not clear expired note:", err)
      );
      remove(ref(database, `users/${currentUser.uid}/noteCreatedAt`)).catch(() => {});
      remove(ref(database, `users/${currentUser.uid}/noteExpiresAt`)).catch(() => {});
    }
  }, [currentUser, currentUserData?.note, currentUserData?.noteExpiresAt, tick]);

  // Remove this user's expired music (120 hours) from Firebase.
  // Other users' expired music is hidden locally by getActiveMusic().
  useEffect(() => {
    if (!currentUser || !currentUserData?.music) return;
    const expiresAt = getMusicExpiry(currentUserData.music);
    if (expiresAt > 0 && expiresAt <= Date.now()) {
      remove(ref(database, `users/${currentUser.uid}/music`)).catch((err) =>
        console.warn("Could not clear expired music:", err)
      );
    }
  }, [currentUser, currentUserData?.music, tick]);

  // ── Current user, friends list, stories ────────────────────────────────────
  useEffect(() => {
    if (!currentUser) {
      setLoading(false);
      return;
    }

    const unsubUser = onValue(ref(database, `users/${currentUser.uid}`), (snap) => {
      if (snap.exists()) setCurrentUserData(snap.val());
    });

    const unsubFriends = onValue(ref(database, `users/${currentUser.uid}/friend`), (snap) => {
      if (!snap.exists()) {
        setFriendUids([]);
        setLoading(false);
        setRefreshing(false);
        return;
      }
      const data = snap.val();
      const uids = Array.from(
        new Set(Object.keys(data).map((key) => (data[key]?.uid as string) || key))
      ).filter((u) => u && u !== currentUser.uid);

      setFriendUids((prev) =>
        prev.length === uids.length && prev.every((u, i) => u === uids[i]) ? prev : uids
      );
      setLoading(false);
      setRefreshing(false);
    });

    const unsubStories = onValue(ref(database, "stories"), async (snap) => {
      if (!snap.exists()) {
        setStoriesByUserId({});
        return;
      }
      const allStoriesData = snap.val();
      const now = Date.now();
      const validMap: Record<string, Story[]> = {};

      for (const uId of Object.keys(allStoriesData)) {
        const userStoriesObj = allStoriesData[uId];
        const userValidStories: Story[] = [];

        for (const storyKey of Object.keys(userStoriesObj)) {
          const s = userStoriesObj[storyKey];
          if (s.expiresAt && now > s.expiresAt) {
            remove(ref(database, `stories/${uId}/${storyKey}`));
            if (s.storagePath) deleteObject(storageRef(storage, s.storagePath)).catch(() => {});
          } else {
            userValidStories.push({
              id: s.id || storyKey,
              userId: s.userId || uId,
              userName: s.userName || "User",
              userImage: s.userImage || "",
              imageUrl: s.imageUrl,
              storagePath: s.storagePath,
              text: s.text || "",
              textColor: s.textColor || "#ffffff",
              textBgStyle: s.textBgStyle || "translucent",
              stickers: s.stickers || [],
              filter: s.filter || "normal",
              createdAt: s.createdAt || now,
              expiresAt: s.expiresAt || now + 5 * 60 * 60 * 1000,
              views: s.views || {},
              replies: s.replies || {},
              reactions: s.reactions || {},
            });
          }
        }

        if (userValidStories.length > 0) {
          userValidStories.sort((a, b) => a.createdAt - b.createdAt);
          validMap[uId] = userValidStories;
        }
      }
      setStoriesByUserId(validMap);
    });

    return () => {
      unsubUser();
      unsubFriends();
      unsubStories();
    };
  }, [currentUser]);

  // ── LIVE: each friend → profile/presence + messages ────────────────────────
  const friendUidsKey = friendUids.join(",");
  useEffect(() => {
    if (!currentUser || friendUids.length === 0) return;
    const unsubs: Array<() => void> = [];

    friendUids.forEach((uid) => {
      unsubs.push(
        onValue(ref(database, `users/${uid}`), (snap) => {
          setFriendUsers((prev) => ({ ...prev, [uid]: snap.exists() ? snap.val() : null }));
        })
      );

      const chatId = getChatId(currentUser.uid, uid);

      unsubs.push(
        onValue(
          query(ref(database, `${CHATS_PATH}/${chatId}/${MESSAGES_KEY}`), limitToLast(50)),
          (snap) => {
            const val = snap.exists() ? snap.val() : null;
            setChatInfos((prev) => ({ ...prev, [uid]: buildChatInfo(val, currentUser.uid) }));
          }
        )
      );
    });

    return () => unsubs.forEach((u) => u());
  }, [currentUser, friendUidsKey]);

  // ── Derived ────────────────────────────────────────────────────────────────
  const myDayFriends: Friend[] = useMemo(() => {
    return friendUids.map((uid) => {
      const u = friendUsers[uid];
      const { offline, lastSeen } = getPresence(u);
      return {
        uid, name: constructName(u), profileImage: u?.profileImage || "",
        status: (u?.status || "online") as UserStatus, offline, lastSeen,
        note: getActiveNote(u), music: getActiveMusic(u),
      };
    });
  }, [friendUids, friendUsers, tick]);

  // Friends who are sharing their location with me (shown on the map card)
  const mapPins: MapPin[] = useMemo(() => {
    if (!currentUser) return [];
    const list: MapPin[] = [];
    friendUids.forEach((uid) => {
      const u = friendUsers[uid];
      const s = u?.mapShare;
      if (
        s?.enabled &&
        typeof s.latitude === "number" &&
        typeof s.longitude === "number" &&
        s.visibleTo?.[currentUser.uid]
      ) {
        list.push({ uid, name: constructName(u), image: u?.profileImage || "" });
      }
    });
    return list;
  }, [friendUids, friendUsers, currentUser]);

  const conversations: Conversation[] = useMemo(() => {
    const list = friendUids.map((uid) => {
      const u = friendUsers[uid];
      const info: ChatInfo = chatInfos[uid] || EMPTY_INFO;
      const { offline, lastSeen } = getPresence(u);
      return {
        id: `conv_${uid}`, friendUid: uid, friendName: constructName(u),
        friendImage: u?.profileImage || "",
        status: (u?.status || "online") as UserStatus, offline, lastSeen, ...info,
      } as Conversation;
    });
    list.sort((a, b) => b.lastMessageTime - a.lastMessageTime);
    return list;
  }, [friendUids, friendUsers, chatInfos, tick]);

  // ── Delete chat (for everyone only) ────────────────────────────────────────
  const deleteForEveryone = async (conv: Conversation) => {
    if (!currentUser) return;
    try {
      const chatId = getChatId(currentUser.uid, conv.friendUid);
      await remove(ref(database, `${CHATS_PATH}/${chatId}`));
    } catch (err) {
      console.error("Delete for everyone failed:", err);
      Alert.alert("Error", "Could not delete the chat. Please try again.");
    }
  };

  const confirmDelete = (conv: Conversation) => {
    Alert.alert(
      "Delete for everyone?",
      `All messages between you and ${conv.friendName} will be deleted for both of you. This cannot be undone.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => deleteForEveryone(conv),
        },
      ]
    );
  };

  // ── Story viewer ───────────────────────────────────────────────────────────
  useEffect(() => {
    if (!activeStoryGroup || isViewerPaused) return;

    storyProgressAnim.setValue(0);
    const animation = Animated.timing(storyProgressAnim, {
      toValue: 1, duration: 5000, useNativeDriver: false,
    });
    animation.start(({ finished }) => {
      if (finished) handleNextStorySlide();
    });

    const currentStory = activeStoryGroup[currentStoryIndex];
    if (
      currentUser && currentStory &&
      currentStory.userId !== currentUser.uid &&
      (!currentStory.views || !currentStory.views[currentUser.uid])
    ) {
      set(
        ref(database, `stories/${currentStory.userId}/${currentStory.id}/views/${currentUser.uid}`),
        Date.now()
      );
    }
    return () => animation.stop();
  }, [activeStoryGroup, currentStoryIndex, isViewerPaused]);

  // Clear the reply box whenever the slide changes
  useEffect(() => {
    setReplyText("");
    setReplyFocused(false);
  }, [currentStoryIndex, activeStoryGroup]);

  const handleNextStorySlide = () => {
    if (!activeStoryGroup) return;
    if (currentStoryIndex < activeStoryGroup.length - 1) setCurrentStoryIndex((p) => p + 1);
    else closeStoryViewer();
  };

  const handlePrevStorySlide = () => {
    if (!activeStoryGroup) return;
    if (currentStoryIndex > 0) setCurrentStoryIndex((p) => p - 1);
    else storyProgressAnim.setValue(0);
  };

  // Tapping the story while the keyboard is open only closes the keyboard
  const handleZoneTap = (dir: "prev" | "next") => {
    if (replyFocused) {
      Keyboard.dismiss();
      return;
    }
    if (dir === "prev") handlePrevStorySlide();
    else handleNextStorySlide();
  };

  const openStoryViewer = (stories: Story[], startIndex = 0) => {
    if (!stories || stories.length === 0) return;
    setActiveStoryGroup(stories);
    setCurrentStoryIndex(startIndex);
    setIsViewerPaused(false);
  };

  const closeStoryViewer = () => {
    Keyboard.dismiss();
    setActiveStoryGroup(null);
    setCurrentStoryIndex(0);
    setIsViewerPaused(false);
    setReplyText("");
    setReplyFocused(false);
    setFloatingEmoji(null);
    setReactionBursts([]);
    storyProgressAnim.setValue(0);
  };

  const handleDeleteCurrentStory = () => {
    if (!activeStoryGroup || !currentUser) return;
    const storyToDelete = activeStoryGroup[currentStoryIndex];
    if (!storyToDelete || storyToDelete.userId !== currentUser.uid) return;

    Alert.alert("Delete Story?", "Are you sure you want to delete this story from My Day?", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          try {
            await remove(ref(database, `stories/${currentUser.uid}/${storyToDelete.id}`));
            if (storyToDelete.storagePath) {
              deleteObject(storageRef(storage, storyToDelete.storagePath)).catch(() => {});
            }
            closeStoryViewer();
          } catch (err) {
            console.error("Failed to delete story:", err);
          }
        },
      },
    ]);
  };

  // ── Story reactions + replies ──────────────────────────────────────────────
  const handleBurstComplete = (id: string) => {
    setReactionBursts((prev) => prev.filter((p) => p.id !== id));
  };

  const playReactionAnimation = (emoji: string) => {
    setFloatingEmoji(emoji);
    reactionAnim.setValue(0);
    Animated.sequence([
      Animated.spring(reactionAnim, {
        toValue: 0.38,
        friction: 5,
        tension: 140,
        useNativeDriver: true,
      }),
      Animated.timing(reactionAnim, {
        toValue: 1,
        duration: 950,
        useNativeDriver: true,
      }),
    ]).start(({ finished }) => {
      if (finished) setFloatingEmoji(null);
    });

    burstSeqRef.current += 1;
    const baseId = `burst_${burstSeqRef.current}`;
    const offsets = [-85, -45, -15, 18, 50, 88, 0];
    const newParticles: BurstParticle[] = offsets.map((x, idx) => ({
      id: `${baseId}_${idx}`,
      emoji,
      startX: x,
      driftX: (idx % 2 === 0 ? -1 : 1) * (18 + (idx % 3) * 16),
      riseY: 220 + (idx % 4) * 55,
      peakScale: idx === 6 ? 1.45 : 0.95 + (idx % 3) * 0.2,
      rotateDeg: (idx % 2 === 0 ? -1 : 1) * (10 + idx * 5),
      delay: idx * 55,
    }));

    setReactionBursts((prev) => [...prev.slice(-14), ...newParticles]);
  };

  // Sends to the story's reply list AND to the normal chat with the story owner
  const sendStoryInteraction = async (story: Story, kind: "message" | "reaction", value: string) => {
    if (!currentUser || story.userId === currentUser.uid) return false;
    const trimmed = value.trim();
    if (!trimmed) return false;

    const now = Date.now();
    const chatId = getChatId(currentUser.uid, story.userId);
    const chatText = kind === "reaction" ? `Reacted ${trimmed} to your story` : trimmed;

    try {
      await Promise.all([
        // 1) Shows up in the conversation
        push(ref(database, `${CHATS_PATH}/${chatId}/${MESSAGES_KEY}`), {
          senderId: currentUser.uid,
          text: chatText,
          timestamp: now,
          storyReply: {
            storyId: story.id,
            ownerId: story.userId,
            imageUrl: story.imageUrl,
            kind,
            ...(kind === "reaction" ? { emoji: trimmed } : {}),
          },
        }),
        // 2) Shows up on the story itself (My Day)
        push(ref(database, `stories/${story.userId}/${story.id}/replies`), {
          userId: currentUser.uid,
          userName: constructName(currentUserData),
          userImage: currentUserData?.profileImage || "",
          text: trimmed,
          kind,
          createdAt: now,
        }),
        // 3) Remember my latest reaction on this story
        kind === "reaction"
          ? set(ref(database, `stories/${story.userId}/${story.id}/reactions/${currentUser.uid}`), trimmed)
          : Promise.resolve(),
      ]);
      return true;
    } catch (err) {
      console.error("Failed to send story interaction:", err);
      Alert.alert("Error", "Could not send. Please try again.");
      return false;
    }
  };

  const handleSendReply = async () => {
    if (!liveStory || sendingReply) return;
    const text = replyText.trim();
    if (!text) return;
    setSendingReply(true);
    const ok = await sendStoryInteraction(liveStory, "message", text);
    setSendingReply(false);
    if (ok) {
      setReplyText("");
      Keyboard.dismiss();
      setReplyFocused(false);
      setIsViewerPaused(false);
    }
  };

  const handleReact = async (emoji: string) => {
    if (!liveStory) return;
    playReactionAnimation(emoji);
    await sendStoryInteraction(liveStory, "reaction", emoji);
  };

  const handleUpdateStatus = async (newStatus: UserStatus) => {
    if (!currentUser) return;
    try {
      await set(ref(database, `users/${currentUser.uid}/status`), newStatus);
      setStatusModalVisible(false);
    } catch (error) {
      console.error("Failed to update status", error);
    }
  };

  // ── Filter ─────────────────────────────────────────────────────────────────
  let filteredConversations = conversations;
  if (searchText.trim()) {
    filteredConversations = filteredConversations.filter((c) =>
      c.friendName.toLowerCase().includes(searchText.toLowerCase())
    );
  }
  if (activeTab === "Unread") {
    filteredConversations = filteredConversations.filter((c) => c.unreadCount > 0);
  }

  const onRefresh = () => {
    setRefreshing(true);
    setTick((v) => v + 1);
    setTimeout(() => setRefreshing(false), 1200);
  };

  if (loading) {
    return (
      <SafeAreaView className="flex-1 bg-white justify-center items-center">
        <ActivityIndicator size="large" color="#dc2626" />
      </SafeAreaView>
    );
  }

  const myStatus: UserStatus = currentUserData?.status || "online";
  const myStories: Story[] = currentUser ? storiesByUserId[currentUser.uid] || [] : [];
  const myNote = getActiveNote(currentUserData);
  const myActiveMusic = getActiveMusic(currentUserData); // nawawala pagkatapos ng 120 hrs
  const myMusic = getMusicDetails(currentUserData);
  const currentViewedStory = activeStoryGroup ? activeStoryGroup[currentStoryIndex] : null;

  // Live version of the story (so new replies/reactions appear instantly)
  const liveStory: Story | null = currentViewedStory
    ? storiesByUserId[currentViewedStory.userId]?.find((s) => s.id === currentViewedStory.id) ||
      currentViewedStory
    : null;
  const isOwnStory = !!(currentUser && liveStory && liveStory.userId === currentUser.uid);

  const replyList: StoryReply[] = liveStory
    ? Object.keys(liveStory.replies || {})
        .map((k) => ({ id: k, ...(liveStory.replies as any)[k] } as StoryReply))
        .sort((a, b) => a.createdAt - b.createdAt)
    : [];

  // Owner sees everyone's replies, a viewer sees all their own sent messages/reactions on this My Day
  const visibleReplies: StoryReply[] = isOwnStory
    ? replyList.slice(-10)
    : replyList.filter((r) => r.userId === currentUser?.uid).slice(-10);

  const myReaction = liveStory && currentUser ? liveStory.reactions?.[currentUser.uid] : undefined;

  const reactionSummary = liveStory?.reactions
    ? Object.entries(
        Object.values(liveStory.reactions).reduce<Record<string, number>>((acc, emoji) => {
          acc[emoji] = (acc[emoji] || 0) + 1;
          return acc;
        }, {})
      )
    : [];

  const openChatWith = (uid: string, name: string, image?: string) => {
    closeStoryViewer();
    router.push({ pathname: "/Message/ChatPage", params: { uid, name, image: image || "" } });
  };

  const statusOptions: { key: UserStatus; title: string; sub: string; color: string; bg: string; border: string }[] = [
    { key: "online", title: "Online", sub: "You're available to chat", color: "#22c55e", bg: "bg-green-50", border: "border-green-100" },
    { key: "busy", title: "Busy", sub: "Do not disturb", color: "#ef4444", bg: "bg-red-50", border: "border-red-100" },
    { key: "idle", title: "Idle", sub: "Away from device", color: "#eab308", bg: "bg-yellow-50", border: "border-yellow-100" },
    { key: "invisible", title: "Invisible", sub: "Appear offline to others", color: "#9ca3af", bg: "bg-gray-50", border: "border-gray-200" },
  ];

  return (
    <SafeAreaView className="flex-1 bg-white">
      {/* ── HEADER ── */}
      <View className="flex-row items-center justify-between px-5 pt-3 pb-2 z-10">
        <View className="flex-row items-center">
          <TouchableOpacity onPress={() => router.back()} className="p-2 -ml-2 mr-1">
            <Ionicons name="chevron-back" size={28} color="#000" />
          </TouchableOpacity>
          <Text className="text-[22px] font-extrabold text-gray-900 tracking-tight">VMessage</Text>
        </View>

        <TouchableOpacity
          className="flex-row items-center bg-gray-50 px-3 py-1.5 rounded-full border border-gray-200"
          onPress={() => setStatusModalVisible(true)}
        >
          <View className="relative w-7 h-7">
            {currentUserData?.profileImage ? (
              <Image source={{ uri: currentUserData.profileImage }} className="w-full h-full rounded-full bg-gray-200" />
            ) : (
              <View className="w-full h-full rounded-full bg-gray-200 items-center justify-center">
                <Ionicons name="person" size={14} color="#9ca3af" />
              </View>
            )}
            <StatusBadge status={myStatus} size={10} />
          </View>
          <Ionicons name="chevron-down" size={14} color="#6b7280" style={{ marginLeft: 6 }} />
        </TouchableOpacity>
      </View>

      {/* ── STATUS MODAL ── */}
      <Modal visible={statusModalVisible} transparent animationType="fade" onRequestClose={() => setStatusModalVisible(false)}>
        <TouchableOpacity
          className="flex-1 bg-black/40 justify-center items-center px-6"
          activeOpacity={1}
          onPress={() => setStatusModalVisible(false)}
        >
          <View className="bg-white w-full rounded-3xl overflow-hidden p-2">
            <View className="py-4 border-b border-gray-100 items-center">
              <Text className="text-lg font-bold text-gray-900">Set Status</Text>
              <Text className="text-sm text-gray-500">Let your friends know what you're up to</Text>
            </View>

            {statusOptions.map((opt, i) => (
              <TouchableOpacity
                key={opt.key}
                className={`flex-row items-center px-5 py-4 ${i < statusOptions.length - 1 ? "border-b border-gray-50" : ""}`}
                onPress={() => handleUpdateStatus(opt.key)}
              >
                <View className={`w-10 h-10 rounded-full ${opt.bg} items-center justify-center mr-4 border ${opt.border}`}>
                  <View style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: opt.color }} />
                </View>
                <View className="flex-1">
                  <Text className="text-base font-bold text-gray-900">{opt.title}</Text>
                  <Text className="text-xs text-gray-500">{opt.sub}</Text>
                </View>
                {myStatus === opt.key && <Ionicons name="checkmark-circle" size={24} color={opt.color} />}
              </TouchableOpacity>
            ))}
          </View>
        </TouchableOpacity>
      </Modal>

      {/* ── DISC PLAYER (profile spinning like a vinyl + music + note) ── */}
      <DiscPlayerModal owner={discOwner} onClose={() => setDiscOwner(null)} />

      {/* ── STORY VIEWER (MY DAY) ── */}
      {activeStoryGroup && currentViewedStory && liveStory && (
        <Modal visible transparent animationType="fade" onRequestClose={closeStoryViewer}>
          <StatusBar barStyle="light-content" />
          <View className="flex-1 bg-black justify-between">
            <Image
              source={{ uri: currentViewedStory.imageUrl }}
              className="absolute inset-0 w-full h-full"
              resizeMode="cover"
            />

            {currentViewedStory.filter && FILTER_OVERLAYS[currentViewedStory.filter] && (
              <View
                className="absolute inset-0"
                style={{ backgroundColor: FILTER_OVERLAYS[currentViewedStory.filter] }}
                pointerEvents="none"
              />
            )}

            {/* Top & Bottom layered scrims para malinaw basahin kahit maliwanag ang photo */}
            <View
              pointerEvents="none"
              style={{
                position: "absolute", top: 0, left: 0, right: 0, height: 185, zIndex: 5,
                backgroundColor: "rgba(0,0,0,0.34)",
              }}
            />
            <View
              pointerEvents="none"
              style={{
                position: "absolute", top: 0, left: 0, right: 0, height: 95, zIndex: 5,
                backgroundColor: "rgba(0,0,0,0.28)",
              }}
            />
            <View
              pointerEvents="none"
              style={{
                position: "absolute", bottom: 0, left: 0, right: 0, height: 320, zIndex: 5,
                backgroundColor: "rgba(0,0,0,0.36)",
              }}
            />
            <View
              pointerEvents="none"
              style={{
                position: "absolute", bottom: 0, left: 0, right: 0, height: 170, zIndex: 5,
                backgroundColor: "rgba(0,0,0,0.44)",
              }}
            />

            {currentViewedStory.text ? (
              <View className="absolute inset-0 justify-center items-center px-6 z-10" pointerEvents="none">
                <View
                  className={`px-5 py-2.5 rounded-2xl items-center ${
                    currentViewedStory.textBgStyle === "translucent"
                      ? "bg-black/60"
                      : currentViewedStory.textBgStyle === "solid"
                      ? "bg-white"
                      : "bg-transparent"
                  }`}
                  style={
                    currentViewedStory.textBgStyle === "none"
                      ? { shadowColor: "#000", shadowOffset: { width: 1, height: 1 }, shadowOpacity: 0.8, shadowRadius: 4, elevation: 4 }
                      : undefined
                  }
                >
                  <Text
                    style={{
                      color: currentViewedStory.textBgStyle === "solid" ? "#111827" : currentViewedStory.textColor || "#ffffff",
                      fontSize: 24, fontWeight: "800", textAlign: "center",
                    }}
                  >
                    {currentViewedStory.text}
                  </Text>
                </View>
              </View>
            ) : null}

            {currentViewedStory.stickers?.map((sticker: any) => (
              <View
                key={sticker.id}
                style={{ position: "absolute", top: sticker.y, left: sticker.x, zIndex: 10 }}
                pointerEvents="none"
              >
                {sticker.type === "emoji" ? (
                  <Text style={{ fontSize: 46 }}>{sticker.content}</Text>
                ) : (
                  <View className={`px-3 py-1.5 rounded-full ${sticker.bg || "bg-red-500"} shadow-md`}>
                    <Text className="text-white font-extrabold text-sm">{sticker.label}</Text>
                  </View>
                )}
              </View>
            ))}

            {/* TOP: progress + frosted glass header */}
            <SafeAreaView className="z-30 pt-2 px-3" pointerEvents="box-none">
              <View className="flex-row items-center gap-1.5 mb-2.5 px-1" pointerEvents="none">
                {activeStoryGroup.map((story, index) => {
                  let progressWidth: any = "0%";
                  if (index < currentStoryIndex) progressWidth = "100%";
                  else if (index === currentStoryIndex) {
                    progressWidth = storyProgressAnim.interpolate({
                      inputRange: [0, 1], outputRange: ["0%", "100%"],
                    });
                  }
                  return (
                    <View key={story.id} className="flex-1 h-[3.5px] bg-white/30 rounded-full overflow-hidden">
                      <Animated.View style={{ width: progressWidth, height: "100%", backgroundColor: "#ffffff" }} />
                    </View>
                  );
                })}
              </View>

              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  backgroundColor: "rgba(15, 23, 42, 0.52)",
                  borderWidth: 1,
                  borderColor: "rgba(255, 255, 255, 0.16)",
                  borderRadius: 24,
                  paddingHorizontal: 10,
                  paddingVertical: 8,
                }}
              >
                <View className="flex-row items-center flex-1 mr-2">
                  <View
                    style={{
                      width: 40,
                      height: 40,
                      borderRadius: 20,
                      padding: 2,
                      borderWidth: 2,
                      borderColor: "#ef4444",
                      marginRight: 10,
                    }}
                  >
                    <View className="w-full h-full rounded-full bg-gray-700 overflow-hidden items-center justify-center">
                      {currentViewedStory.userImage ? (
                        <Image source={{ uri: currentViewedStory.userImage }} className="w-full h-full" />
                      ) : (
                        <Ionicons name="person" size={18} color="white" />
                      )}
                    </View>
                  </View>
                  <View className="flex-1">
                    <View className="flex-row items-center">
                      <Text className="text-white font-extrabold text-sm tracking-wide" numberOfLines={1}>
                        {currentViewedStory.userName}
                      </Text>
                      {isViewerPaused && (
                        <View className="ml-2 px-2 py-0.5 rounded-full bg-white/15">
                          <Text style={{ color: "#fca5a5", fontSize: 9, fontWeight: "800" }}>PAUSED</Text>
                        </View>
                      )}
                    </View>
                    <Text className="text-white/75 text-[11px] font-medium mt-0.5">
                      {formatStoryTime(currentViewedStory.createdAt, currentViewedStory.expiresAt)}
                    </Text>
                  </View>
                </View>

                <View className="flex-row items-center gap-2">
                  {isOwnStory ? (
                    <>
                      <View className="flex-row items-center bg-white/10 px-2.5 py-1.5 rounded-full border border-white/15">
                        <Ionicons name="eye" size={13} color="#ffffff" />
                        <Text className="text-white text-xs font-bold ml-1">
                          {Object.keys(liveStory.views || {}).length}
                        </Text>
                      </View>
                      <View className="flex-row items-center bg-white/10 px-2.5 py-1.5 rounded-full border border-white/15">
                        <Ionicons name="chatbubble" size={12} color="#fca5a5" />
                        <Text className="text-white text-xs font-bold ml-1">{replyList.length}</Text>
                      </View>
                      <TouchableOpacity
                        onPress={handleDeleteCurrentStory}
                        className="w-8 h-8 rounded-full bg-red-500/20 border border-red-400/30 items-center justify-center"
                      >
                        <Ionicons name="trash-outline" size={17} color="#fca5a5" />
                      </TouchableOpacity>
                    </>
                  ) : myReaction ? (
                    <View className="flex-row items-center bg-red-600/35 border border-red-400/40 px-2.5 py-1 rounded-full">
                      <Text style={{ fontSize: 13 }}>{myReaction}</Text>
                    </View>
                  ) : null}

                  <TouchableOpacity
                    onPress={closeStoryViewer}
                    className="w-8 h-8 rounded-full bg-white/15 items-center justify-center"
                  >
                    <Ionicons name="close" size={20} color="white" />
                  </TouchableOpacity>
                </View>
              </View>
            </SafeAreaView>

            {/* TAP ZONES (previous / next) */}
            <View className="absolute inset-0 flex-row z-20">
              <TouchableOpacity
                className="w-[30%] h-full" activeOpacity={1}
                onPress={() => handleZoneTap("prev")}
                onPressIn={() => setIsViewerPaused(true)}
                onPressOut={() => { if (!replyFocused) setIsViewerPaused(false); }}
              />
              <TouchableOpacity
                className="w-[70%] h-full" activeOpacity={1}
                onPress={() => handleZoneTap("next")}
                onPressIn={() => setIsViewerPaused(true)}
                onPressOut={() => { if (!replyFocused) setIsViewerPaused(false); }}
              />
            </View>

            {/* MULTI-PARTICLE FLOATING REACTION BURST */}
            {reactionBursts.map((particle) => (
              <FloatingReactionParticle
                key={particle.id}
                particle={particle}
                onComplete={handleBurstComplete}
              />
            ))}

            {/* CENTER HERO REACTION POP BADGE */}
            {floatingEmoji && (
              <Animated.View
                pointerEvents="none"
                style={{
                  position: "absolute", left: 0, right: 0, bottom: 210, alignItems: "center", zIndex: 65,
                  opacity: reactionAnim.interpolate({ inputRange: [0, 0.15, 0.72, 1], outputRange: [0, 1, 1, 0] }),
                  transform: [
                    { translateY: reactionAnim.interpolate({ inputRange: [0, 1], outputRange: [20, -135] }) },
                    { scale: reactionAnim.interpolate({ inputRange: [0, 0.28, 0.6, 1], outputRange: [0.35, 1.3, 1.1, 0.9] }) },
                  ],
                }}
              >
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    backgroundColor: "rgba(15, 23, 42, 0.78)",
                    borderWidth: 1.5,
                    borderColor: "rgba(255,255,255,0.28)",
                    borderRadius: 999,
                    paddingHorizontal: 18,
                    paddingVertical: 10,
                    shadowColor: "#000",
                    shadowOpacity: 0.45,
                    shadowRadius: 12,
                    shadowOffset: { width: 0, height: 6 },
                    elevation: 10,
                  }}
                >
                  <Text style={{ fontSize: 38, marginRight: 8 }}>{floatingEmoji}</Text>
                  <Text style={{ color: "#ffffff", fontSize: 14, fontWeight: "800", letterSpacing: 0.3 }}>
                    Reacted!
                  </Text>
                </View>
              </Animated.View>
            )}

            {/* BOTTOM: live My Day messages + reaction dock + message input */}
            <KeyboardAvoidingView
              className="absolute left-0 right-0 bottom-0 z-40"
              behavior={Platform.OS === "ios" ? "padding" : undefined}
              pointerEvents="box-none"
            >
              <SafeAreaView edges={["bottom"]} className="px-4 pb-3" pointerEvents="box-none">
                {/* Message / reaction feed displayed directly on My Day */}
                {visibleReplies.length > 0 && (
                  <View className="mb-3" pointerEvents="box-none">
                    <View className="flex-row items-center justify-between mb-1.5 px-1">
                      <Text
                        style={{
                          color: "rgba(255,255,255,0.8)",
                          fontSize: 11,
                          fontWeight: "800",
                          letterSpacing: 0.8,
                        }}
                      >
                        {isOwnStory ? "REPLIES & REACTIONS" : "YOUR MESSAGES ON MY DAY"}
                      </Text>
                      {reactionSummary.length > 0 && (
                        <View className="flex-row items-center bg-black/50 px-2.5 py-0.5 rounded-full border border-white/15">
                          {reactionSummary.slice(0, 4).map(([em, count]) => (
                            <Text key={em} style={{ color: "#ffffff", fontSize: 11, fontWeight: "700", marginHorizontal: 3 }}>
                              {em} {count > 1 ? count : ""}
                            </Text>
                          ))}
                        </View>
                      )}
                    </View>

                    <ScrollView
                      ref={storyRepliesScrollRef}
                      style={{ maxHeight: 190 }}
                      showsVerticalScrollIndicator={false}
                      nestedScrollEnabled
                      onContentSizeChange={() =>
                        storyRepliesScrollRef.current?.scrollToEnd({ animated: true })
                      }
                    >
                      {visibleReplies.map((r) => {
                        const isReaction = r.kind === "reaction";

                        if (!isOwnStory) {
                          // Viewer: display all messages & reactions I sent on this My Day
                          return isReaction ? (
                            <View key={r.id} className="items-end mb-1.5">
                              <View
                                style={{
                                  flexDirection: "row",
                                  alignItems: "center",
                                  backgroundColor: "rgba(15, 23, 42, 0.72)",
                                  borderWidth: 1,
                                  borderColor: "rgba(255, 255, 255, 0.2)",
                                  borderRadius: 999,
                                  paddingHorizontal: 12,
                                  paddingVertical: 6,
                                }}
                              >
                                <Text style={{ color: "rgba(255,255,255,0.78)", fontSize: 11, fontWeight: "700", marginRight: 6 }}>
                                  You reacted
                                </Text>
                                <Text style={{ fontSize: 20 }}>{r.text}</Text>
                              </View>
                            </View>
                          ) : (
                            <View key={r.id} className="items-end mb-2">
                              <View
                                style={{
                                  maxWidth: "85%",
                                  backgroundColor: "rgba(220, 38, 38, 0.92)",
                                  borderWidth: 1,
                                  borderColor: "rgba(255, 255, 255, 0.25)",
                                  borderRadius: 20,
                                  borderBottomRightRadius: 6,
                                  paddingHorizontal: 14,
                                  paddingVertical: 9,
                                  shadowColor: "#000",
                                  shadowOpacity: 0.25,
                                  shadowRadius: 6,
                                  shadowOffset: { width: 0, height: 2 },
                                  elevation: 4,
                                }}
                              >
                                <View className="flex-row items-center justify-between mb-0.5">
                                  <Text style={{ color: "rgba(255,255,255,0.8)", fontSize: 10, fontWeight: "800", marginRight: 10 }}>
                                    You • My Day
                                  </Text>
                                  <Text style={{ color: "rgba(255,255,255,0.7)", fontSize: 10 }}>
                                    {formatTime(r.createdAt)}
                                  </Text>
                                </View>
                                <Text className="text-white text-[14px] font-semibold leading-5">
                                  {r.text}
                                </Text>
                              </View>
                            </View>
                          );
                        }

                        // Owner view: replies & reactions from friends (tap to open ChatPage)
                        return (
                          <TouchableOpacity
                            key={r.id}
                            activeOpacity={0.82}
                            onPress={() => openChatWith(r.userId, r.userName, r.userImage)}
                            style={{
                              flexDirection: "row",
                              alignItems: "center",
                              alignSelf: "flex-start",
                              maxWidth: "90%",
                              marginBottom: 6,
                              backgroundColor: "rgba(15, 23, 42, 0.72)",
                              borderWidth: 1,
                              borderColor: "rgba(255, 255, 255, 0.16)",
                              borderRadius: 20,
                              paddingLeft: 8,
                              paddingRight: 12,
                              paddingVertical: 7,
                            }}
                          >
                            <View className="w-8 h-8 rounded-full bg-gray-700 overflow-hidden mr-2.5 items-center justify-center border border-white/25">
                              {r.userImage ? (
                                <Image source={{ uri: r.userImage }} className="w-full h-full" />
                              ) : (
                                <Ionicons name="person" size={14} color="white" />
                              )}
                            </View>
                            <View className="flex-shrink mr-2">
                              <View className="flex-row items-center">
                                <Text className="text-white/80 text-[11px] font-bold" numberOfLines={1}>
                                  {r.userName}
                                </Text>
                                <Text className="text-white/50 text-[10px] ml-1.5">
                                  {formatTime(r.createdAt)}
                                </Text>
                              </View>
                              <Text
                                className="text-white font-semibold mt-0.5"
                                style={{ fontSize: isReaction ? 20 : 14 }}
                                numberOfLines={2}
                              >
                                {isReaction ? `Reacted ${r.text}` : r.text}
                              </Text>
                            </View>
                            <Ionicons name="chevron-forward" size={14} color="rgba(255,255,255,0.55)" />
                          </TouchableOpacity>
                        );
                      })}
                    </ScrollView>
                  </View>
                )}

                {isOwnStory ? (
                  <View className="items-center">
                    <View
                      style={{
                        backgroundColor: "rgba(15, 23, 42, 0.65)",
                        borderWidth: 1,
                        borderColor: "rgba(255,255,255,0.16)",
                        borderRadius: 999,
                        paddingHorizontal: 16,
                        paddingVertical: 8,
                        flexDirection: "row",
                        alignItems: "center",
                      }}
                    >
                      <Ionicons name="timer-outline" size={14} color="#fca5a5" />
                      <Text className="text-white/85 text-xs ml-1.5 font-semibold">
                        5 Hours Auto-Expire Story
                      </Text>
                    </View>
                  </View>
                ) : (
                  <>
                    {/* Frosted Quick Reaction Dock with Bounce + Burst */}
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                        backgroundColor: "rgba(15, 23, 42, 0.62)",
                        borderWidth: 1,
                        borderColor: "rgba(255, 255, 255, 0.16)",
                        borderRadius: 28,
                        paddingHorizontal: 10,
                        paddingVertical: 7,
                        marginBottom: 10,
                      }}
                    >
                      {REACTIONS.map((emoji) => (
                        <ReactionDockButton
                          key={emoji}
                          emoji={emoji}
                          selected={myReaction === emoji}
                          onPress={() => handleReact(emoji)}
                        />
                      ))}
                    </View>

                    {/* Frosted Message Input Bar */}
                    <View className="flex-row items-center">
                      <View
                        style={{
                          flex: 1,
                          flexDirection: "row",
                          alignItems: "center",
                          backgroundColor: "rgba(15, 23, 42, 0.65)",
                          borderWidth: 1,
                          borderColor: replyFocused
                            ? "rgba(248, 113, 113, 0.75)"
                            : "rgba(255, 255, 255, 0.24)",
                          borderRadius: 999,
                          paddingLeft: 16,
                          paddingRight: 10,
                        }}
                      >
                        <Ionicons
                          name="chatbubble-ellipses-outline"
                          size={18}
                          color="rgba(255,255,255,0.65)"
                          style={{ marginRight: 8 }}
                        />
                        <TextInput
                          className="flex-1 text-white text-[15px] py-3"
                          placeholder={`Send a message to ${currentViewedStory.userName.split(" ")[0]}...`}
                          placeholderTextColor="rgba(255,255,255,0.6)"
                          value={replyText}
                          onChangeText={setReplyText}
                          onFocus={() => {
                            setReplyFocused(true);
                            setIsViewerPaused(true);
                          }}
                          onBlur={() => {
                            setReplyFocused(false);
                            setIsViewerPaused(false);
                          }}
                          returnKeyType="send"
                          onSubmitEditing={handleSendReply}
                          maxLength={500}
                        />
                      </View>
                      <TouchableOpacity
                        onPress={handleSendReply}
                        disabled={!replyText.trim() || sendingReply}
                        activeOpacity={0.8}
                        style={{
                          marginLeft: 8,
                          width: 46,
                          height: 46,
                          borderRadius: 23,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor: replyText.trim()
                            ? "#dc2626"
                            : "rgba(255, 255, 255, 0.18)",
                          borderWidth: 1,
                          borderColor: replyText.trim()
                            ? "#f87171"
                            : "rgba(255, 255, 255, 0.18)",
                        }}
                      >
                        {sendingReply ? (
                          <ActivityIndicator size="small" color="white" />
                        ) : (
                          <Ionicons name="send" size={18} color="white" />
                        )}
                      </TouchableOpacity>
                    </View>
                  </>
                )}
              </SafeAreaView>
            </KeyboardAvoidingView>
          </View>
        </Modal>
      )}

      {/* ── MAIN LIST ── */}
      <FlatList
        data={filteredConversations}
        keyExtractor={(item) => item.id}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={["#dc2626"]} />}
        ListHeaderComponent={
          <>
            {/* SEARCH */}
            <View className="px-5 py-3">
              <View className="flex-row items-center bg-gray-100/80 rounded-2xl px-4 py-3 border border-gray-100">
                <Ionicons name="search" size={20} color="#9ca3af" />
                <TextInput
                  className="flex-1 ml-3 text-base text-gray-800"
                  placeholder="Search messages..."
                  placeholderTextColor="#9ca3af"
                  value={searchText}
                  onChangeText={setSearchText}
                />
              </View>
            </View>

            {/* ACTIVE FRIENDS */}
            {!searchText && (
              <View className="py-2 mb-2">
                <View className="px-5 mb-1">
                  <Text className="text-[15px] font-extrabold text-gray-900">Active Friends</Text>
                </View>

                <FlatList
                  data={[
                    { id: "my_story_card", isMyStory: true },
                    { id: "map_card", isMapCard: true },
                    ...myDayFriends,
                  ]}
                  keyExtractor={(item: any) => item.uid || item.id}
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{
                    paddingHorizontal: 20,
                    paddingTop: 4,
                  }}
                  renderItem={({ item }: { item: any }) => {
                    // ── Your Story ──
                    if (item.isMyStory) {
                      const hasMyStory = myStories.length > 0;
                      const latestMyStory = hasMyStory ? myStories[myStories.length - 1] : null;
                      const hasMyBadge = !!myNote || !!myMusic;

                      return (
                        <View className="mr-3.5 items-center">
                          {/* Note + Music badge nakadikit sa avatar.
                              Walang laman → "+ Note" na pupunta sa Notes & Music */}
                          <MusicNoteBadge
                            note={myNote}
                            title={myMusic?.title}
                            placeholder
                            onPress={() => {
                              if (!hasMyBadge) {
                                router.push("/Message/MusicNotes");
                                return;
                              }
                              setDiscOwner({
                                uid: currentUser?.uid || "me",
                                name: constructName(currentUserData),
                                image: currentUserData?.profileImage || "",
                                note: myNote,
                                music: myActiveMusic,
                                isMe: true,
                              });
                            }}
                          />

                          <TouchableOpacity
                            activeOpacity={0.8}
                            onPress={() => {
                              if (hasMyStory) openStoryViewer(myStories);
                              else router.push("/Message/MydayEdit");
                            }}
                            className="relative"
                          >
                            <View
                              className="w-[68px] h-[68px] rounded-[22px] items-center justify-center p-0.5 shadow-sm shadow-gray-200"
                              style={{
                                borderWidth: hasMyStory ? 2.5 : 2,
                                borderColor: hasMyStory ? "#ef4444" : "#e5e7eb",
                                borderStyle: hasMyStory ? "solid" : "dashed",
                              }}
                            >
                              {hasMyStory && latestMyStory ? (
                                <Image source={{ uri: latestMyStory.imageUrl }} className="w-full h-full rounded-[18px] bg-gray-100" resizeMode="cover" />
                              ) : currentUserData?.profileImage ? (
                                <Image source={{ uri: currentUserData.profileImage }} className="w-full h-full rounded-[18px] bg-gray-100" resizeMode="cover" />
                              ) : (
                                <View className="w-full h-full rounded-[18px] bg-gray-50 items-center justify-center">
                                  <Ionicons name="person" size={24} color="#9ca3af" />
                                </View>
                              )}
                            </View>

                            {/* + Add story */}
                            <TouchableOpacity
                              onPress={() => router.push("/Message/MydayEdit")}
                              className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-red-600 border-2 border-white items-center justify-center shadow-md shadow-red-300"
                            >
                              <Ionicons name="add" size={16} color="white" />
                            </TouchableOpacity>

                            {/* Notes & Music button */}
                            <TouchableOpacity
                              onPress={() => router.push("/Message/MusicNotes")}
                              activeOpacity={0.8}
                              accessibilityLabel="Add or edit notes and music"
                              style={{
                                position: "absolute",
                                bottom: -1,
                                left: -1,
                                width: 25,
                                height: 25,
                                borderRadius: 13,
                                backgroundColor: "#7c3aed",
                                borderWidth: 2,
                                borderColor: "#ffffff",
                                alignItems: "center",
                                justifyContent: "center",
                                zIndex: 35,
                                elevation: 6,
                              }}
                            >
                              <Ionicons name="musical-note" size={12} color="white" />
                            </TouchableOpacity>
                          </TouchableOpacity>
                          <Text className="text-[11px] text-gray-700 mt-2 font-bold w-[92px] text-center" numberOfLines={1}>
                            Your Story
                          </Text>
                        </View>
                      );
                    }

                    // ── Friends Map (square card next to Your Story) ──
                    if (item.isMapCard) {
                      return (
                        <MapPreviewCard
                          pins={mapPins}
                          onPress={() => router.push("/Message/MapShow")}
                        />
                      );
                    }

                    // ── Friends ──
                    const friendStories = storiesByUserId[item.uid] || [];
                    const hasActiveStory = friendStories.length > 0;
                    const hasUnseenStory =
                      hasActiveStory && friendStories.some((s) => !s.views || !s.views[currentUser?.uid || ""]);

                    const borderColor = hasActiveStory
                      ? hasUnseenStory ? "#ef4444" : "#9ca3af"
                      : item.status === "online" && !item.offline ? "#fca5a5" : "transparent";

                    const friendMusic = getMusicDetails({ music: item.music });

                    return (
                      <TouchableOpacity
                        className="mr-3.5 items-center"
                        activeOpacity={0.7}
                        onPress={() => {
                          if (hasActiveStory) openStoryViewer(friendStories);
                          else
                            router.push({
                              pathname: "/Message/ChatPage",
                              params: { uid: item.uid, name: item.name, image: item.profileImage },
                            });
                        }}
                      >
                        {/* Note + Music badge nakadikit sa avatar (tap → spinning disc) */}
                        <MusicNoteBadge
                          note={item.note}
                          title={friendMusic?.title}
                          onPress={() =>
                            setDiscOwner({
                              uid: item.uid,
                              name: item.name,
                              image: item.profileImage,
                              note: item.note,
                              music: item.music,
                            })
                          }
                        />

                        <View className="relative">
                          <View
                            className="w-[68px] h-[68px] rounded-[22px] p-0.5 shadow-sm shadow-gray-200"
                            style={{ borderWidth: hasActiveStory ? 2.5 : 2, borderColor }}
                          >
                            <Image
                              source={
                                item.profileImage
                                  ? { uri: item.profileImage }
                                  : require("../../../assets/IMG/logoname.png")
                              }
                              className="w-full h-full rounded-[18px] bg-gray-100"
                              resizeMode="cover"
                            />
                          </View>

                          {hasActiveStory ? (
                            <View
                              className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full border-2 border-white items-center justify-center shadow-sm"
                              style={{ backgroundColor: hasUnseenStory ? "#ef4444" : "#9ca3af" }}
                            >
                              <Ionicons name="play" size={10} color="white" />
                            </View>
                          ) : item.offline ? (
                            <OfflineBadge lastSeen={item.lastSeen} />
                          ) : (
                            <StatusBadge status={item.status} size={14} />
                          )}
                        </View>
                        <Text className="text-[11px] text-gray-700 mt-2 font-bold w-[92px] text-center" numberOfLines={1}>
                          {item.name.split(" ")[0]}
                        </Text>
                      </TouchableOpacity>
                    );
                  }}
                />
              </View>
            )}

            {/* TABS */}
            <View className="flex-row px-5 py-2 mb-2">
              {(["All", "Unread", "Groups"] as const).map((tab) => (
                <TouchableOpacity
                  key={tab}
                  onPress={() => setActiveTab(tab)}
                  className={`mr-3 px-5 py-2 rounded-full border ${
                    activeTab === tab ? "bg-red-50 border-red-200" : "bg-transparent border-gray-200"
                  }`}
                >
                  <Text className={`text-[14px] ${activeTab === tab ? "font-bold text-red-600" : "font-semibold text-gray-500"}`}>
                    {tab}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </>
        }
        renderItem={({ item }) => {
          const isUnread = item.unreadCount > 0;

          return (
            <TouchableOpacity
              className="flex-row items-center px-5 py-3.5"
              activeOpacity={0.7}
              delayLongPress={350}
              onLongPress={() => confirmDelete(item)}
              onPress={() =>
                router.push({
                  pathname: "/Message/ChatPage",
                  params: { uid: item.friendUid, name: item.friendName, image: item.friendImage },
                })
              }
            >
              {/* Avatar + Status / Offline duration */}
              <View className="relative">
                <View className="w-[56px] h-[56px] rounded-full overflow-hidden bg-gray-100 border border-gray-100">
                  {item.friendImage ? (
                    <Image source={{ uri: item.friendImage }} className="w-full h-full" resizeMode="cover" />
                  ) : (
                    <View className="flex-1 items-center justify-center">
                      <Ionicons name="person" size={24} color="#9ca3af" />
                    </View>
                  )}
                </View>
                {item.offline ? <OfflineBadge lastSeen={item.lastSeen} /> : <StatusBadge status={item.status} size={14} />}
              </View>

              {/* Name + latest message */}
              <View className="flex-1 ml-4 mr-2 justify-center">
                <Text
                  className={`text-[16px] tracking-tight ${isUnread ? "font-extrabold text-gray-900" : "font-bold text-gray-800"}`}
                  numberOfLines={1}
                >
                  {item.friendName}
                </Text>
                <Text
                  className={`text-[14px] mt-0.5 ${isUnread ? "font-bold text-gray-900" : "font-medium text-gray-500"}`}
                  numberOfLines={1}
                >
                  {item.lastMessage}
                </Text>
              </View>

              {/* Time + red dot / seen check */}
              <View className="items-end justify-center">
                <Text className={`text-[11px] mb-1.5 font-semibold ${isUnread ? "text-red-500" : "text-gray-400"}`}>
                  {formatTime(item.lastMessageTime)}
                </Text>

                {isUnread ? (
                  <View className="w-3 h-3 bg-red-500 rounded-full" />
                ) : item.lastFromMe ? (
                  <Ionicons
                    name={item.lastSeenByFriend ? "checkmark-done" : "checkmark"}
                    size={18}
                    color={item.lastSeenByFriend ? "#dc2626" : "#9ca3af"}
                  />
                ) : (
                  <View className="h-[18px]" />
                )}
              </View>
            </TouchableOpacity>
          );
        }}
        ListEmptyComponent={
          <View className="items-center justify-center py-24 px-8">
            <View className="w-20 h-20 rounded-full bg-gray-50 items-center justify-center mb-4">
              <Ionicons name="chatbubbles-outline" size={40} color="#d1d5db" />
            </View>
            <Text className="text-lg font-bold text-gray-800 mb-1">No messages found.</Text>
            <Text className="text-sm text-gray-500 text-center">
              {searchText ? "Try searching for a different friend" : "Connect with friends to start chatting!"}
            </Text>
          </View>
        }
      />
    </SafeAreaView>
  );
};

export default Message;