import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  KeyboardAvoidingView,
  LayoutChangeEvent,
  Modal,
  PanResponder,
  Platform,
  SafeAreaView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { createAudioPlayer, setAudioModeAsync, AudioPlayer } from "expo-audio";
import { get, ref, remove, update } from "firebase/database";
import { auth, database } from "../../firebase/firebase";

type Track = {
  id: string;
  title: string;
  artist: string;
  duration: string;
  artwork?: string;
  audioUrl: string;
  startSec?: number; // saved start of the 20s clip
};

const IS_WEB = Platform.OS === "web";

const NOTE_DURATION_MS = 10 * 60 * 60 * 1000;
const DEEZER = "https://api.deezer.com";
const ITUNES = "https://itunes.apple.com";
// Public CORS proxy, used only as a last-resort fallback on web
const CORS_PROXY = "https://api.allorigins.win/raw?url=";

const PREVIEW_SECONDS = 30; // preview length (Deezer / iTunes)
const CLIP_SECONDS = 20; // max length for profile music
const MAX_START = PREVIEW_SECONDS - CLIP_SECONDS; // 10

const fmt = (s: number) => {
  const total = Math.max(0, Math.floor(s));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
};

const clamp = (v: number, min: number, max: number) =>
  Math.min(max, Math.max(min, v));

// Alert.alert does nothing on web, so use window.alert there
const notify = (title: string, message?: string) => {
  if (IS_WEB) {
    if (typeof window !== "undefined") {
      window.alert(message ? `${title}\n\n${message}` : title);
    }
  } else {
    Alert.alert(title, message);
  }
};

// Hosted web pages are HTTPS, so audio/image URLs must be HTTPS too
const https = (url?: string | null) =>
  url ? url.replace(/^http:\/\//i, "https://") : "";

const mapDeezerTrack = (t: any): Track => ({
  id: String(t.id),
  title: t.title_short || t.title,
  artist: t.artist?.name || "Unknown artist",
  duration: "0:30 preview",
  artwork: https(t.album?.cover_medium || t.album?.cover) || undefined,
  audioUrl: https(t.preview),
});

const mapItunesTrack = (t: any): Track => ({
  id: String(t.trackId),
  title: t.trackName,
  artist: t.artistName || "Unknown artist",
  duration: "0:30 preview",
  artwork:
    https(t.artworkUrl100 || t.artworkUrl60)?.replace(
      /\/\d+x\d+bb\./,
      "/300x300bb."
    ) || undefined,
  audioUrl: https(t.previewUrl),
});

// Decorative waveform bars for the trimmer
const WAVE_BARS = Array.from({ length: 30 }, (_, i) =>
  Math.round((Math.sin(i * 1.7) + Math.cos(i * 0.6) + 2.4) * 8 + 8)
);

// ---------- Track sources ----------
const fetchFromItunes = async (query: string): Promise<Track[]> => {
  const term = query || "top hits";
  const url = `${ITUNES}/search?term=${encodeURIComponent(
    term
  )}&media=music&entity=song&limit=30`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`iTunes ${res.status}`);
  const json = await res.json();
  return (json.results || [])
    .filter((t: any) => t.previewUrl && t.trackId)
    .map(mapItunesTrack);
};

