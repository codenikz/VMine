import React, { useState, useEffect, useRef } from "react";
import {
  View,
  Text,
  Image,
  TouchableOpacity,
  TextInput,
  Modal,
  ActivityIndicator,
  Alert,
  Dimensions,
  ScrollView,
  StatusBar,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { router } from "expo-router";
import * as ImagePicker from "expo-image-picker";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  runOnJS,
} from "react-native-reanimated";
import { captureRef } from "react-native-view-shot";
import { auth, database, storage } from "../../firebase/firebase";
import { ref, set, get, remove } from "firebase/database";
import { ref as storageRef, uploadBytes, getDownloadURL, deleteObject } from "firebase/storage";

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get("window");

// Color options for text overlay
const TEXT_COLORS = [
  "#ffffff",
  "#000000",
  "#ef4444",
  "#f97316",
  "#eab308",
  "#22c55e",
  "#06b6d4",
  "#3b82f6",
  "#a855f7",
  "#ec4899",
];

// Sticker options (Meta style)
const STICKER_OPTIONS = [
  { id: "fire", type: "emoji", content: "🔥" },
  { id: "heart", type: "emoji", content: "❤️" },
  { id: "love", type: "emoji", content: "😍" },
  { id: "cool", type: "emoji", content: "😎" },
  { id: "party", type: "emoji", content: "🎉" },
  { id: "100", type: "emoji", content: "💯" },
  { id: "coffee", type: "emoji", content: "☕" },
  { id: "music", type: "emoji", content: "🎶" },
  { id: "star", type: "emoji", content: "🌟" },
  { id: "lightning", type: "emoji", content: "⚡" },
  { id: "pizza", type: "emoji", content: "🍕" },
  { id: "clock", type: "badge", label: "⏰ 5 HOURS", bg: "bg-red-500" },
  { id: "vibe", type: "badge", label: "✨ VIBES", bg: "bg-purple-600" },
  { id: "vmile", type: "badge", label: "🚀 VMILE", bg: "bg-blue-600" },
  { id: "mood", type: "badge", label: "💬 TODAY'S MOOD", bg: "bg-amber-500" },
  { id: "pin", type: "badge", label: "📍 PH", bg: "bg-emerald-600" },
];

// Filter presets
const FILTER_PRESETS = [
  { id: "normal", name: "Normal", overlay: "transparent" },
  { id: "warm", name: "Warm", overlay: "rgba(251, 146, 60, 0.18)" },
  { id: "cool", name: "Cool", overlay: "rgba(59, 130, 246, 0.18)" },
  { id: "sunset", name: "Sunset", overlay: "rgba(236, 72, 153, 0.22)" },
  { id: "vintage", name: "Vintage", overlay: "rgba(180, 83, 9, 0.20)" },
  { id: "noir", name: "Dark", overlay: "rgba(0, 0, 0, 0.35)" },
];

type TextBgStyle = "none" | "translucent" | "solid";

// Lahat ng nilalagay sa image (text, emoji, badge) ay iisang type
type EditorItem = {
  id: string;
  kind: "text" | "emoji" | "badge";
  content: string; // text o emoji
  label: string; // para sa badge
  bg: string; // tailwind class para sa badge
  color: string; // text color
  bgStyle: TextBgStyle; // text background style
  x: number; // translateX (px)
  y: number; // translateY (px)
  scale: number;
  rotation: number; // radians
};

type ItemChange = Partial<Pick<EditorItem, "x" | "y" | "scale" | "rotation">>;

/* ────────────────────────────────────────────────────────────────────────────
   TransformableItem
   - 1 daliri: i-drag
   - 2 daliri: pinch para lakihan/liitan, twist para i-rotate
   - Tap: edit (text lang)
   - I-drag papunta sa trash zone sa baba para i-delete
──────────────────────────────────────────────────────────────────────────── */
type TransformableItemProps = {
  item: EditorItem;
  deleteY: number;
  onChange: (id: string, changes: ItemChange) => void;
  onTap: (id: string) => void;
  onDelete: (id: string) => void;
  onDragState: (dragging: boolean, overTrash: boolean) => void;
  children: React.ReactNode;
};

