import React, { useEffect, useState, useRef } from "react";
import {
  View,
  Text,
  Image,
  TouchableOpacity,
  FlatList,
  ActivityIndicator,
  Animated,
  Dimensions,
  Easing,
  StyleSheet,
  Modal,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { auth, database } from "../../firebase/firebase";
import { ref, get, set, remove, onValue, update } from "firebase/database";
import { router } from "expo-router";

const { width, height } = Dimensions.get("window");

// ─── TYPES ───────────────────────────────────────────────────────────────────
interface RequestItem {
  uid: string;
  name: string;
  profileImage: string;
  timestamp: number;
}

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

// ─── SCANNER ANIMATION COMPONENT ─────────────────────────────────────────────
const RadarScanner = () => {
  const rotation = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const startAnimation = () => {
      Animated.loop(
        Animated.timing(rotation, {
          toValue: 1,
          duration: 3000,
          easing: Easing.linear,
          useNativeDriver: true,
        })
      ).start();
    };
    startAnimation();
  }, [rotation]);

  const rotateInterpolate = rotation.interpolate({
    inputRange: [0, 1],
    outputRange: ["0deg", "360deg"],
  });

  return (
    <View style={styles.radarContainer}>
      <View style={styles.radarCircle}>
        <View style={styles.radarInnerCircle} />
        <View style={styles.radarDot} />
        <Animated.View
          style={[
            styles.radarSweep,
            { transform: [{ rotate: rotateInterpolate }] },
          ]}
        />
      </View>
    </View>
  );
};

