"use client";
import { MotionPlayer } from "@/components/motion/player";
import { FORUM_FRAMES, FORUM_NARROW, FORUM_WIDE, ForumScene, type ForumSceneProps } from "@/components/motion/forum-scene";

/** The forum threads for a keyword as a short presentation: how many, where, what about, the top questions, the takeaway. */
export function ForumMotion(p: ForumSceneProps) {
  const top = p.themes[0];
  return (
    <MotionPlayer
      component={ForumScene}
      inputProps={p}
      frames={FORUM_FRAMES}
      wide={FORUM_WIDE}
      narrow={FORUM_NARROW}
      label={`${p.total} forum threads about ${p.keyword}${top ? `; the most common topic is ${top.label.toLowerCase()} (${Math.round(top.share * 100)}%)` : ""}.`}
    />
  );
}
