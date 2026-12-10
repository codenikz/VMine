import React, { useEffect, useState } from "react";
import {
  View,
  Text,
  ScrollView,
  Image,
  TouchableOpacity,
  ActivityIndicator,
  Modal,
  StyleSheet,
  Platform,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { auth, database } from "../firebase/firebase";
import { ref, get, onValue } from "firebase/database";
import { router } from "expo-router";
import { useUnseenChatCount } from "../hooks/useUnseenChatCount";

const menuItems = [
  { icon: "settings-outline", label: "Account Settings", route: "/Account/AccSettings" },
  { icon: "bookmark-outline", label: "Saved Posts" },
  { icon: "notifications-outline", label: "Notification Preferences" },
  { icon: "shield-checkmark-outline", label: "Privacy & Security" },
  { icon: "help-circle-outline", label: "Help & Support" },
];

// ── Find-Your-Chatmates Icon ─────────────────────────────────────────────────
const DiamondHeartIcon = ({ size = 30, active = false }: { size?: number; active?: boolean }) => {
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

// ── Helper to resolve a display name from any Firebase user object ──────────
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

// ── Helper to count followers/following ──────────────────────────────────────
const getCount = (field: any) => {
  if (typeof field === "number") return field;
  if (field && typeof field === "object") return Object.keys(field).length;
  return 0;
};

const Profile = () => {
  const [userData, setUserData] = useState<any>(null);
  const [friends, setFriends] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [logoutModalVisible, setLogoutModalVisible] = useState(false);
  const [pendingRequestCount, setPendingRequestCount] = useState(0);

  // Number of chats with unseen messages (realtime)
  const unseenChatCount = useUnseenChatCount();

  // ── Friend profile modal state ─────────────────────────────────────────────
  const [profileModalVisible, setProfileModalVisible] = useState(false);
  const [selectedFriend, setSelectedFriend] = useState<any>(null);
  const [modalLoading, setModalLoading] = useState(false);

  // ── Realtime pending friend requests badge (same as Home.tsx) ──────────────
  useEffect(() => {
    const currentUser = auth.currentUser;
    if (!currentUser) return;

    const pendingRef = ref(database, `users/${currentUser.uid}/pending`);
    const unsubPending = onValue(pendingRef, (snapshot) => {
      if (snapshot.exists()) {
        setPendingRequestCount(Object.keys(snapshot.val()).length);
      } else {
        setPendingRequestCount(0);
      }
    });

    return () => unsubPending();
  }, []);

  useEffect(() => {
    const fetchProfileData = async () => {
      try {
        const currentUser = auth.currentUser;
        if (currentUser) {
          // Fetch current user data
          const userRef = ref(database, `users/${currentUser.uid}`);
          const snapshot = await get(userRef);
          if (snapshot.exists()) {
            setUserData(snapshot.val());
          }

          // Fetch other users for the shortcuts (friends list simulation)
          const usersRef = ref(database, "users");
          const usersSnapshot = await get(usersRef);
          if (usersSnapshot.exists()) {
            const usersData = usersSnapshot.val();
            const friendsList = Object.keys(usersData)
              .filter((uid) => uid !== currentUser.uid) // exclude yourself
              .map((uid) => {
                const u = usersData[uid];
                const first = u.firstName || "";
                const last = u.lastName || "";
                const name = first || last ? `${first} ${last}`.trim() : (u.fullName || u.name || "User");

                return {
                  id: uid,
                  name: name,
                  image: u.profileImage || "https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=150",
                };
              });
            setFriends(friendsList);
          }
        }
      } catch (error) {
        console.log("Error loading profile:", error);
      } finally {
        setLoading(false);
      }
    };

    fetchProfileData();
  }, []);

  const confirmLogout = async () => {
    try {
      setLogoutModalVisible(false);
      await auth.signOut();
      router.replace("/");
    } catch (error) {
      console.log("Error logging out:", error);
    }
  };

  // ── Open the friend profile modal, same behavior as Friends.tsx ────────────
  const openFriendProfile = async (uid: string) => {
    setProfileModalVisible(true);
    setModalLoading(true);
    setSelectedFriend(null);

    try {
      const snapshot = await get(ref(database, `users/${uid}`));
      if (snapshot.exists()) {
        setSelectedFriend({ uid, ...snapshot.val() });
      }
    } catch (error) {
      console.log("Error fetching friend profile:", error);
    } finally {
      setModalLoading(false);
    }
  };

  if (loading) {
    return (
      <View className="flex-1 justify-center items-center bg-neutral-100">
        <ActivityIndicator size="large" color="#dc2626" />
      </View>
    );
  }

  const getDisplayName = () => {
    if (!userData) return "No Name";

    if (userData.firstName || userData.lastName) {
      const first = userData.firstName || "";
      const middle = userData.middleName ? `${userData.middleName}` : "";
      const last = userData.lastName || "";
      return `${first} ${middle} ${last}`.replace(/\s+/g, " ").trim();
    }

    return userData.fullName || userData.name || "No Name";
  };

  const displayName = getDisplayName();

  const handleMenuPress = (route?: string) => {
    if (route) {
      router.push(route as any);
    }
  };

  return (
    <SafeAreaView className="flex-1 bg-neutral-100">
      {/* HEADER */}
      <View className="bg-white border-b border-gray-200">
        {/* TOP ROW */}
        <View className="flex-row items-center justify-between pr-4 py-3">
          {/* LOGO: smaller on web, original size on mobile */}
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

        {/* BOTTOM NAVIGATION — same as Home.tsx, Profile is the active tab */}
        <View className="flex-row items-center justify-around px-2 pb-1.5">

          {/* HOME */}
          <TouchableOpacity
            className="flex-1 items-center py-2"
            activeOpacity={0.7}
            onPress={() => router.replace("/")}
          >
            <Ionicons name="home-outline" size={30} color="#6b7280" />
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

          {/* PROFILE (active) */}
          <TouchableOpacity
            className="flex-1 items-center py-2 border-b-2 border-red-600"
            activeOpacity={0.7}
          >
            <View className="w-9 h-9 rounded-2xl bg-gray-200 overflow-hidden border border-gray-300">
              {userData?.profileImage ? (
                <Image source={{ uri: userData.profileImage }} className="w-full h-full" resizeMode="cover" />
              ) : (
                <Ionicons name="person" size={20} color="#9ca3af" style={{ alignSelf: "center", marginTop: 6 }} />
              )}
            </View>
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
        {/* Profile / Account Card -> navigates to Account/AccPost.tsx */}
        <TouchableOpacity
          className="flex-row items-center justify-between bg-white rounded-2xl p-4 mb-5 shadow-sm border border-gray-200"
          activeOpacity={0.7}
          onPress={() => router.push("/Account/AccPost")}
        >
          <View className="flex-row items-center flex-1 mr-2">
            <View className="w-12 h-12 rounded-full bg-gray-200 overflow-hidden border border-gray-300">
              {userData?.profileImage ? (
                <Image source={{ uri: userData.profileImage }} className="w-full h-full" resizeMode="cover" />
              ) : (
                <Ionicons name="person" size={24} color="#9ca3af" style={{ alignSelf: "center", marginTop: 10 }} />
              )}
            </View>
            <Text className="text-base font-bold text-gray-900 ml-3 flex-1" numberOfLines={1}>
              {displayName}
            </Text>
          </View>
        </TouchableOpacity>

        {/* Your Shortcuts (Dynamic from Firebase Users) */}
        <View className="mb-5">
          <Text className="text-sm font-bold text-gray-700 mb-3 ml-1">Your shortcuts</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} className="flex-row">
            {friends.length > 0 ? (
              friends.map((item) => (
                <TouchableOpacity
                  key={item.id}
                  className="mr-3 items-center w-20"
                  activeOpacity={0.7}
                  onPress={() => openFriendProfile(item.id)}
                >
                  <View className="w-20 h-20 rounded-2xl bg-white shadow-sm border border-gray-200 overflow-hidden mb-1">
                    <Image source={{ uri: item.image }} className="w-full h-full" resizeMode="cover" />
                  </View>
                  <Text className="text-xs text-gray-700 text-center font-medium" numberOfLines={1}>
                    {item.name}
                  </Text>
                </TouchableOpacity>
              ))
            ) : (
              <Text className="text-xs text-gray-500 ml-1">No other users yet.</Text>
            )}
          </ScrollView>
        </View>

        {/* Menu List */}
        <View className="bg-white rounded-2xl shadow-sm border border-gray-200 mb-4 overflow-hidden">
          {menuItems.map((item, index) => (
            <TouchableOpacity
              key={item.label}
              activeOpacity={0.7}
              onPress={() => handleMenuPress((item as any).route)}
              className={`flex-row items-center px-4 py-4 ${
                index !== menuItems.length - 1 ? "border-b border-gray-100" : ""
              }`}
            >
              <View className="w-10 h-10 rounded-2xl bg-gray-100 items-center justify-center mr-3">
                <Ionicons name={item.icon as any} size={20} color="#dc2626" />
              </View>
              <Text className="flex-1 text-gray-800 font-medium">{item.label}</Text>
              <Ionicons name="chevron-forward" size={18} color="#9ca3af" />
            </TouchableOpacity>
          ))}
        </View>

        {/* Logout Button */}
        <TouchableOpacity
          className="flex-row items-center justify-center bg-white rounded-2xl py-4 shadow-sm border border-gray-200"
          activeOpacity={0.7}
          onPress={() => setLogoutModalVisible(true)}
        >
          <Ionicons name="log-out-outline" size={20} color="#dc2626" />
          <Text className="ml-2 text-red-600 font-semibold">Logout</Text>
        </TouchableOpacity>
      </ScrollView>

      {/* LOGOUT CONFIRMATION MODAL */}
      <Modal
        animationType="fade"
        transparent={true}
        visible={logoutModalVisible}
        onRequestClose={() => setLogoutModalVisible(false)}
      >
        <View className="flex-1 bg-black/50 justify-center items-center px-6">
          <View className="bg-white w-full rounded-3xl p-6 items-center shadow-xl">
            <View className="w-14 h-14 rounded-full bg-red-100 items-center justify-center mb-4">
              <Ionicons name="log-out" size={28} color="#dc2626" />
            </View>
            <Text className="text-xl font-bold text-gray-900 mb-2">Log Out</Text>
            <Text className="text-gray-600 text-center mb-6">
              Are you sure you want to log out of your account?
            </Text>
            <View className="flex-row w-full">
              <TouchableOpacity
                onPress={() => setLogoutModalVisible(false)}
                className="flex-1 bg-gray-100 h-12 rounded-xl items-center justify-center mr-2"
              >
                <Text className="text-gray-700 font-semibold text-base">Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={confirmLogout}
                className="flex-1 bg-red-600 h-12 rounded-xl items-center justify-center ml-2"
              >
                <Text className="text-white font-semibold text-base">Log Out</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ── FRIEND PROFILE MODAL — same design as Friends.tsx ── */}
      <Modal
        visible={profileModalVisible}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setProfileModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            {modalLoading ? (
              <View style={{ padding: 40, alignItems: "center" }}>
                <ActivityIndicator size="large" color="#e11d48" />
              </View>
            ) : selectedFriend ? (
              <>
                <TouchableOpacity style={styles.modalCloseBtn} onPress={() => setProfileModalVisible(false)}>
                  <Ionicons name="close" size={24} color="#6b7280" />
                </TouchableOpacity>

                {/* Cover Image */}
                <Image
                  source={{
                    uri: selectedFriend.coverImage && selectedFriend.coverImage !== ""
                      ? selectedFriend.coverImage
                      : "https://images.unsplash.com/photo-1579546929518-9e396f3cc809?ixlib=rb-1.2.1&auto=format&fit=crop&w=500&q=60",
                  }}
                  style={styles.modalCover}
                />

                {/* Profile Avatar & Dot */}
                <View style={styles.modalAvatarContainer}>
                  <Image
                    source={{
                      uri: selectedFriend.profileImage && selectedFriend.profileImage !== ""
                        ? selectedFriend.profileImage
                        : "https://via.placeholder.com/150",
                    }}
                    style={styles.modalAvatar}
                  />
                  <View style={styles.onlineDot} />
                </View>

                {/* User Info */}
                <View style={styles.modalInfoContainer}>
                  <Text style={styles.modalName}>{constructName(selectedFriend)}</Text>
                  <Text style={styles.modalBio} numberOfLines={2}>
                    {selectedFriend.bio || "No bio provided."}
                  </Text>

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

                  {/* Message Button */}
                  <TouchableOpacity
                    style={styles.messageBtn}
                    onPress={() => {
                      setProfileModalVisible(false);
                      // router.push(...)
                    }}
                  >
                    <Text style={styles.messageBtnText}>Message</Text>
                  </TouchableOpacity>
                </View>
              </>
            ) : (
              <View style={{ padding: 40, alignItems: "center" }}>
                <Text style={{ color: "#6b7280" }}>Failed to load profile.</Text>
              </View>
            )}
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

// ─── FRIEND PROFILE MODAL STYLES (copied from Friends.tsx for the same look) ─
const styles = StyleSheet.create({
  modalOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.4)", justifyContent: "center", alignItems: "center", padding: 24 },
  modalContent: {
    width: "100%", maxWidth: 480, backgroundColor: "#fff", borderRadius: 30, overflow: "hidden",
    shadowColor: "#000", shadowOffset: { width: 0, height: 10 }, shadowOpacity: 0.15, shadowRadius: 20, elevation: 10,
  },
  modalCloseBtn: {
    position: "absolute", top: 16, right: 16, zIndex: 10, width: 36, height: 36, borderRadius: 18,
    backgroundColor: "rgba(255,255,255,0.8)", alignItems: "center", justifyContent: "center",
  },
  modalCover: { width: "100%", height: 120, backgroundColor: "#f3f4f6" },
  modalAvatarContainer: { position: "absolute", top: 80, left: 24 },
  modalAvatar: { width: 80, height: 80, borderRadius: 40, borderWidth: 4, borderColor: "#fff", backgroundColor: "#e5e7eb" },
  onlineDot: {
    position: "absolute", bottom: 4, right: 4, width: 18, height: 18, borderRadius: 9,
    backgroundColor: "#22c55e", borderWidth: 3, borderColor: "#fff",
  },
  modalInfoContainer: { paddingTop: 48, paddingHorizontal: 24, paddingBottom: 24 },
  modalName: { fontSize: 22, fontWeight: "bold", color: "#111827" },
  modalBio: { fontSize: 14, color: "#6b7280", marginTop: 4, lineHeight: 20 },
  modalStats: { flexDirection: "row", justifyContent: "space-between", marginTop: 24, marginBottom: 24 },
  statBox: { alignItems: "center", flex: 1 },
  statCount: { fontSize: 16, fontWeight: "bold", color: "#111827", marginTop: 6 },
  statLabel: { fontSize: 12, color: "#6b7280", marginTop: 2, fontWeight: "500" },
  messageBtn: {
    backgroundColor: "#fff", borderWidth: 1, borderColor: "#e5e7eb", paddingVertical: 14, borderRadius: 16, alignItems: "center",
    shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.05, shadowRadius: 4, elevation: 2,
  },
  messageBtnText: { fontSize: 16, fontWeight: "700", color: "#111827" },
});

export default Profile;