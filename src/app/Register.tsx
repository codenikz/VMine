import React, { useState } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Image,
  ActivityIndicator,
  Alert,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import * as ImagePicker from "expo-image-picker";
import { createUserWithEmailAndPassword } from "firebase/auth";
import { ref as dbRef, set } from "firebase/database";
import {
  ref as storageRef,
  uploadBytes,
  getDownloadURL,
} from "firebase/storage";
import { auth, database, storage } from "../firebase/firebase";

const Register = () => {
  const [firstName, setFirstName] = useState("");
  const [middleName, setMiddleName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [profileImage, setProfileImage] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(false);

  const pickImage = async () => {
    const permissionResult =
      await ImagePicker.requestMediaLibraryPermissionsAsync();

    if (!permissionResult.granted) {
      Alert.alert("Permission needed", "Kailangan ng permission para makapili ng picture.");
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'], // Naayos na para maiwasan ang deprecated warning
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.7,
    });

    if (!result.canceled) {
      setProfileImage(result.assets[0].uri);
    }
  };

const uploadProfileImage = async (uri: string, uid: string) => {
    // Para maiwasan ang React Native blob warning/error, gagamitin natin ang XMLHttpRequest para makuha ang ArrayBuffer
    const fetchBlob = async (fileUri: string): Promise<Blob> => {
      return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.onload = function () {
          resolve(xhr.response);
        };
        xhr.onerror = function (e) {
          console.log(e);
          reject(new TypeError("Network request failed"));
        };
        xhr.responseType = "blob";
        xhr.open("GET", fileUri, true);
        xhr.send(null);
      });
    };

    const blob = await fetchBlob(uri);
    const imageRef = storageRef(storage, `profileImages/${uid}.jpg`);
    await uploadBytes(imageRef, blob);
    return await getDownloadURL(imageRef);
  };

  const handleRegister = async () => {
    if (!firstName || !lastName || !email || !password || !confirmPassword) {
      Alert.alert("Error", "Punan ang lahat ng required fields.");
      return;
    }

    if (password !== confirmPassword) {
      Alert.alert("Error", "Hindi magkatugma ang password.");
      return;
    }

    if (password.length < 6) {
      Alert.alert("Error", "Dapat hindi bababa sa 6 characters ang password.");
      return;
    }

    try {
      setLoading(true);

      const userCredential = await createUserWithEmailAndPassword(
        auth,
        email.trim(),
        password
      );
      const uid = userCredential.user.uid;

      let profileImageUrl = null;
      if (profileImage) {
        try {
          profileImageUrl = await uploadProfileImage(profileImage, uid);
        } catch (uploadError) {
          console.log("Image upload failed:", uploadError);
        }
      }

      await set(dbRef(database, `users/${uid}`), {
        firstName,
        middleName: middleName || null,
        lastName,
        email: email.trim(),
        profileImage: profileImageUrl,
        createdAt: new Date().toISOString(),
      });

      Alert.alert("Success", "Successfully na-register!");
      router.replace("/");
    } catch (error: any) {
      Alert.alert("Registration Error", error.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      className="flex-1 bg-neutral-100"
    >
      {/* Back button */}
      <TouchableOpacity
        onPress={() => router.back()}
        className="mt-16 ml-6 w-10 h-10 rounded-full bg-white items-center justify-center shadow-sm"
      >
        <Ionicons name="chevron-back" size={22} color="#111827" />
      </TouchableOpacity>

      <ScrollView
        contentContainerStyle={{ flexGrow: 1 }}
        keyboardShouldPersistTaps="handled"
      >
        <View className="flex-1 px-8 pt-4 pb-10">
          {/* Header */}
          <View className="items-center mb-8">
            <Image
              source={require("../../assets/IMG/logoname.png")}
              className="w-56 h-16 mb-4"
              resizeMode="contain"
            />
            <Text className="text-3xl font-bold text-gray-900">Create Account</Text>
            <Text className="text-base text-gray-500 mt-2 text-center">
              Sumali sa community at simulan mo na.
            </Text>
          </View>

          {/* Profile picture picker */}
          <View className="items-center mb-8">
            <TouchableOpacity onPress={pickImage} activeOpacity={0.8}>
              <View className="w-28 h-28 rounded-full bg-white border border-gray-200 items-center justify-center overflow-hidden">
                {profileImage ? (
                  <Image
                    source={{ uri: profileImage }}
                    className="w-full h-full"
                    resizeMode="cover"
                  />
                ) : (
                  <Ionicons name="person-outline" size={48} color="#9ca3af" />
                )}
              </View>
              <View className="absolute bottom-0 right-0 w-9 h-9 bg-red-600 rounded-full items-center justify-center border-2 border-neutral-100">
                <Ionicons name="camera" size={16} color="white" />
              </View>
            </TouchableOpacity>
          </View>

          {/* First Name */}
          <View className="mb-4">
            <Text className="text-sm font-medium text-gray-700 mb-1.5 ml-1">
              First Name
            </Text>
            <View className="flex-row items-center bg-white rounded-xl px-4 h-14 border border-gray-200">
              <Ionicons name="person-outline" size={20} color="#6b7280" />
              <TextInput
                placeholder="Juan"
                placeholderTextColor="#9ca3af"
                value={firstName}
                onChangeText={setFirstName}
                className="flex-1 ml-3 text-base text-gray-900"
              />
            </View>
          </View>

          {/* Middle Name */}
          <View className="mb-4">
            <Text className="text-sm font-medium text-gray-700 mb-1.5 ml-1">
              Middle Name <Text className="text-gray-400">(Optional)</Text>
            </Text>
            <View className="flex-row items-center bg-white rounded-xl px-4 h-14 border border-gray-200">
              <Ionicons name="person-outline" size={20} color="#6b7280" />
              <TextInput
                placeholder="Santos"
                placeholderTextColor="#9ca3af"
                value={middleName}
                onChangeText={setMiddleName}
                className="flex-1 ml-3 text-base text-gray-900"
              />
            </View>
          </View>

          {/* Last Name */}
          <View className="mb-4">
            <Text className="text-sm font-medium text-gray-700 mb-1.5 ml-1">
              Last Name
            </Text>
            <View className="flex-row items-center bg-white rounded-xl px-4 h-14 border border-gray-200">
              <Ionicons name="person-outline" size={20} color="#6b7280" />
              <TextInput
                placeholder="Dela Cruz"
                placeholderTextColor="#9ca3af"
                value={lastName}
                onChangeText={setLastName}
                className="flex-1 ml-3 text-base text-gray-900"
              />
            </View>
          </View>

          {/* Email */}
          <View className="mb-4">
            <Text className="text-sm font-medium text-gray-700 mb-1.5 ml-1">
              Email
            </Text>
            <View className="flex-row items-center bg-white rounded-xl px-4 h-14 border border-gray-200">
              <Ionicons name="mail-outline" size={20} color="#6b7280" />
              <TextInput
                placeholder="you@example.com"
                placeholderTextColor="#9ca3af"
                value={email}
                onChangeText={setEmail}
                keyboardType="email-address"
                autoCapitalize="none"
                className="flex-1 ml-3 text-base text-gray-900"
              />
            </View>
          </View>

          {/* Password */}
          <View className="mb-4">
            <Text className="text-sm font-medium text-gray-700 mb-1.5 ml-1">
              Password
            </Text>
            <View className="flex-row items-center bg-white rounded-xl px-4 h-14 border border-gray-200">
              <Ionicons name="lock-closed-outline" size={20} color="#6b7280" />
              <TextInput
                placeholder="••••••••"
                placeholderTextColor="#9ca3af"
                value={password}
                onChangeText={setPassword}
                secureTextEntry={!showPassword}
                className="flex-1 ml-3 text-base text-gray-900"
              />
              <TouchableOpacity onPress={() => setShowPassword(!showPassword)}>
                <Ionicons
                  name={showPassword ? "eye-off-outline" : "eye-outline"}
                  size={20}
                  color="#6b7280"
                />
              </TouchableOpacity>
            </View>
          </View>

          {/* Confirm Password */}
          <View className="mb-6">
            <Text className="text-sm font-medium text-gray-700 mb-1.5 ml-1">
              Confirm Password
            </Text>
            <View className="flex-row items-center bg-white rounded-xl px-4 h-14 border border-gray-200">
              <Ionicons name="lock-closed-outline" size={20} color="#6b7280" />
              <TextInput
                placeholder="••••••••"
                placeholderTextColor="#9ca3af"
                value={confirmPassword}
                onChangeText={setConfirmPassword}
                secureTextEntry={!showConfirmPassword}
                className="flex-1 ml-3 text-base text-gray-900"
              />
              <TouchableOpacity
                onPress={() => setShowConfirmPassword(!showConfirmPassword)}
              >
                <Ionicons
                  name={showConfirmPassword ? "eye-off-outline" : "eye-outline"}
                  size={20}
                  color="#6b7280"
                />
              </TouchableOpacity>
            </View>
          </View>

          {/* Register button */}
          <TouchableOpacity
            onPress={handleRegister}
            activeOpacity={0.85}
            disabled={loading}
            className="bg-red-600 rounded-full h-14 items-center justify-center shadow-lg shadow-red-300"
          >
            {loading ? (
              <ActivityIndicator color="white" />
            ) : (
              <Text className="text-white text-base font-semibold">
                Create Account
              </Text>
            )}
          </TouchableOpacity>

          {/* Login link */}
          <View className="flex-row justify-center mt-8">
            <Text className="text-gray-500">May account ka na? </Text>
            <TouchableOpacity onPress={() => router.push("./Login")}>
              <Text className="text-gray-900 font-bold">Log in</Text>
            </TouchableOpacity>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

export default Register;