const fetchFromDeezer = async (
  query: string,
  useProxy: boolean
): Promise<Track[]> => {
  const base = query
    ? `${DEEZER}/search?q=${encodeURIComponent(query)}&limit=30`
    : `${DEEZER}/chart/0/tracks?limit=30`;
  const url = useProxy ? `${CORS_PROXY}${encodeURIComponent(base)}` : base;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Deezer ${res.status}`);
  const json = await res.json();
  return (json.data || []).filter((t: any) => t.preview).map(mapDeezerTrack);
};

export default function MusicNotes() {
  const uid = auth.currentUser?.uid;
  const [note, setNote] = useState("");
  const [savedNote, setSavedNote] = useState("");
  const [noteExpiresAt, setNoteExpiresAt] = useState<number | null>(null);
  const [selectedTrack, setSelectedTrack] = useState<Track | null>(null);
  const [savingNote, setSavingNote] = useState(false);
  const [savingMusic, setSavingMusic] = useState(false);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState("");
  const [tracks, setTracks] = useState<Track[]>([]);
  const [loadingTracks, setLoadingTracks] = useState(false);
  const [playingId, setPlayingId] = useState<string | null>(null);

  // Trimmer state
  const [trimTrack, setTrimTrack] = useState<Track | null>(null);
  const [trimStart, setTrimStart] = useState(0);
  const [clipPlaying, setClipPlaying] = useState(false);
  const [timelineWidth, setTimelineWidth] = useState(0);

  const playerRef = useRef<AudioPlayer | null>(null);
  const requestId = useRef(0);
  const trimStartRef = useRef(0);
  const timelineWidthRef = useRef(0);
  const dragStartRef = useRef(0);

  // ---------- Audio ----------
  const stopPlayer = useCallback(() => {
    try {
      playerRef.current?.pause();
      playerRef.current?.remove();
    } catch {}
    playerRef.current = null;
    setPlayingId(null);
    setClipPlaying(false);
  }, []);

  useEffect(() => {
    if (!IS_WEB) {
      setAudioModeAsync({ playsInSilentMode: true }).catch(() => {});
    }
    return () => stopPlayer();
  }, [stopPlayer]);

  const togglePreview = (track: Track) => {
    if (!track.audioUrl) {
      notify("No preview", "This song has no preview available.");
      return;
    }
    if (playingId === track.id) {
      stopPlayer();
      return;
    }
    stopPlayer();
    try {
      const player = createAudioPlayer({ uri: https(track.audioUrl) });
      player.addListener("playbackStatusUpdate", (status: any) => {
        if (status.didJustFinish) stopPlayer();
      });
      player.play();
      playerRef.current = player;
      setPlayingId(track.id);
    } catch (error) {
      console.error("Playback error:", error);
      notify("Error", "Unable to play this song.");
    }
  };

  // Plays only the selected 20s window
  const playClip = (track: Track, start: number) => {
    if (clipPlaying) {
      stopPlayer();
      return;
    }
    stopPlayer();
    try {
      const player = createAudioPlayer({ uri: https(track.audioUrl) });
      const end = start + CLIP_SECONDS;
      let seeked = start <= 0;

      player.addListener("playbackStatusUpdate", async (status: any) => {
        if (!seeked && status.isLoaded) {
          seeked = true;
          try {
            await player.seekTo(start);
          } catch {}
          // On web play() was already called from the tap (autoplay policy)
          if (!IS_WEB) player.play();
          return;
        }
        if (
          status.didJustFinish ||
          (seeked && status.currentTime != null && status.currentTime >= end)
        ) {
          stopPlayer();
        }
      });

      playerRef.current = player;
      setClipPlaying(true);
      // Web browsers only allow audio started directly from a user tap,
      // so start immediately there and seek once the audio has loaded.
      if (start <= 0 || IS_WEB) player.play();
    } catch (error) {
      console.error("Clip playback error:", error);
      notify("Error", "Unable to play this song.");
    }
  };

  // ---------- Trimmer ----------
  const updateTrimStart = (value: number) => {
    const v = Math.round(clamp(value, 0, MAX_START) * 10) / 10;
    trimStartRef.current = v;
    setTrimStart(v);
  };

  const openTrimmer = (track: Track) => {
    if (!track.audioUrl) {
      notify("No preview", "This song has no preview available.");
      return;
    }
    stopPlayer();
    updateTrimStart(track.startSec ?? 0);
    setTrimTrack(track);
  };

  const closeTrimmer = () => {
    stopPlayer();
    setTrimTrack(null);
  };

  const onTimelineLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    timelineWidthRef.current = w;
    setTimelineWidth(w);
  };

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: () => {
        stopPlayer();
        dragStartRef.current = trimStartRef.current;
      },
      onPanResponderMove: (_, g) => {
        const w = timelineWidthRef.current || 1;
        const deltaSec = (g.dx / w) * PREVIEW_SECONDS;
        updateTrimStart(dragStartRef.current + deltaSec);
      },
    })
  ).current;

  const windowWidth = (timelineWidth * CLIP_SECONDS) / PREVIEW_SECONDS;
  const windowLeft = (timelineWidth * trimStart) / PREVIEW_SECONDS;

  // ---------- Fetch songs ----------
  const fetchTracks = useCallback(async (query: string) => {
    const id = ++requestId.current;
    setLoadingTracks(true);
    try {
      let list: Track[] = [];

      if (IS_WEB) {
        // Deezer blocks direct browser requests (CORS), so use iTunes first
        try {
          list = await fetchFromItunes(query);
        } catch (e) {
          console.warn("iTunes failed, trying Deezer via proxy:", e);
          list = await fetchFromDeezer(query, true);
        }
      } else {
        list = await fetchFromDeezer(query, false);
      }

      if (id !== requestId.current) return;
      setTracks(list);
    } catch (error) {
      console.error("Failed to fetch tracks:", error);
      if (id === requestId.current) {
        notify("Error", "Unable to load songs. Please check your internet connection.");
      }
    } finally {
      if (id === requestId.current) setLoadingTracks(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => fetchTracks(search.trim()), 400);
    return () => clearTimeout(t);
  }, [search, fetchTracks]);

  // ---------- Load user note/music ----------
  useEffect(() => {
    let mounted = true;
    const load = async () => {
      if (!uid) {
        setLoading(false);
        return;
      }
      try {
        const snapshot = await get(ref(database, `users/${uid}`));
        if (!mounted || !snapshot.exists()) return;
        const user = snapshot.val() || {};
        const expiry = Number(user.noteExpiresAt || 0);

        if (user.note && expiry && Date.now() >= expiry) {
          await update(ref(database, `users/${uid}`), {
            note: null,
            noteCreatedAt: null,
            noteExpiresAt: null,
          });
          if (!mounted) return;
        } else {
          setSavedNote(user.note || "");
          setNote(user.note || "");
          setNoteExpiresAt(expiry || null);
        }

        if (user.music?.id) {
          setSelectedTrack({
            id: user.music.id,
            title: user.music.title || "Selected music",
            artist: user.music.artist || "",
            duration: "Saved",
            artwork: user.music.artwork || undefined,
            audioUrl: user.music.audioUrl || "",
            startSec: Number(user.music.startSec || 0),
          });
        }
      } catch (error) {
        console.error("Failed to load notes/music:", error);
        notify("Error", "Unable to load Notes and Music. Please try again.");
      } finally {
        if (mounted) setLoading(false);
      }
    };
    load();
    return () => {
      mounted = false;
    };
  }, [uid]);

  useEffect(() => {
    if (!noteExpiresAt) return;
    const timer = setInterval(() => {
      if (Date.now() >= noteExpiresAt) {
        setSavedNote("");
        setNote("");
        setNoteExpiresAt(null);
      }
    }, 30_000);
    return () => clearInterval(timer);
  }, [noteExpiresAt]);

  // ---------- Actions ----------
  const saveNote = async () => {
    if (!uid) {
      notify("Login required", "Please log in to save a note.");
      return;
    }
    const value = note.trim();
    if (value.length > 100) {
      notify("Too long", "Notes are limited to 100 characters.");
      return;
    }
    setSavingNote(true);
    try {
      if (!value) {
        await update(ref(database, `users/${uid}`), {
          note: null,
          noteCreatedAt: null,
          noteExpiresAt: null,
        });
        setSavedNote("");
        setNoteExpiresAt(null);
      } else {
        const createdAt = Date.now();
        const expiresAt = createdAt + NOTE_DURATION_MS;
        await update(ref(database, `users/${uid}`), {
          note: value,
          noteCreatedAt: createdAt,
          noteExpiresAt: expiresAt,
        });
        setSavedNote(value);
        setNoteExpiresAt(expiresAt);
      }
      notify("Saved", value ? "Your note will disappear after 10 hours." : "Note removed.");
    } catch (error) {
      console.error("Failed to save note:", error);
      notify("Error", "Unable to save your note. Please try again.");
    } finally {
      setSavingNote(false);
    }
  };

  const saveTrimmedMusic = async () => {
    if (!trimTrack) return;
    if (!uid) {
      notify("Login required", "Please log in to choose music.");
      return;
    }
    const track = trimTrack;
    const startSec = trimStartRef.current;
    stopPlayer();
    setSavingMusic(true);
    try {
      await update(ref(database, `users/${uid}`), {
        music: {
          id: track.id,
          title: track.title,
          artist: track.artist,
          artwork: track.artwork || null,
          audioUrl: track.audioUrl,
          startSec,
          durationSec: CLIP_SECONDS,
          selectedAt: Date.now(),
        },
      });
      setSelectedTrack({ ...track, startSec });
      setTrimTrack(null);
      notify(
        "Music updated",
        `${track.title} (${fmt(startSec)} – ${fmt(startSec + CLIP_SECONDS)}) is now on your profile.`
      );
    } catch (error) {
      console.error("Failed to save music:", error);
      notify("Error", "Unable to save your music. Please try again.");
    } finally {
      setSavingMusic(false);
    }
  };

  const clearMusic = async () => {
    if (!uid) return;
    try {
      await remove(ref(database, `users/${uid}/music`));
      setSelectedTrack(null);
    } catch (error) {
      console.error("Failed to remove music:", error);
      notify("Error", "Unable to remove your music.");
    }
  };

  const remainingTime = noteExpiresAt
    ? Math.max(0, Math.ceil((noteExpiresAt - Date.now()) / 3_600_000))
    : 0;

  if (loading) {
    return (
      <SafeAreaView className="flex-1 bg-white items-center justify-center">
        <ActivityIndicator size="large" color="#dc2626" />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-white">
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View className="flex-row items-center px-5 pt-3 pb-4 border-b border-gray-100">
          <TouchableOpacity
            onPress={() => {
              stopPlayer();
              router.back();
            }}
            className="mr-3 p-1"
          >
            <Ionicons name="chevron-back" size={27} color="#111827" />
          </TouchableOpacity>
          <View className="flex-1">
            <Text className="text-xl font-extrabold text-gray-900">Notes & Music</Text>
            <Text className="text-xs text-gray-500 mt-0.5">Share a thought and a song on your profile</Text>
          </View>
          <Ionicons name="musical-notes" size={23} color="#dc2626" />
        </View>

        <FlatList
          data={tracks}
          keyExtractor={(item) => item.id}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            padding: 20,
            paddingBottom: 40,
            width: "100%",
            maxWidth: 640,
            alignSelf: "center",
          }}
          ListHeaderComponent={
            <>
              <View className="bg-red-50 border border-red-100 rounded-3xl p-4 mb-6">
                <View className="flex-row items-center justify-between mb-3">
                  <Text className="text-base font-extrabold text-gray-900">Your Note</Text>
                  <View className="flex-row items-center bg-white px-2.5 py-1 rounded-full">
                    <Ionicons name="time-outline" size={13} color="#dc2626" />
                    <Text className="text-[11px] font-bold text-red-600 ml-1">10 hours</Text>
                  </View>
                </View>
                <TextInput
                  value={note}
                  onChangeText={setNote}
                  placeholder="What's on your mind?"
                  placeholderTextColor="#9ca3af"
                  multiline
                  maxLength={100}
                  textAlignVertical="top"
                  className="min-h-[92px] bg-white rounded-2xl border border-red-100 p-3 text-gray-900"
                />
                <View className="flex-row items-center justify-between mt-2">
                  <Text className="text-xs text-gray-500">{note.length}/100</Text>
                  <TouchableOpacity
                    onPress={saveNote}
                    disabled={savingNote}
                    className="bg-red-600 px-5 py-2.5 rounded-full"
                  >
                    {savingNote ? (
                      <ActivityIndicator color="white" />
                    ) : (
                      <Text className="text-white font-bold text-sm">Save Note</Text>
                    )}
                  </TouchableOpacity>
                </View>
                {savedNote ? (
                  <View className="mt-3 bg-white/80 rounded-xl p-3">
                    <Text className="text-[10px] font-extrabold text-gray-500 uppercase">Current profile note</Text>
                    <Text className="text-sm font-semibold text-gray-900 mt-1">{savedNote}</Text>
                    <Text className="text-[11px] text-red-600 mt-1">
                      {remainingTime > 0 ? `Expires in about ${remainingTime} hour(s)` : "Expiring soon"}
                    </Text>
                  </View>
                ) : null}
              </View>

              <View className="flex-row items-center justify-between mb-3">
                <View>
                  <Text className="text-base font-extrabold text-gray-900">
                    {search.trim() ? "Search Results" : "Trending Now"}
                  </Text>
                  <Text className="text-xs text-gray-500 mt-0.5">Tap play to preview, then choose (max 20 sec)</Text>
                </View>
                {selectedTrack ? (
                  <TouchableOpacity onPress={clearMusic}>
                    <Text className="text-xs font-bold text-red-600">Remove</Text>
                  </TouchableOpacity>
                ) : null}
              </View>

              {selectedTrack ? (
                <View className="flex-row items-center bg-gray-900 rounded-2xl p-3 mb-4">
                  {selectedTrack.artwork ? (
                    <Image source={{ uri: selectedTrack.artwork }} className="w-11 h-11 rounded-xl" />
                  ) : (
                    <View className="w-11 h-11 rounded-xl bg-red-500 items-center justify-center">
                      <Ionicons name="musical-notes" size={22} color="white" />
                    </View>
                  )}
                  <View className="flex-1 ml-3">
                    <Text className="text-white font-bold" numberOfLines={1}>{selectedTrack.title}</Text>
                    <Text className="text-gray-300 text-xs mt-0.5" numberOfLines={1}>
                      {selectedTrack.artist} · {fmt(selectedTrack.startSec ?? 0)} – {fmt((selectedTrack.startSec ?? 0) + CLIP_SECONDS)}
                    </Text>
                  </View>
                  <TouchableOpacity
                    onPress={() => openTrimmer(selectedTrack)}
                    className="bg-white/15 px-3 py-1.5 rounded-full mr-2"
                  >
                    <Text className="text-white text-xs font-bold">Adjust</Text>
                  </TouchableOpacity>
                  <Ionicons name="checkmark-circle" size={22} color="#4ade80" />
                </View>
              ) : null}

              <View className="flex-row items-center bg-gray-100 rounded-xl px-3 mb-3">
                <Ionicons name="search" size={18} color="#9ca3af" />
                <TextInput
                  value={search}
                  onChangeText={setSearch}
                  placeholder="Search songs or artists..."
                  placeholderTextColor="#9ca3af"
                  className="flex-1 py-3 px-2 text-gray-900"
                  autoCorrect={false}
                />
                {search ? (
                  <TouchableOpacity onPress={() => setSearch("")}>
                    <Ionicons name="close-circle" size={18} color="#9ca3af" />
                  </TouchableOpacity>
                ) : null}
              </View>

              {loadingTracks ? (
                <ActivityIndicator color="#dc2626" style={{ marginVertical: 12 }} />
              ) : null}
            </>
          }
          renderItem={({ item }) => {
            const isSelected = selectedTrack?.id === item.id;
            const isPlaying = playingId === item.id;
            return (
              <View className="flex-row items-center py-3 border-b border-gray-100">
                <TouchableOpacity onPress={() => togglePreview(item)} activeOpacity={0.8}>
                  <View className="w-12 h-12 rounded-xl bg-red-50 items-center justify-center overflow-hidden">
                    {item.artwork ? (
                      <Image source={{ uri: item.artwork }} className="w-12 h-12" />
                    ) : (
                      <Ionicons name="musical-note" size={23} color="#dc2626" />
                    )}
                    <View className="absolute inset-0 items-center justify-center bg-black/30">
                      <Ionicons name={isPlaying ? "pause" : "play"} size={20} color="white" />
                    </View>
                  </View>
                </TouchableOpacity>
                <View className="flex-1 ml-3">
                  <Text className="text-sm font-bold text-gray-900" numberOfLines={1}>{item.title}</Text>
                  <Text className="text-xs text-gray-500 mt-0.5" numberOfLines={1}>
                    {item.artist} · {item.duration}
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={() => openTrimmer(item)}
                  disabled={savingMusic}
                  className={`px-4 py-2 rounded-full ${isSelected ? "bg-green-100" : "bg-gray-900"}`}
                >
                  <Text className={`text-xs font-bold ${isSelected ? "text-green-700" : "text-white"}`}>
                    {isSelected ? "Selected" : "Choose"}
                  </Text>
                </TouchableOpacity>
              </View>
            );
          }}
          ListEmptyComponent={
            <View>
              {!loadingTracks ? (
                <Text className="text-center text-gray-500 py-8">No music found.</Text>
              ) : null}
            </View>
          }
          ListFooterComponent={
            <Text className="text-[11px] leading-4 text-gray-400 mt-5">
              Song previews (30 sec) provided by Deezer and Apple. Your profile music plays up to 20 seconds. Full-length playback requires a licensed music service.
            </Text>
          }
        />
      </KeyboardAvoidingView>

      {/* ---------- Trimmer sheet ---------- */}
      <Modal
        visible={!!trimTrack}
        transparent
        animationType="slide"
        onRequestClose={closeTrimmer}
      >
        <View className="flex-1 justify-end bg-black/50">
          <View
            className="bg-white rounded-t-3xl px-5 pt-5 pb-8"
            style={{ width: "100%", maxWidth: 640, alignSelf: "center" }}
          >
            <View className="flex-row items-center justify-between mb-4">
              <Text className="text-lg font-extrabold text-gray-900">Adjust your clip</Text>
              <TouchableOpacity onPress={closeTrimmer} className="p-1">
                <Ionicons name="close" size={24} color="#111827" />
              </TouchableOpacity>
            </View>

            {trimTrack ? (
              <View className="flex-row items-center mb-5">
                {trimTrack.artwork ? (
                  <Image source={{ uri: trimTrack.artwork }} className="w-14 h-14 rounded-xl" />
                ) : (
                  <View className="w-14 h-14 rounded-xl bg-red-50 items-center justify-center">
                    <Ionicons name="musical-note" size={26} color="#dc2626" />
                  </View>
                )}
                <View className="flex-1 ml-3">
                  <Text className="text-base font-bold text-gray-900" numberOfLines={1}>{trimTrack.title}</Text>
                  <Text className="text-xs text-gray-500 mt-0.5" numberOfLines={1}>{trimTrack.artist}</Text>
                </View>
              </View>
            ) : null}

            {/* Timeline */}
            <View
              onLayout={onTimelineLayout}
              className="h-16 rounded-2xl bg-gray-100 overflow-hidden justify-center"
            >
              <View className="flex-row items-center justify-between px-1">
                {WAVE_BARS.map((h, i) => (
                  <View
                    key={i}
                    style={{ height: h, width: 3, borderRadius: 2, backgroundColor: "#d1d5db" }}
                  />
                ))}
              </View>

              {/* Draggable 20s window */}
              <View
                {...panResponder.panHandlers}
                style={[
                  {
                    position: "absolute",
                    top: 0,
                    bottom: 0,
                    left: windowLeft,
                    width: windowWidth,
                    borderWidth: 3,
                    borderColor: "#dc2626",
                    borderRadius: 14,
                    backgroundColor: "rgba(220,38,38,0.15)",
                  },
                  IS_WEB ? ({ cursor: "grab", touchAction: "none" } as any) : null,
                ]}
              />
            </View>

            <View className="flex-row justify-between mt-2">
              <Text className="text-[11px] text-gray-400">0:00</Text>
              <Text className="text-[11px] text-gray-400">{fmt(PREVIEW_SECONDS)}</Text>
            </View>

            <View className="items-center mt-3">
              <Text className="text-sm font-extrabold text-gray-900">
                {fmt(trimStart)} – {fmt(trimStart + CLIP_SECONDS)}
              </Text>
              <Text className="text-xs text-gray-500 mt-0.5">{CLIP_SECONDS} seconds · drag to move</Text>
            </View>

            {/* Fine adjust */}
            <View className="flex-row items-center justify-center mt-4">
              <TouchableOpacity
                onPress={() => {
                  stopPlayer();
                  updateTrimStart(trimStartRef.current - 1);
                }}
                className="flex-row items-center bg-gray-100 px-4 py-2.5 rounded-full mr-3"
              >
                <Ionicons name="remove" size={16} color="#111827" />
                <Text className="text-xs font-bold text-gray-900 ml-1">1s</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => trimTrack && playClip(trimTrack, trimStartRef.current)}
                className="flex-row items-center bg-gray-900 px-5 py-2.5 rounded-full mr-3"
              >
                <Ionicons name={clipPlaying ? "pause" : "play"} size={16} color="white" />
                <Text className="text-xs font-bold text-white ml-1.5">
                  {clipPlaying ? "Stop" : "Play clip"}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  stopPlayer();
                  updateTrimStart(trimStartRef.current + 1);
                }}
                className="flex-row items-center bg-gray-100 px-4 py-2.5 rounded-full"
              >
                <Ionicons name="add" size={16} color="#111827" />
                <Text className="text-xs font-bold text-gray-900 ml-1">1s</Text>
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              onPress={saveTrimmedMusic}
              disabled={savingMusic}
              className="bg-red-600 py-3.5 rounded-full items-center mt-6"
            >
              {savingMusic ? (
                <ActivityIndicator color="white" />
              ) : (
                <Text className="text-white font-extrabold text-sm">Use this clip</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}