export default function Friends() {
  const [activeTab, setActiveTab] = useState<"pending" | "friends">("pending");
  const [pendingRequests, setPendingRequests] = useState<RequestItem[]>([]);
  const [friendsList, setFriendsList] = useState<RequestItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [myProfile, setMyProfile] = useState<any>(null);
  const [actionLoading, setActionLoading] = useState<string | null>(null);

  // Modal states
  const [modalVisible, setModalVisible] = useState(false);
  const [selectedFriend, setSelectedFriend] = useState<any>(null);
  const [modalLoading, setModalLoading] = useState(false);

  useEffect(() => {
    const currentUser = auth.currentUser;
    if (!currentUser) return;

    // Fetch my profile for when we accept and send our data to the other user
    get(ref(database, `users/${currentUser.uid}`)).then((snapshot) => {
      if (snapshot.exists()) {
        setMyProfile(snapshot.val());
      }
    });

    // Listen to pending requests
    const pendingRef = ref(database, `users/${currentUser.uid}/pending`);
    const unsubPending = onValue(pendingRef, (snapshot) => {
      if (snapshot.exists()) {
        const data = snapshot.val();
        const parsed = Object.keys(data).map((key) => ({
          uid: key,
          ...data[key],
        }));
        // Sort by newest first
        parsed.sort((a, b) => b.timestamp - a.timestamp);
        setPendingRequests(parsed);
      } else {
        setPendingRequests([]);
      }
      setLoading(false);
    });

    // Listen to friends list
    const friendsRef = ref(database, `users/${currentUser.uid}/friend`);
    const unsubFriends = onValue(friendsRef, (snapshot) => {
      if (snapshot.exists()) {
        const data = snapshot.val();
        const parsed = Object.keys(data).map((key) => ({
          uid: key,
          ...data[key],
        }));
        setFriendsList(parsed);
      } else {
        setFriendsList([]);
      }
    });

    return () => {
      unsubPending();
      unsubFriends();
    };
  }, []);

  const handleAccept = async (req: RequestItem) => {
    const currentUser = auth.currentUser;
    if (!currentUser) return;
    setActionLoading(req.uid);

    try {
      const myUid = currentUser.uid;
      const requesterUid = req.uid;

      const myFullName = constructName(myProfile);

      const updates: any = {};

      // 1. Remove from pending
      updates[`users/${myUid}/pending/${requesterUid}`] = null;

      // 2. Add to my friends
      updates[`users/${myUid}/friend/${requesterUid}`] = {
        uid: requesterUid,
        name: req.name || "Unknown",
        profileImage: req.profileImage || "",
        timestamp: Date.now(),
      };

      // 3. Add me to their friends
      updates[`users/${requesterUid}/friend/${myUid}`] = {
        uid: myUid,
        name: myFullName,
        profileImage: myProfile?.profileImage || "",
        timestamp: Date.now(),
      };

      // 4. Update follow status MUTUALLY
      updates[`users/${myUid}/following/${requesterUid}`] = true;
      updates[`users/${myUid}/followers/${requesterUid}`] = true;
      updates[`users/${requesterUid}/following/${myUid}`] = true;
      updates[`users/${requesterUid}/followers/${myUid}`] = true;

      await update(ref(database), updates);
    } catch (error) {
      console.log("Error accepting request:", error);
    } finally {
      setActionLoading(null);
    }
  };

  const handleDecline = async (req: RequestItem) => {
    const currentUser = auth.currentUser;
    if (!currentUser) return;
    setActionLoading(req.uid);

    try {
      await remove(
        ref(database, `users/${currentUser.uid}/pending/${req.uid}`)
      );
    } catch (error) {
      console.log("Error declining request:", error);
    } finally {
      setActionLoading(null);
    }
  };

  // Open profile modal
  const openProfile = async (uid: string) => {
    setModalVisible(true);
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

  const renderItem = ({ item }: { item: RequestItem }) => {
    const isPending = activeTab === "pending";

    return (
      <TouchableOpacity
        style={styles.userCard}
        activeOpacity={0.7}
        onPress={() => !isPending && openProfile(item.uid)}
        disabled={isPending}
      >
        <Image
          source={{
            uri:
              item.profileImage && item.profileImage !== ""
                ? item.profileImage
                : "https://via.placeholder.com/150",
          }}
          style={styles.avatar}
        />
        <View style={styles.userInfo}>
          <Text style={styles.userName} numberOfLines={1}>
            {item.name || "Unknown User"}
          </Text>
          {isPending && (
            <Text style={styles.timeText}>
              Wants to connect with you
            </Text>
          )}
        </View>

        {isPending ? (
          <View style={styles.actionButtons}>
            {actionLoading === item.uid ? (
              <ActivityIndicator size="small" color="#e11d48" />
            ) : (
              <>
                <TouchableOpacity
                  style={[styles.btn, styles.btnAccept]}
                  onPress={() => handleAccept(item)}
                >
                  <Ionicons name="checkmark" size={20} color="#fff" />
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.btn, styles.btnDecline]}
                  onPress={() => handleDecline(item)}
                >
                  <Ionicons name="close" size={20} color="#6b7280" />
                </TouchableOpacity>
              </>
            )}
          </View>
        ) : (
          <View style={styles.friendBadge}>
            <Ionicons name="heart" size={16} color="#e11d48" />
            <Text style={styles.friendText}>Friend</Text>
          </View>
        )}
      </TouchableOpacity>
    );
  };

  // Helper to count followers/following
  const getCount = (field: any) => {
    if (typeof field === "number") return field;
    if (field && typeof field === "object") return Object.keys(field).length;
    return 0;
  };

  return (
    <SafeAreaView style={styles.container}>
      {/* HEADER */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <Ionicons name="chevron-back" size={28} color="#e11d48" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Connections</Text>
        <View style={{ width: 28 }} />
      </View>

      {/* SCANNER UI */}
      <View style={styles.scannerSection}>
        <RadarScanner />
        <Text style={styles.scannerText}>Scanning for connections...</Text>
      </View>

      {/* TABS */}
      <View style={styles.tabContainer}>
        <TouchableOpacity
          style={[styles.tab, activeTab === "pending" && styles.activeTab]}
          onPress={() => setActiveTab("pending")}
        >
          <Text
            style={[
              styles.tabText,
              activeTab === "pending" && styles.activeTabText,
            ]}
          >
            Requests ({pendingRequests.length})
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.tab, activeTab === "friends" && styles.activeTab]}
          onPress={() => setActiveTab("friends")}
        >
          <Text
            style={[
              styles.tabText,
              activeTab === "friends" && styles.activeTabText,
            ]}
          >
            My Friends ({friendsList.length})
          </Text>
        </TouchableOpacity>
      </View>

      {/* LIST */}
      {loading ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color="#e11d48" />
        </View>
      ) : (
        <FlatList
          data={activeTab === "pending" ? pendingRequests : friendsList}
          keyExtractor={(item) => item.uid}
          renderItem={renderItem}
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={
            <View style={styles.emptyContainer}>
              <Ionicons
                name={activeTab === "pending" ? "mail-open-outline" : "people-outline"}
                size={60}
                color="#d1d5db"
              />
              <Text style={styles.emptyText}>
                {activeTab === "pending"
                  ? "No pending requests."
                  : "You have no friends yet."}
              </Text>
            </View>
          }
        />
      )}

      {/* ── PROFILE MODAL ── */}
      <Modal
        visible={modalVisible}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            {modalLoading ? (
              <View style={{ padding: 40, alignItems: "center" }}>
                <ActivityIndicator size="large" color="#e11d48" />
              </View>
            ) : selectedFriend ? (
              <>
                <TouchableOpacity
                  style={styles.modalCloseBtn}
                  onPress={() => setModalVisible(false)}
                >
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
                      setModalVisible(false);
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
}

// ─── STYLES ──────────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#fff",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#f3f4f6",
  },
  backBtn: {
    padding: 4,
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: "bold",
    color: "#111827",
  },
  scannerSection: {
    alignItems: "center",
    paddingVertical: 20,
    backgroundColor: "#fff0f2", // subtle romantic pink background
    borderBottomWidth: 1,
    borderBottomColor: "#fce7f3",
  },
  scannerText: {
    marginTop: 12,
    fontSize: 14,
    color: "#e11d48",
    fontWeight: "600",
    letterSpacing: 1,
  },
  radarContainer: {
    width: 100,
    height: 100,
    alignItems: "center",
    justifyContent: "center",
  },
  radarCircle: {
    width: 90,
    height: 90,
    borderRadius: 45,
    borderWidth: 1,
    borderColor: "#f9a8d4",
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  radarInnerCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "#fbcfe8",
  },
  radarDot: {
    position: "absolute",
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: "#e11d48",
    top: 25,
    right: 25,
  },
  radarSweep: {
    position: "absolute",
    top: "50%",
    left: "50%",
    width: "50%",
    height: "50%",
    backgroundColor: "rgba(225, 29, 72, 0.2)",
    borderTopLeftRadius: 100,
    transformOrigin: "top left",
  },
  tabContainer: {
    flexDirection: "row",
    marginHorizontal: 16,
    marginTop: 16,
    backgroundColor: "#f3f4f6",
    borderRadius: 25,
    padding: 4,
  },
  tab: {
    flex: 1,
    paddingVertical: 10,
    alignItems: "center",
    borderRadius: 20,
  },
  activeTab: {
    backgroundColor: "#e11d48",
  },
  tabText: {
    fontSize: 14,
    fontWeight: "600",
    color: "#6b7280",
  },
  activeTabText: {
    color: "#fff",
  },
  listContent: {
    padding: 16,
    paddingBottom: 40,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  userCard: {
    flexDirection: "row",
    alignItems: "center",
    padding: 12,
    marginBottom: 12,
    backgroundColor: "#fff",
    borderRadius: 16,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
    borderWidth: 1,
    borderColor: "#f3f4f6",
  },
  avatar: {
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: "#f3f4f6",
  },
  userInfo: {
    flex: 1,
    marginLeft: 12,
  },
  userName: {
    fontSize: 16,
    fontWeight: "bold",
    color: "#111827",
  },
  timeText: {
    fontSize: 12,
    color: "#9ca3af",
    marginTop: 2,
  },
  actionButtons: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  btn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  btnAccept: {
    backgroundColor: "#e11d48",
  },
  btnDecline: {
    backgroundColor: "#f3f4f6",
  },
  friendBadge: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#fff1f2",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
  },
  friendText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#e11d48",
    marginLeft: 4,
  },
  emptyContainer: {
    alignItems: "center",
    justifyContent: "center",
    paddingTop: 60,
  },
  emptyText: {
    marginTop: 12,
    fontSize: 15,
    color: "#9ca3af",
  },

  // Modal Styles
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.4)",
    justifyContent: "center",
    alignItems: "center",
    padding: 24,
  },
  modalContent: {
    width: "100%",
    backgroundColor: "#fff",
    borderRadius: 30,
    overflow: "hidden",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.15,
    shadowRadius: 20,
    elevation: 10,
  },
  modalCloseBtn: {
    position: "absolute",
    top: 16,
    right: 16,
    zIndex: 10,
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "rgba(255,255,255,0.8)",
    alignItems: "center",
    justifyContent: "center",
  },
  modalCover: {
    width: "100%",
    height: 120,
    backgroundColor: "#f3f4f6",
  },
  modalAvatarContainer: {
    position: "absolute",
    top: 80,
    left: 24,
  },
  modalAvatar: {
    width: 80,
    height: 80,
    borderRadius: 40,
    borderWidth: 4,
    borderColor: "#fff",
    backgroundColor: "#e5e7eb",
  },
  onlineDot: {
    position: "absolute",
    bottom: 4,
    right: 4,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: "#22c55e", // Green
    borderWidth: 3,
    borderColor: "#fff",
  },
  modalInfoContainer: {
    paddingTop: 48,
    paddingHorizontal: 24,
    paddingBottom: 24,
  },
  modalName: {
    fontSize: 22,
    fontWeight: "bold",
    color: "#111827",
  },
  modalBio: {
    fontSize: 14,
    color: "#6b7280",
    marginTop: 4,
    lineHeight: 20,
  },
  modalStats: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 24,
    marginBottom: 24,
  },
  statBox: {
    alignItems: "center",
    flex: 1,
  },
  statCount: {
    fontSize: 16,
    fontWeight: "bold",
    color: "#111827",
    marginTop: 6,
  },
  statLabel: {
    fontSize: 12,
    color: "#6b7280",
    marginTop: 2,
    fontWeight: "500",
  },
  messageBtn: {
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#e5e7eb",
    paddingVertical: 14,
    borderRadius: 16,
    alignItems: "center",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 2,
  },
  messageBtnText: {
    fontSize: 16,
    fontWeight: "700",
    color: "#111827",
  },
});