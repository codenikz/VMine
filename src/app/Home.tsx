import React, { useEffect, useState } from "react";
import {
  View,
  Text,
  Image,
  TouchableOpacity,
  ActivityIndicator,
  Platform,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { auth, database } from "../firebase/firebase";
import { ref, onValue } from "firebase/database";
import { router } from "expo-router";
import Homepage from "./HomePage/Homepage";
import { useUnseenChatCount } from "../hooks/useUnseenChatCount";

// ── Find-Your-Chatmates Icon ─────────────────────────────────────────────────
const DiamondHeartIcon = ({
  size = 30,
  active = false,
}: {
  size?: number;
  active?: boolean;
}) => {
  const heartColor  = active ? "#e11d48" : "#9ca3af";
  const dimondColor = active ? "#f9a8d4" : "#d1d5db";
  const badgeSize   = size * 0.42;
  const offset      = size * 0.02;

  return (
    <View style={{ width: size, height: size }}>
      <Ionicons name="heart" size={size} color={heartColor} />
      <View
        style={{
          position: "absolute",
          top: -offset,
          right: -offset,
          backgroundColor: "white",
          borderRadius: badgeSize,
          padding: 1,
        }}
      >
        <Ionicons name="diamond" size={badgeSize} color={dimondColor} />
      </View>
    </View>
  );
};

const Home = () => {
  const [userData, setUserData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [pendingRequestCount, setPendingRequestCount] = useState(0);

  // Number of chats with unseen messages (realtime)
  const unseenChatCount = useUnseenChatCount();

  useEffect(() => {
    const currentUser = auth.currentUser;
    if (!currentUser) {
      setLoading(false);
      return;
    }

    // ── Realtime listener for user profile ───────────────────────────────
    const userRef = ref(database, `users/${currentUser.uid}`);
    const unsubUser = onValue(userRef, (snapshot) => {
      if (snapshot.exists()) {
        setUserData(snapshot.val());
      }
      setLoading(false);
    });

    // ── Realtime listener for pending friend requests badge ───────────────
    const pendingRef = ref(database, `users/${currentUser.uid}/pending`);
    const unsubPending = onValue(pendingRef, (snapshot) => {
      if (snapshot.exists()) {
        setPendingRequestCount(Object.keys(snapshot.val()).length);
      } else {
        setPendingRequestCount(0);
      }
    });

    return () => {
      unsubUser();
      unsubPending();
    };
  }, []);

  if (loading) {
    return (
      <View className="flex-1 justify-center items-center bg-neutral-100">
        <ActivityIndicator size="large" color="#dc2626" />
      </View>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-neutral-100">
      {/* HEADER */}
      <View className="bg-white border-b border-gray-200">
        {/* TOP ROW */}
        <View className="flex-row items-center justify-between pr-4 py-3">
          {/* LOGO: mas maliit sa web, dati pa rin sa mobile */}
          <Image
            source={require("../../assets/IMG/logoname.png")}
            style={
              Platform.OS === "web"
                ? { width: 150, height: 40, marginLeft: 0 }
                : { width: 240, height: 64, marginLeft: -16 }
            }
            resizeMode="contain"
          />

          <View className="flex-row items-center">
            {/* SEARCH */}
            <TouchableOpacity
              className="w-12 h-12 rounded-2xl bg-gray-100 items-center justify-center mr-2"
              activeOpacity={0.7}
            >
              <Ionicons name="search-outline" size={24} color="#374151" />
            </TouchableOpacity>

            {/* MESSAGES + unseen chat badge */}
            <TouchableOpacity
              className="w-12 h-12 rounded-2xl bg-gray-100 items-center justify-center"
              activeOpacity={0.7}
              onPress={() => router.push("../Message/Message")}
            >
              <Ionicons name="chatbubble-ellipses-outline" size={24} color="#374151" />

              {unseenChatCount > 0 && (
                <View
                  style={{
                    position: "absolute",
                    top: -6,
                    right: -6,
                    minWidth: 20,
                    height: 20,
                    paddingHorizontal: 5,
                    borderRadius: 10,
                    backgroundColor: "#dc2626",
                    borderWidth: 2,
                    borderColor: "#ffffff",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ color: "#ffffff", fontSize: 10, fontWeight: "800" }}>
                    {unseenChatCount > 99 ? "99+" : unseenChatCount}
                  </Text>
                </View>
              )}
            </TouchableOpacity>
          </View>
        </View>

        {/* BOTTOM NAVIGATION */}
        <View className="flex-row items-center justify-around px-2 pb-1.5">

          {/* HOME */}
          <TouchableOpacity
            className="flex-1 items-center py-2 border-b-2 border-red-600"
            activeOpacity={0.7}
            onPress={() => router.replace("/")}
          >
            <Ionicons name="home" size={30} color="#dc2626" />
          </TouchableOpacity>

          {/* FIND YOUR CHATMATES */}
          <TouchableOpacity
            className="flex-1 items-center py-2"
            activeOpacity={0.7}
            onPress={() => router.push("/Suggestion/ChatSuggest")}
          >
            <DiamondHeartIcon size={30} />
          </TouchableOpacity>

          {/* PEOPLE / FRIENDS */}
          <TouchableOpacity
            className="flex-1 items-center py-2"
            activeOpacity={0.7}
            onPress={() => router.push("/PedingFriends/Friends")}
          >
            <View>
              <Ionicons name="people-outline" size={30} color="#6b7280" />
              {pendingRequestCount > 0 && (
                <View
                  style={{
                    position: "absolute",
                    top: -1,
                    right: 2,
                    width: 9,
                    height: 9,
                    borderRadius: 5,
                    borderWidth: 1.5,
                    borderColor: "#f5f5f5",
                  }}
                  className="bg-red-600"
                />
              )}
            </View>
          </TouchableOpacity>

          {/* NOTIFICATIONS */}
          <TouchableOpacity
            className="flex-1 items-center py-2"
            activeOpacity={0.7}
          >
            <Ionicons name="notifications-outline" size={30} color="#6b7280" />
          </TouchableOpacity>

          {/* PROFILE */}
          <TouchableOpacity
            className="flex-1 items-center py-2"
            activeOpacity={0.7}
            onPress={() => router.push("/Profile")}
          >
            <View className="w-9 h-9 rounded-2xl bg-gray-200 overflow-hidden border border-gray-300">
              {userData?.profileImage ? (
                <Image
                  source={{ uri: userData.profileImage }}
                  className="w-full h-full"
                  resizeMode="cover"
                />
              ) : (
                <Ionicons
                  name="person"
                  size={20}
                  color="#9ca3af"
                  style={{ alignSelf: "center", marginTop: 6 }}
                />
              )}
            </View>
          </TouchableOpacity>

        </View>
      </View>

      {/* NEWSFEED */}
      <Homepage />
    </SafeAreaView>
  );
};

export default Home;