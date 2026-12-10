import React, { useEffect, useRef, useState } from "react";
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
  RefreshControl,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import { auth, database } from "../../firebase/firebase";
import { ref, get, set, push, update, serverTimestamp, onValue } from "firebase/database";

type ReactionType = "like" | "love" | "haha" | "wow" | "sad" | "angry";

type ReactionData = {
  type: ReactionType;
  userName: string;
};

type LikesMap = { [userId: string]: ReactionData | string };

// Reply sa ilalim ng isang comment (Facebook-style, isang level lang)
type ReplyItem = {
  id: string;
  userId: string;
  userName: string;
  text: string;
  image?: string;
  replyToName?: string; // kapag nag-reply sa mismong reply ng ibang tao
  createdAt: number;
  likes?: LikesMap;
};

type CommentItem = {
  id: string;
  userId: string;
  userName: string;
  text: string;
  image?: string;
  createdAt: number;
  likes?: LikesMap;
  replies?: { [replyId: string]: ReplyItem };
};

type SharedPostInfo = {
  id: string;
  text?: string;
  images?: string[];
  userName?: string;
  userImage?: string;
  createdAt?: number;
};

type FeedPost = {
  id: string;
  authorUid: string;
  authorName: string;
  authorImage?: string;
  text?: string;
  images?: string[];
  createdAt: number;
  likes: LikesMap;
  comments: { [commentId: string]: CommentItem };
  isShared?: boolean;
  sharedPost?: SharedPostInfo;
  mentions?: { uid: string; name: string }[];
};

// Ano ang nire-react-an sa picker: post o comment/reply
type PickerTarget =
  | { kind: "post"; post: FeedPost }
  | { kind: "comment"; path: string; likes: LikesMap | undefined };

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

const getReactionType = (entry: any): ReactionType | undefined => {
  if (!entry) return undefined;
  if (typeof entry === "string") return "like";
  return entry.type as ReactionType;
};

// Ginagawang pare-pareho ang format ng likes (may luma na string format)
const normalizeLikes = (likes: any) => {
  const out: { [uid: string]: ReactionData } = {};
  Object.entries(likes || {}).forEach(([uid, entry]) => {
    const t = getReactionType(entry);
    if (t) {
      out[uid] = {
        type: t,
        userName: typeof entry === "string" ? entry : (entry as ReactionData).userName,
      };
    }
  });
  return out;
};

