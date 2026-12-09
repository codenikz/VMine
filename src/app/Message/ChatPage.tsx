import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  View,
  Text,
  Image,
  ImageBackground,
  TouchableOpacity,
  Pressable,
  Modal,
  TextInput,
  FlatList,
  ScrollView,
  ActivityIndicator,
  KeyboardAvoidingView,
  Keyboard,
  Platform,
  Alert,
  StatusBar,
  Linking,
  useWindowDimensions,
} from "react-native";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import * as ImagePicker from "expo-image-picker";
import * as Clipboard from "expo-clipboard";
import * as Location from "expo-location";
import MapView, { Marker } from "../../components/NativeMap";
import {
  useAudioRecorder,
  useAudioRecorderState,
  useAudioPlayer,
  useAudioPlayerStatus,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
} from "expo-audio";
import { auth, database, storage } from "../../firebase/firebase";
import {
  ref,
  onValue,
  push,
  set,
  update,
  get,
  remove,
  serverTimestamp,
} from "firebase/database";
import {
  ref as storageRef,
  uploadBytes,
  getDownloadURL,
  deleteObject,
} from "firebase/storage";

type ReplyInfo = {
  id: string;
  senderId: string;
  senderName: string;
  text?: string;
  hasImage?: boolean;
  hasAudio?: boolean;
  hasLocation?: boolean;
};

type PinnedMessage = {
  id: string;
  senderId: string;
  senderName: string;
  text?: string;
  hasImage?: boolean;
  hasAudio?: boolean;
  hasLocation?: boolean;
  pinnedBy: string;
  pinnedAt: number;
};

type Coords = {
  latitude: number;
  longitude: number;
};

// chats/{chatId}/locationRequest
type LocationRequest = {
  fromUid: string;
  fromName: string;
  fromImage?: string;
  toUid: string;
  status: "pending" | "declined";
  createdAt: number;
};

type ChatMessage = {
  id: string;
  senderId: string;
  text: string;
  image?: string;
  audio?: string;
  audioDuration?: number;
  audioStoragePath?: string;
  location?: Coords;
  timestamp: number;
  // { [uid]: "❤️" } — isang reaction lang bawat user bawat message
  reactions?: Record<string, string>;
  replyTo?: ReplyInfo | null;
  deleted?: boolean;
  deletedBy?: string;
  deletedByName?: string;
  deletedAt?: number;
};

type BubbleRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

// ── THEME IMAGES (vmile/assets/Theme/1.jpg - 6.jpg) ───────────────────────
// Path is relative to this file: src/app/<folder>/Chat.tsx → ../../../assets/Theme
// Kung iba ang lalim ng folder ng file na ito, ayusin ang number ng "../"
const THEMES = [
  require("../../../assets/Theme/1.jpg"),
  require("../../../assets/Theme/2.jpg"),
  require("../../../assets/Theme/3.jpg"),
  require("../../../assets/Theme/4.jpg"),
  require("../../../assets/Theme/5.jpg"),
  require("../../../assets/Theme/6.jpg"),
];

// Mga emoji na pwedeng i-react (long press sa message)
const REACTION_EMOJIS = ["❤️", "😂", "😮", "😢", "🙏", "👍"];

const ACCENT = "#dc2626";
const GLASS_DARK = "rgba(0,0,0,0.45)";
const OVERLAY = "rgba(0,0,0,0.30)";

// Pinakamalaking lapad ng chat column sa website / malaking screen
const MAX_COLUMN_W = 760;
// Pinakamalaking lapad ng bottom sheets / dialogs sa website
const MAX_SHEET_W = 560;
// Taas ng lahat ng input controls (para pantay)
const CONTROL_H = 44;

const IS_WEB = Platform.OS === "web";

// useLocalSearchParams can return string | string[]
const toStr = (v: string | string[] | undefined) =>
  Array.isArray(v) ? v[0] : v;

// ── Cross-platform alerts ──────────────────────────────────────────────────
// Alert.alert na may buttons ay HINDI gumagana sa react-native-web, kaya
// hindi nagpapadala ng request / hindi nagu-unsend sa website. Kaya gumamit
// tayo ng window.alert / window.confirm sa web.
const notify = (title: string, message?: string) => {
  if (IS_WEB) {
    (globalThis as any).alert?.(message ? `${title}\n\n${message}` : title);
  } else {
    Alert.alert(title, message);
  }
};

const confirmAction = (
  title: string,
  message: string,
  confirmText: string,
  onConfirm: () => void,
  destructive = false
) => {
  if (IS_WEB) {
    const ok = (globalThis as any).confirm?.(`${title}\n\n${message}`);
    if (ok) onConfirm();
    return;
  }
  Alert.alert(title, message, [
    { text: "Cancel", style: "cancel" },
    {
      text: confirmText,
      style: destructive ? "destructive" : "default",
      onPress: onConfirm,
    },
  ]);
};

const formatAudioTime = (seconds: number) => {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs < 10 ? "0" : ""}${secs}`;
};

const getMessagePreview = (msg: {
  text?: string;
  image?: string;
  audio?: string;
  location?: Coords;
  hasImage?: boolean;
  hasAudio?: boolean;
  hasLocation?: boolean;
}) => {
  if (msg.text && msg.text.trim().length > 0) return msg.text;
  if (msg.audio || msg.hasAudio) return "🎤 Voice message";
  if (msg.image || msg.hasImage) return "📷 Photo";
  if (msg.location || msg.hasLocation) return "📍 Location";
  return "Message";
};

// Convert local file URI / blob URI to Blob for Firebase Storage upload
const uriToBlob = (uri: string): Promise<Blob> =>
  new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.onload = () => resolve(xhr.response);
    xhr.onerror = () => reject(new TypeError("Failed to read audio file"));
    xhr.responseType = "blob";
    xhr.open("GET", uri, true);
    xhr.send(null);
  });

// Bilangin ang reactions: [["❤️", 2], ["😂", 1]]
const groupReactions = (reactions?: Record<string, string>) => {
  const counts: Record<string, number> = {};
  Object.values(reactions || {}).forEach((emoji) => {
    counts[emoji] = (counts[emoji] || 0) + 1;
  });
  return Object.entries(counts);
};

// Region para sa mapa (zoom level via delta)
const regionFor = (loc: Coords, delta = 0.008) => ({
  latitude: loc.latitude,
  longitude: loc.longitude,
  latitudeDelta: delta,
  longitudeDelta: delta,
});

const mapsLink = (loc: Coords) =>
  `https://www.google.com/maps/search/?api=1&query=${loc.latitude},${loc.longitude}`;

type FriendAvatarProps = {
  size: number;
  uri?: string;
  failed: boolean;
  onError: () => void;
};

const FriendAvatar = ({ size, uri, failed, onError }: FriendAvatarProps) =>
  uri && !failed ? (
    <Image
      source={{ uri }}
      onError={onError}
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: "#e5e7eb",
      }}
    />
  ) : (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: "#e5e7eb",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Ionicons name="person" size={size * 0.5} color="#9ca3af" />
    </View>
  );

const emptySubscribe = () => () => {};
const useIsClient = () =>
  useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

