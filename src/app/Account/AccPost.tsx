import React, { useEffect, useState, useRef, useCallback } from "react";
import {
  View,
  Text,
  ScrollView,
  Image,
  TouchableOpacity,
  ActivityIndicator,
  Modal,
  TextInput,
  Alert,
  Switch,
  Animated,
  Dimensions,
  Pressable,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import { createAudioPlayer, setAudioModeAsync, AudioPlayer } from "expo-audio";
import { auth, database } from "../../firebase/firebase";
import { ref, get, update, push, set, serverTimestamp, remove, onValue } from "firebase/database";
import { router, useFocusEffect } from "expo-router";

type ReactionType = "like" | "love" | "haha" | "wow" | "sad" | "angry";

type ReactionData = {
  type: ReactionType;
  userName: string;
};

type CommentItem = {
  id: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: number;
};

type SharedPostInfo = {
  id: string;
  text?: string;
  images?: string[];
  userName?: string;
  userImage?: string;
  mentions?: { uid: string; name: string }[];
  createdAt?: number;
};

type PostItem = {
  id: string;
  text?: string;
  images?: string[];
  createdAt?: number;
  likes?: { [userId: string]: ReactionData | string };
  comments?: { [commentId: string]: CommentItem };
  mentions?: { uid: string; name: string }[];
  isShared?: boolean;
  sharedPost?: SharedPostInfo;
};

const POST_IMAGE_SLOTS = 6;
const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get("window");

const REACTIONS: { id: ReactionType; emoji: string; label: string; color: string }[] = [
  { id: "like", emoji: "👍", label: "Like", color: "#2563eb" },
  { id: "love", emoji: "❤️", label: "Love", color: "#dc2626" },
  { id: "haha", emoji: "😆", label: "Haha", color: "#f59e0b" },
  { id: "wow", emoji: "😮", label: "Wow", color: "#f59e0b" },
  { id: "sad", emoji: "😢", label: "Sad", color: "#3b82f6" },
  { id: "angry", emoji: "😠", label: "Angry", color: "#ea580c" },
];

const getReactionInfo = (type?: ReactionType) => REACTIONS.find((r) => r.id === type);

// Backward-compat: lumang data pwedeng plain string (userName) lang, ituring na "like"
const getReactionType = (entry: any): ReactionType | undefined => {
  if (!entry) return undefined;
  if (typeof entry === "string") return "like";
  return entry.type as ReactionType;
};

// ── NOTE + MUSIC helpers (kapareho ng VMessage) ──────────────────────────────
const MUSIC_DURATION_MS = 120 * 60 * 60 * 1000; // 120 hours

// Notes are visible only until noteExpiresAt. Timestamps are stored in milliseconds.
const getActiveNote = (data: any): string => {
  const note = typeof data?.note === "string" ? data.note.trim() : "";
  const expiresAt = Number(data?.noteExpiresAt || 0);
  return note && expiresAt > Date.now() ? note : "";
};

// Kailan mawawala ang music? (older saves walang musicExpiresAt → selectedAt + 120h)
const getMusicExpiry = (music: any): number => {
  if (!music || typeof music !== "object") return 0;
  const explicit = Number(music.musicExpiresAt || 0);
  if (explicit) return explicit;
  const selectedAt = Number(music.selectedAt || 0);
  return selectedAt ? selectedAt + MUSIC_DURATION_MS : 0;
};

// Ibabalik lang ang music habang nasa loob pa ng 120 hours
const getActiveMusic = (data: any): any | null => {
  const music = data?.music;
  if (!music || typeof music !== "object" || !music.title) return null;
  const expiresAt = getMusicExpiry(music);
  if (expiresAt && expiresAt <= Date.now()) return null;
  return music;
};

const getMusicDetails = (data: any): { title: string; artist: string } | null => {
  const music = getActiveMusic(data);
  if (!music) return null;
  return {
    title: String(music.title),
    artist: music.artist ? String(music.artist) : "",
  };
};

// ── Note + Music badge: nakadikit sa taas ng avatar (Messenger/dream-style) ──
// Ang bubble ay nag-o-overlap sa avatar ng BADGE_OVERLAP px.
const BADGE_SLOT_HEIGHT = 50;
const BADGE_OVERLAP = 16;
const BADGE_NET_HEIGHT = BADGE_SLOT_HEIGHT - BADGE_OVERLAP; // layout space na kinukuha ng badge
const SOUND_BTN_SIZE = 28;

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

  // Walang ipapakita
  if (!hasNote && !hasMusic && !placeholder) {
    return <View style={{ height: BADGE_NET_HEIGHT }} />;
  }

  // "+ Note" bubble (kapag wala pang note/music)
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

// ── Bilog na sound button (mute / unmute ng song) ────────────────────────────
const SoundToggleButton = ({ on, onPress }: { on: boolean; onPress: () => void }) => (
  <TouchableOpacity
    activeOpacity={0.8}
    onPress={onPress}
    accessibilityLabel={on ? "Mute song" : "Unmute song"}
    style={{
      width: SOUND_BTN_SIZE,
      height: SOUND_BTN_SIZE,
      borderRadius: SOUND_BTN_SIZE / 2,
      backgroundColor: on ? "#7c3aed" : "#ffffff",
      borderWidth: 1.5,
      borderColor: on ? "#ddd6fe" : "#e5e7eb",
      alignItems: "center",
      justifyContent: "center",
      shadowColor: "#7c3aed",
      shadowOpacity: on ? 0.35 : 0.12,
      shadowRadius: 5,
      shadowOffset: { width: 0, height: 2 },
      elevation: 6,
    }}
  >
    <Ionicons
      name={on ? "volume-high" : "volume-mute"}
      size={15}
      color={on ? "#ffffff" : "#6b7280"}
    />
  </TouchableOpacity>
);

const AccPost = () => {
  const [userData, setUserData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  // Live note + music (para mag-update agad pagbalik mula sa Notes & Music)
  const [noteMusicData, setNoteMusicData] = useState<any>(null);
  const [tick, setTick] = useState(0);

  // Sound ng song: laging MUTE pagbukas; tutunog lang kapag in-unmute
  const [soundOn, setSoundOn] = useState(false);
  const playerRef = useRef<AudioPlayer | null>(null);

  // Edit Profile modal state
  const [editVisible, setEditVisible] = useState(false);
  const [saving, setSaving] = useState(false);
  const [aboutInput, setAboutInput] = useState("");
  const [addressInput, setAddressInput] = useState("");
  const [workInput, setWorkInput] = useState("");

  // Create Post modal state
  const [postVisible, setPostVisible] = useState(false);
  const [posting, setPosting] = useState(false);
  const [postText, setPostText] = useState("");
  const [postImages, setPostImages] = useState<(string | null)[]>(
    Array(POST_IMAGE_SLOTS).fill(null)
  );
  const [postAcknowledged, setPostAcknowledged] = useState(false);

  // @Mention state — same behavior as Home
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [friendsList, setFriendsList] = useState<{ uid: string; name: string; profileImage?: string }[]>([]);
  const [filteredMentions, setFilteredMentions] = useState<
    { uid: string; name: string; profileImage?: string }[]
  >([]);
  const [postMentions, setPostMentions] = useState<{ uid: string; name: string }[]>([]);

  // Posts list
  const [posts, setPosts] = useState<PostItem[]>([]);
  const [postsLoading, setPostsLoading] = useState(true);

  // Comment Modal state
  const [commentModalVisible, setCommentModalVisible] = useState(false);
  const [activePostId, setActivePostId] = useState<string | null>(null);
  const [commentInput, setCommentInput] = useState("");
  const [currentPostComments, setCurrentPostComments] = useState<CommentItem[]>([]);

  // Reaction Picker state
  const [reactionPicker, setReactionPicker] = useState<{ postId: string; x: number; y: number } | null>(null);
  const pickerAnim = useRef(new Animated.Value(0)).current;
  const iconAnims = useRef(REACTIONS.map(() => new Animated.Value(0))).current;

  // Share Modal state
  const [shareModalVisible, setShareModalVisible] = useState(false);
  const [sharingPost, setSharingPost] = useState<PostItem | null>(null);
  const [shareCaption, setShareCaption] = useState("");
  const [sharing, setSharing] = useState(false);
  const [shareMentions, setShareMentions] = useState<{ uid: string; name: string }[]>([]);
  const [shareMentionQuery, setShareMentionQuery] = useState<string | null>(null);
  const [shareFilteredMentions, setShareFilteredMentions] = useState<
    { uid: string; name: string; profileImage?: string }[]
  >([]);

  // ── Active music info (para sa badge + audio) ─────────────────────────────
  const noteSource = noteMusicData ?? userData;
  const activeMusic = getActiveMusic(noteSource);
  const audioUrl: string = activeMusic?.audioUrl || "";
  const clipStart = Number(activeMusic?.startSec || 0);
  const clipDur = Number(activeMusic?.durationSec || 20) || 20;

  useEffect(() => {
    const fetchUserData = async () => {
      const currentUser = auth.currentUser;
      if (currentUser) {
        const userRef = ref(database, `users/${currentUser.uid}`);
        const snapshot = await get(userRef);
        let data = snapshot.exists() ? snapshot.val() : {};

        // Fetch following count
        const followingRef = ref(database, `users/${currentUser.uid}/following`);
        const followingSnap = await get(followingRef);
        if (followingSnap.exists()) {
          data.followingCount = Object.keys(followingSnap.val()).length;
        } else {
          data.followingCount = 0;
        }

        // Fetch followers count (you can also count the 'pending' node if you want)
        const followersRef = ref(database, `users/${currentUser.uid}/followers`);
        const followersSnap = await get(followersRef);
        if (followersSnap.exists()) {
          data.followersCount = Object.keys(followersSnap.val()).length;
        } else {
          data.followersCount = 0;
        }

        setUserData(data);
      }
      setLoading(false);
    };

    fetchUserData();
  }, []);

  // Live listener para sa note + music ng sarili
  useEffect(() => {
    const currentUser = auth.currentUser;
    if (!currentUser) return;

    const unsub = onValue(ref(database, `users/${currentUser.uid}`), (snap) => {
      if (snap.exists()) {
        const v = snap.val();
        setNoteMusicData({
          note: v.note,
          noteExpiresAt: v.noteExpiresAt,
          music: v.music,
        });
      } else {
        setNoteMusicData(null);
      }
    });

    return () => unsub();
  }, []);

  // I-refresh bawat minuto para mawala ang expired note/music
  useEffect(() => {
    const t = setInterval(() => setTick((v) => v + 1), 60000);
    return () => clearInterval(t);
  }, []);

  // Pag-alis sa screen (hal. papunta sa Notes & Music) → i-mute ulit
  useFocusEffect(
    useCallback(() => {
      return () => setSoundOn(false);
    }, [])
  );

  // Kapag nawala/na-expire ang song → i-mute
  useEffect(() => {
    if (!audioUrl) setSoundOn(false);
  }, [audioUrl]);

  // ── AUDIO: tutugtog lang kapag naka-unmute; clip lang ang pinapatugtog (loop) ──
  useEffect(() => {
    if (!soundOn || !audioUrl) return;

    let cancelled = false;
    let looping = false;
    let player: AudioPlayer | null = null;
    let sub: any = null;

    setAudioModeAsync({ playsInSilentMode: true }).catch(() => {});

    try {
      player = createAudioPlayer({ uri: audioUrl });
      playerRef.current = player;
      let ready = clipStart <= 0;

      const begin = () => {
        if (cancelled || !player) return;
        player.play();
      };

      sub = player.addListener("playbackStatusUpdate", (status: any) => {
        if (cancelled || !player) return;

        if (!ready && status.isLoaded) {
          ready = true;
          Promise.resolve(player.seekTo(clipStart))
            .catch(() => {})
            .finally(begin);
          return;
        }
        if (!ready) return;

        const t = Number(status.currentTime || 0);
        if ((status.didJustFinish || t >= clipStart + clipDur) && !looping) {
          looping = true;
          Promise.resolve(player.seekTo(clipStart))
            .catch(() => {})
            .finally(() => {
              if (!cancelled && player) player.play();
              looping = false;
            });
        }
      });

      if (clipStart <= 0) begin();
    } catch (error) {
      console.error("Profile song playback error:", error);
    }

    return () => {
      cancelled = true;
      try {
        sub?.remove?.();
        player?.pause();
        player?.remove();
      } catch {}
      playerRef.current = null;
    };
  }, [soundOn, audioUrl, clipStart, clipDur]);

  const getDisplayName = (uData = userData) => {
    if (!uData) return "No Name";
    if (uData.firstName || uData.lastName) {
      const first = uData.firstName || "";
      const middle = uData.middleName ? `${uData.middleName}` : "";
      const last = uData.lastName || "";
      return `${first} ${middle} ${last}`.trim();
    }
    return uData.fullName || uData.name || "No Name";
  };

  const displayName = getDisplayName();

  useEffect(() => {
    const fetchPosts = async () => {
      const currentUser = auth.currentUser;
      if (!currentUser) {
        setPostsLoading(false);
        return;
      }
      try {
        const postsRef = ref(database, `users/${currentUser.uid}/posts`);
        const snapshot = await get(postsRef);
        if (snapshot.exists()) {
          const raw = snapshot.val();
          const list: PostItem[] = Object.keys(raw).map((key: string) => ({
            id: key,
            text: raw[key].text || "",
            images: Array.isArray(raw[key].images) ? raw[key].images : [],
            createdAt: raw[key].createdAt || 0,
            likes: raw[key].likes || {},
            comments: raw[key].comments || {},
            mentions: Array.isArray(raw[key].mentions) ? raw[key].mentions : [],
            isShared: !!raw[key].isShared,
            sharedPost: raw[key].sharedPost || undefined,
          }));
          list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
          setPosts(list);
        } else {
          setPosts([]);
        }
      } catch (error) {
        console.error("Failed to fetch posts:", error);
      } finally {
        setPostsLoading(false);
      }
    };

    fetchPosts();
  }, []);

  // Load friends list for @mention — same Firebase source as Home.
  useEffect(() => {
    const currentUser = auth.currentUser;
    if (!currentUser) return;

    const friendsRef = ref(database, `users/${currentUser.uid}/friend`);
    const unsubscribe = onValue(friendsRef, (snap) => {
      if (snap.exists()) {
        const data = snap.val();
        const list = Object.values(data).map((f: any) => ({
          uid: f.uid || "",
          name: f.name || "Unknown",
          profileImage: f.profileImage || "",
        }));
        setFriendsList(list.filter((f) => f.uid));
      } else {
        setFriendsList([]);
      }
    });

    return () => unsubscribe();
  }, []);

  const getMentionDraft = (text: string) => {
    const atIdx = text.lastIndexOf("@");
    if (atIdx === -1) return null;

    const afterAt = text.slice(atIdx + 1);
    if (afterAt.includes(" ")) return null;

    return { atIdx, query: afterAt.toLowerCase() };
  };

  const handlePostTextChange = (text: string) => {
    setPostText(text);

    const draft = getMentionDraft(text);
    if (draft) {
      setMentionQuery(draft.query);
      setFilteredMentions(
        friendsList.filter((f) => f.name.toLowerCase().includes(draft.query))
      );
    } else {
      setMentionQuery(null);
      setFilteredMentions([]);
    }

    setPostMentions((prev) =>
      prev.filter((m) => text.includes(`@${m.name}`))
    );
  };

  const handleSelectMention = (friend: { uid: string; name: string }) => {
    const draft = getMentionDraft(postText);
    if (!draft) return;

    const newText = postText.slice(0, draft.atIdx) + `@${friend.name} `;
    setPostText(newText);

    setPostMentions((prev) => {
      const withoutDuplicate = prev.filter((m) => m.uid !== friend.uid);
      return [...withoutDuplicate, { uid: friend.uid, name: friend.name }];
    });

    setMentionQuery(null);
    setFilteredMentions([]);
  };

  const handleShareCaptionChange = (text: string) => {
    setShareCaption(text);

    const draft = getMentionDraft(text);
    if (draft) {
      setShareMentionQuery(draft.query);
      setShareFilteredMentions(
        friendsList.filter((f) => f.name.toLowerCase().includes(draft.query))
      );
    } else {
      setShareMentionQuery(null);
      setShareFilteredMentions([]);
    }

    setShareMentions((prev) =>
      prev.filter((m) => text.includes(`@${m.name}`))
    );
  };

  const handleSelectShareMention = (friend: { uid: string; name: string }) => {
    const draft = getMentionDraft(shareCaption);
    if (!draft) return;

    const newText = shareCaption.slice(0, draft.atIdx) + `@${friend.name} `;
    setShareCaption(newText);

    setShareMentions((prev) => {
      const withoutDuplicate = prev.filter((m) => m.uid !== friend.uid);
      return [...withoutDuplicate, { uid: friend.uid, name: friend.name }];
    });

    setShareMentionQuery(null);
    setShareFilteredMentions([]);
  };

  const openEditModal = () => {
    setAboutInput(userData?.bio || "");
    setAddressInput(userData?.address || "");
    setWorkInput(userData?.work || "");
    setEditVisible(true);
  };

  const handleSaveProfile = async () => {
    const currentUser = auth.currentUser;
    if (!currentUser) {
      Alert.alert("Error", "No signed-in user found. Please log in again.");
      return;
    }

    try {
      setSaving(true);
      const userRef = ref(database, `users/${currentUser.uid}`);
      const updates = {
        bio: aboutInput.trim(),
        address: addressInput.trim(),
        work: workInput.trim(),
      };

      await update(userRef, updates);
      setUserData((prev: any) => ({
        ...(prev || {}),
        ...updates,
      }));
      setEditVisible(false);
    } catch (error) {
      console.error("Failed to save profile:", error);
      Alert.alert("Error", "Something went wrong while saving your profile.");
    } finally {
      setSaving(false);
    }
  };

  // Function to pick and update Profile or Cover image
  const handleUpdateImage = async (imageType: "profileImage" | "coverImage") => {
    const currentUser = auth.currentUser;
    if (!currentUser) return;

    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert("Permission needed", "Kailangan ang pahintulot sa photo library.");
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsEditing: true,
      aspect: imageType === "coverImage" ? [16, 9] : [1, 1],
      quality: 0.7,
      base64: true,
    });

    if (!result.canceled && result.assets && result.assets.length > 0) {
      const asset = result.assets[0];
      let uri: string | null = null;
      if (asset.base64) {
        const mime = asset.mimeType || "image/jpeg";
        uri = `data:${mime};base64,${asset.base64}`;
      } else if (asset.uri) {
        uri = asset.uri;
      }

      if (uri) {
        try {
          const userRef = ref(database, `users/${currentUser.uid}`);
          await update(userRef, { [imageType]: uri });
          setUserData((prev: any) => ({ ...prev, [imageType]: uri }));
          Alert.alert("Success", "Na-update na ang larawan!");
        } catch (error) {
          console.error(`Failed to update ${imageType}:`, error);
          Alert.alert("Error", "Hindi nai-save ang larawan.");
        }
      }
    }
  };

  // Function to delete a post
  const handleDeletePost = (postId: string) => {
    Alert.alert(
      "Delete Post",
      "Sigurado ka bang gusto mong tanggalin ang post na ito?",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            const currentUser = auth.currentUser;
            if (!currentUser) return;

            try {
              const postRef = ref(database, `users/${currentUser.uid}/posts/${postId}`);
              await remove(postRef);

              setPosts((prev) => prev.filter((p) => p.id !== postId));

              const newPostsCount = Math.max(0, (userData?.postsCount || 1) - 1);
              setUserData((prev: any) => ({ ...prev, postsCount: newPostsCount }));
              const userRef = ref(database, `users/${currentUser.uid}`);
              await update(userRef, { postsCount: newPostsCount });

              Alert.alert("Success", "Tanggal na ang post.");
            } catch (error) {
              console.error("Failed to delete post:", error);
              Alert.alert("Error", "Hindi natanggal ang post.");
            }
          },
        },
      ]
    );
  };

  const openPostModal = () => {
    setPostText("");
    setPostMentions([]);
    setMentionQuery(null);
    setFilteredMentions([]);
    setPostImages(Array(POST_IMAGE_SLOTS).fill(null));
    setPostAcknowledged(false);
    setPostVisible(true);
  };

  const closePostModal = () => {
    if (posting) return;
    setPostVisible(false);
  };

  const handlePickImageForSlot = async (slotIndex: number) => {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert("Permission needed", "Payagan muna ang access sa photos.");
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsEditing: true,
      quality: 0.7,
      base64: true,
    });

    if (!result.canceled && result.assets && result.assets.length > 0) {
      const asset = result.assets[0];
      let uri: string | null = null;
      if (asset.base64) {
        const mime = asset.mimeType || "image/jpeg";
        uri = `data:${mime};base64,${asset.base64}`;
      } else if (asset.uri) {
        uri = asset.uri;
      }

      if (uri) {
        setPostImages((prev) => {
          const next = [...prev];
          next[slotIndex] = uri;
          return next;
        });
      }
    }
  };

  const removePostImageAt = (slotIndex: number) => {
    setPostImages((prev) => {
      const next = [...prev];
      next[slotIndex] = null;
      return next;
    });
  };

  const handleCreatePost = async () => {
    const currentUser = auth.currentUser;
    if (!currentUser) return;

    const trimmedText = postText.trim();
    const selectedImages = postImages.filter((img): img is string => !!img);

    if (!trimmedText && selectedImages.length === 0) {
      Alert.alert("Empty post", "Maglagay ng text o image bago mag-post.");
      return;
    }

    if (selectedImages.length > 0 && !postAcknowledged) {
      Alert.alert("Acknowledgment required", "Kumpirmahin muna ang acknowledgment.");
      return;
    }

    try {
      setPosting(true);
      const postsListRef = ref(database, `users/${currentUser.uid}/posts`);
      const newPostRef = push(postsListRef);

      const newPost = {
        text: trimmedText,
        images: selectedImages,
        createdAt: Date.now(),
        createdAtServer: serverTimestamp(),
        userId: currentUser.uid,
        likes: {},
        comments: {},
        mentions: postMentions,
      };

      await set(newPostRef, newPost);

      setPosts((prev) => [
        {
          id: newPostRef.key as string,
          text: newPost.text,
          images: newPost.images,
          createdAt: newPost.createdAt,
          likes: {},
          comments: {},
          mentions: postMentions,
        },
        ...prev,
      ]);

      const newPostsCount = (userData?.postsCount || 0) + 1;
      setUserData((prev: any) => ({ ...prev, postsCount: newPostsCount }));
      const userRef = ref(database, `users/${currentUser.uid}`);
      await update(userRef, { postsCount: newPostsCount });

      setPostText("");
      setPostMentions([]);
      setMentionQuery(null);
      setFilteredMentions([]);
      setPostImages(Array(POST_IMAGE_SLOTS).fill(null));
      setPostAcknowledged(false);
      setPostVisible(false);
    } catch (error) {
      console.error("Failed to create post:", error);
      Alert.alert("Error", "Something went wrong.");
    } finally {
      setPosting(false);
    }
  };

  // ===== REACTION SYSTEM =====

  const handleSetReaction = async (postId: string, type: ReactionType | null) => {
    const currentUser = auth.currentUser;
    if (!currentUser) return;

    const postIndex = posts.findIndex((p) => p.id === postId);
    if (postIndex === -1) return;

    const post = posts[postIndex];
    const currentLikes: { [uid: string]: ReactionData } = {};
    Object.entries(post.likes || {}).forEach(([uid, entry]) => {
      const t = getReactionType(entry);
      if (t) currentLikes[uid] = { type: t, userName: typeof entry === "string" ? entry : (entry as ReactionData).userName };
    });

    if (type === null) {
      delete currentLikes[currentUser.uid];
    } else {
      currentLikes[currentUser.uid] = { type, userName: displayName };
    }

    const updatedPosts = [...posts];
    updatedPosts[postIndex] = { ...post, likes: currentLikes };
    setPosts(updatedPosts);

    try {
      const likesRef = ref(database, `users/${currentUser.uid}/posts/${postId}/likes`);
      await set(likesRef, currentLikes);
    } catch (error) {
      console.error("Failed to update reaction:", error);
    }
  };

  const handleQuickToggle = (postId: string) => {
    const currentUser = auth.currentUser;
    if (!currentUser) return;
    const post = posts.find((p) => p.id === postId);
    const existing = post?.likes?.[currentUser.uid];
    if (existing) {
      handleSetReaction(postId, null);
    } else {
      handleSetReaction(postId, "like");
    }
  };

  const openReactionPicker = (postId: string, pageX: number, pageY: number) => {
    setReactionPicker({ postId, x: pageX, y: pageY });
    pickerAnim.setValue(0);
    iconAnims.forEach((a) => a.setValue(0));

    Animated.spring(pickerAnim, {
      toValue: 1,
      useNativeDriver: true,
      friction: 6,
      tension: 120,
    }).start();

    Animated.stagger(
      35,
      iconAnims.map((a) =>
        Animated.spring(a, {
          toValue: 1,
          useNativeDriver: true,
          friction: 5,
          tension: 140,
        })
      )
    ).start();
  };

  const closeReactionPicker = () => {
    Animated.timing(pickerAnim, {
      toValue: 0,
      duration: 120,
      useNativeDriver: true,
    }).start(() => setReactionPicker(null));
  };

  const handleSelectReaction = (type: ReactionType) => {
    if (reactionPicker) {
      handleSetReaction(reactionPicker.postId, type);
    }
    closeReactionPicker();
  };

  // ===== COMMENTS =====

  const openCommentModal = (postId: string) => {
    setActivePostId(postId);
    const post = posts.find((p) => p.id === postId);
    if (post && post.comments) {
      const commentList: CommentItem[] = Object.keys(post.comments).map((key) => ({
        id: key,
        ...(post.comments![key] as any),
      }));
      commentList.sort((a, b) => a.createdAt - b.createdAt);
      setCurrentPostComments(commentList);
    } else {
      setCurrentPostComments([]);
    }
    setCommentInput("");
    setCommentModalVisible(true);
  };

  const handleAddComment = async () => {
    const currentUser = auth.currentUser;
    if (!currentUser || !activePostId || !commentInput.trim()) return;

    try {
      const commentsRef = ref(database, `users/${currentUser.uid}/posts/${activePostId}/comments`);
      const newCommentRef = push(commentsRef);

      const commentWithId: CommentItem = {
        id: newCommentRef.key as string,
        userId: currentUser.uid,
        userName: displayName,
        text: commentInput.trim(),
        createdAt: Date.now(),
      };

      await set(newCommentRef, {
        userId: commentWithId.userId,
        userName: commentWithId.userName,
        text: commentWithId.text,
        createdAt: commentWithId.createdAt,
      });

      setCurrentPostComments((prev) => [...prev, commentWithId]);

      setPosts((prev) =>
        prev.map((p) => {
          if (p.id === activePostId) {
            return {
              ...p,
              comments: {
                ...(p.comments || {}),
                [commentWithId.id]: commentWithId,
              },
            };
          }
          return p;
        })
      );

      setCommentInput("");
    } catch (error) {
      console.error("Failed to add comment:", error);
      Alert.alert("Error", "Hindi nai-save ang comment.");
    }
  };

  // ===== SHARE SYSTEM =====

  // Binuksan ang Share modal para sa isang partikular na post
  const handleSharePost = (post: PostItem) => {
    setSharingPost(post);
    setShareCaption("");
    setShareMentions([]);
    setShareMentionQuery(null);
    setShareFilteredMentions([]);
    setShareModalVisible(true);
  };

  const closeShareModal = () => {
    if (sharing) return;
    setShareModalVisible(false);
    setSharingPost(null);
    setShareCaption("");
    setShareMentions([]);
    setShareMentionQuery(null);
    setShareFilteredMentions([]);
  };

  // Kapag kinumpirma ang share: gagawa ng bagong post (repost) na naka-link sa original post,
  // at ise-save sa Firebase tulad ng normal na post.
  const handleConfirmShare = async () => {
    const currentUser = auth.currentUser;
    if (!currentUser || !sharingPost) return;

    try {
      setSharing(true);

      const postsListRef = ref(database, `users/${currentUser.uid}/posts`);
      const newPostRef = push(postsListRef);

      // Kung ang pino-share ay isa na ring shared post, gamitin pa rin ang orihinal na source
      const originalSource: SharedPostInfo = sharingPost.isShared && sharingPost.sharedPost
        ? sharingPost.sharedPost
        : {
            id: sharingPost.id,
            text: sharingPost.text || "",
            images: sharingPost.images || [],
            userName: displayName,
            userImage: userData?.profileImage || "",
            mentions: sharingPost.mentions || [],
            createdAt: sharingPost.createdAt || 0,
          };

      const newPost = {
        text: shareCaption.trim(),
        images: [],
        createdAt: Date.now(),
        createdAtServer: serverTimestamp(),
        userId: currentUser.uid,
        likes: {},
        comments: {},
        mentions: shareMentions,
        isShared: true,
        sharedPost: originalSource,
      };

      await set(newPostRef, newPost);

      const newPostItem: PostItem = {
        id: newPostRef.key as string,
        text: newPost.text,
        images: newPost.images,
        createdAt: newPost.createdAt,
        likes: {},
        comments: {},
        mentions: shareMentions,
        isShared: true,
        sharedPost: originalSource,
      };

      setPosts((prev) => [newPostItem, ...prev]);

      const newPostsCount = (userData?.postsCount || 0) + 1;
      setUserData((prev: any) => ({ ...prev, postsCount: newPostsCount }));
      const userRef = ref(database, `users/${currentUser.uid}`);
      await update(userRef, { postsCount: newPostsCount });

      setShareModalVisible(false);
      setSharingPost(null);
      setShareCaption("");
      setShareMentions([]);
      setShareMentionQuery(null);
      setShareFilteredMentions([]);
      Alert.alert("Success", "Na-share ang post!");
    } catch (error) {
      console.error("Failed to share post:", error);
      Alert.alert("Error", "Hindi na-share ang post.");
    } finally {
      setSharing(false);
    }
  };

  const formatPostDate = (timestamp?: number) => {
    if (!timestamp) return "";
    const date = new Date(timestamp);
    return date.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  };

  if (loading) {
    return (
      <View className="flex-1 justify-center items-center bg-neutral-100">
        <ActivityIndicator size="large" color="#dc2626" />
      </View>
    );
  }

  const stats = [
    { label: "Posts", value: userData?.postsCount ?? posts.length ?? 0, icon: "document-text-outline" },
    { label: "Likes", value: userData?.likesCount ?? 0, icon: "heart-outline" },
    { label: "Followers", value: userData?.followersCount ?? 0, icon: "people-outline" },
    { label: "Following", value: userData?.followingCount ?? 0, icon: "person-add-outline" },
  ];

  // Note + music na ipapakita sa avatar (nawawala kapag expired)
  const myNote = getActiveNote(noteSource);
  const myMusic = getMusicDetails(noteSource);
  const hasPlayableSong = !!myMusic && !!audioUrl;
  // tick ay para ma-re-evaluate ang expiry kada minuto
  void tick;

  return (
    <SafeAreaView className="flex-1 bg-neutral-100">
      <ScrollView contentContainerStyle={{ paddingBottom: 48 }}>
        {/* Cover Photo Area */}
        <View className="h-52 bg-red-600 overflow-hidden relative">
          {userData?.coverImage ? (
            <Image source={{ uri: userData.coverImage }} className="w-full h-full" resizeMode="cover" />
          ) : null}
          <TouchableOpacity
            className="absolute top-4 left-4 w-12 h-12 rounded-full bg-black/20 items-center justify-center"
            onPress={() => router.back()}
          >
            <Ionicons name="chevron-back" size={26} color="#fff" />
          </TouchableOpacity>
          {/* Change Cover Photo Button */}
          <TouchableOpacity
            className="absolute bottom-4 right-4 bg-black/50 px-3 py-1.5 rounded-full flex-row items-center"
            onPress={() => handleUpdateImage("coverImage")}
          >
            <Ionicons name="camera-outline" size={16} color="#fff" />
            <Text className="text-white text-xs font-semibold ml-1">Edit Cover</Text>
          </TouchableOpacity>
        </View>

        {/* Profile Info Area */}
        <View className="px-6 -mt-20 mb-5" style={{ zIndex: 5 }}>
          {/* Avatar + Note/Music badge (nakadikit sa taas ng avatar) */}
          <View style={{ width: 144, height: 144, position: "relative", overflow: "visible", zIndex: 10 }}>
            <TouchableOpacity
              activeOpacity={0.9}
              onPress={() => handleUpdateImage("profileImage")}
              className="w-36 h-36 rounded-full border-4 border-neutral-100 bg-gray-200 overflow-hidden items-center justify-center shadow-md relative"
            >
              {userData?.profileImage ? (
                <Image source={{ uri: userData.profileImage }} className="w-full h-full" resizeMode="cover" />
              ) : (
                <Ionicons name="person" size={56} color="#9ca3af" />
              )}
              <View className="absolute bottom-0 w-full bg-black/40 py-1 items-center justify-center">
                <Ionicons name="camera" size={14} color="#fff" />
              </View>
            </TouchableOpacity>

            {/* Note + song bubble: nasa ibabaw ng avatar, naka-overlap ng kaunti */}
            <View
              pointerEvents="box-none"
              style={{
                position: "absolute",
                top: -(BADGE_SLOT_HEIGHT - BADGE_OVERLAP),
                left: (144 - 88) / 2,
                zIndex: 30,
                elevation: 30,
              }}
            >
              <MusicNoteBadge
                note={myNote}
                title={myMusic?.title}
                placeholder
                onPress={() => router.push("/Message/MusicNotes")}
              />
            </View>

            {/* Bilog na sound button: katabi ng bubble (mute by default) */}
            {hasPlayableSong && (
              <View
                pointerEvents="box-none"
                style={{
                  position: "absolute",
                  top: -(BADGE_SLOT_HEIGHT - BADGE_OVERLAP) + (BADGE_SLOT_HEIGHT - SOUND_BTN_SIZE) / 2 - 4,
                  left: (144 - 88) / 2 + 88 + 2,
                  zIndex: 40,
                  elevation: 40,
                }}
              >
                <SoundToggleButton on={soundOn} onPress={() => setSoundOn((v) => !v)} />
              </View>
            )}
          </View>

          <Text className="text-2xl font-bold text-gray-900 mt-4" numberOfLines={1}>
            {displayName}
          </Text>
        </View>

        <View className="px-5">
          <View className="flex-row justify-between mb-5" style={{ gap: 10 }}>
            {stats.map((stat, index) => (
              <View key={index} className="flex-1 items-center bg-white rounded-2xl py-4 shadow-sm border border-gray-200">
                <View className="w-9 h-9 rounded-full bg-red-50 items-center justify-center mb-2">
                  <Ionicons name={stat.icon as any} size={16} color="#dc2626" />
                </View>
                <Text className="text-lg font-bold text-gray-900">{stat.value}</Text>
                <Text className="text-xs text-gray-400 mt-1">{stat.label}</Text>
              </View>
            ))}
          </View>

          <TouchableOpacity
            className="flex-row items-center justify-center bg-red-600 rounded-2xl py-4 mb-5 shadow-sm"
            activeOpacity={0.85}
            onPress={openEditModal}
          >
            <Ionicons name="create-outline" size={22} color="#fff" />
            <Text className="text-white font-semibold text-base ml-2">Edit Profile</Text>
          </TouchableOpacity>

          <View className="bg-white rounded-2xl p-5 shadow-sm border border-gray-200 mb-5">
            <Text className="text-base font-bold text-gray-900 mb-3">About</Text>
            <Text className="text-base text-gray-600 leading-6 mb-5">
              {userData?.bio || "No bio set yet."}
            </Text>
            <View className="flex-row items-center mb-3">
              <Ionicons name="location-outline" size={20} color="#9ca3af" />
              <Text className="text-base text-gray-500 ml-2">{userData?.address || "No address set"}</Text>
            </View>
            <View className="flex-row items-center">
              <Ionicons name="briefcase-outline" size={20} color="#9ca3af" />
              <Text className="text-base text-gray-500 ml-2">{userData?.work || "No work info set"}</Text>
            </View>
          </View>

          <TouchableOpacity
            className="flex-row items-center bg-white rounded-2xl p-4 shadow-sm border border-dashed border-red-300 mb-4"
            activeOpacity={0.85}
            onPress={openPostModal}
          >
            <View className="w-11 h-11 rounded-full bg-red-600 items-center justify-center">
              <Ionicons name="add" size={24} color="#fff" />
            </View>
            <View className="ml-3 flex-1">
              <Text className="text-base font-semibold text-gray-900">Create Post</Text>
              <Text className="text-sm text-gray-400 mt-0.5">Share your latest update</Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color="#d1d5db" />
          </TouchableOpacity>

          {postsLoading ? (
            <View className="bg-white rounded-2xl p-8 items-center shadow-sm border border-gray-200">
              <ActivityIndicator size="small" color="#dc2626" />
            </View>
          ) : posts.length === 0 ? (
            <View className="bg-white rounded-2xl p-8 items-center shadow-sm border border-gray-200">
              <Ionicons name="document-text-outline" size={40} color="#9ca3af" />
              <Text className="text-gray-400 mt-3 text-center text-base">You haven't posted anything yet.</Text>
            </View>
          ) : (
            <View style={{ gap: 12 }}>
              {posts.map((item) => {
                const currentUser = auth.currentUser;
                const likesObj = item.likes || {};
                const likesEntries = Object.values(likesObj);
                const likesCount = likesEntries.length;
                const myEntry = currentUser ? (likesObj as any)[currentUser.uid] : undefined;
                const myReactionInfo = getReactionInfo(getReactionType(myEntry));

                const commentsObj = item.comments || {};
                const commentsCount = Object.keys(commentsObj).length;

                const seenTypes = new Set<ReactionType>();
                const uniqueReactions: { id: ReactionType; emoji: string; label: string; color: string }[] = [];
                likesEntries.forEach((entry) => {
                  const t = getReactionType(entry);
                  if (t && !seenTypes.has(t)) {
                    seenTypes.add(t);
                    const info = getReactionInfo(t);
                    if (info) uniqueReactions.push(info);
                  }
                });

                return (
                  <View key={item.id} className="bg-white rounded-2xl p-4 shadow-sm border border-gray-200">
                    <View className="flex-row items-center justify-between mb-3">
                      <View className="flex-row items-center">
                        <View className="w-9 h-9 rounded-full bg-gray-200 overflow-hidden items-center justify-center">
                          {userData?.profileImage ? (
                            <Image source={{ uri: userData.profileImage }} className="w-full h-full" resizeMode="cover" />
                          ) : (
                            <Ionicons name="person" size={18} color="#9ca3af" />
                          )}
                        </View>
                        <View className="ml-3">
                          <Text className="text-sm font-semibold text-gray-900">{displayName}</Text>
                          <View className="flex-row items-center">
                            <Text className="text-xs text-gray-400">{formatPostDate(item.createdAt)}</Text>
                            {item.isShared && (
                              <View className="flex-row items-center ml-1.5">
                                <Ionicons name="share-social-outline" size={11} color="#9ca3af" />
                                <Text className="text-xs text-gray-400 ml-0.5">shared a post</Text>
                              </View>
                            )}
                          </View>
                        </View>
                      </View>
                      {/* Delete Post Button */}
                      <TouchableOpacity onPress={() => handleDeletePost(item.id)} className="p-1">
                        <Ionicons name="trash-outline" size={18} color="#9ca3af" />
                      </TouchableOpacity>
                    </View>

                    {!!item.text && (
                      <MentionText
                        text={item.text}
                        mentions={item.mentions || []}
                        style={{
                          fontSize: 16,
                          lineHeight: 24,
                          color: "#374151",
                          marginBottom: 12,
                        }}
                      />
                    )}

                    {!!item.images && item.images.length > 0 && (
                      <View className="flex-row flex-wrap mb-1" style={{ gap: 6 }}>
                        {item.images.map((uri, i) => (
                          <Image
                            key={i}
                            source={{ uri }}
                            style={{
                              width: item.images!.length === 1 ? "100%" : "48.5%",
                              height: item.images!.length === 1 ? 220 : 140,
                              borderRadius: 14,
                            }}
                            resizeMode="cover"
                          />
                        ))}
                      </View>
                    )}

                    {/* Shared/quoted post preview */}
                    {item.isShared && item.sharedPost && (
                      <View className="bg-gray-50 border border-gray-200 rounded-xl p-3 mb-3 mt-1">
                        <Text className="text-xs font-semibold text-gray-500 mb-2">
                          {item.sharedPost.userName || "Someone"}
                        </Text>
                        {!!item.sharedPost.text && (
                          <MentionText
                            text={item.sharedPost.text}
                            mentions={item.sharedPost.mentions || []}
                            style={{
                              fontSize: 14,
                              lineHeight: 20,
                              color: "#374151",
                              marginBottom: 8,
                            }}
                          />
                        )}
                        {!!item.sharedPost.images && item.sharedPost.images.length > 0 && (
                          <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                            {item.sharedPost.images.map((uri, i) => (
                              <Image
                                key={i}
                                source={{ uri }}
                                style={{
                                  width: item.sharedPost!.images!.length === 1 ? "100%" : "48.5%",
                                  height: 110,
                                  borderRadius: 10,
                                }}
                                resizeMode="cover"
                              />
                            ))}
                          </View>
                        )}
                      </View>
                    )}

                    <View className="flex-row justify-between items-center mt-3 pt-3 border-t border-gray-100">
                      <View className="flex-row items-center">
                        {uniqueReactions.length > 0 && (
                          <View className="flex-row mr-1.5">
                            {uniqueReactions.map((r, idx) => (
                              <View
                                key={r.id}
                                style={{
                                  marginLeft: idx === 0 ? 0 : -6,
                                  width: 18,
                                  height: 18,
                                  borderRadius: 9,
                                  backgroundColor: "#fff",
                                  borderWidth: 1,
                                  borderColor: "#f3f4f6",
                                  alignItems: "center",
                                  justifyContent: "center",
                                }}
                              >
                                <Text style={{ fontSize: 10 }}>{r.emoji}</Text>
                              </View>
                            ))}
                          </View>
                        )}
                        <Text className="text-xs text-gray-500">{likesCount} Reactions</Text>
                      </View>
                      <Text className="text-xs text-gray-500">{commentsCount} Comments</Text>
                    </View>

                    {/* Like / Comment / Share row — pantay-pantay na ngayon (equal flex-1 + centered) */}
                    <View className="flex-row items-stretch mt-2 pt-1 border-t border-gray-100">
                      {/* LIKE / REACTION BUTTON: tap = quick like, hold = reaction picker */}
                      <TouchableOpacity
                        className="flex-row items-center justify-center py-2.5"
                        style={{ flex: 1 }}
                        activeOpacity={0.7}
                        onPress={() => handleQuickToggle(item.id)}
                        onLongPress={(e) => openReactionPicker(item.id, e.nativeEvent.pageX, e.nativeEvent.pageY)}
                        delayLongPress={280}
                      >
                        {myReactionInfo ? (
                          <Text style={{ fontSize: 18 }}>{myReactionInfo.emoji}</Text>
                        ) : (
                          <Ionicons name="thumbs-up-outline" size={19} color="#4b5563" />
                        )}
                        <Text
                          className="ml-2 text-sm font-medium"
                          style={{ color: myReactionInfo ? myReactionInfo.color : "#4b5563" }}
                          numberOfLines={1}
                        >
                          {myReactionInfo ? myReactionInfo.label : "Like"}
                        </Text>
                      </TouchableOpacity>

                      <View style={{ width: 1, backgroundColor: "#f1f1f1", marginVertical: 6 }} />

                      <TouchableOpacity
                        className="flex-row items-center justify-center py-2.5"
                        style={{ flex: 1 }}
                        activeOpacity={0.7}
                        onPress={() => openCommentModal(item.id)}
                      >
                        <Ionicons name="chatbubble-outline" size={18} color="#4b5563" />
                        <Text className="ml-2 text-sm font-medium text-gray-600" numberOfLines={1}>
                          Comment
                        </Text>
                      </TouchableOpacity>

                      <View style={{ width: 1, backgroundColor: "#f1f1f1", marginVertical: 6 }} />

                      <TouchableOpacity
                        className="flex-row items-center justify-center py-2.5"
                        style={{ flex: 1 }}
                        activeOpacity={0.7}
                        onPress={() => handleSharePost(item)}
                      >
                        <Ionicons name="share-social-outline" size={18} color="#4b5563" />
                        <Text className="ml-2 text-sm font-medium text-gray-600" numberOfLines={1}>
                          Share
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              })}
            </View>
          )}
        </View>
      </ScrollView>

      {/* REACTION PICKER MODAL */}
      <Modal visible={!!reactionPicker} transparent animationType="none" onRequestClose={closeReactionPicker}>
        <Pressable style={{ flex: 1 }} onPress={closeReactionPicker}>
          {reactionPicker && (
            <Animated.View
              style={{
                position: "absolute",
                left: Math.max(12, Math.min(reactionPicker.x - 150, SCREEN_WIDTH - 312)),
                top: Math.min(Math.max(50, reactionPicker.y - 78), SCREEN_HEIGHT - 140),
                backgroundColor: "#fff",
                borderRadius: 32,
                paddingVertical: 10,
                paddingHorizontal: 8,
                flexDirection: "row",
                shadowColor: "#000",
                shadowOpacity: 0.2,
                shadowRadius: 14,
                shadowOffset: { width: 0, height: 6 },
                elevation: 12,
                transform: [{ scale: pickerAnim }],
                opacity: pickerAnim,
              }}
            >
              {REACTIONS.map((r, i) => (
                <Animated.View
                  key={r.id}
                  style={{ marginHorizontal: 3, transform: [{ scale: iconAnims[i] }] }}
                >
                  <TouchableOpacity
                    activeOpacity={0.6}
                    onPress={() => handleSelectReaction(r.id)}
                    style={{ width: 42, height: 42, alignItems: "center", justifyContent: "center" }}
                  >
                    <Text style={{ fontSize: 28 }}>{r.emoji}</Text>
                  </TouchableOpacity>
                </Animated.View>
              ))}
            </Animated.View>
          )}
        </Pressable>
      </Modal>

      {/* Edit Profile Modal */}
      <Modal visible={editVisible} animationType="fade" transparent onRequestClose={() => { if (!saving) setEditVisible(false); }}>
        <View className="flex-1 bg-black/40 justify-center items-center px-5">
          <View className="bg-white rounded-3xl px-6 pt-6 self-center shadow-lg" style={{ width: "100%", maxWidth: 420 }}>
            <View className="flex-row items-center justify-between mb-5">
              <Text className="text-xl font-bold text-gray-900">Edit Profile</Text>
              <TouchableOpacity onPress={() => !saving && setEditVisible(false)} className="w-9 h-9 rounded-full bg-gray-100 items-center justify-center">
                <Ionicons name="close" size={20} color="#374151" />
              </TouchableOpacity>
            </View>
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 24 }}>
              <Text className="text-sm font-semibold text-gray-700 mb-2">About</Text>
              <TextInput
                value={aboutInput}
                onChangeText={setAboutInput}
                placeholder="Bio"
                multiline
                className="bg-gray-50 border border-gray-200 rounded-2xl px-4 py-3 text-base text-gray-900 mb-4"
                style={{ minHeight: 80 }}
              />
              <Text className="text-sm font-semibold text-gray-700 mb-2">Address</Text>
              <TextInput
                value={addressInput}
                onChangeText={setAddressInput}
                placeholder="Address"
                className="bg-gray-50 border border-gray-200 rounded-2xl px-4 py-3 text-base text-gray-900 mb-4"
              />
              <Text className="text-sm font-semibold text-gray-700 mb-2">Work</Text>
              <TextInput
                value={workInput}
                onChangeText={setWorkInput}
                placeholder="Work"
                className="bg-gray-50 border border-gray-200 rounded-2xl px-4 py-3 text-base text-gray-900 mb-4"
              />
            </ScrollView>
            <TouchableOpacity className="bg-red-600 rounded-2xl py-4 mb-6 items-center" onPress={handleSaveProfile} disabled={saving}>
              {saving ? <ActivityIndicator color="#fff" /> : <Text className="text-white font-semibold">Save Changes</Text>}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Create Post Modal */}
      <Modal visible={postVisible} animationType="fade" transparent onRequestClose={closePostModal}>
        <View className="flex-1 bg-black/50 justify-center items-center px-5">
          <View className="bg-white rounded-3xl px-5 pt-6 self-center shadow-xl border border-gray-200" style={{ width: "100%", maxWidth: 420, maxHeight: "88%" }}>
            <View className="flex-row items-center justify-between mb-5">
              <Text className="text-xl font-bold text-gray-900">Create Post</Text>
              <TouchableOpacity onPress={closePostModal} className="w-9 h-9 rounded-full bg-gray-100 items-center justify-center">
                <Ionicons name="close" size={20} color="#374151" />
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 20 }}>
              {/* Text composer with @friend mentions — same as Home */}
              <View style={{ position: "relative" }}>
                <View
                  style={{
                    backgroundColor: "#f9fafb",
                    borderWidth: 1,
                    borderColor: "#e5e7eb",
                    borderRadius: 16,
                    minHeight: 90,
                    marginBottom:
                      mentionQuery !== null && filteredMentions.length > 0 ? 0 : 20,
                    overflow: "hidden",
                  }}
                >
                  <MentionComposer
                    value={postText}
                    mentions={postMentions}
                    onChangeText={handlePostTextChange}
                    placeholder="What's on your mind? Type @ to mention a friend"
                  />
                </View>

                {mentionQuery !== null && filteredMentions.length > 0 && (
                  <MentionDropdown
                    friends={filteredMentions}
                    onSelect={handleSelectMention}
                  />
                )}
              </View>

              <Text className="text-base font-bold text-gray-900 mb-3">Upload Your Photos</Text>
              <View style={{ flexDirection: "row", gap: 8, marginBottom: 8 }}>
                <PostImageSlot uri={postImages[0]} onPress={() => handlePickImageForSlot(0)} onRemove={() => removePostImageAt(0)} style={{ flex: 1.4, height: 150 }} placeholderLabel="Upload image" />
                <View style={{ flex: 1, gap: 8 }}>
                  <PostImageSlot uri={postImages[1]} onPress={() => handlePickImageForSlot(1)} onRemove={() => removePostImageAt(1)} style={{ flex: 1 }} />
                  <PostImageSlot uri={postImages[2]} onPress={() => handlePickImageForSlot(2)} onRemove={() => removePostImageAt(2)} style={{ flex: 1 }} />
                </View>
              </View>

              <View style={{ flexDirection: "row", gap: 8, marginBottom: 15 }}>
                {[3, 4, 5].map((slotIndex) => (
                  <PostImageSlot key={slotIndex} uri={postImages[slotIndex]} onPress={() => handlePickImageForSlot(slotIndex)} onRemove={() => removePostImageAt(slotIndex)} style={{ flex: 1, height: 90 }} />
                ))}
              </View>

              <View className="flex-row items-center justify-between bg-gray-50 border border-gray-200 rounded-2xl px-4 py-4 mb-2">
                <View style={{ flex: 1, paddingRight: 12 }}>
                  <Text className="text-sm font-semibold text-gray-800 mb-1">Acknowledgment</Text>
                  <Text className="text-xs text-gray-500">I upload pictures with my sense and religion perspective.</Text>
                </View>
                <Switch value={postAcknowledged} onValueChange={setPostAcknowledged} trackColor={{ false: "#d1d5db", true: "#dc2626" }} thumbColor="#ffffff" />
              </View>
            </ScrollView>

            <TouchableOpacity className="bg-red-600 rounded-2xl py-4 mb-6 items-center" onPress={handleCreatePost} disabled={posting}>
              {posting ? <ActivityIndicator color="#fff" /> : <Text className="text-white font-semibold">Post</Text>}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Comment Modal */}
      <Modal visible={commentModalVisible} animationType="slide" transparent onRequestClose={() => setCommentModalVisible(false)}>
        <View className="flex-1 bg-black/50 justify-end">
          <View className="bg-white rounded-t-3xl p-5" style={{ height: "60%" }}>
            <View className="flex-row items-center justify-between mb-4 pb-2 border-b border-gray-100">
              <Text className="text-lg font-bold text-gray-900">Comments</Text>
              <TouchableOpacity onPress={() => setCommentModalVisible(false)}>
                <Ionicons name="close" size={22} color="#374151" />
              </TouchableOpacity>
            </View>

            <ScrollView className="flex-1 mb-3" contentContainerStyle={{ gap: 10 }}>
              {currentPostComments.length === 0 ? (
                <Text className="text-center text-gray-400 mt-10">Wala pang comments. Maging una sa pag-comment!</Text>
              ) : (
                currentPostComments.map((c) => (
                  <View key={c.id} className="bg-gray-50 p-3 rounded-xl border border-gray-100">
                    <Text className="font-semibold text-xs text-red-600 mb-0.5">{c.userName}</Text>
                    <Text className="text-sm text-gray-800">{c.text}</Text>
                  </View>
                ))
              )}
            </ScrollView>

            <View className="flex-row items-center pt-2 border-t border-gray-100">
              <TextInput
                value={commentInput}
                onChangeText={setCommentInput}
                placeholder="Mag-comment..."
                className="flex-1 bg-gray-100 rounded-full px-4 py-3 text-sm text-gray-900 mr-2"
              />
              <TouchableOpacity className="bg-red-600 w-11 h-11 rounded-full items-center justify-center" onPress={handleAddComment}>
                <Ionicons name="send" size={18} color="#fff" />
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Share Modal */}
      <Modal visible={shareModalVisible} animationType="fade" transparent onRequestClose={closeShareModal}>
        <View className="flex-1 bg-black/50 justify-center items-center px-5">
          <View className="bg-white rounded-3xl px-5 pt-6 self-center shadow-xl border border-gray-200" style={{ width: "100%", maxWidth: 420, maxHeight: "85%" }}>
            <View className="flex-row items-center justify-between mb-4">
              <Text className="text-xl font-bold text-gray-900">Share Post</Text>
              <TouchableOpacity onPress={closeShareModal} className="w-9 h-9 rounded-full bg-gray-100 items-center justify-center">
                <Ionicons name="close" size={20} color="#374151" />
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 16 }}>
              {/* Share caption composer with the same @friend mention behavior */}
              <View style={{ position: "relative" }}>
                <View
                  style={{
                    backgroundColor: "#f9fafb",
                    borderWidth: 1,
                    borderColor: "#e5e7eb",
                    borderRadius: 16,
                    minHeight: 80,
                    marginBottom:
                      shareMentionQuery !== null && shareFilteredMentions.length > 0 ? 0 : 16,
                    overflow: "hidden",
                  }}
                >
                  <MentionComposer
                    value={shareCaption}
                    mentions={shareMentions}
                    onChangeText={handleShareCaptionChange}
                    placeholder="Sabihin mo may kwento sa share na 'to... Type @ to mention a friend"
                  />
                </View>

                {shareMentionQuery !== null && shareFilteredMentions.length > 0 && (
                  <MentionDropdown
                    friends={shareFilteredMentions}
                    onSelect={handleSelectShareMention}
                  />
                )}
              </View>

              {/* Preview ng post na ishe-share */}
              {sharingPost && (
                <View className="bg-gray-50 border border-gray-200 rounded-2xl p-3 mb-2">
                  <View className="flex-row items-center mb-2">
                    <View className="w-8 h-8 rounded-full bg-gray-200 overflow-hidden items-center justify-center">
                      {userData?.profileImage ? (
                        <Image source={{ uri: userData.profileImage }} className="w-full h-full" resizeMode="cover" />
                      ) : (
                        <Ionicons name="person" size={16} color="#9ca3af" />
                      )}
                    </View>
                    <Text className="ml-2 text-sm font-semibold text-gray-900">{displayName}</Text>
                  </View>

                  {!!sharingPost.text && (
                    <Text className="text-sm text-gray-700 leading-5 mb-2" numberOfLines={4}>
                      {sharingPost.text}
                    </Text>
                  )}

                  {!!sharingPost.images && sharingPost.images.length > 0 && (
                    <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                      {sharingPost.images.slice(0, 4).map((uri, i) => (
                        <Image
                          key={i}
                          source={{ uri }}
                          style={{
                            width: sharingPost.images!.length === 1 ? "100%" : "48.5%",
                            height: 100,
                            borderRadius: 10,
                          }}
                          resizeMode="cover"
                        />
                      ))}
                    </View>
                  )}
                </View>
              )}
            </ScrollView>

            <TouchableOpacity
              className="bg-red-600 rounded-2xl py-4 mb-6 items-center flex-row justify-center"
              onPress={handleConfirmShare}
              disabled={sharing}
            >
              {sharing ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <>
                  <Ionicons name="share-social-outline" size={18} color="#fff" />
                  <Text className="text-white font-semibold ml-2">Share Now</Text>
                </>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
};


