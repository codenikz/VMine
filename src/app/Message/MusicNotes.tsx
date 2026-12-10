import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator, Alert, Animated, Easing, FlatList, Image, KeyboardAvoidingView,
  LayoutChangeEvent, Modal, PanResponder, Platform, SafeAreaView, ScrollView, Text,
  TextInput, TouchableOpacity, View,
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
  totalSec: number;
  artwork?: string;
  audioUrl: string;
  preview: boolean; // true = 30s preview only
  startSec?: number;
};

const IS_WEB = Platform.OS === "web";
const TTL = 10 * 60 * 60 * 1000; // note and music expire after 10 hours
const CLIP = 20;
const AUDIUS = "https://api.audius.co";
const APP = "VMessage";

const FILTERS = [
  { key: "top", label: "Top Hits PH" },
  { key: "week", label: "This Week" },
  { key: "month", label: "This Month" },
  { key: "Pop", label: "Pop" },
  { key: "Hip-Hop/Rap", label: "Hip-Hop" },
  { key: "R&B/Soul", label: "R&B" },
  { key: "Rock", label: "Rock" },
];

const BARS = Array.from({ length: 48 }, (_, i) => 14 + ((i * 37) % 29));

const fmt = (s: number) =>
  `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const https = (u?: string) => (u ? u.replace(/^http:/i, "https:") : "");
const timeLeft = (expiresAt: number, now: number) => {
  const mins = Math.max(0, Math.ceil((expiresAt - now) / 60000));
  return `${Math.floor(mins / 60)}h ${mins % 60}m left`;
};
const notify = (title: string, message = "") => {
  if (IS_WEB) window.alert(`${title}\n\n${message}`);
  else Alert.alert(title, message);
};

// ---------- Song sources ----------
const getJson = async (url: string) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Request failed: ${res.status}`);
  return res.json();
};

const fromAudius = async (path: string): Promise<Track[]> => {
  const json = await getJson(`${AUDIUS}/v1/tracks/${path}&limit=50&app_name=${APP}`);
  return (json.data || [])
    .filter((t: any) => t.is_streamable !== false && !t.is_delete && t.duration >= 60)
    .map((t: any) => ({
      id: `au_${t.id}`,
      title: t.title || "Untitled",
      artist: t.user?.name || "Unknown artist",
      totalSec: Number(t.duration),
      artwork: https(t.artwork?.["480x480"]) || undefined,
      audioUrl: `${AUDIUS}/v1/tracks/${t.id}/stream?app_name=${APP}`,
      preview: false,
    }));
};

const appleSearch = async (term: string): Promise<Track[]> => {
  const json = await getJson(
    `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&country=PH&entity=song&limit=30`
  );
  return (json.results || [])
    .filter((t: any) => t.previewUrl)
    .map((t: any) => ({
      id: `it_${t.trackId}`,
      title: t.trackName,
      artist: t.artistName,
      totalSec: 30,
      artwork: https(t.artworkUrl100).replace("100x100", "300x300") || undefined,
      audioUrl: https(t.previewUrl),
      preview: true,
    }));
};

const appleTop = async (): Promise<Track[]> => {
  const json = await getJson("https://itunes.apple.com/ph/rss/topsongs/limit=50/json");
  const list: Track[] = [];
  for (const e of ([] as any[]).concat(json.feed?.entry || [])) {
    const link = ([] as any[])
      .concat(e.link || [])
      .find((l: any) => l.attributes?.rel === "enclosure");
    if (!link) continue;
    list.push({
      id: `it_${e.id.attributes["im:id"]}`,
      title: e["im:name"].label,
      artist: e["im:artist"].label,
      totalSec: 30,
      artwork: https(e["im:image"]?.[2]?.label) || undefined,
      audioUrl: https(link.attributes.href),
      preview: true,
    });
  }
  return list;
};

// try each source until one returns songs
const firstWithSongs = async (sources: (() => Promise<Track[]>)[]): Promise<Track[]> => {
  let lastError: unknown = null;
  for (const source of sources) {
    try {
      const list = await source();
      if (list.length) return list;
    } catch (error) {
      lastError = error;
    }
  }
  if (lastError) throw lastError;
  return [];
};

