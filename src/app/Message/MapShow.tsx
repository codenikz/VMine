import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  View, Text, Image, TouchableOpacity, Modal, FlatList, Switch,
  Alert, ActivityIndicator, Linking,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import MapView, {
  Marker,
  PROVIDER_GOOGLE,
  type NativeMapRef,
} from "../../components/NativeMap";
import * as Location from "expo-location";
import { router } from "expo-router";
import { auth, database } from "../../firebase/firebase";
import { ref, onValue, set, update, remove, serverTimestamp } from "firebase/database";

/* ── DATABASE SHAPE ──────────────────────────────────────────────────────────
   users/{uid}/mapShare = {
     enabled: true,
     latitude, longitude, updatedAt,
     visibleTo: { [friendUid]: true }    <- who is allowed to see the pin
   }
   - The location stays pinned until the user taps "Stop sharing" (mapShare is removed).
   - If the app is just closed, the last known location stays on the map.
──────────────────────────────────────────────────────────────────────────── */

type Pin = {
  uid: string; name: string; image?: string;
  latitude: number; longitude: number; updatedAt: number;
};

type FriendLite = { uid: string; name: string; image?: string };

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

const timeAgo = (ts: number): string => {
  if (!ts) return "";
  const mins = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
};

// ── Avatar pin on the map ────────────────────────────────────────────────────
const AvatarPin = ({ uri, border = "#ef4444" }: { uri?: string; border?: string }) => (
  <View style={{ alignItems: "center" }}>
    <View
      style={{
        width: 48, height: 48, borderRadius: 24, borderWidth: 3, borderColor: border,
        backgroundColor: "#e5e7eb", overflow: "hidden", alignItems: "center", justifyContent: "center",
      }}
    >
      {uri ? (
        <Image source={{ uri }} style={{ width: "100%", height: "100%" }} />
      ) : (
        <Ionicons name="person" size={22} color="#9ca3af" />
      )}
    </View>
    <View
      style={{
        width: 0, height: 0, borderLeftWidth: 6, borderRightWidth: 6, borderTopWidth: 9,
        borderLeftColor: "transparent", borderRightColor: "transparent", borderTopColor: border,
        marginTop: -1,
      }}
    />
  </View>
);

