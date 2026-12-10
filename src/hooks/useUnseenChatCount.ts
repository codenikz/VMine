import { useEffect, useMemo, useState } from "react";
import { onValue, query, limitToLast, ref } from "firebase/database";
import { auth, database } from "../firebase/firebase";

const CHATS_PATH = "chats";
const MESSAGES_KEY = "messages";
const getChatId = (a: string, b: string) => [a, b].sort().join("_");

// True if this chat has at least one message from the friend that I haven't seen
const hasUnseenMessage = (messages: any, myUid: string): boolean => {
  if (!messages) return false;

  return Object.keys(messages).some((key) => {
    const m = messages[key] || {};
    const sender = m.senderId ?? m.sender ?? m.from ?? m.uid ?? "";
    if (!sender || sender === myUid) return false;

    const deleted = !!(m.deleted || m.unsent || m.isDeleted);
    if (deleted) return false;

    const seen =
      m.seen === true ||
      m.read === true ||
      m.isRead === true ||
      !!(
        m.seenBy &&
        typeof m.seenBy === "object" &&
        Object.keys(m.seenBy).some((k) => k !== sender)
      );

    return !seen;
  });
};

/**
 * Returns how many chats have messages you haven't seen yet.
 * Updates in realtime.
 */
export const useUnseenChatCount = (): number => {
  const currentUser = auth.currentUser;
  const [friendUids, setFriendUids] = useState<string[]>([]);
  const [unseenMap, setUnseenMap] = useState<Record<string, boolean>>({});

  // 1) Friend list
  useEffect(() => {
    if (!currentUser) return;

    const unsub = onValue(
      ref(database, `users/${currentUser.uid}/friend`),
      (snap) => {
        if (!snap.exists()) {
          setFriendUids([]);
          return;
        }
        const data = snap.val();
        const uids = Array.from(
          new Set(Object.keys(data).map((key) => (data[key]?.uid as string) || key))
        ).filter((u) => u && u !== currentUser.uid);

        setFriendUids((prev) =>
          prev.length === uids.length && prev.every((u, i) => u === uids[i])
            ? prev
            : uids
        );
      }
    );

    return () => unsub();
  }, [currentUser]);

  // 2) Listen to each chat
  const friendUidsKey = friendUids.join(",");
  useEffect(() => {
    if (!currentUser || friendUids.length === 0) return;

    const unsubs = friendUids.map((uid) => {
      const chatId = getChatId(currentUser.uid, uid);
      return onValue(
        query(
          ref(database, `${CHATS_PATH}/${chatId}/${MESSAGES_KEY}`),
          limitToLast(50)
        ),
        (snap) => {
          const unseen = hasUnseenMessage(
            snap.exists() ? snap.val() : null,
            currentUser.uid
          );
          setUnseenMap((prev) =>
            prev[uid] === unseen ? prev : { ...prev, [uid]: unseen }
          );
        }
      );
    });

    return () => unsubs.forEach((u) => u());
  }, [currentUser, friendUidsKey]);

  // 3) Count only current friends (ignores removed ones)
  return useMemo(
    () => friendUids.filter((uid) => unseenMap[uid]).length,
    [friendUids, unseenMap]
  );
};