import React, { useEffect, useState } from "react";
import {
  View,
  Text,
  ScrollView,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { auth, database } from "../../firebase/firebase";
import { ref, get, update } from "firebase/database";
import { router } from "expo-router";

const AccSettings = () => {
  const [userData, setUserData] = useState<any>({
    firstName: "",
    middleName: "",
    lastName: "",
    age: "",
    email: "",
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const fetchUserData = async () => {
      const currentUser = auth.currentUser;
      if (currentUser) {
        const userRef = ref(database, `users/${currentUser.uid}`);
        const snapshot = await get(userRef);
        if (snapshot.exists()) {
          const data = snapshot.val();
          setUserData({
            firstName: data.firstName || "",
            middleName: data.middleName || "",
            lastName: data.lastName || "",
            age: data.age ? String(data.age) : "",
            email: currentUser.email || data.email || "",
          });
        }
      }
      setLoading(false);
    };

    fetchUserData();
  }, []);

  const handleSaveChanges = async () => {
    const currentUser = auth.currentUser;
    if (!currentUser) return;

    setSaving(true);
    try {
      // Update Realtime Database profile info
      const userRef = ref(database, `users/${currentUser.uid}`);
      await update(userRef, {
        firstName: userData.firstName,
        middleName: userData.middleName,
        lastName: userData.lastName,
        age: userData.age,
      });

      Alert.alert("Success", "Account settings updated successfully!");
    } catch (error: any) {
      console.log("Error updating settings:", error);
      Alert.alert("Error", error.message || "Failed to update settings.");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <View className="flex-1 justify-center items-center bg-neutral-100">
        <ActivityIndicator size="large" color="#dc2626" />
      </View>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-neutral-100">
      {/* Header */}
      <View className="bg-white border-b border-gray-200 px-4 py-3 flex-row items-center justify-between">
        <TouchableOpacity onPress={() => router.back()} className="w-10 h-10 rounded-full bg-gray-100 items-center justify-center">
          <Ionicons name="arrow-back" size={20} color="#374151" />
        </TouchableOpacity>
        <Text className="text-lg font-bold text-gray-900">Account Settings</Text>
        <View className="w-10" />
      </View>

      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
        {/* Personal Details Section */}
        <View className="bg-white rounded-2xl p-4 mb-6 shadow-sm border border-gray-200">
          <Text className="text-base font-bold text-gray-900 mb-4">Personal Information</Text>

          <Text className="text-xs font-semibold text-gray-600 mb-1">First Name</Text>
          <TextInput
            className="bg-gray-50 border border-gray-200 rounded-xl px-4 py-3 text-gray-800 mb-3"
            value={userData.firstName}
            onChangeText={(text) => setUserData({ ...userData, firstName: text })}
            placeholder="Enter first name"
          />

          <Text className="text-xs font-semibold text-gray-600 mb-1">Middle Name</Text>
          <TextInput
            className="bg-gray-50 border border-gray-200 rounded-xl px-4 py-3 text-gray-800 mb-3"
            value={userData.middleName}
            onChangeText={(text) => setUserData({ ...userData, middleName: text })}
            placeholder="Enter middle name"
          />

          <Text className="text-xs font-semibold text-gray-600 mb-1">Last Name</Text>
          <TextInput
            className="bg-gray-50 border border-gray-200 rounded-xl px-4 py-3 text-gray-800 mb-3"
            value={userData.lastName}
            onChangeText={(text) => setUserData({ ...userData, lastName: text })}
            placeholder="Enter last name"
          />

          <Text className="text-xs font-semibold text-gray-600 mb-1">Age</Text>
          <TextInput
            className="bg-gray-50 border border-gray-200 rounded-xl px-4 py-3 text-gray-800 mb-3"
            value={userData.age}
            onChangeText={(text) => setUserData({ ...userData, age: text })}
            placeholder="Enter age"
            keyboardType="numeric"
          />

          <Text className="text-xs font-semibold text-gray-600 mb-1">Email</Text>
          <TextInput
            className="bg-gray-100 border border-gray-200 rounded-xl px-4 py-3 text-gray-500 mb-1"
            value={userData.email}
            editable={false}
          />
          <Text className="text-[10px] text-gray-400 mb-3">Email cannot be changed directly here.</Text>
        </View>

        {/* Save Button */}
        <TouchableOpacity
          className={`bg-red-600 rounded-2xl py-4 items-center justify-center shadow-sm ${
            saving ? "opacity-70" : ""
          }`}
          onPress={handleSaveChanges}
          disabled={saving}
        >
          {saving ? (
            <ActivityIndicator color="#ffffff" />
          ) : (
            <Text className="text-white font-semibold text-base">Save Changes</Text>
          )}
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
};

export default AccSettings;