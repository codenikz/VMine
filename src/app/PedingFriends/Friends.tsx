import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  View,
  Text,
  Image,
  TouchableOpacity,
  FlatList,
  ActivityIndicator,
  Animated,
  Easing,
  StyleSheet,
  Modal,
  TextInput,
  Platform,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { auth, database } from "../../firebase/firebase";
import { ref, get, remove, onValue, update } from "firebase/database";
import { router } from "expo-router";

const IS_WEB = Platform.OS === "web";
const MAX_W = 960; // mas malapad para sa website
const GRID_PAD = 12;
const GRID_GAP = 10;
const CARD_MIN_W = 100; // pinakamaliit na lapad ng card
const MIN_COLS = 3;
const MAX_COLS = 6;

// ─── COLORS ──────────────────────────────────────────────────────────────────
const RED = "#e11d48";
const RED_DARK = "#be123c";
const RED_SOFT = "#fff1f2";
const GREEN = "#22c55e";
const YELLOW = "#eab308";
const BUSY = "#ef4444";
const GRAY = "#9ca3af";

// ─── TYPES ───────────────────────────────────────────────────────────────────
interface RequestItem {
  uid: string;
  name: string;
  profileImage: string;
  timestamp: number;
  lastMessage?: string;
  lastMessageTime?: number;
}

type PresenceState = "online" | "busy" | "idle" | "offline";

type Presence = {
  state: PresenceState;
  isOnline: boolean;
  label: string;
  color: string;
  lastSeenText: string;
  lastSeen: number;
};

type SongInfo = { title: string; artist?: string };

// ─── HELPERS ─────────────────────────────────────────────────────────────────
const constructName = (data: any) => {
  if (!data) return "Unknown";

  if (data.firstName || data.lastName) {
    const first = data.firstName || "";
    const middle = data.middleName ? ` ${data.middleName} ` : " ";
    const last = data.lastName || "";
    const builtName = `${first}${middle}${last}`.trim();
    if (builtName) return builtName;
  }

  if (data.fullName) return data.fullName;
  return data.displayName || data.name || data.username || "Unknown";
};

const getAvatar = (data: any, fallback?: string) =>
  data?.profileImage || data?.image || data?.photoURL || data?.photo || fallback || "";

// Note ng user: users/{uid}/note  (string, o { text, song })
const getNote = (data: any): string => {
  if (!data) return "";
  const n = data.note;
  if (typeof n === "string") return n.trim();
  if (n && typeof n === "object") {
    return String(n.text || n.message || n.note || "").trim();
  }
  if (typeof data.noteText === "string") return data.noteText.trim();
  return "";
};

// Song ng user: users/{uid}/song  (string, o { title, artist }) o users/{uid}/note/song
const getSong = (data: any): SongInfo | null => {
  if (!data) return null;
  const raw = data.song ?? data.music ?? data.note?.song ?? null;

  if (typeof raw === "string" && raw.trim()) return { title: raw.trim() };
  if (raw && typeof raw === "object") {
    const title = raw.title || raw.name || raw.songTitle || "";
    if (title) {
      return { title: String(title), artist: raw.artist || raw.singer || "" };
    }
  }
  const n = data.note;
  if (n && typeof n === "object" && (n.songTitle || n.songName)) {
    return {
      title: String(n.songTitle || n.songName),
      artist: n.artist || n.songArtist || "",
    };
  }
  return null;
};

const timeOf = (ts: number) =>
  new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

const formatLastSeen = (lastSeen: number, now: number) => {
  if (!lastSeen) return "";
  const d = new Date(lastSeen);
  const today = new Date(now);
  const yesterday = new Date(now - 86400000);
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();

  if (sameDay(d, today)) return `Last seen today at ${timeOf(lastSeen)}`;
  if (sameDay(d, yesterday)) return `Last seen yesterday at ${timeOf(lastSeen)}`;
  return `Last seen ${d.toLocaleDateString([], {
    month: "short",
    day: "numeric",
  })} at ${timeOf(lastSeen)}`;
};

