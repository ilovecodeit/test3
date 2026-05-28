import React, { useState, useEffect } from "react";
import { Workout, WorkoutLog, UserSettings } from "./types";
import { WORKOUTS, DEFAULT_LOGS, getWorkoutForToday } from "./data";
import RecommendScreen from "./components/RecommendScreen";
import PlaybackScreen from "./components/PlaybackScreen";
import AchievementScreen from "./components/AchievementScreen";
import RecordsScreen from "./components/RecordsScreen";
import SettingsScreen from "./components/SettingsScreen";
import { 
  getOrCreateDeviceId, 
  saveWorkoutLogToFirebase, 
  fetchWorkoutLogsFromFirebase, 
  deleteWorkoutLogFromFirebase,
  clearAllWorkoutLogsFromFirebase,
  cleanseAllDatabaseDuplicates
} from "./firebase";

// Default settings object
const DEFAULT_SETTINGS: UserSettings = {
  alarmTime: "08:30",
  meridiem: "pm",
  alarmHour: "08",
  alarmMin: "30",
  repeatDays: ["mon", "tue", "wed", "fri"],
  motivation: "오늘도 화이팅! 할 수 있다!"
};

type ScreenType = "RECOMMEND" | "PLAYBACK" | "ACHIEVEMENT" | "RECORDS_LIST" | "RECORDS_REPORT" | "SETTINGS";

