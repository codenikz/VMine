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
  useWindowDimensions,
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

const clamp = (value: number, min: number, max: number): number =>
  Math.min(Math.max(value, min), max);

const Register: React.FC = () => {
  const [firstName, setFirstName] = useState<string>("");
  const [middleName, setMiddleName] = useState<string>("");
  const [lastName, setLastName] = useState<string>("");
  const [email, setEmail] = useState<string>("");
  const [password, setPassword] = useState<string>("");
  const [confirmPassword, setConfirmPassword] = useState<string>("");
  const [profileImage, setProfileImage] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(false);

  const { width, height } = useWindowDimensions();

  // Responsive sizes: lumalaki sa malaking screen pero may limit
  const shortSide: number = Math.min(width, height);
  const isLarge: boolean = width >= 768;
  const logoWidth: number = clamp(shortSide * 0.6, 200, 320);
  const logoHeight: number = logoWidth * (64 / 224); // same ratio as original w-56 h-16
  const avatarSize: number = clamp(shortSide * 0.28, 96, 140);
  const inputHeight: number = isLarge ? 60 : 56;
  const headerMarginBottom: number = clamp(height * 0.03, 20, 32);
  const backTopMargin: number = isLarge ? 32 : 64;

  const pickImage = async () => {
    const permissionResult =
      await ImagePicker.requestMediaLibraryPermissionsAsync();

    if (!permissionResult.granted) {
      Alert.alert("Permission needed", "Kailangan ng permission para makapili ng picture.");
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"], // Naayos na para maiwasan ang deprecated warning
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
      {/* Centered content container (max width para sa website) */}
      <View
        className="flex-1 w-full self-center"
        style={{ maxWidth: isLarge ? 520 : 480 }}
      >
        {/* Back button */}
        <TouchableOpacity
          onPress={() => router.back()}
          className="ml-6 w-10 h-10 rounded-full bg-white items-center justify-center shadow-sm"
          style={{ marginTop: backTopMargin }}
        >
          <Ionicons name="chevron-back" size={22} color="#111827" />
        </TouchableOpacity>

        <ScrollView
          contentContainerStyle={{ flexGrow: 1 }}
          keyboardShouldPersistTaps="handled"
        >
          <View className="flex-1 px-8 pt-4 pb-10">
            {/* Header */}
            <View
              className="items-center"
              style={{ marginBottom: headerMarginBottom }}
            >
              <Image
                source={require("../../assets/IMG/logoname.png")}
                style={{
                  width: logoWidth,
                  height: logoHeight,
                  marginBottom: 16,
                }}
                resizeMode="contain"
              />
              <Text
                className="font-bold text-gray-900"
                style={{ fontSize: isLarge ? 32 : 30 }}
              >
                Create Account
              </Text>
              <Text
                className="text-gray-500 mt-2 text-center"
                style={{
                  fontSize: isLarge ? 18 : 16,
                  lineHeight: isLarge ? 26 : 22,
                }}
              >
                Sumali sa community at simulan mo na.
              </Text>
            </View>

            {/* Profile picture picker */}
            <View className="items-center mb-8">
              <TouchableOpacity onPress={pickImage} activeOpacity={0.8}>
                <View
                  className="rounded-full bg-white border border-gray-200 items-center justify-center overflow-hidden"
                  style={{ width: avatarSize, height: avatarSize }}
                >
                  {profileImage ? (
                    <Image
                      source={{ uri: profileImage }}
                      style={{ width: "100%", height: "100%" }}
                      resizeMode="cover"
                    />
                  ) : (
                    <Ionicons
                      name="person-outline"
                      size={Math.round(avatarSize * 0.42)}
                      color="#9ca3af"
                    />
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
              <View
                className="flex-row items-center bg-white rounded-xl px-4 border border-gray-200"
                style={{ height: inputHeight }}
              >
                <Ionicons name="person-outline" size={20} color="#6b7280" />
                <TextInput
                  placeholder="Juan"
                  placeholderTextColor="#9ca3af"
                  value={firstName}
                  onChangeText={setFirstName}
                  className="flex-1 ml-3 text-base text-gray-900"
                  style={{ height: "100%" }}
                />
              </View>
            </View>

            {/* Middle Name */}
            <View className="mb-4">
              <Text className="text-sm font-medium text-gray-700 mb-1.5 ml-1">
                Middle Name <Text className="text-gray-400">(Optional)</Text>
              </Text>
              <View
                className="flex-row items-center bg-white rounded-xl px-4 border border-gray-200"
                style={{ height: inputHeight }}
              >
                <Ionicons name="person-outline" size={20} color="#6b7280" />
                <TextInput
                  placeholder="Santos"
                  placeholderTextColor="#9ca3af"
                  value={middleName}
                  onChangeText={setMiddleName}
                  className="flex-1 ml-3 text-base text-gray-900"
                  style={{ height: "100%" }}
                />
              </View>
            </View>

            {/* Last Name */}
            <View className="mb-4">
              <Text className="text-sm font-medium text-gray-700 mb-1.5 ml-1">
                Last Name
              </Text>
              <View
                className="flex-row items-center bg-white rounded-xl px-4 border border-gray-200"
                style={{ height: inputHeight }}
              >
                <Ionicons name="person-outline" size={20} color="#6b7280" />
                <TextInput
                  placeholder="Dela Cruz"
                  placeholderTextColor="#9ca3af"
                  value={lastName}
                  onChangeText={setLastName}
                  className="flex-1 ml-3 text-base text-gray-900"
                  style={{ height: "100%" }}
                />
              </View>
            </View>

            {/* Email */}
            <View className="mb-4">
              <Text className="text-sm font-medium text-gray-700 mb-1.5 ml-1">
                Email
              </Text>
              <View
                className="flex-row items-center bg-white rounded-xl px-4 border border-gray-200"
                style={{ height: inputHeight }}
              >
                <Ionicons name="mail-outline" size={20} color="#6b7280" />
                <TextInput
                  placeholder="you@example.com"
                  placeholderTextColor="#9ca3af"
                  value={email}
                  onChangeText={setEmail}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  className="flex-1 ml-3 text-base text-gray-900"
                  style={{ height: "100%" }}
                />
              </View>
            </View>

            {/* Password */}
            <View className="mb-4">
              <Text className="text-sm font-medium text-gray-700 mb-1.5 ml-1">
                Password
              </Text>
              <View
                className="flex-row items-center bg-white rounded-xl px-4 border border-gray-200"
                style={{ height: inputHeight }}
              >
                <Ionicons name="lock-closed-outline" size={20} color="#6b7280" />
                <TextInput
                  placeholder="••••••••"
                  placeholderTextColor="#9ca3af"
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry={!showPassword}
                  className="flex-1 ml-3 text-base text-gray-900"
                  style={{ height: "100%" }}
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
              <View
                className="flex-row items-center bg-white rounded-xl px-4 border border-gray-200"
                style={{ height: inputHeight }}
              >
                <Ionicons name="lock-closed-outline" size={20} color="#6b7280" />
                <TextInput
                  placeholder="••••••••"
                  placeholderTextColor="#9ca3af"
                  value={confirmPassword}
                  onChangeText={setConfirmPassword}
                  secureTextEntry={!showConfirmPassword}
                  className="flex-1 ml-3 text-base text-gray-900"
                  style={{ height: "100%" }}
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
              className="bg-red-600 rounded-full w-full items-center justify-center shadow-lg shadow-red-300"
              style={{ height: inputHeight }}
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
      </View>
    </KeyboardAvoidingView>
  );
};

export default Register;