const formatAgo = (lastSeen: number, now: number) => {
  if (!lastSeen) return "Offline";
  const mins = Math.floor(Math.max(0, now - lastSeen) / 60000);
  if (mins < 1) return "Active just now";
  if (mins < 60) return `Active ${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `Active ${hours}h ago`;
  return `Active ${Math.floor(hours / 24)}d ago`;
};

// Parehong logic ng ChatPage presence
const getPresence = (data: any, now: number): Presence => {
  const offline = (lastSeen = 0): Presence => ({
    state: "offline",
    isOnline: false,
    label: lastSeen ? formatAgo(lastSeen, now) : "Offline",
    color: GRAY,
    lastSeenText: formatLastSeen(lastSeen, now),
    lastSeen,
  });

  if (!data) return offline();

  const lastSeen = typeof data.lastSeen === "number" ? data.lastSeen : 0;

  // Invisible: huwag ipakita kung kailan huling active
  if (data.status === "invisible") {
    return { ...offline(0), label: "Offline", lastSeenText: "" };
  }

  if (data.isOnline === true) {
    if (data.status === "busy")
      return { state: "busy", isOnline: true, label: "Busy", color: BUSY, lastSeenText: "", lastSeen };
    if (data.status === "idle")
      return { state: "idle", isOnline: true, label: "Idle", color: YELLOW, lastSeenText: "", lastSeen };
    return { state: "online", isOnline: true, label: "Online now", color: GREEN, lastSeenText: "", lastSeen };
  }

  return offline(lastSeen);
};

// ─── AVATAR ──────────────────────────────────────────────────────────────────
const Avatar = ({ uri, size }: { uri?: string; size: number }) => {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [uri]);

  if (uri && !failed) {
    return (
      <Image
        source={{ uri }}
        onError={() => setFailed(true)}
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: "#f3f4f6",
        }}
      />
    );
  }
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: "#f3f4f6",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Ionicons name="person" size={size * 0.5} color={GRAY} />
    </View>
  );
};

// ─── MINI EQUALIZER ──────────────────────────────────────────────────────────
const Equalizer = ({ small }: { small?: boolean }) => {
  const bars = useRef([0, 1, 2].map(() => new Animated.Value(0.3))).current;
  const maxH = small ? 8 : 14;
  const minH = small ? 2 : 3;

  useEffect(() => {
    const loops = bars.map((v, i) =>
      Animated.loop(
        Animated.sequence([
          Animated.timing(v, {
            toValue: 1,
            duration: 380 + i * 120,
            easing: Easing.inOut(Easing.quad),
            useNativeDriver: false,
          }),
          Animated.timing(v, {
            toValue: 0.25,
            duration: 380 + i * 120,
            easing: Easing.inOut(Easing.quad),
            useNativeDriver: false,
          }),
        ])
      )
    );
    loops.forEach((l) => l.start());
    return () => loops.forEach((l) => l.stop());
  }, [bars]);

  return (
    <View style={[styles.eqWrap, { height: maxH, width: small ? 9 : 14 }]}>
      {bars.map((v, i) => (
        <Animated.View
          key={i}
          style={[
            styles.eqBar,
            small && { width: 2 },
            {
              height: v.interpolate({
                inputRange: [0, 1],
                outputRange: [minH, maxH],
              }),
            },
          ]}
        />
      ))}
    </View>
  );
};

const SongChip = ({ song, light }: { song: SongInfo; light?: boolean }) => (
  <View style={[styles.songChip, light && styles.songChipLight]}>
    <Equalizer />
    <Ionicons name="musical-notes" size={13} color={RED} style={{ marginLeft: 6 }} />
    <Text style={styles.songText} numberOfLines={1}>
      {song.title}
      {song.artist ? `  •  ${song.artist}` : ""}
    </Text>
  </View>
);

// ─── NOTE BUBBLE (nasa ibabaw ng avatar) ─────────────────────────────────────
const NoteBubble = ({ note, song }: { note: string; song: SongInfo | null }) => {
  if (!note && !song) return <View style={styles.bubbleSlot} />;

  return (
    <View style={styles.bubbleSlot}>
      <View style={styles.bubble}>
        {!!note && (
          <Text style={styles.bubbleText} numberOfLines={2}>
            {note}
          </Text>
        )}
        {!!song && (
          <View style={[styles.bubbleSong, !!note && { marginTop: 2 }]}>
            <Equalizer small />
            <Text style={styles.bubbleSongText} numberOfLines={1}>
              {song.title}
            </Text>
          </View>
        )}
      </View>
      {/* tail ng bubble */}
      <View style={styles.tailBig} />
      <View style={styles.tailSmall} />
    </View>
  );
};

// ─── RADAR ───────────────────────────────────────────────────────────────────
const R = 56; // radius

const SweepLine = ({ angle, opacity }: { angle: number; opacity: number }) => (
  <View
    style={{
      position: "absolute",
      width: R * 2,
      height: R * 2,
      alignItems: "center",
      transform: [{ rotate: `${angle}deg` }],
    }}
  >
    <View
      style={{
        width: 2,
        height: R,
        backgroundColor: `rgba(255,255,255,${opacity})`,
      }}
    />
  </View>
);

const BLIPS = [
  { top: 18, left: 70 },
  { top: 64, left: 24 },
  { top: 80, left: 82 },
  { top: 36, left: 30 },
  { top: 52, left: 62 },
];

const RadarScanner = ({ blips }: { blips: number }) => {
  const rotation = useRef(new Animated.Value(0)).current;
  const pulseA = useRef(new Animated.Value(0)).current;
  const pulseB = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const spin = Animated.loop(
      Animated.timing(rotation, {
        toValue: 1,
        duration: 3000,
        easing: Easing.linear,
        useNativeDriver: true,
      })
    );
    const makePulse = (v: Animated.Value, delay: number) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(delay),
          Animated.timing(v, {
            toValue: 1,
            duration: 2200,
            easing: Easing.out(Easing.quad),
            useNativeDriver: true,
          }),
          Animated.timing(v, { toValue: 0, duration: 0, useNativeDriver: true }),
        ])
      );
    const pa = makePulse(pulseA, 0);
    const pb = makePulse(pulseB, 1100);
    spin.start();
    pa.start();
    pb.start();
    return () => {
      spin.stop();
      pa.stop();
      pb.stop();
    };
  }, [rotation, pulseA, pulseB]);

  const rotate = rotation.interpolate({
    inputRange: [0, 1],
    outputRange: ["0deg", "360deg"],
  });

  const pulseStyle = (v: Animated.Value) => ({
    position: "absolute" as const,
    width: R * 2,
    height: R * 2,
    borderRadius: R,
    borderWidth: 1.5,
    borderColor: "rgba(255,255,255,0.7)",
    opacity: v.interpolate({ inputRange: [0, 1], outputRange: [0.7, 0] }),
    transform: [
      { scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1.25] }) },
    ],
  });

  return (
    <View style={styles.radarContainer}>
      <Animated.View style={pulseStyle(pulseA)} />
      <Animated.View style={pulseStyle(pulseB)} />

      <View style={styles.radarCircle}>
        <View style={styles.radarRingMid} />
        <View style={styles.radarRingInner} />
        <View style={styles.radarCrossH} />
        <View style={styles.radarCrossV} />

        <Animated.View
          style={{
            position: "absolute",
            width: R * 2,
            height: R * 2,
            alignItems: "center",
            justifyContent: "center",
            transform: [{ rotate }],
          }}
        >
          {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => (
            <SweepLine key={i} angle={-i * 5} opacity={0.9 - i * 0.09} />
          ))}
        </Animated.View>

        {BLIPS.slice(0, Math.min(blips, BLIPS.length)).map((b, i) => (
          <View key={i} style={[styles.radarBlip, { top: b.top, left: b.left }]} />
        ))}

        <View style={styles.radarCenter} />
      </View>
    </View>
  );
};

// ─── MAIN ────────────────────────────────────────────────────────────────────
export default function Friends() {
  const { width: winW } = useWindowDimensions();

  const [activeTab, setActiveTab] = useState<"pending" | "friends">("friends");
  const [pendingRequests, setPendingRequests] = useState<RequestItem[]>([]);
  const [friendsList, setFriendsList] = useState<RequestItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [myProfile, setMyProfile] = useState<any>(null);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  // Live data ng bawat friend: { [uid]: userData }
  const [friendData, setFriendData] = useState<Record<string, any>>({});
  const [offset, setOffset] = useState(0);
  const [tick, setTick] = useState(() => Date.now());

  // Profile modal
  const [modalUid, setModalUid] = useState<string | null>(null);
  const [selectedFriend, setSelectedFriend] = useState<any>(null);
  const [modalLoading, setModalLoading] = useState(false);

  const nowMs = tick + offset;

  // ── Grid sizing (responsive: mobile → website) ──────────────────────────
  const colW = Math.min(winW, MAX_W);
  const usableW = colW - GRID_PAD * 2;
  const fitCols = Math.floor((usableW + GRID_GAP) / (CARD_MIN_W + GRID_GAP));
  const cols = Math.max(MIN_COLS, Math.min(MAX_COLS, fitCols));
  const cardW = Math.floor((usableW - GRID_GAP * (cols - 1)) / cols);
  const isGrid = activeTab === "friends";
  const numColumns = isGrid ? cols : 1;

  // ── Pending + friends + my profile ──────────────────────────────────────
  useEffect(() => {
    const currentUser = auth.currentUser;
    if (!currentUser) {
      setLoading(false);
      return;
    }

    get(ref(database, `users/${currentUser.uid}`))
      .then((snapshot) => {
        if (snapshot.exists()) setMyProfile(snapshot.val());
      })
      .catch((e) => console.log("Error fetching my profile:", e));

    const unsubPending = onValue(
      ref(database, `users/${currentUser.uid}/pending`),
      (snapshot) => {
        if (snapshot.exists()) {
          const data = snapshot.val();
          const parsed: RequestItem[] = Object.keys(data).map((key) => ({
            uid: key,
            ...data[key],
          }));
          parsed.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
          setPendingRequests(parsed);
        } else {
          setPendingRequests([]);
        }
        setLoading(false);
      }
    );

    const unsubFriends = onValue(
      ref(database, `users/${currentUser.uid}/friend`),
      (snapshot) => {
        if (snapshot.exists()) {
          const data = snapshot.val();
          const parsed: RequestItem[] = Object.keys(data).map((key) => ({
            uid: key,
            ...data[key],
          }));
          setFriendsList(parsed);
        } else {
          setFriendsList([]);
        }
      }
    );

    // tamang oras kahit mali ang clock ng phone
    const unsubOffset = onValue(
      ref(database, ".info/serverTimeOffset"),
      (snap) => setOffset(snap.val() || 0)
    );

    const timer = setInterval(() => setTick(Date.now()), 30000);

    return () => {
      unsubPending();
      unsubFriends();
      unsubOffset();
      clearInterval(timer);
    };
  }, []);

  // ── Live subscribe sa bawat friend (presence, note, song) ───────────────
  const friendKey = friendsList.map((f) => f.uid).sort().join(",");

  useEffect(() => {
    if (!friendKey) {
      setFriendData({});
      return;
    }
    const uids = friendKey.split(",");
    const unsubs = uids.map((uid) =>
      onValue(
        ref(database, `users/${uid}`),
        (snap) => {
          setFriendData((prev) => ({ ...prev, [uid]: snap.val() || {} }));
          setTick(Date.now());
        },
        (err) => console.log("Friend listener error:", err)
      )
    );
    return () => unsubs.forEach((u) => u());
  }, [friendKey]);

  // ── Live profile para sa modal ──────────────────────────────────────────
  useEffect(() => {
    if (!modalUid) return;
    setModalLoading(true);
    setSelectedFriend(null);
    const unsub = onValue(
      ref(database, `users/${modalUid}`),
      (snap) => {
        if (snap.exists()) setSelectedFriend({ uid: modalUid, ...snap.val() });
        setModalLoading(false);
        setTick(Date.now());
      },
      () => setModalLoading(false)
    );
    return () => unsub();
  }, [modalUid]);

  // ── Actions ─────────────────────────────────────────────────────────────
  const handleAccept = async (req: RequestItem) => {
    const currentUser = auth.currentUser;
    if (!currentUser) return;
    setActionLoading(req.uid);

    try {
      const myUid = currentUser.uid;
      const requesterUid = req.uid;
      const myFullName = constructName(myProfile);

      const updates: any = {};
      updates[`users/${myUid}/pending/${requesterUid}`] = null;

      updates[`users/${myUid}/friend/${requesterUid}`] = {
        uid: requesterUid,
        name: req.name || "Unknown",
        profileImage: req.profileImage || "",
        timestamp: Date.now(),
      };

      updates[`users/${requesterUid}/friend/${myUid}`] = {
        uid: myUid,
        name: myFullName,
        profileImage: myProfile?.profileImage || "",
        timestamp: Date.now(),
      };

      updates[`users/${myUid}/following/${requesterUid}`] = true;
      updates[`users/${myUid}/followers/${requesterUid}`] = true;
      updates[`users/${requesterUid}/following/${myUid}`] = true;
      updates[`users/${requesterUid}/followers/${myUid}`] = true;

      await update(ref(database), updates);
    } catch (error) {
      console.log("Error accepting request:", error);
    } finally {
      setActionLoading(null);
    }
  };

  const handleDecline = async (req: RequestItem) => {
    const currentUser = auth.currentUser;
    if (!currentUser) return;
    setActionLoading(req.uid);

    try {
      await remove(ref(database, `users/${currentUser.uid}/pending/${req.uid}`));
    } catch (error) {
      console.log("Error declining request:", error);
    } finally {
      setActionLoading(null);
    }
  };

  // Pumunta sa Message/ChatPage.tsx (kapareho ng params na binabasa ng ChatPage)
  const goToChat = (uid: string, name: string, image?: string) => {
    setModalUid(null);
    router.push({
      pathname: "/Message/ChatPage",
      params: { uid, name, image: image || "" },
    } as any);
  };

  const getCount = (field: any) => {
    if (typeof field === "number") return field;
    if (field && typeof field === "object") return Object.keys(field).length;
    return 0;
  };

  // ── Derived lists ───────────────────────────────────────────────────────
  const onlineCount = friendsList.filter(
    (f) => getPresence(friendData[f.uid], nowMs).isOnline
  ).length;

  const sortedFriends = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = friendsList.filter((f) => {
      if (!q) return true;
      const name = (friendData[f.uid] ? constructName(friendData[f.uid]) : f.name) || "";
      return name.toLowerCase().includes(q);
    });

    return list.sort((a, b) => {
      const pa = getPresence(friendData[a.uid], nowMs);
      const pb = getPresence(friendData[b.uid], nowMs);
      if (pa.isOnline !== pb.isOnline) return pa.isOnline ? -1 : 1;
      if (!pa.isOnline && !pb.isOnline) return pb.lastSeen - pa.lastSeen;
      return 0;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [friendsList, friendData, search, tick, offset]);

  // ── Renderers ───────────────────────────────────────────────────────────
  const renderPending = (item: RequestItem) => (
    <View style={styles.userCard}>
      <Avatar uri={item.profileImage} size={52} />
      <View style={styles.userInfo}>
        <Text style={styles.userName} numberOfLines={1}>
          {item.name || "Unknown User"}
        </Text>
        <Text style={styles.subText}>Wants to connect with you</Text>
      </View>

      <View style={styles.actionButtons}>
        {actionLoading === item.uid ? (
          <ActivityIndicator size="small" color={RED} />
        ) : (
          <>
            <TouchableOpacity
              style={[styles.btn, styles.btnAccept]}
              onPress={() => handleAccept(item)}
            >
              <Ionicons name="checkmark" size={20} color="#fff" />
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.btn, styles.btnDecline]}
              onPress={() => handleDecline(item)}
            >
              <Ionicons name="close" size={20} color="#6b7280" />
            </TouchableOpacity>
          </>
        )}
      </View>
    </View>
  );

  const renderFriend = (item: RequestItem) => {
    const data = friendData[item.uid];
    const presence = getPresence(data, nowMs);
    const note = getNote(data);
    const song = getSong(data);
    const name = data ? constructName(data) : item.name || "Unknown User";
    const image = getAvatar(data, item.profileImage);

    return (
      <TouchableOpacity
        style={[styles.gridCard, { width: cardW }]}
        activeOpacity={0.9}
        onPress={() => setModalUid(item.uid)}
      >
        {/* Message button */}
        <TouchableOpacity
          style={styles.gridMsgBtn}
          activeOpacity={0.85}
          onPress={() => goToChat(item.uid, name, image)}
        >
          <Ionicons name="chatbubble" size={11} color="#fff" />
        </TouchableOpacity>

        {/* Note + song bubble (nasa ibabaw ng avatar) */}
        <NoteBubble note={note} song={song} />

        {/* Avatar */}
        <View style={styles.gridAvatarWrap}>
          <View
            style={[
              styles.gridAvatarRing,
              { borderColor: presence.isOnline ? presence.color : "#f3f4f6" },
            ]}
          >
            <Avatar uri={image} size={48} />
          </View>
          <View style={[styles.gridPresenceDot, { backgroundColor: presence.color }]} />
        </View>

        {/* Name + status */}
        <Text style={styles.gridName} numberOfLines={1}>
          {name}
        </Text>
        <Text style={[styles.gridStatus, { color: presence.color }]} numberOfLines={1}>
          {presence.label}
        </Text>
      </TouchableOpacity>
    );
  };

  const renderItem = ({ item }: { item: RequestItem }) =>
    activeTab === "pending" ? renderPending(item) : renderFriend(item);

  // ── Modal derived ───────────────────────────────────────────────────────
  const modalPresence = selectedFriend ? getPresence(selectedFriend, nowMs) : null;
  const modalNote = getNote(selectedFriend);
  const modalSong = getSong(selectedFriend);
  const modalName = selectedFriend ? constructName(selectedFriend) : "";
  const modalImage = getAvatar(selectedFriend);

  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
      <View style={styles.column}>
        {/* HEADER + RADAR */}
        <View style={styles.hero}>
          <View style={styles.header}>
            <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
              <Ionicons name="chevron-back" size={26} color="#fff" />
            </TouchableOpacity>
            <Text style={styles.headerTitle}>Connections</Text>
            <View style={{ width: 40 }} />
          </View>

          <RadarScanner blips={onlineCount} />

          <Text style={styles.scannerText}>
            {onlineCount > 0
              ? `${onlineCount} friend${onlineCount > 1 ? "s" : ""} online now`
              : "Scanning for connections..."}
          </Text>
          <Text style={styles.scannerSub}>
            {friendsList.length} friends · {pendingRequests.length} requests
          </Text>
        </View>

        {/* TABS */}
        <View style={styles.tabContainer}>
          <TouchableOpacity
            style={[styles.tab, activeTab === "friends" && styles.activeTab]}
            onPress={() => setActiveTab("friends")}
          >
            <Text style={[styles.tabText, activeTab === "friends" && styles.activeTabText]}>
              My Friends ({friendsList.length})
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.tab, activeTab === "pending" && styles.activeTab]}
            onPress={() => setActiveTab("pending")}
          >
            <Text style={[styles.tabText, activeTab === "pending" && styles.activeTabText]}>
              Requests ({pendingRequests.length})
            </Text>
          </TouchableOpacity>
        </View>

        {/* SEARCH (friends lang) */}
        {activeTab === "friends" && (
          <View style={styles.searchBox}>
            <Ionicons name="search" size={18} color={GRAY} />
            <TextInput
              value={search}
              onChangeText={setSearch}
              placeholder="Search friends..."
              placeholderTextColor={GRAY}
              style={[styles.searchInput, IS_WEB ? ({ outlineStyle: "none" } as any) : null]}
            />
            {!!search && (
              <TouchableOpacity onPress={() => setSearch("")}>
                <Ionicons name="close-circle" size={18} color={GRAY} />
              </TouchableOpacity>
            )}
          </View>
        )}

        {/* LIST / GRID */}
        {loading ? (
          <View style={styles.loadingContainer}>
            <ActivityIndicator size="large" color={RED} />
          </View>
        ) : (
          <FlatList
            key={`${activeTab}-${numColumns}`}
            data={activeTab === "pending" ? pendingRequests : sortedFriends}
            keyExtractor={(item) => item.uid}
            renderItem={renderItem}
            numColumns={numColumns}
            columnWrapperStyle={numColumns > 1 ? styles.gridRow : undefined}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
            ListEmptyComponent={
              <View style={styles.emptyContainer}>
                <Ionicons
                  name={activeTab === "pending" ? "mail-open-outline" : "people-outline"}
                  size={60}
                  color="#d1d5db"
                />
                <Text style={styles.emptyText}>
                  {activeTab === "pending"
                    ? "No pending requests."
                    : search
                    ? "No friends found."
                    : "You have no friends yet."}
                </Text>
              </View>
            }
          />
        )}
      </View>

      {/* ── PROFILE MODAL ── */}
      <Modal
        visible={!!modalUid}
        transparent
        animationType="fade"
        onRequestClose={() => setModalUid(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            {modalLoading ? (
              <View style={{ padding: 40, alignItems: "center" }}>
                <ActivityIndicator size="large" color={RED} />
              </View>
            ) : selectedFriend && modalPresence ? (
              <>
                <TouchableOpacity
                  style={styles.modalCloseBtn}
                  onPress={() => setModalUid(null)}
                >
                  <Ionicons name="close" size={24} color="#6b7280" />
                </TouchableOpacity>

                {/* Pulang header (walang cover) */}
                <View style={styles.modalHeader} />

                {/* Avatar */}
                <View style={styles.modalAvatarContainer}>
                  <View style={styles.modalAvatarWrap}>
                    <Avatar uri={modalImage} size={80} />
                  </View>
                  <View
                    style={[styles.onlineDot, { backgroundColor: modalPresence.color }]}
                  />
                </View>

                <View style={styles.modalInfoContainer}>
                  <Text style={styles.modalName}>{modalName}</Text>

                  <View style={styles.modalStatusRow}>
                    <View
                      style={[styles.statusDotSmall, { backgroundColor: modalPresence.color }]}
                    />
                    <Text style={[styles.statusText, { color: modalPresence.color, marginTop: 0 }]}>
                      {modalPresence.label}
                    </Text>
                  </View>
                  {!!modalPresence.lastSeenText && (
                    <Text style={styles.subText}>{modalPresence.lastSeenText}</Text>
                  )}

                  <Text style={styles.modalBio} numberOfLines={2}>
                    {selectedFriend.bio || "No bio provided."}
                  </Text>

                  {/* Note + Song */}
                  {(!!modalNote || !!modalSong) && (
                    <View style={styles.modalNoteCard}>
                      {!!modalNote && (
                        <View style={styles.modalNoteRow}>
                          <Ionicons name="chatbubble-ellipses" size={16} color={RED} />
                          <Text style={styles.modalNoteText}>{modalNote}</Text>
                        </View>
                      )}
                      {modalSong && (
                        <View style={{ marginTop: modalNote ? 10 : 0 }}>
                          <SongChip song={modalSong} light />
                        </View>
                      )}
                    </View>
                  )}

                  {/* Stats */}
                  <View style={styles.modalStats}>
                    <View style={styles.statBox}>
                      <Ionicons name="star" size={20} color="#facc15" />
                      <Text style={styles.statCount}>{selectedFriend.age || "--"}</Text>
                      <Text style={styles.statLabel}>Age</Text>
                    </View>
                    <View style={styles.statBox}>
                      <Ionicons name="flag" size={20} color="#3b82f6" />
                      <Text style={styles.statCount}>{getCount(selectedFriend.followers)}</Text>
                      <Text style={styles.statLabel}>Followers</Text>
                    </View>
                    <View style={styles.statBox}>
                      <Ionicons name="people" size={20} color="#a855f7" />
                      <Text style={styles.statCount}>{getCount(selectedFriend.following)}</Text>
                      <Text style={styles.statLabel}>Following</Text>
                    </View>
                  </View>

                  {/* Message → Message/ChatPage.tsx */}
                  <TouchableOpacity
                    style={styles.messageBtn}
                    activeOpacity={0.85}
                    onPress={() => goToChat(selectedFriend.uid, modalName, modalImage)}
                  >
                    <Ionicons name="chatbubble" size={18} color="#fff" />
                    <Text style={styles.messageBtnText}>Message</Text>
                  </TouchableOpacity>
                </View>
              </>
            ) : (
              <View style={{ padding: 40, alignItems: "center" }}>
                <Text style={{ color: "#6b7280" }}>Failed to load profile.</Text>
                <TouchableOpacity onPress={() => setModalUid(null)} style={{ marginTop: 12 }}>
                  <Text style={{ color: RED, fontWeight: "700" }}>Close</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

// ─── STYLES ──────────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#fff",
  },
  column: {
    flex: 1,
    width: "100%",
    maxWidth: MAX_W,
    alignSelf: "center",
  },

  // Hero / radar
  hero: {
    backgroundColor: RED,
    alignItems: "center",
    paddingBottom: 18,
    borderBottomLeftRadius: 32,
    borderBottomRightRadius: 32,
    shadowColor: RED,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.3,
    shadowRadius: 12,
    elevation: 8,
  },
  header: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(255,255,255,0.2)",
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: "800",
    color: "#fff",
    letterSpacing: 0.5,
  },
  scannerText: {
    marginTop: 14,
    fontSize: 14,
    color: "#fff",
    fontWeight: "700",
    letterSpacing: 1,
  },
  scannerSub: {
    marginTop: 4,
    fontSize: 12,
    color: "rgba(255,255,255,0.8)",
    fontWeight: "500",
  },
  radarContainer: {
    width: R * 2 + 30,
    height: R * 2 + 30,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 4,
  },
  radarCircle: {
    width: R * 2,
    height: R * 2,
    borderRadius: R,
    borderWidth: 1.5,
    borderColor: "rgba(255,255,255,0.7)",
    backgroundColor: "rgba(0,0,0,0.12)",
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  radarRingMid: {
    position: "absolute",
    width: R * 1.35,
    height: R * 1.35,
    borderRadius: R * 0.675,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.35)",
  },
  radarRingInner: {
    position: "absolute",
    width: R * 0.7,
    height: R * 0.7,
    borderRadius: R * 0.35,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.35)",
  },
  radarCrossH: {
    position: "absolute",
    width: R * 2,
    height: 1,
    backgroundColor: "rgba(255,255,255,0.22)",
  },
  radarCrossV: {
    position: "absolute",
    width: 1,
    height: R * 2,
    backgroundColor: "rgba(255,255,255,0.22)",
  },
  radarCenter: {
    position: "absolute",
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "#fff",
  },
  radarBlip: {
    position: "absolute",
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "#fde68a",
    shadowColor: "#fde68a",
    shadowOpacity: 1,
    shadowRadius: 5,
    shadowOffset: { width: 0, height: 0 },
  },

  // Tabs + search
  tabContainer: {
    flexDirection: "row",
    marginHorizontal: 16,
    marginTop: 16,
    backgroundColor: "#f3f4f6",
    borderRadius: 25,
    padding: 4,
  },
  tab: {
    flex: 1,
    paddingVertical: 10,
    alignItems: "center",
    borderRadius: 20,
  },
  activeTab: {
    backgroundColor: RED,
  },
  tabText: {
    fontSize: 14,
    fontWeight: "600",
    color: "#6b7280",
  },
  activeTabText: {
    color: "#fff",
  },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    marginHorizontal: 16,
    marginTop: 12,
    paddingHorizontal: 14,
    height: 44,
    borderRadius: 22,
    backgroundColor: "#f9fafb",
    borderWidth: 1,
    borderColor: "#f3f4f6",
  },
  searchInput: {
    flex: 1,
    marginLeft: 8,
    fontSize: 15,
    color: "#111827",
    paddingVertical: 0,
  },

  // List
  listContent: {
    padding: GRID_PAD,
    paddingTop: 14,
    paddingBottom: 40,
  },
  gridRow: {
    gap: GRID_GAP,
    marginBottom: GRID_GAP,
    justifyContent: "flex-start",
  },
  loadingContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },

  // Pending card
  userCard: {
    flexDirection: "row",
    alignItems: "center",
    padding: 12,
    marginBottom: 12,
    backgroundColor: "#fff",
    borderRadius: 18,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
    elevation: 2,
    borderWidth: 1,
    borderColor: "#f3f4f6",
  },

  // ── Grid card (compact) ──
  gridCard: {
    alignItems: "center",
    paddingTop: 6,
    paddingBottom: 9,
    paddingHorizontal: 6,
    backgroundColor: "#fff",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#f3f4f6",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 6,
    elevation: 2,
  },
  gridMsgBtn: {
    position: "absolute",
    top: 6,
    right: 6,
    zIndex: 5,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: RED,
    alignItems: "center",
    justifyContent: "center",
  },

  // Note bubble (nasa ibabaw ng avatar)
  bubbleSlot: {
    minHeight: 36,
    width: "100%",
    alignItems: "center",
    justifyContent: "flex-end",
    paddingHorizontal: 18, // may space para sa message button
    marginBottom: 1,
  },
  bubble: {
    maxWidth: "100%",
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 12,
    backgroundColor: RED_SOFT,
    borderWidth: 1,
    borderColor: "#fecdd3",
    alignItems: "center",
  },
  bubbleText: {
    fontSize: 10,
    lineHeight: 12,
    color: "#9f1239",
    fontStyle: "italic",
    textAlign: "center",
  },
  bubbleSong: {
    flexDirection: "row",
    alignItems: "center",
    maxWidth: "100%",
  },
  bubbleSongText: {
    flexShrink: 1,
    marginLeft: 3,
    fontSize: 9,
    fontWeight: "700",
    color: RED_DARK,
  },
  tailBig: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginTop: 1,
    backgroundColor: RED_SOFT,
    borderWidth: 1,
    borderColor: "#fecdd3",
  },
  tailSmall: {
    width: 3,
    height: 3,
    borderRadius: 2,
    marginTop: 1,
    marginBottom: -2,
    backgroundColor: RED_SOFT,
    borderWidth: 1,
    borderColor: "#fecdd3",
  },

  gridAvatarWrap: {
    marginTop: 2,
  },
  gridAvatarRing: {
    borderWidth: 2.5,
    borderRadius: 999,
    backgroundColor: "#fff",
  },
  gridPresenceDot: {
    position: "absolute",
    bottom: 1,
    right: 1,
    width: 13,
    height: 13,
    borderRadius: 7,
    borderWidth: 2,
    borderColor: "#fff",
  },
  gridName: {
    marginTop: 6,
    fontSize: 12,
    fontWeight: "700",
    color: "#111827",
    maxWidth: "100%",
  },
  gridStatus: {
    marginTop: 1,
    fontSize: 10,
    fontWeight: "600",
    maxWidth: "100%",
  },

  // Shared text
  userInfo: {
    flex: 1,
    marginLeft: 12,
    marginRight: 8,
  },
  userName: {
    fontSize: 16,
    fontWeight: "bold",
    color: "#111827",
  },
  statusText: {
    fontSize: 12,
    fontWeight: "700",
    marginTop: 2,
  },
  statusDotSmall: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: 6,
  },
  subText: {
    fontSize: 11,
    color: GRAY,
    marginTop: 1,
  },
  songChip: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    marginTop: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    backgroundColor: "#f9fafb",
    borderWidth: 1,
    borderColor: "#e5e7eb",
    maxWidth: "100%",
  },
  songChipLight: {
    backgroundColor: "#fff",
    marginTop: 0,
  },
  songText: {
    flexShrink: 1,
    marginLeft: 5,
    fontSize: 12,
    fontWeight: "600",
    color: "#374151",
  },
  eqWrap: {
    flexDirection: "row",
    alignItems: "flex-end",
    height: 14,
    width: 14,
    justifyContent: "space-between",
  },
  eqBar: {
    width: 3,
    borderRadius: 2,
    backgroundColor: RED,
  },
  actionButtons: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  btn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  btnAccept: {
    backgroundColor: RED,
  },
  btnDecline: {
    backgroundColor: "#f3f4f6",
  },
  emptyContainer: {
    alignItems: "center",
    justifyContent: "center",
    paddingTop: 60,
  },
  emptyText: {
    marginTop: 12,
    fontSize: 15,
    color: GRAY,
  },

  // Modal
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.45)",
    justifyContent: "center",
    alignItems: "center",
    padding: 24,
  },
  modalContent: {
    width: "100%",
    maxWidth: 440,
    backgroundColor: "#fff",
    borderRadius: 30,
    overflow: "hidden",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.15,
    shadowRadius: 20,
    elevation: 10,
  },
  modalHeader: {
    width: "100%",
    height: 100,
    backgroundColor: RED,
  },
  modalCloseBtn: {
    position: "absolute",
    top: 16,
    right: 16,
    zIndex: 10,
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "rgba(255,255,255,0.85)",
    alignItems: "center",
    justifyContent: "center",
  },
  modalAvatarContainer: {
    position: "absolute",
    top: 60,
    left: 24,
  },
  modalAvatarWrap: {
    borderRadius: 999,
    borderWidth: 4,
    borderColor: "#fff",
    backgroundColor: "#fff",
  },
  onlineDot: {
    position: "absolute",
    bottom: 4,
    right: 4,
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 3,
    borderColor: "#fff",
  },
  modalInfoContainer: {
    paddingTop: 48,
    paddingHorizontal: 24,
    paddingBottom: 24,
  },
  modalName: {
    fontSize: 22,
    fontWeight: "bold",
    color: "#111827",
  },
  modalStatusRow: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 4,
  },
  modalBio: {
    fontSize: 14,
    color: "#6b7280",
    marginTop: 8,
    lineHeight: 20,
  },
  modalNoteCard: {
    marginTop: 14,
    padding: 12,
    borderRadius: 16,
    backgroundColor: RED_SOFT,
    borderWidth: 1,
    borderColor: "#fecdd3",
  },
  modalNoteRow: {
    flexDirection: "row",
    alignItems: "flex-start",
  },
  modalNoteText: {
    flex: 1,
    marginLeft: 8,
    fontSize: 14,
    color: "#9f1239",
    fontStyle: "italic",
    lineHeight: 20,
  },
  modalStats: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 20,
    marginBottom: 20,
  },
  statBox: {
    alignItems: "center",
    flex: 1,
  },
  statCount: {
    fontSize: 16,
    fontWeight: "bold",
    color: "#111827",
    marginTop: 6,
  },
  statLabel: {
    fontSize: 12,
    color: "#6b7280",
    marginTop: 2,
    fontWeight: "500",
  },
  messageBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: RED,
    paddingVertical: 14,
    borderRadius: 16,
    shadowColor: RED,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 4,
  },
  messageBtnText: {
    fontSize: 16,
    fontWeight: "700",
    color: "#fff",
    marginLeft: 8,
  },
});