export default function App() {
  const [deviceId] = useState<string>(() => getOrCreateDeviceId());
  const [currentScreen, setCurrentScreen] = useState<ScreenType>("RECOMMEND");
  const [workoutLogs, setWorkoutLogs] = useState<WorkoutLog[]>(() => {
    const saved = localStorage.getItem("today_workout_logs");
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch (e) {
        console.error("Error parsing logs", e);
      }
    }
    // Return mock historic data representing the custom UI templates
    return DEFAULT_LOGS;
  });

  const [settings, setSettings] = useState<UserSettings>(() => {
    const saved = localStorage.getItem("today_workout_settings");
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch (e) {
        console.error("Error parsing settings", e);
      }
    }
    return DEFAULT_SETTINGS;
  });

  const [activeWorkout, setActiveWorkout] = useState<Workout>(() => {
    return getWorkoutForToday();
  });

  const [lastCompletedMinutes, setLastCompletedMinutes] = useState<number>(15);
  const [lastCompletedDateText, setLastCompletedDateText] = useState<string>("2026.05.26");

  // Keep logs synchronized with local storage
  useEffect(() => {
    localStorage.setItem("today_workout_logs", JSON.stringify(workoutLogs));
  }, [workoutLogs]);

  // Load and sync logs with Firebase on mount
  useEffect(() => {
    const loadAndSyncLogs = async () => {
      try {
        // One-time initialization to completely wipe existing database records
        // This is done exactly once on startup to clean up pre-existing records as requested
        const dbWiped = localStorage.getItem("db_clear_v2_done");
        if (!dbWiped) {
          await clearAllWorkoutLogsFromFirebase();
          localStorage.removeItem("today_workout_logs");
          localStorage.setItem("db_clear_v2_done", "true");
          setWorkoutLogs([]);
          return;
        }

        // Clean up any historical duplicates globally from the entire collection
        await cleanseAllDatabaseDuplicates();

        const fbLogs = await fetchWorkoutLogsFromFirebase(deviceId);
        if (fbLogs && fbLogs.length > 0) {
          fbLogs.sort((a, b) => b.timestamp - a.timestamp);
          setWorkoutLogs(fbLogs);
        } else {
          setWorkoutLogs([]);
        }
      } catch (error) {
        console.error("Error loading/syncing logs from Firebase:", error);
      }
    };
    loadAndSyncLogs();
  }, [deviceId]);

  // Keep settings synchronized with local storage
  useEffect(() => {
    localStorage.setItem("today_workout_settings", JSON.stringify(settings));
  }, [settings]);

  // Calculate dynamic streak based on consecutive logs count
  // We match the initial 3 from mockup, incrementing as they add actions
  const totalLgCount = workoutLogs.length;
  const computedStreak = Math.max(3, totalLgCount);

  // Handle start workout trigger
  const handleStartWorkout = () => {
    setCurrentScreen("PLAYBACK");
  };

  // Complete workout handler
  const handleCompleteWorkout = (elapsedSeconds: number) => {
    const minutes = Math.max(1, Math.round(elapsedSeconds / 60));
    setLastCompletedMinutes(minutes);

    const now = new Date();
    const YYYY = now.getFullYear();
    const MM = (now.getMonth() + 1).toString().padStart(2, "0");
    const DD = now.getDate().toString().padStart(2, "0");
    const dateFormatted = `${YYYY}.${MM}.${DD}`;
    setLastCompletedDateText(dateFormatted);

    // Create a new log entry
    const newLog: WorkoutLog = {
      id: `log-${Date.now()}`,
      workoutId: activeWorkout.id,
      title: activeWorkout.title,
      dateString: dateFormatted,
      timestamp: now.getTime(),
      durationMinutes: minutes,
      target: activeWorkout.target,
      thumbnail: activeWorkout.thumbnail,
      deviceId: deviceId
    };

    // Filter out previous duplicates with same date and title to immediately update UI state
    setWorkoutLogs((prev) => {
      const filtered = prev.filter(log => !(log.dateString === dateFormatted && log.title === activeWorkout.title));
      return [newLog, ...filtered];
    });

    // Also persist in Firestore database
    saveWorkoutLogToFirebase(newLog).catch((err) => {
      console.error("Failed to save log to Firebase:", err);
    });

    setCurrentScreen("ACHIEVEMENT");
  };

  // Safe handler to reset/wipe data to match starting templates easily
  const handleClearLogs = async () => {
    setWorkoutLogs([]);
    localStorage.removeItem("today_workout_logs");
    try {
      await clearAllWorkoutLogsFromFirebase();
    } catch (e) {
      console.error("Failed to wipe logs from Firebase:", e);
    }
  };

  const showNavbar = currentScreen !== "PLAYBACK" && currentScreen !== "ACHIEVEMENT";

  // Handle router selection
  return (
    <div className={`min-h-screen bg-background text-on-background selection:bg-primary-fixed select-none flex flex-col justify-between ${showNavbar ? "pb-[80px]" : ""}`}>
      <div className="flex-grow">
        {currentScreen === "RECOMMEND" && (
          <RecommendScreen
            workout={activeWorkout}
            onStart={handleStartWorkout}
            onNavigateToRecords={() => setCurrentScreen("RECORDS_LIST")}
            onNavigateToSettings={() => setCurrentScreen("SETTINGS")}
          />
        )}

        {currentScreen === "PLAYBACK" && (
          <PlaybackScreen
            workout={activeWorkout}
            onClose={() => setCurrentScreen("RECOMMEND")}
            onComplete={handleCompleteWorkout}
          />
        )}

        {currentScreen === "ACHIEVEMENT" && (
          <AchievementScreen
            workoutTimeText={`${lastCompletedMinutes}분`}
            workoutDateText={lastCompletedDateText}
            streakDays={computedStreak}
            onNavigateToRecords={() => setCurrentScreen("RECORDS_LIST")}
          />
        )}

        {(currentScreen === "RECORDS_LIST" || currentScreen === "RECORDS_REPORT") && (
          <RecordsScreen
            logs={workoutLogs}
            onNavigateToRecommend={() => setCurrentScreen("RECOMMEND")}
            onNavigateToSettings={() => setCurrentScreen("SETTINGS")}
            onClearLogs={handleClearLogs}
            activeTab={currentScreen === "RECORDS_REPORT" ? "REPORT" : "LIST"}
          />
        )}

        {currentScreen === "SETTINGS" && (
          <SettingsScreen
            initialSettings={settings}
            onSave={setSettings}
            onClose={() => setCurrentScreen("RECOMMEND")}
          />
        )}
      </div>

      {/* Persistent Bottom Navigation Bar */}
      {showNavbar && (
        <nav className="fixed bottom-0 left-0 right-0 w-full bg-surface/95 backdrop-blur-md border-t border-outline-variant shadow-lg z-50 flex justify-around items-center py-2 px-4 max-w-[1200px] mx-auto select-none">
          {/* RECOMMEND */}
          <button
            onClick={() => setCurrentScreen("RECOMMEND")}
            className={`flex flex-col items-center justify-center pt-1 px-4 active:scale-95 transition-all duration-200 cursor-pointer ${
              currentScreen === "RECOMMEND"
                ? "text-primary border-t-2 border-primary"
                : "text-on-surface-variant/85 hover:text-primary"
            }`}
          >
            <span className="material-symbols-outlined mb-1" style={{ fontVariationSettings: `'FILL' ${currentScreen === "RECOMMEND" ? 1 : 0}` }}>
              home
            </span>
            <span className={`text-xs ${currentScreen === "RECOMMEND" ? "font-bold text-primary" : "font-medium text-on-surface-variant"}`}>추천</span>
          </button>

          {/* RECORDS_LIST */}
          <button
            onClick={() => setCurrentScreen("RECORDS_LIST")}
            className={`flex flex-col items-center justify-center pt-1 px-4 active:scale-95 transition-all duration-200 cursor-pointer ${
              currentScreen === "RECORDS_LIST"
                ? "text-primary border-t-2 border-primary"
                : "text-on-surface-variant/85 hover:text-primary"
            }`}
          >
            <span className="material-symbols-outlined mb-1" style={{ fontVariationSettings: `'FILL' ${currentScreen === "RECORDS_LIST" ? 1 : 0}` }}>
              list_alt
            </span>
            <span className={`text-xs ${currentScreen === "RECORDS_LIST" ? "font-bold text-primary" : "font-medium text-on-surface-variant"}`}>완료 목록</span>
          </button>

          {/* RECORDS_REPORT */}
          <button
            onClick={() => setCurrentScreen("RECORDS_REPORT")}
            className={`flex flex-col items-center justify-center pt-1 px-4 active:scale-95 transition-all duration-200 cursor-pointer ${
              currentScreen === "RECORDS_REPORT"
                ? "text-primary border-t-2 border-primary"
                : "text-on-surface-variant/85 hover:text-primary"
            }`}
          >
            <span className="material-symbols-outlined mb-1" style={{ fontVariationSettings: `'FILL' ${currentScreen === "RECORDS_REPORT" ? 1 : 0}` }}>
              equalizer
            </span>
            <span className={`text-xs ${currentScreen === "RECORDS_REPORT" ? "font-bold text-primary" : "font-medium text-on-surface-variant"}`}>달성 리포트</span>
          </button>

          {/* SETTINGS */}
          <button
            onClick={() => setCurrentScreen("SETTINGS")}
            className={`flex flex-col items-center justify-center pt-1 px-4 active:scale-95 transition-all duration-200 cursor-pointer ${
              currentScreen === "SETTINGS"
                ? "text-primary border-t-2 border-primary"
                : "text-on-surface-variant/85 hover:text-primary"
            }`}
          >
            <span className="material-symbols-outlined mb-1" style={{ fontVariationSettings: `'FILL' ${currentScreen === "SETTINGS" ? 1 : 0}` }}>
              settings
            </span>
            <span className={`text-xs ${currentScreen === "SETTINGS" ? "font-bold text-primary" : "font-medium text-on-surface-variant"}`}>설정</span>
          </button>
        </nav>
      )}
    </div>
  );
}