function TransformableItem({
  item,
  deleteY,
  onChange,
  onTap,
  onDelete,
  onDragState,
  children,
}: TransformableItemProps) {
  const tx = useSharedValue(item.x);
  const ty = useSharedValue(item.y);
  const scale = useSharedValue(item.scale);
  const rotation = useSharedValue(item.rotation);

  const savedTx = useSharedValue(item.x);
  const savedTy = useSharedValue(item.y);
  const savedScale = useSharedValue(item.scale);
  const savedRotation = useSharedValue(item.rotation);

  const pan = Gesture.Pan()
    .minDistance(2)
    .onStart(() => {
      runOnJS(onDragState)(true, false);
    })
    .onUpdate((e) => {
      tx.value = savedTx.value + e.translationX;
      ty.value = savedTy.value + e.translationY;
      runOnJS(onDragState)(true, ty.value > deleteY);
    })
    .onEnd(() => {
      savedTx.value = tx.value;
      savedTy.value = ty.value;
      runOnJS(onDragState)(false, false);
      if (ty.value > deleteY) {
        runOnJS(onDelete)(item.id);
      } else {
        runOnJS(onChange)(item.id, { x: tx.value, y: ty.value });
      }
    });

  const pinch = Gesture.Pinch()
    .onUpdate((e) => {
      const next = savedScale.value * e.scale;
      scale.value = Math.min(Math.max(next, 0.4), 6);
    })
    .onEnd(() => {
      savedScale.value = scale.value;
      runOnJS(onChange)(item.id, { scale: scale.value });
    });

  const rotate = Gesture.Rotation()
    .onUpdate((e) => {
      rotation.value = savedRotation.value + e.rotation;
    })
    .onEnd(() => {
      savedRotation.value = rotation.value;
      runOnJS(onChange)(item.id, { rotation: rotation.value });
    });

  const tap = Gesture.Tap()
    .maxDuration(250)
    .onEnd((_e, success) => {
      if (success) runOnJS(onTap)(item.id);
    });

  const composed = Gesture.Exclusive(Gesture.Simultaneous(pan, pinch, rotate), tap);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: tx.value },
      { translateY: ty.value },
      { rotate: `${rotation.value}rad` },
      { scale: scale.value },
    ],
  }));

  return (
    <GestureDetector gesture={composed}>
      <Animated.View
        style={[{ position: "absolute", top: 0, left: 0, zIndex: 20 }, animatedStyle]}
      >
        {children}
      </Animated.View>
    </GestureDetector>
  );
}

