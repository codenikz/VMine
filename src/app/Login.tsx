import React, { useEffect, useState } from "react";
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
  Modal,
  useWindowDimensions,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { signInWithEmailAndPassword, onAuthStateChanged } from "firebase/auth";
import { auth } from "../firebase/firebase";

const clamp = (value: number, min: number, max: number): number =>
  Math.min(Math.max(value, min), max);

const Login: React.FC = () => {
  const [email, setEmail] = useState<string>("");
  const [password, setPassword] = useState<string>("");
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(false);
  const [initializing, setInitializing] = useState<boolean>(true);

  // State for the Error Modal
  const [modalVisible, setModalVisible] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string>("");

  const { width, height } = useWindowDimensions();

  // Responsive sizes: lumalaki sa malaking screen pero may limit
  const shortSide: number = Math.min(width, height);
  const isLarge: boolean = width >= 768;
  const logoWidth: number = clamp(shortSide * 0.6, 200, 320);
  const logoHeight: number = logoWidth * (64 / 224); // same ratio as original w-56 h-16
  const inputHeight: number = isLarge ? 60 : 56;
  const headerMarginBottom: number = clamp(height * 0.04, 24, 40);

  // Awtomatikong suriin kung naka-login na ang user pagbukas ng app
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      if (user) {
        // Kung naka-login na, dumiretso agad sa Home
        router.replace("/Home");
      }
      setInitializing(false);
    });

    return unsubscribe;
  }, []);

  const handleLogin = async () => {
    if (!email || !password) {
      setErrorMessage("Please fill in all fields to log in.");
      setModalVisible(true);
      return;
    }

    try {
      setLoading(true);
      await signInWithEmailAndPassword(auth, email.trim(), password);
      router.replace("/Home");
    } catch (error: any) {
      let message = "Something went wrong while logging in. Please try again.";
      if (
        error.code === "auth/wrong-password" ||
        error.code === "auth/user-not-found" ||
        error.code === "auth/invalid-credential" ||
        error.code === "auth/invalid-email"
      ) {
        message = "Incorrect email or password. Please check and try again.";
      }
      setErrorMessage(message);
      setModalVisible(true);
    } finally {
      setLoading(false);
    }
  };

  // Habang sinusuri pa ang auth state sa simula, magpapakita ng loading indicator
  if (initializing) {
    return (
      <View className="flex-1 justify-center items-center bg-neutral-100">
        <ActivityIndicator size="large" color="#dc2626" />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : "height"}
      className="flex-1 bg-neutral-100"
    >
      <ScrollView
        contentContainerStyle={{ flexGrow: 1 }}
        keyboardShouldPersistTaps="handled"
      >
        {/* Centered content container (max width para sa website) */}
        <View
          className="flex-1 w-full self-center justify-center px-8 pb-10 pt-16"
          style={{ maxWidth: isLarge ? 520 : 480 }}
        >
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
              className="text-gray-500 mt-2 text-center"
              style={{
                fontSize: isLarge ? 18 : 16,
                lineHeight: isLarge ? 26 : 22,
              }}
            >
              Welcome back! Log in to catch up with your feed.
            </Text>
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
          <View className="mb-2">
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

          {/* Forgot password */}
          <TouchableOpacity className="self-end mb-8">
            <Text className="text-sm font-semibold text-red-600">
              Forgot Password?
            </Text>
          </TouchableOpacity>

          {/* Login button */}
          <TouchableOpacity
            onPress={handleLogin}
            activeOpacity={0.85}
            disabled={loading}
            className="bg-red-600 rounded-full w-full items-center justify-center shadow-lg shadow-red-300"
            style={{ height: inputHeight }}
          >
            {loading ? (
              <ActivityIndicator color="white" />
            ) : (
              <Text className="text-white text-base font-semibold">Log In</Text>
            )}
          </TouchableOpacity>

          {/* Sign up link */}
          <View className="flex-row justify-center mt-8">
            <Text className="text-gray-500">Don't have an account? </Text>
            <TouchableOpacity onPress={() => router.push("/Register")}>
              <Text className="text-gray-900 font-bold">Sign up</Text>
            </TouchableOpacity>
          </View>
        </View>
      </ScrollView>

      {/* ERROR MODAL */}
      <Modal
        animationType="fade"
        transparent={true}
        visible={modalVisible}
        onRequestClose={() => setModalVisible(false)}
      >
        <View className="flex-1 bg-black/50 justify-center items-center px-6">
          <View
            className="bg-white w-full rounded-3xl p-6 items-center shadow-xl"
            style={{ maxWidth: 384 }}
          >
            <View className="w-14 h-14 rounded-full bg-red-100 items-center justify-center mb-4">
              <Ionicons name="alert-circle" size={32} color="#dc2626" />
            </View>
            <Text className="text-xl font-bold text-gray-900 mb-2">
              Login Failed
            </Text>
            <Text className="text-gray-600 text-center mb-6">
              {errorMessage}
            </Text>
            <TouchableOpacity
              onPress={() => setModalVisible(false)}
              className="bg-red-600 w-full h-12 rounded-xl items-center justify-center"
            >
              <Text className="text-white font-semibold text-base">
                Try Again
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
};

export default Login;