const loadSongs = async (query: string, filter: string): Promise<Track[]> => {
  if (query) {
    const results = await Promise.allSettled([
      appleSearch(query),
      fromAudius(`search?query=${encodeURIComponent(query)}`),
    ]);
    if (results.every((r) => r.status === "rejected")) throw new Error("Search failed");
    return results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  }
  if (filter === "top") {
    return firstWithSongs([
      appleTop,
      () => appleSearch("OPM"),
      () => fromAudius("trending?time=week"),
    ]);
  }
  if (filter === "week" || filter === "month") return fromAudius(`trending?time=${filter}`);
  return fromAudius(`trending?time=week&genre=${encodeURIComponent(filter)}`);
};

// ---------- Vinyl disc ----------
function Disc({ size, artwork, spinning }: { size: number; artwork?: string; spinning: boolean }) {
  const spin = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!spinning) return;
    spin.setValue(0);
    const loop = Animated.loop(
      Animated.timing(spin, {
        toValue: 1,
        duration: 3500,
        easing: Easing.linear,
        useNativeDriver: !IS_WEB,
      })
    );
    loop.start();
    return () => loop.stop();
  }, [spinning, spin]);

  const circle = (d: number) => ({
    position: "absolute" as const,
    width: d,
    height: d,
    borderRadius: d / 2,
    top: (size - d) / 2,
    left: (size - d) / 2,
  });
  const rotate = spin.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });

  return (
    <Animated.View
      style={{
        width: size, height: size, borderRadius: size / 2,
        backgroundColor: "#18181b", transform: [{ rotate }],
      }}
    >
      {[0.9, 0.78, 0.66].map((r) => (
        <View key={r} style={[circle(size * r), { borderWidth: 1, borderColor: "#3f3f46" }]} />
      ))}
      <View
        style={[circle(size * 0.52), { backgroundColor: "#dc2626", overflow: "hidden", alignItems: "center", justifyContent: "center" }]}
      >
        {artwork ? (
          <Image source={{ uri: artwork }} style={{ width: "100%", height: "100%" }} />
        ) : (
          <Ionicons name="musical-notes" size={size * 0.2} color="white" />
        )}
      </View>
      <View style={[circle(size * 0.07), { backgroundColor: "white" }]} />
    </Animated.View>
  );
}