// ══════════════════════════════════════════════════════════════════════════════
export default function MapShow() {
  const currentUser = auth.currentUser;
  const mapRef = useRef<NativeMapRef>(null);
  const watchRef = useRef<Location.LocationSubscription | null>(null);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [shareModal, setShareModal] = useState(false);

  const [myData, setMyData] = useState<any>(null);
  const [friendUids, setFriendUids] = useState<string[]>([]);
  const [friendUsers, setFriendUsers] = useState<Record<string, any>>({});

  const myShare = myData?.mapShare;
  const isSharing = !!myShare?.enabled;
  const visibleTo: Record<string, boolean> = myShare?.visibleTo || {};

  // ── Load my data + friend uids ─────────────────────────────────────────────
  useEffect(() => {
    if (!currentUser) {
      setLoading(false);
      return;
    }
    const unsubMe = onValue(ref(database, `users/${currentUser.uid}`), (snap) => {
      setMyData(snap.exists() ? snap.val() : null);
      setLoading(false);
    });

    const unsubFriends = onValue(ref(database, `users/${currentUser.uid}/friend`), (snap) => {
      if (!snap.exists()) {
        setFriendUids([]);
        return;
      }
      const data = snap.val();
      const uids = Array.from(
        new Set(Object.keys(data).map((k) => (data[k]?.uid as string) || k))
      ).filter((u) => u && u !== currentUser.uid);
      setFriendUids((prev) =>
        prev.length === uids.length && prev.every((u, i) => u === uids[i]) ? prev : uids
      );
    });

    return () => {
      unsubMe();
      unsubFriends();
    };
  }, [currentUser]);

  // ── Live listener for each friend ──────────────────────────────────────────
  const friendUidsKey = friendUids.join(",");
  useEffect(() => {
    if (friendUids.length === 0) return;
    const unsubs = friendUids.map((uid) =>
      onValue(ref(database, `users/${uid}`), (snap) => {
        setFriendUsers((prev) => ({ ...prev, [uid]: snap.exists() ? snap.val() : null }));
      })
    );
    return () => unsubs.forEach((u) => u());
  }, [friendUidsKey]);

  // ── Friends list (for the "who can see" modal) ─────────────────────────────
  const friends: FriendLite[] = useMemo(
    () =>
      friendUids.map((uid) => ({
        uid,
        name: constructName(friendUsers[uid]),
        image: friendUsers[uid]?.profileImage || "",
      })),
    [friendUids, friendUsers]
  );

  // ── Pins: friends who are sharing and allow me to see them ─────────────────
  const pins: Pin[] = useMemo(() => {
    if (!currentUser) return [];
    const list: Pin[] = [];
    friendUids.forEach((uid) => {
      const u = friendUsers[uid];
      const s = u?.mapShare;
      if (
        s?.enabled &&
        typeof s.latitude === "number" &&
        typeof s.longitude === "number" &&
        s.visibleTo?.[currentUser.uid]
      ) {
        list.push({
          uid,
          name: constructName(u),
          image: u?.profileImage || "",
          latitude: s.latitude,
          longitude: s.longitude,
          updatedAt: typeof s.updatedAt === "number" ? s.updatedAt : 0,
        });
      }
    });
    return list;
  }, [friendUids, friendUsers, currentUser]);

  // ── Live-update my location while sharing and this screen is open ──────────
  useEffect(() => {
    if (!currentUser || !isSharing) return;
    let cancelled = false;

    (async () => {
      const { status } = await Location.getForegroundPermissionsAsync();
      if (status !== "granted" || cancelled) return;
      const sub = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.Balanced, distanceInterval: 30, timeInterval: 20000 },
        (pos) => {
          update(ref(database, `users/${currentUser.uid}/mapShare`), {
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }
      );
      if (cancelled) sub.remove();
      else watchRef.current = sub;
    })();

    return () => {
      cancelled = true;
      watchRef.current?.remove();
      watchRef.current = null;
    };
  }, [currentUser, isSharing]);

  // ── Actions ────────────────────────────────────────────────────────────────
  const startSharing = async () => {
    if (!currentUser) return;
    setBusy(true);
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== "granted") {
        Alert.alert(
          "Location permission needed",
          "Please allow location access so your pin can be shown to your friends.",
          [
            { text: "Cancel", style: "cancel" },
            { text: "Open Settings", onPress: () => Linking.openSettings() },
          ]
        );
        return;
      }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });

      // default: all friends can see (can be changed in the modal)
      const defaultVisible: Record<string, boolean> = {};
      friendUids.forEach((u) => (defaultVisible[u] = true));

      await set(ref(database, `users/${currentUser.uid}/mapShare`), {
        enabled: true,
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        updatedAt: serverTimestamp(),
        visibleTo: defaultVisible,
      });

      mapRef.current?.animateToRegion(
        { latitude: pos.coords.latitude, longitude: pos.coords.longitude, latitudeDelta: 0.02, longitudeDelta: 0.02 },
        600
      );
    } catch (err) {
      console.error("Start sharing failed:", err);
      Alert.alert("Error", "Could not share your location. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const stopSharing = () => {
    if (!currentUser) return;
    Alert.alert(
      "Stop sharing location?",
      "Your pin will disappear from all your friends' maps.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Stop sharing",
          style: "destructive",
          onPress: async () => {
            try {
              watchRef.current?.remove();
              watchRef.current = null;
              await remove(ref(database, `users/${currentUser.uid}/mapShare`));
              setShareModal(false);
            } catch (err) {
              console.error("Stop sharing failed:", err);
              Alert.alert("Error", "Could not remove your pin. Please try again.");
            }
          },
        },
      ]
    );
  };

  const toggleVisibleTo = async (friendUid: string, value: boolean) => {
    if (!currentUser) return;
    try {
      await update(ref(database, `users/${currentUser.uid}/mapShare/visibleTo`), {
        [friendUid]: value ? true : null,
      });
    } catch (err) {
      console.error("Toggle visibility failed:", err);
    }
  };

  const focusPin = (p: { latitude: number; longitude: number }) => {
    mapRef.current?.animateToRegion(
      { latitude: p.latitude, longitude: p.longitude, latitudeDelta: 0.01, longitudeDelta: 0.01 },
      500
    );
  };

  const focusMe = () => {
    if (isSharing && typeof myShare.latitude === "number") focusPin(myShare);
    else startSharing();
  };

  const fitAll = () => {
    const coords = pins.map((p) => ({ latitude: p.latitude, longitude: p.longitude }));
    if (isSharing && typeof myShare.latitude === "number") {
      coords.push({ latitude: myShare.latitude, longitude: myShare.longitude });
    }
    if (coords.length === 0) return;
    mapRef.current?.fitToCoordinates(coords, {
      edgePadding: { top: 120, right: 60, bottom: 220, left: 60 },
      animated: true,
    });
  };

  // auto-fit once when the first pins appear
  const didFit = useRef(false);
  useEffect(() => {
    if (!didFit.current && (pins.length > 0 || isSharing)) {
      didFit.current = true;
      setTimeout(fitAll, 500);
    }
  }, [pins.length, isSharing]);

  if (loading) {
    return (
      <SafeAreaView className="flex-1 bg-white justify-center items-center">
        <ActivityIndicator size="large" color="#dc2626" />
      </SafeAreaView>
    );
  }

  return (
    <View className="flex-1 bg-white">
      <MapView
        ref={mapRef}
        style={{ flex: 1 }}
        provider={PROVIDER_GOOGLE}
        initialRegion={{
          latitude: 14.1408, // Nagcarlan, Laguna (default when there are no pins yet)
          longitude: 121.4156,
          latitudeDelta: 0.5,
          longitudeDelta: 0.5,
        }}
        showsCompass={false}
        toolbarEnabled={false}
      >
        {/* Pin ko */}
        {isSharing && typeof myShare.latitude === "number" && (
          <Marker
            coordinate={{ latitude: myShare.latitude, longitude: myShare.longitude }}
            anchor={{ x: 0.5, y: 1 }}
            title="You"
          >
            <AvatarPin uri={myData?.profileImage} border="#2563eb" />
          </Marker>
        )}

        {/* Pins ng friends */}
        {pins.map((p) => (
          <Marker
            key={p.uid}
            coordinate={{ latitude: p.latitude, longitude: p.longitude }}
            anchor={{ x: 0.5, y: 1 }}
            title={p.name}
            description={timeAgo(p.updatedAt)}
          >
            <AvatarPin uri={p.image} />
          </Marker>
        ))}
      </MapView>

      {/* ── TOP BAR ── */}
      <SafeAreaView edges={["top"]} className="absolute top-0 left-0 right-0" pointerEvents="box-none">
        <View className="flex-row items-center justify-between px-4 pt-2" pointerEvents="box-none">
          <TouchableOpacity
            onPress={() => router.back()}
            className="w-11 h-11 rounded-full bg-white items-center justify-center shadow-md"
          >
            <Ionicons name="chevron-back" size={26} color="#111827" />
          </TouchableOpacity>

          <View className="bg-white px-4 py-2.5 rounded-full shadow-md">
            <Text className="text-[15px] font-extrabold text-gray-900">Share your Location</Text>
          </View>

          <TouchableOpacity
            onPress={() => setShareModal(true)}
            className="w-11 h-11 rounded-full bg-white items-center justify-center shadow-md"
          >
            <Ionicons name="settings-outline" size={22} color="#111827" />
          </TouchableOpacity>
        </View>
      </SafeAreaView>

      {/* ── MAP CONTROLS ── */}
      <View className="absolute right-4" style={{ bottom: 190 }}>
        <TouchableOpacity
          onPress={fitAll}
          className="w-11 h-11 rounded-full bg-white items-center justify-center shadow-md mb-3"
        >
          <Ionicons name="scan-outline" size={22} color="#111827" />
        </TouchableOpacity>
        <TouchableOpacity
          onPress={focusMe}
          className="w-11 h-11 rounded-full bg-white items-center justify-center shadow-md"
        >
          <Ionicons name="locate" size={22} color={isSharing ? "#2563eb" : "#6b7280"} />
        </TouchableOpacity>
      </View>

      {/* ── BOTTOM PANEL ── */}
      <SafeAreaView
        edges={["bottom"]}
        className="absolute bottom-0 left-0 right-0 bg-white rounded-t-3xl shadow-2xl"
      >
        <View className="px-5 pt-4 pb-2 flex-row items-center justify-between">
          <View>
            <Text className="text-base font-extrabold text-gray-900">
              {pins.length > 0 ? `${pins.length} friend${pins.length > 1 ? "s" : ""} sharing` : "No friends sharing yet"}
            </Text>
            <Text className="text-xs text-gray-500">
              {isSharing ? "Your pin is visible to selected friends" : "Share your location to appear on the map"}
            </Text>
          </View>

          {isSharing ? (
            <TouchableOpacity
              onPress={() => setShareModal(true)}
              className="px-4 py-2 rounded-full bg-red-50 border border-red-200"
            >
              <Text className="text-red-600 font-bold text-[13px]">Manage</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              onPress={startSharing}
              disabled={busy}
              className="px-4 py-2 rounded-full bg-red-600 flex-row items-center"
            >
              {busy ? (
                <ActivityIndicator size="small" color="white" />
              ) : (
                <>
                  <Ionicons name="location" size={14} color="white" />
                  <Text className="text-white font-bold text-[13px] ml-1">Share</Text>
                </>
              )}
            </TouchableOpacity>
          )}
        </View>

        {pins.length > 0 ? (
          <FlatList
            data={pins}
            horizontal
            keyExtractor={(p) => p.uid}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: 20, paddingVertical: 10 }}
            renderItem={({ item }) => (
              <TouchableOpacity className="mr-4 items-center" activeOpacity={0.7} onPress={() => focusPin(item)}>
                <View className="w-[60px] h-[60px] rounded-full border-[3px] border-red-500 overflow-hidden bg-gray-100 items-center justify-center">
                  {item.image ? (
                    <Image source={{ uri: item.image }} className="w-full h-full" />
                  ) : (
                    <Ionicons name="person" size={26} color="#9ca3af" />
                  )}
                </View>
                <Text className="text-[11px] font-bold text-gray-700 mt-1.5 w-[70px] text-center" numberOfLines={1}>
                  {item.name.split(" ")[0]}
                </Text>
                <Text className="text-[10px] text-gray-400">{timeAgo(item.updatedAt)}</Text>
              </TouchableOpacity>
            )}
          />
        ) : (
          <View className="px-5 pb-5 pt-1">
            <Text className="text-[13px] text-gray-500">
              Friends who share their location with you will appear here. Their pins stay on the map until they stop sharing.
            </Text>
          </View>
        )}
      </SafeAreaView>

      {/* ── SHARE SETTINGS MODAL ── */}
      <Modal visible={shareModal} transparent animationType="slide" onRequestClose={() => setShareModal(false)}>
        <View className="flex-1 bg-black/40 justify-end">
          <TouchableOpacity className="flex-1" activeOpacity={1} onPress={() => setShareModal(false)} />
          <View className="bg-white rounded-t-3xl px-5 pt-5 pb-8" style={{ maxHeight: "75%" }}>
            <View className="flex-row items-center justify-between mb-1">
              <Text className="text-lg font-extrabold text-gray-900">Location sharing</Text>
              <TouchableOpacity onPress={() => setShareModal(false)} className="p-1">
                <Ionicons name="close" size={24} color="#6b7280" />
              </TouchableOpacity>
            </View>
            <Text className="text-xs text-gray-500 mb-4">
              Your pin stays on the map until you stop sharing.
            </Text>

            {!isSharing ? (
              <TouchableOpacity
                onPress={startSharing}
                disabled={busy}
                className="bg-red-600 rounded-2xl py-3.5 items-center flex-row justify-center"
              >
                {busy ? (
                  <ActivityIndicator color="white" />
                ) : (
                  <>
                    <Ionicons name="location" size={18} color="white" />
                    <Text className="text-white font-bold text-base ml-2">Start sharing my location</Text>
                  </>
                )}
              </TouchableOpacity>
            ) : (
              <>
                <Text className="text-sm font-bold text-gray-800 mb-2">Who can see my pin</Text>
                <FlatList
                  data={friends}
                  keyExtractor={(f) => f.uid}
                  style={{ maxHeight: 320 }}
                  ListEmptyComponent={<Text className="text-gray-400 text-sm py-4">You don't have any friends yet.</Text>}
                  renderItem={({ item }) => (
                    <View className="flex-row items-center py-2.5">
                      <View className="w-11 h-11 rounded-full bg-gray-100 overflow-hidden items-center justify-center mr-3">
                        {item.image ? (
                          <Image source={{ uri: item.image }} className="w-full h-full" />
                        ) : (
                          <Ionicons name="person" size={20} color="#9ca3af" />
                        )}
                      </View>
                      <Text className="flex-1 text-[15px] font-semibold text-gray-800" numberOfLines={1}>
                        {item.name}
                      </Text>
                      <Switch
                        value={!!visibleTo[item.uid]}
                        onValueChange={(v) => toggleVisibleTo(item.uid, v)}
                        trackColor={{ true: "#fca5a5", false: "#e5e7eb" }}
                        thumbColor={visibleTo[item.uid] ? "#dc2626" : "#f9fafb"}
                      />
                    </View>
                  )}
                />

                <TouchableOpacity
                  onPress={stopSharing}
                  className="mt-4 border border-red-200 bg-red-50 rounded-2xl py-3.5 items-center"
                >
                  <Text className="text-red-600 font-bold text-base">Stop sharing & remove my pin</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}