export default function MydayEdit() {
  const currentUser = auth.currentUser;

  const [selectedImage, setSelectedImage] = useState<string | null>(null);
  const [currentUserData, setCurrentUserData] = useState<any>(null);
  const [isUploading, setIsUploading] = useState(false);

  // Ref ng layer na kukunan ng screenshot (image + filter + text + emoji)
  const captureViewRef = useRef<any>(null);

  // Lahat ng items sa canvas
  const [items, setItems] = useState<EditorItem[]>([]);

  // Text modal states
  const [isTextModalOpen, setIsTextModalOpen] = useState(false);
  const [inputText, setInputText] = useState("");
  const [textColor, setTextColor] = useState("#ffffff");
  const [textBgStyle, setTextBgStyle] = useState<TextBgStyle>("translucent");
  const [editingId, setEditingId] = useState<string | null>(null);

  // Stickers & Filters
  const [isStickerModalOpen, setIsStickerModalOpen] = useState(false);
  const [activeFilterIndex, setActiveFilterIndex] = useState(0);

  // Trash zone state
  const [isDragging, setIsDragging] = useState(false);
  const [isOverTrash, setIsOverTrash] = useState(false);

  const DELETE_Y = SCREEN_HEIGHT * 0.82;

  // Load user info for story metadata
  useEffect(() => {
    if (!currentUser) return;
    get(ref(database, `users/${currentUser.uid}`)).then((snap) => {
      if (snap.exists()) {
        setCurrentUserData(snap.val());
      }
    });

    // Auto prompt picker on first render
    openImagePicker();
  }, [currentUser]);

  // Image Picker (Gallery)
  const openImagePicker = async () => {
    try {
      const permissionResult = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permissionResult.granted) {
        Alert.alert("Permission Required", "Need photo library access to upload a story.");
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: false,
        quality: 0.85,
      });

      if (!result.canceled && result.assets && result.assets[0]?.uri) {
        setSelectedImage(result.assets[0].uri);
      }
    } catch (err) {
      console.error("Error picking image:", err);
    }
  };

  // Camera Picker
  const openCamera = async () => {
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        Alert.alert("Permission Required", "Need camera access to take a photo for your story.");
        return;
      }

      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ["images"],
        quality: 0.85,
      });

      if (!result.canceled && result.assets && result.assets[0]?.uri) {
        setSelectedImage(result.assets[0].uri);
      }
    } catch (err) {
      console.error("Error launching camera:", err);
    }
  };

  /* ── ITEM HELPERS ─────────────────────────────────────────────────────── */

  const newId = () => `${Date.now()}_${Math.floor(Math.random() * 100000)}`;

  const handleAddSticker = (item: any) => {
    const sticker: EditorItem = {
      id: newId(),
      kind: item.type === "emoji" ? "emoji" : "badge",
      content: item.content || "",
      label: item.label || "",
      bg: item.bg || "",
      color: "#ffffff",
      bgStyle: "none",
      x: SCREEN_WIDTH * 0.35,
      y: SCREEN_HEIGHT * 0.4 + (items.length % 6) * 30,
      scale: 1,
      rotation: 0,
    };
    setItems((prev) => [...prev, sticker]);
    setIsStickerModalOpen(false);
  };

  const handleItemChange = (id: string, changes: ItemChange) => {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...changes } : it)));
  };

  const handleItemDelete = (id: string) => {
    setItems((prev) => prev.filter((it) => it.id !== id));
  };

  const handleDragState = (dragging: boolean, overTrash: boolean) => {
    setIsDragging(dragging);
    setIsOverTrash(overTrash);
  };

  // Tap sa item: edit lang kung text
  const handleItemTap = (id: string) => {
    const it = items.find((i) => i.id === id);
    if (!it || it.kind !== "text") return;
    setEditingId(id);
    setInputText(it.content);
    setTextColor(it.color);
    setTextBgStyle(it.bgStyle);
    setIsTextModalOpen(true);
  };

  const openNewTextModal = () => {
    setEditingId(null);
    setInputText("");
    setIsTextModalOpen(true);
  };

  const handleConfirmText = () => {
    const trimmed = inputText.trim();

    if (editingId) {
      if (!trimmed) {
        handleItemDelete(editingId);
      } else {
        setItems((prev) =>
          prev.map((it) =>
            it.id === editingId
              ? { ...it, content: trimmed, color: textColor, bgStyle: textBgStyle }
              : it
          )
        );
      }
    } else if (trimmed) {
      const textItem: EditorItem = {
        id: newId(),
        kind: "text",
        content: trimmed,
        label: "",
        bg: "",
        color: textColor,
        bgStyle: textBgStyle,
        x: SCREEN_WIDTH * 0.15,
        y: SCREEN_HEIGHT * 0.35,
        scale: 1,
        rotation: 0,
      };
      setItems((prev) => [...prev, textItem]);
    }

    setEditingId(null);
    setInputText("");
    setIsTextModalOpen(false);
  };

  // Cycle filters
  const handleNextFilter = () => {
    setActiveFilterIndex((prev) => (prev + 1) % FILTER_PRESETS.length);
  };

  /* ── UPLOAD ───────────────────────────────────────────────────────────── */

  const uriToBlob = async (uri: string): Promise<Blob> => {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.onload = () => resolve(xhr.response);
      xhr.onerror = () => reject(new TypeError("Network request failed"));
      xhr.responseType = "blob";
      xhr.open("GET", uri, true);
      xhr.send(null);
    });
  };

  const handleShareStory = async () => {
    if (!currentUser || !selectedImage) return;

    try {
      setIsUploading(true);

      // I-bake ang image + filter + text + emoji sa iisang larawan
      if (!captureViewRef.current) {
        throw new Error("Canvas is not ready. Please try again.");
      }

      const flattenedUri = await captureRef(captureViewRef.current, {
        format: "jpg",
        quality: 0.9,
        result: "tmpfile",
      });

      const blob = await uriToBlob(flattenedUri);
      const storyId = `story_${Date.now()}`;
      const imagePath = `stories/${currentUser.uid}/${storyId}.jpg`;
      const fileRef = storageRef(storage, imagePath);

      await uploadBytes(fileRef, blob);
      const downloadUrl = await getDownloadURL(fileRef);

      const now = Date.now();
      const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;
      const expiresAt = now + FIVE_HOURS_MS;

      const userName =
        currentUserData?.firstName || currentUserData?.lastName
          ? `${currentUserData?.firstName || ""} ${currentUserData?.lastName || ""}`.trim()
          : currentUserData?.displayName || currentUserData?.name || "User";

      const storyData = {
        id: storyId,
        userId: currentUser.uid,
        userName,
        userImage: currentUserData?.profileImage || "",
        imageUrl: downloadUrl,
        storagePath: imagePath,
        // Naka-bake na sa image ang text, emoji, at filter
        text: "",
        stickers: [],
        filter: "normal",
        createdAt: now,
        expiresAt,
        views: {},
      };

      await set(ref(database, `stories/${currentUser.uid}/${storyId}`), storyData);

      // Clean up old expired stories
      const userStoriesSnap = await get(ref(database, `stories/${currentUser.uid}`));
      if (userStoriesSnap.exists()) {
        const storiesObj = userStoriesSnap.val();
        for (const key of Object.keys(storiesObj)) {
          const item = storiesObj[key];
          if (item.expiresAt && Date.now() > item.expiresAt) {
            await remove(ref(database, `stories/${currentUser.uid}/${key}`));
            if (item.storagePath) {
              deleteObject(storageRef(storage, item.storagePath)).catch(() => {});
            }
          }
        }
      }

      setIsUploading(false);
      Alert.alert("Success! 🎉", "Your story has been added to My Day! (Visible for 5 hours)", [
        { text: "OK", onPress: () => router.back() },
      ]);
    } catch (error: any) {
      setIsUploading(false);
      console.error("Failed to upload story:", error);
      Alert.alert("Upload Failed", error.message || "Could not publish your story. Please try again.");
    }
  };

  const handleDiscard = () => {
    if (selectedImage || items.length > 0) {
      Alert.alert("Discard Story?", "If you discard now, your edits will not be saved.", [
        { text: "Keep Editing", style: "cancel" },
        { text: "Discard", style: "destructive", onPress: () => router.back() },
      ]);
    } else {
      router.back();
    }
  };

  const activeFilter = FILTER_PRESETS[activeFilterIndex];

  /* ── RENDER ITEM CONTENT ──────────────────────────────────────────────── */

  const renderItemContent = (it: EditorItem) => {
    if (it.kind === "emoji") {
      return <Text style={{ fontSize: 46 }}>{it.content}</Text>;
    }

    if (it.kind === "badge") {
      return (
        <View className={`px-3 py-1.5 rounded-full ${it.bg || "bg-red-500"} shadow-md`}>
          <Text className="text-white font-extrabold text-sm">{it.label}</Text>
        </View>
      );
    }

    // text
    return (
      <View
        style={{
          maxWidth: SCREEN_WIDTH * 0.8,
          paddingHorizontal: 16,
          paddingVertical: 8,
          borderRadius: 16,
          alignItems: "center",
          backgroundColor:
            it.bgStyle === "translucent"
              ? "rgba(0,0,0,0.6)"
              : it.bgStyle === "solid"
              ? "#ffffff"
              : "transparent",
        }}
      >
        <Text
          style={{
            color: it.bgStyle === "solid" ? "#111827" : it.color,
            fontWeight: "800",
            fontSize: 22,
            textAlign: "center",
            ...(it.bgStyle === "none"
              ? {
                  textShadowColor: "rgba(0,0,0,0.8)",
                  textShadowOffset: { width: 1, height: 1 },
                  textShadowRadius: 3,
                }
              : {}),
          }}
        >
          {it.content}
        </Text>
      </View>
    );
  };

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <View className="flex-1 bg-black">
        <StatusBar barStyle="light-content" />

        {/* ── IMAGE CANVAS OR EMPTY PICKER ──────────────────────────────── */}
        {selectedImage ? (
          <View className="flex-1 relative justify-center items-center overflow-hidden">
            {/* ── CAPTURE LAYER: ito ang magiging final image ── */}
            <View
              ref={captureViewRef}
              collapsable={false}
              style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
            >
            {/* Main Story Image */}
            <Image source={{ uri: selectedImage }} className="w-full h-full" resizeMode="cover" />

            {/* Filter Tint Overlay */}
            {activeFilter.overlay !== "transparent" && (
              <View
                className="absolute inset-0"
                style={{ backgroundColor: activeFilter.overlay }}
                pointerEvents="none"
              />
            )}

            {/* Draggable / Resizable / Rotatable Items (text, emoji, badges) */}
            {items.map((it) => (
              <TransformableItem
                key={it.id}
                item={it}
                deleteY={DELETE_Y}
                onChange={handleItemChange}
                onTap={handleItemTap}
                onDelete={handleItemDelete}
                onDragState={handleDragState}
              >
                {renderItemContent(it)}
              </TransformableItem>
            ))}

            </View>
            {/* ── END CAPTURE LAYER ── */}

            {/* Trash Zone (lalabas habang nagda-drag) */}
            {isDragging && (
              <View
                pointerEvents="none"
                className="absolute bottom-24 self-center z-10 items-center justify-center"
              >
                <View
                  className={`w-16 h-16 rounded-full items-center justify-center border-2 ${
                    isOverTrash ? "bg-red-600 border-white" : "bg-black/60 border-white/40"
                  }`}
                  style={{ transform: [{ scale: isOverTrash ? 1.25 : 1 }] }}
                >
                  <Ionicons name="trash" size={28} color="white" />
                </View>
              </View>
            )}

            {/* Top Tools Bar */}
            {!isDragging && (
              <SafeAreaView className="absolute top-0 left-0 right-0 z-30 flex-row items-center justify-between px-4 pt-2">
                <TouchableOpacity
                  onPress={handleDiscard}
                  className="w-10 h-10 rounded-full bg-black/40 items-center justify-center border border-white/20"
                >
                  <Ionicons name="close" size={24} color="white" />
                </TouchableOpacity>

                <View className="flex-row items-center gap-2.5">
                  {/* Text Tool */}
                  <TouchableOpacity
                    onPress={openNewTextModal}
                    className="w-10 h-10 rounded-full bg-black/40 items-center justify-center border border-white/20"
                  >
                    <Text className="text-white font-black text-base">Aa</Text>
                  </TouchableOpacity>

                  {/* Stickers Tool */}
                  <TouchableOpacity
                    onPress={() => setIsStickerModalOpen(true)}
                    className="w-10 h-10 rounded-full bg-black/40 items-center justify-center border border-white/20"
                  >
                    <Ionicons name="happy-outline" size={22} color="white" />
                  </TouchableOpacity>

                  {/* Filter Tool */}
                  <TouchableOpacity
                    onPress={handleNextFilter}
                    className={`w-10 h-10 rounded-full items-center justify-center border border-white/20 ${
                      activeFilter.id !== "normal" ? "bg-amber-500" : "bg-black/40"
                    }`}
                  >
                    <Ionicons name="color-filter-outline" size={22} color="white" />
                  </TouchableOpacity>

                  {/* Change Image */}
                  <TouchableOpacity
                    onPress={openImagePicker}
                    className="w-10 h-10 rounded-full bg-black/40 items-center justify-center border border-white/20"
                  >
                    <Ionicons name="images-outline" size={20} color="white" />
                  </TouchableOpacity>
                </View>
              </SafeAreaView>
            )}

            {/* Filter Name Badge */}
            {!isDragging && activeFilter.id !== "normal" && (
              <SafeAreaView
                pointerEvents="none"
                className="absolute top-16 self-center z-20"
              >
                <View className="bg-black/60 px-3 py-1 rounded-full border border-white/20">
                  <Text className="text-white text-xs font-bold">{activeFilter.name} Filter</Text>
                </View>
              </SafeAreaView>
            )}

            {/* Bottom Action Footer */}
            {!isDragging && (
              <SafeAreaView className="absolute bottom-0 left-0 right-0 z-30 px-5 pb-5">
                {/* Hint + Expiry Note */}
                <View className="items-center mb-3 gap-2">
                  {items.length > 0 && (
                    <View className="bg-black/50 px-3 py-1 rounded-full">
                      <Text className="text-white/80 text-[11px]">
                        Drag • Pinch to resize • Twist to rotate • Tap text to edit
                      </Text>
                    </View>
                  )}
                  <View className="flex-row items-center bg-black/60 px-3 py-1 rounded-full border border-white/20">
                    <Ionicons name="time-outline" size={14} color="#f87171" />
                    <Text className="text-white text-xs font-medium ml-1.5">
                      Visible for <Text className="text-red-400 font-bold">5 Hours</Text> • Auto
                      Deletes
                    </Text>
                  </View>
                </View>

                <View className="flex-row items-center justify-between">
                  <TouchableOpacity
                    onPress={handleDiscard}
                    className="bg-white/20 px-5 py-3 rounded-full flex-row items-center border border-white/10"
                  >
                    <Ionicons name="trash-outline" size={18} color="white" />
                    <Text className="text-white font-semibold text-sm ml-2">Discard</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={handleShareStory}
                    disabled={isUploading}
                    activeOpacity={0.85}
                    className="bg-red-600 px-6 py-3.5 rounded-full flex-row items-center shadow-lg shadow-red-500/50"
                  >
                    {isUploading ? (
                      <>
                        <ActivityIndicator size="small" color="white" />
                        <Text className="text-white font-bold text-base ml-2">Posting...</Text>
                      </>
                    ) : (
                      <>
                        <Text className="text-white font-extrabold text-base mr-2">
                          Share to Story
                        </Text>
                        <Ionicons name="arrow-forward-circle" size={24} color="white" />
                      </>
                    )}
                  </TouchableOpacity>
                </View>
              </SafeAreaView>
            )}
          </View>
        ) : (
          /* Empty State / Select Photo */
          <SafeAreaView className="flex-1 justify-between px-6 py-6">
            <View className="flex-row items-center justify-between">
              <TouchableOpacity onPress={() => router.back()} className="p-2 -ml-2">
                <Ionicons name="close" size={28} color="white" />
              </TouchableOpacity>
              <Text className="text-white font-bold text-lg">Create Story</Text>
              <View className="w-8" />
            </View>

            <View className="items-center justify-center px-4">
              <View className="w-24 h-24 rounded-full bg-red-600/20 border-2 border-dashed border-red-500 items-center justify-center mb-6">
                <MaterialCommunityIcons name="image-plus" size={44} color="#ef4444" />
              </View>
              <Text className="text-white text-2xl font-black text-center mb-2">
                Add to Your Story
              </Text>
              <Text className="text-gray-400 text-sm text-center leading-5 mb-8">
                Share a photo with friends! Your My Day will be visible for 5 hours and
                automatically deleted from storage.
              </Text>

              <TouchableOpacity
                onPress={openImagePicker}
                activeOpacity={0.8}
                className="w-full bg-red-600 py-4 rounded-2xl flex-row items-center justify-center mb-3 shadow-lg shadow-red-600/40"
              >
                <Ionicons name="images" size={22} color="white" />
                <Text className="text-white font-bold text-base ml-3">Choose from Gallery</Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={openCamera}
                activeOpacity={0.8}
                className="w-full bg-gray-800 py-4 rounded-2xl flex-row items-center justify-center border border-gray-700"
              >
                <Ionicons name="camera" size={22} color="white" />
                <Text className="text-white font-bold text-base ml-3">Take a Photo</Text>
              </TouchableOpacity>
            </View>

            <View className="items-center">
              <Text className="text-gray-500 text-xs">Vmile • Meta My Day Feature</Text>
            </View>
          </SafeAreaView>
        )}

        {/* ── TEXT EDIT MODAL ("Aa") ────────────────────────────────────── */}
        <Modal visible={isTextModalOpen} transparent animationType="fade">
          <SafeAreaView className="flex-1 bg-black/85 justify-between px-5 py-4">
            <View className="flex-row items-center justify-between">
              <TouchableOpacity
                onPress={() => {
                  if (textBgStyle === "none") setTextBgStyle("translucent");
                  else if (textBgStyle === "translucent") setTextBgStyle("solid");
                  else setTextBgStyle("none");
                }}
                className="bg-white/20 px-3.5 py-1.5 rounded-full border border-white/20 flex-row items-center"
              >
                <Ionicons name="text" size={16} color="white" />
                <Text className="text-white text-xs font-bold ml-1.5 uppercase">{textBgStyle}</Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={handleConfirmText}
                className="bg-white px-5 py-1.5 rounded-full"
              >
                <Text className="text-black font-extrabold text-sm">Done</Text>
              </TouchableOpacity>
            </View>

            <View className="justify-center items-center my-auto">
              <TextInput
                autoFocus
                multiline
                value={inputText}
                onChangeText={setInputText}
                placeholder="Start typing..."
                placeholderTextColor="#9ca3af"
                style={{
                  color: textBgStyle === "solid" ? "#111827" : textColor,
                  fontSize: 28,
                  fontWeight: "800",
                  textAlign: "center",
                  backgroundColor:
                    textBgStyle === "translucent"
                      ? "rgba(0,0,0,0.6)"
                      : textBgStyle === "solid"
                      ? "#ffffff"
                      : "transparent",
                  paddingHorizontal: 20,
                  paddingVertical: 10,
                  borderRadius: 20,
                  maxWidth: SCREEN_WIDTH * 0.9,
                }}
              />
            </View>

            <View className="pb-4">
              <ScrollView horizontal showsHorizontalScrollIndicator={false} className="py-2">
                {TEXT_COLORS.map((c) => (
                  <TouchableOpacity
                    key={c}
                    onPress={() => setTextColor(c)}
                    style={{ backgroundColor: c }}
                    className={`w-9 h-9 rounded-full mr-3 items-center justify-center border-2 ${
                      textColor === c ? "border-white scale-110" : "border-gray-500"
                    }`}
                  >
                    {textColor === c && (
                      <Ionicons
                        name="checkmark"
                        size={18}
                        color={c === "#ffffff" ? "#000" : "#fff"}
                      />
                    )}
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>
          </SafeAreaView>
        </Modal>

        {/* ── STICKER PICKER MODAL (😊) ──────────────────────────────────── */}
        <Modal visible={isStickerModalOpen} transparent animationType="slide">
          <View className="flex-1 bg-black/60 justify-end">
            <View className="bg-gray-900 rounded-t-3xl p-5 border-t border-gray-800 max-h-[55%]">
              <View className="flex-row items-center justify-between pb-3 border-b border-gray-800">
                <Text className="text-white font-bold text-lg">Add Sticker / Emoji</Text>
                <TouchableOpacity onPress={() => setIsStickerModalOpen(false)}>
                  <Ionicons name="close-circle" size={26} color="#9ca3af" />
                </TouchableOpacity>
              </View>

              <ScrollView className="mt-4" showsVerticalScrollIndicator={false}>
                <Text className="text-gray-400 text-xs font-bold uppercase mb-2">
                  My Day Badges
                </Text>
                <View className="flex-row flex-wrap gap-2 mb-4">
                  {STICKER_OPTIONS.filter((s) => s.type === "badge").map((item) => (
                    <TouchableOpacity
                      key={item.id}
                      onPress={() => handleAddSticker(item)}
                      className={`px-3 py-2 rounded-full ${item.bg}`}
                    >
                      <Text className="text-white font-black text-xs">{item.label}</Text>
                    </TouchableOpacity>
                  ))}
                </View>

                <Text className="text-gray-400 text-xs font-bold uppercase mb-2">
                  Popular Emojis
                </Text>
                <View className="flex-row flex-wrap gap-4">
                  {STICKER_OPTIONS.filter((s) => s.type === "emoji").map((item) => (
                    <TouchableOpacity
                      key={item.id}
                      onPress={() => handleAddSticker(item)}
                      className="w-14 h-14 bg-gray-800/80 rounded-2xl items-center justify-center"
                    >
                      <Text style={{ fontSize: 32 }}>{item.content}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </ScrollView>
            </View>
          </View>
        </Modal>
      </View>
    </GestureHandlerRootView>
  );
}