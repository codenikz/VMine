import React, { useState, useEffect } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  Image,
  Modal,
  BackHandler,
  ActivityIndicator,
  useWindowDimensions,
  Platform,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { onAuthStateChanged } from "firebase/auth";
import { auth } from "../firebase/firebase";

const clamp = (value: number, min: number, max: number): number =>
  Math.min(Math.max(value, min), max);

const Index: React.FC = () => {
  const [exitModalVisible, setExitModalVisible] = useState<boolean>(false);
  const [initializing, setInitializing] = useState<boolean>(true);
  const { width, height } = useWindowDimensions();

  // Responsive sizes: lumalaki sa malaking screen pero may limit
  const shortSide: number = Math.min(width, height);
  const logoSize: number = clamp(shortSide * 0.28, 88, 150);
  const nameWidth: number = clamp(shortSide * 0.62, 200, 340);
  const nameHeight: number = nameWidth * (80 / 256); // same ratio as original w-64 h-20
  const isLarge: boolean = width >= 768;

  const circleOneSize: number = clamp(width * 0.6, 200, 420);
  const circleOneRight: number = -clamp(width * 0.08, 40, 120);
  const circleTwoSize: number = clamp(width * 0.4, 140, 280);
  const circleTwoTop: number = clamp(height * 0.12, 60, 160);
  const circleTwoLeft: number = -clamp(width * 0.05, 30, 80);
  const nameMarginTop: number = clamp(height * 0.025, 12, 24);

  // Awtomatikong suriin kung may naka-login na sa device na ito
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      if (user) {
        router.replace("/Home");
      }
      setInitializing(false);
    });

    return unsubscribe;
  }, []);

  // Hardware back button handler para sa Exit App modal (Android lang)
  useEffect(() => {
    if (Platform.OS !== "android") return;

    const backAction = (): boolean => {
      setExitModalVisible(true);
      return true;
    };

    const backHandler = BackHandler.addEventListener(
      "hardwareBackPress",
      backAction
    );

    return () => backHandler.remove();
  }, []);

  if (initializing) {
    return (
      <View className="flex-1 justify-center items-center bg-neutral-100">
        <ActivityIndicator size="large" color="#dc2626" />
      </View>
    );
  }

  return (
    <View className="flex-1 bg-neutral-100 overflow-hidden">
      {/* Decorative background circles (scaled sa laki ng screen) */}
      <View
        className="absolute rounded-full bg-neutral-200"
        style={{
          width: circleOneSize,
          height: circleOneSize,
          top: -40,
          right: circleOneRight,
        }}
      />
      <View
        className="absolute rounded-full bg-neutral-300/40"
        style={{
          width: circleTwoSize,
          height: circleTwoSize,
          top: circleTwoTop,
          left: circleTwoLeft,
        }}
      />

      {/* Centered content container (max width para sa website) */}
      <View
        className="flex-1 w-full self-center"
        style={{ maxWidth: isLarge ? 520 : 480 }}
      >
        <View className="flex-1 px-8 items-center justify-center">
          {/* Icon */}
          <View
            className="rounded-2xl items-center justify-center shadow-lg shadow-violet-300 overflow-hidden"
            style={{ width: logoSize, height: logoSize }}
          >
            <Image
              source={require("../../assets/IMG/boxlogo.jpg")}
              style={{ width: "100%", height: "100%" }}
              resizeMode="cover"
            />
          </View>

          {/* Heading (logo name image) */}
          <Image
            source={require("../../assets/IMG/logoname.png")}
            style={{
              width: nameWidth,
              height: nameHeight,
              marginTop: nameMarginTop,
            }}
            resizeMode="contain"
          />

          {/* Subtitle */}
          <Text
            className="text-gray-500 text-center mt-4"
            style={{
              fontSize: isLarge ? 18 : 16,
              lineHeight: isLarge ? 26 : 22,
            }}
          >
            Share your moments,{"\n"}connect with your people.
          </Text>
        </View>

        {/* Bottom buttons */}
        <View className="px-8 pb-10">
          <TouchableOpacity
            onPress={() => router.push("./Login")}
            activeOpacity={0.85}
            className="bg-red-600 rounded-full h-14 w-full items-center justify-center mb-6 shadow-lg shadow-red-300"
            style={{ height: isLarge ? 64 : 56 }}
          >
            <Text className="text-white text-lg font-semibold">Sign in</Text>
          </TouchableOpacity>

          <View className="flex-row justify-center">
            <Text className="text-gray-500 text-center">
              Created By Nicko Lander Milan
            </Text>
          </View>
        </View>
      </View>

      {/* EXIT APP CONFIRMATION MODAL */}
      <Modal
        animationType="fade"
        transparent={true}
        visible={exitModalVisible}
        onRequestClose={() => setExitModalVisible(false)}
      >
        <View className="flex-1 bg-black/50 justify-center items-center px-6">
          <View
            className="bg-white w-full rounded-3xl p-6 items-center shadow-xl"
            style={{ maxWidth: 384 }}
          >
            <View className="w-14 h-14 rounded-full bg-red-100 items-center justify-center mb-4">
              <Ionicons name="power" size={28} color="#dc2626" />
            </View>
            <Text className="text-xl font-bold text-gray-900 mb-2">
              Quit App
            </Text>
            <Text className="text-gray-600 text-center mb-6">
              Are you sure you want to exit the application?
            </Text>
            <View className="flex-row w-full">
              <TouchableOpacity
                onPress={() => setExitModalVisible(false)}
                className="flex-1 bg-gray-100 h-12 rounded-xl items-center justify-center mr-2"
              >
                <Text className="text-gray-700 font-semibold text-base">
                  Cancel
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => BackHandler.exitApp()}
                className="flex-1 bg-red-600 h-12 rounded-xl items-center justify-center ml-2"
              >
                <Text className="text-white font-semibold text-base">Quit</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
};

export default Index;