const MentionText = ({
  text,
  mentions = [],
  style,
}: {
  text: string;
  mentions?: { uid: string; name: string }[];
  style?: any;
}) => {
  if (!text) return null;

  const names = mentions.map((m) => m.name).filter(Boolean);
  if (names.length === 0) return <Text style={style}>{text}</Text>;

  const escaped = names
    .sort((a, b) => b.length - a.length)
    .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");

  const parts = text.split(new RegExp(`(@(?:${escaped}))`, "gi"));

  return (
    <Text style={style}>
      {parts.map((part, index) => {
        const isMention = names.some(
          (name) => part.toLowerCase() === `@${name.toLowerCase()}`
        );

        return isMention ? (
          <Text
            key={index}
            style={{
              color: "#dc2626",
              backgroundColor: "#fee2e2",
              fontWeight: "700",
            }}
          >
            {part}
          </Text>
        ) : (
          <Text key={index}>{part}</Text>
        );
      })}
    </Text>
  );
};

const MentionComposer = ({
  value,
  mentions,
  onChangeText,
  placeholder,
}: {
  value: string;
  mentions: { uid: string; name: string }[];
  onChangeText: (text: string) => void;
  placeholder: string;
}) => {
  return (
    <View style={{ position: "relative", minHeight: 90 }}>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor="#9ca3af"
        multiline
        style={{
          minHeight: 90,
          paddingHorizontal: 14,
          paddingVertical: 12,
          paddingBottom: mentions.length > 0 ? 42 : 12,
          fontSize: 16,
          color: "#111827",
          textAlignVertical: "top",
        }}
      />

      {mentions.length > 0 && (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            left: 14,
            right: 14,
            bottom: 8,
            flexDirection: "row",
            flexWrap: "wrap",
            gap: 5,
          }}
        >
          {mentions.map((mention) => (
            <View
              key={mention.uid}
              style={{
                backgroundColor: "#fee2e2",
                borderRadius: 7,
                paddingHorizontal: 7,
                paddingVertical: 3,
              }}
            >
              <Text style={{ color: "#dc2626", fontSize: 11, fontWeight: "700" }}>
                @{mention.name}
              </Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
};

const MentionDropdown = ({
  friends,
  onSelect,
}: {
  friends: { uid: string; name: string; profileImage?: string }[];
  onSelect: (friend: { uid: string; name: string }) => void;
}) => (
  <View
    style={{
      backgroundColor: "#fff",
      borderWidth: 1,
      borderColor: "#e5e7eb",
      borderRadius: 16,
      marginTop: 4,
      marginBottom: 12,
      shadowColor: "#000",
      shadowOpacity: 0.08,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 4 },
      elevation: 4,
      overflow: "hidden",
    }}
  >
    {friends.slice(0, 5).map((friend, idx) => (
      <TouchableOpacity
        key={friend.uid}
        onPress={() => onSelect(friend)}
        activeOpacity={0.7}
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 14,
          paddingVertical: 10,
          borderTopWidth: idx === 0 ? 0 : 1,
          borderTopColor: "#f3f4f6",
        }}
      >
        <View
          style={{
            width: 36,
            height: 36,
            borderRadius: 18,
            backgroundColor: "#f3f4f6",
            overflow: "hidden",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {friend.profileImage ? (
            <Image
              source={{ uri: friend.profileImage }}
              style={{ width: "100%", height: "100%" }}
              resizeMode="cover"
            />
          ) : (
            <Ionicons name="person" size={18} color="#9ca3af" />
          )}
        </View>

        <View style={{ marginLeft: 10, flex: 1 }}>
          <Text style={{ fontWeight: "700", fontSize: 14, color: "#111827" }}>
            {friend.name}
          </Text>
          <Text style={{ fontSize: 11, color: "#9ca3af" }}>Tap to mention</Text>
        </View>

        <View
          style={{
            backgroundColor: "#fef2f2",
            borderRadius: 8,
            paddingHorizontal: 8,
            paddingVertical: 3,
          }}
        >
          <Text style={{ fontSize: 11, color: "#dc2626", fontWeight: "600" }}>@</Text>
        </View>
      </TouchableOpacity>
    ))}
  </View>
);

const PostImageSlot = ({ uri, onPress, onRemove, style, placeholderLabel }: any) => {
  if (uri) {
    return (
      <View style={[{ borderRadius: 14, overflow: "hidden" }, style]}>
        <Image source={{ uri }} style={{ width: "100%", height: "100%" }} resizeMode="cover" />
        <TouchableOpacity onPress={onRemove} style={{ position: "absolute", top: 6, right: 6, width: 22, height: 22, borderRadius: 11, backgroundColor: "rgba(0,0,0,0.6)", alignItems: "center", justifyContent: "center" }}>
          <Ionicons name="close" size={14} color="#fff" />
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <TouchableOpacity activeOpacity={0.8} onPress={onPress} style={[{ borderRadius: 14, borderWidth: 1.5, borderStyle: "dashed", borderColor: "#dc2626", backgroundColor: "#f9fafb", alignItems: "center", justifyContent: "center", paddingHorizontal: 6 }, style]}>
      <View style={{ width: 28, height: 28, borderRadius: 8, backgroundColor: "#fee2e2", alignItems: "center", justifyContent: "center", marginBottom: placeholderLabel ? 8 : 0 }}>
        <Ionicons name="image-outline" size={16} color="#dc2626" />
      </View>
      {!!placeholderLabel && (
        <Text style={{ color: "#9ca3af", fontSize: 11, textAlign: "center" }} numberOfLines={2}>
          {placeholderLabel}
        </Text>
      )}
    </TouchableOpacity>
  );
};

export default AccPost;