const getUserDisplayName = (uData: any) => {
  if (!uData) return "No Name";
  if (uData.firstName || uData.lastName) {
    const first = uData.firstName || "";
    const middle = uData.middleName ? `${uData.middleName}` : "";
    const last = uData.lastName || "";
    return `${first} ${middle} ${last}`.trim();
  }
  return uData.fullName || uData.name || "No Name";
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

// "now", "5m", "3h", "2d"...
const timeAgo = (timestamp?: number) => {
  if (!timestamp) return "";
  const diff = Math.max(0, Date.now() - timestamp);
  const sec = Math.floor(diff / 1000);
  if (sec < 60) return "now";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h`;
  const day = Math.floor(hr / 24);
  if (day < 7) return `${day}d`;
  const week = Math.floor(day / 7);
  if (week < 5) return `${week}w`;
  return formatPostDate(timestamp);
};

// Kabuuang bilang ng comments + replies
const countAllComments = (comments: { [id: string]: CommentItem } | undefined) => {
  let total = 0;
  Object.values(comments || {}).forEach((c) => {
    total += 1;
    total += Object.keys(c?.replies || {}).length;
  });
  return total;
};

const Homepage = () => {
  const currentUser = auth.currentUser;

  const [posts, setPosts] = useState<FeedPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [currentUserData, setCurrentUserData] = useState<any>(null);
  // uid -> { profileImage } para sa avatar ng mga nag-comment (hindi na kailangang i-save sa bawat comment)
  const [usersMap, setUsersMap] = useState<{ [uid: string]: { name: string; profileImage?: string } }>({});

  // Create Post modal state
  const [postVisible, setPostVisible] = useState(false);
  const [posting, setPosting] = useState(false);
  const [postText, setPostText] = useState("");
  const [postImages, setPostImages] = useState<(string | null)[]>(
    Array(POST_IMAGE_SLOTS).fill(null)
  );
  const [postAcknowledged, setPostAcknowledged] = useState(false);

  // Comment Modal state
  const [commentModalVisible, setCommentModalVisible] = useState(false);
  const [activePostKey, setActivePostKey] = useState<{ authorUid: string; id: string } | null>(null);
  const [commentInput, setCommentInput] = useState("");
  const [commentImage, setCommentImage] = useState<string | null>(null);
  const [sendingComment, setSendingComment] = useState(false);
  const [replyingTo, setReplyingTo] = useState<{
    commentId: string;
    displayName: string;
    replyToName?: string;
  } | null>(null);
  const [expandedComments, setExpandedComments] = useState<{ [commentId: string]: boolean }>({});
  const [commentImagePreview, setCommentImagePreview] = useState<string | null>(null);
  const commentInputRef = useRef<TextInput | null>(null);

  // Live na post (galing sa realtime listener) para auto-update ang comments/reactions/replies
  const activePost =
    activePostKey
      ? posts.find((p) => p.id === activePostKey.id && p.authorUid === activePostKey.authorUid) || null
      : null;

  const commentList: CommentItem[] = Object.keys(activePost?.comments || {})
    .map((key) => ({ ...(activePost!.comments[key] as any), id: key }))
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));

  // Reaction Picker state (post at comment)
  const [reactionPicker, setReactionPicker] = useState<{
    target: PickerTarget;
    x: number;
    y: number;
  } | null>(null);
  const pickerAnim = useRef(new Animated.Value(0)).current;
  const iconAnims = useRef(REACTIONS.map(() => new Animated.Value(0))).current;

  // Share Modal state
  const [shareModalVisible, setShareModalVisible] = useState(false);
  const [sharingPost, setSharingPost] = useState<FeedPost | null>(null);
  const [shareCaption, setShareCaption] = useState("");
  const [shareMentions, setShareMentions] = useState<{ uid: string; name: string }[]>([]);
  const [sharing, setSharing] = useState(false);
  const [shareMentionQuery, setShareMentionQuery] = useState<string | null>(null);
  const [shareFilteredMentions, setShareFilteredMentions] = useState<
    { uid: string; name: string; profileImage?: string }[]
  >([]);

  // Image viewer state
  const [imageViewerVisible, setImageViewerVisible] = useState(false);
  const [viewerImages, setViewerImages] = useState<string[]>([]);
  const [viewerIndex, setViewerIndex] = useState(0);

  // @Mention state
  const [mentionQuery, setMentionQuery] = useState<string | null>(null); // null = not active
  const [friendsList, setFriendsList] = useState<{ uid: string; name: string; profileImage?: string }[]>([]);
  const [filteredMentions, setFilteredMentions] = useState<
    { uid: string; name: string; profileImage?: string }[]
  >([]);
  const [postMentions, setPostMentions] = useState<{ uid: string; name: string }[]>([]);

  const myDisplayName = getUserDisplayName(currentUserData);

  // ===== IMAGE VIEWER =====
  const openImageViewer = (images: string[], index: number = 0) => {
    if (!images || images.length === 0) return;
    setViewerImages(images);
    setViewerIndex(Math.max(0, Math.min(index, images.length - 1)));
    setImageViewerVisible(true);
  };

  const closeImageViewer = () => {
    setImageViewerVisible(false);
    setViewerImages([]);
    setViewerIndex(0);
  };

  const showPreviousImage = () => {
    setViewerIndex((prev) =>
      prev > 0 ? prev - 1 : viewerImages.length - 1
    );
  };

  const showNextImage = () => {
    setViewerIndex((prev) =>
      prev < viewerImages.length - 1 ? prev + 1 : 0
    );
  };

  const buildPostsFromSnapshot = (snapshot: any): FeedPost[] => {
    const combined: FeedPost[] = [];
    if (snapshot.exists()) {
      const allUsers = snapshot.val();
      Object.keys(allUsers).forEach((uid) => {
        const uData = allUsers[uid];
        const userPosts = uData?.posts;
        if (userPosts) {
          Object.keys(userPosts).forEach((postId) => {
            const p = userPosts[postId];
            combined.push({
              id: postId,
              authorUid: uid,
              authorName: getUserDisplayName(uData),
              authorImage: uData?.profileImage,
              text: p.text || "",
              images: Array.isArray(p.images) ? p.images : [],
              createdAt: p.createdAt || 0,
              likes: p.likes || {},
              comments: p.comments || {},
              isShared: !!p.isShared,
              sharedPost: p.sharedPost || undefined,
              mentions: Array.isArray(p.mentions) ? p.mentions : [],
            });
          });
        }
      });
    }
    combined.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    return combined;
  };

  // Gumagawa ng uid -> {name, profileImage} map para sa avatar ng commenters
  const buildUsersMap = (snapshot: any) => {
    const map: { [uid: string]: { name: string; profileImage?: string } } = {};
    if (snapshot.exists()) {
      const allUsers = snapshot.val();
      Object.keys(allUsers).forEach((uid) => {
        map[uid] = {
          name: getUserDisplayName(allUsers[uid]),
          profileImage: allUsers[uid]?.profileImage || "",
        };
      });
    }
    return map;
  };

  // Keep a one-time fetch for pull-to-refresh
  const fetchAllPosts = async () => {
    try {
      const snapshot = await get(ref(database, "users"));
      setPosts(buildPostsFromSnapshot(snapshot));
      setUsersMap(buildUsersMap(snapshot));
    } catch (error) {
      console.error("Failed to fetch feed:", error);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const fetchCurrentUser = async () => {
    if (currentUser) {
      const snap = await get(ref(database, `users/${currentUser.uid}`));
      if (snap.exists()) setCurrentUserData(snap.val());
    }
  };

  useEffect(() => {
    if (!currentUser) {
      setLoading(false);
      return;
    }

    // ── Realtime listener for current user profile ────────────────────────
    const userUnsub = onValue(
      ref(database, `users/${currentUser.uid}`),
      (snap) => {
        if (snap.exists()) setCurrentUserData(snap.val());
      }
    );

    // ── Realtime listener for all users/posts ────────────────────────────
    const postsUnsub = onValue(ref(database, "users"), (snapshot) => {
      setPosts(buildPostsFromSnapshot(snapshot));
      setUsersMap(buildUsersMap(snapshot));
      setLoading(false);
      setRefreshing(false);
    });

    return () => {
      userUnsub();
      postsUnsub();
    };
  }, []);

  // ── Load friends list for @mention ───────────────────────────────────────
  useEffect(() => {
    if (!currentUser) return;
    const friendsRef = ref(database, `users/${currentUser.uid}/friend`);
    const unsub = onValue(friendsRef, (snap) => {
      if (snap.exists()) {
        const data = snap.val();
        const list = Object.values(data).map((f: any) => ({
          uid: f.uid || "",
          name: f.name || "Unknown",
          profileImage: f.profileImage || "",
        }));
        setFriendsList(list);
      } else {
        setFriendsList([]);
      }
    });
    return () => unsub();
  }, [currentUser]);

  // ── @mention helpers ─────────────────────────────────────────────────────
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

    // Remove mention metadata whose badge text was deleted.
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

  // ── Share @mention helpers: same behavior as Create Post ─────────────────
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

  const onRefresh = () => {
    setRefreshing(true);
    fetchCurrentUser();
    fetchAllPosts();
  };

  // ===== CREATE POST =====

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

      const newFeedPost: FeedPost = {
        id: newPostRef.key as string,
        authorUid: currentUser.uid,
        authorName: myDisplayName,
        authorImage: currentUserData?.profileImage,
        text: newPost.text,
        images: newPost.images,
        createdAt: newPost.createdAt,
        likes: {},
        comments: {},
        mentions: postMentions,
      };

      setPosts((prev) => [newFeedPost, ...prev]);

      const newPostsCount = (currentUserData?.postsCount || 0) + 1;
      setCurrentUserData((prev: any) => ({ ...prev, postsCount: newPostsCount }));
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

  // ===== REACTIONS (POST) =====

  const handleSetReaction = async (post: FeedPost, type: ReactionType | null) => {
    if (!currentUser) return;

    const currentLikes = normalizeLikes(post.likes);

    if (type === null) {
      delete currentLikes[currentUser.uid];
    } else {
      currentLikes[currentUser.uid] = { type, userName: myDisplayName };
    }

    setPosts((prev) =>
      prev.map((p) =>
        p.id === post.id && p.authorUid === post.authorUid ? { ...p, likes: currentLikes } : p
      )
    );

    try {
      const likesRef = ref(database, `users/${post.authorUid}/posts/${post.id}/likes`);
      await set(likesRef, currentLikes);
    } catch (error) {
      console.error("Failed to update reaction:", error);
    }
  };

  const handleQuickToggle = (post: FeedPost) => {
    if (!currentUser) return;
    const existing = (post.likes as any)?.[currentUser.uid];
    if (existing) {
      handleSetReaction(post, null);
    } else {
      handleSetReaction(post, "like");
    }
  };

  // ===== REACTIONS (COMMENT / REPLY) =====
  // Naka-save sa: users/{authorUid}/posts/{postId}/comments/{commentId}/likes
  //           o: users/{authorUid}/posts/{postId}/comments/{commentId}/replies/{replyId}/likes

  const handleSetCommentReaction = async (
    path: string,
    likes: LikesMap | undefined,
    type: ReactionType | null
  ) => {
    if (!currentUser) return;

    const next = normalizeLikes(likes);
    if (type === null) {
      delete next[currentUser.uid];
    } else {
      next[currentUser.uid] = { type, userName: myDisplayName };
    }

    try {
      // null = buburahin ang node kapag wala nang reaction
      await set(ref(database, path), Object.keys(next).length > 0 ? next : null);
    } catch (error) {
      console.error("Failed to update comment reaction:", error);
    }
  };

  const handleToggleCommentLike = (path: string, likes: LikesMap | undefined) => {
    if (!currentUser) return;
    const existing = (likes as any)?.[currentUser.uid];
    handleSetCommentReaction(path, likes, existing ? null : "like");
  };

  // ===== REACTION PICKER (shared animation) =====

  const runPickerAnimation = () => {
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

  const openReactionPicker = (post: FeedPost, pageX: number, pageY: number) => {
    setReactionPicker({ target: { kind: "post", post }, x: pageX, y: pageY });
    runPickerAnimation();
  };

  const openCommentReactionPicker = (
    path: string,
    likes: LikesMap | undefined,
    pageX: number,
    pageY: number
  ) => {
    setReactionPicker({ target: { kind: "comment", path, likes }, x: pageX, y: pageY });
    runPickerAnimation();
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
      const t = reactionPicker.target;
      if (t.kind === "post") {
        handleSetReaction(t.post, type);
      } else {
        handleSetCommentReaction(t.path, t.likes, type);
      }
    }
    closeReactionPicker();
  };

  const renderPickerBar = () => {
    if (!reactionPicker) return null;
    return (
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
          <Animated.View key={r.id} style={{ marginHorizontal: 3, transform: [{ scale: iconAnims[i] }] }}>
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
    );
  };

  // ===== COMMENTS =====

  const resetCommentComposer = () => {
    setCommentInput("");
    setCommentImage(null);
    setReplyingTo(null);
  };

  const openCommentModal = (post: FeedPost) => {
    setActivePostKey({ authorUid: post.authorUid, id: post.id });
    setExpandedComments({});
    setCommentImagePreview(null);
    resetCommentComposer();
    setCommentModalVisible(true);
  };

  const closeCommentModal = () => {
    if (sendingComment) return;
    setCommentModalVisible(false);
    setReactionPicker(null);
    setCommentImagePreview(null);
    resetCommentComposer();
  };

  const handlePickCommentImage = async () => {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert("Permission needed", "Payagan muna ang access sa photos.");
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsEditing: false,
      quality: 0.4, // mas maliit para hindi bumigat ang database
      base64: true,
    });

    if (!result.canceled && result.assets && result.assets.length > 0) {
      const asset = result.assets[0];
      if (asset.base64) {
        const mime = asset.mimeType || "image/jpeg";
        setCommentImage(`data:${mime};base64,${asset.base64}`);
      } else if (asset.uri) {
        setCommentImage(asset.uri);
      }
    }
  };

  const startReply = (commentId: string, displayName: string, replyToName?: string) => {
    setReplyingTo({ commentId, displayName, replyToName });
    setExpandedComments((prev) => ({ ...prev, [commentId]: true }));
    setTimeout(() => commentInputRef.current?.focus(), 100);
  };

  // Nagse-save ng comment O reply (kung may replyingTo) sa database
  const handleSendComment = async () => {
    if (!currentUser || !activePost || sendingComment) return;

    const text = commentInput.trim();
    if (!text && !commentImage) return;

    try {
      setSendingComment(true);

      const base = `users/${activePost.authorUid}/posts/${activePost.id}/comments`;

      // Bawal ang undefined sa Firebase RTDB, kaya conditional ang optional fields
      const payload: any = {
        userId: currentUser.uid,
        userName: myDisplayName,
        text,
        createdAt: Date.now(),
      };
      if (commentImage) payload.image = commentImage;

      if (replyingTo) {
        if (replyingTo.replyToName) payload.replyToName = replyingTo.replyToName;
        const repliesRef = ref(database, `${base}/${replyingTo.commentId}/replies`);
        await set(push(repliesRef), payload);
        setExpandedComments((prev) => ({ ...prev, [replyingTo.commentId]: true }));
      } else {
        await set(push(ref(database, base)), payload);
      }

      resetCommentComposer();
    } catch (error) {
      console.error("Failed to add comment:", error);
      Alert.alert("Error", "Hindi nai-save ang comment.");
    } finally {
      setSendingComment(false);
    }
  };

  // ===== SHARE SYSTEM =====

  // Binubuksan ang Share modal para sa napiling post
  const handleSharePost = (post: FeedPost) => {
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

  // Kapag kinumpirma ang share: gagawa ng bagong post (repost) sa ilalim ng
  // account ng current user, naka-link pa rin sa orihinal na post/account.
  const handleConfirmShare = async () => {
    if (!currentUser || !sharingPost) return;

    try {
      setSharing(true);

      const postsListRef = ref(database, `users/${currentUser.uid}/posts`);
      const newPostRef = push(postsListRef);

      // Kung ang pino-share ay isa na ring shared post, panatilihin ang orihinal na source
      const originalSource: SharedPostInfo =
        sharingPost.isShared && sharingPost.sharedPost
          ? sharingPost.sharedPost
          : {
              id: sharingPost.id,
              text: sharingPost.text || "",
              images: sharingPost.images || [],
              userName: sharingPost.authorName,
              userImage: sharingPost.authorImage,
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
        isShared: true,
        sharedPost: originalSource,
        mentions: shareMentions,
      };

      await set(newPostRef, newPost);

      const newFeedPost: FeedPost = {
        id: newPostRef.key as string,
        authorUid: currentUser.uid,
        authorName: myDisplayName,
        authorImage: currentUserData?.profileImage,
        text: newPost.text,
        images: newPost.images,
        createdAt: newPost.createdAt,
        likes: {},
        comments: {},
        isShared: true,
        sharedPost: originalSource,
        mentions: shareMentions,
      };

      setPosts((prev) => [newFeedPost, ...prev]);

      const newPostsCount = (currentUserData?.postsCount || 0) + 1;
      setCurrentUserData((prev: any) => ({ ...prev, postsCount: newPostsCount }));
      const userRef = ref(database, `users/${currentUser.uid}`);
      await update(userRef, { postsCount: newPostsCount });

      setShareModalVisible(false);
      setSharingPost(null);
      setShareCaption("");
      Alert.alert("Success", "Na-share ang post!");
    } catch (error) {
      console.error("Failed to share post:", error);
      Alert.alert("Error", "Hindi na-share ang post.");
    } finally {
      setSharing(false);
    }
  };

  if (loading) {
    return (
      <View className="flex-1 justify-center items-center bg-neutral-100">
        <ActivityIndicator size="large" color="#dc2626" />
      </View>
    );
  }

  const commentsBasePath = activePost
    ? `users/${activePost.authorUid}/posts/${activePost.id}/comments`
    : "";

  return (
    <View className="flex-1 bg-neutral-100">
      <ScrollView
        contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={["#dc2626"]} tintColor="#dc2626" />
        }
      >
        <Text className="text-xl font-bold text-gray-900 mb-4">Newsfeed</Text>

        {/* Create Post trigger - same design as AccPost */}
        <TouchableOpacity
          className="flex-row items-center bg-white rounded-2xl p-4 shadow-sm border border-dashed border-red-300 mb-4"
          activeOpacity={0.85}
          onPress={openPostModal}
        >
          <View className="w-11 h-11 rounded-full bg-gray-200 overflow-hidden items-center justify-center">
            {currentUserData?.profileImage ? (
              <Image source={{ uri: currentUserData.profileImage }} className="w-full h-full" resizeMode="cover" />
            ) : (
              <Ionicons name="person" size={20} color="#9ca3af" />
            )}
          </View>
          <View className="ml-3 flex-1">
            <Text className="text-base font-semibold text-gray-900">Create Post</Text>
            <Text className="text-sm text-gray-400 mt-0.5">What's on your mind, {myDisplayName.split(" ")[0]}?</Text>
          </View>
          <View className="w-9 h-9 rounded-full bg-red-600 items-center justify-center">
            <Ionicons name="add" size={20} color="#fff" />
          </View>
        </TouchableOpacity>

        {posts.length === 0 ? (
          <View className="bg-white rounded-2xl p-8 items-center shadow-sm border border-gray-200">
            <Ionicons name="document-text-outline" size={40} color="#9ca3af" />
            <Text className="text-gray-400 mt-3 text-center text-base">
              Wala pang post dito. Maging una sa pag-post!
            </Text>
          </View>
        ) : (
          <View style={{ gap: 12 }}>
            {posts.map((item) => {
              const likesEntries = Object.values(item.likes || {});
              const likesCount = likesEntries.length;
              const myEntry = currentUser ? (item.likes as any)?.[currentUser.uid] : undefined;
              const myReactionInfo = getReactionInfo(getReactionType(myEntry));
              const commentsCount = countAllComments(item.comments);

              const seenTypes = new Set<ReactionType>();
              const uniqueReactions: typeof REACTIONS = [];
              likesEntries.forEach((entry) => {
                const t = getReactionType(entry);
                if (t && !seenTypes.has(t)) {
                  seenTypes.add(t);
                  const info = getReactionInfo(t);
                  if (info) uniqueReactions.push(info);
                }
              });

              return (
                <View
                  key={`${item.authorUid}_${item.id}`}
                  className="bg-white rounded-2xl p-4 shadow-sm border border-gray-200"
                >
                  <View className="flex-row items-center mb-3">
                    <View className="w-10 h-10 rounded-full bg-gray-200 overflow-hidden items-center justify-center">
                      {item.authorImage ? (
                        <Image source={{ uri: item.authorImage }} className="w-full h-full" resizeMode="cover" />
                      ) : (
                        <Ionicons name="person" size={20} color="#9ca3af" />
                      )}
                    </View>
                    <View className="ml-3">
                      <Text className="font-bold text-gray-900">{item.authorName}</Text>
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

                  {!!item.text && (
                    <MentionText
                      text={item.text}
                      mentions={item.mentions || []}
                      style={{ color: "#374151", marginBottom: 12, lineHeight: 20 }}
                    />
                  )}

                  {!!item.images && item.images.length > 0 && (
                    <View className="flex-row flex-wrap mb-3" style={{ gap: 6 }}>
                      {item.images.map((uri, i) => (
                        <TouchableOpacity
                          key={i}
                          activeOpacity={0.92}
                          onPress={() => openImageViewer(item.images || [], i)}
                          style={{
                            width: item.images!.length === 1 ? "100%" : "48.5%",
                            height: item.images!.length === 1 ? 220 : 140,
                            borderRadius: 14,
                            overflow: "hidden",
                          }}
                        >
                          <Image
                            source={{ uri }}
                            style={{ width: "100%", height: "100%" }}
                            resizeMode="cover"
                          />
                        </TouchableOpacity>
                      ))}
                    </View>
                  )}

                  {/* Shared/quoted post preview - shows kung kaninong account ang orihinal na post */}
                  {item.isShared && item.sharedPost && (
                    <View className="bg-gray-50 border border-gray-200 rounded-xl p-3 mb-3">
                      <View className="flex-row items-center mb-2">
                        <View className="w-7 h-7 rounded-full bg-gray-200 overflow-hidden items-center justify-center">
                          {item.sharedPost.userImage ? (
                            <Image source={{ uri: item.sharedPost.userImage }} className="w-full h-full" resizeMode="cover" />
                          ) : (
                            <Ionicons name="person" size={14} color="#9ca3af" />
                          )}
                        </View>
                        <Text className="ml-2 text-xs font-semibold text-gray-600">
                          {item.sharedPost.userName || "Someone"}
                        </Text>
                      </View>
                      {!!item.sharedPost.text && (
                        <MentionText
                          text={item.sharedPost.text}
                          mentions={item.mentions || []}
                          style={{ color: "#374151", fontSize: 14, lineHeight: 20, marginBottom: 8 }}
                        />
                      )}
                      {!!item.sharedPost.images && item.sharedPost.images.length > 0 && (
                        <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                          {item.sharedPost.images.map((uri, i) => (
                            <TouchableOpacity
                              key={i}
                              activeOpacity={0.92}
                              onPress={() => openImageViewer(item.sharedPost?.images || [], i)}
                              style={{
                                width: item.sharedPost!.images!.length === 1 ? "100%" : "48.5%",
                                height: 110,
                                borderRadius: 10,
                                overflow: "hidden",
                              }}
                            >
                              <Image
                                source={{ uri }}
                                style={{ width: "100%", height: "100%" }}
                                resizeMode="cover"
                              />
                            </TouchableOpacity>
                          ))}
                        </View>
                      )}
                    </View>
                  )}

                  <View className="flex-row justify-between items-center pt-3 border-t border-gray-100">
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

                  {/* Like / Comment / Share row - pantay-pantay, may divider (kapareho ng AccPost) */}
                  <View className="flex-row items-stretch mt-2 pt-1 border-t border-gray-100">
                    <TouchableOpacity
                      className="flex-row items-center justify-center py-2.5"
                      style={{ flex: 1 }}
                      activeOpacity={0.7}
                      onPress={() => handleQuickToggle(item)}
                      onLongPress={(e) => openReactionPicker(item, e.nativeEvent.pageX, e.nativeEvent.pageY)}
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
                      onPress={() => openCommentModal(item)}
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
      </ScrollView>

      {/* CREATE POST MODAL - same design as AccPost */}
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
              {/* Text input with @mention hint */}
              <View style={{ position: "relative" }}>
                <View
                  style={{
                    backgroundColor: "#f9fafb",
                    borderWidth: 1,
                    borderColor: "#e5e7eb",
                    borderRadius: 16,
                    minHeight: 90,
                    marginBottom: mentionQuery !== null && filteredMentions.length > 0 ? 0 : 20,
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

                {/* @Mention dropdown */}
                {mentionQuery !== null && filteredMentions.length > 0 && (
                  <MentionDropdown friends={filteredMentions} onSelect={handleSelectMention} />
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

      {/* REACTION PICKER MODAL (para sa POST) */}
      <Modal
        visible={reactionPicker?.target.kind === "post"}
        transparent
        animationType="none"
        onRequestClose={closeReactionPicker}
      >
        <Pressable style={{ flex: 1 }} onPress={closeReactionPicker}>
          {reactionPicker?.target.kind === "post" && renderPickerBar()}
        </Pressable>
      </Modal>

      {/* COMMENT MODAL — reactions, replies, at picture */}
      <Modal visible={commentModalVisible} animationType="slide" transparent onRequestClose={closeCommentModal}>
        <View style={{ flex: 1 }}>
          <KeyboardAvoidingView
            style={{ flex: 1 }}
            behavior={Platform.OS === "ios" ? "padding" : undefined}
          >
            <View className="flex-1 bg-black/50 justify-end">
              <View className="bg-white rounded-t-3xl p-5" style={{ height: "78%" }}>
                <View className="flex-row items-center justify-between mb-3 pb-2 border-b border-gray-100">
                  <Text className="text-lg font-bold text-gray-900">
                    Comments{activePost ? ` (${countAllComments(activePost.comments)})` : ""}
                  </Text>
                  <TouchableOpacity onPress={closeCommentModal}>
                    <Ionicons name="close" size={22} color="#374151" />
                  </TouchableOpacity>
                </View>

                <ScrollView
                  className="flex-1 mb-2"
                  showsVerticalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                >
                  {commentList.length === 0 ? (
                    <Text className="text-center text-gray-400 mt-10">
                      Wala pang comments. Maging una sa pag-comment!
                    </Text>
                  ) : (
                    commentList.map((c) => {
                      const replies: ReplyItem[] = Object.keys(c.replies || {})
                        .map((key) => ({ ...(c.replies![key] as any), id: key }))
                        .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
                      const expanded = !!expandedComments[c.id];
                      const commentPath = `${commentsBasePath}/${c.id}`;

                      return (
                        <View key={c.id}>
                          <CommentBubble
                            item={c}
                            avatar={usersMap[c.userId]?.profileImage}
                            myUid={currentUser?.uid}
                            onToggleLike={() => handleToggleCommentLike(`${commentPath}/likes`, c.likes)}
                            onOpenPicker={(x, y) =>
                              openCommentReactionPicker(`${commentPath}/likes`, c.likes, x, y)
                            }
                            onReply={() => startReply(c.id, c.userName)}
                            onImagePress={(uri) => setCommentImagePreview(uri)}
                          />

                          {replies.length > 0 && !expanded && (
                            <TouchableOpacity
                              style={{ marginLeft: 42, marginBottom: 10, flexDirection: "row", alignItems: "center" }}
                              onPress={() => setExpandedComments((prev) => ({ ...prev, [c.id]: true }))}
                            >
                              <Ionicons name="return-down-forward-outline" size={16} color="#6b7280" />
                              <Text style={{ marginLeft: 4, fontSize: 13, fontWeight: "600", color: "#6b7280" }}>
                                View {replies.length} {replies.length === 1 ? "reply" : "replies"}
                              </Text>
                            </TouchableOpacity>
                          )}

                          {expanded &&
                            replies.map((r) => (
                              <CommentBubble
                                key={r.id}
                                isReply
                                item={r}
                                avatar={usersMap[r.userId]?.profileImage}
                                myUid={currentUser?.uid}
                                onToggleLike={() =>
                                  handleToggleCommentLike(`${commentPath}/replies/${r.id}/likes`, r.likes)
                                }
                                onOpenPicker={(x, y) =>
                                  openCommentReactionPicker(`${commentPath}/replies/${r.id}/likes`, r.likes, x, y)
                                }
                                onReply={() => startReply(c.id, r.userName, r.userName)}
                                onImagePress={(uri) => setCommentImagePreview(uri)}
                              />
                            ))}

                          {expanded && replies.length > 0 && (
                            <TouchableOpacity
                              style={{ marginLeft: 42, marginBottom: 10 }}
                              onPress={() => setExpandedComments((prev) => ({ ...prev, [c.id]: false }))}
                            >
                              <Text style={{ fontSize: 13, fontWeight: "600", color: "#9ca3af" }}>Hide replies</Text>
                            </TouchableOpacity>
                          )}
                        </View>
                      );
                    })
                  )}
                </ScrollView>

                {/* Replying-to bar */}
                {replyingTo && (
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      backgroundColor: "#f9fafb",
                      borderRadius: 12,
                      paddingHorizontal: 12,
                      paddingVertical: 8,
                      marginBottom: 6,
                    }}
                  >
                    <Text style={{ fontSize: 12, color: "#6b7280", flex: 1 }} numberOfLines={1}>
                      Replying to{" "}
                      <Text style={{ fontWeight: "700", color: "#111827" }}>{replyingTo.displayName}</Text>
                    </Text>
                    <TouchableOpacity onPress={() => setReplyingTo(null)}>
                      <Ionicons name="close-circle" size={18} color="#9ca3af" />
                    </TouchableOpacity>
                  </View>
                )}

                {/* Picture preview bago i-send */}
                {!!commentImage && (
                  <View style={{ marginBottom: 6, alignSelf: "flex-start" }}>
                    <Image
                      source={{ uri: commentImage }}
                      style={{ width: 90, height: 90, borderRadius: 12 }}
                      resizeMode="cover"
                    />
                    <TouchableOpacity
                      onPress={() => setCommentImage(null)}
                      style={{
                        position: "absolute",
                        top: 4,
                        right: 4,
                        width: 22,
                        height: 22,
                        borderRadius: 11,
                        backgroundColor: "rgba(0,0,0,0.6)",
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Ionicons name="close" size={14} color="#fff" />
                    </TouchableOpacity>
                  </View>
                )}

                <View className="flex-row items-center pt-2 border-t border-gray-100">
                  <TouchableOpacity
                    onPress={handlePickCommentImage}
                    activeOpacity={0.7}
                    className="w-10 h-10 rounded-full bg-gray-100 items-center justify-center mr-2"
                  >
                    <Ionicons name="image-outline" size={20} color="#dc2626" />
                  </TouchableOpacity>
                  <TextInput
                    ref={commentInputRef}
                    value={commentInput}
                    onChangeText={setCommentInput}
                    placeholder={replyingTo ? `Mag-reply kay ${replyingTo.displayName}...` : "Mag-comment..."}
                    placeholderTextColor="#9ca3af"
                    multiline
                    className="flex-1 bg-gray-100 rounded-full px-4 py-3 text-sm text-gray-900 mr-2"
                    style={{ maxHeight: 90 }}
                  />
                  <TouchableOpacity
                    className="bg-red-600 w-11 h-11 rounded-full items-center justify-center"
                    style={{ opacity: !commentInput.trim() && !commentImage ? 0.5 : 1 }}
                    onPress={handleSendComment}
                    disabled={sendingComment || (!commentInput.trim() && !commentImage)}
                  >
                    {sendingComment ? (
                      <ActivityIndicator color="#fff" size="small" />
                    ) : (
                      <Ionicons name="send" size={18} color="#fff" />
                    )}
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          </KeyboardAvoidingView>

          {/* Reaction picker para sa COMMENT/REPLY — overlay (hindi nested Modal) */}
          {reactionPicker?.target.kind === "comment" && (
            <Pressable
              style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, zIndex: 40 }}
              onPress={closeReactionPicker}
            >
              {renderPickerBar()}
            </Pressable>
          )}

          {/* Full-screen preview ng picture sa comment — overlay */}
          {!!commentImagePreview && (
            <View
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                zIndex: 50,
                backgroundColor: "#000",
                justifyContent: "center",
                alignItems: "center",
              }}
            >
              <Image
                source={{ uri: commentImagePreview }}
                style={{ width: SCREEN_WIDTH, height: SCREEN_HEIGHT }}
                resizeMode="contain"
              />
              <TouchableOpacity
                onPress={() => setCommentImagePreview(null)}
                activeOpacity={0.8}
                style={{
                  position: "absolute",
                  top: 45,
                  right: 16,
                  width: 42,
                  height: 42,
                  borderRadius: 21,
                  backgroundColor: "rgba(0,0,0,0.6)",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Ionicons name="close" size={25} color="#fff" />
              </TouchableOpacity>
            </View>
          )}
        </View>
      </Modal>

      {/* SHARE MODAL */}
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

              {/* Preview ng post na ishe-share, kasama kung kaninong account */}
              {sharingPost && (
                <View className="bg-gray-50 border border-gray-200 rounded-2xl p-3 mb-2">
                  <View className="flex-row items-center mb-2">
                    <View className="w-8 h-8 rounded-full bg-gray-200 overflow-hidden items-center justify-center">
                      {(sharingPost.isShared && sharingPost.sharedPost?.userImage
                        ? sharingPost.sharedPost.userImage
                        : sharingPost.authorImage) ? (
                        <Image
                          source={{
                            uri: sharingPost.isShared && sharingPost.sharedPost?.userImage
                              ? sharingPost.sharedPost.userImage
                              : sharingPost.authorImage,
                          }}
                          className="w-full h-full"
                          resizeMode="cover"
                        />
                      ) : (
                        <Ionicons name="person" size={16} color="#9ca3af" />
                      )}
                    </View>
                    <Text className="ml-2 text-sm font-semibold text-gray-900">
                      {sharingPost.isShared && sharingPost.sharedPost?.userName
                        ? sharingPost.sharedPost.userName
                        : sharingPost.authorName}
                    </Text>
                  </View>

                  {!!(sharingPost.isShared ? sharingPost.sharedPost?.text : sharingPost.text) && (
                    <Text className="text-sm text-gray-700 leading-5 mb-2" numberOfLines={4}>
                      {sharingPost.isShared ? sharingPost.sharedPost?.text : sharingPost.text}
                    </Text>
                  )}

                  {(() => {
                    const previewImages = sharingPost.isShared
                      ? sharingPost.sharedPost?.images || []
                      : sharingPost.images || [];
                    if (previewImages.length === 0) return null;
                    return (
                      <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                        {previewImages.slice(0, 4).map((uri, i) => (
                          <Image
                            key={i}
                            source={{ uri }}
                            style={{
                              width: previewImages.length === 1 ? "100%" : "48.5%",
                              height: 100,
                              borderRadius: 10,
                            }}
                            resizeMode="cover"
                          />
                        ))}
                      </View>
                    );
                  })()}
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

      {/* FULL-SCREEN IMAGE VIEWER */}
      <Modal
        visible={imageViewerVisible}
        animationType="fade"
        transparent={false}
        statusBarTranslucent
        onRequestClose={closeImageViewer}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: "#000",
            justifyContent: "center",
            alignItems: "center",
          }}
        >
          {/* Top bar */}
          <View
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              zIndex: 10,
              paddingTop: 45,
              paddingHorizontal: 16,
              paddingBottom: 14,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <View
              style={{
                backgroundColor: "rgba(0,0,0,0.55)",
                paddingHorizontal: 12,
                paddingVertical: 7,
                borderRadius: 18,
              }}
            >
              <Text style={{ color: "#fff", fontSize: 13, fontWeight: "600" }}>
                {viewerImages.length > 0 ? `${viewerIndex + 1} / ${viewerImages.length}` : ""}
              </Text>
            </View>

            <TouchableOpacity
              onPress={closeImageViewer}
              activeOpacity={0.8}
              style={{
                width: 42,
                height: 42,
                borderRadius: 21,
                backgroundColor: "rgba(0,0,0,0.6)",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Ionicons name="close" size={25} color="#fff" />
            </TouchableOpacity>
          </View>

          {/* Previous image */}
          {viewerImages.length > 1 && (
            <TouchableOpacity
              onPress={showPreviousImage}
              activeOpacity={0.7}
              style={{
                position: "absolute",
                left: 12,
                top: "50%",
                marginTop: -22,
                width: 44,
                height: 44,
                borderRadius: 22,
                backgroundColor: "rgba(0,0,0,0.5)",
                alignItems: "center",
                justifyContent: "center",
                zIndex: 10,
              }}
            >
              <Ionicons name="chevron-back" size={28} color="#fff" />
            </TouchableOpacity>
          )}

          {/* Image */}
          {viewerImages.length > 0 && (
            <Image
              source={{ uri: viewerImages[viewerIndex] }}
              style={{
                width: SCREEN_WIDTH,
                height: SCREEN_HEIGHT,
              }}
              resizeMode="contain"
            />
          )}

          {/* Next image */}
          {viewerImages.length > 1 && (
            <TouchableOpacity
              onPress={showNextImage}
              activeOpacity={0.7}
              style={{
                position: "absolute",
                right: 12,
                top: "50%",
                marginTop: -22,
                width: 44,
                height: 44,
                borderRadius: 22,
                backgroundColor: "rgba(0,0,0,0.5)",
                alignItems: "center",
                justifyContent: "center",
                zIndex: 10,
              }}
            >
              <Ionicons name="chevron-forward" size={28} color="#fff" />
            </TouchableOpacity>
          )}

          {/* Bottom hint */}
          <View
            style={{
              position: "absolute",
              bottom: 30,
              left: 0,
              right: 0,
              alignItems: "center",
            }}
          >
            <Text
              style={{
                color: "rgba(255,255,255,0.75)",
                fontSize: 12,
                backgroundColor: "rgba(0,0,0,0.45)",
                paddingHorizontal: 12,
                paddingVertical: 7,
                borderRadius: 15,
              }}
            >
              Tap the X or press Back to close
            </Text>
          </View>
        </View>
      </Modal>
    </View>
  );
};

// ───────────────────────────────────────────────────────────────────────────
// COMMENT / REPLY BUBBLE (Facebook-style: bubble, Like (hold = reactions), Reply)
// ───────────────────────────────────────────────────────────────────────────
const CommentBubble = ({
  item,
  avatar,
  isReply,
  myUid,
  onToggleLike,
  onOpenPicker,
  onReply,
  onImagePress,
}: {
  item: CommentItem | ReplyItem;
  avatar?: string;
  isReply?: boolean;
  myUid?: string;
  onToggleLike: () => void;
  onOpenPicker: (x: number, y: number) => void;
  onReply: () => void;
  onImagePress: (uri: string) => void;
}) => {
  const likesObj: any = item.likes || {};
  const entries = Object.values(likesObj);
  const myEntry = myUid ? likesObj[myUid] : undefined;
  const myInfo = getReactionInfo(getReactionType(myEntry));

  const seen = new Set<ReactionType>();
  const uniq: typeof REACTIONS = [];
  entries.forEach((entry) => {
    const t = getReactionType(entry);
    if (t && !seen.has(t)) {
      seen.add(t);
      const info = getReactionInfo(t);
      if (info) uniq.push(info);
    }
  });

  const size = isReply ? 26 : 34;
  const replyToName = (item as ReplyItem).replyToName;

  return (
    <View style={{ flexDirection: "row", marginBottom: 10, marginLeft: isReply ? 42 : 0 }}>
      <View
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: "#e5e7eb",
          overflow: "hidden",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {avatar ? (
          <Image source={{ uri: avatar }} style={{ width: "100%", height: "100%" }} resizeMode="cover" />
        ) : (
          <Ionicons name="person" size={size * 0.55} color="#9ca3af" />
        )}
      </View>

      <View style={{ flex: 1, marginLeft: 8, alignItems: "flex-start" }}>
        {/* Bubble */}
        <View
          style={{
            backgroundColor: "#f3f4f6",
            borderRadius: 16,
            paddingHorizontal: 12,
            paddingVertical: 8,
            maxWidth: "100%",
          }}
        >
          <Text style={{ fontSize: 12, fontWeight: "700", color: "#111827", marginBottom: 2 }}>
            {item.userName}
          </Text>

          {(!!item.text || !!replyToName) && (
            <Text style={{ fontSize: 14, color: "#1f2937", lineHeight: 19 }}>
              {!!replyToName && (
                <Text style={{ color: "#dc2626", fontWeight: "700" }}>@{replyToName} </Text>
              )}
              {item.text}
            </Text>
          )}

          {!!item.image && (
            <TouchableOpacity
              activeOpacity={0.9}
              onPress={() => onImagePress(item.image as string)}
              style={{ marginTop: item.text ? 8 : 4 }}
            >
              <Image
                source={{ uri: item.image }}
                style={{ width: 200, height: 200, borderRadius: 12, backgroundColor: "#e5e7eb" }}
                resizeMode="cover"
              />
            </TouchableOpacity>
          )}
        </View>

        {/* Actions: time · Like · Reply · reactions summary */}
        <View style={{ flexDirection: "row", alignItems: "center", marginTop: 4, marginLeft: 6 }}>
          <Text style={{ fontSize: 12, color: "#9ca3af", marginRight: 14 }}>{timeAgo(item.createdAt)}</Text>

          <TouchableOpacity
            onPress={onToggleLike}
            onLongPress={(e) => onOpenPicker(e.nativeEvent.pageX, e.nativeEvent.pageY)}
            delayLongPress={280}
            hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
          >
            <Text
              style={{
                fontSize: 12,
                fontWeight: "700",
                color: myInfo ? myInfo.color : "#6b7280",
              }}
            >
              {myInfo ? myInfo.label : "Like"}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={onReply}
            style={{ marginLeft: 14 }}
            hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
          >
            <Text style={{ fontSize: 12, fontWeight: "700", color: "#6b7280" }}>Reply</Text>
          </TouchableOpacity>

          {entries.length > 0 && (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                marginLeft: 14,
                backgroundColor: "#fff",
                borderRadius: 12,
                borderWidth: 1,
                borderColor: "#f3f4f6",
                paddingHorizontal: 6,
                paddingVertical: 2,
              }}
            >
              {uniq.slice(0, 3).map((r, idx) => (
                <Text key={r.id} style={{ fontSize: 11, marginLeft: idx === 0 ? 0 : -3 }}>
                  {r.emoji}
                </Text>
              ))}
              <Text style={{ fontSize: 11, color: "#6b7280", marginLeft: 4, fontWeight: "600" }}>
                {entries.length}
              </Text>
            </View>
          )}
        </View>
      </View>
    </View>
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
  if (names.length === 0) {
    return <Text style={style}>{text}</Text>;
  }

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
    <View style={{ position: "relative", minHeight: 80 }}>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor="#9ca3af"
        multiline
        style={{
          minHeight: 80,
          paddingHorizontal: 14,
          paddingVertical: 12,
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

export default Homepage;