function ChatPageContent() {

  // ── Friend presence (parang Messenger) ─────────────────────────────────────
const formatAgo = (lastSeen: number, now: number) => {
  if (!lastSeen) return "Offline";
  const mins = Math.floor(Math.max(0, now - lastSeen) / 60000);
  if (mins < 1) return "Active just now";
  if (mins < 60) return `Active ${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `Active ${hours}h ago`;
  return `Active ${Math.floor(hours / 24)}d ago`;
};

const useFriendPresence = (uid?: string) => {
  const [data, setData] = useState<any>(null);
  const [offset, setOffset] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!uid) return;
    setData(null);
    const unsubUser = onValue(ref(database, `users/${uid}`), (snap) => {
      setData(snap.val() || {});
      setNow(Date.now());
    });
    // para tama ang oras kahit mali ang clock ng phone
    const unsubOffset = onValue(ref(database, ".info/serverTimeOffset"), (snap) => {
      setOffset(snap.val() || 0);
    });
    // i-refresh ang "5m ago" habang bukas ang chat
    const timer = setInterval(() => setNow(Date.now()), 30000);

    return () => {
      unsubUser();
      unsubOffset();
      clearInterval(timer);
    };
  }, [uid]);

  if (!data) return { label: "", color: "#9ca3af" };

  // Invisible: huwag ipakita kung kailan huling active
  if (data.status === "invisible") return { label: "Offline", color: "#9ca3af" };

  if (data.isOnline === true) {
    if (data.status === "busy") return { label: "Busy", color: "#ef4444" };
    if (data.status === "idle") return { label: "Idle", color: "#eab308" };
    return { label: "Online", color: "#22c55e" };
  }

  const lastSeen = typeof data.lastSeen === "number" ? data.lastSeen : 0;
  return { label: formatAgo(lastSeen, now + offset), color: "#9ca3af" };
};

  const params = useLocalSearchParams<{
    uid: string;
    name: string;
    image?: string;
  }>();

  const friendUid = toStr(params.uid);
  const friendName = toStr(params.name);
  const paramImage = toStr(params.image);

  const insets = useSafeAreaInsets();
  const { width: screenW, height: screenH } = useWindowDimensions();
  const currentUser = auth.currentUser;
  const presence = useFriendPresence(friendUid);
  // ── Responsive sizes (website + mobile) ─────────────────────────────────
  const isWide = IS_WEB && screenW > 820;
  const colW = Math.min(screenW, MAX_COLUMN_W); // lapad ng chat column
  const mapW = Math.min(Math.round(colW * 0.58), 320); // lapad ng map sa bubble
  const mapH = Math.round(mapW * 0.8);
  const photoSize = Math.min(240, Math.round(colW * 0.55));
  const thumbW = isWide ? 76 : 56; // theme picker thumbnails
  const thumbH = isWide ? 110 : 80;

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputText, setInputText] = useState("");
  const [loading, setLoading] = useState(true);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [friendImage, setFriendImage] = useState<string | undefined>(
    paramImage || undefined
  );
  const [avatarFailed, setAvatarFailed] = useState(false);
  const flatListRef = useRef<FlatList<ChatMessage>>(null);
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const bubbleRefs = useRef<
    Record<string, React.ComponentRef<typeof View> | null>
  >({});

  // ── Theme states ────────────────────────────────────────────────────────
  const [themeIndex, setThemeIndex] = useState(0);
  const [showThemePicker, setShowThemePicker] = useState(false);

  // ── Reaction + Bottom Action Nav states ─────────────────────────────────
  const [reactionTarget, setReactionTarget] = useState<ChatMessage | null>(
    null
  );
  const [reactionAnchor, setReactionAnchor] = useState<BubbleRect | null>(null);
  const [replyingTo, setReplyingTo] = useState<ReplyInfo | null>(null);
  const [pinnedMessage, setPinnedMessage] = useState<PinnedMessage | null>(
    null
  );
  const [toastText, setToastText] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── Voice recording & playback states ───────────────────────────────────
  const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const recorderState = useAudioRecorderState(audioRecorder, 250);
  const [isRecording, setIsRecording] = useState(false);
  const [uploadingVoice, setUploadingVoice] = useState(false);

  const player = useAudioPlayer(null);
  const playerStatus = useAudioPlayerStatus(player);
  const [activeAudioId, setActiveAudioId] = useState<string | null>(null);

  // ── Location request states ─────────────────────────────────────────────
  const [myName, setMyName] = useState("");
  const [myImage, setMyImage] = useState("");
  const [locationRequest, setLocationRequest] =
    useState<LocationRequest | null>(null);
  const [requesterAvatarFailed, setRequesterAvatarFailed] = useState(false);

  // Share map modal (ako yung tinanong, ako magse-send)
  const [shareVisible, setShareVisible] = useState(false);
  const [fetchingLocation, setFetchingLocation] = useState(false);
  const [sendingLocation, setSendingLocation] = useState(false);
  const [myCoords, setMyCoords] = useState<Coords | null>(null);

  // Viewer ng na-send na location (full map)
  const [viewLocation, setViewLocation] = useState<Coords | null>(null);

  // Viewer ng na-send o natanggap na larawan (full-screen)
  const [viewImage, setViewImage] = useState<string | null>(null);
  const [uploadingImage, setUploadingImage] = useState(false);

  // Shared chat room id for both users
  const chatId =
    currentUser && friendUid
      ? [currentUser.uid, friendUid].sort().join("_")
      : "";

  const showToast = (msg: string) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToastText(msg);
    toastTimerRef.current = setTimeout(() => {
      setToastText(null);
    }, 1800);
  };

  // ── Track keyboard (para mawala yung extra bottom space kapag open) ──────
  useEffect(() => {
    const showEvt =
      Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvt =
      Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const s = Keyboard.addListener(showEvt, () => setKeyboardVisible(true));
    const h = Keyboard.addListener(hideEvt, () => setKeyboardVisible(false));
    return () => {
      s.remove();
      h.remove();
    };
  }, []);

  // ── Cleanup audio session and toast timer on unmount ────────────────────
  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (audioRecorder.isRecording) {
        audioRecorder.stop().catch(() => {});
      }
      setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
      }).catch(() => {});
    };
  }, [audioRecorder]);

  // ── Kunin yung profile picture ng friend galing database ────────────────
  useEffect(() => {
    if (!friendUid) return;
    let active = true;
    get(ref(database, `users/${friendUid}`))
      .then((snap) => {
        if (!active || !snap.exists()) return;
        const u = snap.val();
        const img = u.profileImage || u.image || u.photoURL || u.photo;
        if (img) {
          setFriendImage(img);
          setAvatarFailed(false);
        }
      })
      .catch((e) => console.log("Error fetching friend image:", e));
    return () => {
      active = false;
    };
  }, [friendUid]);

  // ── Kunin pangalan + avatar ko (ginagamit sa location request) ──────────
  useEffect(() => {
    if (!currentUser) return;
    let active = true;
    get(ref(database, `users/${currentUser.uid}`))
      .then((snap) => {
        if (!active || !snap.exists()) return;
        const u = snap.val();
        const built = `${u.firstName || ""} ${u.lastName || ""}`.trim();
        setMyName(
          built || u.fullName || u.displayName || u.name || u.username || ""
        );
        setMyImage(u.profileImage || u.image || u.photoURL || u.photo || "");
      })
      .catch((e) => console.log("Error fetching my profile:", e));
    return () => {
      active = false;
    };
  }, [currentUser]);

  // ── Shared chat theme: parehong wallpaper sa sender at receiver ─────────
  // Path: chats/{chatId}/theme
  // Kapag may pumili ng theme, realtime itong matatanggap ng dalawang user.
  const [sharedTheme, setSharedTheme] = useState<{
    index: number;
    changedByUid?: string;
    changedByName?: string;
    changedAt?: number;
  } | null>(null);

  useEffect(() => {
    if (!chatId) {
      setThemeIndex(0);
      setSharedTheme(null);
      return;
    }

    const themeRef = ref(database, `chats/${chatId}/theme`);
    const unsubscribe = onValue(
      themeRef,
      (snapshot) => {
        if (!snapshot.exists()) {
          setThemeIndex(0);
          setSharedTheme(null);
          return;
        }

        const value = snapshot.val();

        // Backward compatibility kung may lumang numeric theme value.
        const index =
          typeof value === "number" ? value : Number(value?.index ?? 0);

        if (Number.isInteger(index) && index >= 0 && index < THEMES.length) {
          setThemeIndex(index);
          setSharedTheme(
            typeof value === "object"
              ? {
                  index,
                  changedByUid: value.changedByUid || "",
                  changedByName: value.changedByName || "",
                  changedAt: value.changedAt || 0,
                }
              : { index }
          );
        }
      },
      (error) => {
        console.log("Error listening to shared chat theme:", error);
      }
    );

    return () => unsubscribe();
  }, [chatId]);

  const handleSelectTheme = async (index: number) => {
    if (!currentUser || !chatId) return;
    if (!Number.isInteger(index) || index < 0 || index >= THEMES.length) return;

    const changedByName =
      myName ||
      currentUser.displayName ||
      currentUser.email?.split("@")[0] ||
      "Someone";

    const themeData = {
      index,
      changedByUid: currentUser.uid,
      changedByName,
      changedAt: Date.now(),
    };

    // Iisang shared record ang babasahin ng dalawang user.
    // Ang onValue listener sa taas ang mag-a-update ng wallpaper sa parehong screen.
    try {
      await set(ref(database, `chats/${chatId}/theme`), themeData);
      setShowThemePicker(false);
    } catch (error) {
      console.error("Error saving shared chat theme:", error);
      notify("Theme Error", "Hindi na-save ang chat theme. Pakisubukan ulit.");
    }
  };

  // ── Listen to messages (kasama na ang reactions, reply, at deleted) ─────
  useEffect(() => {
    if (!chatId) return;

    const messagesRef = ref(database, `chats/${chatId}/messages`);
    const unsub = onValue(messagesRef, (snapshot) => {
      if (snapshot.exists()) {
        const data = snapshot.val();
        const loaded: ChatMessage[] = Object.keys(data).map((key) => ({
          id: key,
          ...data[key],
        }));
        // newest first, for inverted FlatList
        loaded.sort((a, b) => b.timestamp - a.timestamp);
        setMessages(loaded);
      } else {
        setMessages([]);
      }
      setLoading(false);
    });

    return () => unsub();
  }, [chatId]);

  // ── Listen to pinned message sa chat na ito ─────────────────────────────
  useEffect(() => {
    if (!chatId) return;

    const pinnedRef = ref(database, `chats/${chatId}/pinnedMessage`);
    const unsub = onValue(pinnedRef, (snapshot) => {
      if (snapshot.exists()) {
        setPinnedMessage(snapshot.val() as PinnedMessage);
      } else {
        setPinnedMessage(null);
      }
    });

    return () => unsub();
  }, [chatId]);

  // ── Listen sa location request ng chat na ito ───────────────────────────
  // Path: chats/{chatId}/locationRequest
  useEffect(() => {
    if (!chatId || !currentUser) return;

    const requestRef = ref(database, `chats/${chatId}/locationRequest`);
    const unsub = onValue(requestRef, (snapshot) => {
      if (!snapshot.exists()) {
        setLocationRequest(null);
        return;
      }
      const val = snapshot.val() as LocationRequest;
      setLocationRequest(val);
      setRequesterAvatarFailed(false);

      // Ako ang nag-request at tinanggihan ng kausap ko
      if (val.fromUid === currentUser.uid && val.status === "declined") {
        showToast(`${friendName || "Friend"} declined your location request`);
        remove(requestRef).catch(() => {});
      }
    });

    return () => unsub();
  }, [chatId, currentUser]);

  const closeActionModal = () => {
    setReactionTarget(null);
    setReactionAnchor(null);
  };

  const openMessageActions = (item: ChatMessage) => {
    if (item.deleted) return;
    const node = bubbleRefs.current[item.id];
    if (node && typeof node.measureInWindow === "function") {
      node.measureInWindow(
        (x: number, y: number, width: number, height: number) => {
          setReactionAnchor({ x, y, width, height });
          setReactionTarget(item);
        }
      );
    } else {
      setReactionAnchor(null);
      setReactionTarget(item);
    }
  };

  // ── Humingi ng location sa kausap ───────────────────────────────────────
  const performRequestLocation = async () => {
    if (!currentUser || !chatId || !friendUid) return;
    try {
      const request: LocationRequest = {
        fromUid: currentUser.uid,
        fromName: myName || "Someone",
        fromImage: myImage || "",
        toUid: friendUid,
        status: "pending",
        createdAt: Date.now(),
      };
      await set(ref(database, `chats/${chatId}/locationRequest`), request);
      showToast("Location request sent");
    } catch (error) {
      console.error("Error requesting location:", error);
      notify("Error", "Hindi na-send ang location request.");
    }
  };

  const handleRequestLocationPress = () => {
    if (!currentUser || !chatId || !friendUid) {
      notify("Error", "Hindi mahanap ang chat na ito. Mag-login ulit.");
      return;
    }
    if (locationRequest?.status === "pending") {
      showToast(
        locationRequest.fromUid === currentUser.uid
          ? "May pending request ka na"
          : "May request sa'yo, sagutin muna"
      );
      return;
    }
    confirmAction(
      "Request Location",
      `Hingin ang location ni ${friendName || "friend"}?`,
      "Request",
      performRequestLocation
    );
  };

  const handleCancelMyRequest = async () => {
    if (!chatId) return;
    try {
      await remove(ref(database, `chats/${chatId}/locationRequest`));
      showToast("Request cancelled");
    } catch (error) {
      console.error("Error cancelling request:", error);
    }
  };

  // ── Sumagot ng request: NO ──────────────────────────────────────────────
  const handleDeclineLocation = async () => {
    if (!chatId) return;
    try {
      await update(ref(database, `chats/${chatId}/locationRequest`), {
        status: "declined",
      });
    } catch (error) {
      console.error("Error declining location request:", error);
    }
  };

  // ── Sumagot ng request: YES → kunin location → ipakita ang mapa ────────
  const handleAcceptLocation = async () => {
    setMyCoords(null);
    setShareVisible(true);
    setFetchingLocation(true);

    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== "granted") {
        notify(
          "Location Permission Needed",
          "Please allow location access para maibahagi ang location mo."
        );
        setShareVisible(false);
        return;
      }

      const pos = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      });
      setMyCoords({
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
      });
    } catch (error) {
      console.error("Error getting location:", error);
      notify(
        "Location Error",
        "Hindi makuha ang location mo. Siguraduhing naka-on ang GPS (at https ang website)."
      );
      setShareVisible(false);
    } finally {
      setFetchingLocation(false);
    }
  };

  const handleCloseShare = () => {
    if (sendingLocation) return;
    setShareVisible(false);
    setMyCoords(null);
  };

  // ── Send location sa chat, tapos burahin ang request ────────────────────
  const handleSendLocation = async () => {
    if (!myCoords || !chatId) return;
    setSendingLocation(true);
    try {
      await handleSend({ location: myCoords });
      await remove(ref(database, `chats/${chatId}/locationRequest`)).catch(
        () => {}
      );
      setShareVisible(false);
      setMyCoords(null);
    } catch {
      // may alert na sa handleSend
    } finally {
      setSendingLocation(false);
    }
  };

  // ── React sa message: save/palitan/tanggalin sa Firebase ────────────────
  // Path: chats/{chatId}/messages/{messageId}/reactions/{uid} = "❤️"
  const handleReact = async (message: ChatMessage, emoji: string) => {
    if (!currentUser || !chatId || message.deleted) return;

    const reactionRef = ref(
      database,
      `chats/${chatId}/messages/${message.id}/reactions/${currentUser.uid}`
    );
    const current = message.reactions?.[currentUser.uid];

    try {
      if (current === emoji) {
        // Pinindot ulit yung parehong emoji → tanggalin ang reaction
        await remove(reactionRef);
      } else {
        await set(reactionRef, emoji);
      }
    } catch (error) {
      console.error("Error saving reaction:", error);
      notify("Error", "Hindi na-save ang reaction. Pakisubukan ulit.");
    }
  };

  const handlePickReaction = (emoji: string) => {
    if (!reactionTarget) return;
    const target = reactionTarget;
    closeActionModal();
    handleReact(target, emoji);
  };

  // ── Reply action ────────────────────────────────────────────────────────
  const handleReplyAction = () => {
    if (!reactionTarget || reactionTarget.deleted || !currentUser) return;
    const isSenderMe = reactionTarget.senderId === currentUser.uid;
    setReplyingTo({
      id: reactionTarget.id,
      senderId: reactionTarget.senderId,
      senderName: isSenderMe ? "You" : friendName || "Friend",
      text: reactionTarget.text || "",
      hasImage: !!reactionTarget.image,
      hasAudio: !!reactionTarget.audio,
      hasLocation: !!reactionTarget.location,
    });
    closeActionModal();
    setTimeout(() => {
      inputRef.current?.focus();
    }, 150);
  };

  // ── Copy action ─────────────────────────────────────────────────────────
  const handleCopyAction = async () => {
    if (!reactionTarget || reactionTarget.deleted) return;
    // Kung location ang message, link ng Google Maps ang kokopyahin
    const textToCopy = reactionTarget.location
      ? mapsLink(reactionTarget.location)
      : reactionTarget.text?.trim();
    closeActionModal();

    if (!textToCopy) {
      showToast("Walang text na ma-copy");
      return;
    }

    try {
      await Clipboard.setStringAsync(textToCopy);
      showToast("Copied to clipboard");
    } catch (error) {
      console.error("Error copying message:", error);
      notify("Error", "Hindi ma-copy ang message.");
    }
  };

  // ── Pin / Unpin action (Firebase) ───────────────────────────────────────
  const handlePinAction = async () => {
    if (!reactionTarget || reactionTarget.deleted || !currentUser || !chatId) {
      return;
    }
    const target = reactionTarget;
    const isAlreadyPinned = pinnedMessage?.id === target.id;
    closeActionModal();

    const pinnedRef = ref(database, `chats/${chatId}/pinnedMessage`);
    try {
      if (isAlreadyPinned) {
        await remove(pinnedRef);
        showToast("Message unpinned");
      } else {
        const isSenderMe = target.senderId === currentUser.uid;
        await set(pinnedRef, {
          id: target.id,
          senderId: target.senderId,
          senderName: isSenderMe ? "You" : friendName || "Friend",
          text: target.text || "",
          hasImage: !!target.image,
          hasAudio: !!target.audio,
          hasLocation: !!target.location,
          pinnedBy: currentUser.uid,
          pinnedAt: Date.now(),
        });
        showToast("Message pinned");
      }
    } catch (error) {
      console.error("Error pinning message:", error);
      notify("Error", "Hindi na-pin ang message.");
    }
  };

  const handleUnpinBanner = async () => {
    if (!chatId) return;
    try {
      await remove(ref(database, `chats/${chatId}/pinnedMessage`));
      showToast("Message unpinned");
    } catch (error) {
      console.error("Error unpinning message:", error);
    }
  };

  const scrollToMessageId = (messageId: string) => {
    const idx = messages.findIndex((m) => m.id === messageId);
    if (idx < 0) return;
    try {
      flatListRef.current?.scrollToIndex({
        index: idx,
        animated: true,
        viewPosition: 0.5,
      });
    } catch {
      // ignore if list hasn't measured that far yet
    }
  };

  // ── Pangalan ng nag-delete ng message ───────────────────────────────────
  // "You" kung ikaw, kung hindi ay pangalan ng friend
  const getDeleterName = (item: ChatMessage) => {
    const deleterUid = item.deletedBy || item.senderId;
    if (currentUser && deleterUid === currentUser.uid) return "You";
    return item.deletedByName || friendName || "Friend";
  };

  // ── Delete / Unsend message sa Firebase (deleted na, pero lalabas kung sino nag-unsend) ──
  const performUnsendMessage = async (target: ChatMessage) => {
    if (!currentUser || !chatId || !friendUid) return;

    try {
      // Stop playback kung ang deleted voice message ay nagpe-play
      if (activeAudioId === target.id) {
        player.pause();
        setActiveAudioId(null);
      }

      // Burahin ang voice file sa Firebase Storage kung mayroon
      if (target.audioStoragePath) {
        await deleteObject(
          storageRef(storage, target.audioStoragePath)
        ).catch(() => {});
      } else if (
        target.audio &&
        target.audio.includes("firebasestorage.googleapis.com")
      ) {
        await deleteObject(storageRef(storage, target.audio)).catch(() => {});
      }

      // Pangalan ng nag-delete (galing sa profile ng current user)
      const deleterName = myName || null;

      // I-delete ang laman sa Firebase RTDB (null = delete field sa RTDB)
      // at markahan ng deleted: true + kung sino ang nag-delete
      await update(ref(database, `chats/${chatId}/messages/${target.id}`), {
        text: "",
        image: null,
        audio: null,
        audioDuration: null,
        audioStoragePath: null,
        location: null,
        reactions: null,
        replyTo: null,
        deleted: true,
        deletedBy: currentUser.uid,
        deletedByName: deleterName,
        deletedAt: serverTimestamp(),
      });

      // Kung naka-pin yung binurang message, i-unpin din sa Firebase
      if (pinnedMessage?.id === target.id) {
        await remove(ref(database, `chats/${chatId}/pinnedMessage`)).catch(
          () => {}
        );
      }

      // Kung pinakabagong message ito, i-update ang lastMessage sa chat list
      if (messages[0]?.id === target.id) {
        const updateData = {
          lastMessage: "Message unsent",
          lastMessageTime: Date.now(),
        };
        await update(
          ref(database, `users/${currentUser.uid}/friend/${friendUid}`),
          updateData
        ).catch(() => {});
        await update(
          ref(database, `users/${friendUid}/friend/${currentUser.uid}`),
          updateData
        ).catch(() => {});
      }

      showToast("Message unsent");
    } catch (error) {
      console.error("Error unsending message:", error);
      notify("Error", "Hindi na-unsend ang message. Pakisubukan ulit.");
    }
  };

  const handleDeleteAction = () => {
    if (!reactionTarget || !currentUser) return;
    const target = reactionTarget;
    closeActionModal();

    if (target.senderId !== currentUser.uid) {
      notify(
        "Cannot Unsend",
        "Sarili mo lang na message ang pwedeng i-unsend."
      );
      return;
    }

    confirmAction(
      "Unsend Message",
      "Mabubura ang message na ito sa database at lalabas kung sino ang nag-unsend para sa lahat.",
      "Unsend",
      () => performUnsendMessage(target),
      true
    );
  };

  // ── Send message (text, image, voice, or location + optional replyTo) ───
  const handleSend = async (options?: {
    imageUrl?: string;
    audioUrl?: string;
    audioDuration?: number;
    audioStoragePath?: string;
    location?: Coords;
  }) => {
    if (!currentUser || !chatId || !friendUid) return;
    const imageUrl = options?.imageUrl;
    const audioUrl = options?.audioUrl;
    const audioDuration = options?.audioDuration;
    const audioStoragePath = options?.audioStoragePath;
    const location = options?.location;

    const isTextMessage = !imageUrl && !audioUrl && !location;
    const textToSend = isTextMessage ? inputText.trim() : "";
    if (!textToSend && !imageUrl && !audioUrl && !location) return;

    // Ang location na sagot sa request ay hindi dapat gumamit ng naka-reply
    const activeReply = location ? null : replyingTo;
    if (isTextMessage) {
      setInputText("");
    }
    if (activeReply) {
      setReplyingTo(null);
    }

    try {
      const messagesRef = ref(database, `chats/${chatId}/messages`);
      const newMessageRef = push(messagesRef);

      await set(newMessageRef, {
        senderId: currentUser.uid,
        text: textToSend,
        image: imageUrl || null,
        audio: audioUrl || null,
        audioDuration: audioDuration ?? null,
        audioStoragePath: audioStoragePath || null,
        location: location
          ? { latitude: location.latitude, longitude: location.longitude }
          : null,
        replyTo: activeReply
          ? {
              id: activeReply.id,
              senderId: activeReply.senderId,
              senderName: activeReply.senderName,
              text: activeReply.text || "",
              hasImage: !!activeReply.hasImage,
              hasAudio: !!activeReply.hasAudio,
              hasLocation: !!activeReply.hasLocation,
            }
          : null,
        timestamp: Date.now(),
        createdAt: serverTimestamp(),
      });

      const lastMessageLabel = location
        ? "Shared a location"
        : audioUrl
          ? "Sent a voice message"
          : imageUrl
            ? "Sent a photo"
            : textToSend;

      const updateData = {
        lastMessage: lastMessageLabel,
        lastMessageTime: Date.now(),
      };

      // update (hindi set) para hindi mabura yung ibang data ng friend entry
      await update(
        ref(database, `users/${currentUser.uid}/friend/${friendUid}`),
        {
          ...updateData,
          uid: friendUid,
          name: friendName || "",
          profileImage: friendImage || "",
        }
      );

      await update(
        ref(database, `users/${friendUid}/friend/${currentUser.uid}`),
        {
          ...updateData,
          uid: currentUser.uid,
        }
      );
    } catch (error) {
      console.error("Error sending message:", error);
      notify("Error", "Hindi na-send ang message. Pakisubukan ulit.");
      throw error;
    }
  };

  // ── Enter = send (website), Shift+Enter = bagong linya ──────────────────
  const handleKeyPress = (e: any) => {
    if (!IS_WEB) return;
    const key = e?.nativeEvent?.key;
    const shift = e?.nativeEvent?.shiftKey ?? e?.shiftKey;
    if (key === "Enter" && !shift) {
      e.preventDefault?.();
      if (inputText.trim().length > 0) {
        handleSend().catch(() => {});
      }
    }
  };

  // ── Pick image and upload to Firebase Storage ────────────────────────────
  const handlePickImage = async () => {
    if (!currentUser || !chatId || !friendUid || uploadingImage) return;

    try {
      if (!IS_WEB) {
        const permission =
          await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!permission.granted) {
          notify("Permission needed", "Please allow access to your photos.");
          return;
        }
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        quality: 0.85,
        allowsEditing: false,
        base64: false,
      });

      if (result.canceled || !result.assets?.length) return;

      const asset = result.assets[0];
      if (!asset.uri) {
        notify("Image Error", "Hindi mabasa ang napiling larawan.");
        return;
      }

      setUploadingImage(true);

      const mime = asset.mimeType || "image/jpeg";
      const extension = mime.split("/")[1]?.replace("jpeg", "jpg") || "jpg";
      const filePath = `chats/${chatId}/images/${currentUser.uid}_${Date.now()}.${extension}`;
      const imageFileRef = storageRef(storage, filePath);
      const blob = await uriToBlob(asset.uri);

      await uploadBytes(imageFileRef, blob, { contentType: mime });
      const downloadUrl = await getDownloadURL(imageFileRef);

      await handleSend({ imageUrl: downloadUrl });
    } catch (error) {
      console.error("Error uploading/sending image:", error);
      notify("Image Upload Failed", "Hindi na-upload o na-send ang larawan. Pakisubukan ulit.");
    } finally {
      setUploadingImage(false);
    }
  };

  // ── Start voice recording ───────────────────────────────────────────────
  const handleStartRecording = async () => {
    if (!currentUser || !chatId || !friendUid) return;
    if (isRecording || uploadingVoice) return;

    try {
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) {
        notify(
          "Microphone Permission Needed",
          "Please allow microphone access to record voice messages."
        );
        return;
      }

      if (playerStatus.playing) {
        player.pause();
      }

      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
      });

      await audioRecorder.prepareToRecordAsync();
      audioRecorder.record();
      setIsRecording(true);
    } catch (error) {
      console.error("Error starting recording:", error);
      setIsRecording(false);
      notify("Recording Error", "Hindi ma-start ang voice recording.");
    }
  };

  // ── Cancel voice recording ──────────────────────────────────────────────
  const handleCancelRecording = async () => {
    try {
      setIsRecording(false);
      if (audioRecorder.isRecording) {
        await audioRecorder.stop();
      }
      await setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
      });
    } catch (error) {
      console.error("Error canceling recording:", error);
    }
  };

  // ── Stop recording, upload to Firebase Storage, and send to RTDB ────────
  const handleStopAndSendRecording = async () => {
    if (!currentUser || !chatId || !friendUid) return;

    const recordedDurationSec = Math.max(
      1,
      Math.round((recorderState.durationMillis || 0) / 1000)
    );

    try {
      setIsRecording(false);
      setUploadingVoice(true);

      if (audioRecorder.isRecording) {
        await audioRecorder.stop();
      }

      await setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
      });

      const uri = audioRecorder.uri;
      if (!uri) {
        throw new Error("No recorded audio URI found.");
      }

      const blob = await uriToBlob(uri);
      const ext = IS_WEB ? "webm" : "m4a";
      const contentType = IS_WEB ? "audio/webm" : "audio/mp4";
      const filePath = `chats/${chatId}/voice/${currentUser.uid}_${Date.now()}.${ext}`;
      const voiceFileRef = storageRef(storage, filePath);

      await uploadBytes(voiceFileRef, blob, { contentType });
      const downloadUrl = await getDownloadURL(voiceFileRef);

      await handleSend({
        audioUrl: downloadUrl,
        audioDuration: recordedDurationSec,
        audioStoragePath: filePath,
      });
    } catch (error) {
      console.error("Error saving/sending voice message:", error);
      notify(
        "Voice Upload Failed",
        "Hindi na-save o na-send ang voice message. Pakisubukan ulit."
      );
    } finally {
      setUploadingVoice(false);
    }
  };

  // ── Play / Pause voice message ──────────────────────────────────────────
  const handleTogglePlayAudio = async (item: ChatMessage) => {
    if (!item.audio || item.deleted) return;

    try {
      await setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
      });

      if (activeAudioId === item.id) {
        if (playerStatus.playing) {
          player.pause();
        } else {
          const isFinished =
            playerStatus.didJustFinish ||
            (playerStatus.duration > 0 &&
              playerStatus.currentTime >= playerStatus.duration - 0.15);
          if (isFinished) {
            await player.seekTo(0);
          }
          player.play();
        }
      } else {
        setActiveAudioId(item.id);
        player.replace(item.audio);
        player.play();
      }
    } catch (error) {
      console.error("Error playing audio:", error);
      notify("Playback Error", "Hindi ma-play ang voice message.");
    }
  };

  const formatMessageTime = (timestamp: number) =>
    new Date(timestamp).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });

  // ── Render one message ──────────────────────────────────────────────────
  const renderMessage = ({ item }: { item: ChatMessage }) => {
    const isMe = currentUser?.uid === item.senderId;

    // ── Unsent / Deleted state ──────────────────────────────────────────
    if (item.deleted) {
      const deleterName = getDeleterName(item);

      return (
        <View
          className={`w-full flex-row my-1 px-4 ${
            isMe ? "justify-end" : "justify-start"
          }`}
        >
          {!isMe && (
            <View style={{ marginRight: 8, alignSelf: "flex-end" }}>
              <View
                style={{
                  borderRadius: 999,
                  borderWidth: 1.5,
                  borderColor: "rgba(255,255,255,0.8)",
                }}
              >
                <FriendAvatar
                  size={28}
                  uri={friendImage}
                  failed={avatarFailed}
                  onError={() => setAvatarFailed(true)}
                />
              </View>
            </View>
          )}

          <View style={{ maxWidth: "75%" }}>
            <View
              className={`rounded-2xl px-4 py-2 flex-row items-center ${
                isMe ? "rounded-br-sm" : "rounded-bl-sm"
              }`}
              style={{
                backgroundColor: "rgba(255,255,255,0.18)",
                borderWidth: 1,
                borderColor: "rgba(255,255,255,0.35)",
              }}
            >
              <Ionicons
                name="ban-outline"
                size={14}
                color="rgba(255,255,255,0.85)"
                style={{ marginRight: 6 }}
              />
              <Text
                style={{
                  fontSize: 13,
                  fontStyle: "italic",
                  color: "rgba(255,255,255,0.9)",
                  flexShrink: 1,
                }}
              >
                {deleterName} unsent a message
              </Text>
            </View>
            <Text
              className={`text-[10px] mt-0.5 ${
                isMe ? "text-right" : "text-left"
              }`}
              style={{
                color: "rgba(255,255,255,0.85)",
                textShadowColor: "rgba(0,0,0,0.6)",
                textShadowRadius: 3,
              }}
            >
              {formatMessageTime(item.timestamp)}
            </Text>
          </View>
        </View>
      );
    }

    const isActiveAudio = activeAudioId === item.id;
    const isPlayingThis = isActiveAudio && playerStatus.playing;
    const isBufferingThis = isActiveAudio && playerStatus.isBuffering;

    const totalSec =
      isActiveAudio && playerStatus.duration > 0
        ? playerStatus.duration
        : item.audioDuration || 0;
    const currentSec = isActiveAudio ? playerStatus.currentTime : 0;
    const progressPct =
      totalSec > 0 ? Math.min(100, (currentSec / totalSec) * 100) : 0;

    const reactionGroups = groupReactions(item.reactions);
    const myReaction = currentUser
      ? item.reactions?.[currentUser.uid]
      : undefined;

    return (
      <View
        className={`w-full flex-row my-1 px-4 ${
          isMe ? "justify-end" : "justify-start"
        }`}
      >
        {!isMe && (
          <View style={{ marginRight: 8, alignSelf: "flex-end" }}>
            <View
              style={{
                borderRadius: 999,
                borderWidth: 1.5,
                borderColor: "rgba(255,255,255,0.8)",
              }}
            >
              <FriendAvatar
                size={28}
                uri={friendImage}
                failed={avatarFailed}
                onError={() => setAvatarFailed(true)}
              />
            </View>
          </View>
        )}

        <View style={{ maxWidth: "75%" }}>
          {/* Bubble container na mine-measure para sa side reaction picker */}
          <View
            collapsable={false}
            ref={(el) => {
              if (el) {
                bubbleRefs.current[item.id] = el;
              } else {
                delete bubbleRefs.current[item.id];
              }
            }}
          >
            <Pressable
              onLongPress={() => openMessageActions(item)}
              delayLongPress={250}
            >
              <View
                className={`rounded-2xl px-4 py-2.5 ${
                  isMe ? "rounded-br-sm" : "rounded-bl-sm"
                }`}
                style={{
                  backgroundColor: isMe
                    ? "rgba(220,38,38,0.95)"
                    : "rgba(255,255,255,0.92)",
                  shadowColor: "#000",
                  shadowOpacity: 0.2,
                  shadowRadius: 4,
                  shadowOffset: { width: 0, height: 2 },
                  elevation: 2,
                }}
              >
                {/* Quoted Reply Preview */}
                {item.replyTo && (
                  <TouchableOpacity
                    activeOpacity={0.8}
                    onPress={() => scrollToMessageId(item.replyTo!.id)}
                    style={{
                      backgroundColor: isMe
                        ? "rgba(0,0,0,0.2)"
                        : "rgba(0,0,0,0.06)",
                      borderLeftWidth: 3,
                      borderLeftColor: isMe ? "#ffffff" : ACCENT,
                      borderRadius: 8,
                      paddingHorizontal: 10,
                      paddingVertical: 6,
                      marginBottom: 6,
                    }}
                  >
                    <Text
                      numberOfLines={1}
                      style={{
                        fontSize: 11,
                        fontWeight: "700",
                        color: isMe ? "rgba(255,255,255,0.95)" : ACCENT,
                      }}
                    >
                      {item.replyTo.senderName}
                    </Text>
                    <Text
                      numberOfLines={1}
                      style={{
                        fontSize: 12,
                        color: isMe ? "rgba(255,255,255,0.85)" : "#4b5563",
                      }}
                    >
                      {getMessagePreview(item.replyTo)}
                    </Text>
                  </TouchableOpacity>
                )}

                {item.image && (
                  <TouchableOpacity
                    activeOpacity={0.9}
                    onPress={() => setViewImage(item.image!)}
                    onLongPress={() => openMessageActions(item)}
                    style={{ marginBottom: item.text || item.audio ? 8 : 0 }}
                  >
                    <Image
                      source={{ uri: item.image }}
                      style={{
                        width: photoSize,
                        height: photoSize,
                        borderRadius: 12,
                        backgroundColor: "#e5e7eb",
                      }}
                      resizeMode="cover"
                      onError={() =>
                        console.warn("Unable to load chat image:", item.image)
                      }
                    />
                  </TouchableOpacity>
                )}

                {/* ── Location map card (kita ang buong mapa) ─────────── */}
                {item.location && (
                  <TouchableOpacity
                    activeOpacity={0.9}
                    onPress={() => setViewLocation(item.location!)}
                    onLongPress={() => openMessageActions(item)}
                  >
                    <View
                      style={{
                        width: mapW,
                        height: mapH,
                        borderRadius: 12,
                        overflow: "hidden",
                        backgroundColor: "#e5e7eb",
                      }}
                    >
                      {/* pointerEvents sa loob ng style para gumana sa web */}
                      <View style={{ flex: 1 }} pointerEvents="none">
                        <MapView
                          style={{ flex: 1 }}
                          initialRegion={regionFor(item.location, 0.004)}
                          scrollEnabled={false}
                          zoomEnabled={false}
                          rotateEnabled={false}
                          pitchEnabled={false}
                          toolbarEnabled={false}
                        >
                          <Marker coordinate={item.location} />
                        </MapView>
                      </View>
                      {/* Expand badge */}
                      <View
                        pointerEvents="none"
                        style={{
                          position: "absolute",
                          top: 8,
                          right: 8,
                          width: 28,
                          height: 28,
                          borderRadius: 14,
                          backgroundColor: "rgba(0,0,0,0.55)",
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <Ionicons name="expand" size={15} color="#ffffff" />
                      </View>
                    </View>
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        marginTop: 6,
                      }}
                    >
                      <Ionicons
                        name="location"
                        size={14}
                        color={isMe ? "#ffffff" : ACCENT}
                      />
                      <Text
                        style={{
                          fontSize: 12,
                          fontWeight: "600",
                          marginLeft: 4,
                          color: isMe ? "rgba(255,255,255,0.95)" : "#374151",
                        }}
                      >
                        {isMe ? "You shared" : "Shared"} a location · Tap to view
                      </Text>
                    </View>
                  </TouchableOpacity>
                )}

                {item.audio && (
                  <View
                    className="flex-row items-center py-0.5"
                    style={{ minWidth: 180 }}
                  >
                    <TouchableOpacity
                      onPress={() => handleTogglePlayAudio(item)}
                      onLongPress={() => openMessageActions(item)}
                      className={`w-9 h-9 rounded-full items-center justify-center mr-3 ${
                        isMe ? "bg-white/20" : "bg-red-100"
                      }`}
                    >
                      {isBufferingThis ? (
                        <ActivityIndicator
                          size="small"
                          color={isMe ? "#ffffff" : ACCENT}
                        />
                      ) : (
                        <Ionicons
                          name={isPlayingThis ? "pause" : "play"}
                          size={18}
                          color={isMe ? "#ffffff" : ACCENT}
                          style={{ marginLeft: isPlayingThis ? 0 : 2 }}
                        />
                      )}
                    </TouchableOpacity>

                    <View className="flex-1 mr-2">
                      <View
                        className={`h-1.5 rounded-full overflow-hidden ${
                          isMe ? "bg-white/30" : "bg-gray-300"
                        }`}
                      >
                        <View
                          style={{
                            width: `${progressPct}%`,
                            height: "100%",
                            backgroundColor: isMe ? "#ffffff" : ACCENT,
                            borderRadius: 999,
                          }}
                        />
                      </View>
                    </View>

                    <Text
                      className={`text-xs font-medium ${
                        isMe ? "text-white/90" : "text-gray-600"
                      }`}
                    >
                      {formatAudioTime(isPlayingThis ? currentSec : totalSec)}
                    </Text>
                  </View>
                )}

                {!!item.text && (
                  <Text
                    style={{
                      fontSize: 15,
                      lineHeight: 21,
                      color: isMe ? "#ffffff" : "#111827",
                    }}
                  >
                    {item.text}
                  </Text>
                )}
              </View>
            </Pressable>
          </View>

          {/* ── Reactions sa ilalim ng bubble ─────────────────────────── */}
          {reactionGroups.length > 0 && (
            <View
              style={{
                flexDirection: "row",
                flexWrap: "wrap",
                justifyContent: isMe ? "flex-end" : "flex-start",
                marginTop: -6,
                paddingHorizontal: 6,
              }}
            >
              {reactionGroups.map(([emoji, count]) => {
                const mine = myReaction === emoji;
                return (
                  <TouchableOpacity
                    key={emoji}
                    onPress={() => handleReact(item, emoji)}
                    activeOpacity={0.8}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      backgroundColor: mine ? "#fee2e2" : "#ffffff",
                      borderWidth: 1.5,
                      borderColor: mine ? ACCENT : "#e5e7eb",
                      borderRadius: 999,
                      paddingHorizontal: 7,
                      paddingVertical: 2,
                      marginRight: 4,
                      marginBottom: 2,
                    }}
                  >
                    <Text style={{ fontSize: 13 }}>{emoji}</Text>
                    {count > 1 && (
                      <Text
                        style={{
                          fontSize: 11,
                          fontWeight: "600",
                          color: "#374151",
                          marginLeft: 3,
                        }}
                      >
                        {count}
                      </Text>
                    )}
                  </TouchableOpacity>
                );
              })}
            </View>
          )}

          <Text
            className={`text-[10px] mt-0.5 ${
              isMe ? "text-right" : "text-left"
            }`}
            style={{
              color: "rgba(255,255,255,0.85)",
              textShadowColor: "rgba(0,0,0,0.6)",
              textShadowRadius: 3,
            }}
          >
            {formatMessageTime(item.timestamp)}
          </Text>
        </View>
      </View>
    );
  };

  const targetMyReaction =
    reactionTarget && currentUser
      ? reactionTarget.reactions?.[currentUser.uid]
      : undefined;
  const targetIsMe =
    !!reactionTarget && currentUser?.uid === reactionTarget.senderId;
  const targetIsPinned =
    !!reactionTarget && pinnedMessage?.id === reactionTarget.id;

  // ── Location request flags ──────────────────────────────────────────────
  const incomingRequest =
    !!locationRequest &&
    !!currentUser &&
    locationRequest.toUid === currentUser.uid &&
    locationRequest.status === "pending";
  const outgoingPending =
    !!locationRequest &&
    !!currentUser &&
    locationRequest.fromUid === currentUser.uid &&
    locationRequest.status === "pending";

  // ── Compute position ng reaction bar para katabi/itaas lang ng message ──
  const PILL_WIDTH = 300;
  const PILL_HEIGHT = 56;
  const BOTTOM_NAV_RESERVED = Math.max(insets.bottom, 14) + 92;

  let reactionPillLeft = (screenW - PILL_WIDTH) / 2;
  let reactionPillTop = screenH * 0.42;

  if (reactionAnchor && reactionTarget) {
    reactionPillLeft = targetIsMe
      ? reactionAnchor.x + reactionAnchor.width - PILL_WIDTH
      : reactionAnchor.x;
    reactionPillLeft = Math.max(
      12,
      Math.min(screenW - PILL_WIDTH - 12, reactionPillLeft)
    );

    const preferAbove = reactionAnchor.y - PILL_HEIGHT - 10;
    const preferBelow = reactionAnchor.y + reactionAnchor.height + 10;
    const minTop = insets.top + 12;
    const maxTop = screenH - BOTTOM_NAV_RESERVED - PILL_HEIGHT - 12;

    if (preferAbove >= minTop) {
      reactionPillTop = Math.min(preferAbove, maxTop);
    } else {
      reactionPillTop = Math.max(minTop, Math.min(preferBelow, maxTop));
    }
  }

  // Common style ng mga bottom sheet (nakagitna at may max width sa website)
  const sheetWrapStyle = {
    position: "absolute" as const,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: "center" as const,
  };

  return (
    // Buong screen/browser window ay may theme wallpaper galing sa assets/Theme
    <ImageBackground
      source={THEMES[themeIndex]}
      resizeMode="cover"
      style={{
        flex: 1,
        width: "100%",
        height: "100%",
        backgroundColor: "#111827",
      }}
      imageStyle={{ width: "100%", height: "100%" }}
    >
      <StatusBar barStyle="light-content" />
      {/* Dark overlay para readable ang text kahit anong picture */}
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: isWide ? "rgba(0,0,0,0.38)" : OVERLAY,
        }}
      />

      {/* Top lang ang safe area dito; yung bottom inset ay hinahawakan natin sa input area */}
      <SafeAreaView
        style={{ flex: 1, backgroundColor: "transparent" }}
        edges={["top"]}
      >
        {/* Chat column: full width sa mobile, centered card sa website */}
        <View
          style={{
            flex: 1,
            width: "100%",
            maxWidth: MAX_COLUMN_W,
            alignSelf: "center",
            ...(isWide
              ? {
                  borderLeftWidth: 1,
                  borderRightWidth: 1,
                  borderColor: "rgba(255,255,255,0.15)",
                  backgroundColor: "rgba(0,0,0,0.12)",
                }
              : null),
          }}
        >
          <KeyboardAvoidingView
            style={{ flex: 1 }}
            behavior={Platform.OS === "ios" ? "padding" : "height"}
            keyboardVerticalOffset={0}
          >
            {/* ── HEADER (floating box, bilog ang lahat ng corners) ───── */}
            <View
              style={{ paddingHorizontal: 12, paddingTop: 8, paddingBottom: 4 }}
            >
              <View
                className="flex-row items-center px-3 py-2.5"
                style={{
                  backgroundColor: GLASS_DARK,
                  borderRadius: 32,
                  borderWidth: 1,
                  borderColor: "rgba(255,255,255,0.22)",
                  shadowColor: "#000",
                  shadowOpacity: 0.3,
                  shadowRadius: 8,
                  shadowOffset: { width: 0, height: 4 },
                  elevation: 6,
                }}
              >
                <TouchableOpacity
                  onPress={() => router.back()}
                  className="w-10 h-10 rounded-full items-center justify-center mr-2"
                  style={{ backgroundColor: "rgba(255,255,255,0.18)" }}
                >
                  <Ionicons name="chevron-back" size={24} color="#ffffff" />
                </TouchableOpacity>

                <View className="relative">
                  <View
                    style={{
                      borderRadius: 999,
                      borderWidth: 2,
                      borderColor: ACCENT,
                    }}
                  >
                    <FriendAvatar
                      size={40}
                      uri={friendImage}
                      failed={avatarFailed}
                      onError={() => setAvatarFailed(true)}
                    />
                  </View>
                 <View
  className="absolute bottom-0 right-0 w-3 h-3 rounded-full border-2 border-white"
  style={{ backgroundColor: presence.color }}
/></View>

                <View className="ml-3 flex-1">
                  <Text
                    className="text-base font-bold text-white"
                    numberOfLines={1}
                  >
                    {friendName || "Chat"}
                  </Text>
                  <Text
  className="text-xs"
  numberOfLines={1}
  style={{ color: "rgba(255,255,255,0.75)" }}
>
  {presence.label}
</Text>
                </View>

                {/* Request Location button */}
                <TouchableOpacity
                  onPress={handleRequestLocationPress}
                  className="w-10 h-10 rounded-full items-center justify-center mr-2"
                  style={{
                    backgroundColor: outgoingPending
                      ? ACCENT
                      : "rgba(255,255,255,0.18)",
                  }}
                >
                  <Ionicons name="location" size={22} color="#ffffff" />
                </TouchableOpacity>

                {/* Theme button */}
                <TouchableOpacity
                  onPress={() => setShowThemePicker((v) => !v)}
                  className="w-10 h-10 rounded-full items-center justify-center"
                  style={{
                    backgroundColor: showThemePicker
                      ? ACCENT
                      : "rgba(255,255,255,0.18)",
                  }}
                >
                  <Ionicons name="color-palette" size={22} color="#ffffff" />
                </TouchableOpacity>
              </View>

              {/* ── WAITING FOR LOCATION BANNER (ako ang nag-request) ─── */}
              {outgoingPending && (
                <View
                  style={{
                    marginTop: 6,
                    backgroundColor: GLASS_DARK,
                    borderRadius: 16,
                    borderWidth: 1,
                    borderColor: "rgba(255,255,255,0.2)",
                    paddingHorizontal: 12,
                    paddingVertical: 8,
                    flexDirection: "row",
                    alignItems: "center",
                  }}
                >
                  <ActivityIndicator
                    size="small"
                    color="#fca5a5"
                    style={{ marginRight: 8 }}
                  />
                  <Text
                    numberOfLines={1}
                    style={{ flex: 1, fontSize: 13, color: "#ffffff" }}
                  >
                    Waiting for {friendName || "friend"} to share location...
                  </Text>
                  <TouchableOpacity
                    onPress={handleCancelMyRequest}
                    style={{ padding: 4, marginLeft: 8 }}
                  >
                    <Ionicons
                      name="close"
                      size={18}
                      color="rgba(255,255,255,0.8)"
                    />
                  </TouchableOpacity>
                </View>
              )}

              {/* ── PINNED MESSAGE BANNER ─────────────────────────────── */}
              {pinnedMessage && (
                <View
                  style={{
                    marginTop: 6,
                    backgroundColor: GLASS_DARK,
                    borderRadius: 16,
                    borderWidth: 1,
                    borderColor: "rgba(255,255,255,0.2)",
                    paddingHorizontal: 12,
                    paddingVertical: 8,
                    flexDirection: "row",
                    alignItems: "center",
                  }}
                >
                  <Ionicons
                    name="pin"
                    size={16}
                    color="#fca5a5"
                    style={{ marginRight: 8 }}
                  />
                  <TouchableOpacity
                    onPress={() => scrollToMessageId(pinnedMessage.id)}
                    style={{ flex: 1 }}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={{
                        fontSize: 11,
                        fontWeight: "700",
                        color: "#fca5a5",
                      }}
                    >
                      Pinned • {pinnedMessage.senderName}
                    </Text>
                    <Text
                      numberOfLines={1}
                      style={{ fontSize: 13, color: "#ffffff" }}
                    >
                      {getMessagePreview(pinnedMessage)}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={handleUnpinBanner}
                    style={{ padding: 4, marginLeft: 8 }}
                  >
                    <Ionicons
                      name="close"
                      size={18}
                      color="rgba(255,255,255,0.8)"
                    />
                  </TouchableOpacity>
                </View>
              )}

              {/* ── SHARED THEME CHANGE NOTICE ─────────────────────────── */}
              {sharedTheme?.changedByName ? (
                <View
                  style={{
                    marginTop: 6,
                    backgroundColor: "rgba(0,0,0,0.48)",
                    borderRadius: 14,
                    borderWidth: 1,
                    borderColor: "rgba(255,255,255,0.18)",
                    paddingHorizontal: 12,
                    paddingVertical: 8,
                    flexDirection: "row",
                    alignItems: "center",
                  }}
                >
                  <Ionicons
                    name="color-palette"
                    size={15}
                    color="#fca5a5"
                    style={{ marginRight: 8 }}
                  />
                  <Text
                    numberOfLines={2}
                    style={{
                      flex: 1,
                      color: "rgba(255,255,255,0.95)",
                      fontSize: 12,
                    }}
                  >
                    {sharedTheme.changedByName} changed the chat theme
                  </Text>
                </View>
              ) : null}
            </View>

            {/* ── MESSAGES LIST ────────────────────────────────────────── */}
            <View style={{ flex: 1 }}>
              {loading ? (
                <View className="flex-1 justify-center items-center">
                  <ActivityIndicator size="large" color="#ffffff" />
                </View>
              ) : (
                <FlatList
                  ref={flatListRef}
                  data={messages}
                  keyExtractor={(item) => item.id}
                  renderItem={renderMessage}
                  inverted
                  keyboardShouldPersistTaps="handled"
                  keyboardDismissMode={
                    Platform.OS === "ios" ? "interactive" : "on-drag"
                  }
                  contentContainerStyle={{ paddingVertical: 16 }}
                  showsVerticalScrollIndicator={false}
                  onScrollToIndexFailed={() => {}}
                />
              )}

              {/* Subtle toast feedback */}
              {toastText && (
                <View
                  pointerEvents="none"
                  style={{
                    position: "absolute",
                    bottom: 12,
                    alignSelf: "center",
                    backgroundColor: "rgba(17,24,39,0.9)",
                    paddingHorizontal: 16,
                    paddingVertical: 8,
                    borderRadius: 999,
                  }}
                >
                  <Text
                    style={{ color: "#ffffff", fontSize: 13, fontWeight: "600" }}
                  >
                    {toastText}
                  </Text>
                </View>
              )}
            </View>

            {/* ── THEME PICKER STRIP ───────────────────────────────────── */}
            {showThemePicker && (
              <View
                style={{
                  backgroundColor: GLASS_DARK,
                  borderTopWidth: 1,
                  borderTopColor: "rgba(255,255,255,0.15)",
                  paddingVertical: 10,
                }}
              >
                <Text
                  className="text-xs font-semibold px-4 mb-2"
                  style={{ color: "rgba(255,255,255,0.85)" }}
                >
                  Chat Theme
                </Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{
                    paddingHorizontal: 12,
                    // sa website, nakagitna ang mga theme kapag kasya lahat
                    flexGrow: 1,
                    justifyContent: isWide ? "center" : "flex-start",
                  }}
                >
                  {THEMES.map((img, i) => {
                    const selected = i === themeIndex;
                    return (
                      <TouchableOpacity
                        key={i}
                        onPress={() => handleSelectTheme(i)}
                        activeOpacity={0.8}
                        style={{
                          marginRight: i === THEMES.length - 1 ? 0 : 10,
                          borderRadius: 14,
                          borderWidth: 2.5,
                          borderColor: selected ? ACCENT : "transparent",
                          padding: 2,
                        }}
                      >
                        <Image
                          source={img}
                          style={{
                            width: thumbW,
                            height: thumbH,
                            borderRadius: 10,
                          }}
                          resizeMode="cover"
                        />
                        {selected && (
                          <View
                            style={{
                              position: "absolute",
                              bottom: 6,
                              right: 6,
                              width: 20,
                              height: 20,
                              borderRadius: 10,
                              backgroundColor: ACCENT,
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                          >
                            <Ionicons name="checkmark" size={14} color="#fff" />
                          </View>
                        )}
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              </View>
            )}

            {/* ── REPLY PREVIEW BAR ────────────────────────────────────── */}
            {replyingTo && (
              <View
                style={{
                  backgroundColor: GLASS_DARK,
                  borderTopWidth: 1,
                  borderTopColor: "rgba(255,255,255,0.15)",
                  paddingHorizontal: 14,
                  paddingVertical: 8,
                  flexDirection: "row",
                  alignItems: "center",
                }}
              >
                <View
                  style={{
                    width: 3,
                    height: 32,
                    backgroundColor: ACCENT,
                    borderRadius: 2,
                    marginRight: 10,
                  }}
                />
                <View style={{ flex: 1 }}>
                  <Text
                    numberOfLines={1}
                    style={{
                      fontSize: 12,
                      fontWeight: "700",
                      color: "#fca5a5",
                    }}
                  >
                    Replying to {replyingTo.senderName}
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={{ fontSize: 13, color: "rgba(255,255,255,0.9)" }}
                  >
                    {getMessagePreview(replyingTo)}
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={() => setReplyingTo(null)}
                  style={{ padding: 6 }}
                >
                  <Ionicons
                    name="close-circle"
                    size={20}
                    color="rgba(255,255,255,0.8)"
                  />
                </TouchableOpacity>
              </View>
            )}

            {/* ── INPUT AREA ───────────────────────────────────────────── */}
            <View
              style={{
                flexDirection: "row",
                alignItems: "flex-end",
                paddingHorizontal: 12,
                paddingTop: 8,
                backgroundColor: GLASS_DARK,
                borderTopWidth: 1,
                borderTopColor: "rgba(255,255,255,0.15)",
                paddingBottom: keyboardVisible
                  ? 8
                  : Math.max(insets.bottom, 8),
              }}
            >
              {isRecording ? (
                <View
                  style={{
                    flex: 1,
                    minHeight: CONTROL_H,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    backgroundColor: "#fef2f2",
                    borderWidth: 1,
                    borderColor: "#fecaca",
                    borderRadius: CONTROL_H / 2,
                    paddingHorizontal: 8,
                  }}
                >
                  <TouchableOpacity
                    onPress={handleCancelRecording}
                    style={{
                      width: 34,
                      height: 34,
                      borderRadius: 17,
                      backgroundColor: "#ffffff",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Ionicons name="trash-outline" size={20} color="#6b7280" />
                  </TouchableOpacity>

                  <View style={{ flexDirection: "row", alignItems: "center" }}>
                    <View
                      style={{
                        width: 10,
                        height: 10,
                        borderRadius: 5,
                        backgroundColor: "#dc2626",
                        marginRight: 8,
                      }}
                    />
                    <Text
                      style={{
                        fontSize: 14,
                        fontWeight: "600",
                        color: "#dc2626",
                        marginRight: 8,
                      }}
                    >
                      Recording
                    </Text>
                    <Text style={{ fontSize: 14, color: "#374151" }}>
                      {formatAudioTime(
                        Math.floor((recorderState.durationMillis || 0) / 1000)
                      )}
                    </Text>
                  </View>

                  <TouchableOpacity
                    onPress={handleStopAndSendRecording}
                    style={{
                      width: 34,
                      height: 34,
                      borderRadius: 17,
                      backgroundColor: "#dc2626",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Ionicons name="send" size={17} color="#ffffff" />
                  </TouchableOpacity>
                </View>
              ) : uploadingVoice ? (
                <View
                  style={{
                    flex: 1,
                    minHeight: CONTROL_H,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: "rgba(255,255,255,0.9)",
                    borderRadius: CONTROL_H / 2,
                    paddingHorizontal: 16,
                  }}
                >
                  <ActivityIndicator size="small" color={ACCENT} />
                  <Text
                    style={{
                      marginLeft: 8,
                      fontSize: 14,
                      fontWeight: "500",
                      color: "#4b5563",
                    }}
                  >
                    Sending voice message...
                  </Text>
                </View>
              ) : (
                <>
                  {/* Image button — parehong taas ng text box */}
                  <TouchableOpacity
                    onPress={handlePickImage}
                    style={{
                      width: CONTROL_H,
                      height: CONTROL_H,
                      alignItems: "center",
                      justifyContent: "center",
                      marginRight: 4,
                    }}
                  >
                    <Ionicons name="image" size={26} color="#ffffff" />
                  </TouchableOpacity>

                  {/* Text box: nakagitna ang text, pantay ang taas/baba */}
                  <View
                    style={{
                      flex: 1,
                      minHeight: CONTROL_H,
                      justifyContent: "center",
                      borderRadius: CONTROL_H / 2,
                      paddingHorizontal: 18,
                      paddingVertical: 12,
                      backgroundColor: "rgba(255,255,255,0.92)",
                    }}
                  >
                    <TextInput
                      ref={inputRef}
                      placeholder="Message..."
                      placeholderTextColor="#9ca3af"
                      value={inputText}
                      onChangeText={setInputText}
                      onKeyPress={handleKeyPress}
                      multiline
                      style={[
                        {
                          fontSize: 16,
                          lineHeight: 20,
                          maxHeight: 100,
                          color: "#1f2937",
                          paddingTop: 0,
                          paddingBottom: 0,
                          paddingHorizontal: 0,
                          margin: 0,
                          textAlignVertical: "center",
                        },
                        IS_WEB ? ({ outlineStyle: "none" } as any) : null,
                      ]}
                      onFocus={() =>
                        setTimeout(
                          () =>
                            flatListRef.current?.scrollToOffset({
                              offset: 0,
                              animated: true,
                            }),
                          100
                        )
                      }
                    />
                  </View>

                  {inputText.trim().length > 0 ? (
                    <TouchableOpacity
                      onPress={() => handleSend().catch(() => {})}
                      style={{
                        marginLeft: 8,
                        width: CONTROL_H,
                        height: CONTROL_H,
                        borderRadius: CONTROL_H / 2,
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: ACCENT,
                      }}
                    >
                      <Ionicons name="send" size={20} color="#ffffff" />
                    </TouchableOpacity>
                  ) : (
                    <TouchableOpacity
                      onPress={handleStartRecording}
                      style={{
                        marginLeft: 8,
                        width: CONTROL_H,
                        height: CONTROL_H,
                        borderRadius: CONTROL_H / 2,
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: ACCENT,
                      }}
                    >
                      <Ionicons name="mic" size={22} color="#ffffff" />
                    </TouchableOpacity>
                  )}
                </>
              )}
            </View>
          </KeyboardAvoidingView>
        </View>
      </SafeAreaView>

      {/* ── INCOMING LOCATION REQUEST MODAL (sa kausap) ────────────────── */}
      <Modal
        visible={incomingRequest && !shareVisible}
        transparent
        animationType="fade"
        onRequestClose={handleDeclineLocation}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: "rgba(0,0,0,0.55)",
            justifyContent: "center",
            alignItems: "center",
            paddingHorizontal: 28,
          }}
        >
          <View
            style={{
              width: "100%",
              maxWidth: 420,
              backgroundColor: "#ffffff",
              borderRadius: 28,
              paddingTop: 28,
              paddingBottom: 20,
              paddingHorizontal: 20,
              alignItems: "center",
              shadowColor: "#000",
              shadowOpacity: 0.3,
              shadowRadius: 12,
              shadowOffset: { width: 0, height: 6 },
              elevation: 12,
            }}
          >
            <View
              style={{
                borderRadius: 999,
                borderWidth: 3,
                borderColor: ACCENT,
                padding: 2,
                marginBottom: 14,
              }}
            >
              <FriendAvatar
                size={84}
                uri={locationRequest?.fromImage || friendImage}
                failed={requesterAvatarFailed}
                onError={() => setRequesterAvatarFailed(true)}
              />
            </View>

            <Text
              numberOfLines={1}
              style={{ fontSize: 20, fontWeight: "800", color: "#111827" }}
            >
              {locationRequest?.fromName || friendName || "Someone"}
            </Text>

            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                marginTop: 6,
                marginBottom: 6,
              }}
            >
              <Ionicons name="location" size={16} color={ACCENT} />
              <Text
                style={{
                  fontSize: 14,
                  color: "#4b5563",
                  marginLeft: 4,
                  fontWeight: "600",
                }}
              >
                is requesting your location
              </Text>
            </View>

            <Text
              style={{
                fontSize: 12,
                color: "#9ca3af",
                textAlign: "center",
                marginBottom: 20,
              }}
            >
              Makikita mo muna ang mapa bago mo i-send.
            </Text>

            <View style={{ flexDirection: "row", width: "100%" }}>
              <TouchableOpacity
                onPress={handleDeclineLocation}
                activeOpacity={0.8}
                style={{
                  flex: 1,
                  paddingVertical: 14,
                  borderRadius: 16,
                  backgroundColor: "#f3f4f6",
                  alignItems: "center",
                  marginRight: 8,
                }}
              >
                <Text
                  style={{ fontSize: 15, fontWeight: "700", color: "#374151" }}
                >
                  No
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleAcceptLocation}
                activeOpacity={0.8}
                style={{
                  flex: 1,
                  paddingVertical: 14,
                  borderRadius: 16,
                  backgroundColor: ACCENT,
                  alignItems: "center",
                  marginLeft: 8,
                }}
              >
                <Text
                  style={{ fontSize: 15, fontWeight: "700", color: "#ffffff" }}
                >
                  Yes
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ── SHARE LOCATION MAP MODAL (pin + Send button) ────────────────── */}
      <Modal
        visible={shareVisible}
        animationType="slide"
        onRequestClose={handleCloseShare}
      >
        <View style={{ flex: 1, backgroundColor: "#111827" }}>
          {myCoords ? (
            <MapView
              style={{ flex: 1 }}
              initialRegion={regionFor(myCoords, 0.005)}
              showsUserLocation
            >
              <Marker coordinate={myCoords} title="You are here" />
            </MapView>
          ) : (
            <View
              style={{
                flex: 1,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <ActivityIndicator size="large" color="#ffffff" />
              <Text style={{ color: "#ffffff", marginTop: 12, fontSize: 14 }}>
                {fetchingLocation
                  ? "Getting your location..."
                  : "Preparing map..."}
              </Text>
            </View>
          )}

          {/* Top bar */}
          <View
            pointerEvents="box-none"
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              paddingTop: Math.max(insets.top, 12) + 4,
              paddingHorizontal: 14,
              flexDirection: "row",
              alignItems: "center",
            }}
          >
            <TouchableOpacity
              onPress={handleCloseShare}
              style={{
                width: 42,
                height: 42,
                borderRadius: 21,
                backgroundColor: "rgba(0,0,0,0.6)",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Ionicons name="close" size={24} color="#ffffff" />
            </TouchableOpacity>
            <View
              style={{
                marginLeft: 10,
                backgroundColor: "rgba(0,0,0,0.6)",
                paddingHorizontal: 14,
                paddingVertical: 9,
                borderRadius: 999,
              }}
            >
              <Text style={{ color: "#ffffff", fontSize: 13, fontWeight: "700" }}>
                Share your location
              </Text>
            </View>
          </View>

          {/* Bottom Send bar */}
          <View pointerEvents="box-none" style={sheetWrapStyle}>
            <View
              style={{
                width: "100%",
                maxWidth: MAX_SHEET_W,
                backgroundColor: "#ffffff",
                borderTopLeftRadius: 24,
                borderTopRightRadius: 24,
                paddingTop: 16,
                paddingHorizontal: 18,
                paddingBottom: Math.max(insets.bottom, 16),
                shadowColor: "#000",
                shadowOpacity: 0.25,
                shadowRadius: 12,
                shadowOffset: { width: 0, height: -4 },
                elevation: 14,
              }}
            >
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  marginBottom: 14,
                }}
              >
                <Ionicons name="location" size={20} color={ACCENT} />
                <Text
                  numberOfLines={1}
                  style={{
                    flex: 1,
                    marginLeft: 8,
                    fontSize: 14,
                    fontWeight: "600",
                    color: "#111827",
                  }}
                >
                  Ipapadala kay{" "}
                  {locationRequest?.fromName || friendName || "friend"}
                </Text>
              </View>

              <TouchableOpacity
                onPress={handleSendLocation}
                disabled={!myCoords || sendingLocation}
                activeOpacity={0.85}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  paddingVertical: 15,
                  borderRadius: 16,
                  backgroundColor: ACCENT,
                  opacity: !myCoords || sendingLocation ? 0.5 : 1,
                }}
              >
                {sendingLocation ? (
                  <ActivityIndicator size="small" color="#ffffff" />
                ) : (
                  <>
                    <Ionicons name="send" size={18} color="#ffffff" />
                    <Text
                      style={{
                        color: "#ffffff",
                        fontSize: 16,
                        fontWeight: "800",
                        marginLeft: 8,
                      }}
                    >
                      Send
                    </Text>
                  </>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ── VIEW SENT / RECEIVED IMAGE (full-screen) ─────────────────────── */}
      <Modal
        visible={!!viewImage}
        transparent={false}
        animationType="fade"
        onRequestClose={() => setViewImage(null)}
        statusBarTranslucent
      >
        <View
          style={{
            flex: 1,
            backgroundColor: "#000000",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {viewImage ? (
            <Image
              source={{ uri: viewImage }}
              style={{ width: "100%", height: "100%" }}
              resizeMode="contain"
            />
          ) : null}

          <TouchableOpacity
            onPress={() => setViewImage(null)}
            activeOpacity={0.8}
            style={{
              position: "absolute",
              top: Math.max(insets.top, 14) + 8,
              left: 16,
              width: 44,
              height: 44,
              borderRadius: 22,
              backgroundColor: "rgba(0,0,0,0.65)",
              alignItems: "center",
              justifyContent: "center",
              zIndex: 10,
            }}
          >
            <Ionicons name="close" size={26} color="#ffffff" />
          </TouchableOpacity>
        </View>
      </Modal>

      {/* ── VIEW SENT LOCATION (full map) ───────────────────────────────── */}
      <Modal
        visible={!!viewLocation}
        animationType="slide"
        onRequestClose={() => setViewLocation(null)}
      >
        <View style={{ flex: 1, backgroundColor: "#111827" }}>
          {viewLocation && (
            <MapView
              style={{ flex: 1 }}
              initialRegion={regionFor(viewLocation, 0.005)}
            >
              <Marker coordinate={viewLocation} />
            </MapView>
          )}

          <View
            pointerEvents="box-none"
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              paddingTop: Math.max(insets.top, 12) + 4,
              paddingHorizontal: 14,
              flexDirection: "row",
              alignItems: "center",
            }}
          >
            <TouchableOpacity
              onPress={() => setViewLocation(null)}
              style={{
                width: 42,
                height: 42,
                borderRadius: 21,
                backgroundColor: "rgba(0,0,0,0.6)",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Ionicons name="close" size={24} color="#ffffff" />
            </TouchableOpacity>
          </View>

          <View pointerEvents="box-none" style={sheetWrapStyle}>
            <View
              style={{
                width: "100%",
                maxWidth: MAX_SHEET_W,
                backgroundColor: "#ffffff",
                borderTopLeftRadius: 24,
                borderTopRightRadius: 24,
                paddingTop: 16,
                paddingHorizontal: 18,
                paddingBottom: Math.max(insets.bottom, 16),
              }}
            >
              <TouchableOpacity
                onPress={() => {
                  if (viewLocation) {
                    Linking.openURL(mapsLink(viewLocation)).catch(() =>
                      notify("Error", "Hindi mabuksan ang Maps.")
                    );
                  }
                }}
                activeOpacity={0.85}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  paddingVertical: 15,
                  borderRadius: 16,
                  backgroundColor: ACCENT,
                }}
              >
                <Ionicons name="navigate" size={18} color="#ffffff" />
                <Text
                  style={{
                    color: "#ffffff",
                    fontSize: 16,
                    fontWeight: "800",
                    marginLeft: 8,
                  }}
                >
                  Open in Maps
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ── LONG PRESS OVERLAY: REACTIONS SA KATABI + BOTTOM ACTION NAV ─── */}
      <Modal
        visible={!!reactionTarget}
        transparent
        animationType="fade"
        onRequestClose={closeActionModal}
      >
        <Pressable
          onPress={closeActionModal}
          style={{
            flex: 1,
            backgroundColor: "rgba(0,0,0,0.45)",
          }}
        >
          {/* Floating preview ng message sa eksaktong pwesto (kapag may anchor) */}
          {reactionTarget && reactionAnchor && (
            <View
              pointerEvents="none"
              style={{
                position: "absolute",
                left: reactionAnchor.x,
                top: reactionAnchor.y,
                width: reactionAnchor.width,
                borderRadius: 16,
                paddingHorizontal: 16,
                paddingVertical: 10,
                backgroundColor: targetIsMe
                  ? "rgba(220,38,38,0.98)"
                  : "rgba(255,255,255,0.98)",
                shadowColor: "#000",
                shadowOpacity: 0.35,
                shadowRadius: 8,
                shadowOffset: { width: 0, height: 3 },
                elevation: 8,
              }}
            >
              <Text
                numberOfLines={4}
                style={{
                  fontSize: 15,
                  lineHeight: 21,
                  color: targetIsMe ? "#ffffff" : "#111827",
                }}
              >
                {getMessagePreview(reactionTarget)}
              </Text>
            </View>
          )}

          {/* Emoji Reaction Bar — katabi/itaas lang ng pinindot na message */}
          <View
            onStartShouldSetResponder={() => true}
            style={{
              position: "absolute",
              left: reactionPillLeft,
              top: reactionPillTop,
              width: PILL_WIDTH,
              height: PILL_HEIGHT,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              backgroundColor: "#ffffff",
              borderRadius: 999,
              paddingHorizontal: 8,
              shadowColor: "#000",
              shadowOpacity: 0.3,
              shadowRadius: 10,
              shadowOffset: { width: 0, height: 4 },
              elevation: 10,
            }}
          >
            {REACTION_EMOJIS.map((emoji) => {
              const selected = targetMyReaction === emoji;
              return (
                <TouchableOpacity
                  key={emoji}
                  onPress={() => handlePickReaction(emoji)}
                  activeOpacity={0.7}
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 22,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: selected ? "#fee2e2" : "transparent",
                    borderWidth: selected ? 1.5 : 0,
                    borderColor: ACCENT,
                  }}
                >
                  <Text style={{ fontSize: 24 }}>{emoji}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Bottom Nav Bar: Reply, Copy, Pin, Delete Message */}
          <View pointerEvents="box-none" style={sheetWrapStyle}>
            <Pressable
              onPress={() => {}}
              style={{
                width: "100%",
                maxWidth: MAX_SHEET_W,
                backgroundColor: "#ffffff",
                borderTopLeftRadius: 22,
                borderTopRightRadius: 22,
                paddingTop: 14,
                paddingHorizontal: 12,
                paddingBottom: Math.max(insets.bottom, 14),
                flexDirection: "row",
                justifyContent: "space-around",
                alignItems: "center",
                shadowColor: "#000",
                shadowOpacity: 0.25,
                shadowRadius: 12,
                shadowOffset: { width: 0, height: -4 },
                elevation: 14,
              }}
            >
              {/* Reply */}
              <TouchableOpacity
                onPress={handleReplyAction}
                activeOpacity={0.7}
                style={{
                  alignItems: "center",
                  paddingHorizontal: 12,
                  paddingVertical: 4,
                }}
              >
                <Ionicons name="arrow-undo-outline" size={24} color="#111827" />
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: "600",
                    color: "#111827",
                    marginTop: 4,
                  }}
                >
                  Reply
                </Text>
              </TouchableOpacity>

              {/* Copy */}
              <TouchableOpacity
                onPress={handleCopyAction}
                activeOpacity={0.7}
                style={{
                  alignItems: "center",
                  paddingHorizontal: 12,
                  paddingVertical: 4,
                }}
              >
                <Ionicons name="copy-outline" size={24} color="#111827" />
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: "600",
                    color: "#111827",
                    marginTop: 4,
                  }}
                >
                  Copy
                </Text>
              </TouchableOpacity>

              {/* Pin / Unpin */}
              <TouchableOpacity
                onPress={handlePinAction}
                activeOpacity={0.7}
                style={{
                  alignItems: "center",
                  paddingHorizontal: 12,
                  paddingVertical: 4,
                }}
              >
                <Ionicons
                  name={targetIsPinned ? "pin" : "pin-outline"}
                  size={24}
                  color={targetIsPinned ? ACCENT : "#111827"}
                />
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: "600",
                    color: targetIsPinned ? ACCENT : "#111827",
                    marginTop: 4,
                  }}
                >
                  {targetIsPinned ? "Unpin" : "Pin"}
                </Text>
              </TouchableOpacity>

              {/* Delete / Unsend */}
              <TouchableOpacity
                onPress={handleDeleteAction}
                activeOpacity={0.7}
                style={{
                  alignItems: "center",
                  paddingHorizontal: 12,
                  paddingVertical: 4,
                  opacity: targetIsMe ? 1 : 0.45,
                }}
              >
                <Ionicons name="trash-outline" size={24} color={ACCENT} />
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: "600",
                    color: ACCENT,
                    marginTop: 4,
                  }}
                >
                  Delete
                </Text>
              </TouchableOpacity>
            </Pressable>
          </View>
        </Pressable>
      </Modal>
    </ImageBackground>
  );
}

export default function ChatPage() {
  const isClient = useIsClient();

  if (Platform.OS === "web" && !isClient) {
    return (
      <SafeAreaView
        style={{
          flex: 1,
          backgroundColor: "#111827",
          justifyContent: "center",
          alignItems: "center",
        }}
      >
        <ActivityIndicator size="large" color="#ffffff" />
      </SafeAreaView>
    );
  }

  return <ChatPageContent />;
}