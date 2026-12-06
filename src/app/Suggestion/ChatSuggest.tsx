import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  View,
  Text,
  Image,
  FlatList,
  TouchableOpacity,
  ActivityIndicator,
  Animated,
  Easing,
  LayoutAnimation,
  RefreshControl,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { auth, database } from "../../firebase/firebase";
import { ref, get, update } from "firebase/database";

type Chatmate = {
  uid: string;
  displayName?: string;
  age?: string | number;
  profileImage?: string;
  bio?: string;
  followingCount: number;
};

const CARD_MARGIN = 16;

// ── Helper to resolve the correct name from Firebase ────────────────────────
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

// ── "Scanning for chatmates" loader ─────────────────────────────────────────
const RadarLoader = () => {
  const pulse1 = useRef(new Animated.Value(0)).current;
  const pulse2 = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const run = (value: Animated.Value, delay: number) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(delay),
          Animated.timing(value, {
            toValue: 1,
            duration: 1800,
            easing: Easing.out(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(value, {
            toValue: 0,
            duration: 0,
            useNativeDriver: true,
          }),
        ])
      ).start();

    run(pulse1, 0);
    run(pulse2, 900);
  }, [pulse1, pulse2]);

  const ringStyle = (value: Animated.Value) => ({
    position: "absolute" as const,
    width: 120,
    height: 120,
    borderRadius: 60,
    borderWidth: 2,
    borderColor: "#e11d48", // Rose 600
    opacity: value.interpolate({ inputRange: [0, 1], outputRange: [0.6, 0] }),
    transform: [
      { scale: value.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }) },
    ],
  });

  return (
    <View className="flex-1 items-center justify-center">
      <View
        className="items-center justify-center"
        style={{ width: 120, height: 120 }}
      >
        <Animated.View style={ringStyle(pulse1)} />
        <Animated.View style={ringStyle(pulse2)} />
        <View className="w-16 h-16 rounded-full bg-rose-600 items-center justify-center shadow-lg shadow-rose-300">
          <Ionicons name="heart" size={28} color="#fff" />
        </View>
      </View>
      <Text className="text-gray-500 mt-6 font-medium tracking-wider">
        Scanning for chatmates...
      </Text>
    </View>
  );
};