export default function MusicNotes() {
  const uid = auth.currentUser?.uid;
  const [note, setNote] = useState("");
  const [savedNote, setSavedNote] = useState("");
  const [noteExpiry, setNoteExpiry] = useState(0);
  const [music, setMusic] = useState<Track | null>(null);
  const [musicExpiry, setMusicExpiry] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [saving, setSaving] = useState(false);

  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("top");
  const [tracks, setTracks] = useState<Track[]>([]);
  const [loadingTracks, setLoadingTracks] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [reload, setReload] = useState(0);
  const [playing, setPlaying] = useState<string | null>(null);

  const [trim, setTrim] = useState<Track | null>(null);
  const [start, setStart] = useState(0);
  const [barWidth, setBarWidth] = useState(0);

  const playerRef = useRef<AudioPlayer | null>(null);
  const requestId = useRef(0);
  const left = useRef(new Animated.Value(0)).current;
  const widthRef = useRef(0);
  const totalRef = useRef(30);
  const startRef = useRef(0);
  const dragRef = useRef(0);

  // ---------- Audio ----------
  const stop = useCallback(() => {
    try {
      playerRef.current?.pause();
      playerRef.current?.remove();
    } catch {}
    playerRef.current = null;
    setPlaying(null);
  }, []);

  useEffect(() => {
    if (!IS_WEB) setAudioModeAsync({ playsInSilentMode: true }).catch(() => {});
    return stop;
  }, [stop]);

  // from = null plays the whole preview, a number plays a 20s clip
  const play = (key: string, track: Track, from: number | null) => {
    const same = playing === key;
    stop();
    if (same || !track.audioUrl) return;
    try {
      const player = createAudioPlayer({ uri: track.audioUrl });
      let seeking = !!from;
      let ready = !from;
      player.addListener("playbackStatusUpdate", async (s: any) => {
        if (playerRef.current !== player) return;
        if (seeking && s.isLoaded) {
          seeking = false;
          try {
            await player.seekTo(from as number);
          } catch {}
          ready = true;
          if (!IS_WEB && playerRef.current === player) player.play();
          return;
        }
        if (s.didJustFinish || (from !== null && ready && s.currentTime >= from + CLIP)) stop();
      });
      playerRef.current = player;
      setPlaying(key);
      // browsers require play() to run directly from the tap
      if (!from || IS_WEB) player.play();
    } catch (error) {
      console.error(error);
      notify("Error", "Unable to play this song.");
    }
  };

  // ---------- Songs ----------
  useEffect(() => {
    const id = ++requestId.current;
    setLoadingTracks(true);
    setLoadError("");
    const timer = setTimeout(async () => {
      try {
        const list = await loadSongs(search.trim(), filter);
        if (id === requestId.current) setTracks(list);
      } catch (error) {
        console.error(error);
        if (id === requestId.current) {
          setTracks([]);
          setLoadError(error instanceof Error ? error.message : "Unknown error");
        }
      } finally {
        if (id === requestId.current) setLoadingTracks(false);
      }
    }, 400);
    return () => clearTimeout(timer);
  }, [search, filter, reload]);

  // ---------- Saved note and music ----------
  useEffect(() => {
    if (!uid) return;
    get(ref(database, `users/${uid}`))
      .then((snap) => {
        const user = snap.val() || {};
        if (user.note) {
          setSavedNote(user.note);
          setNote(user.note);
          setNoteExpiry(Number(user.noteExpiresAt) || Date.now() + TTL);
        }
        const m = user.music;
        if (m?.id) {
          setMusic({ ...m, totalSec: Number(m.totalSec) || 30, preview: !!m.preview });
          setMusicExpiry(Number(m.expiresAt) || Number(m.selectedAt || 0) + TTL);
        }
        setNow(Date.now());
      })
      .catch((error) => console.error(error));
  }, [uid]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!uid) return;
    const time = Date.now();
    if (savedNote && noteExpiry <= time) {
      setSavedNote("");
      setNote("");
      update(ref(database, `users/${uid}`), {
        note: null, noteCreatedAt: null, noteExpiresAt: null,
      }).catch(console.error);
    }
    if (music && musicExpiry <= time) {
      stop();
      setMusic(null);
      remove(ref(database, `users/${uid}/music`)).catch(console.error);
    }
  }, [now, uid, savedNote, noteExpiry, music, musicExpiry, stop]);

  const saveNote = async () => {
    if (!uid) return notify("Login required", "Please log in first.");
    const value = note.trim();
    const time = Date.now();
    try {
      await update(ref(database, `users/${uid}`), {
        note: value || null,
        noteCreatedAt: value ? time : null,
        noteExpiresAt: value ? time + TTL : null,
      });
      setSavedNote(value);
      setNoteExpiry(time + TTL);
      setNow(time);
      notify("Saved", value ? "Your note will disappear after 10 hours." : "Note removed.");
    } catch (error) {
      console.error(error);
      notify("Error", "Unable to save your note.");
    }
  };

  const saveMusic = async () => {
    if (!trim) return;
    if (!uid) return notify("Login required", "Please log in first.");
    stop();
    setSaving(true);
    const time = Date.now();
    const chosen = { ...trim, startSec: startRef.current };
    try {
      await update(ref(database, `users/${uid}`), {
        music: {
          ...chosen,
          artwork: chosen.artwork || null,
          durationSec: CLIP,
          selectedAt: time,
          expiresAt: time + TTL,
        },
      });
      setMusic(chosen);
      setMusicExpiry(time + TTL);
      setNow(time);
      setTrim(null);
    } catch (error) {
      console.error(error);
      notify("Error", "Unable to save your music.");
    } finally {
      setSaving(false);
    }
  };

  const removeMusic = async () => {
    if (!uid) return;
    stop();
    try {
      await remove(ref(database, `users/${uid}/music`));
      setMusic(null);
    } catch (error) {
      console.error(error);
      notify("Error", "Unable to remove your music.");
    }
  };

  // ---------- Trimmer ----------
  const move = (x: number) => {
    const w = widthRef.current;
    const total = totalRef.current;
    if (!w) return;
    const max = Math.max(0, w - (w * CLIP) / total);
    const l = Math.min(max, Math.max(0, x));
    left.setValue(l);
    startRef.current = Math.round((l / w) * total * 10) / 10;
    setStart(startRef.current);
  };

  const openTrim = (track: Track) => {
    stop();
    totalRef.current = Math.max(CLIP, track.totalSec);
    startRef.current = track.startSec || 0;
    setStart(startRef.current);
    setTrim(track);
  };

  const closeTrim = () => {
    stop();
    setTrim(null);
  };

  const onBarLayout = (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    widthRef.current = w;
    setBarWidth(w);
    move((startRef.current / totalRef.current) * w);
  };

  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        stop();
        const w = widthRef.current;
        const size = (w * CLIP) / totalRef.current;
        const x = e.nativeEvent.locationX;
        const current = (startRef.current / totalRef.current) * w;
        dragRef.current = x >= current && x <= current + size ? current : x - size / 2;
        move(dragRef.current);
      },
      onPanResponderMove: (_, g) => move(dragRef.current + g.dx),
    })
  ).current;

  const header = (
    <View>
      {/* Turntable card */}
      <View className="bg-gray-900 rounded-3xl p-5 items-center mb-5">
        {savedNote ? (
          <View className="bg-white rounded-2xl px-4 py-2 mb-3 max-w-[260px]">
            <Text className="text-sm font-semibold text-gray-900 text-center">{savedNote}</Text>
            <Text className="text-[10px] text-red-600 text-center mt-1">{timeLeft(noteExpiry, now)}</Text>
          </View>
        ) : null}
        <Disc size={180} artwork={music?.artwork} spinning={playing === "disc"} />
        <Text className="text-white text-base font-extrabold mt-4" numberOfLines={1}>
          {music ? music.title : "No song on your disc yet"}
        </Text>
        <Text className="text-gray-400 text-xs mt-1" numberOfLines={1}>
          {music ? `${music.artist}, ${timeLeft(musicExpiry, now)}` : "Choose one below"}
        </Text>
        {music ? (
          <View className="flex-row items-center mt-3">
            <TouchableOpacity onPress={() => play("disc", music, music.startSec || 0)} className="bg-red-600 px-5 py-2.5 rounded-full mr-2">
              <Text className="text-white text-xs font-bold">{playing === "disc" ? "Stop" : "Play"}</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => openTrim(music)} className="bg-gray-700 px-4 py-2.5 rounded-full mr-2">
              <Text className="text-white text-xs font-bold">Adjust</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={removeMusic} className="px-3 py-2.5">
              <Text className="text-red-400 text-xs font-bold">Remove</Text>
            </TouchableOpacity>
          </View>
        ) : null}
      </View>

      {/* Note input */}
      <View className="bg-red-50 rounded-2xl p-3 mb-5">
        <TextInput
          value={note}
          onChangeText={setNote}
          placeholder="What's on your mind?"
          placeholderTextColor="#9ca3af"
          maxLength={100}
          multiline
          className="min-h-[60px] text-gray-900"
        />
        <View className="flex-row items-center justify-between">
          <Text className="text-xs text-gray-500">{note.length}/100, lasts 10 hours</Text>
          <TouchableOpacity onPress={saveNote} className="bg-red-600 px-4 py-2 rounded-full">
            <Text className="text-white text-xs font-bold">Save note</Text>
          </TouchableOpacity>
        </View>
      </View>

      <TextInput
        value={search}
        onChangeText={setSearch}
        placeholder="Search songs or artists..."
        placeholderTextColor="#9ca3af"
        autoCorrect={false}
        className="bg-gray-100 rounded-xl px-4 py-3 mb-3 text-gray-900"
      />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        {FILTERS.map((f) => (
          <TouchableOpacity
            key={f.key}
            onPress={() => {
              setSearch("");
              setFilter(f.key);
            }}
            className={`mr-2 mb-2 px-4 py-2 rounded-full ${filter === f.key ? "bg-red-600" : "bg-gray-100"}`}
          >
            <Text className={`text-xs font-bold ${filter === f.key ? "text-white" : "text-gray-600"}`}>{f.label}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>
      {loadingTracks ? <ActivityIndicator color="#dc2626" style={{ marginVertical: 12 }} /> : null}
    </View>
  );

  const windowWidth = trim ? (barWidth * CLIP) / Math.max(CLIP, trim.totalSec) : 0;

  const emptyList: React.ReactElement = (
    <View className="items-center py-8">
      {loadingTracks ? null : (
        <View className="items-center">
          <Text className="text-center text-gray-500">
            {loadError ? "Songs could not load." : "No songs found."}
          </Text>
          {loadError ? (
            <Text className="text-center text-[11px] text-gray-400 mt-1">{loadError}</Text>
          ) : null}
          <TouchableOpacity
            onPress={() => setReload((n) => n + 1)}
            className="bg-red-600 px-5 py-2.5 rounded-full mt-3"
          >
            <Text className="text-white text-xs font-bold">Try again</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );

  return (
    <SafeAreaView className="flex-1 bg-white">
      <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View className="flex-row items-center px-5 py-3 border-b border-gray-100">
          <TouchableOpacity onPress={() => router.back()} className="mr-3 p-1">
            <Ionicons name="chevron-back" size={26} color="#111827" />
          </TouchableOpacity>
          <Text className="text-xl font-extrabold text-gray-900">Notes & Music</Text>
        </View>

        <FlatList
          data={loadingTracks ? [] : tracks}
          keyExtractor={(item, index) => `${item.id}-${index}`}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: 20, width: "100%", maxWidth: 640, alignSelf: "center" }}
          ListHeaderComponent={header}
          ListEmptyComponent={emptyList}
          renderItem={({ item }) => (
            <View className="flex-row items-center py-3 border-b border-gray-100">
              <TouchableOpacity onPress={() => play(item.id, item, null)}>
                <Disc size={52} artwork={item.artwork} spinning={playing === item.id} />
              </TouchableOpacity>
              <View className="flex-1 mx-3">
                <Text className="text-sm font-bold text-gray-900" numberOfLines={1}>{item.title}</Text>
                <Text className="text-xs text-gray-500" numberOfLines={1}>
                  {item.artist}, {item.preview ? "30s preview" : fmt(item.totalSec)}
                </Text>
              </View>
              <TouchableOpacity onPress={() => openTrim(item)} className="bg-gray-900 px-4 py-2 rounded-full">
                <Text className="text-white text-xs font-bold">Choose</Text>
              </TouchableOpacity>
            </View>
          )}
        />
      </KeyboardAvoidingView>

      <Modal visible={!!trim} transparent animationType="slide" onRequestClose={closeTrim}>
        <View className="flex-1 justify-end bg-black/50">
          {trim ? (
            <View className="bg-white rounded-t-3xl p-5 items-center" style={{ width: "100%", maxWidth: 640, alignSelf: "center" }}>
              <TouchableOpacity onPress={closeTrim} className="self-end">
                <Ionicons name="close" size={24} color="#111827" />
              </TouchableOpacity>
              <Disc size={120} artwork={trim.artwork} spinning={playing === "clip"} />
              <Text className="text-base font-bold text-gray-900 mt-3" numberOfLines={1}>{trim.title}</Text>
              <Text className="text-2xl font-extrabold text-gray-900 mt-2 mb-3">
                {fmt(start)} to {fmt(start + CLIP)}
              </Text>

              <View
                onLayout={onBarLayout}
                {...pan.panHandlers}
                style={[
                  { width: "100%", height: 64, borderRadius: 16, backgroundColor: "#f3f4f6", overflow: "hidden" },
                  IS_WEB ? ({ cursor: "pointer", touchAction: "none", userSelect: "none" } as any) : null,
                ]}
              >
                <View pointerEvents="none" className="flex-row items-center justify-between h-full px-1">
                  {BARS.map((h, i) => (
                    <View key={i} style={{ width: 3, height: h, borderRadius: 2, backgroundColor: "#9ca3af" }} />
                  ))}
                </View>
                <Animated.View
                  pointerEvents="none"
                  style={{
                    position: "absolute", top: 0, bottom: 0, left: 0, width: windowWidth,
                    borderWidth: 3, borderColor: "#dc2626", borderRadius: 16,
                    backgroundColor: "rgba(220,38,38,0.2)", transform: [{ translateX: left }],
                  }}
                />
              </View>
              <Text className="text-xs text-gray-500 mt-2">Drag to pick your 20 seconds</Text>

              <View className="flex-row w-full mt-4 mb-3">
                <TouchableOpacity onPress={() => play("clip", trim, startRef.current)} className="flex-1 bg-gray-900 py-3.5 rounded-full items-center mr-2">
                  <Text className="text-white font-bold text-sm">{playing === "clip" ? "Stop" : "Play clip"}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={saveMusic} disabled={saving} className="flex-1 bg-red-600 py-3.5 rounded-full items-center">
                  {saving ? <ActivityIndicator color="white" /> : <Text className="text-white font-bold text-sm">Use this clip</Text>}
                </TouchableOpacity>
              </View>
            </View>
          ) : null}
        </View>
      </Modal>
    </SafeAreaView>
  );
}