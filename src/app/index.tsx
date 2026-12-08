import React, { useState, useEffect } from "react";
import { View, Text, TouchableOpacity, Image, Modal, BackHandler, ActivityIndicator, Platform } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { onAuthStateChanged } from "firebase/auth";
import { auth } from "../firebase/firebase";

const Index = () => {
  const [exitModalVisible, setExitModalVisible] = useState(false);
  const [initializing, setInitializing] = useState(true);

  // Awtomatikong suriin kung may naka-login na sa device na ito
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      if (user) {
        // Kung may active session sa device na ito, dumiretso sa Home
        router.replace("/Home");
      }
      if (initializing) {
        setInitializing(false);
      }
    });

    return unsubscribe;
  }, []);

  // Hardware back button handler para sa Exit App modal
  useEffect(() => {
    const backAction = () => {
      setExitModalVisible(true);
      return true;
    };

    const backHandler = BackHandler.addEventListener(
      "hardwareBackPress",
      backAction
    );

    return () => backHandler.remove();
  }, []);

  // Quit: sa mobile gumagana ang exitApp; sa web sinusubukang isara ang tab/window
  const handleQuit = () => {
    if (Platform.OS === "web") {
      setExitModalVisible(false);
      if (typeof window !== "undefined") {
        window.close();
      }
      return;
    }
    BackHandler.exitApp();
  };

  if (initializing) {
    return (
      <View className="flex-1 justify-center items-center bg-neutral-100">
        <ActivityIndicator size="large" color="#dc2626" />
      </View>
    );
  }

  return (
    <View className="flex-1 bg-neutral-100 items-center overflow-hidden">
      {/* Decorative background circles */}
      <View className="absolute -top-10 -right-16 w-64 h-64 rounded-full bg-neutral-200" />
      <View className="absolute top-24 -left-12 w-40 h-40 rounded-full bg-neutral-300/40" />

      {/* Responsive container: full width sa phone, naka-center at may max width sa web */}
      <View className="flex-1 w-full max-w-md self-center">
        <View className="flex-1 px-8 pt-28 items-center">
          {/* Icon */}
          <View className="w-28 h-28 rounded-2xl items-center justify-center shadow-lg shadow-violet-300 overflow-hidden">
            <Image
              source={require("../../assets/IMG/boxlogo.jpg")}
              className="w-full h-full"
              resizeMode="cover"
            />
          </View>

          {/* Heading (logo name image) */}
          <Image
            source={require("../../assets/IMG/logoname.png")}
            className="w-64 h-20 mt-5"
            resizeMode="contain"
          />

          {/* Subtitle */}
          <Text className="text-base text-gray-500 text-center mt-4 leading-5">
            Share your moments,{"\n"}connect with your people.
          </Text>
        </View>

        {/* Bottom buttons */}
        <View className="px-8 pb-12">
          <TouchableOpacity
            onPress={() => router.push("./Login")}
            activeOpacity={0.85}
            className="bg-red-600 rounded-full h-16 items-center justify-center mb-6 shadow-lg shadow-red-300"
          >
            <Text className="text-white text-lg font-semibold">Sign in</Text>
          </TouchableOpacity>

          <View className="flex-row justify-center">
            <Text className="text-gray-500">Created By Nicko Lander Milan </Text>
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
          <View className="bg-white w-full max-w-sm rounded-3xl p-6 items-center shadow-xl">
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
                <Text className="text-gray-700 font-semibold text-base">Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleQuit}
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