const ChatSuggest = () => {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [chatmates, setChatmates] = useState<Chatmate[]>([]);
  const [sendingIds, setSendingIds] = useState<string[]>([]);
  const [sentIds, setSentIds] = useState<string[]>([]);
  const [myProfile, setMyProfile] = useState<any>(null);

  const currentUser = auth.currentUser;

  const loadChatmates = useCallback(async () => {
    if (!currentUser) {
      setLoading(false);
      return;
    }

    try {
      const [usersSnap, friendsSnap, sentSnap] = await Promise.all([
        get(ref(database, "users")),
        get(ref(database, `users/${currentUser.uid}/friend`)), // Matches Friends.tsx
        get(ref(database, `users/${currentUser.uid}/sentRequests`)),
      ]);

      const friendIds = friendsSnap.exists() ? Object.keys(friendsSnap.val()) : [];
      const sentRequestIds = sentSnap.exists() ? Object.keys(sentSnap.val()) : [];
      const allUsers = usersSnap.exists() ? usersSnap.val() : {};

      // Save our profile so we can send it in requests
      if (allUsers[currentUser.uid]) {
        setMyProfile(allUsers[currentUser.uid]);
      }

      const suggestions: Chatmate[] = Object.keys(allUsers)
        .filter(
          (uid) =>
            uid !== currentUser.uid &&
            !friendIds.includes(uid) &&
            !sentRequestIds.includes(uid)
        )
        .map((uid) => {
          const data = allUsers[uid] || {};
          const followingCount =
            typeof data.followingCount === "number"
              ? data.followingCount
              : data.following
              ? Object.keys(data.following).length
              : 0;

          return {
            uid,
            displayName: constructName(data),
            age: data.age,
            profileImage: data.profileImage,
            bio: data.bio,
            followingCount,
          };
        });

      setChatmates(suggestions);
      setSentIds(sentRequestIds);
    } catch (error) {
      console.log("Error loading chatmates:", error);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [currentUser]);

  useEffect(() => {
    loadChatmates();
  }, [loadChatmates]);

  const onRefresh = () => {
    setRefreshing(true);
    loadChatmates();
  };

  const handleSendRequest = async (targetUid: string) => {
    if (!currentUser) return;
    setSendingIds((prev) => [...prev, targetUid]);

    try {
      // Connects with Friends.tsx
      const requestData = {
        uid: currentUser.uid,
        name: constructName(myProfile),
        profileImage: myProfile?.profileImage || "",
        timestamp: Date.now(),
      };

      await update(ref(database), {
        [`users/${targetUid}/pending/${currentUser.uid}`]: requestData,
        [`users/${currentUser.uid}/sentRequests/${targetUid}`]: true,
      });

      setSentIds((prev) => [...prev, targetUid]);
      setTimeout(() => {
        try {
            LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
        } catch(e) {} // Safely ignore layout animation issues on newer RN
        setChatmates((prev) => prev.filter((c) => c.uid !== targetUid));
      }, 700);
    } catch (error) {
      console.log("Error sending request:", error);
    } finally {
      setSendingIds((prev) => prev.filter((id) => id !== targetUid));
    }
  };

  const renderCard = ({ item }: { item: Chatmate }) => {
    const isSending = sendingIds.includes(item.uid);
    const isSent = sentIds.includes(item.uid);

    return (
      <View
        className="bg-white rounded-3xl overflow-hidden mb-6"
        style={{
          marginHorizontal: CARD_MARGIN,
          aspectRatio: 3 / 4,
          shadowColor: "#e11d48",
          shadowOpacity: 0.15,
          shadowRadius: 15,
          shadowOffset: { width: 0, height: 8 },
          elevation: 6,
        }}
      >
        {item.profileImage ? (
          <Image
            source={{ uri: item.profileImage }}
            style={{ width: "100%", height: "100%" }}
            resizeMode="cover"
          />
        ) : (
          <View className="w-full h-full bg-slate-100 items-center justify-center">
            <Ionicons name="person" size={100} color="#cbd5e1" />
          </View>
        )}

        {/* Gradient-like scrim */}
        <View
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: 0,
            paddingHorizontal: 20,
            paddingTop: 60,
            paddingBottom: 24,
            backgroundColor: "rgba(0,0,0,0.5)",
          }}
        >
          <Text className="text-white text-3xl font-bold tracking-tight">
            {item.displayName}
            {item.age ? `, ${item.age}` : ""}
          </Text>

          {item.bio ? (
            <Text className="text-white/90 text-sm mt-2 font-medium" numberOfLines={2}>
              {item.bio}
            </Text>
          ) : null}

          <View className="flex-row items-center mt-3">
            <View className="flex-row items-center bg-white/25 rounded-full px-4 py-1.5 backdrop-blur-md">
              <Ionicons name="people" size={16} color="#fff" />
              <Text className="text-white text-xs ml-2 font-bold tracking-wider uppercase">
                {item.followingCount} Following
              </Text>
            </View>
          </View>
        </View>

        {/* Connect button */}
        <TouchableOpacity
          disabled={isSending || isSent}
          onPress={() => handleSendRequest(item.uid)}
          activeOpacity={0.8}
          style={{ position: "absolute", top: 20, right: 20 }}
          className={`w-14 h-14 rounded-full items-center justify-center shadow-lg ${
            isSent ? "bg-emerald-500 shadow-emerald-300" : "bg-rose-600 shadow-rose-300"
          }`}
        >
          {isSending ? (
            <ActivityIndicator size="small" color="#fff" />
          ) : (
            <Ionicons
              name={isSent ? "checkmark" : "heart"}
              size={26}
              color="#fff"
            />
          )}
        </TouchableOpacity>
      </View>
    );
  };

  const renderEmptyState = () => (
    <View className="flex-1 items-center justify-center py-24 px-10">
      <View className="w-24 h-24 rounded-full bg-rose-50 items-center justify-center mb-6 border border-rose-100">
        <Ionicons name="sparkles" size={40} color="#fda4af" />
      </View>
      <Text className="text-slate-800 font-bold text-lg mb-2 text-center">
        No New Chatmates Yet
      </Text>
      <Text className="text-slate-500 text-sm text-center leading-relaxed">
        Check back later. New people are joining all the time!
      </Text>
    </View>
  );

  return (
    <SafeAreaView className="flex-1 bg-slate-50">
      {/* HEADER */}
      <View
        className="bg-rose-600 px-6 pt-4 pb-8"
        style={{ borderBottomLeftRadius: 35, borderBottomRightRadius: 35 }}
      >
        <View className="flex-row items-center justify-between">
          <TouchableOpacity
            onPress={() => router.back()}
            activeOpacity={0.7}
            className="w-11 h-11 rounded-full bg-white/20 items-center justify-center"
          >
            <Ionicons name="chevron-back" size={24} color="#fff" />
          </TouchableOpacity>

          <TouchableOpacity
            onPress={onRefresh}
            activeOpacity={0.7}
            className="w-11 h-11 rounded-full bg-white/20 items-center justify-center"
          >
            <Ionicons name="refresh" size={22} color="#fff" />
          </TouchableOpacity>
        </View>

        <View className="flex-row items-center mt-6">
          <Ionicons name="heart-circle" size={32} color="#fff" />
          <Text className="text-white text-3xl font-extrabold ml-2 tracking-tight">
            Discover
          </Text>
        </View>
        <Text className="text-rose-100 text-sm mt-1.5 font-medium ml-1">
          Find amazing chatmates around you
        </Text>
      </View>

      {/* CONTENT */}
      {loading ? (
        <RadarLoader />
      ) : (
        <FlatList
          data={chatmates}
          keyExtractor={(item) => item.uid}
          renderItem={renderCard}
          contentContainerStyle={{
            paddingTop: 24,
            paddingBottom: 40,
            flexGrow: 1,
          }}
          ListEmptyComponent={renderEmptyState}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor="#e11d48"
            />
          }
        />
      )}
    </SafeAreaView>
  );
};

export default ChatSuggest;